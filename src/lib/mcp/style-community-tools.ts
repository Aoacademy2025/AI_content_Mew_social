import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { AuthInfo } from "@modelcontextprotocol/sdk/server/auth/types.js";
import type { User } from "@prisma/client";
import { z } from "zod";
import { buildMcpPlanRequiredUpgradeUrl } from "@/lib/mcp/plan-upgrade-cta";
import { getMcpStarterTrialStatus } from "@/lib/mcp/starter-trial";
import {
  STYLE_ACCESS_TIERS,
  STYLE_COMMUNITY_KINDS,
  STYLE_CONTENT_CATEGORIES,
  STYLE_PRESENTATION_MODES,
  STYLE_TECHNIQUE_TAGS,
  type PublicStyleCommunityDetail,
  type PublicStyleCommunitySummary,
  type StyleCommunityAccessDecision,
} from "@/lib/style-community-contract";
import { matchStylesForScriptOrTopic } from "@/lib/style-community-matcher";
import {
  getStyleCommunityDetail,
  listStyleCommunityCatalog,
} from "@/lib/style-community.server";

/**
 * Public HeroAI MCP discovery tools for คลังสไตล์ตัดต่อ (Style Community — ADR 0070):
 *   - `search_styles`: browse/filter published styles OR Smart-Match a script/topic.
 *   - `get_style_detail`: inspect Style Anatomy, Starter Script Blueprint, fit tags,
 *     constituents, and entitlement before running `create_video_job` or `apply_style_community_item`.
 *
 * Open across ALL verified non-suspended plans (including FREE & lapsed starter trials).
 * Never surfaces `draft`/`archived` entries or internal team metadata (`internalRefUrl` / `internalRefNotes`).
 */

export const MCP_STYLE_COMMUNITY_TOOL_NAMES = [
  "search_styles",
  "get_style_detail",
] as const;

export type McpStyleCommunityToolName = (typeof MCP_STYLE_COMMUNITY_TOOL_NAMES)[number];

type Extra = { authInfo?: AuthInfo };
type ToolReply = {
  content: Array<
    | { type: "text"; text: string }
    | { type: "image"; data: string; mimeType: string }
  >;
};
type RunTool = (
  toolName: string,
  extra: Extra,
  fn: (p: { userId: string; user: User }) => Promise<unknown>,
  args?: unknown,
  opts?: { next: string },
) => Promise<ToolReply>;

const STYLE_MODE_TABS = ["all_new", "clip_style", "motion_insert"] as const;

export const searchStylesInputShape = {
  query: z
    .string()
    .max(4000)
    .optional()
    .describe(
      "หัวข้อ บรีฟ หรือสคริปต์ที่จะให้ระบบ Smart Match จับคู่สไตล์ตัดต่อที่เข้ากันที่สุด (เว้นว่าง = ดูรายการสไตล์ล่าสุด/แนะนำทั้งหมด)",
    ),
  modeTab: z
    .enum(STYLE_MODE_TABS)
    .optional()
    .describe("แท็บหลัก: all_new (รวมมาใหม่) | clip_style (สไตล์คลิปเต็มใบ) | motion_insert (โมชัน & อินเสิร์ตแยกชิ้น)"),
  kind: z
    .enum(STYLE_COMMUNITY_KINDS)
    .optional()
    .describe("กรองชนิด: clip_style (สไตล์คลิปใช้กับ styleSlug) | motion_insert (ชิ้นส่วนโมชันใช้กับ insertSlug)"),
  presentationMode: z
    .enum(STYLE_PRESENTATION_MODES)
    .optional()
    .describe("รูปแบบผู้นำเสนอ: faceless | real_person | avatar | any"),
  technique: z
    .enum(STYLE_TECHNIQUE_TAGS)
    .optional()
    .describe("เทคนิคภาพ: motion_broll | ai_2d_3d | stock_video | insert_overlay"),
  category: z
    .enum(STYLE_CONTENT_CATEGORIES)
    .optional()
    .describe("หมวดคอนเทนต์: history_story | knowledge_business | news_trend | review_commerce | horror_crime | vlog_lifestyle"),
  accessTier: z
    .enum(STYLE_ACCESS_TIERS)
    .optional()
    .describe("ระดับสิทธิ์: FREE | PRO"),
  limit: z
    .number()
    .int()
    .optional()
    .describe("จำนวนผลลัพธ์สูงสุด (1–60; ค่าเริ่มต้น 10 เมื่อส่ง query และ 15 เมื่อดูแค็ตตาล็อก)"),
} satisfies z.ZodRawShape;

export const getStyleDetailInputShape = {
  slug: z
    .string()
    .describe("รหัส slug ของสไตล์หรืออินเสิร์ตจาก search_styles หรือ /styles/<slug>"),
} satisfies z.ZodRawShape;

function fail(code: string, message: string, next: string) {
  return { error: code, code, message, next };
}

function publicOrigin(): string {
  return (
    process.env.MCP_PUBLIC_ORIGIN?.trim()
    || process.env.NEXT_PUBLIC_APP_URL?.trim()
    || "https://studio.heroaiengine.com"
  );
}

function styleWebUrl(slug: string): string {
  return new URL(`/styles/${encodeURIComponent(slug)}`, publicOrigin()).toString();
}

function isRunnableOnFreeStarterTrial(
  item: Pick<PublicStyleCommunitySummary, "accessTier" | "hasExternalProviderCost" | "presentationMode">,
  trialRemainingClips: number,
): boolean {
  if (trialRemainingClips <= 0) return false;
  if (item.accessTier !== "FREE" || item.hasExternalProviderCost) return false;
  return item.presentationMode === "faceless" || item.presentationMode === "any";
}

function computeCanRunOnMcpNow(
  item: PublicStyleCommunitySummary,
  canApply: boolean,
  trialRemainingClips: number | null,
): boolean {
  if (!canApply) return false;
  if (trialRemainingClips === null) return true;
  return isRunnableOnFreeStarterTrial(item, trialRemainingClips);
}

function stripSummaryForPublicMcp(
  item: PublicStyleCommunitySummary,
  canApply: boolean,
  lockReason: StyleCommunityAccessDecision["reason"] | null,
  trialRemainingClips: number | null,
) {
  return {
    slug: item.slug,
    thaiTitle: item.thaiTitle,
    tagline: item.tagline,
    kind: item.kind,
    subKind: item.subKind,
    version: item.version,
    accessTier: item.accessTier,
    resourceBadge: item.resourceBadge,
    resourceBadgeLabel: item.resourceBadgeLabel,
    hasExternalProviderCost: item.hasExternalProviderCost,
    presentationMode: item.presentationMode,
    techniques: item.techniques,
    contentCategories: item.contentCategories,
    fitTags: item.fitTags,
    featured: item.featured,
    usageCount: item.usageCount,
    batchSlug: item.batchSlug,
    batchTitle: item.batchTitle,
    previewVideoUrl: item.previewVideoUrl,
    previewPosterUrl: item.previewPosterUrl,
    webUrl: styleWebUrl(item.slug),
    canApply,
    canRunOnMcpNow: computeCanRunOnMcpNow(item, canApply, trialRemainingClips),
    ...(lockReason ? { lockReason } : {}),
  };
}

export async function searchStylesTool(
  user: User,
  rawArgs: {
    query?: string;
    modeTab?: (typeof STYLE_MODE_TABS)[number];
    kind?: (typeof STYLE_COMMUNITY_KINDS)[number];
    presentationMode?: (typeof STYLE_PRESENTATION_MODES)[number];
    technique?: (typeof STYLE_TECHNIQUE_TAGS)[number];
    category?: (typeof STYLE_CONTENT_CATEGORIES)[number];
    accessTier?: (typeof STYLE_ACCESS_TIERS)[number];
    limit?: number;
  },
) {
  if (rawArgs.limit !== undefined) {
    if (!Number.isInteger(rawArgs.limit) || rawArgs.limit < 1 || rawArgs.limit > 60) {
      return fail(
        "invalid_input",
        "limit ต้องเป็นจำนวนเต็มตั้งแต่ 1 ถึง 60",
        "ส่ง limit ในช่วง 1–60 หรือเว้นว่างเพื่อใช้ค่าเริ่มต้น",
      );
    }
  }

  const queryText = typeof rawArgs.query === "string" ? rawArgs.query.trim() : "";
  const effectiveKind =
    rawArgs.kind
    ?? (rawArgs.modeTab === "clip_style"
      ? "clip_style"
      : rawArgs.modeTab === "motion_insert"
        ? "motion_insert"
        : undefined);

  const catalog = await listStyleCommunityCatalog({
    userId: user.id,
    modeTab: rawArgs.modeTab,
    kind: effectiveKind,
    presentationMode: rawArgs.presentationMode,
    technique: rawArgs.technique,
    category: rawArgs.category,
    accessTier: rawArgs.accessTier,
  });

  // Defense-in-depth: public MCP discovery strictly exposes published styles only.
  const publishedItems = catalog.items.filter((item) => item.status === "published");
  const isPaidOrTrialOrTeam = Boolean(
    catalog.viewer?.canUsePaidFeatures
    || catalog.viewer?.activeConversionTrial
    || catalog.viewer?.isInternalTeam,
  );
  const starterTrialStatus = !isPaidOrTrialOrTeam
    ? await getMcpStarterTrialStatus(user)
    : null;
  const trialRemainingClips = starterTrialStatus ? starterTrialStatus.remainingClips : null;

  const publicViewer = {
    authenticated: true,
    effectivePlan: catalog.viewer?.effectivePlan ?? user.plan,
    canUseProStyles: Boolean(catalog.viewer?.canUsePaidFeatures || catalog.viewer?.isInternalTeam),
    isActiveConversionTrial: Boolean(catalog.viewer?.activeConversionTrial),
    ...(starterTrialStatus
      ? {
          mcpStarterTrialEligible: starterTrialStatus.eligible,
          mcpStarterTrialRemainingClips: starterTrialStatus.remainingClips,
        }
      : {}),
  };

  if (queryText.length > 0) {
    const limit = rawArgs.limit ?? 10;
    const accessBySlug = new Map<string, StyleCommunityAccessDecision>();
    const itemBySlug = new Map<string, PublicStyleCommunitySummary>();
    for (const item of publishedItems) {
      itemBySlug.set(item.slug, item);
      if (item.access) accessBySlug.set(item.slug, item.access);
    }

    const matchResult = matchStylesForScriptOrTopic({
      text: queryText,
      items: publishedItems,
      viewerAccessBySlug: accessBySlug,
      filters: {
        kind: effectiveKind,
        presentationMode: rawArgs.presentationMode,
        technique: rawArgs.technique,
        category: rawArgs.category,
        accessTier: rawArgs.accessTier,
      },
      limit,
    });

    const items = matchResult.matches.map((match) => {
      const summary = itemBySlug.get(match.slug)!;
      return {
        ...stripSummaryForPublicMcp(summary, match.canApply, match.lockReason, trialRemainingClips),
        score: match.score,
        reasonsThai: match.reasonsThai,
      };
    });

    const upgradeUrl = matchResult.proUpgradeSuggestion
      ? buildMcpPlanRequiredUpgradeUrl("search_styles")
      : undefined;

    return {
      ok: true,
      mode: "smart_match" as const,
      count: items.length,
      totalPublishedMatched: publishedItems.length,
      items,
      bestRunnableMatch: matchResult.selectedForAutoApply
        ? {
            ...matchResult.selectedForAutoApply,
            webUrl: styleWebUrl(matchResult.selectedForAutoApply.slug),
          }
        : null,
      proUpgradeSuggestion: matchResult.proUpgradeSuggestion
        ? {
            ...matchResult.proUpgradeSuggestion,
            webUrl: styleWebUrl(matchResult.proUpgradeSuggestion.slug),
          }
        : null,
      ...(upgradeUrl ? { upgradeUrl } : {}),
      detectedSignals: matchResult.detectedSignals,
      viewer: publicViewer,
      next: matchResult.selectedForAutoApply
        ? `เรียก get_style_detail({ slug: "${matchResult.selectedForAutoApply.slug}" }) เพื่อดูโครงสร้างฉากและสคริปต์ตัวอย่าง หรือส่ง styleSlug: "${matchResult.selectedForAutoApply.slug}" เข้า create_video_job (หรือ autoMatchStyle: true)`
        : "ไม่พบสไตล์ที่รันได้ตามตัวกรอง — ลองขยายตัวกรองใน search_styles หรือดูรายการที่ studio.heroaiengine.com/styles",
    };
  }

  const limit = rawArgs.limit ?? 15;
  const sliced = publishedItems.slice(0, limit).map((item) => {
    const canApply = Boolean(item.access?.canApply);
    const lockReason = item.access && !item.access.canApply ? item.access.reason : null;
    return stripSummaryForPublicMcp(item, canApply, lockReason, trialRemainingClips);
  });

  return {
    ok: true,
    mode: "catalog" as const,
    count: sliced.length,
    totalAvailable: publishedItems.length,
    items: sliced,
    viewer: publicViewer,
    next: sliced[0]
      ? `เรียก get_style_detail({ slug: "${sliced[0].slug}" }) เพื่อดู Style Anatomy + Starter Script Blueprint หรือส่ง styleSlug / insertSlug ไปที่ create_video_job`
      : "ไม่พบสไตล์ตามตัวกรองที่เลือก — ลองเรียก search_styles โดยไม่ใส่ตัวกรอง",
  };
}

export async function getStyleDetailTool(
  user: User,
  rawArgs: { slug?: string },
) {
  const slug = typeof rawArgs.slug === "string" ? rawArgs.slug.trim() : "";
  if (!slug || slug.length > 96) {
    return fail(
      "invalid_input",
      "ต้องระบุ slug ของสไตล์ที่ถูกต้อง (1–96 ตัวอักษร)",
      "เรียก search_styles เพื่อดูรหัส slug ที่มีอยู่ในคลัง",
    );
  }

  const detail = await getStyleCommunityDetail({ slug, userId: user.id });
  if (!detail.item || detail.item.status !== "published") {
    return fail(
      "style_not_found",
      `ไม่พบสไตล์ "${slug}" ในคลังสไตล์ตัดต่อสาธารณะ`,
      "เรียก search_styles เพื่อดูรายการสไตล์ที่เปิดใช้งาน",
    );
  }

  // Strictly omit teamAuthoringMeta (internalRefUrl / internalRefNotes) from public MCP tool.
  const { teamAuthoringMeta: _stripped, ...publicDetail }: PublicStyleCommunityDetail = detail.item;
  void _stripped;

  const isPaidOrTrialOrTeam = Boolean(
    detail.viewer?.canUsePaidFeatures
    || detail.viewer?.activeConversionTrial
    || detail.viewer?.isInternalTeam,
  );
  const starterTrialStatus = !isPaidOrTrialOrTeam
    ? await getMcpStarterTrialStatus(user)
    : null;
  const trialRemainingClips = starterTrialStatus ? starterTrialStatus.remainingClips : null;

  const canApply = Boolean(publicDetail.access?.canApply);
  const lockReason = publicDetail.access && !publicDetail.access.canApply
    ? publicDetail.access.reason
    : null;
  const publishedConstituents = detail.constituents
    .filter((entry) => entry.status === "published")
    .map((entry) =>
      stripSummaryForPublicMcp(
        entry,
        Boolean(entry.access?.canApply),
        entry.access && !entry.access.canApply ? entry.access.reason : null,
        trialRemainingClips,
      ),
    );

  const upgradeUrl = !canApply
    ? buildMcpPlanRequiredUpgradeUrl("get_style_detail")
    : undefined;

  const applyHint = publicDetail.kind === "clip_style"
    ? `ส่ง styleSlug: "${publicDetail.slug}" เข้า prepare_video_job / create_video_job (หรือใช้ apply_style_community_item บนคลิปที่ hold ไว้)`
    : `ส่ง insertSlug: "${publicDetail.slug}" (พร้อม insertWindowIndex) เข้า create_video_job หรือใช้ apply_style_community_item บนคลิปที่ hold ไว้`;

  return {
    ok: true,
    item: {
      slug: publicDetail.slug,
      thaiTitle: publicDetail.thaiTitle,
      tagline: publicDetail.tagline,
      kind: publicDetail.kind,
      subKind: publicDetail.subKind,
      version: publicDetail.version,
      accessTier: publicDetail.accessTier,
      resourceBadge: publicDetail.resourceBadge,
      resourceBadgeLabel: publicDetail.resourceBadgeLabel,
      hasExternalProviderCost: publicDetail.hasExternalProviderCost,
      presentationMode: publicDetail.presentationMode,
      techniques: publicDetail.techniques,
      contentCategories: publicDetail.contentCategories,
      fitTags: publicDetail.fitTags,
      featured: publicDetail.featured,
      usageCount: publicDetail.usageCount,
      batchSlug: publicDetail.batchSlug,
      batchTitle: publicDetail.batchTitle,
      previewVideoUrl: publicDetail.previewVideoUrl,
      previewPosterUrl: publicDetail.previewPosterUrl,
      webUrl: styleWebUrl(publicDetail.slug),
      canApply,
      canRunOnMcpNow: computeCanRunOnMcpNow(publicDetail, canApply, trialRemainingClips),
      ...(lockReason ? { lockReason } : {}),
      recipe: publicDetail.recipe,
      anatomy: publicDetail.anatomy,
      starterScriptBlueprint: publicDetail.starterScriptBlueprint,
      constituentSlugs: publicDetail.constituentSlugs,
    },
    constituents: publishedConstituents,
    viewer: {
      authenticated: true,
      effectivePlan: detail.viewer?.effectivePlan ?? user.plan,
      canUseProStyles: Boolean(detail.viewer?.canUsePaidFeatures || detail.viewer?.isInternalTeam),
      isActiveConversionTrial: Boolean(detail.viewer?.activeConversionTrial),
      ...(starterTrialStatus
        ? {
            mcpStarterTrialEligible: starterTrialStatus.eligible,
            mcpStarterTrialRemainingClips: starterTrialStatus.remainingClips,
          }
        : {}),
    },
    ...(upgradeUrl ? { upgradeUrl } : {}),
    next: canApply
      ? applyHint
      : `สไตล์นี้ต้องใช้แผน PRO (${upgradeUrl}) — เปิดดูตัวอย่างได้ที่ ${styleWebUrl(publicDetail.slug)} หรือเลือกสไตล์ระดับ FREE จาก search_styles({ accessTier: "FREE" })`,
  };
}

export function registerStyleCommunityTools(server: McpServer, runTool: RunTool): void {
  server.registerTool(
    "search_styles",
    {
      title: "Search editing styles",
      description:
        "ค้นหาสไตล์คลิป (clip_style) และโมชัน & อินเสิร์ตแยกชิ้น (motion_insert) ในคลังสไตล์ตัดต่อ — ใช้ได้ทุกแผนรวมถึง FREE! ส่ง query เป็นหัวข้อหรือสคริปต์เพื่อให้ Smart Match จัดอันดับสไตล์ที่เหมาะที่สุด พร้อมส่งคืน bestRunnableMatch และ proUpgradeSuggestion (ถ้ามี) เพื่อนำไปใช้ต่อใน create_video_job (styleSlug / insertSlug / autoMatchStyle)",
      inputSchema: searchStylesInputShape,
    },
    async (args, extra) =>
      runTool(
        "search_styles",
        extra,
        async (p) => searchStylesTool(p.user, args),
        {
          hasQuery: Boolean(typeof args.query === "string" && args.query.trim().length > 0),
          queryChars: typeof args.query === "string" ? args.query.length : 0,
          modeTab: args.modeTab ?? null,
          kind: args.kind ?? null,
          presentationMode: args.presentationMode ?? null,
          technique: args.technique ?? null,
          category: args.category ?? null,
          accessTier: args.accessTier ?? null,
          limit: args.limit ?? null,
        },
        { next: "ตรวจสอบตัวกรองแล้วเรียก search_styles อีกครั้ง" },
      ),
  );

  server.registerTool(
    "get_style_detail",
    {
      title: "Get editing style detail",
      description:
        "ดูรายละเอียดสไตล์ตัดต่อ 1 รายการจากคลังสไตล์ตัดต่อ (ใช้ได้ทุกแผนรวมถึง FREE): โครงสร้างจังหวะภาพวินาทีต่อวินาที (Style Anatomy), สคริปต์ตั้งต้นพร้อม cue (Starter Script Blueprint), Fit Tags, ชิ้นส่วนย่อย (constituents) และสิทธิ์การใช้งานจริงของบัญชี",
      inputSchema: getStyleDetailInputShape,
    },
    async (args, extra) =>
      runTool(
        "get_style_detail",
        extra,
        async (p) => getStyleDetailTool(p.user, args),
        { slug: args.slug },
        { next: "เรียก search_styles เพื่อตรวจสอบรหัส slug แล้วลองเรียก get_style_detail ใหม่" },
      ),
  );
}
