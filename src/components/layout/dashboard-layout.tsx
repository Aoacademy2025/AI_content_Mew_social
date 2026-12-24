"use client";

import { useState, useEffect } from "react";
import { usePathname } from "next/navigation";
import { Sidebar } from "./sidebar";
import { MobileSidebar } from "./mobile-sidebar";
import { BottomTabs } from "./bottom-tabs";
import { TopNav } from "./top-nav";
import { TrialBanner } from "./trial-banner";
import { PastDueBanner } from "./past-due-banner";
import { ProductUpdateBanner } from "./product-update-banner";
import { PosterHeader } from "./poster/poster-header";
import { FirstClipConvertPrompt } from "@/components/convert/first-clip-convert-prompt";
import { cn } from "@/lib/utils";
import { isCreamPage, isRedrawnPage, LOOK_BEFORE_PAINT_SCRIPT, lookForPath } from "@/lib/studio-look";
import { useStudioLook, useStudioLookSettled } from "@/lib/use-studio-look";

interface DashboardLayoutProps {
  children: React.ReactNode;
  /** @deprecated padding is now controlled per-page via the .ve-no-padding marker */
  noPadding?: boolean;
}

function browserStorage() {
  if (typeof window === "undefined") return null;
  try {
    const storage = window.localStorage;
    return storage && typeof storage.getItem === "function" ? storage : null;
  } catch {
    // A browser that keeps nothing refuses the name itself.
    return null;
  }
}

export function DashboardLayout({ children, noPadding }: DashboardLayoutProps) {
  const pathname = usePathname();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  // The two looks share ONE tree below: only the frame parts swap in place. A page
  // must never remount (and lose work or refetch) because the look changed.
  const isPoster = lookForPath(useStudioLook(), pathname) === "poster";
  // The redrawn pages carry no promotion and no product news. The past-due strip stays.
  const redrawn = isPoster && isRedrawnPage(pathname);
  // On a browser's first visit the look is not known yet: no news strip that goes away again.
  const newsHeld = !useStudioLookSettled() && isRedrawnPage(pathname);

  useEffect(() => {
    const saved = browserStorage()?.getItem("sidebar-collapsed");
    if (saved === "true") setCollapsed(true);
  }, []);

  function toggleCollapsed() {
    setCollapsed(p => {
      browserStorage()?.setItem("sidebar-collapsed", String(!p));
      return !p;
    });
  }

  // Full-screen focused workspace: the editor owns its whole viewport with its own
  // single topbar (EditorV2Shell / legacy editor both root at h-screen or flex-1).
  // Suppress the shared dashboard chrome — TopNav, Sidebar/MobileSidebar, banners,
  // <main> padding — ONLY on this route. Every other path renders unchanged below.
  //
  // FirstClipConvertPrompt is deliberately mounted ONCE, after this branch, for
  // both shells (issue #303: two mounts meant a dismissal on one surface did not
  // silence the other).
  const shell = pathname === "/video-editor" ? (
    <div className="flex h-screen flex-col overflow-hidden bg-background">
      {/* Render announcement banner in normal flow (shrink-0) above the editor
          workspace so it never overlaps the /video-editor topbar, project picker,
          or step indicator. */}
      <ProductUpdateBanner />
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
        {children}
      </div>
    </div>
  ) : (
    <div className="flex h-screen flex-col overflow-hidden bg-background" data-on-cream={isPoster && isCreamPage(pathname) ? "" : undefined}>
      {isPoster ? <PosterHeader /> : <TopNav onMenuClick={() => setMobileMenuOpen(true)} />}
      <PastDueBanner />
      {!redrawn && <TrialBanner />}

      <div className="flex flex-1 overflow-hidden">
        {!isPoster && (
          <aside data-classic-frame className="hidden lg:block shrink-0">
            <Sidebar collapsed={collapsed} onToggle={toggleCollapsed} />
          </aside>
        )}

        {!isPoster && (
          <MobileSidebar
            open={mobileMenuOpen}
            onOpenChange={setMobileMenuOpen}
          />
        )}

        <div className="flex flex-1 flex-col overflow-hidden min-w-0">
          {!redrawn && <ProductUpdateBanner held={newsHeld} />}
          {/* Mobile (<lg) reserves bottom room for <BottomTabs>; the bar self-hides at lg.
              Directional padding (px/pt + pb-[calc]) is used so the pb clearance survives the
              `has-[.ve-no-padding]:p-0` reset on pages whose inner div owns the scroll. */}
          <main className={
            noPadding
              ? "flex-1 overflow-hidden flex flex-col"
              : cn(
                "flex-1 overflow-y-auto px-4 pt-4 pb-[calc(64px+env(safe-area-inset-bottom))] md:px-6 md:pt-6 has-[.ve-no-padding]:p-0 has-[.ve-no-padding]:pb-[calc(64px+env(safe-area-inset-bottom))] has-[.ve-no-padding]:overflow-hidden has-[.ve-no-padding]:flex has-[.ve-no-padding]:flex-col",
                // The new phone bar ends at 760px, the old one at lg.
                isPoster
                  ? "min-[761px]:pb-6 has-[.ve-no-padding]:min-[761px]:pb-0"
                  : "lg:pb-6 has-[.ve-no-padding]:lg:pb-0",
              )
          }>
            {children}
          </main>
        </div>
      </div>

      {!isPoster && !mobileMenuOpen && <BottomTabs />}
    </div>
  );

  return (
    <>
      <script dangerouslySetInnerHTML={{ __html: LOOK_BEFORE_PAINT_SCRIPT }} />
      {shell}
      <FirstClipConvertPrompt held={redrawn} />
    </>
  );
}
