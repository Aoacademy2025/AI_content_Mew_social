/** What the new settings page works out from the server's answers. Run: npm run verify:settings-page-facts */
import assert from "node:assert/strict";
import { allowance, filmStrip, firstLines, historyLine, planOf, settingsView, trialUntil, type UsageAnswer } from "../src/components/settings/settings-facts";

// The address means the same as on the old page; credits have a section of their own only when they are sold.
assert.equal(settingsView("billing", false, true), "billing");
assert.equal(settingsView("billing", true, true), "credits");
assert.equal(settingsView("billing", true, false), "billing", "no credits section when credits are off");
for (const tab of ["profile", "api-keys", "mcp"] as const) assert.equal(settingsView(tab, true, true), tab);
assert.equal(settingsView("nonsense", false, true), "billing");

// What is left.
const usage = (more: Partial<UsageAnswer>): UsageAnswer => ({ plan: "PRO", used: 3, limit: 100, remaining: 97, resetAt: "2027-01-01T00:00:00Z", ...more });
assert.deepEqual(allowance(usage({ minutes: { used: 18, limit: 80, remaining: 62 } })), { unit: "นาที", left: 62, limit: 80, state: "ok" });
assert.deepEqual(allowance(usage({})), { unit: "คลิป", left: 97, limit: 100, state: "ok" }, "clips when the server counts no minutes");
assert.equal(allowance(usage({ minutes: { used: 78, limit: 80, remaining: 2 } })).state, "low");
assert.equal(allowance(usage({ minutes: { used: 80, limit: 80, remaining: 0 } })).state, "empty");
assert.equal(allowance(usage({ minutes: { used: 83, limit: 80, remaining: -3 } })).left, 0, "never less than nothing");
assert.deepEqual(allowance(usage({ minutes: { used: 79.5, limit: 80, remaining: .5 } })), { unit: "นาที", left: 0, limit: 80, state: "empty" }, "half a minute makes no clip: at least one is counted");

// The strip never says full or empty when it is not.
assert.deepEqual(filmStrip({ left: 5, limit: 5 }), { frames: 5, full: 5 });
assert.deepEqual(filmStrip({ left: 0, limit: 80 }), { frames: 20, full: 0 });
assert.deepEqual(filmStrip({ left: 1, limit: 150 }), { frames: 20, full: 1 });
assert.deepEqual(filmStrip({ left: 149, limit: 150 }), { frames: 20, full: 19 });
assert.deepEqual(filmStrip({ left: 40, limit: 80 }), { frames: 20, full: 10 });
assert.deepEqual(filmStrip({ left: 0, limit: 0 }), { frames: 1, full: 0 });

// The plan that counts is the effective one.
assert.equal(planOf({ plan: "PRO", effectivePlan: "FREE" }), "FREE");
assert.equal(planOf({ plan: "BUSINESS" }), "BUSINESS");
assert.equal(planOf({}), "FREE");
const now = Date.parse("2026-12-26T00:00:00Z");
assert.equal(trialUntil({ trialEndsAt: "2026-12-30T00:00:00Z" }, now), "2026-12-30T00:00:00Z");
assert.equal(trialUntil({ trialEndsAt: "2026-12-20T00:00:00Z" }, now), null);
assert.equal(trialUntil({ trialEndsAt: "2026-12-30T00:00:00Z", hasStripeSubscription: true }, now), null, "who pays is not on trial");

// The payments.
const paid = { id: "p", plan: "PRO", amount: 59900, currency: "thb", status: "PAID", periodDays: 30, createdAt: "2026-12-01T05:00:00Z", paidAt: null };
const line = historyLine(paid);
assert.deepEqual([line.title, line.detail, line.amount, line.status, line.pending], ["แพ็กเกจ PRO", "30 วัน", "฿599", "ชำระแล้ว", false]);
assert.equal(historyLine({ ...paid, kind: "renewal" }).detail, "ต่ออายุอัตโนมัติ (30 วัน)");
assert.deepEqual([historyLine({ ...paid, amount: 49900, periodDays: 0 }).title, historyLine({ ...paid, amount: 49900, periodDays: 0 }).detail], ["เติมเครดิต", "+550 เครดิต"]);
assert.equal(historyLine({ ...paid, kind: "credits", creditsGranted: 1150, amount: 99900 }).detail, "+1,150 เครดิต");
assert.equal(historyLine({ ...paid, kind: "credits", amount: 12300 }).detail, "", "an amount nobody knows gets no made-up number");
assert.equal(historyLine({ ...paid, status: "FAILED" }).status, "ยกเลิก/หมดอายุ");
assert.equal(historyLine({ ...paid, status: "SOMETHING" }).status, "คืนเงิน", "as on the old page");
const many = Array.from({ length: 10 }, (_, index) => historyLine({ ...paid, id: String(index), status: index === 9 ? "PENDING" : "PAID" }));
assert.deepEqual(firstLines(many, false).map(({ id }) => id), ["0", "1", "2", "3", "4", "5", "9"], "what waits to be paid is never hidden");
assert.equal(firstLines(many, true).length, 10);
console.log("verify-settings-page-facts: OK");
