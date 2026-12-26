"use client";

import { createContext } from "react";
import Link from "next/link";
import { templateStoreEnabled } from "@/lib/ai-template-contract";

// Set only by the signed-out shell on public catalog routes. Never consult a previous user's look.
export const GuestCatalog = createContext(false);

export function GuestTabs({ here }: { here: "styles" | "templates" }) {
  if (!templateStoreEnabled) return null;
  return (
    <nav className="pt" aria-label="คลังงานตัดต่อ">
      <Link href="/styles" aria-current={here === "styles" ? "page" : undefined}>สไตล์</Link>
      <Link href="/templates" aria-current={here === "templates" ? "page" : undefined}>เทมเพลต</Link>
    </nav>
  );
}
