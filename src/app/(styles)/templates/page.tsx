import { templateStoreEnabled } from "@/lib/ai-template-contract";
import TeamTemplates from "@/components/templates/TeamTemplates";
import { TemplateGallery } from "@/components/templates/TemplateGallery";
import { getPublicTemplates } from "@/lib/ai-templates.server";

export const metadata = { title: "AI Templates · HERO AI", robots: { index: templateStoreEnabled } };

export default async function TemplatesPage() {
  if (!templateStoreEnabled) return <TeamTemplates />;
  return <TemplateGallery items={await getPublicTemplates()} />;
}
