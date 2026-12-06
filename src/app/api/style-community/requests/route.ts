import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/clerk-auth";
import { resolveOptionalStyleViewerUserId } from "@/lib/style-community-http.server";
import {
  createStyleRequest,
  listPublicStyleRequests,
  StyleCommunityRetentionError,
} from "@/lib/style-community-retention.server";

export async function GET(req: Request) {
  try {
    const url = new URL(req.url);
    const statusRaw = url.searchParams.get("status");
    const status =
      statusRaw === "open" || statusRaw === "published" ? statusRaw : "all";
    const userId = await resolveOptionalStyleViewerUserId();

    const requests = await listPublicStyleRequests({ userId, status });
    return NextResponse.json({ requests });
  } catch (error) {
    console.error("[api/style-community/requests] GET error:", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    const authUser = await getCurrentUser().catch(() => null);
    if (!authUser) {
      return NextResponse.json(
        { error: "login_required", message: "กรุณาเข้าสู่ระบบก่อนส่งคำขอสไตล์" },
        { status: 401 },
      );
    }
    if (authUser.suspended) {
      return NextResponse.json(
        { error: "account_suspended", message: "บัญชีนี้ถูกระงับการใช้งานชั่วคราว" },
        { status: 403 },
      );
    }

    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const title = typeof body.title === "string" ? body.title : "";
    const description =
      typeof body.description === "string" ? body.description : null;
    const referenceUrl =
      typeof body.referenceUrl === "string" ? body.referenceUrl : null;
    const desiredKind =
      body.desiredKind === "motion_insert" ? "motion_insert" : "clip_style";

    const requestItem = await createStyleRequest({
      userId: authUser.id,
      title,
      description,
      referenceUrl,
      desiredKind,
    });

    return NextResponse.json({ ok: true, request: requestItem }, { status: 201 });
  } catch (error) {
    if (error instanceof StyleCommunityRetentionError) {
      return NextResponse.json(
        { error: error.code, message: error.message },
        { status: error.status },
      );
    }
    console.error("[api/style-community/requests] POST error:", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}
