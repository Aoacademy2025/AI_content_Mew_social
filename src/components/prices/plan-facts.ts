/** What a plan holds, in short lines: numbers from the limits that are enforced, the rest from what the team writes. */
import { HERO_AI_IMAGE_CREDITS, MONTHLY_GRANT } from "@/lib/credit-costs";
import { canonicalPlanCapabilities, supplementalPlanFeatures } from "@/lib/marketing-plan-facts";
import type { TierData } from "@/lib/plan-config";
import { durationCapSecFor, limitsForPlan, minutesPerMonthForPlan, storageDaysForPlan, TRIAL_MINUTES } from "@/lib/plan-limits";
import type { PlanKey } from "./plan-action";

export const CONFIG_KEY = { FREE: "free", PRO: "pro", BUSINESS: "business" } as const;

/** Only one meter is live. While minutes are counted no clip cap is checked, so none is shown. */
export function planAmount(plan: PlanKey, minuteQuota: boolean, trial = false): { amount: number; unit: "นาที" | "คลิป" } {
  if (!minuteQuota) return { amount: limitsForPlan(trial ? "PRO" : plan).clips, unit: "คลิป" };
  return { amount: trial ? TRIAL_MINUTES : minutesPerMonthForPlan(plan), unit: "นาที" };
}

/** `[the number, what it counts]` */
export type PlanRow = [string, string];

export function planRows(plan: PlanKey, { features, minuteQuota, trial }: { features: string[]; minuteQuota: boolean; trial: boolean }): PlanRow[] {
  const longest: PlanRow = [`${durationCapSecFor(plan) / 60} นาที`, "ยาวสุดต่อคลิป"];
  const kept: PlanRow = [`${storageDaysForPlan(plan)} วัน`, "เก็บคลิปไว้ให้"];
  if (plan === "FREE") {
    const { amount, unit } = planAmount("FREE", minuteQuota);
    return trial
      ? [["7 วันแรก", "ได้ครบเหมือน Pro"], ["จากนั้น", `${amount} ${unit} ใน 30 วัน`], longest, kept]
      : [longest, kept, ["คลิปเดิม", "โหลดได้จนถึงวันที่เก็บ"]];
  }
  const brands = limitsForPlan(plan).brandProfiles;
  const credits = MONTHLY_GRANT[plan];
  const rows: PlanRow[] = [
    longest,
    kept,
    Number.isFinite(brands) ? [`${brands} แบรนด์`, "จำโลโก้ สี และเสียงไว้ให้"] : ["ไม่จำกัด", "จำนวนแบรนด์"],
    [`${Math.floor(credits / HERO_AI_IMAGE_CREDITS)} ภาพ AI`, `ต่อเดือน (${credits} เครดิต)`],
    ["คมชัด 1080p", "ไม่มีลายน้ำ"],
  ];
  // These two are the team's to give, so they are here only while the team lists them.
  const listed = supplementalPlanFeatures(features).join("\n");
  if (/ผ่านผู้ช่วย AI|ผ่านแชท/u.test(listed)) rows.push(["แชท AI", "สั่งทำคลิปจากแชทได้"]);
  if (/ช่วยเหลือแบบเร่งด่วน/u.test(listed)) rows.push(["ช่วยเหลือ", "แบบเร่งด่วน"]);
  return rows;
}

/** Everything else a plan says about itself today. */
export const planDetails = (plan: PlanKey, tier: TierData): string[] =>
  [...new Set([...canonicalPlanCapabilities(CONFIG_KEY[plan]), ...supplementalPlanFeatures(tier.features)])];

/** Letters get smaller when there are more of them than the seat was drawn for. */
export const fit = (text: string, letters: number) => Math.min(1, letters / Math.max(1, text.replace(/[\u0E31\u0E34-\u0E3A\u0E47-\u0E4E,.]/g, "").length));
/** Satang only where there are some. */
export const baht = (amount: number) => `฿${amount.toLocaleString("en-US", { minimumFractionDigits: Number.isInteger(amount) ? 0 : 2, maximumFractionDigits: 2 })}`;
