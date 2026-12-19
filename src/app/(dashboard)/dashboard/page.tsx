"use client";

import { useEffect, useState } from "react";
import {
  Video, Crown, Building2, ArrowRight,
  Loader2, AlertTriangle, Clapperboard, NotebookPen, SwatchBook,
  Activity, Users, Ticket, WandSparkles,
} from "lucide-react";
import Link from "next/link";
import { DashboardOnboarding } from "@/components/onboarding/DashboardOnboarding";
import { QuotaStatus } from "@/components/quota-status";
import { V2JobBadge } from "@/components/v2-job-badge";
import { DashboardFounderBanner } from "@/components/marketing/founder-banner";
import { GrantExpiryBanner, type GrantExpiryBannerData } from "@/components/billing/grant-expiry-banner";
import { FirstClipHero } from "@/components/dashboard/first-clip-hero";
import { ReturnLoopCard } from "@/components/dashboard/return-loop-card";
import { McpCoworkCard } from "@/components/dashboard/mcp-cowork-card";
import { TemplateStarterCard } from "@/components/dashboard/template-starter-card";
import { fetchMe } from "@/lib/use-me";
import { deriveFirstClipState, shouldShowFirstClipHero } from "@/lib/first-clip-dashboard";

type PlanKey = "FREE" | "PRO" | "BUSINESS";
type Role = "ADMIN" | "USER";

interface Stats {
  plan: PlanKey;
  isPaidEquivalent?: boolean;
  activeMcpTokensCount?: number;
  hasActiveMcpToken?: boolean;
  proExpiresAt: string | null;
  expiringGrant?: GrantExpiryBannerData | null;
  styleCount: number;
  contentCount: number;
  videoCount: number;
  limits: { styles: number | null; contents: number | null; images: null };
  recentContents: { id: string; headline: string | null; createdAt: string; language: string }[];
  recentVideos: { id: string; status: string; createdAt: string; avatarModel: string; script?: string | null; content: { headline: string | null } | null }[];
}

// Violet single-accent house tokens (from video-editor/_v2/tokens.ts)
const VIOLET = "#8B5CF6";
const VIOLET_GRAD = "linear-gradient(180deg,#8B66F8,#6C4CF4)";
const VIOLET_LIGHT = "#B9A6FF";
const VIOLET_TILE_BG = "rgba(139,92,246,.10)";
const VIOLET_TILE_BORDER = "hsl(258 90% 66% / .45)";

// .ve-card / .ve-card-hover / .ve-rise now live in globals.css (Editor v2 house utilities).

/** Used when /api/user/me is unreachable: never claim the First-Clip Path. */
const ME_FALLBACK = {
  onPath: false,
  reason: null,
  activeRender: false,
  renderedClip: false,
  minutesLimit: null,
  minutesUsed: null,
  heroScriptAllowed: false,
  heroScriptPreview: false,
} as const;

function daysLeft(isoDate: string): number {
  return Math.ceil((new Date(isoDate).getTime() - Date.now()) / 86400000);
}

// Status pills are STATE (semantic), not the violet accent.
function statusStyle(s: string): React.CSSProperties {
  if (s === "COMPLETED") return { color: "#34D399", background: "rgba(52,211,153,.10)", border: "1px solid rgba(52,211,153,.30)" };
  if (s === "PROCESSING") return { color: "#38BDF8", background: "rgba(56,189,248,.10)", border: "1px solid rgba(56,189,248,.30)" };
  if (s === "FAILED") return { color: "#F87171", background: "rgba(248,113,113,.10)", border: "1px solid rgba(248,113,113,.30)" };
  return { color: "var(--ui-text-muted)", background: "var(--ui-badge-neutral-bg)", border: "1px solid var(--ui-badge-neutral-border)" };
}

function videoStatusLabel(s: string): string {
  if (s === "COMPLETED") return "เสร็จแล้ว";
  if (s === "PROCESSING") return "กำลังสร้าง";
  if (s === "FAILED") return "ไม่สำเร็จ";
  return s;
}

/** Flat violet quick-action launcher card. */
function QuickCard({ label, desc, href, Icon, badge }: {
  label: string; desc: string; href: string; Icon: React.ElementType; badge?: string;
}) {
  return (
    <Link
      href={href}
      prefetch={true}
      className="ve-card ve-card-hover group relative flex items-start gap-3 rounded-xl p-4"
      style={{ minHeight: 44 }}
    >
      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[9px]"
        style={{ background: VIOLET_TILE_BG, border: `1px solid ${VIOLET_TILE_BORDER}` }}>
        <Icon className="h-[18px] w-[18px]" style={{ color: VIOLET }} strokeWidth={2.1} />
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5">
          <p className="truncate text-[13px] font-semibold" style={{ color: "var(--ui-text-primary)" }}>{label}</p>
          {badge && (
            <span className="flex h-4 shrink-0 items-center rounded-full bg-violet-500 px-1.5 text-[9px] font-bold leading-none text-white">
              {badge}
            </span>
          )}
        </div>
        <p className="mt-0.5 text-[11px]" style={{ color: "var(--ui-text-muted)" }}>{desc}</p>
      </div>
      <ArrowRight
        className="mt-0.5 h-4 w-4 shrink-0 transition-all group-hover:translate-x-0.5 group-hover:text-[#B9A6FF]"
        style={{ color: "var(--ui-text-muted)" }}
      />
    </Link>
  );
}

function SectionLabel({ children }: { children: React.ReactNode }) {
  return (
    <p className="mb-2 text-[10px] font-semibold uppercase tracking-wider" style={{ color: "var(--ui-text-muted)" }}>
      {children}
    </p>
  );
}

export default function DashboardPage() {
  const [stats, setStats] = useState<Stats | null>(null);
  const [loading, setLoading] = useState(true);
  const [userName, setUserName] = useState("");
  const [role, setRole] = useState<Role>("USER");
  const [internalAiTester, setInternalAiTester] = useState(false);
  const [trialEndsAt, setTrialEndsAt] = useState<string | null>(null);
  // First-Clip Path (#305) — the day-one dashboard replaces the tiles/quick actions
  // for accounts that have not exported a clip yet.
  const [me, setMe] = useState<{
    onPath: boolean;
    reason: string | null;
    activeRender: boolean;
    renderedClip: boolean;
    minutesLimit: number | null;
    minutesUsed: number | null;
    heroScriptAllowed: boolean;
    heroScriptPreview: boolean;
  } | null>(null);

  useEffect(() => {
    // Ops batch 2026-10-12 (HERO-STUDIO-WEB-1J): offline/flaky-network "Load failed" on iOS
    // left this chain uncaught — an unhandled promise rejection. `stats` just stays null (its
    // initial state); `finally` still clears loading either way.
    fetch("/api/user/stats").then(r => r.json()).then(setStats).catch(() => {}).finally(() => setLoading(false));
    fetchMe().then(d => {
      if (d?.name) setUserName(d.name);
      if (d?.role === "ADMIN" || d?.role === "USER") setRole(d.role);
      setInternalAiTester(d?.internalAiTester === true);
      setTrialEndsAt(typeof d?.trialEndsAt === "string" ? d.trialEndsAt : null);
      setMe({
        onPath: d?.firstClipPath === true,
        reason: typeof d?.firstClipPathReason === "string" ? d.firstClipPathReason : null,
        activeRender: d?.firstClipProgress?.activeRender === true,
        renderedClip: d?.firstClipProgress?.renderedClip === true,
        minutesLimit: typeof d?.minutesLimit === "number" ? d.minutesLimit : null,
        minutesUsed: typeof d?.minutesUsed === "number" ? d.minutesUsed : null,
        heroScriptAllowed: d?.heroScriptAllowed === true,
        heroScriptPreview: d?.heroScriptPreview === true,
      });
    }).catch(() => setMe(ME_FALLBACK));
  }, []);

  // Until /api/user/me answers we cannot tell the two dashboards apart, so the
  // blocks that swap stay unmounted rather than flashing the legacy layout.
  const meLoaded = me !== null;
  const firstClipState = deriveFirstClipState({
    hasExport: me?.reason === "has_completed_video",
    renderedClip: me?.renderedClip === true,
    activeRender: me?.activeRender === true,
  });
  // Admin dashboards are never the First-Clip surface (the server already says so
  // via `internal`, but this keeps the client honest if that ever loosens).
  const showFirstClip = role !== "ADMIN"
    && shouldShowFirstClipHero({ onPath: me?.onPath === true, state: firstClipState });
  const showLegacyBlocks = meLoaded && !showFirstClip;

  const isAdmin = role === "ADMIN";
  const isBusiness = stats?.plan === "BUSINESS";
  const isPro = stats?.plan === "PRO";
  const isPaid = isPro || isBusiness;
  const isActiveTrial = Boolean(trialEndsAt && new Date(trialEndsAt).getTime() > Date.now());
  const planLabel = isActiveTrial ? "ทดลอง PRO" : isBusiness ? "Business Plan" : isPro ? "Pro Plan" : "Free Plan";
  const showHeroScriptCard = me?.heroScriptAllowed === true || me?.heroScriptPreview === true;
  const returningQuickCardCount = 3 + (showHeroScriptCard ? 1 : 0) + (internalAiTester ? 1 : 0);

  const atStyleLimit = !isPaid && stats ? stats.styleCount >= (stats.limits?.styles ?? Infinity) : false;
  const atContentLimit = !isPaid && stats ? stats.contentCount >= (stats.limits?.contents ?? Infinity) : false;

  // Plan badge — violet single accent (Business = filled gradient, Pro = violet outline, Free = neutral)
  const PlanIcon = isBusiness ? Building2 : Crown;
  const planBadgeStyle: React.CSSProperties = isBusiness
    ? { background: VIOLET_GRAD, color: "#fff", border: "1px solid transparent" }
    : isPro
    ? { background: VIOLET_TILE_BG, color: VIOLET_LIGHT, border: `1px solid ${VIOLET_TILE_BORDER}` }
    : { background: "var(--ui-badge-neutral-bg)", color: "var(--ui-text-secondary)", border: "1px solid var(--ui-badge-neutral-border)" };

  return (
    <div className="ve-no-padding relative flex-1 overflow-y-auto isolate">
      <div className="relative z-10 mx-auto max-w-5xl px-4 md:px-6 pt-4 md:pt-6 pb-12">

        {/* Editor v2 background job (renders nothing unless a v2 job exists) */}
        <V2JobBadge />

        {/* Eyebrow */}
        <p className="ve-rise mb-2 text-[11px] font-semibold uppercase tracking-[0.18em]"
          style={{ color: VIOLET_LIGHT }}>
          แดชบอร์ด · {planLabel}
        </p>

        {/* Title row */}
        <div className="ve-rise flex flex-wrap items-start justify-between gap-3 mb-2" style={{ animationDelay: "40ms" }}>
          <h1 className="text-[30px] font-bold leading-tight tracking-tight"
            style={{ fontFamily: "var(--font-kanit), Kanit, sans-serif", color: "var(--ui-text-primary)" }}>
            สวัสดีคุณ{" "}
            <span style={{
              backgroundImage: "linear-gradient(135deg,#B9A6FF,#8B66F8)",
              WebkitBackgroundClip: "text",
              backgroundClip: "text",
              color: "transparent",
            }}>
              {userName || "ผู้ใช้งาน"}
            </span>
            {showFirstClip && " — คลิปแรกของคุณรออยู่"}
          </h1>

          {/* Plan badge */}
          {stats && (
            <div className="flex flex-col items-end gap-1.5">
              <span className="flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[11px] font-semibold"
                style={planBadgeStyle}>
                <PlanIcon className="h-3.5 w-3.5" />
                {planLabel}
              </span>
              {isPaid && stats.proExpiresAt && (() => {
                const d = daysLeft(stats.proExpiresAt!);
                const pillStyle: React.CSSProperties =
                  d <= 3 ? { background: "rgba(248,113,113,.10)", color: "#F87171", border: "1px solid rgba(248,113,113,.30)" }
                  : d <= 7 ? { background: "rgba(251,191,36,.10)", color: "#FBBF24", border: "1px solid rgba(251,191,36,.30)" }
                  : { background: "var(--ui-badge-neutral-bg)", color: "var(--ui-text-muted)", border: "1px solid var(--ui-badge-neutral-border)" };
                return (
                  <span className="rounded-md px-2 py-0.5 text-[10px] font-mono font-semibold" style={pillStyle}>
                    {d > 0 ? `เหลือ ${d} วัน` : "หมดอายุแล้ว"}
                  </span>
                );
              })()}
            </div>
          )}
        </div>

        <p className="ve-rise mb-6 max-w-2xl text-[15px] leading-relaxed" style={{ animationDelay: "80ms", color: "var(--ui-text-secondary)" }}>
          {isAdmin
            ? "ศูนย์ควบคุมผู้ดูแล — เลือกเครื่องมือด้านล่างเพื่อเริ่ม"
            : showFirstClip
            ? "วางสคริปต์ 1 ชุด ระบบทำเสียง ภาพประกอบ และซับไทยให้ทั้งหมด ไม่ต้องตั้งค่าอะไรก่อน"
            : "เริ่มสร้างเนื้อหาวิดีโอด้วย AI — เลือก action ด้านล่างเพื่อเริ่ม"}
        </p>

        {/* Expiring GRANT coupon banner — final 14 days of unpaid workshop/course grant (HERO-99 / HERO-103) */}
        <GrantExpiryBanner grant={stats?.expiringGrant} surface="dashboard" />

        {/* Founder-urgency banner — non-paid users only, suppressed when GrantExpiryBanner is active (HERO-115) */}
        {!stats?.expiringGrant && <DashboardFounderBanner plan={stats?.plan} />}

        {/* Key setup checklist + first-login wizard (self-gating) */}
        <DashboardOnboarding firstClipPath={showFirstClip} />

        {/* Day-one First-Clip surface: stepper + ONE CTA + ONE number (#304, #305).
            It carries its own minutes line, so the standalone quota chip stays off. */}
        {showFirstClip ? (
          <FirstClipHero
            state={firstClipState}
            minutesLimit={me?.minutesLimit ?? null}
            minutesUsed={me?.minutesUsed ?? null}
            heroScriptAllowed={me?.heroScriptAllowed === true}
          />
        ) : (
          /* Minute / clip balance chip — self-fetches */
          <div className="ve-rise mb-6" style={{ animationDelay: "100ms" }}>
            <QuotaStatus variant="chip" />
          </div>
        )}

        {/* Returning creators get one clear route back into real project state.
            First-Clip accounts keep their dedicated activation flow above. */}
        {!isAdmin && showLegacyBlocks && <ReturnLoopCard />}

        {/* Accounts that never unlocked an AI Template get the free ones offered here;
            dismissible, hidden after the first unlock (HERO-206). */}
        {!isAdmin && showLegacyBlocks && <TemplateStarterCard />}

        {/* Paid-equivalent creators with 0 active MCP tokens get a 2-minute Claude / Codex
            quick-connect card (14-day dismissible; stays out of FirstClipHero's way) (HERO-138). */}
        {!isAdmin && showLegacyBlocks && stats && (
          <McpCoworkCard
            plan={stats.plan}
            isPaidEquivalent={stats.isPaidEquivalent === true}
            activeMcpTokensCount={stats.activeMcpTokensCount}
            hasActiveMcpToken={stats.hasActiveMcpToken}
            isAdmin={isAdmin}
            onFirstClipPath={showFirstClip}
          />
        )}

        {/* Quick actions */}
        {isAdmin ? (
          <div className="ve-rise mb-8 space-y-6" style={{ animationDelay: "120ms" }}>
            <div>
              <SectionLabel>ผู้ดูแลระบบ</SectionLabel>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <QuickCard label="Insights" desc="สรุปรายได้ & การใช้งาน" href="/admin/insights" Icon={Activity} />
                <QuickCard label="จัดการผู้ใช้" desc="ผู้ใช้ & แผน" href="/admin/users" Icon={Users} />
                <QuickCard label="คูปอง" desc="โค้ดส่วนลด & โปรฯ" href="/admin/coupons" Icon={Ticket} />
              </div>
            </div>
            <div>
              <SectionLabel>สร้างวิดีโอ</SectionLabel>
              <div className={internalAiTester
                ? "grid grid-cols-1 gap-3 sm:grid-cols-3"
                : "grid grid-cols-1 gap-3 sm:grid-cols-2"}>
                <QuickCard label="Video Editor" desc="Timeline editor" href="/video-editor" Icon={Clapperboard} />
                {internalAiTester && (
                  <QuickCard label="AI Studio" desc="สร้างภาพและเสียง" href="/ai-studio" Icon={WandSparkles} />
                )}
                <QuickCard label="Gallery" desc="ดู renders เก่า" href="/videos" Icon={Video} />
              </div>
            </div>
          </div>
        ) : !showLegacyBlocks ? null : (
          <div
            className={returningQuickCardCount >= 4
              ? "ve-rise mb-8 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4"
              : "ve-rise mb-8 grid grid-cols-1 gap-3 sm:grid-cols-3"}
            style={{ animationDelay: "120ms" }}
          >
            <QuickCard
              label="สร้างวิดีโอใหม่"
              desc="วางสคริปต์แล้วสร้างคลิปพร้อมซับ & B-roll"
              href="/video-editor"
              Icon={Clapperboard}
            />
            {showHeroScriptCard && (
              <QuickCard
                label="เขียนสคริปต์ AI"
                desc="คิดฮุกและเขียนบทคลิปสั้นใน 1 นาที"
                href="/hero-script"
                Icon={NotebookPen}
                badge={!me?.heroScriptAllowed ? "PRO" : undefined}
              />
            )}
            <QuickCard
              label="แบรนด์ของฉัน"
              desc="ตั้งโทนสี ซับ และภาพประจำช่อง"
              href="/brands"
              Icon={SwatchBook}
            />
            <QuickCard
              label="คลังวิดีโอ"
              desc="ดูและดาวน์โหลดคลิปที่ส่งออกแล้ว"
              href="/videos"
              Icon={Video}
            />
            {internalAiTester && (
              <QuickCard label="AI Studio" desc="สร้างภาพและเสียง" href="/ai-studio" Icon={WandSparkles} />
            )}
          </div>
        )}

        {/* USER-only: limit warning for unpaid users at limit (never on the First-Clip Path) */}
        {!isAdmin && !showFirstClip && !isPaid && (atStyleLimit || atContentLimit) && (
          <div className="ve-rise mb-6 flex items-center gap-3 rounded-xl px-4 py-3"
            style={{ background: "rgba(251,191,36,.08)", border: "1px solid rgba(251,191,36,.30)" }}>
            <AlertTriangle className="h-4 w-4 shrink-0" style={{ color: "#FBBF24" }} />
            <div className="flex-1">
              <p className="text-sm font-semibold" style={{ color: "var(--ui-text-primary)" }}>คุณใช้ Free plan ครบ limit แล้ว</p>
              <p className="mt-0.5 text-xs" style={{ color: "var(--ui-text-secondary)" }}>Upgrade เป็น Pro เพื่อใช้งานไม่จำกัด</p>
            </div>
            <Link href="/pricing" className="rounded-lg px-3.5 py-1.5 text-xs font-semibold text-white transition-all hover:brightness-110"
              style={{ background: VIOLET_GRAD }}>
              Upgrade
            </Link>
          </div>
        )}

        {/* USER-only: Videos count stat card (hidden while the First-Clip stepper owns the page; legacy /style removed in HERO-115) */}
        {!isAdmin && showLegacyBlocks && (
          <div className="ve-rise mb-8" style={{ animationDelay: "160ms" }}>
            <Link href="/videos" className="ve-card ve-card-hover block rounded-xl p-6" style={{ minHeight: 44 }}>
              <div className="mb-5 flex items-start justify-between">
                <p className="text-[10px] font-semibold uppercase tracking-[0.15em]" style={{ color: "var(--ui-text-muted)" }}>
                  Videos
                </p>
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[9px]"
                  style={{ background: VIOLET_TILE_BG, border: `1px solid ${VIOLET_TILE_BORDER}` }}>
                  <Video className="h-[18px] w-[18px]" style={{ color: VIOLET }} strokeWidth={2.1} />
                </div>
              </div>
              {loading ? null : (
                <p className="text-[44px] font-bold leading-none tracking-tight tabular-nums"
                  style={{ fontFamily: "var(--font-kanit), Kanit, sans-serif", color: "var(--ui-text-primary)" }}>
                  {stats?.videoCount ?? 0}
                </p>
              )}
              {/* No "Pro only feature" here: FREE renders too (clip cap in plan-limits.ts). */}
            </Link>
          </div>
        )}

        {/* Recent videos — both roles, only when data exists (legacy /content removed in HERO-115) */}
        {(stats?.recentVideos?.length ?? 0) > 0 && (
          <div className="ve-rise mb-8" style={{ animationDelay: "200ms" }}>
            <div className="ve-card rounded-xl p-6">
              <div className="mb-4 flex items-center justify-between border-b pb-3" style={{ borderColor: "var(--ui-divider)" }}>
                <div className="flex items-center gap-2">
                  <Video className="h-3.5 w-3.5" style={{ color: VIOLET_LIGHT }} />
                  <p className="text-[11px] font-semibold uppercase tracking-[0.15em]" style={{ color: "var(--ui-text-secondary)" }}>Recent Videos</p>
                </div>
                <Link href="/videos" className="group flex min-h-[44px] items-center gap-1 px-2 text-[11px] font-semibold transition-colors" style={{ color: VIOLET_LIGHT }}>
                  ดูทั้งหมด <ArrowRight className="h-3 w-3 transition-transform group-hover:translate-x-0.5" />
                </Link>
              </div>
              <div className="space-y-0.5">
                {stats!.recentVideos.map((v) => (
                  <Link
                    key={v.id}
                    href="/videos"
                    className="group flex min-h-[44px] items-center gap-3 rounded-lg px-3 py-2.5 transition-colors hover:bg-[rgba(139,92,246,.06)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-violet-400"
                  >
                    <span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ background: VIOLET_TILE_BORDER }} />
                    <p className="flex-1 truncate text-[13px] transition-colors group-hover:text-[var(--ui-text-primary)]" style={{ color: "var(--ui-text-secondary)" }}>
                      {v.content?.headline || (v.script ? v.script.slice(0, 40) + "…" : "วิดีโอ " + new Date(v.createdAt).toLocaleDateString("th-TH", { day: "numeric", month: "short" }))}
                    </p>
                    <span className="shrink-0 rounded-md px-2 py-0.5 text-[10px] font-semibold" style={statusStyle(v.status)}>
                      {v.status === "PROCESSING" && <Loader2 className="mr-1 inline h-2.5 w-2.5 animate-spin" />}
                      {videoStatusLabel(v.status)}
                    </span>
                    <ArrowRight
                      className="h-3.5 w-3.5 shrink-0 transition-transform group-hover:translate-x-0.5 group-hover:text-[#B9A6FF]"
                      style={{ color: "var(--ui-text-muted)" }}
                      aria-hidden="true"
                    />
                  </Link>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* Upgrade CTA — USER only, when not on Business. Suppressed on the
            First-Clip Path: activation comes before the upgrade ask (#305). */}
        {!isAdmin && !showFirstClip && stats && !isBusiness && (
          <div className="ve-rise ve-card flex items-center gap-4 rounded-xl p-5" style={{ animationDelay: "260ms" }}>
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-[11px]"
              style={{ background: VIOLET_TILE_BG, border: `1px solid ${VIOLET_TILE_BORDER}` }}>
              {isPro
                ? <Building2 className="h-5 w-5" style={{ color: VIOLET }} strokeWidth={2.1} />
                : <Crown className="h-5 w-5" style={{ color: VIOLET }} strokeWidth={2.1} />}
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-[14px] font-semibold tracking-tight" style={{ color: "var(--ui-text-primary)" }}>
                {isPro ? "Upgrade to Business" : "Upgrade to Pro"}
              </p>
              <p className="mt-0.5 text-[12px]" style={{ color: "var(--ui-text-secondary)" }}>
                {isPro
                  ? "150 นาที/เดือน • วิดีโอ 10 นาที/คลิป • เก็บวิดีโอ 14 วัน • Priority support"
                  : "Unlimited styles, content และ avatar videos"}
              </p>
            </div>
            <Link href="/pricing" className="flex shrink-0 items-center gap-1.5 rounded-xl px-4 py-2 text-[13px] font-semibold text-white transition-all hover:brightness-110"
              style={{ background: VIOLET_GRAD }}>
              {isPro ? <Building2 className="h-4 w-4" /> : <Crown className="h-4 w-4" />}
              Upgrade
            </Link>
          </div>
        )}

        {/* Footer */}
        <div className="mt-12 text-center text-[10px] font-mono" style={{ color: "var(--ui-text-muted)" }}>
          Hero AI Studio · studio.heroaiengine.com
        </div>
      </div>
    </div>
  );
}
