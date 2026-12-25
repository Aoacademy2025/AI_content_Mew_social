"use client";

import { useState } from "react";
import Link from "next/link";
import {
  AlertCircle, ArrowRight, Check, ChevronDown, CreditCard, Crown, Loader2,
  QrCode, ShieldCheck, Sparkles, Building2, Zap, Tag, Clock,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { CouponBox } from "@/components/settings/coupon-box";
import { marketingPlanFeatures, supplementalPlanFeatures } from "@/lib/marketing-plan-facts";
import { PRESERVE_TRIAL_CONVERT_LINE } from "@/lib/preserve-trial";
import type { PaidTier } from "@/lib/pricing-period-method";
import type { PlanConfig } from "@/lib/plan-config";
import type { PlanKey } from "@/components/prices/plan-action";
import { PRICING_DEFAULT_RECURRING, type Pricing } from "@/components/prices/use-pricing";
import { GrantExpiryBanner } from "@/components/billing/grant-expiry-banner";
import { CREDIT_PACK_LIST } from "@/lib/credit-packs";

// Violet single-accent house tokens (from video-editor/_v2/tokens.ts) — see dashboard/page.tsx, settings/page.tsx
const HEAD = { fontFamily: "var(--font-kanit), Kanit, sans-serif" } as const;
const VIOLET = "#8B5CF6";
const VIOLET_GRAD = "linear-gradient(180deg,#8B66F8,#6C4CF4)";
const VIOLET_LIGHT = "#B9A6FF";
const VIOLET_TILE_BG = "rgba(139,92,246,.10)";
const VIOLET_TILE_BORDER = "hsl(258 90% 66% / .45)";
const GLOW = "0 8px 26px rgba(108,76,244,.35)";

// .ve-card / .ve-card-hover now live in globals.css (Editor v2 house utilities).

const TIER_META: {
  key: PlanKey;
  cfgKey: keyof PlanConfig;
  icon: React.ElementType;
  highlight?: boolean;
  orderClass: string;
}[] = [
  { key: "FREE", cfgKey: "free", icon: Zap, orderClass: "order-3 md:order-1" },
  { key: "PRO", cfgKey: "pro", icon: Crown, highlight: true, orderClass: "order-1 md:order-2" },
  { key: "BUSINESS", cfgKey: "business", icon: Building2, orderClass: "order-2 md:order-3" },
];

const FAQS = [
  {
    q: "จ่ายด้วย PromptPay ต่างจากบัตรเครดิต/เดบิตยังไง?",
    a: "เลือกสแกน PromptPay QR ผ่านแอปธนาคารไทยได้ทันที (ทั้งแบบ 30 วัน หรือรายปี 1 ปี) คิดเงินครั้งเดียว ไม่ตัดเงินอัตโนมัติ เมื่อใกล้ครบกำหนดค่อยกดต่ออายุเองได้ · ส่วนบัตรเครดิต/เดบิตจะต่ออายุให้อัตโนมัติเพื่อความต่อเนื่อง และกดยกเลิกเองได้ทุกเมื่อ",
  },
  {
    q: "ราคาผู้ก่อตั้ง (รายปีลด 50%) คิดเงินยังไง?",
    a: "เมื่อสลับเป็นแบบรายปีในช่วงสิทธิ์ 100 ที่นั่งแรก ระบบลดราคาให้ 50% จากราคารายปีปกติทันทีโดยไม่ต้องกรอกโค้ด (เช่น แพ็ก Pro เฉลี่ยเพียงเดือนละ ฿250) เลือกจ่ายได้ทั้งสแกน PromptPay QR ครั้งเดียว หรือตัดบัตรรายปี",
  },
  {
    q: "สมัครตอนยังเหลือวันทดลองฟรี 7 วัน วันทดลองที่เหลือจะหายไหม?",
    a: "ไม่หายค่ะ ระบบจะเก็บวันทดลองที่เหลือไว้ให้ครบ แล้วเริ่มนับรอบแพ็กเกจใหม่ต่อให้อัตโนมัติ อัปเกรดตอนนี้เพื่อปลดล็อกโควตาและรับเครดิตฟรีรายเดือนได้ทันทีโดยไม่เสียวันฟรี",
  },
  {
    q: "เครดิตฟรีที่ได้ทุกเดือน (50 / 150 เครดิต) ต่างจากแพ็กเติมเครดิตยังไง?",
    a: "แพ็ก Pro รับฟรี 50 เครดิตทุกเดือน (สร้างภาพ AI ได้ฟรี 25 ภาพ) และ Business รับฟรี 150 เครดิตทุกเดือน (75 ภาพ) โดยรีเซ็ตใหม่ทุกรอบเดือน · ส่วนเครดิตที่ซื้อเติมเพิ่มจะไม่มีวันหมดอายุ เก็บสะสมไว้ใช้ข้ามเดือนได้เรื่อยๆ โดยระบบจะหักเครดิตแถมรายเดือนให้ก่อนเสมอ",
  },
  {
    q: "ยกเลิกหรือเปลี่ยนแพ็กเกจเองได้ไหม?",
    a: "ได้ทุกเมื่อค่ะ จัดการได้ด้วยตัวเองที่หน้า ตั้งค่า → แพ็กเกจ & เครดิต หลังยกเลิกการต่ออายุอัตโนมัติแล้ว คุณยังใช้งานสิทธิ์เดิมต่อได้จนครบรอบที่ชำระไว้",
  },
  {
    q: "สแกนจ่ายแล้วระบบเปิดสิทธิ์ให้ตอนไหน? มีใบเสร็จไหม?",
    a: "ทันทีที่สแกน PromptPay QR หรือตัดบัตรสำเร็จ ระบบจะอัปเกรดแพ็กเกจและเติมเครดิตให้ภายในไม่กี่วินาที พร้อมบันทึกประวัติการชำระเงินและใบเสร็จออนไลน์ให้ดาวน์โหลดได้ในหน้า ตั้งค่า → แพ็กเกจ & เครดิต",
  },
];

/** The old look of `/pricing`. What it knows and does is `usePricing`, shared with the new look. */
export function PricingClient({ pricing }: { pricing: Pricing }) {
  const {
    planConfig, founding, expiringGrant, paymentResult, minuteQuotaEnabled, preserveTrialOnConvert, monthlyPromptpayShown,
    period, setPeriod, method, setMethod, monthlyMethod, setMonthlyMethod, appliedCoupon, setAppliedCoupon,
    me, userChecked, currentPlan, daysLeft, onTrial, loading, cancelBannerLoading, cancelBanner, annualFallback,
    displayFor, methodFor, actionFor,
    handleUpgrade, handleFoundingAnnual, handleCancelBannerCheckout, handleMonthlyFallbackCheckout,
  } = pricing;
  const [faqOpen, setFaqOpen] = useState<number>(-1);
  const [showCoupon, setShowCoupon] = useState(false);
  const yearly = period === "annual";
  const usageLimit = me?.usageLimit ?? 0;
  const usageCount = me?.usageCount ?? 0;
  const usagePct = me?.minuteQuota
    ? ((me.minutesLimit ?? 0) > 0 ? Math.min(100, Math.round(((me.minutesUsed ?? 0) / (me.minutesLimit ?? 1)) * 100)) : 0)
    : (usageLimit > 0 ? Math.min(100, Math.round((usageCount / usageLimit) * 100)) : 0);

  // No annual total shown — the per-month figure is the hero; total appears at checkout.
  function priceBlock(monthlyPrice: number, planKey: PaidTier) {
    const display = displayFor(planKey);
    if (!yearly) {
      // ADR 0066 — monthly + PromptPay (offered for this tier) replaces the card sub line.
      const sub = methodFor(planKey) === "promptpay"
        ? `จ่ายครั้งเดียว ฿${monthlyPrice.toLocaleString()} · ใช้ได้ 30 วัน · ไม่ตัดเงินอัตโนมัติ`
        : "ต่ออัตโนมัติรายเดือน · ยกเลิกได้";
      return { amount: monthlyPrice.toLocaleString(), sub, was: undefined as string | undefined };
    }
    const monthlyEq = Math.round(display.final / 12);
    const sub = display.isFounding
      ? `🔥 Founding ลด ${display.pct}% · ${method === "promptpay" ? "จ่ายปีละครั้ง" : "บิลรายปี"}`
      : method === "promptpay"
        ? "จ่ายปีละครั้ง · ไม่ตัดอัตโนมัติ"
        : "บิลรายปี · ต่ออัตโนมัติ";
    return { amount: monthlyEq.toLocaleString(), sub, was: monthlyPrice.toLocaleString() };
  }

  return (
    <div className="relative mx-auto max-w-6xl px-4 pb-16 md:px-6">
      {/* payment result — semantic status colors (success/danger), not the house accent */}
      {paymentResult === "success" && (
        <div className="mx-auto mb-6 flex max-w-2xl items-center gap-3 rounded-2xl p-4"
          style={{ background: "rgba(52,211,153,.10)", border: "1px solid rgba(52,211,153,.25)" }}>
          <Check className="h-5 w-5 shrink-0" style={{ color: "#34D399" }} strokeWidth={3} />
          <p className="text-sm font-semibold" style={{ color: "#6EE7B7" }}>ชำระเงินสำเร็จ · อัปเกรดแผนให้เรียบร้อยแล้ว 🎉</p>
        </div>
      )}
      {paymentResult === "cancelled" && (
        cancelBanner ? (
          // ADR 0066 — the abandoned session was card and PromptPay is offered for this
          // exact plan+period: offer a one-click PromptPay retry instead of the plain text.
          <div className="mx-auto mb-6 flex max-w-2xl flex-col gap-3 rounded-2xl p-4 sm:flex-row sm:items-center sm:justify-between"
            style={{ background: "rgba(248,113,113,.10)", border: "1px solid rgba(248,113,113,.25)" }}>
            <div className="flex items-start gap-3">
              <AlertCircle className="mt-0.5 h-5 w-5 shrink-0" style={{ color: "#F87171" }} />
              <div>
                <p className="text-sm font-semibold" style={{ color: "#FCA5A5" }}>บัตรใช้ไม่ได้? จ่ายด้วย PromptPay แทนได้</p>
                <p className="mt-1 text-[13px]" style={{ color: "#FCA5A5" }}>
                  {cancelBanner.period === "monthly"
                    ? `สแกนจ่าย ฿${((cancelBanner.plan === "PRO" ? planConfig?.pro?.price : planConfig?.business?.price) ?? (cancelBanner.plan === "PRO" ? 599 : 990)).toLocaleString()} ใช้ ${cancelBanner.plan} ได้ 30 วัน ไม่ต้องใช้บัตร`
                    : `สแกนจ่ายครั้งเดียว ใช้ ${cancelBanner.plan} ได้ 1 ปี ไม่ต้องใช้บัตร`}
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                onClick={() => handleCancelBannerCheckout(cancelBanner.plan, cancelBanner.period)}
                disabled={cancelBannerLoading}
                className="inline-flex shrink-0 items-center justify-center gap-2 rounded-full px-4 py-2.5 text-sm font-semibold transition disabled:cursor-not-allowed"
                style={{ background: VIOLET_GRAD, color: "#fff" }}
              >
                {cancelBannerLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : "จ่ายด้วย PromptPay"}
              </button>
              {cancelBanner.period === "annual" && annualFallback && (
                <button
                  type="button"
                  data-testid="cancel-return-monthly-fallback"
                  onClick={() => handleMonthlyFallbackCheckout(cancelBanner.plan, annualFallback.monthlyFallbackMethod)}
                  disabled={cancelBannerLoading}
                  className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-full border px-4 py-2.5 text-sm font-semibold transition hover:bg-white/10 disabled:cursor-not-allowed"
                  style={{ borderColor: "rgba(252,165,165,.45)", color: "#FECACA" }}
                >
                  เริ่มรายเดือน ฿{((cancelBanner.plan === "PRO" ? planConfig?.pro?.price : planConfig?.business?.price) ?? (cancelBanner.plan === "PRO" ? 599 : 990)).toLocaleString()}/เดือน แทน
                </button>
              )}
            </div>
          </div>
        ) : (
          <div className="mx-auto mb-6 flex max-w-2xl flex-col gap-3 rounded-2xl p-4 sm:flex-row sm:items-center sm:justify-between"
            style={{ background: "rgba(248,113,113,.10)", border: "1px solid rgba(248,113,113,.25)" }}>
            <div className="flex items-center gap-3">
              <AlertCircle className="h-5 w-5 shrink-0" style={{ color: "#F87171" }} />
              <div>
                <p className="text-sm" style={{ color: "#FCA5A5" }}>ยกเลิกการชำระเงินแล้ว — กลับมาเลือกแพ็กได้ทุกเมื่อ</p>
                {annualFallback && (
                  <p className="mt-1 text-xs" style={{ color: "#FECACA" }}>
                    ติดวงเงินบัตรหรือยังไม่พร้อมจ่ายรายปี? สแกนจ่าย PromptPay หรือเริ่มแบบรายเดือนเบา ๆ ได้ทันที
                  </p>
                )}
              </div>
            </div>
            {annualFallback && (
              <div className="flex flex-wrap items-center gap-2">
                {annualFallback.offerAnnualPromptpay && (
                  <button
                    type="button"
                    onClick={() => handleCancelBannerCheckout(annualFallback.plan, "annual")}
                    disabled={cancelBannerLoading}
                    className="inline-flex shrink-0 items-center justify-center gap-2 rounded-full px-4 py-2 text-xs font-semibold transition disabled:cursor-not-allowed"
                    style={{ background: VIOLET_GRAD, color: "#fff" }}
                  >
                    สแกนจ่าย PromptPay รายปี
                  </button>
                )}
                <button
                  type="button"
                  data-testid="cancel-return-monthly-fallback"
                  onClick={() => handleMonthlyFallbackCheckout(annualFallback.plan, annualFallback.monthlyFallbackMethod)}
                  disabled={cancelBannerLoading}
                  className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-full border px-4 py-2 text-xs font-semibold transition hover:bg-white/10 disabled:cursor-not-allowed"
                  style={{ borderColor: "rgba(252,165,165,.45)", color: "#FECACA" }}
                >
                  สลับเป็นรายเดือน ฿{((annualFallback.plan === "PRO" ? planConfig?.pro?.price : planConfig?.business?.price) ?? (annualFallback.plan === "PRO" ? 599 : 990)).toLocaleString()}
                </button>
              </div>
            )}
          </div>
        )
      )}
      {paymentResult !== "cancelled" && paymentResult !== "success" && annualFallback?.reason === "checkout_recovery" && (
        <div
          data-testid="checkout-recovery-fallback-banner"
          className="mx-auto mb-6 flex max-w-2xl flex-col gap-3 rounded-2xl p-4 sm:flex-row sm:items-center sm:justify-between"
          style={{ background: "rgba(139,92,246,.10)", border: "1px solid rgba(139,92,246,.30)" }}
        >
          <div>
            <p className="text-sm font-semibold" style={{ color: "var(--ui-text-primary)" }}>
              เลือกวิธีชำระเงินที่สะดวกสำหรับแผน {annualFallback.plan}
            </p>
            <p className="mt-0.5 text-xs" style={{ color: "var(--ui-text-secondary)" }}>
              สแกนจ่าย PromptPay รายปีไม่ต้องใช้บัตร หรือเริ่มแบบรายเดือนก่อนได้ในคลิกเดียว
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => handleCancelBannerCheckout(annualFallback.plan, "annual")}
              disabled={cancelBannerLoading}
              className="inline-flex shrink-0 items-center justify-center gap-2 rounded-full px-4 py-2 text-xs font-semibold transition disabled:cursor-not-allowed"
              style={{ background: VIOLET_GRAD, color: "#fff" }}
            >
              สแกนจ่าย PromptPay รายปี
            </button>
            <button
              type="button"
              onClick={() => handleMonthlyFallbackCheckout(annualFallback.plan, annualFallback.monthlyFallbackMethod)}
              disabled={cancelBannerLoading}
              className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-full border px-4 py-2 text-xs font-semibold transition hover:bg-white/10 disabled:cursor-not-allowed"
              style={{ borderColor: "var(--ui-card-border)", color: "var(--ui-text-primary)" }}
            >
              เริ่มรายเดือน ฿{((annualFallback.plan === "PRO" ? planConfig?.pro?.price : planConfig?.business?.price) ?? (annualFallback.plan === "PRO" ? 599 : 990)).toLocaleString()}
            </button>
          </div>
        </div>
      )}

      {/* expiring GRANT coupon banner — final 7 days of unpaid workshop/course grant (HERO-99) */}
      {expiringGrant && (
        <div className="mx-auto max-w-3xl">
          <GrantExpiryBanner grant={expiringGrant} surface="pricing" />
        </div>
      )}

      {/* personalized status band */}
      {userChecked && currentPlan && (
        <div className="ve-card mx-auto mb-4 max-w-3xl overflow-hidden rounded-[18px] p-4 sm:p-5" style={{ borderColor: "hsl(258 90% 66% / .22)" }}>
          {onTrial ? (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="inline-flex items-center gap-2 text-[15px] font-semibold" style={{ ...HEAD, color: "var(--ui-text-primary)" }}>
                  <Clock className="h-4 w-4" style={{ color: "#FBBF24" }} strokeWidth={2.5} aria-hidden />
                  ทดลอง PRO เหลือ <span style={{ color: "#FBBF24" }}>{daysLeft} วัน</span>
                </span>
                <div className="flex flex-wrap items-center gap-2.5">
                  {me?.minuteQuota
                    ? ((me.minutesLimit ?? 0) > 0 && <span className="text-[13px]" style={{ color: "var(--ui-text-secondary)" }}>ใช้ไป {me.minutesUsed}/{me.minutesLimit} นาทีช่วงทดลอง</span>)
                    : (usageLimit > 0 && <span className="text-[13px]" style={{ color: "var(--ui-text-secondary)" }}>ใช้ไป {usageCount}/{usageLimit} คลิปเดือนนี้</span>)}
                  <a
                    href="#plan-pro"
                    className="inline-flex items-center gap-1 rounded-full px-3 py-1 text-[12px] font-semibold md:hidden"
                    style={{ background: VIOLET_TILE_BG, border: `1px solid ${VIOLET_TILE_BORDER}`, color: VIOLET_LIGHT }}
                  >
                    เลือกแพ็ก Pro ↓
                  </a>
                </div>
              </div>
              {(me?.minuteQuota ? (me.minutesLimit ?? 0) > 0 : usageLimit > 0) && (
                <div className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full" style={{ background: "var(--ui-divider)" }}>
                  <div className="h-full rounded-full" style={{ width: `${usagePct}%`, background: VIOLET_GRAD }} />
                </div>
              )}
              <p className="mt-2 text-[13px] leading-relaxed" style={{ color: "var(--ui-text-secondary)" }}>
                หลังหมดทดลองจะกลับเป็น Free — เหลือ <b style={{ color: "var(--ui-text-primary)" }}>{me?.minuteQuota ? "5 นาที/เดือน (ราว 5 คลิป)" : "สูงสุด 2 คลิป/เดือน"}</b> · เก็บวิดีโอ 3 วัน · ไม่มีเครดิตสร้างภาพ AI รายเดือน
                <b style={{ color: VIOLET_LIGHT }}> · อัปเกรด Pro รับ 80 นาที + ฟรี 50 เครดิตทุกเดือน</b>
              </p>
              {preserveTrialOnConvert && (
                <p className="mt-1.5 text-[13px] font-semibold" style={{ color: "#34D399" }}>
                  {PRESERVE_TRIAL_CONVERT_LINE}
                </p>
              )}
            </>
          ) : currentPlan === "FREE" ? (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[15px] font-semibold" style={{ ...HEAD, color: "var(--ui-text-primary)" }}>คุณกำลังใช้แผน Free</span>
                <div className="flex flex-wrap items-center gap-2.5">
                  {me?.minuteQuota
                    ? ((me.minutesLimit ?? 0) > 0 && <span className="text-[13px]" style={{ color: "var(--ui-text-secondary)" }}>ใช้ไป {me.minutesUsed}/{me.minutesLimit} นาทีเดือนนี้</span>)
                    : (usageLimit > 0 && <span className="text-[13px]" style={{ color: "var(--ui-text-secondary)" }}>ใช้ไป {usageCount}/{usageLimit} คลิปเดือนนี้</span>)}
                  <a
                    href="#plan-pro"
                    className="inline-flex items-center gap-1 rounded-full px-3 py-1 text-[12px] font-semibold md:hidden"
                    style={{ background: VIOLET_TILE_BG, border: `1px solid ${VIOLET_TILE_BORDER}`, color: VIOLET_LIGHT }}
                  >
                    ดูแพ็ก Pro ↓
                  </a>
                </div>
              </div>
              {(me?.minuteQuota ? (me.minutesLimit ?? 0) > 0 : usageLimit > 0) && (
                <div className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full" style={{ background: "var(--ui-divider)" }}>
                  <div className="h-full rounded-full" style={{ width: `${usagePct}%`, background: VIOLET_GRAD }} />
                </div>
              )}
              <p className="mt-2.5 text-[13px] leading-relaxed" style={{ color: "var(--ui-text-secondary)" }}>
                อัปเกรด Pro ปลดล็อก <b style={{ color: "var(--ui-text-primary)" }}>{me?.minuteQuota ? "80 นาที/เดือน (ราว 80 คลิป)" : "สูงสุด 100 คลิป/เดือน"} + รับฟรี 50 เครดิตทุกเดือน</b> · ส่งออก 1080p ไม่มีลายน้ำ · ผู้กำกับตัดต่อ AI ครบชุด
              </p>
            </>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <span className="inline-flex items-center gap-2 text-[15px] font-semibold" style={{ ...HEAD, color: "var(--ui-text-primary)" }}>
                <ShieldCheck className="h-4 w-4" style={{ color: VIOLET_LIGHT }} strokeWidth={2.5} aria-hidden />
                คุณอยู่แผน {currentPlan} 🎉{" "}
                {me?.minuteQuota
                  ? ((me.minutesLimit ?? 0) > 0 && <span className="text-[13px] font-normal" style={{ color: "var(--ui-text-secondary)" }}>· ใช้ไป {me.minutesUsed}/{me.minutesLimit} นาที</span>)
                  : (usageLimit > 0 && <span className="text-[13px] font-normal" style={{ color: "var(--ui-text-secondary)" }}>· ใช้ไป {usageCount}/{usageLimit} คลิป</span>)}
              </span>
              <Link href="/settings?tab=billing" className="text-[13px] font-medium transition-colors" style={{ color: VIOLET_LIGHT }}>จัดการแผน &amp; เครดิต →</Link>
            </div>
          )}
        </div>
      )}

      {/* founding — interactive pill so clicking it switches immediately to annual */}
      {founding?.active && !appliedCoupon && (
        <div className="mb-3 flex justify-center px-2">
          {!yearly ? (
            <button
              type="button"
              onClick={() => setPeriod("annual")}
              className="inline-flex items-center gap-2 rounded-full px-4 py-1.5 text-center text-[13px] font-semibold transition hover:brightness-110"
              style={{
                background: "rgba(251,191,36,.10)",
                border: "1px solid rgba(251,191,36,.35)",
                color: "#FBBF24",
              }}
            >
              <span>🔥 ราคาผู้ก่อตั้ง — รายปีลด {founding.percentOff}% · เหลือ {founding.remaining}/{founding.total} ที่นั่ง</span>
              <span className="underline">แตะดูราคารายปี →</span>
            </button>
          ) : (
            <p
              className="inline-flex items-center gap-1.5 rounded-full px-4 py-1.5 text-center text-[13px] font-semibold"
              style={{
                background: "rgba(52,211,153,.10)",
                border: "1px solid rgba(52,211,153,.30)",
                color: "#6EE7B7",
              }}
            >
              🔥 เปิดใช้ราคาผู้ก่อตั้ง — รายปีลด {founding.percentOff}% แล้ว · เหลือ {founding.remaining}/{founding.total} ที่นั่ง
            </p>
          )}
        </div>
      )}

      {/* active coupon pill (shown near controls only when already applied) */}
      {appliedCoupon && (
        <div className="mb-3 flex justify-center">
          <span className="inline-flex items-center gap-2 rounded-full px-3.5 py-1 text-xs font-semibold" style={{ background: "rgba(52,211,153,.12)", border: "1px solid rgba(52,211,153,.3)", color: "#6EE7B7" }}>
            ✓ ใช้โค้ด {appliedCoupon.code}{appliedCoupon.percentOff !== null ? ` ลด ${appliedCoupon.percentOff}%` : ""} แล้ว
            <button className="underline opacity-80 hover:opacity-100" onClick={() => setAppliedCoupon(null)}>ลบ</button>
          </span>
        </div>
      )}

      {/* controls — clean cluster. Touch targets ≥44px tall (#334): min-h-11 + flex-wrap so
          this survives down to a 360px-wide viewport without clipping. */}
      <div className="mb-2 flex justify-center px-2">
        <div className="ve-card flex flex-wrap items-center justify-center gap-1 rounded-full p-1">
          <button
            type="button"
            onClick={() => setPeriod("monthly")}
            className={cn("inline-flex min-h-11 items-center justify-center rounded-full px-5 py-2 text-sm font-semibold transition")}
            style={!yearly ? { background: VIOLET_GRAD, color: "#fff" } : { color: "var(--ui-text-muted)" }}
          >
            รายเดือน
          </button>
          <button
            type="button"
            onClick={() => setPeriod("annual")}
            className={cn("inline-flex min-h-11 items-center justify-center rounded-full px-5 py-2 text-sm font-semibold transition")}
            style={yearly ? { background: VIOLET_GRAD, color: "#fff" } : { color: "var(--ui-text-muted)" }}
          >
            รายปี{" "}
            <span
              className="ml-1.5 rounded-full px-2 py-0.5 text-[11px] font-bold"
              style={
                founding?.active && !appliedCoupon
                  ? { border: "1px solid rgba(251,191,36,.45)", background: "rgba(251,191,36,.15)", color: "#FDE68A" }
                  : { border: `1px solid ${VIOLET_TILE_BORDER}`, background: VIOLET_TILE_BG, color: VIOLET_LIGHT }
              }
            >
              {founding?.active && !appliedCoupon ? `ลด ${founding.percentOff}%` : "2 เดือนฟรี"}
            </span>
          </button>
        </div>
      </div>

      {yearly && (
        <div className="mb-4 flex flex-col items-center px-2">
          <div className="ve-card inline-flex flex-wrap items-center justify-center gap-1 rounded-full p-1 text-[13px]">
            {/* #300: recurring-first order when the flag is on; today's PromptPay-first order otherwise. */}
            {(PRICING_DEFAULT_RECURRING ? (["card", "promptpay"] as const) : (["promptpay", "card"] as const)).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setMethod(m)}
                className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-full px-4 py-2 font-semibold transition"
                style={
                  method === m
                    ? { background: VIOLET_TILE_BG, border: `1px solid ${VIOLET_TILE_BORDER}`, color: "#fff" }
                    : { color: "var(--ui-text-secondary)" }
                }
              >
                {m === "promptpay" ? <QrCode className="h-4 w-4 shrink-0" style={{ color: "#34D399" }} aria-hidden /> : <CreditCard className="h-4 w-4 shrink-0" style={{ color: VIOLET_LIGHT }} aria-hidden />}
                {m === "promptpay" ? "PromptPay · จ่ายครั้งเดียว" : "บัตร · ต่ออัตโนมัติ"}
              </button>
            ))}
          </div>
          <p className="mt-1.5 text-center text-[12px]" style={{ color: "var(--ui-text-muted)" }}>
            {method === "promptpay"
              ? "สแกน QR ผ่านแอปธนาคารไทย · คิดเงินครั้งเดียว ไม่ตัดเงินอัตโนมัติ"
              : "ไม่มีบัตรเครดิต? แตะเลือก PromptPay ด้านบนเพื่อสแกน QR แอปธนาคารได้เลย"}
          </p>
        </div>
      )}

      {/* ADR 0066 — monthly PromptPay 30-day term, only when offered. Card is always first
          and always the default; no flag-based reordering (unlike the annual toggle above). */}
      {!yearly && monthlyPromptpayShown && (
        <div className="mb-4 flex flex-col items-center px-2">
          <div className="ve-card inline-flex flex-wrap items-center justify-center gap-1 rounded-full p-1 text-[13px]">
            {(["card", "promptpay"] as const).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setMonthlyMethod(m)}
                className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-full px-4 py-2 font-semibold transition"
                style={
                  monthlyMethod === m
                    ? { background: VIOLET_TILE_BG, border: `1px solid ${VIOLET_TILE_BORDER}`, color: "#fff" }
                    : { color: "var(--ui-text-secondary)" }
                }
              >
                {m === "promptpay" ? <QrCode className="h-4 w-4 shrink-0" style={{ color: "#34D399" }} aria-hidden /> : <CreditCard className="h-4 w-4 shrink-0" style={{ color: VIOLET_LIGHT }} aria-hidden />}
                {m === "promptpay" ? "PromptPay · 30 วัน" : "บัตร · ต่ออัตโนมัติ"}
              </button>
            ))}
          </div>
          <p className="mt-1.5 text-center text-[12px]" style={{ color: "var(--ui-text-muted)" }}>
            {monthlyMethod === "promptpay"
              ? "สแกน QR ผ่านแอปธนาคารไทย · ใช้ได้ 30 วัน ไม่ตัดเงินอัตโนมัติ"
              : "ไม่มีบัตรเครดิต? แตะเลือก PromptPay · 30 วัน ด้านบนเพื่อสแกน QR ได้ทันที"}
          </p>
        </div>
      )}

      {/* tiers — PRO first on mobile (order-1), classic FREE | PRO | BUSINESS on md+ */}
      <div className="grid items-stretch gap-4 md:grid-cols-3">
        {TIER_META.map(({ key, cfgKey, icon: Icon, highlight, orderClass }) => {
          const data = planConfig?.[cfgKey];
          const price = data?.price ?? (key === "PRO" ? 599 : key === "BUSINESS" ? 990 : 0);
          const features = [
            ...marketingPlanFeatures(cfgKey, minuteQuotaEnabled),
            ...supplementalPlanFeatures(data?.features ?? []),
          ];
          const visibleLimit = key === "PRO" ? 5 : 5;
          const visibleFeatures = features.slice(0, visibleLimit);
          const moreFeatures = features.slice(visibleLimit);
          const name = data?.name ?? key;
          const tagline = data?.tagline ?? "";
          const isPaid = key !== "FREE";
          const pb = key !== "FREE" ? priceBlock(price, key) : null;
          const badge = key === "PRO"
            ? (yearly && founding?.active && !appliedCoupon ? `🔥 ลด ${founding.percentOff}% · แนะนำ` : (data?.badge ?? "แนะนำ"))
            : (key === "BUSINESS" && yearly && founding?.active && !appliedCoupon ? `ลด ${founding.percentOff}%` : (data?.badge ?? null));
          // A trial user holds PRO but hasn't paid — they MUST still be able to subscribe, so the
          // PRO card is NOT treated as "current" for them (otherwise the button is disabled and
          // there is no way to convert a trial into a paid plan in-product).
          const isTrialPlan = onTrial && key === "PRO";
          const action = actionFor(key);
          const isCurrentTier = !!currentPlan && currentPlan === key && !isTrialPlan;
          const isLoading = loading === key;

          const ctaElement = action === "loading" ? (
            // Pre-load placeholder — avoids a CTA flash that could mis-route a click before we
            // know who the user is (the FREE card used to flash "ใช้แผน Free" → /dashboard).
            <div className="ve-card inline-flex w-full items-center justify-center rounded-full px-4 py-3 text-sm font-semibold" style={{ color: "var(--ui-text-muted)" }}>
              <Loader2 className="h-4 w-4 animate-spin" />
            </div>
          ) : isPaid ? (
            action === "founding" ? (
              <button
                onClick={() => handleFoundingAnnual(key as "PRO" | "BUSINESS")}
                disabled={isLoading}
                className={cn("inline-flex w-full items-center justify-center gap-2 rounded-full px-4 py-3 text-sm font-semibold transition disabled:cursor-not-allowed", !highlight && "ve-card ve-card-hover")}
                style={highlight ? { background: VIOLET_GRAD, color: "#fff", boxShadow: GLOW } : { color: "var(--ui-text-primary)" }}
              >
                {isLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : <>เปลี่ยนเป็น Founding รายปี <ArrowRight className="h-4 w-4" strokeWidth={2.5} /></>}
              </button>
            ) : action === "overlap" ? (
              <div className="ve-card inline-flex w-full items-center justify-center rounded-full px-4 py-3 text-center text-sm font-semibold" style={{ color: "var(--ui-text-muted)" }}>
                PromptPay รายปีเริ่มได้หลังสมาชิกรายเดือนสิ้นสุด
              </div>
            ) : action === "wait" ? (
              <div className="ve-card inline-flex w-full items-center justify-center rounded-full px-4 py-3 text-center text-sm font-semibold" style={{ color: "var(--ui-text-muted)" }}>
                เริ่มบัตรได้หลังแพ็กเกจเดิมสิ้นสุด เพื่อรักษาวันคงเหลือ
              </div>
            ) : action === "current" ? (
              <div className="ve-card inline-flex w-full items-center justify-center gap-2 rounded-full px-4 py-3 text-sm font-semibold" style={{ color: "var(--ui-text-secondary)" }}><ShieldCheck className="h-4 w-4" strokeWidth={2.5} /> แผนปัจจุบัน</div>
            ) : action === "manage" ? (
              <Link href="/settings?tab=billing" className="ve-card ve-card-hover inline-flex w-full items-center justify-center gap-2 rounded-full px-4 py-3 text-sm font-semibold transition-colors" style={{ color: "var(--ui-text-primary)" }}>
                จัดการแผนผ่านบิล <ArrowRight className="h-4 w-4" strokeWidth={2.5} />
              </Link>
            ) : action === "included" ? (
              <div className="ve-card inline-flex w-full items-center justify-center rounded-full px-4 py-3 text-sm font-semibold" style={{ color: "var(--ui-text-muted)" }}>รวมอยู่ในแผนของคุณ</div>
            ) : (
              <button
                onClick={() => handleUpgrade(key as "PRO" | "BUSINESS")}
                disabled={isLoading}
                className={cn("inline-flex w-full items-center justify-center gap-2 rounded-full px-4 py-3 text-sm font-semibold transition disabled:cursor-not-allowed",
                  !highlight && "ve-card ve-card-hover")}
                style={highlight ? { background: VIOLET_GRAD, color: "#fff", boxShadow: GLOW } : { color: "var(--ui-text-primary)" }}
              >
                {isLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : (<>{action === "buy_trial" ? `สมัคร ${name} เลย` : action === "buy_renew" ? `ซื้อ / ต่ออายุ ${name}` : action === "buy_signed_out" ? `สมัครเพื่อใช้ ${name}` : `อัปเกรดเป็น ${name}`} <ArrowRight className="h-4 w-4" strokeWidth={2.5} /></>)}
              </button>
            )
          ) : action === "current" ? (
            <div className="inline-flex w-full items-center justify-center gap-2 rounded-full px-4 py-3 text-sm font-semibold" style={{ border: "1px solid hsl(258 90% 66% / .2)", background: VIOLET_TILE_BG, color: VIOLET_LIGHT }}><ShieldCheck className="h-4 w-4" strokeWidth={2.5} /> แผนปัจจุบัน</div>
          ) : action === "start" ? (
            <Link href="/register" className="ve-card ve-card-hover inline-flex w-full items-center justify-center rounded-full px-4 py-3 text-sm font-semibold transition-colors" style={{ color: "var(--ui-text-primary)" }}>
              ทดลอง PRO ฟรี 7 วัน
            </Link>
          ) : action === "cancel" ? (
            // FREE card for an active subscriber — the real "downgrade" is cancel-in-portal.
            <Link href="/settings?tab=billing" className="ve-card ve-card-hover inline-flex w-full items-center justify-center rounded-full px-4 py-3 text-sm font-semibold transition-colors" style={{ color: "var(--ui-text-primary)" }}>
              จัดการ / ยกเลิกแผน
            </Link>
          ) : (
            // Logged-in trial / one-time / manual paid user: Free is their fallback, no action.
            <div className="ve-card inline-flex w-full items-center justify-center rounded-full px-4 py-3 text-sm font-semibold" style={{ color: "var(--ui-text-muted)" }}>รวมอยู่ในแผนของคุณ</div>
          );

          const renderFeatureRow = (f: string, idx: number) => {
            const isCreditHighlight = isPaid && idx === 0 && f.startsWith("รับฟรี");
            return (
              <li
                key={f}
                className={cn("flex items-start gap-2", isCreditHighlight && "rounded-xl p-2 -mx-2")}
                style={
                  isCreditHighlight
                    ? { background: "rgba(139,92,246,.12)", border: "1px solid rgba(139,92,246,.28)", color: "var(--ui-text-primary)" }
                    : { color: "var(--ui-text-secondary)" }
                }
              >
                {isCreditHighlight ? (
                  <Sparkles className="mt-0.5 h-4 w-4 shrink-0" style={{ color: "#FBBF24" }} strokeWidth={2.5} aria-hidden />
                ) : (
                  <Check className="mt-0.5 h-4 w-4 shrink-0" style={{ color: VIOLET_LIGHT }} strokeWidth={3} aria-hidden />
                )}
                <span className={cn("leading-5", isCreditHighlight && "font-semibold")}>{f}</span>
              </li>
            );
          };

          const card = (
            <div className={cn("ve-card relative flex h-full flex-col rounded-[18px] p-5 sm:p-6")}
              style={{
                ...(highlight ? { borderColor: "hsl(258 90% 66% / .45)", boxShadow: "0 0 50px -18px rgba(139,92,246,.55)" } : {}),
                ...(isCurrentTier ? { boxShadow: "0 0 0 1px hsl(258 90% 66% / .5)" } : {}),
              }}>
              {badge && (
                <span className="absolute -top-3 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-full px-3.5 py-1 text-[12px] font-bold text-white" style={{ ...HEAD, background: VIOLET_GRAD }}>{badge}</span>
              )}
              <div className="mb-3 flex items-center justify-between">
                <div className="flex items-center gap-2.5">
                  <div className="flex h-10 w-10 items-center justify-center rounded-[12px]" style={{ border: `1px solid ${VIOLET_TILE_BORDER}`, background: VIOLET_TILE_BG }}>
                    <Icon className="h-5 w-5" style={{ color: VIOLET }} strokeWidth={2.3} aria-hidden />
                  </div>
                  <h3 className="text-xl font-bold" style={{ ...HEAD, color: "var(--ui-text-primary)" }}>{name}</h3>
                </div>
                {isCurrentTier && <span className="rounded-full px-2.5 py-1 text-[11px] font-bold uppercase tracking-wider" style={{ border: "1px solid hsl(258 90% 66% / .25)", background: VIOLET_TILE_BG, color: VIOLET_LIGHT }}>แผนปัจจุบัน</span>}
                {isTrialPlan && <span className="rounded-full px-2.5 py-1 text-[11px] font-bold uppercase tracking-wider" style={{ border: "1px solid rgba(251,191,36,.25)", background: "rgba(251,191,36,.10)", color: "#FBBF24" }}>ทดลองอยู่ · {daysLeft} วัน</span>}
              </div>

              <p className="min-h-[20px] text-[13px] leading-5" style={{ color: "var(--ui-text-secondary)" }}>{tagline}</p>

              <div className="mt-3 border-t pt-3.5" style={{ borderColor: "var(--ui-divider)" }}>
                {key === "FREE" ? (
                  <>
                    <div className="flex items-end gap-1.5">
                      <span className="text-[38px] font-bold leading-none" style={{ ...HEAD, color: "var(--ui-text-primary)" }}>฿0</span>
                      <span className="pb-1 text-[13px]" style={{ color: "var(--ui-text-secondary)" }}>หลังทดลอง</span>
                    </div>
                    <p className="mt-1.5 text-[12px]" style={{ color: "var(--ui-text-muted)" }}>สำหรับทดลองระบบเบื้องต้น</p>
                  </>
                ) : (
                  <>
                    <div className="flex items-end gap-1">
                      <span className="text-[38px] font-bold leading-none" style={{ ...HEAD, color: "var(--ui-text-primary)" }}>฿{pb!.amount}</span>
                      <span className="pb-1 text-[14px]" style={{ color: "var(--ui-text-secondary)" }}>/เดือน</span>
                      {pb!.was && <span className="ml-1.5 pb-1 text-[14px] line-through" style={{ color: "var(--ui-text-muted)" }}>฿{pb!.was}</span>}
                    </div>
                    <p className="mt-1.5 text-[12px] font-medium" style={{ color: VIOLET_LIGHT }}>{pb!.sub}</p>
                  </>
                )}
              </div>

              {/* Primary CTA placed immediately below price so buyers never scroll 2 screens to click */}
              <div className="mt-4">
                {ctaElement}
              </div>

              <div className="mt-4 border-t pt-4 flex-1 flex flex-col" style={{ borderColor: "var(--ui-divider)" }}>
                <ul className="space-y-2.5 text-[13.5px]">
                  {visibleFeatures.map((f, idx) => renderFeatureRow(f, idx))}
                </ul>

                {moreFeatures.length > 0 && (
                  <details className="group mt-3">
                    <summary
                      className="flex min-h-10 cursor-pointer list-none items-center justify-between rounded-xl px-3 py-2 text-[12.5px] font-semibold transition hover:bg-white/[0.04] [&::-webkit-details-marker]:hidden"
                      style={{ border: "1px solid var(--ui-divider)", color: VIOLET_LIGHT }}
                    >
                      <span>ดูสิทธิ์ทั้งหมดอีก {moreFeatures.length} ข้อ</span>
                      <ChevronDown className="h-4 w-4 shrink-0 transition-transform duration-200 group-open:rotate-180" aria-hidden />
                    </summary>
                    <ul className="mt-3 space-y-2.5 text-[13.5px]">
                      {moreFeatures.map((f, idx) => renderFeatureRow(f, visibleLimit + idx))}
                    </ul>
                  </details>
                )}
              </div>
            </div>
          );

          return <div key={key} id={`plan-${key.toLowerCase()}`} className={cn("relative scroll-mt-6", orderClass)}>{card}</div>;
        })}
      </div>

      {/* subtle coupon redemption + trust strip below cards (prevents promo-code FOMO above the fold) */}
      <div className="mt-6 flex flex-col items-center gap-3">
        {!appliedCoupon && (
          showCoupon ? (
            <div className="w-full max-w-md">
              <CouponBox variant="inline" onDiscountApplied={(c) => setAppliedCoupon({ code: c.code, percentOff: c.percentOff })} />
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setShowCoupon(true)}
              className="inline-flex items-center gap-1.5 text-[13px] font-medium underline-offset-4 hover:underline"
              style={{ color: "var(--ui-text-secondary)" }}
            >
              <Tag className="h-3.5 w-3.5" style={{ color: VIOLET_LIGHT }} strokeWidth={2.2} aria-hidden />
              มีโค้ดส่วนลด? แตะกรอกที่นี่
            </button>
          )
        )}

        <div className="flex flex-wrap justify-center gap-2">
          {["💳 บัตรเครดิต/เดบิต", "📱 สแกน PromptPay QR", "🔁 PromptPay ไม่ตัดเงินอัตโนมัติ", "🎁 ทดลอง PRO ฟรี 7 วัน"].map((c) => (
            <span key={c} className="rounded-full px-3.5 py-1.5 text-[12.5px]" style={{ border: `1px solid ${VIOLET_TILE_BORDER}`, background: VIOLET_TILE_BG, color: VIOLET_LIGHT }}>{c}</span>
          ))}
        </div>
      </div>

      {/* credit packs — flag-gated, compact, with North Star PRO upgrade guardrail for FREE users */}
      {process.env.NEXT_PUBLIC_CREDITS_LIVE === "1" && (
        <div className="mx-auto mt-10 max-w-2xl">
          <p className="mb-1.5 text-center text-[12px] font-semibold uppercase tracking-[.12em]" style={{ ...HEAD, color: VIOLET_LIGHT }}>แพ็กเติม Hero Credits เพิ่มเติม (สแกน PromptPay QR / บัตร)</p>
          <p className="mb-4 text-center text-[12.5px]" style={{ color: "var(--ui-text-secondary)" }}>
            สำหรับเติมเพิ่มเมื่อโควตาหรือเครดิตรายเดือนไม่พอ · เครดิตที่ซื้อเพิ่มไม่มีวันหมดอายุ
          </p>

          {currentPlan === "FREE" && !onTrial && (
            <div
              className="mb-4 flex flex-col gap-2.5 rounded-2xl p-4 sm:flex-row sm:items-center sm:justify-between"
              style={{ background: "rgba(139,92,246,.10)", border: `1px solid ${VIOLET_TILE_BORDER}` }}
            >
              <p className="text-[12.5px] leading-relaxed" style={{ color: "var(--ui-text-primary)" }}>
                💡 <b>ใช้แผน Free อยู่ใช่ไหม?</b> อัปเกรดเป็น <b>Pro</b> คุ้มกว่าซื้อเครดิตแยก — ได้ปลดล็อกฟีเจอร์ครบ ไม่มีลายน้ำ + <b>รับฟรี 50 เครดิตทุกเดือน</b>
              </p>
              <a
                href="#plan-pro"
                className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-full px-4 py-2 text-xs font-semibold text-white"
                style={{ background: VIOLET_GRAD }}
              >
                ดูแพ็ก Pro ด้านบน ↑
              </a>
            </div>
          )}

          <div className="grid gap-3 sm:grid-cols-3">
            {CREDIT_PACK_LIST.map((pack) => {
              const bonusPct = pack.bonusPct > 0 ? pack.bonusPct : undefined;
              return (
                <div key={pack.id} className="ve-card relative rounded-[14px] p-4 text-left"
                  style={pack.id === "popular" ? { borderColor: "hsl(258 90% 66% / .4)", background: "rgba(139,92,246,.06)" } : undefined}>
                  {pack.id === "popular" && (
                    <span className="absolute -top-2.5 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-full px-3 py-0.5 text-[10px] font-bold text-white" style={{ background: VIOLET_GRAD }}>ยอดนิยม · แถม +50 cr</span>
                  )}
                  <p className="text-[14px] font-bold" style={{ ...HEAD, color: "var(--ui-text-primary)" }}>{pack.label}</p>
                  <p className="mt-0.5 text-[20px] font-bold" style={{ ...HEAD, color: "var(--ui-text-primary)" }}>฿{pack.baht.toLocaleString()}</p>
                  <p className="mt-0.5 text-[12px]" style={{ color: "var(--ui-text-secondary)" }}>
                    {pack.credits.toLocaleString()} เครดิต
                    {bonusPct ? <span className="ml-1 font-semibold" style={{ color: VIOLET_LIGHT }}>+{bonusPct}%</span> : null}
                  </p>
                  <p className="mt-1 text-[11px]" style={{ color: "var(--ui-text-muted)" }}>
                    ได้รูป AI {pack.aiImages.toLocaleString()} รูป (~{pack.estimatedClipsLabel})
                  </p>
                  <Link href="/settings?tab=billing#credits" className="mt-3 block rounded-full py-1.5 text-center text-[12px] font-semibold transition hover:bg-white/5"
                    style={{ border: `1px solid ${VIOLET_TILE_BORDER}`, color: VIOLET_LIGHT }}>
                    เติมเครดิต →
                  </Link>
                </div>
              );
            })}
          </div>
          <p className="mt-3 text-center text-[11px] leading-relaxed" style={{ color: "var(--ui-text-muted)" }}>
            ใช้สร้างรูป AI ประกอบคลิป (2 เครดิต/รูป สำหรับ PRO/BUSINESS) หรือเติมนาทีส่วนเกิน (2 เครดิต/นาที) · เครดิตที่ซื้อไม่หมดอายุ<br />
            เครดิตไม่ปลดล็อก Hero AI Image, พิธีกร AI หรือเสียงพากย์พรีเมียม; สิทธิ์ฟีเจอร์เป็นไปตามแพ็กเกจของคุณ
          </p>
        </div>
      )}

      {/* mini FAQ */}
      <div className="mx-auto mt-12 max-w-2xl">
        <h2 className="mb-5 text-center text-2xl font-bold" style={{ ...HEAD, color: "var(--ui-text-primary)" }}>คำถามที่พบบ่อยก่อนสมัคร</h2>
        <div className="space-y-3">
          {FAQS.map((item, i) => {
            const open = faqOpen === i;
            return (
              <button key={item.q} type="button" onClick={() => setFaqOpen(open ? -1 : i)} className="ve-card ve-card-hover w-full rounded-[16px] p-4 text-left transition-colors">
                <div className="flex items-center justify-between gap-3">
                  <p className="text-sm font-semibold" style={{ ...HEAD, color: "var(--ui-text-primary)" }}>{item.q}</p>
                  <ChevronDown className={cn("h-4 w-4 shrink-0 transition-transform", open && "rotate-180")} style={{ color: VIOLET_LIGHT }} strokeWidth={2.5} />
                </div>
                {open && <p className="mt-2 text-[13px] leading-6" style={{ color: "var(--ui-text-secondary)" }}>{item.a}</p>}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
