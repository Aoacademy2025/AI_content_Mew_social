import "server-only";

import type { User } from "@prisma/client";
import { isInternalAiTester } from "@/lib/internal-ai-access";

/** The same list as for the new look: `STUDIO_NEW_LOOK_ACCOUNTS`, account ids (`User.id`), comma-separated. */
function isNamedTestAccount(accountId: string): boolean {
  return (process.env.STUDIO_NEW_LOOK_ACCOUNTS ?? "")
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean)
    .includes(accountId);
}

/**
 * The server's one answer to "does this account get the new detailed editor" (`STUDIO_NEW_EDITOR`). Not set or unknown:
 * nobody. `team`: the people `team` means for the new look. `customers`: everyone.
 *
 * It counts only in the new look, which the browser knows (`newEditorKnown`). It is no right to anything: plans and
 * limits keep their own checks.
 */
export function canUseNewEditor(user: Pick<User, "id" | "email">): boolean {
  switch (process.env.STUDIO_NEW_EDITOR?.trim()) {
    case "team": return isInternalAiTester(user) || isNamedTestAccount(user.id);
    case "customers": return true;
    default: return false;
  }
}
