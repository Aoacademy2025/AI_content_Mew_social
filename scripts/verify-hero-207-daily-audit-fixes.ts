#!/usr/bin/env tsx
/**
 * HERO-207 regression verifier (Daily Audit 2026-12-20):
 * 1. `forEachInFailFastBatches` operates as a fail-fast sliding worker pool:
 *    - fast workers start subsequent items immediately while a slow sibling is in flight,
 *    - concurrent in-flight workers never exceed `batchSize`,
 *    - `shouldStop(result) === true` halts new launches and returns unstarted items in order,
 *    - an unhandled handler throw halts new launches and propagates the error.
 * 2. `resolveHeroRunpodConcurrency` keeps `runpod-custom` strictly capped at 2 while allowing
 *    `runpod-public` to default to 4 (overridable via `HERO_RUNPOD_PUBLIC_CONCURRENCY`, cap 6),
 *    and `fetch-stock/route.ts` wires it for both Hero-only and Auto Mix RunPod paths.
 * 3. `แทรมโพลีน`, `เช็กเอาต์`, `วิตามินบี`, `วิตามินเค` are seeded in `THAI_LOANWORDS`,
 *    stay whole in `loanwordSpans` / `tokenizeWords`, and no longer fragment in
 *    `extractSanitizedLoanwordCandidates`, while unsafe running-text substrings (`ทีละคน`,
 *    `ทีละนิด`, `การเตรียม`) remain unseeded so `นาทีละคน` and `ต้องการเตรียมพร้อม` stay safe.
 * 4. `ops-daily-clip-quality-audit.ts` restores `RENDER`-only HeadlineHook observability from
 *    `VideoJob.inputJson.headlineHook` and omits preview-stripped `shortConfig.headlineHook = null`
 *    instead of falsely counting preview-only clips as disabled (while keeping `BURN` authoritative
 *    and guaranteeing Zero-PII output).
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { forEachInFailFastBatches } from "../src/lib/hero-image-resilience";
import {
  DEFAULT_HERO_RUNPOD_CUSTOM_CONCURRENCY,
  DEFAULT_HERO_RUNPOD_PUBLIC_CONCURRENCY,
  MAX_HERO_RUNPOD_CUSTOM_CONCURRENCY,
  MAX_HERO_RUNPOD_PUBLIC_CONCURRENCY,
  resolveHeroRunpodConcurrency,
} from "../src/lib/hero-image-route-policy";
import { loanwordSpans, THAI_LOANWORDS } from "../src/lib/thai-loanwords";
import { THAI_COMPOUNDS } from "../src/lib/thai-compounds";
import { tokenizeWords } from "../src/lib/tts-timing";
import { extractSanitizedLoanwordCandidates } from "../src/lib/ops-clip-quality-audit";

let passed = 0;
function check(name: string, ok: boolean, detail?: string) {
  assert.ok(ok, `${name}${detail ? ` — ${detail}` : ""}`);
  passed += 1;
  console.log(`  PASS: ${name}`);
}

async function main() {
  console.log("HERO-207: Daily audit 2026-12-20 regression verification");

  // ── 1. Sliding worker pool + fail-fast semantics ──────────────────────────
  {
    const events: string[] = [];
    let inFlight = 0;
    let maxInFlight = 0;
    let releaseSlow!: () => void;
    const slowGate = new Promise<void>((resolve) => {
      releaseSlow = resolve;
    });

    const outcomePromise = forEachInFailFastBatches(
      [0, 1, 2, 3],
      2,
      async (item) => {
        inFlight += 1;
        maxInFlight = Math.max(maxInFlight, inFlight);
        events.push(`start:${item}`);
        try {
          if (item === 0) {
            // Slow straggler in slot 0 — must NOT block slot 1 from picking up items 2 and 3.
            await slowGate;
          } else {
            await new Promise((r) => setTimeout(r, 10));
            if (item === 2) releaseSlow();
          }
          events.push(`end:${item}`);
          return { stop: false };
        } finally {
          inFlight -= 1;
        }
      },
      (res) => res.stop,
    );

    const outcome = await outcomePromise;
    check(
      "1a. sliding pool starts item 2 BEFORE slow item 0 finishes (no lock-step barrier)",
      events.indexOf("start:2") !== -1 && events.indexOf("start:2") < events.indexOf("end:0"),
      events.join(" -> "),
    );
    check(
      "1b. sliding pool respects concurrency cap (maxInFlight === 2)",
      maxInFlight === 2,
      `maxInFlight=${maxInFlight}`,
    );
    check(
      "1c. sliding pool returns all processed items in input order with empty skipped",
      JSON.stringify(outcome.processed) === "[0,1,2,3]"
        && outcome.skipped.length === 0
        && outcome.stopped === false,
      JSON.stringify(outcome),
    );
  }

  {
    // Fail-fast on async stop signal: once item 1 triggers stop, no items past in-flight launch.
    const started: number[] = [];
    let releaseZero!: () => void;
    const zeroGate = new Promise<void>((resolve) => {
      releaseZero = resolve;
    });
    const outcomePromise = forEachInFailFastBatches(
      [0, 1, 2, 3, 4, 5],
      2,
      async (item) => {
        started.push(item);
        if (item === 0) {
          await zeroGate;
          return { stop: false };
        }
        if (item === 1) {
          await new Promise((r) => setTimeout(r, 10));
          releaseZero();
          return { stop: true };
        }
        return { stop: false };
      },
      (res) => res.stop,
    );
    const outcome = await outcomePromise;
    check(
      "1d. fail-fast halts new launches once a worker signals stop while draining in-flight work",
      outcome.stopped === true
        && JSON.stringify(started) === "[0,1]"
        && JSON.stringify(outcome.processed) === "[0,1]"
        && JSON.stringify(outcome.skipped) === "[2,3,4,5]",
      JSON.stringify({ started, outcome }),
    );
  }

  {
    // Handler throw halts new launches and propagates cleanly.
    const started: number[] = [];
    let caught: Error | null = null;
    try {
      await forEachInFailFastBatches(
        [0, 1, 2, 3],
        2,
        async (item) => {
          started.push(item);
          if (item === 0) throw new Error("budget_hold_boom");
          await new Promise((r) => setTimeout(r, 15));
          return { stop: false };
        },
        (res) => res.stop,
      );
    } catch (err) {
      caught = err as Error;
    }
    check(
      "1e. handler throw stops new launches and rethrows error",
      caught?.message === "budget_hold_boom" && started.length === 2,
      JSON.stringify({ message: caught?.message, started }),
    );
  }

  // ── 2. Route-aware RunPod concurrency policy + wiring ─────────────────────
  check(
    "2a. runpod-custom defaults to 2 and stays strictly capped at 2",
    resolveHeroRunpodConcurrency("runpod-custom", {}) === DEFAULT_HERO_RUNPOD_CUSTOM_CONCURRENCY
      && resolveHeroRunpodConcurrency("runpod-custom", { HERO_RUNPOD_CONCURRENCY: "8" }) === MAX_HERO_RUNPOD_CUSTOM_CONCURRENCY
      && resolveHeroRunpodConcurrency("runpod-custom", { HERO_RUNPOD_CONCURRENCY: "1" }) === 1,
  );
  check(
    "2b. runpod-public defaults to 4, honors overrides (1..6), and caps at 6",
    resolveHeroRunpodConcurrency("runpod-public", {}) === DEFAULT_HERO_RUNPOD_PUBLIC_CONCURRENCY
      && resolveHeroRunpodConcurrency("runpod-public", { HERO_RUNPOD_PUBLIC_CONCURRENCY: "2" }) === 2
      && resolveHeroRunpodConcurrency("runpod-public", { HERO_RUNPOD_PUBLIC_CONCURRENCY: "6" }) === MAX_HERO_RUNPOD_PUBLIC_CONCURRENCY
      && resolveHeroRunpodConcurrency("runpod-public", { HERO_RUNPOD_PUBLIC_CONCURRENCY: "20" }) === MAX_HERO_RUNPOD_PUBLIC_CONCURRENCY,
  );
  check(
    "2c. unknown/null route falls back safely to custom cap (2)",
    resolveHeroRunpodConcurrency(null, {}) === 2 && resolveHeroRunpodConcurrency(undefined, {}) === 2,
  );
  {
    const fetchStockSrc = fs.readFileSync(
      path.join(process.cwd(), "src/app/api/videos/fetch-stock/route.ts"),
      "utf8",
    );
    check(
      "2d. fetch-stock wires resolveHeroRunpodConcurrency for both Hero-only and Auto Mix + emits concurrency telemetry",
      fetchStockSrc.includes("resolveHeroRunpodConcurrency(heroOffer.providerRoute)")
        && fetchStockSrc.includes("resolveHeroRunpodConcurrency(heroAutoMixTelemetry.heroAutoMixRoute)")
        && fetchStockSrc.includes("heroImageConcurrency: heroProviderConcurrency")
        && fetchStockSrc.includes("heroAutoMixTelemetry.heroAutoMixImageConcurrency = autoMixImageConcurrency"),
    );
  }

  // ── 3. Safe loanword seeds & cross-word false-merge safety ────────────────
  const seededWords = ["แทรมโพลีน", "เช็กเอาต์", "วิตามินบี", "วิตามินเค"] as const;
  for (const word of seededWords) {
    check(
      `3a. "${word}" is seeded in THAI_LOANWORDS`,
      THAI_LOANWORDS.includes(word),
    );
    const sampleText = `วันนี้ลองศึกษาเรื่อง${word}ให้เข้าใจก่อน`;
    const spans = loanwordSpans(sampleText);
    const toks = tokenizeWords(sampleText).map((t) => t.word);
    check(
      `3b. "${word}" stays intact in loanwordSpans and tokenizeWords`,
      spans.some((s) => sampleText.slice(s.start, s.end) === word) && toks.includes(word),
      toks.join("|"),
    );
  }
  {
    const candidates = extractSanitizedLoanwordCandidates([
      "กระโดดแทรมโพลีนและเช็กเอาต์ก่อนกินวิตามินบีกับวิตามินเค",
    ]);
    const badFrags = candidates.filter((c) =>
      ["โพลี", "โพลีน", "รมโพลี", "วิตา", "ตามิ", "ตามินบี", "มินบี", "มินเค", "เช็กเอา"].some(
        (frag) => c.candidate.includes(frag),
      ),
    );
    check(
      "3c. seeded loanwords eliminate ICU split fragments in extractSanitizedLoanwordCandidates",
      badFrags.length === 0,
      JSON.stringify(badFrags),
    );
  }
  {
    const unsafeSubstrings = ["ทีละคน", "ทีละนิด", "การเตรียม"];
    check(
      "3d. unsafe running-text substrings are NOT seeded in THAI_LOANWORDS or THAI_COMPOUNDS",
      unsafeSubstrings.every((w) => !THAI_LOANWORDS.includes(w) && !THAI_COMPOUNDS.includes(w)),
    );
    const t1 = tokenizeWords("เดินห้านาทีละคน").map((t) => t.word);
    const t2 = tokenizeWords("เราต้องการเตรียมพร้อม").map((t) => t.word);
    check(
      "3e. running-text words นาที and ต้องการ are not broken by unsafe merges",
      t1.includes("นาที") && t2.includes("ต้องการ"),
      `t1=${t1.join("|")} t2=${t2.join("|")}`,
    );
  }

  // ── 4. RENDER-only HeadlineHook observability + Zero-PII end-to-end ───────
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "hero207-audit-"));
  const dbPath = path.join(tmpDir, "audit.db");
  const nowMs = Date.now();
  const sensitiveHeadline = "SECRET_CUSTOMER_HEADLINE_HERO207_DO_NOT_LEAK";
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
      INSERT INTO NorthStarDailySnapshot VALUES ('2026-12-20', 13, 34, 14, 10, 4, 12, 2, 1);

      -- Clip A: RENDER-only preview with inputJson.headlineHook.enabled = true (shortConfig strips it to null)
      INSERT INTO VideoJob VALUES (
        'vj-a', 'cust-1', 'proj-a', 'create', 'done', NULL, NULL,
        '{"templateId":"comic-story","headlineHook":{"enabled":true,"headline":"${sensitiveHeadline}","topPercent":20}}',
        '{}', ${nowMs - 60000}, ${nowMs - 55000}, ${nowMs - 40000}
      );
      INSERT INTO RenderJob VALUES (
        'rj-a', 'cust-1', NULL, 'vj-a', 'RENDER', 'DONE',
        '{"fps":30,"durationInFrames":300,"resolvedShortConfig":{"bgVideos":[{"src":"https://cdn.example/a.mp4","start":0,"end":3.5,"relevanceScore":0.9}],"headlineHook":null,"bgmFile":null,"bgmVolume":0,"sfxMode":"subtle"}}',
        ${nowMs - 45000}
      );

      -- Clip B: RENDER-only preview with NO inputJson.headlineHook (must be omitted from denominator, not counted disabled)
      INSERT INTO VideoJob VALUES (
        'vj-b', 'cust-1', 'proj-b', 'create', 'done', NULL, NULL,
        '{"templateId":"news-fast"}',
        '{}', ${nowMs - 70000}, ${nowMs - 65000}, ${nowMs - 50000}
      );
      INSERT INTO RenderJob VALUES (
        'rj-b', 'cust-1', NULL, 'vj-b', 'RENDER', 'DONE',
        '{"fps":30,"durationInFrames":300,"resolvedShortConfig":{"bgVideos":[{"src":"https://cdn.example/b.mp4","start":0,"end":3.5,"relevanceScore":0.9}],"headlineHook":null,"bgmFile":null,"bgmVolume":0,"sfxMode":"none"}}',
        ${nowMs - 55000}
      );

      -- Clip C: Paired RENDER + BURN where BURN explicitly has headlineHook: null (authoritative disabled)
      INSERT INTO VideoJob VALUES (
        'vj-c-create', 'cust-1', 'proj-c', 'create', 'done', NULL, NULL,
        '{"templateId":"health-simple","headlineHook":{"enabled":true,"headline":"removed before burn","topPercent":20}}',
        '{}', ${nowMs - 120000}, ${nowMs - 115000}, ${nowMs - 100000}
      );
      INSERT INTO VideoJob VALUES (
        'vj-c-export', 'cust-1', 'proj-c', 'export', 'done', NULL, NULL,
        '{"sourceJobId":"vj-c-create"}',
        '{}', ${nowMs - 90000}, ${nowMs - 85000}, ${nowMs - 80000}
      );
      INSERT INTO RenderJob VALUES (
        'rj-c-render', 'cust-1', NULL, 'vj-c-create', 'RENDER', 'DONE',
        '{"fps":30,"durationInFrames":300,"resolvedShortConfig":{"bgVideos":[{"src":"https://cdn.example/c.mp4","start":0,"end":3.5,"relevanceScore":0.9}],"headlineHook":null,"bgmFile":null,"bgmVolume":0,"sfxMode":"none"}}',
        ${nowMs - 105000}
      );
      INSERT INTO RenderJob VALUES (
        'rj-c-burn', 'cust-1', NULL, 'vj-c-export', 'BURN', 'DONE',
        '{"fps":30,"durationInFrames":300,"resolvedSubtitleConfig":{"keywordPopups":[{"text":"ทดสอบ","start":0,"end":100}],"headlineHook":null,"subtitleHighlightKeywords":true,"subtitleStatCards":false}}',
        ${nowMs - 85000}
      );

      -- Clip D: RENDER-only preview with explicit inputJson.headlineHook.enabled = false (counted disabled)
      INSERT INTO VideoJob VALUES (
        'vj-d', 'cust-1', 'proj-d', 'create', 'done', NULL, NULL,
        '{"templateId":"comic-story","headlineHook":{"enabled":false}}',
        '{}', ${nowMs - 130000}, ${nowMs - 125000}, ${nowMs - 110000}
      );
      INSERT INTO RenderJob VALUES (
        'rj-d', 'cust-1', NULL, 'vj-d', 'RENDER', 'DONE',
        '{"fps":30,"durationInFrames":300,"resolvedShortConfig":{"bgVideos":[{"src":"https://cdn.example/d.mp4","start":0,"end":3.5,"relevanceScore":0.9}],"headlineHook":null,"bgmFile":null,"bgmVolume":0,"sfxMode":"subtle"}}',
        ${nowMs - 115000}
      );
    `;
    execFileSync("sqlite3", [dbPath], { input: schemaSql, encoding: "utf8" });

    const res = spawnSync(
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
    assert.equal(res.status, 0, `CLI exited with ${res.status}: ${res.stderr}`);
    const report = JSON.parse(res.stdout);
    const vp = report.layer1.viralPolish;
    check(
      "4a. RENDER-only inputJson.headlineHook restored; missing preview-only omitted; BURN stays authoritative (1/3 = 33.3%)",
      vp.sampledClips === 4
        && vp.evidenceSamples.headlineHook === 3
        && vp.headlineHookCount === 1
        && vp.headlineHookRatePct === 33.3,
      JSON.stringify(vp),
    );
    check(
      "4b. Zero-PII: raw inputJson headline text never leaks into audit JSON output",
      !res.stdout.includes(sensitiveHeadline),
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  console.log(`\nHERO-207 verify: ALL ${passed} CHECKS PASSED`);
}

main().catch((err) => {
  console.error("FAIL:", err);
  process.exit(1);
});
