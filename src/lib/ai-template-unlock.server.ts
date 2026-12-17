import { templateStoreEnabled } from "@/lib/ai-template-contract";
import "server-only";

import { randomUUID } from "node:crypto";
import type { Prisma } from "@prisma/client";
import type { TemplateConfirmation, TemplateUnlockResponse } from "@/lib/ai-template-contract";
import { openTemplateFile } from "@/lib/ai-template-storage.server";
import {
  publishedTemplateVersion, templateAccount, templateWallet, type TemplateViewer,
} from "@/lib/ai-templates.server";
import { serializeCreditFunding, spendCreditsInTransaction, type CreditFunding } from "@/lib/credits";
import { syncUserEntitlement } from "@/lib/entitlements";
import { prisma } from "@/lib/prisma";
import { withTransientSqliteRetry } from "@/lib/sqlite-retry";

type Result = { status: number; body: TemplateUnlockResponse };
const owned: Result = { status: 200, body: { ok: true, alreadyOwned: true } };
const forbidden: Result = { status: 403, body: { ok: false, error: "forbidden" } };
const unavailable: Result = { status: 503, body: { ok: false, error: "unavailable" } };

async function lookup(
  db: Prisma.TransactionClient, viewer: TemplateViewer, slug: string, confirmation: TemplateConfirmation,
) {
  const template = await db.aiTemplate.findUnique({
    where: { slug }, include: {
      currentVersion: true, unlocks: { where: { userId: viewer.id }, select: { id: true } },
    },
  });
  if (template?.unlocks.length) return { result: owned };
  const version = template && publishedTemplateVersion(template);
  if (!template || !version) {
    return { result: { status: 404, body: { ok: false, error: "not_available" } } as const };
  }
  if (template.price !== confirmation.expectedPrice || version.id !== confirmation.versionId) {
    return { result: { status: 409, body: { ok: false, error: "offer_changed" } } as const };
  }
  if (template.price > 0 && process.env.CREDITS_LIVE !== "1") {
    return { result: { status: 503, body: { ok: false, error: "credits_disabled" } } as const };
  }
  return { template, version };
}

export async function unlockTemplate(
  viewer: TemplateViewer, slug: string, confirmation: TemplateConfirmation,
): Promise<Result> {
  if (!templateStoreEnabled) return { status: 404, body: { ok: false, error: "not_available" } };
  async function attempt(): Promise<Result> {
    const offer = await lookup(prisma, viewer, slug, confirmation);
    if (offer.result) return offer.result;
    const zip = await openTemplateFile(offer.version, "zip");
    try {
      if (offer.template.price > 0) await syncUserEntitlement(viewer.id);
      return await prisma.$transaction(async (tx): Promise<Result> => {
        if (!await templateAccount(tx, viewer)) return forbidden;
        const current = await lookup(tx, viewer, slug, confirmation);
        if (current.result) return current.result;
        const { template, version } = current;
        const { price } = template;
        await zip.assertReady(version);
        let ledgerId: string | null = null;
        let balanceAfter: number | undefined;
        let funding: CreditFunding = {
          fromGranted: 0, fromPromotional: 0, fromPurchased: 0, promotionalDebits: [], debits: [],
        };
        if (price > 0) {
          const wallet = await templateWallet(tx, viewer);
          if (!wallet) return forbidden;
          ledgerId = randomUUID();
          const spent = await spendCreditsInTransaction(tx, viewer.id, price, "ai-template:" + template.id,
            wallet.now, { includeMonthly: wallet.includeMonthly, ledgerId });
          if (!spent.ok) return {
            status: 402, body: {
              ok: false, error: "insufficient", balance: spent.balanceAfter, shortfall: price - spent.balanceAfter,
            },
          };
          funding = spent;
          balanceAfter = spent.balanceAfter;
        }
        await tx.aiTemplateUnlock.create({
          data: {
            userId: viewer.id, templateId: template.id, versionId: version.id, price, ledgerId,
            fromGranted: funding.fromGranted, fromPromotional: funding.fromPromotional,
            fromPurchased: funding.fromPurchased, creditFundingJson: serializeCreditFunding(funding),
          },
        });
        return { status: 200, body: { ok: true, alreadyOwned: false, balanceAfter } };
      });
    } finally {
      await zip.handle.close();
    }
  }

  try {
    // Every retry first reads ownership, then checks again under BEGIN IMMEDIATE.
    return await withTransientSqliteRetry(attempt, { maxAttempts: 3 });
  } catch {
    // A unique conflict rolls back the whole transaction. For that conflict or
    // an uncertain commit, recover only an existing right, never issue a debit.
    const prior = await prisma.aiTemplateUnlock.findFirst({
      where: { userId: viewer.id, user: { clerkId: viewer.clerkId, suspended: false }, template: { slug } },
      select: { id: true },
    });
    return prior ? owned : unavailable;
  }
}
