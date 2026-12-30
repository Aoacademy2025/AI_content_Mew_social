import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/clerk-auth";
import { apiError } from "@/lib/api-error";
import { limitsForPlan } from "@/lib/plan-limits";
import { syncUsageWindow } from "@/lib/usage-limits";
import { classifyEntitlement } from "@/lib/entitlements";
import { checkMinuteQuota } from "@/lib/minute-limits";
import { managedKieLaunchOn } from "@/lib/kie-image-guards";
import { isHeroAiBetaUser, isInternalAiTester, resolveHeroAiImageAccess } from "@/lib/internal-ai-access";
import { canUseNewEditor } from "@/lib/studio-editor.server";
import { canSeeNewLook } from "@/lib/studio-look.server";
import { resolveHeroScriptAccess } from "@/lib/hero-script-rollout.server";
import { decideBrandLibraryAccess, resolveBrandVisualAccess } from "@/lib/brand-visual-rollout.server";
import { getStarterAiImageAllowanceStatus } from "@/lib/starter-ai-image-allowance.server";
import { shouldDefaultToRecommendedAutoMix } from "@/lib/automix-plan";
import { resolvePaidEquivalentEntitlement } from "@/lib/paid-equivalent-entitlement.server";
import { resolveFirstClipPath, resolveFirstClipProgress } from "@/lib/first-clip-path.server";
import { resolveManagedStockAccess } from "@/lib/managed-stock.server";
import { promptpayMonthlyEnabled } from "@/lib/promptpay-monthly";
import { resolveUserExpiringGrantBanner } from "@/lib/grant-expiry-reminders.server";

export async function GET() {
  try {
    const authUser = await getCurrentUser();
    if (!authUser) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    // `authUser` is the row `getCurrentUser()` just read, and it carries every
    // column. Projecting it here instead of re-`SELECT`ing the same row (A3
    // §A3.2 step 2) must keep the response to EXACTLY the fields this route has
    // always selected — the list below is that `select`, field for field.
    // Nothing outside it may be added: the full row also holds the account's
    // provider API keys, and `safeUser` below is spread straight into the body.
    const user = {
      id: authUser.id,
      name: authUser.name,
      email: authUser.email,
      role: authUser.role,
      plan: authUser.plan,
      usageCount: authUser.usageCount,
      usageLimit: authUser.usageLimit,
      usagePeriodStartedAt: authUser.usagePeriodStartedAt,
      avatar: authUser.avatar,
      cancelAtPeriodEnd: authUser.cancelAtPeriodEnd,
      cancelAt: authUser.cancelAt,
      trialStartedAt: authUser.trialStartedAt,
      trialEndsAt: authUser.trialEndsAt,
      subStatus: authUser.subStatus,
      stripeSubscriptionId: authUser.stripeSubscriptionId,
      billingPeriod: authUser.billingPeriod,
      planExpiresAt: authUser.planExpiresAt,
    };

    const entitlement = classifyEntitlement(authUser);
    const limits = limitsForPlan((user as any).plan ?? "FREE");
    const usage = await syncUsageWindow(authUser.id);
    let minuteFields: { minuteQuota: true; minutesUsed: number; minutesLimit: number } | Record<string, never> = {};
    if (process.env.MINUTE_QUOTA === "1") {
      const mq = await checkMinuteQuota(authUser.id);
      minuteFields = {
        minuteQuota: true,
        minutesUsed: mq.used,
        minutesLimit: mq.used + mq.remaining,
      };
    }
    // Managed-kie launch state (both server flags on) — independent of plan/admin.
    // Task 7 badge: lets the client tell "not launched yet" (เร็ว ๆ นี้) apart from
    // "launched but not paid" (อัปเกรดเพื่อใช้ภาพ AI) for locked AI-image UI.
    const managedKieOn = managedKieLaunchOn();
    const internalAiTester = isInternalAiTester(authUser);
    const heroAiBeta = isHeroAiBetaUser(authUser);
    const canHaveExpiringGrant =
      authUser.role !== "ADMIN"
      && !authUser.suspended
      && authUser.plan !== "FREE"
      && !(
        authUser.stripeSubscriptionId
        && (authUser.subStatus === "active" || authUser.subStatus === "trialing")
        && !authUser.cancelAtPeriodEnd
      );
    // Public-launch eligibility (Task 5 consumes this for the editor's Hero AI
    // Image UI): beta cohort OR HERO_AI_IMAGE_PUBLIC=1 + PRO/BUSINESS (active
    // trial included — see isHeroAiImageEligible's doc comment for why).
    const [paidEquivalent, heroAiImageAccess, heroScriptAccess, brandVisualAccess, starterAllowance, firstClipPath, managedStockAccess, expiringGrant] = await Promise.all([
      resolvePaidEquivalentEntitlement(authUser.id),
      resolveHeroAiImageAccess(authUser),
      resolveHeroScriptAccess(authUser),
      resolveBrandVisualAccess(authUser),
      getStarterAiImageAllowanceStatus(authUser.id),
      resolveFirstClipPath({ id: authUser.id, email: authUser.email, role: authUser.role }),
      // Managed stock B-roll (#297, ADR 0025). Flag off → { eligible: false } with
      // no extra query, and the `managedStock` field below is omitted entirely.
      resolveManagedStockAccess(authUser, {
        hasOwnPexelsKey: Boolean(authUser.pexelsKey),
        hasOwnPixabayKey: Boolean(authUser.pixabayKey),
      }),
      canHaveExpiringGrant
        ? resolveUserExpiringGrantBanner(authUser.id).catch(() => null)
        : Promise.resolve(null),
    ]);
    // Day-one dashboard stepper (#305): only accounts still on the path need the
    // extra project-status read, so nobody else pays for it on this hot route.
    const firstClipProgress = firstClipPath.onPath
      ? await resolveFirstClipProgress(authUser.id)
      : null;
    const heroAiImageEligible = heroAiImageAccess.canUse;
    // Recovery and exact rerender remain available for already-pinned projects
    // when new Brand Visual admission is rolled back. Funding disclosure must
    // therefore be independent from the live cohort flag.
    // Managed-kie: is AI image generation un-gated for THIS user? True for paid
    // (PRO/BUSINESS) plans only when both flags are on. Admins always have access
    // (client mirrors already OR this with an isAdmin check), so this is the
    // paid-user signal specifically. Mirrors the server gate in fetch-stock.
    const kiePaidUnlocked = internalAiTester &&
      managedKieOn && ((user as any).plan === "PRO" || (user as any).plan === "BUSINESS");
    const recommendedAutoMixDefault = shouldDefaultToRecommendedAutoMix({
      effectivePlan: paidEquivalent.canUsePaidFeatures
        ? paidEquivalent.effectivePlan
        : entitlement.effectivePlan,
      heroAiImageEligible,
      brandVisualAllowed: brandVisualAccess.canUse,
    });

    // ADR 0059: the Brand Library is its own capability — only the master switch
    // and a suspension close it. The Editor reads this to decide whether to show
    // the Brand surfaces at all; `brandVisualAllowed` stays the AI-image gate.
    const brandLibraryAccess = decideBrandLibraryAccess(authUser);

    const { stripeSubscriptionId, ...safeUser } = user as typeof user & { stripeSubscriptionId: string | null };
    return NextResponse.json({
      ...safeUser,
      // ADR 0066: PROMPTPAY_MONTHLY is a server-only flag (no NEXT_PUBLIC_ twin).
      // This is the one runtime surface that delivers it to the dashboard chrome —
      // a plain env read, no DB query — so a client component (PastDueBanner) can
      // read it per-request instead of through a prop baked in by the (dashboard)
      // layout, which Next statically prerenders (that would freeze the flag at
      // build time and break the env-only rollback).
      promptpayMonthly: promptpayMonthlyEnabled(),
      // Boolean only — the Stripe subscription id itself never reaches the browser.
      // Pricing needs it to tell a converted `trialing` subscriber (#348) apart
      // from a plain unpaid trial.
      hasStripeSubscription: Boolean(stripeSubscriptionId),
      effectivePlan: paidEquivalent.canUsePaidFeatures ? paidEquivalent.effectivePlan : entitlement.effectivePlan,
      usageCount: usage?.usageCount ?? user.usageCount,
      usageLimit: usage?.usageLimit ?? limits.clips,
      usagePeriodStartedAt: usage?.usagePeriodStartedAt ?? (user as any).usagePeriodStartedAt,
      usageResetAt: usage?.resetAt ?? null,
      kiePaidUnlocked,
      recommendedAutoMixDefault,
      // Public users keep seeing the existing "เร็ว ๆ นี้" state even while the
      // managed provider is enabled for the internal beta.
      managedKieOn: internalAiTester && managedKieOn,
      internalAiTester,
      heroAiBeta,
      templateTeam: heroAiBeta && !authUser.suspended,
      newLookAvailable: canSeeNewLook(authUser),
      newEditorAvailable: canUseNewEditor(authUser),
      heroAiImageEligible,
      firstClipPath: firstClipPath.onPath,
      firstClipPathReason: firstClipPath.reason,
      firstClipProgress,
      // UX (c) — the Step-2 nudge to bring your own key is only shown AFTER the
      // first completed export, which is exactly the First-Clip Path's
      // "has_completed_video" exit reason. Omitted when the flag is off.
      ...(managedStockAccess.eligible
        ? {
            managedStock: {
              active: true,
              brollKeyHint: firstClipPath.reason === "has_completed_video",
            },
          }
        : {}),
      heroScriptAllowed: heroScriptAccess.canUse,
      heroScriptPreview: heroScriptAccess.canPreview,
      heroScriptCohort: heroScriptAccess.cohort,
      brandLibraryAllowed: brandLibraryAccess.canUse,
      brandVisualAllowed: brandVisualAccess.canUse,
      brandVisualCohort: brandVisualAccess.cohort,
      brandVisualRolloutBucket: brandVisualAccess.bucket,
      paidEquivalent: {
        ...paidEquivalent,
        expiresAt: paidEquivalent.expiresAt?.toISOString() ?? null,
      },
      featureAccess: {
        heroAiImage: heroAiImageAccess,
        heroAiScript: {
          mode: heroScriptAccess.mode,
          source: heroScriptAccess.entitlementSource,
          effectivePlan: heroScriptAccess.effectivePlan,
          reason: heroScriptAccess.reason,
          canUse: heroScriptAccess.canUse,
          canPreview: heroScriptAccess.canPreview,
        },
        brandLibrary: {
          reason: brandLibraryAccess.reason,
          canUse: brandLibraryAccess.canUse,
        },
        brandVisual: {
          mode: brandVisualAccess.mode,
          source: brandVisualAccess.entitlementSource,
          reason: brandVisualAccess.reason,
          canUse: brandVisualAccess.canUse,
          rolloutBucket: brandVisualAccess.bucket,
        },
      },
      starterAiImageAllowance: starterAllowance ? {
        ...starterAllowance,
        windowStartedAt: starterAllowance.windowStartedAt.toISOString(),
        windowEndsAt: starterAllowance.windowEndsAt.toISOString(),
      } : null,
      expiringGrant,
      ...minuteFields,
    }, {
      headers: {
        // This response carries plan, credits and rollout admission. A browser
        // must revalidate it after a deploy instead of retaining an older JSON
        // shape that can hide newly-enabled Editor capabilities.
        "Cache-Control": "private, no-store, max-age=0",
      },
    });
  } catch (error) {
    return apiError({ route: "user/me", error });
  }
}
