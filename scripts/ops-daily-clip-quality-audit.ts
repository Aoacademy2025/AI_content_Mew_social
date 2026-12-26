#!/usr/bin/env tsx
/**
 * HERO-151: Read-Only, Zero-PII Daily Production Clip Quality Audit CLI
 *
 * Usage:
 *   npx tsx scripts/ops-daily-clip-quality-audit.ts --source=sqlite --db=./prisma/dev.db
 *   npx tsx scripts/ops-daily-clip-quality-audit.ts --source=ssh --ssh-host=heroai-audit-ro
 *   npx tsx scripts/ops-daily-clip-quality-audit.ts --source=json --input=./snapshot.json --format=markdown
 *   npx tsx scripts/ops-daily-clip-quality-audit.ts --source=sqlite --vision --vision-frames=5
 *
 * Guarantees:
 * - Strictly read-only against SQLite (`sqlite3 -readonly`) and SSH (`ssh heroai-audit-ro sql-ro`).
 * - Never uses `json_each` (blocked in `heroai-audit-ro sql-ro`); uses `json_extract` / `json_object`.
 * - Strictly Zero-PII: never selects or emits emails, names, userIds, raw full scripts,
 *   prompts, secrets, or uploaded media paths/images.
 * - Optional `--vision` rubric extracts 4-6 keyframes into a private temp dir and guarantees
 *   `fs.rmSync(tmpDir, { recursive: true, force: true })` in `finally` on success and error.
 * - The "Style & Template" section (`src/lib/ops-style-template-audit.ts`) is informational:
 *   it is computed after the scorecard and never feeds it. It joins on the owner id only to
 *   tell team from customer by role, and never selects it. With `--source=ssh` it also sends
 *   HEAD requests for the public Style Community preview files (`--no-style-preview-check` to skip).
 */

import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { geminiGenerateVision } from "../src/lib/gemini";
import type { LoanwordStore } from "../src/lib/thai-loanwords-runtime";
import {
  LOANWORD_SITE_CONFIG_KEY,
  TREND_RETENTION_DAYS,
  VISION_RUBRIC_PROMPT,
  aggregatePipelineJobMetrics,
  aggregatePipelineStageTimings,
  aggregateTelemetryMetrics,
  anonymizeId,
  bangkokDateString,
  buildTrendEntry,
  computeDayOverDayDelta,
  computeQualityScorecard,
  deriveTopOptimizations,
  isSyntheticAuditJobId,
  lintClipSamples,
  parseLoanwordStoreSafe,
  parseTrendLog,
  parseVisionRubricJson,
  renderMarkdownReport,
  runEphemeralVisionClipAudit,
  serializeTrendLog,
  summarizeVisionScores,
  upsertAndPruneTrendLog,
  type ClipAuditSample,
  type DailyClipQualityAuditReport,
  type Layer1QuantitativeMetrics,
  type Layer3VisionSummary,
  type NorthStarSnapshot,
  type OpeningOutcomes,
  type PipelineStageTimingRow,
  type RawPipelineStageRow,
  type RawTelemetryRow,
  type RawVideoJobRow,
  type SupportTicketSummary,
  type VisionClipRubricScore,
} from "../src/lib/ops-clip-quality-audit";
import {
  buildStyleTemplateAudit,
  buildStyleLintSamples,
  buildStyleTemplateAuditSql,
  normalizeAppliedProjectRow,
  normalizeCatalogRow,
  normalizeStyleJobRow,
  normalizeToolCallRow,
  renderStyleTemplateMarkdown,
  type RawStyleCatalogRow,
  type StylePreviewCheck,
  type StyleTemplateAuditSection,
} from "../src/lib/ops-style-template-audit";
import {
  buildAiTemplateAudit,
  buildAiTemplateAuditSql,
  normalizeAiTemplateAuditActionRow,
  normalizeAiTemplateCatalogRow,
  normalizeAiTemplateFunnelDetailRow,
  normalizeAiTemplateFunnelRow,
  normalizeAiTemplateUnlockRow,
  renderAiTemplateMarkdown,
  type AiTemplateAuditSection,
  type AiTemplatePreviewCheck,
  type RawAiTemplateCatalogRow,
} from "../src/lib/ops-ai-template-audit";
import { styleCommunityRecipeSchema } from "../src/lib/style-community-contract";

// ── CLI Argument Parsing ─────────────────────────────────────────────────────

export interface CliOptions {
  source: "sqlite" | "ssh" | "json";
  dbPath: string;
  sshHost: string;
  inputPath: string | null;
  hours: number;
  sampleLimit: number;
  format: "markdown" | "json";
  trendFile: string;
  writeTrend: boolean;
  vision: boolean;
  visionMaxClips: number;
  visionFrames: number;
  dateOverride: string | null;
  /** Site origin for the Style Community preview reachability check; null = skip the check. */
  stylePreviewBase: string | null;
  help: boolean;
}

function getArgValue(argv: string[], name: string): string | null {
  const prefix = `--${name}=`;
  const hit = argv.find((arg) => arg.startsWith(prefix));
  return hit ? hit.slice(prefix.length) : null;
}

function resolveDefaultDbPath(): string {
  const envUrl = process.env.DATABASE_URL ?? "";
  if (envUrl.startsWith("file:")) {
    const withoutScheme = envUrl.slice("file:".length).split("?")[0];
    if (withoutScheme) {
      return path.isAbsolute(withoutScheme)
        ? withoutScheme
        : path.resolve(process.cwd(), "prisma", withoutScheme.replace(/^\.\//, ""));
    }
  }
  return path.resolve(process.cwd(), "prisma/dev.db");
}

export function parseCliArgs(argv: string[]): CliOptions {
  const help = argv.includes("--help") || argv.includes("-h");
  const inputPath = getArgValue(argv, "input");
  const rawSource = getArgValue(argv, "source");
  const source: "sqlite" | "ssh" | "json" =
    rawSource === "ssh" || rawSource === "json" || rawSource === "sqlite"
      ? rawSource
      : inputPath
        ? "json"
        : "sqlite";

  const rawFormat = getArgValue(argv, "format");
  const format: "markdown" | "json" = rawFormat === "json" ? "json" : "markdown";

  const hoursNum = Number(getArgValue(argv, "hours") ?? "24");
  const hours = Number.isFinite(hoursNum) && hoursNum > 0 ? Math.min(168, Math.round(hoursNum)) : 24;

  const sampleNum = Number(getArgValue(argv, "sample-limit") ?? "25");
  const sampleLimit =
    Number.isFinite(sampleNum) && sampleNum > 0 ? Math.min(100, Math.round(sampleNum)) : 25;

  const visionMaxNum = Number(getArgValue(argv, "vision-max-clips") ?? "3");
  const visionMaxClips =
    Number.isFinite(visionMaxNum) && visionMaxNum > 0 ? Math.min(10, Math.round(visionMaxNum)) : 3;

  const visionFramesNum = Number(getArgValue(argv, "vision-frames") ?? "5");
  const visionFrames = Number.isFinite(visionFramesNum)
    ? Math.max(4, Math.min(6, Math.round(visionFramesNum)))
    : 5;

  const dbArg = getArgValue(argv, "db");
  const dbPath = dbArg ? path.resolve(process.cwd(), dbArg) : resolveDefaultDbPath();
  const sshHost = getArgValue(argv, "ssh-host") ?? "heroai-audit-ro";
  const trendFile = path.resolve(
    process.cwd(),
    getArgValue(argv, "trend-file") ?? ".ops-metrics/daily-clip-quality-trend.jsonl",
  );
  const writeTrend = !argv.includes("--no-trend-write");
  const vision = argv.includes("--vision");
  const dateArg = getArgValue(argv, "date");
  const dateOverride = dateArg && /^\d{4}-\d{2}-\d{2}$/.test(dateArg) ? dateArg : null;

  // Preview reachability is only meaningful against the live site, so it defaults on for
  // the production (`ssh`) source and stays off for local SQLite / JSON snapshots.
  const stylePreviewBaseArg = getArgValue(argv, "style-preview-base");
  const stylePreviewBase = argv.includes("--no-style-preview-check")
    ? null
    : stylePreviewBaseArg && /^https?:\/\//.test(stylePreviewBaseArg)
      ? stylePreviewBaseArg.replace(/\/+$/, "")
      : source === "ssh"
        ? "https://studio.heroaiengine.com"
        : null;

  return {
    source,
    dbPath,
    sshHost,
    inputPath: inputPath ? path.resolve(process.cwd(), inputPath) : null,
    hours,
    sampleLimit,
    format,
    trendFile,
    writeTrend,
    vision,
    visionMaxClips,
    visionFrames,
    dateOverride,
    stylePreviewBase,
    help,
  };
}

function printHelp(): void {
  console.log(`HERO-151 Daily Production Clip Quality Audit (Read-Only, Zero-PII)

Options:
  --source=sqlite|ssh|json      Data source (default: sqlite, or json if --input is set)
  --db=<path>                   SQLite DB file for --source=sqlite (default: prisma/dev.db)
  --ssh-host=<host>             Read-only SSH host for --source=ssh (default: heroai-audit-ro)
  --input=<path>                JSON snapshot file for --source=json
  --hours=<n>                   Lookback window in hours (default: 24)
  --sample-limit=<n>            Max clips sampled for deterministic lint (default: 25)
  --format=markdown|json        Output format (default: markdown)
  --trend-file=<path>           30-day JSONL trend log path (default: .ops-metrics/daily-clip-quality-trend.jsonl)
  --no-trend-write              Compute DoD delta from trend file without writing
  --vision                      Enable optional ephemeral 4-6 keyframe Vision rubric (off by default)
  --vision-max-clips=<n>        Max local MP4 clips for --vision (default: 3)
  --vision-frames=<4..6>        Keyframes per clip for --vision (default: 5)
  --date=YYYY-MM-DD             Override report date (Asia/Bangkok)
  --style-preview-base=<url>    Site origin for the Style Community preview check (default: production site for --source=ssh)
  --no-style-preview-check      Skip the Style Community preview reachability check
`);
}

// ── Read-Only SQL Builders (Zero `json_each`, Zero PII columns) ──────────────

function createdAtMsExpr(col = "createdAt"): string {
  return `(CASE WHEN typeof(${col}) IN ('integer','real') THEN ${col}
    WHEN typeof(${col})='text' AND trim(${col}) <> '' AND trim(${col}) NOT GLOB '*[^0-9]*'
      THEN CAST(${col} AS INTEGER)
    ELSE CAST(round((julianday(${col}) - 2440587.5) * 86400000) AS INTEGER) END)`;
}

/**
 * True for a row no staff account owns. The team's test clips are not customer work, so the
 * audit leaves them out. The owner id is only compared inside the subquery and never selected.
 */
function notTeamOwnedSql(ownerColumn: string): string {
  return `NOT ${teamOwnedSql(ownerColumn)}`;
}

function teamOwnedSql(ownerColumn: string): string {
  return `EXISTS (SELECT 1 FROM User u WHERE u.id = ${ownerColumn} AND u.role = 'ADMIN')`;
}

export function buildReadOnlyAuditSql(sinceMs: number, sampleLimit: number, asOfMs = Date.now()): {
  openingOutcomes: string;
  northStar: string;
  supportOpen: string;
  supportBySeverity: string;
  supportByCategory: string;
  videoJobs: string;
  teamJobsLeftOut: string;
  telemetryEvents: string;
  pipelineStageTimings: string;
  clipSamplesRenderJobs: string;
  clipSamplesJobs: string;
  clipSamplesVideos: string;
  loanwordStore: string;
} {
  const safeSinceMs = Math.max(0, Math.floor(sinceMs));
  const safeAsOfMs = Math.max(0, Math.floor(asOfMs));
  const safeLimit = Math.max(1, Math.min(100, Math.floor(sampleLimit)));

  return {
    // Same mature-cohort definitions as hero-177-opening-outcomes.sql. Aggregate in SQL:
    // account/project keys never leave the database. Scan history before selecting cohorts
    // so re-exports and old projects cannot masquerade as new distinct projects.
    openingOutcomes: `WITH jobs AS (
      SELECT j.userId, j.projectId, j.type, ${createdAtMsExpr("j.finishedAt")} AS at_ms
      FROM VideoJob j JOIN User u ON u.id = j.userId
      WHERE u.role <> 'ADMIN' AND j.projectId IS NOT NULL AND j.projectId <> ''
        AND j.status = 'done' AND j.type IN ('create', 'export')
        AND j.id NOT LIKE 'hero%-%' AND j.finishedAt IS NOT NULL
    ), projects AS (
      SELECT userId, projectId,
        min(at_ms) FILTER (WHERE type = 'create') AS preview_ms,
        min(at_ms) FILTER (WHERE type = 'export') AS export_ms
      FROM jobs WHERE at_ms <= ${safeAsOfMs} GROUP BY userId, projectId
    ), anchors AS (
      SELECT userId, projectId, export_ms,
        row_number() OVER (PARTITION BY userId ORDER BY export_ms, projectId) AS position
      FROM projects WHERE export_ms BETWEEN ${safeAsOfMs - 30 * 86400000} AND ${safeAsOfMs - 7 * 86400000}
    ), previews AS (
      SELECT userId, coalesce(export_ms BETWEEN preview_ms AND preview_ms + 86400000, 0) AS converted
      FROM projects WHERE preview_ms BETWEEN ${safeAsOfMs - 30 * 86400000} AND ${safeAsOfMs - 86400000}
    ), most_stuck AS (
      SELECT userId FROM previews GROUP BY userId HAVING sum(converted) < count(*)
      ORDER BY count(*) - sum(converted) DESC, count(*) DESC, userId LIMIT 1
    )
    SELECT json_object('outcome', 'previewToExport24h', 'eligible', count(*),
      'converted', count(*) FILTER (WHERE converted)) AS row_json
    FROM previews
    UNION ALL
    SELECT json_object('outcome', 'creatorNewProject7d', 'eligible', count(*),
      'converted', count(*) FILTER (WHERE EXISTS (
        SELECT 1 FROM projects p WHERE p.userId = a.userId AND p.projectId <> a.projectId
          AND p.preview_ms > a.export_ms AND p.export_ms BETWEEN p.preview_ms AND a.export_ms + 604800000
      ))) FROM anchors a WHERE position = 1
    UNION ALL
    SELECT json_object('outcome', 'previewToExport24hWithoutMostStuck', 'eligible', count(*),
      'converted', count(*) FILTER (WHERE converted))
    FROM previews WHERE userId NOT IN (SELECT userId FROM most_stuck);`,
    northStar: `SELECT json_object(
      'snapshotDate', snapshotDate,
      'activeRecurringPayers', activeRecurringPayers,
      'activePayingCustomers', activePayingCustomers,
      'activeCreators', activeCreators,
      'monthlyCreators', monthlyCreators,
      'annualCreators', annualCreators,
      'videoCreators', videoCreators,
      'scriptCreators', scriptCreators,
      'imageCreators', imageCreators
    ) AS row_json
    FROM NorthStarDailySnapshot
    ORDER BY snapshotDate DESC
    LIMIT 2;`,

    supportOpen: `SELECT json_object(
      'openCount', COUNT(*),
      'openLast24hCount', COALESCE(SUM(CASE WHEN ${createdAtMsExpr("createdAt")} >= ${safeSinceMs} THEN 1 ELSE 0 END), 0)
    ) AS row_json
    FROM SupportTicket
    WHERE status = 'OPEN';`,

    supportBySeverity: `SELECT json_object(
      'key', COALESCE(severity, 'unspecified'),
      'count', COUNT(*)
    ) AS row_json
    FROM SupportTicket
    WHERE status = 'OPEN'
    GROUP BY COALESCE(severity, 'unspecified');`,

    supportByCategory: `SELECT json_object(
      'key', COALESCE(category, 'unspecified'),
      'count', COUNT(*)
    ) AS row_json
    FROM SupportTicket
    WHERE status = 'OPEN'
    GROUP BY COALESCE(category, 'unspecified');`,

    videoJobs: `SELECT json_object(
      'id', id,
      'type', type,
      'status', status,
      'errorCode', errorCode,
      'errorProvider', errorProvider,
      'createdAt', createdAt,
      'startedAt', startedAt,
      'finishedAt', finishedAt
    ) AS row_json
    FROM VideoJob
    WHERE ${createdAtMsExpr("createdAt")} BETWEEN ${safeSinceMs} AND ${safeAsOfMs}
      AND id NOT LIKE 'hero%-%'
      AND ${notTeamOwnedSql("userId")};`,

    teamJobsLeftOut: `SELECT json_object('count', COUNT(*)) AS row_json
    FROM VideoJob
    WHERE ${createdAtMsExpr("createdAt")} BETWEEN ${safeSinceMs} AND ${safeAsOfMs}
      AND id NOT LIKE 'hero%-%'
      AND ${teamOwnedSql("userId")};`,

    telemetryEvents: `SELECT json_object(
      'name', name,
      'status', status,
      'durationMs', durationMs,
      'value', value,
      'applied', json_extract(properties, '$.applied'),
      'creatorEdited', json_extract(properties, '$.creatorEdited'),
      'jobId', json_extract(properties, '$.jobId'),
      'sourceJobId', (SELECT json_extract(vj.inputJson, '$.sourceJobId') FROM VideoJob vj
        WHERE vj.id = json_extract(properties, '$.jobId')),
      'timingSource', json_extract(properties, '$.timingSource'),
      'disagreementMedianMs', json_extract(properties, '$.disagreementMedianMs'),
      'disagreementMaxMs', json_extract(properties, '$.disagreementMaxMs'),
      'medianAbsStartDeltaMs', json_extract(properties, '$.medianAbsStartDeltaMs'),
      'maxAbsStartDeltaMs', json_extract(properties, '$.maxAbsStartDeltaMs'),
      'visionRankingUsed', json_extract(properties, '$.visionRankingUsed'),
      'visionRankingFailed', json_extract(properties, '$.visionRankingFailed'),
      'stockSource', json_extract(properties, '$.stockSource'),
      'resolvedSource', json_extract(properties, '$.resolvedSource'),
      'availableAssetCount', json_extract(properties, '$.availableAssetCount'),
      'distinctAssetCount', json_extract(properties, '$.distinctAssetCount'),
      'noCandidateKeywords', json_extract(properties, '$.noCandidateKeywords'),
      'forcedFallbackCount', json_extract(properties, '$.forcedFallbackCount'),
      'normalizeMsTotal', json_extract(properties, '$.normalizeMsTotal'),
      'normalizeMsAvg', json_extract(properties, '$.normalizeMsAvg'),
      'normalizeRanCount', json_extract(properties, '$.normalizeRanCount'),
      'normalizeSkippedCount', json_extract(properties, '$.normalizeSkippedCount'),
      'normalizeFailedCount', json_extract(properties, '$.normalizeFailedCount')
    ) AS row_json
    FROM TelemetryEvent
    WHERE name IN (
      'subtitle_acoustic_done',
      'subtitle_verification_done',
      'subtitle_quality_report',
      'fetch_stock_server_done',
      'fetch_stock_server_error'
    )
    AND ${createdAtMsExpr("createdAt")} >= ${safeSinceMs}
    AND ${notTeamOwnedSql("userId")};`,

    pipelineStageTimings: `SELECT json_object(
      'step', step,
      'durationMs', durationMs
    ) AS row_json
    FROM TelemetryEvent
    WHERE name = 'pipeline_step_done'
      AND status = 'done'
      AND step IS NOT NULL
      AND durationMs IS NOT NULL
      AND durationMs >= 0
      AND ${createdAtMsExpr("createdAt")} >= ${safeSinceMs}
      AND ${notTeamOwnedSql("userId")}
    LIMIT 2000;`,

    // templateId (Style Pack) lives on the create job a RENDER hangs off; it sets the B-roll
    // shot target the linter applies. HERO-215: When a customer exports (`BURN`) a project
    // whose preview `RENDER` ran before `safeSinceMs`, fall back to that project's/video's
    // latest companion `DONE` `RENDER` for `shortConfigJson` and `templateId` so cross-window
    // exports retain complete B-roll/BGM/audio evidence without querying any owner/PII fields.
    clipSamplesRenderJobs: `SELECT json_object(
      'id', r.id,
      'videoId', r.videoId,
      'parentJobId', r.parentJobId,
      'projectId', j.projectId,
      'type', r.type,
      'templateId', COALESCE(
        json_extract(j.inputJson, '$.templateId'),
        CASE WHEN r.type = 'BURN' THEN (
          SELECT json_extract(j2.inputJson, '$.templateId')
          FROM RenderJob r2
          LEFT JOIN VideoJob j2 ON j2.id = r2.parentJobId
          WHERE r2.status = 'DONE'
            AND r2.type = 'RENDER'
            AND r2.id NOT LIKE 'hero%-%'
            AND j2.inputJson IS NOT NULL
            AND json_extract(j2.inputJson, '$.templateId') IS NOT NULL
            AND (
              (r.videoId IS NOT NULL AND r2.videoId = r.videoId)
              OR (j.projectId IS NOT NULL AND j2.projectId = j.projectId)
            )
          ORDER BY r2.createdAt DESC
          LIMIT 1
        ) END
      ),
      'inputHeadlineHookJson', json_extract(j.inputJson, '$.headlineHook'),
      'subtitleCardLen', COALESCE(json_extract(j.inputJson, '$.editSnapshot.cardLen'), json_extract(j.inputJson, '$.subtitleCardLen')),
      'fps', json_extract(r.payload, '$.fps'),
      'durationInFrames', json_extract(r.payload, '$.durationInFrames'),
      'positionY', json_extract(r.payload, '$.positionY'),
      'fontSizeOverride', json_extract(r.payload, '$.fontSizeOverride'),
      'subtitleConfigJson', json_extract(r.payload, '$.resolvedSubtitleConfig'),
      'shortConfigJson', COALESCE(
        json_extract(r.payload, '$.resolvedShortConfig'),
        CASE WHEN r.type = 'BURN' THEN (
          SELECT json_extract(r2.payload, '$.resolvedShortConfig')
          FROM RenderJob r2
          LEFT JOIN VideoJob j2 ON j2.id = r2.parentJobId
          WHERE r2.status = 'DONE'
            AND r2.type = 'RENDER'
            AND r2.id NOT LIKE 'hero%-%'
            AND r2.payload IS NOT NULL
            AND json_extract(r2.payload, '$.resolvedShortConfig') IS NOT NULL
            AND (
              (r.videoId IS NOT NULL AND r2.videoId = r.videoId)
              OR (j.projectId IS NOT NULL AND j2.projectId = j.projectId)
            )
          ORDER BY r2.createdAt DESC
          LIMIT 1
        ) END
      ),
      'videoUrl', json_extract(r.payload, '$.resolvedSubtitleConfig.videoUrl'),
      'jobVideoUrl', json_extract(j.outputJson, '$.videoUrl')
    ) AS row_json
    FROM RenderJob r
    LEFT JOIN VideoJob j ON j.id = r.parentJobId
    WHERE r.status = 'DONE'
      AND r.type IN ('BURN', 'RENDER')
      AND ${createdAtMsExpr("r.createdAt")} >= ${safeSinceMs}
      AND r.id NOT LIKE 'hero%-%'
      AND r.payload IS NOT NULL
      AND ${notTeamOwnedSql("r.userId")}
    ORDER BY r.createdAt DESC
    LIMIT ${Math.min(150, safeLimit * 4)};`,

    clipSamplesJobs: `SELECT json_object(
      'id', id,
      'subtitleCardLen', json_extract(inputJson, '$.subtitleCardLen'),
      'subtitleSize', json_extract(inputJson, '$.subtitleSize'),
      'subtitleVerticalPos', json_extract(inputJson, '$.subtitleVerticalPos'),
      'templateId', json_extract(inputJson, '$.templateId'),
      'previewAudioDurationMs', COALESCE(json_extract(outputJson, '$.preview.audioDurationMs'), json_extract(outputJson, '$.editSnapshot.preview.audioDurationMs')),
      'evidenceAudioDurationMs', json_extract(outputJson, '$.subtitleEvidence.audioDurationMs'),
      'previewConfigJson', COALESCE(json_extract(outputJson, '$.preview.config'), json_extract(outputJson, '$.editSnapshot.preview.config')),
      'evidenceConfigJson', json_extract(outputJson, '$.subtitleEvidence.config'),
      'videoUrl', json_extract(outputJson, '$.videoUrl')
    ) AS row_json
    FROM VideoJob
    WHERE status = 'done'
      AND ${createdAtMsExpr("createdAt")} >= ${safeSinceMs}
      AND id NOT LIKE 'hero%-%'
      AND outputJson IS NOT NULL
      AND ${notTeamOwnedSql("userId")}
    ORDER BY createdAt DESC
    LIMIT ${safeLimit};`,

    clipSamplesVideos: `SELECT json_object(
      'id', id,
      'renderConfig', renderConfig,
      'videoUrl', videoUrl
    ) AS row_json
    FROM Video
    WHERE status = 'COMPLETED'
      AND renderConfig IS NOT NULL
      AND ${createdAtMsExpr("createdAt")} >= ${safeSinceMs}
      AND id NOT LIKE 'hero%-%'
      AND ${notTeamOwnedSql("userId")}
    ORDER BY createdAt DESC
    LIMIT ${safeLimit};`,

    loanwordStore: `SELECT json_object('value', value) AS row_json
    FROM SiteConfig
    WHERE key = '${LOANWORD_SITE_CONFIG_KEY}'
    LIMIT 1;`,
  };
}

// ── SQLite & SSH Read-Only Query Runners ─────────────────────────────────────

export function parseJsonObjectLines<T = Record<string, unknown>>(stdout: string): T[] {
  const trimmed = stdout.trim();
  if (!trimmed) return [];

  const unwrapRows = (items: unknown[]): T[] => {
    const out: T[] = [];
    for (const item of items) {
      if (!item || typeof item !== "object") continue;
      const row = item as Record<string, unknown>;
      if (typeof row.row_json === "string") {
        out.push(JSON.parse(row.row_json) as T);
      } else {
        out.push(row as T);
      }
    }
    return out;
  };

  // Handle full JSON document output: either sqlite3 -json array OR heroai-audit-ro sql-ro envelope
  if (trimmed.startsWith("[") || trimmed.startsWith("{")) {
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      if (Array.isArray(parsed)) {
        return unwrapRows(parsed);
      }
      if (parsed && typeof parsed === "object") {
        const envelope = parsed as Record<string, unknown>;
        if (envelope.truncated === true) {
          throw new Error("audit sql query failed: incomplete result");
        }
        if (envelope.ok === false) {
          throw new Error(
            `audit sql query failed: ${typeof envelope.error === "string" ? envelope.error : "unknown error"}`,
          );
        }
        if (Array.isArray(envelope.rows)) {
          return unwrapRows(envelope.rows);
        }
        if (typeof envelope.row_json === "string") {
          return [JSON.parse(envelope.row_json) as T];
        }
        return [envelope as T];
      }
    } catch (err) {
      if (err instanceof Error && err.message.startsWith("audit sql query failed:")) {
        throw err;
      }
      // Fall through to line-by-line NDJSON parsing
    }
  }

  const rows: T[] = [];
  for (const rawLine of trimmed.split("\n")) {
    const line = rawLine.trim();
    if (!line || !line.startsWith("{")) continue;
    try {
      const parsed = JSON.parse(line) as Record<string, unknown>;
      if (typeof parsed.row_json === "string") {
        rows.push(JSON.parse(parsed.row_json) as T);
      } else {
        rows.push(parsed as T);
      }
    } catch {
      // Skip headers / non-JSON noise lines
    }
  }
  return rows;
}

function queryLocalSqliteReadOnly(dbPath: string, sql: string): Record<string, unknown>[] {
  if (!fs.existsSync(dbPath)) {
    throw new Error(`SQLite database not found at ${dbPath}`);
  }
  const fullSql = `PRAGMA query_only = ON;\n${sql}\n`;
  const result = spawnSync("sqlite3", ["-readonly", dbPath], {
    input: fullSql,
    encoding: "utf8",
    timeout: 30_000,
    maxBuffer: 32 * 1024 * 1024,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`sqlite3 -readonly exited with ${result.status}: ${result.stderr.trim()}`);
  }
  return parseJsonObjectLines(result.stdout);
}

export function parseSshLoanwordStoreEnvelope(stdout: string): LoanwordStore {
  const trimmed = stdout.trim();
  if (!trimmed) {
    throw new Error("loanword-store returned empty output");
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    throw new Error("loanword-store returned invalid JSON");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("loanword-store returned non-object envelope");
  }
  const envelope = parsed as Record<string, unknown>;
  if (envelope.ok !== true) {
    throw new Error(
      `loanword-store failed: ${typeof envelope.error === "string" ? envelope.error : "unknown error"}`,
    );
  }
  if (!envelope.store || typeof envelope.store !== "object" || Array.isArray(envelope.store)) {
    throw new Error("loanword-store envelope missing store object");
  }
  const store = parseLoanwordStoreSafe(JSON.stringify(envelope.store));
  if (!store) {
    throw new Error("loanword-store payload failed schema parse");
  }
  return store;
}

export const SSH_AUDIT_MAX_ATTEMPTS = 4;
const SSH_AUDIT_RETRY_DELAYS_MS = [500, 1500, 3000] as const;

export function sshAuditRetryDelayMs(attempt: number): number {
  const idx = Math.max(0, Math.min(SSH_AUDIT_RETRY_DELAYS_MS.length - 1, attempt - 1));
  return SSH_AUDIT_RETRY_DELAYS_MS[idx]!;
}

function sleepSyncMs(ms: number): void {
  if (ms <= 0) return;
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/**
 * Retry transient SSH transport or SQLite lock errors without masking deterministic SQL
 * rejections (truncated results, blocked tables/columns, syntax/schema errors).
 */
export function isRetryableSshAuditError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? "");
  if (!msg) return false;
  if (
    /incomplete result|OperationalError: no such (column|table)|syntax error|blocked|not allowed/i.test(msg)
  ) {
    return false;
  }
  return true;
}

export function runWithSshAuditRetry<T>(
  fn: () => T,
  maxAttempts = SSH_AUDIT_MAX_ATTEMPTS,
  sleepFn: (ms: number) => void = sleepSyncMs,
): T {
  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      return fn();
    } catch (err) {
      lastError = err;
      if (attempt >= maxAttempts || !isRetryableSshAuditError(err)) {
        throw err;
      }
      sleepFn(sshAuditRetryDelayMs(attempt));
    }
  }
  throw lastError;
}

function querySshLoanwordStoreReadOnly(sshHost: string): LoanwordStore {
  // Uses dedicated zero-argument `loanword-store` subcommand on `heroai-audit-ro` so
  // `sql-ro` keeps blocking `SiteConfig.value` (which also holds Stripe/provider settings).
  return runWithSshAuditRetry(() => {
    const result = spawnSync("ssh", [sshHost, "loanword-store"], {
      encoding: "utf8",
      timeout: 20_000,
      maxBuffer: 8 * 1024 * 1024,
    });
    if (result.error) throw result.error;
    if (result.status !== 0) {
      throw new Error(`ssh ${sshHost} loanword-store exited with ${result.status}: ${result.stderr.trim()}`);
    }
    return parseSshLoanwordStoreEnvelope(result.stdout);
  });
}

function querySshAuditReadOnly(sshHost: string, sql: string): Record<string, unknown>[] {
  // Uses stdin heredoc equivalent (`ssh heroai-audit-ro sql-ro`) with zero shell interpolation.
  return runWithSshAuditRetry(() => {
    const result = spawnSync("ssh", [sshHost, "sql-ro"], {
      input: `${sql}\n`,
      encoding: "utf8",
      timeout: 45_000,
      maxBuffer: 32 * 1024 * 1024,
    });
    if (result.error) throw result.error;
    if (result.status !== 0) {
      throw new Error(`ssh ${sshHost} sql-ro exited with ${result.status}: ${result.stderr.trim()}`);
    }
    return parseJsonObjectLines(result.stdout);
  });
}

// ── Collected Snapshot Assembly ──────────────────────────────────────────────

interface CollectedAuditData {
  northStarSnapshots: NorthStarSnapshot[];
  supportTickets: SupportTicketSummary;
  videoJobs: RawVideoJobRow[];
  telemetryEvents: RawTelemetryRow[];
  clipSamples: ClipAuditSample[];
  loanwordStore: LoanwordStore | null;
  /** null when the source cannot tell staff accounts apart (a JSON input file). */
  teamJobsLeftOut: number | null;
  openingOutcomes: OpeningOutcomes | null;
  pipelineStageTimings: PipelineStageTimingRow[] | null;
  unavailableSources: string[];
}

function toOptionalFiniteNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function parseMaybeJsonObject(value: unknown): Record<string, unknown> | null {
  if (!value) return null;
  if (typeof value === "object" && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  if (typeof value === "string") {
    try {
      const parsed = JSON.parse(value);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      return null;
    }
  }
  return null;
}

function normalizeAuditMediaUrlKey(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  try {
    if (/^https?:\/\//i.test(trimmed)) {
      const parsed = new URL(trimmed);
      return parsed.pathname.replace(/^\/+/, "/").toLowerCase();
    }
  } catch {
    // fall through to path normalization
  }
  const withoutQuery = trimmed.split(/[?#]/, 1)[0] ?? "";
  return withoutQuery ? withoutQuery.replace(/^\/+/, "/").toLowerCase() : null;
}

function resolveLocalMediaPath(videoUrl: unknown): string | null {
  if (typeof videoUrl !== "string" || !videoUrl.trim()) return null;
  const trimmed = videoUrl.trim();
  // Local absolute path (only if file exists)
  if (path.isAbsolute(trimmed) && trimmed.endsWith(".mp4") && fs.existsSync(trimmed)) {
    return trimmed;
  }
  // Map /renders/<file> or /api/renders/<file> to local public/renders/<file>
  const relMatch = trimmed.match(/^\/(?:api\/)?renders\/([A-Za-z0-9._-]+\.mp4)$/);
  if (relMatch) {
    const candidate = path.resolve(process.cwd(), "public/renders", relMatch[1]);
    if (fs.existsSync(candidate)) return candidate;
  }
  return null;
}

function collectFromSqlRunner(
  runSql: (sql: string) => Record<string, unknown>[],
  sinceMs: number,
  sampleLimit: number,
  asOfMs: number,
  loadLoanwordStore?: () => LoanwordStore,
): CollectedAuditData {
  const queries = buildReadOnlyAuditSql(sinceMs, sampleLimit, asOfMs);
  const unavailableSources: string[] = [];

  const safeRun = (sql: string): Record<string, unknown>[] => {
    try {
      return runSql(sql);
    } catch {
      const name = Object.entries(queries).find(([, query]) => query === sql)?.[0];
      if (name) unavailableSources.push(name); // Never expose SQL, driver errors or parameters.
      return [];
    }
  };

  const nsRows = safeRun(queries.northStar);
  const northStarSnapshots: NorthStarSnapshot[] = nsRows.map((r) => ({
    snapshotDate: String(r.snapshotDate ?? ""),
    activeRecurringPayers: Number(r.activeRecurringPayers ?? 0),
    activePayingCustomers: Number(r.activePayingCustomers ?? 0),
    activeCreators: Number(r.activeCreators ?? 0),
    monthlyCreators: Number(r.monthlyCreators ?? 0),
    annualCreators: Number(r.annualCreators ?? 0),
    videoCreators: Number(r.videoCreators ?? 0),
    scriptCreators: Number(r.scriptCreators ?? 0),
    imageCreators: Number(r.imageCreators ?? 0),
  }));

  const openRow = safeRun(queries.supportOpen)[0] ?? {};
  const bySeverity: Record<string, number> = {};
  for (const r of safeRun(queries.supportBySeverity)) {
    bySeverity[String(r.key ?? "unspecified")] = Number(r.count ?? 0);
  }
  const byCategory: Record<string, number> = {};
  for (const r of safeRun(queries.supportByCategory)) {
    byCategory[String(r.key ?? "unspecified")] = Number(r.count ?? 0);
  }
  const supportTickets: SupportTicketSummary = {
    openCount: toOptionalFiniteNumber(openRow.openCount),
    openLast24hCount: toOptionalFiniteNumber(openRow.openLast24hCount),
    bySeverity: unavailableSources.includes("supportBySeverity") ? null : bySeverity,
    byCategory: unavailableSources.includes("supportByCategory") ? null : byCategory,
  };

  const videoJobs: RawVideoJobRow[] = safeRun(queries.videoJobs)
    .filter((r) => !isSyntheticAuditJobId(String(r.id ?? "")))
    .map((r) => ({
      id: String(r.id ?? ""),
      type: r.type === null || r.type === undefined ? null : String(r.type),
      status: String(r.status ?? ""),
      errorCode: r.errorCode === null || r.errorCode === undefined ? null : String(r.errorCode),
      errorProvider: r.errorProvider === null || r.errorProvider === undefined ? null : String(r.errorProvider),
      createdAt: (r.createdAt as number | string) ?? null,
      startedAt: (r.startedAt as number | string | null) ?? null,
      finishedAt: (r.finishedAt as number | string | null) ?? null,
    }));

  const telemetryEvents: RawTelemetryRow[] = safeRun(queries.telemetryEvents).map((r) => ({
    name: String(r.name ?? ""),
    status: r.status === null || r.status === undefined ? null : String(r.status),
    durationMs: typeof r.durationMs === "number" ? r.durationMs : null,
    value: typeof r.value === "number" ? r.value : null,
    applied: r.applied,
    creatorEdited: r.creatorEdited,
    jobId: r.jobId,
    sourceJobId: r.sourceJobId,
    timingSource: r.timingSource,
    disagreementMedianMs: r.disagreementMedianMs,
    disagreementMaxMs: r.disagreementMaxMs,
    medianAbsStartDeltaMs: r.medianAbsStartDeltaMs,
    maxAbsStartDeltaMs: r.maxAbsStartDeltaMs,
    visionRankingUsed: r.visionRankingUsed,
    visionRankingFailed: r.visionRankingFailed,
    stockSource: r.stockSource,
    resolvedSource: r.resolvedSource,
    availableAssetCount: r.availableAssetCount,
    distinctAssetCount: r.distinctAssetCount,
    noCandidateKeywords: r.noCandidateKeywords,
    forcedFallbackCount: r.forcedFallbackCount,
    normalizeMsTotal: r.normalizeMsTotal,
    normalizeMsAvg: r.normalizeMsAvg,
    normalizeRanCount: r.normalizeRanCount,
    normalizeSkippedCount: r.normalizeSkippedCount,
    normalizeFailedCount: r.normalizeFailedCount,
  }));

  const clipSamples: ClipAuditSample[] = [];
  const seenIds = new Set<string>();
  const seenVideoUrlKeys = new Set<string>();

  // Prefer final RenderJob payloads (BURN + RENDER merged by videoId or parent projectId)
  // because BURN holds the actual rendered Thai subtitles / HeadlineHook / StatCards / KeywordHL
  // while RENDER holds the actual B-roll / BGM / SFX config. Editor V2 durable renders leave
  // `RenderJob.videoId` null and share `VideoJob.projectId` across RENDER and BURN.
  const renderMergedByKey = new Map<
    string,
    {
      rawId: string;
      parentJobIds: Set<string>;
      videoUrlKeys: Set<string>;
      shortConfig: Record<string, unknown> | null;
      subtitleConfig: Record<string, unknown> | null;
      inputHeadlineHook: Record<string, unknown> | null;
      audioDurationMs: number | null;
      subtitleCardMode: string | null;
      subtitleSize: number | null;
      subtitleVerticalPos: number | null;
      templateId: string | null;
      localVideoPath: string | null;
    }
  >();
  for (const r of safeRun(queries.clipSamplesRenderJobs)) {
    const rowId = String(r.id ?? "");
    const videoId = typeof r.videoId === "string" && r.videoId.trim() ? r.videoId.trim() : null;
    const parentJobId = typeof r.parentJobId === "string" && r.parentJobId.trim() ? r.parentJobId.trim() : null;
    const projectId = typeof r.projectId === "string" && r.projectId.trim() ? r.projectId.trim() : null;
    const key = videoId ?? projectId ?? rowId;
    if (!key || isSyntheticAuditJobId(rowId) || isSyntheticAuditJobId(videoId) || isSyntheticAuditJobId(parentJobId) || isSyntheticAuditJobId(projectId)) continue;
    const subCfg = parseMaybeJsonObject(r.subtitleConfigJson);
    const shortCfg = parseMaybeJsonObject(r.shortConfigJson);
    if (!subCfg && !shortCfg) continue;

    const fps = Number(r.fps);
    const durFrames = Number(r.durationInFrames);
    const rawTailHold = Number(subCfg?.tailHoldFrames ?? 0);
    const tailHoldFrames = Number.isFinite(rawTailHold) && rawTailHold > 0 ? Math.round(rawTailHold) : 0;
    const speechFrames = Number.isFinite(durFrames) && durFrames > 0
      ? Math.max(1, durFrames - tailHoldFrames)
      : NaN;
    const computedAudioMs =
      Number.isFinite(fps) && fps > 0 && Number.isFinite(speechFrames) && speechFrames > 0
        ? Math.round((speechFrames / fps) * 1000)
        : null;
    const fontSize = toOptionalFiniteNumber(r.fontSizeOverride);
    const posY = toOptionalFiniteNumber(r.positionY);

    const existing = renderMergedByKey.get(key) ?? {
      rawId: key,
      parentJobIds: new Set<string>(),
      videoUrlKeys: new Set<string>(),
      shortConfig: null,
      subtitleConfig: null,
      inputHeadlineHook: null,
      audioDurationMs: null,
      subtitleCardMode: null,
      subtitleSize: null,
      subtitleVerticalPos: null,
      templateId: null,
      localVideoPath: null,
    };
    if (parentJobId) existing.parentJobIds.add(parentJobId);
    const subUrlKey = normalizeAuditMediaUrlKey(r.videoUrl);
    if (subUrlKey) existing.videoUrlKeys.add(subUrlKey);
    const jobUrlKey = normalizeAuditMediaUrlKey(r.jobVideoUrl);
    if (jobUrlKey) existing.videoUrlKeys.add(jobUrlKey);
    if (typeof r.templateId === "string" && r.templateId && !existing.templateId) {
      existing.templateId = r.templateId;
    }
    if (typeof r.subtitleCardLen === "string" && r.subtitleCardLen && !existing.subtitleCardMode) {
      existing.subtitleCardMode = r.subtitleCardLen;
    }
    if (shortCfg && !existing.shortConfig) existing.shortConfig = shortCfg;
    if (subCfg && !existing.subtitleConfig) existing.subtitleConfig = subCfg;
    const inputHeadlineHook = parseMaybeJsonObject(r.inputHeadlineHookJson);
    if (inputHeadlineHook && !existing.inputHeadlineHook) {
      existing.inputHeadlineHook = inputHeadlineHook;
    }
    if (computedAudioMs && !existing.audioDurationMs) existing.audioDurationMs = computedAudioMs;
    if (fontSize !== null && fontSize > 0 && !existing.subtitleSize) {
      existing.subtitleSize = fontSize;
    }
    if (posY !== null && posY >= 0 && posY <= 100 && existing.subtitleVerticalPos == null) {
      existing.subtitleVerticalPos = posY;
    }
    if (!existing.localVideoPath) {
      existing.localVideoPath = resolveLocalMediaPath(r.videoUrl);
    }
    renderMergedByKey.set(key, existing);
  }

  // Prefer fully paired BURN+RENDER clips over single-phase previews so exported clips
  // carrying both B-roll/BGM (`shortConfig`) and burned captions (`subtitleConfig`) are
  // sampled first without dropping single-phase rows when fewer paired clips exist.
  const orderedMerged = [...renderMergedByKey.values()].sort((a, b) => {
    const aComplete = a.shortConfig && a.subtitleConfig ? 1 : 0;
    const bComplete = b.shortConfig && b.subtitleConfig ? 1 : 0;
    return bComplete - aComplete;
  });

  for (const entry of orderedMerged) {
    if (clipSamples.length >= sampleLimit) break;
    // Merge shortConfig (bgVideos, bgmFile, bgmDuckSegments, sfxMode) underneath
    // subtitleConfig (final burned keywordPopups, headlineHook, subtitleHighlightKeywords, subtitleStatCards)
    const mergedConfig: Record<string, unknown> = {
      ...(entry.shortConfig ?? {}),
      ...(entry.subtitleConfig ?? {}),
    };
    if (!entry.subtitleConfig) {
      // HERO-207: Preview-only RENDER jobs intentionally strip `shortConfig.headlineHook = null`
      // so fast-broll stays eligible (HeadlineHook is burned during BURN). Restore an explicit
      // `VideoJob.inputJson.headlineHook` if present; otherwise omit `headlineHook` so preview-only
      // clips are excluded from the HeadlineHook denominator instead of miscounted as disabled.
      if (entry.inputHeadlineHook) {
        mergedConfig.headlineHook = entry.inputHeadlineHook;
      } else {
        delete mergedConfig.headlineHook;
      }
    }
    seenIds.add(entry.rawId);
    for (const pid of entry.parentJobIds) seenIds.add(pid);
    for (const urlKey of entry.videoUrlKeys) seenVideoUrlKeys.add(urlKey);
    clipSamples.push({
      rawId: entry.rawId,
      subtitleCardMode: entry.subtitleCardMode,
      subtitleSize: entry.subtitleSize,
      subtitleVerticalPos: entry.subtitleVerticalPos,
      audioDurationMs: entry.audioDurationMs,
      templateId: entry.templateId,
      renderConfig: mergedConfig,
      previewOnly: !entry.subtitleConfig && Boolean(entry.shortConfig),
      localVideoPath: entry.localVideoPath,
    });
  }

  for (const r of safeRun(queries.clipSamplesJobs)) {
    if (clipSamples.length >= sampleLimit) break;
    const id = String(r.id ?? "");
    const config = parseMaybeJsonObject(r.previewConfigJson) ?? parseMaybeJsonObject(r.evidenceConfigJson);
    const urlKey = normalizeAuditMediaUrlKey(r.videoUrl);
    if (!id || !config || seenIds.has(id) || (urlKey && seenVideoUrlKeys.has(urlKey)) || isSyntheticAuditJobId(id)) continue;
    seenIds.add(id);
    if (urlKey) seenVideoUrlKeys.add(urlKey);
    const audioMs = toOptionalFiniteNumber(r.previewAudioDurationMs ?? r.evidenceAudioDurationMs);
    const subSize = toOptionalFiniteNumber(r.subtitleSize);
    const subPos = toOptionalFiniteNumber(r.subtitleVerticalPos);
    clipSamples.push({
      rawId: id,
      subtitleCardMode: typeof r.subtitleCardLen === "string" ? r.subtitleCardLen : null,
      subtitleSize: subSize !== null && subSize > 0 ? subSize : null,
      subtitleVerticalPos: subPos !== null && subPos >= 0 && subPos <= 100 ? subPos : null,
      audioDurationMs: audioMs !== null && audioMs > 0 ? audioMs : null,
      templateId: typeof r.templateId === "string" && r.templateId ? r.templateId : null,
      renderConfig: config,
      localVideoPath: resolveLocalMediaPath(r.videoUrl),
    });
  }

  if (clipSamples.length < sampleLimit) {
    for (const r of safeRun(queries.clipSamplesVideos)) {
      if (clipSamples.length >= sampleLimit) break;
      const id = String(r.id ?? "");
      const config = parseMaybeJsonObject(r.renderConfig);
      const urlKey = normalizeAuditMediaUrlKey(r.videoUrl);
      if (!id || !config || seenIds.has(id) || (urlKey && seenVideoUrlKeys.has(urlKey)) || isSyntheticAuditJobId(id)) continue;
      seenIds.add(id);
      if (urlKey) seenVideoUrlKeys.add(urlKey);
      clipSamples.push({
        rawId: id,
        renderConfig: config,
        localVideoPath: resolveLocalMediaPath(r.videoUrl),
      });
    }
  }

  let loanwordStore: LoanwordStore | null = null;
  if (loadLoanwordStore) {
    try {
      loanwordStore = loadLoanwordStore();
    } catch {
      unavailableSources.push("loanwordStore");
      loanwordStore = null;
    }
  } else {
    const loanwordRow = safeRun(queries.loanwordStore)[0];
    loanwordStore =
      typeof loanwordRow?.value === "string" ? parseLoanwordStoreSafe(loanwordRow.value) : null;
  }

  const teamJobsLeftOut = toOptionalFiniteNumber(safeRun(queries.teamJobsLeftOut)[0]?.count);
  const outcomeRows = safeRun(queries.openingOutcomes);
  const openingOutcomes = parseOpeningOutcomes(outcomeRows, asOfMs);

  let pipelineStageTimings: PipelineStageTimingRow[] | null = null;
  try {
    const rawStages: RawPipelineStageRow[] = runSql(queries.pipelineStageTimings).map((r) => ({
      step: typeof r.step === "string" ? r.step : null,
      durationMs: typeof r.durationMs === "number" ? r.durationMs : null,
    }));
    pipelineStageTimings = aggregatePipelineStageTimings(rawStages);
  } catch {
    // Optional stage timing query (older fixtures may omit TelemetryEvent.step).
  }

  return {
    northStarSnapshots,
    supportTickets,
    videoJobs,
    telemetryEvents,
    clipSamples,
    loanwordStore,
    teamJobsLeftOut,
    openingOutcomes,
    pipelineStageTimings,
    unavailableSources,
  };
}

function parseOpeningOutcomes(rows: Record<string, unknown>[], asOfMs: number): OpeningOutcomes | null {
  const metric = (name: string) => {
    const row = rows.find((r) => r.outcome === name);
    const eligible = toOptionalFiniteNumber(row?.eligible);
    const converted = toOptionalFiniteNumber(row?.converted);
    if (eligible === null || converted === null || !Number.isInteger(eligible) || !Number.isInteger(converted)
      || eligible < 0 || converted < 0 || converted > eligible) return null;
    return { eligible, converted, ratePct: eligible > 0 ? Math.round(converted / eligible * 1000) / 10 : null };
  };
  const previewToExport24h = metric("previewToExport24h");
  const previewToExport24hWithoutMostStuck = metric("previewToExport24hWithoutMostStuck");
  const creatorNewProject7d = metric("creatorNewProject7d");
  return previewToExport24h && previewToExport24hWithoutMostStuck && creatorNewProject7d ? {
    cohortStart: new Date(asOfMs - 30 * 86400000).toISOString(), asOf: new Date(asOfMs).toISOString(),
    previewToExport24h, previewToExport24hWithoutMostStuck, creatorNewProject7d,
  } : null;
}

function collectFromJsonFile(inputPath: string): CollectedAuditData {
  const raw = JSON.parse(fs.readFileSync(inputPath, "utf8")) as Record<string, unknown>;
  const northStarSnapshots = Array.isArray(raw.northStarSnapshots)
    ? (raw.northStarSnapshots as NorthStarSnapshot[])
    : [];
  const rawTickets = (raw.supportTickets as Partial<SupportTicketSummary> | undefined) ?? {};
  const supportTickets: SupportTicketSummary = {
    openCount: toOptionalFiniteNumber(rawTickets.openCount),
    openLast24hCount: toOptionalFiniteNumber(rawTickets.openLast24hCount),
    bySeverity: rawTickets.bySeverity ?? null,
    byCategory: rawTickets.byCategory ?? null,
  };
  const videoJobs = Array.isArray(raw.videoJobs) ? (raw.videoJobs as RawVideoJobRow[]) : [];
  const telemetryEvents = Array.isArray(raw.telemetryEvents)
    ? (raw.telemetryEvents as RawTelemetryRow[])
    : [];
  const clipSamples = Array.isArray(raw.clipSamples)
    ? (raw.clipSamples as ClipAuditSample[])
    : [];
  const loanwordStore = raw.loanwordStore
    ? typeof raw.loanwordStore === "string"
      ? parseLoanwordStoreSafe(raw.loanwordStore)
      : (raw.loanwordStore as LoanwordStore)
    : null;

  return {
    northStarSnapshots,
    supportTickets,
    videoJobs,
    telemetryEvents,
    clipSamples,
    loanwordStore,
    teamJobsLeftOut: null,
    // JSON snapshots have no trustworthy history/ownership to derive mature cohorts.
    openingOutcomes: null,
    pipelineStageTimings: null,
    unavailableSources: ["northStarSnapshots", "supportTickets", "videoJobs", "telemetryEvents", "clipSamples", "loanwordStore"]
      .filter((key) => ["northStarSnapshots", "videoJobs", "telemetryEvents", "clipSamples"].includes(key)
        ? !Array.isArray(raw[key]) : raw[key] === undefined || raw[key] === null),
  };
}

// ── Style & Template Section (Style Community + Style Pack templates) ────────

const STYLE_LINT_RENDER_ROW_LIMIT = 100;
const STYLE_PREVIEW_TIMEOUT_MS = 8_000;
const STYLE_PREVIEW_CONCURRENCY = 8;

/** true = served as media, false = answered but not media (404, login redirect), null = no answer. */
async function probeMediaUrl(url: string, expectedTypePrefix: string): Promise<boolean | null> {
  try {
    const res = await fetch(url, {
      method: "HEAD",
      redirect: "manual",
      signal: AbortSignal.timeout(STYLE_PREVIEW_TIMEOUT_MS),
    });
    return res.status === 200 && (res.headers.get("content-type") ?? "").startsWith(expectedTypePrefix);
  } catch {
    return null;
  }
}

async function checkStylePreviews(
  catalog: RawStyleCatalogRow[],
  baseUrl: string,
): Promise<StylePreviewCheck[] | null> {
  const resolve = (url: string): string => (/^https?:\/\//.test(url) ? url : `${baseUrl}${url.startsWith("/") ? "" : "/"}${url}`);
  const targets = catalog.filter((c) => c.status === "published" && c.previewVideoUrl && c.previewPosterUrl);
  const checks: StylePreviewCheck[] = [];
  for (let i = 0; i < targets.length; i += STYLE_PREVIEW_CONCURRENCY) {
    const batch = targets.slice(i, i + STYLE_PREVIEW_CONCURRENCY);
    checks.push(
      ...(await Promise.all(
        batch.map(async (item) => ({
          slug: item.slug,
          videoOk: await probeMediaUrl(resolve(item.previewVideoUrl!), "video/"),
          posterOk: await probeMediaUrl(resolve(item.previewPosterUrl!), "image/"),
        })),
      )),
    );
  }
  // No answer at all (offline, DNS) says nothing about the previews: report "not checked".
  const answered = checks.filter((c) => c.videoOk !== null || c.posterOk !== null);
  return answered.length > 0 ? answered : null;
}

async function collectStyleTemplateSection(
  runSql: (sql: string) => Record<string, unknown>[],
  sinceMs: number,
  previewBase: string | null,
): Promise<StyleTemplateAuditSection | null> {
  const queries = buildStyleTemplateAuditSql(sinceMs, STYLE_LINT_RENDER_ROW_LIMIT);
  const failedQueries: string[] = [];
  const run = (name: keyof typeof queries): Record<string, unknown>[] => {
    try {
      return runSql(queries[name]);
    } catch {
      failedQueries.push(name);
      return [];
    }
  };

  const catalog = run("catalog").map(normalizeCatalogRow);
  // No catalog table (older snapshot / DB) means the feature is not there: no section at all.
  if (failedQueries.includes("catalog")) return null;

  const section = buildStyleTemplateAudit({
    catalog,
    appliedProjects: run("appliedProjects").map(normalizeAppliedProjectRow),
    jobs: run("jobs").map(normalizeStyleJobRow),
    toolCalls: run("toolCalls").map(normalizeToolCallRow),
    lintSamples: buildStyleLintSamples(run("lintSamples")),
    previewChecks: previewBase ? await checkStylePreviews(catalog, previewBase) : null,
    validateRecipe: (recipe) => styleCommunityRecipeSchema.safeParse(recipe).success,
  });
  if (failedQueries.length > 0) {
    section.alerts.unshift(`Query failed, numbers below are incomplete: ${failedQueries.join(", ")}`);
  }
  return section;
}

// ── AI Templates Section (`/templates` storefront) ───────────────────────────

async function checkAiTemplatePreviews(
  catalog: RawAiTemplateCatalogRow[],
  baseUrl: string,
): Promise<AiTemplatePreviewCheck[] | null> {
  const targets = catalog.filter(
    (c) => c.isPublished && c.hasCurrentVersion && c.currentPublished && !c.currentWithdrawn && c.slug,
  );
  if (targets.length === 0) return null;
  const checks: AiTemplatePreviewCheck[] = [];
  for (let i = 0; i < targets.length; i += STYLE_PREVIEW_CONCURRENCY) {
    const batch = targets.slice(i, i + STYLE_PREVIEW_CONCURRENCY);
    checks.push(
      ...(await Promise.all(
        batch.map(async (item) => ({
          slug: item.slug,
          previewOk: await probeMediaUrl(
            `${baseUrl}/api/templates/${encodeURIComponent(item.slug)}/preview`,
            "video/",
          ),
        })),
      )),
    );
  }
  const answered = checks.filter((c) => c.previewOk !== null);
  return answered.length > 0 ? answered : null;
}

async function collectAiTemplateSection(
  runSql: (sql: string) => Record<string, unknown>[],
  sinceMs: number,
  asOfMs: number,
  previewBase: string | null,
): Promise<AiTemplateAuditSection | null> {
  const queries = buildAiTemplateAuditSql(sinceMs, asOfMs);
  const failedQueries: string[] = [];
  const run = (name: keyof typeof queries): Record<string, unknown>[] => {
    try {
      return runSql(queries[name]);
    } catch {
      failedQueries.push(name);
      return [];
    }
  };

  const catalog = run("catalog").map(normalizeAiTemplateCatalogRow);
  // No AiTemplate table (older snapshot / throwaway DB) means the feature is absent: skip section.
  if (failedQueries.includes("catalog")) return null;

  const section = buildAiTemplateAudit({
    catalog,
    unlocks: run("unlocks").map(normalizeAiTemplateUnlockRow),
    funnelWindow: run("funnelWindow").map(normalizeAiTemplateFunnelRow),
    funnel14d: run("funnel14d").map(normalizeAiTemplateFunnelRow),
    funnelDetail: run("funnelDetail").map(normalizeAiTemplateFunnelDetailRow),
    auditActions: run("auditActions").map(normalizeAiTemplateAuditActionRow),
    previewChecks: previewBase ? await checkAiTemplatePreviews(catalog, previewBase) : null,
  });
  if (failedQueries.length > 0) {
    section.alerts.unshift(`Query failed, numbers below are incomplete: ${failedQueries.join(", ")}`);
  }
  return section;
}

// ── Optional Ephemeral Keyframe Vision Evaluator (`--vision`) ────────────────

function probeDurationSeconds(videoPath: string): number {
  try {
    const out = execFileSync(
      "ffprobe",
      [
        "-v",
        "error",
        "-show_entries",
        "format=duration",
        "-of",
        "default=noprint_wrappers=1:nokey=1",
        videoPath,
      ],
      { encoding: "utf8", timeout: 10_000 },
    ).trim();
    const sec = Number(out);
    return Number.isFinite(sec) && sec > 0 ? sec : 15;
  } catch {
    return 15;
  }
}

async function extractKeyframesWithFfmpeg(
  videoPath: string,
  tmpDir: string,
  frameCount: number,
): Promise<string[]> {
  const durationSec = probeDurationSeconds(videoPath);
  const count = Math.max(4, Math.min(6, frameCount));
  const paths: string[] = [];

  for (let i = 0; i < count; i += 1) {
    // Spread across 8%..92% of the clip to capture hook, mid body, and ending captions
    const ratio = 0.08 + (0.84 * i) / Math.max(1, count - 1);
    const ts = Math.max(0.1, durationSec * ratio).toFixed(2);
    const outFile = path.join(tmpDir, `frame_${i + 1}.jpg`);
    execFileSync(
      "ffmpeg",
      [
        "-y",
        "-v",
        "error",
        "-ss",
        ts,
        "-i",
        videoPath,
        "-frames:v",
        "1",
        "-vf",
        "scale=540:-2",
        "-q:v",
        "4",
        outFile,
      ],
      { timeout: 15_000, stdio: "ignore" },
    );
    if (fs.existsSync(outFile)) {
      paths.push(outFile);
    }
  }
  return paths;
}

async function runOptionalVisionPass(
  samples: ClipAuditSample[],
  options: CliOptions,
): Promise<Layer3VisionSummary> {
  if (!options.vision) {
    return summarizeVisionScores(false, [], "disabled");
  }

  const apiKey = (process.env.GEMINI_API_KEY || process.env.MANAGED_GEMINI_API_KEY || "").trim();
  if (!apiKey) {
    return summarizeVisionScores(
      true,
      [],
      "skipped_no_api_key",
      "GEMINI_API_KEY / MANAGED_GEMINI_API_KEY not set",
    );
  }

  const eligible = samples
    .filter((s) => typeof s.localVideoPath === "string" && s.localVideoPath.length > 0 && fs.existsSync(s.localVideoPath))
    .slice(0, options.visionMaxClips);

  if (eligible.length === 0) {
    return summarizeVisionScores(
      true,
      [],
      "skipped_no_local_media",
      "no readable local MP4 paths found among sampled clips",
    );
  }

  const results: VisionClipRubricScore[] = [];
  let hadError = false;

  for (const sample of eligible) {
    const clipAnonId = anonymizeId(sample.rawId, "clip");
    try {
      const outcome = await runEphemeralVisionClipAudit({
        clipAnonId,
        localVideoPath: sample.localVideoPath!,
        frameCount: options.visionFrames,
        extractFrames: extractKeyframesWithFfmpeg,
        evaluateFrames: async (frames) => {
          const rawText = await geminiGenerateVision(
            apiKey,
            VISION_RUBRIC_PROMPT,
            frames,
            512,
            { responseMimeType: "application/json" },
          );
          return parseVisionRubricJson(rawText);
        },
      });
      results.push(outcome.score);
    } catch {
      hadError = true;
    }
  }

  return summarizeVisionScores(
    true,
    results,
    hadError && results.length < eligible.length ? "partial_error" : "completed",
  );
}

// ── Main Audit Orchestration ─────────────────────────────────────────────────

export async function runDailyClipQualityAudit(options: CliOptions): Promise<DailyClipQualityAuditReport> {
  const now = new Date();
  const sinceMs = now.getTime() - options.hours * 60 * 60 * 1000;
  const dateStr = options.dateOverride ?? bangkokDateString(now);

  let collected: CollectedAuditData;
  let runSql: ((sql: string) => Record<string, unknown>[]) | null = null;
  if (options.source === "json") {
    if (!options.inputPath) {
      throw new Error("--source=json requires --input=<path>");
    }
    collected = collectFromJsonFile(options.inputPath);
  } else {
    runSql =
      options.source === "ssh"
        ? (sql) => querySshAuditReadOnly(options.sshHost, sql)
        : (sql) => queryLocalSqliteReadOnly(options.dbPath, sql);
    collected = collectFromSqlRunner(
      runSql,
      sinceMs,
      options.sampleLimit,
      now.getTime(),
      options.source === "ssh" ? () => querySshLoanwordStoreReadOnly(options.sshHost) : undefined,
    );
  }

  const pipeline = aggregatePipelineJobMetrics(collected.videoJobs);
  const { subtitleSync, brollTelemetry } = aggregateTelemetryMetrics(collected.telemetryEvents);
  const layer2 = lintClipSamples(collected.clipSamples, collected.loanwordStore);

  const layer1: Layer1QuantitativeMetrics = {
    northStarLatest: collected.northStarSnapshots[0] ?? null,
    northStarPrior: collected.northStarSnapshots[1] ?? null,
    supportTickets: collected.supportTickets,
    pipeline,
    subtitleSync,
    brollTelemetry,
    viralPolish: layer2.viralPolish,
    openingOutcomes: collected.openingOutcomes,
    pipelineStageTimings: collected.pipelineStageTimings,
    unavailableSources: collected.unavailableSources,
  };

  const layer3Vision = await runOptionalVisionPass(collected.clipSamples, options);
  const scorecard = computeQualityScorecard(layer1, layer2, layer3Vision);

  const generatedAt = now.toISOString();
  const currentTrendEntry = buildTrendEntry({
    date: dateStr,
    generatedAt,
    scorecard,
    layer1,
    layer2,
    layer3Vision,
  });

  const existingTrend = fs.existsSync(options.trendFile)
    ? parseTrendLog(fs.readFileSync(options.trendFile, "utf8"))
    : [];
  const dayOverDayDelta = computeDayOverDayDelta(existingTrend, currentTrendEntry);

  if (options.writeTrend) {
    const updatedTrend = upsertAndPruneTrendLog(
      existingTrend,
      currentTrendEntry,
      TREND_RETENTION_DAYS,
    );
    fs.mkdirSync(path.dirname(options.trendFile), { recursive: true });
    fs.writeFileSync(options.trendFile, serializeTrendLog(updatedTrend), "utf8");
  }

  const topOptimizations = deriveTopOptimizations(layer1, layer2, scorecard);

  // Informational only — computed after the scorecard and trend entry, so it cannot move them.
  // A failure here must never take the daily audit down with it.
  let styleTemplate: StyleTemplateAuditSection | null = null;
  let aiTemplates: AiTemplateAuditSection | null = null;
  if (runSql) {
    try {
      styleTemplate = await collectStyleTemplateSection(runSql, sinceMs, options.stylePreviewBase);
    } catch (error) {
      console.error(
        "[hero-151-audit] style & template section skipped:",
        error instanceof Error ? error.message : String(error),
      );
    }
    try {
      aiTemplates = await collectAiTemplateSection(runSql, sinceMs, now.getTime(), options.stylePreviewBase);
    } catch (error) {
      console.error(
        "[hero-151-audit] ai templates section skipped:",
        error instanceof Error ? error.message : String(error),
      );
    }
  }

  return {
    schemaVersion: "hero-151-v1",
    date: dateStr,
    generatedAt,
    windowHours: options.hours,
    source: options.source,
    readOnly: true,
    zeroPii: true,
    scorecard,
    dayOverDayDelta,
    layer1,
    layer2,
    layer3Vision,
    topOptimizations,
    teamJobsLeftOut: collected.teamJobsLeftOut,
    styleTemplate,
    aiTemplates,
  };
}

export function renderFullMarkdownReport(report: DailyClipQualityAuditReport): string {
  const parts = [renderMarkdownReport(report)];
  if (report.styleTemplate) parts.push(renderStyleTemplateMarkdown(report.styleTemplate));
  if (report.aiTemplates) parts.push(renderAiTemplateMarkdown(report.aiTemplates));
  return parts.join("\n");
}

async function main(): Promise<void> {
  const options = parseCliArgs(process.argv.slice(2));
  if (options.help) {
    printHelp();
    return;
  }
  const report = await runDailyClipQualityAudit(options);
  if (options.format === "json") {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log(renderFullMarkdownReport(report));
  }
}

const isDirectExecution =
  typeof process !== "undefined"
  && Array.isArray(process.argv)
  && process.argv[1]
  && path.resolve(process.argv[1]) === path.resolve(__filename);

if (isDirectExecution) {
  main().catch((error) => {
    console.error("[hero-151-audit] fatal:", error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
