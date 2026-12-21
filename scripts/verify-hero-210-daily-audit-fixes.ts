#!/usr/bin/env tsx
/**
 * HERO-210 verification harness (Daily audit 2026-12-21 fixes):
 *  1. Preview-only RENDER clips (`cards=0`, no BURN yet, no inputJson.headlineHook) keep
 *     HeadlineHook adoption denominator honest (HERO-207) without poisoning `thaiTypography`
 *     and `overallScore` to `UNKNOWN`; exported clips & broken snapshots stay fail-closed.
 *  2. `coverBrollTimeline` scales/strips `stillShotCount` when splitting/trimming multi-shot
 *     Ken Burns stills so 2.8–4.1s split slices no longer carry stale `stillShotCount: 2`,
 *     while untouched protected multi-shot stills keep their honest count.
 *  3. `กาล่า` and `แอคเซส` are seeded in `THAI_LOANWORDS` (tokenized whole) and everyday verb
 *     `ทา` is filtered by `COMMON_SHORT_THAI_WORDS` so `ทาครีม`/`ทาโลชั่น`/`ลองทา` do not
 *     surface as false-positive `/admin/loanwords` candidates.
 *  4. Informational `pipelineStageTimings` (`pipeline_step_done` p50/p95/max) is collected
 *     Zero-PII (team excluded) and rendered in Markdown/JSON without altering the scorecard.
 */

import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { coverBrollTimeline } from "../src/lib/broll-coverage";
import {
  aggregatePipelineStageTimings,
  extractSanitizedLoanwordCandidates,
  lintClipSample,
} from "../src/lib/ops-clip-quality-audit";
import { THAI_LOANWORDS } from "../src/lib/thai-loanwords";
import { tokenizeWords } from "../src/lib/tts-timing";

let passed = 0;
function check(name: string, cond: unknown, detail = ""): void {
  assert.ok(cond, `${name}${detail ? ` — ${detail}` : ""}`);
  passed += 1;
  console.log(`  ✓ ${name}`);
}

async function main(): Promise<void> {
  // ── 1. coverBrollTimeline stillShotCount scaling/stripping ────────────────
  console.log("\n[1] coverBrollTimeline stillShotCount scaling");
  {
    const splitResult = coverBrollTimeline(
      [
        {
          src: "/api/stocks/pexels-photo-1.mp4",
          start: 0,
          end: 5.6,
          clipDuration: 7,
          provider: "pexels",
          relevanceScore: 1,
          stillShotCount: 2,
        },
      ],
      [
        {
          src: "/api/stocks/pexels-photo-1.mp4",
          start: 0,
          end: 5.6,
          clipDuration: 7,
          provider: "pexels",
          relevanceScore: 1,
          stillShotCount: 2,
        },
        {
          src: "/api/stocks/pexels-alt-2.mp4",
          start: 0,
          end: 6,
          clipDuration: 8,
          provider: "pexels",
          relevanceScore: 1,
        },
      ],
      5.6,
      30,
      { pacingWindow: { minSec: 2.5, maxSec: 4.5 } },
    );
    check(
      "1a. 5.6s non-protected still split into two 2.8s segments strips stale stillShotCount",
      splitResult.segments.length === 2
        && splitResult.segments.every((s) => s.stillShotCount === undefined),
      JSON.stringify(splitResult.segments),
    );
    const lintSplit = lintClipSample({
      rawId: "hero210-split-still",
      renderConfig: { bgVideos: splitResult.segments },
    });
    check(
      "1b. split 2.8s segments produce 0 broll_pacing_out_of_range defects",
      lintSplit.defects.filter((d) => d.code === "broll_pacing_out_of_range").length === 0,
      JSON.stringify(lintSplit.defects),
    );

    const untouchedRunpod = coverBrollTimeline(
      [
        {
          src: "/api/stocks/runpod-1.mp4",
          start: 0,
          end: 6.0,
          clipDuration: 7.0,
          provider: "runpod",
          relevanceScore: 1,
          stillShotCount: 2,
        },
      ],
      [],
      6.0,
      30,
      { pacingWindow: { minSec: 2.5, maxSec: 4.5 } },
    );
    check(
      "1c. untouched protected 6.0s runpod 2-shot still preserves stillShotCount: 2",
      untouchedRunpod.segments.length === 1 && untouchedRunpod.segments[0]?.stillShotCount === 2,
      JSON.stringify(untouchedRunpod.segments),
    );

    const deadZoneRunpod = coverBrollTimeline(
      [
        {
          src: "/api/stocks/runpod-2.mp4",
          start: 0,
          end: 4.8,
          clipDuration: 6.0,
          provider: "runpod",
          relevanceScore: 1,
          stillShotCount: 2,
        },
      ],
      [],
      4.8,
      30,
      { pacingWindow: { minSec: 2.5, maxSec: 4.5 } },
    );
    check(
      "1d. untouched protected 4.8s runpod 2-shot still honestly keeps stillShotCount: 2",
      deadZoneRunpod.segments.length === 1 && deadZoneRunpod.segments[0]?.stillShotCount === 2,
      JSON.stringify(deadZoneRunpod.segments),
    );
  }

  // ── 2. Thai loanwords (กาล่า / แอคเซส) & ทา short-word filter ─────────────
  console.log("\n[2] Thai loanwords & ทา filter");
  {
    check("2a. กาล่า and แอคเซส are seeded in THAI_LOANWORDS", THAI_LOANWORDS.includes("กาล่า") && THAI_LOANWORDS.includes("แอคเซส"));
    const galaTokens = tokenizeWords("งานกาล่าคืนนี้และหิมะที่กาล่า").map((t) => t.word);
    const accessTokens = tokenizeWords("เปิดแอคเซสให้ลูกค้าใช้งาน").map((t) => t.word);
    check(
      "2b. tokenizeWords keeps กาล่า and แอคเซส intact without mid-word splits",
      galaTokens.includes("กาล่า") && accessTokens.includes("แอคเซส"),
      `gala=${galaTokens.join("|")} access=${accessTokens.join("|")}`,
    );

    const candidates = extractSanitizedLoanwordCandidates([
      [
        "ลองทาครีมเนื้อบางๆ ทาโลชั่นแล้วทาท้องแขน ทาให้ทั่ว ทาให้ลูก กลับบ้านมาทา มือแล้วทา",
        "งานกาล่าเปิดแอคเซสพิเศษ",
      ],
    ]);
    const names = candidates.map((c) => c.candidate);
    check(
      "2c. everyday ทา phrases and seeded กาล่า/แอคเซส produce 0 false-positive loanword candidates",
      names.length === 0,
      `unexpected candidates=${names.join(", ")}`,
    );
  }

  // ── 3. Pipeline stage timing aggregation ──────────────────────────────────
  console.log("\n[3] pipelineStageTimings aggregation");
  {
    const stages = aggregatePipelineStageTimings([
      { step: "render", durationMs: 40_000 },
      { step: "render", durationMs: 250_000 },
      { step: "tts", durationMs: 20_000 },
      { step: "tts", durationMs: 90_000 },
      { step: null, durationMs: 5_000 },
      { step: "bad", durationMs: -1 },
    ]);
    check(
      "3a. sorts stages by p95 desc and computes count/p50/p95/max",
      stages.length === 2
        && stages[0]?.step === "render"
        && stages[0]?.count === 2
        && stages[0]?.maxMs === 250_000
        && stages[1]?.step === "tts",
      JSON.stringify(stages),
    );
  }

  // ── 4. Preview-only Typography observability + fail-closed + stage timings ─
  console.log("\n[4] End-to-end SQLite audit (Typography scorecard + stage timings)");
  {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "hero210-audit-"));
    const dbPath = path.join(tmpDir, "audit.db");
    const nowMs = Date.now();
    try {
      const schemaSql = `
        CREATE TABLE User (id TEXT PRIMARY KEY, role TEXT);
        CREATE TABLE NorthStarDailySnapshot (
          snapshotDate TEXT PRIMARY KEY,
          activeRecurringPayers INTEGER, activePayingCustomers INTEGER,
          activeCreators INTEGER, monthlyCreators INTEGER, annualCreators INTEGER,
          videoCreators INTEGER, scriptCreators INTEGER, imageCreators INTEGER
        );
        CREATE TABLE SupportTicket (
          id TEXT PRIMARY KEY, status TEXT, severity TEXT, category TEXT, createdAt INTEGER
        );
        CREATE TABLE VideoJob (
          id TEXT PRIMARY KEY, userId TEXT, projectId TEXT, type TEXT, status TEXT,
          errorCode TEXT, errorProvider TEXT, inputJson TEXT, outputJson TEXT,
          createdAt INTEGER, startedAt INTEGER, finishedAt INTEGER
        );
        CREATE TABLE TelemetryEvent (
          id TEXT PRIMARY KEY, userId TEXT, name TEXT, step TEXT, status TEXT,
          durationMs INTEGER, value REAL, properties TEXT, createdAt INTEGER
        );
        CREATE TABLE RenderJob (
          id TEXT PRIMARY KEY, userId TEXT, videoId TEXT, parentJobId TEXT,
          type TEXT, status TEXT, payload TEXT, createdAt INTEGER
        );
        CREATE TABLE Video (
          id TEXT PRIMARY KEY, userId TEXT, status TEXT, renderConfig TEXT, videoUrl TEXT, createdAt INTEGER
        );
        CREATE TABLE SiteConfig (key TEXT PRIMARY KEY, value TEXT);

        INSERT INTO User VALUES ('cust-1', 'USER'), ('admin-1', 'ADMIN');
        INSERT INTO NorthStarDailySnapshot VALUES ('2026-12-21', 13, 33, 14, 10, 4, 12, 2, 1);

        -- Exported paired clip (RENDER + BURN) with full typography
        INSERT INTO VideoJob VALUES (
          'vj-1-create', 'cust-1', 'proj-1', 'create', 'done', NULL, NULL,
          '{"templateId":"news-fast"}', '{}', ${nowMs - 120000}, ${nowMs - 118000}, ${nowMs - 70000}
        );
        INSERT INTO VideoJob VALUES (
          'vj-1-export', 'cust-1', 'proj-1', 'export', 'done', NULL, NULL,
          '{"sourceJobId":"vj-1-create"}', '{}', ${nowMs - 60000}, ${nowMs - 58000}, ${nowMs - 20000}
        );
        INSERT INTO RenderJob VALUES (
          'rj-1-render', 'cust-1', NULL, 'vj-1-create', 'RENDER', 'DONE',
          '{"fps":30,"durationInFrames":300,"resolvedShortConfig":{"keywordPopups":[],"bgVideos":[{"src":"https://cdn.example/a.mp4","start":0,"end":3.5,"relevanceScore":0.9}],"headlineHook":null,"bgmFile":null,"bgmVolume":0,"sfxMode":"subtle"}}',
          ${nowMs - 75000}
        );
        INSERT INTO RenderJob VALUES (
          'rj-1-burn', 'cust-1', NULL, 'vj-1-export', 'BURN', 'DONE',
          '{"fps":30,"durationInFrames":300,"resolvedSubtitleConfig":{"keywordPopups":[{"text":"สวัสดีครับ","start":0,"end":90}],"headlineHook":{"enabled":true,"headline":"หัวข้อทดสอบ"},"subtitleHighlightKeywords":true,"subtitleStatCards":false}}',
          ${nowMs - 25000}
        );

        -- Preview-only RENDER clip with NO inputJson.headlineHook (must NOT poison thaiTypography to UNKNOWN)
        INSERT INTO VideoJob VALUES (
          'vj-2-create', 'cust-1', 'proj-2', 'create', 'done', NULL, NULL,
          '{"templateId":"news-fast"}', '{}', ${nowMs - 90000}, ${nowMs - 88000}, ${nowMs - 50000}
        );
        INSERT INTO RenderJob VALUES (
          'rj-2-render', 'cust-1', NULL, 'vj-2-create', 'RENDER', 'DONE',
          '{"fps":30,"durationInFrames":300,"resolvedShortConfig":{"keywordPopups":[],"bgVideos":[{"src":"https://cdn.example/b.mp4","start":0,"end":3.5,"relevanceScore":0.9}],"headlineHook":null,"bgmFile":null,"bgmVolume":0,"sfxMode":"none"}}',
          ${nowMs - 55000}
        );

        -- Stage timings: customer rows included, team row excluded
        INSERT INTO TelemetryEvent VALUES
          ('te-1', 'cust-1', 'pipeline_step_done', 'render', 'done', 48000, NULL, '{}', ${nowMs - 40000}),
          ('te-2', 'cust-1', 'pipeline_step_done', 'captions', 'done', 25000, NULL, '{}', ${nowMs - 40000}),
          ('te-3', 'admin-1', 'pipeline_step_done', 'render', 'done', 999999, NULL, '{}', ${nowMs - 40000});
      `;
      execFileSync("sqlite3", [dbPath], { input: schemaSql, encoding: "utf8" });

      const jsonRun = spawnSync(
        "npx",
        [
          "tsx",
          "scripts/ops-daily-clip-quality-audit.ts",
          "--source=sqlite",
          `--db=${dbPath}`,
          "--format=json",
          "--no-trend-write",
          "--no-style-preview-check",
        ],
        { encoding: "utf8", timeout: 30_000 },
      );
      assert.equal(jsonRun.status, 0, jsonRun.stderr);
      const report = JSON.parse(jsonRun.stdout);

      check(
        "4a. thaiTypography & overallScore stay numeric (not UNKNOWN) when preview-only clip omits headlineHook",
        report.scorecard.pillars.thaiTypography === 100 && typeof report.scorecard.overallScore === "number",
        JSON.stringify(report.scorecard),
      );
      check(
        "4b. HERO-207 HeadlineHook adoption denominator still excludes preview-only clip (1/1 observed = 100%)",
        report.layer1.viralPolish.evidenceSamples.headlineHook === 1
          && report.layer1.viralPolish.headlineHookCount === 1
          && report.layer1.viralPolish.headlineHookRatePct === 100,
        JSON.stringify(report.layer1.viralPolish),
      );
      const stages = report.layer1.pipelineStageTimings ?? [];
      check(
        "4c. pipelineStageTimings captures customer steps and excludes team ADMIN outlier (999999ms)",
        stages.length === 2
          && stages[0]?.step === "render"
          && stages[0]?.maxMs === 48000
          && stages[1]?.step === "captions"
          && stages[1]?.maxMs === 25000,
        JSON.stringify(stages),
      );

      const mdRun = spawnSync(
        "npx",
        [
          "tsx",
          "scripts/ops-daily-clip-quality-audit.ts",
          "--source=sqlite",
          `--db=${dbPath}`,
          "--format=markdown",
          "--no-trend-write",
          "--no-style-preview-check",
        ],
        { encoding: "utf8", timeout: 30_000 },
      );
      assert.equal(mdRun.status, 0, mdRun.stderr);
      check(
        "4d. Markdown renders pipeline stage timings table",
        mdRun.stdout.includes("### Pipeline stage timings (`pipeline_step_done`, informational)")
          && mdRun.stdout.includes("| `render` | 1 |"),
      );

      // Fail-closed check: non-preview clip missing headlineHook MUST still yield thaiTypography = false
      const brokenExport = lintClipSample({
        rawId: "hero210-broken-export",
        previewOnly: false,
        renderConfig: {
          keywordPopups: [{ text: "สวัสดี", start: 0, end: 60 }],
          bgmFile: null,
          bgmVolume: 0,
        },
      });
      check(
        "4e. exported clip missing headlineHook stays fail-closed (evidence.thaiTypography === false)",
        brokenExport.evidence?.thaiTypography === false,
        JSON.stringify(brokenExport.evidence),
      );
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  }

  console.log(`\nHERO-210 verify: ALL ${passed} CHECKS PASSED`);
}

main().catch((err) => {
  console.error("FAIL:", err);
  process.exit(1);
});
