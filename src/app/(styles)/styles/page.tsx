import type { Metadata } from "next";
import {
  STYLE_ACCESS_TIERS,
  STYLE_CONTENT_CATEGORIES,
  STYLE_PRESENTATION_MODES,
  STYLE_TECHNIQUE_TAGS,
} from "@/lib/style-community-contract";
import { listStyleCommunityCatalog } from "@/lib/style-community.server";
import { listPublicStyleRequests } from "@/lib/style-community-retention.server";
import {
  pickWhitelistedEnum,
  resolveOptionalStyleViewerUserId,
  toPublicStyleViewerInfo,
} from "@/lib/style-community-http.server";
import { StyleCommunityHubClient } from "@/components/style-community/StyleCommunityHubClient";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "คลังสไตล์ตัดต่อ (Style Community) | HERO AI Creator Studio",
  description:
    "คลังสไตล์ตัดต่อวิดีโอสั้นแนวตั้งกว่า 40 แบบ พร้อมผ่าโครงจังหวะตัดต่อ โครงบทต้นแบบ และสั่ง AI สลับหัวข้อได้ใน 1 คลิก",
  openGraph: {
    title: "คลังสไตล์ตัดต่อ — HERO AI Creator Studio",
    description:
      "รวมสไตล์ทั้งคลิป (Faceless / Avatar / คลิปคนจริง) และโมชันอินเสิร์ตพร้อมใช้ 60fps บนเว็บและ AI Agent",
    type: "website",
  },
};

const MODE_TABS = ["all_new", "clip_style", "motion_insert"] as const;

export default async function StylesCommunityPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [params, userId] = await Promise.all([
    searchParams,
    resolveOptionalStyleViewerUserId(),
  ]);

  const singleParam = (key: string) => {
    const raw = params[key];
    return typeof raw === "string" ? raw : Array.isArray(raw) ? raw[0] : undefined;
  };

  const modeTab = pickWhitelistedEnum(singleParam("modeTab"), MODE_TABS) ?? "all_new";
  const presentationMode = pickWhitelistedEnum(
    singleParam("presentationMode"),
    STYLE_PRESENTATION_MODES,
  );
  const technique = pickWhitelistedEnum(singleParam("technique"), STYLE_TECHNIQUE_TAGS);
  const category = pickWhitelistedEnum(singleParam("category"), STYLE_CONTENT_CATEGORIES);
  const accessTier = pickWhitelistedEnum(singleParam("accessTier"), STYLE_ACCESS_TIERS);
  const search = singleParam("q") ?? "";

  const [{ items, viewer }, initialRequests] = await Promise.all([
    listStyleCommunityCatalog({
      userId,
      modeTab: "all_new",
    }),
    listPublicStyleRequests({ userId }),
  ]);

  return (
    <StyleCommunityHubClient
      initialItems={items}
      initialRequests={initialRequests}
      viewer={toPublicStyleViewerInfo(viewer)}
      initialFilters={{
        modeTab,
        presentationMode: presentationMode ?? null,
        technique: technique ?? null,
        category: category ?? null,
        accessTier: accessTier ?? null,
        search,
      }}
    />
  );
}
