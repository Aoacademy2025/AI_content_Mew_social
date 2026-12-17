import { templateStoreEnabled, isTemplateDetailPath } from "./ai-template-contract";
import type Stripe from "stripe";
import { PROMPTPAY_WAIT_MESSAGE } from "./pending-checkout";

/**
 * Single Prisma-free source of truth for Hero Credit packs, checkout params,
 * safe workspace return links, and customer-facing ledger/history labels.
 *
 * Pricing ladder (North Star MAPC + AOV + Unit Margin calibrated):
 * - starter: ฿199 -> 200 credits (฿1.00/cr, 100 AI images, entry anchor)
 * - popular: ฿499 -> 550 credits (+10% / +50 free = 1 full PRO monthly grant, 275 AI images)
 * - pro:     ฿799 -> 960 credits (+20% / +160 free, below ฿990 BUSINESS anchor, 480 AI images)
 */

export type CreditPackId = "starter" | "popular" | "pro";

export type CreditPackSpec = {
  id: CreditPackId;
  label: string;
  baht: number;
  credits: number;
  baseCredits: number;
  bonusCredits: number;
  bonusPct: number;
  aiImages: number;
  estimatedClipsLabel: string;
  overflowMinutes: number;
  bahtPerCreditLabel: string;
  highlight: boolean;
  badgeLabel: string | null;
  bonusTagline: string | null;
};

export const CREDIT_PACKS: Record<CreditPackId, { baht: number; credits: number }> = {
  starter: { baht: 199, credits: 200 },
  popular: { baht: 499, credits: 550 },
  pro:     { baht: 799, credits: 960 },
};

export const CREDIT_PACK_LIST: readonly CreditPackSpec[] = [
  {
    id: "starter",
    label: "Starter",
    baht: 199,
    credits: 200,
    baseCredits: 200,
    bonusCredits: 0,
    bonusPct: 0,
    aiImages: 100,
    estimatedClipsLabel: "8–12 คลิป",
    overflowMinutes: 100,
    bahtPerCreditLabel: "฿1.00",
    highlight: false,
    badgeLabel: null,
    bonusTagline: "แพ็กเริ่มต้น ทดลองเติมง่าย",
  },
  {
    id: "popular",
    label: "Popular",
    baht: 499,
    credits: 550,
    baseCredits: 500,
    bonusCredits: 50,
    bonusPct: 10,
    aiImages: 275,
    estimatedClipsLabel: "22–28 คลิป",
    overflowMinutes: 275,
    bahtPerCreditLabel: "฿0.91",
    highlight: true,
    badgeLabel: "+10%",
    bonusTagline: "แถมฟรี +50 เครดิต (= โควต้า PRO 1 เดือนเต็ม!)",
  },
  {
    id: "pro",
    label: "Pro Pack",
    baht: 799,
    credits: 960,
    baseCredits: 800,
    bonusCredits: 160,
    bonusPct: 20,
    aiImages: 480,
    estimatedClipsLabel: "40–48 คลิป",
    overflowMinutes: 480,
    bahtPerCreditLabel: "฿0.83",
    highlight: false,
    badgeLabel: "+20%",
    bonusTagline: "แถมฟรี +160 เครดิต · คุ้มสุดสำหรับสายทำคลิปต่อเนื่อง",
  },
] as const;

export function creditPack(id: string): { baht: number; credits: number } | null {
  if (!Object.prototype.hasOwnProperty.call(CREDIT_PACKS, id)) return null;
  return CREDIT_PACKS[id as CreditPackId] ?? null;
}

export function isCreditPackId(value: unknown): value is CreditPackId {
  return value === "starter" || value === "popular" || value === "pro";
}

export type CreditCheckoutMethod = "promptpay" | "card";

export function resolveCreditCheckoutMethod(raw: unknown): CreditCheckoutMethod {
  return raw === "card" ? "card" : "promptpay";
}

const ALLOWED_RETURN_PREFIXES = [
  "/video-editor",
  "/video-creator",
  "/hero-script",
  "/ai-studio",
  "/dashboard",
  "/content",
  "/style",
  "/styles",
  "/brand",
  "/mcp",
] as const;

/**
 * Strict same-origin workspace path validator. Blocks protocol-relative (`//`),
 * external URLs, control chars, backslashes, and self-loops to `/settings` or `/api`.
 */
export function sanitizeCreditReturnPath(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  if (templateStoreEnabled && isTemplateDetailPath(raw)) return raw;
  const trimmed = raw.trim();
  if (trimmed.startsWith("/templates/")) return null;
  if (!trimmed.startsWith("/") || trimmed.startsWith("//") || trimmed.includes("\\")) {
    return null;
  }
  if (/[\u0000-\u001f\u007f]/.test(trimmed) || trimmed.length > 240) {
    return null;
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed, "https://studio.heroaiengine.com");
  } catch {
    return null;
  }
  if (parsed.origin !== "https://studio.heroaiengine.com") return null;
  const allowed = ALLOWED_RETURN_PREFIXES.some(
    (prefix) => parsed.pathname === prefix || parsed.pathname.startsWith(`${prefix}/`),
  );
  if (!allowed) return null;
  return `${parsed.pathname}${parsed.search}`;
}

export function returnWorkspaceLabel(returnPath: string | null): string {
  if (!returnPath) return "กลับไปหน้าทำงาน";
  if (returnPath.startsWith("/video-editor")) return "กลับไปหน้าตัดต่อคลิป";
  if (returnPath.startsWith("/video-creator")) return "กลับไปสร้างคลิปต่อ";
  if (returnPath.startsWith("/hero-script")) return "กลับไปเขียนสคริปต์ต่อ";
  if (returnPath.startsWith("/ai-studio")) return "กลับไปหน้า AI Studio";
  if (isTemplateDetailPath(returnPath)) return "กลับไปยืนยัน AI Templates";
  if (returnPath.startsWith("/styles")) return "กลับไปคลังสไตล์ตัดต่อ";
  if (returnPath.startsWith("/brand")) return "กลับไปหน้า Brand";
  if (returnPath.startsWith("/mcp")) return "กลับไปหน้า AI Agent";
  return "กลับไปหน้าแดชบอร์ด";
}

export type BuildCreditCheckoutParamsInput = {
  packId: CreditPackId;
  method: CreditCheckoutMethod;
  userId: string;
  customerId: string;
  userPlan: "FREE" | "PRO" | "BUSINESS";
  origin: string;
  returnTo: string | null;
  nowMs: number;
};

/**
 * Pure Stripe Checkout session builder for one-time Hero Credit packs.
 * Always enables BOTH PromptPay QR and Card in THB `mode: "payment"`, placing
 * the customer's chosen payment method first so Stripe pre-focuses it.
 */
export function buildCreditCheckoutSessionParams(
  input: BuildCreditCheckoutParamsInput,
): Stripe.Checkout.SessionCreateParams {
  const pack = CREDIT_PACKS[input.packId];
  const cleanOrigin = input.origin.replace(/\/$/, "");
  const returnQuery = input.returnTo ? `&returnTo=${encodeURIComponent(input.returnTo)}` : "";

  const paymentMethodTypes: Stripe.Checkout.SessionCreateParams["payment_method_types"] =
    input.method === "card" ? ["card", "promptpay"] : ["promptpay", "card"];

  return {
    mode: "payment",
    customer: input.customerId,
    payment_method_types: paymentMethodTypes,
    // HERO-175: both methods are offered, so every credit session tells a PromptPay payer to wait.
    custom_text: { submit: { message: PROMPTPAY_WAIT_MESSAGE } },
    line_items: [
      {
        price_data: {
          currency: "thb",
          unit_amount: pack.baht * 100,
          product_data: {
            name: `HERO Credits — ${pack.credits.toLocaleString()} เครดิต`,
            description:
              input.userPlan === "FREE"
                ? (templateStoreEnabled ? "ใช้ปลดล็อก AI Templates หรือ" : "") + "เติมนาทีเรนเดอร์ส่วนเกิน (2 เครดิต/นาที) ไม่ปลดล็อก AI Image, Claude/Codex MCP, Avatar หรือฟีเจอร์แผน PRO"
                : `สร้างรูป AI ได้ ~${Math.floor(pack.credits / 2).toLocaleString()} รูป หรือเติมนาทีส่วนเกิน · เครดิตที่ซื้อไม่หมดอายุ`,
          },
        },
        quantity: 1,
      },
    ],
    metadata: {
      userId: input.userId,
      type: "credits",
      pack: input.packId,
      credits: String(pack.credits),
      method: input.method,
    },
    expires_at: Math.floor(input.nowMs / 1000) + 30 * 60,
    success_url: `${cleanOrigin}/settings?tab=billing&credits=success&session_id={CHECKOUT_SESSION_ID}${returnQuery}#credits`,
    cancel_url: `${cleanOrigin}/settings?tab=billing&credits=cancelled&pack=${input.packId}${returnQuery}#credits`,
  };
}

export type PaymentHistoryKind = "credits" | "renewal" | "plan";

/**
 * Infers the credit amount granted for historical or current credit-pack charges
 * when displaying payment history rows (`amount` in satang).
 */
export function inferCreditsFromBaht(baht: number): number | null {
  if (baht === 199) return 200;
  if (baht === 499) return 550;
  if (baht === 799) return 960;
  if (baht === 999) return 1150; // historical legacy tier
  return null;
}

export function classifyPaymentHistoryKind(row: {
  note?: string | null;
  periodDays: number;
}): PaymentHistoryKind {
  const note = row.note?.toLowerCase() ?? "";
  if (note === "credits" || note.startsWith("credits ") || note.startsWith("credits·") || row.periodDays === 0) {
    return "credits";
  }
  if (note.includes("renewal")) {
    return "renewal";
  }
  return "plan";
}

export function formatCreditLedgerAction(kind: string, action: string | null | undefined): string {
  const act = action ?? "";
  if (kind === "purchase") {
    return "เติมแพ็ก Hero Credits";
  }
  if (kind === "grant") {
    if (act.startsWith("refund") || act.includes("refund")) return "คืนเครดิตอัตโนมัติ (งานไม่สำเร็จ)";
    return "รับโควต้าเครดิตประจำเดือน";
  }
  if (kind === "expire") {
    return "เครดิตโปรโมชันหมดอายุ";
  }
  if (act.startsWith("ai-template:")) return "ปลดล็อก AI Templates";
  if (act.includes(":automix:")) return "สร้างรูป AI (AutoMix B-Roll)";
  if (act.startsWith("ai-image-reservation:broll-window:")) return "สร้างรูป AI เปลี่ยนฉาก B-Roll";
  if (act.startsWith("ai-image-reservation:brand")) return "สร้างตัวอย่างภาพ Brand Look";
  if (act.startsWith("ai-image-reservation:video:")) return "สร้างรูป AI ประกอบคลิป";
  if (act.startsWith("ai-image")) return "สร้างรูปใน AI Studio";
  if (act.includes("story-director")) return "วิเคราะห์คลิปด้วย AI Story Director";
  if (act.startsWith("render-overflow:")) return "ใช้เครดิตเรนเดอร์เกินโควต้านาที";
  return "ใช้งานเครดิตในสตูดิโอ";
}

export type CreditHubPlanTier = "FREE" | "PRO" | "BUSINESS";
export type CreditHubMcpAccessState = "paid" | "starter_trial" | "locked_free";

export type CreditBalanceEntitlementMetaInput = {
  rawPlan: string;
  effectivePlan: string;
  entitlementSource: string;
  trialEndsAt?: Date | null;
  trialEndedAt?: Date | null;
  planExpiresAt?: Date | null;
  hasLapsedGrantOrCoupon?: boolean;
  suspended?: boolean;
  now?: Date;
};

export type CreditBalanceEntitlementMeta = {
  plan: CreditHubPlanTier;
  effectivePlan: CreditHubPlanTier;
  canUsePaidFeatures: boolean;
  onConversionTrial: boolean;
  postTrialFree: boolean;
  mcpAccessState: CreditHubMcpAccessState;
};

/**
 * Pure entitlement metadata projection for `GET /api/credits/balance` (HERO-136).
 * Distinguishes paid/paid-equivalent PRO & BUSINESS accounts, active 7-day
 * Conversion Trial accounts, never-trialed FREE accounts, and post-trial /
 * lapsed FREE accounts whose MCP token creation (`canCreateMcpTokenForUser`) is
 * locked until they upgrade to PRO or BUSINESS.
 */
export function resolveCreditBalanceEntitlementMeta(
  input: CreditBalanceEntitlementMetaInput,
): CreditBalanceEntitlementMeta {
  const now = input.now ?? new Date();
  const normalizedPlan: CreditHubPlanTier =
    !input.suspended && (input.effectivePlan === "PRO" || input.effectivePlan === "BUSINESS")
      ? input.effectivePlan
      : "FREE";

  const onConversionTrial =
    normalizedPlan !== "FREE" && input.entitlementSource === "TRIAL";

  const canUsePaidFeatures = normalizedPlan !== "FREE" && !onConversionTrial;

  const hadTrialThatEnded = Boolean(
    input.trialEndedAt || (input.trialEndsAt && input.trialEndsAt <= now),
  );
  const postTrialFree = normalizedPlan === "FREE" && hadTrialThatEnded;

  const hadLapsedPaidOrGrant = Boolean(
    input.suspended ||
      hadTrialThatEnded ||
      input.hasLapsedGrantOrCoupon ||
      (input.planExpiresAt && input.planExpiresAt <= now),
  );

  const mcpAccessState: CreditHubMcpAccessState =
    normalizedPlan !== "FREE"
      ? "paid"
      : hadLapsedPaidOrGrant
        ? "locked_free"
        : "starter_trial";

  return {
    plan: normalizedPlan,
    effectivePlan: normalizedPlan,
    canUsePaidFeatures,
    onConversionTrial,
    postTrialFree,
    mcpAccessState,
  };
}
