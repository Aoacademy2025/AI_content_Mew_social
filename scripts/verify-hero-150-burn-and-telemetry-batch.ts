/**
 * HERO-150 — Verification suite for:
 *  1. Bounded chunked `telemetryEvent` cleanup deletes & dedupe-marker scrubs
 *     (batch size cap, retention boundary preservation, bounded max-batches,
 *     time-budget stop, and live `GET /api/cron/cleanup-videos` route drain).
 *  2. Fast 3-word subtitle burn optimization (`computeBurnRenderPlan` + synthetic
 *     2D `scale`/`translateY`/`opacity` compositing from 1 resting Chromium frame/card):
 *     - Pure-TS `evalSubtitleSpring` matches Remotion's `spring()` to < 1e-12,
 *     - 150-card 2-min (3,600f) `pop` fixture cuts Chromium frames by >90%,
 *     - End-to-end 150-card 2-min `1080×1920` burn benchmark proves concrete wall-clock
 *       speedup, exact frame count (3,600), audio sync, and visual parity (SSIM >= 0.995).
 *
 * Run:
 *   npx tsx scripts/verify-hero-150-burn-and-telemetry-batch.ts
 */
import assert from "node:assert/strict";
import { execSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";

// Point DATABASE_URL at a throwaway SQLite file BEFORE importing Prisma or any route.
const tmpDbDir = fs.mkdtempSync(path.join(os.tmpdir(), "verify-hero-150-db-"));
const tmpDbPath = path.join(tmpDbDir, "hero150.db");
process.env.DATABASE_URL = `file:${tmpDbPath}`;
execSync("npx prisma db push --skip-generate", { stdio: "ignore", env: process.env });

import { makeCancelSignal } from "@remotion/renderer";
import { spring as remotionSpring } from "remotion";
import sharp from "sharp";
import {
  computeBurnRenderPlan,
  computeOverlayFrameSchedule,
  evalSubtitleSpring,
} from "../src/lib/render/burn-overlay-compositor";
import { runRender, type ResolvedRenderInput } from "../src/lib/render/run-render";
import {
  runChunkedIdSweep,
  sweepExpiredTelemetryEvents,
  type TelemetryEventRetentionClient,
} from "../src/lib/telemetry-retention";
import type { SubtitleOverlayConfig } from "../src/remotion/types";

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

async function verifyChunkedTelemetryDeletion() {
  console.log("\n1. Chunked TelemetryEvent Cleanup Deletes (SQLite Writer-Lock Fix)");

  const { prisma } = await import("../src/lib/prisma");
  const { GET } = await import("../src/app/api/cron/cleanup-videos/route");

  const nowMs = Date.now();
  const DAY_MS = 24 * 60 * 60 * 1000;
  const cutoff = new Date(nowMs - 90 * DAY_MS);

  // Seed 1,350 expired ordinary events, 45 expired dedupe markers, 120 recent ordinary events,
  // and 10 recent dedupe markers.
  const expiredOrdinary = Array.from({ length: 1_350 }, (_, i) => ({
    name: "editor_opened",
    category: "product",
    source: "client",
    path: "/video-editor",
    createdAt: new Date(nowMs - (91 + (i % 30)) * DAY_MS - i * 1_000),
  }));
  const expiredDedupe = Array.from({ length: 45 }, (_, i) => ({
    dedupeKey: `exp-marker-${i}`,
    name: "first_pass_visual_exported",
    category: "product",
    source: "server",
    path: "/video-editor",
    properties: JSON.stringify({ project: i }),
    createdAt: new Date(nowMs - (95 + (i % 10)) * DAY_MS),
  }));
  const recentOrdinary = Array.from({ length: 120 }, (_, i) => ({
    name: "editor_opened",
    category: "product",
    source: "client",
    path: "/video-editor",
    createdAt: new Date(nowMs - (1 + (i % 88)) * DAY_MS),
  }));
  const recentDedupe = Array.from({ length: 10 }, (_, i) => ({
    dedupeKey: `fresh-marker-${i}`,
    name: "first_pass_visual_exported",
    category: "product",
    source: "server",
    path: "/video-editor",
    properties: JSON.stringify({ fresh: i }),
    createdAt: new Date(nowMs - (5 + i) * DAY_MS),
  }));

  await prisma.telemetryEvent.createMany({ data: expiredOrdinary });
  await prisma.telemetryEvent.createMany({ data: expiredDedupe });
  await prisma.telemetryEvent.createMany({ data: recentOrdinary });
  await prisma.telemetryEvent.createMany({ data: recentDedupe });

  // 1a. Verify batch size cap, yield calls, and bounded maxBatches stop
  const observedDeleteBatchSizes: number[] = [];
  const observedScrubBatchSizes: number[] = [];
  const observedYields: number[] = [];

  const spiedClient: TelemetryEventRetentionClient = {
    telemetryEvent: {
      findMany: (args) => prisma.telemetryEvent.findMany(args as never),
      updateMany: async (args) => {
        const ids = ((args.where as { id?: { in?: string[] } }).id?.in ?? []) as string[];
        observedScrubBatchSizes.push(ids.length);
        return prisma.telemetryEvent.updateMany(args as never);
      },
      deleteMany: async (args) => {
        const ids = ((args.where as { id?: { in?: string[] } }).id?.in ?? []) as string[];
        observedDeleteBatchSizes.push(ids.length);
        return prisma.telemetryEvent.deleteMany(args as never);
      },
    },
  };

  const firstPass = await sweepExpiredTelemetryEvents(spiedClient, cutoff, {
    batchSize: 200,
    maxBatches: 3,
    yieldMs: 15,
    sleep: async (ms) => {
      observedYields.push(ms);
    },
  });

  assert.equal(firstPass.scrubbed.totalAffected, 45, "all 45 expired dedupe markers scrubbed in pass 1");
  assert.equal(firstPass.scrubbed.batchesRun, 1);
  assert.equal(firstPass.scrubbed.stoppedReason, "exhausted");
  assert.deepEqual(observedScrubBatchSizes, [45]);

  assert.equal(firstPass.deleted.totalAffected, 600, "3 batches x 200 = 600 expired rows deleted");
  assert.equal(firstPass.deleted.batchesRun, 3);
  assert.equal(firstPass.deleted.hasMore, true, "backlog remains after hitting maxBatches");
  assert.equal(firstPass.deleted.stoppedReason, "max_batches");
  assert.deepEqual(observedDeleteBatchSizes, [200, 200, 200], "every delete batch strictly capped at batchSize");
  assert.deepEqual(observedYields, [15, 15], "yields between batches (not after final batch)");
  pass("Chunked sweep enforces batchSize cap (200), yields between batches, and stops cleanly at maxBatches");

  // 1b. Verify time-budget stop on synthetic clock
  let fakeNow = 10_000;
  let syntheticBatches = 0;
  const timeBudgetRes = await runChunkedIdSweep(
    async (limit) => Array.from({ length: limit }, (_, idx) => `id-${syntheticBatches}-${idx}`),
    async (ids) => {
      syntheticBatches += 1;
      fakeNow += 18;
      return ids.length;
    },
    {
      batchSize: 50,
      maxBatches: 100,
      maxDurationMs: 30,
      yieldMs: 5,
      now: () => fakeNow,
      sleep: async (ms) => {
        fakeNow += ms;
      },
    },
  );
  assert.equal(timeBudgetRes.stoppedReason, "time_budget");
  assert.equal(timeBudgetRes.hasMore, true);
  assert.equal(timeBudgetRes.batchesRun, 2, "stops as soon as elapsed >= maxDurationMs");
  pass("runChunkedIdSweep enforces wall-clock maxDurationMs budget");

  // 1c. Drain remaining 750 expired rows through the real GET /api/cron/cleanup-videos route
  const prevCronSecret = process.env.CRON_SECRET;
  process.env.CRON_SECRET = "hero-150-test-secret";
  try {
    const req = new Request("http://127.0.0.1:3000/api/cron/cleanup-videos", {
      headers: { authorization: "Bearer hero-150-test-secret" },
    });
    const res = await GET(req);
    assert.equal(res.status, 200);
    const body = (await res.json()) as {
      telemetryEventsDeleted: number;
      telemetryDedupeMarkersScrubbed: number;
    };
    assert.equal(body.telemetryEventsDeleted, 750, "cron route drains remaining 750 expired ordinary rows");
    assert.equal(body.telemetryDedupeMarkersScrubbed, 0, "already-scrubbed dedupe markers are not re-scrubbed");
  } finally {
    if (prevCronSecret === undefined) delete process.env.CRON_SECRET;
    else process.env.CRON_SECRET = prevCronSecret;
  }

  // Verify retention boundary preservation in SQLite
  const remainingExpiredOrdinary = await prisma.telemetryEvent.count({
    where: { createdAt: { lt: cutoff }, dedupeKey: null },
  });
  const remainingRecentOrdinary = await prisma.telemetryEvent.count({
    where: { createdAt: { gte: cutoff }, dedupeKey: null },
  });
  const remainingExpiredDedupe = await prisma.telemetryEvent.findMany({
    where: { createdAt: { lt: cutoff }, dedupeKey: { not: null } },
  });
  const remainingRecentDedupe = await prisma.telemetryEvent.findMany({
    where: { createdAt: { gte: cutoff }, dedupeKey: { not: null } },
  });

  assert.equal(remainingExpiredOrdinary, 0, "all expired ordinary telemetry rows deleted");
  assert.equal(remainingRecentOrdinary, 120, "all recent ordinary telemetry rows preserved");
  assert.equal(remainingExpiredDedupe.length, 45, "all expired durable dedupe markers preserved");
  assert.ok(
    remainingExpiredDedupe.every((r) => r.properties === null && r.path === null && r.userId === null),
    "expired durable dedupe markers have payload fields scrubbed",
  );
  assert.equal(remainingRecentDedupe.length, 10, "all recent durable dedupe markers preserved");
  assert.ok(
    remainingRecentDedupe.every((r) => r.properties !== null && r.path === "/video-editor"),
    "recent dedupe markers retain their full payload",
  );
  pass("GET /api/cron/cleanup-videos drains expired backlog while preserving retention boundary & dedupe markers");
}

function build150CardPopups(): NonNullable<SubtitleOverlayConfig["keywordPopups"]> {
  const popups: NonNullable<SubtitleOverlayConfig["keywordPopups"]> = [];
  let cur = 12;
  for (let i = 0; i < 150; i += 1) {
    const dur = 16 + ((i * 7) % 15); // 16..30 frames (~23f avg)
    const gap = i % 5 === 4 ? 8 : 0;
    const start = cur;
    const end = Math.min(3580, start + dur);
    if (end <= start) break;
    popups.push({
      text: `คำที่ ${i + 1} ตัวอย่างซับสามคำ`,
      start,
      end,
      color: "#FFFFFF",
      size: 86,
      isHighlight: i % 10 === 0,
      contiguousPrev: i > 0 && gap === 0,
      contiguousNext: i < 149 && i % 5 !== 4,
    });
    cur = end + gap;
  }
  return popups;
}

function verifySpringAndPlanInvariants() {
  console.log("\n2. Spring Curve Exactness & 150-Card Burn Plan Invariants");

  // 2a. Pure-TS evalSubtitleSpring matches Remotion's spring() to < 1e-12
  const springCases = [
    { name: "pop", config: { mass: 0.6, damping: 10, stiffness: 180 }, durationInFrames: 12 },
    { name: "bounce", config: { mass: 0.5, damping: 6, stiffness: 220 }, durationInFrames: 18 },
    { name: "quick", config: { mass: 0.4, damping: 18, stiffness: 400 }, durationInFrames: 6 },
    { name: "slide", config: { mass: 0.7, damping: 14, stiffness: 140 }, durationInFrames: 16 },
  ] as const;

  for (const fps of [30, 60]) {
    for (const c of springCases) {
      for (let f = 0; f <= c.durationInFrames + 3; f += 1) {
        const expected = remotionSpring({
          frame: f,
          fps,
          config: c.config,
          durationInFrames: c.durationInFrames,
        });
        const actual = evalSubtitleSpring(f, fps, c.config, c.durationInFrames);
        const diff = Math.abs(actual - expected);
        assert.ok(
          diff < 1e-12,
          `spring mismatch ${c.name} @ ${fps}fps frame=${f}: actual=${actual} expected=${expected} diff=${diff}`,
        );
      }
    }
  }
  pass("evalSubtitleSpring matches Remotion spring() to < 1e-12 across pop/bounce/quick/slide at 30fps & 60fps");

  // 2b. 150-card 2-min (3,600f) pop fixture frame reduction
  const popups = build150CardPopups();
  const cfg: SubtitleOverlayConfig = {
    videoUrl: "v.mp4",
    durationInFrames: 3600,
    fontFamily: "Kanit",
    subtitleStylePreset: "stroke",
    subtitleTextEffect: "pop",
    keywordPopups: popups,
  };
  const legacySched = computeOverlayFrameSchedule(cfg, { fps: 30, durationInFrames: 3600 });
  const hero150Plan = computeBurnRenderPlan(cfg, {
    width: 1080,
    height: 1920,
    fps: 30,
    durationInFrames: 3600,
  });

  const reductionPct = (1 - hero150Plan.stats.uniqueRenderedFrames / legacySched.stats.uniqueRenderedFrames) * 100;
  console.log(
    `  150-card 2-min pop schedule: HERO-137=${legacySched.stats.uniqueRenderedFrames}/3600 vs HERO-150=${hero150Plan.stats.uniqueRenderedFrames}/3600 Chromium frames (-${reductionPct.toFixed(1)}%, synthCards=${hero150Plan.stats.syntheticCardCount}, synthAnim=${hero150Plan.stats.syntheticAnimFrames})`,
  );
  assert.ok(legacySched.stats.uniqueRenderedFrames > 2_000, "baseline schedule renders >2,000 Chromium frames");
  assert.ok(
    hero150Plan.stats.uniqueRenderedFrames <= popups.length,
    `HERO-150 must render <= 1 Chromium frame per card (got ${hero150Plan.stats.uniqueRenderedFrames} for ${popups.length} cards)`,
  );
  assert.ok(reductionPct >= 90, `Expected >=90% Chromium frame reduction, got ${reductionPct.toFixed(1)}%`);
  pass(`150-card 2-min pop plan cuts Chromium frames by ${reductionPct.toFixed(1)}% (${legacySched.stats.uniqueRenderedFrames} -> ${hero150Plan.stats.uniqueRenderedFrames})`);

  // 2c. Continuous & 3D effects stay direct Chromium (0 synthetic cards)
  for (const effect of ["flip", "glow-pulse", "highlight", "karaoke", "typewriter"] as const) {
    const plan = computeBurnRenderPlan(
      { ...cfg, subtitleTextEffect: effect, keywordPopups: popups.slice(0, 5) },
      { width: 1080, height: 1920, fps: 30, durationInFrames: 300 },
    );
    assert.equal(plan.stats.syntheticCardCount, 0, `effect=${effect} must not use 2D synthetic compositing`);
  }
  pass("Non-2D / continuous effects (flip, glow-pulse, highlight, karaoke, typewriter) remain on direct Chromium rendering");

  // 2d. Headline hook stationary middle plateau deduplication
  const hookOnlyPlan = computeBurnRenderPlan(
    {
      videoUrl: "v.mp4",
      durationInFrames: 90,
      headlineHook: {
        enabled: true,
        headline: "หัวข้อคลิปไวรัล",
        durationMs: 3_000,
        preset: "viral",
        topPercent: 20,
      },
      keywordPopups: [],
    },
    { width: 1080, height: 1920, fps: 30, durationInFrames: 90 },
  );
  assert.ok(
    hookOnlyPlan.stats.uniqueRenderedFrames < 25,
    `headlineHook stationary middle plateau should cut 90 frames down to <25 (got ${hookOnlyPlan.stats.uniqueRenderedFrames})`,
  );
  pass(`headlineHook stationary plateau cuts 90 hook frames down to ${hookOnlyPlan.stats.uniqueRenderedFrames} Chromium frames`);
}

async function verifyEndToEnd150CardBenchmarkAndParity() {
  console.log("\n3. End-to-End 150-Card 2-Min (3,600f, 1080x1920) Burn Speedup & Visual Parity");

  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "verify-hero-150-work-"));
  const rendersDir = fs.mkdtempSync(path.join(os.tmpdir(), "verify-hero-150-renders-"));
  const publicDir = fs.mkdtempSync(path.join(os.tmpdir(), "verify-hero-150-public-"));
  const prevConcurrency = process.env.RENDER_CONCURRENCY;
  const prevFastBurn = process.env.FAST_SUBTITLE_BURN;
  const prevSynth = process.env.FAST_SUBTITLE_SYNTHETIC_ANIM;
  process.env.RENDER_CONCURRENCY = prevConcurrency ?? "3";
  process.env.FAST_SUBTITLE_BURN = "1";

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
    const baseMp4 = path.join(workDir, "base-120s-1080p.mp4");
    ffmpeg([
      "-y",
      "-f",
      "lavfi",
      "-i",
      "color=c=#1e293b:s=1080x1920:r=30:d=120,format=yuv420p",
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=440:sample_rate=48000:duration=120",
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
      baseMp4,
    ]);

    const logoPng = path.join(workDir, "logo.png");
    const logoBuf = await sharp({
      create: {
        width: 160,
        height: 160,
        channels: 4,
        background: { r: 124, g: 92, b: 255, alpha: 0.92 },
      },
    })
      .png()
      .toBuffer();
    fs.writeFileSync(logoPng, logoBuf);

    server = await new Promise<http.Server>((resolve) => {
      const s = http.createServer((req, res) => {
        const name = path.basename(decodeURIComponent(new URL(req.url ?? "/", "http://127.0.0.1").pathname));
        const file = path.join(workDir, name);
        if (!fs.existsSync(file)) {
          res.writeHead(404).end();
          return;
        }
        const stat = fs.statSync(file);
        res.writeHead(200, {
          "Content-Type": name.endsWith(".png") ? "image/png" : "video/mp4",
          "Content-Length": stat.size,
          "Access-Control-Allow-Origin": "*",
        });
        fs.createReadStream(file).pipe(res);
      });
      s.listen(0, "127.0.0.1", () => resolve(s));
    });
    const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

    const popups = build150CardPopups();
    const cfg: SubtitleOverlayConfig = {
      videoUrl: baseMp4,
      durationInFrames: 3600,
      fontFamily: "Kanit",
      subtitleStylePreset: "stroke",
      subtitleTextEffect: "pop",
      subtitleOutline: true,
      subtitleShadow: true,
      logoOverlay: {
        src: `${baseUrl}/logo.png`,
        position: "top-right",
        sizePct: 12,
        opacity: 0.9,
        intrinsicWidth: 160,
        intrinsicHeight: 160,
      },
      keywordPopups: popups,
    };

    const entryPoint = path.resolve("src/remotion/index.tsx");
    const makeInput = (c: SubtitleOverlayConfig, dur: number): ResolvedRenderInput => ({
      isSubtitleOverlay: true,
      isShortVideo: false,
      isAvatarMode: false,
      resolvedSubtitleConfig: c,
      resolvedShortConfig: null,
      resolvedScenes: null,
      audioUrl: null,
      captionsData: null,
      avatarVideoUrl: null,
      durationInFrames: dur,
      customWidth: 1080,
      customHeight: 1920,
      fps: 30,
      watermark: false,
      entryPoint,
      bundlePublicDir: publicDir,
      rendersDir,
      bundleCache,
    });

    // Warm up Remotion webpack bundle once before timing
    const warmupCancel = makeCancelSignal();
    await runRender(makeInput({ videoUrl: baseMp4, durationInFrames: 15, keywordPopups: [] }, 15), {
      jobId: "hero150-warmup",
      onProgress: () => {},
      cancelSignal: warmupCancel.cancelSignal,
      cancel: warmupCancel.cancel,
    });

    // Run AFTER (HERO-150 synthetic 2D animations ON)
    process.env.FAST_SUBTITLE_SYNTHETIC_ANIM = "1";
    const tAfter = Date.now();
    const cAfter = makeCancelSignal();
    const afterRes = await runRender(makeInput(cfg, 3600), {
      jobId: "hero150-150card-after",
      onProgress: () => {},
      cancelSignal: cAfter.cancelSignal,
      cancel: cAfter.cancel,
    });
    const afterMs = Date.now() - tAfter;
    const afterMp4 = path.join(rendersDir, path.basename(afterRes.videoUrl));

    // Run BEFORE (HERO-150 synthetic 2D animations OFF -> pre-HERO-150 baseline)
    process.env.FAST_SUBTITLE_SYNTHETIC_ANIM = "0";
    const tBefore = Date.now();
    const cBefore = makeCancelSignal();
    const beforeRes = await runRender(makeInput(cfg, 3600), {
      jobId: "hero150-150card-before",
      onProgress: () => {},
      cancelSignal: cBefore.cancelSignal,
      cancel: cBefore.cancel,
    });
    const beforeMs = Date.now() - tBefore;
    const beforeMp4 = path.join(rendersDir, path.basename(beforeRes.videoUrl));

    // Verify exact ffprobe frame count, resolution, fps, and audio sync
    const probe = ffprobeJson(afterMp4);
    const vStream = probe.streams.find((s) => s.codec_type === "video");
    const aStream = probe.streams.find((s) => s.codec_type === "audio");
    assert.ok(vStream, "after MP4 must contain video stream");
    assert.ok(aStream, "after MP4 must contain audio stream");
    assert.equal(vStream.width, 1080);
    assert.equal(vStream.height, 1920);
    assert.equal(vStream.r_frame_rate, "30/1");
    assert.equal(Number(vStream.nb_frames), 3600, "exact 3,600 video frames");
    const vDur = Number(vStream.duration ?? probe.format?.duration ?? 0);
    const aDur = Number(aStream.duration ?? 0);
    assert.ok(Math.abs(vDur - 120.0) < 0.08, `video duration ~120.0s, got ${vDur.toFixed(3)}s`);
    assert.ok(Math.abs(aDur - 120.0) < 0.12, `audio duration ~120.0s, got ${aDur.toFixed(3)}s`);
    pass(`ffprobe verified: 1080x1920 @ 30fps, 3600 frames (${vDur.toFixed(2)}s), synced AAC audio (${aDur.toFixed(2)}s)`);

    // Verify visual parity & speedup
    const ssim = measureMeanSsim(afterMp4, beforeMp4);
    const speedup = beforeMs / Math.max(1, afterMs);
    console.log(
      `  150-card 2-min (3,600f) burn: AFTER=${(afterMs / 1000).toFixed(2)}s vs BEFORE=${(beforeMs / 1000).toFixed(2)}s (${speedup.toFixed(2)}x faster, SSIM=${ssim.toFixed(5)})`,
    );
    assert.ok(ssim >= 0.995, `Expected high visual parity SSIM >= 0.995, got ${ssim}`);
    assert.ok(
      afterMs < beforeMs,
      `Expected HERO-150 burn (${afterMs}ms) to beat baseline (${beforeMs}ms)`,
    );
    pass(`150-card 2-min burn verified: ${(afterMs / 1000).toFixed(2)}s vs ${(beforeMs / 1000).toFixed(2)}s (${speedup.toFixed(2)}x speedup, SSIM=${ssim.toFixed(5)})`);
  } finally {
    if (prevConcurrency === undefined) delete process.env.RENDER_CONCURRENCY;
    else process.env.RENDER_CONCURRENCY = prevConcurrency;
    if (prevFastBurn === undefined) delete process.env.FAST_SUBTITLE_BURN;
    else process.env.FAST_SUBTITLE_BURN = prevFastBurn;
    if (prevSynth === undefined) delete process.env.FAST_SUBTITLE_SYNTHETIC_ANIM;
    else process.env.FAST_SUBTITLE_SYNTHETIC_ANIM = prevSynth;
    if (server) {
      server.closeAllConnections?.();
      await new Promise<void>((resolve) => server!.close(() => resolve()));
    }
    if (cachedBundleLocation) fs.rmSync(cachedBundleLocation, { recursive: true, force: true });
    fs.rmSync(workDir, { recursive: true, force: true });
    fs.rmSync(rendersDir, { recursive: true, force: true });
    fs.rmSync(publicDir, { recursive: true, force: true });
  }
}

async function main() {
  try {
    await verifyChunkedTelemetryDeletion();
    verifySpringAndPlanInvariants();
    await verifyEndToEnd150CardBenchmarkAndParity();
    console.log("\n✅ verify-hero-150-burn-and-telemetry-batch: ALL CHECKS PASSED");
  } finally {
    const { prisma } = await import("../src/lib/prisma").catch(() => ({ prisma: null }));
    await prisma?.$disconnect().catch(() => {});
    fs.rmSync(tmpDbDir, { recursive: true, force: true });
  }
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error("\n❌ verify-hero-150-burn-and-telemetry-batch FAILED:", err);
    process.exit(1);
  });
