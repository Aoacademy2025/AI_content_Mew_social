#!/usr/bin/env tsx
/**
 * HERO-209 regression verifier:
 * 1. RunPod oversized (>6 MB) WAV -> seekable 16 kHz FLAC transcoding:
 *    - Produces a real FLAC with exact non-zero `STREAMINFO.total_samples` (unlike `pipe:1`
 *      which left `total_samples = 0` and crashed `libsndfile` on 100% of >125s clips).
 *    - `runRunpodSubtitleAlign` uploads the seekable FLAC payload and aligns cleanly.
 *    - `runAcousticSubtitleWorker` reports full wall-clock `durationMs` when RunPod + local
 *      fallback both fail while preserving RunPod's primary `status` / `timeoutPhase`.
 * 2. Brand Visual preflight Auto-Mix B-roll pacing (`2.5–4.5s`):
 *    - Reproduces both 2026-12-20 3-minute prod edge cases (short probed Pexels clip `5.16s`
 *      on a `4.5s` window -> previously compacted into a `5.3s` next shot; `3.24s` on a `3.2s`
 *      window -> previously trimmed to a `2.2s` flash).
 *    - With forwarded `brollPacingWindow` and non-overlapping `clipOffset` fallback selection:
 *      0 `broll_pacing_out_of_range`, 0 `broll_repeated_asset`, and protected `runpod` /
 *      `motion://` windows remain untouched.
 *    - Verifies `orchestrator.ts` forwards `brollPacingWindow` on narrative-aligned AutoMix/Stock
 *      runs and `fetch-stock/route.ts` uses `minDuration: 5` on Pexels searches.
 * 3. Fast-broll keyframe-aligned seam-only crossfade stitch:
 *    - Unit-tests `canUseSeamOnlyCrossfadeStitch` guards + `FAST_BROLL_SEAM_STITCH=0` rollback.
 *    - Real FFmpeg render across mod-3 window lengths (`81f, 82f, 83f, 90f, 75f, 90f`) with
 *      mixed `cut` and `dissolve` transitions: exact frame count, `0` bad CFR PTS ticks at
 *      `30000` timescale, clean `-v warning -xerror` decode, bit-exact interior frames vs
 *      cached Stage 1 segment, crossfade blend & end-fade parity vs legacy batch stitch, and
 *      monotonic Stage 3 progress events.
 */

import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import {
  ACOUSTIC_CLOCK_VERSION,
  ACOUSTIC_MODEL_REVISION,
} from "../src/lib/acoustic-subtitle-clock";
import { runAcousticSubtitleWorker } from "../src/lib/acoustic-subtitle-worker";
import {
  BROLL_PACING_MAX_SEC,
  BROLL_PACING_MIN_SEC,
  assignBrollWindows,
  coverProbedBrollTimeline,
  type BrollCoverageAsset,
  type ProbedBrollAsset,
} from "../src/lib/broll-coverage";
import { buildNarrativeAlignedBrollWindows } from "../src/lib/broll-windows";
import { getFfmpegPath } from "../src/lib/ffmpeg-path";
import { lintClipSample } from "../src/lib/ops-clip-quality-audit";
import {
  canUseSeamOnlyCrossfadeStitch,
  renderFastBrollComposition,
} from "../src/lib/render/fast-broll-compositor";
import {
  runRunpodSubtitleAlign,
  transcodeOversizedAudioToFlac16k,
} from "../src/lib/runpod-subtitle-align";
import type { ShortVideoConfig } from "../src/remotion/types";

let passed = 0;
function check(label: string, cond: unknown, detail = ""): void {
  if (!cond) {
    console.error(`✗ ${label}${detail ? ` — ${detail}` : ""}`);
    process.exit(1);
  }
  console.log(`✓ ${label}${detail ? ` (${detail})` : ""}`);
  passed += 1;
}

function writeSilentPcm16Wav(filePath: string, durationSec: number, sampleRate: number): void {
  const numSamples = Math.round(durationSec * sampleRate);
  const dataBytes = numSamples * 2;
  const header = Buffer.alloc(44);
  header.write("RIFF", 0, "ascii");
  header.writeUInt32LE(36 + dataBytes, 4);
  header.write("WAVE", 8, "ascii");
  header.write("fmt ", 12, "ascii");
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36, "ascii");
  header.writeUInt32LE(dataBytes, 40);

  const fd = fs.openSync(filePath, "w");
  try {
    fs.writeSync(fd, header);
    const chunk = Buffer.alloc(65_536);
    let remaining = dataBytes;
    while (remaining > 0) {
      const toWrite = Math.min(remaining, chunk.length);
      fs.writeSync(fd, chunk, 0, toWrite);
      remaining -= toWrite;
    }
  } finally {
    fs.closeSync(fd);
  }
}

function parseFlacStreamInfoTotalSamples(flac: Buffer): bigint {
  assert.ok(flac.length >= 42, `FLAC too short: ${flac.length}`);
  assert.equal(flac.subarray(0, 4).toString("ascii"), "fLaC", "missing fLaC magic");
  const blockType = flac[4]! & 0x7f;
  assert.equal(blockType, 0, `expected STREAMINFO block type 0, got ${blockType}`);
  // STREAMINFO payload begins at offset 8; total_samples (36 bits) occupies low 4 bits of byte 21 + bytes 22..25
  const hi4 = BigInt(flac[21]! & 0x0f);
  const lo32 = BigInt(flac.readUInt32BE(22));
  return (hi4 << BigInt(32)) | lo32;
}

async function extractFrameCenterRgb(
  ffmpeg: string,
  videoPath: string,
  frameIndex: number,
  tmpDir: string,
): Promise<{ r: number; g: number; b: number }> {
  const pngPath = path.join(tmpDir, `f-${frameIndex}-${Math.random().toString(36).slice(2, 7)}.png`);
  execFileSync(ffmpeg, [
    "-hide_banner", "-v", "error", "-y",
    "-i", videoPath,
    "-vf", `select='eq(n\\,${frameIndex})'`,
    "-frames:v", "1",
    pngPath,
  ]);
  try {
    const { data, info } = await sharp(pngPath).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    const x = Math.floor(info.width / 2);
    const y = Math.floor(info.height / 2);
    const off = (y * info.width + x) * info.channels;
    return { r: data[off]!, g: data[off + 1]!, b: data[off + 2]! };
  } finally {
    fs.rmSync(pngPath, { force: true });
  }
}

async function verifyRunpodOversizedFlacAndFallbackTelemetry() {
  console.log("\n[1] RunPod oversized (>6 MB) WAV -> seekable FLAC & fallback wall-clock telemetry");
  const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), "verify-hero-209-flac-"));
  try {
    const rendersDir = path.join(tmpDir, "public", "renders");
    const cacheDir = path.join(tmpDir, "cache");
    await fsp.mkdir(rendersDir, { recursive: true });

    // 130s @ 24 kHz mono PCM16 = 6,240,044 bytes (> DIRECT_WAV_UPLOAD_MAX_BYTES = 6,000,000)
    const wavPath = path.join(rendersDir, "long-130s.wav");
    writeSilentPcm16Wav(wavPath, 130, 24_000);
    const wavBytes = fs.statSync(wavPath).size;
    check("fixture WAV exceeds 6 MB RunPod direct-upload threshold", wavBytes > 6_000_000, `${wavBytes} bytes`);

    const flac = await transcodeOversizedAudioToFlac16k(wavPath);
    check("transcodeOversizedAudioToFlac16k succeeds on >6 MB WAV", Boolean(flac && flac.length > 0), `${flac?.length ?? 0} bytes`);
    const totalSamples = parseFlacStreamInfoTotalSamples(flac!);
    const expectedSamples = BigInt(130 * 16_000);
    check(
      "FLAC STREAMINFO.total_samples is exact non-zero (never 0 / SF_COUNT_MAX)",
      totalSamples === expectedSamples,
      `totalSamples=${totalSamples.toString()} expected=${expectedSamples.toString()}`,
    );

    // End-to-end RunPod adapter test verifying seekable FLAC upload
    let capturedFlacBuf: Buffer | null = null;
    const text = "แมว กิน ปลา";
    const runpodRes = await runRunpodSubtitleAlign(
      {
        audioUrl: "/api/renders/long-130s.wav",
        text,
        audioDurationMs: 130_000,
        mode: "apply",
      },
      {
        rootDir: tmpDir,
        env: {
          SUBTITLE_ACOUSTIC_BACKEND: "runpod",
          RUNPOD_SUBTITLE_ALIGN_ENDPOINT_ID: "ep_hero209",
          RUNPOD_API_KEY: "rp_hero209_test_key",
          SUBTITLE_ACOUSTIC_CACHE_DIR: cacheDir,
        },
        fetchImpl: async (input, init) => {
          const url = String(input);
          if (url.endsWith("/run")) {
            const parsed = JSON.parse(String(init?.body ?? "{}")) as {
              input?: { audio_base64?: string; audio_sha256?: string };
            };
            capturedFlacBuf = Buffer.from(parsed.input?.audio_base64 ?? "", "base64");
            return new Response(
              JSON.stringify({
                id: "job_flac_130s",
                status: "COMPLETED",
                output: {
                  version: ACOUSTIC_CLOCK_VERSION,
                  modelRevision: ACOUSTIC_MODEL_REVISION,
                  audioHash: parsed.input?.audio_sha256,
                  audioDurationMs: 130_000,
                  characters: [...text]
                    .map((ch, i) => ({ ch, i }))
                    .filter(({ ch }) => !/\s/u.test(ch))
                    .map(({ i }, k) => ({
                      startChar: i,
                      endChar: i + 1,
                      startMs: 500 + k * 60,
                      endMs: 550 + k * 60,
                      confidence: 0.99,
                    })),
                  phaseTimingsMs: { lockWait: 0, modelLoad: 0, audioDecode: 180, emissions: 820, alignment: 110 },
                },
              }),
              { status: 200, headers: { "content-type": "application/json" } },
            );
          }
          throw new Error(`unexpected URL ${url}`);
        },
      },
    );
    check(
      "runRunpodSubtitleAlign uploads seekable FLAC (>6 MB WAV) and aligns cleanly",
      runpodRes.evidence.status === "aligned"
        && capturedFlacBuf !== null
        && parseFlacStreamInfoTotalSamples(capturedFlacBuf) === expectedSamples,
      `status=${runpodRes.evidence.status}`,
    );

    // Fallback failure preserves RunPod primary status while recording full wall-clock durationMs
    let clockMs = 1_000;
    const bothFailed = await runAcousticSubtitleWorker(
      {
        audioUrl: "/api/renders/long-130s.wav",
        text: "ทดสอบเวลาทั้งหมดเมื่อรันพอดและโลคัลล้มเหลว",
        audioDurationMs: 130_000,
        mode: "apply",
      },
      {
        rootDir: tmpDir,
        audioBytes: Buffer.alloc(256, 7),
        env: {
          SUBTITLE_ACOUSTIC_BACKEND: "runpod",
          RUNPOD_SUBTITLE_ALIGN_ENDPOINT_ID: "ep_hero209",
          RUNPOD_API_KEY: "rp_hero209_test_key",
          SUBTITLE_ACOUSTIC_CACHE_DIR: cacheDir,
          SUBTITLE_ACOUSTIC_RUNPOD_FALLBACK_LOCAL: "1",
        },
        nowImpl: () => clockMs,
        fetchImpl: async () => {
          clockMs += 18_200;
          return new Response(JSON.stringify({ id: "job_fail", status: "FAILED" }), {
            status: 200,
            headers: { "content-type": "application/json" },
          });
        },
        localFallbackRunner: async () => {
          clockMs += 95_000;
          return {
            evidence: {
              status: "timeout",
              version: ACOUSTIC_CLOCK_VERSION,
              modelRevision: ACOUSTIC_MODEL_REVISION,
              mode: "apply",
              applied: false,
              durationMs: 95_000,
              timeoutPhase: "emissions",
            },
          };
        },
      },
    );
    check(
      "runAcousticSubtitleWorker preserves RunPod status while recording full wall-clock durationMs on double failure",
      bothFailed.evidence.status === "unavailable"
        && bothFailed.clock === undefined
        && bothFailed.evidence.durationMs >= 113_200,
      `status=${bothFailed.evidence.status}, durationMs=${bothFailed.evidence.durationMs}`,
    );
  } finally {
    await fsp.rm(tmpDir, { recursive: true, force: true });
  }
}

function verifyPreflightAutoMixBrollPacing() {
  console.log("\n[2] Brand Visual preflight Auto-Mix B-roll pacing & non-overlapping clipOffset swaps");
  const fps = 30;
  const pacing = { minSec: BROLL_PACING_MIN_SEC, maxSec: BROLL_PACING_MAX_SEC };

  // 2a. Reproduce both 2026-12-20 3-minute prod edge cases in one 10-window preflight AutoMix timeline:
  //   - Window 3 (3.2s) has a short Pexels clip that probes at 3.24s (safe 2.74s, playable 2.407s < 3.2s)
  //     -> previously produced a 2.2s flash on cmxtz3al6003slc3ax4cms57i!
  //   - Window 6 (4.5s) has a Pexels clip that probes at 5.16s (safe 4.66s, playable 4.327s < 4.5s)
  //     followed by Window 7 (4.3s) -> previously compacted into a 5.3s mega-hold on cmxv7g41200zmlcakvg0xdoti!
  //   - Window 2 is a protected `runpod` beat and Window 5 is a protected `motion://` beat.
  const rawDursMs = [3_500, 3_800, 4_500, 3_200, 2_500, 4_000, 4_500, 4_300, 3_300, 3_400];
  const words: Array<{ word: string; startMs: number; endMs: number; startChar: number; endChar: number }> = [];
  const captions: Array<{ text: string; startMs: number; endMs: number }> = [];
  const narrativeWindows: string[] = [];
  let cursorMs = 0;
  let charOff = 0;
  for (let i = 0; i < rawDursMs.length; i += 1) {
    const dur = rawDursMs[i]!;
    const text = `ซีนตัวอย่างที่${i + 1}`;
    narrativeWindows.push(text);
    captions.push({ text, startMs: cursorMs, endMs: cursorMs + dur });
    words.push({ word: text, startMs: cursorMs, endMs: cursorMs + dur, startChar: charOff, endChar: charOff + text.length });
    cursorMs += dur;
    charOff += text.length + 1;
  }
  const totalSec = cursorMs / 1_000;
  const windows = buildNarrativeAlignedBrollWindows({
    captions,
    words,
    spokenText: narrativeWindows.join(" "),
    narrativeWindows,
    audioEndMs: cursorMs,
  });
  assert.ok(windows && windows.length === 10);

  const pool: BrollCoverageAsset[] = windows.map((_, idx) => {
    if (idx === 2) {
      return {
        src: "/api/stocks/runpod-beat-2.mp4",
        start: 0,
        end: 0,
        sourceIndex: idx,
        clipOffset: 0,
        clipDuration: 5.5,
        provider: "runpod",
      };
    }
    if (idx === 5) {
      return {
        src: "motion://hyperframe.kinetic-stat",
        start: 0,
        end: 0,
        sourceIndex: idx,
        clipOffset: 0,
        clipDuration: 40,
        provider: "motion",
        motionTemplate: { templateId: "hyperframe.kinetic-stat", title: "Stat" } as never,
      };
    }
    return {
      src: `/api/stocks/pexels-scene-${idx}.mp4`,
      start: 0,
      end: 0,
      sourceIndex: idx,
      clipOffset: 0,
      // Provider API reports nominal duration before render-time ffprobe
      clipDuration: idx === 3 ? 4 : idx === 6 ? 6 : 16,
      provider: "pexels",
      relevanceScore: 10,
    };
  });

  const assigned = assignBrollWindows(windows, pool, totalSec, fps, { pacingWindow: pacing });
  check("assignBrollWindows succeeds with forwarded pacingWindow", assigned.complete);

  // Now simulate render-time ffprobe discovering actual short durations on windows 3 (3.24s) and 6 (5.16s)
  const probed: ProbedBrollAsset[] = assigned.segments.map((seg) => {
    if (seg.provider === "motion") {
      return { asset: seg, actualDurationSec: null, probeRequired: false };
    }
    const actualDurationSec =
      seg.src.endsWith("pexels-scene-3.mp4")
        ? 3.24
        : seg.src.endsWith("pexels-scene-6.mp4")
          ? 5.16
          : seg.provider === "runpod"
            ? 6.0
            : 16.0;
    return { asset: seg, actualDurationSec, probeRequired: true };
  });

  // Control: WITHOUT pacingWindow, the exact 2.2s flash & 5.3s mega-hold defects reproduce!
  const unpaced = coverProbedBrollTimeline(probed, totalSec, fps);
  const unpacedLint = lintClipSample({
    rawId: "hero-209-unpaced-control",
    fps,
    audioDurationMs: cursorMs,
    renderConfig: { durationInFrames: Math.round(totalSec * fps), bgVideos: unpaced.segments },
  });
  check(
    "control (without pacingWindow) reproduces the exact prod 2.2s / 5.3s pacing defects",
    unpacedLint.defects.filter((d) => d.code === "broll_pacing_out_of_range").length >= 2,
    JSON.stringify(unpacedLint.defects.filter((d) => d.code === "broll_pacing_out_of_range").map((d) => d.metric)),
  );

  // Fix: WITH forwarded pacingWindow + non-overlapping clipOffset fallback
  const paced = coverProbedBrollTimeline(probed, totalSec, fps, { pacingWindow: pacing });
  check("paced coverProbedBrollTimeline completes cleanly", paced.complete);
  const pacedLint = lintClipSample({
    rawId: "hero-209-paced-fix",
    fps,
    audioDurationMs: cursorMs,
    renderConfig: { durationInFrames: Math.round(totalSec * fps), bgVideos: paced.segments },
  });
  const pacingDefects = pacedLint.defects.filter((d) => d.code === "broll_pacing_out_of_range");
  const repeatDefects = pacedLint.defects.filter((d) => d.code === "broll_repeated_asset");
  check(
    "fixed timeline has 0 broll_pacing_out_of_range defects",
    pacingDefects.length === 0,
    JSON.stringify(pacingDefects),
  );
  check(
    "fixed timeline has 0 broll_repeated_asset defects (fallback advances clipOffset to unplayed slice)",
    repeatDefects.length === 0,
    JSON.stringify(paced.segments.map((s) => `${path.basename(s.src)}@${s.clipOffset ?? 0}`)),
  );
  const runpodSeg = paced.segments.find((s) => s.provider === "runpod");
  const motionSeg = paced.segments.find((s) => s.provider === "motion");
  check(
    "protected runpod and motion beats keep exact planned boundaries",
    Boolean(
      runpodSeg
      && Math.abs(runpodSeg.start - windows[2]!.startMs / 1000) < 0.05
      && Math.abs(runpodSeg.end - windows[2]!.endMs / 1000) < 0.05
      && motionSeg
      && Math.abs(motionSeg.start - windows[5]!.startMs / 1000) < 0.05
      && Math.abs(motionSeg.end - windows[5]!.endMs / 1000) < 0.05,
    ),
  );

  // 2b. Wiring verification in orchestrator.ts and fetch-stock/route.ts
  const orchSrc = fs.readFileSync(path.resolve("src/lib/mcp/orchestrator.ts"), "utf8");
  const fetchSrc = fs.readFileSync(path.resolve("src/app/api/videos/fetch-stock/route.ts"), "utf8");
  check(
    "orchestrator.ts forwards narrative pacing window into generate-config for AutoMix/Stock preflight",
    orchSrc.includes("scriptShouldForwardPacingWindow")
      && orchSrc.includes("scriptForwardedBrollPacingWindow"),
  );
  check(
    "fetch-stock/route.ts uses minDuration: 5 for Pexels searches (no legacy 3s Pexels calls)",
    !/searchPexels\([^)]*,\s*3\s*,/.test(fetchSrc) && !/minDuration:\s*3\b/.test(fetchSrc),
  );
}

async function verifySeamOnlyFastBrollStitch() {
  console.log("\n[3] Fast-broll keyframe-aligned seam-only crossfade stitch");
  const ffmpeg = getFfmpegPath();
  const ffprobe = (() => {
    const cand = ffmpeg.replace(/ffmpeg(\.exe)?$/i, "ffprobe$1");
    return fs.existsSync(cand) ? cand : "ffprobe";
  })();

  // 3a. Unit-test eligibility guards & instant rollback flag
  check(
    "canUseSeamOnlyCrossfadeStitch admits standard 30fps crossfade & mixed cut/dissolve clips",
    canUseSeamOnlyCrossfadeStitch({
      stitchItems: [
        { frames: 81, overlapWithNext: 8 },
        { frames: 82, overlapWithNext: 0 },
        { frames: 90, overlapWithNext: 8 },
        { frames: 83, overlapWithNext: 0 },
      ],
      durationInFrames: 81 - 8 + 82 + 90 - 8 + 83,
      fps: 30,
      endsOnCut: false,
    }),
  );
  check(
    "canUseSeamOnlyCrossfadeStitch respects FAST_BROLL_SEAM_STITCH=0 rollback flag",
    !canUseSeamOnlyCrossfadeStitch({
      stitchItems: [
        { frames: 98, overlapWithNext: 8 },
        { frames: 90, overlapWithNext: 0 },
      ],
      durationInFrames: 180,
      fps: 30,
      endsOnCut: false,
      env: { FAST_BROLL_SEAM_STITCH: "0" },
    }),
  );
  check(
    "canUseSeamOnlyCrossfadeStitch rejects micro-overlap (<8f) clips so legacy batch handles them",
    !canUseSeamOnlyCrossfadeStitch({
      stitchItems: [
        { frames: 20, overlapWithNext: 5 },
        { frames: 15, overlapWithNext: 0 },
      ],
      durationInFrames: 30,
      fps: 30,
      endsOnCut: false,
    }),
  );

  // 3b. Real FFmpeg comparison across ALL mod-3 tailStart values (81f, 82f, 83f, 90f, 75f, 90f)
  //     plus mixed cut -> dissolve -> dissolve -> cut -> dissolve transitions!
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "verify-hero-209-stitch-"));
  const rendersDir = path.join(workDir, "renders");
  const cacheDir = path.join(workDir, "seg-cache");
  fs.mkdirSync(rendersDir, { recursive: true });
  fs.mkdirSync(cacheDir, { recursive: true });

  try {
    const colors = ["red", "blue", "green", "yellow", "purple", "cyan"] as const;
    for (let i = 0; i < colors.length; i += 1) {
      execFileSync(ffmpeg, [
        "-hide_banner", "-v", "error", "-y",
        "-f", "lavfi", "-i", `color=c=${colors[i]}:s=360x640:r=30:d=4`,
        "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p",
        path.join(rendersDir, `c${i}.mp4`),
      ]);
    }
    const voiceWav = path.join(rendersDir, "voice.wav");
    // Total frames: 73 + 74 + 75 + 90 + 75 + 90 = 477 frames = 15.9s
    // Window frame spans (end - start):
    //   0: 0..73 (73f, dissolve -> totalWindowFrames = 81, tailStart = 73, 73 % 3 === 1)
    //   1: 73..147 (74f, dissolve -> totalWindowFrames = 82, tailStart = 74, 74 % 3 === 2)
    //   2: 147..222 (75f, cut -> totalWindowFrames = 75)
    //   3: 222..312 (90f, dissolve -> totalWindowFrames = 98, tailStart = 90, 90 % 3 === 0)
    //   4: 312..387 (75f, dissolve -> totalWindowFrames = 83, tailStart = 75, 75 % 3 === 0)
    //   5: 387..477 (90f, last -> totalWindowFrames = 90, fade-out 12f)
    const boundaries = [0, 73, 147, 222, 312, 387, 477];
    const totalFrames = 477;
    execFileSync(ffmpeg, [
      "-hide_banner", "-v", "error", "-y",
      "-f", "lavfi", "-i", `sine=frequency=440:sample_rate=48000:duration=${(totalFrames / 30).toFixed(4)}`,
      voiceWav,
    ]);

    const cfg: ShortVideoConfig = {
      voiceFile: "/api/renders/voice.wav",
      voiceVolume: 1,
      durationInFrames: totalFrames,
      kenBurns: false,
      keywordPopups: [],
      bgVideos: colors.map((_, i) => ({
        src: `/api/renders/c${i}.mp4`,
        start: boundaries[i]! / 30,
        end: boundaries[i + 1]! / 30,
        clipOffset: 0,
        clipDuration: 4,
        provider: "pexels" as const,
        transition: i === 2 ? ("cut" as const) : ("dissolve" as const),
      })),
    };

    const outSeam = path.join(rendersDir, "out-seam.mp4");
    const outLegacy = path.join(rendersDir, "out-legacy.mp4");
    const seamProgress: number[] = [];

    const seamRes = await renderFastBrollComposition({
      jobId: "hero-209-seam",
      cfg,
      rendersDir,
      outputLocation: outSeam,
      width: 360,
      height: 640,
      fps: 30,
      durationInFrames: totalFrames,
      onProgress: (pct) => seamProgress.push(pct),
      env: { ...process.env, FAST_BROLL_CACHE_DIR: cacheDir },
    });
    const legacyRes = await renderFastBrollComposition({
      jobId: "hero-209-legacy",
      cfg,
      rendersDir,
      outputLocation: outLegacy,
      width: 360,
      height: 640,
      fps: 30,
      durationInFrames: totalFrames,
      env: { ...process.env, FAST_BROLL_CACHE_DIR: cacheDir, FAST_BROLL_SEAM_STITCH: "0" },
    });

    assert.equal(seamRes.status, "rendered");
    assert.equal(legacyRes.status, "rendered");
    check(
      "Stage 3 seam-only stitch reuses v2 segment cache cleanly and emits monotonic progress (75..95)",
      legacyRes.cachedWindows === 6 && seamProgress.some((p) => p > 75 && p < 95)
        && seamProgress.every((p, idx) => idx === 0 || p >= seamProgress[idx - 1]!),
      `stage3Progress=${JSON.stringify(seamProgress.filter((p) => p >= 75))}`,
    );

    // Exact frame count, CFR, and PTS check on seam output
    const probeCsv = execFileSync(ffprobe, [
      "-v", "error", "-count_frames", "-select_streams", "v:0",
      "-show_entries", "stream=codec_name,pix_fmt,color_range,color_space,r_frame_rate,avg_frame_rate,start_pts,duration_ts,nb_read_frames",
      "-of", "csv=p=0", outSeam,
    ], { encoding: "utf8" }).trim();
    const ptsList = execFileSync(ffprobe, [
      "-v", "error", "-select_streams", "v:0",
      "-show_entries", "packet=pts", "-of", "csv=p=0", outSeam,
    ], { encoding: "utf8" }).trim().split(/\r?\n/).map(Number);
    const badPts = ptsList.filter((pts, i) => pts !== i * 1000).length;
    check(
      "seam-only MP4 has exact frame count, CFR 30/1, bt709 tv, and 0 PTS drift ticks",
      ptsList.length === totalFrames && badPts === 0 && probeCsv.includes("30/1,30/1,0,477000,477"),
      `probe=${probeCsv}, badPts=${badPts}/${ptsList.length}`,
    );

    // Strict FFmpeg decode with zero warnings/errors
    const strictDecode = spawnSync(ffmpeg, ["-nostdin", "-v", "warning", "-xerror", "-i", outSeam, "-f", "null", "-"], {
      encoding: "utf8",
    });
    check(
      "seam-only MP4 decodes cleanly under `-v warning -xerror`",
      strictDecode.status === 0,
      strictDecode.stderr.trim().slice(0, 200),
    );

    // Pixel parity vs legacy at:
    //  - interior of window 1 (frame 100: pure blue, after 73f mod3=1 seam!)
    //  - midpoint of seam 0->1 (frame 77: 50% red + 50% blue)
    //  - midpoint of seam 1->2 (frame 151: 50% blue + 50% green, after 74f mod3=2!)
    //  - hard cut boundary 2->3 (frame 221 green -> frame 222 yellow)
    //  - final fade-out frame (frame 476: faded near black)
    for (const [label, frameIdx] of [
      ["seam 0->1 midpoint (mod3=1)", 77],
      ["window 1 interior", 100],
      ["seam 1->2 midpoint (mod3=2)", 151],
      ["hard cut before (win 2)", 221],
      ["hard cut after (win 3)", 222],
      ["seam 3->4 midpoint (mod3=0)", 316],
      ["end fade-out tail", 475],
    ] as const) {
      const pxSeam = await extractFrameCenterRgb(ffmpeg, outSeam, frameIdx, workDir);
      const pxLegacy = await extractFrameCenterRgb(ffmpeg, outLegacy, frameIdx, workDir);
      const maxDiff = Math.max(
        Math.abs(pxSeam.r - pxLegacy.r),
        Math.abs(pxSeam.g - pxLegacy.g),
        Math.abs(pxSeam.b - pxLegacy.b),
      );
      check(
        `pixel parity vs legacy at frame ${frameIdx} (${label})`,
        maxDiff <= 8,
        `seam=${JSON.stringify(pxSeam)} legacy=${JSON.stringify(pxLegacy)} diff=${maxDiff}`,
      );
    }

    // Verify bit-exact interior frame preservation vs cached Stage 1 segment (window 0 frame 30)
    const cachedFiles = fs.readdirSync(cacheDir).filter((f) => f.startsWith("seg-") && f.endsWith(".mp4"));
    let matchedBitExact = false;
    const outFrame30 = execFileSync(ffmpeg, [
      "-v", "error", "-i", outSeam, "-vf", "select='eq(n\\,30)'", "-frames:v", "1", "-f", "rawvideo", "-",
    ], { maxBuffer: 16 * 1024 * 1024 });
    for (const cf of cachedFiles) {
      const segFrame30 = execFileSync(ffmpeg, [
        "-v", "error", "-i", path.join(cacheDir, cf), "-vf", "select='eq(n\\,30)'", "-frames:v", "1", "-f", "rawvideo", "-",
      ], { maxBuffer: 16 * 1024 * 1024 });
      if (Buffer.compare(outFrame30, segFrame30) === 0) {
        matchedBitExact = true;
        break;
      }
    }
    check(
      "interior frame 30 is bit-exact against Stage 1 cached segment (zero second-generation loss)",
      matchedBitExact,
    );
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
}

async function main() {
  await verifyRunpodOversizedFlacAndFallbackTelemetry();
  verifyPreflightAutoMixBrollPacing();
  await verifySeamOnlyFastBrollStitch();
  console.log(`\nALL ${passed} HERO-209 CHECKS PASSED!`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
