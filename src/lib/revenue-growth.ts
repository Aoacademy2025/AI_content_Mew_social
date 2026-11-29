// One definition of the Asia/Bangkok day boundary, shared with the admin stats, trends, and cost routes.
import { bangkokDate, bangkokWindowStart, startOfBangkokDay } from "@/lib/bangkok-day";

export const REVENUE_RANGE_DAYS = [7, 30, 90] as const;
export type RevenueRangeDays = (typeof REVENUE_RANGE_DAYS)[number];

const DAY_MS = 86_400_000;

export type RevenueCashEvent = {
  at: Date;
  amountBaht: number;
  refundedBaht: number;
  source: "stripe" | "manual";
};

export type RevenueReceiptEvent = {
  at: Date;
  amountBaht: number;
  source: "studio" | "bundle" | "credit" | "manual";
  customerKey: string;
};

export type RevenueMix = {
  studio: number;
  bundle: number;
  credit: number;
  manual: number;
  other: number;
  refunds: number;
  reconciliation: number;
};

export type RevenuePeriodSummary = {
  currentGross: number;
  previousGross: number;
  changePct: number | null;
  stripeGross: number;
  stripeNet: number;
  manual: number;
  refunds: number;
  transactions: number;
  /** Distinct customers whose FIRST payment above ฿0 landed in this window. ฿0 ledger rows
   *  are excluded — they are not people paying. */
  newPayers: number;
  /** Distinct customers who paid above ฿0 in this window and had paid before it. */
  repeatPayers: number;
  mix: RevenueMix;
  trend: Array<{ date: string; label: string; current: number; previous: number }>;
};

function finiteMoney(value: number): number {
  return Number.isFinite(value) ? Math.max(0, value) : 0;
}

function inHalfOpenWindow(at: Date, from: Date, untilInclusiveOrExclusive: Date, inclusiveEnd: boolean): boolean {
  const time = at.getTime();
  return inclusiveEnd
    ? time >= from.getTime() && time <= untilInclusiveOrExclusive.getTime()
    : time >= from.getTime() && time < untilInclusiveOrExclusive.getTime();
}

function sumCash(
  events: readonly RevenueCashEvent[],
  from: Date,
  until: Date,
  inclusiveEnd: boolean,
) {
  let stripeGross = 0;
  let refunds = 0;
  let manual = 0;
  let transactions = 0;
  for (const event of events) {
    if (!inHalfOpenWindow(event.at, from, until, inclusiveEnd)) continue;
    const amount = finiteMoney(event.amountBaht);
    const refunded = finiteMoney(event.refundedBaht);
    if (event.source === "manual") manual += amount;
    else {
      stripeGross += amount;
      refunds += refunded;
    }
    if (amount > 0) transactions += 1;
  }
  return {
    stripeGross,
    stripeNet: stripeGross - refunds,
    manual,
    refunds,
    total: stripeGross - refunds + manual,
    transactions,
  };
}

function shortBangkokDateFromKey(dayKey: string): string {
  return new Intl.DateTimeFormat("th-TH", {
    timeZone: "Asia/Bangkok",
    day: "numeric",
    month: "short",
  }).format(new Date(`${dayKey}T12:00:00+07:00`));
}

/**
 * Summarise real customer cash without ever reading Stripe fees.
 *
 * Day buckets are strictly Asia/Bangkok calendar days (`00:00–23:59` UTC+7):
 * `bangkokWindowStart(now, days)` opens at Bangkok midnight `days - 1` days before today,
 * so today's bar starts at 00:00 Bangkok (matching /admin trends) rather than shifting
 * every minute `Date.now()` advances.
 */
export function summarizeRevenuePeriod(input: {
  now: Date;
  days: RevenueRangeDays;
  cashEvents: readonly RevenueCashEvent[];
  receipts: readonly RevenueReceiptEvent[];
}): RevenuePeriodSummary {
  const until = input.now;
  const from = bangkokWindowStart(until, input.days);
  const previousFrom = new Date(from.getTime() - input.days * DAY_MS);
  const current = sumCash(input.cashEvents, from, until, true);
  const previous = sumCash(input.cashEvents, previousFrom, from, false);

  const mix: RevenueMix = {
    studio: 0,
    bundle: 0,
    credit: 0,
    manual: 0,
    other: 0,
    refunds: current.refunds,
    reconciliation: 0,
  };

  const cashReceipts = input.receipts.filter((receipt) => finiteMoney(receipt.amountBaht) > 0);

  const earliestByCustomer = new Map<string, number>();
  for (const receipt of cashReceipts) {
    const key = receipt.customerKey.trim().toLowerCase();
    if (!key) continue;
    const time = receipt.at.getTime();
    const seen = earliestByCustomer.get(key);
    if (seen == null || time < seen) earliestByCustomer.set(key, time);
  }

  const currentCustomers = new Map<string, number>();
  for (const receipt of cashReceipts) {
    if (!inHalfOpenWindow(receipt.at, from, until, true)) continue;
    const amount = finiteMoney(receipt.amountBaht);
    mix[receipt.source] += amount;
    const key = receipt.customerKey.trim().toLowerCase();
    if (!key) continue;
    const time = receipt.at.getTime();
    const seen = currentCustomers.get(key);
    if (seen == null || time < seen) currentCustomers.set(key, time);
  }

  const classifiedStripe = mix.studio + mix.bundle + mix.credit;
  mix.other = Math.max(0, current.stripeGross - classifiedStripe);
  const explainedNet = mix.studio + mix.bundle + mix.credit + mix.manual + mix.other - mix.refunds;
  mix.reconciliation = current.total - explainedNet;

  let newPayers = 0;
  let repeatPayers = 0;
  for (const [key, firstInWindow] of currentCustomers) {
    if (earliestByCustomer.get(key) === firstInWindow) newPayers += 1;
    else repeatPayers += 1;
  }

  const todayStartMs = startOfBangkokDay(until).getTime();
  const currentDayKeys: string[] = [];
  const currentIndexByKey = new Map<string, number>();
  const previousIndexByKey = new Map<string, number>();

  for (let i = 0; i < input.days; i += 1) {
    const curInstant = new Date(todayStartMs - (input.days - 1 - i) * DAY_MS);
    const curKey = bangkokDate(curInstant);
    currentDayKeys.push(curKey);
    currentIndexByKey.set(curKey, i);

    const prevInstant = new Date(curInstant.getTime() - input.days * DAY_MS);
    previousIndexByKey.set(bangkokDate(prevInstant), i);
  }

  const currentBins = Array.from({ length: input.days }, () => 0);
  const previousBins = Array.from({ length: input.days }, () => 0);
  for (const event of input.cashEvents) {
    const net = event.source === "manual"
      ? finiteMoney(event.amountBaht)
      : finiteMoney(event.amountBaht) - finiteMoney(event.refundedBaht);
    if (inHalfOpenWindow(event.at, from, until, true)) {
      const idx = currentIndexByKey.get(bangkokDate(event.at));
      if (idx !== undefined) currentBins[idx] += net;
    } else if (inHalfOpenWindow(event.at, previousFrom, from, false)) {
      const idx = previousIndexByKey.get(bangkokDate(event.at));
      if (idx !== undefined) previousBins[idx] += net;
    }
  }

  return {
    currentGross: current.total,
    previousGross: previous.total,
    changePct: previous.total > 0 ? ((current.total - previous.total) / previous.total) * 100 : null,
    stripeGross: current.stripeGross,
    stripeNet: current.stripeNet,
    manual: current.manual,
    refunds: current.refunds,
    transactions: current.transactions,
    newPayers,
    repeatPayers,
    mix,
    trend: currentBins.map((value, index) => {
      const key = currentDayKeys[index];
      return {
        date: key,
        label: shortBangkokDateFromKey(key),
        current: value,
        previous: previousBins[index],
      };
    }),
  };
}

export function parseRevenueRange(raw: string | null): RevenueRangeDays {
  const value = Number(raw);
  return REVENUE_RANGE_DAYS.includes(value as RevenueRangeDays) ? value as RevenueRangeDays : 30;
}
