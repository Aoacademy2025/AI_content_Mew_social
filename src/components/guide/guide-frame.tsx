"use client";

import "@/components/layout/poster/poster.css";
import "@/components/door/stage.css";
import "./guide.css";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useMemo, useState, type MouseEvent, type ReactNode } from "react";
import { DocsProvider } from "@/app/(docs)/docs/_components/docs-context";
import type { DocCategory } from "@/app/(docs)/docs/_content/registry";
import { createFonts } from "@/components/create/create-font";
import { KitIcon } from "@/components/create/kit";
import { Sheet } from "@/components/create/sheet";
import { anuphan } from "@/components/layout/poster/poster-font";
import { GuideContents } from "./guide-contents";
import { GuideKitProvider } from "./guide-kit";
import { GuidePlaceProvider } from "./guide-place";
import { GuideSearch } from "./guide-search";
import { NEW_PARTS } from "./parts";

/** The guide in the new look: the bar on top, the contents and the search. The page itself is `children`. */
export function GuideFrame({ base, contents, children }: { base: string; contents: DocCategory[]; children: ReactNode }) {
  const router = useRouter();
  const home = usePathname() === base;
  const place = useMemo(() => ({ base, contents }), [base, contents]);
  const [opener, setOpener] = useState<HTMLElement | null>(null);

  /** The chapters link to each other at `/docs/…`. On the preview address such a link stays in the preview. */
  const stay = (event: MouseEvent) => {
    if (base === "/docs" || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const href = (event.target as Element).closest?.("a[href]")?.getAttribute("href") ?? "";
    if (href !== "/docs" && !href.startsWith("/docs/")) return;
    event.preventDefault();
    router.push(base + href.slice("/docs".length));
  };

  return (
    <DocsProvider>
      <GuidePlaceProvider value={place}>
        <GuideKitProvider value={NEW_PARTS}>
          <div className={`pk gd ${anuphan.variable} ${createFonts}`} data-home={home || undefined} onClickCapture={stay}>
            <header className="gd-top">
              <Link href="/dashboard" className="gd-logo" aria-label="HERO AI Creator Studio">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src="/brand/logo-row.svg" alt="" />
              </Link>
              <Link href={base} className="gd-all" aria-current={home ? "page" : undefined}>วิธีใช้งาน</Link>
              <Link href="/dashboard" className="gd-back"><KitIcon name="back" />กลับแอป</Link>
            </header>
            {!home && (
              <div className="gd-tools">
                <button type="button" className="pk-b2" aria-haspopup="dialog" onClick={(event) => setOpener(event.currentTarget)}>สารบัญ</button>
                <GuideSearch />
              </div>
            )}
            {children}
            {opener && (
              <Sheet title="สารบัญ" opener={opener} onClose={() => setOpener(null)}>
                <GuideContents onGo={() => setOpener(null)} />
              </Sheet>
            )}
          </div>
        </GuideKitProvider>
      </GuidePlaceProvider>
    </DocsProvider>
  );
}
