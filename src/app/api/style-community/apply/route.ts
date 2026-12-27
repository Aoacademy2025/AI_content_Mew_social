import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/clerk-auth";
import { recordStyleApplied } from "@/lib/style-applied-telemetry.server";
import { applyStyleCommunityItemToProject, openStyleToApply, StyleCommunityAccessError } from "@/lib/style-community.server";
import { canSeeNewLook } from "@/lib/studio-look.server";
import { savedClipCaptions, takeSavedCaptionsToCurrentLook } from "@/lib/web-subtitle-draft.server";

export async function POST(req: Request) {
  let slug = "";
  try {
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    slug = typeof body.slug === "string" ? body.slug.trim() : "";
    if (!slug) {
      return NextResponse.json(
        { error: "invalid_slug", message: "กรุณาระบุสไตล์ที่ต้องการใช้งาน" },
        { status: 400 },
      );
    }

    const user = await getCurrentUser().catch(() => null);
    // Create makes its own project once, at preparation. Never make an empty editor
    // project or record an application just because the user previewed the style.
    if (body.target === "create" && !body.projectId && user && canSeeNewLook(user)) {
      const style = await openStyleToApply({
        userId: user.id, slug, useBrandColorsOverride: body.useBrandColorsOverride === true, now: new Date(),
      });
      const { recipe } = style.snapshot;
      if (style.detail.status === "published" && recipe.kind === "clip_style" && recipe.presentationMode === "faceless") {
        const tile = `${style.snapshot.useBrandColorsOverride ? "brand" : "catalog"}:${style.detail.slug}`;
        return NextResponse.json({ ok: true, redirectUrl: `/dashboard?style=${encodeURIComponent(tile)}` });
      }
    }
    const projectId = typeof body.projectId === "string" && body.projectId.trim() ? body.projectId.trim() : null;
    const result = await applyStyleCommunityItemToProject({
      userId: user?.id ?? null,
      slug,
      projectId,
      clipCaptions: user && projectId ? (await savedClipCaptions(user.id, projectId))?.saved.subtitleConfig : null,
      targetWindowIndex: typeof body.targetWindowIndex === "number" ? body.targetWindowIndex : undefined,
      useBrandColorsOverride:
        typeof body.useBrandColorsOverride === "boolean" ? body.useBrandColorsOverride : undefined,
      replaceScriptWithStarter:
        typeof body.replaceScriptWithStarter === "boolean" ? body.replaceScriptWithStarter : undefined,
    });

    const { recipe } = result.snapshot;
    if (!result.createdNewProject && user && (recipe.kind === "clip_style" || recipe.insertKind === "headline_hook")) {
      await takeSavedCaptionsToCurrentLook(user.id, result.projectId);
    }

    if (result.createdNewProject && user) {
      await recordStyleApplied({
        userId: user.id,
        projectId: result.projectId,
        slug: result.itemSlug,
        telemetrySession: body.telemetrySession,
      });
    }

    const redirectUrl = `/video-editor?projectId=${encodeURIComponent(result.projectId)}&appliedStyle=${encodeURIComponent(result.itemSlug)}`;
    return NextResponse.json({
      ok: true,
      ...result,
      redirectUrl,
    });
  } catch (error) {
    if (error instanceof StyleCommunityAccessError) {
      return NextResponse.json(
        {
          error: error.code,
          message: error.message,
          upgradeUrl: `/pricing?source=style_community&style=${encodeURIComponent(slug)}`,
          loginUrl: `/login?redirect_url=${encodeURIComponent(`/styles/${slug}?autoApply=1`)}`,
        },
        { status: error.status },
      );
    }
    console.error("[api/style-community/apply] POST error:", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}
