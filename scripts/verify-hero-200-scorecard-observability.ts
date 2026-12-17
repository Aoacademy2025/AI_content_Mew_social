#!/usr/bin/env tsx
/**
 * HERO-200 regression verifier:
 * 1. `ปิคนิก` is seeded in THAI_LOANWORDS, stays intact in `loanwordSpans`, and no longer
 *    surfaces fragmented candidates (`ปิคนิก`, `จัดปิ`, `ลานปิคนิก`, etc.) in the daily audit.
 * 2. `lintClipSample` + `computeQualityScorecard` treat customer-uploaded B-roll
 *    (`broll-upload-` / `provider: "upload"`), `timelineAligned` presenter cutaways, and
 *    prompt-generated AI stills (`provider: "runpod" | "kie-ai"`) as not requiring stock
 *    ranker `relevanceScore`, while keeping strict missing-relevance rejection for stock
 *    segments and `motion://` fixtures.
 * 3. Explicit disabled config fields (`bgmFile: null`, `headlineHook: null`, `sfxMode: "none"`,
 *    `subtitleHighlightKeywords: false`, `subtitleStatCards: false`) satisfy `evidence-v2`
 *    and yield numeric pillar + composite scores instead of `unknown`.
 * 4. `runWithSshAuditRetry` retries transient SSH/SQLite failures and fails fast on
 *    deterministic SQL errors or truncated envelopes.
 * 5. `src/app/api/videos/render/route.ts` persists explicit disabled fields instead of
 *    dropping them as `undefined`.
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
import {
  isRetryableSshAuditError,
  runWithSshAuditRetry,
} from "./ops-daily-clip-quality-audit";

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
      snapshotDate: "2026-12-17",
      activeRecurringPayers: 13,
      activePayingCustomers: 35,
      activeCreators: 15,
      monthlyCreators: 10,
      annualCreators: 5,
      videoCreators: 13,
      scriptCreators: 2,
      imageCreators: 1,
    },
    northStarPrior: {
      snapshotDate: "2026-12-16",
      activeRecurringPayers: 13,
      activePayingCustomers: 35,
      activeCreators: 15,
      monthlyCreators: 10,
      annualCreators: 5,
      videoCreators: 13,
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
      totalJobs: 20,
      doneJobs: 20,
      failedJobs: 0,
      canceledJobs: 0,
      inFlightJobs: 0,
      exportTotal: 20,
      exportDone: 20,
      exportFailed: 0,
      exportUserConfigFailed: 0,
      exportCompletionRatePct: 100,
      exportFailureRatePct: 0,
      renderLatencyP50Ms: 50_000,
      renderLatencyP95Ms: 85_000,
      renderLatencySampleCount: 20,
      timing: {
        queue: {
          eligibleJobs: 20,
          sampleCount: 20,
          missingCount: 0,
          invalidCount: 0,
          coveragePct: 100,
          targetMet: true,
          p50Ms: 2_000,
          p95Ms: 3_500,
        },
        processing: {
          eligibleJobs: 20,
          sampleCount: 20,
          missingCount: 0,
          invalidCount: 0,
          coveragePct: 100,
          targetMet: true,
          p50Ms: 50_000,
          p95Ms: 85_000,
        },
        endToEnd: {
          eligibleJobs: 20,
          sampleCount: 20,
          missingCount: 0,
          invalidCount: 0,
          coveragePct: 100,
          targetMet: true,
          p50Ms: 52_000,
          p95Ms: 88_500,
        },
      },
      timingByType: {
        create: {
          queue: { eligibleJobs: 13, sampleCount: 13, missingCount: 0, invalidCount: 0, coveragePct: 100, targetMet: true, p50Ms: 2_000, p95Ms: 3_500 },
          processing: { eligibleJobs: 13, sampleCount: 13, missingCount: 0, invalidCount: 0, coveragePct: 100, targetMet: true, p50Ms: 50_000, p95Ms: 85_000 },
          endToEnd: { eligibleJobs: 13, sampleCount: 13, missingCount: 0, invalidCount: 0, coveragePct: 100, targetMet: true, p50Ms: 52_000, p95Ms: 88_500 },
        },
        export: {
          queue: { eligibleJobs: 7, sampleCount: 7, missingCount: 0, invalidCount: 0, coveragePct: 100, targetMet: true, p50Ms: 2_000, p95Ms: 3_000 },
          processing: { eligibleJobs: 7, sampleCount: 7, missingCount: 0, invalidCount: 0, coveragePct: 100, targetMet: true, p50Ms: 45_000, p95Ms: 80_000 },
          endToEnd: { eligibleJobs: 7, sampleCount: 7, missingCount: 0, invalidCount: 0, coveragePct: 100, targetMet: true, p50Ms: 47_000, p95Ms: 83_000 },
        },
        other: {
          queue: { eligibleJobs: 0, sampleCount: 0, missingCount: 0, invalidCount: 0, coveragePct: null, targetMet: null, p50Ms: null, p95Ms: null },
          processing: { eligibleJobs: 0, sampleCount: 0, missingCount: 0, invalidCount: 0, coveragePct: null, targetMet: null, p50Ms: null, p95Ms: null },
          endToEnd: { eligibleJobs: 0, sampleCount: 0, missingCount: 0, invalidCount: 0, coveragePct: null, targetMet: null, p50Ms: null, p95Ms: null },
        },
      },
    },
    subtitleSync: {
      acousticTotal: 1,
      acousticApplied: 1,
      acousticFailed: 0,
      acousticTimeout: 0,
      acousticMedianDisagreeMs: 120,
      acousticMaxDisagreeMs: 300,
      acousticDisagreeSampleCount: 1,
      verificationTotal: 1,
      verificationAligned: 1,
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
      fetchStockRuns: 1,
      fetchStockErrors: 0,
      visionRerankEligibleCount: 0,
      visionRerankUsedCount: 0,
      visionRerankFailedCount: 0,
      visionRerankRatePct: null,
      dedupeRatio: 1,
      distinctAssetsTotal: 8,
      availableAssetsTotal: 8,
      noCandidateKeywordsTotal: 0,
      forcedFallbackTotal: 0,
      normalizeAvgMs: null,
      normalizeP50Ms: 0,
      normalizeP95Ms: 0,
      normalizeSampleCount: 1,
      normalizeEvidenceComplete: true,
    },
    openingOutcomes: null,
  };
}

console.log("[1] Thai loanword seed: ปิคนิก");
{
  check("ปิคนิก is present in THAI_LOANWORDS", THAI_LOANWORDS.includes("ปิคนิก"));
  const sampleText = "ลองจัดปิคนิกที่ลานปิคนิกในสวน";
  const spans = loanwordSpans(sampleText);
  const matched = spans.map((s) => sampleText.slice(s.start, s.end));
  check("loanwordSpans keeps both occurrences of ปิคนิก intact", matched.filter((w) => w === "ปิคนิก").length === 2, JSON.stringify(matched));
  const candidates = extractSanitizedLoanwordCandidates([
    { clipId: "c1", texts: [sampleText] },
  ]);
  check("ปิคนิก fragment family no longer surfaces as loanword candidates", !candidates.some((c) => c.candidate.includes("ปิ")), JSON.stringify(candidates));
}

console.log("[2] Scorecard evidence with explicit disabled flags + mixed uploads/cutaways/AI stills");
{
  const l2 = lintClipSamples([
    {
      rawId: "prod-mixed-clip",
      audioDurationMs: 12_000,
      renderConfig: {
        bgmFile: null,
        bgmVolume: 0.12,
        headlineHook: null,
        sfxMode: "none",
        subtitleHighlightKeywords: false,
        subtitleStatCards: false,
        keywordPopups: [
          { text: "ซับทดสอบหนึ่ง", start: 0, end: 90 },
          { text: "ซับทดสอบสอง", start: 90, end: 180 },
          { text: "ซับทดสอบสาม", start: 180, end: 270 },
          { text: "ซับทดสอบสี่", start: 270, end: 355 },
        ],
        bgVideos: [
          { src: "/api/stocks/stock-1.mp4", provider: "pexels", start: 0, end: 3.0, relevanceScore: 12 },
          { src: "/api/stocks/broll-upload-123.mp4", start: 3.0, end: 6.0 },
          { src: "/api/stocks/stock-runpod-1.mp4", provider: "runpod", start: 6.0, end: 9.0 },
          { src: "/api/renders/avatar-cutaway.mp4", start: 9.0, end: 12.0, timelineAligned: true },
        ],
      },
    },
  ]);

  const clip = l2.clipResults[0]!;
  check("clip evidence is complete across all 3 content pillars", clip.evidence?.audioBgmSubSync === true && clip.evidence?.thaiTypography === true && clip.evidence?.brollQuality === true, JSON.stringify(clip.evidence));
  check("featureEvidence observes explicit disabled flags", Object.values(clip.featureEvidence ?? {}).every(Boolean), JSON.stringify(clip.featureEvidence));

  const scorecard = computeQualityScorecard(makeHealthyLayer1(), l2);
  check("all 4 pillars + informational + composite produce numeric scores", scorecard.overallScore !== null && scorecard.pillars.audioBgmSubSync !== null && scorecard.pillars.thaiTypography !== null && scorecard.pillars.brollQuality !== null && scorecard.pillars.speedReliability !== null && scorecard.pillars.viralPolishNorthStar !== null, JSON.stringify(scorecard));
}

console.log("[3] Strict evidence-v2 contract preserved for unscored stock & motion:// fixtures");
{
  const unscoredStock = lintClipSamples([
    {
      rawId: "unscored-stock",
      audioDurationMs: 6_000,
      renderConfig: {
        bgmFile: null,
        headlineHook: null,
        sfxMode: "none",
        keywordPopups: [{ text: "ทดสอบ", start: 0, end: 90 }],
        bgVideos: [{ src: "/api/stocks/stock-no-score.mp4", provider: "pexels", start: 0, end: 3.5 }],
      },
    },
  ]);
  check("stock segment without relevanceScore still keeps brollQuality unknown", unscoredStock.clipResults[0]?.evidence?.brollQuality === false);

  const motionOnly = lintClipSamples([
    { rawId: "motion", renderConfig: { bgVideos: [{ src: "motion://fixture", start: 0, end: 3 }] } },
  ]);
  check("motion:// fixture without relevanceScore still keeps brollQuality unknown", motionOnly.clipResults[0]?.evidence?.brollQuality === false);
}

console.log("[4] SSH audit retry logic");
{
  let transientCalls = 0;
  const okVal = runWithSshAuditRetry(() => {
    transientCalls += 1;
    if (transientCalls < 2) throw new Error("ssh heroai-audit-ro sql-ro exited with 255: Connection reset by peer");
    return "recovered";
  }, 3, () => {});
  check("retries transient SSH failure and recovers", okVal === "recovered" && transientCalls === 2);

  let deterministicCalls = 0;
  let threw = false;
  try {
    runWithSshAuditRetry(() => {
      deterministicCalls += 1;
      throw new Error("audit sql query failed: incomplete result");
    }, 3, () => {});
  } catch {
    threw = true;
  }
  check("fails immediately without retrying truncated envelope", threw && deterministicCalls === 1);
  check("classifies missing column SQL error as non-retryable", !isRetryableSshAuditError(new Error("OperationalError: no such column: foo")));
  check("classifies SQLite busy lock as retryable", isRetryableSshAuditError(new Error("OperationalError: database is locked")));
}

console.log("[5] Render route persists explicit disabled fields");
{
  const renderRoute = fs.readFileSync(
    path.resolve(process.cwd(), "src/app/api/videos/render/route.ts"),
    "utf8",
  );
  check("render route persists headlineHook: null when disabled", renderRoute.includes("headlineHook: normalizedHeadlineHook?.enabled ? normalizedHeadlineHook : null"));
  check("render route persists bgmFile ?? null on resolvedShortConfig", renderRoute.includes("safeBgmOrDrop(toAbsolute(resolveStockUrl(shortVideoConfig.bgmFile)))) ?? null"));
  check("render route persists explicit sfxMode fallback", renderRoute.includes(': "none"'));
  check("render route persists explicit subtitleHighlightKeywords & subtitleStatCards booleans", renderRoute.includes("subtitleHighlightKeywords: Boolean(subtitleOverlayConfig.subtitleHighlightKeywords)") && renderRoute.includes("subtitleStatCards: Boolean(subtitleOverlayConfig.subtitleStatCards)"));
}

console.log(`\nHERO-200 verification complete: ${passed} passed, 0 failed.`);
