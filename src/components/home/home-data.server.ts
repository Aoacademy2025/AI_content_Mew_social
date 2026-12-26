import "server-only";
import { templateStoreEnabled } from "@/lib/ai-template-contract";
import { foundingStatus } from "@/lib/founding";
import { getPlanConfig } from "@/lib/plan-config";
import { TRIAL_MINUTES, limitsForPlan, minutesPerMonthForPlan } from "@/lib/plan-limits";
import { marketingPriceBlock } from "@/lib/pricing-display";
import { PROOF_NUMBERS } from "@/lib/proof-numbers";
import { thaiPeriod, type HomeData, type HomePrice } from "./home-words";

const TIERS = { free: "FREE", pro: "PRO", business: "BUSINESS" } as const;

/** Prices, seats and counted facts of the new home page, from the same sources as the old one. */
export async function homeData(): Promise<HomeData> {
  // As on the old page: without an answer about the campaign, the page stands without it.
  const [plans, status] = await Promise.all([getPlanConfig(), foundingStatus().catch(() => null)]);
  const minuteQuota = process.env.MINUTE_QUOTA === "1";
  const founding = status?.active ? { active: true, percentOff: status.percentOff } : null;
  const price = (tier: keyof typeof TIERS): HomePrice => {
    const plan = TIERS[tier];
    const { price: monthlyPrice, name } = plans[tier];
    const block = (period: "monthly" | "annual") => marketingPriceBlock({ monthlyPrice, period, founding }).amount;
    return {
      name,
      month: block("annual"),
      holds: minuteQuota ? `${minutesPerMonthForPlan(plan)} นาที ใน 30 วัน` : `${Number(limitsForPlan(plan).clips)} คลิป ใน 30 วัน`,
      byMonth: monthlyPrice > 0 ? block("monthly") : null,
    };
  };
  return {
    prices: { free: price("free"), pro: price("pro"), business: price("business") },
    founding: status?.active ? { remaining: status.remaining, total: status.total, percentOff: status.percentOff } : null,
    proof: {
      byChat: { count: PROOF_NUMBERS.clipsByChat.count, period: thaiPeriod(PROOF_NUMBERS.clipsByChat) },
      made: { count: PROOF_NUMBERS.clipsMade.count, period: thaiPeriod(PROOF_NUMBERS.clipsMade) },
    },
    managed: process.env.MANAGED_GEMINI === "1",
    trialMinutes: minuteQuota ? TRIAL_MINUTES : null,
    templates: templateStoreEnabled,
  };
}
