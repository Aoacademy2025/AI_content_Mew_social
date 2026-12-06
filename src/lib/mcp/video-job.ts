import type { Prisma, VideoJob } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { videoExpiryFor } from "@/lib/plan-limits";
import { assertRenderEnqueueOpen } from "@/lib/render-deploy-drain";
import { syncMinuteWindow } from "@/lib/minute-limits";
import { reserveMinutesOrCreditsInTransaction } from "@/lib/minute-credits";
import { serializeCreditFunding } from "@/lib/credits";
import {
  parseAvatarProviderCheckpoint,
  serializeAvatarProviderCheckpoint,
  type AvatarProviderCheckpointV1,
} from "@/lib/mcp/avatar-provider-checkpoint";
import {
  parseHeroVoiceProviderCheckpoint,
  serializeHeroVoiceProviderCheckpoint,
  type HeroVoiceProviderCheckpointV1,
} from "@/lib/mcp/hero-voice-provider-checkpoint";
import type { SubtitleQualityReport, SubtitleTimingSource } from "@/lib/mcp/subtitle-quality";
import type { VideoJobBillingReceipt } from "@/lib/mcp/billing-receipt";
import { withTransientSqliteRetry } from "@/lib/sqlite-retry";
import {
  parseEditorExportSnapshot,
  type EditorExportSnapshot,
} from "@/lib/editor-export-snapshot";
import { compileNarrationPlan } from "@/lib/narration-plan";
import type { SubtitleSpeechCoverage } from "@/lib/subtitle-speech-coverage";
import type { TranscribeWarning } from "@/lib/transcribe-partial-coverage";
// Zero-import leaf (same precedent as orchestrator.ts's GENERIC_ERROR_COPY import) — reused
// here, not duplicated, for the create-path failure message/userAction copy (T6).
import { GENERIC_ERROR_COPY } from "@/lib/error-copy";
import { incrementStyleCommunityUsageForCompletedJob } from "@/lib/style-community-usage";
import {
  classifyFailure,
  failureViewCopy,
  type FailureJobLike,
} from "@/app/(dashboard)/video-editor/_v2/failure-view";
export {
  toPublicVideoJobStatus,
  VIDEO_JOB_INFLIGHT_STATUSES,
} from "@/lib/mcp/video-job-status";

const WORKER_REQUEUE_MESSAGE_RE = /^worker restarted - requeued (\d+)\/(\d+)$/;
export const VIDEO_JOB_CANCELED_ERROR = "__job_canceled__";
export const VIDEO_JOB_NOT_PROCESSING_ERROR = "video_job_not_processing";
function restartRequeueCount(errorMessage: string | null): number {
  const match = (errorMessage ?? "").match(WORKER_REQUEUE_MESSAGE_RE);
  return match ? Number(match[1]) : 0;
}

// Pipeline steps that run BEFORE the render route. At these stages nothing billable or
// irreversible has happened yet: no clip reserved (render), no HeyGen call (avatar/composite),
// no gallery Video row (burn). Only these are safe to requeue and replay from the top after a
// worker restart. Anything else (incl. unknown/future steps) is failed instead, so a restart
// can never double-charge clip quota or HeyGen.
const SAFE_TO_REQUEUE_STEPS = new Set(["tts", "captions", "keywords", "stock", "config"]);

/**
 * Shared transient-SQLite retry for every VideoJob read/write, exported so sibling modules
 * (e.g. the stall watchdog) get the same P1008/P2028 handling instead of duplicating it.
 * `scope` is only the log prefix.
 */
export function withVideoJobSqliteRetry<T>(scope: string, operation: () => Promise<T>): Promise<T> {
  return withTransientSqliteRetry(operation, {
    onRetry: ({ attempt, delayMs, error }) => {
      const code = error && typeof error === "object" && "code" in error
        ? String((error as { code?: unknown }).code)
        : "unknown";
      console.warn(`[video-job] ${scope} transient SQLite ${code}; retry ${attempt} in ${delayMs}ms`);
    },
  });
}

export class VideoJobFundingError extends Error {
  readonly code = "insufficient_render_funding";

  constructor(
    message: string,
    public readonly remainingMinutes: number,
  ) {
    super(message);
    this.name = "VideoJobFundingError";
  }
}

export type CreateVideoJobOptions = {
    projectId?: string | null;
    budgetQuoteId?: string | null;
    type?: string | null;
    idempotencyFingerprint?: string | null;
    projectVisualPin?: {
      contentPreflightId: string | null;
      projectVisualContextJson: string;
    } | null;
    brandVisualAcceptanceJson?: string | null;
    funding?: { meteredMinutes: number; creditsLive: boolean };
    /** T14 (A10): "waiting_import" parks the job until its presenter import is ready — the
     *  worker never claims it, so it holds no render slot. Default "queued". */
    initialStatus?: "queued" | "waiting_import";
};


export async function createVideoJob(userId: string, input: unknown, idempotencyKey?: string, opts: CreateVideoJobOptions = {}) {
  if (opts.funding) await syncMinuteWindow(userId);
  return prisma.$transaction(tx => createVideoJobInTransaction(tx, userId, input, idempotencyKey, opts));
}

export async function createVideoJobInTransaction(tx: Prisma.TransactionClient, userId: string, input: unknown, idempotencyKey?: string, opts: CreateVideoJobOptions = {}) {
  const preparedInput = (() => {
    if (
      (opts.type && opts.type !== "create")
      || !input
      || typeof input !== "object"
      || Array.isArray(input)
    ) return input;
    const candidate = input as Record<string, unknown>;
    if (
      candidate.mode === "upload"
      || candidate.mode === "broll-rerender"
      || candidate.mode === "export"
      || typeof candidate.script !== "string"
      || !candidate.script.trim()
    ) return input;
    return {
      ...candidate,
      narrationPlan: compileNarrationPlan(candidate.script),
    };
  })();

    await assertRenderEnqueueOpen(tx);
    // Shared web/MCP descendants inherit attribution from their verified source job.
    let budgetQuoteId = opts.budgetQuoteId ?? null;
    const sourceId = preparedInput && typeof preparedInput === "object" && "sourceJobId" in preparedInput ? preparedInput.sourceJobId : null;
    if (typeof sourceId === "string") {
      const source = await tx.videoJob.findFirst({ where: { id: sourceId, userId }, select: { budgetQuoteId: true } });
      budgetQuoteId = source?.budgetQuoteId ?? budgetQuoteId;
    }

    const funding = opts.funding
      ? await reserveMinutesOrCreditsInTransaction(
          tx,
          userId,
          opts.funding.meteredMinutes,
          { creditsLive: opts.funding.creditsLive, ref: idempotencyKey },
        )
      : null;
    if (funding && !funding.allowed) {
      throw new VideoJobFundingError(
        funding.message ?? "เครดิตหรือนาทีคงเหลือไม่เพียงพอ",
        funding.remaining,
      );
    }
    return tx.videoJob.create({
      data: {
        userId,
        budgetQuoteId,
        projectId: opts.projectId ?? null,
        contentPreflightId: opts.projectVisualPin?.contentPreflightId ?? null,
        projectVisualContextJson: opts.projectVisualPin?.projectVisualContextJson ?? null,
        brandVisualAcceptanceJson: opts.brandVisualAcceptanceJson ?? null,
        ...(opts.type ? { type: opts.type } : {}),
        inputJson: JSON.stringify(preparedInput),
        idempotencyKey: idempotencyKey ?? null,
        idempotencyFingerprint: opts.idempotencyFingerprint ?? null,
        ...(opts.initialStatus === "waiting_import"
          ? { status: "waiting_import", currentStep: "import" }
          : { status: "queued" }),
        ...(funding?.allowed
          ? {
              fundingState: "reserved",
              fundedMeteredMinutes: funding.reservedMinutes,
              fundedCreditsSpent: funding.via === "minutes" ? 0 : funding.creditsSpent,
              fundedCreditsFromGranted: funding.via === "minutes" ? 0 : funding.fromGranted,
              fundedCreditsFromPromotional: funding.via === "minutes" ? 0 : funding.fromPromotional,
              fundedCreditFundingJson: funding.via === "minutes" ? null : serializeCreditFunding(funding),
              fundedCreditBalanceAfter: funding.via === "minutes" ? null : funding.balanceAfter,
              walletFundingAuthorized: funding.via === "credits" || funding.via === "mixed",
            }
          : {}),
      },
    });
}

/** Atomically claim the oldest queued job (→ processing). Returns it, or null if none. */
export async function claimNextQueuedJob() {
  const next = await prisma.videoJob.findFirst({ where: { status: "queued" }, orderBy: { createdAt: "asc" } });
  if (!next) return null;
  const res = await withVideoJobSqliteRetry("claim queued", () => prisma.videoJob.updateMany({
    where: { id: next.id, status: "queued" },
    data: { status: "processing", startedAt: new Date() },
  }));
  if (res.count !== 1) return null; // lost the race
  return prisma.videoJob.findUnique({ where: { id: next.id } });
}

/**
 * Atomically claim either a due provider wait or the oldest queued job. Provider waits have
 * priority so a completed external job does not sit behind newly-created work.
 *
 * A provider wait is runnable when its poll time has come — or when it has NO poll time at
 * all AND still carries a provider checkpoint. A `lte` filter can never match NULL, so a
 * never-scheduled row would otherwise sit in waiting_provider forever with no worker ever
 * looking at it. SQLite orders NULLs first on ASC, so these rows are picked up ahead of
 * scheduled ones.
 */
export async function claimNextRunnableJob(now: Date = new Date()) {
  const runnableWait: Prisma.VideoJobWhereInput = {
    status: "waiting_provider",
    OR: [
      { providerNextPollAt: { lte: now } },
      // NULL poll = never scheduled. Only claim it when a provider checkpoint exists, because
      // that checkpoint is what lets the orchestrator RESUME the external job. Without one,
      // runOrchestrator would replay the whole pipeline from the top — re-running TTS, the
      // render and the HeyGen call, and charging the customer's provider account a second
      // time. No current writer produces a checkpoint-less waiting_provider row; leaving such
      // a row inert (status quo) is strictly safer than replaying it.
      { providerNextPollAt: null, providerCheckpointJson: { not: null } },
    ],
  };
  const due = await prisma.videoJob.findFirst({
    where: runnableWait,
    orderBy: [{ providerNextPollAt: "asc" }, { createdAt: "asc" }],
  });
  if (due) {
    const claimed = await withVideoJobSqliteRetry("claim provider wait", () => prisma.videoJob.updateMany({
      where: { id: due.id, ...runnableWait },
      data: { status: "processing", providerNextPollAt: null },
    }));
    if (claimed.count === 1) return prisma.videoJob.findUnique({ where: { id: due.id } });
  }

  return claimNextQueuedJob();
}

export async function saveProviderCheckpoint(id: string, checkpoint: AvatarProviderCheckpointV1) {
  const composite = checkpoint.phase === "composite";
  return withVideoJobSqliteRetry("save provider checkpoint", () => prisma.videoJob.updateMany({
    where: { id, status: "processing" },
    data: {
      providerCheckpointJson: serializeAvatarProviderCheckpoint(checkpoint),
      currentStep: composite ? "composite" : "avatar",
      progress: composite ? 86 : 84,
    },
  }));
}

export async function parkProviderJob(
  id: string,
  checkpoint: AvatarProviderCheckpointV1,
  nextPollAt: Date,
) {
  const composite = checkpoint.phase === "composite";
  return withVideoJobSqliteRetry("park provider job", () => prisma.videoJob.updateMany({
    where: { id, status: "processing" },
    data: {
      status: "waiting_provider",
      currentStep: composite ? "composite" : "avatar",
      progress: composite ? 86 : 84,
      providerCheckpointJson: serializeAvatarProviderCheckpoint(checkpoint),
      providerNextPollAt: nextPollAt,
    },
  }));
}

export async function parkHeroVoiceProviderJob(
  id: string,
  checkpoint: HeroVoiceProviderCheckpointV1,
  nextPollAt: Date,
) {
  return withVideoJobSqliteRetry("park hero voice provider job", () => prisma.videoJob.updateMany({
    where: { id, status: "processing" },
    data: {
      status: "waiting_provider",
      currentStep: "tts",
      progress: 10,
      providerCheckpointJson: serializeHeroVoiceProviderCheckpoint(checkpoint),
      providerNextPollAt: nextPollAt,
    },
  }));
}

export async function clearProviderCheckpoint(
  id: string,
  expectedCheckpointJson: string,
) {
  return withVideoJobSqliteRetry("clear provider checkpoint", () => prisma.videoJob.updateMany({
    where: {
      id,
      status: "processing",
      providerCheckpointJson: expectedCheckpointJson,
    },
    data: {
      providerCheckpointJson: null,
      providerNextPollAt: null,
    },
  }));
}

export async function setJobStep(id: string, currentStep: string, progress: number) {
  await withVideoJobSqliteRetry("set pipeline step", () => prisma.videoJob.update({
    where: { id },
    data: { currentStep, progress },
  }));
}

export async function finishJobWithTransition(
  id: string,
  output: { videoUrl: string; videoId?: string } & Record<string, unknown>,
  opts: {
    now?: Date;
    onTransition?: (input: { tx: Prisma.TransactionClient; job: VideoJob }) => Promise<void>;
  } = {},
) {
  const now = opts.now ?? new Date();
  const owner = await prisma.videoJob.findUnique({
    where: { id },
    select: { status: true, fundingState: true, user: { select: { plan: true } } },
  });
  if (!owner) throw new Error("video_job_not_found");
  if (owner.status === "done") {
    return {
      job: await prisma.videoJob.findUniqueOrThrow({ where: { id } }),
      transitioned: false,
    };
  }

  const mediaExpiresAt = videoExpiryFor(owner.user.plan, now);

  const result = await withVideoJobSqliteRetry("finish job", () => prisma.$transaction(async (tx) => {
    const transitioned = await tx.videoJob.updateMany({
      where: { id, status: "processing" },
      data: {
        status: "done",
        progress: 100,
        outputJson: JSON.stringify(output),
        videoId: output.videoId ?? null,
        finishedAt: now,
        mediaExpiresAt,
        providerCheckpointJson: null,
        providerNextPollAt: null,
        ...(owner.fundingState === "transferred" ? { fundingState: "settled" } : {}),
      },
    });

    // Another terminal transition won after the initial owner lookup. Return an
    // immutable completion, but never resurrect canceled/failed/queued jobs.
    if (transitioned.count === 0) {
      const winner = await tx.videoJob.findUniqueOrThrow({ where: { id } });
      if (winner.status === "done") return { job: winner, transitioned: false };
      if (winner.status === "canceled") throw new Error(VIDEO_JOB_CANCELED_ERROR);
      throw new Error(VIDEO_JOB_NOT_PROCESSING_ERROR);
    }

    const job = await tx.videoJob.findUniqueOrThrow({ where: { id } });
    await opts.onTransition?.({ tx, job });
    if (job.projectId) {
      if (job.type === "export") {
        await tx.editorProject.updateMany({
          where: { id: job.projectId, userId: job.userId, status: { not: "archived" } },
          data: {
            activeExportJobId: job.id,
            ...(output.videoId ? { latestVideoId: output.videoId } : {}),
            status: output.videoId ? "exported" : "post",
            lastOpenedAt: new Date(),
          },
        });
      } else {
        await tx.editorProject.updateMany({
          where: { id: job.projectId, userId: job.userId, status: { not: "archived" } },
          data: {
            activeJobId: job.id,
            ...(output.videoId ? { latestVideoId: output.videoId } : {}),
            status: output.videoId ? "exported" : "post",
            lastOpenedAt: new Date(),
          },
        });
      }
    }

    return { job, transitioned: true };
  }));

  if (result.transitioned && result.job.projectId && result.job.type !== "export") {
    await incrementStyleCommunityUsageForCompletedJob({
      projectId: result.job.projectId,
      userId: result.job.userId,
      jobType: result.job.type,
    }).catch((err) => {
      console.error("[video-job] style community usage increment failed:", err);
    });
  }

  return result;
}

/**
 * Backward-compatible completion API. Callers that need to own a post-completion
 * side effect should use finishJobWithTransition and require transitioned=true.
 */
export async function finishJob(
  id: string,
  output: { videoUrl: string; videoId?: string } & Record<string, unknown>,
  opts: { now?: Date } = {},
) {
  return (await finishJobWithTransition(id, output, opts)).job;
}

// ── Versioned output (ADR 0001) ──────────────────────────────────────────────
// v1 (MCP full pipeline, ORIGINAL shape): { videoUrl, videoId }
// v2 preview (Editor v2 background render): { version: 2, mode: "preview", videoUrl,
//   preview: { captions, config, voiceUrl, voiceModel, audioDurationMs, avatarModel, avatarVideoUrl,
//   avatarMode, avatarIntroSecs, avatarTailSecs, compositeBaseUrl, tailAvatarUrl } }
// Readers MUST accept both — old rows never get migrated.

export interface VideoJobPreviewData {
  captions: { text: string; startMs: number; endMs: number; tag?: string }[];
  config: Record<string, unknown>;
  voiceUrl: string;
  /** Exact TTS voice used for Gallery metadata. Optional for pre-field preview rows. */
  voiceModel?: string;
  audioDurationMs: number;
  /** Acoustic end-of-speech evidence used by the subtitle release gate. */
  speechCoverage?: SubtitleSpeechCoverage;
  avatarModel?: string;
  /** Explicit HeyGen engine selected for this generation. Missing means legacy III. */
  avatarEngine?: "avatar_iii" | "avatar_iv" | "avatar_v";
  avatarVideoUrl?: string | null;
  /** ข้อมูลสำหรับ re-composite อวตารจากจอแต่งซับ (spec 07-03 ข้อ 1) — งานเก่าไม่มี = ซ่อนปุ่มปรับ */
  avatarMode?: string | null;
  avatarIntroSecs?: number;
  avatarTailSecs?: number;
  /** base render ก่อน composite อวตาร = bgVideoUrl ของ /api/heygen/composite */
  compositeBaseUrl?: string | null;
  /** อวตารท้ายคลิป (bookend-both) — จำเป็นตอน re-composite โหมดนั้น */
  tailAvatarUrl?: string | null;
  /** Uploaded-clip cutaway: ranges where the original full-frame speaker overlays B-roll. */
  cutawayPersonRanges?: { start: number; end: number }[];
  /** per-word TTS timeline (script path only) — lets the editor regroup cards
   *  by word count (1/2/3/4 คำ) with exact timing. Absent on cutaway/old jobs
   *  → editor falls back to proportional split. */
  words?: { word: string; startMs: number; endMs: number; startChar: number; endChar: number }[];
  /** exact TTS-spoken text `words` char offsets index into */
  fullText?: string;
}

/**
 * Evidence for the one acoustic alignment attempt a TTS-voice render is allowed to make
 * (ADR 0056). It records the rung of the timing ladder that was reached and the clock that
 * was NOT rendered, so subtitle accuracy can be measured later without another render.
 *
 * Lives here, with the rest of the persisted job output, so readers get the shape typed
 * instead of casting `subtitleEvidence` to a private copy of it.
 */
export type SubtitleVerification = {
  status: "aligned" | "failed" | "skipped" | "timeout";
  /** Alignment failure code when status === "failed", or "card_count_mismatch" info. */
  code?: string;
  /** "partial" (HERO-13): the exact walk measured only part of the script and the
   *  rest was spanned between the measured words. */
  method?: "exact" | "fuzzy" | "ctc" | "partial";
  /** HERO-13: share of the script's words carrying a measured timestamp, in
   *  permille, when `method === "partial"`. Emitted so the apply threshold can be
   *  tuned from production data. */
  partialCoveragePermille?: number;
  acoustic?: import("@/lib/acoustic-subtitle-clock").AcousticEvidence;
  similarityPermille?: number;
  durationMs: number;
  /** Provider-clock cards — the timing that renders unless the alignment above succeeded. */
  ttsCaptions: Array<{ startMs: number; endMs: number }>;
  maxAbsStartDeltaMs?: number;
  medianAbsStartDeltaMs?: number;
  /** ADR 0056: the transcribe route's own partial-coverage findings for this call. */
  routeWarnings?: Array<{ code: string; fromMs?: number; toMs?: number }>;
};

export interface SubtitleAuditEvidence {
  captions: VideoJobPreviewData["captions"];
  words: NonNullable<VideoJobPreviewData["words"]>;
  fullText: string;
  audioDurationMs: number;
  timingSource: SubtitleTimingSource;
  speechCoverage?: SubtitleSpeechCoverage;
  /** The single alignment attempt's evidence — absent on paths that never attempt one. */
  verification?: SubtitleVerification;
  /** Original preview clock identity; does not certify a creator-edited export track. */
  sourceAcoustic?: import("@/lib/acoustic-subtitle-clock").AcousticEvidence;
  /** Export only: whether the burned overlay was retimed to the delivered captions. */
  overlayRetimed?: boolean;
  /** Upload/cutaway only: spans the transcriber could not prove complete (never a failure). */
  uploadWarnings?: TranscribeWarning[];
}

export interface ParsedVideoJobOutput {
  version: 1 | 2;
  videoUrl?: string;
  /** Companion BGM-free MP4 (`-c:v copy` + voice/clip-audio/SFX at -14 LUFS) when `dualTikTokExport` was requested. */
  tiktokSoundVideoUrl?: string;
  videoId?: string;
  sourceJobId?: string;
  subtitleQa?: SubtitleQualityReport;
  subtitleEvidence?: SubtitleAuditEvidence;
  billingReceipt?: VideoJobBillingReceipt;
  /** present only on v2 preview jobs */
  preview?: VideoJobPreviewData | null;
  /** Latest native editor state submitted with a durable export. */
  editSnapshot?: EditorExportSnapshot;
  /** Non-fatal Thai advisories (e.g., targetDurationSec clamped to natural TTS bounds). */
  warnings?: string[];
}

/** Tolerant parser for VideoJob.outputJson — handles v1, v2, null, and garbage. */
export function parseVideoJobOutput(outputJson: string | null): ParsedVideoJobOutput | null {
  if (!outputJson) return null;
  try {
    const raw = JSON.parse(outputJson) as Record<string, unknown>;
    if (typeof raw !== "object" || raw === null) return null;
    const version = raw.version === 2 ? 2 : 1;
    const preview = version === 2 && typeof raw.preview === "object" && raw.preview !== null
      ? (raw.preview as unknown as VideoJobPreviewData)
      : null;
    const subtitleQa = typeof raw.subtitleQa === "object" && raw.subtitleQa !== null
      ? raw.subtitleQa as unknown as SubtitleQualityReport
      : null;
    const billingReceipt = typeof raw.billingReceipt === "object" && raw.billingReceipt !== null
      ? raw.billingReceipt as unknown as VideoJobBillingReceipt
      : null;
    const subtitleEvidence = typeof raw.subtitleEvidence === "object" && raw.subtitleEvidence !== null
      ? raw.subtitleEvidence as unknown as SubtitleAuditEvidence
      : null;
    const editSnapshot = parseEditorExportSnapshot(raw.editSnapshot);
    const warnings = Array.isArray(raw.warnings)
      ? raw.warnings.filter((w): w is string => typeof w === "string" && w.length > 0)
      : [];
    return {
      version,
      videoUrl: typeof raw.videoUrl === "string" ? raw.videoUrl : undefined,
      ...(typeof raw.tiktokSoundVideoUrl === "string" && raw.tiktokSoundVideoUrl
        ? { tiktokSoundVideoUrl: raw.tiktokSoundVideoUrl }
        : {}),
      videoId: typeof raw.videoId === "string" ? raw.videoId : undefined,
      sourceJobId: typeof raw.sourceJobId === "string" ? raw.sourceJobId : undefined,
      ...(subtitleQa ? { subtitleQa } : {}),
      ...(subtitleEvidence ? { subtitleEvidence } : {}),
      ...(billingReceipt ? { billingReceipt } : {}),
      ...(preview ? { preview } : {}),
      ...(editSnapshot ? { editSnapshot } : {}),
      ...(warnings.length > 0 ? { warnings } : {}),
    };
  } catch {
    return null;
  }
}

export type VideoJobFailure = {
  message: string;
  code?: string;
  provider?: string;
  /** Durable retry marker when terminal failure won before its base reservation settled. */
  reservationRefundReason?: string;
};

export async function failJob(
  id: string,
  failure: string | VideoJobFailure,
  /** T14: a job parked in `waiting_import` fails from there (its import failed); every other
   *  caller fails a job the worker is running. */
  opts: { fromStatus?: "processing" | "waiting_import" } = {},
) {
  const normalized = typeof failure === "string" ? { message: failure } : failure;
  const fromStatus = opts.fromStatus ?? "processing";
  const job = await withVideoJobSqliteRetry("fail job", () => prisma.$transaction(async (tx) => {
    const transitioned = await tx.videoJob.updateMany({
      where: { id, status: fromStatus },
      data: {
        status: "failed",
        errorMessage: normalized.message.slice(0, 1000),
        errorCode: normalized.code?.slice(0, 80) ?? null,
        errorProvider: normalized.provider?.slice(0, 80) ?? null,
        ...(normalized.reservationRefundReason
          ? {
              reservationRefundPending: true,
              reservationRefundReason: normalized.reservationRefundReason.slice(0, 160),
            }
          : {}),
        finishedAt: new Date(),
        providerNextPollAt: null,
      },
    });
    if (transitioned.count === 0) {
      return tx.videoJob.findUniqueOrThrow({ where: { id } });
    }

    const job = await tx.videoJob.findUniqueOrThrow({ where: { id } });
    if (job.projectId) {
      if (job.type === "export") {
        await tx.editorProject.updateMany({
          where: { id: job.projectId, userId: job.userId, activeExportJobId: job.id },
          data: { status: "post", lastOpenedAt: new Date() },
        });
      } else {
        await tx.editorProject.updateMany({
          where: { id: job.projectId, userId: job.userId, activeJobId: job.id },
          data: { status: "draft", lastOpenedAt: new Date() },
        });
      }
    }
    return job;
  }));
  // Pre-render wallet funding is still owned by VideoJob. Once transferred,
  // RenderJob/render-route owns any refund and this is an idempotent no-op.
  const { refundVideoJobFunding } = await import("@/lib/mcp/video-job-funding");
  await refundVideoJobFunding(id, job.userId, "job-failed");
  return job;
}

// ── T6: failure transparency for get_video_status ───────────────────────────────────────

/**
 * errorCode === null covers every legacy row (the 29 historical NULL-code failures, audit
 * 2026-10-01) AND any future direct status-flip that bypasses `failJob` (e.g. the worker-
 * restart recovery path in `recoverProcessingJobsAfterWorkerRestart`, which never calls
 * `failJob`). Mapped to this fixed code at READ time (Global Constraints "Failure fields").
 */
export const INTERNAL_JOB_FAILURE_CODE = "internal";

/** Session-authored (plan dispatch) — used ONLY for the internal/null-errorCode fallback. */
export const INTERNAL_JOB_FAILURE_USER_ACTION =
  "ระบบขัดข้องชั่วคราว ลองสั่งสร้างใหม่อีกครั้ง หากยังไม่สำเร็จติดต่อทีมงานพร้อมแจ้งรหัสงานนี้";

/** Session-authored (plan dispatch) — appended whenever the failed job had an avatar. HeyGen
 *  is billed directly to the customer's own BYOK account; our funding/refund system never
 *  touches that spend, so it stays non-refundable even when the base render funding is. */
export const HEYGEN_AVATAR_NON_REFUNDABLE_SUFFIX =
  "ค่าใช้จ่าย HeyGen ที่ใช้ไปแล้วคิดจากบัญชี HeyGen ของคุณโดยตรงและไม่สามารถคืนได้";

/** Internal vendors behind managed, product-funded features (RunPod = Hero AI Image, OmniVoice
 *  = Hero AI Voice). `errorProvider` exists so a customer knows which of THEIR OWN keys to fix;
 *  these have no customer key, and their vendor names stay private (PR-A security low S5). BYOK
 *  providers (heygen, elevenlabs, gemini, …) keep the field. Matched by provider FAMILY (prefix,
 *  case-insensitive) so a writer's variant label (`runpod-hero-image`, `omnivoice-…`) can never
 *  leak the vendor name (R-T8-3). */
const MANAGED_ERROR_PROVIDER_FAMILIES = ["runpod", "omnivoice"] as const;

function isManagedErrorProvider(provider: string): boolean {
  const normalized = provider.trim().toLowerCase();
  return MANAGED_ERROR_PROVIDER_FAMILIES.some((family) => normalized.startsWith(family));
}

export interface FailedJobFields {
  errorCode: string;
  errorProvider?: string;
  message: string;
  userAction: string;
  refunded: boolean;
  refundPending: boolean;
}

/** The subset of VideoJob columns the derivation reads. */
export interface FailedJobLike {
  id: string;
  /** The job owner. Scopes the RenderJob refund query below, so a chain id list can never
   *  read another tenant's charge state (PR-A security low S4). */
  userId: string;
  errorCode: string | null;
  errorMessage: string | null;
  errorProvider: string | null;
  currentStep: string | null;
  reservationRefundPending: boolean;
  fundingState: string;
  inputJson: string;
}

/** A job "had an avatar" when it was configured to call HeyGen, regardless of which step
 *  ultimately failed — the BYOK non-refundability fact holds for the whole job, not just
 *  the avatar step. Mirrors the `CreateInput.avatarMode`/`avatarId` shape without importing
 *  orchestrator.ts (a heavy, worker-only module this read path should not pull in). */
function jobHadAvatar(inputJson: string): boolean {
  try {
    const parsed = JSON.parse(inputJson) as { avatarMode?: unknown; avatarId?: unknown };
    return typeof parsed.avatarMode === "string" && parsed.avatarMode !== "none"
      && typeof parsed.avatarId === "string" && parsed.avatarId.length > 0;
  } catch {
    return false;
  }
}

/**
 * `{errorCode, errorProvider?, message, userAction, refunded, refundPending}` per the plan's
 * Global Constraints "Failure fields". Reuses the EXISTING Editor v2 Thai copy map
 * (`classifyFailure` + `failureViewCopy`, `_v2/failure-view.ts`) for message/userAction so this
 * module owns no second copy of that taxonomy — the only new copy is the two session-authored
 * strings above, both reserved for cases that map has no entry for (null code; avatar BYOK
 * notice). `message` is the map's heading (GENERIC_ERROR_COPY when there is no code) and is
 * NEVER built from `errorMessage`: that column is diagnostic evidence — classifyUnknownStepFailure
 * stores scrubbed-but-raw causes there (HTTP status lines, upstream body fragments, server paths,
 * English debug text), and failure-view.ts's own contract is that it is never echoed to a
 * customer (PR-A security review S1). The legacy `error` field on get_video_status still
 * returns errorMessage unchanged; that pre-existing exposure is out of this function's scope.
 *
 * `chainJobIds`: the set of VideoJob ids whose RenderJob children count toward "was a clip
 * actually charged." T6 scope is pre-P1, so this is always `[job.id]` today; T8 (the P1
 * preview+export chain) passes every job id in the chain instead — the query below already
 * takes a list so T8 needs no shape change here. Every RenderJob it reads is additionally
 * filtered to `job.userId`, so a chain-building bug can never pull in another tenant's row.
 *
 * T8 `opts` (R-T8-2), both optional and absent for every pre-P1 caller:
 *  - `exportMode`: the failing row is the export half of an MCP chain — the copy map's export
 *    wording ("ส่งออกวิดีโอไม่สำเร็จ…"), exactly what the Editor shows for a failed export.
 *  - `avatarSourceInputJson`: the chain preview's inputJson, so an export that fails after an
 *    avatar preview still carries the HeyGen BYOK notice (the export row has no avatar input).
 */
export async function deriveFailedJobFields(
  job: FailedJobLike,
  chainJobIds: string[],
  opts: { exportMode?: boolean; avatarSourceInputJson?: string | null } = {},
): Promise<FailedJobFields> {
  const hadAvatar = jobHadAvatar(job.inputJson)
    || (typeof opts.avatarSourceInputJson === "string" && jobHadAvatar(opts.avatarSourceInputJson));
  const appendAvatarNotice = (userAction: string): string =>
    hadAvatar ? `${userAction} ${HEYGEN_AVATAR_NON_REFUNDABLE_SUFFIX}` : userAction;

  let errorCode: string;
  let message: string;
  let userAction: string;
  if (job.errorCode == null) {
    errorCode = INTERNAL_JOB_FAILURE_CODE;
    message = GENERIC_ERROR_COPY;
    userAction = appendAvatarNotice(INTERNAL_JOB_FAILURE_USER_ACTION);
  } else {
    errorCode = job.errorCode;
    const failureJob: FailureJobLike = {
      errorCode: job.errorCode,
      errorMessage: job.errorMessage,
      errorProvider: job.errorProvider,
      currentStep: job.currentStep,
      reservationRefundPending: job.reservationRefundPending,
    };
    const kind = classifyFailure(failureJob);
    const copy = failureViewCopy(kind, failureJob, opts.exportMode === true);
    message = copy.heading;
    userAction = appendAvatarNotice(copy.body);
  }

  const { refunded, refundPending } = await deriveSettlementFields([job], chainJobIds);

  return {
    errorCode,
    ...(job.errorProvider && !isManagedErrorProvider(job.errorProvider)
      ? { errorProvider: job.errorProvider }
      : {}),
    message,
    userAction,
    refunded,
    refundPending,
  };
}

export type SettlementJobLike = Pick<FailedJobLike, "userId" | "reservationRefundPending" | "fundingState">;

/**
 * refunded = !any reservationRefundPending across `jobs` && every job's fundingState ∈
 * {none, refunded} && no RenderJob{parentJobId ∈ chainJobIds, reservedQuota: true}
 * (Global Constraints "Failure fields") — a reservedQuota RenderJob means a clip was
 * actually charged and never settled back, so the chain is NOT refunded regardless of
 * fundingState (a stale "transferred" label, per the team's money-truth rule, is not proof
 * either way on its own — the RenderJob check is the source of truth for "was a clip spent").
 *
 * `jobs` takes every persisted row that could hold the chain's real funding — for a single
 * non-chain job that is just `[job]` (the original failed-path call); for an MCP chain's
 * export half the real charge usually sits on the *preview* row (the export row's own
 * fundingState is always "none" — `createVideoJob`'s export calls never pass `funding`), so
 * passing both rows here is what keeps a kept base charge (preview settled, export canceled)
 * from reading as `refunded: true` just because the export row itself was never funded.
 */
export async function deriveSettlementFields(
  jobs: SettlementJobLike[],
  chainJobIds: string[],
): Promise<{ refunded: boolean; refundPending: boolean }> {
  const chargedRenderJob = await prisma.renderJob.findFirst({
    where: { userId: jobs[0].userId, parentJobId: { in: chainJobIds }, reservedQuota: true },
    select: { id: true },
  });
  const refundPending = jobs.some((job) => job.reservationRefundPending);
  const refunded = !refundPending
    && jobs.every((job) => job.fundingState === "none" || job.fundingState === "refunded")
    && !chargedRenderJob;
  return { refunded, refundPending };
}

/**
 * On worker startup, any `processing` job was owned by the previous worker process.
 * Requeue jobs that were interrupted in a pre-render (free) stage so a deploy/restart does
 * not turn a recoverable interruption into a user-visible MCP failure.
 *
 * Jobs at or past `render` are normally NOT auto-requeued — they are failed instead. By then
 * the run has reserved a clip (render) or called HeyGen (avatar/composite), so replaying from
 * the top could double-charge. Editor export is the narrow exception: its durable BURN child
 * is free and linked by parentJobId, so recovery can requeue the parent only when that exact
 * child is still queued/running or has a durable output to reuse.
 */
export async function recoverProcessingJobsAfterWorkerRestart(opts: { maxRequeues?: number; now?: Date } = {}) {
  const rawMaxRequeues = Number(opts.maxRequeues ?? 2);
  const maxRequeues = Number.isFinite(rawMaxRequeues) ? Math.max(0, Math.floor(rawMaxRequeues)) : 2;
  const now = opts.now ?? new Date();
  const jobs = await prisma.videoJob.findMany({
    where: {
      OR: [
        { status: "processing" },
        {
          status: "failed",
          type: "export",
          currentStep: "burn",
          errorMessage: { startsWith: "worker restarted during burn - not auto-requeued" },
        },
      ],
    },
    select: {
      id: true,
      userId: true,
      type: true,
      status: true,
      projectId: true,
      videoId: true,
      currentStep: true,
      errorMessage: true,
      budgetQuoteId: true,
      budgetCheckpointJson: true,
      providerCheckpointJson: true,
      providerNextPollAt: true,
      project: { select: { activeExportJobId: true } },
    },
  });

  let requeued = 0;
  let failed = 0;
  let parked = 0;

  for (const job of jobs) {
    const legacyFailedBurnCanRecover = job.status === "failed"
      && job.currentStep === "burn"
      && job.project?.activeExportJobId === job.id
      && !job.videoId;
    const exportRestartStep = job.type === "export"
      && (job.currentStep === "burn" || job.currentStep === "save");
    if (exportRestartStep && (job.status === "processing" || legacyFailedBurnCanRecover)) {
      const burn = await prisma.renderJob.findFirst({
        where: {
          parentJobId: job.id,
          userId: job.userId,
          type: "BURN",
          status: { in: ["QUEUED", "RUNNING", "DONE"] },
        },
        orderBy: { createdAt: "desc" },
        select: { status: true, videoUrl: true },
      });
      const childCanResume = burn != null
        && (burn.status !== "DONE" || !!burn.videoUrl)
        && (job.currentStep !== "save" || (!!job.videoId && burn.status === "DONE" && !!burn.videoUrl));
      if (childCanResume) {
        const res = await prisma.videoJob.updateMany({
          where: { id: job.id, status: job.status },
          data: {
            status: "queued",
            currentStep: null,
            progress: 0,
            startedAt: null,
            finishedAt: null,
            providerNextPollAt: null,
            reservationRefundPending: false,
            reservationRefundReason: null,
            // Durable-child recovery is intentionally not bounded by the pre-render
            // replay counter: every restart polls or reuses the same RenderJob id, so
            // it cannot repeat a paid or irreversible side effect.
            errorMessage: "worker restarted during burn - resumed durable child",
          },
        });
        if (res.count === 1) {
          requeued++;
          if (legacyFailedBurnCanRecover && job.projectId) {
            await prisma.editorProject.updateMany({
              where: { id: job.projectId, userId: job.userId, activeExportJobId: job.id },
              data: { status: "exporting", lastOpenedAt: now },
            });
          }
        }
        continue;
      }
    }

    // The extra failed rows above exist only for the one-time recovery of the exact
    // legacy burn-restart signature. Every other recovery policy still applies solely
    // to work that was processing when this worker booted.
    if (job.status !== "processing") continue;

    const heroVoiceCheckpoint = parseHeroVoiceProviderCheckpoint(job.providerCheckpointJson);
    if (heroVoiceCheckpoint && job.currentStep === "tts") {
      const res = await prisma.videoJob.updateMany({
        where: { id: job.id, status: "processing" },
        data: {
          status: "waiting_provider",
          providerCheckpointJson: serializeHeroVoiceProviderCheckpoint(heroVoiceCheckpoint),
          providerNextPollAt: job.providerNextPollAt ?? now,
        },
      });
      if (res.count === 1) parked++;
      continue;
    }

    const checkpoint = parseAvatarProviderCheckpoint(job.providerCheckpointJson);
    const isProviderStage = job.currentStep === "avatar"
      || job.currentStep === "composite_queue"
      || job.currentStep === "composite";
    if (checkpoint && isProviderStage) {
      let resumable = checkpoint;
      if (checkpoint.phase === "intro_generate") {
        if (!checkpoint.avatar.introVideoId) {
          const res = await prisma.videoJob.updateMany({
            where: { id: job.id, status: "processing" },
            data: {
              status: "failed",
              errorMessage: "worker restarted during HeyGen generate with unknown provider outcome - manual recovery required",
              finishedAt: now,
              providerNextPollAt: null,
            },
          });
          if (res.count === 1) failed++;
          continue;
        }
        resumable = { ...checkpoint, phase: "intro_wait" };
      } else if (checkpoint.phase === "tail_generate") {
        if (!checkpoint.avatar.tailVideoId) {
          const res = await prisma.videoJob.updateMany({
            where: { id: job.id, status: "processing" },
            data: {
              status: "failed",
              errorMessage: "worker restarted during HeyGen generate with unknown provider outcome - manual recovery required",
              finishedAt: now,
              providerNextPollAt: null,
            },
          });
          if (res.count === 1) failed++;
          continue;
        }
        resumable = { ...checkpoint, phase: "tail_wait" };
      }

      const res = await prisma.videoJob.updateMany({
        where: { id: job.id, status: "processing" },
        data: {
          status: "waiting_provider",
          providerCheckpointJson: serializeAvatarProviderCheckpoint(resumable),
          providerNextPollAt: job.providerNextPollAt ?? now,
        },
      });
      if (res.count === 1) parked++;
      continue;
    }

    if (job.budgetQuoteId && job.budgetCheckpointJson && !SAFE_TO_REQUEUE_STEPS.has(job.currentStep ?? "")) {
      const { resumeKnownBudgetWorkInTransaction } = await import("./video-budget-checkpoint");
      if (await prisma.$transaction(tx => resumeKnownBudgetWorkInTransaction(tx, job.userId, job.id, true))) {
        requeued++;
        continue;
      }
      // Late ambiguous work cannot be replayed or refunded by generic recovery.
      await prisma.videoJob.updateMany({ where: { id: job.id, status: "processing" }, data: { status: "confirmation_required", errorCode: "confirmation_required", errorMessage: "ต้องตรวจสอบผลของงานเดิมก่อนทำต่อ", reservationRefundPending: false } });
      parked++;
      continue;
    }
    const previousRequeues = restartRequeueCount(job.errorMessage);
    const isSafeToReplay = job.currentStep === null || SAFE_TO_REQUEUE_STEPS.has(job.currentStep);
    const retryLimitReached = previousRequeues >= maxRequeues;

    if (!isSafeToReplay || retryLimitReached) {
      const reason = !isSafeToReplay
        ? job.currentStep === "burn"
          ? "worker restarted during burn - not auto-requeued to avoid duplicate gallery rows"
          : `worker restarted after billable step (${job.currentStep ?? "unknown"}) - not auto-requeued to avoid double-charging`
        : `worker restarted - retry limit exceeded after ${previousRequeues} requeue(s)`;
      const res = await prisma.videoJob.updateMany({
        where: { id: job.id, status: "processing" },
        data: {
          status: "failed",
          errorMessage: reason,
          reservationRefundPending: true,
          reservationRefundReason: `worker_restart_${job.currentStep ?? "unknown"}_failed`,
          finishedAt: now,
          providerNextPollAt: null,
        },
      });
      if (res.count === 1) failed++;
      continue;
    }

    const nextRequeue = previousRequeues + 1;
    const res = await prisma.videoJob.updateMany({
      where: { id: job.id, status: "processing" },
      data: {
        status: "queued",
        currentStep: null,
        progress: 0,
        startedAt: null,
        finishedAt: null,
        errorMessage: `worker restarted - requeued ${nextRequeue}/${maxRequeues}`,
      },
    });
    if (res.count === 1) requeued++;
  }

  return { inspected: jobs.length, requeued, parked, failed };
}
