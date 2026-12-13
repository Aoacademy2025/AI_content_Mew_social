import { listStyleCommunityCatalog } from "@/lib/style-community.server";
import { resolveOptionalStyleViewerUserId, toPublicStyleViewerInfo } from "@/lib/style-community-http.server";
import { StyleShowcase } from "@/components/style-community/StyleShowcase";

export const dynamic = "force-dynamic";
export const metadata = { title: "สร้างด้วย HERO AI | คลังเทมเพลต" };

export default async function ShowcasePage({
  searchParams,
}: {
  searchParams: Promise<{ example?: string }>;
}) {
  const userId = await resolveOptionalStyleViewerUserId();
  const { items, viewer } = await listStyleCommunityCatalog({ userId, modeTab: "all_new" });
  return (
    <StyleShowcase
      items={items}
      viewer={toPublicStyleViewerInfo(viewer)}
      initialId={(await searchParams).example}
    />
  );
}
