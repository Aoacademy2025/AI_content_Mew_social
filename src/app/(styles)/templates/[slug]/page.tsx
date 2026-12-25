import { auth } from "@clerk/nextjs/server";
import { notFound } from "next/navigation";
import { DetailLook } from "@/components/template-shop/look";
import { TemplateDetails } from "@/components/templates/TemplateDetails";
import { getPublicTemplates, getTemplateOffer } from "@/lib/ai-templates.server";

export default async function TemplatePage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const [item] = await getPublicTemplates(slug);
  if (!item) notFound();
  const offer = await getTemplateOffer(item.slug);
  const classic = <TemplateDetails key={item.versionId} item={item} offer={offer} />;
  // The same question as the layout asks: without an account this is the public page, whatever this browser remembers.
  const { userId } = await auth().catch(() => ({ userId: null }));
  return userId ? <DetailLook key={item.versionId} item={item} offer={offer} classic={classic} /> : classic;
}
