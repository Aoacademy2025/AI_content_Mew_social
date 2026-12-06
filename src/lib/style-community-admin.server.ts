import "server-only";

import { prisma } from "@/lib/prisma";
import { createNotification } from "@/lib/notifications";
import { isAllowedHeroStylePreviewAssetUrl } from "@/lib/mcp/style-authoring-tools";
import {
  STYLE_COMMUNITY_STATUSES,
  STYLE_REQUEST_STATUSES,
  styleCommunityRecipeSchema,
  toPublicStyleCommunityDetail,
  type AdminStyleBatchSummary,
  type AdminStyleCommunityItemRow,
  type AdminStyleRequestSummary,
  type RawStyleCommunityRow,
  type StyleAccessTier,
  type StyleCommunityKind,
  type StyleCommunityStatus,
  type StyleRequestStatus,
} from "@/lib/style-community-contract";
import { ensureFoundingStyleCommunitySeeded } from "@/lib/style-community.server";

/**
 * Admin operations for `/admin/styles` (ADR 0062, ADR 0067, ADR 0068, ADR 0070):
 *   - Inspect `Style Draft`s with internal reference links/notes & tier health (`FREE` vs `PRO`)
 *   - Update items & batches (strictly guarding `FREE` external-cost items and non-Hero preview URLs)
 *   - 1-click Publish Batch -> ProductUpdate (`targetPath: "/styles"`) + member Notifications
 *   - Moderate & fulfill `StyleRequest`s -> notify all voters + requester once cleanly
 */

const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const NOTIFICATION_CHUNK_SIZE = 500;

export class StyleCommunityAdminError extends Error {
  code: string;
  status: number;

  constructor(code: string, status: number, message: string) {
    super(message);
    this.name = "StyleCommunityAdminError";
    this.code = code;
    this.status = status;
  }
}

function asStatus(value: string): StyleCommunityStatus {
  return (STYLE_COMMUNITY_STATUSES as readonly string[]).includes(value)
    ? (value as StyleCommunityStatus)
    : "draft";
}

function asRequestStatus(value: string): StyleRequestStatus {
  return (STYLE_REQUEST_STATUSES as readonly string[]).includes(value)
    ? (value as StyleRequestStatus)
    : "pending";
}

function asKind(value: string): StyleCommunityKind {
  return value === "motion_insert" ? "motion_insert" : "clip_style";
}

export async function getAdminStyleCommunityOverview(now: Date = new Date()) {
  await ensureFoundingStyleCommunitySeeded(prisma, now);

  const [batches, items, requests] = await Promise.all([
    prisma.styleBatch.findMany({
      orderBy: [{ status: "asc" }, { createdAt: "desc" }],
      include: {
        items: {
          select: { id: true, status: true },
        },
      },
    }),
    prisma.styleCommunityItem.findMany({
      include: {
        batch: { select: { slug: true, title: true } },
        _count: { select: { bookmarks: true } },
      },
      orderBy: [{ status: "asc" }, { sortOrder: "asc" }, { updatedAt: "desc" }],
    }),
    prisma.styleRequest.findMany({
      include: {
        user: { select: { name: true, email: true } },
        fulfilledItem: {
          select: { id: true, slug: true, thaiTitle: true, status: true },
        },
      },
      orderBy: [{ voteCount: "desc" }, { createdAt: "desc" }],
      take: 200,
    }),
  ]);

  const projectedBatches: AdminStyleBatchSummary[] = batches.map((batch) => ({
    id: batch.id,
    slug: batch.slug,
    title: batch.title,
    tagline: batch.tagline ?? null,
    status: asStatus(batch.status),
    itemCount: batch.items.length,
    draftItemCount: batch.items.filter((i) => i.status === "draft").length,
    publishedItemCount: batch.items.filter((i) => i.status === "published").length,
    publishedAt: batch.publishedAt ? batch.publishedAt.toISOString() : null,
    announcedAt: batch.announcedAt ? batch.announcedAt.toISOString() : null,
    createdAt: batch.createdAt.toISOString(),
  }));

  const projectedItems: AdminStyleCommunityItemRow[] = (
    items as Array<RawStyleCommunityRow & { batchId: string | null; _count: { bookmarks: number } }>
  )
    .map((row) => {
      const detail = toPublicStyleCommunityDetail(row, { includeInternalMeta: true });
      if (!detail) return null;
      return {
        ...detail,
        batchId: row.batchId ?? null,
        bookmarkCount: row._count.bookmarks,
        hasPreviewVideo: Boolean(row.previewVideoUrl),
        hasPreviewPoster: Boolean(row.previewPosterUrl),
      };
    })
    .filter((entry): entry is AdminStyleCommunityItemRow => Boolean(entry));

  const projectedRequests: AdminStyleRequestSummary[] = requests.map((reqRow) => ({
    id: reqRow.id,
    title: reqRow.title,
    description: reqRow.description ?? null,
    referenceUrl: reqRow.referenceUrl ?? null,
    desiredKind: asKind(reqRow.desiredKind),
    status: asRequestStatus(reqRow.status),
    voteCount: reqRow.voteCount,
    authorName: reqRow.user.name ?? null,
    authorEmail: reqRow.user.email ?? null,
    fulfilledItemId: reqRow.fulfilledItemId ?? null,
    fulfilledStyle: reqRow.fulfilledItem
      ? {
          id: reqRow.fulfilledItem.id,
          slug: reqRow.fulfilledItem.slug,
          thaiTitle: reqRow.fulfilledItem.thaiTitle,
          status: asStatus(reqRow.fulfilledItem.status),
        }
      : null,
    fulfilledAt: reqRow.fulfilledAt ? reqRow.fulfilledAt.toISOString() : null,
    votersNotifiedAt: reqRow.votersNotifiedAt ? reqRow.votersNotifiedAt.toISOString() : null,
    createdAt: reqRow.createdAt.toISOString(),
  }));

  const publishedItems = projectedItems.filter((item) => item.status === "published");
  const freePublishedCount = publishedItems.filter((item) => item.accessTier === "FREE").length;
  const proPublishedCount = publishedItems.filter((item) => item.accessTier === "PRO").length;
  const freeRatioPct =
    publishedItems.length > 0
      ? Math.round((freePublishedCount / publishedItems.length) * 100)
      : 0;

  return {
    stats: {
      totalItems: projectedItems.length,
      publishedCount: publishedItems.length,
      draftCount: projectedItems.filter((i) => i.status === "draft").length,
      archivedCount: projectedItems.filter((i) => i.status === "archived").length,
      freePublishedCount,
      proPublishedCount,
      freeRatioPct,
      draftBatchCount: projectedBatches.filter((b) => b.status === "draft").length,
      pendingRequestCount: projectedRequests.filter(
        (r) => r.status === "pending" || r.status === "in_progress",
      ).length,
    },
    batches: projectedBatches,
    items: projectedItems,
    requests: projectedRequests,
  };
}

export async function upsertAdminStyleBatch(
  adminUserId: string,
  input: {
    id?: string | null;
    slug: string;
    title: string;
    tagline?: string | null;
  },
) {
  const slug = input.slug.trim().toLowerCase();
  if (!SLUG_RE.test(slug) || slug.length > 96) {
    throw new StyleCommunityAdminError(
      "invalid_batch_slug",
      400,
      "รหัส batchSlug ต้องเป็นตัวพิมพ์เล็ก a-z, ตัวเลข 0-9 และขีดกลางเท่านั้น",
    );
  }
  const title = input.title.trim();
  if (title.length < 2 || title.length > 120) {
    throw new StyleCommunityAdminError(
      "invalid_batch_title",
      400,
      "ชื่อ Style Batch ต้องยาว 2–120 ตัวอักษร",
    );
  }
  const tagline = typeof input.tagline === "string" && input.tagline.trim()
    ? input.tagline.trim().slice(0, 240)
    : null;

  if (input.id) {
    const updated = await prisma.styleBatch.update({
      where: { id: input.id },
      data: { slug, title, tagline },
      include: { items: { select: { id: true, status: true } } },
    });
    return {
      id: updated.id,
      slug: updated.slug,
      title: updated.title,
      tagline: updated.tagline,
      status: asStatus(updated.status),
      itemCount: updated.items.length,
      draftItemCount: updated.items.filter((i) => i.status === "draft").length,
      publishedItemCount: updated.items.filter((i) => i.status === "published").length,
      publishedAt: updated.publishedAt?.toISOString() ?? null,
      announcedAt: updated.announcedAt?.toISOString() ?? null,
      createdAt: updated.createdAt.toISOString(),
    } satisfies AdminStyleBatchSummary;
  }

  const existingBySlug = await prisma.styleBatch.findUnique({
    where: { slug },
    select: { id: true },
  });
  const saved = existingBySlug
    ? await prisma.styleBatch.update({
        where: { id: existingBySlug.id },
        data: { title, tagline },
        include: { items: { select: { id: true, status: true } } },
      })
    : await prisma.styleBatch.create({
        data: {
          slug,
          title,
          tagline,
          status: "draft",
          createdByUserId: adminUserId,
        },
        include: { items: { select: { id: true, status: true } } },
      });

  return {
    id: saved.id,
    slug: saved.slug,
    title: saved.title,
    tagline: saved.tagline,
    status: asStatus(saved.status),
    itemCount: saved.items.length,
    draftItemCount: saved.items.filter((i) => i.status === "draft").length,
    publishedItemCount: saved.items.filter((i) => i.status === "published").length,
    publishedAt: saved.publishedAt?.toISOString() ?? null,
    announcedAt: saved.announcedAt?.toISOString() ?? null,
    createdAt: saved.createdAt.toISOString(),
  } satisfies AdminStyleBatchSummary;
}

export async function updateAdminStyleItem(
  adminUserId: string,
  itemId: string,
  patch: {
    thaiTitle?: string;
    tagline?: string;
    accessTier?: StyleAccessTier;
    status?: StyleCommunityStatus;
    featured?: boolean;
    sortOrder?: number;
    batchId?: string | null;
    previewVideoUrl?: string | null;
    previewPosterUrl?: string | null;
    internalRefUrl?: string | null;
    internalRefNotes?: string | null;
  },
  now: Date = new Date(),
): Promise<AdminStyleCommunityItemRow> {
  const existing = await prisma.styleCommunityItem.findUnique({
    where: { id: itemId },
  });
  if (!existing) {
    throw new StyleCommunityAdminError("item_not_found", 404, "ไม่พบสไตล์ที่ต้องการแก้ไข");
  }

  const nextTier: StyleAccessTier =
    patch.accessTier === "FREE" || patch.accessTier === "PRO"
      ? patch.accessTier
      : existing.accessTier === "FREE"
        ? "FREE"
        : "PRO";

  if (nextTier === "FREE" && existing.hasExternalProviderCost) {
    throw new StyleCommunityAdminError(
      "free_external_cost_forbidden",
      400,
      "สไตล์ที่ใช้เครดิตภาพ AI หรือ Avatar ภายนอกไม่สามารถตั้งระดับสิทธิ์เป็น FREE ได้ (ADR 0068)",
    );
  }

  if (patch.status !== undefined && !(STYLE_COMMUNITY_STATUSES as readonly string[]).includes(patch.status)) {
    throw new StyleCommunityAdminError("invalid_status", 400, "สถานะสไตล์ไม่ถูกต้อง");
  }

  const nextStatus = patch.status ?? asStatus(existing.status);
  if (nextStatus === "published") {
    let parsedRecipeJson: unknown = null;
    try {
      parsedRecipeJson = JSON.parse(existing.recipeJson);
    } catch {
      parsedRecipeJson = null;
    }
    const recipeCheck = styleCommunityRecipeSchema.safeParse(parsedRecipeJson);
    if (!recipeCheck.success) {
      throw new StyleCommunityAdminError(
        "invalid_recipe",
        400,
        "ไม่สามารถเผยแพร่ได้ เนื่องจากข้อมูลสูตร (recipeJson) ไม่สมบูรณ์",
      );
    }
  }

  let nextPreviewVideoUrl = existing.previewVideoUrl;
  if (patch.previewVideoUrl !== undefined) {
    const trimmed = typeof patch.previewVideoUrl === "string" ? patch.previewVideoUrl.trim() : "";
    if (!trimmed) {
      nextPreviewVideoUrl = null;
    } else if (!isAllowedHeroStylePreviewAssetUrl(trimmed)) {
      throw new StyleCommunityAdminError(
        "invalid_preview_asset_origin",
        400,
        "previewVideoUrl ต้องเป็นไฟล์ที่เรนเดอร์บน HeroAI เท่านั้น (/renders/ หรือ /style-previews/)",
      );
    } else {
      nextPreviewVideoUrl = trimmed;
    }
  }

  let nextPreviewPosterUrl = existing.previewPosterUrl;
  if (patch.previewPosterUrl !== undefined) {
    const trimmed = typeof patch.previewPosterUrl === "string" ? patch.previewPosterUrl.trim() : "";
    if (!trimmed) {
      nextPreviewPosterUrl = null;
    } else if (!isAllowedHeroStylePreviewAssetUrl(trimmed)) {
      throw new StyleCommunityAdminError(
        "invalid_preview_asset_origin",
        400,
        "previewPosterUrl ต้องเป็นไฟล์ภาพบน HeroAI เท่านั้น (/renders/ หรือ /style-previews/)",
      );
    } else {
      nextPreviewPosterUrl = trimmed;
    }
  }

  if (patch.batchId) {
    const batchExists = await prisma.styleBatch.findUnique({
      where: { id: patch.batchId },
      select: { id: true },
    });
    if (!batchExists) {
      throw new StyleCommunityAdminError("batch_not_found", 404, "ไม่พบ Style Batch ที่เลือก");
    }
  }

  const thaiTitle =
    typeof patch.thaiTitle === "string" && patch.thaiTitle.trim()
      ? patch.thaiTitle.trim().slice(0, 120)
      : existing.thaiTitle;
  const tagline =
    typeof patch.tagline === "string" && patch.tagline.trim()
      ? patch.tagline.trim().slice(0, 160)
      : existing.tagline;

  const sortOrder =
    typeof patch.sortOrder === "number" && Number.isInteger(patch.sortOrder)
      ? Math.max(0, Math.min(100_000, patch.sortOrder))
      : existing.sortOrder;

  const updated = await prisma.styleCommunityItem.update({
    where: { id: itemId },
    data: {
      thaiTitle,
      tagline,
      accessTier: nextTier,
      status: nextStatus,
      featured: typeof patch.featured === "boolean" ? patch.featured : existing.featured,
      sortOrder,
      ...(patch.batchId !== undefined ? { batchId: patch.batchId || null } : {}),
      previewVideoUrl: nextPreviewVideoUrl,
      previewPosterUrl: nextPreviewPosterUrl,
      ...(patch.internalRefUrl !== undefined
        ? {
            internalRefUrl:
              typeof patch.internalRefUrl === "string" && patch.internalRefUrl.trim()
                ? patch.internalRefUrl.trim().slice(0, 1000)
                : null,
          }
        : {}),
      ...(patch.internalRefNotes !== undefined
        ? {
            internalRefNotes:
              typeof patch.internalRefNotes === "string" && patch.internalRefNotes.trim()
                ? patch.internalRefNotes.trim().slice(0, 4000)
                : null,
          }
        : {}),
      ...(nextStatus === "published"
        ? {
            publishedAt: existing.publishedAt ?? now,
            publishedByUserId: existing.publishedByUserId ?? adminUserId,
          }
        : {}),
    },
    include: {
      batch: { select: { slug: true, title: true } },
      _count: { select: { bookmarks: true } },
    },
  });

  const detail = toPublicStyleCommunityDetail(updated as RawStyleCommunityRow, {
    includeInternalMeta: true,
  });
  if (!detail) {
    throw new StyleCommunityAdminError("invalid_recipe", 500, "ข้อมูลสูตรสไตล์ไม่สมบูรณ์");
  }

  return {
    ...detail,
    batchId: updated.batchId ?? null,
    bookmarkCount: updated._count.bookmarks,
    hasPreviewVideo: Boolean(updated.previewVideoUrl),
    hasPreviewPoster: Boolean(updated.previewPosterUrl),
  };
}

export async function publishAdminStyleBatch(
  adminUserId: string,
  input: {
    batchId: string;
    announceToMembers?: boolean;
    customSummary?: string | null;
  },
  now: Date = new Date(),
) {
  const batch = await prisma.styleBatch.findUnique({
    where: { id: input.batchId },
    include: { items: true },
  });
  if (!batch) {
    throw new StyleCommunityAdminError("batch_not_found", 404, "ไม่พบ Style Batch ที่ระบุ");
  }
  if (batch.items.length === 0) {
    throw new StyleCommunityAdminError(
      "batch_empty",
      400,
      "ยังไม่มีสไตล์ใน Style Batch นี้ กรุณาเพิ่มรายการก่อนเผยแพร่",
    );
  }

  for (const item of batch.items) {
    if (item.accessTier === "FREE" && item.hasExternalProviderCost) {
      throw new StyleCommunityAdminError(
        "free_external_cost_forbidden",
        400,
        `สไตล์ "${item.thaiTitle}" ใช้ทรัพยากรภายนอกและไม่สามารถเป็น FREE ได้ (ADR 0068)`,
      );
    }
    let parsed: unknown = null;
    try {
      parsed = JSON.parse(item.recipeJson);
    } catch {
      parsed = null;
    }
    if (!styleCommunityRecipeSchema.safeParse(parsed).success) {
      throw new StyleCommunityAdminError(
        "invalid_recipe",
        400,
        `สูตรของ "${item.thaiTitle}" (${item.slug}) ไม่ถูกต้อง จึงยังไม่สามารถเผยแพร่ได้`,
      );
    }
  }

  const announceRequested = input.announceToMembers !== false;
  const draftIds = batch.items.filter((i) => i.status === "draft").map((i) => i.id);

  const txResult = await prisma.$transaction(async (tx) => {
    let publishedDraftCount = 0;
    if (draftIds.length > 0) {
      const updatedItems = await tx.styleCommunityItem.updateMany({
        where: { id: { in: draftIds }, status: "draft" },
        data: {
          status: "published",
          publishedAt: now,
          publishedByUserId: adminUserId,
        },
      });
      publishedDraftCount = updatedItems.count;
    }

    await tx.styleBatch.update({
      where: { id: batch.id },
      data: {
        status: "published",
        publishedAt: batch.publishedAt ?? now,
      },
    });

    let shouldAnnounce = false;
    if (announceRequested && !batch.announcedAt) {
      const claimed = await tx.styleBatch.updateMany({
        where: { id: batch.id, announcedAt: null },
        data: { announcedAt: now },
      });
      shouldAnnounce = claimed.count === 1;
    }

    let createdUpdateId: string | null = null;
    if (shouldAnnounce) {
      const totalCount = batch.items.length;
      const summary =
        typeof input.customSummary === "string" && input.customSummary.trim()
          ? input.customSummary.trim().slice(0, 280)
          : `เพิ่ม ${totalCount} สไตล์ใหม่ในคลังสไตล์ตัดต่อ (${batch.tagline || batch.title}) พร้อมสคริปต์ตัวอย่างและสลับหัวข้อด้วย AI`;
      const updateRow = await tx.productUpdate.create({
        data: {
          version: batch.slug.slice(0, 32),
          title: `คลังสไตล์ตัดต่อชุดใหม่: ${batch.title}`.slice(0, 120),
          summary,
          body: batch.items
            .map((i) => `• ${i.thaiTitle} (${i.accessTier}) — ${i.tagline}`)
            .join("\n")
            .slice(0, 8_000),
          category: "FEATURE",
          importance: "BANNER",
          state: "PUBLISHED",
          isPinned: true,
          targetPath: "/styles",
          ctaLabel: "เปิดดูสไตล์มาใหม่",
          ctaHref: `/styles?modeTab=all_new&batch=${encodeURIComponent(batch.slug)}`,
          publishedAt: now,
        },
        select: { id: true },
      });
      createdUpdateId = updateRow.id;
    }

    return { publishedDraftCount, shouldAnnounce, createdUpdateId };
  });

  let notifiedUsersCount = 0;
  if (txResult.shouldAnnounce) {
    const recipients = await prisma.user.findMany({
      where: { suspended: false },
      select: { id: true },
    });
    const title = `อัปเดตคลังสไตล์ตัดต่อ: ${batch.title}`;
    const body = `เพิ่ม ${batch.items.length} สไตล์ตัดต่อชุดใหม่เข้าคลังแล้ว กดเพื่อดูและลองใช้ทันที`;
    const link = `/styles?modeTab=all_new`;

    for (let i = 0; i < recipients.length; i += NOTIFICATION_CHUNK_SIZE) {
      const chunk = recipients.slice(i, i + NOTIFICATION_CHUNK_SIZE);
      if (chunk.length === 0) continue;
      await prisma.notification.createMany({
        data: chunk.map((u) => ({
          userId: u.id,
          type: "VIDEO_COMPLETED",
          title,
          body,
          link,
        })),
      });
      notifiedUsersCount += chunk.length;
    }
  }

  return {
    ok: true,
    batchId: batch.id,
    batchSlug: batch.slug,
    publishedDraftCount: txResult.publishedDraftCount,
    totalItemsInBatch: batch.items.length,
    announced: txResult.shouldAnnounce,
    productUpdateId: txResult.createdUpdateId,
    notifiedUsersCount,
  };
}

export async function moderateAdminStyleRequest(
  _adminUserId: string,
  requestId: string,
  input: {
    status: StyleRequestStatus;
    fulfilledItemId?: string | null;
  },
  now: Date = new Date(),
) {
  if (!(STYLE_REQUEST_STATUSES as readonly string[]).includes(input.status)) {
    throw new StyleCommunityAdminError("invalid_status", 400, "สถานะคำขอไม่ถูกต้อง");
  }

  const existing = await prisma.styleRequest.findUnique({
    where: { id: requestId },
    include: {
      user: { select: { id: true, name: true, email: true } },
      votes: { select: { userId: true } },
    },
  });
  if (!existing) {
    throw new StyleCommunityAdminError("request_not_found", 404, "ไม่พบคำขอสไตล์ที่ระบุ");
  }

  let fulfilledItem: { id: string; slug: string; thaiTitle: string; status: string } | null = null;
  if (input.status === "published") {
    const targetItemId = input.fulfilledItemId?.trim() || existing.fulfilledItemId;
    if (!targetItemId) {
      throw new StyleCommunityAdminError(
        "fulfilled_item_required",
        400,
        "กรุณาเลือกสไตล์ที่เผยแพร่แล้วสำหรับคำขอนี้ก่อนกดปิดงานและแจ้งเตือนผู้โหวต",
      );
    }
    const candidate = await prisma.styleCommunityItem.findUnique({
      where: { id: targetItemId },
      select: { id: true, slug: true, thaiTitle: true, status: true },
    });
    if (!candidate || candidate.status !== "published") {
      throw new StyleCommunityAdminError(
        "fulfilled_item_unpublished",
        400,
        "สไตล์ที่เลือกยังไม่ถูกเผยแพร่ (ต้องอยู่ในสถานะ published ก่อนแจ้งเตือนผู้โหวต)",
      );
    }
    fulfilledItem = candidate;
  } else if (input.fulfilledItemId !== undefined && input.fulfilledItemId !== null) {
    const candidate = await prisma.styleCommunityItem.findUnique({
      where: { id: input.fulfilledItemId },
      select: { id: true, slug: true, thaiTitle: true, status: true },
    });
    if (!candidate) {
      throw new StyleCommunityAdminError("item_not_found", 404, "ไม่พบสไตล์ที่เลือก");
    }
    fulfilledItem = candidate;
  }

  const { updated, shouldNotifyVoters } = await prisma.$transaction(async (tx) => {
    const nextRow = await tx.styleRequest.update({
      where: { id: requestId },
      data: {
        status: input.status,
        ...(fulfilledItem
          ? {
              fulfilledItemId: fulfilledItem.id,
              ...(input.status === "published"
                ? { fulfilledAt: existing.fulfilledAt ?? now }
                : {}),
            }
          : input.fulfilledItemId === null
            ? { fulfilledItemId: null, fulfilledAt: null }
            : {}),
      },
      include: {
        user: { select: { name: true, email: true } },
        fulfilledItem: {
          select: { id: true, slug: true, thaiTitle: true, status: true },
        },
      },
    });

    let notifyClaimed = false;
    if (input.status === "published" && fulfilledItem && !existing.votersNotifiedAt) {
      const claimed = await tx.styleRequest.updateMany({
        where: { id: requestId, votersNotifiedAt: null },
        data: { votersNotifiedAt: now },
      });
      notifyClaimed = claimed.count === 1;
    }

    return { updated: nextRow, shouldNotifyVoters: notifyClaimed };
  });

  let notifiedVoterCount = 0;
  if (shouldNotifyVoters && fulfilledItem) {
    const recipientIds = Array.from(
      new Set([existing.userId, ...existing.votes.map((v) => v.userId)]),
    );
    const link = `/styles/${encodeURIComponent(fulfilledItem.slug)}`;
    const title = "สไตล์ที่คุณโหวตพร้อมใช้งานแล้ว!";
    const body = `สไตล์ "${fulfilledItem.thaiTitle}" เปิดให้ใช้งานในคลังสไตล์ตัดต่อแล้ว (จากคำขอ: ${existing.title})`;

    for (const recipientId of recipientIds) {
      await createNotification({
        userId: recipientId,
        type: "VIDEO_COMPLETED",
        title,
        body,
        link,
      });
      notifiedVoterCount += 1;
    }
  }

  const refreshed = await prisma.styleRequest.findUniqueOrThrow({
    where: { id: updated.id },
    include: {
      user: { select: { name: true, email: true } },
      fulfilledItem: {
        select: { id: true, slug: true, thaiTitle: true, status: true },
      },
    },
  });

  return {
    ok: true,
    notifiedVoterCount,
    request: {
      id: refreshed.id,
      title: refreshed.title,
      description: refreshed.description ?? null,
      referenceUrl: refreshed.referenceUrl ?? null,
      desiredKind: asKind(refreshed.desiredKind),
      status: asRequestStatus(refreshed.status),
      voteCount: refreshed.voteCount,
      authorName: refreshed.user.name ?? null,
      authorEmail: refreshed.user.email ?? null,
      fulfilledItemId: refreshed.fulfilledItemId ?? null,
      fulfilledStyle: refreshed.fulfilledItem
        ? {
            id: refreshed.fulfilledItem.id,
            slug: refreshed.fulfilledItem.slug,
            thaiTitle: refreshed.fulfilledItem.thaiTitle,
            status: asStatus(refreshed.fulfilledItem.status),
          }
        : null,
      fulfilledAt: refreshed.fulfilledAt?.toISOString() ?? null,
      votersNotifiedAt: refreshed.votersNotifiedAt?.toISOString() ?? null,
      createdAt: refreshed.createdAt.toISOString(),
    } satisfies AdminStyleRequestSummary,
  };
}
