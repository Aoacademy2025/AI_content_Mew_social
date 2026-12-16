#!/usr/bin/env tsx
/**
 * HERO-198 regression verifier:
 * 1. `resolveFastBrollEncodeConfig` returns bounded concurrency=2 + threads=2 on 4-vCPU
 *    hosts, supports instant rollback via `FAST_BROLL_ENCODE_CONCURRENCY=1`, and clamps bounds.
 * 2. Real FFmpeg `renderFastBrollComposition` with `FAST_BROLL_ENCODE_CONCURRENCY=2`
 *    vs `=1` on a 4-window clip (with 2 windows sharing an identical cache key):
 *    - Produces byte-identical decoded video & audio streams (SHA-256 match).
 *    - Deduplicates in-flight identical cache keys (`encodedWindows === 3, cachedWindows === 1`,
 *      never double-encoding the repeated cache key).
 *    - Returns valid non-negative `stageTimingsMs: { segments, audio, stitch }`.
 * 3. `run-render.ts`, `scripts/render-worker.ts`, and `src/app/api/videos/render/route.ts`
 *    forward `fastBrollSegmentsMs`, `fastBrollAudioMs`, `fastBrollStitchMs` into `render_server_done`.
 * 4. `src/app/api/heygen/composite/route.ts` uses input-seeking `-ss` before `-i` + `-threads 0`
 *    for bookend slices and emits Zero-PII `avatar_composite_done` sub-stage telemetry, and
 *    FFmpeg input-seeking produces exact duration & frame count on a real test video.
 */

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { getFfmpegPath } from "../src/lib/ffmpeg-path";
import {
  renderFastBrollComposition,
  resolveFastBrollEncodeConfig,
} from "../src/lib/render/fast-broll-compositor";
import type { ShortVideoConfig } from "../src/remotion/types";

function decodedStreamSha256(ffmpeg: string, mp4Path: string, mapSpec: "0:v:0" | "0:a:0", fmt: "rawvideo" | "s16le"): string {
  const buf = execFileSync(
    ffmpeg,
    ["-hide_banner", "-loglevel", "error", "-i", mp4Path, "-map", mapSpec, "-f", fmt, "-"],
    { maxBuffer: 256 * 1024 * 1024 },
  );
  return createHash("sha256").update(buf).digest("hex");
}

async function main() {
  console.log("[1] resolveFastBrollEncodeConfig defaults, bounds, and rollback");
  {
    assert.deepEqual(resolveFastBrollEncodeConfig({}, 4), { concurrency: 2, threads: 2 });
    assert.deepEqual(resolveFastBrollEncodeConfig({}, 8), { concurrency: 2, threads: 4 });
    assert.deepEqual(resolveFastBrollEncodeConfig({ FAST_BROLL_ENCODE_CONCURRENCY: "1" }, 4), {
      concurrency: 1,
      threads: null,
    });
    assert.deepEqual(resolveFastBrollEncodeConfig({ FAST_BROLL_ENCODE_CONCURRENCY: "99" }, 4), {
      concurrency: 4,
      threads: 1,
    });
    assert.deepEqual(
      resolveFastBrollEncodeConfig({ FAST_BROLL_ENCODE_CONCURRENCY: "2", FAST_BROLL_ENCODE_THREADS: "3" }, 4),
      { concurrency: 2, threads: 3 },
    );
  }

  const ffmpeg = getFfmpegPath();
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "verify-hero-198-"));
  const rendersDir = path.join(tmpDir, "renders");
  const cacheSeq = path.join(tmpDir, "cache-seq");
  const cachePar = path.join(tmpDir, "cache-par");
  fs.mkdirSync(rendersDir, { recursive: true });

  try {
    console.log("[2] Generating real FFmpeg fixtures (3 distinct clips + 4s voice WAV)");
    const clipA = path.join(rendersDir, "clip-a.mp4");
    const clipB = path.join(rendersDir, "clip-b.mp4");
    const clipC = path.join(rendersDir, "clip-c.mp4");
    const voiceWav = path.join(rendersDir, "voice.wav");

    for (const [dest, color] of [
      [clipA, "red"],
      [clipB, "blue"],
      [clipC, "green"],
    ] as const) {
      execFileSync(ffmpeg, [
        "-hide_banner", "-loglevel", "error", "-y",
        "-f", "lavfi", "-i", `color=c=${color}:s=360x640:r=30:d=3`,
        "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p",
        dest,
      ]);
    }
    execFileSync(ffmpeg, [
      "-hide_banner", "-loglevel", "error", "-y",
      "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000:duration=4",
      voiceWav,
    ]);

    // 4 windows of 1.0s each, hard cuts (`brollTransition: "cut"`), kenBurns=false so
    // windows 0 and 2 share the exact same clipA + duration + kbDir=0 cache key!
    const cfg: ShortVideoConfig = {
      voiceFile: "/api/renders/voice.wav",
      voiceVolume: 1,
      durationInFrames: 120,
      kenBurns: false,
      brollTransition: "cut",
      keywordPopups: [],
      bgVideos: [
        { src: "/api/renders/clip-a.mp4", start: 0, end: 1, clipOffset: 0, clipDuration: 3, provider: "pexels" },
        { src: "/api/renders/clip-b.mp4", start: 1, end: 2, clipOffset: 0, clipDuration: 3, provider: "pexels" },
        { src: "/api/renders/clip-a.mp4", start: 2, end: 3, clipOffset: 0, clipDuration: 3, provider: "pexels" },
        { src: "/api/renders/clip-c.mp4", start: 3, end: 4, clipOffset: 0, clipDuration: 3, provider: "pexels" },
      ],
    };

    console.log("[3] Comparing FAST_BROLL_ENCODE_CONCURRENCY=1 vs =2 (in-flight dedupe + byte-identical streams)");
    const outSeq = path.join(rendersDir, "out-seq.mp4");
    const outPar = path.join(rendersDir, "out-par.mp4");

    const seqRes = await renderFastBrollComposition({
      jobId: "hero-198-seq",
      cfg,
      rendersDir,
      outputLocation: outSeq,
      width: 360,
      height: 640,
      fps: 30,
      durationInFrames: 120,
      env: { ...process.env, FAST_BROLL_CACHE_DIR: cacheSeq, FAST_BROLL_ENCODE_CONCURRENCY: "1" },
    });
    const parRes = await renderFastBrollComposition({
      jobId: "hero-198-par",
      cfg,
      rendersDir,
      outputLocation: outPar,
      width: 360,
      height: 640,
      fps: 30,
      durationInFrames: 120,
      env: { ...process.env, FAST_BROLL_CACHE_DIR: cachePar, FAST_BROLL_ENCODE_CONCURRENCY: "2" },
    });

    assert.equal(seqRes.status, "rendered");
    assert.equal(parRes.status, "rendered");
    if (seqRes.status === "rendered" && parRes.status === "rendered") {
      assert.equal(seqRes.encodedWindows, 3, `seq encodedWindows=${seqRes.encodedWindows}`);
      assert.equal(seqRes.cachedWindows, 1, `seq cachedWindows=${seqRes.cachedWindows}`);
      assert.equal(parRes.encodedWindows, 3, `par encodedWindows=${parRes.encodedWindows} (must dedupe shared cache key)`);
      assert.equal(parRes.cachedWindows, 1, `par cachedWindows=${parRes.cachedWindows}`);
      assert.ok(parRes.stageTimingsMs.segments >= 0 && parRes.stageTimingsMs.audio >= 0 && parRes.stageTimingsMs.stitch >= 0);

      const seqVideoHash = decodedStreamSha256(ffmpeg, outSeq, "0:v:0", "rawvideo");
      const parVideoHash = decodedStreamSha256(ffmpeg, outPar, "0:v:0", "rawvideo");
      const seqAudioHash = decodedStreamSha256(ffmpeg, outSeq, "0:a:0", "s16le");
      const parAudioHash = decodedStreamSha256(ffmpeg, outPar, "0:a:0", "s16le");
      assert.equal(parVideoHash, seqVideoHash, "parallel fast-broll decoded video frames must match sequential");
      assert.equal(parAudioHash, seqAudioHash, "parallel fast-broll decoded audio samples must match sequential");
    }

    console.log("[4] Verifying input-seeking (-ss before -i) frame accuracy for bookend mid slice");
    {
      const midSlice = path.join(tmpDir, "mid-slice.mp4");
      execFileSync(ffmpeg, [
        "-hide_banner", "-loglevel", "error", "-y",
        "-ss", "1", "-i", outPar, "-t", "2",
        "-c:v", "libx264", "-preset", "veryfast", "-crf", "18",
        "-threads", "0", "-an", "-pix_fmt", "yuv420p",
        midSlice,
      ]);
      const rawFrames = execFileSync(
        ffmpeg,
        ["-hide_banner", "-loglevel", "error", "-i", midSlice, "-f", "rawvideo", "-"],
        { maxBuffer: 64 * 1024 * 1024 },
      );
      const frameBytes = 360 * 640 * 1.5; // yuv420p
      assert.equal(rawFrames.length / frameBytes, 60, "input-seeked 2.0s slice at 30fps must yield exactly 60 frames");
    }

    console.log("[5] Verifying sub-stage telemetry wiring across render & composite");
    {
      const runRenderSrc = fs.readFileSync("src/lib/render/run-render.ts", "utf8");
      const workerSrc = fs.readFileSync("scripts/render-worker.ts", "utf8");
      const routeSrc = fs.readFileSync("src/app/api/videos/render/route.ts", "utf8");
      const compositeSrc = fs.readFileSync("src/app/api/heygen/composite/route.ts", "utf8");

      for (const field of ["fastBrollSegmentsMs", "fastBrollAudioMs", "fastBrollStitchMs"]) {
        assert.ok(runRenderSrc.includes(field), `run-render.ts missing ${field}`);
        assert.ok(workerSrc.includes(field), `render-worker.ts missing ${field}`);
        assert.ok(routeSrc.includes(field), `render/route.ts missing ${field}`);
      }
      assert.ok(
        compositeSrc.includes('"-ss", String(midStart), "-i", bgPath'),
        "applyBookendSegmented must use fast input-seek (-ss before -i) for bgMidPath",
      );
      assert.ok(
        compositeSrc.includes('name: "avatar_composite_done"'),
        "composite/route.ts must emit Zero-PII avatar_composite_done sub-stage telemetry",
      );
    }

    console.log("\nALL HERO-198 CHECKS PASSED!");
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
