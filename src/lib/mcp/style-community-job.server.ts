import "server-only";

import type { User } from "@prisma/client";
import type { HeadlineHookConfig } from "@/lib/headline-hook";
import type { SubtitleStylePresetConfig } from "@/lib/editor-style-preset-contract";
import { markMotionCatalogSample, type MotionThemeId } from "@/lib/motion-broll-catalog";
import { prisma } from "@/lib/prisma";
import type { ProjectLookSnapshot } from "@/lib/project-look.server";
import { projectVisualContextSchema } from "@/lib/project-visual-context";
import { evaluateStyleCommunityItemAccess } from "@/lib/style-community-access";
import { resolveStyleCommunityViewerContext } from "@/lib/style-community-access.server";
import {
  resolveAppliedClipStyleProjectDefaults,
  styleCommunityRecipeSchema,
  toPublicStyleCommunityDetail,
  type AppliedStyleSnapshot,
  type PublicStyleCommunitySummary,
  type RawStyleCommunityRow,
  type ResolvedClipStyleProjectDefaults,
  type StyleCommunityAccessDecision,
} from "@/lib/style-community-contract";
import { matchStylesForScriptOrTopic } from "@/lib/style-community-matcher";
import {
  buildProjectLookSnapshotForClipStyle,
  ensureFoundingStyleCommunitySeeded,
  listStyleCommunityCatalog,
  resolveUserBrandPaletteForStyle,
} from "@/lib/style-community.server";
import {
  normalizeStyleCommunityWindowOverrides,
  type StyleCommunityWindowOverrideMap,
} from "@/lib/style-community-window-overrides";
import type { MusicMood } from "@/lib/style-pack-catalog";
import { mcpAccessAllowed } from "@/lib/mcp/auth";
import { resolveMcpBrandSubtitleStyle } from "@/lib/brand-profile-library.server";
import type { PrepareVideoJobInput } from "@/lib/mcp/create-video-input";
import {
  buildMcpPlanRequiredUpgradeUrl,
  buildMcpUpgradeNext,
  MCP_PRO_UPGRADE_OFFER,
} from "@/lib/mcp/plan-upgrade-cta";
import { quoteFailure, type QuoteFailure, type QuoteSource } from "@/lib/mcp/video-quote";

/**
 * Resolves `styleSlug`, `autoMatchStyle`, `useBrandColorsOverride`, `insertSlug`,
 * and `insertWindowIndex` for `prepare_video_job` and `create_video_job` WITHOUT
 * mutating the caller's normalized `inputJson` (so `inputHash` matches on quote replay).
 */

export type ResolvedMcpAppliedStyleMeta = {
  slug: string;
  version: string;
  snapshot: AppliedStyleSnapshot;
  projectLookSnapshot: ProjectLookSnapshot | null;
};

export type ResolvedMcpStyleForQuote = {
  derivedBrollSource?: QuoteSource;
  clipStyleDefaults?: ResolvedClipStyleProjectDefaults;
  clipStyleTtsSpeed?: number;
  clipStyleMusicMood?: MusicMood;
  insertWindowOverrides?: StyleCommunityWindowOverrideMap;
  starterMotionThemeId?: MotionThemeId;
  statCardInsert?: { accentColor: string; fontFamily: string };
  headlineInsertConfig?: HeadlineHookConfig;
  subtitleInsertPreset?: SubtitleStylePresetConfig;
  appliedStyle?: ResolvedMcpAppliedStyleMeta;
  warnings: string[];
};

function deriveBrollSourceFromClipStrategy(
  strategy: "stock" | "auto_mix" | "ai_image" | "motion_heavy" | "cutaway",
): QuoteSource {
  if (strategy === "ai_image") return "hero-ai-image";
  if (strategy === "auto_mix") return "automix";
  return "stock";
}

function isClipStyleStarterTrialRunnable(
  item: Pick<PublicStyleCommunitySummary, "accessTier" | "hasExternalProviderCost" | "presentationMode" | "slug">,
  brollStrategy?: string,
): boolean {
  if (item.accessTier !== "FREE" || item.hasExternalProviderCost) return false;
  if (item.presentationMode !== "faceless" && item.presentationMode !== "any") return false;
  if (brollStrategy === "ai_image" || brollStrategy === "auto_mix") return false;
  return true;
}

function buildStylePlanRequiredFailure(
  thaiTitle: string,
  slug: string,
  reason: StyleCommunityAccessDecision["reason"],
  toolName: string,
): QuoteFailure {
  const upgradeUrl = buildMcpPlanRequiredUpgradeUrl(toolName);
  const message = reason === "locked_trial_external_cost"
    ? `สไตล์ "${thaiTitle}" (${slug}) ใช้การสร้างภาพ AI หรือ Avatar ภายนอก — อัปเกรดเป็น PRO ที่ ${upgradeUrl}`
    : `สไตล์ "${thaiTitle}" (${slug}) อยู่ในระดับ PRO ซึ่งแผนปัจจุบันยังใช้งานไม่ได้ — อัปเกรดเป็น PRO หรือ BUSINESS ที่ ${upgradeUrl}`;
  return quoteFailure(
    "style_plan_required",
    message,
    buildMcpUpgradeNext(upgradeUrl),
    { upgradeUrl, upgradeOffer: MCP_PRO_UPGRADE_OFFER },
  );
}

export function buildProjectVisualPinFromLookSnapshot(
  snapshot: ProjectLookSnapshot,
): { contentPreflightId: null; projectVisualContextJson: string } | null {
  if (snapshot.schemaVersion !== 2) return null;
  const parsed = projectVisualContextSchema.safeParse({
    source: "project-look",
    ...snapshot,
  });
  if (!parsed.success) return null;
  return {
    contentPreflightId: null,
    projectVisualContextJson: JSON.stringify(parsed.data),
  };
}

export async function resolveMcpStyleForQuote(params: {
  user: User;
  effectivePlan: string;
  input: Omit<PrepareVideoJobInput, "idempotencyKey">;
  explicitBrollSource: boolean;
  hasPresenter: boolean;
  hasStoryFootage: boolean;
  now: Date;
  toolName: string;
}): Promise<ResolvedMcpStyleForQuote | QuoteFailure> {
  const { user, effectivePlan, input, explicitBrollSource, hasPresenter, hasStoryFootage, now, toolName } = params;
  const requestedStyleSlug = typeof input.styleSlug === "string" ? input.styleSlug.trim() : "";
  const requestedInsertSlug = typeof input.insertSlug === "string" ? input.insertSlug.trim() : "";
  const shouldAutoMatch = !requestedStyleSlug && input.autoMatchStyle === true;

  if (!requestedStyleSlug && !requestedInsertSlug && !shouldAutoMatch) {
    return { warnings: [] };
  }

  await ensureFoundingStyleCommunitySeeded(prisma, now);
  const viewer = await resolveStyleCommunityViewerContext(user.id, now);
  const warnings: string[] = [];

  let resolvedClipSlug: string | null = requestedStyleSlug || null;
  let autoProSuggestion: { slug: string; thaiTitle: string } | null = null;

  if (shouldAutoMatch) {
    const matchText = [input.title, input.storyBrief, input.script]
      .filter((part): part is string => typeof part === "string" && part.trim().length > 0)
      .join("\n")
      .trim();

    if (matchText.length > 0) {
      const catalog = await listStyleCommunityCatalog({
        userId: user.id,
        kind: "clip_style",
        now,
      });
      const publishedClips = catalog.items.filter((entry) => entry.status === "published");
      const rawStarterRows =
        !mcpAccessAllowed(effectivePlan) && !viewer?.isInternalTeam
          ? await prisma.styleCommunityItem.findMany({
              where: { slug: { in: publishedClips.map((c) => c.slug) } },
              select: { slug: true, recipeJson: true },
            })
          : [];
      const brollStrategyBySlug = new Map<string, string>();
      for (const candidate of rawStarterRows) {
        try {
          const parsedRecipe = JSON.parse(candidate.recipeJson) as { brollStrategy?: string };
          if (typeof parsedRecipe?.brollStrategy === "string") {
            brollStrategyBySlug.set(candidate.slug, parsedRecipe.brollStrategy);
          }
        } catch {
          // ignore malformed JSON; contract check handles it later
        }
      }

      const accessBySlug = new Map<string, StyleCommunityAccessDecision>();
      for (const entry of publishedClips) {
        if (!entry.access) continue;
        if (
          !mcpAccessAllowed(effectivePlan)
          && !viewer?.isInternalTeam
          && entry.access.canApply
          && !isClipStyleStarterTrialRunnable(entry, brollStrategyBySlug.get(entry.slug))
        ) {
          accessBySlug.set(entry.slug, {
            ...entry.access,
            canApply: false,
            reason: "locked_pro_preview",
          });
        } else {
          accessBySlug.set(entry.slug, entry.access);
        }
      }

      const hasAvatar = Boolean(input.avatarMode && input.avatarMode !== "none");
      const preferredPresentation = hasPresenter
        ? ("real_person" as const)
        : hasAvatar
          ? ("avatar" as const)
          : !hasStoryFootage
            ? ("faceless" as const)
            : undefined;

      let matchResult = matchStylesForScriptOrTopic({
        text: matchText,
        items: publishedClips,
        viewerAccessBySlug: accessBySlug,
        filters: {
          kind: "clip_style",
          ...(preferredPresentation ? { presentationMode: preferredPresentation } : {}),
        },
        limit: 5,
      });

      if (!matchResult.selectedForAutoApply && preferredPresentation) {
        matchResult = matchStylesForScriptOrTopic({
          text: matchText,
          items: publishedClips,
          viewerAccessBySlug: accessBySlug,
          filters: { kind: "clip_style" },
          limit: 5,
        });
      }

      if (matchResult.selectedForAutoApply) {
        resolvedClipSlug = matchResult.selectedForAutoApply.slug;
      }
      if (matchResult.proUpgradeSuggestion) {
        autoProSuggestion = {
          slug: matchResult.proUpgradeSuggestion.slug,
          thaiTitle: matchResult.proUpgradeSuggestion.thaiTitle,
        };
      }
    }
  }

  let derivedBrollSource: QuoteSource | undefined;
  let clipStyleDefaults: ResolvedClipStyleProjectDefaults | undefined;
  let clipStyleTtsSpeed: number | undefined;
  let clipStyleMusicMood: MusicMood | undefined;
  let appliedStyle: ResolvedMcpAppliedStyleMeta | undefined;

  if (resolvedClipSlug) {
    const row = await prisma.styleCommunityItem.findUnique({
      where: { slug: resolvedClipSlug },
      include: { batch: { select: { slug: true, title: true } } },
    });
    if (!row) {
      return quoteFailure(
        "style_not_found",
        `ไม่พบสไตล์คลิป "${resolvedClipSlug}" ในคลังสไตล์ตัดต่อ`,
        "เรียก search_styles เพื่อดูรหัส styleSlug ที่มีอยู่",
      );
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
      return quoteFailure(
        "style_not_found",
        `ไม่พบสไตล์คลิป "${resolvedClipSlug}" ในคลังสไตล์ตัดต่อสาธารณะ`,
        "เรียก search_styles เพื่อดูรายการสไตล์ที่เปิดใช้งาน",
      );
    }
    if (row.kind !== "clip_style") {
      return quoteFailure(
        "invalid_style_kind",
        `รหัส "${row.slug}" เป็นโมชัน & อินเสิร์ตแยกชิ้น ไม่ใช่สไตล์คลิปเต็มใบ`,
        `ส่ง insertSlug: "${row.slug}" แทน หรือเลือก styleSlug ที่เป็น clip_style จาก search_styles`,
      );
    }
    if (!access.canApply) {
      return buildStylePlanRequiredFailure(row.thaiTitle, row.slug, access.reason, toolName);
    }

    const detail = toPublicStyleCommunityDetail(row as RawStyleCommunityRow, {
      includeInternalMeta: Boolean(viewer?.isInternalTeam),
      access,
    });
    const parsedRecipe = detail ? styleCommunityRecipeSchema.safeParse(detail.recipe) : null;
    if (!detail || !parsedRecipe?.success || parsedRecipe.data.kind !== "clip_style") {
      return quoteFailure(
        "invalid_input",
        `ข้อมูลสูตรสไตล์ "${row.slug}" ไม่สมบูรณ์`,
        "เลือกสไตล์อื่นจาก search_styles แล้วลองใหม่",
      );
    }

    const clipRecipe = parsedRecipe.data;
    const useBrandColors = Boolean(input.useBrandColorsOverride);
    let brandPalette: [string, string, string] | null = null;
    if (useBrandColors) {
      if (input.brandProfileId) {
        const specific = await resolveMcpBrandSubtitleStyle(user.id, input.brandProfileId);
        if (
          specific.found
          && Array.isArray(specific.palette)
          && specific.palette.length >= 3
          && typeof specific.palette[0] === "string"
          && typeof specific.palette[1] === "string"
          && typeof specific.palette[2] === "string"
        ) {
          brandPalette = [specific.palette[0], specific.palette[1], specific.palette[2]];
        }
      }
      if (!brandPalette) {
        brandPalette = await resolveUserBrandPaletteForStyle(user.id);
      }
    }

    const snapshot: AppliedStyleSnapshot = {
      schemaVersion: 1,
      itemSlug: detail.slug,
      itemKind: detail.kind,
      version: detail.version,
      accessTier: detail.accessTier,
      useBrandColorsOverride: useBrandColors,
      ...(input.motionThemeId ? { motionThemeFromStyle: false } : {}),
      recipe: clipRecipe,
      appliedAt: now.toISOString(),
    };

    const resolvedDefaults = resolveAppliedClipStyleProjectDefaults({
      snapshot,
      brandChannelDefaults: brandPalette ? { brandPalette } : undefined,
    });
    clipStyleDefaults = resolvedDefaults;
    if (!explicitBrollSource) {
      derivedBrollSource = deriveBrollSourceFromClipStrategy(clipRecipe.brollStrategy);
    }
    if (resolvedDefaults.ttsSpeed !== 1) clipStyleTtsSpeed = resolvedDefaults.ttsSpeed;
    clipStyleMusicMood = clipRecipe.musicMood;
    const lookSnapshot = buildProjectLookSnapshotForClipStyle(clipRecipe, resolvedDefaults.palette);
    appliedStyle = {
      slug: detail.slug,
      version: detail.version,
      snapshot,
      projectLookSnapshot: lookSnapshot,
    };

    if (autoProSuggestion && autoProSuggestion.slug !== detail.slug) {
      const upgradeUrl = buildMcpPlanRequiredUpgradeUrl(toolName);
      warnings.push(
        `เลือกสไตล์ "${detail.thaiTitle}" (${detail.slug}) ตามแผนปัจจุบันให้แล้ว — หากต้องการสไตล์ "${autoProSuggestion.thaiTitle}" (${autoProSuggestion.slug}) อัปเกรดเป็น PRO ได้ที่ ${upgradeUrl}`,
      );
    }
  }

  let insertWindowOverrides: StyleCommunityWindowOverrideMap | undefined;
  let starterMotionThemeId: MotionThemeId | undefined;
  let statCardInsert: { accentColor: string; fontFamily: string } | undefined;
  let headlineInsertConfig: HeadlineHookConfig | undefined;
  let subtitleInsertPreset: SubtitleStylePresetConfig | undefined;

  if (requestedInsertSlug) {
    const insertRow = await prisma.styleCommunityItem.findUnique({
      where: { slug: requestedInsertSlug },
      include: { batch: { select: { slug: true, title: true } } },
    });
    if (!insertRow) {
      return quoteFailure(
        "style_not_found",
        `ไม่พบโมชัน & อินเสิร์ต "${requestedInsertSlug}" ในคลังสไตล์ตัดต่อ`,
        "เรียก search_styles({ kind: \"motion_insert\" }) เพื่อดูรหัส insertSlug ที่มีอยู่",
      );
    }

    const insertAccess = evaluateStyleCommunityItemAccess({
      item: {
        status: insertRow.status,
        accessTier: insertRow.accessTier === "FREE" ? "FREE" : "PRO",
        hasExternalProviderCost: insertRow.hasExternalProviderCost,
      },
      viewer,
    });
    if (!insertAccess.canBrowse) {
      return quoteFailure(
        "style_not_found",
        `ไม่พบโมชัน & อินเสิร์ต "${requestedInsertSlug}" ในคลังสไตล์ตัดต่อสาธารณะ`,
        "เรียก search_styles({ kind: \"motion_insert\" }) เพื่อดูรายการที่เปิดใช้งาน",
      );
    }
    if (insertRow.kind !== "motion_insert") {
      return quoteFailure(
        "invalid_style_kind",
        `รหัส "${insertRow.slug}" เป็นสไตล์คลิปเต็มใบ ไม่ใช่โมชัน & อินเสิร์ตแยกชิ้น`,
        `ส่ง styleSlug: "${insertRow.slug}" แทน หรือเลือก insertSlug จาก search_styles({ kind: "motion_insert" })`,
      );
    }
    if (!insertAccess.canApply) {
      return buildStylePlanRequiredFailure(insertRow.thaiTitle, insertRow.slug, insertAccess.reason, toolName);
    }

    const insertDetail = toPublicStyleCommunityDetail(insertRow as RawStyleCommunityRow, {
      includeInternalMeta: Boolean(viewer?.isInternalTeam),
      access: insertAccess,
    });
    const parsedInsert = insertDetail ? styleCommunityRecipeSchema.safeParse(insertDetail.recipe) : null;
    if (!insertDetail || !parsedInsert?.success || parsedInsert.data.kind !== "motion_insert") {
      return quoteFailure(
        "invalid_input",
        `ข้อมูลสูตรโมชัน & อินเสิร์ต "${insertRow.slug}" ไม่สมบูรณ์`,
        "เลือกรายการอื่นจาก search_styles แล้วลองใหม่",
      );
    }

    const insertRecipe = parsedInsert.data;
    if (!appliedStyle) {
      appliedStyle = {
        slug: insertDetail.slug,
        version: insertDetail.version,
        snapshot: {
          schemaVersion: 1,
          itemSlug: insertDetail.slug,
          itemKind: insertDetail.kind,
          version: insertDetail.version,
          accessTier: insertDetail.accessTier,
          useBrandColorsOverride: false,
          recipe: insertRecipe,
          appliedAt: now.toISOString(),
        },
        projectLookSnapshot: null,
      };
    }

    if (insertRecipe.insertKind === "motion_broll") {
      const targetIdx =
        typeof input.insertWindowIndex === "number" && Number.isInteger(input.insertWindowIndex)
          ? Math.max(0, Math.min(119, input.insertWindowIndex))
          : 0;
      // Only an unqualified insert on a fresh script starts a whole motion
      // clip. Explicit footage, a chosen window or another style owns the rest.
      const starter = !clipStyleDefaults && !hasPresenter && !hasStoryFootage
        && !input.templateId && !input.motionThemeId && !explicitBrollSource
        && input.insertWindowIndex === undefined && input.cutawayLayout !== "fillYourself";
      if (starter) starterMotionThemeId = insertRecipe.motionTemplate.themeId;
      if (appliedStyle.snapshot.itemKind === "motion_insert") appliedStyle.snapshot.motionThemeFromStyle = starter;
      const unplaced = !starter && input.insertWindowIndex === undefined
        && (hasPresenter || input.avatarMode === "bookend" || input.avatarMode === "bookend-both");
      warnings.push(starter
        ? "ใช้ธีมโมชันทั้งคลิป วางการ์ดที่เลือกในช่วงแรก ถ้าช่วงนั้นไม่มีคำพูดจะข้ามการ์ด"
        : unplaced ? "วางการ์ดโมชันในช่วงแรกที่ไม่ใช่ช่วงของพิธีกร ถ้าช่วงนั้นไม่มีคำพูดจะข้ามการ์ด"
        : `วางการ์ดโมชันเฉพาะช่วงที่ ${targetIdx + 1} ถ้าไม่มีช่วงนี้หรือไม่มีคำพูดจะข้ามการ์ด`);
      insertWindowOverrides = normalizeStyleCommunityWindowOverrides({
        [String(targetIdx)]: {
          motionTemplate: markMotionCatalogSample(insertRecipe.motionTemplate),
          itemSlug: insertDetail.slug,
          version: insertDetail.version,
          scope: starter ? "starter" : "window",
          ...(unplaced ? { unplaced } : {}),
        },
      });
    } else if (insertRecipe.insertKind === "stat_card") {
      statCardInsert = {
        accentColor: insertRecipe.accentColor,
        fontFamily: insertRecipe.fontFamily,
      };
    } else if (insertRecipe.insertKind === "headline_hook") {
      headlineInsertConfig = {
        enabled: true,
        // Text comes from the job's title/script (video-quote.server.ts), never the style title.
        headline: "",
        ...insertRecipe.headline,
      };
    } else if (insertRecipe.insertKind === "subtitle_style") {
      subtitleInsertPreset = insertRecipe.subtitle;
    }
  }

  return {
    ...(derivedBrollSource ? { derivedBrollSource } : {}),
    ...(clipStyleDefaults ? { clipStyleDefaults } : {}),
    ...(clipStyleTtsSpeed !== undefined ? { clipStyleTtsSpeed } : {}),
    ...(clipStyleMusicMood ? { clipStyleMusicMood } : {}),
    ...(insertWindowOverrides ? { insertWindowOverrides } : {}),
    ...(starterMotionThemeId ? { starterMotionThemeId } : {}),
    ...(statCardInsert ? { statCardInsert } : {}),
    ...(headlineInsertConfig ? { headlineInsertConfig } : {}),
    ...(subtitleInsertPreset ? { subtitleInsertPreset } : {}),
    ...(appliedStyle ? { appliedStyle } : {}),
    warnings,
  };
}
