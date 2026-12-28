"use client";

/**
 * Everything `/pricing` knows and does, for both looks. It stands above the look switch: the account is asked once, the
 * visit is counted once, and a choice survives a change of look.
 */
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import type { GrantExpiryBannerData } from "@/components/billing/grant-expiry-banner";
import { trackEvent } from "@/lib/client-telemetry";
import { customerApiErrorMessage } from "@/lib/customer-api-error";
import { hasLiveStripeSubscription, resolveTrialPreservation, trialDaysLeft } from "@/lib/preserve-trial";
import { computeDisplayPrice, foundingMemberUpgradeEligible, getDefaultPricingSelection } from "@/lib/pricing-display";
import {
  cancelBannerOffered,
  monthlyPromptpayAvailable,
  resolveAnnualCheckoutFallback,
  resolveMonthlyMethodForTier,
  seedMethodFromCancelReturn,
  type PaidTier,
  type PaymentMethod,
  type Period,
} from "@/lib/pricing-period-method";
// Type-only: erased at compile time, so promptpay-monthly.ts's server-only import
// (ensureStripeConfig/Prisma) never reaches this client bundle.
import type { CancelReturnParams } from "@/lib/promptpay-monthly";
import type { PlanConfig } from "@/lib/plan-config";
import { planAction, type PlanAction, type PlanKey, type PricingMe } from "./plan-action";

// #300 — flag-gated default checkout path (OFF = today's annual+PromptPay default).
// Build-baked constant, same pattern as NEXT_PUBLIC_CREDITS_LIVE.
export const PRICING_DEFAULT_RECURRING = process.env.NEXT_PUBLIC_PRICING_DEFAULT_RECURRING === "1";

export type PricingProps = {
  initialPlans: PlanConfig;
  initialFounding: { active: boolean; remaining: number; total: number; percentOff: number };
  /** HERO-61 — the viewer holds a CONFIRMED founding seat (server-resolved). */
  foundingMember?: boolean;
  /** HERO-99 — server-resolved expiring unpaid GRANT coupon banner (`<= 7` days left). */
  expiringGrant?: GrantExpiryBannerData | null;
  paymentResult: string | null;
  acquisitionSource: string | null;
  preferredPeriod: Period | null;
  minuteQuotaEnabled: boolean;
  /** #348 — PRESERVE_TRIAL_ON_CONVERT, read on the server and passed down. */
  preserveTrialOnConvert?: boolean;
  /** ADR 0066 — `promptpayMonthlyOffered(plan)` per paid tier, resolved on the server. */
  monthlyPromptpayOffered?: Record<PaidTier, boolean>;
  /** ADR 0066 — `promptpayMonthlyEnabled()`, resolved on the server (no NEXT_PUBLIC_ twin). */
  promptpayMonthlyEnabledFlag?: boolean;
  /** ADR 0066 — the whitelisted cancel-return / `?method=promptpay` preselect params. */
  cancelReturn?: CancelReturnParams;
};

export type AppliedCoupon = { code: string; percentOff: number | null };

const CHECKOUT_FAILED = "ยังเริ่มชำระเงินไม่ได้ กรุณาลองใหม่หรือติดต่อทีมงาน";
const NO_CONNECTION = "เชื่อมต่อระบบชำระเงินไม่ได้ กรุณาลองใหม่อีกครั้ง";
const NOT_OFFERED = { PRO: false, BUSINESS: false };
const NO_RETURN: CancelReturnParams = {};

/**
 * `poster`: the new look. The old one says a problem in a message at the edge of the screen, the new one where the button
 * is, and the old one still offers a member the founding year on top of a running subscription, which the server refuses.
 */
export function usePricing({
  initialPlans: planConfig,
  initialFounding: founding,
  foundingMember = false,
  expiringGrant = null,
  paymentResult,
  acquisitionSource,
  preferredPeriod,
  minuteQuotaEnabled,
  preserveTrialOnConvert = false,
  monthlyPromptpayOffered = NOT_OFFERED,
  promptpayMonthlyEnabledFlag = false,
  cancelReturn = NO_RETURN,
}: PricingProps, { poster, guest = false }: { poster: boolean; guest?: boolean }) {
  const router = useRouter();
  const [loading, setLoading] = useState<PaidTier | null>(null);
  // Base default (no known subscription state yet) — #300, flag-gated.
  const [period, setPeriod] = useState<Period>(
    () => preferredPeriod
      ?? getDefaultPricingSelection({ recurringDefaultEnabled: PRICING_DEFAULT_RECURRING, subStatus: null, billingPeriod: null }).period,
  );
  // ADR 0066 — annual's default method (today's logic, unchanged) can still be overridden
  // by an explicit, whitelisted `?method=` cancel-return param that targets "annual"
  // specifically (session ruling: "annual keeps today's default logic" describes the
  // DEFAULT absent that param — see seedMethodFromCancelReturn).
  const [method, setMethod] = useState<PaymentMethod>(
    () => seedMethodFromCancelReturn(
      "annual",
      cancelReturn,
      { promptpayMonthlyEnabled: promptpayMonthlyEnabledFlag, monthlyOffered: monthlyPromptpayOffered },
      getDefaultPricingSelection({ recurringDefaultEnabled: PRICING_DEFAULT_RECURRING, subStatus: null, billingPeriod: null }).method,
    ),
  );
  // ADR 0066 — monthly's method is tracked separately from annual's. Card is ALWAYS the
  // monthly default, independent of NEXT_PUBLIC_PRICING_DEFAULT_RECURRING; the only override
  // is an explicit `?method=` link (e.g. the past-due banner) that targets "monthly".
  const [monthlyMethod, setMonthlyMethod] = useState<PaymentMethod>(
    () => seedMethodFromCancelReturn(
      "monthly",
      cancelReturn,
      { promptpayMonthlyEnabled: promptpayMonthlyEnabledFlag, monthlyOffered: monthlyPromptpayOffered },
      "card",
    ),
  );
  const [appliedCoupon, setAppliedCoupon] = useState<AppliedCoupon | null>(null);
  const [cancelBannerLoading, setCancelBannerLoading] = useState(false);
  const [me, setMe] = useState<PricingMe>(null);
  const [userChecked, setUserChecked] = useState(guest);
  /** The account did not answer. */
  const [unknown, setUnknown] = useState(false);
  const [attempt, setAttempt] = useState(0);
  /** Why paying could not begin, in the customer's words. */
  const [problem, setProblem] = useState<string | null>(null);
  /** The payment page is on its way. */
  const [leaving, setLeaving] = useState(false);
  /** The request for the payment page that is on its way. */
  const trip = useRef<AbortController | null>(null);
  /** Two presses can come before the page has drawn the first one. */
  const sent = useRef(false);
  /** The browser was sent to the payment page and may still be waiting for it. */
  const away = useRef(false);

  const ctx = { promptpayMonthlyEnabled: promptpayMonthlyEnabledFlag, monthlyOffered: monthlyPromptpayOffered };
  const cancelBanner = paymentResult === "cancelled"
    && cancelReturn.plan
    && cancelReturn.period
    && cancelBannerOffered(cancelReturn, ctx)
    ? { plan: cancelReturn.plan, period: cancelReturn.period }
    : null;
  const annualFallback = guest ? null : resolveAnnualCheckoutFallback({ paymentResult, acquisitionSource, preferredPeriod, cancelReturn }, ctx);
  const trackedFallbackImpressionRef = useRef(false);
  useEffect(() => {
    if (!annualFallback || trackedFallbackImpressionRef.current) return;
    trackedFallbackImpressionRef.current = true;
    trackEvent("pricing_fallback_impression", {
      step: "pricing_page",
      properties: {
        plan: annualFallback.plan,
        reason: annualFallback.reason,
        offerAnnualPromptpay: annualFallback.offerAnnualPromptpay,
        monthlyFallbackMethod: annualFallback.monthlyFallbackMethod,
        source: acquisitionSource ?? "direct",
      },
    });
  }, [annualFallback, acquisitionSource]);

  useEffect(() => {
    if (guest) return;
    fetch("/api/user/me")
      // Only treat a real 401 as "signed out". A transient/non-401 failure must NOT collapse a
      // logged-in user to the signed-out CTA set (which would bounce them to /register on checkout).
      .then(async (r) => {
        if (r.ok) return r.json();
        if (r.status === 401) return null;
        throw new Error(`me ${r.status}`);
      })
      .then((d) => {
        setMe(d);
        // An existing card subscription can only be converted in place by card.
        // Default to that valid path instead of presenting an overlapping
        // PromptPay one-time purchase that the server correctly blocks — this override
        // applies regardless of the flag (see getDefaultPricingSelection).
        const resolved = getDefaultPricingSelection({
          recurringDefaultEnabled: PRICING_DEFAULT_RECURRING,
          subStatus: d?.subStatus ?? null,
          billingPeriod: d?.billingPeriod ?? null,
        });
        setPeriod(preferredPeriod ?? resolved.period);
        // ADR 0066 — re-apply the same explicit-param override on top of the freshly
        // resolved default once `/api/user/me` is known (mirrors the initial state's
        // seeding so a slower client hydration can't drop the override). Review A3 — built
        // from the PRIMITIVE fields below (not the whole `cancelReturn`/`monthlyPromptpayOffered`
        // objects), which is also what the effect depends on: those objects' identity can
        // change on a server re-render with the same values, and depending on the objects
        // themselves would re-run this fetch and reset `period`/`method` out from under the user.
        setMethod(seedMethodFromCancelReturn(
          "annual",
          { period: cancelReturn.period, method: cancelReturn.method },
          {
            promptpayMonthlyEnabled: promptpayMonthlyEnabledFlag,
            monthlyOffered: { PRO: monthlyPromptpayOffered.PRO, BUSINESS: monthlyPromptpayOffered.BUSINESS },
          },
          resolved.method,
        ));
        setUserChecked(true);
        setUnknown(false);
      })
      // userChecked stays false → the buttons stay in their loading state, no wrong redirect.
      .catch(() => setUnknown(true));
  }, [guest, preferredPeriod, cancelReturn.period, cancelReturn.method, monthlyPromptpayOffered.PRO, monthlyPromptpayOffered.BUSINESS, promptpayMonthlyEnabledFlag, attempt]);

  // The browser's back button may bring this page back as it was when it left.
  useEffect(() => {
    const back = (event: PageTransitionEvent) => { if (event.persisted) { away.current = false; setLeaving(false); } };
    window.addEventListener("pageshow", back);
    return () => window.removeEventListener("pageshow", back);
  }, []);
  // The payment page did not open: the buttons work again.
  useEffect(() => {
    if (!leaving) return;
    const patience = setTimeout(() => setLeaving(false), 10_000);
    return () => clearTimeout(patience);
  }, [leaving]);
  // Who has gone to another page of the studio is not taken away from it.
  useEffect(() => {
    if (poster) return () => trip.current?.abort();
  }, [poster]);

  const currentPlan = me?.plan ?? null;
  const daysLeft = me?.trialEndsAt ? trialDaysLeft(new Date(me.trialEndsAt), new Date()) : 0;
  const onTrial = currentPlan === "PRO" && daysLeft > 0;

  // pricing_viewed — fires once per mount for ALL acquisition sources (previously
  // hero_script only), so conversion analysis of the new default isn't blind to the
  // rest of the funnel. Waits for userChecked so plan/onTrial reflect the real user.
  const trackedPricingViewRef = useRef(false);
  useEffect(() => {
    if (!userChecked || trackedPricingViewRef.current) return;
    trackedPricingViewRef.current = true;
    trackEvent("pricing_viewed", {
      properties: {
        source: acquisitionSource ?? "direct",
        plan: currentPlan,
        onTrial,
        defaultPeriod: period,
        defaultMethod: method,
      },
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userChecked]);

  // HERO-61 — mirror what checkout applies, per tier: a member keeps the founding % only on an
  // annual upgrade (even when sold out) and pays full price otherwise (no second seat).
  // With a running subscription checkout sells nothing, and the change at the bill has no discount.
  const memberMayBuy = !poster || !hasLiveStripeSubscription({ subStatus: me?.subStatus, hasStripeSubscription: me?.hasStripeSubscription }, preserveTrialOnConvert);
  const foundingFor = (plan: PlanKey) => foundingMember
    ? { ...founding, active: memberMayBuy && foundingMemberUpgradeEligible({ currentPlan, targetPlan: plan, period }) }
    : founding;
  const monthlyPriceOf = (plan: PaidTier) =>
    planConfig?.[plan === "PRO" ? "pro" : "business"]?.price ?? (plan === "PRO" ? 599 : 990);
  const displayFor = (plan: PaidTier) =>
    computeDisplayPrice({ monthlyPrice: monthlyPriceOf(plan), period, coupon: appliedCoupon, founding: foundingFor(plan) });

  /** The way to pay that checkout would get: a month by PromptPay only where this plan sells it (ADR 0066). */
  const methodFor = (plan: PaidTier, chosen?: PaymentMethod): PaymentMethod => period === "monthly"
    ? resolveMonthlyMethodForTier(chosen ?? monthlyMethod, plan, monthlyPromptpayOffered)
    : chosen ?? method;
  const actionFor = (plan: PlanKey, chosen?: PaymentMethod): PlanAction => planAction(plan, {
    known: userChecked,
    me,
    onTrial,
    period,
    method: plan === "FREE" ? "card" : methodFor(plan, chosen),
    annualMethod: (period === "annual" ? chosen : undefined) ?? method,
    // One seat for each person: a member does not get a second one.
    foundingOffered: !!founding?.active && !appliedCoupon && !(poster && foundingMember),
    preserveTrialOnConvert,
    unpaidGrant: expiringGrant?.canConvertCardImmediately === true,
  });

  /** Whether the trial days that are left survive this way to pay: the rule of checkout, and false without a trial. */
  const keepsTrial = (way: PaymentMethod) => onTrial && resolveTrialPreservation({
    trialEndsAt: me?.trialEndsAt ? new Date(me.trialEndsAt) : null,
    subStatus: me?.subStatus ?? null,
    recurring: way === "card",
    now: new Date(),
    enabled: preserveTrialOnConvert,
  }).preserved;

  /** One trip to the payment page at a time, whichever button starts it. */
  function once(go: () => Promise<void>) {
    if (sent.current || leaving) return;
    sent.current = true;
    void go().finally(() => { sent.current = false; });
  }
  /** The payment window was closed: nobody is taken to the payment page any more. */
  function stopPaying() {
    trip.current?.abort();
    if (away.current) window.stop();
    away.current = false;
    setLeaving(false);
  }
  function say(text: string) {
    if (!poster) toast.error(text);
    setProblem(text);
  }
  /** Asks for the payment page and goes there. */
  async function goAndPay(address: string, body: object, failed: string) {
    setProblem(null);
    const { signal } = trip.current = new AbortController();
    try {
      const res = await fetch(address, {
        signal,
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await res.json();
      if (signal.aborted) return;
      if (!res.ok) {
        say(customerApiErrorMessage(data, failed));
        return;
      }
      setLeaving(true);
      away.current = true;
      window.location.href = data.url;
    } catch {
      if (!signal.aborted) say(NO_CONNECTION);
    }
  }

  async function handleUpgrade(plan: PaidTier, chosen?: PaymentMethod) {
    if (guest) {
      const back = `/pricing?period=${period}#plan-${plan.toLowerCase()}`;
      router.push("/login?redirect_url=" + encodeURIComponent(back));
      return;
    }
    if (userChecked && !currentPlan) {
      router.push("/register");
      return;
    }
    const effectiveMethod = methodFor(plan, chosen);
    trackEvent("pricing_cta_clicked", {
      step: "pricing_page",
      properties: {
        plan,
        period,
        method: effectiveMethod,
        couponCode: appliedCoupon?.code,
        founding: displayFor(plan).isFounding,
        surface: "pricing_tier_card",
        source: acquisitionSource ?? "direct",
      },
    });
    if (acquisitionSource?.startsWith("hero_script")) {
      trackEvent("hero_script_checkout_requested", {
        status: "started",
        properties: { source: acquisitionSource, plan, period, method: effectiveMethod },
      });
    }
    setLoading(plan);
    // ADR 0066 — monthly PromptPay is only sent when offered for THIS tier; the server coerces too.
    await goAndPay("/api/payments/checkout", { plan, period, method: effectiveMethod, couponCode: appliedCoupon?.code }, CHECKOUT_FAILED);
    setLoading(null);
  }

  async function handleFoundingAnnual(plan: PaidTier) {
    trackEvent("pricing_cta_clicked", {
      step: "pricing_page",
      properties: {
        plan,
        period: "annual",
        method: "card",
        founding: true,
        surface: "founding_annual_conversion",
        source: acquisitionSource ?? "direct",
      },
    });
    setLoading(plan);
    await goAndPay("/api/payments/founding-annual", { plan }, "ยังเปลี่ยนเป็น Founding รายปีไม่ได้ กรุณาลองใหม่อีกครั้ง");
    setLoading(null);
  }

  // ADR 0066 — the cancel-return banner's one-click PromptPay retry for the exact
  // plan+period the customer abandoned. Fires the same telemetry shape as the other
  // pricing CTAs, tagged with the dedicated surface so it's measurable on its own.
  async function handleCancelBannerCheckout(plan: PaidTier, cancelPeriod: Period) {
    trackEvent("pricing_cta_clicked", {
      step: "pricing_page",
      properties: {
        plan,
        period: cancelPeriod,
        method: "promptpay",
        surface: "cancel_return_promptpay",
        source: acquisitionSource ?? "direct",
      },
    });
    setCancelBannerLoading(true);
    await goAndPay("/api/payments/checkout", { plan, period: cancelPeriod, method: "promptpay", couponCode: appliedCoupon?.code }, CHECKOUT_FAILED);
    setCancelBannerLoading(false);
  }

  async function handleMonthlyFallbackCheckout(plan: PaidTier, fallbackMethod: PaymentMethod) {
    trackEvent("pricing_cta_clicked", {
      step: "pricing_page",
      properties: {
        plan,
        period: "monthly",
        method: fallbackMethod,
        surface: "cancel_return_monthly_fallback",
        source: acquisitionSource ?? "direct",
      },
    });
    setPeriod("monthly");
    if (fallbackMethod === "promptpay") setMonthlyMethod("promptpay");
    setCancelBannerLoading(true);
    await goAndPay("/api/payments/checkout", { plan, period: "monthly", method: fallbackMethod, couponCode: appliedCoupon?.code }, CHECKOUT_FAILED);
    setCancelBannerLoading(false);
  }

  return {
    guest, planConfig, founding, foundingMember, expiringGrant, paymentResult, acquisitionSource, minuteQuotaEnabled,
    preserveTrialOnConvert, monthlyPromptpayOffered, monthlyPromptpayShown: monthlyPromptpayAvailable(monthlyPromptpayOffered),
    period, setPeriod, method, setMethod, monthlyMethod, setMonthlyMethod,
    appliedCoupon, setAppliedCoupon,
    me, userChecked, unknown: unknown && !userChecked, askAgain: () => { setUnknown(false); setAttempt((count) => count + 1); },
    currentPlan, daysLeft, onTrial,
    loading, leaving, cancelBannerLoading, busy: loading !== null || cancelBannerLoading || leaving, once, stopPaying, problem, forgetProblem: () => setProblem(null),
    cancelBanner, annualFallback,
    monthlyPriceOf, displayFor, methodFor, actionFor, keepsTrial,
    handleUpgrade, handleFoundingAnnual, handleCancelBannerCheckout, handleMonthlyFallbackCheckout,
  };
}

export type Pricing = ReturnType<typeof usePricing>;
