/** What the button of a plan does, for both looks of `/pricing`. Display only: `checkoutAllowed` decides on the server. */
import { isFoundingAnnualConversionEligible, paidPlanCardMode, PLAN_RANK } from "@/lib/plan-change";
import type { PaidTier, PaymentMethod, Period } from "@/lib/pricing-period-method";

export type PlanKey = "FREE" | PaidTier;

/** The part of `/api/user/me` that this page reads. */
export type PricingMe = {
  plan: PlanKey;
  usageCount?: number;
  usageLimit?: number;
  trialStartedAt?: string | null;
  trialEndsAt?: string | null;
  subStatus?: string | null;
  /** Browser-safe evidence of a Stripe subscription (#348) — never the id itself. */
  hasStripeSubscription?: boolean;
  billingPeriod?: Period | null;
  planExpiresAt?: string | null;
  minuteQuota?: boolean;
  minutesUsed?: number;
  minutesLimit?: number;
} | null;

export type PlanAction =
  /** Who is looking is not known yet: no button, so that no press goes the wrong way. */
  | "loading"
  /** A monthly card subscription becomes the founding year, in place. */
  | "founding"
  /** A PromptPay year cannot start on top of a monthly card subscription. */
  | "overlap"
  /** The card can start when the days that are paid already have run out. */
  | "wait"
  | "current"
  | "manage"
  /** The plan that the person has holds more. */
  | "included"
  /** Free, for a person with a subscription: ending it happens at the bill. */
  | "cancel"
  /** Free, for a person who is not signed in. */
  | "start"
  | "buy_trial" | "buy_renew" | "buy_signed_out" | "buy";

export type PlanActionInput = {
  known: boolean;
  me: PricingMe;
  onTrial: boolean;
  period: Period;
  /** The one that would pay for this plan in this period. */
  method: PaymentMethod;
  /** The one chosen for a year, whatever the period: the founding change reads it. */
  annualMethod: PaymentMethod;
  foundingOffered: boolean;
  preserveTrialOnConvert: boolean;
  /** HERO-99: a coupon plan nobody paid for may change to the card at once. */
  unpaidGrant: boolean;
};

export const isBuying = (action: PlanAction) => action.startsWith("buy");

export function planAction(plan: PlanKey, input: PlanActionInput): PlanAction {
  const { me, onTrial, period } = input;
  if (!input.known) return "loading";
  const currentPlan = me?.plan ?? null;
  const subscribed = me?.subStatus === "active";
  // A trial holds PRO but has not paid: its own card must still sell.
  const isTrialPlan = onTrial && plan === "PRO";
  if (plan === "FREE") {
    if (currentPlan === "FREE") return "current";
    if (!currentPlan) return "start";
    return subscribed ? "cancel" : "included";
  }
  if (!currentPlan) return "buy_signed_out";
  if (isFoundingAnnualConversionEligible({
    currentPlan,
    targetPlan: plan,
    subStatus: me?.subStatus ?? null,
    billingPeriod: me?.billingPeriod ?? null,
    selectedPeriod: period,
    paymentMethod: input.annualMethod,
    foundingActive: input.foundingOffered,
  })) return "founding";
  if (
    subscribed && me?.billingPeriod === "monthly" && period === "annual" && input.annualMethod === "promptpay"
    && (PLAN_RANK[plan] ?? 0) >= (PLAN_RANK[currentPlan] ?? 0)
  ) return "overlap";
  const mode = paidPlanCardMode({
    currentPlan,
    subStatus: me?.subStatus ?? null,
    // Trial state belongs to the account, not only the PRO card: an active PRO trial must also be able to
    // convert to BUSINESS.
    isTrialPlan: onTrial,
    billingPeriod: me?.billingPeriod ?? null,
    planExpiresAt: me?.planExpiresAt ? new Date(me.planExpiresAt) : null,
    paymentMethod: input.method,
    // A converted-but-still-trialing subscription must read as "manage/current", not as a second purchase the
    // API rejects.
    hasStripeSubscription: me?.hasStripeSubscription ?? false,
    preserveTrialOnConvert: input.preserveTrialOnConvert,
    hasQualifyingCashPayment: input.unpaidGrant ? false : undefined,
  }, plan, period);
  if (mode === "wait" || mode === "current" || mode === "manage") return mode;
  if (mode === "downgrade") return "included";
  return isTrialPlan ? "buy_trial" : mode === "renew" ? "buy_renew" : "buy";
}

/** What the seat of a plan offers when each way to pay has its own answer: the best of them. */
const BEST_FIRST: PlanAction[] = ["buy_signed_out", "buy_trial", "buy_renew", "buy", "founding", "manage", "current", "wait", "included", "overlap", "loading"];
export const seatAction = (ways: PlanAction[]): PlanAction => BEST_FIRST.find((action) => ways.includes(action)) ?? "loading";
/** The payment window opens for these. */
export const isPayable = (action: PlanAction) => isBuying(action) || action === "founding";
