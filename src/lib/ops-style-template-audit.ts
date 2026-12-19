/**
 * "Style & Template" section of the daily clip quality audit (read-only, Zero-PII).
 *
 * Style Community (`/styles`) lets a creator start a clip from a published style. The card
 * shows a preview; what the creator gets is whatever the recipe fields that actually reach
 * the renderer produce. This section watches the gap, plus the health of the catalog itself:
 *
 *  1. Catalog health  — recipes that no longer parse, links to unpublished items, previews
 *  2. Funnel          — applied → rendered → exported, team vs customer
 *  3. Recipe drift    — the create job differs from the recipe of the applied style
 *  4. Failures        — create-job outcome split by style / template / neither
 *  5. Linter defects  — deterministic clip lint split the same way
 *  6. MCP style tools — calls and errors
 *
 * It deliberately does NOT feed the 0–100 scorecard, so day-over-day scores stay comparable.
 *
 * Zero-PII: style slugs and Style Pack ids are catalog identifiers and are printed; job ids,
 * user ids, scripts and titles are never selected or printed. Team vs customer is split on
 * `User.role = 'ADMIN'` only — the read-only channel blocks `User.email` on purpose.
 */

import {
  isSyntheticAuditJobId,
  isUserConfigFailureErrorCode,
  isByokProviderFailure,
  lintClipSample,
  type ClipAuditSample,
} from "./ops-clip-quality-audit";

// ── Raw rows (as returned by the read-only SQL below) ────────────────────────

export interface RawStyleCatalogRow {
  slug: string;
  kind: string;
  status: string;
  recipeJson: string | null;
  constituentSlugsJson: string | null;
  previewVideoUrl: string | null;
  previewPosterUrl: string | null;
  usageCount: number;
}

export interface RawAppliedProjectRow {
  slug: string;
  appliedInWindow: boolean;
  isTeam: boolean;
  /** Number of finished create jobs on the project. */
  createDone: number;
  /** Number of finished export jobs on the project. */
  exportDone: number;
}

export interface RawStyleJobRow {
  /** Raw job id — used only to drop synthetic smoke-test rows; never emitted. */
  id: string;
  status: string;
  errorCode: string | null;
  errorProvider?: string | null;
  isTeam: boolean;
  templateId: string | null;
  styleSlug: string | null;
  styleKind: string | null;
  /** False when the style was applied after this job started (so the job cannot reflect it). */
  styleAppliedBeforeJob: boolean | null;
  /** Recipe from the snapshot pinned on the project when the style was applied. */
  recipeJson: string | null;
  stockSource: string | null;
  sfxMode: string | null;
  brollTransition: string | null;
  punchZoom: boolean | null;
  motionThemeId: string | null;
  hasWindowOverrides: boolean;
  /** Whether the rendered preview config holds a motion card; null when not rendered. */
  hasMotionCard: boolean | null;
}

export interface RawStyleToolCallRow {
  toolName: string;
  status: string;
  errorCode: string | null;
  count: number;
  withStyleSlug: number;
  withInsertSlug: number;
  withAutoMatch: number;
  withTemplateId: number;
}

export interface StylePreviewCheck {
  slug: string;
  videoOk: boolean | null;
  posterOk: boolean | null;
}

export interface StyleLintSample {
  styleSlug: string | null;
  templateId: string | null;
  sample: ClipAuditSample;
}

export interface StyleTemplateAuditInput {
  catalog: RawStyleCatalogRow[];
  appliedProjects: RawAppliedProjectRow[];
  jobs: RawStyleJobRow[];
  toolCalls: RawStyleToolCallRow[];
  lintSamples: StyleLintSample[];
  /** null = the HTTP check did not run (local sources, or `--no-style-preview-check`). */
  previewChecks: StylePreviewCheck[] | null;
  /** Full contract validation, injected by the CLI. Default: parses and has a known `kind`. */
  validateRecipe?: (recipe: unknown) => boolean;
}

// ── Section shape ────────────────────────────────────────────────────────────

export type StyleDriftField =
  | "source"
  | "templateId"
  | "sfxMode"
  | "brollTransition"
  | "punchZoom"
  | "motionCardsMissing";

export const STYLE_DRIFT_FIELDS: readonly StyleDriftField[] = [
  "source",
  "templateId",
  "sfxMode",
  "brollTransition",
  "punchZoom",
  "motionCardsMissing",
] as const;

export type StyleGroup = "style" | "template" | "none";
const STYLE_GROUPS: readonly StyleGroup[] = ["style", "template", "none"] as const;

export interface StyleFunnelCounts {
  applied: number;
  team: number;
  customer: number;
  rendered: number;
  exported: number;
  customerRendered: number;
  customerExported: number;
}

export interface StyleFailureRow {
  total: number;
  done: number;
  failedPlatform: number;
  failedUserConfig: number;
  canceled: number;
  /** Platform failures over finished (done + failed platform) jobs; null when none finished. */
  platformFailRatePct: number | null;
  topErrorCodes: { code: string; count: number }[];
}

export interface StyleLintRow {
  clips: number;
  clipsWithDefects: number;
  totalDefects: number;
  avgBrollShotSec: number | null;
  topDefects: { code: string; count: number }[];
}

export interface StyleTemplateAuditSection {
  catalog: {
    published: number;
    publishedClipStyles: number;
    publishedMotionInserts: number;
    archived: number;
    draft: number;
    invalidRecipeSlugs: string[];
    brokenConstituentRefs: number;
    brokenConstituentTargets: string[];
    itemsWithBrokenRefs: number;
    missingPreviewSlugs: string[];
    previewChecked: boolean;
    previewFailedSlugs: string[];
    clipStylesWithoutStylePack: number;
    clipStylesPromisingMotionCards: number;
    customerRenderUsageTotal: number;
  };
  funnel: {
    window: StyleFunnelCounts;
    allTime: StyleFunnelCounts;
    topSlugsInWindow: { slug: string; count: number }[];
    createJobs: { total: number; withStyle: number; withTemplateOnly: number; neither: number };
  };
  drift: {
    comparedJobs: number;
    driftedJobs: number;
    customerComparedJobs: number;
    customerDriftedJobs: number;
    byField: Record<StyleDriftField, number>;
    bySlug: { slug: string; jobs: number; drifted: number; fields: StyleDriftField[] }[];
  };
  failures: {
    classes: (StyleFailureRow & { group: StyleGroup })[];
    problemKeys: (StyleFailureRow & { key: string })[];
  };
  lint: {
    classes: (StyleLintRow & { group: StyleGroup })[];
    problemKeys: (StyleLintRow & { key: string })[];
  };
  mcpTools: {
    tools: { toolName: string; ok: number; denied: number; error: number }[];
    styleToolCalls: number;
    styleToolErrors: number;
    jobCallsWithStyleSlug: number;
    jobCallsWithInsertSlug: number;
    jobCallsWithAutoMatch: number;
    jobCallsWithTemplateId: number;
    topErrorCodes: { code: string; count: number }[];
  };
  alerts: string[];
}

// ── Read-only SQL (single statements, no `json_each`, no PII columns) ────────

/** MCP tools that read or apply a style / template. */
export const STYLE_TOOL_NAMES: readonly string[] = [
  "search_styles",
  "get_style_detail",
  "apply_style_community_item",
  "apply_video_template",
  "list_style_drafts",
  "upsert_style_draft",
] as const;

/** MCP tools that can carry a style / template argument when creating a clip. */
export const STYLE_JOB_TOOL_NAMES: readonly string[] = ["prepare_video_job", "create_video_job"] as const;

function msExpr(col: string): string {
  return `(CASE WHEN typeof(${col})='integer' THEN ${col} ELSE CAST(strftime('%s', ${col}) AS INTEGER) * 1000 END)`;
}

function sqlList(values: readonly string[]): string {
  return values.map((v) => `'${v.replace(/'/g, "''")}'`).join(", ");
}

export function buildStyleTemplateAuditSql(sinceMs: number, lintSampleLimit: number): {
  catalog: string;
  appliedProjects: string;
  jobs: string;
  lintSamples: string;
  toolCalls: string;
} {
  const since = Math.max(0, Math.floor(sinceMs));
  const limit = Math.max(1, Math.min(100, Math.floor(lintSampleLimit)));
  const previewConfig = `COALESCE(json_extract(j.outputJson, '$.preview.config'), json_extract(j.outputJson, '$.editSnapshot.preview.config'))`;
  const toolErrorCode = `(CASE WHEN status <> 'ok' AND json_valid(responseJson) THEN json_extract(responseJson, '$.code') ELSE NULL END)`;

  return {
    catalog: `SELECT json_object(
      'slug', slug,
      'kind', kind,
      'status', status,
      'recipeJson', recipeJson,
      'constituentSlugsJson', constituentSlugsJson,
      'previewVideoUrl', previewVideoUrl,
      'previewPosterUrl', previewPosterUrl,
      'usageCount', usageCount
    ) AS row_json
    FROM StyleCommunityItem
    LIMIT 1000;`,

    appliedProjects: `SELECT json_object(
      'slug', p.appliedStyleSlug,
      'appliedInWindow', (${msExpr("p.appliedStyleAt")} >= ${since}),
      'isTeam', (u.role = 'ADMIN'),
      'createDone', (SELECT COUNT(*) FROM VideoJob j WHERE j.projectId = p.id AND j.type = 'create' AND j.status = 'done'),
      'exportDone', (SELECT COUNT(*) FROM VideoJob j WHERE j.projectId = p.id AND j.type = 'export' AND j.status = 'done')
    ) AS row_json
    FROM EditorProject p
    LEFT JOIN User u ON u.id = p.userId
    WHERE p.appliedStyleSlug IS NOT NULL
    ORDER BY p.appliedStyleAt DESC
    LIMIT 5000;`,

    jobs: `SELECT json_object(
      'id', j.id,
      'status', j.status,
      'errorCode', j.errorCode,
      'errorProvider', j.errorProvider,
      'isTeam', (u.role = 'ADMIN'),
      'templateId', json_extract(j.inputJson, '$.templateId'),
      'styleSlug', p.appliedStyleSlug,
      'styleKind', json_extract(p.appliedStyleSnapshotJson, '$.itemKind'),
      'styleAppliedBeforeJob', (${msExpr("p.appliedStyleAt")} <= ${msExpr("j.createdAt")}),
      'recipeJson', json_extract(p.appliedStyleSnapshotJson, '$.recipe'),
      'stockSource', json_extract(j.inputJson, '$.stockSource'),
      'sfxMode', json_extract(j.inputJson, '$.sfxMode'),
      'brollTransition', json_extract(j.inputJson, '$.brollTransition'),
      'punchZoom', json_extract(j.inputJson, '$.punchZoom'),
      'motionThemeId', json_extract(j.inputJson, '$.motionThemeId'),
      'hasWindowOverrides', (json_type(j.inputJson, '$.styleCommunityWindowOverrides') = 'object'),
      'hasMotionCard', CASE
        WHEN j.status = 'done' AND ${previewConfig} IS NOT NULL
        THEN (instr(${previewConfig}, '"motionTemplate"') > 0)
        ELSE NULL END
    ) AS row_json
    FROM VideoJob j
    LEFT JOIN EditorProject p ON p.id = j.projectId
    LEFT JOIN User u ON u.id = j.userId
    WHERE j.type = 'create'
      AND ${msExpr("j.createdAt")} >= ${since}
      AND j.id NOT LIKE 'hero%-%'
    ORDER BY j.createdAt DESC
    LIMIT 2000;`,

    // Finished renders carry the final subtitle cards and B-roll; the create job's preview
    // config does not hold the cards. RENDER hangs off the create job and BURN off the export
    // job, so both are tied back to the project through parentJobId.
    lintSamples: `SELECT json_object(
      'id', r.id,
      'groupKey', COALESCE(j.projectId, r.id),
      'styleSlug', p.appliedStyleSlug,
      'templateId', COALESCE(
        json_extract(j.inputJson, '$.templateId'),
        (SELECT json_extract(c.inputJson, '$.templateId') FROM VideoJob c
          WHERE c.projectId = j.projectId AND c.type = 'create' ORDER BY c.createdAt DESC LIMIT 1)
      ),
      'fps', json_extract(r.payload, '$.fps'),
      'durationInFrames', json_extract(r.payload, '$.durationInFrames'),
      'positionY', json_extract(r.payload, '$.positionY'),
      'fontSizeOverride', json_extract(r.payload, '$.fontSizeOverride'),
      'subtitleConfigJson', json_extract(r.payload, '$.resolvedSubtitleConfig'),
      'shortConfigJson', json_extract(r.payload, '$.resolvedShortConfig')
    ) AS row_json
    FROM RenderJob r
    LEFT JOIN VideoJob j ON j.id = r.parentJobId
    LEFT JOIN EditorProject p ON p.id = j.projectId
    WHERE r.status = 'DONE'
      AND r.type IN ('BURN', 'RENDER')
      AND ${msExpr("r.createdAt")} >= ${since}
      AND r.id NOT LIKE 'hero%-%'
      AND r.payload IS NOT NULL
    ORDER BY (p.appliedStyleSlug IS NULL), r.createdAt DESC
    LIMIT ${limit};`,

    toolCalls: `SELECT json_object(
      'toolName', toolName,
      'status', status,
      'errorCode', ${toolErrorCode},
      'count', COUNT(*),
      'withStyleSlug', SUM(instr(COALESCE(requestJson, ''), '"styleSlug"') > 0),
      'withInsertSlug', SUM(instr(COALESCE(requestJson, ''), '"insertSlug"') > 0),
      'withAutoMatch', SUM(instr(COALESCE(requestJson, ''), '"autoMatchStyle":true') > 0),
      'withTemplateId', SUM(instr(COALESCE(requestJson, ''), '"templateId"') > 0)
    ) AS row_json
    FROM ToolCallAudit
    WHERE ${msExpr("createdAt")} >= ${since}
      AND toolName IN (${sqlList([...STYLE_TOOL_NAMES, ...STYLE_JOB_TOOL_NAMES])})
    GROUP BY toolName, status, ${toolErrorCode};`,
  };
}

// ── Row normalizers (SQLite returns booleans as 0/1 and nested JSON as text) ──

function str(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  const s = String(value).trim();
  return s ? s : null;
}

function bool(value: unknown): boolean | null {
  if (value === null || value === undefined) return null;
  if (typeof value === "boolean") return value;
  if (typeof value === "number") return value !== 0;
  if (value === "true" || value === "1") return true;
  if (value === "false" || value === "0") return false;
  return null;
}

function num(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

function jsonText(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  return typeof value === "string" ? value : JSON.stringify(value);
}

export function normalizeCatalogRow(r: Record<string, unknown>): RawStyleCatalogRow {
  return {
    slug: str(r.slug) ?? "",
    kind: str(r.kind) ?? "",
    status: str(r.status) ?? "",
    recipeJson: jsonText(r.recipeJson),
    constituentSlugsJson: jsonText(r.constituentSlugsJson),
    previewVideoUrl: str(r.previewVideoUrl),
    previewPosterUrl: str(r.previewPosterUrl),
    usageCount: num(r.usageCount),
  };
}

export function normalizeAppliedProjectRow(r: Record<string, unknown>): RawAppliedProjectRow {
  return {
    slug: str(r.slug) ?? "",
    appliedInWindow: bool(r.appliedInWindow) === true,
    isTeam: bool(r.isTeam) === true,
    createDone: num(r.createDone),
    exportDone: num(r.exportDone),
  };
}

export function normalizeStyleJobRow(r: Record<string, unknown>): RawStyleJobRow {
  return {
    id: str(r.id) ?? "",
    status: str(r.status) ?? "",
    errorCode: str(r.errorCode),
    errorProvider: str(r.errorProvider),
    isTeam: bool(r.isTeam) === true,
    templateId: str(r.templateId),
    styleSlug: str(r.styleSlug),
    styleKind: str(r.styleKind),
    styleAppliedBeforeJob: bool(r.styleAppliedBeforeJob),
    recipeJson: jsonText(r.recipeJson),
    stockSource: str(r.stockSource),
    sfxMode: str(r.sfxMode),
    brollTransition: str(r.brollTransition),
    punchZoom: bool(r.punchZoom),
    motionThemeId: str(r.motionThemeId),
    hasWindowOverrides: bool(r.hasWindowOverrides) === true,
    hasMotionCard: bool(r.hasMotionCard),
  };
}

function objectOf(value: unknown): Record<string, unknown> | null {
  if (value && typeof value === "object" && !Array.isArray(value)) return value as Record<string, unknown>;
  return typeof value === "string" ? parseObject(value) : null;
}

/**
 * Turns finished-render rows into lint samples, one per project: the RENDER row holds the
 * B-roll (`resolvedShortConfig`), the BURN row the final cards (`resolvedSubtitleConfig`).
 * Rows are expected newest first, so the latest render of a project wins.
 */
export function buildStyleLintSamples(rows: Record<string, unknown>[]): StyleLintSample[] {
  interface Merged {
    styleSlug: string | null;
    templateId: string | null;
    shortConfig: Record<string, unknown> | null;
    subtitleConfig: Record<string, unknown> | null;
    audioDurationMs: number | null;
    subtitleSize: number | null;
    subtitleVerticalPos: number | null;
  }
  const merged = new Map<string, Merged>();

  for (const r of rows) {
    const id = str(r.id) ?? "";
    const key = str(r.groupKey) ?? id;
    if (!key || isSyntheticAuditJobId(id)) continue;
    const subtitleConfig = objectOf(r.subtitleConfigJson);
    const shortConfig = objectOf(r.shortConfigJson);
    if (!subtitleConfig && !shortConfig) continue;

    const entry = merged.get(key) ?? {
      styleSlug: null,
      templateId: null,
      shortConfig: null,
      subtitleConfig: null,
      audioDurationMs: null,
      subtitleSize: null,
      subtitleVerticalPos: null,
    };
    merged.set(key, entry);
    entry.styleSlug ??= str(r.styleSlug);
    entry.templateId ??= str(r.templateId);
    entry.shortConfig ??= shortConfig;
    entry.subtitleConfig ??= subtitleConfig;

    // Speech length = composition length minus the frozen tail, as in the main audit sample.
    const fps = Number(r.fps);
    const frames = Number(r.durationInFrames);
    const tailHold = Math.max(0, Math.round(Number(subtitleConfig?.tailHoldFrames ?? 0)) || 0);
    if (entry.audioDurationMs === null && fps > 0 && frames > 0) {
      entry.audioDurationMs = Math.round((Math.max(1, frames - tailHold) / fps) * 1000);
    }
    const size = Number(r.fontSizeOverride);
    if (entry.subtitleSize === null && r.fontSizeOverride != null && size > 0) entry.subtitleSize = size;
    const posY = Number(r.positionY);
    if (entry.subtitleVerticalPos === null && r.positionY != null && posY >= 0 && posY <= 100) {
      entry.subtitleVerticalPos = posY;
    }
  }

  return [...merged.entries()].map(([key, m]) => ({
    styleSlug: m.styleSlug,
    templateId: m.templateId,
    sample: {
      rawId: key,
      subtitleSize: m.subtitleSize,
      subtitleVerticalPos: m.subtitleVerticalPos,
      audioDurationMs: m.audioDurationMs,
      templateId: m.templateId,
      // B-roll / music config underneath the final burned cards and headline.
      renderConfig: { ...(m.shortConfig ?? {}), ...(m.subtitleConfig ?? {}) },
    },
  }));
}

export function normalizeToolCallRow(r: Record<string, unknown>): RawStyleToolCallRow {
  return {
    toolName: str(r.toolName) ?? "",
    status: str(r.status) ?? "",
    errorCode: str(r.errorCode),
    count: num(r.count),
    withStyleSlug: num(r.withStyleSlug),
    withInsertSlug: num(r.withInsertSlug),
    withAutoMatch: num(r.withAutoMatch),
    withTemplateId: num(r.withTemplateId),
  };
}

// ── Aggregation ──────────────────────────────────────────────────────────────

function parseObject(json: string | null): Record<string, unknown> | null {
  if (!json) return null;
  try {
    const parsed = JSON.parse(json);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function parseStringArray(json: string | null): string[] {
  if (!json) return [];
  try {
    const parsed = JSON.parse(json);
    return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === "string") : [];
  } catch {
    return [];
  }
}

function defaultValidateRecipe(recipe: unknown): boolean {
  const kind = (recipe as { kind?: unknown } | null)?.kind;
  return kind === "clip_style" || kind === "motion_insert";
}

/** Stock source a create job is expected to carry for a recipe's B-roll strategy. */
export function expectedStockSourceForStrategy(strategy: unknown): string | null {
  switch (strategy) {
    case "ai_image":
      return "kie-image";
    case "auto_mix":
      return "auto-mix";
    case "stock":
    case "cutaway":
      return "stock";
    case "motion_heavy":
      return "none";
    default:
      return null;
  }
}

function topCounts(counts: Map<string, number>, limit: number): { code: string; count: number }[] {
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, limit)
    .map(([code, count]) => ({ code, count }));
}

function pct(part: number, whole: number): number | null {
  return whole > 0 ? Math.round((part / whole) * 1000) / 10 : null;
}

function groupOf(styleSlug: string | null, templateId: string | null): { group: StyleGroup; key: string } {
  if (styleSlug) return { group: "style", key: `style:${styleSlug}` };
  if (templateId) return { group: "template", key: `template:${templateId}` };
  return { group: "none", key: "none" };
}

function emptyFunnel(): StyleFunnelCounts {
  return { applied: 0, team: 0, customer: 0, rendered: 0, exported: 0, customerRendered: 0, customerExported: 0 };
}

function addToFunnel(f: StyleFunnelCounts, p: RawAppliedProjectRow): void {
  const rendered = p.createDone > 0;
  const exported = p.exportDone > 0;
  f.applied += 1;
  if (p.isTeam) f.team += 1;
  else f.customer += 1;
  if (rendered) f.rendered += 1;
  if (exported) f.exported += 1;
  if (!p.isTeam && rendered) f.customerRendered += 1;
  if (!p.isTeam && exported) f.customerExported += 1;
}

interface FailureAccumulator {
  total: number;
  done: number;
  failedPlatform: number;
  failedUserConfig: number;
  canceled: number;
  errorCodes: Map<string, number>;
}

function emptyFailure(): FailureAccumulator {
  return { total: 0, done: 0, failedPlatform: 0, failedUserConfig: 0, canceled: 0, errorCodes: new Map() };
}

function finishFailure(a: FailureAccumulator): StyleFailureRow {
  return {
    total: a.total,
    done: a.done,
    failedPlatform: a.failedPlatform,
    failedUserConfig: a.failedUserConfig,
    canceled: a.canceled,
    platformFailRatePct: pct(a.failedPlatform, a.done + a.failedPlatform),
    topErrorCodes: topCounts(a.errorCodes, 3),
  };
}

interface LintAccumulator {
  clips: number;
  clipsWithDefects: number;
  totalDefects: number;
  shotSecSum: number;
  shotSecCount: number;
  defects: Map<string, number>;
}

function emptyLint(): LintAccumulator {
  return { clips: 0, clipsWithDefects: 0, totalDefects: 0, shotSecSum: 0, shotSecCount: 0, defects: new Map() };
}

function finishLint(a: LintAccumulator): StyleLintRow {
  return {
    clips: a.clips,
    clipsWithDefects: a.clipsWithDefects,
    totalDefects: a.totalDefects,
    avgBrollShotSec: a.shotSecCount > 0 ? Math.round((a.shotSecSum / a.shotSecCount) * 10) / 10 : null,
    topDefects: topCounts(a.defects, 3),
  };
}

export function buildStyleTemplateAudit(input: StyleTemplateAuditInput): StyleTemplateAuditSection {
  const validateRecipe = input.validateRecipe ?? defaultValidateRecipe;
  const alerts: string[] = [];

  // 1. Catalog health
  const published = input.catalog.filter((c) => c.status === "published");
  const publishedSlugs = new Set(published.map((c) => c.slug));
  const invalidRecipeSlugs: string[] = [];
  const missingPreviewSlugs: string[] = [];
  const brokenTargets = new Set<string>();
  let brokenConstituentRefs = 0;
  let itemsWithBrokenRefs = 0;
  let clipStylesWithoutStylePack = 0;
  let clipStylesPromisingMotionCards = 0;

  for (const item of published) {
    const recipe = parseObject(item.recipeJson);
    if (!recipe || !validateRecipe(recipe)) invalidRecipeSlugs.push(item.slug);
    if (!item.previewVideoUrl || !item.previewPosterUrl) missingPreviewSlugs.push(item.slug);

    const broken = parseStringArray(item.constituentSlugsJson).filter((slug) => !publishedSlugs.has(slug));
    if (broken.length > 0) {
      itemsWithBrokenRefs += 1;
      brokenConstituentRefs += broken.length;
      for (const slug of broken) brokenTargets.add(slug);
    }

    if (item.kind === "clip_style" && recipe) {
      if (!recipe.stylePackId) clipStylesWithoutStylePack += 1;
      if (Array.isArray(recipe.featuredMotionTemplateIds) && recipe.featuredMotionTemplateIds.length > 0) {
        clipStylesPromisingMotionCards += 1;
      }
    }
  }

  const previewFailedSlugs = (input.previewChecks ?? [])
    .filter((c) => c.videoOk === false || c.posterOk === false)
    .map((c) => c.slug)
    .sort();

  if (invalidRecipeSlugs.length > 0) {
    alerts.push(`Published recipe no longer parses: ${invalidRecipeSlugs.join(", ")}`);
  }
  if (previewFailedSlugs.length > 0) {
    alerts.push(`Preview video or poster is not reachable: ${previewFailedSlugs.join(", ")}`);
  }
  if (missingPreviewSlugs.length > 0) {
    alerts.push(`Published item has no preview URL: ${missingPreviewSlugs.join(", ")}`);
  }
  if (brokenConstituentRefs > 0) {
    alerts.push(
      `${brokenConstituentRefs} "made of" link(s) on ${itemsWithBrokenRefs} published item(s) point at unpublished items`,
    );
  }

  // 2. Funnel
  const windowFunnel = emptyFunnel();
  const allTimeFunnel = emptyFunnel();
  const slugCounts = new Map<string, number>();
  for (const p of input.appliedProjects) {
    addToFunnel(allTimeFunnel, p);
    if (p.appliedInWindow) {
      addToFunnel(windowFunnel, p);
      slugCounts.set(p.slug, (slugCounts.get(p.slug) ?? 0) + 1);
    }
  }

  const jobs = input.jobs.filter((j) => !isSyntheticAuditJobId(j.id));
  const createJobs = { total: jobs.length, withStyle: 0, withTemplateOnly: 0, neither: 0 };

  // 3 + 4. Drift and failures
  const byField = Object.fromEntries(STYLE_DRIFT_FIELDS.map((f) => [f, 0])) as Record<StyleDriftField, number>;
  const driftBySlug = new Map<string, { jobs: number; drifted: number; fields: Set<StyleDriftField> }>();
  let comparedJobs = 0;
  let driftedJobs = 0;
  let customerComparedJobs = 0;
  let customerDriftedJobs = 0;

  const failureClasses = new Map<StyleGroup, FailureAccumulator>(STYLE_GROUPS.map((g) => [g, emptyFailure()]));
  const failureKeys = new Map<string, FailureAccumulator>();

  for (const job of jobs) {
    const { group, key } = groupOf(job.styleSlug, job.templateId);
    if (group === "style") createJobs.withStyle += 1;
    else if (group === "template") createJobs.withTemplateOnly += 1;
    else createJobs.neither += 1;

    // Failures
    const keyAcc = failureKeys.get(key) ?? emptyFailure();
    failureKeys.set(key, keyAcc);
    for (const acc of [failureClasses.get(group)!, keyAcc]) {
      acc.total += 1;
      if (job.status === "done") acc.done += 1;
      else if (job.status === "failed") {
        // HERO-204: a BYOK provider refusal (HeyGen) is the customer's account, not our platform.
        if (isUserConfigFailureErrorCode(job.errorCode) || isByokProviderFailure(job.errorProvider)) acc.failedUserConfig += 1;
        else acc.failedPlatform += 1;
      } else if (job.status === "canceled" || job.status === "cancelled") acc.canceled += 1;
      if ((job.status === "failed" || job.status === "canceled" || job.status === "cancelled") && job.errorCode) {
        acc.errorCodes.set(job.errorCode, (acc.errorCodes.get(job.errorCode) ?? 0) + 1);
      }
    }

    // Drift — only a clip style applied before the job can be compared with it.
    if (!job.styleSlug || job.styleKind !== "clip_style" || job.styleAppliedBeforeJob !== true) continue;
    const recipe = parseObject(job.recipeJson);
    if (!recipe) continue;

    const fields: StyleDriftField[] = [];
    const expectedSource = expectedStockSourceForStrategy(recipe.brollStrategy);
    // A job without `stockSource` (MCP path) cannot be told apart from plain stock: unknown, not drift.
    if (expectedSource && job.stockSource && job.stockSource !== expectedSource) fields.push("source");
    if ((str(recipe.stylePackId) ?? null) !== (job.templateId ?? null)) fields.push("templateId");
    if (str(recipe.sfxMode) && job.sfxMode && str(recipe.sfxMode) !== job.sfxMode) fields.push("sfxMode");
    if (str(recipe.brollTransition) && job.brollTransition && str(recipe.brollTransition) !== job.brollTransition) {
      fields.push("brollTransition");
    }
    if (typeof recipe.punchZoom === "boolean" && job.punchZoom !== null && recipe.punchZoom !== job.punchZoom) {
      fields.push("punchZoom");
    }
    const promisesMotion =
      Array.isArray(recipe.featuredMotionTemplateIds) && recipe.featuredMotionTemplateIds.length > 0;
    if (promisesMotion && job.hasMotionCard === false) fields.push("motionCardsMissing");

    comparedJobs += 1;
    if (fields.length > 0) driftedJobs += 1;
    // The per-field and per-style tables read as "the apply path is broken for this style", so
    // they hold customer jobs only: a team test that picks its own source is not drift a
    // customer sees. The totals above still count the team.
    if (job.isTeam) continue;
    customerComparedJobs += 1;
    const slugAcc = driftBySlug.get(job.styleSlug) ?? { jobs: 0, drifted: 0, fields: new Set<StyleDriftField>() };
    driftBySlug.set(job.styleSlug, slugAcc);
    slugAcc.jobs += 1;
    if (fields.length > 0) {
      customerDriftedJobs += 1;
      slugAcc.drifted += 1;
      for (const f of fields) {
        byField[f] += 1;
        slugAcc.fields.add(f);
      }
    }
  }

  if (customerDriftedJobs > 0) {
    alerts.push(`${customerDriftedJobs} customer clip(s) rendered differently from the recipe of the applied style`);
  }

  const classRows = STYLE_GROUPS.map((group) => ({ group, ...finishFailure(failureClasses.get(group)!) }));
  const styleFailures = classRows.find((c) => c.group === "style")!;
  if (styleFailures.failedPlatform > 0) {
    alerts.push(`${styleFailures.failedPlatform} style-applied create job(s) failed on the platform side`);
  }

  // 5. Linter defects
  const lintClasses = new Map<StyleGroup, LintAccumulator>(STYLE_GROUPS.map((g) => [g, emptyLint()]));
  const lintKeys = new Map<string, LintAccumulator>();
  for (const entry of input.lintSamples) {
    const { group, key } = groupOf(entry.styleSlug, entry.templateId);
    const result = lintClipSample(entry.sample);
    const keyAcc = lintKeys.get(key) ?? emptyLint();
    lintKeys.set(key, keyAcc);
    for (const acc of [lintClasses.get(group)!, keyAcc]) {
      acc.clips += 1;
      acc.totalDefects += result.defects.length;
      if (result.defects.length > 0) acc.clipsWithDefects += 1;
      if (typeof result.avgBrollShotSec === "number" && Number.isFinite(result.avgBrollShotSec)) {
        acc.shotSecSum += result.avgBrollShotSec;
        acc.shotSecCount += 1;
      }
      for (const defect of result.defects) {
        acc.defects.set(defect.code, (acc.defects.get(defect.code) ?? 0) + 1);
      }
    }
  }

  // 6. MCP style tools
  const toolAcc = new Map<string, { ok: number; denied: number; error: number }>(
    STYLE_TOOL_NAMES.map((name) => [name, { ok: 0, denied: 0, error: 0 }]),
  );
  const toolErrorCodes = new Map<string, number>();
  const mcp = {
    styleToolCalls: 0,
    styleToolErrors: 0,
    jobCallsWithStyleSlug: 0,
    jobCallsWithInsertSlug: 0,
    jobCallsWithAutoMatch: 0,
    jobCallsWithTemplateId: 0,
  };
  for (const row of input.toolCalls) {
    if (STYLE_JOB_TOOL_NAMES.includes(row.toolName)) {
      mcp.jobCallsWithStyleSlug += row.withStyleSlug;
      mcp.jobCallsWithInsertSlug += row.withInsertSlug;
      mcp.jobCallsWithAutoMatch += row.withAutoMatch;
      mcp.jobCallsWithTemplateId += row.withTemplateId;
      continue;
    }
    const acc = toolAcc.get(row.toolName);
    if (!acc) continue;
    mcp.styleToolCalls += row.count;
    if (row.status === "ok") acc.ok += row.count;
    else {
      if (row.status === "denied") acc.denied += row.count;
      else acc.error += row.count;
      mcp.styleToolErrors += row.count;
      const code = row.errorCode ?? row.status;
      toolErrorCodes.set(code, (toolErrorCodes.get(code) ?? 0) + row.count);
    }
  }

  return {
    catalog: {
      published: published.length,
      publishedClipStyles: published.filter((c) => c.kind === "clip_style").length,
      publishedMotionInserts: published.filter((c) => c.kind === "motion_insert").length,
      archived: input.catalog.filter((c) => c.status === "archived").length,
      draft: input.catalog.filter((c) => c.status === "draft").length,
      invalidRecipeSlugs: invalidRecipeSlugs.sort(),
      brokenConstituentRefs,
      brokenConstituentTargets: [...brokenTargets].sort(),
      itemsWithBrokenRefs,
      missingPreviewSlugs: missingPreviewSlugs.sort(),
      previewChecked: input.previewChecks !== null,
      previewFailedSlugs,
      clipStylesWithoutStylePack,
      clipStylesPromisingMotionCards,
      customerRenderUsageTotal: published.reduce((sum, c) => sum + c.usageCount, 0),
    },
    funnel: {
      window: windowFunnel,
      allTime: allTimeFunnel,
      topSlugsInWindow: topCounts(slugCounts, 5).map(({ code, count }) => ({ slug: code, count })),
      createJobs,
    },
    drift: {
      comparedJobs,
      driftedJobs,
      customerComparedJobs,
      customerDriftedJobs,
      byField,
      bySlug: [...driftBySlug.entries()]
        .map(([slug, v]) => ({ slug, jobs: v.jobs, drifted: v.drifted, fields: [...v.fields].sort() }))
        .sort((a, b) => b.drifted - a.drifted || b.jobs - a.jobs || a.slug.localeCompare(b.slug)),
    },
    failures: {
      classes: classRows,
      problemKeys: [...failureKeys.entries()]
        .filter(([key, v]) => key !== "none" && v.failedPlatform + v.failedUserConfig + v.canceled > 0)
        .map(([key, v]) => ({ key, ...finishFailure(v) }))
        .sort((a, b) => b.failedPlatform - a.failedPlatform || b.total - a.total || a.key.localeCompare(b.key))
        .slice(0, 8),
    },
    lint: {
      classes: STYLE_GROUPS.map((group) => ({ group, ...finishLint(lintClasses.get(group)!) })),
      problemKeys: [...lintKeys.entries()]
        .filter(([key, v]) => key !== "none" && v.totalDefects > 0)
        .map(([key, v]) => ({ key, ...finishLint(v) }))
        .sort((a, b) => b.totalDefects / b.clips - a.totalDefects / a.clips || a.key.localeCompare(b.key))
        .slice(0, 8),
    },
    mcpTools: {
      tools: [...toolAcc.entries()].map(([toolName, v]) => ({ toolName, ...v })),
      ...mcp,
      topErrorCodes: topCounts(toolErrorCodes, 5),
    },
    alerts,
  };
}

// ── Markdown ─────────────────────────────────────────────────────────────────

const GROUP_LABEL: Record<StyleGroup, string> = {
  style: "Style Community applied",
  template: "Style Pack template only",
  none: "Neither",
};

function listOrDash(values: string[], limit = 8): string {
  if (values.length === 0) return "—";
  const shown = values.slice(0, limit).join(", ");
  return values.length > limit ? `${shown} (+${values.length - limit} more)` : shown;
}

function codes(rows: { code: string; count: number }[]): string {
  return rows.length === 0 ? "—" : rows.map((r) => `${r.code}×${r.count}`).join(", ");
}

function rate(value: number | null): string {
  return value === null ? "n/a" : `${value}%`;
}

export function renderStyleTemplateMarkdown(section: StyleTemplateAuditSection): string {
  const { catalog, funnel, drift, failures, lint, mcpTools } = section;
  const lines: string[] = [];

  lines.push("## 7. Style & Template (คลังสไตล์ตัดต่อ / เทมเพลต)");
  lines.push("");
  lines.push("_Not part of the 0–100 scorecard. Slugs are catalog ids, not customer data._");
  lines.push("");
  if (section.alerts.length > 0) {
    lines.push("**Alerts**");
    for (const alert of section.alerts) lines.push(`- ⚠️ ${alert}`);
    lines.push("");
  }

  lines.push("### 7.1 Catalog health");
  lines.push("");
  lines.push(
    `- Published: **${catalog.published}** (${catalog.publishedClipStyles} clip styles, ${catalog.publishedMotionInserts} motion inserts) · archived ${catalog.archived} · draft ${catalog.draft}`,
  );
  lines.push(`- Recipes that no longer parse: **${catalog.invalidRecipeSlugs.length}** — ${listOrDash(catalog.invalidRecipeSlugs)}`);
  lines.push(
    `- "Made of" links pointing at unpublished items: **${catalog.brokenConstituentRefs}** on ${catalog.itemsWithBrokenRefs} item(s) — targets: ${listOrDash(catalog.brokenConstituentTargets)}`,
  );
  lines.push(`- Published items without a preview URL: **${catalog.missingPreviewSlugs.length}** — ${listOrDash(catalog.missingPreviewSlugs)}`);
  lines.push(
    catalog.previewChecked
      ? `- Preview video/poster unreachable: **${catalog.previewFailedSlugs.length}** — ${listOrDash(catalog.previewFailedSlugs)}`
      : "- Preview video/poster reachability: not checked on this source",
  );
  lines.push(
    `- Clip styles without a Style Pack (recipe pacing / stock mood never reach the web render): **${catalog.clipStylesWithoutStylePack}** of ${catalog.publishedClipStyles}`,
  );
  lines.push(
    `- Clip styles listing featured motion cards (no reader — cards appear only via a separate insert): **${catalog.clipStylesPromisingMotionCards}** of ${catalog.publishedClipStyles}`,
  );
  lines.push(`- Customer renders counted on cards (usageCount, all time): ${catalog.customerRenderUsageTotal}`);
  lines.push("");

  lines.push("### 7.2 Funnel — applied → rendered → exported");
  lines.push("");
  lines.push("| Window | Applied | Team | Customer | Customer rendered | Customer exported | Rendered (all) | Exported (all) |");
  lines.push("| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |");
  for (const [label, f] of [["This window", funnel.window], ["All time", funnel.allTime]] as const) {
    lines.push(
      `| ${label} | ${f.applied} | ${f.team} | ${f.customer} | ${f.customerRendered} | ${f.customerExported} | ${f.rendered} | ${f.exported} |`,
    );
  }
  lines.push("");
  lines.push(
    `- Top styles applied this window: ${funnel.topSlugsInWindow.length === 0 ? "—" : funnel.topSlugsInWindow.map((s) => `${s.slug}×${s.count}`).join(", ")}`,
  );
  lines.push(
    `- Create jobs this window: ${funnel.createJobs.total} — style applied ${funnel.createJobs.withStyle} · Style Pack template only ${funnel.createJobs.withTemplateOnly} · neither ${funnel.createJobs.neither}`,
  );
  lines.push("");

  lines.push("### 7.3 Recipe drift — create job vs recipe of the applied style");
  lines.push("");
  lines.push(
    `- Compared jobs: ${drift.comparedJobs} (customer ${drift.customerComparedJobs}) · differ from recipe: **${drift.driftedJobs}** (customer **${drift.customerDriftedJobs}**)`,
  );
  lines.push(`- By field (customer): ${STYLE_DRIFT_FIELDS.map((f) => `${f} ${drift.byField[f]}`).join(" · ")}`);
  lines.push("- A difference can be the creator's own change after applying; a repeated field on one style points at the apply path.");
  const driftedSlugs = drift.bySlug.filter((s) => s.drifted > 0).slice(0, 8);
  if (driftedSlugs.length > 0) {
    lines.push("");
    lines.push("| Style | Customer jobs | Differ | Fields |");
    lines.push("| --- | ---: | ---: | --- |");
    for (const s of driftedSlugs) lines.push(`| ${s.slug} | ${s.jobs} | ${s.drifted} | ${s.fields.join(", ")} |`);
  }
  lines.push("");

  lines.push("### 7.4 Create-job outcome by style / template");
  lines.push("");
  lines.push("| Group | Jobs | Done | Failed (platform) | Failed (user config / BYOK) | Canceled | Platform fail rate | Top error codes |");
  lines.push("| --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |");
  for (const c of failures.classes) {
    lines.push(
      `| ${GROUP_LABEL[c.group]} | ${c.total} | ${c.done} | ${c.failedPlatform} | ${c.failedUserConfig} | ${c.canceled} | ${rate(c.platformFailRatePct)} | ${codes(c.topErrorCodes)} |`,
    );
  }
  for (const k of failures.problemKeys) {
    lines.push(
      `| ↳ ${k.key} | ${k.total} | ${k.done} | ${k.failedPlatform} | ${k.failedUserConfig} | ${k.canceled} | ${rate(k.platformFailRatePct)} | ${codes(k.topErrorCodes)} |`,
    );
  }
  lines.push("");

  lines.push("### 7.5 Linter defects by style / template");
  lines.push("");
  lines.push("| Group | Clips | Clips with defects | Defects / clip | Avg B-roll shot (s) | Top defects |");
  lines.push("| --- | ---: | ---: | ---: | ---: | --- |");
  const lintRow = (label: string, r: StyleLintRow): string =>
    `| ${label} | ${r.clips} | ${r.clipsWithDefects} | ${r.clips > 0 ? (r.totalDefects / r.clips).toFixed(1) : "n/a"} | ${r.avgBrollShotSec ?? "n/a"} | ${codes(r.topDefects)} |`;
  for (const c of lint.classes) lines.push(lintRow(GROUP_LABEL[c.group], c));
  for (const k of lint.problemKeys) lines.push(lintRow(`↳ ${k.key}`, k));
  lines.push("");

  lines.push("### 7.6 MCP style tools");
  lines.push("");
  lines.push(`- Style tool calls: ${mcpTools.styleToolCalls} · denied/error: **${mcpTools.styleToolErrors}** — ${codes(mcpTools.topErrorCodes)}`);
  lines.push(
    `- By tool (ok/denied/error): ${mcpTools.tools.map((t) => `${t.toolName} ${t.ok}/${t.denied}/${t.error}`).join(" · ")}`,
  );
  lines.push(
    `- prepare/create_video_job calls carrying: styleSlug ${mcpTools.jobCallsWithStyleSlug} · insertSlug ${mcpTools.jobCallsWithInsertSlug} · autoMatchStyle ${mcpTools.jobCallsWithAutoMatch} · templateId ${mcpTools.jobCallsWithTemplateId}`,
  );
  lines.push("");

  return lines.join("\n");
}
