"use client";

import { useEffect } from "react";
import Link from "next/link";
import { trackEvent } from "@/lib/client-telemetry";
import { GRANT_BANNER_LINK, grantBannerCopy } from "@/lib/grant-expiry-reminders";
import type { MeData } from "@/lib/use-me";

/**
 * "Your coupon plan ends soon", the one strip besides the failed payment that Create keeps. Same words, link and
 * events as `GrantExpiryBanner` on the old dashboard, which is drawn for a dark page.
 */
export function GrantStrip({ grant }: { grant: NonNullable<MeData["expiringGrant"]> }) {
  const { plan, daysLeft, expiresAt } = grant;
  const properties = { surface: "dashboard", plan, daysLeft };
  useEffect(() => {
    const key = `hero-grant-banner-viewed:dashboard:${expiresAt}`;
    try {
      if (sessionStorage.getItem(key)) return;
      sessionStorage.setItem(key, "1");
    } catch {
      // Storage denied: counted once per visit to the page.
    }
    trackEvent("grant_expiry_banner_viewed", { properties: { surface: "dashboard", plan, daysLeft } });
  }, [plan, daysLeft, expiresAt]);
  return (
    <div className="cr-grant" data-testid="grant-expiry-banner-create">
      <p>{grantBannerCopy(plan, daysLeft)}</p>
      <Link
        className="pk-lk"
        href={`${GRANT_BANNER_LINK}&surface=dashboard`}
        onClick={() => trackEvent("grant_expiry_banner_clicked", { properties })}
      >
        ต่อสิทธิ์ต่อเนื่อง
      </Link>
    </div>
  );
}
