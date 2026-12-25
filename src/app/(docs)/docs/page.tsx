import type { Metadata } from "next";
import { GuideHome } from "@/components/guide/guide-loader";
import { newHomeState } from "@/lib/new-home.server";
import { OldDocsHome } from "./_components/old-docs-home";

export function generateMetadata(): Metadata {
  return newHomeState() === "on" ? { title: "คู่มือใช้งาน | HERO AI Creator Studio" } : {};
}

export default function DocsHomePage() {
  return newHomeState() === "on" ? <GuideHome /> : <OldDocsHome />;
}
