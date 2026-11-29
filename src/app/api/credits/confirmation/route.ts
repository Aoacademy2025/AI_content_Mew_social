import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/clerk-auth";
import { apiError } from "@/lib/api-error";
import {
  findCreditPaymentConfirmation,
  isStripeCheckoutSessionId,
} from "@/lib/payment-confirmation";

export async function GET(req: Request) {
  try {
    const authUser = await getCurrentUser();
    if (!authUser) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const sessionId = new URL(req.url).searchParams.get("session_id")?.trim() ?? "";
    if (!isStripeCheckoutSessionId(sessionId)) {
      return NextResponse.json({ error: "Invalid checkout session" }, { status: 400 });
    }

    const result = await findCreditPaymentConfirmation(authUser.id, sessionId);
    if (!result) {
      return NextResponse.json({
        confirmed: false,
        status: "PROCESSING",
        creditsGranted: null,
        paidAt: null,
      });
    }

    return NextResponse.json(result);
  } catch (error) {
    return apiError({ route: "GET /api/credits/confirmation", error });
  }
}
