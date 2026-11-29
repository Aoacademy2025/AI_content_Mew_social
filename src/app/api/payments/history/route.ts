import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/clerk-auth";
import { prisma } from "@/lib/prisma";
import { apiError } from "@/lib/api-error";
import { classifyPaymentHistoryKind, inferCreditsFromBaht } from "@/lib/credit-packs";

export async function GET() {
  try {
    const authUser = await getCurrentUser();
    if (!authUser) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const oneDayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const payments = await prisma.payment.findMany({
      where: {
        userId: authUser.id,
        amount: { gt: 0 }, // ไม่แสดง admin-set plan หรือ coupon 100%
        // ซ่อน checkout ที่ถูกทิ้ง/ถูกแทนที่: FAILED ที่ไม่เคยชำระสำเร็จ (paidAt = null) ไม่ใช่
        // "จ่ายไม่ผ่าน" จริง — เป็นแค่ session ที่ user ไม่ได้ทำต่อ (หรือถูกแทนที่ตอนกด checkout
        // ใหม่ตาม double-charge guard) จึงไม่ควรโผล่เป็นแถว "ไม่สำเร็จ" รัวๆ ในประวัติ
        NOT: { status: "FAILED", paidAt: null },
        // ซ่อน PENDING เก่าเกิน 24 ชั่วโมง (session หมดอายุ ไม่สามารถชำระได้แล้ว)
        OR: [
          { status: { not: "PENDING" } },
          { createdAt: { gte: oneDayAgo } },
        ],
      },
      orderBy: { createdAt: "desc" },
      take: 20,
      select: {
        id: true,
        stripeSessionId: true,
        plan: true,
        amount: true,
        currency: true,
        status: true,
        periodDays: true,
        note: true,
        createdAt: true,
        paidAt: true,
      },
    });

    // Resolve exact granted credit counts from CreditLedger for any credit-pack rows
    // so historical 540-cr purchases and new 550-cr purchases both display exact receipts.
    const creditActions = payments
      .filter((p) => classifyPaymentHistoryKind(p) === "credits")
      .map((p) => `pack:${p.stripeSessionId}`);

    const ledgerByAction = new Map<string, number>();
    if (creditActions.length > 0) {
      const ledgerRows = await prisma.creditLedger.findMany({
        where: {
          userId: authUser.id,
          kind: "purchase",
          action: { in: creditActions },
        },
        select: { action: true, delta: true },
      });
      for (const l of ledgerRows) {
        if (l.action) ledgerByAction.set(l.action, l.delta);
      }
    }

    const sanitized = payments.map((p) => {
      const kind = classifyPaymentHistoryKind(p);
      const creditsGranted =
        kind === "credits"
          ? ledgerByAction.get(`pack:${p.stripeSessionId}`) ??
            inferCreditsFromBaht(Math.round(p.amount / 100))
          : null;

      return {
        id: p.id,
        plan: p.plan,
        amount: p.amount,
        currency: p.currency,
        status: p.status,
        periodDays: p.periodDays,
        createdAt: p.createdAt,
        paidAt: p.paidAt,
        kind,
        creditsGranted,
      };
    });

    return NextResponse.json(sanitized);
  } catch (error) {
    return apiError({ route: "GET /api/payments/history", error });
  }
}
