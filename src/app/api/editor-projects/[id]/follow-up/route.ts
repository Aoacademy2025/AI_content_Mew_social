import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/clerk-auth";
import { createEditorFollowUp } from "@/lib/editor-follow-up.server";

export async function POST(_req: Request, context: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  try {
    const { id } = await context.params;
    const result = await createEditorFollowUp(user.id, id);
    if (!result) return NextResponse.json({ error: "not_found" }, { status: 404 });
    return NextResponse.json(result, { status: 201 });
  } catch {
    console.error("[editor-follow-up] create failed");
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}
