"use client";

import Link from "next/link";
import * as Menu from "@radix-ui/react-dropdown-menu";

/** The one piece of news the server wants seen (`attentionUpdate` of /api/updates). */
export type News = {
  id: string;
  title: string;
  summary: string;
  importance: "SILENT" | "BANNER" | "MODAL";
  targetPath: string | null;
  ctaLabel: string | null;
  ctaHref: string | null;
  unread: boolean;
};

/** What the news strip of the old look says, in the profile menu: the news, where it leads, and "seen". */
export function MenuNews({ news, pathname }: { news: News | null; pathname: string }) {
  if (!news || !news.unread || news.importance === "SILENT" || pathname === "/updates") return null;
  const target = news.ctaHref || news.targetPath;

  async function seen() {
    await fetch("/api/updates", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ updateId: news!.id }),
    }).catch(() => {});
    // The menu asks again, so the news and the number beside "อัปเดต" go away together.
    window.dispatchEvent(new CustomEvent("product-updates-read"));
  }

  return (
    <Menu.Group className="pk-menu-news" aria-label="อัปเดตใหม่">
      <Menu.Item asChild>
        <Link href="/updates">
          <span>
            <b>{news.title}</b>
            <span>{news.summary}</span>
          </span>
        </Link>
      </Menu.Item>
      <div>
        {target && !target.startsWith("/updates") && (
          <Menu.Item asChild><Link href={target}>{news.ctaLabel || "ไปใช้งาน"}</Link></Menu.Item>
        )}
        <Menu.Item onSelect={() => void seen()}>รับทราบแล้ว</Menu.Item>
      </div>
    </Menu.Group>
  );
}
