import { NextResponse } from "next/server";
import { NEWS_FOR_MS, sortActiveClips } from "@/lib/active-clips";
import { getCurrentUser } from "@/lib/clerk-auth";
import { VIDEO_JOB_INFLIGHT_STATUSES } from "@/lib/mcp/video-job";
import { prisma } from "@/lib/prisma";
import { canSeeNewLook } from "@/lib/studio-look.server";

/** Far more than anyone makes in a day. */
const MOST_ROWS = 200;
/** Nothing is being made while a clip waits for the person to agree to it. */
const BEING_MADE = VIDEO_JOB_INFLIGHT_STATUSES.filter((status) => status !== "confirmation_required");

/** The clips the menu of the new look tells about (being made, finished and not opened yet, failed), and the files being made or made. */
export async function GET() {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!canSeeNewLook(user)) return NextResponse.json({ error: "not_found" }, { status: 404 });
  if (user.suspended) return NextResponse.json({ error: "account_suspended" }, { status: 403 });
  // Asked every 15 seconds: never the columns that hold a whole request or answer.
  const rows = await prisma.videoJob.findMany({
    where: {
      userId: user.id,
      OR: [{ status: { in: [...VIDEO_JOB_INFLIGHT_STATUSES] } }, { finishedAt: { gte: new Date(Date.now() - NEWS_FOR_MS) } }],
    },
    select: {
      id: true, type: true, status: true, createdAt: true, finishedAt: true, projectId: true,
      project: { select: { title: true, status: true, lastOpenedAt: true } },
    },
    orderBy: { createdAt: "desc" },
    take: MOST_ROWS,
  });
  return NextResponse.json(sortActiveClips(rows, BEING_MADE));
}
