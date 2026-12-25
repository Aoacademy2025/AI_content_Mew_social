import { unstable_cache } from "next/cache";
import type { Metadata } from "next";
import {
  STYLE_ACCESS_TIERS,
  STYLE_CONTENT_CATEGORIES,
  STYLE_PRESENTATION_MODES,
  STYLE_TECHNIQUE_TAGS,
} from "@/lib/style-community-contract";
import { listStyleCommunityCatalog, listWeeklyPopularStyleSlugs } from "@/lib/style-community.server";
import { listPublicStyleRequests } from "@/lib/style-community-retention.server";
import {
  pickWhitelistedEnum,
  resolveOptionalStyleViewerUserId,
  toPublicStyleViewerInfo,
} from "@/lib/style-community-http.server";
import { libraryTabs } from "@/components/style-community/style-discovery";
import { StyleCommunityHubClient } from "@/components/style-community/StyleCommunityHubClient";
import { StylesSwitch } from "@/components/style-community/styles-switch";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "คลังเทมเพลตตัดต่อ | HERO AI Creator Studio",
  description: "คลังสไตล์ตัดต่อวิดีโอสั้นแนวตั้ง พร้อมผ่าโครงจังหวะตัดต่อ โครงบทต้นแบบ และสั่ง AI สลับหัวข้อได้ใน 1 คลิก",
  openGraph: {
    title: "คลังเทมเพลตตัดต่อ — HERO AI Creator Studio",
    description: "รวมสไตล์ทั้งคลิป (Faceless / Avatar / คลิปคนจริง) และโมชันอินเสิร์ตพร้อมใช้ 60fps บนเว็บและ AI Agent",
    type: "website",
  },
};

const MODE_TABS = libraryTabs.map((tab) => tab.value);
const weeklyPicks = unstable_cache(() => listWeeklyPopularStyleSlugs(), ["styles-weekly-creators"], {
  revalidate: 300,
});

export default async function StylesCommunityPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [params, userId] = await Promise.all([searchParams, resolveOptionalStyleViewerUserId()]);

  const singleParam = (key: string) => {
    const raw = params[key];
    return typeof raw === "string" ? raw : Array.isArray(raw) ? raw[0] : undefined;
  };

  const modeTab = pickWhitelistedEnum(singleParam("modeTab"), MODE_TABS);
  const presentationMode = pickWhitelistedEnum(singleParam("presentationMode"), STYLE_PRESENTATION_MODES);
  const technique = pickWhitelistedEnum(singleParam("technique"), STYLE_TECHNIQUE_TAGS);
  const category = pickWhitelistedEnum(singleParam("category"), STYLE_CONTENT_CATEGORIES);
  const accessTier = pickWhitelistedEnum(singleParam("accessTier"), STYLE_ACCESS_TIERS);
  const search = singleParam("q") ?? "";

  const [{ items, viewer }, initialRequests, popular] = await Promise.all([
    listStyleCommunityCatalog({
      userId,
      modeTab: "all_new",
    }),
    listPublicStyleRequests({ userId }),
    weeklyPicks().catch(() => [] as string[]),
  ]);

  const person = toPublicStyleViewerInfo(viewer);
  // The public page keeps its look; only a signed-in person has a look to choose.
  const Hub = person.authenticated ? StylesSwitch : StyleCommunityHubClient;

  return (
    <Hub
      initialItems={items}
      popularSlugs={popular
        .filter((slug) => items.some((item) => item.slug === slug && item.kind === "clip_style"))
        .slice(0, 4)}
      initialRequests={initialRequests}
      viewer={person}
      initialFilters={{
        modeTab:
          modeTab ??
          (search || technique || category || accessTier || presentationMode ? "all_new" : "clip_style"),
        presentationMode: presentationMode ?? null,
        technique: technique ?? null,
        category: category ?? null,
        accessTier: accessTier ?? null,
        search,
      }}
    />
  );
}
