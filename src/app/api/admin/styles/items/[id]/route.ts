import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/clerk-auth";
import {
  STYLE_ACCESS_TIERS,
  STYLE_COMMUNITY_STATUSES,
  type StyleAccessTier,
  type StyleCommunityStatus,
} from "@/lib/style-community-contract";
import {
  StyleCommunityAdminError,
  updateAdminStyleItem,
} from "@/lib/style-community-admin.server";

export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const authUser = await getCurrentUser();
    if (!authUser) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    if (authUser.role !== "ADMIN") return NextResponse.json({ error: "Forbidden" }, { status: 403 });

    const { id } = await ctx.params;
    const itemId = id?.trim();
    if (!itemId) {
      return NextResponse.json(
        { error: "invalid_id", message: "ไม่พบรหัสสไตล์" },
        { status: 400 },
      );
    }

    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const accessTier =
      typeof body.accessTier === "string" && (STYLE_ACCESS_TIERS as readonly string[]).includes(body.accessTier)
        ? (body.accessTier as StyleAccessTier)
        : undefined;
    const status =
      typeof body.status === "string" && (STYLE_COMMUNITY_STATUSES as readonly string[]).includes(body.status)
        ? (body.status as StyleCommunityStatus)
        : undefined;

    if (body.accessTier !== undefined && !accessTier) {
      return NextResponse.json(
        { error: "invalid_access_tier", message: "accessTier ต้องเป็น FREE หรือ PRO" },
        { status: 400 },
      );
    }
    if (body.status !== undefined && !status) {
      return NextResponse.json(
        { error: "invalid_status", message: "status ต้องเป็น draft, published หรือ archived" },
        { status: 400 },
      );
    }

    const item = await updateAdminStyleItem(authUser.id, itemId, {
      ...(typeof body.thaiTitle === "string" ? { thaiTitle: body.thaiTitle } : {}),
      ...(typeof body.tagline === "string" ? { tagline: body.tagline } : {}),
      ...(accessTier ? { accessTier } : {}),
      ...(status ? { status } : {}),
      ...(typeof body.featured === "boolean" ? { featured: body.featured } : {}),
      ...(typeof body.sortOrder === "number" ? { sortOrder: body.sortOrder } : {}),
      ...(body.batchId !== undefined
        ? { batchId: typeof body.batchId === "string" && body.batchId.trim() ? body.batchId.trim() : null }
        : {}),
      ...(body.previewVideoUrl !== undefined
        ? { previewVideoUrl: typeof body.previewVideoUrl === "string" ? body.previewVideoUrl : null }
        : {}),
      ...(body.previewPosterUrl !== undefined
        ? { previewPosterUrl: typeof body.previewPosterUrl === "string" ? body.previewPosterUrl : null }
        : {}),
      ...(body.internalRefUrl !== undefined
        ? { internalRefUrl: typeof body.internalRefUrl === "string" ? body.internalRefUrl : null }
        : {}),
      ...(body.internalRefNotes !== undefined
        ? { internalRefNotes: typeof body.internalRefNotes === "string" ? body.internalRefNotes : null }
        : {}),
    });

    return NextResponse.json({ ok: true, item });
  } catch (error) {
    if (error instanceof StyleCommunityAdminError) {
      return NextResponse.json(
        { error: error.code, message: error.message },
        { status: error.status },
      );
    }
    console.error("[api/admin/styles/items/[id]] PATCH error:", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}
