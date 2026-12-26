"use client";

/**
 * Whose turn it is. The server draws the old look, and the browser corrects itself a moment later: what a page sends on
 * its own (mark as read, apply after sign-in) must wait until the look is known, or both looks would send it.
 */
import type { StudioLook } from "@/lib/studio-look";
import { currentStudioLook, useStudioLook, useStudioLookSettled } from "@/lib/use-studio-look";

export function useLookTurn(look: StudioLook, checkAccount = true): boolean {
  const shown = useStudioLook(checkAccount);
  const settled = useStudioLookSettled();
  return settled && shown === look && currentStudioLook() === look;
}
