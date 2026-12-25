import { notFound } from "next/navigation";
import { GuideHome } from "@/components/guide/guide-loader";
import { newHomeState } from "@/lib/new-home.server";

export default function PreviewDocsPage() {
  if (newHomeState() === "off") notFound();
  return <GuideHome />;
}
