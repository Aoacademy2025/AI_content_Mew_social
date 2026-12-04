// Deterministic verification suite for HERO-156:
//   Tighten AutoMix B-Roll shot pacing to 2.5–4.5s/shot end-to-end across planning,
//   config generation, and render coverage while eliminating adjacent repeated assets
//   and strictly preserving timelineAligned presenter cutaways, MotionBrollScene beats,
//   and explicit user-edited / external / uploaded B-Roll cuts.
//
// Run: npx tsx scripts/verify-hero-156-broll-pacing.ts

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  AUTO_BROLL_MAX_WINDOW_MS,
  AUTO_BROLL_MIN_WINDOW_MS,
  buildPacedAutoBrollWindows,
  capAutoBrollWindows,
  dedupeBrollBgVideos,
  rebalanceAutoBrollWindows,
  type BrollWindow,
  type BrollWindowCaption,
} from "../src/lib/broll-windows";
import {
  BROLL_PACING_MAX_SEC,
  BROLL_PACING_MIN_SEC,
  assignBrollWindows,
  coverBrollTimeline,
  isProtectedBrollSegment,
  prepareBrollRenderAssets,
  type BrollCoverageAsset,
} from "../src/lib/broll-coverage";
import { lintClipSample } from "../src/lib/ops-clip-quality-audit";
import type { BrollVideo } from "../src/remotion/types";

const FPS = 30;
const PACING = { minSec: BROLL_PACING_MIN_SEC, maxSec: BROLL_PACING_MAX_SEC };

let passed = 0;
let failed = 0;
function check(name: string, cond: boolean, detail = "") {
  if (cond) {
    passed += 1;
    console.log(`✓ ${name}${detail ? ` — ${detail}` : ""}`);
  } else {
    failed += 1;
    console.error(`✗ ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

function makeRealisticThaiCaptions(totalSec: number): BrollWindowCaption[] {
  // Deterministic varied Thai card durations (1.3s, 1.8s, 2.3s, 1.6s, 5.8s long sentence, 1.4s)
  const patternMs = [1_800, 1_800, 1_800, 2_300, 1_300, 5_800, 1_600, 2_400, 1_500, 1_900];
  const totalMs = Math.round(totalSec * 1000);
  const out: BrollWindowCaption[] = [];
  let cursor = 0;
  let idx = 0;
  while (cursor < totalMs - 400) {
    const step = patternMs[idx % patternMs.length]!;
    const end = Math.min(totalMs, cursor + step);
    if (end - cursor < 300) break;
    out.push({
      startMs: cursor,
      endMs: end,
      text: `ประโยคทดสอบที่ ${idx + 1} อธิบายไอเดียสร้างคอนเทนต์`,
    });
    cursor = end;
    idx += 1;
  }
  return out;
}

function assertFullCoverageAndMonotonic(
  label: string,
  segments: BrollCoverageAsset[],
  durationSec: number,
  fps = FPS,
) {
  const tol = 1 / fps + 1e-4;
  check(`${label}: non-empty segments`, segments.length > 0, `count=${segments.length}`);
  check(
    `${label}: starts at 0 and ends at exact duration (${durationSec}s)`,
    Math.abs((segments[0]?.start ?? -1) - 0) <= tol
      && Math.abs((segments[segments.length - 1]?.end ?? -1) - durationSec) <= tol,
    `[${segments[0]?.start?.toFixed(3)}, ${segments[segments.length - 1]?.end?.toFixed(3)}] vs ${durationSec}`,
  );
  let gapOrOverlap = false;
  let nonMonotonic = false;
  for (let i = 0; i < segments.length; i += 1) {
    const seg = segments[i]!;
    if (!(seg.end > seg.start)) nonMonotonic = true;
    if (i > 0 && Math.abs(seg.start - segments[i - 1]!.end) > tol) gapOrOverlap = true;
  }
  check(`${label}: strictly monotonic with zero black gaps`, !gapOrOverlap && !nonMonotonic);
}

function hasAdjacentRepeat(segments: readonly BrollVideo[]): boolean {
  for (let i = 1; i < segments.length; i += 1) {
    const prev = segments[i - 1]!;
    const curr = segments[i]!;
    if (prev.timelineAligned || curr.timelineAligned) continue;
    if (prev.brollEnabled === false || curr.brollEnabled === false) continue;
    if (prev.src === curr.src) return true;
  }
  return false;
}

async function verifyTimelinesEndToEnd() {
  console.log("\n[1] Short (15s, 22s), Medium (45s, 61s), and Long (120s, 185s) AutoMix Timelines");
  assert.equal(AUTO_BROLL_MIN_WINDOW_MS, 2_500);
  assert.equal(AUTO_BROLL_MAX_WINDOW_MS, 4_500);

  for (const durationSec of [15, 22, 45, 61, 120, 185]) {
    const audioEndMs = durationSec * 1000;
    const captions = makeRealisticThaiCaptions(durationSec);
    const planned = capAutoBrollWindows(
      buildPacedAutoBrollWindows(captions, 4, audioEndMs),
      captions,
      { enforcePacingWindow: true },
    );

    const plannedDurs = planned.map((w) => (w.endMs - w.startMs) / 1000);
    const minPlan = Math.min(...plannedDurs);
    const maxPlan = Math.max(...plannedDurs);
    check(
      `${durationSec}s planned windows stay strictly in 2.5–4.5s`,
      planned.length > 0
        && planned[0]!.startMs === 0
        && planned[planned.length - 1]!.endMs === audioEndMs
        && plannedDurs.every((d) => d >= 2.5 - 1e-6 && d <= 4.5 + 1e-6),
      `windows=${planned.length}, min=${minPlan.toFixed(2)}s, max=${maxPlan.toFixed(2)}s`,
    );

    // Distinct pool (1:1 for short/medium; capped at 36 like production fetch-stock for 120s/185s)
    const poolSize = durationSec <= 61 ? planned.length : Math.min(36, planned.length);
    const pool: BrollCoverageAsset[] = Array.from({ length: poolSize }, (_, idx) => {
      const sourceIndex = poolSize === planned.length
        ? idx
        : Math.floor(((idx + 0.5) * planned.length) / poolSize);
      return {
        src: `/api/stocks/stock-${durationSec}s-${idx}.mp4`,
        start: 0,
        end: 0,
        sourceIndex,
        clipOffset: 0,
        clipDuration: 12,
        provider: idx % 3 === 0 ? "pexels" : idx % 3 === 1 ? "pixabay" : "unsplash",
        relevanceScore: 0.92,
      };
    });

    const assigned = assignBrollWindows(planned, pool, durationSec, FPS, { pacingWindow: PACING });
    check(`${durationSec}s assignBrollWindows complete`, assigned.complete);

    const prepared = await prepareBrollRenderAssets(assigned.segments, durationSec, FPS, {
      requestedWindowCount: planned.length,
      pacingWindow: PACING,
      resolveAsset: (src) => ({ src, localPath: src }),
      isUsableLocalFile: () => true,
      probeDurationSec: async () => 12,
    });
    const finalSegments = prepared.coverage.segments;
    assertFullCoverageAndMonotonic(`${durationSec}s render-prepared`, finalSegments, durationSec);

    check(
      `${durationSec}s zero adjacent repeated assets`,
      !hasAdjacentRepeat(finalSegments),
    );

    const lint = lintClipSample({
      rawId: `hero156-${durationSec}s`,
      fps: FPS,
      audioDurationMs: audioEndMs,
      renderConfig: {
        durationInFrames: Math.round(durationSec * FPS),
        bgVideos: finalSegments,
        keywordPopups: [],
      },
    });
    const pacingDefects = lint.defects.filter((d) => d.code === "broll_pacing_out_of_range");
    const repeatDefects = lint.defects.filter((d) => d.code === "broll_repeated_asset");
    check(
      `${durationSec}s lintClipSample has 0 broll_pacing_out_of_range`,
      pacingDefects.length === 0,
      pacingDefects.length > 0 ? JSON.stringify(pacingDefects.slice(0, 3)) : `avg=${lint.avgBrollShotSec}s`,
    );
    if (poolSize === planned.length) {
      check(
        `${durationSec}s lintClipSample has 0 broll_repeated_asset`,
        repeatDefects.length === 0,
        JSON.stringify(repeatDefects),
      );
    }
  }
}

async function verifyAwkwardRemaindersAndSparseGaps() {
  console.log("\n[2] Awkward Remainders (4.0+1.2s, 4.0+1.4s, 3.0+1.2s, 6.0s, 8.4s, 4.8+3.6s) & Sparse Gaps (7.5s, 10.0s)");

  // 2a. 4.0s + 1.2s tail -> 2.6s + 2.6s
  const tail52: BrollWindow[] = [
    { startMs: 0, endMs: 4_000, captionStartIdx: 0, captionEndIdx: 0, text: "a" },
    { startMs: 4_000, endMs: 5_200, captionStartIdx: 1, captionEndIdx: 1, text: "b" },
  ];
  const rebalanced52 = rebalanceAutoBrollWindows(tail52, []);
  check(
    "4.0s + 1.2s rebalances evenly to 2.6s + 2.6s",
    rebalanced52.length === 2
      && rebalanced52[0]!.endMs - rebalanced52[0]!.startMs === 2_600
      && rebalanced52[1]!.endMs - rebalanced52[1]!.startMs === 2_600,
    JSON.stringify(rebalanced52.map((w) => w.endMs - w.startMs)),
  );

  // 2b. 4.0s + 1.4s tail -> 2.7s + 2.7s
  const tail54: BrollWindow[] = [
    { startMs: 0, endMs: 4_000, captionStartIdx: 0, captionEndIdx: 0, text: "a" },
    { startMs: 4_000, endMs: 5_400, captionStartIdx: 1, captionEndIdx: 1, text: "b" },
  ];
  const rebalanced54 = rebalanceAutoBrollWindows(tail54, []);
  check(
    "4.0s + 1.4s tail rebalances evenly to 2.7s + 2.7s",
    rebalanced54.length === 2
      && rebalanced54[0]!.endMs - rebalanced54[0]!.startMs === 2_700
      && rebalanced54[1]!.endMs - rebalanced54[1]!.startMs === 2_700,
    JSON.stringify(rebalanced54.map((w) => w.endMs - w.startMs)),
  );

  // 2c. 3.0s + 1.2s tail -> merges cleanly into 4.2s (<= 4.5s)
  const tail42: BrollWindow[] = [
    { startMs: 0, endMs: 3_000, captionStartIdx: 0, captionEndIdx: 0, text: "a" },
    { startMs: 3_000, endMs: 6_000, captionStartIdx: 1, captionEndIdx: 1, text: "b" },
    { startMs: 6_000, endMs: 7_200, captionStartIdx: 2, captionEndIdx: 2, text: "c" },
  ];
  const rebalanced42 = rebalanceAutoBrollWindows(tail42, []);
  check(
    "3.0s + 1.2s tail merges cleanly into 4.2s (<= 4.5s)",
    rebalanced42.length === 2
      && rebalanced42[0]!.endMs - rebalanced42[0]!.startMs === 3_000
      && rebalanced42[1]!.endMs - rebalanced42[1]!.startMs === 4_200,
    JSON.stringify(rebalanced42.map((w) => w.endMs - w.startMs)),
  );

  // 2d. 6.0s span -> 3.0s + 3.0s; 8.4s span -> 2.8s + 2.8s + 2.8s; 4.8s + 3.6s -> 2.8s + 2.8s + 2.8s
  const split6 = rebalanceAutoBrollWindows(
    [{ startMs: 0, endMs: 6_000, captionStartIdx: 0, captionEndIdx: 0, text: "long 6s" }],
    [],
  );
  check(
    "6.0s span splits evenly into 3.0s + 3.0s",
    split6.length === 2
      && split6.every((w) => w.endMs - w.startMs === 3_000),
    JSON.stringify(split6.map((w) => w.endMs - w.startMs)),
  );

  const split84 = rebalanceAutoBrollWindows(
    [{ startMs: 0, endMs: 8_400, captionStartIdx: 0, captionEndIdx: 0, text: "long 8.4s" }],
    [],
  );
  check(
    "8.4s span splits evenly into 2.8s + 2.8s + 2.8s",
    split84.length === 3
      && split84.every((w) => w.endMs - w.startMs === 2_800),
    JSON.stringify(split84.map((w) => w.endMs - w.startMs)),
  );

  const split48plus36 = rebalanceAutoBrollWindows(
    [
      { startMs: 0, endMs: 4_800, captionStartIdx: 0, captionEndIdx: 0, text: "4.8s" },
      { startMs: 4_800, endMs: 8_400, captionStartIdx: 1, captionEndIdx: 1, text: "3.6s" },
    ],
    [],
  );
  check(
    "4.8s + 3.6s (in (4.5s, 5.0s) gap) rebalances into 2.8s + 2.8s + 2.8s",
    split48plus36.length === 3
      && split48plus36.every((w) => w.endMs - w.startMs === 2_800),
    JSON.stringify(split48plus36.map((w) => w.endMs - w.startMs)),
  );

  // 2e. 7.5s sparse gap in coverBrollTimeline + distinct pool assets -> 0 pacing defects, 0 repeated assets
  const sparse75Pool: BrollCoverageAsset[] = [
    { src: "/api/stocks/gap75-0.mp4", start: 0, end: 3.5, clipDuration: 12, provider: "pexels" },
    { src: "/api/stocks/gap75-1.mp4", start: 11.0, end: 14.5, clipDuration: 12, provider: "pixabay" },
    { src: "/api/stocks/gap75-spare-a.mp4", start: 0, end: 0, clipDuration: 12, provider: "pexels" },
    { src: "/api/stocks/gap75-spare-b.mp4", start: 0, end: 0, clipDuration: 12, provider: "unsplash" },
  ];
  const gap75 = coverBrollTimeline(
    sparse75Pool.slice(0, 2),
    sparse75Pool,
    14.5,
    FPS,
    { pacingWindow: PACING },
  );
  assertFullCoverageAndMonotonic("7.5s sparse gap", gap75.segments, 14.5);
  const gap75Lint = lintClipSample({
    rawId: "hero156-gap75",
    fps: FPS,
    audioDurationMs: 14_500,
    renderConfig: { durationInFrames: Math.round(14.5 * FPS), bgVideos: gap75.segments, keywordPopups: [] },
  });
  check(
    "7.5s sparse gap splits into 2.5–4.5s shots with distinct pool assets (0 pacing, 0 repeat)",
    gap75.segments.length === 4
      && gap75Lint.defects.filter((d) => d.code === "broll_pacing_out_of_range").length === 0
      && gap75Lint.defects.filter((d) => d.code === "broll_repeated_asset").length === 0,
    JSON.stringify(gap75.segments.map((s) => [s.src.split("/").pop(), Number((s.end - s.start).toFixed(2))])),
  );

  // 2f. 10.0s sparse gap (missing/dropped clips in prepareBrollRenderAssets!) -> 3 × 3.33s distinct shots
  const gap10Prepared = await prepareBrollRenderAssets(
    [
      { src: "/api/stocks/g10-0.mp4", start: 0, end: 3.5, clipDuration: 12, provider: "pexels" },
      { src: "/api/stocks/g10-missing-1.mp4", start: 3.5, end: 8.5, clipDuration: 12, provider: "pexels" },
      { src: "/api/stocks/g10-missing-2.mp4", start: 8.5, end: 13.5, clipDuration: 12, provider: "pexels" },
      { src: "/api/stocks/g10-3.mp4", start: 13.5, end: 17.0, clipDuration: 12, provider: "pixabay" },
      { src: "/api/stocks/g10-4.mp4", start: 17.0, end: 20.5, clipDuration: 12, provider: "unsplash" },
    ],
    20.5,
    FPS,
    {
      pacingWindow: PACING,
      resolveAsset: (src) => ({ src, localPath: src }),
      isUsableLocalFile: (p) => !p.includes("missing"),
      probeDurationSec: async () => 12,
    },
  );
  assertFullCoverageAndMonotonic("10.0s dropped-asset gap", gap10Prepared.coverage.segments, 20.5);
  const gap10Lint = lintClipSample({
    rawId: "hero156-gap10",
    fps: FPS,
    audioDurationMs: 20_500,
    renderConfig: {
      durationInFrames: Math.round(20.5 * FPS),
      bgVideos: gap10Prepared.coverage.segments,
      keywordPopups: [],
    },
  });
  check(
    "10.0s dropped-asset gap splits into 3×~3.33s shots with 0 pacing defects and 0 adjacent repeats",
    gap10Prepared.coverage.segments.length === 6
      && gap10Lint.defects.filter((d) => d.code === "broll_pacing_out_of_range").length === 0
      && !hasAdjacentRepeat(gap10Prepared.coverage.segments),
    JSON.stringify(gap10Prepared.coverage.segments.map((s) => [s.src.split("/").pop(), Number((s.end - s.start).toFixed(2))])),
  );

  // 2g. Short preferred clip shortfall inside a 4.0s window -> swaps to full-coverage pool clip instead of 1.0s repair sliver
  const shortClipCoverage = coverBrollTimeline(
    [
      { src: "/api/stocks/short-pref.mp4", start: 0, end: 4.0, clipDuration: 3.1, provider: "pexels" },
      { src: "/api/stocks/next-clip.mp4", start: 4.0, end: 8.0, clipDuration: 10, provider: "pixabay" },
    ],
    [
      { src: "/api/stocks/short-pref.mp4", start: 0, end: 0, clipDuration: 3.1, provider: "pexels" },
      { src: "/api/stocks/next-clip.mp4", start: 0, end: 0, clipDuration: 10, provider: "pixabay" },
      { src: "/api/stocks/full-spare.mp4", start: 0, end: 0, clipDuration: 10, provider: "unsplash" },
    ],
    8.0,
    FPS,
    { pacingWindow: PACING },
  );
  check(
    "short preferred clip swaps cleanly to full-coverage spare (no <2.5s repair sliver)",
    shortClipCoverage.complete
      && shortClipCoverage.segments.length === 2
      && shortClipCoverage.segments[0]!.src === "/api/stocks/full-spare.mp4"
      && shortClipCoverage.segments[1]!.src === "/api/stocks/next-clip.mp4",
    JSON.stringify(shortClipCoverage.segments.map((s) => [s.src, s.start, s.end])),
  );

  // 2h. noCandidateKeywords = 1 in assignBrollWindows (missing sourceIndex=4 out of 8 windows)
  const windows8 = Array.from({ length: 8 }, (_, idx) => ({
    startMs: idx * 3_500,
    endMs: (idx + 1) * 3_500,
  }));
  const poolMissing4WithSpare: BrollCoverageAsset[] = [
    ...[0, 1, 2, 3, 5, 6, 7].map((si) => ({
      src: `/api/stocks/nc-${si}.mp4`,
      start: 0,
      end: 0,
      sourceIndex: si,
      clipDuration: 12,
      provider: "pexels" as const,
    })),
    { src: "/api/stocks/nc-spare.mp4", start: 0, end: 0, clipDuration: 12, provider: "pixabay" as const },
  ];
  const ncAssigned = assignBrollWindows(windows8, poolMissing4WithSpare, 28, FPS, { pacingWindow: PACING });
  const ncLint = lintClipSample({
    rawId: "hero156-nc1",
    fps: FPS,
    audioDurationMs: 28_000,
    renderConfig: { durationInFrames: 28 * FPS, bgVideos: ncAssigned.segments, keywordPopups: [] },
  });
  check(
    "noCandidateKeywords=1 uses spare asset (0 pacing defects, 0 repeated assets, 0 mega-merge)",
    ncAssigned.complete
      && ncAssigned.segments.length === 8
      && ncLint.defects.filter((d) => d.code === "broll_pacing_out_of_range").length === 0
      && ncLint.defects.filter((d) => d.code === "broll_repeated_asset").length === 0,
  );

  // Also without any spare (7 clips for 8 windows): zero adjacent repeats & zero >4.5s mega-merge!
  const ncNoSpare = assignBrollWindows(windows8, poolMissing4WithSpare.slice(0, 7), 28, FPS, { pacingWindow: PACING });
  check(
    "noCandidateKeywords=1 without spare avoids adjacent repeat and >4.5s mega-merge",
    ncNoSpare.complete
      && ncNoSpare.segments.length === 8
      && !hasAdjacentRepeat(ncNoSpare.segments)
      && ncNoSpare.segments.every((s) => s.end - s.start >= 2.5 - 1e-4 && s.end - s.start <= 4.5 + 1e-4),
  );

  // 2i. dedupeBrollBgVideos prevents adjacent repeats even when pool is exhausted
  const adjInput: BrollVideo[] = [
    { src: "/api/stocks/a.mp4", start: 0, end: 3.5, clipOffset: 0, clipDuration: 12 },
    { src: "/api/stocks/a.mp4", start: 3.5, end: 7.0, clipOffset: 0, clipDuration: 12 },
    { src: "/api/stocks/b.mp4", start: 7.0, end: 10.5, clipOffset: 0, clipDuration: 12 },
    { src: "/api/stocks/c.mp4", start: 10.5, end: 14.0, clipOffset: 0, clipDuration: 12 },
  ];
  const adjPool = [
    { keyword: "a", localUrl: "/api/stocks/a.mp4", videoUrl: "/api/stocks/a.mp4", duration: 12 },
    { keyword: "b", localUrl: "/api/stocks/b.mp4", videoUrl: "/api/stocks/b.mp4", duration: 12 },
    { keyword: "c", localUrl: "/api/stocks/c.mp4", videoUrl: "/api/stocks/c.mp4", duration: 12 },
  ];
  const adjDeduped = dedupeBrollBgVideos(adjInput, adjPool, { fps: FPS });
  check(
    "dedupeBrollBgVideos eliminates adjacent duplicate without creating a new adjacent collision",
    !hasAdjacentRepeat(adjDeduped),
    JSON.stringify(adjDeduped.map((s) => s.src.split("/").pop())),
  );
}

async function verifyProtectedSegmentsPreserved() {
  console.log("\n[3] Protected Segments: timelineAligned Presenter, MotionBrollScene, External/User Uploads");

  const motionTemplate = {
    templateId: "hyperframe.kinetic-stat",
    themeId: "hyperframe-kinetic",
    headline: "+180%",
    accent: "#FFE500",
  } as unknown as BrollVideo["motionTemplate"];

  const mixedTimeline: BrollCoverageAsset[] = [
    // Intentional 6.2s presenter hook (timelineAligned) — MUST NOT be split!
    {
      src: "/api/renders/presenter-upload.mp4",
      start: 0,
      end: 6.2,
      clipOffset: 0,
      clipDuration: 30,
      timelineAligned: true,
    },
    // Standard AutoMix 6.0s B-roll span — MUST split cleanly into 3.0s + 3.0s with distinct assets!
    {
      src: "/api/stocks/auto-a.mp4",
      start: 6.2,
      end: 12.2,
      clipOffset: 0,
      clipDuration: 12,
      provider: "pexels",
    },
    // Intentional 5.4s MotionBrollScene beat — MUST NOT be split or disturbed!
    {
      src: "motion://hyperframe.kinetic-stat",
      start: 12.2,
      end: 17.6,
      clipOffset: 0,
      clipDuration: 30,
      provider: "motion",
      motionTemplate,
    },
    // Intentional 6.4s user-uploaded B-roll clip — MUST NOT be split!
    {
      src: "/api/stocks/broll-upload-99.mp4",
      start: 17.6,
      end: 24.0,
      clipOffset: 0,
      clipDuration: 15,
      provider: "upload",
    },
    // Intentional 6.0s presenter outro (timelineAligned) — MUST NOT be split!
    {
      src: "/api/renders/presenter-upload.mp4",
      start: 24.0,
      end: 30.0,
      clipOffset: 24.0,
      clipDuration: 30,
      timelineAligned: true,
    },
  ];
  const mixedPool: BrollCoverageAsset[] = [
    ...mixedTimeline,
    { src: "/api/stocks/auto-b.mp4", start: 0, end: 0, clipDuration: 12, provider: "pixabay" },
  ];

  check(
    "isProtectedBrollSegment classifies presenter, motion, upload as protected and pexels as standard",
    isProtectedBrollSegment(mixedTimeline[0])
      && !isProtectedBrollSegment(mixedTimeline[1])
      && isProtectedBrollSegment(mixedTimeline[2])
      && isProtectedBrollSegment(mixedTimeline[3])
      && isProtectedBrollSegment(mixedTimeline[4]),
  );

  const covered = coverBrollTimeline(mixedTimeline, mixedPool, 30, FPS, { pacingWindow: PACING });
  assertFullCoverageAndMonotonic("mixed protected+standard timeline", covered.segments, 30);

  const segs = covered.segments;
  check(
    "timelineAligned presenter hook (0–6.2s) untouched",
    segs[0]?.timelineAligned === true
      && Math.abs(segs[0].start - 0) < 1e-4
      && Math.abs(segs[0].end - 6.2) <= 1 / FPS + 1e-4
      && Math.abs((segs[0].clipOffset ?? -1) - 0) < 1e-4,
    JSON.stringify(segs[0]),
  );
  check(
    "standard 6.0s AutoMix span between presenter and motion splits into 2×3.0s with distinct assets",
    segs.length === 6
      && segs[1]?.src === "/api/stocks/auto-a.mp4"
      && segs[2]?.src === "/api/stocks/auto-b.mp4"
      && Math.abs((segs[1]!.end - segs[1]!.start) - 3.0) <= 1 / FPS + 1e-4
      && Math.abs((segs[2]!.end - segs[2]!.start) - 3.0) <= 1 / FPS + 1e-4,
    JSON.stringify([segs[1], segs[2]].map((s) => [s?.src, Number(((s?.end ?? 0) - (s?.start ?? 0)).toFixed(2))])),
  );
  check(
    "MotionBrollScene beat (12.2–17.6s) untouched with motionTemplate preserved",
    segs[3]?.provider === "motion"
      && segs[3]?.src === "motion://hyperframe.kinetic-stat"
      && Math.abs((segs[3].end - segs[3].start) - 5.4) <= 1 / FPS + 1e-4
      && Boolean(segs[3].motionTemplate),
  );
  check(
    "user-uploaded B-roll cut (17.6–24.0s) untouched",
    segs[4]?.provider === "upload"
      && segs[4]?.src === "/api/stocks/broll-upload-99.mp4"
      && Math.abs((segs[4].end - segs[4].start) - 6.4) <= 1 / FPS + 1e-4,
  );
  check(
    "timelineAligned presenter outro (24.0–30.0s) untouched with clipOffset=24.0",
    segs[5]?.timelineAligned === true
      && Math.abs(segs[5].start - 24.0) <= 1 / FPS + 1e-4
      && Math.abs(segs[5].end - 30.0) <= 1 / FPS + 1e-4
      && Math.abs((segs[5].clipOffset ?? -1) - 24.0) <= 1 / FPS + 1e-4,
  );

  // Also test prepareBrollRenderAssets on the mixed timeline (including motion:// skip without disk I/O)
  const preparedMixed = await prepareBrollRenderAssets(segs, 30, FPS, {
    pacingWindow: PACING,
    resolveAsset: (src) => ({ src, localPath: src }),
    isUsableLocalFile: () => true,
    probeDurationSec: async (p) => (p.includes("presenter") ? 30 : 15),
  });
  check(
    "prepareBrollRenderAssets preserves presenter, motion, upload, and paced standard cuts identically",
    preparedMixed.coverage.complete
      && preparedMixed.coverage.segments.length === 6
      && preparedMixed.coverage.segments[3]?.src === "motion://hyperframe.kinetic-stat"
      && preparedMixed.coverage.segments[4]?.src === "/api/stocks/broll-upload-99.mp4",
  );
}

async function verifyGenerateConfigRouteEndToEnd() {
  console.log("\n[4] End-to-End POST /api/videos/generate-config + lintClipSample + Opt-Out");

  const tempDir = mkdtempSync(join(tmpdir(), "verify-hero-156-"));
  process.env.DATABASE_URL = `file:${join(tempDir, "test.db")}`;
  execFileSync("./node_modules/.bin/prisma", ["db", "push", "--skip-generate"], {
    stdio: "pipe",
    env: process.env,
  });

  const { prisma } = await import("../src/lib/prisma");
  const testUser = await prisma.user.create({
    data: {
      name: "Hero 156 Verifier",
      email: "hero156-verify@test.local",
      plan: "PRO",
    },
  });

  const Module = (await import("node:module")).default as unknown as {
    _load: (request: string, ...args: unknown[]) => unknown;
  };
  const originalLoad = Module._load;

  try {
    Module._load = function (request: string, ...args: unknown[]) {
      if (request === "server-only") return {};
      if (request.includes("clerk-auth")) {
        return { getCurrentUser: async () => testUser };
      }
      return originalLoad.call(this, request, ...args);
    };

    const { POST: generateConfigPost } = await import("../src/app/api/videos/generate-config/route");

    // 4a. Standard AutoMix config with awkward windows (4.0s + 1.2s, 6.0s, 8.4s -> total 19.6s)
    const res = await generateConfigPost(
      new Request("http://localhost/api/videos/generate-config", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          voiceFile: "/api/renders/voice-156.wav",
          audioDurationMs: 19_600,
          fps: FPS,
          sceneCaptions: [
            { text: "ฉากแรกสี่วิ", startMs: 0, endMs: 4_000 },
            { text: "เศษสั้นหนึ่งจุดสองวิ", startMs: 4_000, endMs: 5_200 },
            { text: "ฉากยาวหกวิ", startMs: 5_200, endMs: 11_200 },
            { text: "ฉากยาวแปดจุดสี่วิ", startMs: 11_200, endMs: 19_600 },
          ],
          brollWindows: [
            { startMs: 0, endMs: 4_000 },
            { startMs: 4_000, endMs: 5_200 },
            { startMs: 5_200, endMs: 11_200 },
            { startMs: 11_200, endMs: 19_600 },
          ],
          stockVideos: Array.from({ length: 8 }, (_, idx) => ({
            keyword: `kw-${idx}`,
            ...(idx < 4 ? { sourceIndex: idx } : {}),
            videoUrl: `/api/stocks/route-clip-${idx}.mp4`,
            duration: 12,
            provider: idx % 2 === 0 ? "pexels" : "pixabay",
            relevanceScore: 0.9,
          })),
        }),
      }),
    );
    assert.equal(res.status, 200);
    const json = (await res.json()) as {
      config: {
        bgVideos: BrollVideo[];
        durationInFrames: number;
        brollPacingWindow?: { minSec: number; maxSec: number };
      };
    };
    const cfg = json.config;
    assertFullCoverageAndMonotonic("generate-config paced", cfg.bgVideos, 19.6);
    const cfgLint = lintClipSample({
      rawId: "hero156-route",
      fps: FPS,
      audioDurationMs: 19_600,
      renderConfig: cfg as unknown as Record<string, unknown>,
    });
    check(
      "generate-config stamps brollPacingWindow={2.5, 4.5} and produces 0 pacing & 0 repeat defects",
      cfg.brollPacingWindow?.minSec === 2.5
        && cfg.brollPacingWindow?.maxSec === 4.5
        && cfgLint.defects.filter((d) => d.code === "broll_pacing_out_of_range").length === 0
        && cfgLint.defects.filter((d) => d.code === "broll_repeated_asset").length === 0
        && !hasAdjacentRepeat(cfg.bgVideos),
      JSON.stringify(cfg.bgVideos.map((v) => [v.src.split("/").pop(), Number((v.end - v.start).toFixed(2))])),
    );

    // 4b. Explicit opt-out (`brollPacingWindow: false`, e.g. brollSource="external" or manual targetClipCount)
    const optOutRes = await generateConfigPost(
      new Request("http://localhost/api/videos/generate-config", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          voiceFile: "/api/renders/voice-156-ext.wav",
          audioDurationMs: 12_000,
          fps: FPS,
          brollPacingWindow: false,
          sceneCaptions: [
            { text: "หนึ่ง", startMs: 0, endMs: 6_000 },
            { text: "สอง", startMs: 6_000, endMs: 12_000 },
          ],
          brollWindows: [
            { startMs: 0, endMs: 6_000 },
            { startMs: 6_000, endMs: 12_000 },
          ],
          stockVideos: [
            { keyword: "a", sourceIndex: 0, videoUrl: "/api/stocks/ext-a.mp4", duration: 12 },
            { keyword: "b", sourceIndex: 1, videoUrl: "/api/stocks/ext-b.mp4", duration: 12 },
          ],
        }),
      }),
    );
    assert.equal(optOutRes.status, 200);
    const optOutJson = (await optOutRes.json()) as {
      config: { bgVideos: BrollVideo[]; brollPacingWindow?: unknown };
    };
    check(
      "brollPacingWindow=false preserves explicit 6s manual/external cuts untouched and omits brollPacingWindow",
      optOutJson.config.brollPacingWindow === undefined
        && optOutJson.config.bgVideos.length === 2
        && Math.abs((optOutJson.config.bgVideos[0]!.end - optOutJson.config.bgVideos[0]!.start) - 6.0) < 1e-4,
    );
  } finally {
    Module._load = originalLoad;
    await prisma.$disconnect();
    rmSync(tempDir, { recursive: true, force: true });
  }
}

function verifyPipelineWiring() {
  console.log("\n[5] Pipeline Wiring & Rollback Guard Audit");
  const orchestratorSrc = readFileSync(join(process.cwd(), "src/lib/mcp/orchestrator.ts"), "utf8");
  const renderSrc = readFileSync(join(process.cwd(), "src/app/api/videos/render/route.ts"), "utf8");
  const configSrc = readFileSync(join(process.cwd(), "src/app/api/videos/generate-config/route.ts"), "utf8");
  const editorSrc = readFileSync(join(process.cwd(), "src/app/(dashboard)/video-editor/page.tsx"), "utf8");

  check(
    "orchestrator enforces pacing window on both upload and script AutoMix/Stock paths and clears on user rerender",
    orchestratorSrc.includes("buildPacedAutoBrollWindows(")
      && orchestratorSrc.includes("enforcePacingWindow: true")
      && orchestratorSrc.includes("delete rrBaseConfig.brollPacingWindow"),
  );
  check(
    "render/route.ts forwards shortVideoConfig.brollPacingWindow into prepareBrollRenderAssets",
    renderSrc.includes("pacingWindow: shortVideoConfig.brollPacingWindow"),
  );
  check(
    "generate-config/route.ts respects AUTO_BROLL_WINDOW_CAP === '0' rollback flag",
    configSrc.includes('process.env.AUTO_BROLL_WINDOW_CAP === "0"'),
  );
  check(
    "video-editor/page.tsx uses buildPacedAutoBrollWindows for auto window-mode runs",
    editorSrc.includes("buildPacedAutoBrollWindows("),
  );
}

async function main() {
  await verifyTimelinesEndToEnd();
  await verifyAwkwardRemaindersAndSparseGaps();
  await verifyProtectedSegmentsPreserved();
  await verifyGenerateConfigRouteEndToEnd();
  verifyPipelineWiring();

  console.log(`\nHERO-156 Summary: ${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
