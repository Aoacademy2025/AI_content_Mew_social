import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import type { McpConnection } from "@/lib/mcp/connection";

const DAY_MS = 86_400_000;
/** Claude cannot tell us that a person took HERO out again, so an old order does not count as "connected". */
export const CLAUDE_CONNECTED_DAYS = 30;

/**
 * What the server knows of one person's connection to Claude, from rows it already keeps. Claude signs in through our
 * login service, which has no list of who is connected: the one trace is the orders that came from Claude and succeeded.
 * Claude Code is not Claude here: it uses a token, and those stand on the page by themselves.
 */
export async function readMcpConnection(
  userId: string,
  now: Date = new Date(),
  db: Pick<Prisma.TransactionClient, "toolCallAudit" | "video"> = prisma,
): Promise<McpConnection> {
  const [order, clip] = await Promise.all([
    db.toolCallAudit.findFirst({
      where: {
        userId,
        status: "ok",
        createdAt: { gt: new Date(now.getTime() - CLAUDE_CONNECTED_DAYS * DAY_MS) },
        userAgent: { contains: "claude" },
        NOT: [{ userAgent: { contains: "claude-code" } }, { userAgent: { contains: "claude-cli" } }],
      },
      orderBy: { createdAt: "desc" },
      select: { createdAt: true },
    }),
    db.video.findFirst({
      // The mark every project ordered in a chat carries, see `createMcpVideoJob`.
      where: { userId, status: "COMPLETED", project: { is: { userId, draftJson: { contains: '"createdVia":"mcp"' } } } },
      orderBy: { createdAt: "desc" },
      select: { createdAt: true, thumbnail: true, project: { select: { id: true, title: true } } },
    }),
  ]);
  return {
    claudeLastOrderAt: order?.createdAt.toISOString() ?? null,
    lastClip: clip?.project
      ? { projectId: clip.project.id, title: clip.project.title, picture: clip.thumbnail, madeAt: clip.createdAt.toISOString() }
      : null,
  };
}
