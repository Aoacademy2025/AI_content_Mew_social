"use client";

/**
 * สเต็ป 2 — องค์ประกอบ (จอ 4a): 4 กลุ่ม (บีโรล/เสียง/เพลง/อวตาร) + rail สรุป + CTA เรนเดอร์
 * ทุกกลุ่มมี "ตั้งค่าขั้นสูง" (นโยบาย: ฟีเจอร์เดิมย้ายมาซ่อนตรงนี้ ไม่ตัดทิ้ง — เนื้อจริงมากับ P4/P6)
 * ปุ่มเรนเดอร์จริง = P4 (VideoJob preview mode) — ตอนนี้เป็น stub แจ้งชัด
 */

import { NarrationTargetNotice } from "./NarrationTargetNotice";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import {
  Shuffle, Film, ImagePlus, Sparkles, ChevronDown, User, UserX, Music2, Type,
  Play, Pause, Wand2,
} from "lucide-react";
import { GEMINI_VOICES, resolveGeminiVoice } from "@/lib/gemini-voices";
import { GeminiVoiceStyleSelect } from "@/components/gemini-voice-style-select";
import {
  BROLL_REGION_OPTIONS,
  type BrollRegionPreference,
} from "@/lib/broll-preferences";
import { KIE_IMAGE_MODEL_OPTIONS, PRICED_KIE_MODEL_OPTIONS, AUTO_MIX_PROVIDER_OPTIONS } from "../_components/types";
import { color, font, radius } from "./tokens";
import { BtnPrimary, Card, IconTile, Segmented, GroupLabel } from "./ui";
import { VoicePreviewButton } from "../_components/VoicePreviewButton";
import { HERO_VOICE_COMING_SOON, HERO_VOICE_NAME, HERO_VOICE_TEASER_VISIBLE } from "@/lib/hero-voice-brand";
import { OMNIVOICE_UI_ENABLED } from "@/lib/tts-providers";
import {
  cleanForCount,
  estimateClipSecV2,
  estimateAutoMixAiImageCount,
  disclosedAutoMixAiImageCount,
  heroDefaultTargetClipCount,
  heroHoldLengthSec,
  heroImageCardCount,
} from "./estimate";
import { minutesFromSeconds } from "@/lib/minute-round";
import {
  MANAGED_STOCK_BROLL_HINT_CTA,
  MANAGED_STOCK_BROLL_HINT_HREF,
  MANAGED_STOCK_BROLL_HINT_LEAD,
} from "@/lib/managed-stock";
import { useBgm } from "../_hooks/useBgm";
import { useHeygenAvatars } from "../_hooks/useHeygenAvatars";
import { MusicLibraryModal } from "./MusicLibraryModal";
import { AvatarPickerModal } from "./AvatarPickerModal";
import type { V2Project, V2BrollSource, V2VoiceEngine } from "./useV2Project";
import { PRESET_WEIGHTS, type MixPreset } from "./mix-presets";
import { HeroVoicePicker } from "./HeroVoicePicker";
import { HERO_AI_IMAGE_CREDITS } from "@/lib/credit-costs";
import type { SceneContentPolicyWarning } from "@/lib/scene-content-policy";
import {
  BrandVisualSelector,
  type BrandVisualPendingConfirmation,
  type BrandVisualPreflightStatus,
} from "./BrandVisualSelector";
import { trackEvent } from "@/lib/client-telemetry";
import { UpgradeModal } from "@/components/ui/upgrade-modal";
import { voiceProviderPlanViolation } from "@/lib/render-plan-preflight";
import { avatarFullDurationViolation } from "@/lib/avatar-duration";
import {
  HEYGEN_AVATAR_ENGINES,
  HEYGEN_ENGINE_INCOMPATIBLE_MESSAGE,
  HEYGEN_ENGINE_LABELS,
  HEYGEN_ENGINE_UNKNOWN_MESSAGE,
} from "@/lib/heygen-avatar-engine";
import {
  cutawayPieceLimit,
  effectiveManualCutawayPieceCount,
  estimatedCutawayPieceCount,
} from "@/lib/cutaway-plan";
import {
  activeStylePacks,
  isActiveStylePackId,
  stylePack,
  type ActiveStylePackId,
} from "@/lib/style-pack-catalog";
import { visualFormatThaiLabel } from "@/lib/brand-visual-system";
import {
  DEFAULT_THEME_BRAND_CI,
  MOTION_THEMES,
  isNewMotionTheme,
  type MotionMascotId,
  type MotionThemeId,
} from "@/lib/motion-broll-catalog";

const MOTION_MASCOT_OPTIONS: readonly { id: MotionMascotId; label: string }[] = [
  { id: "stickman-scarf", label: "ผ้าพันคอ" },
  { id: "stickman-glasses", label: "แว่นตา" },
  { id: "stickman-cap", label: "หมวกแก๊ป" },
  { id: "ai-bot", label: "หุ่น AI" },
];

const MOTION_THEME_SHORT_LABEL: Record<MotionThemeId, string> = {
  "doodle-explainer": "Doodle Explainer",
  "cue-step-board": "Cue Step Board",
  "hyperframe-kinetic": "HyperFrames Kinetic",
  "paper-cutout-doc": "Paper Cutout",
  "social-chat-sim": "Social Chat",
  "apple-bento-glass": "Apple Bento",
};

/** Hero AI Image locked-state copy (Task 5 D8) — one string pair for every locked
 *  surface (customer cards, AutoMix preset picker) so eligibility copy never drifts. */
const HERO_UPGRADE_BADGE = "อัปเกรด";
const HERO_UPGRADE_TITLE = "Hero AI Image ใช้ได้กับแผน PRO/BUSINESS";

// AutoMix intensity (D5.1) — shown after an eligible customer selects AutoMix.
// `sub` is the price-free base copy; MixPresetButtons appends the live
// `~{total} เครดิต/คลิป` line (Task 5 item 4) computed from HERO_AI_IMAGE_CREDITS —
// no credit numbers are hardcoded here.
const MIX_PRESETS: { key: MixPreset; label: string; sub: string; badge?: string }[] = [
  { key: "free", label: "ฟรีล้วน", sub: "สต็อกฟรีทั้งหมด · 0 เครดิต" },
  { key: "recommended", label: "AutoMix แนะนำ", sub: "สต็อก + ภาพ AI แทรก", badge: "แนะนำ" },
  { key: "full", label: "AutoMix · AI เด่น", sub: "วิดีโอสต็อก + ภาพสต็อก + AI สัดส่วนสูง" },
];
const MIX_PRESET_LABEL: Record<MixPreset, string> = {
  free: "ฟรีล้วน", recommended: "AutoMix แนะนำ", full: "AI เด่น",
};

// HERO-44: customers only see the fill-it-yourself card once a real render has been checked
// end to end. Build-baked and copy-only — the server accepts "none" regardless.
const BROLL_FILL_YOURSELF_ON = process.env.NEXT_PUBLIC_BROLL_FILL_YOURSELF === "1";
const FILL_YOURSELF_TITLE = "ใส่ B-roll เอง";
const FILL_YOURSELF_DESC = "ระบบเว้นช่องไว้ให้ · เติมคลิป/ภาพเองทีละช่วงหลังเรนเดอร์ · 0 เครดิต AI";

// ลำดับตามความสำคัญจริง: สต็อกฟรีเสมอ แต่ไม่ติดป้าย "แนะนำ" แบบ global;
// สำหรับลูกค้าที่จ่ายเงิน AutoMix เป็นคำแนะนำตาม product default.
const BROLL_OPTIONS: { value: V2BrollSource; title: string; desc: string; icon: React.ReactNode; badge?: string; beta?: boolean; comingSoon?: boolean }[] = [
  { value: "stock", title: "วิดีโอสต็อก", desc: "Pexels · Pixabay", icon: <Film size={16} strokeWidth={1.6} />, badge: "ฟรี" },
  { value: "kie-image", title: "Hero AI Image", desc: "ภาพ AI ทุกช่วง · ไม่ใช้สต็อก", icon: <ImagePlus size={16} strokeWidth={1.6} />, beta: true },
  { value: "kie-video", title: "วิดีโอ AI", desc: "เร็ว ๆ นี้", icon: <Sparkles size={16} strokeWidth={1.6} />, beta: true, comingSoon: true },
  { value: "automix", title: "AutoMix", desc: "วิดีโอสต็อก + ภาพสต็อก + AI", icon: <Shuffle size={16} strokeWidth={1.6} />, beta: true },
  // HERO-42/44. Listed last and described plainly: this is the right answer for
  // creators who add their own visuals, not a peer of the B-roll sources. It contacts
  // no provider and spends no AI image credit; the windows stay empty in the editor
  // and unfilled ones show the brand background.
  { value: "none", title: FILL_YOURSELF_TITLE, desc: FILL_YOURSELF_DESC, icon: <Type size={16} strokeWidth={1.6} /> },
];

function fmtTime(sec: number) {
  const m = Math.floor(sec / 60);
  const s = Math.round(sec % 60);
  return `${m}:${String(s).padStart(2, "0")}`;
}

function starterRemaining(p: V2Project): number | null {
  return p.starterAiImageAllowance?.eligible
    ? p.starterAiImageAllowance.remainingImages
    : null;
}

function heroDefaultImageCount(p: V2Project, durationSec = 0): number {
  const defaultCount = heroDefaultTargetClipCount(0, starterRemaining(p));
  return p.mode === "upload" && durationSec > 0
    ? estimatedCutawayPieceCount(defaultCount, durationSec * 1_000)
    : defaultCount;
}

function heroCardFundingLine(p: V2Project, durationSec: number): string {
  const count = heroImageCardCount({
    durationSec,
    targetClipCount: p.targetClipCount,
    selected: p.brollSource === "kie-image",
    countTouched: p.heroCountTouched,
    starterRemaining: starterRemaining(p),
    upload: p.mode === "upload",
  });
  const automatic = p.targetClipCount <= 0 && (p.brollSource === "kie-image" || p.heroCountTouched);
  return `${imageFundingLine(p, count, automatic)} · ดูยอดหลังหักภาพที่ใช้ซ้ำก่อนสร้าง`;
}

function durationSafeTargetClipCount(p: V2Project, durationSec: number, requested: number): number {
  return p.mode === "upload" && durationSec > 0
    ? effectiveManualCutawayPieceCount(requested, durationSec * 1_000)
    : requested;
}

function imageFundingLine(p: V2Project, requested: number, approximate = false): string {
  const remaining = starterRemaining(p);
  if (remaining === null) {
    return `${approximate ? "~" : ""}${requested} รูป × ${HERO_AI_IMAGE_CREDITS} เครดิต = ${approximate ? "~" : ""}${requested * HERO_AI_IMAGE_CREDITS} เครดิต`;
  }
  const admitted = Math.min(requested, remaining);
  const density = admitted < requested ? ` · ลดความถี่จากแผน ${requested} รูป` : "";
  return `${approximate ? "~" : ""}${admitted} ภาพจากสิทธิ์ทดลอง · เหลือ ${remaining}/${p.starterAiImageAllowance?.limitImages ?? 8}${density}`;
}

export function Step2Elements({
  p,
  onRender,
  onOpenStyleDrawer,
  firstClipPath = false,
}: {
  p: V2Project;
  onRender: () => Promise<void>;
  onOpenStyleDrawer?: (mode?: "all_new" | "clip_style" | "motion_insert") => void;
  firstClipPath?: boolean;
}) {
  const stepTwoContentRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const content = stepTwoContentRef.current;
    if (!content) return;

    // Brand access and the library load asynchronously. Without this reset and
    // `overflow-anchor: none` below, Chromium preserves the B-roll card as its
    // scroll anchor when BrandVisualSelector is inserted above it. The selector
    // then exists and completes its preflight, but is silently pushed just above
    // the viewport on every reload. Keep Step 2 at its actual beginning instead.
    content.scrollTop = 0;
    const frame = window.requestAnimationFrame(() => {
      content.scrollTop = 0;
    });
    return () => window.cancelAnimationFrame(frame);
  }, []);
  const bgm = useBgm();
  // #301 — the deterministic plan × voice-provider rule the create route enforces.
  // Computed here so the picker, the inline notice, and the server all say the same thing.
  const [voicePlanUpgradeOpen, setVoicePlanUpgradeOpen] = useState(false);
  const voicePlanViolation = useMemo(
    () => voiceProviderPlanViolation("elevenlabs", p.plan ?? "FREE"),
    [p.plan],
  );
  const scriptEstSec = useMemo(() => estimateClipSecV2(p.script, p.ttsSpeed), [p.script, p.ttsSpeed]);
  const fullAvatarDurationWarning = useMemo(
    () => avatarFullDurationViolation({
      mode: p.mode === "script" && p.useAvatar ? p.avatarMode : null,
      durationSec: scriptEstSec,
    }),
    [p.avatarMode, p.mode, p.useAvatar, scriptEstSec],
  );
  const hasUploadDuration = p.mode === "upload" && p.clipDurationSec > 0;
  const displaySec = hasUploadDuration ? p.clipDurationSec : scriptEstSec;
  const displayMin = displaySec > 0 ? minutesFromSeconds(displaySec) : 0;
  // Hero AI Image: fresh selection defaults to 8 images and clamps to the
  // remaining Starter AI Image Allowance for never-paid accounts, plus the
  // "อัตโนมัติ" projected count — the SAME window-based estimate buildReceipt uses (an
  // all-AI preset over the same estimated duration), so this screen's numbers never
  // drift from what the Render Receipt discloses right before render.
  const heroDefaultN = heroDefaultImageCount(p, displaySec);
  const uploadCutawayLimit = p.mode === "upload" && hasUploadDuration
    ? cutawayPieceLimit(displaySec * 1_000)
    : 60;
  const heroAutoProjectedCount = useMemo(
    () => estimateAutoMixAiImageCount(displaySec, { video: 0, photo: 0, ai: 1 }),
    [displaySec],
  );
  const heroHoldSec = useMemo(
    () => heroHoldLengthSec(p.mode === "upload" ? displaySec / 2 : displaySec, p.targetClipCount),
    [displaySec, p.mode, p.targetClipCount],
  );
  const brollCountLabel = p.brollSource === "kie-image"
    ? "จำนวนภาพ AI:"
    : p.brollSource === "automix"
      ? "จำนวน B-roll รวม:"
      : "จำนวนคลิปบีโรล:";
  const activeMotionThemeLabel = p.motionThemeId
    ? MOTION_THEME_SHORT_LABEL[p.motionThemeId]
    : null;
  const customerBrollLabel = p.motionThemeId
    ? `Motion B-Roll · ${activeMotionThemeLabel}`
    : p.brollSource === "kie-image"
      ? "Hero AI Image"
      : p.brollSource === "automix"
        ? `AutoMix · ${MIX_PRESET_LABEL[p.mixPreset]}`
        : p.brollSource === "none"
          ? FILL_YOURSELF_TITLE
          : "สต็อกฟรี";
  const geminiVoice = resolveGeminiVoice(p.geminiVoiceName);
  // ชื่อเสียง ElevenLabs ที่ตรงกับ voiceId ปัจจุบัน (โชว์ชื่อแทน ID เมื่อ resolve ได้)
  const elevenVoice = p.voiceEngine === "elevenlabs"
    ? p.elevenVoices?.find(v => v.voice_id === p.voiceId.trim())
    : undefined;
  const omniVoice = p.voiceEngine === "omnivoice"
    ? p.omniVoices?.find(v => v.voice_id === p.omniVoiceId)
    : undefined;
  const heroVoiceVisible = HERO_VOICE_TEASER_VISIBLE || OMNIVOICE_UI_ENABLED || p.voiceEngine === "omnivoice";
  const [submitting, setSubmitting] = useState(false);
  const [brandPreflightStatus, setBrandPreflightStatus] = useState<BrandVisualPreflightStatus>("idle");
  const [brandPolicyWarnings, setBrandPolicyWarnings] = useState<SceneContentPolicyWarning[]>([]);
  const [brandSelectionBlocked, setBrandSelectionBlocked] = useState(false);
  const [brandPendingConfirmation, setBrandPendingConfirmation] = useState<BrandVisualPendingConfirmation | null>(null);
  // R7: gates readiness for an AI-image brollSource — only reachable once the
  // pin/account is ADMITTED, so this reads the admitted predicate, not the
  // bare pin. Motion B-Roll generates procedural 60fps graphics (0 AI credits) so
  // it never blocks on AI image preflight.
  const requiresBrandPreflight = !p.motionThemeId
    && (p.brandVisualAllowed || p.hasAdmittedVisualPin)
    && p.mode !== "upload"
    && (
      p.brollSource === "kie-image"
      || (p.brollSource === "automix" && p.mixPreset !== "free")
    );
  const brandPreflightBlocked = requiresBrandPreflight && brandPreflightStatus !== "ready";
  // Render acceptance is not a second setup gate. The durable worker waits for
  // this plan and fails before image funding if the existing analyzer attempts
  // are exhausted.
  const brandRenderBlocked = brandSelectionBlocked;
  const [savingDefault, setSavingDefault] = useState<"voice" | "avatar" | null>(null);
  const [musicLibOpen, setMusicLibOpen] = useState(false);
  const avatarLib = useHeygenAvatars();
  const [avatarPickerOpen, setAvatarPickerOpen] = useState(false);
  const selectedAvatarLook = avatarLib.avatars.find((avatar) => avatar.avatar_id === p.avatarId);
  const supportedAvatarEngines = selectedAvatarLook?.supported_api_engines;
  const displayedAvatarEngine = p.avatarEngine === "" ? null : p.avatarEngine ?? "avatar_iii";
  const step2TelemetryKeyRef = useRef("");
  useEffect(() => {
    if (p.mode !== "upload" || !hasUploadDuration || p.targetClipCount <= 0) return;
    const durationSafeCount = effectiveManualCutawayPieceCount(
      p.targetClipCount,
      displaySec * 1_000,
    );
    if (durationSafeCount !== p.targetClipCount) p.setTargetClipCount(durationSafeCount);
  }, [displaySec, hasUploadDuration, p.mode, p.setTargetClipCount, p.targetClipCount]);
  useEffect(() => {
    const measurableCohort = p.brandVisualCohort === "rollout-wait"
      || p.brandVisualCohort === "treatment-10"
      || p.brandVisualCohort === "treatment-50"
      || p.brandVisualCohort === "treatment-100";
    if (!p.projectReady || !p.projectId || !measurableCohort) return;
    const key = `${p.projectId}:${p.brandVisualCohort}`;
    if (step2TelemetryKeyRef.current === key) return;
    step2TelemetryKeyRef.current = key;
    trackEvent("editor_step2_reached", {
      step: "editor.step2",
      status: "viewed",
      properties: {
        projectId: p.projectId,
        cohort: p.brandVisualCohort,
        bucket: p.brandVisualRolloutBucket,
      },
    });
  }, [p.brandVisualCohort, p.brandVisualRolloutBucket, p.projectId, p.projectReady]);
  const openAvatarPicker = () => { setAvatarPickerOpen(true); avatarLib.load(); };
  // Prime the avatar list as soon as avatar mode is on, so it's ready by the time the user
  // opens the picker. load() is idempotent (no-op once loaded/loading) → never double-fetches.
  useEffect(() => { if (p.useAvatar) avatarLib.load(); }, [p.useAvatar]); // eslint-disable-line react-hooks/exhaustive-deps
  // chips = 6 เพลงแรกของระบบ · ถ้าเพลงที่เลือกไม่อยู่ในนั้น (ระบบตัวท้าย ๆ / ของผู้ใช้) เอามาโชว์หน้าสุด
  const baseChips = bgm.systemTracks.slice(0, 6).map((t) => ({ ...t, kind: "system" as const }));
  const selectedTrack = p.musicTrack
    ? (p.musicTrackKind === "user"
        ? bgm.userTracks.find((t) => t.filename === p.musicTrack)
        : bgm.systemTracks.find((t) => t.filename === p.musicTrack))
    : null;
  const selectedInChips = p.musicTrackKind === "system" && baseChips.some((t) => t.filename === p.musicTrack);
  const chipTracks = selectedTrack && !selectedInChips
    ? [{ id: selectedTrack.id, title: selectedTrack.title, filename: selectedTrack.filename, kind: p.musicTrackKind }, ...baseChips.slice(0, 5)]
    : baseChips;

  async function handleRender() {
    if (submitting || brandRenderBlocked) return;
    setSubmitting(true);
    try { await onRender(); } finally { setSubmitting(false); }
  }

  async function saveVoiceDefault() {
    if (!p.voiceId.trim() || savingDefault) return;
    setSavingDefault("voice");
    try {
      await p.saveAccountVideoDefaults({
        elevenlabsVoiceId: p.voiceId,
        ttsProvider: p.voiceEngine,
        geminiVoiceName: geminiVoice.id,
      });
      toast.success("บันทึกเสียงเริ่มต้นแล้ว — โปรเจกต์ใหม่จะใช้เสียงนี้");
    } catch {
      toast.error("บันทึกเสียงเริ่มต้นไม่สำเร็จ กรุณาลองอีกครั้ง");
    } finally {
      setSavingDefault(null);
    }
  }

  async function saveAvatarDefault() {
    if (!p.avatarId.trim() || savingDefault) return;
    setSavingDefault("avatar");
    try {
      await p.saveAccountVideoDefaults({ heygenAvatarId: p.avatarId });
      toast.success("บันทึกอวตารเริ่มต้นแล้ว — โปรเจกต์ใหม่จะใช้อวตารนี้");
    } catch {
      toast.error("บันทึกอวตารเริ่มต้นไม่สำเร็จ กรุณาลองอีกครั้ง");
    } finally {
      setSavingDefault(null);
    }
  }

  const effectiveTemplatePackId: ActiveStylePackId | null = p.templateId
    ?? (p.projectStylePack?.packId && isActiveStylePackId(p.projectStylePack.packId)
      ? p.projectStylePack.packId
      : null);
  const selectedBrollTemplatePack = effectiveTemplatePackId
    ? stylePack(effectiveTemplatePackId)
    : null;

  const autoExportToggle = (firstClipPath || Boolean(p.autoExportAfterPreview)) ? (
    <label
      data-testid="step2-auto-export-after-preview-toggle"
      className="flex cursor-pointer items-start gap-2 rounded-lg px-2.5 py-2"
      style={{
        fontSize: 11,
        lineHeight: 1.5,
        color: color.textSecondary,
        background: "rgba(139,92,246,.06)",
        border: `1px solid ${color.cardBorder}`,
      }}
    >
      <input
        type="checkbox"
        checked={Boolean(p.autoExportAfterPreview)}
        onChange={(e) => p.setAutoExportAfterPreview?.(e.target.checked)}
        className="mt-0.5 accent-violet-500"
      />
      <span>ฝังซับและเตรียมไฟล์ดาวน์โหลดอัตโนมัติเมื่อพรีวิวเสร็จ (แก้ซับฟรีทีหลังได้)</span>
    </label>
  ) : null;

  // CTA เดียว — ใช้ทั้งใน rail (desktop) และ sticky footer (mobile), ไม่ให้ logic แยกกัน
  const primaryCta = (
    <BtnPrimary
      className="w-full"
      onClick={() => void handleRender()}
      disabled={submitting || brandRenderBlocked}
      style={submitting || brandRenderBlocked ? { opacity: 0.6, cursor: submitting ? "wait" : "not-allowed" } : undefined}
    >
      {submitting
        ? "กำลังส่งงาน…"
        : brandSelectionBlocked
          ? "ตั้งค่า Brand ให้เสร็จก่อน"
          : "เรนเดอร์วิดีโอ"}
    </BtnPrimary>
  );

  return (
    <>
    <div className="flex min-h-0 flex-1 max-lg:flex-col max-lg:overflow-y-auto">
      {/* ── เนื้อหาซ้าย: 4 กลุ่ม ── */}
      <div
        ref={stepTwoContentRef}
        className="flex min-w-0 flex-1 flex-col gap-6 lg:overflow-y-auto max-lg:overflow-visible px-7 py-6"
        style={{ overflowAnchor: "none" }}
      >
        {/* ย้อนกลับ = คลิก step pill บน topbar (ตัดปุ่มเล็กซ้ำซ้อนออก 07-03) */}

        <BrandVisualSelector
          p={p}
          onPreflightStatusChange={setBrandPreflightStatus}
          onPolicyWarningsChange={setBrandPolicyWarnings}
          onSelectionBlockedChange={setBrandSelectionBlocked}
          onPendingConfirmationChange={setBrandPendingConfirmation}
        />

        {/* 1 · บีโรล */}
        <Group title="บีโรล" desc="ภาพประกอบที่สลับทุก 3–5 วิ ระหว่างเสียงพูด">
          {/* Step 1-of-B-roll: เลือกสไตล์ภาพ & เทมเพลตคลิป (1 คลิก) ก่อนเลือกแหล่ง B-roll */}
          <div className="flex flex-col gap-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-col gap-0.5">
                <span style={{ font: `600 12px ${font.heading}`, color: color.text }}>
                  เลือกสไตล์ภาพ & เทมเพลตคลิป (1 คลิก)
                </span>
                <span style={{ fontSize: 11, color: color.textFaint }}>
                  ปรับโทนฟุตเทจ แนวภาพ AI ซับไตเติล พาดหัว จังหวะตัดภาพ และเพลงประกอบให้เข้าชุดกันอัตโนมัติ
                </span>
              </div>
              <div className="flex items-center gap-2">
                {onOpenStyleDrawer ? (
                  <button
                    type="button"
                    onClick={() => onOpenStyleDrawer("motion_insert")}
                    style={{
                      fontSize: 11,
                      fontWeight: 600,
                      color: color.primary300,
                      background: "rgba(139,92,246,.12)",
                      border: `1px solid ${color.selectedBorder}`,
                      borderRadius: 8,
                      cursor: "pointer",
                      padding: "3px 9px",
                    }}
                  >
                    เปิดคลังสไตล์ & โมชัน
                  </button>
                ) : null}
                {effectiveTemplatePackId ? (
                  <button
                    type="button"
                    onClick={() => {
                      p.selectVideoTemplate(null);
                      toast("ล้างสไตล์แล้ว — ระบบจะเลือกตามเนื้อหาให้อัตโนมัติ");
                    }}
                    style={{
                      fontSize: 11,
                      color: color.link,
                      background: "none",
                      border: "none",
                      cursor: "pointer",
                      padding: 0,
                    }}
                  >
                    ล้างสไตล์ (ให้อัตโนมัติตามเนื้อหา)
                  </button>
                ) : null}
              </div>
            </div>
            <div className="flex gap-2 overflow-x-auto pb-1">
              {activeStylePacks().map((pack) => {
                const active = effectiveTemplatePackId === pack.id;
                const formatBadge = visualFormatThaiLabel(pack.visualFormatId);
                return (
                  <button
                    key={pack.id}
                    type="button"
                    data-broll-template-id={pack.id}
                    aria-pressed={active}
                    onClick={() => {
                      const next = active ? null : pack.id;
                      p.selectVideoTemplate(next);
                      if (next) toast.success(`เลือกสไตล์ "${pack.thaiLabel}" แล้ว`);
                      else toast("ล้างสไตล์แล้ว — ระบบจะเลือกตามเนื้อหาให้อัตโนมัติ");
                    }}
                    className="flex min-w-[184px] max-w-[216px] shrink-0 flex-col items-start gap-1.5 text-left"
                    style={{
                      borderRadius: radius.card,
                      padding: "9px 11px",
                      background: active ? color.selectedBg : color.cardBg,
                      border: `1px solid ${active ? color.selectedBorder : color.cardBorder}`,
                      cursor: "pointer",
                      transition: "all 150ms ease",
                    }}
                  >
                    <div className="flex w-full items-center justify-between gap-1.5">
                      <span className="truncate" style={{ font: `600 12px ${font.heading}`, color: color.text }}>
                        {pack.thaiLabel}
                      </span>
                      <span className="flex shrink-0 items-center gap-1" aria-hidden="true">
                        {pack.palette.map((hex, idx) => (
                          <span
                            key={`${pack.id}-${idx}`}
                            style={{
                              width: 7,
                              height: 7,
                              borderRadius: 999,
                              background: hex,
                              border: "1px solid rgba(255,255,255,.22)",
                            }}
                          />
                        ))}
                      </span>
                    </div>
                    <span
                      className="inline-flex max-w-full items-center truncate rounded-md px-1.5 py-0.5"
                      style={{
                        fontSize: 10,
                        fontWeight: 500,
                        color: active ? color.primary300 : color.infoText,
                        background: active ? "rgba(124,92,255,.18)" : "rgba(56,189,248,.10)",
                        border: `1px solid ${active ? "rgba(167,139,250,.32)" : "rgba(56,189,248,.22)"}`,
                      }}
                    >
                      {formatBadge}
                    </span>
                    <span
                      className="w-full truncate"
                      style={{ fontSize: 10.5, color: active ? color.primary300 : color.textFaint }}
                    >
                      {active ? `กำลังใช้ · ${pack.tagline}` : pack.tagline}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex flex-col gap-1 pt-1">
            <span style={{ font: `600 12px ${font.heading}`, color: color.text }}>
              เลือกแหล่งภาพ B-roll (ทำงานตามสไตล์ที่เลือกด้านบน)
            </span>
            <p style={{ fontSize: 12, color: color.textSecondary, lineHeight: 1.6 }}>
              {p.motionThemeId
                ? `สร้างฉาก Motion B-Roll 60fps ธีม "${activeMotionThemeLabel}" คุมสีตามแบรนด์ทุกเฟรม (ฟรี · 0 เครดิต AI) พร้อมซับและเสียงประกอบเข้าชุด`
                : selectedBrollTemplatePack
                  ? p.brollSource === "kie-image"
                    ? `สร้างภาพ Hero AI Image ทุกฉากในแนว "${visualFormatThaiLabel(selectedBrollTemplatePack.visualFormatId)} · ${selectedBrollTemplatePack.thaiLabel}" พร้อมแพน/ซูมและซับเข้าชุด · ดูจำนวนภาพและค่าใช้จ่ายก่อนเริ่มสร้าง`
                    : p.brollSource === "stock"
                      ? `คัดวิดีโอสต็อกฟรีตามโทน "${selectedBrollTemplatePack.thaiLabel}" + ตัดฉากแบบ${selectedBrollTemplatePack.brollTransition === "cut" ? "ตัดชน" : "ละลายภาพ"} พร้อมซับและพาดหัวเข้าชุด`
                      : p.brollSource === "automix"
                        ? `ผสมวิดีโอสต็อกโทน "${selectedBrollTemplatePack.thaiLabel}" กับภาพ AI แนว "${visualFormatThaiLabel(selectedBrollTemplatePack.visualFormatId)}" ตามสัดส่วนที่เลือก`
                        : p.brollSource === "none"
                          ? `เว้นช่อง B-roll ไว้เติมคลิปหรือภาพเองทีละช่วงหลังเรนเดอร์ โดยยังใช้ซับ พาดหัว และเพลงตามสไตล์ "${selectedBrollTemplatePack.thaiLabel}"`
                          : "วิดีโอ AI เคลื่อนไหวตามฉากที่เลือก"
                  : p.brollSource === "kie-image"
                    ? "สร้างภาพใหม่ตามเนื้อหาและสไตล์ Brand ที่เลือก แล้วแพนและซูมภาพประกอบเสียงบรรยาย · ดูจำนวนภาพและค่าใช้จ่ายก่อนเริ่มสร้าง"
                    : p.brollSource === "stock"
                      ? "เลือกวิดีโอที่มีอยู่แล้วจากคลังสต็อกตามเนื้อหาและโทน หากต้องการสร้างภาพตามสไตล์ Brand ให้เลือก Hero AI Image"
                      : p.brollSource === "automix" ? "AutoMix ผสมสต็อกกับภาพ AI ตามสัดส่วนที่เลือก" : p.brollSource === "none" ? FILL_YOURSELF_DESC : "วิดีโอ AI เคลื่อนไหวตามฉากที่เลือก"}
            </p>
          </div>
          {/* Customers see the product choices by their public names. Internal admins keep
              the raw beta controls (including the unreleased AI-video source). */}
          {p.isAdmin ? (
          <div className="flex flex-col gap-3">
          <div className="grid grid-cols-2 gap-2.5 lg:grid-cols-3">
            <button
              type="button"
              data-broll-motion-card="true"
              aria-pressed={Boolean(p.motionThemeId)}
              onClick={() => {
                p.setMotionThemeId(p.motionThemeId ?? "apple-bento-glass");
                if (p.brollSource !== "stock") p.setBrollSource("stock");
              }}
              className="relative flex flex-col items-start gap-2 text-left"
              style={{
                borderRadius: radius.card, padding: "12px 14px",
                background: p.motionThemeId ? color.selectedBg : color.cardBg,
                border: `1px solid ${p.motionThemeId ? color.selectedBorder : color.cardBorder}`,
                cursor: "pointer",
                transition: "all 150ms ease",
              }}
            >
              <span className="absolute right-2.5 top-2 rounded-full px-1.5" style={{ fontSize: 9.5, color: color.primary300, border: `1px solid ${color.selectedBorder}`, fontWeight: 500 }}>ฟรี · 0 เครดิต</span>
              <IconTile size={32}><Wand2 size={16} strokeWidth={1.6} /></IconTile>
              <span className="flex flex-col">
                <span style={{ font: `500 12.5px ${font.heading}`, color: color.text }}>Motion B-Roll</span>
                <span style={{ fontSize: 10.5, color: color.textFaint }}>กราฟิก 60fps คุมสีแบรนด์ · 6 ธีม</span>
              </span>
            </button>
            {BROLL_OPTIONS.map((o) => {
              // Beta = admin เสมอ · paid (managed-kie) ปลดล็อกภาพ AI/AutoMix · วิดีโอ AI (comingSoon) ยังไม่เปิดให้ใคร
              const locked = o.comingSoon || (o.beta && !p.isAdmin && !p.isPaidManagedKie);
              // Keep the card in sync with the active count, including automatic mode.
              const desc = o.value === "kie-image"
                ? `${o.desc} · ${heroCardFundingLine(p, displaySec)}`
                : o.desc;
              const selected = !p.motionThemeId && p.brollSource === o.value;
              return (
                <button
                  key={o.value}
                  disabled={locked}
                  onClick={() => {
                    if (locked) return;
                    if (p.motionThemeId) p.setMotionThemeId(null);
                    if (p.brollSource === o.value) return;
                    p.setBrollSource(o.value);
                    // The funding-aware default only applies while the user hasn't touched the count
                    // control themselves — otherwise re-selecting Hero AI Image after
                    // switching away would clobber an explicit "อัตโนมัติ" (0) choice.
                    if (o.value === "kie-image" && !p.heroCountTouched) {
                      const requested = heroDefaultTargetClipCount(p.targetClipCount, starterRemaining(p));
                      p.setTargetClipCount(durationSafeTargetClipCount(p, displaySec, requested));
                    }
                  }}
                  className="relative flex flex-col items-start gap-2 text-left"
                  style={{
                    borderRadius: radius.card, padding: "12px 14px",
                    background: selected ? color.selectedBg : color.cardBg,
                    border: `1px solid ${selected ? color.selectedBorder : color.cardBorder}`,
                    cursor: locked ? "not-allowed" : "pointer",
                    opacity: locked ? 0.55 : 1,
                    transition: "all 150ms ease",
                  }}
                >
                  {o.badge && (
                    <span className="absolute right-2.5 top-2" style={{ fontSize: 10, color: color.primary300, fontWeight: 500 }}>{o.badge}</span>
                  )}
                  {o.beta && (
                    <span className="absolute right-2.5 top-2 rounded-full px-1.5" style={{ fontSize: 9.5, color: color.warning, border: `1px solid rgba(251,191,36,.35)` }}>Beta</span>
                  )}
                  <IconTile size={32}>{o.icon}</IconTile>
                  <span className="flex flex-col">
                    <span style={{ font: `500 12.5px ${font.heading}`, color: color.text }}>{o.title}</span>
                    <span style={{ fontSize: 10.5, color: color.textFaint }}>{desc}</span>
                  </span>
                </button>
              );
            })}
          </div>
          {p.motionThemeId ? <MotionBrollQuickPicker p={p} /> : null}
          </div>
          ) : (
            <CustomerBrollSourceButtons p={p} durationSec={displaySec} />
          )}
          {/* UX (c) of #297 — asked ONCE the first export exists, never on day one.
              `managedStockKeyHint` is server-computed: MANAGED_STOCK on, this account
              eligible (ANY plan with no stock key of its own since the 2026-08-26
              amendment), and it already has a completed video. Flag off → always
              false → nothing renders. */}
          {p.managedStockKeyHint && p.brollSource !== "kie-image" && (
            <p style={{ fontSize: 10.5, color: color.textFaint, lineHeight: 1.6 }}>
              {MANAGED_STOCK_BROLL_HINT_LEAD} ·{" "}
              <a
                href={MANAGED_STOCK_BROLL_HINT_HREF}
                style={{ color: color.primary300, textDecoration: "underline" }}
              >
                {MANAGED_STOCK_BROLL_HINT_CTA}
              </a>
            </p>
          )}
          <Advanced note="สลับคลิป/แก้จังหวะรายช่วง (มากับ timeline)">
            <div className="flex flex-col gap-3">
              <div className="flex items-center gap-2" style={{ fontSize: 11.5, color: color.textSecondary }}>
                <span>{brollCountLabel}</span>
                <Segmented
                  value={p.targetClipCount > 0 ? "custom" : "auto"}
                  ariaLabel={brollCountLabel}
                  onChange={(v) => {
                    // Any direct interaction with this control is an explicit user choice
                    // (including picking "อัตโนมัติ") — stop the Hero default-8 from ever
                    // overriding it again this session (fast-follow fix, see p.heroCountTouched).
                    p.setHeroCountTouched(true);
                    if (v === "custom" && p.mode === "upload" && hasUploadDuration && uploadCutawayLimit === 0) {
                      p.setTargetClipCount(0);
                      toast("คลิปสั้นกว่า 10 วินาที ระบบจะใช้คลิปต้นฉบับโดยไม่แทรก B-roll");
                      return;
                    }
                    p.setTargetClipCount(v === "auto" ? 0 : Math.max(1, p.targetClipCount || heroDefaultN));
                  }}
                  options={p.brollSource === "kie-image"
                    ? [
                        { value: "auto", label: `อัตโนมัติ (1 รูป/ช่วง ≈ ${heroAutoProjectedCount} รูป)` },
                        { value: "custom", label: "กำหนดจำนวนรูป (แนะนำ)" },
                      ]
                    : [{ value: "auto", label: "Auto" }, { value: "custom", label: "กำหนดเอง" }]}
                />
                {p.targetClipCount > 0 && (
                  <input
                    type="number" min={1} max={Math.max(1, uploadCutawayLimit)} value={p.targetClipCount}
                    aria-label={brollCountLabel}
                    onChange={(e) => {
                      p.setHeroCountTouched(true);
                      p.setTargetClipCount(Math.max(
                        1,
                        Math.min(Math.max(1, uploadCutawayLimit), Number(e.target.value) || 1),
                      ));
                    }}
                    className="w-[64px]"
                    style={{ padding: "6px 8px", borderRadius: radius.control, fontSize: 12, background: "rgba(255,255,255,.05)", border: "1px solid rgba(255,255,255,.10)", color: color.text }}
                  />
                )}
              </div>
              {p.targetClipCount > 0 && (
                <span style={{ fontSize: 10.5, color: color.textFaint, lineHeight: 1.6 }}>
                  {p.brollSource === "kie-image"
                    // Total-price disclosure (Task 5 item 3) — every hero count/price hint
                    // shows the TOTAL (n × HERO_AI_IMAGE_CREDITS), never a bare count.
                    ? `${imageFundingLine(p, p.targetClipCount)} · ไม่ใช้วิดีโอหรือภาพสต็อก`
                    : p.brollSource === "automix"
                      ? `สร้าง B-roll รวม ${p.targetClipCount} ชิ้น โดยผสมวิดีโอสต็อก ภาพสต็อก และภาพ AI`
                      : `ใช้ B-roll สต็อกรวม ${p.targetClipCount} ชิ้น`}
                </span>
              )}
              {p.targetClipCount > 0 && p.brollSource === "kie-image" && (
                <span style={{ fontSize: 10.5, color: color.textFaint, lineHeight: 1.6 }}>
                  {/* Hold-length hint (Task 5 item 6) — warn when few images must cover a
                      long clip, so a budget-safe default doesn't quietly look static. */}
                  รูปละ ~{heroHoldSec} วิ{heroHoldSec > 12 ? " (ภาพค้างนาน — เพิ่มจำนวนรูปช่วยให้คลิปดูมีชีวิตขึ้น)" : ""}
                </span>
              )}
              {p.mode === "upload" && hasUploadDuration && (
                <span style={{ fontSize: 10.5, color: uploadCutawayLimit === 0 ? color.warning : color.textFaint, lineHeight: 1.6 }}>
                  {uploadCutawayLimit === 0
                    ? "คลิปสั้นกว่า 10 วินาที — ใช้คลิปต้นฉบับโดยไม่แทรก B-roll"
                    : `คลิปนี้รองรับสูงสุด ${uploadCutawayLimit} ช่วง เพื่อให้ B-roll แต่ละช่วงยาวอย่างน้อย 3 วิ`}
                </span>
              )}
              {p.targetClipCount === 0 && p.brollSource === "kie-image" && (
                <span style={{ fontSize: 10.5, color: color.textFaint, lineHeight: 1.6 }}>
                  {imageFundingLine(p, heroAutoProjectedCount, true)}
                </span>
              )}
              <div className="flex flex-col gap-1.5">
                <span style={{ fontSize: 11, color: color.textFaint }}>คนและสถานที่</span>
                <Segmented
                  value={p.brollRegionPreference}
                  ariaLabel="คนและสถานที่"
                  onChange={(v) => p.setBrollRegionPreference(v as BrollRegionPreference)}
                  options={BROLL_REGION_OPTIONS}
                  style={{ display: "flex", flexWrap: "wrap", width: "fit-content", maxWidth: "100%" }}
                />
                <span style={{ fontSize: 10.5, color: color.textFaint, lineHeight: 1.6 }}>
                  {p.brollSource === "kie-image"
                    ? "กำหนดบริบทของคนและสถานที่ โดยไม่เปลี่ยนสไตล์ Brand Visual"
                    : p.brollSource === "automix"
                      ? "ใช้บริบทเดียวกันกับทั้งภาพ AI และฟุตเทจสต็อก"
                      : "ช่วยค้นหาฟุตเทจที่ตรงกับบริบทของเนื้อหา"}
                </span>
                {brandPolicyWarnings.length > 0 && (
                  <span
                    role="status"
                    style={{ fontSize: 10.5, color: color.warning, lineHeight: 1.6 }}
                  >
                    {brandPolicyWarnings.length === 1
                      ? brandPolicyWarnings[0].message
                      : `เนื้อหาระบุสถานที่หรือวัฒนธรรมชัดเจน ${brandPolicyWarnings.length} ฉาก ระบบจะคงตามเนื้อหาเดิม`}
                  </span>
                )}
              </div>
              {p.brollSource === "kie-image" ? (
                <div className="flex flex-col gap-1.5">
                  <span style={{ fontSize: 11, color: color.textFaint }}>สไตล์ภาพ</span>
                  <span style={{ fontSize: 10.5, color: color.textFaint, lineHeight: 1.6 }}>
                    ใช้ Brand Visual ที่เลือกด้านบนเพียงจุดเดียว
                  </span>
                </div>
              ) : (
                /* ADR 0057: the footage style is no longer a separate menu here —
                   it comes from the brand's pinned style, so this line only
                   reports what is already in force. */
                <div className="flex flex-col gap-1.5">
                  <span style={{ fontSize: 10.5, color: color.textFaint, lineHeight: 1.6 }}>
                    {p.projectStylePack
                      ? `สไตล์ฟุตเทจ: ${p.projectStylePack.thaiLabel} · ${p.projectStylePack.source === "project" ? "จากคลิปนี้" : "จากแบรนด์"}`
                      : "สไตล์ฟุตเทจ: ตามเนื้อหา"}
                  </span>
                </div>
              )}
              {p.heroAiImageEligible && p.brollSource === "kie-image" && (
                <div className="flex flex-col gap-1.5">
                  <span style={{ fontSize: 11, color: color.textFaint }}>โมเดล Hero AI Image</span>
                  <div
                    className="w-full max-w-[320px] rounded-md px-3 py-2"
                    style={{ fontSize: 12, background: "rgba(255,255,255,.05)", border: "1px solid rgba(255,255,255,.10)", color: color.text }}
                  >
                    {/* Total-price disclosure (item 3) — same n × HERO_AI_IMAGE_CREDITS total
                        as the hint above, so this box never shows a bare per-image price. */}
                    ภาพ AI คุณภาพสูง · {imageFundingLine(p, p.targetClipCount > 0 ? p.targetClipCount : heroAutoProjectedCount)}
                  </div>
                </div>
              )}
              {(p.isAdmin || p.isPaidManagedKie) && p.brollSource === "automix" && (
                <label className="flex flex-col gap-1.5">
                  <span style={{ fontSize: 11, color: color.textFaint }}>
                    {p.isAdmin ? "โมเดลภาพ AI (Beta)" : "โมเดลภาพ AI (คิดเครดิตต่อภาพ)"}
                  </span>
                  <select
                    // Paid users have no "system default" ("") option, so surface the
                    // priced default (gpt-image-2) when unset — matches the server's coercion.
                    value={p.isAdmin ? p.kieModel : (p.kieModel || "gpt-image-2-text-to-image")}
                    onChange={(e) => p.setKieModel(e.target.value as typeof p.kieModel)}
                    className="w-full max-w-[280px]"
                    style={{ padding: "8px 10px", borderRadius: radius.control, fontSize: 12, background: "rgba(255,255,255,.05)", border: "1px solid rgba(255,255,255,.10)", color: color.text }}
                  >
                    {/* Admins get the "system default" escape hatch + all 8 models;
                        paid users get only the 3 priced models (server coerces anything else). */}
                    {p.isAdmin && <option value="" style={{ background: color.bg1 }}>ค่าเริ่มต้นของระบบ</option>}
                    {(p.isAdmin ? KIE_IMAGE_MODEL_OPTIONS : PRICED_KIE_MODEL_OPTIONS).map((m) => (
                      <option key={m.value} value={m.value} style={{ background: color.bg1 }}>{m.label}</option>
                    ))}
                  </select>
                </label>
              )}
              {p.isAdmin && p.brollSource === "automix" && (
                <div className="flex flex-col gap-1.5">
                  <span style={{ fontSize: 11, color: color.textFaint }}>แหล่งภาพ Auto Mix (Beta)</span>
                  <div className="flex flex-wrap gap-x-3 gap-y-1.5">
                    {AUTO_MIX_PROVIDER_OPTIONS.map((o) => (
                      <label key={o.value} className="flex cursor-pointer items-center gap-1.5" style={{ fontSize: 11, color: color.textSecondary }}>
                        <input
                          type="checkbox"
                          checked={p.autoMixProviders.includes(o.value)}
                          onChange={(e) => p.setAutoMixProviders(
                            e.target.checked
                              ? [...p.autoMixProviders, o.value]
                              : p.autoMixProviders.filter((x) => x !== o.value),
                          )}
                          style={{ accentColor: color.primary500 }}
                        />
                        {o.label}
                      </label>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </Advanced>
        </Group>

        {/* โหมดอัปคลิปเอง: เสียงพูดมาจากคลิป แต่ยังเลือกเพลงประกอบได้ */}
        {p.mode === "upload" && (
          <div className="px-3 py-2.5" style={{ borderRadius: radius.card, border: `1px dashed rgba(255,255,255,.14)`, fontSize: 11.5, color: color.textFaint, lineHeight: 1.7 }}>
            โหมดใช้คลิปของคุณ: เสียงพูดมาจากคลิปโดยตรง — เลือกเพลงประกอบด้านล่างได้ ระบบจะข้ามเฉพาะเสียงพากย์และอวตาร
          </div>
        )}

        {/* 2 · เสียงพากย์ */}
        {p.mode !== "upload" && (
        <Group title="เสียงพากย์" desc="เสียง AI อ่านสคริปต์ของคุณ">
          <NarrationTargetNotice
            text={cleanForCount(p.script)}
            targetSec={p.scriptTargetDurationSec}
            voiceEngine={p.useAvatar ? "avatar" : p.voiceEngine}
            voiceName={geminiVoice.id}
          />
          <Segmented<V2VoiceEngine>
            value={p.voiceEngine}
            onChange={(engine) => {
              // #301 — a FREE account picking ElevenLabs used to find out at the TTS step,
              // minutes already reserved. Say it here, with a way out.
              if (voiceProviderPlanViolation(engine, p.plan ?? "FREE")) {
                trackEvent("paywall_shown", { step: "editor.step2", properties: { surface: "editor.voice_provider", feature: "elevenlabs_voice", plan: p.plan ?? "FREE" } });
                setVoicePlanUpgradeOpen(true);
                return;
              }
              p.setVoiceEngine(engine);
            }}
            ariaLabel="ผู้ให้บริการเสียงพากย์"
            optionPadding="6px clamp(7px, 2vw, 14px)"
            style={{ display: "grid", gridTemplateColumns: `repeat(${heroVoiceVisible ? 3 : 2},minmax(0,1fr))`, width: "100%" }}
            options={[
              ...(heroVoiceVisible ? [{
                value: "omnivoice" as const,
                label: HERO_VOICE_NAME,
                badge: p.omniVoiceEnabled ? "แนะนำ · 48 เสียง" : HERO_VOICE_COMING_SOON,
                disabled: !p.omniVoiceEnabled,
                featured: p.omniVoiceEnabled,
                title: p.omniVoiceEnabled ? "เสียงเฉพาะของ Hero AI จำนวน 48 เสียง" : `${HERO_VOICE_NAME} ${HERO_VOICE_COMING_SOON}`,
              }] : []),
              { value: "gemini" as const, label: "Gemini" },
              {
                value: "elevenlabs" as const,
                label: "ElevenLabs",
                ...(voicePlanViolation ? { badge: "Pro", title: voicePlanViolation.message } : {}),
              },
            ]}
          />
          {voicePlanViolation && p.voiceEngine === "elevenlabs" && (
            <Card selected className="flex flex-col gap-2">
              <span style={{ fontSize: 12.5, color: color.text, fontFamily: font.body }}>
                {voicePlanViolation.message}
              </span>
              <span style={{ fontSize: 11.5, color: color.textSecondary }}>
                {voicePlanViolation.userAction}
              </span>
              <span className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => p.setVoiceEngine("gemini")}
                  className="min-h-9 rounded-lg px-3"
                  style={{ fontSize: 12, background: "rgba(255,255,255,.06)", border: "1px solid rgba(255,255,255,.12)", color: color.text }}
                >
                  ใช้เสียง Gemini แทน
                </button>
                <button
                  type="button"
                  onClick={() => setVoicePlanUpgradeOpen(true)}
                  className="min-h-9 rounded-lg px-3"
                  style={{ fontSize: 12, background: "linear-gradient(135deg,#8B5CF6,#6D28D9)", color: "#fff" }}
                >
                  อัปเกรดเป็น Pro
                </button>
              </span>
            </Card>
          )}
          <Card
            selected
            className={p.voiceEngine === "omnivoice"
              ? "grid grid-cols-[34px_minmax(0,1fr)] items-center gap-3"
              : "grid grid-cols-[34px_minmax(0,1fr)_132px] items-center gap-3 max-[360px]:grid-cols-[34px_minmax(0,1fr)]"}
          >
            <span
              className="flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-full"
              style={{ background: "linear-gradient(135deg,#F472B6,#8B5CF6)", color: "#fff" }}
            >
              <Music2 size={15} strokeWidth={1.8} />
            </span>
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="truncate" style={{ font: `500 13px ${font.heading}` }}>
                {p.voiceEngine === "gemini"
                  ? geminiVoice.label
                  : p.voiceEngine === "omnivoice"
                    ? (omniVoice?.desc || `เสียง ${HERO_VOICE_NAME}`)
                    : (elevenVoice?.name || "เสียงโคลนของฉัน")}
              </span>
              <span className="truncate" style={{ fontSize: 11, color: color.textSecondary }}>
                {p.voiceEngine === "gemini"
                  ? `${geminiVoice.gender} · ${geminiVoice.style}`
                  : p.voiceEngine === "omnivoice"
                    ? (p.omniVoiceEnabled ? "48 เสียงเฉพาะ · รองรับภาษาไทย" : `ฟีเจอร์ใหม่ ${HERO_VOICE_COMING_SOON}`)
                    : (p.voiceId ? `Voice ID: ${p.voiceId.slice(0, 12)}…` : "ยังไม่ได้ตั้ง Voice ID — ตั้งได้ที่ขั้นสูง")}
              </span>
            </span>
            {p.voiceEngine !== "omnivoice" && (
              <span className="w-[132px] shrink-0 self-center max-[360px]:col-span-2 max-[360px]:w-full">
                <VoicePreviewButton className="mt-0" provider={p.voiceEngine} geminiVoiceName={geminiVoice.id} geminiVoiceStyle={p.geminiVoiceStyle} voiceId={p.voiceId} omniVoiceId={p.omniVoiceId} omniPreviewUrl={omniVoice?.preview_url} />
              </span>
            )}
          </Card>
          <Advanced label="เลือกเสียงอื่น">
            {p.voiceEngine === "gemini" ? (
              <label className="flex flex-col gap-1.5">
                <span style={{ fontSize: 12, color: color.textSecondary }}>เลือกเสียง Gemini</span>
                <select
                  value={geminiVoice.id}
                  onChange={(e) => p.setGeminiVoiceName(e.target.value)}
                  className="min-h-11 w-full max-w-[280px]"
                  style={{
                    padding: "9px 12px", borderRadius: radius.control, fontSize: 12.5,
                    background: "rgba(255,255,255,.05)", border: `1px solid rgba(255,255,255,.10)`,
                    color: color.text, fontFamily: font.body,
                  }}
                >
                  {GEMINI_VOICES.map(v => (
                    <option key={v.id} value={v.id} style={{ background: color.bg1 }}>
                      {v.label} — {v.gender} · {v.style}
                    </option>
                  ))}
                </select>
                {p.tts38Beta ? (
                  <>
                    <span style={{ fontSize: 12, color: color.textSecondary }}>น้ำเสียง</span>
                    <GeminiVoiceStyleSelect
                      value={p.geminiVoiceStyle}
                      onChange={p.setGeminiVoiceStyle}
                      label=""
                      selectClassName="min-h-11 w-full max-w-[280px]"
                      selectStyle={{
                        padding: "9px 12px", borderRadius: radius.control, fontSize: 12.5,
                        background: "rgba(255,255,255,.05)", border: `1px solid rgba(255,255,255,.10)`,
                        color: color.text, fontFamily: font.body,
                      }}
                    />
                  </>
                ) : null}
              </label>
            ) : p.voiceEngine === "omnivoice" ? (
              <div className="flex flex-col gap-1.5">
                {!p.omniVoiceEnabled ? (
                  <span role="status" style={{ fontSize: 12, color: color.warning }}>
                    {HERO_VOICE_NAME} กำลังเตรียมเปิดให้ใช้งานเร็ว ๆ นี้
                  </span>
                ) : p.omniVoices === null ? (
                  <span role="status" style={{ fontSize: 12, color: color.textSecondary }}>กำลังเตรียมรายการเสียง…</span>
                ) : p.omniVoices.length === 0 ? (
                  <span className="flex items-center gap-2" role="alert" style={{ fontSize: 12, color: color.danger }}>
                    เตรียมรายการเสียงไม่สำเร็จ
                    <button type="button" onClick={p.retryOmniVoices} className="min-h-11 rounded-md px-2 font-semibold underline focus-visible:outline-2 focus-visible:outline-offset-2 lg:min-h-8">ลองใหม่</button>
                  </span>
                ) : (
                  <HeroVoicePicker voices={p.omniVoices} value={p.omniVoiceId} onChange={p.setOmniVoiceId} />
                )}
                <span style={{ fontSize: 11.5, color: color.textSecondary, lineHeight: 1.65 }}>
                  ฟังตัวอย่างก่อนเลือก เพื่อหาโทนเสียงที่เข้ากับคลิปของคุณ
                </span>
              </div>
            ) : (
              <div className="flex flex-col gap-3">
                {p.elevenVoices && p.elevenVoices.length > 0 && (
                  <label className="flex flex-col gap-1.5">
                    <span style={{ fontSize: 12, color: color.textSecondary }}>เลือกเสียงจากบัญชี ElevenLabs ของคุณ</span>
                    <select
                      value={elevenVoice ? elevenVoice.voice_id : ""}
                      onChange={(e) => { if (e.target.value) p.setVoiceId(e.target.value); }}
                      className="min-h-11 w-full max-w-[280px]"
                      style={{
                        padding: "9px 12px", borderRadius: radius.control, fontSize: 12.5,
                        background: "rgba(255,255,255,.05)", border: `1px solid rgba(255,255,255,.10)`,
                        color: color.text, fontFamily: font.body,
                      }}
                    >
                      <option value="" style={{ background: color.bg1 }}>— เลือกจากรายชื่อ หรือวาง ID ด้านล่าง —</option>
                      {p.elevenVoices.map(v => (
                        <option key={v.voice_id} value={v.voice_id} style={{ background: color.bg1 }}>
                          {v.name}{v.category ? ` — ${v.category}` : ""}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                <label className="flex flex-col gap-1.5">
                  <span style={{ fontSize: 12, color: color.textSecondary }}>ElevenLabs Voice ID</span>
                  <input
                    value={p.voiceId}
                    onChange={(e) => p.setVoiceId(e.target.value)}
                    placeholder="วาง ElevenLabs Voice ID"
                    className="min-h-11 w-full max-w-[280px]"
                    style={{
                      padding: "9px 12px", borderRadius: radius.control, fontSize: 12.5,
                      background: "rgba(255,255,255,.05)", border: `1px solid rgba(255,255,255,.10)`,
                      color: color.text, fontFamily: font.body, outline: "none",
                    }}
                  />
                  {p.voiceId.trim() !== "" && p.elevenVoices && p.elevenVoices.length > 0 && !elevenVoice && (
                    <span style={{ fontSize: 10.5, color: color.textFaint }}>
                      ID นี้ไม่อยู่ในรายชื่อเสียงของบัญชีคุณ — ถ้าเป็นเสียง public/shared ก็ยังใช้เรนเดอร์ได้
                    </span>
                  )}
                </label>
                <button
                  type="button"
                  onClick={() => void saveVoiceDefault()}
                  disabled={!p.voiceId.trim() || savingDefault !== null}
                  className="min-h-11 self-start rounded-lg px-3 text-[11.5px] font-medium disabled:cursor-not-allowed disabled:opacity-50"
                  style={{
                    color: color.primary300,
                    background: color.selectedBg,
                    border: `1px solid ${color.selectedBorder}`,
                  }}
                >
                  {savingDefault === "voice" ? "กำลังบันทึก…" : "บันทึกเสียงนี้เป็นค่าเริ่มต้น"}
                </button>
              </div>
            )}
            <label className="mt-3 flex flex-col gap-1.5">
              <span style={{ fontSize: 12, color: color.textSecondary }}>ความเร็วเสียงพากย์</span>
              <select
                value={String(p.ttsSpeed ?? 1)}
                onChange={(e) => p.setTtsSpeed(Number(e.target.value) || 1)}
                className="min-h-11 w-full max-w-[280px]"
                style={{
                  padding: "9px 12px", borderRadius: radius.control, fontSize: 12.5,
                  background: "rgba(255,255,255,.05)", border: `1px solid rgba(255,255,255,.10)`,
                  color: color.text, fontFamily: font.body,
                }}
              >
                <option value="0.9" style={{ background: color.bg1 }}>0.9x — ช้าลงเล็กน้อย</option>
                <option value="1" style={{ background: color.bg1 }}>1.0x — ปกติ (ค่าเริ่มต้น)</option>
                <option value="1.1" style={{ background: color.bg1 }}>1.1x — กระชับ</option>
                <option value="1.15" style={{ background: color.bg1 }}>1.15x — เร็วขึ้น</option>
                <option value="1.2" style={{ background: color.bg1 }}>1.2x — เร็วกระชับ</option>
              </select>
            </label>
          </Advanced>
        </Group>
        )}

        {/* 3 · เพลงประกอบ */}
        <Group title="เพลงประกอบ" desc="เพลงเบา ๆ ใต้เสียงพูด (ลดเสียงอัตโนมัติ) · กดไอคอนเพื่อฟังตัวอย่าง">
          <MusicChips p={p} tracks={chipTracks} />
          <button
            onClick={() => setMusicLibOpen(true)}
            className="self-start"
            style={{ fontSize: 11.5, color: color.link, background: "none", border: "none", cursor: "pointer", padding: 0 }}
          >
            คลังเพลงทั้งหมด ({bgm.systemTracks.length + bgm.userTracks.length}) · {p.canUploadOwnMedia ? "อัปโหลดเพลงของคุณ" : "เพลงของฉัน (Pro)"}
          </button>
          <MusicLibraryModal
            open={musicLibOpen}
            onClose={() => setMusicLibOpen(false)}
            systemTracks={bgm.systemTracks}
            userTracks={bgm.userTracks}
            canUpload={p.canUploadOwnMedia}
            onUploaded={(t) => bgm.setUserTracks([t, ...bgm.userTracks])}
            selected={p.musicTrack}
            selectedKind={p.musicTrackKind}
            onSelect={(filename, kind) => { p.setMusicTrack(filename); p.setMusicTrackKind(kind); }}
          />
          <Advanced>
            <label className="flex flex-col gap-2">
              <span style={{ fontSize: 11, color: color.textFaint }}>ระดับเสียงเพลง</span>
              <div className="flex items-center gap-2.5">
                <input
                  type="range" min={0} max={1} step={0.01} value={p.bgmVolume}
                  disabled={!p.musicTrack}
                  onChange={(e) => p.setBgmVolume(Number(e.target.value))}
                  className="min-w-0 flex-1"
                  style={{ accentColor: color.primary500, cursor: p.musicTrack ? "pointer" : "not-allowed", opacity: p.musicTrack ? 1 : 0.5 }}
                />
                <span style={{ fontSize: 11.5, color: color.textSecondary, fontVariantNumeric: "tabular-nums", width: 34, textAlign: "right" }}>
                  {Math.round(p.bgmVolume * 100)}%
                </span>
              </div>
              <span style={{ fontSize: 10.5, color: color.textFaintest, lineHeight: 1.6 }}>
                {p.musicTrack
                  ? "ระดับเสียงเพลงเทียบกับเสียงพูด · ค่าเริ่มต้น 12%"
                  : "เลือกเพลงก่อนถึงจะปรับระดับเสียงได้"}
              </span>
            </label>
          </Advanced>
        </Group>

        {/* 4 · อวตารพิธีกร */}
        {p.mode !== "upload" && (
        <Group title="อวตารพิธีกร" desc="พิธีกร AI อ่านสคริปต์ให้ (คิดค่า HeyGen ตามวินาที)">
          <Segmented
            value={p.useAvatar ? "avatar" : "faceless"}
            onChange={(v) => p.setUseAvatar(v === "avatar")}
            options={[{ value: "avatar", label: "มีอวตาร" }, { value: "faceless", label: "Faceless" }]}
          />
          {p.useAvatar && (
            <div className="flex flex-col gap-3">
              <div className="flex items-center gap-3">
                <div
                  className="flex h-[66px] w-[50px] items-center justify-center overflow-hidden"
                  style={{
                    borderRadius: 10,
                    outline: `1.5px solid ${color.primary500}`, outlineOffset: 2,
                    background: "#1C1C2B",
                  }}
                >
                  {p.avatarInfo?.previewUrl
                    ? // eslint-disable-next-line @next/next/no-img-element
                      <img src={p.avatarInfo.previewUrl} alt="avatar" className="h-full w-full object-cover" />
                    : <User size={20} strokeWidth={1.5} color={color.textFaint} />}
                </div>
                <div className="flex min-w-0 flex-1 flex-col">
                  <span style={{ font: `500 12.5px ${font.heading}`, color: color.primary300 }}>
                    {p.avatarInfo?.name || (p.avatarId ? p.avatarId : "ยังไม่ได้ตั้งอวตาร")}
                  </span>
                  <span style={{ fontSize: 10.5, color: color.textFaint }}>
                    {p.avatarId ? "อวตารที่เลือกไว้" : "เลือกจากคลัง หรือวาง Avatar ID"}
                  </span>
                </div>
                <button
                  onClick={openAvatarPicker}
                  className="shrink-0"
                  style={{
                    fontSize: 12, color: color.primary300, cursor: "pointer",
                    padding: "8px 14px", borderRadius: radius.control,
                    background: color.selectedBg, border: `1px solid ${color.selectedBorder}`,
                  }}
                >
                  เลือกจากคลัง
                </button>
              </div>
              <label className="flex flex-col gap-1.5">
                <span style={{ fontSize: 11, color: color.textFaint }}>หรือวาง Avatar ID เอง</span>
                <input
                  value={p.avatarId}
                  onChange={(e) => {
                    if (e.target.value !== p.avatarId) p.setAvatarEngine("");
                    p.setAvatarId(e.target.value);
                  }}
                  placeholder="วาง HeyGen Avatar ID"
                  className="w-full max-w-[280px]"
                  style={{
                    padding: "9px 12px", borderRadius: radius.control, fontSize: 12.5,
                    background: "rgba(255,255,255,.05)", border: `1px solid rgba(255,255,255,.10)`,
                    color: color.text, fontFamily: font.body, outline: "none",
                  }}
                />
              </label>
              <button
                type="button"
                onClick={() => void saveAvatarDefault()}
                disabled={!p.avatarId.trim() || savingDefault !== null}
                className="min-h-11 self-start rounded-lg px-3 text-[11.5px] font-medium disabled:cursor-not-allowed disabled:opacity-50"
                style={{
                  color: color.primary300,
                  background: color.selectedBg,
                  border: `1px solid ${color.selectedBorder}`,
                }}
              >
                {savingDefault === "avatar" ? "กำลังบันทึก…" : "บันทึกอวตารนี้เป็นค่าเริ่มต้น"}
              </button>
              <div className="flex flex-col gap-1.5">
                <span style={{ fontSize: 11, color: color.textFaint }}>รุ่นการสร้าง Avatar</span>
                <div className="flex flex-wrap gap-2">
                  {HEYGEN_AVATAR_ENGINES.map((engine) => {
                    const supported = supportedAvatarEngines?.includes(engine) === true;
                    return (
                      <button
                        type="button"
                        key={engine}
                        disabled={!supported}
                        onClick={() => p.setAvatarEngine(engine)}
                        className="rounded-lg px-3 py-2 text-[11px] disabled:cursor-not-allowed disabled:opacity-40"
                        style={{
                          color: displayedAvatarEngine === engine ? color.primary300 : color.textSecondary,
                          background: displayedAvatarEngine === engine ? color.selectedBg : "rgba(255,255,255,.04)",
                          border: `1px solid ${displayedAvatarEngine === engine ? color.selectedBorder : color.cardBorder}`,
                        }}
                      >
                        {HEYGEN_ENGINE_LABELS[engine]}
                      </button>
                    );
                  })}
                </div>
                <span style={{ fontSize: 10.5, color: color.textFaintest }}>เลือกรุ่นที่ Avatar นี้รองรับ</span>
                {avatarLib.loaded && p.avatarId && (!selectedAvatarLook || !supportedAvatarEngines) && (
                  <span role="alert" style={{ fontSize: 10.5, color: color.warning }}>
                    {HEYGEN_ENGINE_UNKNOWN_MESSAGE}
                  </span>
                )}
                {selectedAvatarLook && supportedAvatarEngines && (displayedAvatarEngine === null || !supportedAvatarEngines.includes(displayedAvatarEngine)) && (
                  <span role="alert" style={{ fontSize: 10.5, color: color.warning }}>
                    {HEYGEN_ENGINE_INCOMPATIBLE_MESSAGE}
                  </span>
                )}
              </div>
            </div>
          )}
          {!p.useAvatar && (
            <div className="flex items-center gap-2" style={{ fontSize: 11.5, color: color.textFaint }}>
              <UserX size={14} strokeWidth={1.6} /> วิดีโอเสียง + บีโรล ไม่มีพิธีกร
            </div>
          )}
          <Advanced>
            {p.useAvatar && (
              <div className="flex flex-col gap-3">
                <div className="flex flex-col gap-1.5">
                  <span style={{ fontSize: 11, color: color.textFaint }}>โหมดพิธีกร (HeyGen คิดเงินตามวินาทีที่เจน)</span>
                  <Segmented
                    value={p.avatarMode}
                    ariaLabel="โหมดพิธีกร"
                    onChange={p.setAvatarMode}
                    options={[
                      { value: "bookend", label: "เปิดคลิป" },
                      { value: "bookend-both", label: "เปิด+ปิด" },
                      { value: "full", label: "ทั้งคลิป" },
                    ]}
                  />
                  {fullAvatarDurationWarning && (
                    <div
                      role="alert"
                      className="rounded-lg px-3 py-2"
                      style={{
                        fontSize: 11.5,
                        lineHeight: 1.6,
                        color: "#FBBF24",
                        background: "rgba(251,191,36,.08)",
                        border: "1px solid rgba(251,191,36,.22)",
                      }}
                    >
                      {fullAvatarDurationWarning.message} — {fullAvatarDurationWarning.userAction}
                    </div>
                  )}
                </div>
                {p.avatarMode !== "full" && (
                  <div className="flex items-center gap-3" style={{ fontSize: 11.5, color: color.textSecondary }}>
                    <label className="flex items-center gap-1.5">
                      เปิด
                      <input type="number" min={1} max={30} value={p.avatarIntroSecs}
                        onChange={(e) => p.setAvatarIntroSecs(Math.max(1, Math.min(30, Number(e.target.value) || 5)))}
                        className="w-[52px]" style={{ padding: "5px 7px", borderRadius: radius.control, fontSize: 12, background: "rgba(255,255,255,.05)", border: "1px solid rgba(255,255,255,.10)", color: color.text }} />
                      วิ
                    </label>
                    {p.avatarMode === "bookend-both" && (
                      <label className="flex items-center gap-1.5">
                        ปิด
                        <input type="number" min={1} max={30} value={p.avatarTailSecs}
                          onChange={(e) => p.setAvatarTailSecs(Math.max(1, Math.min(30, Number(e.target.value) || 5)))}
                          className="w-[52px]" style={{ padding: "5px 7px", borderRadius: radius.control, fontSize: 12, background: "rgba(255,255,255,.05)", border: "1px solid rgba(255,255,255,.10)", color: color.text }} />
                        วิ
                      </label>
                    )}
                  </div>
                )}
                <span style={{ fontSize: 10.5, color: color.textFaintest, lineHeight: 1.6 }}>
                  ปรับตำแหน่ง/ขนาดอวตารได้ฟรีหลังเรนเดอร์ (ในจอแต่งซับ)
                </span>
              </div>
            )}
          </Advanced>
          <AvatarPickerModal
            open={avatarPickerOpen}
            onClose={() => setAvatarPickerOpen(false)}
            selectedId={p.avatarId}
            onSelect={(avatar) => {
              p.setAvatarId(avatar.avatar_id);
              if (!p.avatarEngine || !avatar.supported_api_engines?.includes(p.avatarEngine)) p.setAvatarEngine("");
            }}
            avatars={avatarLib.avatars}
            loading={avatarLib.loading}
            error={avatarLib.error}
            stale={avatarLib.stale}
            onReload={avatarLib.reload}
          />
        </Group>
        )}
      </div>

      {/* ── Right rail 372px ── */}
      <aside
        className="flex flex-col gap-4 lg:overflow-y-auto max-lg:overflow-visible px-5 py-5 lg:w-[372px] lg:shrink-0 max-lg:w-full max-lg:shrink"
        style={{ borderLeft: `1px solid ${color.cardBorder}`, background: color.bg1 }}
      >
        {/* Preview 9:16 (196×348) — พรีวิวจริงมีแค่หลังเรนเดอร์ ซ่อนบนมือถือเพื่อประหยัดที่ */}
        <div className="flex justify-center max-lg:hidden">
          <div
            className="flex h-[348px] w-[196px] flex-col items-center justify-center gap-2"
            style={{ borderRadius: 16, background: "#0A0A12", border: `1px solid ${color.cardBorder}` }}
          >
            <Film size={22} strokeWidth={1.4} color={color.textFaintest} />
            <span style={{ fontSize: 10.5, color: color.textFaintest, textAlign: "center", lineHeight: 1.6 }}>
              พรีวิวจะแสดงหลังเรนเดอร์<br />(9:16)
            </span>
          </div>
        </div>

        {p.mode === "script" && (
          <div
            aria-label="ลำดับการสร้างวิดีโอ"
            className="grid grid-cols-2 gap-x-3 gap-y-2 sm:grid-cols-4 lg:grid-cols-2"
            style={{ borderRadius: radius.card, background: "rgba(139,92,246,.055)", border: `1px solid ${color.selectedBorder}`, padding: "12px 14px" }}
          >
            {[
              "สร้างเสียง",
              "แบ่งฉากตามเสียง",
              p.motionThemeId ? "สร้าง Motion B-Roll" : p.brollSource === "kie-image" ? "สร้าง Hero AI Image" : p.brollSource === "automix" ? "จัด AutoMix" : "หาบีโรล",
              "เรนเดอร์วิดีโอ",
            ].map((label, index) => (
              <span key={label} className="flex min-w-0 items-center gap-2">
                <span
                  className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full"
                  style={{ background: color.selectedBg, border: `1px solid ${color.selectedBorder}`, color: color.primary300, font: `600 9.5px ${font.heading}` }}
                >
                  {index + 1}
                </span>
                <span className="truncate" style={{ color: color.textSecondary, fontSize: 10.5 }}>{label}</span>
              </span>
            ))}
          </div>
        )}

        {/* สรุปการตั้งค่า */}
        <div style={{ borderRadius: radius.card, background: color.cardBg, border: `1px solid ${color.cardBorder}` }}>
          <div className="px-4 pt-3 pb-1"><GroupLabel>สรุปการตั้งค่า</GroupLabel></div>
          {p.mode === "upload" ? (
            <>
              <SummaryRow label="ที่มา" value="คลิปที่อัปโหลดเอง" />
              <SummaryRow label="ความยาว" value={hasUploadDuration ? fmtTime(p.clipDurationSec) : "กำลังอ่านความยาวคลิป"} />
              <SummaryRow label="บีโรล" value={`${p.motionThemeId ? `Motion B-Roll · ${activeMotionThemeLabel}` : p.isAdmin ? (BROLL_OPTIONS.find(o => o.value === p.brollSource)?.title ?? "-") : customerBrollLabel} · ${!p.motionThemeId && p.brollSource === "none" ? "เติมเองทีละช่วง" : "แทรก cutaway"}`} />
              <SummaryRow label="เสียง" value="จากคลิปของคุณ (ต่อเนื่อง)" />
              <SummaryRow label="เพลง" value={p.musicTrack === null ? "ไม่ใส่" : (selectedTrack?.title ?? "ยังไม่เลือก")} />
              <SummaryRow label="ซับไทย" value="ถอดจากเสียงอัตโนมัติ" last />
            </>
          ) : (
            <>
              <SummaryRow label="สคริปต์" value={`${p.script.split("\n").filter(l => l.trim()).length} เซ็กเมนต์ · คลิปยาว ~${fmtTime(scriptEstSec)}`} />
              <SummaryRow label="บีโรล" value={p.motionThemeId ? `Motion B-Roll · ${activeMotionThemeLabel}` : p.isAdmin ? (BROLL_OPTIONS.find(o => o.value === p.brollSource)?.title ?? "-") : customerBrollLabel} />
              <SummaryRow label="เสียง" value={p.voiceEngine === "gemini"
                ? `Gemini · ${geminiVoice.label}`
                : p.voiceEngine === "omnivoice"
                  ? `${HERO_VOICE_NAME}${omniVoice ? ` · ${omniVoice.desc}` : ""}`
                  : `ElevenLabs${elevenVoice ? ` · ${elevenVoice.name}` : ""}`} />
              <SummaryRow label="เพลง" value={p.musicTrack === null ? "ไม่ใส่" : (selectedTrack?.title ?? "ยังไม่เลือก")} />
              <SummaryRow label="อวตาร" value={p.useAvatar ? (p.avatarInfo?.name || p.avatarId || "ยังไม่ตั้ง") : "Faceless"} last />
            </>
          )}
        </div>

        {/* CTA เดียว — ปุ่มซ่อนบนมือถือ (ย้ายไป sticky footer), แต่ caption ยังโชว์เหนือ footer */}
        <div className="flex flex-col gap-2">
          <div className="flex flex-col gap-2 max-lg:hidden">
            {autoExportToggle}
            {primaryCta}
          </div>
          {brandPendingConfirmation ? (
            <div
              role="status"
              data-brand-pending-cta-notice="true"
              className="flex flex-col gap-2 rounded-xl px-3 py-2.5"
              style={{
                background: "rgba(251,191,36,.08)",
                border: "1px solid rgba(251,191,36,.28)",
              }}
            >
              <span style={{ fontSize: 11, color: color.warningText, lineHeight: 1.55 }}>
                รอยืนยันการเปลี่ยนเป็น “{brandPendingConfirmation.label}” (มีภาพ AI เดิม {brandPendingConfirmation.existingImageCount} ภาพ) ก่อนเริ่มเรนเดอร์
              </span>
              <button
                type="button"
                onClick={brandPendingConfirmation.jumpToConfirmation}
                className="min-h-8 self-start rounded-lg px-3 transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300/70"
                style={{
                  background: color.warning,
                  color: color.bg0,
                  fontSize: 11,
                  fontWeight: 700,
                  cursor: "pointer",
                }}
              >
                ไปที่การยืนยัน
              </button>
            </div>
          ) : brandSelectionBlocked ? (
            <span role="status" style={{ fontSize: 10.5, color: color.warningText, textAlign: "center", lineHeight: 1.6 }}>
              กำลังบันทึกการตั้งค่า Brand รอสักครู่ก่อนเริ่มเรนเดอร์
            </span>
          ) : (
            brandPreflightBlocked && <span role="status" style={{ fontSize: 10.5, color: brandPreflightStatus === "error" ? color.dangerText : color.infoText, textAlign: "center", lineHeight: 1.6 }}>{brandPreflightStatus === "error" ? "แนวภาพยังไม่พร้อม — กดลองอีกครั้งในการ์ดแนวภาพ หรือกดเรนเดอร์เพื่อให้ระบบลองเตรียมให้อัตโนมัติ" : "กำลังเตรียมแนวภาพ คุณกดเรนเดอร์ได้เลยและระบบจะรอก่อนสร้างภาพ"}</span>
          )}
          <span style={{ fontSize: 10.5, color: color.textFaint, textAlign: "center", lineHeight: 1.6 }}>
            {p.mode === "upload" && !hasUploadDuration ? "กำลังอ่านความยาวคลิป" : `คลิปยาว ${hasUploadDuration ? "" : "~"}${fmtTime(displaySec)}`}
            {p.usage?.minutes && displayMin > 0 ? ` · ใช้ ${hasUploadDuration ? "" : "~"}${displayMin} จาก ${p.usage.minutes.remaining} นาทีที่เหลือ` : ""}
            {" "}· แก้ทุกอย่างได้ทีหลัง
          </span>
        </div>
      </aside>
    </div>

    {/* Sticky bottom CTA — มือถือเท่านั้น, ใช้ handler/label เดียวกับปุ่มใน rail */}
    <div
      className="lg:hidden sticky bottom-0 z-10 flex flex-col gap-2"
      style={{
        background: color.bg0,
        borderTop: `1px solid ${color.cardBorder}`,
        padding: "12px 14px calc(12px + env(safe-area-inset-bottom))",
        backdropFilter: "blur(12px)",
        WebkitBackdropFilter: "blur(12px)",
      }}
    >
      {brandPendingConfirmation && (
        <div
          role="status"
          data-brand-pending-mobile-notice="true"
          className="flex items-center justify-between gap-2 rounded-lg px-2.5 py-2"
          style={{
            background: "rgba(251,191,36,.08)",
            border: "1px solid rgba(251,191,36,.28)",
          }}
        >
          <span className="min-w-0 truncate" style={{ fontSize: 11, color: color.warningText }}>
            รอยืนยันการเปลี่ยนเป็น “{brandPendingConfirmation.label}”
          </span>
          <button
            type="button"
            onClick={brandPendingConfirmation.jumpToConfirmation}
            className="min-h-8 shrink-0 rounded-md px-2.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300/70"
            style={{
              background: color.warning,
              color: color.bg0,
              fontSize: 11,
              fontWeight: 700,
              cursor: "pointer",
            }}
          >
            ไปที่การยืนยัน
          </button>
        </div>
      )}
      {autoExportToggle}
      {primaryCta}
    </div>

    <UpgradeModal
      open={voicePlanUpgradeOpen}
      onClose={() => setVoicePlanUpgradeOpen(false)}
      title="ElevenLabs สำหรับสมาชิก Pro ขึ้นไป"
      message={voicePlanViolation?.userAction ?? "อัปเกรดเป็น Pro เพื่อใช้เสียง ElevenLabs"}
      minuteQuota={Boolean(p.usage?.minutes)}
      pricingHref="/pricing?source=elevenlabs_voice_preview"
      onCtaClick={() => trackEvent("pricing_cta_clicked", {
        step: "editor.step2",
        properties: { surface: "editor.voice_provider", feature: "elevenlabs_voice", plan: p.plan ?? "FREE" },
      })}
    />
    </>
  );
}

/** Public product choices. Ordinary customers see AI Image and AutoMix but they stay
 * locked with an upgrade badge until `p.heroAiImageEligible` (Task 4's plan gate —
 * beta cohort OR HERO_AI_IMAGE_PUBLIC=1 + PRO/BUSINESS/active-trial) turns true. */
function CustomerBrollSourceButtons({ p, durationSec }: { p: V2Project; durationSec: number }) {
  const [lockedFeature, setLockedFeature] = useState<"hero_ai_image" | "automix" | null>(null);
  // R7: the AI-image source cards must never offer what an unadmitted pin
  // would have the render refuse — reads the admitted predicate.
  const hasFunding = p.hasAdmittedVisualPin || starterRemaining(p) === null || (starterRemaining(p) ?? 0) > 0;
  const hasAiRenderAccess = p.heroAiImageEligible || p.hasAdmittedVisualPin;
  const heroImageUnlocked = hasAiRenderAccess && hasFunding;
  const autoMixUnlocked = hasAiRenderAccess && hasFunding;
  const options: { value: "stock" | "kie-image" | "automix" | "none"; title: string; desc: string; icon: React.ReactNode }[] = [
    { value: "stock", title: "สต็อกฟรี", desc: "0 เครดิต AI · Pexels/Pixabay", icon: <Film size={16} strokeWidth={1.6} /> },
    {
      value: "kie-image",
      title: "Hero AI Image",
      // Quote the count this choice will apply, not a fixed eight-image example.
      desc: `ภาพ AI ล้วน · ไม่ใช้สต็อก · ${heroCardFundingLine(p, durationSec)}`,
      icon: <ImagePlus size={16} strokeWidth={1.6} />,
    },
    { value: "automix", title: "AutoMix", desc: "วิดีโอสต็อก + ภาพสต็อก + AI", icon: <Shuffle size={16} strokeWidth={1.6} /> },
    ...(BROLL_FILL_YOURSELF_ON
      ? [{ value: "none" as const, title: FILL_YOURSELF_TITLE, desc: FILL_YOURSELF_DESC, icon: <Type size={16} strokeWidth={1.6} /> }]
      : []),
  ];

  function showLockedPreview(feature: "hero_ai_image" | "automix") {
    const accessMode = p.heroAiImageAccess?.mode ?? "preview";
    const source = p.heroAiImageAccess?.source ?? "none";
    trackEvent("feature_card_clicked", {
      step: "editor.step2",
      status: "locked",
      properties: { feature, accessMode, source, surface: "broll_source_card" },
    });
    trackEvent("locked_preview_viewed", {
      step: "editor.step2",
      properties: { feature, accessMode, source, surface: "upgrade_modal" },
    });
    setLockedFeature(feature);
  }

  function selectSource(value: "stock" | "kie-image" | "automix" | "none") {
    if (value === "none") {
      if (p.motionThemeId) p.setMotionThemeId(null);
      if (p.brollSource !== value) p.setBrollSource("none");
      return;
    }
    if (value === "stock") {
      if (p.motionThemeId) p.setMotionThemeId(null);
      if (p.brollSource === value) return;
      p.setMixPreset("free");
      return;
    }
    if (value === "kie-image") {
      if (!heroImageUnlocked) return showLockedPreview("hero_ai_image");
      if (p.motionThemeId) p.setMotionThemeId(null);
      if (p.brollSource === value) return;
      p.setBrollSource("kie-image");
      // Hero defaults to 8 and clamps to remaining starter allowance — a fresh
      // selection lands on a concrete, budget-safe quote. Once the user has touched the count
      // control directly (incl. explicitly picking "อัตโนมัติ"), leave it alone — don't
      // clobber an explicit choice when they switch away and back (fast-follow fix).
      if (!p.heroCountTouched) {
        const requested = heroDefaultTargetClipCount(p.targetClipCount, starterRemaining(p));
        p.setTargetClipCount(durationSafeTargetClipCount(p, durationSec, requested));
      }
      return;
    }
    if (!autoMixUnlocked) return showLockedPreview("automix");
    if (p.motionThemeId) p.setMotionThemeId(null);
    if (p.brollSource === value) return;
    p.setMixPreset(p.mixPreset === "full" ? "full" : "recommended");
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
        <button
          type="button"
          data-broll-motion-card="true"
          aria-pressed={Boolean(p.motionThemeId)}
          onClick={() => {
            p.setMotionThemeId(p.motionThemeId ?? "apple-bento-glass");
            if (p.brollSource !== "stock") p.setMixPreset("free");
          }}
          className="relative flex min-h-11 flex-col items-start gap-2 text-left focus-visible:outline-2 focus-visible:outline-offset-2"
          style={{
            borderRadius: radius.card,
            padding: "12px 14px",
            background: p.motionThemeId ? color.selectedBg : color.cardBg,
            border: `1px solid ${p.motionThemeId ? color.selectedBorder : color.cardBorder}`,
            cursor: "pointer",
            outlineColor: color.primary300,
            transition: "background 150ms ease, border-color 150ms ease",
          }}
        >
          <span
            className="absolute right-2.5 top-2 rounded-full px-1.5"
            style={{
              fontSize: 9.5,
              color: color.primary300,
              border: `1px solid ${color.selectedBorder}`,
            }}
          >
            ฟรี · 0 เครดิต
          </span>
          <IconTile size={32}><Wand2 size={16} strokeWidth={1.6} /></IconTile>
          <span className="flex flex-col pr-14">
            <span style={{ font: `500 12.5px ${font.heading}`, color: color.text }}>Motion B-Roll</span>
            <span style={{ fontSize: 10.5, color: color.textFaint, lineHeight: 1.5 }}>กราฟิก 60fps คุมสีแบรนด์ · 6 ธีม</span>
          </span>
        </button>
        {options.map((option) => {
          const locked = option.value === "kie-image"
            ? !heroImageUnlocked
            : option.value === "automix"
              ? !autoMixUnlocked
              : false;
          const selected = !p.motionThemeId && p.brollSource === option.value;
          const badge = option.value === "stock" || option.value === "none"
            ? "ฟรี"
            : option.value === "automix" && p.recommendedAutoMixDefault
              ? "แนะนำ"
              : locked
                ? HERO_UPGRADE_BADGE
                : "Beta";
          return (
            <button
              key={option.value}
              type="button"
              title={locked ? HERO_UPGRADE_TITLE : undefined}
              onClick={() => selectSource(option.value)}
              className="relative flex min-h-11 flex-col items-start gap-2 text-left focus-visible:outline-2 focus-visible:outline-offset-2"
              style={{
                borderRadius: radius.card,
                padding: "12px 14px",
                background: selected ? color.selectedBg : color.cardBg,
                border: `1px solid ${selected ? color.selectedBorder : color.cardBorder}`,
                cursor: "pointer",
                opacity: locked ? 0.58 : 1,
                outlineColor: color.primary300,
                transition: "background 150ms ease, border-color 150ms ease, opacity 150ms ease",
              }}
            >
              <span
                className="absolute right-2.5 top-2 rounded-full px-1.5"
                style={{
                  fontSize: 9.5,
                  color: badge === "ฟรี" ? color.primary300 : color.warning,
                  border: `1px solid ${badge === "ฟรี" ? color.selectedBorder : "rgba(251,191,36,.35)"}`,
                }}
              >
                {badge}
              </span>
              <IconTile size={32}>{option.icon}</IconTile>
              <span className="flex flex-col pr-10">
                <span style={{ font: `500 12.5px ${font.heading}`, color: color.text }}>{option.title}</span>
                <span style={{ fontSize: 10.5, color: color.textFaint, lineHeight: 1.5 }}>{option.desc}</span>
              </span>
            </button>
          );
        })}
      </div>

      {p.motionThemeId ? <MotionBrollQuickPicker p={p} /> : null}

      {!p.motionThemeId && p.brollSource === "stock" && (
        <div
          role="status"
          className="flex flex-col gap-1 rounded-xl px-3.5 py-3 sm:flex-row sm:items-center sm:gap-3"
          style={{
            background: "rgba(52,211,153,.07)",
            border: "1px solid rgba(52,211,153,.24)",
          }}
        >
          <span className="shrink-0" style={{ font: `600 11.5px ${font.heading}`, color: "#6ee7b7" }}>
            เส้นทางใช้ฟรีพร้อมแล้ว
          </span>
          <span style={{ fontSize: 11, lineHeight: 1.55, color: color.textSecondary }}>
            ต่อไปเลือกเสียงและกดเรนเดอร์ — สต็อกใช้ 0 เครดิตภาพ AI ระบบใช้นาทีในแพ็กเกจก่อน แล้วหักส่วนเกิน 2 เครดิต/นาที
          </span>
        </div>
      )}

      {!p.motionThemeId && autoMixUnlocked && p.brollSource === "automix" && (
        <div className="flex flex-col gap-2">
          <GroupLabel>สัดส่วน AutoMix</GroupLabel>
          <MixPresetButtons p={p} durationSec={durationSec} />
        </div>
      )}
      <UpgradeModal
        open={lockedFeature !== null}
        onClose={() => setLockedFeature(null)}
        title={p.heroAiImageAccess?.reason === "allowance_exhausted"
          ? "ใช้สิทธิ์ทดลอง Hero AI Image ครบแล้ว"
          : `${lockedFeature === "automix" ? "AutoMix" : "Hero AI Image"} สำหรับสมาชิก PRO/BUSINESS`}
        message={p.heroAiImageAccess?.reason === "allowance_exhausted"
          ? "คุณทดลองสร้างครบ 8 ภาพแล้ว ผลงานเดิมยังอยู่ครบ อัปเกรดเพื่อสร้างภาพใหม่ต่อได้ทันที"
          : p.heroAiImageAccess?.reason === "trial_expired"
            ? "ช่วงทดลอง 7 วันสิ้นสุดแล้ว สมัครสมาชิกรายเดือนหรือรายปีเพื่อสร้างภาพต่อ"
            : "สร้างภาพที่เข้ากับแต่ละฉาก ลดเวลาหาภาพ และส่งต่อเข้า Video Editor ในขั้นตอนเดียว"}
        benefits={[
          "สร้างภาพ Hero AI ตามบริบทของแต่ละฉาก",
          "ใช้ AutoMix ผสมสต็อกและภาพ AI อัตโนมัติ",
          "คิดเครดิตตามจำนวนภาพจริง พร้อมคืนเมื่อสร้างไม่สำเร็จ",
        ]}
        ctaLabel="ดูแผนรายเดือน / รายปี"
        pricingHref={`/pricing?source=${lockedFeature ?? "hero_ai_image"}_preview`}
        hideCta={p.heroAiImageAccess?.reason === "feature_off" || p.heroAiImageAccess?.reason === "suspended"}
        onCtaClick={() => trackEvent("pricing_cta_clicked", {
          step: "editor.step2",
          properties: {
            feature: lockedFeature ?? "hero_ai_image",
            accessMode: p.heroAiImageAccess?.mode ?? "preview",
            source: p.heroAiImageAccess?.source ?? "none",
            surface: "upgrade_modal",
          },
        })}
      />
    </div>
  );
}

function MotionBrollQuickPicker({ p }: { p: V2Project }) {
  const activeTheme = p.motionThemeId ?? "apple-bento-glass";
  const activeMascot: MotionMascotId = p.motionMascot ?? "stickman-scarf";
  return (
    <div
      data-motion-broll-picker="true"
      className="flex flex-col gap-3 rounded-xl px-3.5 py-3"
      style={{
        background: "rgba(139,92,246,.06)",
        border: `1px solid ${color.selectedBorder}`,
      }}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span style={{ font: `600 11.5px ${font.heading}`, color: color.primary300 }}>
          ธีม Motion B-Roll (0 เครดิต AI · คุมสีตามแบรนด์)
        </span>
        <span style={{ fontSize: 10.5, color: color.textFaint }}>
          เปลี่ยนรายฉากได้อีกหลังเรนเดอร์
        </span>
      </div>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        {MOTION_THEMES.map((theme) => {
          const active = activeTheme === theme.id;
          const ci = DEFAULT_THEME_BRAND_CI[theme.id];
          return (
            <button
              key={theme.id}
              type="button"
              aria-pressed={active}
              onClick={() => p.setMotionThemeId(theme.id)}
              className="flex flex-col items-start gap-1 rounded-lg px-2.5 py-2 text-left transition-colors"
              style={{
                background: active ? color.selectedBg : "rgba(10,10,18,.55)",
                border: `1px solid ${active ? color.selectedBorder : color.cardBorder}`,
                cursor: "pointer",
              }}
            >
              <div className="flex w-full items-center justify-between gap-1.5">
                <span className="truncate" style={{ font: `600 11.5px ${font.heading}`, color: color.text }}>
                  {MOTION_THEME_SHORT_LABEL[theme.id]}
                </span>
                {isNewMotionTheme(theme.id) ? (
                  <span
                    className="shrink-0 rounded-full px-1.5 py-0.5"
                    style={{
                      fontSize: 9,
                      fontWeight: 600,
                      color: color.primary300,
                      background: "rgba(139,92,246,.22)",
                    }}
                  >
                    ใหม่
                  </span>
                ) : null}
              </div>
              <div className="flex items-center gap-1" aria-hidden="true">
                {[ci.backgroundColor, ci.primaryColor, ci.accentColor].map((hex, i) => (
                  <span
                    key={`${theme.id}-${i}`}
                    style={{
                      width: 9,
                      height: 9,
                      borderRadius: 999,
                      background: hex,
                      border: "1px solid rgba(255,255,255,.25)",
                    }}
                  />
                ))}
              </div>
            </button>
          );
        })}
      </div>
      <div className="flex flex-col gap-1.5">
        <span style={{ fontSize: 10.5, color: color.textSecondary }}>
          คาแรคเตอร์ประจำฉาก (Mascot)
        </span>
        <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
          {MOTION_MASCOT_OPTIONS.map((item) => {
            const active = activeMascot === item.id;
            return (
              <button
                key={item.id}
                type="button"
                aria-pressed={active}
                onClick={() => p.setMotionMascot(item.id)}
                className="min-h-9 rounded-lg px-2.5 py-1.5 text-center transition-colors"
                style={{
                  fontSize: 11,
                  fontWeight: active ? 600 : 500,
                  color: active ? color.text : color.textSecondary,
                  background: active ? "rgba(139,92,246,.20)" : "rgba(10,10,18,.55)",
                  border: `1px solid ${active ? color.selectedBorder : color.cardBorder}`,
                  cursor: "pointer",
                }}
              >
                {item.label}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}

/** AutoMix intensity (D5.1). The top-level customer source cards own Free/AI Image/
 * AutoMix selection; this nested control only chooses the two AutoMix weight profiles. */
function MixPresetButtons({ p, durationSec }: { p: V2Project; durationSec: number }) {
  return (
    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
      {MIX_PRESETS.filter((preset) => preset.key !== "free").map((pr) => {
        // Same gate as the AutoMix card itself (Task 5 item 1) — a customer who can open
        // AutoMix can pick either intensity; only ineligible users see the lock.
        // R7: reads the admitted predicate, matching hasAiRenderAccess above.
        const locked = !(p.heroAiImageEligible || p.hasAdmittedVisualPin);
        const selected = p.mixPreset === pr.key;
        // AutoMix "AI เด่น"/"แนะนำ" preset price (Task 5 item 4) — the SAME disclosed
        // count buildReceipt uses (manual targetClipCount when set, else the window
        // estimate), so this label can never drift from the Render Receipt's number.
        const aiCount = disclosedAutoMixAiImageCount(durationSec, PRESET_WEIGHTS[pr.key], p.targetClipCount);
        const priceLine = `${pr.sub} · ${imageFundingLine(p, aiCount, true)}`;
        return (
          <button
            key={pr.key}
            disabled={locked}
            title={locked ? HERO_UPGRADE_TITLE : undefined}
            onClick={() => { if (!locked) p.setMixPreset(pr.key); }}
            className="relative flex flex-col items-start gap-1.5 text-left"
            style={{
              borderRadius: radius.card, padding: "12px 14px",
              background: selected ? color.selectedBg : color.cardBg,
              border: `1px solid ${selected ? color.selectedBorder : color.cardBorder}`,
              cursor: locked ? "not-allowed" : "pointer",
              opacity: locked ? 0.55 : 1,
              transition: "all 150ms ease",
            }}
          >
            {locked ? (
              <span className="absolute right-2.5 top-2 rounded-full px-1.5" style={{ fontSize: 9.5, color: color.warning, border: "1px solid rgba(251,191,36,.35)" }}>{HERO_UPGRADE_BADGE}</span>
            ) : pr.badge && (
              <span className="absolute right-2.5 top-2" style={{ fontSize: 10, color: color.primary300, fontWeight: 500 }}>{pr.badge}</span>
            )}
            <span style={{ font: `500 12.5px ${font.heading}`, color: color.text }}>{pr.label}</span>
            <span style={{ fontSize: 10.5, color: color.textFaint, lineHeight: 1.5 }}>{priceLine}</span>
          </button>
        );
      })}
    </div>
  );
}

/** ชิปเพลง + ปุ่มฟังตัวอย่างในตัว (logic เดียวกับ toggleMusicPreview ของ OrderPanel, URL = /api/music/<filename>) */
function MusicChips({ p, tracks }: { p: V2Project; tracks: { id: string; title: string; filename: string; kind: "system" | "user" }[] }) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [previewing, setPreviewing] = useState("");

  function stopPreview() {
    audioRef.current?.pause();
    audioRef.current = null;
    setPreviewing("");
  }
  useEffect(() => () => stopPreview(), []);

  async function togglePreview(filename: string) {
    if (previewing === filename) { stopPreview(); return; }
    stopPreview();
    const audio = new Audio(`/api/music/${filename}`);
    audio.volume = 0.5;
    audio.preload = "auto";
    audioRef.current = audio;
    setPreviewing(filename);
    audio.onended = () => { if (audioRef.current === audio) stopPreview(); };
    audio.onerror = () => { if (audioRef.current === audio) { stopPreview(); toast.error("เล่นเพลงตัวอย่างไม่สำเร็จ"); } };
    try { await audio.play(); } catch { if (audioRef.current === audio) { stopPreview(); toast.error("เบราว์เซอร์ไม่อนุญาตให้เล่นเสียง ลองกดอีกครั้ง"); } }
  }

  const chipStyle = (selected: boolean, dashed = false): React.CSSProperties => ({
    display: "inline-flex", alignItems: "center", gap: 8,
    padding: "6px 10px 6px 14px", borderRadius: radius.pill,
    background: selected ? color.selectedBg : "rgba(255,255,255,.04)",
    border: `1px ${dashed ? "dashed" : "solid"} ${selected ? color.selectedBorder : color.cardBorder}`,
    color: selected ? color.primary300 : color.textSecondary,
    font: `${selected ? 500 : 400} 12.5px ${font.body}`,
    cursor: "pointer", transition: "all 150ms ease",
  });

  return (
    <div className="flex flex-wrap gap-2">
      {tracks.map((t, i) => (
        <span
          key={t.id}
          role="button"
          tabIndex={0}
          onClick={() => { p.setMusicTrack(t.filename); p.setMusicTrackKind(t.kind); }}
          onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { p.setMusicTrack(t.filename); p.setMusicTrackKind(t.kind); } }}
          style={chipStyle(p.musicTrack === t.filename)}
        >
          {t.title}{i === 0 ? " · แนะนำ" : ""}
          <span
            role="button"
            aria-label={previewing === t.filename ? "หยุดตัวอย่าง" : "ฟังตัวอย่าง"}
            onClick={(e) => { e.stopPropagation(); void togglePreview(t.filename); }}
            className="flex h-[18px] w-[18px] items-center justify-center rounded-full"
            style={{
              background: previewing === t.filename ? "rgba(52,211,153,.15)" : "rgba(255,255,255,.07)",
              color: previewing === t.filename ? color.success : color.textSecondary,
            }}
          >
            {previewing === t.filename
              ? <Pause size={9} strokeWidth={2} />
              : <Play size={9} strokeWidth={2} style={{ marginLeft: 1 }} />}
          </span>
        </span>
      ))}
      <span
        role="button"
        tabIndex={0}
        onClick={() => { stopPreview(); p.setMusicTrack(null); }}
        onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { stopPreview(); p.setMusicTrack(null); } }}
        style={{ ...chipStyle(p.musicTrack === null, true), padding: "6px 14px" }}
      >
        ไม่ใส่เพลง
      </span>
    </div>
  );
}

function Group({ title, desc, children }: { title: string; desc: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-3">
      <div>
        <div style={{ font: `500 13.5px ${font.heading}` }}>{title}</div>
        <div style={{ fontSize: 11.5, color: color.textSecondary }}>{desc}</div>
      </div>
      {children}
    </section>
  );
}

/** ตั้งค่าขั้นสูง — จุดพักของฟีเจอร์เดิมทั้งหมด (นโยบาย "ย้าย ไม่ตัด").
 *  note = ป้ายบอกฟีเจอร์ที่ยังไม่ยกเข้ามา (ไม่มี children → "จะอยู่ตรงนี้", มีบางส่วน → "กำลังตามมา").
 *  ฟีเจอร์ที่ทำเสร็จครบแล้วไม่ต้องส่ง note — จะแสดงแค่ตัวคุมจริง */
function Advanced({ label = "ตั้งค่าขั้นสูง", note, children }: { label?: string; note?: string; children?: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  return (
    <div>
      <button
        type="button"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        aria-controls={panelId}
        className="flex min-h-11 items-center gap-1 rounded-md px-1 focus-visible:outline-2 focus-visible:outline-offset-2 lg:min-h-7"
        style={{ fontSize: 11.5, color: color.textSecondary, background: "none", border: "none", cursor: "pointer", outlineColor: color.primary300 }}
      >
        <ChevronDown size={12} strokeWidth={1.8} style={{ transform: open ? "rotate(180deg)" : undefined, transition: "transform 150ms ease" }} />
        {label}
      </button>
      {open && (
        <div id={panelId} className="mt-2 flex flex-col gap-2 px-3 py-2.5" style={{ borderRadius: radius.control, border: `1px dashed rgba(255,255,255,.12)` }}>
          {children}
          {note && (
            <span style={{ fontSize: 11, color: color.textFaintest, lineHeight: 1.7, display: "block" }}>
              {children ? "กำลังตามมา: " : "จะอยู่ตรงนี้: "}{note}
            </span>
          )}
        </div>
      )}
    </div>
  );
}

function SummaryRow({ label, value, last }: { label: string; value: string; last?: boolean }) {
  return (
    <div
      className="flex items-center justify-between px-4 py-2.5"
      style={{ borderBottom: last ? "none" : `1px solid ${color.cardBorder}` }}
    >
      <span style={{ fontSize: 11.5, color: color.textFaint }}>{label}</span>
      <span style={{ fontSize: 12, color: color.text, textAlign: "right", maxWidth: 210, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{value}</span>
    </div>
  );
}
