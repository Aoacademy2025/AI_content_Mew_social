import "server-only";

import { prisma } from "@/lib/prisma";
import { ensureStripeConfig } from "@/lib/load-stripe-config";
import { stripe } from "@/lib/stripe";
import { getLifetimeCashCollected } from "@/lib/revenue-cash.server";
import { ANNUAL_PRICE_MONTHS, getRevenueCohorts } from "@/lib/revenue-cohorts";
import { getPlanConfig } from "@/lib/plan-config";
import { getSubscriptionNorthStar } from "@/lib/subscription-north-star.server";
import { bangkokDate, bangkokWindowStart } from "@/lib/bangkok-day";
import { isInternalAdminAccount } from "@/lib/admin-internal-accounts";
import {
  summarizeRevenuePeriod,
  type RevenueCashEvent,
  type RevenueRangeDays,
  type RevenueReceiptEvent,
} from "@/lib/revenue-growth";
import {
  buildDynamicRevenueSignals,
  buildRevenueGrowthOpportunityPlan,
  type DynamicRevenueSignal,
  type RevenueGrowthOpportunityPlan,
} from "@/lib/revenue-growth-opportunities";

const DAY_MS = 86_400_000;
const MONTHLY_REVENUE_TARGET = 100_000;
const STRIPE_WINDOW_CACHE_TTL_MS = 60_000;

let stripeWindowCache: {
  expiresAt: number;
  coveredFromMs: number;
  cashEvents: RevenueCashEvent[];
  bundleReceipts: RevenueReceiptEvent[];
} | null = null;

export type PastDueRecoveryAccount = {
  id: string;
  name: string;
  email: string;
  plan: string;
  billingPeriod: string | null;
  stillEntitled: boolean;
  remindersDelivered: number;
};

export type RevenueGrowthDashboardData = {
  range: { days: RevenueRangeDays; since: string; until: string };
  planPrices: { pro: number; business: number };
  northStar: {
    metric: "MAPC";
    activeCreators: number;
    activePayingCustomers: number;
    activeRecurringPayers: number;
    creatorRatePct: number;
    monthlyCreators: number;
    annualCreators: number;
    outcomes: { videoCreators: number; scriptCreators: number; imageCreators: number };
    asOf: string;
    formula: string;
    history: Array<{
      date: string;
      activeCreators: number;
      activePayingCustomers: number;
      videoCreators: number;
      scriptCreators: number;
      imageCreators: number;
    }>;
  };
  goal: {
    monthlyRevenueTarget: number;
    last30DaysGross: number;
    progressPct: number;
    gap: number;
    mtdGross: number;
    mtdDayOfMonth: number;
    daysInMonth: number;
    mtdProjectedMonthly: number;
  };
  cash: ReturnType<typeof summarizeRevenuePeriod> & { lifetimeGross: number };
  base: {
    activePayingCustomers: number;
    paidUsersTotal: number;
    recurringMonthly: number;
    prepaidMonthlyEquivalent: number;
    activeMonthlyValue: number;
    directMrr: number;
    bundleMrr: number;
    arr: number;
    deferredRevenue: number;
    creditRevenue: number;
    creditBuyers: number;
    directPayers: number;
    bundlePayers: number;
    payingCanceling: number;
    mrrAtRisk: number;
    trials: number;
    free: number;
    comped: number;
    lapsed: number;
    prepaidExpiry: {
      nextAt: string | null;
      within90Days: number;
      within90DaysMrr: number;
      firstMonth: string | null;
      lastMonth: string | null;
      customers: number;
    };
  };
  mrrWaterfall: {
    newMrr: number;
    newCustomers: number;
    renewalMrr: number;
    renewalCustomers: number;
    atRiskCancelingMrr: number;
    cancelingCustomers: number;
    pastDueUsers: number;
    lapsedPayers: number;
    activeMrr: number;
  };
  recovery: {
    committedTrials: {
      users: number;
      expectedMonthlyThb: number;
      earliestChargeDate: string | null;
      latestChargeDate: string | null;
      startedInWindow: number;
      convertedInWindow: number;
    };
    pastDue: {
      users: number;
      stillEntitled: number;
      lapsed: number;
      expectedMonthlyThb: number;
      accounts: PastDueRecoveryAccount[];
    };
    checkoutAbandonment: {
      sessions: number;
      uniqueUsers: number;
      repeatUsers: number;
      proMonthlyUsers: number;
      proAnnualUsers: number;
      businessUsers: number;
    };
    attribution: {
      foundingUsed: number;
      foundingMax: number;
      foundingConfirmedWindow: number;
      couponDiscountWindow: number;
      couponGrantWindow: number;
      affiliates: Array<{ refCode: string; signups: number; payers: number }>;
    };
  };
  dynamicSignals: DynamicRevenueSignal[];
  insights: Array<{ tone: "positive" | "attention" | "neutral"; title: string; detail: string }>;
  growthPlan: RevenueGrowthOpportunityPlan;
  teamActions: Array<{
    team: "Content" | "Graphic" | "Editor" | "Media";
    focus: string;
    action: string;
    measure: string;
  }>;
};

function baht(satang: number | null | undefined): number {
  return Math.max(0, Number(satang ?? 0)) / 100;
}

function pct(value: number, total: number): number {
  return total > 0 ? Math.round((value / total) * 100) : 0;
}

function money(value: number): string {
  return new Intl.NumberFormat("th-TH", { maximumFractionDigits: 0 }).format(value);
}

async function getBundleReceipts(): Promise<RevenueReceiptEvent[]> {
  const entitlements = await prisma.bundleEntitlement.findMany({
    where: { subscriptionId: { not: null } },
    select: { email: true, subscriptionId: true },
  });
  const bySubscription = new Map<string, string>();
  for (const entitlement of entitlements) {
    if (entitlement.subscriptionId) bySubscription.set(entitlement.subscriptionId, entitlement.email.trim().toLowerCase());
  }

  const groups = await Promise.all([...bySubscription].map(async ([subscriptionId, email]) => {
    const rows: RevenueReceiptEvent[] = [];
    for await (const invoice of stripe.invoices.list({ subscription: subscriptionId, status: "paid", limit: 100 })) {
      if (invoice.currency.toLowerCase() !== "thb" || invoice.amount_paid <= 0) continue;
      const paidAt = invoice.status_transitions.paid_at ?? invoice.created;
      rows.push({
        at: new Date(paidAt * 1_000),
        amountBaht: baht(invoice.amount_paid),
        source: "bundle",
        customerKey: email,
      });
    }
    return rows;
  }));
  return groups.flat();
}

async function loadStripeWindowCash(cashFrom: Date, nowMs: number): Promise<{
  cashEvents: RevenueCashEvent[];
  bundleReceipts: RevenueReceiptEvent[];
}> {
  if (
    stripeWindowCache
    && stripeWindowCache.expiresAt > nowMs
    && stripeWindowCache.coveredFromMs <= cashFrom.getTime()
  ) {
    return {
      cashEvents: stripeWindowCache.cashEvents.filter((e) => e.at.getTime() >= cashFrom.getTime()),
      bundleReceipts: stripeWindowCache.bundleReceipts,
    };
  }

  const cashEvents: RevenueCashEvent[] = [];
  const createdGte = Math.floor(cashFrom.getTime() / 1_000);
  const [bundleReceipts] = await Promise.all([
    getBundleReceipts(),
    (async () => {
      for await (const charge of stripe.charges.list({ created: { gte: createdGte }, limit: 100 })) {
        if (!charge.paid || charge.status !== "succeeded" || charge.currency.toLowerCase() !== "thb") continue;
        cashEvents.push({
          at: new Date(charge.created * 1_000),
          amountBaht: baht(charge.amount),
          refundedBaht: 0,
          source: "stripe",
        });
      }
      for await (const refund of stripe.refunds.list({ created: { gte: createdGte }, limit: 100 })) {
        if (refund.status !== "succeeded" || refund.currency.toLowerCase() !== "thb") continue;
        cashEvents.push({
          at: new Date(refund.created * 1_000),
          amountBaht: 0,
          refundedBaht: baht(refund.amount),
          source: "stripe",
        });
      }
    })(),
  ]);

  stripeWindowCache = {
    expiresAt: nowMs + STRIPE_WINDOW_CACHE_TTL_MS,
    coveredFromMs: cashFrom.getTime(),
    cashEvents,
    bundleReceipts,
  };

  return { cashEvents: [...cashEvents], bundleReceipts };
}

function computeBangkokMtdPace(cashEvents: readonly RevenueCashEvent[], now: Date) {
  const bkkToday = bangkokDate(now); // YYYY-MM-DD
  const [yearStr, monthStr, dayStr] = bkkToday.split("-");
  const year = Number(yearStr);
  const month = Number(monthStr);
  const mtdDayOfMonth = Math.max(1, Number(dayStr));
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const monthStart = new Date(`${yearStr}-${monthStr}-01T00:00:00+07:00`);

  let mtdGross = 0;
  for (const ev of cashEvents) {
    if (ev.at.getTime() < monthStart.getTime() || ev.at.getTime() > now.getTime()) continue;
    if (ev.source === "manual") mtdGross += Math.max(0, ev.amountBaht);
    else mtdGross += Math.max(0, ev.amountBaht) - Math.max(0, ev.refundedBaht);
  }
  const mtdProjectedMonthly = Math.max(0, Math.round((mtdGross / mtdDayOfMonth) * daysInMonth));
  return { mtdGross, mtdDayOfMonth, daysInMonth, mtdProjectedMonthly };
}

function buildInsights(input: {
  currentGross: number;
  previousGross: number;
  changePct: number | null;
  activeCreators: number;
  activePayingCustomers: number;
  creatorRatePct: number;
  recurringMonthly: number;
  prepaidMonthly: number;
}) {
  const direction = input.changePct == null
    ? { tone: "neutral" as const, title: "เริ่มเก็บฐานเทียบ", detail: "ช่วงก่อนหน้ายังไม่มีรายได้พอให้เทียบ" }
    : input.changePct >= 0
      ? { tone: "positive" as const, title: `รายได้โต ${Math.round(input.changePct)}%`, detail: `มากกว่าช่วงก่อน ฿${money(input.currentGross - input.previousGross)}` }
      : { tone: "attention" as const, title: `รายได้ลด ${Math.abs(Math.round(input.changePct))}%`, detail: `น้อยกว่าช่วงก่อน ฿${money(input.previousGross - input.currentGross)}` };

  const inactivePayers = Math.max(0, input.activePayingCustomers - input.activeCreators);
  const creator = inactivePayers === 0
    ? { tone: "positive" as const, title: "ลูกค้าจ่ายกลับมาสร้างครบ", detail: `MAPC ${input.activeCreators} คน · อัตรากลับมา ${input.creatorRatePct}%` }
    : { tone: "attention" as const, title: `ยังดึงกลับได้อีก ${inactivePayers} คน`, detail: `ลูกค้าจ่ายจริงที่ยังไม่สร้างงานใน 30 วัน` };

  const monthlyBase = input.recurringMonthly + input.prepaidMonthly;
  const prepaidShare = pct(input.prepaidMonthly, monthlyBase);
  const renewal = prepaidShare >= 25
    ? { tone: "attention" as const, title: `ฐานรายได้ ${prepaidShare}% ไม่ต่ออายุเอง`, detail: "ต้องมีแคมเปญต่ออายุก่อนสิทธิ์หมด" }
    : { tone: "neutral" as const, title: "ฐานรายได้ต่ออายุค่อนข้างแข็งแรง", detail: `ส่วนจ่ายล่วงหน้า ${prepaidShare}% ของมูลค่ารายเดือน` };
  return [direction, creator, renewal];
}

export async function getRevenueGrowthDashboard(
  days: RevenueRangeDays,
  now: Date = new Date(),
): Promise<RevenueGrowthDashboardData> {
  await ensureStripeConfig();
  const windowFrom = bangkokWindowStart(now, days);
  // Cover at least 2× range and at least 62 days so 30d comparison + MTD always fit.
  const cashFrom = new Date(now.getTime() - Math.max(days * 2 + 2, 62) * DAY_MS);

  const [
    planConfig,
    payments,
    abandonedRows,
    cohorts,
    northStar,
    history,
    lifetime,
    stripeWindow,
    featureRequests,
    paidUsersTotal,
    pastDueUserRows,
    pastDueReminders,
    foundingCoupon,
    foundingConfirmedWindow,
    couponRedemptionsWindow,
    affiliateUserRows,
  ] = await Promise.all([
    getPlanConfig(),
    prisma.payment.findMany({
      where: { status: "PAID" },
      select: {
        userId: true,
        plan: true,
        amount: true,
        periodDays: true,
        paidAt: true,
        createdAt: true,
        manual: true,
        note: true,
        user: { select: { email: true, role: true } },
      },
      orderBy: { createdAt: "asc" },
    }),
    prisma.payment.findMany({
      where: {
        status: { in: ["FAILED", "PENDING"] },
        createdAt: { gte: windowFrom, lte: now },
      },
      select: {
        userId: true,
        plan: true,
        periodDays: true,
        user: { select: { email: true, role: true } },
      },
    }),
    getRevenueCohorts(now),
    getSubscriptionNorthStar(now),
    prisma.northStarDailySnapshot.findMany({
      orderBy: { snapshotDate: "desc" },
      take: 31,
      select: {
        snapshotDate: true,
        activeCreators: true,
        activePayingCustomers: true,
        activeRecurringPayers: true,
        videoCreators: true,
        scriptCreators: true,
        imageCreators: true,
      },
    }),
    getLifetimeCashCollected(),
    loadStripeWindowCash(cashFrom, now.getTime()),
    prisma.supportTicket.findMany({
      where: {
        OR: [
          { category: "FEATURE_REQUEST" },
          { recommendedAction: "ADD_FEATURE" },
        ],
      },
      select: { message: true, auditNote: true, impactNote: true },
      orderBy: { updatedAt: "desc" },
      take: 200,
    }),
    prisma.user.count({ where: { plan: { in: ["PRO", "BUSINESS"] } } }),
    prisma.user.findMany({
      where: { subStatus: "past_due", suspended: false },
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        plan: true,
        billingPeriod: true,
        planExpiresAt: true,
      },
      orderBy: { updatedAt: "desc" },
      take: 25,
    }),
    prisma.pastDueReminderLog.groupBy({
      by: ["userId"],
      where: { status: { in: ["DELIVERED", "PARTIAL"] } },
      _count: { _all: true },
    }),
    prisma.coupon.findUnique({
      where: { code: "FOUNDING100" },
      select: { usedCount: true, maxUses: true },
    }),
    prisma.foundingReservation.count({
      where: { status: "CONFIRMED", confirmedAt: { gte: windowFrom, lte: now } },
    }),
    prisma.couponRedemption.findMany({
      where: { redeemedAt: { gte: windowFrom, lte: now } },
      select: { coupon: { select: { type: true } } },
    }),
    prisma.user.findMany({
      where: { affiliateRefCode: { not: null } },
      select: { id: true, email: true, role: true, affiliateRefCode: true },
    }),
  ]);

  const cashEvents: RevenueCashEvent[] = [...stripeWindow.cashEvents];
  const receipts: RevenueReceiptEvent[] = [...stripeWindow.bundleReceipts];

  // Track first-ever >฿0 plan payment per user & trial_preserved markers for waterfall & funnel.
  const firstPlanPaidAtByUser = new Map<string, number>();
  const trialPreservedUsersAll = new Set<string>();
  let committedStartedInWindow = 0;

  for (const payment of payments) {
    const at = payment.paidAt ?? payment.createdAt;
    const customerKey = payment.user.email.trim().toLowerCase();
    const amountBaht = baht(payment.amount);
    if (payment.manual) {
      cashEvents.push({ at, amountBaht, refundedBaht: 0, source: "manual" });
      receipts.push({ at, amountBaht, source: "manual", customerKey });
    } else {
      receipts.push({
        at,
        amountBaht,
        source: payment.note === "credits" ? "credit" : "studio",
        customerKey,
      });
    }

    if (!isInternalAdminAccount(payment.user)) {
      if (payment.amount === 0 && payment.note === "trial_preserved") {
        trialPreservedUsersAll.add(payment.userId);
        if (at >= windowFrom && at <= now) committedStartedInWindow += 1;
      } else if (payment.amount > 0 && payment.periodDays > 0 && payment.note !== "credits") {
        const ms = at.getTime();
        const prev = firstPlanPaidAtByUser.get(payment.userId);
        if (prev === undefined || ms < prev) firstPlanPaidAtByUser.set(payment.userId, ms);
      }
    }
  }

  // Compute MRR Waterfall & Committed Trial conversion in the selected window.
  const newMrrByUser = new Map<string, number>();
  const renewalMrrByUser = new Map<string, number>();
  const paidUsersInWindow = new Set<string>();
  let convertedFromCommittedInWindow = 0;
  const countedCommittedConverted = new Set<string>();

  for (const payment of payments) {
    if (isInternalAdminAccount(payment.user)) continue;
    if (payment.amount <= 0) continue;
    const at = payment.paidAt ?? payment.createdAt;
    if (at < windowFrom || at > now) continue;
    paidUsersInWindow.add(payment.userId);

    if (payment.periodDays <= 0 || payment.note === "credits") continue;
    const monthlyEquiv = payment.periodDays >= 300
      ? baht(payment.amount) / 12
      : baht(payment.amount);
    const firstMs = firstPlanPaidAtByUser.get(payment.userId);
    if (firstMs !== undefined && at.getTime() === firstMs) {
      newMrrByUser.set(payment.userId, monthlyEquiv);
      if (trialPreservedUsersAll.has(payment.userId) && !countedCommittedConverted.has(payment.userId)) {
        countedCommittedConverted.add(payment.userId);
        convertedFromCommittedInWindow += 1;
      }
    } else {
      renewalMrrByUser.set(payment.userId, monthlyEquiv);
    }
  }

  const newMrr = [...newMrrByUser.values()].reduce((s, v) => s + v, 0);
  const renewalMrr = [...renewalMrrByUser.values()].reduce((s, v) => s + v, 0);

  // Checkout abandonment (exclude internal users & users who ended up paying in this window).
  const abandonCountByUser = new Map<string, number>();
  const proMonthlyUsers = new Set<string>();
  const proAnnualUsers = new Set<string>();
  const businessUsers = new Set<string>();
  let abandonedSessions = 0;

  for (const row of abandonedRows) {
    if (isInternalAdminAccount(row.user)) continue;
    if (paidUsersInWindow.has(row.userId)) continue;
    abandonedSessions += 1;
    abandonCountByUser.set(row.userId, (abandonCountByUser.get(row.userId) ?? 0) + 1);
    if (row.plan === "BUSINESS") businessUsers.add(row.userId);
    else if (row.periodDays >= 300) proAnnualUsers.add(row.userId);
    else proMonthlyUsers.add(row.userId);
  }
  const repeatAbandonUsers = [...abandonCountByUser.values()].filter((c) => c >= 2).length;

  // Past-due dunning rescue accounts with expected monthly value & reminder count.
  const reminderCountMap = new Map(pastDueReminders.map((r) => [r.userId, r._count._all]));
  const pastDueAccounts: PastDueRecoveryAccount[] = pastDueUserRows
    .filter((u) => !isInternalAdminAccount(u))
    .map((u) => ({
      id: u.id,
      name: u.name,
      email: u.email,
      plan: u.plan,
      billingPeriod: u.billingPeriod,
      stillEntitled: Boolean(u.planExpiresAt && u.planExpiresAt > now && (u.plan === "PRO" || u.plan === "BUSINESS")),
      remindersDelivered: reminderCountMap.get(u.id) ?? 0,
    }));

  const pastDueExpectedMonthlyThb = pastDueAccounts.reduce((sum, u) => {
    const basePrice = u.plan === "BUSINESS" ? planConfig.business.price : planConfig.pro.price;
    const monthly = u.billingPeriod === "annual" ? (basePrice * ANNUAL_PRICE_MONTHS) / 12 : basePrice;
    return sum + monthly;
  }, 0);

  // Affiliate & Coupon attribution
  const affiliateStats = new Map<string, { signups: number; payers: number }>();
  for (const u of affiliateUserRows) {
    if (isInternalAdminAccount(u) || !u.affiliateRefCode) continue;
    const code = u.affiliateRefCode.trim();
    if (!code) continue;
    const cur = affiliateStats.get(code) ?? { signups: 0, payers: 0 };
    cur.signups += 1;
    if (firstPlanPaidAtByUser.has(u.id)) cur.payers += 1;
    affiliateStats.set(code, cur);
  }
  const affiliates = [...affiliateStats.entries()]
    .map(([refCode, v]) => ({ refCode, signups: v.signups, payers: v.payers }))
    .sort((a, b) => b.payers - a.payers || b.signups - a.signups)
    .slice(0, 6);

  let couponDiscountWindow = 0;
  let couponGrantWindow = 0;
  for (const r of couponRedemptionsWindow) {
    if (r.coupon.type === "DISCOUNT") couponDiscountWindow += 1;
    else couponGrantWindow += 1;
  }

  const cash = summarizeRevenuePeriod({ now, days, cashEvents, receipts });
  const monthlyCash = days === 30
    ? cash
    : summarizeRevenuePeriod({ now, days: 30, cashEvents, receipts });
  const mtd = computeBangkokMtdPace(cashEvents, now);
  const recurringMonthly = cohorts.recurringMrr + cohorts.bundleMrr;

  const requestText = featureRequests.map((ticket) => [
    ticket.message,
    ticket.auditNote,
    ticket.impactNote,
  ].filter(Boolean).join(" ").toLowerCase());
  const brollFeatureRequests = requestText.filter((text) => /b[\s-]?roll|ฟุตเทจ|ภาพแทรก/u.test(text)).length;
  const faceConsistencyRequests = requestText.filter((text) => /face[\s-]?lock|same character|character consistency|หน้าเหมือน|ใบหน้า|คนเดิม|ตัวละครเดิม/u.test(text)).length;

  const insights = buildInsights({
    currentGross: cash.currentGross,
    previousGross: cash.previousGross,
    changePct: cash.changePct,
    activeCreators: northStar.activeCreators,
    activePayingCustomers: northStar.activePayingCustomers,
    creatorRatePct: northStar.creatorRatePct,
    recurringMonthly,
    prepaidMonthly: cohorts.prepaidMrr,
  });

  const growthPlan = buildRevenueGrowthOpportunityPlan({
    activeCreators: northStar.activeCreators,
    activePayingCustomers: northStar.activePayingCustomers,
    videoCreators: northStar.outcomes.videoCreators,
    imageCreators: northStar.outcomes.imageCreators,
    prepaidMonthlyEquivalent: cohorts.prepaidMrr,
    activeMonthlyValue: cohorts.mrr,
    brollFeatureRequests,
    faceConsistencyRequests,
  });

  const mapcGap = Math.max(0, northStar.activePayingCustomers - northStar.activeCreators);
  const dynamicSignals = buildDynamicRevenueSignals({
    pastDueUsers: cohorts.pastDue.users,
    pastDueExpectedMonthlyThb,
    committedTrialUsers: cohorts.committedTrialing.users,
    committedTrialExpectedMonthlyThb: cohorts.committedTrialing.expectedMonthlyThb,
    abandonedUsersWindow: abandonCountByUser.size,
    repeatAbandonersWindow: repeatAbandonUsers,
    businessAbandonersWindow: businessUsers.size,
    dormantPayers: mapcGap,
    activePayingCustomers: northStar.activePayingCustomers,
    prepaidExpiring90dUsers: cohorts.prepaidExpiry.within90Days,
    prepaidExpiring90dMrr: cohorts.prepaidExpiry.within90DaysMrr,
    cancelingPayers: cohorts.payingCanceling,
    mrrAtRisk: cohorts.mrrAtRisk,
    brollFeatureRequests,
  });

  return {
    range: {
      days,
      since: windowFrom.toISOString(),
      until: now.toISOString(),
    },
    planPrices: {
      pro: planConfig.pro.price,
      business: planConfig.business.price,
    },
    northStar: {
      metric: "MAPC",
      activeCreators: northStar.activeCreators,
      activePayingCustomers: northStar.activePayingCustomers,
      activeRecurringPayers: northStar.activeRecurringPayers,
      creatorRatePct: northStar.creatorRatePct,
      monthlyCreators: northStar.monthlyCreators,
      annualCreators: northStar.annualCreators,
      outcomes: northStar.outcomes,
      asOf: northStar.asOf,
      formula: northStar.formula,
      history: history.reverse().map((row) => ({
        date: row.snapshotDate,
        activeCreators: row.activeCreators,
        activePayingCustomers: row.activePayingCustomers || row.activeRecurringPayers,
        videoCreators: row.videoCreators,
        scriptCreators: row.scriptCreators,
        imageCreators: row.imageCreators,
      })),
    },
    goal: {
      monthlyRevenueTarget: MONTHLY_REVENUE_TARGET,
      last30DaysGross: monthlyCash.currentGross,
      progressPct: Math.min(100, pct(monthlyCash.currentGross, MONTHLY_REVENUE_TARGET)),
      gap: Math.max(0, MONTHLY_REVENUE_TARGET - monthlyCash.currentGross),
      ...mtd,
    },
    cash: { ...cash, lifetimeGross: lifetime.total },
    base: {
      activePayingCustomers: cohorts.payingTotal,
      paidUsersTotal,
      recurringMonthly,
      prepaidMonthlyEquivalent: cohorts.prepaidMrr,
      activeMonthlyValue: cohorts.mrr,
      directMrr: cohorts.directMrr,
      bundleMrr: cohorts.bundleMrr,
      arr: cohorts.arr,
      deferredRevenue: cohorts.deferredRevenue,
      creditRevenue: cohorts.creditRevenue,
      creditBuyers: cohorts.creditBuyers,
      directPayers: cohorts.directPayingTotal,
      bundlePayers: cohorts.bundleActive,
      payingCanceling: cohorts.payingCanceling,
      mrrAtRisk: cohorts.mrrAtRisk,
      trials: cohorts.trialActive,
      free: cohorts.free,
      comped: cohorts.compedPaid,
      lapsed: cohorts.lapsedPayers,
      prepaidExpiry: {
        nextAt: cohorts.prepaidExpiry.nextAt ? cohorts.prepaidExpiry.nextAt.toISOString() : null,
        within90Days: cohorts.prepaidExpiry.within90Days,
        within90DaysMrr: cohorts.prepaidExpiry.within90DaysMrr,
        firstMonth: cohorts.prepaidExpiry.firstMonth,
        lastMonth: cohorts.prepaidExpiry.lastMonth,
        customers: cohorts.prepaidExpiry.customers,
      },
    },
    mrrWaterfall: {
      newMrr,
      newCustomers: newMrrByUser.size,
      renewalMrr,
      renewalCustomers: renewalMrrByUser.size,
      atRiskCancelingMrr: cohorts.mrrAtRisk,
      cancelingCustomers: cohorts.payingCanceling,
      pastDueUsers: cohorts.pastDue.users,
      lapsedPayers: cohorts.lapsedPayers,
      activeMrr: cohorts.mrr,
    },
    recovery: {
      committedTrials: {
        users: cohorts.committedTrialing.users,
        expectedMonthlyThb: cohorts.committedTrialing.expectedMonthlyThb,
        earliestChargeDate: cohorts.committedTrialing.firstChargeDates.earliest,
        latestChargeDate: cohorts.committedTrialing.firstChargeDates.latest,
        startedInWindow: committedStartedInWindow,
        convertedInWindow: convertedFromCommittedInWindow,
      },
      pastDue: {
        users: cohorts.pastDue.users,
        stillEntitled: cohorts.pastDue.stillEntitled,
        lapsed: cohorts.pastDue.lapsed,
        expectedMonthlyThb: pastDueExpectedMonthlyThb,
        accounts: pastDueAccounts,
      },
      checkoutAbandonment: {
        sessions: abandonedSessions,
        uniqueUsers: abandonCountByUser.size,
        repeatUsers: repeatAbandonUsers,
        proMonthlyUsers: proMonthlyUsers.size,
        proAnnualUsers: proAnnualUsers.size,
        businessUsers: businessUsers.size,
      },
      attribution: {
        foundingUsed: foundingCoupon?.usedCount ?? 0,
        foundingMax: foundingCoupon?.maxUses ?? 100,
        foundingConfirmedWindow,
        couponDiscountWindow,
        couponGrantWindow,
        affiliates,
      },
    },
    dynamicSignals,
    insights,
    growthPlan,
    teamActions: [
      { team: "Content", focus: "ดึงคนจ่ายกลับมา", action: `ทำชุด Use case สำหรับ ${mapcGap} คนที่ยังไม่สร้างงาน`, measure: "MAPC" },
      { team: "Graphic", focus: "ข้อเสนอเดียว ภาพชัด", action: "แตก 3 มุมภาพจากสารหลักเดียว", measure: "คลิกต่อชิ้น" },
      { team: "Editor", focus: "Hook ให้หยุดดู", action: "ตัด Hook 3 แบบต่อแคมเปญ", measure: "ดู 3 วินาที" },
      { team: "Media", focus: "รู้ว่าเงินมาจากไหน", action: "ติด UTM แยกทุกชิ้นก่อนเพิ่มงบ", measure: "รายได้ต่อแคมเปญ" },
    ],
  };
}
