import type { ComponentProps, ReactNode } from "react";
import { SignIn, SignUp } from "@clerk/nextjs";

export type DoorMode = "login" | "register";

/**
 * The one place where signing in and signing up are asked of Clerk. The old and the new page both use it: the same
 * component, the same way on (`/dashboard`), and so the same codes, passwords, Google, bot protection and errors.
 * A page chooses only how it looks. `at`: only for the preview addresses, so that Clerk's own link between the two
 * pages stays there; on the real addresses Clerk reads both from its settings, as always.
 */
export function ClerkForm({ mode, appearance, fallback, at }: {
  mode: DoorMode;
  appearance: ComponentProps<typeof SignIn>["appearance"];
  fallback?: ReactNode;
  at?: { login: string; register: string };
}) {
  if (mode === "register") {
    return <SignUp forceRedirectUrl="/dashboard" appearance={appearance} fallback={fallback} {...(at && { signInUrl: at.login })} />;
  }
  return <SignIn forceRedirectUrl="/dashboard" appearance={appearance} fallback={fallback} {...(at && { signUpUrl: at.register })} />;
}
