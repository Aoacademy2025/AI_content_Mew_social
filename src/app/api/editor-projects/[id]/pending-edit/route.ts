import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/clerk-auth";
import { firstPicturesForWeb } from "@/lib/pending-broll-media.server";
import { discardWebPendingEdit, readDraftBody } from "@/lib/web-subtitle-draft.server";

type Context = { params: Promise<{ id: string }> };

/** The first picture of every window, for "back to the first picture" on the clip pages. */
export async function GET(req: Request, ctx: Context) {
  try {
    const user = await getCurrentUser();
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    const { id } = await ctx.params;
    const answer = await firstPicturesForWeb(user.id, id, new URL(req.url).searchParams.get("movement") === "1");
    if (!answer) return NextResponse.json({ error: "not_found" }, { status: 404 });
    return NextResponse.json(answer);
  } catch (error) {
    console.error("[api/editor-projects/:id/pending-edit] get error:", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}

/** Throw an agent's changes away: the clip as it was before the agent (ADR 0064 amendment). */
export async function DELETE(req: Request, ctx: Context) {
  try {
    const user = await getCurrentUser();
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    const { id } = await ctx.params;
    let body: unknown = null;
    try {
      body = JSON.parse(await readDraftBody(req) ?? "null");
    } catch {
      // Not JSON: refused as invalid_request below.
    }
    const result = await discardWebPendingEdit(user.id, id, body);
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
    return NextResponse.json(result);
  } catch (error) {
    console.error("[api/editor-projects/:id/pending-edit] delete error:", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}
