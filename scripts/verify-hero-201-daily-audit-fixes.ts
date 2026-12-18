#!/usr/bin/env tsx
/**
 * HERO-201 regression verifier (Daily Audit 2026-12-18):
 * 1. `ชิลล์`, `คาปา`, `โดรน` are seeded in THAI_LOANWORDS, stay intact in `loanwordSpans`,
 *    and stop surfacing fragmented candidates in `extractSanitizedLoanwordCandidates`.
 * 2. `lintClipSamples` + `computeQualityScorecard` treat live procedural Motion B-Roll beats
 *    (`provider: "motion"` / `motionTemplate`) and Auto Mix Ken Burns photo fallbacks
 *    (`selectionReason: "auto-mix-photo:..."` or `[3-9]00000xxxx.mp4` photo-offset filenames)
 *    as not requiring stock-video ranker `relevanceScore`, while keeping strict rejection
 *    for unranked stock video segments and bare `motion://fixture` placeholders.
 * 3. `lintClipSamples` skips customer-uploaded B-roll (`broll-upload-` / `provider: "upload"`)
 *    in `broll_repeated_asset` while continuing to flag overlapping stock repeats.
 * 4. `mergeWindowEdits` advances `clipOffset` across multi-window replacements sharing a
 *    multi-second video, wraps cleanly at `clipDuration`, and keeps `clipOffset: 0` for
 *    single-window replacements and `stillImage: true`.
 * 5. `fast-broll-compositor.ts` exports `INTERMEDIATE_XFADE_X264_ARGS` (`-preset ultrafast -crf 16`),
 *    parallelizes intermediate Stage 3 xfade batches with bounded concurrency, and keeps
 *    `SEGMENT_X264_ARGS` on the final pass; `fetch-stock/route.ts` tags Auto Mix photo fallbacks
 *    with `selectionReason: "auto-mix-photo:<provider>"`.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { loanwordSpans, THAI_LOANWORDS } from "../src/lib/thai-loanwords";
import {
  computeQualityScorecard,
  extractSanitizedLoanwordCandidates,
  lintClipSamples,
  type Layer1QuantitativeMetrics,
} from "../src/lib/ops-clip-quality-audit";
import { mergeWindowEdits } from "../src/lib/broll-rerender";
import { INTERMEDIATE_XFADE_X264_ARGS } from "../src/lib/render/fast-broll-compositor";

let passed = 0;
function check(name: string, ok: boolean, detail?: string) {
  assert.ok(ok, `${name}${detail ? ` — ${detail}` : ""}`);
  passed += 1;
  console.log(`  PASS: ${name}`);
}

function makeHealthyLayer1(): Layer1QuantitativeMetrics {
  return {
    windowHours: 24,
    unavailableSources: [],
    northStarLatest: {
      snapshotDate: "2026-12-18",
      activeRecurringPayers: 13,
      activePayingCustomers: 35,
      activeCreators: 15,
      monthlyCreators: 10,
      annualCreators: 5,
      videoCreators: 12,
      scriptCreators: 2,
      imageCreators: 1,
    },
    northStarPrior: {
      snapshotDate: "2026-12-17",
      activeRecurringPayers: 13,
      activePayingCustomers: 35,
      activeCreators: 15,
      monthlyCreators: 10,
      annualCreators: 5,
      videoCreators: 12,
      scriptCreators: 2,
      imageCreators: 1,
    },
    supportTickets: {
      openCount: 0,
      openLast24hCount: 0,
      bySeverity: {},
      byCategory: {},
    },
    pipeline: {
      totalJobs: 23,
      doneJobs: 23,
      failedJobs: 0,
      canceledJobs: 0,
      inFlightJobs: 0,
      exportTotal: 23,
      exportDone: 23,
      exportFailed: 0,
      exportUserConfigFailed: 0,
      exportCompletionRatePct: 100,
      exportFailureRatePct: 0,
      renderLatencyP50Ms: 55_000,
      renderLatencyP95Ms: 95_000,
      renderLatencySampleCount: 23,
      timing: {
        queue: { eligibleJobs: 23, sampleCount: 23, missingCount: 0, invalidCount: 0, coveragePct: 100, targetMet: true, p50Ms: 2_000, p95Ms: 10_000 },
        processing: { eligibleJobs: 23, sampleCount: 23, missingCount: 0, invalidCount: 0, coveragePct: 100, targetMet: true, p50Ms: 55_000, p95Ms: 95_000 },
        endToEnd: { eligibleJobs: 23, sampleCount: 23, missingCount: 0, invalidCount: 0, coveragePct: 100, targetMet: true, p50Ms: 57_000, p95Ms: 105_000 },
      },
      timingByType: {
        create: {
          queue: { eligibleJobs: 13, sampleCount: 13, missingCount: 0, invalidCount: 0, coveragePct: 100, targetMet: true, p50Ms: 2_000, p95Ms: 10_000 },
          processing: { eligibleJobs: 13, sampleCount: 13, missingCount: 0, invalidCount: 0, coveragePct: 100, targetMet: true, p50Ms: 60_000, p95Ms: 100_000 },
          endToEnd: { eligibleJobs: 13, sampleCount: 13, missingCount: 0, invalidCount: 0, coveragePct: 100, targetMet: true, p50Ms: 62_000, p95Ms: 110_000 },
        },
        export: {
          queue: { eligibleJobs: 10, sampleCount: 10, missingCount: 0, invalidCount: 0, coveragePct: 100, targetMet: true, p50Ms: 2_000, p95Ms: 8_000 },
          processing: { eligibleJobs: 10, sampleCount: 10, missingCount: 0, invalidCount: 0, coveragePct: 100, targetMet: true, p50Ms: 50_000, p95Ms: 90_000 },
          endToEnd: { eligibleJobs: 10, sampleCount: 10, missingCount: 0, invalidCount: 0, coveragePct: 100, targetMet: true, p50Ms: 52_000, p95Ms: 98_000 },
        },
        other: {
          queue: { eligibleJobs: 0, sampleCount: 0, missingCount: 0, invalidCount: 0, coveragePct: null, targetMet: null, p50Ms: null, p95Ms: null },
          processing: { eligibleJobs: 0, sampleCount: 0, missingCount: 0, invalidCount: 0, coveragePct: null, targetMet: null, p50Ms: null, p95Ms: null },
          endToEnd: { eligibleJobs: 0, sampleCount: 0, missingCount: 0, invalidCount: 0, coveragePct: null, targetMet: null, p50Ms: null, p95Ms: null },
        },
      },
    },
    subtitleSync: {
      acousticTotal: 2,
      acousticApplied: 2,
      acousticFailed: 0,
      acousticTimeout: 0,
      acousticMedianDisagreeMs: 120,
      acousticMaxDisagreeMs: 300,
      acousticDisagreeSampleCount: 2,
      verificationTotal: 2,
      verificationAligned: 2,
      verificationMedianDeltaMs: null,
      verificationMaxDeltaMs: null,
      verificationDeltaSampleCount: 0,
      qualityReportCounts: {
        text_mismatch: 0,
        unverified_alignment: 0,
        card_exceeds_line_budget: 0,
      },
    },
    brollTelemetry: {
      fetchStockRuns: 4,
      fetchStockErrors: 0,
      visionRerankEligibleCount: 3,
      visionRerankUsedCount: 3,
      visionRerankFailedCount: 0,
      visionRerankRatePct: 100,
      dedupeRatio: 1,
      distinctAssetsTotal: 86,
      availableAssetsTotal: 86,
      noCandidateKeywordsTotal: 0,
      forcedFallbackTotal: 0,
      normalizeAvgMs: null,
      normalizeP50Ms: 895,
      normalizeP95Ms: 3168,
      normalizeSampleCount: 4,
      normalizeEvidenceComplete: true,
    },
    openingOutcomes: null,
  };
}

console.log("[1] Thai loanword seeds: ชิลล์, คาปา, โดรน");
{
  for (const word of ["ชิลล์", "คาปา", "โดรน"]) {
    check(`${word} is present in THAI_LOANWORDS`, THAI_LOANWORDS.includes(word));
  }
  const sampleText = "ใครสายชิลล์ต้องลองบัดกรีคาปากับแบตโดรนก่อนบิน";
  const matched = loanwordSpans(sampleText).map((s) => sampleText.slice(s.start, s.end));
  check(
    "loanwordSpans keeps ชิลล์, คาปา, and โดรน intact in context",
    matched.includes("ชิลล์") && matched.includes("คาปา") && matched.includes("โดรน"),
    JSON.stringify(matched),
  );
  const candidates = extractSanitizedLoanwordCandidates([
    { clipId: "c1", texts: [sampleText] },
  ]);
  const blocked = ["ชิลล์", "ใครสายชิ", "คาปา", "บัดกรีคา", "บัดกรีคาปา", "ตโดรน", "แบตโด"];
  check(
    "fragment families for ชิลล์ / คาปา / โดรน no longer surface as candidates",
    !candidates.some((c) => blocked.includes(c.candidate)),
    JSON.stringify(candidates),
  );
}

console.log("[2] Auto Mix photo fallback & live procedural Motion B-Roll scorecard observability");
{
  const l2 = lintClipSamples([
    {
      rawId: "automix-with-photo-and-motion",
      audioDurationMs: 18_000,
      renderConfig: {
        bgmFile: "/music/upbeat.mp3",
        bgmVolume: 0.2,
        bgmDuckSegments: [{ startMs: 0, endMs: 18_000 }],
        headlineHook: { enabled: true, headline: "ทดสอบคุณภาพ", topPercent: 20 },
        sfxMode: "subtle",
        subtitleHighlightKeywords: true,
        subtitleStatCards: false,
        keywordPopups: [
          { text: "ซับหนึ่ง", start: 0, end: 90 },
          { text: "ซับสอง", start: 90, end: 180 },
          { text: "ซับสาม", start: 180, end: 270 },
          { text: "ซับสี่", start: 270, end: 360 },
          { text: "ซับห้า", start: 360, end: 450 },
          { text: "ซับหก", start: 450, end: 535 },
        ],
        bgVideos: [
          { src: "/api/stocks/stock-u1-12345.mp4", provider: "pexels", start: 0, end: 3.0, relevanceScore: 11 },
          // Legacy Auto Mix Pexels photo fallback (8B offset, no selectionReason yet)
          { src: "/api/stocks/stock-u1-abcdef123456-uuid-8000000000.mp4", provider: "pexels", start: 3.0, end: 6.0 },
          // New Auto Mix photo fallback with explicit selectionReason
          { src: "/api/stocks/stock-u1-photo-1.mp4", provider: "pexels", selectionReason: "auto-mix-photo:pexels-photo", start: 6.0, end: 9.0 },
          // Live procedural Motion B-Roll beat
          {
            src: "motion://hyperframe.kinetic-stat",
            provider: "motion",
            motionTemplate: { templateId: "hyperframe.kinetic-stat", title: "Stat" },
            start: 9.0,
            end: 12.0,
          },
          // RunPod AI still
          { src: "/api/stocks/stock-u1-2200000001.mp4", provider: "runpod", start: 12.0, end: 15.0 },
          // Unsplash photo fallback
          { src: "/api/stocks/stock-u1-3000000002.mp4", provider: "unsplash", start: 15.0, end: 18.0 },
        ],
      },
    },
  ]);

  const clip = l2.clipResults[0]!;
  check(
    "Auto Mix clip with photo fallbacks + live motion beat has complete brollQuality evidence",
    clip.evidence?.brollQuality === true && clip.defects.length === 0,
    JSON.stringify({ evidence: clip.evidence, defects: clip.defects }),
  );
  const scorecard = computeQualityScorecard(makeHealthyLayer1(), l2);
  check(
    "Composite overall and B-Roll pillar produce numeric scores",
    scorecard.pillars.brollQuality !== null && scorecard.overallScore !== null,
    JSON.stringify(scorecard),
  );

  // Strictness still holds for regular stock video without relevanceScore & bare motion:// fixture
  const strictStock = lintClipSamples([
    {
      rawId: "unscored-stock-video",
      renderConfig: {
        bgVideos: [{ src: "/api/stocks/stock-u1-987654.mp4", provider: "pexels", start: 0, end: 3.5 }],
      },
    },
  ]);
  check(
    "Unscored regular Pexels video still keeps brollQuality=false",
    strictStock.clipResults[0]?.evidence?.brollQuality === false,
  );
  const bareMotion = lintClipSamples([
    {
      rawId: "bare-motion-fixture",
      renderConfig: {
        bgVideos: [{ src: "motion://fixture", start: 0, end: 3.0 }],
      },
    },
  ]);
  check(
    "Bare motion://fixture without provider/motionTemplate still keeps brollQuality=false",
    bareMotion.clipResults[0]?.evidence?.brollQuality === false,
  );
}

console.log("[3] Customer upload B-roll deduplication & multi-window clipOffset stepping");
{
  const uploadRepeatLint = lintClipSamples([
    {
      rawId: "external-upload-repeat",
      audioDurationMs: 12_000,
      renderConfig: {
        bgmFile: null,
        headlineHook: null,
        sfxMode: "none",
        keywordPopups: [{ text: "ทดสอบ", start: 0, end: 350 }],
        bgVideos: [
          { src: "/api/stocks/broll-upload-u1-clip.mp4", start: 0, end: 3.0, clipOffset: 0 },
          { src: "/api/stocks/broll-upload-u1-clip.mp4", start: 3.0, end: 6.0, clipOffset: 0 },
          { src: "/api/stocks/broll-upload-u1-clip.mp4", start: 6.0, end: 9.0, clipOffset: 0 },
        ],
      },
    },
  ]);
  check(
    "Customer-uploaded B-roll does not trigger auto-stock broll_repeated_asset",
    uploadRepeatLint.defectCounts.broll_repeated_asset === 0,
    JSON.stringify(uploadRepeatLint.defectCounts),
  );

  const stockRepeatLint = lintClipSamples([
    {
      rawId: "stock-repeat-still-flagged",
      renderConfig: {
        bgVideos: [
          { src: "/api/stocks/stock-u1-55555.mp4", provider: "pexels", relevanceScore: 10, start: 0, end: 3.0, clipOffset: 0 },
          { src: "/api/stocks/stock-u1-55555.mp4", provider: "pexels", relevanceScore: 10, start: 3.0, end: 6.0, clipOffset: 0 },
        ],
      },
    },
  ]);
  check(
    "Overlapping stock video repeat still triggers broll_repeated_asset",
    stockRepeatLint.defectCounts.broll_repeated_asset === 1,
    JSON.stringify(stockRepeatLint.defectCounts),
  );

  // mergeWindowEdits advances clipOffset across consecutive windows sharing one 11.5s video
  const sourceWindows = [
    { src: "", start: 0, end: 2.0, brollEnabled: false },
    { src: "", start: 2.0, end: 4.0, brollEnabled: false },
    { src: "", start: 4.0, end: 7.167, brollEnabled: false },
    { src: "", start: 7.167, end: 9.167, brollEnabled: false },
    { src: "", start: 9.167, end: 11.167, brollEnabled: false },
    { src: "", start: 11.167, end: 13.167, brollEnabled: false },
  ];
  const merged = mergeWindowEdits(
    sourceWindows,
    sourceWindows.map((_, index) => ({
      index,
      src: "/api/stocks/broll-upload-u1-11s.mp4",
      clipDuration: 11.5,
    })),
  );
  assert.ok("bgVideos" in merged, "expected merged bgVideos");
  const offsets = merged.bgVideos.map((w) => w.clipOffset);
  check(
    "mergeWindowEdits steps clipOffset through 11.5s video and wraps cleanly",
    JSON.stringify(offsets) === JSON.stringify([0, 2, 4, 7.167, 9.167, 0]),
    JSON.stringify(offsets),
  );

  // Still images always stay at clipOffset: 0
  const stillMerged = mergeWindowEdits(
    sourceWindows.slice(0, 3),
    [0, 1, 2].map((index) => ({
      index,
      src: "/api/stocks/broll-upload-u1-still.mp4",
      clipDuration: 10,
      stillImage: true,
    })),
  );
  assert.ok("bgVideos" in stillMerged, "expected merged still bgVideos");
  check(
    "stillImage replacements stay at clipOffset 0 across multiple windows",
    stillMerged.bgVideos.every((w) => w.clipOffset === 0),
    JSON.stringify(stillMerged.bgVideos.map((w) => w.clipOffset)),
  );
}

console.log("[4] Fast-broll parallel intermediate xfade stitch & fetch-stock provenance");
{
  const presetIdx = INTERMEDIATE_XFADE_X264_ARGS.indexOf("-preset");
  const crfIdx = INTERMEDIATE_XFADE_X264_ARGS.indexOf("-crf");
  check(
    "INTERMEDIATE_XFADE_X264_ARGS uses -preset ultrafast -crf 16",
    presetIdx >= 0
      && INTERMEDIATE_XFADE_X264_ARGS[presetIdx + 1] === "ultrafast"
      && crfIdx >= 0
      && INTERMEDIATE_XFADE_X264_ARGS[crfIdx + 1] === "16",
  );
  const compositorSrc = fs.readFileSync(
    path.resolve(process.cwd(), "src/lib/render/fast-broll-compositor.ts"),
    "utf8",
  );
  check(
    "Stage 3 multi-batch stitch runs intermediate batches with bounded concurrency + INTERMEDIATE_XFADE_X264_ARGS",
    compositorSrc.includes("const stitchEncodeConfig = resolveFastBrollEncodeConfig(env);")
      && compositorSrc.includes("...INTERMEDIATE_XFADE_X264_ARGS,")
      && compositorSrc.includes("Promise.all(Array.from({ length: batchWorkerCount }, () => runBatchWorker()))"),
  );
  const fetchStockSrc = fs.readFileSync(
    path.resolve(process.cwd(), "src/app/api/videos/fetch-stock/route.ts"),
    "utf8",
  );
  check(
    "fetch-stock persists auto-mix-photo selectionReason on Auto Mix photo fallbacks",
    fetchStockSrc.includes("selectionReason: `auto-mix-photo:${provider}`"),
  );
}

console.log(`\nHERO-201 verification complete: ${passed} passed, 0 failed.`);
