// create-job-body.ts — the one place that turns a project draft into the body of
// `POST /api/videos/jobs` (redesign step 3, ADR 0072).
//
// The editor (`useV2Job`), the Create page and the waiting page all start a clip with it. No React, no
// "use client", no network and no server module: it runs in the browser, on the server and in tests.
// `npm run verify:create-job-body` holds the requests the editor sent before this file existed; the
// order of the keys and the keys that are left out are part of that.

import { apiStockSource, type V2BrollSource } from "./broll-source";
import {
  disclosedAutoMixAiSlotIndices,
  estimateScriptPacedDurationSec,
} from "./estimate";
import { PRESET_WEIGHTS, type MixPreset } from "./mix-presets";
import type { AutoMixImageProvider } from "../_components/types";
import { buildBgmSelectionInput, type MusicTrackKind } from "@/lib/bgm-selection";
import type { BrollRegionPreference } from "@/lib/broll-preferences";
import { isBrollTransition, type BrollTransition } from "@/lib/broll-window-style";
import {
  effectiveManualCutawayPieceCount,
  estimatedCutawayPieceCount,
} from "@/lib/cutaway-plan";
import {
  EDITOR_DEFAULT_DRAFT,
  type EditorDraftAvatarMode,
  type EditorDraftMode,
  type EditorNarrativeSourceKind,
} from "@/lib/editor-default-draft";
import { resolveGeminiVoiceId } from "@/lib/gemini-voices";
import {
  normalizeSubtitleStylePresetConfig,
  type SubtitleStylePresetConfig,
} from "@/lib/editor-style-preset-contract";
import { resolveGeminiVoiceStyle } from "@/lib/gemini-voice-styles";
import { HEYGEN_ENGINE_INCOMPATIBLE_MESSAGE, type HeyGenAvatarEngine } from "@/lib/heygen-avatar-engine";
import {
  isMotionMascotId,
  isMotionThemeId,
  type MotionMascotId,
  type MotionThemeId,
} from "@/lib/motion-broll-catalog";
import { isStoryVoiceMode, type StoryVoiceMode } from "@/lib/story-director-planner";
import {
  normalizeStyleCommunityWindowOverrides,
  type StyleCommunityWindowOverrideMap,
} from "@/lib/style-community-window-overrides";
import { isActiveStylePackId, type ActiveStylePackId } from "@/lib/style-pack-catalog";
import { isSfxMode, type SfxMode } from "@/lib/transition-sfx";
import { parseTtsProvider, type TtsProvider } from "@/lib/tts-providers";
import { isCatalogTile, type CatalogTile } from "@/lib/create-catalog";

/** The tiles of the Create page. "last" is "แบบล่าสุดของฉัน", the look of the person's own last clip. */
export const CREATE_TILES = [
  "unboxing",
  "ayutthaya",
  "first-100k",
  "rainy-chat",
  "chaophraya",
  "coffee-comic",
  "news",
  "doodle",
  "compare",
  "tips",
  "last",
] as const;

export type CreateTile = (typeof CREATE_TILES)[number] | CatalogTile;

/** Reads the draft field `createTile`. Anything but a tile is dropped. */
export function parseCreateTile(value: unknown): CreateTile | undefined {
  return isCatalogTile(value) ? value : CREATE_TILES.find((tile) => tile === value);
}

/** Check before quoting the cost, and again if the editor submits directly. */
export function avatarSetupProblem(p: Pick<CreateJobInput, "mode" | "useAvatar" | "avatarId" | "avatarEngine">): string | null {
  if (p.mode !== "script" || !p.useAvatar) return null;
  if (!p.avatarId?.trim()) return "เลือกอวตารในขั้นองค์ประกอบ หรือปิดอวตารก่อนเริ่มเรนเดอร์";
  return p.avatarEngine === "" ? HEYGEN_ENGINE_INCOMPATIBLE_MESSAGE : null;
}

/** What the request takes from the draft. */
export type CreateJobDraftFields = {
  mode: EditorDraftMode;
  narrativeSourceKind: EditorNarrativeSourceKind;
  script: string;
  clipUrl: string;
  clipUrls: string[];
  clipDurationSec: number;
  presenterFit: "crop" | "contain";
  tighten: boolean;
  punchZoom: boolean;
  ttsSpeed: number;
  templateId: ActiveStylePackId | null;
  sfxMode: SfxMode | undefined;
  brollTransition: BrollTransition | undefined;
  brollSource: V2BrollSource;
  mixPreset: MixPreset;
  autoMixProviders: AutoMixImageProvider[];
  kieModel: string;
  targetClipCount: number;
  brollRegionPreference: BrollRegionPreference;
  motionThemeId: MotionThemeId | null;
  brandSubtitleDefault?: SubtitleStylePresetConfig;
  motionMascot: MotionMascotId | null;
  styleCommunityWindowOverrides: StyleCommunityWindowOverrideMap | undefined;
  voiceEngine: TtsProvider;
  geminiVoiceName: string;
  geminiVoiceStyle: string;
  voiceId: string;
  omniVoiceId: string;
  /** "" = not chosen yet, null = no music. */
  musicTrack: string | null;
  musicTrackKind: MusicTrackKind;
  bgmVolume: number;
  useAvatar: boolean;
  avatarId: string;
  /** undefined = a project from before engines could be chosen; the server then takes Avatar III. */
  avatarEngine: HeyGenAvatarEngine | "" | undefined;
  avatarMode: EditorDraftAvatarMode;
  avatarIntroSecs: number;
  avatarTailSecs: number;
  storyBgVideos: unknown[] | undefined;
  storyVoiceMode: StoryVoiceMode;
  storyMomentCaptions: unknown[] | undefined;
  storyOverlays: unknown[] | undefined;
  dualTikTokExport: boolean;
  /** Set when the Create page made the project. */
  createTile: CreateTile | undefined;
};

/** What the request takes from outside the draft: this press, the project row and the account. */
export type CreateJobContext = {
  idempotencyKey: string;
  /** The minutes the person was shown and agreed to. Left out = the server does not compare. */
  confirmedMeteredMinutes?: number;
  projectId: string | null;
  /** `hasPersistedVisualPin` of the project, as the project route answers it. */
  hasPersistedVisualPin: boolean;
  /** The Content Preflight open in the editor. Not in the draft; the other pages have none. */
  brandContentPreflightId?: string | null;
  /** `resolveBrandVisualClientAccess(me)`. */
  brandVisualAllowed: boolean;
  /** The editor's own meaning: role ADMIN and an internal AI tester. Not the role alone. */
  isAdmin: boolean;
  /** How many of the planned AutoMix AI pictures exist already and are not made (or paid) again. */
  reusableAiImages?: number;
};

export type CreateJobInput = CreateJobDraftFields & CreateJobContext;

function hasStoryFootage(p: Pick<CreateJobInput, "storyBgVideos">): boolean {
  return Array.isArray(p.storyBgVideos) && p.storyBgVideos.length > 0;
}

/** Length in seconds of a clip that plays the person's own footage with its own sound, else null. */
export function storyRealMomentsSec(
  p: Pick<CreateJobInput, "mode" | "storyBgVideos" | "storyVoiceMode">,
): number | null {
  if (p.mode !== "script" || !hasStoryFootage(p) || p.storyVoiceMode !== "real-moments") return null;
  const end = (p.storyBgVideos as Array<{ end?: unknown }>)
    .reduce((mx, v) => Math.max(mx, Number(v?.end) || 0), 0);
  return Math.max(2, Math.round(end));
}

/**
 * The scenes AutoMix plans to fill with an AI picture; null when the clip does not use AutoMix.
 *
 * Disclose-then-charge: this is the count the Render Receipt shows, and it goes to the server as a hard
 * ceiling (`maxAiImages`). The server plans with the source families it can actually serve, which can
 * raise the AI share above the quoted one — the ceiling keeps the charge inside the number the user
 * approved. Mirrors RenderReceiptDialog's inputs exactly (same weights, same duration estimate).
 */
export function disclosedAiSlotsForCreateJob(
  p: Pick<
    CreateJobInput,
    | "mode" | "script" | "ttsSpeed" | "clipDurationSec" | "targetClipCount" | "brollSource" | "mixPreset"
    | "isAdmin" | "motionThemeId" | "storyBgVideos"
  >,
): number[] | null {
  if (p.motionThemeId || hasStoryFootage(p) || p.brollSource !== "automix") return null;
  const weights = p.isAdmin ? PRESET_WEIGHTS.recommended : PRESET_WEIGHTS[p.mixPreset];
  if (p.mode === "upload" && p.clipDurationSec > 0) {
    return disclosedAutoMixAiSlotIndices(
      p.clipDurationSec,
      weights,
      estimatedCutawayPieceCount(p.targetClipCount, p.clipDurationSec * 1_000),
    );
  }
  return disclosedAutoMixAiSlotIndices(
    estimateScriptPacedDurationSec(p.mode === "upload" ? "" : p.script, { ttsSpeed: p.ttsSpeed }),
    weights,
    p.targetClipCount,
  );
}

/** The body of `POST /api/videos/jobs` that makes a preview. */
export function buildCreateJobBody(p: CreateJobInput): Record<string, unknown> {
  const { idempotencyKey, confirmedMeteredMinutes } = p;
  const submittedTargetClipCount = p.mode === "upload" && p.clipDurationSec > 0 && p.targetClipCount > 0
    ? effectiveManualCutawayPieceCount(p.targetClipCount, p.clipDurationSec * 1_000)
    : p.targetClipCount;
  const hasMotionTheme = Boolean(p.motionThemeId);
  // The preview plans cuts around caption groups. Send the same preset the
  // editor opens with, leaving motion starters to their own theme defaults.
  const subtitlePreset = p.projectId && !hasMotionTheme && !hasStoryFootage(p)
    ? normalizeSubtitleStylePresetConfig(p.brandSubtitleDefault)
    : null;
  const subtitleDefaults = hasMotionTheme && p.styleCommunityWindowOverrides?.["0"]?.scope === "starter"
    ? {}
    : subtitlePreset ? { subtitlePreset } : { subtitleMode: "sentence", subtitlePosition: "bottom" };
  const disclosedAiSlots = disclosedAiSlotsForCreateJob(p);
  const maxAiImages = disclosedAiSlots === null
    ? null
    : Math.max(0, disclosedAiSlots.length - (p.reusableAiImages ?? 0));
  const bgmInput = buildBgmSelectionInput(p.musicTrack, p.musicTrackKind, p.bgmVolume);
  // The server keeps the look of the chosen example only for a project the Create page made. No other
  // place may write this field.
  const startedFrom = p.createTile ? { startedFrom: "create" } : {};
  // โหมดอัปคลิปเอง (cutaway): เสียงพูดมาจากคลิป ส่วนเพลงใช้ตัวเลือกเดียวกับโหมดสคริปต์
  return p.mode === "upload" ? {
    idempotencyKey,
    ...(p.projectId ? { projectId: p.projectId } : {}),
    mode: "upload",
    clipUrl: p.clipUrl,
    ...(Array.isArray(p.clipUrls) && p.clipUrls.length > 1 ? { clipUrls: p.clipUrls } : {}),
    ...(p.presenterFit === "contain" ? { presenterFit: "contain" } : {}),
    ...(p.tighten ? { tighten: true } : {}),
    ...(p.punchZoom ? { punchZoom: true } : {}),
    ...(p.templateId ? { templateId: p.templateId } : {}),
    ...(p.sfxMode ? { sfxMode: p.sfxMode } : {}),
    ...(p.brollTransition ? { brollTransition: p.brollTransition } : {}),
    ...(confirmedMeteredMinutes ? { confirmedMeteredMinutes } : {}),
    stockSource: hasMotionTheme ? "none" : apiStockSource(p.brollSource),
    ...(hasMotionTheme && p.motionThemeId ? { motionThemeId: p.motionThemeId } : {}),
    ...(hasMotionTheme && p.motionMascot ? { motionMascot: p.motionMascot } : {}),
    ...(p.styleCommunityWindowOverrides && Object.keys(p.styleCommunityWindowOverrides).length > 0
      ? { styleCommunityWindowOverrides: p.styleCommunityWindowOverrides }
      : {}),
    ...(submittedTargetClipCount > 0 ? { targetClipCount: submittedTargetClipCount } : {}),
    ...(p.brollRegionPreference !== "auto" ? { brollRegionPreference: p.brollRegionPreference } : {}),
    // ADR 0057: the footage style now comes from the project's pinned Style
    // Pack, resolved server-side inside the worker. The client no longer has
    // a style menu, so it submits no legacy style field at all. (The API
    // still accepts that field for drafts saved before wave 1.)
    ...(!hasMotionTheme && p.brollSource === "kie-image" ? { imageEngine: "runpod", imageModel: "qwen-image-2512" } : {}),
    ...(!hasMotionTheme && p.kieModel && p.brollSource === "automix" ? { kieModel: p.kieModel } : {}),
    ...(!hasMotionTheme && p.brollSource === "automix" ? { autoMixProviders: p.autoMixProviders } : {}),
    // Mix preset weights (D5.1) — non-admins only; admins keep env weights. Server
    // (fetch-stock) honors these ONLY under MANAGED_KIE and force-zeros ai for the
    // unauthorized. brollSource is already "automix" for any preset ≠ ฟรีล้วน.
    ...(!hasMotionTheme && !p.isAdmin && p.brollSource === "automix" ? { autoMixWeights: PRESET_WEIGHTS[p.mixPreset] } : {}),
    ...(maxAiImages !== null ? { maxAiImages } : {}),
    ...bgmInput,
    ...subtitleDefaults,
    ...startedFrom,
  } : {
    idempotencyKey,
    ...(p.projectId ? { projectId: p.projectId } : {}),
    // NOT an AI-image affordance (R7 exception, by design — do not migrate
    // to hasAdmittedVisualPin): D2 carries the pinned pack's stock mood,
    // subtitles, pacing and music into the render for EVERY library user
    // with a pin, admitted or not. `POST /api/videos/jobs`'s unadmitted
    // library-pin branch (`snapshotForLibraryPin`) reads these exact
    // `narrativeSourceKind`/`contentPreflightId` body fields to materialize
    // that snapshot — dropping them here for an unadmitted pin would silently
    // lose the pinned pack instead of only skipping AI images.
    ...((p.brandVisualAllowed || p.hasPersistedVisualPin) && p.projectId ? {
      narrativeSourceKind: p.narrativeSourceKind,
      ...(p.brandContentPreflightId ? { contentPreflightId: p.brandContentPreflightId } : {}),
    } : {}),
    script: p.script,
    ...(typeof p.ttsSpeed === "number" && p.ttsSpeed !== 1 ? { ttsSpeed: p.ttsSpeed } : {}),
    ...(p.punchZoom ? { punchZoom: true } : {}),
    ...(p.templateId ? { templateId: p.templateId } : {}),
    ...(p.sfxMode ? { sfxMode: p.sfxMode } : {}),
    ...(p.brollTransition ? { brollTransition: p.brollTransition } : {}),
    ...(confirmedMeteredMinutes ? { confirmedMeteredMinutes } : {}),
    voiceProvider: p.voiceEngine,
    ...(p.voiceEngine === "gemini" ? { geminiVoiceName: resolveGeminiVoiceId(p.geminiVoiceName) } : {}),
    ...(p.voiceEngine === "gemini" && p.geminiVoiceStyle && p.geminiVoiceStyle !== "neutral" ? { geminiVoiceStyle: p.geminiVoiceStyle } : {}),
    ...(p.voiceEngine === "elevenlabs" && p.voiceId ? { voiceId: p.voiceId } : {}),
    ...(p.voiceEngine === "omnivoice" ? { omniVoiceId: p.omniVoiceId } : {}),
    ...bgmInput,
    // b-roll source ที่เลือกจริง (storyBgVideos = ผู้กำกับฟุตเทจ 0 เครดิตภาพ · motionThemeId = Motion B-Roll 0 เครดิต · kie-image/auto-mix = Beta, server เช็ค admin ซ้ำ)
    stockSource: hasStoryFootage(p) || hasMotionTheme
      ? "none"
      : apiStockSource(p.brollSource),
    ...(hasStoryFootage(p) ? {
      storyBgVideos: p.storyBgVideos,
      storyVoiceMode: p.storyVoiceMode,
      ...(Array.isArray(p.storyMomentCaptions) && p.storyMomentCaptions.length > 0
        ? { storyMomentCaptions: p.storyMomentCaptions }
        : {}),
    } : {}),
    ...(Array.isArray(p.storyOverlays) && p.storyOverlays.length > 0 ? { storyOverlays: p.storyOverlays } : {}),
    ...(p.dualTikTokExport ? { dualTikTokExport: true } : {}),
    ...(hasMotionTheme && p.motionThemeId ? { motionThemeId: p.motionThemeId } : {}),
    ...(hasMotionTheme && p.motionMascot ? { motionMascot: p.motionMascot } : {}),
    ...(p.styleCommunityWindowOverrides && Object.keys(p.styleCommunityWindowOverrides).length > 0
      ? { styleCommunityWindowOverrides: p.styleCommunityWindowOverrides }
      : {}),
    // อวตาร: โหมด/วินาทีจากขั้นสูง (default bookend 5 วิ — ประหยัด HeyGen)
    ...(p.useAvatar && p.avatarId
      ? { avatarMode: p.avatarMode, avatarId: p.avatarId, avatarEngine: p.avatarEngine, avatarIntroSecs: p.avatarIntroSecs, avatarTailSecs: p.avatarTailSecs }
      : {}),
    ...(submittedTargetClipCount > 0 ? { targetClipCount: submittedTargetClipCount } : {}),
    ...(p.brollRegionPreference !== "auto" ? { brollRegionPreference: p.brollRegionPreference } : {}),
    // ADR 0057: the footage style now comes from the project's pinned Style
    // Pack, resolved server-side inside the worker. The client no longer has
    // a style menu, so it submits no legacy style field at all. (The API
    // still accepts that field for drafts saved before wave 1.)
    ...(!hasMotionTheme && p.brollSource === "kie-image" ? { imageEngine: "runpod", imageModel: "qwen-image-2512" } : {}),
    ...(!hasMotionTheme && p.kieModel && p.brollSource === "automix" ? { kieModel: p.kieModel } : {}),
    ...(!hasMotionTheme && p.brollSource === "automix" ? { autoMixProviders: p.autoMixProviders } : {}),
    ...(!hasMotionTheme && !p.isAdmin && p.brollSource === "automix" ? { autoMixWeights: PRESET_WEIGHTS[p.mixPreset] } : {}),
    ...(maxAiImages !== null ? { maxAiImages } : {}),
    ...subtitleDefaults,
    ...startedFrom,
  };
}

/** A draft as it is stored: any field may be missing, and an old one may hold a value that is gone. */
type StoredDraft = { [Field in keyof CreateJobDraftFields]?: unknown };

function storedList(value: unknown): unknown[] | undefined {
  return Array.isArray(value) && value.length > 0 ? value : undefined;
}

/** The voice speed a clip gets from a stored `ttsSpeed`: outside the range, or no number, is normal speed. */
export function storedVoiceSpeed(speed: unknown): number {
  return typeof speed === "number" && Number.isFinite(speed) && speed >= 0.85 && speed <= 1.25
    ? Math.round(speed * 1000) / 1000
    : 1;
}

/**
 * The same input the editor would have after opening this stored draft, for callers without the hook.
 * It follows `applyDraft` and the first values in `useV2Project` field by field, also where those pass a
 * value on unchecked: the jobs route checks every request itself.
 *
 * One thing the editor does that a stored draft cannot: while `musicMoodDefault` waits for a track, the
 * editor picks one from `/api/music`. Here the clip has no music until `musicTrack` is in the draft.
 */
export function createJobInputFromDraft(draft: object, context: CreateJobContext): CreateJobInput {
  const stored = draft as StoredDraft;
  const defaults = EDITOR_DEFAULT_DRAFT;
  /** `applyDraft` sets these whenever the field is there. */
  const present = <Value>(value: unknown, fallback: Value) => (value === undefined ? fallback : value as Value);
  /** `applyDraft` sets these only when there is something in the field. */
  const filled = <Value>(value: unknown, fallback: Value) => (value ? value as Value : fallback);
  const clipDurationSec = stored.clipDurationSec;
  return {
    ...context,
    mode: filled(stored.mode, defaults.mode),
    narrativeSourceKind: filled(stored.narrativeSourceKind, defaults.narrativeSourceKind),
    script: present(stored.script, defaults.script),
    clipUrl: present(stored.clipUrl, defaults.clipUrl),
    clipUrls: Array.isArray(stored.clipUrls)
      ? stored.clipUrls.filter((url): url is string => typeof url === "string" && url.length > 0).slice(0, 10)
      : [],
    clipDurationSec: typeof clipDurationSec === "number" && Number.isFinite(clipDurationSec) && clipDurationSec > 0
      ? clipDurationSec
      : defaults.clipDurationSec,
    presenterFit: stored.presenterFit === "contain" ? "contain" : "crop",
    tighten: stored.tighten === true,
    punchZoom: stored.punchZoom === true,
    ttsSpeed: storedVoiceSpeed(stored.ttsSpeed),
    templateId: isActiveStylePackId(stored.templateId) ? stored.templateId : null,
    sfxMode: isSfxMode(stored.sfxMode) ? stored.sfxMode : undefined,
    brollTransition: isBrollTransition(stored.brollTransition) ? stored.brollTransition : undefined,
    brollSource: filled(stored.brollSource, "stock"),
    mixPreset: filled(stored.mixPreset, defaults.mixPreset),
    autoMixProviders: filled(stored.autoMixProviders, defaults.autoMixProviders),
    kieModel: present(stored.kieModel, defaults.kieModel),
    targetClipCount: present(stored.targetClipCount, defaults.targetClipCount),
    brollRegionPreference: filled(stored.brollRegionPreference, defaults.brollRegionPreference),
    motionThemeId: isMotionThemeId(stored.motionThemeId) ? stored.motionThemeId : null,
    brandSubtitleDefault: normalizeSubtitleStylePresetConfig(stored.brandSubtitleDefault) ?? undefined,
    motionMascot: isMotionMascotId(stored.motionMascot) ? stored.motionMascot : null,
    styleCommunityWindowOverrides: normalizeStyleCommunityWindowOverrides(stored.styleCommunityWindowOverrides),
    voiceEngine: parseTtsProvider(stored.voiceEngine),
    geminiVoiceName: typeof stored.geminiVoiceName === "string" && stored.geminiVoiceName.trim()
      ? stored.geminiVoiceName.trim()
      : defaults.geminiVoiceName,
    geminiVoiceStyle: resolveGeminiVoiceStyle(stored.geminiVoiceStyle).id,
    voiceId: present(stored.voiceId, defaults.voiceId),
    omniVoiceId: present(stored.omniVoiceId, defaults.omniVoiceId),
    musicTrack: present(stored.musicTrack, defaults.musicTrack),
    musicTrackKind: filled(stored.musicTrackKind, defaults.musicTrackKind),
    bgmVolume: present(stored.bgmVolume, defaults.bgmVolume),
    useAvatar: present(stored.useAvatar, defaults.useAvatar),
    avatarId: present(stored.avatarId, defaults.avatarId),
    avatarEngine: stored.avatarEngine as HeyGenAvatarEngine | undefined,
    avatarMode: filled(stored.avatarMode, defaults.avatarMode),
    avatarIntroSecs: present(stored.avatarIntroSecs, defaults.avatarIntroSecs),
    avatarTailSecs: present(stored.avatarTailSecs, defaults.avatarTailSecs),
    storyBgVideos: storedList(stored.storyBgVideos),
    storyVoiceMode: isStoryVoiceMode(stored.storyVoiceMode) ? stored.storyVoiceMode : "real-moments",
    storyMomentCaptions: storedList(stored.storyMomentCaptions),
    storyOverlays: storedList(stored.storyOverlays),
    dualTikTokExport: stored.dualTikTokExport === true,
    createTile: parseCreateTile(stored.createTile),
  };
}
