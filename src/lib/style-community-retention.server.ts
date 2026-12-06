import "server-only";

import { prisma } from "@/lib/prisma";
import { evaluateStyleCommunityItemAccess } from "@/lib/style-community-access";
import { resolveStyleCommunityViewerContext } from "@/lib/style-community-access.server";
import {
  STYLE_COMMUNITY_KINDS,
  STYLE_REQUEST_STATUSES,
  type PublicStyleRequestSummary,
  type StyleAccessTier,
  type StyleCommunityKind,
  type StyleRequestStatus,
} from "@/lib/style-community-contract";
import {
  ensureFoundingStyleCommunitySeeded,
  StyleCommunityAccessError,
} from "@/lib/style-community.server";

/**
 * Member Retention Loops for คลังสไตล์ตัดต่อ (Wave 4):
 *   - Bookmarks (`สไตล์ที่เซฟไว้`)
 *   - Community Style Requests & Voting (`ขอสไตล์ใหม่ & โหวต`)
 * Strictly strips private fields (`referenceUrl`, `userId`, `email`) from public payloads.
 */

const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_REQUESTS_PER_24H = 5;

export class StyleCommunityRetentionError extends Error {
  code: string;
  status: number;

  constructor(code: string, status: number, message: string) {
    super(message);
    this.name = "StyleCommunityRetentionError";
    this.code = code;
    this.status = status;
  }
}

function asKind(value: string): StyleCommunityKind {
  return (STYLE_COMMUNITY_KINDS as readonly string[]).includes(value)
    ? (value as StyleCommunityKind)
    : "clip_style";
}

function asRequestStatus(value: string): StyleRequestStatus {
  return (STYLE_REQUEST_STATUSES as readonly string[]).includes(value)
    ? (value as StyleRequestStatus)
    : "pending";
}

function asTier(value: string | undefined): StyleAccessTier {
  return value === "FREE" ? "FREE" : "PRO";
}

function formatAuthorDisplayName(name: string | null | undefined): string {
  const cleaned = name?.trim();
  if (!cleaned) return "สมาชิก Studio";
  const firstToken = cleaned.split(/\s+/)[0]?.trim() || cleaned;
  return firstToken.slice(0, 32);
}

type RequestRowWithRelations = {
  id: string;
  title: string;
  description: string | null;
  desiredKind: string;
  status: string;
  voteCount: number;
  fulfilledAt: Date | null;
  createdAt: Date;
  user: { name: string | null };
  fulfilledItem: {
    slug: string;
    thaiTitle: string;
    accessTier: string;
    status: string;
  } | null;
};

function toPublicRequestSummary(
  row: RequestRowWithRelations,
  votedByMe: boolean,
): PublicStyleRequestSummary {
  const publishedFulfillment =
    row.fulfilledItem && row.fulfilledItem.status === "published"
      ? {
          slug: row.fulfilledItem.slug,
          thaiTitle: row.fulfilledItem.thaiTitle,
          accessTier: asTier(row.fulfilledItem.accessTier),
        }
      : null;

  return {
    id: row.id,
    title: row.title,
    description: row.description ?? null,
    desiredKind: asKind(row.desiredKind),
    status: asRequestStatus(row.status),
    voteCount: row.voteCount,
    votedByMe,
    authorDisplayName: formatAuthorDisplayName(row.user.name),
    fulfilledStyle: publishedFulfillment,
    fulfilledAt: row.fulfilledAt ? row.fulfilledAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
  };
}

export async function toggleStyleCommunityBookmark(input: {
  userId: string;
  slug: string;
  bookmarked?: boolean;
  now?: Date;
}): Promise<{ ok: true; slug: string; bookmarked: boolean }> {
  const now = input.now ?? new Date();
  await ensureFoundingStyleCommunitySeeded(prisma, now);

  const cleanSlug = input.slug.trim();
  if (!cleanSlug) {
    throw new StyleCommunityAccessError(
      "item_unavailable",
      400,
      "กรุณาระบุสไตล์ที่ต้องการบันทึก",
    );
  }

  const [viewer, row] = await Promise.all([
    resolveStyleCommunityViewerContext(input.userId, now),
    prisma.styleCommunityItem.findUnique({
      where: { slug: cleanSlug },
      select: {
        id: true,
        slug: true,
        status: true,
        accessTier: true,
        hasExternalProviderCost: true,
      },
    }),
  ]);

  if (!viewer || viewer.suspended) {
    throw new StyleCommunityAccessError(
      viewer?.suspended ? "account_suspended" : "login_required",
      viewer?.suspended ? 403 : 401,
      viewer?.suspended
        ? "บัญชีนี้ถูกระงับการใช้งานชั่วคราว"
        : "กรุณาเข้าสู่ระบบก่อนบันทึกสไตล์",
    );
  }

  if (!row) {
    throw new StyleCommunityAccessError(
      "item_unavailable",
      404,
      "ไม่พบสไตล์ที่ต้องการบันทึก",
    );
  }

  const access = evaluateStyleCommunityItemAccess({
    item: {
      status: row.status,
      accessTier: asTier(row.accessTier),
      hasExternalProviderCost: row.hasExternalProviderCost,
    },
    viewer,
  });

  if (!access.canBrowse) {
    throw new StyleCommunityAccessError(
      "item_unavailable",
      404,
      "ไม่พบสไตล์ที่ต้องการบันทึก",
    );
  }

  const existing = await prisma.styleBookmark.findUnique({
    where: { userId_itemId: { userId: input.userId, itemId: row.id } },
    select: { id: true },
  });

  const nextBookmarked =
    typeof input.bookmarked === "boolean" ? input.bookmarked : !existing;

  if (nextBookmarked) {
    if (!existing) {
      await prisma.styleBookmark.upsert({
        where: { userId_itemId: { userId: input.userId, itemId: row.id } },
        update: {},
        create: { userId: input.userId, itemId: row.id },
      });
    }
  } else if (existing) {
    await prisma.styleBookmark.deleteMany({
      where: { userId: input.userId, itemId: row.id },
    });
  }

  return { ok: true, slug: row.slug, bookmarked: nextBookmarked };
}

export async function listPublicStyleRequests(input: {
  userId?: string | null;
  status?: "open" | "published" | "all";
  limit?: number;
} = {}): Promise<PublicStyleRequestSummary[]> {
  const limit = Math.max(1, Math.min(60, Math.floor(input.limit ?? 30)));
  const statusFilter = input.status ?? "all";

  const where =
    statusFilter === "published"
      ? { status: "published" }
      : statusFilter === "open"
        ? { status: { in: ["pending", "in_progress"] } }
        : { status: { not: "declined" } };

  const rows = await prisma.styleRequest.findMany({
    where,
    select: {
      id: true,
      title: true,
      description: true,
      desiredKind: true,
      status: true,
      voteCount: true,
      fulfilledAt: true,
      createdAt: true,
      user: { select: { name: true } },
      fulfilledItem: {
        select: {
          slug: true,
          thaiTitle: true,
          accessTier: true,
          status: true,
        },
      },
    },
    orderBy: [{ voteCount: "desc" }, { createdAt: "desc" }],
    take: limit,
  });

  const requestIds = rows.map((row) => row.id);
  const votedRows =
    input.userId && requestIds.length > 0
      ? await prisma.styleRequestVote.findMany({
          where: { userId: input.userId, requestId: { in: requestIds } },
          select: { requestId: true },
        })
      : [];
  const votedSet = new Set(votedRows.map((entry) => entry.requestId));

  const summaries = rows.map((row) => toPublicRequestSummary(row, votedSet.has(row.id)));

  // Keep open / in_progress requests above already-published fulfilled items while preserving vote rank.
  const rankBucket = (status: StyleRequestStatus) =>
    status === "in_progress" ? 0 : status === "pending" ? 1 : 2;
  summaries.sort((left, right) => {
    const bucketDiff = rankBucket(left.status) - rankBucket(right.status);
    if (bucketDiff !== 0) return bucketDiff;
    if (right.voteCount !== left.voteCount) return right.voteCount - left.voteCount;
    return new Date(right.createdAt).getTime() - new Date(left.createdAt).getTime();
  });

  return summaries;
}

export async function createStyleRequest(input: {
  userId: string;
  title: string;
  description?: string | null;
  referenceUrl?: string | null;
  desiredKind?: StyleCommunityKind;
  now?: Date;
}): Promise<PublicStyleRequestSummary> {
  const now = input.now ?? new Date();
  const title = input.title.trim();
  if (title.length < 3 || title.length > 120) {
    throw new StyleCommunityRetentionError(
      "invalid_input",
      400,
      "กรุณาระบุชื่อสไตล์ที่อยากได้ 3–120 ตัวอักษร",
    );
  }

  const descriptionRaw = typeof input.description === "string" ? input.description.trim() : "";
  if (descriptionRaw.length > 600) {
    throw new StyleCommunityRetentionError(
      "invalid_input",
      400,
      "คำอธิบายเพิ่มเติมต้องไม่เกิน 600 ตัวอักษร",
    );
  }

  const refRaw = typeof input.referenceUrl === "string" ? input.referenceUrl.trim() : "";
  let cleanReferenceUrl: string | null = null;
  if (refRaw) {
    if (refRaw.length > 500) {
      throw new StyleCommunityRetentionError(
        "invalid_input",
        400,
        "ลิงก์ตัวอย่างยาวเกิน 500 ตัวอักษร",
      );
    }
    let parsed: URL;
    try {
      parsed = new URL(refRaw);
    } catch {
      throw new StyleCommunityRetentionError(
        "invalid_input",
        400,
        "ลิงก์ตัวอย่างต้องขึ้นต้นด้วย https://",
      );
    }
    if (parsed.protocol !== "https:") {
      throw new StyleCommunityRetentionError(
        "invalid_input",
        400,
        "ลิงก์ตัวอย่างต้องขึ้นต้นด้วย https:// เท่านั้น",
      );
    }
    cleanReferenceUrl = parsed.toString();
  }

  const desiredKind: StyleCommunityKind =
    input.desiredKind === "motion_insert" ? "motion_insert" : "clip_style";

  const since = new Date(now.getTime() - DAY_MS);
  const recentCount = await prisma.styleRequest.count({
    where: {
      userId: input.userId,
      createdAt: { gte: since },
    },
  });
  if (recentCount >= MAX_REQUESTS_PER_24H) {
    throw new StyleCommunityRetentionError(
      "rate_limited",
      429,
      `คุณส่งคำขอสไตล์ครบ ${MAX_REQUESTS_PER_24H} รายการใน 24 ชั่วโมงแล้ว — พรุ่งนี้ลองส่งใหม่ได้นะครับ`,
    );
  }

  const created = await prisma.$transaction(async (tx) => {
    const reqRow = await tx.styleRequest.create({
      data: {
        userId: input.userId,
        title,
        description: descriptionRaw || null,
        referenceUrl: cleanReferenceUrl,
        desiredKind,
        status: "pending",
        voteCount: 1,
      },
      select: {
        id: true,
        title: true,
        description: true,
        desiredKind: true,
        status: true,
        voteCount: true,
        fulfilledAt: true,
        createdAt: true,
        user: { select: { name: true } },
        fulfilledItem: {
          select: {
            slug: true,
            thaiTitle: true,
            accessTier: true,
            status: true,
          },
        },
      },
    });

    await tx.styleRequestVote.create({
      data: {
        requestId: reqRow.id,
        userId: input.userId,
      },
    });

    return reqRow;
  });

  return toPublicRequestSummary(created, true);
}

export async function toggleStyleRequestVote(input: {
  userId: string;
  requestId: string;
  voted?: boolean;
}): Promise<{ ok: true; requestId: string; voted: boolean; voteCount: number }> {
  const existingReq = await prisma.styleRequest.findUnique({
    where: { id: input.requestId },
    select: { id: true, status: true },
  });
  if (!existingReq) {
    throw new StyleCommunityRetentionError(
      "request_not_found",
      404,
      "ไม่พบคำขอสไตล์ที่ระบุ",
    );
  }
  if (existingReq.status === "published" || existingReq.status === "declined") {
    throw new StyleCommunityRetentionError(
      "request_closed",
      400,
      "คำขอนี้ปิดโหวตแล้ว",
    );
  }

  return prisma.$transaction(async (tx) => {
    const existingVote = await tx.styleRequestVote.findUnique({
      where: {
        requestId_userId: { requestId: existingReq.id, userId: input.userId },
      },
      select: { id: true },
    });

    const nextVoted =
      typeof input.voted === "boolean" ? input.voted : !existingVote;

    if (nextVoted && !existingVote) {
      await tx.styleRequestVote.create({
        data: { requestId: existingReq.id, userId: input.userId },
      });
    } else if (!nextVoted && existingVote) {
      await tx.styleRequestVote.deleteMany({
        where: { requestId: existingReq.id, userId: input.userId },
      });
    }

    const voteCount = await tx.styleRequestVote.count({
      where: { requestId: existingReq.id },
    });

    await tx.styleRequest.update({
      where: { id: existingReq.id },
      data: { voteCount },
    });

    return {
      ok: true,
      requestId: existingReq.id,
      voted: nextVoted,
      voteCount,
    };
  });
}
