import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/clerk-auth";
import { apiError } from "@/lib/api-error";
import { readMcpConnection } from "@/lib/mcp/connection.server";
import { canSeeNewLook } from "@/lib/studio-look.server";

/** For the page `/mcp` of the new look: is Claude connected. Read only, and only rows of the person who asks. */
export async function GET() {
  try {
    const user = await getCurrentUser();
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    if (!canSeeNewLook(user)) return NextResponse.json({ error: "not_found" }, { status: 404 });
    if (user.suspended) return NextResponse.json({ error: "account_suspended" }, { status: 403 });
    return NextResponse.json(await readMcpConnection(user.id), { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    return apiError({ route: "GET /api/mcp-connection", error });
  }
}
