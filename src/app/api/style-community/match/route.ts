import { NextResponse } from "next/server";
import {
  STYLE_ACCESS_TIERS,
  STYLE_COMMUNITY_KINDS,
  STYLE_CONTENT_CATEGORIES,
  STYLE_PRESENTATION_MODES,
  STYLE_TECHNIQUE_TAGS,
} from "@/lib/style-community-contract";
import { matchStylesForScriptOrTopic } from "@/lib/style-community-matcher";
import { listStyleCommunityCatalog } from "@/lib/style-community.server";
import {
  pickWhitelistedEnum,
  resolveOptionalStyleViewerUserId,
  toPublicStyleViewerInfo,
} from "@/lib/style-community-http.server";

export async function POST(req: Request) {
  try {
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const rawText = typeof body.text === "string" ? body.text.trim() : "";
    if (!rawText || rawText.length > 4_000) {
      return NextResponse.json(
        { error: "กรุณาวางหัวข้อหรือสคริปต์ 1–4,000 ตัวอักษรเพื่อจับคู่สไตล์" },
        { status: 400 },
      );
    }

    const userId = await resolveOptionalStyleViewerUserId();
    const { items, viewer } = await listStyleCommunityCatalog({ userId });

    const accessBySlug = new Map(
      items.flatMap((item) => (item.access ? [[item.slug, item.access] as const] : [])),
    );
    const kind = pickWhitelistedEnum(
      typeof body.preferredKind === "string" ? body.preferredKind : undefined,
      STYLE_COMMUNITY_KINDS,
    );
    const presentationMode = pickWhitelistedEnum(
      typeof body.preferredPresentationMode === "string"
        ? body.preferredPresentationMode
        : undefined,
      STYLE_PRESENTATION_MODES,
    );
    const technique = pickWhitelistedEnum(
      typeof body.technique === "string" ? body.technique : undefined,
      STYLE_TECHNIQUE_TAGS,
    );
    const category = pickWhitelistedEnum(
      typeof body.category === "string" ? body.category : undefined,
      STYLE_CONTENT_CATEGORIES,
    );
    const accessTier = pickWhitelistedEnum(
      typeof body.accessTier === "string" ? body.accessTier : undefined,
      STYLE_ACCESS_TIERS,
    );
    const limit = typeof body.limit === "number" ? body.limit : 4;

    const result = matchStylesForScriptOrTopic({
      text: rawText,
      items,
      viewerAccessBySlug: accessBySlug,
      filters: { kind, presentationMode, technique, category, accessTier },
      limit,
    });

    return NextResponse.json({
      matches: result.matches,
      bestRunnableMatch: result.selectedForAutoApply,
      proUpgradeSuggestion: result.proUpgradeSuggestion,
      detectedSignals: result.detectedSignals,
      viewer: toPublicStyleViewerInfo(viewer),
    });
  } catch (error) {
    console.error("[api/style-community/match] POST error:", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}
