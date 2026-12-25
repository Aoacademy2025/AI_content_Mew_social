type TrialPerson = { plan?: string; trialStartedAt?: string | null; trialEndsAt?: string | null };

/** The seven days of PRO: still running (with the days left, a started day counts), over, or never there. */
export function trialState(me: TrialPerson, now = Date.now()): { daysLeft: number; ended: boolean } {
  const endsAt = me.trialEndsAt ? new Date(me.trialEndsAt).getTime() : 0;
  return {
    daysLeft: endsAt > now ? Math.ceil((endsAt - now) / (24 * 60 * 60 * 1000)) : 0,
    ended: me.plan === "FREE" && !!me.trialStartedAt && !me.trialEndsAt,
  };
}

// #300 — flag-gated: stop pushing an annual upgrade on the expired-trial banner once the
// in-app default checkout is recurring monthly+card. Build-baked, same pattern as pricing-client.tsx.
export const PRICING_DEFAULT_RECURRING = process.env.NEXT_PUBLIC_PRICING_DEFAULT_RECURRING === "1";

/** Where "see the plans" leads for this person: after the trial the pricing page is told where they came from. */
export function trialPricingHref(daysLeft: number, ended: boolean): string {
  return ended && daysLeft === 0 && PRICING_DEFAULT_RECURRING ? "/pricing?source=trial_banner" : "/pricing";
}
