import type { Metadata } from "next";
import { AuthShell, CLERK_APPEARANCE } from "@/components/marketing/auth-shell";
import { ClerkForm } from "@/components/door/clerk-form";
import { getFoundingSeats } from "@/components/door/founding-seats";
import { NewDoor } from "@/components/door/new-door";
import { newHomeState } from "@/lib/new-home.server";

// Cache the founding-seat count for 60s (cheap, slightly-stale is fine).
export const revalidate = 60;

export function generateMetadata(): Metadata {
  return newHomeState() === "on" ? { title: "เข้าสู่ระบบ | HERO AI Creator Studio" } : {};
}

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ redirect_url?: string | string[] }> }) {
  if (newHomeState() === "on") return <NewDoor mode="login" redirectUrl={(await searchParams)?.redirect_url} />;
  return (
    <AuthShell mode="login" founding={await getFoundingSeats()}>
      <ClerkForm mode="login" appearance={CLERK_APPEARANCE} />
    </AuthShell>
  );
}
