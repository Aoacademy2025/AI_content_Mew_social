import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { FoundingPageNow } from "@/components/prices/founding-page.server";
import { foundingStatus } from "@/lib/founding";
import { newHomeState } from "@/lib/new-home.server";

// The number of seats and the switch are read on every visit.
export const dynamic = "force-dynamic";

const URL = "https://studio.heroaiengine.com/founding";

export async function generateMetadata(): Promise<Metadata> {
  if (newHomeState() !== "on") return {};
  const { active, total, percentOff } = await foundingStatus();
  const title = active ? `ราคาผู้ก่อตั้ง รายปีลด ${percentOff}% | HERO AI Creator Studio` : "ทดลองใช้ฟรี 7 วัน | HERO AI Creator Studio";
  const description = active
    ? `เปลี่ยนสคริปต์เป็นคลิปสั้น พร้อมเสียงไทยและซับ ราคารายปีลด ${percentOff}% สำหรับ ${total} คนแรก`
    : "เปลี่ยนสคริปต์เป็นคลิปสั้น พร้อมเสียงไทยและซับ ทดลองใช้ฟรี 7 วัน ไม่ต้องใช้บัตร";
  return { title, description, alternates: { canonical: URL }, openGraph: { title, description, url: URL, type: "website" } };
}

/** The public campaign page. Until the new public pages are on it is not there. */
export default function Page() {
  if (newHomeState() !== "on") notFound();
  return <FoundingPageNow />;
}
