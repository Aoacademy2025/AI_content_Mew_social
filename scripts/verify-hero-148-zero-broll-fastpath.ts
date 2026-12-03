/**
 * HERO-148 — Verification suite for 0-B-roll (`brollSource="external"`) FFmpeg fast-path.
 *
 * Covers:
 *  1. Eligibility guards (`checkFastBrollRenderEligibility`) for `bgVideos: []` and
 *     all-disabled placeholder `bgVideos`: allows valid duration + voice/BGM, still
 *     rejects `keywordPopups`, `watermark`, `headlineHook`, `storyOverlays`, invalid
 *     duration, missing audio, and `FAST_BROLL_RENDER=0`.
 *  2. G24 media containment guards for 0-B-roll voice/BGM inputs (refuses remote URLs,
 *     `file://`, `../` traversal, symlink escapes, `.m3u8` playlists) and hostile
 *     `backgroundColors` sanitization.
 *  3. Default black backdrop (`bgVideos: []`, no `backgroundColors`) + local voice:
 *     canonical `1080x1920 @ 30fps h264 yuv420p` + `48kHz AAC`, exact frame count,
 *     solid black pixels, zero decode errors, fast execution.
 *  4. `backgroundColors` gradient backdrop (`linear-gradient(160deg, ...)` parity):
 *     verifies top-left / mid / bottom-right RGB match, 12-frame `<EndFade>` on tail,
 *     short-clip single-pass path (< 2s), and `brollTransition: "cut"` on disabled windows.
 *  5. Production-scale 141.7s (4251-frame) 0-B-roll render benchmark: completes in < 10s
 *     (cutting 200-249s Remotion renders) with exact 4251 frames and zero decode errors.
 *  6. `cancelSignal` cleanup safety on 0-B-roll fast-path.
 *  7. End-to-end `runRender` with `bgVideos: []` + `backgroundColors` + `-24 LUFS` voice:
 *     skips Remotion webpack bundle (`bundleCache.location === null`) and applies
 *     `-14 LUFS` loudness normalization.
 *
 * Run:
 *   npx tsx scripts/verify-hero-148-zero-broll-fastpath.ts
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { makeCancelSignal } from "@remotion/renderer";
import sharp from "sharp";
import { getFfmpegPath } from "../src/lib/ffmpeg-path";
import {
  checkFastBrollRenderEligibility,
  renderFastBrollComposition,
} from "../src/lib/render/fast-broll-compositor";
import { LOUDNESS_TARGET_I } from "../src/lib/render/loudness-normalize";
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

function verifyCleanDecode(videoPath: string): boolean {
  const res = spawnSync(
    FFMPEG,
    ["-hide_banner", "-v", "error", "-i", videoPath, "-f", "null", process.platform === "win32" ? "NUL" : "/dev/null"],
    { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 },
  );
  return res.status === 0 && (res.stderr ?? "").trim().length === 0;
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

async function extractFrameRgbAt(
  videoPath: string,
  frameIndex: number,
  x: number,
  y: number,
  tmpDir: string,
): Promise<{ r: number; g: number; b: number }> {
  const pngPath = path.join(
    tmpDir,
    `probe-f${frameIndex}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}.png`,
  );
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
    const { data, info } = await sharp(pngPath)
      .removeAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    const off = (Math.round(y) * info.width + Math.round(x)) * info.channels;
    return { r: data[off]!, g: data[off + 1]!, b: data[off + 2]! };
  } finally {
    fs.rmSync(pngPath, { force: true });
  }
}

async function main() {
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "verify-hero-148-"));
  const rendersDir = path.join(workDir, "renders");
  const outsideDir = path.join(workDir, "outside");
  fs.mkdirSync(rendersDir, { recursive: true });
  fs.mkdirSync(outsideDir, { recursive: true });

  const prevFastEnv = process.env.FAST_BROLL_RENDER;
  const prevLoudnormEnv = process.env.PREVIEW_AUDIO_LOUDNORM;
  delete process.env.FAST_BROLL_RENDER;
  delete process.env.PREVIEW_AUDIO_LOUDNORM;

  try {
    // ─────────────────────────────────────────────────────────────────────────
    // 1. Eligibility Guards for 0-B-Roll Placeholder Configs
    // ─────────────────────────────────────────────────────────────────────────
    console.log("\n# 1. Eligibility Guards for 0-B-Roll Placeholder Configs");

    const zeroBrollBase: ShortVideoConfig = {
      bgVideos: [],
      keywordPopups: [],
      voiceFile: "/api/renders/voice-6s.wav",
      voiceVolume: 1,
      durationInFrames: 180,
    };

    check(
      "eligible for bgVideos=[] with voiceFile and valid durationInFrames",
      checkFastBrollRenderEligibility(zeroBrollBase, {}).eligible === true,
    );
    check(
      "eligible for bgVideos=[] with backgroundColors gradient and bgmFile only",
      checkFastBrollRenderEligibility(
        {
          ...zeroBrollBase,
          voiceFile: "",
          bgmFile: "/api/renders/bgm.wav",
          backgroundColors: ["#2a1f4d", "#0d0d12"],
        },
        {},
      ).eligible === true,
    );
    check(
      "eligible when all bgVideos entries are disabled placeholders (brollEnabled=false)",
      checkFastBrollRenderEligibility(
        {
          ...zeroBrollBase,
          bgVideos: [
            { src: "", start: 0, end: 3, brollEnabled: false },
            { src: "", start: 3, end: 6, brollEnabled: false },
          ],
          backgroundColors: ["#2a1f4d", "#0d0d12"],
        },
        {},
      ).eligible === true,
    );
    check(
      "ineligible for bgVideos=[] when FAST_BROLL_RENDER=0",
      (() => {
        const r = checkFastBrollRenderEligibility(zeroBrollBase, { FAST_BROLL_RENDER: "0" });
        return !r.eligible && r.reason === "disabled_by_env";
      })(),
    );
    check(
      "ineligible for bgVideos=[] when keywordPopups is non-empty",
      (() => {
        const r = checkFastBrollRenderEligibility(
          {
            ...zeroBrollBase,
            keywordPopups: [
              { text: "ทดสอบ", start: 0, end: 30, color: "#FFF", size: 85, isHighlight: false },
            ],
          },
          {},
        );
        return !r.eligible && r.reason === "keyword_popups_present";
      })(),
    );
    check(
      "ineligible for bgVideos=[] when watermark is true",
      (() => {
        const r = checkFastBrollRenderEligibility({ ...zeroBrollBase, watermark: true }, {});
        return !r.eligible && r.reason === "watermark_enabled";
      })(),
    );
    check(
      "ineligible for bgVideos=[] when headlineHook.enabled is true",
      (() => {
        const r = checkFastBrollRenderEligibility(
          { ...zeroBrollBase, headlineHook: { enabled: true, headline: "Hook" } },
          {},
        );
        return !r.eligible && r.reason === "headline_hook_enabled";
      })(),
    );
    check(
      "ineligible for bgVideos=[] when storyOverlays is non-empty",
      (() => {
        const r = checkFastBrollRenderEligibility(
          {
            ...zeroBrollBase,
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
      "ineligible for bgVideos=[] when durationInFrames <= 0",
      (() => {
        const r = checkFastBrollRenderEligibility({ ...zeroBrollBase, durationInFrames: 0 }, {});
        return !r.eligible && r.reason === "invalid_duration";
      })(),
    );
    check(
      "ineligible for bgVideos=[] when both voiceFile and bgmFile are empty",
      (() => {
        const r = checkFastBrollRenderEligibility(
          { ...zeroBrollBase, voiceFile: "", bgmFile: "" },
          {},
        );
        return !r.eligible && r.reason === "no_media_sources";
      })(),
    );

    // ─────────────────────────────────────────────────────────────────────────
    // 2. G24 Media Containment Guards for 0-B-Roll
    // ─────────────────────────────────────────────────────────────────────────
    console.log("\n# 2. G24 Media Containment Guards for 0-B-Roll");

    const outsideWav = path.join(outsideDir, "secret.wav");
    ffmpeg([
      "-y",
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=440:sample_rate=48000:duration=1.0",
      "-c:a",
      "pcm_s16le",
      outsideWav,
    ]);
    fs.symlinkSync(outsideWav, path.join(rendersDir, "escape-voice.wav"));
    fs.writeFileSync(
      path.join(rendersDir, "fake-voice.m3u8"),
      "#EXTM3U\n#EXTINF:1.0,\n/etc/passwd\n",
    );

    for (const [label, badSrc] of [
      ["remote URL", "https://cdn.example.com/voice.wav"],
      ["file:// URL", `file://${outsideWav}`],
      ["../ traversal", "/api/renders/../../outside/secret.wav"],
      ["symlink escape", "/api/renders/escape-voice.wav"],
      [".m3u8 playlist", "/api/renders/fake-voice.m3u8"],
    ] as const) {
      const res = await renderFastBrollComposition({
        jobId: `hero148-g24-${label}`,
        cfg: { ...zeroBrollBase, voiceFile: badSrc },
        rendersDir,
        outputLocation: path.join(rendersDir, "g24-should-not-exist.mp4"),
      });
      check(
        `refuses hostile 0-B-roll voiceFile (${label}) cleanly with status='skipped'`,
        res.status === "skipped" && res.reason === "voice_file_unresolved",
        res.status === "skipped" ? res.reason : "",
      );
    }

    // ─────────────────────────────────────────────────────────────────────────
    // 3. Default Black Backdrop (bgVideos: [] + voice)
    // ─────────────────────────────────────────────────────────────────────────
    console.log("\n# 3. Default Black Backdrop (bgVideos: [] + voice)");

    const voice6sWav = path.join(rendersDir, "voice-6s.wav");
    const bgm2sWav = path.join(rendersDir, "bgm-2s.wav");
    ffmpeg([
      "-y",
      "-f",
      "lavfi",
      "-i",
      "aevalsrc='if(between(t,0.5,5.5),0.22*sin(2*PI*340*t),0)':s=48000:d=6.0",
      "-c:a",
      "pcm_s16le",
      voice6sWav,
    ]);
    ffmpeg([
      "-y",
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=1800:sample_rate=48000:duration=2.0",
      "-c:a",
      "pcm_s16le",
      bgm2sWav,
    ]);

    const blackOutMp4 = path.join(rendersDir, "out-zero-broll-black.mp4");
    const blackRes = await renderFastBrollComposition({
      jobId: "hero148-black-6s",
      cfg: zeroBrollBase,
      rendersDir,
      outputLocation: blackOutMp4,
    });
    assert.equal(blackRes.status, "rendered");
    const blackProbe = ffprobeJson(blackOutMp4);
    const blackV = blackProbe.streams.find((s) => s.codec_type === "video");
    const blackA = blackProbe.streams.find((s) => s.codec_type === "audio");
    const blackFrames = Number(blackV?.nb_frames ?? 0);
    const blackDurSec = Number(blackProbe.format?.duration ?? blackV?.duration ?? 0);
    const blackPxTop = await extractFrameRgbAt(blackOutMp4, 30, 540, 100, workDir);
    const blackPxMid = await extractFrameRgbAt(blackOutMp4, 90, 540, 960, workDir);
    const blackClean = verifyCleanDecode(blackOutMp4);

    check(
      "bgVideos=[] black backdrop renders canonical 1080x1920@30fps h264 yuv420p + 48kHz AAC with exact 180 frames",
      blackRes.cachedWindows === 0 &&
        blackRes.encodedWindows === 0 &&
        blackV?.codec_name === "h264" &&
        blackV?.pix_fmt === "yuv420p" &&
        blackV?.width === 1080 &&
        blackV?.height === 1920 &&
        blackV?.r_frame_rate === "30/1" &&
        blackA?.codec_name === "aac" &&
        blackA?.sample_rate === "48000" &&
        blackFrames === 180 &&
        Math.abs(blackDurSec - 6.0) <= 1 / 30 + 0.025 &&
        blackClean &&
        blackRes.durationMs < 5_000,
      `frames=${blackFrames}, dur=${blackDurSec.toFixed(3)}s, ${blackRes.durationMs}ms, clean=${blackClean}`,
    );
    check(
      "bgVideos=[] without backgroundColors paints solid black pixels",
      blackPxTop.r < 5 &&
        blackPxTop.g < 5 &&
        blackPxTop.b < 5 &&
        blackPxMid.r < 5 &&
        blackPxMid.g < 5 &&
        blackPxMid.b < 5,
      `top=${JSON.stringify(blackPxTop)}, mid=${JSON.stringify(blackPxMid)}`,
    );

    // ─────────────────────────────────────────────────────────────────────────
    // 4. Gradient Backdrop (`backgroundColors`) + EndFade + Short/Cut Variants
    // ─────────────────────────────────────────────────────────────────────────
    console.log("\n# 4. Gradient Backdrop (`backgroundColors`) + EndFade + Short/Cut Variants");

    const gradOutMp4 = path.join(rendersDir, "out-zero-broll-gradient.mp4");
    const gradRes = await renderFastBrollComposition({
      jobId: "hero148-grad-6s",
      cfg: {
        ...zeroBrollBase,
        bgmFile: "/api/renders/bgm-2s.wav",
        bgmVolume: 0.14,
        // Include one invalid entry to verify `sanitizeBackgroundColors` safely drops it
        backgroundColors: ["not-a-color; rm -rf /", "#e02020", "#2040e0"],
      },
      rendersDir,
      outputLocation: gradOutMp4,
    });
    assert.equal(gradRes.status, "rendered");
    const gradProbe = ffprobeJson(gradOutMp4);
    const gradV = gradProbe.streams.find((s) => s.codec_type === "video");
    const gradFrames = Number(gradV?.nb_frames ?? 0);
    const gradTopLeft = await extractFrameRgbAt(gradOutMp4, 10, 20, 20, workDir);
    const gradMid = await extractFrameRgbAt(gradOutMp4, 10, 540, 960, workDir);
    const gradBottomRight = await extractFrameRgbAt(gradOutMp4, 10, 1060, 1900, workDir);
    const gradEndFade = await extractFrameRgbAt(gradOutMp4, 179, 540, 960, workDir);
    const gradClean = verifyCleanDecode(gradOutMp4);

    check(
      "bgVideos=[] with backgroundColors renders exact 160deg linear-gradient matching top/mid/bottom colors",
      gradFrames === 180 &&
        gradClean &&
        // Top-left near #e02020 (224, 32, 32)
        gradTopLeft.r > 195 &&
        gradTopLeft.g < 60 &&
        gradTopLeft.b < 60 &&
        // Midpoint near (128, 48, 128)
        Math.abs(gradMid.r - 128) < 25 &&
        Math.abs(gradMid.b - 128) < 25 &&
        // Bottom-right near #2040e0 (32, 64, 224)
        gradBottomRight.r < 60 &&
        gradBottomRight.b > 195,
      `tl=${JSON.stringify(gradTopLeft)}, mid=${JSON.stringify(gradMid)}, br=${JSON.stringify(gradBottomRight)}, ${gradRes.durationMs}ms`,
    );
    check(
      "bgVideos=[] with backgroundColors applies 12-frame fade-to-black on tail matching ShortVideoComposition <EndFade>",
      gradEndFade.r < 45 && gradEndFade.g < 45 && gradEndFade.b < 45,
      `frame179=${JSON.stringify(gradEndFade)}`,
    );

    // Short clip (< 2s = 45 frames) exercises direct single-pass encode + disabled placeholder windows with cut
    const shortCutMp4 = path.join(rendersDir, "out-zero-broll-short-cut.mp4");
    const shortCutRes = await renderFastBrollComposition({
      jobId: "hero148-short-cut",
      cfg: {
        bgVideos: [{ src: "", start: 0, end: 1.5, brollEnabled: false }],
        brollTransition: "cut",
        backgroundColors: ["#e02020", "#2040e0"],
        keywordPopups: [],
        voiceFile: "/api/renders/voice-6s.wav",
        voiceVolume: 1,
        durationInFrames: 45,
      },
      rendersDir,
      outputLocation: shortCutMp4,
    });
    assert.equal(shortCutRes.status, "rendered");
    const shortCutFrames = Number(
      ffprobeJson(shortCutMp4).streams.find((s) => s.codec_type === "video")?.nb_frames ?? 0,
    );
    const shortCutTailPx = await extractFrameRgbAt(shortCutMp4, 44, 540, 960, workDir);
    check(
      "short 45-frame disabled-placeholder render with brollTransition='cut' encodes directly with exact 45 frames and no end fade",
      shortCutFrames === 45 && shortCutTailPx.r > 90 && shortCutTailPx.b > 90,
      `frames=${shortCutFrames}, frame44=${JSON.stringify(shortCutTailPx)}, ${shortCutRes.durationMs}ms`,
    );

    // ─────────────────────────────────────────────────────────────────────────
    // 5. Production-Scale 141.7s (4251-frame) Benchmark (< 10s target)
    // ─────────────────────────────────────────────────────────────────────────
    console.log("\n# 5. Production-Scale 141.7s (4251-frame) Placeholder Benchmark");

    const voice141sWav = path.join(rendersDir, "voice-141s.wav");
    ffmpeg([
      "-y",
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=320:sample_rate=48000:duration=141.7,volume=-10dB",
      "-c:a",
      "pcm_s16le",
      voice141sWav,
    ]);

    const longOutMp4 = path.join(rendersDir, "out-zero-broll-141s.mp4");
    const longRes = await renderFastBrollComposition({
      jobId: "hero148-141s-benchmark",
      cfg: {
        bgVideos: [],
        backgroundColors: ["#2a1f4d", "#0d0d12"],
        keywordPopups: [],
        voiceFile: "/api/renders/voice-141s.wav",
        voiceVolume: 1,
        durationInFrames: 4251, // 141.7s @ 30fps (exact prod incident duration)
      },
      rendersDir,
      outputLocation: longOutMp4,
    });
    assert.equal(longRes.status, "rendered");
    const longProbe = ffprobeJson(longOutMp4);
    const longV = longProbe.streams.find((s) => s.codec_type === "video");
    const longA = longProbe.streams.find((s) => s.codec_type === "audio");
    const longFrames = Number(longV?.nb_frames ?? 0);
    const longDurSec = Number(longProbe.format?.duration ?? longV?.duration ?? 0);
    const longClean = verifyCleanDecode(longOutMp4);

    check(
      "141.7s (4251-frame) 0-B-roll gradient render completes in < 10s with exact 4251 frames and zero decode errors",
      longRes.durationMs < 10_000 &&
        longFrames === 4251 &&
        Math.abs(longDurSec - 141.7) <= 0.1 &&
        longV?.codec_name === "h264" &&
        longV?.pix_fmt === "yuv420p" &&
        longV?.width === 1080 &&
        longV?.height === 1920 &&
        longV?.r_frame_rate === "30/1" &&
        longA?.codec_name === "aac" &&
        longA?.sample_rate === "48000" &&
        longClean,
      `wall=${(longRes.durationMs / 1000).toFixed(2)}s, frames=${longFrames}, dur=${longDurSec.toFixed(3)}s, clean=${longClean}`,
    );

    // ─────────────────────────────────────────────────────────────────────────
    // 6. Cancellation Cleanup Safety on 0-B-Roll Fast-Path
    // ─────────────────────────────────────────────────────────────────────────
    console.log("\n# 6. Cancellation Cleanup Safety");

    const tmpBefore = new Set(
      fs.readdirSync(os.tmpdir()).filter((n) => n.startsWith("fast-broll-render-")),
    );
    const cancelCtrl = makeCancelSignal();
    let cancelFired = false;
    let cancelErr: unknown = null;
    try {
      await renderFastBrollComposition({
        jobId: "hero148-cancel",
        cfg: {
          bgVideos: [],
          backgroundColors: ["#2a1f4d", "#0d0d12"],
          keywordPopups: [],
          voiceFile: "/api/renders/voice-141s.wav",
          voiceVolume: 1,
          durationInFrames: 4251,
        },
        rendersDir,
        outputLocation: path.join(rendersDir, "cancelled-zero-broll.mp4"),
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
      "cancelSignal aborts 0-B-roll render cleanly with zero temp dir or partial MP4 leaks",
      cancelFired &&
        cancelErr instanceof Error &&
        /cancel/i.test(cancelErr.message) &&
        tmpLeak.length === 0 &&
        partialLeak.length === 0,
    );

    // ─────────────────────────────────────────────────────────────────────────
    // 7. End-to-End `runRender` with `bgVideos: []` + `-14 LUFS` Loudness Parity
    // ─────────────────────────────────────────────────────────────────────────
    console.log("\n# 7. End-to-End runRender with bgVideos=[] & -14 LUFS Loudness");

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
    const beforeLoudness = measureLoudnormStats(quietVoiceWav);
    assert.ok(
      beforeLoudness.inputI <= -21 && beforeLoudness.inputI >= -27,
      `expected ~-24 LUFS voice fixture, got ${beforeLoudness.inputI.toFixed(1)} LUFS`,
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
        bgVideos: [],
        backgroundColors: ["#2a1f4d", "#0d0d12"],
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
    const e2eStart = Date.now();
    const e2eRes = await runRender(renderInput, {
      jobId: "hero148-e2e-runrender",
      cancelSignal: renderCtrl.cancelSignal,
      cancel: renderCtrl.cancel,
      onProgress: () => {},
    });
    const e2eMs = Date.now() - e2eStart;
    const e2eMp4Path = path.join(rendersDir, path.basename(e2eRes.videoUrl));
    const e2eProbe = ffprobeJson(e2eMp4Path);
    const e2eV = e2eProbe.streams.find((s) => s.codec_type === "video");
    const e2eFrames = Number(e2eV?.nb_frames ?? 0);
    const e2eLoudness = measureLoudnormStats(e2eMp4Path);
    const e2eTopLeft = await extractFrameRgbAt(e2eMp4Path, 5, 20, 20, workDir);

    check(
      "runRender completes 0-B-roll job without building Remotion webpack bundle",
      fs.existsSync(e2eMp4Path) &&
        bundleCacheState.location === null &&
        e2eFrames === 90 &&
        e2eTopLeft.b > e2eTopLeft.g + 20, // house violet #2a1f4d -> blue > green
      `bundle=${bundleCacheState.location}, frames=${e2eFrames}, tl=${JSON.stringify(e2eTopLeft)}, ${e2eMs}ms`,
    );
    check(
      "runRender applies -14 LUFS loudness normalization to 0-B-roll output without clipping",
      Math.abs(e2eLoudness.inputI - LOUDNESS_TARGET_I) <= 1.0 && e2eLoudness.inputTp <= -1.0,
      `${beforeLoudness.inputI.toFixed(1)} -> ${e2eLoudness.inputI.toFixed(1)} LUFS, TP=${e2eLoudness.inputTp.toFixed(1)} dBTP`,
    );
  } finally {
    if (prevFastEnv === undefined) delete process.env.FAST_BROLL_RENDER;
    else process.env.FAST_BROLL_RENDER = prevFastEnv;
    if (prevLoudnormEnv === undefined) delete process.env.PREVIEW_AUDIO_LOUDNORM;
    else process.env.PREVIEW_AUDIO_LOUDNORM = prevLoudnormEnv;
    try {
      fs.rmSync(workDir, { recursive: true, force: true });
    } catch {}
  }

  console.log(`\n✅ ALL ${passed} HERO-148 ZERO-B-ROLL FAST-PATH CHECKS PASSED`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
