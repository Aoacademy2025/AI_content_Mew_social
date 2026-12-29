import { originalWindowIndex } from "./broll-window-structure";
import type { Prisma } from "@prisma/client";

/**
 * Which renders an AI picture may come from when it goes into `baseJobId`: that render itself, or any
 * other finished one of the same person's same project. The picture is paid for, so another render that
 * took its render's place does not lose it. The one rule of the save and of the worker.
 */
export async function sceneRerollSources(
  db: Pick<Prisma.TransactionClient, "videoJob">,
  input: { userId: string; baseJobId: string; sourceJobIds: string[] },
) {
  const others = input.sourceJobIds.filter((id) => id !== input.baseJobId);
  const base = others.length === 0 ? null : await db.videoJob.findFirst({
    where: { id: input.baseJobId, userId: input.userId }, select: { projectId: true, outputJson: true },
  });
  const earlier = base?.projectId ? await db.videoJob.findMany({
    where: { id: { in: others }, userId: input.userId, projectId: base.projectId, status: "done" }, select: { id: true, outputJson: true },
  }) : [];
  // Bind an outstanding paid picture to the same original window across a renumbering.
  // Within one base keep the exact position, even when two halves share an origin.
  const origins = (json?: string | null): number[] | null => {
    if (!json) return [];
    try {
      const windows = JSON.parse(json)?.preview?.config?.bgVideos;
      return Array.isArray(windows) ? windows.map(originalWindowIndex) : [];
    } catch {
      return null;
    }
  };
  const current = origins(base?.outputJson);
  const previous = new Map(earlier.map(job => [job.id, origins(job.outputJson)]));
  return {
    has: (id: string) => id === input.baseJobId || previous.has(id),
    matches: (id: string, scene: number, index: number) => {
      if (id === input.baseJobId) return scene === index;
      const source = previous.get(id);
      if (!current || !source || (source.length && scene >= source.length) || (current.length && index >= current.length)) return false;
      return (source[scene] ?? scene) === (current[index] ?? index);
    },
  };
}
