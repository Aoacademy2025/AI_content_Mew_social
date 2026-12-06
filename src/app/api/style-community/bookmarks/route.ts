import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/clerk-auth";
import { StyleCommunityAccessError } from "@/lib/style-community.server";
import { toggleStyleCommunityBookmark } from "@/lib/style-community-retention.server";

export async function POST(req: Request) {
  try {
    const authUser = await getCurrentUser().catch(() => null);
    if (!authUser) {
      return NextResponse.json(
        { error: "login_required", message: "กรุณาเข้าสู่ระบบก่อนบันทึกสไตล์" },
        { status: 401 },
      );
    }

    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const slug = typeof body.slug === "string" ? body.slug.trim() : "";
    if (!slug) {
      return NextResponse.json(
        { error: "invalid_slug", message: "กรุณาระบุสไตล์ที่ต้องการบันทึก" },
        { status: 400 },
      );
    }

    const result = await toggleStyleCommunityBookmark({
      userId: authUser.id,
      slug,
      bookmarked: typeof body.bookmarked === "boolean" ? body.bookmarked : undefined,
    });

    return NextResponse.json(result);
  } catch (error) {
    if (error instanceof StyleCommunityAccessError) {
      return NextResponse.json(
        { error: error.code, message: error.message },
        { status: error.status },
      );
    }
    console.error("[api/style-community/bookmarks] POST error:", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}
