/** What the settings page says, worked out from the answers of the server. No requests, no React. */
import { classifyPaymentHistoryKind, inferCreditsFromBaht } from "@/lib/credit-packs";
import { isLowQuota } from "@/lib/first-clip-dashboard";
import type { MeUserShape, PaymentRecord } from "./classic-settings";

export type SettingsView = "billing" | "credits" | "profile" | "api-keys" | "mcp";

/** The section of the new look for what the address asks. Credits stood inside "billing"; here they have their own section. */
export function settingsView(tab: string, atCredits: boolean, creditsLive: boolean): SettingsView {
  if (tab === "profile" || tab === "api-keys" || tab === "mcp") return tab;
  return atCredits && creditsLive ? "credits" : "billing";
}

export interface UsageAnswer {
  plan: string;
  used: number;
  limit: number;
  remaining: number;
  resetAt: string;
  minutes?: { used: number; limit: number; remaining: number };
}

export interface Allowance {
  unit: "นาที" | "คลิป";
  left: number;
  limit: number;
  state: "ok" | "low" | "empty";
}

/** What is left of this round: minutes when the server counts minutes, else clips. */
export function allowance(usage: UsageAnswer): Allowance {
  const from = usage.minutes ?? usage;
  const left = Math.max(0, Math.floor(from.remaining));
  return {
    unit: usage.minutes ? "นาที" : "คลิป",
    left,
    limit: from.limit,
    state: left === 0 ? "empty" : isLowQuota(from.remaining, from.limit) ? "low" : "ok",
  };
}

const MOST_FRAMES = 20;

/** The strip of film that shows it: one frame for a minute, or for several when there are many. Never full or empty when it is not. */
export function filmStrip({ left, limit }: Pick<Allowance, "left" | "limit">): { frames: number; full: number } {
  const frames = Math.max(1, Math.min(MOST_FRAMES, Math.round(limit)));
  if (left <= 0 || limit <= 0) return { frames, full: 0 };
  if (left >= limit) return { frames, full: frames };
  return { frames, full: Math.min(Math.max(1, Math.round((left / limit) * frames)), Math.max(1, frames - 1)) };
}

export type PlanName = "FREE" | "PRO" | "BUSINESS";

export function planOf(me: MeUserShape): PlanName {
  const plan = me.effectivePlan ?? me.plan;
  return plan === "PRO" || plan === "BUSINESS" ? plan : "FREE";
}

/** The last day of a trial that still runs, or null. */
export function trialUntil(me: MeUserShape, now = Date.now()): string | null {
  if (me.hasStripeSubscription || !me.trialEndsAt) return null;
  return new Date(me.trialEndsAt).getTime() > now ? me.trialEndsAt : null;
}

export function thaiDay(iso: string): string {
  const day = new Date(iso);
  return Number.isNaN(day.getTime()) ? "" : day.toLocaleDateString("th-TH", { day: "numeric", month: "short", year: "numeric" });
}

const STATUS: Record<string, string> = { PAID: "ชำระแล้ว", PENDING: "รอชำระ", FAILED: "ยกเลิก/หมดอายุ", REFUNDED: "คืนเงิน" };

export interface HistoryLine {
  id: string;
  title: string;
  detail: string;
  day: string;
  amount: string;
  status: string;
  pending: boolean;
}

export function historyLine(payment: PaymentRecord): HistoryLine {
  const kind = payment.kind ?? classifyPaymentHistoryKind({ periodDays: payment.periodDays });
  const credits = kind === "credits" ? payment.creditsGranted ?? inferCreditsFromBaht(Math.round(payment.amount / 100)) : null;
  return {
    id: payment.id,
    title: kind === "credits" ? "เติมเครดิต" : `แพ็กเกจ ${payment.plan}`,
    detail: kind === "credits"
      ? credits ? `+${credits.toLocaleString("en-US")} เครดิต` : ""
      : kind === "renewal" ? `ต่ออายุอัตโนมัติ (${payment.periodDays} วัน)` : `${payment.periodDays} วัน`,
    day: thaiDay(payment.createdAt),
    amount: `฿${(payment.amount / 100).toLocaleString("en-US")}`,
    status: STATUS[payment.status] ?? STATUS.REFUNDED,
    pending: payment.status === "PENDING",
  };
}

const FIRST_LINES = 6;

/** The newest lines, and every one that still waits to be paid however old it is. */
export function firstLines(lines: HistoryLine[], all: boolean): HistoryLine[] {
  return all ? lines : lines.filter((line, index) => index < FIRST_LINES || line.pending);
}
