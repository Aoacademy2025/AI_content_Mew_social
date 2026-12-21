/**
 * Verification harness for Section 8 ("AI Templates") of the daily clip quality audit.
 *
 * Tests:
 *  A. Pure aggregation (`buildAiTemplateAudit`) — catalog & release health, customer funnel,
 *     unlocks & credits, unlock/download errors, admin audit actions, and alerts
 *  B. Markdown rendering — all subsections, empty state (no NaN/undefined)
 *  C. SQL contract — single SELECT statements, zero `json_each`, zero PII selected, read-only
 *  D. End-to-end CLI against a throwaway SQLite DB — section present, Zero-PII, and safe skip
 *     when AiTemplate tables are absent
 */

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  buildAiTemplateAudit,
  buildAiTemplateAuditSql,
  renderAiTemplateMarkdown,
  type AiTemplatePreviewCheck,
  type RawAiTemplateAuditActionRow,
  type RawAiTemplateCatalogRow,
  type RawAiTemplateFunnelDetailRow,
  type RawAiTemplateFunnelRow,
  type RawAiTemplateUnlockRow,
} from "../src/lib/ops-ai-template-audit";
import { parseCliArgs, runDailyClipQualityAudit } from "./ops-daily-clip-quality-audit";

let passed = 0;
function check(name: string, condition: unknown): void {
  assert.ok(condition, name);
  passed += 1;
  console.log(`  ✓ ${name}`);
}

function catalogRow(overrides: Partial<RawAiTemplateCatalogRow> = {}): RawAiTemplateCatalogRow {
  return {
    slug: "camera-words",
    category: "talking-head",
    price: 0,
    launchNumber: 1,
    isPublished: true,
    hasCurrentVersion: true,
    currentVersion: "1.0.0",
    currentPublished: true,
    currentWithdrawn: false,
    reviewApproved: true,
    qaPassedCombos: 4,
    withdrawnVersions: 0,
    withdrawnInWindow: 0,
    hasLaunchItem: true,
    ...overrides,
  };
}

function section(input: {
  catalog?: RawAiTemplateCatalogRow[];
  unlocks?: RawAiTemplateUnlockRow[];
  funnelWindow?: RawAiTemplateFunnelRow[];
  funnel14d?: RawAiTemplateFunnelRow[];
  funnelDetail?: RawAiTemplateFunnelDetailRow[];
  auditActions?: RawAiTemplateAuditActionRow[];
  previewChecks?: AiTemplatePreviewCheck[] | null;
}) {
  return buildAiTemplateAudit({
    catalog: input.catalog ?? [],
    unlocks: input.unlocks ?? [],
    funnelWindow: input.funnelWindow ?? [],
    funnel14d: input.funnel14d ?? [],
    funnelDetail: input.funnelDetail ?? [],
    auditActions: input.auditActions ?? [],
    previewChecks: input.previewChecks ?? null,
  });
}

// ── A1. Catalog & release health ─────────────────────────────────────────────
console.log("\n[A1] catalog & release health");
{
  const s = section({
    catalog: [
      catalogRow({ slug: "camera-words", price: 0, launchNumber: 1 }),
      catalogRow({ slug: "product-review", price: 20, launchNumber: 3, currentWithdrawn: true, withdrawnVersions: 1, withdrawnInWindow: 1 }),
      catalogRow({ slug: "news-graph", price: 30, launchNumber: 6, qaPassedCombos: 3 }),
      catalogRow({ slug: "broken-draft", price: 50, launchNumber: null, hasLaunchItem: false, hasCurrentVersion: false, currentPublished: false, reviewApproved: false, qaPassedCombos: 0 }),
      catalogRow({ slug: "unpublished-wip", price: 100, launchNumber: null, hasLaunchItem: false, isPublished: false, reviewApproved: false, qaPassedCombos: 0 }),
    ],
    previewChecks: [
      { slug: "camera-words", previewOk: true },
      { slug: "news-graph", previewOk: false },
    ],
  });

  check("counts published/unpublished and free/paid", s.catalog.published === 4 && s.catalog.unpublished === 1 && s.catalog.publishedFree === 1 && s.catalog.publishedPaid === 3);
  check("counts filled launch slots", s.catalog.launchSlotsFilled === 3 && s.catalog.launchSlotsTotal === 10);
  check("flags published missing active version", s.catalog.missingOrUnpublishedVersionSlugs.join(",") === "broken-draft");
  check("flags published pointing to withdrawn version", s.catalog.withdrawnCurrentSlugs.join(",") === "product-review");
  check("flags published missing review or 4/4 QA hash match", s.catalog.unverifiedReleaseSlugs.join(",") === "broken-draft,news-graph");
  check("tracks withdrawn versions total & window", s.catalog.withdrawnVersionsTotal === 1 && s.catalog.withdrawnVersionsInWindow === 1);
  check("flags unreachable preview MP4s", s.catalog.previewChecked === true && s.catalog.previewFailedSlugs.join(",") === "news-graph");
  check("emits 4 catalog alerts", s.alerts.length === 4);
}

// ── A2. Customer funnel & starter card ───────────────────────────────────────
console.log("\n[A2] customer funnel & starter card");
{
  const s = section({
    funnelWindow: [
      { name: "template_list_view", bucketStatus: "any", isTeam: false, events: 8, actors: 5, signedIn: 4 },
      { name: "template_list_view", bucketStatus: "any", isTeam: true, events: 3, actors: 1, signedIn: 1 },
      { name: "template_detail_view", bucketStatus: "any", isTeam: false, events: 4, actors: 3, signedIn: 2 },
      { name: "template_unlock_click", bucketStatus: "any", isTeam: false, events: 2, actors: 2, signedIn: 2 },
      { name: "template_unlock", bucketStatus: "ok", isTeam: false, events: 1, actors: 1, signedIn: 1 },
      { name: "template_unlock", bucketStatus: "error", isTeam: false, events: 1, actors: 1, signedIn: 1 },
      { name: "template_download", bucketStatus: "ok", isTeam: false, events: 1, actors: 1, signedIn: 1 },
      { name: "template_starter_card", bucketStatus: "shown", isTeam: false, events: 10, actors: 4, signedIn: 4 },
      { name: "template_starter_card", bucketStatus: "claimed", isTeam: false, events: 1, actors: 1, signedIn: 1 },
      { name: "template_starter_card", bucketStatus: "dismissed", isTeam: false, events: 1, actors: 1, signedIn: 1 },
    ],
    funnel14d: [
      { name: "template_list_view", bucketStatus: "any", isTeam: false, events: 20, actors: 12, signedIn: 9 },
      { name: "template_starter_card", bucketStatus: "shown", isTeam: false, events: 30, actors: 11, signedIn: 11 },
    ],
    funnelDetail: [
      { inWindow: true, name: "template_detail_view", status: null, slug: "camera-words", isTeam: false, events: 3 },
      { inWindow: true, name: "template_detail_view", status: null, slug: "photo-story", isTeam: true, events: 5 },
      { inWindow: false, name: "template_detail_view", status: null, slug: "app-focus", isTeam: false, events: 2 },
      { inWindow: true, name: "template_unlock", status: "insufficient", slug: "product-review", isTeam: false, events: 1 },
      { inWindow: true, name: "template_unlock", status: "unavailable", slug: "product-review", isTeam: false, events: 2 },
      { inWindow: true, name: "template_download", status: "http_503", slug: "camera-words", isTeam: false, events: 1 },
    ],
  });

  const winSteps = Object.fromEntries(s.funnel.window.steps.map((st) => [st.key, st]));
  check("excludes team events from customer funnel", winSteps.list.actors === 5 && s.funnel.window.teamEvents === 3);
  check("unlock step counts only status=ok", winSteps.unlock.actors === 1 && winSteps.download.actors === 1);
  check("starter card tracks shown/claimed/dismissed", s.funnel.window.starterCard.shown === 4 && s.funnel.window.starterCard.claimed === 1 && s.funnel.window.starterCard.dismissed === 1);
  check("top viewed slugs exclude team and separate window vs 14d", s.funnel.topViewedSlugsWindow.length === 1 && s.funnel.topViewedSlugsWindow[0].slug === "camera-words" && s.funnel.topViewedSlugs14d.length === 2);
  check("unlock errors track all codes and alert only severe errors", s.errors.unlockErrorsWindow.length === 2 && s.alerts.some((a) => a.includes("unavailable×2")) && !s.alerts.some((a) => a.includes("insufficient")));
  check("download errors emit alert", s.errors.downloadErrorsWindow[0]?.code === "http_503" && s.alerts.some((a) => a.includes("http_503×1")));
}

// ── A3. Unlocks & credits + Admin audit ──────────────────────────────────────
console.log("\n[A3] unlocks, credits & admin audit");
{
  const s = section({
    unlocks: [
      { slug: "camera-words", inWindow: true, isTeam: false, freeCount: 2, paidCount: 0, credits: 0, fromPurchased: 0, fromGranted: 0, fromPromotional: 0 },
      { slug: "product-review", inWindow: true, isTeam: false, freeCount: 0, paidCount: 1, credits: 20, fromPurchased: 15, fromGranted: 5, fromPromotional: 0 },
      { slug: "product-review", inWindow: false, isTeam: false, freeCount: 0, paidCount: 2, credits: 40, fromPurchased: 20, fromGranted: 10, fromPromotional: 10 },
      { slug: "photo-story", inWindow: true, isTeam: true, freeCount: 1, paidCount: 0, credits: 0, fromPurchased: 0, fromGranted: 0, fromPromotional: 0 },
    ],
    auditActions: [
      { action: "publish", slug: "camera-words", count: 1 },
      { action: "qa", slug: "camera-words", count: 2 },
      { action: "qa", slug: "photo-story", count: 2 },
    ],
  });

  check("window unlocks split customer vs team", s.unlocks.window.customerTotal === 3 && s.unlocks.window.customerFree === 2 && s.unlocks.window.customerPaid === 1 && s.unlocks.window.teamTotal === 1);
  check("all-time credits sum funding breakdown", s.unlocks.allTime.customerCredits === 60 && s.unlocks.allTime.customerFromPurchased === 35 && s.unlocks.allTime.customerFromGranted === 15 && s.unlocks.allTime.customerFromPromotional === 10);
  check("all-time unlocks by slug exclude team", s.unlocks.bySlugCustomerAllTime.length === 2 && s.unlocks.bySlugCustomerAllTime[0].slug === "product-review" && s.unlocks.bySlugCustomerAllTime[0].count === 3);
  check("admin audit actions group slugs per action", s.adminAuditWindow[0]?.action === "qa" && s.adminAuditWindow[0]?.count === 4 && s.adminAuditWindow[0]?.slugs.join(",") === "camera-words,photo-story");
}

// ── B. Markdown rendering ────────────────────────────────────────────────────
console.log("\n[B] markdown rendering");
{
  const md = renderAiTemplateMarkdown(section({ catalog: [catalogRow()] }));
  for (const heading of [
    "## 8. AI Templates",
    "### 8.1 Catalog & release health",
    "### 8.2 Customer funnel",
    "### 8.3 Unlocks & credits",
    "### 8.4 Errors & admin audit activity",
  ]) {
    check(`markdown includes ${heading}`, md.includes(heading));
  }
  const empty = renderAiTemplateMarkdown(section({}));
  check("markdown renders cleanly when empty", empty.includes("## 8. AI Templates") && !empty.includes("NaN") && !empty.includes("undefined"));
}

// ── C. SQL contract ──────────────────────────────────────────────────────────
console.log("\n[C] SQL contract");
{
  const sqlSet = buildAiTemplateAuditSql(Date.now() - 86_400_000, Date.now());
  const allSql = Object.values(sqlSet).join("\n");
  check(
    "every query is a single SELECT statement",
    Object.values(sqlSet).every(
      (q) => /^\s*SELECT\b/i.test(q) && q.trim().split(";").filter((part) => part.trim()).length === 1,
    ),
  );
  check("never uses json_each (blocked on heroai-audit-ro sql-ro)", !/\bjson_each\b/i.test(allSql));
  check(
    "never selects PII or raw details/observations/funding columns",
    !/\b(email|password|openaiKey|geminiKey|actorUserId|reviewerId|creditFundingJson|detailsJson|observationsJson|ipAddress|userAgent)\b/i.test(
      allSql,
    ),
  );
  check(
    "never emits userId or sessionId as json_object keys",
    !/'(userId|sessionId)'/i.test(allSql),
  );
  check(
    "never writes",
    !/\b(INSERT\s+INTO|UPDATE\s+\w+\s+SET|DELETE\s+FROM|DROP\s+TABLE|ALTER\s+TABLE|CREATE\s+TABLE|PRAGMA)\b/i.test(
      allSql,
    ),
  );
}

// ── D. End-to-end against a throwaway SQLite DB ──────────────────────────────
async function endToEnd(): Promise<void> {
  console.log("\n[D] end-to-end (--source=sqlite)");
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ai-template-audit-"));
  try {
    const dbPath = path.join(tmpDir, "audit.db");
    const now = Date.now();
    const hourAgo = now - 3_600_000;
    const fiveDaysAgo = now - 5 * 86_400_000;
    const shaA = "a".repeat(63) + "1";
    const shaB = "b".repeat(63) + "2";

    const sql = `
CREATE TABLE User (id TEXT PRIMARY KEY, email TEXT, role TEXT);
CREATE TABLE AiTemplate (
  id TEXT PRIMARY KEY, slug TEXT UNIQUE, title TEXT, category TEXT, description TEXT,
  requirements TEXT, tools TEXT, externalCosts TEXT, price INTEGER, launchNumber INTEGER,
  isPublished INTEGER, firstPublishedAt INTEGER, currentVersionId TEXT, createdAt INTEGER, updatedAt INTEGER
);
CREATE TABLE AiTemplateVersion (
  id TEXT PRIMARY KEY, templateId TEXT, version TEXT, releaseNotes TEXT, zipKey TEXT, zipBytes INTEGER,
  zipSha256 TEXT, previewKey TEXT, previewBytes INTEGER, previewSha256 TEXT,
  createdAt INTEGER, publishedAt INTEGER, withdrawnAt INTEGER
);
CREATE TABLE AiTemplateReview (
  versionId TEXT PRIMARY KEY, zipSha256 TEXT, previewSha256 TEXT, reviewerId TEXT, reviewedAt INTEGER,
  decision TEXT, codeReview TEXT, skillReview TEXT, rightsReview TEXT, previewReview TEXT, evidenceId TEXT
);
CREATE TABLE AiTemplateQaResult (
  id TEXT PRIMARY KEY, versionId TEXT, zipSha256 TEXT, previewSha256 TEXT, platform TEXT,
  platformVersion TEXT, agent TEXT, agentVersion TEXT, evidenceId TEXT, evidenceSha256 TEXT,
  observationsJson TEXT, reviewerId TEXT, reviewedAt INTEGER
);
CREATE TABLE AiTemplateLaunchItem (
  launchNumber INTEGER PRIMARY KEY, versionId TEXT, zipSha256 TEXT, previewSha256 TEXT,
  actorUserId TEXT, createdAt INTEGER
);
CREATE TABLE AiTemplateAudit (
  id TEXT PRIMARY KEY, actorUserId TEXT, action TEXT, templateId TEXT, versionId TEXT,
  detailsJson TEXT, createdAt INTEGER
);
CREATE TABLE AiTemplateUnlock (
  id TEXT PRIMARY KEY, userId TEXT, templateId TEXT, versionId TEXT, price INTEGER,
  fromGranted INTEGER, fromPromotional INTEGER, fromPurchased INTEGER,
  creditFundingJson TEXT, ledgerId TEXT, createdAt INTEGER
);
CREATE TABLE TelemetryEvent (
  id TEXT PRIMARY KEY, dedupeKey TEXT, userId TEXT, sessionId TEXT, name TEXT, category TEXT,
  source TEXT, path TEXT, step TEXT, status TEXT, durationMs INTEGER, value REAL,
  properties TEXT, createdAt INTEGER
);

INSERT INTO User VALUES
  ('user_secret_cust1', 'alice@secret.co.th', 'USER'),
  ('user_secret_cust2', 'bob@secret.co.th', 'USER'),
  ('user_secret_team', 'team@secret.co.th', 'ADMIN');

INSERT INTO AiTemplate VALUES
  ('t1', 'camera-words', 'Camera Words', 'talking-head', 'desc', 'req', 'tools', 'ext', 0, 1, 1, ${fiveDaysAgo}, 'v1', ${fiveDaysAgo}, ${fiveDaysAgo}),
  ('t2', 'product-review', 'Product Review', 'commerce', 'desc', 'req', 'tools', 'ext', 20, 3, 1, ${fiveDaysAgo}, 'v2', ${fiveDaysAgo}, ${fiveDaysAgo});

INSERT INTO AiTemplateVersion VALUES
  ('v1', 't1', '1.0.0', '', 'z1', 100, '${shaA}', 'p1', 100, '${shaB}', ${fiveDaysAgo}, ${fiveDaysAgo}, NULL),
  ('v2', 't2', '1.0.0', '', 'z2', 100, '${shaA}', 'p2', 100, '${shaB}', ${fiveDaysAgo}, ${fiveDaysAgo}, NULL);

INSERT INTO AiTemplateReview VALUES
  ('v1', '${shaA}', '${shaB}', 'user_secret_team', ${fiveDaysAgo}, 'approved', 'SECRET_NOTE', 'SECRET_NOTE', 'SECRET_NOTE', 'SECRET_NOTE', 'ev-rev-1'),
  ('v2', '${shaA}', '${shaB}', 'user_secret_team', ${fiveDaysAgo}, 'approved', 'SECRET_NOTE', 'SECRET_NOTE', 'SECRET_NOTE', 'SECRET_NOTE', 'ev-rev-2');

INSERT INTO AiTemplateQaResult VALUES
  ('q1', 'v1', '${shaA}', '${shaB}', 'macOS', '15', 'Claude Code', '1', 'e1', 's1', '{"note":"SECRET_OBS"}', 'user_secret_team', ${fiveDaysAgo}),
  ('q2', 'v1', '${shaA}', '${shaB}', 'macOS', '15', 'Codex', '1', 'e2', 's2', '{"note":"SECRET_OBS"}', 'user_secret_team', ${fiveDaysAgo}),
  ('q3', 'v1', '${shaA}', '${shaB}', 'Windows', '11', 'Claude Code', '1', 'e3', 's3', '{"note":"SECRET_OBS"}', 'user_secret_team', ${fiveDaysAgo}),
  ('q4', 'v1', '${shaA}', '${shaB}', 'Windows', '11', 'Codex', '1', 'e4', 's4', '{"note":"SECRET_OBS"}', 'user_secret_team', ${fiveDaysAgo}),
  ('q5', 'v2', '${shaA}', '${shaB}', 'macOS', '15', 'Claude Code', '1', 'e5', 's5', '{"note":"SECRET_OBS"}', 'user_secret_team', ${fiveDaysAgo});

INSERT INTO AiTemplateLaunchItem VALUES
  (1, 'v1', '${shaA}', '${shaB}', 'user_secret_team', ${fiveDaysAgo}),
  (3, 'v2', '${shaA}', '${shaB}', 'user_secret_team', ${fiveDaysAgo});

INSERT INTO AiTemplateUnlock VALUES
  ('u1', 'user_secret_cust1', 't1', 'v1', 0, 0, 0, 0, '{"secret":"SECRET_FUND"}', NULL, ${hourAgo}),
  ('u2', 'user_secret_cust2', 't2', 'v2', 20, 5, 0, 15, '{"secret":"SECRET_FUND"}', NULL, ${fiveDaysAgo}),
  ('u3', 'user_secret_team', 't1', 'v1', 0, 0, 0, 0, '{"secret":"SECRET_FUND"}', NULL, ${hourAgo});

INSERT INTO AiTemplateAudit VALUES
  ('a1', 'user_secret_team', 'edit', 't2', NULL, '{"secret":"SECRET_AUDIT"}', ${hourAgo});

INSERT INTO TelemetryEvent VALUES
  ('e1', NULL, 'user_secret_cust1', 'sess_secret_1', 'template_list_view', 'product', 'client', '/templates', NULL, NULL, NULL, NULL, '{}', ${hourAgo}),
  ('e2', NULL, NULL, 'sess_secret_anon', 'template_list_view', 'product', 'client', '/templates', NULL, NULL, NULL, NULL, '{}', ${hourAgo}),
  ('e3', NULL, 'user_secret_team', 'sess_secret_team', 'template_list_view', 'product', 'client', '/templates', NULL, NULL, NULL, NULL, '{}', ${hourAgo}),
  ('e4', NULL, 'user_secret_cust1', 'sess_secret_1', 'template_detail_view', 'product', 'client', '/templates/camera-words', NULL, NULL, NULL, NULL, '{"slug":"camera-words"}', ${hourAgo}),
  ('e5', NULL, 'user_secret_cust1', 'sess_secret_1', 'template_unlock', 'product', 'server', NULL, NULL, 'ok', NULL, NULL, '{"slug":"camera-words","price":0}', ${hourAgo}),
  ('e6', NULL, 'user_secret_cust1', 'sess_secret_1', 'template_download', 'product', 'server', NULL, NULL, 'ok', NULL, NULL, '{"slug":"camera-words"}', ${hourAgo}),
  ('e7', NULL, 'user_secret_cust2', 'sess_secret_2', 'template_starter_card', 'product', 'client', '/dashboard', NULL, 'shown', NULL, NULL, '{}', ${fiveDaysAgo}),
  ('e8', NULL, 'user_secret_cust2', 'sess_secret_2', 'template_unlock', 'product', 'server', NULL, NULL, 'insufficient', NULL, NULL, '{"slug":"product-review","price":20}', ${hourAgo});
`;
    execFileSync("sqlite3", [dbPath], { input: sql });

    const options = parseCliArgs([
      "--source=sqlite",
      `--db=${dbPath}`,
      "--no-trend-write",
      `--trend-file=${path.join(tmpDir, "trend.jsonl")}`,
    ]);
    const report = await runDailyClipQualityAudit(options);
    const at = report.aiTemplates;
    check("report carries aiTemplates section", Boolean(at));
    if (!at) return;

    check("catalog: 2 published (1 free, 1 paid), 1 unverified release (product-review)", at.catalog.published === 2 && at.catalog.publishedFree === 1 && at.catalog.publishedPaid === 1 && at.catalog.unverifiedReleaseSlugs.join(",") === "product-review");
    check("funnel window: 2 distinct customer list actors (1 signed-in, 1 anon), team excluded", at.funnel.window.steps[0].actors === 2 && at.funnel.window.steps[0].signedIn === 1 && at.funnel.window.teamEvents === 1);
    check("funnel 14d: starter card shown=1 from 5d ago", at.funnel.last14d.starterCard.shown === 1 && at.funnel.window.starterCard.shown === 0);
    check("unlocks: 1 customer free in window, 2 customer all-time (20cr), 1 team", at.unlocks.window.customerFree === 1 && at.unlocks.window.teamTotal === 1 && at.unlocks.allTime.customerTotal === 2 && at.unlocks.allTime.customerCredits === 20);
    check("errors: captures insufficient unlock error in window", at.errors.unlockErrorsWindow[0]?.code === "insufficient");
    check("admin audit: captures edit on product-review in window", at.adminAuditWindow[0]?.action === "edit" && at.adminAuditWindow[0]?.slugs[0] === "product-review");

    const cliPath = path.resolve(__dirname, "ops-daily-clip-quality-audit.ts");
    const tsxBin = process.env.TSX_BIN ?? path.resolve(process.cwd(), "node_modules/.bin/tsx");
    for (const format of ["markdown", "json"] as const) {
      const stdout = execFileSync(
        tsxBin,
        [cliPath, "--source=sqlite", `--db=${dbPath}`, "--no-trend-write", `--trend-file=${path.join(tmpDir, "trend.jsonl")}`, `--format=${format}`],
        { encoding: "utf8", env: process.env },
      );
      check(`CLI ${format} output carries AI Templates section`, format === "markdown" ? stdout.includes("## 8. AI Templates") : stdout.includes('"aiTemplates"'));
      check(`CLI ${format} output is Zero-PII`, !/secret/i.test(stdout));
    }

    // Also verify graceful skip on a DB without AiTemplate tables
    const emptyDb = path.join(tmpDir, "empty.db");
    execFileSync("sqlite3", [emptyDb], { input: "CREATE TABLE User (id TEXT PRIMARY KEY, role TEXT);" });
    const emptyReport = await runDailyClipQualityAudit(
      parseCliArgs(["--source=sqlite", `--db=${emptyDb}`, "--no-trend-write", `--trend-file=${path.join(tmpDir, "trend.jsonl")}`]),
    );
    check("skips aiTemplates cleanly when AiTemplate table does not exist", emptyReport.aiTemplates === null);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

endToEnd()
  .then(() => {
    console.log(`\nAll ${passed} AI template audit checks passed.`);
  })
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
