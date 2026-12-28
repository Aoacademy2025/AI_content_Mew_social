import { newHomeState } from "@/lib/new-home.server";
import { auth } from "@clerk/nextjs/server";
import { DashboardLayout } from "@/components/layout/dashboard-layout";
import { PublicStyleCommunityShell } from "@/components/style-community/PublicStyleCommunityShell";

export default async function StylesRouteLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const { userId } = await auth().catch(() => ({ userId: null }));
  if (userId) {
    return <DashboardLayout>{children}</DashboardLayout>;
  }
  return <PublicStyleCommunityShell poster={newHomeState() === "on"}>{children}</PublicStyleCommunityShell>;
}
