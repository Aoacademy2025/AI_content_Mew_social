/**
 * HERO-175 — starting checkout again must never cancel a PromptPay QR the customer may have paid,
 * while two open tabs still cannot both be paid.
 *
 *   npx tsx scripts/verify-hero-175-pending-checkout.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  PROMPTPAY_WAIT_MESSAGE,
  classifyPendingSession,
  pendingCheckoutRefusal,
  settlePendingCheckouts,
  stripePendingSessionReader,
  type PendingSessionView,
} from "../src/lib/pending-checkout";
import { buildCheckoutSessionParams } from "../src/lib/checkout-session-params";
import { buildCreditCheckoutSessionParams } from "../src/lib/credit-packs";

type Row = { id: string; stripeSessionId: string; plan: string; periodDays: number };

const QR_SHOWN = (url = "https://checkout.stripe.test/qr-a"): PendingSessionView => ({
  status: "open",
  url,
  expires_at: Date.UTC(2026, 11, 8, 6, 30) / 1000, // 13:30 ICT
  payment_intent: { status: "requires_action", next_action: { type: "promptpay_display_qr_code" } },
});
const CARD_FORM: PendingSessionView = { status: "open", url: "https://checkout.stripe.test/card", expires_at: null, payment_intent: null };
const CARD_DECLINED: PendingSessionView = {
  status: "open", url: "https://checkout.stripe.test/card2", expires_at: null,
  payment_intent: { status: "requires_payment_method", next_action: null },
};
const CARD_3DS: PendingSessionView = {
  status: "open", url: "https://checkout.stripe.test/3ds", expires_at: null,
  payment_intent: { status: "requires_action", next_action: { type: "use_stripe_sdk" } },
};
const PROCESSING: PendingSessionView = {
  status: "open", url: "https://checkout.stripe.test/p", expires_at: null,
  payment_intent: { status: "processing" },
};
const EXPIRED: PendingSessionView = { status: "expired", url: null, expires_at: null, payment_intent: "pi_x" };
const COMPLETE: PendingSessionView = { status: "complete", url: null, expires_at: null, payment_intent: "pi_y" };

function harness(sessions: Record<string, PendingSessionView | null>, opts: { expireFails?: boolean } = {}) {
  const expired: string[] = [];
  return {
    expired,
    retrieve: async (id: string) => sessions[id] ?? null,
    expire: async (id: string) => {
      if (opts.expireFails) throw new Error("session is not open");
      expired.push(id);
    },
  };
}

const want = (plan: string, periodDays: number) => (row: Row) => row.plan === plan && row.periodDays === periodDays;
let passed = 0;
async function check(name: string, fn: () => Promise<void> | void) {
  await fn();
  passed += 1;
  console.log(`  ✓ ${name}`);
}

async function main() {
  // ── classification ──
  await check("a shown PromptPay QR is in flight", () => assert.equal(classifyPendingSession(QR_SHOWN()), "in_flight"));
  await check("a processing payment is in flight", () => assert.equal(classifyPendingSession(PROCESSING), "in_flight"));
  await check("a card form, a declined card and an abandoned 3DS are idle", () => {
    assert.equal(classifyPendingSession(CARD_FORM), "open_idle");
    assert.equal(classifyPendingSession(CARD_DECLINED), "open_idle");
    assert.equal(classifyPendingSession(CARD_3DS), "open_idle");
  });
  await check("expired or missing is gone; complete or succeeded is settled", () => {
    assert.equal(classifyPendingSession(EXPIRED), "gone");
    assert.equal(classifyPendingSession(null), "gone");
    assert.equal(classifyPendingSession(COMPLETE), "settled");
    assert.equal(
      classifyPendingSession({ status: "open", url: null, expires_at: null, payment_intent: { status: "succeeded" } }),
      "settled",
    );
  });

  // ── AC: re-click with an open PromptPay session for the same plan and term ──
  await check("re-click while the QR is open returns the customer to the same QR and expires nothing", async () => {
    const h = harness({ cs_a: QR_SHOWN() });
    const out = await settlePendingCheckouts({
      pending: [{ id: "row_a", stripeSessionId: "cs_a", plan: "PRO", periodDays: 30 }],
      isSamePurchase: want("PRO", 30), retrieve: h.retrieve, expire: h.expire,
    });
    assert.deepEqual(out, { kind: "resume", url: "https://checkout.stripe.test/qr-a", failedRowIds: [] });
    assert.deepEqual(h.expired, []);
  });

  // ── AC: re-click after the session expired ──
  await check("re-click after the QR expired proceeds and marks only that row failed", async () => {
    const h = harness({ cs_a: EXPIRED });
    const out = await settlePendingCheckouts({
      pending: [{ id: "row_a", stripeSessionId: "cs_a", plan: "PRO", periodDays: 30 }],
      isSamePurchase: want("PRO", 30), retrieve: h.retrieve, expire: h.expire,
    });
    assert.deepEqual(out, { kind: "proceed", failedRowIds: ["row_a"] });
    assert.deepEqual(h.expired, []);
  });

  // ── AC: re-click with a different plan or term ──
  for (const [plan, days] of [["BUSINESS", 30], ["PRO", 365]] as const) {
    await check(`re-click for ${plan}/${days}d while a PRO/30d QR is open is refused, QR kept`, async () => {
      const h = harness({ cs_a: QR_SHOWN() });
      const out = await settlePendingCheckouts({
        pending: [{ id: "row_a", stripeSessionId: "cs_a", plan: "PRO", periodDays: 30 }],
        isSamePurchase: want(plan, days), retrieve: h.retrieve, expire: h.expire,
      });
      assert.equal(out.kind, "payment_in_flight");
      assert.deepEqual(out.failedRowIds, []);
      assert.deepEqual(h.expired, []);
      if (out.kind !== "payment_in_flight") return;
      const refusal = pendingCheckoutRefusal(out);
      assert.equal(refusal.status, 409);
      assert.equal(refusal.body.code, "PROMPTPAY_PENDING");
      assert.equal(refusal.body.resumeUrl, "https://checkout.stripe.test/qr-a");
      assert.match(refusal.body.userAction, /ไม่ต้องจ่ายซ้ำ/);
      assert.match(refusal.body.userAction, /13:30/);
    });
  }

  // ── AC: the two-tab case still cannot be paid twice ──
  await check("two tabs: an idle earlier card tab is expired before the new session (old guard kept)", async () => {
    const h = harness({ cs_a: CARD_FORM, cs_b: CARD_3DS, cs_c: CARD_DECLINED });
    const out = await settlePendingCheckouts({
      pending: [
        { id: "row_a", stripeSessionId: "cs_a", plan: "PRO", periodDays: 365 },
        { id: "row_b", stripeSessionId: "cs_b", plan: "PRO", periodDays: 365 },
        { id: "row_c", stripeSessionId: "cs_c", plan: "PRO", periodDays: 365 },
      ],
      isSamePurchase: want("PRO", 365), retrieve: h.retrieve, expire: h.expire,
    });
    assert.deepEqual(out, { kind: "proceed", failedRowIds: ["row_a", "row_b", "row_c"] });
    assert.deepEqual(h.expired, ["cs_a", "cs_b", "cs_c"]);
  });
  await check("two tabs: a QR open in tab A + same purchase in tab B reuses A — no second payable session", async () => {
    const h = harness({ cs_a: QR_SHOWN(), cs_b: CARD_FORM });
    const out = await settlePendingCheckouts({
      pending: [
        { id: "row_a", stripeSessionId: "cs_a", plan: "PRO", periodDays: 30 },
        { id: "row_b", stripeSessionId: "cs_b", plan: "PRO", periodDays: 30 },
      ],
      isSamePurchase: want("PRO", 30), retrieve: h.retrieve, expire: h.expire,
    });
    assert.equal(out.kind, "resume");
    assert.deepEqual(h.expired, ["cs_b"], "the idle card tab is still closed");
  });
  await check("two QRs in flight at once: refuse rather than pick one", async () => {
    const h = harness({ cs_a: QR_SHOWN("https://a"), cs_b: QR_SHOWN("https://b") });
    const out = await settlePendingCheckouts({
      pending: [
        { id: "row_a", stripeSessionId: "cs_a", plan: "PRO", periodDays: 30 },
        { id: "row_b", stripeSessionId: "cs_b", plan: "PRO", periodDays: 30 },
      ],
      isSamePurchase: want("PRO", 30), retrieve: h.retrieve, expire: h.expire,
    });
    assert.equal(out.kind, "payment_in_flight");
    assert.deepEqual(h.expired, []);
  });

  // ── payment already received / processing ──
  await check("a completed earlier session refuses a new checkout and stays PENDING for the webhook", async () => {
    const h = harness({ cs_a: COMPLETE });
    const out = await settlePendingCheckouts({
      pending: [{ id: "row_a", stripeSessionId: "cs_a", plan: "PRO", periodDays: 30 }],
      isSamePurchase: want("PRO", 30), retrieve: h.retrieve, expire: h.expire,
    });
    assert.deepEqual(out, { kind: "payment_received", failedRowIds: [] });
    const refusal = pendingCheckoutRefusal(out);
    assert.equal(refusal.body.code, "PAYMENT_CONFIRMING");
    assert.match(refusal.body.userAction, /ไม่ต้องชำระซ้ำ/);
  });
  await check("a processing payment is never expired", async () => {
    const h = harness({ cs_a: PROCESSING });
    const out = await settlePendingCheckouts({
      pending: [{ id: "row_a", stripeSessionId: "cs_a", plan: "PRO", periodDays: 30 }],
      isSamePurchase: want("BUSINESS", 30), retrieve: h.retrieve, expire: h.expire,
    });
    assert.equal(out.kind, "payment_in_flight");
    assert.deepEqual(h.expired, []);
  });
  await check("a failed expire leaves the row PENDING (it may have just been paid)", async () => {
    const h = harness({ cs_a: CARD_FORM }, { expireFails: true });
    const out = await settlePendingCheckouts({
      pending: [{ id: "row_a", stripeSessionId: "cs_a", plan: "PRO", periodDays: 30 }],
      isSamePurchase: want("PRO", 30), retrieve: h.retrieve, expire: h.expire,
    });
    assert.deepEqual(out, { kind: "proceed", failedRowIds: [] });
  });

  // ── Stripe adapter ──
  await check("reader: missing session → null; other Stripe errors propagate; expands the intent", async () => {
    let params: unknown;
    const ok = stripePendingSessionReader({ checkout: { sessions: { retrieve: async (_id, p) => { params = p; return CARD_FORM; } } } });
    assert.equal(await ok("cs"), CARD_FORM);
    assert.deepEqual(params, { expand: ["payment_intent"] });
    const missing = stripePendingSessionReader({ checkout: { sessions: { retrieve: async () => { throw Object.assign(new Error("x"), { code: "resource_missing" }); } } } });
    assert.equal(await missing("cs"), null);
    const down = stripePendingSessionReader({ checkout: { sessions: { retrieve: async () => { throw Object.assign(new Error("down"), { statusCode: 500 }); } } } });
    await assert.rejects(down("cs"), /down/);
  });

  // ── AC: the same rule applies to credit-pack checkout; both routes use it ──
  await check("both checkout routes go through the rule and never expire a session directly", () => {
    for (const file of ["src/app/api/payments/checkout/route.ts", "src/app/api/payments/credits/route.ts"]) {
      const src = readFileSync(file, "utf8");
      assert.match(src, /settlePendingCheckouts\(/, `${file} must call settlePendingCheckouts`);
      assert.match(src, /pendingCheckoutRefusal\(/, `${file} must answer a refusal`);
      assert.doesNotMatch(src, /sessions\.expire\(\w+\.stripeSessionId\)/, `${file} still expires sessions blindly`);
      assert.doesNotMatch(src, /updateMany\(\{\s*where: \{ userId, status: "PENDING"/, `${file} still fails every PENDING row`);
    }
  });

  // ── AC: the customer-facing flow tells a PromptPay payer to wait ──
  await check("every session that offers PromptPay shows the wait message; card-only sessions do not", () => {
    const base = {
      plan: "PRO" as const, userId: "u", customerId: "cus", origin: "https://studio.test",
      appliedPromotionCode: null, appliedCouponId: null, isFounding: false, isFoundingMemberUpgrade: false,
      refCode: null, stripeTrialEnd: null, nowMs: 0, promptpayMonthlyEnabled: true, monthlyPromptpayOffered: true,
    };
    const qr = buildCheckoutSessionParams({ ...base, period: "monthly", requestedMethod: "promptpay" } as never);
    assert.deepEqual(qr.payment_method_types, ["promptpay"]);
    assert.equal(qr.custom_text?.submit?.message, PROMPTPAY_WAIT_MESSAGE);
    const card = buildCheckoutSessionParams({ ...base, period: "monthly", requestedMethod: "card" } as never);
    assert.deepEqual(card.payment_method_types, ["card"]);
    assert.equal(card.custom_text, undefined);
    for (const method of ["card", "promptpay"] as const) {
      const credits = buildCreditCheckoutSessionParams({
        packId: "starter" as never, method, userId: "u", customerId: "cus", userPlan: "PRO", origin: "https://studio.test", returnTo: null, nowMs: 0,
      } as never);
      assert.equal(credits.custom_text?.submit?.message, PROMPTPAY_WAIT_MESSAGE);
    }
  });

  console.log(`\nHERO-175 pending checkout: ${passed} checks passed`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
