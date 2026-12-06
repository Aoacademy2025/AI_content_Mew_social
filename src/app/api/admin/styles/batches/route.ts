import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/clerk-auth";
import {
  publishAdminStyleBatch,
  StyleCommunityAdminError,
  upsertAdminStyleBatch,
} from "@/lib/style-community-admin.server";

export async function POST(req: Request) {
  try {
    const authUser = await getCurrentUser();
    if (!authUser) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    if (authUser.role !== "ADMIN") return NextResponse.json({ error: "Forbidden" }, { status: 403 });

    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    if (body.action === "publish") {
      const batchId = typeof body.batchId === "string" ? body.batchId.trim() : "";
      if (!batchId) {
        return NextResponse.json(
          { error: "invalid_batch", message: "กรุณาระบุ batchId ที่ต้องการเผยแพร่" },
          { status: 400 },
        );
      }
      const published = await publishAdminStyleBatch(authUser.id, {
        batchId,
        announceToMembers: body.announceToMembers !== false,
        customSummary:
          typeof body.customSummary === "string" ? body.customSummary : null,
      });
      return NextResponse.json(published);
    }

    const batch = await upsertAdminStyleBatch(authUser.id, {
      id: typeof body.id === "string" && body.id.trim() ? body.id.trim() : null,
      slug: typeof body.slug === "string" ? body.slug : "",
      title: typeof body.title === "string" ? body.title : "",
      tagline: typeof body.tagline === "string" ? body.tagline : null,
    });
    return NextResponse.json({ ok: true, batch }, { status: body.id ? 200 : 201 });
  } catch (error) {
    if (error instanceof StyleCommunityAdminError) {
      return NextResponse.json(
        { error: error.code, message: error.message },
        { status: error.status },
      );
    }
    console.error("[api/admin/styles/batches] POST error:", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}
