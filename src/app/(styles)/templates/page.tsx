import { templateStoreEnabled } from "@/lib/ai-template-contract";
import TeamTemplates from "@/components/templates/TeamTemplates";
import { TemplateGallery } from "@/components/templates/TemplateGallery";
import { getPublicTemplates } from "@/lib/ai-templates.server";

export const metadata = { title: "AI Templates · HERO AI", robots: { index: templateStoreEnabled } };

export default async function TemplatesPage({ searchParams }: { searchParams: Promise<{ free?: string | string[] }> }) {
  if (!templateStoreEnabled) return <TeamTemplates />;
  const params = await searchParams;
  const initialFree = params.free === "1" || (Array.isArray(params.free) && params.free.includes("1"));
  return <TemplateGallery items={await getPublicTemplates()} initialFree={initialFree} />;
}
