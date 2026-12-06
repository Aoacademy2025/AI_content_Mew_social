import { NextResponse } from "next/server";
import { getStyleCommunityDetail } from "@/lib/style-community.server";
import {
  resolveOptionalStyleViewerUserId,
  toPublicStyleViewerInfo,
} from "@/lib/style-community-http.server";

export async function GET(_req: Request, ctx: { params: Promise<{ slug: string }> }) {
  try {
    const { slug } = await ctx.params;
    const trimmed = slug?.trim();
    if (!trimmed) {
      return NextResponse.json({ error: "not_found" }, { status: 404 });
    }

    const userId = await resolveOptionalStyleViewerUserId();
    const { item, constituents, viewer } = await getStyleCommunityDetail({
      slug: trimmed,
      userId,
    });

    if (!item) {
      return NextResponse.json({ error: "not_found" }, { status: 404 });
    }

    return NextResponse.json({
      item,
      constituents,
      viewer: toPublicStyleViewerInfo(viewer),
    });
  } catch (error) {
    console.error("[api/style-community/items/[slug]] GET error:", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}
