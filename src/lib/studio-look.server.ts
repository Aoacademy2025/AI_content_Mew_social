import "server-only";

import type { User } from "@prisma/client";
import { isInternalAiTester } from "@/lib/internal-ai-access";
import { isNewLookAvailable } from "@/lib/studio-look";

/**
 * The server's one answer to "may this account see the new look" (docs/ops/studio-new-look.md).
 *
 * It opens the new pages and what belongs to them. It is not a plan or a right to AI pictures: those keep
 * their own checks.
 */
export function canSeeNewLook(user: Pick<User, "id" | "email">): boolean {
  return isNewLookAvailable(process.env.STUDIO_NEW_LOOK, isInternalAiTester(user));
}
