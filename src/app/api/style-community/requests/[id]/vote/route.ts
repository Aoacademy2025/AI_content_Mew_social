import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/clerk-auth";
import {
  StyleCommunityRetentionError,
  toggleStyleRequestVote,
} from "@/lib/style-community-retention.server";

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const authUser = await getCurrentUser().catch(() => null);
    if (!authUser) {
      return NextResponse.json(
        { error: "login_required", message: "กรุณาเข้าสู่ระบบก่อนโหวตสไตล์" },
        { status: 401 },
      );
    }
    if (authUser.suspended) {
      return NextResponse.json(
        { error: "account_suspended", message: "บัญชีนี้ถูกระงับการใช้งานชั่วคราว" },
        { status: 403 },
      );
    }

    const { id } = await ctx.params;
    const requestId = id?.trim();
    if (!requestId) {
      return NextResponse.json(
        { error: "invalid_request", message: "ไม่พบคำขอสไตล์" },
        { status: 400 },
      );
    }

    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const result = await toggleStyleRequestVote({
      userId: authUser.id,
      requestId,
      voted: typeof body.voted === "boolean" ? body.voted : undefined,
    });

    return NextResponse.json(result);
  } catch (error) {
    if (error instanceof StyleCommunityRetentionError) {
      return NextResponse.json(
        { error: error.code, message: error.message },
        { status: error.status },
      );
    }
    console.error("[api/style-community/requests/[id]/vote] POST error:", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}
