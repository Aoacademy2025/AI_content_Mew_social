import "server-only";
import { auth } from "@clerk/nextjs/server";
import { isHeroAiBetaUser } from "@/lib/internal-ai-access";
import { isServiceActorRequest } from "@/lib/mcp/service-actor";
import { prisma } from "@/lib/prisma";

// Use the fixed product team, never the configurable external tester list.
// A Clerk session must still map to an active account on every file request.
export async function templateTeamRole() {
  const { userId } = await auth();
  if (!userId || await isServiceActorRequest()) return null;
  const user = await prisma.user.findUnique({
    where: { clerkId: userId },
    select: { role: true, email: true, suspended: true },
  });
  return user && !user.suspended && isHeroAiBetaUser(user) ? user.role : null;
}

// Only the first ten numbered drafts. Later uploads are not team-visible by default.
const drafts = {
  version: "1.0.0", publishedAt: null, withdrawnAt: null,
  template: { isPublished: false, launchNumber: { gte: 1, lte: 10 } },
};

export async function teamTemplates() {
  if (!await templateTeamRole()) return null;
  return prisma.aiTemplateVersion.findMany({
    where: drafts,
    orderBy: { template: { launchNumber: "asc" } },
    select: {
      id: true, version: true, zipBytes: true,
      template: { select: { title: true, category: true, launchNumber: true, requirements: true, tools: true } },
    },
  });
}

export async function teamTemplateFile(id: string) {
  if (!await templateTeamRole()) return null;
  return prisma.aiTemplateVersion.findFirst({ where: { ...drafts, id } });
}
