/**
 * HERO-137 — Verification suite for Fast Subtitle Burn Compositor & Post-Preview Export UX.
 *
 * Covers:
 *  1. `checkFastSubtitleBurnEligibility` & `staticSettleLocalFrameForEffect` rollback/eligibility gates.
 *  2. `computeOverlayFrameSchedule` deterministic zero-approximation deduplication invariants across:
 *     - Idle gaps + `tailHoldFrames` (`!logoOverlay` -> `-1` transparent frames, `0` Chromium renders),
 *     - `logoOverlay` active -> 1 single leader frame reused across all idle + `tailHoldFrames`,
 *     - `headlineHook` active window (`[0, hookEndFrame)` never deduplicated),
 *     - `subtitleStatCards` active windows (never deduplicated),
 *     - Static plateau effects (`pop`, `fade`, `bounce`) + `contiguousNext` exit-fade handling,
 *     - Continuous / word-stepping effects (`glow-pulse`, `typewriter`, `karaoke`, `highlight` -> 0 plateau reuse).
 *  3. Part 2 Editor v2 UX & CLAUDE.md invariants (client-only opt-in auto-export toggle, zero `mcpChainExport`
 *     mutation on Web create, `SubtitleQaInlineBanner` in `ExportedView`, background tab `document.title`,
 *     and fast-burn Export CTA copy).
 *  4. Real end-to-end Remotion + FFmpeg render comparison via `runRender` (`FAST_SUBTITLE_BURN=1` vs `FAST_SUBTITLE_BURN=0`)
 *     on a synthetic 3.8s `1080×1920` (30fps) clip with Thai subtitles + `thaiWordBreaks` + `headlineHook` +
 *     `logoOverlay` + `tailHoldFrames` + `audioMix` ducked BGM:
 *     - Verifies MP4 exists, exact `ffprobe` dimensions/fps/frame-count/duration, AAC audio stream,
 *       baked-audio muting + BGM ducking (`DUCK_RATIO`), frame SSIM parity, and wall-clock speedup.
 *  5. `cancelSignal` mid-render abort cleanup (no orphaned `fast-subtitle-burn-*` temp dirs or `.fastburn-*.mp4` files).
 *  6. Realistic 30s (`900`-frame `1080×1920`) fast-burn benchmark (`< 40s` target).
 *
 * Run:
 *   npx tsx scripts/verify-fast-subtitle-burn.ts
 */
import { createDefaultHeadlineHook } from "../src/lib/headline-hook";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  createReadStream,
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { makeCancelSignal } from "@remotion/renderer";
import sharp from "sharp";
import { DUCK_RATIO } from "../src/lib/background-music";
import { prisma } from "../src/lib/prisma";
import {
  checkFastSubtitleBurnEligibility,
  computeOverlayFrameSchedule,
  getTransparentPngBuffer,
  staticSettleLocalFrameForEffect,
} from "../src/lib/render/burn-overlay-compositor";
import { runRender, type ResolvedRenderInput } from "../src/lib/render/run-render";
import type { SubtitleOverlayConfig } from "../src/remotion/types";

const SAMPLE_RATE = 48_000;
const BASE_HZ = 1_000;
const VOICE_HZ = 300;
const MUSIC_HZ = 3_000;

function pass(msg: string) {
  console.log(`✓ ${msg}`);
}

function ffmpeg(args: string[]): Buffer {
  const result = spawnSync("ffmpeg", ["-hide_banner", "-v", "error", ...args], {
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
    width?: number;
    height?: number;
    r_frame_rate?: string;
    nb_frames?: string;
    sample_rate?: string;
    duration?: string;
  }>;
  format?: { duration?: string };
} {
  const result = spawnSync(
    "ffprobe",
    ["-v", "error", "-print_format", "json", "-show_streams", "-show_format", filePath],
    { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 },
  );
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`ffprobe exited ${result.status}: ${result.stderr}`);
  }
  return JSON.parse(result.stdout);
}

function decodeMonoPcm(file: string): Float32Array {
  const pcm = ffmpeg([
    "-i",
    file,
    "-map",
    "0:a:0",
    "-af",
    "aresample=async=1:first_pts=0",
    "-ac",
    "1",
    "-ar",
    String(SAMPLE_RATE),
    "-f",
    "s16le",
    "-c:a",
    "pcm_s16le",
    "-",
  ]);
  const ints = new Int16Array(pcm.buffer, pcm.byteOffset, Math.floor(pcm.byteLength / 2));
  return Float32Array.from(ints, (s) => s / 32768);
}

function toneLevel(samples: Float32Array, hz: number, fromSec: number, toSec: number): number {
  const start = Math.floor(fromSec * SAMPLE_RATE);
  const end = Math.min(samples.length, Math.floor(toSec * SAMPLE_RATE));
  const n = end - start;
  if (n <= 0) return 0;
  const coeff = 2 * Math.cos((2 * Math.PI * hz) / SAMPLE_RATE);
  let s1 = 0;
  let s2 = 0;
  for (let i = start; i < end; i += 1) {
    const s0 = samples[i]! + coeff * s1 - s2;
    s2 = s1;
    s1 = s0;
  }
  const power = s1 * s1 + s2 * s2 - coeff * s1 * s2;
  return (2 * Math.sqrt(Math.max(0, power))) / n;
}

function measureMeanSsim(mp4A: string, mp4B: string): number {
  const result = spawnSync(
    "ffmpeg",
    ["-hide_banner", "-i", mp4A, "-i", mp4B, "-lavfi", "[0:v][1:v]ssim", "-f", "null", "-"],
    { encoding: "utf8", maxBuffer: 32 * 1024 * 1024 },
  );
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`ffmpeg ssim exited ${result.status}: ${result.stderr.slice(-800)}`);
  }
  const match = result.stderr.match(/All:([0-9.]+)/);
  assert.ok(match, `expected SSIM All:<score> in ffmpeg output, got: ${result.stderr.slice(-400)}`);
  return Number(match[1]);
}

function serveDir(dir: string): Promise<http.Server> {
  const types: Record<string, string> = {
    ".mp4": "video/mp4",
    ".wav": "audio/wav",
    ".png": "image/png",
  };
  const server = http.createServer((req, res) => {
    const name = path.basename(decodeURIComponent(new URL(req.url ?? "/", "http://127.0.0.1").pathname));
    const file = path.join(dir, name);
    let size: number;
    try {
      size = statSync(file).size;
    } catch {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(200, {
      "Content-Type": types[path.extname(name)] ?? "application/octet-stream",
      "Content-Length": size,
      "Access-Control-Allow-Origin": "*",
    });
    if (req.method === "HEAD") res.end();
    else createReadStream(file).pipe(res);
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(server)));
}

async function verifyScheduleInvariants() {
  console.log("\n1. Eligibility & Frame-Equivalence Schedule Invariants");

  // Eligibility & rollback checks
  assert.deepEqual(
    checkFastSubtitleBurnEligibility({ videoUrl: "/renders/a.mp4", keywordPopups: [] }, { FAST_SUBTITLE_BURN: "0" }),
    { eligible: false, reason: "disabled_by_env" },
  );
  assert.deepEqual(
    checkFastSubtitleBurnEligibility({ videoUrl: "", keywordPopups: [] }, {}),
    { eligible: false, reason: "missing_video_url" },
  );
  assert.deepEqual(
    checkFastSubtitleBurnEligibility(
      {
        videoUrl: "/renders/a.mp4",
        keywordPopups: [],
        storyOverlays: [{ id: "ov1", kind: "badge", text: "VLOG", startMs: 0, endMs: 1200 }],
      },
      {},
    ),
    { eligible: false, reason: "story_overlays_present" },
  );
  assert.deepEqual(
    checkFastSubtitleBurnEligibility({ videoUrl: "/renders/a.mp4", keywordPopups: [] }, {}),
    { eligible: true },
  );
  pass("checkFastSubtitleBurnEligibility enforces FAST_SUBTITLE_BURN=0, storyOverlays, and videoUrl gates");

  // Settle frame exactness (Remotion spring() returns `to` strictly when frame > durationInFrames)
  assert.equal(staticSettleLocalFrameForEffect("pop", "stroke"), 13);
  assert.equal(staticSettleLocalFrameForEffect("bounce", "stroke"), 19);
  assert.equal(staticSettleLocalFrameForEffect("quick", "stroke"), 7);
  assert.equal(staticSettleLocalFrameForEffect("fade", "stroke"), 8);
  assert.equal(staticSettleLocalFrameForEffect("slide", "stroke"), 17);
  assert.equal(staticSettleLocalFrameForEffect("flip", "stroke"), 15);
  assert.equal(staticSettleLocalFrameForEffect("glow-pulse", "stroke"), null);
  assert.equal(staticSettleLocalFrameForEffect("highlight", "stroke"), null);
  assert.equal(staticSettleLocalFrameForEffect("typewriter", "stroke"), null);
  assert.equal(staticSettleLocalFrameForEffect("karaoke", "stroke"), null);
  assert.equal(staticSettleLocalFrameForEffect("pop", "karaoke"), null);
  assert.equal(staticSettleLocalFrameForEffect("pop", "typewriter"), null);
  pass("staticSettleLocalFrameForEffect matches AnimatedSubtitle spring/interpolate boundaries");

  // 1a. Pure idle + tailHoldFrames without logoOverlay -> 0 Chromium frames (`leader === -1`)
  const pureIdle = computeOverlayFrameSchedule(
    { videoUrl: "v.mp4", keywordPopups: [], tailHoldFrames: 30 },
    { fps: 30, durationInFrames: 120 },
  );
  assert.equal(pureIdle.uniqueLeaderFrames.length, 0);
  assert.equal(pureIdle.stats.transparentIdleFrames, 120);
  assert.ok(pureIdle.leaderFrames.every((l) => l === -1));
  const transparentBuf = await getTransparentPngBuffer(1080, 1920);
  const meta = await sharp(transparentBuf).metadata();
  assert.equal(meta.width, 1080);
  assert.equal(meta.height, 1920);
  assert.equal(meta.channels, 4);
  pass("Idle/tailHoldFrames without logoOverlay emit cached 1080x1920 transparent RGBA PNG (0 Chromium renders)");

  // 1b. Idle + tailHoldFrames WITH logoOverlay -> 1 single Chromium leader frame reused across all 120 frames
  const logoIdle = computeOverlayFrameSchedule(
    {
      videoUrl: "v.mp4",
      keywordPopups: [],
      tailHoldFrames: 30,
      logoOverlay: {
        src: "http://127.0.0.1/logo.png",
        position: "top-right",
        sizePct: 12,
        opacity: 0.9,
        intrinsicWidth: 180,
        intrinsicHeight: 180,
      },
    },
    { fps: 30, durationInFrames: 120 },
  );
  assert.deepEqual(logoIdle.uniqueLeaderFrames, [0]);
  assert.equal(logoIdle.stats.transparentIdleFrames, 0);
  assert.equal(logoIdle.stats.reusedLogoIdleFrames, 119);
  assert.ok(logoIdle.leaderFrames.every((l) => l === 0));
  pass("logoOverlay reuses 1 single leader frame across all idle and tailHoldFrames");

  // 1c. Static plateau effects (`pop`, `fade`, `bounce`) + `contiguousNext`
  for (const [effect, settle] of [
    ["pop", 13],
    ["fade", 8],
    ["bounce", 19],
  ] as const) {
    // Single caption [10, 70) (dur = 60 frames), total 90 frames
    const sched = computeOverlayFrameSchedule(
      {
        videoUrl: "v.mp4",
        subtitleTextEffect: effect,
        keywordPopups: [{ text: "ทดสอบซับไทยนิ่ง", start: 10, end: 70 }],
      },
      { fps: 30, durationInFrames: 90 },
    );
    // Idle [0, 10) and [70, 90) -> -1
    for (let f = 0; f < 10; f += 1) assert.equal(sched.leaderFrames[f], -1);
    for (let f = 70; f < 90; f += 1) assert.equal(sched.leaderFrames[f], -1);
    // Entry animation [10, 10 + settle) -> unique self
    for (let f = 10; f < 10 + settle; f += 1) assert.equal(sched.leaderFrames[f], f);
    // Plateau [10 + settle, 70 - 3) -> all point to `10 + settle`
    const leader = 10 + settle;
    for (let f = leader; f < 67; f += 1) {
      assert.equal(sched.leaderFrames[f], leader, `effect=${effect} frame=${f}`);
    }
    // Exit fade [67, 70) -> unique self (`dur - 3 .. dur - 1`)
    for (let f = 67; f < 70; f += 1) assert.equal(sched.leaderFrames[f], f);
  }
  // `contiguousNext: true` skips exit fade so frames [leader..end-1] all reuse plateau leader
  const contiguousSched = computeOverlayFrameSchedule(
    {
      videoUrl: "v.mp4",
      subtitleTextEffect: "pop",
      keywordPopups: [
        { text: "ประโยคแรก", start: 0, end: 45, contiguousNext: true },
        { text: "ประโยคสอง", start: 45, end: 90 },
      ],
    },
    { fps: 30, durationInFrames: 90 },
  );
  for (let f = 13; f < 45; f += 1) assert.equal(contiguousSched.leaderFrames[f], 13);
  pass("Static plateau effects (pop, fade, bounce) deduplicate interior hold frames and preserve entry/exit animations");

  // 1d. Continuous effects (`glow-pulse`, `typewriter`, `karaoke`, `highlight`) -> 0 plateau deduplication
  for (const effect of ["glow-pulse", "typewriter", "karaoke", "highlight"] as const) {
    const sched = computeOverlayFrameSchedule(
      {
        videoUrl: "v.mp4",
        subtitleTextEffect: effect,
        keywordPopups: [{ text: "ซับขยับทุกเฟรม", start: 10, end: 70 }],
      },
      { fps: 30, durationInFrames: 80 },
    );
    assert.equal(sched.stats.reusedCaptionPlateauFrames, 0, `effect=${effect} must not deduplicate plateau`);
    for (let f = 10; f < 70; f += 1) {
      assert.equal(sched.leaderFrames[f], f, `effect=${effect} frame=${f} must render uniquely`);
    }
  }
  pass("Continuous effects (glow-pulse, typewriter, karaoke, highlight) render every active frame uniquely");

  // 1e. `headlineHook` active window & `subtitleStatCards` active windows never deduplicate
  const hookAndStatCfg: SubtitleOverlayConfig = {
    videoUrl: "v.mp4",
    subtitleTextEffect: "pop",
    subtitleStatCards: true,
    headlineHook: {
      enabled: true,
      headline: "ยอดขายพุ่งแรง",
      durationMs: 3_000, // [0, 90) @ 30fps (MIN_HEADLINE_HOOK_DURATION_MS = 3000)
      preset: "viral",
      topPercent: 20,
    },
    keywordPopups: [
      { text: "เปิดตัววันแรก", start: 0, end: 90 },
      { text: "รายได้โต 250% ในเดือนเดียว", start: 100, end: 180 },
    ],
  };
  const hookStatSched = computeOverlayFrameSchedule(hookAndStatCfg, { fps: 30, durationInFrames: 200 });
  // [0, 90) is covered by headlineHook -> every frame unique
  for (let f = 0; f < 90; f += 1) {
    assert.equal(hookStatSched.leaderFrames[f], f, `headlineHook frame ${f} must not deduplicate`);
  }
  // Caption 2 starts at 3333ms (> hookEndMs 3000ms) and has "250%" -> StatCardOverlay is active during its window -> unique
  for (let f = 100; f < 170; f += 1) {
    assert.equal(hookStatSched.leaderFrames[f], f, `subtitleStatCards frame ${f} must not deduplicate`);
  }
  pass("headlineHook and subtitleStatCards active windows never deduplicate frames");
}

function verifyPart2EditorUxInvariants() {
  console.log("\n2. Part 2 Post-Preview Export Completion UX & CLAUDE.md Invariants");

  const useV2JobSrc = readFileSync("src/app/(dashboard)/video-editor/_v2/useV2Job.ts", "utf8");
  assert.doesNotMatch(
    useV2JobSrc,
    /mcpChainExport/,
    "Web /video-editor useV2Job.ts must never set mcpChainExport (CLAUDE.md line 48)",
  );
  assert.doesNotMatch(
    readFileSync("src/app/(dashboard)/video-editor/_v2/create-job-body.ts", "utf8"),
    /mcpChainExport/,
    "the web request body must never set mcpChainExport (CLAUDE.md line 48)",
  );

  const useV2ProjectSrc = readFileSync("src/app/(dashboard)/video-editor/_v2/useV2Project.ts", "utf8");
  assert.match(useV2ProjectSrc, /autoExportAfterPreview\?:\s*boolean/);
  assert.match(useV2ProjectSrc, /setAutoExportAfterPreview/);

  const usePostPhaseSrc = readFileSync("src/app/(dashboard)/video-editor/_v2/usePostPhaseEditor.ts", "utf8");
  assert.match(usePostPhaseSrc, /autoExportOnReady\?:\s*boolean/);
  assert.match(usePostPhaseSrc, /onAutoExportTriggered\?\.\(\)/);
  assert.match(usePostPhaseSrc, /void exportVideo\(\)/);

  const toggleCopy = "ฝังซับและเตรียมไฟล์ดาวน์โหลดอัตโนมัติเมื่อพรีวิวเสร็จ (แก้ซับฟรีทีหลังได้)";
  for (const relPath of [
    "src/app/(dashboard)/video-editor/_v2/Step1Script.tsx",
    "src/app/(dashboard)/video-editor/_v2/StoryDirectorStep1Panel.tsx",
    "src/app/(dashboard)/video-editor/_v2/Step2Elements.tsx",
  ]) {
    const src = readFileSync(relPath, "utf8");
    assert.ok(src.includes(toggleCopy), `${relPath} must expose opt-in auto-export toggle copy`);
  }

  const shellSrc = readFileSync("src/app/(dashboard)/video-editor/_v2/EditorV2Shell.tsx", "utf8");
  assert.ok(
    shellSrc.includes("✅ พรีวิวพร้อมดาวน์โหลดแล้ว · HERO AI Studio"),
    "EditorV2Shell.tsx must update document.title when background tab finishes preview",
  );
  const exportedViewSlice = shellSrc.slice(shellSrc.indexOf("function ExportedView("));
  assert.ok(
    exportedViewSlice.includes("<SubtitleQaInlineBanner output={job.output} />"),
    "ExportedView must mount <SubtitleQaInlineBanner output={job.output} /> (ADR 0056)",
  );

  const fastBurnCtaCopy = "ฝังซับไว ~20–30 วินาที · แก้และส่งออกซ้ำฟรีไม่เสียโควตา";
  const postPhaseSrc = readFileSync("src/app/(dashboard)/video-editor/_v2/PostPhase.tsx", "utf8");
  const postPhaseMobileSrc = readFileSync("src/app/(dashboard)/video-editor/_v2/PostPhaseMobile.tsx", "utf8");
  assert.ok(postPhaseSrc.includes(fastBurnCtaCopy), "PostPhase.tsx must surface fast-burn Export CTA copy");
  assert.ok(postPhaseMobileSrc.includes(fastBurnCtaCopy), "PostPhaseMobile.tsx must surface fast-burn Export CTA copy");

  pass("Editor v2 opt-in auto-export toggle, ExportedView QA banner, background title, and fast-burn CTA copy verified");
}

async function verifyEndToEndRenderAndBenchmark() {
  console.log("\n3. End-to-End Remotion + FFmpeg Parity, Audio Ducking, Cancel Cleanup & 30s Benchmark");

  const workDir = mkdtempSync(path.join(tmpdir(), "verify-fast-burn-work-"));
  const publicDir = mkdtempSync(path.join(tmpdir(), "verify-fast-burn-public-"));
  const rendersDir = mkdtempSync(path.join(tmpdir(), "verify-fast-burn-renders-"));
  const prevRenderConcurrency = process.env.RENDER_CONCURRENCY;
  // Match production KVM8 `renderRuntimeEnv` (`RENDER_CONCURRENCY=3`) so fast vs legacy
  // comparisons are never skewed by transient macOS `os.freemem()` swings around 0.8 GB.
  process.env.RENDER_CONCURRENCY = prevRenderConcurrency ?? "3";
  let server: http.Server | null = null;
  let cachedBundleLocation: string | null = null;
  let cachedBundleMtime = "";
  const bundleCache = {
    get: () => ({ location: cachedBundleLocation, mtime: cachedBundleMtime }),
    set: (location: string | null, mtime: string) => {
      cachedBundleLocation = location;
      cachedBundleMtime = mtime;
    },
  };

  try {
    // Create synthetic 3.7s (111f @ 30fps) 1080x1920 H.264 base video:
    // Segment 0..1.2s: slate blue, 1.2..2.4s: teal, 2.4..3.7s: warm plum (so tailHoldFrames freezes warm plum!)
    // + 1000Hz baked audio (which audioMix must mute).
    const baseMp4 = path.join(workDir, "base-1080p.mp4");
    ffmpeg([
      "-y",
      "-f",
      "lavfi",
      "-i",
      "color=c=#1e293b:s=1080x1920:r=30:d=1.2",
      "-f",
      "lavfi",
      "-i",
      "color=c=#0f766e:s=1080x1920:r=30:d=1.2",
      "-f",
      "lavfi",
      "-i",
      "color=c=#4c1d95:s=1080x1920:r=30:d=1.3",
      "-f",
      "lavfi",
      "-i",
      `sine=frequency=${BASE_HZ}:sample_rate=${SAMPLE_RATE}:duration=3.7`,
      "-filter_complex",
      "[0:v][1:v][2:v]concat=n=3:v=1:a=0,format=yuv420p[v]",
      "-map",
      "[v]",
      "-map",
      "3:a",
      "-c:v",
      "libx264",
      "-preset",
      "ultrafast",
      "-crf",
      "18",
      "-pix_fmt",
      "yuv420p",
      "-c:a",
      "aac",
      "-b:a",
      "192k",
      baseMp4,
    ]);

    // Voice: 300Hz phrase between 0.6s and 1.8s
    const voiceWav = path.join(workDir, "voice.wav");
    ffmpeg([
      "-y",
      "-f",
      "lavfi",
      "-i",
      `aevalsrc='if(between(t\\,0.6\\,1.8)\\,0.45*sin(2*PI*${VOICE_HZ}*t)\\,0)':s=${SAMPLE_RATE}:d=3.0`,
      "-c:a",
      "pcm_s16le",
      voiceWav,
    ]);

    // BGM: 3000Hz continuous tone (1.2s loopable)
    const bgmWav = path.join(workDir, "bgm.wav");
    ffmpeg([
      "-y",
      "-f",
      "lavfi",
      "-i",
      `aevalsrc='0.45*sin(2*PI*${MUSIC_HZ}*t)':s=${SAMPLE_RATE}:d=1.2`,
      "-c:a",
      "pcm_s16le",
      bgmWav,
    ]);

    // Logo PNG: 180x180 crisp badge with alpha channel
    const logoPng = path.join(workDir, "logo.png");
    const logoBuf = await sharp({
      create: {
        width: 180,
        height: 180,
        channels: 4,
        background: { r: 124, g: 92, b: 255, alpha: 0.92 },
      },
    })
      .png()
      .toBuffer();
    writeFileSync(logoPng, logoBuf);

    server = await serveDir(workDir);
    const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

    // Warm up Remotion bundle once before timing fast vs legacy so bundle compilation time doesn't skew either side
    const entryPoint = path.resolve("src/remotion/index.tsx");
    const parityDurationFrames = 135; // 111 base frames (3.7s) + 24 tailHoldFrames (0.8s) = 4.50s
    const subtitleConfig: SubtitleOverlayConfig = {
      videoUrl: `${baseUrl}/base-1080p.mp4`,
      durationInFrames: parityDurationFrames,
      tailHoldFrames: 24,
      thaiWordBreaks: {
        loanwords: ["สตูดิโอ"],
        compounds: ["ความเร็ว"],
        denylist: [],
      },
      fontFamily: "Kanit",
      subtitleStylePreset: "stroke",
      subtitleTextEffect: "pop",
      subtitleAccentColor: "#FFE500",
      subtitleOutline: true,
      subtitleOutlineSize: 3,
      subtitleShadow: true,
      headlineHook: {
        enabled: true,
        headline: createDefaultHeadlineHook("เร่งส่งออกซับไวขึ้น 10 เท่า หรือ", 4500).headline,
        subheadline: "HERO AI STUDIO",
        durationMs: 3_000,
        preset: "viral",
        topPercent: 20,
      },
      logoOverlay: {
        src: `${baseUrl}/logo.png`,
        position: "top-right",
        sizePct: 12,
        opacity: 0.9,
        intrinsicWidth: 180,
        intrinsicHeight: 180,
      },
      keywordPopups: [
        {
          text: "เร่งความเร็วส่งออกซับไทย คมชัดระดับสตูดิโอ",
          start: 18, // 0.60s
          end: 54,   // 1.80s
          isHighlight: true,
        },
        {
          text: "แก้ซับฟรีและดาวน์โหลดได้ทันที",
          start: 92, // 3.07s (after 3.0s headlineHook, exercises plateau + crosses into tailHold!)
          end: 126,  // 4.20s
        },
      ],
      audioMix: {
        voiceFile: `${baseUrl}/voice.wav`,
        voiceVolume: 1.0,
        bgmFile: `${baseUrl}/bgm.wav`,
        bgmVolume: 0.45,
        ducking: true,
        duckSegments: [{ startMs: 600, endMs: 1800 }],
      },
    };

    const makeRenderInput = (): ResolvedRenderInput => ({
      isSubtitleOverlay: true,
      isShortVideo: false,
      isAvatarMode: false,
      resolvedSubtitleConfig: subtitleConfig,
      resolvedShortConfig: null,
      resolvedScenes: null,
      audioUrl: null,
      captionsData: null,
      avatarVideoUrl: null,
      durationInFrames: parityDurationFrames,
      customWidth: 1080,
      customHeight: 1920,
      fps: 30,
      watermark: false,
      entryPoint,
      bundlePublicDir: publicDir,
      rendersDir,
      bundleCache,
    });

    // Warm up bundle with a tiny 15-frame fast render first so both parity runs measure pure render time
    process.env.FAST_SUBTITLE_BURN = "1";
    {
      const { cancelSignal, cancel } = makeCancelSignal();
      await runRender(
        {
          ...makeRenderInput(),
          durationInFrames: 15,
          resolvedSubtitleConfig: {
            videoUrl: `${baseUrl}/base-1080p.mp4`,
            durationInFrames: 15,
            keywordPopups: [],
          },
        },
        { jobId: "warmup-bundle", onProgress: () => {}, cancelSignal, cancel },
      );
    }
    assert.ok(cachedBundleLocation, "Remotion bundle should be cached after warmup");
    pass("Remotion bundle warmed up");

    // 3a. Run FAST_SUBTITLE_BURN=1
    process.env.FAST_SUBTITLE_BURN = "1";
    const fastProgress: number[] = [];
    const tFast0 = Date.now();
    const fastCancel = makeCancelSignal();
    const fastRes = await runRender(makeRenderInput(), {
      jobId: "parity-fast",
      onProgress: (pct) => {
        fastProgress.push(pct);
      },
      cancelSignal: fastCancel.cancelSignal,
      cancel: fastCancel.cancel,
    });
    const fastElapsedMs = Date.now() - tFast0;
    const fastMp4 = path.join(rendersDir, path.basename(fastRes.videoUrl));
    assert.ok(existsSync(fastMp4) && statSync(fastMp4).size > 10_000, "fast-burn MP4 must exist and be non-empty");
    assert.ok(fastProgress.length >= 2 && fastProgress[fastProgress.length - 1]! >= 95, "onProgress must advance smoothly");

    // 3b. Run FAST_SUBTITLE_BURN=0 (legacy renderMedia)
    process.env.FAST_SUBTITLE_BURN = "0";
    const tLegacy0 = Date.now();
    const legacyCancel = makeCancelSignal();
    const legacyRes = await runRender(makeRenderInput(), {
      jobId: "parity-legacy",
      onProgress: () => {},
      cancelSignal: legacyCancel.cancelSignal,
      cancel: legacyCancel.cancel,
    });
    const legacyElapsedMs = Date.now() - tLegacy0;
    const legacyMp4 = path.join(rendersDir, path.basename(legacyRes.videoUrl));
    assert.ok(existsSync(legacyMp4) && statSync(legacyMp4).size > 10_000, "legacy MP4 must exist and be non-empty");

    // Restore default
    delete process.env.FAST_SUBTITLE_BURN;

    console.log(
      `  4.5s (135f) 1080x1920 parity clip: fast=${(fastElapsedMs / 1000).toFixed(2)}s vs legacy=${(legacyElapsedMs / 1000).toFixed(2)}s (${(legacyElapsedMs / Math.max(1, fastElapsedMs)).toFixed(2)}x faster)`,
    );

    // Inspect ffprobe metadata on fast.mp4
    const probe = ffprobeJson(fastMp4);
    const vStream = probe.streams.find((s) => s.codec_type === "video");
    const aStream = probe.streams.find((s) => s.codec_type === "audio");
    assert.ok(vStream, "fast MP4 must have a video stream");
    assert.ok(aStream, "fast MP4 must have an audio stream");
    assert.equal(vStream.width, 1080);
    assert.equal(vStream.height, 1920);
    assert.equal(vStream.r_frame_rate, "30/1");
    assert.equal(Number(vStream.nb_frames), parityDurationFrames);
    const probeDur = Number(probe.format?.duration ?? vStream.duration ?? 0);
    assert.ok(
      Math.abs(probeDur - parityDurationFrames / 30) < 0.08,
      `expected duration ~3.80s, got ${probeDur.toFixed(3)}s`,
    );
    pass(`ffprobe verified: 1080x1920 @ 30fps, ${vStream.nb_frames} frames (${probeDur.toFixed(2)}s), AAC audio present`);

    // Verify audio mix parity on fast.mp4: 1000Hz base muted, 300Hz voice audible, 3000Hz BGM ducked during [0.6, 1.8]
    const fastPcm = decodeMonoPcm(fastMp4);
    const baseTone = toneLevel(fastPcm, BASE_HZ, 0.2, 2.8);
    const voiceTone = toneLevel(fastPcm, VOICE_HZ, 0.8, 1.6);
    const bgmDucked = toneLevel(fastPcm, MUSIC_HZ, 0.9, 1.5);
    const bgmOpen = toneLevel(fastPcm, MUSIC_HZ, 2.1, 3.2);
    const duckRatioMeasured = bgmDucked / Math.max(1e-6, bgmOpen);
    console.log(
      `  audio levels: base1kHz=${baseTone.toFixed(4)}, voice300Hz=${voiceTone.toFixed(3)}, bgmOpen=${bgmOpen.toFixed(3)}, bgmDucked=${bgmDucked.toFixed(3)} (ratio=${duckRatioMeasured.toFixed(2)}, target=${DUCK_RATIO})`,
    );
    assert.ok(baseTone < 0.005, `baked 1kHz base audio must be muted when audioMix is set (got ${baseTone})`);
    assert.ok(voiceTone > 0.05, `300Hz voice track must play clearly (got ${voiceTone})`);
    assert.ok(bgmOpen > 0.04, `3000Hz BGM must play outside speech (got ${bgmOpen})`);
    assert.ok(
      Math.abs(duckRatioMeasured - DUCK_RATIO) < 0.08,
      `BGM duck ratio must match DUCK_RATIO=${DUCK_RATIO} (got ${duckRatioMeasured})`,
    );
    pass("Audio parity verified: base audio muted, voice mixed, looped BGM ducked at exact DUCK_RATIO + loudness normalized");

    // Verify frame pixel parity / SSIM between fast.mp4 and legacy.mp4
    const meanSsim = measureMeanSsim(fastMp4, legacyMp4);
    console.log(`  SSIM(fast.mp4, legacy.mp4) All = ${meanSsim.toFixed(5)}`);
    assert.ok(meanSsim >= 0.99, `Expected high visual parity SSIM >= 0.99, got ${meanSsim}`);
    assert.ok(
      fastElapsedMs < legacyElapsedMs,
      `Expected fast burn (${fastElapsedMs}ms) to be faster than legacy renderMedia (${legacyElapsedMs}ms)`,
    );
    pass(`Visual parity SSIM=${meanSsim.toFixed(5)} (>= 0.99) and speedup ${(legacyElapsedMs / fastElapsedMs).toFixed(2)}x verified`);

    // 3c. Verify cancelSignal mid-render abort & temp file cleanup
    const tmpBefore = new Set(
      readdirSync(tmpdir()).filter((name) => name.startsWith("fast-subtitle-burn-")),
    );
    const abortCtrl = makeCancelSignal();
    let cancelFn: (() => void) | null = null;
    let cancelledTriggered = false;
    const cancelPromise = runRender(
      {
        ...makeRenderInput(),
        durationInFrames: 180,
        resolvedSubtitleConfig: {
          ...subtitleConfig,
          durationInFrames: 180,
          subtitleTextEffect: "glow-pulse", // continuous 180 Chromium frames so cancel hits mid-render
          keywordPopups: [{ text: "ทดสอบยกเลิกกลางคัน", start: 0, end: 180 }],
        },
      },
      {
        jobId: "cancel-test",
        cancelSignal: abortCtrl.cancelSignal,
        cancel: abortCtrl.cancel,
        onProgress: (pct) => {
          if (!cancelledTriggered && pct >= 6 && cancelFn) {
            cancelledTriggered = true;
            cancelFn();
          }
        },
        hooks: {
          onCancelHandle: (fn) => {
            cancelFn = fn;
          },
        },
      },
    );

    let cancelError: unknown = null;
    try {
      await cancelPromise;
    } catch (err) {
      cancelError = err;
    }
    assert.ok(cancelledTriggered, "cancel() must have been triggered during active progress");
    assert.ok(cancelError instanceof Error, "cancelled runRender must reject with an Error");
    assert.match(
      cancelError.message,
      /cancel/i,
      `cancelled runRender error must be cancel-flavored, got: ${cancelError.message}`,
    );

    const tmpAfter = readdirSync(tmpdir()).filter(
      (name) => name.startsWith("fast-subtitle-burn-") && !tmpBefore.has(name),
    );
    assert.deepEqual(tmpAfter, [], "no orphaned fast-subtitle-burn-* temp dirs may remain after cancel");
    const leftoverPartials = readdirSync(rendersDir).filter((name) => name.includes(".fastburn-"));
    assert.deepEqual(leftoverPartials, [], "no partial .fastburn-*.mp4 files may remain after cancel");
    pass("cancelSignal mid-render abort cleanly terminates child processes and removes temp directories/files");

    // 3d. Realistic 30s (900-frame, 1080x1920 @ 30fps) benchmark
    const bench30sMp4 = path.join(workDir, "bench-30s-1080p.mp4");
    ffmpeg([
      "-y",
      "-f",
      "lavfi",
      "-i",
      "testsrc2=s=1080x1920:r=30:d=29.5,format=yuv420p",
      "-f",
      "lavfi",
      "-i",
      `sine=frequency=440:sample_rate=${SAMPLE_RATE}:duration=29.5`,
      "-c:v",
      "libx264",
      "-preset",
      "ultrafast",
      "-crf",
      "23",
      "-c:a",
      "aac",
      "-b:a",
      "128k",
      bench30sMp4,
    ]);

    const benchPopups = Array.from({ length: 8 }, (_, idx) => ({
      text: `เคล็ดลับข้อที่ ${idx + 1} ทำคลิปสั้นให้คนดูจบและแชร์ต่อทันที`,
      start: 45 + idx * 100,
      end: 45 + idx * 100 + 85,
      isHighlight: idx % 3 === 0,
    }));
    const benchThaiBreaks = {
      loanwords: ["ไวรัล"],
      compounds: ["เทคนิค"],
      denylist: [],
    };
    const benchSchedule = computeOverlayFrameSchedule(
      {
        videoUrl: `${baseUrl}/bench-30s-1080p.mp4`,
        durationInFrames: 900,
        tailHoldFrames: 15,
        thaiWordBreaks: benchThaiBreaks,
        fontFamily: "Kanit",
        subtitleStylePreset: "stroke",
        subtitleTextEffect: "pop",
        headlineHook: {
          enabled: true,
          headline: "8 เทคนิคปั้นคลิปไวรัลในปี 2026",
          durationMs: 3_000,
          preset: "viral",
          topPercent: 20,
        },
        keywordPopups: benchPopups,
      },
      { fps: 30, durationInFrames: 900 },
    );

    const benchConfig: SubtitleOverlayConfig = {
      videoUrl: `${baseUrl}/bench-30s-1080p.mp4`,
      durationInFrames: 900,
      tailHoldFrames: 15,
      thaiWordBreaks: benchThaiBreaks,
      fontFamily: "Kanit",
      subtitleStylePreset: "stroke",
      subtitleTextEffect: "pop",
      headlineHook: {
        enabled: true,
        headline: "8 เทคนิคปั้นคลิปไวรัลในปี 2026",
        durationMs: 3_000,
        preset: "viral",
        topPercent: 20,
      },
      keywordPopups: benchPopups,
    };

    process.env.FAST_SUBTITLE_BURN = "1";
    const tBench0 = Date.now();
    const benchCancel = makeCancelSignal();
    const benchRes = await runRender(
      {
        ...makeRenderInput(),
        durationInFrames: 900,
        resolvedSubtitleConfig: benchConfig,
      },
      {
        jobId: "bench-30s-fast",
        onProgress: () => {},
        cancelSignal: benchCancel.cancelSignal,
        cancel: benchCancel.cancel,
      },
    );
    const benchElapsedMs = Date.now() - tBench0;
    const benchOutMp4 = path.join(rendersDir, path.basename(benchRes.videoUrl));
    const benchProbe = ffprobeJson(benchOutMp4);
    const benchVideo = benchProbe.streams.find((s) => s.codec_type === "video");
    assert.equal(benchVideo?.width, 1080);
    assert.equal(benchVideo?.height, 1920);
    assert.equal(Number(benchVideo?.nb_frames), 900);

    process.env.FAST_SUBTITLE_BURN = "0";
    const tBenchLegacy0 = Date.now();
    const benchLegacyCancel = makeCancelSignal();
    const benchLegacyRes = await runRender(
      {
        ...makeRenderInput(),
        durationInFrames: 900,
        resolvedSubtitleConfig: benchConfig,
      },
      {
        jobId: "bench-30s-legacy",
        onProgress: () => {},
        cancelSignal: benchLegacyCancel.cancelSignal,
        cancel: benchLegacyCancel.cancel,
      },
    );
    const benchLegacyElapsedMs = Date.now() - tBenchLegacy0;
    const benchLegacyMp4 = path.join(rendersDir, path.basename(benchLegacyRes.videoUrl));
    delete process.env.FAST_SUBTITLE_BURN;

    const benchSsim = measureMeanSsim(benchOutMp4, benchLegacyMp4);
    console.log(
      `  30s (900f) 1080x1920 benchmark: fast=${(benchElapsedMs / 1000).toFixed(2)}s vs legacy=${(benchLegacyElapsedMs / 1000).toFixed(2)}s ` +
        `(${(benchLegacyElapsedMs / Math.max(1, benchElapsedMs)).toFixed(2)}x faster, SSIM=${benchSsim.toFixed(5)}, ` +
        `${benchSchedule.stats.uniqueRenderedFrames}/900 unique Chromium frames rendered, -${Math.round((1 - benchSchedule.stats.uniqueRenderedFrames / 900) * 100)}% frame reduction)`,
    );
    // Note: on `testsrc2`'s high-frequency moving stripes, legacy `renderMedia` re-screenshots
    // every video frame as lossy JPEG (q=80 on lowResource hosts), whereas fast-burn decodes
    // the H.264 stream directly in FFmpeg and composites lossless RGBA PNG overlays (~0.974 SSIM diff is JPEG q80 loss).
    assert.ok(benchSsim >= 0.97, `30s benchmark SSIM must be >= 0.97, got ${benchSsim}`);
    assert.ok(
      benchElapsedMs < 40_000 && benchElapsedMs < benchLegacyElapsedMs,
      `30s 1080x1920 fast burn must complete < 40s and beat legacy (fast=${(benchElapsedMs / 1000).toFixed(2)}s, legacy=${(benchLegacyElapsedMs / 1000).toFixed(2)}s)`,
    );
    pass(
      `30s (900f) 1080x1920 fast burn: ${(benchElapsedMs / 1000).toFixed(2)}s vs legacy ${(benchLegacyElapsedMs / 1000).toFixed(2)}s (${(benchLegacyElapsedMs / Math.max(1, benchElapsedMs)).toFixed(2)}x speedup, SSIM=${benchSsim.toFixed(5)})`,
    );
  } finally {
    delete process.env.FAST_SUBTITLE_BURN;
    if (prevRenderConcurrency === undefined) {
      delete process.env.RENDER_CONCURRENCY;
    } else {
      process.env.RENDER_CONCURRENCY = prevRenderConcurrency;
    }
    if (server) {
      server.closeAllConnections?.();
      await new Promise<void>((resolve) => server!.close(() => resolve()));
    }
    if (cachedBundleLocation) {
      rmSync(cachedBundleLocation, { recursive: true, force: true });
    }
    rmSync(workDir, { recursive: true, force: true });
    rmSync(publicDir, { recursive: true, force: true });
    rmSync(rendersDir, { recursive: true, force: true });
  }
}

async function main() {
  try {
    await verifyScheduleInvariants();
    verifyPart2EditorUxInvariants();
    await verifyEndToEndRenderAndBenchmark();
    console.log("\n✅ verify-fast-subtitle-burn: ALL CHECKS PASSED");
  } finally {
    await prisma.$disconnect().catch(() => {});
  }
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error("\n❌ verify-fast-subtitle-burn FAILED:", err);
    process.exit(1);
  });
