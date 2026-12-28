import { createHash } from "node:crypto";
import type { ContentPreflight, ProjectVisualBeat } from "@prisma/client";
import { z } from "zod";
import {
  TREATMENT_PRESET_IDS,
  createCatalogTreatmentPin,
  treatmentPresetThaiLabel,
  type TreatmentPin,
  type TreatmentPresetId,
} from "@/lib/brand-treatment-catalog";
import { VISUAL_FORMAT_IDS, type VisualFormatId } from "@/lib/brand-visual-system";
import { stylePackForRecommendation, type StylePackId } from "@/lib/style-pack-catalog";
import { prisma } from "@/lib/prisma";
import {
  linkCompletedVisualBeatAsset,
  reusableProjectVisualAssets,
} from "@/lib/project-visual-assets.server";
import { geminiGenerateText } from "@/lib/gemini";
import { KeyRequiredError, resolveGeminiKey } from "@/lib/gemini-key";
import { reserveAiTextCall } from "@/lib/ai-text-limits";
import {
  applySceneContentPolicy,
  isDefaultSceneContentPolicy,
  sceneContentPolicyFromPreference,
  sceneContentPolicyIdentity,
  sceneContentPolicyPromptBlock,
  sceneContentPolicyWarnings,
  type SceneContentPolicy,
  type SceneContentPolicyWarning,
} from "@/lib/scene-content-policy";
import { recordTelemetryEvent } from "@/lib/telemetry";
import { phraseBreaks } from "@/lib/phrase-breaks";

/** Bumped whenever extraction changes either a beat or a selectable Visual
 * Format, so a cached recommendation cannot keep creating retired formats.
 * Later versions keep the active format while tightening hard-fact extraction;
 * older rows remain only as asset-carry-forward lineage (ADR 0017/0018). */
export const CONTENT_PREFLIGHT_ANALYZER_VERSION = "brand-content-preflight-v17-scene-continuity";
/** Read-only lineage. A superseded row is still a valid source of a previous
 * beat's generated asset, so a bump costs one re-analysis and never an image:
 * beats whose `sourceExcerptHash` is unchanged carry their asset forward. */
const COMPATIBLE_CONTENT_PREFLIGHT_ANALYZER_VERSIONS = [
  CONTENT_PREFLIGHT_ANALYZER_VERSION,
  "brand-content-preflight-v16-action-fact-boundary",
  "brand-content-preflight-v15-generic-concept-entity-guard",
  "brand-content-preflight-v14-generic-role-entity-guard",
  "brand-content-preflight-v13-common-noun-entity-guard",
  "brand-content-preflight-v12-semantic-self-correction",
  "brand-content-preflight-v11-relational-hard-facts",
  "brand-content-preflight-v10-completed-result-tableau",
  "brand-content-preflight-v9-positive-only-scene-states",
  "brand-content-preflight-v8-hard-fact-consistency",
  "brand-content-preflight-v7-active-editorial-format",
  "brand-content-preflight-v6-treatment-plan",
  "brand-content-preflight-v5-latin-lettering",
  "brand-content-preflight-v4-focal-subject",
  "brand-content-preflight-v3-stable-windows",
  "brand-content-preflight-v2-windowed",
] as const;
export type NarrativeSourceKind = "ai-script" | "creator-script" | "upload-transcript";
export type NarrativeVisualWindow = { text: string; startMs?: number; endMs?: number };

const MAX_ESSENTIAL_OBJECT_LENGTH = 160;
const MAX_HARD_SCENE_ACTION_LENGTH = 240;
// Current Brand Visual compilers sanitize each action at 180 characters before
// provider submission. Split at that effective boundary so schema-valid
// repair cannot preserve text in storage only to lose its tail in the image
// prompt. The wider schema cap remains compatible with historical rows.
const MAX_COMPILED_HARD_SCENE_ACTION_LENGTH = 180;
const MAX_HARD_SCENE_ACTIONS = 12;

const hardSceneFactsSchema = z.object({
  entityTypes: z.array(z.string().trim().min(1).max(120)).max(12),
  ages: z.array(z.string().trim().min(1).max(80)).max(12),
  genders: z.array(z.string().trim().min(1).max(80)).max(12),
  actions: z.array(z.string().trim().min(1).max(MAX_HARD_SCENE_ACTION_LENGTH)).max(MAX_HARD_SCENE_ACTIONS),
  locationTypes: z.array(z.string().trim().min(1).max(160)).max(12),
  timeOfDay: z.string().trim().min(1).max(80).nullable(),
  historicalPeriod: z.string().trim().min(1).max(160).nullable(),
  count: z.number().int().positive().nullable(),
  essentialObjects: z.array(
    z.string().trim().min(1).max(MAX_ESSENTIAL_OBJECT_LENGTH),
  ).max(20),
});

const storyEntitySchema = z.object({
  entityId: z.string().trim().min(1).max(120),
  properName: z.string().trim().min(1).max(160),
  entityType: z.enum(["person", "animal", "object", "place"]),
  durableAttributes: z.array(z.string().trim().min(1).max(160)).min(1).max(16),
  renderingDescription: z.string().trim().min(3).max(500),
  recurringCharacterDescription: z.string().trim().min(3).max(700).nullable().optional(),
  isRealPerson: z.boolean(),
});

const formatRecommendationSchema = z.object({
  visualFormatId: z.enum(VISUAL_FORMAT_IDS),
  reason: z.string().trim().min(1).max(500).refine(
    (reason) => !/\bconflicts?\b|\bincompatible\b|ขัดแย้ง|ใช้ไม่ได้|ไม่รองรับ/iu.test(reason),
    "Format Recommendation must remain optional, non-blocking guidance",
  ),
}).nullable();

const analysisSchema = z.object({
  contentDomain: z.string().trim().min(1).max(160),
  dominantNarrativeMode: z.string().trim().min(1).max(500),
  suggestedVisualFormatId: z.enum(VISUAL_FORMAT_IDS),
  rankedTreatmentPresetIds: z.array(z.enum(TREATMENT_PRESET_IDS)).length(3)
    .refine((ids) => new Set(ids).size === ids.length, "Treatment ranking must contain three distinct presets"),
  treatmentRecommendationRationale: z.string().trim().min(1).max(700),
  formatRecommendation: formatRecommendationSchema,
  storyEntities: z.array(storyEntitySchema).max(60).superRefine((entities, context) => {
    const ids = new Set<string>();
    entities.forEach((entity, index) => {
      if (ids.has(entity.entityId)) {
        context.addIssue({ code: "custom", path: [index, "entityId"], message: "Story Entity IDs must be unique" });
      }
      ids.add(entity.entityId);
      const properName = entity.properName.trim().toLocaleLowerCase();
      if (
        entity.renderingDescription.toLocaleLowerCase().includes(properName)
        || entity.recurringCharacterDescription?.toLocaleLowerCase().includes(properName)
      ) {
        context.addIssue({
          code: "custom",
          path: [index, "renderingDescription"],
          message: "Entity Rendering Description cannot contain a proper name",
        });
      }
    });
  }),
  beats: z.array(z.object({
    beatKey: z.string().trim().min(1).max(120),
    sourceExcerpt: z.string().trim().min(1).max(1_000),
    startMs: z.number().int().min(0).optional(),
    endMs: z.number().int().positive().optional(),
    subject: z.string().trim().min(1).max(500),
    action: z.string().trim().min(1).max(500),
    setting: z.string().trim().min(1).max(500),
    emotion: z.string().trim().min(1).max(300),
    emphasis: z.string().trim().min(1).max(500),
    hardSceneFacts: hardSceneFactsSchema,
    entityRefs: z.array(z.string().trim().min(1).max(120)).max(20),
    sceneIntensity: z.string().trim().min(1).max(160),
    safetyBoundary: z.enum(["none", "medical-illustration", "real-person-context-only"]),
    policyApplicability: z.enum(["applied", "not-applicable", "story-conflict"]).optional(),
    policyConflict: z.string().trim().max(300).optional(),
    sceneContentPolicy: z.object({
      locale: z.enum(["narrative", "thai", "asian", "european", "global"]),
      people: z.enum(["narrative", "avoid-visible-people"]),
    }).optional(),
    policyFallbackApplied: z.boolean().optional(),
  })).min(1).max(120).superRefine((beats, context) => {
    const keys = new Set<string>();
    beats.forEach((beat, index) => {
      if (keys.has(beat.beatKey)) {
        context.addIssue({ code: "custom", message: "Visual Beat keys must be unique", path: [index, "beatKey"] });
      }
      keys.add(beat.beatKey);
    });
  }),
}).superRefine((analysis, context) => {
  const entities = new Map(analysis.storyEntities.map((entity) => [entity.entityId, entity]));
  const referenceCounts = new Map<string, number>();
  const contentDomain = analysis.contentDomain.toLocaleLowerCase();
  analysis.storyEntities.forEach((entity) => {
    if (contentDomain.includes(entity.properName.toLocaleLowerCase())) {
      context.addIssue({
        code: "custom",
        path: ["contentDomain"],
        message: "Provider-facing content domain must not contain a proper name",
      });
    }
  });
  analysis.beats.forEach((beat, beatIndex) => {
    // Checked field by field, not over one joined string (#353). The joined form reported
    // EVERY hit at `subject`, so a name left in `setting` sent the model back to rewrite
    // `subject` — it "fixed" a clean field, the real one kept the name, and all three
    // self-correction attempts failed on the same beat. Per-field paths also stop a
    // two-word name from matching across a field boundary that the join invented.
    const renderingFields: Array<{ path: Array<string | number>; text: string }> = [
      { path: ["subject"], text: beat.subject },
      { path: ["action"], text: beat.action },
      { path: ["setting"], text: beat.setting },
      { path: ["emotion"], text: beat.emotion },
      { path: ["emphasis"], text: beat.emphasis },
      { path: ["sceneIntensity"], text: beat.sceneIntensity },
      ...beat.hardSceneFacts.entityTypes.map((text, index) => ({ path: ["hardSceneFacts", "entityTypes", index], text })),
      ...beat.hardSceneFacts.ages.map((text, index) => ({ path: ["hardSceneFacts", "ages", index], text })),
      ...beat.hardSceneFacts.genders.map((text, index) => ({ path: ["hardSceneFacts", "genders", index], text })),
      ...beat.hardSceneFacts.actions.map((text, index) => ({ path: ["hardSceneFacts", "actions", index], text })),
      ...beat.hardSceneFacts.locationTypes.map((text, index) => ({ path: ["hardSceneFacts", "locationTypes", index], text })),
      { path: ["hardSceneFacts", "timeOfDay"], text: beat.hardSceneFacts.timeOfDay ?? "" },
      { path: ["hardSceneFacts", "historicalPeriod"], text: beat.hardSceneFacts.historicalPeriod ?? "" },
      ...beat.hardSceneFacts.essentialObjects.map((text, index) => ({ path: ["hardSceneFacts", "essentialObjects", index], text })),
    ];
    const joinedRenderingFields = renderingFields.map((field) => field.text).join(" ").toLocaleLowerCase();
    analysis.storyEntities.forEach((entity) => {
      const properName = entity.properName.toLocaleLowerCase();
      if (!properName) return;
      let reportedField = false;
      renderingFields.forEach((field) => {
        if (!field.text.toLocaleLowerCase().includes(properName)) return;
        reportedField = true;
        context.addIssue({
          code: "custom",
          path: ["beats", beatIndex, ...field.path],
          // Naming the offending value is what makes the correction prompt actionable —
          // the model cannot remove a name it was never told. Telemetry records only the
          // path and code, so the script's own text stays out of the diagnostic string.
          message: `Provider-facing beat field must use the Entity Rendering Description "${entity.renderingDescription}", not the proper name "${entity.properName}"`,
        });
      });
      // Safety net, deliberately kept: a multi-word name can straddle two fields
      // ("…the founder Sam" + "Lee explains…") so that no single field contains it while
      // the provider still receives the whole name. Dropping this when the checks moved
      // per-field would have quietly loosened the policy, so the joined form still
      // refuses — reported at `subject`, exactly where it was reported before.
      if (!reportedField && joinedRenderingFields.includes(properName)) {
        context.addIssue({
          code: "custom",
          path: ["beats", beatIndex, "subject"],
          message: `Provider-facing beat fields must not spell out the proper name "${entity.properName}" across adjacent fields`,
        });
      }
    });
    beat.entityRefs.forEach((entityId, refIndex) => {
      const entity = entities.get(entityId);
      if (!entity) {
        context.addIssue({
          code: "custom",
          path: ["beats", beatIndex, "entityRefs", refIndex],
          message: "Visual Beat references an unknown Story Entity",
        });
        return;
      }
      referenceCounts.set(entityId, (referenceCounts.get(entityId) ?? 0) + 1);
      if (beat.safetyBoundary === "real-person-context-only" && entity.isRealPerson) {
        context.addIssue({
          code: "custom",
          path: ["beats", beatIndex, "entityRefs", refIndex],
          message: "Real-person context-only imagery cannot render the identified real person",
        });
      }
    });
  });
  analysis.storyEntities.forEach((entity, entityIndex) => {
    if (entity.recurringCharacterDescription && (referenceCounts.get(entity.entityId) ?? 0) < 2) {
      context.addIssue({
        code: "custom",
        path: ["storyEntities", entityIndex, "recurringCharacterDescription"],
        message: "Recurring Character Description requires multiple Visual Beats",
      });
    }
  });
});

export type ContentPreflightAnalysis = z.infer<typeof analysisSchema>;

export type SuggestedTreatment = TreatmentPin & {
  label: string;
  rationale: string;
};

export type ContentPreflightAnalyzer = {
  analyze(input: {
    kind: NarrativeSourceKind;
    text: string;
    windows: NarrativeVisualWindow[];
    sceneContentPolicy?: SceneContentPolicy;
  }): Promise<ContentPreflightAnalysis>;
};

export type ResolvedVisualBeat = ContentPreflightAnalysis["beats"][number] & {
  id: string;
  status: string;
  existingAssetUrl: string | null;
};

export type ResolvedContentPreflight = {
  id: string;
  sourceHash: string;
  contentDomain: string;
  dominantNarrativeMode: string;
  suggestedVisualFormatId: VisualFormatId;
  suggestedTreatment: SuggestedTreatment;
  /** Derived server-side from the first-ranked treatment and the recommended
   * Visual Format — never returned by the model, never part of its schema.
   * Null when no ACTIVE Style Pack uses that treatment. */
  suggestedStylePackId: StylePackId | null;
  rankedTreatmentPresetIds: TreatmentPresetId[];
  storyEntities: ContentPreflightAnalysis["storyEntities"];
  formatRecommendation: ContentPreflightAnalysis["formatRecommendation"];
  visualBeats: ResolvedVisualBeat[];
  sceneContentPolicy: SceneContentPolicy;
  policyWarnings: SceneContentPolicyWarning[];
  cached: boolean;
};

/** Exact story windows owned by one immutable preflight. The worker consumes
 * this same ordered list when it lays B-roll onto the TTS timeline. */
export async function narrativeVisualWindowsForPreflight(input: {
  userId: string;
  projectId: string;
  preflightId: string;
}): Promise<NarrativeVisualWindow[]> {
  const beats = await prisma.projectVisualBeat.findMany({
    where: {
      userId: input.userId,
      projectId: input.projectId,
      preflightId: input.preflightId,
    },
    orderBy: { sequence: "asc" },
    select: { sequence: true, startMs: true, endMs: true, beatJson: true },
  });
  if (beats.length === 0 || beats.some((beat, index) => beat.sequence !== index)) {
    throw new ContentPreflightError("INVALID_ANALYSIS", "ข้อมูลฉากมีลำดับไม่ครบ");
  }
  const windows = beats.map((beat) => {
    let sourceExcerpt = "";
    try {
      const parsed = JSON.parse(beat.beatJson) as { sourceExcerpt?: unknown };
      sourceExcerpt = typeof parsed.sourceExcerpt === "string" ? parsed.sourceExcerpt : "";
    } catch {}
    return {
      text: sourceExcerpt,
      ...(beat.startMs !== null ? { startMs: beat.startMs } : {}),
      ...(beat.endMs !== null ? { endMs: beat.endMs } : {}),
    };
  });
  const normalized = normalizedWindows(windows);
  if (normalized.length !== beats.length) {
    throw new ContentPreflightError("INVALID_ANALYSIS", "ข้อมูลช่วงเนื้อหาสำหรับแต่ละฉากไม่ครบ");
  }
  return normalized;
}

export class ContentPreflightError extends Error {
  constructor(
    readonly code:
      | "NOT_FOUND"
      | "INVALID_SOURCE"
      | "ANALYZER_UNAVAILABLE"
      | "INVALID_ANALYSIS"
      | "NARRATIVE_MISMATCH"
      | "KEY_REQUIRED"
      | "TEXT_QUOTA",
    message: string,
    readonly diagnostic?: string,
  ) {
    super(message);
    this.name = "ContentPreflightError";
  }
}

export function contentPreflightFailureDetails(
  error: unknown,
): { message: string; code: string } | null {
  if (!(error instanceof ContentPreflightError)) return null;
  return {
    message: error.message,
    code: "CONTENT_PREFLIGHT_" + error.code,
  };
}

/** Production adapter for the external text-model seam. It reserves one call
 * only when resolveContentPreflight has a cache miss; analysis itself never
 * consumes image allowance or credits. */
type ContentPreflightTextGenerator = typeof geminiGenerateText;
const MAX_CONTENT_PREFLIGHT_SEMANTIC_ATTEMPTS = 3;

/** Stable failure classes for `brand_visual_preflight_invalid`. They are what a
 * triage query groups by, so the free-text diagnostic never has to be parsed to
 * tell a provider outcome apart from a schema outcome. */
export type ContentPreflightFailureReason =
  | "empty_provider_response"
  | "unparsable_json"
  | "beat_count_mismatch"
  | "schema_invalid";

/** Per-attempt cap for the recorded diagnostic. Three capped entries plus the
 * separators stay inside the 1,200-char property budget, so the final attempt
 * can no longer be truncated away by a verbose earlier one. */
const MAX_ATTEMPT_DIAGNOSTIC_LENGTH = 380;

/** Normalize a window text or a claimed excerpt for comparison. The analyzer is asked to
 * copy the window text verbatim; whitespace is the only difference worth forgiving. */
function normalizedExcerpt(value: string | null | undefined): string {
  return (value ?? "").replace(/\s+/gu, " ").trim();
}

/** Drop surplus beats when the analyzer returns more than one per window (HERO-26).
 *
 * Production never saw the analyzer come back SHORT. It came back over, almost always by
 * exactly one — 27/26, 40/39, 42/41, 52/51, 61/60 — on every one of the three attempts,
 * so the self-correction loop could not clear it and the video was refused. Counting to
 * forty-one is the part a language model does not do on demand.
 *
 * Beats are positional: `resolveContentPreflight` overwrites each beat's `sourceExcerpt`,
 * `startMs` and `endMs` from `windows[index]`. A surplus beat is therefore spare material,
 * and dropping it is safe — but only if every window keeps the beat written FOR it. A
 * blind `slice` would hand window 3 the beat written for window 2 whenever the surplus sat
 * in the middle, and since the excerpt is overwritten by index nothing downstream could
 * ever notice.
 *
 * So the excerpt the analyzer was told to copy is used to place the beats, and the blind
 * trailing trim is the fallback for a model that paraphrased instead of copying. The
 * fallback matches every shape production has recorded, and for that input the alternative
 * today is a failed job.
 *
 * Returns null when there is nothing to trim, so the caller's count check still refuses a
 * SHORT analysis: a window with no beat has no material and filling it would invent a
 * scene.
 */
export function trimSurplusVisualBeats<T extends { sourceExcerpt?: string | null }>(
  beats: readonly T[],
  windows: readonly NarrativeVisualWindow[],
): T[] | null {
  if (beats.length <= windows.length) return null;
  const remaining = [...beats];
  const placed: T[] = [];
  for (const window of windows) {
    const wanted = normalizedExcerpt(window.text);
    const match = remaining.findIndex((beat) => normalizedExcerpt(beat.sourceExcerpt) === wanted);
    if (match === -1) return beats.slice(0, windows.length);
    placed.push(remaining[match]);
    remaining.splice(0, match + 1);
  }
  return placed;
}

function contentPreflightValidationFeedback(error: z.ZodError): string {
  return error.issues
    .slice(0, 8)
    .map((issue) => `${issue.path.join(".") || "root"}: ${issue.message}`)
    .join("; ")
    .slice(0, 1_200);
}

const GENERIC_STORY_ENTITY_NAMES = new Set([
  "ai agent",
  "ai assistant",
  "booking system",
  "gym booking system",
  "software company",
  "trusted person",
  "supportive person",
  "trusted adult",
  "supportive adult",
  "pi",
]);

/** Story Entities are durable named identities, never ordinary English roles
 * or props. A lowercase Latin phrase such as `son`, `tablet`, or
 * `another AI system` is therefore a provider classification error. Keep Thai
 * and other uncased scripts eligible, and keep explicitly styled Latin names
 * that begin with a capital or digit. This guard must run before proper-name
 * redaction: otherwise `son` is also found inside `person` and corrupts the
 * provider-facing sentence while trying to remove a name that was never one. */
function isGenericStoryEntityName(value: string): boolean {
  const trimmed = value.trim();
  return GENERIC_STORY_ENTITY_NAMES.has(normalizedStoryEntityName(trimmed))
    || /^[a-z]/u.test(trimmed);
}

function normalizedStoryEntityName(value: string): string {
  return value
    .trim()
    .toLocaleLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .replace(/^(?:a|an|the)\s+/u, "")
    .replace(/\s+/gu, " ")
    .trim();
}

function escapedRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Replace a proper name, preferring a complete token/phrase so a name such as `Sam`
 * does not mutate ordinary words such as `same`.
 *
 * The token pass alone is not enough (#353). Validation rejects a provider-facing field
 * on a BARE SUBSTRING match (`renderingFields.includes(properName)`), with no
 * word-boundary requirement — and Thai is written without spaces between words, so a Thai
 * proper name sitting inside Thai prose never has a non-letter neighbour. The token pass
 * was therefore a guaranteed no-op on exactly the text validation was about to refuse:
 * repair changed nothing, all three self-correction attempts failed identically, and the
 * job died with CONTENT_PREFLIGHT_INVALID_ANALYSIS. That was 46 of 57 analyzer failures in
 * prod, landing mostly on first-time users writing an ordinary Thai script.
 *
 * So the invariant is: whatever validation rejects, repair must be able to clear. The
 * token pass runs first and, whenever it succeeds, behaviour is byte-for-byte what it was.
 * Only when the name still survives as a substring — the case validation will refuse —
 * does this fall through to validation's own definition. That can catch a name embedded in
 * a longer word, but the alternative for that same input today is a failed job. */
function replaceProperName(value: string, properName: string, replacement: string): string {
  const trimmed = properName.trim();
  const escaped = escapedRegExp(trimmed);
  if (!escaped) return value;
  const tokenReplaced = value.replace(
    new RegExp(`(^|[^\\p{L}\\p{N}])${escaped}(?=$|[^\\p{L}\\p{N}])`, "giu"),
    (_match, prefix: string) => `${prefix}${replacement}`,
  );
  if (!tokenReplaced.toLocaleLowerCase().includes(trimmed.toLocaleLowerCase())) return tokenReplaced;
  // Pad when the name was glued between letters, which is the normal shape in Thai. Without
  // it the replacement fuses into its neighbours ("…ของa middle-aged manสตูดิโอ") and the
  // image provider receives one unreadable token instead of a phrase. tidyRepairedDescription
  // collapses any doubled spacing afterwards.
  return tokenReplaced.replace(
    new RegExp(`(.?)${escaped}(.?)`, "giu"),
    (_match, before: string, after: string) => {
      const padBefore = before && /[\p{L}\p{N}]/u.test(before) && replacement ? " " : "";
      const padAfter = after && /[\p{L}\p{N}]/u.test(after) && replacement ? " " : "";
      return `${before}${padBefore}${replacement}${padAfter}${after}`;
    },
  );
}

function tidyRepairedDescription(value: string): string {
  return value
    .replace(/^[\s,;:–—-]+/u, "")
    .replace(/\s+([,.;:])/gu, "$1")
    .replace(/\s+/gu, " ")
    .trim();
}

/** Preserve an explicit Hard Scene Fact while fitting the bounded provider
 * schema. Truncating here could silently remove a quantity or relationship,
 * so an overlong fact becomes adjacent word-boundary chunks instead. The
 * schema still fails closed when the resulting array exceeds its item limit. */
function splitBoundedProviderFact(value: string, maxLength: number): string[] {
  const chunks: string[] = [];
  let remaining = value;
  while (remaining.length > maxLength) {
    let splitAt = remaining.lastIndexOf(" ", maxLength);
    if (splitAt <= 0) splitAt = maxLength;
    // Avoid separating a UTF-16 surrogate pair when a provider emits an emoji
    // or another non-BMP code point inside otherwise English provider prose.
    if (
      splitAt > 0
      && splitAt < remaining.length
      && /[\uD800-\uDBFF]/u.test(remaining[splitAt - 1])
      && /[\uDC00-\uDFFF]/u.test(remaining[splitAt])
    ) {
      splitAt -= 1;
    }
    const chunk = remaining.slice(0, splitAt).trim();
    if (chunk) chunks.push(chunk);
    remaining = remaining.slice(splitAt).trim();
  }
  if (remaining) chunks.push(remaining);
  return chunks;
}

function boundedHardSceneActions(actions: unknown[]): unknown[] {
  return actions.flatMap((action) => {
    if (typeof action !== "string") return [action];
    const chunks = splitBoundedProviderFact(
      action,
      MAX_COMPILED_HARD_SCENE_ACTION_LENGTH,
    );
    // Preserve an empty value so schema min(1) rejects it instead of silently
    // erasing a malformed Hard Scene Fact.
    return chunks.length > 0 ? chunks : [action];
  });
}

/** Normalize action facts to the tightest current downstream prompt boundary
 * before schema admission. The storage schema remains wider for historical
 * compatibility, while an expanded array beyond its item limit remains
 * invalid and enters the provider correction loop without losing any fact. */
function repairContentPreflightActionBounds(candidate: unknown): unknown {
  if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) return candidate;
  const record = candidate as Record<string, unknown>;
  if (!Array.isArray(record.beats)) return candidate;
  return {
    ...record,
    beats: record.beats.map((value) => {
      if (!value || typeof value !== "object" || Array.isArray(value)) return value;
      const beat = value as Record<string, unknown>;
      if (
        !beat.hardSceneFacts
        || typeof beat.hardSceneFacts !== "object"
        || Array.isArray(beat.hardSceneFacts)
      ) return value;
      const hardSceneFacts = beat.hardSceneFacts as Record<string, unknown>;
      if (!Array.isArray(hardSceneFacts.actions)) return value;
      return {
        ...beat,
        hardSceneFacts: {
          ...hardSceneFacts,
          actions: boundedHardSceneActions(hardSceneFacts.actions),
        },
      };
    }),
  };
}

/** Gemini occasionally promotes generic roles into Story Entities and copies
 * internal proper-name linkage into provider-facing prose. Retrying the same
 * prompt is unreliable for that mechanically repairable output. This pass is
 * deliberately applied only after normal schema validation fails: valid model
 * output remains byte-for-byte unchanged, while generic linkage is removed and
 * genuine named entities keep their safe durable descriptions. */
function repairContentPreflightSemantics(candidate: unknown): unknown {
  if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) return candidate;
  const record = candidate as Record<string, unknown>;
  if (!Array.isArray(record.storyEntities) || !Array.isArray(record.beats)) return candidate;

  const retainedIds = new Set<string>();
  const retainedEntities = record.storyEntities.filter((value) => {
    if (!value || typeof value !== "object" || Array.isArray(value)) return true;
    const entity = value as Record<string, unknown>;
    const properName = typeof entity.properName === "string" ? entity.properName : "";
    const entityId = typeof entity.entityId === "string" ? entity.entityId : "";
    if (isGenericStoryEntityName(properName)) {
      return false;
    }
    // Structured JSON enforces the field shape but cannot express unique IDs.
    // Keep the first definition deterministically so every retained reference
    // resolves to one stable Story Entity instead of exhausting model retries.
    if (entityId && retainedIds.has(entityId)) return false;
    if (entityId) retainedIds.add(entityId);
    return true;
  });

  const properNames = retainedEntities.flatMap((value) => {
    if (!value || typeof value !== "object" || Array.isArray(value)) return [];
    const properName = (value as Record<string, unknown>).properName;
    return typeof properName === "string" && properName.trim() ? [properName.trim()] : [];
  });
  const storyEntities = retainedEntities.map((value) => {
    if (!value || typeof value !== "object" || Array.isArray(value)) return value;
    const entity = value as Record<string, unknown>;
    const entityType = typeof entity.entityType === "string" ? entity.entityType : "entity";
    const durableAttributes = Array.isArray(entity.durableAttributes)
      ? entity.durableAttributes.filter((attribute): attribute is string => typeof attribute === "string")
      : [];
    const fallback = tidyRepairedDescription(
      `${entityType === "object" ? "an" : "a"} ${entityType} ${durableAttributes.join(", ")}`,
    );
    const cleanDescription = (value: unknown): unknown => {
      if (typeof value !== "string") return value;
      const cleaned = tidyRepairedDescription(
        properNames.reduce((result, properName) => (
          replaceProperName(result, properName, "")
        ), value),
      );
      return cleaned.length >= 3 ? cleaned : fallback;
    };
    return {
      ...entity,
      renderingDescription: cleanDescription(entity.renderingDescription),
      recurringCharacterDescription: entity.recurringCharacterDescription === null
        ? null
        : cleanDescription(entity.recurringCharacterDescription),
    };
  });

  const replacements = storyEntities.flatMap((value) => {
    if (!value || typeof value !== "object" || Array.isArray(value)) return [];
    const entity = value as Record<string, unknown>;
    if (typeof entity.properName !== "string" || typeof entity.renderingDescription !== "string") return [];
    return [{ properName: entity.properName, description: entity.renderingDescription }];
  });
  const cleanProviderText = (value: unknown): unknown => {
    if (typeof value !== "string") return value;
    return tidyRepairedDescription(replacements.reduce((result, entity) => (
      replaceProperName(result, entity.properName, entity.description)
    ), value));
  };

  const beats = record.beats.map((value, beatIndex) => {
    if (!value || typeof value !== "object" || Array.isArray(value)) return value;
    const beat = value as Record<string, unknown>;
    const hardSceneFacts = beat.hardSceneFacts && typeof beat.hardSceneFacts === "object"
      && !Array.isArray(beat.hardSceneFacts)
      ? beat.hardSceneFacts as Record<string, unknown>
      : null;
    const cleanStringArray = (items: unknown): unknown => Array.isArray(items)
      ? items.map(cleanProviderText)
      : items;
    const cleanBoundedActions = (items: unknown): unknown => {
      if (!Array.isArray(items)) return items;
      return boundedHardSceneActions(items.map(cleanProviderText));
    };
    const cleanEssentialObjects = (items: unknown): unknown => Array.isArray(items)
      ? items.flatMap((item) => {
        const cleaned = cleanProviderText(item);
        return typeof cleaned === "string"
          ? splitBoundedProviderFact(cleaned, MAX_ESSENTIAL_OBJECT_LENGTH)
          : [cleaned];
      })
      : items;
    return {
      ...beat,
      // The provider's key is never authoritative: resolveContentPreflight
      // binds each response Beat to the ordered input window immediately after
      // analysis. Re-index here so duplicate model keys cannot reject an
      // otherwise complete upload analysis.
      beatKey: `window-${beatIndex}`,
      subject: cleanProviderText(beat.subject),
      action: cleanProviderText(beat.action),
      setting: cleanProviderText(beat.setting),
      emotion: cleanProviderText(beat.emotion),
      emphasis: cleanProviderText(beat.emphasis),
      sceneIntensity: cleanProviderText(beat.sceneIntensity),
      ...(hardSceneFacts ? {
        hardSceneFacts: {
          ...hardSceneFacts,
          entityTypes: cleanStringArray(hardSceneFacts.entityTypes),
          ages: cleanStringArray(hardSceneFacts.ages),
          genders: cleanStringArray(hardSceneFacts.genders),
          actions: cleanBoundedActions(hardSceneFacts.actions),
          locationTypes: cleanStringArray(hardSceneFacts.locationTypes),
          timeOfDay: cleanProviderText(hardSceneFacts.timeOfDay),
          historicalPeriod: cleanProviderText(hardSceneFacts.historicalPeriod),
          essentialObjects: cleanEssentialObjects(hardSceneFacts.essentialObjects),
        },
      } : {}),
      entityRefs: Array.isArray(beat.entityRefs)
        ? beat.entityRefs.filter((entityId) => (
          typeof entityId === "string"
            && retainedIds.has(entityId)
          ))
        : beat.entityRefs,
    };
  });

  const referenceCounts = new Map<string, number>();
  beats.forEach((value) => {
    if (!value || typeof value !== "object" || Array.isArray(value)) return;
    const entityRefs = (value as Record<string, unknown>).entityRefs;
    if (!Array.isArray(entityRefs)) return;
    entityRefs.forEach((entityId) => {
      if (typeof entityId === "string") {
        referenceCounts.set(entityId, (referenceCounts.get(entityId) ?? 0) + 1);
      }
    });
  });
  const recurrenceRepairedEntities = storyEntities.map((value) => {
    if (!value || typeof value !== "object" || Array.isArray(value)) return value;
    const entity = value as Record<string, unknown>;
    if (
      entity.recurringCharacterDescription
      && typeof entity.entityId === "string"
      && (referenceCounts.get(entity.entityId) ?? 0) < 2
    ) {
      return { ...entity, recurringCharacterDescription: null };
    }
    return entity;
  });

  const rankedTreatmentPresetIds = (() => {
    if (!Array.isArray(record.rankedTreatmentPresetIds)) return record.rankedTreatmentPresetIds;
    const supported = new Set<string>(TREATMENT_PRESET_IDS);
    const ranked = record.rankedTreatmentPresetIds.filter((value): value is string => (
      typeof value === "string" && supported.has(value)
    ));
    const unique = [...new Set(ranked)];
    for (const fallback of TREATMENT_PRESET_IDS) {
      if (unique.length >= 3) break;
      if (!unique.includes(fallback)) unique.push(fallback);
    }
    return unique.slice(0, 3);
  })();
  const formatRecommendation = formatRecommendationSchema.safeParse(record.formatRecommendation);

  return {
    ...record,
    contentDomain: cleanProviderText(record.contentDomain),
    storyEntities: recurrenceRepairedEntities,
    beats,
    rankedTreatmentPresetIds,
    // Recommendation is optional guidance. If the provider phrases it as a
    // blocking incompatibility, omit it rather than rejecting the authoritative
    // Beat plan or weakening the format-selection contract.
    formatRecommendation: formatRecommendation.success ? formatRecommendation.data : null,
  };
}

function contentPreflightResponseJsonSchema(): Record<string, unknown> {
  const hardSceneFacts = {
    type: "object",
    additionalProperties: false,
    properties: {
      entityTypes: { type: "array", items: { type: "string" } },
      ages: { type: "array", items: { type: "string" } },
      genders: { type: "array", items: { type: "string" } },
      actions: { type: "array", items: { type: "string" } },
      locationTypes: { type: "array", items: { type: "string" } },
      timeOfDay: { anyOf: [{ type: "string" }, { type: "null" }] },
      historicalPeriod: { anyOf: [{ type: "string" }, { type: "null" }] },
      count: { anyOf: [{ type: "integer", minimum: 1 }, { type: "null" }] },
      essentialObjects: { type: "array", items: { type: "string" } },
    },
    required: [
      "entityTypes", "ages", "genders", "actions", "locationTypes",
      "timeOfDay", "historicalPeriod", "count", "essentialObjects",
    ],
  };
  const beat = {
    type: "object",
    additionalProperties: false,
    properties: {
      beatKey: { type: "string" },
      sourceExcerpt: { type: "string" },
      startMs: { type: "integer", minimum: 0 },
      endMs: { type: "integer", minimum: 1 },
      subject: { type: "string" },
      action: { type: "string" },
      setting: { type: "string" },
      emotion: { type: "string" },
      emphasis: { type: "string" },
      hardSceneFacts,
      entityRefs: { type: "array", items: { type: "string" } },
      sceneIntensity: { type: "string" },
      safetyBoundary: {
        type: "string",
        enum: ["none", "medical-illustration", "real-person-context-only"],
      },
      policyApplicability: {
        type: "string",
        enum: ["applied", "not-applicable", "story-conflict"],
      },
      policyConflict: { type: "string" },
    },
    required: [
      "beatKey",
      "sourceExcerpt",
      "subject",
      "action",
      "setting",
      "emotion",
      "emphasis",
      "hardSceneFacts",
      "entityRefs",
      "sceneIntensity",
      "safetyBoundary",
    ],
  };
  return {
    type: "object",
    additionalProperties: false,
    properties: {
      contentDomain: { type: "string" },
      dominantNarrativeMode: { type: "string" },
      suggestedVisualFormatId: { type: "string", enum: [...VISUAL_FORMAT_IDS] },
      rankedTreatmentPresetIds: {
        type: "array",
        items: { type: "string", enum: [...TREATMENT_PRESET_IDS] },
        minItems: 3,
        maxItems: 3,
      },
      treatmentRecommendationRationale: { type: "string" },
      formatRecommendation: {
        anyOf: [{
          type: "object",
          additionalProperties: false,
          properties: {
            visualFormatId: { type: "string", enum: [...VISUAL_FORMAT_IDS] },
            reason: { type: "string" },
          },
          required: ["visualFormatId", "reason"],
        }, { type: "null" }],
      },
      storyEntities: {
        type: "array",
        items: {
          type: "object",
          additionalProperties: false,
          properties: {
            entityId: { type: "string" },
            properName: { type: "string" },
            entityType: { type: "string", enum: ["person", "animal", "object", "place"] },
            durableAttributes: { type: "array", items: { type: "string" } },
            renderingDescription: { type: "string" },
            recurringCharacterDescription: { anyOf: [{ type: "string" }, { type: "null" }] },
            isRealPerson: { type: "boolean" },
          },
          required: [
            "entityId", "properName", "entityType", "durableAttributes",
            "renderingDescription", "recurringCharacterDescription", "isRealPerson",
          ],
        },
      },
      beats: {
        type: "array",
        items: beat,
        // Do not add minItems/maxItems here. Gemini expands constraints for
        // this deeply nested item schema and rejects requests at five or more
        // beats as "too many states for serving". The prompt requests the
        // exact count and resolveContentPreflight enforces it before storage.
      },
    },
    required: [
      "contentDomain", "dominantNarrativeMode", "suggestedVisualFormatId",
      "rankedTreatmentPresetIds", "treatmentRecommendationRationale",
      "formatRecommendation", "storyEntities", "beats",
    ],
  };
}

export function createGeminiContentPreflightAnalyzer(
  userId: string,
  generateText: ContentPreflightTextGenerator = geminiGenerateText,
): ContentPreflightAnalyzer {
  return {
    async analyze(input) {
      const user = await prisma.user.findUnique({
        where: { id: userId },
        select: { geminiKey: true, plan: true },
      });
      if (!user) throw new ContentPreflightError("NOT_FOUND", "ไม่พบบัญชีนี้");
      let key: string;
      let mode: "managed" | "byok";
      try {
        const resolved = resolveGeminiKey(user);
        key = resolved.key;
        mode = resolved.mode;
      } catch (error) {
        if (error instanceof KeyRequiredError) {
          throw new ContentPreflightError("KEY_REQUIRED", "กรุณาเชื่อม Gemini ก่อนวิเคราะห์เนื้อหา");
        }
        throw error;
      }
      const reservation = await reserveAiTextCall(userId, { enforce: mode === "managed" });
      if (!reservation.allowed) {
        throw new ContentPreflightError("TEXT_QUOTA", reservation.message || "ใช้สิทธิ์วิเคราะห์ข้อความครบแล้ว");
      }

      const policyPrompt = sceneContentPolicyPromptBlock(
        sceneContentPolicyFromPreference(input.sceneContentPolicy),
      );
      const basePrompt = [
        "Analyze this Narrative Source for a vertical short-form video.",
        "Return one JSON object only. Do not wrap it in markdown.",
        `sourceKind: ${input.kind}`,
        `Choose suggestedVisualFormatId from: ${VISUAL_FORMAT_IDS.join(", ")}.`,
        `Rank exactly three distinct treatment IDs from: ${TREATMENT_PRESET_IDS.join(", ")}. The first ID is the single recommendation for the whole video.`,
        "Choose treatment from the Dominant Narrative Mode governing the whole Narrative Source. Never choose from one keyword, quotation, example or isolated metaphor. A ghost metaphor in a business explainer is not supernatural horror; a continuing supernatural frame may be.",
        // Without this the ranking collapses into a monoculture: `expert-clarity`
        // was first-ranked for 79% of pins on prod, including ghost, history and
        // news sources whose frame governs the whole script. The rule names when
        // a neutral explainer may win rather than adding per-genre keywords —
        // the decision stays the Dominant Narrative Mode.
        "expert-clarity and practical-documentary are the neutral last resort: rank one first only when the Dominant Narrative Mode is a plain explanation with no supernatural, historical, investigative, emotional human-story, product or business-technology frame. When such a frame governs the whole source, the matching preset must rank first.",
        "The server owns treatment versions. Return IDs only and never invent a treatment label, prompt or version.",
        "A Format Recommendation is optional guidance only. Return null when the inherited format is already strong. Never describe another qualified format as a conflict, warning or generation requirement.",
        "Resolve recurring named people, animals, objects and places as Story Entities. properName is an internal linkage key only. renderingDescription must lead with an unambiguous positive entity type and durable attributes; never use a bare proper name as the rendering description and never rely on negation such as 'not a gorilla'.",
        "Do not create Story Entities for generic roles or types such as AI Agent, company, customer, employee, software or a job title unless the Narrative Source explicitly gives that one entity a unique proper name.",
        "When the source follows the same unnamed person across beats, repeat one consistent physical description, clothing and setting in those beat fields without creating a named Story Entity. Preserve source-stated attributes; keep any invented visual details neutral and consistent. This is visual continuity, not a guarantee of exact face identity.",
        "Create recurringCharacterDescription only when the same entity appears in at least two beats. It preserves semantic type and durable attributes, not face identity.",
        "For every beat, separate explicit Hard Scene Facts from flexible art direction. Preserve entity type, stated age/gender, action, location type, time of day, historical period, count and essential objects exactly when the source states them.",
        "Use hardSceneFacts.count only for one homogeneous counted entity set, such as two hands or three boats. Keep bottles, drops, lamps, bags and other objects with different quantities in essentialObjects with each quantity written explicitly.",
        "When Hard Scene Facts specify an exact count, every flexible field must describe that same counted set. Keep supporting scenery sparse and inanimate; words such as busy, crowd, fleet, group or scale must not imply additional instances of the counted entity.",
        "State visible quantities inside each essentialObjects value when the source establishes them, such as exactly one water glass or exactly three circles.",
        "Preserve the complete source-to-target action relationship inside Hard Scene Facts. Keep source and target entities, shared ownership, physical contact, direction and destination together in hardSceneFacts.actions and repeat visible object quantities and relationships in essentialObjects; never shorten these to a generic verb or bare object.",
        "When a source says an unwanted action has stopped after verification, preserve the completed result in Hard Scene Facts and stage the subject after verification with hands resting away from the mechanism.",
        "When the source does not explicitly require readable wording, express choices, workflow and evidence through blank physical objects and spatial relationships. Use solid-color tiles, object silhouettes and circular markers instead of introducing a checklist, dashboard, timeline, document wall or records page.",
        "Use safetyBoundary medical-illustration for generated health, medical or child-care explanation. Pixels must not carry actionable dosage, exact test readings, exact treatment steps or clinically authoritative anatomy.",
        "Use safetyBoundary real-person-context-only for news/legal/crime conduct involving an identifiable real person. Build contextual non-identifying imagery and do not reference that real-person Story Entity in entityRefs. Fictional people may be depicted normally.",
        `Return exactly ${input.windows.length} beats, one for each supplied B-roll window, in the same order. Use beatKey window-0, window-1, and so on.`,
        // The image model renders lettering as authentic-looking nonsense in some
        // writing systems, and it has no negative-prompt channel to suppress that
        // with (z-image-turbo is `negativePromptDelivery: "ignored"`). The only
        // channel that reaches it is the positive prompt, and the positive prompt
        // is built from these beats — so the one safe place to intervene is what
        // is requested, never how it is rendered.
        //
        // The failure mode is a writing system, not a subject: the 8-image probe
        // of 2026-08-10 rendered English correctly up to a nine-word sentence and
        // rendered Thai as authentic-looking glyphs that spell nothing. `-v4`
        // stated this as a language-blind ban on signage being focal, which also
        // cost the English signage a story may genuinely be about. `-v5` names
        // the writing system instead: the beat may centre on a surface that must
        // be read, and its wording is requested in English whatever language the
        // source is in. `v3PositiveArtDirectionValue` in `brand-visual-system.ts`
        // is the deterministic backstop if a beat comes back in Thai anyway.
        "When a note or message matters through the recipient's emotion rather than its visible wording, make the face and hands the focal subject and show the reverse of the paper. Let the narration carry the message. Background walls and incidental surfaces stay plain unless their lettering is required by the source; essential readable signs still follow the exact-English-wording rule.",
        "Each beat must describe one frozen visual moment — people, objects, places, light and physical action — not a montage and not typography.",
        "When the Narrative Source uses idioms, proverbs or figurative expressions (such as 'dead air', 'falling into a trap', 'catching lightning', 'burning budget', or 'under fire'), depict the speaker's intended real-world situation in concrete literal imagery; depict the figure's literal animal, weather or object only when the story is genuinely about it.",
        "Write every field in English, whatever language the Narrative Source is written in.",
        "A sign, banner, poster, screen or page may be what a beat is about when the source is genuinely about what it displays. Whenever a beat describes something that is read, give its wording in English using the Latin alphabet and quote the exact English words. Describe lettering in no other writing system.",
        // Without this, "avoid signage" comes back as `setting: "a street with no
        // signs"` — and a diffusion text encoder reads a negated concept as a
        // positive cue, so the beat would draw the very thing it excluded.
        "Write only what is present in the frame. Never phrase a field as an absence, and never name something in order to exclude it.",
        policyPrompt,
        "Schema: {contentDomain:string,dominantNarrativeMode:string,suggestedVisualFormatId:string,rankedTreatmentPresetIds:[string,string,string],treatmentRecommendationRationale:string,formatRecommendation:{visualFormatId:string,reason:string}|null,storyEntities:[{entityId,properName,entityType,durableAttributes,renderingDescription,recurringCharacterDescription,isRealPerson}],beats:[{beatKey,sourceExcerpt,startMs?,endMs?,subject,action,setting,emotion,emphasis,hardSceneFacts,entityRefs,sceneIntensity,safetyBoundary,policyApplicability?,policyConflict?}]}",
        "B-roll windows (authoritative; copy each text into the matching sourceExcerpt):",
        JSON.stringify(input.windows),
        "Narrative Source:",
        input.text,
      ].join("\n");

      let correction = "";
      let failureReason: ContentPreflightFailureReason = "schema_invalid";
      const attemptDiagnostics: string[] = [];
      const pushAttemptDiagnostic = (entry: string) => {
        // Cap each entry, not the join: the single 1,200-char cap truncated the
        // LAST attempt away in 29 of 83 recorded failures, and the last attempt
        // is the one that decided the outcome.
        attemptDiagnostics.push(entry.slice(0, MAX_ATTEMPT_DIAGNOSTIC_LENGTH));
      };
      for (let attempt = 1; attempt <= MAX_CONTENT_PREFLIGHT_SEMANTIC_ATTEMPTS; attempt += 1) {
        const raw = await generateText(
          key,
          correction ? `${basePrompt}\n\n${correction}` : basePrompt,
          Math.min(65_536, Math.max(8_192, input.windows.length * 512)),
          0.2,
          {
            responseMimeType: "application/json",
            responseJsonSchema: contentPreflightResponseJsonSchema(),
          },
        );
        // A blank body is a provider outcome, not a schema outcome: there is no
        // candidate JSON for the self-correction prompt to correct, and telling
        // the model that its "previous JSON could not be parsed" describes a
        // reply it never sent. Every one of the 96 unparsable attempts recorded
        // on prod was a blank body, and not one blank body was followed by a
        // non-blank retry (0 of 64) — the remaining attempts are two identical
        // calls with an already known outcome. Stop here instead. ADR 0010 is
        // unchanged: the render still stops before image generation and before
        // any image credit is charged, there is still no generic fallback, and
        // the creator still gets exactly one plain retry action. This can only
        // spend fewer provider attempts, never more.
        if (!raw.trim()) {
          pushAttemptDiagnostic(`a${attempt}:empty_provider_response:len=${raw.length}`);
          failureReason = "empty_provider_response";
          break;
        }
        let candidate: unknown;
        try {
          candidate = JSON.parse(raw.replace(/```json\s*/gi, "").replace(/```/g, "").trim());
        } catch {
          pushAttemptDiagnostic(
            `a${attempt}:json_parse:len=${raw.length}:sha=${createHash("sha256").update(raw).digest("hex").slice(0, 12)}`,
          );
          failureReason = "unparsable_json";
          correction = [
            "Your previous JSON was rejected because it could not be parsed.",
            "Return one complete replacement JSON object matching the schema exactly.",
          ].join(" ");
          continue;
        }
        const boundedCandidate = repairContentPreflightActionBounds(candidate);
        let parsed = analysisSchema.safeParse(boundedCandidate);
        if (!parsed.success) {
          parsed = analysisSchema.safeParse(repairContentPreflightSemantics(boundedCandidate));
        }
        const trimmedBeats = parsed.success
          ? trimSurplusVisualBeats(parsed.data.beats, input.windows)
          : null;
        const beats = trimmedBeats ?? (parsed.success ? parsed.data.beats : []);
        const wrongBeatCount = parsed.success && beats.length !== input.windows.length;
        if (parsed.success && !wrongBeatCount) return { ...parsed.data, beats };
        const diagnostic = parsed.success
          ? `beat_count:${beats.length}/${input.windows.length}`
          : parsed.error.issues
            .slice(0, 4)
            .map((issue) => `${issue.path.join(".") || "root"}:${issue.code}`)
            .join(",");
        pushAttemptDiagnostic(
          `a${attempt}:${diagnostic}:len=${raw.length}:sha=${createHash("sha256").update(raw).digest("hex").slice(0, 12)}`,
        );
        failureReason = wrongBeatCount ? "beat_count_mismatch" : "schema_invalid";
        const issues = parsed.success
          ? `beats: expected exactly ${input.windows.length}, received ${beats.length}`
          : contentPreflightValidationFeedback(parsed.error);
        correction = [
          "Your previous JSON was rejected by semantic validation.",
          `Validation issues: ${issues}`,
          "Return one complete replacement JSON object. Correct the issues while preserving the Narrative Source and every B-roll window.",
          "Never copy a proper name into renderingDescription, recurringCharacterDescription or any provider-facing beat field.",
        ].join(" ");
      }
      const diagnostic = attemptDiagnostics.join("|").slice(0, 1_200);
      await recordTelemetryEvent(userId, {
        name: "brand_visual_preflight_invalid",
        category: "error",
        source: "server",
        step: "content_preflight",
        status: "failed",
        properties: {
          analyzerVersion: CONTENT_PREFLIGHT_ANALYZER_VERSION,
          sourceKind: input.kind,
          windowCount: input.windows.length,
          attemptCount: attemptDiagnostics.length,
          reason: failureReason,
          diagnostic,
        },
      }).catch(() => null);
      throw new ContentPreflightError(
        "INVALID_ANALYSIS",
        failureReason === "empty_provider_response"
          // Saying "after automatic correction" would be untrue for this class:
          // nothing came back to correct and only one attempt was spent.
          ? "ระบบวิเคราะห์แนวภาพไม่ได้รับผลลัพธ์กลับมา กรุณาลองใหม่อีกครั้ง"
          : "ผลวิเคราะห์แนวภาพยังไม่สมบูรณ์หลังลองแก้อัตโนมัติ กรุณาลองใหม่อีกครั้ง",
        diagnostic,
      );
    },
  };
}

function normalizedNarrative(text: string): string {
  return text.replace(/\r\n?/g, "\n").replace(/[ \t]+/g, " ").trim();
}

const THAI_DOTTED_MONTH_ABBREV_RE = /(?:มี\.ค|เม\.ย|มิ\.ย|ก\.พ)$/u;
const THAI_DOTTED_CHAIN_ABBREV_RE = /(?:^|[\s([{"'“‘ก-ฮ])(?:[ก-ฮ]{1,3}\.)+[ก-ฮ]{1,3}$/u;
const THAI_HONORIFIC_OR_UNIT_ABBREV_RE = /(?:^|[\s([{"'“‘])(?:ดร|นพ|พญ|รศ|ผศ|ศ|อ|จ|ต|ถ|ซ|ม|น|ชม|กก|กม|กทม|บจก|หจก)$/u;
const EN_INITIAL_OR_ABBREV_RE = /(?:^|[\s([{"'“‘.])(?:[A-Za-z]|Mr|Mrs|Ms|Dr|Prof|Jr|Sr|vs|etc|No|Vol|Fig|Inc|Ltd|Co)$/i;

/**
 * Split one line of narration into sentence/clause units while keeping Thai/English
 * abbreviations (`ค.ศ. 1351`, `พ.ศ. 2569`, `08.30 น.`, `ดร.`) and decimals intact so
 * B-roll visual windows never collapse into fractional-second "ค." / "ศ." shards.
 */
export function splitNarrativeUnitsPreservingAbbreviations(line: string): string[] {
  const trimmed = line.trim();
  if (!trimmed) return [];

  const rawUnits: string[] = [];
  const punctRe = /[.!?。！？]+/gu;
  let start = 0;
  let match: RegExpExecArray | null;

  while ((match = punctRe.exec(trimmed)) !== null) {
    const punct = match[0];
    const end = match.index + punct.length;
    if (punct === ".") {
      const before = trimmed.slice(0, match.index);
      const after = trimmed.slice(end);
      const isDecimal = /[0-9๐-๙]$/u.test(before) && /^[0-9๐-๙]/u.test(after);
      const isAdjacentThaiAbbrev = /^[ก-ฮเแโใไ.]/u.test(after);
      const isThaiAbbrev =
        THAI_DOTTED_CHAIN_ABBREV_RE.test(before)
        || THAI_DOTTED_MONTH_ABBREV_RE.test(before)
        || THAI_HONORIFIC_OR_UNIT_ABBREV_RE.test(before);
      const isEnglishAbbrev = EN_INITIAL_OR_ABBREV_RE.test(before);
      if (isDecimal || isAdjacentThaiAbbrev || isThaiAbbrev || isEnglishAbbrev) {
        continue;
      }
    }
    const piece = trimmed.slice(start, end).trim();
    if (piece) rawUnits.push(piece);
    start = end;
  }

  const tail = trimmed.slice(start).trim();
  if (tail) rawUnits.push(tail);

  if (rawUnits.length <= 1) return rawUnits.length > 0 ? rawUnits : [trimmed];

  // Fold tiny same-line trailing fragments (e.g. "ข้อ 1.") forward into their clause
  // without crossing caller newline boundaries.
  const folded: string[] = [];
  let pendingPrefix = "";
  for (const unit of rawUnits) {
    const combined = pendingPrefix ? `${pendingPrefix} ${unit}` : unit;
    pendingPrefix = "";
    const visibleLength = combined.replace(/\s+/gu, "").length;
    if (visibleLength < 8) {
      pendingPrefix = combined;
    } else {
      folded.push(combined);
    }
  }
  if (pendingPrefix) {
    if (folded.length > 0) {
      folded[folded.length - 1] = `${folded[folded.length - 1]} ${pendingPrefix}`;
    } else {
      folded.push(pendingPrefix);
    }
  }

  return folded.length > 0 ? folded : [trimmed];
}

/** Where to halve a line without spaces: at the phrase edge nearest the middle, else between two words. */
function wordSafeMiddle(line: string): number {
  const middle = line.length / 2;
  const reach = (index: number) => Math.abs(index - middle) / line.length;
  // Of a very long line only the letters around the middle are read; its own ends may part a word.
  const from = line.length > 4_000 ? Math.floor(middle) - 1_000 : 0;
  const near = from ? phraseBreaks(line.slice(from, from + 2_000)).filter(({ index }) => Math.abs(index - 1_000) < 900)
    .map(({ index, cost }) => ({ index: index + from, cost })) : phraseBreaks(line);
  const places = near.filter(({ index }) => reach(index) < 0.4)
    .map(({ index, cost }) => ({ index, price: reach(index) + (cost <= 1 ? 0 : cost === 2 ? 0.15 : 0.3) }));
  const best = places.sort((a, b) => a.price - b.price)[0];
  return best ? Array.from(line.slice(0, best.index)).length : Math.floor(Array.from(line).length / 2);
}

export function planNarrativeVisualWindows(text: string, requestedCount?: number): NarrativeVisualWindow[] {
  return narrativeWindows(text, requestedCount, wordSafeMiddle);
}

/** The cut an analysis is stored under. It never changes, or saved analyses would no longer be found. */
const storedCut = (line: string) => Math.floor(Array.from(line).length / 2);

function narrativeWindows(
  text: string,
  requestedCount: number | undefined,
  middleOf: (line: string) => number,
): NarrativeVisualWindow[] {
  const normalized = normalizedNarrative(text);
  if (!normalized) return [];
  const manualCount = Number.isFinite(requestedCount) && (requestedCount ?? 0) > 0
    ? Math.min(60, Math.max(1, Math.floor(requestedCount!)))
    : 0;
  const thaiChars = (normalized.match(/[฀-๿]/g) ?? []).length;
  const englishWords = normalized.replace(/[฀-๿]/g, " ").split(/\s+/).filter(Boolean).length;
  const estimatedSeconds = thaiChars / 11 + englishWords / 2.5;
  const count = manualCount || Math.min(60, Math.max(1, Math.ceil(estimatedSeconds / 4)));
  const units = normalized
    .split(/\n+/u)
    .flatMap((line) => splitNarrativeUnitsPreservingAbbreviations(line))
    .map((unit) => unit.trim())
    .filter(Boolean);
  const windows = units.length > 0 ? units : [normalized];

  // Grow at natural boundaries first. Thai often has no whitespace, so the
  // fallback looks for a phrase or word edge near the midpoint.
  while (windows.length < count) {
    let longestIndex = -1;
    let longestLength = 0;
    windows.forEach((window, index) => {
      const length = Array.from(window).length;
      if (length > longestLength && length > 1) {
        longestIndex = index;
        longestLength = length;
      }
    });
    if (longestIndex < 0) {
      windows.push(windows[windows.length - 1] ?? normalized);
      continue;
    }
    const window = windows[longestIndex];
    const characters = Array.from(window);
    const midpoint = Math.floor(characters.length / 2);
    const whitespaceCandidates = characters
      .map((character, index) => (/\s/u.test(character) ? index : -1))
      .filter((index) => index > 0 && index < characters.length - 1)
      .sort((a, b) => Math.abs(a - midpoint) - Math.abs(b - midpoint));
    const splitAt = whitespaceCandidates[0] ?? middleOf(window);
    const left = characters.slice(0, splitAt).join("").trim();
    const right = characters.slice(splitAt).join("").trim();
    if (!left || !right) {
      windows.push(window);
      continue;
    }
    windows.splice(longestIndex, 1, left, right);
  }

  // When the narrative has more natural units than requested windows, merge
  // the smallest adjacent pair. Boundaries stay anchored to sentences/lines,
  // so a local prefix edit cannot shift every later Visual Beat.
  while (windows.length > count) {
    let mergeAt = 0;
    let smallest = Number.POSITIVE_INFINITY;
    for (let index = 0; index < windows.length - 1; index += 1) {
      const combined = Array.from(windows[index]).length + Array.from(windows[index + 1]).length;
      if (combined < smallest) {
        smallest = combined;
        mergeAt = index;
      }
    }
    windows.splice(mergeAt, 2, `${windows[mergeAt]}\n${windows[mergeAt + 1]}`);
  }

  return windows.map((window) => ({ text: window }));
}

function normalizedWindows(windows: readonly NarrativeVisualWindow[]): NarrativeVisualWindow[] {
  return windows.slice(0, 120).flatMap((window) => {
    const text = normalizedNarrative(window.text);
    if (!text) return [];
    const startMs = Number.isSafeInteger(window.startMs) && (window.startMs ?? -1) >= 0
      ? window.startMs
      : undefined;
    const endMs = Number.isSafeInteger(window.endMs) && (window.endMs ?? 0) > 0
      ? window.endMs
      : undefined;
    return [{ text, ...(startMs !== undefined ? { startMs } : {}), ...(endMs !== undefined ? { endMs } : {}) }];
  });
}

export function contentPreflightSourceHash(
  kind: NarrativeSourceKind,
  text: string,
  options: {
    windowCount?: number;
    windows?: readonly NarrativeVisualWindow[];
    sceneContentPolicy?: unknown;
  } = {},
): string {
  const normalized = normalizedNarrative(text);
  const windows = normalizedWindows(
    options.windows ?? narrativeWindows(normalized, options.windowCount, storedCut),
  );
  const sceneContentPolicy = sceneContentPolicyFromPreference(options.sceneContentPolicy);
  return createHash("sha256")
    .update(JSON.stringify({
      kind,
      text: normalized,
      windows,
      ...(!isDefaultSceneContentPolicy(sceneContentPolicy)
        ? { sceneContentPolicy: sceneContentPolicyIdentity(sceneContentPolicy) }
        : {}),
    }))
    .digest("hex");
}

function sourceWindowHash(sourceExcerpt: string, rawPolicy?: unknown): string {
  const sceneContentPolicy = sceneContentPolicyFromPreference(rawPolicy);
  const normalized = normalizedNarrative(sourceExcerpt).normalize("NFKC").toLocaleLowerCase();
  return createHash("sha256")
    .update(isDefaultSceneContentPolicy(sceneContentPolicy)
      ? normalized
      : JSON.stringify({ sourceExcerpt: normalized, sceneContentPolicy: sceneContentPolicyIdentity(sceneContentPolicy) }))
    .digest("hex");
}

function storedSourceWindowHash(beat: ProjectVisualBeat): string {
  try {
    const parsed = JSON.parse(beat.beatJson) as { sourceExcerpt?: unknown; sceneContentPolicy?: unknown };
    if (typeof parsed.sourceExcerpt === "string" && parsed.sourceExcerpt.trim()) {
      return sourceWindowHash(parsed.sourceExcerpt, parsed.sceneContentPolicy);
    }
  } catch {}
  return beat.sourceExcerptHash;
}

type StoredPreflight = ContentPreflight & { visualBeats: ProjectVisualBeat[] };

function resolved(row: StoredPreflight, cached: boolean): ResolvedContentPreflight {
  const presetId = row.suggestedTreatmentPresetId as TreatmentPresetId | null;
  if (
    !row.dominantNarrativeMode
    || !presetId
    || !TREATMENT_PRESET_IDS.includes(presetId)
    || !row.suggestedTreatmentPresetVersion
    || !row.treatmentRecommendationRationale
  ) {
    throw new ContentPreflightError("INVALID_ANALYSIS", "ผลวิเคราะห์แนวเล่าเรื่องยังไม่สมบูรณ์");
  }
  const treatmentPin = createCatalogTreatmentPin(presetId, "adaptive");
  if (treatmentPin.version !== row.suggestedTreatmentPresetVersion) {
    throw new ContentPreflightError("INVALID_ANALYSIS", "ข้อมูลแนวเล่าเรื่องไม่ตรงกับรายการที่ระบบรองรับ");
  }
  let rankedTreatmentPresetIds: TreatmentPresetId[];
  let storyEntities: ContentPreflightAnalysis["storyEntities"];
  let formatRecommendation: ContentPreflightAnalysis["formatRecommendation"];
  try {
    rankedTreatmentPresetIds = z.array(z.enum(TREATMENT_PRESET_IDS)).length(3)
      .parse(JSON.parse(row.rankedTreatmentPresetIdsJson));
    storyEntities = z.array(storyEntitySchema).parse(JSON.parse(row.storyEntitiesJson));
    formatRecommendation = row.formatRecommendationJson
      ? formatRecommendationSchema.parse(JSON.parse(row.formatRecommendationJson))
      : null;
  } catch {
    throw new ContentPreflightError("INVALID_ANALYSIS", "ข้อมูลแผนภาพที่บันทึกไว้อ่านไม่ได้");
  }
  const visualBeats = row.visualBeats
    .slice()
    .sort((a, b) => a.sequence - b.sequence)
    .map((beat) => ({
      ...(JSON.parse(beat.beatJson) as ContentPreflightAnalysis["beats"][number]),
      id: beat.id,
      status: beat.status,
      existingAssetUrl: beat.existingAssetUrl,
    }));
  const sceneContentPolicy = sceneContentPolicyFromPreference(visualBeats[0]?.sceneContentPolicy);
  return {
    id: row.id,
    sourceHash: row.sourceHash,
    contentDomain: row.contentDomain,
    dominantNarrativeMode: row.dominantNarrativeMode,
    suggestedVisualFormatId: row.suggestedVisualFormatId as VisualFormatId,
    suggestedTreatment: {
      ...treatmentPin,
      label: treatmentPresetThaiLabel(treatmentPin),
      rationale: row.treatmentRecommendationRationale,
    },
    // Derived on read from two already-stored columns, so no stored row can
    // ever hold a pack id that the catalog has since retired or paused.
    suggestedStylePackId: stylePackForRecommendation({
      treatmentPresetId: treatmentPin.presetId,
      visualFormatId: row.suggestedVisualFormatId,
    })?.id ?? null,
    rankedTreatmentPresetIds,
    storyEntities,
    formatRecommendation,
    visualBeats,
    sceneContentPolicy,
    policyWarnings: sceneContentPolicyWarnings(visualBeats),
    cached,
  };
}

/** Cache identity owns analysis, not mutable asset lineage. When a creator
 * returns to an already-analyzed source, copy only exact current windows from
 * the explicitly named predecessor into cache rows that do not already own a
 * current asset. This keeps analysis lazy without losing later generations. */
async function rebaseCachedPreflightAssetsFromLineage(input: {
  userId: string;
  projectId: string;
  cachedPreflightId: string;
  previousPreflightId: string;
}): Promise<StoredPreflight> {
  return prisma.$transaction(async (tx) => {
    const [cached, previous] = await Promise.all([
      tx.contentPreflight.findFirst({
        where: {
          id: input.cachedPreflightId,
          projectId: input.projectId,
          userId: input.userId,
        },
        include: { visualBeats: true },
      }),
      tx.contentPreflight.findFirst({
        where: {
          id: input.previousPreflightId,
          projectId: input.projectId,
          userId: input.userId,
        },
        include: { visualBeats: true },
      }),
    ]);
    if (!cached || !previous || cached.id === previous.id) {
      if (!cached) throw new ContentPreflightError("NOT_FOUND", "ไม่พบข้อมูลฉากที่บันทึกไว้");
      return cached;
    }

    const targets = cached.visualBeats.slice().sort((a, b) => a.sequence - b.sequence);
    const sources = previous.visualBeats
      .filter((beat) => beat.status === "current"
        && Boolean(beat.existingAssetUrl)
        && Boolean(beat.existingImageJobId))
      .sort((a, b) => a.sequence - b.sequence);
    const usedSourceIds = new Set<string>();

    for (const target of targets) {
      const targetHash = storedSourceWindowHash(target);
      const source = sources
        .filter((candidate) => !usedSourceIds.has(candidate.id)
          && storedSourceWindowHash(candidate) === targetHash)
        .sort((a, b) => Math.abs(a.sequence - target.sequence) - Math.abs(b.sequence - target.sequence))[0];
      if (!source) continue;
      usedSourceIds.add(source.id);
      const ownsCurrentAsset = target.status === "current"
        && Boolean(target.existingAssetUrl)
        && Boolean(target.existingImageJobId);
      if (ownsCurrentAsset) continue;
      await tx.projectVisualBeat.updateMany({
        where: {
          id: target.id,
          userId: input.userId,
          OR: [
            { status: { not: "current" } },
            { existingAssetUrl: null },
            { existingImageJobId: null },
          ],
        },
        data: {
          existingAssetUrl: source.existingAssetUrl,
          existingImageJobId: source.existingImageJobId,
          generationIdentityKey: source.generationIdentityKey,
          status: "current",
          outdatedAt: null,
        },
      });
    }

    return tx.contentPreflight.findUniqueOrThrow({
      where: { id: cached.id },
      include: { visualBeats: true },
    });
  });
}

/** Resolve once per normalized Narrative Source and analyzer version. The
 * external analyzer sits behind an injected port; persistence and callers see
 * only the structured Content Preflight interface. */
export async function resolveContentPreflight(input: {
  userId: string;
  projectId: string;
  previousPreflightId?: string;
  narrativeSource: {
    kind: NarrativeSourceKind;
    text: string;
    windowCount?: number;
    windows?: NarrativeVisualWindow[];
    sceneContentPolicy?: unknown;
  };
  analyzer?: ContentPreflightAnalyzer;
}): Promise<ResolvedContentPreflight> {
  const text = normalizedNarrative(input.narrativeSource.text);
  if (!text || text.length > 50_000) {
    throw new ContentPreflightError("INVALID_SOURCE", "Narrative Source ต้องมีความยาว 1–50,000 ตัวอักษร");
  }
  const project = await prisma.editorProject.findFirst({
    where: { id: input.projectId, userId: input.userId },
    select: { id: true },
  });
  if (!project) throw new ContentPreflightError("NOT_FOUND", "ไม่พบโปรเจกต์นี้");
  if (input.previousPreflightId) {
    const previousExists = await prisma.contentPreflight.findFirst({
      where: {
        id: input.previousPreflightId,
        projectId: project.id,
        userId: input.userId,
      },
      select: { id: true },
    });
    if (!previousExists) {
      throw new ContentPreflightError("INVALID_SOURCE", "ข้อมูลฉากชุดก่อนหน้าไม่ตรงกับโปรเจกต์นี้");
    }
  }
  const windows = normalizedWindows(
    input.narrativeSource.windows
      ?? planNarrativeVisualWindows(text, input.narrativeSource.windowCount),
  );
  if (windows.length === 0 || windows.length > 120) {
    throw new ContentPreflightError("INVALID_SOURCE", "Narrative Source ไม่มี B-roll window ที่ใช้วิเคราะห์ได้");
  }
  const sceneContentPolicy = sceneContentPolicyFromPreference(input.narrativeSource.sceneContentPolicy);
  const sourceHash = contentPreflightSourceHash(input.narrativeSource.kind, text, {
    windows: input.narrativeSource.windows,
    windowCount: input.narrativeSource.windowCount,
    sceneContentPolicy,
  });
  const cached = await prisma.contentPreflight.findUnique({
    where: {
      projectId_sourceHash_analyzerVersion: {
        projectId: project.id,
        sourceHash,
        analyzerVersion: CONTENT_PREFLIGHT_ANALYZER_VERSION,
      },
    },
    include: { visualBeats: true },
  });
  if (cached) {
    const rebased = input.previousPreflightId
      ? await rebaseCachedPreflightAssetsFromLineage({
          userId: input.userId,
          projectId: project.id,
          cachedPreflightId: cached.id,
          previousPreflightId: input.previousPreflightId,
        })
      : cached;
    return resolved(rebased, true);
  }
  if (!input.analyzer) {
    throw new ContentPreflightError("ANALYZER_UNAVAILABLE", "ยังไม่ได้เชื่อมตัววิเคราะห์เนื้อหา");
  }

  const analyzerResult = await input.analyzer.analyze({
    kind: input.narrativeSource.kind,
    text,
    windows,
    sceneContentPolicy,
  });
  const analyzed = analysisSchema.safeParse(
    repairContentPreflightActionBounds(analyzerResult),
  );
  if (!analyzed.success) {
    throw new ContentPreflightError(
      "INVALID_ANALYSIS",
      "ผลวิเคราะห์แนวภาพยังไม่สมบูรณ์ กรุณาลองใหม่อีกครั้ง",
    );
  }
  // An analyzer that is not the Gemini adapter reaches this gate untrimmed, so the same
  // surplus rule applies here. A short analysis is still refused.
  const analyzedBeats = trimSurplusVisualBeats(analyzed.data.beats, windows) ?? analyzed.data.beats;
  if (analyzedBeats.length !== windows.length) {
    throw new ContentPreflightError(
      "INVALID_ANALYSIS",
      `ผลวิเคราะห์ต้องมีข้อมูลครบทั้ง ${windows.length} ฉาก`,
    );
  }
  const policyApplied = applySceneContentPolicy(analyzedBeats, sceneContentPolicy);
  const analysis: ContentPreflightAnalysis = {
    ...analyzed.data,
    beats: policyApplied.beats.map((beat, index) => ({
      ...beat,
      beatKey: `window-${index}`,
      sourceExcerpt: windows[index].text,
      startMs: windows[index].startMs,
      endMs: windows[index].endMs,
    })),
  };
  const stored = await prisma.$transaction(async (tx) => {
    const raced = await tx.contentPreflight.findUnique({
      where: {
        projectId_sourceHash_analyzerVersion: {
          projectId: project.id,
          sourceHash,
          analyzerVersion: CONTENT_PREFLIGHT_ANALYZER_VERSION,
        },
      },
      include: { visualBeats: true },
    });
    if (raced) return raced;
    const previous = await tx.contentPreflight.findFirst({
      where: input.previousPreflightId
        ? {
            id: input.previousPreflightId,
            projectId: project.id,
            userId: input.userId,
          }
        : {
            projectId: project.id,
            userId: input.userId,
            analyzerVersion: { in: [...COMPATIBLE_CONTENT_PREFLIGHT_ANALYZER_VERSIONS] },
          },
      orderBy: input.previousPreflightId ? undefined : { createdAt: "desc" },
      include: { visualBeats: true },
    });
    const preparedBeats = analysis.beats.map((beat) => ({
      beat,
      sourceExcerptHash: sourceWindowHash(beat.sourceExcerpt, sceneContentPolicy),
    }));
    const priorBeats = previous?.visualBeats.slice().sort((a, b) => a.sequence - b.sequence) ?? [];
    const usedPriorBeatIds = new Set<string>();
    const exactPriorBySequence = new Map<number, ProjectVisualBeat>();

    // Exact source windows are assigned first, independent of positional key.
    // Inserting/deleting one window therefore shifts sequences without losing
    // the assets for unchanged downstream windows.
    preparedBeats.forEach((prepared, sequence) => {
      const candidate = priorBeats
        .filter((prior) => !usedPriorBeatIds.has(prior.id)
          && storedSourceWindowHash(prior) === prepared.sourceExcerptHash)
        .sort((a, b) => Math.abs(a.sequence - sequence) - Math.abs(b.sequence - sequence))[0];
      if (!candidate) return;
      usedPriorBeatIds.add(candidate.id);
      exactPriorBySequence.set(sequence, candidate);
    });

    const fallbackPriorBySequence = new Map<number, ProjectVisualBeat>();
    preparedBeats.forEach((prepared, sequence) => {
      if (exactPriorBySequence.has(sequence)) return;
      const candidate = priorBeats.find((prior) =>
        !usedPriorBeatIds.has(prior.id)
        && (prior.beatKey === prepared.beat.beatKey || prior.sequence === sequence));
      if (!candidate) return;
      usedPriorBeatIds.add(candidate.id);
      fallbackPriorBySequence.set(sequence, candidate);
    });
    return tx.contentPreflight.create({
      data: {
        userId: input.userId,
        projectId: project.id,
        narrativeSourceKind: input.narrativeSource.kind,
        sourceHash,
        analyzerVersion: CONTENT_PREFLIGHT_ANALYZER_VERSION,
        contentDomain: analysis.contentDomain,
        dominantNarrativeMode: analysis.dominantNarrativeMode,
        suggestedVisualFormatId: analysis.suggestedVisualFormatId,
        suggestedTreatmentJson: JSON.stringify({
          presetId: analysis.rankedTreatmentPresetIds[0],
          version: createCatalogTreatmentPin(analysis.rankedTreatmentPresetIds[0], "adaptive").version,
          label: treatmentPresetThaiLabel(analysis.rankedTreatmentPresetIds[0]),
          mood: analysis.treatmentRecommendationRationale,
        }),
        suggestedTreatmentPresetId: analysis.rankedTreatmentPresetIds[0],
        suggestedTreatmentPresetVersion: createCatalogTreatmentPin(
          analysis.rankedTreatmentPresetIds[0],
          "adaptive",
        ).version,
        rankedTreatmentPresetIdsJson: JSON.stringify(analysis.rankedTreatmentPresetIds),
        treatmentRecommendationRationale: analysis.treatmentRecommendationRationale,
        storyEntitiesJson: JSON.stringify(analysis.storyEntities),
        formatRecommendationJson: analysis.formatRecommendation
          ? JSON.stringify(analysis.formatRecommendation)
          : null,
        visualBeats: {
          create: preparedBeats.map(({ beat, sourceExcerptHash }, sequence) => {
            const prior = exactPriorBySequence.get(sequence) ?? fallbackPriorBySequence.get(sequence);
            const sameExcerpt = exactPriorBySequence.has(sequence);
            const retainsAsset = Boolean(prior?.existingAssetUrl || prior?.existingImageJobId);
            const status = sameExcerpt
              ? (prior?.status ?? "current")
              : retainsAsset ? "outdated" : "current";
            return {
              userId: input.userId,
              projectId: project.id,
              beatKey: beat.beatKey,
              sequence,
              startMs: beat.startMs,
              endMs: beat.endMs,
              sourceExcerptHash,
              beatJson: JSON.stringify(beat),
              status,
              existingAssetUrl: prior?.existingAssetUrl,
              existingImageJobId: prior?.existingImageJobId,
              generationIdentityKey: prior?.generationIdentityKey,
              outdatedAt: status === "outdated" ? new Date() : prior?.outdatedAt,
            };
          }),
        },
      },
      include: { visualBeats: true },
    });
  });
  return resolved(stored, false);
}

/** Attach the latest generated asset to a Visual Beat. Completing an explicit
 * regeneration makes that beat current without touching sibling beats. */
export async function recordVisualBeatAsset(input: {
  userId: string;
  beatId: string;
  outputUrl: string;
  imageJobId: string;
  identityKey: string;
}): Promise<{ linked: boolean }> {
  const outputUrl = input.outputUrl.trim();
  if (!outputUrl) {
    throw new ContentPreflightError("INVALID_SOURCE", "ตำแหน่งภาพต้องไม่ว่าง");
  }
  try {
    return await linkCompletedVisualBeatAsset({ ...input, outputUrl });
  } catch (error) {
    if (error instanceof Error && error.message.includes("not completed and settled")) {
      throw new ContentPreflightError("INVALID_SOURCE", error.message);
    }
    throw error;
  }
}

/** Current assets survive a Narrative Source edit when their exact beat excerpt
 * is unchanged. Hero rendering can reuse these rows and generate only new or
 * outdated beats after the creator confirms the next render. */
export async function reusableVisualBeatAssetsForVideoJob(input: {
  userId: string;
  videoJobId: string;
}): Promise<Array<{
  beatId: string;
  sceneIndex: number;
  outputUrl: string;
  imageJobId: string | null;
}>> {
  const job = await prisma.videoJob.findFirst({
    where: { id: input.videoJobId, userId: input.userId },
    select: { projectId: true, contentPreflightId: true, projectVisualContextJson: true },
  });
  if (!job?.projectId || !job.contentPreflightId || !job.projectVisualContextJson) return [];
  const preflight = await prisma.contentPreflight.findFirst({
    where: {
      userId: input.userId,
      projectId: job.projectId,
      id: job.contentPreflightId,
    },
    select: { id: true },
  });
  if (!preflight) return [];
  return reusableProjectVisualAssets({
    userId: input.userId,
    projectId: job.projectId,
    preflightId: preflight.id,
  });
}
