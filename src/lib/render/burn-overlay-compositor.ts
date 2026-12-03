import { execFile, spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream as NodeReadableStream } from "node:stream/web";
import type { CancelSignal, ChromiumOptions } from "@remotion/renderer";
import type { VideoConfig } from "remotion";
import sharp from "sharp";
import {
  bgmEnvelopeGainAt,
  normalizeAudioMix,
  speechSegments,
} from "@/lib/background-music";
import {
  coordinateSubtitlePopups,
  normalizeFaceBoxes,
  type FaceBox,
} from "@/lib/face-safe-placement";
import { getFfmpegPath } from "@/lib/ffmpeg-path";
import { headlineHookEndFrame } from "@/lib/headline-hook";
import { logoOverlayFrame } from "@/lib/logo-overlay";
import { findActiveStatCard, planStatCardsForCaptions } from "@/lib/stat-cards";
import { normalizeStoryOverlays, planStoryOverlaySfxCues } from "@/lib/story-overlays";
import {
  effectiveSfxMode,
  planTransitionSfxCues,
  synthesizeTransitionSfxWavBytes,
  type TransitionSfxKind,
} from "@/lib/transition-sfx";
import type {
  SubtitleOverlayConfig,
  SubtitleStylePreset,
  SubtitleTextEffect,
} from "@/remotion/types";

const SAMPLE_RATE = 48_000;
const CHANNELS = 2;
const HEARTBEAT_INTERVAL_MS = 10_000;
const SYNTH_LOOKAHEAD_CARDS = 4;

const transparentPngCache = new Map<string, Buffer>();

// ─── Pure-TS Remotion-exact Spring & Subtitle 2D Transform Math (HERO-150) ───
// Matches `remotion`'s `spring()` and `AnimatedSubtitle` (`ShortVideoComposition.tsx`)
// without value-importing `remotion` in Next.js server bundles.

type SpringPhysicsConfig = {
  mass: number;
  damping: number;
  stiffness: number;
};

const SUBTITLE_SPRING_CONFIGS: Record<
  "pop" | "bounce" | "quick" | "slide",
  { config: SpringPhysicsConfig; durationInFrames: number }
> = {
  pop: { config: { mass: 0.6, damping: 10, stiffness: 180 }, durationInFrames: 12 },
  bounce: { config: { mass: 0.5, damping: 6, stiffness: 220 }, durationInFrames: 18 },
  quick: { config: { mass: 0.4, damping: 18, stiffness: 400 }, durationInFrames: 6 },
  slide: { config: { mass: 0.7, damping: 14, stiffness: 140 }, durationInFrames: 16 },
};

const measuredSpringDurationCache = new Map<string, number>();

function advanceSpringStep(
  state: { lastTimestamp: number; current: number; velocity: number },
  now: number,
  config: SpringPhysicsConfig,
): { lastTimestamp: number; current: number; velocity: number } {
  const deltaTime = Math.min(now - state.lastTimestamp, 64);
  const c = config.damping;
  const m = config.mass;
  const k = config.stiffness;
  const v0 = -state.velocity;
  const x0 = 1 - state.current;
  const zeta = c / (2 * Math.sqrt(k * m));
  const omega0 = Math.sqrt(k / m);
  const t = deltaTime / 1000;

  if (zeta < 1) {
    const omega1 = omega0 * Math.sqrt(1 - zeta * zeta);
    const sin1 = Math.sin(omega1 * t);
    const cos1 = Math.cos(omega1 * t);
    const env = Math.exp(-zeta * omega0 * t);
    const frag1 = env * (sin1 * ((v0 + zeta * omega0 * x0) / omega1) + x0 * cos1);
    return {
      lastTimestamp: now,
      current: 1 - frag1,
      velocity:
        zeta * omega0 * frag1 - env * (cos1 * (v0 + zeta * omega0 * x0) - omega1 * x0 * sin1),
    };
  }
  const env = Math.exp(-omega0 * t);
  return {
    lastTimestamp: now,
    current: 1 - env * (x0 + (v0 + omega0 * x0) * t),
    velocity: env * (v0 * (t * omega0 - 1) + t * x0 * omega0 * omega0),
  };
}

function rawSpringPosition(frame: number, fps: number, config: SpringPhysicsConfig): number {
  let state = { lastTimestamp: 0, current: 0, velocity: 0 };
  const clamped = Math.max(0, frame);
  const floorFrame = Math.floor(clamped);
  const frac = clamped % 1;
  for (let f = 0; f <= floorFrame; f += 1) {
    const sampleFrame = f === floorFrame ? f + frac : f;
    state = advanceSpringStep(state, (sampleFrame / fps) * 1000, config);
  }
  return state.current;
}

function measureNaturalSpringFrames(fps: number, config: SpringPhysicsConfig): number {
  const key = `${fps}:${config.mass}:${config.damping}:${config.stiffness}`;
  const cached = measuredSpringDurationCache.get(key);
  if (cached !== undefined) return cached;

  const threshold = 0.005;
  let frame = 0;
  while (Math.abs(rawSpringPosition(frame, fps, config) - 1) >= threshold) {
    frame += 1;
  }
  let finishedFrame = frame;
  for (let i = 0; i < 20; i += 1) {
    frame += 1;
    if (Math.abs(rawSpringPosition(frame, fps, config) - 1) >= threshold) {
      i = 0;
      finishedFrame = frame + 1;
    }
  }
  measuredSpringDurationCache.set(key, finishedFrame);
  return finishedFrame;
}

/**
 * Pure-TS equivalent of Remotion's `spring({ frame, fps, config, durationInFrames })`
 * (`from=0, to=1`). Used by fast-burn synthetic 2D subtitle compositing.
 */
export function evalSubtitleSpring(
  frame: number,
  fps: number,
  config: SpringPhysicsConfig,
  durationInFrames: number,
): number {
  if (frame > durationInFrames) return 1;
  const naturalDuration = measureNaturalSpringFrames(fps, config);
  const scaledFrame = frame / (durationInFrames / naturalDuration);
  return rawSpringPosition(scaledFrame, fps, config);
}

function linearInterpolate(
  value: number,
  inStart: number,
  inEnd: number,
  outStart: number,
  outEnd: number,
  clampLeft = false,
  clampRight = false,
): number {
  const span = inEnd - inStart;
  let progress = span === 0 ? 1 : (value - inStart) / span;
  if (clampLeft && progress < 0) progress = 0;
  if (clampRight && progress > 1) progress = 1;
  return outStart + progress * (outEnd - outStart);
}

export type SyntheticSubtitleEffect = "pop" | "bounce" | "quick" | "fade" | "slide";

/**
 * True when `AnimatedSubtitle` renders frame-independent text content and a pure 2D
 * affine (`scale`, `translateY`) + `opacity` container animation, so 1 resting Chromium
 * frame per card can drive all animation frames in Node (`sharp`) with pixel-level parity.
 */
export function isSyntheticSubtitleEffect(
  textEffect: SubtitleTextEffect = "pop",
  preset: SubtitleStylePreset = "stroke",
): textEffect is SyntheticSubtitleEffect {
  if (preset === "karaoke" || preset === "typewriter") return false;
  return (
    textEffect === "pop" ||
    textEffect === "bounce" ||
    textEffect === "quick" ||
    textEffect === "fade" ||
    textEffect === "slide"
  );
}

export type SubtitleTransform2D = {
  scale: number;
  translateY: number;
  opacity: number;
};

/**
 * Evaluates the exact `(scale, translateY, opacity)` computed by `AnimatedSubtitle`
 * (`src/remotion/ShortVideoComposition.tsx`) at `localFrame` inside a subtitle `<Sequence>`.
 */
export function evalSubtitleTransformAt(params: {
  textEffect: SyntheticSubtitleEffect;
  localFrame: number;
  captionDurFrames: number;
  fps: number;
  contiguousPrev?: boolean;
  contiguousNext?: boolean;
}): SubtitleTransform2D {
  const { textEffect, localFrame, captionDurFrames, fps, contiguousPrev, contiguousNext } = params;
  const fadeIn = contiguousPrev
    ? 1
    : linearInterpolate(localFrame, 0, 5, 0, 1, false, true);
  const fadeOut = contiguousNext
    ? 1
    : linearInterpolate(localFrame, captionDurFrames - 4, captionDurFrames, 1, 0, true, false);
  const baseFade = Math.max(0, Math.min(1, Math.min(fadeIn, fadeOut)));

  if (textEffect === "pop") {
    const spec = SUBTITLE_SPRING_CONFIGS.pop;
    const s = evalSubtitleSpring(localFrame, fps, spec.config, spec.durationInFrames);
    return {
      scale: linearInterpolate(s, 0, 1, 0.76, 1.0),
      translateY: linearInterpolate(s, 0, 1, 6, 0),
      opacity: baseFade,
    };
  }
  if (textEffect === "bounce") {
    const spec = SUBTITLE_SPRING_CONFIGS.bounce;
    const s = evalSubtitleSpring(localFrame, fps, spec.config, spec.durationInFrames);
    return {
      scale: linearInterpolate(s, 0, 1, 0.5, 1.0),
      translateY: linearInterpolate(s, 0, 1, 14, 0),
      opacity: baseFade,
    };
  }
  if (textEffect === "quick") {
    const spec = SUBTITLE_SPRING_CONFIGS.quick;
    const s = evalSubtitleSpring(localFrame, fps, spec.config, spec.durationInFrames);
    return {
      scale: linearInterpolate(s, 0, 1, 0.6, 1.0),
      translateY: linearInterpolate(s, 0, 1, 8, 0),
      opacity: baseFade,
    };
  }
  if (textEffect === "fade") {
    const op = Math.min(
      linearInterpolate(localFrame, 0, 8, 0, 1, false, true),
      fadeOut,
    );
    return {
      scale: 1,
      translateY: 0,
      opacity: Math.max(0, Math.min(1, op)),
    };
  }
  // slide
  const spec = SUBTITLE_SPRING_CONFIGS.slide;
  const s = evalSubtitleSpring(localFrame, fps, spec.config, spec.durationInFrames);
  const op = Math.min(
    linearInterpolate(localFrame, 0, 8, 0, 1, false, true),
    fadeOut,
  );
  return {
    scale: 1,
    translateY: linearInterpolate(s, 0, 1, 40, 0),
    opacity: Math.max(0, Math.min(1, op)),
  };
}

export type FastBurnEligibility =
  | { eligible: true }
  | { eligible: false; reason: string };

/**
 * Checks whether a `SubtitleOverlayComposition` burn can use the sparse PNG + single-pass
 * FFmpeg overlay compositor (`FAST_SUBTITLE_BURN !== "0"` by default).
 *
 * Falls back cleanly to legacy `renderMedia` when:
 * - `FAST_SUBTITLE_BURN === "0"` (instant ops rollback),
 * - `storyOverlays` is non-empty (Story Director overlays use `backdropFilter` over live video),
 * - `videoUrl` is missing.
 */
export function checkFastSubtitleBurnEligibility(
  cfg: SubtitleOverlayConfig | null | undefined,
  env: NodeJS.ProcessEnv = process.env,
): FastBurnEligibility {
  if (env.FAST_SUBTITLE_BURN === "0") {
    return { eligible: false, reason: "disabled_by_env" };
  }
  if (!cfg || typeof cfg !== "object") {
    return { eligible: false, reason: "missing_config" };
  }
  if (typeof cfg.videoUrl !== "string" || !cfg.videoUrl.trim()) {
    return { eligible: false, reason: "missing_video_url" };
  }
  if (Array.isArray(cfg.storyOverlays) && cfg.storyOverlays.length > 0) {
    return { eligible: false, reason: "story_overlays_present" };
  }
  return { eligible: true };
}

/**
 * Exact local frame index inside a subtitle `<Sequence>` at which `AnimatedSubtitle`
 * (`src/remotion/ShortVideoComposition.tsx`) becomes 100% stationary in both transform
 * and opacity (`1.0`).
 *
 * Remotion's `spring({ frame, durationInFrames })` returns exact `to` (`1`) strictly
 * when `frame > durationInFrames` (`frame >= durationInFrames + 1`):
 * - `pop`:    spring `durationInFrames: 12`, fade `[0, 5]` -> settles at local frame `13`
 * - `bounce`: spring `durationInFrames: 18`, fade `[0, 5]` -> settles at local frame `19`
 * - `quick`:  spring `durationInFrames: 6`,  fade `[0, 5]` -> settles at local frame `7`
 * - `fade`:   no spring,                     fade `[0, 8]` -> settles at local frame `8`
 * - `slide`:  spring `durationInFrames: 16`, fade `[0, 8]` -> settles at local frame `17`
 * - `flip`:   spring `durationInFrames: 14`, fade `[0, 6]` -> settles at local frame `15`
 * - `glow-pulse` / `highlight` / `karaoke` / `typewriter`: continuous / word-stepping -> `null`
 */
export function staticSettleLocalFrameForEffect(
  textEffect: SubtitleTextEffect = "pop",
  preset: SubtitleStylePreset = "stroke",
): number | null {
  if (preset === "karaoke" || preset === "typewriter") {
    return null;
  }
  switch (textEffect) {
    case "pop":
      return 13;
    case "bounce":
      return 19;
    case "quick":
      return 7;
    case "fade":
      return 8;
    case "slide":
      return 17;
    case "flip":
      return 15;
    case "glow-pulse":
    case "highlight":
    case "karaoke":
    case "typewriter":
      return null;
    default:
      return null;
  }
}

export type OverlayFrameSchedule = {
  /**
   * Length = `durationInFrames`.
   * `-1` means a 100% transparent RGBA frame (`0` Chromium renders).
   * `>= 0` is the Chromium leader frame index whose PNG buffer is reused at frame `f`.
   */
  leaderFrames: Int32Array;
  /** Ascending deduplicated list of Chromium frame indices to pass to `renderFrames`. */
  uniqueLeaderFrames: number[];
  stats: {
    totalFrames: number;
    uniqueRenderedFrames: number;
    transparentIdleFrames: number;
    reusedLogoIdleFrames: number;
    reusedCaptionPlateauFrames: number;
  };
};

/**
 * Computes a deterministic, zero-approximation frame-equivalence schedule for
 * `SubtitleOverlayComposition` (`omitBaseVideo: true`).
 */
export function computeOverlayFrameSchedule(
  cfg: SubtitleOverlayConfig,
  dims: { fps: number; durationInFrames: number },
): OverlayFrameSchedule {
  const fps = dims.fps > 0 ? dims.fps : 30;
  const totalFrames = Math.max(1, Math.round(dims.durationInFrames));
  const preset: SubtitleStylePreset = cfg.subtitleStylePreset ?? "stroke";
  const textEffect: SubtitleTextEffect = cfg.subtitleTextEffect ?? "pop";
  const accentColor = cfg.subtitleAccentColor ?? "#FFE500";
  const popups = Array.isArray(cfg.keywordPopups) ? cfg.keywordPopups : [];

  const hookEndFrame = headlineHookEndFrame(cfg.headlineHook, fps, totalFrames);
  const hookActiveUntilFrame = cfg.headlineHook?.enabled && hookEndFrame > 0 ? hookEndFrame : 0;

  const plannedStatCards = cfg.subtitleStatCards
    ? planStatCardsForCaptions(
        popups.map((p) => ({
          text: p.text,
          startMs: (p.start / fps) * 1000,
          endMs: (p.end / fps) * 1000,
          tag: p.tag,
        })),
        {
          enabled: true,
          headlineHookEndMs: (hookEndFrame / fps) * 1000,
          accentColor,
        },
      )
    : [];

  const shotFaceZones = cfg.shotFaceZones;
  const resolveFaceBoxesAtMs = (ms: number): readonly FaceBox[] | undefined => {
    if (!shotFaceZones?.length) return undefined;
    const hit = shotFaceZones.find((z) => ms >= z.startMs && ms < z.endMs);
    return hit?.faceBoxes?.length ? normalizeFaceBoxes(hit.faceBoxes) : undefined;
  };

  const resolvedStoryOverlays = normalizeStoryOverlays(
    cfg.storyOverlays,
    (totalFrames / fps) * 1000,
  );
  const coordinatedSubtitles = coordinateSubtitlePopups({
    popups,
    fps,
    faceSafePlacement: cfg.faceSafePlacement !== false,
    resolveFaceBoxesAtMs,
    headlineHook: cfg.headlineHook as { enabled?: boolean; topPercent?: number } | undefined,
    hookEndFrame,
    storyOverlays: resolvedStoryOverlays,
  });

  const leaderFrames = new Int32Array(totalFrames);
  const uniqueSet = new Set<number>();
  let idleLogoLeader: number | null = null;
  const plateauLeaderBySubIndex = new Map<number, number>();

  let transparentIdleFrames = 0;
  let reusedLogoIdleFrames = 0;
  let reusedCaptionPlateauFrames = 0;

  const hasLogo = Boolean(cfg.logoOverlay);
  const hasStoryOverlays = resolvedStoryOverlays.length > 0;

  for (let f = 0; f < totalFrames; f += 1) {
    const hookActive = f < hookActiveUntilFrame;
    const currentMs = (f / fps) * 1000;
    const statActive =
      plannedStatCards.length > 0 && findActiveStatCard(plannedStatCards, currentMs) !== null;
    const storyActive =
      hasStoryOverlays &&
      resolvedStoryOverlays.some((ov) => currentMs >= ov.startMs && currentMs < ov.endMs);

    const activeSubIndices: number[] = [];
    for (let i = 0; i < coordinatedSubtitles.length; i += 1) {
      const sub = coordinatedSubtitles[i]!;
      if (f >= sub.visibleStart && f < sub.visibleStart + sub.dur && sub.popup.text.trim().length > 0) {
        activeSubIndices.push(i);
      }
    }

    if (!hookActive && !statActive && !storyActive && activeSubIndices.length === 0) {
      if (!hasLogo) {
        leaderFrames[f] = -1;
        transparentIdleFrames += 1;
      } else if (idleLogoLeader === null) {
        idleLogoLeader = f;
        leaderFrames[f] = f;
        uniqueSet.add(f);
      } else {
        leaderFrames[f] = idleLogoLeader;
        reusedLogoIdleFrames += 1;
      }
      continue;
    }

    if (!hookActive && !statActive && !storyActive && activeSubIndices.length === 1) {
      const subIdx = activeSubIndices[0]!;
      const sub = coordinatedSubtitles[subIdx]!;
      const localFrame = f - sub.visibleStart;
      const capPreset = sub.popup.stylePreset ?? preset;
      const settleLocalFrame = staticSettleLocalFrameForEffect(textEffect, capPreset);
      // `fadeOut` in AnimatedSubtitle is `interpolate(localFrame, [dur - 4, dur], [1, 0])`:
      // at `localFrame === dur - 4` opacity is still exact `1.0`; fade begins at `dur - 3`.
      const staticEndExclusive = sub.popup.contiguousNext ? sub.dur : sub.dur - 3;

      if (
        settleLocalFrame !== null &&
        localFrame >= settleLocalFrame &&
        localFrame < staticEndExclusive
      ) {
        const existingLeader = plateauLeaderBySubIndex.get(subIdx);
        if (existingLeader === undefined) {
          plateauLeaderBySubIndex.set(subIdx, f);
          leaderFrames[f] = f;
          uniqueSet.add(f);
        } else {
          leaderFrames[f] = existingLeader;
          reusedCaptionPlateauFrames += 1;
        }
        continue;
      }
    }

    leaderFrames[f] = f;
    uniqueSet.add(f);
  }

  const uniqueLeaderFrames = Array.from(uniqueSet).sort((a, b) => a - b);
  return {
    leaderFrames,
    uniqueLeaderFrames,
    stats: {
      totalFrames,
      uniqueRenderedFrames: uniqueLeaderFrames.length,
      transparentIdleFrames,
      reusedLogoIdleFrames,
      reusedCaptionPlateauFrames,
    },
  };
}

export type SyntheticAnimSpec = {
  cacheKey: string;
  anchorY: number;
  scale: number;
  translateY: number;
  opacity: number;
};

export type BurnFrameAction =
  | { kind: "transparent" }
  | { kind: "logo_idle" }
  | { kind: "chromium_direct"; leaderFrame: number }
  | { kind: "synthetic_resting"; cardIndex: number; masterFrame: number }
  | {
      kind: "synthetic_anim";
      cardIndex: number;
      masterFrame: number;
      anchorY: number;
      scale: number;
      translateY: number;
      opacity: number;
      cacheKey: string;
    };

export type BurnRenderPlan = {
  actions: BurnFrameAction[];
  /** Ascending deduplicated Chromium frames to pass to `renderFrames`. */
  uniqueChromiumFrames: number[];
  /** Map `String(masterFrame) -> coordinatedSubtitles index` passed to `SubtitleOverlayComposition`. */
  fastBurnStaticCardFrames: Record<string, number>;
  /** Deduplicated synthetic animation specs needed for each synthetic card index. */
  synthAnimsByCard: Map<number, SyntheticAnimSpec[]>;
  /** Timeline-order list of synthetic card indices for bounded-lookahead synthesis. */
  syntheticCardOrder: number[];
  /** Last timeline frame referencing each `chromium_direct` leader frame. */
  lastUseByLeader: Map<number, number>;
  /** Last timeline frame referencing each synthetic card index. */
  lastUseByCard: Map<number, number>;
  stats: OverlayFrameSchedule["stats"] & {
    syntheticCardCount: number;
    syntheticAnimFrames: number;
    syntheticRestingFrames: number;
    chromiumDirectFrames: number;
  };
};

/**
 * HERO-150 fast-burn planner: for single-card 2D-animatable effects (`pop`, `bounce`,
 * `quick`, `fade`, `slide`), renders ONLY 1 resting Chromium frame per card and synthesizes
 * entrance/exit `scale` + `translateY` + `opacity` animation frames in Node (`sharp`).
 *
 * Cuts Chromium screenshots on a 150-card 2-min 3-word `pop` clip from ~2,100 frames down to
 * ~150 frames (-93%) while preserving exact `SubtitleOverlayComposition` visual parity.
 */
export function computeBurnRenderPlan(
  cfg: SubtitleOverlayConfig,
  dims: { width: number; height: number; fps: number; durationInFrames: number },
  opts: { enableSyntheticAnimations?: boolean; hasPreRenderedLogo?: boolean } = {},
): BurnRenderPlan {
  const width = Math.max(1, Math.round(dims.width || 1080));
  const height = Math.max(1, Math.round(dims.height || 1920));
  const fps = dims.fps > 0 ? dims.fps : 30;
  const totalFrames = Math.max(1, Math.round(dims.durationInFrames));
  const preset: SubtitleStylePreset = cfg.subtitleStylePreset ?? "stroke";
  const textEffect: SubtitleTextEffect = cfg.subtitleTextEffect ?? "pop";
  const accentColor = cfg.subtitleAccentColor ?? "#FFE500";
  const popups = Array.isArray(cfg.keywordPopups) ? cfg.keywordPopups : [];
  const hasLogo = Boolean(cfg.logoOverlay);
  const hasPreRenderedLogo = Boolean(hasLogo && opts.hasPreRenderedLogo);
  const enableSynthetic = opts.enableSyntheticAnimations !== false && (!hasLogo || hasPreRenderedLogo);

  const hookEndFrame = headlineHookEndFrame(cfg.headlineHook, fps, totalFrames);
  const hookActiveUntilFrame = cfg.headlineHook?.enabled && hookEndFrame > 0 ? hookEndFrame : 0;
  const hookDurMs = (hookEndFrame / fps) * 1000;
  const hookExitStartMs = Math.max(0, hookDurMs - 220);

  const plannedStatCards = cfg.subtitleStatCards
    ? planStatCardsForCaptions(
        popups.map((p) => ({
          text: p.text,
          startMs: (p.start / fps) * 1000,
          endMs: (p.end / fps) * 1000,
          tag: p.tag,
        })),
        {
          enabled: true,
          headlineHookEndMs: (hookEndFrame / fps) * 1000,
          accentColor,
        },
      )
    : [];

  const shotFaceZones = cfg.shotFaceZones;
  const resolveFaceBoxesAtMs = (ms: number): readonly FaceBox[] | undefined => {
    if (!shotFaceZones?.length) return undefined;
    const hit = shotFaceZones.find((z) => ms >= z.startMs && ms < z.endMs);
    return hit?.faceBoxes?.length ? normalizeFaceBoxes(hit.faceBoxes) : undefined;
  };

  const resolvedStoryOverlays = normalizeStoryOverlays(
    cfg.storyOverlays,
    (totalFrames / fps) * 1000,
  );
  const coordinatedSubtitles = coordinateSubtitlePopups({
    popups,
    fps,
    faceSafePlacement: cfg.faceSafePlacement !== false,
    resolveFaceBoxesAtMs,
    headlineHook: cfg.headlineHook as { enabled?: boolean; topPercent?: number } | undefined,
    hookEndFrame,
    storyOverlays: resolvedStoryOverlays,
  });

  const actions: BurnFrameAction[] = new Array(totalFrames);
  const uniqueSet = new Set<number>();
  const fastBurnStaticCardFrames: Record<string, number> = {};
  const masterFrameByCard = new Map<number, number>();
  const synthAnimsByCard = new Map<number, SyntheticAnimSpec[]>();
  const synthAnimKeysByCard = new Map<number, Set<string>>();
  const syntheticCardOrder: number[] = [];
  const lastUseByLeader = new Map<number, number>();
  const lastUseByCard = new Map<number, number>();

  let idleLogoLeader: number | null = null;
  let hookPlateauLeader: number | null = null;
  const directPlateauLeaderBySubIndex = new Map<number, number>();

  let transparentIdleFrames = 0;
  let reusedLogoIdleFrames = 0;
  let reusedCaptionPlateauFrames = 0;
  let syntheticAnimFrames = 0;
  let syntheticRestingFrames = 0;
  let chromiumDirectFrames = 0;

  const hasStoryOverlays = resolvedStoryOverlays.length > 0;
  void width;

  for (let f = 0; f < totalFrames; f += 1) {
    const hookActive = f < hookActiveUntilFrame;
    const currentMs = (f / fps) * 1000;
    const statActive =
      plannedStatCards.length > 0 && findActiveStatCard(plannedStatCards, currentMs) !== null;
    const storyActive =
      hasStoryOverlays &&
      resolvedStoryOverlays.some((ov) => currentMs >= ov.startMs && currentMs < ov.endMs);

    const activeSubIndices: number[] = [];
    for (let i = 0; i < coordinatedSubtitles.length; i += 1) {
      const sub = coordinatedSubtitles[i]!;
      if (f >= sub.visibleStart && f < sub.visibleStart + sub.dur && sub.popup.text.trim().length > 0) {
        activeSubIndices.push(i);
      }
    }

    // 1. Completely idle (no hook, no stat card, no story overlay, no subtitle)
    if (!hookActive && !statActive && !storyActive && activeSubIndices.length === 0) {
      if (!hasLogo) {
        actions[f] = { kind: "transparent" };
        transparentIdleFrames += 1;
      } else if (hasPreRenderedLogo) {
        actions[f] = { kind: "logo_idle" };
        reusedLogoIdleFrames += 1;
      } else if (idleLogoLeader === null) {
        idleLogoLeader = f;
        actions[f] = { kind: "chromium_direct", leaderFrame: f };
        uniqueSet.add(f);
        lastUseByLeader.set(f, f);
        chromiumDirectFrames += 1;
      } else {
        actions[f] = { kind: "chromium_direct", leaderFrame: idleLogoLeader };
        lastUseByLeader.set(idleLogoLeader, f);
        reusedLogoIdleFrames += 1;
      }
      continue;
    }

    // 2. Headline-hook-only static middle plateau (`enter === 1 && exit === 0` in `headlineHookMotionAt`)
    if (
      hookActive &&
      !statActive &&
      !storyActive &&
      activeSubIndices.length === 0 &&
      currentMs >= 240 &&
      currentMs <= hookExitStartMs
    ) {
      if (hookPlateauLeader === null) {
        hookPlateauLeader = f;
        actions[f] = { kind: "chromium_direct", leaderFrame: f };
        uniqueSet.add(f);
        lastUseByLeader.set(f, f);
        chromiumDirectFrames += 1;
      } else {
        actions[f] = { kind: "chromium_direct", leaderFrame: hookPlateauLeader };
        lastUseByLeader.set(hookPlateauLeader, f);
        reusedCaptionPlateauFrames += 1;
      }
      continue;
    }

    // 3. Single active subtitle card
    if (!hookActive && !statActive && !storyActive && activeSubIndices.length === 1) {
      const subIdx = activeSubIndices[0]!;
      const sub = coordinatedSubtitles[subIdx]!;
      const localFrame = f - sub.visibleStart;
      const capPreset = sub.popup.stylePreset ?? preset;

      // 3a. Synthetic 2D transform path (1 Chromium master frame per card)
      if (enableSynthetic && isSyntheticSubtitleEffect(textEffect, capPreset)) {
        const tf = evalSubtitleTransformAt({
          textEffect,
          localFrame,
          captionDurFrames: sub.dur,
          fps,
          contiguousPrev: sub.popup.contiguousPrev,
          contiguousNext: sub.popup.contiguousNext,
        });

        // Invisible frame (e.g. frame 0 fade-in when !contiguousPrev) -> 0 work!
        if (tf.opacity <= 0.001) {
          if (!hasLogo) {
            actions[f] = { kind: "transparent" };
            transparentIdleFrames += 1;
          } else {
            actions[f] = { kind: "logo_idle" };
            reusedLogoIdleFrames += 1;
          }
          continue;
        }

        let masterFrame = masterFrameByCard.get(subIdx);
        if (masterFrame === undefined) {
          masterFrame = f;
          masterFrameByCard.set(subIdx, masterFrame);
          fastBurnStaticCardFrames[String(masterFrame)] = subIdx;
          uniqueSet.add(masterFrame);
          syntheticCardOrder.push(subIdx);
          synthAnimsByCard.set(subIdx, []);
          synthAnimKeysByCard.set(subIdx, new Set());
        }
        lastUseByCard.set(subIdx, f);

        const isVisuallyResting =
          Math.abs(tf.scale - 1) < 0.002 &&
          Math.abs(tf.translateY) < 0.15 &&
          tf.opacity >= 0.999;

        if (isVisuallyResting) {
          actions[f] = { kind: "synthetic_resting", cardIndex: subIdx, masterFrame };
          syntheticRestingFrames += 1;
          reusedCaptionPlateauFrames += 1;
        } else {
          const anchorY = ((sub.popup.topPercent ?? 72) / 100) * height;
          const qScale = Math.round(tf.scale * 10_000) / 10_000;
          const qSy = Math.round(tf.translateY * 20) / 20;
          const qOp = Math.round(tf.opacity * 1_000) / 1_000;
          const cacheKey = `${qScale}|${qSy}|${qOp}`;
          const seenKeys = synthAnimKeysByCard.get(subIdx)!;
          if (!seenKeys.has(cacheKey)) {
            seenKeys.add(cacheKey);
            synthAnimsByCard.get(subIdx)!.push({
              cacheKey,
              anchorY,
              scale: tf.scale,
              translateY: tf.translateY,
              opacity: tf.opacity,
            });
          }
          actions[f] = {
            kind: "synthetic_anim",
            cardIndex: subIdx,
            masterFrame,
            anchorY,
            scale: tf.scale,
            translateY: tf.translateY,
            opacity: tf.opacity,
            cacheKey,
          };
          syntheticAnimFrames += 1;
        }
        continue;
      }

      // 3b. Direct Chromium fallback plateau reuse (e.g. `flip` or synthetic disabled)
      const settleLocalFrame = staticSettleLocalFrameForEffect(textEffect, capPreset);
      const staticEndExclusive = sub.popup.contiguousNext ? sub.dur : sub.dur - 3;
      if (
        settleLocalFrame !== null &&
        localFrame >= settleLocalFrame &&
        localFrame < staticEndExclusive
      ) {
        const existingLeader = directPlateauLeaderBySubIndex.get(subIdx);
        if (existingLeader === undefined) {
          directPlateauLeaderBySubIndex.set(subIdx, f);
          actions[f] = { kind: "chromium_direct", leaderFrame: f };
          uniqueSet.add(f);
          lastUseByLeader.set(f, f);
          chromiumDirectFrames += 1;
        } else {
          actions[f] = { kind: "chromium_direct", leaderFrame: existingLeader };
          lastUseByLeader.set(existingLeader, f);
          reusedCaptionPlateauFrames += 1;
        }
        continue;
      }
    }

    // 4. Direct Chromium render
    actions[f] = { kind: "chromium_direct", leaderFrame: f };
    uniqueSet.add(f);
    lastUseByLeader.set(f, f);
    chromiumDirectFrames += 1;
  }

  const uniqueChromiumFrames = Array.from(uniqueSet).sort((a, b) => a - b);
  return {
    actions,
    uniqueChromiumFrames,
    fastBurnStaticCardFrames,
    synthAnimsByCard,
    syntheticCardOrder,
    lastUseByLeader,
    lastUseByCard,
    stats: {
      totalFrames,
      uniqueRenderedFrames: uniqueChromiumFrames.length,
      transparentIdleFrames,
      reusedLogoIdleFrames,
      reusedCaptionPlateauFrames,
      syntheticCardCount: masterFrameByCard.size,
      syntheticAnimFrames,
      syntheticRestingFrames,
      chromiumDirectFrames,
    },
  };
}

type PreRenderedLogoCanvas = {
  canvasRaw: Buffer;
  idlePng: Buffer;
};

async function buildLogoOverlayCanvas(opts: {
  logoOverlay: NonNullable<SubtitleOverlayConfig["logoOverlay"]>;
  width: number;
  height: number;
  rendersDir: string;
  tmpDir: string;
  signal: AbortSignal;
}): Promise<PreRenderedLogoCanvas | null> {
  const { logoOverlay, width, height, rendersDir, tmpDir, signal } = opts;
  const localLogoPath = await resolveBurnMediaPath({
    src: logoOverlay.src,
    rendersDir,
    tmpDir,
    label: "burn-logo",
    signal,
  });
  if (!localLogoPath) return null;

  try {
    const box = logoOverlayFrame({
      position: logoOverlay.position,
      sizePct: logoOverlay.sizePct,
      intrinsic: {
        width: logoOverlay.intrinsicWidth,
        height: logoOverlay.intrinsicHeight,
      },
      frameWidth: width,
      frameHeight: height,
    });
    const logoW = Math.max(1, Math.round(box.width));
    const logoH = Math.max(1, Math.round(box.height));
    const dstLeft = Math.round(box.left);
    const dstTop = Math.round(box.top);
    const opacity = Math.max(0, Math.min(1, Number.isFinite(logoOverlay.opacity) ? logoOverlay.opacity : 1));

    const { data: resizedRaw, info } = await sharp(localLogoPath)
      .resize(logoW, logoH, {
        fit: "contain",
        background: { r: 0, g: 0, b: 0, alpha: 0 },
      })
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });

    if (opacity < 0.999) {
      for (let i = 3; i < resizedRaw.length; i += 4) {
        const a = resizedRaw[i]!;
        if (a !== 0) resizedRaw[i] = Math.round(a * opacity);
      }
    }

    const clipLeft = Math.max(0, dstLeft);
    const clipTop = Math.max(0, dstTop);
    const clipRight = Math.min(width, dstLeft + info.width);
    const clipBottom = Math.min(height, dstTop + info.height);
    const visW = clipRight - clipLeft;
    const visH = clipBottom - clipTop;

    let canvasPipeline = sharp({
      create: {
        width,
        height,
        channels: 4,
        background: { r: 0, g: 0, b: 0, alpha: 0 },
      },
    });

    if (visW > 0 && visH > 0) {
      const overlayRaw =
        visW === info.width && visH === info.height
          ? resizedRaw
          : await sharp(resizedRaw, {
              raw: { width: info.width, height: info.height, channels: 4 },
            })
              .extract({
                left: clipLeft - dstLeft,
                top: clipTop - dstTop,
                width: visW,
                height: visH,
              })
              .raw()
              .toBuffer();

      canvasPipeline = canvasPipeline.composite([
        {
          input: overlayRaw,
          raw: { width: visW, height: visH, channels: 4 },
          left: clipLeft,
          top: clipTop,
          blend: "over",
        },
      ]);
    }

    const canvasRaw = await canvasPipeline.ensureAlpha().raw().toBuffer();
    const idlePng = await sharp(canvasRaw, {
      raw: { width, height, channels: 4 },
    })
      .png({ compressionLevel: 1 })
      .toBuffer();

    return { canvasRaw, idlePng };
  } catch (err) {
    if (signal.aborted) throw err;
    console.warn(
      "[fast-burn] could not pre-render logoOverlay via sharp, falling back to Chromium schedule:",
      err instanceof Error ? err.message : err,
    );
    return null;
  }
}

type SynthesizedCardAssets = {
  restingPng: Buffer;
  animPngs: Map<string, Buffer>;
};

async function composeSubtitleLayerOnCanvas(opts: {
  layerRaw: Buffer;
  layerW: number;
  layerH: number;
  dstLeft: number;
  dstTop: number;
  opacity: number;
  width: number;
  height: number;
  logoCanvas: PreRenderedLogoCanvas | null;
  baseIdlePng: Buffer;
}): Promise<Buffer> {
  const {
    layerRaw,
    layerW,
    layerH,
    dstLeft,
    dstTop,
    opacity,
    width,
    height,
    logoCanvas,
    baseIdlePng,
  } = opts;

  const clipLeft = Math.max(0, dstLeft);
  const clipTop = Math.max(0, dstTop);
  const clipRight = Math.min(width, dstLeft + layerW);
  const clipBottom = Math.min(height, dstTop + layerH);
  const visW = clipRight - clipLeft;
  const visH = clipBottom - clipTop;
  if (visW <= 0 || visH <= 0 || opacity <= 0.001) {
    return baseIdlePng;
  }

  let visibleRaw: Buffer;
  if (visW === layerW && visH === layerH) {
    visibleRaw = opacity < 0.999 ? Buffer.from(layerRaw) : layerRaw;
  } else {
    visibleRaw = await sharp(layerRaw, {
      raw: { width: layerW, height: layerH, channels: 4 },
    })
      .extract({
        left: clipLeft - dstLeft,
        top: clipTop - dstTop,
        width: visW,
        height: visH,
      })
      .raw()
      .toBuffer();
  }

  if (opacity < 0.999) {
    for (let i = 3; i < visibleRaw.length; i += 4) {
      const a = visibleRaw[i]!;
      if (a !== 0) visibleRaw[i] = Math.round(a * opacity);
    }
  }

  const basePipeline = logoCanvas
    ? sharp(logoCanvas.canvasRaw, {
        raw: { width, height, channels: 4 },
      })
    : sharp({
        create: {
          width,
          height,
          channels: 4,
          background: { r: 0, g: 0, b: 0, alpha: 0 },
        },
      });

  return basePipeline
    .composite([
      {
        input: visibleRaw,
        raw: { width: visW, height: visH, channels: 4 },
        left: clipLeft,
        top: clipTop,
        blend: "over",
      },
    ])
    .png({ compressionLevel: 1 })
    .toBuffer();
}

async function synthesizeCardAssets(opts: {
  rawMasterPng: Buffer;
  animSpecs: SyntheticAnimSpec[];
  width: number;
  height: number;
  logoCanvas: PreRenderedLogoCanvas | null;
  baseIdlePng: Buffer;
}): Promise<SynthesizedCardAssets> {
  const { rawMasterPng, animSpecs, width, height, logoCanvas, baseIdlePng } = opts;

  // Fast path: no animations needed and no logo to composite underneath -> reuse raw PNG verbatim.
  if (animSpecs.length === 0 && !logoCanvas) {
    return { restingPng: rawMasterPng, animPngs: new Map() };
  }

  const { data: fullRaw, info } = await sharp(rawMasterPng)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const imgW = info.width;
  const imgH = info.height;

  // Find tight non-transparent bounding box of the resting subtitle graphic.
  let minY = imgH;
  let maxY = -1;
  let minX = imgW;
  let maxX = -1;
  const rowBytes = imgW * 4;
  for (let y = 0; y < imgH; y += 1) {
    const rowOff = y * rowBytes;
    let rowHit = false;
    for (let x = 0; x < imgW; x += 1) {
      if (fullRaw[rowOff + x * 4 + 3] !== 0) {
        if (!rowHit) {
          rowHit = true;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
      }
    }
  }

  if (maxY < minY || maxX < minX) {
    const emptyAnims = new Map<string, Buffer>();
    for (const spec of animSpecs) emptyAnims.set(spec.cacheKey, baseIdlePng);
    return { restingPng: baseIdlePng, animPngs: emptyAnims };
  }

  const cropW = maxX - minX + 1;
  const cropH = maxY - minY + 1;
  const croppedRaw = await sharp(fullRaw, {
    raw: { width: imgW, height: imgH, channels: 4 },
  })
    .extract({ left: minX, top: minY, width: cropW, height: cropH })
    .raw()
    .toBuffer();

  const restingPngPromise = logoCanvas
    ? composeSubtitleLayerOnCanvas({
        layerRaw: croppedRaw,
        layerW: cropW,
        layerH: cropH,
        dstLeft: minX,
        dstTop: minY,
        opacity: 1,
        width,
        height,
        logoCanvas,
        baseIdlePng,
      })
    : Promise.resolve(rawMasterPng);

  const anchorX = width / 2;

  const animEntriesPromise = Promise.all(
    animSpecs.map(async (spec): Promise<[string, Buffer]> => {
      const sc = spec.scale;
      const sy = spec.translateY;
      const op = spec.opacity;

      // Pure translateY / opacity without scale -> avoid resize completely.
      if (Math.abs(sc - 1) < 0.002) {
        const png = await composeSubtitleLayerOnCanvas({
          layerRaw: croppedRaw,
          layerW: cropW,
          layerH: cropH,
          dstLeft: minX,
          dstTop: Math.round(minY + sy),
          opacity: op,
          width,
          height,
          logoCanvas,
          baseIdlePng,
        });
        return [spec.cacheKey, png];
      }

      const dstW = Math.max(1, Math.round(cropW * sc));
      const dstH = Math.max(1, Math.round(cropH * sc));
      const dstLeft = Math.round(anchorX + (minX - anchorX) * sc);
      const dstTop = Math.round(spec.anchorY + sy + (minY - spec.anchorY) * sc);

      const resizedRaw = await sharp(croppedRaw, {
        raw: { width: cropW, height: cropH, channels: 4 },
      })
        .resize(dstW, dstH, { fit: "fill" })
        .raw()
        .toBuffer();

      const png = await composeSubtitleLayerOnCanvas({
        layerRaw: resizedRaw,
        layerW: dstW,
        layerH: dstH,
        dstLeft,
        dstTop,
        opacity: op,
        width,
        height,
        logoCanvas,
        baseIdlePng,
      });
      return [spec.cacheKey, png];
    }),
  );

  const [restingPng, animEntries] = await Promise.all([restingPngPromise, animEntriesPromise]);
  return { restingPng, animPngs: new Map(animEntries) };
}

/**
 * Generates and caches a `width × height` completely transparent RGBA PNG buffer.
 */
export async function getTransparentPngBuffer(width: number, height: number): Promise<Buffer> {
  const safeW = Math.max(1, Math.round(width));
  const safeH = Math.max(1, Math.round(height));
  const key = `${safeW}x${safeH}`;
  const cached = transparentPngCache.get(key);
  if (cached) return cached;
  const buf = await sharp({
    create: {
      width: safeW,
      height: safeH,
      channels: 4,
      background: { r: 0, g: 0, b: 0, alpha: 0 },
    },
  })
    .png({ compressionLevel: 1 })
    .toBuffer();
  transparentPngCache.set(key, buf);
  return buf;
}

function withinDir(baseDir: string, rest: string): string | null {
  let decoded: string;
  try {
    decoded = decodeURIComponent(rest);
  } catch {
    return null;
  }
  const resolvedBase = path.resolve(baseDir);
  const resolved = path.resolve(resolvedBase, decoded);
  if (resolved !== resolvedBase && !resolved.startsWith(resolvedBase + path.sep)) {
    return null;
  }
  return resolved;
}

function existingNonEmptyFile(candidate: string | null): string | null {
  if (!candidate) return null;
  try {
    const stat = fs.statSync(candidate);
    if (stat.isFile() && stat.size > 0) return candidate;
  } catch {
    // ignore
  }
  return null;
}

function resolvePathnameOnDisk(pathname: string, rendersDir: string): string | null {
  const cwd = process.cwd();
  const routePrefixes: Array<[string, string[]]> = [
    [
      "/api/renders/",
      [rendersDir, path.join(cwd, "public", "renders"), path.join(cwd, "renders")],
    ],
    [
      "/renders/",
      [rendersDir, path.join(cwd, "public", "renders"), path.join(cwd, "renders")],
    ],
    [
      "/api/stocks/",
      [path.join(cwd, "stocks"), path.join(cwd, "public", "stocks")],
    ],
    [
      "/stocks/",
      [path.join(cwd, "stocks"), path.join(cwd, "public", "stocks")],
    ],
    ["/api/music/", [path.join(cwd, "public", "music")]],
    ["/music/", [path.join(cwd, "public", "music")]],
    ["/uploads/", [path.join(cwd, "public", "uploads")]],
  ];

  for (const [prefix, dirs] of routePrefixes) {
    if (!pathname.startsWith(prefix)) continue;
    const rest = pathname.slice(prefix.length);
    for (const dir of dirs) {
      const hit = existingNonEmptyFile(withinDir(dir, rest));
      if (hit) return hit;
    }
  }
  return null;
}

function isAllowedMaterializeUrl(rawUrl: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return false;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return false;
  const host = parsed.hostname.toLowerCase();
  if (host === "127.0.0.1" || host === "localhost" || host === "::1" || host === "[::1]") {
    return true;
  }
  const trustedOrigins = new Set<string>();
  for (const envUrl of [process.env.RENDER_INTERNAL_BASE_URL, process.env.NEXTAUTH_URL]) {
    if (!envUrl) continue;
    try {
      trustedOrigins.add(new URL(envUrl).origin);
    } catch {
      // ignore malformed env
    }
  }
  if (!trustedOrigins.has(parsed.origin)) return false;
  return (
    parsed.pathname.startsWith("/api/renders/") ||
    parsed.pathname.startsWith("/renders/") ||
    parsed.pathname.startsWith("/api/stocks/") ||
    parsed.pathname.startsWith("/api/music/") ||
    parsed.pathname.startsWith("/music/") ||
    parsed.pathname.startsWith("/uploads/")
  );
}

/**
 * Resolves a media reference (`videoUrl`, `voiceFile`, `bgmFile`) to a local file path on disk,
 * or materializes it into `tmpDir` if served over loopback / internal media origin.
 */
export async function resolveBurnMediaPath(opts: {
  src: string;
  rendersDir: string;
  tmpDir: string;
  label: string;
  signal: AbortSignal;
}): Promise<string | null> {
  const { src, rendersDir, tmpDir, label, signal } = opts;
  if (!src || typeof src !== "string") return null;

  const direct = existingNonEmptyFile(src);
  if (direct) return direct;

  if (src.startsWith("/") && !src.startsWith("//")) {
    const clean = src.split("?")[0] ?? src;
    const local = resolvePathnameOnDisk(clean, rendersDir);
    if (local) return local;
  }

  let parsedUrl: URL | null = null;
  try {
    parsedUrl = new URL(src);
  } catch {
    parsedUrl = null;
  }

  if (parsedUrl) {
    if (parsedUrl.protocol === "file:") {
      try {
        const fromFileUrl = existingNonEmptyFile(decodeURIComponent(parsedUrl.pathname));
        if (fromFileUrl) return fromFileUrl;
      } catch {
        // ignore
      }
    }
    const localFromUrlPath = resolvePathnameOnDisk(parsedUrl.pathname, rendersDir);
    if (localFromUrlPath) return localFromUrlPath;

    if (isAllowedMaterializeUrl(src)) {
      const rawExt = path.extname(parsedUrl.pathname).slice(0, 10);
      const safeExt = /^\.[a-zA-Z0-9]{1,8}$/.test(rawExt) ? rawExt : ".bin";
      const dest = path.join(tmpDir, `${label}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}${safeExt}`);
      try {
        const res = await fetch(src, { signal });
        if (!res.ok || !res.body) return null;
        await pipeline(
          Readable.fromWeb(res.body as unknown as NodeReadableStream),
          fs.createWriteStream(dest),
          { signal },
        );
        return existingNonEmptyFile(dest);
      } catch {
        try {
          fs.rmSync(dest, { force: true });
        } catch {}
        return null;
      }
    }
  }

  return null;
}

function getFfprobeCandidate(): string {
  const ffmpeg = getFfmpegPath();
  const candidate = ffmpeg.replace(/ffmpeg(\.exe)?$/i, "ffprobe$1");
  try {
    if (fs.existsSync(candidate)) return candidate;
  } catch {}
  return "ffprobe";
}

function runTrackedExecFile(
  cmd: string,
  args: string[],
  opts: {
    signal: AbortSignal;
    liveChildren: Set<ChildProcess>;
    encoding?: BufferEncoding | "buffer";
    maxBuffer?: number;
  },
): Promise<{ stdout: Buffer; stderr: string }> {
  return new Promise((resolve, reject) => {
    if (opts.signal.aborted) {
      reject(new Error("renderFrames() got cancelled"));
      return;
    }
    const child = execFile(
      cmd,
      args,
      {
        encoding: "buffer",
        maxBuffer: opts.maxBuffer ?? 128 * 1024 * 1024,
        signal: opts.signal,
      },
      (error, stdout, stderr) => {
        opts.liveChildren.delete(child);
        const stderrStr = Buffer.isBuffer(stderr) ? stderr.toString("utf8") : String(stderr ?? "");
        if (error) {
          if (opts.signal.aborted) {
            reject(new Error("renderFrames() got cancelled"));
            return;
          }
          const enriched = new Error(
            `${cmd} failed: ${error.message} ${stderrStr.slice(-500)}`.trim(),
          );
          (enriched as Error & { stderr?: string; code?: unknown }).stderr = stderrStr;
          (enriched as Error & { code?: unknown }).code = (error as { code?: unknown }).code;
          reject(enriched);
          return;
        }
        resolve({
          stdout: Buffer.isBuffer(stdout) ? stdout : Buffer.from(String(stdout ?? "")),
          stderr: stderrStr,
        });
      },
    );
    opts.liveChildren.add(child);
  });
}

async function probeHasAudioStream(
  filePath: string,
  signal: AbortSignal,
  liveChildren: Set<ChildProcess>,
): Promise<boolean> {
  const ffprobe = getFfprobeCandidate();
  try {
    const { stdout } = await runTrackedExecFile(
      ffprobe,
      [
        "-v",
        "error",
        "-select_streams",
        "a:0",
        "-show_entries",
        "stream=codec_type",
        "-of",
        "csv=p=0",
        filePath,
      ],
      { signal, liveChildren, maxBuffer: 4 * 1024 * 1024 },
    );
    return stdout.toString("utf8").trim().toLowerCase().includes("audio");
  } catch (err) {
    if (signal.aborted) throw err;
    // Fallback when `ffprobe` binary is absent (e.g. @ffmpeg-installer/ffmpeg-only host):
    // inspect `ffmpeg -i <file>` stderr for `Audio:`.
    try {
      await runTrackedExecFile(getFfmpegPath(), ["-hide_banner", "-i", filePath], {
        signal,
        liveChildren,
        maxBuffer: 4 * 1024 * 1024,
      });
      return false;
    } catch (ffErr) {
      if (signal.aborted) throw ffErr;
      const stderr = (ffErr as { stderr?: string })?.stderr ?? String(ffErr);
      return /Stream #\d+:\d+.*Audio:/i.test(stderr);
    }
  }
}

async function decodeAudioToStereoF32(
  filePath: string,
  opts: {
    maxDurationSec?: number;
    signal: AbortSignal;
    liveChildren: Set<ChildProcess>;
  },
): Promise<Float32Array> {
  const args = [
    "-hide_banner",
    "-loglevel",
    "error",
    "-i",
    filePath,
    ...(opts.maxDurationSec && opts.maxDurationSec > 0
      ? ["-t", opts.maxDurationSec.toFixed(6)]
      : []),
    "-vn",
    "-af",
    `aresample=${SAMPLE_RATE}:async=1:first_pts=0`,
    "-ac",
    String(CHANNELS),
    "-ar",
    String(SAMPLE_RATE),
    "-f",
    "f32le",
    "-c:a",
    "pcm_f32le",
    "pipe:1",
  ];
  const { stdout } = await runTrackedExecFile(getFfmpegPath(), args, {
    signal: opts.signal,
    liveChildren: opts.liveChildren,
    maxBuffer: 384 * 1024 * 1024,
  });
  const floatCount = Math.floor(stdout.byteLength / 4);
  const aligned = Buffer.from(stdout.subarray(0, floatCount * 4));
  return new Float32Array(aligned.buffer, aligned.byteOffset, floatCount);
}

function writeStereo16BitWav(filePath: string, stereoInterleaved: Float32Array): void {
  const numSamples = Math.floor(stereoInterleaved.length / CHANNELS);
  const blockAlign = CHANNELS * 2;
  const dataBytes = numSamples * blockAlign;
  const header = Buffer.alloc(44);
  header.write("RIFF", 0, "ascii");
  header.writeUInt32LE(36 + dataBytes, 4);
  header.write("WAVE", 8, "ascii");
  header.write("fmt ", 12, "ascii");
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20); // PCM
  header.writeUInt16LE(CHANNELS, 22);
  header.writeUInt32LE(SAMPLE_RATE, 24);
  header.writeUInt32LE(SAMPLE_RATE * blockAlign, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36, "ascii");
  header.writeUInt32LE(dataBytes, 40);

  const pcmBuf = Buffer.allocUnsafe(dataBytes);
  for (let i = 0; i < numSamples * CHANNELS; i += 1) {
    const s = Math.max(-1, Math.min(1, stereoInterleaved[i]!));
    pcmBuf.writeInt16LE(Math.round(s * 32767), i * 2);
  }
  const fd = fs.openSync(filePath, "w");
  try {
    fs.writeSync(fd, header);
    fs.writeSync(fd, pcmBuf);
  } finally {
    fs.closeSync(fd);
  }
}

type PreparedBurnAudio =
  | { mode: "silent" }
  | { mode: "base_audio" }
  | { mode: "wav_file"; wavPath: string }
  | { mode: "fallback_required"; reason: string };

async function prepareBurnAudio(opts: {
  cfg: SubtitleOverlayConfig;
  localVideoPath: string;
  rendersDir: string;
  tmpDir: string;
  fps: number;
  durationInFrames: number;
  baseDurationInFrames: number;
  signal: AbortSignal;
  liveChildren: Set<ChildProcess>;
}): Promise<PreparedBurnAudio> {
  const {
    cfg,
    localVideoPath,
    rendersDir,
    tmpDir,
    fps,
    durationInFrames,
    baseDurationInFrames,
    signal,
    liveChildren,
  } = opts;

  const popups = Array.isArray(cfg.keywordPopups) ? cfg.keywordPopups : [];
  const hookEndFrame = headlineHookEndFrame(cfg.headlineHook, fps, durationInFrames);
  const resolvedStoryOverlays = normalizeStoryOverlays(
    cfg.storyOverlays,
    (durationInFrames / fps) * 1000,
  );
  const baseSfxCues =
    effectiveSfxMode(cfg.sfxMode) === "subtle"
      ? cfg.sfxCues && cfg.sfxCues.length > 0
        ? cfg.sfxCues
        : planTransitionSfxCues({
            sfxMode: "subtle",
            hasOpeningHook: Boolean(cfg.headlineHook?.enabled && hookEndFrame > 0),
            punchCueTimesSec: popups
              .filter((p) => p.isHighlight)
              .map((p) => p.start / fps),
            totalDurationSec: baseDurationInFrames / fps,
          })
      : cfg.sfxCues && cfg.sfxCues.length > 0
        ? cfg.sfxCues
        : [];
  const storySfxCues = planStoryOverlaySfxCues(resolvedStoryOverlays, baseDurationInFrames / fps);
  const activeSfxCues = [...baseSfxCues, ...storySfxCues];

  const mix = normalizeAudioMix(cfg.audioMix);

  if (!mix && !cfg.bgmFile && activeSfxCues.length === 0) {
    const hasBaseAudio = await probeHasAudioStream(localVideoPath, signal, liveChildren);
    return hasBaseAudio ? { mode: "base_audio" } : { mode: "silent" };
  }

  const totalSamples = Math.max(1, Math.round((durationInFrames / fps) * SAMPLE_RATE));
  const baseSamples = Math.max(1, Math.round((baseDurationInFrames / fps) * SAMPLE_RATE));
  const totalDurationMs = (durationInFrames / fps) * 1_000;
  const mixBuf = new Float32Array(totalSamples * CHANNELS);

  if (mix) {
    const localVoicePath = await resolveBurnMediaPath({
      src: mix.voiceFile,
      rendersDir,
      tmpDir,
      label: "burn-voice",
      signal,
    });
    if (!localVoicePath) {
      return { mode: "fallback_required", reason: "voice_file_unresolved" };
    }
    const voicePcm = await decodeAudioToStereoF32(localVoicePath, {
      maxDurationSec: durationInFrames / fps + 0.5,
      signal,
      liveChildren,
    });
    const voiceVol = mix.voiceVolume;
    const limit = Math.min(mixBuf.length, voicePcm.length);
    for (let i = 0; i < limit; i += 1) {
      mixBuf[i] += voicePcm[i]! * voiceVol;
    }
  } else {
    const hasBaseAudio = await probeHasAudioStream(localVideoPath, signal, liveChildren);
    if (hasBaseAudio) {
      const basePcm = await decodeAudioToStereoF32(localVideoPath, {
        maxDurationSec: baseDurationInFrames / fps,
        signal,
        liveChildren,
      });
      const limit = Math.min(mixBuf.length, baseSamples * CHANNELS, basePcm.length);
      for (let i = 0; i < limit; i += 1) {
        mixBuf[i] += basePcm[i]!;
      }
    }
  }

  // Background music (looped across totalSamples with exact `bgmEnvelopeGainAt` curve)
  const bgmSrc = mix ? mix.bgmFile : cfg.bgmFile;
  if (bgmSrc) {
    const localBgmPath = await resolveBurnMediaPath({
      src: bgmSrc,
      rendersDir,
      tmpDir,
      label: "burn-bgm",
      signal,
    });
    if (localBgmPath) {
      try {
        const bgmPcm = await decodeAudioToStereoF32(localBgmPath, { signal, liveChildren });
        const bgmFrames = Math.floor(bgmPcm.length / CHANNELS);
        if (bgmFrames > 0) {
          const envelopeConfig = mix
            ? {
                volume: mix.bgmVolume,
                ducking: Boolean(mix.ducking && mix.duckSegments?.length),
                segments: mix.duckSegments,
              }
            : (() => {
                const autoDuckSegments = speechSegments({
                  captions: popups.map((p) => ({
                    startMs: (p.start / fps) * 1_000,
                    endMs: (p.end / fps) * 1_000,
                  })),
                });
                return {
                  volume: cfg.bgmVolume ?? 0.12,
                  ducking: autoDuckSegments.length > 0,
                  segments: autoDuckSegments,
                };
              })();

          // Evaluate envelope every 48 samples (1.0 ms @ 48kHz) — exact smooth ramp & ducking.
          const stepSamples = 48;
          for (let blockStart = 0; blockStart < totalSamples; blockStart += stepSamples) {
            const ms = (blockStart / SAMPLE_RATE) * 1_000;
            const gain = bgmEnvelopeGainAt(ms, totalDurationMs, envelopeConfig);
            if (gain <= 0) continue;
            const blockEnd = Math.min(totalSamples, blockStart + stepSamples);
            for (let s = blockStart; s < blockEnd; s += 1) {
              const srcFrame = s % bgmFrames;
              mixBuf[s * 2] += bgmPcm[srcFrame * 2]! * gain;
              mixBuf[s * 2 + 1] += bgmPcm[srcFrame * 2 + 1]! * gain;
            }
          }
        }
      } catch (err) {
        if (signal.aborted) throw err;
        console.warn("[fast-burn] dropping unreadable BGM track:", err instanceof Error ? err.message : err);
      }
    } else {
      console.warn(`[fast-burn] BGM asset could not be resolved locally, skipping: ${bgmSrc}`);
    }
  }

  // Transition & Story SFX cues (`synthesizeTransitionSfxWavBytes` returns 48kHz stereo Int16 WAV)
  if (activeSfxCues.length > 0) {
    const sfxCache = new Map<TransitionSfxKind, Uint8Array>();
    for (const cue of activeSfxCues) {
      let wavBytes = sfxCache.get(cue.kind);
      if (!wavBytes) {
        wavBytes = synthesizeTransitionSfxWavBytes(cue.kind);
        sfxCache.set(cue.kind, wavBytes);
      }
      if (wavBytes.byteLength <= 44) continue;
      const view = new DataView(wavBytes.buffer, wavBytes.byteOffset + 44, wavBytes.byteLength - 44);
      const cueTotalFrames = Math.floor(view.byteLength / 4);
      const fromFrame = Math.max(0, Math.round(cue.timeSec * fps));
      const durFrames = Math.max(1, Math.round(cue.durationSec * fps));
      const startSample = Math.round((fromFrame / fps) * SAMPLE_RATE);
      const maxCueSamples = Math.min(cueTotalFrames, Math.round((durFrames / fps) * SAMPLE_RATE));
      const gain = cue.volumeLinear;
      for (let i = 0; i < maxCueSamples; i += 1) {
        const targetSample = startSample + i;
        if (targetSample >= totalSamples) break;
        const sampleL = view.getInt16(i * 4, true) / 32768;
        const sampleR = view.getInt16(i * 4 + 2, true) / 32768;
        mixBuf[targetSample * 2] += sampleL * gain;
        mixBuf[targetSample * 2 + 1] += sampleR * gain;
      }
    }
  }

  const wavPath = path.join(tmpDir, "burn-audio.wav");
  writeStereo16BitWav(wavPath, mixBuf);
  return { mode: "wav_file", wavPath };
}

export type FastSubtitleBurnOutcome =
  | {
      status: "rendered";
      stats: OverlayFrameSchedule["stats"] & { elapsedMs: number };
    }
  | {
      status: "fallback";
      reason: string;
    };

export async function renderFastSubtitleBurn(opts: {
  jobId: string;
  composition: VideoConfig;
  serveUrl: string;
  inputProps: SubtitleOverlayConfig & Record<string, unknown>;
  envVariables: Record<string, string>;
  rendersDir: string;
  outputLocation: string;
  concurrency: number;
  chromiumOptions: ChromiumOptions;
  cancelSignal: CancelSignal;
  onProgress: (pct: number, phase?: string) => void;
}): Promise<FastSubtitleBurnOutcome> {
  const eligibility = checkFastSubtitleBurnEligibility(opts.inputProps);
  if (!eligibility.eligible) {
    return { status: "fallback", reason: eligibility.reason };
  }

  const startedAt = Date.now();
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "fast-subtitle-burn-"));
  const tmpOutputMp4 = `${opts.outputLocation}.fastburn-${process.pid}-${Date.now()}.mp4`;
  const abortController = new AbortController();
  const liveChildren = new Set<ChildProcess>();
  let cancelled = false;

  opts.cancelSignal(() => {
    cancelled = true;
    abortController.abort();
    for (const child of liveChildren) {
      try {
        child.kill("SIGKILL");
      } catch {}
    }
  });

  let heartbeatTimer: ReturnType<typeof setInterval> | null = null;

  try {
    if (cancelled) throw new Error("renderFrames() got cancelled");

    const localVideoPath = await resolveBurnMediaPath({
      src: opts.inputProps.videoUrl,
      rendersDir: opts.rendersDir,
      tmpDir,
      label: "burn-base-video",
      signal: abortController.signal,
    });
    if (!localVideoPath) {
      return { status: "fallback", reason: "base_video_unresolved" };
    }

    const width = opts.composition.width || 1080;
    const height = opts.composition.height || 1920;
    const fps = opts.composition.fps || 30;
    const durationInFrames = Math.max(1, Math.round(opts.composition.durationInFrames));
    const tailHoldFrames = Math.max(0, Math.round(opts.inputProps.tailHoldFrames ?? 0));
    const baseDurationInFrames = Math.max(1, durationInFrames - tailHoldFrames);
    const baseDurationSec = baseDurationInFrames / fps;
    const totalDurationSec = durationInFrames / fps;

    let lastReportedPct = 0;
    const emitProgress = (pct: number) => {
      const clamped = Math.max(0, Math.min(95, Math.round(pct)));
      if (clamped > lastReportedPct) {
        lastReportedPct = clamped;
        opts.onProgress(clamped, "rendering");
      }
    };

    heartbeatTimer = setInterval(() => {
      opts.onProgress(Math.max(1, lastReportedPct), "rendering");
    }, HEARTBEAT_INTERVAL_MS);

    emitProgress(2);

    const preparedAudio = await prepareBurnAudio({
      cfg: opts.inputProps,
      localVideoPath,
      rendersDir: opts.rendersDir,
      tmpDir,
      fps,
      durationInFrames,
      baseDurationInFrames,
      signal: abortController.signal,
      liveChildren,
    });
    if (preparedAudio.mode === "fallback_required") {
      return { status: "fallback", reason: preparedAudio.reason };
    }
    if (cancelled) throw new Error("renderFrames() got cancelled");

    emitProgress(6);

    const syntheticEnabled = process.env.FAST_SUBTITLE_SYNTHETIC_ANIM !== "0";
    const logoCanvas =
      syntheticEnabled && opts.inputProps.logoOverlay
        ? await buildLogoOverlayCanvas({
            logoOverlay: opts.inputProps.logoOverlay,
            width,
            height,
            rendersDir: opts.rendersDir,
            tmpDir,
            signal: abortController.signal,
          })
        : null;
    if (cancelled) throw new Error("renderFrames() got cancelled");

    const plan = computeBurnRenderPlan(
      opts.inputProps,
      { width, height, fps, durationInFrames },
      {
        enableSyntheticAnimations: syntheticEnabled,
        hasPreRenderedLogo: logoCanvas !== null,
      },
    );
    const needsChromiumRender = plan.uniqueChromiumFrames.length > 0;
    const hasOverlayFrames = needsChromiumRender || logoCanvas !== null;
    const transparentPng =
      hasOverlayFrames && (plan.stats.transparentIdleFrames > 0 || !logoCanvas)
        ? await getTransparentPngBuffer(width, height)
        : null;
    const baseIdlePng = logoCanvas?.idlePng ?? transparentPng;

    console.log(
      `[fast-burn] job=${opts.jobId} plan: ${plan.stats.uniqueRenderedFrames}/${plan.stats.totalFrames} unique Chromium frames ` +
        `(synthCards=${plan.stats.syntheticCardCount}, synthAnim=${plan.stats.syntheticAnimFrames}, synthRest=${plan.stats.syntheticRestingFrames}, ` +
        `direct=${plan.stats.chromiumDirectFrames}, transparentIdle=${plan.stats.transparentIdleFrames}, ` +
        `logoIdleReused=${plan.stats.reusedLogoIdleFrames}, plateauReused=${plan.stats.reusedCaptionPlateauFrames}, audio=${preparedAudio.mode})`,
    );

    const padStopSec = ((tailHoldFrames + fps) / fps).toFixed(3);
    const baseVideoChain =
      tailHoldFrames > 0
        ? `[0:v:0]fps=${fps},` +
          `scale=${width}:${height}:force_original_aspect_ratio=increase:flags=bicubic,` +
          `crop=${width}:${height},setsar=1,` +
          `trim=end_frame=${baseDurationInFrames},setpts=PTS-STARTPTS,` +
          `tpad=stop_mode=clone:stop_duration=${padStopSec},` +
          `trim=end_frame=${durationInFrames},setpts=PTS-STARTPTS`
        : `[0:v:0]fps=${fps},` +
          `scale=${width}:${height}:force_original_aspect_ratio=increase:flags=bicubic,` +
          `crop=${width}:${height},setsar=1,` +
          `trim=end_frame=${durationInFrames},setpts=PTS-STARTPTS`;

    const inputArgs: string[] = ["-i", localVideoPath];
    let nextInputIdx = 1;
    let overlayInputIdx = -1;
    if (hasOverlayFrames) {
      overlayInputIdx = nextInputIdx++;
      inputArgs.push("-framerate", String(fps), "-f", "image2pipe", "-c:v", "png", "-i", "pipe:0");
    }

    let audioInputIdx = -1;
    if (preparedAudio.mode === "wav_file") {
      audioInputIdx = nextInputIdx++;
      inputArgs.push("-i", preparedAudio.wavPath);
    }

    const filterParts: string[] = [];
    if (hasOverlayFrames) {
      filterParts.push(`${baseVideoChain}[basev]`);
      filterParts.push(
        `[basev][${overlayInputIdx}:v:0]overlay=0:0:format=auto:eof_action=pass,format=yuv420p[vout]`,
      );
    } else {
      filterParts.push(`${baseVideoChain},format=yuv420p[vout]`);
    }

    const mapAndAudioArgs: string[] = ["-map", "[vout]"];
    if (preparedAudio.mode === "base_audio") {
      filterParts.push(
        `[0:a:0]aresample=${SAMPLE_RATE}:async=1:first_pts=0,` +
          `atrim=0:${baseDurationSec.toFixed(6)},asetpts=PTS-STARTPTS,` +
          `apad=whole_dur=${totalDurationSec.toFixed(6)},` +
          `atrim=0:${totalDurationSec.toFixed(6)},asetpts=PTS-STARTPTS[aout]`,
      );
      mapAndAudioArgs.push("-map", "[aout]", "-c:a", "aac", "-b:a", "192k", "-ar", String(SAMPLE_RATE));
    } else if (preparedAudio.mode === "wav_file") {
      mapAndAudioArgs.push(
        "-map",
        `${audioInputIdx}:a:0`,
        "-c:a",
        "aac",
        "-b:a",
        "192k",
        "-ar",
        String(SAMPLE_RATE),
      );
    } else {
      mapAndAudioArgs.push("-an");
    }

    const ffArgs: string[] = [
      "-hide_banner",
      "-loglevel",
      "error",
      "-y",
      ...inputArgs,
      "-filter_complex",
      filterParts.join(";"),
      ...mapAndAudioArgs,
      "-c:v",
      "libx264",
      "-preset",
      "veryfast",
      "-crf",
      "19",
      "-pix_fmt",
      "yuv420p",
      "-r",
      String(fps),
      "-movflags",
      "+faststart",
      "-f",
      "mp4",
      tmpOutputMp4,
    ];

    const ffChild = spawn(getFfmpegPath(), ffArgs, {
      stdio: [hasOverlayFrames ? "pipe" : "ignore", "ignore", "pipe"],
    });
    liveChildren.add(ffChild);

    let ffStderr = "";
    ffChild.stderr?.on("data", (chunk: Buffer) => {
      ffStderr = `${ffStderr}${chunk.toString("utf8")}`.slice(-2_500);
    });

    let ffExited = false;
    if (ffChild.stdin) {
      // Prevent unhandled EPIPE if ffmpeg terminates early on error or cancellation.
      ffChild.stdin.on("error", () => {});
    }

    const ffExitPromise = new Promise<void>((resolve, reject) => {
      ffChild.on("error", (err) => {
        ffExited = true;
        liveChildren.delete(ffChild);
        reject(cancelled ? new Error("renderFrames() got cancelled") : err);
      });
      ffChild.on("close", (code, signal) => {
        ffExited = true;
        liveChildren.delete(ffChild);
        if (cancelled) {
          reject(new Error("renderFrames() got cancelled"));
        } else if (code === 0) {
          resolve();
        } else {
          reject(
            new Error(
              `fast-burn ffmpeg exited ${code ?? signal}: ${ffStderr.trim().slice(-600)}`,
            ),
          );
        }
      });
    });
    // Attach a no-op handler until awaited so early exit during renderFrames never triggers unhandledRejection.
    ffExitPromise.catch(() => {});

    if (hasOverlayFrames) {
      const directBuffers = new Map<number, Buffer>();
      const rawMasterPngByCard = new Map<number, Buffer>();
      const synthCardPromises = new Map<number, Promise<SynthesizedCardAssets>>();
      let nextSynthOrderIdx = 0;
      let nextFrameToWrite = 0;
      let renderedLeadersCount = 0;
      let pumpChain: Promise<void> = Promise.resolve();
      let pumpError: Error | null = null;
      const totalChromiumLeaders = Math.max(1, plan.uniqueChromiumFrames.length);

      const writeFrameBuffer = (buf: Buffer): Promise<void> => {
        const stdin = ffChild.stdin;
        if (cancelled || ffExited || !stdin || stdin.destroyed || !stdin.writable) {
          return Promise.resolve();
        }
        const ok = stdin.write(buf);
        if (ok) return Promise.resolve();
        return new Promise<void>((resolve) => {
          const onDone = () => {
            stdin.off("drain", onDone);
            stdin.off("close", onDone);
            stdin.off("error", onDone);
            resolve();
          };
          stdin.once("drain", onDone);
          stdin.once("close", onDone);
          stdin.once("error", onDone);
        });
      };

      const ensureCardSynthesizing = (cardIndex: number) => {
        if (cancelled || ffExited) return;
        if (synthCardPromises.has(cardIndex)) return;
        const rawMasterPng = rawMasterPngByCard.get(cardIndex);
        if (!rawMasterPng || !baseIdlePng) return;
        const animSpecs = plan.synthAnimsByCard.get(cardIndex) ?? [];
        const p = synthesizeCardAssets({
          rawMasterPng,
          animSpecs,
          width,
          height,
          logoCanvas,
          baseIdlePng,
        });
        p.then(
          () => {
            if (!cancelled && !ffExited) drainReadyFrames();
          },
          () => {
            // Handled when awaited in drainReadyFrames.
          },
        );
        synthCardPromises.set(cardIndex, p);
      };

      const kickSyntheticLookahead = () => {
        if (cancelled || ffExited) return;
        while (
          nextSynthOrderIdx < plan.syntheticCardOrder.length &&
          (plan.lastUseByCard.get(plan.syntheticCardOrder[nextSynthOrderIdx]!) ?? -1) < nextFrameToWrite
        ) {
          nextSynthOrderIdx += 1;
        }
        const limit = Math.min(plan.syntheticCardOrder.length, nextSynthOrderIdx + SYNTH_LOOKAHEAD_CARDS);
        for (let i = nextSynthOrderIdx; i < limit; i += 1) {
          const cardIdx = plan.syntheticCardOrder[i]!;
          if (rawMasterPngByCard.has(cardIdx)) {
            ensureCardSynthesizing(cardIdx);
          }
        }
      };

      const drainReadyFrames = () => {
        pumpChain = pumpChain
          .then(async () => {
            while (nextFrameToWrite < durationInFrames && !cancelled && !ffExited) {
              const action = plan.actions[nextFrameToWrite]!;
              let buf: Buffer | undefined;

              if (action.kind === "transparent") {
                buf = transparentPng ?? undefined;
              } else if (action.kind === "logo_idle") {
                buf = logoCanvas?.idlePng;
              } else if (action.kind === "chromium_direct") {
                buf = directBuffers.get(action.leaderFrame);
                if (!buf) break;
              } else {
                // synthetic_resting | synthetic_anim
                if (!rawMasterPngByCard.has(action.cardIndex)) break;
                ensureCardSynthesizing(action.cardIndex);
                const assetsPromise = synthCardPromises.get(action.cardIndex);
                if (!assetsPromise) break;
                const assets = await assetsPromise;
                if (cancelled || ffExited) break;
                buf =
                  action.kind === "synthetic_resting"
                    ? assets.restingPng
                    : (assets.animPngs.get(action.cacheKey) ?? assets.restingPng);
              }

              if (!buf) break;

              const currentFrame = nextFrameToWrite;
              nextFrameToWrite += 1;

              if (
                action.kind === "chromium_direct" &&
                plan.lastUseByLeader.get(action.leaderFrame) === currentFrame
              ) {
                directBuffers.delete(action.leaderFrame);
              } else if (
                (action.kind === "synthetic_resting" || action.kind === "synthetic_anim") &&
                plan.lastUseByCard.get(action.cardIndex) === currentFrame
              ) {
                rawMasterPngByCard.delete(action.cardIndex);
                synthCardPromises.delete(action.cardIndex);
              }

              kickSyntheticLookahead();
              await writeFrameBuffer(buf);

              const renderFrac = needsChromiumRender
                ? renderedLeadersCount / totalChromiumLeaders
                : 1;
              const pipeFrac = nextFrameToWrite / durationInFrames;
              emitProgress(6 + renderFrac * 66 + pipeFrac * 23);
            }
          })
          .catch((err: unknown) => {
            pumpError = err instanceof Error ? err : new Error(String(err));
          });
      };

      // Kick immediately in case leading frames are transparent or logo-idle.
      drainReadyFrames();

      if (needsChromiumRender) {
        const { renderFrames } = await import(
          /* webpackIgnore: true */ "@remotion/renderer" as string
        );
        const hasStaticMasters = Object.keys(plan.fastBurnStaticCardFrames).length > 0;
        const overlayInputProps: SubtitleOverlayConfig & Record<string, unknown> = {
          ...opts.inputProps,
          durationInFrames,
          omitBaseVideo: true,
          ...(hasStaticMasters
            ? { fastBurnStaticCardFrames: plan.fastBurnStaticCardFrames }
            : {}),
        };

        await renderFrames({
          composition: {
            ...opts.composition,
            width,
            height,
            fps,
            durationInFrames,
            props: overlayInputProps,
          },
          serveUrl: opts.serveUrl,
          outputDir: null,
          inputProps: overlayInputProps,
          envVariables: opts.envVariables,
          frames: plan.uniqueChromiumFrames,
          imageFormat: "png",
          concurrency: opts.concurrency,
          muted: true,
          cancelSignal: opts.cancelSignal,
          timeoutInMilliseconds: 7_200_000,
          chromiumOptions: opts.chromiumOptions,
          onStart: () => {},
          onFrameUpdate: () => {},
          onFrameBuffer: (buffer: Buffer, frame: number) => {
            if (cancelled || ffExited) return;
            renderedLeadersCount += 1;
            const staticCardIndex = plan.fastBurnStaticCardFrames[String(frame)];
            if (typeof staticCardIndex === "number") {
              rawMasterPngByCard.set(staticCardIndex, buffer);
              kickSyntheticLookahead();
            } else {
              directBuffers.set(frame, buffer);
            }
            const renderFrac = renderedLeadersCount / totalChromiumLeaders;
            const pipeFrac = nextFrameToWrite / durationInFrames;
            emitProgress(6 + renderFrac * 66 + pipeFrac * 23);
            drainReadyFrames();
          },
        });
      }

      drainReadyFrames();
      await pumpChain;
      if (pumpError) throw pumpError;
      if (!cancelled && !ffExited && nextFrameToWrite !== durationInFrames) {
        throw new Error(
          `fast-burn incomplete frame stream (${nextFrameToWrite}/${durationInFrames})`,
        );
      }
      if (ffChild.stdin && !ffChild.stdin.destroyed && !ffExited) {
        await new Promise<void>((resolve) => {
          const done = () => {
            ffChild.stdin?.off("close", done);
            ffChild.stdin?.off("error", done);
            resolve();
          };
          ffChild.stdin!.once("close", done);
          ffChild.stdin!.once("error", done);
          ffChild.stdin!.end(done);
        });
      }
    }

    await ffExitPromise;

    if (!fs.existsSync(tmpOutputMp4) || fs.statSync(tmpOutputMp4).size < 1024) {
      throw new Error("fast-burn produced empty MP4 output");
    }
    fs.mkdirSync(path.dirname(opts.outputLocation), { recursive: true });
    fs.renameSync(tmpOutputMp4, opts.outputLocation);
    emitProgress(95);

    const elapsedMs = Date.now() - startedAt;
    console.log(
      `[fast-burn] job=${opts.jobId} completed in ${(elapsedMs / 1000).toFixed(2)}s ` +
        `(${plan.stats.uniqueRenderedFrames}/${plan.stats.totalFrames} Chromium frames, ` +
        `synthCards=${plan.stats.syntheticCardCount}, synthAnim=${plan.stats.syntheticAnimFrames})`,
    );
    return {
      status: "rendered",
      stats: { ...plan.stats, elapsedMs },
    };
  } catch (err) {
    try {
      if (fs.existsSync(tmpOutputMp4)) fs.rmSync(tmpOutputMp4, { force: true });
    } catch {}
    try {
      if (fs.existsSync(opts.outputLocation)) fs.rmSync(opts.outputLocation, { force: true });
    } catch {}
    throw err;
  } finally {
    if (heartbeatTimer) clearInterval(heartbeatTimer);
    for (const child of liveChildren) {
      try {
        child.kill("SIGKILL");
      } catch {}
    }
    liveChildren.clear();
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {}
  }
}
