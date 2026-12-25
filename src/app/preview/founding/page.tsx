import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { FoundingPageNow } from "@/components/prices/founding-page.server";
import { newHomeState } from "@/lib/new-home.server";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "ราคาผู้ก่อตั้ง (ตัวอย่าง)", robots: { index: false, follow: false } };

/** `/founding` before it is public. */
export default function Page() {
  if (newHomeState() === "off") notFound();
  return <FoundingPageNow />;
}
