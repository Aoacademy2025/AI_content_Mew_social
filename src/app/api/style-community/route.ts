import { NextResponse } from "next/server";
import {
  STYLE_ACCESS_TIERS,
  STYLE_COMMUNITY_KINDS,
  STYLE_CONTENT_CATEGORIES,
  STYLE_PRESENTATION_MODES,
  STYLE_TECHNIQUE_TAGS,
} from "@/lib/style-community-contract";
import { listStyleCommunityCatalog } from "@/lib/style-community.server";
import {
  pickWhitelistedEnum,
  resolveOptionalStyleViewerUserId,
  toPublicStyleViewerInfo,
} from "@/lib/style-community-http.server";

const MODE_TABS = ["all_new", "clip_style", "motion_insert"] as const;

export async function GET(req: Request) {
  try {
    const { searchParams } = new URL(req.url);
    const userId = await resolveOptionalStyleViewerUserId();

    const modeTab = pickWhitelistedEnum(searchParams.get("modeTab"), MODE_TABS);
    const kind = pickWhitelistedEnum(searchParams.get("kind"), STYLE_COMMUNITY_KINDS);
    const presentationMode = pickWhitelistedEnum(
      searchParams.get("presentationMode"),
      STYLE_PRESENTATION_MODES,
    );
    const technique = pickWhitelistedEnum(searchParams.get("technique"), STYLE_TECHNIQUE_TAGS);
    const category = pickWhitelistedEnum(searchParams.get("category"), STYLE_CONTENT_CATEGORIES);
    const accessTier = pickWhitelistedEnum(searchParams.get("accessTier"), STYLE_ACCESS_TIERS);
    const search = searchParams.get("q") ?? searchParams.get("search") ?? undefined;
    const bookmarkedOnly = searchParams.get("bookmarkedOnly") === "1";

    const { items, viewer } = await listStyleCommunityCatalog({
      userId,
      modeTab,
      kind,
      presentationMode,
      technique,
      category,
      accessTier,
      search,
      bookmarkedOnly,
    });

    return NextResponse.json({
      items,
      viewer: toPublicStyleViewerInfo(viewer),
    });
  } catch (error) {
    console.error("[api/style-community] GET error:", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}
