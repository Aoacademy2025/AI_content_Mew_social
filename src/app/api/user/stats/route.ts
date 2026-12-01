import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/clerk-auth";
import { prisma } from "@/lib/prisma";
import { FREE_LIMITS, isPaid as isPaidPlan } from "@/lib/plan-limits";
import { apiError } from "@/lib/api-error";
import { classifyEntitlement } from "@/lib/entitlements";
import { resolvePaidEquivalentEntitlement } from "@/lib/paid-equivalent-entitlement.server";
import { resolveUserExpiringGrantBanner } from "@/lib/grant-expiry-reminders.server";

export async function GET() {
  try {
    const authUser = await getCurrentUser();
    if (!authUser) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const userId = authUser.id;
    const now = new Date();

    const [
      paidEquivalent,
      expiringGrant,
      activeMcpTokensCount,
      styleCount,
      contentCount,
      videoCount,
      recentContents,
      recentVideos,
    ] =
      await Promise.all([
        resolvePaidEquivalentEntitlement(userId, now),
        resolveUserExpiringGrantBanner(userId, now),
        prisma.mcpToken.count({
          where: {
            userId,
            revokedAt: null,
            OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
          },
        }),
        prisma.style.count({ where: { userId } }),
        prisma.content.count({ where: { userId } }),
        prisma.video.count({ where: { userId } }),
        prisma.content.findMany({
          where: { userId },
          orderBy: { createdAt: "desc" },
          take: 5,
          select: { id: true, headline: true, createdAt: true, language: true },
        }),
        prisma.video.findMany({
          where: { userId },
          orderBy: { createdAt: "desc" },
          take: 5,
          select: { id: true, status: true, createdAt: true, avatarModel: true, script: true, content: { select: { headline: true } } },
        }),
      ]);

    const entitlement = classifyEntitlement(authUser);
    const plan = paidEquivalent.canUsePaidFeatures
      ? paidEquivalent.effectivePlan
      : entitlement.effectivePlan;
    const isPaid = isPaidPlan(plan);

    const effectiveExpiry = paidEquivalent.canUsePaidFeatures
      ? paidEquivalent.expiresAt
      : entitlement.expiresAt;
    const proExpiresAt = isPaid ? effectiveExpiry?.toISOString() ?? null : null;

    return NextResponse.json({
      plan,
      isPaidEquivalent: paidEquivalent.canUsePaidFeatures,
      activeMcpTokensCount,
      hasActiveMcpToken: activeMcpTokensCount > 0,
      proExpiresAt,
      expiringGrant,
      styleCount,
      contentCount,
      videoCount,
      limits: isPaid
        ? { styles: null, contents: null, images: null }
        : { styles: FREE_LIMITS.styles, contents: FREE_LIMITS.contents, images: null },
      recentContents,
      recentVideos,
    });
  } catch (error) {
    return apiError({ route: "user/stats", error });
  }
}
