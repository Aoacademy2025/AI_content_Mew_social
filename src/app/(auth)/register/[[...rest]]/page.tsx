import type { Metadata } from "next";
import { AuthShell, CLERK_APPEARANCE } from "@/components/marketing/auth-shell";
import { ClerkForm } from "@/components/door/clerk-form";
import { getFoundingSeats } from "@/components/door/founding-seats";
import { NewDoor } from "@/components/door/new-door";
import { newHomeState } from "@/lib/new-home.server";

// Cache the founding-seat count for 60s (cheap, slightly-stale is fine).
export const revalidate = 60;

export function generateMetadata(): Metadata {
  return newHomeState() === "on" ? { title: "สมัครใช้งาน | HERO AI Creator Studio" } : {};
}

export default async function RegisterPage() {
  if (newHomeState() === "on") return <NewDoor mode="register" />;
  return (
    <AuthShell mode="register" founding={await getFoundingSeats()}>
      <ClerkForm mode="register" appearance={CLERK_APPEARANCE} />
    </AuthShell>
  );
}
