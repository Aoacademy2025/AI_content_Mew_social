import { NextRequest, NextResponse } from "next/server";
import { Webhook } from "svix";
import { prisma } from "@/lib/prisma";
import { createUserWithTrial } from "@/lib/trial";
import {
  ClerkBrandAssetCleanupRetryError,
  hardDeleteClerkUserWithBrandAssets,
} from "@/lib/account-hard-delete.server";

type ClerkUserEvent = {
  type: string;
  data: {
    id: string;
    email_addresses: { email_address: string; id: string }[];
    primary_email_address_id: string;
    first_name: string | null;
    last_name: string | null;
    image_url: string | null;
    public_metadata: Record<string, unknown>;
  };
};

export async function POST(req: NextRequest) {
  const secret = process.env.CLERK_WEBHOOK_SECRET;
  if (!secret) {
    return NextResponse.json({ error: "CLERK_WEBHOOK_SECRET not configured" }, { status: 500 });
  }

  const svixId = req.headers.get("svix-id") ?? "";
  const svixTimestamp = req.headers.get("svix-timestamp") ?? "";
  const svixSignature = req.headers.get("svix-signature") ?? "";

  const body = await req.text();

  let event: ClerkUserEvent;
  try {
    const wh = new Webhook(secret);
    event = wh.verify(body, {
      "svix-id": svixId,
      "svix-timestamp": svixTimestamp,
      "svix-signature": svixSignature,
    }) as ClerkUserEvent;
  } catch {
    return NextResponse.json({ error: "Invalid webhook signature" }, { status: 400 });
  }

  const { type, data } = event;

  if (type === "user.created") {
    const primaryEmail = data.email_addresses.find(
      (e) => e.id === data.primary_email_address_id
    )?.email_address;

    if (!primaryEmail) {
      return NextResponse.json({ error: "No primary email" }, { status: 400 });
    }

    // Check if user already exists (migrated NextAuth user)
    const existing = await prisma.user.findUnique({ where: { email: primaryEmail } });
    if (existing) {
      // Link clerkId to existing user
      await prisma.user.update({
        where: { id: existing.id },
        data: { clerkId: data.id },
      });
    } else {
      // Create brand new user + start their 7-day PRO trial
      const name =
        `${data.first_name ?? ""} ${data.last_name ?? ""}`.trim() ||
        primaryEmail.split("@")[0];
      const { user, created } = await createUserWithTrial({
        clerkId: data.id,
        name,
        email: primaryEmail,
        image: data.image_url ?? null,
      });
      // The lazy-create in getCurrentUser (first page load) was first: that account already has
      // its trial, so only make sure it is linked.
      if (!created && user.clerkId !== data.id) {
        await prisma.user.update({ where: { id: user.id }, data: { clerkId: data.id } });
      }
    }
  }

  if (type === "user.updated") {
    const user = await prisma.user.findUnique({ where: { clerkId: data.id } });
    if (user) {
      const primaryEmail = data.email_addresses.find(
        (e) => e.id === data.primary_email_address_id
      )?.email_address;
      const name = `${data.first_name ?? ""} ${data.last_name ?? ""}`.trim();
      await prisma.user.update({
        where: { id: user.id },
        data: {
          ...(primaryEmail ? { email: primaryEmail } : {}),
          ...(name ? { name } : {}),
          image: data.image_url ?? undefined,
        },
      });
    }
  }

  if (type === "user.deleted") {
    try {
      // Hard-delete is safe re: trial farming (MON-5): the one-trial-per-email guard lives
      // in the User-independent UsedTrialEmail table (src/lib/trial.ts), not solely on this
      // row's trialStartedAt, so re-registering with the same email after this delete still
      // gets blocked from a second trial (createUserWithTrial and grantTrial).
      await hardDeleteClerkUserWithBrandAssets(data.id);
    } catch (error) {
      if (!(error instanceof ClerkBrandAssetCleanupRetryError)) throw error;
      return NextResponse.json(
        { error: "account_cleanup_retry_required" },
        { status: 500 },
      );
    }
  }

  return NextResponse.json({ received: true });
}
