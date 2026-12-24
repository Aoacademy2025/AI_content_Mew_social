// ffmpeg normalize/Ken-Burns + stock-search (Pexels/Pixabay) machinery —
// extracted verbatim from `src/app/api/videos/fetch-stock/route.ts` (Task 5,
// 2026-07-07). Route files can't export non-handler symbols, so this shared
// plumbing lives here for reuse by fetch-stock and Phase 2's new routes.
import { getFfmpegPath } from "@/lib/ffmpeg-path";
import { fetchWithBudget } from "@/lib/fetch-budget";
import { buildFocalCropFilter, pickPixabayVariant } from "@/lib/broll-source-quality";
import { kieCreateTask, kiePollResult, buildKieImageInput, type KieImageModel } from "@/lib/kie-client";
import { safeInputArgs, sniffSafeInputDemuxer, type SafeInputDemuxer } from "@/lib/media-probe-args";
import type { StillShots } from "@/lib/hero-ai-broll";
import { execFile } from "child_process";
import { promisify } from "util";
import os from "os";
import path from "path";
import fs from "fs";

const execFileAsync = promisify(execFile);

function readIntEnv(name: string, fallback: number, min: number, max: number): number {
  const raw = Number(process.env[name]);
  if (!Number.isFinite(raw)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(raw)));
}

// x264 speed preset for the Remotion-safe re-encode. `ultrafast` cuts encode CPU
// ~2-3× vs `veryfast`. Output stays CFR/no-B-frame/yuv420p (still Remotion-seekable);
// only the file is a bit larger. Env-tunable so it can be dialed back without a
// redeploy. Only known-good presets are accepted (no shell injection).
const X264_PRESETS = new Set([
  "ultrafast", "superfast", "veryfast", "faster", "fast", "medium", "slow", "slower", "veryslow",
]);
function readPresetEnv(name: string, fallback: string): string {
  const raw = (process.env[name] ?? "").trim().toLowerCase();
  return X264_PRESETS.has(raw) ? raw : fallback;
}

const MIN_MULTI_CORE_CPUS = 4;
const MIN_MULTI_CORE_FREE_MEM_GB = 2.0;

/**
 * Host-adaptive bounded normalize concurrency (HERO-149):
 * - Honors explicit `STOCK_NORMALIZE_CONCURRENCY` (clamped 1..4) for instant ops override/rollback.
 * - Falls back to 1 on low-RAM (< 2 GiB free), small-CPU (< 4 cores), or `RENDER_LOW_RESOURCE=1`.
 * - On multi-core hosts (e.g. 8 vCPUs / 31 GiB RAM KVM8), scales to
 *   `Math.min(3, Math.max(2, Math.floor(cpuCount / 3)))` while each ffmpeg stays pinned to `-threads 2`.
 */
export function resolveNormalizeConcurrency(opts?: {
  env?: NodeJS.ProcessEnv;
  cpuCount?: number;
  freeMemGb?: number;
}): number {
  const env = opts?.env ?? process.env;
  const explicit = Number(env.STOCK_NORMALIZE_CONCURRENCY);
  if (Number.isFinite(explicit) && explicit >= 1) {
    return Math.max(1, Math.min(4, Math.floor(explicit)));
  }
  const cpuCount = opts?.cpuCount ?? os.cpus().length;
  const freeMemGb = opts?.freeMemGb ?? os.freemem() / (1024 * 1024 * 1024);
  if (
    env.RENDER_LOW_RESOURCE === "1" ||
    !Number.isFinite(freeMemGb) ||
    freeMemGb < MIN_MULTI_CORE_FREE_MEM_GB ||
    !Number.isFinite(cpuCount) ||
    cpuCount < MIN_MULTI_CORE_CPUS
  ) {
    return 1;
  }
  return Math.min(3, Math.max(2, Math.floor(cpuCount / 3)));
}

/**
 * Host-adaptive bounded stock CDN download concurrency (HERO-149):
 * - Honors explicit `STOCK_DOWNLOAD_CONCURRENCY` (clamped 1..6).
 * - Stays at 2 on low-resource hosts; scales to 4 on multi-core hosts while
 *   keeping AI provider/image-job loops separately capped at <= 2.
 */
export function resolveDownloadConcurrency(opts?: {
  env?: NodeJS.ProcessEnv;
  cpuCount?: number;
  freeMemGb?: number;
}): number {
  const env = opts?.env ?? process.env;
  const explicit = Number(env.STOCK_DOWNLOAD_CONCURRENCY);
  if (Number.isFinite(explicit) && explicit >= 1) {
    return Math.max(1, Math.min(6, Math.floor(explicit)));
  }
  const cpuCount = opts?.cpuCount ?? os.cpus().length;
  const freeMemGb = opts?.freeMemGb ?? os.freemem() / (1024 * 1024 * 1024);
  if (
    env.RENDER_LOW_RESOURCE === "1" ||
    !Number.isFinite(freeMemGb) ||
    freeMemGb < MIN_MULTI_CORE_FREE_MEM_GB ||
    !Number.isFinite(cpuCount) ||
    cpuCount < MIN_MULTI_CORE_CPUS
  ) {
    return 2;
  }
  return 4;
}

export const NORMALIZE_CONCURRENCY = resolveNormalizeConcurrency();
export const DOWNLOAD_CONCURRENCY = resolveDownloadConcurrency();
// HERO-215: B-roll segments are cut to 2.5-8s shots; unconditionally capping stock
// normalization at 12s prevents 30-60s cached or missing-duration clips from stalling
// fetch-stock p95 latency while remaining a zero-cost no-op on clips <= 12s.
export const STOCK_NORMALIZE_MAX_DURATION_SEC = 12;
// 300s default: long 4K source clips legitimately take minutes to re-encode;
// a SIGKILL'd encode must not be the common case (override via env, max 600s).
export const NORMALIZE_TIMEOUT_MS = readIntEnv("STOCK_NORMALIZE_TIMEOUT_MS", 300_000, 30_000, 600_000);
export const NORMALIZE_PRESET = readPresetEnv("STOCK_NORMALIZE_PRESET", "ultrafast");

/** Whether `fetch-stock` may skip full Remotion re-encoding for already-compatible H.264 stock clips. */
export function isCompatibleStockNormalizeSkipEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.FAST_BROLL_RENDER !== "0" && env.STOCK_NORMALIZE_SKIP_COMPATIBLE !== "0";
}

let activeNormalizations = 0;
const normalizeWaiters: (() => void)[] = [];
let runtimeNormalizeConcurrencyOverride: number | null = null;

function effectiveNormalizeConcurrency(): number {
  return runtimeNormalizeConcurrencyOverride ?? NORMALIZE_CONCURRENCY;
}

/** Test hook to benchmark serial (`1`) vs bounded parallel (`2..4`) normalization deterministically. */
export function __setNormalizeConcurrencyForTests(limit: number | null): void {
  runtimeNormalizeConcurrencyOverride =
    limit === null ? null : Math.max(1, Math.min(4, Math.floor(limit)));
}

async function withNormalizeSlot<T>(fn: () => Promise<T>): Promise<T> {
  const limit = effectiveNormalizeConcurrency();
  if (activeNormalizations >= limit) {
    await new Promise<void>((resolve) => normalizeWaiters.push(resolve));
  } else {
    activeNormalizations++;
  }
  try {
    return await fn();
  } finally {
    const currentLimit = effectiveNormalizeConcurrency();
    if (activeNormalizations <= currentLimit && normalizeWaiters.length > 0) {
      const next = normalizeWaiters.shift();
      next?.();
    } else {
      activeNormalizations = Math.max(0, activeNormalizations - 1);
      while (activeNormalizations < currentLimit && normalizeWaiters.length > 0) {
        activeNormalizations++;
        normalizeWaiters.shift()?.();
      }
    }
  }
}

// Remotion's compositor seeks frame-accurately and fails with
// "No frame found at position X" on clips that use B-frames or whose fps
// doesn't match the composition (Pexels/Pixabay ship 25fps + B-frames).
// Re-encode clips that need Remotion-strict CFR/no-B-frame seeking to a clean
// 30fps CFR, no-B-frame stream with 1s keyframes. When `allowCompatibleSkip` is
// opted in by `fetch-stock` (ahead of `fast-broll-compositor` + HTML `<video>`),
// clips that are already standard H.264 yuv420p MP4 <= 1920px with zero rotation
// and clean CFR skip upfront re-encoding (tracked via `.fast-compat`) and only
// lazily normalize if a job later hits the Remotion fallback renderer.
const TARGET_FPS = 30;
const MAX_COMPATIBLE_DIMENSION_PX = 1920;
const MAX_COMPATIBLE_BITRATE_BPS = 25_000_000;
const MIN_COMPATIBLE_DURATION_SEC = 0.25;
const MAX_COMPATIBLE_DURATION_SEC = 600;
const MIN_COMPATIBLE_FPS = 15;
const MAX_COMPATIBLE_FPS = 60.5;
const MAX_VFR_RELATIVE_DRIFT = 0.05;

// We can't rely on ffprobe being present on every host (the Windows @ffmpeg-installer
// package ships none) to detect whether a cached clip is already normalized, so drop
// a tiny marker file next to each clip after a successful re-encode (or compatibility
// verification). Cheap and unambiguous.
export function normalizedMarkerPath(filePath: string): string {
  return `${filePath}.normalized`;
}

/** Marker written when a stock clip was verified compatible with Editor V2 `<video>` and `fast-broll-compositor` without upfront libx264 re-encode. */
export function compatibleMarkerPath(filePath: string): string {
  return `${filePath}.fast-compat`;
}

export type NormalizeResult = {
  status: "skipped" | "normalized" | "failed";
  durationMs: number;
  skipReason?: "marker" | "compatible_fast_broll" | "compatible_remotion";
};

export type StockVideoCompatibilityInput = {
  demuxer: SafeInputDemuxer | null;
  fileSizeBytes: number;
  formatName?: string | null;
  formatDurationSec?: number | null;
  formatBitRate?: number | null;
  videoStream: {
    codecName?: string | null;
    pixFmt?: string | null;
    width?: number | null;
    height?: number | null;
    colorRange?: string | null;
    colorSpace?: string | null;
    colorTransfer?: string | null;
    colorPrimaries?: string | null;
    avgFrameRate?: string | null;
    rFrameRate?: string | null;
    hasBFrames?: number | null;
    durationSec?: number | null;
    bitRate?: number | null;
    rotationDeg?: number | null;
  } | null;
  hasAudioStream: boolean;
};

export type StockVideoCompatibilityResult =
  | { compatible: true; level: "remotion" | "fast_broll" }
  | { compatible: false; reason: string };

function parseFrameRateFraction(raw: string | null | undefined): number | null {
  if (!raw || raw === "0/0") return null;
  const parts = raw.split("/");
  if (parts.length === 1) {
    const val = Number(parts[0]);
    return Number.isFinite(val) && val > 0 ? val : null;
  }
  if (parts.length === 2) {
    const num = Number(parts[0]);
    const den = Number(parts[1]);
    if (Number.isFinite(num) && Number.isFinite(den) && num > 0 && den > 0) {
      return num / den;
    }
  }
  return null;
}

/**
 * Pure compatibility gate for skipping unnecessary stock re-encodes (HERO-149).
 * Returns `{ compatible: true, level: "remotion" }` when the clip already matches
 * strict Remotion CFR/no-B-frame/tv/bt709 requirements, `{ compatible: true, level: "fast_broll" }`
 * when it is safe for Editor V2 `<video>` and `fast-broll-compositor` without double-encoding,
 * or `{ compatible: false, reason }` when full `normalizeForRemotion` MUST run.
 */
export function assessStockVideoCompatibility(
  meta: StockVideoCompatibilityInput,
): StockVideoCompatibilityResult {
  if (meta.demuxer !== "mov") return { compatible: false, reason: "non_mp4_demuxer" };
  if (!Number.isFinite(meta.fileSizeBytes) || meta.fileSizeBytes <= 1_500) {
    return { compatible: false, reason: "invalid_file_size" };
  }
  const formatName = (meta.formatName ?? "").toLowerCase();
  if (!formatName.includes("mp4")) {
    return { compatible: false, reason: "non_mp4_container" };
  }
  const v = meta.videoStream;
  if (!v) return { compatible: false, reason: "no_video_stream" };
  if ((v.codecName ?? "").toLowerCase() !== "h264") {
    return { compatible: false, reason: "non_h264_codec" };
  }
  if ((v.pixFmt ?? "").toLowerCase() !== "yuv420p") {
    return { compatible: false, reason: "unsupported_pix_fmt" };
  }
  const colorRange = (v.colorRange ?? "").toLowerCase();
  if (colorRange === "pc" || colorRange === "jpeg") {
    return { compatible: false, reason: "full_range_color" };
  }
  const colorTransfer = (v.colorTransfer ?? "").toLowerCase();
  const colorPrimaries = (v.colorPrimaries ?? "").toLowerCase();
  if (
    colorTransfer === "smpte2084" ||
    colorTransfer === "arib-std-b67" ||
    colorPrimaries === "bt2020"
  ) {
    return { compatible: false, reason: "hdr_color" };
  }
  const width = Number(v.width);
  const height = Number(v.height);
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
    return { compatible: false, reason: "invalid_dimensions" };
  }
  if (width % 2 !== 0 || height % 2 !== 0) {
    return { compatible: false, reason: "odd_dimensions" };
  }
  if (Math.max(width, height) > MAX_COMPATIBLE_DIMENSION_PX) {
    return { compatible: false, reason: "oversized_dimensions" };
  }
  const rotation = Number(v.rotationDeg ?? 0);
  if (!Number.isFinite(rotation) || Math.abs(rotation) % 360 !== 0) {
    return { compatible: false, reason: "rotated_video" };
  }
  const durationSec =
    Number.isFinite(meta.formatDurationSec) && (meta.formatDurationSec ?? 0) > 0
      ? Number(meta.formatDurationSec)
      : Number(v.durationSec ?? 0);
  if (
    !Number.isFinite(durationSec) ||
    durationSec < MIN_COMPATIBLE_DURATION_SEC ||
    durationSec > MAX_COMPATIBLE_DURATION_SEC
  ) {
    return { compatible: false, reason: "invalid_duration" };
  }
  const avgFps = parseFrameRateFraction(v.avgFrameRate);
  const rFps = parseFrameRateFraction(v.rFrameRate);
  if (avgFps === null || rFps === null) {
    return { compatible: false, reason: "missing_fps" };
  }
  if (
    avgFps < MIN_COMPATIBLE_FPS ||
    avgFps > MAX_COMPATIBLE_FPS ||
    rFps < MIN_COMPATIBLE_FPS ||
    rFps > MAX_COMPATIBLE_FPS
  ) {
    return { compatible: false, reason: "out_of_range_fps" };
  }
  if (Math.abs(avgFps - rFps) / Math.max(avgFps, rFps) > MAX_VFR_RELATIVE_DRIFT) {
    return { compatible: false, reason: "variable_frame_rate" };
  }
  const bitRate =
    Number.isFinite(meta.formatBitRate) && (meta.formatBitRate ?? 0) > 0
      ? Number(meta.formatBitRate)
      : Number.isFinite(v.bitRate) && (v.bitRate ?? 0) > 0
        ? Number(v.bitRate)
        : null;
  if (bitRate !== null && bitRate > MAX_COMPATIBLE_BITRATE_BPS) {
    return { compatible: false, reason: "excessive_bitrate" };
  }

  const isStrictRemotion =
    v.hasBFrames === 0 &&
    Math.abs(avgFps - TARGET_FPS) <= 0.1 &&
    colorRange === "tv" &&
    (v.colorSpace ?? "").toLowerCase() === "bt709" &&
    !meta.hasAudioStream;

  return { compatible: true, level: isStrictRemotion ? "remotion" : "fast_broll" };
}

function getFfprobeCandidate(): string {
  const ffmpeg = getFfmpegPath();
  const candidate = ffmpeg.replace(/ffmpeg(\.exe)?$/i, "ffprobe$1");
  try {
    if (fs.existsSync(candidate)) return candidate;
  } catch {}
  return "ffprobe";
}

/**
 * Metadata-only G24-safe ffprobe inspection of a local stock clip.
 * Fails closed (`{ compatible: false }`) if ffprobe is absent, container sniffing
 * rejects the bytes (disguised playlist/non-video), or metadata is incomplete.
 */
export async function probeStockVideoCompatibility(
  filePath: string,
  inputFormat?: SafeInputDemuxer,
): Promise<StockVideoCompatibilityResult> {
  let fileSizeBytes = 0;
  try {
    fileSizeBytes = fs.statSync(filePath).size;
  } catch {
    return { compatible: false, reason: "stat_failed" };
  }
  const demuxer = inputFormat ?? sniffSafeInputDemuxer(filePath, ["video"]);
  if (!demuxer) {
    return { compatible: false, reason: "unsafe_or_unknown_container" };
  }
  if (demuxer !== "mov") {
    return { compatible: false, reason: "non_mp4_demuxer" };
  }
  try {
    const { stdout } = await execFileAsync(
      getFfprobeCandidate(),
      [
        // -show_streams (not stream_side_data=rotation): Ubuntu ffprobe 4.4 rejects stream_side_data entries.
        "-v", "error",
        ...safeInputArgs(demuxer),
        "-show_format",
        "-show_streams",
        "-of", "json",
        filePath,
      ],
      { encoding: "utf8", timeout: 10_000, maxBuffer: 2 * 1024 * 1024 },
    );
    const parsed = JSON.parse(stdout) as {
      format?: { format_name?: string; duration?: string; bit_rate?: string };
      streams?: Array<{
        codec_type?: string;
        codec_name?: string;
        pix_fmt?: string;
        width?: unknown;
        height?: unknown;
        color_range?: string;
        color_space?: string;
        color_transfer?: string;
        color_primaries?: string;
        avg_frame_rate?: string;
        r_frame_rate?: string;
        has_b_frames?: unknown;
        duration?: string;
        bit_rate?: string;
        channels?: unknown;
        sample_rate?: unknown;
        tags?: { rotate?: unknown };
        side_data_list?: Array<{ rotation?: unknown }>;
      }>;
    };
    const streams = parsed.streams ?? [];
    const video = streams.find((s) => s.codec_type === "video");
    const hasAudioStream = streams.some(
      (s) => s.codec_type === "audio" && Number(s.channels) > 0 && Number(s.sample_rate) > 0,
    );
    let rotationDeg = 0;
    if (video) {
      const sideRotations = (video.side_data_list ?? [])
        .map((entry) => (entry && entry.rotation !== undefined ? Number(entry.rotation) : NaN))
        .filter((n) => Number.isFinite(n));
      const tagRotation = video.tags?.rotate !== undefined ? Number(video.tags.rotate) : 0;
      const nonZero = [
        ...sideRotations,
        ...(Number.isFinite(tagRotation) ? [tagRotation] : []),
      ].find((r) => Math.abs(r) % 360 !== 0);
      rotationDeg = nonZero ?? 0;
    }
    return assessStockVideoCompatibility({
      demuxer,
      fileSizeBytes,
      formatName: parsed.format?.format_name ?? null,
      formatDurationSec: parsed.format?.duration ? Number(parsed.format.duration) : null,
      formatBitRate: parsed.format?.bit_rate ? Number(parsed.format.bit_rate) : null,
      videoStream: video
        ? {
            codecName: video.codec_name ?? null,
            pixFmt: video.pix_fmt ?? null,
            width: video.width !== undefined ? Number(video.width) : null,
            height: video.height !== undefined ? Number(video.height) : null,
            colorRange: video.color_range ?? null,
            colorSpace: video.color_space ?? null,
            colorTransfer: video.color_transfer ?? null,
            colorPrimaries: video.color_primaries ?? null,
            avgFrameRate: video.avg_frame_rate ?? null,
            rFrameRate: video.r_frame_rate ?? null,
            hasBFrames: video.has_b_frames !== undefined ? Number(video.has_b_frames) : null,
            durationSec: video.duration ? Number(video.duration) : null,
            bitRate: video.bit_rate ? Number(video.bit_rate) : null,
            rotationDeg,
          }
        : null,
      hasAudioStream,
    });
  } catch {
    return { compatible: false, reason: "probe_failed" };
  }
}

/**
 * Input options for an ffmpeg run in this file. Every input is a local file, so the
 * protocol whitelist is always on; `inputFormat` (a G24 demuxer from
 * resolveSafeInputDemuxer) is passed by callers that hand us user-uploaded bytes, and
 * pins the demuxer so a playlist disguised as media is never opened as one.
 */
export type FfmpegInputOptions = {
  inputFormat?: SafeInputDemuxer;
  aspectRatio?: "9:16" | "16:9" | "1:1" | "4:5";
  /** Story Director: preserve original clip audio (AAC 48kHz) instead of `-an` so native speech/cheers can play. */
  preserveAudio?: boolean;
  /** Story Director: smoothly frame-blend ~18–24fps iPhone Live-Photo clips up to 30fps CFR instead of stutter-duplicating frames. */
  smoothLivePhoto?: boolean;
  /**
   * Opt-in (used by `fetch-stock` ahead of `fast-broll-compositor` + Editor V2 `<video>`):
   * skip full libx264 re-encode when metadata probing proves the clip is already standard
   * H.264 yuv420p MP4 <= 1920px with zero rotation and clean CFR. Defaults to `false` so
   * user uploads and Remotion fallback callers always enforce strict 30fps CFR / no-B-frames.
   */
  allowCompatibleSkip?: boolean;
  /** Subject-aware horizontal focus [0.0..1.0] for smart-cropping landscape stock into 9:16. */
  focusX?: number;
  /** Source clip pixel width (used with focusX for focal crop calculation). */
  sourceWidth?: number;
  /** Source clip pixel height (used with focusX for focal crop calculation). */
  sourceHeight?: number;
  /** Cap normalized stock duration (seconds) so long 30-60s clips encode only what B-roll uses. */
  maxDurationSec?: number;
};

function ffmpegInputArgs({ inputFormat }: FfmpegInputOptions): string[] {
  return inputFormat ? safeInputArgs(inputFormat) : ["-protocol_whitelist", "file"];
}

function uniqueTempSuffix(): string {
  return `${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}`;
}

const inFlightNormalizations = new Map<string, Promise<NormalizeResult>>();

async function normalizeForRemotionImpl(
  filePath: string,
  options: FfmpegInputOptions = {},
): Promise<NormalizeResult> {
  const startedAt = Date.now();
  const marker = normalizedMarkerPath(filePath);
  const compatMarker = compatibleMarkerPath(filePath);
  if (fs.existsSync(marker)) {
    return { status: "skipped", durationMs: 0, skipReason: "marker" }; // already strictly normalized in a previous run
  }
  const focalCropVf = options.focusX !== undefined
    ? buildFocalCropFilter(options.sourceWidth, options.sourceHeight, options.focusX, options.aspectRatio ?? "9:16")
    : null;
  if (options.allowCompatibleSkip && !options.preserveAudio && !options.smoothLivePhoto && !focalCropVf) {
    if (fs.existsSync(compatMarker)) {
      return { status: "skipped", durationMs: 0, skipReason: "marker" };
    }
    const compat = await probeStockVideoCompatibility(filePath, options.inputFormat);
    if (compat.compatible) {
      if (compat.level === "remotion") {
        try { fs.writeFileSync(marker, ""); } catch {}
        safeUnlink(compatMarker);
        return {
          status: "skipped",
          durationMs: Date.now() - startedAt,
          skipReason: "compatible_remotion",
        };
      }
      try { fs.writeFileSync(compatMarker, ""); } catch {}
      return {
        status: "skipped",
        durationMs: Date.now() - startedAt,
        skipReason: "compatible_fast_broll",
      };
    }
  }

  const ffmpeg = getFfmpegPath();
  const inputArgs = ffmpegInputArgs(options);
  const tmp = `${filePath}.${uniqueTempSuffix()}.norm.mp4`;
  const audioArgs = options.preserveAudio
    ? ["-map", "0:v:0", "-map", "0:a:0?", "-c:a", "aac", "-b:a", "192k", "-ar", "48000", "-ac", "2"]
    : ["-an"]; // B-roll is muted in render by default unless preserveAudio is requested
  const baseScaleVf = focalCropVf
    ?? "scale='min(1920,iw)':'min(1920,ih)':force_original_aspect_ratio=decrease:out_range=tv,scale=trunc(iw/2)*2:trunc(ih/2)*2";
  const vfChain = options.smoothLivePhoto
    ? `${baseScaleVf},framerate=fps=${TARGET_FPS}:interp_start=0:interp_end=255:scene=100`
    : baseScaleVf;
  const durationCapArgs = options.maxDurationSec && Number.isFinite(options.maxDurationSec) && options.maxDurationSec > 0
    ? ["-t", String(Math.max(4, Math.min(60, Math.round(options.maxDurationSec))))]
    : [];
  try {
    safeUnlink(tmp);
    await withNormalizeSlot(() => execFileAsync(ffmpeg, [
      "-y", ...inputArgs, "-i", filePath,
      ...durationCapArgs,
      ...audioArgs,
      // Downscale oversized 4K sources to fit within 1920px on the long edge BEFORE
      // the libx264 re-encode: portrait 2160×3840 becomes 1080×1920, while horizontal
      // 1920×1080 customer uploads stay full 1920×1080 (instead of shrinking to 1080×608
      // and losing 3× resolution when cover-cropped or letterboxed on 1080×1920).
      "-vf", vfChain,
      "-c:v", "libx264", "-preset", NORMALIZE_PRESET, "-crf", "20",
      "-threads", "2",                     // bound CPU so concurrent normalizes can't starve renders
      "-pix_fmt", "yuv420p",
      "-color_range", "tv", "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709",
      "-r", String(TARGET_FPS),           // force constant frame rate
      "-g", String(TARGET_FPS),           // keyframe interval = 1s
      "-keyint_min", String(TARGET_FPS),
      "-bf", "0",                          // no B-frames → in-order PTS
      "-vsync", "cfr",
      "-movflags", "+faststart",
      tmp,
    ], {
      maxBuffer: 64 * 1024 * 1024,
      timeout: NORMALIZE_TIMEOUT_MS,
      killSignal: "SIGKILL",
    }));
    // Swap normalized file in only if it produced a valid result
    if (fs.existsSync(tmp) && fs.statSync(tmp).size > 1_500) {
      fs.renameSync(tmp, filePath);
      try { fs.writeFileSync(marker, ""); } catch {}
      safeUnlink(compatMarker);
      return { status: "normalized", durationMs: Date.now() - startedAt };
    } else {
      safeUnlink(tmp);
      safeUnlink(compatMarker);
      return { status: "failed", durationMs: Date.now() - startedAt };
    }
  } catch (e) {
    // Normalization failed (timeout/SIGKILL or bad input). Callers DROP the
    // clip — an un-normalized file crashes Remotion later ("Invalid data").
    console.warn(`[fetch-stock] normalize failed for ${path.basename(filePath)}:`, e);
    safeUnlink(tmp);
    safeUnlink(compatMarker);
    return { status: "failed", durationMs: Date.now() - startedAt };
  }
}

export async function normalizeForRemotion(
  filePath: string,
  options: FfmpegInputOptions = {},
): Promise<NormalizeResult> {
  const resolvedPath = path.resolve(filePath);
  const existing = inFlightNormalizations.get(resolvedPath);
  if (existing) {
    const prev = await existing;
    if (
      prev.status === "failed" ||
      fs.existsSync(normalizedMarkerPath(filePath)) ||
      (options.allowCompatibleSkip &&
        !options.preserveAudio &&
        !options.smoothLivePhoto &&
        fs.existsSync(compatibleMarkerPath(filePath)))
    ) {
      return prev;
    }
  }
  const run = normalizeForRemotionImpl(filePath, options);
  inFlightNormalizations.set(resolvedPath, run);
  try {
    return await run;
  } finally {
    if (inFlightNormalizations.get(resolvedPath) === run) {
      inFlightNormalizations.delete(resolvedPath);
    }
  }
}

export interface PexelsVideoFile {
  quality: string;
  file_type: string;
  width: number;
  height: number;
  link: string;
}

export interface PexelsVideo {
  id: number;
  duration: number;
  width: number;
  height: number;
  url: string;   // e.g. https://www.pexels.com/video/woman-cooking-soup-1234567/
  image?: string; // poster frame — used by the vision re-rank
  video_files: PexelsVideoFile[];
}

// Search Pexels for portrait (or optional landscape smart-crop fallback) videos ≥ minDuration seconds (max perPage = 80)
export async function searchPexels(
  query: string,
  apiKey: string,
  minDuration = 3,
  perPage = 15,
  page = 1,
  orientation: "portrait" | "landscape" = "portrait",
): Promise<PexelsVideo[]> {
  const params = new URLSearchParams({
    query,
    orientation,
    size: "medium",
    per_page: String(Math.min(80, perPage)),
    min_duration: String(minDuration),
    page: String(page),
  });

  // Stock-search budget: 20s/attempt, 2 retries (429 honors Retry-After).
  // Final non-ok throws ProviderError — existing callers already treat a
  // throw as "no candidates for this keyword".
  const res = await fetchWithBudget(`https://api.pexels.com/videos/search?${params}`, {
    headers: { Authorization: apiKey },
  }, { provider: "pexels", timeoutMs: 20_000, retries: 2, wallClockMs: 60_000 });
  const data = await res.json();
  return (data.videos ?? []) as PexelsVideo[];
}

export function safeUnlink(filePath: string) {
  try {
    if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
  } catch {}
}

export function isValidMp4Path(filePath: string): boolean {
  try {
    if (!fs.existsSync(filePath)) return false;
    const size = fs.statSync(filePath).size;
    return size > 1_500; // ignore empty/truncated files
  } catch {
    return false;
  }
}

export async function downloadAndCrop(url: string, outPath: string): Promise<void> {
  const MAX_ATTEMPTS = 4;
  const TIMEOUT_MS = 120_000; // 120s — Pixabay CDN บางไฟล์ใหญ่ช้ามาก (PR-5 stock-download budget)

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    const tmp = `${outPath}.${uniqueTempSuffix()}.part`;
    try {
      // retries: 0 — downloadAndCrop's own MAX_ATTEMPTS loop already retries
      // (it also re-validates the file on disk, which fetchWithBudget can't).
      const res = await fetchWithBudget(url, {
        headers: {
          // บาง CDN บล็อก bot — ใส่ User-Agent เหมือน browser
          "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124.0.0.0 Safari/537.36",
        },
      }, { provider: "stock-cdn", timeoutMs: TIMEOUT_MS, retries: 0, wallClockMs: TIMEOUT_MS + 5_000 });

      const data = Buffer.from(await res.arrayBuffer());
      if (data.length < 1_500) {
        throw new Error(`Downloaded file too small: ${data.length} bytes`);
      }

      fs.writeFileSync(tmp, data);
      fs.renameSync(tmp, outPath);
      if (outPath.endsWith(".mp4")) {
        safeUnlink(normalizedMarkerPath(outPath));
        safeUnlink(compatibleMarkerPath(outPath));
      }

      if (!isValidMp4Path(outPath)) {
        throw new Error(`Downloaded file failed validation (${outPath})`);
      }

      return;
    } catch (err) {
      safeUnlink(tmp);
      safeUnlink(outPath);
      if (attempt >= MAX_ATTEMPTS) throw err;
      const delay = attempt === 1 ? 2000 : attempt === 2 ? 5000 : 10000;
      console.warn(`[fetch-stock] download retry ${attempt + 1}/${MAX_ATTEMPTS} (wait ${delay / 1000}s): ${url}`);
      await new Promise((r) => setTimeout(r, delay));
    }
  }

  throw new Error(`Download failed after ${MAX_ATTEMPTS} attempts`);
}

export type PixabayVideo = { id: number; duration: number; videoUrl: string; width?: number; height?: number; tags?: string; thumb?: string };

// Search Pixabay for portrait (or optional landscape smart-crop fallback) videos
export async function searchPixabay(
  query: string,
  pixabayKey: string,
  minDuration = 5,
  perPage = 15,
  orientation: "vertical" | "horizontal" = "vertical",
): Promise<PixabayVideo[]> {
  const params = new URLSearchParams({
    key: pixabayKey,
    q: query,
    video_type: "film",
    orientation,
    // Honor the caller's perPage (was hardcoded 15) so per-subtitle search gets a
    // deeper pool to rank — better/less-repetitive picks. Pixabay allows 3–200.
    per_page: String(Math.max(3, Math.min(200, perPage))),
    min_duration: String(minDuration),
  });
  const res = await fetchWithBudget(`https://pixabay.com/api/videos/?${params}`, {},
    { provider: "pixabay", timeoutMs: 20_000, retries: 2, wallClockMs: 60_000 });
  const data = await res.json();
  return (data.hits ?? []).map((h: { id: number; duration: number; videos: { medium?: { url: string; width?: number; height?: number; thumbnail?: string }; large?: { url: string; width?: number; height?: number; thumbnail?: string } }; tags?: string }) => {
    // #8 soft resolution floor: prefer medium (avoids 4K, respects #63), but fall up
    // to large when medium is sub-1080p and large stays ≤1920 — keeps soft/upscaled
    // clips out without reintroducing the 4K download #63 removed.
    const v = pickPixabayVariant(h.videos?.medium, h.videos?.large);
    return {
      id: h.id,
      duration: h.duration,
      videoUrl: v.url,
      width: v.width,
      height: v.height,
      tags: (h.tags ?? "").slice(0, 160), // richer tag string → better LLM ranking of Pixabay clips
      thumb: h.videos?.medium?.thumbnail ?? h.videos?.large?.thumbnail,
    };
  }).filter((v: PixabayVideo) => {
    if (!v.videoUrl) return false;
    if (orientation === "horizontal") {
      return !(Number(v.width) > 0 && Number(v.height) > 0 && Number(v.height) > Number(v.width));
    }
    // PORTRAIT-ONLY belt for vertical queries: drop variants that are provably landscape.
    return !(Number(v.width) > 0 && Number(v.height) > 0 && Number(v.width) > Number(v.height));
  });
}

export type CoverrVideo = {
  id: string;
  numericId: number;
  title: string;
  duration: number;
  videoUrl: string;
  width?: number;
  height?: number;
  isVertical: boolean;
  thumb?: string;
  tags?: string;
};

function stableNumericId(prefix: number, raw: string): number {
  let hash = 0;
  for (let i = 0; i < raw.length; i++) {
    hash = ((hash << 5) - hash + raw.charCodeAt(i)) | 0;
  }
  return prefix + (Math.abs(hash) % 8_000_000);
}

/**
 * Search Coverr Stock Video API (`https://api.coverr.co/videos`).
 * Prefers native vertical clips (`is_vertical`) and HD MP4 URLs (≤1080p).
 */
export async function searchCoverr(
  query: string,
  apiKey: string,
  minDuration = 3,
  perPage = 15,
): Promise<CoverrVideo[]> {
  const params = new URLSearchParams({
    query,
    urls: "true",
    page_size: String(Math.max(3, Math.min(50, perPage))),
    sort: "popular",
  });
  const res = await fetchWithBudget(`https://api.coverr.co/videos?${params}`, {
    headers: { Authorization: `Bearer ${apiKey}` },
  }, { provider: "coverr", timeoutMs: 15_000, retries: 1, wallClockMs: 30_000 });
  const data = (await res.json()) as {
    hits?: Array<{
      id?: string;
      title?: string;
      description?: string;
      duration?: number;
      max_width?: number;
      max_height?: number;
      is_vertical?: boolean;
      thumbnail?: string;
      poster?: string;
      tags?: string[];
      urls?: { mp4_download?: string; mp4?: string; mp4_preview?: string };
    }>;
  };
  const out: CoverrVideo[] = [];
  for (const h of data.hits ?? []) {
    const duration = Number(h.duration ?? 0);
    if (duration > 0 && duration < minDuration) continue;
    const videoUrl = h.urls?.mp4 ?? h.urls?.mp4_download ?? h.urls?.mp4_preview ?? "";
    if (!videoUrl) continue;
    const id = String(h.id ?? videoUrl);
    const width = Number(h.max_width) || undefined;
    const height = Number(h.max_height) || undefined;
    const isVertical = Boolean(h.is_vertical) || Boolean(width && height && height > width);
    out.push({
      id,
      numericId: stableNumericId(40_000_000, id),
      title: (h.title || h.description || query).slice(0, 140),
      duration: duration > 0 ? duration : 6,
      videoUrl,
      width,
      height,
      isVertical,
      thumb: h.thumbnail || h.poster,
      tags: Array.isArray(h.tags) ? h.tags.slice(0, 10).join(", ") : undefined,
    });
  }
  // Native vertical clips first so 9:16 renders prefer true vertical footage.
  out.sort((a, b) => Number(b.isVertical) - Number(a.isVertical));
  return out;
}

export type OpenStockVideo = {
  id: string;
  numericId: number;
  title: string;
  duration: number;
  videoUrl: string;
  width?: number;
  height?: number;
  thumb?: string;
  provider: "wikimedia-video" | "nasa-video";
  license?: string;
};

const SAFE_COMMONS_LICENSES = /cc0|public domain|cc-by|cc by/i;

/**
 * Search Wikimedia Commons for CC0 / Public Domain / CC-BY video footage.
 * Zero API key needed; best for documentary, history, nature, and science keywords.
 */
export async function searchWikimediaVideos(
  query: string,
  minDuration = 3,
  perPage = 8,
): Promise<OpenStockVideo[]> {
  const searchParams = new URLSearchParams({
    action: "query",
    format: "json",
    generator: "search",
    gsrsearch: `${query} filetype:video`,
    gsrnamespace: "6",
    gsrlimit: String(Math.max(3, Math.min(20, perPage))),
    prop: "imageinfo",
    iiprop: "url|size|mime|extmetadata",
    iiurlwidth: "640",
    origin: "*",
  });
  const res = await fetchWithBudget(`https://commons.wikimedia.org/w/api.php?${searchParams}`, {
    headers: { "User-Agent": "HeroAIStudio/1.0 (https://studio.heroaiengine.com)" },
  }, { provider: "wikimedia-video", timeoutMs: 12_000, retries: 1, wallClockMs: 25_000 });
  const data = (await res.json()) as {
    query?: {
      pages?: Record<string, {
        pageid?: number;
        title?: string;
        imageinfo?: Array<{
          url?: string;
          thumburl?: string;
          mime?: string;
          width?: number;
          height?: number;
          duration?: number;
          size?: number;
          extmetadata?: {
            LicenseShortName?: { value?: string };
          };
        }>;
      }>;
    };
  };
  const out: OpenStockVideo[] = [];
  for (const page of Object.values(data.query?.pages ?? {})) {
    const info = page.imageinfo?.[0];
    if (!info?.url) continue;
    const mime = (info.mime ?? "").toLowerCase();
    if (!mime.includes("mp4") && !mime.includes("webm")) continue;
    const license = info.extmetadata?.LicenseShortName?.value ?? "";
    if (license && !SAFE_COMMONS_LICENSES.test(license)) continue;
    if (info.size && info.size > 60 * 1024 * 1024) continue; // avoid massive archival files
    const duration = Number(info.duration ?? 0);
    if (duration > 0 && (duration < minDuration || duration > 180)) continue;
    const w = Number(info.width) || 0;
    const h = Number(info.height) || 0;
    if (Math.max(w, h) > 0 && Math.max(w, h) < 480) continue;
    const cleanTitle = (page.title ?? query).replace(/^File:/i, "").replace(/\.[a-z0-9]+$/i, "").replace(/_/g, " ");
    const id = String(page.pageid ?? info.url);
    out.push({
      id,
      numericId: stableNumericId(50_000_000, id),
      title: cleanTitle.slice(0, 140),
      duration: duration > 0 ? Math.min(60, duration) : 8,
      videoUrl: info.url,
      width: w || undefined,
      height: h || undefined,
      thumb: info.thumburl,
      provider: "wikimedia-video",
      license: license || "Commons",
    });
  }
  return out;
}

/**
 * Search NASA Image & Video Library for public-domain space/science video clips.
 */
export async function searchNasaVideos(
  query: string,
  perPage = 6,
): Promise<OpenStockVideo[]> {
  const params = new URLSearchParams({
    q: query,
    media_type: "video",
    page_size: String(Math.max(2, Math.min(12, perPage))),
  });
  const res = await fetchWithBudget(`https://images-api.nasa.gov/search?${params}`, {}, {
    provider: "nasa-video",
    timeoutMs: 12_000,
    retries: 1,
    wallClockMs: 25_000,
  });
  const data = (await res.json()) as {
    collection?: {
      items?: Array<{
        href?: string;
        data?: Array<{ nasa_id?: string; title?: string; description?: string }>;
        links?: Array<{ href?: string; rel?: string; render?: string }>;
      }>;
    };
  };
  const items = (data.collection?.items ?? []).slice(0, 4);
  const resolved = await Promise.allSettled(
    items.map(async (item): Promise<OpenStockVideo | null> => {
      const meta = item.data?.[0];
      const nasaId = meta?.nasa_id;
      if (!nasaId || !item.href) return null;
      const manifestRes = await fetchWithBudget(item.href, {}, {
        provider: "nasa-video",
        timeoutMs: 8_000,
        retries: 0,
        wallClockMs: 10_000,
      });
      const assets = (await manifestRes.json()) as string[];
      if (!Array.isArray(assets)) return null;
      const mp4 =
        assets.find((u) => /~medium\.mp4$/i.test(u))
        ?? assets.find((u) => /~mobile\.mp4$/i.test(u))
        ?? assets.find((u) => /\.mp4$/i.test(u) && !/~orig\.mp4$/i.test(u));
      if (!mp4) return null;
      const thumb = item.links?.find((l) => l.rel === "preview" || l.render === "image")?.href;
      return {
        id: nasaId,
        numericId: stableNumericId(60_000_000, nasaId),
        title: (meta?.title ?? query).slice(0, 140),
        duration: 10,
        videoUrl: mp4,
        width: 1280,
        height: 720,
        thumb,
        provider: "nasa-video",
        license: "Public Domain (NASA)",
      };
    }),
  );
  return resolved
    .filter((r): r is PromiseFulfilledResult<OpenStockVideo | null> => r.status === "fulfilled" && Boolean(r.value))
    .map((r) => r.value!);
}

export const KEN_BURNS_DURATION_SEC = 6;
const KEN_BURNS_WIDTH = 1080;
const KEN_BURNS_HEIGHT = 1920;
const KEN_BURNS_TOTAL_ZOOM = 0.15;

/** Keep the zoom moving for the whole clip, including long manual B-roll chapters. */
export function kenBurnsZoomStepForFrames(totalFrames: number): number {
  const frames = Number.isFinite(totalFrames) ? Math.max(1, Math.floor(totalFrames)) : 1;
  return KEN_BURNS_TOTAL_ZOOM / frames;
}

const KEN_BURNS_CLOSE_SHOT_START_ZOOM = 1.32;
const KEN_BURNS_CLOSE_SHOT_END_ZOOM = 1.2;
/** Close framings lean to the upper part of the picture first, clear of the subtitle band. */
const KEN_BURNS_CLOSE_SHOT_UPPER_ANCHOR = 0.35;
const KEN_BURNS_CLOSE_SHOT_LOWER_ANCHOR = 0.65;

/**
 * zoompan expressions for one still. One shot is a slow push to 1.15×. With several shots
 * (HERO-173) the picture changes framing every shot length: a wide push, a closer framing
 * that pulls back, a wide push again, then a closer framing on the other half of the
 * picture. A close shot never comes back out as far as a wide one goes in, so every cut
 * stays visible. The last shot holds until the clip ends.
 */
export function kenBurnsMotionExpressions(
  totalFrames: number,
  shots: StillShots | null,
): { z: string; x: string; y: string } {
  const frames = Number.isFinite(totalFrames) ? Math.max(1, Math.floor(totalFrames)) : 1;
  const count = shots && Number.isFinite(shots.count) ? Math.floor(shots.count) : 1;
  const shotFrames = shots && Number.isFinite(shots.lengthSec) ? Math.round(shots.lengthSec * TARGET_FPS) : 0;
  if (count < 2 || shotFrames < 1 || shotFrames >= frames - 1) {
    return {
      z: `min(zoom+${kenBurnsZoomStepForFrames(frames).toFixed(9)},1.15)`,
      x: "iw/2-(iw/zoom/2)",
      y: "ih/2-(ih/zoom/2)",
    };
  }
  const shot = `min(floor(on/${shotFrames}),${count - 1})`;
  const frameInShot = `(on-${shotFrames}*${shot})`;
  const wide = `eq(mod(${shot},2),0)`;
  const pushStep = kenBurnsZoomStepForFrames(shotFrames).toFixed(9);
  const pullStep = ((KEN_BURNS_CLOSE_SHOT_START_ZOOM - KEN_BURNS_CLOSE_SHOT_END_ZOOM) / shotFrames).toFixed(9);
  const anchorStep = (KEN_BURNS_CLOSE_SHOT_LOWER_ANCHOR - KEN_BURNS_CLOSE_SHOT_UPPER_ANCHOR).toFixed(2);
  return {
    z: `if(${wide},min(1+${pushStep}*${frameInShot},1.15),max(${KEN_BURNS_CLOSE_SHOT_START_ZOOM}-${pullStep}*${frameInShot},${KEN_BURNS_CLOSE_SHOT_END_ZOOM}))`,
    x: "iw/2-(iw/zoom/2)",
    y: `if(${wide},ih/2-(ih/zoom/2),(ih-ih/zoom)*(${KEN_BURNS_CLOSE_SHOT_UPPER_ANCHOR}+${anchorStep}*eq(mod(${shot},4),3)))`,
  };
}

export type KenBurnsOptions = FfmpegInputOptions & {
  /** The framings a long still is cut into (HERO-173); absent or null is one move. */
  shots?: StillShots | null;
};

// แปลงภาพนิ่ง 1 ภาพเป็นวิดีโอแนวตั้งด้วย Ken Burns effect (ffmpeg zoompan: pan+zoom ช้าๆ)
export async function applyKenBurns(
  imagePath: string,
  outPath: string,
  durationSec: number = KEN_BURNS_DURATION_SEC,
  options: KenBurnsOptions = {},
): Promise<void> {
  const ffmpeg = getFfmpegPath();
  const inputArgs = ffmpegInputArgs(options);
  const resolvedDurationSec = Number.isFinite(durationSec) && durationSec > 0
    ? Math.min(601, Math.ceil(durationSec * TARGET_FPS) / TARGET_FPS)
    : KEN_BURNS_DURATION_SEC;
  const totalFrames = Math.max(1, Math.ceil(resolvedDurationSec * TARGET_FPS));
  const motion = kenBurnsMotionExpressions(totalFrames, options.shots ?? null);
  // Cover-crop to target aspect BEFORE zoompan so non-9:16 stills (landscape photos,
  // kie images off-ratio) get cropped like everywhere else (objectFit:"cover"),
  // never stretched. Oversample to 2x target resolution (2160x3840 for 9:16) with
  // lanczos before zoompan so integer-pixel zoompan crop coordinates step at half-pixel
  // precision in final 1080p space instead of visibly wobbling/stalling on alternate frames.
  // `out_range=tv` (backlog #10) performs a real numeric rescale from JPEG/PNG full-range
  // into studio-swing tv/bt709 levels matching every other normalized B-roll clip.
  const kbDimensions = options.aspectRatio === "16:9"
    ? { outW: 1920, outH: 1080, scaleW: 3840, scaleH: 2160 }
    : options.aspectRatio === "1:1"
      ? { outW: 1080, outH: 1080, scaleW: 2160, scaleH: 2160 }
      : options.aspectRatio === "4:5"
        ? { outW: 1080, outH: 1350, scaleW: 2160, scaleH: 2700 }
        : { outW: KEN_BURNS_WIDTH, outH: KEN_BURNS_HEIGHT, scaleW: 2160, scaleH: 3840 };
  const zoompan = `scale=${kbDimensions.scaleW}:${kbDimensions.scaleH}:force_original_aspect_ratio=increase:flags=lanczos:out_range=tv,crop=${kbDimensions.scaleW}:${kbDimensions.scaleH},zoompan=z='${motion.z}':x='${motion.x}':y='${motion.y}':d=${totalFrames}:s=${kbDimensions.outW}x${kbDimensions.outH}:fps=${TARGET_FPS}`;
  const tmp = `${outPath}.${uniqueTempSuffix()}.kb.mp4`;
  safeUnlink(tmp);
  try {
    await withNormalizeSlot(() => execFileAsync(ffmpeg, [
      "-y", ...inputArgs, "-loop", "1", "-i", imagePath,
      "-vf", zoompan,
      "-t", String(resolvedDurationSec),
      "-an",
      "-c:v", "libx264", "-preset", "veryfast", "-crf", "20",
      "-threads", "2",
      "-pix_fmt", "yuv420p",
      "-color_range", "tv", "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709",
      "-r", String(TARGET_FPS),
      "-g", String(TARGET_FPS),
      "-keyint_min", String(TARGET_FPS),
      "-bf", "0",
      "-vsync", "cfr",
      "-movflags", "+faststart",
      tmp,
    ], {
      maxBuffer: 64 * 1024 * 1024,
      timeout: NORMALIZE_TIMEOUT_MS,
      killSignal: "SIGKILL",
    }));
    if (!fs.existsSync(tmp) || fs.statSync(tmp).size <= 1_500) {
      safeUnlink(tmp);
      throw new Error("Ken Burns ffmpeg produced an empty/invalid output");
    }
    fs.renameSync(tmp, outPath);
    safeUnlink(compatibleMarkerPath(outPath));
  } catch (err) {
    safeUnlink(tmp);
    throw err;
  }
}

// Generate 1 image (text-to-image, model เลือกได้) จาก keyword/subtitle แล้ว
// แปลงเป็นวิดีโอแนวตั้งด้วย Ken Burns effect (ffmpeg pan/zoom, ~5s) แทน Kling.
export async function generateKieImageKenBurns(
  prompt: string,
  label: string,
  token: string,
  model: KieImageModel,
  imagePath: string,
  outPath: string,
): Promise<{ duration: number; imageUrl: string }> {
  const imageTaskId = await kieCreateTask(model, buildKieImageInput(model, prompt), token);
  const imageUrl = await kiePollResult(imageTaskId, token);
  console.log(`[fetch-stock] kie image ready for "${label}": ${imageUrl.slice(0, 80)}`);

  await downloadAndCrop(imageUrl, imagePath);
  console.log(`[fetch-stock] kie cropped "${label}" → ${imagePath.split(/[/\\]/).pop()}`);
  await applyKenBurns(imagePath, outPath);
  console.log(`[fetch-stock] kie Ken Burns done "${label}" → ${outPath.split(/[/\\]/).pop()}`);

  return { duration: KEN_BURNS_DURATION_SEC, imageUrl };
}
