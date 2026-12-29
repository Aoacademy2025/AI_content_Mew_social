import { execFile, type ChildProcess } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { CancelSignal } from "@remotion/renderer";
import sharp from "sharp";
import { bgmEnvelopeGainAt, speechSegments } from "@/lib/background-music";
import { isStillBroll, resolveBrollPlaybackPlan } from "@/lib/broll-playback";
import { brollCutAfter, effectiveBrollFit, movementClock, movementPose, type MovementClock, type BrollFit } from "@/lib/broll-window-style";
import { resolveContainedFile, resolveLocalMediaFile } from "@/lib/contained-path";
import { getFfmpegPath } from "@/lib/ffmpeg-path";
import {
  resolveStoredMediaDemuxer,
  safeInputArgs,
  type MediaKind,
  type SafeInputDemuxer,
} from "@/lib/media-probe-args";
import { isMotionBrollUri, parseMotionTemplateIdFromUri } from "@/lib/motion-broll-catalog";
import { isCurrentLook, lookField } from "@/lib/look";
import { cardArtContext, cardsBefore } from "@/lib/motion-session";
import { cardDips, captionsSpeakForCard, captionTrackPopups, clipEnding, pictureCutAfter } from "@/lib/motion-visible-copy";
import { sanitizeBackgroundColors } from "@/lib/render-background";
import {
  effectiveSfxMode,
  planTransitionSfxCues,
  synthesizeTransitionSfxWavBytes,
  type TransitionSfxKind,
} from "@/lib/transition-sfx";
import type { ShortVideoConfig } from "@/remotion/types";

const SAMPLE_RATE = 48_000;
const CHANNELS = 2;
const CROSSFADE_FRAMES = 8;
const HEARTBEAT_INTERVAL_MS = 10_000;
const DEFAULT_CACHE_DIR = "/tmp/heroai-broll-seg-cache";
const MAX_CACHE_BYTES = Math.round(1.5 * 1024 * 1024 * 1024); // 1.5 GB
const MAX_CACHE_AGE_MS = 24 * 60 * 60 * 1_000; // 24 hours
const STALE_TMP_AGE_MS = 15 * 60 * 1_000; // 15 minutes
const MAX_XFADE_BATCH = 16;
export const MAX_HYBRID_MOTION_WINDOWS = 16;
export const MAX_HYBRID_MOTION_FRAME_SHARE = 0.65;
const MOTION_CACHE_BASENAME_RE = /^motion-[a-f0-9]{16,64}\.mp4$/;

const KB_DRIFT_VECTORS: readonly [number, number][] = [
  [-12, -8],
  [12, -6],
  [-10, 8],
  [10, 8],
];

const DEFAULT_ENCODE_CONCURRENCY = 2;
const MAX_ENCODE_CONCURRENCY = 4;

/**
 * HERO-198: Resolve bounded concurrency and per-process FFmpeg thread budget for
 * fast-broll segment encoding. Keeps single-threaded filters (`zoompan`, `eq`, `vignette`)
 * overlapped across 2 workers by default without oversubscribing a 4-vCPU VPS.
 * Setting `FAST_BROLL_ENCODE_CONCURRENCY=1` reverts to legacy sequential encoding.
 */
export function resolveFastBrollEncodeConfig(
  env: NodeJS.ProcessEnv = process.env,
  cpuCount: number = os.cpus().length || 4,
): { concurrency: number; threads: number | null } {
  const rawConc = Number(env.FAST_BROLL_ENCODE_CONCURRENCY);
  const concurrency =
    Number.isFinite(rawConc) && rawConc >= 1
      ? Math.max(1, Math.min(MAX_ENCODE_CONCURRENCY, Math.floor(rawConc)))
      : DEFAULT_ENCODE_CONCURRENCY;
  const rawThreads = Number(env.FAST_BROLL_ENCODE_THREADS);
  if (Number.isFinite(rawThreads) && rawThreads >= 1) {
    return { concurrency, threads: Math.max(1, Math.min(8, Math.floor(rawThreads))) };
  }
  if (concurrency <= 1) {
    return { concurrency: 1, threads: null };
  }
  const safeCpu = Number.isFinite(cpuCount) && cpuCount >= 1 ? Math.floor(cpuCount) : 4;
  return {
    concurrency,
    threads: Math.max(1, Math.min(4, Math.floor(safeCpu / concurrency))),
  };
}

const SEAM_H264_X264_ARGS = [
  "-c:v",
  "libx264",
  "-preset",
  "superfast",
  "-crf",
  "18",
  "-profile:v",
  "high",
  "-level",
  "4.1",
  "-bf",
  "0",
  "-g",
  "30",
  "-keyint_min",
  "30",
  "-pix_fmt",
  "yuv420p",
  "-color_range",
  "tv",
  "-colorspace",
  "bt709",
  "-color_primaries",
  "bt709",
  "-color_trc",
  "bt709",
  "-vsync",
  "cfr",
] as const;

const SEGMENT_X264_ARGS = [
  ...SEAM_H264_X264_ARGS,
  "-video_track_timescale",
  "30000",
] as const;

const VIDEO_TRACK_TIMESCALE = 30_000;

/**
 * HERO-209: Force exact IDR keyframes at the incoming (`n = CROSSFADE_FRAMES`) and
 * outgoing (`n = totalFrames - CROSSFADE_FRAMES`) crossfade boundaries in Stage 1 so
 * Stage 3 can stream-copy untouched interior frames (`-c:v copy`) bit-exactly and only
 * xfade-encode the 8-frame transition seams.
 */
function buildSeamKeyframeArgs(totalFrames: number): string[] {
  if (totalFrames <= CROSSFADE_FRAMES * 2) return [];
  const tailStart = totalFrames - CROSSFADE_FRAMES;
  return ["-force_key_frames", `expr:eq(n,${CROSSFADE_FRAMES})+eq(n,${tailStart})`];
}

export function canUseSeamOnlyCrossfadeStitch(args: {
  stitchItems: readonly { frames: number; overlapWithNext: number }[];
  durationInFrames: number;
  fps: number;
  endsOnCut: boolean;
  fadeFrames?: number;
  env?: NodeJS.ProcessEnv;
}): boolean {
  if (args.env?.FAST_BROLL_SEAM_STITCH === "0") return false;
  if (!Number.isInteger(args.fps) || args.fps <= 0 || VIDEO_TRACK_TIMESCALE % args.fps !== 0) {
    return false;
  }
  const items = args.stitchItems;
  if (items.length < 2) return false;
  if (!items.some((it) => it.overlapWithNext > 0)) return false;

  const stitchedTotalFrames = items.reduce((sum, it) => sum + it.frames - it.overlapWithNext, 0);
  if (stitchedTotalFrames !== args.durationInFrames) return false;

  for (let i = 0; i < items.length; i += 1) {
    const prevOv = i > 0 ? items[i - 1]!.overlapWithNext : 0;
    const nextOv = items[i]!.overlapWithNext;
    if (prevOv !== 0 && prevOv !== CROSSFADE_FRAMES) return false;
    if (nextOv !== 0 && nextOv !== CROSSFADE_FRAMES) return false;
    if ((prevOv > 0 || nextOv > 0) && items[i]!.frames <= CROSSFADE_FRAMES * 2) return false;
    if (items[i]!.frames <= prevOv + nextOv) return false;
  }

  const lastItem = items[items.length - 1]!;
  const lastPrevOv = items[items.length - 2]!.overlapWithNext;
  if (!args.endsOnCut && lastItem.frames - lastPrevOv < (args.fadeFrames ?? 12)) {
    return false;
  }
  return true;
}

/**
 * HERO-201: Faster, higher-fidelity temporary x264 settings for intermediate multi-batch
 * `xfade-batch-*.mp4` files that are immediately re-encoded by the final stitch pass at
 * `SEGMENT_X264_ARGS` (`-preset superfast -crf 18`).
 */
export const INTERMEDIATE_XFADE_X264_ARGS = [
  "-c:v",
  "libx264",
  "-preset",
  "ultrafast",
  "-crf",
  "16",
  "-profile:v",
  "high",
  "-level",
  "4.1",
  "-bf",
  "0",
  "-g",
  "30",
  "-keyint_min",
  "30",
  "-pix_fmt",
  "yuv420p",
  "-color_range",
  "tv",
  "-colorspace",
  "bt709",
  "-color_primaries",
  "bt709",
  "-color_trc",
  "bt709",
  "-vsync",
  "cfr",
  "-video_track_timescale",
  "30000",
] as const;

export type FastBrollEligibility =
  | { eligible: true }
  | { eligible: false; reason: string };

export type FastBrollRenderOutcome =
  | {
      status: "rendered";
      cachedWindows: number;
      encodedWindows: number;
      encodedBackdrops: number;
      reusedBackdrops: number;
      durationMs: number;
      stageTimingsMs: { segments: number; audio: number; stitch: number };
    }
  | {
      status: "skipped";
      reason: string;
    };

export type ResolvedLocalFastBrollMedia = {
  realpath: string;
  demuxer: SafeInputDemuxer;
  size: number;
  mtimeMs: number;
};

export function getFastBrollCacheDir(env: NodeJS.ProcessEnv = process.env): string {
  const custom = env.FAST_BROLL_CACHE_DIR?.trim();
  return custom ? path.resolve(custom) : DEFAULT_CACHE_DIR;
}

/**
 * Checks whether a `ShortVideoComposition` render (preview or `broll-rerender`) can run on the
 * segment-cached FFmpeg compositor (`FAST_BROLL_RENDER !== "0"` by default).
 *
 * Requires zero active React DOM text/motion/story/watermark layers. Supports both unit-speed,
 * non-frozen, non-`motion://` B-roll windows and 0-B-roll placeholder renders (`brollSource="external"`,
 * solid black or `backgroundColors` gradient backdrop + local voice/BGM audio).
 */
export function checkFastBrollRenderEligibility(
  cfg: ShortVideoConfig | null | undefined,
  env: NodeJS.ProcessEnv = process.env,
): FastBrollEligibility {
  if (env.FAST_BROLL_RENDER === "0") {
    return { eligible: false, reason: "disabled_by_env" };
  }
  if (!cfg || typeof cfg !== "object") {
    return { eligible: false, reason: "missing_config" };
  }
  if (!Array.isArray(cfg.bgVideos)) {
    return { eligible: false, reason: "invalid_bg_videos" };
  }

  if (Array.isArray(cfg.keywordPopups) && cfg.keywordPopups.length > 0) {
    return { eligible: false, reason: "keyword_popups_present" };
  }
  if (cfg.headlineHook?.enabled) {
    return { eligible: false, reason: "headline_hook_enabled" };
  }
  if (cfg.watermark) {
    return { eligible: false, reason: "watermark_enabled" };
  }
  if (Array.isArray(cfg.storyOverlays) && cfg.storyOverlays.length > 0) {
    return { eligible: false, reason: "story_overlays_present" };
  }

  const enabledWindows = cfg.bgVideos.filter(
    (v) => v && v.brollEnabled !== false && typeof v.src === "string" && v.src.trim().length > 0,
  );

  if (enabledWindows.length === 0) {
    if (
      typeof cfg.durationInFrames !== "number" ||
      !Number.isFinite(cfg.durationInFrames) ||
      Math.round(cfg.durationInFrames) <= 0
    ) {
      return { eligible: false, reason: "invalid_duration" };
    }
    const hasVoice = typeof cfg.voiceFile === "string" && cfg.voiceFile.trim().length > 0;
    const hasBgm = typeof cfg.bgmFile === "string" && cfg.bgmFile.trim().length > 0;
    if (!hasVoice && !hasBgm) {
      return { eligible: false, reason: "no_media_sources" };
    }
    return { eligible: true };
  }

  for (const v of enabledWindows) {
    if (v.motionTemplate || isMotionBrollUri(v.src)) {
      return { eligible: false, reason: "motion_broll_present" };
    }
    if (typeof v.freezeAtEndFrames === "number" && v.freezeAtEndFrames > 0) {
      return { eligible: false, reason: "freeze_frames_present" };
    }
    if (v.playbackRate !== undefined && Math.abs(v.playbackRate - 1) > 0.001) {
      return { eligible: false, reason: "non_unit_playback_rate" };
    }
  }

  return { eligible: true };
}

export type HybridMotionWindowPlan = {
  bgVideoIndex: number;
  segDurFrames: number;
  tailFrames: number;
  totalWindowFrames: number;
  durationSec: number;
  cacheKey: string;
  cachePath: string;
  singleWindowShortConfig: ShortVideoConfig;
};

export type FastBrollMotionHybridPlan =
  | {
      eligible: true;
      windows: HybridMotionWindowPlan[];
      totalMotionFrames: number;
      nonMotionWindowCount: number;
    }
  | {
      eligible: false;
      reason: string;
    };

function canonicalJsonForHash(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalJsonForHash(item)).join(",")}]`;
  }
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJsonForHash(v)}`).join(",")}}`;
}

export function computeMotionWindowCacheKey(args: {
  width: number;
  height: number;
  fps: number;
  totalWindowFrames: number;
  src: string;
  fallbackTemplateId: string;
  motionTemplate: unknown;
  motionBackdrop?: ShortVideoConfig["bgVideos"][number]["motionBackdrop"];
  thaiWordBreaks?: unknown;
  captionTrack?: unknown;
  cardNeighbours?: unknown;
  cardDip?: unknown;
  look?: unknown;
}): string {
  return createHash("sha256")
    .update(
      canonicalJsonForHash({
        // Identical script props now render content-specific illustrations.
        // A clip without `look` keeps the segments it already has.
        version: isCurrentLook(args.look) ? "motion-hybrid-v8" : "motion-hybrid-v6",
        motionBackdrop: args.motionBackdrop ?? null,
        width: args.width,
        height: args.height,
        fps: args.fps,
        totalWindowFrames: args.totalWindowFrames,
        src: args.src,
        fallbackTemplateId: args.fallbackTemplateId,
        motionTemplate: args.motionTemplate ?? null,
        thaiWordBreaks: args.thaiWordBreaks ?? null,
        captionTrack: args.captionTrack,
        cardNeighbours: args.cardNeighbours,
        cardDip: args.cardDip,
      }),
    )
    .digest("hex")
    .slice(0, 32);
}

/**
 * HERO-157: When a `ShortVideoComposition` render is rejected from `fast-broll` ONLY because
 * one or more B-roll windows are `motion://` / `motionTemplate` scenes (and has no DOM text/
 * watermark/story overlays, no freeze frames, and no non-unit playbackRate), plan a hybrid pass
 * that pre-renders ONLY the motion windows via Remotion into content-addressed cached MP4s and
 * then runs the full multi-segment composition through `renderFastBrollComposition`.
 */
export function planFastBrollMotionHybrid(
  cfg: ShortVideoConfig | null | undefined,
  opts: {
    width: number;
    height: number;
    fps: number;
    durationInFrames: number;
    thaiWordBreaks?: ShortVideoConfig["thaiWordBreaks"];
    env?: NodeJS.ProcessEnv;
  },
): FastBrollMotionHybridPlan {
  const env = opts.env ?? process.env;
  if (env.FAST_BROLL_RENDER === "0") {
    return { eligible: false, reason: "disabled_by_env" };
  }
  if (env.FAST_BROLL_MOTION_HYBRID === "0") {
    return { eligible: false, reason: "hybrid_disabled_by_env" };
  }
  if (!cfg || typeof cfg !== "object") {
    return { eligible: false, reason: "missing_config" };
  }
  if (!Array.isArray(cfg.bgVideos) || cfg.bgVideos.length === 0) {
    return { eligible: false, reason: "no_bg_videos" };
  }
  if (Array.isArray(cfg.keywordPopups) && cfg.keywordPopups.length > 0) {
    return { eligible: false, reason: "keyword_popups_present" };
  }
  if (cfg.headlineHook?.enabled) {
    return { eligible: false, reason: "headline_hook_enabled" };
  }
  if (cfg.watermark) {
    return { eligible: false, reason: "watermark_enabled" };
  }
  if (Array.isArray(cfg.storyOverlays) && cfg.storyOverlays.length > 0) {
    return { eligible: false, reason: "story_overlays_present" };
  }

  const fps = Math.max(1, Math.round(opts.fps || 30));
  const width = Math.max(2, Math.round(opts.width || 1080));
  const height = Math.max(2, Math.round(opts.height || 1920));
  const durationInFrames = Math.max(1, Math.round(opts.durationInFrames || cfg.durationInFrames || 0));

  type IndexedSeg = {
    bgVideoIndex: number;
    seg: ShortVideoConfig["bgVideos"][number];
    startFrame: number;
    endFrame: number;
    brollEnabled: boolean;
    isMotion: boolean;
  };
  const indexedSegs: IndexedSeg[] = [];
  for (let idx = 0; idx < cfg.bgVideos.length; idx += 1) {
    const v = cfg.bgVideos[idx];
    if (!v || !Number.isFinite(v.start) || !Number.isFinite(v.end) || v.end <= v.start) {
      continue;
    }
    const startFrame = Math.max(0, Math.round(v.start * fps));
    const endFrame = Math.min(durationInFrames, Math.round(v.end * fps));
    if (endFrame <= startFrame) continue;
    const brollEnabled = v.brollEnabled !== false && typeof v.src === "string" && v.src.trim().length > 0;
    if (brollEnabled) {
      if (typeof v.freezeAtEndFrames === "number" && v.freezeAtEndFrames > 0) {
        return { eligible: false, reason: "freeze_frames_present" };
      }
      if (v.playbackRate !== undefined && Math.abs(v.playbackRate - 1) > 0.001) {
        return { eligible: false, reason: "non_unit_playback_rate" };
      }
    }
    const isMotion = brollEnabled && Boolean(v.motionTemplate || isMotionBrollUri(v.src));
    indexedSegs.push({ bgVideoIndex: idx, seg: v, startFrame, endFrame, brollEnabled, isMotion });
  }

  const cutAfter = pictureCutAfter(
    indexedSegs.map((item) => item.seg),
    cfg.brollTransition,
    cfg.look,
  );
  const dips = cardDips(indexedSegs.map((item) => item.seg), indexedSegs.map((item) => item.endFrame - item.startFrame), cfg.look);
  const cfAt = (a: number, b: number) =>
    Math.min(CROSSFADE_FRAMES, Math.floor(Math.min(a, b) / 3));

  const cacheDir = getFastBrollCacheDir(env);
  const windows: HybridMotionWindowPlan[] = [];
  let nonMotionWindowCount = 0;
  let totalMotionFrames = 0;

  for (let i = 0; i < indexedSegs.length; i += 1) {
    const item = indexedSegs[i]!;
    if (!item.brollEnabled) continue;
    if (!item.isMotion) {
      nonMotionWindowCount += 1;
      continue;
    }
    const isLast = i === indexedSegs.length - 1;
    const segDurFrames = item.endFrame - item.startFrame;
    const nextItem = isLast ? null : indexedSegs[i + 1]!;
    const nextDur = nextItem ? nextItem.endFrame - nextItem.startFrame : 0;
    const hasGapAfter = Boolean(nextItem && nextItem.startFrame > item.endFrame);
    const tailFrames =
      isLast ||
      cutAfter[i] ||
      !nextItem ||
      !nextItem.brollEnabled ||
      hasGapAfter
        ? 0
        : cfAt(segDurFrames, nextDur);
    const totalWindowFrames = segDurFrames + tailFrames;
    const durationSec = totalWindowFrames / fps;
    const fallbackTemplateId = parseMotionTemplateIdFromUri(item.seg.src) ?? "doodle.hook-character";
    const resolvedWordBreaks = opts.thaiWordBreaks ?? cfg.thaiWordBreaks;
    // The window is rendered on its own clock. Hand it the answer for its place in the clip.
    const spoken = captionTrackPopups(cfg.captionTrack, fps);
    const cardNeighbours = isCurrentLook(cfg.look) ? {
      artContext: cardArtContext(cfg.bgVideos, item.bgVideoIndex),
      cardsBefore: cardsBefore(cfg.bgVideos, item.bgVideoIndex, { fps, captions: spoken }),
    } : undefined;
    const captionTrack = isCurrentLook(cfg.look) && captionsSpeakForCard(
      item.seg.motionTemplate, spoken, item.startFrame, item.endFrame, fps,
    ) ? [{ text: item.seg.motionTemplate!.props!.subtitle!, startMs: 0, endMs: segDurFrames / fps * 1000 }] : undefined;
    const cacheKey = computeMotionWindowCacheKey({
      width,
      height,
      fps,
      totalWindowFrames,
      src: item.seg.src,
      fallbackTemplateId,
      motionTemplate: item.seg.motionTemplate,
      motionBackdrop: item.seg.motionBackdrop,
      thaiWordBreaks: resolvedWordBreaks,
      captionTrack,
      cardNeighbours,
      cardDip: dips[i],
      look: cfg.look,
    });
    const cachePath = path.join(cacheDir, `motion-${cacheKey}.mp4`);
    const singleWindowShortConfig: ShortVideoConfig = {
      bgVideos: [
        {
          ...item.seg,
          start: 0,
          end: durationSec,
          brollEnabled: true,
          keepClipAudio: false,
          // How it meets the next picture is up to the whole clip. On its own it would end in a fade to black.
          ...(isCurrentLook(cfg.look) ? { transition: "cut" as const } : {}),
        },
      ],
      keywordPopups: [],
      voiceFile: "",
      voiceVolume: 0,
      durationInFrames: totalWindowFrames,
      brollTransition: "cut",
      kenBurns: false,
      watermark: false,
      ...(resolvedWordBreaks ? { thaiWordBreaks: resolvedWordBreaks } : {}),
      ...(captionTrack ? { captionTrack } : {}),
      ...(cardNeighbours ? { cardNeighbours } : {}),
      ...(dips[i] ? { cardDip: dips[i] } : {}),
      ...lookField(cfg.look),
    };
    windows.push({
      bgVideoIndex: item.bgVideoIndex,
      segDurFrames,
      tailFrames,
      totalWindowFrames,
      durationSec,
      cacheKey,
      cachePath,
      singleWindowShortConfig,
    });
    totalMotionFrames += totalWindowFrames;
  }

  if (windows.length === 0) {
    return { eligible: false, reason: "no_motion_windows" };
  }
  if (nonMotionWindowCount === 0) {
    return { eligible: false, reason: "all_motion_windows" };
  }
  if (windows.length > MAX_HYBRID_MOTION_WINDOWS) {
    return { eligible: false, reason: "too_many_motion_windows" };
  }
  if (totalMotionFrames > Math.ceil(durationInFrames * MAX_HYBRID_MOTION_FRAME_SHARE)) {
    return { eligible: false, reason: "motion_frame_share_too_high" };
  }

  return {
    eligible: true,
    windows,
    totalMotionFrames,
    nonMotionWindowCount,
  };
}

/**
 * Rewrite pre-rendered motion windows on a cloned `ShortVideoConfig` so `renderFastBrollComposition`
 * consumes their cached MP4 segments directly without applying extra Ken Burns pan/zoom.
 */
export function applyPrerenderedMotionWindows(
  cfg: ShortVideoConfig,
  resolvedByBgVideoIndex: ReadonlyMap<number, { mp4Path: string; durationSec: number }>,
): ShortVideoConfig {
  // A drawn card loses its mark below, so how it ends is written down first.
  const cuts = pictureCutAfter(cfg.bgVideos, cfg.brollTransition, cfg.look);
  if (cuts.length) cuts[cuts.length - 1] = clipEnding(cfg).cut;
  return {
    ...cfg,
    bgVideos: cfg.bgVideos.map((seg, idx) => {
      const resolved = resolvedByBgVideoIndex.get(idx);
      if (!resolved) return seg;
      const { motionTemplate: _removedMotion, motionBackdrop, ...rest } = seg;
      void _removedMotion;
      return {
        ...rest,
        src: resolved.mp4Path,
        // A presenter pre-render already contains its exact movement and grade.
        ...(motionBackdrop?.presenterStartFrame !== undefined ? { timelineAligned: true } : {}),
        provider: "pexels" as const,
        stillImage: false,
        alreadyAnimatedStill: false,
        isUploadedMovingVideo: true,
        clipOffset: 0,
        clipDuration: resolved.durationSec,
        fit: "cover" as const,
        ...(cuts[idx] ? { transition: "cut" as const } : {}),
      };
    }),
  };
}

function decodeRelativeSegment(raw: string): string | null {
  try {
    const decoded = decodeURIComponent(raw);
    if (!decoded || decoded.includes("\0")) return null;
    return decoded;
  } catch {
    return null;
  }
}

function isAllowedInternalOrigin(parsed: URL, env: NodeJS.ProcessEnv): boolean {
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return false;
  const host = parsed.hostname.toLowerCase();
  if (host === "127.0.0.1" || host === "localhost" || host === "::1" || host === "[::1]") {
    return true;
  }
  for (const rawBase of [env.RENDER_INTERNAL_BASE_URL, env.NEXTAUTH_URL]) {
    if (!rawBase) continue;
    try {
      if (new URL(rawBase).origin === parsed.origin) return true;
    } catch {
      // ignore malformed env
    }
  }
  return false;
}

function resolveContainedPathname(pathname: string, rendersDir: string): string | null {
  if (!pathname.startsWith("/") || pathname.startsWith("//") || pathname.includes("\0")) {
    return null;
  }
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
      [path.join(cwd, "public", "stocks"), path.join(cwd, "stocks")],
    ],
    ["/api/music/", [path.join(cwd, "public", "music")]],
    ["/music/", [path.join(cwd, "public", "music")]],
    ["/uploads/", [path.join(cwd, "public", "uploads")]],
  ];

  for (const [prefix, dirs] of routePrefixes) {
    if (!pathname.startsWith(prefix)) continue;
    const rest = decodeRelativeSegment(pathname.slice(prefix.length));
    if (!rest) return null;
    for (const dir of dirs) {
      const hit = resolveContainedFile(dir, rest);
      if (hit.ok) return hit.path;
    }
    const viaShared = resolveLocalMediaFile(pathname, { stocks: true });
    if (viaShared.ok) return viaShared.path;
    return null;
  }

  const viaShared = resolveLocalMediaFile(pathname, { stocks: true });
  if (viaShared.ok) return viaShared.path;

  // Support flat loopback test-fixture URLs like `http://127.0.0.1:<port>/clip.mp4` served from `rendersDir`.
  const bareRest = decodeRelativeSegment(pathname.slice(1));
  if (bareRest && !bareRest.includes("/") && !bareRest.includes("\\")) {
    const inRendersDir = resolveContainedFile(rendersDir, bareRest);
    if (inRendersDir.ok) return inRendersDir.path;
  }

  return null;
}

/**
 * Resolves a media reference strictly to a realpath-contained local file on disk and verifies a
 * G24 allowlisted FFmpeg demuxer (`resolveStoredMediaDemuxer`).
 *
 * Never fetches over the network and never passes URLs or uncontained paths to FFmpeg.
 */
export function resolveContainedFastBrollMedia(
  src: string,
  rendersDir: string,
  kinds: readonly MediaKind[],
  env: NodeJS.ProcessEnv = process.env,
): ResolvedLocalFastBrollMedia | null {
  if (typeof src !== "string") return null;
  const trimmed = src.trim();
  if (!trimmed || trimmed.includes("\0")) return null;
  if (/^(motion:|file:|data:|blob:)/i.test(trimmed)) return null;

  let candidateRealPath: string | null = null;

  if (trimmed.startsWith("/") && !trimmed.startsWith("//")) {
    // Could be either a web route (`/api/renders/x.mp4`) or an absolute path inside an allowed media root.
    const cleanRoute = trimmed.split(/[?#]/)[0] ?? "";
    candidateRealPath = resolveContainedPathname(cleanRoute, rendersDir);

    if (!candidateRealPath && path.isAbsolute(trimmed)) {
      const cwd = process.cwd();
      const allowedRoots = [
        rendersDir,
        path.join(cwd, "public", "renders"),
        path.join(cwd, "renders"),
        path.join(cwd, "stocks"),
        path.join(cwd, "public", "stocks"),
        path.join(cwd, "public", "music"),
        path.join(cwd, "public", "uploads"),
      ];
      for (const root of allowedRoots) {
        const resolvedRoot = path.resolve(root);
        const rel = path.relative(resolvedRoot, trimmed);
        if (rel && !rel.startsWith("..") && !path.isAbsolute(rel)) {
          const hit = resolveContainedFile(resolvedRoot, rel);
          if (hit.ok) {
            candidateRealPath = hit.path;
            break;
          }
        }
      }
      // HERO-157: Allow pre-rendered hybrid motion segment MP4s strictly inside the
      // fast-broll segment cache directory (single-level `motion-<hex>.mp4` only).
      if (!candidateRealPath) {
        const motionCacheRoot = path.resolve(getFastBrollCacheDir(env));
        const rel = path.relative(motionCacheRoot, trimmed);
        if (rel && !rel.includes("/") && !rel.includes("\\") && MOTION_CACHE_BASENAME_RE.test(rel)) {
          const hit = resolveContainedFile(motionCacheRoot, rel);
          if (hit.ok) {
            candidateRealPath = hit.path;
          }
        }
      }
    }
  } else if (/^https?:\/\//i.test(trimmed)) {
    let parsed: URL;
    try {
      parsed = new URL(trimmed);
    } catch {
      return null;
    }
    if (!isAllowedInternalOrigin(parsed, env)) {
      return null;
    }
    candidateRealPath = resolveContainedPathname(parsed.pathname, rendersDir);
  } else if (process.platform === "win32" && path.isAbsolute(trimmed)) {
    const cwd = process.cwd();
    const allowedRoots = [
      rendersDir,
      path.join(cwd, "public", "renders"),
      path.join(cwd, "renders"),
      path.join(cwd, "stocks"),
      path.join(cwd, "public", "stocks"),
      path.join(cwd, "public", "music"),
      path.join(cwd, "public", "uploads"),
    ];
    for (const root of allowedRoots) {
      const resolvedRoot = path.resolve(root);
      const rel = path.relative(resolvedRoot, trimmed);
      if (rel && !rel.startsWith("..") && !path.isAbsolute(rel)) {
        const hit = resolveContainedFile(resolvedRoot, rel);
        if (hit.ok) {
          candidateRealPath = hit.path;
          break;
        }
      }
    }
  }

  if (!candidateRealPath) return null;

  let stat: fs.Stats;
  try {
    stat = fs.statSync(candidateRealPath);
  } catch {
    return null;
  }
  if (!stat.isFile() || stat.size <= 0) return null;

  const demuxer = resolveStoredMediaDemuxer(candidateRealPath, kinds);
  if (!demuxer) return null;

  return {
    realpath: candidateRealPath,
    demuxer,
    size: stat.size,
    mtimeMs: stat.mtimeMs,
  };
}

function isImageDemuxer(demuxer: SafeInputDemuxer): boolean {
  return (
    demuxer === "image2" ||
    demuxer === "jpeg_pipe" ||
    demuxer === "png_pipe" ||
    demuxer === "webp_pipe"
  );
}

export function computeSegmentCacheKey(params: {
  realpath: string;
  size: number;
  mtimeMs: number;
  width: number;
  height: number;
  fps: number;
  startFromFrame: number;
  clipDurFrames: number | null;
  totalWindowFrames: number;
  fit: BrollFit;
  activeKb: boolean;
  kbDir: number;
  clock?: MovementClock;
  timelineAligned: boolean;
}): string {
  const payload = JSON.stringify({
    version: "v2",
    realpath: params.realpath,
    size: params.size,
    mtimeMs: params.mtimeMs,
    width: params.width,
    height: params.height,
    fps: params.fps,
    startFromFrame: params.startFromFrame,
    // Source duration can change the seek clamp even with an identical offset.
    clipDurFrames: params.clipDurFrames,
    totalWindowFrames: params.totalWindowFrames,
    fit: params.fit,
    activeKb: params.activeKb,
    kbDir: params.kbDir,
    timelineAligned: params.timelineAligned,
    ...(params.clock ? { movement: params.clock } : {}),
  });
  return createHash("sha256").update(payload).digest("hex");
}

/**
 * Lightweight disk cache sweep: evicts files older than 24h and trims oldest `mtime` files when
 * total cache bytes exceed 1.5 GB. Never deletes `protectedPaths`.
 */
export function sweepFastBrollSegmentCache(
  cacheDir: string,
  protectedPaths: ReadonlySet<string> = new Set(),
): void {
  let entries: string[];
  try {
    entries = fs.readdirSync(cacheDir);
  } catch {
    return;
  }
  const now = Date.now();
  const survivors: Array<{ fullPath: string; size: number; mtimeMs: number }> = [];
  let totalBytes = 0;

  for (const name of entries) {
    const fullPath = path.join(cacheDir, name);
    let stat: fs.Stats;
    try {
      stat = fs.statSync(fullPath);
    } catch {
      continue;
    }
    if (!stat.isFile()) continue;

    if (name.startsWith(".tmp-")) {
      if (now - stat.mtimeMs > STALE_TMP_AGE_MS && !protectedPaths.has(fullPath)) {
        try {
          fs.rmSync(fullPath, { force: true });
        } catch {}
      }
      continue;
    }

    if (!name.endsWith(".mp4")) continue;

    if (now - stat.mtimeMs > MAX_CACHE_AGE_MS && !protectedPaths.has(fullPath)) {
      try {
        fs.rmSync(fullPath, { force: true });
      } catch {}
      continue;
    }

    survivors.push({ fullPath, size: stat.size, mtimeMs: stat.mtimeMs });
    totalBytes += stat.size;
  }

  if (totalBytes <= MAX_CACHE_BYTES) return;

  survivors.sort((a, b) => a.mtimeMs - b.mtimeMs);
  for (const item of survivors) {
    if (totalBytes <= MAX_CACHE_BYTES) break;
    if (protectedPaths.has(item.fullPath)) continue;
    try {
      fs.rmSync(item.fullPath, { force: true });
      totalBytes -= item.size;
    } catch {}
  }
}

function runTrackedExecFile(
  cmd: string,
  args: string[],
  opts: {
    signal: AbortSignal;
    liveChildren: Set<ChildProcess>;
    maxBuffer?: number;
  },
): Promise<{ stdout: Buffer; stderr: string }> {
  return new Promise((resolve, reject) => {
    if (opts.signal.aborted) {
      reject(new Error("renderFastBrollComposition() got cancelled"));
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
            reject(new Error("renderFastBrollComposition() got cancelled"));
            return;
          }
          const enriched = new Error(
            `${cmd} failed: ${error.message} ${stderrStr.slice(-600)}`.trim(),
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

function getFfprobeCandidate(): string {
  const ffmpeg = getFfmpegPath();
  const candidate = ffmpeg.replace(/ffmpeg(\.exe)?$/i, "ffprobe$1");
  try {
    if (fs.existsSync(candidate)) return candidate;
  } catch {}
  return "ffprobe";
}

async function probeHasAudioStream(
  media: ResolvedLocalFastBrollMedia,
  signal: AbortSignal,
  liveChildren: Set<ChildProcess>,
): Promise<boolean | undefined> {
  const ffprobe = getFfprobeCandidate();
  try {
    const { stdout } = await runTrackedExecFile(
      ffprobe,
      [
        "-v",
        "error",
        ...safeInputArgs(media.demuxer),
        "-select_streams",
        "a:0",
        "-show_entries",
        "stream=codec_type",
        "-of",
        "csv=p=0",
        media.realpath,
      ],
      { signal, liveChildren, maxBuffer: 4 * 1024 * 1024 },
    );
    return stdout.toString("utf8").trim().toLowerCase().includes("audio");
  } catch (err) {
    if (signal.aborted) throw err;
    try {
      await runTrackedExecFile(
        getFfmpegPath(),
        ["-hide_banner", ...safeInputArgs(media.demuxer), "-i", media.realpath],
        { signal, liveChildren, maxBuffer: 4 * 1024 * 1024 },
      );
      return undefined;
    } catch (ffErr) {
      if (signal.aborted) throw ffErr;
      const stderr = (ffErr as { stderr?: string })?.stderr ?? String(ffErr);
      // An inconclusive fallback should not suppress later cuts of this file.
      return /Stream #\d+:\d+.*Audio:/i.test(stderr) || undefined;
    }
  }
}

async function decodeAudioToStereoF32(
  media: ResolvedLocalFastBrollMedia,
  opts: {
    startOffsetSec?: number;
    maxDurationSec?: number;
    signal: AbortSignal;
    liveChildren: Set<ChildProcess>;
  },
): Promise<Float32Array> {
  const args = [
    "-hide_banner",
    "-loglevel",
    "error",
    ...(opts.startOffsetSec && opts.startOffsetSec > 0
      ? ["-ss", opts.startOffsetSec.toFixed(6)]
      : []),
    ...safeInputArgs(media.demuxer),
    "-i",
    media.realpath,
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
  header.writeUInt16LE(1, 20);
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

function detectVoiceSpeechSpansMs(stereoInterleaved: Float32Array): Array<{ startMs: number; endMs: number }> {
  const totalFrames = Math.floor(stereoInterleaved.length / CHANNELS);
  if (totalFrames <= 0) return [];
  const windowFrames = Math.max(1, Math.round(SAMPLE_RATE * 0.05)); // 50ms RMS window
  const rawSpans: Array<{ startMs: number; endMs: number }> = [];
  let activeStartMs: number | null = null;

  for (let start = 0; start < totalFrames; start += windowFrames) {
    const end = Math.min(totalFrames, start + windowFrames);
    let sumSq = 0;
    const count = (end - start) * CHANNELS;
    for (let f = start * CHANNELS; f < end * CHANNELS; f += 1) {
      const v = stereoInterleaved[f]!;
      sumSq += v * v;
    }
    const rms = count > 0 ? Math.sqrt(sumSq / count) : 0;
    const windowStartMs = (start / SAMPLE_RATE) * 1_000;
    const windowEndMs = (end / SAMPLE_RATE) * 1_000;
    if (rms >= 0.006) {
      if (activeStartMs === null) activeStartMs = windowStartMs;
    } else if (activeStartMs !== null) {
      rawSpans.push({ startMs: activeStartMs, endMs: windowEndMs });
      activeStartMs = null;
    }
  }
  if (activeStartMs !== null) {
    rawSpans.push({ startMs: activeStartMs, endMs: (totalFrames / SAMPLE_RATE) * 1_000 });
  }
  return rawSpans;
}

function buildGradeFilterSuffix(timelineAligned: boolean): string {
  if (timelineAligned) return "";
  return ",eq=contrast=1.12:brightness=-0.04:saturation=1.08,vignette=PI/6";
}

async function encodeWindowSegmentToCache(opts: {
  media: ResolvedLocalFastBrollMedia;
  destCachePath: string;
  cacheDir: string;
  width: number;
  height: number;
  fps: number;
  startFromFrame: number;
  totalWindowFrames: number;
  clipDurFrames: number | null;
  fit: BrollFit;
  activeKb: boolean;
  kbDir: number;
  clock?: MovementClock;
  timelineAligned: boolean;
  ffmpegThreads?: number | null;
  signal: AbortSignal;
  liveChildren: Set<ChildProcess>;
}): Promise<void> {
  const {
    media,
    destCachePath,
    cacheDir,
    width,
    height,
    fps,
    startFromFrame,
    totalWindowFrames,
    clipDurFrames,
    fit,
    activeKb,
    kbDir,
    timelineAligned,
    ffmpegThreads,
    signal,
    liveChildren,
  } = opts;
  const threadArgs =
    typeof ffmpegThreads === "number" && Number.isFinite(ffmpegThreads) && ffmpegThreads >= 1
      ? ["-threads", String(Math.floor(ffmpegThreads))]
      : [];

  fs.mkdirSync(cacheDir, { recursive: true });
  const tmpFile = path.join(
    cacheDir,
    `.tmp-${path.basename(destCachePath, ".mp4")}-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.mp4`,
  );

  const N = Math.max(1, totalWindowFrames);
  const gradeSuffix = buildGradeFilterSuffix(timelineAligned);
  const isImage = isImageDemuxer(media.demuxer);

  try {
    let ffArgs: string[];

    if (isImage || opts.clock) {
      const inputArgs = [...safeInputArgs(media.demuxer), "-i", media.realpath];
      let filterComplex: string;

      if (opts.clock) {
        // applyKenBurns is a monotonic push. Never seek to the split offset or
        // pan over a moving film. Interpolate the same two poses as Remotion.
        const { movement, offset, frames } = opts.clock;
        const a = movementPose(movement, 0);
        const b = movementPose(movement, 1);
        const u = `clip((on+(${offset}))/${Math.max(1, frames - 1)},0,1)`;
        const lerp = (from: number, to: number) => from === to ? String(from) : `${from}+(${to - from})*${u}`;
        const ow = width * 2;
        const oh = height * 2;
        filterComplex =
          `[0:v:0]trim=end_frame=1,scale=${ow}:${oh}:force_original_aspect_ratio=increase:flags=lanczos:out_range=tv,crop=${ow}:${oh},format=yuv444p,` +
          `zoompan=z='${lerp(a.scale, b.scale)}':x='(iw-iw/zoom)*(${lerp(a.x, b.x)})':y='(ih-ih/zoom)*(${lerp(a.y, b.y)})':d=${N}:s=${width}x${height}:fps=${fps},setsar=1,` +
          `format=yuv420p${gradeSuffix},trim=end_frame=${N},setpts=PTS-STARTPTS,scale=out_range=tv,format=yuv420p[vout]`;
      } else if (fit === "contain") {
        filterComplex =
          `[0:v:0]loop=loop=${Math.max(0, N - 1)}:size=1:start=0,fps=${fps},trim=end_frame=${N},setpts=PTS-STARTPTS,split=2[bg0][fg0];` +
          `[bg0]scale=54:96:force_original_aspect_ratio=increase:flags=bilinear,crop=54:96,format=rgb24,colorchannelmixer=rr=0.5:gg=0.5:bb=0.5,format=yuv420p,boxblur=2:1,scale=${width}:${height}:flags=bilinear,setsar=1[bg];` +
          `[fg0]scale=${width}:${height}:force_original_aspect_ratio=decrease:flags=bicubic,setsar=1[fg];` +
          `[bg][fg]overlay=(W-w)/2:(H-h)/2${gradeSuffix},scale=out_range=tv,format=yuv420p[vout]`;
      } else if (activeKb) {
        const ow = width * 2;
        const oh = height * 2;
        const denom = Math.max(1, N - 1);
        const [dx, dy] = KB_DRIFT_VECTORS[((kbDir % 4) + 4) % 4]!;
        const pExpr = `min(1,on/${denom})`;
        const zExpr =
          kbDir % 2 === 0
            ? `1.0+0.105*${pExpr}`
            : `1.105-0.08925*${pExpr}`;
        const shiftX = (-dx * 2).toFixed(2);
        const shiftY = (-dy * 2).toFixed(2);
        const xExpr = `max(0,min(iw-iw/zoom,iw/2-(iw/zoom/2)+(${shiftX})*(${pExpr}-0.5)))`;
        const yExpr = `max(0,min(ih-ih/zoom,ih/2-(ih/zoom/2)+(${shiftY})*(${pExpr}-0.5)))`;
        filterComplex =
          `[0:v:0]scale=${ow}:${oh}:force_original_aspect_ratio=increase:flags=bicubic:out_range=tv,crop=${ow}:${oh},format=yuv420p,` +
          `zoompan=z='${zExpr}':x='${xExpr}':y='${yExpr}':d=${N}:s=${width}x${height}:fps=${fps},setsar=1` +
          `${gradeSuffix},trim=end_frame=${N},setpts=PTS-STARTPTS,scale=out_range=tv,format=yuv420p[vout]`;
      } else {
        filterComplex =
          `[0:v:0]scale=${width}:${height}:force_original_aspect_ratio=increase:flags=bicubic:out_range=tv,crop=${width}:${height},setsar=1,` +
          `loop=loop=${Math.max(0, N - 1)}:size=1:start=0,fps=${fps}` +
          `${gradeSuffix},trim=end_frame=${N},setpts=PTS-STARTPTS,scale=out_range=tv,format=yuv420p[vout]`;
      }

      ffArgs = [
        "-hide_banner",
        "-loglevel",
        "error",
        "-y",
        ...inputArgs,
        "-filter_complex",
        filterComplex,
        "-map",
        "[vout]",
        "-an",
        "-frames:v",
        String(N),
        "-r",
        String(fps),
        ...threadArgs,
        ...SEGMENT_X264_ARGS,
        ...buildSeamKeyframeArgs(N),
        "-f",
        "mp4",
        tmpFile,
      ];
    } else {
      const playback = resolveBrollPlaybackPlan({
        startFrom: startFromFrame,
        totalFrames: N,
        clipDurFrames,
      });

      const inputArgs: string[] = [];
      if (playback.safeStart > 0 && playback.loopDurationInFrames === null) {
        inputArgs.push("-ss", (playback.safeStart / fps).toFixed(6));
      } else {
        inputArgs.push("-stream_loop", "-1");
      }
      inputArgs.push(...safeInputArgs(media.demuxer), "-i", media.realpath);

      let filterComplex: string;
      if (fit === "contain") {
        filterComplex =
          `[0:v:0]fps=${fps},tpad=stop_mode=clone:stop_duration=2,trim=end_frame=${N},setpts=PTS-STARTPTS,split=2[bg0][fg0];` +
          `[bg0]scale=54:96:force_original_aspect_ratio=increase:flags=bilinear,crop=54:96,format=rgb24,colorchannelmixer=rr=0.5:gg=0.5:bb=0.5,format=yuv420p,boxblur=2:1,scale=${width}:${height}:flags=bilinear,setsar=1[bg];` +
          `[fg0]scale=${width}:${height}:force_original_aspect_ratio=decrease:flags=bicubic,setsar=1[fg];` +
          `[bg][fg]overlay=(W-w)/2:(H-h)/2${gradeSuffix},scale=out_range=tv,format=yuv420p[vout]`;
      } else if (activeKb) {
        const ow = Math.round(width * 1.5);
        const oh = Math.round(height * 1.5);
        const denom = Math.max(1, N - 1);
        const [dx, dy] = KB_DRIFT_VECTORS[((kbDir % 4) + 4) % 4]!;
        const pExpr = `min(1,in/${denom})`;
        const zExpr =
          kbDir % 2 === 0
            ? `1.0+0.065*${pExpr}`
            : `1.065-0.05525*${pExpr}`;
        const shiftX = (-dx * 1.5).toFixed(2);
        const shiftY = (-dy * 1.5).toFixed(2);
        const xExpr = `max(0,min(iw-iw/zoom,iw/2-(iw/zoom/2)+(${shiftX})*(${pExpr}-0.5)))`;
        const yExpr = `max(0,min(ih-ih/zoom,ih/2-(ih/zoom/2)+(${shiftY})*(${pExpr}-0.5)))`;
        filterComplex =
          `[0:v:0]fps=${fps},tpad=stop_mode=clone:stop_duration=2,trim=end_frame=${N},setpts=PTS-STARTPTS,` +
          `scale=${ow}:${oh}:force_original_aspect_ratio=increase:flags=bicubic:out_range=tv,crop=${ow}:${oh},format=yuv420p,` +
          `zoompan=z='${zExpr}':x='${xExpr}':y='${yExpr}':d=1:s=${width}x${height}:fps=${fps},setsar=1` +
          `${gradeSuffix},trim=end_frame=${N},setpts=PTS-STARTPTS,scale=out_range=tv,format=yuv420p[vout]`;
      } else {
        filterComplex =
          `[0:v:0]fps=${fps},scale=${width}:${height}:force_original_aspect_ratio=increase:flags=bicubic:out_range=tv,crop=${width}:${height},setsar=1` +
          `${gradeSuffix},tpad=stop_mode=clone:stop_duration=2,trim=end_frame=${N},setpts=PTS-STARTPTS,scale=out_range=tv,format=yuv420p[vout]`;
      }

      ffArgs = [
        "-hide_banner",
        "-loglevel",
        "error",
        "-y",
        ...inputArgs,
        "-filter_complex",
        filterComplex,
        "-map",
        "[vout]",
        "-an",
        "-frames:v",
        String(N),
        "-r",
        String(fps),
        ...threadArgs,
        ...SEGMENT_X264_ARGS,
        ...buildSeamKeyframeArgs(N),
        "-f",
        "mp4",
        tmpFile,
      ];
    }

    await runTrackedExecFile(getFfmpegPath(), ffArgs, { signal, liveChildren });

    if (!fs.existsSync(tmpFile) || fs.statSync(tmpFile).size < 256) {
      throw new Error(`fast-broll segment encode produced empty output for ${media.realpath}`);
    }
    fs.renameSync(tmpFile, destCachePath);
  } catch (err) {
    try {
      if (fs.existsSync(tmpFile)) fs.rmSync(tmpFile, { force: true });
    } catch {}
    throw err;
  }
}

function parseHexRgb(hex: string): [number, number, number] {
  return [
    parseInt(hex.slice(1, 3), 16),
    parseInt(hex.slice(3, 5), 16),
    parseInt(hex.slice(5, 7), 16),
  ];
}

/**
 * Renders the exact CSS `linear-gradient(160deg, ...)` backdrop used by `ShortVideoComposition`
 * (`src/lib/render-background.ts`) to a PNG file via `sharp`.
 */
async function writeBackdropGradientPng(opts: {
  destPath: string;
  width: number;
  height: number;
  backgroundColors: readonly string[];
}): Promise<void> {
  const { destPath, width, height, backgroundColors } = opts;
  const stops = sanitizeBackgroundColors([...backgroundColors]).map(parseHexRgb);
  const rgb = Buffer.allocUnsafe(width * height * 3);

  const isFlat = stops.every(
    (s) => s[0] === stops[0]![0] && s[1] === stops[0]![1] && s[2] === stops[0]![2],
  );
  if (isFlat) {
    const [r, g, b] = stops[0]!;
    for (let i = 0; i < rgb.length; i += 3) {
      rgb[i] = r;
      rgb[i + 1] = g;
      rgb[i + 2] = b;
    }
  } else {
    // W3C CSS Images Level 3 `linear-gradient(160deg, ...)` in screen coords (+x right, +y down):
    // 0deg points up (0, -1), 90deg right (1, 0), 180deg down (0, 1).
    const theta = (160 * Math.PI) / 180;
    const ux = Math.sin(theta);
    const uy = -Math.cos(theta);
    const gradLen = Math.abs(width * ux) + Math.abs(height * uy);
    const invGradLen = gradLen > 0 ? 1 / gradLen : 0;
    const halfW = width / 2;
    const halfH = height / 2;
    const lastStop = stops.length - 1;

    let off = 0;
    for (let y = 0; y < height; y += 1) {
      const yProj = (y + 0.5 - halfH) * uy;
      for (let x = 0; x < width; x += 1) {
        const rawT = ((x + 0.5 - halfW) * ux + yProj) * invGradLen + 0.5;
        const t = rawT <= 0 ? 0 : rawT >= 1 ? 1 : rawT;
        const pos = t * lastStop;
        const idx = pos >= lastStop ? lastStop - 1 : pos | 0;
        const frac = pos - idx;
        const c0 = stops[idx]!;
        const c1 = stops[idx + 1]!;
        rgb[off] = Math.round(c0[0] + (c1[0] - c0[0]) * frac);
        rgb[off + 1] = Math.round(c0[1] + (c1[1] - c0[1]) * frac);
        rgb[off + 2] = Math.round(c0[2] + (c1[2] - c0[2]) * frac);
        off += 3;
      }
    }
  }

  await sharp(rgb, { raw: { width, height, channels: 3 } })
    .png({ compressionLevel: 1 })
    .toFile(destPath);
}

async function encodeBackdropSegment(opts: {
  destPath: string;
  width: number;
  height: number;
  fps: number;
  frames: number;
  backdropPngPath?: string | null;
  fadeOutFrames?: number;
  wavPath?: string | null;
  faststart?: boolean;
  signal: AbortSignal;
  liveChildren: Set<ChildProcess>;
}): Promise<void> {
  const N = Math.max(1, opts.frames);
  const fadeFrames = Math.min(N, Math.max(0, Math.round(opts.fadeOutFrames ?? 0)));
  const fadeSuffix =
    fadeFrames > 0
      ? `,fade=t=out:st=${(Math.max(0, N - fadeFrames) / opts.fps).toFixed(6)}:d=${(fadeFrames / opts.fps).toFixed(6)},format=yuv420p`
      : "";

  const args: string[] = [
    "-hide_banner",
    "-loglevel",
    "error",
    "-y",
  ];

  if (opts.backdropPngPath) {
    args.push(...safeInputArgs("png_pipe"), "-i", opts.backdropPngPath);
  } else {
    const durSec = (N / opts.fps + 0.1).toFixed(6);
    args.push(
      "-f",
      "lavfi",
      "-i",
      `color=c=black:s=${opts.width}x${opts.height}:r=${opts.fps}:d=${durSec}`,
    );
  }

  if (opts.wavPath) {
    args.push(...safeInputArgs("wav"), "-i", opts.wavPath);
  }

  if (opts.backdropPngPath) {
    // Decode PNG and convert RGB -> BT.709 limited-range YUV420p ONCE, then clone in memory.
    args.push(
      "-vf",
      `scale=out_color_matrix=bt709:out_range=tv,format=yuv420p,setsar=1,` +
        `loop=loop=${Math.max(0, N - 1)}:size=1:start=0,fps=${opts.fps},` +
        `trim=end_frame=${N},setpts=PTS-STARTPTS${fadeSuffix}`,
    );
  } else if (fadeSuffix) {
    args.push("-vf", `format=yuv420p${fadeSuffix}`);
  }

  args.push(
    "-map",
    "0:v:0",
    "-frames:v",
    String(N),
    "-r",
    String(opts.fps),
    ...SEGMENT_X264_ARGS,
    ...(!opts.wavPath ? buildSeamKeyframeArgs(N) : []),
  );

  if (opts.wavPath) {
    args.push(
      "-map",
      "1:a:0",
      "-af",
      `aresample=${SAMPLE_RATE}:async=1:first_pts=0`,
      "-c:a",
      "aac",
      "-b:a",
      "192k",
      "-ar",
      String(SAMPLE_RATE),
    );
  } else {
    args.push("-an");
  }

  if (opts.faststart) {
    args.push("-movflags", "+faststart");
  }
  args.push("-f", "mp4", opts.destPath);

  await runTrackedExecFile(getFfmpegPath(), args, {
    signal: opts.signal,
    liveChildren: opts.liveChildren,
  });
}

type StitchSegmentItem = {
  path: string;
  frames: number;
  /** Number of frames at the tail of `path` that crossfade with the next item (`0` = hard cut). */
  overlapWithNext: number;
};

function buildXfadeAndConcatFilter(
  items: readonly StitchSegmentItem[],
  fps: number,
  postFilterSuffix = "",
): { filterComplex: string; totalFrames: number } {
  if (items.length === 1) {
    return {
      filterComplex: `[0:v:0]fps=${fps},settb=1/${fps},setpts=PTS-STARTPTS${postFilterSuffix},scale=out_range=tv,format=yuv420p[vout]`,
      totalFrames: items[0]!.frames,
    };
  }

  const parts: string[] = [];
  for (let i = 0; i < items.length; i += 1) {
    parts.push(`[${i}:v:0]fps=${fps},settb=1/${fps},setpts=PTS-STARTPTS,scale=out_range=tv,format=yuv420p[s${i}]`);
  }

  let currentLabel = "[s0]";
  let accumFrames = items[0]!.frames;

  for (let i = 0; i < items.length - 1; i += 1) {
    const ov = items[i]!.overlapWithNext;
    const nextItem = items[i + 1]!;
    const isFinalStep = i === items.length - 2;
    const outLabel = isFinalStep && !postFilterSuffix ? "[vout]" : `[m${i}]`;
    // FFmpeg's `concat` filter resets its output pad timebase to AV_TIME_BASE_Q (1/1000000),
    // which fails downstream `xfade` when a `cut` window precedes a `dissolve` window unless
    // every merge step normalizes its output timebase back to `1/${fps}` with monotonic 0-based PTS.
    const stepNormalizeSuffix = `,settb=1/${fps},setpts=PTS-STARTPTS${
      isFinalStep && !postFilterSuffix ? ",scale=out_range=tv,format=yuv420p" : ""
    }`;

    if (ov > 0) {
      const safeOv = Math.min(ov, accumFrames - 1, nextItem.frames - 1);
      if (safeOv > 0) {
        const durSec = (safeOv / fps).toFixed(6);
        const offsetSec = ((accumFrames - safeOv) / fps).toFixed(6);
        parts.push(
          `${currentLabel}[s${i + 1}]xfade=transition=fade:duration=${durSec}:offset=${offsetSec}${stepNormalizeSuffix}${outLabel}`,
        );
        accumFrames = accumFrames + nextItem.frames - safeOv;
      } else {
        parts.push(
          `${currentLabel}[s${i + 1}]concat=n=2:v=1:a=0${stepNormalizeSuffix}${outLabel}`,
        );
        accumFrames += nextItem.frames;
      }
    } else {
      parts.push(
        `${currentLabel}[s${i + 1}]concat=n=2:v=1:a=0${stepNormalizeSuffix}${outLabel}`,
      );
      accumFrames += nextItem.frames;
    }
    currentLabel = outLabel;
  }

  if (postFilterSuffix) {
    parts.push(`${currentLabel}setpts=PTS-STARTPTS${postFilterSuffix},scale=out_range=tv,format=yuv420p[vout]`);
  }

  return {
    filterComplex: parts.join(";"),
    totalFrames: accumFrames,
  };
}

export async function renderFastBrollComposition(opts: {
  jobId: string;
  cfg: ShortVideoConfig;
  rendersDir: string;
  outputLocation: string;
  width?: number;
  height?: number;
  fps?: number;
  durationInFrames?: number;
  cancelSignal?: CancelSignal;
  onProgress?: (pct: number, phase?: string) => void;
  env?: NodeJS.ProcessEnv;
}): Promise<FastBrollRenderOutcome> {
  const env = opts.env ?? process.env;
  const eligibility = checkFastBrollRenderEligibility(opts.cfg, env);
  if (!eligibility.eligible) {
    return { status: "skipped", reason: eligibility.reason };
  }

  const startedAt = Date.now();
  const cfg = opts.cfg;
  const width = opts.width && opts.width > 0 ? Math.round(opts.width) : 1080;
  const height = opts.height && opts.height > 0 ? Math.round(opts.height) : 1920;
  const fps = opts.fps && opts.fps > 0 ? Math.round(opts.fps) : 30;
  const durationInFrames = Math.max(
    1,
    Math.round(cfg.durationInFrames > 0 ? cfg.durationInFrames : opts.durationInFrames || 1800),
  );

  // 1. Validate & resolve ALL media paths on disk up-front (fail-open to `renderMedia` on any miss)
  const resolvedVoice =
    typeof cfg.voiceFile === "string" && cfg.voiceFile.trim().length > 0
      ? resolveContainedFastBrollMedia(cfg.voiceFile, opts.rendersDir, ["audio", "video"], env)
      : null;
  if (typeof cfg.voiceFile === "string" && cfg.voiceFile.trim().length > 0 && !resolvedVoice) {
    return { status: "skipped", reason: "voice_file_unresolved" };
  }

  const resolvedBgm =
    typeof cfg.bgmFile === "string" && cfg.bgmFile.trim().length > 0
      ? resolveContainedFastBrollMedia(cfg.bgmFile, opts.rendersDir, ["audio", "video"], env)
      : null;
  if (typeof cfg.bgmFile === "string" && cfg.bgmFile.trim().length > 0 && !resolvedBgm) {
    return { status: "skipped", reason: "bgm_file_unresolved" };
  }

  const hasEnabledBroll = cfg.bgVideos.some(
    (v) => v && v.brollEnabled !== false && typeof v.src === "string" && v.src.trim().length > 0,
  );
  if (!hasEnabledBroll && !resolvedVoice && !resolvedBgm) {
    return { status: "skipped", reason: "no_media_sources" };
  }

  type PreparedSeg = {
    clipIndex: number;
    src: string;
    media: ResolvedLocalFastBrollMedia | null;
    startFrame: number;
    endFrame: number;
    clipOffset: number;
    clipDuration: number | null;
    brollEnabled: boolean;
    transition?: unknown;
    fit: BrollFit;
    timelineAligned: boolean;
    clock?: MovementClock;
    alreadyAnimatedStill: boolean;
    isUploadedMovingVideo: boolean;
    keepClipAudio: boolean;
    clipAudioVolume: number;
  };

  const segs: PreparedSeg[] = [];
  if (hasEnabledBroll) {
    for (let i = 0; i < cfg.bgVideos.length; i += 1) {
      const v = cfg.bgVideos[i]!;
      const brollEnabled = v.brollEnabled !== false && Boolean(v.src && v.src.trim().length > 0);
      let media: ResolvedLocalFastBrollMedia | null = null;
      if (brollEnabled) {
        media = resolveContainedFastBrollMedia(v.src, opts.rendersDir, ["video", "image"], env);
        if (!media) {
          return { status: "skipped", reason: `broll_window_${i}_unresolved` };
        }
      }
      const startFrame = Math.max(0, Math.round(v.start * fps));
      const endFrame = Math.max(startFrame + 1, Math.round(v.end * fps));
      if (i > 0 && startFrame < segs[i - 1]!.endFrame) {
        return { status: "skipped", reason: "overlapping_broll_windows" };
      }
      const alreadyAnimatedStill = isStillBroll(v);
      segs.push({
        clipIndex: i,
        src: v.src,
        media,
        startFrame,
        endFrame,
        clipOffset: v.clipOffset ?? 0,
        clipDuration: v.clipDuration && v.clipDuration > 0 ? v.clipDuration : null,
        brollEnabled,
        transition: v.transition,
        fit: effectiveBrollFit(v.fit),
        timelineAligned: v.timelineAligned === true,
        clock: movementClock(v, fps),
        alreadyAnimatedStill,
        isUploadedMovingVideo: v.provider === "upload" && !alreadyAnimatedStill,
        keepClipAudio: v.keepClipAudio === true,
        clipAudioVolume:
          typeof v.clipAudioVolume === "number" && Number.isFinite(v.clipAudioVolume)
            ? v.clipAudioVolume
            : 1,
      });
    }
  }

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "fast-broll-render-"));
  const tmpOutputMp4 = `${opts.outputLocation}.fastbroll-${process.pid}-${Date.now()}.mp4`;
  const cacheDir = getFastBrollCacheDir(env);
  const abortController = new AbortController();
  const liveChildren = new Set<ChildProcess>();
  let cancelled = false;

  opts.cancelSignal?.(() => {
    cancelled = true;
    abortController.abort();
    for (const child of liveChildren) {
      try {
        child.kill("SIGKILL");
      } catch {}
    }
  });

  let lastReportedPct = 0;
  const emitProgress = (pct: number) => {
    const clamped = Math.max(0, Math.min(95, Math.round(pct)));
    if (clamped > lastReportedPct) {
      lastReportedPct = clamped;
      opts.onProgress?.(clamped, "rendering");
    }
  };

  const heartbeatTimer = setInterval(() => {
    opts.onProgress?.(Math.max(1, lastReportedPct), "rendering");
  }, HEARTBEAT_INTERVAL_MS);

  try {
    if (cancelled) throw new Error("renderFastBrollComposition() got cancelled");
    emitProgress(2);

    fs.mkdirSync(cacheDir, { recursive: true });
    fs.mkdirSync(path.dirname(opts.outputLocation), { recursive: true });

    const hasBackdropColors = Array.isArray(cfg.backgroundColors) && cfg.backgroundColors.length > 0;
    let backdropPngPath: string | null = null;
    const ensureBackdropPng = async (): Promise<string | null> => {
      if (!hasBackdropColors) return null;
      if (backdropPngPath) return backdropPngPath;
      if (cancelled) throw new Error("renderFastBrollComposition() got cancelled");
      const pngPath = path.join(tmpDir, "backdrop-gradient.png");
      await writeBackdropGradientPng({
        destPath: pngPath,
        width,
        height,
        backgroundColors: cfg.backgroundColors!,
      });
      backdropPngPath = pngPath;
      return backdropPngPath;
    };
    const backdropSegments = new Map<number, string>();
    let encodedBackdrops = 0;
    let reusedBackdrops = 0;
    const getBackdropSegment = async (frames: number): Promise<string> => {
      const existing = backdropSegments.get(frames);
      if (existing) {
        reusedBackdrops += 1;
        return existing;
      }
      const destPath = path.join(tmpDir, `backdrop-${frames}.mp4`);
      await encodeBackdropSegment({
        destPath, width, height, fps, frames,
        backdropPngPath: await ensureBackdropPng(),
        signal: abortController.signal, liveChildren,
      });
      backdropSegments.set(frames, destPath);
      encodedBackdrops += 1;
      return destPath;
    };

    const cutAfter = brollCutAfter(segs, cfg.brollTransition);
    const { cut: endsOnCut, fadeFrames } = clipEnding(cfg);

    const cfAt = (a: number, b: number) =>
      Math.min(CROSSFADE_FRAMES, Math.floor(Math.min(a, b) / 3));

    const stitchItems: StitchSegmentItem[] = [];
    const activeCachedPaths = new Set<string>();
    let cachedWindows = 0;
    let encodedWindows = 0;
    let cursorFrame = 0;

    type ClipAudioJob = {
      media: ResolvedLocalFastBrollMedia;
      timelineStartFrame: number;
      safeStartFrame: number;
      totalWindowFrames: number;
      volume: number;
    };
    const clipAudioJobs: ClipAudioJob[] = [];

    if (hasEnabledBroll) {
      type SegmentEncodeTask = {
        v: PreparedSeg & { media: ResolvedLocalFastBrollMedia };
        startFromFrame: number;
        clipDurFrames: number | null;
        totalWindowFrames: number;
        activeKb: boolean;
        kbDir: number;
        cachedSegPath: string;
      };
      type StitchPlanItem =
        | { kind: "backdrop"; frames: number; overlapWithNext: number }
        | { kind: "segment"; cachedSegPath: string; frames: number; overlapWithNext: number };

      const stitchPlan: StitchPlanItem[] = [];
      const segmentTasks: SegmentEncodeTask[] = [];
      const backdropFramesNeeded = new Set<number>();

      // Phase 1: Deterministic timeline planning in exact segment order.
      for (let i = 0; i < segs.length; i += 1) {
        if (cancelled) throw new Error("renderFastBrollComposition() got cancelled");
        const v = segs[i]!;

        if (v.startFrame > cursorFrame) {
          const gapFrames = v.startFrame - cursorFrame;
          backdropFramesNeeded.add(gapFrames);
          stitchPlan.push({ kind: "backdrop", frames: gapFrames, overlapWithNext: 0 });
        }

        const isLast = i === segs.length - 1;
        const segDurFrames = v.endFrame - v.startFrame;
        const nextSeg = isLast ? null : segs[i + 1]!;
        const nextDur = nextSeg ? nextSeg.endFrame - nextSeg.startFrame : 0;
        const hasGapAfter = Boolean(nextSeg && nextSeg.startFrame > v.endFrame);

        const tailFrames =
          isLast ||
          cutAfter[i] ||
          !v.brollEnabled ||
          !nextSeg ||
          !nextSeg.brollEnabled ||
          hasGapAfter
            ? 0
            : cfAt(segDurFrames, nextDur);

        const totalWindowFrames = segDurFrames + tailFrames;

        if (!v.brollEnabled || !v.media) {
          backdropFramesNeeded.add(totalWindowFrames);
          stitchPlan.push({ kind: "backdrop", frames: totalWindowFrames, overlapWithNext: 0 });
          cursorFrame = v.endFrame;
          continue;
        }

        const clipDurFrames = v.clipDuration ? Math.max(1, Math.round(v.clipDuration * fps)) : null;
        const clipOffsetFrames = Math.round(v.clipOffset * fps);
        const startFromFrame = clipDurFrames
          ? ((clipOffsetFrames % clipDurFrames) + clipDurFrames) % clipDurFrames
          : Math.max(0, clipOffsetFrames);

        const isStillFile = isImageDemuxer(v.media.demuxer);
        const activeKb = Boolean(
          ((cfg.kenBurns && !v.alreadyAnimatedStill && !v.isUploadedMovingVideo) || isStillFile) &&
            !v.timelineAligned &&
            v.fit !== "contain",
        );
        // Direction only affects pixels when pan/zoom is actually enabled.
        const kbDir = activeKb ? v.clipIndex % 4 : 0;

        const hash = computeSegmentCacheKey({
          realpath: v.media.realpath,
          size: v.media.size,
          mtimeMs: v.media.mtimeMs,
          width,
          height,
          fps,
          startFromFrame,
          clipDurFrames,
          totalWindowFrames,
          fit: v.fit,
          activeKb,
          kbDir,
          clock: v.clock,
          timelineAligned: v.timelineAligned,
        });
        const cachedSegPath = path.join(cacheDir, `seg-${hash}.mp4`);
        activeCachedPaths.add(cachedSegPath);

        segmentTasks.push({
          v: v as PreparedSeg & { media: ResolvedLocalFastBrollMedia },
          startFromFrame,
          clipDurFrames,
          totalWindowFrames,
          activeKb,
          kbDir,
          cachedSegPath,
        });

        if (v.keepClipAudio && !isStillFile) {
          const playback = resolveBrollPlaybackPlan({
            startFrom: startFromFrame,
            totalFrames: totalWindowFrames,
            clipDurFrames,
          });
          if (!playback.loopDurationInFrames) {
            clipAudioJobs.push({
              media: v.media,
              timelineStartFrame: v.startFrame,
              safeStartFrame: playback.safeStart,
              totalWindowFrames,
              volume: v.clipAudioVolume,
            });
          }
        }

        stitchPlan.push({
          kind: "segment",
          cachedSegPath,
          frames: totalWindowFrames,
          overlapWithNext: tailFrames,
        });
        cursorFrame = v.endFrame;
      }

      const stitchedRawFrames = stitchPlan.reduce(
        (sum, it) => sum + it.frames - it.overlapWithNext,
        0,
      );
      if (stitchedRawFrames < durationInFrames) {
        const tailPadFrames = durationInFrames - stitchedRawFrames;
        if (stitchPlan.length > 0) {
          stitchPlan[stitchPlan.length - 1]!.overlapWithNext = 0;
        }
        backdropFramesNeeded.add(tailPadFrames);
        stitchPlan.push({ kind: "backdrop", frames: tailPadFrames, overlapWithNext: 0 });
      }

      // Phase 2: Materialize backdrops and encode uncached segments via bounded worker pool
      // with in-flight cache-key deduplication so identical segments never race.
      for (const frames of backdropFramesNeeded) {
        if (cancelled) throw new Error("renderFastBrollComposition() got cancelled");
        await getBackdropSegment(frames);
      }

      const encodeConfig = resolveFastBrollEncodeConfig(env);
      const workerCount = Math.max(1, Math.min(encodeConfig.concurrency, segmentTasks.length || 1));
      const inFlightEncodes = new Map<string, Promise<void>>();
      let nextTaskIdx = 0;
      let completedTasks = 0;
      const totalTasks = Math.max(1, segmentTasks.length);

      const processSegmentTask = async (task: SegmentEncodeTask): Promise<void> => {
        if (cancelled || abortController.signal.aborted) {
          throw new Error("renderFastBrollComposition() got cancelled");
        }

        const existingInFlight = inFlightEncodes.get(task.cachedSegPath);
        if (existingInFlight) {
          await existingInFlight;
          cachedWindows += 1;
          completedTasks += 1;
          emitProgress(5 + (completedTasks / totalTasks) * 60);
          return;
        }

        let isHit = false;
        try {
          const st = fs.statSync(task.cachedSegPath);
          if (st.isFile() && st.size >= 256) {
            isHit = true;
            const nowDate = new Date();
            try {
              fs.utimesSync(task.cachedSegPath, nowDate, nowDate);
            } catch {}
          }
        } catch {
          isHit = false;
        }

        if (isHit) {
          cachedWindows += 1;
        } else {
          const encodePromise = encodeWindowSegmentToCache({
            media: task.v.media,
            destCachePath: task.cachedSegPath,
            cacheDir,
            width,
            height,
            fps,
            startFromFrame: task.startFromFrame,
            totalWindowFrames: task.totalWindowFrames,
            clipDurFrames: task.clipDurFrames,
            fit: task.v.fit,
            activeKb: task.activeKb,
            kbDir: task.kbDir,
            clock: task.v.clock,
            timelineAligned: task.v.timelineAligned,
            ffmpegThreads: encodeConfig.threads,
            signal: abortController.signal,
            liveChildren,
          });
          inFlightEncodes.set(task.cachedSegPath, encodePromise);
          try {
            await encodePromise;
          } catch (err) {
            inFlightEncodes.delete(task.cachedSegPath);
            throw err;
          }
          encodedWindows += 1;
        }

        completedTasks += 1;
        emitProgress(5 + (completedTasks / totalTasks) * 60);
      };

      let firstError: unknown = null;
      const runWorker = async (): Promise<void> => {
        while (true) {
          if (firstError !== null || cancelled || abortController.signal.aborted) return;
          const idx = nextTaskIdx;
          if (idx >= segmentTasks.length) return;
          nextTaskIdx += 1;
          try {
            await processSegmentTask(segmentTasks[idx]!);
          } catch (err) {
            if (firstError === null) {
              firstError = err;
              abortController.abort();
              for (const child of liveChildren) {
                try {
                  child.kill("SIGKILL");
                } catch {}
              }
            }
            return;
          }
        }
      };

      await Promise.all(Array.from({ length: workerCount }, () => runWorker()));
      if (firstError !== null) throw firstError;
      if (cancelled) throw new Error("renderFastBrollComposition() got cancelled");

      // Phase 3: Assemble stitchItems in exact deterministic timeline order.
      for (const item of stitchPlan) {
        if (item.kind === "backdrop") {
          const backdropPath = await getBackdropSegment(item.frames);
          stitchItems.push({
            path: backdropPath,
            frames: item.frames,
            overlapWithNext: item.overlapWithNext,
          });
        } else {
          stitchItems.push({
            path: item.cachedSegPath,
            frames: item.frames,
            overlapWithNext: item.overlapWithNext,
          });
        }
      }

      sweepFastBrollSegmentCache(cacheDir, activeCachedPaths);
    } else {
      emitProgress(25);
    }
    const segmentsDoneAt = Date.now();

    // 2. Mix 48kHz stereo PCM audio in Node (voice + keepClipAudio + ducked BGM + subtle SFX)
    const totalSamples = Math.max(1, Math.round((durationInFrames / fps) * SAMPLE_RATE));
    const totalDurationSec = durationInFrames / fps;
    const totalDurationMs = totalDurationSec * 1_000;

    const activeSfxCues =
      effectiveSfxMode(cfg.sfxMode) === "subtle"
        ? cfg.sfxCues && cfg.sfxCues.length > 0
          ? cfg.sfxCues
          : planTransitionSfxCues({
              sfxMode: "subtle",
              hasOpeningHook: false,
              brollStartTimesSec: cfg.bgVideos
                .filter((v) => v.brollEnabled !== false && Boolean(v.src))
                .map((v) => v.start),
              punchCueTimesSec: [],
              totalDurationSec,
            })
        : cfg.sfxCues && cfg.sfxCues.length > 0
          ? cfg.sfxCues
          : [];

    let wavPath: string | null = null;
    if (resolvedVoice || resolvedBgm || clipAudioJobs.length > 0 || activeSfxCues.length > 0) {
      const mixBuf = new Float32Array(totalSamples * CHANNELS);
      let hasAudibleTrack = false;
      let voicePcmForAutoDuck: Float32Array | null = null;

      if (resolvedVoice) {
        const voiceHasAudio = await probeHasAudioStream(
          resolvedVoice,
          abortController.signal,
          liveChildren,
        );
        if (voiceHasAudio) {
          const voicePcm = await decodeAudioToStereoF32(resolvedVoice, {
            maxDurationSec: totalDurationSec + 0.5,
            signal: abortController.signal,
            liveChildren,
          });
          voicePcmForAutoDuck = voicePcm;
          const voiceVol =
            typeof cfg.voiceVolume === "number" && Number.isFinite(cfg.voiceVolume)
              ? cfg.voiceVolume
              : 1;
          const limit = Math.min(mixBuf.length, voicePcm.length);
          for (let s = 0; s < limit; s += 1) {
            mixBuf[s] += voicePcm[s]! * voiceVol;
          }
          hasAudibleTrack = true;
        }
      }

      // A source can appear in many separate cuts. Probe once per render, but
      // still decode each cut at its own offset and gain.
      const audioStreams = new Map<string, boolean>();
      for (const job of clipAudioJobs) {
        if (abortController.signal.aborted) throw new Error("renderFastBrollComposition() got cancelled");
        let hasAudio = audioStreams.get(job.media.realpath);
        if (hasAudio === undefined) {
          hasAudio = await probeHasAudioStream(job.media, abortController.signal, liveChildren);
          if (hasAudio !== undefined) audioStreams.set(job.media.realpath, hasAudio);
        }
        if (!hasAudio) continue;
        const clipPcm = await decodeAudioToStereoF32(job.media, {
          startOffsetSec: job.safeStartFrame / fps,
          maxDurationSec: job.totalWindowFrames / fps,
          signal: abortController.signal,
          liveChildren,
        });
        const targetGain = Math.max(0, Math.min(1.5, job.volume));
        const clipFramesCount = Math.min(
          Math.floor(clipPcm.length / CHANNELS),
          Math.round((job.totalWindowFrames / fps) * SAMPLE_RATE),
        );
        const destStartSample = Math.max(0, Math.round((job.timelineStartFrame / fps) * SAMPLE_RATE));
        const inRampSamples = Math.max(1, Math.round((3 / fps) * SAMPLE_RATE));
        const outRampSamples = Math.max(1, Math.round((4 / fps) * SAMPLE_RATE));

        for (let i = 0; i < clipFramesCount; i += 1) {
          const dst = destStartSample + i;
          if (dst >= totalSamples) break;
          const inRamp = Math.min(1, i / inRampSamples);
          const outRamp =
            job.totalWindowFrames > 4
              ? Math.min(1, Math.max(0, (clipFramesCount - i) / outRampSamples))
              : 1;
          const gain = targetGain * Math.min(inRamp, outRamp);
          mixBuf[dst * 2] += clipPcm[i * 2]! * gain;
          mixBuf[dst * 2 + 1] += clipPcm[i * 2 + 1]! * gain;
        }
        hasAudibleTrack = true;
      }

      if (resolvedBgm) {
        const bgmPcm = await decodeAudioToStereoF32(resolvedBgm, {
          signal: abortController.signal,
          liveChildren,
        });
        const bgmFrames = Math.floor(bgmPcm.length / CHANNELS);
        if (bgmFrames > 0) {
          const clipAudioSpans = cfg.bgVideos
            .filter((v) => v.brollEnabled !== false && v.keepClipAudio === true && v.end > v.start)
            .map((v) => ({ startMs: v.start * 1_000, endMs: v.end * 1_000 }));
          const explicitSpans =
            cfg.bgmDuckSegments && cfg.bgmDuckSegments.length > 0
              ? cfg.bgmDuckSegments
              : voicePcmForAutoDuck
                ? detectVoiceSpeechSpansMs(voicePcmForAutoDuck)
                : [];
          const resolvedDuckSegments =
            explicitSpans.length > 0 || clipAudioSpans.length > 0
              ? speechSegments({ captions: [...explicitSpans, ...clipAudioSpans] })
              : [];
          const envelopeConfig = {
            volume: cfg.bgmVolume ?? 0.12,
            ducking: resolvedDuckSegments.length > 0,
            segments: resolvedDuckSegments,
          };

          const stepSamples = 48; // 1.0 ms @ 48 kHz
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
          hasAudibleTrack = true;
        }
      }

      if (activeSfxCues.length > 0) {
        const sfxCache = new Map<TransitionSfxKind, Uint8Array>();
        for (const cue of activeSfxCues) {
          let wavBytes = sfxCache.get(cue.kind);
          if (!wavBytes) {
            wavBytes = synthesizeTransitionSfxWavBytes(cue.kind);
            sfxCache.set(cue.kind, wavBytes);
          }
          if (wavBytes.byteLength <= 44) continue;
          const view = new DataView(
            wavBytes.buffer,
            wavBytes.byteOffset + 44,
            wavBytes.byteLength - 44,
          );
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
          hasAudibleTrack = true;
        }
      }

      if (hasAudibleTrack) {
        wavPath = path.join(tmpDir, "short-audio.wav");
        writeStereo16BitWav(wavPath, mixBuf);
      }
    }

    emitProgress(75);
    if (cancelled) throw new Error("renderFastBrollComposition() got cancelled");
    const audioDoneAt = Date.now();

    // 3. Final Stitch + Audio Mux
    if (!hasEnabledBroll) {
      // HERO-148: 0-B-roll placeholder fast-path (`brollSource="external"`).
      // Encode at most one 1-second GOP tile + optional remainder/fade tail and stream-copy
      // concat so even a 2.5-minute 1080x1920 placeholder renders in <2s instead of 200-249s.
      const resolvedBackdropPng = await ensureBackdropPng();
      const fadeTailFrames =
        !endsOnCut && hasBackdropColors ? Math.min(durationInFrames, fadeFrames) : 0;
      const staticFrames = durationInFrames - fadeTailFrames;
      const tileFrames = Math.max(1, fps);

      if (staticFrames >= tileFrames * 2) {
        const tilePath = path.join(tmpDir, "backdrop-tile.mp4");
        await encodeBackdropSegment({
          destPath: tilePath,
          width,
          height,
          fps,
          frames: tileFrames,
          backdropPngPath: resolvedBackdropPng,
          signal: abortController.signal,
          liveChildren,
        });
        emitProgress(82);
        if (cancelled) throw new Error("renderFastBrollComposition() got cancelled");

        const fullTiles = Math.floor(staticFrames / tileFrames);
        const remStatic = staticFrames % tileFrames;
        const concatPaths: string[] = Array.from({ length: fullTiles }, () => tilePath);

        if (remStatic > 0 || fadeTailFrames > 0) {
          const tailPath = path.join(tmpDir, "backdrop-tail.mp4");
          await encodeBackdropSegment({
            destPath: tailPath,
            width,
            height,
            fps,
            frames: remStatic + fadeTailFrames,
            backdropPngPath: resolvedBackdropPng,
            fadeOutFrames: fadeTailFrames,
            signal: abortController.signal,
            liveChildren,
          });
          concatPaths.push(tailPath);
        }
        emitProgress(88);
        if (cancelled) throw new Error("renderFastBrollComposition() got cancelled");

        const concatListPath = path.join(tmpDir, "backdrop-segments.txt");
        fs.writeFileSync(
          concatListPath,
          `${concatPaths.map((p) => `file '${p.replace(/'/gu, "'\\''")}'`).join("\n")}\n`,
          "utf8",
        );

        const muxArgs: string[] = [
          "-hide_banner",
          "-loglevel",
          "error",
          "-y",
          "-f",
          "concat",
          "-safe",
          "0",
          "-i",
          concatListPath,
        ];
        if (wavPath) {
          muxArgs.push(...safeInputArgs("wav"), "-i", wavPath);
        }
        muxArgs.push("-map", "0:v:0", "-c:v", "copy");
        if (wavPath) {
          muxArgs.push(
            "-map",
            "1:a:0",
            "-af",
            `aresample=${SAMPLE_RATE}:async=1:first_pts=0`,
            "-c:a",
            "aac",
            "-b:a",
            "192k",
            "-ar",
            String(SAMPLE_RATE),
          );
        } else {
          muxArgs.push("-an");
        }
        muxArgs.push("-movflags", "+faststart", "-f", "mp4", tmpOutputMp4);
        await runTrackedExecFile(getFfmpegPath(), muxArgs, {
          signal: abortController.signal,
          liveChildren,
        });
      } else {
        await encodeBackdropSegment({
          destPath: tmpOutputMp4,
          width,
          height,
          fps,
          frames: durationInFrames,
          backdropPngPath: resolvedBackdropPng,
          fadeOutFrames: fadeTailFrames,
          wavPath,
          faststart: true,
          signal: abortController.signal,
          liveChildren,
        });
      }
    } else {
    const allHardCuts = stitchItems.every((it) => it.overlapWithNext === 0);
    const exactConcatFrames = stitchItems.reduce((sum, it) => sum + it.frames, 0) === durationInFrames;
    const lastSeg = stitchItems[stitchItems.length - 1];
    const canUseStreamCopyConcat =
      allHardCuts &&
      exactConcatFrames &&
      Boolean(lastSeg && (endsOnCut || lastSeg.frames >= fadeFrames));

    if (canUseStreamCopyConcat && lastSeg) {
      const concatPaths = stitchItems.map((it) => it.path);
      if (!endsOnCut) {
        const fadedTailPath = path.join(tmpDir, "faded-tail.mp4");
        const fadeStartSec = (Math.max(0, lastSeg.frames - fadeFrames) / fps).toFixed(6);
        const fadeDurSec = (fadeFrames / fps).toFixed(6);
        await runTrackedExecFile(
          getFfmpegPath(),
          [
            "-hide_banner",
            "-loglevel",
            "error",
            "-y",
            ...safeInputArgs("mov"),
            "-i",
            lastSeg.path,
            "-vf",
            `fade=t=out:st=${fadeStartSec}:d=${fadeDurSec},format=yuv420p`,
            "-frames:v",
            String(lastSeg.frames),
            "-r",
            String(fps),
            "-an",
            ...SEGMENT_X264_ARGS,
            "-f",
            "mp4",
            fadedTailPath,
          ],
          { signal: abortController.signal, liveChildren },
        );
        concatPaths[concatPaths.length - 1] = fadedTailPath;
      }

      const concatListPath = path.join(tmpDir, "segments.txt");
      fs.writeFileSync(
        concatListPath,
        `${concatPaths.map((p) => `file '${p.replace(/'/gu, "'\\''")}'`).join("\n")}\n`,
        "utf8",
      );

      const muxArgs: string[] = [
        "-hide_banner",
        "-loglevel",
        "error",
        "-y",
        "-f",
        "concat",
        "-safe",
        "0",
        "-i",
        concatListPath,
      ];
      if (wavPath) {
        muxArgs.push(...safeInputArgs("wav"), "-i", wavPath);
      }
      muxArgs.push("-map", "0:v:0", "-c:v", "copy");
      if (wavPath) {
        muxArgs.push(
          "-map",
          "1:a:0",
          "-af",
          `aresample=${SAMPLE_RATE}:async=1:first_pts=0`,
          "-c:a",
          "aac",
          "-b:a",
          "192k",
          "-ar",
          String(SAMPLE_RATE),
        );
      } else {
        muxArgs.push("-an");
      }
      muxArgs.push("-movflags", "+faststart", "-f", "mp4", tmpOutputMp4);
      await runTrackedExecFile(getFfmpegPath(), muxArgs, {
        signal: abortController.signal,
        liveChildren,
      });
    } else if (
      canUseSeamOnlyCrossfadeStitch({
        stitchItems,
        durationInFrames,
        fps,
        endsOnCut,
        fadeFrames,
        env,
      })
    ) {
      // HERO-209: Keyframe-aligned seam-only crossfade stitch.
      // Stage 1 forced IDR keyframes at `n = CROSSFADE_FRAMES` and `n = N - CROSSFADE_FRAMES`.
      // Stream-copy untouched interior frames (`-c:v copy -f h264`, bit-exact, zero second-gen
      // loss), xfade-encode only the 8-frame seams (+ optional tail fade on the final
      // window), byte-concat Annex-B streams, and remux once at exact CFR 30000 timescale.
      const ticksPerFrame = VIDEO_TRACK_TIMESCALE / fps;
      const stitchEncodeConfig = resolveFastBrollEncodeConfig(env);

      type SeamPieceJob =
        | { slot: number; kind: "mid"; segIdx: number; startF: number; countF: number }
        | { slot: number; kind: "seam"; segIdx: number; tailStartF: number; ov: number }
        | { slot: number; kind: "tailFade"; segIdx: number; startF: number; countF: number };

      const seamJobs: SeamPieceJob[] = [];
      let slot = 0;
      for (let i = 0; i < stitchItems.length; i += 1) {
        const item = stitchItems[i]!;
        const isLast = i === stitchItems.length - 1;
        const prevOv = i > 0 ? stitchItems[i - 1]!.overlapWithNext : 0;
        const nextOv = item.overlapWithNext;
        const interiorCount = item.frames - prevOv - nextOv;

        if (isLast && !endsOnCut) {
          seamJobs.push({
            slot: slot++,
            kind: "tailFade",
            segIdx: i,
            startF: prevOv,
            countF: interiorCount,
          });
        } else {
          seamJobs.push({
            slot: slot++,
            kind: "mid",
            segIdx: i,
            startF: prevOv,
            countF: interiorCount,
          });
          if (nextOv > 0) {
            seamJobs.push({
              slot: slot++,
              kind: "seam",
              segIdx: i,
              tailStartF: item.frames - nextOv,
              ov: nextOv,
            });
          }
        }
      }

      const piecePaths: string[] = new Array(seamJobs.length);
      const seamWorkerCount = Math.max(
        1,
        Math.min(stitchEncodeConfig.concurrency, seamJobs.length || 1),
      );
      const seamThreadsArgs =
        seamWorkerCount > 1 && stitchEncodeConfig.threads !== null
          ? ["-threads", String(stitchEncodeConfig.threads)]
          : [];
      let nextSeamJobIdx = 0;
      let completedSeamJobs = 0;
      const totalSeamJobs = Math.max(1, seamJobs.length);
      let firstSeamError: unknown = null;

      const runSeamWorker = async (): Promise<void> => {
        while (true) {
          if (firstSeamError !== null || cancelled || abortController.signal.aborted) return;
          const jobIdx = nextSeamJobIdx;
          if (jobIdx >= seamJobs.length) return;
          nextSeamJobIdx += 1;
          const job = seamJobs[jobIdx]!;
          try {
            const destPath = path.join(tmpDir, `seam-piece-${job.slot}.h264`);
            piecePaths[job.slot] = destPath;
            const seg = stitchItems[job.segIdx]!;

            if (job.kind === "mid") {
              const args: string[] = ["-hide_banner", "-loglevel", "error", "-y"];
              if (job.startF > 0) {
                args.push("-ss", ((job.startF + 0.01) / fps).toFixed(6));
              }
              args.push(
                ...safeInputArgs("mov"),
                "-i",
                seg.path,
                "-frames:v",
                String(job.countF),
                "-c:v",
                "copy",
                "-an",
                "-f",
                "h264",
                destPath,
              );
              await runTrackedExecFile(getFfmpegPath(), args, {
                signal: abortController.signal,
                liveChildren,
              });
            } else if (job.kind === "seam") {
              const nextSeg = stitchItems[job.segIdx + 1]!;
              const seekSec = Math.max(0, (job.tailStartF - 0.5) / fps).toFixed(6);
              const tailStartPts = job.tailStartF * ticksPerFrame;
              const durSec = (job.ov / fps).toFixed(6);
              const fc =
                `[0:v:0]trim=start_pts=${tailStartPts},settb=1/${fps},setpts=PTS-STARTPTS[a];` +
                `[1:v:0]trim=end_frame=${job.ov},settb=1/${fps},setpts=PTS-STARTPTS[b];` +
                `[a][b]xfade=transition=fade:duration=${durSec}:offset=0,settb=1/${fps},setpts=PTS-STARTPTS[vout]`;
              await runTrackedExecFile(
                getFfmpegPath(),
                [
                  "-hide_banner",
                  "-loglevel",
                  "error",
                  "-y",
                  "-copyts",
                  "-ss",
                  seekSec,
                  ...safeInputArgs("mov"),
                  "-i",
                  seg.path,
                  ...safeInputArgs("mov"),
                  "-i",
                  nextSeg.path,
                  "-filter_complex",
                  fc,
                  "-map",
                  "[vout]",
                  "-frames:v",
                  String(job.ov),
                  "-r",
                  String(fps),
                  "-an",
                  ...SEAM_H264_X264_ARGS,
                  ...seamThreadsArgs,
                  "-f",
                  "h264",
                  destPath,
                ],
                { signal: abortController.signal, liveChildren },
              );
            } else {
              // Final segment with end fade-out (only this single window is re-encoded).
              const fadeStartSec = (Math.max(0, job.countF - fadeFrames) / fps).toFixed(6);
              const fadeDurSec = (fadeFrames / fps).toFixed(6);
              const args: string[] = ["-hide_banner", "-loglevel", "error", "-y"];
              let vf: string;
              if (job.startF > 0) {
                const seekSec = Math.max(0, (job.startF - 0.5) / fps).toFixed(6);
                const startPts = job.startF * ticksPerFrame;
                args.push("-copyts", "-ss", seekSec);
                vf =
                  `trim=start_pts=${startPts},setpts=PTS-STARTPTS,` +
                  `fade=t=out:st=${fadeStartSec}:d=${fadeDurSec},format=yuv420p`;
              } else {
                vf = `trim=end_frame=${job.countF},setpts=PTS-STARTPTS,fade=t=out:st=${fadeStartSec}:d=${fadeDurSec},format=yuv420p`;
              }
              args.push(
                ...safeInputArgs("mov"),
                "-i",
                seg.path,
                "-vf",
                vf,
                "-frames:v",
                String(job.countF),
                "-r",
                String(fps),
                "-an",
                ...SEAM_H264_X264_ARGS,
                ...seamThreadsArgs,
                "-f",
                "h264",
                destPath,
              );
              await runTrackedExecFile(getFfmpegPath(), args, {
                signal: abortController.signal,
                liveChildren,
              });
            }

            completedSeamJobs += 1;
            emitProgress(75 + (completedSeamJobs / totalSeamJobs) * 15);
          } catch (err) {
            if (firstSeamError === null) {
              firstSeamError = err;
              abortController.abort();
              for (const child of liveChildren) {
                try {
                  child.kill("SIGKILL");
                } catch {}
              }
            }
            return;
          }
        }
      };

      await Promise.all(Array.from({ length: seamWorkerCount }, () => runSeamWorker()));
      if (firstSeamError !== null) throw firstSeamError;
      if (cancelled) throw new Error("renderFastBrollComposition() got cancelled");

      const allH264Path = path.join(tmpDir, "seam-all.h264");
      const outFd = fs.openSync(allH264Path, "w");
      try {
        for (const piecePath of piecePaths) {
          const buf = fs.readFileSync(piecePath);
          fs.writeSync(outFd, buf);
          try {
            fs.rmSync(piecePath, { force: true });
          } catch {}
        }
      } finally {
        fs.closeSync(outFd);
      }
      emitProgress(91);

      const seamMuxArgs: string[] = [
        "-hide_banner",
        "-loglevel",
        "error",
        "-y",
        "-protocol_whitelist",
        "file",
        "-r",
        String(fps),
        "-f",
        "h264",
        "-i",
        allH264Path,
      ];
      if (wavPath) {
        seamMuxArgs.push(...safeInputArgs("wav"), "-i", wavPath);
      }
      seamMuxArgs.push(
        "-map",
        "0:v:0",
        "-c:v",
        "copy",
        "-r",
        String(fps),
        "-video_track_timescale",
        String(VIDEO_TRACK_TIMESCALE),
      );
      if (wavPath) {
        seamMuxArgs.push(
          "-map",
          "1:a:0",
          "-af",
          `aresample=${SAMPLE_RATE}:async=1:first_pts=0`,
          "-c:a",
          "aac",
          "-b:a",
          "192k",
          "-ar",
          String(SAMPLE_RATE),
        );
      } else {
        seamMuxArgs.push("-an");
      }
      seamMuxArgs.push("-movflags", "+faststart", "-f", "mp4", tmpOutputMp4);
      await runTrackedExecFile(getFfmpegPath(), seamMuxArgs, {
        signal: abortController.signal,
        liveChildren,
      });
    } else {
      // Associative batch reduction (`<= 16` segments per FFmpeg xfade invocation)
      let currentItems = [...stitchItems];
      let batchRound = 0;

      // HERO-145: precompute Stage 3 FFmpeg invocations (intermediate xfade batches + 1 final pass)
      // so progress advances monotonically across 75% -> 92% on long multi-batch clips (e.g. 60 windows).
      let plannedStage3Passes = 1;
      let simulatedCount = currentItems.length;
      while (simulatedCount > MAX_XFADE_BATCH) {
        let nextCount = 0;
        for (let offset = 0; offset < simulatedCount; offset += MAX_XFADE_BATCH) {
          const chunkLen = Math.min(MAX_XFADE_BATCH, simulatedCount - offset);
          if (chunkLen > 1) plannedStage3Passes += 1;
          nextCount += 1;
        }
        simulatedCount = nextCount;
      }
      let completedStage3Passes = 0;

      const stitchEncodeConfig = resolveFastBrollEncodeConfig(env);
      while (currentItems.length > MAX_XFADE_BATCH) {
        const chunks: StitchSegmentItem[][] = [];
        for (let offset = 0; offset < currentItems.length; offset += MAX_XFADE_BATCH) {
          chunks.push(currentItems.slice(offset, offset + MAX_XFADE_BATCH));
        }
        const nextItems: Array<StitchSegmentItem | undefined> = new Array(chunks.length);
        const batchJobs: Array<{ chunkIdx: number; offset: number; chunk: StitchSegmentItem[] }> = [];
        for (let chunkIdx = 0; chunkIdx < chunks.length; chunkIdx += 1) {
          const chunk = chunks[chunkIdx]!;
          if (chunk.length === 1) {
            nextItems[chunkIdx] = chunk[0]!;
          } else {
            batchJobs.push({ chunkIdx, offset: chunkIdx * MAX_XFADE_BATCH, chunk });
          }
        }

        const batchWorkerCount = Math.max(
          1,
          Math.min(stitchEncodeConfig.concurrency, batchJobs.length || 1),
        );
        const batchThreadsArgs =
          batchWorkerCount > 1 && stitchEncodeConfig.threads !== null
            ? ["-threads", String(stitchEncodeConfig.threads)]
            : [];
        let nextBatchJobIdx = 0;
        let firstBatchError: unknown = null;

        const runBatchWorker = async (): Promise<void> => {
          while (true) {
            if (firstBatchError !== null || cancelled || abortController.signal.aborted) return;
            const jobIdx = nextBatchJobIdx;
            if (jobIdx >= batchJobs.length) return;
            nextBatchJobIdx += 1;
            const { chunkIdx, offset, chunk } = batchJobs[jobIdx]!;
            try {
              const batchOutPath = path.join(tmpDir, `xfade-batch-${batchRound}-${offset}.mp4`);
              const { filterComplex, totalFrames } = buildXfadeAndConcatFilter(chunk, fps);
              const inputArgs: string[] = [];
              for (const item of chunk) {
                inputArgs.push(...safeInputArgs("mov"), "-i", item.path);
              }
              await runTrackedExecFile(
                getFfmpegPath(),
                [
                  "-hide_banner",
                  "-loglevel",
                  "error",
                  "-y",
                  ...inputArgs,
                  "-filter_complex",
                  filterComplex,
                  "-map",
                  "[vout]",
                  "-frames:v",
                  String(totalFrames),
                  "-r",
                  String(fps),
                  "-an",
                  ...INTERMEDIATE_XFADE_X264_ARGS,
                  ...batchThreadsArgs,
                  "-f",
                  "mp4",
                  batchOutPath,
                ],
                { signal: abortController.signal, liveChildren },
              );
              nextItems[chunkIdx] = {
                path: batchOutPath,
                frames: totalFrames,
                overlapWithNext: chunk[chunk.length - 1]!.overlapWithNext,
              };
              completedStage3Passes += 1;
              emitProgress(75 + (completedStage3Passes / plannedStage3Passes) * 17);
            } catch (err) {
              if (firstBatchError === null) {
                firstBatchError = err;
                abortController.abort();
                for (const child of liveChildren) {
                  try {
                    child.kill("SIGKILL");
                  } catch {}
                }
              }
              return;
            }
          }
        };

        await Promise.all(Array.from({ length: batchWorkerCount }, () => runBatchWorker()));
        if (firstBatchError !== null) throw firstBatchError;
        if (cancelled) throw new Error("renderFastBrollComposition() got cancelled");
        currentItems = nextItems.filter((it): it is StitchSegmentItem => it !== undefined);
        batchRound += 1;
      }

      const endFadeFilter = !endsOnCut
        ? `,fade=t=out:st=${(Math.max(0, durationInFrames - fadeFrames) / fps).toFixed(6)}:d=${(fadeFrames / fps).toFixed(6)}`
        : "";
      const postSuffix = `,trim=end_frame=${durationInFrames},setpts=PTS-STARTPTS${endFadeFilter}`;
      const { filterComplex } = buildXfadeAndConcatFilter(currentItems, fps, postSuffix);

      const finalInputArgs: string[] = [];
      for (const item of currentItems) {
        finalInputArgs.push(...safeInputArgs("mov"), "-i", item.path);
      }
      let audioInputIdx = -1;
      if (wavPath) {
        audioInputIdx = currentItems.length;
        finalInputArgs.push(...safeInputArgs("wav"), "-i", wavPath);
      }

      const finalArgs: string[] = [
        "-hide_banner",
        "-loglevel",
        "error",
        "-y",
        ...finalInputArgs,
        "-filter_complex",
        filterComplex,
        "-map",
        "[vout]",
        "-frames:v",
        String(durationInFrames),
        "-r",
        String(fps),
        ...SEGMENT_X264_ARGS,
      ];
      if (audioInputIdx >= 0) {
        finalArgs.push(
          "-map",
          `${audioInputIdx}:a:0`,
          "-af",
          `aresample=${SAMPLE_RATE}:async=1:first_pts=0`,
          "-c:a",
          "aac",
          "-b:a",
          "192k",
          "-ar",
          String(SAMPLE_RATE),
        );
      } else {
        finalArgs.push("-an");
      }
      finalArgs.push("-movflags", "+faststart", "-f", "mp4", tmpOutputMp4);

      await runTrackedExecFile(getFfmpegPath(), finalArgs, {
        signal: abortController.signal,
        liveChildren,
      });
    }
    }

    if (!fs.existsSync(tmpOutputMp4) || fs.statSync(tmpOutputMp4).size < 1024) {
      throw new Error("fast-broll produced empty MP4 output");
    }
    fs.renameSync(tmpOutputMp4, opts.outputLocation);
    emitProgress(95);

    const durationMs = Date.now() - startedAt;
    const stageTimingsMs = {
      segments: segmentsDoneAt - startedAt,
      audio: audioDoneAt - segmentsDoneAt,
      stitch: durationMs - (audioDoneAt - startedAt),
    };
    console.log(
      `[fast-broll] job=${opts.jobId} completed in ${(durationMs / 1_000).toFixed(2)}s ` +
        `(cached=${cachedWindows}, encoded=${encodedWindows}, backdrops=${encodedBackdrops}/${encodedBackdrops + reusedBackdrops}, frames=${durationInFrames}, ` +
        `segmentsMs=${stageTimingsMs.segments}, audioMs=${stageTimingsMs.audio}, stitchMs=${stageTimingsMs.stitch})`,
    );

    return {
      status: "rendered",
      cachedWindows,
      encodedWindows,
      encodedBackdrops,
      reusedBackdrops,
      durationMs,
      stageTimingsMs,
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
    clearInterval(heartbeatTimer);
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
