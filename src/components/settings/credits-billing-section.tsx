"use client";

import { templateStoreEnabled } from "@/lib/ai-template-contract";
import { useState, useEffect, useCallback } from "react";
import {
  Coins,
  Loader2,
  Zap,
  Star,
  Rocket,
  QrCode,
  CreditCard,
  CheckCircle2,
  Clock,
  Sparkles,
  ArrowRight,
  ArrowLeft,
  ChevronDown,
  ShieldCheck,
  AlertTriangle,
  Infinity as InfinityIcon,
} from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import type { StudioLook } from "@/lib/studio-look";
import { currentStudioLook } from "@/lib/use-studio-look";
import {
  CREDIT_PACK_LIST,
  isCreditPackId,
  returnWorkspaceLabel,
  type CreditCheckoutMethod,
  type CreditHubMcpAccessState,
  type CreditPackId,
} from "@/lib/credit-packs";

interface CreditLedgerItem {
  id: string;
  delta: number;
  kind: string;
  label: string;
  balanceAfter: number;
  createdAt: string;
}

interface CreditBalance {
  granted: number;
  promotional: number;
  purchased: number;
  total: number;
  reserved?: number;
  grantedResetAt?: string | null;
  recentLedger?: CreditLedgerItem[];
  live: boolean;
  plan: "FREE" | "PRO" | "BUSINESS";
  effectivePlan?: "FREE" | "PRO" | "BUSINESS";
  canUsePaidFeatures?: boolean;
  onConversionTrial?: boolean;
  postTrialFree?: boolean;
  mcpAccessState?: CreditHubMcpAccessState;
}

interface CreditConfirmationResponse {
  confirmed?: boolean;
  status?: "PROCESSING" | "PENDING" | "PAID" | "FAILED" | "REFUNDED" | "VOIDED";
  creditsGranted?: number | null;
}

interface CreditsBillingSectionProps {
  returnTo?: string | null;
  onPurchaseConfirmed?: () => void;
}

const PACK_ICONS: Record<CreditPackId, React.ElementType> = {
  starter: Zap,
  popular: Star,
  pro: Rocket,
};

const VIOLET_GRAD = "linear-gradient(180deg,#8B66F8,#6C4CF4)";

/** The wallet, the way back from Stripe and the purchase of a pack. Both looks use it. */
export function useCreditHub({ look, returnTo = null, onPurchaseConfirmed }: CreditsBillingSectionProps & { look: StudioLook }) {
  const [balance, setBalance] = useState<CreditBalance | null>(null);
  const [balanceLoading, setBalanceLoading] = useState(true);
  const [buying, setBuying] = useState<string | null>(null);
  const [method, setMethod] = useState<CreditCheckoutMethod>("promptpay");

  // Post-checkout confirmation state for ?credits=success&session_id=cs_...
  const [checkoutBanner, setCheckoutBanner] = useState<
    null | "confirming" | "confirmed" | "delayed" | "cancelled"
  >(null);
  const [creditSessionId, setCreditSessionId] = useState("");
  const [confirmedCredits, setConfirmedCredits] = useState<number | null>(null);
  const [cancelledPack, setCancelledPack] = useState<CreditPackId | null>(null);
  const [pollTrigger, setPollTrigger] = useState(0);

  const fetchBalance = useCallback(async () => {
    try {
      const res = await fetch("/api/credits/balance?detail=1", { cache: "no-store" });
      if (res.ok) {
        const data: CreditBalance = await res.json();
        setBalance(data);
      }
    } catch {
      // fail-soft — hide section gracefully on initial failure
    } finally {
      setBalanceLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchBalance();
  }, [fetchBalance]);

  // Handle ?credits=success|cancelled URL params with verified Stripe settlement polling
  useEffect(() => {
    // The page HTML is the old look's: for a person on the new one it must not take the purchase out of the address.
    if (currentStudioLook() !== look) return;
    const params = new URLSearchParams(window.location.search);
    const creditsParam = params.get("credits");
    if (!creditsParam) return;

    const sessionId = params.get("session_id")?.trim() ?? "";
    const packParam = params.get("pack");

    // Clean checkout query params while preserving tab & returnTo
    const cleanParams = new URLSearchParams(window.location.search);
    cleanParams.delete("credits");
    cleanParams.delete("session_id");
    cleanParams.delete("pack");
    const nextSearch = cleanParams.toString();
    window.history.replaceState(
      {},
      "",
      window.location.pathname + (nextSearch ? `?${nextSearch}` : "") + window.location.hash,
    );

    if (creditsParam === "success") {
      if (sessionId.startsWith("cs_")) {
        setCreditSessionId(sessionId);
        setCheckoutBanner("confirming");
      } else {
        setCheckoutBanner("confirmed");
        toast.success("ซื้อเครดิตสำเร็จ! เครดิตเพิ่มเข้าบัญชีแล้ว");
        void fetchBalance();
        onPurchaseConfirmed?.();
      }
    } else if (creditsParam === "cancelled") {
      setCancelledPack(isCreditPackId(packParam) ? packParam : null);
      setCheckoutBanner("cancelled");
      toast.info("ยกเลิกรายการเติมเครดิตแล้ว — เลือกแพ็กใหม่ได้ทุกเมื่อ");
    }
  }, [look, fetchBalance, onPurchaseConfirmed]);

  useEffect(() => {
    if (checkoutBanner !== "confirming" || !creditSessionId) return;
    let cancelled = false;

    async function pollCreditConfirmation() {
      try {
        for (let attempt = 0; attempt < 12 && !cancelled; attempt++) {
          const res = await fetch(
            `/api/credits/confirmation?session_id=${encodeURIComponent(creditSessionId)}`,
            { cache: "no-store" },
          );
          if (res.ok) {
            const data = (await res.json()) as CreditConfirmationResponse;
            if (data.confirmed && data.status === "PAID") {
              if (cancelled) return;
              setConfirmedCredits(data.creditsGranted ?? null);
              setCheckoutBanner("confirmed");
              toast.success(
                data.creditsGranted
                  ? `เติมเครดิตสำเร็จ! +${data.creditsGranted.toLocaleString()} เครดิตเข้ากระเป๋าแล้ว`
                  : "เติมเครดิตสำเร็จ! เครดิตเพิ่มเข้าบัญชีแล้ว",
              );
              await fetchBalance();
              onPurchaseConfirmed?.();
              return;
            }
            if (data.status === "FAILED" || data.status === "REFUNDED" || data.status === "VOIDED") {
              if (!cancelled) setCheckoutBanner("cancelled");
              return;
            }
          }
          await new Promise((r) => window.setTimeout(r, 1250));
        }
        if (!cancelled) {
          setCheckoutBanner("delayed");
          await fetchBalance();
        }
      } catch {
        if (!cancelled) setCheckoutBanner("delayed");
      }
    }

    void pollCreditConfirmation();
    return () => {
      cancelled = true;
    };
  }, [checkoutBanner, creditSessionId, pollTrigger, fetchBalance, onPurchaseConfirmed]);

  async function buyPack(packId: CreditPackId) {
    setBuying(packId);
    try {
      const res = await fetch("/api/payments/credits", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          pack: packId,
          method,
          ...(returnTo ? { returnTo } : {}),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.userAction ?? data.error ?? "ไม่สามารถดำเนินการได้ กรุณาลองใหม่");
        return;
      }
      if (data.url) {
        window.location.href = data.url;
      }
    } catch {
      toast.error("เกิดข้อผิดพลาดในการเชื่อมต่อ กรุณาลองใหม่");
    } finally {
      setBuying(null);
    }
  }

  return {
    balance, balanceLoading, fetchBalance, buying, method, setMethod, checkoutBanner, setCheckoutBanner,
    confirmedCredits, cancelledPack, creditSessionId, setPollTrigger, buyPack,
  };
}

export function CreditsBillingSection({
  returnTo = null,
  onPurchaseConfirmed,
}: CreditsBillingSectionProps) {
  const {
    balance, balanceLoading, buying, method, setMethod, checkoutBanner, setCheckoutBanner,
    confirmedCredits, cancelledPack, setPollTrigger, buyPack,
  } = useCreditHub({ look: "classic", returnTo, onPurchaseConfirmed });
  const [ledgerOpen, setLedgerOpen] = useState(false);

  if (balanceLoading) return null;
  if (!balance || !balance.live) return null;

  const effectivePlan = balance.effectivePlan ?? balance.plan;
  const isFree = effectivePlan === "FREE" && !balance.canUsePaidFeatures;
  const isPostTrialFree = isFree && Boolean(balance.postTrialFree);
  const isMcpLockedFree =
    isFree && (isPostTrialFree || balance.mcpAccessState === "locked_free");
  const remainingImages = Math.floor(balance.total / 2);
  const remainingClips = Math.max(0, Math.floor(balance.total / 12));
  const remainingMinutes = Math.floor(balance.total / 2);
  const reservedCredits = balance.reserved ?? 0;
  const resetDateLabel = balance.grantedResetAt
    ? new Date(new Date(balance.grantedResetAt).getTime() + 30 * 24 * 60 * 60 * 1000).toLocaleDateString("th-TH", {
        day: "numeric",
        month: "short",
      })
    : null;
  const ledgerItems = balance.recentLedger ?? [];

  return (
    <div id="credits" className="scroll-mt-6 space-y-5">
      {/* Section Header */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <div
            className="flex h-8 w-8 items-center justify-center rounded-lg"
            style={{
              background: "hsl(var(--accent-primary) / 0.14)",
              border: "1px solid hsl(var(--accent-primary) / 0.28)",
            }}
          >
            <Coins
              className="h-4 w-4"
              style={{ color: "hsl(var(--accent-primary))" }}
              strokeWidth={2.25}
            />
          </div>
          <div>
            <p className="text-sm font-bold tracking-tight" style={{ color: "var(--ui-text-primary)" }}>
              {isFree ? (templateStoreEnabled ? "เครดิตสำหรับเทมเพลตและนาทีเรนเดอร์" : "เครดิตเติมนาทีเรนเดอร์") : "กระเป๋า Hero Credits & เติมเครดิตด่วน"}
            </p>
            <p className="text-xs" style={{ color: "var(--ui-text-muted)" }}>
              {templateStoreEnabled && "ปลดล็อก AI Templates หรือ"}
              {isFree
                ? "เรนเดอร์เกินโควต้าในอัตรา 2 เครดิต = 1 นาที · เครดิตที่ซื้อไม่หมดอายุ"
                : "สร้างรูป AI ประกอบคลิป (2 เครดิต/รูป) หรือเรนเดอร์เกินโควต้านาที · เครดิตที่ซื้อไม่หมดอายุ"}
            </p>
          </div>
        </div>

        {returnTo && (
          <a
            href={returnTo}
            className="inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold transition-colors hover:bg-white/10"
            style={{
              border: "1px solid hsl(var(--accent-primary) / 0.35)",
              background: "hsl(var(--accent-primary) / 0.10)",
              color: "#B9A6FF",
            }}
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            {returnWorkspaceLabel(returnTo)}
          </a>
        )}
      </div>

      {returnTo?.startsWith("/templates/") && (
        <p className="text-sm text-foreground">เติมแล้วให้กลับไปตรวจราคาและกดยืนยันอีกครั้ง ระบบจะไม่ปลดล็อกหรือหักเครดิตอัตโนมัติ</p>
      )}
      {/* Post-Checkout Verification Banner */}
      {checkoutBanner === "confirming" && (
        <div
          className="flex items-center gap-3 rounded-xl p-4"
          style={{
            background: "hsl(258 80% 60% / 0.10)",
            border: "1px solid hsl(258 80% 65% / 0.30)",
          }}
        >
          <Loader2 className="h-5 w-5 shrink-0 animate-spin text-violet-300" />
          <div className="flex-1 text-xs">
            <p className="font-bold text-white">กำลังยืนยันยอดชำระกับ Stripe...</p>
            <p className="mt-0.5 text-violet-200/75">
              กรุณารอสักครู่ ระบบกำลังอัปเดตเครดิตเข้ากระเป๋าอัตโนมัติ
            </p>
          </div>
        </div>
      )}

      {checkoutBanner === "confirmed" && (
        <div
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl p-4"
          style={{
            background: "linear-gradient(135deg, hsl(142 65% 40% / 0.16), hsl(160 70% 35% / 0.08))",
            border: "1px solid hsl(142 60% 45% / 0.35)",
          }}
        >
          <div className="flex items-center gap-3">
            <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-400" />
            <div>
              <p className="text-sm font-bold text-emerald-200">
                เติมเครดิตสำเร็จ!{" "}
                {confirmedCredits ? `+${confirmedCredits.toLocaleString()} เครดิตเข้ากระเป๋าแล้ว` : "เครดิตพร้อมใช้งานทันที"}
              </p>
              <p className="text-xs text-emerald-200/75">
                ยอดพร้อมใช้ปัจจุบัน: {balance.total.toLocaleString()} เครดิต (เครดิตที่ซื้อไม่มีวันหมดอายุ)
              </p>
              {isFree && (
                <p className="mt-1 text-[11px] text-emerald-100/80">
                  บัญชีปัจจุบันยังเป็นแผน FREE — หากต้องการเชื่อมต่อ Claude/Codex MCP หรือใช้ฟีเจอร์แผน PRO สามารถ{" "}
                  <a
                    href="/pricing?source=settings_credits_free_guard"
                    className="font-bold underline hover:text-white"
                  >
                    อัปเกรดเป็น PRO
                  </a>{" "}
                  ได้ทันที (เครดิตที่ซื้อไว้จะตามไปใช้ต่อได้ครบ)
                </p>
              )}
            </div>
          </div>
          {returnTo && (
            <a
              href={returnTo}
              className="inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-bold text-white transition-all hover:brightness-110"
              style={{ background: "linear-gradient(135deg, hsl(142 60% 38%), hsl(160 65% 32%))" }}
            >
              {returnWorkspaceLabel(returnTo)}
              <ArrowRight className="h-3.5 w-3.5" />
            </a>
          )}
        </div>
      )}

      {checkoutBanner === "delayed" && (
        <div
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl p-4"
          style={{
            background: "hsl(38 92% 50% / 0.10)",
            border: "1px solid hsl(38 92% 55% / 0.30)",
          }}
        >
          <div className="flex items-center gap-3">
            <Clock className="h-5 w-5 shrink-0 text-amber-300" />
            <div className="text-xs">
              <p className="font-bold text-amber-100">กำลังรอสัญญาณยืนยันจากธนาคาร / Stripe</p>
              <p className="mt-0.5 text-amber-200/75">
                หากสแกน PromptPay แล้ว ระบบจะเติมเครดิตให้อัตโนมัติภายในไม่กี่วินาที
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              setPollTrigger((n) => n + 1);
              setCheckoutBanner("confirming");
            }}
            className="rounded-lg px-3 py-1.5 text-xs font-bold text-white transition-all hover:brightness-110"
            style={{ background: VIOLET_GRAD }}
          >
            ตรวจสอบอีกครั้ง
          </button>
        </div>
      )}

      {/* Wallet Overview Card */}
      <div
        className="rounded-2xl p-5"
        style={{
          background:
            "linear-gradient(135deg, hsl(var(--accent-primary) / 0.10), hsl(var(--accent-secondary) / 0.04))",
          border: "1px solid hsl(var(--accent-primary) / 0.22)",
          boxShadow: "0 10px 30px hsl(var(--accent-primary) / 0.08)",
        }}
      >
        <div className="flex flex-wrap items-end justify-between gap-4 pb-4 border-b border-white/8">
          <div>
            <span
              className="text-[11px] font-semibold uppercase tracking-wider"
              style={{ color: "#B9A6FF" }}
            >
              เครดิตพร้อมใช้งานทั้งหมด
            </span>
            <div className="mt-1 flex items-baseline gap-2">
              <span
                className="text-4xl font-black tracking-tight"
                style={{ color: "var(--ui-text-primary)" }}
              >
                {balance.total.toLocaleString()}
              </span>
              <span className="text-sm font-semibold" style={{ color: "var(--ui-text-muted)" }}>
                เครดิต
              </span>
            </div>
          </div>

          <div
            className="rounded-xl px-3.5 py-2 text-xs"
            style={{
              background: "hsl(0 0% 100% / 0.04)",
              border: "1px solid hsl(0 0% 100% / 0.08)",
              color: "var(--ui-text-secondary)",
            }}
          >
            {isFree ? (
              <span>
                ใช้เรนเดอร์ส่วนเกินได้อีกประมาณ{" "}
                <strong style={{ color: "var(--ui-text-primary)" }}>
                  {remainingMinutes.toLocaleString()} นาที
                </strong>
              </span>
            ) : (
              <span>
                สร้างรูป AI ได้อีก{" "}
                <strong style={{ color: "var(--ui-text-primary)" }}>
                  ~{remainingImages.toLocaleString()} รูป
                </strong>{" "}
                <span style={{ color: "var(--ui-text-muted)" }}>
                  (ประมาณ {remainingClips.toLocaleString()} คลิป)
                </span>
              </span>
            )}
          </div>
        </div>

        {/* 3 Bucket Breakdown */}
        <div className="mt-4 grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div
            className="rounded-xl px-3.5 py-2.5"
            style={{ background: "hsl(0 0% 100% / 0.03)", border: "1px solid hsl(0 0% 100% / 0.06)" }}
          >
            <div className="flex items-center justify-between text-[11px]" style={{ color: "var(--ui-text-muted)" }}>
              <span>โควต้าแถมเดือนนี้</span>
              {resetDateLabel && !isFree && <span>รีเซ็ต ~{resetDateLabel}</span>}
            </div>
            <p className="mt-0.5 text-xl font-bold" style={{ color: "var(--ui-text-primary)" }}>
              {balance.granted.toLocaleString()}
            </p>
          </div>

          <div
            className="rounded-xl px-3.5 py-2.5"
            style={{ background: "hsl(0 0% 100% / 0.03)", border: "1px solid hsl(0 0% 100% / 0.06)" }}
          >
            <div className="flex items-center justify-between text-[11px]" style={{ color: "var(--ui-text-muted)" }}>
              <span>เครดิตโปรโมชัน</span>
              <span>ใช้ก่อนอัตโนมัติ</span>
            </div>
            <p className="mt-0.5 text-xl font-bold" style={{ color: "var(--ui-text-primary)" }}>
              {(balance.promotional ?? 0).toLocaleString()}
            </p>
          </div>

          <div
            className="rounded-xl px-3.5 py-2.5"
            style={{ background: "hsl(0 0% 100% / 0.03)", border: "1px solid hsl(0 0% 100% / 0.06)" }}
          >
            <div className="flex items-center justify-between text-[11px]" style={{ color: "var(--ui-text-muted)" }}>
              <span>เครดิตที่ซื้อสะสม</span>
              <span className="inline-flex items-center gap-1 text-emerald-300/90 font-semibold">
                <InfinityIcon className="h-3 w-3" /> ไม่หมดอายุ
              </span>
            </div>
            <p className="mt-0.5 text-xl font-bold" style={{ color: "var(--ui-text-primary)" }}>
              {balance.purchased.toLocaleString()}
            </p>
          </div>
        </div>

        {reservedCredits > 0 && (
          <div
            className="mt-3 flex items-center gap-2 rounded-lg px-3 py-2 text-xs"
            style={{
              background: "hsl(38 92% 50% / 0.10)",
              border: "1px solid hsl(38 92% 55% / 0.22)",
              color: "hsl(38 95% 78%)",
            }}
          >
            <Clock className="h-3.5 w-3.5 shrink-0" />
            <span>
              กำลังกันเครดิตสำหรับงานที่กำลังสร้างอยู่{" "}
              <strong>{reservedCredits.toLocaleString()} เครดิต</strong>{" "}
              (หากงานไม่สำเร็จ ระบบคืนเข้ากระเป๋าอัตโนมัติ)
            </span>
          </div>
        )}
      </div>

      {/* Credit Pack Selection Area */}
      <div className="space-y-4 pt-1">
        {/* Payment Method Selector Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-xs font-bold" style={{ color: "var(--ui-text-primary)" }}>
              เลือกแพ็กเติมเครดิต (จ่ายครั้งเดียว ไม่ตัดอัตโนมัติ)
            </p>
            <p className="text-[11px]" style={{ color: "var(--ui-text-muted)" }}>
              ระบบหักเครดิตแถม/โปรโมชันก่อนเสมอ และเก็บเครดิตที่ซื้อไว้ใช้ลำดับสุดท้าย
            </p>
          </div>

          <div
            className="inline-flex items-center rounded-xl p-1 gap-1"
            role="group"
            aria-label="เลือกช่องทางชำระเงินเครดิต"
            style={{
              background: "hsl(0 0% 100% / 0.04)",
              border: "1px solid hsl(0 0% 100% / 0.09)",
            }}
          >
            <button
              type="button"
              onClick={() => setMethod("promptpay")}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-all",
                method === "promptpay" ? "text-white shadow-sm" : "hover:bg-white/5",
              )}
              style={
                method === "promptpay"
                  ? { background: VIOLET_GRAD }
                  : { color: "var(--ui-text-muted)" }
              }
            >
              <QrCode className="h-3.5 w-3.5" />
              PromptPay QR
            </button>
            <button
              type="button"
              onClick={() => setMethod("card")}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-all",
                method === "card" ? "text-white shadow-sm" : "hover:bg-white/5",
              )}
              style={
                method === "card"
                  ? { background: VIOLET_GRAD }
                  : { color: "var(--ui-text-muted)" }
              }
            >
              <CreditCard className="h-3.5 w-3.5" />
              บัตรเครดิต/เดบิต
            </button>
          </div>
        </div>

        {/* HERO-136: Plan-Aware Credit Pack vs PRO / MCP Clarity Callout for FREE accounts */}
        {isFree && (
          <div
            data-testid="free-credit-pack-pro-clarity"
            className="rounded-2xl p-4 md:p-5 space-y-3.5"
            style={{
              background:
                "linear-gradient(135deg, rgba(139,92,246,0.14), rgba(108,76,244,0.06))",
              border: "1px solid hsl(258 90% 66% / 0.38)",
              boxShadow: "0 10px 28px rgba(108,76,244,0.12)",
            }}
          >
            <div className="flex flex-wrap items-start justify-between gap-3.5">
              <div className="space-y-1.5 flex-1 min-w-[240px]">
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-bold"
                    style={
                      isMcpLockedFree
                        ? {
                            background: "hsl(38 92% 50% / 0.14)",
                            border: "1px solid hsl(38 92% 55% / 0.32)",
                            color: "hsl(38 95% 78%)",
                          }
                        : {
                            background: "hsl(var(--accent-primary) / 0.16)",
                            border: "1px solid hsl(var(--accent-primary) / 0.32)",
                            color: "#D8CCFF",
                          }
                    }
                  >
                    <AlertTriangle className="h-3 w-3 shrink-0" />
                    {isPostTrialFree
                      ? "สิทธิ์ทดลอง PRO สิ้นสุดแล้ว · บัญชี FREE"
                      : isMcpLockedFree
                        ? "แพ็กเกจเดิมหมดอายุ · บัญชี FREE"
                        : "บัญชีแผน FREE · เช็กก่อนเติมเครดิต"}
                  </span>
                </div>

                <p className="text-sm font-bold leading-snug" style={{ color: "var(--ui-text-primary)" }}>
                  {templateStoreEnabled ? "ใช้ปลดล็อก AI Templates หรือเรนเดอร์เกินโควตาได้" : "ใช้เติมนาทีเรนเดอร์ส่วนเกินได้"}{" "}
                  <span style={{ color: "#D8CCFF" }}>ไม่ปลดล็อกฟีเจอร์แผน PRO</span>
                </p>
                <p className="text-xs leading-relaxed" style={{ color: "var(--ui-text-secondary)" }}>
                  การเติมแพ็กเครดิตด้านล่างไม่ปลดล็อกฟีเจอร์แผน <strong className="text-white">PRO</strong>{" "}
                  (เช่น การเชื่อมต่อผู้ช่วย AI <strong className="text-white">Claude / Codex MCP</strong>,{" "}
                  <strong className="text-white">Hero Script</strong> และโควตา{" "}
                  <strong className="text-white">80 นาที/เดือน</strong>)
                  {isMcpLockedFree && (
                    <>
                      {" "}— หากต้องการกลับมาเชื่อม Claude หรือ Codex MCP ต่อ ต้องอัปเกรดเป็นแผน{" "}
                      <strong className="text-white">PRO</strong> หรือ <strong className="text-white">BUSINESS</strong>
                    </>
                  )}
                </p>
              </div>

              <div className="flex flex-col items-stretch sm:items-end gap-1.5 shrink-0 w-full sm:w-auto">
                <a
                  href="/pricing?source=settings_credits_free_guard"
                  className="inline-flex items-center justify-center gap-1.5 rounded-xl px-4 py-2.5 text-xs font-bold text-white transition-all hover:brightness-110"
                  style={{
                    background: VIOLET_GRAD,
                    boxShadow: "0 6px 18px rgba(108,76,244,0.38), inset 0 1px 0 rgba(255,255,255,0.16)",
                  }}
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  <span>อัปเกรดเป็น PRO ฿599/เดือน</span>
                  <ArrowRight className="h-3.5 w-3.5" />
                </a>
                <a
                  href="/pricing?source=settings_credits_guardrail"
                  className="inline-flex items-center justify-center sm:justify-end gap-1 text-[11px] font-semibold transition-colors hover:underline"
                  style={{ color: "#B9A6FF" }}
                >
                  <span>หรือดูโปรรายปี Founding เฉลี่ย ฿249/เดือน</span>
                  <ArrowRight className="h-3 w-3" />
                </a>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 text-xs">
              <div
                className="rounded-xl px-3.5 py-2.5 space-y-1"
                style={{
                  background: "rgba(0,0,0,0.24)",
                  border: "1px solid hsl(0 0% 100% / 0.07)",
                }}
              >
                <p className="font-bold" style={{ color: "var(--ui-text-secondary)" }}>
                  ข้อจำกัดบัญชี FREE เมื่อเติมแพ็กเครดิตเดี่ยว
                </p>
                <p className="text-[11px] leading-relaxed" style={{ color: "var(--ui-text-muted)" }}>
                  เครดิตไม่ปลดล็อก Hero AI Image, AutoMix, Avatar หรือเสียงพรีเมียม และไม่เปิดสิทธิ์ Claude/Codex MCP — บนแผน FREE ใช้{templateStoreEnabled && "รับ ZIP จาก AI Templates หรือ"}เติมนาทีเรนเดอร์ส่วนเกินบนเว็บได้ (2 เครดิต = 1 นาที, คลิปยาวไม่เกิน 2 นาที และยังมีลายน้ำ)
                </p>
              </div>

              <div
                className="rounded-xl px-3.5 py-2.5 space-y-1"
                style={{
                  background: "hsl(var(--accent-primary) / 0.12)",
                  border: "1px solid hsl(var(--accent-primary) / 0.28)",
                }}
              >
                <p className="font-bold text-violet-200">
                  เทียบความคุ้ม: อัปเกรดเป็น PRO ฿599/เดือน
                </p>
                <p className="text-[11px] leading-relaxed" style={{ color: "var(--ui-text-secondary)" }}>
                  ได้ครบทั้งเชื่อมต่อ <strong className="text-white">Claude/Codex MCP</strong>, เขียนสคริปต์ไม่จำกัด,{" "}
                  <strong className="text-white">80 นาที/เดือน</strong> และเครดิตรายเดือนพร้อมใช้{" "}
                  <strong className="text-emerald-300">(ฟรี 50 เครดิต/เดือน)</strong> พร้อมรูป AI และลบลายน้ำ
                </p>
              </div>
            </div>
          </div>
        )}

        {/* 3 Credit Pack Cards */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
        {CREDIT_PACK_LIST.map((pack) => {
          const PackIcon = PACK_ICONS[pack.id];
          const isLoading = buying === pack.id;
          const isHighlight = pack.highlight;
          const isWasCancelled = cancelledPack === pack.id;

          return (
            <div
              key={pack.id}
              className={cn(
                "relative overflow-hidden rounded-2xl p-5 flex flex-col gap-3.5 transition-all",
                isHighlight && "md:-translate-y-0.5",
              )}
              style={{
                background: isHighlight
                  ? "linear-gradient(155deg, rgba(139,92,246,0.16), rgba(108,76,244,0.05))"
                  : "hsl(0 0% 100% / 0.03)",
                border: isHighlight
                  ? "1.5px solid hsl(258 90% 66% / 0.55)"
                  : isWasCancelled
                    ? "1px solid hsl(38 92% 55% / 0.45)"
                    : "1px solid hsl(0 0% 100% / 0.08)",
                boxShadow: isHighlight
                  ? "0 14px 34px rgba(108,76,244,0.22), inset 0 1px 0 rgba(255,255,255,0.08)"
                  : undefined,
              }}
            >
              {/* Top badge row */}
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <div
                    className="flex h-8 w-8 items-center justify-center rounded-lg shrink-0"
                    style={{
                      background: isHighlight
                        ? VIOLET_GRAD
                        : "hsl(0 0% 100% / 0.07)",
                      border: isHighlight ? undefined : "1px solid hsl(0 0% 100% / 0.10)",
                    }}
                  >
                    <PackIcon className="h-4 w-4 text-white" strokeWidth={2.25} />
                  </div>
                  <span
                    className="text-sm font-bold tracking-tight"
                    style={{ color: "var(--ui-text-primary)" }}
                  >
                    {pack.label}
                  </span>
                </div>

                {isHighlight ? (
                  <span
                    className="rounded-full px-2.5 py-0.5 text-[10px] font-bold text-white"
                    style={{ background: VIOLET_GRAD }}
                  >
                    ขายดีสุด · {pack.badgeLabel}
                  </span>
                ) : pack.badgeLabel ? (
                  <span
                    className="rounded-full px-2.5 py-0.5 text-[10px] font-bold text-emerald-300"
                    style={{
                      background: "hsl(142 60% 45% / 0.14)",
                      border: "1px solid hsl(142 60% 45% / 0.30)",
                    }}
                  >
                    คุ้มสุด · {pack.badgeLabel}
                  </span>
                ) : (
                  <span
                    className="rounded-full px-2.5 py-0.5 text-[10px] font-semibold"
                    style={{
                      background: "hsl(0 0% 100% / 0.05)",
                      color: "var(--ui-text-muted)",
                    }}
                  >
                    เริ่มต้น
                  </span>
                )}
              </div>

              {/* Price & Credits */}
              <div>
                <div className="flex items-baseline justify-between gap-2">
                  <div className="flex items-baseline gap-1.5">
                    <span
                      className="text-3xl font-black tracking-tight"
                      style={{ color: "var(--ui-text-primary)" }}
                    >
                      ฿{pack.baht.toLocaleString()}
                    </span>
                    <span className="text-[11px]" style={{ color: "var(--ui-text-muted)" }}>
                      ({pack.bahtPerCreditLabel}/เครดิต)
                    </span>
                  </div>
                </div>

                <div className="mt-1 flex items-baseline gap-1.5">
                  <span className="text-lg font-extrabold" style={{ color: "#B9A6FF" }}>
                    {pack.credits.toLocaleString()} เครดิต
                  </span>
                  {pack.bonusCredits > 0 && (
                    <span className="text-xs font-semibold text-emerald-300">
                      (แถมฟรี +{pack.bonusCredits})
                    </span>
                  )}
                </div>
              </div>

              {/* Outcome translation */}
              <div
                className="rounded-xl px-3 py-2.5 text-xs space-y-1 flex-1"
                style={{
                  background: "hsl(0 0% 0% / 0.22)",
                  border: "1px solid hsl(0 0% 100% / 0.05)",
                }}
              >
                {isFree ? (
                  <p style={{ color: "var(--ui-text-secondary)" }}>
                    เรนเดอร์เกินโควต้าได้{" "}
                    <strong style={{ color: "var(--ui-text-primary)" }}>
                      ~{pack.overflowMinutes.toLocaleString()} นาที
                    </strong>
                  </p>
                ) : (
                  <p style={{ color: "var(--ui-text-secondary)" }}>
                    สร้างรูป AI ได้{" "}
                    <strong style={{ color: "var(--ui-text-primary)" }}>
                      {pack.aiImages.toLocaleString()} รูป
                    </strong>{" "}
                    <span style={{ color: "var(--ui-text-muted)" }}>
                      (~{pack.estimatedClipsLabel})
                    </span>
                  </p>
                )}
                {pack.bonusTagline && (
                  <p className="text-[11px]" style={{ color: isHighlight ? "#D8CCFF" : "var(--ui-text-muted)" }}>
                    {isFree && pack.id === "popular"
                      ? "แถมฟรี +50 เครดิต · เฉพาะเติมเครดิต (ไม่ปลดล็อกแผน PRO / MCP)"
                      : pack.bonusTagline}
                  </p>
                )}
              </div>

              {/* Buy CTA */}
              <button
                type="button"
                onClick={() => buyPack(pack.id)}
                disabled={buying !== null}
                className="w-full flex items-center justify-center gap-2 rounded-xl py-2.5 px-4 text-sm font-bold text-white transition-all hover:brightness-110 active:scale-[0.98] disabled:opacity-50 disabled:cursor-not-allowed"
                style={
                  isHighlight
                    ? {
                        background: VIOLET_GRAD,
                        boxShadow: "0 6px 20px rgba(108,76,244,0.40), inset 0 1px 0 rgba(255,255,255,0.18)",
                      }
                    : {
                        background: "hsl(0 0% 100% / 0.08)",
                        border: "1px solid hsl(0 0% 100% / 0.14)",
                      }
                }
              >
                {isLoading ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    <span>กำลังเปิดหน้าชำระเงิน...</span>
                  </>
                ) : (
                  <>
                    {method === "promptpay" ? (
                      <QrCode className="h-4 w-4" strokeWidth={2.25} />
                    ) : (
                      <CreditCard className="h-4 w-4" strokeWidth={2.25} />
                    )}
                    <span>
                      {method === "promptpay"
                        ? `สแกนจ่าย ฿${pack.baht.toLocaleString()}`
                        : `ชำระด้วยบัตร ฿${pack.baht.toLocaleString()}`}
                    </span>
                  </>
                )}
              </button>
            </div>
          );
        })}
        </div>
      </div>

      {/* Trust & Instant Top-up Note */}
      <div
        className="flex flex-wrap items-center justify-between gap-2 text-[11px] px-1"
        style={{ color: "var(--ui-text-muted)" }}
      >
        <span className="inline-flex items-center gap-1.5">
          <ShieldCheck className="h-3.5 w-3.5 text-emerald-400/80" />
          ชำระปลอดภัยผ่าน Stripe · รองรับทั้งสแกน PromptPay QR ทุกธนาคาร และบัตรเครดิต/เดบิต
        </span>

        {ledgerItems.length > 0 && (
          <button
            type="button"
            onClick={() => setLedgerOpen((open) => !open)}
            className="inline-flex items-center gap-1 font-semibold transition-colors hover:text-white"
            style={{ color: "#B9A6FF" }}
          >
            <span>ประวัติการใช้/เติมเครดิตล่าสุด ({ledgerItems.length})</span>
            <ChevronDown
              className={cn("h-3.5 w-3.5 transition-transform", ledgerOpen && "rotate-180")}
            />
          </button>
        )}
      </div>

      {/* Collapsible Recent Credit Ledger */}
      {ledgerOpen && ledgerItems.length > 0 && (
        <div
          className="rounded-xl divide-y divide-white/6 overflow-hidden"
          style={{
            background: "hsl(0 0% 100% / 0.025)",
            border: "1px solid hsl(0 0% 100% / 0.07)",
          }}
        >
          {ledgerItems.map((entry) => {
            const positive = entry.delta > 0;
            return (
              <div
                key={entry.id}
                className="flex items-center justify-between gap-3 px-4 py-2.5 text-xs"
              >
                <div className="min-w-0">
                  <p className="font-semibold truncate" style={{ color: "var(--ui-text-primary)" }}>
                    {entry.label}
                  </p>
                  <p className="text-[11px]" style={{ color: "var(--ui-text-muted)" }}>
                    {new Date(entry.createdAt).toLocaleDateString("th-TH", {
                      day: "numeric",
                      month: "short",
                      hour: "2-digit",
                      minute: "2-digit",
                    })}
                  </p>
                </div>
                <div className="text-right shrink-0">
                  <p
                    className={cn(
                      "font-bold font-mono",
                      positive ? "text-emerald-400" : "text-zinc-300",
                    )}
                  >
                    {positive ? `+${entry.delta.toLocaleString()}` : entry.delta.toLocaleString()} cr
                  </p>
                  <p className="text-[10px] font-mono" style={{ color: "var(--ui-text-muted)" }}>
                    คงเหลือ {entry.balanceAfter.toLocaleString()}
                  </p>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
