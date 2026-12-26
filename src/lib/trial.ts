import crypto from "crypto";
import { Prisma, type User } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { extendVideoExpiryForPlan } from "@/lib/plan-helpers";
import { createNotification } from "@/lib/notifications";
import { usageWindowForPlan } from "@/lib/usage-limits";
import {
  excludeLiveTrialingSubscriptionWhere,
  preserveTrialOnConvertEnabled,
} from "@/lib/preserve-trial";
import { recordTrialExpiredTelemetry } from "@/lib/trial-expired-telemetry";

export { TRIAL_MINUTES } from "@/lib/plan-limits";

export const TRIAL_DAYS_PUBLIC = 7;
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Normalize + hash an email for the UsedTrialEmail guard (MON-5). Hashed (not stored raw)
 * so a DB dump doesn't leak addresses; normalized (trim+lowercase) so casing tricks can't
 * dodge the guard.
 */
export function hashTrialEmail(email: string): string {
  return crypto.createHash("sha256").update(email.trim().toLowerCase()).digest("hex");
}

/** The columns a PRO trial of `days` starting `now` sets, on a new row and on an existing one. */
function trialColumns(days: number, now: Date) {
  const end = new Date(now.getTime() + days * DAY_MS);
  return {
    plan: "PRO" as const,
    planExpiresAt: end,
    trialStartedAt: now,
    trialEndsAt: end,
    ...usageWindowForPlan("PRO", now),
  };
}

function isUniqueViolation(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";
}

/**
 * Create a brand-new account WITH its public trial, as one step.
 *
 * A first page load fires several signed-in requests at once and Clerk's webhook arrives in the
 * same second. When the row came first and the trial after it, whoever read in between answered
 * "Free Plan" for an account whose trial was about to be granted. Here the row is born with the
 * trial on it, in one short batch with the e-mail's UsedTrialEmail record, so no reader can see
 * one without the other, and a failure leaves neither.
 *
 * - An e-mail that already had its trial (MON-5) gets a plain FREE account.
 * - Another request created the account first: `created` is false and `user` is that row.
 *
 * Existing accounts keep going through `grantTrial`.
 */
export async function createUserWithTrial(
  data: Prisma.UserUncheckedCreateInput & { clerkId: string },
): Promise<{ user: User; created: boolean }> {
  const emailHash = hashTrialEmail(data.email);
  const findExisting = async () =>
    (await prisma.user.findUnique({ where: { clerkId: data.clerkId } })) ??
    (await prisma.user.findUnique({ where: { email: data.email } }));

  try {
    const [user] = await prisma.$transaction([
      prisma.user.create({ data: { ...data, ...trialColumns(TRIAL_DAYS_PUBLIC, new Date()) } }),
      prisma.usedTrialEmail.create({ data: { emailHash } }),
    ]);
    return { user, created: true };
  } catch (error) {
    if (!isUniqueViolation(error)) throw error;
  }
  // Something was there already: the account itself, or only the record of its e-mail's trial.
  const existing = await findExisting();
  if (existing) return { user: existing, created: false };
  try {
    return { user: await prisma.user.create({ data }), created: true };
  } catch (error) {
    if (!isUniqueViolation(error)) throw error;
    const winner = await findExisting();
    if (winner) return { user: winner, created: false };
    throw error;
  }
}

/**
 * Grant a PRO trial of `days` — only if the user has NEVER trialed and isn't an active
 * subscriber. Atomic via a conditional updateMany (one trial per user, race-safe).
 *
 * Anti-farming (MON-5, 2026-07-07): trialStartedAt lives on the User row, which is
 * hard-deleted on account deletion (Clerk `user.deleted` webhook) — that alone would let
 * someone delete + re-register with the same email for an unlimited string of new trials.
 * UsedTrialEmail is a separate, User-independent table: checked BEFORE granting (blocks a
 * re-signup under a previously-used email even though the row is brand new) and written
 * right after a successful grant. It outlives the User row across delete/re-create.
 * Returns true if granted, false if skipped. A brand-new account does not come through here:
 * `createUserWithTrial` creates it with the trial already on it.
 */
export async function grantTrial(userId: string, days: number): Promise<boolean> {
  const now = new Date();

  const user = await prisma.user.findUnique({ where: { id: userId }, select: { email: true } });
  if (!user) return false;
  const emailHash = hashTrialEmail(user.email);

  const alreadyUsed = await prisma.usedTrialEmail.findUnique({ where: { emailHash } });
  if (alreadyUsed) return false;

  const res = await prisma.user.updateMany({
    where: {
      id: userId,
      trialStartedAt: null,                                   // never trialed
      OR: [{ subStatus: null }, { subStatus: { not: "active" } }], // not an active subscriber (null-safe)
    },
    data: trialColumns(days, now),
  });
  if (res.count !== 1) return false;

  // Race-safe: unique constraint on emailHash — a concurrent grant for the same email
  // (e.g. the webhook + lazy-create both firing) loses this insert but already lost the
  // updateMany above (trialStartedAt no longer null), so no double-grant either way.
  await prisma.usedTrialEmail.create({ data: { emailHash } }).catch(() => {});

  await extendVideoExpiryForPlan(userId, "PRO").catch(() => {});
  return true;
}

/**
 * Revert every unconverted, past-due trial to FREE and notify with the annual-upgrade prompt.
 * This is the downgrade the app otherwise lacks; scoped to trial users (trialEndsAt set) only —
 * paying customers cleared trialEndsAt on conversion, so they're never touched. Returns the count.
 */
export async function revertExpiredTrials(): Promise<number> {
  const now = new Date();
  // #348: a converted customer whose Stripe subscription is still `trialing` keeps
  // their remaining trial days INSIDE Stripe. They must never be swept here — the
  // trial-end invoice is what moves them to "active". `{}` while the flag is off.
  const liveSubscriptionGuard = excludeLiveTrialingSubscriptionWhere(preserveTrialOnConvertEnabled());
  const due = await prisma.user.findMany({
    where: {
      trialEndsAt: { not: null, lte: now },
      OR: [{ subStatus: null }, { subStatus: { not: "active" } }],
      ...liveSubscriptionGuard,
    },
    // minutesUsed is read BEFORE the revert — the FREE usage window below resets it to 0.
    select: { id: true, trialEndsAt: true, minutesUsed: true },
  });
  let reverted = 0;
  for (const u of due) {
    const res = await prisma.user.updateMany({
      // re-guard mirrors the outer query (idempotent + closes the TOCTOU where a user pays mid-loop)
      where: { id: u.id, trialEndsAt: { not: null, lte: now }, OR: [{ subStatus: null }, { subStatus: { not: "active" } }], ...liveSubscriptionGuard },
      data: {
        plan: "FREE",
        planExpiresAt: null,
        trialEndsAt: null,
        // Keep the expiry date the clearing above would otherwise destroy — cohort
        // reporting and the trial reminders both need to know WHEN the trial ended.
        trialEndedAt: u.trialEndsAt,
        ...usageWindowForPlan("FREE", now),
      },
    });
    if (res.count !== 1) continue;
    reverted++;
    await recordTrialExpiredTelemetry({ userId: u.id, minutesUsed: u.minutesUsed });
    await createNotification({
      userId: u.id,
      type: "LIMIT_REACHED",
      title: "ทดลอง PRO หมดอายุแล้ว",
      body: "อัปเกรดเป็นรายปีเพื่อใช้ฟีเจอร์ PRO ต่อ — รับราคาพิเศษที่หน้าราคา",
    }).catch(() => {});
  }
  return reverted;
}

/** UI helper — derive the trial display state from a user row. */
export function trialStatus(user: { trialStartedAt: Date | null; trialEndsAt: Date | null }): {
  active: boolean; daysLeft: number; hasUsedTrial: boolean;
} {
  const now = Date.now();
  const active = !!user.trialEndsAt && user.trialEndsAt.getTime() > now;
  const daysLeft = active ? Math.ceil((user.trialEndsAt!.getTime() - now) / DAY_MS) : 0;
  return { active, daysLeft, hasUsedTrial: !!user.trialStartedAt };
}
