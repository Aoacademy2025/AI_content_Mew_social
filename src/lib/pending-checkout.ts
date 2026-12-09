/**
 * HERO-175 — what to do with a customer's earlier, still-PENDING checkout when they start a new one.
 *
 * The routes used to expire every earlier session on each click so two open tabs could not both be
 * paid. That also cancelled a PromptPay QR the customer had already paid at their bank but Stripe
 * had not confirmed yet: Stripe cancels the payment intent, receives nothing, and the plan never
 * opens (support ticket `cmxf7j5yd00gclcyed3d6sglk`).
 *
 * The rule now asks Stripe about each earlier session first:
 *  - expired / missing            → mark the row FAILED (as before).
 *  - open, nothing in flight      → expire it and mark FAILED (as before: an unpaid card form or an
 *                                   untouched page cannot lose money, and this keeps the two-tab guard).
 *  - open, PromptPay QR shown or a payment processing → NEVER expire it. Same purchase → send the
 *                                   customer back to it. Different purchase → refuse the new one until
 *                                   that QR settles or reaches its own expiry, so two payments cannot
 *                                   both complete.
 *  - complete / intent succeeded  → payment received, the webhook is activating it → refuse a new one.
 *
 * Pure apart from the injected Stripe calls, so `scripts/verify-hero-175-pending-checkout.ts` runs it
 * without a network or a database.
 */

export type PendingCheckoutRow = {
  id: string;
  stripeSessionId: string;
};

/** The slice of a Checkout Session (retrieved with `expand: ["payment_intent"]`) the rule reads. */
export type PendingSessionView = {
  status: string | null;
  url: string | null;
  expires_at: number | null;
  payment_intent:
    | string
    | null
    | { status: string; next_action?: { type?: string | null } | null };
};

export type PendingSessionState = "gone" | "open_idle" | "in_flight" | "settled";

export function classifyPendingSession(session: PendingSessionView | null): PendingSessionState {
  if (!session || session.status === "expired") return "gone";
  if (session.status === "complete") return "settled";
  const pi = session.payment_intent;
  if (pi && typeof pi === "object") {
    if (pi.status === "succeeded" || pi.status === "requires_capture") return "settled";
    if (pi.status === "processing") return "in_flight";
    if (pi.status === "requires_action" && pi.next_action?.type === "promptpay_display_qr_code") {
      return "in_flight";
    }
  }
  return "open_idle";
}

export type PendingCheckoutOutcome =
  | { kind: "proceed"; failedRowIds: string[] }
  | { kind: "resume"; url: string; failedRowIds: string[] }
  | { kind: "payment_in_flight"; resumeUrl: string | null; expiresAt: number | null; failedRowIds: string[] }
  | { kind: "payment_received"; failedRowIds: string[] };

export async function settlePendingCheckouts<Row extends PendingCheckoutRow>(input: {
  pending: Row[];
  /** True when this earlier row is the same purchase the customer is asking for now. */
  isSamePurchase: (row: Row) => boolean;
  /** `stripe.checkout.sessions.retrieve(id, { expand: ["payment_intent"] })`; null when Stripe no longer has it. */
  retrieve: (sessionId: string) => Promise<PendingSessionView | null>;
  /** `stripe.checkout.sessions.expire(id)`; may throw when the session is no longer open. */
  expire: (sessionId: string) => Promise<unknown>;
}): Promise<PendingCheckoutOutcome> {
  const failedRowIds: string[] = [];
  let received = false;
  const inFlight: { row: Row; session: PendingSessionView }[] = [];

  for (const row of input.pending) {
    const session = await input.retrieve(row.stripeSessionId);
    const state = classifyPendingSession(session);
    if (state === "gone") {
      failedRowIds.push(row.id);
    } else if (state === "settled") {
      received = true;
    } else if (state === "in_flight") {
      inFlight.push({ row, session: session as PendingSessionView });
    } else {
      // Only a session Stripe confirms it expired may be marked FAILED. If the expire call fails
      // the session may have just completed — leave the row PENDING for the webhook to settle.
      const expired = await input.expire(row.stripeSessionId).then(() => true, () => false);
      if (expired) failedRowIds.push(row.id);
    }
  }

  if (received) return { kind: "payment_received", failedRowIds };
  if (inFlight.length > 0) {
    const same = inFlight.find((entry) => input.isSamePurchase(entry.row) && entry.session.url);
    if (same && inFlight.length === 1) {
      return { kind: "resume", url: same.session.url as string, failedRowIds };
    }
    const first = same ?? inFlight[0];
    return {
      kind: "payment_in_flight",
      resumeUrl: first.session.url,
      expiresAt: first.session.expires_at,
      failedRowIds,
    };
  }
  return { kind: "proceed", failedRowIds };
}

function bangkokClock(epochSeconds: number): string {
  return new Date(epochSeconds * 1000).toLocaleTimeString("th-TH", {
    timeZone: "Asia/Bangkok",
    hour: "2-digit",
    minute: "2-digit",
  });
}

/** Customer-facing refusal for a non-proceed, non-resume outcome. Never invites a second payment. */
export function pendingCheckoutRefusal(
  outcome: Extract<PendingCheckoutOutcome, { kind: "payment_in_flight" | "payment_received" }>,
): { status: 409; body: { error: string; userAction: string; code: string; resumeUrl?: string } } {
  if (outcome.kind === "payment_received") {
    const text =
      "ระบบได้รับการชำระเงินรายการก่อนหน้าแล้ว กำลังเปิดสิทธิ์ให้ภายในไม่กี่นาที กรุณารอสักครู่แล้วรีเฟรชหน้า ไม่ต้องชำระซ้ำ";
    return { status: 409, body: { error: text, userAction: text, code: "PAYMENT_CONFIRMING" } };
  }
  const until = outcome.expiresAt ? ` (QR เดิมหมดอายุเวลา ${bangkokClock(outcome.expiresAt)} น.)` : "";
  const text =
    "มี QR PromptPay รายการก่อนหน้าที่ยังรอยืนยันอยู่ ถ้าสแกนจ่ายแล้วไม่ต้องจ่ายซ้ำ ระบบจะเปิดสิทธิ์ให้อัตโนมัติ" +
    ` ถ้ายังไม่ได้จ่าย เริ่มรายการใหม่ได้หลัง QR เดิมหมดอายุ${until}`;
  return {
    status: 409,
    body: {
      error: text,
      userAction: text,
      code: "PROMPTPAY_PENDING",
      ...(outcome.resumeUrl ? { resumeUrl: outcome.resumeUrl } : {}),
    },
  };
}

/** Shown under Stripe's pay button on every session that offers PromptPay. */
export const PROMPTPAY_WAIT_MESSAGE =
  "จ่ายด้วย PromptPay: สแกนจ่ายแล้วรอหน้านี้ยืนยันสักครู่ ไม่ต้องกลับไปกดชำระใหม่ ระบบจะเปิดสิทธิ์ให้อัตโนมัติ";

/** Adapter for the real Stripe client; a missing session reads as null ("gone"). */
export function stripePendingSessionReader(stripe: {
  checkout: {
    sessions: {
      retrieve: (id: string, params: { expand: string[] }) => Promise<unknown>;
    };
  };
}) {
  return async (sessionId: string): Promise<PendingSessionView | null> => {
    try {
      return (await stripe.checkout.sessions.retrieve(sessionId, {
        expand: ["payment_intent"],
      })) as PendingSessionView;
    } catch (error) {
      const code = (error as { code?: string; statusCode?: number })?.code;
      const statusCode = (error as { statusCode?: number })?.statusCode;
      if (code === "resource_missing" || statusCode === 404) return null;
      throw error;
    }
  };
}
