import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { docsByCategory } from "@/app/(docs)/docs/_content/registry";
import { GuideFrame } from "@/components/guide/guide-loader";
import { newHomeState } from "@/lib/new-home.server";
import { NEW_ICONS } from "@/lib/site-icons";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "คู่มือใช้งาน | HERO AI Creator Studio", icons: NEW_ICONS, robots: { index: false, follow: false } };

/** The new guide before it is for everyone. */
export default function PreviewDocsLayout({ children }: { children: React.ReactNode }) {
  if (newHomeState() === "off") notFound();
  return <GuideFrame base="/preview/docs" contents={docsByCategory}>{children}</GuideFrame>;
}
