import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/clerk-auth";
import {
  STYLE_REQUEST_STATUSES,
  type StyleRequestStatus,
} from "@/lib/style-community-contract";
import {
  moderateAdminStyleRequest,
  StyleCommunityAdminError,
} from "@/lib/style-community-admin.server";

export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const authUser = await getCurrentUser();
    if (!authUser) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    if (authUser.role !== "ADMIN") return NextResponse.json({ error: "Forbidden" }, { status: 403 });

    const { id } = await ctx.params;
    const requestId = id?.trim();
    if (!requestId) {
      return NextResponse.json(
        { error: "invalid_id", message: "ไม่พบรหัสคำขอ" },
        { status: 400 },
      );
    }

    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const status =
      typeof body.status === "string" && (STYLE_REQUEST_STATUSES as readonly string[]).includes(body.status)
        ? (body.status as StyleRequestStatus)
        : null;
    if (!status) {
      return NextResponse.json(
        { error: "invalid_status", message: "สถานะคำขอไม่ถูกต้อง" },
        { status: 400 },
      );
    }

    const result = await moderateAdminStyleRequest(authUser.id, requestId, {
      status,
      ...(body.fulfilledItemId !== undefined
        ? {
            fulfilledItemId:
              typeof body.fulfilledItemId === "string" && body.fulfilledItemId.trim()
                ? body.fulfilledItemId.trim()
                : null,
          }
        : {}),
    });

    return NextResponse.json(result);
  } catch (error) {
    if (error instanceof StyleCommunityAdminError) {
      return NextResponse.json(
        { error: error.code, message: error.message },
        { status: error.status },
      );
    }
    console.error("[api/admin/styles/requests/[id]] PATCH error:", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}
