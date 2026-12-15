#!/usr/bin/env tsx
/**
 * HERO-192 Regression Verifier:
 * 1. Upload + Motion B-Roll (`motionThemeId`) must match cutaway B-roll segments even
 *    after `generate-config` snaps ASR timestamps (e.g. 4702ms -> 4733ms) to 30fps frames.
 * 2. Presenter placeholder fallback in `orchestrator.ts` must keep `timelineAligned: true`,
 *    and `buildCutawayBackgroundTimeline` must preserve timeline-aligned `clipOffset` when
 *    a fallback asset carries `timelineAligned: true`.
 * 3. `orchestrator.ts` must clear `timelineAligned` when converting a cutaway slot into
 *    a `motion://` segment so motion beats render cleanly (not as presenter footage).
 * 4. End-to-end audit linter check: an upload + Motion B-Roll cutaway timeline produces
 *    zero `broll_repeated_asset` defects (neither on motion slots nor presenter fallback).
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import * as cutawayPlan from "../src/lib/cutaway-plan";
import { assignBrollWindows } from "../src/lib/broll-coverage";
import { lintClipSample } from "../src/lib/ops-clip-quality-audit";

let passed = 0;
function check(name: string, fn: () => void) {
  try {
    fn();
    console.log(`✓ ${name}`);
    passed += 1;
  } catch (err) {
    console.error(`✗ ${name}:`, err instanceof Error ? err.message : err);
    process.exitCode = 1;
  }
}

const sampleWindows = [
  { startMs: 0, endMs: 4702 },
  { startMs: 4702, endMs: 9602 },
  { startMs: 9602, endMs: 12257 },
  { startMs: 12257, endMs: 14912 },
  { startMs: 14912, endMs: 18192 },
  { startMs: 18192, endMs: 21602 },
];

// 1. 30fps frame-snapped upload cutaway segments match planned broll ranges
check("isCutawayBrollSegment matches 30fps-snapped ASR cutaway ranges (4702ms -> 4733ms)", () => {
  const plan = cutawayPlan.planCutaway(sampleWindows);
  assert.equal(plan.broll.length, 3);

  const timeline = cutawayPlan.buildCutawayBackgroundTimeline({
    windows: sampleWindows,
    brollRanges: plan.broll,
    brollAssets: [{
      videoUrl: "/api/renders/presenter-stitch-test.mp4",
      keyword: "uploaded presenter clip",
      duration: 21.602,
      sourceIndex: 0,
      timelineAligned: true,
    }],
    presenterAsset: {
      videoUrl: "/api/renders/presenter-stitch-test.mp4",
      keyword: "uploaded presenter clip",
      duration: 21.602,
      timelineAligned: true,
    },
  });

  // buildCutawayBackgroundTimeline preserves timelineAligned + aligned clipOffset on fallback
  assert.equal(timeline.assets[1]?.timelineAligned, true);
  assert.ok(
    Math.abs(Number(timeline.assets[1]?.clipOffset) - 4.702) < 0.005,
    `expected odd fallback clipOffset ~4.702s, got ${timeline.assets[1]?.clipOffset}`,
  );

  // Run assignBrollWindows at 30fps (same frame-snapping as /api/videos/generate-config)
  const pool = timeline.assets.map((a) => ({
    src: String(a.videoUrl),
    start: 0,
    end: 0,
    sourceIndex: a.sourceIndex,
    clipOffset: Number(a.clipOffset ?? 0),
    clipDuration: Number(a.duration ?? 21.602),
    timelineAligned: a.timelineAligned === true,
  }));
  const assigned = assignBrollWindows(timeline.windows, pool, 21.602, 30);
  assert.equal(assigned.segments.length, 6);

  // Confirm frame snapping actually shifted 4702ms -> 4733ms
  const seg1StartMs = Math.round(assigned.segments[1]!.start * 1000);
  assert.notEqual(seg1StartMs, 4702, "expected 30fps snapping to shift 4702ms");

  const matchedIndexes = assigned.segments
    .map((seg, i) => (cutawayPlan.isCutawayBrollSegment(seg, plan.broll, sampleWindows) ? i : -1))
    .filter((i) => i >= 0);
  assert.deepEqual(matchedIndexes, [1, 3, 5], "every odd cutaway segment must match even after 30fps snapping");

  // Even when a presenter fallback stays unreplaced, all segments keep timelineAligned: true -> 0 repeated-asset defects
  const lintFallback = lintClipSample({
    rawId: "hero-192-fallback-lint",
    audioDurationMs: 21_602,
    renderConfig: {
      fps: 30,
      durationInFrames: 648,
      bgmFile: null,
      bgmVolume: 0,
      headlineHook: null,
      keywordPopups: [{ text: "ทดสอบ", start: 0, end: 21.6 }],
      bgVideos: assigned.segments,
    },
  });
  assert.equal(
    lintFallback.defects.filter((d) => d.code === "broll_repeated_asset").length,
    0,
    "timelineAligned presenter fallback must never emit broll_repeated_asset",
  );
});

// 2. isCutawayBrollSegment rejects person windows even when a segment carries a mismatched sourceIndex
check("isCutawayBrollSegment uses midpoint containment so person windows never match even with borrowed sourceIndex", () => {
  const plan = cutawayPlan.planCutaway(sampleWindows);
  assert.equal(
    cutawayPlan.isCutawayBrollSegment({ start: 9.633, end: 12.267, sourceIndex: 1 }, plan.broll, sampleWindows),
    false,
    "person window [9602, 12257] must return false even if sourceIndex points at broll window 1",
  );
  assert.equal(
    cutawayPlan.isCutawayBrollSegment({ start: 4.733, end: 7.0, sourceIndex: 0 }, plan.broll, sampleWindows),
    true,
    "split sub-segment inside broll window [4702, 9602] must return true",
  );
});

// 3. Source contract check on orchestrator.ts: placeholder sets timelineAligned: true and upload Motion uses isCutawayBrollSegment
check("orchestrator.ts sets timelineAligned: true on presenter placeholder and uses isCutawayBrollSegment", () => {
  const orchPath = path.join(process.cwd(), "src/lib/mcp/orchestrator.ts");
  const src = fs.readFileSync(orchPath, "utf8");
  assert.match(
    src,
    /results:\s*\[\{\s*videoUrl:\s*input\.clipUrl,\s*keyword:\s*"uploaded presenter clip",\s*duration:\s*Math\.max\(1,\s*upDurMs \/ 1000\),\s*sourceIndex:\s*0,\s*timelineAligned:\s*true,\s*\}\]/m,
    "presenter placeholder in orchestrator.ts must set timelineAligned: true",
  );
  assert.ok(
    src.includes("isCutawayBrollSegment("),
    "orchestrator.ts upConfiguredBgVideos must use isCutawayBrollSegment instead of exact snapped-ms Set lookup",
  );
  assert.ok(
    !src.includes("visibleBrollRanges.has(`${segStartMs}:${segEndMs}`)"),
    "fragile exact snapped-ms visibleBrollRanges lookup must be removed",
  );
  assert.match(
    src,
    /timelineAligned:\s*false/,
    "motion:// replacement on upload cutaway must clear timelineAligned so motion beats are not treated as presenter footage",
  );
});

if (!process.exitCode) {
  console.log(`\nALL ${passed} HERO-192 checks passed`);
}
