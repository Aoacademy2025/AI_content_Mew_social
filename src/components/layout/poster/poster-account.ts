import type { MeData } from "@/lib/use-me";
import { trialState } from "../trial-state";

/** "เหลือ 12 นาที", or null when the account has no limit to show. */
export function allowanceText(me: MeData | null): string | null {
  if (!me) return null;
  const [limit, used, unit] = me.minuteQuota
    ? [me.minutesLimit, me.minutesUsed, "นาที"]
    : [me.usageLimit, me.usageCount, "คลิป"];
  if (typeof limit !== "number" || !Number.isFinite(limit) || limit <= 0) return null;
  return `เหลือ ${Math.max(0, Math.floor(limit - (used ?? 0))).toLocaleString("en-US")} ${unit}`;
}

export function planText(me: MeData, now = Date.now()): string {
  const { daysLeft } = trialState(me, now);
  if (daysLeft > 0) return `ทดลองใช้ PRO เหลือ ${daysLeft} วัน`;
  const plan = me.effectivePlan ?? me.plan;
  return plan === "BUSINESS" || plan === "PRO" ? `แพ็กเกจ ${plan}` : "แพ็กเกจฟรี";
}
