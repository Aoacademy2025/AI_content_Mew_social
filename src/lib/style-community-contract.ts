import { z } from "zod";
import {
  CATALOG_VISUAL_FORMAT_IDS,
  type CatalogVisualFormatId,
} from "@/lib/brand-visual-system";
import { TREATMENT_PRESET_IDS } from "@/lib/brand-treatment-catalog";
import { BROLL_TRANSITIONS } from "@/lib/broll-window-style";
import {
  normalizeHeadlineStylePresetConfig,
  normalizeSubtitleStylePresetConfig,
  type HeadlineStylePresetConfig,
  type SubtitleStylePresetConfig,
} from "@/lib/editor-style-preset-contract";
import { HEADLINE_HOOK_PRESETS, type HeadlineHookPreset } from "@/lib/headline-hook";
import { normalizeHexColor } from "@/lib/hex-color";
import type { LogoOverlayConfig } from "@/lib/logo-overlay";
import { CURRENT_LOOK } from "@/lib/look";
import { takesPointNumbers } from "@/lib/numbered-points";
import {
  MOTION_TEMPLATE_IDS,
  normalizeMotionTemplateConfig,
  type MotionTemplateConfig,
  type MotionTemplateId,
} from "@/lib/motion-broll-catalog";
import {
  ACTIVE_STYLE_PACK_IDS,
  MUSIC_MOODS,
  type ActiveStylePackId,
  type MusicMood,
  type PacingLevel,
  type StockMood,
  type StoryDirectorPackRecipe,
  type StylePackTreatmentId,
} from "@/lib/style-pack-catalog";
import {
  STOCK_MOOD_LIMITS,
  styleRenderFacetsSchema,
  type StyleRenderFacets,
} from "@/lib/style-pack-snapshot";
import { SFX_MODES, type SfxMode } from "@/lib/transition-sfx";
import type { GeminiVoiceStyleId } from "@/lib/gemini-voice-styles";
import { TEMPLATE_TTS_SPEED_BY_PACING, TEMPLATE_VOICE_STYLE_BY_ID } from "@/lib/video-template-apply";
import { clipEditorialUpgradeFor } from "@/lib/style-community-clip-editorial";

/**
 * Pure domain contract for คลังสไตล์ตัดต่อ (Style Community) — zero I/O.
 * Shared across Web UI, Editor V2, Server DB repository, and Public/Team MCP.
 */

export const STYLE_COMMUNITY_KINDS = ["clip_style", "motion_insert"] as const;
export type StyleCommunityKind = (typeof STYLE_COMMUNITY_KINDS)[number];

export const STYLE_COMMUNITY_SUBKINDS = [
  "faceless",
  "real_person",
  "avatar",
  "motion_broll",
  "stat_card",
  "headline_hook",
  "subtitle_style",
] as const;
export type StyleCommunitySubKind = (typeof STYLE_COMMUNITY_SUBKINDS)[number];

export const STYLE_COMMUNITY_STATUSES = ["draft", "published", "archived"] as const;
export type StyleCommunityStatus = (typeof STYLE_COMMUNITY_STATUSES)[number];

export const STYLE_ACCESS_TIERS = ["FREE", "PRO"] as const;
export type StyleAccessTier = (typeof STYLE_ACCESS_TIERS)[number];

export const STYLE_RESOURCE_BADGES = [
  "zero_extra_credit",
  "uses_ai_image_credits",
  "uses_uploaded_talking_clip",
  "uses_heygen_avatar",
] as const;
export type StyleResourceBadge = (typeof STYLE_RESOURCE_BADGES)[number];

export const STYLE_RESOURCE_BADGE_LABELS: Record<StyleResourceBadge, string> = {
  zero_extra_credit: "ไม่เสียเครดิตเพิ่ม",
  uses_ai_image_credits: "ใช้เครดิตภาพ AI",
  uses_uploaded_talking_clip: "ใช้คลิปพูดตัวเอง",
  uses_heygen_avatar: "ใช้ HeyGen Avatar",
};

export const STYLE_PRESENTATION_MODES = ["faceless", "real_person", "avatar", "any"] as const;
export type StylePresentationMode = (typeof STYLE_PRESENTATION_MODES)[number];

export const STYLE_TECHNIQUE_TAGS = [
  "motion_broll",
  "ai_2d_3d",
  "stock_video",
  "insert_overlay",
] as const;
export type StyleTechniqueTag = (typeof STYLE_TECHNIQUE_TAGS)[number];

export const STYLE_CONTENT_CATEGORIES = [
  "history_story",
  "knowledge_business",
  "news_trend",
  "review_commerce",
  "horror_crime",
  "vlog_lifestyle",
] as const;
export type StyleContentCategory = (typeof STYLE_CONTENT_CATEGORIES)[number];

export const STYLE_NARRATIVE_STRUCTURES = [
  "comparison",
  "numbered_list",
  "chronological_story",
  "stat_heavy",
  "problem_solution",
  "news_brief",
  "showcase_montage",
] as const;
export type StyleNarrativeStructure = (typeof STYLE_NARRATIVE_STRUCTURES)[number];

export const CLIP_STYLE_BROLL_STRATEGIES = [
  "stock",
  "auto_mix",
  "ai_image",
  "motion_heavy",
  "cutaway",
] as const;
export type ClipStyleBrollStrategy = (typeof CLIP_STYLE_BROLL_STRATEGIES)[number];

const STYLE_PACK_TREATMENT_IDS = [
  ...TREATMENT_PRESET_IDS,
  "dark-story-true-crime",
  "political-commentary",
  "mystery-unexplained",
  "dharma-storytelling",
  "stoic-motivation",
] as const;

const hexColorSchema = z.string().transform((value, ctx) => {
  const normalized = normalizeHexColor(value);
  if (!normalized) {
    ctx.addIssue({ code: "custom", message: "Expected 6-digit HEX color" });
    return z.NEVER;
  }
  return normalized;
});

const slugSchema = z.string().trim().min(2).max(96).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);

export const styleFitTagsSchema = z.object({
  topics: z.array(z.string().trim().min(1).max(60)).min(1).max(20),
  narrativeStructures: z.array(z.enum(STYLE_NARRATIVE_STRUCTURES)).min(1).max(6),
  moods: z.array(z.string().trim().min(1).max(40)).min(1).max(10),
  recommendedDurationSec: z.tuple([
    z.number().int().min(1).max(600),
    z.number().int().min(1).max(600),
  ]).refine(([min, max]) => min <= max, { message: "min duration must be <= max duration" }),
  hasNumbersOrStats: z.boolean(),
});
export type StyleFitTags = z.infer<typeof styleFitTagsSchema>;

export const styleAnatomyBeatSchema = z.object({
  atSec: z.number().min(0).max(600),
  label: z.string().trim().min(1).max(120),
  whyItWorks: z.string().trim().min(1).max(280),
  linkedInsertSlug: slugSchema.optional(),
});
export type StyleAnatomyBeat = z.infer<typeof styleAnatomyBeatSchema>;

export const starterScriptBlueprintSchema = z.object({
  sampleTopic: z.string().trim().min(1).max(140),
  sampleScript: z.string().trim().min(1).max(5000).refine(
    (text) => !text.split("\n").some((line) => line.trim().length === 0),
    { message: "Starter sampleScript must not contain blank lines (1 line = 1 Segment)" },
  ),
  structureGuide: z.string().trim().min(1).max(500),
  cueNotes: z.array(z.string().trim().min(1).max(160)).min(1).max(8),
});
export type StarterScriptBlueprint = z.infer<typeof starterScriptBlueprintSchema>;

export const stockMoodSchema = z.object({
  queryToken: z.string().trim().min(1).max(40),
  positive: z.array(z.string().trim().min(1).max(80)).min(1).max(20),
  avoid: z.array(z.string().trim().min(1).max(80)).max(20),
  direction: z.string().trim().min(1).max(240),
  fallbackQueries: z.array(z.string().trim().min(1).max(80)).min(1).max(12),
});

const storyDirectorRecipeSchema = z.object({
  beatSync: z.boolean(),
  defaultBpm: z.number().int().min(60).max(200),
  keepColdOpenAudio: z.boolean(),
  heroFreezeIntro: z.boolean(),
  chapterPills: z.boolean(),
  checklistPop: z.boolean(),
  slowMoPeakShot: z.boolean(),
  blooperTail: z.boolean(),
  dualTikTokExportDefault: z.boolean(),
});

const subtitleConfigSchema = z.custom<SubtitleStylePresetConfig>(
  (value) => normalizeSubtitleStylePresetConfig(value) !== null,
  { message: "Invalid subtitle preset configuration" },
).transform((value) => normalizeSubtitleStylePresetConfig(value)!);

const headlineConfigSchema = z.custom<HeadlineStylePresetConfig>(
  (value) => normalizeHeadlineStylePresetConfig(value) !== null,
  { message: "Invalid headline hook configuration" },
).transform((value) => normalizeHeadlineStylePresetConfig(value)!);

const motionTemplateConfigSchema = z.custom<MotionTemplateConfig>(
  (value) => normalizeMotionTemplateConfig(value) !== null,
  { message: "Invalid MotionTemplateConfig" },
).transform((value) => normalizeMotionTemplateConfig(value)!);

export const clipStyleRecipeSchema = z.object({
  kind: z.literal("clip_style"),
  presentationMode: z.enum(["faceless", "real_person", "avatar"]),
  brollStrategy: z.enum(CLIP_STYLE_BROLL_STRATEGIES),
  stylePackId: z.enum(ACTIVE_STYLE_PACK_IDS).optional(),
  visualFormatId: z.enum(CATALOG_VISUAL_FORMAT_IDS),
  treatmentPresetId: z.enum(STYLE_PACK_TREATMENT_IDS),
  palette: z.tuple([hexColorSchema, hexColorSchema, hexColorSchema]),
  personality: z.string().trim().min(1).max(160),
  stockMood: stockMoodSchema,
  pacing: z.enum(["slow", "normal", "fast"]),
  musicMood: z.enum(MUSIC_MOODS),
  subtitle: subtitleConfigSchema,
  headlineHookPreset: z.enum(HEADLINE_HOOK_PRESETS),
  highlightKeywords: z.boolean(),
  statCards: z.boolean(),
  sfxMode: z.enum(SFX_MODES),
  punchZoom: z.boolean(),
  brollTransition: z.enum(BROLL_TRANSITIONS),
  scriptTone: z.string().trim().min(1).max(300),
  featuredMotionTemplateIds: z.array(z.enum(MOTION_TEMPLATE_IDS)).max(12),
  storyDirector: storyDirectorRecipeSchema.optional(),
});
export type ClipStyleRecipe = {
  kind: "clip_style";
  presentationMode: "faceless" | "real_person" | "avatar";
  brollStrategy: ClipStyleBrollStrategy;
  stylePackId?: ActiveStylePackId;
  visualFormatId: CatalogVisualFormatId;
  treatmentPresetId: StylePackTreatmentId;
  palette: [string, string, string];
  personality: string;
  stockMood: StockMood;
  pacing: PacingLevel;
  musicMood: MusicMood;
  subtitle: SubtitleStylePresetConfig;
  headlineHookPreset: HeadlineHookPreset;
  highlightKeywords: boolean;
  statCards: boolean;
  sfxMode: SfxMode;
  punchZoom: boolean;
  brollTransition: (typeof BROLL_TRANSITIONS)[number];
  scriptTone: string;
  featuredMotionTemplateIds: MotionTemplateId[];
  storyDirector?: StoryDirectorPackRecipe;
};

export const motionInsertRecipeSchema = z.discriminatedUnion("insertKind", [
  z.object({
    kind: z.literal("motion_insert"),
    insertKind: z.literal("motion_broll"),
    motionTemplate: motionTemplateConfigSchema,
  }),
  z.object({
    kind: z.literal("motion_insert"),
    insertKind: z.literal("stat_card"),
    enabled: z.literal(true),
    accentColor: hexColorSchema,
    fontFamily: z.string().trim().min(1).max(60),
  }),
  z.object({
    kind: z.literal("motion_insert"),
    insertKind: z.literal("headline_hook"),
    headline: headlineConfigSchema,
  }),
  z.object({
    kind: z.literal("motion_insert"),
    insertKind: z.literal("subtitle_style"),
    subtitle: subtitleConfigSchema,
  }),
]);
export type MotionInsertRecipe = z.infer<typeof motionInsertRecipeSchema>;

export const styleCommunityRecipeSchema = z.union([
  clipStyleRecipeSchema,
  motionInsertRecipeSchema,
]);
export type StyleCommunityRecipe = ClipStyleRecipe | MotionInsertRecipe;

export const appliedStyleSnapshotSchema = z.object({
  schemaVersion: z.literal(1),
  itemSlug: slugSchema,
  itemKind: z.enum(STYLE_COMMUNITY_KINDS),
  version: z.string().trim().min(1).max(32),
  accessTier: z.enum(STYLE_ACCESS_TIERS),
  useBrandColorsOverride: z.boolean(),
  motionThemeFromStyle: z.boolean().optional(),
  recipe: styleCommunityRecipeSchema,
  appliedAt: z.string().datetime(),
});
export type AppliedStyleSnapshot = {
  schemaVersion: 1;
  itemSlug: string;
  itemKind: StyleCommunityKind;
  version: string;
  accessTier: StyleAccessTier;
  useBrandColorsOverride: boolean;
  /** False for a separately selected theme, even when it matches the style's default. */
  motionThemeFromStyle?: boolean;
  recipe: StyleCommunityRecipe;
  appliedAt: string;
};

export function parseAppliedStyleSnapshot(
  json: string | null | undefined,
): AppliedStyleSnapshot | null {
  if (!json) return null;
  try {
    const parsed = appliedStyleSnapshotSchema.safeParse(JSON.parse(json));
    return parsed.success ? (parsed.data as AppliedStyleSnapshot) : null;
  } catch {
    return null;
  }
}

/**
 * Whether picking `nextTemplateId` in the editor ends the clip style this project applied.
 * A clip style is a whole recipe built on one Style Pack (or on none), so a different pack is
 * a different clip: the project must stop naming the style, or the banner, the usage counter
 * and the style's motion card would all keep speaking for a look the customer left.
 * Turning the template off is not a switch, and a motion insert is not a template at all.
 */
export function templateSwitchLeavesAppliedStyle(
  snapshot: AppliedStyleSnapshot | null | undefined,
  nextTemplateId: ActiveStylePackId | null | undefined,
): boolean {
  if (!snapshot || !nextTemplateId) return false;
  if (snapshot.recipe.kind !== "clip_style") return false;
  return snapshot.recipe.stylePackId !== nextTemplateId;
}

export const styleCommunitySeedItemSchema = z.object({
  slug: slugSchema,
  kind: z.enum(STYLE_COMMUNITY_KINDS),
  subKind: z.enum(STYLE_COMMUNITY_SUBKINDS),
  status: z.enum(STYLE_COMMUNITY_STATUSES),
  version: z.string().trim().min(1).max(32),
  thaiTitle: z.string().trim().min(1).max(120),
  tagline: z.string().trim().min(1).max(160),
  accessTier: z.enum(STYLE_ACCESS_TIERS),
  resourceBadge: z.enum(STYLE_RESOURCE_BADGES),
  hasExternalProviderCost: z.boolean(),
  presentationMode: z.enum(STYLE_PRESENTATION_MODES),
  techniques: z.array(z.enum(STYLE_TECHNIQUE_TAGS)).min(1).max(4),
  contentCategories: z.array(z.enum(STYLE_CONTENT_CATEGORIES)).min(1).max(6),
  fitTags: styleFitTagsSchema,
  recipe: styleCommunityRecipeSchema,
  anatomy: z.array(styleAnatomyBeatSchema).min(1).max(12),
  starterScriptBlueprint: starterScriptBlueprintSchema.nullable(),
  constituentSlugs: z.array(slugSchema).max(12),
  previewVideoUrl: z.string().trim().max(500).nullable(),
  previewPosterUrl: z.string().trim().max(500).nullable(),
  featured: z.boolean(),
  sortOrder: z.number().int().min(0).max(100_000),
}).superRefine((item, ctx) => {
  if (item.kind !== item.recipe.kind) {
    ctx.addIssue({
      code: "custom",
      path: ["recipe", "kind"],
      message: `Recipe kind (${item.recipe.kind}) must match item kind (${item.kind})`,
    });
  }
  if (item.accessTier === "FREE" && item.hasExternalProviderCost) {
    ctx.addIssue({
      code: "custom",
      path: ["hasExternalProviderCost"],
      message: "FREE Style Community items cannot require paid external provider spend",
    });
  }
});

export type StyleCommunitySeedItem = {
  slug: string;
  kind: StyleCommunityKind;
  subKind: StyleCommunitySubKind;
  status: StyleCommunityStatus;
  version: string;
  thaiTitle: string;
  tagline: string;
  accessTier: StyleAccessTier;
  resourceBadge: StyleResourceBadge;
  hasExternalProviderCost: boolean;
  presentationMode: StylePresentationMode;
  techniques: StyleTechniqueTag[];
  contentCategories: StyleContentCategory[];
  fitTags: StyleFitTags;
  recipe: StyleCommunityRecipe;
  anatomy: StyleAnatomyBeat[];
  starterScriptBlueprint: StarterScriptBlueprint | null;
  constituentSlugs: string[];
  previewVideoUrl: string | null;
  previewPosterUrl: string | null;
  featured: boolean;
  sortOrder: number;
};

export type StyleCommunityAccessDecision = {
  canBrowse: boolean;
  canApply: boolean;
  reason:
    | "allowed_free"
    | "allowed_paid_equivalent"
    | "allowed_trial_zero_external_cost"
    | "allowed_trial_example_clip"
    | "allowed_internal_team"
    | "login_required"
    | "account_suspended"
    | "locked_pro_preview"
    | "locked_trial_external_cost"
    | "item_unavailable";
  admitsFreeUserToEditor: boolean;
};

export type PublicStyleCommunitySummary = {
  id: string;
  slug: string;
  kind: StyleCommunityKind;
  subKind: StyleCommunitySubKind;
  status: StyleCommunityStatus;
  version: string;
  thaiTitle: string;
  tagline: string;
  accessTier: StyleAccessTier;
  resourceBadge: StyleResourceBadge;
  resourceBadgeLabel: string;
  hasExternalProviderCost: boolean;
  presentationMode: StylePresentationMode;
  techniques: StyleTechniqueTag[];
  contentCategories: StyleContentCategory[];
  fitTags: StyleFitTags;
  previewVideoUrl: string | null;
  previewPosterUrl: string | null;
  featured: boolean;
  sortOrder: number;
  usageCount: number;
  batchSlug: string | null;
  batchTitle: string | null;
  publishedAt: string | null;
  bookmarked?: boolean;
  access?: StyleCommunityAccessDecision;
};

export type PublicStyleCommunityViewerInfo = {
  authenticated: boolean;
  effectivePlan: string;
  isPaidEquivalent: boolean;
  isActiveConversionTrial: boolean;
  isInternalTeam: boolean;
};

export const STYLE_REQUEST_STATUSES = [
  "pending",
  "in_progress",
  "published",
  "declined",
] as const;
export type StyleRequestStatus = (typeof STYLE_REQUEST_STATUSES)[number];

export type PublicStyleRequestSummary = {
  id: string;
  title: string;
  description: string | null;
  desiredKind: StyleCommunityKind;
  status: StyleRequestStatus;
  voteCount: number;
  votedByMe: boolean;
  authorDisplayName: string;
  fulfilledStyle: {
    slug: string;
    thaiTitle: string;
    accessTier: StyleAccessTier;
  } | null;
  fulfilledAt: string | null;
  createdAt: string;
};

export type AdminStyleBatchSummary = {
  id: string;
  slug: string;
  title: string;
  tagline: string | null;
  status: StyleCommunityStatus;
  itemCount: number;
  draftItemCount: number;
  publishedItemCount: number;
  publishedAt: string | null;
  announcedAt: string | null;
  createdAt: string;
};

export type AdminStyleRequestSummary = {
  id: string;
  title: string;
  description: string | null;
  referenceUrl: string | null;
  desiredKind: StyleCommunityKind;
  status: StyleRequestStatus;
  voteCount: number;
  authorName: string | null;
  authorEmail: string | null;
  fulfilledItemId: string | null;
  fulfilledStyle: {
    id: string;
    slug: string;
    thaiTitle: string;
    status: StyleCommunityStatus;
  } | null;
  fulfilledAt: string | null;
  votersNotifiedAt: string | null;
  createdAt: string;
};

export type AdminStyleCommunityItemRow = PublicStyleCommunityDetail & {
  batchId: string | null;
  bookmarkCount: number;
  hasPreviewVideo: boolean;
  hasPreviewPoster: boolean;
};

export type TeamStyleAuthoringMeta = {
  internalRefUrl: string | null;
  internalRefNotes: string | null;
  authorUserId: string | null;
  publishedByUserId: string | null;
};

export type PublicStyleCommunityDetail = PublicStyleCommunitySummary & {
  recipe: StyleCommunityRecipe;
  anatomy: StyleAnatomyBeat[];
  starterScriptBlueprint: StarterScriptBlueprint | null;
  constituentSlugs: string[];
  teamAuthoringMeta?: TeamStyleAuthoringMeta;
};

export type RawStyleCommunityRow = {
  id: string;
  slug: string;
  kind: string;
  subKind: string;
  status: string;
  version: string;
  thaiTitle: string;
  tagline: string;
  accessTier: string;
  resourceBadge: string;
  hasExternalProviderCost: boolean;
  presentationMode: string;
  techniquesJson: string;
  contentCategoriesJson: string;
  fitTagsJson: string;
  recipeJson: string;
  anatomyJson: string;
  starterScriptBlueprintJson: string | null;
  constituentSlugsJson: string;
  previewVideoUrl: string | null;
  previewPosterUrl: string | null;
  internalRefUrl: string | null;
  internalRefNotes: string | null;
  featured: boolean;
  sortOrder: number;
  usageCount: number;
  authorUserId: string | null;
  publishedByUserId: string | null;
  publishedAt: Date | null;
  batch?: { slug: string; title: string } | null;
};

function safeJsonParse<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function asEnumValue<T extends string>(value: string, allowed: readonly T[], fallback: T): T {
  return (allowed as readonly string[]).includes(value) ? (value as T) : fallback;
}

/**
 * The badge a customer reads before applying. "ไม่เสียเครดิตเพิ่ม" is a promise, so it is
 * checked against the recipe instead of trusted from the row: a clip style whose footage plan
 * is `auto_mix` (applies the recommended AutoMix, which carries paid AI-image slots) or
 * `ai_image` can spend Hero AI Image credits, whatever badge it was saved with. Every other
 * badge already names a cost and is returned as stored; an unreadable recipe changes nothing.
 */
export function truthfulResourceBadge(
  stored: StyleResourceBadge,
  recipeJson: string | null | undefined,
): StyleResourceBadge {
  if (stored !== "zero_extra_credit") return stored;
  const recipe = safeJsonParse<{ kind?: unknown; brollStrategy?: unknown } | null>(recipeJson, null);
  return recipe?.kind === "clip_style"
    && (recipe.brollStrategy === "auto_mix" || recipe.brollStrategy === "ai_image")
    ? "uses_ai_image_credits"
    : stored;
}

/**
 * Explicit public summary projection — never spreads raw DB columns, guaranteeing
 * internalRefUrl / internalRefNotes / internal user ids can never leak publicly.
 */
export function toPublicStyleCommunitySummary(
  row: RawStyleCommunityRow,
  extra?: { bookmarked?: boolean; access?: StyleCommunityAccessDecision },
): PublicStyleCommunitySummary {
  const resourceBadge = truthfulResourceBadge(
    asEnumValue(row.resourceBadge, STYLE_RESOURCE_BADGES, "zero_extra_credit"),
    row.recipeJson,
  );
  const parsedFitTags = styleFitTagsSchema.safeParse(safeJsonParse(row.fitTagsJson, null));
  const fitTags: StyleFitTags = parsedFitTags.success
    ? parsedFitTags.data
    : {
        topics: ["general"],
        narrativeStructures: ["showcase_montage"],
        moods: ["clear"],
        recommendedDurationSec: [30, 60],
        hasNumbersOrStats: false,
      };
  return {
    id: row.id,
    slug: row.slug,
    kind: asEnumValue(row.kind, STYLE_COMMUNITY_KINDS, "clip_style"),
    subKind: asEnumValue(row.subKind, STYLE_COMMUNITY_SUBKINDS, "faceless"),
    status: asEnumValue(row.status, STYLE_COMMUNITY_STATUSES, "draft"),
    version: row.version,
    thaiTitle: row.thaiTitle,
    tagline: clipEditorialUpgradeFor(row)?.tagline ?? row.tagline,
    accessTier: asEnumValue(row.accessTier, STYLE_ACCESS_TIERS, "PRO"),
    resourceBadge,
    resourceBadgeLabel: STYLE_RESOURCE_BADGE_LABELS[resourceBadge],
    hasExternalProviderCost: row.hasExternalProviderCost,
    presentationMode: asEnumValue(row.presentationMode, STYLE_PRESENTATION_MODES, "faceless"),
    techniques: safeJsonParse<StyleTechniqueTag[]>(row.techniquesJson, ["stock_video"]),
    contentCategories: safeJsonParse<StyleContentCategory[]>(
      row.contentCategoriesJson,
      ["knowledge_business"],
    ),
    fitTags,
    previewVideoUrl: row.previewVideoUrl ?? null,
    previewPosterUrl: row.previewPosterUrl ?? null,
    featured: row.featured,
    sortOrder: row.sortOrder,
    usageCount: row.usageCount,
    batchSlug: row.batch?.slug ?? null,
    batchTitle: row.batch?.title ?? null,
    publishedAt: row.publishedAt ? row.publishedAt.toISOString() : null,
    ...(extra?.bookmarked !== undefined ? { bookmarked: extra.bookmarked } : {}),
    ...(extra?.access !== undefined ? { access: extra.access } : {}),
  };
}

/**
 * Detail projection. Includes `teamAuthoringMeta` ONLY when `includeInternalMeta === true`.
 */
export function toPublicStyleCommunityDetail(
  row: RawStyleCommunityRow,
  options?: {
    includeInternalMeta?: boolean;
    bookmarked?: boolean;
    access?: StyleCommunityAccessDecision;
  },
): PublicStyleCommunityDetail | null {
  const recipeParsed = styleCommunityRecipeSchema.safeParse(safeJsonParse(row.recipeJson, null));
  if (!recipeParsed.success) return null;
  const anatomyParsed = z
    .array(styleAnatomyBeatSchema)
    .safeParse(safeJsonParse(row.anatomyJson, []));
  const starterParsed = row.starterScriptBlueprintJson
    ? starterScriptBlueprintSchema.safeParse(safeJsonParse(row.starterScriptBlueprintJson, null))
    : null;

  const summary = toPublicStyleCommunitySummary(row, {
    bookmarked: options?.bookmarked,
    access: options?.access,
  });
  const starter = starterParsed?.success ? starterParsed.data : null;
  const editorial = clipEditorialUpgradeFor(row);
  const recipe = recipeParsed.data as StyleCommunityRecipe;
  // Upgrade only the original published tour defaults when applying a fresh
  // style. Existing snapshots, authored recipes and later overrides stay intact.
  if (editorial?.whiteCapsule && recipe.kind === "clip_style"
    && recipe.subtitle.preset === "box-rounded" && recipe.subtitle.effect === "quick"
    && recipe.subtitle.fontFamily === "Kanit" && recipe.subtitle.textColor === "#FFFFFF"
    && recipe.subtitle.accentColor === "#38BDF8") {
    recipe.subtitle = {
      ...recipe.subtitle,
      preset: "box-white", textColor: "#111827", accentColor: "#075985", shadow: false,
    };
  }
  // List and how-to styles number the points a script announces. A style applied before
  // this keeps what it saved.
  if (recipe.kind === "clip_style" && summary.fitTags.narrativeStructures.includes("numbered_list")
    && takesPointNumbers(recipe.subtitle)) {
    recipe.subtitle = { ...recipe.subtitle, numberPoints: true };
  }
  // A published karaoke caption insert was stored with the bounce effect, which
  // moves the whole card and lights no word. Rows that are out keep their old
  // recipe, so read them as the word by word highlight they are sold as, at its size.
  if (recipe.kind === "motion_insert" && recipe.insertKind === "subtitle_style"
    && recipe.subtitle?.preset === "karaoke-box" && recipe.subtitle.effect === "bounce") {
    recipe.subtitle = { ...recipe.subtitle, effect: "karaoke", fontSize: Math.max(recipe.subtitle.fontSize ?? 0, 84) };
  }
  // A style applied now gets today's drawing. One applied before is read from its own snapshot.
  if (recipe.kind === "clip_style" || recipe.insertKind === "subtitle_style") {
    recipe.subtitle = { ...recipe.subtitle, look: CURRENT_LOOK };
  } else if (recipe.insertKind === "headline_hook") {
    recipe.headline = { ...recipe.headline, look: CURRENT_LOOK };
  }

  return {
    ...summary,
    recipe,
    anatomy: anatomyParsed.success ? anatomyParsed.data : [],
    starterScriptBlueprint: starter && editorial
      ? { ...starter, cueNotes: [...new Set([...starter.cueNotes, ...editorial.cueNotes])].slice(0, 8) }
      : starter,
    constituentSlugs: safeJsonParse<string[]>(row.constituentSlugsJson, []),
    ...(options?.includeInternalMeta === true
      ? {
          teamAuthoringMeta: {
            internalRefUrl: row.internalRefUrl ?? null,
            internalRefNotes: row.internalRefNotes ?? null,
            authorUserId: row.authorUserId ?? null,
            publishedByUserId: row.publishedByUserId ?? null,
          },
        }
      : {}),
  };
}

export type BrandChannelInheritanceInput = {
  voiceProvider?: string | null;
  voiceId?: string | null;
  geminiVoiceStyle?: string | null;
  /** The brand voice's own speed; used when the style is normal-paced. */
  ttsSpeed?: number | null;
  logoOverlay?: LogoOverlayConfig | null;
  brandPalette?: [string, string, string] | null;
  allowLogoOverlay?: boolean;
};

export type ResolvedClipStyleProjectDefaults = {
  presentationMode: "faceless" | "real_person" | "avatar";
  editorMode: "script" | "upload";
  useAvatar: boolean;
  brollSource: "stock" | "automix" | "kie-image";
  mixPreset: "free" | "recommended" | "full_ai";
  palette: [string, string, string];
  subtitle: SubtitleStylePresetConfig;
  headlineHookPreset: HeadlineHookPreset;
  highlightKeywords: boolean;
  statCards: boolean;
  sfxMode: SfxMode;
  punchZoom: boolean;
  brollTransition: (typeof BROLL_TRANSITIONS)[number];
  pacing: PacingLevel;
  /** Voice speed the style's pacing asks for (1 = normal: nothing to set). */
  ttsSpeed: number;
  musicMood: MusicMood;
  titleDirection?: ActiveStylePackId;
  stylePackId?: ActiveStylePackId;
  /** Voice tone of the style's template; absent for a style built on no template. */
  geminiVoiceStyle?: GeminiVoiceStyleId;
  motionThemeId?: MotionTemplateConfig["themeId"];
  voiceProvider?: "gemini" | "elevenlabs" | "omnivoice";
  voiceId?: string;
  logoOverlay?: LogoOverlayConfig;
  useBrandColorsOverride: boolean;
};

export function styleTitleDirection(slug?: string, fallback?: ActiveStylePackId): ActiveStylePackId | undefined {
  switch (slug) {
    case "clip-2d-myth-folklore-twist": return "thai-ghost";
    case "clip-3d-diorama-ancient-mystery": return "true-crime";
    case "clip-3d-diorama-world-history":
    case "clip-2d-chronicle-legend":
    case "clip-2d-biography-turning-point":
    case "clip-era-comparison-split":
    case "clip-timeline-fast-recap": return "thai-history";
    case "clip-ai-news-60s-radar":
    case "clip-split-screen-news-take": return "news-fast";
    case "clip-faceless-doodle-explainer": return "comic-story";
    case "clip-salaryman-wealth-formula": return "finance-clear";
    case "clip-tiktok-affiliate-unboxing":
    case "clip-value-vs-price-battle": return "shop-review";
    case "clip-technician-3-tips-authority": return "listicle-fast";
    default: return fallback;
  }
}

function normalizeValidBrandPalette(
  palette: [string, string, string] | null | undefined,
): [string, string, string] | null {
  if (!palette) return null;
  const c0 = normalizeHexColor(palette[0]);
  const c1 = normalizeHexColor(palette[1]);
  const c2 = normalizeHexColor(palette[2]);
  return c0 && c1 && c2 ? [c0, c1, c2] : null;
}

/**
 * ADR 0069: Preview visual/editorial layers follow the applied Clip Style 100%
 * unless `snapshot.useBrandColorsOverride === true`. Voice and corner brand mark
 * inherit from แบรนด์ของฉัน without ever mutating the saved Brand Profile.
 */
export function resolveAppliedClipStyleProjectDefaults(input: {
  snapshot: Pick<AppliedStyleSnapshot, "recipe" | "useBrandColorsOverride"> & { itemSlug?: string };
  brandChannelDefaults?: BrandChannelInheritanceInput | null;
}): ResolvedClipStyleProjectDefaults {
  const { snapshot, brandChannelDefaults } = input;
  if (snapshot.recipe.kind !== "clip_style") {
    throw new Error("resolveAppliedClipStyleProjectDefaults requires a clip_style recipe");
  }
  const recipe = snapshot.recipe;
  const overrideBrandPalette = snapshot.useBrandColorsOverride
    ? normalizeValidBrandPalette(brandChannelDefaults?.brandPalette)
    : null;
  const effectivePalette: [string, string, string] = overrideBrandPalette ?? [...recipe.palette];
  // Older published recipes kept polish flags only at the recipe root. Carry them to
  // the editor's subtitle defaults so its smart fallback cannot turn stat cards back on.
  // Explicit subtitle polish choices (including false) remain authoritative.
  const effectiveSubtitle: SubtitleStylePresetConfig = {
    ...recipe.subtitle,
    highlightKeywords: recipe.subtitle.highlightKeywords ?? recipe.highlightKeywords,
    statCards: recipe.subtitle.statCards ?? recipe.statCards,
    sfxMode: recipe.subtitle.sfxMode ?? recipe.sfxMode,
    ...(overrideBrandPalette ? { accentColor: overrideBrandPalette[1] } : {}),
  };

  const brollSource: "stock" | "automix" | "kie-image" =
    recipe.brollStrategy === "ai_image"
      ? "kie-image"
      : recipe.brollStrategy === "auto_mix"
        ? "automix"
        : "stock";
  const mixPreset: "free" | "recommended" | "full_ai" =
    recipe.brollStrategy === "ai_image"
      ? "full_ai"
      : recipe.brollStrategy === "auto_mix"
        ? "recommended"
        : "free";

  const rawProvider = brandChannelDefaults?.voiceProvider?.trim();
  const voiceProvider =
    recipe.presentationMode === "faceless"
    && (rawProvider === "gemini" || rawProvider === "elevenlabs" || rawProvider === "omnivoice")
      ? rawProvider
      : undefined;
  const voiceId =
    recipe.presentationMode === "faceless"
    && brandChannelDefaults?.voiceId?.trim()
      ? brandChannelDefaults.voiceId.trim()
      : undefined;

  const logoOverlay =
    brandChannelDefaults?.allowLogoOverlay === true && brandChannelDefaults.logoOverlay
      ? { ...brandChannelDefaults.logoOverlay }
      : undefined;

  // Title art is independent of the render pack. A history or folklore style
  // can have its own art without inheriting another pack's B-roll or voice.
  const titleDirection = styleTitleDirection(snapshot.itemSlug, recipe.stylePackId);
  const firstMotionTheme = recipe.featuredMotionTemplateIds[0]
    ? normalizeMotionTemplateConfig(undefined, recipe.featuredMotionTemplateIds[0])?.themeId
    : undefined;

  return {
    presentationMode: recipe.presentationMode,
    editorMode: recipe.presentationMode === "real_person" ? "upload" : "script",
    useAvatar: recipe.presentationMode === "avatar",
    brollSource,
    mixPreset,
    palette: effectivePalette,
    subtitle: effectiveSubtitle,
    headlineHookPreset: recipe.headlineHookPreset,
    ...(titleDirection ? { titleDirection } : {}),
    highlightKeywords: recipe.highlightKeywords,
    statCards: recipe.statCards,
    sfxMode: recipe.sfxMode,
    punchZoom: recipe.punchZoom,
    brollTransition: recipe.brollTransition,
    pacing: recipe.pacing,
    ttsSpeed: TEMPLATE_TTS_SPEED_BY_PACING[recipe.pacing],
    musicMood: recipe.musicMood,
    ...(recipe.stylePackId
      ? { stylePackId: recipe.stylePackId, geminiVoiceStyle: TEMPLATE_VOICE_STYLE_BY_ID[recipe.stylePackId] }
      : {}),
    ...(firstMotionTheme && recipe.brollStrategy === "motion_heavy"
      ? { motionThemeId: firstMotionTheme }
      : {}),
    ...(voiceProvider ? { voiceProvider } : {}),
    ...(voiceId ? { voiceId } : {}),
    ...(logoOverlay ? { logoOverlay } : {}),
    useBrandColorsOverride: Boolean(overrideBrandPalette),
  };
}

/**
 * The palette motion scenes should take from an applied clip style, read from the snapshot
 * frozen at apply time. `null` when the customer chose their own brand colours, for a motion
 * insert (it is not a whole-clip look), and for anything unreadable.
 */
export function appliedClipStylePaletteFromJson(
  json: string | null | undefined,
): [string, string, string] | null {
  const snapshot = parseAppliedStyleSnapshot(json);
  if (!snapshot || snapshot.recipe.kind !== "clip_style" || snapshot.useBrandColorsOverride) return null;
  return [...snapshot.recipe.palette];
}

/**
 * Stock Mood + Pacing a render should use for an applied clip style that pins NO Style Pack,
 * read from the immutable `appliedStyleSnapshotJson` (never re-resolved from the catalog).
 * A style that carries a `stylePackId` returns `null`: its pack already supplies both facets.
 *
 * A recipe's mood is authored with looser limits than the wire shape the keyword/stock routes
 * accept, so it is cut down to that shape here; the fallback list is topped up to the fixed
 * length with the mood's own positive concepts. Anything unreadable yields `null` — a mood is
 * a flavour, never a reason for a render to stop.
 */
export function appliedClipStyleRenderFacetsFromJson(
  json: string | null | undefined,
): StyleRenderFacets | null {
  if (!json) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    return null;
  }
  const snapshot = appliedStyleSnapshotSchema.safeParse(raw);
  if (!snapshot.success) return null;
  const { recipe, itemSlug } = snapshot.data;
  if (recipe.kind !== "clip_style" || recipe.stylePackId) return null;

  const concepts = (list: readonly string[], max: number) =>
    list
      .map((item) => item.trim().slice(0, STOCK_MOOD_LIMITS.concept).trim())
      .filter((item, index, all) => item.length > 0 && all.indexOf(item) === index)
      .slice(0, max);
  const mood = recipe.stockMood;
  const fallbackPool = concepts([...mood.fallbackQueries, ...mood.positive], STOCK_MOOD_LIMITS.fallbackQueries);
  if (fallbackPool.length === 0) return null;
  const fallbackQueries = Array.from(
    { length: STOCK_MOOD_LIMITS.fallbackQueries },
    (_, index) => fallbackPool[index % fallbackPool.length],
  );

  const facets = styleRenderFacetsSchema.safeParse({
    id: `style:${itemSlug}`,
    pacing: recipe.pacing,
    stockMood: {
      queryToken: mood.queryToken.trim().slice(0, STOCK_MOOD_LIMITS.queryToken).trim(),
      positive: concepts(mood.positive, STOCK_MOOD_LIMITS.positive),
      avoid: concepts(mood.avoid, STOCK_MOOD_LIMITS.avoid),
      direction: mood.direction.trim().slice(0, STOCK_MOOD_LIMITS.direction).trim(),
      fallbackQueries,
    },
  });
  return facets.success ? facets.data : null;
}
