"use client";

/**
 * usePostPhaseEditor — เจ้าของ state/logic ทั้งหมดของเฟสแต่งซับ (แยกจาก PostPhase.tsx
 * เพื่อให้จอ desktop และ mobile ใช้ hook ตัวเดียวกัน — one source of truth: caption/
 * style/burn state, caption Undo/Redo history, avatar re-composite trigger, export path).
 * การเพิ่ม/ลบกล่องซับแก้เฉพาะช่วงเวลาที่ Playhead เลือกและไม่เลื่อนการ์ดถัดไป.
 * hook เป็นเจ้าของ videoRef (Shell mount จอแต่งซับทีละจอเท่านั้น → ref ไม่ชนกัน).
 */

import { externalWindowStates } from "@/lib/external-media";
import {
  applyPicturesPatch, draftAdditions, draftPictures, joinPatches, mergePictures, patchIsEmpty, picturesDiff, refreshPendingWindowMedia, savedPictures,
  structureAndMovement, webPendingWindowEdits, NO_PICTURES, type DraftPictures, type PicturesPatch,
} from "./pending-edit-view";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type SetStateAction } from "react";
import { toast as sonnerToast, type ExternalToast } from "sonner";
import {
  DEFAULT_V2_SUB, subtitleFontOption, buildV2BurnConfig, resolveSmartDefaultV2Sub, restyleSubtitles,
  mergeCaptionWithNext, splitCaption, regroupCaptions, enforceV2ExportCardLineBudget,
  type V2CardLen, type V2SubConfig, type V2Caption, type V2CardOverrides,
} from "./subtitle-style";
import {
  isActiveStylePackId,
  stylePack,
  type ActiveStylePackId,
} from "@/lib/style-pack-catalog";
import { resolveTemplatePostEdit } from "@/lib/video-template-apply";
import { loanwordSpans } from "@/lib/thai-loanwords";
import { trackEvent } from "@/lib/client-telemetry";
import { startPlayback } from "@/lib/media-playback";
import { customerApiErrorMessage, customerSentence } from "@/lib/customer-api-error";
import { EDITOR_STALE_REVISION_MESSAGE } from "@/lib/editor-export-snapshot";
import {
  captionExportPreflight,
  commitCaptionHistory,
  deleteCaptionCard,
  insertCaptionCardAtPlayhead,
  MIN_CAPTION_CARD_MS,
  redoCaptionHistory,
  shiftCaptionOverrides,
  undoCaptionHistory,
  type CaptionHistoryState,
} from "@/lib/caption-card-editing";
import {
  normalizeLogoOverlayConfig,
  type LogoOverlayConfig,
} from "@/lib/logo-overlay";
import {
  canToggleAvatarLayer,
  normalizeEditorLayerVisibility,
  resolveEditorPreviewVideoUrl,
  type EditableEditorLayer,
  type EditorLayerVisibility,
} from "@/lib/editor-layer-visibility";
import {
  applyHeadlineHookPatchWithFallback,
  hasCurrentTitleLook,
  headlineHookEndMs,
  isTitleStylePick,
  normalizeHeadlineHookDraft,
  normalizeHeadlineHookSuggestions,
  resolveInitialPostPhaseHeadlineHook,
  timeOfStyle,
  headlineClipMs,
  headlineTimePatch,
  type HeadlineTime,
  titleInLook,
  type HeadlineHookConfig,
  type HeadlineHookSuggestion,
} from "@/lib/headline-hook";
import { titleForPreview } from "@/lib/title-placement";
import { motionCardsField } from "@/lib/motion-visible-copy";
import { retimeMotionWindows } from "@/lib/motion-insert-copy";
import { overlayFaceZones, type OverlayShot } from "@/lib/overlay-face-zones";
import { subtitleWaitsForHeadline } from "@/lib/face-safe-placement";
import type { SubmitExportInput, SubmitResult, V2JobState } from "./useV2Job";
import type { ClipExportCode, ClipExportResult, WebDraftOverlays } from "./clip-session-types";
import type { ParsedVideoJobOutput } from "@/lib/mcp/video-job";
import type { ProjectMediaState } from "@/lib/media-retention";
import { clampTailHoldMs } from "@/lib/tail-hold";
import { planEditorStatCards } from "@/lib/stat-cards";
import { captionPointNumbers, numbersStayOff } from "@/lib/numbered-points";
import { CURRENT_LOOK, isCurrentLook, isFirstLookClip } from "@/lib/look";
import { findActiveCaptionIdx } from "../_lib/find-active-caption";
import {
  buildLogoTelemetryProperties,
  useLogoOverlayEditor,
  type LogoEditorSurface,
  type LogoProjectSaveStatus,
} from "./useLogoOverlayEditor";
import {
  reconstructCutawayPersonRanges,
  resolveCutawayPersonRanges,
  type CutawayBrollSegment,
} from "@/lib/cutaway-plan";
import {
  resolveBrollExportSource,
  type BrollExportSource,
} from "@/lib/broll-rerender";
import { brollWindowSpans } from "@/lib/broll-spans";
import { hasNewStructure, mergedWindows, moveJointNow, numberHalves, placesNow, windowsNow, withoutEdit } from "@/lib/broll-windows-now";
import {
  effectiveBrollFit,
  effectiveBrollTransition,
  isBrollMovement,
  isBrollTransition,
  type BrollFit,
  type BrollMovement,
  type BrollTransition,
  type BrollTransitionEdit,
} from "@/lib/broll-window-style";
import {
  BROLL_TIMELINE_TOLERANCE_MS,
  moveBrollBoundary as calculateBrollBoundaryMove,
} from "@/lib/broll-timeline-boundary";
import {
  summarizeBrollGrowthEdits,
  type BrollGrowthSummary,
} from "@/lib/broll-growth-funnel";
import type { MotionTemplateConfig } from "@/lib/motion-broll-catalog";
import { useEditorStylePresets } from "./useEditorStylePresets";
import { sameStyle, swapStyle, type StyleInUse } from "./style-step";
import type { SubtitleStylePresetConfig } from "@/lib/editor-style-preset-contract";
import type { EditorNarrativeSourceKind } from "@/lib/editor-default-draft";
import {
  clearPendingBrollApply, readPendingBrollApply, writePendingBrollApply,
  type PendingBrollApply,
} from "@/lib/broll-apply-recovery";
import { FREE_RERENDERS_USED_CODE, RERENDER_NOT_FREE_CODE } from "@/lib/rerender-skip-budget";
import { addCopy, browserCopies, sameCopy } from "./browser-copies";
import { keptDiff, putKeptBack, withHomes, type KeptClip } from "./kept-pictures";
import { PENDING_EDIT_BANNER_TEXT, type WebPendingEdit, type WebPendingEditDraft } from "./pending-edit-view";
import {
  SUBTITLE_DRAFT_DEBOUNCE_MS,
  SUBTITLE_DRAFT_RESTORE_COPY,
  SUBTITLE_DRAFT_STORAGE_PREFIX,
  SUBTITLE_DRAFT_VERSION,
  clearSubtitleDraft,
  cloneSubtitleDraftState,
  decidePendingEditResyncAction,
  hasUnsavedSubtitleChanges,
  readSubtitleDraft,
  safeSubtitleDraftStorage,
  subtitleDraftEquals,
  writeSubtitleDraft,
  type StoredSubtitleDraft,
  type SubtitleDraftScope,
  type SubtitleDraftState,
  type UnsavedPictures,
} from "./subtitle-draft-storage";
import type { SubtitleSaveItem, SubtitleSaveQueue } from "./subtitle-save-queue";
import {
  applyObservedPreviewAudio,
  baseBackgroundMusicEdit,
  baseVoiceVolume,
  DEFAULT_PREVIEW_AUDIO_STATE,
  setPreviewAudioVolume,
  speechSegments,
  togglePreviewAudioMute,
  type BackgroundMusicEdit,
  type PreviewAudioState,
  type PreviewListenerIntent,
} from "@/lib/background-music";
import { useBackgroundMusicPreview, type VoiceEdit } from "./useBackgroundMusicPreview";

export type ExportState =
  | { phase: "idle" }
  | { phase: "burning"; progress: number }
  | { phase: "saving" }
  | { phase: "done"; url: string; tiktokSoundUrl?: string | null }
  | { phase: "error"; message: string };

// Phase 2 per-window b-roll editing (Task 11) — batched, applied via the free
// broll-rerender job mode (Task 10). `kind` drives the source badge/label in the
// inspector; `label` is a human-readable title (candidate title / "อัปโหลด" / "AI" / "โมชัน").
export type WindowEditKind = "stock" | "upload" | "ai" | "motion";
export type WindowEdit = {
  startSec?: number;
  endSec?: number;
  src?: string;
  keyword?: string;
  clipDuration?: number;
  stillImage?: boolean;
  kind?: WindowEditKind;
  label?: string;
  enabled?: boolean;
  imageJobId?: string;
  /** EP5 #11: how this window ends ("default" = follow the project default again). */
  transition?: BrollTransitionEdit;
  /** U3: "cover" fills the frame; "contain" shows the whole picture over a blurred copy. */
  fit?: BrollFit;
  /** Procedural Canvas / HyperFrames Motion B-Roll scene configuration. */
  motionTemplate?: MotionTemplateConfig;
  /** `src` is the picture the clip was first made with. The draft takes it from the server's own record. */
  original?: true;
  /** How a picture that stands still moves (ADR 0075). Absent: nobody chose. */
  movement?: BrollMovement;
  /** The second half of this window, cut at `startSec` (ADR 0074). */
  splitFrom?: number;
  /** Taken away: the one before it plays on. */
  removed?: true;
};

export type PendingBrollIntent = "export" | "new-project";

const SUBTITLE_CONFLICT_TEXT = 'ซับคลิปนี้ถูกแก้จากที่อื่น โหลดฉบับล่าสุดให้แล้ว ถ้าจะใช้ที่เพิ่งแก้ในหน้านี้ กด "กู้คืนการแก้ไข"';
const DETAILED_WAITS_TEXT = "การแก้จากหน้าปรับแบบละเอียดยังไม่ได้บันทึก เก็บไว้ในเครื่องนี้";
/** Longer than a save takes. Until then a copy that another tab has just written may only be on its way to the server. */
const COPY_SETTLES_MS = 2_500;
/** One toast at a time says what stops a save or an export. */
const PARTLY_BACK_TEXT = "ใส่กลับได้บางส่วน ที่เหลือเก็บไว้ในเครื่องนี้";
const NOT_BACK_TEXT = "ช่วงเดิมไม่อยู่แล้ว เก็บภาพไว้ในเครื่องนี้ให้แล้ว";
const SUBTITLE_NOTICE = { id: "editor-subtitle-notice" };

type Say = (text: string, options?: ExternalToast) => unknown;
/** A clip page says everything on the page itself. */
const NO_TOAST: Say & { error: Say; success: Say } = Object.assign(() => undefined, { error: () => undefined, success: () => undefined });

/** What the editor of a clip page (`useClipSession({ forClip: true })`) works with beyond the old editor. */
export type ClipEditing = {
  /** Goes up when the clip was read again: everything on screen starts from `job` and `pendingEdit` anew. */
  opening: number;
  /** Reads the draft. `known: false`: it could not be read. */
  readDraft: () => Promise<{ draft: WebPendingEdit | null; known: boolean }>;
  /** The job that puts pictures in, as soon as its id is known. */
  knowJob: (jobId: string) => void;
  /** Pictures are in that "then make the file" stood beside. */
  onPicturesIn: () => void;
  /** The detailed editor: with the looks the account has saved, and its pictures never cost a minute. */
  detailed?: boolean;
};

/** Everything of a clip that one step of Undo can put back, in the pieces it is put back in. */
export type ClipWork = {
  words: { captions: V2Caption[]; overrides: V2CardOverrides; cardLen: V2CardLen };
  cfg: V2SubConfig;
  tailHoldMs: number;
  /** What waits, by window. */
  windows: ReadonlyMap<number, WindowEdit>;
  /** Null: as the clip in the film has it. */
  transition: BrollTransition | null;
  /** Undefined: nobody wrote one, so the clip has the one its style makes. */
  title: HeadlineHookConfig | undefined;
  templateId: ActiveStylePackId | null;
  logo: LogoOverlayConfig | undefined;
  /** Undefined: the clip's own. */
  music: BackgroundMusicEdit | undefined;
  /** How loud the voice is. Undefined: as the clip was made. */
  voice: number | undefined;
  layers: EditorLayerVisibility;
};
/** `windows`: whole changes for some of them. `null`: nothing waits there. */
export type ClipWorkParts = Partial<Omit<ClipWork, "windows">> & { windows?: { index: number; edit: WindowEdit | null }[] };

type ClipRefusal = Extract<ClipExportResult, { ok: false }>;
const refusal = (code: ClipExportCode, message?: unknown): ClipRefusal => ({ ok: false, code, message: customerSentence(message) });
/** Why the server did not take an order. Status 0: there was no answer, so the words are not the server's. */
const refusalOf = (status: number, message: unknown): ClipRefusal => (
  status === 0 ? refusal("offline") : refusal(status === 429 ? "too_many_jobs" : status === 403 ? "forbidden" : "failed", message)
);
/** The free picture re-renders of this hour are used up. */
const comesLater = (code: unknown) => code === FREE_RERENDERS_USED_CODE;

/** What only an AI agent puts into a draft. */
const agentPart = (draft: WebPendingEditDraft | null | undefined) => JSON.stringify(
  draft && !draft.webOnly ? [draft.headlineHook ?? null, draft.backgroundMusic ?? null, draft.voiceVolume ?? null, draft.windowEdits ?? [], draft.brollTransition ?? null] : null,
);

const samePictures = (left: DraftPictures, right: DraftPictures) => (
  !picturesDiff(left, right) && Boolean(left.overlays) === Boolean(right.overlays)
);
const windowsAlone = (windows: ReadonlyMap<number, WindowEdit>): DraftPictures => ({ windows, overlays: null });
/** What a re-render puts in. */
const inOneRender = (windows: ReadonlyMap<number, WindowEdit>, transition: BrollTransition | undefined): DraftPictures => ({
  ...windowsAlone(windows), ...(transition ? { transition } : {}),
});

/** The pictures of a config, by number. */
const baseWindowsOf = (config: unknown): unknown[] | null => {
  const { bgVideos } = (config ?? {}) as { bgVideos?: unknown };
  return Array.isArray(bgVideos) ? bgVideos : null;
};

type CaptionEditSnapshot = {
  captions: V2Caption[];
  overrides: V2CardOverrides;
  selected: number;
  cardLen: V2CardLen;
  /** Only in a step that chose a style. */
  style?: StyleInUse;
};

function cloneCaptions(captions: readonly V2Caption[]): V2Caption[] {
  return captions.map((caption) => ({ ...caption }));
}

function cloneOverrides(overrides: V2CardOverrides): V2CardOverrides {
  return Object.fromEntries(
    Object.entries(overrides).map(([index, value]) => [index, { ...value }]),
  );
}

function captionsMatch(left: readonly V2Caption[], right: readonly V2Caption[]): boolean {
  return left.length === right.length && left.every((caption, index) => {
    const other = right[index];
    return !!other
      && caption.text === other.text
      && caption.startMs === other.startMs
      && caption.endMs === other.endMs
      && caption.tag === other.tag;
  });
}

function brollStorage(): Storage | null {
  try { return typeof window === "undefined" ? null : window.localStorage; }
  catch { return null; }
}

const ignoreLogoChange = (_next: LogoOverlayConfig | undefined) => {
  void _next;
};
const ignoreHeadlineHookChange = (_next: HeadlineHookConfig | undefined) => {
  void _next;
};
const ignoreBackgroundMusicChange = (_next: BackgroundMusicEdit | undefined, _mirror?: BackgroundMusicEdit) => {
  void _next;
  void _mirror;
};
const ignoreVoiceVolumeChange = (_next: number | undefined) => {
  void _next;
};
const ignoreProjectSaveRetry = () => undefined;
const alwaysReadyForProjectOperation = () => true;
const ignoreReloadPendingEdit = async () => null;
type LayerVisibilityChange = EditorLayerVisibility | ((current: EditorLayerVisibility) => EditorLayerVisibility);

const ignoreLayerVisibilityChange = (_next: LayerVisibilityChange) => {
  void _next;
};

export type UsePostPhaseEditorOptions = {
  onExportJob: (input: SubmitExportInput) => Promise<Pick<SubmitResult, "ok" | "stopped" | "message" | "staleRevision" | "jobId" | "reused" | "status">>;
  /** Adopt the NEW job produced by a broll-rerender apply as the active job (jobId +
   *  localStorage resume key). Wired from useV2Job.adoptJob via PostPhase/PostPhaseMobile. */
  onAdoptJob: (next: { id: string; projectId?: string | null; contentPreflightId?: string | null; mediaState?: ProjectMediaState | null }) => void;
  onNewProject: () => void;
  projectId?: string | null;
  accountId?: string | null;
  narrativeSourceKind: EditorNarrativeSourceKind;
  logoOverlay?: LogoOverlayConfig;
  onLogoOverlayChange?: (next: LogoOverlayConfig | undefined) => void;
  layerVisibility?: EditorLayerVisibility;
  onLayerVisibilityChange?: (next: LayerVisibilityChange) => void;
  headlineHook?: HeadlineHookConfig;
  onHeadlineHookChange?: (next: HeadlineHookConfig | undefined) => void;
  /** EP5 U7: the project's changed background music (undefined = the rendered video's own). */
  backgroundMusic?: BackgroundMusicEdit;
  /** `mirror` = the music Step 2 should re-render with (defaults to `next`). */
  onBackgroundMusicChange?: (next: BackgroundMusicEdit | undefined, mirror?: BackgroundMusicEdit) => void;
  /** How loud the voice is in the project (undefined = as the video was made). */
  voiceVolume?: number;
  onVoiceVolumeChange?: (next: number | undefined) => void;
  logoEligible?: boolean;
  projectSaveStatus?: LogoProjectSaveStatus;
  onRetryProjectSave?: () => void;
  surface?: LogoEditorSurface;
  /** p.canRunProjectOperation from useV2Project — same readiness check every other
   *  project mutation in the shell already gates on. Wired through so the style-preset
   *  "apply" toast never lies about a logo change that got silently dropped (M2). */
  canRunProjectOperation?: () => boolean;
  initialSubtitleConfig?: SubtitleStylePresetConfig;
  initialTemplateId?: ActiveStylePackId | null;
  onTemplateSelect?: (next: ActiveStylePackId | undefined) => void;
  brollEditAvailable?: boolean;
  /** T8 (ADR 0064, G21): the Pending Edit Draft the Shell loaded for this project, scoped to the
   *  job this editor currently opens — `undefined`/`null` when there is none (today's behaviour,
   *  unchanged). */
  pendingEdit?: WebPendingEdit | null;
  /** Re-fetch the draft after a `stale_revision` export refusal, or after the initial async
   *  load resolves late. Omitted = no pending-draft support (defaults to a no-op). */
  onReloadPendingEdit?: () => Promise<WebPendingEdit | null>;
  /** Saves subtitle edits on the server (`usePendingEditDraft`). Omitted = this browser only. */
  subtitleSave?: SubtitleSaveQueue | null;
  /** HERO-137: opt-in client auto-export when a First-Clip / Express preview reaches `post` phase. */
  autoExportOnReady?: boolean;
  /** Disarms the opt-in auto-export flag once fired so "แก้ซับต่อ" never loops. */
  onAutoExportTriggered?: () => void;
  /** Clip pages only: no toasts, no keys, and every order ends in a result. There from the first render, or never. */
  clip?: ClipEditing;
  /** Changed pictures, and over an agent's draft headline, logo and music, are saved like the subtitles: `subtitleSave`
   *  sends them, and whatever is unsaved counts as an unsaved subtitle edit. There from the first render, or never. */
  savePictures?: boolean;
  /** With a failed read, `pendingEdit: null` means the draft is unknown. */
  pendingEditUnread?: boolean;
  /** Ordinary editor: increments when the creator chooses the server's project draft in a conflict. */
  projectServerVersion?: number;
};

function computeInitialSubtitleState(input: {
  pendingDraft: WebPendingEditDraft | null;
  editSnapshot: ParsedVideoJobOutput["editSnapshot"];
  preview: ParsedVideoJobOutput["preview"] | null;
  initialSubtitleConfig: SubtitleStylePresetConfig | undefined;
  activeTemplateId: ActiveStylePackId | null;
}): SubtitleDraftState {
  const { pendingDraft, editSnapshot, preview, initialSubtitleConfig, activeTemplateId } = input;
  const savedSubtitleConfig = pendingDraft?.subtitleConfig
    ?? (editSnapshot?.subtitleConfig as V2SubConfig | undefined);
  const activePack = activeTemplateId && isActiveStylePackId(activeTemplateId)
    ? stylePack(activeTemplateId)
    : null;
  const previewSfx =
    (pendingDraft as { sfxMode?: unknown } | null)?.sfxMode
    ?? (preview?.config as { sfxMode?: unknown } | undefined)?.sfxMode;
  const cfg: V2SubConfig = resolveSmartDefaultV2Sub({
    savedSubtitleConfig,
    brandSubtitleConfig: initialSubtitleConfig,
    activeStylePack: activePack,
    previewSfxMode: previewSfx,
    firstLook: isFirstLookClip(preview),
  });

  const cardLen: V2CardLen = pendingDraft?.cardLen
    ?? editSnapshot?.cardLen
    ?? initialSubtitleConfig?.cardLen
    ?? "sentence";

  // HERO-187: Resolve `cfg` and `cardLen` before regrouping so `regroupCaptions` always
  // receives the active `cfg.fontSize` (including savedSubtitleConfig & activeStylePack).
  const captions = (() => {
    if (pendingDraft?.captions) return cloneCaptions(pendingDraft.captions);
    const raw = preview?.captions ?? [];
    if (!editSnapshot?.captions && cardLen !== "sentence" && raw.length > 0) {
      return regroupCaptions(
        raw,
        cardLen,
        preview?.words,
        preview?.fullText,
        cfg.fontSize,
        cfg,
      );
    }
    return cloneCaptions(raw);
  })();
  const overrides = cloneOverrides(
    pendingDraft?.captionOverrides ?? editSnapshot?.captionOverrides ?? {},
  );
  // EP5 backlog #14: hold the last frame N ms after the voice ends (0-3000, default 0 = today's
  // behaviour exactly). Same "pendingDraft, else editSnapshot, else default" precedence as cfg/
  // cardLen above — a legacy snapshot without this field reads as 0.
  const tailHoldMs = clampTailHoldMs(
    pendingDraft?.tailHoldMs ?? (editSnapshot?.tailHoldMs as number | undefined) ?? 0,
  );
  return { captions, overrides, cfg, cardLen, tailHoldMs };
}

export function usePostPhaseEditor(
  job: V2JobState,
  script: string,
  options: UsePostPhaseEditorOptions,
) {
  const {
    onExportJob,
    onAdoptJob,
    onNewProject,
    projectId = job.projectId,
    accountId = null,
    narrativeSourceKind,
    logoOverlay: projectLogo,
    onLogoOverlayChange: onProjectLogoChange = ignoreLogoChange,
    layerVisibility,
    onLayerVisibilityChange = ignoreLayerVisibilityChange,
    headlineHook,
    onHeadlineHookChange = ignoreHeadlineHookChange,
    backgroundMusic,
    onBackgroundMusicChange = ignoreBackgroundMusicChange,
    voiceVolume,
    onVoiceVolumeChange = ignoreVoiceVolumeChange,
    logoEligible = false,
    projectSaveStatus = "idle",
    onRetryProjectSave = ignoreProjectSaveRetry,
    surface = "desktop",
    canRunProjectOperation = alwaysReadyForProjectOperation,
    initialSubtitleConfig,
    initialTemplateId = null,
    onTemplateSelect,
    brollEditAvailable = false,
    pendingEdit: loadedPendingEdit = null,
    onReloadPendingEdit = ignoreReloadPendingEdit,
    subtitleSave = null,
    autoExportOnReady = false,
    onAutoExportTriggered,
    clip,
    savePictures = false,
    pendingEditUnread = false,
    projectServerVersion = 0,
  } = options;
  const toast = clip ? NO_TOAST : sonnerToast;
  const opening = clip?.opening ?? 0;
  // After every reading of the clip the draft counts as newly loaded, also when it is the same one.
  const pendingEdit = useMemo(
    () => (opening > 0 && loadedPendingEdit ? { ...loadedPendingEdit } : loadedPendingEdit), [loadedPendingEdit, opening],
  );
  const preview = job.output?.preview ?? null;
  const editSnapshot = job.output?.editSnapshot;
  const previewTemplateId = (preview?.config as { templateId?: unknown } | undefined)?.templateId;
  const initialActiveTemplateId: ActiveStylePackId | null = isActiveStylePackId(initialTemplateId)
    ? initialTemplateId
    : isActiveStylePackId(previewTemplateId)
      ? previewTemplateId
      : null;
  const [activeTemplateId, setActiveTemplateId] = useState<ActiveStylePackId | null>(initialActiveTemplateId);
  // T8 (ADR 0064, G21): when the Shell already loaded a draft for this exact base job, it wins
  // over the normal source (editSnapshot / the raw preview) for every field it carries. The web
  // writes its subtitle edits back through `subtitleSave`; a successful export clears it (G12,
  // server-side).
  const pendingDraft = pendingEdit?.draft ?? null;
  // The creator's own saved subtitles (`webOnly`) are not an agent's work to review.
  const agentDraft = pendingDraft?.webOnly ? null : pendingDraft;
  const pendingRevisionRef = useRef<number | undefined>(pendingEdit?.revision);
  const appliedPendingRevisionRef = useRef<number | null>(null);
  const appliedPendingMediaRef = useRef<Map<number, WindowEdit>>(new Map());
  const appliedPendingTransitionRef = useRef<BrollTransition | null>(null);
  const brollRebasePendingRef = useRef(false);
  const forceApplyNextPendingEditRef = useRef(false);
  const effectiveFullText = pendingDraft?.fullText ?? preview?.fullText;
  const effectiveWords = pendingDraft?.words ?? preview?.words;
  const [baseUrl, setBaseUrl] = useState(job.output?.videoUrl ?? "");
  const [initialSubtitleState] = useState<SubtitleDraftState>(() => computeInitialSubtitleState({
    pendingDraft,
    editSnapshot,
    preview,
    initialSubtitleConfig,
    activeTemplateId: initialActiveTemplateId,
  }));
  // T8: a draft-seeded headline wins ONCE, on first load — `headlineOverride` is local state
  // (not re-derived from `pendingDraft` on every render) so a later user edit, which updates the
  // `headlineHook` prop via `onHeadlineHookChange`, is never permanently shadowed by the agent's
  // original value (`pendingDraft` itself never changes after mount).
  const [headlineOverride, setHeadlineOverrideState] = useState<HeadlineHookConfig | undefined>(
    () => pendingDraft?.headlineHook,
  );
  // EP5 U7 (HERO-71): change the background music after the render. Same seeding rule as the
  // headline override: the agent's pending draft wins once (and on each new revision, below),
  // after that the project draft prop. No change = the video's own audio, exported as today.
  const [musicOverride, setMusicOverrideState] = useState<BackgroundMusicEdit | undefined>(
    () => pendingDraft?.backgroundMusic,
  );
  /** Apart from the music: another song leaves the voice as loud as it was. */
  const [voiceOverride, setVoiceOverrideState] = useState<number | undefined>(() => pendingDraft?.voiceVolume);
  /** With `savePictures`: the logo of an agent's draft (`null`: none). Undefined: the project's. */
  const [logoOverride, setLogoOverride] = useState<LogoOverlayConfig | null | undefined>(
    () => (savePictures ? draftPictures(pendingDraft).overlays?.logoOverlay : undefined),
  );
  const logoOverlay = logoOverride === undefined ? projectLogo : logoOverride ?? undefined;
  /** What of the project's own headline, logo and music was changed here while no agent's draft was known. */
  const ownToolsRef = useRef(new Set<keyof WebDraftOverlays>());
  const touchTool = useCallback((name: keyof WebDraftOverlays) => {
    if (!subtitleBaselineRef.current.pictures?.overlays) ownToolsRef.current.add(name);
  }, []);
  const changeLogo = useCallback((next: LogoOverlayConfig | undefined) => {
    touchTool("logoOverlay");
    setLogoOverride((current) => (current === undefined ? current : next ?? null));
    onProjectLogoChange(next);
  }, [onProjectLogoChange, touchTool]);
  const onLogoOverlayChange = savePictures ? changeLogo : onProjectLogoChange;
  /** How one picture gives way to the next in the whole clip is saved from the detailed editor alone. On the other pages it
   *  waits on the page as ever, until it is put in: nothing they send names it, so what is stored of it stays. */
  const savesTransition = savePictures && Boolean(clip?.detailed);
  const picturesOf = (draft: WebPendingEditDraft | null | undefined): DraftPictures => {
    const { transition, ...pictures } = draftPictures(draft);
    return { ...pictures, ...(savesTransition && transition ? { transition } : {}) };
  };
  const inThisRender = (windows: ReadonlyMap<number, WindowEdit>, transition: BrollTransition | null | undefined) => (
    inOneRender(windows, savesTransition ? transition ?? undefined : undefined)
  );
  const sentIn = ({ draftEdits, brollTransition }: PendingBrollApply) => (
    inThisRender(new Map(draftEdits as [number, WindowEdit][]), brollTransition)
  );
  const waitingIn = (draft: WebPendingEditDraft | null): Map<number, WindowEdit> => (
    savePictures ? new Map(draftPictures(draft).windows) : webPendingWindowEdits(draft)
  );
  const [windowEdits, setWindowEditsState] = useState<Map<number, WindowEdit>>(() => waitingIn(pendingDraft));
  // EP5 #11: a staged project-default transition (null = keep the base's). Applied with the
  // window edits through the same free re-render; counts as one pending B-roll change.
  const [brollTransitionDraft, setBrollTransitionDraft] = useState<BrollTransition | null>(pendingDraft?.brollTransition ?? null);
  const [captions, setCaptions] = useState<V2Caption[]>(() => cloneCaptions(initialSubtitleState.captions));
  /** True once the creator edits subtitle words in this editor (distinct from style/template regrouping). */
  const editedWordsRef = useRef(false);
  const setCaptionsFromUser = useCallback((next: SetStateAction<V2Caption[]>) => {
    editedWordsRef.current = true;
    setCaptions(next);
  }, []);
  const [selected, setSelected] = useState(0);
  const [editingIdx, setEditingIdx] = useState<number | null>(null);
  const [cfg, setCfg] = useState<V2SubConfig>(() => ({ ...initialSubtitleState.cfg }));
  const [exp, setExp] = useState<ExportState>({ phase: "idle" });
  const logo = useLogoOverlayEditor({
    projectId,
    eligible: logoEligible,
    value: logoOverlay,
    onChange: onLogoOverlayChange,
    projectSaveStatus,
    onRetryProjectSave,
    surface,
    keepReplacedFiles: clip !== undefined,
  });
  // ความยาวการ์ด (1 ประโยค / ≤4 / ≤3 / ≤2 / 1 คำ — semantics เดียวกับ v1) —
  // จัดกลุ่มจากชุดต้นฉบับเสมอ (เปลี่ยนแล้วล้างการแก้รายใบ)
  const originalCapsRef = useRef<V2Caption[]>(
    pendingDraft?.originalCaptions ?? editSnapshot?.originalCaptions ?? preview?.captions ?? [],
  );
  const [cardLen, setCardLen] = useState<V2CardLen>(() => initialSubtitleState.cardLen);
  // ปรับสี scope รายการ์ด
  const [scope, setScope] = useState<"all" | "card">("all");
  const [overrides, setOverrides] = useState<V2CardOverrides>(() => cloneOverrides(initialSubtitleState.overrides));
  const [tailHoldMs, setTailHoldMsState] = useState<number>(() => initialSubtitleState.tailHoldMs);
  function setTailHoldMs(next: number) {
    setTailHoldMsState(clampTailHoldMs(next));
  }
  // HERO-116 (Phase A1): baseline tracks the last loaded/exported subtitle state so any local
  // change to captions, overrides, cfg, cardLen, or tailHoldMs arms beforeunload + localStorage
  // draft persistence, and survives reload, tab drop, B-roll apply, or "แก้ซับต่อ".
  // With `savePictures` it is what the server has, pictures included.
  const [subtitleBaseline, setSubtitleBaseline] = useState<SubtitleDraftState>(() => cloneSubtitleDraftState({
    ...initialSubtitleState, ...(savePictures ? { pictures: picturesOf(pendingDraft) } : {}),
  }));
  const subtitleBaselineRef = useRef<SubtitleDraftState>(subtitleBaseline);
  subtitleBaselineRef.current = subtitleBaseline;
  // Pagehide and unmount can still be using a handler from before the last read.
  const unreadRef = useRef(pendingEditUnread);
  unreadRef.current = pendingEditUnread;
  const overAgentDraft = Boolean(subtitleBaseline.pictures?.overlays);
  const pictures = useMemo<DraftPictures | null>(() => (savePictures ? {
    ...inOneRender(windowEdits, savesTransition ? brollTransitionDraft ?? undefined : undefined),
    overlays: overAgentDraft
      ? { headlineHook: headlineOverride ?? null, logoOverlay: logoOverride ?? null, backgroundMusic: musicOverride ?? null, voiceVolume: voiceOverride ?? null }
      : null,
  } : null), [savePictures, savesTransition, windowEdits, brollTransitionDraft, overAgentDraft, headlineOverride, logoOverride, musicOverride, voiceOverride]);
  const currentSubtitleState = useMemo<SubtitleDraftState>(
    () => ({ captions, overrides, cfg, cardLen, tailHoldMs, ...(pictures ? { pictures } : {}) }),
    [captions, overrides, cfg, cardLen, tailHoldMs, pictures],
  );
  const currentSubtitleStateRef = useRef<SubtitleDraftState>(currentSubtitleState);
  currentSubtitleStateRef.current = currentSubtitleState;
  const hasUnsavedSubtitleEdits = useMemo(
    () => hasUnsavedSubtitleChanges(currentSubtitleState, subtitleBaseline),
    [currentSubtitleState, subtitleBaseline],
  );
  const hasUnsavedSubtitleEditsRef = useRef<boolean>(hasUnsavedSubtitleEdits);
  hasUnsavedSubtitleEditsRef.current = hasUnsavedSubtitleEdits;
  const [restorableSubtitleDraft, setRestorableSubtitleDraft] = useState<StoredSubtitleDraft | null>(null);
  const restorableSubtitleDraftRef = useRef<StoredSubtitleDraft | null>(null);
  restorableSubtitleDraftRef.current = restorableSubtitleDraft;
  /** All pages share the ordinary key. Only the detailed editor also offers detailed copies. */
  const [copies] = useState(() => browserCopies(safeSubtitleDraftStorage));
  /** Another tab changed what the banner offers. "again": and the person had answered the old question. */
  const [offerChanged, setOfferChanged] = useState<"changed" | "again" | null>(null);
  const offerChangedRef = useRef(offerChanged);
  /** On every page but the detailed editor: what waits in this browser for that one (`isForDetailedEditor`). */
  const [detailedCopy, setDetailedCopy] = useState<StoredSubtitleDraft | null>(null);
  /** The order that was let go here while its pictures found no other place yet (`letOrderGo`). */
  const leftOrderRef = useRef<string | null>(null);
  const hasEditedSubtitlesInSessionRef = useRef(false);
  const activeDraftJobIdRef = useRef<string | null>(job.jobId);
  const draftOwnerRef = useRef({ accountId, projectId });
  const draftDebounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const subtitleSaveRef = useRef<SubtitleSaveQueue | null>(subtitleSave);
  subtitleSaveRef.current = subtitleSave;
  /** The last state this editor handed to the queue (null = nothing of its own is there). */
  const queuedSubtitleStateRef = useRef<SubtitleDraftState | null>(null);
  const mountedRef = useRef(false);
  // "open": the server holds a newer version than this page has seen. "loading": it is on its way.
  const saveConflictRef = useRef<"none" | "open" | "loading">("none");
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const pendingVideoSourceSwapRef = useRef<{ time: number; resume: boolean } | null>(null);
  const windowApplyInFlightRef = useRef<PendingBrollApply | null>(null);
  const pendingApplyRef = useRef<PendingBrollApply | null>(null);
  const currentApplyOwnerRef = useRef({ accountId, projectId, jobId: job.jobId });
  const previousApplyOwnerRef = useRef({ accountId, projectId });
  // Clip pages: the run that puts pictures in, why it did not, and "then make the file".
  const applyRunRef = useRef<Promise<ClipRefusal | null> | null>(null);
  const applyRefusalRef = useRef<ClipRefusal | null>(null);
  const thenMakeFileRef = useRef(false);
  const [thenMakeFile, setThenMakeFileState] = useState(false);
  /** Clip pages: the last export that went out from here, and the revision it carried. */
  const ownExportRef = useRef<{ baseJobId: string; revision: number | undefined } | null>(null);
  useEffect(() => {
    currentApplyOwnerRef.current = { accountId, projectId, jobId: job.jobId };
  }, [accountId, projectId, job.jobId]);
  const brollViewTrackedRef = useRef(false);
  const brollAppliedSummariesRef = useRef<Map<string, BrollGrowthSummary>>(new Map());
  const [timeMs, setTimeMs] = useState(0);
  const [playing, setPlaying] = useState(false);
  const pollStop = useRef(false);
  const windowPollStop = useRef(false);
  const [adjustingAvatar, setAdjustingAvatar] = useState(false);
  const totalDurationMs = useMemo(() => Math.max(
    1_000,
    preview?.audioDurationMs ?? 0,
    captions[captions.length - 1]?.endMs ?? 0,
  ), [captions, preview?.audioDurationMs]);
  const headlineSourceText = useMemo(() => (
    script.trim()
    || effectiveFullText?.trim()
    || captions.map((caption) => caption.text).join(" ").trim()
  ), [captions, effectiveFullText, script]);
  /** The project whose clip was somebody's work already when its draft went into a new video or a file. The draft is gone
   *  after that, and the page stays: without this the clip would be taken for a new one and get a headline by itself. */
  const [workedOnProjectId, setWorkedOnProjectId] = useState<string | null>(null);
  const hasSavedSnapshot = Boolean(editSnapshot || agentDraft || (projectId && workedOnProjectId === projectId));
  const [configOverride, setConfigOverride] = useState<Record<string, unknown> | null>(null);
  /** The video that `configOverride` is of. */
  const [configJobId, setConfigJobId] = useState<string | null>(null);
  const previewConfig = configOverride ?? preview?.config ?? null;
  /** The base as the next file has it: with the pictures that still wait. */
  const nextConfig = useMemo(() => {
    const base = previewConfig as { bgVideos?: unknown[] } | null;
    const merged = windowEdits.size && Array.isArray(base?.bgVideos) ? mergedWindows(base.bgVideos, windowEdits) : null;
    return merged ? { ...base, bgVideos: retimeMotionWindows(merged, preview?.words, preview?.captions) } : base;
  }, [previewConfig, windowEdits, preview?.words, preview?.captions]);
  /** The title a style puts on the screen over these cards, also when none is saved. */
  const titleOnScreen = useCallback(
    ({ title, cfg: design, templateId }: StyleInUse, cards: V2Caption[]) => {
      const clipMs = headlineClipMs(title, totalDurationMs, tailHoldMs);
      const asked = titleInLook(resolveInitialPostPhaseHeadlineHook({
        headlineOverride: title,
        hasSavedSnapshot,
        activeTemplateId: templateId,
        activeTemplateHookPreset:
          templateId && isActiveStylePackId(templateId)
            ? stylePack(templateId).headlineHookPreset
            : null,
        captions: cards,
        headlineSourceText,
        totalDurationMs: clipMs,
        subtitleVerticalPos: design.verticalPos,
        accentColor: design.accentColor,
        firstLook: isFirstLookClip(preview),
      }), design.look);
      return titleForPreview(asked, nextConfig, cards.length ? design.verticalPos : null, cards, preview?.words);
    },
    [hasSavedSnapshot, headlineSourceText, totalDurationMs, tailHoldMs, preview, nextConfig],
  );
  const savedTitle = headlineOverride ?? headlineHook;
  const [headlineSuggestions, setHeadlineSuggestions] = useState<HeadlineHookSuggestion[]>([]);
  const [headlineSuggestionState, setHeadlineSuggestionState] = useState<"idle" | "loading" | "success" | "error">("idle");
  const [headlineSuggestionError, setHeadlineSuggestionError] = useState("");
  const overlayShots = useMemo(() => {
    const base = preview?.config as {
      shotFaceZones?: readonly OverlayShot[];
      bgVideos?: readonly OverlayShot[];
      faceSafePlacement?: boolean;
    } | undefined;
    if (base?.faceSafePlacement === false) return undefined;
    return base?.shotFaceZones?.length ? base.shotFaceZones : base?.bgVideos;
  }, [preview?.config]);
  const resolvedHeadlineHook = useMemo(
    () => titleOnScreen({ title: savedTitle, cfg, templateId: activeTemplateId }, captions),
    [titleOnScreen, savedTitle, cfg, activeTemplateId, captions],
  );

  const headlineSuggestionAbortRef = useRef<AbortController | null>(null);

  /** The time the title had when it was put over the whole clip. */
  const titleTimeRef = useRef<HeadlineTime | null>(null);

  function setHeadlineHook(patch: Partial<HeadlineHookConfig>) {
    // On screen a late title is held inside the clip. The time that was chosen stays, for when the clip is longer again.
    const kept = savedTitle?.startMs && !savedTitle.wholeClip ? savedTitle : null;
    const current = kept ? { ...resolvedHeadlineHook, startMs: kept.startMs, durationMs: kept.durationMs } : resolvedHeadlineHook;
    if (patch.wholeClip && !current.wholeClip) {
      titleTimeRef.current = { startMs: current.startMs, durationMs: current.durationMs, timeChosen: current.timeChosen };
    }
    const merged = applyHeadlineHookPatchWithFallback(
      current,
      headlineTimePatch(patch, current, titleTimeRef.current),
      headlineSourceText,
      totalDurationMs,
    );
    const next = normalizeHeadlineHookDraft(
      merged,
      headlineClipMs(merged, totalDurationMs, tailHoldMs),
      cfg.verticalPos,
    );
    if (next && merged.startMs && !merged.wholeClip) {
      if (patch.startMs === undefined) next.startMs = merged.startMs;
      if (patch.durationMs === undefined && merged.durationMs) next.durationMs = merged.durationMs;
    }
    // A chosen title style brings the captions along: one clip has one look.
    if (next && ("look" in patch || isTitleStylePick(patch))) {
      const inUse = styleInUse();
      const look = hasCurrentTitleLook(next) ? CURRENT_LOOK : undefined;
      chooseStyle({
        ...inUse, title: next,
        cfg: isCurrentLook(inUse.cfg.look) === isCurrentLook(look) ? inUse.cfg : restyleSubtitles(inUse.cfg, { look }),
      });
      return;
    }
    putTitle(next ?? undefined);
  }

  function putTitle(next: HeadlineHookConfig | undefined) {
    touchTool("headlineHook");
    setHeadlineOverrideState(next);
    onHeadlineHookChange(next);
  }

  /** The newest of the style, also for a key that was bound in an earlier render. */
  const styleNow = { title: savedTitle, shown: resolvedHeadlineHook, templateId: activeTemplateId, totalDurationMs, tailHoldMs, putTitle, onTemplateSelect };
  const styleRef = useRef(styleNow);
  styleRef.current = styleNow;
  const transitionRef = useRef<{ now?: BrollTransition; put: (value: BrollTransition) => void }>({ put: () => {} });
  /** Taken back while pictures were being put in. It can only be changed after that. */
  const laterTransitionRef = useRef<BrollTransition | null>(null);
  function styleInUse(): StyleInUse {
    const { title, shown, templateId } = styleRef.current;
    const transition = laterTransitionRef.current ?? transitionRef.current.now;
    return { cfg: currentSubtitleStateRef.current.cfg, title, shown, templateId, ...(transition ? { transition } : {}) };
  }

  function putStyle(next: StyleInUse) {
    const now = styleInUse();
    if (next.cfg !== now.cfg) setCfg(next.cfg);
    if (next.title !== now.title) styleRef.current.putTitle(next.title);
    if (next.templateId !== now.templateId) {
      setActiveTemplateId(next.templateId);
      styleRef.current.onTemplateSelect?.(next.templateId ?? undefined);
    }
    if (next.transition && next.transition !== now.transition) {
      if (pendingApplyRef.current) laterTransitionRef.current = next.transition;
      else transitionRef.current.put(next.transition);
    }
  }

  /** Somebody chose a style: it is one step of Undo, with everything it brought. A clip page keeps its own steps. */
  function chooseStyle(next: StyleInUse, words?: { captions: V2Caption[]; cardLen: V2CardLen }) {
    if (words) commitCaptionChange(words.captions, {}, 0, words.cardLen, next);
    else if (clip) putStyle(next);
    else commitCaptionChange(cloneCaptions(captions), overrides, selected, cardLen, next);
  }

  const changedMusic = musicOverride ?? backgroundMusic;
  const madeVoiceVolume = baseVoiceVolume(preview?.config);
  const chosenVoiceVolume = voiceOverride ?? voiceVolume;
  /** Undefined: the voice is as loud as the clip was made with, so there is nothing to do. */
  const changedVoiceVolume = chosenVoiceVolume === madeVoiceVolume ? undefined : chosenVoiceVolume;
  const baseMusic = useMemo(() => baseBackgroundMusicEdit(preview?.config), [preview?.config]);
  // Same voice the burn re-mixes (backgroundMusicVoiceFile on the server): without one the music
  // cannot be changed, so the panel says so and the export never sends a change.
  const configVoiceFile = preview?.config?.voiceFile;
  const musicVoiceSrc = preview?.voiceUrl?.trim()
    || (typeof configVoiceFile === "string" && configVoiceFile.trim() ? configVoiceFile : null);
  const musicSegments = useMemo(
    () => speechSegments({ words: preview?.words, captions: preview?.captions }),
    [preview?.captions, preview?.words],
  );
  const [previewAudio, setPreviewAudio] = useState<PreviewAudioState>(DEFAULT_PREVIEW_AUDIO_STATE);
  // A changed voice alone plays with the clip's own music, which then makes room for it as in the file (ADR 0076). A
  // silent voice needs no room.
  const heardMusic = useMemo<BackgroundMusicEdit | undefined>(() => {
    if (changedVoiceVolume === undefined) return changedMusic;
    const music = changedMusic ?? { ...baseMusic.edit, ducking: true };
    return changedVoiceVolume === 0 ? { ...music, ducking: false } : music;
  }, [changedMusic, changedVoiceVolume, baseMusic]);
  // Where the voice has a level to choose, another song alone is heard at the level of the film too: the first touch of
  // the voice is no jump there either. Everywhere else a song alone plays as ever.
  const hearsLevel = changedVoiceVolume !== undefined || (clip?.detailed === true && !!changedMusic && madeVoiceVolume > 0);
  const sameMusic = !changedMusic || (changedMusic.track === null && !baseMusic.hasMusic);
  const voiceEdit = useMemo<VoiceEdit | undefined>(
    () => (hearsLevel ? { volume: changedVoiceVolume ?? madeVoiceVolume, made: madeVoiceVolume, filmStandsIn: sameMusic } : undefined),
    [hearsLevel, changedVoiceVolume, madeVoiceVolume, sameMusic],
  );
  // The server takes the voice of the config first. A level is measured on that very file.
  const heardVoiceSrc = voiceEdit && typeof configVoiceFile === "string" && configVoiceFile.startsWith("/") ? configVoiceFile : musicVoiceSrc;
  const madeMusicFile = preview?.config?.bgmFile;
  const madeMusicSrc = voiceEdit && !changedMusic && !baseMusic.edit.track && typeof madeMusicFile === "string" && /^(\/|https?:)/.test(madeMusicFile)
    ? madeMusicFile : undefined;
  const bgmPreviewActive = Boolean(heardMusic && musicVoiceSrc);
  const previewListenerIntent = useMemo<PreviewListenerIntent>(
    () => ({ muted: previewAudio.muted, volume: previewAudio.volume }),
    [previewAudio.muted, previewAudio.volume],
  );
  const handleBgmListenerIntentChange = useCallback((next: PreviewListenerIntent) => {
    setPreviewAudio((prev) => {
      const updated = applyObservedPreviewAudio(prev, next);
      if (
        updated.muted === prev.muted
        && Math.abs(updated.volume - prev.volume) <= 1e-4
        && Math.abs(updated.lastAudibleVolume - prev.lastAudibleVolume) <= 1e-4
      ) {
        return prev;
      }
      return updated;
    });
  }, []);
  useBackgroundMusicPreview({
    videoRef,
    music: heardMusic,
    voiceSrc: heardVoiceSrc,
    segments: musicSegments,
    listenerIntent: previewListenerIntent,
    onListenerIntentChange: handleBgmListenerIntentChange,
    voiceEdit,
    musicSrc: madeMusicSrc,
  });

  function setBackgroundMusic(patch: Partial<BackgroundMusicEdit>) {
    const current = changedMusic ?? baseMusic.edit;
    const isNewTrack = patch.track !== undefined && patch.track !== current.track;
    const next: BackgroundMusicEdit = {
      track: patch.track !== undefined ? patch.track : current.track,
      volume: Math.min(1, Math.max(0, patch.volume ?? current.volume)),
      // A newly picked track ducks under the voice unless the creator says otherwise.
      ducking: patch.ducking ?? (isNewTrack ? true : current.ducking),
    };
    if (next.track === null) next.ducking = false;
    touchTool("backgroundMusic");
    setMusicOverrideState(next);
    onBackgroundMusicChange(next);
  }

  /** Undefined: as the clip was made. */
  function setVoiceVolume(next: number | undefined) {
    touchTool("voiceVolume");
    const level = next === undefined || next === madeVoiceVolume ? undefined : Math.min(2, Math.max(0, next));
    setVoiceOverrideState(level);
    onVoiceVolumeChange(level);
  }

  function resetBackgroundMusic() {
    touchTool("backgroundMusic");
    setMusicOverrideState(undefined);
    // Step 2 goes back to the rendered music too, unless that path is not a library track.
    onBackgroundMusicChange(undefined, baseMusic.hasMusic && !baseMusic.edit.track ? undefined : baseMusic.edit);
  }

  // M1: apply พรีเซ็ตซับต้องล้าง per-card overrides เหมือน applyCardLen ด้านล่าง — ไม่งั้นสี
  // ที่ตั้งไว้รายใบ (ชนะ cfg เสมอ) จะทำให้พรีเซ็ต "ไม่ติด" เงียบ ๆ บนการ์ดที่เคยแก้สีเอง
  const stylePresets = useEditorStylePresets({
    subtitleConfig: cfg,
    subtitleCardLen: cardLen,
    headlineConfig: resolvedHeadlineHook,
    logoConfig: logoOverlay,
    // A saved style keeps the look it was saved with.
    onApplySubtitle: (config, presetCardLen) => chooseStyle({ ...styleInUse(), cfg: numbersStayOff<V2SubConfig>(config, cfg) }, {
      captions: regroupCaptions(originalCapsRef.current, presetCardLen, effectiveWords, effectiveFullText, cfg.fontSize, config),
      cardLen: presetCardLen,
    }),
    onApplyHeadline: (config) => setHeadlineHook({ ...config, look: config.look, presetChosen: config.presetChosen, ...timeOfStyle(config, resolvedHeadlineHook) }),
    onApplyLogo: onLogoOverlayChange,
    canApplyLogo: canRunProjectOperation,
    enabled: !clip || clip.detailed,
    ...(clip ? { word: "ชุด" } : {}),
  });

  function selectHeadlineSuggestion(suggestion: HeadlineHookSuggestion) {
    setHeadlineHook({
      enabled: true,
      headline: suggestion.headline,
      subheadline: suggestion.subheadline,
    });
    trackEvent("headline_hook_suggestion_selected", {
      properties: { surface },
    });
  }

  async function generateHeadlineSuggestions() {
    if (!headlineSourceText || headlineSuggestionState === "loading") return;
    headlineSuggestionAbortRef.current?.abort();
    const controller = new AbortController();
    headlineSuggestionAbortRef.current = controller;
    setHeadlineSuggestionState("loading");
    setHeadlineSuggestionError("");
    try {
      const response = await fetch("/api/videos/headline-hook-suggestions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: headlineSourceText.slice(0, 12_000) }),
        signal: controller.signal,
      });
      const body = await response.json().catch(() => null) as {
        suggestions?: unknown;
        message?: string;
        error?: string;
      } | null;
      if (!response.ok) {
        throw new Error(body?.message ?? body?.error ?? "AI เขียนพาดหัวไม่สำเร็จ");
      }
      const suggestions = normalizeHeadlineHookSuggestions(body);
      if (suggestions.length === 0) throw new Error("AI ยังส่งพาดหัวที่ใช้ได้ไม่สำเร็จ");
      setHeadlineSuggestions(suggestions);
      setHeadlineSuggestionState("success");
      trackEvent("headline_hook_suggestions_generated", {
        properties: { surface, count: suggestions.length },
      });
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return;
      const message = error instanceof Error ? error.message : "AI เขียนพาดหัวไม่สำเร็จ";
      setHeadlineSuggestionError(message);
      setHeadlineSuggestionState("error");
    } finally {
      if (headlineSuggestionAbortRef.current === controller) {
        headlineSuggestionAbortRef.current = null;
      }
    }
  }

  // ── Phase 2: per-window b-roll editing (Task 11) ──────────────────────────
  // windowEdits ล้วนอยู่ฝั่ง client จนกว่าจะกด "อัปเดตวิดีโอ" (batched, ไม่เรนเดอร์ทีละจุด).
  // configOverride แทนที่ preview.config หลัง apply สำเร็จ (เห็น bgVideos ใหม่บน timeline)
  // — captions/overrides/cfg เป็น state แยกอยู่แล้ว (init ครั้งเดียวจาก preview เดิม) จึงไม่ถูก
  // เขียนทับตอน config เปลี่ยน (ตามสเปค: ต้องรอด "ไม่แตะ" ของแก้ซับ).
  const windowUndoRef = useRef<Map<number, WindowEdit>[]>([]);
  const windowRedoRef = useRef<Map<number, WindowEdit>[]>([]);
  const [windowHistory, setWindowHistory] = useState({ undo: 0, redo: 0 });
  const [selectedWindow, setSelectedWindow] = useState<number | null>(null);
  const [applyingWindows, setApplyingWindows] = useState<{
    phase: "submitting" | "queued" | "processing" | "disconnected";
    progress: number;
    queuePosition: number | null;
  } | null>(null);
  const applyingWindowsLabel = applyingWindows?.phase === "queued"
    ? applyingWindows.queuePosition
      ? `รอคิวอัปเดต B-roll #${applyingWindows.queuePosition}`
      : "รอคิวอัปเดต B-roll"
    : applyingWindows?.phase === "processing"
      ? `กำลังอัปเดต B-roll ${applyingWindows.progress}%`
      : applyingWindows?.phase === "disconnected"
        ? "กำลังเชื่อมต่อเพื่อตรวจสถานะ B-roll"
        : applyingWindows ? "กำลังเชื่อมต่อเพื่อตรวจสถานะ B-roll" : null;
  const [pendingBrollIntent, setPendingBrollIntent] = useState<PendingBrollIntent | null>(null);
  const pendingBrollEditCount = windowEdits.size + (brollTransitionDraft ? 1 : 0);
  const baseBrollTransition = effectiveBrollTransition(
    undefined,
    (previewConfig as { brollTransition?: unknown } | null)?.brollTransition,
  );
  const brollTransitionDefault = brollTransitionDraft ?? baseBrollTransition;
  transitionRef.current = { now: brollEditAvailable ? brollTransitionDefault : undefined, put: setBrollTransitionDefault };
  useEffect(() => {
    const later = laterTransitionRef.current;
    if (!later || applyingWindows || pendingApplyRef.current) return;
    laterTransitionRef.current = null;
    transitionRef.current.put(later);
  }, [applyingWindows]);
  const baseBrollTimelineSpans = useMemo(
    () => brollWindowSpans(previewConfig, totalDurationMs),
    [previewConfig, totalDurationMs],
  );
  const baseWindows = baseWindowsOf(previewConfig);
  /** The clip that the numbers of waiting pictures are of. */
  const keptClip: KeptClip = { jobId: (configOverride && configJobId) || job.jobId || "", base: baseWindows ?? [], spans: baseBrollTimelineSpans };
  /** The pictures as they will be, with what waits. Everything that shows or counts pictures reads this. */
  const brollTimelineSpans = useMemo(
    () => windowsNow(baseWindows, windowEdits, baseBrollTimelineSpans).map((now) => ({
      ...baseBrollTimelineSpans.find(({ index }) => index === now.baseIndex)!, ...now,
    })),
    [baseWindows, baseBrollTimelineSpans, windowEdits],
  );
  useEffect(() => {
    if (
      !brollEditAvailable
      || brollViewTrackedRef.current
      || baseBrollTimelineSpans.length === 0
    ) return;
    brollViewTrackedRef.current = true;
    trackEvent("editor_broll_edit_viewed", {
      status: "info",
      properties: { surface, windowCount: baseBrollTimelineSpans.length },
    });
  }, [brollEditAvailable, baseBrollTimelineSpans.length, surface]);
  // compositeBaseUrl แทนที่ preview.compositeBaseUrl หลัง apply สำเร็จ (งาน avatar) —
  // ไม่งั้น AvatarAdjustOverlay จะ re-composite ทับ base เก่า (ก่อนแก้ b-roll) แล้วเขียน
  // ทับผลแก้ b-roll ทิ้งอย่างเงียบๆ ตอนกด save ใน Avatar Adjust (บั๊กที่ fix นี้แก้)
  const [compositeBaseUrlOverride, setCompositeBaseUrlOverride] = useState<string | null>(null);
  const compositeBaseUrl = compositeBaseUrlOverride ?? preview?.compositeBaseUrl ?? null;
  const [cutawayPersonRangesOverride, setCutawayPersonRangesOverride] = useState<
    { start: number; end: number }[] | null
  >(null);
  /** Clip pages: "แบบของคลิปนี้", the look before anybody changed it. */
  const madeLook = useMemo(() => (clip ? computeInitialSubtitleState({
    pendingDraft: null, editSnapshot: undefined, preview, initialSubtitleConfig, activeTemplateId: initialActiveTemplateId,
  }).cfg : cfg), [cfg, clip, initialActiveTemplateId, initialSubtitleConfig, preview]);
  const cutawayPersonRanges = cutawayPersonRangesOverride ?? preview?.cutawayPersonRanges ?? null;
  // Legacy upload-cutaway previews (created before `cutawayPersonRanges` was persisted) replay
  // the original creation formula instead of guessing the alternation from `sourceIndex` — the
  // same deterministic reconstruction the worker uses. The status poll deliberately never
  // returns `inputJson`, so a legacy project rendered with a CUSTOM clip count can still show an
  // approximate eye state here; the render itself is always exact (the worker reconstructs with
  // that job's targetClipCount) and the first apply persists exact ranges for good.
  const legacyCutawayBaseRanges = useMemo(
    () => (
      preview?.avatarModel === "upload-cutaway" && !Array.isArray(preview?.cutawayPersonRanges)
        ? reconstructCutawayPersonRanges({
            captions: preview?.captions,
            audioDurationMs: preview?.audioDurationMs,
            windowSec: Number(process.env.NEXT_PUBLIC_BROLL_WINDOW_SEC) || 4,
          })
        : []
    ),
    [preview],
  );

  function cancelSubtitleDraftWrite() {
    if (draftDebounceTimerRef.current !== null) {
      clearTimeout(draftDebounceTimerRef.current);
      draftDebounceTimerRef.current = null;
    }
  }

  /** Pictures that are chosen in the detailed editor never cost a minute. On other pages the server knows it of the ones
   *  it has, and what it does not have never comes there (`detailedCopy`). */
  const picturesAreFree = Boolean(clip?.detailed);

  function wordsAreUnsaved(): boolean {
    return savePictures
      ? !subtitleDraftEquals(currentSubtitleStateRef.current, subtitleBaselineRef.current)
      : hasUnsavedSubtitleEditsRef.current;
  }

  /** What this browser has to keep: the words on screen, and the pictures the server does not have. Null: nothing. */
  function browserCopy(): (Omit<SubtitleDraftState, "pictures"> & UnsavedPictures) | null {
    if (!savePictures) return hasUnsavedSubtitleEditsRef.current ? currentSubtitleStateRef.current : null;
    const { pictures: held = NO_PICTURES, ...words } = currentSubtitleStateRef.current;
    const patch = keptDiff(keptClip, subtitleBaselineRef.current.pictures ?? NO_PICTURES, held);
    // While pictures are being put in, the journal keeps them.
    const unsavedPictures: PicturesPatch = { windows: [], overlays: {}, ...patch, ...(pendingApplyRef.current ? { windows: [], transition: undefined } : {}) };
    const nothing = patchIsEmpty(unsavedPictures);
    if (picturesAreFree && (unsavedPictures.windows.length > 0 || unsavedPictures.transition !== undefined)) unsavedPictures.freeOnly = true;
    const onlyPictures = !wordsAreUnsaved();
    if (onlyPictures && nothing) return null;
    return { ...words, ...(nothing ? {} : { unsavedPictures }), ...(onlyPictures ? { onlyPictures } : {}) };
  }

  /** The clip whose copies these are: the one on screen, or another video of it. */
  function copyScope(jobId = activeDraftJobIdRef.current ?? currentApplyOwnerRef.current.jobId): SubtitleDraftScope {
    const { accountId, projectId } = currentApplyOwnerRef.current;
    return { accountId, projectId, jobId };
  }

  function writeBrowserCopy(scope: SubtitleDraftScope) {
    const copy = browserCopy();
    // A file made elsewhere can contain the closing save and leave no server draft.
    // Only a match with the saved baseline can give up its place to the next edit.
    if (copy && !unreadRef.current) releaseSavedCopies();
    const kept = !copy || copies.keep(scope, copy);
    if (!copy) copies.clear();
    if (clip?.detailed && kept && !copies.holdsMore(scope)) clearLeftOrder();
    if (clip?.detailed || restorableSubtitleDraftRef.current) askAgain();
  }

  function offer(copy: StoredSubtitleDraft | null, changed: typeof offerChanged = null) {
    restorableSubtitleDraftRef.current = copy;
    setRestorableSubtitleDraft(copy);
    offerChangedRef.current = changed;
    setOfferChanged(changed);
  }

  const waitingCopies = () => copies.waiting(copyScope(), Boolean(clip?.detailed));

  /** The banner asks about the oldest copy that says anything new, beside the server and `shown`. */
  function askAgain(shown: SubtitleDraftState = currentSubtitleStateRef.current) {
    const waiting = waitingCopies();
    const says = waiting.filter((copy) => isWorthOffering(copy, subtitleBaselineRef.current, shown));
    const asked = restorableSubtitleDraftRef.current;
    const isAsked = (copy: StoredSubtitleDraft) => sameCopy(copy, asked);
    if (says.some(isAsked) || (!asked && !says.length)) return;
    offer(says[0] ?? null, asked && !waiting.some(isAsked) ? "changed" : null);
  }

  /** The server has these: nobody needs to be asked about them. */
  function releaseSavedCopies() {
    for (const one of waitingCopies()) {
      if (one.unsavedPictures && !savePictures) continue;
      if (!isWorthOffering(one, subtitleBaselineRef.current)) copies.answer(copyScope(), one);
    }
  }

  /** Whether the answer is one to what is there now. Else nothing may be done with it: another tab has dealt with that copy,
   *  or has changed it, and then the person is asked anew. The first press after a change may still mean the old question. */
  function takesAnswer(asked: StoredSubtitleDraft, left: StoredSubtitleDraft | null = null): boolean {
    if (offerChangedRef.current !== "changed" && copies.answer(copyScope(), asked, left)) return true;
    askAgain();
    offer(restorableSubtitleDraftRef.current, "again");
    return false;
  }

  /** The clip has a new video, and everything that is kept goes along. */
  function takeCopiesAlong(from: string | null, to: string) {
    const { accountId, projectId } = currentApplyOwnerRef.current;
    cancelSubtitleDraftWrite();
    copies.carry({ accountId, projectId }, from, to);
    activeDraftJobIdRef.current = to;
    const copy = browserCopy();
    if (from && from !== to) {
      if (copy) copies.keep(copyScope(), copy);
      else copies.clear();
    }
    askAgain();
  }

  /** Pictures of a clip page that have no place now. The banner there holds back every save, so they wait where that does not. */
  function leaveForDetailedEditor(copy: StoredSubtitleDraft) {
    const left = { ...copy, unsavedPictures: { ...copy.unsavedPictures!, freeOnly: true as const } };
    if (addCopy(safeSubtitleDraftStorage(), copyScope(), left, copy.savedAt)) findDetailedCopy();
    else setDetailedCopy(left);
  }

  /** Looks again what waits for the detailed editor. */
  function findDetailedCopy() {
    if (clip?.detailed) return;
    const left = leftOrder();
    if (left && keepForDetailedEditor(left)) clearLeftOrder();
    setDetailedCopy(readSubtitleDraft(safeSubtitleDraftStorage(), { ...copyScope(), detailed: true }) ?? (left && copyOfOrder(left)));
  }

  function flushSubtitleDraftNow(overrideJobId?: string | null) {
    cancelSubtitleDraftWrite();
    if (restorableSubtitleDraftRef.current && !clip?.detailed) return;
    writeBrowserCopy(copyScope(overrideJobId ?? undefined));
  }

  /** `pictures`, with the project's own headline, logo and music where no agent's draft holds them. */
  function withTools(pictures: DraftPictures = NO_PICTURES): DraftPictures {
    return {
      ...pictures,
      overlays: pictures.overlays
        ?? { headlineHook: headlineHook ?? null, logoOverlay: projectLogo ?? null, backgroundMusic: backgroundMusic ?? null, voiceVolume: voiceVolume ?? null },
    };
  }

  /** Whether a kept copy says something that is in none of `states`. */
  function isWorthOffering(copy: StoredSubtitleDraft, ...states: SubtitleDraftState[]): boolean {
    const { unsavedPictures } = copy;
    return states.every((state) => {
      if (!copy.onlyPictures && !subtitleDraftEquals(copy, state)) return true;
      if (!savePictures || !unsavedPictures) return false;
      const there = withTools(state.pictures);
      const { pictures, missed } = putKeptBack(there, unsavedPictures, keptClip, picturesFit);
      return missed !== null || picturesDiff(there, pictures) !== null;
    });
  }

  function clearStoredSubtitleDraft() {
    cancelSubtitleDraftWrite();
    copies.clear();
  }

  /** Changes the waiting pictures and what the server has of them: on screen, and at once for the effects that follow. */
  function holdPictures(held: DraftPictures, onServer: DraftPictures) {
    const { pictures: before = NO_PICTURES } = currentSubtitleStateRef.current;
    const changed = picturesDiff(before, held);
    if (changed?.windows.length) setWindowEditsState(new Map(held.windows));
    if (changed?.transition !== undefined) setBrollTransitionDraft(changed.transition);
    const tools = held.overlays && before.overlays ? changed?.overlays ?? {}
      : held.overlays ?? (before.overlays ? { headlineHook: null, logoOverlay: undefined, backgroundMusic: null, voiceVolume: null } : {});
    if ("headlineHook" in tools) setHeadlineOverrideState(tools.headlineHook ?? undefined);
    if ("logoOverlay" in tools) setLogoOverride(tools.logoOverlay);
    if ("backgroundMusic" in tools) setMusicOverrideState(tools.backgroundMusic ?? undefined);
    if ("voiceVolume" in tools) setVoiceOverrideState(tools.voiceVolume ?? undefined);
    currentSubtitleStateRef.current = { ...currentSubtitleStateRef.current, pictures: held };
    if (!samePictures(subtitleBaselineRef.current.pictures ?? NO_PICTURES, onServer)) {
      subtitleBaselineRef.current = { ...subtitleBaselineRef.current, pictures: onServer };
      setSubtitleBaseline(subtitleBaselineRef.current);
    }
    hasUnsavedSubtitleEditsRef.current = hasUnsavedSubtitleChanges(currentSubtitleStateRef.current, subtitleBaselineRef.current);
  }

  /** The windows still follow one another: what touched still touches, and nothing overlaps. */
  function picturesFit({ windows }: DraftPictures): boolean {
    if (hasNewStructure(windows)) return placesNow(baseWindows ?? [], windows) !== null;
    const spans = baseBrollTimelineSpans.map(({ index, startMs, endMs }) => {
      const { startSec, endSec } = windows.get(index) ?? {};
      return { startMs, endMs, from: startSec === undefined ? startMs : startSec * 1_000, to: endSec === undefined ? endMs : endSec * 1_000 };
    }).sort((left, right) => left.startMs - right.startMs);
    return spans.every(({ endMs, from, to }, at) => {
      const next = spans[at + 1];
      if (to <= from) return false;
      if (!next) return true;
      const gap = next.from - to;
      return Math.abs(next.startMs - endMs) <= BROLL_TIMELINE_TOLERANCE_MS
        ? Math.abs(gap) <= BROLL_TIMELINE_TOLERANCE_MS : gap >= -BROLL_TIMELINE_TOLERANCE_MS;
    });
  }

  /**
   * This draft (or none) is on the server now. What only one side changed stays; what both changed is the
   * server's, and what that takes from the person comes back. `mineWins`: nobody else has written since.
   */
  function takePictures(draft: WebPendingEditDraft | null, mineWins = false): PicturesPatch | null {
    const theirs = picturesOf(draft);
    const { pictures: before = NO_PICTURES } = subtitleBaselineRef.current;
    let base = before;
    let mine = currentSubtitleStateRef.current.pictures ?? NO_PICTURES;
    const lostTools: WebDraftOverlays = {};
    if (theirs.overlays && !base.overlays) {
      // An agent's draft has begun, with the headline, logo and music the project had then. What the person has
      // changed of the project since is theirs to keep, unless the agent changed the same.
      const kept: WebDraftOverlays = {};
      const { overlays: own } = withTools();
      for (const name of ownToolsRef.current) {
        const agents = name === "headlineHook" ? "headline" as const : name === "backgroundMusic" || name === "voiceVolume" ? "music" as const : null;
        Object.assign(agents && draft?.agentChanges?.other.includes(agents) ? lostTools : kept, { [name]: own?.[name] ?? null });
      }
      ownToolsRef.current.clear();
      base = { ...base, overlays: theirs.overlays };
      mine = { ...mine, overlays: { ...theirs.overlays, ...kept } };
    }
    const { merged, lost } = mergePictures(base, mine, theirs, { mineWins, fits: picturesFit });
    if (picturesDiff(windowsAlone(before.windows), windowsAlone(theirs.windows))) {
      // A step back would take away what has just arrived.
      windowUndoRef.current = [];
      windowRedoRef.current = [];
      setWindowHistory({ undo: 0, redo: 0 });
    }
    holdPictures(merged, theirs);
    // Whose the lost ones are is read from what stood here.
    const whose = lost && keptDiff(keptClip, base, mine)?.windows;
    const gone = { windows: [], overlays: lostTools };
    return joinPatches(lost && { ...lost, windows: withHomes(lost.windows, whose) }, picturesDiff(theirs, applyPicturesPatch(theirs, gone)));
  }

  const copyOf = (state: SubtitleDraftState, kept: UnsavedPictures): StoredSubtitleDraft => {
    const { pictures: _pictures, ...words } = cloneSubtitleDraftState(state);
    return { ...words, ...kept, version: SUBTITLE_DRAFT_VERSION, jobId: activeDraftJobIdRef.current ?? job.jobId ?? "", savedAt: Date.now() };
  };

  /** Shows the banner with this copy, and keeps it in the browser: the creator is told why. */
  function offerCopy(copy: StoredSubtitleDraft) {
    cancelSubtitleDraftWrite();
    // Without room in the browser's storage the banner still holds it while this page is open.
    copies.leave(copyScope(copy.jobId), copy);
    askAgain();
    toast(SUBTITLE_CONFLICT_TEXT, SUBTITLE_NOTICE);
  }

  /** The person's pictures that had to give way, beside what the banner offers already. */
  const withLost = (copy: StoredSubtitleDraft | null, lost: PicturesPatch): StoredSubtitleDraft => ({
    ...(copy ?? copyOf(subtitleBaselineRef.current, { onlyPictures: true })),
    unsavedPictures: { ...(joinPatches(copy?.unsavedPictures, lost) ?? lost), ...(picturesAreFree ? { freeOnly: true as const } : {}) },
  });

  /** An order of the detailed editor, found on another page. It is followed there, but its pictures never become that
   *  page's own. */
  const isDetailedOrder = (operation: PendingBrollApply) => Boolean(operation.mustBeFree) && !clip?.detailed;

  /** What such an order has that no draft of the server holds. */
  function onlyInOrder(operation: PendingBrollApply): PicturesPatch | null {
    const { draftEdits, brollTransition } = operation;
    const { transition } = draftPictures(pendingDraft);
    const windows = subtitleBaselineRef.current.pictures?.windows ?? waitingIn(pendingDraft);
    const [there, here] = [inOneRender(windows, transition),
      inOneRender(new Map([...windows, ...(draftEdits as [number, WindowEdit][])]), brollTransition ?? transition)];
    // Of an older video nothing is known here but the numbers.
    return operation.sourceJobId === keptClip.jobId ? keptDiff(keptClip, there, here) : picturesDiff(there, here);
  }

  /** That, as a copy for the detailed editor. Without the words, so that it needs little more room than the order. */
  function copyOfOrder(operation: PendingBrollApply): StoredSubtitleDraft | null {
    const lost = onlyInOrder(operation);
    return lost && copyOf({ ...subtitleBaselineRef.current, captions: [], overrides: {} }, { onlyPictures: true, unsavedPictures: { ...lost, freeOnly: true } });
  }

  /** What only this browser has of such an order waits for the detailed editor. False: there is no place for it now. */
  function keepForDetailedEditor(operation: PendingBrollApply): boolean {
    const copy = copyOfOrder(operation);
    return !copy || addCopy(safeSubtitleDraftStorage(), copyScope(), copy);
  }

  /** Nothing comes of this order. An order of the detailed editor leaves the journal only when the server has its pictures
   *  or a copy in this browser does. Until then it stays there (`leftOrder`): it stands in nobody's way, and is tried
   *  again. False: the journal cannot be changed. */
  function letOrderGo(operation: PendingBrollApply): boolean {
    if (!clip?.detailed && !isDetailedOrder(operation)) {
      if (!clearPendingBrollApply(brollStorage(), operation)) return false;
      pendingApplyRef.current = null;
      return true;
    }
    pendingApplyRef.current = null;
    leftOrderRef.current = operation.idempotencyKey;
    if (clip?.detailed) writeBrowserCopy(copyScope());
    else findDetailedCopy();
    const left = leftOrder();
    // Found again later it is one that never went out: nobody asks for its job, and no other page sends it.
    if (left) writePendingBrollApply(brollStorage(), { ...left, jobId: null, expectedPendingRevision: "unsent", thenMakeFile: undefined });
    return true;
  }
  function leftOrder(): PendingBrollApply | null {
    const { accountId, projectId } = currentApplyOwnerRef.current;
    if (!leftOrderRef.current || !accountId || !projectId) return null;
    const saved = readPendingBrollApply(brollStorage(), accountId, projectId);
    return saved.kind === "found" && saved.operation.idempotencyKey === leftOrderRef.current ? saved.operation : null;
  }
  function clearLeftOrder() {
    const left = leftOrder();
    if (left) clearPendingBrollApply(brollStorage(), left);
    leftOrderRef.current = null;
  }

  /** What is on screen, on top of the draft revision this page knows. */
  function subtitleSaveItem(): SubtitleSaveItem | null {
    const baseJobId = activeDraftJobIdRef.current;
    if (!baseJobId) return null;
    const state = currentSubtitleStateRef.current;
    return {
      baseJobId,
      expectedRevision: pendingRevisionRef.current ?? null,
      state,
      originalCaptions: originalCapsRef.current,
      ...(savePictures ? {
        additions: () => {
          const sent = draftAdditions(subtitleBaselineRef.current.pictures ?? NO_PICTURES, state.pictures ?? NO_PICTURES);
          return sent && picturesAreFree && (sent.windows?.length || sent.brollTransition !== undefined) ? { ...sent, freeOnly: true } : sent;
        },
      } : {}),
      onSaved: ({ revision, webOnly }, sent) => {
        const saved = savePictures ? {
          ...state, pictures: savedPictures(subtitleBaselineRef.current.pictures ?? NO_PICTURES, state.pictures ?? NO_PICTURES, sent, webOnly),
        } : state;
        // The next request is measured against it, also when this page has closed.
        if (savePictures) subtitleBaselineRef.current = saved;
        if (!mountedRef.current) return;
        saveConflictRef.current = "none";
        forceApplyNextPendingEditRef.current = false;
        pendingRevisionRef.current = revision;
        appliedPendingRevisionRef.current = revision;
        subtitleBaselineRef.current = saved;
        if (captionsMatch(currentSubtitleStateRef.current.captions, saved.captions)) editedWordsRef.current = false;
        hasUnsavedSubtitleEditsRef.current = hasUnsavedSubtitleChanges(currentSubtitleStateRef.current, saved);
        setSubtitleBaseline(saved);
        releaseSavedCopies();
        if (!hasUnsavedSubtitleEditsRef.current) copies.clear();
        if (restorableSubtitleDraftRef.current) askAgain();
      },
      onConflict: (error) => {
        if (!mountedRef.current) return false;
        // An agent's draft on another render: it stays untouched, and so does the text here.
        if (error === "stale_revision") {
          saveConflictRef.current = "open";
          void loadNewerSubtitles();
        }
        return true;
      },
    };
  }

  function queueSubtitleSave() {
    const item = subtitleSaveItem();
    if (!item || !subtitleSave) return;
    queuedSubtitleStateRef.current = item.state;
    subtitleSave.push(item);
  }

  /** Somebody else saved a newer version. Load it; the resync effect below then keeps what was
   *  typed here in the restore banner. */
  async function loadNewerSubtitles() {
    if (saveConflictRef.current !== "open") return;
    if (wordsAreUnsaved() && restorableSubtitleDraftRef.current) {
      // The banner still offers an older version and can hold only one. Nothing is replaced on
      // screen until the creator has answered it.
      toast.error(SUBTITLE_DRAFT_RESTORE_COPY.title, SUBTITLE_NOTICE);
      return;
    }
    saveConflictRef.current = "loading";
    forceApplyNextPendingEditRef.current = true;
    const latest = await onReloadPendingEdit();
    if (latest || !mountedRef.current) return;
    // Offline, or that version is gone (exported): keep what is on screen and ask again later. A
    // version that is still there answers with the same conflict, so nothing is written over it.
    forceApplyNextPendingEditRef.current = false;
    saveConflictRef.current = "none";
    pendingRevisionRef.current = undefined;
    appliedPendingRevisionRef.current = null;
    if (hasUnsavedSubtitleEditsRef.current) {
      queueSubtitleSave();
      subtitleSave?.retryLater();
    }
  }

  /** Before an export or a B-roll render: the server gets the text on screen first. False = a
   *  newer version is on the server, so nothing may go out yet; the creator is told why.
   *  `all`: also text that was not changed here. */
  async function saveSubtitlesFirst(all = false): Promise<boolean> {
    if (!subtitleSave) return true;
    // The effect that queues an edit may not have run yet.
    if (all || (hasUnsavedSubtitleEditsRef.current
      && queuedSubtitleStateRef.current !== currentSubtitleStateRef.current)) queueSubtitleSave();
    if (saveConflictRef.current === "open") {
      if (hasUnsavedSubtitleEditsRef.current) subtitleSave.retry();
      else void loadNewerSubtitles();
    }
    await subtitleSave.flush();
    if (saveConflictRef.current === "none") return true;
    toast.error(
      restorableSubtitleDraftRef.current ? SUBTITLE_DRAFT_RESTORE_COPY.title : EDITOR_STALE_REVISION_MESSAGE,
      SUBTITLE_NOTICE,
    );
    return false;
  }

  /** After a `stale_revision` refusal: the newer revision, when it is this page's own save of
   *  `state`. Anything else, also an older editor's save of other text, is a real conflict. */
  async function ownNewerRevision(
    baseJobId: string,
    sentRevision: number | undefined,
    state: () => SubtitleDraftState,
  ): Promise<number | null> {
    const own = await subtitleSave?.ownSaveAfter(baseJobId, sentRevision ?? null);
    if (!own || !subtitleDraftEquals(own.state, state())) return null;
    // Pictures that were left out of it are not on the server: nothing there differs from what is known.
    const same = !savePictures || own.withheld || picturesDiff(own.state.pictures ?? NO_PICTURES, state().pictures ?? NO_PICTURES) === null;
    return same ? own.revision : null;
  }

  /** The same for a clip page, where the page's own export may have moved the draft as well: "none"
   *  when it has cleared it. Null: changed elsewhere, or not known. */
  async function ownRevisionNow(
    baseJobId: string,
    sentRevision: number | undefined,
    state: () => SubtitleDraftState,
  ): Promise<number | "none" | null> {
    const own = await ownNewerRevision(baseJobId, sentRevision, state);
    if (own !== null || !clip) return own;
    const seen = agentPart(pendingDraft);
    // From before the reading: afterwards the page may show what it has brought.
    const pictures = [subtitleBaselineRef.current.pictures ?? NO_PICTURES, state().pictures ?? NO_PICTURES];
    const words = savePictures ? state() : null;
    const { draft: found, known } = await clip.readDraft();
    if (!known) return null;
    if (!found) {
      const sent = ownExportRef.current;
      return sent?.baseJobId === baseJobId && sent.revision === sentRevision ? "none" : null;
    }
    const { draft } = found;
    const samePart = savePictures
      ? pictures.some((own) => samePictures(own, picturesOf(draft))) && (savesTransition || draft.brollTransition === pendingDraft?.brollTransition)
      : agentPart(draft) === seen;
    return (found.baseJobId ?? baseJobId) === baseJobId && samePart && subtitleDraftEquals({
      captions: draft.captions, overrides: draft.captionOverrides, cfg: draft.subtitleConfig,
      cardLen: draft.cardLen, tailHoldMs: clampTailHoldMs(draft.tailHoldMs ?? 0),
    }, words ?? state()) ? found.revision : null;
  }

  // Clip pages: the clip was read again. The state starts anew where it is declared last (`opened`);
  // here follows what does not belong to a render, before the effects below look at it.
  const openedBaseRef = useRef<string | null>(null);
  useEffect(() => {
    if (opening === 0) return;
    const sameBase = openedBaseRef.current === job.jobId;
    openedBaseRef.current = job.jobId;
    pendingRevisionRef.current = pendingEdit?.revision;
    appliedPendingRevisionRef.current = null;
    // Pictures that wait here stay with the video they were chosen for.
    forceApplyNextPendingEditRef.current = sameBase && pendingEdit !== null;
    brollRebasePendingRef.current = false;
    originalCapsRef.current = pendingDraft?.originalCaptions ?? editSnapshot?.originalCaptions ?? preview?.captions ?? [];
    committedRef.current = cloneCaptions(captions);
    historyRef.current = { past: [], future: [] };
    hasEditedSubtitlesInSessionRef.current = false;
    copies.forget();
    saveConflictRef.current = "none";
    if (sameBase) return;
    appliedPendingMediaRef.current = new Map();
    appliedPendingTransitionRef.current = null;
    windowUndoRef.current = [];
    windowRedoRef.current = [];
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only a new reading drives this
  }, [opening]);

  // Load any stored local subtitle draft on mount / job change (including reopen after reload,
  // B-roll recovery, or "แก้ซับต่อ" via resumeExportEditSnapshot). Keep restore explicit via
  // banner rather than silently overwriting the loaded baseline or server pendingEdit.
  useEffect(() => {
    const previousOwner = draftOwnerRef.current;
    const ownerChanged = previousOwner.accountId !== accountId || previousOwner.projectId !== projectId;
    if (ownerChanged) {
      cancelSubtitleDraftWrite();
      hasEditedSubtitlesInSessionRef.current = false;
      editedWordsRef.current = false;
      copies.forget();
      restorableSubtitleDraftRef.current = null;
      setRestorableSubtitleDraft(null);
      setDetailedCopy(null);
      draftOwnerRef.current = { accountId, projectId };
      activeDraftJobIdRef.current = job.jobId;
    }

    if (!job.jobId) return;
    takeCopiesAlong(activeDraftJobIdRef.current, job.jobId);
    if (!accountId || !projectId) return;
    // If a B-roll rerender finished on the server while the tab was closed, migrate the
    // subtitle draft from the verified sourceJobId onto the newly active jobId.
    const pendingBroll = readPendingBrollApply(brollStorage(), accountId, projectId);
    const finishedFrom = pendingBroll.kind === "found"
      && pendingBroll.operation.jobId === job.jobId
      && pendingBroll.operation.sourceJobId !== job.jobId ? pendingBroll.operation.sourceJobId : null;
    if (finishedFrom) takeCopiesAlong(finishedFrom, job.jobId);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- what waits in the browser is only known by looking
    findDetailedCopy();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the helpers read refs
  }, [accountId, projectId, job.jobId, opening]);

  // Retry a blocked local write when the server draft becomes known, even if it is empty.
  const applying = savePictures && applyingWindows !== null;
  const unread = pendingEditUnread;
  const savedBaseline = savePictures ? subtitleBaseline : null;

  // Debounced per-job localStorage autosave whenever post-phase subtitle state differs from
  // the loaded baseline. Never overwrites a pending un-restored draft awaiting user choice
  // (the detailed editor keeps its own work beside that one: `browserCopies`).
  useEffect(() => {
    if (!accountId || !projectId || !job.jobId) return;
    if (restorableSubtitleDraft !== null && !clip?.detailed) return;
    if (hasUnsavedSubtitleEdits) {
      hasEditedSubtitlesInSessionRef.current = true;
      cancelSubtitleDraftWrite();
      draftDebounceTimerRef.current = setTimeout(() => {
        draftDebounceTimerRef.current = null;
        writeBrowserCopy({ accountId, projectId, jobId: activeDraftJobIdRef.current ?? job.jobId });
      }, SUBTITLE_DRAFT_DEBOUNCE_MS);
      return cancelSubtitleDraftWrite;
    }
    if (hasEditedSubtitlesInSessionRef.current) {
      cancelSubtitleDraftWrite();
      const scope = { accountId, projectId, jobId: activeDraftJobIdRef.current ?? job.jobId };
      writeBrowserCopy(scope);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the helpers read refs
  }, [accountId, projectId, job.jobId, currentSubtitleState, hasUnsavedSubtitleEdits, restorableSubtitleDraft, applying, savedBaseline, unread]);

  // Save the same edits on the server. An unanswered restore banner does not hold this up: it
  // only protects the browser's own copy.
  useEffect(() => {
    if (job.jobId) subtitleSave?.openBase(job.jobId);
  }, [subtitleSave, job.jobId]);
  useEffect(() => {
    if (!subtitleSave || !job.jobId) return;
    if (hasUnsavedSubtitleEdits) {
      queueSubtitleSave();
    } else if (queuedSubtitleStateRef.current) {
      queuedSubtitleStateRef.current = null;
      subtitleSave.drop(subtitleSaveItem() ?? undefined);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the helpers read refs
  }, [subtitleSave, job.jobId, currentSubtitleState, hasUnsavedSubtitleEdits, applying]);
  // A conflict that waited for the creator to answer the restore banner.
  useEffect(() => {
    if (restorableSubtitleDraft === null) void loadNewerSubtitles();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only the answer drives this
  }, [restorableSubtitleDraft]);

  // Flush any pending debounced subtitle write if the component unmounts while dirty (e.g.,
  // responsive desktop/mobile switch or transient export-submit unmount).
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      flushSubtitleDraftNow();
      void subtitleSaveRef.current?.flush();
    };
  }, []);

  // Unsaved-changes guard: staged B-roll edits OR local subtitle/style edits that differ from
  // the loaded baseline trigger beforeunload, and flush the latest subtitle draft on unload /
  // mobile pagehide so edits made within the debounce window are never lost.
  const hasUnsavedChanges = pendingBrollEditCount > 0 || hasUnsavedSubtitleEdits;
  // With `savePictures` the pictures count among `hasUnsavedSubtitleEdits` until the server has them.
  const leavingLosesChanges = savePictures
    ? hasUnsavedSubtitleEdits || (!savesTransition && brollTransitionDraft !== (pendingDraft?.brollTransition ?? null))
    : hasUnsavedChanges;
  useEffect(() => {
    if (!leavingLosesChanges && !clip?.detailed && !restorableSubtitleDraft) return;
    const warnAboutUnsavedChanges = (event: BeforeUnloadEvent) => {
      // Something the person is still asked about may be held by this page only.
      if (!leavingLosesChanges && !copies.holdsMore(copyScope())) return;
      flushSubtitleDraftNow();
      event.preventDefault();
      event.returnValue = "";
    };
    const persistOnPageHide = () => {
      flushSubtitleDraftNow();
    };
    window.addEventListener("beforeunload", warnAboutUnsavedChanges);
    if (leavingLosesChanges) window.addEventListener("pagehide", persistOnPageHide);
    return () => {
      window.removeEventListener("beforeunload", warnAboutUnsavedChanges);
      window.removeEventListener("pagehide", persistOnPageHide);
    };
  }, [leavingLosesChanges, clip?.detailed, restorableSubtitleDraft]);

  function commitWindowEdits(next: Map<number, WindowEdit>) {
    if (pendingApplyRef.current) return;
    windowUndoRef.current.push(new Map(windowEdits));
    if (windowUndoRef.current.length > 50) windowUndoRef.current.shift();
    windowRedoRef.current = [];
    setWindowEditsState(next);
    setWindowHistory({ undo: windowUndoRef.current.length, redo: 0 });
  }

  /** A movement belongs to the picture it was chosen for. */
  function withEdit(there: WindowEdit | undefined, edit: WindowEdit): WindowEdit {
    const next = { ...there, ...edit };
    if (edit.src && !edit.movement) delete next.movement;
    return next;
  }

  function setWindowEdit(index: number, edit: WindowEdit) {
    if (pendingApplyRef.current) return;
    const next = new Map(windowEdits);
    next.set(index, withEdit(next.get(index), edit));
    commitWindowEdits(next);
    if (edit.src) {
      const span = brollTimelineSpans.find((item) => item.index === index);
      const video = videoRef.current;
      if (span && video) {
        video.pause();
        video.currentTime = span.startMs / 1000 + 0.05;
      }
    }
    trackEvent("editor_broll_edit_staged", {
      status: "started",
      properties: { surface, ...summarizeBrollGrowthEdits(Array.from(next.values())) },
    });
  }
  function setWindowEdits(edits: { index: number; edit: WindowEdit }[]) {
    if (pendingApplyRef.current) return;
    const next = new Map(windowEdits);
    for (const { index, edit } of edits) {
      next.set(index, withEdit(next.get(index), edit));
    }
    commitWindowEdits(next);
    trackEvent("editor_broll_edit_staged", {
      status: "started",
      properties: { surface, ...summarizeBrollGrowthEdits(Array.from(next.values())) },
    });
  }

  /** Puts whole changes in the place of what waits there. `null`: nothing waits any more. False while
   *  pictures are being put in, or a newer draft was taken over that is not drawn yet: nothing changed. */
  function replaceWindowEdits(edits: { index: number; edit: WindowEdit | null }[]): boolean {
    if (pendingApplyRef.current) return false;
    const { pictures: held } = currentSubtitleStateRef.current;
    if (held && picturesDiff(windowsAlone(windowEdits), windowsAlone(held.windows))) return false;
    let next = new Map(windowEdits);
    for (const { index, edit } of edits) {
      if (edit && Object.values(edit).some((value) => value !== undefined)) next.set(index, edit);
      else next.delete(index);
    }
    if (baseWindows && (hasNewStructure(next) || hasNewStructure(windowEdits))) {
      next = numberHalves(baseWindows, next);
      if (!placesNow(baseWindows, next)) return false;
    }
    commitWindowEdits(next);
    trackEvent("editor_broll_edit_staged", {
      status: "started",
      properties: { surface, ...summarizeBrollGrowthEdits(Array.from(next.values())) },
    });
    return true;
  }

  /** Stage one shared boundary as two atomic window edits. Returning to the rendered boundary
   * removes only the timing fields while preserving any staged asset/visibility edit. */
  function moveBrollBoundary(leftIndex: number, targetMs: number): number | null {
    if (pendingApplyRef.current) return null;
    const currentLeft = brollTimelineSpans.find((span) => span.index === leftIndex);
    if (baseWindows && hasNewStructure(windowEdits)) {
      const moved = moveJointNow(baseWindows, windowEdits, leftIndex, targetMs);
      if (moved && moved.boundaryMs !== currentLeft?.endMs) commitWindowEdits(moved.edits);
      return moved?.boundaryMs ?? null;
    }
    const move = calculateBrollBoundaryMove(brollTimelineSpans, leftIndex, targetMs);
    if (!move) return null;
    if (
      currentLeft
      && Math.abs(move.boundaryMs - currentLeft.endMs) <= BROLL_TIMELINE_TOLERANCE_MS
    ) return move.boundaryMs;

    const next = new Map(windowEdits);
    for (const change of move.changes) {
      const base = baseBrollTimelineSpans.find((span) => span.index === change.index);
      if (!base) return null;
      const edit = { ...(next.get(change.index) ?? {}) };
      if ("startMs" in change) {
        if (Math.abs(change.startMs - base.startMs) <= BROLL_TIMELINE_TOLERANCE_MS) delete edit.startSec;
        else edit.startSec = change.startMs / 1_000;
      }
      if ("endMs" in change) {
        if (Math.abs(change.endMs - base.endMs) <= BROLL_TIMELINE_TOLERANCE_MS) delete edit.endSec;
        else edit.endSec = change.endMs / 1_000;
      }
      if (Object.values(edit).some((value) => value !== undefined)) next.set(change.index, edit);
      else next.delete(change.index);
    }
    commitWindowEdits(next);
    trackEvent("editor_broll_edit_staged", {
      status: "started",
      properties: { surface, ...summarizeBrollGrowthEdits(Array.from(next.values())) },
    });
    trackEvent("editor_broll_boundary_staged", {
      properties: {
        surface,
        leftWindowIndex: leftIndex,
        fromMs: Math.round(currentLeft?.endMs ?? move.boundaryMs),
        toMs: move.boundaryMs,
      },
    });
    return move.boundaryMs;
  }

  function clearWindowEdit(index: number) {
    if (pendingApplyRef.current) return;
    if (!windowEdits.has(index)) return;
    const current = windowEdits.get(index);
    if (baseWindows && hasNewStructure(windowEdits)) {
      commitWindowEdits(withoutEdit(baseWindows, windowEdits, index));
      return;
    }
    const next = new Map(windowEdits);
    next.delete(index);
    const position = baseBrollTimelineSpans.findIndex((span) => span.index === index);
    const clearCounterpart = (counterpartIndex: number | undefined, field: "startSec" | "endSec") => {
      if (counterpartIndex === undefined) return;
      const counterpart = next.get(counterpartIndex);
      if (!counterpart) return;
      const cleaned = { ...counterpart };
      delete cleaned[field];
      if (Object.values(cleaned).some((value) => value !== undefined)) next.set(counterpartIndex, cleaned);
      else next.delete(counterpartIndex);
    };
    if (position >= 0 && current?.startSec !== undefined) {
      clearCounterpart(baseBrollTimelineSpans[position - 1]?.index, "endSec");
    }
    if (position >= 0 && current?.endSec !== undefined) {
      clearCounterpart(baseBrollTimelineSpans[position + 1]?.index, "startSec");
    }
    commitWindowEdits(next);
  }
  /** The base window (rendered config) this editor stages edits against. */
  function baseBrollWindow(index: number): { transition?: unknown; fit?: unknown; movement?: unknown } | null {
    const raw = baseWindows?.[inBase(index)];
    return raw && typeof raw === "object" ? raw as { transition?: unknown; fit?: unknown; movement?: unknown } : null;
  }

  /** A new half is made of the window it was cut from. */
  function inBase(index: number): number {
    return windowEdits.get(index)?.splitFrom ?? index;
  }

  /** EP5 #11 / U3: a window's transition/fit after its staged edit — what the next apply renders. */
  function brollWindowStyle(index: number) {
    const staged = windowEdits.get(index);
    const base = baseBrollWindow(index);
    const own = staged?.transition === "default" ? undefined : staged?.transition ?? base?.transition;
    const fit = effectiveBrollFit(staged?.fit ?? base?.fit);
    // A new picture does not take over the movement of the one before it.
    const movement = staged?.movement ?? (staged?.src || staged?.original ? null : base?.movement);
    return {
      transition: effectiveBrollTransition(own, brollTransitionDefault),
      followsDefault: !isBrollTransition(own),
      fit,
      /** Null: nobody has chosen one. */
      movement: fit !== "contain" && isBrollMovement(movement) ? movement : null,
    };
  }

  /** Stage a window's transition, fit and/or movement. A value equal to the base drops that staged field. */
  function setBrollWindowStyle(index: number, style: { transition?: BrollTransitionEdit; fit?: BrollFit; movement?: BrollMovement }) {
    if (pendingApplyRef.current) return;
    const base = baseBrollWindow(index);
    const edit: WindowEdit = { ...(windowEdits.get(index) ?? {}) };
    if (style.transition !== undefined) {
      const baseOwn = isBrollTransition(base?.transition) ? base.transition : "default";
      if (style.transition === baseOwn) delete edit.transition;
      else edit.transition = style.transition;
    }
    if (style.fit !== undefined) {
      if (style.fit === effectiveBrollFit(base?.fit)) delete edit.fit;
      else edit.fit = style.fit;
      // The server refuses the two together.
      if (style.fit === "contain") delete edit.movement;
    }
    if (style.movement !== undefined) {
      if (!edit.src && !edit.original && style.movement === base?.movement) delete edit.movement;
      else edit.movement = style.movement;
    }
    const next = new Map(windowEdits);
    if (Object.values(edit).some((value) => value !== undefined)) next.set(index, edit);
    else next.delete(index);
    commitWindowEdits(next);
  }

  /** Stage the project-default transition; choosing the base's own value un-stages it. */
  function setBrollTransitionDefault(value: BrollTransition) {
    if (pendingApplyRef.current) return;
    setBrollTransitionDraft(value === baseBrollTransition ? null : value);
  }

  function undoWindowEdits() {
    if (pendingApplyRef.current) return;
    const previous = windowUndoRef.current.pop();
    if (!previous) return;
    windowRedoRef.current.push(new Map(windowEdits));
    setWindowEditsState(new Map(previous));
    setWindowHistory({
      undo: windowUndoRef.current.length,
      redo: windowRedoRef.current.length,
    });
  }
  function redoWindowEdits() {
    if (pendingApplyRef.current) return;
    const next = windowRedoRef.current.pop();
    if (!next) return;
    windowUndoRef.current.push(new Map(windowEdits));
    setWindowEditsState(new Map(next));
    setWindowHistory({
      undo: windowUndoRef.current.length,
      redo: windowRedoRef.current.length,
    });
  }

  function isBrollWindowEnabled(index: number): boolean {
    const staged = windowEdits.get(index);
    if (typeof staged?.enabled === "boolean") return staged.enabled;
    const bgVideos = (previewConfig as { bgVideos?: unknown } | null)?.bgVideos;
    if (!Array.isArray(bgVideos)) return true;
    const raw = bgVideos[inBase(index)];
    if (!raw || typeof raw !== "object") return true;
    const entry = raw as Record<string, unknown>;
    if (typeof entry.brollEnabled === "boolean") return entry.brollEnabled;
    if (preview?.avatarModel !== "upload-cutaway") return true;

    const ranges = cutawayPersonRanges
      ?? resolveCutawayPersonRanges(bgVideos as CutawayBrollSegment[], legacyCutawayBaseRanges);
    const start = Number(entry.start);
    const end = Number(entry.end);
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return true;
    const midpoint = start + (end - start) / 2;
    return !ranges.some((range) => midpoint >= range.start && midpoint < range.end);
  }

  /** A VideoJob is durable; this browser journal retains its submit key and staged edits. */
  async function applyWindowEdits(): Promise<BrollExportSource | null> {
    if (windowApplyInFlightRef.current || !accountId || !projectId) return null;
    const storage = brollStorage();
    let saved = readPendingBrollApply(storage, accountId, projectId);
    // Nobody can answer that toast on a clip page: what cannot be read is no sent change.
    if (clip && saved.kind !== "found" && clearPendingBrollApply(storage, { accountId, projectId })) saved = { kind: "empty" };
    if (saved.kind === "corrupt" || saved.kind === "unavailable") {
      applyRefusalRef.current = refusal("failed");
      toast.error("กู้สถานะ B-roll ไม่ได้ กรุณาเปิดหน้านี้อีกครั้งก่อนสั่งงานใหม่");
      return null;
    }
    /** Let go here before, and in the journal for want of another place: it is no order of this press. */
    const left = leftOrder();
    if (left) saved = { kind: "empty" };
    let operation: PendingBrollApply;
    /** Clip pages: nothing will come of the sent change. It is let go, so that a press can start afresh. */
    const letGo = (why: ClipRefusal, onAnotherVideo = false) => {
      // What a job has taken over is in a video of the clip, though not in the newest.
      const release = () => (onAnotherVideo && operation.jobId ? clearPendingBrollApply(storage, operation) : letOrderGo(operation));
      if (!clip?.detailed) release();
      pendingApplyRef.current = null;
      setApplyingWindows(null);
      if (onAnotherVideo && !isDetailedOrder(operation)) {
        // Its pictures were chosen for a video that is not the clip any more.
        const { pictures: held = NO_PICTURES } = currentSubtitleStateRef.current;
        const { pictures: known = NO_PICTURES } = subtitleBaselineRef.current;
        if (savePictures) {
          const [here, there] = [held, known].map(({ windows, transition }) => inThisRender(windows, transition));
          holdPictures({ ...there!, overlays: held.overlays }, known);
          // The server never had them.
          const lost = operation.jobId ? null : keptDiff(keptClip, there!, here!);
          if (lost) offerCopy(withLost(clip?.detailed ? null : restorableSubtitleDraftRef.current, lost));
        } else setWindowEditsState(webPendingWindowEdits(pendingDraft));
        if (!savesTransition) setBrollTransitionDraft(pendingDraft?.brollTransition ?? null);
      }
      if (clip?.detailed) release();
      applyRefusalRef.current = why;
      return null;
    };
    if (saved.kind === "found") {
      operation = saved.operation;
      if (operation.jobId && job.jobId !== operation.sourceJobId && job.jobId !== operation.jobId) {
        if (clip) return letGo(refusal("stale_revision"), true);
        setApplyingWindows({ phase: "disconnected", progress: 0, queuePosition: null });
        return null;
      }
      if (!isDetailedOrder(operation)) {
        // With `savePictures` they are held already, merged with what the server has.
        if (!savePictures) setWindowEditsState(new Map(operation.draftEdits as [number, WindowEdit][]));
        if (!savesTransition) setBrollTransitionDraft(operation.brollTransition ?? null);
      }
    } else {
      if (pendingBrollEditCount === 0) return null;
      const sourceJobId = job.jobId;
      applyRefusalRef.current = refusal("failed");
      if (!sourceJobId) { toast.error("ไม่พบวิดีโอต้นฉบับ"); return null; }
      const edits = Array.from(windowEdits.entries()).map(([index, e]) => ({
        index,
        ...(typeof e.startSec === "number" ? { start: e.startSec } : {}),
        ...(typeof e.endSec === "number" ? { end: e.endSec } : {}),
        ...(e.src ? { src: e.src } : {}),
        ...(e.keyword ? { keyword: e.keyword } : {}),
        ...(typeof e.clipDuration === "number" ? { clipDuration: e.clipDuration } : {}),
        ...(typeof e.stillImage === "boolean" ? { stillImage: e.stillImage } : {}),
        ...(typeof e.enabled === "boolean" ? { enabled: e.enabled } : {}),
        ...(e.kind ? { replacementKind: e.kind } : {}),
        ...(e.imageJobId ? { imageJobId: e.imageJobId } : {}),
        ...(e.transition ? { transition: e.transition } : {}),
        ...(e.fit ? { fit: e.fit } : {}),
        ...(e.motionTemplate ? { motionTemplate: e.motionTemplate } : {}),
        ...structureAndMovement(e),
      }));
      operation = {
        version: 1, accountId, projectId, sourceJobId,
        idempotencyKey: `editor-v2-broll-rerender-${globalThis.crypto.randomUUID()}`,
        jobId: null,
        draftEdits: Array.from(windowEdits.entries()),
        windowEdits: edits,
        ...(brollTransitionDraft ? { brollTransition: brollTransitionDraft } : {}),
        expectedPendingRevision: "unsent",
        ...(thenMakeFileRef.current ? { thenMakeFile: true as const } : {}),
        ...(picturesAreFree ? { mustBeFree: true as const } : {}),
      };
      // The detailed editor has the pictures of the one that was left on screen, so they are in this one.
      if ((left && (clip?.detailed ? copies.holdsMore(copyScope()) : !keepForDetailedEditor(left))) || !writePendingBrollApply(storage, operation)) {
        toast.error("บันทึกสถานะ B-roll ไม่ได้ กรุณาลองอีกครั้ง");
        return null;
      }
      applyRefusalRef.current = null;
    }
    pendingApplyRef.current = operation;
    windowApplyInFlightRef.current = operation;
    setApplyingWindows({ phase: operation.jobId ? "disconnected" : "submitting", progress: 0, queuePosition: null });
    setSelectedWindow(null);
    const growthSummary = summarizeBrollGrowthEdits(operation.windowEdits);
    const owner = { accountId, projectId };
    const saveHold = {};
    const updateOperation = (next: PendingBrollApply): boolean => {
      operation = next;
      pendingApplyRef.current = next;
      windowApplyInFlightRef.current = next;
      return writePendingBrollApply(storage, next);
    };
    const ownsContext = () => !windowPollStop.current
      && currentApplyOwnerRef.current.accountId === owner.accountId
      && currentApplyOwnerRef.current.projectId === owner.projectId
      && pendingApplyRef.current === operation;
    const owns = () => ownsContext()
      && (currentApplyOwnerRef.current.jobId === operation.sourceJobId
        || currentApplyOwnerRef.current.jobId === operation.jobId);
    try {
      // Flush any debounced subtitle edits under sourceJobId before B-roll submission starts
      // so a reload during B-roll render can recover them cleanly.
      flushSubtitleDraftNow(operation.sourceJobId);
      // A submit that may have reached the server is asked again word for word.
      const submitted = operation.expectedPendingRevision !== undefined && operation.expectedPendingRevision !== "unsent";
      // From another page whose body omits `mustBeFree`: here the POST carries `mustBeFree: true`
      // (a different request fingerprint), so ask first whether the other submit already arrived.
      if (clip?.detailed && operation.expectedPendingRevision === "unsent") updateOperation({ ...operation, mustBeFree: true });
      const asksFirst = Boolean(clip?.detailed) && !operation.mustBeFree;
      if (!operation.jobId && !submitted) {
        // Only a draft goes along to the new video. Words that stand in the last file alone (clip pages) become one.
        const saved = await saveSubtitlesFirst(wordsStandInFileOnly());
        if (!ownsContext()) return null;
        if (!saved && clip) return letGo(refusal("stale_revision"));
        if (!saved) {
          // A newer version of the subtitles is loading. The staged B-roll edits stay.
          if (!letOrderGo(operation)) {
            throw new Error("กำลังเชื่อมต่อเพื่อตรวจสถานะ B-roll");
          }
          setApplyingWindows(null);
          return null;
        }
      }
      // A save during the render would move the draft from under it. The browser keeps what is
      // typed meanwhile; it is saved on the new video afterwards.
      subtitleSave?.pause(saveHold);
      if (!operation.jobId) {
        // Once the project has advanced, replaying a POST could create stale work if the
        // original request never reached the server. Look up only the saved key instead.
        const sourceStillCurrent = currentApplyOwnerRef.current.jobId === operation.sourceJobId;
        let sentRevision: number | undefined;
        const submit = () => {
          // A journal from before the field cannot say what it sent: the revision known now.
          const { expectedPendingRevision: stored = pendingRevisionRef.current } = operation;
          sentRevision = typeof stored === "number" ? stored : undefined;
          return fetch("/api/videos/jobs", {
            method: "POST", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ idempotencyKey: operation.idempotencyKey,
              mode: "broll-rerender", sourceJobId: operation.sourceJobId,
              windowEdits: operation.windowEdits,
              ...(sentRevision !== undefined ? { expectedPendingRevision: sentRevision } : {}),
              ...(operation.brollTransition ? { brollTransition: operation.brollTransition } : {}),
              ...(operation.mustBeFree ? { mustBeFree: true } : {}) }),
          });
        };
        const lookUp = () => fetch(`/api/videos/jobs?idempotencyKey=${encodeURIComponent(operation.idempotencyKey)}&sourceJobId=${encodeURIComponent(operation.sourceJobId)}`);
        const waiting = currentSubtitleStateRef.current.pictures;
        const changed = isDetailedOrder(operation) ? onlyInOrder(operation)
          : waiting ? picturesDiff(sentIn(operation), inThisRender(waiting.windows, waiting.transition)) : null;
        // A change that was found again, and somebody has written since. Both are on screen (or offered) by now: the
        // person looks at it first. The server itself writes that a window with such a picture is on.
        if (changed && operation.expectedPendingRevision === "unsent" && (changed.transition !== undefined
          || changed.windows.some(([, parts]) => Object.entries(parts).some(([name, part]) => name !== "enabled" || !part?.enabled)))) {
          if (!isDetailedOrder(operation)) toast.error(EDITOR_STALE_REVISION_MESSAGE, SUBTITLE_NOTICE);
          return letGo(refusal("stale_revision"));
        }
        if (operation.expectedPendingRevision === "unsent" && !(sourceStillCurrent
          && updateOperation({ ...operation, expectedPendingRevision: pendingRevisionRef.current ?? null }))) {
          // Nothing was sent, and there is no journal to ask for the result with, or no longer
          // the video these edits were made on.
          letOrderGo(operation);
          pendingApplyRef.current = null;
          setApplyingWindows(null);
          applyRefusalRef.current = refusal("failed");
          toast.error("บันทึกสถานะ B-roll ไม่ได้ กรุณาลองอีกครั้ง");
          return null;
        }
        let res = sourceStillCurrent && !asksFirst ? await submit() : await lookUp();
        if (asksFirst && sourceStillCurrent && res.status === 404 && updateOperation({ ...operation, mustBeFree: true })) res = await submit();
        let d = await res.json().catch(() => null);
        if (!ownsContext()) return null;
        if (sourceStillCurrent && res.status === 409 && d?.error === "stale_revision") {
          // Our own save may have been answered too late to be in this request: once more with it.
          subtitleSave?.resume(saveHold);
          const own = await ownRevisionNow(operation.sourceJobId, sentRevision, () => subtitleBaselineRef.current);
          if (own === "none") await saveSubtitlesFirst(true);
          if (!ownsContext()) return null;
          subtitleSave?.pause(saveHold);
          if (own !== null && updateOperation({
            ...operation, expectedPendingRevision: own === "none" ? pendingRevisionRef.current ?? null : own,
          })) {
            res = await submit();
            d = await res.json().catch(() => null);
            if (!ownsContext()) return null;
          }
        }
        if (!sourceStillCurrent) {
          // It never arrived, and the clip has moved on.
          if (clip && res.status === 404) return letGo(refusal("stale_revision"), true);
          if (!res.ok || typeof d?.jobId !== "string" || d.projectId !== projectId) {
            throw new Error("กำลังเชื่อมต่อเพื่อตรวจสถานะ B-roll");
          }
        } else {
          // These validation/ownership refusals are definitive: no job was accepted.
          // Keep the draft, release this attempt, and let the creator correct/retry it.
          const staleRevision = res.status === 409 && d?.error === "stale_revision";
          if (clip && !staleRevision && res.status >= 400 && res.status < 500) {
            return letGo(comesLater(d?.error) ? refusal("pictures_later", d) : refusalOf(res.status, d));
          }
          // Picture re-renders never charge: over-budget or ineligible clips are refused here.
          const notFree = res.status === 409 && (comesLater(d?.error) || d?.error === RERENDER_NOT_FREE_CODE);
          if ([400, 403, 404, 422].includes(res.status) || staleRevision || notFree) {
            if (!letOrderGo(operation)) {
              throw new Error("กำลังเชื่อมต่อเพื่อตรวจสถานะ B-roll");
            }
            setApplyingWindows(null);
            applyRefusalRef.current = refusal("stale_revision");
            if (staleRevision) {
              saveConflictRef.current = "open";
              void loadNewerSubtitles();
            }
            trackEvent("editor_broll_edit_applied", {
              status: "error", properties: { surface, ...growthSummary },
            });
            toast.error(customerApiErrorMessage(d,
              "อัปเดต B-roll ไม่สำเร็จ — โปรเจกต์เดิมยังอยู่ กรุณาลองใหม่"));
            return null;
          }
          if (!res.ok || typeof d?.jobId !== "string"
            || (d.idempotencyKey && d.idempotencyKey !== operation.idempotencyKey)) {
            applyRefusalRef.current = refusal("failed", d);
            throw new Error(customerApiErrorMessage(d, "กำลังเชื่อมต่อเพื่อตรวจสถานะ B-roll"));
          }
        }
        clip?.knowJob(d.jobId);
        // The original key remains durable if this update fails; refresh can replay
        // against the source or look up the accepted job after the project advances.
        updateOperation({ ...operation, jobId: d.jobId });
        if (!owns()) throw new Error("กำลังเชื่อมต่อเพื่อตรวจสถานะ B-roll");
      }
      const newJobId = operation.jobId;
      if (!newJobId) return null;
      let missed = 0;
      while (owns()) {
        await new Promise((r) => setTimeout(r, missed > 2 ? 10_000 : 2000));
        if (!owns()) return null;
        const response = await fetch(`/api/videos/jobs/${encodeURIComponent(newJobId)}`).catch((error: unknown) => {
          if (clip) return null;
          throw error;
        });
        if (clip && (!response || response.status >= 500 || response.status === 429)) {
          // The job goes on without us. The press that waits for it does too.
          missed += 1;
          setApplyingWindows((current) => ({ progress: 0, queuePosition: null, ...current, phase: "disconnected" }));
          continue;
        }
        missed = 0;
        if (clip && response?.status === 404) return letGo(refusal("pictures_failed"));
        if (!response?.ok) throw new Error("กำลังเชื่อมต่อเพื่อตรวจสถานะ B-roll");
        const p = await response.json() as {
          id?: string; idempotencyKey?: string; status?: string; progress?: number; queuePosition?: number | null;
          errorMessage?: string; errorCode?: string | null; projectId?: string | null; contentPreflightId?: string | null;
          mediaState?: ProjectMediaState | null;
          output?: { videoUrl?: string; preview?: { config?: Record<string, unknown>;
            compositeBaseUrl?: string | null; cutawayPersonRanges?: { start: number; end: number }[] } };
        };
        if (!owns()) return null;
        if (p.id !== newJobId || p.projectId !== projectId
          || p.idempotencyKey !== operation.idempotencyKey) {
          throw new Error("กำลังเชื่อมต่อเพื่อตรวจสถานะ B-roll");
        }
        if (p.status === "queued") {
          setApplyingWindows({ phase: "queued", progress: 0,
            queuePosition: typeof p.queuePosition === "number" ? p.queuePosition : null });
          continue;
        }
        if (p.status === "processing") {
          setApplyingWindows({ phase: "processing",
            progress: typeof p.progress === "number" ? Math.max(0, Math.min(100, Math.round(p.progress))) : 0,
            queuePosition: null });
          continue;
        }
        if (p.status === "done") {
          const newVideoUrl = p.output?.videoUrl;
          if (!newVideoUrl) throw new Error("กำลังเชื่อมต่อเพื่อตรวจสถานะ B-roll");
          if (!clearPendingBrollApply(storage, operation)) {
            throw new Error("กำลังเชื่อมต่อเพื่อตรวจสถานะ B-roll");
          }
          const nextCompositeBaseUrl = p.output?.preview && "compositeBaseUrl" in p.output.preview
            ? p.output.preview.compositeBaseUrl ?? null
            : compositeBaseUrl;
          setBaseUrl(newVideoUrl);
          if (p.output?.preview?.config) {
            setConfigOverride(p.output.preview.config);
            setConfigJobId(newJobId);
          }
          if (p.output?.preview && "compositeBaseUrl" in p.output.preview) {
            setCompositeBaseUrlOverride(nextCompositeBaseUrl);
          }
          if (p.output?.preview && "cutawayPersonRanges" in p.output.preview) {
            setCutawayPersonRangesOverride(p.output.preview.cutawayPersonRanges ?? []);
          }
          const v = videoRef.current;
          if (v) { v.load(); v.currentTime = 0; }
          if (savePictures) {
            // What went in waits no more. The rest does.
            const sent = sentIn(operation);
            const rest = ({ windows, transition, overlays }: DraftPictures = NO_PICTURES): DraftPictures => ({
              ...applyPicturesPatch(NO_PICTURES, picturesDiff(sent, inThisRender(windows, transition)) ?? { windows: [], overlays: {} }), overlays,
            });
            holdPictures(rest(currentSubtitleStateRef.current.pictures), rest(subtitleBaselineRef.current.pictures));
          } else setWindowEditsState(new Map());
          if (!savesTransition) setBrollTransitionDraft(null);
          windowUndoRef.current = [];
          windowRedoRef.current = [];
          setWindowHistory({ undo: 0, redo: 0 });
          // Adopt the NEW job: repoint jobId + localStorage resume key so a refresh resumes
          // this result and the NEXT apply chains onto it (sourceJobId = job.jobId). Caption/
          // style state is untouched — only the source job identity moves forward.
          // A page that never loaded the draft shows older subtitles than the new video carries
          // (saved on another device): let the resync effect bring them in.
          const knewDraft = pendingRevisionRef.current !== undefined;
          if (knewDraft) brollRebasePendingRef.current = true;
          for (const from of new Set([activeDraftJobIdRef.current, operation.sourceJobId])) takeCopiesAlong(from, newJobId);
          findDetailedCopy();
          if (hasSavedSnapshot) setWorkedOnProjectId(projectId ?? null);
          onAdoptJob({
            id: newJobId,
            projectId: p.projectId ?? job.projectId ?? null,
            contentPreflightId: p.contentPreflightId ?? job.contentPreflightId ?? null,
            mediaState: p.mediaState,
          });
          let changedSince = false;
          if (onReloadPendingEdit) {
            try {
              const latest = await onReloadPendingEdit();
              // The new video itself is one revision. After any other somebody else has written: that is a version to
              // load, in the effect that takes it over as soon as this has ended.
              const { expectedPendingRevision: sentOn } = operation;
              changedSince = savePictures && latest !== null && !(typeof sentOn === "number" && latest.revision === sentOn + 1);
              if (knewDraft && !changedSince) {
                pendingRevisionRef.current = latest?.revision;
                // Applying media must not replace the user's local caption/style edits.
                if (latest) {
                  appliedPendingRevisionRef.current = latest.revision;
                  appliedPendingMediaRef.current = webPendingWindowEdits(latest.draft);
                }
              }
              if (hasUnsavedSubtitleEditsRef.current || (!latest && wordsStandInFileOnly())) queueSubtitleSave();
            } finally {
              brollRebasePendingRef.current = false;
            }
          } else {
            brollRebasePendingRef.current = false;
          }
          toast.success("อัปเดตวิดีโอแล้ว");
          pendingApplyRef.current = null;
          leftOrderRef.current = null;
          setApplyingWindows(null);
          const applied: BrollExportSource = {
            jobId: newJobId,
            videoUrl: newVideoUrl,
            compositeBaseUrl: nextCompositeBaseUrl,
          };
          brollAppliedSummariesRef.current.set(newJobId, growthSummary);
          trackEvent("editor_broll_edit_applied", {
            status: "done",
            properties: { surface, ...growthSummary },
          });
          if (changedSince) {
            // The pictures are in, but no file is made of a version the person has not seen.
            toast.error(EDITOR_STALE_REVISION_MESSAGE, SUBTITLE_NOTICE);
            applyRefusalRef.current = refusal("stale_revision");
            return null;
          }
          return applied;
        }
        if (p.status === "failed" || p.status === "canceled") {
          if (!letOrderGo(operation)) {
            throw new Error("กำลังเชื่อมต่อเพื่อตรวจสถานะ B-roll");
          }
          setApplyingWindows(null);
          // Somebody else wrote before the pictures were in: the worker leaves a clip alone that is no longer the newest.
          const newerWaits = Boolean(clip) && p.errorCode === "stale_revision";
          applyRefusalRef.current = newerWaits ? refusal("stale_revision")
            : p.status === "failed" ? refusal(comesLater(p.errorCode) ? "pictures_later" : "pictures_failed", p.errorMessage)
              : refusal("pictures_stopped");
          trackEvent("editor_broll_edit_applied", {
            status: "error", properties: { surface, ...growthSummary },
          });
          if (newerWaits) toast.error(EDITOR_STALE_REVISION_MESSAGE, SUBTITLE_NOTICE);
          else toast.error(customerApiErrorMessage(
            { message: p.errorMessage },
            "อัปเดต B-roll ไม่สำเร็จ — โปรเจกต์เดิมยังอยู่ กรุณาลองใหม่",
          ));
          return null;
        }
        throw new Error("กำลังเชื่อมต่อเพื่อตรวจสถานะ B-roll");
      }
      if (ownsContext()) setApplyingWindows({ phase: "disconnected", progress: 0, queuePosition: null });
      return null;
    } catch (e) {
      applyRefusalRef.current ??= refusal("offline");
      if (ownsContext()) {
        setApplyingWindows({ phase: "disconnected", progress: 0, queuePosition: null });
        toast.error("กำลังเชื่อมต่อเพื่อตรวจสถานะ B-roll");
      }
      return null;
    } finally {
      if (windowApplyInFlightRef.current === operation) windowApplyInFlightRef.current = null;
      subtitleSave?.resume(saveHold);
    }
  }

  /** Clip pages: the server knows the words on screen only from the last file. A new video would not have them. */
  function wordsStandInFileOnly(): boolean {
    return Boolean(clip) && pendingRevisionRef.current === undefined && Boolean(editSnapshot || ownExportRef.current);
  }

  /** Clip pages: "then make the file" stands beside the sent change in this browser, so that it is still
   *  known after a reload. */
  function setThenMakeFile(on: boolean) {
    thenMakeFileRef.current = on;
    setThenMakeFileState(on);
    const operation = pendingApplyRef.current;
    if (!operation) return;
    if (on) operation.thenMakeFile = true;
    else delete operation.thenMakeFile;
    const stored = readPendingBrollApply(brollStorage(), operation.accountId, operation.projectId);
    if (stored.kind === "found" && stored.operation.idempotencyKey === operation.idempotencyKey) {
      writePendingBrollApply(brollStorage(), operation);
    }
  }

  /** Clip pages: puts the waiting pictures in, or goes on with a change that was sent before. One run for
   *  everybody who asks. Null: they are in. */
  function putPicturesIn(): Promise<ClipRefusal | null> {
    applyRunRef.current ??= (async () => {
      applyRefusalRef.current = null;
      const applied = await applyWindowEdits();
      if (pendingApplyRef.current) {
        // Not known yet what came of it: asked again by the effect below.
        setApplyingWindows({ phase: "disconnected", progress: 0, queuePosition: null });
      } else {
        const thenMakeFile = thenMakeFileRef.current;
        setThenMakeFile(false);
        if (applied && thenMakeFile) clip?.onPicturesIn();
      }
      // Without a word it ended because the clip has another video by now.
      return applied ? null : applyRefusalRef.current ?? refusal("stale_revision");
    })().finally(() => { applyRunRef.current = null; });
    return applyRunRef.current;
  }
  const putPicturesInRef = useRef(putPicturesIn);
  useEffect(() => { putPicturesInRef.current = putPicturesIn; });
  const picturesUnknown = clip !== undefined && applyingWindows?.phase === "disconnected";
  useEffect(() => {
    if (!picturesUnknown) return;
    let tries = 0;
    let timer = 0;
    const next = () => {
      timer = window.setTimeout(() => {
        tries += 1;
        if (pendingApplyRef.current && !applyRunRef.current) void putPicturesInRef.current();
        next();
      }, Math.min(5_000 * 2 ** tries, 30_000));
    };
    next();
    return () => window.clearTimeout(timer);
  }, [picturesUnknown]);

  useEffect(() => {
    const previous = previousApplyOwnerRef.current;
    if (previous.accountId && (previous.accountId !== accountId || previous.projectId !== projectId)) {
      pendingApplyRef.current = null;
      windowApplyInFlightRef.current = null;
      setApplyingWindows(null);
      ownToolsRef.current.clear();
      setWindowEditsState(new Map());
      // eslint-disable-next-line react-hooks/set-state-in-effect -- another account or project: nothing of the last one may stay
      if (savePictures) holdPictures(NO_PICTURES, NO_PICTURES);
      setBrollTransitionDraft(null);
      windowUndoRef.current = [];
      windowRedoRef.current = [];
      setWindowHistory({ undo: 0, redo: 0 });
    }
    previousApplyOwnerRef.current = { accountId, projectId };
    if (!accountId || !projectId || !job.jobId) return;
    const saved = readPendingBrollApply(brollStorage(), accountId, projectId);
    if (saved.kind !== "found") return;
    const current = pendingApplyRef.current;
    const operation = current?.accountId === accountId && current.projectId === projectId
      && current.idempotencyKey === saved.operation.idempotencyKey
      ? current : saved.operation;
    pendingApplyRef.current = operation;
    leftOrderRef.current = null;
    const own = !isDetailedOrder(operation);
    if (own && !savesTransition) setBrollTransitionDraft(operation.brollTransition ?? null);
    if (own && !savePictures) setWindowEditsState(new Map(operation.draftEdits as [number, WindowEdit][]));
    else if (own && job.jobId !== operation.jobId) {
      // Until the draft is looked at (the effect that takes it over) they are changes from here, like any other.
      const { pictures: known = NO_PICTURES } = subtitleBaselineRef.current;
      const { overlays } = currentSubtitleStateRef.current.pictures ?? NO_PICTURES;
      holdPictures({ ...sentIn(operation), overlays }, { ...NO_PICTURES, overlays: known.overlays });
    }
    if (clip) {
      setThenMakeFile(operation.thenMakeFile === true);
      // With `savePictures` not before that effect: an agent's newer picture must not be written over.
      if (savePictures) queueMicrotask(() => { void putPicturesInRef.current(); });
      else void putPicturesIn();
      return;
    }
    if (job.jobId === operation.sourceJobId || job.jobId === operation.jobId || !operation.jobId) {
      if (savePictures) queueMicrotask(() => { void applyWindowEdits(); });
      else void applyWindowEdits();
    } else {
      setApplyingWindows({ phase: "disconnected", progress: 0, queuePosition: null });
    }
    // Recovery is scoped to the mounted account/project; normal job adoption may change jobId.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [accountId, projectId, opening]);

  useEffect(() => {
    const resume = () => {
      if (pendingApplyRef.current && !windowApplyInFlightRef.current) void (clip ? putPicturesIn() : applyWindowEdits());
    };
    window.addEventListener("online", resume);
    return () => window.removeEventListener("online", resume);
  });
  // ปรับได้เมื่องานนี้มีอวตาร + worker เก็บข้อมูล re-composite ไว้ (งานเก่าก่อนฟีเจอร์นี้ = ซ่อน)
  // bookend-both ต้องมี tailAvatarUrl ด้วย ไม่งั้น composite split ขาดท่อน
  const canAdjustAvatar = !!(
    preview?.avatarModel && preview.avatarModel !== "none" &&
    preview.avatarVideoUrl && compositeBaseUrl && preview.avatarMode &&
    (preview.avatarMode !== "bookend-both" || preview.tailAvatarUrl)
  );
  const isUploadedPresenter = preview?.avatarModel === "upload-cutaway";
  const hasAvatar = Boolean(preview?.avatarModel && preview.avatarModel !== "none");
  const canToggleAvatar = canToggleAvatarLayer({
    hasAvatar,
    avatarBaseVideoUrl: compositeBaseUrl,
  });
  const persistedLayerVisibility = normalizeEditorLayerVisibility(layerVisibility);
  const effectiveLayerVisibility: EditorLayerVisibility = {
    ...persistedLayerVisibility,
    avatar: canToggleAvatar ? persistedLayerVisibility.avatar : true,
  };
  const stagedPresenter = useMemo(() => {
    if (!hasAvatar || !effectiveLayerVisibility.avatar || !preview) return;
    if (!isUploadedPresenter) return { baked: preview };
    if (preview.avatarVideoUrl) return { src: preview.avatarVideoUrl, ranges: cutawayPersonRanges ?? legacyCutawayBaseRanges };
  }, [hasAvatar, effectiveLayerVisibility.avatar, preview, isUploadedPresenter, cutawayPersonRanges, legacyCutawayBaseRanges]);
  const logoConfig = normalizeLogoOverlayConfig(logoOverlay);
  const editorLayerVisibility: Record<EditableEditorLayer, boolean> = {
    avatar: effectiveLayerVisibility.avatar,
    subtitles: effectiveLayerVisibility.subtitles,
    logo: Boolean(logoConfig?.enabled),
  };
  const layerAvailability: Record<EditableEditorLayer, boolean> = {
    avatar: canToggleAvatar,
    subtitles: captions.length > 0,
    logo: Boolean(logoConfig),
  };
  const previewVideoUrl = resolveEditorPreviewVideoUrl({
    renderedVideoUrl: baseUrl,
    avatarBaseVideoUrl: compositeBaseUrl,
    avatarVisible: effectiveLayerVisibility.avatar,
  });

  function applyDirectVideoAudio(next: PreviewAudioState) {
    if (bgmPreviewActive) return;
    const video = videoRef.current;
    if (!video) return;
    if (video.muted !== next.muted) video.muted = next.muted;
    if (Math.abs(video.volume - next.volume) > 1e-4) {
      try {
        video.volume = next.volume;
      } catch {
        // read-only volume (e.g. iOS Safari)
      }
    }
  }

  function syncPreviewVideoAudio() {
    applyDirectVideoAudio(previewAudio);
  }

  function togglePreviewMute() {
    const next = togglePreviewAudioMute(previewAudio);
    setPreviewAudio(next);
    applyDirectVideoAudio(next);
  }

  function setPreviewVolume(volume: number) {
    const next = setPreviewAudioVolume(previewAudio, volume);
    setPreviewAudio(next);
    applyDirectVideoAudio(next);
  }

  function onPreviewVideoVolumeChange(video: HTMLVideoElement) {
    if (bgmPreviewActive) return;
    const observed = { muted: video.muted, volume: video.volume };
    setPreviewAudio((prev) => {
      const next = applyObservedPreviewAudio(prev, observed);
      if (
        next.muted === prev.muted
        && Math.abs(next.volume - prev.volume) <= 1e-4
        && Math.abs(next.lastAudibleVolume - prev.lastAudibleVolume) <= 1e-4
      ) {
        return prev;
      }
      return next;
    });
  }

  useEffect(() => {
    if (bgmPreviewActive) return;
    const video = videoRef.current;
    if (!video) return;
    if (video.muted !== previewAudio.muted) video.muted = previewAudio.muted;
    if (Math.abs(video.volume - previewAudio.volume) > 1e-4) {
      try {
        video.volume = previewAudio.volume;
      } catch {
        // read-only volume (e.g. iOS Safari)
      }
    }
  }, [bgmPreviewActive, exp.phase, previewAudio.muted, previewAudio.volume, previewVideoUrl]);

  /** The presenter goes or comes: that is another film, and it goes on where this one was. */
  function rememberPlaceInFilm() {
    const video = videoRef.current;
    pendingVideoSourceSwapRef.current = video
      ? { time: video.currentTime, resume: !video.paused && !video.ended }
      : null;
  }

  function setLayerEnabled(layer: EditableEditorLayer, enabled: boolean) {
    if (!layerAvailability[layer]) return;
    if (layer === "avatar") {
      rememberPlaceInFilm();
      onLayerVisibilityChange((current) => ({
        ...normalizeEditorLayerVisibility(current),
        avatar: enabled,
      }));
    } else if (layer === "subtitles") {
      onLayerVisibilityChange((current) => ({
        ...normalizeEditorLayerVisibility(current),
        subtitles: enabled,
      }));
    } else {
      logo.setEnabled(enabled);
    }
    trackEvent("editor_layer_visibility_changed", {
      status: "done",
      properties: { layer, enabled, surface },
    });
  }

  useEffect(() => {
    const pending = pendingVideoSourceSwapRef.current;
    const video = videoRef.current;
    if (!pending || !video) return;
    const restorePlayback = () => {
      const duration = Number.isFinite(video.duration) ? video.duration : pending.time;
      video.currentTime = Math.min(pending.time, Math.max(0, duration));
      setTimeMs(video.currentTime * 1000);
      pendingVideoSourceSwapRef.current = null;
      if (pending.resume) void video.play().catch(() => undefined);
    };
    video.addEventListener("loadedmetadata", restorePlayback, { once: true });
    video.load();
    return () => video.removeEventListener("loadedmetadata", restorePlayback);
  }, [previewVideoUrl]);

  // การ์ดที่ "กำลังพูด" ตาม preview (แยกจาก selected = การ์ดที่เลือกแก้)
  const activeIdx = useMemo(() => findActiveCaptionIdx(captions, timeMs), [captions, timeMs]);
  const [follow, setFollow] = useState(true);
  const cardRefs = useRef<(HTMLDivElement | null)[]>([]);
  const lastAutoScrollAt = useRef(0);

  // auto-scroll ตามการ์ด active — หยุดชั่วคราวถ้ากำลังพิมพ์แก้ซับ (กันเลื่อนหนี)
  useEffect(() => {
    if (!follow || !playing || editingIdx !== null || activeIdx < 0) return;
    const el = cardRefs.current[activeIdx];
    if (!el) return;
    lastAutoScrollAt.current = Date.now();
    el.scrollIntoView({ block: "nearest", behavior: "auto" });
  }, [activeIdx, follow, playing, editingIdx]);

  function onListScroll() {
    // programmatic scroll ใช้ behavior:"auto" (จบใน frame เดียว) — event ของมันตกใน window นี้เสมอ ที่เหลือ = ผู้ใช้เลื่อนเอง
    if (Date.now() - lastAutoScrollAt.current < 700) return;
    if (playing && follow) setFollow(false);
  }

  function resumeFollow() {
    setFollow(true);
    const el = activeIdx >= 0 ? cardRefs.current[activeIdx] : null;
    if (el) { lastAutoScrollAt.current = Date.now(); el.scrollIntoView({ block: "nearest", behavior: "auto" }); }
  }

  function editCaptionFromTimeline(index: number) {
    if (index < 0 || index >= captions.length) return;
    const video = videoRef.current;
    if (video) video.pause();
    setPlaying(false);
    setSelected(index);
    setFollow(true);
    setEditingIdx(index);

    // Wait for React to mount the selected card's textarea, then keep the list
    // and keyboard focus in sync with the Timeline selection.
    requestAnimationFrame(() => {
      const card = cardRefs.current[index];
      if (!card) return;
      lastAutoScrollAt.current = Date.now();
      card.scrollIntoView({ block: "nearest", behavior: "auto" });
      card.querySelector<HTMLTextAreaElement>("textarea")?.focus({ preventScroll: true });
    });
  }

  // Caption history เก็บทั้งโครงสร้างซับ + override ตาม index เพื่อให้ Undo/Redo หลัง
  // เพิ่ม/ลบ/รวม/แยก ไม่ย้ายสีของการ์ดไปผิดใบ
  const historyRef = useRef<CaptionHistoryState<CaptionEditSnapshot>>({ past: [], future: [] });
  const historyIdRef = useRef(0);
  const committedRef = useRef<V2Caption[]>(cloneCaptions(captions));
  const [historyLen, setHistoryLen] = useState(0);
  const [redoLen, setRedoLen] = useState(0);
  const [dualTikTokExport, setDualTikTokExport] = useState<boolean>(() =>
    Boolean((preview?.config as { dualTikTokExport?: unknown } | undefined)?.dualTikTokExport),
  );
  // Clip pages: the clip was read, or read again. Everything on screen starts from it. Only pictures that
  // wait here stay, as long as it is still the same video.
  const [opened, setOpened] = useState({ opening, jobId: job.jobId });
  if (opened.opening !== opening) {
    const next = computeInitialSubtitleState({
      pendingDraft, editSnapshot, preview, initialSubtitleConfig, activeTemplateId: initialActiveTemplateId,
    });
    setOpened({ opening, jobId: job.jobId });
    setActiveTemplateId(initialActiveTemplateId);
    setBaseUrl(job.output?.videoUrl ?? "");
    setCaptions(next.captions);
    setOverrides(next.overrides);
    setCfg(next.cfg);
    setCardLen(next.cardLen);
    setTailHoldMsState(next.tailHoldMs);
    const sameVideo = opened.jobId === job.jobId;
    const { pictures: known } = subtitleBaseline;
    const loaded = picturesOf(pendingDraft);
    const { overlays } = loaded;
    // The same video: the effect that takes the draft over merges it with what waits here.
    setSubtitleBaseline(cloneSubtitleDraftState({
      ...next, ...(known ? { pictures: sameVideo ? known : { ...loaded, overlays: known.overlays && overlays } } : {}),
    }));
    setRestorableSubtitleDraft(null);
    setSelected(0);
    setEditingIdx(null);
    setHistoryLen(0);
    setRedoLen(0);
    setExp({ phase: "idle" });
    if (!sameVideo || !known?.overlays) {
      setHeadlineOverrideState(pendingDraft?.headlineHook);
      setMusicOverrideState(pendingDraft?.backgroundMusic);
      setVoiceOverrideState(pendingDraft?.voiceVolume);
      setLogoOverride(known?.overlays && overlays ? overlays.logoOverlay : undefined);
    }
    setConfigOverride(null);
    setCompositeBaseUrlOverride(null);
    setCutawayPersonRangesOverride(null);
    setDualTikTokExport(Boolean((preview?.config as { dualTikTokExport?: unknown } | undefined)?.dualTikTokExport));
    if (!sameVideo) {
      setWindowEditsState(waitingIn(pendingDraft));
      setBrollTransitionDraft(pendingDraft?.brollTransition ?? null);
      setWindowHistory({ undo: 0, redo: 0 });
    }
  }

  // Ordinary editor: the creator chose the server's version in the 2-version dialog. Drop every
  // local override, staged edit, and undo stack that would shadow or resurrect the refused draft,
  // while still offering any unsaved subtitle word edits in the restore banner.
  const acceptedServerVersionRef = useRef(projectServerVersion);
  const serverReloadPendingRef = useRef(false);
  useLayoutEffect(() => {
    if (clip || projectServerVersion === acceptedServerVersionRef.current) return;
    acceptedServerVersionRef.current = projectServerVersion;
    const current = currentSubtitleStateRef.current;
    const nextBaseline = pendingDraft
      ? cloneSubtitleDraftState(subtitleBaselineRef.current)
      : cloneSubtitleDraftState({
          ...computeInitialSubtitleState({
            pendingDraft: null,
            editSnapshot,
            preview,
            initialSubtitleConfig,
            activeTemplateId: initialActiveTemplateId,
          }),
          ...(savePictures ? { pictures: picturesOf(null) } : {}),
        });
    const hasUnsavedWords = editedWordsRef.current && !captionsMatch(current.captions, subtitleBaselineRef.current.captions);
    const keepOpenWordBanner = hasUnsavedWords && restorableSubtitleDraftRef.current !== null;
    const serverOverlays = savePictures && overAgentDraft ? nextBaseline.pictures?.overlays : null;

    setHeadlineOverrideState(serverOverlays ? serverOverlays.headlineHook ?? undefined : agentDraft?.headlineHook);
    setMusicOverrideState(serverOverlays ? serverOverlays.backgroundMusic ?? undefined : agentDraft?.backgroundMusic);
    setVoiceOverrideState(serverOverlays ? serverOverlays.voiceVolume ?? undefined : agentDraft?.voiceVolume);
    setLogoOverride(serverOverlays ? serverOverlays.logoOverlay ?? null : undefined);
    setActiveTemplateId(initialActiveTemplateId);
    titleTimeRef.current = null;
    laterTransitionRef.current = null;
    ownToolsRef.current.clear();
    saveConflictRef.current = "none";

    if (!pendingApplyRef.current) {
      const nextTransition = pendingDraft?.brollTransition ?? null;
      appliedPendingTransitionRef.current = nextTransition;
      setBrollTransitionDraft(nextTransition);
      setWindowEditsState(savePictures ? new Map(nextBaseline.pictures?.windows ?? []) : waitingIn(pendingDraft));
      windowUndoRef.current = [];
      windowRedoRef.current = [];
      setWindowHistory({ undo: 0, redo: 0 });
      setSelectedWindow(null);
      setPendingBrollIntent(null);
    }

    historyRef.current = { past: [], future: [] };
    syncHistoryCounts(historyRef.current);

    subtitleBaselineRef.current = nextBaseline;
    setSubtitleBaseline(nextBaseline);
    const nextPictures = savePictures ? nextBaseline.pictures : undefined;
    cancelSubtitleDraftWrite();
    queuedSubtitleStateRef.current = null;

    if (keepOpenWordBanner) {
      committedRef.current = cloneCaptions(current.captions);
      setCfg(nextBaseline.cfg);
      setTailHoldMsState(nextBaseline.tailHoldMs);
      const nextCurrent: SubtitleDraftState = {
        ...current,
        cfg: nextBaseline.cfg,
        tailHoldMs: nextBaseline.tailHoldMs,
        ...(nextPictures ? { pictures: nextPictures } : {}),
      };
      currentSubtitleStateRef.current = nextCurrent;
      hasUnsavedSubtitleEditsRef.current = hasUnsavedSubtitleChanges(nextCurrent, nextBaseline);
      subtitleSave?.drop();
    } else {
      if (hasUnsavedWords) {
        const ownWordsCopy = copyOf({
          captions: current.captions,
          overrides: current.overrides,
          cfg: nextBaseline.cfg,
          cardLen: current.cardLen,
          tailHoldMs: nextBaseline.tailHoldMs,
        }, {});
        copies.leave(copyScope(), ownWordsCopy);
      } else {
        copies.clear();
      }
      committedRef.current = cloneCaptions(nextBaseline.captions);
      setCaptions(nextBaseline.captions);
      setOverrides(nextBaseline.overrides);
      setCfg(nextBaseline.cfg);
      setCardLen(nextBaseline.cardLen);
      setTailHoldMsState(nextBaseline.tailHoldMs);
      setSelected((index) => Math.max(0, Math.min(index, Math.max(0, nextBaseline.captions.length - 1))));
      setEditingIdx(null);
      editedWordsRef.current = false;
      const revertedState: SubtitleDraftState = {
        ...nextBaseline,
        ...(nextPictures ? { pictures: nextPictures } : {}),
      };
      currentSubtitleStateRef.current = revertedState;
      hasUnsavedSubtitleEditsRef.current = false;
      hasEditedSubtitlesInSessionRef.current = false;
      subtitleSave?.drop();
      if (hasUnsavedWords) askAgain(revertedState);
    }

    serverReloadPendingRef.current = Boolean(pendingEdit);
    void onReloadPendingEdit();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs only when the creator accepts a server project version
  }, [projectServerVersion]);

  useEffect(() => {
    if (clip || !serverReloadPendingRef.current) return;
    if (pendingEdit || pendingEditUnread) {
      serverReloadPendingRef.current = false;
      return;
    }
    serverReloadPendingRef.current = false;
    const nextBaseline = cloneSubtitleDraftState({
      ...computeInitialSubtitleState({
        pendingDraft: null,
        editSnapshot,
        preview,
        initialSubtitleConfig,
        activeTemplateId: initialActiveTemplateId,
      }),
      ...(savePictures ? { pictures: picturesOf(null) } : {}),
    });
    const current = currentSubtitleStateRef.current;
    const hasUnsavedWords = editedWordsRef.current && !captionsMatch(current.captions, subtitleBaselineRef.current.captions);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- server confirmed its pendingEdit was cleared after conflict choice
    setHeadlineOverrideState(undefined);
    setMusicOverrideState(undefined);
    setVoiceOverrideState(undefined);
    setLogoOverride(undefined);
    if (!pendingApplyRef.current) {
      appliedPendingTransitionRef.current = null;
      setBrollTransitionDraft(null);
      setWindowEditsState(new Map());
      windowUndoRef.current = [];
      windowRedoRef.current = [];
      setWindowHistory({ undo: 0, redo: 0 });
    }
    historyRef.current = { past: [], future: [] };
    syncHistoryCounts(historyRef.current);
    subtitleBaselineRef.current = nextBaseline;
    setSubtitleBaseline(nextBaseline);
    if (!hasUnsavedWords) {
      committedRef.current = cloneCaptions(nextBaseline.captions);
      setCaptions(nextBaseline.captions);
      setOverrides(nextBaseline.overrides);
      setCfg(nextBaseline.cfg);
      setCardLen(nextBaseline.cardLen);
      setTailHoldMsState(nextBaseline.tailHoldMs);
      setSelected((index) => Math.max(0, Math.min(index, Math.max(0, nextBaseline.captions.length - 1))));
      setEditingIdx(null);
      currentSubtitleStateRef.current = nextBaseline;
      hasUnsavedSubtitleEditsRef.current = false;
      hasEditedSubtitlesInSessionRef.current = false;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- follows a confirmed empty pendingEdit reload after server choice
  }, [pendingEdit, pendingEditUnread]);

  // T8 (ADR 0064, G21): apply a (re)loaded draft once per distinct revision. This covers BOTH
  // the normal case — `pendingEdit` arrives asynchronously after this hook's first render, so the
  // lazy `useState` initializers above already ran without it — and the 409 `stale_revision`
  // reload, where a NEW draft (bumped revision) must overwrite local edits with the agent's
  // latest. The ref guard is keyed on revision, not object identity, so a re-render that hands
  // back an equal-revision draft is a no-op (never clobbers in-progress typing).
  useEffect(() => {
    if (!pendingEdit) {
      if (savePictures) return;
      // Successful export retires the server draft while this editor stays mounted.
      // The next mutation must not carry the retired draft's CAS revision.
      pendingRevisionRef.current = undefined;
      appliedPendingRevisionRef.current = null;
      forceApplyNextPendingEditRef.current = false;
      if (saveConflictRef.current === "loading") saveConflictRef.current = "none";
      if (clip) {
        // What only stood in that draft is gone with it.
        const [previousMedia, previousTransition] = [appliedPendingMediaRef.current, appliedPendingTransitionRef.current];
        setWindowEditsState((current) => (previousMedia.size > 0 ? refreshPendingWindowMedia(current, previousMedia, new Map()) : current));
        setBrollTransitionDraft((current) => (current === previousTransition ? null : current));
        appliedPendingMediaRef.current = new Map();
        appliedPendingTransitionRef.current = null;
      }
      return;
    }
    if (savePictures) return;
    const incomingMedia = webPendingWindowEdits(pendingEdit.draft);
    const resyncAction = decidePendingEditResyncAction({
      incomingRevision: pendingEdit.revision,
      appliedRevision: appliedPendingRevisionRef.current,
      hasUnsavedLocalSubtitles: hasUnsavedSubtitleEditsRef.current,
      brollRebaseInFlight: brollRebasePendingRef.current
        || (pendingApplyRef.current !== null && appliedPendingRevisionRef.current !== null),
      forceApply: forceApplyNextPendingEditRef.current,
    });
    if (resyncAction === "refresh-media-only") {
      const previousMedia = appliedPendingMediaRef.current;
      setWindowEditsState(current => refreshPendingWindowMedia(current, previousMedia, incomingMedia));
      appliedPendingMediaRef.current = incomingMedia;
      return;
    }
    if (resyncAction === "preserve-local-subtitles-rebase") {
      // HERO-116: a B-roll rebase bumped the server revision while local subtitle edits are
      // in progress (or while B-roll adoption is completing). Keep local captions/style intact
      // and only advance the revision + untouched media pointers.
      const previousMedia = appliedPendingMediaRef.current;
      setWindowEditsState(current => refreshPendingWindowMedia(current, previousMedia, incomingMedia));
      appliedPendingMediaRef.current = incomingMedia;
      appliedPendingRevisionRef.current = pendingEdit.revision;
      pendingRevisionRef.current = pendingEdit.revision;
      brollRebasePendingRef.current = false;
      return;
    }
    if (resyncAction === "preserve-local-subtitles") {
      // HERO-116: an unsolicited revision bump arrived while the creator has unsaved local
      // subtitle edits. Never silently clobber local captions/style; leave pendingRevisionRef
      // intact so a true concurrent agent edit is still caught by CAS on export.
      const previousMedia = appliedPendingMediaRef.current;
      setWindowEditsState(current => refreshPendingWindowMedia(current, previousMedia, incomingMedia));
      appliedPendingMediaRef.current = incomingMedia;
      appliedPendingRevisionRef.current = pendingEdit.revision;
      // A save that failed until now is answered against this version at once.
      subtitleSave?.wake();
      return;
    }
    forceApplyNextPendingEditRef.current = false;
    brollRebasePendingRef.current = false;
    saveConflictRef.current = "none";
    const previousMedia = appliedPendingMediaRef.current;
    const previousTransition = appliedPendingTransitionRef.current;
    appliedPendingMediaRef.current = incomingMedia;
    appliedPendingTransitionRef.current = pendingEdit.draft.brollTransition ?? null;
    appliedPendingRevisionRef.current = pendingEdit.revision;
    pendingRevisionRef.current = pendingEdit.revision;
    const draft = pendingEdit.draft;
    // B-roll changes staged on this page are not part of the subtitles being replaced.
    const keepStagedBroll = Boolean(draft.webOnly) || resyncAction === "apply-forced";
    setWindowEditsState((current) => keepStagedBroll
      ? refreshPendingWindowMedia(current, previousMedia, incomingMedia)
      : incomingMedia);
    setBrollTransitionDraft((current) => keepStagedBroll && current !== previousTransition
      ? current
      : draft.brollTransition ?? null);
    // Set unconditionally (not `if (draft.headlineHook)`): a discard/reseed can legitimately
    // remove the headline, and the override must follow the draft back to `undefined` instead
    // of keeping the previous revision's stale value.
    setHeadlineOverrideState(draft.headlineHook);
    // EP5 U7: same rule — a draft without music falls back to the project's own choice.
    setMusicOverrideState(draft.backgroundMusic);
    setVoiceOverrideState(draft.voiceVolume);
    // Review B1 (PR #593): this effect is the ONLY place a draft that arrives after the lazy
    // useState initializers (the normal case, and the 409 stale_revision reload) gets applied —
    // tailHoldMs was missing here, so an agent-set hold silently read back as 0 in the web, and
    // an unreviewed web export would then clear the agent's draft with tailHoldMs: 0. Set
    // unconditionally, same reasoning as headlineHook above: absent/legacy reads as 0.
    setTailHoldMsState(clampTailHoldMs(draft.tailHoldMs ?? 0));
    const nextBaseline = showDraftWords(draft);
    subtitleBaselineRef.current = nextBaseline;
    setSubtitleBaseline(nextBaseline);
    if (resyncAction === "apply-forced") {
      const own = keepOwnSubtitles(nextBaseline);
      hasUnsavedSubtitleEditsRef.current = false;
      // Undo would bring back text from before the version that is loaded now.
      historyRef.current = { past: [], future: [] };
      syncHistoryCounts(historyRef.current);
      if (own) copies.leave(copyScope(), own);
    }
    releaseSavedCopies();
    if (!hasUnsavedSubtitleEditsRef.current) copies.clear();
    askAgain(nextBaseline);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only the draft identity drives this
  }, [pendingEdit]);

  useEffect(() => {
    if (savePictures) resyncWithPictures();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the draft, whether it was read, and pictures that have gone in
  }, [pendingEdit, unread, applying]);

  /** Puts the subtitles of a loaded draft on screen, all but the held end: its callers set that themselves. */
  function showDraftWords(draft: WebPendingEditDraft): SubtitleDraftState {
    const nextCaptions = cloneCaptions(draft.captions);
    const nextOverrides = cloneOverrides(draft.captionOverrides);
    const nextTailHoldMs = clampTailHoldMs(draft.tailHoldMs ?? 0);
    editedWordsRef.current = false;
    setCaptions(nextCaptions);
    originalCapsRef.current = cloneCaptions(draft.originalCaptions);
    committedRef.current = cloneCaptions(nextCaptions);
    setCfg(draft.subtitleConfig);
    setCardLen(draft.cardLen);
    setOverrides(nextOverrides);
    return cloneSubtitleDraftState({
      captions: nextCaptions,
      overrides: nextOverrides,
      cfg: draft.subtitleConfig,
      cardLen: draft.cardLen,
      tailHoldMs: nextTailHoldMs,
    });
  }

  /** The same with `savePictures`. The words are taken over as ever; of the pictures, and over an agent's draft of
   *  headline, logo and music, each change stands for itself (`takePictures`). */
  function resyncWithPictures() {
    const previousTransition = appliedPendingTransitionRef.current;
    /** On the pages that do not save it: what was chosen there stays until it is put in, else it is the draft's. */
    const followTransition = (stored: BrollTransition | null) => {
      if (savesTransition) return;
      appliedPendingTransitionRef.current = stored;
      setBrollTransitionDraft((current) => (current === previousTransition ? stored : current));
    };
    if (!pendingEdit) {
      pendingRevisionRef.current = undefined;
      appliedPendingRevisionRef.current = null;
      forceApplyNextPendingEditRef.current = false;
      if (saveConflictRef.current === "loading") saveConflictRef.current = "none";
      // It could not be read, or pictures are on their way into a new video: nobody says that it is gone.
      if (unread || pendingApplyRef.current) return;
      takePictures(null, true);
      followTransition(null);
      return;
    }
    // Pictures go in with the version they were sent on. Anything newer is looked at when that has ended.
    if (pendingApplyRef.current && appliedPendingRevisionRef.current !== null) return;
    const { revision, draft } = pendingEdit;
    const action = decidePendingEditResyncAction({
      incomingRevision: revision,
      appliedRevision: appliedPendingRevisionRef.current,
      hasUnsavedLocalSubtitles: wordsAreUnsaved(),
      brollRebaseInFlight: brollRebasePendingRef.current && revision === Number(pendingRevisionRef.current) + 1,
      forceApply: forceApplyNextPendingEditRef.current,
    });
    if (action === "refresh-media-only") {
      // Only a file has arrived. After `preserve-local-subtitles` the version itself is not taken over yet.
      if (pendingRevisionRef.current === revision) takePictures(draft, true);
      return;
    }
    appliedPendingRevisionRef.current = revision;
    if (action === "preserve-local-subtitles") {
      // A save that failed until now is answered against this version at once, and that loads it.
      subtitleSave?.wake();
      return;
    }
    pendingRevisionRef.current = revision;
    brollRebasePendingRef.current = false;
    if (action === "preserve-local-subtitles-rebase") {
      takePictures(draft, true);
      return;
    }
    const forced = action === "apply-forced";
    const own = wordsAreUnsaved() ? currentSubtitleStateRef.current : null;
    forceApplyNextPendingEditRef.current = false;
    saveConflictRef.current = "none";
    const lost = takePictures(draft);
    followTransition(draft.brollTransition ?? null);
    setTailHoldMsState(clampTailHoldMs(draft.tailHoldMs ?? 0));
    const words = showDraftWords(draft);
    subtitleBaselineRef.current = { ...words, pictures: subtitleBaselineRef.current.pictures };
    setSubtitleBaseline(subtitleBaselineRef.current);
    currentSubtitleStateRef.current = { ...words, pictures: currentSubtitleStateRef.current.pictures };
    hasUnsavedSubtitleEditsRef.current = hasUnsavedSubtitleChanges(currentSubtitleStateRef.current, subtitleBaselineRef.current);
    if (forced) {
      // Undo would bring back text from before the version that is loaded now.
      historyRef.current = { past: [], future: [] };
      syncHistoryCounts(historyRef.current);
    }
    const scope = copyScope();
    const isNews = (one: StoredSubtitleDraft) => isWorthOffering(one, subtitleBaselineRef.current, currentSubtitleStateRef.current);
    const ownCopy = forced && own ? copyOf(own, {}) : null;
    const gaveWay = lost ? withLost(ownCopy, lost) : ownCopy;
    if (gaveWay && isNews(gaveWay)) offerCopy(gaveWay);
    releaseSavedCopies();
    writeBrowserCopy(scope);
    if (!clip?.detailed) askAgain();
  }

  // What waits in this browser for the detailed editor. The other pages say that it does, and leave it alone.
  /** Whether it says anything the server does not have. */
  function saysMoreThanServer({ onlyPictures, unsavedPictures, ...words }: StoredSubtitleDraft): boolean {
    if (!onlyPictures && !subtitleDraftEquals(words, subtitleBaseline)) return true;
    const { transition, ...stored } = draftPictures(pendingDraft);
    const there = withTools({ ...stored, ...subtitleBaseline.pictures, ...(transition ? { transition } : {}) });
    if (!unsavedPictures) return false;
    const { pictures, missed } = putKeptBack(there, unsavedPictures, keptClip, picturesFit);
    return missed !== null || picturesDiff(there, pictures) !== null;
  }
  const detailedWaits = detailedCopy !== null && saysMoreThanServer(detailedCopy);
  /** Another tab may have the detailed editor open: what is there now counts, not what this page has read. */
  const detailedScope = () => ({ ...copyScope(detailedCopy?.jobId), detailed: true });
  const detailedStands = () => sameCopy(readSubtitleDraft(safeSubtitleDraftStorage(), detailedScope()), detailedCopy);
  /** Only what the person was told of. */
  function dropDetailedCopy() {
    const left = leftOrder();
    if (detailedStands()) clearSubtitleDraft(safeSubtitleDraftStorage(), detailedScope());
    else if (left && sameCopy(copyOfOrder(left), detailedCopy)) clearLeftOrder();
  }
  const detailedEdits = detailedCopy && detailedWaits ? {
    told: detailedCopy.told === true,
    /** The person knows, and it goes on waiting. */
    keep() {
      const told = { ...detailedCopy, told: true as const };
      if (detailedStands()) writeSubtitleDraft(safeSubtitleDraftStorage(), detailedScope(), told, told.savedAt, { evict: false });
      setDetailedCopy(told);
    },
    discard() {
      dropDetailedCopy();
      findDetailedCopy();
    },
  } : null;
  const detailedIsSaved = detailedCopy !== null && !detailedWaits && !pendingEditUnread;
  useEffect(() => {
    if (detailedIsSaved) dropDetailedCopy();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- this copy, once
  }, [detailedIsSaved]);
  // The old editor has no page to say it on.
  const saysOnce = !clip && detailedEdits !== null && !detailedEdits.told && !pendingEditUnread;
  useEffect(() => {
    if (!saysOnce) return;
    toast(DETAILED_WAITS_TEXT, { id: "editor-detailed-waits", duration: 10_000 });
    detailedEdits?.keep();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once
  }, [saysOnce]);

  // Another tab has written, changed or removed a copy, or has made room for the order that was left. Answers do not rest on
  // this: they look again themselves (`takesAnswer`, `dropDetailedCopy`).
  const lookAgainRef = useRef<() => void>(() => undefined);
  useEffect(() => {
    lookAgainRef.current = () => {
      if (!clip?.detailed) findDetailedCopy();
      if (clip?.detailed && leftOrderRef.current) writeBrowserCopy(copyScope());
      else askAgain();
    };
  });
  const listens = clip !== undefined;
  useEffect(() => {
    if (!listens) return;
    let timer = 0;
    const onStorage = ({ key, newValue }: StorageEvent) => {
      if (key?.startsWith(SUBTITLE_DRAFT_STORAGE_PREFIX) === false && !(leftOrderRef.current && newValue === null)) return;
      window.clearTimeout(timer);
      timer = window.setTimeout(() => lookAgainRef.current(), COPY_SETTLES_MS);
    };
    window.addEventListener("storage", onStorage);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("storage", onStorage);
    };
  }, [listens]);

  /** The creator's unsaved version, before the one on the server replaces it on screen. */
  function keepOwnSubtitles(incoming: SubtitleDraftState): StoredSubtitleDraft | null {
    const own = currentSubtitleStateRef.current;
    if (!hasUnsavedSubtitleEditsRef.current || restorableSubtitleDraftRef.current
      || subtitleDraftEquals(own, incoming)) return null;
    // Without room in the browser's storage the banner still holds it while this page is open.
    cancelSubtitleDraftWrite();
    toast(SUBTITLE_CONFLICT_TEXT, SUBTITLE_NOTICE);
    return {
      ...cloneSubtitleDraftState(own),
      version: SUBTITLE_DRAFT_VERSION,
      jobId: activeDraftJobIdRef.current ?? job.jobId ?? "",
      savedAt: Date.now(),
    };
  }

  function syncHistoryCounts(history: CaptionHistoryState<CaptionEditSnapshot>) {
    setHistoryLen(history.past.length);
    setRedoLen(history.future.length);
  }

  /** `from`: the other end of the same step. */
  function applyCaptionSnapshot(snapshot: CaptionEditSnapshot, from: CaptionEditSnapshot | undefined) {
    if (snapshot.style && from?.style) {
      const now = styleInUse();
      const next = swapStyle(now, from.style, snapshot.style);
      // Later words on the former style: the same rules as when they are typed there.
      if (next.title !== now.title && next.title !== snapshot.style.title) {
        next.title = normalizeHeadlineHookDraft(
          next.title, headlineClipMs(next.title, styleRef.current.totalDurationMs, styleRef.current.tailHoldMs), next.cfg.verticalPos,
        ) ?? undefined;
      }
      putStyle(next);
    }
    const nextCaptions = cloneCaptions(snapshot.captions);
    committedRef.current = cloneCaptions(nextCaptions);
    setCaptions(nextCaptions);
    setOverrides(cloneOverrides(snapshot.overrides));
    setSelected(Math.max(0, Math.min(snapshot.selected, nextCaptions.length - 1)));
    setCardLen(snapshot.cardLen);
    setEditingIdx(null);
  }

  /** A kept copy on top of what is here now: as much of it as still has its place, and the rest. */
  const backFrom = (patch: PicturesPatch) => putKeptBack(withTools(currentSubtitleStateRef.current.pictures), patch, keptClip, picturesFit);
  /** Said in the detailed editor before the person answers: the clip has other pictures since. */
  const offered = clip?.detailed ? restorableSubtitleDraft : null;
  const offeredBack = offered?.unsavedPictures ? backFrom(offered.unsavedPictures) : null;
  const restores: "all" | "part" | "nothing" = !offeredBack?.missed ? "all"
    : offered!.onlyPictures && !picturesDiff(withTools(currentSubtitleStateRef.current.pictures), offeredBack.pictures) ? "nothing" : "part";

  /** What a kept copy holds beside the words, on top of what is here now. */
  function putPicturesBack({ transition, overlays }: PicturesPatch, windows: DraftPictures["windows"]) {
    if (picturesDiff(windowsAlone(currentSubtitleStateRef.current.pictures?.windows ?? NO_PICTURES.windows), windowsAlone(windows))) commitWindowEdits(new Map(windows));
    if (savesTransition && transition !== undefined) setBrollTransitionDefault(transition ?? baseBrollTransition);
    if (overlays.headlineHook !== undefined) {
      touchTool("headlineHook");
      setHeadlineOverrideState(overlays.headlineHook ?? undefined);
      onHeadlineHookChange(overlays.headlineHook ?? undefined);
    }
    if (overlays.logoOverlay !== undefined) onLogoOverlayChange(overlays.logoOverlay ?? undefined);
    if (overlays.backgroundMusic === null) resetBackgroundMusic();
    else if (overlays.backgroundMusic) {
      touchTool("backgroundMusic");
      setMusicOverrideState(overlays.backgroundMusic);
      onBackgroundMusicChange(overlays.backgroundMusic);
    }
    if (overlays.voiceVolume !== undefined) setVoiceVolume(overlays.voiceVolume ?? undefined);
  }

  function restoreSubtitleDraft(): boolean {
    const draft = restorableSubtitleDraftRef.current;
    if (!draft) return false;
    const kept = savePictures ? draft.unsavedPictures : undefined;
    // While pictures are being put in, none can be changed.
    if (kept && pendingApplyRef.current) return false;
    const back = kept ? backFrom(kept) : null;
    // What has no place now goes on waiting for it: here in the detailed editor, from the other pages over there.
    const left: StoredSubtitleDraft | null = back?.missed ? { ...draft, onlyPictures: true, unsavedPictures: back.missed } : null;
    if (!takesAnswer(draft, clip?.detailed ? left : null)) return false;
    const { pictures = NO_PICTURES, ...wordsHere } = currentSubtitleStateRef.current;
    offer(null);
    // The next question, unless this answer says the same.
    askAgain({ ...(draft.onlyPictures ? wordsHere : draft), pictures: back?.pictures ?? pictures });
    if (left && !clip?.detailed) leaveForDetailedEditor(left);
    if (kept) putPicturesBack(kept, back!.pictures.windows);
    if (!draft.onlyPictures) {
      const nextCaptions = cloneCaptions(draft.captions);
      const nextOverrides = cloneOverrides(draft.overrides);
      const nextCfg: V2SubConfig = { ...draft.cfg };
      const nextTailHoldMs = clampTailHoldMs(draft.tailHoldMs);
      committedRef.current = cloneCaptions(nextCaptions);
      historyRef.current = { past: [], future: [] };
      syncHistoryCounts(historyRef.current);
      editedWordsRef.current = true;
      setCaptions(nextCaptions);
      setOverrides(nextOverrides);
      setCfg(nextCfg);
      setCardLen(draft.cardLen);
      setTailHoldMsState(nextTailHoldMs);
      setSelected((current) => Math.max(0, Math.min(current, Math.max(0, nextCaptions.length - 1))));
      setEditingIdx(null);
    }
    hasEditedSubtitlesInSessionRef.current = true;
    if (left) toast(draft.onlyPictures && !picturesDiff(withTools(pictures), back!.pictures) ? NOT_BACK_TEXT : PARTLY_BACK_TEXT, SUBTITLE_NOTICE);
    else toast.success("กู้คืนการแก้ไขซับแล้ว");
    return true;
  }

  function discardSubtitleDraft() {
    const pendingBanner = restorableSubtitleDraftRef.current;
    if (pendingBanner && !takesAnswer(pendingBanner)) return;
    clearStoredSubtitleDraft();
    if (pendingBanner !== null) {
      // What stands here and is not saved yet is kept again, and the next question asked.
      offer(null);
      writeBrowserCopy(copyScope());
      if (!hasUnsavedSubtitleEditsRef.current) {
        hasEditedSubtitlesInSessionRef.current = false;
        // The same version may still be waiting to be saved from before this editor opened.
        subtitleSave?.drop(subtitleSaveItem() ?? undefined);
      }
      toast("ทิ้งฉบับร่างซับแล้ว");
      return;
    }
    // Programmatic discard when no banner is shown: revert live subtitle state to baseline
    // and clear dirty state so beforeunload disarms cleanly.
    const baseline = cloneSubtitleDraftState(subtitleBaselineRef.current);
    committedRef.current = cloneCaptions(baseline.captions);
    historyRef.current = { past: [], future: [] };
    syncHistoryCounts(historyRef.current);
    editedWordsRef.current = false;
    setCaptions(baseline.captions);
    setOverrides(baseline.overrides);
    setCfg(baseline.cfg);
    setCardLen(baseline.cardLen);
    setTailHoldMsState(baseline.tailHoldMs);
    setSelected((current) => Math.max(0, Math.min(current, Math.max(0, baseline.captions.length - 1))));
    setEditingIdx(null);
    hasUnsavedSubtitleEditsRef.current = savePictures
      && hasUnsavedSubtitleChanges({ ...baseline, pictures: currentSubtitleStateRef.current.pictures }, baseline);
    hasEditedSubtitlesInSessionRef.current = false;
    toast("ทิ้งฉบับร่างซับแล้ว");
  }

  function commitCaptionChange(
    nextCaptions: V2Caption[],
    nextOverrides: V2CardOverrides = overrides,
    nextSelected = selected,
    nextCardLen = cardLen,
    nextStyle?: StyleInUse,
  ): number | null {
    const normalizedSelected = Math.max(0, Math.min(nextSelected, nextCaptions.length - 1));
    const hasCaptionChange = !captionsMatch(committedRef.current, nextCaptions);
    const hasOverrideChange = JSON.stringify(overrides) !== JSON.stringify(nextOverrides);
    const hasCardLenChange = cardLen !== nextCardLen;

    const style = styleInUse();
    const newStyle = nextStyle && !sameStyle(style, nextStyle)
      ? { ...nextStyle, shown: titleOnScreen(nextStyle, nextCaptions) } : undefined;

    setCaptions(nextCaptions);
    setOverrides(nextOverrides);
    setSelected(normalizedSelected);
    setCardLen(nextCardLen);
    if (newStyle) putStyle(newStyle);
    if (!hasCaptionChange && !hasOverrideChange && !hasCardLenChange && !newStyle) return null;

    const entry = {
      id: ++historyIdRef.current,
      before: {
        captions: cloneCaptions(committedRef.current),
        overrides: cloneOverrides(overrides),
        selected,
        cardLen,
        ...(newStyle ? { style } : {}),
      },
      after: {
        captions: cloneCaptions(nextCaptions),
        overrides: cloneOverrides(nextOverrides),
        selected: normalizedSelected,
        cardLen: nextCardLen,
        ...(newStyle ? { style: newStyle } : {}),
      },
    };
    const nextHistory = commitCaptionHistory(historyRef.current, entry);
    historyRef.current = nextHistory;
    committedRef.current = cloneCaptions(nextCaptions);
    syncHistoryCounts(nextHistory);
    return entry.id;
  }

  function handleCaptionsChange(next: V2Caption[], commit: boolean) {
    editedWordsRef.current = true;
    if (!commit) { setCaptions(next); return; }
    commitCaptionChange(next);
  }

  function commitCaptionText() {
    commitCaptionChange(cloneCaptions(captions));
  }

  function undoCaptions(expectedEntryId?: number): boolean {
    // Defensive guard: some call sites are wired straight into a DOM event handler
    // (onClick={ed.undoCaptions}) — React then passes the SyntheticEvent as the first
    // arg, which is NOT a number. Treat anything that isn't a number as "no expected
    // id" instead of letting a stale/mismatched id silently block every undo forever.
    const safeExpectedEntryId = typeof expectedEntryId === "number" ? expectedEntryId : undefined;
    const result = undoCaptionHistory(historyRef.current, safeExpectedEntryId);
    if (!result.snapshot) {
      if (safeExpectedEntryId !== undefined) {
        toast("มีการแก้ไขใหม่กว่าแล้ว — ใช้ปุ่มเลิกทำเพื่อย้อนตามลำดับ");
      }
      return false;
    }
    historyRef.current = result.history;
    applyCaptionSnapshot(result.snapshot, result.entry?.after);
    syncHistoryCounts(result.history);
    return true;
  }

  // No expectedEntryId param — unlike undoCaptions, an event-object arg from a bare
  // onClick={ed.redoCaptions} has nothing to be mistaken for, so no guard needed here.
  function redoCaptions(): boolean {
    const result = redoCaptionHistory(historyRef.current);
    if (!result.snapshot) return false;
    historyRef.current = result.history;
    applyCaptionSnapshot(result.snapshot, result.entry?.before);
    syncHistoryCounts(result.history);
    return true;
  }

  // A clip page has keys of its own.
  // eslint-disable-next-line react-hooks/rules-of-hooks -- `clip` is there from the first render, or never
  if (!clip) useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      // Native media controls own Space/arrow keys (including shadow-DOM controls,
      // whose events are retargeted to the audio/video element).
      if (e.defaultPrevented || tag === "AUDIO" || tag === "VIDEO") return;
      const typing = tag === "TEXTAREA" || tag === "INPUT" || tag === "SELECT";
      const command = e.metaKey || e.ctrlKey;
      const key = e.key.toLowerCase();
      if (command && ((key === "z" && e.shiftKey) || key === "y")) {
        if (typing) return;
        e.preventDefault();
        redoCaptions();
        return;
      }
      if (command && key === "z" && !e.shiftKey) {
        if (typing) return; // ให้ undo ของช่องพิมพ์ทำงานปกติ
        e.preventDefault();
        undoCaptions();
        return;
      }
      if (typing || e.metaKey || e.ctrlKey || e.altKey) return;
      // shortcuts แบบ editor ทั่วไป (v1 มี space อยู่แล้ว — page.tsx:630)
      const v = videoRef.current;
      if (!v) return;
      if (e.key === " ") {
        e.preventDefault();
        if (v.paused || v.ended) void startPlayback(v); else v.pause();
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        v.currentTime = Math.max(0, v.currentTime - 1);
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        v.currentTime = Math.min(v.duration || Infinity, v.currentTime + 1);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    pollStop.current = false;
    windowPollStop.current = false;
    return () => {
      pollStop.current = true;
      windowPollStop.current = true;
      headlineSuggestionAbortRef.current?.abort();
    };
  }, []);

  function set<K extends keyof V2SubConfig>(k: K, v: V2SubConfig[K]) {
    if (k === "preset") chooseSubtitles({ [k]: v });
    else setCfg((c) => restyleSubtitles(c, { [k]: v }));
  }

  /** A caption style somebody tapped, the one the clip has included. */
  function chooseSubtitles(patch: Partial<V2SubConfig>) {
    chooseStyle({ ...styleInUse(), cfg: restyleSubtitles(cfg, patch) });
  }

  /** สี text/accent เคารพ scope: ทั้งคลิป = config กลาง · การ์ดนี้ = override รายใบ */
  function setColorScoped(key: "textColor" | "accentColor", v: string) {
    if (scope === "card") {
      commitCaptionChange(
        cloneCaptions(captions),
        { ...overrides, [selected]: { ...overrides[selected], [key]: v } },
      );
    } else {
      set(key, v);
    }
  }
  const activeOverride = overrides[selected] ?? {};

  function applyCardLen(len: V2CardLen) {
    // T1 advisory A1: pass the editor's current subtitle size, or the word-mode regroup
    // always budgets at 80 regardless of cfg.fontSize (too-short cards at a small font,
    // still-wrapping cards at a large one).
    commitCaptionChange(
      regroupCaptions(originalCapsRef.current, len, effectiveWords, effectiveFullText, cfg.fontSize, cfg),
      {},
      0,
      len,
    );
  }

  function applyVideoTemplate(nextTemplateId: ActiveStylePackId) {
    if (!isActiveStylePackId(nextTemplateId)) return;
    const resolved = resolveTemplatePostEdit({
      templateId: nextTemplateId,
      currentHeadlineHook: resolvedHeadlineHook,
      headlineSourceText,
      totalDurationMs: headlineClipMs(resolvedHeadlineHook, totalDurationMs, tailHoldMs),
    });
    const matchedFont = subtitleFontOption(resolved.subtitleConfig.fontFamily);
    const nextCfg = numbersStayOff<V2SubConfig>({
      ...resolved.subtitleConfig,
      fontFamily: matchedFont,
      highlightKeywords: resolved.highlightKeywords,
      statCards: resolved.statCards,
      sfxMode: resolved.sfxMode,
    }, cfg);
    const inUse = styleInUse();
    chooseStyle({
      cfg: nextCfg,
      title: resolved.headlineHook
        ? normalizeHeadlineHookDraft(
          resolved.headlineHook, headlineClipMs(resolved.headlineHook, totalDurationMs, tailHoldMs), nextCfg.verticalPos,
        ) ?? undefined
        : inUse.title,
      templateId: nextTemplateId,
      ...(inUse.transition ? { transition: pendingApplyRef.current ? inUse.transition : resolved.brollTransition } : {}),
    }, {
      captions: regroupCaptions(
        originalCapsRef.current,
        resolved.cardLen,
        effectiveWords,
        effectiveFullText,
        nextCfg.fontSize,
        nextCfg,
      ),
      cardLen: resolved.cardLen,
    });
    onTemplateSelect?.(nextTemplateId);
    trackEvent("editor_video_template_applied", {
      status: "done",
      properties: { surface, templateId: nextTemplateId },
    });
  }

  /** เลื่อน key ของ override รายการ์ดตามการเปลี่ยนโครงการ์ด — ห้ามล้างทั้ง map
   *  (QA 07-03: รวม/แยกการ์ด 2-3 เคยทำให้สีที่ตั้งไว้บนการ์ด 1 หายไปด้วย) */
  function mergeSelected() {
    if (selected >= captions.length - 1) { toast("การ์ดสุดท้าย — ไม่มีใบถัดไปให้รวม"); return; }
    editedWordsRef.current = true;
    const nextOverrides = shiftCaptionOverrides(overrides, {
      from: selected + 2,
      delta: -1,
      dropIndex: selected + 1,
    });
    commitCaptionChange(mergeCaptionWithNext(captions, selected), nextOverrides);
  }

  function splitSelected() {
    const next = splitCaption(captions, selected, loanwordSpans(captions[selected]?.text ?? ""));
    if (next === captions) { toast("การ์ดสั้นเกินไปหรือหาจุดตัดไม่ได้"); return; }
    editedWordsRef.current = true;
    const nextOverrides = shiftCaptionOverrides(overrides, {
      from: selected + 1,
      delta: 1,
    });
    commitCaptionChange(next, nextOverrides);
  }

  // Duration used by insertCaptionCardAtPlayhead's "is there a real gap at the end"
  // check — kept as its own memo so the preview below doesn't recompute this max()
  // on every dependency change.
  const insertCaptionDurationMs = useMemo(() => Math.max(
    preview?.audioDurationMs ?? 0,
    captions.length > 0 ? captions[captions.length - 1].endMs : 0,
  ), [preview?.audioDurationMs, captions]);

  // Pre-flight: can "เพิ่มที่ Playhead" actually insert at the CURRENT playhead, without
  // committing anything? insertCaptionCardAtPlayhead is a pure function — calling it here
  // to preview the outcome is free and keeps MIN_CAPTION_CARD_MS as the single source of
  // truth (not duplicated/loosened for the button's enabled state).
  const insertCaptionPreview = useMemo(
    () => insertCaptionCardAtPlayhead(captions, timeMs, insertCaptionDurationMs),
    [captions, timeMs, insertCaptionDurationMs],
  );
  const canInsertCaption = insertCaptionPreview.ok;

  // insertCaptionCardAtPlayhead only ever returns reason "no_room" — that's correct as a
  // pure-function contract, but it collapses two very different user situations into one
  // toast. Disambiguate here (view-layer concern) instead of teaching the lib about UI
  // copy: sitting inside an existing card too short to split (typically 1-2 word mode,
  // fixable by switching card length) vs. genuinely packed timeline / real edge (fixable
  // by moving the playhead).
  const insertCaptionBlockedReason = useMemo(() => {
    if (insertCaptionPreview.ok) return null;
    const containing = captions.find((c) => timeMs > c.startMs && timeMs < c.endMs);
    if (containing && containing.endMs - containing.startMs < MIN_CAPTION_CARD_MS * 2) {
      return "การ์ดนี้สั้นเกินจะแทรกเพิ่ม (โหมดคำสั้น) — สลับความยาวการ์ดเป็น ≤4 คำ หรือ 1 ประโยคก่อน แล้วค่อยแทรกที่ Playhead";
    }
    return "เพิ่มตรงนี้ไม่ได้ — เลื่อน Playhead ให้ห่างจากขอบซับอย่างน้อย 0.3 วินาที";
  }, [insertCaptionPreview, captions, timeMs]);

  function insertCaptionAtPlayhead(): boolean {
    // Fallback path: the button is disabled when !canInsertCaption, but the toast stays
    // as a safety net for non-button callers (e.g. a future keyboard shortcut) and for
    // the rare frame where state changed between render and click.
    if (!insertCaptionPreview.ok) {
      toast(insertCaptionBlockedReason ?? "เพิ่มตรงนี้ไม่ได้ — เลื่อน Playhead ให้ห่างจากขอบซับอย่างน้อย 0.3 วินาที");
      return false;
    }
    const result = insertCaptionPreview;
    const nextCaptions = result.captions as V2Caption[];
    editedWordsRef.current = true;
    const nextOverrides = shiftCaptionOverrides(overrides, {
      from: result.index,
      delta: 1,
    });
    commitCaptionChange(nextCaptions, nextOverrides, result.index);
    setEditingIdx(result.index);
    setFollow(false);
    const video = videoRef.current;
    if (video) {
      video.pause();
      video.currentTime = nextCaptions[result.index].startMs / 1000 + 0.01;
    }
    trackEvent("editor_caption_card_added", {
      status: "done",
      properties: { surface },
    });
    toast.success("เพิ่มกล่องซับแล้ว — พิมพ์ข้อความได้เลย");
    return true;
  }

  function deleteSelectedCaption(): boolean {
    const result = deleteCaptionCard(captions, selected);
    if (!result.ok) {
      toast(result.reason === "last_caption"
        ? "ลบไม่ได้ — ต้องเหลืออย่างน้อย 1 กล่องซับ"
        : "ไม่พบกล่องซับที่เลือก");
      return false;
    }
    const nextOverrides = shiftCaptionOverrides(overrides, {
      from: selected + 1,
      delta: -1,
      dropIndex: selected,
    });
    editedWordsRef.current = true;
    const entryId = commitCaptionChange(
      result.captions as V2Caption[],
      nextOverrides,
      result.selected,
    );
    setEditingIdx(null);
    trackEvent("editor_caption_card_deleted", {
      status: "done",
      properties: { surface },
    });
    toast("ลบกล่องซับแล้ว", {
      action: entryId === null ? undefined : {
        label: "เลิกทำ",
        onClick: () => { undoCaptions(entryId); },
      },
    });
    return true;
  }

  const { avatar: avatarIsOn, subtitles: subtitlesAreOn } = persistedLayerVisibility;
  /** The detailed editor keeps one Undo for all of the clip: what it takes down, and what it puts back. */
  const work = useMemo<ClipWork>(() => ({
    words: { captions, overrides, cardLen },
    cfg,
    tailHoldMs,
    windows: windowEdits,
    transition: brollTransitionDraft,
    title: savedTitle,
    templateId: activeTemplateId,
    logo: logoOverlay,
    music: changedMusic && JSON.stringify(changedMusic) !== JSON.stringify(baseMusic.edit) ? changedMusic : undefined,
    voice: changedVoiceVolume,
    layers: { avatar: avatarIsOn, subtitles: subtitlesAreOn },
  }), [
    captions, overrides, cardLen, cfg, tailHoldMs, windowEdits, brollTransitionDraft, savedTitle, activeTemplateId, logoOverlay,
    changedMusic, baseMusic, changedVoiceVolume, avatarIsOn, subtitlesAreOn,
  ]);

  /** Puts parts back as they were. All of them, or none: false while pictures go in and one of the parts is about pictures. */
  function putWork(parts: ClipWorkParts): boolean {
    if ("transition" in parts && pendingApplyRef.current) return false;
    if (parts.windows?.length && !replaceWindowEdits(parts.windows)) return false;
    if (parts.transition !== undefined) setBrollTransitionDraft(parts.transition);
    if (parts.words) {
      committedRef.current = cloneCaptions(parts.words.captions);
      setCaptions(parts.words.captions);
      setOverrides(parts.words.overrides);
      setCardLen(parts.words.cardLen);
    }
    if (parts.cfg) setCfg(parts.cfg);
    if (parts.tailHoldMs !== undefined) setTailHoldMs(parts.tailHoldMs);
    if ("title" in parts) putTitle(parts.title);
    if (parts.templateId !== undefined) {
      setActiveTemplateId(parts.templateId);
      onTemplateSelect?.(parts.templateId ?? undefined);
    }
    if ("logo" in parts) onLogoOverlayChange(parts.logo);
    if (parts.music) {
      touchTool("backgroundMusic");
      setMusicOverrideState(parts.music);
      onBackgroundMusicChange(parts.music);
    } else if ("music" in parts) resetBackgroundMusic();
    if ("voice" in parts) setVoiceVolume(parts.voice);
    if (parts.layers) {
      if (parts.layers.avatar !== persistedLayerVisibility.avatar) rememberPlaceInFilm();
      onLayerVisibilityChange(parts.layers);
    }
    return true;
  }

  /** The first card nothing stands in, although something is said there. */
  function firstEmptyCaption(): number | null {
    const preflight = captionExportPreflight(
      captions, effectiveLayerVisibility.subtitles, effectiveFullText?.trim() || script.trim(), narrativeSourceKind,
    );
    return preflight.ok ? null : preflight.index;
  }

  // What the person has chosen by the time an export is answered.
  const projectToolsRef = useRef({ headlineHook, headlineOverride, changedMusic, chosenVoiceVolume, voiceVolume, logoOverlay });
  useEffect(() => { projectToolsRef.current = { headlineHook, headlineOverride, changedMusic, chosenVoiceVolume, voiceVolume, logoOverlay }; });

  /** Clip pages get an answer for every press, and put waiting pictures in before it (`putPicturesIn`). */
  async function exportVideo(pendingConfirmed = false): Promise<ClipExportResult | undefined> {
    if (
      !baseUrl
      || !captions.length
      || exp.phase === "burning"
      || exp.phase === "saving"
      || applyingWindows
      || windowApplyInFlightRef.current
      || (clip && pendingBrollEditCount > 0)
    ) return clip && refusal("failed");
    if (!job.jobId) {
      setExp({ phase: "error", message: "ไม่พบวิดีโอต้นฉบับ" });
      return clip && refusal("failed");
    }

    const narrationMasterText = effectiveFullText?.trim() || script.trim();
    const captionsReady = (cards: V2Caption[]) => {
      const captionPreflight = captionExportPreflight(
        cards,
        effectiveLayerVisibility.subtitles,
        narrationMasterText,
        narrativeSourceKind,
      );
      if (captionPreflight.ok) return true;
      if (clip) return false;
      editCaptionFromTimeline(captionPreflight.index);
      toast.error(`กล่องซับ #${captionPreflight.index + 1} ยังไม่มีข้อความ — กรุณาพิมพ์ข้อความหรือลบกล่องซับนี้ก่อนส่งออก`);
      return false;
    };
    if (!captionsReady(captions)) return clip && { ...refusal("empty_row"), captionIndex: firstEmptyCaption() ?? 0 };

    if (pendingBrollEditCount > 0 && !pendingConfirmed) {
      setPendingBrollIntent("export");
      trackEvent("editor_pending_broll_dialog_opened", {
        status: "info",
        properties: {
          intent: "export",
          pendingEditCount: pendingBrollEditCount,
          surface,
        },
      });
      return;
    }

    try {
      const exportSource = await resolveBrollExportSource({
        pendingEditCount: pendingBrollEditCount,
        current: {
          jobId: job.jobId,
          videoUrl: baseUrl,
          compositeBaseUrl,
        },
        applyPending: applyWindowEdits,
      });
      // Applying pending B-roll failed or was interrupted. The apply path already surfaced the
      // specific error; never fall back to the old source because that recreates the incident.
      if (!exportSource) return;

      const exportVideoUrl = resolveEditorPreviewVideoUrl({
        renderedVideoUrl: exportSource.videoUrl,
        avatarBaseVideoUrl: exportSource.compositeBaseUrl,
        avatarVisible: effectiveLayerVisibility.avatar,
      });
      setExp({ phase: "saving" });
      const saved = await saveSubtitlesFirst();
      // What is on screen now is what was saved, also when it changed while a B-roll render or the
      // save was running. The export clears the draft, so it has to carry exactly that text.
      const exported = currentSubtitleStateRef.current;
      const sentRevision = pendingRevisionRef.current;
      const { captions, overrides, cfg, cardLen, tailHoldMs } = exported;
      if (!saved || (currentSubtitleStateRef.current !== currentSubtitleState && !captionsReady(captions))) {
        setExp({ phase: "idle" });
        return clip && (saved ? refusal("failed") : refusal("stale_revision"));
      }
      const exportMusic = changedMusic && musicVoiceSrc ? changedMusic : undefined;
      const exportVoice = musicVoiceSrc ? changedVoiceVolume : undefined;
      const baseConfigSfx = (preview?.config as { sfxMode?: unknown } | undefined)?.sfxMode;
      const baseAlreadyHasAudibleSfx =
        baseConfigSfx === "subtle"
        && preview?.avatarMode !== "direct"
        && !exportMusic
        && exportVoice === undefined;
      const effectiveOverlaySfx =
        cfg.sfxMode === "subtle" && !baseAlreadyHasAudibleSfx ? "subtle" : "none";
      // HERO-214: Enforce the active Card Line Budget at export time so increasing
      // `cfg.fontSize` after choosing `cardLen` never leaks over-budget cards into
      // the burned overlay or `editorSnapshot.captions`.
      const { captions: exportCaptions, overrides: exportOverrides } = enforceV2ExportCardLineBudget(
        captions,
        overrides,
        effectiveWords,
        effectiveFullText,
        cardLen,
        cfg.fontSize,
        cfg,
      );
      const baseOverlay = buildV2BurnConfig(
        exportVideoUrl,
        exportCaptions,
        preview?.audioDurationMs ?? 0,
        cfg,
        30,
        exportOverrides,
        logoOverlay,
        effectiveLayerVisibility,
        resolvedHeadlineHook,
        tailHoldMs,
        effectiveOverlaySfx,
        preview?.words,
      );
      const baseCfgRecord = (preview?.config ?? {}) as Record<string, unknown>;
      const shotFaceZones = overlayFaceZones(overlayShots);
      const overlay = {
        ...baseOverlay,
        ...(Array.isArray(baseCfgRecord.storyOverlays) && baseCfgRecord.storyOverlays.length > 0
          ? { storyOverlays: baseCfgRecord.storyOverlays }
          : {}),
        ...(shotFaceZones.length ? { shotFaceZones } : {}),
        ...(baseCfgRecord.faceSafePlacement === false ? { faceSafePlacement: false } : {}),
        ...(dualTikTokExport ? { dualTikTokExport: true } : {}),
      };
      let carried = sentRevision;
      const result = await onExportJob({
        sourceJobId: exportSource.jobId,
        subtitleOverlayConfig: overlay,
        editorSnapshot: {
          version: 1,
          captions: cloneCaptions(exportCaptions),
          originalCaptions: cloneCaptions(originalCapsRef.current),
          subtitleConfig: { ...cfg },
          cardLen,
          captionOverrides: cloneOverrides(exportOverrides),
          tailHoldMs,
        },
        script: narrationMasterText || undefined,
        sceneCount: exportCaptions.length,
        ...(sentRevision !== undefined ? { expectedPendingRevision: sentRevision } : {}),
        newerOwnRevision: async () => {
          const own = await ownRevisionNow(exportSource.jobId, sentRevision, () => exported);
          if (own !== null) carried = own === "none" ? undefined : own;
          return own;
        },
        ...(exportMusic ? { backgroundMusic: exportMusic } : {}),
        ...(exportVoice === undefined ? {} : { voiceVolume: exportVoice }),
      });
      // Without an answer it may have arrived all the same.
      if (result.ok || result.status === 0 || (result.status ?? 0) >= 500) {
        ownExportRef.current = { baseJobId: exportSource.jobId, revision: carried };
      }
      if (!result.ok && clip) {
        if (result.stopped) return refusal("pictures_stopped");
        return result.staleRevision ? refusal("stale_revision") : refusalOf(result.status ?? 500, { message: result.message });
      }
      if (!result.ok) {
        // T8 (ADR 0064, G21): the draft was changed elsewhere (an AI agent, another device), or
        // holds saved edits this page has not loaded. Reload it (it becomes the new baseline, via
        // the resync effect above) and tell the user in Thai, rather than treating this as a
        // generic export failure.
        if (result.staleRevision) {
          toast.error(EDITOR_STALE_REVISION_MESSAGE, SUBTITLE_NOTICE);
          setExp({ phase: "idle" });
          forceApplyNextPendingEditRef.current = true;
          const latest = await onReloadPendingEdit();
          if (!latest) forceApplyNextPendingEditRef.current = false;
          return;
        }
        throw new Error(result.message ?? "ส่งออกไม่สำเร็จ");
      }
      if (hasSavedSnapshot) setWorkedOnProjectId(projectId ?? null);
      // The file covers this page's edits. An unanswered offer still belongs to its author.
      clearStoredSubtitleDraft();
      const exportedBaseline = cloneSubtitleDraftState({
        captions,
        overrides,
        cfg,
        cardLen,
        tailHoldMs,
        ...(savePictures ? { pictures: subtitleBaselineRef.current.pictures } : {}),
      });
      subtitleBaselineRef.current = exportedBaseline;
      editedWordsRef.current = false;
      hasUnsavedSubtitleEditsRef.current = false;
      hasEditedSubtitlesInSessionRef.current = false;
      setSubtitleBaseline(exportedBaseline);
      const tools = projectToolsRef.current;
      // What is in the file is no newer than what an agent changes from now on.
      if (tools.headlineOverride === headlineOverride) ownToolsRef.current.delete("headlineHook");
      if (tools.changedMusic === changedMusic) ownToolsRef.current.delete("backgroundMusic");
      if (tools.chosenVoiceVolume === chosenVoiceVolume) ownToolsRef.current.delete("voiceVolume");
      if (tools.logoOverlay === logoOverlay) ownToolsRef.current.delete("logoOverlay");
      if (clip) {
        // The page stays, so words may have been typed while the order was on its way.
        hasUnsavedSubtitleEditsRef.current = hasUnsavedSubtitleChanges(currentSubtitleStateRef.current, exportedBaseline);
        hasEditedSubtitlesInSessionRef.current = hasUnsavedSubtitleEditsRef.current;
        flushSubtitleDraftNow();
        // As with the music below: an agent's headline is in the file, so it is the project's from now on.
        if (headlineOverride && tools.headlineOverride === headlineOverride && tools.headlineHook === headlineHook
          && JSON.stringify(headlineOverride) !== JSON.stringify(headlineHook)) onHeadlineHookChange(headlineOverride);
      }
      // The burned music is the project's music from now on (it may have come from the agent's
      // pending draft, which this export clears without writing the project draft).
      // On a clip page other music may have been chosen since: that one stays.
      // On a clip page only what the project does not say yet: the same song set again waits for a save that never comes.
      if (!clip || (tools.changedMusic === exportMusic && JSON.stringify(exportMusic) !== JSON.stringify(backgroundMusic))) {
        if (exportMusic) onBackgroundMusicChange(exportMusic);
      }
      if (exportVoice !== undefined && tools.voiceVolume !== exportVoice && (!clip || tools.chosenVoiceVolume === chosenVoiceVolume)) {
        onVoiceVolumeChange(exportVoice);
      }
      if (headlineOverride === undefined && headlineHook === undefined && resolvedHeadlineHook.enabled) {
        onHeadlineHookChange(resolvedHeadlineHook);
      }
      const submittedBrollSummary = brollAppliedSummariesRef.current.get(exportSource.jobId);
      if (submittedBrollSummary) {
        trackEvent("editor_broll_export_submitted", {
          status: "done",
          properties: { surface, ...submittedBrollSummary },
        });
      }
      const submittedLogo = normalizeLogoOverlayConfig(logoOverlay);
      if (submittedLogo?.enabled) {
        trackEvent("logo_overlay_export_submitted", {
          properties: buildLogoTelemetryProperties({
            surface,
            position: submittedLogo.position,
          }),
        });
      }
      if (resolvedHeadlineHook.enabled) {
        trackEvent("headline_hook_export_submitted", {
          properties: {
            surface,
            preset: resolvedHeadlineHook.preset,
            durationMs: resolvedHeadlineHook.durationMs,
          },
        });
      }
      return clip && { ok: true, jobId: result.jobId ?? "", reused: result.reused === true };
    } catch (e) {
      setExp({ phase: "error", message: e instanceof Error ? e.message : "ส่งออกไม่สำเร็จ" });
      return clip && refusal("failed");
    } finally {
      // The next press is a new order. The old editor leaves this page's state to the export's own.
      if (clip) setExp({ phase: "idle" });
    }
  }

  const autoExportFiredJobIdRef = useRef<string | null>(null);
  useEffect(() => {
    if (!autoExportOnReady) return;
    if (!job.jobId || autoExportFiredJobIdRef.current === job.jobId) return;
    // Never auto-export when resuming a previously exported clip via "แก้ซับต่อ" (`editSnapshot`)
    // or when an MCP pending edit / unfilled external windows need manual review.
    // The creator's own saved subtitles are neither: they are what should be exported.
    if (editSnapshot || agentDraft) return;
    if (!baseUrl || captions.length === 0 || exp.phase !== "idle" || applyingWindows) return;
    const unfilledExternal = externalWindowStates(previewConfig, previewConfig).some(
      (w) => w.required && w.state !== "ready",
    );
    if (unfilledExternal) return;
    const narrationMasterText = effectiveFullText?.trim() || script.trim();
    const preflight = captionExportPreflight(
      captions,
      effectiveLayerVisibility.subtitles,
      narrationMasterText,
      narrativeSourceKind,
    );
    if (!preflight.ok) return;

    autoExportFiredJobIdRef.current = job.jobId;
    onAutoExportTriggered?.();
    trackEvent("editor_auto_export_triggered", {
      status: "started",
      properties: { surface, jobId: job.jobId },
    });
    // eslint-disable-next-line react-hooks/set-state-in-effect -- starting this external request is guarded once per job above
    void exportVideo();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoExportOnReady, job.jobId, baseUrl, captions.length, exp.phase, applyingWindows]);

  function requestNewProject() {
    if (pendingApplyRef.current) {
      toast("ตรวจสถานะ B-roll ให้เสร็จก่อนเปิดโปรเจกต์ใหม่");
      return;
    }
    if (pendingBrollEditCount > 0) {
      setPendingBrollIntent("new-project");
      trackEvent("editor_pending_broll_dialog_opened", {
        status: "info",
        properties: {
          intent: "new-project",
          pendingEditCount: pendingBrollEditCount,
          surface,
        },
      });
      return;
    }
    onNewProject();
  }

  function cancelPendingBrollIntent() {
    if (pendingBrollIntent) {
      trackEvent("editor_pending_broll_action_selected", {
        status: "info",
        properties: {
          intent: pendingBrollIntent,
          action: "cancel",
          pendingEditCount: pendingBrollEditCount,
          surface,
        },
      });
    }
    setPendingBrollIntent(null);
  }

  async function applyPendingBrollAndContinue() {
    const intent = pendingBrollIntent;
    if (!intent) return;
    trackEvent("editor_pending_broll_action_selected", {
      status: "started",
      properties: {
        intent,
        action: "apply",
        pendingEditCount: pendingBrollEditCount,
        surface,
      },
    });
    setPendingBrollIntent(null);
    if (intent === "export") {
      await exportVideo(true);
      return;
    }
    const applied = await applyWindowEdits();
    if (applied) {
      toast.success("บันทึก B-roll ในงานเดิมแล้ว — กำลังเปิดโปรเจกต์ใหม่");
      onNewProject();
    }
  }

  function discardPendingBrollAndContinue() {
    if (pendingBrollIntent !== "new-project") return;
    trackEvent("editor_pending_broll_action_selected", {
      status: "done",
      properties: {
        intent: "new-project",
        action: "discard",
        pendingEditCount: pendingBrollEditCount,
        surface,
      },
    });
    setPendingBrollIntent(null);
    toast("ทิ้งเฉพาะ B-roll ที่ยังไม่อัปเดตแล้ว — กำลังเปิดโปรเจกต์ใหม่");
    onNewProject();
  }

  const { motionCards, presenterTurns } = useMemo(() => ({
    // Named even when none is in view: a number card would else read cards a presenter covers.
    motionCards: [],
    ...motionCardsField(nextConfig, {
      presenter: preview && effectiveLayerVisibility.avatar ? { ...preview, cutawayPersonRanges } : null,
    }),
  }), [cutawayPersonRanges, effectiveLayerVisibility.avatar, preview, nextConfig]);
  const titleClipMs = headlineClipMs(resolvedHeadlineHook, totalDurationMs, tailHoldMs);
  const headlineEndMs = headlineHookEndMs(resolvedHeadlineHook, titleClipMs);
  const headlineStartMs = resolvedHeadlineHook?.startMs;
  // As in the file: subtitles are hidden under the headline only where the two would touch.
  const subtitleSuppressionEndMs = subtitleWaitsForHeadline(cfg.verticalPos, resolvedHeadlineHook) ? headlineEndMs : 0;
  const statCardsPlan = useMemo(
    () => planEditorStatCards({
      captions,
      enabled: Boolean(cfg.statCards),
      subtitlesVisible: effectiveLayerVisibility.subtitles,
      headlineHookEndMs: headlineEndMs,
      ...(headlineStartMs ? { headlineStartMs } : {}),
      totalDurationMs,
      shots: overlayShots,
      motionCards,
      presenterTurns,
      titleTopPercent: resolvedHeadlineHook?.enabled ? resolvedHeadlineHook.topPercent : undefined,
      accentColor: cfg.accentColor,
      look: cfg.look,
    }),
    [
      captions,
      cfg.statCards,
      cfg.accentColor,
      cfg.look,
      effectiveLayerVisibility.subtitles,
      headlineEndMs,
      headlineStartMs,
      totalDurationMs,
      overlayShots,
      motionCards,
      presenterTurns,
      resolvedHeadlineHook,
    ],
  );
  // The switch is there only while this style numbers a list in this clip, on or off.
  const hasPointNumbers = useMemo(
    () => cfg.numberPoints !== undefined && captionPointNumbers(captions, { ...cfg, numberPoints: true }).size > 0,
    [captions, cfg],
  );

  return {
    preview,
    logo,
    logoOverlay,
    setLogoOverlay: onLogoOverlayChange,
    stylePresets,
    // T8 (ADR 0064, G21): the exact Thai banner text when an agent's draft was loaded, else null.
    pendingEditBanner: agentDraft ? [PENDING_EDIT_BANNER_TEXT,
      ...(agentDraft.windowMedia ?? []).filter(w => w.status !== "ready").map(w => `ช่วง ${w.index + 1}: ${w.status === "pending" ? "กำลังนำเข้าสื่อ" : "นำเข้าสื่อไม่สำเร็จ กรุณาเปลี่ยนไฟล์"}`),
      ...(agentDraft.requiredWindows ?? externalWindowStates(previewConfig, previewConfig)).filter(w => w.required && w.state === "unfilled").map(w => `ช่วง ${w.index + 1}: ต้องใส่ภาพหรือวิดีโอก่อนส่งออก`),
    ].join(" · ") : externalWindowStates(previewConfig, previewConfig).filter(w => w.required && w.state !== "ready")
      .map(w => `ช่วง ${w.index + 1}: ต้องใส่ภาพหรือวิดีโอก่อนส่งออก`).join(" · ") || null,
    layerVisibility: editorLayerVisibility,
    layerAvailability,
    isUploadedPresenter,
    setLayerEnabled,
    previewVideoUrl,
    previewMuted: previewAudio.muted,
    previewVolume: previewAudio.volume,
    togglePreviewMute,
    setPreviewVolume,
    onPreviewVideoVolumeChange,
    syncPreviewVideoAudio,
    headlineHook: resolvedHeadlineHook,
    /** The clip length that title is measured with. */
    titleClipMs,
    totalDurationMs,
    headlineSourceText,
    subtitleSuppressionEndMs,
    motionCards,
    plannedStatCards: statCardsPlan.activeCards,
    detectedStatCards: statCardsPlan.detectedCards,
    statCardsStatus: statCardsPlan.status,
    hasPointNumbers,
    headlineSuggestions,
    headlineSuggestionState,
    headlineSuggestionError,
    setHeadlineHook,
    backgroundMusic: {
      value: changedMusic ?? baseMusic.edit,
      changed: !!changedMusic,
      baseHasMusic: baseMusic.hasMusic,
      available: !!musicVoiceSrc,
    },
    setBackgroundMusic,
    resetBackgroundMusic,
    /** `value`: 0 to 2, 0 is silent. Not `available`: the clip has no voice file of its own. */
    voiceVolume: { value: changedVoiceVolume ?? madeVoiceVolume, changed: changedVoiceVolume !== undefined, made: madeVoiceVolume, available: !!musicVoiceSrc },
    setVoiceVolume,
    selectHeadlineSuggestion,
    generateHeadlineSuggestions,
    previewConfig,
    brollTimelineSpans,
    moveBrollBoundary,
    compositeBaseUrl,
    windowEdits, setWindowEdit, setWindowEdits, clearWindowEdit,
    pendingBrollEditCount,
    brollWindowStyle, setBrollWindowStyle,
    brollTransitionDefault, brollTransitionDefaultStaged: brollTransitionDraft !== null, setBrollTransitionDefault,
    undoWindowEdits, redoWindowEdits,
    canUndoWindowEdits: windowHistory.undo > 0,
    canRedoWindowEdits: windowHistory.redo > 0,
    isBrollWindowEnabled,
    selectedWindow, setSelectedWindow,
    applyWindowEdits, applyingWindows, applyingWindowsLabel,
    pendingBrollIntent,
    requestNewProject,
    cancelPendingBrollIntent,
    applyPendingBrollAndContinue,
    discardPendingBrollAndContinue,
    baseUrl, setBaseUrl,
    captions, setCaptions: setCaptionsFromUser,
    selected, setSelected,
    editingIdx, setEditingIdx,
    cfg, setCfg,
    exp, setExp,
    cardLen,
    scope, setScope,
    overrides, setOverrides,
    tailHoldMs, setTailHoldMs,
    videoRef,
    timeMs, setTimeMs,
    playing, setPlaying,
    adjustingAvatar, setAdjustingAvatar,
    canAdjustAvatar,
    activeIdx,
    follow, setFollow,
    cardRefs,
    historyLen,
    redoLen,
    activeOverride,
    handleCaptionsChange,
    commitCaptionText,
    undoCaptions,
    redoCaptions,
    onListScroll,
    resumeFollow,
    editCaptionFromTimeline,
    set,
    chooseSubtitles,
    setColorScoped,
    applyCardLen,
    activeTemplateId,
    applyVideoTemplate,
    mergeSelected,
    splitSelected,
    insertCaptionAtPlayhead,
    canInsertCaption,
    insertCaptionBlockedReason,
    deleteSelectedCaption,
    hasUnsavedSubtitleEdits,
    restorableSubtitleDraft,
    restores,
    offerChanged,
    restoreSubtitleDraft,
    discardSubtitleDraft,
    detailedEdits,
    dualTikTokExport,
    setDualTikTokExport,
    exportVideo,
    // For `useClipSession` on a clip page.
    effectiveWords,
    effectiveFullText,
    stagedBroll: {
      config: previewConfig, presenter: stagedPresenter, transition: brollTransitionDefault,
      timeMs, playing, spans: brollTimelineSpans, edits: windowEdits, videoRef,
    },
    presenterRanges: cutawayPersonRanges ?? legacyCutawayBaseRanges,
    madeLook,
    firstEmptyCaption,
    replaceWindowEdits,
    flushSubtitleDraftNow,
    saveSubtitlesFirst,
    putPicturesIn,
    thenMakeFile,
    setThenMakeFile,
    work,
    putWork,
  };
}

export type PostPhaseEditor = ReturnType<typeof usePostPhaseEditor>;
