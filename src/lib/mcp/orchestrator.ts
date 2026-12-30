import { clipDirection, directMotionWindows } from "@/lib/motion-direction";
import { firstCreateJob, rebaseWebPendingMedia, StaleWebApplyError } from "@/lib/mcp/pending-edit-draft";
import { normalizeStoryOverlays, type StoryOverlayItem } from "@/lib/story-overlays";
import { materializeSmoothSlowMoSegments } from "@/lib/story-director-analyzer.server";
import type { StoryMomentCaption, StoryVoiceMode } from "@/lib/story-director-planner";
import {
  applyStyleCommunityWindowOverridesToBgVideos,
  enforceMotionOverrideWindowMinHoldMs,
  firstClearWindow,
  placeUnplacedInsert,
  type StyleCommunityWindowOverrideMap,
} from "@/lib/style-community-window-overrides";
import {
  motionCopyWindows,
  wholeClipStarter,
  placeStyleMotionCard,
  planPresenterCard,
  planStyleCard,
  stockWithCards,
  styleMotionPlan,
  writePickedInsertsFromScript,
} from "@/lib/style-motion-card";
import { gluedRow, phraseClock, planInsertWindows, retimeMotionWindows, timeMotionWindows } from "@/lib/motion-insert-copy";
import { hasRoomForCards, planStudyCards } from "@/lib/study-cards";
import type { BrollVideo } from "@/remotion/types";
import fs from "node:fs";
import path from "node:path";

function resolveCompanionTikTokUrl(burnedUrl: string, requested: boolean): string | undefined {
  if (!requested || !burnedUrl || !burnedUrl.endsWith(".mp4")) return undefined;
  const companionUrl = burnedUrl.replace(/\.mp4$/i, "-tiktok-nobgm.mp4");
  const baseName = companionUrl.split("/").pop() ?? "";
  if (!baseName) return undefined;
  const p1 = path.join(process.cwd(), "public", "renders", baseName);
  const p2 = path.join(process.cwd(), "renders", baseName);
  if (fs.existsSync(p1) || fs.existsSync(p2)) return companionUrl;
  return undefined;
}

function scaleStoryPlanToDuration(
  rawBgVideos: readonly BrollVideo[],
  rawOverlays: readonly StoryOverlayItem[] | undefined,
  actualDurationMs: number,
): {
  bgVideos: BrollVideo[];
  storyOverlays: StoryOverlayItem[];
  shotFaceZones: Array<{ startMs: number; endMs: number; faceBoxes: NonNullable<BrollVideo["faceBoxes"]> }>;
} {
  const actualSec = Math.max(1, actualDurationMs / 1000);
  const plannedEndSec = Math.max(
    1,
    rawBgVideos.reduce((mx, v) => Math.max(mx, Number(v.end) || 0), 0),
  );
  const ratio = actualSec / plannedEndSec;
  const snapSec = (s: number) => Math.round(Math.max(0, s) * 30) / 30;

  const bgVideos: BrollVideo[] = rawBgVideos.map((v, idx, arr) => {
    const start = idx === 0 ? 0 : snapSec(v.start * ratio);
    const end = idx === arr.length - 1 ? snapSec(actualSec) : Math.max(start + 1 / 30, snapSec(v.end * ratio));
    return {
      ...v,
      start,
      end,
      sourceIndex: idx,
    };
  });
  for (let i = 1; i < bgVideos.length; i += 1) {
    bgVideos[i]!.start = bgVideos[i - 1]!.end;
    if (bgVideos[i]!.end <= bgVideos[i]!.start) {
      bgVideos[i]!.end = snapSec(bgVideos[i]!.start + 0.5);
    }
  }

  const scaledOverlays = normalizeStoryOverlays(
    (rawOverlays ?? []).map((ov) => ({
      ...ov,
      startMs: Math.round(ov.startMs * ratio),
      endMs: Math.round(ov.endMs * ratio),
    })),
    actualDurationMs,
  );

  const shotFaceZones = bgVideos
    .filter((v) => Array.isArray(v.faceBoxes) && v.faceBoxes.length > 0)
    .map((v) => ({
      startMs: Math.round(v.start * 1000),
      endMs: Math.round(v.end * 1000),
      faceBoxes: v.faceBoxes!,
    }));

  return { bgVideos, storyOverlays: scaledOverlays, shotFaceZones };
}
import { validateExternalMediaExport, validateExternalWindowEdits } from "@/lib/external-media.server";
import { UNKNOWN_WINDOW_FILE_MESSAGE, windowWithUnknownFile } from "@/lib/own-broll-files.server";
import { authorExternalMediaPlan } from "@/lib/external-media";
import { checkpointedBudgetCaller, holdVideoBudget } from "./video-budget-checkpoint";
import { VideoBudgetHoldError } from "./video-budget-admission";
import type { User } from "@prisma/client";
import { ACOUSTIC_BUDGET_CEILING_MS, acousticBudgetMs, acousticSubtitleMode, runAcousticSubtitleWorker } from "@/lib/acoustic-subtitle-worker";
import { SUBTITLE_MIN_CARD_MS } from "@/lib/mcp/subtitle-quality";
import {
  ACOUSTIC_PARTIAL_APPLY_MIN_VERIFIED_SHARE,
  selectAcousticSubtitleClock,
} from "@/lib/acoustic-subtitle-selection";
import { ACOUSTIC_CLOCK_VERSION, ACOUSTIC_MODEL_REVISION, mergeUncertainCaptionCards, mergeShortAcousticCards } from "@/lib/acoustic-subtitle-clock";
import { buildPartialAlignmentClock } from "@/lib/mcp/partial-alignment";
import { isOmniVoiceUserAllowed } from "@/lib/omnivoice-policy";
import { resolveGeminiVoiceId } from "@/lib/gemini-voices";
import type { SubtitleSpeechCoverage } from "@/lib/subtitle-speech-coverage";
import type { TranscribeWarning } from "@/lib/transcribe-partial-coverage";
import { SUBTITLE_VERIFY_RESPONSE_MARGIN_MS } from "@/lib/transcribe-deadline";
import { prisma } from "@/lib/prisma";
import { refundSettledVideoImageBatch } from "@/lib/video-image-batch-settlement";
import {
  refundVideoJobBaseReservation,
  refundVideoJobTerminalRenderReservations,
} from "@/lib/render/reservation-settlement";
import {
  captionsFromSpokenScript,
  captionsFromTtsTiming,
} from "@/app/(dashboard)/video-editor/_components/tts-timing-captions";
import { estimateClipSecV2 } from "@/app/(dashboard)/video-editor/_v2/estimate";
import {
  setJobStep,
  finishJob,
  finishJobWithTransition,
  failJob,
  clearProviderCheckpoint,
  parseVideoJobOutput,
  parkHeroVoiceProviderJob,
  parkProviderJob,
  saveProviderCheckpoint,
  VIDEO_JOB_CANCELED_ERROR,
  type SubtitleVerification,
} from "@/lib/mcp/video-job";
import type { EditorExportSnapshot } from "@/lib/editor-export-snapshot";
import {
  firstPassVisualRejectionReasonForWindow,
  validateBrollRerenderRequest,
  mergeWindowEdits,
  type WindowEdit,
} from "@/lib/broll-rerender";
import { getAvatarPreset, resolveAvatarLayout } from "@/lib/avatar-preset";
import {
  pipelineCaller,
  pipelineFailureDetails,
  pollRender,
  PipelineApiError,
  PipelineHttpError,
  type PipelineCaller,
} from "@/lib/mcp/pipeline-client";
import { scrubSecrets } from "@/lib/scrub-secrets";
// Zero-import leaf on purpose — `@/lib/api-error` (which owns the same constant) pulls the
// clerk chain that breaks the `--conditions=react-server` verify runner.
import { GENERIC_ERROR_COPY } from "@/lib/error-copy";
import { heroImageProviderRetryDirective } from "@/lib/mcp/hero-image-pipeline-retry";
import {
  DEFAULT_STOCK_SOURCE, RENDER_FPS, RENDER_JPEG_QUALITY, maxCardCharsFor,
  buildKeywordsPayload, buildStockPayload, buildConfigPayload, buildBurnConfig, createStylePackRenderResolver, type OrchCaption,
  cardsByWordCount, v2SubConfigToHeroDesign, resolvedMcpSubtitleDesignFromInput,
  resolveExportCardLineBudget,
} from "@/lib/mcp/orchestrator-steps";
import { tagRegroupedCaptions, type V2SubConfig } from "@/app/(dashboard)/video-editor/_v2/subtitle-style";
import { createBlankBrandProfileSeed } from "@/lib/brand-profile-seed";
import type { SubtitleCardLen } from "@/lib/editor-style-preset-contract";
import {
  PACING_CADENCE_MULTIPLIER,
  PACING_MIN_HOLD_SEC,
  isActiveStylePackId,
  stylePack,
  type ActiveStylePackId,
} from "@/lib/style-pack-catalog";
import { stylePackSnapshotOf, type StylePackSnapshot } from "@/lib/style-pack-snapshot";
import {
  appliedClipStylePaletteFromJson,
  parseAppliedStyleSnapshot,
  appliedClipStyleRenderFacetsFromJson,
} from "@/lib/style-community-contract";
import { isBrollTransition } from "@/lib/broll-window-style";
import {
  attemptAvatarComposite,
  generateAvatarVideo,
  pollAvatarOnce,
  prepareAvatarAudio,
  uploadAvatarAudio,
} from "@/lib/mcp/avatar-steps";
import {
  parseAvatarProviderCheckpoint,
  providerPollDelayMs,
  avatarProviderIdempotencyKey,
  type AvatarProviderCheckpointV1,
} from "@/lib/mcp/avatar-provider-checkpoint";
import {
  advanceAvatarProvider,
  type AvatarProviderAdvanceResult,
} from "@/lib/mcp/avatar-provider-resume";
import { resolveBgm, moodMenu } from "@/lib/mcp/bgm-resolve";
import {
  recordTelemetryEvent as recordServerTelemetryEvent,
  type TelemetryInput,
} from "@/lib/telemetry";
import {
  AUTO_BROLL_MAX_WINDOW_MS,
  AUTO_BROLL_MIN_WINDOW_MS,
  buildBrollWindows,
  buildFixedCountBrollWindows,
  buildNarrativeAlignedBrollWindows,
  buildPacedAutoBrollWindows,
  capAutoBrollWindows,
  capFillYourselfBrollWindows,
  type BrollWindow,
} from "@/lib/broll-windows";
import { captionTrackField, motionCardsField, presenterSpans } from "@/lib/motion-visible-copy";
import { buildScriptedMotionWindows, keepAmountsWhole } from "@/lib/motion-windows";
import {
  buildCutawayBackgroundTimeline,
  cutawayPieceLimit,
  cutawayTimelineSourceFromJob,
  sceneRerollBeatTarget,
  effectiveManualCutawayPieceCount,
  isCutawayBrollSegment,
  manualCutawayWindowCount,
  planCutaway,
  planCutawayRecomposite,
  reconstructCutawayPersonRanges,
  type CutawayBrollSegment,
} from "@/lib/cutaway-plan";
import { planSplitIntro } from "@/lib/cutaway-composite";
import { normalizeTrustedLogoRenderInput } from "@/lib/logo-export.server";
import { enforceCardLineBudget, type ScriptCard, type TtsTiming } from "@/lib/tts-timing";
import {
  subtitleCardText,
  sanitizeSubtitleDisplayText,
  smoothFlashPopupTimings,
} from "@/lib/subtitle-text-sanitization";
import type { StockProvider } from "@/lib/key-preflight";
import { audioDurationLimitViolation } from "@/lib/plan-limits";
import { avatarBookendDurationViolation, avatarFullDurationViolation } from "@/lib/avatar-duration";
import { minutesFromSeconds } from "@/lib/minute-limits";
import { reconcileVideoJobFunding } from "@/lib/mcp/video-job-funding";
import { resolveJobTtsProvider } from "@/lib/tts-providers";
import { isInternalAiBetaEnabledFor } from "@/lib/internal-ai-access";
import {
  advanceHeroVoiceGeneration,
  cancelHeroVoiceGeneration,
  HeroVoiceGenerationError,
  heroVoiceProviderDeadlineFromJob,
  heroVoiceResultFromJob,
  startHeroVoiceGeneration,
  type HeroVoiceGenerationResult,
} from "@/lib/hero-voice-generation.server";
import {
  HERO_VOICE_PROVIDER_CHECKPOINT_VERSION,
  parseHeroVoiceProviderCheckpoint,
  type HeroVoiceProviderCheckpointV1,
} from "@/lib/mcp/hero-voice-provider-checkpoint";
import { shouldEmitPipelineStepStarted } from "@/lib/pipeline-telemetry";
import {
  compileNarrationPlan,
  parseNarrationPlan,
  type NarrationPlanV1,
} from "@/lib/narration-plan";
import {
  alignTranscriptWordsToSourceDetailed,
  buildCanonicalCaptionsFromAlignedWords,
  hasPlausibleAlignedWordTiming,
  repairCaptionTiming,
  resolveUploadTranscriptWords,
  subtitleQualityShouldFailJob,
  validateSubtitleQuality,
  type SubtitleTimingSource,
} from "@/lib/mcp/subtitle-quality";
import { getVideoJobBillingReceipt, getVideoJobChainBillingReceipt } from "@/lib/mcp/billing-receipt";
import { enqueueMcpChainExportSafely, isMcpChainPreview } from "@/lib/mcp/chain-export";
import { clearPendingEditDraftIfRevision } from "@/lib/mcp/pending-edit-draft";
import { continueMcpRerenderChainSafely } from "@/lib/mcp/rerender-chain";
import { ensureUploadContentPreflight } from "@/lib/upload-content-preflight.server";
import { sceneContentPolicyFromPreference, type SceneContentPolicy } from "@/lib/scene-content-policy";
import { pinProjectVisualContextToVideoJob } from "@/lib/project-look.server";
import {
  contentPreflightFailureDetails,
  narrativeVisualWindowsForPreflight,
} from "@/lib/content-preflight.server";
import { contentPreflightStockDegradeReason } from "@/lib/content-preflight-degrade";
import { ensureVideoJobContentPreflight } from "@/lib/video-job-content-preflight.server";
import {
  recordFirstPassVisualExport,
  recordFirstPassVisualRejection,
  type FirstPassVisualRejectionReason,
} from "@/lib/first-pass-visual-acceptance.server";
import { resolveBrandVisualAccessByUserId } from "@/lib/brand-visual-rollout.server";
import { brollExportCompletionProperties } from "@/lib/broll-growth-funnel";
import {
  commitAppliedSceneRerollAssetsInTransaction,
  prepareAppliedSceneRerollAssets,
} from "@/lib/scene-reroll-apply.server";
import { resolveTightenOptions } from "@/lib/presenter-tighten";
import { tightenPresenterVideoFile } from "@/lib/presenter-tighten.server";
import { applyTtsPaceToGeneratedAudio } from "@/lib/tts-pace.server";
import {
  createDefaultHeadlineHook,
  resolveInitialHeadlineHookFromJobInput,
  scriptHeadline,
  titleInLook,
  type HeadlineHookConfig,
} from "@/lib/headline-hook";
import { isCurrentLook, lookField, withLookText, type Look } from "@/lib/look";
import { titleForPreview, titleOver } from "@/lib/title-placement";
import {
  effectiveSfxMode,
  planTransitionSfxCues,
  type SfxMode,
} from "@/lib/transition-sfx";
import { stitchPresenterVideoFiles } from "@/lib/presenter-stitch.server";
import { speechSegments } from "@/lib/background-music";
import {
  buildMotionBrollUri,
  isMotionMascotId,
  isMotionThemeId,
  planMotionSceneForWindow,
  resolveMotionBrandCiFromPalette,
  yieldMotionHeadersToHeadline,
  type MotionMascotId,
  type MotionThemeId,
} from "@/lib/motion-broll-catalog";

class AvatarProviderFailureError extends Error {
  constructor(
    public readonly failure: Extract<AvatarProviderAdvanceResult, { kind: "failed" }>,
    public readonly reservationRefundReason?: string,
  ) {
    super(failure.message);
    this.name = "AvatarProviderFailureError";
  }
}

class HeroVoiceProviderFailureError extends Error {
  constructor(
    message: string,
    public readonly code: string,
  ) {
    super(message);
    this.name = "HeroVoiceProviderFailureError";
  }
}

class SubtitleAlignmentFailureError extends Error {
  constructor(
    message: string,
    public readonly code: string,
    public readonly provider?: string,
  ) {
    super(message);
    this.name = "SubtitleAlignmentFailureError";
  }
}

export interface OrchestratorDeps {
  acousticWorker?: typeof runAcousticSubtitleWorker;
  caller?: PipelineCaller;
  refundOneClip?: (userId: string) => Promise<void>;
  sleep?: (ms: number) => Promise<void>;
  recordTelemetryEvent?: (
    userId: string | null,
    input: TelemetryInput,
  ) => Promise<unknown>;
}

interface CreateInput {
  brollSource?: "external";
  cutawayLayout?: "auto" | "fillYourself";
  webPendingEditRevision?: number;
  /** Set when the job is made. A job without it was made before looks were numbered. */
  look?: Look;
  script: string; title?: string; voiceProvider?: "gemini" | "elevenlabs" | "omnivoice"; voiceId?: string;
  narrationPlan?: NarrationPlanV1;
  /** OmniVoice voice_id — defaults to voice_01 only for legacy saved jobs. */
  omniVoiceId?: string;
  /** Backend pinned by the accepting server; never selected by a browser. */
  voiceBackend?: "runpod" | "hostinger";
  avatarMode?: "none" | "full" | "bookend" | "bookend-both"; avatarId?: string; avatarEngine?: "avatar_iii" | "avatar_iv" | "avatar_v"; avatarIntroSecs?: number; avatarTailSecs?: number;
  avatarScale?: number; avatarOffsetX?: number; avatarOffsetY?: number;
  bgmFile?: string; bgmVolume?: number;
  subtitleMode?: "sentence" | "1" | "2" | "3" | "4";
  subtitlePosition?: "top" | "middle" | "bottom";
  /**
   * T4: the fully resolved subtitle look (explicit MCP args → Brand Subtitle Style →
   * DEFAULT_V2_SUB), persisted by the web route at create time so a repaint-on-resume
   * (checkpoint) or a later QA read never has to re-run resolution. `subtitleMode`/
   * `subtitlePosition` above stay as the caller's raw request for logging/debugging;
   * `subtitleCardLen` is the one actually used to split cards.
   */
  subtitleDesign?: V2SubConfig;
  subtitleCardLen?: SubtitleCardLen;
  /** Per-job Gemini voice override (Editor v2) — falls back to user.geminiVoiceName. */
  geminiVoiceName?: string;
  /** Per-job Gemini voice style preset id — validated + beta-gated at the web route. */
  geminiVoiceStyle?: string;
  /**
   * B-roll source override (Editor v2): "both" (stock, default) | "kie-image" | "auto-mix".
   * Validated + admin-gated at the web route; MCP never sends it → DEFAULT_STOCK_SOURCE.
   */
  stockSource?: string;
  /** จำนวนคลิปบีโรลกำหนดเอง (Editor v2 ขั้นสูง) — absent = auto */
  targetClipCount?: number;
  /** Visual preference hints for B-roll keyword/search/ranking (Editor v2 Advanced) */
  brollRegionPreference?: string;
  brollVisualStyle?: string;
  sceneContentPolicy?: SceneContentPolicy;
  narrativeSourceKind?: "ai-script" | "creator-script";
  /** โมเดลภาพ AI (Beta, admin-gated at the web route) */
  kieModel?: string;
  /** Hero AI Image is a separate RunPod-only product seam, not a KIE model. */
  imageEngine?: "runpod";
  imageModel?: import("@/lib/ai-image-policy").HeroImageModelId;
  /** แหล่งภาพ Auto Mix (Beta, admin-gated at the web route) */
  autoMixProviders?: string[];
  /** Providers whose keys passed submit-time preflight (unknown remains fail-open). */
  stockProviders?: StockProvider[];
  /** Editor v2 mix-preset weights (D5.1) — validated at the web route; fetch-stock
   *  honors them only under MANAGED_KIE and force-zeros ai for unauthorized users. */
  autoMixWeights?: { video: number; photo: number; ai: number };
  /** Ceiling on paid AutoMix AI images = the exact count the client's Render Receipt
   *  disclosed. Validated at the web route; fetch-stock clamps its plan to it so the
   *  charge can never exceed the approved quote. */
  maxAiImages?: number;
  /** HERO-152: Explicit opt-in/opt-out override for Smart Viral AutoMix Motion B-Roll beats. */
  allowMotionBeats?: boolean;
  /**
   * Editor v2 "ใช้คลิปที่ถ่ายเอง" (cutaway, launch-coupled): clip แนวตั้งของผู้ใช้
   * → transcribe เสียงในคลิป → b-roll windows → base reel → composite mode:cutaway.
   * previewMode เสมอ (ยิงจากเว็บเท่านั้น; MCP ไม่ส่ง). Route gates on CLIP_CUTAWAY flag.
   */
  mode?: "script" | "upload" | "broll-rerender" | "export";
  clipUrl?: string;
  /** EP5 #18: Multi-clip presenter stitch list (up to 10 normalized presenter clips). */
  clipUrls?: string[];
  clipImportIds?: string[];
  /** Horizontal/square presenter fit into 9:16 frame ("crop" default | "contain" with blurred backdrop). */
  presenterFit?: "crop" | "contain";
  /**
   * Editor v2 free per-window b-roll re-render (Phase 2, previewMode-only): reuse the source
   * job's TTS/avatar, swap only the named b-roll windows, re-render the base WITHOUT charging
   * minutes again (render route's server-trusted `rerenderOf` skip). Never sent by MCP.
   */
  sourceJobId?: string;
  windowEdits?: WindowEdit[];
  /** EP5 #11: new project default B-roll transition, written into the re-rendered config. */
  brollTransition?: string;
  /** HERO-94: Styled Video Template id + immutable publish-time snapshot. */
  templateId?: ActiveStylePackId;
  templateSnapshot?: StylePackSnapshot;
  /** Motion B-Roll & HyperFrames theme + mascot + resolved Brand Profile palette. */
  motionThemeId?: MotionThemeId;
  motionMascot?: MotionMascotId;
  styleCommunityWindowOverrides?: StyleCommunityWindowOverrideMap;
  brandPalette?: string[];
  /** Story Director pre-planned multi-clip EDL, transparent story overlays, Real-Moments voice mode, and Dual TikTok export flag. */
  storyBgVideos?: BrollVideo[];
  storyOverlays?: StoryOverlayItem[];
  storyVoiceMode?: StoryVoiceMode;
  storyMomentCaptions?: StoryMomentCaption[];
  dualTikTokExport?: boolean;
  /** EP5 #17: TTS speed multiplier (0.85..1.25) and/or target duration in seconds (5..600). */
  ttsSpeed?: number;
  targetDurationSec?: number;
  /** EP5 #1: Presenter silence trim + pace tighten on uploaded clips. */
  tighten?: boolean;
  tightenMaxGapMs?: number;
  tightenSpeed?: number;
  /** EP5 #4: Presenter auto punch-in zoom (1.0x ↔ 1.15x upper-center on presenter layer). */
  punchZoom?: boolean;
  /** EP5 #3: Subtle transition sound effects ("none" | "subtle"). */
  sfxMode?: SfxMode;
  /** EP5 #5: First-3-second visual hook overlay config or flat create_video_job hook fields. */
  headlineHook?: HeadlineHookConfig | string;
  headlineHookSubtext?: string;
  headlineHookStyle?: string;
  headlineHookDurationMs?: number;
  visualHook?: string;
  visualHookStyle?: string;
  /** Inherited Brand Kit logo overlay for paid MCP jobs (staged on export via createDurableExportWithStagedLogo). */
  logoOverlay?: {
    enabled: boolean;
    assetId: string;
    position: "top-left" | "top-right" | "bottom-left" | "bottom-right";
    sizePct: number;
    opacity: number;
  };
  /**
   * Editor v2 durable final export: burn the user-edited subtitle overlay and save the
   * finished video to Gallery from the worker, not from a mounted browser component.
   */
  subtitleOverlayConfig?: Record<string, unknown>;
  editSnapshot?: EditorExportSnapshot;
  exportScript?: string;
  exportSceneCount?: number;
  /**
   * Editor v2 background render (ADR 0001): stop after the base render (+ avatar
   * composite if any) WITHOUT burning subtitles; persist captions/config in
   * outputJson v2 so the web editor resumes at the subtitle phase and burns there.
   * MCP clients never send this — the full path below is byte-identical without it.
   */
  previewMode?: boolean;
  /**
   * T8 (ADR 0063): set ONLY by the server (`createMcpVideoJob` / `enqueueMcpChainExport`,
   * chain-export.ts) — never accepted from a client input. On a `type:"create"` preview it
   * means "when this preview is done, enqueue the server-chained export"; on that export it
   * marks the chain so the release gate checks the whole chain's single charge.
   */
  mcpChainExport?: boolean;
  /**
   * T5 (ADR 0064, G6): set ONLY by the server (`createMcpVideoJob` with `hold`). Marks an MCP
   * Held Preview: it never chains — the finish hooks below, get_video_status and the watchdog
   * all skip it — and waits for the agent's Pending Edit Draft to be exported.
   */
  mcpHold?: boolean;
  /** T5 (G7): server-set on every job spawned after a Held Preview — the root's job id. */
  mcpRootJobId?: string;
  /**
   * T5 (G4): server-set on every MCP-enqueued render/export job. /api/videos/render FAILS
   * such a job with `export_not_free` instead of charging it when no free path applies.
   */
  mcpMustBeFree?: boolean;
  /**
   * T6 (ADR 0064, G12): server-set on an MCP `export_video` export — the Pending Edit Draft
   * revision it applied. On success the draft is cleared only if the project is still at it.
   */
  mcpPendingEditRevision?: number;
  /**
   * T13 (ADR 0064/0065): server-set on an MCP `export_video` B-roll re-render (via
   * `enqueueBrollRerender`'s `mcpExportAfter`). When it is done, the hop in rerender-chain.ts
   * rebases the Pending Edit Draft onto it and enqueues the Held Preview's export from it.
   */
  mcpExportAfterRerender?: boolean;
  /** T13: the Pending Edit Draft window-edit entries this re-render applies (dropped on rebase). */
  mcpAppliedDraftWindowEdits?: unknown[];
}

type SourceVideoJob = {
  id: string;
  userId: string;
  inputJson: string;
  outputJson: string | null;
};

function parseCreateInput(inputJson: string): CreateInput | null {
  try {
    const value = JSON.parse(inputJson) as unknown;
    return value && typeof value === "object" && !Array.isArray(value)
      ? value as CreateInput
      : null;
  } catch {
    return null;
  }
}

/** Canonical Gallery voice identity: the exact per-job voice wins over user defaults. */
function galleryVoiceModelForInput(
  input: CreateInput,
  user: User,
  provider = resolveJobTtsProvider(input.voiceProvider, user.ttsProvider),
): string {
  if (provider === "elevenlabs") {
    return input.voiceId ?? user.elevenlabsVoiceId ?? "elevenlabs";
  }
  if (provider === "omnivoice") return input.omniVoiceId ?? "voice_01";
  return input.geminiVoiceName ?? user.geminiVoiceName ?? "gemini";
}

/**
 * New previews persist voiceModel directly. For previews created before that field existed,
 * recover it from the server-owned source input. Old b-roll re-renders may form a short chain,
 * so follow only same-owner source jobs with a strict depth/cycle guard.
 */
async function resolveExportGalleryVoiceModel(
  initialSource: SourceVideoJob,
  userId: string,
  user: User,
): Promise<string> {
  let source: SourceVideoJob | null = initialSource;
  const seen = new Set<string>();

  for (let depth = 0; source && depth < 8 && !seen.has(source.id); depth++) {
    seen.add(source.id);
    const previewVoiceModel = parseVideoJobOutput(source.outputJson)?.preview?.voiceModel;
    if (typeof previewVoiceModel === "string" && previewVoiceModel.trim()) {
      return previewVoiceModel;
    }

    const sourceInput = parseCreateInput(source.inputJson);
    if (!sourceInput) return "unknown";
    if (sourceInput.mode === "upload") return "original-audio";
    if (sourceInput.mode !== "broll-rerender" || !sourceInput.sourceJobId) {
      return galleryVoiceModelForInput(sourceInput, user);
    }

    source = await prisma.videoJob.findFirst({
      where: { id: sourceInput.sourceJobId, userId },
      select: { id: true, userId: true, inputJson: true, outputJson: true },
    });
  }

  return "unknown";
}

export type LogoExportDurationBucket =
  | "under-30s"
  | "30-60s"
  | "1-3m"
  | "over-3m"
  | "unknown";

function logoExportDurationBucket(durationMs: unknown): LogoExportDurationBucket {
  if (typeof durationMs !== "number" || !Number.isFinite(durationMs) || durationMs < 0) {
    return "unknown";
  }
  if (durationMs < 30_000) return "under-30s";
  if (durationMs < 60_000) return "30-60s";
  if (durationMs < 180_000) return "1-3m";
  return "over-3m";
}

/** Allowlist-only server builder: trusted render identity never crosses into telemetry. */
export function buildLogoExportCompletedTelemetryProperties(
  subtitleOverlayConfig: unknown,
  previewDurationMs: unknown,
): { position: string; durationBucket: LogoExportDurationBucket } | null {
  if (
    !subtitleOverlayConfig
    || typeof subtitleOverlayConfig !== "object"
    || Array.isArray(subtitleOverlayConfig)
  ) {
    return null;
  }
  const trustedLogo = normalizeTrustedLogoRenderInput(
    (subtitleOverlayConfig as Record<string, unknown>).logoOverlay,
  );
  if (!trustedLogo) return null;
  return {
    position: trustedLogo.position,
    durationBucket: logoExportDurationBucket(previewDurationMs),
  };
}

/**
 * A web preview is rendered before it has a title: the editor writes one from the script. The
 * cards under it make room for that one, for as long as it will really stay.
 */
function titleToCome(script: string, durationMs: number, jobLook: unknown, titleLook: unknown): HeadlineHookConfig | undefined {
  return isCurrentLook(jobLook) && durationMs > 0 ? titleInLook({ ...createDefaultHeadlineHook(script, durationMs), durationMs, preset: "banner" }, titleLook) : undefined;
}

/** How long that title is planned for. A template or a clip style brings one at any length, any other clip has one from 8 seconds. */
function titleToComeMs(input: { previewMode?: boolean; look?: unknown; templateId?: string }, script: string, durationMs: number, hasClipStyle: boolean): number {
  const current = isCurrentLook(input.look);
  if (!input.previewMode || durationMs < 8_000 && !(current && (hasClipStyle || isActiveStylePackId(input.templateId)))) return 0;
  return current && !scriptHeadline(script).headline ? 0 : 3_000;
}

function brollWindowCaptions(windows: BrollWindow[]): OrchCaption[] {
  return windows.map((w, i) => ({
    text: w.text,
    startMs: w.startMs,
    endMs: w.endMs,
    tag: i === 0 ? "hook" : "body",
  }));
}

function shouldCapAutoBrollWindows(params: {
  brollDisabled: boolean;
  brollSource?: string;
  stockSource?: string;
  forceStockBroll: boolean;
  hasManualCount: boolean;
  hasNarrativePreflightWindows: boolean;
  maxAiImages?: number;
  autoMixWeights?: { video: number; photo: number; ai: number };
  autoMixProviders?: string[];
}): boolean {
  if (process.env.AUTO_BROLL_WINDOW_CAP === "0") return false;
  if (params.brollDisabled) return false;
  if (params.brollSource === "external") return false;
  if (params.hasManualCount) return false;
  if (params.hasNarrativePreflightWindows) return false;

  const resolvedSource = params.forceStockBroll
    ? DEFAULT_STOCK_SOURCE
    : (params.stockSource ?? DEFAULT_STOCK_SOURCE);

  if (
    resolvedSource === "both"
    || resolvedSource === "stock"
    || resolvedSource === "pexels"
    || resolvedSource === "pixabay"
  ) {
    return true;
  }

  if (resolvedSource === "auto-mix" || resolvedSource === "automix") {
    const autoMixUsesAi = (params.autoMixWeights?.ai ?? 1) > 0
      && (!Array.isArray(params.autoMixProviders) || params.autoMixProviders.includes("kie-ai"));
    return !autoMixUsesAi || typeof params.maxAiImages === "number";
  }

  return false;
}

function durationFromTtsTiming(timing: unknown): number {
  if (!timing || typeof timing !== "object" || !Array.isArray((timing as { segments?: unknown }).segments)) return 0;
  const segments = (timing as { segments: Array<{ startMs?: unknown; durationMs?: unknown }> }).segments;
  return Math.round(segments.reduce((latest, segment) => {
    const startMs = typeof segment?.startMs === "number" && Number.isFinite(segment.startMs) ? segment.startMs : 0;
    const durationMs = typeof segment?.durationMs === "number" && Number.isFinite(segment.durationMs) ? segment.durationMs : 0;
    return Math.max(latest, startMs + durationMs);
  }, 0));
}

/** Replace only caption text/times in a trusted Editor v2 burn config. Per-card
 * style and every non-subtitle layer remain unchanged. */
function retimeSubtitleOverlayConfig(
  subtitleOverlayConfig: Record<string, unknown>,
  captions: OrchCaption[],
  fps = RENDER_FPS,
): Record<string, unknown> | null {
  const candidates = subtitleOverlayConfig.keywordPopups;
  if (!Array.isArray(candidates)) return null;
  // An empty track means the creator deliberately hid subtitles.
  if (candidates.length === 0) return { ...subtitleOverlayConfig };
  if (candidates.length !== captions.length) return null;

  const configuredDuration = Number(subtitleOverlayConfig.durationInFrames);
  const captionDuration = Math.max(
    fps,
    ...captions.map((caption) => Math.ceil((caption.endMs / 1_000) * fps)),
  );
  const durationInFrames = Number.isFinite(configuredDuration) && configuredDuration >= captionDuration
    ? Math.round(configuredDuration)
    : captionDuration;
  let frameCursor = 0;
  const rawPopups: Array<Record<string, unknown> & { start: number; end: number }> = [];
  for (let index = 0; index < captions.length; index += 1) {
    const candidate = candidates[index];
    if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) return null;
    const caption = captions[index];
    const candidateRec = candidate as Record<string, unknown>;
    const popupSize = typeof candidateRec.size === "number" && Number.isFinite(candidateRec.size) && candidateRec.size > 0
      ? candidateRec.size
      : undefined;
    const shown = subtitleCardText(caption.text, popupSize, subtitleOverlayConfig.look);
    if (!shown.text) continue;
    const rawStart = Math.round((caption.startMs / 1_000) * fps);
    const rawEnd = Math.round((caption.endMs / 1_000) * fps);
    const start = Math.min(Math.max(frameCursor, rawStart), durationInFrames - 1);
    const end = Math.min(Math.max(rawEnd, start + 1), durationInFrames);
    frameCursor = end;
    rawPopups.push({
      ...candidateRec,
      source: undefined,
      ...shown,
      start,
      end,
      tag: caption.tag ?? (index === 0 ? "hook" : "body"),
    });
  }
  const keywordPopups = smoothFlashPopupTimings(rawPopups, durationInFrames, fps);
  return { ...subtitleOverlayConfig, durationInFrames, keywordPopups };
}

function alignBrollWindowsToKeywords(
  windows: BrollWindow[],
  units: OrchCaption[],
  keywords: string[],
  alternatives?: string[][],
): { windows: BrollWindow[]; units: OrchCaption[]; keywords: string[]; alternatives?: string[][] } {
  if (windows.length === 0 || keywords.length === windows.length) {
    return { windows, units, keywords, alternatives };
  }

  const alignedKeywords = windows.map((window, index) =>
    keywords[index]
      ?? (keywords.length > 0 ? keywords[index % keywords.length] : undefined)
      ?? units[index]?.text
      ?? window.text
      ?? "general lifestyle",
  );
  const alignedAlternatives = alternatives
    ? windows.map((_, index) =>
        alternatives[index]
          ?? (alternatives.length > 0 ? alternatives[index % alternatives.length] : undefined)
          ?? [alignedKeywords[index]],
      )
    : undefined;
  return {
    windows,
    units,
    keywords: alignedKeywords,
    alternatives: alignedAlternatives,
  };
}

/** The verification plus the captions it produced; only the evidence half is persisted.
 *  `SubtitleVerification` itself lives in `@/lib/mcp/video-job` next to the rest of the
 *  persisted job output, so readers get it typed instead of casting. */
type SubtitleAlignmentAttempt = SubtitleVerification & {
  partialRanges?: Array<{ startMs: number; endMs: number }>;
  capRes?: NonNullable<ReturnType<typeof captionsFromTtsTiming>>;
  speechCoverage?: SubtitleSpeechCoverage;
};

function subtitleVerificationEvidence(attempt: SubtitleAlignmentAttempt): SubtitleVerification {
  return {
    status: attempt.status,
    durationMs: attempt.durationMs,
    ttsCaptions: attempt.ttsCaptions,
    ...(attempt.acoustic ? { acoustic: attempt.acoustic } : {}),
    ...(attempt.code ? { code: attempt.code } : {}),
    ...(attempt.method ? { method: attempt.method } : {}),
    ...(attempt.partialCoveragePermille !== undefined
      ? { partialCoveragePermille: attempt.partialCoveragePermille } : {}),
    ...(attempt.similarityPermille !== undefined ? { similarityPermille: attempt.similarityPermille } : {}),
    ...(attempt.medianAbsStartDeltaMs !== undefined ? { medianAbsStartDeltaMs: attempt.medianAbsStartDeltaMs } : {}),
    ...(attempt.maxAbsStartDeltaMs !== undefined ? { maxAbsStartDeltaMs: attempt.maxAbsStartDeltaMs } : {}),
    ...(attempt.routeWarnings && attempt.routeWarnings.length > 0 ? { routeWarnings: attempt.routeWarnings } : {}),
  };
}

const SUBTITLE_VERIFY_BUDGET_DEFAULT_MS = 180_000;
const SUBTITLE_VERIFY_TIMED_OUT = Symbol("subtitle_verify_timed_out");

/**
 * Thai step-failure prefixes for the terminal `failJob` message on an *unknown* error —
 * one not already carrying deliberate, specific copy (AvatarProviderFailureError,
 * HeroVoiceProviderFailureError, SubtitleAlignmentFailureError, content preflight, the
 * `failJob(...)` early-return guards). Message form: `<prefix> (<code>): <scrubbed cause>`
 * — always carries a code, never the bare GENERIC_ERROR_COPY fallback on its own.
 * A phase with no entry here (e.g. "config", "startup") still gets the generic prefix below
 * — the code alone already tells you which phase failed.
 */
const STEP_ERROR_PREFIX: Record<string, string> = {
  tts: "สร้างเสียงไม่สำเร็จ",
  captions: "สร้างซับไม่สำเร็จ",
  keywords: "หา B-roll ไม่สำเร็จ",
  stock: "หา B-roll ไม่สำเร็จ",
  render: "เรนเดอร์ไม่สำเร็จ",
  avatar: "ประกอบ Avatar ไม่สำเร็จ",
  composite: "ประกอบ Avatar ไม่สำเร็จ",
  burn: "ส่งออกไม่สำเร็จ",
  save: "บันทึกวิดีโอไม่สำเร็จ",
};
const STEP_ERROR_PREFIX_DEFAULT = "เกิดข้อผิดพลาด";

/** Thai script block (U+0E00–U+0E7F) — a rough but sufficient "is this already Thai
 *  customer copy" signal for R31/R34 (see classifyUnknownStepFailure below). */
const THAI_CHARS_RE = /[฀-๿]/;

/** Diagnostic/technical shapes that disqualify a cause from being customer copy even when it
 *  carries Thai characters — a Prisma invocation echoing the user's own script is the case
 *  that motivated it. Same precedent (and mostly the same pattern) as the denylist
 *  `src/lib/customer-api-error.ts` applies at browser boundaries. */
const DIAGNOSTIC_TEXT_RE = /Prisma|ECONN|HTTP \d{3}|stack trace|\bat .+\(.+:\d+:\d+\)|invocation|\{"/i;

/**
 * R34 (review round 2, supersedes R31's origin-based rule): decide how an *unknown* step
 * failure's cause becomes the stored `VideoJob.errorMessage`. The decision is made on the
 * CONTENT of the cause, never on where it came from — a route envelope is no proof of
 * customer copy (an uncoded `apiError()` envelope carries the generic fallback, and a
 * Prisma invocation can echo the creator's own Thai script back at them).
 *
 * A cause is customer copy when it (a) contains Thai characters, (b) carries no diagnostic
 * shape, and (c) is not the generic `GENERIC_ERROR_COPY` fallback. Such a cause is stored
 * VERBATIM (scrubbed only; `failJob` already slices to 1000 chars), with `code` passed
 * alongside rather than baked into the text. Everything else gets
 * "<step prefix> (<code>): <scrubbed cause, ≤160 chars>" — and when the cause IS the generic
 * fallback it carries no information at all, so the message is just "<step prefix> (<code>)".
 * Exported and pure so it can be unit-tested directly as well as end-to-end.
 */
const ACOUSTIC_PROMOTE_MAX_UNCERTAIN_SPAN_MS = 2_500;
const ACOUSTIC_PROMOTE_MAX_SINGLE_SPAN_SHARE = 0.12;
const ACOUSTIC_PROMOTE_MAX_TOTAL_UNCERTAIN_SHARE = 0.15;

/**
 * HERO-155 / HERO-161: Promote an applied partial CTC clock to verified `forced_alignment`
 * ONLY when it verified at least `ACOUSTIC_PARTIAL_APPLY_MIN_VERIFIED_SHARE` (90%)
 * of the script's words AND every unverified span is strictly interior and tightly
 * bracketed (<= 2.5s and <= 12% of clip duration, with total uncertain duration <= 15%)
 * between verified CTC anchors. Lower-coverage, edge-unbounded, or long uncertain spans
 * retain `partial_forced_alignment` warning provenance.
 */
export function shouldPromoteAppliedAcousticPartial(
  evidence: {
    status: string;
    applied: boolean;
    verifiedWordCount?: number;
    totalWordCount?: number;
    uncertainRanges?: Array<{ startMs: number; endMs: number }>;
  },
  audioDurationMs: number,
): boolean {
  if (!evidence.applied || evidence.status !== "partial") return false;
  const verified = evidence.verifiedWordCount ?? 0;
  const total = evidence.totalWordCount ?? 0;
  if (total <= 0 || verified / total < ACOUSTIC_PARTIAL_APPLY_MIN_VERIFIED_SHARE) return false;
  const ranges = evidence.uncertainRanges ?? [];
  if (ranges.length === 0) return true;
  if (!Number.isFinite(audioDurationMs) || audioDurationMs <= 0) return false;
  const maxSingleSpanMs = Math.min(
    ACOUSTIC_PROMOTE_MAX_UNCERTAIN_SPAN_MS,
    audioDurationMs * ACOUSTIC_PROMOTE_MAX_SINGLE_SPAN_SHARE,
  );
  let totalUncertainMs = 0;
  for (const range of ranges) {
    const spanMs = range.endMs - range.startMs;
    if (
      !(range.startMs > 0)
      || !(range.endMs < audioDurationMs)
      || !(spanMs > 0)
      || spanMs > maxSingleSpanMs
    ) {
      return false;
    }
    totalUncertainMs += spanMs;
  }
  return totalUncertainMs <= audioDurationMs * ACOUSTIC_PROMOTE_MAX_TOTAL_UNCERTAIN_SHARE;
}

/**
 * HERO-161: Detect whether a Post-Phase durable export carries an intentional creator
 * caption text edit relative to the preview captions. Under ADR 0056, `output.subtitleQa`
 * still records `warning/text_mismatch` against the Narration Master, while telemetry tags
 * `creatorEdited: true` so daily clip quality audits do not misclassify creator edits as
 * platform subtitle-sync defects.
 */
export function isExportCreatorCaptionTextEdit(input: {
  sourceMode?: string | null;
  sourceTimingSource?: SubtitleTimingSource | null;
  subtitlesVisible: boolean;
  previewCaptions: ReadonlyArray<{ text: string }>;
  finalCaptions: ReadonlyArray<{ text: string }>;
  hasExplicitCaptionSource: boolean;
}): boolean {
  if (input.sourceMode === "upload" || input.sourceTimingSource === "upload_transcription") {
    return false;
  }
  if (!input.subtitlesVisible || !input.hasExplicitCaptionSource) {
    return false;
  }
  const finalJoined = input.finalCaptions.map((caption) => caption.text).join("");
  const previewJoined = input.previewCaptions.map((caption) => caption.text).join("");
  if (!finalJoined.trim() || !previewJoined.trim()) return false;
  const normalizeVisible = (value: string) => value.normalize("NFC").replace(/\s+/g, "");
  return normalizeVisible(finalJoined) !== normalizeVisible(previewJoined);
}

/**
 * HERO-155: Refine generic `<phase>_unknown` codes on burn/render failures when
 * the underlying cause carries a concrete infrastructure failure signature
 * (cancelled render, FFmpeg exit, missing base file/asset, timeout, disk/OOM,
 * poll failure, unsettled billing) instead of collapsing into `burn_unknown`.
 */
const MACHINE_ERROR_CODE_RE = /^[a-z][a-z0-9_]{2,63}$/;

export function classifyStepFailureCode(input: {
  phaseName: string;
  code: string;
  cause: string;
  detail?: string;
  bodyError?: string;
}): string {
  const { phaseName, code, cause, detail, bodyError } = input;
  if (code !== `${phaseName || "unknown"}_unknown`) return code;
  if (phaseName !== "burn" && phaseName !== "render") return code;

  // Preserve explicit snake_case machine codes placed in `body.error` by routes
  // whose HTTP contract uses `{ error: "broll_coverage_incomplete", ... }` without a
  // separate `code` field (e.g. BrollCoverageError, render_maintenance, invalid_logo_overlay).
  const candidateBodyCode = bodyError?.trim() ?? "";
  if (MACHINE_ERROR_CODE_RE.test(candidateBodyCode)) {
    return candidateBodyCode;
  }
  const candidateCauseCode = cause.trim();
  if (MACHINE_ERROR_CODE_RE.test(candidateCauseCode)) {
    return candidateCauseCode;
  }

  const combined = `${cause}\n${detail ?? ""}`;
  if (/\b(?:render\s+cancelled|got\s+cancelled|cancelSignal|superseded|cancelled\s+by\s+user|aborted)\b/i.test(combined)) {
    return `${phaseName}_cancelled`;
  }
  if (/stale\s+heartbeat|timed?\s*out|timeout|ETIMEDOUT|HeadersTimeoutError|BodyTimeoutError|AbortError|wallclock\s+cap/i.test(combined)) {
    return `${phaseName}_timeout`;
  }
  if (/Missing\s+[\w\s-]{1,24}\s+asset|Stock\s+file\s+missing|\bENOENT\b|No\s+such\s+file\s+or\s+directory|base\s+(?:video|file)\s+missing/i.test(combined)) {
    return phaseName === "burn" ? "burn_missing_base_file" : "render_missing_asset";
  }
  if (/\bffmpeg\b|\bffprobe\b|fast-burn\s+produced\s+empty\s+MP4|exited\s+with\s+(?:code|status|signal)/i.test(combined)) {
    return `${phaseName}_ffmpeg_failed`;
  }
  if (/\bENOSPC\b|no\s+space\s+left/i.test(combined)) {
    return `${phaseName}_disk_full`;
  }
  if (/\bENOMEM\b|out\s+of\s+memory|Allocation\s+failed/i.test(combined)) {
    return `${phaseName}_oom`;
  }
  if (/render\s+poll\s+failed/i.test(combined)) {
    return `${phaseName}_poll_failed`;
  }
  if (phaseName === "burn" && /ตรวจสอบการคิดนาที\/เครดิตไม่ผ่าน/.test(combined)) {
    return "burn_billing_unsettled";
  }
  if (phaseName === "burn" && /\b(?:ECONNREFUSED|ECONNRESET|EPIPE)\b|socket\s+hang\s+up|(?:HTTP|→)\s*5\d\d/i.test(combined)) {
    return "burn_upstream_unavailable";
  }
  return code;
}

export function classifyUnknownStepFailure(input: {
  phaseName: string;
  code: string;
  cause: string;
}): { code: string; message: string } {
  const causeIsCustomerCopy = THAI_CHARS_RE.test(input.cause)
    && !DIAGNOSTIC_TEXT_RE.test(input.cause)
    && input.cause.trim() !== GENERIC_ERROR_COPY;
  if (causeIsCustomerCopy) return { code: input.code, message: scrubSecrets(input.cause) };
  const prefix = STEP_ERROR_PREFIX[input.phaseName] ?? STEP_ERROR_PREFIX_DEFAULT;
  const detail = scrubSecrets(input.cause).trim();
  const suffix = detail && detail !== GENERIC_ERROR_COPY ? `: ${detail.slice(0, 160)}` : "";
  return { code: input.code, message: `${prefix} (${input.code})${suffix}` };
}

const SUBTITLE_VERIFY_BUDGET_FLOOR_MS = 45_000;

/** Wall-clock budget for the one alignment call. Read at call time, never cached, so the
 *  knob answers to the current environment. When `SUBTITLE_VERIFY_BUDGET_MS` is not set,
 *  scales cleanly with `audioDurationMs` (45s floor, 180s ceiling) so short/medium clips
 *  never stall for 3 minutes on remote alignment (HERO-190 / HERO-188). */
export function subtitleVerifyBudgetMs(audioDurationMs?: number): number {
  const raw = process.env.SUBTITLE_VERIFY_BUDGET_MS?.trim();
  if (raw) {
    const configured = Number(raw);
    if (Number.isFinite(configured) && configured > 0) return configured;
  }
  if (typeof audioDurationMs === "number" && Number.isFinite(audioDurationMs) && audioDurationMs > 0) {
    return Math.min(
      SUBTITLE_VERIFY_BUDGET_DEFAULT_MS,
      Math.max(SUBTITLE_VERIFY_BUDGET_FLOOR_MS, 20_000 + Math.ceil(audioDurationMs * 0.85)),
    );
  }
  return SUBTITLE_VERIFY_BUDGET_DEFAULT_MS;
}

/** How far the acoustic clock moved each card off the provider clock (same card count only). */
function startDeltaStats(
  captions: Array<{ startMs: number }>,
  ttsCaptions: Array<{ startMs: number }>,
): { medianAbsStartDeltaMs: number; maxAbsStartDeltaMs: number } | null {
  if (captions.length === 0 || captions.length !== ttsCaptions.length) return null;
  const deltas = captions
    .map((caption, index) => Math.abs(Math.round(caption.startMs - ttsCaptions[index].startMs)))
    .sort((a, b) => a - b);
  const middle = Math.floor(deltas.length / 2);
  return {
    medianAbsStartDeltaMs: deltas.length % 2 === 0
      ? Math.round((deltas[middle - 1] + deltas[middle]) / 2)
      : deltas[middle],
    maxAbsStartDeltaMs: deltas[deltas.length - 1],
  };
}

/**
 * ONE bounded acoustic alignment of the known narration against its own generated audio.
 *
 * Never throws, never retries, never causes provider spend. When it succeeds the caller
 * renders from this word timing (`forced_alignment`); on any other outcome the caller keeps
 * the provider's deterministic clock and this result is persisted as the reason why.
 */
export async function alignNarrationOnce(args: {
  caller: PipelineCaller;
  audioUrl: string;
  narrationText: string;
  maxCardChars: number;
  budgetMs: number;
  audioDurationMs: number;
  ttsCaptions: Array<{ startMs: number; endMs: number }>;
  /** The caption design the cards are for. Left out: the current word rules. */
  design?: { look?: unknown };
}): Promise<SubtitleAlignmentAttempt> {
  const startedAt = Date.now();
  const inLook = <T>(step: () => T): T => (args.design ? withLookText(args.design.look, step) : step());
  const ttsCaptions = args.ttsCaptions;
  const controller = new AbortController();
  const routeWorkMs = Math.max(
    1,
    args.budgetMs - Math.min(SUBTITLE_VERIFY_RESPONSE_MARGIN_MS, Math.max(0, args.budgetMs - 1)),
  );
  const routeDeadlineMs = startedAt + routeWorkMs;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const request = args.caller.post<{
      words?: Array<{ word: string; startMs: number; endMs: number }>;
      audioDurationMs?: number;
      speechCoverage?: SubtitleSpeechCoverage;
      /** ADR 0056: spans the route could not prove complete. It no longer refuses them. */
      warnings?: Array<{ code: string; fromMs?: number; toMs?: number }>;
    }>("/api/videos/transcribe", {
      audioUrl: args.audioUrl,
      scriptPrompt: args.narrationText.slice(0, 800),
      script: args.narrationText,
    }, { retries: 0, signal: controller.signal, deadlineMs: routeDeadlineMs });
    // Keep the late-rejection guard even with cooperative abort: a custom caller or proxy may
    // settle after the outer race. That must never become an unhandled worker rejection.
    request.catch(() => {});
    const response = await Promise.race([
      request,
      new Promise<typeof SUBTITLE_VERIFY_TIMED_OUT>((resolve) => {
        timer = setTimeout(() => {
          resolve(SUBTITLE_VERIFY_TIMED_OUT);
          controller.abort();
        }, args.budgetMs);
      }),
    ]);
    if (response === SUBTITLE_VERIFY_TIMED_OUT) {
      console.warn(
        `[mcp-worker] subtitle alignment exceeded ${args.budgetMs}ms — aborted, rendering on the provider clock`,
      );
      return { status: "timeout", durationMs: Date.now() - startedAt, ttsCaptions };
    }
    const routeWarnings = Array.isArray(response.warnings) ? response.warnings : [];
    const evidence = routeWarnings.length > 0 ? { routeWarnings } : {};
    // The route ships a partial transcript instead of refusing it (ADR 0056), so THIS caller
    // now owns the verdict its 422 used to carry: a drifted timeline, or one whose slice
    // budget was spent, must never become the render clock. Failing here is not a refusal —
    // the provider's deterministic clock renders, exactly as when alignment throws.
    const disqualifying = routeWarnings.find(
      (warning) => warning?.code === "transcribe_desynced" || warning?.code === "chunk_recovery_exhausted",
    );
    if (disqualifying) {
      console.warn(
        `[mcp-worker] subtitle alignment rejected by the transcribe route (${disqualifying.code}) — rendering on the provider clock`,
      );
      return { status: "failed", code: disqualifying.code, durationMs: Date.now() - startedAt, ttsCaptions, ...evidence };
    }
    // word_timing_incomplete arrives as words: [] — there is no acoustic clock to promote.
    // (transcribe_incomplete may proceed: speechCoverage carries the uncovered tail.)
    const responseWords = response.words ?? [];
    if (responseWords.length === 0) {
      return { status: "failed", code: "word_timing_incomplete", durationMs: Date.now() - startedAt, ttsCaptions, ...evidence };
    }
    const alignment = inLook(() => alignTranscriptWordsToSourceDetailed(args.narrationText, responseWords));
    if (alignment.status !== "aligned") {
      // HERO-13: one bad chunk of a multi-chunk transcript used to discard every
      // word the other chunks measured. Keep the measured part and span the rest
      // between it, exactly as the acoustic clock does, when enough of the script
      // is covered. Below the threshold this is null and the ladder is unchanged.
      const measuredWords = alignment.partialWords ?? [];
      const partial = measuredWords.length
        ? inLook(() => buildPartialAlignmentClock({
            fullText: args.narrationText,
            measuredWords,
            audioDurationMs: args.audioDurationMs,
          }))
        : null;
      const partialCaptions = partial
        ? inLook(() => buildCanonicalCaptionsFromAlignedWords(args.narrationText, partial.words, args.maxCardChars))
        : null;
      if (partial && partialCaptions?.length && hasPlausibleAlignedWordTiming(partial.words)) {
        // Group the spanned stretch into fewer, longer cards: an approximate
        // span read one short card at a time is what looks broken to a viewer.
        const captions = mergeUncertainCaptionCards(
          partialCaptions,
          partial.uncertainRanges,
          args.narrationText,
          args.maxCardChars,
        );
        return {
          status: "aligned",
          method: "partial",
          durationMs: Date.now() - startedAt,
          ttsCaptions,
          code: alignment.code,
          partialRanges: partial.uncertainRanges,
          partialCoveragePermille: Math.round(partial.coverage * 1_000),
          ...(startDeltaStats(captions, ttsCaptions) ?? {}),
          capRes: {
            captions,
            words: partial.words,
            audioDurationMs: Number(response.audioDurationMs) > 0
              ? Math.round(Number(response.audioDurationMs))
              : args.audioDurationMs,
            fullText: args.narrationText,
          },
          speechCoverage: response.speechCoverage,
          ...evidence,
        };
      }
      return { status: "failed", code: alignment.code, durationMs: Date.now() - startedAt, ttsCaptions, ...evidence };
    }
    // Reuse only proven word timestamps; every visible character still comes from the
    // canonical narration so ASR normalisation can never rewrite what the viewer reads.
    const captions = inLook(() => buildCanonicalCaptionsFromAlignedWords(args.narrationText, alignment.words, args.maxCardChars));
    if (!captions || captions.length === 0) {
      return {
        status: "failed",
        code: "canonical_caption_projection_failed",
        durationMs: Date.now() - startedAt,
        ttsCaptions,
        ...evidence,
      };
    }
    return {
      status: "aligned",
      method: alignment.method,
      similarityPermille: Math.round(alignment.similarity * 1_000),
      durationMs: Date.now() - startedAt,
      ttsCaptions,
      ...(startDeltaStats(captions, ttsCaptions) ?? { code: "card_count_mismatch" }),
      capRes: {
        captions,
        words: alignment.words,
        audioDurationMs: Number(response.audioDurationMs) > 0
          ? Math.round(Number(response.audioDurationMs))
          : args.audioDurationMs,
        fullText: args.narrationText,
      },
      speechCoverage: response.speechCoverage,
      ...evidence,
    };
  } catch (error) {
    return {
      status: "failed",
      code: pipelineFailureDetails(error)?.code ?? "transcribe_request_failed",
      durationMs: Date.now() - startedAt,
      ttsCaptions,
    };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function runOrchestrator(jobId: string, userId: string, deps: OrchestratorDeps = {}): Promise<void> {
  const caller = checkpointedBudgetCaller(userId, jobId, deps.caller ?? pipelineCaller(userId, jobId));
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const recordTelemetryEvent = deps.recordTelemetryEvent ?? recordServerTelemetryEvent;
  let baseReservationSettledThisRun = false;

  const refundBaseReservation = async (reason: string): Promise<boolean> => {
    if (baseReservationSettledThisRun) return true;
    // Tests and older embedded callers can provide the legacy seam. Production always
    // settles the exact RenderJob reservation so minutes/credits/clips are bucket-correct.
    if (deps.refundOneClip) {
      await deps.refundOneClip(userId);
      baseReservationSettledThisRun = true;
      return true;
    }

    let result;
    try {
      result = await refundVideoJobBaseReservation({
        videoJobId: jobId,
        userId,
        reason,
      });
    } catch (error) {
      emitTelemetry({
        name: "avatar_base_reservation_settlement",
        category: "error",
        source: "server",
        step: "avatar",
        status: "error",
        properties: { pipelineRunId, jobId, reason },
      });
      throw error;
    }
    emitTelemetry({
      name: "avatar_base_reservation_settlement",
      category: result.kind === "not_found" || result.kind === "ambiguous" || result.kind === "in_flight"
        ? "error"
        : "pipeline",
      source: "server",
      step: "avatar",
      status: result.kind,
      value: result.kind === "refunded" ? result.amount : null,
      properties: {
        pipelineRunId,
        jobId,
        reason,
        ...(result.kind === "refunded" ? { funding: result.funding } : {}),
      },
    });
    if (result.kind === "not_found" || result.kind === "ambiguous" || result.kind === "in_flight") {
      console.error(
        `[mcp-worker] job ${jobId} could not settle base reservation: ${result.kind} reason=${reason}`,
      );
    } else {
      baseReservationSettledThisRun = true;
    }
    return baseReservationSettledThisRun;
  };

  // P3: server-side stage telemetry — emitted from the worker so stage done/fail is
  // recorded even when no browser is attached (the web editor emits client-side and
  // loses events on tab-close). Maps worker phase → canonical insights step name.
  // Fire-and-forget + fail-open: telemetry must NEVER break the pipeline.
  const pipelineRunId = `mcp_${jobId}`;
  const STEP_TELEMETRY_NAME: Record<string, string> = {
    tts: "tts", captions: "captions", keywords: "keywords", stock: "fetchStock",
    config: "config", render: "render", avatar: "avatar", burn: "burnSubtitles",
  };
  const jobStartedAt = Date.now();
  let phaseName = "startup";
  let phaseStartedAt = jobStartedAt;
  const timings: Array<[string, number]> = [];
  function emitTelemetry(input: TelemetryInput) {
    void Promise.resolve()
      .then(() => recordTelemetryEvent(userId, input))
      .catch(() => {});
  }

  const renderReservationStages = new Set(["render", "avatar", "composite_queue", "composite", "burn"]);
  function emitBrollStockInventory(requestedWindowCount: number, results: unknown[]) {
    const assetKeys = results.map((result, index) => {
      if (!result || typeof result !== "object" || Array.isArray(result)) return `item:${index}`;
      const asset = result as Record<string, unknown>;
      return String(
        asset.pexelsId ?? asset.id ?? asset.localUrl ?? asset.videoUrl ?? asset.imageUrl ?? `item:${index}`,
      );
    });
    emitTelemetry({
      name: "broll_stock_inventory",
      category: "pipeline",
      source: "server",
      step: "fetchStock",
      status: "done",
      properties: {
        pipelineRunId,
        jobId,
        via: "mcp",
        requestedWindowCount,
        availableAssetCount: results.length,
        distinctAssetCount: new Set(assetKeys).size,
      },
    });
  }
  let stageProvider: string | undefined;
  let stageBrollSource: string | undefined;
  function emitStage(phase: string, status: "started" | "done" | "error", durationMs?: number, extra?: Record<string, unknown>) {
    const step = STEP_TELEMETRY_NAME[phase];
    if (!step) return; // skip startup and other non-pipeline phases
    emitTelemetry({
      name: status === "started" ? "pipeline_step_started" : status === "done" ? "pipeline_step_done" : "pipeline_step_error",
      category: status === "error" ? "error" : "pipeline",
      source: "server",
      step,
      status,
      durationMs: durationMs != null && durationMs >= 0 ? Math.round(durationMs) : null,
      properties: {
        pipelineRunId,
        jobId,
        via: "mcp",
        ...(stageProvider ? { provider: stageProvider } : {}),
        ...(stageBrollSource ? { brollSource: stageBrollSource } : {}),
        ...extra,
      },
    });
  }

  /**
   * Retry only the refunded Hero image batch. Keeping this loop at the stock
   * seam preserves the already-created TTS, captions and keyword plan; replaying
   * the whole VideoJob would repeat external voice work. A fresh provider-attempt
   * namespace prevents a failed/refunded AiGenerationJob from poisoning retry.
   */
  async function fetchStockWithHeroProviderRetry<T>(
    body: Record<string, unknown>,
    heroProviderMode: boolean,
    aiGenerationMode: boolean,
  ): Promise<T> {
    let completedRetries = 0;
    while (true) {
      try {
        return await caller.post<T>(
          "/api/videos/fetch-stock",
          {
            ...body,
            ...(heroProviderMode ? { heroProviderAttempt: completedRetries } : {}),
          },
          aiGenerationMode ? { retries: 0 } : undefined,
        );
      } catch (error) {
        const retry = heroProviderMode
          ? heroImageProviderRetryDirective(error, completedRetries)
          : null;
        if (!retry) throw error;

        emitTelemetry({
          name: "hero_ai_image_provider_retry_scheduled",
          category: "performance",
          source: "server",
          step: "fetchStock.heroAiImage",
          status: "waiting_provider",
          properties: {
            pipelineRunId,
            jobId,
            via: "mcp",
            provider: "runpod",
            code: retry.code,
            nextAttempt: retry.nextAttempt,
            retryAfterMs: retry.delayMs,
          },
        });
        await sleep(retry.delayMs);
        const current = await prisma.videoJob.findUnique({
          where: { id: jobId },
          select: { status: true },
        });
        if (current?.status === "canceled") throw new Error(VIDEO_JOB_CANCELED_ERROR);
        if (current?.status !== "processing") throw new Error("video_job_not_processing");
        completedRetries = retry.nextAttempt;
      }
    }
  }
  // step() logs the phase that just ended (worker log, for audits) + emits its `done`
  // telemetry, then advances and emits the new phase's `started`. Render/burn progress
  // callbacks keep calling setJobStep directly so they don't spam this.
  async function step(name: string, progress: number) {
    // Cooperative cancel (incident 07-03: kie runaway had no stop lever): the cancel
    // route marks processing jobs `canceled`; we honor it at every step boundary —
    // the current step finishes, nothing further starts, no failJob overwrite.
    const current = await prisma.videoJob.findUnique({
      where: { id: jobId },
      select: { status: true, currentStep: true },
    });
    if (current?.status === "canceled") throw new Error(VIDEO_JOB_CANCELED_ERROR);
    const now = Date.now();
    const ended = now - phaseStartedAt;
    timings.push([phaseName, ended]);
    console.log(`[mcp-worker] job ${jobId} step=${phaseName} ${(ended / 1000).toFixed(1)}s`);
    emitStage(phaseName, "done", ended);
    phaseName = name;
    phaseStartedAt = now;
    if (shouldEmitPipelineStepStarted(current?.currentStep, name)) {
      emitStage(name, "started");
    }
    await setJobStep(jobId, name, progress);
  }
  // Cancel mid-RENDER (QA 07-03 Flow 4.2): the render step is the only one whose cost is
  // already committed — /api/videos/render reserves minutes/credits at request time — and
  // it's the longest, so step-boundary checks alone let a canceled job render to completion
  // with the charge standing (never refunded; finishJob even flipped the job back to done).
  // Checked every poll tick: on cancel, kill the in-flight render via its cancel route —
  // the render route's own cancelled path refunds the reservation bucket-aware
  // (refundReservedClip) — then throw so the poll aborts and the job stops cleanly.
  const cancelInFlightRender = (renderJobId: string) => async () => {
    const cur = await prisma.videoJob.findUnique({ where: { id: jobId }, select: { status: true } });
    if (cur?.status !== "canceled") return;
    await caller.post(`/api/videos/render-cancel?jobId=${encodeURIComponent(renderJobId)}`, {}).catch(() => {});
    throw new Error(VIDEO_JOB_CANCELED_ERROR);
  };

  try {
    const job = await prisma.videoJob.findUnique({ where: { id: jobId } });
    if (!job) return;
    // defense-in-depth (IDOR guard) — T6: always carries a code so get_video_status never
    // surfaces a bare message with errorCode null.
    if (job.userId !== userId) { await failJob(jobId, { message: "forbidden: job/user mismatch", code: "job_owner_mismatch" }); return; }
    const input = JSON.parse(job.inputJson) as CreateInput;
    stageProvider = typeof input.voiceProvider === "string" && input.voiceProvider ? input.voiceProvider : undefined;
    stageBrollSource = typeof input.brollSource === "string" && input.brollSource ? input.brollSource : undefined;
    // T4: the fully resolved subtitle look + card length (web route resolved it once at
    // create time from explicit args → Brand Subtitle Style → DEFAULT_V2_SUB and
    // persisted it on the job; a pre-T4 job without `subtitleDesign` falls back to the
    // same default this job would have rendered with before). Read once, used by every
    // maxCardCharsFor(cardBudgetSize) call in the caption block below and by both burn
    // call sites — cards are cut once for the real size, and the burned overlay matches it.
    const { design: resolvedSubtitleDesign, cardLen: resolvedSubtitleCardLen } =
      resolvedMcpSubtitleDesignFromInput(input);
    const heroSubtitleDesign = v2SubConfigToHeroDesign(resolvedSubtitleDesign);
    const cardBudgetSize = resolvedSubtitleDesign.fontSize;
    /** Cards are cut by the word rules of the design they are for. */
    const inLook = <T>(step: () => T): T => withLookText(resolvedSubtitleDesign.look, step);
    // HERO-42: the customer asked for a video with no B-roll. Declared once here so
    // every stage below — window planning, keyword extraction, the provider call and
    // the preflight degrade path — reads the same decision.
    // Motion B-Roll (`motionThemeId`) also skips external keyword/stock calls and fills
    // every window procedurally from the script + Brand CI at the config stage.
    const motionThemeId = isMotionThemeId(input.motionThemeId) ? input.motionThemeId : undefined;
    // A job stored before looks were numbered gets the cards of that time, like its title and captions.
    const currentLook = isCurrentLook(input.look);
    const inJobLook = <T>(plan: () => T): T => withLookText(input.look, plan);
    const timeCards: typeof timeMotionWindows = (windows, ...spoken) =>
      currentLook ? timeMotionWindows(windows, ...spoken) : windows && [...windows];
    const motionStarter = Boolean(motionThemeId && input.styleCommunityWindowOverrides?.["0"]?.scope === "starter");
    // An untouched starter is the picture of the whole clip, not only of its first window.
    const wholeStarter = motionStarter && !input.storyBgVideos?.length && input.brollSource !== "external"
      ? wholeClipStarter(input.styleCommunityWindowOverrides) : null;
    const motionMascot = isMotionMascotId(input.motionMascot) ? input.motionMascot : undefined;
    // Motion scenes take the applied clip style's colours. An MCP job already sends them as
    // `brandPalette`; a job started on the website does not, so read the snapshot frozen at
    // apply time. Fail-open: no palette only means the theme's own colours.
    const motionSnapshot = job.projectId
      ? await prisma.editorProject.findFirst({
          where: { id: job.projectId, userId },
          select: { appliedStyleSnapshotJson: true },
        }).then(project => project?.appliedStyleSnapshotJson).catch(() => undefined)
      : undefined;
    const motionPalette = input.brandPalette?.length
      ? input.brandPalette
      : appliedClipStylePaletteFromJson(motionSnapshot) ?? undefined;
    const applied = parseAppliedStyleSnapshot(motionSnapshot);
    const motionRecipe = applied?.recipe;
    const clipStyleSlug = applied?.recipe.kind === "clip_style" ? applied.itemSlug : undefined;
    const directionFor = (text: string, fontFamily: string | undefined) => inJobLook(() => clipDirection({
      styleSlug: clipStyleSlug,
      templateId: input.templateSnapshot?.id ?? input.templateId,
      palette: motionPalette,
      lockPalette: Boolean(applied?.useBrandColorsOverride || (input.brandPalette?.length && motionRecipe?.kind !== "clip_style")),
      fontFamily: fontFamily ?? (motionRecipe?.kind === "clip_style" ? motionRecipe.subtitle.fontFamily : undefined),
      text,
      motionThemeId,
    }));
    const motionLayouts = motionRecipe?.kind === "clip_style" && motionRecipe.brollStrategy === "motion_heavy"
      ? motionRecipe.featuredMotionTemplateIds
      : undefined;
    const brollDisabled = input.stockSource === "none" || Boolean(motionThemeId);
    const persistedNarrationPlan = typeof input.script === "string"
      ? parseNarrationPlan(input.narrationPlan, input.script)
      : null;
    const narrationPlan = persistedNarrationPlan ?? (
      typeof input.script === "string" && input.script.trim()
        ? compileNarrationPlan(input.script)
        : null
    );
    if (narrationPlan && !persistedNarrationPlan) {
      input.narrationPlan = narrationPlan;
      const persisted = await prisma.videoJob.updateMany({
        where: { id: jobId, userId, status: "processing" },
        data: { inputJson: JSON.stringify(input) },
      });
      if (persisted.count !== 1) {
        const current = await prisma.videoJob.findUnique({ where: { id: jobId }, select: { status: true } });
        if (current?.status === "canceled") throw new Error(VIDEO_JOB_CANCELED_ERROR);
        throw new Error("video_job_not_processing");
      }
    }
    const narrationText = narrationPlan?.speechText ?? (typeof input.script === "string" ? input.script.trim() : "");
    const estimatedFullAvatarViolation = avatarFullDurationViolation({
      mode: input.avatarMode,
      durationSec: estimateClipSecV2(narrationText),
    });
    if (estimatedFullAvatarViolation) {
      throw new Error(`${estimatedFullAvatarViolation.message} — ${estimatedFullAvatarViolation.userAction}`);
    }
    const user = (await prisma.user.findUnique({ where: { id: userId } })) as User;
    const requestedProvider = resolveJobTtsProvider(input.voiceProvider, user.ttsProvider);
    if (requestedProvider === "omnivoice" && !isOmniVoiceUserAllowed(user)) {
      throw new Error("Hero Voice ยังไม่เปิดใช้งานสำหรับบัญชีนี้ กรุณาติดต่อทีมงานก่อนลองสร้างด้วย Hero Voice อีกครั้ง");
    }
    const provider = requestedProvider;
    // ADR 0057 / Task 5: one style system drives every B-roll source. The pinned
    // Style Pack's Stock Mood and Pacing are read ONCE per job from immutable
    // snapshots — the per-clip pinned Visual Context first, then the project's
    // Brand Revision recipe — and never re-resolved from the catalog (ADR 0005).
    //
    // The context column is re-read at resolve time, NOT taken from the `job`
    // row above: both paths pin the job's visual context after that read and
    // before the keyword step, so the row captured at job load is always the
    // pre-pin value. Both lookups fail open to "no mood" / "normal" pacing.
    const { resolveStockMood, resolvePacing } = createStylePackRenderResolver({
      projectVisualContextJson: async () => {
        const pinned = await prisma.videoJob.findFirst({
          where: { id: jobId, userId },
          select: { projectVisualContextJson: true },
        });
        return pinned?.projectVisualContextJson ?? job.projectVisualContextJson;
      },
      brandRevisionRecipeJson: async () => {
        if (!job.projectId) return null;
        const project = await prisma.editorProject.findFirst({
          where: { id: job.projectId, userId },
          select: { brandProfileRevision: { select: { visualRecipeJson: true } } },
        });
        return project?.brandProfileRevision?.visualRecipeJson ?? null;
      },
      // A clip style applied from the Style Community that pins no Style Pack still decides
      // this clip's stock mood and pacing, from the snapshot frozen at apply time.
      appliedStyleFacets: async () => {
        if (!job.projectId) return null;
        const project = await prisma.editorProject.findFirst({
          where: { id: job.projectId, userId },
          select: { appliedStyleSnapshotJson: true },
        });
        return appliedClipStyleRenderFacetsFromJson(project?.appliedStyleSnapshotJson);
      },
      templateSnapshotJson: async () => {
        if (input.templateSnapshot) {
          return JSON.stringify({ stylePack: input.templateSnapshot });
        }
        if (input.templateId && isActiveStylePackId(input.templateId)) {
          return JSON.stringify({ stylePack: stylePackSnapshotOf(stylePack(input.templateId)) });
        }
        return null;
      },
    }, {
      // Task 9: fired at most once per job, the first time the resolver above
      // finds a pinned pack (upload or script path — both share this one
      // resolver instance). Nothing fires when no pack is pinned.
      onPinned: (detail) => {
        emitTelemetry({
          name: "style_pack_pinned",
          source: "server",
          step: "render.pin",
          properties: {
            packId: detail.packId,
            version: detail.version,
            jobId,
            projectId: job.projectId ?? null,
            source: detail.source,
          },
        });
      },
    });
    let resumedHeroVoiceTts: HeroVoiceGenerationResult | null = null;
    let ttsStepAlreadyEntered = false;
    const jobWarnings: string[] = [];

    const heroVoiceCheckpointFor = (voiceJob: {
      id: string;
      createdAt: Date;
      kind: string;
      inputJson: string | null;
    }): HeroVoiceProviderCheckpointV1 => {
      const providerDeadlineAt = heroVoiceProviderDeadlineFromJob(voiceJob);
      if (!providerDeadlineAt) {
        throw new HeroVoiceProviderFailureError(
          "Hero Voice job ไม่มี provider deadline ที่บันทึกไว้",
          "OMNIVOICE_DEADLINE_MISSING",
        );
      }
      return {
        version: HERO_VOICE_PROVIDER_CHECKPOINT_VERSION,
        provider: "omnivoice",
        aiGenerationJobId: voiceJob.id,
        providerStartedAt: voiceJob.createdAt.toISOString(),
        providerDeadlineAt,
      };
    };

    const settleHeroVoiceJob = async (
      voiceJob: Awaited<ReturnType<typeof advanceHeroVoiceGeneration>>,
    ): Promise<HeroVoiceGenerationResult | null> => {
      if (voiceJob.status === "failed" || voiceJob.status === "canceled") {
        throw new HeroVoiceProviderFailureError(
          voiceJob.errorMessage ?? "Hero Voice สร้างเสียงไม่สำเร็จ",
          voiceJob.errorCode ?? "OMNIVOICE_PROVIDER_FAILED",
        );
      }
      if (voiceJob.status === "completed") {
        const result = heroVoiceResultFromJob(voiceJob);
        if (!result) {
          throw new HeroVoiceProviderFailureError(
            "Hero Voice สร้างเสียงเสร็จแต่ข้อมูลผลลัพธ์ไม่ครบ",
            "OMNIVOICE_RESULT_MISSING",
          );
        }
        return result;
      }

      const checkpoint = heroVoiceCheckpointFor(voiceJob);
      const nextPollAt = new Date(Date.now() + 5_000);
      const parked = await parkHeroVoiceProviderJob(jobId, checkpoint, nextPollAt);
      if (parked.count === 1) return null;
      const current = await prisma.videoJob.findUnique({ where: { id: jobId }, select: { status: true } });
      if (current?.status === "canceled") {
        await cancelHeroVoiceGeneration(userId, voiceJob.id).catch(() => {});
        throw new Error(VIDEO_JOB_CANCELED_ERROR);
      }
      throw new Error("video_job_not_processing");
    };

    const persistProviderCheckpoint = async (checkpoint: AvatarProviderCheckpointV1): Promise<boolean> => {
      const saved = await saveProviderCheckpoint(jobId, checkpoint);
      return saved.count === 1;
    };

    const advanceProvider = (
      checkpoint: AvatarProviderCheckpointV1,
      allowGenerate = false,
    ) => advanceAvatarProvider(checkpoint, {
      now: () => new Date(),
      allowGenerate,
      upload: (avatarId, audioUrl, routing) => uploadAvatarAudio(caller, avatarId, audioUrl, routing),
      generate: (avatarId, audioUrl, routing) => generateAvatarVideo(caller, avatarId, audioUrl, routing),
      poll: (providerVideoId, apiVersion) => pollAvatarOnce(caller, providerVideoId, apiVersion),
      composite: async (value) => {
        const introVideoUrl = value.avatar.introVideoUrl;
        if (!introVideoUrl) throw new Error("avatar checkpoint missing intro video URL");
        if (value.avatar.mode === "bookend-both" && !value.avatar.tailVideoUrl) {
          throw new Error("avatar checkpoint missing tail video URL");
        }
        return attemptAvatarComposite(caller, {
          videoJobId: jobId,
          baseUrl: value.baseUrl,
          avatarMode: value.avatar.mode,
          introSecs: value.avatar.introSecs,
          tailSecs: value.avatar.tailSecs,
          introVideoUrl,
          tailVideoUrl: value.avatar.tailVideoUrl,
          layout: value.avatar.layout,
        });
      },
      persist: persistProviderCheckpoint,
    });

    const finishPreparedAvatarJob = async (
      checkpoint: AvatarProviderCheckpointV1,
      compositeUrl: string,
    ): Promise<void> => {
      const avatarVideoUrl = checkpoint.avatar.introVideoUrl;
      if (!avatarVideoUrl) throw new Error("avatar checkpoint missing intro video URL");
      const captions: OrchCaption[] = checkpoint.captions.map((caption, index) => ({
        ...caption,
        tag: caption.tag ?? (index === 0 ? "hook" : "body"),
      }));
      const subtitleQa = validateSubtitleQuality({
        script: checkpoint.fullText,
        captions,
        audioDurationMs: checkpoint.audioDurationMs,
        timingSource: checkpoint.subtitleTimingSource ?? "tts_segment_timing",
        speechCoverage: checkpoint.speechCoverage,
        cardLineBudget: { mode: resolvedSubtitleCardLen, size: cardBudgetSize },
      });
      // The alignment already ran before the provider wait; the resume path only re-reports
      // it (ADR 0056) and replays the evidence the checkpoint carries.
      const subtitleVerification = checkpoint.subtitleVerification;
      if (subtitleQa.status !== "passed") {
        emitTelemetry({
          name: "subtitle_quality_report",
          category: subtitleQa.status === "failed" ? "error" : "pipeline",
          source: "server",
          step: "captions",
          status: subtitleQa.code,
          properties: {
            pipelineRunId,
            jobId,
            via: "mcp",
            provider,
            timingSource: subtitleQa.timingSource,
            resumedFrom: "avatar_checkpoint",
          },
        });
        // Same refusal as its two sibling sites, and the same typed error: a Blocking
        // Subtitle Code must land as `subtitle_alignment_<code>` here too, not as an
        // uncoded step failure just because this one is on the resume path.
        if (subtitleQualityShouldFailJob(subtitleQa)) {
          throw new SubtitleAlignmentFailureError(
            `ไม่มีข้อความซับสำหรับคลิปนี้ (${subtitleQa.code}) — กรุณาตรวจสคริปต์แล้วลองใหม่`,
            subtitleQa.code,
            provider,
          );
        }
      }

      if (input.previewMode) {
        const previewDuration = Date.now() - phaseStartedAt;
        timings.push([phaseName, previewDuration]);
        emitStage(phaseName, "done", previewDuration);
        const totalPreviewS = (Date.now() - jobStartedAt) / 1000;
        console.log(`[mcp-worker] job ${jobId} PREVIEW TIMINGS total=${totalPreviewS.toFixed(0)}s ${timings.map(([n, ms]) => `${n}=${(ms / 1000).toFixed(0)}s`).join(" ")} scenes=${captions.length} subMode=${resolvedSubtitleCardLen}`);
        await finishJob(jobId, {
          version: 2,
          mode: "preview",
          videoUrl: compositeUrl,
          subtitleQa,
          ...(jobWarnings.length > 0 ? { warnings: jobWarnings } : {}),
          subtitleEvidence: {
            captions,
            words: checkpoint.words,
            fullText: checkpoint.fullText,
            audioDurationMs: checkpoint.audioDurationMs,
            timingSource: checkpoint.subtitleTimingSource ?? "tts_segment_timing",
            speechCoverage: checkpoint.speechCoverage,
            ...(subtitleVerification ? { verification: subtitleVerification } : {}),
          },
          preview: {
            captions,
            config: checkpoint.baseConfig,
            voiceUrl: checkpoint.voiceUrl,
            voiceModel: galleryVoiceModelForInput(input, user, provider),
            audioDurationMs: checkpoint.audioDurationMs,
            speechCoverage: checkpoint.speechCoverage,
            avatarModel: checkpoint.avatar.id,
            avatarEngine: checkpoint.avatar.engine ?? "avatar_iii",
            avatarVideoUrl,
            avatarMode: checkpoint.avatar.mode,
            avatarIntroSecs: checkpoint.avatar.introSecs,
            avatarTailSecs: checkpoint.avatar.tailSecs,
            compositeBaseUrl: checkpoint.baseUrl,
            tailAvatarUrl: checkpoint.avatar.tailVideoUrl ?? null,
            words: checkpoint.words,
            fullText: checkpoint.fullText,
          },
        });
        // T8 (ADR 0063): an MCP chain preview hands off to its server-chained export only
        // AFTER the finish above committed. Never throws (a throw here would refund a done
        // preview); a lost enqueue is recovered by get_video_status / the watchdog.
        // T5 (G6): a Held Preview never chains.
        if (input.mcpChainExport === true && input.mcpHold !== true) {
          await enqueueMcpChainExportSafely({ previewJobId: jobId, userId });
        }
        return;
      }

      const created = await caller.post<{ id: string }>("/api/videos", {
        videoUrl: compositeUrl,
        audioUrl: checkpoint.voiceUrl,
        thumbnail: null,
        script: input.script.trim() || null,
        avatarModel: checkpoint.avatar.id,
        avatarVideoUrl,
        voiceModel: galleryVoiceModelForInput(input, user, provider),
        sceneCount: captions.length,
        renderConfig: checkpoint.baseConfig,
        status: "PROCESSING",
      });

      await step("burn", 88);
      const avatarHook = resolveInitialHeadlineHookFromJobInput(
        input as unknown as Record<string, unknown>,
        checkpoint.audioDurationMs,
        resolvedSubtitleDesign.verticalPos,
      );
      const avatarBgVideos = Array.isArray((checkpoint.baseConfig as { bgVideos?: unknown })?.bgVideos)
        ? ((checkpoint.baseConfig as { bgVideos: Array<{ start?: number; brollEnabled?: boolean; src?: string }> }).bgVideos)
        : [];
      const avatarSfxMode = effectiveSfxMode(input.sfxMode);
      const avatarSfxCues = avatarSfxMode === "subtle"
        ? planTransitionSfxCues({
            sfxMode: "subtle",
            hasOpeningHook: Boolean(avatarHook?.enabled && !avatarHook.startMs),
            headlineStartMs: avatarHook?.enabled ? avatarHook.startMs : undefined,
            brollStartTimesSec: avatarBgVideos
              .filter((v) => v && v.brollEnabled !== false && Boolean(v.src) && typeof v.start === "number")
              .map((v) => v.start as number),
            punchCueTimesSec: captions.filter((c) => c.tag === "hook").map((c) => c.startMs / 1000),
            totalDurationSec: checkpoint.audioDurationMs / 1000,
          })
        : undefined;
      const render = await caller.post<{ jobId: string }>("/api/videos/render", {
        subtitleOverlayConfig: {
          ...buildBurnConfig(
            compositeUrl,
            captions,
            checkpoint.audioDurationMs,
            heroSubtitleDesign,
            RENDER_FPS,
            avatarHook && titleForPreview(avatarHook, checkpoint.baseConfig, resolvedSubtitleDesign.verticalPos, captions, checkpoint.words as Array<{ startMs: number; endMs: number }>),
            avatarSfxMode,
            avatarSfxCues,
          ),
          ...(isCurrentLook(resolvedSubtitleDesign.look) ? motionCardsField(checkpoint.baseConfig, {
            presenter: {
              avatarMode: checkpoint.avatar.mode,
              avatarIntroSecs: checkpoint.avatar.introSecs,
              avatarTailSecs: checkpoint.avatar.tailSecs,
            },
          }) : {}),
        },
        parentJobId: jobId,
      });
      const burnedUrl = await pollRender(
        caller,
        render.jobId,
        (pct) => { void setJobStep(jobId, "burn", 88 + Math.round(pct * 0.1)).catch(() => {}); },
        { sleep, checkCanceled: cancelInFlightRender(render.jobId) },
      );

      const billingReceipt = process.env.RENDER_VIA_QUEUE === "1"
        ? await getVideoJobBillingReceipt({ videoJobId: jobId, userId })
        : null;
      if (billingReceipt && billingReceipt.status !== "settled") {
        throw new Error(`ตรวจสอบการคิดนาที/เครดิตไม่ผ่าน (${billingReceipt.code}) — ระบบหยุดก่อนส่งมอบงาน`);
      }
      await caller.patch(`/api/videos/${created.id}`, { videoUrl: burnedUrl, status: "COMPLETED" });

      const finalDuration = Date.now() - phaseStartedAt;
      timings.push([phaseName, finalDuration]);
      emitStage(phaseName, "done", finalDuration);
      const totalS = (Date.now() - jobStartedAt) / 1000;
      console.log(`[mcp-worker] job ${jobId} TIMINGS total=${totalS.toFixed(0)}s ${timings.map(([n, ms]) => `${n}=${(ms / 1000).toFixed(0)}s`).join(" ")} scenes=${captions.length} subMode=${resolvedSubtitleCardLen}`);
      await finishJob(jobId, {
        videoUrl: burnedUrl,
        videoId: created.id,
        subtitleQa,
        ...(jobWarnings.length > 0 ? { warnings: jobWarnings } : {}),
        subtitleEvidence: {
          captions,
          words: checkpoint.words,
          fullText: checkpoint.fullText,
          audioDurationMs: checkpoint.audioDurationMs,
          timingSource: checkpoint.subtitleTimingSource ?? "tts_segment_timing",
          speechCoverage: checkpoint.speechCoverage,
          ...(subtitleVerification ? { verification: subtitleVerification } : {}),
        },
        ...(billingReceipt ? { billingReceipt } : {}),
      });
    };

    const settleProviderAdvance = async (result: AvatarProviderAdvanceResult): Promise<void> => {
      if (result.kind === "failed") {
        if (result.message === "provider checkpoint guard rejected") {
          const current = await prisma.videoJob.findUnique({ where: { id: jobId }, select: { status: true } });
          if (current?.status === "canceled") throw new Error(VIDEO_JOB_CANCELED_ERROR);
        }
        let reservationRefundReason: string | undefined;
        if (result.outcome === "definitive") {
          const reason = `avatar-provider-${result.code ?? "rejected"}`;
          const settled = await refundBaseReservation(reason).catch((error) => {
            console.error(`[mcp-worker] job ${jobId} failed to refund base reservation`, error);
            return false;
          });
          if (!settled) reservationRefundReason = reason;
        }
        throw new AvatarProviderFailureError(result, reservationRefundReason);
      }
      if (result.kind === "ready") {
        await finishPreparedAvatarJob(result.checkpoint, result.compositeUrl);
        return;
      }

      const nowMs = Date.now();
      const delayMs = providerPollDelayMs(Date.parse(result.checkpoint.providerStartedAt), nowMs, result.retryAfterSec);
      const parked = await parkProviderJob(jobId, result.checkpoint, new Date(nowMs + delayMs));
      if (parked.count === 1) return;
      const current = await prisma.videoJob.findUnique({ where: { id: jobId }, select: { status: true } });
      if (current?.status === "canceled") throw new Error(VIDEO_JOB_CANCELED_ERROR);
      throw new Error("video_job_not_processing");
    };

    const rawProviderCheckpoint = job.providerCheckpointJson;
    const heroVoiceCheckpoint = parseHeroVoiceProviderCheckpoint(rawProviderCheckpoint);
    if (heroVoiceCheckpoint) {
      if (provider !== "omnivoice") {
        throw new HeroVoiceProviderFailureError(
          "งานนี้ถูกบันทึกให้ใช้ Hero Voice แต่ provider ของงานเปลี่ยนไป",
          "OMNIVOICE_PROVIDER_PIN_MISMATCH",
        );
      }
      await step("tts", 10);
      ttsStepAlreadyEntered = true;
      const voiceJob = await advanceHeroVoiceGeneration(userId, heroVoiceCheckpoint.aiGenerationJobId);
      resumedHeroVoiceTts = await settleHeroVoiceJob(voiceJob);
      if (!resumedHeroVoiceTts) return;
      const cleared = await clearProviderCheckpoint(jobId, rawProviderCheckpoint!);
      if (cleared.count !== 1) {
        const current = await prisma.videoJob.findUnique({ where: { id: jobId }, select: { status: true } });
        if (current?.status === "canceled") throw new Error(VIDEO_JOB_CANCELED_ERROR);
        throw new HeroVoiceProviderFailureError(
          "Hero Voice checkpoint เปลี่ยนก่อนบันทึกผลลัพธ์",
          "OMNIVOICE_CHECKPOINT_CONFLICT",
        );
      }
    }
    const providerCheckpoint = parseAvatarProviderCheckpoint(rawProviderCheckpoint);
    if (rawProviderCheckpoint && !providerCheckpoint && !heroVoiceCheckpoint) {
      throw new Error("invalid avatar provider checkpoint - manual recovery required");
    }
    if (providerCheckpoint) {
      await step(providerCheckpoint.phase === "composite" ? "composite" : "avatar", providerCheckpoint.phase === "composite" ? 86 : 84);
      await settleProviderAdvance(await advanceProvider(providerCheckpoint));
      return;
    }

    // Resolve BGM (path | track title | mood word like "ชิล"/"chill"/"ดราม่า") → a
    // real /music path. In chat the client usually sends a title or mood, not a path,
    // so without this the renderer gets <Audio src="Groove"> and crashes. Unresolvable
    // → fail fast with the mood menu; music-list fetch failure → drop bgm rather than
    // block the whole video over decorative music.
    if (input.bgmFile) {
      const rawBgm = input.bgmFile; // narrowed string — keep for the catch (input.bgmFile gets reassigned below)
      try {
        const lib = await caller.get<{ tracks?: { title: string; filename: string }[]; userTracks?: { title: string; filename: string }[] }>("/api/music");
        const bgmTracks = [
          ...(lib.tracks ?? []).map((t) => ({ title: t.title, bgmFile: `/music/${t.filename}` })),
          ...(lib.userTracks ?? []).map((t) => ({ title: t.title, bgmFile: `/api/music/${t.filename}` })),
        ];
        const res = resolveBgm(rawBgm, bgmTracks);
        if (res.kind === "resolved") input.bgmFile = res.bgmFile;
        else if (res.kind === "none") input.bgmFile = undefined;
        else { await failJob(jobId, { message: `เพลงประกอบ "${rawBgm}" ไม่พบในระบบ — เลือกแนวเพลง: ${moodMenu()}`, code: "bgm_not_found" }); return; }
      } catch {
        if (!rawBgm.startsWith("/")) input.bgmFile = undefined; // can't resolve a name without the list → drop, don't fail the video
      }
    }

    // ── EDITOR V2 FREE PER-WINDOW B-ROLL RE-RENDER (Phase 2, previewMode-only) ──
    // Reuse the SOURCE preview's captions/TTS/avatar; swap only the edited b-roll windows;
    // re-render the base for FREE (render route's server-trusted `rerenderOf` skip — never a
    // client flag). Subtitle timing is untouched: captions/voiceUrl/words/audioDurationMs are
    // copied through verbatim. MCP never sends this mode.
    if (input.mode === "broll-rerender") {
      if (!input.sourceJobId) { await failJob(jobId, "broll-rerender job missing sourceJobId"); return; }
      const src = await prisma.videoJob.findUnique({ where: { id: input.sourceJobId } });
      if (!src || src.userId !== userId) { await failJob(jobId, "ไม่พบวิดีโอต้นฉบับ หรือไม่มีสิทธิ์เข้าถึง"); return; } // IDOR guard
      const parsed = parseVideoJobOutput(src.outputJson);
      const preview = parsed?.preview;
      const srcBgVideos = (preview?.config as Record<string, unknown> | undefined)?.bgVideos;
      if (!preview || !Array.isArray(srcBgVideos)) { await failJob(jobId, "วิดีโอต้นฉบับไม่มีข้อมูล b-roll ที่แก้ไขได้"); return; }

      // Re-validate the edits server-side (defense-in-depth; the jobs route already validated).
      const requestRes = validateBrollRerenderRequest(input.windowEdits, input.brollTransition, input.punchZoom);
      if ("error" in requestRes) { await failJob(jobId, requestRes.error); return; }
      const externalEditRefusal = await validateExternalWindowEdits(userId, src.id, requestRes.windowEdits);
      if (externalEditRefusal) {
        await failJob(jobId, { code: externalEditRefusal.error, message: `${externalEditRefusal.message} — ${externalEditRefusal.next}` });
        return;
      }
      const editsRes = requestRes.windowEdits;
      if (await windowWithUnknownFile(userId, src.id, editsRes) !== null) {
        await failJob(jobId, { code: "invalid_window_media", message: UNKNOWN_WINDOW_FILE_MESSAGE });
        return;
      }
      const structural = editsRes.some(e => e.removed || e.splitFrom !== undefined);
      const restoring = editsRes.some(e => e.src) && srcBgVideos.some(w => w?.originalIndex !== undefined);
      const movement = editsRes.some(e => e.movement);
      const first = src.projectId && (structural || restoring || movement) ? await firstCreateJob(userId, src.projectId, src.id) : null;
      if (movement) {
        const { movementsAllowed } = await import("../broll-movement.server");
        if (!await movementsAllowed(userId, preview, first?.preview ?? null, editsRes)) {
          await failJob(jobId, { code: "invalid_edits", message: "ช่วงนี้ใช้การขยับภาพไม่ได้" });
          return;
        }
      }
      const firstConfig = first?.preview?.config as { bgVideos?: Record<string, unknown>[] } | undefined;
      const mergeRes = mergeWindowEdits(srcBgVideos, editsRes, firstConfig?.bgVideos);
      if ("error" in mergeRes) { await failJob(jobId, mergeRes.error); return; }

      if (mergeRes.layout) {
        // A later render may have no presenter ranges left. Keep the actual beat identity,
        // including a presenter with no beat, before changing those ranges.
        const source = first ? {
          ...cutawayTimelineSourceFromJob({ inputJson: first.inputJson }),
          cutawayPersonRanges: first.preview?.cutawayPersonRanges,
        } : null;
        const current = cutawayTimelineSourceFromJob(src);
        mergeRes.layout.forEach(({ baseIndex, originalIndex }, i) => {
          const beat = source ? sceneRerollBeatTarget(originalIndex, source) : sceneRerollBeatTarget(baseIndex, current);
          mergeRes.bgVideos[i].originalBeat = beat.kind === "presenter" ? null : beat.visualBeatSequence;
        });
      }

      // New base config: source preview config with merged b-roll, no keyword popups (base render).
      // HERO-156: Clear inherited AutoMix pacing bounds on explicit user B-roll edits so
      // customer-adjusted cut points and uploaded clips are never split or rebalanced.
      const rrBaseConfig: Record<string, unknown> = {
        ...(preview.config as Record<string, unknown>),
        bgVideos: retimeMotionWindows(mergeRes.bgVideos, preview.words, preview.captions),
        keywordPopups: [] as unknown[],
        // EP5 #11: a new project default lives in the base config, so every later re-render
        // and export (which burns onto this base) keeps it. Absent = the source's own value.
        ...(requestRes.brollTransition ? { brollTransition: requestRes.brollTransition } : {}),
        ...(typeof requestRes.punchZoom === "boolean" ? { punchZoom: requestRes.punchZoom } : {}),
      };
      delete rrBaseConfig.brollPacingWindow;

      await step("render", 40);
      const rr = await caller.post<{ jobId: string }>("/api/videos/render", {
        shortVideoConfig: rrBaseConfig, fps: RENDER_FPS, jpegQuality: RENDER_JPEG_QUALITY,
        rerenderOf: { sourceJobId: input.sourceJobId },
        parentJobId: jobId,
      });
      const rrNewBase = await pollRender(caller, rr.jobId, (pct) => { void setJobStep(jobId, "render", 40 + Math.round(pct * 0.3)).catch(() => {}); }, { sleep, checkCanceled: cancelInFlightRender(rr.jobId) });

      // Re-composite with the SAME stored avatar/uploaded clip assets (no HeyGen call).
      let rrFinalUrl = rrNewBase;
      let rrCompositeBaseUrl: string | null = preview.compositeBaseUrl ?? null;
      let rrCutawayPersonRanges = preview.cutawayPersonRanges;
      const rrHasAvatar = !!(preview.avatarModel && preview.avatarModel !== "none" && preview.avatarVideoUrl);
      if (rrHasAvatar) {
        const heygenModes = new Set(["full", "bookend", "bookend-both"]);
        const rrAvatarTiming = preview.avatarMode;
        const rrIsCutaway = preview.avatarModel === "upload-cutaway";

        if (rrIsCutaway) {
          // Uploaded clip is a full-frame speaker layer, not chromakey footage. Visibility edits
          // control personRanges: B-roll OFF reveals the original uploaded clip; B-roll ON removes
          // that overlay for the exact fixed window.
          //
          // The baseline is NEVER guessed from the merged segments: new previews persist
          // `cutawayPersonRanges`, legacy ones replay the creation formula (same captions, same
          // window cadence / targetClipCount) so "swap one clip" can't reshuffle person ↔ B-roll
          // across the whole video.
          let rrBasePersonRanges: { start: number; end: number }[];
          if (Array.isArray(preview.cutawayPersonRanges)) {
            rrBasePersonRanges = preview.cutawayPersonRanges;
          } else {
            const rrSourceInput = parseCreateInput(src.inputJson);
            rrBasePersonRanges = reconstructCutawayPersonRanges({
              captions: preview.captions,
              audioDurationMs: preview.audioDurationMs,
              windowSec: Number(process.env.NEXT_PUBLIC_BROLL_WINDOW_SEC) || 4,
              targetClipCount: rrSourceInput?.targetClipCount,
            });
            if (rrBasePersonRanges.length === 0) {
              // No captions to replay => the original layout is unknowable. Fail closed instead
              // of shipping a video whose person/B-roll spans are a guess.
              await failJob(jobId, "ข้อมูลช่วงคนพูดของวิดีโอต้นฉบับไม่ครบ — ปรับ B-roll ไม่ได้");
              return;
            }
          }

          const rrDecision = planCutawayRecomposite(
            mergeRes.bgVideos,
            rrBasePersonRanges,
            (mergeRes.layout?.map(row => srcBgVideos[row.baseIndex]) ?? srcBgVideos) as CutawayBrollSegment[],
          );
          rrCutawayPersonRanges = rrDecision.personRanges;
          if (rrDecision.skipComposite) {
            // Every window shows B-roll => there is no speaker overlay left. Compositing would
            // hand ffmpeg an empty `enable=` expression, which draws the uploaded clip over the
            // WHOLE video (the exact opposite of the edit). The base render already carries the
            // clip's own audio (config.voiceFile = the uploaded clip), so it IS the final video.
            rrFinalUrl = rrNewBase;
            rrCompositeBaseUrl = null;
          } else {
            await step("composite", 80);
            const rrPunchZoomCuesSec = Array.isArray(rrBaseConfig.punchZoomCuesSec)
              ? (rrBaseConfig.punchZoomCuesSec as unknown[]).filter(
                  (n): n is number => typeof n === "number" && Number.isFinite(n),
                )
              : preview.captions
                  .filter((c, i, arr) => i > 0 && c.startMs - arr[i - 1]!.endMs >= 240)
                  .map((c) => Number((c.startMs / 1000).toFixed(3)));
            const rrHasBaseAudioOverlay =
              (typeof rrBaseConfig.bgmFile === "string" && rrBaseConfig.bgmFile.length > 0)
              || rrBaseConfig.sfxMode === "subtle";
            const rrDissolveLeadInSec = rrBaseConfig.brollTransition === "cut" ? 0 : 8 / 30;
            const rrSplitIntro = planSplitIntro(
              rrBaseConfig.splitScreenNews === true, mergeRes.bgVideos, rrCutawayPersonRanges,
              preview.avatarVideoUrl ?? "", rrDissolveLeadInSec,
            );
            const rrComp = await caller.post<{ videoUrl: string }>("/api/heygen/composite", {
              avatarVideoUrl: preview.avatarVideoUrl,
              bgVideoUrl: rrNewBase,
              mode: "cutaway",
              personRanges: rrCutawayPersonRanges,
              cutawayAudioFromBackground: rrHasBaseAudioOverlay,
              cutawayDissolveLeadInSec: rrDissolveLeadInSec,
              ...(rrSplitIntro ? { cutawaySplitIntro: rrSplitIntro } : {}),
              ...(rrBaseConfig.punchZoom === true
                ? { punchZoom: true, punchZoomCuesSec: rrPunchZoomCuesSec }
                : {}),
            }, { retries: 0 });
            rrFinalUrl = rrComp.videoUrl;
            rrCompositeBaseUrl = null;
          }
        } else {
          // AI Avatar: free chromakey re-composite, identical to AvatarAdjustOverlay.apply().
          if (!rrAvatarTiming || !heygenModes.has(rrAvatarTiming)) {
            await failJob(jobId, "ข้อมูลโหมด Avatar ไม่ครบ — ปรับ B-roll ไม่ได้");
            return;
          }
          if (rrAvatarTiming === "bookend-both" && !preview.tailAvatarUrl) {
            await failJob(jobId, "ข้อมูลอวตารท้ายคลิปไม่ครบ — ปรับ b-roll ไม่ได้"); return;
          }
          await step("avatar", 80);
          const rrLayout = resolveAvatarLayout({}, await getAvatarPreset(userId, preview.avatarModel!));
          const rrComp = await caller.post<{ videoUrl: string }>("/api/heygen/composite", {
            avatarVideoUrl: preview.avatarVideoUrl,
            ...(preview.tailAvatarUrl ? { tailAvatarVideoUrl: preview.tailAvatarUrl } : {}),
            bgVideoUrl: rrNewBase,
            mode: "chromakey",
            avatarTiming: rrAvatarTiming,
            avatarBookendSecs: preview.avatarIntroSecs ?? 5,
            avatarTailSecs: preview.avatarTailSecs ?? 5,
            avatarLayout: rrLayout,
            seatPresenter: true,
          }, { retries: 0 });
          rrFinalUrl = rrComp.videoUrl;
          rrCompositeBaseUrl = rrNewBase;
        }
      }

      // flush final phase + one-line log
      const rrDuration = Date.now() - phaseStartedAt;
      timings.push([phaseName, rrDuration]);
      emitStage(phaseName, "done", rrDuration);
      console.log(`[mcp-worker] job ${jobId} BROLL-RERENDER total=${((Date.now() - jobStartedAt) / 1000).toFixed(0)}s edits=${editsRes.length} avatar=${rrHasAvatar}`);

      // Preview payload = SOURCE preview copied verbatim (captions/voiceUrl/words/audioDurationMs
      // /avatar* unchanged — subtitle invariant) with config + videoUrl + compositeBaseUrl updated.
      const preparedSceneRerollPromotions = await prepareAppliedSceneRerollAssets({
        userId,
        sourceVideoJobId: src.id,
        edits: editsRes,
      });
      const rrCompletion = await finishJobWithTransition(jobId, {
        version: 2,
        mode: "preview",
        videoUrl: rrFinalUrl,
        // This derivative changes only visual windows. Keep the source's proven
        // subtitle release decision and acoustic evidence so Export does not
        // misclassify an upload preview as legacy and attempt to realign it.
        ...(parsed.subtitleQa ? { subtitleQa: parsed.subtitleQa } : {}),
        ...(parsed.subtitleEvidence ? { subtitleEvidence: parsed.subtitleEvidence } : {}),
        preview: {
          ...preview,
          config: rrBaseConfig,
          compositeBaseUrl: rrCompositeBaseUrl,
          ...(rrCutawayPersonRanges ? { cutawayPersonRanges: rrCutawayPersonRanges } : {}),
        },
      }, {
        onTransition: async ({ tx, job: completedJob }) => {
          await commitAppliedSceneRerollAssetsInTransaction(tx, {
            appliedVideoJobId: completedJob.id,
            sourceVideoJobId: src.id,
            promotions: preparedSceneRerollPromotions,
          });
          if (src.projectId && input.webPendingEditRevision !== undefined) {
            await rebaseWebPendingMedia(tx, { userId, projectId: src.projectId, sourceJobId: src.id,
              jobId: completedJob.id, revision: input.webPendingEditRevision,
              layout: mergeRes.layout, indices: editsRes.map(e => e.index), transitionApplied: !!requestRes.brollTransition,
              punchZoomApplied: typeof requestRes.punchZoom === "boolean" });
          }
        },
      });
      if (
        rrCompletion.transitioned
        && rrCompletion.job.status === "done"
        && input.mcpExportAfterRerender === true
      ) {
        // T13: AFTER the finish committed (never inside onTransition). Never throws; a lost
        // hop is recovered by the watchdog sweep and by get_video_status / export_video.
        await continueMcpRerenderChainSafely({ userId, rerenderJobId: jobId });
      }
      if (
        rrCompletion.transitioned
        && rrCompletion.job.status === "done"
        && src.projectId
        && src.projectVisualContextJson
      ) {
        // Task 9 (Telemetry, fix-up): ONE entitlement read for the whole batch —
        // admin health gates per-pack acceptance on this cohort, and resolving
        // it per rejected scene re-read the same row once per scene. Guarded on
        // its own: this runs after the re-render already reached `done`, so a
        // transient DB failure degrades the cohort to null, never the job.
        const rejectionCohort = await resolveBrandVisualAccessByUserId(user)
          .then((access) => access.cohort)
          .catch(() => null);
        await Promise.all(editsRes.map(async (edit) => {
          const reason: FirstPassVisualRejectionReason | null =
            firstPassVisualRejectionReasonForWindow(srcBgVideos[edit.splitFrom ?? edit.index], edit);
          if (!reason) return;
          await recordFirstPassVisualRejection(userId, {
            actor: user,
            projectId: src.projectId!,
            videoJobId: src.id,
            sceneIndex: srcBgVideos[edit.splitFrom ?? edit.index]?.originalIndex ?? edit.splitFrom ?? edit.index,
            reason,
            projectVisualContextJson: src.projectVisualContextJson,
            cohort: rejectionCohort,
          });
        })).catch((error) => {
          console.error("[mcp-worker] first-pass visual rejection telemetry failed:", error);
        });
      }
      return;
    }

    // ── EDITOR V2 DURABLE EXPORT ───────────────────────────────────────────────
    // Final subtitle burn + Gallery save must be server-owned. If the user switches to
    // another project, closes the tab, or refreshes, this job keeps running and the
    // project can later resume from activeExportJobId.
    if (input.mode === "export") {
      // R-T8-1: P1 makes this path MCP-reachable (the server-chained export), so every
      // refusal carries an explicit code. Codes + copy are the jobs route's own export-branch
      // vocabulary (src/app/api/videos/jobs/route.ts); the Thai messages already here stay.
      if (!input.sourceJobId) {
        await failJob(jobId, { message: "ไม่พบวิดีโอต้นฉบับ", code: "invalid_source" });
        return;
      }
      if (!input.subtitleOverlayConfig || typeof input.subtitleOverlayConfig !== "object") {
        await failJob(jobId, { message: "ข้อมูลซับสำหรับส่งออกไม่ถูกต้อง", code: "invalid_export" });
        return;
      }
      const src = await prisma.videoJob.findUnique({ where: { id: input.sourceJobId } });
      if (!src || src.userId !== userId) {
        await failJob(jobId, { message: "ไม่พบวิดีโอต้นฉบับ หรือไม่มีสิทธิ์เข้าถึง", code: "source_not_found" });
        return;
      }
      if (src.status !== "done") {
        await failJob(jobId, { message: "วิดีโอต้นฉบับยังไม่พร้อมสำหรับส่งออก", code: "source_not_ready" });
        return;
      }
      const parsed = parseVideoJobOutput(src.outputJson);
      const preview = parsed?.preview;
      if (!preview) {
        await failJob(jobId, { message: "วิดีโอต้นฉบับไม่มีข้อมูลสำหรับส่งออก", code: "source_not_exportable" });
        return;
      }
      const requiredRefusal = await validateExternalMediaExport({ userId, sourceJobId: src.id, checkPending: false });
      if (requiredRefusal) {
        await failJob(jobId, { code: requiredRefusal.error, message: `${requiredRefusal.message} — ${requiredRefusal.next}` });
        return;
      }
      const sourceSubtitleQa = parsed?.subtitleQa;
      const sourceInput = parseCreateInput(src.inputJson);
      const overlayPopups = Array.isArray(input.subtitleOverlayConfig.keywordPopups)
        ? input.subtitleOverlayConfig.keywordPopups
        : [];
      const subtitlesVisible = overlayPopups.length > 0;
      let finalCaptions: OrchCaption[];
      if (!subtitlesVisible) {
        finalCaptions = preview.captions.map((caption, index) => ({
          ...caption,
          tag: caption.tag === "hook" || caption.tag === "cta" ? caption.tag : (index === 0 ? "hook" : "body"),
        }));
      } else if (input.editSnapshot?.captions?.length) {
        finalCaptions = input.editSnapshot.captions.map((caption, index) => ({
          ...caption,
          tag: caption.tag === "hook" || caption.tag === "cta" ? caption.tag : (index === 0 ? "hook" : "body"),
        }));
      } else {
        finalCaptions = overlayPopups.flatMap((candidate, index) => {
          if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) return [];
          const popup = candidate as Record<string, unknown>;
          const text = typeof popup.text === "string" ? popup.text.trim() : "";
          const startFrame = Number(popup.start);
          const endFrame = Number(popup.end);
          if (!text || !Number.isFinite(startFrame) || !Number.isFinite(endFrame)) return [];
          return [{
            text,
            startMs: Math.round((startFrame / RENDER_FPS) * 1_000),
            endMs: Math.round((endFrame / RENDER_FPS) * 1_000),
            tag: index === 0 ? "hook" as const : "body" as const,
          }];
        });
      }
      const canonicalScript = sourceInput?.mode === "upload" || sourceSubtitleQa?.timingSource === "upload_transcription"
        ? finalCaptions.map((caption) => caption.text).join("")
        : preview.fullText?.trim() || sourceInput?.script?.trim() || "";
      const exportCreatorEdited = isExportCreatorCaptionTextEdit({
        sourceMode: sourceInput?.mode,
        sourceTimingSource: sourceSubtitleQa?.timingSource,
        subtitlesVisible,
        previewCaptions: preview.captions,
        finalCaptions,
        hasExplicitCaptionSource: Boolean(input.editSnapshot?.captions?.length) || overlayPopups.length > 0,
      });
      const exportTimingSource: SubtitleTimingSource = sourceSubtitleQa?.timingSource
        ?? (sourceInput?.mode === "upload" ? "upload_transcription" : "tts_segment_timing");
      const exportWords = preview.words ?? [];
      const exportAudioDurationMs = preview.audioDurationMs;
      let exportSpeechCoverage = preview.speechCoverage ?? sourceSubtitleQa?.speechCoverage;
      if (!exportSpeechCoverage && exportTimingSource === "upload_transcription") {
        const spokenEndMs = finalCaptions.reduce((max, caption) => Math.max(max, caption.endMs), 0);
        if (spokenEndMs > 0) {
          // Backward compatibility for previews created before silence-analysis
          // evidence was persisted. Upload captions themselves are acoustic;
          // word-level regrouping remains optional.
          exportSpeechCoverage = { source: "upload_transcription", spokenEndMs };
        }
      }
      let exportOverlayConfig = input.subtitleOverlayConfig;
      // ADR 0056: Export never re-aligns and never refuses a creator's edit. Timing is
      // repaired deterministically (blank cards dropped, cards clamped inside the audio);
      // everything else is reported with the job.
      const repairedExport = repairCaptionTiming(finalCaptions, exportAudioDurationMs ?? 0);
      finalCaptions = repairedExport.captions;
      // A card with no text is never burned — on every export, whichever route produced the
      // caption list. Empty popups are removed by their own emptiness, never by index, so
      // each surviving card keeps its own per-card style.
      const visiblePopups = overlayPopups.filter((candidate) =>
        !!candidate
        && typeof candidate === "object"
        && !Array.isArray(candidate)
        && typeof (candidate as { text?: unknown }).text === "string"
        && (candidate as { text: string }).text.trim().length > 0);
      if (visiblePopups.length !== overlayPopups.length) {
        exportOverlayConfig = { ...exportOverlayConfig, keywordPopups: visiblePopups };
      }
      // True when the burned track and the reported captions describe the same timeline:
      // either the projection was applied, or repair changed nothing so none was needed.
      let overlayRetimed = true;
      if (repairedExport.repaired) {
        const retimedOverlay = retimeSubtitleOverlayConfig(exportOverlayConfig, finalCaptions);
        overlayRetimed = retimedOverlay !== null;
        if (retimedOverlay) exportOverlayConfig = retimedOverlay;
      }
      // T3 fix round 1: what is actually burned is the creator's post-phase edit
      // (input.editSnapshot.subtitleConfig.fontSize / .cardLen — PostPhaseMobile.tsx's
      // subtitle-size slider, buildV2BurnConfig's `size: cfg.fontSize`), not the SOURCE
      // (preview) job's resolved design — that design is only correct for an UNEDITED
      // export. resolveExportCardLineBudget prefers editSnapshot per field, falling back
      // to the same T4 helper every other call site uses (which itself falls back to
      // DEFAULT_V2_SUB for a legacy/no-design source).
      const exportCardLineBudget = resolveExportCardLineBudget(sourceInput, input.editSnapshot);
      const exportSubtitleQa = validateSubtitleQuality({
        script: canonicalScript,
        captions: finalCaptions,
        audioDurationMs: exportAudioDurationMs,
        timingSource: exportTimingSource,
        speechCoverage: exportSpeechCoverage,
        acousticWords: subtitlesVisible && !exportCreatorEdited && parsed?.subtitleEvidence?.verification?.acoustic?.applied
          ? exportWords : undefined,
        cardLineBudget: exportCardLineBudget,
      });
      if (exportSubtitleQa.status !== "passed") {
        emitTelemetry({
          name: "subtitle_quality_report",
          category: exportSubtitleQa.status === "failed" ? "error" : "pipeline",
          source: "server",
          step: "burn",
          status: exportSubtitleQa.code,
          properties: {
            pipelineRunId,
            jobId,
            via: "mcp",
            mode: "export",
            creatorEdited: exportCreatorEdited,
            timingSource: exportTimingSource,
            repaired: repairedExport.repaired,
            dropped: repairedExport.dropped,
            overlayRetimed,
          },
        });
        // Only "nothing to show" stops an export.
        if (subtitleQualityShouldFailJob(exportSubtitleQa)) {
          throw new SubtitleAlignmentFailureError(
            "ไม่มีข้อความซับให้ส่งออก — เปิดชั้นซับหรือเพิ่มข้อความอย่างน้อย 1 กล่องก่อนส่งออก",
            exportSubtitleQa.code,
            sourceInput?.voiceProvider,
          );
        }
      }
      const voiceModel = await resolveExportGalleryVoiceModel(src, userId, user);
      // Read from the video that is burned, never from the client.
      const withPresenter = exportOverlayConfig.videoUrl !== preview.compositeBaseUrl;
      // Captions without `look` never make room for a card, so their overlay stays as it was.
      const { motionCards, presenterTurns } = isCurrentLook(exportOverlayConfig.look)
        ? motionCardsField(preview.config, { presenter: withPresenter ? preview : null }) : {};
      exportOverlayConfig = { ...exportOverlayConfig, motionCards, presenterTurns };

      await step("burn", 20);
      const durableBurn = await prisma.renderJob.findFirst({
        where: {
          parentJobId: jobId,
          userId,
          type: "BURN",
          status: { in: ["QUEUED", "RUNNING", "DONE"] },
        },
        orderBy: { createdAt: "desc" },
        select: { id: true, status: true, videoUrl: true },
      });
      let burnedUrl: string;
      if (durableBurn?.status === "DONE" && durableBurn.videoUrl) {
        burnedUrl = durableBurn.videoUrl;
      } else {
        const burnJobId = durableBurn?.id ?? (await caller.post<{ jobId: string }>("/api/videos/render", {
          subtitleOverlayConfig: exportOverlayConfig,
          parentJobId: jobId,
        })).jobId;
        burnedUrl = await pollRender(
          caller,
          burnJobId,
          (pct) => { void setJobStep(jobId, "burn", 20 + Math.round(pct * 0.7)).catch(() => {}); },
          { sleep, checkCanceled: cancelInFlightRender(burnJobId) },
        );
      }

      // T8 (ADR 0063): the release gate (same rule and copy as the full MCP path) applied to
      // the server-chained export — the preview's base render and this burn are ONE product,
      // so the chain as a whole must hold exactly one settled charge before it is delivered.
      // Runs while still in the burn phase, so a refusal settles this job's own burn
      // reservation through the existing catch-all (no new refund logic). Keyed on job data
      // (both rows chain-marked), never on the live flag. Web exports never carry the marker.
      // T6 (ADR 0064): the same fail-closed rule for an export of a Held Preview chain — any
      // export carrying the server-set `mcpRootJobId`. Its chain is the root (which holds the
      // one Base Render charge), the export's source (the root or a free re-render of it) and
      // this export.
      const heldRootJobId = typeof input.mcpRootJobId === "string" && input.mcpRootJobId
        ? input.mcpRootJobId
        : null;
      const chainBillingReceipt = process.env.RENDER_VIA_QUEUE === "1"
        && ((input.mcpChainExport === true && isMcpChainPreview(src)) || heldRootJobId !== null)
        ? await getVideoJobChainBillingReceipt({
            videoJobIds: heldRootJobId
              ? Array.from(new Set([heldRootJobId, src.id, jobId]))
              : [src.id, jobId],
            userId,
          })
        : null;
      if (chainBillingReceipt && chainBillingReceipt.status !== "settled") {
        throw new Error(`ตรวจสอบการคิดนาที/เครดิตไม่ผ่าน (${chainBillingReceipt.code}) — ระบบหยุดก่อนส่งมอบงาน`);
      }

      await step("save", 92);
      let videoId = job.videoId ?? undefined;
      if (!videoId) {
        const saved = await caller.post<{ videoId?: string; id?: string }>("/api/videos", {
          parentJobId: jobId,
          videoUrl: burnedUrl,
          ...(job.projectId ? { projectId: job.projectId } : {}),
          audioUrl: preview.voiceUrl ?? null,
          avatarModel: preview.avatarModel ?? "none",
          avatarVideoUrl: preview.avatarVideoUrl ?? null,
          voiceModel,
          thumbnail: null,
          script: input.exportScript?.trim() || preview.fullText || null,
          sceneCount: input.exportSceneCount ?? preview.captions?.length ?? 1,
          renderConfig: preview.config,
          status: "COMPLETED",
        });
        videoId = saved.videoId ?? saved.id;
      }

      const exportDuration = Date.now() - phaseStartedAt;
      timings.push([phaseName, exportDuration]);
      emitStage(phaseName, "done", exportDuration);
      console.log(`[mcp-worker] job ${jobId} EXPORT total=${((Date.now() - jobStartedAt) / 1000).toFixed(0)}s source=${input.sourceJobId}`);

      const exportWantsDualTikTok = Boolean(
        (exportOverlayConfig as Record<string, unknown>)?.dualTikTokExport === true
        || input.dualTikTokExport === true,
      );
      const exportTikTokSoundUrl = resolveCompanionTikTokUrl(burnedUrl, exportWantsDualTikTok);

      const completion = await finishJobWithTransition(jobId, {
        version: 2,
        mode: "export",
        sourceJobId: input.sourceJobId,
        videoUrl: burnedUrl,
        ...(exportTikTokSoundUrl ? { tiktokSoundVideoUrl: exportTikTokSoundUrl } : {}),
        subtitleQa: exportSubtitleQa,
        subtitleEvidence: {
          captions: finalCaptions,
          words: exportWords,
          fullText: canonicalScript,
          audioDurationMs: exportAudioDurationMs,
          timingSource: exportTimingSource,
          speechCoverage: exportSpeechCoverage,
          // Export never aligns, so the row says so itself instead of leaving a reader to
          // infer it from a missing field.
          verification: { status: "skipped", durationMs: 0, ttsCaptions: [] },
          // Source provenance only: creator edits need not match the original
          // text hash, and export has not performed a new acoustic verification.
          ...(parsed?.subtitleEvidence?.verification?.acoustic
            ? { sourceAcoustic: parsed.subtitleEvidence.verification.acoustic } : {}),
          // false ⇒ the burned overlay kept its submitted card times while these captions
          // are the repaired ones (the projection could not map the track).
          overlayRetimed,
        },
        ...(videoId ? { videoId } : {}),
        ...(input.editSnapshot ? { editSnapshot: input.editSnapshot } : {}),
        ...(chainBillingReceipt ? { billingReceipt: chainBillingReceipt } : {}),
      });
      if (
        completion.transitioned
        && completion.job.status === "done"
        && typeof input.mcpPendingEditRevision === "number"
        && job.projectId
      ) {
        // T6 (G12): the export applied this draft revision; clear the draft only if no edit
        // landed while it ran (CAS). Best-effort: the export is already delivered, and a
        // draft that is not cleared only means the next export re-applies the same edits.
        // #7: an MCP export (server-set root link) also persists the headline it applied into
        // the project draft, so the next seed, get_edit_state and the web editor keep it.
        await clearPendingEditDraftIfRevision(userId, job.projectId, input.mcpPendingEditRevision, {
          persistHeadlineHook: typeof input.mcpRootJobId === "string" && input.mcpRootJobId.length > 0,
        })
          .catch((error) => {
            console.warn(`[mcp-worker] job ${jobId} could not clear the pending edit draft:`, error);
          });
      }
      if (
        completion.transitioned
        && completion.job.status === "done"
        && src.projectId
        && src.contentPreflightId
        && src.projectVisualContextJson
      ) {
        // Task 9 (Telemetry, fix-up): the WHOLE block is inside the guarded
        // chain, not just the recording call. The window count and the cohort
        // lookup are Prisma reads evaluated while the argument object is being
        // built — before `recordFirstPassVisualExport` returns the promise the
        // `.catch()` attaches to — so a transient DB failure in either would
        // throw into an export that already transitioned to `done`. Telemetry
        // may never fail a finished export.
        await (async () => {
          const initialAiWindowCount = await prisma.projectVisualBeat.count({
            where: {
              userId,
              // Non-null by the guard above; the narrowing does not survive
              // into this closure (same as the rejection call site).
              projectId: src.projectId!,
              preflightId: src.contentPreflightId!,
              existingImageJobId: { not: null },
            },
          });
          const cohort = await resolveBrandVisualAccessByUserId(user)
            .then((access) => access.cohort)
            .catch(() => null);
          await recordFirstPassVisualExport(userId, {
            actor: user,
            projectId: src.projectId!,
            videoJobId: src.id,
            projectVisualContextJson: src.projectVisualContextJson,
            initialAiWindowCount,
            cohort,
          });
        })().catch((error) => {
          console.error("[mcp-worker] first-pass visual export telemetry failed:", error);
        });
      }
      const logoCompletionProperties = buildLogoExportCompletedTelemetryProperties(
        exportOverlayConfig,
        exportAudioDurationMs,
      );
      if (
        completion.transitioned
        && completion.job.status === "done"
        && logoCompletionProperties
      ) {
        emitTelemetry({
          name: "logo_overlay_export_completed",
          category: "product",
          source: "server",
          status: "done",
          properties: logoCompletionProperties,
        });
      }
      const brollCompletionProperties = brollExportCompletionProperties(src);
      if (
        completion.transitioned
        && completion.job.status === "done"
        && brollCompletionProperties
      ) {
        emitTelemetry({
          name: "editor_broll_export_completed",
          category: "product",
          source: "server",
          status: "done",
          properties: brollCompletionProperties,
        });
      }
      return;
    }

    // ── EDITOR V2 UPLOAD → CUTAWAY (P6.5, previewMode-only) ───────────────────
    // ข้ามเสียงพากย์/อวตาร: ถอดซับจากเสียงในคลิป → b-roll windows →
    // base reel (เสียงคลิป + เพลงที่เลือก) → composite mode:"cutaway" → จบที่ preview.
    if (input.mode === "upload") {
      let forceStockBroll = false;
      let jumpCutTimesSec: number[] = [];

      const rawClipUrls = Array.isArray(input.clipUrls) && input.clipUrls.length > 0
        ? input.clipUrls
        : input.clipUrl
          ? [input.clipUrl]
          : [];
      if (rawClipUrls.length > 0) {
        const stitched = await stitchPresenterVideoFiles({
          clipUrls: rawClipUrls,
          presenterFit: input.presenterFit === "contain" ? "contain" : "crop",
        });
        input.clipUrl = stitched.clipUrl;
        jumpCutTimesSec = [...stitched.stitchCutTimesSec];
      }
      if (!input.clipUrl) {
        await failJob(jobId, "upload job missing clipUrl");
        return;
      }

      const tightenOpts = resolveTightenOptions({
        tighten: input.tighten,
        tightenMaxGapMs: input.tightenMaxGapMs,
        tightenSpeed: input.tightenSpeed,
      });
      if (tightenOpts.enabled) {
        const tightened = await tightenPresenterVideoFile({
          clipUrl: input.clipUrl,
          tighten: input.tighten,
          tightenMaxGapMs: input.tightenMaxGapMs,
          tightenSpeed: input.tightenSpeed,
        });
        input.clipUrl = tightened.clipUrl;
        const speedFactor = tightened.effectiveSpeed > 0 ? tightened.effectiveSpeed : 1;
        jumpCutTimesSec = Array.from(
          new Set([
            ...jumpCutTimesSec.map((t) => Number((t / speedFactor).toFixed(3))),
            ...tightened.jumpCutTimesSec,
          ]),
        ).sort((a, b) => a - b);
      }

      await step("captions", 20);
      const tx = await caller.post<{
        captions?: OrchCaption[];
        words?: Array<{ word: string; startMs: number; endMs: number }>;
        fullText?: string;
        audioDurationMs?: number;
        speechCoverage?: SubtitleSpeechCoverage;
        /** ADR 0056: spans the transcriber could not prove complete. Never a failure. */
        warnings?: TranscribeWarning[];
      }>(
        "/api/videos/transcribe", { audioUrl: input.clipUrl, script: "" },
      );
      const upRawCaps = (tx.captions ?? []).filter((c) => typeof c?.text === "string" && c.text.trim());
      if (!upRawCaps.length) throw new Error("ถอดซับจากคลิปไม่สำเร็จ — เช็คว่าคลิปมีเสียงพูดชัดเจน");
      // Partial coverage ships: report it with the job, never fail on it (ADR 0056).
      const uploadWarnings = Array.isArray(tx.warnings) ? tx.warnings : [];
      if (uploadWarnings.length > 0) {
        console.warn(
          `[mcp-worker] job ${jobId} upload transcription partial: `
          + uploadWarnings.map((w) => `${w.code}[${w.fromMs ?? "?"}-${w.toMs ?? "?"}]`).join(" "),
        );
      }
      const upFullText = tx.fullText?.trim() || upRawCaps.map((caption) => caption.text).join(" ");
      const uploadWords = inLook(() => resolveUploadTranscriptWords(upFullText, tx.words ?? []));
      const upWords = uploadWords.words;
      if (!uploadWords.regroupingAvailable) {
        console.warn(
          `[orchestrator] upload word regrouping disabled job=${jobId} reason=${uploadWords.failureCode}`,
        );
      }
      const upDurMs = (tx.audioDurationMs && tx.audioDurationMs > 0)
        ? Math.round(tx.audioDurationMs)
        : Math.max(...upRawCaps.map((c) => c.endMs));
      // Apply the same Card Line Budget + monotonic timing repair used by the script TTS path
      // so ASR upload captions stay crisp 1–2 line cards instead of overflowing into 3–4 lines.
      const upBudgetedCaps = inLook(() => enforceCardLineBudget(
        upRawCaps,
        upWords,
        upFullText,
        resolvedSubtitleCardLen,
        cardBudgetSize,
      ));
      const upSanitizedCaps = upBudgetedCaps.map((c) => ({
        ...c,
        text: sanitizeSubtitleDisplayText(c.text),
      }));
      const upRepaired = repairCaptionTiming(upSanitizedCaps, upDurMs);
      const upCaps = upRepaired.captions.length > 0 ? upRepaired.captions : upRawCaps;
      // Validate the upload against the same resolved design used above.
      // Legacy requests without a saved preset retain their original fallback.
      const uploadSubtitleQa = validateSubtitleQuality({
        script: upCaps.map((caption) => caption.text).join(""),
        captions: upCaps,
        audioDurationMs: upDurMs,
        timingSource: "upload_transcription",
        speechCoverage: tx.speechCoverage,
        cardLineBudget: { mode: resolvedSubtitleCardLen, size: cardBudgetSize },
      });
      if (subtitleQualityShouldFailJob(uploadSubtitleQa)) {
        throw new Error(`ซับจากคลิปไม่ผ่านการตรวจคุณภาพ (${uploadSubtitleQa.status === "failed" ? uploadSubtitleQa.code : "unknown"}) — กรุณาลองใหม่`);
      }
      await reconcileVideoJobFunding(jobId, userId, minutesFromSeconds(upDurMs / 1_000));

      const upWindowSec = Number(process.env.NEXT_PUBLIC_BROLL_WINDOW_SEC) || 4;
      const upManualWindowCount = manualCutawayWindowCount(input.targetClipCount, upDurMs);
      const upVisibleTargetCount = effectiveManualCutawayPieceCount(input.targetClipCount, upDurMs);
      // Task 5 SCOPE NOTE: cadenceMultiplier is intentionally NOT applied here. This
      // upload/cutaway path pins the job's Project Visual Context (pinProjectVisualContextToVideoJob,
      // below) only AFTER upWindows exists — the content preflight that resolves the pin
      // needs these windows as its input. `resolvePacing`/`resolveStockMood` share ONE
      // memoized snapshot read that must stay post-pin (see createStylePackRenderResolver);
      // calling it here would freeze that shared snapshot at its pre-pin value for the
      // REST of this job, including the later `resolveStockMood()` calls that must not
      // regress to pre-pin data. Cadence here stays the pre-wave-1 env default.
      const upWindowsRaw = cutawayPieceLimit(upDurMs) === 0
        ? buildFixedCountBrollWindows(
            upCaps.map((c) => ({ startMs: c.startMs, endMs: c.endMs, text: c.text })),
            1,
            upDurMs,
            120,
          )
        : upManualWindowCount > 0
        ? buildFixedCountBrollWindows(
            upCaps.map((c) => ({ startMs: c.startMs, endMs: c.endMs, text: c.text })),
            upManualWindowCount,
            upDurMs,
            120,
          )
        : buildBrollWindows(
            upCaps.map((c) => ({ startMs: c.startMs, endMs: c.endMs, text: c.text })),
            upWindowSec,
            upDurMs,
          );
      // HERO-62: on the fill-yourself path a window the customer has to hold one picture
      // over for 12-15s is the bug being fixed here — cap every planned window at 5s.
      // HERO-126 / HERO-156: automatic free Stock / Receipt-bounded AutoMix windows enforce
      // the 2.5–4.5s/shot pacing window so neither short tail slivers nor over-long holds survive.
      const upCaptionWindowsInput = upCaps.map((c) => ({ startMs: c.startMs, endMs: c.endMs, text: c.text }));
      const upShouldCapAuto = !brollDisabled && shouldCapAutoBrollWindows({
        brollDisabled,
        brollSource: input.brollSource,
        stockSource: input.stockSource,
        forceStockBroll,
        hasManualCount: cutawayPieceLimit(upDurMs) === 0 || upManualWindowCount > 0,
        hasNarrativePreflightWindows: false,
        maxAiImages: input.maxAiImages,
        autoMixWeights: input.autoMixWeights,
        autoMixProviders: input.autoMixProviders,
      });
      const upPlannedWindows = brollDisabled
        ? capFillYourselfBrollWindows(
            upWindowsRaw,
            upCaptionWindowsInput,
          )
        : upShouldCapAuto
          ? capAutoBrollWindows(
              buildPacedAutoBrollWindows(upCaptionWindowsInput, upWindowSec, upDurMs),
              upCaptionWindowsInput,
              { enforcePacingWindow: true },
            )
          : upWindowsRaw;
      const upHeadlineHook = resolveInitialHeadlineHookFromJobInput(
        input as unknown as Record<string, unknown>,
        upDurMs,
        resolvedSubtitleDesign.verticalPos,
        upFullText,
      );
      const upExplicitHookDisabled =
        typeof input.headlineHook === "object"
        && input.headlineHook !== null
        && input.headlineHook.enabled === false;
      const upHeadlineHookEndMs = upHeadlineHook?.enabled
        ? (upHeadlineHook.startMs ? 0 : upHeadlineHook.durationMs)
        : upExplicitHookDisabled ? 0 : titleToComeMs(input, upFullText, upDurMs, !!clipStyleSlug);
      const upLook = directionFor([currentLook && input.title, ...upCaps.map(c => c.text)].filter(Boolean).join(" "), resolvedSubtitleDesign.fontFamily);
      // Only the news split recipe pairs the speaker with its first real
      // cutaway. Keep this intent on the preview so subsequent edits re-plan
      // the intro using the new footage rather than the original shot.
      const splitScreenNews = currentLook && clipStyleSlug === "clip-split-screen-news-take"
        && input.cutawayLayout !== "fillYourself" && input.presenterFit !== "contain"
        && input.brollSource !== "external" && !brollDisabled;
      const upStylePlan = styleMotionPlan({
        automaticTimeline: input.brollSource !== "external" && input.cutawayLayout !== "fillYourself"
          && upManualWindowCount === 0,
        brollDisabled, snapshot: motionSnapshot, explicitOverrides: input.styleCommunityWindowOverrides,
      });
      const upStyleCard = upStylePlan.picked || !currentLook ? null : planPresenterCard({
        card: upStylePlan.card,
        clock: inJobLook(() => phraseClock({ script: upFullText, captions: upCaptionWindowsInput, words: upWords, audioEndMs: upDurMs })),
        captions: upCaptionWindowsInput,
        windows: upPlannedWindows,
        headlineEndMs: upHeadlineHookEndMs,
        headlineOnTop: (upHeadlineHook?.topPercent ?? 20) <= 45,
        title: upHeadlineHook?.enabled && !upHeadlineHook.startMs ? upHeadlineHook.headline
          : upHeadlineHookEndMs > 0 ? scriptHeadline(upFullText).headline : undefined,
        clipLook: upLook,
        keepFirstPiece: splitScreenNews && upPlannedWindows.length > 1,
      });
      const upWindows = upStyleCard?.windows ?? upPlannedWindows;
      const upCardOverrides = upStyleCard ? placeStyleMotionCard({
        card: upStylePlan.card,
        at: upStyleCard.at,
        clipLook: upLook,
        windows: upWindows,
        headlineEndMs: upHeadlineHookEndMs,
        brandPalette: motionPalette,
        fontFamily: resolvedSubtitleDesign.fontFamily,
        accentColor: resolvedSubtitleDesign.accentColor,
      }) : undefined;
      // Stock counts only the pieces away from the presenter.
      const upStockCard = upStyleCard && upCardOverrides
        ? { [String(Math.floor(upStyleCard.at.index / 2))]: upCardOverrides[String(upStyleCard.at.index)] }
        : undefined;
      // Plan the final composite before any provider request. The uploaded presenter
      // covers every `person` range, so media generated for those ranges can never be
      // seen and must not consume image credits.
      // HERO-44: with auto B-roll off every window stays with the presenter, so the
      // keyword, preflight and provider stages below all see zero visible windows and
      // spend nothing. The windows still reach generate-config for the customer to fill.
      const upCutawayPlan = motionThemeId
        ? planCutaway(
            upWindows.map((w) => ({ startMs: w.startMs, endMs: w.endMs })),
            { fillYourself: input.cutawayLayout === "fillYourself" },
          )
        : planCutaway(
            upWindows.map((w) => ({ startMs: w.startMs, endMs: w.endMs })),
            { fillYourself: brollDisabled },
          );
      const externalOwnershipPlan = input.brollSource === "external"
        ? planCutaway(upWindowsRaw, { fillYourself: input.cutawayLayout === "fillYourself" })
        : null;
      const visibleBrollRanges = new Set(
        upCutawayPlan.broll.map((range) => `${range.startMs}:${range.endMs}`),
      );
      // In a clip too short for footage the card is the only piece away from the presenter,
      // and it is drawn, so nothing is looked up or paid for.
      const upVisibleWindows = upStyleCard && upPlannedWindows.length === 1 ? [] : upWindows.filter((window) =>
        visibleBrollRanges.has(`${window.startMs}:${window.endMs}`),
      );
      const upBrollUnits = brollWindowCaptions(upVisibleWindows);

      // HERO-44 (b): with fill-it-yourself every window is a presenter window, so none is
      // "visible" — plan all of them instead, so each can be filled with Hero AI Image.
      if (upVisibleWindows.length > 0 || brollDisabled) {
        if (!motionThemeId) try {
        const uploadPreflight = await ensureUploadContentPreflight({
          actor: {
            id: user.id,
            email: user.email,
            role: user.role,
            createdAt: user.createdAt,
          },
          projectId: job.projectId,
          transcriptText: upCaps.map((caption) => caption.text).join("\n"),
          windows: (brollDisabled ? upWindows : upVisibleWindows).map((window) => ({
            text: window.text,
            startMs: window.startMs,
            endMs: window.endMs,
          })),
          sceneContentPolicy: input.sceneContentPolicy
            ?? sceneContentPolicyFromPreference(input.brollRegionPreference),
          brandVisualAccepted: Boolean(job.projectVisualContextJson),
        });
        if (uploadPreflight.kind === "resolved") {
          await pinProjectVisualContextToVideoJob({
            userId: user.id,
            projectId: job.projectId!,
            videoJobId: jobId,
            preflightId: uploadPreflight.preflight.id,
          });
          emitTelemetry({
            name: "brand_visual_preflight_resolved",
            category: "performance",
            source: "server",
            step: "editor.step2",
            status: uploadPreflight.preflight.cached ? "cached" : "analyzed",
            properties: {
              projectId: job.projectId,
              preflightId: uploadPreflight.preflight.id,
              sourceKind: "upload-transcript",
              visualFormatId: uploadPreflight.preflight.suggestedVisualFormatId,
              beatCount: uploadPreflight.preflight.visualBeats.length,
              via: "upload-worker",
            },
          });
        }
        } catch (error) {
          const degrade = contentPreflightStockDegradeReason({ analyzerError: error });
          // HERO-44 (b): for a fill-it-yourself clip the plan is optional — a failed plan
          // only means the AI tab stays off; the clip still renders with its windows.
          if (!degrade && brollDisabled) {
            emitTelemetry({
              name: "first_clip_preflight_fail_open",
              category: "pipeline",
              source: "server",
              step: "editor.step2",
              status: "fail_open",
              properties: {
                projectId: job.projectId,
                message: error instanceof Error ? error.message : "content_preflight_failed",
                via: "upload-worker",
              },
            });
          } else {
          if (!degrade) throw error;
          forceStockBroll = true;
          emitTelemetry({
            name: "brand_visual_preflight_degraded",
            category: "pipeline",
            source: "server",
            step: "editor.step2",
            status: "degraded",
            properties: {
              projectId: job.projectId,
              reason: degrade,
              via: "upload-worker",
            },
          });
          }
        }
      }

      await step("keywords", 40);
      // Enrich each odd cutaway window with preceding presenter-window context so Thai
      // pro-drop clauses retain the subject noun introduced by the speaker right before B-roll.
      const upContextualKeywordTexts = upBrollUnits.map((unit) => {
        const winIdx = upWindows.findIndex((w) => w.startMs === unit.startMs && w.endMs === unit.endMs);
        const prevText = winIdx > 0 ? upWindows[winIdx - 1]?.text?.trim() : "";
        return prevText ? `${prevText.slice(-60)} — ${unit.text}` : unit.text;
      });
      const upKw = (!motionThemeId && upBrollUnits.length > 0)
        ? await caller.post<{ keywords: string[]; keywordsPerScene?: number; sceneClipCounts?: number[]; sceneDurations?: number[]; visualDirection?: string; keywordAlternatives?: string[][]; relevanceSpec?: unknown }>(
            "/api/videos/extract-keywords",
            {
              ...buildKeywordsPayload(upContextualKeywordTexts, upCaps.map((c) => c.text).join("\n"), upDurMs, {
                brollRegionPreference: input.brollRegionPreference,
                brollVisualStyle: input.brollVisualStyle,
                stockMood: await resolveStockMood(),
              }),
              ...(upVisibleTargetCount > 0 ? { targetClipCount: upVisibleTargetCount } : {}),
            },
          )
        : {
            keywords: [] as string[],
            keywordsPerScene: 1,
            sceneClipCounts: [] as number[],
            sceneDurations: [] as number[],
            visualDirection: "",
            keywordAlternatives: [] as string[][],
            relevanceSpec: undefined as unknown,
          };

      await step("stock", 55);
      if (job.budgetQuoteId && forceStockBroll && input.stockSource === "kie-image") throw new VideoBudgetHoldError("unapproved_stock_fallback");
      const upAiGen = !forceStockBroll && (input.stockSource === "kie-image" || input.stockSource === "auto-mix");
      const upStockSource = forceStockBroll ? DEFAULT_STOCK_SOURCE : (input.stockSource ?? DEFAULT_STOCK_SOURCE);
      const upAligned = alignBrollWindowsToKeywords(upVisibleWindows, upBrollUnits, upKw.keywords ?? [], upKw.keywordAlternatives);
      const upTotalDur = upAligned.windows.length > 0
        ? Math.round(upDurMs / 1000)
        : (upKw.sceneDurations ?? []).reduce((a, b) => a + b, 0) || Math.round(upDurMs / 1000);
      const upStock = (!motionThemeId && upAligned.windows.length > 0)
        ? await fetchStockWithHeroProviderRetry<{ results: unknown[] }>(
            {
              ...lookField(input.look),
              ...buildStockPayload(upAligned.keywords, upTotalDur, upStockSource, upAligned.units, upKw.visualDirection, upAligned.alternatives, upKw.relevanceSpec, {
                brollRegionPreference: input.brollRegionPreference,
                brollVisualStyle: input.brollVisualStyle,
                stockMood: await resolveStockMood(),
              }, true, upAligned.windows, {
                fullScript: upCaps.map((caption) => caption.text).join("\n"),
              }),
              ...(clipStyleSlug && !externalOwnershipPlan ? { stockNarrativeStyleSlug: clipStyleSlug } : {}),
              ...(!forceStockBroll && input.kieModel ? { kieModel: input.kieModel } : {}),
              ...(!forceStockBroll && input.imageEngine ? { imageEngine: input.imageEngine } : {}),
              ...(!forceStockBroll && input.imageModel ? { imageModel: input.imageModel } : {}),
              videoJobId: jobId,
              pipelineRunId,
              ...(!forceStockBroll && input.autoMixProviders?.length ? { autoMixProviders: input.autoMixProviders } : {}),
              ...(!forceStockBroll && input.autoMixWeights ? { autoMixWeights: input.autoMixWeights } : {}),
              ...(typeof input.maxAiImages === "number" && !forceStockBroll ? { maxAiImages: input.maxAiImages } : {}),
              ...(upLook?.narrative || upStyleCard ? { allowMotionBeats: false } : typeof input.allowMotionBeats === "boolean"
                ? { allowMotionBeats: input.allowMotionBeats }
                : externalOwnershipPlan
                  ? { allowMotionBeats: false }
                  : {}),
              ...(upHeadlineHookEndMs > 0
                ? { headlineHookEndMs: upHeadlineHookEndMs, avoidOpeningHook: true }
                : { headlineHookEndMs: 0, avoidOpeningHook: false }),
              ...(input.title ? { clipTitle: input.title } : {}),
              ...(motionPalette?.length ? { motionBrandPalette: motionPalette } : {}),
              ...(resolvedSubtitleDesign.accentColor ? { motionAccentColor: resolvedSubtitleDesign.accentColor } : {}),
              ...(resolvedSubtitleDesign.fontFamily ? { motionFontFamily: resolvedSubtitleDesign.fontFamily } : {}),
              ...(input.stockProviders?.length ? { stockProviders: input.stockProviders } : {}),
              ...(upStockCard ? { styleCommunityWindowOverrides: upStockCard } : {}),
            },
            !forceStockBroll && input.stockSource === "kie-image" && input.imageEngine === "runpod",
            upAiGen,
          )
        : {
            // With fewer than two windows (or in procedural Motion mode) reuse the
            // presenter clip as the placeholder asset for generate-config without calling stock/AI.
            // HERO-192: preserve `timelineAligned: true` so fallback presenter windows never
            // get graded/trimmed like stock B-roll or flagged as repeated assets.
            results: [{
              videoUrl: input.clipUrl,
              keyword: "uploaded presenter clip",
              duration: Math.max(1, upDurMs / 1000),
              sourceIndex: 0,
              timelineAligned: true,
            }] as unknown[],
          };
      emitBrollStockInventory(motionThemeId ? 0 : upAligned.windows.length, upStock.results ?? []);

      await step("config", 65);
      const upScc = upAligned.windows.length > 0 ? [] : (upCaps.length === (upKw.keywords ?? []).length ? upCaps.map(() => 1) : (upKw.sceneClipCounts ?? []));
      const upBackgroundTimeline = buildCutawayBackgroundTimeline({
        windows: upWindows.map((window) => ({ startMs: window.startMs, endMs: window.endMs })),
        brollRanges: upCutawayPlan.broll,
        brollAssets: stockWithCards(upStock.results ?? [], upStockCard, upVisibleWindows) as Record<string, unknown>[],
        presenterAsset: {
          videoUrl: input.clipUrl,
          keyword: "uploaded presenter clip",
          duration: Math.max(1, upDurMs / 1_000),
          timelineAligned: true,
        },
      });
      const upCfg = await caller.post<{ config: Record<string, unknown> }>(
        "/api/videos/generate-config",
        { ...lookField(input.look), ...buildConfigPayload(
          upCaps, upBackgroundTimeline.assets, input.clipUrl, upDurMs, upCaps.map((c) => c.text),
          upKw.keywordsPerScene ?? 5, upScc, upKw.sceneDurations ?? [],
          upBackgroundTimeline.windows,
          undefined,
          upShouldCapAuto
            ? { minSec: AUTO_BROLL_MIN_WINDOW_MS / 1000, maxSec: AUTO_BROLL_MAX_WINDOW_MS / 1000 }
            : false,
        ) },
      );

      await step("render", 75);
      // Only trigger punch-zoom at actual jump cuts and real breath/sentence pauses (>=240ms gap),
      // never on every dense mid-sentence caption start.
      const pauseCueTimesSec = upCaps
        .filter((c, i, arr) => i > 0 && c.startMs - arr[i - 1]!.endMs >= 240)
        .map((c) => Number((c.startMs / 1000).toFixed(3)));
      const punchZoomCuesSec = Array.from(
        new Set([
          ...jumpCutTimesSec,
          ...pauseCueTimesSec,
        ]),
      ).sort((a, b) => a - b);
      const upMotionBrandCi = motionThemeId
        ? resolveMotionBrandCiFromPalette({
            themeId: motionThemeId,
            palette: motionPalette,
            fontFamily: resolvedSubtitleDesign.fontFamily,
            accentColor: resolvedSubtitleDesign.accentColor,
          })
        : null;
      const rawUpConfig = externalOwnershipPlan
        ? authorExternalMediaPlan(upCfg.config, externalOwnershipPlan.person)
        : upCfg.config;
      const upConfiguredBgVideos = motionThemeId && upMotionBrandCi && Array.isArray((rawUpConfig as { bgVideos?: unknown }).bgVideos)
        ? ((rawUpConfig as { bgVideos: Array<Record<string, unknown>> }).bgVideos).map((seg, idx, arr) => {
            // HERO-192: `generate-config` snaps ASR ms boundaries to 30fps frames, so
            // match cutaway B-roll slots via `isCutawayBrollSegment` (midpoint-based)
            // instead of exact unsnapped `${startMs}:${endMs}` keys.
            const isBrollRange = isCutawayBrollSegment(seg, upCutawayPlan.broll, upWindows);
            if (!isBrollRange) return seg;
            const segMidMs = ((Number(seg.start) || 0) + (Number(seg.end) || 0)) * 500;
            const matchedWin = upWindows.find((w) => segMidMs >= w.startMs && segMidMs < w.endMs) ?? upWindows[idx];
            const winText = matchedWin?.text ?? String(seg.keyword ?? "");
            const planned = inJobLook(() => planMotionSceneForWindow({
              themeId: motionThemeId,
              allowedTemplateIds: motionLayouts,
              windowIndex: idx,
              totalWindows: arr.length,
              spokenText: winText,
              clipTitle: input.title,
              brandCi: (currentLook ? upLook : undefined) ?? upMotionBrandCi,
              mascot: motionMascot,
            }));
            return {
              ...seg,
              src: buildMotionBrollUri(planned.templateId),
              provider: "motion" as const,
              brollEnabled: true,
              timelineAligned: false,
              motionTemplate: planned,
            };
          })
        : undefined;
      const upBaseBgVideos = upConfiguredBgVideos
        ?? (Array.isArray((rawUpConfig as { bgVideos?: unknown }).bgVideos)
          ? ((rawUpConfig as { bgVideos: Array<Record<string, unknown>> }).bgVideos)
          : undefined);
      // An insert the customer picked but never edited still carries the catalog's sample
      // text; it is written from what is said in its window, exactly as on the script path.
      const upWindowOverrides = upCardOverrides ?? inJobLook(() => writePickedInsertsFromScript(
        wholeStarter
          ? Object.fromEntries(upWindows.flatMap((window, i) =>
              visibleBrollRanges.has(`${window.startMs}:${window.endMs}`) ? [[String(i), wholeStarter]] : []))
          : placeUnplacedInsert(input.styleCommunityWindowOverrides,
              upWindows.findIndex((window) => visibleBrollRanges.has(`${window.startMs}:${window.endMs}`))),
        upWindows,
      ));
      const upPlacedBgVideos =
        upBaseBgVideos && upWindowOverrides
          ? applyStyleCommunityWindowOverridesToBgVideos(
              upStyleCard ? upBaseBgVideos.map((segment, i) => i === upStyleCard.at.index
                ? { ...segment, timelineAligned: false } : segment) : upBaseBgVideos,
              upWindowOverrides,
            )
          : upConfiguredBgVideos;
      // A motion card in the opening seconds gives up its own header to the headline.
      const upTitle = titleOver(upHeadlineHook ?? titleToCome(upFullText, upHeadlineHookEndMs, input.look, resolvedSubtitleDesign.look), timeCards(upPlacedBgVideos, upWords, upCaps) ?? [], resolvedSubtitleDesign.verticalPos, upCaps, upWords);
      const effectiveUpConfiguredBgVideos =
        upPlacedBgVideos && upTitle.topPercent <= 45
          ? yieldMotionHeadersToHeadline(upPlacedBgVideos, upTitle.endMs ?? upHeadlineHookEndMs)
          : upPlacedBgVideos;
      const upBgmDuckSegments = input.bgmFile
        ? speechSegments({ words: upWords, captions: upCaps })
        : [];
      const upBaseConfig = {
        ...rawUpConfig,
        ...lookField(input.look),
        ...(splitScreenNews ? { splitScreenNews: true } : {}),
        ...(upLook ? { motionLook: upLook, motionLookTemplateId: input.templateSnapshot?.id ?? input.templateId } : {}),
        ...(effectiveUpConfiguredBgVideos || (upLook && upBaseBgVideos)
          ? { bgVideos: timeCards(
              directMotionWindows(effectiveUpConfiguredBgVideos ?? upBaseBgVideos, upLook), upWords, upCaps) } : {}),
        keywordPopups: [] as unknown[],
        ...(currentLook ? captionTrackField(effectiveUpConfiguredBgVideos ?? upBaseBgVideos, upCaps) : {}),
        ...(input.bgmFile
          ? {
              bgmFile: input.bgmFile,
              bgmVolume: input.bgmVolume ?? 0.12,
              ...(upBgmDuckSegments.length > 0 ? { bgmDuckSegments: upBgmDuckSegments } : {}),
            }
          : {}),
        ...(isBrollTransition(input.brollTransition) ? { brollTransition: input.brollTransition } : {}),
        ...(typeof input.punchZoom === "boolean" ? { punchZoom: input.punchZoom } : {}),
        ...(punchZoomCuesSec.length > 0 ? { punchZoomCuesSec } : {}),
        ...(effectiveSfxMode(input.sfxMode) === "subtle" ? { sfxMode: "subtle" as const } : {}),
      };
      const upR = await caller.post<{ jobId: string }>("/api/videos/render", {
        shortVideoConfig: upBaseConfig, fps: RENDER_FPS, jpegQuality: RENDER_JPEG_QUALITY,
        parentJobId: jobId,
      });
      const upReelUrl = await pollRender(caller, upR.jobId, (pct) => { void setJobStep(jobId, "render", 75 + Math.round(pct * 0.12)).catch(() => {}); }, { sleep, checkCanceled: cancelInFlightRender(upR.jobId) });
      // preview: การจองที่ base render คือค่าใช้จ่ายเดียว (เหมือน script preview) — ไม่ refund

      await step("composite", 90);
      const personRanges = upCutawayPlan.person.map((r) => ({ start: r.startMs / 1000, end: r.endMs / 1000 }));
      // hook = คลิปที่อัปต้องเป็นเฟรมแรกเสมอ. transcribe เว้นช่วง [0, คำแรก) ไว้ (เงียบ/หายใจ/อินโทร)
      // ทำให้ base reel (b-roll) โผล่ก่อนหน้าคนพูด — คลุม person range แรกให้เริ่มที่ 0 (บั๊ก kapokja 07-04).
      // person เป็น overlay บน b-roll base (composite mode:cutaway) → ทุกจังหวะที่ไม่มี person range = b-roll โผล่.
      if (personRanges.length > 0) personRanges[0] = { ...personRanges[0], start: 0 };
      // ไม่มี window เลย (transcript เพี้ยน) = ไม่มี b-roll ให้ตัดสลับ → คลิปครองทั้งไทม์ไลน์.
      // ต้องระบุช่วงให้ชัด: /api/heygen/composite ปฏิเสธ personRanges ว่างแล้ว (fail-closed)
      // แทน fail-open เดิมที่วางคลิปทับทั้งคลิปเงียบ ๆ.
      else if (upDurMs > 0) personRanges.push({ start: 0, end: upDurMs / 1000 });
      const upCutawayDissolveLeadInSec =
        (upBaseConfig as { brollTransition?: unknown }).brollTransition === "cut" ? 0 : 8 / 30;
      const upSplitIntro = planSplitIntro(
        splitScreenNews, upBaseConfig.bgVideos, personRanges, input.clipUrl, upCutawayDissolveLeadInSec,
      );
      const comp = await caller.post<{ videoUrl: string }>("/api/heygen/composite", {
        mode: "cutaway",
        avatarVideoUrl: input.clipUrl,
        bgVideoUrl: upReelUrl,
        personRanges,
        cutawayAudioFromBackground: Boolean(input.bgmFile) || effectiveSfxMode(input.sfxMode) === "subtle",
        cutawayDissolveLeadInSec: upCutawayDissolveLeadInSec,
        ...(upSplitIntro ? { cutawaySplitIntro: upSplitIntro } : {}),
        ...(input.punchZoom === true
          ? { punchZoom: true, punchZoomCuesSec }
          : {}),
      }, { retries: 0 });

      const upFinalDuration = Date.now() - phaseStartedAt;
      timings.push([phaseName, upFinalDuration]);
      emitStage(phaseName, "done", upFinalDuration);
      console.log(`[mcp-worker] job ${jobId} UPLOAD-CUTAWAY total=${((Date.now() - jobStartedAt) / 1000).toFixed(0)}s scenes=${upCaps.length} windows=${upWindows.length} visibleBroll=${upVisibleWindows.length}`);

      await finishJob(jobId, {
        version: 2,
        mode: "preview",
        videoUrl: comp.videoUrl,
        subtitleQa: uploadSubtitleQa,
        subtitleEvidence: {
          captions: upCaps,
          words: upWords,
          fullText: upFullText,
          audioDurationMs: upDurMs,
          timingSource: "upload_transcription" as const,
          ...(tx.speechCoverage ? { speechCoverage: tx.speechCoverage } : {}),
          ...(uploadWarnings.length > 0 ? { uploadWarnings } : {}),
        },
        preview: {
          captions: upCaps,
          config: upBaseConfig,
          voiceUrl: input.clipUrl,
          voiceModel: "original-audio",
          audioDurationMs: upDurMs,
          speechCoverage: tx.speechCoverage,
          avatarModel: "upload-cutaway",
          avatarVideoUrl: input.clipUrl,
          cutawayPersonRanges: personRanges,
          words: upWords,
          fullText: upFullText,
        },
      });
      // T14: an MCP clip job (create_video_job + clipUrl/clipUploadId) is an upload preview;
      // like the other preview finishes, hand off to the server-chained export only after the
      // finish committed. Web upload jobs never carry the marker. A Held Preview never chains.
      if (input.mcpChainExport === true && input.mcpHold !== true) {
        await enqueueMcpChainExportSafely({ previewJobId: jobId, userId });
      }
      return;
    }

    // Pre-materialize any Story Director slow-mo shots (`playbackRate < 1`) at true 30fps
    // optical-flow (`minterpolate`) so Remotion plays every frame smoothly without frame-hold stutter.
    if (
      Array.isArray(input.storyBgVideos)
      && input.storyBgVideos.some((v) => typeof v.playbackRate === "number" && v.playbackRate < 0.99 && !v.stillImage)
    ) {
      input.storyBgVideos = await materializeSmoothSlowMoSegments(input.storyBgVideos, {
        outDir: path.join(process.cwd(), "public", "stocks"),
        urlPrefix: "/api/stocks",
      });
    }

    const realMomentsStoryMode =
      input.storyVoiceMode === "real-moments"
      && Array.isArray(input.storyBgVideos)
      && input.storyBgVideos.length > 0
      && (!input.avatarMode || input.avatarMode === "none");

    // 1. TTS (skipped in Story Director `real-moments` Vlog mode — uses real clip audio + BGM + reaction captions)
    let tts: { voiceUrl: string; audioDurationMs?: number; timing?: unknown };
    let audioDurationMs: number;
    if (realMomentsStoryMode) {
      tts = { voiceUrl: "" };
      const storyEndSec = Math.max(
        2,
        input.storyBgVideos!.reduce((mx, v) => Math.max(mx, Number(v.end) || 0), 0),
      );
      audioDurationMs = Math.max(2000, Math.round(storyEndSec * 1000));
      await reconcileVideoJobFunding(jobId, userId, minutesFromSeconds(audioDurationMs / 1_000));
      const durationViolation = audioDurationLimitViolation(audioDurationMs, user.plan);
      if (durationViolation) {
        throw new PipelineApiError(durationViolation.code, `${durationViolation.message} — ${durationViolation.userAction}`);
      }
    } else {
      if (!ttsStepAlreadyEntered) await step("tts", 10);
      if (provider === "elevenlabs") {
        tts = await caller.post<{ voiceUrl: string; audioDurationMs?: number; timing?: unknown }>(
          "/api/videos/tts",
          { text: narrationText, voiceId: input.voiceId ?? user.elevenlabsVoiceId ?? undefined, languageCode: "th" },
        );
      } else if (provider === "omnivoice") {
        if (resumedHeroVoiceTts) {
          tts = resumedHeroVoiceTts;
        } else {
          let started;
          try {
            started = await startHeroVoiceGeneration({
              userId,
              plan: user.plan,
              text: narrationText,
              voiceId: input.omniVoiceId ?? "voice_01",
              speed: 1,
              studio: false,
              idempotencyKey: `video-job-${jobId}`,
              backend: input.voiceBackend,
            });
          } catch (error) {
            if (error instanceof HeroVoiceGenerationError) {
              throw new HeroVoiceProviderFailureError(error.message, error.code);
            }
            throw error;
          }
          const result = await settleHeroVoiceJob(started.job);
          if (!result) return;
          tts = result;
        }
      } else {
        tts = await caller.post<{ voiceUrl: string; audioDurationMs?: number; timing?: unknown }>(
          "/api/videos/tts-gemini",
          { text: narrationText, voiceName: resolveGeminiVoiceId(input.geminiVoiceName || user.geminiVoiceName), ...(input.geminiVoiceStyle ? { style: input.geminiVoiceStyle } : {}) },
        );
      }
      const prepareGeneratedTts = async (
        candidate: { voiceUrl: string; audioDurationMs?: number; timing?: unknown },
      ): Promise<number> => {
        let candidateDurationMs = typeof candidate.audioDurationMs === "number" && candidate.audioDurationMs > 0
          ? Math.round(candidate.audioDurationMs)
          : durationFromTtsTiming(candidate.timing);
        if (candidateDurationMs <= 0) {
          const measured = await caller.post<{ durationMs?: number }>(
            "/api/videos/audio-duration",
            { audioUrl: candidate.voiceUrl },
          );
          candidateDurationMs = typeof measured.durationMs === "number" && measured.durationMs > 0
            ? Math.round(measured.durationMs)
            : 0;
        }
        if (candidateDurationMs <= 0) {
          throw new Error("ตรวจสอบความยาวเสียงไม่ได้ — กรุณาลองสร้างใหม่");
        }

        if (input.ttsSpeed !== undefined || input.targetDurationSec !== undefined) {
          const paced = await applyTtsPaceToGeneratedAudio({
            voiceUrl: candidate.voiceUrl,
            audioDurationMs: candidateDurationMs,
            timing: candidate.timing as TtsTiming | undefined,
            ttsSpeed: input.ttsSpeed,
            targetDurationSec: input.targetDurationSec,
          });
          candidate.voiceUrl = paced.voiceUrl;
          candidateDurationMs = Math.max(1, Math.round(paced.audioDurationMs));
          candidate.audioDurationMs = candidateDurationMs;
          if (paced.timing !== undefined) {
            candidate.timing = paced.timing;
          }
          if (paced.pace.warning) {
            jobWarnings.push(paced.pace.warning);
          }
        }

        await reconcileVideoJobFunding(jobId, userId, minutesFromSeconds(candidateDurationMs / 1_000));

        // Exact duration is known now. Stop before captions, keyword LLM, stock downloads,
        // rendering, or HeyGen can spend more time/quota; /api/videos/render keeps its own
        // authoritative backstop for direct callers.
        const durationViolation = audioDurationLimitViolation(candidateDurationMs, user.plan);
        if (durationViolation) {
          // Coded so the job carries `duration_exceeded`, not `tts_unknown` (HERO-87).
          throw new PipelineApiError(durationViolation.code, `${durationViolation.message} — ${durationViolation.userAction}`);
        }

        // The calibrated script estimate rejects known-unsupported requests before
        // TTS. This exact post-TTS backstop catches estimator undershoot before any
        // caption, stock, render, or HeyGen spend begins.
        const fullAvatarDurationViolation = avatarFullDurationViolation({
          mode: input.avatarMode,
          durationSec: candidateDurationMs / 1_000,
        });
        if (fullAvatarDurationViolation) {
          throw new PipelineApiError(fullAvatarDurationViolation.code, `${fullAvatarDurationViolation.message} — ${fullAvatarDurationViolation.userAction}`);
        }

        // Web parity + provider-spend guard: a split intro/outro must leave a real
        // middle interval. Stop immediately after exact TTS duration, before keyword
        // LLM, stock downloads, base render, or either HeyGen generation.
        const avatarDurationViolation = avatarBookendDurationViolation({
          mode: input.avatarMode,
          audioDurationMs: candidateDurationMs,
          introSec: input.avatarIntroSecs ?? 5,
          tailSec: input.avatarTailSecs ?? 5,
        });
        if (avatarDurationViolation) throw new Error(avatarDurationViolation.message);
        return candidateDurationMs;
      };
      audioDurationMs = await prepareGeneratedTts(tts);
    }

    // 2. Captions (in-process, reuse the pure editor helper)
    await step("captions", 25);
    let subtitleTimingSource: SubtitleTimingSource = realMomentsStoryMode
      ? "avatar_script_clock"
      : provider === "elevenlabs"
        ? "provider_alignment"
        : "tts_segment_timing";
    let subtitleSpeechCoverage: SubtitleSpeechCoverage | undefined;
    let capRes: ReturnType<typeof captionsFromSpokenScript> = null;
    let subtitleVerification: SubtitleVerification | undefined;
    let captions: OrchCaption[];
    let durMs: number;
    let subtitleQa: ReturnType<typeof validateSubtitleQuality>;

    if (realMomentsStoryMode) {
      const scriptFallbackLines = (input.script ?? "")
        .split(/\n+/)
        .map((l) => l.trim())
        .filter(Boolean);
      const rawMomentCards: OrchCaption[] =
        Array.isArray(input.storyMomentCaptions) && input.storyMomentCaptions.length > 0
          ? input.storyMomentCaptions.map((c, idx, arr) => ({
              text: c.text.trim(),
              startMs: Math.max(0, Math.round(c.startMs)),
              endMs: Math.min(audioDurationMs, Math.max(Math.round(c.startMs) + 500, Math.round(c.endMs))),
              tag: c.tag ?? (idx === 0 ? "hook" : idx === arr.length - 1 ? "cta" : "body"),
            }))
          : input.storyBgVideos!.map((seg, idx, arr) => {
              const sMs = Math.round(seg.start * 1000) + 120;
              const eMs = Math.max(sMs + 600, Math.round(seg.end * 1000) - 100);
              const text =
                scriptFallbackLines[idx]
                || seg.title?.trim()
                || (idx === 0 ? "เปิดโมเมนต์จริง!" : idx === arr.length - 1 ? "เก็บครบทุกความประทับใจ!" : `ไฮไลต์ช็อตที่ ${idx + 1}`);
              return {
                text,
                startMs: Math.min(sMs, Math.max(0, audioDurationMs - 650)),
                endMs: Math.min(audioDurationMs, eMs),
                tag: idx === 0 ? ("hook" as const) : idx === arr.length - 1 ? ("cta" as const) : ("body" as const),
              };
            });
      durMs = audioDurationMs;
      const repairedMoment = repairCaptionTiming(rawMomentCards, durMs);
      captions = repairedMoment.captions;
      // Build deterministic word offsets across `captions` so Editor v2's PostPhase card-length
      // regrouper and export snapshot validator work identically to TTS previews.
      const synthWords: NonNullable<ReturnType<typeof captionsFromSpokenScript>>["words"] = [];
      let fullTextAcc = "";
      captions.forEach((card, cardIdx) => {
        if (cardIdx > 0) fullTextAcc += " ";
        const cardTokens = card.text.split(/\s+/).filter(Boolean);
        const spanMs = Math.max(100, card.endMs - card.startMs);
        const totalChars = cardTokens.reduce((s, w) => s + w.length, 0) || 1;
        let cursorMs = card.startMs;
        cardTokens.forEach((tok, tokIdx) => {
          if (tokIdx > 0) fullTextAcc += " ";
          const startChar = fullTextAcc.length;
          fullTextAcc += tok;
          const endChar = fullTextAcc.length;
          const tokDur = tokIdx === cardTokens.length - 1
            ? Math.max(40, card.endMs - cursorMs)
            : Math.max(40, Math.round((tok.length / totalChars) * spanMs));
          const wordEndMs = Math.min(card.endMs, cursorMs + tokDur);
          synthWords.push({
            word: tok,
            startMs: cursorMs,
            endMs: Math.max(cursorMs + 20, wordEndMs),
            startChar,
            endChar,
          });
          cursorMs = wordEndMs;
        });
      });
      capRes = {
        captions,
        words: synthWords,
        fullText: fullTextAcc,
        audioDurationMs: durMs,
      };
      subtitleVerification = {
        status: "skipped",
        durationMs: 0,
        ttsCaptions: captions.map((c) => ({ startMs: c.startMs, endMs: c.endMs })),
      };
      subtitleQa = validateSubtitleQuality({
        script: fullTextAcc,
        captions,
        audioDurationMs: durMs,
        timingSource: subtitleTimingSource,
        cardLineBudget: { mode: resolvedSubtitleCardLen, size: cardBudgetSize },
      });
    } else {
      // Sentence-mode PARITY with the web editor: the editor first calls /api/videos/split-script
      // (an LLM that cuts on natural breath points — keeps a number and its unit together, never
      // splits mid-phrase) and feeds those cards into captionsFromTtsTiming. Without it the MCP
      // path fell back to the greedy char-cap splitter, so cards broke mid-phrase and the renderer's
      // word-break wrapped them awkwardly ("ตัดคำ/เว้นบรรทัดเพี้ยน"). Text-only over the exact TTS
      // text (timing stays 100% TTS-derived), server-validated verbatim; ANY failure → viralCards
      // null → byte-identical to the old deterministic cards (fail-open). Only sentence mode uses
      // these cards — word modes re-split capRes.words below, so skip the extra call there.
      const wantsSentenceCards = resolvedSubtitleCardLen === "sentence";
      const timingForCards = tts.timing as TtsTiming | null;
      const fullTextForCards = (timingForCards?.segments ?? []).map((segment) => segment.text).join("");
      let viralCards: ScriptCard[] | null = null;
      if (wantsSentenceCards && fullTextForCards.length >= 120) {
        try {
          const split = await caller.post<{ cards?: ScriptCard[] }>("/api/videos/split-script", {
            text: fullTextForCards,
            maxCardChars: maxCardCharsFor(cardBudgetSize),
          });
          viralCards = Array.isArray(split.cards) ? split.cards : null;
        } catch { /* fail-open → deterministic sentence cards */ }
      }

      // ── Timing ladder (ADR 0056) ──────────────────────────────────────────────
      // 1. The provider clock always renders unless something better is proven. It is exact
      //    by arithmetic for ElevenLabs and deterministic for Gemini/Hero AI Voice.
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      capRes = inLook(() => captionsFromTtsTiming(tts.timing as any, audioDurationMs, maxCardCharsFor(cardBudgetSize), viralCards));
      if (!capRes || capRes.captions.length === 0) {
        // The provider returned no usable timing (the tts-gemini single-call fallback):
        // spread the exact narration over the measured duration instead of refusing the clip.
        capRes = inLook(() => captionsFromSpokenScript(narrationText, audioDurationMs, maxCardCharsFor(cardBudgetSize)));
        subtitleTimingSource = "avatar_script_clock";
      }
      if (!capRes || capRes.captions.length === 0) {
        // Nothing to show. Route it through the same policy as every other site so a subtitle
        // finding can only stop a render via subtitleQualityShouldFailJob (ADR 0056).
        const emptyQa = validateSubtitleQuality({
          script: narrationText,
          captions: [],
          audioDurationMs,
          timingSource: subtitleTimingSource,
        });
        if (emptyQa.status !== "passed") {
          emitTelemetry({
            name: "subtitle_quality_report",
            category: emptyQa.status === "failed" ? "error" : "pipeline",
            source: "server",
            step: "captions",
            status: emptyQa.code,
            properties: { pipelineRunId, jobId, via: "mcp", provider, timingSource: subtitleTimingSource },
          });
          if (subtitleQualityShouldFailJob(emptyQa)) {
            throw new SubtitleAlignmentFailureError(
              `ไม่มีข้อความซับสำหรับคลิปนี้ (${emptyQa.code}) — กรุณาตรวจสคริปต์แล้วลองใหม่`,
              emptyQa.code,
              provider,
            );
          }
        }
        // Unreachable: an empty caption list is always a Blocking Subtitle Code. Kept as a
        // non-subtitle guard so the ladder can never fall through with nothing to render.
        throw new Error("สร้างซับสำหรับคลิปนี้ไม่สำเร็จ — กรุณาลองใหม่อีกครั้ง");
      }
      const ttsCaptions = capRes.captions.map((caption) => ({ startMs: caption.startMs, endMs: caption.endMs }));

      // 2. ONE bounded acoustic alignment (Gemini / Hero AI Voice — ElevenLabs already ships
      //    real word timing). Success promotes it to the render clock; anything else keeps the
      //    provider clock and is recorded. It never retries, never regenerates the narration.
      // Local acoustic work shares the existing verification wall-clock window.
      // Off is byte-for-byte legacy timing. Shadow never changes a rendered clock.
      const verifyBudgetMs = subtitleVerifyBudgetMs(audioDurationMs);
      const acousticMode = (provider === "gemini" || provider === "omnivoice") ? acousticSubtitleMode(userId) : "off";
      // Attach the rejection handler before awaiting the remote transcript.
      // Worker errors must not abort the job or expose private error details.
      const acousticStarted = Date.now();
      const acousticAttempt = acousticMode !== "off"
        ? (deps.acousticWorker ?? runAcousticSubtitleWorker)({ audioUrl: tts.voiceUrl, text: narrationText,
            audioDurationMs, mode: acousticMode, design: resolvedSubtitleDesign,
            budgetMs: acousticBudgetMs(audioDurationMs, Number(process.env.SUBTITLE_ACOUSTIC_BUDGET_MS) || 45_000,
              Math.min(verifyBudgetMs, ACOUSTIC_BUDGET_CEILING_MS)) })
          .catch(() => ({ evidence: {
            status: "unavailable" as const, mode: acousticMode, applied: false,
            version: ACOUSTIC_CLOCK_VERSION, modelRevision: ACOUSTIC_MODEL_REVISION,
            durationMs: Math.max(0, Date.now() - acousticStarted),
          } }))
        : null;
      let verification: SubtitleAlignmentAttempt = { status: "skipped", durationMs: 0, ttsCaptions };
      if (provider !== "elevenlabs") {
        verification = await alignNarrationOnce({
          caller,
          audioUrl: tts.voiceUrl,
          narrationText,
          maxCardChars: maxCardCharsFor(cardBudgetSize),
          budgetMs: verifyBudgetMs,
          audioDurationMs,
          ttsCaptions,
          design: resolvedSubtitleDesign,
        });
        emitTelemetry({
          name: "subtitle_verification_done",
          category: "pipeline",
          source: "server",
          step: "captions",
          status: verification.status,
          value: verification.durationMs,
          properties: {
            pipelineRunId,
            jobId,
            via: "mcp",
            provider,
            durationMs: verification.durationMs,
            ...(verification.method ? { method: verification.method } : {}),
            ...(verification.partialCoveragePermille !== undefined
              ? { partialCoveragePermille: verification.partialCoveragePermille } : {}),
            ...(verification.similarityPermille !== undefined ? { similarityPermille: verification.similarityPermille } : {}),
            ...(verification.medianAbsStartDeltaMs !== undefined ? { medianAbsStartDeltaMs: verification.medianAbsStartDeltaMs } : {}),
            ...(verification.maxAbsStartDeltaMs !== undefined ? { maxAbsStartDeltaMs: verification.maxAbsStartDeltaMs } : {}),
            ...(verification.code ? { code: verification.code } : {}),
          },
        });
        if (verification.status === "aligned" && verification.capRes) {
          capRes = verification.capRes;
          subtitleTimingSource = "forced_alignment";
          subtitleSpeechCoverage = verification.speechCoverage;
        }
      }
      if (acousticAttempt) {
        const acousticResult = await acousticAttempt;
        const existingWords = subtitleTimingSource === "forced_alignment" ? capRes.words : undefined;
        const selection = inLook(() => selectAcousticSubtitleClock({ text: narrationText,
          maxCardChars: maxCardCharsFor(cardBudgetSize), existingTimingSource: subtitleTimingSource,
          silenceIntervals: timingForCards?.silenceIntervals,
          result: acousticResult,
          // Measure the remote alignment against the acoustic clock; telemetry-only in
          // shadow mode, and gates disagreement-proven partial overrides in apply mode.
          ...(existingWords ? { existingWords } : {}) }));
        const persistedAcousticEvidence = { ...selection.evidence };
        delete persistedAcousticEvidence.phaseTimingsMs;
        delete persistedAcousticEvidence.timeoutPhase;
        delete persistedAcousticEvidence.audioLengthBucket;
        verification.acoustic = persistedAcousticEvidence;
        if (selection.replacement) {
          capRes = selection.replacement;
          // HERO-155: A high-coverage applied CTC clock (>=90% verified words with only
          // short, strictly interior spans bracketed between verified CTC anchors) is
          // acoustically verified and must not emit false `unverified_alignment` warnings.
          // Lower-coverage or edge-unbounded partial clocks keep `partial_forced_alignment`.
          const promotedPartialCtc = shouldPromoteAppliedAcousticPartial(
            selection.evidence,
            selection.replacement.audioDurationMs,
          );
          if (selection.evidence.status === "aligned" || promotedPartialCtc) {
            subtitleTimingSource = "forced_alignment";
            verification = { status: "aligned", method: "ctc", ttsCaptions,
              durationMs: selection.evidence.durationMs, acoustic: persistedAcousticEvidence };
            if (!subtitleSpeechCoverage && selection.replacement.words.length > 0) {
              const lastWordEndMs = selection.replacement.words[selection.replacement.words.length - 1].endMs;
              if (Number.isFinite(lastWordEndMs) && lastWordEndMs > 0) {
                subtitleSpeechCoverage = { source: "ctc_alignment", spokenEndMs: lastWordEndMs };
              }
            }
          } else {
            // Interpolated spans must retain warning provenance through checkpoints
            // and export, even when the previous remote clock was fully aligned.
            subtitleTimingSource = "partial_forced_alignment";
          }
        }
        try {
          console.info("[subtitle-acoustic-phase] " + JSON.stringify({
            status: selection.evidence.status,
            mode: acousticMode,
            ...(selection.evidence.audioLengthBucket
              ? { audioLengthBucket: selection.evidence.audioLengthBucket } : {}),
            ...(selection.evidence.timeoutPhase ? { timeoutPhase: selection.evidence.timeoutPhase } : {}),
            ...(selection.evidence.phaseTimingsMs?.lockWait !== undefined
              ? { lockWaitMs: selection.evidence.phaseTimingsMs.lockWait } : {}),
            ...(selection.evidence.phaseTimingsMs?.modelLoad !== undefined
              ? { modelLoadMs: selection.evidence.phaseTimingsMs.modelLoad } : {}),
            ...(selection.evidence.phaseTimingsMs?.audioDecode !== undefined
              ? { audioDecodeMs: selection.evidence.phaseTimingsMs.audioDecode } : {}),
            ...(selection.evidence.phaseTimingsMs?.emissions !== undefined
              ? { emissionsMs: selection.evidence.phaseTimingsMs.emissions } : {}),
            ...(selection.evidence.phaseTimingsMs?.alignment !== undefined
              ? { alignmentMs: selection.evidence.phaseTimingsMs.alignment } : {}),
            modelRevision: selection.evidence.modelRevision,
          }));
        } catch { /* diagnostics must never affect rendering */ }
        emitTelemetry({ name: "subtitle_acoustic_done", category: "pipeline", source: "server",
          step: "captions", status: selection.evidence.status, value: selection.evidence.durationMs,
          properties: { pipelineRunId, jobId, provider, mode: acousticMode, applied: selection.evidence.applied,
            cacheHit: selection.evidence.cacheHit ?? false,
            verifiedWordCount: selection.evidence.verifiedWordCount ?? 0,
            totalWordCount: selection.evidence.totalWordCount ?? 0,
            ...(selection.evidence.disagreementMaxMs !== undefined
              ? { disagreementMaxMs: selection.evidence.disagreementMaxMs } : {}),
            ...(selection.evidence.disagreementMedianMs !== undefined
              ? { disagreementMedianMs: selection.evidence.disagreementMedianMs } : {}),
            modelRevision: selection.evidence.modelRevision } });
      }
      subtitleVerification = subtitleVerificationEvidence(verification);

      const baseCaptions = capRes.captions as OrchCaption[];
      const { words: clockWords, fullText: clockText } = capRes;
      const rawWordModeCaptions = resolvedSubtitleCardLen !== "sentence"
        ? inLook(() => cardsByWordCount(clockWords, parseInt(resolvedSubtitleCardLen), clockText, cardBudgetSize))
        : baseCaptions;
      // Word mode rebuilds the cards from scratch. Use uncertainty from the
      // clock that actually won, including when CTC was off or unavailable.
      const appliedAcoustic = verification.acoustic?.applied;
      if (!appliedAcoustic && verification.method === "partial") {
        subtitleTimingSource = "partial_forced_alignment";
      }
      const ranges = appliedAcoustic ? verification.acoustic?.uncertainRanges : verification.partialRanges;
      const grouped = ranges?.length
        ? mergeUncertainCaptionCards(rawWordModeCaptions, ranges, capRes.fullText, maxCardCharsFor(cardBudgetSize))
        : rawWordModeCaptions;
      const wordModeCaptions = appliedAcoustic
        ? mergeShortAcousticCards(grouped, capRes.fullText, SUBTITLE_MIN_CARD_MS)
        : grouped;
      durMs = capRes.audioDurationMs || audioDurationMs;
      // 2b. Card Line Budget, once over the finished track (after LLM cards and merges): an
      //     over-budget card splits at Thai word boundaries; everything else is untouched.
      const budgetedCaptions = inLook(() => enforceCardLineBudget(wordModeCaptions, clockWords, clockText,
        resolvedSubtitleCardLen, cardBudgetSize));
      // 2c. Strip stray Markdown, raw ellipsis, and Thai spacing anomalies without altering
      //     spoken lexical tokens (preserving acoustic words[] alignment & Narration Master).
      const sanitizedCaptions = budgetedCaptions.map((c) => ({
        ...c,
        text: sanitizeSubtitleDisplayText(c.text),
      }));
      // 3. Deterministic timing repair: blank cards dropped, cards clamped inside the audio,
      //    monotonic, never shorter than the render floor.
      const repairedTiming = repairCaptionTiming(sanitizedCaptions, durMs);
      // Fresh word groups have no tags. Mirror the editor's hook/CTA assignment
      // after all splits and merges, without retagging edits or sentence cards.
      captions = !wantsSentenceCards && motionStarter
        ? tagRegroupedCaptions(repairedTiming.captions)
        : repairedTiming.captions;
      subtitleQa = validateSubtitleQuality({
        script: capRes.fullText,
        captions,
        audioDurationMs: durMs,
        timingSource: subtitleTimingSource,
        speechCoverage: subtitleSpeechCoverage,
        acousticWords: verification.acoustic?.applied ? capRes.words : undefined,
        cardLineBudget: { mode: resolvedSubtitleCardLen, size: cardBudgetSize },
      });
      if (subtitleQa.status !== "passed") {
        emitTelemetry({
          name: "subtitle_quality_report",
          category: subtitleQa.status === "failed" ? "error" : "pipeline",
          source: "server",
          step: "captions",
          status: subtitleQa.code,
          properties: {
            pipelineRunId,
            jobId,
            via: "mcp",
            provider,
            timingSource: subtitleTimingSource,
            repaired: repairedTiming.repaired,
            dropped: repairedTiming.dropped,
            verification: verification.status,
          },
        });
        // Only "nothing to show" stops a render (ADR 0056); every other finding is a report.
        if (subtitleQualityShouldFailJob(subtitleQa)) {
          throw new SubtitleAlignmentFailureError(
            `ไม่มีข้อความซับสำหรับคลิปนี้ (${subtitleQa.code}) — กรุณาตรวจสคริปต์แล้วลองใหม่`,
            subtitleQa.code,
            provider,
          );
        }
      }
    }

    // B-roll cadence PARITY with the web editor: group captions into ~4s windows so the
    // background holds one clip per window instead of cutting on every caption (the strobing
    // "พื้นหลังไม่เนียน / แล้วตัด"). Gated on the SAME flag as web so both surfaces stay in
    // lockstep. In window mode generate-config places one clip per window (ignoring
    // sceneClipCounts); subtitle timing is untouched.
    let effectiveContentPreflightId = job.contentPreflightId;
    // HERO-44 (b): a fill-it-yourself video plans its scenes too (when the jobs route gave
    // it a visual context), so Hero AI Image can fill its windows afterwards. The plan is
    // the only provider-side work it does; keywords and stock stay skipped below.
    const needsAiVisualPlan = input.stockSource === "kie-image" || input.stockSource === "auto-mix" || brollDisabled;
    let forceStockBroll = false;
    let awaitingContentPreflight = false;
    if (job.projectVisualContextJson) {
      try {
        const parsed = JSON.parse(job.projectVisualContextJson) as { state?: string };
        awaitingContentPreflight = parsed.state === "awaiting-content-preflight";
      } catch {
        awaitingContentPreflight = false;
      }
    }
    if (
      (needsAiVisualPlan || awaitingContentPreflight)
      && !effectiveContentPreflightId
      && job.projectId
      && job.projectVisualContextJson
    ) {
      try {
        const visualPlan = await ensureVideoJobContentPreflight({
          actor: {
            id: user.id,
            email: user.email,
            role: user.role,
            createdAt: user.createdAt,
          },
          projectId: job.projectId,
          videoJobId: jobId,
          narrativeSource: {
            kind: input.narrativeSourceKind ?? "creator-script",
            text: input.script,
            ...(input.targetClipCount ? { windowCount: input.targetClipCount } : {}),
            sceneContentPolicy: input.sceneContentPolicy
              ?? sceneContentPolicyFromPreference(input.brollRegionPreference),
          },
          brandVisualAccepted: true,
        });
        if (visualPlan.kind === "resolved") {
          effectiveContentPreflightId = visualPlan.preflight.id;
          emitTelemetry({
            name: "brand_visual_preflight_resolved",
            category: "performance",
            source: "server",
            step: "editor.step2",
            status: visualPlan.preflight.cached ? "cached" : "analyzed",
            properties: {
              projectId: job.projectId,
              preflightId: visualPlan.preflight.id,
              sourceKind: input.narrativeSourceKind ?? "creator-script",
              visualFormatId: visualPlan.preflight.suggestedVisualFormatId,
              treatmentPresetId: visualPlan.preflight.suggestedTreatment.presetId,
              beatCount: visualPlan.preflight.visualBeats.length,
              via: "script-worker",
            },
          });
        }
      } catch (error) {
        const degrade = contentPreflightStockDegradeReason({ analyzerError: error });
        if (degrade) {
          forceStockBroll = true;
          emitTelemetry({
            name: "brand_visual_preflight_degraded",
            category: "pipeline",
            source: "server",
            step: "editor.step2",
            status: "degraded",
            properties: {
              projectId: job.projectId,
              reason: degrade,
              via: "script-worker",
            },
          });
        } else if (needsAiVisualPlan && !brollDisabled) {
          throw error;
        } else {
          emitTelemetry({
            name: "first_clip_preflight_fail_open",
            category: "pipeline",
            source: "server",
            step: "editor.step2",
            status: "fail_open",
            properties: {
              projectId: job.projectId,
              message: error instanceof Error ? error.message : "content_preflight_failed",
            },
          });
        }
      }
    }
    const brollWindowMode = isInternalAiBetaEnabledFor(user, process.env.NEXT_PUBLIC_BROLL_WINDOW_MODE === "1");
    const brollWindowSec = Number(process.env.NEXT_PUBLIC_BROLL_WINDOW_SEC) || 4;
    // The web first-clip path can infer image beats while generating the preview.
    // For a motion starter, keep caption-paced cuts unless a plan was already
    // pinned at submission. Explicit counts, story timelines and templates win.
    const useMotionCadence = motionStarter && !job.contentPreflightId && !input.templateId
      && !input.targetClipCount && !input.storyBgVideos?.length && input.brollSource !== "external";
    const pinnedBrandVisualWindows = !useMotionCadence && effectiveContentPreflightId && job.projectVisualContextJson && job.projectId
      ? await narrativeVisualWindowsForPreflight({
          userId,
          projectId: job.projectId,
          preflightId: effectiveContentPreflightId,
        })
      : [];
    const pinnedBrandVisualWindowCount = pinnedBrandVisualWindows.length;
    const manualBrollCount = input.targetClipCount && input.targetClipCount > 0
      ? Math.min(60, Math.floor(input.targetClipCount))
      : Math.min(60, pinnedBrandVisualWindowCount);
    const timedCaptionInput = captions.map((caption) => ({
      startMs: caption.startMs,
      endMs: caption.endMs,
      text: caption.text,
    }));
    // Task 5: the pinned Style Pack's Pacing scales the window cadence
    // (PACING_CADENCE_MULTIPLIER — slow=1.6, normal=1, fast=0.7). Safe to
    // resolve here: `ensureVideoJobContentPreflight` above (if it ran) already
    // pinned the job's Project Visual Context, so this is a post-pin read —
    // same guarantee `resolveStockMood` relies on at the keywords step below.
    // `pacing` is `null` when no pack is pinned — the cadence multiplier below
    // treats that as ×1 (same as "normal"), but the AI-gen/auto-mix minHoldSec
    // default further down must NOT fire on `null` (see that call site).
    const pacing = await resolvePacing();
    const scriptCadenceMultiplier = pacing ? PACING_CADENCE_MULTIPLIER[pacing] : 1;
    const narrativeMinWindowMs = scriptCadenceMultiplier < 1
      ? Math.max(2_000, Math.round(AUTO_BROLL_MIN_WINDOW_MS * scriptCadenceMultiplier))
      : AUTO_BROLL_MIN_WINDOW_MS;
    const narrativeMaxWindowMs = scriptCadenceMultiplier > 1
      ? Math.min(10_000, Math.round(AUTO_BROLL_MAX_WINDOW_MS * scriptCadenceMultiplier))
      : AUTO_BROLL_MAX_WINDOW_MS;
    const narrativeAlignedWindows = pinnedBrandVisualWindowCount > 0
      ? buildNarrativeAlignedBrollWindows({
          captions: timedCaptionInput,
          words: capRes.words,
          spokenText: capRes.fullText,
          narrativeWindows: pinnedBrandVisualWindows.map((window) => window.text),
          audioEndMs: durMs,
          minWindowMs: narrativeMinWindowMs,
          maxWindowMs: narrativeMaxWindowMs,
        })
      : null;
    if (!brollDisabled && contentPreflightStockDegradeReason({
      pinnedWindowCount: pinnedBrandVisualWindowCount,
      narrativeAligned: Boolean(narrativeAlignedWindows),
    })) {
      forceStockBroll = true;
      emitTelemetry({
        name: "brand_visual_preflight_degraded",
        category: "pipeline",
        source: "server",
        step: "editor.step2",
        status: "degraded",
        properties: {
          projectId: job.projectId,
          reason: "narrative_mismatch",
          via: "script-worker",
        },
      });
    }
    // HERO-42: "none" means no auto B-roll. No keywords are extracted and no provider is
    // contacted, so the run spends no stock quota and no AI image credit. The frame is
    // painted from the brand palette by the composition instead.
    // HERO-44: the windows are still planned — always, even where window mode is off —
    // because they are the empty slots the customer fills in the editor afterwards.
    // A picked insert needs an indexed window even on accounts without the
    // optional window-mode flag. Preserve authored story/external timelines.
    const automaticTimeline = input.brollSource !== "external" && !input.storyBgVideos?.length;
    const stylePlan = styleMotionPlan({
      automaticTimeline, brollDisabled, snapshot: motionSnapshot,
      explicitOverrides: input.styleCommunityWindowOverrides,
    });
    const brollWindowsRaw = (narrativeAlignedWindows
      ?? (brollWindowMode || manualBrollCount > 0 || brollDisabled || (currentLook && stylePlan.needsWindows)
        ? manualBrollCount > 0
        ? buildFixedCountBrollWindows(
            timedCaptionInput,
            manualBrollCount,
            durMs,
          )
        : buildBrollWindows(
            timedCaptionInput,
            motionThemeId ? brollWindowSec * 0.68 : brollWindowSec,
            durMs,
            { cadenceMultiplier: pacing ? PACING_CADENCE_MULTIPLIER[pacing] : 1 },
          )
        : []));
    // HERO-62: same cap as the upload path — a fill-yourself window must never ask the
    // customer to hold one picture for 12-15s.
    // HERO-126 / HERO-156: automatic free Stock / Receipt-bounded AutoMix windows enforce
    // the 2.5–4.5s/shot pacing band (scaled by slow Style Pack pacing), leaving manual,
    // pure-AI, external, and narrative-aligned Brand Visual preflight windows untouched.
    const scriptShouldCapAuto = !brollDisabled && shouldCapAutoBrollWindows({
      brollDisabled,
      brollSource: input.brollSource,
      stockSource: input.stockSource,
      forceStockBroll,
      hasManualCount: manualBrollCount > 0,
      hasNarrativePreflightWindows: Boolean(narrativeAlignedWindows) || pinnedBrandVisualWindowCount > 0,
      maxAiImages: input.maxAiImages,
      autoMixWeights: input.autoMixWeights,
      autoMixProviders: input.autoMixProviders,
    });
    const scriptInitialHook = resolveInitialHeadlineHookFromJobInput(
      input as unknown as Record<string, unknown>,
      durMs,
      resolvedSubtitleDesign.verticalPos,
    );
    const scriptExplicitHookDisabled =
      typeof input.headlineHook === "object"
      && input.headlineHook !== null
      && input.headlineHook.enabled === false;
    const scriptHeadlineHookEndMs = scriptInitialHook?.enabled
      ? (scriptInitialHook.startMs ? 0 : scriptInitialHook.durationMs)
      : scriptExplicitHookDisabled ? 0 : titleToComeMs(input, input.script ?? "", durMs, !!clipStyleSlug);
    const scriptStockIsPaced = !brollDisabled && shouldCapAutoBrollWindows({
      brollDisabled,
      brollSource: input.brollSource,
      stockSource: input.stockSource,
      forceStockBroll,
      hasManualCount: Boolean(input.targetClipCount && input.targetClipCount > 0),
      hasNarrativePreflightWindows: false,
      maxAiImages: input.maxAiImages,
      autoMixWeights: input.autoMixWeights,
      autoMixProviders: input.autoMixProviders,
    });
    // An AI picture is described for one exact window. Without any to draw the cuts can move.
    const drawsPlannedPictures = Boolean(narrativeAlignedWindows) && !brollDisabled && !forceStockBroll
      && (input.stockSource === "kie-image" || (input.stockSource === "auto-mix" && input.maxAiImages !== 0));
    const cutsAreFixed = Boolean(input.targetClipCount && input.targetClipCount > 0) || drawsPlannedPictures;
    // One card for the script when the starter's layout holds every phrase, otherwise the
    // same layout again from where the last card stopped.
    const starterWindows = wholeStarter && manualBrollCount === 0 && !narrativeAlignedWindows
      ? planInsertWindows({
          templateId: wholeStarter.motionTemplate.templateId,
          script: input.script ?? "",
          captions: timedCaptionInput,
          words: capRes.words,
          audioEndMs: durMs,
        })
      : null;
    const look = directionFor([currentLook && input.title, input.script].filter(Boolean).join(" "), resolvedSubtitleDesign.fontFamily);
    const scriptClock = inJobLook(() => phraseClock({
      script: input.script ?? "", captions: timedCaptionInput, words: capRes.words, audioEndMs: durMs,
    }));
    const scriptTitle = scriptInitialHook?.enabled && !scriptInitialHook.startMs ? scriptInitialHook.headline
      : scriptHeadlineHookEndMs > 0 ? scriptHeadline(input.script ?? "").headline : undefined;
    const presenterSeconds = { mode: input.avatarMode, introSecs: input.avatarIntroSecs ?? 5, tailSecs: input.avatarTailSecs ?? 5 };
    // With no time to read a card, the background or the footage carries the moment under the caption.
    const cardsHaveRoom = !currentLook || hasRoomForCards(presenterSeconds, durMs);
    const studyPlan = motionThemeId && automaticTimeline && !stylePlan.picked && !starterWindows && !cutsAreFixed
      && look?.study && !look.narrative
      ? inJobLook(() => planStudyCards({
          study: look.study!, clock: scriptClock, captions: timedCaptionInput, audioEndMs: durMs, title: scriptTitle,
          presenter: input.avatarMode?.startsWith("bookend") ? presenterSeconds : null,
          numbers: resolvedSubtitleDesign.numberPoints !== false,
        }))
      : null;
    const scriptedMotionWindows = motionThemeId && manualBrollCount === 0
      && !narrativeAlignedWindows && Object.keys(input.styleCommunityWindowOverrides ?? {}).length === 0
      && !input.storyBgVideos?.length && input.brollSource !== "external"
      ? buildScriptedMotionWindows({
          script: input.script ?? "",
          captions: timedCaptionInput,
          audioEndMs: durMs,
          cadenceSec: brollWindowSec * 0.68,
          cadenceMultiplier: scriptCadenceMultiplier,
        })
      : null;
    const plannedWindows = starterWindows ?? studyPlan?.windows ?? scriptedMotionWindows ?? (brollDisabled
      ? capFillYourselfBrollWindows(brollWindowsRaw, timedCaptionInput)
      : scriptShouldCapAuto && brollWindowsRaw.length > 0
        ? capAutoBrollWindows(
            buildPacedAutoBrollWindows(
              timedCaptionInput,
              motionThemeId ? brollWindowSec * 0.68 : brollWindowSec,
              durMs,
              { cadenceMultiplier: scriptCadenceMultiplier },
            ),
            timedCaptionInput,
            {
              cadenceMultiplier: scriptCadenceMultiplier,
              enforcePacingWindow: true,
            },
          )
        : brollWindowsRaw);
    const rawBrollWindows = currentLook && motionThemeId && !starterWindows && !studyPlan && !cutsAreFixed
      ? keepAmountsWhole(plannedWindows, scriptClock, timedCaptionInput) : plannedWindows;
    // A clip style's preview shows one motion card; applying the style never asked for
    // it, so the render adds it here from the snapshot frozen at apply time. An insert
    // the customer picked wins, and windows that are not ours to replace are left alone:
    // motion themes (every window is already a card), fill-yourself, the customer's own
    // media and story plans. Windows whose AI image was planned ahead DO take the card —
    // every ai_image style on Hero AI Image renders that way, and fetch-stock skips the
    // image for the card's window exactly as it does for an insert the customer picked.
    // Fail-open: an unreadable project means no card, never a failed render.
    const styleMotionCard = inJobLook(() => planStyleCard({
      card: cardsHaveRoom ? stylePlan.card : null,
      comparison: cardsHaveRoom && motionThemeId && !studyPlan?.copy.includes(null) ? stylePlan.comparison : null,
      windows: rawBrollWindows,
      fixed: stylePlan.picked || cutsAreFixed,
      clock: scriptClock,
      captions: timedCaptionInput,
      headlineEndMs: scriptHeadlineHookEndMs,
      headlineOnTop: (scriptInitialHook?.topPercent ?? 20) <= 45,
      title: scriptTitle,
      clipLook: look,
      cut: (partCaptions, endMs, text) => motionThemeId
        ? buildScriptedMotionWindows({
            script: text, captions: partCaptions, audioEndMs: endMs,
            cadenceSec: brollWindowSec * 0.68, cadenceMultiplier: scriptCadenceMultiplier,
          })
        : scriptStockIsPaced
          ? capAutoBrollWindows(
              buildPacedAutoBrollWindows(partCaptions, brollWindowSec, endMs, { cadenceMultiplier: scriptCadenceMultiplier }),
              partCaptions,
              { cadenceMultiplier: scriptCadenceMultiplier, enforcePacingWindow: true },
            )
          : buildBrollWindows(partCaptions, brollWindowSec, endMs, { cadenceMultiplier: scriptCadenceMultiplier }),
    }));
    const styleWindowOverrides = inJobLook(() => placeStyleMotionCard({
      card: styleMotionCard.card,
      at: styleMotionCard.at,
      clipLook: look,
      windows: currentLook ? motionCopyWindows(styleMotionCard.windows, input.script) : styleMotionCard.windows,
      headlineEndMs: scriptHeadlineHookEndMs,
      explicitOverrides: wholeStarter
        ? Object.fromEntries(rawBrollWindows.map((_, i) => [String(i), wholeStarter]))
        : placeUnplacedInsert(input.styleCommunityWindowOverrides, styleMotionCard.windows.indexOf(firstClearWindow(
            styleMotionCard.windows, input.avatarMode?.startsWith("bookend") ? presenterSpans(input, durMs) : [],
          )!)),
      brandPalette: motionPalette,
      fontFamily: resolvedSubtitleDesign.fontFamily,
      accentColor: resolvedSubtitleDesign.accentColor,
    }));
    const brollWindows = styleWindowOverrides
      ? enforceMotionOverrideWindowMinHoldMs(
          styleMotionCard.windows,
          styleWindowOverrides,
          durMs,
          { minOpeningWindowMs: scriptHeadlineHookEndMs > 0 ? scriptHeadlineHookEndMs : 2_500 },
        )
      : rawBrollWindows;
    const studyCopy = studyPlan && styleMotionCard.windows === rawBrollWindows ? studyPlan.copy : undefined;
    const brollUnits = brollWindows.length > 0 ? brollWindowCaptions(brollWindows) : captions;

    // 3. Keywords
    await step("keywords", 40);
    const kw = brollDisabled
      ? { keywords: [] as string[] }
      : await caller.post<{ keywords: string[]; keywordsPerScene?: number; sceneClipCounts?: number[]; sceneDurations?: number[]; visualDirection?: string; keywordAlternatives?: string[][]; relevanceSpec?: unknown }>(
      "/api/videos/extract-keywords",
      {
        ...buildKeywordsPayload(brollUnits.map((c) => c.text), input.script, durMs, {
          brollRegionPreference: input.brollRegionPreference,
          brollVisualStyle: input.brollVisualStyle,
          stockMood: await resolveStockMood(),
        }),
        // v2 ขั้นสูง: จำนวนคลิปกำหนดเอง + ล็อก 1 window = 1 query ตามลำดับเวลาเมื่ออยู่ใน Window Mode
        ...(input.targetClipCount && input.targetClipCount > 0
          ? { targetClipCount: input.targetClipCount }
          : brollWindows.length > 0
            ? { targetClipCount: brollWindows.length }
            : {}),
      },
    );

    // 4. Stock
    await step("stock", 55);
    const aligned = alignBrollWindowsToKeywords(brollWindows, brollUnits, kw.keywords ?? [], kw.keywordAlternatives);
    const totalDur = aligned.windows.length > 0
      ? Math.round(durMs / 1000)
      : (kw.sceneDurations ?? []).reduce((a, b) => a + b, 0) || Math.round(durMs / 1000);
    // AI-gen sources (kie-image / auto-mix) SPEND kie credits per image — a transport
    // retry re-generates the entire batch (incident 07-03: 20+ images × 2). retries: 0.
    if (job.budgetQuoteId && forceStockBroll && input.stockSource === "kie-image") throw new VideoBudgetHoldError("unapproved_stock_fallback");
    const aiGenSource = !forceStockBroll && (input.stockSource === "kie-image" || input.stockSource === "auto-mix");
    const effectiveStockSource = forceStockBroll ? DEFAULT_STOCK_SOURCE : (input.stockSource ?? DEFAULT_STOCK_SOURCE);
    const stock = brollDisabled ? { results: [] as unknown[] } : await fetchStockWithHeroProviderRetry<{ results: unknown[] }>(
      {
        ...lookField(input.look),
        ...buildStockPayload(aligned.keywords, totalDur, effectiveStockSource, aligned.units, kw.visualDirection, aligned.alternatives, kw.relevanceSpec, {
          brollRegionPreference: input.brollRegionPreference,
          brollVisualStyle: input.brollVisualStyle,
          stockMood: await resolveStockMood(),
        }, aligned.windows.length > 0, aligned.windows, {
          fullScript: input.script,
        }),
        // v2 ขั้นสูง (Beta): โมเดลภาพ AI + แหล่ง Auto Mix — fetch-stock มี server default ให้ทั้งคู่
        ...(!forceStockBroll && input.kieModel ? { kieModel: input.kieModel } : {}),
        ...(!forceStockBroll && input.imageEngine ? { imageEngine: input.imageEngine } : {}),
        ...(!forceStockBroll && input.imageModel ? { imageModel: input.imageModel } : {}),
        // Direction applies even if this recipe has no featured motion card.
        ...(clipStyleSlug && automaticTimeline ? { stockNarrativeStyleSlug: clipStyleSlug } : {}),
        videoJobId: jobId,
        pipelineRunId,
        ...(!forceStockBroll && input.autoMixProviders?.length ? { autoMixProviders: input.autoMixProviders } : {}),
        ...(!forceStockBroll && input.autoMixWeights ? { autoMixWeights: input.autoMixWeights } : {}),
        ...(typeof input.maxAiImages === "number" && !forceStockBroll ? { maxAiImages: input.maxAiImages } : {}),
        // One card per clip: a second one in another layout would not look like the same style.
        ...(look?.narrative || styleMotionCard.at ? { allowMotionBeats: false } : typeof input.allowMotionBeats === "boolean"
          ? { allowMotionBeats: input.allowMotionBeats }
          : input.brollSource === "external"
            ? { allowMotionBeats: false }
            : {}),
        ...(scriptHeadlineHookEndMs > 0
          ? { headlineHookEndMs: scriptHeadlineHookEndMs, avoidOpeningHook: true }
          : { headlineHookEndMs: 0, avoidOpeningHook: false }),
        ...(input.title ? { clipTitle: input.title } : {}),
        ...(motionPalette?.length ? { motionBrandPalette: motionPalette } : {}),
        ...(resolvedSubtitleDesign.accentColor ? { motionAccentColor: resolvedSubtitleDesign.accentColor } : {}),
        ...(resolvedSubtitleDesign.fontFamily ? { motionFontFamily: resolvedSubtitleDesign.fontFamily } : {}),
        ...(input.stockProviders?.length ? { stockProviders: input.stockProviders } : {}),
        ...(styleWindowOverrides ? { styleCommunityWindowOverrides: styleWindowOverrides } : {}),
        // HERO-173: a still stays one picture per scene however long the scene runs, so a
        // long hold is cut into several shots of that picture instead. This holds when the
        // customer set a picture count too: eight pictures over four minutes are held for
        // half a minute each, which is where the cut matters most.
        splitLongStills: true,
      },
      !forceStockBroll && input.stockSource === "kie-image" && input.imageEngine === "runpod",
      aiGenSource,
    );
    // Windows left for the customer to fill request nothing from stock; reporting them
    // here would read as a provider shortfall.
    emitBrollStockInventory(brollDisabled ? 0 : aligned.windows.length, stock.results ?? []);

    // HERO-42: with B-roll off the frame is the account's brand palette. Read only
    // on that path, so accounts using B-roll pay nothing for it. A missing profile,
    // `languageMode: "none"` or unreadable JSON all fall through to an empty list,
    // which generate-config turns into the house default rather than a black frame.
    const resolveBrandPalette = async (): Promise<string[]> => {
      if (!job.projectId) return [];
      const project = await prisma.editorProject.findFirst({
        where: { id: job.projectId, userId },
        select: { brandProfileRevision: { select: { visualRecipeJson: true } } },
      });
      const raw = project?.brandProfileRevision?.visualRecipeJson;
      // Web creates a neutral first-clip brand. Use the same backdrop for
      // unpinned starters without creating a brand or overriding a saved one.
      if (motionStarter && !project?.brandProfileRevision && !job.projectVisualContextJson) {
        return createBlankBrandProfileSeed().visual.palette;
      }
      if (!raw) return [];
      try {
        const parsed = JSON.parse(raw) as { brandVisualLanguage?: { palette?: unknown } | null };
        const palette = parsed.brandVisualLanguage?.palette;
        return Array.isArray(palette) ? palette.filter((c): c is string => typeof c === "string") : [];
      } catch {
        return [];
      }
    };

    // 5. Config
    await step("config", 65);
    const backdropPalette = currentLook ? motionPalette : input.brandPalette;
    const resolvedBrandPalette = brollDisabled
      ? (backdropPalette?.length ? [...backdropPalette] : await resolveBrandPalette())
      : [];
    // Window mode → empty sceneClipCounts so generate-config takes the window branch (one clip
    // per window) instead of per-caption cycling; brollWindows below carries the spans (mirrors
    // web page.tsx runConfig). Otherwise keep the legacy 1-clip-per-caption path.
    const sceneClipCounts = aligned.windows.length > 0
      ? []
      : (captions.length === (kw.keywords ?? []).length ? captions.map(() => 1) : (kw.sceneClipCounts ?? []));
    // HERO-209: HERO-197 already paces Brand Visual narrative-aligned windows into
    // `[narrativeMinWindowMs, narrativeMaxWindowMs]`. Forward that pacing window into
    // `generate-config` and `/api/videos/render` for AutoMix/Stock preflight runs too
    // (preserving `isProtectedBrollSegment` on AI/motion/upload slots) so a short probed
    // Pexels clip swaps cleanly instead of trimming a 2.2s flash or compacting a 5.3s hold.
    const scriptShouldForwardPacingWindow =
      scriptShouldCapAuto || (Boolean(narrativeAlignedWindows) && scriptStockIsPaced);
    const scriptForwardedBrollPacingWindow: { minSec: number; maxSec: number } | false =
      scriptShouldForwardPacingWindow && !starterWindows
        ? {
            minSec: (narrativeAlignedWindows ? narrativeMinWindowMs : AUTO_BROLL_MIN_WINDOW_MS) / 1000,
            maxSec: narrativeAlignedWindows
              ? Number((narrativeMaxWindowMs / 1000).toFixed(2))
              : scriptCadenceMultiplier > 1
                ? Math.min(10, Number(((AUTO_BROLL_MAX_WINDOW_MS * scriptCadenceMultiplier) / 1000).toFixed(2)))
                : AUTO_BROLL_MAX_WINDOW_MS / 1000,
          }
        : false;
    const cfgRes = await caller.post<{ config: Record<string, unknown> }>(
      "/api/videos/generate-config",
      {
        ...lookField(input.look),
        ...(brollDisabled
          ? { brollDisabled: true, backgroundColors: resolvedBrandPalette }
          : {}),
        ...buildConfigPayload(
        captions, stockWithCards(stock.results ?? [], styleWindowOverrides, aligned.windows), tts.voiceUrl || "__story_real_moments__", durMs, captions.map((c) => c.text),
        kw.keywordsPerScene ?? 5, sceneClipCounts, kw.sceneDurations ?? [],
        aligned.windows.map((w) => ({ startMs: w.startMs, endMs: w.endMs })),
        // Task 5: when window mode is off (aligned.windows empty) and this is an AI-gen /
        // auto-mix source, hold each clip for the pack's PACING_MIN_HOLD_SEC[pacing] instead
        // of cutting on every caption — mirrors the web editor's targetCadenceSec(durationSec)
        // default (buildConfigPayload only includes it when brollWindows is empty).
        // No pack pinned (pacing === null) → omit minHoldSec entirely so the route's own
        // STOCK_MIN_HOLD_SEC / legacy default applies, exactly as before this task.
        aiGenSource && pacing ? PACING_MIN_HOLD_SEC[pacing] : undefined,
        scriptForwardedBrollPacingWindow,
      ),
      },
    );

    // 6. Base render (no burned subs) → poll
    await step("render", 75);
    const resolvedSfxMode = effectiveSfxMode(input.sfxMode ?? (motionThemeId ? "subtle" : undefined));
    const scriptMotionBrandCi = motionThemeId
      ? resolveMotionBrandCiFromPalette({
          themeId: motionThemeId,
          palette: resolvedBrandPalette.length > 0 ? resolvedBrandPalette : motionPalette,
          fontFamily: resolvedSubtitleDesign.fontFamily,
          accentColor: resolvedSubtitleDesign.accentColor,
        })
      : null;
    const rawScriptConfig = input.brollSource === "external"
      ? authorExternalMediaPlan(cfgRes.config)
      : cfgRes.config;
    // A window that starts or ends inside a phrase, or holds one row of several sentences, shows its
    // picture, and the captions say the words.
    const tornWindows = currentLook ? motionCopyWindows(aligned.windows, input.script).map((window) => window.torn) : [];
    const scriptConfiguredBgVideos = motionThemeId && scriptMotionBrandCi && Array.isArray((rawScriptConfig as { bgVideos?: unknown }).bgVideos)
      ? ((rawScriptConfig as { bgVideos: Array<Record<string, unknown>> }).bgVideos).map((seg, idx, arr) => {
          // The presenter is on screen here.
          if (!cardsHaveRoom || studyCopy?.[idx] === null) return seg;
          // The picked layout has no sure card for these words, so no other layout guesses one.
          if (currentLook && starterWindows && !styleWindowOverrides?.[String(idx)]) return seg;
          const winText = aligned.windows[idx]?.text ?? captions[idx]?.text ?? String(seg.keyword ?? "");
          const planned = inJobLook(() => planMotionSceneForWindow({
            themeId: motionThemeId,
            allowedTemplateIds: motionLayouts,
            propsOverride: studyCopy?.[idx] ?? undefined,
            windowIndex: idx,
            totalWindows: arr.length,
            spokenText: winText,
            clipTitle: input.title,
            brandCi: (currentLook ? look : undefined) ?? scriptMotionBrandCi,
            mascot: motionMascot,
          }));
          return {
            ...seg,
            src: buildMotionBrollUri(planned.templateId),
            provider: "motion" as const,
            brollEnabled: true,
            motionTemplate: tornWindows[idx] || currentLook && !studyCopy?.[idx] && planned.props?.items?.some(gluedRow) ? { ...planned, captionsSpeak: true } : planned,
          };
        })
      : undefined;
    const scriptBgmDuckSegments = input.bgmFile && !realMomentsStoryMode
      ? speechSegments({ words: capRes.words, captions })
      : [];
    const storyScaled = Array.isArray(input.storyBgVideos) && input.storyBgVideos.length > 0
      ? scaleStoryPlanToDuration(input.storyBgVideos, input.storyOverlays, durMs)
      : null;
    const scriptBaseBgVideos = scriptConfiguredBgVideos
      ?? (Array.isArray((rawScriptConfig as { bgVideos?: unknown }).bgVideos)
        ? ((rawScriptConfig as { bgVideos: Array<Record<string, unknown>> }).bgVideos)
        : undefined);
    const scriptPlacedBgVideos =
      !storyScaled && scriptBaseBgVideos && styleWindowOverrides
        ? applyStyleCommunityWindowOverridesToBgVideos(
            scriptBaseBgVideos,
            styleWindowOverrides,
          )
        : scriptConfiguredBgVideos;
    // A motion card in the opening seconds gives up its own header to the headline.
    const scriptTitleOver = titleOver(scriptInitialHook ?? titleToCome(input.script ?? "", scriptHeadlineHookEndMs, input.look, resolvedSubtitleDesign.look), timeCards(scriptPlacedBgVideos, capRes.words, captions) ?? [], resolvedSubtitleDesign.verticalPos, captions, capRes.words);
    const effectiveScriptConfiguredBgVideos =
      scriptPlacedBgVideos && scriptTitleOver.topPercent <= 45
        ? yieldMotionHeadersToHeadline(scriptPlacedBgVideos, scriptTitleOver.endMs ?? scriptHeadlineHookEndMs)
        : scriptPlacedBgVideos;
    const standaloneStoryOverlays = !storyScaled && Array.isArray(input.storyOverlays) && input.storyOverlays.length > 0
      ? normalizeStoryOverlays(input.storyOverlays, durMs)
      : [];
    // When `!input.previewMode` (direct 1-pass render + Step 8 burn), leave `sfxMode` off
    // `baseConfig` so Step 8's `SubtitleOverlayComposition` burn renders transition SFX
    // cleanly ONCE instead of double-baking SFX across both `baseConfig` and `burn`.
    const bakeSfxIntoBase = Boolean(input.previewMode) && resolvedSfxMode === "subtle";
    const baseConfig = {
      ...rawScriptConfig,
      ...lookField(input.look),
      ...(look ? { motionLook: look, motionLookTemplateId: input.templateSnapshot?.id ?? input.templateId } : {}),
      ...(realMomentsStoryMode ? { voiceFile: "" } : {}),
      ...(storyScaled
        ? {
            bgVideos: storyScaled.bgVideos,
            backgroundColors: undefined,
            ...(storyScaled.storyOverlays.length > 0 ? { storyOverlays: storyScaled.storyOverlays } : {}),
            ...(storyScaled.shotFaceZones.length > 0 ? { shotFaceZones: storyScaled.shotFaceZones } : {}),
          }
        : effectiveScriptConfiguredBgVideos || (look && scriptBaseBgVideos)
          ? { bgVideos: timeCards(
              directMotionWindows(effectiveScriptConfiguredBgVideos ?? scriptBaseBgVideos, look),
              capRes.words, captions) }
          : {}),
      ...(standaloneStoryOverlays.length > 0 ? { storyOverlays: standaloneStoryOverlays } : {}),
      ...(input.dualTikTokExport ? { dualTikTokExport: true } : {}),
      keywordPopups: [] as unknown[],
      ...(currentLook ? captionTrackField(storyScaled?.bgVideos ?? effectiveScriptConfiguredBgVideos ?? scriptBaseBgVideos, captions) : {}),
      ...(input.bgmFile
        ? {
            bgmFile: input.bgmFile,
            bgmVolume: input.bgmVolume ?? 0.12,
            ...(scriptBgmDuckSegments.length > 0 ? { bgmDuckSegments: scriptBgmDuckSegments } : {}),
          }
        : {}),
      ...(isBrollTransition(input.brollTransition) ? { brollTransition: input.brollTransition } : {}),
      ...(typeof input.punchZoom === "boolean" ? { punchZoom: input.punchZoom } : {}),
      ...(bakeSfxIntoBase ? { sfxMode: "subtle" as const } : {}),
    };
    const r1 = await caller.post<{ jobId: string }>("/api/videos/render", {
      shortVideoConfig: baseConfig, fps: RENDER_FPS, jpegQuality: RENDER_JPEG_QUALITY,
      parentJobId: jobId,
    });
    const baseUrl = await pollRender(caller, r1.jobId, (pct) => { void setJobStep(jobId, "render", 75 + Math.round(pct * 0.1)).catch(() => {}); }, { sleep, checkCanceled: cancelInFlightRender(r1.jobId) });
    // The base render owns the delivered video's single reservation for every success path,
    // including avatar composites. /api/heygen/composite publishes a paid marker for the
    // derived composite URL, allowing the later burn to stay free without moving the actual
    // minute/credit reservation. Refunding here would leave a successful avatar video with a
    // net-zero charge: base +1, refund -1, composite marker +0, burn +0.
    //
    // Terminal avatar/provider/burn failures are still settled by the failure paths below,
    // which refund this retained base reservation exactly once.

    // 6b. Avatar (optional) — generate + composite onto the base render.
    const finalBase = baseUrl;
    const avatarModel = "none";
    const avatarVideoUrl: string | null = null;
    const tailAvatarUrl: string | null = null;
    if (input.avatarMode && input.avatarMode !== "none") {
      // Defense-in-depth: the route only ever persists avatarMode together with a
      // resolved avatarId, but the worker reads inputJson directly — fail cleanly on a
      // malformed job rather than generating with avatarModel=undefined.
      if (!input.avatarId) throw new Error("avatar job missing avatarId");
      await step("avatar", 80);
      const introSecs = input.avatarIntroSecs ?? 5;
      const tailSecs = input.avatarTailSecs ?? 5;
      const preparedAudio = await prepareAvatarAudio(caller, {
        ttsAudioUrl: tts.voiceUrl,
        avatarMode: input.avatarMode,
        introSecs,
        tailSecs,
      });
      const startedAt = new Date();
      const checkpoint: AvatarProviderCheckpointV1 = {
        version: 1,
        provider: "heygen",
        phase: "intro_generate",
        providerStartedAt: startedAt.toISOString(),
        providerDeadlineAt: new Date(startedAt.getTime() + 2 * 60 * 60_000).toISOString(),
        baseUrl,
        voiceUrl: tts.voiceUrl,
        audioDurationMs: durMs,
        captions,
        words: capRes.words,
        fullText: capRes.fullText,
        subtitleTimingSource,
        speechCoverage: subtitleSpeechCoverage,
        // Carried so the resume path delivers the same evidence without re-aligning.
        subtitleVerification,
        baseConfig,
        avatar: {
          mode: input.avatarMode,
          id: input.avatarId,
          engine: input.avatarEngine ?? "avatar_iii",
          apiVersion: input.avatarEngine === "avatar_iv" || input.avatarEngine === "avatar_v" ? "v3" : "v2",
          ...(input.avatarEngine === "avatar_iv" || input.avatarEngine === "avatar_v"
            ? {
                introIdempotencyKey: avatarProviderIdempotencyKey({
                  accountId: userId,
                  jobId,
                  slot: "intro",
                  engine: input.avatarEngine,
                  avatarId: input.avatarId,
                  audioUrl: preparedAudio.introAudioUrl,
                }),
                ...(preparedAudio.tailAudioUrl
                  ? {
                      tailIdempotencyKey: avatarProviderIdempotencyKey({
                        accountId: userId,
                        jobId,
                        slot: "tail",
                        engine: input.avatarEngine,
                        avatarId: input.avatarId,
                        audioUrl: preparedAudio.tailAudioUrl,
                      }),
                    }
                  : {}),
              }
            : {}),
          introSecs,
          tailSecs,
          layout: {
            scale: Number.isFinite(input.avatarScale) ? Number(input.avatarScale) : 1,
            offsetX: Number.isFinite(input.avatarOffsetX) ? Number(input.avatarOffsetX) : 0,
            offsetY: Number.isFinite(input.avatarOffsetY) ? Number(input.avatarOffsetY) : 0,
          },
          introAudioUrl: preparedAudio.introAudioUrl,
          tailAudioUrl: preparedAudio.tailAudioUrl,
        },
      };
      if (!await persistProviderCheckpoint(checkpoint)) throw new Error(VIDEO_JOB_CANCELED_ERROR);
      await settleProviderAdvance(await advanceProvider(checkpoint, true));
      return;
    }

    // PREVIEW MODE (Editor v2): stop here — no burn, no gallery Video row (the web burn
    // step creates it, exactly like today's web flow; also avoids PROCESSING ghost rows).
    // outputJson v2 carries everything the editor's subtitle phase needs.
    if (input.previewMode) {
      const previewDuration = Date.now() - phaseStartedAt;
      timings.push([phaseName, previewDuration]);
      emitStage(phaseName, "done", previewDuration);
      const totalPreviewS = (Date.now() - jobStartedAt) / 1000;
      console.log(`[mcp-worker] job ${jobId} PREVIEW TIMINGS total=${totalPreviewS.toFixed(0)}s ${timings.map(([n, ms]) => `${n}=${(ms / 1000).toFixed(0)}s`).join(" ")} scenes=${captions.length} subMode=${resolvedSubtitleCardLen}`);
      await finishJob(jobId, {
        version: 2,
        mode: "preview",
        videoUrl: finalBase,
        subtitleQa,
        ...(jobWarnings.length > 0 ? { warnings: jobWarnings } : {}),
        subtitleEvidence: {
          captions,
          words: capRes.words,
          fullText: capRes.fullText,
          audioDurationMs: durMs,
          timingSource: subtitleTimingSource,
          speechCoverage: subtitleSpeechCoverage,
          verification: subtitleVerification,
        },
        preview: {
          captions,
          config: baseConfig,
          voiceUrl: tts.voiceUrl,
          voiceModel: realMomentsStoryMode ? "real-moments" : galleryVoiceModelForInput(input, user, provider),
          audioDurationMs: durMs,
          speechCoverage: subtitleSpeechCoverage,
          avatarModel,
          avatarVideoUrl,
          // ข้อมูล re-composite (จอแต่งซับปรับตำแหน่งอวตารได้โดยไม่เรียก HeyGen ใหม่)
          avatarMode: input.avatarMode ?? null,
          avatarIntroSecs: input.avatarIntroSecs ?? 5,
          avatarTailSecs: input.avatarTailSecs ?? 5,
          compositeBaseUrl: input.avatarMode && input.avatarMode !== "none" ? baseUrl : null,
          tailAvatarUrl,
          // word timeline สำหรับ "ความยาวการ์ด 1/2/3/4 คำ" ในจอแต่งซับ (regroup ฝั่ง
          // editor ด้วย timing เป๊ะ ไม่ต้อง interpolate) — MCP path (non-preview) ไม่แตะ
          words: capRes.words,
          fullText: capRes.fullText,
        },
      });
      // T8 (ADR 0063): see the avatar-resume site — enqueue only after the finish committed.
      // T5 (G6): a Held Preview never chains.
      if (input.mcpChainExport === true && input.mcpHold !== true) {
        await enqueueMcpChainExportSafely({ previewJobId: jobId, userId });
      }
      return;
    }

    // 7. Create Video row (PROCESSING)
    const created = await caller.post<{ id: string }>("/api/videos", {
      videoUrl: finalBase, audioUrl: tts.voiceUrl || null, thumbnail: null, script: input.script.trim() || null,
      avatarModel, avatarVideoUrl, voiceModel: realMomentsStoryMode ? "real-moments" : galleryVoiceModelForInput(input, user, provider),
      sceneCount: captions.length, renderConfig: baseConfig, status: "PROCESSING",
    });

    // 8. Burn subtitles onto the (possibly avatar-composited) base.
    await step("burn", 88);
    const scriptHook = resolveInitialHeadlineHookFromJobInput(
      input as unknown as Record<string, unknown>,
      durMs,
      resolvedSubtitleDesign.verticalPos,
    );
    const scriptBgVideos = Array.isArray((baseConfig as { bgVideos?: unknown })?.bgVideos)
      ? ((baseConfig as { bgVideos: Array<{ start?: number; brollEnabled?: boolean; src?: string }> }).bgVideos)
      : [];
    const scriptSfxCues = resolvedSfxMode === "subtle"
      ? planTransitionSfxCues({
          sfxMode: "subtle",
          hasOpeningHook: Boolean(scriptHook?.enabled && !scriptHook.startMs),
          headlineStartMs: scriptHook?.enabled ? scriptHook.startMs : undefined,
          brollStartTimesSec: scriptBgVideos
            .filter((v) => v && v.brollEnabled !== false && Boolean(v.src) && typeof v.start === "number")
            .map((v) => v.start as number),
          punchCueTimesSec: captions.filter((c) => c.tag === "hook").map((c) => c.startMs / 1000),
          totalDurationSec: durMs / 1000,
        })
      : undefined;
    const directBurnOverlay = buildBurnConfig(
      finalBase,
      captions,
      durMs,
      heroSubtitleDesign,
      RENDER_FPS,
      scriptHook && titleForPreview(scriptHook, baseConfig, resolvedSubtitleDesign.verticalPos, captions, capRes.words),
      resolvedSfxMode,
      scriptSfxCues,
      capRes.words,
    );
    const enrichedDirectBurnOverlay = {
      ...directBurnOverlay,
      ...(Array.isArray((baseConfig as { storyOverlays?: unknown }).storyOverlays)
        ? { storyOverlays: (baseConfig as { storyOverlays: unknown }).storyOverlays }
        : {}),
      ...(Array.isArray((baseConfig as { shotFaceZones?: unknown }).shotFaceZones)
        ? { shotFaceZones: (baseConfig as { shotFaceZones: unknown }).shotFaceZones }
        : {}),
      ...(isCurrentLook(resolvedSubtitleDesign.look) ? motionCardsField(baseConfig, { presenter: input }) : {}),
      ...(input.dualTikTokExport ? { dualTikTokExport: true } : {}),
    };
    const r2 = await caller.post<{ jobId: string }>("/api/videos/render", {
      subtitleOverlayConfig: enrichedDirectBurnOverlay,
      parentJobId: jobId,
    });
    const burnedUrl = await pollRender(caller, r2.jobId, (pct) => { void setJobStep(jobId, "burn", 88 + Math.round(pct * 0.1)).catch(() => {}); }, { sleep, checkCanceled: cancelInFlightRender(r2.jobId) });
    const directTikTokSoundUrl = resolveCompanionTikTokUrl(burnedUrl, Boolean(input.dualTikTokExport));

    const billingReceipt = process.env.RENDER_VIA_QUEUE === "1"
      ? await getVideoJobBillingReceipt({ videoJobId: jobId, userId })
      : null;
    if (billingReceipt && billingReceipt.status !== "settled") {
      throw new Error(`ตรวจสอบการคิดนาที/เครดิตไม่ผ่าน (${billingReceipt.code}) — ระบบหยุดก่อนส่งมอบงาน`);
    }

    // 9. Update Video row → COMPLETED (the gallery route is PATCH — see /api/videos/[id])
    await caller.patch(`/api/videos/${created.id}`, { videoUrl: burnedUrl, status: "COMPLETED" });

    // flush final phase + emit one-line breakdown for audits
    const finalDuration = Date.now() - phaseStartedAt;
    timings.push([phaseName, finalDuration]);
    emitStage(phaseName, "done", finalDuration); // final phase (burn) done
    const totalS = (Date.now() - jobStartedAt) / 1000;
    console.log(`[mcp-worker] job ${jobId} TIMINGS total=${totalS.toFixed(0)}s ${timings.map(([n, ms]) => `${n}=${(ms / 1000).toFixed(0)}s`).join(" ")} scenes=${captions.length} subMode=${resolvedSubtitleCardLen}`);

    await finishJob(jobId, {
      videoUrl: burnedUrl,
      ...(directTikTokSoundUrl ? { tiktokSoundVideoUrl: directTikTokSoundUrl } : {}),
      videoId: created.id,
      subtitleQa,
      ...(jobWarnings.length > 0 ? { warnings: jobWarnings } : {}),
      subtitleEvidence: {
        captions,
        words: capRes.words,
        fullText: capRes.fullText,
        audioDurationMs: durMs,
        timingSource: subtitleTimingSource,
        speechCoverage: subtitleSpeechCoverage,
        verification: subtitleVerification,
      },
      ...(billingReceipt ? { billingReceipt } : {}),
    });
  } catch (e) {
    if (e instanceof StaleWebApplyError) {
      await failJob(jobId, { code: "stale_revision", message: e.message });
      return;
    }
    const budgetFailure = pipelineFailureDetails(e);
    if (e instanceof VideoBudgetHoldError || budgetFailure?.code === "confirmation_required") {
      await holdVideoBudget(userId, jobId, e instanceof VideoBudgetHoldError ? e : new VideoBudgetHoldError(budgetFailure?.reason ?? "downstream_budget", budgetFailure?.additional ?? {}));
      return;
    }
    const message = e instanceof Error ? e.message : "internal error";
    const pipelineFailure = pipelineFailureDetails(e);
    const contentPreflightFailure = contentPreflightFailureDetails(e);
    // Unknown-error labeling only (P0056 hotfix, review rounds 1-2 / R31+R34): never changes
    // WHICH errors are thrown — AvatarProviderFailureError / HeroVoiceProviderFailureError /
    // SubtitleAlignmentFailureError / content-preflight below all keep their deliberate,
    // specific copy verbatim. This is only reached for everything else. See
    // classifyUnknownStepFailure for the verbatim-vs-prefixed decision, which reads the
    // CAUSE's content — a route envelope is no proof that a message is customer copy.
    const isPipelineApiCause = e instanceof PipelineApiError;
    const unknownFailureCause = isPipelineApiCause ? e.message : (pipelineFailure?.message ?? message);
    const httpErrorBody =
      e instanceof PipelineHttpError && e.body && typeof e.body === "object" && !Array.isArray(e.body)
        ? (e.body as Record<string, unknown>)
        : null;
    const httpErrorDetail = typeof httpErrorBody?.detail === "string" ? httpErrorBody.detail : undefined;
    const httpBodyError = typeof httpErrorBody?.error === "string" ? httpErrorBody.error : undefined;
    const rawUnknownFailureCode = isPipelineApiCause
      ? e.code
      : (pipelineFailure?.code ?? `${phaseName || "unknown"}_unknown`);
    const unknownFailureCode = classifyStepFailureCode({
      phaseName,
      code: rawUnknownFailureCode,
      cause: unknownFailureCause,
      detail: httpErrorDetail,
      bodyError: httpBodyError,
    });
    const { message: unknownFailureMessage } = classifyUnknownStepFailure({
      phaseName,
      code: unknownFailureCode,
      cause: unknownFailureCause,
    });
    if (message === VIDEO_JOB_CANCELED_ERROR) {
      console.log(`[mcp-worker] job ${jobId} canceled by user at step=${phaseName} — stopping cleanly`);
      const reason = `video_${phaseName || "unknown"}_canceled`;
      let settlementPending = false;
      try {
        const imageSettlement = await refundSettledVideoImageBatch({ userId, videoJobId: jobId, reason });
        if (imageSettlement.pendingJobs > 0) settlementPending = true;
      } catch (settlementError) {
        settlementPending = true;
        console.error(`[mcp-worker] canceled job ${jobId} failed to refund image batch`, settlementError);
      }
      try {
        const result = await refundVideoJobTerminalRenderReservations({
          videoJobId: jobId,
          userId,
          reason,
        });
        if (result.kind === "in_flight") settlementPending = true;
      } catch (settlementError) {
        settlementPending = true;
        console.error(`[mcp-worker] canceled job ${jobId} failed to refund render reservations`, settlementError);
      }
      await prisma.videoJob.updateMany({
        where: { id: jobId, userId, status: "canceled" },
        data: settlementPending
          ? {
              reservationRefundPending: true,
              reservationRefundReason: reason,
              reservationRefundAttempts: { increment: 1 },
            }
          : {
              reservationRefundPending: false,
              reservationRefundReason: null,
              reservationRefundAttempts: { increment: 1 },
            },
      });
      return; // status is already 'canceled'; don't overwrite with failed
    }
    const settlementReason = `video_${phaseName || "unknown"}_failed`;
    const unknownAvatarProviderOutcome = e instanceof AvatarProviderFailureError
      && e.failure.outcome === "unknown";
    let financialSettlementPending = false;
    if (!unknownAvatarProviderOutcome) {
      try {
        const imageSettlement = await refundSettledVideoImageBatch({
          userId,
          videoJobId: jobId,
          reason: settlementReason,
        });
        if (imageSettlement.pendingJobs > 0) financialSettlementPending = true;
      } catch (settlementError) {
        financialSettlementPending = true;
        console.error(`[mcp-worker] job ${jobId} failed to refund settled image batch`, settlementError);
      }
    }
    if (!unknownAvatarProviderOutcome && renderReservationStages.has(phaseName)) {
      const result = await refundVideoJobTerminalRenderReservations({
        videoJobId: jobId,
        userId,
        reason: settlementReason,
      }).catch((settlementError) => {
        console.error(`[mcp-worker] job ${jobId} failed to refund render reservations`, settlementError);
        return null;
      });
      if (!result || result.kind === "in_flight") financialSettlementPending = true;
    }
    const reservationRefundReason = financialSettlementPending
      ? settlementReason
      : e instanceof AvatarProviderFailureError
        ? e.reservationRefundReason
        : undefined;
    emitStage(phaseName, "error", Date.now() - phaseStartedAt, { message: scrubSecrets(message) });
    await failJob(jobId, e instanceof AvatarProviderFailureError
      ? {
          message: e.failure.message,
          code: e.failure.reason ?? e.failure.code,
          provider: e.failure.provider,
          ...(reservationRefundReason ? { reservationRefundReason } : {}),
        }
      : e instanceof HeroVoiceProviderFailureError
        ? {
            message: e.message,
            code: e.code,
            provider: "omnivoice",
            ...(financialSettlementPending ? { reservationRefundReason: settlementReason } : {}),
          }
      : e instanceof SubtitleAlignmentFailureError
        ? {
            message: e.message,
            code: `subtitle_alignment_${e.code}`,
            ...(e.provider ? { provider: e.provider } : {}),
            ...(financialSettlementPending ? { reservationRefundReason: settlementReason } : {}),
          }
      : contentPreflightFailure
        ? {
            ...contentPreflightFailure,
            ...(financialSettlementPending ? { reservationRefundReason: settlementReason } : {}),
          }
      : {
          message: unknownFailureMessage,
          code: unknownFailureCode,
          ...(pipelineFailure?.provider ? { provider: pipelineFailure.provider } : {}),
          ...(financialSettlementPending ? { reservationRefundReason: settlementReason } : {}),
        });
  }
}
