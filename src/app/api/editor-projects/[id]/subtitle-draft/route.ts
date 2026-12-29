import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/clerk-auth";
import { readDraftBody, saveWebSubtitleDraft } from "@/lib/web-subtitle-draft.server";

/** Save the web editor's edits (words, pictures, and over an agent's draft also headline, logo and
 *  music) in the project's Pending Edit Draft (ADR 0064). */
export async function PUT(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const user = await getCurrentUser();
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const { id } = await ctx.params;
    const raw = await readDraftBody(req);
    if (raw === null) return NextResponse.json({ error: "draft_too_large" }, { status: 413 });
    let body: unknown = null;
    try {
      body = JSON.parse(raw);
    } catch {
      // Not JSON: refused as invalid_draft below.
    }
    const result = await saveWebSubtitleDraft(user.id, id, body);
    if (!result.ok) return NextResponse.json({ error: result.error, ...(result.message ? { message: result.message } : {}) }, { status: result.status });
    return NextResponse.json(result);
  } catch (error) {
    console.error("[api/editor-projects/:id/subtitle-draft] put error:", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}
