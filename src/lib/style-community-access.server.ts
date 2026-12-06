import "server-only";

import { resolveEffectiveEntitlement } from "@/lib/entitlements";
import { resolvePaidEquivalentEntitlementWithHistory } from "@/lib/paid-equivalent-entitlement.server";
import { prisma } from "@/lib/prisma";
import {
  isStyleCommunityTeamMember,
  type StyleCommunityViewerContext,
} from "@/lib/style-community-access";

export async function resolveStyleCommunityViewerContext(
  userId: string | null | undefined,
  now: Date = new Date(),
): Promise<StyleCommunityViewerContext | null> {
  if (!userId) return null;
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      email: true,
      role: true,
      plan: true,
      suspended: true,
      usageCount: true,
      usageLimit: true,
      usagePeriodStartedAt: true,
      planExpiresAt: true,
      trialStartedAt: true,
      trialEndsAt: true,
      trialEndedAt: true,
      subStatus: true,
      stripeSubscriptionId: true,
      bundleGrantId: true,
      bundleSubscriptionId: true,
      bundleAccessExpiresAt: true,
      bundleStatus: true,
      bundleAmountThb: true,
      bundlePrimary: true,
    },
  });
  if (!user) return null;

  const [paidEquivalent, effective] = await Promise.all([
    resolvePaidEquivalentEntitlementWithHistory(
      {
        id: user.id,
        plan: user.plan,
        suspended: Boolean(user.suspended),
        planExpiresAt: user.planExpiresAt,
        stripeSubscriptionId: user.stripeSubscriptionId,
        subStatus: user.subStatus,
        bundleGrantId: user.bundleGrantId,
        bundleSubscriptionId: user.bundleSubscriptionId,
        bundleAccessExpiresAt: user.bundleAccessExpiresAt,
        bundleStatus: user.bundleStatus,
        bundleAmountThb: user.bundleAmountThb,
      },
      now,
      prisma,
    ),
    resolveEffectiveEntitlement(user, now, prisma),
  ]);

  const activeConversionTrial =
    !user.suspended
    && !paidEquivalent.decision.canUsePaidFeatures
    && effective.source === "TRIAL";

  return {
    userId: user.id,
    effectivePlan: effective.effectivePlan,
    suspended: Boolean(user.suspended),
    isInternalTeam: isStyleCommunityTeamMember(user),
    canUsePaidFeatures: paidEquivalent.decision.canUsePaidFeatures,
    activeConversionTrial,
  };
}
