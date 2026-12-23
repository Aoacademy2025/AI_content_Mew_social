import "server-only";

import { NextResponse } from "next/server";
import type { User } from "@prisma/client";
import { getCurrentUser } from "@/lib/clerk-auth";
import { CreatePageError } from "@/lib/create-page.server";
import { StyleCommunityAccessError } from "@/lib/style-community.server";
import { canSeeNewLook } from "@/lib/studio-look.server";

/**
 * Both routes of the Create page answer through here: who may ask, and what a refusal looks like.
 *
 * An account on the old look gets the same 404 as a route that is not there, also when it is suspended.
 */
export async function answerCreatePage(route: string, answer: (user: User) => Promise<unknown>): Promise<NextResponse> {
  try {
    const user = await getCurrentUser();
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    if (!canSeeNewLook(user)) return NextResponse.json({ error: "not_found" }, { status: 404 });
    if (user.suspended) {
      return NextResponse.json({ error: "account_suspended", message: "บัญชีนี้ถูกระงับการใช้งาน" }, { status: 403 });
    }
    return NextResponse.json(await answer(user));
  } catch (error) {
    if (error instanceof CreatePageError || error instanceof StyleCommunityAccessError) {
      return NextResponse.json({ error: error.code, message: error.message }, { status: error.status });
    }
    // The message of a database error can repeat what was stored, and here that is the person's script.
    const { name, code, stack } = (error ?? {}) as { name?: unknown; code?: unknown; stack?: unknown };
    const frames = String(stack ?? "").split("\n").filter((line) => /^\s+at /.test(line)).slice(0, 6);
    console.error(`[${route}] failed:`, { name, code, frames });
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}
