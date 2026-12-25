import { listStyleCommunityCatalog } from "@/lib/style-community.server";
import { resolveOptionalStyleViewerUserId, toPublicStyleViewerInfo } from "@/lib/style-community-http.server";
import { StyleShowcase } from "@/components/style-community/StyleShowcase";
import { ShowcaseSwitch } from "@/components/style-community/styles-switch";

export const dynamic = "force-dynamic";
export const metadata = { title: "สร้างด้วย HERO AI | คลังเทมเพลต" };

export default async function ShowcasePage({
  searchParams,
}: {
  searchParams: Promise<{ example?: string }>;
}) {
  const userId = await resolveOptionalStyleViewerUserId();
  const { items, viewer } = await listStyleCommunityCatalog({ userId, modeTab: "all_new" });
  const person = toPublicStyleViewerInfo(viewer);
  const Showcase = person.authenticated ? ShowcaseSwitch : StyleShowcase;
  return (
    <Showcase
      items={items}
      viewer={person}
      initialId={(await searchParams).example}
    />
  );
}
