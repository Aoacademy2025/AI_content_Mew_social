/**
 * Comprehensive verification harness for HERO-151:
 * Read-Only, Zero-PII Daily Production-Grade Clip Quality Audit.
 *
 * Tests:
 *  1. Thai typography linter (orphan tone/vowel marks, widow bottom line, spacing anomalies,
 *     card_exceeds_line_budget via src/lib/card-line-budget.ts, Markdown/raw ellipsis leakage)
 *  2. Card pacing linter (flash <400ms, stale >4500ms, overlapping timestamps)
 *  3. Subtitle-to-audio drift (>1.5s) & missing bgmDuckSegments when bgmFile is set
 *  4. HeadlineHook layout linter (>2 wrapped lines, >44 chars, safe-zone top/subtitle overlap)
 *  5. B-Roll metadata linter (low relevanceScore, repeated assets vs timelineAligned cutaways,
 *     shot pacing outside 2.5–4.5s)
 *  6. Clean studio-grade clip produces zero defects
 *  7. PII redaction in /admin/loanwords generic candidate extractor (rejects names, emails,
 *     URLs, phones, @handles, file paths, long phrases, and existing LoanwordStore entries)
 *  8. Weighted Quality Scorecard math (25/25/25/15/10 = 100, clamped 0..100, degrades on defects)
 *  9. 30-day anonymized trend log persistence, same-day upsert, >30-day pruning, DoD delta, Zero-PII
 * 10. Ephemeral keyframe Vision runner temp-dir cleanup in `finally` on BOTH success AND error
 * 11. End-to-end CLI execution against real temporary SQLite DB (`--source=sqlite`) AND `--source=json`,
 *     plus SQL contract checks (zero `json_each`, zero PII column reads, zero PII in stdout)
 */

import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  AUDIT_SCORE_WEIGHTS,
  aggregatePipelineJobMetrics,
  aggregateTelemetryMetrics,
  anonymizeId,
  brollPacingRangeSec,
  buildTrendEntry,
  computeDayOverDayDelta,
  computeQualityScorecard,
  containsPiiOrSensitivePattern,
  deriveTopOptimizations,
  extractSanitizedLoanwordCandidates,
  isSyntheticAuditJobId,
  isUserConfigFailureErrorCode,
  lintClipSample,
  lintClipSamples,
  parseTrendLog,
  parseVisionRubricJson,
  renderMarkdownReport,
  runEphemeralVisionClipAudit,
  serializeTrendLog,
  summarizeVisionScores,
  upsertAndPruneTrendLog,
  type ClipAuditSample,
  type DailyQualityTrendEntry,
  type Layer1QuantitativeMetrics,
} from "../src/lib/ops-clip-quality-audit";
import {
  HEADLINE_SUBTITLE_COLLISION_PERCENT,
  coordinateSubtitlePopups,
} from "../src/lib/face-safe-placement";
import {
  HEADLINE_HOOK_HALF_HEIGHT_PERCENT,
  SUBTITLE_BAND_HALF_HEIGHT_PERCENT,
} from "../src/lib/headline-hook";
import {
  buildReadOnlyAuditSql,
  parseCliArgs,
  parseJsonObjectLines,
  runDailyClipQualityAudit,
} from "./ops-daily-clip-quality-audit";

let passed = 0;
function check(label: string, cond: boolean, detail = ""): void {
  if (!cond) {
    throw new Error(`FAIL: ${label}${detail ? ` — ${detail}` : ""}`);
  }
  passed += 1;
  console.log(`✓ ${label}`);
}

function makeCleanSample(rawId = "job_clean_001"): ClipAuditSample {
  return {
    rawId,
    fps: 30,
    subtitleCardMode: "sentence",
    subtitleSize: 80,
    subtitleVerticalPos: 82,
    audioDurationMs: 12_000,
    renderConfig: {
      durationInFrames: 360,
      bgmFile: "/music/lofi-upbeat.mp3",
      bgmVolume: 0.18,
      bgmDuckSegments: [
        { startMs: 0, endMs: 5500 },
        { startMs: 6000, endMs: 11_600 },
      ],
      subtitleHighlightKeywords: true,
      subtitleStatCards: true,
      sfxMode: "subtle",
      headlineHook: {
        enabled: true,
        headline: "3 เทคนิคทำคลิปให้คนดูจบ",
        durationMs: 3000,
        preset: "banner",
        topPercent: 20,
      },
      keywordPopups: [
        { text: "เริ่มคลิปให้ดึงดูดใจทันที", start: 0, end: 90, size: 80, color: "#FFFFFF", isHighlight: true },
        { text: "จัดจังหวะภาพเปลี่ยนทุกสามวิ", start: 90, end: 180, size: 80, color: "#FFFFFF", isHighlight: false },
        { text: "ใส่ซับไทยชัดอ่านง่ายมาก", start: 180, end: 270, size: 80, color: "#FFFFFF", isHighlight: false },
        { text: "ลองนำไปปรับใช้กับคลิปคุณ", start: 270, end: 355, size: 80, color: "#FFD700", isHighlight: true },
      ],
      bgVideos: [
        { src: "https://cdn.pexels.com/video/1001.mp4", start: 0, end: 3.5, relevanceScore: 4, provider: "pexels" },
        { src: "motion://stat-spotlight", start: 3.5, end: 7.0, relevanceScore: 5, provider: "motion" },
        { src: "https://cdn.pexels.com/video/1002.mp4", start: 7.0, end: 11.0, relevanceScore: 3, provider: "pexels" },
      ],
    },
  };
}

function makeHealthyLayer1(): Layer1QuantitativeMetrics {
  return {
    northStarLatest: {
      snapshotDate: "2026-12-03",
      activeRecurringPayers: 120,
      activePayingCustomers: 165,
      activeCreators: 210,
      monthlyCreators: 140,
      annualCreators: 70,
      videoCreators: 180,
      scriptCreators: 90,
      imageCreators: 75,
    },
    northStarPrior: {
      snapshotDate: "2026-12-02",
      activeRecurringPayers: 118,
      activePayingCustomers: 160,
      activeCreators: 202,
      monthlyCreators: 136,
      annualCreators: 66,
      videoCreators: 175,
      scriptCreators: 88,
      imageCreators: 70,
    },
    supportTickets: {
      openCount: 1,
      openLast24hCount: 0,
      bySeverity: { low: 1 },
      byCategory: { billing: 1 },
    },
    pipeline: {
      ...aggregatePipelineJobMetrics(Array.from({ length: 99 }, (_, i) => ({
        id: `timing-${i}`, type: "export", status: "done", createdAt: 1000, startedAt: 2000, finishedAt: 30000,
      }))),
      totalJobs: 100,
      doneJobs: 99,
      failedJobs: 0,
      canceledJobs: 1,
      inFlightJobs: 0,
      exportTotal: 99,
      exportDone: 99,
      exportFailed: 0,
      exportCompletionRatePct: 100,
      exportFailureRatePct: 0,
      renderLatencyP50Ms: 28_000,
      renderLatencyP95Ms: 62_000,
      renderLatencySampleCount: 99,
    },
    subtitleSync: {
      acousticTotal: 80,
      acousticApplied: 78,
      acousticAligned: 78,
      acousticFailed: 0,
      acousticTimeout: 0,
      acousticDisagreementMedianMs: 42,
      acousticDisagreementMaxMs: 180,
      verificationTotal: 80,
      verificationAligned: 79,
      verificationTimeout: 0,
      verificationFailed: 0,
      verificationMedianDeltaMs: 55,
      verificationMaxDeltaMs: 240,
      qualityReportTotal: 0,
      qualityReportCounts: {
        text_mismatch: 0,
        unverified_alignment: 0,
        card_exceeds_line_budget: 0,
        other: 0,
      },
    },
    brollTelemetry: {
      fetchStockRuns: 60,
      fetchStockErrors: 0,
      visionRerankUsedCount: 54,
      visionRerankFailedCount: 0,
      visionRerankRatePct: 90,
      availableAssetTotal: 300,
      distinctAssetTotal: 294,
      dedupeRatio: 0.98,
      noCandidateKeywordsTotal: 2,
      forcedFallbackTotal: 0,
      normalizeP50Ms: 2_800,
      normalizeP95Ms: 6_400,
      normalizeAvgMs: 3_100,
      normalizeEvidenceComplete: true,
      normalizeRanCount: 40,
      normalizeSkippedCount: 180,
      normalizeFailedCount: 0,
    },
    viralPolish: {
      sampledClips: 1,
      headlineHookCount: 1,
      keywordHighlightCount: 1,
      statCardsCount: 1,
      motionBrollCount: 1,
      subtleSfxCount: 1,
      headlineHookRatePct: 100,
      keywordHighlightRatePct: 100,
      statCardsRatePct: 100,
      motionBrollRatePct: 100,
      subtleSfxRatePct: 100,
    },
  };
}

async function main(): Promise<void> {
  console.log("\n[0] Timing evidence regressions");
  {
    const empty = aggregatePipelineJobMetrics([]);
    const missing = aggregatePipelineJobMetrics([
      { id: "missing", type: "export", status: "done", createdAt: 1000, finishedAt: 22000 },
    ]);
    check("missing start is not silently substituted with creation time", missing.renderLatencySampleCount === 0);
    check("empty reliability denominator stays unknown", empty.exportCompletionRatePct === null);
    const missingCard = computeQualityScorecard({ ...makeHealthyLayer1(), pipeline: missing }, lintClipSamples([makeCleanSample()]));
    check("missing timing cannot award verified speed or overall grade", missingCard.pillars.speedReliability === null && missingCard.overallScore === null);
    const base = Date.parse("2026-12-01T00:00:00Z");
    const mixed = aggregatePipelineJobMetrics([
      { id: "long", type: "create", status: "done", createdAt: base, startedAt: String(base + 1000), finishedAt: new Date(base + 7201000).toISOString() },
      { id: "short", type: "export", status: "done", createdAt: "2026-12-01 00:00:00.000", startedAt: base + 2000, finishedAt: base + 12000 },
      { id: "bad", type: "export", status: "done", createdAt: base, startedAt: base - 1, finishedAt: base + 10000 },
      { id: "hero155-test", type: "export", status: "done", createdAt: base, startedAt: base, finishedAt: base + 5 },
    ]);
    check("long processing duration is included", mixed.renderLatencyP95Ms === 7200000);
    check("completed jobs are the timing coverage denominator", mixed.timing?.processing.eligibleJobs === 3 && mixed.timing.processing.sampleCount === 2);
    check("queue and processing are separate by type", mixed.timingByType?.create.queue.p50Ms === 1000 && mixed.timingByType.export.processing.p50Ms === 10000);
    check("invalid ordering is counted explicitly", mixed.timing?.processing.invalidCount === 1);
    check("coverage below 95 percent is unmet", mixed.timing?.processing.targetMet === false);
    const partialDiagnostics = aggregateTelemetryMetrics([
      { name: "subtitle_verification_done", status: "aligned", medianAbsStartDeltaMs: 30 },
      { name: "subtitle_verification_done", status: "timeout" },
    ]);
    check("clock statistics expose their actual sample denominator", partialDiagnostics.subtitleSync.verificationDeltaSampleCount === 1 && partialDiagnostics.subtitleSync.verificationTotal === 2);
    const legacySpeed = computeQualityScorecard(makeHealthyLayer1(), lintClipSamples([makeCleanSample()]));
    check("speed is explicitly provisional even when 95 percent coverage target is met", legacySpeed.speedEvidence === "sufficient_coverage");

  }
  console.log("\n[1] Clean Clip Reference Baseline");
  {
    const clean = lintClipSample(makeCleanSample());
    check("clean clip has zero defects", clean.defects.length === 0, JSON.stringify(clean.defects));
    check("clean clip rawId is anonymized (never leaks raw ID)", !clean.clipAnonId.includes("job_clean_001") && clean.clipAnonId.startsWith("clip_"));
    check(
      "clean clip detects all 5 Viral Polish features",
      clean.hasHeadlineHook && clean.hasKeywordHighlight && clean.hasStatCards && clean.hasMotionBroll && clean.hasSubtleSfx,
    );
  }

  console.log("\n[2] Thai Typography, Line-Budget & Markdown Linter Rules");
  {
    // 2a. Orphan leading tone mark & trailing preposed vowel
    const orphanLead = lintClipSample({
      rawId: "clip_orphan_lead",
      renderConfig: {
        keywordPopups: [
          { text: "\u0E49เริ่มประโยคผิดพลาด", start: 0, end: 60, size: 80, color: "#FFF", isHighlight: false },
        ],
      },
    });
    check("detects leading orphan Thai tone mark", orphanLead.defects.some((d) => d.code === "thai_orphan_mark"));

    const orphanTrail = lintClipSample({
      rawId: "clip_orphan_trail",
      renderConfig: {
        keywordPopups: [
          { text: "ตัวอย่างสระหลุดท้ายบรรทัดเ", start: 0, end: 60, size: 80, color: "#FFF", isHighlight: false },
        ],
      },
    });
    check("detects trailing orphan Thai preposed vowel (เ)", orphanTrail.defects.some((d) => d.code === "thai_orphan_mark"));

    // 2b. Single-syllable widow bottom line
    const widow = lintClipSample({
      rawId: "clip_widow",
      renderConfig: {
        keywordPopups: [
          { text: "เทคนิคการวางซับไตเติลให้คนอ่านง่าย\nนะ", start: 0, end: 75, size: 80, color: "#FFF", isHighlight: false },
        ],
      },
    });
    check("detects single-syllable Thai widow bottom line", widow.defects.some((d) => d.code === "thai_widow_line"));

    // 2c. Spacing anomalies (double space + stray space before Thai combining vowel/tone)
    const spacingDouble = lintClipSample({
      rawId: "clip_spacing_1",
      renderConfig: {
        keywordPopups: [
          { text: "ข้อความมี  เว้นวรรคซ้อน", start: 0, end: 60, size: 80, color: "#FFF", isHighlight: false },
        ],
      },
    });
    check("detects double spaces", spacingDouble.defects.some((d) => d.code === "thai_spacing_anomaly"));

    const spacingBeforeMark = lintClipSample({
      rawId: "clip_spacing_2",
      renderConfig: {
        keywordPopups: [
          { text: "คำที \u0E48เว้นวรรคก่อนวรรณยุกต์", start: 0, end: 60, size: 80, color: "#FFF", isHighlight: false },
        ],
      },
    });
    check("detects stray space before Thai tone mark", spacingBeforeMark.defects.some((d) => d.code === "thai_spacing_anomaly"));

    // 2d. Card exceeds line budget (reusing src/lib/card-line-budget.ts)
    const budgetOverflow = lintClipSample({
      rawId: "clip_overflow",
      subtitleCardMode: "sentence",
      subtitleSize: 80,
      renderConfig: {
        keywordPopups: [
          {
            text: "ประโยคนี้ยาวมากเกินงบประมาณสองบรรทัดของระบบการ์ดซับไตเติลในหน้าจอแนวตั้งสำหรับวิดีโอสั้นอย่างแน่นอน",
            start: 0,
            end: 90,
            size: 80,
            color: "#FFF",
            isHighlight: false,
          },
        ],
      },
    });
    check("detects card_exceeds_line_budget overflow", budgetOverflow.defects.some((d) => d.code === "card_exceeds_line_budget"));

    // 2e. Stray Markdown & raw ellipsis leakage
    const mdCards = lintClipSample({
      rawId: "clip_md",
      renderConfig: {
        keywordPopups: [
          { text: "**หัวข้อสำคัญ** ที่หลุดมาร์กดาวน์", start: 0, end: 60, size: 80, color: "#FFF", isHighlight: false },
          { text: "__ขีดเส้นใต้__ และ ### หัวข้อย่อย", start: 60, end: 120, size: 80, color: "#FFF", isHighlight: false },
          { text: "ข้อความที่จบด้วยจุดสามจุด...", start: 120, end: 180, size: 80, color: "#FFF", isHighlight: false },
        ],
      },
    });
    const mdCount = mdCards.defects.filter((d) => d.code === "markdown_leakage").length;
    check("detects **, __, ###, and raw ... markdown leakage", mdCount === 3, `got ${mdCount}`);
  }

  console.log("\n[3] Card Pacing, Subtitle-Audio Sync & BGM Ducking Rules");
  {
    const pacingClip = lintClipSample({
      rawId: "clip_pacing",
      fps: 30,
      audioDurationMs: 12_000,
      renderConfig: {
        bgmFile: "/music/track.mp3",
        bgmVolume: 0.2,
        bgmDuckSegments: [],
        keywordPopups: [
          { text: "สั้นเกินไป", start: 0, end: 9, size: 80, color: "#FFF", isHighlight: false }, // 300ms (<400ms)
          { text: "ซ้อนทับและค้างนานเกินกำหนด", start: 6, end: 165, size: 80, color: "#FFF", isHighlight: false }, // starts at 200ms < 300ms (overlap) & lasts 5300ms (>4500ms)
        ],
      },
    });
    check("detects flash card (<400ms)", pacingClip.defects.some((d) => d.code === "card_flash"));
    check("detects stale hold (>4500ms)", pacingClip.defects.some((d) => d.code === "card_stale_hold"));
    check("detects overlapping timestamps", pacingClip.defects.some((d) => d.code === "card_overlap"));
    check("detects subtitle-audio drift (>1.5s before audioDurationMs)", pacingClip.defects.some((d) => d.code === "subtitle_audio_drift"));
    check("detects missing bgmDuckSegments when bgmFile is set", pacingClip.defects.some((d) => d.code === "missing_bgm_duck_segments"));
  }

  console.log("\n[4] HeadlineHook Layout & Safe-Zone Rules");
  {
    const badHeadline = lintClipSample({
      rawId: "clip_headline",
      subtitleVerticalPos: 82,
      renderConfig: {
        headlineHook: {
          enabled: true,
          headline: "บรรทัดหนึ่งยาวมากเกินไป\nบรรทัดสองก็ยังยาวเกินไป\nบรรทัดสามเกินสองบรรทัดชัดเจนมากเลยครับ",
          durationMs: 3000,
          preset: "viral",
          topPercent: 8, // < 13% safe top margin!
        },
        keywordPopups: [
          { text: "ซับปกติ", start: 0, end: 60, size: 80, color: "#FFF", isHighlight: false },
        ],
      },
    });
    check("detects headline_too_long (>64 chars, the save/export cap)", badHeadline.defects.some((d) => d.code === "headline_too_long"));

    // HERO-176: auto headlines stop at 44 chars (HERO-159), but a creator may type up to 64 and
    // the product keeps it. A typed 46-char headline is not a defect; 65 chars is.
    const typedHeadline = (chars: number) => lintClipSample({
      rawId: `clip_headline_typed_${chars}`,
      fps: 30,
      subtitleVerticalPos: 82,
      renderConfig: {
        headlineHook: { enabled: true, headline: "ก".repeat(chars), durationMs: 3000, preset: "viral", topPercent: 20 },
      },
    }).defects.some((d) => d.code === "headline_too_long");
    check("HERO-176: a typed 46-char headline is not headline_too_long", !typedHeadline(46));
    check("HERO-176: a 64-char headline is not headline_too_long", !typedHeadline(64));
    check("HERO-176: a 65-char headline is headline_too_long", typedHeadline(65));
    check("detects headline_exceeds_two_lines (>2 wrapped lines)", badHeadline.defects.some((d) => d.code === "headline_exceeds_two_lines"));
    check("detects headline_safe_zone_overlap (topPercent=8%)", badHeadline.defects.some((d) => d.code === "headline_safe_zone_overlap"));

    // Production shape (2026-12-08): the creator placed subtitles at the top (20%) and the
    // headline sits at its default 20%. The renderer hides every subtitle card that close to the
    // headline until the headline ends, so nothing overlaps on screen and nothing is a defect.
    const topSubtitlePopups = [
      { text: "การ์ดแรก", start: 0, end: 53, size: 80, color: "#FFF", isHighlight: true, topPercent: 20 },
      { text: "การ์ดสอง", start: 54, end: 98, size: 80, color: "#FFF", isHighlight: false, topPercent: 20 },
      { text: "การ์ดสาม", start: 101, end: 125, size: 80, color: "#FFF", isHighlight: false, topPercent: 20 },
    ];
    const headlineAtTop = { enabled: true, headline: "หัวข้อสั้น", durationMs: 3000, preset: "viral", topPercent: 20 };
    const hookEndFrame = 90;
    const rendered = coordinateSubtitlePopups({
      popups: topSubtitlePopups,
      fps: 30,
      headlineHook: headlineAtTop,
      hookEndFrame,
    });
    check(
      "renderer hides subtitle cards that share the headline's band until the headline ends",
      rendered.length === 2 && rendered.every((entry) => entry.visibleStart >= hookEndFrame),
      JSON.stringify(rendered.map((entry) => entry.visibleStart)),
    );
    const hiddenSubHeadline = lintClipSample({
      rawId: "clip_headline_sub_hidden",
      renderConfig: { headlineHook: headlineAtTop, keywordPopups: topSubtitlePopups },
    });
    check(
      "does not flag a headline whose subtitles the renderer hides (subtitle 20%, headline 20%)",
      !hiddenSubHeadline.defects.some((d) => d.code === "headline_safe_zone_overlap"),
    );
    const nearSubHeadline = lintClipSample({
      rawId: "clip_headline_sub_near",
      subtitleVerticalPos: 32,
      renderConfig: {
        headlineHook: { ...headlineAtTop, preset: "banner", topPercent: 25 },
        keywordPopups: [
          { text: "ซับอยู่สูง", start: 0, end: 60, size: 80, color: "#FFF", isHighlight: false },
        ],
      },
    });
    check(
      "does not flag a headline 7% from the subtitle band (renderer hides the subtitle)",
      !nearSubHeadline.defects.some((d) => d.code === "headline_safe_zone_overlap"),
    );
    check(
      "renderer hide distance covers the headline + subtitle reserved bands",
      HEADLINE_SUBTITLE_COLLISION_PERCENT
        >= HEADLINE_HOOK_HALF_HEIGHT_PERCENT + SUBTITLE_BAND_HALF_HEIGHT_PERCENT,
    );
  }

  console.log("\n[5] B-Roll Metadata & Pacing Rules");
  {
    const badBroll = lintClipSample({
      rawId: "clip_broll",
      renderConfig: {
        bgVideos: [
          { src: "https://cdn.pexels.com/video/dup-1.mp4", start: 0, end: 1.5, relevanceScore: 0, provider: "pexels" }, // low rel + <2.5s
          { src: "https://cdn.pexels.com/video/dup-1.mp4?v=2", start: 1.5, end: 7.5, relevanceScore: 0.3, provider: "pexels" }, // repeated + low rel + >4.5s
          // Presenter cutaway repeats with timelineAligned=true should NOT trigger repeated asset!
          { src: "/renders/presenter.mp4", start: 7.5, end: 10.5, timelineAligned: true, provider: "upload" },
          { src: "/renders/presenter.mp4", start: 10.5, end: 13.5, timelineAligned: true, provider: "upload" },
        ],
      },
    });
    check("detects broll_low_relevance (<0.5)", badBroll.defects.filter((d) => d.code === "broll_low_relevance").length === 2);
    check("detects broll_repeated_asset (ignores timelineAligned presenter)", badBroll.defects.filter((d) => d.code === "broll_repeated_asset").length === 1);

    // The curated vault scores a still between its own floor and 1; stock clips score in ranker
    // points (2-22). One threshold for both flagged almost every vault pick and no stock pick.
    const vaultBroll = lintClipSample({
      rawId: "clip_vault",
      renderConfig: {
        bgVideos: [
          { src: "/vault/a.jpg", start: 0, end: 3.5, relevanceScore: 0.34, provider: "vault" }, // an ordinary vault pick
          { src: "/vault/b.jpg", start: 3.5, end: 7, relevanceScore: 0.22, provider: "vault" }, // exactly at the vault floor
          { src: "/vault/c.jpg", start: 7, end: 10.5, relevanceScore: 0.1, provider: "vault" }, // under the floor: should never ship
          { src: "https://cdn.pexels.com/video/low.mp4", start: 10.5, end: 14, relevanceScore: 0.3, provider: "pexels" },
        ],
      },
    });
    const vaultLowRelevance = vaultBroll.defects.filter((d) => d.code === "broll_low_relevance");
    check(
      "broll_low_relevance reads a vault still on the vault's own scale",
      vaultLowRelevance.length === 2 && vaultLowRelevance.every((d) => d.index === 2 || d.index === 3),
      JSON.stringify(vaultLowRelevance),
    );
    check("detects broll_pacing_out_of_range (<2.5s and >4.5s)", badBroll.defects.filter((d) => d.code === "broll_pacing_out_of_range").length === 2);

    // The shot target follows the template's pacing: a fast Style Pack cuts down to the product's
    // own 2 s floor on purpose, a slow one holds longer. Shot lengths below are a real news-fast
    // clip (2026-12-08).
    const shots = (durations: number[]) => {
      let cursor = 0;
      return durations.map((dur, i) => {
        const seg = { src: `https://cdn.pexels.com/video/shot-${i}.mp4`, start: cursor, end: cursor + dur, provider: "pexels" };
        cursor += dur;
        return seg;
      });
    };
    const pacingDefects = (templateId: string | null, durations: number[]) =>
      lintClipSample({ rawId: `clip_pacing_${templateId}_${durations.join("_")}`, templateId, renderConfig: { bgVideos: shots(durations) } })
        .defects.filter((d) => d.code === "broll_pacing_out_of_range").length;
    const newsFastShots = [2.2, 2.2, 2.32, 2.2, 2.2, 2.2, 3.72, 3.5];
    check("pacing target is 2.5–4.5s without a template", pacingDefects(null, newsFastShots) === 6);
    check("fast template (news-fast): 2.0–2.5s shots are on target", pacingDefects("news-fast", newsFastShots) === 0);
    check("fast template still flags strobing (<2.0s) and stale (>4.5s) shots", pacingDefects("news-fast", [1.8, 3, 4.8]) === 2);
    check("slow template (premium-product): shots up to 7.2s are on target", pacingDefects("premium-product", [3, 6, 7.2]) === 0);
    check("slow template still flags shots <2.5s and >7.2s", pacingDefects("premium-product", [2.2, 7.5]) === 2);
    check("normal template (thai-ghost) keeps 2.5–4.5s", pacingDefects("thai-ghost", [2.2, 3, 4.8]) === 2);
    check("unknown template id falls back to 2.5–4.5s", pacingDefects("not-a-pack", [2.2, 3, 4.8]) === 2);
    check(
      "brollPacingRangeSec exposes the per-pacing target",
      JSON.stringify([brollPacingRangeSec("fast"), brollPacingRangeSec(null), brollPacingRangeSec("slow")])
        === JSON.stringify([{ minSec: 2, maxSec: 4.5 }, { minSec: 2.5, maxSec: 4.5 }, { minSec: 2.5, maxSec: 7.2 }]),
    );

    // HERO-173: a still held longer than 4.5 s is rendered as several shots of the same
    // picture, and the scene carries how many (`stillShotCount`). The audit reads that mark.
    const stillClip = (stills: Array<{ sec: number; shots?: unknown; provider?: string }>) =>
      lintClipSample({
        rawId: `clip_still_${stills.map((still) => `${still.sec}x${String(still.shots)}`).join("_")}`,
        renderConfig: {
          bgVideos: shots(stills.map((still) => still.sec)).map((seg, index) => ({
            ...seg,
            provider: stills[index].provider ?? "runpod",
            ...(stills[index].shots !== undefined ? { stillShotCount: stills[index].shots } : {}),
          })),
        },
      });
    const stillPacingDefects = (stills: Array<{ sec: number; shots?: unknown; provider?: string }>) =>
      stillClip(stills).defects.filter((d) => d.code === "broll_pacing_out_of_range").length;
    check(
      "a still marked as two shots is two on-target shots, not one long shot",
      stillPacingDefects([{ sec: 6, shots: 2 }, { sec: 5.5, shots: 2 }, { sec: 3 }]) === 0,
    );
    check(
      "the average shot length counts every shot of a cut still",
      stillClip([{ sec: 6, shots: 2 }, { sec: 3 }]).avgBrollShotSec === 3,
      String(stillClip([{ sec: 6, shots: 2 }, { sec: 3 }]).avgBrollShotSec),
    );
    check("the same stills without the mark stay long shots", stillPacingDefects([{ sec: 6 }, { sec: 5.5 }, { sec: 3 }]) === 2);
    check(
      "a still held 12 s as three shots is three on-target shots",
      stillPacingDefects([{ sec: 12, shots: 3 }]) === 0 && stillClip([{ sec: 12, shots: 3 }]).avgBrollShotSec === 4,
      String(stillClip([{ sec: 12, shots: 3 }]).avgBrollShotSec),
    );
    check(
      "the mark counts for any still, so a vault picture in a mixed-source clip is read the same way",
      stillPacingDefects([{ sec: 8, shots: 2, provider: "vault" }]) === 0,
    );
    check(
      "a mark that is not a whole number of shots above one is read as one shot",
      [0, 1, 2.5, "2", Number.NaN, null].every((mark) => stillPacingDefects([{ sec: 6, shots: mark }]) === 1),
    );
    check("a still just past 4.5 s is two shots under the 2.5 s target", stillPacingDefects([{ sec: 4.8, shots: 2 }]) === 2);
    // The scene config can be saved by the customer's browser, so the mark is not trusted
    // past what the renderer can produce (a 600 s still in 4.5 s shots).
    const hugeMark = stillClip([{ sec: 6, shots: 1_000_000_000 }]);
    check(
      "a mark larger than the renderer can produce is read as one shot",
      hugeMark.defects.filter((d) => d.code === "broll_pacing_out_of_range").length === 1 && hugeMark.avgBrollShotSec === 6,
      String(hugeMark.avgBrollShotSec),
    );
    check("the largest mark the renderer can produce is still read", stillClip([{ sec: 600, shots: 134 }]).avgBrollShotSec === 4.48);
  }

  console.log("\n[6] Zero-PII Loanword / Compound Candidate Extraction");
  {
    const piiSamples: ClipAuditSample[] = [
      {
        rawId: "clip_pii_1",
        renderConfig: {
          keywordPopups: [
            {
              text: "ติดต่อ คุณสมชาย อีเมล somchai.vip@gmail.com โทร 089-123-4567 แอด @somchai_shop เว็บ https://shop.example.com/promo",
              start: 0,
              end: 90,
              size: 80,
              color: "#FFF",
              isHighlight: false,
            },
            {
              // Generic broken Thai-English compound & generic ICU-split loanword not in seed list
              text: "ใช้ AIช่วยขาย พร้อมทำ รีทาร์เก็ตติ้ง และ ออโต้โพสต์ ให้งานไวขึ้น",
              start: 90,
              end: 180,
              size: 80,
              color: "#FFF",
              isHighlight: false,
            },
            {
              // Known seed loanword "แพลตฟอร์ม" + denied store word should NOT be re-suggested
              text: "บนแพลตฟอร์มที่มี สปอยเลอร์ แบบอัตโนมัติ",
              start: 180,
              end: 270,
              size: 80,
              color: "#FFF",
              isHighlight: false,
            },
          ],
        },
      },
    ];
    const candidates = extractSanitizedLoanwordCandidates(piiSamples, {
      words: [],
      denylist: ["สปอยเลอร์"],
      compounds: [],
      pendingCompounds: [],
    });
    const words = candidates.map((c) => c.candidate);
    check("surfaces generic broken Thai/English compound (AIช่วยขาย)", words.includes("AIช่วยขาย"), JSON.stringify(words));
    check(
      "never leaks email, phone, URL, @handle, or Thai personal name",
      words.every(
        (w) =>
          !containsPiiOrSensitivePattern(w)
          && !w.includes("สมชาย")
          && !w.includes("gmail")
          && !w.includes("089")
          && !w.includes("example")
          && !w.includes("@"),
      ),
      JSON.stringify(words),
    );
    check("filters out already-known seed loanwords and denylisted LoanwordStore words", !words.includes("แพลตฟอร์ม") && !words.includes("สปอยเลอร์"), JSON.stringify(words));
    check("never emits multi-word long phrases", words.every((w) => !/\s/.test(w) && Array.from(w).length <= 20));
  }

  console.log("\n[7] Quality Scorecard Math (30/30/25/15; adoption informational)");
  {
    const weightSum =
      AUDIT_SCORE_WEIGHTS.audioBgmSubSync
      + AUDIT_SCORE_WEIGHTS.thaiTypography
      + AUDIT_SCORE_WEIGHTS.brollQuality
      + AUDIT_SCORE_WEIGHTS.speedReliability
      + AUDIT_SCORE_WEIGHTS.viralPolishNorthStar;
    check("scorecard weights sum to exactly 1.0", Math.abs(weightSum - 1.0) < 1e-9);

    const healthyL1 = makeHealthyLayer1();
    const cleanL2 = lintClipSamples([makeCleanSample()]);
    const healthyCard = computeQualityScorecard(healthyL1, cleanL2, summarizeVisionScores(false, [], "disabled"));
    check("healthy production baseline scores >= 95 (Grade A)", healthyCard.overallScore !== null && healthyCard.overallScore >= 95 && healthyCard.grade === "A", JSON.stringify(healthyCard));

    check("no rerank samples means unknown usage", aggregateTelemetryMetrics([]).brollTelemetry.visionRerankRatePct === null);
    const mixedConfigs = lintClipSamples([makeCleanSample(), { rawId: "missing-config", renderConfig: {} }]);
    check("missing configurations do not dilute defects or produce PASS", computeQualityScorecard(healthyL1, mixedConfigs).pillars.thaiTypography === null);
    check("feature rates expose their actual observed denominator", mixedConfigs.viralPolish.evidenceSamples?.headlineHook === 1 && mixedConfigs.viralPolish.headlineHookRatePct === 100);
    const motionOnly = lintClipSamples([{ rawId: "motion", renderConfig: { bgVideos: [{ src: "motion://fixture", start: 0, end: 3 }] } }]);
    check("known motion usage does not require visual relevance evidence", motionOnly.viralPolish.motionBrollRatePct === 100 && computeQualityScorecard(healthyL1, motionOnly).pillars.brollQuality === null);
    const missingAudio = makeCleanSample();
    delete missingAudio.audioDurationMs;
    delete missingAudio.renderConfig!.durationInFrames;
    const missingAudioL2 = lintClipSamples([missingAudio]);
    const missingAudioCard = computeQualityScorecard(healthyL1, missingAudioL2);
    check("R1b: missing duration comparison cannot verify audio or mark clip clean", missingAudioCard.pillars.audioBgmSubSync === null && missingAudioCard.overallScore === null && missingAudioL2.cleanClips === 0, JSON.stringify({ audio: missingAudioCard.pillars.audioBgmSubSync, clean: missingAudioL2.cleanClips }));
    const missingAttempts = aggregateTelemetryMetrics([{ name: "fetch_stock_server_done", normalizeMsTotal: 1000 }]).brollTelemetry;
    const missingAttemptsCard = computeQualityScorecard({ ...healthyL1, brollTelemetry: missingAttempts }, cleanL2);
    check("R1c: measured normalization duration without attempt counts cannot verify speed", missingAttemptsCard.pillars.speedReliability === null && missingAttemptsCard.speedEvidence !== "sufficient_coverage", JSON.stringify({ average: missingAttempts.normalizeAvgMs, speed: missingAttemptsCard.pillars.speedReliability }));
    check("R1c: unknown attempts preserve measured percentiles", missingAttempts.normalizeSampleCount === 1 && missingAttempts.normalizeP95Ms === 1000);
    const missingDuration = aggregateTelemetryMetrics([{ name: "fetch_stock_server_done", normalizeRanCount: 3, normalizeFailedCount: 0, normalizeSkippedCount: 0 }]).brollTelemetry;
    check("normalization without durations has unknown average", missingDuration.normalizeAvgMs === null);
    const partialDuration = aggregateTelemetryMetrics([
      { name: "fetch_stock_server_done", normalizeRanCount: 3, normalizeFailedCount: 0, normalizeSkippedCount: 0 },
      { name: "fetch_stock_server_done", normalizeRanCount: 2, normalizeFailedCount: 0, normalizeSkippedCount: 0, normalizeMsTotal: 1000 },
    ]).brollTelemetry;
    check("partial normalization duration coverage cannot manufacture an average", partialDuration.normalizeAvgMs === null);
    check("observed zero normalization stays zero", aggregateTelemetryMetrics([{ name: "fetch_stock_server_done", normalizeRanCount: 2, normalizeFailedCount: 0, normalizeSkippedCount: 0, normalizeMsTotal: 0 }]).brollTelemetry.normalizeAvgMs === 0);
    // Availability matrix uses the same shapes as fetch-stock's stockTelemetry.
    const normalizationRow = { name: "fetch_stock_server_done", normalizeRanCount: 2, normalizeFailedCount: 0, normalizeSkippedCount: 0, normalizeMsTotal: 1000 };
    for (const field of ["normalizeRanCount", "normalizeFailedCount", "normalizeSkippedCount", "normalizeMsTotal"] as const) {
      for (const value of [undefined, null, "", "invalid", -1]) {
        const bt = aggregateTelemetryMetrics([{ ...normalizationRow, [field]: value }]).brollTelemetry;
        const card = computeQualityScorecard({ ...healthyL1, brollTelemetry: bt }, cleanL2);
        check(`normalization ${field}=${String(value)} cannot verify speed`, bt.normalizeAvgMs === null && card.pillars.speedReliability === null);
        if (field !== "normalizeMsTotal") check("missing count retains observed tail", bt.normalizeP95Ms === 1000 && bt.normalizeSampleCount === 1);
      }
    }
    for (const row of [
      { ...normalizationRow, normalizeMsTotal: 0 },
      { ...normalizationRow, normalizeRanCount: 0, normalizeMsTotal: undefined },
      { ...normalizationRow, normalizeRanCount: 0, normalizeSkippedCount: 3, normalizeMsTotal: 800 },
      { ...normalizationRow, normalizeRanCount: "2", normalizeFailedCount: "0", normalizeSkippedCount: "0", normalizeMsTotal: "1000" },
    ]) {
      const bt = aggregateTelemetryMetrics([row]).brollTelemetry;
      check("measured zero, explicit no work, timed skips and numeric telemetry remain scoreable", computeQualityScorecard({ ...healthyL1, brollTelemetry: bt }, cleanL2).pillars.speedReliability !== null);
    }
    for (const row of [
      { ...normalizationRow, normalizeRanCount: 0 }, // positive time with explicitly no work
      { ...normalizationRow, normalizeRanCount: 0.5 },
      { ...normalizationRow, normalizeRanCount: 0, normalizeSkippedCount: 3, normalizeMsTotal: undefined },
      { ...normalizationRow, normalizeMsTotal: undefined, normalizeMsAvg: 500 }, // average is not an observed total/tail
    ]) {
      const bt = aggregateTelemetryMetrics([row]).brollTelemetry;
      check("inconsistent or partial telemetry cannot verify speed", computeQualityScorecard({ ...healthyL1, brollTelemetry: bt }, cleanL2).pillars.speedReliability === null);
    }
    const mixedAttempts = aggregateTelemetryMetrics([normalizationRow, { name: "fetch_stock_server_done", normalizeMsTotal: 2000 }]).brollTelemetry;
    check("partial count coverage preserves percentiles without an average or verified speed", mixedAttempts.normalizeAvgMs === null && mixedAttempts.normalizeP95Ms === 2000 && mixedAttempts.normalizeSampleCount === 2 && computeQualityScorecard({ ...healthyL1, brollTelemetry: mixedAttempts }, cleanL2).pillars.speedReliability === null);
    const legacyBt = { ...healthyL1.brollTelemetry };
    delete legacyBt.normalizeEvidenceComplete;
    check("legacy aggregate without availability cannot certify speed", computeQualityScorecard({ ...healthyL1, brollTelemetry: legacyBt }, cleanL2).pillars.speedReliability === null);
    const optionalTelemetry = aggregateTelemetryMetrics([
      { name: "subtitle_acoustic_done", status: "aligned", applied: true, value: 1200 },
      { name: "subtitle_verification_done", status: "aligned", durationMs: 900 },
    ]);
    check("producer value/duration aliases do not fabricate optional clock comparisons or block available configuration", optionalTelemetry.subtitleSync.acousticDisagreementMedianMs === null && optionalTelemetry.subtitleSync.verificationMedianDeltaMs === null && computeQualityScorecard({ ...healthyL1, ...optionalTelemetry }, cleanL2).overallScore !== null);

    for (const [audio, frames, expected] of [[undefined, undefined, false], [null, null, false], [0, 0, false], [NaN, -1, false], [12000, undefined, true], [undefined, 360, true], [null, 360, true], [12000, null, true]] as const) {
      const sample = makeCleanSample();
      sample.audioDurationMs = audio;
      sample.renderConfig!.durationInFrames = frames;
      const card = computeQualityScorecard(healthyL1, lintClipSamples([sample]));
      check(`duration evidence audio=${String(audio)} frames=${String(frames)}`, (card.pillars.audioBgmSubSync !== null) === expected && card.pillars.thaiTypography !== null);
    }
    for (const overrides of [
      { bgmFile: null, headlineHook: null },
      { bgmFile: "", headlineHook: { enabled: false } },
      { bgmFile: undefined, bgmVolume: 0, headlineHook: null },
    ]) {
      const sample = makeCleanSample();
      Object.assign(sample.renderConfig!, overrides, { bgmDuckSegments: undefined });
      check("explicit no BGM/headline needs no ducking or headline layout", computeQualityScorecard(healthyL1, lintClipSamples([sample])).overallScore !== null);
    }
    const optionalDefaults = makeCleanSample();
    delete optionalDefaults.fps;
    delete optionalDefaults.subtitleSize;
    delete optionalDefaults.renderConfig!.bgmVolume;
    delete (optionalDefaults.renderConfig!.headlineHook as Record<string, unknown>).topPercent;
    check("producer optional renderer defaults remain usable", computeQualityScorecard(healthyL1, lintClipSamples([optionalDefaults])).overallScore !== null);
    for (const key of ["keywordPopups", "headlineHook", "bgmFile", "bgmDuckSegments", "bgVideos"]) {
      const sample = makeCleanSample();
      delete sample.renderConfig![key];
      const layer = lintClipSamples([sample]);
      check(`missing ${key} cannot mark a clip completely observed`, computeQualityScorecard(healthyL1, layer).overallScore === null && layer.cleanClips === 0);
    }
    const captionAlias = makeCleanSample();
    captionAlias.renderConfig!.captions = captionAlias.renderConfig!.keywordPopups;
    captionAlias.renderConfig!.keywordPopups = "unusable legacy field";
    check("caption alias uses the same selection for calculation and availability", computeQualityScorecard(healthyL1, lintClipSamples([captionAlias])).overallScore === healthyCard.overallScore);
    for (const segments of [[{}], [{ startMs: 0 }], [{ startMs: 1000, endMs: 0 }], [null]]) {
      const sample = makeCleanSample();
      sample.renderConfig!.bgmDuckSegments = segments;
      check("malformed duck segments cannot certify the audio diagnostic", computeQualityScorecard(healthyL1, lintClipSamples([sample])).pillars.audioBgmSubSync === null);
    }
    for (const config of [null, {}, { keywordPopups: [] }, { bgVideos: [{}] }]) {
      const partial = lintClipSamples([{ rawId: "partial-private", renderConfig: config }]);
      const card = computeQualityScorecard(healthyL1, partial);
      check("incomplete configuration cannot be clean or earn a perfect composite", partial.cleanClips === 0 && card.overallScore === null);
    }
    const explicitlyAbsent = lintClipSamples([{ rawId: "all-disabled", renderConfig: { keywordPopups: [], headlineHook: null, bgmFile: null, bgVideos: [] } }]);
    const absentCard = computeQualityScorecard(healthyL1, explicitlyAbsent);
    check("explicit absence is known configuration but not measured quality", absentCard.pillars.audioBgmSubSync === null && absentCard.pillars.thaiTypography === null && absentCard.pillars.brollQuality === null);
    const missingTelemetry = computeQualityScorecard({ ...healthyL1, unavailableSources: ["telemetryEvents"] }, cleanL2);
    check("failed telemetry gates every pillar that consumes it", [missingTelemetry.pillars.audioBgmSubSync, missingTelemetry.pillars.thaiTypography, missingTelemetry.pillars.brollQuality, missingTelemetry.pillars.speedReliability].every(v => v === null) && missingTelemetry.speedEvidence !== "sufficient_coverage");
    for (const source of ["supportOpen", "supportTickets", "videoJobs"]) {
      const card = computeQualityScorecard({ ...healthyL1, unavailableSources: [source] }, cleanL2);
      check("failed speed input affects speed without hiding independent config scores", card.pillars.speedReliability === null && card.pillars.thaiTypography === healthyCard.pillars.thaiTypography);
    }
    check("optional outcomes and loanwords do not gate quality", computeQualityScorecard({ ...healthyL1, unavailableSources: ["openingOutcomes", "loanwordStore", "supportByCategory"] }, cleanL2).overallScore === healthyCard.overallScore);
    const absentFeatures = lintClipSamples([{ rawId: "missing", renderConfig: {} }]);
    check("absent feature fields have unknown usage", absentFeatures.viralPolish.headlineHookRatePct === null);
    const explicitOff = lintClipSamples([{ rawId: "off", renderConfig: { headlineHook: { enabled: false }, subtitleHighlightKeywords: false, subtitleStatCards: false, bgVideos: [], sfxMode: "off" } }]);
    check("explicitly disabled features retain observed zero usage", explicitOff.viralPolish.headlineHookRatePct === 0 && explicitOff.viralPolish.motionBrollRatePct === 0);
    const slowL1 = { ...healthyL1, pipeline: { ...healthyL1.pipeline, renderLatencyP95Ms: 180000 }, brollTelemetry: { ...healthyL1.brollTelemetry, normalizeP95Ms: null } };
    const slowAdvice = deriveTopOptimizations(slowL1, cleanL2, computeQualityScorecard(slowL1, cleanL2));
    check("processing tail is not attributed to a proven render bottleneck", slowAdvice.some(v => /processing/i.test(v.title)) && !JSON.stringify(slowAdvice).includes("n/ams") && !JSON.stringify(slowAdvice).includes("HERO-150"));

    // Verify exact weighted average identity
    const expectedWeighted = Math.round(
      (healthyCard.pillars.audioBgmSubSync! * 0.30
        + healthyCard.pillars.thaiTypography! * 0.30
        + healthyCard.pillars.brollQuality! * 0.25
        + healthyCard.pillars.speedReliability! * 0.15) * 10,
    ) / 10;
    check("overallScore matches weighted diagnostic sum excluding adoption", healthyCard.overallScore === expectedWeighted, `${healthyCard.overallScore} vs ${expectedWeighted}`);

    const differentClocks = computeQualityScorecard({ ...healthyL1, subtitleSync: { ...healthyL1.subtitleSync,
      verificationMedianDeltaMs: 9000, verificationMaxDeltaMs: 19000, acousticDisagreementMedianMs: 8000 } }, cleanL2);
    check("clock differences cannot claim measured final drift or change sync score", differentClocks.pillars.audioBgmSubSync === healthyCard.pillars.audioBgmSubSync && differentClocks.finalSubtitleDrift?.status === "unknown");
    const noFeatures = computeQualityScorecard(healthyL1, { ...cleanL2, viralPolish: { ...cleanL2.viralPolish,
      headlineHookRatePct: 0, keywordHighlightRatePct: 0, statCardsRatePct: 0, motionBrollRatePct: 0, subtleSfxRatePct: 0 } });
    check("feature usage is independent of quality score", noFeatures.overallScore === healthyCard.overallScore);
    const noRerank = computeQualityScorecard({ ...healthyL1, brollTelemetry: { ...healthyL1.brollTelemetry, visionRerankRatePct: 0 } }, cleanL2);
    check("rerank feature usage alone does not lower visual quality", noRerank.pillars.brollQuality === healthyCard.pillars.brollQuality);

    const noSamples = computeQualityScorecard({ ...healthyL1, pipeline: aggregatePipelineJobMetrics([]) }, lintClipSamples([]));
    check("absent samples are unknown across diagnostic pillars", Object.values(noSamples.pillars).every((v) => v === null));

    // Degraded day must drop meaningfully and stay within [0, 100]
    const degradedL1: Layer1QuantitativeMetrics = {
      ...healthyL1,
      pipeline: {
        ...healthyL1.pipeline,
        exportFailed: 12,
        exportDone: 88,
        exportTotal: 100,
        exportFailureRatePct: 12,
        exportCompletionRatePct: 88,
        renderLatencyP95Ms: 185_000,
      },
      subtitleSync: {
        ...healthyL1.subtitleSync,
        verificationMedianDeltaMs: 420,
        verificationMaxDeltaMs: 1400,
        qualityReportCounts: {
          text_mismatch: 5,
          unverified_alignment: 6,
          card_exceeds_line_budget: 8,
          other: 0,
        },
      },
      brollTelemetry: {
        ...healthyL1.brollTelemetry,
        visionRerankRatePct: 10,
        dedupeRatio: 0.45,
        noCandidateKeywordsTotal: 90,
        normalizeP95Ms: 42_000,
      },
    };
    const defectiveL2 = lintClipSamples([
      {
        rawId: "clip_broken_all",
        audioDurationMs: 15_000,
        renderConfig: {
          bgmFile: "/music/bgm.mp3",
          bgmDuckSegments: [],
          headlineHook: {
            enabled: true,
            headline: "**พาดหัวที่ยาวเกินสี่สิบสี่ตัวอักษรและยังมีหลายบรรทัด**\nบรรทัดสอง\nบรรทัดสาม",
            durationMs: 3000,
            preset: "viral",
            topPercent: 5,
          },
          keywordPopups: [
            { text: "\u0E49ซับมีมาร์กหลุด  และยาวเกินงบประมาณสองบรรทัดของระบบการ์ดซับไตเติลในหน้าจอแนวตั้งมากเกินไปจริงๆ...", start: 0, end: 9, size: 80, color: "#FFF", isHighlight: false },
            { text: "ซ้อนทับกัน", start: 3, end: 180, size: 80, color: "#FFF", isHighlight: false },
          ],
          bgVideos: [
            { src: "https://cdn.pexels.com/video/x.mp4", start: 0, end: 1.0, relevanceScore: 0 },
            { src: "https://cdn.pexels.com/video/x.mp4", start: 1.0, end: 9.0, relevanceScore: 0 },
          ],
        },
      },
    ]);
    const degradedCard = computeQualityScorecard(degradedL1, defectiveL2);
    check(
      "degraded day drops sharply and stays clamped in [0, 100]",
      degradedCard.overallScore !== null && degradedCard.overallScore >= 0 && degradedCard.overallScore < 55,
      JSON.stringify(degradedCard),
    );
    const opts = deriveTopOptimizations(degradedL1, defectiveL2, degradedCard);
    check("derives exactly 3 prioritized optimizations with P0 at top", opts.length === 3 && opts[0].priority === "P0", JSON.stringify(opts));

    // Direct unit check on Layer 1 aggregators & trend builder
    const pipeAgg = aggregatePipelineJobMetrics([
      { id: "a", type: "export", status: "done", createdAt: 1000, startedAt: 2000, finishedAt: 22_000 },
      { id: "b", type: "export", status: "failed", createdAt: 1000, startedAt: 2000, finishedAt: 10_000 },
    ]);
    check("aggregatePipelineJobMetrics computes completion/failure rate and p50/p95 latency", pipeAgg.exportCompletionRatePct === 50 && pipeAgg.exportFailureRatePct === 50 && pipeAgg.renderLatencyP50Ms === 20_000);

    // BYOK/user-config failure exclusion + synthetic smoke-test row filtering
    check("isUserConfigFailureErrorCode identifies BYOK/quota errors and preserves platform errors",
      isUserConfigFailureErrorCode("invalid_key")
      && isUserConfigFailureErrorCode("missing_key")
      && isUserConfigFailureErrorCode("insufficient_credits")
      && !isUserConfigFailureErrorCode("render_worker_failed")
      && !isUserConfigFailureErrorCode("burn_unknown")
      && !isUserConfigFailureErrorCode(null),
    );
    // HERO-204: 2026-12-19 reported Platform Failure 20% (8/40) when all 8 were one customer's
    // HeyGen (BYOK) avatar refusals. Replay that shape: 32 done + 8 HeyGen failures → 0%.
    const heygenDay = aggregatePipelineJobMetrics([
      ...Array.from({ length: 32 }, (_, i) => ({ id: `d${i}`, type: "create", status: "done", createdAt: 1000, startedAt: 2000, finishedAt: 22_000 })),
      ...Array.from({ length: 8 }, (_, i) => ({ id: `h${i}`, type: "create", status: "failed", errorCode: i < 3 ? "HEYGEN_LOOK_NOT_IN_CATALOG" : "HEYGEN_GENERATION_FAILED", errorProvider: "heygen", createdAt: 1000, startedAt: 2000, finishedAt: 15_000 })),
      { id: "p1", type: "create", status: "failed", errorCode: "fatal", errorProvider: null, createdAt: 1000, startedAt: 2000, finishedAt: 15_000 },
    ]);
    check("HERO-204: HeyGen BYOK refusals leave Platform Failure; a non-provider fatal still counts",
      heygenDay.exportByokProviderFailed === 8 && heygenDay.exportTotal === 33 && heygenDay.exportFailed === 1,
      JSON.stringify({ byok: heygenDay.exportByokProviderFailed, total: heygenDay.exportTotal, failed: heygenDay.exportFailed }));
    check("isSyntheticAuditJobId identifies hero<N>- smoke-test rows and preserves real cuid IDs",
      isSyntheticAuditJobId("hero155-ctc-job")
      && isSyntheticAuditJobId("hero155-rj-1")
      && !isSyntheticAuditJobId("cmx8nugkb000blc1zoxd3mdyz"),
    );
    const filteredAgg = aggregatePipelineJobMetrics([
      { id: "cmx_real_1", type: "create", status: "done", errorCode: null, createdAt: 1000, startedAt: 2000, finishedAt: 12_000 },
      { id: "cmx_byok_1", type: "create", status: "failed", errorCode: "invalid_key", createdAt: 1000, startedAt: 2000, finishedAt: 3_000 },
      { id: "hero155-ctc-job", type: "create", status: "done", errorCode: null, createdAt: 1000, startedAt: 2000, finishedAt: 2_500 },
      { id: "hero155-rj-1", type: "render", status: "failed", errorCode: "burn_unknown", createdAt: 1000, startedAt: 2000, finishedAt: 2_500 },
    ]);
    check(
      "aggregatePipelineJobMetrics excludes BYOK invalid_key from platform export failure rate and skips hero155-* smoke rows",
      filteredAgg.totalJobs === 2
      && filteredAgg.exportTotal === 1
      && filteredAgg.exportDone === 1
      && filteredAgg.exportFailed === 0
      && filteredAgg.exportUserConfigFailed === 1
      && filteredAgg.exportCompletionRatePct === 100
      && filteredAgg.exportFailureRatePct === 0,
      JSON.stringify(filteredAgg),
    );
    const compoundCandidates = extractSanitizedLoanwordCandidates([
      "รอรถที่ป้ายรถเมล์หน้าปากซอยทุกเช้า",
      "ไฟที่ป้ายรถเมล์สว่างมากตอนกลางคืน",
    ].map((text, index) => ({ rawId: `compound-${index}`, renderConfig: {
      keywordPopups: [{ text, start: 0, end: 90, size: 80 }],
    } })));
    check(
      "curated THAI_COMPOUNDS seed keeps ป้ายรถเมล์ whole so audit does not resurface it",
      !compoundCandidates.some((c) => c.candidate === "ป้ายรถเมล์"),
      JSON.stringify(compoundCandidates),
    );

    const telAgg = aggregateTelemetryMetrics([
      { name: "subtitle_verification_done", status: "aligned", medianAbsStartDeltaMs: 60, maxAbsStartDeltaMs: 210 },
      { name: "subtitle_quality_report", status: "text_mismatch" },
      { name: "fetch_stock_server_done", status: "done", visionRankingUsed: true, availableAssetCount: 8, distinctAssetCount: 6, noCandidateKeywords: 1, normalizeMsTotal: 3000, normalizeRanCount: 2, normalizeSkippedCount: 4, normalizeFailedCount: 0 },
    ]);
    check("aggregateTelemetryMetrics computes sync deltas, quality counts, and B-roll dedupe ratio", telAgg.subtitleSync.verificationMedianDeltaMs === 60 && telAgg.subtitleSync.qualityReportCounts.text_mismatch === 1 && telAgg.brollTelemetry.dedupeRatio === 0.75);

    // `partial_forced_alignment` is the acoustic clock the product applies on purpose (ADR 0056):
    // the normal path for a generated voice, not a sync defect. The fallbacks still count.
    const clockAgg = aggregateTelemetryMetrics([
      { name: "subtitle_quality_report", status: "unverified_alignment", timingSource: "partial_forced_alignment" },
      { name: "subtitle_quality_report", status: "unverified_alignment", timingSource: "partial_forced_alignment" },
      { name: "subtitle_quality_report", status: "unverified_alignment", timingSource: "tts_segment_timing" },
      { name: "subtitle_quality_report", status: "unverified_alignment", timingSource: "avatar_script_clock" },
      { name: "subtitle_quality_report", status: "unverified_alignment" },
      { name: "subtitle_quality_report", status: "text_mismatch", timingSource: "partial_forced_alignment" },
    ]);
    check(
      "aggregateTelemetryMetrics counts unverified_alignment only for a fallback clock",
      clockAgg.subtitleSync.qualityReportCounts.unverified_alignment === 3
        && clockAgg.subtitleSync.qualityReportCounts.text_mismatch === 1
        && clockAgg.subtitleSync.qualityReportTotal === 4,
      JSON.stringify(clockAgg.subtitleSync.qualityReportCounts),
    );

    // An export re-checks the clip it was made from. When both report the same finding it is one
    // clip with one defect, not two (seen 2026-12-11: one create + its export counted twice).
    const exportAgg = aggregateTelemetryMetrics([
      { name: "subtitle_quality_report", status: "text_mismatch", jobId: "job-a" },
      { name: "subtitle_quality_report", status: "text_mismatch", jobId: "export-a", sourceJobId: "job-a", creatorEdited: false },
      { name: "subtitle_quality_report", status: "text_mismatch", jobId: "export-a2", sourceJobId: "job-a", creatorEdited: false },
      { name: "subtitle_quality_report", status: "text_mismatch", jobId: "job-b" },
      { name: "subtitle_quality_report", status: "unverified_alignment", timingSource: "tts_segment_timing", jobId: "export-b", sourceJobId: "job-b" },
      { name: "subtitle_quality_report", status: "text_mismatch" },
      { name: "subtitle_quality_report", status: "text_mismatch" },
    ]);
    check(
      "aggregateTelemetryMetrics counts a finding once per source clip (export + its create = one)",
      exportAgg.subtitleSync.qualityReportCounts.text_mismatch === 4
        && exportAgg.subtitleSync.qualityReportCounts.unverified_alignment === 1
        && exportAgg.subtitleSync.qualityReportTotal === 5,
      JSON.stringify(exportAgg.subtitleSync.qualityReportCounts),
    );
    check(
      "SQL telemetry query reads the job id and the export's source job id",
      buildReadOnlyAuditSql(Date.now() - 86_400_000, 25).telemetryEvents.includes("'jobId', json_extract(properties, '$.jobId')")
        && buildReadOnlyAuditSql(Date.now() - 86_400_000, 25).telemetryEvents.includes("'$.sourceJobId'"),
    );

    const builtEntry = buildTrendEntry({
      date: "2026-12-03",
      generatedAt: "2026-12-03T15:00:00.000Z",
      scorecard: healthyCard,
      layer1: healthyL1,
      layer2: cleanL2,
      layer3Vision: summarizeVisionScores(false, [], "disabled"),
    });
    check("buildTrendEntry emits anonymized aggregate metrics only", builtEntry.overallScore === healthyCard.overallScore && builtEntry.metrics.sampledClips === 1);
  }

  console.log("\n[8] 30-Day Anonymized Trend Log Persistence, Pruning & DoD Delta");
  {
    const baseEntries: DailyQualityTrendEntry[] = [];
    for (let day = 1; day <= 35; day += 1) {
      const dt = new Date(Date.UTC(2026, 9, day)); // Oct 1 .. Nov 4
      const dateStr = dt.toISOString().slice(0, 10);
      baseEntries.push({
        date: dateStr,
        generatedAt: dt.toISOString(),
        overallScore: 75 + (day % 10),
        pillars: {
          audioBgmSubSync: 80,
          thaiTypography: 78,
          brollQuality: 74,
          speedReliability: 90,
          viralPolishNorthStar: 70,
        },
        metrics: {
          exportCompletionRatePct: 99.5,
          exportFailureRatePct: 0.5,
          renderLatencyP95Ms: 55_000,
          openSupportTickets: 2,
          sampledClips: 20,
          totalLintDefects: 5,
          visionSampledClips: 0,
          activeCreators: 180 + day,
          activePayingCustomers: 140 + day,
        },
      });
    }

    const latest: DailyQualityTrendEntry = {
      date: "2026-11-05",
      generatedAt: "2026-11-05T00:10:00.000Z",
      overallScore: 91.5,
      pillars: {
        audioBgmSubSync: 95,
        thaiTypography: 92,
        brollQuality: 88,
        speedReliability: 96,
        viralPolishNorthStar: 84,
      },
      metrics: {
        exportCompletionRatePct: 100,
        exportFailureRatePct: 0,
        renderLatencyP95Ms: 48_000,
        openSupportTickets: 1,
        sampledClips: 25,
        totalLintDefects: 1,
        visionSampledClips: 0,
        activeCreators: 220,
        activePayingCustomers: 175,
      },
    };

    const pruned = upsertAndPruneTrendLog(baseEntries, latest, 30);
    check("prunes trend log to <= 30 days", pruned.length === 30 && pruned[0].date === "2026-10-07" && pruned[pruned.length - 1].date === "2026-11-05", `len=${pruned.length} first=${pruned[0]?.date} last=${pruned[pruned.length - 1]?.date}`);

    // Idempotent same-day upsert replaces rather than duplicating
    const updatedSameDay = upsertAndPruneTrendLog(pruned, { ...latest, overallScore: 93.0 }, 30);
    check("same-day upsert is idempotent (no duplicate dates)", updatedSameDay.length === 30 && updatedSameDay[updatedSameDay.length - 1].overallScore === 93.0);

    const serialized = serializeTrendLog(updatedSameDay);
    const roundTripped = parseTrendLog(serialized);
    check("JSONL trend log round-trips cleanly", roundTripped.length === 30 && roundTripped[29].overallScore === 93.0);

    const dod = computeDayOverDayDelta(pruned, latest);
    const prevScore = baseEntries[baseEntries.length - 1].overallScore; // 2026-11-04 (day=35 => 75+5=80)
    check(
      "computes exact day-over-day delta against previous date",
      prevScore !== null && dod !== null && dod.previousDate === "2026-11-04" && dod.overallDelta === Math.round((91.5 - prevScore) * 10) / 10,
      JSON.stringify(dod),
    );
    const unknownTrend = { ...latest, scoreVersion: "evidence-v2" as const, overallScore: null, pillars: { ...latest.pillars, speedReliability: null } };
    check("legacy and unknown trend entries both remain readable", parseTrendLog(serializeTrendLog([latest, unknownTrend])).length === 2);
    check("score methodology changes suppress misleading historical deltas", computeDayOverDayDelta([latest], { ...unknownTrend, date: "2027-01-01" })?.overallDelta === null);
    check("serialized trend log contains zero PII or raw IDs", !containsPiiOrSensitivePattern(serialized) && !serialized.includes("job_") && !serialized.includes("userId"));
  }

  console.log("\n[9] Ephemeral Keyframe Vision Temp-Dir Cleanup (Success + Error Paths)");
  {
    let successTmpDir = "";
    const okOutcome = await runEphemeralVisionClipAudit({
      clipAnonId: anonymizeId("clip_vision_ok"),
      localVideoPath: "/nonexistent/mock.mp4",
      frameCount: 5,
      extractFrames: async (_videoPath, tmpDir, count) => {
        successTmpDir = tmpDir;
        assert.equal(count, 5);
        assert.ok(fs.existsSync(tmpDir), "temp dir must exist during extraction");
        const files: string[] = [];
        for (let i = 0; i < count; i += 1) {
          const fp = path.join(tmpDir, `frame_${i}.jpg`);
          fs.writeFileSync(fp, Buffer.from([0xff, 0xd8, 0xff, 0xd9]));
          files.push(fp);
        }
        return files;
      },
      evaluateFrames: async (frames) => {
        assert.equal(frames.length, 5);
        return parseVisionRubricJson(
          `{"thaiCulturalRelevance":4.5,"framingSharpness":4.0,"captionFaceSafeLegibility":5.0,"notes":"Clean framing; contact john@example.com ignored"}`,
        );
      },
    });
    check("vision success path returns 1..5 rubric scores and redacts any PII in notes", okOutcome.score.overallVisionAvg === 4.5 && !okOutcome.score.notes.includes("john@example.com"), JSON.stringify(okOutcome.score));
    check("vision success path removes temp dir immediately in finally", successTmpDir.length > 0 && !fs.existsSync(successTmpDir), successTmpDir);

    let errorTmpDir = "";
    let threw = false;
    try {
      await runEphemeralVisionClipAudit({
        clipAnonId: anonymizeId("clip_vision_err"),
        localVideoPath: "/nonexistent/mock.mp4",
        frameCount: 4,
        extractFrames: async (_videoPath, tmpDir) => {
          errorTmpDir = tmpDir;
          const fp = path.join(tmpDir, "frame_0.jpg");
          fs.writeFileSync(fp, Buffer.from([0xff, 0xd8, 0xff, 0xd9]));
          return [fp];
        },
        evaluateFrames: async () => {
          throw new Error("simulated_vision_api_timeout");
        },
      });
    } catch (err) {
      threw = err instanceof Error && err.message === "simulated_vision_api_timeout";
    }
    check("vision error path propagates error cleanly", threw);
    check("vision error path still deletes temp dir in finally (zero retention)", errorTmpDir.length > 0 && !fs.existsSync(errorTmpDir), errorTmpDir);
  }

  console.log("\n[10] SQL Contract & End-to-End CLI Tests (JSON + Real Read-Only SQLite)");
  {
    const sqlSet = buildReadOnlyAuditSql(Date.now() - 86_400_000, 25);
    const allSql = Object.values(sqlSet).join("\n");
    check("SQL queries never use json_each (blocked in heroai-audit-ro sql-ro)", !/\bjson_each\b/i.test(allSql));
    check("SQL queries are strictly SELECT-only (no writes or connection-changing statements)", !/\b(INSERT|UPDATE|DELETE|DROP|ALTER|REPLACE|CREATE|ATTACH|DETACH|VACUUM|PRAGMA)\b/i.test(allSql.replace(/'(?:''|[^'])*'/g, "")));
    // Regular queries use owner ids only for exclusion. Outcome CTEs also need owner/project
    // grouping internally; only their aggregate output may leave SQLite. This is a local
    // privacy contract, not a claim of forced-command validator compatibility.
    const teamOwnerTest = /EXISTS \(SELECT 1 FROM User u WHERE u\.id = (?:[a-z]\.)?userId AND u\.role = 'ADMIN'\)/g;
    check("SQL queries never select PII/secret columns (email, userId, password, message, script, imageBase64)", !/\b(email|userId|password|openaiKey|geminiKey|imageBase64|message|script)\b/i.test(Object.entries(sqlSet).map(([key, sql]) => key === "openingOutcomes" ? sql.replace(/\buserId\b/g, "internal_owner") : sql).join("\n").replace(teamOwnerTest, "")));
    check(
      "every query over customer work leaves the team's test rows out",
      [sqlSet.videoJobs, sqlSet.telemetryEvents, sqlSet.clipSamplesRenderJobs, sqlSet.clipSamplesJobs, sqlSet.clipSamplesVideos]
        .every((sql) => (sql.match(teamOwnerTest) ?? []).length === 1 && /NOT EXISTS \(SELECT 1 FROM User u/.test(sql)),
    );
    check("the team rows left out are counted, not listed", /COUNT\(\*\)/.test(sqlSet.teamJobsLeftOut) && (sqlSet.teamJobsLeftOut.match(teamOwnerTest) ?? []).length === 1 && !/NOT EXISTS/.test(sqlSet.teamJobsLeftOut));
    check("SQL telemetry query reads the subtitle clock source", sqlSet.telemetryEvents.includes("'timingSource', json_extract(properties, '$.timingSource')"));
    check("HERO-204: SQL VideoJob query selects errorProvider", sqlSet.videoJobs.includes("'errorProvider', errorProvider"));
    check("SQL VideoJob query selects errorCode and excludes synthetic hero*-* smoke rows", sqlSet.videoJobs.includes("'errorCode', errorCode") && sqlSet.videoJobs.includes("id NOT LIKE 'hero%-%'") && sqlSet.clipSamplesRenderJobs.includes("id NOT LIKE 'hero%-%'"));

    check("outcome query returns aggregates only and excludes team/test jobs", sqlSet.openingOutcomes.includes("u.role <> 'ADMIN'") && sqlSet.openingOutcomes.includes("j.id NOT LIKE 'hero%-%'") && !/json_object\([^;]*?'(?:userId|projectId)'/.test(sqlSet.openingOutcomes));
    const sandboxDir = fs.mkdtempSync(path.join(os.tmpdir(), "hero-151-e2e-"));
    try {
      // 10a. Real temporary SQLite DB test (`--source=sqlite` via `sqlite3 -readonly`)
      const dbPath = path.join(sandboxDir, "audit-fixture.db");
      const nowMs = Date.now();
      const seedSql = `
CREATE TABLE NorthStarDailySnapshot (
  id TEXT PRIMARY KEY,
  snapshotDate TEXT UNIQUE,
  asOf INTEGER,
  activeRecurringPayers INTEGER,
  activePayingCustomers INTEGER,
  activeCreators INTEGER,
  monthlyCreators INTEGER,
  annualCreators INTEGER,
  videoCreators INTEGER,
  scriptCreators INTEGER,
  imageCreators INTEGER,
  createdAt INTEGER
);
CREATE TABLE SupportTicket (
  id TEXT PRIMARY KEY,
  userId TEXT,
  message TEXT,
  status TEXT,
  severity TEXT,
  category TEXT,
  createdAt INTEGER
);
CREATE TABLE VideoJob (
  id TEXT PRIMARY KEY,
  userId TEXT,
  type TEXT,
  status TEXT,
  errorCode TEXT,
  inputJson TEXT,
  outputJson TEXT,
  createdAt INTEGER,
  startedAt INTEGER,
  finishedAt INTEGER
);
CREATE TABLE Video (
  id TEXT PRIMARY KEY,
  userId TEXT,
  script TEXT,
  renderConfig TEXT,
  videoUrl TEXT,
  status TEXT,
  createdAt INTEGER
);
CREATE TABLE TelemetryEvent (
  id TEXT PRIMARY KEY,
  name TEXT,
  status TEXT,
  durationMs INTEGER,
  value REAL,
  properties TEXT,
  createdAt INTEGER,
  userId TEXT
);
CREATE TABLE SiteConfig (
  key TEXT PRIMARY KEY,
  value TEXT
);
CREATE TABLE User (
  id TEXT PRIMARY KEY,
  email TEXT,
  role TEXT
);

INSERT INTO User VALUES
  ('user_secret_999', 'alice@secret.co.th', 'USER'),
  ('user_team_1', 'staff@secret.co.th', 'ADMIN');

INSERT INTO NorthStarDailySnapshot VALUES
  ('ns2', '2026-12-03', ${nowMs}, 105, 140, 190, 120, 70, 160, 80, 60, ${nowMs}),
  ('ns1', '2026-12-02', ${nowMs - 86400000}, 100, 135, 182, 115, 67, 155, 76, 58, ${nowMs - 86400000});

INSERT INTO SupportTicket VALUES
  ('t1', 'user_secret_999', 'Customer secret email alice@secret.co.th complaint', 'OPEN', 'medium', 'render', ${nowMs - 3600000}),
  ('t2', 'user_secret_888', 'Closed ticket', 'CLOSED', 'low', 'billing', ${nowMs - 7200000});

INSERT INTO VideoJob VALUES
  ('job_secret_raw_1', 'user_secret_999', 'export', 'done', NULL,
   '{"subtitleCardLen":"sentence","subtitleSize":80,"script":"Full secret script by alice@secret.co.th","sourceJobId":"job_secret_raw_2"}',
   '{"videoUrl":"/renders/clip1.mp4","preview":{"audioDurationMs":10000,"config":{"durationInFrames":300,"bgmFile":"/music/bg.mp3","bgmDuckSegments":[{"startMs":0,"endMs":9000}],"subtitleHighlightKeywords":true,"headlineHook":{"enabled":true,"headline":"วิธีเพิ่มยอดวิวใน 3 ขั้นตอน","durationMs":3000,"preset":"banner","topPercent":20},"keywordPopups":[{"text":"ซับปกติที่อ่านง่ายและชัดมาก","start":0,"end":140,"size":80,"color":"#FFF","isHighlight":true},{"text":"ใช้ AIช่วยขาย ให้ยอดพุ่งขึ้น","start":140,"end":290,"size":80,"color":"#FFF","isHighlight":false}],"bgVideos":[{"src":"https://cdn.pexels.com/video/901.mp4","start":0,"end":3.5,"relevanceScore":4,"provider":"pexels"},{"src":"motion://kinetic-1","start":3.5,"end":7.0,"relevanceScore":5,"provider":"motion"},{"src":"https://cdn.pexels.com/video/902.mp4","start":7.0,"end":10.0,"relevanceScore":4,"provider":"pexels"}]}}}',
   ${nowMs - 100000}, ${nowMs - 95000}, ${nowMs - 60000}),
  ('job_byok_invalid_key', 'user_secret_999', 'create', 'failed', 'invalid_key',
   '{"subtitleCardLen":"sentence"}', NULL,
   ${nowMs - 90000}, ${nowMs - 89000}, ${nowMs - 88000}),
  ('hero155-ctc-job', 'hero155-user-1', 'create', 'done', NULL,
   '{"subtitleCardLen":"sentence"}',
   '{"preview":{"audioDurationMs":3815,"config":{"durationInFrames":120}}}',
   ${nowMs - 80000}, ${nowMs - 79000}, ${nowMs - 78000}),
  ('job_secret_raw_2', 'user_secret_999', 'create', 'done', NULL,
   '{"stockSource":"kie-image","imageEngine":"runpod"}',
   '{"preview":{"audioDurationMs":9000,"config":{"durationInFrames":270,"bgVideos":[{"src":"/renders/still-a.mp4","start":0,"end":6,"provider":"runpod","stillShotCount":2},{"src":"/renders/still-b.mp4","start":6,"end":9,"provider":"runpod"}]}}}',
   ${nowMs - 70000}, ${nowMs - 69000}, ${nowMs - 68000}),
  ('job_secret_raw_3', 'user_secret_999', 'create', 'done', NULL,
   '{"stockSource":"kie-image","imageEngine":"runpod","targetClipCount":8}',
   '{"preview":{"audioDurationMs":9000,"config":{"durationInFrames":270,"bgVideos":[{"src":"/renders/still-c.mp4","start":0,"end":6,"provider":"runpod"},{"src":"/renders/still-d.mp4","start":6,"end":9,"provider":"runpod"}]}}}',
   ${nowMs - 67000}, ${nowMs - 66000}, ${nowMs - 65000}),
  ('job_team_test_1', 'user_team_1', 'export', 'failed', 'render_crash',
   '{"subtitleCardLen":"sentence"}',
   '{"preview":{"audioDurationMs":9000,"config":{"durationInFrames":270,"bgVideos":[{"src":"https://cdn.pexels.com/video/903.mp4","start":0,"end":9,"provider":"pexels"}]}}}',
   ${nowMs - 64000}, ${nowMs - 63000}, ${nowMs - 62000}),
  ('job_team_test_2', 'user_team_1', 'create', 'done', NULL,
   '{"subtitleCardLen":"sentence"}',
   '{"preview":{"audioDurationMs":9000,"config":{"durationInFrames":270,"bgVideos":[{"src":"https://cdn.pexels.com/video/904.mp4","start":0,"end":9,"provider":"pexels"}]}}}',
   ${nowMs - 61000}, ${nowMs - 60000}, ${nowMs - 59000});

INSERT INTO TelemetryEvent VALUES
  ('te1', 'subtitle_acoustic_done', 'aligned', 1200, 1200, '{"applied":true,"disagreementMedianMs":45,"disagreementMaxMs":160}', ${nowMs - 50000}, NULL),
  ('te2', 'subtitle_verification_done', 'aligned', 900, 900, '{"medianAbsStartDeltaMs":50,"maxAbsStartDeltaMs":190}', ${nowMs - 50000}, NULL),
  ('te4', 'subtitle_quality_report', 'unverified_alignment', NULL, NULL, '{"timingSource":"partial_forced_alignment"}', ${nowMs - 50000}, NULL),
  ('te5', 'subtitle_quality_report', 'unverified_alignment', NULL, NULL, '{"timingSource":"tts_segment_timing"}', ${nowMs - 50000}, NULL),
  ('te6', 'subtitle_quality_report', 'text_mismatch', NULL, NULL, '{"jobId":"job_secret_raw_2","timingSource":"partial_forced_alignment"}', ${nowMs - 50000}, 'user_secret_999'),
  ('te7', 'subtitle_quality_report', 'text_mismatch', NULL, NULL, '{"jobId":"job_secret_raw_1","mode":"export","creatorEdited":false}', ${nowMs - 40000}, 'user_secret_999'),
  ('te3', 'fetch_stock_server_done', 'done', 4500, NULL, '{"visionRankingUsed":true,"visionRankingFailed":false,"availableAssetCount":10,"distinctAssetCount":10,"noCandidateKeywords":0,"forcedFallbackCount":0,"normalizeMsTotal":2200,"normalizeRanCount":2,"normalizeSkippedCount":8,"normalizeFailedCount":0}', ${nowMs - 50000}, 'user_secret_999'),
  ('te_team', 'fetch_stock_server_done', 'done', 4500, NULL, '{"visionRankingUsed":false,"visionRankingFailed":true,"availableAssetCount":2,"distinctAssetCount":1,"noCandidateKeywords":3,"forcedFallbackCount":2}', ${nowMs - 50000}, 'user_team_1');

INSERT INTO SiteConfig VALUES ('thaiLoanwordsAuto', '{"words":["เอไอ"],"denylist":[]}');
`;
      execFileSync("sqlite3", [dbPath], { input: seedSql, encoding: "utf8" });

      execFileSync("sqlite3", [dbPath], { input: "ALTER TABLE VideoJob ADD COLUMN projectId TEXT; ALTER TABLE VideoJob ADD COLUMN errorProvider TEXT;", encoding: "utf8" });
      const trendFile = path.join(sandboxDir, "trend.jsonl");
      const sqliteOpts = parseCliArgs([
        "--source=sqlite",
        `--db=${dbPath}`,
        `--trend-file=${trendFile}`,
        "--date=2026-12-03",
        "--format=markdown",
      ]);
      const sqliteReport = await runDailyClipQualityAudit(sqliteOpts);
      const mdOutput = renderMarkdownReport(sqliteReport);
      const jsonOutput = JSON.stringify(sqliteReport);

      check("SQLite read-only audit runs cleanly and collects NorthStar + SupportTicket + Telemetry + ClipSample", sqliteReport.layer1.northStarLatest?.activeCreators === 190 && sqliteReport.layer1.supportTickets.openCount === 1 && sqliteReport.layer2.sampledClips === 3 && sqliteReport.layer1.brollTelemetry.visionRerankRatePct === 100);
      check(
        "the team's test jobs, clips and telemetry stay out of every number, and the report says how many",
        sqliteReport.layer2.sampledClips === 3
          && sqliteReport.layer1.pipeline.totalJobs === 4
          && sqliteReport.layer1.pipeline.exportFailureRatePct === 0
          && sqliteReport.layer1.brollTelemetry.visionRerankRatePct === 100
          && sqliteReport.teamJobsLeftOut === 2
          && mdOutput.includes("**2** team test job(s) left out"),
        JSON.stringify({ sampled: sqliteReport.layer2.sampledClips, pipeline: sqliteReport.layer1.pipeline, left: sqliteReport.teamJobsLeftOut }),
      );
      check(
        "from the database, a create job and its export reporting the same finding count as one",
        sqliteReport.layer1.subtitleSync.qualityReportCounts.text_mismatch === 1,
        JSON.stringify(sqliteReport.layer1.subtitleSync.qualityReportCounts),
      );
      check(
        "a long still marked as two shots is read as two shots from the database; an unmarked one stays one long shot",
        sqliteReport.layer2.affectedClipsByCode.broll_pacing_out_of_range === 1
          && sqliteReport.layer2.defectCounts.broll_pacing_out_of_range === 1,
        JSON.stringify(sqliteReport.layer2.defectCounts),
      );
      check("SQLite read-only audit excludes BYOK invalid_key from platform failure rate and skips hero155-* smoke rows",
        sqliteReport.layer1.pipeline.exportFailureRatePct === 0
        && sqliteReport.layer1.pipeline.exportUserConfigFailed === 1
        && sqliteReport.layer1.pipeline.exportTotal === 3
        && mdOutput.includes("1 BYOK/user-config excluded"),
        JSON.stringify(sqliteReport.layer1.pipeline),
      );
      check(
        "SQLite read-only audit counts unverified_alignment only for a fallback clock",
        sqliteReport.layer1.subtitleSync.qualityReportCounts.unverified_alignment === 1,
        JSON.stringify(sqliteReport.layer1.subtitleSync.qualityReportCounts),
      );
      check("no eligible outcome denominator is unknown, not zero conversion rate", sqliteReport.layer1.openingOutcomes?.previewToExport24h.eligible === 0 && sqliteReport.layer1.openingOutcomes.previewToExport24h.ratePct === null);
      const day = 86400000;
      const outcomeJob = (id: string, owner: string, project: string, type: string, at: number | string) =>
        `INSERT INTO VideoJob (id,userId,projectId,type,status,createdAt,startedAt,finishedAt) VALUES ('${id}','${owner}','${project}','${type}','done',${nowMs - 1000},${nowMs - 900},'${at}');`;
      const outcomeSeeds = [
        outcomeJob("cohort-a-preview", "user_secret_999", "project-a", "create", nowMs - 12 * day),
        outcomeJob("cohort-a-export", "user_secret_999", "project-a", "export", new Date(nowMs - 11.5 * day).toISOString()),
        outcomeJob("cohort-a-reexport", "user_secret_999", "project-a", "export", nowMs - 10 * day),
        outcomeJob("cohort-b-preview", "user_secret_999", "project-b", "create", nowMs - 10 * day),
        outcomeJob("cohort-b-export", "user_secret_999", "project-b", "export", nowMs - 9.5 * day),
        outcomeJob("cohort-immature-preview", "user_secret_999", "project-immature", "create", nowMs - 1000),
        outcomeJob("cohort-immature-export", "user_secret_999", "project-immature", "export", nowMs - 500),
        outcomeJob("team-cohort-preview", "user_team_1", "project-team", "create", nowMs - 12 * day),
        outcomeJob("team-cohort-export", "user_team_1", "project-team", "export", nowMs - 11.5 * day),
        outcomeJob("hero177-preview", "user_secret_999", "project-test", "create", nowMs - 12 * day),
        outcomeJob("hero177-export", "user_secret_999", "project-test", "export", nowMs - 11.5 * day),
      ];
      execFileSync("sqlite3", [dbPath], { input: outcomeSeeds.join("\n"), encoding: "utf8" });
      const outcomeQuery = buildReadOnlyAuditSql(nowMs - day, 25, nowMs).openingOutcomes;
      const outcomeRows = parseJsonObjectLines(execFileSync("sqlite3", ["-readonly", dbPath, outcomeQuery], { encoding: "utf8" }));
      check("mature 24h cohort excludes immature, team and synthetic jobs and counts distinct projects", outcomeRows[0].eligible === 2 && outcomeRows[0].converted === 2, JSON.stringify(outcomeRows));
      check("new-project 7d cohort counts a creator once and ignores original re-exports", outcomeRows[1].eligible === 1 && outcomeRows[1].converted === 1);
      check("nobody is left out when there are no misses", outcomeRows[2]?.outcome === "previewToExport24hWithoutMostStuck" && outcomeRows[2].eligible === 2 && outcomeRows[2].converted === 2, JSON.stringify(outcomeRows));
      check("outcome result never emits owner/project ids", !JSON.stringify(outcomeRows).includes("user_secret") && !JSON.stringify(outcomeRows).includes("project-a"));
      // A separate owner with only re-exports and a future/immature conversion must not convert.
      execFileSync("sqlite3", [dbPath], { input: `INSERT INTO User VALUES ('isolated', 'never-output@example.test', 'USER');\n` + [
        outcomeJob("isolated-preview", "isolated", "isolated-original", "create", nowMs - 15 * day),
        outcomeJob("isolated-export", "isolated", "isolated-original", "export", nowMs - 14 * day),
        outcomeJob("isolated-reexport", "isolated", "isolated-original", "export", nowMs - 13 * day),
        outcomeJob("old-preview", "isolated", "old-project", "create", nowMs - 16 * day),
        outcomeJob("old-export", "isolated", "old-project", "export", nowMs - 12 * day),
        outcomeJob("future-preview", "isolated", "future-project", "create", nowMs + day),
        outcomeJob("future-export", "isolated", "future-project", "export", nowMs + 2 * day),
      ].join("\n"), encoding: "utf8" });
      const isolationRows = parseJsonObjectLines(execFileSync("sqlite3", ["-readonly", dbPath, outcomeQuery], { encoding: "utf8" }));
      check("7d does not count preexisting projects, re-exports, future completions or another owner's projects", isolationRows[1].eligible === 2 && isolationRows[1].converted === 1);
      check("outcome SQL emits exactly aggregate keys and no raw identifiers", isolationRows.every(row =>
        Object.keys(row).sort().join(",") === "converted,eligible,outcome"
        && typeof row.eligible === "number" && typeof row.converted === "number"
        && ["previewToExport24h", "creatorNewProject7d", "previewToExport24hWithoutMostStuck"].includes(String(row.outcome))));
      // "busy" has the most projects (4, one miss); "stuck" has the most misses (2 of 3).
      const ownerJobs = (owner: string, projects: number, misses: number) => [
        `INSERT INTO User VALUES ('${owner}', 'never-output@example.test', 'USER');`,
        ...Array.from({ length: projects }, (_, i) => [
          outcomeJob(`${owner}-preview-${i}`, owner, `${owner}-${i}`, "create", nowMs - 20 * day),
          ...(i < misses ? [] : [outcomeJob(`${owner}-export-${i}`, owner, `${owner}-${i}`, "export", nowMs - 19.5 * day)]),
        ].join("\n")),
      ].join("\n");
      execFileSync("sqlite3", [dbPath], { input: `${ownerJobs("busy", 4, 1)}\n${ownerJobs("stuck", 3, 2)}`, encoding: "utf8" });
      const stuckRows = parseJsonObjectLines(execFileSync("sqlite3", ["-readonly", dbPath, outcomeQuery], { encoding: "utf8" }));
      check("the second 24h figure leaves out the account with the most misses, not the busiest one",
        stuckRows[0].eligible === 11 && stuckRows[0].converted === 7 && stuckRows[2].eligible === 8 && stuckRows[2].converted === 6, JSON.stringify(stuckRows));
      const stuckReport = await runDailyClipQualityAudit({ ...sqliteOpts, writeTrend: false });
      const stuckMd = renderMarkdownReport(stuckReport);
      check("report shows both 24h figures and how much one account holds",
        stuckMd.includes("**Preview to export in 24h**: 7/11 eligible (63.6%).")
        && stuckMd.includes("6/8 eligible (75%). That account holds 2 of 4 misses (50%)."), stuckMd.split("\n").filter((l) => l.includes("Preview to export")).join("\n"));
      check("the account left out stays anonymous", !/\b(busy|stuck)\b/.test(stuckMd + JSON.stringify(stuckReport)));
      // A big account can hold the most misses and still convert better than everyone else.
      check("the second figure may be the lower one", renderMarkdownReport({
        ...stuckReport,
        layer1: { ...stuckReport.layer1, openingOutcomes: { ...stuckReport.layer1.openingOutcomes!, previewToExport24h: { eligible: 104, converted: 92, ratePct: 88.5 }, previewToExport24hWithoutMostStuck: { eligible: 4, converted: 2, ratePct: 50 } } },
      }).includes("2/4 eligible (50%). That account holds 10 of 12 misses (83.3%)."));
      const allExported = { eligible: 2, converted: 2, ratePct: 100 };
      check("report has no second figure when there are no misses", !renderMarkdownReport({
        ...stuckReport,
        layer1: { ...stuckReport.layer1, openingOutcomes: { ...stuckReport.layer1.openingOutcomes!, previewToExport24h: allExported, previewToExport24hWithoutMostStuck: allExported } },
      }).includes("That account holds"));
      const readOnlyAttempt = spawnSync("sqlite3", ["-readonly", dbPath], { input: "PRAGMA query_only=ON; DELETE FROM VideoJob;", encoding: "utf8" });
      check("SQLite query-only fixture rejects mutation", readOnlyAttempt.status !== 0 && /readonly/i.test(readOnlyAttempt.stderr));

      // Numeric text affinity, UTC datetime, ISO and >1h processing survive SQL collection.
      execFileSync("sqlite3", [dbPath], { input: `CREATE TABLE mixed_times(id TEXT, type TEXT, status TEXT, errorCode TEXT, errorProvider TEXT, createdAt TEXT, startedAt TEXT, finishedAt TEXT, userId TEXT);
        INSERT INTO mixed_times VALUES ('numeric-text','create','done',NULL,NULL,'${nowMs - 8000000}','${nowMs - 7999000}','${nowMs - 799000}','user_secret_999');
        INSERT INTO mixed_times VALUES ('iso-text','export','done',NULL,NULL,'${new Date(nowMs - 60000).toISOString()}','${new Date(nowMs - 59000).toISOString()}','${new Date(nowMs - 1000).toISOString()}','user_secret_999');`, encoding: "utf8" });
      const mixedRows = parseJsonObjectLines(execFileSync("sqlite3", ["-readonly", dbPath, buildReadOnlyAuditSql(nowMs - day, 25, nowMs).videoJobs.replace("FROM VideoJob", "FROM mixed_times")], { encoding: "utf8" }));
      const mixedTiming = aggregatePipelineJobMetrics(mixedRows as unknown as Parameters<typeof aggregatePipelineJobMetrics>[0]);
      check("SQLite numeric text and ISO timestamps survive the window and preserve long tails", mixedTiming.totalJobs === 2 && mixedTiming.renderLatencyP95Ms === 7200000);
      const failedSourceOpts = { ...sqliteOpts, dbPath: path.join(sandboxDir, "missing-db"), writeTrend: false };
      const unavailable = await runDailyClipQualityAudit(failedSourceOpts);
      check("failed query stays fail-open with explicit missing evidence and unknown scores", unavailable.layer1.unavailableSources?.includes("videoJobs") === true && unavailable.scorecard.overallScore === null && unavailable.layer1.openingOutcomes === null && renderMarkdownReport(unavailable).includes("Unavailable evidence"));
      execFileSync("sqlite3", [dbPath], { input: "UPDATE TelemetryEvent SET properties=json_remove(properties, '$.normalizeRanCount') WHERE id='te3';" });
      const partialSqlTelemetry = await runDailyClipQualityAudit({ ...sqliteOpts, writeTrend: false });
      check("SQL projection preserves missing counts through collector and scorecard", partialSqlTelemetry.layer1.brollTelemetry.normalizeEvidenceComplete === false && partialSqlTelemetry.layer1.brollTelemetry.normalizeAvgMs === null && partialSqlTelemetry.layer1.brollTelemetry.normalizeP95Ms === 2200 && partialSqlTelemetry.scorecard.pillars.speedReliability === null);
      check("Markdown discloses partial normalization evidence", renderMarkdownReport(partialSqlTelemetry).includes("**Normalization evidence**: incomplete / unknown"));
      execFileSync("sqlite3", [dbPath], { input: "UPDATE TelemetryEvent SET properties=json_set(properties, '$.normalizeRanCount', 2) WHERE id='te3';" });
      check("SQLite audit writes 30-day trend log file", fs.existsSync(trendFile) && parseTrendLog(fs.readFileSync(trendFile, "utf8")).length === 1);
      check("Markdown & JSON reports contain ZERO PII (no email, no raw userId, no raw jobId, no raw script, no media path)",
        !mdOutput.includes("alice@secret.co.th")
        && !mdOutput.includes("user_secret_999")
        && !mdOutput.includes("job_secret_raw_1")
        && !mdOutput.includes("Full secret script")
        && !mdOutput.includes("/renders/clip1.mp4")
        && !jsonOutput.includes("alice@secret.co.th")
        && !jsonOutput.includes("user_secret_999")
        && !jsonOutput.includes("job_secret_raw_1")
        && !jsonOutput.includes("Full secret script")
        && !jsonOutput.includes("/renders/clip1.mp4"),
      );
      check("Markdown report includes Scorecard table, /admin/loanwords section, and Top 3 optimizations",
        mdOutput.includes("Production-Grade Quality Scorecard")
        && mdOutput.includes("/admin/loanwords")
        && mdOutput.includes("Top 3 Prioritized Optimizations"),
      );

      const emptyInput = path.join(sandboxDir, "empty.json");
      fs.writeFileSync(emptyInput, "{}");
      const emptyReport = await runDailyClipQualityAudit({ ...sqliteOpts, source: "json", inputPath: emptyInput, writeTrend: false });
      const emptyMd = renderMarkdownReport(emptyReport);
      check("missing JSON support remains null in report and trend", emptyReport.layer1.supportTickets.openCount === null && buildTrendEntry(emptyReport).metrics.openSupportTickets === null);
      check("no samples yields unknown usage without malformed units or PASS", emptyReport.layer2.viralPolish.headlineHookRatePct === null && !/unknown%|n\/ams|unknownms|HeadlineHook=0%|PASS/.test(emptyMd));
      check("missing inputs do not generate optimization advice", emptyReport.topOptimizations.length === 0);

      const evidenceInput = path.join(sandboxDir, "evidence-contract.json");
      for (const missing of ["duration", "attempts", "neither"] as const) {
        const sample = makeCleanSample();
        if (missing === "duration") {
          delete sample.audioDurationMs;
          delete sample.renderConfig!.durationInFrames;
        }
        fs.writeFileSync(evidenceInput, JSON.stringify({
          northStarSnapshots: [], supportTickets: { openCount: 0, openLast24hCount: 0, bySeverity: {}, byCategory: {} },
          videoJobs: [{ id: "fixture-complete", type: "export", status: "done", createdAt: 1000, startedAt: 2000, finishedAt: 3000 }],
          telemetryEvents: missing === "attempts" ? [{ name: "fetch_stock_server_done", normalizeMsTotal: 1000 }] : [],
          clipSamples: [sample], loanwordStore: {},
        }));
        const output = execFileSync(process.execPath, [
          "--import", "tsx", "scripts/ops-daily-clip-quality-audit.ts", "--source=json", `--input=${evidenceInput}`,
          "--format=json", "--no-trend-write",
        ], { encoding: "utf8" });
        const result = JSON.parse(output);
        check(`actual JSON CLI evidence contract: missing ${missing}`, missing === "neither"
          ? result.scorecard.overallScore !== null
          : result.scorecard.overallScore === null && result.scorecard.grade === "unknown");
        if (missing === "attempts") check("actual CLI keeps measured normalization tail with incomplete counts", result.layer1.brollTelemetry.normalizeP95Ms === 1000 && result.layer1.brollTelemetry.normalizeAvgMs === null && result.scorecard.speedEvidence !== "sufficient_coverage");
      }

      // 10b. JSON input mode + second day DoD delta + --vision disabled cleanly without API keys
      const jsonInputPath = path.join(sandboxDir, "input.json");
      fs.writeFileSync(
        jsonInputPath,
        JSON.stringify({
          northStarSnapshots: [makeHealthyLayer1().northStarLatest, makeHealthyLayer1().northStarPrior],
          supportTickets: { openCount: 0, openLast24hCount: 0, bySeverity: {}, byCategory: {} },
          videoJobs: [
            { id: "j1", type: "export", status: "done", createdAt: nowMs - 60000, startedAt: nowMs - 55000, finishedAt: nowMs - 30000 },
          ],
          telemetryEvents: [
            { name: "fetch_stock_server_done", status: "done", visionRankingUsed: true, availableAssetCount: 6, distinctAssetCount: 6, noCandidateKeywords: 0, normalizeMsTotal: 1500, normalizeRanCount: 1, normalizeSkippedCount: 5, normalizeFailedCount: 0 },
          ],
          clipSamples: [makeCleanSample("json_raw_clip_secret")],
        }),
        "utf8",
      );

      const jsonDay2Report = await runDailyClipQualityAudit(
        parseCliArgs([
          "--source=json",
          `--input=${jsonInputPath}`,
          `--trend-file=${trendFile}`,
          "--date=2026-12-04",
          "--format=json",
        ]),
      );
      check("JSON mode computes DoD delta against 2026-12-03 trend entry", jsonDay2Report.dayOverDayDelta !== null && jsonDay2Report.dayOverDayDelta.previousDate === "2026-12-03");
      check("Vision is disabled by default without needing API keys", jsonDay2Report.layer3Vision.enabled === false && jsonDay2Report.layer3Vision.status === "disabled");

      // Also verify --vision with no API key skips gracefully without crashing
      const prevGemini = process.env.GEMINI_API_KEY;
      const prevManaged = process.env.MANAGED_GEMINI_API_KEY;
      delete process.env.GEMINI_API_KEY;
      delete process.env.MANAGED_GEMINI_API_KEY;
      try {
        const visionNoKeyReport = await runDailyClipQualityAudit(
          parseCliArgs([
            "--source=json",
            `--input=${jsonInputPath}`,
            `--trend-file=${trendFile}`,
            "--no-trend-write",
            "--vision",
            "--date=2026-12-04",
          ]),
        );
        check("--vision without API key degrades gracefully (skipped_no_api_key)", visionNoKeyReport.layer3Vision.enabled === true && visionNoKeyReport.layer3Vision.status === "skipped_no_api_key");
      } finally {
        if (prevGemini !== undefined) process.env.GEMINI_API_KEY = prevGemini;
        if (prevManaged !== undefined) process.env.MANAGED_GEMINI_API_KEY = prevManaged;
      }
    } finally {
      fs.rmSync(sandboxDir, { recursive: true, force: true });
    }
  }

  // 11. SSH envelope parser + full Thai run regression checks
  {
    const sshEnvelope = JSON.stringify(
      {
        ok: true,
        columns: ["row_json"],
        row_count: 2,
        truncated: false,
        rows: [
          { row_json: JSON.stringify({ snapshotDate: "2026-12-04", activeCreators: 16 }) },
          { row_json: JSON.stringify({ snapshotDate: "2026-12-03", activeCreators: 15 }) },
        ],
      },
      null,
      2,
    );
    let truncatedRejected = false;
    try { parseJsonObjectLines(JSON.stringify({ ok: true, truncated: true, rows: [{ row_json: '{"status":"done"}' }] })); }
    catch { truncatedRejected = true; }
    check("truncated SQL envelopes cannot masquerade as complete timing coverage", truncatedRejected);
    const parsedRows = parseJsonObjectLines<{ snapshotDate: string; activeCreators: number }>(sshEnvelope);
    check(
      "parseJsonObjectLines unwraps heroai-audit-ro sql-ro JSON envelope",
      parsedRows.length === 2 && parsedRows[0].snapshotDate === "2026-12-04" && parsedRows[1].activeCreators === 15,
    );

    let failedClosed = false;
    try {
      parseJsonObjectLines(JSON.stringify({ ok: false, error: "OperationalError: mock failure" }));
    } catch (err) {
      failedClosed = err instanceof Error && err.message.includes("mock failure");
    }
    check("parseJsonObjectLines fails closed on { ok: false } SSH error envelope", failedClosed);

    const longThaiCandidates = extractSanitizedLoanwordCandidates([
      {
        rawId: "long_thai_run_test",
        renderConfig: {
          keywordPopups: [
            { text: "ทุกเย็นหลังจากเลิกงานฉันเดินกลับบ้านอย่างสบายใจ", start: 0, end: 60 },
          ],
        },
      },
    ]);
    check(
      "extractSanitizedLoanwordCandidates does not slice long Thai runs mid-word at char 18",
      !longThaiCandidates.some((c) => c.candidate.includes("กลับบ") || c.candidate.endsWith("บ")),
      JSON.stringify(longThaiCandidates),
    );
  }

  console.log(`\nALL ${passed} HERO-151 VERIFICATION CHECKS PASSED!`);
}

main().catch((error) => {
  console.error("\nVERIFICATION FAILED:", error);
  process.exitCode = 1;
});
