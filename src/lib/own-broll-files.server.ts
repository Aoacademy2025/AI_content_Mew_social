import { mediaWindows } from "@/lib/external-media";
import { parseVideoJobOutput } from "@/lib/mcp/video-job";
import { isMotionBrollUri } from "@/lib/motion-broll-catalog";
import { prisma } from "@/lib/prisma";
import type { WindowEdit } from "@/lib/broll-rerender";

/** Names only this person's own stock pick makes (`/api/videos/broll-window/select`). */
export function isOwnStockPick(userId: string, src: string): boolean {
  const prefix = `/api/stocks/stock-${userId}-window-`;
  return src.startsWith(prefix) && /^(pexels|pixabay)-[0-9a-f]{16}\.mp4$/.test(src.slice(prefix.length));
}

const windowSources = (outputJson: string | null) =>
  mediaWindows(parseVideoJobOutput(outputJson)?.preview?.config).map((window) => window.src);

/**
 * The first window whose file is not known to be this person's, or null. A picture change may bring in
 * their own stock pick, upload or AI picture, or a file a finished render of the same project already
 * shows. The one rule of the enqueue and of the worker. The save has its own stricter one per kind, and
 * whether an AI picture is paid and made for this window is checked when it is applied.
 */
export async function windowWithUnknownFile(userId: string, baseJobId: string, edits: WindowEdit[]): Promise<number | null> {
  const named = edits.filter(({ src }) => src && !isMotionBrollUri(src) && !isOwnStockPick(userId, src));
  const unknown = new Set(named.map(({ src }) => src as unknown));
  if (unknown.size === 0) return null;
  const known = (sources: unknown[]) => sources.forEach((src) => unknown.delete(src));
  const sources = [...unknown] as string[];
  const [imports, pictures, base] = await Promise.all([
    prisma.mediaImport.findMany({
      where: { userId, status: "ready", purpose: { in: ["broll_image", "broll_video"] }, resultSrc: { in: sources } },
      select: { resultSrc: true },
    }),
    prisma.sceneRerollDerivative.findMany({ where: { userId, src: { in: sources } }, select: { src: true } }),
    prisma.videoJob.findFirst({ where: { id: baseJobId, userId }, select: { projectId: true, outputJson: true } }),
  ]);
  known(imports.map((row) => row.resultSrc));
  known(pictures.map((row) => row.src));
  known(windowSources(base?.outputJson ?? null));
  // Back to a picture of another render: undo, or the clip's first picture.
  for (const src of sources) {
    if (!unknown.has(src)) continue;
    const renders = base?.projectId ? await prisma.videoJob.findMany({
      where: { userId, projectId: base.projectId, status: "done", outputJson: { contains: src } },
      orderBy: { createdAt: "desc" },
      select: { id: true },
    }) : [];
    // One at a time: the record of a render is large, and the first one nearly always settles it.
    for (const { id } of renders) {
      known(windowSources((await prisma.videoJob.findUnique({ where: { id }, select: { outputJson: true } }))?.outputJson ?? null));
      if (!unknown.has(src)) break;
    }
    if (unknown.has(src)) return named.find((edit) => edit.src === src)!.index;
  }
  return null;
}

export const UNKNOWN_WINDOW_FILE_MESSAGE = "รูปหรือวิดีโอที่เลือกใช้กับคลิปนี้ไม่ได้ กรุณาเลือกใหม่อีกครั้ง";
