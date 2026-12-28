"use client";

import { useSyncExternalStore } from "react";
import { GuestCatalog } from "./guest-catalog";
import "./guest-catalog.css";
import { SignInButton, SignUpButton } from "@clerk/nextjs";
import { usePathname } from "next/navigation";
import { templateStoreEnabled, isTemplateDetailPath } from "@/lib/ai-template-contract";
import Link from "next/link";
import { Sparkles } from "lucide-react";

const login = "rounded-lg border border-border px-2 py-2 text-xs font-medium hover:bg-muted sm:px-3.5 sm:text-sm";
const signup = "rounded-lg bg-violet-600 px-2 py-2 text-xs font-semibold text-white hover:bg-violet-700 sm:px-3.5 sm:text-sm";

const subscribe = () => () => {};

export function PublicStyleCommunityShell({ children, poster = false }: { children: React.ReactNode; poster?: boolean }) {
  const path = usePathname();
  const templates = templateStoreEnabled && (path === "/templates" || isTemplateDetailPath(path));
  // Keep the searchable server markup until React takes over. The interactive walls use browser media queries.
  const hydrated = useSyncExternalStore(subscribe, () => true, () => false);
  const guest = poster && hydrated && (path === "/styles" || (templateStoreEnabled && path === "/templates"));
  const catalogs = (
    <>
      <Link href="/styles" aria-current={!templates ? "page" : undefined}
        className="py-3 aria-[current]:font-semibold aria-[current]:text-primary">คลังสไตล์ตัดต่อ</Link>
      {templateStoreEnabled && <Link href="/templates" aria-current={templates ? "page" : undefined}
        className="py-3 aria-[current]:font-semibold aria-[current]:text-primary">AI Templates</Link>}
    </>
  );
  return (
    <div
      className={guest ? "guest-catalog" : "flex min-h-screen flex-col"}
      style={{
        background: "var(--ui-card-bg-3)",
        color: "var(--ui-text-primary)",
        fontFamily: "var(--font-thai-body), 'Bai Jamjuree', Inter, sans-serif",
      }}
    >
      <header
        className="sticky top-0 z-40 border-b backdrop-blur-md"
        style={{
          background: "var(--ui-nav-bg)",
          borderColor: "var(--ui-nav-border)",
        }}
      >
        <div className="mx-auto flex h-14 max-w-[1440px] items-center justify-between gap-2 px-3 sm:px-6 lg:px-8">
          <div className="flex items-center gap-6">
            <Link
              href="/"
              className="flex items-center gap-2.5 font-semibold tracking-tight transition-opacity hover:opacity-90"
              style={{ fontFamily: "var(--font-kanit), Kanit, sans-serif" }}
            >
              <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#8B5CF6] text-[#fff] shadow-sm">
                <Sparkles className="h-4 w-4" />
              </span>
              <span className="whitespace-nowrap text-sm sm:text-base">HERO AI<span className="hidden lg:inline"> Creator Studio</span></span>
            </Link>

            <nav className="hidden items-center gap-5 text-sm md:flex">
              {catalogs}
              <Link href="/pricing" className="hover:underline">แพ็กเกจ & ราคา</Link>
              <Link href="/docs" className="hover:underline">วิธีใช้งาน</Link>
            </nav>
          </div>

          <div className="flex items-center gap-1.5 whitespace-nowrap sm:gap-2.5">
            {templates ? (
              <>
                <SignInButton mode="modal" forceRedirectUrl={path} signUpForceRedirectUrl={path}>
                  <button className={login}>เข้าสู่ระบบ</button>
                </SignInButton>
                <SignUpButton mode="modal" forceRedirectUrl={path} signInForceRedirectUrl={path}>
                  <button className={signup}>ทดลองใช้ฟรี</button>
                </SignUpButton>
              </>
            ) : (
              <>
                <Link href="/login?redirect_url=%2Fstyles" className={login}>เข้าสู่ระบบ</Link>
                <Link href="/register?redirect_url=%2Fstyles" className={signup}>ทดลองใช้ฟรี</Link>
              </>
            )}
          </div>
        </div>
        <nav aria-label="คลังงานตัดต่อ" className="flex justify-center gap-8 text-sm md:hidden">{catalogs}</nav>
      </header>

      <main className="flex-1"><GuestCatalog.Provider value={guest}>{children}</GuestCatalog.Provider></main>
    </div>
  );
}
