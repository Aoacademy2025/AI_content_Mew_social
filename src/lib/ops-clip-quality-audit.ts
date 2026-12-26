/**
 * HERO-151: Phase 2 Read-Only, Zero-PII Daily Production-Grade Clip Quality Audit Library
 *
 * Pure, side-effect-free analysis modules shared by the daily audit CLI
 * (`scripts/ops-daily-clip-quality-audit.ts`) and verification harness
 * (`scripts/verify-hero-151-daily-quality-audit.ts`).
 *
 * Guarantees:
 * - Zero database writes or media mutations.
 * - Zero PII in outputs: never emits customer emails, names, raw user/clip/ticket IDs,
 *   raw full scripts, prompts, secrets, or uploaded media paths/images.
 * - Reuses `src/lib/card-line-budget.ts`, `src/lib/thai-loanwords.ts`,
 *   `src/lib/thai-compounds.ts`, `src/lib/headline-hook.ts`, and `LoanwordStore`
 *   from `src/lib/thai-loanwords-runtime.ts`.
 */

import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  DEFAULT_CARD_SUBTITLE_SIZE,
  baseGraphemeCount,
  cardLineCount,
  fitsCardLineBudget,
  maxCardCharsFor,
} from "./card-line-budget";
import { BROLL_VAULT_MIN_SCORE } from "./broll-vault";
import { HERO_AI_BROLL_MAX_STILL_SHOTS } from "./hero-ai-broll";
import { HEADLINE_SUBTITLE_COLLISION_PERCENT } from "./face-safe-placement";
import {
  HEADLINE_HOOK_HALF_HEIGHT_PERCENT,
  HEADLINE_HOOK_SAFE_AREA_PERCENT,
  MAX_HEADLINE_HOOK_CHARS,
  SUBTITLE_BAND_HALF_HEIGHT_PERCENT,
  headlineHookFontSizes,
} from "./headline-hook";
import {
  PACING_CADENCE_MULTIPLIER,
  isActiveStylePackId,
  stylePack,
  type PacingLevel,
} from "./style-pack-catalog";
import { THAI_COMPOUNDS, getActiveCompounds } from "./thai-compounds";
import { THAI_LOANWORDS, getActiveLoanwords, loanwordSpans, loanwordSpansForTerms } from "./thai-loanwords";
import type { LoanwordStore } from "./thai-loanwords-runtime";
import type { AiTemplateAuditSection } from "./ops-ai-template-audit";
import type { StyleTemplateAuditSection } from "./ops-style-template-audit";

// ── Constants & Thresholds ───────────────────────────────────────────────────

export const AUDIT_SCORE_WEIGHTS = {
  audioBgmSubSync: 0.30,
  thaiTypography: 0.30,
  brollQuality: 0.25,
  speedReliability: 0.15,
  viralPolishNorthStar: 0, // Feature usage is informational, not visual quality.
} as const;

export const CARD_FLASH_MIN_MS = 400;
export const CARD_STALE_HOLD_MAX_MS = 4500;
export const SUBTITLE_AUDIO_DRIFT_MAX_MS = 1500;
/**
 * HERO-176: the product cap on save/export, not the 44-char auto cap. Auto headlines never pass
 * 44 (HERO-159, guarded in verify-hero-157-159), so anything 45–64 here is text the creator typed
 * and kept; only a headline past the save/export cap is a real defect. Readability of a long typed
 * headline is still checked by `headline_exceeds_two_lines`.
 */
export const HEADLINE_MAX_CHARS_LINT = MAX_HEADLINE_HOOK_CHARS;
export const HEADLINE_MAX_WRAPPED_LINES = 2;
/** B-roll shot target at normal pacing. `brollPacingRangeSec` adjusts it per Style Pack pacing. */
export const BROLL_PACING_MIN_SEC = 2.5;
export const BROLL_PACING_MAX_SEC = 4.5;
/** The cadence bounds `buildBrollWindows` clamps every pacing to. */
const BROLL_CADENCE_FLOOR_SEC = 2;
const BROLL_CADENCE_CEILING_SEC = 10;
export const BROLL_LOW_RELEVANCE_THRESHOLD = 0.5;
/**
 * `relevanceScore` is not one scale. Stock clips carry ranker points (2-22), so anything under
 * `BROLL_LOW_RELEVANCE_THRESHOLD` there is a pick that was never scored. A curated vault still
 * carries the vault's own score, which starts at `BROLL_VAULT_MIN_SCORE` and rarely passes 0.5.
 */
export function brollLowRelevanceThreshold(provider: string): number {
  return provider === "vault" ? BROLL_VAULT_MIN_SCORE : BROLL_LOW_RELEVANCE_THRESHOLD;
}
export const EXPORT_FAILURE_TARGET_PCT = 1.0;
export const TREND_RETENTION_DAYS = 30;
export const LOANWORD_SITE_CONFIG_KEY = "thaiLoanwordsAuto";

// ── Layer 1 Types: Quantitative Telemetry & North Star ───────────────────────

export interface NorthStarSnapshot {
  snapshotDate: string; // YYYY-MM-DD (Asia/Bangkok)
  activeRecurringPayers: number;
  activePayingCustomers: number;
  activeCreators: number;
  monthlyCreators: number;
  annualCreators: number;
  videoCreators: number;
  scriptCreators: number;
  imageCreators: number;
}

export interface SupportTicketSummary {
  openCount: number | null;
  openLast24hCount: number | null;
  bySeverity: Record<string, number> | null;
  byCategory: Record<string, number> | null;
}

export const TIMING_COVERAGE_TARGET_PCT = 95;

export interface TimingDistribution {
  eligibleJobs: number;
  sampleCount: number;
  missingCount: number;
  invalidCount: number;
  coveragePct: number | null;
  targetMet: boolean | null;
  p50Ms: number | null;
  p95Ms: number | null;
}

export interface JobTimingMetrics {
  queue: TimingDistribution;
  processing: TimingDistribution;
  endToEnd: TimingDistribution;
}

export interface OutcomeMetric {
  eligible: number;
  converted: number;
  ratePct: number | null;
}

export interface OpeningOutcomes {
  cohortStart: string;
  asOf: string;
  previewToExport24h: OutcomeMetric;
  /** The same cohort minus the one account with the most misses (nobody, if there are none). */
  previewToExport24hWithoutMostStuck: OutcomeMetric;
  creatorNewProject7d: OutcomeMetric;
}

export interface PipelineJobMetrics {
  totalJobs: number;
  doneJobs: number;
  failedJobs: number;
  canceledJobs: number;
  inFlightJobs: number;
  exportTotal: number;
  exportDone: number;
  exportFailed: number;
  /** Export-like jobs failed due to user BYOK/billing/config errors (excluded from platform failure rate). */
  exportUserConfigFailed?: number;
  /** HERO-204: export-like jobs refused by a BYOK provider (HeyGen); excluded from platform failure rate. */
  exportByokProviderFailed?: number;
  exportCompletionRatePct: number | null;
  exportFailureRatePct: number | null;
  renderLatencyP50Ms: number | null;
  renderLatencyP95Ms: number | null;
  renderLatencySampleCount: number;
  /** Completed jobs only; the legacy latency fields alias processing. */
  timing?: JobTimingMetrics;
  timingByType?: Record<"create" | "export" | "other", JobTimingMetrics>;
}

export interface SubtitleSyncTelemetry {
  acousticTotal: number;
  acousticApplied: number;
  acousticAligned: number;
  acousticFailed: number;
  acousticTimeout: number;
  acousticDisagreementSampleCount?: number;
  acousticDisagreementMaxSampleCount?: number;
  acousticDisagreementMedianMs: number | null;
  acousticDisagreementMaxMs: number | null;
  verificationTotal: number;
  verificationAligned: number;
  verificationTimeout: number;
  verificationFailed: number;
  verificationDeltaSampleCount?: number;
  verificationMaxDeltaSampleCount?: number;
  evidenceKind?: "clock_comparison_diagnostic";
  verificationMedianDeltaMs: number | null;
  verificationMaxDeltaMs: number | null;
  qualityReportTotal: number;
  qualityReportCounts: {
    text_mismatch: number;
    unverified_alignment: number;
    card_exceeds_line_budget: number;
    other: number;
  };
}

export interface BrollTelemetryMetrics {
  fetchStockRuns: number;
  fetchStockErrors: number;
  visionRerankUsedCount: number;
  visionRerankFailedCount: number;
  visionRerankEligibleRuns?: number;
  visionRerankRatePct: number | null;
  availableAssetTotal: number;
  distinctAssetTotal: number;
  dedupeRatio: number | null;
  noCandidateKeywordsTotal: number;
  forcedFallbackTotal: number;
  normalizeSampleCount?: number;
  /** Explicit completeness from raw events; legacy aggregates cannot verify speed. */
  normalizeEvidenceComplete?: boolean;
  normalizeP50Ms: number | null;
  normalizeP95Ms: number | null;
  normalizeAvgMs: number | null;
  normalizeRanCount: number;
  normalizeSkippedCount: number;
  normalizeFailedCount: number;
}

type FeatureName = "headlineHook" | "keywordHighlight" | "statCards" | "motionBroll" | "subtleSfx";

export interface ViralPolishAdoption {
  evidenceSamples?: Record<FeatureName, number>;
  sampledClips: number;
  headlineHookCount: number;
  keywordHighlightCount: number;
  statCardsCount: number;
  motionBrollCount: number;
  subtleSfxCount: number;
  headlineHookRatePct: number | null;
  keywordHighlightRatePct: number | null;
  statCardsRatePct: number | null;
  motionBrollRatePct: number | null;
  subtleSfxRatePct: number | null;
}

export interface PipelineStageTimingRow {
  step: string;
  count: number;
  p50Ms: number | null;
  p95Ms: number | null;
  maxMs: number | null;
}

export interface Layer1QuantitativeMetrics {
  northStarLatest: NorthStarSnapshot | null;
  northStarPrior: NorthStarSnapshot | null;
  supportTickets: SupportTicketSummary;
  pipeline: PipelineJobMetrics;
  subtitleSync: SubtitleSyncTelemetry;
  brollTelemetry: BrollTelemetryMetrics;
  viralPolish: ViralPolishAdoption;
  openingOutcomes?: OpeningOutcomes | null;
  /** HERO-210: Informational per-stage p50/p95/max from `pipeline_step_done` telemetry. Never feeds scorecard. */
  pipelineStageTimings?: PipelineStageTimingRow[] | null;
  unavailableSources?: string[];
}

// ── Layer 2 Types: Deterministic Linter ──────────────────────────────────────

export type ClipLintDefectCode =
  | "thai_orphan_mark"
  | "thai_widow_line"
  | "thai_spacing_anomaly"
  | "card_exceeds_line_budget"
  | "markdown_leakage"
  | "card_flash"
  | "card_stale_hold"
  | "card_overlap"
  | "subtitle_audio_drift"
  | "missing_bgm_duck_segments"
  | "headline_too_long"
  | "headline_exceeds_two_lines"
  | "headline_safe_zone_overlap"
  | "broll_low_relevance"
  | "broll_repeated_asset"
  | "broll_pacing_out_of_range";

export type ClipLintSeverity = "high" | "medium" | "low";

export interface ClipLintDefect {
  code: ClipLintDefectCode;
  severity: ClipLintSeverity;
  pillar: "audioBgmSubSync" | "thaiTypography" | "brollQuality";
  /** Zero-based card/segment index if applicable. */
  index?: number;
  /** Strictly numeric/structural measurement only (never raw customer text). */
  metric?: number;
  /** Short non-PII diagnostic code detail (never customer content). */
  detail: string;
}

export interface ClipAuditSample {
  /** Raw job/video ID — immediately anonymized via SHA-256 hash; never emitted raw. */
  rawId: string;
  fps?: number;
  subtitleCardMode?: string | null;
  subtitleSize?: number | null;
  subtitleVerticalPos?: number | null;
  audioDurationMs?: number | null;
  /** Style Pack the clip was created with; sets the B-roll shot target (`brollPacingRangeSec`). */
  templateId?: string | null;
  renderConfig?: Record<string, unknown> | null;
  /** HERO-210: True for valid RENDER-only previews (no BURN yet) where HeadlineHook was intentionally stripped. */
  previewOnly?: boolean;
  /** Optional local MP4 path for ephemeral `--vision` sampling only; never emitted. */
  localVideoPath?: string | null;
}

export interface ClipLintResult {
  clipAnonId: string;
  evidence?: { audioBgmSubSync: boolean; thaiTypography: boolean; brollQuality: boolean };
  featureEvidence?: Record<FeatureName, boolean>;
  cardCount: number;
  brollSegmentCount: number;
  hasHeadlineHook: boolean;
  hasKeywordHighlight: boolean;
  hasStatCards: boolean;
  hasMotionBroll: boolean;
  hasSubtleSfx: boolean;
  avgBrollShotSec: number | null;
  defects: ClipLintDefect[];
}

export interface LoanwordCandidateSuggestion {
  candidate: string;
  fragments: string[];
  occurrences: number;
  kind: "thai_loanword_or_compound" | "thai_english_compound";
}

export interface Layer2LintSummary {
  sampledClips: number;
  cleanClips: number;
  incompleteClips?: number;
  clipsWithDefects: number;
  totalDefects: number;
  defectCounts: Record<ClipLintDefectCode, number>;
  affectedClipsByCode: Record<ClipLintDefectCode, number>;
  clipResults: ClipLintResult[];
  loanwordCandidates: LoanwordCandidateSuggestion[];
  viralPolish: ViralPolishAdoption;
}

// ── Layer 3 Types: Optional Ephemeral Vision Rubric ──────────────────────────

export interface VisionClipRubricScore {
  clipAnonId: string;
  framesAnalyzed: number;
  thaiCulturalRelevance: number; // 1..5
  framingSharpness: number; // 1..5
  captionFaceSafeLegibility: number; // 1..5
  overallVisionAvg: number; // 1..5
  notes: string; // sanitized short rubric summary, zero PII
}

export interface Layer3VisionSummary {
  enabled: boolean;
  status: "disabled" | "completed" | "skipped_no_api_key" | "skipped_no_local_media" | "partial_error";
  ephemeralZeroRetentionVerified: boolean;
  sampledClips: number;
  avgThaiCulturalRelevance: number | null;
  avgFramingSharpness: number | null;
  avgCaptionFaceSafeLegibility: number | null;
  avgOverallScore: number | null;
  clips: VisionClipRubricScore[];
  skipReason?: string;
}

// ── Scorecard, Trend & Report Types ──────────────────────────────────────────

export interface PillarScores {
  audioBgmSubSync: number | null;
  thaiTypography: number | null;
  brollQuality: number | null;
  speedReliability: number | null;
  viralPolishNorthStar: number | null;
}

export interface QualityScorecard {
  overallScore: number | null; // 0..100
  grade: "A" | "B" | "C" | "D" | "F" | "unknown";
  scoreVersion?: "evidence-v2";
  speedEvidence?: "unknown" | "partial" | "sufficient_coverage";
  /** Clock comparisons and config lint cannot measure burned final speech drift. */
  finalSubtitleDrift?: { status: "unknown"; sampleCount: 0; medianAbsMs: null; targetMet: null };
  pillars: PillarScores;
}

export interface DailyQualityTrendEntry {
  date: string; // YYYY-MM-DD
  generatedAt: string; // ISO
  scoreVersion?: "evidence-v2";
  overallScore: number | null;
  pillars: PillarScores;
  metrics: {
    exportCompletionRatePct: number | null;
    exportFailureRatePct: number | null;
    renderLatencyP95Ms: number | null;
    timingCoveragePct?: number | null;
    openSupportTickets: number | null;
    sampledClips: number;
    totalLintDefects: number;
    visionSampledClips: number;
    activeCreators: number | null;
    activePayingCustomers: number | null;
  };
}

export interface DayOverDayDelta {
  previousDate: string;
  overallDelta: number | null;
  pillars: PillarScores;
}

export interface PrioritizedOptimization {
  priority: "P0" | "P1" | "P2";
  pillar: string;
  title: string;
  evidence: string;
  action: string;
}

export interface DailyClipQualityAuditReport {
  schemaVersion: "hero-151-v1";
  date: string;
  generatedAt: string;
  windowHours: number;
  source: "sqlite" | "ssh" | "json";
  readOnly: true;
  zeroPii: true;
  scorecard: QualityScorecard;
  dayOverDayDelta: DayOverDayDelta | null;
  layer1: Layer1QuantitativeMetrics;
  layer2: Layer2LintSummary;
  layer3Vision: Layer3VisionSummary;
  topOptimizations: PrioritizedOptimization[];
  /** Jobs made by staff accounts in the window. They are left out of every number in the report. */
  teamJobsLeftOut?: number | null;
  /** Style Community / template section. Informational — never feeds the scorecard. Null when its collection failed. */
  styleTemplate?: StyleTemplateAuditSection | null;
  /** AI Templates (`/templates`) storefront section. Informational — never feeds the scorecard. Null when unavailable. */
  aiTemplates?: AiTemplateAuditSection | null;
}

// ── Pure Utility Helpers ─────────────────────────────────────────────────────

const ALL_DEFECT_CODES: readonly ClipLintDefectCode[] = [
  "thai_orphan_mark",
  "thai_widow_line",
  "thai_spacing_anomaly",
  "card_exceeds_line_budget",
  "markdown_leakage",
  "card_flash",
  "card_stale_hold",
  "card_overlap",
  "subtitle_audio_drift",
  "missing_bgm_duck_segments",
  "headline_too_long",
  "headline_exceeds_two_lines",
  "headline_safe_zone_overlap",
  "broll_low_relevance",
  "broll_repeated_asset",
  "broll_pacing_out_of_range",
] as const;

export function emptyDefectCounts(): Record<ClipLintDefectCode, number> {
  return ALL_DEFECT_CODES.reduce<Record<ClipLintDefectCode, number>>((acc, code) => {
    acc[code] = 0;
    return acc;
  }, {} as Record<ClipLintDefectCode, number>);
}

export function clampScore(value: number, min = 0, max = 100): number {
  if (!Number.isFinite(value)) return min;
  return Math.max(min, Math.min(max, Math.round(value * 10) / 10));
}

export function round1(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round(value * 10) / 10;
}

export function percentile(values: number[], p: number): number | null {
  const clean = values.filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
  if (clean.length === 0) return null;
  const idx = Math.min(clean.length - 1, Math.max(0, Math.ceil((p / 100) * clean.length) - 1));
  return Math.round(clean[idx]);
}

export function median(values: number[]): number | null {
  const clean = values.filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
  if (clean.length === 0) return null;
  const mid = Math.floor(clean.length / 2);
  if (clean.length % 2 === 1) return Math.round(clean[mid]);
  return Math.round((clean[mid - 1] + clean[mid]) / 2);
}

export function bangkokDateString(date: Date = new Date()): string {
  const shifted = new Date(date.getTime() + 7 * 60 * 60 * 1000);
  return shifted.toISOString().slice(0, 10);
}

export function anonymizeId(rawId: string, prefix = "clip", salt = "hero-151-audit-v1"): string {
  const normalized = String(rawId || "unknown").trim();
  const digest = createHash("sha256").update(`${salt}:${normalized}`).digest("hex").slice(0, 10);
  return `${prefix}_${digest}`;
}

export function parseLoanwordStoreSafe(rawJson: string | null | undefined): LoanwordStore {
  if (!rawJson) return { words: [], denylist: [] };
  try {
    const parsed = JSON.parse(rawJson) as Record<string, unknown>;
    const strArr = (v: unknown): string[] =>
      Array.isArray(v) ? v.filter((item): item is string => typeof item === "string") : [];
    return {
      words: strArr(parsed.words),
      denylist: strArr(parsed.denylist),
      compounds: strArr(parsed.compounds),
      pendingCompounds: strArr(parsed.pendingCompounds),
      autoApprovedCompounds: strArr(parsed.autoApprovedCompounds),
    };
  } catch {
    return { words: [], denylist: [] };
  }
}

// ── Zero-PII & Sanitization Guards ───────────────────────────────────────────

const EMAIL_RE = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
const URL_RE = /(?:https?:\/\/\S+|www\.\S+|\b[a-z0-9-]+\.(?:com|net|org|io|co\.th|th|app|me|dev|ai|line\.me)\b(?:\/\S*)?)/gi;
const HANDLE_RE = /(?:^|[\s(])@[A-Za-z0-9._-]{2,}/g;
const PHONE_RE = /(?:\+?\d{1,3}[\s.-]?)?(?:\(?0\d{1,2}\)?[\s.-]?\d{3,4}[\s.-]?\d{3,4}|\b\d{8,15}\b)/g;
const SECRET_RE = /\b(?:sk-[A-Za-z0-9_-]{10,}|AIza[0-9A-Za-z_-]{20,}|pk_(?:live|test)_[A-Za-z0-9]{10,}|rk_(?:live|test)_[A-Za-z0-9]{10,}|ghp_[A-Za-z0-9]{20,}|xox[baprs]-[A-Za-z0-9-]{10,}|Bearer\s+[A-Za-z0-9._-]{12,})\b/gi;
const FILE_PATH_RE = /(?:\/(?:Users|var|tmp|home|root|etc|uploads|renders)\/[^\s"'`]+|[A-Za-z]:\\[^\s"'`]+)/g;
const THAI_HONORIFIC_PREFIX_RE = /^(?:คุณ|นาย|นางสาว|นาง|น\.ส\.|ดร\.|ผศ\.|รศ\.|ศ\.|นพ\.|พญ\.|ทพ\.|อ\.|ครู|หมอ|พี่|น้อง|บอส|โค้ช|อาจารย์)/u;
const THAI_HONORIFIC_BEFORE_RE = /(?:คุณ|นาย|นางสาว|นาง|น\.ส\.|ดร\.|ผศ\.|รศ\.|ศ\.|นพ\.|พญ\.|ทพ\.|อ\.|ครู|หมอ|พี่|น้อง|บอส|โค้ช|อาจารย์|ชื่อ|ผมชื่อ|หนูชื่อ|ดิฉันชื่อ|ติดต่อ|โทร|แอดไลน์|ไลน์)\s*$/u;
const LINE_ID_RE = /(?:line\s*id|ไอดีไลน์|แอดไลน์)/i;
const PROPER_LATIN_PAIR_RE = /\b[A-Z][a-z]{2,}\s+[A-Z][a-z]{2,}\b/;
const TITLECASE_PERSONAL_NAME_RE = /^[A-Z][a-z]{2,}$/;

export function containsPiiOrSensitivePattern(text: string): boolean {
  if (!text) return false;
  EMAIL_RE.lastIndex = 0;
  URL_RE.lastIndex = 0;
  HANDLE_RE.lastIndex = 0;
  PHONE_RE.lastIndex = 0;
  SECRET_RE.lastIndex = 0;
  FILE_PATH_RE.lastIndex = 0;
  return (
    EMAIL_RE.test(text)
    || URL_RE.test(text)
    || HANDLE_RE.test(text)
    || PHONE_RE.test(text)
    || SECRET_RE.test(text)
    || FILE_PATH_RE.test(text)
    || LINE_ID_RE.test(text)
    || THAI_HONORIFIC_PREFIX_RE.test(text.trim())
    || PROPER_LATIN_PAIR_RE.test(text)
  );
}

export function redactSensitiveStrings(text: string): string {
  return text
    .replace(EMAIL_RE, "[redacted-email]")
    .replace(URL_RE, "[redacted-url]")
    .replace(HANDLE_RE, " [redacted-handle]")
    .replace(SECRET_RE, "[redacted-secret]")
    .replace(FILE_PATH_RE, "[redacted-path]")
    .replace(PHONE_RE, "[redacted-phone]")
    .trim();
}

// ── Layer 1 Aggregation Helpers (from raw DB/SSH rows) ───────────────────────

export const USER_CONFIG_FAILURE_ERROR_CODES = new Set<string>([
  "invalid_key",
  "missing_key",
  "insufficient_credits",
  "insufficient_funding",
  "insufficient_render_funding",
  "quota",
  "quota_exceeded",
]);

/** Returns true when a failed job's errorCode reflects customer BYOK/quota/config rather than platform reliability. */
export function isUserConfigFailureErrorCode(errorCode: string | null | undefined): boolean {
  if (!errorCode) return false;
  return USER_CONFIG_FAILURE_ERROR_CODES.has(String(errorCode).trim().toLowerCase());
}

/**
 * HERO-204: providers that only ever run on the customer's own API key (BYOK). A refusal
 * from one of them (e.g. HeyGen rejecting an avatar render) is not platform reliability;
 * it is reported in its own bucket instead of inflating Platform Failure.
 */
export const BYOK_PROVIDER_FAILURE_PROVIDERS = new Set<string>(["heygen"]);

export function isByokProviderFailure(errorProvider: string | null | undefined): boolean {
  if (!errorProvider) return false;
  return BYOK_PROVIDER_FAILURE_PROVIDERS.has(String(errorProvider).trim().toLowerCase());
}

/** Returns true for synthetic smoke-test IDs (e.g. `hero155-ctc-job`, `hero155-rj-1`) rather than real Prisma cuid() rows. */
export function isSyntheticAuditJobId(id: string | null | undefined): boolean {
  if (!id) return false;
  return /^hero\d+-/i.test(String(id).trim());
}

export interface RawVideoJobRow {
  id: string;
  type: string | null;
  status: string;
  errorCode?: string | null;
  errorProvider?: string | null;
  createdAt: number | string | Date | null;
  startedAt?: number | string | Date | null;
  finishedAt?: number | string | Date | null;
}

export interface RawTelemetryRow {
  name: string;
  status?: string | null;
  durationMs?: number | null;
  value?: number | null;
  applied?: unknown;
  creatorEdited?: unknown;
  /** Opaque job id — used only to count one clip once, never printed. */
  jobId?: unknown;
  /** For an export job: the create job it was made from. */
  sourceJobId?: unknown;
  timingSource?: unknown;
  disagreementMedianMs?: unknown;
  disagreementMaxMs?: unknown;
  medianAbsStartDeltaMs?: unknown;
  maxAbsStartDeltaMs?: unknown;
  visionRankingUsed?: unknown;
  visionRankingFailed?: unknown;
  stockSource?: unknown;
  resolvedSource?: unknown;
  availableAssetCount?: unknown;
  distinctAssetCount?: unknown;
  noCandidateKeywords?: unknown;
  forcedFallbackCount?: unknown;
  normalizeMsTotal?: unknown;
  normalizeMsAvg?: unknown;
  normalizeRanCount?: unknown;
  normalizeSkippedCount?: unknown;
  normalizeFailedCount?: unknown;
}

function toEpochMs(value: number | string | Date | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) {
    const ms = value.getTime();
    return Number.isFinite(ms) ? ms : null;
  }
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  const trimmed = String(value).trim();
  if (!trimmed) return null;
  if (/^\d+$/.test(trimmed)) {
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) ? parsed : null;
  }
  // SQLite's timezone-less datetime text is UTC, independent of the report host.
  const normalized = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(?:\.\d+)?$/.test(trimmed)
    ? `${trimmed.replace(" ", "T")}Z` : trimmed;
  const ms = Date.parse(normalized);
  return Number.isFinite(ms) ? ms : null;
}

function toFiniteNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const n = Number(value);
    if (Number.isFinite(n)) return n;
  }
  return null;
}

function toBool(value: unknown): boolean {
  if (value === true || value === 1 || value === "1" || value === "true") return true;
  return false;
}

function summarizeJobTiming(jobs: RawVideoJobRow[]): JobTimingMetrics {
  const summarize = (stage: "queue" | "processing" | "endToEnd"): TimingDistribution => {
    const values: number[] = [];
    let missingCount = 0;
    let invalidCount = 0;
    for (const job of jobs) {
      const created = toEpochMs(job.createdAt);
      const started = toEpochMs(job.startedAt);
      const finished = toEpochMs(job.finishedAt);
      const raw = stage === "queue" ? [job.createdAt, job.startedAt]
        : stage === "processing" ? [job.startedAt, job.finishedAt] : [job.createdAt, job.finishedAt];
      const from = stage === "processing" ? started : created;
      const to = stage === "queue" ? started : finished;
      if (raw.some((v) => v === null || v === undefined || v === "")) missingCount++;
      else if (from === null || to === null || from < 0 || to < from
        || (created !== null && started !== null && started < created)
        || (started !== null && finished !== null && finished < started)) invalidCount++;
      else values.push(to - from); // Long jobs remain in the measured tail.
    }
    const coveragePct = jobs.length ? round1(values.length / jobs.length * 100) : null;
    return { eligibleJobs: jobs.length, sampleCount: values.length, missingCount, invalidCount,
      coveragePct, targetMet: jobs.length ? values.length / jobs.length * 100 >= TIMING_COVERAGE_TARGET_PCT : null,
      p50Ms: percentile(values, 50), p95Ms: percentile(values, 95) };
  };
  return { queue: summarize("queue"), processing: summarize("processing"), endToEnd: summarize("endToEnd") };
}

export function aggregatePipelineJobMetrics(jobs: RawVideoJobRow[]): PipelineJobMetrics {
  let totalJobs = 0;
  let doneJobs = 0;
  let failedJobs = 0;
  let canceledJobs = 0;
  let inFlightJobs = 0;
  let exportTotal = 0;
  let exportDone = 0;
  let exportFailed = 0;
  let exportUserConfigFailed = 0;
  let exportByokProviderFailed = 0;
  const completed: RawVideoJobRow[] = [];

  for (const job of jobs) {
    if (isSyntheticAuditJobId(job.id)) continue;
    totalJobs += 1;

    const st = String(job.status || "").toLowerCase();
    const jobType = String(job.type || "create").toLowerCase();
    const isExportLike = jobType === "export" || jobType === "create" || jobType === "burn" || jobType === "render";
    const isUserConfigFailure = st === "failed" && isUserConfigFailureErrorCode(job.errorCode);
    const isByokFailure = st === "failed" && !isUserConfigFailure && isByokProviderFailure(job.errorProvider);

    if (st === "done") doneJobs += 1;
    else if (st === "failed") failedJobs += 1;
    else if (st === "canceled" || st === "cancelled") canceledJobs += 1;
    else inFlightJobs += 1;

    if (isExportLike && st !== "canceled" && st !== "cancelled") {
      if (isUserConfigFailure) {
        exportUserConfigFailed += 1;
      } else if (isByokFailure) {
        exportByokProviderFailed += 1;
      } else if (st === "done" || st === "failed") {
        exportTotal += 1;
        if (st === "done") exportDone += 1;
        if (st === "failed") exportFailed += 1;
      }
    }

    if (st === "done") completed.push(job);
  }
  const timing = summarizeJobTiming(completed);
  const timingByType = {
    create: summarizeJobTiming(completed.filter((j) => j.type?.toLowerCase() === "create")),
    export: summarizeJobTiming(completed.filter((j) => j.type?.toLowerCase() === "export")),
    other: summarizeJobTiming(completed.filter((j) => !["create", "export"].includes(j.type?.toLowerCase() ?? ""))),
  };

  const exportCompletionRatePct = exportTotal > 0 ? round1((exportDone / exportTotal) * 100) : null;
  const exportFailureRatePct = exportTotal > 0 ? round1((exportFailed / exportTotal) * 100) : null;

  return {
    totalJobs,
    doneJobs,
    failedJobs,
    canceledJobs,
    inFlightJobs,
    exportTotal,
    exportDone,
    exportFailed,
    exportUserConfigFailed,
    exportByokProviderFailed,
    exportCompletionRatePct,
    exportFailureRatePct,
    renderLatencyP50Ms: timing.processing.p50Ms,
    renderLatencyP95Ms: timing.processing.p95Ms,
    renderLatencySampleCount: timing.processing.sampleCount,
    timing,
    timingByType,
  };
}

export interface RawPipelineStageRow {
  step: string | null;
  durationMs: number | null;
}

export function aggregatePipelineStageTimings(rows: readonly RawPipelineStageRow[]): PipelineStageTimingRow[] {
  const byStep = new Map<string, number[]>();
  for (const row of rows) {
    const step = typeof row.step === "string" ? row.step.trim() : "";
    const dur = toFiniteNumber(row.durationMs);
    if (!step || dur === null || dur < 0) continue;
    const list = byStep.get(step) ?? [];
    list.push(dur);
    byStep.set(step, list);
  }
  return [...byStep.entries()]
    .map(([step, durations]) => ({
      step,
      count: durations.length,
      p50Ms: percentile(durations, 50),
      p95Ms: percentile(durations, 95),
      maxMs: durations.length > 0 ? Math.round(Math.max(...durations)) : null,
    }))
    .sort((a, b) => (b.p95Ms ?? -1) - (a.p95Ms ?? -1) || a.step.localeCompare(b.step));
}

export function aggregateTelemetryMetrics(rows: RawTelemetryRow[]): {
  subtitleSync: SubtitleSyncTelemetry;
  brollTelemetry: BrollTelemetryMetrics;
} {
  let acousticTotal = 0;
  let acousticApplied = 0;
  let acousticAligned = 0;
  let acousticFailed = 0;
  let acousticTimeout = 0;
  const acousticMedians: number[] = [];
  const acousticMaxes: number[] = [];

  let verificationTotal = 0;
  let verificationAligned = 0;
  let verificationTimeout = 0;
  let verificationFailed = 0;
  const verifyMedians: number[] = [];
  const verifyMaxes: number[] = [];

  let qualityReportTotal = 0;
  const seenQualityFindings = new Set<string>();
  const qualityReportCounts = {
    text_mismatch: 0,
    unverified_alignment: 0,
    card_exceeds_line_budget: 0,
    other: 0,
  };

  let fetchStockRuns = 0;
  let fetchStockErrors = 0;
  let visionEligibleRuns = 0;
  let visionRerankUsedCount = 0;
  let visionRerankFailedCount = 0;
  let availableAssetTotal = 0;
  let distinctAssetTotal = 0;
  let noCandidateKeywordsTotal = 0;
  let forcedFallbackTotal = 0;
  let normalizeRanCount = 0;
  let normalizeSkippedCount = 0;
  let normalizeFailedCount = 0;
  let normalizeMsSum = 0;
  let normalizeEvidenceComplete = true;
  const normalizeTotals: number[] = [];

  for (const row of rows) {
    if (row.name === "subtitle_acoustic_done") {
      acousticTotal += 1;
      const st = String(row.status || "").toLowerCase();
      if (toBool(row.applied)) acousticApplied += 1;
      if (st === "aligned" || st === "partial") acousticAligned += 1;
      else if (st === "timeout") acousticTimeout += 1;
      else if (st === "failed" || st === "error") acousticFailed += 1;
      const med = toFiniteNumber(row.disagreementMedianMs);
      const max = toFiniteNumber(row.disagreementMaxMs);
      if (med !== null) acousticMedians.push(med);
      if (max !== null) acousticMaxes.push(max);
    } else if (row.name === "subtitle_verification_done") {
      verificationTotal += 1;
      const st = String(row.status || "").toLowerCase();
      if (st === "aligned") verificationAligned += 1;
      else if (st === "timeout") verificationTimeout += 1;
      else if (st === "failed" || st === "error") verificationFailed += 1;
      const med = toFiniteNumber(row.medianAbsStartDeltaMs);
      const max = toFiniteNumber(row.maxAbsStartDeltaMs);
      if (med !== null) verifyMedians.push(med);
      if (max !== null) verifyMaxes.push(max);
    } else if (row.name === "subtitle_quality_report") {
      const code = String(row.status || "").trim();
      if (code === "text_mismatch" && toBool(row.creatorEdited)) {
        // HERO-161: Intentional Post-Phase creator caption edits are recorded on
        // output.subtitleQa (ADR 0056) but are not platform subtitle-sync defects.
        continue;
      }
      if (code === "unverified_alignment" && row.timingSource === "partial_forced_alignment") {
        // The acoustic clock is applied on purpose (ADR 0056) and is the normal path for a
        // generated voice. Only the fallback clocks (TTS segment, avatar script) are a sync finding.
        continue;
      }
      // An export re-checks the clip it was made from, so the same finding on a create job
      // and on its exports is one defect on one clip. Rows without a job id still count.
      const clipId = typeof row.sourceJobId === "string" && row.sourceJobId
        ? row.sourceJobId
        : typeof row.jobId === "string" && row.jobId ? row.jobId : null;
      if (clipId) {
        const findingKey = `${clipId}\u0000${code}`;
        if (seenQualityFindings.has(findingKey)) continue;
        seenQualityFindings.add(findingKey);
      }
      qualityReportTotal += 1;
      if (code === "text_mismatch") qualityReportCounts.text_mismatch += 1;
      else if (code === "unverified_alignment") qualityReportCounts.unverified_alignment += 1;
      else if (code === "card_exceeds_line_budget") qualityReportCounts.card_exceeds_line_budget += 1;
      else qualityReportCounts.other += 1;
    } else if (row.name === "fetch_stock_server_done") {
      fetchStockRuns += 1;
      const stockSrc = typeof row.stockSource === "string" ? row.stockSource.trim().toLowerCase() : "";
      const resolvedSrc = typeof row.resolvedSource === "string" ? row.resolvedSource.trim().toLowerCase() : "";
      const isBespokeAiImageOnly =
        stockSrc === "kie-image"
        || resolvedSrc.includes("hero ai image");
      if (!isBespokeAiImageOnly) {
        visionEligibleRuns += 1;
        if (toBool(row.visionRankingUsed)) visionRerankUsedCount += 1;
      }
      if (toBool(row.visionRankingFailed)) visionRerankFailedCount += 1;
      availableAssetTotal += Math.max(0, toFiniteNumber(row.availableAssetCount) ?? 0);
      distinctAssetTotal += Math.max(0, toFiniteNumber(row.distinctAssetCount) ?? 0);
      noCandidateKeywordsTotal += Math.max(0, toFiniteNumber(row.noCandidateKeywords) ?? 0);
      forcedFallbackTotal += Math.max(0, toFiniteNumber(row.forcedFallbackCount) ?? 0);
      const count = (value: unknown) => {
        const n = toFiniteNumber(value);
        return n !== null && Number.isInteger(n) && n >= 0 ? n : null;
      };
      const normRan = count(row.normalizeRanCount);
      const normSkip = count(row.normalizeSkippedCount);
      const normFail = count(row.normalizeFailedCount);
      const normTotalMs = toFiniteNumber(row.normalizeMsTotal);
      const countsKnown = normRan !== null && normSkip !== null && normFail !== null;
      const operations = (normRan ?? 0) + (normSkip ?? 0) + (normFail ?? 0);
      const durationKnown = normTotalMs !== null && normTotalMs >= 0;
      // Compatible skips can take time too (probeStockVideoCompatibility). Only
      // explicit zero operations make a duration measurement inapplicable.
      const complete = countsKnown && (operations > 0 ? durationKnown
        : row.normalizeMsTotal == null || normTotalMs === 0);
      normalizeEvidenceComplete &&= complete;
      normalizeRanCount += normRan ?? 0;
      normalizeSkippedCount += normSkip ?? 0;
      normalizeFailedCount += normFail ?? 0;
      if (durationKnown) {
        normalizeMsSum += normTotalMs;
        if (!countsKnown || operations > 0 || normTotalMs > 0) {
          normalizeTotals.push(normTotalMs);
        }
      }
    } else if (row.name === "fetch_stock_server_error") {
      fetchStockErrors += 1;
    }
  }

  const visionRerankRatePct = visionEligibleRuns > 0
    ? round1((visionRerankUsedCount / visionEligibleRuns) * 100)
    : null;
  const dedupeRatio = availableAssetTotal > 0 ? Math.round((distinctAssetTotal / availableAssetTotal) * 1000) / 1000 : null;
  const normalizeAttempts = normalizeRanCount + normalizeFailedCount;

  return {
    subtitleSync: {
      acousticTotal,
      acousticApplied,
      acousticAligned,
      acousticFailed,
      acousticTimeout,
      acousticDisagreementSampleCount: acousticMedians.length,
      acousticDisagreementMaxSampleCount: acousticMaxes.length,
      acousticDisagreementMedianMs: median(acousticMedians),
      acousticDisagreementMaxMs: acousticMaxes.length > 0 ? Math.round(Math.max(...acousticMaxes)) : null,
      verificationTotal,
      verificationAligned,
      verificationTimeout,
      verificationFailed,
      verificationDeltaSampleCount: verifyMedians.length,
      verificationMaxDeltaSampleCount: verifyMaxes.length,
      evidenceKind: "clock_comparison_diagnostic",
      verificationMedianDeltaMs: median(verifyMedians),
      verificationMaxDeltaMs: verifyMaxes.length > 0 ? Math.round(Math.max(...verifyMaxes)) : null,
      qualityReportTotal,
      qualityReportCounts,
    },
    brollTelemetry: {
      fetchStockRuns,
      fetchStockErrors,
      visionRerankUsedCount,
      visionRerankFailedCount,
      visionRerankRatePct,
      visionRerankEligibleRuns: visionEligibleRuns,
      availableAssetTotal,
      distinctAssetTotal,
      dedupeRatio,
      noCandidateKeywordsTotal,
      forcedFallbackTotal,
      normalizeSampleCount: normalizeTotals.length,
      normalizeEvidenceComplete,
      normalizeP50Ms: percentile(normalizeTotals, 50),
      normalizeP95Ms: percentile(normalizeTotals, 95),
      normalizeAvgMs: normalizeEvidenceComplete && normalizeAttempts > 0
        ? Math.round(normalizeMsSum / normalizeAttempts) : null,
      normalizeRanCount,
      normalizeSkippedCount,
      normalizeFailedCount,
    },
  };
}

// ── Layer 2: Deterministic Thai Typography, Headline, Sync & B-Roll Linter ───

const THAI_CHAR_RE = /[\u0E00-\u0E7F]/u;
// Combining marks / above-below vowels / tone marks / sara am / thanthakhat
const LEADING_ORPHAN_THAI_MARK_RE = /(?:^|[\n\r\t ])[\u0E31\u0E33-\u0E3A\u0E47-\u0E4E]/u;
// Thai preposed leading vowels (เ แ โ ใ ไ) stranded at the end of a line/card or before space
const TRAILING_ORPHAN_THAI_LEADING_VOWEL_RE = /[\u0E40-\u0E44](?=$|[\n\r\t ])/u;
// Spacing anomalies: double spaces, stray space before Thai combining mark, space right after preposed vowel
const DOUBLE_SPACE_RE = /[ \t\u00A0]{2,}/;
const SPACE_BEFORE_THAI_MARK_RE = /[ \t\u00A0]+[\u0E31\u0E33-\u0E3A\u0E47-\u0E4E]/u;
const SPACE_AFTER_LEADING_VOWEL_RE = /[\u0E40-\u0E44][ \t\u00A0]+/u;
// Stray Markdown / raw formatting artifacts
const MARKDOWN_BOLD_UNDERLINE_RE = /\*\*|__/;
const MARKDOWN_HEADING_RE = /(?:^|\n)\s*#{1,6}(?:\s|$)|(?:^|\s)#{2,6}\S/;
const MARKDOWN_BACKTICK_RE = /`/;
const RAW_ELLIPSIS_ARTIFACT_RE = /\.{3,}/;

const THAI_WORD_SEGMENTER = new Intl.Segmenter("th", { granularity: "word" });

interface NormalizedCard {
  text: string;
  startMs: number;
  endMs: number;
  size: number;
  topPercent?: number;
  isHighlight: boolean;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function extractCardsFromConfig(
  config: Record<string, unknown>,
  fps: number,
  defaultSize: number,
): { cards: NormalizedCard[]; complete: boolean } {
  const rawList = Array.isArray(config.keywordPopups)
    ? config.keywordPopups
    : Array.isArray(config.captions)
      ? config.captions
      : [];

  const cards: NormalizedCard[] = [];
  let complete = Array.isArray(config.keywordPopups) || Array.isArray(config.captions);
  for (const item of rawList) {
    const rec = asRecord(item);
    if (!rec || typeof rec.text !== "string") {
      complete = false;
      continue;
    }

    let startMs: number | null = null;
    let endMs: number | null = null;

    const rawStartMs = toFiniteNumber(rec.startMs);
    const rawEndMs = toFiniteNumber(rec.endMs);
    if (rawStartMs !== null && rawEndMs !== null) {
      startMs = Math.round(rawStartMs);
      endMs = Math.round(rawEndMs);
    } else {
      const startFrame = toFiniteNumber(rec.start);
      const endFrame = toFiniteNumber(rec.end);
      if (startFrame !== null && endFrame !== null) {
        startMs = Math.round((startFrame / fps) * 1000);
        endMs = Math.round((endFrame / fps) * 1000);
      }
    }

    if (startMs === null || endMs === null) {
      complete = false;
      continue;
    }
    if (!rec.text.trim() || startMs < 0 || endMs <= startMs) complete = false;
    const size = toFiniteNumber(rec.size) ?? defaultSize;
    const topPercent = toFiniteNumber(rec.topPercent) ?? undefined;
    cards.push({
      text: rec.text,
      startMs,
      endMs,
      size: size > 0 ? size : defaultSize,
      topPercent,
      isHighlight: rec.isHighlight === true,
    });
  }
  return { cards, complete };
}

function segmentThaiAwareTokens(line: string): string[] {
  const spans = loanwordSpans(line);
  const rawSegments = [...THAI_WORD_SEGMENTER.segment(line)];
  if (spans.length === 0) {
    return rawSegments.map((s) => s.segment);
  }
  const merged: string[] = [];
  let cursor = 0;
  for (const span of spans) {
    if (span.start > cursor) {
      for (const s of THAI_WORD_SEGMENTER.segment(line.slice(cursor, span.start))) {
        merged.push(s.segment);
      }
    }
    merged.push(line.slice(span.start, span.end));
    cursor = span.end;
  }
  if (cursor < line.length) {
    for (const s of THAI_WORD_SEGMENTER.segment(line.slice(cursor))) {
      merged.push(s.segment);
    }
  }
  return merged;
}

function simulateWrappedLines(text: string, maxCharsPerLine: number): string[] {
  const explicitLines = text.replace(/\r\n?/g, "\n").split("\n");
  const out: string[] = [];

  for (const rawLine of explicitLines) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;
    if (baseGraphemeCount(trimmed) <= maxCharsPerLine) {
      out.push(trimmed);
      continue;
    }
    const tokens = segmentThaiAwareTokens(trimmed);
    let current = "";
    for (const token of tokens) {
      if (!current) {
        current = token.trimStart();
        continue;
      }
      const next = current + token;
      if (baseGraphemeCount(next.trim()) <= maxCharsPerLine) {
        current = next;
      } else {
        if (current.trim()) out.push(current.trim());
        current = token.trimStart();
      }
    }
    if (current.trim()) out.push(current.trim());
  }

  return out;
}

function hasThaiWidowBottomLine(text: string, maxCharsPerLine: number): boolean {
  if (!THAI_CHAR_RE.test(text)) return false;
  const wrapped = simulateWrappedLines(text, maxCharsPerLine);
  if (wrapped.length < 2) return false;
  const lastLine = wrapped[wrapped.length - 1].trim();
  const prevLine = wrapped[wrapped.length - 2].trim();
  if (!lastLine || !THAI_CHAR_RE.test(lastLine)) return false;

  const lastBase = baseGraphemeCount(lastLine);
  const prevBase = baseGraphemeCount(prevLine);
  const wordLikeSegments = [...THAI_WORD_SEGMENTER.segment(lastLine)].filter(
    (s) => (s as { isWordLike?: boolean }).isWordLike,
  );
  // Single-syllable / tiny widow bottom line (<= 3 base graphemes, or 1 short Thai token <= 4 base graphemes)
  // dangling under a substantially longer preceding line.
  return prevBase >= 6 && (lastBase <= 3 || (wordLikeSegments.length <= 1 && lastBase <= 4));
}

function hasMarkdownLeakage(text: string): boolean {
  return (
    MARKDOWN_BOLD_UNDERLINE_RE.test(text)
    || MARKDOWN_HEADING_RE.test(text)
    || MARKDOWN_BACKTICK_RE.test(text)
    || RAW_ELLIPSIS_ARTIFACT_RE.test(text)
  );
}

function normalizeBrollAssetKey(src: string): string {
  const trimmed = src.trim();
  if (!trimmed) return "";
  try {
    const parsed = new URL(trimmed, "https://hero.local");
    return `${parsed.hostname}${parsed.pathname}`.toLowerCase();
  } catch {
    return trimmed.split("?")[0].toLowerCase();
  }
}

/**
 * B-roll shot length that counts as on target for a pacing. A fast Style Pack cuts more often
 * on purpose (cadence x0.7, never below the product's 2 s floor) and a slow one holds longer
 * (x1.6), so each pacing only widens the side of the normal 2.5-4.5 s target it moves towards.
 */
export function brollPacingRangeSec(
  pacing: PacingLevel | null | undefined,
): { minSec: number; maxSec: number } {
  const multiplier = pacing ? PACING_CADENCE_MULTIPLIER[pacing] : 1;
  const scaled = (sec: number) => Math.round(sec * multiplier * 100) / 100;
  return {
    minSec: multiplier < 1
      ? Math.max(BROLL_CADENCE_FLOOR_SEC, scaled(BROLL_PACING_MIN_SEC))
      : BROLL_PACING_MIN_SEC,
    maxSec: multiplier > 1
      ? Math.min(BROLL_CADENCE_CEILING_SEC, scaled(BROLL_PACING_MAX_SEC))
      : BROLL_PACING_MAX_SEC,
  };
}

export function lintClipSample(sample: ClipAuditSample): ClipLintResult {
  const clipAnonId = anonymizeId(sample.rawId, "clip");
  const config = sample.renderConfig ?? {};
  const fps = typeof sample.fps === "number" && Number.isFinite(sample.fps) && sample.fps > 0 ? sample.fps : 30;
  const defaultSize =
    typeof sample.subtitleSize === "number" && Number.isFinite(sample.subtitleSize) && sample.subtitleSize > 0
      ? sample.subtitleSize
      : DEFAULT_CARD_SUBTITLE_SIZE;
  const cardMode = sample.subtitleCardMode ?? "sentence";
  const defects: ClipLintDefect[] = [];

  const { cards, complete: cardsKnown } = extractCardsFromConfig(config, fps, defaultSize);

  // ── 1. Subtitle Typography, Markdown & Pacing Checks ───────────────────────
  for (let i = 0; i < cards.length; i += 1) {
    const card = cards[i];
    const text = card.text;
    const maxLineChars = maxCardCharsFor(card.size);
    const allowedLines = cardLineCount(cardMode);

    // 1a. Orphan leading/trailing Thai tone marks or vowels
    if (LEADING_ORPHAN_THAI_MARK_RE.test(text) || TRAILING_ORPHAN_THAI_LEADING_VOWEL_RE.test(text)) {
      defects.push({
        code: "thai_orphan_mark",
        severity: "high",
        pillar: "thaiTypography",
        index: i,
        detail: "orphan Thai tone mark or vowel at card/line boundary",
      });
    }

    // 1b. Spacing anomalies
    if (
      DOUBLE_SPACE_RE.test(text)
      || SPACE_BEFORE_THAI_MARK_RE.test(text)
      || SPACE_AFTER_LEADING_VOWEL_RE.test(text)
    ) {
      defects.push({
        code: "thai_spacing_anomaly",
        severity: "low",
        pillar: "thaiTypography",
        index: i,
        detail: "double space or stray space adjacent to Thai vowel/tone mark",
      });
    }

    // 1c. Card line budget overflow (using src/lib/card-line-budget.ts)
    const explicitLines = text
      .replace(/\r\n?/g, "\n")
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean);
    if (!fitsCardLineBudget(text, cardMode, card.size) || explicitLines.length > allowedLines) {
      defects.push({
        code: "card_exceeds_line_budget",
        severity: "medium",
        pillar: "thaiTypography",
        index: i,
        metric: baseGraphemeCount(text.replace(/\s+/gu, " ").trim()),
        detail: `card exceeds ${allowedLines}-line budget (max ${allowedLines * maxLineChars} base graphemes)`,
      });
    }

    // 1d. Single-syllable widow bottom line
    if (hasThaiWidowBottomLine(text, maxLineChars)) {
      defects.push({
        code: "thai_widow_line",
        severity: "low",
        pillar: "thaiTypography",
        index: i,
        detail: "single-syllable Thai widow on bottom line",
      });
    }

    // 1e. Stray Markdown / formatting leakage
    if (hasMarkdownLeakage(text)) {
      defects.push({
        code: "markdown_leakage",
        severity: "medium",
        pillar: "thaiTypography",
        index: i,
        detail: "stray markdown or raw ellipsis artifact in subtitle card",
      });
    }

    // 1f. Card pacing (flash / stale hold / overlap)
    const durationMs = card.endMs - card.startMs;
    if (durationMs < CARD_FLASH_MIN_MS) {
      defects.push({
        code: "card_flash",
        severity: "medium",
        pillar: "thaiTypography",
        index: i,
        metric: durationMs,
        detail: `flash card duration ${durationMs}ms (<${CARD_FLASH_MIN_MS}ms)`,
      });
    } else if (durationMs > CARD_STALE_HOLD_MAX_MS) {
      defects.push({
        code: "card_stale_hold",
        severity: "low",
        pillar: "thaiTypography",
        index: i,
        metric: durationMs,
        detail: `stale card hold ${durationMs}ms (>${CARD_STALE_HOLD_MAX_MS}ms)`,
      });
    }

    if (i > 0) {
      const prev = cards[i - 1];
      if (card.startMs < prev.endMs) {
        defects.push({
          code: "card_overlap",
          severity: "high",
          pillar: "audioBgmSubSync",
          index: i,
          metric: prev.endMs - card.startMs,
          detail: `card overlaps previous card by ${prev.endMs - card.startMs}ms`,
        });
      }
    }
  }

  // ── 2. Subtitle-to-Audio & BGM Sync Checks ─────────────────────────────────
  // HERO-155: `buildV2BurnConfig` folds `tailHoldFrames` (up to 90f = 3.0s intentional
  // outro hold where subtitles never show; see `src/remotion/types.ts`) into
  // `durationInFrames`. Subtract `tailHoldFrames` when deriving speech duration so
  // intentional outro holds do not false-positive as `subtitle_audio_drift`, while
  // genuine >1.5s early subtitle truncation against speech duration is still caught.
  const durationInFrames = toFiniteNumber(config.durationInFrames);
  const rawTailHoldFrames = toFiniteNumber(config.tailHoldFrames);
  const tailHoldFrames = rawTailHoldFrames !== null && rawTailHoldFrames > 0
    ? Math.round(rawTailHoldFrames)
    : 0;
  const speechDurationFrames =
    durationInFrames !== null && durationInFrames > 0
      ? Math.max(1, durationInFrames - tailHoldFrames)
      : null;
  const speechFramesMs =
    speechDurationFrames !== null ? Math.round((speechDurationFrames / fps) * 1000) : null;
  const derivedAudioMs =
    typeof sample.audioDurationMs === "number" && Number.isFinite(sample.audioDurationMs) && sample.audioDurationMs > 0
      ? tailHoldFrames > 0 && speechFramesMs !== null
        ? Math.min(sample.audioDurationMs, speechFramesMs)
        : sample.audioDurationMs
      : speechFramesMs;

  const earlyGapMs = derivedAudioMs !== null && cards.length > 0
    ? Math.round(derivedAudioMs - Math.max(...cards.map(c => c.endMs))) : null;
  const durationComparisonKnown = cards.length === 0 || earlyGapMs !== null;
  if (earlyGapMs !== null && earlyGapMs > SUBTITLE_AUDIO_DRIFT_MAX_MS) {
    defects.push({
      code: "subtitle_audio_drift",
      severity: "high",
      pillar: "audioBgmSubSync",
      metric: earlyGapMs,
      detail: `subtitles end ${earlyGapMs}ms before audio end (>${SUBTITLE_AUDIO_DRIFT_MAX_MS}ms)`,
    });
  }

  const bgmFile = typeof config.bgmFile === "string" ? config.bgmFile.trim() : "";
  const bgmVolume = toFiniteNumber(config.bgmVolume);
  const bgmActive = bgmFile.length > 0 && bgmVolume !== 0;
  const rawDuckSegments = Array.isArray(config.bgmDuckSegments) ? config.bgmDuckSegments : [];
  const bgmDuckSegments = rawDuckSegments.filter(item => {
    const segment = asRecord(item);
    const start = toFiniteNumber(segment?.startMs);
    const end = toFiniteNumber(segment?.endMs);
    return start !== null && start >= 0 && end !== null && end > start;
  });
  const duckingKnown = Array.isArray(config.bgmDuckSegments) && bgmDuckSegments.length === rawDuckSegments.length;
  if (bgmActive && bgmDuckSegments.length === 0) {
    defects.push({
      code: "missing_bgm_duck_segments",
      severity: "medium",
      pillar: "audioBgmSubSync",
      detail: "bgmFile is configured without valid bgmDuckSegments",
    });
  }

  // ── 3. HeadlineHook Layout & Safety Checks ─────────────────────────────────
  const headlineHook = asRecord(config.headlineHook);
  const headlineText = typeof headlineHook?.headline === "string" ? headlineHook.headline.trim() : "";
  const subheadlineText = typeof headlineHook?.subheadline === "string" ? headlineHook.subheadline.trim() : "";
  const hasHeadlineHook = headlineHook?.enabled === true && headlineText.length > 0;

  if (hasHeadlineHook) {
    const headlineFlatChars = Array.from(headlineText.replace(/\r?\n/g, "")).length;
    if (headlineFlatChars > HEADLINE_MAX_CHARS_LINT) {
      defects.push({
        code: "headline_too_long",
        severity: "medium",
        pillar: "thaiTypography",
        metric: headlineFlatChars,
        detail: `headlineHook has ${headlineFlatChars} chars (>${HEADLINE_MAX_CHARS_LINT})`,
      });
    }

    const hookSizes = headlineHookFontSizes(
      headlineText,
      toFiniteNumber(headlineHook?.fontSize) ?? undefined,
      toFiniteNumber(headlineHook?.subheadlineFontSize) ?? undefined,
    );
    // Usable width on 1080px canvas with left/right: 6% (~950px); bold Kanit ~0.52em per base glyph.
    const headlineMaxLineChars = Math.max(8, Math.floor(950 / (hookSizes.headline * 0.52)));
    const wrappedHeadlineLines = simulateWrappedLines(headlineText, headlineMaxLineChars);
    if (wrappedHeadlineLines.length > HEADLINE_MAX_WRAPPED_LINES) {
      defects.push({
        code: "headline_exceeds_two_lines",
        severity: "medium",
        pillar: "thaiTypography",
        metric: wrappedHeadlineLines.length,
        detail: `headlineHook wraps to ${wrappedHeadlineLines.length} lines (>${HEADLINE_MAX_WRAPPED_LINES})`,
      });
    }

    if (hasMarkdownLeakage(headlineText) || (subheadlineText && hasMarkdownLeakage(subheadlineText))) {
      defects.push({
        code: "markdown_leakage",
        severity: "medium",
        pillar: "thaiTypography",
        detail: "stray markdown or raw ellipsis artifact in headlineHook",
      });
    }

    const topPercent = toFiniteNumber(headlineHook?.topPercent) ?? 20;
    const minSafeCenter = HEADLINE_HOOK_SAFE_AREA_PERCENT + HEADLINE_HOOK_HALF_HEIGHT_PERCENT; // 13%
    const maxSafeCenter = 100 - minSafeCenter; // 87%
    const subPos = sample.subtitleVerticalPos ?? cards[0]?.topPercent ?? 82;
    const minSubSeparation = HEADLINE_HOOK_HALF_HEIGHT_PERCENT + SUBTITLE_BAND_HALF_HEIGHT_PERCENT; // 19%

    if (topPercent < minSafeCenter || topPercent > maxSafeCenter) {
      defects.push({
        code: "headline_safe_zone_overlap",
        severity: "medium",
        pillar: "thaiTypography",
        metric: topPercent,
        detail: `headlineHook topPercent=${topPercent}% enters unsafe edge zone (<${minSafeCenter}% or >${maxSafeCenter}%)`,
      });
    } else if (
      Math.abs(topPercent - subPos) < minSubSeparation
      // The renderer keeps every subtitle card this close to the headline hidden until the
      // headline ends (`coordinateSubtitlePopups`), so only a card it leaves on screen can overlap.
      && Math.abs(topPercent - subPos) >= HEADLINE_SUBTITLE_COLLISION_PERCENT
    ) {
      defects.push({
        code: "headline_safe_zone_overlap",
        severity: "medium",
        pillar: "thaiTypography",
        metric: Math.round(Math.abs(topPercent - subPos)),
        detail: `headlineHook (top=${topPercent}%) overlaps subtitle band (pos=${subPos}%)`,
      });
    }
  }

  // ── 4. B-Roll Metadata & Pacing Checks ─────────────────────────────────────
  const rawBgVideos = Array.isArray(config.bgVideos) ? config.bgVideos : [];
  const visibleBroll = rawBgVideos
    .map(asRecord)
    .filter((seg): seg is Record<string, unknown> => seg !== null && seg.brollEnabled !== false);
  let brollStructureKnown = Array.isArray(config.bgVideos) && rawBgVideos.every(item => asRecord(item) !== null);
  let brollRelevanceKnown = true;

  const seenAssetSlices = new Map<string, Array<{ start: number; end: number }>>();
  const duplicateAssets = new Set<string>();
  const brollDurationsSec: number[] = [];
  let hasMotionBroll = false;
  const pacingRange = brollPacingRangeSec(
    isActiveStylePackId(sample.templateId) ? stylePack(sample.templateId).pacing : null,
  );

  for (let i = 0; i < visibleBroll.length; i += 1) {
    const seg = visibleBroll[i];
    const src = typeof seg.src === "string" ? seg.src : "";
    const provider = typeof seg.provider === "string" ? seg.provider : "";
    const isTimelineAligned = seg.timelineAligned === true;
    const isMotionSegment =
      provider === "motion" || src.startsWith("motion://") || asRecord(seg.motionTemplate) !== null;
    // Live rendered procedural Motion B-Roll beats carry `provider === "motion"` or a normalized
    // `motionTemplate` config and have no stock-ranker `relevanceScore`. Bare `motion://fixture`
    // placeholders without either field stay strict so synthetic missing-relevance fixtures fail.
    const isLiveProceduralMotion =
      isMotionSegment && (provider === "motion" || asRecord(seg.motionTemplate) !== null);

    if (isMotionSegment) {
      hasMotionBroll = true;
    }

    const isCustomerUploadedBroll = provider === "upload" || src.includes("broll-upload-");
    const isAiGeneratedBroll = provider === "runpod" || provider === "kie-ai";
    const selectionReason = typeof seg.selectionReason === "string" ? seg.selectionReason : "";
    // Auto Mix Ken Burns photo fallbacks (Unsplash 3B / Wikimedia 4B / Flickr 5B / NASA 6B /
    // Met 7B / Pexels Photo 8B / Pixabay Photo 9B) bypass the stock-video lexical/vision ranker,
    // so they never receive a stock-video `relevanceScore`.
    const isPhotoFallbackBroll =
      selectionReason.startsWith("auto-mix-photo:")
      || provider === "unsplash"
      || provider === "wikimedia"
      || provider === "flickr"
      || provider === "nasa"
      || provider === "met"
      || /[/_-][3-9]00000\d{4}\.mp4(?:[?#]|$)/i.test(src);
    // HERO-217: Manual per-window stock picks (`POST /api/videos/broll-window/select`,
    // saved as `stock-<userId>-window-(pexels|pixabay)-<sha1>.mp4`) are chosen directly by
    // the creator and bypass the automated stock-video ranker, so they carry no ranker
    // `relevanceScore` (matching `broll-upload-` and `auto-mix-photo:`).
    const isManualWindowStockPick =
      selectionReason === "manual-window-select"
      || /\/stock-[^/]+-window-(?:pexels|pixabay)-[0-9a-f]+\.mp4(?:[?#]|$)/i.test(src);
    const relevanceApplicable =
      !isTimelineAligned
      && !isCustomerUploadedBroll
      && !isAiGeneratedBroll
      && !isLiveProceduralMotion
      && !isPhotoFallbackBroll
      && !isManualWindowStockPick;

    // 4a. Low relevanceScore (applies to stock search segments; customer uploads, timeline-aligned
    //     presenter cutaways, and prompt-generated AI stills have no stock ranker score)
    const relevanceScore = toFiniteNumber(seg.relevanceScore);
    if (relevanceApplicable) {
      brollRelevanceKnown &&= relevanceScore !== null;
    }
    const lowRelevanceThreshold = brollLowRelevanceThreshold(provider);
    if (relevanceScore !== null && relevanceScore < lowRelevanceThreshold) {
      defects.push({
        code: "broll_low_relevance",
        severity: "medium",
        pillar: "brollQuality",
        index: i,
        metric: relevanceScore,
        detail: `B-roll segment relevanceScore=${relevanceScore} (<${lowRelevanceThreshold})`,
      });
    }

    // 4b. Repeated asset URLs/IDs (skip timelineAligned presenter cutaways, procedural
    //     motion:// beats which render unique per-beat content, customer-uploaded B-roll
    //     which the user intentionally assigns across external windows, and non-overlapping
    //     clipOffset slices of the same multi-second footage).
    const startSec = toFiniteNumber(seg.start);
    const endSec = toFiniteNumber(seg.end);
    brollStructureKnown &&= src.trim().length > 0 && startSec !== null && startSec >= 0
      && endSec !== null && endSec > startSec;
    const segDurSec = startSec !== null && endSec !== null && endSec > startSec ? endSec - startSec : 0;
    if (!isTimelineAligned && !isMotionSegment && !isCustomerUploadedBroll && src) {
      const assetKey = normalizeBrollAssetKey(src);
      if (assetKey) {
        const clipOffset = Math.max(0, toFiniteNumber(seg.clipOffset) ?? 0);
        const sliceStart = clipOffset;
        const sliceEnd = clipOffset + Math.max(0.05, segDurSec);
        const priorSlices = seenAssetSlices.get(assetKey);
        if (priorSlices) {
          const overlapsPriorSlice = priorSlices.some(
            (prior) => sliceStart < prior.end - 0.05 && sliceEnd > prior.start + 0.05,
          );
          if (overlapsPriorSlice && !duplicateAssets.has(assetKey)) {
            duplicateAssets.add(assetKey);
            defects.push({
              code: "broll_repeated_asset",
              severity: "medium",
              pillar: "brollQuality",
              index: i,
              detail: "repeated B-roll asset detected across segments",
            });
          }
          priorSlices.push({ start: sliceStart, end: sliceEnd });
        } else {
          seenAssetSlices.set(assetKey, [{ start: sliceStart, end: sliceEnd }]);
        }
      }
    }

    // 4c. Pacing outside the shot target of the clip's Style Pack pacing (2.5–4.5s by default).
    // Skip timeline-aligned presenter windows and customer-uploaded B-roll clips (which
    // `isProtectedBrollSegment` intentionally leaves untouched at the customer's chosen length).
    if (startSec !== null && endSec !== null && endSec > startSec && !isTimelineAligned && !isCustomerUploadedBroll) {
      const durSec = Math.round((endSec - startSec) * 100) / 100;
      // HERO-173: a still rendered as several shots says how many on its scene, and the
      // renderer spaces them evenly, so that many shots are what the viewer sees. The scene
      // config can be saved from the customer's browser, so a mark beyond what the renderer
      // can produce is not believed.
      const markedShots = seg.stillShotCount;
      const shotCount = typeof markedShots === "number"
        && Number.isInteger(markedShots)
        && markedShots >= 2
        && markedShots <= HERO_AI_BROLL_MAX_STILL_SHOTS
        ? markedShots
        : 1;
      const shotSec = Math.round((durSec / shotCount) * 100) / 100;
      // HERO-214: When the entire clip is shorter than `pacingRange.minSec` (e.g. a 2.07s–2.2s
      // hook/test clip) and a single B-roll segment covers the whole clip, a shot cannot
      // physically reach `pacingRange.minSec`. Do not emit a false-positive `< minSec` defect
      // (multi-segment rapid flashes on short clips and any `> maxSec` still flag normally).
      const clipDurationSec = durationInFrames !== null && durationInFrames > 0
        ? durationInFrames / fps
        : null;
      const singleFullShortClip =
        visibleBroll.length === 1
        && shotCount === 1
        && clipDurationSec !== null
        && clipDurationSec < pacingRange.minSec
        && shotSec >= Math.max(0.1, clipDurationSec - 0.15);
      for (let shot = 0; shot < shotCount; shot++) {
        brollDurationsSec.push(shotSec);
        if ((shotSec < pacingRange.minSec && !singleFullShortClip) || shotSec > pacingRange.maxSec) {
          defects.push({
            code: "broll_pacing_out_of_range",
            severity: "low",
            pillar: "brollQuality",
            index: i,
            metric: shotSec,
            detail: `B-roll shot duration ${shotSec}s outside ${pacingRange.minSec}-${pacingRange.maxSec}s target`,
          });
        }
      }
    }
  }

  // ── 5. Smart Viral Polish Adoption Flags ───────────────────────────────────
  const hasKeywordHighlight =
    config.subtitleHighlightKeywords === true || cards.some((c) => c.isHighlight);
  const hasStatCards = config.subtitleStatCards === true;
  const sfxMode = typeof config.sfxMode === "string" ? config.sfxMode.toLowerCase() : "";
  const sfxCues = Array.isArray(config.sfxCues) ? config.sfxCues : [];
  const hasSubtleSfx = (sfxMode !== "" && sfxMode !== "off" && sfxMode !== "none") || sfxCues.length > 0;

  const avgBrollShotSec =
    brollDurationsSec.length > 0
      ? Math.round((brollDurationsSec.reduce((a, b) => a + b, 0) / brollDurationsSec.length) * 100) / 100
      : null;

  // Missing fields are not renderer defaults: this may be a partial snapshot.
  // Explicit empty arrays / disabled features are observed absence, not missing data.
  const headlineKnown = config.headlineHook === null || headlineHook?.enabled === false || hasHeadlineHook;
  const bgmKnown = bgmVolume === 0 || config.bgmFile === null || typeof config.bgmFile === "string";
  // HERO-210: Valid preview-only RENDER jobs (cards=0, no BURN yet) intentionally strip
  // `shortConfig.headlineHook` so fast-broll stays eligible. Keep `featureEvidence.headlineHook`
  // false so HeadlineHook adoption denominators stay honest (HERO-207), without failing
  // `evidence.thaiTypography` on clips that have no burned captions yet.
  const previewOnlyNoTypography = sample.previewOnly === true && cards.length === 0 && !hasHeadlineHook;
  const evidence = {
    audioBgmSubSync: cardsKnown && durationComparisonKnown && bgmKnown && (!bgmActive || duckingKnown),
    thaiTypography: cardsKnown && (headlineKnown || previewOnlyNoTypography),
    brollQuality: brollStructureKnown && brollRelevanceKnown,
  };
  const featureEvidence = {
    headlineHook: headlineKnown,
    keywordHighlight: typeof config.subtitleHighlightKeywords === "boolean" || hasKeywordHighlight,
    statCards: typeof config.subtitleStatCards === "boolean",
    motionBroll: brollStructureKnown,
    subtleSfx: typeof config.sfxMode === "string" || Array.isArray(config.sfxCues),
  };

  return {
    clipAnonId,
    evidence,
    featureEvidence,
    cardCount: cards.length,
    brollSegmentCount: visibleBroll.length,
    hasHeadlineHook,
    hasKeywordHighlight,
    hasStatCards,
    hasMotionBroll,
    hasSubtleSfx,
    avgBrollShotSec,
    defects,
  };
}

// ── Sanitized Generic Loanword / Compound Candidate Extraction ───────────────

// Single Thai consonant + optional vowel/mark (e.g. broken transliteration syllables like
// "รี", "ก", "ค", "สิ"). Thanthakhat (์, U+0E4C) is intentionally NOT matched unconditionally
// here — it is checked separately with an explicit length cap (<= 3 chars) so complete Thai
// dictionary words like "แพทย์" or "รถยนต์" never flag adjacent phrases.
const THAI_SHORT_FRAGMENT_RE = /^[\u0E01-\u0E2E][\u0E30-\u0E4E]?$/u;
const COMMON_THAI_STOPWORDS = new Set([
  "ที่", "ไม่", "ได้", "ใน", "ของ", "จะ", "และ", "การ", "ความ", "มี", "ให้",
  "เป็น", "กับ", "ก็", "ว่า", "แต่", "นี้", "นั้น", "ต้อง", "กัน", "อยู่",
  "แล้ว", "ยัง", "ครับ", "ค่ะ", "คะ", "นะ", "เลย", "ด้วย", "จาก", "ถึง",
  "เพื่อ", "เพราะ", "ถ้า", "หรือ", "คือ", "ซึ่ง", "โดย", "ตาม", "ทั้ง",
  "แค่", "เพียง", "กว่า", "อย่าง", "เมื่อ", "จน", "จึง", "สำหรับ", "เกี่ยวกับ",
]);
// Everyday standalone 2-codepoint Thai verbs/nouns that match THAI_SHORT_FRAGMENT_RE
// (1 consonant + 1 vowel) and must not flag ordinary multi-word phrases as broken words.
const COMMON_SHORT_THAI_WORDS = new Set([
  "มา", "ทำ", "นำ", "ดู", "ดี", "รอ", "ขอ", "หา", "พา", "ทา", "จำ", "พอ",
  "ยา", "สี", "ปี", "คำ", "ตา", "หู", "ขา", "ผู้", "ที", "ตี",
  "ค่า", "คู่", "ท่า", "กี่", "สี่", "ห้า", "นี่", "พ่อ", "แม่", "พี่", "น้า", "ป้า", "ช้า",
]);

function buildKnownLoanwordSet(store?: LoanwordStore | null): Set<string> {
  const known = new Set<string>([
    ...THAI_LOANWORDS,
    ...THAI_COMPOUNDS,
    ...getActiveLoanwords(),
    ...getActiveCompounds(),
  ]);
  if (store) {
    for (const w of store.words ?? []) known.add(w);
    for (const w of store.compounds ?? []) known.add(w);
    for (const w of store.pendingCompounds ?? []) known.add(w);
    for (const w of store.denylist ?? []) known.add(w);
  }
  return known;
}

/**
 * HERO-199: Active terms that protect Thai runs from ICU splitting in production
 * (static seeds + runtime active sets + live LoanwordStore words/compounds, minus denylist).
 * Kept pure so the audit never mutates module-level loanword/compound globals.
 */
function buildProtectedLoanwordTerms(store?: LoanwordStore | null): Set<string> {
  const deny = new Set<string>(store?.denylist ?? []);
  const terms = new Set<string>();
  const addAll = (items: Iterable<string> | undefined) => {
    if (!items) return;
    for (const w of items) {
      if (typeof w === "string" && w.length > 0 && !deny.has(w)) terms.add(w);
    }
  };
  addAll(THAI_LOANWORDS);
  addAll(THAI_COMPOUNDS);
  addAll(getActiveLoanwords());
  addAll(getActiveCompounds());
  if (store) {
    addAll(store.words);
    addAll(store.compounds);
  }
  return terms;
}

function segmentThaiWithProtectedSpans(
  span: string,
  protectedTerms: ReadonlySet<string>,
): Array<{ text: string; protected: boolean }> {
  const protectedSpans = loanwordSpansForTerms(span, protectedTerms);
  const raw = [...THAI_WORD_SEGMENTER.segment(span)]
    .filter((s) => s.segment.length > 0)
    .map((s) => ({ text: s.segment, start: s.index, end: s.index + s.segment.length }));
  if (protectedSpans.length === 0) {
    return raw.map((tok) => ({ text: tok.text, protected: false }));
  }

  const out: Array<{ text: string; protected: boolean }> = [];
  let i = 0;
  while (i < raw.length) {
    const tok = raw[i]!;
    const hit = protectedSpans.find((sp) => tok.end > sp.start && tok.start < sp.end);
    if (hit) {
      let j = i;
      let groupStart = Math.min(tok.start, hit.start);
      let groupEnd = Math.max(tok.end, hit.end);
      while (j + 1 < raw.length && raw[j + 1]!.start < groupEnd) {
        j += 1;
        groupEnd = Math.max(groupEnd, raw[j]!.end);
        // Chain adjacent protected spans if this ICU token bridges into another protected span.
        const nextHit = protectedSpans.find((sp) => raw[j]!.end > sp.start && raw[j]!.start < sp.end);
        if (nextHit) {
          groupStart = Math.min(groupStart, nextHit.start);
          groupEnd = Math.max(groupEnd, nextHit.end);
        }
      }
      out.push({ text: span.slice(groupStart, groupEnd), protected: true });
      i = j + 1;
    } else {
      out.push({ text: tok.text, protected: false });
      i += 1;
    }
  }
  return out;
}

function isSafeGenericCandidate(
  candidate: string,
  precedingContext: string,
  known: Set<string>,
): boolean {
  const trimmed = candidate.trim();
  if (!trimmed) return false;
  if (/\s/.test(trimmed)) return false; // never emit multi-word phrases
  const cpLen = Array.from(trimmed).length;
  if (cpLen < 3 || cpLen > 20) return false;
  if (known.has(trimmed)) return false;
  if (/\d{3,}/.test(trimmed) || /^\d+$/.test(trimmed)) return false;
  if (containsPiiOrSensitivePattern(trimmed)) return false;
  if (THAI_HONORIFIC_BEFORE_RE.test(precedingContext)) return false;
  if (TITLECASE_PERSONAL_NAME_RE.test(trimmed)) return false;
  // Reject non-word symbols (only Thai + ASCII letters + hyphen allowed)
  if (!/^[ก-๙A-Za-z-]+$/u.test(trimmed)) return false;
  return true;
}

export function extractSanitizedLoanwordCandidates(
  samples: ClipAuditSample[],
  loanwordStore?: LoanwordStore | null,
  maxCandidates = 15,
): LoanwordCandidateSuggestion[] {
  const known = buildKnownLoanwordSet(loanwordStore);
  const protectedTerms = buildProtectedLoanwordTerms(loanwordStore);
  const hits = new Map<
    string,
    { fragments: string[]; occurrences: number; kind: "thai_loanword_or_compound" | "thai_english_compound" }
  >();

  for (const sample of samples) {
    const config = sample.renderConfig ?? {};
    const fps = sample.fps ?? 30;
    const { cards } = extractCardsFromConfig(config, fps, sample.subtitleSize ?? DEFAULT_CARD_SUBTITLE_SIZE);
    const texts: string[] = cards.map((c) => c.text);
    const hook = asRecord(config.headlineHook);
    if (hook?.enabled === true && typeof hook.headline === "string") {
      texts.push(hook.headline);
    }

    const seenInClip = new Set<string>();
    for (const rawText of texts) {
      // Strip URLs, emails, handles, phones, paths first so they can never be tokenized as candidates
      const scrubbed = redactSensitiveStrings(rawText);

      // Pattern 1: Thai/English mixed compounds (e.g., AIช่วยขาย / โบนัสVIP / คอนเทนต์AI / โปรโมชั่น2026 -> letters only)
      const mixedRe = /(?:[A-Za-z]{2,10}[ก-๙]{2,12}|[ก-๙]{2,12}[A-Za-z]{2,10})/gu;
      let mixedMatch: RegExpExecArray | null;
      while ((mixedMatch = mixedRe.exec(scrubbed)) !== null) {
        const word = mixedMatch[0];
        const before = scrubbed.slice(Math.max(0, mixedMatch.index - 16), mixedMatch.index);
        if (!isSafeGenericCandidate(word, before, known)) continue;
        // Skip English personal name glued to Thai (e.g. "Johnสมชาย" or TitleCase English prefix > 3 chars)
        const latinPart = word.match(/[A-Za-z]+/)?.[0] ?? "";
        if (TITLECASE_PERSONAL_NAME_RE.test(latinPart) && latinPart.length > 3) continue;
        const frags = [...THAI_WORD_SEGMENTER.segment(word)].map((s) => s.segment).filter(Boolean);
        if (frags.length < 2) continue;
        if (seenInClip.has(word)) continue;
        seenInClip.add(word);
        const existing = hits.get(word);
        if (existing) existing.occurrences += 1;
        else hits.set(word, { fragments: frags, occurrences: 1, kind: "thai_english_compound" });
      }

      // Pattern 2: Pure Thai spans that ICU splits with short/broken/thanthakhat fragments.
      // Match the entire continuous Thai run (no upper bound) so long Thai phrases are never
      // sliced arbitrarily mid-word before Intl.Segmenter runs.
      const thaiSpanRe = /[ก-๙]{4,}/gu;
      let thaiMatch: RegExpExecArray | null;
      while ((thaiMatch = thaiSpanRe.exec(scrubbed)) !== null) {
        const span = thaiMatch[0];
        const before = scrubbed.slice(Math.max(0, thaiMatch.index - 16), thaiMatch.index);
        if (THAI_HONORIFIC_BEFORE_RE.test(before)) continue;

        const mergedTokens = segmentThaiWithProtectedSpans(span, protectedTerms);
        if (mergedTokens.length < 2) continue;

        // Look for adjacent 2-3 unprotected fragment windows that have broken transliteration/loanword signatures
        // (e.g. detached thanthakhat "ต์"/"ก์"/"ซ์" <= 3 chars, or 1-2 char non-stopword fragment).
        // Skip any window containing an already-protected loanword/compound so live LoanwordStore
        // entries like "บรรจุภัณฑ์" are never sliced across or paired with adjacent words.
        for (let i = 0; i < mergedTokens.length - 1; i += 1) {
          for (const winLen of [2, 3]) {
            if (i + winLen > mergedTokens.length) continue;
            const tokenSlice = mergedTokens.slice(i, i + winLen);
            if (tokenSlice.some((tok) => tok.protected)) continue;
            const slice = tokenSlice.map((tok) => tok.text);
            const joined = slice.join("");
            if (joined.length < 4 || joined.length > 18) continue;
            if (COMMON_THAI_STOPWORDS.has(slice[0]) || COMMON_THAI_STOPWORDS.has(slice[slice.length - 1])) {
              continue;
            }
            const hasBrokenSignal =
              slice.some(
                (f) =>
                  THAI_SHORT_FRAGMENT_RE.test(f)
                  && !COMMON_THAI_STOPWORDS.has(f)
                  && !COMMON_SHORT_THAI_WORDS.has(f),
              )
              || slice.some((f) => /[\u0E4C]/u.test(f) && Array.from(f).length <= 3);
            if (!hasBrokenSignal) continue;
            if (!isSafeGenericCandidate(joined, before, known)) continue;
            // Skip if already protected by active + store loanwordSpans
            const alreadyProtected = loanwordSpansForTerms(joined, protectedTerms).some(
              (sp) => sp.start === 0 && sp.end === joined.length,
            );
            if (alreadyProtected) continue;
            if (seenInClip.has(joined)) continue;
            seenInClip.add(joined);
            const existing = hits.get(joined);
            if (existing) existing.occurrences += 1;
            else hits.set(joined, { fragments: slice, occurrences: 1, kind: "thai_loanword_or_compound" });
          }
        }
      }
    }
  }

  // HERO-216: Collapse dominated pure-Thai sub-fragments (e.g. "คาวา", "วาโก" inside
  // "คาวาโก" / "วาโกเอะ" from the same broken multi-syllable loanword) so overlapping
  // 2/3-token windows of one word do not crowd out unrelated candidates. A shorter
  // term with strictly higher clip frequency is preserved.
  const allEntries = [...hits.entries()];
  const dedupedEntries = allEntries.filter(([cand, info]) => {
    if (info.kind !== "thai_loanword_or_compound") return true;
    return !allEntries.some(
      ([other, otherInfo]) =>
        other !== cand
        && otherInfo.kind === "thai_loanword_or_compound"
        && other.length > cand.length
        && otherInfo.occurrences >= info.occurrences
        && other.includes(cand),
    );
  });

  return dedupedEntries
    .sort((a, b) => b[1].occurrences - a[1].occurrences || a[0].localeCompare(b[0]))
    .slice(0, maxCandidates)
    .map(([candidate, info]) => ({
      candidate,
      fragments: info.fragments,
      occurrences: info.occurrences,
      kind: info.kind,
    }));
}

export function lintClipSamples(
  samples: ClipAuditSample[],
  loanwordStore?: LoanwordStore | null,
): Layer2LintSummary {
  const defectCounts = emptyDefectCounts();
  const affectedClipsByCode = emptyDefectCounts();
  const clipResults: ClipLintResult[] = [];

  let cleanClips = 0;
  let incompleteClips = 0;
  const evidenceSamples: Record<FeatureName, number> = { headlineHook: 0, keywordHighlight: 0, statCards: 0, motionBroll: 0, subtleSfx: 0 };
  let totalDefects = 0;
  let headlineHookCount = 0;
  let keywordHighlightCount = 0;
  let statCardsCount = 0;
  let motionBrollCount = 0;
  let subtleSfxCount = 0;

  for (const sample of samples) {
    const res = lintClipSample(sample);
    clipResults.push(res);

    const complete = res.evidence && Object.values(res.evidence).every(Boolean);
    if (!complete) incompleteClips += 1;
    for (const feature of Object.keys(evidenceSamples) as FeatureName[]) {
      if (res.featureEvidence?.[feature]) evidenceSamples[feature] += 1;
    }
    if (res.hasHeadlineHook && res.featureEvidence?.headlineHook) headlineHookCount += 1;
    if (res.hasKeywordHighlight && res.featureEvidence?.keywordHighlight) keywordHighlightCount += 1;
    if (res.hasStatCards && res.featureEvidence?.statCards) statCardsCount += 1;
    if (res.hasMotionBroll && res.featureEvidence?.motionBroll) motionBrollCount += 1;
    if (res.hasSubtleSfx && res.featureEvidence?.subtleSfx) subtleSfxCount += 1;

    if (res.defects.length === 0) {
      if (complete) cleanClips += 1;
    } else {
      const seenCodes = new Set<ClipLintDefectCode>();
      for (const defect of res.defects) {
        defectCounts[defect.code] += 1;
        totalDefects += 1;
        if (!seenCodes.has(defect.code)) {
          seenCodes.add(defect.code);
          affectedClipsByCode[defect.code] += 1;
        }
      }
    }
  }

  const sampledClips = samples.length;
  const pct = (n: number, feature: FeatureName) => evidenceSamples[feature] > 0 ? round1((n / evidenceSamples[feature]) * 100) : null;

  return {
    sampledClips,
    cleanClips,
    incompleteClips,
    clipsWithDefects: clipResults.filter(clip => clip.defects.length > 0).length,
    totalDefects,
    defectCounts,
    affectedClipsByCode,
    clipResults,
    loanwordCandidates: extractSanitizedLoanwordCandidates(samples, loanwordStore),
    viralPolish: {
      sampledClips,
      evidenceSamples,
      headlineHookCount,
      keywordHighlightCount,
      statCardsCount,
      motionBrollCount,
      subtleSfxCount,
      headlineHookRatePct: pct(headlineHookCount, "headlineHook"),
      keywordHighlightRatePct: pct(keywordHighlightCount, "keywordHighlight"),
      statCardsRatePct: pct(statCardsCount, "statCards"),
      motionBrollRatePct: pct(motionBrollCount, "motionBroll"),
      subtleSfxRatePct: pct(subtleSfxCount, "subtleSfx"),
    },
  };
}

// ── Layer 3: Ephemeral Zero-Retention Keyframe Vision Rubric Runner ──────────

export interface EphemeralVisionClipRunnerInput {
  clipAnonId: string;
  localVideoPath: string;
  frameCount?: number; // clamped to 4..6
  /** Injectable temp-dir root (defaults to os.tmpdir()). */
  tmpBaseDir?: string;
  /** Injectable keyframe extractor: writes JPEGs inside tmpDir and returns their paths. */
  extractFrames: (videoPath: string, tmpDir: string, frameCount: number) => Promise<string[]>;
  /** Injectable Vision evaluator: takes base64 JPEG frames and returns rubric scores (1..5). */
  evaluateFrames: (
    frames: Array<{ mimeType: string; dataBase64: string }>,
  ) => Promise<{
    thaiCulturalRelevance: number;
    framingSharpness: number;
    captionFaceSafeLegibility: number;
    notes?: string;
  }>;
}

export interface EphemeralVisionRunOutcome {
  score: VisionClipRubricScore;
  tmpDirPath: string;
}

function clampRubric1to5(value: number): number {
  if (!Number.isFinite(value)) return 3;
  return Math.max(1, Math.min(5, Math.round(value * 10) / 10));
}

export function parseVisionRubricJson(raw: string): {
  thaiCulturalRelevance: number;
  framingSharpness: number;
  captionFaceSafeLegibility: number;
  notes: string;
} {
  const fallback = {
    thaiCulturalRelevance: 3,
    framingSharpness: 3,
    captionFaceSafeLegibility: 3,
    notes: "fallback_unparseable_response",
  };
  if (!raw || typeof raw !== "string") return fallback;
  const start = raw.indexOf("{");
  const end = raw.lastIndexOf("}");
  if (start < 0 || end <= start) return fallback;
  try {
    const parsed = JSON.parse(raw.slice(start, end + 1)) as Record<string, unknown>;
    const cultural = toFiniteNumber(parsed.thaiCulturalRelevance ?? parsed.thai_cultural_relevance) ?? 3;
    const framing = toFiniteNumber(parsed.framingSharpness ?? parsed.framing_sharpness) ?? 3;
    const legibility =
      toFiniteNumber(parsed.captionFaceSafeLegibility ?? parsed.caption_face_safe_legibility) ?? 3;
    const rawNotes = typeof parsed.notes === "string" ? parsed.notes.slice(0, 180) : "";
    return {
      thaiCulturalRelevance: clampRubric1to5(cultural),
      framingSharpness: clampRubric1to5(framing),
      captionFaceSafeLegibility: clampRubric1to5(legibility),
      notes: redactSensitiveStrings(rawNotes),
    };
  } catch {
    return fallback;
  }
}

export const VISION_RUBRIC_PROMPT = `You are a strict short-form vertical video (9:16) production quality auditor for Thai social media clips.
Evaluate the attached keyframes (sampled chronologically from one anonymized clip) on a 1 to 5 integer/half-step scale (5 = broadcast/viral studio grade, 1 = broken/unusable):
1. thaiCulturalRelevance: Visuals match Thai audience expectations, natural setting/context, no jarring off-culture stock mismatches.
2. framingSharpness: Clean 9:16 vertical composition, crisp resolution, no awkward cropping/blur/black bars.
3. captionFaceSafeLegibility: Subtitles and opening HeadlineHook are legible, high-contrast, properly wrapped, and never collide with presenter faces or platform UI edges.

PRIVACY RULE: Never transcribe personal names, emails, handles, or full customer text in "notes". Keep "notes" under 120 chars describing only visual/layout quality.
Return ONLY valid JSON:
{"thaiCulturalRelevance":4.5,"framingSharpness":4.0,"captionFaceSafeLegibility":4.5,"notes":"Crisp framing; headline stays clear of face."}`;

/**
 * Runs keyframe extraction + Vision rubric evaluation inside a private temporary directory
 * and GUARANTEES `fs.rmSync(tmpDir, { recursive: true, force: true })` in `finally` on
 * both success and error paths so keyframes never persist on disk.
 */
export async function runEphemeralVisionClipAudit(
  input: EphemeralVisionClipRunnerInput,
): Promise<EphemeralVisionRunOutcome> {
  const clampedFrames = Math.max(4, Math.min(6, Math.round(input.frameCount ?? 5)));
  const baseDir = input.tmpBaseDir ?? os.tmpdir();
  const tmpDir = fs.mkdtempSync(path.join(baseDir, "hero-151-vision-"));
  try {
    fs.chmodSync(tmpDir, 0o700);
  } catch {
    // Best-effort permission tightening on platforms that support chmod
  }

  try {
    const framePaths = await input.extractFrames(input.localVideoPath, tmpDir, clampedFrames);
    if (!framePaths.length) {
      throw new Error("no_keyframes_extracted");
    }
    const encodedFrames = framePaths.slice(0, clampedFrames).map((fp) => ({
      mimeType: "image/jpeg",
      dataBase64: fs.readFileSync(fp).toString("base64"),
    }));
    const rawEval = await input.evaluateFrames(encodedFrames);
    const thaiCulturalRelevance = clampRubric1to5(rawEval.thaiCulturalRelevance);
    const framingSharpness = clampRubric1to5(rawEval.framingSharpness);
    const captionFaceSafeLegibility = clampRubric1to5(rawEval.captionFaceSafeLegibility);
    const overallVisionAvg = round1(
      (thaiCulturalRelevance + framingSharpness + captionFaceSafeLegibility) / 3,
    );
    return {
      tmpDirPath: tmpDir,
      score: {
        clipAnonId: input.clipAnonId,
        framesAnalyzed: encodedFrames.length,
        thaiCulturalRelevance,
        framingSharpness,
        captionFaceSafeLegibility,
        overallVisionAvg,
        notes: redactSensitiveStrings(rawEval.notes ?? ""),
      },
    };
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

export function summarizeVisionScores(
  enabled: boolean,
  clips: VisionClipRubricScore[],
  status: Layer3VisionSummary["status"],
  skipReason?: string,
): Layer3VisionSummary {
  if (!enabled) {
    return {
      enabled: false,
      status: "disabled",
      ephemeralZeroRetentionVerified: true,
      sampledClips: 0,
      avgThaiCulturalRelevance: null,
      avgFramingSharpness: null,
      avgCaptionFaceSafeLegibility: null,
      avgOverallScore: null,
      clips: [],
    };
  }
  const avg = (nums: number[]) =>
    nums.length > 0 ? round1(nums.reduce((a, b) => a + b, 0) / nums.length) : null;
  return {
    enabled: true,
    status,
    ephemeralZeroRetentionVerified: true,
    sampledClips: clips.length,
    avgThaiCulturalRelevance: avg(clips.map((c) => c.thaiCulturalRelevance)),
    avgFramingSharpness: avg(clips.map((c) => c.framingSharpness)),
    avgCaptionFaceSafeLegibility: avg(clips.map((c) => c.captionFaceSafeLegibility)),
    avgOverallScore: avg(clips.map((c) => c.overallVisionAvg)),
    clips,
    ...(skipReason ? { skipReason } : {}),
  };
}

// ── Production-Grade Quality Scorecard — diagnostic evidence (0–100) ───────────────────────────────

function gradeForScore(score: number): QualityScorecard["grade"] {
  if (score >= 90) return "A";
  if (score >= 80) return "B";
  if (score >= 70) return "C";
  if (score >= 60) return "D";
  return "F";
}

export function computeQualityScorecard(
  layer1: Layer1QuantitativeMetrics,
  layer2: Layer2LintSummary,
  layer3Vision?: Layer3VisionSummary | null,
): QualityScorecard {
  const unavailable = new Set(layer1.unavailableSources ?? []);
  const configAvailable = !["clipSamples", "clipSamplesRenderJobs", "clipSamplesJobs", "clipSamplesVideos"].some(key => unavailable.has(key));
  const telemetryAvailable = !unavailable.has("telemetryEvents");
  const applicableClips = {
    audioBgmSubSync: layer2.clipResults.filter(clip => clip.cardCount > 0).length,
    thaiTypography: layer2.clipResults.filter(clip => clip.cardCount > 0 || clip.hasHeadlineHook).length,
    brollQuality: layer2.clipResults.filter(clip => clip.brollSegmentCount > 0).length,
  };
  const hasConfigEvidence = (pillar: keyof typeof applicableClips) =>
    configAvailable && telemetryAvailable && applicableClips[pillar] > 0
      && layer2.clipResults.length === layer2.sampledClips && layer2.clipResults.every(clip => clip.evidence?.[pillar] === true);
  const clipRate = (code: ClipLintDefectCode) => {
    const pillar = code.startsWith("broll_") ? "brollQuality"
      : ["missing_bgm_duck_segments", "card_overlap", "subtitle_audio_drift"].includes(code) ? "audioBgmSubSync" : "thaiTypography";
    return applicableClips[pillar] > 0 ? layer2.affectedClipsByCode[code] / applicableClips[pillar] : 0;
  };

  // 1. Audio / BGM / caption configuration diagnostics (30%). No final drift claim.
  let sync = 100;
  const sub = layer1.subtitleSync;
  if (sub.acousticTotal > 0) {
    const acousticFailRate = (sub.acousticFailed + sub.acousticTimeout) / sub.acousticTotal;
    sync -= Math.min(15, acousticFailRate * 30);
  }
  sync -= Math.min(
    20,
    sub.qualityReportCounts.text_mismatch * 4 + sub.qualityReportCounts.unverified_alignment * 2,
  );
  sync -= Math.min(15, clipRate("missing_bgm_duck_segments") * 25);
  sync -= Math.min(15, clipRate("card_overlap") * 35);
  const audioBgmSubSync = hasConfigEvidence("audioBgmSubSync") ? clampScore(sync) : null;

  // 2. Thai Sub & Headline Typography (30%)
  let typo = 100;
  typo -= Math.min(15, sub.qualityReportCounts.card_exceeds_line_budget * 3);
  typo -= Math.min(25, clipRate("thai_orphan_mark") * 50);
  typo -= Math.min(15, clipRate("thai_widow_line") * 25);
  typo -= Math.min(10, clipRate("thai_spacing_anomaly") * 20);
  typo -= Math.min(20, clipRate("card_exceeds_line_budget") * 35);
  typo -= Math.min(15, clipRate("markdown_leakage") * 35);
  const pacingDefectRate = Math.min(1, clipRate("card_flash") + clipRate("card_stale_hold"));
  typo -= Math.min(12, pacingDefectRate * 20);
  const headlineDefectRate = Math.min(
    1,
    clipRate("headline_too_long")
      + clipRate("headline_exceeds_two_lines")
      + clipRate("headline_safe_zone_overlap"),
  );
  typo -= Math.min(18, headlineDefectRate * 30);
  if (layer3Vision?.enabled && layer3Vision.avgCaptionFaceSafeLegibility !== null && layer3Vision.avgCaptionFaceSafeLegibility < 4) {
    typo -= Math.min(15, (4 - layer3Vision.avgCaptionFaceSafeLegibility) * 6);
  }
  const thaiTypography = hasConfigEvidence("thaiTypography") ? clampScore(typo) : null;

  // 3. B-Roll Quality & Relevance (25%)
  let broll = 100;
  const bt = layer1.brollTelemetry;
  if (bt.fetchStockRuns > 0) {
    const visionFailRate = bt.visionRerankFailedCount / bt.fetchStockRuns;
    broll -= Math.min(10, visionFailRate * 25);
    const noCandPerRun = bt.noCandidateKeywordsTotal / bt.fetchStockRuns;
    if (noCandPerRun > 0.5) {
      broll -= Math.min(15, (noCandPerRun - 0.5) * 10);
    }
  }
  if (bt.fetchStockRuns + bt.fetchStockErrors > 0) {
    const fetchErrRate = bt.fetchStockErrors / (bt.fetchStockRuns + bt.fetchStockErrors);
    broll -= Math.min(12, fetchErrRate * 40);
  }
  if (bt.dedupeRatio !== null && bt.dedupeRatio < 0.85) {
    broll -= Math.min(18, (0.85 - bt.dedupeRatio) * 60);
  }
  broll -= Math.min(22, clipRate("broll_low_relevance") * 35);
  broll -= Math.min(18, clipRate("broll_repeated_asset") * 30);
  broll -= Math.min(15, clipRate("broll_pacing_out_of_range") * 25);
  if (
    layer3Vision?.enabled
    && layer3Vision.avgThaiCulturalRelevance !== null
    && layer3Vision.avgFramingSharpness !== null
  ) {
    const visualAvg = (layer3Vision.avgThaiCulturalRelevance + layer3Vision.avgFramingSharpness) / 2;
    if (visualAvg < 4) {
      broll -= Math.min(15, (4 - visualAvg) * 6);
    }
  }
  const brollQuality = hasConfigEvidence("brollQuality") ? clampScore(broll) : null;

  // 4. Speed & Reliability (15%)
  let speed = 100;
  const pipe = layer1.pipeline;
  if (pipe.exportFailureRatePct !== null && pipe.exportFailureRatePct > EXPORT_FAILURE_TARGET_PCT) {
    speed -= Math.min(45, (pipe.exportFailureRatePct - EXPORT_FAILURE_TARGET_PCT) * 5);
  }
  const overallFailPct = pipe.totalJobs > 0 ? (pipe.failedJobs / pipe.totalJobs) * 100 : 0;
  if (overallFailPct > 3) {
    speed -= Math.min(20, (overallFailPct - 3) * 2);
  }
  if (pipe.renderLatencyP95Ms !== null && pipe.renderLatencyP95Ms > 90_000) {
    speed -= Math.min(20, ((pipe.renderLatencyP95Ms - 90_000) / 30_000) * 6);
  }
  if (bt.normalizeP95Ms !== null && bt.normalizeP95Ms > 15_000) {
    speed -= Math.min(15, ((bt.normalizeP95Ms - 15_000) / 10_000) * 5);
  }
  if (layer1.supportTickets.openCount !== null && layer1.supportTickets.openCount >= 5) {
    speed -= Math.min(10, (layer1.supportTickets.openCount - 4) * 2);
  }
  const speedSourcesAvailable = telemetryAvailable && !unavailable.has("videoJobs")
    && !unavailable.has("supportOpen") && !unavailable.has("supportTickets") && layer1.supportTickets.openCount !== null;
  const normalizationKnown = bt.normalizeEvidenceComplete === true;
  const speedReliability = speedSourcesAvailable && normalizationKnown && pipe.timing?.processing.targetMet === true
    && pipe.timing.queue.targetMet === true && pipe.exportTotal > 0
    ? clampScore(speed) : null;

  // 5. Legacy feature-adoption index (informational, zero quality weight).
  const vp = layer2.viralPolish;
  let viral = 60;
  const featuresKnown = configAvailable && vp.sampledClips > 0 && vp.headlineHookRatePct !== null
    && vp.keywordHighlightRatePct !== null && vp.statCardsRatePct !== null && vp.motionBrollRatePct !== null && vp.subtleSfxRatePct !== null;
  if (featuresKnown) {
    const hookPts = Math.min(25, (vp.headlineHookRatePct! / 60) * 25);
    const hlPts = Math.min(25, (vp.keywordHighlightRatePct! / 70) * 25);
    const richnessAvg = (vp.statCardsRatePct! + vp.motionBrollRatePct! + vp.subtleSfxRatePct!) / 3;
    const richnessPts = Math.min(30, (richnessAvg / 50) * 30);
    viral = hookPts + hlPts + richnessPts;
  }
  // North Star daily momentum (up to +20)
  let nsPts = 15;
  if (layer1.northStarLatest && layer1.northStarPrior) {
    const curCreators = layer1.northStarLatest.activeCreators;
    const prevCreators = layer1.northStarPrior.activeCreators;
    const curPayers = layer1.northStarLatest.activePayingCustomers;
    const prevPayers = layer1.northStarPrior.activePayingCustomers;
    if (curCreators > prevCreators || curPayers > prevPayers) {
      nsPts = 20;
    } else if (prevCreators > 0 && (prevCreators - curCreators) / prevCreators > 0.1) {
      nsPts = 5;
    }
  }
  const viralPolishNorthStar = featuresKnown && layer1.northStarLatest && layer1.northStarPrior
    && !unavailable.has("northStar") && !unavailable.has("northStarSnapshots") ? clampScore(viral + nsPts) : null;

  const overallScore = audioBgmSubSync === null || thaiTypography === null || brollQuality === null
    || speedReliability === null ? null : clampScore(
    audioBgmSubSync * AUDIT_SCORE_WEIGHTS.audioBgmSubSync
      + thaiTypography * AUDIT_SCORE_WEIGHTS.thaiTypography
      + brollQuality * AUDIT_SCORE_WEIGHTS.brollQuality
      + speedReliability * AUDIT_SCORE_WEIGHTS.speedReliability,
  );

  return {
    overallScore,
    grade: overallScore === null ? "unknown" : gradeForScore(overallScore),
    scoreVersion: "evidence-v2",
    speedEvidence: speedReliability !== null ? "sufficient_coverage" : !unavailable.has("videoJobs") && pipe.renderLatencySampleCount > 0 ? "partial" : "unknown",
    finalSubtitleDrift: { status: "unknown", sampleCount: 0, medianAbsMs: null, targetMet: null },
    pillars: {
      audioBgmSubSync,
      thaiTypography,
      brollQuality,
      speedReliability,
      viralPolishNorthStar,
    },
  };
}

// ── 30-Day Anonymized Trend Log Helpers ──────────────────────────────────────

export function parseTrendLog(raw: string): DailyQualityTrendEntry[] {
  if (!raw || !raw.trim()) return [];
  const entries: DailyQualityTrendEntry[] = [];
  for (const line of raw.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const parsed = JSON.parse(trimmed) as Partial<DailyQualityTrendEntry>;
      if (
        typeof parsed.date === "string"
        && /^\d{4}-\d{2}-\d{2}$/.test(parsed.date)
        && (typeof parsed.overallScore === "number" || parsed.overallScore === null)
        && parsed.pillars
      ) {
        entries.push(parsed as DailyQualityTrendEntry);
      }
    } catch {
      // Skip malformed line without crashing
    }
  }
  return entries.sort((a, b) => a.date.localeCompare(b.date));
}

export function upsertAndPruneTrendLog(
  existing: DailyQualityTrendEntry[],
  current: DailyQualityTrendEntry,
  maxDays = TREND_RETENTION_DAYS,
): DailyQualityTrendEntry[] {
  const byDate = new Map<string, DailyQualityTrendEntry>();
  for (const item of existing) {
    byDate.set(item.date, item);
  }
  byDate.set(current.date, current);

  const anchorMs = Date.parse(`${current.date}T00:00:00Z`);
  const cutoffMs = Number.isFinite(anchorMs)
    ? anchorMs - (Math.max(1, maxDays) - 1) * 24 * 60 * 60 * 1000
    : 0;

  return [...byDate.values()]
    .filter((entry) => {
      const entryMs = Date.parse(`${entry.date}T00:00:00Z`);
      if (!Number.isFinite(entryMs) || !Number.isFinite(anchorMs)) return true;
      return entryMs >= cutoffMs;
    })
    .sort((a, b) => a.date.localeCompare(b.date))
    .slice(-Math.max(1, maxDays));
}

export function serializeTrendLog(entries: DailyQualityTrendEntry[]): string {
  if (entries.length === 0) return "";
  return `${entries.map((entry) => JSON.stringify(entry)).join("\n")}\n`;
}

export function computeDayOverDayDelta(
  existing: DailyQualityTrendEntry[],
  current: DailyQualityTrendEntry,
): DayOverDayDelta | null {
  const priors = existing
    .filter((e) => e.date < current.date)
    .sort((a, b) => b.date.localeCompare(a.date));
  const prev = priors[0];
  if (!prev) return null;
  const delta = (a: number | null, b: number | null) =>
    current.scoreVersion !== prev.scoreVersion || a === null || b === null ? null : round1(a - b);
  return {
    previousDate: prev.date,
    overallDelta: delta(current.overallScore, prev.overallScore),
    pillars: {
      audioBgmSubSync: delta(current.pillars.audioBgmSubSync, prev.pillars.audioBgmSubSync),
      thaiTypography: delta(current.pillars.thaiTypography, prev.pillars.thaiTypography),
      brollQuality: delta(current.pillars.brollQuality, prev.pillars.brollQuality),
      speedReliability: delta(current.pillars.speedReliability, prev.pillars.speedReliability),
      viralPolishNorthStar: delta(
        current.pillars.viralPolishNorthStar, prev.pillars.viralPolishNorthStar,
      ),
    },
  };
}

export function buildTrendEntry(
  report: Pick<DailyClipQualityAuditReport, "date" | "generatedAt" | "scorecard" | "layer1" | "layer2" | "layer3Vision">,
): DailyQualityTrendEntry {
  return {
    date: report.date,
    generatedAt: report.generatedAt,
    overallScore: report.scorecard.overallScore,
    scoreVersion: report.scorecard.scoreVersion,
    pillars: { ...report.scorecard.pillars },
    metrics: {
      exportCompletionRatePct: report.layer1.pipeline.exportCompletionRatePct,
      exportFailureRatePct: report.layer1.pipeline.exportFailureRatePct,
      renderLatencyP95Ms: report.layer1.pipeline.renderLatencyP95Ms,
      timingCoveragePct: report.layer1.pipeline.timing?.processing.coveragePct ?? null,
      openSupportTickets: report.layer1.supportTickets.openCount,
      sampledClips: report.layer2.sampledClips,
      totalLintDefects: report.layer2.totalDefects,
      visionSampledClips: report.layer3Vision.sampledClips,
      activeCreators: report.layer1.northStarLatest?.activeCreators ?? null,
      activePayingCustomers: report.layer1.northStarLatest?.activePayingCustomers ?? null,
    },
  };
}

// ── Top 3 Prioritized Optimizations ──────────────────────────────────────────

export function deriveTopOptimizations(
  layer1: Layer1QuantitativeMetrics,
  layer2: Layer2LintSummary,
  scorecard: QualityScorecard,
): PrioritizedOptimization[] {
  const candidates: Array<PrioritizedOptimization & { weight: number }> = [];
  const telemetryAvailable = !layer1.unavailableSources?.includes("telemetryEvents");
  const jobsAvailable = !layer1.unavailableSources?.includes("videoJobs");

  if (jobsAvailable && layer1.pipeline.exportFailureRatePct !== null && layer1.pipeline.exportFailureRatePct > EXPORT_FAILURE_TARGET_PCT) {
    candidates.push({
      priority: "P0",
      pillar: "Speed & Reliability",
      title: "Reduce export failure rate back below 1.0%",
      evidence: `Export failure rate is ${layer1.pipeline.exportFailureRatePct}% (${layer1.pipeline.exportFailed}/${layer1.pipeline.exportTotal} exports).`,
      action: "Inspect failed VideoJob errorCodes in the last 24h and harden retry/fallback paths.",
      weight: 100 + layer1.pipeline.exportFailureRatePct * 5,
    });
  }

  if (layer2.defectCounts.thai_orphan_mark > 0) {
    candidates.push({
      priority: "P0",
      pillar: "Thai Typography",
      title: "Eliminate orphan Thai tone marks and preposed vowels at line breaks",
      evidence: `${layer2.defectCounts.thai_orphan_mark} orphan mark defect(s) across ${layer2.affectedClipsByCode.thai_orphan_mark} sampled clip(s).`,
      action: "Audit wordBoundaries/grapheme guards and promote recurring broken tokens via /admin/loanwords.",
      weight: 95 + layer2.defectCounts.thai_orphan_mark * 4,
    });
  }

  if (layer2.defectCounts.subtitle_audio_drift > 0 || layer2.defectCounts.card_overlap > 0) {
    candidates.push({
      priority: "P0",
      pillar: "Audio / BGM / Subtitle Sync",
      title: "Inspect caption/audio duration diagnostics and overlapping timestamps",
      evidence: `drift=${layer2.defectCounts.subtitle_audio_drift}, overlaps=${layer2.defectCounts.card_overlap}, clockComparisonMedian=${fmtMs(layer1.subtitleSync.verificationMedianDeltaMs)} (not measured final drift).`,
      action: "Review acoustic CTC fallback and repairCaptionTiming monotonicity on affected provider clocks.",
      weight: 92 + (layer2.defectCounts.subtitle_audio_drift + layer2.defectCounts.card_overlap) * 4,
    });
  }

  if (layer2.defectCounts.missing_bgm_duck_segments > 0) {
    candidates.push({
      priority: "P1",
      pillar: "Audio / BGM / Subtitle Sync",
      title: "Always populate bgmDuckSegments whenever BGM is enabled",
      evidence: `${layer2.defectCounts.missing_bgm_duck_segments} clip(s) had bgmFile set with empty bgmDuckSegments.`,
      action: "Ensure generate-config and editor v2 export paths derive speech spans for automatic BGM ducking.",
      weight: 80 + layer2.defectCounts.missing_bgm_duck_segments * 3,
    });
  }

  if (
    layer2.defectCounts.broll_low_relevance > 0
    || layer2.defectCounts.broll_repeated_asset > 0
    || (telemetryAvailable && layer1.brollTelemetry.dedupeRatio !== null && layer1.brollTelemetry.dedupeRatio < 0.85)
  ) {
    candidates.push({
      priority: "P1",
      pillar: "B-Roll Quality & Relevance",
      title: "Improve B-roll semantic relevance and asset deduplication",
      evidence: `lowRelevance=${layer2.defectCounts.broll_low_relevance}, repeatedAssets=${layer2.defectCounts.broll_repeated_asset}, dedupeRatio=${layer1.brollTelemetry.dedupeRatio ?? "n/a"}, visionRerank=${fmtPct(layer1.brollTelemetry.visionRerankRatePct)}.`,
      action: "Inspect measured relevance or duplicate-asset findings before choosing a retrieval change.",
      weight: 78 + layer2.defectCounts.broll_low_relevance * 3 + layer2.defectCounts.broll_repeated_asset * 3,
    });
  }

  if (
    layer2.defectCounts.card_exceeds_line_budget > 0
    || (telemetryAvailable && layer1.subtitleSync.qualityReportCounts.card_exceeds_line_budget > 0)
  ) {
    candidates.push({
      priority: "P1",
      pillar: "Thai Typography",
      title: "Tighten Thai card line-budget splitting before render",
      evidence: `lintOverflows=${layer2.defectCounts.card_exceeds_line_budget}, telemetryReports=${layer1.subtitleSync.qualityReportCounts.card_exceeds_line_budget}.`,
      action: "Verify enforceCardLineBudget receives active subtitleSize on both web editor and MCP worker paths.",
      weight: 75 + layer2.defectCounts.card_exceeds_line_budget * 3,
    });
  }

  if (
    layer2.defectCounts.headline_too_long > 0
    || layer2.defectCounts.headline_exceeds_two_lines > 0
    || layer2.defectCounts.headline_safe_zone_overlap > 0
  ) {
    candidates.push({
      priority: "P1",
      pillar: "Thai Typography",
      title: `Enforce 2-line / ${HEADLINE_MAX_CHARS_LINT}-char / safe-zone guardrails on HeadlineHook`,
      evidence: `tooLong=${layer2.defectCounts.headline_too_long}, >2lines=${layer2.defectCounts.headline_exceeds_two_lines}, safeZone=${layer2.defectCounts.headline_safe_zone_overlap}.`,
      action: "Apply normalizeHeadlineHook and clampHeadlineHookCenterPercent consistently on all save/export boundaries.",
      weight: 72 + layer2.defectCounts.headline_safe_zone_overlap * 4,
    });
  }

  if (layer2.defectCounts.markdown_leakage > 0 || layer2.defectCounts.thai_widow_line > 0) {
    candidates.push({
      priority: "P2",
      pillar: "Thai Typography",
      title: "Strip stray Markdown artifacts and rebalance widow bottom lines",
      evidence: `markdownLeakage=${layer2.defectCounts.markdown_leakage}, widowLines=${layer2.defectCounts.thai_widow_line}.`,
      action: "Sanitize ** / __ / # / ... before caption segmentation and balance 2-line wraps.",
      weight: 64 + layer2.defectCounts.markdown_leakage * 3,
    });
  }

  if (
    (jobsAvailable && layer1.pipeline.renderLatencyP95Ms !== null && layer1.pipeline.renderLatencyP95Ms > 90_000)
    || (telemetryAvailable && layer1.brollTelemetry.normalizeP95Ms !== null && layer1.brollTelemetry.normalizeP95Ms > 15_000)
  ) {
    candidates.push({
      priority: "P1",
      pillar: "Speed & Reliability",
      title: "Investigate processing and stock-normalization p95 latency",
      evidence: `processingP95=${fmtMs(jobsAvailable ? layer1.pipeline.renderLatencyP95Ms : null)}, normalizeP95=${fmtMs(telemetryAvailable ? layer1.brollTelemetry.normalizeP95Ms : null)}. Processing includes provider waits/retries; it does not isolate rendering.`,
      action: "Collect stage timings to locate processing delays before choosing an optimization; inspect normalization only where measured.",
      weight: 70,
    });
  }

  if (layer2.loanwordCandidates.length > 0) {
    candidates.push({
      priority: "P2",
      pillar: "Thai Typography",
      title: "Review new Thai/English compound candidates in /admin/loanwords",
      evidence: `${layer2.loanwordCandidates.length} sanitized candidate(s) surfaced by ICU split audit.`,
      action: "Approve generic domain loanwords in /admin/loanwords to prevent future mid-word breaks.",
      weight: 55,
    });
  }

  if (layer2.viralPolish.headlineHookRatePct !== null && layer2.viralPolish.headlineHookRatePct < 50) {
    candidates.push({
      priority: "P2",
      pillar: "Viral Polish & North Star",
      title: "Review observed HeadlineHook adoption",
      evidence: `HeadlineHook=${fmtPct(layer2.viralPolish.headlineHookRatePct)}, Motion=${fmtPct(layer2.viralPolish.motionBrollRatePct)}, SFX=${fmtPct(layer2.viralPolish.subtleSfxRatePct)}.`,
      action: "Check whether sampled clips are eligible for HeadlineHook before changing its defaults.",
      weight: 50,
    });
  }

  // Offer baseline maintenance only when the diagnostic score is observable.
  if (candidates.length < 3 && scorecard.overallScore !== null) {
    candidates.push({
      priority: "P2",
      pillar: "Continuous Quality",
      title: "Maintain daily baseline and run periodic --vision keyframe spot checks",
      evidence: `Current diagnostic scorecard is ${scorecard.overallScore ?? "unknown"}/100 (${scorecard.grade}).`,
      action: "Keep monitoring 30-day trend deltas and spot-check 3-5 local clips with --vision weekly.",
      weight: 10,
    });
  }

  return candidates
    .sort((a, b) => b.weight - a.weight)
    .slice(0, 3)
    .map((item) => ({
      priority: item.priority,
      pillar: item.pillar,
      title: item.title,
      evidence: item.evidence,
      action: item.action,
    }));
}

// ── Bilingual Thai/English Markdown Report Renderer ──────────────────────────

function fmtDelta(delta: number | null | undefined): string {
  if (delta === null || delta === undefined || !Number.isFinite(delta)) return "—";
  if (delta === 0) return "0.0";
  return `${delta > 0 ? "+" : ""}${delta.toFixed(1)}`;
}

function fmtPct(value: number | null | undefined): string {
  return value == null ? "unknown" : `${value}%`;
}

function fmtMs(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms)) return "unknown";
  if (ms >= 1000) return `${(ms / 1000).toFixed(2)}s (${Math.round(ms)}ms)`;
  return `${Math.round(ms)}ms`;
}

function fmtScore(score: number | null | undefined): string {
  return score == null ? "unknown" : score.toFixed(1);
}

function scoreStatusBadge(score: number | null): string {
  if (score === null) return "UNKNOWN";
  if (score >= 90) return "PASS";
  if (score >= 75) return "WATCH";
  return "ACTION";
}

export function renderMarkdownReport(report: DailyClipQualityAuditReport): string {
  const { scorecard, dayOverDayDelta: dod, layer1, layer2, layer3Vision } = report;
  const telemetryAvailable = !layer1.unavailableSources?.includes("telemetryEvents");
  const jobsAvailable = !layer1.unavailableSources?.includes("videoJobs");
  const lines: string[] = [];

  lines.push(`# Daily Production Clip Quality Audit — ${report.date}`);
  lines.push("");
  lines.push(
    `> **HERO-151 Read-Only & Zero-PII Audit** · Window: last **${report.windowHours}h** · Source: \`${report.source}\` · Generated: \`${report.generatedAt}\``,
  );
  if (typeof report.teamJobsLeftOut === "number") {
    lines.push(`> Customer work only: **${report.teamJobsLeftOut}** team test job(s) left out of every number below.`);
  }
  lines.push("");
  lines.push(
    `**Overall Diagnostic Score (not verified final quality): ${fmtScore(scorecard.overallScore)} / 100 (Grade ${scorecard.grade})**`
      + (dod ? ` · DoD vs ${dod.previousDate}: **${fmtDelta(dod.overallDelta)}**` : " · DoD: _baseline day_"),
  );
  lines.push("");

  // Scorecard table
  lines.push("## 1. Production-Grade Quality Scorecard — diagnostic evidence (0–100)");
  lines.push("");
  lines.push("| Pillar (หมวดคุณภาพ) | Weight | Score | DoD Delta | Status |");
  lines.push("| --- | ---: | ---: | ---: | :---: |");
  lines.push(
    `| Audio / BGM / Caption Config Diagnostics | 30% | ${fmtScore(scorecard.pillars.audioBgmSubSync)} | ${fmtDelta(dod?.pillars.audioBgmSubSync)} | ${scoreStatusBadge(scorecard.pillars.audioBgmSubSync)} |`,
  );
  lines.push(
    `| Thai Sub & Headline Typography (ตัดคำไทย-พาดหัว) | 30% | ${fmtScore(scorecard.pillars.thaiTypography)} | ${fmtDelta(dod?.pillars.thaiTypography)} | ${scoreStatusBadge(scorecard.pillars.thaiTypography)} |`,
  );
  lines.push(
    `| B-Roll Quality & Relevance (ความตรงบริบท-จังหวะภาพ) | 25% | ${fmtScore(scorecard.pillars.brollQuality)} | ${fmtDelta(dod?.pillars.brollQuality)} | ${scoreStatusBadge(scorecard.pillars.brollQuality)} |`,
  );
  lines.push(
    `| Speed & Reliability (ความเร็ว-เสถียรภาพส่งออก) | 15% | ${fmtScore(scorecard.pillars.speedReliability)} | ${fmtDelta(dod?.pillars.speedReliability)} | ${scoreStatusBadge(scorecard.pillars.speedReliability)} |`,
  );
  lines.push(
    `| Feature Usage & North Star (informational) | 0% | ${fmtScore(scorecard.pillars.viralPolishNorthStar)} | ${fmtDelta(dod?.pillars.viralPolishNorthStar)} | informational |`,
  );
  lines.push(
    `| **Composite Overall** | **100%** | **${fmtScore(scorecard.overallScore)}** | **${fmtDelta(dod?.overallDelta)}** | **${scorecard.grade}** |`,
  );
  lines.push("");

  // Layer 1 Summary
  lines.push(`## 2. Layer 1 — ${report.windowHours}h Pipeline, Clock Diagnostics, B-Roll & North Star`);
  lines.push("");
  if (layer1.northStarLatest) {
    const cur = layer1.northStarLatest;
    const prev = layer1.northStarPrior;
    const creatorDelta = prev ? cur.activeCreators - prev.activeCreators : null;
    const payerDelta = prev ? cur.activePayingCustomers - prev.activePayingCustomers : null;
    lines.push(
      `- **North Star (${cur.snapshotDate}${prev ? ` vs ${prev.snapshotDate}` : ""})**: Active Creators=${cur.activeCreators}${creatorDelta !== null ? ` (${creatorDelta >= 0 ? "+" : ""}${creatorDelta})` : ""}, Paying Customers=${cur.activePayingCustomers}${payerDelta !== null ? ` (${payerDelta >= 0 ? "+" : ""}${payerDelta})` : ""}, Recurring Payers=${cur.activeRecurringPayers}, Video Creators=${cur.videoCreators}`,
    );
  } else {
    lines.push("- **North Star**: _no snapshot available in source_");
  }
  const userConfigExcludedNote =
    (layer1.pipeline.exportUserConfigFailed ?? 0) > 0
      ? `, ${layer1.pipeline.exportUserConfigFailed} BYOK/user-config excluded`
      : "";
  const byokProviderExcludedNote =
    (layer1.pipeline.exportByokProviderFailed ?? 0) > 0
      ? `, ${layer1.pipeline.exportByokProviderFailed} BYOK provider (HeyGen) refusals excluded`
      : "";
  lines.push(
    `- **Support & Reliability**: Open Support Tickets=${layer1.supportTickets.openCount ?? "unknown"} (last 24h: ${layer1.supportTickets.openLast24hCount ?? "unknown"}) · Create/export/burn/render Completion=${fmtPct(layer1.pipeline.exportCompletionRatePct)} · Platform Failure=${fmtPct(layer1.pipeline.exportFailureRatePct)} (terminal denominator=${jobsAvailable ? layer1.pipeline.exportTotal : "unknown"}) (target <${EXPORT_FAILURE_TARGET_PCT}%${userConfigExcludedNote}${byokProviderExcludedNote}) · Processing Latency p50=${fmtMs(layer1.pipeline.renderLatencyP50Ms)}, p95=${fmtMs(layer1.pipeline.renderLatencyP95Ms)}`,
  );
  lines.push(
    !telemetryAvailable ? "- **Clock Comparison Diagnostics**: unknown (telemetry source unavailable)." : `- **Clock Comparison Diagnostics (not measured final drift)**: Acoustic=${layer1.subtitleSync.acousticApplied}/${layer1.subtitleSync.acousticTotal} applied (median disagree=${fmtMs(layer1.subtitleSync.acousticDisagreementMedianMs)} [n=${layer1.subtitleSync.acousticDisagreementSampleCount ?? "unknown"}], max=${fmtMs(layer1.subtitleSync.acousticDisagreementMaxMs)} [n=${layer1.subtitleSync.acousticDisagreementMaxSampleCount ?? "unknown"}]) · Verification=${layer1.subtitleSync.verificationAligned}/${layer1.subtitleSync.verificationTotal} aligned (median delta=${fmtMs(layer1.subtitleSync.verificationMedianDeltaMs)} [n=${layer1.subtitleSync.verificationDeltaSampleCount ?? "unknown"}], max=${fmtMs(layer1.subtitleSync.verificationMaxDeltaMs)} [n=${layer1.subtitleSync.verificationMaxDeltaSampleCount ?? "unknown"}]) · Quality Reports: text_mismatch=${layer1.subtitleSync.qualityReportCounts.text_mismatch}, unverified_alignment=${layer1.subtitleSync.qualityReportCounts.unverified_alignment}, card_exceeds_line_budget=${layer1.subtitleSync.qualityReportCounts.card_exceeds_line_budget}`,
  );
  lines.push(
    !telemetryAvailable ? "- **B-Roll Telemetry**: unknown (telemetry source unavailable)." : `- **B-Roll Telemetry**: Runs=${layer1.brollTelemetry.fetchStockRuns} (errors=${layer1.brollTelemetry.fetchStockErrors}) · Vision Rerank=${layer1.brollTelemetry.visionRerankEligibleRuns ? layer1.brollTelemetry.visionRerankRatePct + "%" : "unknown / not eligible"} (${layer1.brollTelemetry.visionRerankUsedCount}/${layer1.brollTelemetry.visionRerankEligibleRuns ?? "unknown"} eligible) · Dedupe Ratio=${layer1.brollTelemetry.dedupeRatio ?? "n/a"} (${layer1.brollTelemetry.distinctAssetTotal}/${layer1.brollTelemetry.availableAssetTotal}) · noCandidateKeywords=${layer1.brollTelemetry.noCandidateKeywordsTotal} · Normalize p50=${fmtMs(layer1.brollTelemetry.normalizeP50Ms)}, p95=${fmtMs(layer1.brollTelemetry.normalizeP95Ms)} [n=${layer1.brollTelemetry.normalizeSampleCount ?? "unknown"}]`,
  );
  lines.push(
    `- **Feature Usage — not visual quality (${layer2.viralPolish.sampledClips} sampled clips)**: HeadlineHook=${fmtPct(layer2.viralPolish.headlineHookRatePct)}, Keyword HL=${fmtPct(layer2.viralPolish.keywordHighlightRatePct)}, Stat Cards=${fmtPct(layer2.viralPolish.statCardsRatePct)}, Motion B-Roll=${fmtPct(layer2.viralPolish.motionBrollRatePct)}, Subtle SFX=${fmtPct(layer2.viralPolish.subtleSfxRatePct)}`,
  );
  lines.push("");

  if (layer2.viralPolish.evidenceSamples) {
    lines.push(`- Feature usage denominators (observed fields / sampled clips): ${Object.entries(layer2.viralPolish.evidenceSamples).map(([feature, count]) => `${feature}=${count}/${layer2.sampledClips}`).join(", ")}. Missing fields are excluded, not treated as disabled.`);
  }
  lines.push("- **Measured final subtitle drift**: unknown (0 decoded audio / burned caption samples). Sync ≥90 and final median ≤120ms are unobservable from clock comparisons.");
  if (layer1.unavailableSources?.length) lines.push(`- **Unavailable evidence**: ${layer1.unavailableSources.join(", ")} (counts from these sources are unknown).`);
  lines.push(`- **Normalization evidence**: ${telemetryAvailable && layer1.brollTelemetry.normalizeEvidenceComplete === true ? "complete (including explicit no work)" : "incomplete / unknown"}; average=${fmtMs(telemetryAvailable ? layer1.brollTelemetry.normalizeAvgMs : null)}. Available percentiles remain visible even when attempt counts are unknown.`);
  lines.push(`- **Speed evidence**: ${scorecard.speedEvidence ?? "unknown"}; a diagnostic score, not verified speed for every job.`);
  lines.push("- **Timing coverage target**: ≥95% valid timestamps among completed jobs; queue = start − create, processing = finish − start. Cohort is jobs created in the report window; completed jobs supply timing denominators. In-flight/failed/canceled jobs are excluded from timing. Processing includes provider waits/retries, not just rendering. Long jobs are included.");
  lines.push("| Completed cohort / stage | Valid / eligible | Missing | Invalid | Coverage / ≥95% | p50 | p95 |");
  lines.push("| --- | ---: | ---: | ---: | --- | ---: | ---: |");
  const cohorts = { all: layer1.pipeline.timing, ...layer1.pipeline.timingByType };
  for (const [cohort, timing] of Object.entries(cohorts)) {
    if (!timing || !jobsAvailable) continue;
    for (const stage of ["queue", "processing", "endToEnd"] as const) {
      const t = timing[stage];
      lines.push(`| ${cohort} / ${stage} | ${t.sampleCount}/${t.eligibleJobs} | ${t.missingCount} | ${t.invalidCount} | ${fmtPct(t.coveragePct)} / ${t.targetMet === null ? "unknown" : t.targetMet ? "met" : "unmet"} | ${fmtMs(t.p50Ms)} | ${fmtMs(t.p95Ms)} |`);
    }
  }
  if (layer1.pipelineStageTimings && layer1.pipelineStageTimings.length > 0) {
    lines.push("\n### Pipeline stage timings (`pipeline_step_done`, informational)");
    lines.push("| Stage | Samples | p50 | p95 | max |");
    lines.push("| --- | ---: | ---: | ---: | ---: |");
    for (const s of layer1.pipelineStageTimings) {
      lines.push(`| \`${s.step}\` | ${s.count} | ${fmtMs(s.p50Ms)} | ${fmtMs(s.p95Ms)} | ${fmtMs(s.maxMs)} |`);
    }
  }
  const outcomes = layer1.openingOutcomes;
  lines.push("\n### Mature project outcomes (observational, not causal)");
  if (!outcomes) lines.push("- Preview to export in 24h / creator new distinct project in 7d: unknown (source unavailable).");
  else {
    lines.push(`- Cohort starts ${outcomes.cohortStart}; observed through ${outcomes.asOf}. Immature cohorts, team accounts and synthetic jobs excluded; first completion per project, one 7d anchor per creator.`);
    const outcomeLine = (label: string, metric: OutcomeMetric) =>
      `- **${label}**: ${metric.converted}/${metric.eligible} eligible (${fmtPct(metric.ratePct)}).`;
    lines.push(outcomeLine("Preview to export in 24h", outcomes.previewToExport24h));
    const everyone = outcomes.previewToExport24h;
    const rest = outcomes.previewToExport24hWithoutMostStuck;
    const misses = everyone.eligible - everyone.converted;
    if (misses > 0) {
      const held = misses - (rest.eligible - rest.converted);
      lines.push(`${outcomeLine("Preview to export in 24h, leaving out the one account with the most misses", rest)} That account holds ${held} of ${misses} misses (${Math.round(held / misses * 1000) / 10}%). A miss is a project not exported within 24h.`);
    }
    lines.push(outcomeLine("Creator new distinct project in 7d", outcomes.creatorNewProject7d));
  }
  lines.push("");

  // Layer 2 Deterministic Linter
  lines.push("## 3. Layer 2 — Deterministic Typography, Timing & B-Roll Linter");
  lines.push("`subtitle_audio_drift` is a legacy caption-end/audio-duration diagnostic, not measured final speech drift.");
  lines.push("");
  lines.push(
    `Sampled **${layer2.sampledClips}** anonymized clip(s): **${layer2.cleanClips}** fully observed and clean, **${layer2.incompleteClips ?? "unknown"}** incomplete, **${layer2.clipsWithDefects}** with defects (**${layer2.totalDefects}** total findings).`,
  );
  lines.push("");
  const nonZeroDefects = ALL_DEFECT_CODES.filter((code) => layer2.defectCounts[code] > 0);
  if (nonZeroDefects.length === 0) {
    lines.push("- No deterministic linter defects detected; missing configuration or zero samples means unknown, not defect-free output.");
  } else {
    lines.push("| Defect Code | Occurrences | Affected Clips |");
    lines.push("| --- | ---: | ---: |");
    for (const code of nonZeroDefects) {
      lines.push(`| \`${code}\` | ${layer2.defectCounts[code]} | ${layer2.affectedClipsByCode[code]} |`);
    }
  }
  lines.push("");

  // Layer 3 Optional Vision Rubric
  lines.push("## 4. Sampled Keyframe Vision Rubric (Ephemeral Zero-Retention)");
  lines.push("");
  if (!layer3Vision.enabled) {
    lines.push("- Disabled (pass `--vision` with local MP4s + Gemini API key to enable ephemeral 4–6 frame evaluation).");
  } else if (layer3Vision.sampledClips === 0) {
    lines.push(`- Enabled but skipped (\`${layer3Vision.status}\`${layer3Vision.skipReason ? `: ${layer3Vision.skipReason}` : ""}). Ephemeral cleanup verified.`);
  } else {
    lines.push(
      `- Sampled **${layer3Vision.sampledClips}** clip(s) · Thai Cultural Relevance=${layer3Vision.avgThaiCulturalRelevance}/5 · Framing/Sharpness=${layer3Vision.avgFramingSharpness}/5 · Caption/Face-Safe Legibility=${layer3Vision.avgCaptionFaceSafeLegibility}/5 · Overall=${layer3Vision.avgOverallScore}/5 (temp keyframes deleted immediately in \`finally\`).`,
    );
  }
  lines.push("");

  // /admin/loanwords generic candidates
  lines.push("## 5. `/admin/loanwords` Generic Candidates (Zero-PII Filtered)");
  lines.push("");
  if (layer2.loanwordCandidates.length === 0) {
    lines.push("- No new generic Thai/English compound candidates detected.");
  } else {
    lines.push("| Candidate | ICU Split | Clips | Kind |");
    lines.push("| --- | --- | ---: | --- |");
    for (const item of layer2.loanwordCandidates) {
      lines.push(`| \`${item.candidate}\` | \`${item.fragments.join(" | ")}\` | ${item.occurrences} | ${item.kind} |`);
    }
  }
  lines.push("");

  // Top 3 Prioritized Optimizations
  lines.push("## 6. Top 3 Prioritized Optimizations (แนวทางปรับปรุงลำดับแรก)");
  lines.push("");
  report.topOptimizations.forEach((opt, idx) => {
    lines.push(`${idx + 1}. **[${opt.priority}] ${opt.title}** _(${opt.pillar})_`);
    lines.push(`   - **Evidence**: ${opt.evidence}`);
    lines.push(`   - **Action**: ${opt.action}`);
  });
  lines.push("");

  return lines.join("\n");
}
