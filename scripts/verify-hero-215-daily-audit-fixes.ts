#!/usr/bin/env tsx
/**
 * HERO-215 regression verification (Daily audit 2026-12-24):
 *   1. Cross-window BURN/RENDER audit pairing (`scripts/ops-daily-clip-quality-audit.ts`):
 *      - When a customer exports (`BURN`) inside the 24h window for a project whose preview
 *        `RENDER` finished >24h earlier (e.g. 59h ago), `clipSamplesRenderJobs` resolves the
 *        companion `DONE` `RENDER`'s `resolvedShortConfig` and `templateId` by `projectId` or
 *        `videoId` while ignoring synthetic `hero*-*` rows and keeping Zero-PII SQL invariants.
 *      - End-to-end `lintClipSample` marks all 3 pillars (`audioBgmSubSync`, `thaiTypography`,
 *        `brollQuality`) observed (`incompleteClips === 0`), preventing `overallScore: unknown`.
 *   2. SQLite-safe TTS & minute settlement (`src/lib/ai-spend-limits.ts`, `minute-limits.ts`,
 *      `ai-text-limits.ts`):
 *      - `refundAiAudioMinutes`, `refundMinutes`, `refundAiTextCalls` execute inside
 *        `prisma.$transaction` + `withTransientDbRetry` (no bare `prisma.$executeRaw` bypassing
 *        the FIFO `TransactionQueue`), and `recordAiAudioMinutes` wraps `prisma.user.update` in
 *        `withTransientDbRetry`.
 *      - `withTransientDbRetry` recovers from transient Prisma/SQLite `Code: 5 / database is
 *        locked` errors while rethrowing non-transient errors on attempt 1.
 *   3. Stock normalization duration cap (`src/lib/broll-asset-lib.ts`, `fetch-stock/route.ts`):
 *      - `STOCK_NORMALIZE_MAX_DURATION_SEC` is exported as `12` and passed unconditionally to
 *        both `cachedNormalize` and `freshNormalize` in `fetch-stock/route.ts`.
 *   4. Thai loanwords (`src/lib/thai-loanwords.ts`):
 *      - `ไซเดอร์` and `ทิปส์` are seeded in `THAI_LOANWORDS` and preserved intact by
 *        `tokenizeWords` (preventing ICU mid-word splits `ไซ|เด|อร์` and `ทิป|ส์`).
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { buildReadOnlyAuditSql, parseJsonObjectLines } from "./ops-daily-clip-quality-audit";
import { lintClipSample, lintClipSamples } from "../src/lib/ops-clip-quality-audit";
import { isTransientDbError, withTransientDbRetry } from "../src/lib/prisma-transient-retry";
import { STOCK_NORMALIZE_MAX_DURATION_SEC } from "../src/lib/broll-asset-lib";
import { THAI_LOANWORDS } from "../src/lib/thai-loanwords";
import { tokenizeWords } from "../src/lib/tts-timing";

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

async function main() {
  console.log("[1] Cross-window BURN <-> RENDER pairing in daily audit SQL");
  {
    const nowMs = Date.now();
    const sinceMs = nowMs - 24 * 60 * 60 * 1000;
    const sqlSet = buildReadOnlyAuditSql(sinceMs, 20, nowMs);
    const sql = sqlSet.clipSamplesRenderJobs;

    const teamOwnerTest = /EXISTS \(SELECT 1 FROM User u WHERE u\.id = (?:[a-z]\.)?userId AND u\.role = 'ADMIN'\)/g;
    check(
      "1a. clipSamplesRenderJobs preserves Zero-PII SQL contract (no userId leak outside team filter)",
      (sql.match(teamOwnerTest) ?? []).length === 1
        && !/\buserId\b/i.test(sql.replace(teamOwnerTest, "")),
    );
    check(
      "1b. clipSamplesRenderJobs excludes synthetic hero*-* rows in companion RENDER subqueries",
      (sql.match(/r2\.id NOT LIKE 'hero%-%'/g) ?? []).length >= 2,
    );

    const sandboxDir = fs.mkdtempSync(path.join(os.tmpdir(), "hero-215-audit-"));
    try {
      const dbPath = path.join(sandboxDir, "fixture.db");
      const shortConfig = {
        bgVideos: [
          { src: "/api/stocks/a.mp4", start: 0, end: 4.0, provider: "pexels", relevanceScore: 4 },
          { src: "/api/stocks/b.mp4", start: 4.0, end: 8.0, provider: "pixabay", relevanceScore: 4 },
        ],
        bgmFile: "chill.mp3",
        bgmVolume: 0.12,
        bgmDuckSegments: [{ startMs: 0, endMs: 8000 }],
        sfxMode: "subtle",
      };
      const subConfig = {
        videoUrl: "/api/renders/out-cross.mp4",
        headlineHook: { enabled: true, headline: "เคล็ดลับลดพุง", durationMs: 3000, preset: "banner", topPercent: 20 },
        subtitleHighlightKeywords: true,
        subtitleStatCards: true,
        keywordPopups: [
          { text: "แอปเปิ้ลไซเดอร์", start: 0, end: 110, size: 80, isHighlight: true },
          { text: "ช่วยคุมน้ำตาลได้ดี", start: 115, end: 235, size: 80, isHighlight: false },
        ],
      };
      const syntheticShortConfig = {
        bgVideos: [],
        bgmFile: null,
        bgmVolume: 0,
      };

      const renderPayload = JSON.stringify({
        fps: 30,
        durationInFrames: 240,
        resolvedShortConfig: shortConfig,
      }).replace(/'/g, "''");
      const burnPayload = JSON.stringify({
        fps: 30,
        durationInFrames: 240,
        positionY: 75,
        fontSizeOverride: 80,
        resolvedSubtitleConfig: subConfig,
      }).replace(/'/g, "''");
      const synthPayload = JSON.stringify({
        fps: 30,
        durationInFrames: 240,
        resolvedShortConfig: syntheticShortConfig,
      }).replace(/'/g, "''");

      const oldRenderAt = nowMs - 60 * 60 * 60 * 1000; // 60h ago (outside 24h window)
      const recentBurnAt = nowMs - 60 * 60 * 1000; // 1h ago (inside 24h window)

      const seedSql = `
CREATE TABLE User (id TEXT PRIMARY KEY, role TEXT);
CREATE TABLE VideoJob (id TEXT PRIMARY KEY, userId TEXT, projectId TEXT, type TEXT, status TEXT, inputJson TEXT, outputJson TEXT, createdAt INTEGER);
CREATE TABLE RenderJob (id TEXT PRIMARY KEY, userId TEXT, videoId TEXT, parentJobId TEXT, type TEXT, status TEXT, payload TEXT, createdAt INTEGER);

INSERT INTO User (id, role) VALUES ('cust_1', 'USER');

-- Project-paired cross-window case (Editor V2: videoId IS NULL, shared projectId)
INSERT INTO VideoJob (id, userId, projectId, type, status, inputJson, outputJson, createdAt) VALUES
  ('vj_create_old', 'cust_1', 'proj_cross_1', 'create', 'done', '{"templateId":"news-fast"}', '{"videoUrl":"/api/renders/preview-old.mp4"}', ${oldRenderAt}),
  ('vj_export_new', 'cust_1', 'proj_cross_1', 'export', 'done', '{"subtitleCardLen":"3"}', '{"videoUrl":"/api/renders/out-cross.mp4"}', ${recentBurnAt});

INSERT INTO RenderJob (id, userId, videoId, parentJobId, type, status, payload, createdAt) VALUES
  ('rj_render_old', 'cust_1', NULL, 'vj_create_old', 'RENDER', 'DONE', '${renderPayload}', ${oldRenderAt}),
  ('hero215-synth-render', 'cust_1', NULL, 'vj_create_old', 'RENDER', 'DONE', '${synthPayload}', ${recentBurnAt - 1000}),
  ('rj_burn_new', 'cust_1', NULL, 'vj_export_new', 'BURN', 'DONE', '${burnPayload}', ${recentBurnAt});

-- VideoId-paired cross-window case (legacy: projectId IS NULL, shared videoId)
INSERT INTO RenderJob (id, userId, videoId, parentJobId, type, status, payload, createdAt) VALUES
  ('rj_render_vid_old', 'cust_1', 'vid_legacy_1', NULL, 'RENDER', 'DONE', '${renderPayload}', ${oldRenderAt}),
  ('rj_burn_vid_new', 'cust_1', 'vid_legacy_1', NULL, 'BURN', 'DONE', '${burnPayload}', ${recentBurnAt});
`;
      execFileSync("sqlite3", [dbPath], { input: seedSql, encoding: "utf8" });
      const rawOut = execFileSync("sqlite3", ["-readonly", dbPath, sql], { encoding: "utf8" });
      const rows = parseJsonObjectLines(rawOut);

      check("1c. query returns both in-window BURN rows", rows.length === 2, `rows=${rows.length}`);
      const projRow = rows.find((r) => r.id === "rj_burn_new");
      const vidRow = rows.find((r) => r.id === "rj_burn_vid_new");

      const projShort = typeof projRow?.shortConfigJson === "string"
        ? JSON.parse(projRow.shortConfigJson)
        : projRow?.shortConfigJson;
      const vidShort = typeof vidRow?.shortConfigJson === "string"
        ? JSON.parse(vidRow.shortConfigJson)
        : vidRow?.shortConfigJson;

      check(
        "1d. projectId-paired cross-window BURN inherits 60h-old RENDER shortConfig (skipping hero*-* synth row)",
        Array.isArray(projShort?.bgVideos) && projShort.bgVideos.length === 2 && projShort.bgmFile === "chill.mp3",
        `short=${JSON.stringify(projShort)}`,
      );
      check(
        "1e. projectId-paired cross-window BURN inherits companion templateId='news-fast'",
        projRow?.templateId === "news-fast",
        `templateId=${String(projRow?.templateId)}`,
      );
      check(
        "1f. videoId-paired cross-window BURN inherits 60h-old RENDER shortConfig",
        Array.isArray(vidShort?.bgVideos) && vidShort.bgVideos.length === 2,
        `short=${JSON.stringify(vidShort)}`,
      );

      // Verify lintClipSample marks all 3 pillars complete when merged
      const mergedConfig = {
        ...projShort,
        ...(typeof projRow?.subtitleConfigJson === "string"
          ? JSON.parse(projRow.subtitleConfigJson)
          : projRow?.subtitleConfigJson),
      };
      const sample = {
        rawId: "proj_cross_1",
        subtitleCardMode: "3",
        subtitleSize: 80,
        subtitleVerticalPos: 75,
        audioDurationMs: 8000,
        templateId: "news-fast",
        renderConfig: mergedConfig,
      };
      const lint = lintClipSample(sample);
      const summary = lintClipSamples([sample]);
      check(
        "1g. cross-window BURN clip has complete evidence across all 3 pillars (0 incomplete)",
        lint.evidence?.audioBgmSubSync === true
          && lint.evidence?.thaiTypography === true
          && lint.evidence?.brollQuality === true
          && summary.incompleteClips === 0,
        `evidence=${JSON.stringify(lint.evidence)} incomplete=${summary.incompleteClips}`,
      );
    } finally {
      fs.rmSync(sandboxDir, { recursive: true, force: true });
    }
  }

  console.log("\n[2] SQLite-safe TTS & minute refund/reconcile settlement");
  {
    const aiSpendSrc = fs.readFileSync(path.join(process.cwd(), "src/lib/ai-spend-limits.ts"), "utf8");
    const minuteSrc = fs.readFileSync(path.join(process.cwd(), "src/lib/minute-limits.ts"), "utf8");
    const aiTextSrc = fs.readFileSync(path.join(process.cwd(), "src/lib/ai-text-limits.ts"), "utf8");

    check(
      "2a. ai-spend-limits has no bare prisma.$executeRaw outside prisma.$transaction",
      !/prisma\.\$executeRaw/.test(aiSpendSrc)
        && aiSpendSrc.includes("withTransientDbRetry")
        && aiSpendSrc.includes("tx.$executeRaw"),
    );
    check(
      "2b. minute-limits has no bare prisma.$executeRaw outside prisma.$transaction",
      !/prisma\.\$executeRaw/.test(minuteSrc)
        && minuteSrc.includes("withTransientDbRetry")
        && minuteSrc.includes("tx.$executeRaw"),
    );
    check(
      "2c. ai-text-limits has no bare prisma.$executeRaw outside prisma.$transaction",
      !/prisma\.\$executeRaw/.test(aiTextSrc)
        && aiTextSrc.includes("withTransientDbRetry")
        && aiTextSrc.includes("tx.$executeRaw"),
    );
    check(
      "2d. recordAiAudioMinutes wraps prisma.user.update in withTransientDbRetry",
      /export async function recordAiAudioMinutes[\s\S]*?withTransientDbRetry/.test(aiSpendSrc),
    );

    // Runtime test: simulate exact production error ("Raw query failed. Code: `5`. Message: `database is locked`")
    const sqliteBusyError = Object.assign(
      new Error("Invalid `prisma.$executeRaw()` invocation:\nRaw query failed. Code: `5`. Message: `database is locked`"),
      { code: "P2010" },
    );
    check("2e. isTransientDbError classifies SQLite Code 5 database-is-locked error", isTransientDbError(sqliteBusyError));

    let attempts = 0;
    const logs: string[] = [];
    const recovered = await withTransientDbRetry(
      async () => {
        attempts += 1;
        if (attempts < 2) throw sqliteBusyError;
        return "settled";
      },
      {
        label: "refundAiAudioMinutes",
        sleep: async () => {},
        log: (m) => logs.push(m),
      },
    );
    check(
      "2f. withTransientDbRetry recovers after transient database-is-locked on attempt 2",
      recovered === "settled" && attempts === 2 && logs.length === 1,
      `recovered=${recovered} attempts=${attempts} logs=${logs.length}`,
    );

    let nonTransientAttempts = 0;
    let nonTransientRethrown = false;
    try {
      await withTransientDbRetry(
        async () => {
          nonTransientAttempts += 1;
          throw new Error("Foreign key constraint failed");
        },
        { label: "refundAiAudioMinutes", sleep: async () => {}, log: () => {} },
      );
    } catch {
      nonTransientRethrown = true;
    }
    check(
      "2g. withTransientDbRetry rethrows non-transient DB errors immediately on attempt 1",
      nonTransientRethrown && nonTransientAttempts === 1,
    );
  }

  console.log("\n[3] Unconditional stock normalization duration cap");
  {
    check("3a. STOCK_NORMALIZE_MAX_DURATION_SEC is exported as 12s", STOCK_NORMALIZE_MAX_DURATION_SEC === 12);
    const fetchStockSrc = fs.readFileSync(
      path.join(process.cwd(), "src/app/api/videos/fetch-stock/route.ts"),
      "utf8",
    );
    check(
      "3b. cachedNormalize passes maxDurationSec: STOCK_NORMALIZE_MAX_DURATION_SEC",
      /cachedNormalize\s*=\s*await\s+normalizeForRemotion\(outPath,\s*\{[\s\S]*?maxDurationSec:\s*STOCK_NORMALIZE_MAX_DURATION_SEC/.test(fetchStockSrc),
    );
    check(
      "3c. freshNormalize passes maxDurationSec: STOCK_NORMALIZE_MAX_DURATION_SEC unconditionally",
      /freshNormalize\s*=\s*await\s+normalizeForRemotion\(outPath,\s*\{[\s\S]*?maxDurationSec:\s*STOCK_NORMALIZE_MAX_DURATION_SEC/.test(fetchStockSrc)
        && !/clip\.duration\s*>\s*14/.test(fetchStockSrc),
    );
  }

  console.log("\n[4] Seeded generic Thai loanwords (ไซเดอร์, ทิปส์)");
  {
    const icu = new Intl.Segmenter("th", { granularity: "word" });
    for (const word of ["ไซเดอร์", "ทิปส์"] as const) {
      const icuPieces = [...icu.segment(word)].map((s) => s.segment);
      check(`4a. ICU mis-splits ${word} without loanword seed`, icuPieces.length > 1, `icu=${icuPieces.join("|")}`);
      check(`4b. THAI_LOANWORDS seeds ${word}`, THAI_LOANWORDS.includes(word));
    }

    const ciderTokens = tokenizeWords("แอปเปิ้ลไซเดอร์ช่วยย่อยดีมาก").map((t) => t.word);
    check(
      "4c. tokenizeWords preserves ไซเดอร์ intact in Thai sentence",
      ciderTokens.includes("ไซเดอร์") && !ciderTokens.includes("เด"),
      `tokens=${JSON.stringify(ciderTokens)}`,
    );

    const tipsTokens = tokenizeWords("3 ทิปส์จัดโต๊ะทำงานให้สวย").map((t) => t.word);
    check(
      "4d. tokenizeWords preserves ทิปส์ intact in Thai sentence",
      tipsTokens.includes("ทิปส์") && !tipsTokens.includes("ส์"),
      `tokens=${JSON.stringify(tipsTokens)}`,
    );
  }

  console.log(`\nSummary: ${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
