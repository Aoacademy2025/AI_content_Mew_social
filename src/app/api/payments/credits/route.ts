import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/clerk-auth";
import { stripe } from "@/lib/stripe";
import { prisma } from "@/lib/prisma";
import { apiError } from "@/lib/api-error";
import { ensureStripeConfig } from "@/lib/load-stripe-config";
import {
  buildCreditCheckoutSessionParams,
  creditPack,
  isCreditPackId,
  resolveCreditCheckoutMethod,
  sanitizeCreditReturnPath,
} from "@/lib/credit-packs";
import { recordTelemetryEvent } from "@/lib/telemetry";

export async function POST(req: Request) {
  if (process.env.CREDITS_LIVE !== "1") {
    return NextResponse.json({ code: "CREDITS_NOT_LIVE" }, { status: 403 });
  }
  try {
    await ensureStripeConfig();
    const authUser = await getCurrentUser();
    if (!authUser) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    const userId = authUser.id;

    const body = await req.json().catch(() => ({} as Record<string, unknown>));
    const pack = body?.pack;
    if (!pack) return NextResponse.json({ error: "Missing pack" }, { status: 400 });
    if (!isCreditPackId(pack)) {
      return NextResponse.json({ error: "Invalid credit pack" }, { status: 400 });
    }
    const p = creditPack(pack);
    if (!p) return NextResponse.json({ error: "Invalid credit pack" }, { status: 400 });

    if (!process.env.STRIPE_SECRET_KEY) {
      return NextResponse.json(
        {
          error: "Payment configuration is unavailable",
          code: "PAYMENT_NOT_CONFIGURED",
          userAction: "ระบบชำระเงินยังไม่พร้อม กรุณาแจ้งทีมงานเพื่อเปิดการชำระเงิน",
        },
        { status: 503 },
      );
    }

    const method = resolveCreditCheckoutMethod(body?.method);
    const returnTo = sanitizeCreditReturnPath(body?.returnTo);

    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { email: true, name: true, plan: true, stripeCustomerId: true },
    });
    if (!user) return NextResponse.json({ error: "User not found" }, { status: 404 });

    // ── Ensure a Stripe Customer ───────────────────────────────────────────
    let customerId = user.stripeCustomerId;
    if (!customerId) {
      const customer = await stripe.customers.create({
        email: user.email ?? undefined,
        metadata: { userId },
      });
      customerId = customer.id;
      await prisma.user.update({
        where: { id: userId },
        data: { stripeCustomerId: customerId },
      });
    }

    // ── Expire any leftover pending CREDIT sessions for this user ──────────
    // Scoped to `note: "credits"` so we never touch an active plan checkout or
    // Founding-100 seat reservation, while preventing duplicate credit tabs.
    const staleCreditSessions = await prisma.payment.findMany({
      where: { userId, status: "PENDING", note: "credits" },
      select: { stripeSessionId: true },
    });
    for (const stale of staleCreditSessions) {
      await stripe.checkout.sessions.expire(stale.stripeSessionId).catch(() => {});
    }
    if (staleCreditSessions.length > 0) {
      await prisma.payment.updateMany({
        where: { userId, status: "PENDING", note: "credits" },
        data: { status: "FAILED" },
      });
    }

    // Never trust the caller-controlled Origin header for Stripe redirects.
    const origin =
      process.env.NEXTAUTH_URL?.replace(/\/$/, "") || new URL(req.url).origin;

    const session = await stripe.checkout.sessions.create(
      buildCreditCheckoutSessionParams({
        packId: pack,
        method,
        userId,
        customerId,
        userPlan: user.plan,
        origin,
        returnTo,
        nowMs: Date.now(),
      }),
    );

    await prisma.payment.create({
      data: {
        userId,
        stripeSessionId: session.id,
        plan: user.plan,
        amount: p.baht * 100,
        currency: "thb",
        status: "PENDING",
        periodDays: 0,
        note: "credits",
      },
    });

    await recordTelemetryEvent(userId, {
      name: "checkout_started",
      source: "server",
      status: "started",
      properties: {
        kind: "credits",
        pack,
        baht: p.baht,
        credits: p.credits,
        method,
        plan: user.plan,
      },
    }).catch(() => {});

    return NextResponse.json({ url: session.url, sessionId: session.id });
  } catch (error) {
    return apiError({ route: "POST /api/payments/credits", error });
  }
}
