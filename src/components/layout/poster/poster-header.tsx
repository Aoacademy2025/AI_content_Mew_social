"use client";

import "./poster.css";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { useClerk } from "@clerk/nextjs";
import * as Menu from "@radix-ui/react-dropdown-menu";
import { forgetStarted } from "@/components/create/started-toast";
import { SupportModal } from "@/components/ui/support-modal";
import { NotificationBell } from "@/components/layout/notification-bell";
import { cn } from "@/lib/utils";
import { trackEvent } from "@/lib/client-telemetry";
import { isRedrawnPage } from "@/lib/studio-look";
import { chooseStudioLook } from "@/lib/use-studio-look";
import { fetchMe, type MeData } from "@/lib/use-me";
import { slipFor, tabTitleFor, useActiveClips } from "@/lib/use-active-clips";
import { ClipLamp } from "./clip-lamp";
import { ClipSlip } from "./clip-slip";
import { useTabTitle } from "./use-tab-title";
import { anuphan } from "./poster-font";
import { PosterIcon } from "./poster-icon";
import {
  markInRow,
  MENU_SECTIONS,
  pagesInSection,
  profilePages,
  sectionForPath,
  toolPages,
  type MenuAccess,
} from "./poster-menu";
import { allowanceText, planText } from "./poster-account";
import { trialPricingHref, trialState } from "../trial-state";
import { BellPanel } from "./bell-panel";
import { MenuNews, type News } from "./menu-news";
import { StudioHelp } from "./studio-help";

function accessOf(me: MeData | null): MenuAccess {
  return {
    isAdmin: me?.role === "ADMIN",
    internalAiTester: me?.internalAiTester === true,
    templateTeam: me?.templateTeam === true,
    heroScriptAllowed: me?.heroScriptAllowed === true,
    heroScriptPreview: me?.heroScriptPreview === true,
  };
}

/** Same events, with the same properties, as the old sidebar sends. */
function trackMenuClick(href: string, me: MeData | null) {
  if (href === "/hero-script") {
    trackEvent("hero_script_menu_clicked", { properties: { access: me?.heroScriptAllowed ? "full" : "preview" } });
  } else if (href === "/brands") {
    const access = me?.brandVisualAllowed ? "full" : me?.brandVisualCohort === "rollout-wait" ? "rollout_wait" : "preview";
    trackEvent("brand_library_menu_clicked", { properties: { access } });
  } else if (href === "/mcp") {
    trackEvent("mcp_menu_clicked", { properties: { plan: me?.effectivePlan ?? me?.plan ?? "FREE" } });
  }
}

export function PosterHeader() {
  const pathname = usePathname();
  const { signOut } = useClerk();
  const [me, setMe] = useState<MeData | null>(null);
  const [unread, setUnread] = useState({ updates: 0, styles: 0 });
  const [news, setNews] = useState<News | null>(null);
  const [supportOpen, setSupportOpen] = useState(false);
  const stripRef = useRef<HTMLElement>(null);

  useEffect(() => {
    let alive = true;
    fetchMe().then((data) => { if (alive) setMe(data); }).catch(() => {});
    return () => { alive = false; };
  }, []);

  useEffect(() => {
    let alive = true;
    const load = () => {
      fetch("/api/updates?summary=1", { cache: "no-store" })
        .then((res) => res.json())
        .then((data) => {
          if (!alive) return;
          setUnread({ updates: Number(data.unreadCount) || 0, styles: Number(data.unreadStyleDropCount) || 0 });
          setNews(data.attentionUpdate ?? null);
        })
        .catch(() => {});
    };
    load();
    window.addEventListener("product-updates-read", load);
    return () => {
      alive = false;
      window.removeEventListener("product-updates-read", load);
    };
  }, []);

  const access = accessOf(me);
  const present = sectionForPath(pathname);
  const presentTitle = MENU_SECTIONS.find((section) => section.id === present)?.title;
  const redrawn = isRedrawnPage(pathname);
  const strip = present && !redrawn ? pagesInSection(present, access) : [];
  const allowance = allowanceText(me);
  const trial = me ? trialState(me) : { daysLeft: 0, ended: false };
  const trialNearsEnd = trial.daysLeft > 0 && trial.daysLeft <= 2;

  // The waiting page says itself how its clip is doing, also in the title of the tab.
  const waitsFor = /^\/making\/([^/]+)/.exec(pathname)?.[1];
  // The pages of a clip say themselves how its file is doing.
  const onClip = /^\/clip\/([^/]+)/.exec(pathname)?.[1];
  const clips = useActiveClips();
  const making = clips.making.length > 0;
  const slip = slipFor(clips, waitsFor ? decodeURIComponent(waitsFor) : null, onClip ? decodeURIComponent(onClip) : null);
  useTabTitle(waitsFor ? null : tabTitleFor(clips, slip));

  // On a phone the row scrolls sideways: bring the present page into view.
  // Again when the words get wider: the font arrives, or a "new" tag appears.
  useEffect(() => {
    const show = () => stripRef.current?.querySelector("[aria-current]")?.scrollIntoView({ block: "nearest", inline: "center" });
    show();
    void document.fonts?.ready.then(show);
  }, [pathname, strip.length, unread.styles]);

  return (
    <>
    <header className={cn("pk pk-top", redrawn && "pk-on-red", anuphan.variable)}>
      <div className="pk-bar">
        <Link href="/dashboard" className="pk-logo">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/brand/logo-row.svg" alt="HERO AI Creator Studio" width={261} height={24} />
        </Link>

        <nav className="pk-nav" aria-label="เมนูหลัก">
          {MENU_SECTIONS.map((section) => {
            const href = section.pages[0].href;
            return (
              <Link
                key={section.id}
                href={href}
                aria-current={section.id === present ? "page" : undefined}
                onClick={() => trackMenuClick(href, me)}
              >
                <PosterIcon name={section.id} />
                <span>{section.title}</span>
                {section.id === "clips" && making && <ClipLamp />}
              </Link>
            );
          })}
        </nav>

        <div className="pk-bell"><NotificationBell panel={BellPanel} /></div>
        <StudioHelp me={me} support={() => setSupportOpen(true)} />

        <Menu.Root>
          <Menu.Trigger asChild>
            <button
              type="button"
              className="pk-me"
              aria-label={["โปรไฟล์", trialNearsEnd && planText(me!), unread.updates > 0 && `มีอัปเดตใหม่ ${unread.updates} เรื่อง`].filter(Boolean).join(" · ")}
            >
              <PosterIcon name="me" />
              <span>โปรไฟล์</span>
              {(unread.updates > 0 || trialNearsEnd) && <span className="pk-dot" aria-hidden="true" />}
            </button>
          </Menu.Trigger>
          <Menu.Portal>
            <Menu.Content className={cn("pk pk-menu", anuphan.variable)} align="end" sideOffset={4} collisionPadding={10}>
              {me && (
                <Menu.Label className="pk-menu-left">
                  <b>{allowance ?? planText(me)}</b>
                  {allowance && <span>{planText(me)}</span>}
                  {trial.ended && <span>ทดลองใช้ PRO ครบ 7 วันแล้ว</span>}
                </Menu.Label>
              )}
              {/* On the pages that are not redrawn yet the strip above the page says it. */}
              {redrawn && <MenuNews news={news} pathname={pathname} />}
              {profilePages(access).map((page) => (
                <Menu.Item key={page.href} asChild>
                  <Link href={page.href === "/pricing" ? trialPricingHref(trial.daysLeft, trial.ended) : page.href}>
                    {page.title}
                    {page.href === "/updates" && unread.updates > 0 && <span className="pk-tag">ใหม่ {unread.updates}</span>}
                  </Link>
                </Menu.Item>
              ))}
              <Menu.Separator className="pk-menu-rule" />
              {toolPages(access).map((page) => (
                <Menu.Item key={page.href} asChild>
                  <Link href={page.href} onClick={() => trackMenuClick(page.href, me)}>
                    {page.title}
                    {page.tag && <span className="pk-tag">{page.tag}</span>}
                  </Link>
                </Menu.Item>
              ))}
              <Menu.Separator className="pk-menu-rule" />
              <Menu.Item onSelect={() => setSupportOpen(true)}>ติดต่อทีมช่วยเหลือ</Menu.Item>
              <Menu.Item asChild>
                <a href="https://affiliate.heroaiengine.com/affiliate-program" target="_blank" rel="noopener noreferrer">
                  Affiliate รับค่าคอม 25%
                </a>
              </Menu.Item>
              <Menu.Separator className="pk-menu-rule" />
              <Menu.Item onSelect={() => chooseStudioLook("classic")}>กลับไปหน้าตาเดิม</Menu.Item>
              <Menu.Item onSelect={() => { forgetStarted(); void signOut({ redirectUrl: "/login" }); }}>ออกจากระบบ</Menu.Item>
            </Menu.Content>
          </Menu.Portal>
        </Menu.Root>
      </div>

      {strip.length > 1 && (
        <nav ref={stripRef} className="pk-strip" aria-label={`หน้าใน${presentTitle}`}>
          {strip.map((page) => (
            <Link
              key={page.href}
              href={page.href}
              aria-current={markInRow(pathname, page.href)}
              onClick={() => trackMenuClick(page.href, me)}
            >
              {page.title}
              {page.tag && <span className="pk-tag">{page.tag}</span>}
              {page.href === "/styles" && unread.styles > 0 && <span className="pk-tag">ใหม่ {unread.styles}</span>}
            </Link>
          ))}
        </nav>
      )}
      <ClipSlip slip={slip} />
    </header>
    <SupportModal open={supportOpen} onClose={() => setSupportOpen(false)} />
    </>
  );
}
