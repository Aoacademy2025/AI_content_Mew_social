import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/clerk-auth";
import { prisma } from "@/lib/prisma";
import { deriveSettlementFields, parseVideoJobOutput, toPublicVideoJobStatus } from "@/lib/mcp/video-job";
import { resolveProjectMediaState } from "@/lib/media-retention";
import { parseProjectVisualContext } from "@/lib/project-look.server";
import { resolveSceneRerollCapability } from "@/lib/scene-reroll-capability";
import { parseFailedEditorExportRecovery } from "@/lib/editor-export-snapshot";
import { cancelVideoJobCore } from "@/lib/mcp/video-job-cancel-core";

// GET /api/videos/jobs/[id] — Editor v2 background-render status poll (owner only).
// Output is included only when done. A terminal failed/canceled Export may additionally
// return a validated editor recovery projection, never its full private input payload.
// `?opening=1` (a clip page that opens, never the poll) gives the same projection for an Export
// that is still being made: after the press its words stand nowhere else.
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const user = await getCurrentUser();
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const { id } = await ctx.params;
    // PERF-APP-2: project only what the hot poll returns/needs. NEVER select `inputJson`
    // here — the full render config was previously hydrated on every 5s/15s poll for
    // nothing. A terminal failed/canceled Export does one narrow second read below so the
    // API can project its validated editor snapshot without exposing the private input.
    const job = await prisma.videoJob.findFirst({
      where: { id, userId: user.id },
      select: {
        id: true,
        projectId: true,
        contentPreflightId: true,
        projectVisualContextJson: true,
        type: true,
        status: true,
        currentStep: true,
        progress: true,
        errorMessage: true,
        errorCode: true,
        errorProvider: true,
        idempotencyKey: true,
        idempotencyFingerprint: true,
        createdAt: true,
        startedAt: true,
        finishedAt: true,
        reservationRefundPending: true,
        fundingState: true,
        videoId: true,
        outputJson: true,
        mediaExpiresAt: true,
      },
    });
    if (!job) return NextResponse.json({ error: "not_found" }, { status: 404 });

    // A still-queued editor-v2 job is waiting for the (serial) mcp-video-worker to claim it.
    // Surface a 1-based queue position so the badge can show "คิว #N" instead of a frozen 0%
    // (PERF-APP-1, editor-v2 side). Counted from the VideoJob queue (the queue an editor-v2
    // job actually waits in) — the RenderJob-queue helper is for the render-progress route.
    // Only queried when queued, so the hot processing/done poll path stays a single read.
    const queuePosition =
      job.status === "queued"
        ? (await prisma.videoJob.count({ where: { status: "queued", createdAt: { lt: job.createdAt } } })) + 1
        : null;

    const output = job.status === "done" ? parseVideoJobOutput(job.outputJson) : null;
    const failedExportRecovery = job.type === "export"
      && (job.status === "failed" || job.status === "canceled")
      ? parseFailedEditorExportRecovery((await prisma.videoJob.findFirst({
          where: { id: job.id, userId: user.id, type: "export", status: job.status },
          select: { inputJson: true },
        }))?.inputJson)
      : null;
    const runningExport = job.type === "export"
      && (job.status === "queued" || job.status === "processing")
      && new URL(req.url).searchParams.get("opening") === "1"
      ? parseFailedEditorExportRecovery((await prisma.videoJob.findFirst({
          where: { id: job.id, userId: user.id, type: "export" },
          select: { inputJson: true },
        }))?.inputJson)
      : null;
    const projectVisualContext = parseProjectVisualContext(job.projectVisualContextJson);
    const mediaState = job.status === "done"
      ? await resolveProjectMediaState({
          videoUrl: output?.videoUrl,
          mediaExpiresAt: job.mediaExpiresAt,
        })
      : null;

    // What the waiting page may say about the minutes of a clip that will not be finished.
    const settlement = job.status === "failed" || job.status === "canceled"
      ? { finishedAt: job.finishedAt?.toISOString() ?? null, ...await deriveSettlementFields([{ ...job, userId: user.id }], [job.id]) }
      : null;

    return NextResponse.json({
      id: job.id,
      projectId: job.projectId,
      contentPreflightId: job.contentPreflightId,
      projectVisualContext,
      sceneRerollCapability: resolveSceneRerollCapability({
        projectId: job.projectId,
        contentPreflightId: job.contentPreflightId,
        hasProjectVisualContext: projectVisualContext !== null,
      }),
      type: job.type,
      status: toPublicVideoJobStatus(job.status), // queued | processing | done | failed | canceled
      currentStep: job.currentStep,
      progress: job.progress,
      errorMessage: job.errorMessage,
      errorCode: job.errorCode,
      errorProvider: job.errorProvider,
      idempotencyKey: job.idempotencyKey,
      idempotencyFingerprint: job.idempotencyFingerprint,
      createdAt: job.createdAt.toISOString(),
      startedAt: job.startedAt?.toISOString() ?? null,
      queuePosition,
      ...(settlement ?? {}),
      ...(failedExportRecovery ? { failedExportRecovery } : {}),
      ...(runningExport ? { runningExport } : {}),
      ...(job.status === "done" ? { output, mediaState } : {}),
    });
  } catch (err) {
    console.error("[api/videos/jobs/:id] error:", err);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}

// DELETE /api/videos/jobs/[id] — cancel a QUEUED or PROCESSING job (atomic guard).
// Queued → never starts. Processing → the worker honors the flag at the next step
// boundary (cooperative cancel; the current step finishes, nothing further starts).
export async function DELETE(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const user = await getCurrentUser();
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const { id } = await ctx.params;
    // T10: the cancel core (funding/image/render settlement + project-status transition) is
    // shared verbatim with the MCP cancel_video_job tool (@/lib/mcp/video-job-cancel-core,
    // fix round 1 A5 — kept free of the chain-export import graph). This route's behavior —
    // response shapes, status codes, the "[api/videos/jobs/:id]" settlement-failure log
    // prefix (A6) — is unchanged.
    const result = await cancelVideoJobCore(user.id, id, "[api/videos/jobs/:id]");
    if (result.kind === "not_cancelable") {
      return NextResponse.json({ error: "not_cancelable", message: "งานจบไปแล้ว — ยกเลิกไม่ได้" }, { status: 409 });
    }
    return NextResponse.json({ ok: true, settlementPending: result.settlementPending });
  } catch (err) {
    console.error("[api/videos/jobs/:id] cancel error:", err);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}

// PATCH /api/videos/jobs/[id] — จอแต่งซับ re-composite อวตารแล้วบันทึก videoUrl ใหม่ลง output
// (ไม่งั้น resume งานที่ยังไม่ export จะเห็นวิดีโอตำแหน่งเก่า) · เจ้าของ + done เท่านั้น ·
// รับเฉพาะไฟล์ .mp4 ใน /api/renders/ (กัน URL ภายนอก/path แปลก)
export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const user = await getCurrentUser();
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const { id } = await ctx.params;
    const body = await req.json().catch(() => null);
    const videoUrl = typeof body?.videoUrl === "string" ? body.videoUrl : "";
    if (!/^\/api\/renders\/[\w.-]+\.mp4$/.test(videoUrl)) {
      return NextResponse.json({ error: "bad_video_url" }, { status: 400 });
    }

    const job = await prisma.videoJob.findFirst({ where: { id, userId: user.id, status: "done" } });
    if (!job) return NextResponse.json({ error: "not_found" }, { status: 404 });

    let output: Record<string, unknown>;
    try {
      output = JSON.parse(job.outputJson ?? "{}") as Record<string, unknown>;
    } catch (parseErr) {
      // outputJson พังไม่ควรเกิดกับงาน done — ห้ามเขียนทับด้วย object เปล่า (จะทำ preview หาย)
      console.error("[api/videos/jobs/:id] patch: corrupt outputJson", parseErr);
      return NextResponse.json({ error: "corrupt_output" }, { status: 500 });
    }
    output.videoUrl = videoUrl;

    const res = await prisma.videoJob.updateMany({
      where: { id: job.id, userId: user.id, status: "done" },
      data: { outputJson: JSON.stringify(output) },
    });
    if (res.count !== 1) {
      return NextResponse.json({ error: "job_changed", message: "งานเปลี่ยนสถานะระหว่างบันทึก — ลองใหม่" }, { status: 409 });
    }
    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error("[api/videos/jobs/:id] patch error:", err);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}
