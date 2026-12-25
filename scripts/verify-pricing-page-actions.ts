/**
 * The button of a plan on `/pricing`, for every account there can be: it never sells what checkout refuses, and never
 * hides a way to pay that checkout allows. Run: npm run verify:pricing-page
 */
import assert from "node:assert/strict";
import { isBuying, isPayable, planAction, seatAction, type PlanActionInput, type PlanKey, type PricingMe } from "../src/components/prices/plan-action";
import { baht, fit, planAmount, planDetails, planRows } from "../src/components/prices/plan-facts";
import { checkoutAllowed } from "../src/lib/plan-change";

const DAY = 86_400_000;
const later = new Date(Date.now() + 20 * DAY).toISOString();
const input = (me: PricingMe, more: Partial<PlanActionInput> = {}): PlanActionInput => ({
  known: true, me, onTrial: false, period: "annual", method: "promptpay", annualMethod: "promptpay",
  foundingOffered: false, preserveTrialOnConvert: false, unpaidGrant: false, ...more,
});
const all = (given: PlanActionInput) => (["FREE", "PRO", "BUSINESS"] as const).map((plan) => planAction(plan, given));
const card = { method: "card", annualMethod: "card" } as const;

assert.deepEqual(all(input(null, { known: false })), ["loading", "loading", "loading"], "no button before the account answers");
assert.deepEqual(all(input(null)), ["start", "buy_signed_out", "buy_signed_out"]);
assert.deepEqual(all(input({ plan: "FREE" })), ["current", "buy", "buy"]);
assert.deepEqual(all(input({ plan: "PRO", trialEndsAt: later }, { onTrial: true })), ["included", "buy_trial", "buy"], "a trial can be bought");
const monthly: PricingMe = { plan: "PRO", subStatus: "active", billingPeriod: "monthly", hasStripeSubscription: true };
assert.deepEqual(all(input(monthly, { period: "monthly", ...card })), ["cancel", "current", "manage"]);
assert.deepEqual(all(input(monthly, card)), ["cancel", "manage", "manage"], "no second subscription without the campaign");
assert.deepEqual(all(input(monthly, { ...card, foundingOffered: true })), ["cancel", "founding", "founding"]);
assert.deepEqual(all(input(monthly, { foundingOffered: true })), ["cancel", "overlap", "overlap"], "a PromptPay year waits");
const year: PricingMe = { plan: "PRO", subStatus: "active", billingPeriod: "annual", hasStripeSubscription: true };
assert.deepEqual(all(input(year, { ...card, foundingOffered: true })), ["cancel", "current", "manage"]);
const cash: PricingMe = { plan: "BUSINESS", planExpiresAt: later };
assert.deepEqual(all(input(cash)), ["included", "included", "buy_renew"]);
assert.deepEqual(all(input(cash, card)), ["included", "included", "wait"], "days that are paid are not lost to a card");
assert.deepEqual(all(input(cash, { ...card, unpaidGrant: true })), ["included", "included", "buy_renew"]);
assert.deepEqual(all(input({ plan: "PRO", subStatus: "past_due", billingPeriod: "monthly" }, card)), ["included", "buy_renew", "buy"]);

// Every account against the server's own rule.
let seen = 0;
for (const plan of ["FREE", "PRO", "BUSINESS"] as const)
for (const subStatus of [null, "active", "trialing", "past_due", "canceled"])
for (const billingPeriod of [null, "monthly", "annual"] as const)
for (const onTrial of plan === "PRO" ? [true, false] : [false])
for (const planExpiresAt of [null, later])
for (const hasStripeSubscription of [true, false])
for (const paid of [true, false])
for (const preserveTrialOnConvert of [true, false])
for (const period of ["monthly", "annual"] as const)
for (const method of ["card", "promptpay"] as const)
for (const target of ["PRO", "BUSINESS"] as const) {
  // A trial has no subscription and no paid days.
  if (onTrial && (subStatus || planExpiresAt || hasStripeSubscription)) continue;
  const me: PricingMe = { plan, subStatus, billingPeriod, planExpiresAt, hasStripeSubscription, trialEndsAt: onTrial ? later : null };
  const action = planAction(target as PlanKey, input(me, { onTrial, period, method, annualMethod: method, preserveTrialOnConvert, unpaidGrant: !paid }));
  const allowed = checkoutAllowed({
    plan, subStatus, stripeSubscriptionId: hasStripeSubscription ? "present" : null,
    trialEndsAt: onTrial ? new Date(later) : null, planExpiresAt: planExpiresAt ? new Date(planExpiresAt) : null,
    hasQualifyingCashPayment: paid,
  }, target, new Date(), { recurring: method === "card", preserveTrialOnConvert }).allowed;
  assert.equal(isBuying(action), allowed, `${JSON.stringify(me)} ${target} ${period} ${method} paid=${paid}: ${action}`);
  seen += 1;
}
assert.ok(seen > 1500, `${seen} accounts`);

// The one button on a seat stands for every way to pay behind it.
assert.equal(seatAction(["overlap", "founding"]), "founding");
assert.equal(seatAction(["wait", "buy_renew"]), "buy_renew");
assert.equal(seatAction(["manage", "overlap"]), "manage");
assert.equal(seatAction([]), "loading");
assert.deepEqual((["loading", "current", "included", "wait", "overlap", "manage", "cancel"] as const).filter(isPayable), [], "the payment window opens only to pay");

// The numbers are the enforced ones, and only the meter that is live is shown.
assert.deepEqual(planAmount("FREE", true), { amount: 5, unit: "นาที" });
assert.deepEqual(planAmount("FREE", true, true), { amount: 15, unit: "นาที" });
assert.deepEqual([planAmount("PRO", true).amount, planAmount("BUSINESS", true).amount], [80, 150]);
assert.deepEqual([planAmount("FREE", false).amount, planAmount("PRO", false).amount, planAmount("BUSINESS", false).amount], [2, 100, 300]);
for (const plan of ["FREE", "PRO", "BUSINESS"] as const) for (const trial of [true, false]) {
  const words = JSON.stringify(planRows(plan, { features: ["100 คลิป/เดือน"], minuteQuota: true, trial }));
  assert.ok(!/\d+ คลิป/.test(words), "a clip cap that is not checked is not promised: " + words);
}
const rows = (features: string[]) => planRows("PRO", { features, minuteQuota: true, trial: false }).map(([count]) => count);
assert.deepEqual(rows([]), ["6 นาที", "7 วัน", "5 แบรนด์", "25 ภาพ AI", "คมชัด 1080p"]);
assert.deepEqual(rows(["ใช้งานผ่านแชท", "ช่วยเหลือแบบเร่งด่วน"]).slice(5), ["แชท AI", "ช่วยเหลือ"], "said while the team lists it");
const own = planDetails("PRO", { name: "Pro", price: 599, badge: null, tagline: "", features: ["เรื่องที่ทีมเขียน", "เรื่องที่ทีมเขียน"] });
assert.equal(own.filter((line) => line === "เรื่องที่ทีมเขียน").length, 1, "the team's own line is there, once");
assert.equal(fit("Pro", 7), 1);
assert.ok(fit("Pro ครีเอเตอร์มืออาชีพ", 7) < 0.5);
assert.equal(fit("ผู้", 1), 1, "marks above and below take no room");
assert.equal(baht(12990), "฿12,990");
assert.equal(baht(479.2), "฿479.20");
console.log(`verify-pricing-page-actions: OK (${seen} accounts)`);
