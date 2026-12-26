import { auth } from "@clerk/nextjs/server";
import { getPlanConfig } from "@/lib/plan-config";
import { foundingStatus, isFoundingMember } from "@/lib/founding";
import { prisma } from "@/lib/prisma";
import { preserveTrialOnConvertEnabled } from "@/lib/preserve-trial";
import {
  parseCancelReturnParams,
  promptpayMonthlyEnabled,
  promptpayMonthlyOffered,
} from "@/lib/promptpay-monthly";
import { resolveUserExpiringGrantBanner } from "@/lib/grant-expiry-reminders.server";
import type { ExpiringGrantBannerInfo } from "@/lib/grant-expiry-reminders";
import { PricingLook } from "./pricing-look";
import { GuestPricing } from "./guest-pricing";
import { newHomeState } from "@/lib/new-home.server";

/**
 * Server-rendered convert page. The h1 and plan prices must be in the first
 * HTML so LCP is the heading, not a blank client-only shell waiting on JS
 * (prod p75 was ~26s when this route suspended with an empty fallback).
 */
/** HERO-61 + HERO-99: resolve founding-member eligibility and expiring GRANT banner
 *  in one server pass. Display-only and fail-closed on error. */
async function viewerPricingContext(): Promise<{
  guest?: boolean;
  foundingMember: boolean;
  expiringGrant: ExpiringGrantBannerInfo | null;
}> {
  try {
    const { userId: clerkId } = await auth();
    if (!clerkId) return { guest: true, foundingMember: false, expiringGrant: null };
    const user = await prisma.user.findUnique({ where: { clerkId }, select: { id: true } });
    if (!user) return { foundingMember: false, expiringGrant: null };
    const [foundingMember, expiringGrant] = await Promise.all([
      isFoundingMember(user.id),
      resolveUserExpiringGrantBanner(user.id),
    ]);
    return { foundingMember, expiringGrant };
  } catch {
    return { foundingMember: false, expiringGrant: null };
  }
}

export default async function PricingPage({
  searchParams,
}: {
  searchParams: Promise<{
    payment?: string;
    source?: string;
    period?: string;
    cycle?: string;
    method?: string;
    plan?: string;
  }>;
}) {
  const [plans, founding, viewerContext, params, offeredPro, offeredBusiness] = await Promise.all([
    getPlanConfig(),
    foundingStatus(),
    viewerPricingContext(),
    searchParams,
    promptpayMonthlyOffered("PRO"),
    promptpayMonthlyOffered("BUSINESS"),
  ]);
  // ADR 0066 — the whitelist also doubles as the generic `?method=promptpay` preselect
  // reader (e.g. the past-due banner link); `plan` only matters for the cancel-return
  // banner. Flag off -> promptpayMonthlyOffered() short-circuits before any config/DB read.
  const cancelReturn = parseCancelReturnParams(params);
  // HERO-113: also accept `?cycle=annual|monthly` (used by HERO-111 checkout recovery links)
  // when `?period=` is absent, strictly whitelisted to the two billing periods.
  const resolvedPreferredPeriod =
    cancelReturn.period
    ?? (params.cycle === "annual" || params.cycle === "monthly" ? params.cycle : null);
  const View = viewerContext.guest && newHomeState() === "on" ? GuestPricing : PricingLook;
  return (
    <View
      heading={(
        <div className="mx-auto max-w-6xl px-4 pt-4 md:px-6 md:pt-5">
          <div className="mb-3 text-center md:mb-4">
            <p
              className="text-[12px] font-semibold uppercase tracking-[.14em]"
              style={{ fontFamily: "var(--font-kanit), Kanit, sans-serif", color: "#B9A6FF" }}
            >
              อัปเกรดแผน
            </p>
            <h1
              className="mt-1 text-2xl font-bold sm:text-3xl md:text-4xl"
              style={{ fontFamily: "var(--font-kanit), Kanit, sans-serif", color: "var(--ui-text-primary)" }}
            >
              เลือกแพ็กที่ใช่
            </h1>
          </div>
        </div>
      )}
      initialPlans={plans}
      initialFounding={founding}
      foundingMember={viewerContext.foundingMember}
      expiringGrant={viewerContext.expiringGrant}
      paymentResult={params.payment ?? null}
      acquisitionSource={params.source ?? null}
      preferredPeriod={resolvedPreferredPeriod}
      minuteQuotaEnabled={process.env.MINUTE_QUOTA === "1"}
      // #348 — the promise on the trial band is only shown when the billing
      // code actually keeps the remaining days. Same helper the server uses.
      preserveTrialOnConvert={preserveTrialOnConvertEnabled()}
      // ADR 0066 — PromptPay monthly 30-day term (Task 2).
      monthlyPromptpayOffered={{ PRO: offeredPro, BUSINESS: offeredBusiness }}
      promptpayMonthlyEnabledFlag={promptpayMonthlyEnabled()}
      cancelReturn={cancelReturn}
    />
  );
}
