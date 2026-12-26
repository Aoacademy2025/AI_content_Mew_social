import type { Metadata, Viewport } from "next";
import { Inter } from "next/font/google";
import "./globals.css";
import { ClerkProvider } from "@clerk/nextjs";
import { Providers } from "@/components/providers";
import { Toaster } from "sonner";
import { RouteProgress } from "@/components/layout/route-progress";
import { TelemetryProvider } from "@/components/telemetry/telemetry-provider";
import { MetaPixel } from "@/components/telemetry/meta-pixel";
import { StaleBundleGuard } from "@/components/stale-bundle-guard";
import { AppShellFonts } from "@/components/subtitle-fonts";
import { CLERK_WORDS } from "@/components/door/clerk-words";
import { newHomeState } from "@/lib/new-home.server";
import { NEW_ICONS, OLD_ICONS } from "@/lib/site-icons";

const inter = Inter({ subsets: ["latin"] });
/** The new public pages are for everyone: the tab icon and the words in the sign-in form go with them. */
const newHome = newHomeState() === "on";

export const metadata: Metadata = {
  title: "HERO AI Creator Studio",
  description: "AI-Powered Content, Built for Creators.",
  icons: newHome ? NEW_ICONS : OLD_ICONS,
};

// viewport-fit=cover so env(safe-area-inset-*) is non-zero on notched devices
// (the mobile bottom-tabs pad by safe-area-inset-bottom). Zoom + theme untouched.
export const viewport: Viewport = {
  viewportFit: "cover",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <ClerkProvider {...(newHome && { localization: CLERK_WORDS })}>
    <html lang="th" suppressHydrationWarning>
      <head>
        <AppShellFonts />
      </head>
      <body className={inter.className}>
        <Providers>
          <MetaPixel />
          <TelemetryProvider />
          <StaleBundleGuard />
          <RouteProgress />
          {children}
          <Toaster
            position="bottom-center"
            expand={false}
            visibleToasts={4}
            toastOptions={{
              style: {
                background: "rgba(18, 18, 26, 0.92)",
                backdropFilter: "blur(16px)",
                border: "1px solid rgba(255,255,255,0.08)",
                borderRadius: "14px",
                color: "#e2e8f0",
                fontSize: "13px",
                fontWeight: 500,
                padding: "12px 16px",
                boxShadow: "0 8px 32px rgba(0,0,0,0.5), 0 0 0 1px rgba(255,255,255,0.04)",
                minWidth: "260px",
                maxWidth: "400px",
              },
              classNames: {
                success: "!border-emerald-500/30 !shadow-[0_8px_32px_rgba(0,0,0,0.5),0_0_16px_rgba(16,185,129,0.12)]",
                error:   "!border-red-500/30    !shadow-[0_8px_32px_rgba(0,0,0,0.5),0_0_16px_rgba(239,68,68,0.12)]",
                warning: "!border-amber-500/30  !shadow-[0_8px_32px_rgba(0,0,0,0.5),0_0_16px_rgba(245,158,11,0.12)]",
                info:    "!border-blue-500/30   !shadow-[0_8px_32px_rgba(0,0,0,0.5),0_0_16px_rgba(59,130,246,0.12)]",
              },
            }}
          />
        </Providers>
      </body>
    </html>
    </ClerkProvider>
  );
}
