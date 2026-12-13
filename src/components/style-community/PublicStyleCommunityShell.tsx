import Link from "next/link";
import { Layers, Sparkles } from "lucide-react";

/**
 * Clean unauthenticated chrome shown at /styles & /styles/[slug] when signed out.
 * Signed-in users receive standard <DashboardLayout> via src/app/(styles)/styles/layout.tsx.
 */
export function PublicStyleCommunityShell({ children }: { children: React.ReactNode }) {
  return (
    <div
      className="flex min-h-screen flex-col"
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
              <span className="whitespace-nowrap text-sm sm:text-base">HERO AI<span className="hidden sm:inline"> Creator Studio</span></span>
            </Link>

            <nav className="hidden items-center gap-5 text-sm md:flex">
              <Link
                href="/styles"
                className="inline-flex items-center gap-1.5 font-medium text-violet-800 [.dark_&]:text-violet-300"
              >
                <Layers className="h-3.5 w-3.5" />
                คลังเทมเพลต
              </Link>
              <Link
                href="/pricing"
                className="transition-colors hover:text-white"
                style={{ color: "var(--ui-text-secondary)" }}
              >
                แพ็กเกจ & ราคา
              </Link>
              <Link
                href="/docs"
                className="transition-colors hover:text-white"
                style={{ color: "var(--ui-text-secondary)" }}
              >
                วิธีใช้งาน
              </Link>
            </nav>
          </div>

          <div className="flex items-center gap-1.5 whitespace-nowrap sm:gap-2.5">
            <Link
              href="/login?redirect_url=%2Fstyles"
              className="rounded-lg border px-2 py-2 sm:px-3.5 text-xs font-medium transition-colors hover:bg-white/5 sm:text-sm"
              style={{
                borderColor: "var(--ui-btn-border)",
                color: "var(--ui-text-primary)",
              }}
            >
              เข้าสู่ระบบ
            </Link>
            <Link
              href="/register?redirect_url=%2Fstyles"
              className="rounded-lg bg-[#8B5CF6] px-2 py-2 sm:px-3.5 text-xs font-semibold text-[#fff] transition-colors hover:bg-[#7C3AED] sm:text-sm"
            >
              ทดลองใช้ฟรี
            </Link>
          </div>
        </div>
      </header>

      <main className="flex-1">{children}</main>
    </div>
  );
}
