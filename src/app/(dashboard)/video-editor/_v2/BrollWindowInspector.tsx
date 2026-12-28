"use client";

/**
 * BrollWindowInspector — Phase 2 (Task 11): per-window b-roll swap panel.
 * Opened by clicking a b-roll span on the desktop timeline (TimelinePanel,
 * `onSelectBrollWindow`) or a window chip on mobile (PostPhaseMobile). One
 * responsive component — desktop renders as a right-side panel (normal flex
 * column, no overlay), mobile renders as a bottom sheet (position:fixed, same
 * pattern as PostPhaseMobile's other sheets) — chosen internally via useIsMobile().
 *
 * Scene Reroll uses the server-owned Brand Visual Language for the selected
 * scene. Existing AI and Stock sources can generate a new AI candidate; creator
 * uploads remain unchanged unless the creator explicitly chooses another tab.
 */

import { directionForInsert } from "@/lib/motion-direction";
import { timeMotionCard } from "@/lib/motion-insert-copy";
import { withLookText } from "@/lib/look";
import { motionWindowCopy, pickedMotionInsert } from "@/lib/picked-motion-insert";
import { useEffect, useMemo, useRef, useState } from "react";
import { emptyWindowHint, offWindowHint, pickTurnsWindowOn, seedSearchKeyword, windowSourceLabelOverride } from "@/lib/broll-window-ux";
import {
  brollWindowSearchErrorMessage,
  brollWindowSearchErrorNeedsApiKeys,
  brollWindowSelectErrorMessage,
} from "@/lib/broll-window-search";
import { MANAGED_STOCK_BROLL_HINT_HREF } from "@/lib/managed-stock";
import { toast } from "sonner";
import {
  ArrowLeft,
  ArrowRight,
  CircleHelp,
  Eye,
  EyeOff,
  Loader2,
  Redo2,
  Sparkles,
  Undo2,
  Wand2,
  X,
  Layers,
} from "lucide-react";
import { color, font, radius } from "./tokens";
import { BtnPrimary, BtnSecondary, Chip, GroupLabel, Segmented, Toggle } from "./ui";
import { useIsMobile } from "./useIsMobile";
import { HERO_AI_IMAGE_CREDITS } from "@/lib/credit-costs";
import { canMoveBrollBoundaryExactly } from "@/lib/broll-timeline-boundary";
import { canGenerateHeroBrollFromSource } from "@/lib/broll-window-hero";
import { TREATMENT_PRESETS, type TreatmentPresetId } from "@/lib/brand-treatment-catalog";
import { MAX_HERO_BROLL_CUSTOM_PROMPT_LENGTH } from "@/lib/brand-visual-system";
import type { BrollRegionPreference } from "@/lib/broll-preferences";
import {
  DEFAULT_THEME_BRAND_CI,
  MOTION_MASCOT_IDS,
  MOTION_THEMES,
  buildMotionBrollUri,
  markMotionCatalogSample,
  isMotionBrollUri,
  isNewMotionTheme,
  motionTemplate,
  motionTemplatesForTheme,
  normalizeMotionTemplateConfig,
  parseMotionTemplateIdFromUri,
  planMotionSceneForWindow,
  type MotionMascotId,
  type MotionTemplateConfig,
  type MotionTemplateId,
  type MotionThemeId,
} from "@/lib/motion-broll-catalog";
import { paintMotionBrollCanvas } from "@/remotion/MotionBrollScene";
import type { ProjectStylePack } from "./project-style-pack";
import type { PostPhaseEditor, WindowEditKind } from "./usePostPhaseEditor";
import {
  clearPendingBrollSceneReroll,
  readPendingBrollSceneReroll,
  writePendingBrollSceneReroll,
} from "@/lib/broll-reroll-client-state";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { StyleCommunityDrawer } from "@/components/style-community/StyleCommunityDrawer";
import type { PublicStyleCommunityDetail } from "@/lib/style-community-contract";

function transitionLabel(transition: "dissolve" | "cut") {
  return transition === "cut" ? "ตัดชน" : "ละลาย";
}

function fmtMs(ms: number) {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

function rawBgVideoAt(config: Record<string, unknown> | null, index: number): Record<string, unknown> | null {
  if (!config) return null;
  const arr = (config as { bgVideos?: unknown }).bgVideos;
  if (!Array.isArray(arr)) return null;
  const raw = arr[index];
  return raw && typeof raw === "object" ? (raw as Record<string, unknown>) : null;
}

function sourceLabel(kind: WindowEditKind | null): string {
  if (kind === "upload") return "อัปโหลด";
  if (kind === "ai") return "AI";
  if (kind === "motion") return "โมชัน";
  return "สต็อก";
}

// Infer a window's source kind from its asset filename — used when `provider` metadata is
// absent (an edited window has its stale provider stripped by mergeWindowEdits after apply).
// broll-window routes stamp the kind into the basename: broll-ai-* / broll-upload-* / stock-*.
function inferKindFromSrc(src: unknown): WindowEditKind {
  const s = typeof src === "string" ? src : "";
  if (isMotionBrollUri(s)) return "motion";
  if (s.includes("/broll-ai-")) return "ai";
  if (s.includes("/broll-upload-")) return "upload";
  return "stock";
}

function entrySourceKind(entry: Record<string, unknown> | null): WindowEditKind {
  if (entry?.provider === "motion" || isMotionBrollUri(entry?.src)) return "motion";
  if (entry?.provider === "kie-ai" || entry?.provider === "runpod") return "ai";
  return inferKindFromSrc(entry?.src);
}

// Source badge for a live bgVideos entry: both the legacy Cloud path and Hero
// RunPod path are AI; otherwise fall back to filename inference after apply.
function entrySourceLabel(entry: Record<string, unknown> | null): string {
  // HERO-44: a window the customer was left to fill has no asset to attribute.
  if (entry && !entry.src) return "ยังว่าง";
  const override = windowSourceLabelOverride(entry);
  if (override) return override;
  const provider = entry?.provider;
  if (provider === "motion") return "โมชัน";
  if (provider === "kie-ai" || provider === "runpod") return "AI";
  if (typeof provider === "string" && provider) return "สต็อก";
  return sourceLabel(entrySourceKind(entry));
}

function editableInternalSrc(raw: unknown): string | null {
  if (typeof raw !== "string" || !raw.trim()) return null;
  let src = raw.trim();
  if (isMotionBrollUri(src)) return src;
  if (/^https?:\/\//i.test(src)) {
    try { src = new URL(src).pathname; } catch { return null; }
  }
  const queryAt = src.search(/[?#]/);
  if (queryAt !== -1) src = src.slice(0, queryAt);
  if (src.startsWith("/renders/")) src = `/api/renders/${src.slice("/renders/".length)}`;
  return /^\/api\/(renders|stocks)\/[\w.-]+\.mp4$/.test(src) ? src : null;
}

const IMAGE_EXTS = new Set(["jpg", "jpeg", "png", "webp"]);
const VIDEO_EXTS = new Set(["mp4", "mov", "webm"]);
const MAX_IMAGE_BYTES = 20 * 1024 * 1024;
const MAX_VIDEO_BYTES = 200 * 1024 * 1024;

function fileExt(name: string): string {
  return name.split(".").pop()?.toLowerCase() ?? "";
}

export type BrollInspectorTab = "search" | "motion" | "upload" | "ai";
type Tab = BrollInspectorTab;
type SearchCandidate = { id: string; provider: "pexels" | "pixabay"; thumb: string; videoUrl: string; duration: number; title: string };

function MotionInspectorThumbnail({
  config,
  look,
  animate = true,
  className,
}: {
  config: MotionTemplateConfig;
  /** The open clip's, so the picture here is the one its next render draws. */
  look: unknown;
  animate?: boolean;
  className?: string;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    if (!animate) {
      paintMotionBrollCanvas(canvas, config, 0.72, { look });
      return;
    }
    let raf = 0;
    const startedAt = performance.now();
    const tick = (now: number) => {
      const elapsedSec = ((now - startedAt) / 1000) % 3.2;
      paintMotionBrollCanvas(canvas, config, elapsedSec / 3.2, { look });
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [animate, config, look]);
  return (
    <canvas
      ref={canvasRef}
      width={360}
      height={640}
      className={className ?? "h-full w-full object-contain"}
    />
  );
}

// ── Bottom "อัปเดตวิดีโอ" bar — mounted at the PostPhase/PostPhaseMobile screen
// level (not inside the inspector) so it stays visible while the user keeps editing
// more windows with the inspector closed. ──────────────────────────────────────
/** New look: what comes first while changed pictures are not in the video yet. */
export function PicturesFirst({ count, label, busy }: { count: number; label: string | null | undefined; busy: boolean }) {
  return (
    <span data-pictures-first="" role="status" className="flex min-w-0 flex-col gap-0.5" style={{ fontSize: 13, lineHeight: 1.5 }}>
      <strong style={{ color: color.text, fontWeight: 700 }}>
        {label ?? `ขั้น 1: อัปเดตภาพที่เปลี่ยน ${count} จุดก่อน`}
      </strong>
      <span style={{ color: color.textSecondary }}>
        {busy ? "เสร็จแล้วจึงส่งออกวิดีโอได้" : "กดปุ่มที่แถบล่าง แล้วจึงส่งออกวิดีโอ"}
      </span>
    </span>
  );
}

export function WindowEditsBottomBar({ ed, newLook }: { ed: PostPhaseEditor; newLook?: boolean }) {
  if (ed.pendingBrollEditCount === 0) return null;
  const busy = !!ed.applyingWindows && ed.applyingWindows.phase !== "disconnected";
  const pending = !!ed.applyingWindows;
  return (
    <div
      className={`flex shrink-0 items-center justify-end gap-3 px-4 py-2 ${newLook ? "flex-wrap gap-y-1 sm:flex-nowrap" : ""}`}
      style={{
        position: "sticky",
        bottom: "0",
        zIndex: 38,
        background: "rgba(18,18,29,.96)",
        borderTop: `1px solid ${color.cardBorder}`,
        boxShadow: "0 -14px 30px rgba(0,0,0,.24)",
        paddingBottom: "calc(8px + env(safe-area-inset-bottom))",
      }}
    >
      {newLook && (
        <span data-pictures-first="" className="w-full sm:hidden" style={{ fontSize: 13, color: color.text }}>
          <strong>{ed.applyingWindowsLabel ?? `ขั้น 1 อัปเดตภาพ ${ed.pendingBrollEditCount} จุด`}</strong>
          <span className="whitespace-nowrap"> → ขั้น 2 ส่งออกวิดีโอ</span>
        </span>
      )}
      <span className="mr-auto hidden sm:flex sm:flex-col" style={{ lineHeight: 1.35 }}>
        <span style={{ fontSize: 11.5, color: color.warning }}>
          {Array.from(ed.windowEdits.values()).some((edit) => edit.src && edit.enabled !== false)
            ? "เห็นภาพที่เลือกบนตัวอย่างแล้ว"
            : "ตัวอย่างยังเป็นวิดีโอเดิม"}
        </span>
        <span style={{ fontSize: 10.5, color: color.textFaint }}>
          {newLook
            ? "ขั้น 1: อัปเดตภาพเข้าวิดีโอ ฟรี ไม่ใช้นาทีเพิ่ม · ขั้น 2: ส่งออกวิดีโอ"
            : <>แก้ B-roll ไว้ {ed.pendingBrollEditCount} จุด · กดอัปเดตครั้งเดียวเพื่อเรนเดอร์ทั้งคลิป</>}
        </span>
      </span>
      <button
        type="button"
        onClick={ed.undoWindowEdits}
        disabled={pending || !ed.canUndoWindowEdits}
        aria-label="เลิกทำการแก้ B-roll"
        title="เลิกทำ"
        className="flex min-h-11 min-w-11 items-center justify-center lg:min-h-9 lg:min-w-9"
        style={{
          border: "none",
          background: "none",
          color: ed.canUndoWindowEdits ? color.textSecondary : color.textFaintest,
          cursor: pending || !ed.canUndoWindowEdits ? "default" : "pointer",
        }}
      >
        <Undo2 size={15} />
      </button>
      <button
        type="button"
        onClick={ed.redoWindowEdits}
        disabled={pending || !ed.canRedoWindowEdits}
        aria-label="ทำซ้ำการแก้ B-roll"
        title="ทำซ้ำ"
        className="flex min-h-11 min-w-11 items-center justify-center lg:min-h-9 lg:min-w-9"
        style={{
          border: "none",
          background: "none",
          color: ed.canRedoWindowEdits ? color.textSecondary : color.textFaintest,
          cursor: pending || !ed.canRedoWindowEdits ? "default" : "pointer",
        }}
      >
        <Redo2 size={15} />
      </button>
      <BtnPrimary
        onClick={() => void ed.applyWindowEdits()}
        disabled={busy}
        style={{ padding: "7px 16px", fontSize: 12.5, ...(busy ? { opacity: 0.75, cursor: "wait" } : {}) }}
      >
        {busy ? ed.applyingWindowsLabel
          : pending ? "ตรวจสถานะอีกครั้ง"
            : newLook ? `อัปเดตวิดีโอ ${ed.pendingBrollEditCount} จุด · ฟรี`
            : `อัปเดตวิดีโอ (${ed.pendingBrollEditCount} จุด) — ฟรี ไม่ใช้นาทีเพิ่ม`}
      </BtnPrimary>
    </div>
  );
}

/** Blocks destructive navigation and stale export while browser-only B-roll edits are pending. */
export function PendingBrollChangesDialog({ ed }: { ed: PostPhaseEditor }) {
  const intent = ed.pendingBrollIntent;
  const count = ed.pendingBrollEditCount;
  const isExport = intent === "export";
  return (
    <AlertDialog
      open={intent !== null}
      onOpenChange={(open) => {
        if (!open) ed.cancelPendingBrollIntent();
      }}
    >
      <AlertDialogContent
        className="w-[calc(100%_-_28px)] max-w-md border"
        overlayClassName="z-[80]"
        style={{
          zIndex: 81,
          background: color.bg1,
          borderColor: color.cardBorder,
          color: color.text,
          borderRadius: radius.cardLg,
        }}
      >
        <AlertDialogHeader>
          <AlertDialogTitle style={{ font: `600 17px ${font.heading}`, color: color.text }}>
            {isExport ? `มี B-roll ที่ยังไม่ได้อัปเดต ${count} จุด` : "กำลังจะสร้างโปรเจกต์ใหม่"}
          </AlertDialogTitle>
          <AlertDialogDescription style={{ color: color.textSecondary, lineHeight: 1.7 }}>
            {isExport
              ? "ระบบต้องอัปเดต B-roll ลงวิดีโอก่อน จึงจะส่งออกโดยไม่ทำให้รูปหรือคลิปที่เลือกหาย"
              : (
                <>
                  มี B-roll ที่ยังไม่ได้อัปเดต {count} จุด งานเดิมยังอยู่ในรายการโปรเจกต์
                  การอัปเดต B-roll ครั้งนี้ฟรีและไม่ใช้นาทีเพิ่ม เลือกบันทึก B-roll
                  ในงานเดิมก่อน หรือทิ้งเฉพาะการแก้ B-roll แล้วสร้างโปรเจกต์ใหม่
                </>
              )}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter className="mt-2 flex-col gap-2 sm:flex-row sm:space-x-0">
          <AlertDialogCancel
            style={{ minHeight: 44, borderColor: color.cardBorder, background: "transparent", color: color.textSecondary }}
          >
            กลับไปตรวจ
          </AlertDialogCancel>
          {!isExport && (
            <AlertDialogAction
              onClick={ed.discardPendingBrollAndContinue}
              style={{ minHeight: 44, background: "rgba(248,113,113,.12)", color: color.danger, border: `1px solid ${color.danger}` }}
            >
              ทิ้ง B-roll แล้วสร้างโปรเจกต์ใหม่
            </AlertDialogAction>
          )}
          <AlertDialogAction
            onClick={() => void ed.applyPendingBrollAndContinue()}
            style={{ minHeight: 44, background: color.gradientPrimary, color: color.text }}
          >
            {isExport ? "อัปเดต B-roll แล้วส่งออก" : "อัปเดต B-roll แล้วสร้างโปรเจกต์ใหม่"}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

type StarterImageAllowance = {
  eligible: boolean;
  remainingImages: number;
  limitImages: number;
} | null | undefined;

export function BrollWindowInspector({
  ed,
  videoJobId,
  fullBrollEditEnabled,
  sceneRerollEnabled,
  sceneRerollUnavailableReason,
  starterImageAllowance,
  brollRegionPreference,
  projectStylePack,
  initialTab,
  initialMotionThemeId,
  initialMotionRequestKey,
}: {
  ed: PostPhaseEditor;
  videoJobId: string | null;
  fullBrollEditEnabled: boolean;
  sceneRerollEnabled: boolean;
  sceneRerollUnavailableReason?: string;
  starterImageAllowance?: StarterImageAllowance;
  brollRegionPreference?: BrollRegionPreference;
  projectStylePack?: ProjectStylePack | null;
  initialTab?: BrollInspectorTab | null;
  initialMotionThemeId?: MotionThemeId | null;
  initialMotionRequestKey?: number;
}) {
  const isMobile = useIsMobile();
  const index = ed.selectedWindow;

  const spans = ed.brollTimelineSpans;
  const span = index != null ? spans.find((s) => s.index === index) ?? null : null;

  // ── per-window form state — reset whenever the selected window changes ──────
  const [tab, setTab] = useState<Tab>(
    fullBrollEditEnabled && initialTab ? initialTab : fullBrollEditEnabled ? "search" : "ai",
  );
  const [searchKeyword, setSearchKeyword] = useState("");
  const [searchLoading, setSearchLoading] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [searchErrorNeedsKeys, setSearchErrorNeedsKeys] = useState(false);
  const [searchCandidates, setSearchCandidates] = useState<SearchCandidate[] | null>(null);
  const [selectingId, setSelectingId] = useState<string | null>(null);

  const [uploadBusy, setUploadBusy] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);

  const [aiBusy, setAiBusy] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [selectedTreatment, setSelectedTreatment] = useState<TreatmentPresetId | "">("");
  const [customPrompt, setCustomPrompt] = useState("");
  const [showCustomPrompt, setShowCustomPrompt] = useState(false);
  const [aiInsufficient, setAiInsufficient] = useState<
    | { kind: "allowance" }
    | { kind: "credits"; need: number; balance: number }
    | null
  >(null);
  const [allowanceRemaining, setAllowanceRemaining] = useState(
    starterImageAllowance?.eligible ? starterImageAllowance.remainingImages : null,
  );
  const [pendingRerollRequestId, setPendingRerollRequestId] = useState<string | null>(null);
  const autoRecoveryAttemptRef = useRef<string | null>(null);

  const [motionThemeFilter, setMotionThemeFilter] = useState<MotionThemeId>(
    initialMotionThemeId ?? "doodle-explainer",
  );
  const [selectedMotionTemplateId, setSelectedMotionTemplateId] = useState<MotionTemplateId>(
    motionTemplatesForTheme(initialMotionThemeId ?? "doodle-explainer")[0]?.id ?? "doodle.hook-character",
  );
  const [motionMascot, setMotionMascot] = useState<MotionMascotId>("stickman-scarf");
  const [motionHeader, setMotionHeader] = useState("");
  const [motionTitle, setMotionTitle] = useState("");
  const [motionSubtitle, setMotionSubtitle] = useState("");
  const [motionBadge, setMotionBadge] = useState("");
  const [motionLeft, setMotionLeft] = useState("");
  const [motionRight, setMotionRight] = useState("");
  const [styleCommunityMotionOpen, setStyleCommunityMotionOpen] = useState(false);

  const rawEntry = index != null ? rawBgVideoAt(ed.previewConfig, index) : null;
  const clipLook = (ed.previewConfig as { look?: unknown } | null)?.look;
  /** A card is written by the rules of the clip that will draw it. */
  const inClipLook = <T,>(plan: () => T): T => withLookText(clipLook, plan);

  const windowCopy = useMemo(() => index != null && Array.isArray(ed.captions)
    ? withLookText(clipLook, () => motionWindowCopy(spans, ed.captions, ed.preview))
    : [], [index, spans, ed.captions, ed.preview, clipLook]);
  function captionTextForSpan(targetSpan: typeof span): string {
    return targetSpan ? windowCopy[spans.indexOf(targetSpan)]?.text ?? "" : "";
  }

  function currentBrandCi() {
    return directionForInsert(ed.previewConfig, ed.activeTemplateId, ed.captions.map(c => c.text).join(" "), ed.cfg) ?? {
      primaryColor: ed.cfg.accentColor,
      accentColor: ed.cfg.textColor,
      fontFamily: ed.cfg.fontFamily,
    };
  }

  useEffect(() => {
    const staged = index != null ? ed.windowEdits.get(index) : undefined;
    const initialMotion =
      normalizeMotionTemplateConfig(staged?.motionTemplate) ??
      normalizeMotionTemplateConfig(rawEntry?.motionTemplate) ??
      (() => {
        const parsedId = parseMotionTemplateIdFromUri(staged?.src ?? rawEntry?.src);
        return parsedId ? normalizeMotionTemplateConfig({ templateId: parsedId }) : null;
      })();
    const forcedTab = fullBrollEditEnabled && initialTab ? initialTab : null;
    const forcedMotionTheme = fullBrollEditEnabled && initialMotionThemeId ? initialMotionThemeId : null;

    setTab(
      forcedTab ??
        (initialMotion
          ? "motion"
          : fullBrollEditEnabled
            ? "search"
            : "ai"),
    );
    setSearchLoading(false);
    setSearchError(null);
    setSearchErrorNeedsKeys(false);
    setSearchCandidates(null);
    setSelectingId(null);
    setUploadBusy(false);
    setUploadError(null);
    setAiBusy(false);
    setAiError(null);
    setAiInsufficient(null);
    setSelectedTreatment("");
    setCustomPrompt("");
    setShowCustomPrompt(false);
    setSearchKeyword(seedSearchKeyword(rawEntry?.keyword));

    const initialMotionTheme = initialMotion
      ? (initialMotion.themeId ?? motionTemplate(initialMotion.templateId)?.themeId ?? "doodle-explainer")
      : null;

    if (initialMotion && (!forcedMotionTheme || initialMotionTheme === forcedMotionTheme)) {
      // `initialMotion` is already normalized: a field it leaves empty is one the card
      // does not draw, so the box stays empty instead of showing the catalog's sample.
      setMotionThemeFilter(initialMotionTheme ?? "doodle-explainer");
      setSelectedMotionTemplateId(initialMotion.templateId);
      setMotionMascot(initialMotion.mascot ?? initialMotion.props?.mascot ?? "stickman-scarf");
      setMotionHeader(initialMotion.headerText ?? "");
      setMotionTitle(initialMotion.title ?? "");
      setMotionSubtitle(initialMotion.subtitle ?? "");
      setMotionBadge(initialMotion.badgeText ?? "");
      setMotionLeft(initialMotion.leftText ?? "");
      setMotionRight(initialMotion.rightText ?? "");
    } else if (span && index != null) {
      const targetTheme = forcedMotionTheme ?? motionThemeFilter;
      const posIdx = Math.max(0, spans.findIndex((s) => s.index === index));
      const planned = inClipLook(() => planMotionSceneForWindow({
        themeId: targetTheme,
        windowIndex: posIdx,
        totalWindows: Math.max(1, spans.length),
        captionText: captionTextForSpan(span),
        brandCi: currentBrandCi(),
        mascot: motionMascot,
      }));
      setMotionThemeFilter(planned.themeId);
      setSelectedMotionTemplateId(planned.templateId);
      showMotionCopy(captionTextForSpan(span) ? planned : null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fullBrollEditEnabled, index]);

  useEffect(() => {
    if (!fullBrollEditEnabled || index == null || !span) return;
    if (initialTab === "motion") setTab("motion");
    if (!initialMotionThemeId) return;
    const posIdx = Math.max(0, spans.findIndex((s) => s.index === index));
    const request = {
      themeId: initialMotionThemeId,
      windowIndex: posIdx,
      totalWindows: Math.max(1, spans.length),
      captionText: captionTextForSpan(span),
      brandCi: currentBrandCi(),
      mascot: motionMascot,
    };
    // A deliberate theme launch wins over automatic narrative direction.
    const suggested = inClipLook(() => planMotionSceneForWindow(request));
    const planned = suggested.themeId === initialMotionThemeId ? suggested
      : inClipLook(() => planMotionSceneForWindow({ ...request, templateId: motionTemplatesForTheme(initialMotionThemeId)[0]?.id }));
    setMotionThemeFilter(initialMotionThemeId);
    setSelectedMotionTemplateId(planned.templateId);
    showMotionCopy(request.captionText ? planned : null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fullBrollEditEnabled, initialTab, initialMotionThemeId, initialMotionRequestKey]);

  useEffect(() => {
    if (!sceneRerollEnabled && tab === "ai" && fullBrollEditEnabled) setTab("search");
  }, [fullBrollEditEnabled, sceneRerollEnabled, tab]);

  useEffect(() => {
    setAllowanceRemaining(
      starterImageAllowance?.eligible ? starterImageAllowance.remainingImages : null,
    );
  }, [starterImageAllowance]);

  // Edge case: a selection with no matching real window (fail-open single-block
  // fallback / stale index after an apply changed bgVideos length) — nothing to
  // edit here, close instead of showing a broken panel.
  useEffect(() => {
    if (index != null && !span) ed.setSelectedWindow(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [index, span]);

  // A response can disappear after the eighth allowance image (or after a
  // credit-funded request). Resume that exact durable request on reopen before
  // consulting today's live funding state. The server replays by requestId
  // before admission, so this never creates a second reservation.
  useEffect(() => {
    autoRecoveryAttemptRef.current = null;
    if (!videoJobId || index == null || !span) {
      setPendingRerollRequestId(null);
      return;
    }
    const pending = readPendingBrollSceneReroll(window.localStorage, videoJobId, index);
    setPendingRerollRequestId(pending?.requestId ?? null);
    if (pending && autoRecoveryAttemptRef.current !== pending.requestId) {
      autoRecoveryAttemptRef.current = pending.requestId;
      void handleGenerate(pending.requestId);
    }
    // handleGenerate is deliberately omitted: this effect is keyed to the
    // durable operation/scene, not to each render of the editor controls.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [index, span?.index, videoJobId]);

  if (index == null || !span) return null;

  const existingEdit = ed.windowEdits.get(index) ?? null;
  const windowStyle = ed.brollWindowStyle(index);
  const currentSourceLabel = existingEdit?.kind
    ? sourceLabel(existingEdit.kind)
    : entrySourceLabel(rawEntry);
  const positionLabel = (spans.findIndex((s) => s.index === index) + 1) || index + 1;
  const enabled = ed.isBrollWindowEnabled(index);
  const windowDurationSec = (span.endMs - span.startMs) / 1_000;
  const previousSpan = positionLabel > 1 ? spans[positionLabel - 2] : null;
  const nextSpan = positionLabel < spans.length ? spans[positionLabel] : null;
  const canMoveBoundaryEarlier = Boolean(
    nextSpan && canMoveBrollBoundaryExactly(spans, index, span.endMs - 500),
  );
  const canMoveBoundaryLater = Boolean(
    nextSpan && canMoveBrollBoundaryExactly(spans, index, span.endMs + 500),
  );

  const genCost = HERO_AI_IMAGE_CREDITS;
  const currentSourceKind = existingEdit?.kind ?? entrySourceKind(rawEntry);
  const canGenerateAiFromCurrentSource = canGenerateHeroBrollFromSource(currentSourceKind);
  const isStockToAi = currentSourceKind === "stock";
  const allowanceEligible = starterImageAllowance?.eligible === true;
  const fundingLabel = allowanceEligible
    ? `สิทธิ์ทดลอง 1 ภาพ · เหลือ ${allowanceRemaining ?? starterImageAllowance.remainingImages}/${starterImageAllowance.limitImages}`
    : `${genCost} เครดิต`;

  function close() { ed.setSelectedWindow(null); }

  function shiftEndBoundary(deltaMs: number) {
    if (index == null || !span) return;
    const moved = ed.moveBrollBoundary(index, span.endMs + deltaMs);
    if (moved == null) toast.error("ช่วง B-roll นี้ยังปรับจังหวะตัดไม่ได้");
  }

  function markEdited(
    kind: WindowEditKind,
    src: string,
    keyword?: string,
    label?: string,
    clipDuration?: number,
    imageJobId?: string,
    stillImage = false,
    motionConfig?: MotionTemplateConfig,
  ) {
    // HERO-44: a pick on a window that is off (an unfilled slot, or a presenter window of an
    // uploaded clip) also turns it on, so one free update is enough to see the result.
    const turnsOn = pickTurnsWindowOn({
      currentlyEnabled: ed.isBrollWindowEnabled(index!),
      stagedEnabled: ed.windowEdits.get(index!)?.enabled,
    });
    ed.setWindowEdit(index!, {
      src,
      kind,
      ...(turnsOn ? { enabled: true } : {}),
      ...(keyword ? { keyword } : {}),
      ...(typeof clipDuration === "number" ? { clipDuration } : {}),
      label: label ?? sourceLabel(kind),
      // Supplying undefined intentionally clears a previously staged AI candidate
      // when the creator chooses Stock/Upload instead.
      imageJobId,
      stillImage,
      motionTemplate: motionConfig,
    });
    toast.success(
      kind === "ai"
        ? "สร้างภาพสำเร็จ — เลือกใช้แล้ว"
        : kind === "motion"
          ? "ตั้งค่าฉากโมชันแล้ว — ดูตัวอย่างบนเวทีได้ทันที"
          : "เปลี่ยนคลิปแล้ว",
    );
  }

  function showMotionCopy(config: MotionTemplateConfig | null) {
    setMotionHeader(config?.headerText ?? "");
    setMotionTitle(config?.title ?? "");
    setMotionSubtitle(config?.subtitle ?? "");
    setMotionBadge(config?.badgeText ?? "");
    setMotionLeft(config?.leftText ?? "");
    setMotionRight(config?.rightText ?? "");
  }

  function scriptedMotionConfig(
    template: MotionTemplateId | MotionTemplateConfig,
    typed?: Parameters<typeof pickedMotionInsert>[0]["typed"],
  ) {
    const config = inClipLook(() => pickedMotionInsert({
      template,
      index: Math.max(0, spans.findIndex((s) => s.index === index)),
      count: Math.max(1, spans.length),
      captionText: captionTextForSpan(span),
      mascot: motionMascot,
      brandCi: currentBrandCi(),
      typed,
      span: span ?? undefined,
      speech: [ed.preview?.words, ed.captions],
    }));
    if (!config) toast.error("ช่วงนี้ไม่มีคำพูด พิมพ์ข้อความในการ์ดหรือเลือกช่วงอื่น");
    return config;
  }

  function buildActiveMotionConfig() {
    return scriptedMotionConfig(selectedMotionTemplateId, {
      headerText: motionHeader.slice(0, 64),
      title: motionTitle.slice(0, 80),
      subtitle: motionSubtitle.slice(0, 140),
      badgeText: motionBadge.slice(0, 40),
      leftText: motionLeft.slice(0, 64),
      rightText: motionRight.slice(0, 64),
    });
  }

  function handlePickMotionTemplate(tplId: MotionTemplateId) {
    const tpl = motionTemplate(tplId);
    if (!tpl) return;
    setSelectedMotionTemplateId(tpl.id);
    setMotionThemeFilter(tpl.themeId);
    // A different layout reads the window again: the previous layout's lines
    // ("SPECIAL REPORT", a badge) do not belong on the new one.
    const config = scriptedMotionConfig(tpl.id);
    if (!config) {
      showMotionCopy(null);
      return;
    }
    showMotionCopy(config);
    markEdited("motion", buildMotionBrollUri(tpl.id), tpl.id, `โมชัน · ${tpl.thaiLabel}`, undefined, undefined, false, config);
  }

  function handleAutoPlanCurrentWindow(themeId: MotionThemeId = motionThemeFilter) {
    if (index == null || !span) return;
    if (!captionTextForSpan(span)) {
      toast.error("ช่วงนี้ไม่มีคำพูด พิมพ์ข้อความในการ์ดหรือเลือกช่วงอื่น");
      return;
    }
    const posIdx = Math.max(0, spans.findIndex((s) => s.index === index));
    const planned = inClipLook(() => timeMotionCard(planMotionSceneForWindow({
      themeId,
      windowIndex: posIdx,
      totalWindows: Math.max(1, spans.length),
      captionText: captionTextForSpan(span),
      mascot: motionMascot,
      brandCi: currentBrandCi(),
    }), span, ed.preview?.words, ed.captions));
    const tpl = motionTemplate(planned.templateId);
    setMotionThemeFilter(planned.themeId);
    setSelectedMotionTemplateId(planned.templateId);
    setMotionHeader(planned.headerText ?? "");
    setMotionTitle(planned.title ?? "");
    setMotionSubtitle(planned.subtitle ?? "");
    setMotionBadge(planned.badgeText ?? "");
    setMotionLeft(planned.leftText ?? "");
    setMotionRight(planned.rightText ?? "");
    markEdited(
      "motion",
      buildMotionBrollUri(planned.templateId),
      planned.templateId,
      `โมชัน · ${tpl?.thaiLabel ?? planned.templateId}`,
      undefined,
      undefined,
      false,
      planned,
    );
  }

  function handleApplyMotionThemeWholeClip(themeId: MotionThemeId = motionThemeFilter) {
    if (spans.length === 0) return;
    const brandCi = currentBrandCi();
    const themeMeta = MOTION_THEMES.find((t) => t.id === themeId);
    const updates = spans.flatMap((s, posIdx) => {
      const captionText = captionTextForSpan(s);
      if (!captionText) return [];
      const planned = inClipLook(() => timeMotionCard(planMotionSceneForWindow({
        themeId,
        windowIndex: posIdx,
        totalWindows: spans.length,
        captionText,
        mascot: motionMascot,
        brandCi,
      }), s, ed.preview?.words, ed.captions));
      const tpl = motionTemplate(planned.templateId);
      const turnsOn = pickTurnsWindowOn({
        currentlyEnabled: ed.isBrollWindowEnabled(s.index),
        stagedEnabled: ed.windowEdits.get(s.index)?.enabled,
      });
      if (s.index === index) {
        setMotionThemeFilter(planned.themeId);
        setSelectedMotionTemplateId(planned.templateId);
        setMotionHeader(planned.headerText ?? "");
        setMotionTitle(planned.title ?? "");
        setMotionSubtitle(planned.subtitle ?? "");
        setMotionBadge(planned.badgeText ?? "");
        setMotionLeft(planned.leftText ?? "");
        setMotionRight(planned.rightText ?? "");
      }
      return {
        index: s.index,
        edit: {
          src: buildMotionBrollUri(planned.templateId),
          kind: "motion" as WindowEditKind,
          ...(turnsOn ? { enabled: true } : {}),
          keyword: planned.templateId,
          label: `โมชัน · ${tpl?.thaiLabel ?? planned.templateId}`,
          imageJobId: undefined,
          stillImage: false,
          motionTemplate: planned,
        },
      };
    });
    if (!updates.length) {
      toast.error("ยังไม่มีคำพูดสำหรับทำการ์ดโมชัน");
      return;
    }
    ed.setWindowEdits(updates);
    const skipped = spans.length - updates.length;
    toast.success(`ใช้ธีม "${themeMeta?.thaiLabel ?? themeId}" แล้ว ${updates.length} ฉาก${skipped ? ` ข้าม ${skipped} ช่วงที่ไม่มีคำพูด` : ""}`);
  }

  function effectiveAsset(windowIndex: number): {
    src: string;
    keyword?: string;
    kind: WindowEditKind;
    label: string;
    stillImage: boolean;
    imageJobId?: string;
    motionTemplate?: MotionTemplateConfig;
  } | null {
    const raw = rawBgVideoAt(ed.previewConfig, windowIndex);
    const staged = ed.windowEdits.get(windowIndex);
    const src = editableInternalSrc(staged?.src ?? raw?.src);
    if (!src) return null;
    const rawKeyword = typeof raw?.keyword === "string" ? raw.keyword : undefined;
    const motionConfig =
      normalizeMotionTemplateConfig(staged?.motionTemplate) ??
      normalizeMotionTemplateConfig(raw?.motionTemplate) ??
      (() => {
        const parsed = parseMotionTemplateIdFromUri(src);
        return parsed ? normalizeMotionTemplateConfig({ templateId: parsed }) : null;
      })() ??
      undefined;
    return {
      src,
      keyword: staged?.keyword ?? rawKeyword,
      kind: staged?.kind ?? entrySourceKind(raw),
      label: staged?.label ?? entrySourceLabel(raw),
      stillImage: staged?.src ? staged.stillImage === true : raw?.stillImage === true,
      ...(staged?.imageJobId ? { imageJobId: staged.imageJobId } : {}),
      ...(motionConfig ? { motionTemplate: motionConfig } : {}),
    };
  }

  function swapWith(target: typeof previousSpan) {
    if (!target) return;
    const currentAsset = effectiveAsset(index!);
    const targetAsset = effectiveAsset(target.index);
    if (!currentAsset || !targetAsset) {
      toast.error("ย้ายคลิปนี้ไม่ได้ — ลองเปลี่ยนคลิปก่อนแล้วสลับอีกครั้ง");
      return;
    }
    if (currentAsset.imageJobId || targetAsset.imageJobId) {
      toast.error("ภาพ AI ใหม่นี้ต้องกดอัปเดตวิดีโอก่อน จึงจะสลับตำแหน่งได้");
      return;
    }
    ed.setWindowEdits([
      {
        index: index!,
        edit: {
          src: targetAsset.src,
          keyword: targetAsset.keyword,
          kind: targetAsset.kind,
          label: targetAsset.label,
          stillImage: targetAsset.stillImage,
          imageJobId: undefined,
          motionTemplate: targetAsset.motionTemplate,
        },
      },
      {
        index: target.index,
        edit: {
          src: currentAsset.src,
          keyword: currentAsset.keyword,
          kind: currentAsset.kind,
          label: currentAsset.label,
          stillImage: currentAsset.stillImage,
          imageJobId: undefined,
          motionTemplate: currentAsset.motionTemplate,
        },
      },
    ]);
    ed.setSelectedWindow(target.index);
    toast.success("สลับตำแหน่ง B-roll แล้ว");
  }

  async function handleSearch() {
    const kw = searchKeyword.trim();
    if (!kw) return;
    setSearchLoading(true);
    setSearchError(null);
    setSearchErrorNeedsKeys(false);
    setSearchCandidates(null);
    try {
      const res = await fetch("/api/videos/broll-window/search", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        // The project's Step-2 choices qualify this search exactly as they do
        // the render pipeline's — otherwise a swapped window silently ignores them.
        // The pinned Style Pack's Stock Mood is the SAME snapshot Step 2 shows
        // read-only, so a swapped window is searched with the style the creator
        // was promised; no pack = the pre-wave-1 body, unchanged.
        body: JSON.stringify({
          keyword: kw,
          brollRegionPreference,
          ...(projectStylePack ? { stockMood: projectStylePack.stockMood } : {}),
        }),
      });
      const d = await res.json().catch(() => null);
      if (!res.ok) {
        setSearchError(brollWindowSearchErrorMessage(res.status, d));
        setSearchErrorNeedsKeys(brollWindowSearchErrorNeedsApiKeys(d));
        return;
      }
      setSearchCandidates(Array.isArray(d?.candidates) ? d.candidates : []);
    } catch {
      setSearchError("เครือข่ายมีปัญหา — ลองใหม่อีกครั้ง");
    } finally {
      setSearchLoading(false);
    }
  }

  async function handleSelectCandidate(c: SearchCandidate) {
    setSelectingId(c.id);
    try {
      const res = await fetch("/api/videos/broll-window/select", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ videoUrl: c.videoUrl, provider: c.provider, keyword: searchKeyword.trim() }),
      });
      const d = await res.json().catch(() => null);
      if (!res.ok || !d?.src) {
        toast.error(brollWindowSelectErrorMessage(res.status, d));
        return;
      }
      markEdited("stock", d.src, searchKeyword.trim() || undefined, c.title || "สต็อก", d.clipDuration);
    } catch {
      toast.error("เครือข่ายมีปัญหา — ลองใหม่อีกครั้ง");
    } finally {
      setSelectingId(null);
    }
  }

  async function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setUploadError(null);
    const ext = fileExt(file.name);
    const isImage = IMAGE_EXTS.has(ext);
    const isVideo = VIDEO_EXTS.has(ext);
    if (!isImage && !isVideo) {
      setUploadError("รองรับเฉพาะรูป (jpg/png/webp) หรือวิดีโอ (mp4/mov/webm)");
      return;
    }
    const maxBytes = isImage ? MAX_IMAGE_BYTES : MAX_VIDEO_BYTES;
    if (file.size > maxBytes) {
      setUploadError(isImage ? "รูปใหญ่เกิน 20 MB" : "วิดีโอใหญ่เกิน 200 MB");
      return;
    }
    setUploadBusy(true);
    try {
      const form = new FormData();
      form.append("file", file);
      const res = await fetch("/api/videos/broll-window/upload", { method: "POST", body: form });
      const d = await res.json().catch(() => null);
      if (!res.ok || !d?.src) { setUploadError(d?.message ?? `อัปโหลดไม่สำเร็จ (${res.status})`); return; }
      markEdited("upload", d.src, undefined, "อัปโหลด", d.clipDuration, undefined, d.stillImage === true);
    } catch {
      setUploadError("เครือข่ายมีปัญหา — ลองใหม่อีกครั้ง");
    } finally {
      setUploadBusy(false);
    }
  }

  function enableThisWindow() {
    ed.setWindowEdit(index!, { enabled: true });
    toast.success("เปิด B-roll ช่วงนี้แล้ว");
  }

  async function handleGenerate(recoveryRequestId?: string) {
    if (!videoJobId) { setAiError("ไม่พบวิดีโอต้นฉบับ กรุณาโหลดโปรเจกต์ใหม่"); return; }
    const storage = window.localStorage;
    const pending = readPendingBrollSceneReroll(storage, videoJobId, index!);
    const requestId = recoveryRequestId ?? pending?.requestId ?? crypto.randomUUID();
    const isRecovery = Boolean(recoveryRequestId || pending);
    if (!isRecovery) {
      if (!sceneRerollEnabled) { setAiError("การลองภาพใหม่ยังไม่เปิดสำหรับคลิปนี้"); return; }
      // Money guard: a disabled window never renders its asset. Recovery skips
      // fresh admission because the exact request was already reserved.
      if (!enabled) { setAiError("ช่วงนี้ปิด B-roll อยู่ — เปิดก่อนจึงจะสร้างภาพได้ (กันเครดิตหายฟรี)"); return; }
      if (!canGenerateAiFromCurrentSource) { setAiError("ไฟล์อัปโหลดยังเปลี่ยนเป็นภาพ AI ไม่ได้"); return; }
      if (allowanceEligible && (allowanceRemaining ?? 0) <= 0) {
        setAiInsufficient({ kind: "allowance" });
        return;
      }
    }
    setAiBusy(true);
    setAiError(null);
    setAiInsufficient(null);
    if (!pending) {
      writePendingBrollSceneReroll(storage, {
        version: 1,
        videoJobId,
        sceneIndex: index!,
        requestId,
        createdAt: new Date().toISOString(),
      });
      setPendingRerollRequestId(requestId);
    }
    try {
      const res = await fetch("/api/videos/broll-window/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          requestId,
          videoJobId,
          sceneIndex: index!,
          durationSec: windowDurationSec,
          ...(selectedTreatment ? { treatment: selectedTreatment } : {}),
          ...(customPrompt.trim() ? { prompt: customPrompt.trim() } : {}),
        }),
      });
      const d = await res.json().catch(() => null);
      // A definite HTTP response closes this attempt. Only an ambiguous network
      // failure or an unconfirmed refund keeps the same id so retry cannot
      // reserve credits twice.
      if (d?.retrySameRequest !== true) {
        clearPendingBrollSceneReroll(storage, videoJobId, index!, requestId);
        setPendingRerollRequestId(null);
      }
      if (res.status === 402) {
        setAiInsufficient(d?.error === "allowance_exhausted"
          ? { kind: "allowance" }
          : { kind: "credits", need: d?.need ?? genCost, balance: d?.balance ?? 0 });
        return;
      }
      if (!res.ok || !d?.src) { setAiError(d?.message ?? `สร้างรูปไม่สำเร็จ (${res.status})`); return; }
      if (typeof d.allowanceRemaining === "number") setAllowanceRemaining(d.allowanceRemaining);
      markEdited("ai", d.src, undefined, "AI", d.clipDuration, d.imageJobId);
    } catch {
      setAiError("เครือข่ายมีปัญหา — ลองใหม่อีกครั้ง");
    } finally {
      setAiBusy(false);
    }
  }

  const currentAssetPreview = effectiveAsset(index);
  const hasPendingWindowEdit = index !== null && ed.windowEdits.has(index);

  const header = (
    <div className="flex flex-col gap-2.5">
      <div className="flex items-center justify-between gap-2">
        <div className="flex flex-col gap-0.5">
          <span style={{ font: `600 13.5px ${font.heading}`, color: color.text }}>ฉากที่ {positionLabel}</span>
          <span style={{ fontSize: 11, color: color.textFaint }}>{fmtMs(span.startMs)} – {fmtMs(span.endMs)} · {currentSourceLabel}</span>
        </div>
        <button
          onClick={close}
          aria-label="ปิดแผงแก้ B-roll"
          className="flex min-h-11 min-w-11 items-center justify-center lg:min-h-9 lg:min-w-9"
          style={{ background: "none", border: "none", color: color.textSecondary, cursor: "pointer", padding: 0 }}
        >
          <X size={18} />
        </button>
      </div>
      <div className="flex flex-col gap-1.5">
        <span style={{ fontSize: 10.5, color: color.textFaintest }}>
          ภาพที่กำลังแก้ · {currentAssetPreview?.label ?? currentSourceLabel}
        </span>
        <div
          className="flex w-full items-center justify-center overflow-hidden"
          style={{
            aspectRatio: "16/9",
            borderRadius: radius.card,
            border: `1px solid ${color.cardBorder}`,
            background: "#050507",
          }}
        >
          {currentAssetPreview ? (
            isMotionBrollUri(currentAssetPreview.src) && currentAssetPreview.motionTemplate ? (
              <MotionInspectorThumbnail
                key={`${currentAssetPreview.src}-${JSON.stringify(currentAssetPreview.motionTemplate)}`}
                config={currentAssetPreview.motionTemplate}
                look={clipLook}
                animate
              />
            ) : (
              <video
                key={currentAssetPreview.src}
                src={currentAssetPreview.src}
                aria-label={`ตัวอย่าง B-roll ฉากที่ ${positionLabel}`}
                muted
                loop
                autoPlay
                playsInline
                preload="metadata"
                className="h-full w-full object-contain"
              />
            )
          ) : (
            <span className="px-4 text-center" style={{ fontSize: 11.5, lineHeight: 1.6, color: color.textFaint }}>
              {rawEntry && !rawEntry.src
                ? emptyWindowHint(sceneRerollEnabled)
                : "ไม่พบไฟล์ตัวอย่างของฉากนี้"}
            </span>
          )}
        </div>
      </div>
      {fullBrollEditEnabled && nextSpan && (
        <div
          className="flex flex-col gap-2"
          style={{
            padding: "10px 12px",
            borderRadius: radius.card,
            border: `1px solid ${color.cardBorder}`,
            background: "rgba(255,255,255,.025)",
          }}
        >
          <div className="flex items-center justify-between gap-3">
            <span
              className="flex items-center gap-1"
              title="จุดที่ภาพเปลี่ยนจากฉากนี้ไปฉากถัดไป"
              style={{ fontSize: 11.5, color: color.textSecondary }}
            >
              จังหวะตัด <CircleHelp size={11} aria-hidden="true" />
            </span>
            <span style={{ fontSize: 11, color: color.primary300, fontVariantNumeric: "tabular-nums" }}>
              {(span.endMs / 1_000).toFixed(1)} วิ
            </span>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <BtnSecondary
              onClick={() => shiftEndBoundary(-500)}
              disabled={!canMoveBoundaryEarlier}
              title="ให้ฉากถัดไปเริ่มเร็วขึ้น 0.5 วินาที"
              style={{ minHeight: 40, opacity: canMoveBoundaryEarlier ? 1 : 0.45 }}
            >
              <span className="flex items-center justify-center gap-1"><ArrowLeft size={12} /> 0.5 วิ</span>
            </BtnSecondary>
            <BtnSecondary
              onClick={() => shiftEndBoundary(500)}
              disabled={!canMoveBoundaryLater}
              title="ให้ฉากนี้อยู่นานขึ้น 0.5 วินาที"
              style={{ minHeight: 40, opacity: canMoveBoundaryLater ? 1 : 0.45 }}
            >
              <span className="flex items-center justify-center gap-1">0.5 วิ <ArrowRight size={12} /></span>
            </BtnSecondary>
          </div>
          <span style={{ fontSize: 10.5, color: color.textFaint, lineHeight: 1.45 }}>
            บนคอมลากเส้นแบ่งใน Timeline ได้ · แต่ละช่วงอย่างน้อย 1 วินาที
          </span>
        </div>
      )}
      {fullBrollEditEnabled && (
        <div
          className="flex items-center gap-3"
          style={{
            minHeight: 52,
            padding: "8px 10px",
            borderRadius: radius.card,
            background: enabled ? "rgba(52,211,153,.07)" : "rgba(255,255,255,.035)",
            border: `1px solid ${enabled ? "rgba(52,211,153,.20)" : color.cardBorder}`,
          }}
        >
          {enabled ? <Eye size={17} color={color.success} /> : <EyeOff size={17} color={color.textFaint} />}
          <div className="min-w-0 flex-1">
            <div style={{ fontSize: 12.5, color: color.text }}>แสดง B-roll ช่วงนี้</div>
            <div style={{ fontSize: 10.5, color: color.textFaint }}>
              {ed.preview?.avatarModel === "upload-cutaway"
                ? enabled
                  ? "ช่วงนี้แสดงภาพ B-roll"
                  : "ช่วงนี้แสดงคลิป Avatar ต้นฉบับ"
                : enabled
                  ? "ช่วงนี้แสดงภาพ B-roll"
                  : "ช่วงนี้ใช้พื้นหลังเรียบ"}
            </div>
          </div>
          <Toggle
            on={enabled}
            onChange={(next) => {
              ed.setWindowEdit(index!, { enabled: next });
              toast.success(next
                ? "เปิด B-roll ไว้แล้ว — กดอัปเดตวิดีโอเพื่อใช้"
                : "ปิด B-roll ไว้แล้ว — กดอัปเดตวิดีโอเพื่อใช้");
            }}
            ariaLabel={enabled ? "ปิด B-roll ช่วงนี้" : "เปิด B-roll ช่วงนี้"}
          />
        </div>
      )}
      {fullBrollEditEnabled && (
        <div
          className="flex flex-col gap-2"
          style={{
            padding: "10px 12px",
            borderRadius: radius.card,
            border: `1px solid ${color.cardBorder}`,
            background: "rgba(255,255,255,.025)",
          }}
        >
          <GroupLabel>การจัดภาพ</GroupLabel>
          <Segmented
            ariaLabel="การจัดภาพช่วงนี้"
            value={windowStyle.fit}
            onChange={(fit) => ed.setBrollWindowStyle(index, { fit })}
            options={[
              { value: "cover", label: "เต็มจอ (ครอป)", title: "ภาพเต็มจอ ตัดขอบที่เกินออก (ค่าเดิม)" },
              { value: "contain", label: "พอดีภาพ", title: "เห็นภาพครบ ขอบบน-ล่างเป็นภาพเดียวกันแบบเบลอ" },
            ]}
          />
          <GroupLabel>ตอนจบช่วงนี้</GroupLabel>
          <Segmented
            ariaLabel="ตอนจบช่วงนี้"
            value={windowStyle.followsDefault ? "default" : windowStyle.transition}
            onChange={(transition) => ed.setBrollWindowStyle(index, { transition })}
            options={[
              { value: "default", label: `ตามค่าหลัก (${transitionLabel(ed.brollTransitionDefault)})` },
              { value: "dissolve", label: "ละลาย" },
              { value: "cut", label: "ตัดชน" },
            ]}
          />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span style={{ fontSize: 10.5, color: color.textFaint }}>ค่าหลักทั้งคลิป</span>
            <Segmented
              ariaLabel="ค่าหลักการเปลี่ยนฉากทั้งคลิป"
              value={ed.brollTransitionDefault}
              onChange={(transition) => ed.setBrollTransitionDefault(transition)}
              options={[
                { value: "dissolve", label: "ละลาย" },
                { value: "cut", label: "ตัดชน" },
              ]}
            />
          </div>
          <span style={{ fontSize: 10.5, color: color.textFaint, lineHeight: 1.45 }}>
            ละลาย = ภาพค่อยๆ เปลี่ยนเข้าช่วงถัดไป · ตัดชน = เปลี่ยนทันที (ช่วงสุดท้ายจะจบโดยไม่จางเป็นสีดำ) · เห็นผลหลังกดอัปเดตวิดีโอ
          </span>
        </div>
      )}
      {hasPendingWindowEdit && fullBrollEditEnabled && (
        <div
          role="status"
          aria-live="polite"
          className="flex items-start gap-2"
          style={{
            padding: "10px 12px",
            borderRadius: radius.card,
            background: "rgba(139,92,246,.09)",
            border: "1px solid rgba(167,139,250,.30)",
          }}
        >
          <Undo2 size={15} color={color.primary300} style={{ flex: "none", marginTop: 1 }} />
          <div className="flex min-w-0 flex-col gap-0.5">
            <span style={{ fontSize: 12, color: color.primary300 }}>ยังไม่ได้อัปเดตวิดีโอ</span>
            <span style={{ fontSize: 10.5, color: color.textFaint, lineHeight: 1.5 }}>
              {existingEdit?.src && existingEdit.enabled !== false
                ? "เห็นภาพนี้บนตัวอย่างแล้ว · กดอัปเดตเมื่อพร้อมเรนเดอร์ทั้งคลิป"
                : "กดอัปเดตเมื่อพร้อมเรนเดอร์ทั้งคลิป"}
            </span>
          </div>
        </div>
      )}
      {!enabled && fullBrollEditEnabled && (
        <div
          role="status"
          className="flex flex-col gap-2"
          style={{
            padding: "10px 12px",
            borderRadius: radius.card,
            background: "rgba(251,191,36,.08)",
            border: "1px solid rgba(251,191,36,.28)",
          }}
        >
          <div className="flex items-start gap-2">
            <EyeOff size={15} color={color.warning} style={{ flex: "none", marginTop: 1 }} />
            <div className="flex min-w-0 flex-col gap-0.5">
              <span style={{ fontSize: 12, color: color.warning }}>ปิด B-roll ช่วงนี้อยู่</span>
              <span style={{ fontSize: 10.5, color: color.textFaint, lineHeight: 1.5 }}>
                {ed.preview?.avatarModel === "upload-cutaway"
                  ? "ช่วงนี้จะแสดงคลิป Avatar ต้นฉบับแทน"
                  : "ช่วงนี้จะใช้พื้นหลังเรียบแทน"}
                {offWindowHint(sceneRerollEnabled)}
              </span>
            </div>
          </div>
          <BtnSecondary
            onClick={enableThisWindow}
            style={{ alignSelf: "flex-start", minHeight: 40, padding: "8px 14px", fontSize: 11.5 }}
          >
            <span className="flex items-center justify-center gap-1.5">
              <Eye size={13} /> เปิด B-roll ช่วงนี้
            </span>
          </BtnSecondary>
        </div>
      )}
      {fullBrollEditEnabled && (
        <>
          <div className="grid grid-cols-2 gap-2">
            <BtnSecondary
              onClick={() => swapWith(previousSpan)}
              disabled={!previousSpan}
              style={{
                minHeight: 44,
                padding: "8px 10px",
                fontSize: 11.5,
                opacity: previousSpan ? 1 : 0.45,
                cursor: previousSpan ? "pointer" : "default",
              }}
            >
              <span className="flex items-center justify-center gap-1.5">
                <ArrowLeft size={13} /> สลับกับฉากก่อนหน้า
              </span>
            </BtnSecondary>
            <BtnSecondary
              onClick={() => swapWith(nextSpan)}
              disabled={!nextSpan}
              style={{
                minHeight: 44,
                padding: "8px 10px",
                fontSize: 11.5,
                opacity: nextSpan ? 1 : 0.45,
                cursor: nextSpan ? "pointer" : "default",
              }}
            >
              <span className="flex items-center justify-center gap-1.5">
                สลับกับฉากถัดไป <ArrowRight size={13} />
              </span>
            </BtnSecondary>
          </div>
          <Segmented
            value={tab}
            onChange={(v) => setTab(v as Tab)}
            options={[
              { value: "search", label: "เปลี่ยนสต็อก" },
              {
                value: "motion",
                label: "โมชัน / Doodle",
                title: "สร้างฉากเคลื่อนไหว Paper Cutout / Social Chat / Apple Bento / Doodle พร้อม Brand CI (ฟรี 0 เครดิต)",
              },
              { value: "upload", label: "อัปโหลด" },
              {
                value: "ai",
                label: isStockToAi ? "สร้างภาพ AI" : "ลองภาพใหม่",
                disabled: !sceneRerollEnabled || !canGenerateAiFromCurrentSource,
                title: canGenerateAiFromCurrentSource
                  ? sceneRerollUnavailableReason ?? (isStockToAi
                    ? "สร้างภาพ AI จากเนื้อหาฉากและแนวภาพของแบรนด์"
                    : "ลองภาพใหม่โดยคงแนวภาพเดิม")
                  : "ไฟล์อัปโหลดยังเปลี่ยนเป็นภาพ AI ไม่ได้",
              },
            ]}
            style={{ display: "flex" }}
          />
        </>
      )}
    </div>
  );

  const tabContent = (
    <div className="flex flex-col gap-3">
      {tab === "motion" && (
        <div className="flex flex-col gap-3">
          <div
            className="flex flex-col gap-2.5"
            style={{
              padding: "12px",
              borderRadius: radius.card,
              border: "1px solid rgba(56,189,248,.32)",
              background: "linear-gradient(145deg, rgba(56,189,248,.11), rgba(167,139,250,.07))",
            }}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex flex-col gap-0.5">
                <span style={{ font: `600 13px ${font.heading}`, color: color.text }}>
                  Motion Style + Brand CI (0 เครดิต)
                </span>
                <span style={{ fontSize: 11, color: color.textSecondary, lineHeight: 1.5 }}>
                  เลือกธีม Paper Cutout, Social Chat, Apple Bento, Doodle หรือ Cue Step Board แล้วล็อกสไตล์ทั้งคลิป หรือปรับเฉพาะฉากนี้
                </span>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setStyleCommunityMotionOpen(true)}
                  className="inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[10.5px] font-semibold transition-colors hover:bg-white/10"
                  style={{
                    borderColor: color.selectedBorder,
                    background: "rgba(139,92,246,.16)",
                    color: color.primary300,
                  }}
                >
                  <Layers size={11} />
                  คลังสไตล์
                </button>
                <Chip selected>{ed.cfg.fontFamily}</Chip>
              </div>
            </div>

            <GroupLabel>1. เลือกธีมหลัก (Motion Theme)</GroupLabel>
            <div className="grid grid-cols-1 gap-1.5">
              {MOTION_THEMES.map((theme) => {
                const active = motionThemeFilter === theme.id;
                const isNew = isNewMotionTheme(theme.id);
                return (
                  <button
                    key={theme.id}
                    type="button"
                    data-motion-theme-id={theme.id}
                    data-motion-theme-new={isNew ? "true" : undefined}
                    onClick={() => {
                      setMotionThemeFilter(theme.id);
                      const firstTpl = motionTemplatesForTheme(theme.id)[0];
                      if (firstTpl && motionTemplate(selectedMotionTemplateId)?.themeId !== theme.id) {
                        setSelectedMotionTemplateId(firstTpl.id);
                      }
                    }}
                    className="flex items-center justify-between gap-2 text-left"
                    style={{
                      padding: "8px 10px",
                      borderRadius: radius.control,
                      border: active ? `1.5px solid ${color.primary300}` : `1px solid ${color.cardBorder}`,
                      background: active ? "rgba(139,92,246,.16)" : "rgba(10,10,18,.55)",
                      cursor: "pointer",
                    }}
                  >
                    <div className="flex min-w-0 flex-col gap-0.5">
                      <span className="flex flex-wrap items-center gap-1.5" style={{ fontSize: 12, fontWeight: 600, color: color.text }}>
                        <span>{theme.thaiLabel}</span>
                        {isNew && (
                          <span
                            data-motion-new-badge="true"
                            style={{
                              padding: "1px 6px",
                              borderRadius: radius.pill,
                              background: color.selectedBg,
                              border: `1px solid ${color.selectedBorder}`,
                              color: color.primary300,
                              fontSize: 9.5,
                              fontWeight: 600,
                              lineHeight: 1.4,
                              whiteSpace: "nowrap",
                            }}
                          >
                            ใหม่
                          </span>
                        )}
                      </span>
                      <span style={{ fontSize: 10.5, color: color.textFaint, lineHeight: 1.35 }}>
                        {theme.description}
                      </span>
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      <span
                        style={{
                          width: 12,
                          height: 12,
                          borderRadius: 999,
                          background: DEFAULT_THEME_BRAND_CI[theme.id].primaryColor,
                          border: "1px solid rgba(255,255,255,.3)",
                        }}
                      />
                      <span
                        style={{
                          width: 12,
                          height: 12,
                          borderRadius: 999,
                          background: DEFAULT_THEME_BRAND_CI[theme.id].backgroundColor,
                          border: "1px solid rgba(255,255,255,.3)",
                        }}
                      />
                    </div>
                  </button>
                );
              })}
            </div>

            <div className="flex flex-col gap-1.5 pt-1">
              <span style={{ fontSize: 10.5, color: color.textSecondary }}>
                คาแรคเตอร์ประจำช่อง (Mascot)
              </span>
              <div className="grid grid-cols-4 gap-1.5">
                {(
                  [
                    { id: "stickman-scarf" as MotionMascotId, label: "ผ้าพันคอ" },
                    { id: "stickman-glasses" as MotionMascotId, label: "แว่นตา" },
                    { id: "stickman-cap" as MotionMascotId, label: "หมวกแก๊ป" },
                    { id: "ai-bot" as MotionMascotId, label: "หุ่น AI" },
                  ] as const
                ).map((item) => {
                  const active = motionMascot === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setMotionMascot(item.id)}
                      style={{
                        padding: "5px 6px",
                        borderRadius: radius.control,
                        fontSize: 10.5,
                        fontWeight: active ? 600 : 500,
                        color: active ? color.text : color.textSecondary,
                        border: active ? `1.5px solid ${color.primary300}` : `1px solid ${color.cardBorder}`,
                        background: active ? "rgba(139,92,246,.18)" : "rgba(10,10,18,.55)",
                        cursor: "pointer",
                      }}
                    >
                      {item.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="grid grid-cols-1 gap-2 pt-1">
              <BtnPrimary
                onClick={() => handleApplyMotionThemeWholeClip(motionThemeFilter)}
                style={{ minHeight: 40, fontSize: 12 }}
              >
                <span className="flex items-center justify-center gap-1.5">
                  <Sparkles size={14} /> คุมธีมนี้ทั้งคลิป ({spans.length} ฉาก + Brand CI)
                </span>
              </BtnPrimary>
              <BtnSecondary
                onClick={() => handleAutoPlanCurrentWindow(motionThemeFilter)}
                style={{ minHeight: 38, fontSize: 11.5 }}
              >
                <span className="flex items-center justify-center gap-1.5">
                  <Wand2 size={13} /> จัดฉากที่ {positionLabel} ตามบทพูดอัตโนมัติ
                </span>
              </BtnSecondary>
            </div>
          </div>

          <GroupLabel>2. เลือกรูปแบบฉาก (Scene Archetype)</GroupLabel>
          <div className="grid grid-cols-2 gap-2">
            {motionTemplatesForTheme(motionThemeFilter).map((tpl) => {
              const isSelected = selectedMotionTemplateId === tpl.id;
              const thumbConfig = markMotionCatalogSample(normalizeMotionTemplateConfig({
                templateId: tpl.id,
                themeId: tpl.themeId,
                mascot: motionMascot,
                brandCi: currentBrandCi(),
              })!);
              return (
                <button
                  key={tpl.id}
                  type="button"
                  onClick={() => handlePickMotionTemplate(tpl.id)}
                  className="flex flex-col overflow-hidden text-left"
                  style={{
                    borderRadius: radius.card,
                    border: isSelected ? `2px solid ${color.primary300}` : `1px solid ${color.cardBorder}`,
                    background: isSelected ? "rgba(139,92,246,.14)" : "rgba(10,10,18,.65)",
                    padding: 0,
                    cursor: "pointer",
                  }}
                >
                  <div style={{ aspectRatio: "9/12", width: "100%", overflow: "hidden", background: "#050508" }}>
                    <MotionInspectorThumbnail config={thumbConfig} look={clipLook} animate={false} className="h-full w-full object-cover" />
                  </div>
                  <div className="flex flex-col gap-0.5 p-2">
                    <span style={{ fontSize: 11, fontWeight: 600, color: color.text, lineHeight: 1.3 }}>
                      {tpl.thaiLabel}
                    </span>
                    <span style={{ fontSize: 9.5, color: color.textFaint, lineHeight: 1.3 }}>
                      {tpl.description}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>

          <div
            className="flex flex-col gap-2"
            style={{
              padding: "10px 12px",
              borderRadius: radius.card,
              border: `1px solid ${color.cardBorder}`,
              background: "rgba(255,255,255,.025)",
            }}
          >
            <GroupLabel>3. ปรับข้อความในฉากนี้</GroupLabel>
            <div className="grid grid-cols-2 gap-2">
              <input
                value={motionHeader}
                onChange={(e) => setMotionHeader(e.target.value)}
                placeholder="ป้ายบนสุด (Header)"
                style={{ padding: "7px 10px", borderRadius: radius.control, background: "rgba(255,255,255,.05)", border: "1px solid rgba(255,255,255,.10)", color: color.text, fontSize: 11.5 }}
              />
              <input
                value={motionBadge}
                onChange={(e) => setMotionBadge(e.target.value)}
                placeholder="ป้าย Badge / ตัวเลข"
                style={{ padding: "7px 10px", borderRadius: radius.control, background: "rgba(255,255,255,.05)", border: "1px solid rgba(255,255,255,.10)", color: color.text, fontSize: 11.5 }}
              />
            </div>
            <input
              value={motionTitle}
              onChange={(e) => setMotionTitle(e.target.value)}
              placeholder="หัวข้อหลักบนการ์ด (Title)"
              style={{ padding: "7px 10px", borderRadius: radius.control, background: "rgba(255,255,255,.05)", border: "1px solid rgba(255,255,255,.10)", color: color.text, fontSize: 12 }}
            />
            <input
              value={motionSubtitle}
              onChange={(e) => setMotionSubtitle(e.target.value)}
              placeholder="ข้อความรอง / บทสรุป (Subtitle)"
              style={{ padding: "7px 10px", borderRadius: radius.control, background: "rgba(255,255,255,.05)", border: "1px solid rgba(255,255,255,.10)", color: color.text, fontSize: 11.5 }}
            />
            <div className="grid grid-cols-2 gap-2">
              <input
                value={motionLeft}
                onChange={(e) => setMotionLeft(e.target.value)}
                placeholder="ข้อความซ้าย / ก่อน"
                style={{ padding: "7px 10px", borderRadius: radius.control, background: "rgba(255,255,255,.05)", border: "1px solid rgba(255,255,255,.10)", color: color.text, fontSize: 11.5 }}
              />
              <input
                value={motionRight}
                onChange={(e) => setMotionRight(e.target.value)}
                placeholder="ข้อความขวา / หลัง"
                style={{ padding: "7px 10px", borderRadius: radius.control, background: "rgba(255,255,255,.05)", border: "1px solid rgba(255,255,255,.10)", color: color.text, fontSize: 11.5 }}
              />
            </div>
            <BtnSecondary
              onClick={() => {
                const cfg = buildActiveMotionConfig();
                if (!cfg) return;
                const tpl = motionTemplate(cfg.templateId);
                markEdited(
                  "motion",
                  buildMotionBrollUri(cfg.templateId),
                  cfg.templateId,
                  `โมชัน · ${tpl?.thaiLabel ?? cfg.templateId}`,
                  undefined,
                  undefined,
                  false,
                  cfg,
                );
              }}
              style={{ minHeight: 38, fontSize: 12 }}
            >
              ใช้ข้อความนี้กับฉากที่ {positionLabel}
            </BtnSecondary>
          </div>
        </div>
      )}

      {tab === "search" && (
        <div className="flex flex-col gap-3">
          <div className="flex gap-2">
            <input
              value={searchKeyword}
              onChange={(e) => setSearchKeyword(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") void handleSearch(); }}
              placeholder="คำค้นหา (อังกฤษ)"
              className="min-w-0 flex-1"
              style={{ padding: "9px 12px", borderRadius: radius.control, background: "rgba(255,255,255,.05)", border: "1px solid rgba(255,255,255,.10)", color: color.text, fontSize: 13, fontFamily: font.body, outline: "none" }}
            />
            <BtnSecondary onClick={() => void handleSearch()} disabled={searchLoading || !searchKeyword.trim()} style={{ padding: "9px 16px", flex: "none", ...(searchLoading ? { opacity: 0.7, cursor: "wait" } : {}) }}>
              {searchLoading ? <Loader2 size={14} className="animate-spin" /> : "ค้นหา"}
            </BtnSecondary>
          </div>
          {searchError && (
            <span style={{ fontSize: 11.5, color: color.danger, lineHeight: 1.5 }}>
              {searchError}
              {searchErrorNeedsKeys && (
                <>
                  {" · "}
                  <a href={MANAGED_STOCK_BROLL_HINT_HREF} style={{ color: color.link }}>
                    ตั้งค่า API Keys
                  </a>
                </>
              )}
            </span>
          )}
          {searchCandidates && searchCandidates.length === 0 && !searchError && (
            <span style={{ fontSize: 12, color: color.textFaint }}>
              {sceneRerollEnabled && canGenerateAiFromCurrentSource
                ? `ไม่พบคลิปที่ตรง ลองเปลี่ยนคำค้น หรือ${isStockToAi ? "สร้างภาพ AI" : "ใช้ลองภาพใหม่"}`
                : "ไม่พบคลิปที่ตรง ลองเปลี่ยนคำค้นอีกครั้ง"}
            </span>
          )}
          {searchCandidates && searchCandidates.length > 0 && (
            <div className="grid grid-cols-2 gap-2">
              {searchCandidates.map((c) => (
                <button
                  key={c.id}
                  onClick={() => void handleSelectCandidate(c)}
                  disabled={selectingId !== null}
                  className="relative overflow-hidden text-left"
                  style={{ borderRadius: radius.card, border: `1px solid ${color.cardBorder}`, aspectRatio: "9/16", background: "#000", cursor: selectingId ? "wait" : "pointer", padding: 0 }}
                >
                  {c.thumb ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={c.thumb} alt={c.title} className="absolute inset-0 h-full w-full object-cover" />
                  ) : null}
                  <span className="absolute left-1.5 top-1.5" style={{ fontSize: 9, padding: "2px 6px", borderRadius: 999, background: "rgba(10,10,16,.7)", color: color.textSecondary }}>
                    {c.provider === "pexels" ? "Pexels" : "Pixabay"}
                  </span>
                  {selectingId === c.id && (
                    <div className="absolute inset-0 flex flex-col items-center justify-center gap-1.5" style={{ background: "rgba(10,10,16,.6)" }}>
                      <Loader2 size={16} className="animate-spin" color={color.primary300} />
                      <span style={{ fontSize: 10, color: color.textSecondary }}>กำลังเตรียมคลิป…</span>
                    </div>
                  )}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {tab === "upload" && (
        <div className="flex flex-col gap-2">
          <label
            className="flex flex-col items-center justify-center gap-2 text-center"
            style={{ padding: "28px 16px", borderRadius: radius.card, border: `1px dashed ${color.cardBorder}`, cursor: uploadBusy ? "wait" : "pointer" }}
          >
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp,video/mp4,video/quicktime,video/webm"
              onChange={(e) => void handleFileChange(e)}
              disabled={uploadBusy}
              className="hidden"
            />
            {uploadBusy ? (
              <>
                <Loader2 size={18} className="animate-spin" color={color.primary300} />
                <span style={{ fontSize: 12, color: color.textSecondary }}>กำลังอัปโหลด…</span>
              </>
            ) : (
              <span style={{ fontSize: 13, color: color.text }}>แตะเพื่อเลือกไฟล์ (รูปภาพหรือวิดีโอ)</span>
            )}
          </label>
          <span style={{ fontSize: 10.5, color: color.textFaintest }}>รูปภาพจะถูกทำเป็นคลิปเคลื่อนไหวอัตโนมัติ</span>
          {uploadError && <span style={{ fontSize: 11.5, color: color.danger }}>{uploadError}</span>}
        </div>
      )}

      {tab === "ai" && (
        <div className="flex flex-col gap-3">
          <div
            className="flex flex-col gap-2.5"
            style={{
              padding: "14px",
              borderRadius: radius.card,
              border: "1px solid rgba(129,140,248,.28)",
              background: "linear-gradient(145deg, rgba(129,140,248,.12), rgba(56,189,248,.05))",
            }}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex min-w-0 flex-col gap-1">
                <span style={{ font: `600 14px ${font.heading}`, color: color.text }}>
                  {isStockToAi ? "สร้างภาพ AI แทนสต็อก" : "ลองภาพนี้ใหม่"}
                </span>
                <span style={{ fontSize: 11.5, color: color.textSecondary, lineHeight: 1.6 }}>
                  เลือกสไตล์เล่าเรื่องหรือระบุรายละเอียดฉากเฉพาะช่วงนี้ได้ โดยยังคุมโทนภาพของโปรเจกต์
                </span>
              </div>
              <Chip selected={!selectedTreatment}>
                {selectedTreatment
                  ? TREATMENT_PRESETS.find((preset) => preset.id === selectedTreatment)?.thaiLabel ?? "สไตล์เฉพาะฉาก"
                  : "แนวภาพเดิม"}
              </Chip>
            </div>
            <div className="flex flex-col gap-1.5 pt-1">
              <label style={{ fontSize: 11, color: color.textSecondary, fontWeight: 500 }}>
                สไตล์การเล่าเรื่องของฉากนี้
              </label>
              <select
                aria-label="สไตล์การเล่าเรื่องของฉากนี้"
                value={selectedTreatment}
                onChange={(e) => setSelectedTreatment(e.target.value as TreatmentPresetId | "")}
                disabled={aiBusy}
                style={{
                  padding: "8px 10px",
                  borderRadius: radius.control,
                  background: "rgba(10,10,18,.65)",
                  border: `1px solid ${color.cardBorder}`,
                  color: color.text,
                  fontSize: 12,
                  fontFamily: font.body,
                  outline: "none",
                }}
              >
                <option value="">แนวแบรนด์ของโปรเจกต์ (ค่าเริ่มต้น)</option>
                {TREATMENT_PRESETS.map((preset) => (
                  <option key={preset.id} value={preset.id}>
                    {preset.thaiLabel}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex flex-col gap-1.5 pt-0.5">
              <button
                type="button"
                onClick={() => setShowCustomPrompt((prev) => !prev)}
                style={{
                  alignSelf: "flex-start",
                  background: "none",
                  border: "none",
                  padding: 0,
                  color: color.primary300,
                  fontSize: 11.5,
                  cursor: "pointer",
                  fontWeight: 500,
                }}
              >
                {showCustomPrompt ? "ซ่อนการเขียนคำอธิบายฉากเอง" : "ขั้นสูง: เขียนคำอธิบายฉากเอง (ไม่บังคับ)"}
              </button>
              {showCustomPrompt && (
                <div className="flex flex-col gap-1">
                  <textarea
                    aria-label="คำอธิบายฉากสำหรับสร้างภาพ AI"
                    value={customPrompt}
                    onChange={(e) => setCustomPrompt(e.target.value.slice(0, MAX_HERO_BROLL_CUSTOM_PROMPT_LENGTH))}
                    maxLength={MAX_HERO_BROLL_CUSTOM_PROMPT_LENGTH}
                    rows={3}
                    disabled={aiBusy}
                    placeholder="อธิบายฉากที่ต้องการเห็น เช่น บาริสต้าเทลาเต้อาร์ตบนเคาน์เตอร์ไม้แสงเช้าอบอุ่น (เขียนไทยหรืออังกฤษได้)"
                    style={{
                      width: "100%",
                      padding: "8px 10px",
                      borderRadius: radius.control,
                      background: "rgba(10,10,18,.65)",
                      border: `1px solid ${color.cardBorder}`,
                      color: color.text,
                      fontSize: 12,
                      fontFamily: font.body,
                      lineHeight: 1.5,
                      resize: "vertical",
                      outline: "none",
                    }}
                  />
                  <div className="flex items-center justify-between gap-2">
                    <span style={{ fontSize: 10.5, color: color.textFaint, lineHeight: 1.4 }}>
                      อธิบายฉากเป็นภาษาไทยหรืออังกฤษได้ · ตัวอักษรที่ปรากฏในภาพรองรับเฉพาะภาษาอังกฤษ
                    </span>
                    <span style={{ fontSize: 10.5, color: color.textFaint, fontVariantNumeric: "tabular-nums" }}>
                      {customPrompt.length}/{MAX_HERO_BROLL_CUSTOM_PROMPT_LENGTH}
                    </span>
                  </div>
                </div>
              )}
            </div>
            <span style={{ fontSize: 11, color: color.textFaint }}>{fundingLabel}</span>
          </div>
          {!canGenerateAiFromCurrentSource && (
            <span style={{ fontSize: 11.5, color: color.warning, lineHeight: 1.55 }}>
              ฉากนี้ใช้ไฟล์อัปโหลด — ระบบจะไม่เปลี่ยนไฟล์ของคุณเป็นภาพ AI อัตโนมัติ
            </span>
          )}
          {aiError && <span style={{ fontSize: 11.5, color: color.danger }}>{aiError}</span>}
          {aiInsufficient && (
            <span style={{ fontSize: 11.5, color: color.danger }}>
              {aiInsufficient.kind === "allowance"
                ? "ใช้สิทธิ์ทดลองครบแล้ว — อัปเกรดเพื่อใช้เครดิตร่วม หรือกลับไปใช้ภาพเดิม"
                : <>เครดิตไม่พอ — ต้องใช้ {aiInsufficient.need} เครดิต (มี {aiInsufficient.balance}) — <a href="/pricing" style={{ color: color.link }}>ดูแพ็กเกจ</a></>}
            </span>
          )}
          {!enabled && (
            <div className="flex flex-col gap-2">
              <span style={{ fontSize: 11.5, color: color.warning, lineHeight: 1.5 }}>
                ช่วงนี้ปิด B-roll อยู่ — สร้างภาพ AI ไม่ได้ เพราะจะหักเครดิตแต่ภาพไม่ถูกใช้
              </span>
              <BtnSecondary
                onClick={enableThisWindow}
                style={{ alignSelf: "flex-start", minHeight: 40, padding: "8px 14px", fontSize: 11.5 }}
              >
                <span className="flex items-center justify-center gap-1.5">
                  <Eye size={13} /> เปิด B-roll ช่วงนี้ก่อน
                </span>
              </BtnSecondary>
            </div>
          )}
          <BtnPrimary
            onClick={() => void handleGenerate()}
            disabled={aiBusy || (!pendingRerollRequestId && (!sceneRerollEnabled || !canGenerateAiFromCurrentSource || !enabled || (allowanceEligible && (allowanceRemaining ?? 0) <= 0)))}
            title={!enabled
              ? "เปิด B-roll ช่วงนี้ก่อนจึงจะลองภาพใหม่ได้"
              : !canGenerateAiFromCurrentSource
                ? "ไฟล์อัปโหลดยังเปลี่ยนเป็นภาพ AI ไม่ได้"
                : undefined}
            style={aiBusy || !sceneRerollEnabled || !canGenerateAiFromCurrentSource || !enabled
              ? { opacity: 0.7, cursor: aiBusy ? "wait" : "default" }
              : undefined}
          >
            {aiBusy
              ? pendingRerollRequestId ? "กำลังกู้คืนภาพที่สร้างไว้…" : "กำลังลองภาพใหม่…"
              : pendingRerollRequestId
                ? "กู้คืนภาพที่สร้างไว้"
                : `${isStockToAi ? "สร้างภาพ AI แทนสต็อก" : "ลองภาพนี้ใหม่"} · ${allowanceEligible ? "สิทธิ์ทดลอง 1 ภาพ" : `${genCost} เครดิต`}`}
          </BtnPrimary>
        </div>
      )}
    </div>
  );

  const footerSummary = ed.pendingBrollEditCount > 0 && (
    <div className="flex flex-col gap-1.5 pt-3" style={{ borderTop: `1px solid ${color.cardBorder}` }}>
      <GroupLabel>แก้ไขแล้ว ({ed.pendingBrollEditCount})</GroupLabel>
      {ed.brollTransitionDefaultStaged && (
        <span style={{ fontSize: 11.5, color: color.textSecondary }}>
          ค่าหลักทั้งคลิป · {transitionLabel(ed.brollTransitionDefault)}
        </span>
      )}
      {Array.from(ed.windowEdits.entries()).map(([idx, e]) => {
        const pos = (spans.findIndex((s) => s.index === idx) + 1) || idx + 1;
        return (
          <div key={idx} className="flex items-center justify-between gap-2">
            <span style={{ fontSize: 11.5, color: color.textSecondary }}>
              ช่วงที่ {pos}
              {e.src ? ` · ${sourceLabel(e.kind ?? null)}` : ""}
              {typeof e.enabled === "boolean" ? ` · ${e.enabled ? "เปิด" : "ปิด"}` : ""}
              {typeof e.startSec === "number" || typeof e.endSec === "number" ? " · ปรับเวลา" : ""}
              {e.fit ? ` · ${e.fit === "contain" ? "พอดีภาพ" : "เต็มจอ"}` : ""}
              {e.transition ? ` · ตอนจบ${e.transition === "default" ? "ตามค่าหลัก" : transitionLabel(e.transition)}` : ""}
            </span>
            <button
              onClick={() => ed.clearWindowEdit(idx)}
              style={{ color: color.link, background: "none", border: "none", cursor: "pointer", fontSize: 11 }}
            >
              เลิกแก้
            </button>
          </div>
        );
      })}
    </div>
  );

  const styleCommunityDrawer = (
    <StyleCommunityDrawer
      open={styleCommunityMotionOpen}
      onClose={() => setStyleCommunityMotionOpen(false)}
      windowSwapMode
      targetWindowLabel={String(positionLabel)}
      onSelectMotionInsert={(detail: PublicStyleCommunityDetail) => {
        if (detail.recipe.kind !== "motion_insert" || detail.recipe.insertKind !== "motion_broll") {
          toast.error("รายการนี้ไม่ใช่ฉาก Motion B-Roll");
          return;
        }
        // The insert brings its layout; its words come from this window, not from
        // the sample text shown in the Style Community gallery.
        const normalizedCfg = scriptedMotionConfig(detail.recipe.motionTemplate);
        if (!normalizedCfg) return;
        setMotionThemeFilter(normalizedCfg.themeId);
        setSelectedMotionTemplateId(normalizedCfg.templateId);
        showMotionCopy(normalizedCfg);
        markEdited(
          "motion",
          buildMotionBrollUri(normalizedCfg.templateId),
          normalizedCfg.templateId,
          detail.thaiTitle,
          undefined,
          undefined,
          false,
          normalizedCfg,
        );
        toast.success(`เปลี่ยนช่วงที่ ${positionLabel} เป็น "${detail.thaiTitle}" แล้ว`);
      }}
    />
  );

  if (isMobile) {
    return (
      <>
        <div
          onClick={close}
          aria-hidden
          style={{ position: "fixed", inset: 0, zIndex: 44, background: "rgba(0,0,0,.55)" }}
        />
        <div
          role="dialog"
          aria-modal="true"
          style={{
            position: "fixed", left: 0, right: 0, bottom: 0, zIndex: 45,
            maxHeight: "88%", display: "flex", flexDirection: "column",
            background: "rgba(20,20,32,.95)",
            backdropFilter: "blur(28px) saturate(150%)",
            WebkitBackdropFilter: "blur(28px) saturate(150%)",
            borderTop: "1px solid rgba(255,255,255,.12)",
            borderRadius: "22px 22px 0 0",
            boxShadow: "0 -20px 60px rgba(0,0,0,.5)",
          }}
        >
          <div style={{ width: 40, height: 4, borderRadius: 999, background: "rgba(255,255,255,.22)", margin: "10px auto 4px", flex: "none" }} />
          <div className="min-h-0 flex-1 overflow-y-auto px-4" style={{ paddingBottom: "calc(20px + env(safe-area-inset-bottom))", WebkitOverflowScrolling: "touch" }}>
            <div className="flex flex-col gap-3 pt-1">
              {header}
              {tabContent}
              {footerSummary}
            </div>
          </div>
        </div>
        {styleCommunityDrawer}
      </>
    );
  }

  return (
    <>
      <aside
        className="flex w-[340px] shrink-0 flex-col"
        style={{ borderLeft: `1px solid ${color.cardBorder}`, background: color.bg1 }}
      >
        <div className="min-h-0 flex-1 overflow-y-auto p-4">
          <div className="flex flex-col gap-3">
            {header}
            {tabContent}
            {footerSummary}
          </div>
        </div>
      </aside>
      {styleCommunityDrawer}
    </>
  );
}
