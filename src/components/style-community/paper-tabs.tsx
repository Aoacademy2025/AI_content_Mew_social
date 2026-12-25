"use client";

/** The paper tabs between the pages of "สไตล์และแบรนด์". They stand under the headline of each of these pages, inside `.pk`. */
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { pagesInSection } from "@/components/layout/poster/poster-menu";
import { trackEvent } from "@/lib/client-telemetry";
import { fetchMe, type MeData } from "@/lib/use-me";
import "./paper-tabs.css";

export type PaperTab = "styles" | "templates" | "my-templates" | "brands";

/** What stands on the tab of the page itself is shorter than in the menu. */
const SHORT: Record<string, string> = { "/styles": "สไตล์" };

/** The tabs a person may open. The same rules as the menu: one source, `poster-menu.ts`. */
export function paperTabs(templateTeam: boolean, storeOpen?: boolean): { id: PaperTab; title: string; href: string }[] {
  const access = { isAdmin: false, internalAiTester: false, templateTeam, heroScriptAllowed: false, heroScriptPreview: false };
  return pagesInSection("brand", access, storeOpen)
    .map(({ title, href }) => ({ id: href.slice(1) as PaperTab, title: SHORT[href] ?? title, href }));
}

/** The same event with the same property as the menu sends. */
function countBrandClick(me: MeData | null) {
  const access = me?.brandVisualAllowed ? "full" : me?.brandVisualCohort === "rollout-wait" ? "rollout_wait" : "preview";
  trackEvent("brand_library_menu_clicked", { properties: { access } });
}

export function PaperTabs({ here }: { here: PaperTab }) {
  const [me, setMe] = useState<MeData | null>(null);
  const [newStyles, setNewStyles] = useState(0);
  const row = useRef<HTMLElement>(null);
  const tabs = paperTabs(me?.templateTeam === true);

  useEffect(() => {
    let alive = true;
    fetchMe().then((data) => { if (alive) setMe(data); }).catch(() => {});
    return () => { alive = false; };
  }, []);

  // Opening the styles marks the new ones as seen, so there is nothing to count there.
  useEffect(() => {
    if (here === "styles") return;
    let alive = true;
    fetch("/api/updates?summary=1", { cache: "no-store" })
      .then((res) => res.json())
      .then((data) => { if (alive) setNewStyles(Number(data?.unreadStyleDropCount) || 0); })
      .catch(() => {});
    return () => { alive = false; };
  }, [here]);

  // On a phone the row scrolls sideways: bring the present tab into view, also when the words get wider or the phone is turned.
  useEffect(() => {
    const show = () => {
      const tab = row.current?.querySelector<HTMLElement>("[aria-current]");
      if (row.current && tab) row.current.scrollLeft = tab.offsetLeft - (row.current.clientWidth - tab.offsetWidth) / 2;
    };
    show();
    void document.fonts?.ready.then(show);
    if (!row.current || typeof ResizeObserver === "undefined") return;
    const watch = new ResizeObserver(show);
    watch.observe(row.current);
    return () => watch.disconnect();
  }, [tabs.length, newStyles]);

  return (
    <nav ref={row} className="pt" aria-label="หน้าในสไตล์และแบรนด์">
      {tabs.map((tab) => (
        <Link
          key={tab.id}
          href={tab.href}
          aria-current={tab.id === here ? "page" : undefined}
          onClick={tab.id === "brands" ? () => countBrandClick(me) : undefined}
        >
          {tab.title}
          {tab.id === "styles" && newStyles > 0 && <span className="pk-tag">ใหม่ {newStyles}</span>}
        </Link>
      ))}
    </nav>
  );
}
