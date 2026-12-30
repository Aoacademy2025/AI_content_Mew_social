import path from "path";
import fs from "fs";
import os from "os";
import { randomBytes } from "crypto";
import { resolveOffthreadCacheBytes } from "@/lib/offthread-cache";
import { remotionSourceFingerprint } from "./remotion-bundle-pointer";
import { signalRemotionAacPriming } from "@/lib/render/aac-priming";
import {
  checkFastSubtitleBurnEligibility,
  renderFastSubtitleBurn, muxEditedVoice,
} from "@/lib/render/burn-overlay-compositor";
import {
  applyPrerenderedMotionWindows,
  checkFastBrollRenderEligibility,
  getFastBrollCacheDir,
  planFastBrollMotionHybrid,
  renderFastBrollComposition,
} from "@/lib/render/fast-broll-compositor";
import { clientRenderConfig } from "@/lib/render/client-config";
import { ensureRemotionNormalizedBgVideos } from "@/lib/render/ensure-remotion-broll";
import { createRenderProgressForwarder } from "@/lib/render/progress-forwarder";
import { normalizeFinalAudioLoudness } from "@/lib/render/loudness-normalize";
import { createDualTikTokSoundMp4 } from "@/lib/render/dual-social-export";
import { readLoanwordStore } from "@/lib/thai-loanwords-runtime";
import {
  sanitizeRenderFallbackReason,
  type RenderEngineKind,
  type RenderResult,
} from "@/lib/render/types";
export { sanitizeRenderFallbackReason, type RenderEngineKind };
import type { CancelSignal } from "@remotion/renderer";
import {
  getBundleInProgress,
  setBundleInProgress,
  getActiveRenderCount,
  getActiveRenderSlots,
  getRenderSlotQueueLength,
  withRenderSlot,
  retainRemotionBundle,
} from "@/app/api/videos/render/cancel-registry";

/**
 * Fully-resolved render input the core consumes to produce an MP4. The legacy
 * route builds this (req-bound asset resolution, baseUrl, caching) and the
 * future worker will build it from the persisted RenderPayload. Everything here
 * is render-intrinsic: composition routing flags, already-resolved configs
 * (absolute URLs), duration/size overrides, and the bundle entry point.
 */
export type ResolvedRenderInput = {
  // composition routing (mutually-exclusive modes)
  isSubtitleOverlay: boolean;
  isShortVideo: boolean;
  isAvatarMode: boolean;
  // resolved per-mode input props
  resolvedSubtitleConfig: any;
  resolvedShortConfig: any;
  resolvedScenes: any;
  audioUrl: string | null;
  captionsData: unknown;
  avatarVideoUrl: string | null;
  // avatar caption-overlay overrides
  captionStyleId?: string;
  customCaptionStyle?: unknown;
  positionY?: number;
  fontSizeOverride?: number;
  fontWeightOverride?: number;
  // non-avatar size/duration overrides
  durationInFrames: number;
  customWidth?: number;
  customHeight?: number;
  fps: number;
  /** Show HERO watermark overlay on this render (FREE-tier only, default false) */
  watermark?: boolean;
  requestedJpegQuality?: unknown;
  // bundle + output locations
  entryPoint: string;
  bundlePublicDir: string;
  rendersDir: string;
  // shared bundle cache (process-level, lives on the caller so it is reused
  // across requests and survives hot-reloads — passed by reference)
  bundleCache: {
    get(): { location: string | null; mtime: string };
    set(location: string | null, mtime: string): void;
  };
};

/**
 * Optional render-orchestration hooks. These are NOT the render itself — they
 * let the caller observe/abort the render WITHOUT runRender ever touching the
 * job store, quota, or notifications (those stay caller-owned). All are
 * fail-open / no-op when omitted, so the core stays pure.
 */
export type RunRenderHooks = {
  /** Telemetry: a Remotion bundle had to be rebuilt mid-render. */
  recordBundleRetry?: (stage: string, reason: string) => Promise<void> | void;
  /** Telemetry: renderMedia is about to start (after slot acquired). */
  onRenderStart?: (info: {
    compositionId: string;
    activeJobs: number;
    activeRenderSlots: number;
    renderSlotLimit: number;
    renderQueueWaitMs: number;
    cpuCount: number;
    renderConcurrency: number;
    freeMemGb: number;
    fps: number;
    jpegQuality: number;
  }) => Promise<void> | void;
  /** Telemetry: render finished successfully. */
  onRenderDone?: (info: {
    compositionId: string;
    activeJobs: number;
    activeRenderSlots: number;
    renderSlotLimit: number;
    renderQueueWaitMs: number;
    renderConcurrency: number;
    freeMemGb: number;
    outputMb: number | null;
    renderEngine: "fast-burn" | "fast-broll" | "hybrid-motion" | "remotion";
    fallbackReason: string | null;
    hybridFallbackReason: string | null;
    motionCached: number | null;
    motionRendered: number | null;
    motionPreRenderMs: number | null;
    fastBrollMs: number | null;
    fastBrollSegmentsMs: number | null;
    fastBrollAudioMs: number | null;
    fastBrollStitchMs: number | null;
    cachedWindows: number | null;
    encodedWindows: number | null;
    loudnormMs: number | null;
  }) => Promise<void> | void;
  /**
   * Supersession check. Returns true if this job has been superseded by a newer
   * one in the same scope; runRender then aborts cleanly by throwing a tagged
   * SupersededError (caller swallows it). Bookkeeping (job-state write, refund)
   * is fully owned by this callback in the caller.
   */
  checkSuperseded?: (stage: string) => Promise<boolean> | boolean;
  /**
   * Called inside the render slot, immediately after renderMedia succeeds and
   * BEFORE the success telemetry — the exact point where the legacy route ran
   * clearCancelHandles() + finishJob() + the "render_complete" supersession
   * check. Return true to abort cleanly (superseded): runRender throws a tagged
   * SupersededError. This preserves the legacy ordering (release bundle ref +
   * decrement active count BEFORE the render slot is released).
   */
  onRenderSucceeded?: () => Promise<boolean> | boolean;
  /** Register the renderMedia cancel handle with the caller's cancel registry. */
  onCancelHandle?: (cancel: () => void) => void;
  /**
   * The render is waiting behind the render-slot concurrency limit. Carries the
   * 1-based queue position so the caller can surface it (the legacy route wrote
   * queuePosition into the progress file here). Fired once, before slot acquire.
   */
  onQueued?: (position: number) => void;
};

/** Thrown when the caller's checkSuperseded() reports this job was superseded. */
export class SupersededError extends Error {
  readonly stage: string;
  constructor(stage: string) {
    super(`render superseded at ${stage}`);
    this.name = "SupersededError";
    this.stage = stage;
  }
}

function getRenderJobConcurrencyLimit(): number {
  const cpuMax = Math.max(1, Math.min(4, os.cpus().length));
  const raw = Number(process.env.RENDER_JOB_CONCURRENCY);
  if (!Number.isFinite(raw) || raw < 1) return 1;
  return Math.max(1, Math.min(cpuMax, Math.floor(raw)));
}

function remotionBundleMissingReason(error: unknown): string | null {
  const text =
    error instanceof Error
      ? `${error.name} ${error.message} ${error.stack ?? ""}`
      : String(error);
  const mentionsBundle =
    /remotion-webpack-bundle|index\.html|getStaticCompositions|serveUrl|Remotion project/i.test(text);
  const looksMissing =
    /does not exist|could not be found|not found|404|ENOENT|verify that it is a Remotion project/i.test(text);
  return mentionsBundle && looksMissing ? text.slice(0, 220) : null;
}

/**
 * The render core: bundle -> selectComposition -> renderMedia -> output.
 * Moved verbatim from src/app/api/videos/render/route.ts (the in-process render
 * body) so the legacy route and a future worker share ONE render implementation.
 *
 * Pure render: it never touches the job store, never reserves/refunds quota, and
 * never writes setRenderJob. Progress flows through ctx.onProgress, cancellation
 * through ctx.cancelSignal, and the result is returned (never written). Telemetry
 * and supersession are caller-owned, supplied via optional hooks.
 */
export async function runRender(
  payload: ResolvedRenderInput,
  ctx: {
    jobId: string;
    onProgress: (pct: number, phase?: string) => void;
    cancelSignal: CancelSignal;
    cancel?: () => void;
    hooks?: RunRenderHooks;
  },
): Promise<RenderResult> {
  // webpackIgnore prevents Turbopack from statically analyzing these imports
  // and traversing into esbuild native binaries (README.md, .node files).
  // serverExternalPackages ensures they're loaded from node_modules at runtime.
  const { bundle } = await import(/* webpackIgnore: true */ "@remotion/bundler" as string);
  const { renderMedia, selectComposition } = await import(
    /* webpackIgnore: true */ "@remotion/renderer" as string
  );

  const { jobId, onProgress, cancelSignal } = ctx;
  const hooks = ctx.hooks ?? {};
  const {
    isSubtitleOverlay,
    isShortVideo,
    isAvatarMode,
    resolvedSubtitleConfig: givenSubtitleConfig,
    resolvedShortConfig: givenShortConfig,
    resolvedScenes,
    audioUrl,
    captionsData,
    avatarVideoUrl,
    captionStyleId,
    customCaptionStyle,
    positionY,
    fontSizeOverride,
    fontWeightOverride,
    durationInFrames,
    customWidth,
    customHeight,
    fps,
    requestedJpegQuality,
    entryPoint,
    bundlePublicDir,
    rendersDir,
    bundleCache,
    watermark,
  } = payload;
  // A queued job is stored in between, so it is cleaned here as well as in the route.
  const resolvedSubtitleConfig = clientRenderConfig(givenSubtitleConfig);
  const voiceEdited = isSubtitleOverlay && resolvedSubtitleConfig?.audioMix?.voiceEdited === true;
  const resolvedShortConfig = clientRenderConfig(givenShortConfig);

  // HERO-145: forward integer % / phase changes AND periodic same-percentage liveness
  // heartbeats so long FFmpeg stages (fast-broll Stage 3 xfade / fast-burn) keep
  // `render-worker.ts`'s 120s stall watchdog refreshed.
  // Remotion can report 100 before the edited mix and its companion have been muxed.
  let voiceProgress = 0;
  const voiceHeartbeat = () => onProgress(99, "normalizing_audio");
  const voiceAbort = voiceEdited ? new AbortController() : undefined;
  const progressForwarder = createRenderProgressForwarder((pct, phase) => {
    if (voiceEdited) voiceProgress = Math.max(voiceProgress, Math.min(99, pct));
    onProgress(voiceEdited ? voiceProgress : pct, phase);
  });
  let cancelTriggered = false;
  if (typeof cancelSignal === "function") {
    cancelSignal(() => {
      cancelTriggered = true;
      voiceAbort?.abort();
    });
  }

  const checkSuperseded = async (stage: string) => {
    if (hooks.checkSuperseded && (await hooks.checkSuperseded(stage))) {
      throw new SupersededError(stage);
    }
  };
  const recordBundleRetry = async (stage: string, reason: string) => {
    await hooks.recordBundleRetry?.(stage, reason);
  };

  const remotionFingerprint = remotionSourceFingerprint();

  // Reuse the shared cached bundle when its fingerprint matches and index.html
  // is present, otherwise build once under a global lock (concurrent jobs await
  // the same build, not a 2nd one that would OOM the VPS).
  const ensureBundle = async (forceRebuild = false): Promise<string> => {
    if (forceRebuild) {
      bundleCache.set(null, "");
    }
    const cached = bundleCache.get();
    if (
      !forceRebuild &&
      cached.location &&
      remotionFingerprint === cached.mtime &&
      fs.existsSync(path.join(cached.location, "index.html"))
    ) {
      console.log(`[Render] reusing cached bundle at ${cached.location}`);
      return cached.location;
    }
    let inFlight = getBundleInProgress();
    if (!inFlight) {
      console.log("[Render] building new webpack bundle...");
      inFlight = bundle({
        entryPoint,
        publicDir: bundlePublicDir,
        webpackOverride: (config: Record<string, unknown>) =>
          process.env.REMOTION_DISABLE_WEBPACK_FS_CACHE === "1"
            ? { ...config, cache: false }
            : config,
      })
        .then((loc: string) => {
          bundleCache.set(loc, remotionFingerprint);
          setBundleInProgress(null);
          console.log(`[Render] bundle ready at ${loc}`);
          return loc;
        })
        .catch((err: unknown) => {
          setBundleInProgress(null);
          throw err;
        });
      setBundleInProgress(inFlight);
    } else {
      console.log("[Render] waiting for concurrent bundle to finish...");
    }
    return inFlight!; // non-null after the branch above (assigned or already in-flight)
  };

  // Bundle ref-counting (PR #73): hold a ref on the in-use bundle so the
  // tmp-cleanup cron / a concurrent render's cleanup cannot delete it mid-render
  // (TOCTOU). Retain on each set, release the prior, and release whatever is
  // held in the finally below — for the whole render, exactly as the legacy
  // route's useBundleLocation/releaseBundleRef did.
  let bundleLocation = "";
  const bundleRefs: { release: (() => void) | null } = { release: null };
  const useBundleLocation = (nextLocation: string) => {
    bundleRefs.release?.();
    bundleLocation = nextLocation;
    bundleRefs.release = retainRemotionBundle(nextLocation);
  };

  try {
  const compositionId = isSubtitleOverlay
    ? "SubtitleOverlayComposition"
    : isShortVideo
    ? "ShortVideoComposition"
    : isAvatarMode
    ? "AvatarComposition"
    : "VideoComposition";

  const effectiveShortConfig = isShortVideo
    ? {
        ...resolvedShortConfig,
        durationInFrames:
          resolvedShortConfig?.durationInFrames > 0
            ? resolvedShortConfig.durationInFrames
            : durationInFrames,
        watermark: Boolean(watermark ?? resolvedShortConfig?.watermark ?? false),
      }
    : null;
  const fastBrollPrecheck = isShortVideo
    ? checkFastBrollRenderEligibility(effectiveShortConfig)
    : ({ eligible: false, reason: "not_short_video" } as const);

  // Hydrate DB-backed dynamic Thai loanwords + approved compounds into Remotion
  // inputProps so headless Chromium line-breaking matches MCP worker & Editor V2.
  // Fail-open: if the DB read fails, Remotion uses the bundled static seeds.
  let thaiWordBreaks: { loanwords: string[]; compounds: string[]; denylist: string[] } | undefined;
  if (isSubtitleOverlay || (isShortVideo && !fastBrollPrecheck.eligible)) {
    try {
      const store = await readLoanwordStore();
      thaiWordBreaks = {
        loanwords: store.words,
        compounds: store.compounds ?? [],
        denylist: store.denylist,
      };
    } catch (e) {
      console.warn("[Render] failed to load dynamic Thai word breaks (using static seeds):", e instanceof Error ? e.message : e);
    }
  }
  const hybridMotionPlan =
    isShortVideo && !fastBrollPrecheck.eligible && fastBrollPrecheck.reason === "motion_broll_present"
      ? planFastBrollMotionHybrid(effectiveShortConfig, {
          width: customWidth || 1080,
          height: customHeight || 1920,
          fps: fps || 30,
          durationInFrames:
            effectiveShortConfig && effectiveShortConfig.durationInFrames > 0
              ? effectiveShortConfig.durationInFrames
              : durationInFrames,
          thaiWordBreaks: thaiWordBreaks ?? resolvedShortConfig?.thaiWordBreaks,
        })
      : ({ eligible: false, reason: fastBrollPrecheck.eligible ? "pure_fast_broll" : fastBrollPrecheck.reason } as const);
  const inputProps = isSubtitleOverlay
    ? { ...resolvedSubtitleConfig, ...(thaiWordBreaks && !resolvedSubtitleConfig?.thaiWordBreaks ? { thaiWordBreaks } : {}) }
    : isShortVideo
    ? { ...resolvedShortConfig, watermark: watermark ?? false, ...(thaiWordBreaks && !resolvedShortConfig?.thaiWordBreaks ? { thaiWordBreaks } : {}) }
    : isAvatarMode
    ? {
        avatarVideoUrl,
        captions: captionsData,
        captionStyleId: captionStyleId ?? "tiktok",
        customCaptionStyle: customCaptionStyle ?? null,
        positionY: positionY ?? 85,
        fontSizeOverride: fontSizeOverride ?? 0,
        fontWeightOverride: fontWeightOverride ?? 0,
      }
    : { scenes: resolvedScenes, audioUrl: audioUrl ?? null, captionSegments: captionsData, watermark: watermark ?? false };
  // Remotion runs compositions inside its own browser process. Public Next env
  // values are not present there unless we pass them explicitly; use one object
  // for metadata selection and every render page so preview/burn rollback cannot
  // disagree on subtitle sizing.
  const remotionEnvVariables = {
    NEXT_PUBLIC_SUBTITLE_FIT_V2: process.env.NEXT_PUBLIC_SUBTITLE_FIT_V2 ?? "1",
  };

  const fastBurnPrecheck = isSubtitleOverlay
    ? checkFastSubtitleBurnEligibility(inputProps)
    : ({ eligible: false, reason: "not_subtitle_overlay" } as const);
  const selectCompositionProps =
    fastBurnPrecheck.eligible && Number(resolvedSubtitleConfig?.durationInFrames) > 0
      ? { ...inputProps, omitBaseVideo: true }
      : inputProps;

  const selectCurrentComposition = () =>
    selectComposition({
      serveUrl: bundleLocation,
      id: compositionId,
      inputProps: selectCompositionProps,
      envVariables: remotionEnvVariables,
      timeoutInMilliseconds: 120000,
    });
  const applyCompositionOverrides = (
    target: Awaited<ReturnType<typeof selectComposition>>,
  ) => {
    if (isSubtitleOverlay && resolvedSubtitleConfig?.durationInFrames > 0) {
      target.durationInFrames = resolvedSubtitleConfig.durationInFrames;
      if (customWidth) target.width = customWidth;
      if (customHeight) target.height = customHeight;
    } else if (isShortVideo && resolvedShortConfig?.durationInFrames > 0) {
      target.durationInFrames = resolvedShortConfig.durationInFrames;
    } else if (!isAvatarMode && !isSubtitleOverlay) {
      target.durationInFrames = durationInFrames;
      if (customWidth) target.width = customWidth;
      if (customHeight) target.height = customHeight;
    }
    return target;
  };

  let composition: Awaited<ReturnType<typeof selectComposition>> | null = null;
  const ensureRemotionComposition = async (): Promise<Awaited<ReturnType<typeof selectComposition>>> => {
    if (composition) return composition;
    useBundleLocation(await ensureBundle());
    // TOCTOU guard: a concurrent render's tmp-cleanup (or the media-cleanup cron)
    // can delete the shared bundle between ensureBundle() and selectComposition()
    // below → "index.html could not be found" 404. If it vanished, drop the cache
    // and rebuild once.
    if (!fs.existsSync(path.join(bundleLocation, "index.html"))) {
      console.log(`[Render] cached bundle ${bundleLocation} vanished before composition — rebuilding`);
      await recordBundleRetry("pre_composition", "bundle index.html missing before selectComposition");
      useBundleLocation(await ensureBundle(true));
    }
    try {
      composition = applyCompositionOverrides(await selectCurrentComposition());
    } catch (error) {
      const reason = remotionBundleMissingReason(error);
      if (!reason) throw error;
      console.log(`[Render] bundle missing at selectComposition for job=${jobId} — rebuilding once`);
      await recordBundleRetry("select_composition", reason);
      useBundleLocation(await ensureBundle(true));
      composition = applyCompositionOverrides(await selectCurrentComposition());
    }
    return composition;
  };

  if (!(isShortVideo && (fastBrollPrecheck.eligible || hybridMotionPlan.eligible))) {
    await ensureRemotionComposition();
  }
  await checkSuperseded("bundle");

  // Render outputs are served world-readable by /api/renders, so the filename is the
  // only thing protecting a paid user's private video — use 128-bit crypto randomness
  // (was 6 base36 chars, trivially guessable within the render's time window).
  const filename = `render-${Date.now()}-${randomBytes(16).toString("hex")}.mp4`;
  const outputLocation = path.join(rendersDir, filename);

  const renderSlotLimit = getRenderJobConcurrencyLimit();
  const queuePosition =
    getActiveRenderSlots() >= renderSlotLimit ? getRenderSlotQueueLength() + 1 : 0;
  if (queuePosition > 0) {
    hooks.onQueued?.(queuePosition);
    console.log(`[Render] job=${jobId} queued at position ${queuePosition} (limit=${renderSlotLimit})`);
  }

  const renderQueueStartedAt = Date.now();

  await withRenderSlot(renderSlotLimit, async () => {
    const renderQueueWaitMs = Date.now() - renderQueueStartedAt;
    await checkSuperseded("render_slot");
    onProgress(0, "rendering");

    const cpuCount = os.cpus().length;
    const freeMemGb = os.freemem() / (1024 * 1024 * 1024);
    const isCriticalLowMem = freeMemGb < 0.8;
    const isLowResourceHost = process.env.RENDER_LOW_RESOURCE === "1" || freeMemGb < 2.0;
    // Scale down threads-per-job as more CPU-heavy renderMedia slots run in parallel.
    const activeJobs = Math.max(1, getActiveRenderCount());
    const activeRenderSlots = Math.max(1, getActiveRenderSlots());
    const totalThreadBudget = Math.max(1, cpuCount - 1);
    const requestedConcurrency = Number(process.env.RENDER_CONCURRENCY);
    // RENDER_CONCURRENCY env var always wins — lets ecosystem.config.js override RAM check
    const renderConcurrency =
      Number.isFinite(requestedConcurrency) && requestedConcurrency > 0
        ? Math.min(Math.max(1, requestedConcurrency), cpuCount)
        : isCriticalLowMem
        ? 1
        : isLowResourceHost
        ? Math.max(1, Math.floor(totalThreadBudget / activeRenderSlots))
        : Math.max(1, Math.floor(totalThreadBudget / activeRenderSlots));
    const requestedOffthreadCacheMb = Number(process.env.RENDER_OFFTHREAD_CACHE_MB);
    // Scale down cache per job when running many renderMedia slots in
    // parallel; hard-capped at 1.5GB inside the resolver (PR-4 guardrail).
    const baseCacheMb = isCriticalLowMem ? 32 : isLowResourceHost ? 64 : 128;
    const offthreadVideoCacheSizeInBytes = resolveOffthreadCacheBytes({
      requestedMb: requestedOffthreadCacheMb,
      baseCacheMb,
      activeRenderSlots,
    });
    const jpegQualityFromEnv = process.env.RENDER_JPEG_QUALITY
      ? Number(process.env.RENDER_JPEG_QUALITY)
      : null;
    const jpegQuality =
      jpegQualityFromEnv ??
      (Number.isFinite(Number(requestedJpegQuality)) && Number(requestedJpegQuality) > 0
        ? Number(requestedJpegQuality)
        : isCriticalLowMem
        ? 75
        : isLowResourceHost
        ? 80
        : 95);
    const isWindows = process.platform === "win32";
    const chromiumArgs = [
      "--disable-dev-shm-usage",
      "--disable-gpu",
      "--no-zygote",
      "--no-sandbox",
      "--js-flags=--max-old-space-size=512",
      "--disable-extensions",
      "--disable-background-networking",
      "--disable-default-apps",
      "--gpu-process-limit=0",
      ...(isWindows ? [] : ["--disable-features=OutOfBlinkCors"]),
    ];
    console.log(
      `[Render] starting with concurrency=${renderConcurrency} (cpus=${cpuCount}), slots=${activeRenderSlots}/${renderSlotLimit}, queueWaitMs=${renderQueueWaitMs}, lowResource=${isLowResourceHost}, freeMemGb=${freeMemGb.toFixed(
        2,
      )}, offthread=${offthreadVideoCacheSizeInBytes}`,
    );
    await hooks.onRenderStart?.({
      compositionId,
      activeJobs,
      activeRenderSlots,
      renderSlotLimit,
      renderQueueWaitMs,
      cpuCount,
      renderConcurrency,
      freeMemGb: Number(freeMemGb.toFixed(2)),
      fps,
      jpegQuality,
    });

    if (ctx.cancel) hooks.onCancelHandle?.(ctx.cancel);

    const chromiumOptions = {
      disableWebSecurity: true,
      ignoreCertificateErrors: true,
      gl: "swiftshader" as const,
      args: chromiumArgs,
    };

    let completedViaFastBurn = false;
    let completedViaFastBroll = false;
    let completedViaHybridMotion = false;
    let renderFallbackReason: string | null = null;
    let hybridFallbackReason: string | null = null;
    let telemetryMotionCached: number | null = null;
    let telemetryMotionRendered: number | null = null;
    let telemetryMotionPreRenderMs: number | null = null;
    let telemetryFastBrollMs: number | null = null;
    let telemetryFastBrollSegmentsMs: number | null = null;
    let telemetryFastBrollAudioMs: number | null = null;
    let telemetryFastBrollStitchMs: number | null = null;
    let telemetryCachedWindows: number | null = null;
    let telemetryEncodedWindows: number | null = null;
    if (isSubtitleOverlay && fastBurnPrecheck.eligible) {
      let fastBurnRetriedForBundle = false;
      while (true) {
        try {
          const activeComposition = await ensureRemotionComposition();
          const fastOutcome = await renderFastSubtitleBurn({
            jobId,
            composition: activeComposition,
            serveUrl: bundleLocation,
            inputProps,
            envVariables: remotionEnvVariables,
            rendersDir,
            outputLocation,
            concurrency: renderConcurrency,
            chromiumOptions,
            cancelSignal,
            onProgress: (pct, phase) => {
              progressForwarder.report(pct, phase ?? "rendering");
            },
          });
          if (fastOutcome.status === "rendered") {
            completedViaFastBurn = true;
          } else {
            renderFallbackReason = sanitizeRenderFallbackReason(fastOutcome.reason) ?? "fast_burn_skipped";
            console.log(
              `[Render] fast subtitle burn skipped (${fastOutcome.reason}) for job=${jobId} — falling back to renderMedia`,
            );
            progressForwarder.reset();
          }
          break;
        } catch (error) {
          const reason = remotionBundleMissingReason(error);
          if (fastBurnRetriedForBundle || !reason) throw error;
          fastBurnRetriedForBundle = true;
          console.log(`[Render] bundle missing during fast burn for job=${jobId} — rebuilding once`);
          await recordBundleRetry("fast_burn", reason);
          try {
            if (fs.existsSync(outputLocation)) fs.rmSync(outputLocation, { force: true });
          } catch {}
          useBundleLocation(await ensureBundle(true));
          composition = applyCompositionOverrides(await selectCurrentComposition());
          progressForwarder.reset();
          await checkSuperseded("render_bundle_retry");
        }
      }
    } else if (isSubtitleOverlay && !fastBurnPrecheck.eligible) {
      renderFallbackReason = sanitizeRenderFallbackReason(fastBurnPrecheck.reason) ?? "fast_burn_ineligible";
      console.log(
        `[Render] fast subtitle burn disabled (${fastBurnPrecheck.reason}) for job=${jobId} — using renderMedia`,
      );
    } else if (isShortVideo && fastBrollPrecheck.eligible && effectiveShortConfig) {
      try {
        const fastBrollOutcome = await renderFastBrollComposition({
          jobId,
          cfg: effectiveShortConfig,
          rendersDir,
          outputLocation,
          width: customWidth || 1080,
          height: customHeight || 1920,
          fps: fps || 30,
          durationInFrames:
            effectiveShortConfig.durationInFrames > 0
              ? effectiveShortConfig.durationInFrames
              : durationInFrames,
          cancelSignal,
          onProgress: (pct, phase) => {
            progressForwarder.report(pct, phase ?? "rendering");
          },
        });
        if (fastBrollOutcome.status === "rendered") {
          completedViaFastBroll = true;
          telemetryFastBrollMs = Math.max(0, Math.round(fastBrollOutcome.durationMs));
          telemetryFastBrollSegmentsMs = Math.max(0, Math.round(fastBrollOutcome.stageTimingsMs.segments));
          telemetryFastBrollAudioMs = Math.max(0, Math.round(fastBrollOutcome.stageTimingsMs.audio));
          telemetryFastBrollStitchMs = Math.max(0, Math.round(fastBrollOutcome.stageTimingsMs.stitch));
          telemetryCachedWindows = fastBrollOutcome.cachedWindows;
          telemetryEncodedWindows = fastBrollOutcome.encodedWindows;
          console.log(
            `[Render] fast b-roll render completed for job=${jobId} ` +
              `(cached=${fastBrollOutcome.cachedWindows}, encoded=${fastBrollOutcome.encodedWindows}, ${fastBrollOutcome.durationMs}ms)`,
          );
        } else {
          renderFallbackReason = sanitizeRenderFallbackReason(fastBrollOutcome.reason) ?? "fast_broll_skipped";
          console.log(
            `[Render] fast b-roll render skipped (${fastBrollOutcome.reason}) for job=${jobId} — falling back to renderMedia`,
          );
          progressForwarder.reset();
          await ensureRemotionComposition();
        }
      } catch (fastBrollErr) {
        if (fastBrollErr instanceof SupersededError) throw fastBrollErr;
        await checkSuperseded("fast_broll_fallback");
        const errMessage =
          fastBrollErr instanceof Error ? fastBrollErr.message : String(fastBrollErr);
        if (cancelTriggered || /got cancelled|cancelSignal|Request closed/i.test(errMessage)) {
          throw fastBrollErr;
        }
        try {
          if (fs.existsSync(outputLocation)) fs.rmSync(outputLocation, { force: true });
        } catch {}
        renderFallbackReason = "fast_broll_threw";
        console.warn(
          `[Render] fast b-roll render threw for job=${jobId} (${errMessage}) — falling back to renderMedia`,
        );
        progressForwarder.reset();
        await ensureRemotionComposition();
      }
    } else if (isShortVideo && !fastBrollPrecheck.eligible && hybridMotionPlan.eligible && effectiveShortConfig) {
      // HERO-157: Pre-render ONLY the `motion://` windows via Remotion into the fast-broll
      // segment cache, then composite the full multi-segment clip on FFmpeg instead of
      // falling back to 20-minute headless Chromium software rendering for the entire video.
      const hybridStartedAt = Date.now();
      try {
        const motionCacheDir = getFastBrollCacheDir();
        fs.mkdirSync(motionCacheDir, { recursive: true });
        const uniqueMotionByKey = new Map<string, (typeof hybridMotionPlan.windows)[number]>();
        for (const win of hybridMotionPlan.windows) {
          if (!uniqueMotionByKey.has(win.cacheKey)) {
            uniqueMotionByKey.set(win.cacheKey, win);
          }
        }
        const uniqueMotionWindows = Array.from(uniqueMotionByKey.values());
        let motionCached = 0;
        let motionRendered = 0;
        let bundleReadyForMotion = false;
        const hybridWidth = customWidth || 1080;
        const hybridHeight = customHeight || 1920;
        const hybridFps = fps || 30;

        for (let idx = 0; idx < uniqueMotionWindows.length; idx += 1) {
          if (cancelTriggered) throw new Error("hybrid motion pre-render got cancelled");
          await checkSuperseded("hybrid_motion_prerender");
          const win = uniqueMotionWindows[idx]!;
          let hit = false;
          try {
            const st = fs.statSync(win.cachePath);
            if (st.isFile() && st.size >= 256) {
              hit = true;
              const nowDate = new Date();
              try {
                fs.utimesSync(win.cachePath, nowDate, nowDate);
              } catch {}
            }
          } catch {}

          if (hit) {
            motionCached += 1;
            progressForwarder.report(
              Math.round(((idx + 1) / Math.max(1, uniqueMotionWindows.length)) * 24),
              "rendering",
            );
            continue;
          }

          if (!bundleReadyForMotion) {
            useBundleLocation(await ensureBundle());
            if (!fs.existsSync(path.join(bundleLocation, "index.html"))) {
              await recordBundleRetry("hybrid_motion_pre", "bundle index.html missing before motion pre-render");
              useBundleLocation(await ensureBundle(true));
            }
            bundleReadyForMotion = true;
          }

          const tmpMotionMp4 = `${win.cachePath}.tmp-${process.pid}-${Date.now()}-${idx}.mp4`;
          let motionBundleRetried = false;
          try {
            while (true) {
              try {
                const motionComp = await selectComposition({
                  serveUrl: bundleLocation,
                  id: "ShortVideoComposition",
                  inputProps: win.singleWindowShortConfig as unknown as Record<string, unknown>,
                  envVariables: remotionEnvVariables,
                  timeoutInMilliseconds: 120000,
                });
                motionComp.width = hybridWidth;
                motionComp.height = hybridHeight;
                motionComp.fps = hybridFps;
                motionComp.durationInFrames = win.totalWindowFrames;

                await renderMedia({
                  composition: motionComp,
                  serveUrl: bundleLocation,
                  codec: "h264",
                  muted: true,
                  outputLocation: tmpMotionMp4,
                  inputProps: win.singleWindowShortConfig as unknown as Record<string, unknown>,
                  envVariables: remotionEnvVariables,
                  timeoutInMilliseconds: 600000,
                  concurrency: renderConcurrency,
                  cancelSignal,
                  x264Preset: "superfast",
                  crf: 18,
                  jpegQuality,
                  offthreadVideoCacheSizeInBytes,
                  chromiumOptions,
                  onProgress: ({ progress }: { progress: number }) => {
                    const base = (idx / Math.max(1, uniqueMotionWindows.length)) * 24;
                    const slice = (1 / Math.max(1, uniqueMotionWindows.length)) * 24;
                    progressForwarder.report(Math.round(base + progress * slice), "rendering");
                  },
                });
                break;
              } catch (motionErr) {
                const reason = remotionBundleMissingReason(motionErr);
                if (motionBundleRetried || !reason) throw motionErr;
                motionBundleRetried = true;
                console.log(`[Render] bundle missing during hybrid motion pre-render for job=${jobId} — rebuilding once`);
                await recordBundleRetry("hybrid_motion", reason);
                try {
                  if (fs.existsSync(tmpMotionMp4)) fs.rmSync(tmpMotionMp4, { force: true });
                } catch {}
                useBundleLocation(await ensureBundle(true));
                await checkSuperseded("hybrid_motion_bundle_retry");
              }
            }
            const renderedStat = fs.statSync(tmpMotionMp4);
            if (!renderedStat.isFile() || renderedStat.size < 256) {
              throw new Error(`hybrid motion pre-render produced empty MP4 for window=${win.bgVideoIndex}`);
            }
            fs.renameSync(tmpMotionMp4, win.cachePath);
            motionRendered += 1;
          } finally {
            try {
              if (fs.existsSync(tmpMotionMp4)) fs.rmSync(tmpMotionMp4, { force: true });
            } catch {}
          }
        }

        const motionPreRenderElapsedMs = Math.max(0, Date.now() - hybridStartedAt);
        const resolvedMotionMap = new Map<number, { mp4Path: string; durationSec: number }>();
        for (const win of hybridMotionPlan.windows) {
          resolvedMotionMap.set(win.bgVideoIndex, {
            mp4Path: win.cachePath,
            durationSec: win.durationSec,
          });
        }
        const hybridConfig = applyPrerenderedMotionWindows(effectiveShortConfig, resolvedMotionMap);
        const fastBrollOutcome = await renderFastBrollComposition({
          jobId,
          cfg: hybridConfig,
          rendersDir,
          outputLocation,
          width: hybridWidth,
          height: hybridHeight,
          fps: hybridFps,
          durationInFrames:
            hybridConfig.durationInFrames > 0 ? hybridConfig.durationInFrames : durationInFrames,
          cancelSignal,
          onProgress: (pct, phase) => {
            const scaledPct = Math.min(95, Math.round(25 + (pct / 100) * 70));
            progressForwarder.report(scaledPct, phase ?? "rendering");
          },
        });
        if (fastBrollOutcome.status === "rendered") {
          completedViaFastBroll = true;
          completedViaHybridMotion = true;
          telemetryMotionCached = motionCached;
          telemetryMotionRendered = motionRendered;
          telemetryMotionPreRenderMs = motionPreRenderElapsedMs;
          telemetryFastBrollMs = Math.max(0, Math.round(fastBrollOutcome.durationMs));
          telemetryFastBrollSegmentsMs = Math.max(0, Math.round(fastBrollOutcome.stageTimingsMs.segments));
          telemetryFastBrollAudioMs = Math.max(0, Math.round(fastBrollOutcome.stageTimingsMs.audio));
          telemetryFastBrollStitchMs = Math.max(0, Math.round(fastBrollOutcome.stageTimingsMs.stitch));
          telemetryCachedWindows = fastBrollOutcome.cachedWindows;
          telemetryEncodedWindows = fastBrollOutcome.encodedWindows;
          console.log(
            `[Render] hybrid fast b-roll render completed for job=${jobId} ` +
              `(motionCached=${motionCached}, motionRendered=${motionRendered}, ` +
              `cached=${fastBrollOutcome.cachedWindows}, encoded=${fastBrollOutcome.encodedWindows}, ` +
              `totalMs=${Date.now() - hybridStartedAt})`,
          );
        } else {
          renderFallbackReason = sanitizeRenderFallbackReason(fastBrollOutcome.reason) ?? "hybrid_motion_skipped";
          hybridFallbackReason = renderFallbackReason;
          console.log(
            `[Render] hybrid fast b-roll render skipped (${fastBrollOutcome.reason}) for job=${jobId} — falling back to renderMedia`,
          );
          progressForwarder.reset();
          await ensureRemotionComposition();
        }
      } catch (hybridErr) {
        if (hybridErr instanceof SupersededError) throw hybridErr;
        await checkSuperseded("hybrid_fast_broll_fallback");
        const errMessage = hybridErr instanceof Error ? hybridErr.message : String(hybridErr);
        if (cancelTriggered || /got cancelled|cancelSignal|Request closed/i.test(errMessage)) {
          throw hybridErr;
        }
        try {
          if (fs.existsSync(outputLocation)) fs.rmSync(outputLocation, { force: true });
        } catch {}
        renderFallbackReason = "hybrid_motion_threw";
        hybridFallbackReason = "hybrid_motion_threw";
        console.warn(
          `[Render] hybrid fast b-roll render threw for job=${jobId} (${errMessage}) — falling back to renderMedia`,
        );
        progressForwarder.reset();
        await ensureRemotionComposition();
      }
    } else if (isShortVideo && !fastBrollPrecheck.eligible) {
      renderFallbackReason = sanitizeRenderFallbackReason(fastBrollPrecheck.reason) ?? "fast_broll_ineligible";
      hybridFallbackReason = hybridMotionPlan.eligible
        ? null
        : (sanitizeRenderFallbackReason(hybridMotionPlan.reason) ?? "hybrid_ineligible");
      console.log(
        `[Render] fast b-roll render disabled (${fastBrollPrecheck.reason}; hybrid=${hybridMotionPlan.eligible ? "yes" : hybridMotionPlan.reason}) for job=${jobId} — using renderMedia`,
      );
    }

    if (!completedViaFastBurn && !completedViaFastBroll) {
      if (isShortVideo && effectiveShortConfig && Array.isArray(effectiveShortConfig.bgVideos)) {
        await ensureRemotionNormalizedBgVideos({
          bgVideos: effectiveShortConfig.bgVideos,
          rendersDir,
          jobId,
          isCancelled: () => cancelTriggered,
        });
      }
      const activeComposition = await ensureRemotionComposition();
      let renderMediaRetriedForBundle = false;
      while (true) {
        try {
          await renderMedia({
            composition: activeComposition,
            serveUrl: bundleLocation,
            codec: "h264",
            // Signal the AAC encoder priming in the MP4 edit list so the voice is not 42.7 ms late
            // per render (85.3 ms after a burn). See aac-priming.ts.
            ffmpegOverride: signalRemotionAacPriming,
            ...(voiceEdited ? { muted: true } : {}),
            outputLocation,
            inputProps,
            envVariables: remotionEnvVariables,
            timeoutInMilliseconds: 7200000,
            concurrency: renderConcurrency,
            cancelSignal,
            x264Preset: isLowResourceHost ? "faster" : "medium",
            jpegQuality,
            offthreadVideoCacheSizeInBytes,
            chromiumOptions,
            onProgress: ({
              progress,
              renderedFrames,
            }: {
              progress: number;
              renderedFrames?: number;
            }) => {
              const pct = progress * 100;
              const p = Math.round(pct);
              progressForwarder.report(pct, "rendering");
              if (p % 5 === 0) {
                console.log(`[Render] ${p}% (${renderedFrames ?? "?"} frames) job=${jobId}`);
              }
            },
          });
          break;
        } catch (error) {
          const reason = remotionBundleMissingReason(error);
          if (renderMediaRetriedForBundle || !reason) throw error;
          renderMediaRetriedForBundle = true;
          console.log(`[Render] bundle missing during renderMedia for job=${jobId} — rebuilding once`);
          await recordBundleRetry("render_media", reason);
          try {
            if (fs.existsSync(outputLocation)) fs.rmSync(outputLocation, { force: true });
          } catch {}
          useBundleLocation(await ensureBundle(true));
          composition = applyCompositionOverrides(await selectCurrentComposition());
          progressForwarder.reset();
          await checkSuperseded("render_bundle_retry");
        }
      }
      if (voiceAbort) {
        await muxEditedVoice(inputProps, outputLocation, rendersDir, activeComposition.fps, activeComposition.durationInFrames,
          voiceAbort.signal, voiceHeartbeat);
      }
    }

    // Legacy ordering: clearCancelHandles() + finishJob() + the "render_complete"
    // supersession check ran here, after renderMedia and before success telemetry.
    // The caller does that bookkeeping inside this hook; true => superseded.
    if (hooks.onRenderSucceeded && (await hooks.onRenderSucceeded())) {
      throw new SupersededError("render_complete");
    }

    // EP5 backlog #8 + HERO-141: final export audio loudness (isSubtitleOverlay) AND ShortVideo
    // preview / broll-rerender parity (-14 LUFS, opt-out via PREVIEW_AUDIO_LOUDNORM=0).
    // Fails open: a skip or an error here never fails the render.
    // A voice edit already received its final loudness pass on floating point
    // PCM before the first AAC encode. Never normalize that result a second time.
    const shouldNormalizeAudio =
      (isSubtitleOverlay && !voiceEdited) || (isShortVideo && process.env.PREVIEW_AUDIO_LOUDNORM !== "0");
    let telemetryLoudnormMs: number | null = null;
    if (shouldNormalizeAudio) {
      const loudnormStartedAt = Date.now();
      const loudnormHeartbeat = setInterval(() => onProgress(99, "normalizing_audio"), 10_000);
      let loudness: Awaited<ReturnType<typeof normalizeFinalAudioLoudness>>;
      try {
        loudness = await normalizeFinalAudioLoudness(outputLocation).catch((error) => {
          console.warn(`[Render] loudness normalization threw for job=${jobId}:`, error);
          return { applied: false, reason: "threw" } as const;
        });
      } finally {
        clearInterval(loudnormHeartbeat);
        telemetryLoudnormMs = Math.max(0, Date.now() - loudnormStartedAt);
      }
      if (loudness.applied) {
        console.log(`[Render] job=${jobId} loudness normalized ${loudness.beforeLufs.toFixed(1)} → ${loudness.targetLufs} LUFS`);
      } else {
        console.log(`[Render] job=${jobId} loudness normalization skipped: ${loudness.reason}`);
      }
    }

    // Story Director Dual Social Export: stream-copy rendered H.264 pixels + clean voice/clip-audio/SFX (-14 LUFS, zero BGM).
    const wantsDualTikTok = Boolean(
      (isSubtitleOverlay && resolvedSubtitleConfig?.dualTikTokExport)
      || (isShortVideo && resolvedShortConfig?.dualTikTokExport),
    );
    if (wantsDualTikTok && fs.existsSync(outputLocation)) {
      const candidateTikTokFile = filename.replace(/\.mp4$/i, "-tiktok-nobgm.mp4");
      const candidateTikTokPath = path.join(rendersDir, candidateTikTokFile);
      const activeCfg = isSubtitleOverlay ? resolvedSubtitleConfig : resolvedShortConfig;
      const voiceSrc = isSubtitleOverlay
        ? (activeCfg?.audioMix?.voiceFile ?? activeCfg?.voiceFile ?? null)
        : (activeCfg?.voiceFile ?? null);
      const voiceVol = isSubtitleOverlay
        ? (activeCfg?.audioMix?.voiceVolume ?? 1)
        : (activeCfg?.voiceVolume ?? 1);
      const rawBgVideos = Array.isArray(activeCfg?.bgVideos) ? activeCfg.bgVideos : [];
      const clipAudioSources = rawBgVideos
        .filter((v: Record<string, unknown>) => v && v.brollEnabled !== false && v.keepClipAudio === true && typeof v.src === "string")
        .map((v: Record<string, unknown>) => ({
          src: String(v.src),
          startSec: Number(v.start) || 0,
          endSec: Number(v.end) || 0,
          clipOffsetSec: Number(v.clipOffset) || 0,
          volume: typeof v.clipAudioVolume === "number" ? v.clipAudioVolume : 1,
          playbackRate: typeof v.playbackRate === "number" ? v.playbackRate : 1,
        }));
      const effectiveDurationFrames = composition
        ? composition.durationInFrames
        : isShortVideo && resolvedShortConfig?.durationInFrames > 0
          ? resolvedShortConfig.durationInFrames
          : durationInFrames;
      const effectiveFps = composition ? composition.fps || 30 : fps || 30;
      const dualResult = await createDualTikTokSoundMp4({
        masterMp4Path: outputLocation,
        outputMp4Path: candidateTikTokPath,
        durationSec: Math.max(1, effectiveDurationFrames / effectiveFps),
        voiceSource: voiceSrc,
        voiceVolume: voiceVol,
        ...(voiceAbort ? {
          voiceEdited: true, voiceBaseVolume: activeCfg.audioMix.voiceBaseVolume,
          signal: voiceAbort.signal, onHeartbeat: voiceHeartbeat,
        } : {}),
        clipAudioSources,
        sfxCues: Array.isArray(activeCfg?.sfxCues) ? activeCfg.sfxCues : undefined,
        sfxMode: activeCfg?.sfxMode,
        headlineStartMs: activeCfg?.headlineHook?.enabled ? activeCfg.headlineHook.startMs : undefined,
        storyOverlays: Array.isArray(activeCfg?.storyOverlays) ? activeCfg.storyOverlays : undefined,
      }).catch((err) => {
        voiceAbort?.signal.throwIfAborted();
        return { ok: false as const, reason: String(err) };
      });
      if (dualResult.ok) {
        console.log(`[Render] job=${jobId} dual TikTok Sound MP4 ready -> ${candidateTikTokFile}`);
      } else {
        console.warn(`[Render] job=${jobId} dual TikTok Sound MP4 skipped: ${dualResult.reason}`);
      }
    }

    const renderEngine: RenderEngineKind = completedViaFastBurn
      ? "fast-burn"
      : completedViaHybridMotion
        ? "hybrid-motion"
        : completedViaFastBroll
          ? "fast-broll"
          : "remotion";
    onProgress(100, "done");
    await hooks.onRenderDone?.({
      compositionId,
      activeJobs,
      activeRenderSlots,
      renderSlotLimit,
      renderQueueWaitMs,
      renderConcurrency,
      freeMemGb: Number(freeMemGb.toFixed(2)),
      outputMb: fs.existsSync(outputLocation)
        ? Number((fs.statSync(outputLocation).size / (1024 * 1024)).toFixed(1))
        : null,
      renderEngine,
      fallbackReason: renderEngine === "remotion" ? renderFallbackReason : null,
      hybridFallbackReason: renderEngine === "remotion" ? hybridFallbackReason : null,
      motionCached: telemetryMotionCached,
      motionRendered: telemetryMotionRendered,
      motionPreRenderMs: telemetryMotionPreRenderMs,
      fastBrollMs: telemetryFastBrollMs,
      fastBrollSegmentsMs: telemetryFastBrollSegmentsMs,
      fastBrollAudioMs: telemetryFastBrollAudioMs,
      fastBrollStitchMs: telemetryFastBrollStitchMs,
      cachedWindows: telemetryCachedWindows,
      encodedWindows: telemetryEncodedWindows,
      loudnormMs: telemetryLoudnormMs,
    });
  });

    const companionFile = filename.replace(/\.mp4$/i, "-tiktok-nobgm.mp4");
    const hasCompanion = fs.existsSync(path.join(rendersDir, companionFile));
    return {
      videoUrl: `/api/renders/${filename}`,
      ...(hasCompanion ? { tiktokSoundVideoUrl: `/api/renders/${companionFile}` } : {}),
    };
  } finally {
    // Always release the bundle ref for this render (legacy finishJob did this).
    bundleRefs.release?.();
    bundleRefs.release = null;
  }
}
