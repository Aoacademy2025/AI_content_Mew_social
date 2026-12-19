/**
 * Verification harness for the "Style & Template" section of the daily clip quality audit.
 *
 * The section answers six questions about Style Community (`/styles`) and Style Pack templates:
 *  1. Catalog health   — invalid recipes, links to unpublished items, missing/broken previews
 *  2. Funnel           — applied → rendered → exported, team vs customer
 *  3. Recipe drift     — the create job differs from the recipe of the applied style
 *  4. Failures         — create-job outcome split by style / template / neither
 *  5. Linter defects   — deterministic clip lint split by style / template / neither
 *  6. MCP style tools  — calls and errors
 *
 * Tests:
 *  A. Pure aggregation (`buildStyleTemplateAudit`) on hand-built rows
 *  B. Markdown rendering is Zero-PII (no raw job id) and carries all six blocks
 *  C. SQL contract (no `json_each`, no PII column selected, `userId` only as a join key)
 *  D. End-to-end CLI against a throwaway SQLite DB — section present, existing scorecard intact
 */

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  buildStyleLintSamples,
  buildStyleTemplateAudit,
  buildStyleTemplateAuditSql,
  expectedStockSourceForStrategy,
  renderStyleTemplateMarkdown,
  type RawAppliedProjectRow,
  type RawStyleCatalogRow,
  type RawStyleJobRow,
  type RawStyleToolCallRow,
  type StyleLintSample,
} from "../src/lib/ops-style-template-audit";
import { parseCliArgs, runDailyClipQualityAudit } from "./ops-daily-clip-quality-audit";

let passed = 0;
function check(name: string, condition: unknown): void {
  assert.ok(condition, name);
  passed += 1;
  console.log(`  ✓ ${name}`);
}

function recipe(overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({
    kind: "clip_style",
    brollStrategy: "stock",
    stylePackId: "news-fast",
    pacing: "fast",
    sfxMode: "subtle",
    brollTransition: "cut",
    punchZoom: true,
    featuredMotionTemplateIds: [],
    ...overrides,
  });
}

function catalogRow(overrides: Partial<RawStyleCatalogRow> = {}): RawStyleCatalogRow {
  return {
    slug: "clip-a",
    kind: "clip_style",
    status: "published",
    recipeJson: recipe(),
    constituentSlugsJson: "[]",
    previewVideoUrl: "/style-previews/clip-a.mp4",
    previewPosterUrl: "/style-previews/clip-a.jpg",
    usageCount: 0,
    ...overrides,
  };
}

function jobRow(overrides: Partial<RawStyleJobRow> = {}): RawStyleJobRow {
  return {
    id: "cjob_raw_secret_1",
    status: "done",
    errorCode: null,
    isTeam: false,
    templateId: null,
    styleSlug: null,
    styleKind: null,
    styleAppliedBeforeJob: null,
    recipeJson: null,
    stockSource: null,
    sfxMode: null,
    brollTransition: null,
    punchZoom: null,
    motionThemeId: null,
    hasWindowOverrides: false,
    hasMotionCard: null,
    ...overrides,
  };
}

function section(input: {
  catalog?: RawStyleCatalogRow[];
  appliedProjects?: RawAppliedProjectRow[];
  jobs?: RawStyleJobRow[];
  toolCalls?: RawStyleToolCallRow[];
  lintSamples?: StyleLintSample[];
  previewChecks?: { slug: string; videoOk: boolean | null; posterOk: boolean | null }[] | null;
}) {
  return buildStyleTemplateAudit({
    catalog: input.catalog ?? [],
    appliedProjects: input.appliedProjects ?? [],
    jobs: input.jobs ?? [],
    toolCalls: input.toolCalls ?? [],
    lintSamples: input.lintSamples ?? [],
    previewChecks: input.previewChecks ?? null,
  });
}

// ── A1. Catalog health ───────────────────────────────────────────────────────
console.log("\n[A1] catalog health");
{
  const s = section({
    catalog: [
      catalogRow({ slug: "clip-a", constituentSlugsJson: JSON.stringify(["ins-live", "ins-archived", "ins-gone"]) }),
      catalogRow({
        slug: "clip-b",
        recipeJson: recipe({ stylePackId: undefined, featuredMotionTemplateIds: ["stat-counter"] }),
        constituentSlugsJson: JSON.stringify(["ins-archived"]),
      }),
      catalogRow({ slug: "clip-broken", recipeJson: "{not json" }),
      catalogRow({ slug: "clip-nopreview", previewVideoUrl: null }),
      catalogRow({ slug: "ins-live", kind: "motion_insert", recipeJson: JSON.stringify({ kind: "motion_insert", insertKind: "stat_card" }) }),
      catalogRow({ slug: "ins-archived", kind: "motion_insert", status: "archived" }),
      catalogRow({ slug: "clip-draft", status: "draft", recipeJson: "{also not json" }),
    ],
    previewChecks: [
      { slug: "clip-a", videoOk: true, posterOk: true },
      { slug: "clip-b", videoOk: false, posterOk: true },
    ],
  });
  check("counts published items by kind", s.catalog.published === 5 && s.catalog.publishedClipStyles === 4 && s.catalog.publishedMotionInserts === 1);
  check("counts archived and draft separately", s.catalog.archived === 1 && s.catalog.draft === 1);
  check("flags a published recipe that does not parse, ignores unpublished ones", s.catalog.invalidRecipeSlugs.join() === "clip-broken");
  check("counts every link from a published item to an unpublished or missing item", s.catalog.brokenConstituentRefs === 3);
  check("names the distinct broken link targets", s.catalog.brokenConstituentTargets.join() === "ins-archived,ins-gone");
  check("counts published items carrying a broken link", s.catalog.itemsWithBrokenRefs === 2);
  check("flags a published item with no preview URL", s.catalog.missingPreviewSlugs.join() === "clip-nopreview");
  check("reports a preview that failed the HTTP check", s.catalog.previewChecked === true && s.catalog.previewFailedSlugs.join() === "clip-b");
  check("counts clip styles without a Style Pack (pacing/stock mood have no reader)", s.catalog.clipStylesWithoutStylePack === 1);
  check("counts clip styles whose recipe lists featured motion cards", s.catalog.clipStylesPromisingMotionCards === 1);
  check("raises an alert for catalog problems", s.alerts.some((a) => a.includes("clip-broken")));

  const custom = buildStyleTemplateAudit({
    catalog: [catalogRow({ slug: "clip-a" })],
    appliedProjects: [],
    jobs: [],
    toolCalls: [],
    lintSamples: [],
    previewChecks: null,
    validateRecipe: () => false,
  });
  check("uses the injected recipe validator", custom.catalog.invalidRecipeSlugs.join() === "clip-a");
  check("previewChecked is false when no HTTP check ran", custom.catalog.previewChecked === false && custom.catalog.previewFailedSlugs.length === 0);
}

// ── A2. Funnel ───────────────────────────────────────────────────────────────
console.log("\n[A2] funnel");
{
  const s = section({
    appliedProjects: [
      { slug: "clip-a", appliedInWindow: true, isTeam: false, createDone: 1, exportDone: 1 },
      { slug: "clip-a", appliedInWindow: true, isTeam: false, createDone: 0, exportDone: 0 },
      { slug: "clip-b", appliedInWindow: true, isTeam: true, createDone: 2, exportDone: 0 },
      { slug: "clip-b", appliedInWindow: false, isTeam: false, createDone: 1, exportDone: 0 },
    ],
    jobs: [
      jobRow({ id: "j1", templateId: "news-fast" }),
      jobRow({ id: "j2", styleSlug: "clip-a", templateId: "news-fast" }),
      jobRow({ id: "j3" }),
      jobRow({ id: "j4" }),
    ],
  });
  check("window funnel counts applied / team / customer", s.funnel.window.applied === 3 && s.funnel.window.team === 1 && s.funnel.window.customer === 2);
  check("window funnel counts customer rendered and exported", s.funnel.window.customerRendered === 1 && s.funnel.window.customerExported === 1);
  check("window funnel counts rendered across everyone", s.funnel.window.rendered === 2 && s.funnel.window.exported === 1);
  check("all-time funnel includes projects applied before the window", s.funnel.allTime.applied === 4 && s.funnel.allTime.customer === 3 && s.funnel.allTime.customerRendered === 2);
  check("lists the most-applied slugs of the window", s.funnel.topSlugsInWindow[0].slug === "clip-a" && s.funnel.topSlugsInWindow[0].count === 2);
  check("splits create jobs into style / template / neither", s.funnel.createJobs.total === 4 && s.funnel.createJobs.withStyle === 1 && s.funnel.createJobs.withTemplateOnly === 1 && s.funnel.createJobs.neither === 2);
}

// ── A3. Recipe drift ─────────────────────────────────────────────────────────
console.log("\n[A3] recipe drift");
{
  check("maps recipe B-roll strategy to the job stock source", expectedStockSourceForStrategy("ai_image") === "kie-image" && expectedStockSourceForStrategy("auto_mix") === "auto-mix" && expectedStockSourceForStrategy("stock") === "stock" && expectedStockSourceForStrategy("cutaway") === "stock" && expectedStockSourceForStrategy("motion_heavy") === "none" && expectedStockSourceForStrategy("???") === null);

  const base = { styleSlug: "clip-a", styleKind: "clip_style", styleAppliedBeforeJob: true, recipeJson: recipe(), templateId: "news-fast", sfxMode: "subtle", brollTransition: "cut", punchZoom: true };
  const s = section({
    jobs: [
      jobRow({ id: "same", ...base, stockSource: "stock" }),
      jobRow({ id: "unknown-source", ...base, stockSource: null }),
      jobRow({ id: "source", ...base, stockSource: "kie-image" }),
      jobRow({ id: "many", ...base, isTeam: true, stockSource: "stock", templateId: "shop-review", sfxMode: "off", brollTransition: "dissolve", punchZoom: false }),
      jobRow({ id: "many-customer", ...base, stockSource: "stock", templateId: "shop-review", sfxMode: "off", brollTransition: "dissolve", punchZoom: false }),
      jobRow({ id: "motion", ...base, styleSlug: "clip-b", recipeJson: recipe({ featuredMotionTemplateIds: ["stat-counter"] }), hasMotionCard: false }),
      jobRow({ id: "motion-ok", ...base, styleSlug: "clip-b", recipeJson: recipe({ featuredMotionTemplateIds: ["stat-counter"] }), hasMotionCard: true }),
      jobRow({ id: "applied-after", ...base, styleAppliedBeforeJob: false, stockSource: "kie-image" }),
      jobRow({ id: "insert", ...base, styleKind: "motion_insert", stockSource: "kie-image" }),
      jobRow({ id: "bad-recipe", ...base, recipeJson: "{nope", stockSource: "kie-image" }),
      jobRow({ id: "no-style", templateId: "news-fast", stockSource: "kie-image" }),
    ],
  });
  check("compares only clip-style jobs whose style was applied before the job and whose recipe parses", s.drift.comparedJobs === 7 && s.drift.customerComparedJobs === 6);
  check("counts jobs with at least one drifted field", s.drift.driftedJobs === 4 && s.drift.customerDriftedJobs === 3);
  check("a missing stock source is unknown, never drift", s.drift.byField.source === 1);
  check("counts each drifted field of customer jobs only", s.drift.byField.templateId === 1 && s.drift.byField.sfxMode === 1 && s.drift.byField.brollTransition === 1 && s.drift.byField.punchZoom === 1);
  check("flags a rendered clip with no motion card when the recipe lists featured motion cards", s.drift.byField.motionCardsMissing === 1);
  const clipA = s.drift.bySlug.find((r) => r.slug === "clip-a");
  check("groups customer drift by style slug with the drifted fields (team test jobs left out)", clipA?.jobs === 4 && clipA.drifted === 2 && clipA.fields.includes("source") && clipA.fields.includes("punchZoom"));

  const teamOnly = section({
    jobs: [jobRow({ id: "team-only", ...base, styleSlug: "clip-team", isTeam: true, stockSource: "auto-mix" })],
  });
  check("a style tried only by the team never shows in the per-style or per-field tables", teamOnly.drift.driftedJobs === 1 && teamOnly.drift.customerDriftedJobs === 0 && teamOnly.drift.byField.source === 0 && teamOnly.drift.bySlug.length === 0);

  const absentPack = section({
    jobs: [jobRow({ ...base, recipeJson: recipe({ stylePackId: undefined }), templateId: null, stockSource: "stock" })],
  });
  check("a recipe without a Style Pack and a job without a template is not drift", absentPack.drift.driftedJobs === 0);
}

// ── A4. Failures by style / template ─────────────────────────────────────────
console.log("\n[A4] failures");
{
  const s = section({
    jobs: [
      jobRow({ id: "a", styleSlug: "clip-a", status: "done" }),
      jobRow({ id: "b", styleSlug: "clip-a", status: "failed", errorCode: "HERO_IMAGE_OUTPUT_FAILED" }),
      jobRow({ id: "c", styleSlug: "clip-a", status: "failed", errorCode: "missing_key" }),
      jobRow({ id: "d", styleSlug: "clip-a", status: "canceled", errorCode: "confirmation_required" }),
      jobRow({ id: "e", templateId: "news-fast", status: "failed", errorCode: "render_timeout" }),
      jobRow({ id: "f", templateId: "news-fast", status: "done" }),
      jobRow({ id: "g", status: "done" }),
      jobRow({ id: "h", status: "running" }),
    ],
  });
  const style = s.failures.classes.find((c) => c.group === "style");
  const template = s.failures.classes.find((c) => c.group === "template");
  const none = s.failures.classes.find((c) => c.group === "none");
  check("style class separates platform failures, user-config failures and cancels", style?.total === 4 && style.done === 1 && style.failedPlatform === 1 && style.failedUserConfig === 1 && style.canceled === 1);
  check("template class counts jobs with a templateId and no applied style", template?.total === 2 && template.failedPlatform === 1);
  check("neither class counts the rest, in-flight jobs are not failures", none?.total === 2 && none.done === 1 && none.failedPlatform === 0);
  check("platform fail rate ignores user-config failures and cancels", style?.platformFailRatePct === 50);
  const detail = s.failures.problemKeys.find((k) => k.key === "style:clip-a");
  check("lists the keys that had a failure or cancel, with error codes", detail?.failedPlatform === 1 && detail.topErrorCodes.some((e) => e.code === "HERO_IMAGE_OUTPUT_FAILED"));
  check("keys without failures are not listed", !s.failures.problemKeys.some((k) => k.key === "none"));
}
{
  // HERO-204: template:health-simple showed 75% platform fail rate from one customer's HeyGen refusals.
  const s = section({
    jobs: [
      jobRow({ id: "a", templateId: "health-simple", status: "done" }),
      jobRow({ id: "b", templateId: "health-simple", status: "failed", errorCode: "HEYGEN_GENERATION_FAILED", errorProvider: "heygen" }),
      jobRow({ id: "c", templateId: "health-simple", status: "failed", errorCode: "fatal", errorProvider: "heygen" }),
      jobRow({ id: "d", templateId: "health-simple", status: "failed", errorCode: "fatal" }),
    ],
  });
  const template = s.failures.classes.find((c) => c.group === "template");
  check("HERO-204: HeyGen (BYOK) refusals count as user config / BYOK, not platform", template?.failedUserConfig === 2 && template.failedPlatform === 1);
}

// ── A5. Linter defects by style / template ───────────────────────────────────
console.log("\n[A5] linter defects");
{
  const cleanConfig = { fps: 30, keywordPopups: [{ text: "สวัสดีครับ", start: 0, end: 60 }] };
  const dirtyConfig = {
    fps: 30,
    keywordPopups: [
      { text: "**สวัสดี**", start: 0, end: 4 },
      { text: "ครับ", start: 2, end: 400 },
    ],
  };
  const s = section({
    lintSamples: [
      { styleSlug: "clip-a", templateId: "news-fast", sample: { rawId: "cjob_raw_secret_1", renderConfig: dirtyConfig } },
      { styleSlug: null, templateId: "news-fast", sample: { rawId: "cjob_raw_secret_2", renderConfig: cleanConfig } },
      { styleSlug: null, templateId: null, sample: { rawId: "cjob_raw_secret_3", renderConfig: cleanConfig } },
    ],
  });
  const style = s.lint.classes.find((c) => c.group === "style");
  const template = s.lint.classes.find((c) => c.group === "template");
  check("a style-applied clip is grouped under style even when it also has a templateId", style?.clips === 1 && template?.clips === 1);
  check("counts defects per class", (style?.totalDefects ?? 0) > 0 && style?.clipsWithDefects === 1 && template?.totalDefects === 0);
  check("lists the top defect codes of a class", (style?.topDefects.length ?? 0) > 0);
  check("lists per-key rows for keys with defects", s.lint.problemKeys.some((k) => k.key === "style:clip-a"));
}

// ── A5b. Lint samples from finished renders ──────────────────────────────────
console.log("\n[A5b] lint samples from finished renders");
{
  const samples = buildStyleLintSamples([
    // Newest first: the BURN row holds the final cards, the RENDER row the B-roll.
    { id: "rj_burn", groupKey: "proj_1", styleSlug: "clip-a", templateId: "news-fast", fps: 30, durationInFrames: 330, positionY: 70, fontSizeOverride: 64, subtitleConfigJson: JSON.stringify({ tailHoldFrames: 30, keywordPopups: [{ text: "ใหม่", start: 0, end: 60 }] }), shortConfigJson: null },
    { id: "rj_render", groupKey: "proj_1", styleSlug: "clip-a", templateId: "news-fast", fps: 30, durationInFrames: 300, subtitleConfigJson: null, shortConfigJson: { bgVideos: [{ src: "a.mp4", start: 0, end: 3 }], bgmFile: "x.mp3" } },
    { id: "rj_old_burn", groupKey: "proj_1", styleSlug: "clip-a", templateId: "news-fast", fps: 30, durationInFrames: 900, subtitleConfigJson: JSON.stringify({ keywordPopups: [{ text: "เก่า", start: 0, end: 60 }] }), shortConfigJson: null },
    { id: "rj_solo", groupKey: "rj_solo", styleSlug: null, templateId: null, fps: 30, durationInFrames: 90, subtitleConfigJson: null, shortConfigJson: JSON.stringify({ bgVideos: [] }) },
    { id: "rj_empty", groupKey: "rj_empty", styleSlug: null, templateId: null, subtitleConfigJson: null, shortConfigJson: null },
    { id: "hero155-rj-1", groupKey: "proj_2", styleSlug: null, templateId: null, subtitleConfigJson: null, shortConfigJson: "{}" },
  ]);
  const proj = samples.find((x) => x.sample.rawId === "proj_1");
  const cards = (proj?.sample.renderConfig as { keywordPopups?: { text: string }[] } | undefined)?.keywordPopups;
  check("merges the renders of one project into one sample", samples.length === 2 && Boolean(proj));
  check("keeps the newest cards and joins them with the B-roll config", cards?.[0]?.text === "ใหม่" && Array.isArray((proj?.sample.renderConfig as { bgVideos?: unknown[] }).bgVideos));
  check("carries the style and template tags", proj?.styleSlug === "clip-a" && proj.templateId === "news-fast");
  check("speech length excludes the frozen tail", proj?.sample.audioDurationMs === 10_000);
  check("carries subtitle size and position", proj?.sample.subtitleSize === 64 && proj.sample.subtitleVerticalPos === 70);
  check("skips rows without any config and synthetic smoke-test rows", !samples.some((x) => x.sample.rawId === "rj_empty" || x.sample.rawId === "proj_2"));
}

// ── A6. MCP style tools ──────────────────────────────────────────────────────
console.log("\n[A6] MCP style tools");
{
  const s = section({
    toolCalls: [
      { toolName: "search_styles", status: "ok", errorCode: null, count: 4, withStyleSlug: 0, withInsertSlug: 0, withAutoMatch: 0, withTemplateId: 0 },
      { toolName: "search_styles", status: "error", errorCode: "internal_error", count: 1, withStyleSlug: 0, withInsertSlug: 0, withAutoMatch: 0, withTemplateId: 0 },
      { toolName: "apply_video_template", status: "denied", errorCode: "plan_required", count: 2, withStyleSlug: 0, withInsertSlug: 0, withAutoMatch: 0, withTemplateId: 2 },
      { toolName: "prepare_video_job", status: "ok", errorCode: null, count: 40, withStyleSlug: 3, withInsertSlug: 3, withAutoMatch: 1, withTemplateId: 0 },
      { toolName: "create_video_job", status: "error", errorCode: "invalid_input", count: 19, withStyleSlug: 0, withInsertSlug: 0, withAutoMatch: 0, withTemplateId: 8 },
    ],
  });
  const search = s.mcpTools.tools.find((t) => t.toolName === "search_styles");
  check("sums ok / denied / error per style tool", search?.ok === 4 && search.error === 1 && search.denied === 0);
  check("lists every style tool, including ones never called", s.mcpTools.tools.some((t) => t.toolName === "get_style_detail" && t.ok + t.denied + t.error === 0));
  check("video-job tools are not listed as style tools", !s.mcpTools.tools.some((t) => t.toolName === "create_video_job"));
  check("counts style-tool calls and errors", s.mcpTools.styleToolCalls === 7 && s.mcpTools.styleToolErrors === 3);
  check("counts video-job calls carrying a style / insert / auto-match / template argument", s.mcpTools.jobCallsWithStyleSlug === 3 && s.mcpTools.jobCallsWithInsertSlug === 3 && s.mcpTools.jobCallsWithAutoMatch === 1 && s.mcpTools.jobCallsWithTemplateId === 8);
  check("lists error codes of style tools", s.mcpTools.topErrorCodes.some((e) => e.code === "plan_required" && e.count === 2));
}

// ── B. Markdown ──────────────────────────────────────────────────────────────
console.log("\n[B] markdown");
{
  const s = section({
    catalog: [catalogRow({ slug: "clip-a" })],
    appliedProjects: [{ slug: "clip-a", appliedInWindow: true, isTeam: false, createDone: 1, exportDone: 0 }],
    jobs: [jobRow({ id: "cjob_raw_secret_1", styleSlug: "clip-a", styleKind: "clip_style", styleAppliedBeforeJob: true, recipeJson: recipe(), templateId: "news-fast", stockSource: "kie-image", status: "failed", errorCode: "HERO_IMAGE_OUTPUT_FAILED" })],
    toolCalls: [],
    lintSamples: [{ styleSlug: "clip-a", templateId: null, sample: { rawId: "cjob_raw_secret_1", renderConfig: { fps: 30, keywordPopups: [{ text: "**x**", start: 0, end: 3 }] } } }],
  });
  const md = renderStyleTemplateMarkdown(s);
  check("markdown has the section heading", md.includes("## 7. Style & Template"));
  for (const heading of ["7.1", "7.2", "7.3", "7.4", "7.5", "7.6"]) {
    check(`markdown has block ${heading}`, md.includes(`### ${heading}`));
  }
  check("markdown never prints a raw job id", !md.includes("cjob_raw_secret"));
  check("markdown names the drifted style slug", md.includes("clip-a"));
  const empty = renderStyleTemplateMarkdown(section({}));
  check("markdown renders with no data at all", empty.includes("## 7. Style & Template") && !empty.includes("NaN") && !empty.includes("undefined"));
}

// ── C. SQL contract ──────────────────────────────────────────────────────────
console.log("\n[C] SQL contract");
{
  const sqlSet = buildStyleTemplateAuditSql(Date.now() - 86_400_000, 60);
  const allSql = Object.values(sqlSet).join("\n");
  check("every query is a single SELECT statement", Object.values(sqlSet).every((q) => /^\s*SELECT\b/i.test(q) && q.trim().split(";").filter((part) => part.trim()).length === 1));
  check("never uses json_each (blocked on heroai-audit-ro sql-ro)", !/\bjson_each\b/i.test(allSql));
  check("never reads email, password, keys, ticket messages or scripts", !/\b(email|password|openaiKey|geminiKey|imageBase64|message|script|title|ipAddress|userAgent)\b/i.test(allSql));
  check(
    "userId appears only as a join key, never as a selected value",
    (allSql.match(/userId/gi) ?? []).length === (allSql.match(/ON u\.id = [pj]\.userId/g) ?? []).length,
  );
  check("never writes", !/\b(INSERT\s+INTO|UPDATE\s+\w+\s+SET|DELETE\s+FROM|DROP\s+TABLE|ALTER\s+TABLE|CREATE\s+TABLE|PRAGMA)\b/i.test(allSql));
  check("excludes synthetic smoke-test job ids", sqlSet.jobs.includes("NOT LIKE 'hero%-%'") && sqlSet.lintSamples.includes("NOT LIKE 'hero%-%'"));
  check("lint samples come from finished renders only", sqlSet.lintSamples.includes("FROM RenderJob") && sqlSet.lintSamples.includes("r.status = 'DONE'"));
}

// ── D. End-to-end against a throwaway SQLite DB ──────────────────────────────
async function endToEnd(): Promise<void> {
  console.log("\n[D] end-to-end (--source=sqlite)");
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "style-template-audit-"));
  try {
    const dbPath = path.join(tmpDir, "audit.db");
    const now = Date.now();
    const hourAgo = now - 3_600_000;
    const previewConfig = JSON.stringify({
      fps: 30,
      keywordPopups: [{ text: "สวัสดีครับ", start: 0, end: 60 }],
      bgVideos: [{ src: "a.mp4", startFrame: 0, durationInFrames: 90 }],
    }).replace(/'/g, "''");
    const snapshot = JSON.stringify({ schemaVersion: 1, itemSlug: "clip-a", itemKind: "clip_style", recipe: JSON.parse(recipe()) }).replace(/'/g, "''");
    const sql = `
CREATE TABLE User (id TEXT PRIMARY KEY, email TEXT, role TEXT);
CREATE TABLE StyleCommunityItem (id TEXT PRIMARY KEY, slug TEXT, kind TEXT, status TEXT, recipeJson TEXT, constituentSlugsJson TEXT, previewVideoUrl TEXT, previewPosterUrl TEXT, usageCount INTEGER);
CREATE TABLE EditorProject (id TEXT PRIMARY KEY, userId TEXT, title TEXT, appliedStyleSlug TEXT, appliedStyleSnapshotJson TEXT, appliedStyleAt INTEGER, createdAt INTEGER);
CREATE TABLE VideoJob (id TEXT PRIMARY KEY, userId TEXT, projectId TEXT, type TEXT, status TEXT, errorCode TEXT, inputJson TEXT, outputJson TEXT, createdAt INTEGER, startedAt INTEGER, finishedAt INTEGER);
CREATE TABLE RenderJob (id TEXT PRIMARY KEY, userId TEXT, videoId TEXT, parentJobId TEXT, type TEXT, status TEXT, payload TEXT, createdAt INTEGER);
CREATE TABLE ToolCallAudit (id TEXT PRIMARY KEY, userId TEXT, toolName TEXT, status TEXT, requestJson TEXT, responseJson TEXT, createdAt INTEGER);
INSERT INTO User VALUES ('user_secret_customer', 'alice@secret.co.th', 'USER'), ('user_secret_team', 'team@secret.co.th', 'ADMIN');
INSERT INTO StyleCommunityItem VALUES
  ('i1', 'clip-a', 'clip_style', 'published', '${recipe().replace(/'/g, "''")}', '["ins-archived"]', '/style-previews/clip-a.mp4', '/style-previews/clip-a.jpg', 1),
  ('i2', 'ins-archived', 'motion_insert', 'archived', '{}', '[]', NULL, NULL, 0);
INSERT INTO EditorProject VALUES
  ('p1', 'user_secret_customer', 'Secret customer title', 'clip-a', '${snapshot}', ${hourAgo - 1000}, ${hourAgo - 2000}),
  ('p2', 'user_secret_team', 'Team title', 'clip-a', '${snapshot}', ${hourAgo - 1000}, ${hourAgo - 2000});
INSERT INTO VideoJob VALUES
  ('cjob_secret_done', 'user_secret_customer', 'p1', 'create', 'done', NULL, '{"templateId":"news-fast","stockSource":"kie-image","sfxMode":"subtle","brollTransition":"cut","punchZoom":true,"script":"SECRET SCRIPT TEXT"}', '{"preview":{"config":${previewConfig},"audioDurationMs":3000}}', ${hourAgo}, ${hourAgo}, ${hourAgo + 60000}),
  ('cjob_secret_export', 'user_secret_customer', 'p1', 'export', 'done', NULL, '{}', '{}', ${hourAgo + 70000}, ${hourAgo + 70000}, ${hourAgo + 90000}),
  ('cjob_secret_failed', 'user_secret_team', 'p2', 'create', 'failed', 'HERO_IMAGE_OUTPUT_FAILED', '{"stockSource":"stock","templateId":"news-fast","sfxMode":"subtle","brollTransition":"cut","punchZoom":true}', NULL, ${hourAgo}, ${hourAgo}, ${hourAgo + 60000}),
  ('cjob_secret_plain', 'user_secret_customer', NULL, 'create', 'done', NULL, '{"templateId":"shop-review"}', '{"preview":{"config":${previewConfig}}}', ${hourAgo}, ${hourAgo}, ${hourAgo + 60000}),
  ('hero155-ctc-job', 'user_secret_team', 'p2', 'create', 'failed', 'synthetic', '{}', NULL, ${hourAgo}, ${hourAgo}, ${hourAgo + 1});
INSERT INTO RenderJob VALUES
  ('rj_secret_render', 'user_secret_customer', NULL, 'cjob_secret_done', 'RENDER', 'DONE', '{"fps":30,"durationInFrames":90,"resolvedShortConfig":${previewConfig}}', ${hourAgo + 30000}),
  ('rj_secret_burn', 'user_secret_customer', NULL, 'cjob_secret_export', 'BURN', 'DONE', '{"fps":30,"durationInFrames":90,"resolvedSubtitleConfig":{"keywordPopups":[{"text":"**SECRET CARD**","start":0,"end":3}]}}', ${hourAgo + 80000}),
  ('rj_secret_plain', 'user_secret_customer', NULL, 'cjob_secret_plain', 'RENDER', 'DONE', '{"fps":30,"durationInFrames":90,"resolvedShortConfig":${previewConfig}}', ${hourAgo + 30000}),
  ('rj_secret_failed', 'user_secret_customer', NULL, 'cjob_secret_plain', 'RENDER', 'FAILED', '{"resolvedShortConfig":${previewConfig}}', ${hourAgo + 30000});
INSERT INTO ToolCallAudit VALUES
  ('t1', 'user_secret_customer', 'search_styles', 'ok', '{"query":"SECRET QUERY"}', '{}', ${hourAgo}),
  ('t2', 'user_secret_customer', 'prepare_video_job', 'ok', '{"arguments":{"styleSlug":"clip-a","script":"SECRET SCRIPT TEXT"}}', '{}', ${hourAgo}),
  ('t3', 'user_secret_customer', 'get_style_detail', 'error', '{}', '{"code":"not_found"}', ${hourAgo});
`;
    execFileSync("sqlite3", [dbPath], { input: sql + "\nALTER TABLE VideoJob ADD COLUMN errorProvider TEXT;" });

    const options = parseCliArgs([
      "--source=sqlite",
      `--db=${dbPath}`,
      "--no-trend-write",
      `--trend-file=${path.join(tmpDir, "trend.jsonl")}`,
    ]);
    const report = await runDailyClipQualityAudit(options);
    const st = report.styleTemplate;
    check("report carries the styleTemplate section", Boolean(st));
    if (!st) return;
    check(
      "the style-only fixture keeps the scorecard but cannot certify quality without support and telemetry tables",
      report.schemaVersion === "hero-151-v1" &&
        report.scorecard.scoreVersion === "evidence-v2" &&
        report.scorecard.overallScore === null &&
        report.scorecard.grade === "unknown" &&
        report.scorecard.pillars.speedReliability === null,
    );
    check("catalog: 1 published, 1 broken link", st.catalog.published === 1 && st.catalog.brokenConstituentRefs === 1);
    check("preview HTTP check is skipped for a local SQLite source", st.catalog.previewChecked === false);
    check("funnel: 2 applied, 1 customer rendered + exported", st.funnel.window.applied === 2 && st.funnel.window.customer === 1 && st.funnel.window.customerRendered === 1 && st.funnel.window.customerExported === 1);
    check("synthetic job ids are excluded", st.funnel.createJobs.total === 3);
    check("drift: the customer job rendered with a different source than the recipe", st.drift.comparedJobs === 2 && st.drift.byField.source === 1 && st.drift.customerDriftedJobs === 1);
    check("failures: the team style job is a platform failure", st.failures.classes.find((c) => c.group === "style")?.failedPlatform === 1);
    const styleLint = st.lint.classes.find((c) => c.group === "style");
    check("lint: the render and burn of the styled project become one clip", styleLint?.clips === 1 && st.lint.classes.find((c) => c.group === "template")?.clips === 1);
    check("lint: the final burned cards are linted", styleLint?.topDefects.some((d) => d.code === "markdown_leakage") === true);
    check("MCP: style tool calls, errors and style-carrying job calls", st.mcpTools.styleToolCalls === 2 && st.mcpTools.styleToolErrors === 1 && st.mcpTools.jobCallsWithStyleSlug === 1);

    const cliPath = path.resolve(__dirname, "ops-daily-clip-quality-audit.ts");
    const tsxBin = process.env.TSX_BIN ?? path.resolve(process.cwd(), "node_modules/.bin/tsx");
    for (const format of ["markdown", "json"] as const) {
      const stdout = execFileSync(
        tsxBin,
        [cliPath, "--source=sqlite", `--db=${dbPath}`, "--no-trend-write", `--trend-file=${path.join(tmpDir, "trend.jsonl")}`, `--format=${format}`],
        { encoding: "utf8", env: process.env },
      );
      check(`CLI ${format} output carries the section`, format === "markdown" ? stdout.includes("## 7. Style & Template") : stdout.includes('"styleTemplate"'));
      check(`CLI ${format} output keeps the existing report`, format === "markdown" ? stdout.includes("## 6. Top 3 Prioritized Optimizations") : stdout.includes('"scorecard"'));
      check(
        `CLI ${format} output is Zero-PII (no email, user id, raw job id, script or title)`,
        !/secret/i.test(stdout),
      );
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

endToEnd()
  .then(() => {
    console.log(`\nAll ${passed} style & template audit checks passed.`);
  })
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
