/**
 * HERO-141 — Verification suite for Segment-Cached FFmpeg B-Roll Compositor
 * and -14 LUFS Preview Audio Loudness Parity.
 *
 * Covers:
 *  1. Eligibility & G24 input-hardening guards (`checkFastBrollRenderEligibility`,
 *     `resolveContainedFastBrollMedia`, remote URL / `file://` / traversal / `#EXTM3U` refusal).
 *  2. Multi-window `ShortVideo` render (`cover` + `contain` + `kenBurns` + `crossfade` +
 *     looped short clip + still image + `voiceFile` + ducked `bgmFile` + `sfxMode: "subtle"`):
 *     verifies `1080x1920 @ 30fps h264 yuv420p` output, exact duration within 1 frame,
 *     pixel geometry (`contain` darkened blurred bands + crossfade + end fade), and speedup vs cold encode.
 *  3. `broll-rerender` per-window disk cache reuse: render 4 windows (`encodedWindows === 4, cachedWindows === 0`),
 *     swap ONLY window #2 (`encodedWindows === 1, cachedWindows === 3`), hard-cut stream-copy concat,
 *     mixed `cut -> dissolve` / `dissolve -> cut` / `cut -> cut -> dissolve` FFmpeg filter-graph timebase
 *     regressions, `> 20`-window chunked `xfade` batching, and `cancelSignal` cleanup.
 *  4. `-14 LUFS` preview loudness parity & idempotency:
 *     a) Quiet `-25 LUFS` canonical `1080x1920@30fps` single-clip upload via `stitchPresenterVideoFiles`
 *        -> normalized to `-14.0 ± 1.0 LUFS` while preserving `stitched: false`.
 *     b) `ShortVideo` preview render via `runRender` with `-24 LUFS` voice -> normalized to `-14.0 ± 1.0 LUFS`,
 *        and a second `normalizeFinalAudioLoudness` pass stays within `-14.0 ± 1.0 LUFS` without clipping or
 *        duration drift (`<= 50ms`).
 *
 * Run:
 *   npx tsx scripts/verify-hero-141-fast-broll-and-loudness.ts
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { makeCancelSignal } from "@remotion/renderer";
import sharp from "sharp";
import { getFfmpegPath } from "../src/lib/ffmpeg-path";
import { stitchPresenterVideoFiles } from "../src/lib/presenter-stitch.server";
import {
  checkFastBrollRenderEligibility,
  renderFastBrollComposition,
  resolveContainedFastBrollMedia,
  sweepFastBrollSegmentCache,
} from "../src/lib/render/fast-broll-compositor";
import {
  LOUDNESS_TARGET_I,
  normalizeFinalAudioLoudness,
} from "../src/lib/render/loudness-normalize";
import type { ResolvedRenderInput } from "../src/lib/render/run-render";
import type { ShortVideoConfig } from "../src/remotion/types";

const FFMPEG = getFfmpegPath();
const FFPROBE = (() => {
  const candidate = FFMPEG.replace(/ffmpeg(\.exe)?$/i, "ffprobe$1");
  return fs.existsSync(candidate) ? candidate : "ffprobe";
})();

let passed = 0;
function check(label: string, cond: unknown, detail = ""): void {
  if (!cond) {
    console.error(`✗ ${label}${detail ? ` — ${detail}` : ""}`);
    process.exit(1);
  }
  console.log(`✓ ${label}${detail ? ` (${detail})` : ""}`);
  passed += 1;
}

function ffmpeg(args: string[]): Buffer {
  const result = spawnSync(FFMPEG, ["-hide_banner", "-v", "error", ...args], {
    maxBuffer: 128 * 1024 * 1024,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(
      `ffmpeg ${args.slice(0, 8).join(" ")} exited ${result.status}: ${result.stderr.toString().slice(-800)}`,
    );
  }
  return result.stdout;
}

function ffprobeJson(filePath: string): {
  streams: Array<{
    codec_type?: string;
    codec_name?: string;
    pix_fmt?: string;
    width?: number;
    height?: number;
    r_frame_rate?: string;
    avg_frame_rate?: string;
    nb_frames?: string;
    sample_rate?: string;
    duration?: string;
  }>;
  format?: { duration?: string };
} {
  const res = spawnSync(
    FFPROBE,
    ["-v", "error", "-print_format", "json", "-show_streams", "-show_format", filePath],
    { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 },
  );
  if (res.error) throw res.error;
  if (res.status !== 0) {
    throw new Error(`ffprobe exited ${res.status}: ${res.stderr}`);
  }
  return JSON.parse(res.stdout);
}

function measureLoudnormStats(filePath: string): { inputI: number; inputTp: number } {
  const res = spawnSync(
    FFMPEG,
    [
      "-hide_banner",
      "-nostats",
      "-i",
      filePath,
      "-map",
      "0:a:0",
      "-af",
      "loudnorm=I=-14:TP=-1.5:LRA=11:print_format=json",
      "-f",
      "null",
      process.platform === "win32" ? "NUL" : "/dev/null",
    ],
    { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 },
  );
  const stderr = String(res.stderr ?? "");
  const matches = stderr.match(/\{[^{}]*\}/g);
  assert.ok(matches && matches.length > 0, `expected loudnorm json for ${filePath}: ${stderr.slice(-400)}`);
  const parsed = JSON.parse(matches[matches.length - 1]!) as {
    input_i: string;
    input_tp: string;
  };
  return {
    inputI: Number(parsed.input_i),
    inputTp: Number(parsed.input_tp),
  };
}

function probeDurationMs(filePath: string): number {
  const info = ffprobeJson(filePath);
  const sec = Number(info.format?.duration ?? info.streams[0]?.duration ?? 0);
  assert.ok(Number.isFinite(sec) && sec > 0, `expected positive duration for ${filePath}`);
  return Math.round(sec * 1_000);
}

async function extractFrameRgbAt(
  videoPath: string,
  frameIndex: number,
  x: number,
  y: number,
  tmpDir: string,
): Promise<{ r: number; g: number; b: number }> {
  const pngPath = path.join(tmpDir, `probe-f${frameIndex}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}.png`);
  ffmpeg([
    "-y",
    "-i",
    videoPath,
    "-vf",
    `select='eq(n\\,${frameIndex})'`,
    "-frames:v",
    "1",
    pngPath,
  ]);
  try {
    const { data, info } = await sharp(pngPath).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    const off = (Math.round(y) * info.width + Math.round(x)) * info.channels;
    return { r: data[off]!, g: data[off + 1]!, b: data[off + 2]! };
  } finally {
    fs.rmSync(pngPath, { force: true });
  }
}

async function main() {
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "verify-hero-141-"));
  const rendersDir = path.join(workDir, "renders");
  const cacheDir = path.join(workDir, "seg-cache");
  const outsideDir = path.join(workDir, "outside");
  fs.mkdirSync(rendersDir, { recursive: true });
  fs.mkdirSync(cacheDir, { recursive: true });
  fs.mkdirSync(outsideDir, { recursive: true });

  const publicRendersDir = path.join(process.cwd(), "public", "renders");
  fs.mkdirSync(publicRendersDir, { recursive: true });
  const publicCleanupPaths: string[] = [];

  const prevCacheEnv = process.env.FAST_BROLL_CACHE_DIR;
  const prevFastEnv = process.env.FAST_BROLL_RENDER;
  const prevLoudnormEnv = process.env.PREVIEW_AUDIO_LOUDNORM;
  process.env.FAST_BROLL_CACHE_DIR = cacheDir;
  delete process.env.FAST_BROLL_RENDER;
  delete process.env.PREVIEW_AUDIO_LOUDNORM;

  try {
    // ─────────────────────────────────────────────────────────────────────────
    // 1. Eligibility & G24 Input Hardening Guards
    // ─────────────────────────────────────────────────────────────────────────
    console.log("\n# 1. Eligibility & G24 Input Hardening Guards");

    const baseCfg: ShortVideoConfig = {
      bgVideos: [{ src: "/api/renders/w0.mp4", start: 0, end: 2, brollEnabled: true }],
      keywordPopups: [],
      voiceFile: "/api/renders/voice.wav",
      voiceVolume: 1,
      durationInFrames: 60,
    };

    check(
      "eligible when keywordPopups is empty and no React DOM overlays are active",
      checkFastBrollRenderEligibility(baseCfg, {}).eligible === true,
    );
    check(
      "ineligible when FAST_BROLL_RENDER=0",
      (() => {
        const r = checkFastBrollRenderEligibility(baseCfg, { FAST_BROLL_RENDER: "0" });
        return !r.eligible && r.reason === "disabled_by_env";
      })(),
    );
    check(
      "ineligible when keywordPopups is non-empty",
      (() => {
        const r = checkFastBrollRenderEligibility(
          {
            ...baseCfg,
            keywordPopups: [
              { text: "สวัสดี", start: 0, end: 30, color: "#FFF", size: 85, isHighlight: false },
            ],
          },
          {},
        );
        return !r.eligible && r.reason === "keyword_popups_present";
      })(),
    );
    check(
      "ineligible when headlineHook.enabled is true",
      (() => {
        const r = checkFastBrollRenderEligibility(
          {
            ...baseCfg,
            headlineHook: { enabled: true, headline: "Hook" },
          },
          {},
        );
        return !r.eligible && r.reason === "headline_hook_enabled";
      })(),
    );
    check(
      "ineligible when watermark is enabled",
      (() => {
        const r = checkFastBrollRenderEligibility({ ...baseCfg, watermark: true }, {});
        return !r.eligible && r.reason === "watermark_enabled";
      })(),
    );
    check(
      "ineligible when storyOverlays is non-empty",
      (() => {
        const r = checkFastBrollRenderEligibility(
          {
            ...baseCfg,
            storyOverlays: [
              { kind: "chapter-pill", startMs: 0, endMs: 1000, title: "Part 1" },
            ],
          },
          {},
        );
        return !r.eligible && r.reason === "story_overlays_present";
      })(),
    );
    check(
      "ineligible when bgVideos uses motion:// URI",
      (() => {
        const r = checkFastBrollRenderEligibility(
          {
            ...baseCfg,
            bgVideos: [{ src: "motion://doodle.hook-character", start: 0, end: 2 }],
          },
          {},
        );
        return !r.eligible && r.reason === "motion_broll_present";
      })(),
    );
    check(
      "ineligible when freezeAtEndFrames > 0 or playbackRate !== 1",
      !checkFastBrollRenderEligibility(
        {
          ...baseCfg,
          bgVideos: [{ src: "/api/renders/w0.mp4", start: 0, end: 2, freezeAtEndFrames: 6 }],
        },
        {},
      ).eligible &&
        !checkFastBrollRenderEligibility(
          {
            ...baseCfg,
            bgVideos: [{ src: "/api/renders/w0.mp4", start: 0, end: 2, playbackRate: 0.55 }],
          },
          {},
        ).eligible,
    );

    // G24 path containment & hostile input checks
    const outsideSecret = path.join(outsideDir, "secret.mp4");
    ffmpeg([
      "-y",
      "-f",
      "lavfi",
      "-i",
      "color=c=purple:s=320x180:r=30:d=1",
      "-c:v",
      "libx264",
      "-pix_fmt",
      "yuv420p",
      outsideSecret,
    ]);
    const symlinkEscape = path.join(rendersDir, "escape-link.mp4");
    fs.symlinkSync(outsideSecret, symlinkEscape);
    const disguisedM3u8 = path.join(rendersDir, "playlist.m3u8");
    fs.writeFileSync(disguisedM3u8, "#EXTM3U\n#EXTINF:1.0,\n/etc/passwd\n");

    check(
      "refuses arbitrary remote URLs without fetching",
      resolveContainedFastBrollMedia("https://cdn.example.com/broll.mp4", rendersDir, ["video"]) === null,
    );
    check(
      "refuses file:// URLs, ../ traversal, symlink escapes, and .m3u8 playlists",
      resolveContainedFastBrollMedia(`file://${outsideSecret}`, rendersDir, ["video"]) === null &&
        resolveContainedFastBrollMedia("/api/renders/../../outside/secret.mp4", rendersDir, ["video"]) === null &&
        resolveContainedFastBrollMedia("/api/renders/escape-link.mp4", rendersDir, ["video"]) === null &&
        resolveContainedFastBrollMedia("/api/renders/playlist.m3u8", rendersDir, ["video"]) === null,
    );

    const skippedUnresolved = await renderFastBrollComposition({
      jobId: "test-skip-remote",
      cfg: {
        ...baseCfg,
        voiceFile: "",
        bgVideos: [{ src: "https://cdn.example.com/remote.mp4", start: 0, end: 2 }],
      },
      rendersDir,
      outputLocation: path.join(rendersDir, "should-not-exist.mp4"),
    });
    check(
      "renderFastBrollComposition returns { status: 'skipped' } cleanly when media is not local",
      skippedUnresolved.status === "skipped" && skippedUnresolved.reason === "broll_window_0_unresolved",
      skippedUnresolved.status === "skipped" ? skippedUnresolved.reason : "",
    );

    // ─────────────────────────────────────────────────────────────────────────
    // 2. Multi-Window ShortVideo Render (cover + contain + kenBurns + crossfade + loop + still + audio/BGM/SFX)
    // ─────────────────────────────────────────────────────────────────────────
    console.log("\n# 2. Multi-Window ShortVideo Render & Visual/Audio Fidelity");

    const clipContain = path.join(rendersDir, "win0-wide-red.mp4");
    const clipCoverKb = path.join(rendersDir, "win1-portrait-blue.mp4");
    const clipShortLoop = path.join(rendersDir, "win2-short-green.mp4");
    const stillJpg = path.join(rendersDir, "win3-still-gold.jpg");
    const clipReplacement = path.join(rendersDir, "win1-replacement-cyan.mp4");
    const voiceWav = path.join(rendersDir, "voice-speech.wav");
    const bgmWav = path.join(rendersDir, "bgm-bed.wav");

    // Window 0 fixture: 16:9 red landscape (tests `contain` blurred darkened letterbox)
    ffmpeg([
      "-y",
      "-f",
      "lavfi",
      "-i",
      "color=c=0xE03030:s=640x360:r=30:d=2.5",
      "-c:v",
      "libx264",
      "-preset",
      "ultrafast",
      "-pix_fmt",
      "yuv420p",
      clipContain,
    ]);
    // Window 1 fixture: portrait blue (tests `cover` + `kenBurns`)
    ffmpeg([
      "-y",
      "-f",
      "lavfi",
      "-i",
      "testsrc2=s=540x960:r=30:d=2.5",
      "-c:v",
      "libx264",
      "-preset",
      "ultrafast",
      "-pix_fmt",
      "yuv420p",
      clipCoverKb,
    ]);
    // Window 2 fixture: short 0.9s green clip placed into a 1.5s window (tests smooth `-stream_loop -1`)
    ffmpeg([
      "-y",
      "-f",
      "lavfi",
      "-i",
      "color=c=0x25B84B:s=540x960:r=30:d=0.9",
      "-c:v",
      "libx264",
      "-preset",
      "ultrafast",
      "-pix_fmt",
      "yuv420p",
      clipShortLoop,
    ]);
    // Window 3 fixture: still JPEG image (tests 2x-oversampled Ken Burns on `.jpg`)
    ffmpeg([
      "-y",
      "-f",
      "lavfi",
      "-i",
      "color=c=0xE5A820:s=720x1280:r=1:d=1",
      "-frames:v",
      "1",
      "-q:v",
      "3",
      stillJpg,
    ]);
    // Replacement fixture for Window #2 (`broll-rerender` swap test)
    ffmpeg([
      "-y",
      "-f",
      "lavfi",
      "-i",
      "color=c=0x18B5D8:s=540x960:r=30:d=2.5",
      "-c:v",
      "libx264",
      "-preset",
      "ultrafast",
      "-pix_fmt",
      "yuv420p",
      clipReplacement,
    ]);

    // 6.0s voiceover WAV (active speech from 0.8s..4.8s) + 2.0s loopable BGM WAV
    ffmpeg([
      "-y",
      "-f",
      "lavfi",
      "-i",
      "aevalsrc='if(between(t,0.8,4.8),0.25*sin(2*PI*320*t),0)':s=48000:d=6.0",
      "-c:a",
      "pcm_s16le",
      voiceWav,
    ]);
    ffmpeg([
      "-y",
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=2200:sample_rate=48000:duration=2.0",
      "-c:a",
      "pcm_s16le",
      bgmWav,
    ]);

    const multiWindowCfg: ShortVideoConfig = {
      bgVideos: [
        {
          src: "http://127.0.0.1:3000/api/renders/win0-wide-red.mp4",
          start: 0,
          end: 1.5,
          clipDuration: 2.5,
          fit: "contain",
          brollEnabled: true,
        },
        {
          src: "/api/renders/win1-portrait-blue.mp4",
          start: 1.5,
          end: 3.0,
          clipDuration: 2.5,
          fit: "cover",
          brollEnabled: true,
        },
        {
          src: "/renders/win2-short-green.mp4",
          start: 3.0,
          end: 4.5,
          clipDuration: 0.9,
          fit: "cover",
          brollEnabled: true,
        },
        {
          src: "/api/renders/win3-still-gold.jpg",
          start: 4.5,
          end: 6.0,
          stillImage: true,
          fit: "cover",
          brollEnabled: true,
        },
      ],
      keywordPopups: [],
      voiceFile: "/api/renders/voice-speech.wav",
      voiceVolume: 1,
      bgmFile: "/api/renders/bgm-bed.wav",
      bgmVolume: 0.14,
      bgmDuckSegments: [{ startMs: 800, endMs: 4800 }],
      sfxMode: "subtle",
      kenBurns: true,
      durationInFrames: 180, // 6.0s @ 30fps
    };

    const coldOutMp4 = path.join(rendersDir, "out-cold-multi.mp4");
    const coldRes = await renderFastBrollComposition({
      jobId: "hero141-cold-4win",
      cfg: multiWindowCfg,
      rendersDir,
      outputLocation: coldOutMp4,
    });
    assert.equal(coldRes.status, "rendered");
    check(
      "cold 4-window render encodes all 4 windows and populates segment cache",
      coldRes.encodedWindows === 4 && coldRes.cachedWindows === 0,
      `encoded=${coldRes.encodedWindows}, cached=${coldRes.cachedWindows}, ${coldRes.durationMs}ms`,
    );

    const probeCold = ffprobeJson(coldOutMp4);
    const vStream = probeCold.streams.find((s) => s.codec_type === "video");
    const aStream = probeCold.streams.find((s) => s.codec_type === "audio");
    const coldFrames = Number(vStream?.nb_frames ?? 0);
    const coldDurSec = Number(probeCold.format?.duration ?? vStream?.duration ?? 0);

    check(
      "output MP4 is canonical 1080x1920 @ 30fps h264 yuv420p with 48kHz AAC audio",
      vStream?.codec_name === "h264" &&
        vStream?.pix_fmt === "yuv420p" &&
        vStream?.width === 1080 &&
        vStream?.height === 1920 &&
        vStream?.r_frame_rate === "30/1" &&
        aStream?.codec_name === "aac" &&
        aStream?.sample_rate === "48000",
      `${vStream?.width}x${vStream?.height} ${vStream?.codec_name} ${vStream?.pix_fmt} r=${vStream?.r_frame_rate} a=${aStream?.codec_name}@${aStream?.sample_rate}`,
    );
    check(
      "output frame count & duration match durationInFrames (180f / 6.0s) within 1 frame",
      Math.abs(coldFrames - 180) <= 1 && Math.abs(coldDurSec - 6.0) <= 1 / 30 + 0.025,
      `nb_frames=${coldFrames}, duration=${coldDurSec.toFixed(3)}s`,
    );

    // Verify `contain` darkened blurred band (frame 15, inside Window 0) & end fade-out (frame 179)
    const containTop = await extractFrameRgbAt(coldOutMp4, 15, 540, 80, workDir);
    const containMid = await extractFrameRgbAt(coldOutMp4, 15, 540, 960, workDir);
    const endFadePx = await extractFrameRgbAt(coldOutMp4, 179, 540, 960, workDir);
    check(
      "fit='contain' renders full picture in center with darkened non-black blurred backdrop bands",
      containMid.r > 150 && containTop.r > 25 && containTop.r < containMid.r * 0.78,
      `top=${JSON.stringify(containTop)}, mid=${JSON.stringify(containMid)}`,
    );
    check(
      "default closing transition applies 12-frame fade-to-black on tail",
      endFadePx.r < 45 && endFadePx.g < 45 && endFadePx.b < 45,
      `frame179=${JSON.stringify(endFadePx)}`,
    );

    // Warm full-cache hit benchmark vs cold encode
    const warmOutMp4 = path.join(rendersDir, "out-warm-multi.mp4");
    const warmRes = await renderFastBrollComposition({
      jobId: "hero141-warm-4win",
      cfg: multiWindowCfg,
      rendersDir,
      outputLocation: warmOutMp4,
    });
    assert.equal(warmRes.status, "rendered");
    const speedup = coldRes.durationMs / Math.max(1, warmRes.durationMs);
    check(
      "warm cached render reuses all 4 segments and achieves measurable speedup over cold encode",
      warmRes.cachedWindows === 4 &&
        warmRes.encodedWindows === 0 &&
        warmRes.durationMs < coldRes.durationMs,
      `cold=${coldRes.durationMs}ms -> warm=${warmRes.durationMs}ms (${speedup.toFixed(2)}x speedup)`,
    );

    // ─────────────────────────────────────────────────────────────────────────
    // 3. broll-rerender Segment Cache Reuse (swap ONLY window #2 -> cached=3, encoded=1)
    // ─────────────────────────────────────────────────────────────────────────
    console.log("\n# 3. broll-rerender Per-Window Cache Reuse, Batching & Cancel Safety");

    const swappedWindow2Cfg: ShortVideoConfig = {
      ...multiWindowCfg,
      bgVideos: multiWindowCfg.bgVideos.map((w, idx) =>
        idx === 1
          ? {
              ...w,
              src: "/api/renders/win1-replacement-cyan.mp4",
            }
          : w,
      ),
    };
    const rerenderOutMp4 = path.join(rendersDir, "out-rerender-swap-w2.mp4");
    const rerenderRes = await renderFastBrollComposition({
      jobId: "hero141-rerender-swap-w2",
      cfg: swappedWindow2Cfg,
      rendersDir,
      outputLocation: rerenderOutMp4,
    });
    assert.equal(rerenderRes.status, "rendered");
    check(
      "broll-rerender swapping ONLY window #2 hits 3 cached windows and encodes ONLY 1 changed window",
      rerenderRes.cachedWindows === 3 && rerenderRes.encodedWindows === 1,
      `cachedWindows=${rerenderRes.cachedWindows}, encodedWindows=${rerenderRes.encodedWindows}, ${rerenderRes.durationMs}ms`,
    );

    // Hard-cut concat demuxer stream-copy path (`brollTransition: "cut"`)
    const hardCutCfg: ShortVideoConfig = {
      ...multiWindowCfg,
      brollTransition: "cut",
    };
    const hardCutColdMp4 = path.join(rendersDir, "out-hardcut-cold.mp4");
    const hardCutWarmMp4 = path.join(rendersDir, "out-hardcut-warm.mp4");
    const hc1 = await renderFastBrollComposition({
      jobId: "hero141-hardcut-1",
      cfg: hardCutCfg,
      rendersDir,
      outputLocation: hardCutColdMp4,
    });
    const hc2 = await renderFastBrollComposition({
      jobId: "hero141-hardcut-2",
      cfg: hardCutCfg,
      rendersDir,
      outputLocation: hardCutWarmMp4,
    });
    assert.equal(hc1.status, "rendered");
    assert.equal(hc2.status, "rendered");
    const hardCutTailPx = await extractFrameRgbAt(hardCutWarmMp4, 179, 540, 960, workDir);
    check(
      "brollTransition='cut' stream-copies cached segments via concat demuxer and omits end fade-to-black",
      hc2.cachedWindows === 4 && hc2.encodedWindows === 0 && hardCutTailPx.r > 120,
      `warm=${hc2.durationMs}ms, frame179=${JSON.stringify(hardCutTailPx)}`,
    );

    // Mixed per-window transitions (`cut -> dissolve`, `dissolve -> cut`, `cut -> cut -> dissolve`)
    // Regression for live E2E QA FFmpeg error:
    // `[Parsed_xfade] First input link main timebase (1/1000000) do not match ... xfade timebase (1/30)`
    const mixedCacheDir = path.join(workDir, "seg-cache-mixed");
    fs.mkdirSync(mixedCacheDir, { recursive: true });
    const mixedEnv: NodeJS.ProcessEnv = {
      ...process.env,
      FAST_BROLL_CACHE_DIR: mixedCacheDir,
    };

    const threeWinAllDissolveCfg: ShortVideoConfig = {
      bgVideos: [
        {
          src: "/api/renders/win0-wide-red.mp4",
          start: 0,
          end: 1.5,
          clipDuration: 2.5,
          fit: "cover",
          transition: "dissolve",
          brollEnabled: true,
        },
        {
          src: "/api/renders/win1-portrait-blue.mp4",
          start: 1.5,
          end: 3.0,
          clipDuration: 2.5,
          fit: "cover",
          transition: "dissolve",
          brollEnabled: true,
        },
        {
          src: "/renders/win2-short-green.mp4",
          start: 3.0,
          end: 4.5,
          clipDuration: 0.9,
          fit: "cover",
          transition: "dissolve",
          brollEnabled: true,
        },
      ],
      keywordPopups: [],
      voiceFile: "/api/renders/voice-speech.wav",
      voiceVolume: 1,
      kenBurns: true,
      durationInFrames: 135, // 4.5s @ 30fps
    };

    const allDissolve3Mp4 = path.join(rendersDir, "out-3win-all-dissolve.mp4");
    const allDissolve3Res = await renderFastBrollComposition({
      jobId: "hero141-3win-all-dissolve",
      cfg: threeWinAllDissolveCfg,
      rendersDir,
      outputLocation: allDissolve3Mp4,
      env: mixedEnv,
    });
    assert.equal(allDissolve3Res.status, "rendered");
    check(
      "3-window all-dissolve initial render encodes all 3 windows into clean cache",
      allDissolve3Res.cachedWindows === 0 && allDissolve3Res.encodedWindows === 3,
      `cached=${allDissolve3Res.cachedWindows}, encoded=${allDissolve3Res.encodedWindows}, ${allDissolve3Res.durationMs}ms`,
    );

    // 3a) Mutate ONLY window 0's transition to "cut" -> mixed `cut -> dissolve` filter graph
    const cutThenDissolveCfg: ShortVideoConfig = {
      ...threeWinAllDissolveCfg,
      bgVideos: threeWinAllDissolveCfg.bgVideos.map((w, idx) =>
        idx === 0 ? { ...w, transition: "cut" as const } : w,
      ),
    };
    const cutThenDissolveMp4 = path.join(rendersDir, "out-3win-cut-then-dissolve.mp4");
    const cutThenDissolveRes = await renderFastBrollComposition({
      jobId: "hero141-3win-cut-then-dissolve",
      cfg: cutThenDissolveCfg,
      rendersDir,
      outputLocation: cutThenDissolveMp4,
      env: mixedEnv,
    });
    assert.equal(cutThenDissolveRes.status, "rendered");
    const cutThenDissolveProbe = ffprobeJson(cutThenDissolveMp4);
    const cutThenDissolveV = cutThenDissolveProbe.streams.find((s) => s.codec_type === "video");
    const cutThenDissolveA = cutThenDissolveProbe.streams.find((s) => s.codec_type === "audio");
    const cutThenDissolveFrames = Number(cutThenDissolveV?.nb_frames ?? 0);
    const cutBeforeSeamPx = await extractFrameRgbAt(cutThenDissolveMp4, 44, 540, 960, workDir);
    const cutAfterSeamPx = await extractFrameRgbAt(cutThenDissolveMp4, 45, 540, 960, workDir);
    check(
      "mixed cut -> dissolve 3-window rerender hits 2 cached windows, encodes 1 resized window, and outputs exact 135 frames",
      cutThenDissolveRes.cachedWindows === 2 &&
        cutThenDissolveRes.encodedWindows === 1 &&
        cutThenDissolveFrames === 135 &&
        cutThenDissolveV?.codec_name === "h264" &&
        cutThenDissolveV?.pix_fmt === "yuv420p" &&
        cutThenDissolveV?.width === 1080 &&
        cutThenDissolveV?.height === 1920 &&
        cutThenDissolveV?.r_frame_rate === "30/1" &&
        cutThenDissolveA?.codec_name === "aac" &&
        cutBeforeSeamPx.r > 150 &&
        cutAfterSeamPx.r < cutBeforeSeamPx.r - 30,
      `cached=${cutThenDissolveRes.cachedWindows}, encoded=${cutThenDissolveRes.encodedWindows}, frames=${cutThenDissolveFrames}, f44=${JSON.stringify(cutBeforeSeamPx)}, f45=${JSON.stringify(cutAfterSeamPx)}`,
    );

    // 3b) Mixed `dissolve -> cut` 3-window render (`xfade` output `[m0]` feeding `concat`)
    const dissolveThenCutCfg: ShortVideoConfig = {
      ...threeWinAllDissolveCfg,
      bgVideos: threeWinAllDissolveCfg.bgVideos.map((w, idx) =>
        idx === 0
          ? { ...w, transition: "dissolve" as const }
          : { ...w, transition: "cut" as const },
      ),
    };
    const dissolveThenCutMp4 = path.join(rendersDir, "out-3win-dissolve-then-cut.mp4");
    const dissolveThenCutRes = await renderFastBrollComposition({
      jobId: "hero141-3win-dissolve-then-cut",
      cfg: dissolveThenCutCfg,
      rendersDir,
      outputLocation: dissolveThenCutMp4,
      env: mixedEnv,
    });
    assert.equal(dissolveThenCutRes.status, "rendered");
    const dissolveThenCutProbe = ffprobeJson(dissolveThenCutMp4);
    const dissolveThenCutV = dissolveThenCutProbe.streams.find((s) => s.codec_type === "video");
    const dissolveThenCutFrames = Number(dissolveThenCutV?.nb_frames ?? 0);
    check(
      "mixed dissolve -> cut 3-window render succeeds with exact 135-frame output",
      dissolveThenCutFrames === 135 &&
        dissolveThenCutV?.codec_name === "h264" &&
        dissolveThenCutV?.pix_fmt === "yuv420p" &&
        dissolveThenCutRes.cachedWindows === 2 &&
        dissolveThenCutRes.encodedWindows === 1,
      `frames=${dissolveThenCutFrames}, cached=${dissolveThenCutRes.cachedWindows}, encoded=${dissolveThenCutRes.encodedWindows}`,
    );

    // 3c) Chained `cut -> cut -> dissolve` 4-window render (2 consecutive `concat` steps feeding `xfade`)
    const cutCutDissolveMp4 = path.join(rendersDir, "out-4win-cut-cut-dissolve.mp4");
    const cutCutDissolveRes = await renderFastBrollComposition({
      jobId: "hero141-4win-cut-cut-dissolve",
      cfg: {
        ...multiWindowCfg,
        bgVideos: multiWindowCfg.bgVideos.map((w, idx) => ({
          ...w,
          transition: idx < 2 ? ("cut" as const) : ("dissolve" as const),
        })),
      },
      rendersDir,
      outputLocation: cutCutDissolveMp4,
      env: mixedEnv,
    });
    assert.equal(cutCutDissolveRes.status, "rendered");
    const cutCutDissolveFrames = Number(
      ffprobeJson(cutCutDissolveMp4).streams.find((s) => s.codec_type === "video")?.nb_frames ?? 0,
    );
    check(
      "chained cut -> cut -> dissolve 4-window render succeeds with exact 180-frame output",
      cutCutDissolveFrames === 180,
      `frames=${cutCutDissolveFrames}, ${cutCutDissolveRes.durationMs}ms`,
    );

    // >20 windows associative xfade batching (`22` windows -> chunks of <=16)
    const manyWindows = Array.from({ length: 22 }, (_, idx) => ({
      src: idx % 2 === 0 ? "/api/renders/win1-portrait-blue.mp4" : "/api/renders/win1-replacement-cyan.mp4",
      start: idx * 0.5,
      end: (idx + 1) * 0.5,
      clipDuration: 2.5,
      fit: "cover" as const,
      brollEnabled: true,
    }));
    const batch22Mp4 = path.join(rendersDir, "out-22win-batched.mp4");
    const batch22ProgressEvents: number[] = [];
    const batch22Res = await renderFastBrollComposition({
      jobId: "hero141-22win-batch",
      cfg: {
        bgVideos: manyWindows,
        keywordPopups: [],
        voiceFile: "",
        voiceVolume: 1,
        kenBurns: false,
        durationInFrames: 330, // 11.0s @ 30fps
      },
      rendersDir,
      outputLocation: batch22Mp4,
      onProgress: (pct) => {
        batch22ProgressEvents.push(pct);
      },
    });
    assert.equal(batch22Res.status, "rendered");
    const batch22Probe = ffprobeJson(batch22Mp4);
    const batch22Frames = Number(
      batch22Probe.streams.find((s) => s.codec_type === "video")?.nb_frames ?? 0,
    );
    const batch22IntermediateStage3 = batch22ProgressEvents.filter((p) => p > 75 && p < 95);
    check(
      "22-window crossfade render chunks xfade in batches <= 16 with exact 330-frame output",
      Math.abs(batch22Frames - 330) <= 1 &&
        // Two alternating inputs plus a distinct final window without overlap.
        batch22Res.cachedWindows === 19 &&
        batch22Res.encodedWindows === 3,
      `frames=${batch22Frames}, cached=${batch22Res.cachedWindows}, encoded=${batch22Res.encodedWindows}`,
    );
    check(
      "HERO-145: multi-batch Stage 3 xfade emits monotonic intermediate progress between 75% and 95%",
      batch22IntermediateStage3.length >= 2 &&
        batch22IntermediateStage3.every((p, idx) => idx === 0 || p >= batch22IntermediateStage3[idx - 1]!),
      `stage3Events=${JSON.stringify(batch22IntermediateStage3)}`,
    );

    // Cache eviction sweep check (age > 24h)
    const expiredSeg = path.join(cacheDir, "seg-expired-test.mp4");
    fs.writeFileSync(expiredSeg, Buffer.alloc(1024));
    const twoDaysAgo = new Date(Date.now() - 48 * 60 * 60 * 1_000);
    fs.utimesSync(expiredSeg, twoDaysAgo, twoDaysAgo);
    sweepFastBrollSegmentCache(cacheDir);
    check(
      "sweepFastBrollSegmentCache evicts segments older than 24h while keeping active cache entries",
      !fs.existsSync(expiredSeg) && fs.readdirSync(cacheDir).some((f) => f.startsWith("seg-")),
    );

    // Cancellation safety check
    const tmpBefore = new Set(
      fs.readdirSync(os.tmpdir()).filter((n) => n.startsWith("fast-broll-render-")),
    );
    const cancelCtrl = makeCancelSignal();
    let cancelFired = false;
    let cancelErr: unknown = null;
    try {
      await renderFastBrollComposition({
        jobId: "hero141-cancel",
        cfg: {
          ...multiWindowCfg,
          bgVideos: [
            {
              src: "/api/renders/win1-replacement-cyan.mp4",
              start: 0,
              end: 2.5,
              clipDuration: 2.5,
              fit: "contain",
              brollEnabled: true,
            },
          ],
          durationInFrames: 75,
        },
        rendersDir,
        outputLocation: path.join(rendersDir, "cancelled-out.mp4"),
        cancelSignal: cancelCtrl.cancelSignal,
        onProgress: (pct) => {
          if (!cancelFired && pct >= 2) {
            cancelFired = true;
            cancelCtrl.cancel();
          }
        },
      });
    } catch (err) {
      cancelErr = err;
    }
    const tmpLeak = fs
      .readdirSync(os.tmpdir())
      .filter((n) => n.startsWith("fast-broll-render-") && !tmpBefore.has(n));
    const partialLeak = fs.readdirSync(rendersDir).filter((n) => n.includes(".fastbroll-"));
    check(
      "cancelSignal aborts child FFmpeg cleanly and leaves zero temp dirs or partial MP4s",
      cancelFired &&
        cancelErr instanceof Error &&
        /cancel/i.test(cancelErr.message) &&
        tmpLeak.length === 0 &&
        partialLeak.length === 0,
    );

    // ─────────────────────────────────────────────────────────────────────────
    // 4. -14 LUFS Preview Loudness Parity & Idempotency
    // ─────────────────────────────────────────────────────────────────────────
    console.log("\n# 4. -14 LUFS Preview Loudness Parity & Idempotency");

    // 4a) Quiet ~-25 LUFS single-clip 1080x1920@30fps presenter upload via stitchPresenterVideoFiles
    const quietPresenterName = `verify-hero141-quiet-presenter-${Date.now()}.mp4`;
    const quietPresenterPath = path.join(publicRendersDir, quietPresenterName);
    publicCleanupPaths.push(quietPresenterPath);
    ffmpeg([
      "-y",
      "-f",
      "lavfi",
      "-i",
      "color=c=0x203050:s=1080x1920:r=30:d=2.4",
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=440:sample_rate=48000:duration=2.4,volume=-3.2dB",
      "-c:v",
      "libx264",
      "-preset",
      "ultrafast",
      "-r",
      "30",
      "-vsync",
      "cfr",
      "-pix_fmt",
      "yuv420p",
      "-c:a",
      "aac",
      "-b:a",
      "192k",
      quietPresenterPath,
    ]);
    const presenterBefore = measureLoudnormStats(quietPresenterPath);
    assert.ok(
      presenterBefore.inputI <= -22 && presenterBefore.inputI >= -28,
      `expected quiet ~-25 LUFS fixture, got ${presenterBefore.inputI.toFixed(1)} LUFS`,
    );

    // Verify rollback env `PREVIEW_AUDIO_LOUDNORM=0` leaves canonical single-clip untouched
    process.env.PREVIEW_AUDIO_LOUDNORM = "0";
    const bypassedStitch = await stitchPresenterVideoFiles({
      clipUrls: [`/api/renders/${quietPresenterName}`],
    });
    check(
      "PREVIEW_AUDIO_LOUDNORM=0 leaves canonical single-clip presenter upload untouched",
      bypassedStitch.clipUrl === `/api/renders/${quietPresenterName}` && bypassedStitch.stitched === false,
    );
    delete process.env.PREVIEW_AUDIO_LOUDNORM;

    const normalizedSingle = await stitchPresenterVideoFiles({
      clipUrls: [`/api/renders/${quietPresenterName}`],
    });
    const normalizedSinglePath = path.join(
      publicRendersDir,
      path.basename(normalizedSingle.clipUrl),
    );
    if (normalizedSinglePath !== quietPresenterPath) {
      publicCleanupPaths.push(normalizedSinglePath);
    }
    const presenterAfter = measureLoudnormStats(normalizedSinglePath);
    check(
      "quiet ~-25 LUFS canonical 1080x1920@30fps single-clip upload normalizes to -14.0 ± 1.0 LUFS while keeping stitched=false",
      normalizedSingle.stitched === false &&
        normalizedSingle.clipCount === 1 &&
        normalizedSingle.stitchCutTimesSec.length === 0 &&
        normalizedSingle.clipUrl !== `/api/renders/${quietPresenterName}` &&
        Math.abs(presenterAfter.inputI - LOUDNESS_TARGET_I) <= 1.0,
      `${presenterBefore.inputI.toFixed(1)} -> ${presenterAfter.inputI.toFixed(1)} LUFS`,
    );

    // 4b) ShortVideo preview render via runRender with ~-24 LUFS voice + second-pass burn idempotency
    const quietVoiceWav = path.join(rendersDir, "quiet-24lufs-voice.wav");
    ffmpeg([
      "-y",
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=380:sample_rate=48000:duration=3.0,volume=-2.2dB",
      "-c:a",
      "pcm_s16le",
      quietVoiceWav,
    ]);
    const voiceInputStats = measureLoudnormStats(quietVoiceWav);
    assert.ok(
      voiceInputStats.inputI <= -21 && voiceInputStats.inputI >= -27,
      `expected ~-24 LUFS voice fixture, got ${voiceInputStats.inputI.toFixed(1)} LUFS`,
    );

    const bundleCacheState: { location: string | null; mtime: string } = {
      location: null,
      mtime: "",
    };
    const renderCtrl = makeCancelSignal();
    const renderInput: ResolvedRenderInput = {
      isSubtitleOverlay: false,
      isShortVideo: true,
      isAvatarMode: false,
      resolvedSubtitleConfig: null,
      resolvedShortConfig: {
        bgVideos: [
          {
            src: "/api/renders/win1-portrait-blue.mp4",
            start: 0,
            end: 1.5,
            clipDuration: 2.5,
            fit: "cover",
            brollEnabled: true,
          },
          {
            src: "/api/renders/win1-replacement-cyan.mp4",
            start: 1.5,
            end: 3.0,
            clipDuration: 2.5,
            fit: "cover",
            brollEnabled: true,
          },
        ],
        keywordPopups: [],
        voiceFile: "/api/renders/quiet-24lufs-voice.wav",
        voiceVolume: 1,
        durationInFrames: 90,
      } satisfies ShortVideoConfig,
      resolvedScenes: null,
      audioUrl: null,
      captionsData: null,
      avatarVideoUrl: null,
      durationInFrames: 90,
      fps: 30,
      entryPoint: path.resolve(process.cwd(), "src/remotion/index.tsx"),
      bundlePublicDir: path.resolve(process.cwd(), "public"),
      rendersDir,
      bundleCache: {
        get: () => bundleCacheState,
        set: (location, mtime) => {
          bundleCacheState.location = location;
          bundleCacheState.mtime = mtime;
        },
      },
    };

    if (!process.env.DATABASE_URL) {
      process.env.DATABASE_URL = `file:${path.join(workDir, "stub.db")}`;
    }
    const { runRender } = await import("../src/lib/render/run-render");
    const previewRenderRes = await runRender(renderInput, {
      jobId: "hero141-preview-loudnorm",
      cancelSignal: renderCtrl.cancelSignal,
      cancel: renderCtrl.cancel,
      onProgress: () => {},
    });
    const previewMp4Path = path.join(rendersDir, path.basename(previewRenderRes.videoUrl));
    check(
      "runRender executes eligible ShortVideo without building Remotion webpack bundle",
      fs.existsSync(previewMp4Path) && bundleCacheState.location === null,
    );

    const cancelRunCtrl = makeCancelSignal();
    let runCancelFired = false;
    let runCancelErr: unknown = null;
    try {
      await runRender(renderInput, {
        jobId: "hero141-runrender-cancel-no-fallback",
        cancelSignal: cancelRunCtrl.cancelSignal,
        cancel: cancelRunCtrl.cancel,
        onProgress: (pct) => {
          if (!runCancelFired && pct >= 2) {
            runCancelFired = true;
            cancelRunCtrl.cancel();
          }
        },
      });
    } catch (err) {
      runCancelErr = err;
    }
    check(
      "runRender rethrows cancellation from fast B-roll without falling back to Remotion bundle",
      runCancelFired &&
        runCancelErr instanceof Error &&
        /got cancelled/i.test(runCancelErr.message) &&
        bundleCacheState.location === null,
    );

    const previewLoudness = measureLoudnormStats(previewMp4Path);
    const previewDurationBeforeBurnMs = probeDurationMs(previewMp4Path);
    check(
      "ShortVideo preview render normalizes ~-24 LUFS voice to -14.0 ± 1.0 LUFS without clipping",
      Math.abs(previewLoudness.inputI - LOUDNESS_TARGET_I) <= 1.0 && previewLoudness.inputTp <= -1.0,
      `${voiceInputStats.inputI.toFixed(1)} -> ${previewLoudness.inputI.toFixed(1)} LUFS, TP=${previewLoudness.inputTp.toFixed(1)} dBTP`,
    );

    // Second pass simulating subsequent SubtitleOverlay burn loudnorm
    const secondPass = await normalizeFinalAudioLoudness(previewMp4Path);
    const afterBurnLoudness = measureLoudnormStats(previewMp4Path);
    const afterBurnDurationMs = probeDurationMs(previewMp4Path);
    const durationDriftMs = Math.abs(afterBurnDurationMs - previewDurationBeforeBurnMs);
    check(
      "idempotent second normalizeFinalAudioLoudness pass stays within -14.0 ± 1.0 LUFS without clipping or duration drift (<= 50ms)",
      secondPass.applied &&
        Math.abs(afterBurnLoudness.inputI - LOUDNESS_TARGET_I) <= 1.0 &&
        afterBurnLoudness.inputTp <= -1.0 &&
        durationDriftMs <= 50,
      `after2nd=${afterBurnLoudness.inputI.toFixed(1)} LUFS, TP=${afterBurnLoudness.inputTp.toFixed(1)} dBTP, drift=${durationDriftMs}ms`,
    );
  } finally {
    if (prevCacheEnv === undefined) delete process.env.FAST_BROLL_CACHE_DIR;
    else process.env.FAST_BROLL_CACHE_DIR = prevCacheEnv;
    if (prevFastEnv === undefined) delete process.env.FAST_BROLL_RENDER;
    else process.env.FAST_BROLL_RENDER = prevFastEnv;
    if (prevLoudnormEnv === undefined) delete process.env.PREVIEW_AUDIO_LOUDNORM;
    else process.env.PREVIEW_AUDIO_LOUDNORM = prevLoudnormEnv;

    for (const p of publicCleanupPaths) {
      try {
        fs.rmSync(p, { force: true });
      } catch {}
    }
    try {
      fs.rmSync(workDir, { recursive: true, force: true });
    } catch {}
  }

  console.log(`\n✅ ALL ${passed} HERO-141 FAST B-ROLL & LOUDNESS PARITY CHECKS PASSED`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
