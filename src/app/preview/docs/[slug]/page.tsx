import { notFound } from "next/navigation";
import { docs } from "@/app/(docs)/docs/_content/registry";
import { GuideChapter } from "@/components/guide/guide-loader";
import { newHomeState } from "@/lib/new-home.server";

export default async function PreviewDocPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const at = docs.findIndex((doc) => doc.meta.slug === slug);
  if (newHomeState() === "off" || at === -1) notFound();
  const { meta, Component } = docs[at];
  return <GuideChapter meta={meta} prev={docs[at - 1]?.meta ?? null} next={docs[at + 1]?.meta ?? null}><Component /></GuideChapter>;
}
