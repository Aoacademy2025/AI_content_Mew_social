import type { ComponentProps, ReactNode } from "react";
import { SignIn, SignUp } from "@clerk/nextjs";

export type DoorMode = "login" | "register";

/**
 * The one place where signing in and signing up are asked of Clerk. The old and the new page both use it: the same
 * component and authentication flows. Keep preview links on the preview, and keep validated
 * public pricing and catalog destinations when switching between sign-in and registration.
 */
export function ClerkForm({ mode, appearance, fallback, at, returnTo = "/dashboard" }: {
  mode: DoorMode;
  appearance: ComponentProps<typeof SignIn>["appearance"];
  fallback?: ReactNode;
  at?: { login: string; register: string };
  returnTo?: string;
}) {
  const links = at ?? (returnTo !== "/dashboard" ? {
    login: `/login?redirect_url=${encodeURIComponent(returnTo)}`,
    register: `/register?redirect_url=${encodeURIComponent(returnTo)}`,
  } : null);
  if (mode === "register") {
    return <SignUp forceRedirectUrl={returnTo} appearance={appearance} fallback={fallback} {...(links && { signInUrl: links.login })} />;
  }
  return <SignIn forceRedirectUrl={returnTo} appearance={appearance} fallback={fallback} {...(links && { signUpUrl: links.register })} />;
}
