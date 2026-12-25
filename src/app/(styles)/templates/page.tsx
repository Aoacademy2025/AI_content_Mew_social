import { auth } from "@clerk/nextjs/server";
import { ShopLook } from "@/components/template-shop/look";
import { templateStoreEnabled } from "@/lib/ai-template-contract";
import TeamTemplates from "@/components/templates/TeamTemplates";
import { TemplateGallery } from "@/components/templates/TemplateGallery";
import { getPublicTemplates } from "@/lib/ai-templates.server";

export const metadata = { title: "AI Templates · HERO AI", robots: { index: templateStoreEnabled } };

export default async function TemplatesPage({ searchParams }: { searchParams: Promise<{ free?: string | string[] }> }) {
  if (!templateStoreEnabled) return <TeamTemplates />;
  const params = await searchParams;
  const initialFree = params.free === "1" || (Array.isArray(params.free) && params.free.includes("1"));
  const items = await getPublicTemplates();
  const classic = <TemplateGallery items={items} initialFree={initialFree} />;
  // The same question as the layout asks: without an account this is the public page, whatever this browser remembers.
  const { userId } = await auth().catch(() => ({ userId: null }));
  return userId ? <ShopLook items={items} initialFree={initialFree} classic={classic} /> : classic;
}
