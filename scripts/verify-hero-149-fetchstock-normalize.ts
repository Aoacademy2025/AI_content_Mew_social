// Deterministic verifier for HERO-149:
//   - Host-adaptive bounded normalizeConcurrency & downloadConcurrency + env overrides
//   - Compatible H.264 stock clip skip (avoiding double-encoding before fast-broll-compositor)
//   - Incompatible clips (4K, rotated, non-H.264, full-range, corrupt/playlist) still normalize/fail closed
//   - Remotion fallback lazy-normalization safety net (ensureRemotionNormalizedBgVideos)
//   - Parallel normalization throughput speedup vs serial=1 with zero temp-file collisions + per-path dedupe
//   - AutoMix Hero AI Image rate-limit behavior (soft hourly batch-start gate, hard daily cap, no self-throttle)
//
// Run: node --conditions=react-server --import tsx scripts/verify-hero-149-fetchstock-normalize.ts
import assert from "node:assert/strict";
import { execFile, execSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { getFfmpegPath } from "../src/lib/ffmpeg-path";
import { getFfprobePath } from "../src/lib/upload-media-probe";
import {
  __setNormalizeConcurrencyForTests,
  assessStockVideoCompatibility,
  compatibleMarkerPath,
  isCompatibleStockNormalizeSkipEnabled,
  normalizeForRemotion,
  normalizedMarkerPath,
  probeStockVideoCompatibility,
  resolveDownloadConcurrency,
  resolveNormalizeConcurrency,
} from "../src/lib/broll-asset-lib";
import { ensureRemotionNormalizedBgVideos } from "../src/lib/render/ensure-remotion-broll";

const execFileAsync = promisify(execFile);

let failures = 0;
function check(name: string, cond: boolean, detail = ""): void {
  console.log(`${cond ? "✓" : "✗"} ${name}${detail ? ` — ${detail}` : ""}`);
  if (!cond) failures++;
}

async function ff(args: string[]): Promise<void> {
  await execFileAsync(getFfmpegPath(), ["-hide_banner", "-loglevel", "error", "-y", ...args], {
    maxBuffer: 32 * 1024 * 1024,
  });
}

async function probeStream(filePath: string): Promise<{
  codec: string;
  pixFmt: string;
  width: number;
  height: number;
  hasBFrames: number;
  colorRange: string;
  colorSpace: string;
  rotation: number;
}> {
  const ffprobe = fs.existsSync(getFfprobePath()) ? getFfprobePath() : "ffprobe";
  const { stdout } = await execFileAsync(
    ffprobe,
    ["-v", "error", "-select_streams", "v:0", "-show_streams", "-of", "json", filePath],
    { encoding: "utf8", maxBuffer: 4 * 1024 * 1024 },
  );
  const s = (JSON.parse(stdout) as { streams?: Array<Record<string, unknown>> }).streams?.[0] ?? {};
  const sideList = (s.side_data_list as Array<{ rotation?: unknown }> | undefined) ?? [];
  const sideRot = sideList.find((e) => e?.rotation !== undefined)?.rotation;
  const tagRot = (s.tags as { rotate?: unknown } | undefined)?.rotate;
  const rot = Number(sideRot ?? tagRot ?? 0);
  return {
    codec: String(s.codec_name ?? ""),
    pixFmt: String(s.pix_fmt ?? ""),
    width: Number(s.width ?? 0),
    height: Number(s.height ?? 0),
    hasBFrames: Number(s.has_b_frames ?? -1),
    colorRange: String(s.color_range ?? ""),
    colorSpace: String(s.color_space ?? ""),
    rotation: Number.isFinite(rot) ? rot : 0,
  };
}

function testConcurrencyResolvers(): void {
  console.log("\n# 1. Host-adaptive bounded concurrency resolvers + env overrides");

  // Multi-core hosts (default env)
  check(
    "normalizeConcurrency on 8-vCPU / 28 GiB host (KVM8 prod) = 2",
    resolveNormalizeConcurrency({ env: {}, cpuCount: 8, freeMemGb: 28 }) === 2,
  );
  check(
    "normalizeConcurrency on 4-vCPU / 8 GiB host = 2",
    resolveNormalizeConcurrency({ env: {}, cpuCount: 4, freeMemGb: 8 }) === 2,
  );
  check(
    "normalizeConcurrency on 12-vCPU / 28 GiB host = 3 (capped at 3)",
    resolveNormalizeConcurrency({ env: {}, cpuCount: 12, freeMemGb: 28 }) === 3,
  );
  check(
    "normalizeConcurrency on 32-vCPU / 64 GiB host = 3 (capped at 3)",
    resolveNormalizeConcurrency({ env: {}, cpuCount: 32, freeMemGb: 64 }) === 3,
  );

  // Low-resource fallbacks
  check(
    "normalizeConcurrency falls back to 1 when freeMemGb < 2.0",
    resolveNormalizeConcurrency({ env: {}, cpuCount: 8, freeMemGb: 1.5 }) === 1,
  );
  check(
    "normalizeConcurrency falls back to 1 when cpuCount < 4",
    resolveNormalizeConcurrency({ env: {}, cpuCount: 2, freeMemGb: 16 }) === 1,
  );
  check(
    "normalizeConcurrency falls back to 1 when RENDER_LOW_RESOURCE=1",
    resolveNormalizeConcurrency({ env: { RENDER_LOW_RESOURCE: "1" }, cpuCount: 8, freeMemGb: 28 }) === 1,
  );

  // Explicit env overrides & bounds
  check(
    "STOCK_NORMALIZE_CONCURRENCY=1 overrides multi-core host (rollback switch)",
    resolveNormalizeConcurrency({ env: { STOCK_NORMALIZE_CONCURRENCY: "1" }, cpuCount: 8, freeMemGb: 28 }) === 1,
  );
  check(
    "STOCK_NORMALIZE_CONCURRENCY=3 overrides low-RAM host when explicitly configured",
    resolveNormalizeConcurrency({ env: { STOCK_NORMALIZE_CONCURRENCY: "3" }, cpuCount: 2, freeMemGb: 1.0 }) === 3,
  );
  check(
    "STOCK_NORMALIZE_CONCURRENCY=99 clamps to max 4",
    resolveNormalizeConcurrency({ env: { STOCK_NORMALIZE_CONCURRENCY: "99" }, cpuCount: 8, freeMemGb: 28 }) === 4,
  );
  check(
    "STOCK_NORMALIZE_CONCURRENCY=0 / NaN falls back to adaptive formula",
    resolveNormalizeConcurrency({ env: { STOCK_NORMALIZE_CONCURRENCY: "0" }, cpuCount: 8, freeMemGb: 28 }) === 2 &&
      resolveNormalizeConcurrency({ env: { STOCK_NORMALIZE_CONCURRENCY: "abc" }, cpuCount: 8, freeMemGb: 28 }) === 2,
  );

  // Download concurrency
  check(
    "downloadConcurrency on 8-vCPU / 28 GiB host = 4",
    resolveDownloadConcurrency({ env: {}, cpuCount: 8, freeMemGb: 28 }) === 4,
  );
  check(
    "downloadConcurrency falls back to 2 on low-RAM / low-CPU / RENDER_LOW_RESOURCE=1",
    resolveDownloadConcurrency({ env: {}, cpuCount: 8, freeMemGb: 1.2 }) === 2 &&
      resolveDownloadConcurrency({ env: {}, cpuCount: 2, freeMemGb: 16 }) === 2 &&
      resolveDownloadConcurrency({ env: { RENDER_LOW_RESOURCE: "1" }, cpuCount: 8, freeMemGb: 28 }) === 2,
  );
  check(
    "STOCK_DOWNLOAD_CONCURRENCY explicit override and clamp [1..6]",
    resolveDownloadConcurrency({ env: { STOCK_DOWNLOAD_CONCURRENCY: "5" }, cpuCount: 8, freeMemGb: 28 }) === 5 &&
      resolveDownloadConcurrency({ env: { STOCK_DOWNLOAD_CONCURRENCY: "20" }, cpuCount: 8, freeMemGb: 28 }) === 6 &&
      resolveDownloadConcurrency({ env: { STOCK_DOWNLOAD_CONCURRENCY: "1" }, cpuCount: 8, freeMemGb: 28 }) === 1,
  );

  // Compatible skip toggle
  check(
    "isCompatibleStockNormalizeSkipEnabled defaults true, respects FAST_BROLL_RENDER=0 and STOCK_NORMALIZE_SKIP_COMPATIBLE=0",
    isCompatibleStockNormalizeSkipEnabled({}) === true &&
      isCompatibleStockNormalizeSkipEnabled({ FAST_BROLL_RENDER: "0" }) === false &&
      isCompatibleStockNormalizeSkipEnabled({ STOCK_NORMALIZE_SKIP_COMPATIBLE: "0" }) === false,
  );
}

function testPureCompatibilityClassifier(): void {
  console.log("\n# 2. Pure stock video compatibility classifier edge cases");

  const base = {
    demuxer: "mov" as const,
    fileSizeBytes: 500_000,
    formatName: "mov,mp4,m4a,3gp,3g2,mj2",
    formatDurationSec: 5.0,
    formatBitRate: 4_000_000,
    hasAudioStream: false,
    videoStream: {
      codecName: "h264",
      pixFmt: "yuv420p",
      width: 1080,
      height: 1920,
      colorRange: "tv",
      colorSpace: "bt709",
      colorTransfer: "bt709",
      colorPrimaries: "bt709",
      avgFrameRate: "25/1",
      rFrameRate: "25/1",
      hasBFrames: 2,
      durationSec: 5.0,
      bitRate: 4_000_000,
      rotationDeg: 0,
    },
  };

  const pexels25 = assessStockVideoCompatibility(base);
  check("25fps H.264 yuv420p 1080x1920 with B-frames → fast_broll compatible",
    pexels25.compatible && pexels25.level === "fast_broll", JSON.stringify(pexels25));

  const strict30 = assessStockVideoCompatibility({
    ...base,
    videoStream: { ...base.videoStream, avgFrameRate: "30/1", rFrameRate: "30/1", hasBFrames: 0 },
  });
  check("30fps CFR H.264 yuv420p tv/bt709 no-B-frames mute → remotion compatible",
    strict30.compatible && strict30.level === "remotion", JSON.stringify(strict30));

  const cases: Array<[string, Parameters<typeof assessStockVideoCompatibility>[0], string]> = [
    ["4K 2160x3840", { ...base, videoStream: { ...base.videoStream, width: 2160, height: 3840 } }, "oversized_dimensions"],
    ["odd dimensions 1081x1920", { ...base, videoStream: { ...base.videoStream, width: 1081, height: 1920 } }, "odd_dimensions"],
    ["HEVC codec", { ...base, videoStream: { ...base.videoStream, codecName: "hevc" } }, "non_h264_codec"],
    ["10-bit yuv420p10le", { ...base, videoStream: { ...base.videoStream, pixFmt: "yuv420p10le" } }, "unsupported_pix_fmt"],
    ["full-range yuvj420p", { ...base, videoStream: { ...base.videoStream, pixFmt: "yuvj420p" } }, "unsupported_pix_fmt"],
    ["full-range color_range=pc", { ...base, videoStream: { ...base.videoStream, colorRange: "pc" } }, "full_range_color"],
    ["HDR PQ smpte2084", { ...base, videoStream: { ...base.videoStream, colorTransfer: "smpte2084" } }, "hdr_color"],
    ["HDR bt2020 primaries", { ...base, videoStream: { ...base.videoStream, colorPrimaries: "bt2020" } }, "hdr_color"],
    ["rotated 90 deg", { ...base, videoStream: { ...base.videoStream, rotationDeg: 90 } }, "rotated_video"],
    ["rotated -90 deg", { ...base, videoStream: { ...base.videoStream, rotationDeg: -90 } }, "rotated_video"],
    ["VFR 29.5 vs 90000", { ...base, videoStream: { ...base.videoStream, avgFrameRate: "295/10", rFrameRate: "90000/1" } }, "out_of_range_fps"],
    ["VFR 24 vs 30", { ...base, videoStream: { ...base.videoStream, avgFrameRate: "24/1", rFrameRate: "30/1" } }, "variable_frame_rate"],
    ["excessive bitrate 40Mbps", { ...base, formatBitRate: 40_000_000 }, "excessive_bitrate"],
    ["non-mp4 demuxer matroska", { ...base, demuxer: "matroska", formatName: "matroska,webm" }, "non_mp4_demuxer"],
    ["zero duration", { ...base, formatDurationSec: 0, videoStream: { ...base.videoStream, durationSec: 0 } }, "invalid_duration"],
  ];

  for (const [label, input, wantReason] of cases) {
    const res = assessStockVideoCompatibility(input);
    check(`rejects ${label}`, !res.compatible && res.reason === wantReason, JSON.stringify(res));
  }
}

async function testRealFfmpegCompatibleVsIncompatible(tmp: string): Promise<void> {
  console.log("\n# 3. Real FFmpeg/ffprobe compatible skip, incompatible normalize, and Remotion fallback");

  // 3a. Typical Pexels/Pixabay clip: H.264 yuv420p 720x1280 25fps with B-frames
  const compatClip = path.join(tmp, "stock-compat-25fps.mp4");
  await ff([
    "-f", "lavfi", "-i", "testsrc2=size=720x1280:rate=25:duration=1.5",
    "-c:v", "libx264", "-preset", "ultrafast", "-bf", "2", "-pix_fmt", "yuv420p",
    "-color_range", "tv", "-colorspace", "bt709", "-movflags", "+faststart",
    compatClip,
  ]);
  const bytesBefore = fs.readFileSync(compatClip);
  const skipRes = await normalizeForRemotion(compatClip, { allowCompatibleSkip: true });
  const bytesAfter = fs.readFileSync(compatClip);
  check(
    "compatible 25fps H.264 clip skips re-encode under allowCompatibleSkip=true",
    skipRes.status === "skipped" && skipRes.skipReason === "compatible_fast_broll",
    JSON.stringify(skipRes),
  );
  check(
    "skipped clip bytes untouched + .fast-compat marker written (not .normalized)",
    bytesBefore.equals(bytesAfter) &&
      fs.existsSync(compatibleMarkerPath(compatClip)) &&
      !fs.existsSync(normalizedMarkerPath(compatClip)),
  );
  const secondSkip = await normalizeForRemotion(compatClip, { allowCompatibleSkip: true });
  check(
    "repeat call hits .fast-compat marker in 0ms",
    secondSkip.status === "skipped" && secondSkip.skipReason === "marker" && secondSkip.durationMs === 0,
    JSON.stringify(secondSkip),
  );

  // 3b. Lazy Remotion fallback safety net upgrades .fast-compat → .normalized (30fps, -bf 0)
  const stocksDir = path.join(process.cwd(), "stocks");
  const stocksExisted = fs.existsSync(stocksDir);
  fs.mkdirSync(stocksDir, { recursive: true });
  const fallbackName = `stock-verify149-fallback-${process.pid}-${Date.now()}.mp4`;
  const fallbackFile = path.join(stocksDir, fallbackName);
  try {
    fs.copyFileSync(compatClip, fallbackFile);
    const fbSkip = await normalizeForRemotion(fallbackFile, { allowCompatibleSkip: true });
    check(
      "fallback fixture starts as .fast-compat",
      fbSkip.status === "skipped" && fs.existsSync(compatibleMarkerPath(fallbackFile)),
    );
    const fbUpgrade = await ensureRemotionNormalizedBgVideos({
      bgVideos: [{ src: `/api/stocks/${fallbackName}`, brollEnabled: true }],
      rendersDir: tmp,
      jobId: "verify-hero-149",
    });
    const fbMeta = await probeStream(fallbackFile);
    check(
      "ensureRemotionNormalizedBgVideos lazily upgrades .fast-compat to strict Remotion 30fps no-B-frames",
      fbUpgrade.checkedCount === 1 &&
        fbUpgrade.normalizedCount === 1 &&
        fs.existsSync(normalizedMarkerPath(fallbackFile)) &&
        !fs.existsSync(compatibleMarkerPath(fallbackFile)) &&
        fbMeta.hasBFrames === 0 &&
        fbMeta.colorRange === "tv" &&
        fbMeta.colorSpace === "bt709",
      JSON.stringify({ fbUpgrade, fbMeta }),
    );
  } finally {
    for (const p of [fallbackFile, normalizedMarkerPath(fallbackFile), compatibleMarkerPath(fallbackFile)]) {
      try { if (fs.existsSync(p)) fs.unlinkSync(p); } catch {}
    }
    if (!stocksExisted) {
      try { fs.rmdirSync(stocksDir); } catch {}
    }
  }

  // 3c. Strict mode (default allowCompatibleSkip=false) STILL normalizes 25fps B-frame clip (user upload contract)
  const strictUploadClip = path.join(tmp, "upload-strict-25fps.mp4");
  fs.copyFileSync(compatClip, strictUploadClip);
  const strictRes = await normalizeForRemotion(strictUploadClip, { inputFormat: "mov" });
  check(
    "default strict normalizeForRemotion (allowCompatibleSkip=false) normalizes 25fps B-frame clip",
    strictRes.status === "normalized" && fs.existsSync(normalizedMarkerPath(strictUploadClip)),
    JSON.stringify(strictRes),
  );

  // 3d. Already strictly Remotion-safe clip skips directly to .normalized
  const alreadyStrict = path.join(tmp, "already-strict.mp4");
  fs.copyFileSync(strictUploadClip, alreadyStrict);
  const alreadyStrictRes = await normalizeForRemotion(alreadyStrict, { allowCompatibleSkip: true });
  check(
    "already 30fps CFR no-B-frame tv/bt709 mute clip skips as compatible_remotion with .normalized",
    alreadyStrictRes.status === "skipped" &&
      alreadyStrictRes.skipReason === "compatible_remotion" &&
      fs.existsSync(normalizedMarkerPath(alreadyStrict)) &&
      !fs.existsSync(compatibleMarkerPath(alreadyStrict)),
    JSON.stringify(alreadyStrictRes),
  );

  // 3e. Incompatible: 4K oversized clip (2160x3840) → MUST normalize & downscale <= 1920
  const clip4k = path.join(tmp, "stock-4k.mp4");
  await ff([
    "-f", "lavfi", "-i", "color=c=blue:s=2160x3840:r=30:d=0.5",
    "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p",
    clip4k,
  ]);
  const res4k = await normalizeForRemotion(clip4k, { allowCompatibleSkip: true });
  const meta4k = await probeStream(clip4k);
  check(
    "4K clip is NOT skipped and downscales to 1080x1920",
    res4k.status === "normalized" && meta4k.width === 1080 && meta4k.height === 1920,
    JSON.stringify({ res4k, meta4k }),
  );

  // 3f. Incompatible: rotated clip (90°) → MUST normalize with rotation cleared
  const clipRotBase = path.join(tmp, "stock-rotated-base.mp4");
  const clipRot = path.join(tmp, "stock-rotated.mp4");
  await ff([
    "-f", "lavfi", "-i", "testsrc=size=640x360:rate=30:d=0.5",
    "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p",
    clipRotBase,
  ]);
  try {
    // FFmpeg 5.1+ / 8.x sets Display Matrix rotation via input `-display_rotation`
    await ff(["-display_rotation", "90", "-i", clipRotBase, "-c", "copy", clipRot]);
  } catch {
    // FFmpeg 4.4 (Ubuntu) uses stream metadata tag `rotate=90`
    await ff(["-i", clipRotBase, "-c", "copy", "-metadata:s:v:0", "rotate=90", clipRot]);
  }
  const metaRotBefore = await probeStream(clipRot);
  check(
    "rotated fixture sanity check has non-zero rotation metadata",
    Math.abs(metaRotBefore.rotation) % 360 !== 0,
    JSON.stringify(metaRotBefore),
  );
  const resRot = await normalizeForRemotion(clipRot, { allowCompatibleSkip: true });
  const metaRot = await probeStream(clipRot);
  check(
    "rotated clip is NOT skipped and rotation is baked into frames (rotation=0, 360x640)",
    resRot.status === "normalized" && metaRot.rotation === 0 && metaRot.width === 360 && metaRot.height === 640,
    JSON.stringify({ resRot, metaRot }),
  );

  // 3g. Incompatible: non-H.264 codec (mpeg4 in mp4) → MUST normalize to h264
  const clipMpeg4 = path.join(tmp, "stock-mpeg4.mp4");
  await ff([
    "-f", "lavfi", "-i", "testsrc=size=360x640:rate=30:d=0.5",
    "-c:v", "mpeg4", "-q:v", "8", "-pix_fmt", "yuv420p",
    clipMpeg4,
  ]);
  const resMpeg4 = await normalizeForRemotion(clipMpeg4, { allowCompatibleSkip: true });
  const metaMpeg4 = await probeStream(clipMpeg4);
  check(
    "non-H.264 (mpeg4) clip is NOT skipped and normalizes to h264",
    resMpeg4.status === "normalized" && metaMpeg4.codec === "h264",
    JSON.stringify({ resMpeg4, metaMpeg4 }),
  );

  // 3h. Incompatible: full-range pc color → MUST normalize to tv/bt709/yuv420p
  const clipFullRange = path.join(tmp, "stock-pc-range.mp4");
  await ff([
    "-f", "lavfi", "-i", "color=c=0x404040:s=360x640:r=30:d=0.5",
    "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p",
    "-color_range", "pc",
    clipFullRange,
  ]);
  const resFullRange = await normalizeForRemotion(clipFullRange, { allowCompatibleSkip: true });
  const metaFullRange = await probeStream(clipFullRange);
  check(
    "full-range (pc) clip is NOT skipped and normalizes to tv/bt709",
    resFullRange.status === "normalized" && metaFullRange.colorRange === "tv" && metaFullRange.colorSpace === "bt709",
    JSON.stringify({ resFullRange, metaFullRange }),
  );

  // 3i. Hostile/corrupt G24 playlist disguised as .mp4 → fails closed
  const fakePlaylist = path.join(tmp, "evil-hls.mp4");
  fs.writeFileSync(fakePlaylist, "#EXTM3U\n#EXT-X-VERSION:3\n#EXTINF:1.0,\nhttp://127.0.0.1:1/seg.ts\n#EXT-X-ENDLIST\n".repeat(40));
  const probeFake = await probeStockVideoCompatibility(fakePlaylist);
  const normFake = await normalizeForRemotion(fakePlaylist, { allowCompatibleSkip: true, inputFormat: "mov" });
  check(
    "G24 disguised playlist fails probe and fails normalize closed with no markers",
    !probeFake.compatible &&
      probeFake.reason === "unsafe_or_unknown_container" &&
      normFake.status === "failed" &&
      !fs.existsSync(compatibleMarkerPath(fakePlaylist)) &&
      !fs.existsSync(normalizedMarkerPath(fakePlaylist)),
    JSON.stringify({ probeFake, normFake }),
  );
}

async function testParallelThroughputAndDedupe(tmp: string): Promise<void> {
  console.log("\n# 4. Parallel normalization throughput vs serial=1 + zero temp collisions");

  const clipCount = 6;
  const templateClip = path.join(tmp, "bench-template.mp4");
  await ff([
    "-f", "lavfi", "-i", "testsrc2=size=1080x1920:rate=25:duration=2.5",
    "-c:v", "mpeg4", "-q:v", "6", "-pix_fmt", "yuv420p",
    templateClip,
  ]);

  const serialClips = Array.from({ length: clipCount }, (_, i) => {
    const p = path.join(tmp, `serial-${i}.mp4`);
    fs.copyFileSync(templateClip, p);
    return p;
  });
  const parallelClips = Array.from({ length: clipCount }, (_, i) => {
    const p = path.join(tmp, `parallel-${i}.mp4`);
    fs.copyFileSync(templateClip, p);
    return p;
  });

  try {
    __setNormalizeConcurrencyForTests(1);
    const tSerial0 = Date.now();
    const serialResults = await Promise.all(serialClips.map((p) => normalizeForRemotion(p)));
    const serialMs = Date.now() - tSerial0;

    __setNormalizeConcurrencyForTests(3);
    const tPar0 = Date.now();
    const parallelResults = await Promise.all(parallelClips.map((p) => normalizeForRemotion(p)));
    const parallelMs = Date.now() - tPar0;

    const allSerialOk = serialResults.every((r) => r.status === "normalized");
    const allParallelOk = parallelResults.every((r) => r.status === "normalized");
    const leftovers = fs.readdirSync(tmp).filter((name) => name.endsWith(".norm.mp4"));
    const speedup = serialMs / Math.max(1, parallelMs);
    const serialEffectivePar =
      serialResults.reduce((acc, r) => acc + r.durationMs, 0) / Math.max(1, serialMs);
    const parallelEffectivePar =
      parallelResults.reduce((acc, r) => acc + r.durationMs, 0) / Math.max(1, parallelMs);
    check("serial (1) normalized all 6 clips cleanly", allSerialOk, `${serialMs}ms`);
    check("parallel (3) normalized all 6 clips cleanly", allParallelOk, `${parallelMs}ms`);
    check("zero leftover .norm.mp4 temp files after parallel run", leftovers.length === 0, JSON.stringify(leftovers));
    check(
      "parallel (3) achieves true concurrency & faster wall-clock than serial (1)",
      os.cpus().length < 2
        ? true
        : parallelMs < serialMs && parallelEffectivePar > 1.5,
      `serial=${serialMs}ms (effPar=${serialEffectivePar.toFixed(2)}×) vs parallel=${parallelMs}ms (effPar=${parallelEffectivePar.toFixed(2)}×, wallSpeedup=${speedup.toFixed(2)}×)`,
    );

    // Same-path concurrent dedupe: 4 concurrent callers on the EXACT same file must not collide
    const sharedClip = path.join(tmp, "shared-dedupe.mp4");
    fs.copyFileSync(templateClip, sharedClip);
    const sharedResults = await Promise.all([
      normalizeForRemotion(sharedClip),
      normalizeForRemotion(sharedClip),
      normalizeForRemotion(sharedClip),
      normalizeForRemotion(sharedClip),
    ]);
    const sharedLeftovers = fs.readdirSync(tmp).filter((name) => name.startsWith("shared-dedupe.mp4.") && name.endsWith(".norm.mp4"));
    check(
      "4 concurrent normalizations on identical filePath succeed without temp collision",
      sharedResults.every((r) => r.status === "normalized" || r.status === "skipped") &&
        fs.existsSync(normalizedMarkerPath(sharedClip)) &&
        sharedLeftovers.length === 0,
      JSON.stringify(sharedResults.map((r) => r.status)),
    );
  } finally {
    __setNormalizeConcurrencyForTests(null);
  }
}

async function testAutoMixRateLimitBehavior(): Promise<void> {
  console.log("\n# 5. AutoMix Hero AI Image rate-limit audit verification");

  const dbDir = fs.mkdtempSync(path.join(os.tmpdir(), "hero-149-rate-db-"));
  const prevDbUrl = process.env.DATABASE_URL;
  process.env.DATABASE_URL = `file:${path.join(dbDir, "test.db")}`;
  try {
    execSync("npx prisma db push --skip-generate", { stdio: "ignore", env: process.env });
    const { prisma } = await import("../src/lib/prisma");
    const {
      checkHeroImageRate,
      HERO_IMAGE_DAILY_CAP,
      HERO_IMAGE_HOURLY_CAP,
    } = await import("../src/lib/hero-image-rate-limit");

    const user = await prisma.user.create({
      data: { name: "AutoMix Rate", email: "automix-rate-149@example.invalid" },
    });

    // Fresh user: a single AutoMix job with 10 (or even 25) AI slots is NOT self-throttled.
    const fresh10 = await checkHeroImageRate(user.id, 10);
    const fresh25 = await checkHeroImageRate(user.id, 25);
    check(
      "fresh user requesting 10 or 25 AI slots in one job is never self-throttled",
      fresh10.ok && fresh25.ok,
      JSON.stringify({ fresh10, fresh25 }),
    );

    // After 20 images in the trailing hour from prior jobs, next batch hits hourly soft gate.
    const fiveMinAgo = new Date(Date.now() - 5 * 60_000);
    await Promise.all(
      Array.from({ length: HERO_IMAGE_HOURLY_CAP }, (_, i) =>
        prisma.aiGenerationJob.create({
          data: {
            userId: user.id,
            kind: "image",
            provider: "runpod",
            model: `z-${i}`,
            chargeState: "settled",
            createdAt: fiveMinAgo,
          },
        }),
      ),
    );
    const after20 = await checkHeroImageRate(user.id, 10);
    check(
      "after 20 images in trailing hour, next AutoMix batch hits scope='hour' cap (intended abuse guard)",
      !after20.ok && after20.scope === "hour" && after20.usedHour === HERO_IMAGE_HOURLY_CAP,
      JSON.stringify(after20),
    );

    // Daily hard cap: 112 used 2h ago + 10 planned > 120 → scope='day'
    await prisma.aiGenerationJob.deleteMany({ where: { userId: user.id } });
    const twoHoursAgo = new Date(Date.now() - 2 * 60 * 60_000);
    await Promise.all(
      Array.from({ length: HERO_IMAGE_DAILY_CAP - 8 }, (_, i) =>
        prisma.aiGenerationJob.create({
          data: {
            userId: user.id,
            kind: "image",
            provider: "runpod",
            model: `d-${i}`,
            chargeState: "settled",
            createdAt: twoHoursAgo,
          },
        }),
      ),
    );
    const dayOver = await checkHeroImageRate(user.id, 10);
    const dayFits = await checkHeroImageRate(user.id, 8);
    check(
      "daily hard cap rejects 112+10 > 120 (scope='day') and admits 112+8 <= 120",
      !dayOver.ok && dayOver.scope === "day" && dayFits.ok,
      JSON.stringify({ dayOver, dayFits }),
    );

    await prisma.$disconnect();
  } finally {
    if (prevDbUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = prevDbUrl;
    fs.rmSync(dbDir, { recursive: true, force: true });
  }
}

function testStaticWiring(): void {
  console.log("\n# 6. Static wiring & guard preservation checks");
  const fetchStock = fs.readFileSync("src/app/api/videos/fetch-stock/route.ts", "utf8");
  const runRender = fs.readFileSync("src/lib/render/run-render.ts", "utf8");
  const previewFrame = fs.readFileSync("src/lib/mcp/preview-frame.ts", "utf8");
  const assetLib = fs.readFileSync("src/lib/broll-asset-lib.ts", "utf8");
  const ecosystem = fs.readFileSync("ecosystem.config.js", "utf8");

  check(
    "fetch-stock passes allowCompatibleSkip to normalizeForRemotion and tracks normalizeCompatibleSkipCount",
    fetchStock.includes("allowCompatibleSkip: allowCompatibleStockSkip") &&
      fetchStock.includes("normalizeCompatibleSkipCount") &&
      fetchStock.includes("compatibleMarkerPath(outPath)"),
  );
  check(
    "fetch-stock enriches AutoMix rate_limited warning with scope/usedHour/usedDay",
    fetchStock.includes("scope=${heroRate.scope} usedHour=${heroRate.usedHour}/${HERO_IMAGE_HOURLY_CAP}"),
  );
  check(
    "run-render lazily normalizes fast-compat stock clips before Remotion fallback",
    runRender.includes("ensureRemotionNormalizedBgVideos("),
  );
  check(
    "preview-frame lazily normalizes fast-compat stock clips before ShortVideoComposition still",
    previewFrame.includes("ensureRemotionNormalizedBgVideos("),
  );
  check(
    "broll-asset-lib preserves G24 input args before -i and -threads 2 on normalize + Ken Burns",
    assetLib.includes('"-y", ...inputArgs, "-i", filePath,') &&
      assetLib.includes('"-y", ...inputArgs, "-loop", "1", "-i", imagePath,') &&
      (assetLib.match(/"-threads", "2"/g)?.length ?? 0) >= 2,
  );
  check(
    "ecosystem.config.js updates KVM8 STOCK_NORMALIZE_CONCURRENCY=2 and STOCK_DOWNLOAD_CONCURRENCY=4",
    ecosystem.includes('STOCK_NORMALIZE_CONCURRENCY: "2"') &&
      ecosystem.includes('STOCK_DOWNLOAD_CONCURRENCY: "4"'),
  );
}

async function main(): Promise<void> {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "verify-hero-149-"));
  try {
    testConcurrencyResolvers();
    testPureCompatibilityClassifier();
    await testRealFfmpegCompatibleVsIncompatible(tmp);
    await testParallelThroughputAndDedupe(tmp);
    await testAutoMixRateLimitBehavior();
    testStaticWiring();
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }

  assert.equal(failures, 0, `HERO-149 verification failed with ${failures} failure(s)`);
  console.log("\nverify-hero-149-fetchstock-normalize: ALL PASS");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
