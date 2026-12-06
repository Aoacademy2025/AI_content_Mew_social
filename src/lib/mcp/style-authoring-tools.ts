import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { AuthInfo } from "@modelcontextprotocol/sdk/server/auth/types.js";
import type { User } from "@prisma/client";
import { z } from "zod";
import { isHeroAiBetaUser } from "@/lib/internal-ai-access";
import { prisma } from "@/lib/prisma";
import { ensureFoundingStyleCommunitySeeded } from "@/lib/style-community.server";
import { featureNotEnabledEnvelope, registerGatedTool, type GatingPrincipal } from "@/lib/mcp/tool-gating";
import {
  STYLE_ACCESS_TIERS,
  STYLE_COMMUNITY_KINDS,
  STYLE_COMMUNITY_SUBKINDS,
  STYLE_CONTENT_CATEGORIES,
  STYLE_PRESENTATION_MODES,
  STYLE_RESOURCE_BADGES,
  STYLE_TECHNIQUE_TAGS,
  styleCommunitySeedItemSchema,
  toPublicStyleCommunityDetail,
  type RawStyleCommunityRow,
} from "@/lib/style-community-contract";

/**
 * Team-gated Style Draft Authoring MCP tools (ADR 0070):
 *   - `upsert_style_draft`: stage/update `status = "draft"` entries + draft `StyleBatch`
 *     with full `StyleCommunityItem` JSON contracts, Hero-owned preview assets, and
 *     private team reference links/notes (`internalRefUrl` / `internalRefNotes`).
 *   - `list_style_drafts`: inspect staged drafts and batches WITH `teamAuthoringMeta`.
 *
 * Security invariants:
 *   - Gated STRICTLY by `!user.suspended && isHeroAiBetaUser(user)` (`ADMIN`,
 *     exact `duckyhero@gmail.com`, or exact `@aoacademy.co` domain). Never opened by
 *     `MCP_EDITOR_PROJECT_PUBLIC=1`, `INTERNAL_AI_ALLOWED_EMAILS`, or lookalike domains.
 *   - NEVER self-publishes or overwrites `"published"` / `"archived"` items.
 *   - Rejects raw external third-party URLs in `previewVideoUrl` / `previewPosterUrl`.
 */

export const MCP_STYLE_AUTHORING_TOOL_NAMES = [
  "upsert_style_draft",
  "list_style_drafts",
] as const;

export type McpStyleAuthoringToolName = (typeof MCP_STYLE_AUTHORING_TOOL_NAMES)[number];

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

const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const ALLOWED_PREVIEW_PREFIXES = [
  "/renders/",
  "/style-previews/",
  "/uploads/",
  "/imports/",
  "/thumbnails/",
] as const;

const AUTHORING_GATE_NEXT = "ใช้ search_styles หรือ get_style_detail เพื่อค้นหาสไตล์ตัดต่อสาธารณะ";

/** Strictly restricts Style Draft MCP authoring to verified AO Academy team & owner accounts. */
export function isStyleAuthoringMcpTeamMember(
  user: Pick<User, "email" | "role" | "suspended"> | null | undefined,
): boolean {
  if (!user || user.suspended) return false;
  return isHeroAiBetaUser(user);
}

function publicOrigin(): string {
  return (
    process.env.MCP_PUBLIC_ORIGIN?.trim()
    || process.env.NEXT_PUBLIC_APP_URL?.trim()
    || "https://studio.heroaiengine.com"
  );
}

export function isAllowedHeroStylePreviewAssetUrl(rawUrl: string): boolean {
  const trimmed = rawUrl.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith("/") && !trimmed.startsWith("//")) {
    return ALLOWED_PREVIEW_PREFIXES.some((prefix) => trimmed.startsWith(prefix));
  }
  try {
    const parsed = new URL(trimmed);
    const originHost = new URL(publicOrigin()).host.toLowerCase();
    if (parsed.protocol !== "https:") return false;
    if (parsed.host.toLowerCase() !== originHost) return false;
    return ALLOWED_PREVIEW_PREFIXES.some((prefix) => parsed.pathname.startsWith(prefix));
  } catch {
    return false;
  }
}

export const upsertStyleDraftInputShape = {
  slug: z.string().describe("รหัส slug ภาษาอังกฤษพิมพ์เล็กคั่นด้วยขีดกลาง เช่น clip-thai-history-v2"),
  kind: z.enum(STYLE_COMMUNITY_KINDS).describe("ชนิด: clip_style | motion_insert"),
  subKind: z.enum(STYLE_COMMUNITY_SUBKINDS).describe("ชนิดย่อย: faceless | real_person | avatar | motion_broll | stat_card | headline_hook | subtitle_style"),
  version: z.string().optional().describe("เวอร์ชันสูตร (เช่น v1.0.0; ค่าเริ่มต้น v1.0.0)"),
  thaiTitle: z.string().describe("ชื่อสไตล์ภาษาไทยที่แสดงบนการ์ด"),
  tagline: z.string().describe("คำโปรยสั้นอธิบายจุดเด่นของสไตล์"),
  accessTier: z.enum(STYLE_ACCESS_TIERS).describe("ระดับสิทธิ์: FREE | PRO"),
  resourceBadge: z.enum(STYLE_RESOURCE_BADGES).describe("ป้ายทรัพยากร: zero_extra_credit | uses_ai_image_credits | uses_uploaded_talking_clip | uses_heygen_avatar"),
  hasExternalProviderCost: z.boolean().optional().describe("true เมื่อต้องใช้เครดิตสร้างภาพ AI หรือ Avatar ภายนอก (ค่าเริ่มต้น false)"),
  presentationMode: z.enum(STYLE_PRESENTATION_MODES).describe("โหมดผู้นำเสนอ: faceless | real_person | avatar | any"),
  techniques: z.array(z.enum(STYLE_TECHNIQUE_TAGS)).describe("รายการเทคนิคภาพ (motion_broll | ai_2d_3d | stock_video | insert_overlay)"),
  contentCategories: z.array(z.enum(STYLE_CONTENT_CATEGORIES)).describe("รายการหมวดคอนเทนต์อย่างน้อย 1 หมวด"),
  fitTagsJson: z.string().describe("JSON string ของ StyleFitTags { topics, narrativeStructures, moods, recommendedDurationSec: [min, max], hasNumbersOrStats }"),
  recipeJson: z.string().describe("JSON string ของ ClipStyleRecipe หรือ MotionInsertRecipe ตาม styleCommunityRecipeSchema"),
  anatomyJson: z.string().describe("JSON string ของ StyleAnatomyBeat[] อย่างน้อย 1 จังหวะ"),
  starterScriptBlueprintJson: z.string().optional().describe("JSON string ของ StarterScriptBlueprint (เว้นว่างหรือส่ง null ถ้าเป็นชิ้นส่วนย่อยที่ไม่มีสคริปต์ตัวอย่าง)"),
  constituentSlugs: z.array(z.string()).optional().describe("รหัสโมชัน/อินเสิร์ตย่อยที่ประกอบอยู่ในสไตล์นี้"),
  batchSlug: z.string().optional().describe("รหัส StyleBatch ฉบับ draft เช่น batch-2026-12-w2 (สร้าง draft batch ให้อัตโนมัติถ้ายังไม่มี)"),
  batchTitle: z.string().optional().describe("ชื่อภาษาไทยของ StyleBatch เมื่อสร้าง batch ใหม่"),
  batchTagline: z.string().optional().describe("คำโปรยของ StyleBatch เมื่อสร้าง batch ใหม่"),
  previewVideoUploadId: z.string().optional().describe("uploadId ของวิดีโอตัวอย่างที่เรนเดอร์จาก HeroAI แล้ว (MediaImport ready ของบัญชีทีม)"),
  previewPosterUploadId: z.string().optional().describe("uploadId ของภาพโปสเตอร์หน้าปกตัวอย่าง (MediaImport ready ของบัญชีทีม)"),
  previewVideoUrl: z.string().optional().describe("พาธหรือลิงก์วิดีโอตัวอย่างที่เรนเดอร์จาก HeroAI เท่านั้น (/renders/... หรือ /style-previews/... — ห้ามใช้ลิงก์ภายนอก)"),
  previewPosterUrl: z.string().optional().describe("พาธหรือลิงก์ภาพโปสเตอร์หน้าปกที่เรนเดอร์จาก HeroAI เท่านั้น (/renders/... หรือ /style-previews/... — ห้ามใช้ลิงก์ภายนอก)"),
  internalRefUrl: z.string().optional().describe("ลิงก์วิดีโอต้นฉบับอ้างอิงภายในทีม เช่น Google Drive (เก็บซ่อนเฉพาะทีม/แอดมิน ไม่แสดงต่อผู้ใช้ภายนอก)"),
  internalRefNotes: z.string().optional().describe("โน้ตการแกะสไตล์ จุดสังเกต และเหตุผลของสูตรสำหรับทีม/แอดมินตรวจก่อนเผยแพร่"),
  featured: z.boolean().optional().describe("ปักหมุดแนะนำเมื่อเผยแพร่ (ค่าเริ่มต้น false)"),
  sortOrder: z.number().int().optional().describe("ลำดับการเรียง (0–100000; ค่าเริ่มต้น 100)"),
} satisfies z.ZodRawShape;

const LIST_DRAFT_STATUSES = ["draft", "published", "archived", "all"] as const;

export const listStyleDraftsInputShape = {
  status: z.enum(LIST_DRAFT_STATUSES).optional().describe("กรองสถานะ: draft (ค่าเริ่มต้น) | published | archived | all"),
  batchSlug: z.string().optional().describe("กรองตามรหัส StyleBatch"),
  kind: z.enum(STYLE_COMMUNITY_KINDS).optional().describe("กรองชนิด: clip_style | motion_insert"),
  limit: z.number().int().optional().describe("จำนวนรายการสูงสุด (1–100; ค่าเริ่มต้น 30)"),
} satisfies z.ZodRawShape;

function fail(code: string, message: string, next: string) {
  return { error: code, code, message, next };
}

function parseJsonStringField(
  raw: string | undefined,
  fieldName: string,
): { ok: true; value: unknown } | { ok: false; failure: ReturnType<typeof fail> } {
  if (typeof raw !== "string" || raw.trim().length === 0) {
    return {
      ok: false,
      failure: fail(
        "invalid_style_contract",
        `ต้องระบุ ${fieldName} เป็น JSON string ที่ถูกต้อง`,
        `ตรวจสอบโครงสร้าง ${fieldName} แล้วเรียก upsert_style_draft อีกครั้ง`,
      ),
    };
  }
  try {
    return { ok: true, value: JSON.parse(raw) as unknown };
  } catch {
    return {
      ok: false,
      failure: fail(
        "invalid_style_contract",
        `${fieldName} ไม่ใช่ JSON ที่อ่านได้`,
        `แก้ไวยากรณ์ JSON ของ ${fieldName} แล้วเรียก upsert_style_draft อีกครั้ง`,
      ),
    };
  }
}

export async function upsertStyleDraftTool(
  user: User,
  rawArgs: {
    slug?: string;
    kind?: string;
    subKind?: string;
    version?: string;
    thaiTitle?: string;
    tagline?: string;
    accessTier?: string;
    resourceBadge?: string;
    hasExternalProviderCost?: boolean;
    presentationMode?: string;
    techniques?: string[];
    contentCategories?: string[];
    fitTagsJson?: string;
    recipeJson?: string;
    anatomyJson?: string;
    starterScriptBlueprintJson?: string;
    constituentSlugs?: string[];
    batchSlug?: string;
    batchTitle?: string;
    batchTagline?: string;
    previewVideoUploadId?: string;
    previewPosterUploadId?: string;
    previewVideoUrl?: string;
    previewPosterUrl?: string;
    internalRefUrl?: string;
    internalRefNotes?: string;
    featured?: boolean;
    sortOrder?: number;
  },
) {
  if (!isStyleAuthoringMcpTeamMember(user)) {
    return featureNotEnabledEnvelope(AUTHORING_GATE_NEXT);
  }

  await ensureFoundingStyleCommunitySeeded(prisma);

  const slug = typeof rawArgs.slug === "string" ? rawArgs.slug.trim().toLowerCase() : "";
  if (!slug || !SLUG_RE.test(slug) || slug.length > 96) {
    return fail(
      "invalid_style_contract",
      "slug ต้องเป็นตัวพิมพ์เล็ก a-z, ตัวเลข 0-9 และขีดกลางเท่านั้น (ยาว 2–96 ตัวอักษร)",
      "ปรับ slug เช่น clip-thai-history-v2 แล้วลองเรียก upsert_style_draft ใหม่",
    );
  }

  await ensureFoundingStyleCommunitySeeded(prisma);

  const existingItem = await prisma.styleCommunityItem.findUnique({
    where: { slug },
    select: {
      id: true,
      status: true,
      previewVideoUrl: true,
      previewPosterUrl: true,
      internalRefUrl: true,
      internalRefNotes: true,
    },
  });
  if (existingItem && existingItem.status !== "draft") {
    return fail(
      "cannot_overwrite_published_style",
      `ไม่สามารถแก้ไข "${slug}" ได้ เพราะรายการนี้อยู่ในสถานะ "${existingItem.status}" แล้ว (MCP ทีมสร้าง/แก้ได้เฉพาะฉบับ draft)`,
      "ตั้ง slug ใหม่เป็นเวอร์ชันถัดไปเพื่อส่งเป็น draft ใหม่ แล้วให้แอดมินตรวจและเผยแพร่ใน /admin/styles",
    );
  }

  let resolvedPreviewVideoUrl: string | null = existingItem?.previewVideoUrl ?? null;
  if (typeof rawArgs.previewVideoUploadId === "string" && rawArgs.previewVideoUploadId.trim()) {
    const importRow = await prisma.mediaImport.findFirst({
      where: {
        id: rawArgs.previewVideoUploadId.trim(),
        userId: user.id,
        status: "ready",
      },
      select: { id: true, resultSrc: true },
    });
    if (!importRow?.resultSrc) {
      return fail(
        "preview_upload_not_ready",
        `previewVideoUploadId "${rawArgs.previewVideoUploadId}" ยังไม่พร้อมหรือไม่ได้เป็นของบัญชีนี้`,
        "อัปโหลดวิดีโอตัวอย่างผ่าน create_upload_url ให้สถานะ ready ก่อน แล้วเรียก upsert_style_draft ใหม่",
      );
    }
    resolvedPreviewVideoUrl = importRow.resultSrc;
  } else if (typeof rawArgs.previewVideoUrl === "string" && rawArgs.previewVideoUrl.trim()) {
    const trimmed = rawArgs.previewVideoUrl.trim();
    if (!isAllowedHeroStylePreviewAssetUrl(trimmed)) {
      return fail(
        "invalid_preview_asset_origin",
        "ไม่อนุญาตให้ใช้ลิงก์วิดีโอภายนอกเป็น previewVideoUrl สาธารณะ (ห้ามเผยแพร่วิดีโอ reference จาก Google Drive หรือแพลตฟอร์มอื่น)",
        "เรนเดอร์คลิปตัวอย่างด้วย HeroAI แล้วส่ง previewVideoUploadId หรือพาธของ Hero (/renders/... หรือ /style-previews/...); ส่วนลิงก์อ้างอิงทีมให้ใส่ใน internalRefUrl แทน",
      );
    }
    resolvedPreviewVideoUrl = trimmed;
  } else if (rawArgs.previewVideoUrl === "") {
    resolvedPreviewVideoUrl = null;
  }

  let resolvedPreviewPosterUrl: string | null = existingItem?.previewPosterUrl ?? null;
  if (typeof rawArgs.previewPosterUploadId === "string" && rawArgs.previewPosterUploadId.trim()) {
    const importRow = await prisma.mediaImport.findFirst({
      where: {
        id: rawArgs.previewPosterUploadId.trim(),
        userId: user.id,
        status: "ready",
      },
      select: { id: true, resultSrc: true },
    });
    if (!importRow?.resultSrc) {
      return fail(
        "preview_upload_not_ready",
        `previewPosterUploadId "${rawArgs.previewPosterUploadId}" ยังไม่พร้อมหรือไม่ได้เป็นของบัญชีนี้`,
        "อัปโหลดภาพปกตัวอย่างให้สถานะ ready ก่อน แล้วเรียก upsert_style_draft ใหม่",
      );
    }
    resolvedPreviewPosterUrl = importRow.resultSrc;
  } else if (typeof rawArgs.previewPosterUrl === "string" && rawArgs.previewPosterUrl.trim()) {
    const trimmed = rawArgs.previewPosterUrl.trim();
    if (!isAllowedHeroStylePreviewAssetUrl(trimmed)) {
      return fail(
        "invalid_preview_asset_origin",
        "ไม่อนุญาตให้ใช้ลิงก์ภายนอกเป็น previewPosterUrl สาธารณะ",
        "ใช้ previewPosterUploadId หรือพาธภาพของ Hero (/renders/... หรือ /style-previews/...) เท่านั้น",
      );
    }
    resolvedPreviewPosterUrl = trimmed;
  } else if (rawArgs.previewPosterUrl === "") {
    resolvedPreviewPosterUrl = null;
  }

  const parsedFitTags = parseJsonStringField(rawArgs.fitTagsJson, "fitTagsJson");
  if (!parsedFitTags.ok) return parsedFitTags.failure;
  const parsedRecipe = parseJsonStringField(rawArgs.recipeJson, "recipeJson");
  if (!parsedRecipe.ok) return parsedRecipe.failure;
  const parsedAnatomy = parseJsonStringField(rawArgs.anatomyJson, "anatomyJson");
  if (!parsedAnatomy.ok) return parsedAnatomy.failure;

  let parsedBlueprintValue: unknown = null;
  if (
    typeof rawArgs.starterScriptBlueprintJson === "string"
    && rawArgs.starterScriptBlueprintJson.trim().length > 0
    && rawArgs.starterScriptBlueprintJson.trim() !== "null"
  ) {
    const parsedBp = parseJsonStringField(rawArgs.starterScriptBlueprintJson, "starterScriptBlueprintJson");
    if (!parsedBp.ok) return parsedBp.failure;
    parsedBlueprintValue = parsedBp.value;
  }

  const candidate = {
    slug,
    kind: rawArgs.kind,
    subKind: rawArgs.subKind,
    status: "draft",
    version: rawArgs.version?.trim() || "v1.0.0",
    thaiTitle: rawArgs.thaiTitle,
    tagline: rawArgs.tagline,
    accessTier: rawArgs.accessTier,
    resourceBadge: rawArgs.resourceBadge,
    hasExternalProviderCost: rawArgs.hasExternalProviderCost ?? false,
    presentationMode: rawArgs.presentationMode,
    techniques: rawArgs.techniques ?? [],
    contentCategories: rawArgs.contentCategories ?? [],
    fitTags: parsedFitTags.value,
    recipe: parsedRecipe.value,
    anatomy: parsedAnatomy.value,
    starterScriptBlueprint: parsedBlueprintValue,
    constituentSlugs: rawArgs.constituentSlugs ?? [],
    previewVideoUrl: resolvedPreviewVideoUrl,
    previewPosterUrl: resolvedPreviewPosterUrl,
    featured: rawArgs.featured ?? false,
    sortOrder: rawArgs.sortOrder ?? 100,
  };

  const contractResult = styleCommunitySeedItemSchema.safeParse(candidate);
  if (!contractResult.success) {
    const issueSummary = contractResult.error.issues
      .slice(0, 3)
      .map((issue) => `${issue.path.join(".") || "root"}: ${issue.message}`)
      .join("; ");
    return fail(
      "invalid_style_contract",
      `ข้อมูลสไตล์ไม่ผ่านเกณฑ์ StyleCommunityContract: ${issueSummary}`,
      "ปรับแก้ฟิลด์และ JSON schema ตามข้อความแจ้งแล้วเรียก upsert_style_draft อีกครั้ง",
    );
  }
  const validItem = contractResult.data;

  let resolvedBatchId: string | null = null;
  const batchSlug = typeof rawArgs.batchSlug === "string" ? rawArgs.batchSlug.trim().toLowerCase() : "";
  if (batchSlug) {
    if (!SLUG_RE.test(batchSlug) || batchSlug.length > 96) {
      return fail(
        "invalid_style_contract",
        "batchSlug ต้องเป็นตัวพิมพ์เล็ก a-z, ตัวเลข 0-9 และขีดกลางเท่านั้น",
        "ตั้งชื่อ batchSlug เช่น batch-2026-12-w2 แล้วลองใหม่",
      );
    }
    const existingBatch = await prisma.styleBatch.findUnique({
      where: { slug: batchSlug },
      select: { id: true, status: true },
    });
    if (existingBatch) {
      if (existingBatch.status !== "draft") {
        return fail(
          "batch_already_published",
          `StyleBatch "${batchSlug}" อยู่ในสถานะ "${existingBatch.status}" แล้ว ไม่สามารถเพิ่ม draft ใหม่เข้าชุดเดิมได้`,
          "ระบุ batchSlug ใหม่สำหรับรอบอัปเดตล่าสุด (เช่น batch-2026-12-w2)",
        );
      }
      resolvedBatchId = existingBatch.id;
    } else {
      const createdBatch = await prisma.styleBatch.create({
        data: {
          slug: batchSlug,
          title: rawArgs.batchTitle?.trim() || batchSlug,
          tagline: rawArgs.batchTagline?.trim() || null,
          status: "draft",
          createdByUserId: user.id,
        },
        select: { id: true },
      });
      resolvedBatchId = createdBatch.id;
    }
  }

  const internalRefUrl =
    rawArgs.internalRefUrl === undefined
      ? (existingItem?.internalRefUrl ?? null)
      : rawArgs.internalRefUrl.trim()
        ? rawArgs.internalRefUrl.trim().slice(0, 1000)
        : null;
  const internalRefNotes =
    rawArgs.internalRefNotes === undefined
      ? (existingItem?.internalRefNotes ?? null)
      : rawArgs.internalRefNotes.trim()
        ? rawArgs.internalRefNotes.trim().slice(0, 4000)
        : null;

  const saved = await prisma.styleCommunityItem.upsert({
    where: { slug: validItem.slug },
    update: {
      kind: validItem.kind,
      subKind: validItem.subKind,
      status: "draft",
      version: validItem.version,
      thaiTitle: validItem.thaiTitle,
      tagline: validItem.tagline,
      accessTier: validItem.accessTier,
      resourceBadge: validItem.resourceBadge,
      hasExternalProviderCost: validItem.hasExternalProviderCost,
      presentationMode: validItem.presentationMode,
      techniquesJson: JSON.stringify(validItem.techniques),
      contentCategoriesJson: JSON.stringify(validItem.contentCategories),
      fitTagsJson: JSON.stringify(validItem.fitTags),
      recipeJson: JSON.stringify(validItem.recipe),
      anatomyJson: JSON.stringify(validItem.anatomy),
      starterScriptBlueprintJson: validItem.starterScriptBlueprint
        ? JSON.stringify(validItem.starterScriptBlueprint)
        : null,
      constituentSlugsJson: JSON.stringify(validItem.constituentSlugs),
      previewVideoUrl: validItem.previewVideoUrl,
      previewPosterUrl: validItem.previewPosterUrl,
      internalRefUrl,
      internalRefNotes,
      featured: validItem.featured,
      sortOrder: validItem.sortOrder,
      ...(resolvedBatchId ? { batchId: resolvedBatchId } : {}),
      authorUserId: user.id,
      publishedAt: null,
      publishedByUserId: null,
    },
    create: {
      slug: validItem.slug,
      kind: validItem.kind,
      subKind: validItem.subKind,
      status: "draft",
      version: validItem.version,
      thaiTitle: validItem.thaiTitle,
      tagline: validItem.tagline,
      accessTier: validItem.accessTier,
      resourceBadge: validItem.resourceBadge,
      hasExternalProviderCost: validItem.hasExternalProviderCost,
      presentationMode: validItem.presentationMode,
      techniquesJson: JSON.stringify(validItem.techniques),
      contentCategoriesJson: JSON.stringify(validItem.contentCategories),
      fitTagsJson: JSON.stringify(validItem.fitTags),
      recipeJson: JSON.stringify(validItem.recipe),
      anatomyJson: JSON.stringify(validItem.anatomy),
      starterScriptBlueprintJson: validItem.starterScriptBlueprint
        ? JSON.stringify(validItem.starterScriptBlueprint)
        : null,
      constituentSlugsJson: JSON.stringify(validItem.constituentSlugs),
      previewVideoUrl: validItem.previewVideoUrl,
      previewPosterUrl: validItem.previewPosterUrl,
      internalRefUrl,
      internalRefNotes,
      featured: validItem.featured,
      sortOrder: validItem.sortOrder,
      batchId: resolvedBatchId,
      authorUserId: user.id,
      publishedAt: null,
      publishedByUserId: null,
    },
    include: { batch: { select: { slug: true, title: true } } },
  });

  const detail = toPublicStyleCommunityDetail(saved as RawStyleCommunityRow, {
    includeInternalMeta: true,
  });

  return {
    ok: true,
    action: existingItem ? ("updated" as const) : ("created" as const),
    item: detail,
    hasPreviewAssets: Boolean(saved.previewVideoUrl && saved.previewPosterUrl),
    previewWebUrl: new URL(`/styles/${encodeURIComponent(saved.slug)}`, publicOrigin()).toString(),
    next: saved.previewVideoUrl
      ? `บันทึก Style Draft "${saved.slug}" แล้ว — ทีมตรวจสอบผ่าน list_style_drafts หรือรอแอดมินอนุมัติเผยแพร่ใน /admin/styles`
      : `บันทึก Style Draft "${saved.slug}" แล้ว (ยังไม่มี previewVideoUrl — เรนเดอร์ตัวอย่างด้วย HeroAI แล้วอัปเดตซ้ำผ่าน upsert_style_draft ก่อนส่งให้แอดมินเผยแพร่)`,
  };
}

export async function listStyleDraftsTool(
  user: User,
  rawArgs: {
    status?: (typeof LIST_DRAFT_STATUSES)[number];
    batchSlug?: string;
    kind?: "clip_style" | "motion_insert";
    limit?: number;
  },
) {
  if (!isStyleAuthoringMcpTeamMember(user)) {
    return featureNotEnabledEnvelope(AUTHORING_GATE_NEXT);
  }

  await ensureFoundingStyleCommunitySeeded(prisma);

  if (rawArgs.limit !== undefined && (!Number.isInteger(rawArgs.limit) || rawArgs.limit < 1 || rawArgs.limit > 100)) {
    return fail(
      "invalid_input",
      "limit ต้องเป็นจำนวนเต็มตั้งแต่ 1 ถึง 100",
      "ส่ง limit ระหว่าง 1–100 หรือเว้นว่างไว้",
    );
  }

  const statusFilter = rawArgs.status ?? "draft";
  const limit = rawArgs.limit ?? 30;
  const batchSlug = typeof rawArgs.batchSlug === "string" ? rawArgs.batchSlug.trim().toLowerCase() : "";

  const [rows, batches] = await Promise.all([
    prisma.styleCommunityItem.findMany({
      where: {
        ...(statusFilter !== "all" ? { status: statusFilter } : {}),
        ...(rawArgs.kind ? { kind: rawArgs.kind } : {}),
        ...(batchSlug ? { batch: { slug: batchSlug } } : {}),
      },
      include: { batch: { select: { slug: true, title: true } } },
      orderBy: [{ updatedAt: "desc" }],
      take: limit,
    }),
    prisma.styleBatch.findMany({
      orderBy: [{ createdAt: "desc" }],
      take: 20,
      include: {
        _count: { select: { items: true } },
      },
    }),
  ]);

  const items = (rows as RawStyleCommunityRow[])
    .map((row) => {
      const detail = toPublicStyleCommunityDetail(row, { includeInternalMeta: true });
      if (!detail) return null;
      return {
        ...detail,
        readyToPublishChecklist: {
          hasPreviewVideo: Boolean(row.previewVideoUrl),
          hasPreviewPoster: Boolean(row.previewPosterUrl),
          hasInternalRef: Boolean(row.internalRefUrl),
          hasAnatomy: detail.anatomy.length > 0,
        },
      };
    })
    .filter((entry): entry is NonNullable<typeof entry> => Boolean(entry));

  return {
    ok: true,
    statusFilter,
    count: items.length,
    items,
    batches: batches.map((batch) => ({
      slug: batch.slug,
      title: batch.title,
      tagline: batch.tagline,
      status: batch.status,
      itemCount: batch._count.items,
      publishedAt: batch.publishedAt ? batch.publishedAt.toISOString() : null,
    })),
    next: "ใช้ upsert_style_draft เพื่อแก้ไข/อัปเดตฉบับ draft หรือให้แอดมินตรวจสอบและกดเผยแพร่เป็นชุดที่ /admin/styles",
  };
}

export function registerStyleAuthoringTools(
  server: McpServer,
  principal: GatingPrincipal,
  runTool: RunTool,
): void {
  const RUN_NEXT = "ตรวจสอบข้อมูล Style Draft และเรียก list_style_drafts เพื่อดูสถานะปัจจุบัน";
  registerGatedTool(
    server,
    principal,
    "upsert_style_draft",
    {
      title: "Upsert Style Draft (AO Academy team)",
      description:
        "บันทึกหรืออัปเดต Style Draft (status = draft เท่านั้น) พร้อมสูตรตัดต่อ JSON, StyleAnatomy, StarterScriptBlueprint, ตัวอย่างที่เรนเดอร์จาก Hero และ internalRefUrl/Notes — สำหรับทีม @aoacademy.co เท่านั้น ห้ามแก้รายการที่เผยแพร่แล้ว",
      inputSchema: upsertStyleDraftInputShape,
    },
    async (args, extra) =>
      runTool(
        "upsert_style_draft",
        extra,
        async (p) => upsertStyleDraftTool(p.user, args),
        {
          slug: args.slug,
          kind: args.kind,
          batchSlug: args.batchSlug ?? null,
        },
        { next: RUN_NEXT },
      ),
    {
      next: AUTHORING_GATE_NEXT,
      isAllowed: isStyleAuthoringMcpTeamMember,
    },
  );

  registerGatedTool(
    server,
    principal,
    "list_style_drafts",
    {
      title: "List Style Drafts (AO Academy team)",
      description:
        "ดูรายการ Style Draft และ StyleBatch ทั้งหมดพร้อมลิงก์อ้างอิงภายในทีม (teamAuthoringMeta) และสถานะความพร้อมก่อนส่งให้แอดมินอนุมัติเผยแพร่ — สำหรับทีม @aoacademy.co เท่านั้น",
      inputSchema: listStyleDraftsInputShape,
    },
    async (args, extra) =>
      runTool(
        "list_style_drafts",
        extra,
        async (p) => listStyleDraftsTool(p.user, args),
        {
          status: args.status ?? "draft",
          batchSlug: args.batchSlug ?? null,
          kind: args.kind ?? null,
        },
        { next: RUN_NEXT },
      ),
    {
      next: AUTHORING_GATE_NEXT,
      isAllowed: isStyleAuthoringMcpTeamMember,
    },
  );
}
