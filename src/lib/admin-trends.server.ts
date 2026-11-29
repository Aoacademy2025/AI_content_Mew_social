/**
 * Daily Trend & Morning Triage (CONTEXT.md § Operations & Admin) — behind /admin's overview.
 * One question only: "how is today going, and what needs immediate action?".
 * Per ADR 0062 this surface renders NO money amounts; จ่ายจริง is a COUNT of paid payments.
 *
 * Day boundary is Asia/Bangkok midnight everywhere (UTC+7, no DST):
 *   SQLite  date(col / 1000, 'unixepoch', '+7 hours')   — DateTime columns are epoch-ms integers
 *   JS      Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Bangkok' })
 * The comparison period is the equal-length window immediately before the current one.
 */
import { Prisma } from "@prisma/client";
import { prisma } from "./prisma";
import { classifyJobError } from "./job-failure-class";
import { readDisk } from "./storage-health";
import { getSubscriptionNorthStar } from "./subscription-north-star.server";
import { readManagedStockMonthlyStatus } from "./managed-stock.server";
import { isInternalAdminAccount } from "./admin-internal-accounts";

export type TrendDay = {
  date: string;
  signups: number;
  rendersDone: number;
  exportsDone: number;
  failedSystem: number;
  failedCustomer: number;
  quotaHits?: number;
  paidPayments: number;
  newPaidPayments?: number;
  repeatOrCreditPayments?: number;
  committedTrialsStarted?: number;
};

export type TrendTotals = {
  signups: number;
  rendersDone: number;
  exportsDone: number;
  failedSystem: number;
  failedCustomer: number;
  quotaHits?: number;
  paidPayments: number;
  newPaidPayments?: number;
  repeatOrCreditPayments?: number;
  committedTrialsStarted?: number;
};

export type AdminTriage = {
  pastDueUsers: number;
  dormantPayers: number;
  committedTrialingUsers: number;
  openTickets: number;
  openPaidTickets: number;
  staleProcessingJobs: number;
  pexelsUsedPct: number | null;
};

export type AdminTrends = {
  days: 14 | 30;
  timezone: "Asia/Bangkok";
  series: TrendDay[];
  totals: { current: TrendTotals; previous: TrendTotals };
  secondary: { serverErrorNotifications: number; frontendErrors: number };
  northStar: {
    snapshotDate: string;
    activeCreators: number;
    activePayingCustomers: number;
    activeRecurringPayers?: number;
    dormantPayers?: number;
    source?: "live" | "snapshot";
    deltaActiveCreatorsVs30d: number | null;
  } | null;
  queue: { renderQueued: number; videoJobsQueued: number };
  openTickets: number;
  diskUsedPercent: number | null;
  triage?: AdminTriage;
};

const DAY_MS = 24 * 60 * 60 * 1_000;
const STALE_JOB_MS = 20 * 60 * 1_000;
const BANGKOK_DAY = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Bangkok" });
const NORTH_STAR_COMPARE_DAYS = 30;

function bangkokDayKey(at: Date): string {
  return BANGKOK_DAY.format(at);
}

function bangkokDayStart(dayKey: string): Date {
  return new Date(`${dayKey}T00:00:00+07:00`);
}

function shiftDayKey(dayKey: string, deltaDays: number): string {
  return bangkokDayKey(new Date(bangkokDayStart(dayKey).getTime() + deltaDays * DAY_MS));
}

/** `?days=14|30`; anything else (absent, 7, junk) is the 30-day default. */
export function coerceTrendDays(raw: string | null | undefined): 14 | 30 {
  return raw === "14" ? 14 : 30;
}

export { defaultTrendDays } from "./admin-trends-shared";

function emptyTotals(): Required<TrendTotals> {
  return {
    signups: 0,
    rendersDone: 0,
    exportsDone: 0,
    failedSystem: 0,
    failedCustomer: 0,
    quotaHits: 0,
    paidPayments: 0,
    newPaidPayments: 0,
    repeatOrCreditPayments: 0,
    committedTrialsStarted: 0,
  };
}

type DayCountRow = { d: string | null; c: number | bigint };
type FailureRow = { d: string | null; text: string | null };
type PaymentEventRow = {
  userId: string;
  d: string | null;
  atMs: number | bigint | null;
  note: string | null;
  periodDays: number | bigint;
};

function countsByDay(rows: DayCountRow[]): Map<string, number> {
  const byDay = new Map<string, number>();
  for (const row of rows) {
    if (!row.d) continue;
    byDay.set(row.d, (byDay.get(row.d) ?? 0) + Number(row.c));
  }
  return byDay;
}

// Shared SQL predicate excluding ADMIN, duckyhero@gmail.com, and @aoacademy accounts.
const EXTERNAL_USER_FILTER = Prisma.sql`
  (u."id" IS NULL OR (
    u."role" != 'ADMIN'
    AND lower(u."email") != 'duckyhero@gmail.com'
    AND lower(u."email") NOT LIKE '%@aoacademy%'
  ))
`;

async function findNearestPriorSnapshot(anchorDate: string) {
  const exactKey = shiftDayKey(anchorDate, -NORTH_STAR_COMPARE_DAYS);
  const exact = await prisma.northStarDailySnapshot.findUnique({ where: { snapshotDate: exactKey } });
  if (exact) return exact;
  const minKey = shiftDayKey(exactKey, -2);
  const maxKey = shiftDayKey(exactKey, 2);
  const candidates = await prisma.northStarDailySnapshot.findMany({
    where: { snapshotDate: { gte: minKey, lte: maxKey } },
    orderBy: { snapshotDate: "desc" },
    take: 5,
  });
  return candidates[0] ?? null;
}

export async function getAdminTrends(days: 14 | 30, now: Date = new Date()): Promise<AdminTrends> {
  const todayKey = bangkokDayKey(now);
  const currentDays: string[] = [];
  for (let i = days - 1; i >= 0; i -= 1) currentDays.push(shiftDayKey(todayKey, -i));
  const previousDays = new Set(currentDays.map((day) => shiftDayKey(day, -days)));

  const currentStart = bangkokDayStart(currentDays[0]);
  const previousStart = new Date(currentStart.getTime() - days * DAY_MS);
  const staleCutoff = new Date(now.getTime() - STALE_JOB_MS);

  const managedGemini = process.env.MANAGED_GEMINI === "1";

  const [
    signupRows,
    renderRows,
    videoFailureRows,
    renderFailureRows,
    paymentRows,
    earliestPlanPayRows,
    committedTrialDayRows,
    serverErrorNotifications,
    frontendErrors,
    renderQueued,
    videoJobsQueued,
    openTicketRows,
    staleProcessingJobs,
    statusUsers,
    liveNorthStar,
    latestSnapshot,
    managedStockMonthly,
    disk,
  ] = await Promise.all([
    prisma.$queryRaw<DayCountRow[]>(Prisma.sql`
      SELECT date(u."createdAt" / 1000, 'unixepoch', '+7 hours') AS d, COUNT(*) AS c
      FROM "User" u
      WHERE u."createdAt" >= ${previousStart}
        AND u."role" != 'ADMIN'
        AND lower(u."email") != 'duckyhero@gmail.com'
        AND lower(u."email") NOT LIKE '%@aoacademy%'
      GROUP BY d
    `),
    prisma.$queryRaw<(DayCountRow & { type: string })[]>(Prisma.sql`
      SELECT r."type" AS type,
             date(COALESCE(r."finishedAt", r."createdAt") / 1000, 'unixepoch', '+7 hours') AS d,
             COUNT(*) AS c
      FROM "RenderJob" r
      LEFT JOIN "User" u ON u."id" = r."userId"
      WHERE r."status" = 'DONE'
        AND r."type" IN ('RENDER', 'BURN')
        AND COALESCE(r."finishedAt", r."createdAt") >= ${previousStart}
        AND ${EXTERNAL_USER_FILTER}
      GROUP BY r."type", d
    `),
    prisma.$queryRaw<FailureRow[]>(Prisma.sql`
      SELECT date(COALESCE(v."finishedAt", v."updatedAt") / 1000, 'unixepoch', '+7 hours') AS d,
             v."errorMessage" AS text
      FROM "VideoJob" v
      LEFT JOIN "User" u ON u."id" = v."userId"
      WHERE v."status" = 'failed'
        AND COALESCE(v."finishedAt", v."updatedAt") >= ${previousStart}
        AND ${EXTERNAL_USER_FILTER}
    `),
    prisma.$queryRaw<FailureRow[]>(Prisma.sql`
      SELECT date(COALESCE(r."finishedAt", r."createdAt") / 1000, 'unixepoch', '+7 hours') AS d,
             r."error" AS text
      FROM "RenderJob" r
      LEFT JOIN "User" u ON u."id" = r."userId"
      WHERE r."status" = 'FAILED'
        AND r."parentJobId" IS NULL
        AND COALESCE(r."finishedAt", r."createdAt") >= ${previousStart}
        AND ${EXTERNAL_USER_FILTER}
    `),
    // จ่ายจริง = a PAID payment ABOVE ฿0 ("amount" > 0 in SQL). Counts only, never ฿ amounts (ADR 0062).
    prisma.$queryRaw<PaymentEventRow[]>(Prisma.sql`
      SELECT p."userId" AS userId,
             date(p."paidAt" / 1000, 'unixepoch', '+7 hours') AS d,
             p."paidAt" AS atMs,
             p."note" AS note,
             p."periodDays" AS periodDays
      FROM "Payment" p
      LEFT JOIN "User" u ON u."id" = p."userId"
      WHERE p."status" = 'PAID' AND "amount" > 0 AND p."paidAt" >= ${previousStart}
        AND ${EXTERNAL_USER_FILTER}
    `),
    prisma.$queryRaw<Array<{ userId: string; minPaidAt: number | bigint | null }>>(Prisma.sql`
      SELECT p."userId" AS userId, MIN(COALESCE(p."paidAt", p."createdAt")) AS minPaidAt
      FROM "Payment" p
      LEFT JOIN "User" u ON u."id" = p."userId"
      WHERE p."status" = 'PAID'
        AND "amount" > 0
        AND p."periodDays" > 0
        AND (p."note" IS NULL OR p."note" != 'credits')
        AND ${EXTERNAL_USER_FILTER}
      GROUP BY p."userId"
    `),
    prisma.$queryRaw<DayCountRow[]>(Prisma.sql`
      SELECT date(COALESCE(p."paidAt", p."createdAt") / 1000, 'unixepoch', '+7 hours') AS d,
             COUNT(*) AS c
      FROM "Payment" p
      LEFT JOIN "User" u ON u."id" = p."userId"
      WHERE p."status" = 'PAID'
        AND p."amount" = 0
        AND p."note" = 'trial_preserved'
        AND COALESCE(p."paidAt", p."createdAt") >= ${previousStart}
        AND ${EXTERNAL_USER_FILTER}
      GROUP BY d
    `),
    prisma.notification.count({
      where: {
        type: "ERROR_SYSTEM",
        createdAt: { gte: currentStart },
        NOT: [
          { title: { startsWith: "เพิ่มคำตัดซับใหม่" } },
          { title: { startsWith: "คำประสมรอตรวจ" } },
        ],
      },
    }),
    prisma.telemetryEvent.count({ where: { name: "frontend_error", createdAt: { gte: currentStart } } }),
    prisma.renderJob.count({ where: { status: "QUEUED" } }),
    prisma.videoJob.count({ where: { status: "queued" } }),
    prisma.supportTicket.findMany({
      where: { status: "OPEN" },
      select: {
        userId: true,
        user: {
          select: {
            email: true,
            role: true,
            bundleStatus: true,
            bundleAccessExpiresAt: true,
            bundleAmountThb: true,
          },
        },
      },
    }),
    prisma.videoJob.count({
      where: {
        status: { in: ["queued", "processing"] },
        createdAt: { lt: staleCutoff },
      },
    }),
    prisma.user.findMany({
      where: {
        suspended: false,
        subStatus: { in: ["past_due", "trialing"] },
      },
      select: {
        id: true,
        email: true,
        role: true,
        plan: true,
        subStatus: true,
        stripeSubscriptionId: true,
      },
    }),
    getSubscriptionNorthStar(now),
    prisma.northStarDailySnapshot.findFirst({ orderBy: { snapshotDate: "desc" } }),
    readManagedStockMonthlyStatus(now).catch(() => []),
    readDisk("/").catch(() => null),
  ]);

  const signups = countsByDay(signupRows);
  const rendersDone = countsByDay(renderRows.filter((row) => row.type === "RENDER"));
  const exportsDone = countsByDay(renderRows.filter((row) => row.type === "BURN"));
  const committedTrialsStarted = countsByDay(committedTrialDayRows);

  const firstPaidMap = new Map<string, number>();
  for (const row of earliestPlanPayRows) {
    if (row.minPaidAt != null) firstPaidMap.set(row.userId, Number(row.minPaidAt));
  }

  const paidPayments = new Map<string, number>();
  const newPaidPayments = new Map<string, number>();
  const repeatOrCreditPayments = new Map<string, number>();
  for (const row of paymentRows) {
    if (!row.d) continue;
    paidPayments.set(row.d, (paidPayments.get(row.d) ?? 0) + 1);
    const isPlan = Number(row.periodDays) > 0 && row.note !== "credits";
    const firstMs = firstPaidMap.get(row.userId);
    const rowMs = row.atMs != null ? Number(row.atMs) : NaN;
    if (isPlan && firstMs != null && rowMs === firstMs) {
      newPaidPayments.set(row.d, (newPaidPayments.get(row.d) ?? 0) + 1);
    } else {
      repeatOrCreditPayments.set(row.d, (repeatOrCreditPayments.get(row.d) ?? 0) + 1);
    }
  }

  const failedSystem = new Map<string, number>();
  const failedCustomer = new Map<string, number>();
  const quotaHits = new Map<string, number>();
  for (const row of [...videoFailureRows, ...renderFailureRows]) {
    if (!row.d) continue;
    const kind = classifyJobError(row.text, managedGemini);
    if (kind === "noise") continue;
    if (kind === "quota") {
      quotaHits.set(row.d, (quotaHits.get(row.d) ?? 0) + 1);
      continue;
    }
    const bucket = kind === "system" ? failedSystem : failedCustomer;
    bucket.set(row.d, (bucket.get(row.d) ?? 0) + 1);
  }

  const dayOf = (date: string): Required<TrendDay> => ({
    date,
    signups: signups.get(date) ?? 0,
    rendersDone: rendersDone.get(date) ?? 0,
    exportsDone: exportsDone.get(date) ?? 0,
    failedSystem: failedSystem.get(date) ?? 0,
    failedCustomer: failedCustomer.get(date) ?? 0,
    quotaHits: quotaHits.get(date) ?? 0,
    paidPayments: paidPayments.get(date) ?? 0,
    newPaidPayments: newPaidPayments.get(date) ?? 0,
    repeatOrCreditPayments: repeatOrCreditPayments.get(date) ?? 0,
    committedTrialsStarted: committedTrialsStarted.get(date) ?? 0,
  });

  const sum = (dates: Iterable<string>): Required<TrendTotals> => {
    const totals = emptyTotals();
    for (const date of dates) {
      const day = dayOf(date);
      totals.signups += day.signups;
      totals.rendersDone += day.rendersDone;
      totals.exportsDone += day.exportsDone;
      totals.failedSystem += day.failedSystem;
      totals.failedCustomer += day.failedCustomer;
      totals.quotaHits += day.quotaHits;
      totals.paidPayments += day.paidPayments;
      totals.newPaidPayments += day.newPaidPayments;
      totals.repeatOrCreditPayments += day.repeatOrCreditPayments;
      totals.committedTrialsStarted += day.committedTrialsStarted;
    }
    return totals;
  };

  const series = currentDays.map(dayOf);

  // Live MAPC wins whenever real paying customers exist so /admin never disagrees with
  // /admin/revenue; falls back to NorthStarDailySnapshot when DB has snapshot-only records.
  let northStar: AdminTrends["northStar"] = null;
  if (liveNorthStar.activePayingCustomers > 0) {
    const prior = await findNearestPriorSnapshot(todayKey);
    northStar = {
      snapshotDate: todayKey,
      activeCreators: liveNorthStar.activeCreators,
      activePayingCustomers: liveNorthStar.activePayingCustomers,
      activeRecurringPayers: liveNorthStar.activeRecurringPayers,
      dormantPayers: Math.max(0, liveNorthStar.activePayingCustomers - liveNorthStar.activeCreators),
      source: "live",
      deltaActiveCreatorsVs30d: prior ? liveNorthStar.activeCreators - prior.activeCreators : null,
    };
  } else if (latestSnapshot) {
    const prior = await findNearestPriorSnapshot(latestSnapshot.snapshotDate);
    northStar = {
      snapshotDate: latestSnapshot.snapshotDate,
      activeCreators: latestSnapshot.activeCreators,
      activePayingCustomers: latestSnapshot.activePayingCustomers,
      activeRecurringPayers: latestSnapshot.activeRecurringPayers,
      dormantPayers: Math.max(0, latestSnapshot.activePayingCustomers - latestSnapshot.activeCreators),
      source: "snapshot",
      deltaActiveCreatorsVs30d: prior ? latestSnapshot.activeCreators - prior.activeCreators : null,
    };
  }

  let pastDueUsers = 0;
  let committedTrialingUsers = 0;
  for (const user of statusUsers) {
    if (isInternalAdminAccount(user)) continue;
    if (user.subStatus === "past_due") {
      pastDueUsers += 1;
    } else if (
      user.subStatus === "trialing"
      && user.stripeSubscriptionId
      && (user.plan === "PRO" || user.plan === "BUSINESS")
      && !firstPaidMap.has(user.id)
    ) {
      committedTrialingUsers += 1;
    }
  }

  const openTickets = openTicketRows.length;
  const openPaidTickets = openTicketRows.filter((row) => {
    if (isInternalAdminAccount(row.user)) return false;
    const hasBundle = row.user.bundleStatus === "ACTIVE"
      && row.user.bundleAccessExpiresAt != null
      && row.user.bundleAccessExpiresAt > now
      && (row.user.bundleAmountThb ?? 0) > 0;
    return firstPaidMap.has(row.userId) || hasBundle;
  }).length;

  const pexelsRow = managedStockMonthly.find((r) => r.provider === "pexels") ?? null;
  const dormantPayers = northStar?.dormantPayers ?? 0;

  return {
    days,
    timezone: "Asia/Bangkok",
    series,
    totals: { current: sum(currentDays), previous: sum(previousDays) },
    secondary: { serverErrorNotifications, frontendErrors },
    northStar,
    queue: { renderQueued, videoJobsQueued },
    openTickets,
    diskUsedPercent: disk ? disk.usedPercent : null,
    triage: {
      pastDueUsers,
      dormantPayers,
      committedTrialingUsers,
      openTickets,
      openPaidTickets,
      staleProcessingJobs,
      pexelsUsedPct: pexelsRow ? pexelsRow.usedPct : null,
    },
  };
}
