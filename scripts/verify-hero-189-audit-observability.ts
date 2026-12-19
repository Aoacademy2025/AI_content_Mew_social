#!/usr/bin/env tsx
/**
 * HERO-189 regression verification:
 *   1. Editor V2 RenderJob rows (BURN + RENDER) with `videoId = null` and shared
 *      `VideoJob.projectId` merge into one complete ClipAuditSample combining both
 *      `shortConfig` (bgVideos, bgmFile, bgmDuckSegments) and `subtitleConfig`
 *      (keywordPopups, headlineHook, subtitleHighlightKeywords, subtitleStatCards).
 *   2. Fully paired BURN+RENDER clips are sampled ahead of unpaired single-phase previews.
 *   3. `editSnapshot.cardLen` flows into `ClipAuditSample.subtitleCardMode`.
 *   4. Raw `projectId` is never leaked in the rendered Markdown/JSON output (Zero-PII).
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

let passed = 0;
let failed = 0;
function check(name: string, ok: boolean, detail?: string) {
  if (ok) {
    passed += 1;
    console.log(`  PASS: ${name}`);
  } else {
    failed += 1;
    console.error(`  FAIL: ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

console.log("HERO-189: Audit BURN+RENDER projectId merge & Zero-PII verification");

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "hero189-audit-"));
const dbPath = path.join(tmpDir, "audit.db");
const nowMs = Date.now();
const secretProjectId = "proj_hero189_sensitive_key_999";
const unpairedProjectId = "proj_hero189_unpaired_only_888";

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
      errorCode TEXT, inputJson TEXT, outputJson TEXT,
      createdAt INTEGER, startedAt INTEGER, finishedAt INTEGER
    );
    CREATE TABLE TelemetryEvent (
      id TEXT PRIMARY KEY, userId TEXT, name TEXT, status TEXT,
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

    INSERT INTO User VALUES ('cust-1', 'USER');
    INSERT INTO NorthStarDailySnapshot VALUES ('2026-12-14', 15, 37, 15, 10, 5, 13, 2, 1);
    INSERT INTO NorthStarDailySnapshot VALUES ('2026-12-13', 15, 37, 15, 10, 5, 13, 2, 1);

    -- Unpaired RENDER-only job (newer timestamp)
    INSERT INTO VideoJob VALUES (
      'vj-unpaired', 'cust-1', '${unpairedProjectId}', 'create', 'done', NULL,
      '{"templateId":"news-fast"}', '{}',
      ${nowMs - 60000}, ${nowMs - 55000}, ${nowMs - 30000}
    );
    INSERT INTO RenderJob VALUES (
      'rj-unpaired-render', 'cust-1', NULL, 'vj-unpaired', 'RENDER', 'DONE',
      '{"fps":30,"durationInFrames":300,"resolvedShortConfig":{"bgVideos":[{"src":"https://cdn.example/a.mp4","start":0,"end":3.5,"relevanceScore":0.9}],"bgmFile":null,"bgmVolume":0}}',
      ${nowMs - 40000}
    );

    -- Paired RENDER + BURN jobs with videoId = NULL, linked ONLY via VideoJob.projectId
    -- HERO-194: also populate VideoJob.outputJson (preview.config + videoUrl) AND a Video
    -- row with the same videoUrl so cross-table deduplication is verified end-to-end.
    INSERT INTO VideoJob VALUES (
      'vj-create', 'cust-1', '${secretProjectId}', 'create', 'done', NULL,
      '{"templateId":"health-simple","subtitleCardLen":"3"}',
      '{"videoUrl":"/api/renders/hero194-base.mp4","preview":{"audioDurationMs":10000,"config":{"bgVideos":[{"src":"https://cdn.example/b1.mp4","start":0,"end":3.5,"relevanceScore":0.92}]}}}',
      ${nowMs - 180000}, ${nowMs - 175000}, ${nowMs - 140000}
    );
    INSERT INTO VideoJob VALUES (
      'vj-export', 'cust-1', '${secretProjectId}', 'export', 'done', NULL,
      '{"sourceJobId":"vj-create","editSnapshot":{"cardLen":"3","subtitleConfig":{"fontSize":64}}}',
      '{"videoUrl":"/api/renders/hero194-export.mp4","subtitleEvidence":{"audioDurationMs":10000,"config":{"keywordPopups":[{"text":"ซับทดสอบ","start":0,"end":75}]}}}',
      ${nowMs - 120000}, ${nowMs - 115000}, ${nowMs - 100000}
    );
    INSERT INTO Video VALUES (
      'vid-hero194-dup', 'cust-1', 'COMPLETED',
      '{"bgVideos":[{"src":"https://cdn.example/b1.mp4","start":0,"end":3.5,"relevanceScore":0.92}]}',
      '/api/renders/hero194-export.mp4',
      ${nowMs - 105000}
    );
    INSERT INTO RenderJob VALUES (
      'rj-paired-render', 'cust-1', NULL, 'vj-create', 'RENDER', 'DONE',
      '{"fps":30,"durationInFrames":300,"resolvedShortConfig":{"bgVideos":[{"src":"https://cdn.example/b1.mp4","start":0,"end":3.5,"relevanceScore":0.92},{"src":"https://cdn.example/b2.mp4","start":3.5,"end":7.0,"relevanceScore":0.88}],"bgmFile":"/music/calm.mp3","bgmVolume":0.2,"bgmDuckSegments":[{"startMs":0,"endMs":10000}],"sfxMode":"subtle"}}',
      ${nowMs - 150000}
    );
    INSERT INTO RenderJob VALUES (
      'rj-paired-burn', 'cust-1', NULL, 'vj-export', 'BURN', 'DONE',
      '{"fps":30,"durationInFrames":300,"fontSizeOverride":64,"positionY":82,"resolvedSubtitleConfig":{"keywordPopups":[{"text":"ซับทดสอบ","start":0,"end":75},{"text":"สั้นกระชับ","start":75,"end":150},{"text":"ตรงจังหวะ","start":150,"end":225},{"text":"พอดีเลย","start":225,"end":295}],"headlineHook":{"enabled":true,"headline":"พาดหัวทดสอบ","topPercent":20},"subtitleHighlightKeywords":true,"subtitleStatCards":false}}',
      ${nowMs - 110000}
    );

    INSERT INTO TelemetryEvent VALUES (
      'te-1', 'cust-1', 'fetch_stock_server_done', 'done', 1200, NULL,
      '{"visionRankingUsed":true,"visionRankingFailed":false,"availableAssetCount":10,"distinctAssetCount":10,"noCandidateKeywords":0,"normalizeMsTotal":500,"normalizeRanCount":2,"normalizeSkippedCount":0,"normalizeFailedCount":0}',
      ${nowMs - 160000}
    );
  `;
  execFileSync("sqlite3", [dbPath], { input: schemaSql + "\nALTER TABLE VideoJob ADD COLUMN errorProvider TEXT;", encoding: "utf8" });

  // Run CLI with sample-limit=1 so prioritization of paired BURN+RENDER over newer unpaired RENDER is verified!
  const res = spawnSync(
    "npx",
    [
      "tsx",
      "scripts/ops-daily-clip-quality-audit.ts",
      "--source=sqlite",
      `--db=${dbPath}`,
      "--format=json",
      "--sample-limit=1",
      "--no-trend-write",
      "--no-style-preview-check",
    ],
    { encoding: "utf8", timeout: 30_000 },
  );
  assert.equal(res.status, 0, `CLI exited with ${res.status}: ${res.stderr}`);
  const report = JSON.parse(res.stdout);

  check(
    "1. paired BURN+RENDER clip is prioritized over newer unpaired RENDER-only clip",
    report.layer2.sampledClips === 1
      && report.layer2.clipResults[0].cardCount === 4
      && report.layer2.clipResults[0].brollSegmentCount === 2,
    JSON.stringify(report.layer2.clipResults[0]),
  );
  check(
    "2. merged clip has complete evidence across all 3 content pillars and cleanClips=1",
    report.layer2.cleanClips === 1
      && report.layer2.incompleteClips === 0
      && report.layer2.clipResults[0].evidence?.audioBgmSubSync === true
      && report.layer2.clipResults[0].evidence?.thaiTypography === true
      && report.layer2.clipResults[0].evidence?.brollQuality === true,
    JSON.stringify({
      clean: report.layer2.cleanClips,
      incomplete: report.layer2.incompleteClips,
      ev: report.layer2.clipResults[0]?.evidence,
    }),
  );
  check(
    "3. composite scorecard computes a numeric score (>=90) instead of unknown",
    typeof report.scorecard.overallScore === "number" && report.scorecard.overallScore >= 90,
    JSON.stringify(report.scorecard),
  );
  check(
    "4. Zero-PII: raw projectId never appears in serialized audit JSON",
    !res.stdout.includes(secretProjectId) && !res.stdout.includes(unpairedProjectId),
  );

  // HERO-194: With sample-limit=10, there are only 2 distinct clips (secretProjectId + unpairedProjectId),
  // even though secretProjectId also has VideoJob (create + export) and Video rows. Must NOT triple-count!
  const resAll = spawnSync(
    "npx",
    [
      "tsx",
      "scripts/ops-daily-clip-quality-audit.ts",
      "--source=sqlite",
      `--db=${dbPath}`,
      "--format=json",
      "--sample-limit=10",
      "--no-trend-write",
      "--no-style-preview-check",
    ],
    { encoding: "utf8", timeout: 30_000 },
  );
  assert.equal(resAll.status, 0, `CLI (--sample-limit=10) exited with ${resAll.status}: ${resAll.stderr}`);
  const reportAll = JSON.parse(resAll.stdout);
  check(
    "5. HERO-194: clip present in RenderJob + VideoJob + Video is sampled ONCE (2 unique clips total, not 5)",
    reportAll.layer2.sampledClips === 2,
    `expected sampledClips=2, got ${reportAll.layer2.sampledClips}`,
  );
} finally {
  fs.rmSync(tmpDir, { recursive: true, force: true });
}

console.log(`\nSummary: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
