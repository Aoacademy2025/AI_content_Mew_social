import type { Prisma } from "@prisma/client";

/**
 * Which renders an AI picture may come from when it goes into `baseJobId`: that render itself, or any
 * other finished one of the same person's same project. The picture is paid for, so another render that
 * took its render's place does not lose it. The one rule of the save and of the worker.
 */
export async function sceneRerollSources(
  db: Pick<Prisma.TransactionClient, "videoJob">,
  input: { userId: string; baseJobId: string; sourceJobIds: string[] },
): Promise<Set<string>> {
  const others = input.sourceJobIds.filter((id) => id !== input.baseJobId);
  const base = others.length === 0 ? null : await db.videoJob.findFirst({
    where: { id: input.baseJobId, userId: input.userId }, select: { projectId: true },
  });
  const earlier = base?.projectId ? await db.videoJob.findMany({
    where: { id: { in: others }, userId: input.userId, projectId: base.projectId, status: "done" }, select: { id: true },
  }) : [];
  return new Set([input.baseJobId, ...earlier.map((job) => job.id)]);
}
