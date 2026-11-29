import type { PaymentStatus, Plan } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { inferCreditsFromBaht } from "@/lib/credit-packs";

export type PlanPaymentConfirmation = {
  confirmed: boolean;
  status: PaymentStatus;
  plan: Plan;
  paidAt: Date | null;
};

export type CreditPaymentConfirmation = {
  confirmed: boolean;
  status: PaymentStatus | "PROCESSING";
  creditsGranted: number | null;
  paidAt: Date | null;
};

export function isStripeCheckoutSessionId(value: string): boolean {
  return value.startsWith("cs_") && value.length <= 255;
}

/**
 * Resolve a checkout result only from a plan-payment row owned by the caller.
 * Credit-pack purchases use periodDays=0 and must never confirm a plan upgrade.
 */
export async function findPlanPaymentConfirmation(
  userId: string,
  stripeSessionId: string,
): Promise<PlanPaymentConfirmation | null> {
  if (!userId || !isStripeCheckoutSessionId(stripeSessionId)) return null;

  const payment = await prisma.payment.findFirst({
    where: {
      userId,
      stripeSessionId,
      periodDays: { gt: 0 },
    },
    select: {
      status: true,
      plan: true,
      paidAt: true,
    },
  });

  if (!payment) return null;
  return {
    ...payment,
    confirmed: payment.status === "PAID",
  };
}

/**
 * Resolve a credit-pack checkout result owned by the caller.
 * Verifies settlement against both the credit-pack `Payment` row (`periodDays=0`)
 * and the idempotent `CreditLedger` row (`action = "pack:<sessionId>"`) so delayed
 * PromptPay QR webhooks never show a false-positive "confirmed" before settlement.
 */
export async function findCreditPaymentConfirmation(
  userId: string,
  stripeSessionId: string,
): Promise<CreditPaymentConfirmation | null> {
  if (!userId || !isStripeCheckoutSessionId(stripeSessionId)) return null;

  const [payment, ledger] = await Promise.all([
    prisma.payment.findFirst({
      where: {
        userId,
        stripeSessionId,
        periodDays: 0,
      },
      select: {
        status: true,
        amount: true,
        paidAt: true,
      },
    }),
    prisma.creditLedger.findFirst({
      where: {
        userId,
        kind: "purchase",
        action: `pack:${stripeSessionId}`,
      },
      select: {
        delta: true,
        createdAt: true,
      },
    }),
  ]);

  if (!payment && !ledger) return null;

  const creditsGranted =
    ledger?.delta ??
    (payment ? inferCreditsFromBaht(Math.round(payment.amount / 100)) : null);

  if (ledger && payment?.status !== "REFUNDED" && payment?.status !== "VOIDED") {
    return {
      confirmed: true,
      status: "PAID",
      creditsGranted,
      paidAt: payment?.paidAt ?? ledger.createdAt,
    };
  }

  return {
    confirmed: payment?.status === "PAID",
    status: payment?.status ?? "PROCESSING",
    creditsGranted,
    paidAt: payment?.paidAt ?? null,
  };
}
