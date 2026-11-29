import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/clerk-auth";
import { getBalance, getReservedCredits, ensureMonthlyGrant } from "@/lib/credits";
import { formatCreditLedgerAction } from "@/lib/credit-packs";
import { prisma } from "@/lib/prisma";
import { apiError } from "@/lib/api-error";

// GET /api/credits/balance — returns the authenticated user's credit balance.
// When CREDITS_LIVE is not "1", returns a zero shape with live:false so the UI can hide.
// Optional `?detail=1` (used only by `/settings` Credit Hub) appends `grantedResetAt`
// and sanitized `recentLedger` without adding any DB query to navbar polling.
export async function GET(req: Request) {
  try {
    const authUser = await getCurrentUser();
    if (!authUser) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    if (process.env.CREDITS_LIVE !== "1") {
      return NextResponse.json({
        granted: 0,
        promotional: 0,
        purchased: 0,
        total: 0,
        reserved: 0,
        live: false,
        plan: authUser.plan,
      });
    }

    const wantDetail = req ? new URL(req.url).searchParams.get("detail") === "1" : false;

    await ensureMonthlyGrant(authUser.id);
    const [balance, reserved] = await Promise.all([
      getBalance(authUser.id),
      getReservedCredits(authUser.id),
    ]);

    if (!wantDetail) {
      return NextResponse.json({ ...balance, reserved, live: true, plan: authUser.plan });
    }

    const [walletRow, ledgerRows] = await Promise.all([
      prisma.creditBalance.findUnique({
        where: { userId: authUser.id },
        select: { grantedResetAt: true },
      }),
      prisma.creditLedger.findMany({
        where: { userId: authUser.id },
        orderBy: { createdAt: "desc" },
        take: 8,
        select: {
          id: true,
          delta: true,
          kind: true,
          action: true,
          balanceAfter: true,
          createdAt: true,
        },
      }),
    ]);

    const recentLedger = ledgerRows.map((row) => ({
      id: row.id,
      delta: row.delta,
      kind: row.kind,
      label: formatCreditLedgerAction(row.kind, row.action),
      balanceAfter: row.balanceAfter,
      createdAt: row.createdAt,
    }));

    return NextResponse.json({
      ...balance,
      reserved,
      live: true,
      plan: authUser.plan,
      grantedResetAt: walletRow?.grantedResetAt ?? null,
      recentLedger,
    });
  } catch (error) {
    return apiError({ route: "GET /api/credits/balance", error });
  }
}
