import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/clerk-auth";
import { getAdminStyleCommunityOverview } from "@/lib/style-community-admin.server";

export async function GET() {
  try {
    const authUser = await getCurrentUser();
    if (!authUser) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    if (authUser.role !== "ADMIN") return NextResponse.json({ error: "Forbidden" }, { status: 403 });

    const overview = await getAdminStyleCommunityOverview();
    return NextResponse.json(overview);
  } catch (error) {
    console.error("[api/admin/styles] GET error:", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}
