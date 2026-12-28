import "server-only";

import type { User } from "@prisma/client";
import { isInternalAiTester } from "@/lib/internal-ai-access";
import { isNewLookAvailable } from "@/lib/studio-look";

/** `STUDIO_NEW_LOOK_ACCOUNTS`: account ids (`User.id`), comma-separated, for testing with a customer's account. */
function isNamedTestAccount(accountId: string): boolean {
  return (process.env.STUDIO_NEW_LOOK_ACCOUNTS ?? "")
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean)
    .includes(accountId);
}

/** Only an explicit UTC instant can start a cohort. Reject normalized dates such as 31 February. */
function inSignupCohort(createdAt: Date | undefined): boolean {
  const since = process.env.STUDIO_NEW_LOOK_SINCE?.trim();
  if (!since || !createdAt || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(since)) return false;
  const cutoff = new Date(since);
  return Number.isFinite(cutoff.getTime())
    && cutoff.toISOString() === (since.includes(".") ? since : since.replace("Z", ".000Z"))
    && createdAt >= cutoff;
}

/**
 * The server's one answer to "may this account see the new look" (docs/ops/studio-new-look.md).
 *
 * It opens the new pages and what belongs to them. It is not a plan or a right to AI pictures: those keep
 * their own checks.
 */
export function canSeeNewLook(user: Pick<User, "id" | "email"> & Partial<Pick<User, "createdAt">>): boolean {
  const mode = process.env.STUDIO_NEW_LOOK?.trim();
  return isNewLookAvailable(
    mode,
    isInternalAiTester(user) || isNamedTestAccount(user.id),
    mode === "signups" && inSignupCohort(user.createdAt),
  );
}
