import "server-only";
import { isSmartViralDefaultsEnabled, resolveSmartDefaultV2Sub } from "@/app/(dashboard)/video-editor/_v2/subtitle-style";
import {
  buildMotionBrollUri,
  markMotionCatalogSample,
  normalizeMotionTemplateConfig,
} from "@/lib/motion-broll-catalog";
import { motionThemeDefaultSubtitlePreset } from "@/lib/motion-subtitle-preset";

import type { Prisma, PrismaClient } from "@prisma/client";
import { canUseLogoOverlay, getDefaultBrandPreference } from "@/lib/brand-assets.server";
import {
  createCatalogTreatmentPin,
  isTreatmentPresetId,
  treatmentPresetThaiLabel,
} from "@/lib/brand-treatment-catalog";
import { CATALOG_VISUAL_FORMATS } from "@/lib/brand-visual-system";
import {
  brandVisualPinAdmissionFields,
  renderTimePinAdmissionFields,
  resolveOwnerPinAdmission,
  type BrandVisualPinAdmissionFields,
  type PersistedPinAdmissionFields,
} from "@/lib/brand-visual-pin-admission.server";
import { EDITOR_DEFAULT_DRAFT } from "@/lib/editor-default-draft";
import type { SubtitleStylePresetConfig } from "@/lib/editor-style-preset-contract";
import {
  advanceEditorProjectBrandAsset,
  prepareEditorProjectBrandAsset,
  type EditorProjectBrandAssetFence,
} from "@/lib/editor-project-brand-asset.server";
import { sanitizeEditorProjectTitle } from "@/lib/editor-project-title";
import { encodeEditorProjectDraft } from "@/lib/editor-projects";
import {
  applyHeadlineHookPatchWithFallback,
  directTemplateTitle,
  createDefaultHeadlineHook,
  SMART_DEFAULT_HEADLINE_DURATION_MS,
  normalizeHeadlineHook, savedHeadlineHook,
  scriptHeadline,
  timeOfStyle,
  type HeadlineHookConfig,
} from "@/lib/headline-hook";
import { CURRENT_LOOK } from "@/lib/look";
import { keepNumbers, numbersStayOff } from "@/lib/numbered-points";
import { normalizeStyleCommunityWindowOverrides } from "@/lib/style-community-window-overrides";
import { prisma } from "@/lib/prisma";
import { buildStylePackProjectLookSnapshot, type ProjectLookSnapshot } from "@/lib/project-look.server";
import { isActiveStylePackId } from "@/lib/style-pack-catalog";
import {
  evaluateStyleCommunityItemAccess,
  isStyleCommunityTeamMember,
  type StyleCommunityViewerContext,
} from "@/lib/style-community-access";
import { resolveStyleCommunityViewerContext } from "@/lib/style-community-access.server";
import {
  parseAppliedStyleSnapshot,
  resolveAppliedClipStyleProjectDefaults,
  styleCommunityRecipeSchema,
  toPublicStyleCommunityDetail,
  toPublicStyleCommunitySummary,
  type AppliedStyleSnapshot,
  type BrandChannelInheritanceInput,
  type ClipStyleRecipe,
  type PublicStyleCommunityDetail,
  type PublicStyleCommunitySummary,
  type RawStyleCommunityRow,
  type StyleAccessTier,
  type StyleCommunityAccessDecision,
  type StyleCommunityKind,
  type StyleCommunityStatus,
  type StyleContentCategory,
  type StylePresentationMode,
  type StyleTechniqueTag,
} from "@/lib/style-community-contract";
import { seedFoundingStyleCommunity } from "@/lib/style-community-seed";
import { FOUNDING_STYLE_BATCH } from "@/lib/style-community-seed-data";
import { visibleTtsProvider } from "@/lib/tts-providers";

export type StyleCommunityDbClient = PrismaClient | Prisma.TransactionClient;

export type StyleCommunityAccessErrorCode =
  | StyleCommunityAccessDecision["reason"]
  | "project_not_found"
  | "invalid_recipe";

export class StyleCommunityAccessError extends Error {
  code: StyleCommunityAccessErrorCode;
  status: number;

  constructor(code: StyleCommunityAccessErrorCode, status: number, message: string) {
    super(message);
    this.name = "StyleCommunityAccessError";
    this.code = code;
    this.status = status;
  }
}

const seededDatabaseUrls = new Set<string>();

export function resetStyleCommunitySeedMemoForTests(): void {
  seededDatabaseUrls.clear();
}

/**
 * Idempotently ensure the Founding Style Batch and missing Founding items exist.
 * Never overwrites existing rows so admin edits (`accessTier`, `featured`, `status`,
 * `sortOrder`) remain durable across server restarts. Runs plain queries outside any
 * interactive transaction to keep SQLite contention near zero.
 */
export async function ensureFoundingStyleCommunitySeeded(
  db: StyleCommunityDbClient = prisma,
  now: Date = new Date(),
): Promise<{ batchId: string; insertedCount: number }> {
  const dbKey = process.env.DATABASE_URL ?? "__default__";
  if (db === prisma && seededDatabaseUrls.has(dbKey)) {
    const batch = await db.styleBatch.findUnique({
      where: { slug: FOUNDING_STYLE_BATCH.slug },
      select: { id: true },
    });
    if (batch) return { batchId: batch.id, insertedCount: 0 };
    seededDatabaseUrls.delete(dbKey);
  }

  const result = await seedFoundingStyleCommunity(db, now);
  if (db === prisma) {
    seededDatabaseUrls.add(dbKey);
  }
  return result;
}

export type ListStyleCommunityCatalogInput = {
  userId?: string | null;
  modeTab?: "all_new" | "clip_style" | "motion_insert";
  kind?: StyleCommunityKind;
  presentationMode?: StylePresentationMode;
  technique?: StyleTechniqueTag;
  category?: StyleContentCategory;
  accessTier?: StyleAccessTier;
  search?: string;
  bookmarkedOnly?: boolean;
  includeStatuses?: readonly StyleCommunityStatus[];
  now?: Date;
};

export async function listStyleCommunityCatalog(
  input: ListStyleCommunityCatalogInput = {},
): Promise<{
  items: PublicStyleCommunitySummary[];
  viewer: StyleCommunityViewerContext | null;
}> {
  const now = input.now ?? new Date();
  await ensureFoundingStyleCommunitySeeded(prisma, now);

  const viewer = await resolveStyleCommunityViewerContext(input.userId, now);
  const allowedStatuses: StyleCommunityStatus[] =
    viewer?.isInternalTeam && input.includeStatuses && input.includeStatuses.length > 0
      ? [...input.includeStatuses]
      : ["published"];

  const kindFilter: StyleCommunityKind | undefined =
    input.kind
    ?? (input.modeTab === "clip_style"
      ? "clip_style"
      : input.modeTab === "motion_insert"
        ? "motion_insert"
        : undefined);

  const [rows, bookmarkRows] = await Promise.all([
    prisma.styleCommunityItem.findMany({
      where: {
        status: { in: allowedStatuses },
        ...(kindFilter ? { kind: kindFilter } : {}),
        ...(input.accessTier ? { accessTier: input.accessTier } : {}),
      },
      include: { batch: { select: { slug: true, title: true } } },
      orderBy:
        input.modeTab === "all_new"
          ? [{ featured: "desc" }, { sortOrder: "asc" }, { createdAt: "desc" }]
          : [{ sortOrder: "asc" }, { featured: "desc" }],
    }),
    viewer
      ? prisma.styleBookmark.findMany({
          where: { userId: viewer.userId },
          select: { itemId: true },
        })
      : Promise.resolve([]),
  ]);

  const bookmarkedIds = new Set(bookmarkRows.map((row) => row.itemId));
  const searchQuery = input.search?.trim().toLowerCase() ?? "";

  const projected: PublicStyleCommunitySummary[] = [];
  for (const row of rows as RawStyleCommunityRow[]) {
    const access = evaluateStyleCommunityItemAccess({
      item: {
        status: row.status,
        accessTier: row.accessTier === "FREE" ? "FREE" : "PRO",
        hasExternalProviderCost: row.hasExternalProviderCost,
      },
      viewer,
    });
    if (!access.canBrowse) continue;

    const bookmarked = viewer ? bookmarkedIds.has(row.id) : undefined;
    if (input.bookmarkedOnly && !bookmarked) continue;

    const summary = toPublicStyleCommunitySummary(row, {
      ...(bookmarked !== undefined ? { bookmarked } : {}),
      access,
    });

    if (
      input.presentationMode
      && input.presentationMode !== "any"
      && summary.presentationMode !== "any"
      && summary.presentationMode !== input.presentationMode
    ) {
      continue;
    }
    if (input.technique && !summary.techniques.includes(input.technique)) continue;
    if (input.category && !summary.contentCategories.includes(input.category)) continue;

    if (searchQuery) {
      const haystack = [
        summary.slug,
        summary.thaiTitle,
        summary.tagline,
        ...summary.fitTags.topics,
        ...summary.fitTags.moods,
      ]
        .join(" ")
        .toLowerCase();
      if (!haystack.includes(searchQuery)) continue;
    }

    projected.push(summary);
  }

  return { items: projected, viewer };
}

export async function getStyleCommunityDetail(input: {
  slug: string;
  userId?: string | null;
  now?: Date;
}): Promise<{
  item: PublicStyleCommunityDetail | null;
  constituents: PublicStyleCommunitySummary[];
  viewer: StyleCommunityViewerContext | null;
}> {
  const now = input.now ?? new Date();
  await ensureFoundingStyleCommunitySeeded(prisma, now);

  const [viewer, row] = await Promise.all([
    resolveStyleCommunityViewerContext(input.userId, now),
    prisma.styleCommunityItem.findUnique({
      where: { slug: input.slug },
      include: { batch: { select: { slug: true, title: true } } },
    }),
  ]);

  if (!row) {
    return { item: null, constituents: [], viewer };
  }

  const access = evaluateStyleCommunityItemAccess({
    item: {
      status: row.status,
      accessTier: row.accessTier === "FREE" ? "FREE" : "PRO",
      hasExternalProviderCost: row.hasExternalProviderCost,
    },
    viewer,
  });

  if (!access.canBrowse) {
    return { item: null, constituents: [], viewer };
  }

  const bookmark = viewer
    ? await prisma.styleBookmark.findUnique({
        where: { userId_itemId: { userId: viewer.userId, itemId: row.id } },
        select: { id: true },
      })
    : null;

  const detail = toPublicStyleCommunityDetail(row as RawStyleCommunityRow, {
    includeInternalMeta: Boolean(viewer?.isInternalTeam),
    ...(viewer ? { bookmarked: Boolean(bookmark) } : {}),
    access,
  });

  if (!detail) {
    return { item: null, constituents: [], viewer };
  }

  const constituentRows =
    detail.constituentSlugs.length > 0
      ? await prisma.styleCommunityItem.findMany({
          where: {
            slug: { in: detail.constituentSlugs },
            ...(viewer?.isInternalTeam ? {} : { status: "published" }),
          },
          include: { batch: { select: { slug: true, title: true } } },
        })
      : [];

  const constituentMap = new Map(
    (constituentRows as RawStyleCommunityRow[]).map((candidate) => {
      const candidateAccess = evaluateStyleCommunityItemAccess({
        item: {
          status: candidate.status,
          accessTier: candidate.accessTier === "FREE" ? "FREE" : "PRO",
          hasExternalProviderCost: candidate.hasExternalProviderCost,
        },
        viewer,
      });
      return [
        candidate.slug,
        toPublicStyleCommunitySummary(candidate, { access: candidateAccess }),
      ];
    }),
  );

  const constituents = detail.constituentSlugs
    .map((slug) => constituentMap.get(slug))
    .filter((entry): entry is PublicStyleCommunitySummary => Boolean(entry));

  return { item: detail, constituents, viewer };
}

function accessErrorStatus(reason: StyleCommunityAccessDecision["reason"]): number {
  if (reason === "login_required") return 401;
  if (reason === "item_unavailable") return 404;
  return 403;
}

function accessErrorMessage(reason: StyleCommunityAccessDecision["reason"]): string {
  switch (reason) {
    case "login_required":
      return "กรุณาเข้าสู่ระบบก่อนนำสไตล์ไปใช้งาน";
    case "account_suspended":
      return "บัญชีนี้ถูกระงับการใช้งานชั่วคราว";
    case "item_unavailable":
      return "ไม่พบสไตล์ที่เลือกหรือยังไม่เปิดใช้งาน";
    case "locked_trial_external_cost":
      return "สไตล์นี้ใช้การสร้างภาพ AI หรือ Avatar ภายนอก — อัปเกรดเป็น PRO เพื่อใช้งานได้ทันที";
    case "locked_pro_preview":
      return "สไตล์นี้สำหรับสมาชิก PRO — อัปเกรดเพื่อใช้งานและส่งออกคลิป";
    default:
      return "ไม่สามารถใช้สไตล์นี้ได้";
  }
}

function parseJsonObject(raw: string | null | undefined): Record<string, unknown> {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

export type BrandChannelInheritance = {
  /** The brand everything below comes from; null when the account has none. */
  profile: { name: string; niche: string } | null;
  channelDefaults: BrandChannelInheritanceInput;
  accountFallbackVoice: {
    voiceEngine: "gemini" | "elevenlabs" | "omnivoice";
    geminiVoiceName?: string;
    voiceId: string;
    avatarId: string;
  };
};

export async function resolveBrandChannelInheritance(input: {
  userId: string;
  effectivePlan: string;
}): Promise<BrandChannelInheritance> {
  const [userRow, brandProfiles] = await Promise.all([
    prisma.user.findUnique({
      where: { id: input.userId },
      select: {
        ttsProvider: true,
        geminiVoiceName: true,
        elevenlabsVoiceId: true,
        heygenAvatarId: true,
      },
    }),
    prisma.brandProfile.findMany({
      where: { userId: input.userId, archivedAt: null, frozenAt: null },
      orderBy: [
        { activeRevisionNumber: "desc" },
        { lastUsedAt: "desc" },
        { updatedAt: "desc" },
      ],
      take: 1,
      include: {
        revisions: { orderBy: { version: "desc" }, take: 1 },
        draft: true,
      },
    }),
  ]);

  let voiceProvider: string | null = null;
  let voiceId: string | null = null;
  let geminiVoiceStyle: string | null = null;
  let ttsSpeed: number | null = null;
  let brandPalette: [string, string, string] | null = null;

  const profile = brandProfiles[0];
  const rawPayload = profile?.revisions[0]?.payloadJson ?? profile?.draft?.payloadJson ?? null;
  if (rawPayload) {
    const payload = parseJsonObject(rawPayload);
    const voice = payload.voice && typeof payload.voice === "object"
      ? (payload.voice as Record<string, unknown>)
      : null;
    if (voice) {
      if (typeof voice.provider === "string") voiceProvider = voice.provider;
      if (typeof voice.voiceId === "string") voiceId = voice.voiceId;
      if (typeof voice.geminiVoiceStyle === "string") geminiVoiceStyle = voice.geminiVoiceStyle;
      if (typeof voice.ttsSpeed === "number" && Number.isFinite(voice.ttsSpeed) && voice.ttsSpeed > 0) {
        ttsSpeed = voice.ttsSpeed;
      }
    }
    const visual = payload.visual && typeof payload.visual === "object"
      ? (payload.visual as Record<string, unknown>)
      : null;
    const rawPalette = Array.isArray(visual?.palette) ? visual.palette : null;
    if (
      rawPalette
      && rawPalette.length >= 3
      && typeof rawPalette[0] === "string"
      && typeof rawPalette[1] === "string"
      && typeof rawPalette[2] === "string"
    ) {
      brandPalette = [rawPalette[0], rawPalette[1], rawPalette[2]];
    }
  }

  const allowLogoOverlay = canUseLogoOverlay(input.effectivePlan);
  const logoPref = allowLogoOverlay ? await getDefaultBrandPreference(input.userId) : null;

  return {
    profile: profile ? { name: profile.name, niche: profile.niche } : null,
    channelDefaults: {
      voiceProvider,
      voiceId,
      geminiVoiceStyle,
      ttsSpeed,
      logoOverlay: logoPref?.config ?? null,
      brandPalette,
      allowLogoOverlay,
    },
    accountFallbackVoice: {
      voiceEngine: visibleTtsProvider(userRow?.ttsProvider),
      geminiVoiceName: userRow?.geminiVoiceName?.trim() || undefined,
      voiceId: userRow?.elevenlabsVoiceId?.trim() ?? "",
      avatarId: userRow?.heygenAvatarId?.trim() ?? "",
    },
  };
}

export async function resolveUserBrandPaletteForStyle(
  userId: string,
): Promise<[string, string, string] | null> {
  const brandProfiles = await prisma.brandProfile.findMany({
    where: { userId, archivedAt: null, frozenAt: null },
    orderBy: [
      { activeRevisionNumber: "desc" },
      { lastUsedAt: "desc" },
      { updatedAt: "desc" },
    ],
    take: 1,
    include: {
      revisions: { orderBy: { version: "desc" }, take: 1 },
      draft: true,
    },
  });
  const profile = brandProfiles[0];
  const rawPayload = profile?.revisions[0]?.payloadJson ?? profile?.draft?.payloadJson ?? null;
  if (!rawPayload) return null;
  const payload = parseJsonObject(rawPayload);
  const visual = payload.visual && typeof payload.visual === "object"
    ? (payload.visual as Record<string, unknown>)
    : null;
  const rawPalette = Array.isArray(visual?.palette) ? visual.palette : null;
  if (
    rawPalette
    && rawPalette.length >= 3
    && typeof rawPalette[0] === "string"
    && typeof rawPalette[1] === "string"
    && typeof rawPalette[2] === "string"
  ) {
    return [rawPalette[0], rawPalette[1], rawPalette[2]];
  }
  return null;
}

export function buildProjectLookSnapshotForClipStyle(
  recipe: ClipStyleRecipe,
  effectivePalette: [string, string, string],
): ProjectLookSnapshot | null {
  if (recipe.stylePackId && isActiveStylePackId(recipe.stylePackId)) {
    const snapshot = buildStylePackProjectLookSnapshot(recipe.stylePackId);
    if (snapshot.schemaVersion === 2 && snapshot.brandVisualLanguage) {
      return {
        ...snapshot,
        brandVisualLanguage: {
          ...snapshot.brandVisualLanguage,
          palette: [...effectivePalette],
        },
      };
    }
    return snapshot;
  }

  if (!isTreatmentPresetId(recipe.treatmentPresetId)) return null;
  const format = CATALOG_VISUAL_FORMATS.find((candidate) => candidate.id === recipe.visualFormatId);
  if (!format) return null;
  const treatmentPin = createCatalogTreatmentPin(recipe.treatmentPresetId, "creator");
  return {
    schemaVersion: 2,
    visualFormatId: format.id,
    recipeVersion: format.recipeVersion,
    treatment: treatmentPresetThaiLabel(treatmentPin),
    treatmentPin,
    brandVisualLanguage: {
      palette: [...effectivePalette],
      personality: recipe.personality,
      peopleAndSetting: "",
      memorableCues: [],
      visualNotes: "",
    },
    stylePack: null,
  };
}

export type ApplyStyleCommunityItemInput = {
  userId: string | null;
  slug: string;
  projectId?: string | null;
  targetWindowIndex?: number;
  useBrandColorsOverride?: boolean;
  replaceScriptWithStarter?: boolean;
  /** The captions saved for the clip the project holds. */
  clipCaptions?: { numberPoints?: boolean } | null;
  /** Only for the Create page's fixed examples. See `evaluateStyleCommunityItemAccess`. */
  exampleClip?: boolean;
  now?: Date;
};

export type ApplyStyleCommunityItemResult = {
  projectId: string;
  createdNewProject: boolean;
  itemSlug: string;
  itemKind: StyleCommunityKind;
  version: string;
  snapshot: AppliedStyleSnapshot;
  appliedUseBrandColorsOverride: boolean;
  inheritedVoiceProvider?: string;
  inheritedVoiceId?: string;
  inheritedLogoAssetId?: string;
  replacedWindowIndex?: number;
  starterScriptApplied: boolean;
};

/** One style this viewer may use, frozen as it is now. */
export type StyleToApply = {
  viewer: StyleCommunityViewerContext;
  detail: PublicStyleCommunityDetail;
  snapshot: AppliedStyleSnapshot;
};

/** Finds the style and decides whether this person may use it. Writes nothing in the person's account. */
export async function openStyleToApply(input: {
  userId: string | null;
  slug: string;
  /** Only for the Create page's fixed examples. See `evaluateStyleCommunityItemAccess`. */
  exampleClip?: boolean;
  useBrandColorsOverride?: boolean;
  now: Date;
}): Promise<StyleToApply> {
  const now = input.now;
  await ensureFoundingStyleCommunitySeeded(prisma, now);

  if (!input.userId) {
    throw new StyleCommunityAccessError(
      "login_required",
      401,
      accessErrorMessage("login_required"),
    );
  }

  const [viewer, row] = await Promise.all([
    resolveStyleCommunityViewerContext(input.userId, now),
    prisma.styleCommunityItem.findUnique({
      where: { slug: input.slug },
      include: { batch: { select: { slug: true, title: true } } },
    }),
  ]);

  if (!row) {
    throw new StyleCommunityAccessError(
      "item_unavailable",
      404,
      accessErrorMessage("item_unavailable"),
    );
  }

  const access = evaluateStyleCommunityItemAccess({
    item: {
      status: row.status,
      accessTier: row.accessTier === "FREE" ? "FREE" : "PRO",
      hasExternalProviderCost: row.hasExternalProviderCost,
    },
    viewer,
    exampleClip: input.exampleClip,
  });
  if (!access.canApply || !viewer) {
    throw new StyleCommunityAccessError(
      access.reason,
      accessErrorStatus(access.reason),
      accessErrorMessage(access.reason),
    );
  }

  const detail = toPublicStyleCommunityDetail(row as RawStyleCommunityRow, {
    includeInternalMeta: viewer.isInternalTeam,
    access,
  });
  if (!detail) {
    throw new StyleCommunityAccessError(
      "invalid_recipe",
      500,
      "ข้อมูลสูตรสไตล์ไม่สมบูรณ์",
    );
  }

  const recipeParsed = styleCommunityRecipeSchema.safeParse(detail.recipe);
  if (!recipeParsed.success) {
    throw new StyleCommunityAccessError(
      "invalid_recipe",
      500,
      "ข้อมูลสูตรสไตล์ไม่ถูกต้อง",
    );
  }

  const snapshot: AppliedStyleSnapshot = {
    schemaVersion: 1,
    itemSlug: detail.slug,
    itemKind: detail.kind,
    version: detail.version,
    accessTier: detail.accessTier,
    useBrandColorsOverride: Boolean(input.useBrandColorsOverride),
    recipe: recipeParsed.data,
    appliedAt: now.toISOString(),
  };
  return { viewer, detail, snapshot };
}

export function statCardSubtitlePreset(insert: { fontFamily: string; accentColor: string }): SubtitleStylePresetConfig {
  return {
    preset: "box-rounded",
    effect: "pop",
    cardLen: "3",
    fontFamily: insert.fontFamily,
    bold: true,
    fontWeight: 900,
    fontSize: 62,
    textColor: "#FFFFFF",
    accentColor: insert.accentColor,
    shadow: true,
    outline: false,
    outlineSize: 2,
    verticalPos: 78,
    look: CURRENT_LOOK,
  };
}

export async function applyStyleCommunityItemToProject(
  input: ApplyStyleCommunityItemInput,
): Promise<ApplyStyleCommunityItemResult> {
  const now = input.now ?? new Date();
  const style = await openStyleToApply({ ...input, now });
  const { viewer: { userId }, detail, snapshot } = style;

  const existingProject = input.projectId
    ? await prisma.editorProject.findFirst({
        where: { id: input.projectId, userId, status: { not: "archived" } },
        select: {
          id: true,
          title: true,
          activeJobId: true,
          draftJson: true,
          draftRevision: true,
          projectLookJson: true,
          brandProfileRevisionId: true,
          treatmentPresetId: true,
          treatmentPresetVersion: true,
          brandVisualPinAdmittedCohort: true,
          brandVisualPinAdmittedAt: true,
          appliedStyleSlug: true,
          appliedStyleVersion: true,
          appliedStyleSnapshotJson: true,
          appliedStyleAt: true,
        },
      })
    : null;

  if (input.projectId && !existingProject) {
    throw new StyleCommunityAccessError("project_not_found", 404, "ไม่พบโปรเจกต์");
  }

  if (detail.kind === "motion_insert" && snapshot.recipe.kind === "motion_insert") {
    const baseDraft = existingProject
      ? parseJsonObject(existingProject.draftJson)
      : { ...EDITOR_DEFAULT_DRAFT, autoMixProviders: [...EDITOR_DEFAULT_DRAFT.autoMixProviders] };
    const nextDraft: Record<string, unknown> = { ...baseDraft };
    let replacedWindowIndex: number | undefined;

    // Like MCP, put fresh insert SFX in the base render. Export then sees
    // the preview's SFX mode and won't add a second layer on subtitle burn.
    if (!existingProject && input.targetWindowIndex === undefined
      && (snapshot.recipe.insertKind === "stat_card" || snapshot.recipe.insertKind === "headline_hook")
      && nextDraft.sfxMode === undefined && isSmartViralDefaultsEnabled()) {
      nextDraft.sfxMode = "subtle";
    }

    if (snapshot.recipe.insertKind === "motion_broll") {
      const windowIndex =
        typeof input.targetWindowIndex === "number" && Number.isInteger(input.targetWindowIndex)
          ? Math.max(0, input.targetWindowIndex)
          : 0;
      replacedWindowIndex = windowIndex;
      const existingOverrides =
        nextDraft.styleCommunityWindowOverrides
        && typeof nextDraft.styleCommunityWindowOverrides === "object"
        && !Array.isArray(nextDraft.styleCommunityWindowOverrides)
          ? { ...(nextDraft.styleCommunityWindowOverrides as Record<string, unknown>) }
          : {};
      // Start a new clip with the chosen theme. In the editor an insert only
      // owns its window, even when the drawer defaults to the first one.
      const starter = !existingProject && input.targetWindowIndex === undefined;
      snapshot.motionThemeFromStyle = starter;
      existingOverrides[String(windowIndex)] = {
        src: buildMotionBrollUri(snapshot.recipe.motionTemplate.templateId),
        motionTemplate: markMotionCatalogSample(snapshot.recipe.motionTemplate),
        itemSlug: detail.slug,
        version: detail.version,
        scope: starter ? "starter" : "window",
      };
      nextDraft.styleCommunityWindowOverrides = existingOverrides;
      if (starter) {
        nextDraft.motionThemeId = snapshot.recipe.motionTemplate.themeId;
        nextDraft.brandSubtitleDefault = {
          ...motionThemeDefaultSubtitlePreset(snapshot.recipe.motionTemplate.themeId, null, CURRENT_LOOK), look: CURRENT_LOOK,
        };
      }
    } else if (snapshot.recipe.insertKind === "stat_card") {
      const existingSub =
        nextDraft.brandSubtitleDefault && typeof nextDraft.brandSubtitleDefault === "object"
          ? (nextDraft.brandSubtitleDefault as Record<string, unknown>)
          : statCardSubtitlePreset(snapshot.recipe);
      nextDraft.brandSubtitleDefault = {
        ...existingSub,
        look: CURRENT_LOOK,
        statCards: true,
        accentColor: snapshot.recipe.accentColor,
        fontFamily: snapshot.recipe.fontFamily,
      };
    } else if (snapshot.recipe.insertKind === "headline_hook") {
      const existingHook =
        nextDraft.headlineHook && typeof nextDraft.headlineHook === "object"
          ? (nextDraft.headlineHook as Partial<HeadlineHookConfig>)
          : null;
      const existingSubVertical =
        nextDraft.brandSubtitleDefault
        && typeof nextDraft.brandSubtitleDefault === "object"
        && typeof (nextDraft.brandSubtitleDefault as Record<string, unknown>).verticalPos === "number"
          ? ((nextDraft.brandSubtitleDefault as Record<string, unknown>).verticalPos as number)
          : undefined;
      // Text order: the project's own headline, else the script's first line, else none yet
      // (the editor fills it once a script exists). Never the style's catalog title.
      const title = existingHook?.headline?.trim()
        ? { headline: existingHook.headline.trim(), leadText: existingHook.leadText, typed: existingHook.typed }
        : scriptHeadline(typeof nextDraft.script === "string" ? nextDraft.script : "");
      const candidateHook: HeadlineHookConfig = {
        enabled: true,
        ...title,
        ...(existingHook?.subheadline ? { subheadline: existingHook.subheadline } : {}),
        ...snapshot.recipe.headline,
        ...timeOfStyle(snapshot.recipe.headline, existingHook),
        presetChosen: true,
        ...(title.headline ? {} : { headlineFromScript: true as const }),
      };
      nextDraft.headlineHook =
        savedHeadlineHook(candidateHook, 60_000, existingSubVertical) ?? candidateHook;
      // The captions come along: one clip has one look.
      if (nextDraft.brandSubtitleDefault && typeof nextDraft.brandSubtitleDefault === "object") {
        nextDraft.brandSubtitleDefault = { ...nextDraft.brandSubtitleDefault, look: CURRENT_LOOK };
      } else if (existingProject?.activeJobId) {
        // The clip's own captions so far. Its sound effects stay the ones it was rendered with.
        const { sfxMode: _sfx, ...captions } = resolveSmartDefaultV2Sub();
        nextDraft.brandSubtitleDefault = { ...captions, cardLen: "sentence" };
      }
    } else if (snapshot.recipe.insertKind === "subtitle_style") {
      nextDraft.brandSubtitleDefault = keepNumbers({ ...snapshot.recipe.subtitle }, input.clipCaptions ?? (baseDraft.brandSubtitleDefault as object | undefined));
    }

    const encodedDraft = encodeEditorProjectDraft(nextDraft);

    if (existingProject) {
      // Modular insert on an existing project: never overwrite appliedStyleSnapshotJson or script.
      await prisma.editorProject.update({
        where: { id: existingProject.id },
        data: {
          draftJson: encodedDraft ?? null,
          draftRevision: { increment: 1 },
          lastOpenedAt: now,
        },
      });
      return {
        projectId: existingProject.id,
        createdNewProject: false,
        itemSlug: detail.slug,
        itemKind: detail.kind,
        version: detail.version,
        snapshot,
        appliedUseBrandColorsOverride: false,
        ...(replacedWindowIndex !== undefined ? { replacedWindowIndex } : {}),
        starterScriptApplied: false,
      };
    }

    const created = await prisma.editorProject.create({
      data: {
        userId,
        title: sanitizeEditorProjectTitle(detail.thaiTitle),
        status: "draft",
        draftJson: encodedDraft ?? null,
        appliedStyleSlug: detail.slug,
        appliedStyleVersion: detail.version,
        appliedStyleSnapshotJson: JSON.stringify(snapshot),
        appliedStyleAt: now,
        lastOpenedAt: now,
      },
      select: { id: true },
    });
    return {
      projectId: created.id,
      createdNewProject: true,
      itemSlug: detail.slug,
      itemKind: detail.kind,
      version: detail.version,
      snapshot,
      appliedUseBrandColorsOverride: false,
      ...(replacedWindowIndex !== undefined ? { replacedWindowIndex } : {}),
      starterScriptApplied: false,
    };
  }

  // Clip Style application (whole-clip blueprint + Brand Profile voice/logo inheritance).
  const built = await buildClipStyleProject({
    userId,
    style,
    baseDraft: existingProject
      ? parseJsonObject(existingProject.draftJson)
      : { ...EDITOR_DEFAULT_DRAFT, autoMixProviders: [...EDITOR_DEFAULT_DRAFT.autoMixProviders] },
    existingProject,
    clipCaptions: input.clipCaptions,
    starterScript: !existingProject || input.replaceScriptWithStarter === true ? "always" : "when_empty",
    now,
  });

  const encodedDraft = encodeEditorProjectDraft(built.draft);
  const projectId = await prisma.$transaction(async (tx) => {
    if (existingProject) {
      await tx.editorProject.update({
        where: { id: existingProject.id },
        data: {
          draftJson: encodedDraft ?? null,
          draftRevision: { increment: 1 },
          lastOpenedAt: now,
          ...built.styleFields,
          ...built.lookFields,
        },
      });
      await advanceEditorProjectBrandAsset(tx, userId, built.assetFence);
      return existingProject.id;
    }

    const created = await tx.editorProject.create({
      data: {
        userId,
        title: sanitizeEditorProjectTitle(built.draft.projectTitle),
        status: "draft",
        draftJson: encodedDraft ?? null,
        lastOpenedAt: now,
        ...built.styleFields,
        ...built.lookFields,
      },
      select: { id: true },
    });
    await advanceEditorProjectBrandAsset(tx, userId, built.assetFence);
    return created.id;
  });

  return {
    projectId,
    createdNewProject: !existingProject,
    itemSlug: detail.slug,
    itemKind: detail.kind,
    version: detail.version,
    snapshot,
    appliedUseBrandColorsOverride: built.useBrandColorsOverride,
    ...(built.inheritedVoiceProvider ? { inheritedVoiceProvider: built.inheritedVoiceProvider } : {}),
    ...(built.inheritedVoiceId ? { inheritedVoiceId: built.inheritedVoiceId } : {}),
    ...(built.inheritedLogoAssetId ? { inheritedLogoAssetId: built.inheritedLogoAssetId } : {}),
    starterScriptApplied: built.starterScriptApplied,
  };
}

/**
 * How fast a clip style's voice speaks. Same order as an MCP job (video-quote.server.ts): the style's pacing
 * decides when it has one, otherwise the brand voice's own speed, otherwise normal. The Create page shows its
 * minutes from the same answer.
 */
export function styleVoiceSpeed(stylePace: number, brandVoiceSpeed: number | null | undefined): number {
  if (stylePace !== 1) return stylePace;
  return typeof brandVoiceSpeed === "number" ? brandVoiceSpeed : 1;
}

/** What a clip style is applied on: the columns the pin rules need, and the title the person may have given. */
export type ClipStyleTargetProject = {
  title: string;
  appliedStyleSnapshotJson?: string | null;
} & PersistedPinAdmissionFields;

/** Remove only the previous recipe's defaults. A manually changed theme or
 * authored window survives; otherwise an old full-clip theme would silently
 * turn the new stock or AI footage off at submission. */
function releaseStyleMotion(draft: Record<string, unknown>, previous: AppliedStyleSnapshot | null) {
  if (!previous) return;
  if (previous.recipe.kind === "clip_style") {
    const defaults = resolveAppliedClipStyleProjectDefaults({ snapshot: previous });
    if (previous.motionThemeFromStyle !== false && defaults.motionThemeId === draft.motionThemeId) delete draft.motionThemeId;
    return;
  }
  if (previous.recipe.insertKind !== "motion_broll") return;
  const template = previous.recipe.motionTemplate;
  if (previous.motionThemeFromStyle !== false && draft.motionThemeId === template.themeId) delete draft.motionThemeId;
  const first = normalizeStyleCommunityWindowOverrides(draft.styleCommunityWindowOverrides)?.["0"];
  if (!first || first.scope === "window" || first.itemSlug !== previous.itemSlug || first.version !== previous.version) return;

  // Drafts from before scope was recorded can still be identified by the
  // exact frozen template, including colours, authored text and layout.
  const expected = normalizeMotionTemplateConfig(first.motionTemplate.catalogSample
    ? markMotionCatalogSample(template)
    : template);
  if (JSON.stringify(first.motionTemplate) !== JSON.stringify(expected)) return;
  const windows = { ...(draft.styleCommunityWindowOverrides as Record<string, unknown>) };
  delete windows["0"];
  if (Object.keys(windows).length) draft.styleCommunityWindowOverrides = windows;
  else delete draft.styleCommunityWindowOverrides;
}

/** One clip style worked out on one draft. Nothing is written yet. */
export type ClipStyleProject = {
  draft: Record<string, unknown>;
  /** Fences the brand logo in the draft; advance it in the transaction that stores the draft. */
  assetFence: EditorProjectBrandAssetFence | null;
  /** The style, frozen: written together with the draft. */
  styleFields: {
    appliedStyleSlug: string;
    appliedStyleVersion: string;
    appliedStyleSnapshotJson: string;
    appliedStyleAt: Date;
  };
  /** The look and its pin with the admission stamp; empty for a style without a look. */
  lookFields: ClipStyleLookFields | Record<string, never>;
  useBrandColorsOverride: boolean;
  inheritedVoiceProvider?: string;
  inheritedVoiceId?: string;
  inheritedLogoAssetId?: string;
  starterScriptApplied: boolean;
};

type ClipStyleLookFields = {
  projectLookJson: string;
  projectLookUpdatedAt: Date;
  treatmentPresetId: string | null;
  treatmentPresetVersion: string | null;
  treatmentPinSource: string;
  treatmentPinnedAt: Date;
} & BrandVisualPinAdmissionFields;

/**
 * Everything a clip style puts in a project, worked out in memory. The public apply button and the Create page
 * both build here, so one style gives one result; the caller stores it.
 */
export async function buildClipStyleProject(input: {
  userId: string;
  style: StyleToApply;
  baseDraft: Record<string, unknown>;
  /** null for a new project: its pin then takes the owner's admission of now, and no older one. */
  existingProject: ClipStyleTargetProject | null;
  clipCaptions?: ApplyStyleCommunityItemInput["clipCaptions"];
  /** Whether the style's sample script goes in the draft. */
  starterScript: "always" | "when_empty" | "never";
  now: Date;
}): Promise<ClipStyleProject> {
  const { style: { viewer, detail, snapshot }, existingProject, now } = input;
  const [{ channelDefaults, accountFallbackVoice }, livePinAdmission] = await Promise.all([
    resolveBrandChannelInheritance({
      userId: input.userId,
      effectivePlan: viewer.effectivePlan,
    }),
    resolveOwnerPinAdmission(input.userId, now),
  ]);

  const resolvedDefaults = resolveAppliedClipStyleProjectDefaults({
    snapshot,
    brandChannelDefaults: channelDefaults,
  });

  const nextDraft: Record<string, unknown> = {
    ...input.baseDraft,
    projectTitle:
      existingProject && existingProject.title !== "New Project"
        ? existingProject.title
        : sanitizeEditorProjectTitle(detail.thaiTitle),
    mode: resolvedDefaults.editorMode,
    useAvatar: resolvedDefaults.useAvatar,
    brollSource: resolvedDefaults.brollSource,
    mixPreset: resolvedDefaults.mixPreset,
    brandSubtitleDefault: numbersStayOff({ ...resolvedDefaults.subtitle }, input.clipCaptions ?? (input.baseDraft.brandSubtitleDefault as object | undefined)),
    pacing: resolvedDefaults.pacing,
    musicMoodDefault: resolvedDefaults.musicMood,
    sfxMode: resolvedDefaults.sfxMode,
    brollTransition: resolvedDefaults.brollTransition,
  };

  if (resolvedDefaults.punchZoom) nextDraft.punchZoom = true;
  else delete nextDraft.punchZoom;

  const appliedTtsSpeed = styleVoiceSpeed(resolvedDefaults.ttsSpeed, channelDefaults.ttsSpeed);
  if (appliedTtsSpeed !== 1) nextDraft.ttsSpeed = appliedTtsSpeed;
  else delete nextDraft.ttsSpeed;

  if (resolvedDefaults.stylePackId) nextDraft.templateId = resolvedDefaults.stylePackId;
  else delete nextDraft.templateId;

  releaseStyleMotion(nextDraft, parseAppliedStyleSnapshot(existingProject?.appliedStyleSnapshotJson));
  if (resolvedDefaults.motionThemeId) nextDraft.motionThemeId = resolvedDefaults.motionThemeId;

  let inheritedVoiceProvider: string | undefined;
  let inheritedVoiceId: string | undefined;
  if (resolvedDefaults.presentationMode === "faceless") {
    const provider = resolvedDefaults.voiceProvider ?? accountFallbackVoice.voiceEngine;
    nextDraft.voiceEngine = provider;
    inheritedVoiceProvider = provider;
    delete nextDraft.geminiVoiceName;
    delete nextDraft.voiceId;
    delete nextDraft.omniVoiceId;
    const effectiveVoiceId =
      resolvedDefaults.voiceProvider
        ? resolvedDefaults.voiceId
        : provider === "gemini"
          ? accountFallbackVoice.geminiVoiceName
          : accountFallbackVoice.voiceId;
    if (effectiveVoiceId) {
      inheritedVoiceId = effectiveVoiceId;
      if (provider === "gemini") nextDraft.geminiVoiceName = effectiveVoiceId;
      else if (provider === "elevenlabs") nextDraft.voiceId = effectiveVoiceId;
      else if (provider === "omnivoice") nextDraft.omniVoiceId = effectiveVoiceId;
    }
    // The brand's voice tone wins; a style built on a template brings that template's tone.
    const appliedVoiceStyle = channelDefaults.geminiVoiceStyle || resolvedDefaults.geminiVoiceStyle;
    if (appliedVoiceStyle) nextDraft.geminiVoiceStyle = appliedVoiceStyle;
  } else if (resolvedDefaults.presentationMode === "avatar") {
    if (!nextDraft.avatarId && accountFallbackVoice.avatarId) {
      nextDraft.avatarId = accountFallbackVoice.avatarId;
    }
  }

  let inheritedLogoAssetId: string | undefined;
  if (resolvedDefaults.logoOverlay) {
    nextDraft.logoOverlay = { ...resolvedDefaults.logoOverlay };
  }

  const existingScript = typeof nextDraft.script === "string" ? nextDraft.script.trim() : "";
  const starterScript = detail.starterScriptBlueprint?.sampleScript?.trim() ?? "";
  let starterScriptApplied = false;
  if (
    starterScript
    && (input.starterScript === "always" || (input.starterScript === "when_empty" && existingScript.length === 0))
  ) {
    nextDraft.script = starterScript;
    nextDraft.narrativeSourceKind = "creator-script";
    starterScriptApplied = true;
  }

  const existingHook =
    nextDraft.headlineHook && typeof nextDraft.headlineHook === "object"
      ? (nextDraft.headlineHook as HeadlineHookConfig)
      : null;
  if (existingHook && existingHook.headline?.trim()) {
    const patched = savedHeadlineHook(
      {
        ...existingHook,
        ...directTemplateTitle(existingHook, resolvedDefaults.titleDirection, resolvedDefaults.headlineHookPreset),
        // Create supplies the first line before the style, with no duration.
        // Match MCP's opening beat, never the 60s placeholder clip length.
        durationMs: existingHook.durationMs ?? SMART_DEFAULT_HEADLINE_DURATION_MS,
        preset: resolvedDefaults.headlineHookPreset,
        enabled: true,
      },
      60_000,
      resolvedDefaults.subtitle.verticalPos,
    );
    if (patched) nextDraft.headlineHook = patched;
  } else {
    // The starter is editable example copy. Let the editor fill this title from
    // the final script or upload transcript, even after a palette change.
    const scriptForHook = starterScriptApplied || existingHook?.headlineFromScript || nextDraft.mode === "upload"
      ? ""
      : existingScript;
    const seededHook = applyHeadlineHookPatchWithFallback(
      createDefaultHeadlineHook(scriptForHook, 60_000),
      {
        ...directTemplateTitle(null, resolvedDefaults.titleDirection, resolvedDefaults.headlineHookPreset),
        ...timeOfStyle({
          durationMs: existingHook?.durationMs ?? SMART_DEFAULT_HEADLINE_DURATION_MS, timeChosen: existingHook?.timeChosen,
        }),
        preset: resolvedDefaults.headlineHookPreset, enabled: true,
      },
      scriptForHook,
      60_000,
    );
    const normalizedHook = normalizeHeadlineHook(
      { ...seededHook, ...(scriptForHook ? {} : { headlineFromScript: true as const }) },
      60_000,
      resolvedDefaults.subtitle.verticalPos,
    );
    if (normalizedHook) nextDraft.headlineHook = normalizedHook;
  }

  let assetFence: EditorProjectBrandAssetFence | null = null;
  if (nextDraft.logoOverlay) {
    try {
      assetFence = await prepareEditorProjectBrandAsset(input.userId, encodeEditorProjectDraft(nextDraft));
      inheritedLogoAssetId = assetFence?.assetId;
    } catch {
      delete nextDraft.logoOverlay;
      assetFence = null;
    }
  }

  const projectLookSnapshot =
    snapshot.recipe.kind === "clip_style"
      ? buildProjectLookSnapshotForClipStyle(snapshot.recipe, resolvedDefaults.palette)
      : null;

  const pinFields = existingProject
    ? renderTimePinAdmissionFields({
        liveAdmission: livePinAdmission,
        project: existingProject,
      })
    : brandVisualPinAdmissionFields(projectLookSnapshot ? livePinAdmission : null);

  const lookFields = projectLookSnapshot
    ? {
        projectLookJson: JSON.stringify(projectLookSnapshot),
        projectLookUpdatedAt: now,
        treatmentPresetId:
          projectLookSnapshot.schemaVersion === 2
            ? projectLookSnapshot.treatmentPin.presetId
            : null,
        treatmentPresetVersion:
          projectLookSnapshot.schemaVersion === 2
            ? projectLookSnapshot.treatmentPin.version
            : null,
        treatmentPinSource: "creator",
        treatmentPinnedAt: now,
        ...pinFields,
      }
    : {};

  return {
    draft: nextDraft,
    assetFence,
    styleFields: {
      appliedStyleSlug: detail.slug,
      appliedStyleVersion: detail.version,
      appliedStyleSnapshotJson: JSON.stringify(snapshot),
      appliedStyleAt: now,
    },
    lookFields,
    useBrandColorsOverride: resolvedDefaults.useBrandColorsOverride,
    ...(inheritedVoiceProvider ? { inheritedVoiceProvider } : {}),
    ...(inheritedVoiceId ? { inheritedVoiceId } : {}),
    ...(inheritedLogoAssetId ? { inheritedLogoAssetId } : {}),
    starterScriptApplied,
  };
}

export async function incrementStyleCommunityUsage(
  slug: string,
  opts?: { isInternalAccount?: boolean },
): Promise<boolean> {
  if (opts?.isInternalAccount === true) return false;
  const updated = await prisma.styleCommunityItem.updateMany({
    where: { slug },
    data: { usageCount: { increment: 1 } },
  });
  return updated.count > 0;
}

/** Latest style applied to each project. Count a creator once per style, never expose identities. */
export async function listWeeklyPopularStyleSlugs(now = new Date()): Promise<string[]> {
  const uses = await prisma.editorProject.findMany({
    where: {
      appliedStyleSlug: { not: null },
      appliedStyleAt: { gte: new Date(now.getTime() - 7 * 86400000), lte: now },
    },
    distinct: ["userId", "appliedStyleSlug"],
    select: { appliedStyleSlug: true, user: { select: { role: true, email: true } } },
  });
  const counts = new Map<string, number>();
  for (const { appliedStyleSlug: slug, user } of uses) {
    if (!slug || isStyleCommunityTeamMember(user)) continue;
    counts.set(slug, (counts.get(slug) ?? 0) + 1);
  }
  return [...counts].filter(([, count]) => count >= 3)
    .sort(([a, left], [b, right]) => right - left || a.localeCompare(b))
    .map(([slug]) => slug);
}
