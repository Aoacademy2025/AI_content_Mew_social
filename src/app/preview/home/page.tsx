import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { NewHome } from "@/components/home/new-home.server";
import { newHomeState } from "@/lib/new-home.server";

/** The new home page before it takes the place of the old one. Not for search engines, and gone while the switch is off. */
export const metadata: Metadata = {
  title: "ตัวอย่างหน้าแรกใหม่ | HERO AI Creator Studio",
  robots: { index: false, follow: false },
};

export const revalidate = 60;

export default async function PreviewHomePage() {
  if (newHomeState() === "off") notFound();
  return <NewHome />;
}
