import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { NewDoor } from "@/components/door/new-door";
import { newHomeState } from "@/lib/new-home.server";
import { NEW_ICONS } from "@/lib/site-icons";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "เข้าสู่ระบบ | HERO AI Creator Studio", icons: NEW_ICONS, robots: { index: false, follow: false } };

/** The new page before it is for everyone. It really signs in: Clerk needs no address of its own for it. */
export default function PreviewLoginPage() {
  if (newHomeState() === "off") notFound();
  return <NewDoor mode="login" preview />;
}
