import "server-only";

import { auth } from "@clerk/nextjs/server";
import type { AiTemplate, AiTemplateVersion, Prisma } from "@prisma/client";
import { templateStoreEnabled, isTemplateDetailPath, type TemplateOffer } from "@/lib/ai-template-contract";
import { getCurrentUser } from "@/lib/clerk-auth";
import { ensureMonthlyGrant } from "@/lib/credits";
import { syncUserEntitlement } from "@/lib/entitlements";
import { isServiceActorRequest } from "@/lib/mcp/service-actor";
import { resolvePaidEquivalentEntitlement } from "@/lib/paid-equivalent-entitlement.server";
import { prisma } from "@/lib/prisma";
import { USAGE_PERIOD_DAYS } from "@/lib/usage-limits";

export type TemplateViewer = { id: string; clerkId: string };

// getCurrentUser can also resolve a server-side service actor. ZIP ownership
// and admin actions here require a corresponding active browser session.
export async function templateSession() {
  const { userId } = await auth();
  if (!userId) return { status: 401 as const };
  if (await isServiceActorRequest()) return { status: 403 as const };
  const user = await getCurrentUser();
  if (!user || user.suspended || user.clerkId !== userId) return { status: 403 as const };
  return { status: 200 as const, viewer: { id: user.id, clerkId: userId } };
}

export async function templateAccount(tx: Prisma.TransactionClient, viewer: TemplateViewer) {
  return tx.user.findFirst({
    where: { id: viewer.id, clerkId: viewer.clerkId, suspended: false },
    select: { plan: true, role: true, trialEndsAt: true, subStatus: true },
  });
}

export function publishedTemplateVersion(template: AiTemplate & { currentVersion: AiTemplateVersion | null }) {
  const version = template.currentVersion;
  return template.isPublished && version?.publishedAt && !version.withdrawnAt
    && version.templateId === template.id ? version : null;
}

// Both the detail page and the debit use this snapshot. Reservations have
// already left these buckets. A paid-looking plan label alone proves nothing.
export async function templateWallet(tx: Prisma.TransactionClient, viewer: TemplateViewer) {
  const account = await templateAccount(tx, viewer);
  if (!account) return null;
  const now = new Date();
  const eligible = account.plan !== "FREE" && account.subStatus !== "trialing"
    && (!account.trialEndsAt || account.trialEndsAt <= now)
    && (await resolvePaidEquivalentEntitlement(viewer.id, now, undefined, tx)).effectivePlan === account.plan;
  if (eligible) await ensureMonthlyGrant(viewer.id, { tx, now });

  const wallet = await tx.creditBalance.findUnique({ where: { userId: viewer.id } });
  const promo = await tx.promotionalCreditGrant.aggregate({
    where: { userId: viewer.id, remainingAmount: { gt: 0 }, expiresAt: { gt: now } },
    _sum: { remainingAmount: true },
  });
  const age = wallet?.grantedResetAt ? now.getTime() - wallet.grantedResetAt.getTime() : Infinity;
  const includeMonthly = eligible && age >= 0 && age < USAGE_PERIOD_DAYS * 86_400_000;
  const balance = (includeMonthly ? wallet?.granted ?? 0 : 0)
    + (wallet?.purchased ?? 0) + (promo._sum.remainingAmount ?? 0);
  return { balance, now, includeMonthly };
}

export async function getTemplateOffer(slug: string): Promise<TemplateOffer | null> {
  const session = await templateSession();
  if (session.status !== 200) return null;
  const { viewer } = session;
  await syncUserEntitlement(viewer.id);
  return prisma.$transaction(async tx => {
    const wallet = await templateWallet(tx, viewer);
    if (!wallet) return null;
    const owned = await tx.aiTemplateUnlock.findFirst({
      where: { userId: viewer.id, template: { slug } }, select: { id: true },
    });
    return { owned: Boolean(owned), balance: wallet.balance, creditsLive: process.env.CREDITS_LIVE === "1" };
  });
}

export function templateSameOrigin(request: Request) {
  const site = process.env.NEXTAUTH_URL || process.env.NEXT_PUBLIC_APP_URL || request.url;
  const expected = new URL(site);
  return (expected.protocol === "https:" || expected.protocol === "http:")
    && request.headers.get("origin") === expected.origin;
}

// Omitted means current. Reject duplicate, empty and unrelated parameters so
// there is no client-selected user, storage key or ambiguous version fallback.
export function templateVersionParam(request: Request) {
  const params = new URL(request.url).searchParams;
  if (params.size === 0) return undefined;
  const id = params.get("versionId");
  return params.size === 1 && id && id.length <= 128 ? id : null;
}

function ownership(viewer: TemplateViewer) {
  return { userId: viewer.id, user: { clerkId: viewer.clerkId, suspended: false } };
}

// Delisting blocks new sales and public viewing only. Every released, safe
// version belongs to an existing owner, including updates after a downgrade.
export function ownedTemplateVersion(viewer: TemplateViewer, slug: string, versionId?: string) {
  return prisma.aiTemplateVersion.findFirst({
    where: {
      ...(versionId ? { id: versionId } : { currentFor: { slug } }),
      template: { slug, unlocks: { some: ownership(viewer) } },
      publishedAt: { not: null }, withdrawnAt: null,
    },
  });
}

export function getMyTemplates(viewer: TemplateViewer) {
  return prisma.aiTemplateUnlock.findMany({
    where: ownership(viewer),
    orderBy: { createdAt: "desc" },
    select: {
      price: true, createdAt: true, versionId: true,
      template: {
        select: {
          slug: true, title: true, category: true, currentVersionId: true,
          versions: {
            where: { publishedAt: { not: null }, withdrawnAt: null },
            select: { id: true, version: true, zipBytes: true, releaseNotes: true },
            orderBy: { publishedAt: "desc" },
          },
        },
      },
    },
  });
}

// Explicit public projection for both HTML and the React Server Component payload.
// A current pointer alone is insufficient if a release belongs to another listing.
export async function getPublicTemplates(slug?: string) {
  if (!templateStoreEnabled) return [];
  const rows = await prisma.aiTemplate.findMany({
    where: { slug, isPublished: true, currentVersion: { publishedAt: { not: null }, withdrawnAt: null } },
    orderBy: [{ launchNumber: { sort: "asc", nulls: "last" } }, { title: "asc" }],
    select: {
      id: true, slug: true, launchNumber: true, title: true, category: true, price: true,
      description: true, tools: true, requirements: true, externalCosts: true,
      currentVersion: { select: { id: true, templateId: true, version: true, zipBytes: true } },
    },
  });
  return rows.flatMap(({ currentVersion: v, id, ...listing }) =>
    v && v.templateId === id && isTemplateDetailPath("/templates/" + listing.slug)
      ? [{ ...listing, versionId: v.id, version: v.version, zipBytes: v.zipBytes }]
      : []);
}

export type PublicTemplate = Awaited<ReturnType<typeof getPublicTemplates>>[number];
