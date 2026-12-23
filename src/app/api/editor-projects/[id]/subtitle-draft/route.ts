import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/clerk-auth";
import { WEB_SUBTITLE_DRAFT_MAX_BYTES, saveWebSubtitleDraft } from "@/lib/web-subtitle-draft.server";

/** The request body as text, or null once it passes the limit (nothing more is read then). */
async function readBody(req: Request): Promise<string | null> {
  if (Number(req.headers.get("content-length")) > WEB_SUBTITLE_DRAFT_MAX_BYTES) return null;
  if (!req.body) return "";
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  const reader = req.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return Buffer.concat(chunks).toString("utf8");
    bytes += value.byteLength;
    if (bytes > WEB_SUBTITLE_DRAFT_MAX_BYTES) {
      await reader.cancel().catch(() => {});
      return null;
    }
    chunks.push(value);
  }
}

/** Save the web editor's subtitle edits in the project's Pending Edit Draft (ADR 0064). */
export async function PUT(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const user = await getCurrentUser();
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const { id } = await ctx.params;
    const raw = await readBody(req);
    if (raw === null) return NextResponse.json({ error: "draft_too_large" }, { status: 413 });
    let body: unknown = null;
    try {
      body = JSON.parse(raw);
    } catch {
      // Not JSON: refused as invalid_draft below.
    }
    const result = await saveWebSubtitleDraft(user.id, id, body);
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
    return NextResponse.json(result);
  } catch (error) {
    console.error("[api/editor-projects/:id/subtitle-draft] put error:", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}
