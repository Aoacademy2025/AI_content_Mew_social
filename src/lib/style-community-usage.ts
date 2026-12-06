import { prisma } from "@/lib/prisma";
import { isStyleCommunityTeamMember } from "@/lib/style-community-access";

/**
 * Increments `StyleCommunityItem.usageCount` once when a base customer render completes
 * for a project that applied a curated style. Non-`"server-only"` so both Next.js routes
 * and background/verification workers importing `video-job.ts` run cleanly.
 */
export async function incrementStyleCommunityUsageForCompletedJob(input: {
  projectId: string | null | undefined;
  userId: string;
  jobType: string | null | undefined;
}): Promise<boolean> {
  if (!input.projectId || input.jobType === "export") {
    return false;
  }

  const [project, user] = await Promise.all([
    prisma.editorProject.findUnique({
      where: { id: input.projectId },
      select: { appliedStyleSlug: true },
    }),
    prisma.user.findUnique({
      where: { id: input.userId },
      select: { email: true, role: true },
    }),
  ]);

  const slug = project?.appliedStyleSlug?.trim();
  if (!slug || isStyleCommunityTeamMember(user)) {
    return false;
  }

  const updated = await prisma.styleCommunityItem.updateMany({
    where: { slug },
    data: { usageCount: { increment: 1 } },
  });
  return updated.count > 0;
}
