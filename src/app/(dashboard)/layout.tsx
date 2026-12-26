import { DashboardLayout } from "@/components/layout/dashboard-layout";
import { auth } from "@clerk/nextjs/server";
import { newHomeState } from "@/lib/new-home.server";
import { GuestPricingFrame } from "./pricing/guest-pricing";

/**
 * Shared shell for all (dashboard) routes.
 * Mounting DashboardLayout here (instead of inside each page) means
 * TopNav + Sidebar stay mounted across navigations — no flicker,
 * no remount, sidebar position is preserved.
 *
 * Pages should render their content directly without wrapping it
 * in <DashboardLayout> again.
 */
export default async function DashboardRouteLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  if (newHomeState() === "on" && !(await auth()).userId) return <GuestPricingFrame>{children}</GuestPricingFrame>;
  return <DashboardLayout>{children}</DashboardLayout>;
}
