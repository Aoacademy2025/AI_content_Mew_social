import { notFound } from "next/navigation";
import { TemplateDetails } from "@/components/templates/TemplateDetails";
import { getPublicTemplates, getTemplateOffer } from "@/lib/ai-templates.server";

export default async function TemplatePage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const [item] = await getPublicTemplates(slug);
  if (!item) notFound();
  return <TemplateDetails key={item.versionId} item={item} offer={await getTemplateOffer(item.slug)} />;
}
