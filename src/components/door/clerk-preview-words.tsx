"use client";

import { useEffect } from "react";
import { useClerk } from "@clerk/nextjs";
import { CLERK_WORDS } from "./clerk-words";

/**
 * Thai words in Clerk's form on the preview addresses. Clerk takes words only from the provider in the root layout,
 * and while the new pages are in preview that one must go on speaking as today. So the preview hands them over
 * itself, through the door Clerk's own provider uses. It changes words, nothing else; without it they are English.
 * On the real addresses the root layout does this, and this file is not used.
 */
export function ClerkPreviewWords() {
  const clerk = useClerk() as unknown as { loaded?: boolean; __internal_updateProps?: (props: unknown) => unknown };
  const { loaded } = clerk;
  useEffect(() => {
    if (!loaded) return;
    try {
      void Promise.resolve(clerk.__internal_updateProps?.({ options: { localization: CLERK_WORDS } })).catch(() => {});
    } catch { /* the form stays English */ }
  }, [clerk, loaded]);
  return null;
}
