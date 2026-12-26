"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { DashboardLayout } from "@/components/layout/dashboard-layout";
import { anuphan } from "@/components/layout/poster/poster-font";
import "@/components/layout/poster/poster.css";
import PricingPage from "@/components/prices/pricing-page";
import { usePricing, type PricingProps } from "@/components/prices/use-pricing";

/** Skip account effects only on the public price list, even if the route layout is reused. */
export function GuestPricingFrame({ children }: { children: React.ReactNode }) {
  return usePathname() === "/pricing" ? children : <DashboardLayout>{children}</DashboardLayout>;
}

/** Server-confirmed visitor. Keep prices in the first HTML and account controls off the page. */
export function GuestPricing(props: PricingProps) {
  const pricing = usePricing(props, { poster: true, guest: true });
  const back = encodeURIComponent(`/pricing?period=${pricing.period}`);
  return (
    <div className={`pk pr-guest ${anuphan.variable}`}>
      <nav aria-label="เมนูหลัก">
        <Link href="/" aria-label="HERO AI Creator Studio หน้าแรก" prefetch={false}>
          {/* eslint-disable-next-line @next/next/no-img-element -- the drawn logo */}
          <img src="/brand/logo-row.svg" alt="" width={261} height={24} />
        </Link>
        <Link href="/styles" prefetch={false}>สไตล์</Link>
        <Link href="/docs" prefetch={false}>คู่มือ</Link>
        <Link href={`/login?redirect_url=${back}`} prefetch={false}>เข้าสู่ระบบ</Link>
      </nav>
      <main><PricingPage pricing={pricing} /></main>
    </div>
  );
}
