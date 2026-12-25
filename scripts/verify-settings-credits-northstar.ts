/**
 * Regression suite for `/settings` modernization & North Star credit checkout upgrade:
 * 1. Single source of truth for `CREDIT_PACKS` (`199/200`, `499/550`, `799/960`)
 * 2. PromptPay QR + Card Stripe Checkout builder + canonical origin + safe `returnTo`
 * 3. Credit confirmation vs plan confirmation isolation (`periodDays=0` vs `>0`)
 * 4. Payment history classification (`credits` vs `renewal` vs `plan`) & exact ledger lookup
 * 5. `/settings` deep-link `#credits`, Plan-Aware North Star guardrail, and UI hygiene
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  CREDIT_PACKS,
  CREDIT_PACK_LIST,
  buildCreditCheckoutSessionParams,
  classifyPaymentHistoryKind,
  creditPack,
  formatCreditLedgerAction,
  inferCreditsFromBaht,
  resolveCreditBalanceEntitlementMeta,
  resolveCreditCheckoutMethod,
  returnWorkspaceLabel,
  sanitizeCreditReturnPath,
} from "../src/lib/credit-packs";

const read = (p: string) => readFileSync(p, "utf8");

// ── 1. Credit pack ladder & unit economics invariants ───────────────────────
assert.deepEqual(CREDIT_PACKS.starter, { baht: 199, credits: 200 });
assert.deepEqual(CREDIT_PACKS.popular, { baht: 499, credits: 550 });
assert.deepEqual(CREDIT_PACKS.pro, { baht: 799, credits: 960 });
assert.equal(CREDIT_PACK_LIST.length, 3);
assert.equal(CREDIT_PACK_LIST[1].bonusCredits, 50, "popular pack gives +50 bonus (= 1 PRO monthly grant)");
assert.equal(CREDIT_PACK_LIST[1].bonusPct, 10);
assert.equal(CREDIT_PACK_LIST[2].bonusCredits, 160, "pro pack gives +160 bonus (+20%)");
assert.equal(CREDIT_PACK_LIST[2].bonusPct, 20);
assert.ok(CREDIT_PACKS.pro.baht < 990, "top pack stays below ฿990 BUSINESS monthly psychological ceiling");
assert.equal(creditPack("popular")?.credits, 550);
assert.equal(creditPack("__proto__"), null, "prototype properties must never resolve as packs");

// ── 2. PromptPay QR + Card checkout session builder & open-redirect guard ───
assert.equal(resolveCreditCheckoutMethod(undefined), "promptpay", "PromptPay QR is default for fast Thai scan");
assert.equal(resolveCreditCheckoutMethod("promptpay"), "promptpay");
assert.equal(resolveCreditCheckoutMethod("card"), "card");
assert.equal(resolveCreditCheckoutMethod("other"), "promptpay");

assert.equal(sanitizeCreditReturnPath("/video-editor?project=p1"), "/video-editor?project=p1");
assert.equal(sanitizeCreditReturnPath("/hero-script"), "/hero-script");
assert.equal(sanitizeCreditReturnPath("/ai-studio/images"), "/ai-studio/images");
assert.equal(sanitizeCreditReturnPath("//evil.example/phish"), null);
assert.equal(sanitizeCreditReturnPath("https://evil.example/video-editor"), null);
assert.equal(sanitizeCreditReturnPath("/video-editor\\..\\evil"), null);
assert.equal(sanitizeCreditReturnPath("/settings?tab=billing"), null, "prevent self-loop back to /settings");
assert.equal(sanitizeCreditReturnPath("/api/credits/balance"), null, "prevent API route redirect");
assert.equal(returnWorkspaceLabel("/video-editor"), "กลับไปหน้าตัดต่อคลิป");
assert.equal(returnWorkspaceLabel("/hero-script"), "กลับไปเขียนสคริปต์ต่อ");

const promptpaySession = buildCreditCheckoutSessionParams({
  packId: "popular",
  method: "promptpay",
  userId: "user_1",
  customerId: "cus_1",
  userPlan: "PRO",
  origin: "https://studio.heroaiengine.com/",
  returnTo: "/video-editor?project=abc",
  nowMs: 1_700_000_000_000,
});
assert.equal(promptpaySession.mode, "payment");
assert.deepEqual(
  promptpaySession.payment_method_types,
  ["promptpay", "card"],
  "PromptPay selection puts PromptPay first while keeping Card available on Stripe",
);
assert.equal(promptpaySession.line_items?.[0]?.price_data?.unit_amount, 49900);
assert.equal(promptpaySession.metadata?.type, "credits");
assert.equal(promptpaySession.metadata?.credits, "550");
assert.equal(promptpaySession.metadata?.pack, "popular");
assert.equal(promptpaySession.metadata?.method, "promptpay");
assert.equal(
  promptpaySession.success_url,
  "https://studio.heroaiengine.com/settings?tab=billing&credits=success&session_id={CHECKOUT_SESSION_ID}&returnTo=%2Fvideo-editor%3Fproject%3Dabc#credits",
);
assert.equal(
  promptpaySession.cancel_url,
  "https://studio.heroaiengine.com/settings?tab=billing&credits=cancelled&pack=popular&returnTo=%2Fvideo-editor%3Fproject%3Dabc#credits",
);

const cardSession = buildCreditCheckoutSessionParams({
  packId: "pro",
  method: "card",
  userId: "user_2",
  customerId: "cus_2",
  userPlan: "FREE",
  origin: "https://studio.heroaiengine.com",
  returnTo: null,
  nowMs: 1_700_000_000_000,
});
assert.deepEqual(
  cardSession.payment_method_types,
  ["card", "promptpay"],
  "Card selection puts Card first while keeping PromptPay available",
);
assert.equal(cardSession.line_items?.[0]?.price_data?.unit_amount, 79900);
assert.equal(cardSession.metadata?.credits, "960");
assert.match(
  cardSession.line_items?.[0]?.price_data?.product_data?.description ?? "",
  /ไม่ปลดล็อก AI Image/,
  "FREE Stripe description discloses capability boundary",
);

// ── 3. Payment history & CreditLedger customer-safe labels ──────────────────
assert.equal(classifyPaymentHistoryKind({ note: "credits", periodDays: 0 }), "credits");
assert.equal(classifyPaymentHistoryKind({ note: "credits · refunded", periodDays: 0 }), "credits");
assert.equal(classifyPaymentHistoryKind({ note: null, periodDays: 0 }), "credits");
assert.equal(classifyPaymentHistoryKind({ note: "renewal", periodDays: 30 }), "renewal");
assert.equal(classifyPaymentHistoryKind({ note: "โอนธนาคาร · founder", periodDays: 365 }), "plan");

assert.equal(inferCreditsFromBaht(199), 200);
assert.equal(inferCreditsFromBaht(499), 550);
assert.equal(inferCreditsFromBaht(799), 960);
assert.equal(inferCreditsFromBaht(999), 1150, "legacy ฿999 receipts retain 1,150-credit fallback");

const sanitizedVideoImg = formatCreditLedgerAction(
  "spend",
  "ai-image-reservation:video:cmsvh7t4y002mlcc9hy507vdf:scene:3:provider-attempt:0",
);
assert.equal(sanitizedVideoImg, "สร้างรูป AI ประกอบคลิป");
assert.doesNotMatch(sanitizedVideoImg, /cmsvh7t4y/, "internal CUIDs never leak to customer UI");
assert.equal(
  formatCreditLedgerAction("spend", "ai-image-reservation:video:cmtu9:automix:4"),
  "สร้างรูป AI (AutoMix B-Roll)",
);
assert.equal(formatCreditLedgerAction("purchase", "pack:cs_live_123"), "เติมแพ็ก Hero Credits");

// ── 4. Static wiring & security invariants across routes and UI ─────────────
const creditsRoute = read("src/app/api/payments/credits/route.ts");
assert.ok(
  !creditsRoute.includes('req.headers.get("origin")'),
  "credits checkout route must not trust caller-controlled Origin header",
);
assert.ok(
  creditsRoute.includes("buildCreditCheckoutSessionParams"),
  "credits checkout route delegates to pure session builder",
);
assert.ok(
  creditsRoute.includes('status: "PENDING"') && creditsRoute.includes('note: "credits"'),
  "credits checkout records a PENDING credit Payment row for resume/confirmation",
);

const webhookRoute = read("src/app/api/payments/webhook/route.ts");
assert.ok(
  webhookRoute.includes('where: { stripeSessionId: s.id, status: "PENDING" }'),
  "webhook transitions PENDING credit Payment rows to PAID without clobbering REFUNDED rows",
);

const historyRoute = read("src/app/api/payments/history/route.ts");
assert.ok(
  historyRoute.includes("classifyPaymentHistoryKind") && historyRoute.includes("creditsGranted"),
  "payment history classifies credit rows and resolves exact granted credits",
);
assert.ok(
  !historyRoute.includes("note: p.note"),
  "payment history never leaks raw internal admin notes to client JSON",
);

const settingsPage = read("src/components/settings/classic-settings.tsx");
assert.ok(
  settingsPage.includes('hash === "#credits"') && settingsPage.includes("hashchange"),
  "/settings activates billing tab and scrolls when #credits hash is navigated",
);
assert.ok(
  settingsPage.includes("เติม Hero Credits"),
  "Billing history renders credit purchases as Hero Credits instead of 0-day Plan",
);
assert.ok(
  settingsPage.includes("hasStripeSubscription && <ManageSubscriptionButton />"),
  "Stripe portal button only shows for accounts with an active Stripe subscription",
);

const creditsSection = read("src/components/settings/credits-billing-section.tsx");
assert.ok(
  creditsSection.includes("CREDIT_PACK_LIST"),
  "settings credit hub consumes shared CREDIT_PACK_LIST",
);
assert.ok(
  creditsSection.includes("/api/credits/confirmation"),
  "settings credit hub verifies Stripe settlement before confirming PromptPay/Card top-ups",
);
assert.ok(
  creditsSection.includes("settings_credits_guardrail"),
  "FREE credit hub shows North Star PRO upgrade guardrail",
);

const pricingClient = read("src/app/(dashboard)/pricing/pricing-client.tsx");
assert.ok(
  pricingClient.includes("CREDIT_PACK_LIST") && !pricingClient.includes("credits: 1150"),
  "/pricing consumes shared CREDIT_PACK_LIST with zero stale 999/1150 hardcoding",
);

const profileSettings = read("src/components/settings/profile-settings.tsx");
assert.ok(
  !profileSettings.includes("Reset Password"),
  "dead no-op Reset Password button is removed from Clerk-backed ProfileSettings",
);

// ── 5. HERO-136: Credit Pack vs PRO / MCP entitlement clarity for FREE accounts ──
const fixedNow = new Date("2026-12-01T12:00:00.000Z");
const futureDate = new Date("2026-12-08T12:00:00.000Z");
const pastDate = new Date("2026-11-24T12:00:00.000Z");

assert.deepEqual(
  resolveCreditBalanceEntitlementMeta({
    rawPlan: "PRO",
    effectivePlan: "PRO",
    entitlementSource: "SUBSCRIPTION",
    now: fixedNow,
  }),
  {
    plan: "PRO",
    effectivePlan: "PRO",
    canUsePaidFeatures: true,
    onConversionTrial: false,
    postTrialFree: false,
    mcpAccessState: "paid",
  },
  "active paid PRO subscriber resolves paid features + full MCP",
);

assert.deepEqual(
  resolveCreditBalanceEntitlementMeta({
    rawPlan: "FREE",
    effectivePlan: "PRO",
    entitlementSource: "BUNDLE",
    now: fixedNow,
  }),
  {
    plan: "PRO",
    effectivePlan: "PRO",
    canUsePaidFeatures: true,
    onConversionTrial: false,
    postTrialFree: false,
    mcpAccessState: "paid",
  },
  "paid-equivalent Bundle/Grant resolves effective PRO even before row materialization",
);

assert.deepEqual(
  resolveCreditBalanceEntitlementMeta({
    rawPlan: "PRO",
    effectivePlan: "PRO",
    entitlementSource: "TRIAL",
    trialEndsAt: futureDate,
    now: fixedNow,
  }),
  {
    plan: "PRO",
    effectivePlan: "PRO",
    canUsePaidFeatures: false,
    onConversionTrial: true,
    postTrialFree: false,
    mcpAccessState: "paid",
  },
  "active 7-day Conversion Trial is distinguishable from cash/grant paid-equivalent PRO",
);

assert.deepEqual(
  resolveCreditBalanceEntitlementMeta({
    rawPlan: "FREE",
    effectivePlan: "FREE",
    entitlementSource: "FREE",
    trialEndedAt: pastDate,
    now: fixedNow,
  }),
  {
    plan: "FREE",
    effectivePlan: "FREE",
    canUsePaidFeatures: false,
    onConversionTrial: false,
    postTrialFree: true,
    mcpAccessState: "locked_free",
  },
  "expired-trial FREE account resolves postTrialFree=true and mcpAccessState=locked_free",
);

assert.deepEqual(
  resolveCreditBalanceEntitlementMeta({
    rawPlan: "PRO",
    effectivePlan: "FREE",
    entitlementSource: "EXPIRED_TRIAL",
    trialEndsAt: pastDate,
    trialEndedAt: null,
    now: fixedNow,
  }),
  {
    plan: "FREE",
    effectivePlan: "FREE",
    canUsePaidFeatures: false,
    onConversionTrial: false,
    postTrialFree: true,
    mcpAccessState: "locked_free",
  },
  "unsynced expired trial demotes balance plan to FREE with postTrialFree=true",
);

assert.deepEqual(
  resolveCreditBalanceEntitlementMeta({
    rawPlan: "FREE",
    effectivePlan: "FREE",
    entitlementSource: "FREE",
    hasLapsedGrantOrCoupon: true,
    now: fixedNow,
  }),
  {
    plan: "FREE",
    effectivePlan: "FREE",
    canUsePaidFeatures: false,
    onConversionTrial: false,
    postTrialFree: false,
    mcpAccessState: "locked_free",
  },
  "lapsed GRANT coupon FREE account marks MCP locked without misreporting trial history",
);

assert.deepEqual(
  resolveCreditBalanceEntitlementMeta({
    rawPlan: "FREE",
    effectivePlan: "FREE",
    entitlementSource: "FREE",
    now: fixedNow,
  }),
  {
    plan: "FREE",
    effectivePlan: "FREE",
    canUsePaidFeatures: false,
    onConversionTrial: false,
    postTrialFree: false,
    mcpAccessState: "starter_trial",
  },
  "brand-new FREE account keeps starter_trial MCP state and canUsePaidFeatures=false",
);

assert.match(
  cardSession.line_items?.[0]?.price_data?.product_data?.description ?? "",
  /Claude\/Codex MCP/,
  "FREE Stripe Checkout description explicitly excludes Claude/Codex MCP",
);

const balanceRoute = read("src/app/api/credits/balance/route.ts");
assert.ok(
  balanceRoute.includes("resolveEffectiveEntitlement") &&
    balanceRoute.includes("resolveCreditBalanceEntitlementMeta"),
  "GET /api/credits/balance?detail=1 resolves durable entitlement metadata",
);

assert.ok(
  creditsSection.includes('data-testid="free-credit-pack-pro-clarity"'),
  "FREE credit hub renders dedicated Credit Pack vs PRO/MCP clarity callout",
);
assert.ok(
  creditsSection.includes("/pricing?source=settings_credits_free_guard"),
  "FREE credit hub links 1-click PRO CTA to /pricing?source=settings_credits_free_guard",
);
assert.ok(
  creditsSection.includes("ใช้เติมนาทีเรนเดอร์ส่วนเกินได้") &&
    creditsSection.includes("ใช้ปลดล็อก AI Templates หรือเรนเดอร์เกินโควตาได้") &&
    creditsSection.includes("เครดิตไม่ปลดล็อก Hero AI Image") &&
    creditsSection.includes("ไม่ปลดล็อกฟีเจอร์แผน PRO") &&
    creditsSection.includes("Claude / Codex MCP") &&
    creditsSection.includes("อัปเกรดเป็น PRO ฿599/เดือน") &&
    creditsSection.includes("80 นาที/เดือน"),
  "FREE credit hub callout explicitly separates Credit Packs from PRO / Claude & Codex MCP entitlement",
);
assert.ok(
  creditsSection.includes("เฉพาะเติมเครดิต (ไม่ปลดล็อกแผน PRO / MCP)"),
  "FREE Popular ฿499 card overrides ambiguous PRO-month tagline",
);
assert.doesNotMatch(
  creditsSection + balanceRoute,
  /cmx4[a-z0-9]+/i,
  "no customer support ticket IDs or PII leak into UI or route source",
);

console.log("✅ verify-settings-credits-northstar: ALL CHECKS PASSED");
