import { VideoBudgetHoldError } from "@/lib/mcp/video-budget-admission";
import "server-only";

import { createHash } from "node:crypto";
import type { AiGenerationJob } from "@prisma/client";
import {
  buildArtworkOnlyPrompt,
  dimensionsForAspectRatio,
  isAiImageAspectRatio,
  previewGenerationInput,
  resolveHeroImageModelDefinition,
  type AiImageAspectRatio,
  type AiImageStyle,
} from "@/lib/ai-image-policy";
import { ensureMonthlyGrant } from "@/lib/credits";
import { videoExpiryFor } from "@/lib/plan-limits";
import { prisma } from "@/lib/prisma";
import {
  completeImageJob,
  claimPlannedImageAttemptSubmission,
  createReservedImageJob,
  failAndRefundAiJob,
  latestImageGenerationAttempt,
  markImageAttemptProgress,
  markImageAttemptSubmitted,
  replaceCanceledImageAttempt,
  recordImageAttemptCost,
} from "@/lib/ai-generation-jobs.server";
import {
  imageFundingSnapshotFromBrandVisualAcceptance,
  type BrandVisualJobAcceptance,
} from "@/lib/brand-visual-job-acceptance.server";
import { persistAiGenerationImage } from "@/lib/ai-generation-media.server";
import { withTransientDbRetry } from "@/lib/prisma-transient-retry";
import {
  ImageGenerationConfigError,
  describeImageOffer,
  pollImageGenerationAttempt,
  prepareImageGeneration,
  submitPreparedImageGeneration,
  type ImageGenerationAttemptRef,
} from "@/lib/image-generation-provider.server";
import {
  classifyRunpodTerminalFailure,
  DEFAULT_HERO_RUNPOD_ORPHAN_QUEUE_MS,
  recordHeroRunpodFailure,
  recordHeroRunpodSuccess,
  shouldRetryQueuedRunpodJob,
  type RunpodTerminalFailure,
} from "@/lib/hero-image-resilience";
import {
  cancelRunpodImageJob,
  getRunpodEndpointHealth,
} from "@/lib/runpod-serverless";
import { isHeroRunpodRoute, usesCustomRunpodEndpoint } from "@/lib/hero-image-route-policy";
import { resolveProjectVisualPromptForVideoScene } from "@/lib/project-look.server";
import { recordVisualBeatAsset } from "@/lib/content-preflight.server";
import type {
  CompiledBrandVisualPrompt,
  SceneRenderingDirection,
} from "@/lib/brand-visual-system";
import { resolveBrandVisualAccessByUserId } from "@/lib/brand-visual-rollout.server";
import { HERO_IMAGE_DAILY_CAP } from "@/lib/hero-image-rate-limit";
import { resolveHeroAiImageAccess } from "@/lib/internal-ai-access";

const TERMINAL_PROVIDER = new Set(["FAILED", "TIMED_OUT", "CANCELLED"]);

function activeHeroModel() {
  return resolveHeroImageModelDefinition();
}

export class HeroImageGenerationError extends Error {
  constructor(
    message: string,
    readonly code:
      | "INSUFFICIENT_CREDITS"
      | "ALLOWANCE_EXHAUSTED"
      | "FEATURE_LOCKED"
      | "RATE_LIMITED"
      | "PARENT_VIDEO_TERMINAL"
      | "NOT_CONFIGURED"
      | "PROVIDER_FAILED"
      | "PROVIDER_POLL_FAILED"
      | "PROVIDER_TIMEOUT"
      | "OUTPUT_INVALID",
    readonly status = 503,
    readonly providerFailure?: RunpodTerminalFailure,
  ) {
    super(message);
    this.name = "HeroImageGenerationError";
  }
}

export function describeHeroImageOffer() {
  return describeImageOffer(activeHeroModel());
}

export type HeroImageGenerationResult = {
  jobId: string;
  outputUrl: string;
  creditCost: number;
  fundingSource: string;
  allowanceUnits: number;
  creditsFromGranted: number;
  creditsFromPromotional: number;
  creditsFromPurchased: number;
  provider: "runpod";
  providerModel: string;
  providerRoute: string | null;
  providerJobId: string | null;
  delayTimeMs: number | null;
  executionTimeMs: number | null;
  providerReportedCostUsdMicros: number | null;
};

function deterministicSeed(idempotencyKey: string): number {
  const digest = createHash("sha256").update(idempotencyKey).digest();
  return digest.readUInt32BE(0) & 0x7fffffff;
}

function completedResult(job: AiGenerationJob): HeroImageGenerationResult {
  if (!job.outputUrl) throw new HeroImageGenerationError("งานภาพเสร็จแต่ไม่พบไฟล์ผลลัพธ์", "OUTPUT_INVALID");
  return {
    jobId: job.id,
    outputUrl: job.outputUrl,
    creditCost: job.creditCost,
    fundingSource: job.fundingSource,
    allowanceUnits: job.allowanceUnits,
    creditsFromGranted: job.creditsFromGranted,
    creditsFromPromotional: job.creditsFromPromotional,
    creditsFromPurchased: job.creditsFromPurchased,
    provider: "runpod",
    providerModel: job.providerModel || activeHeroModel().providerModel,
    providerRoute: job.providerRoute,
    providerJobId: job.providerJobId,
    delayTimeMs: job.delayTimeMs,
    executionTimeMs: job.executionTimeMs,
    providerReportedCostUsdMicros: job.providerReportedCostUsdMicros,
  };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Durable, idempotent Hero AI Image generation for one Video Editor scene.
 * This seam is RunPod-only by contract: it never imports or invokes KIE and it
 * never changes provider/model after credits have been quoted and reserved.
 */
export type HeroImageGenerationInput = {
  userId: string;
  plan: string;
  prompt: string;
  idempotencyKey: string;
  videoJobId: string;
  sceneIndex: number;
  sceneTitle?: string;
  aspectRatio?: AiImageAspectRatio;
  style?: AiImageStyle;
  sceneRenderingDirection?: SceneRenderingDirection;
  /** Recorded on the job for observability only. It no longer shapes the prompt:
   * per ADR 0007 a screen may legitimately show plausible English UI, and the
   * clause it used to switch on ("simple abstract visual states and unlabeled
   * controls") was art direction that flattened screens. Whether an interface
   * appears, and what it shows, is scene content and belongs to the Visual Beat
   * — `buildHeroImagePrompt` already states it there when the brief asks for one. */
  interfaceExpected?: boolean;
  timeoutMs?: number;
  brandVisualPrompt?: {
    source: "project-look" | "brand-revision" | "suggested";
    compiled: CompiledBrandVisualPrompt;
    visualBeatId?: string;
    identityKey?: string;
    lookIdentityKey?: string;
  };
  /** The person's own description, in English, as it went into `brandVisualPrompt`. Kept with the order,
   * so that the same order asked for again is the same picture (`orderedPictureWords`). */
  pictureWords?: string;
  /** Scene Reroll must not replace the reusable Visual Beat until its Ken
   * Burns derivative is deliverable and the creator deliberately applies it.
   * The broll-rerender worker links the candidate after successful Apply. */
  deferVisualBeatLink?: boolean;
  /** Immutable policy captured when the parent VideoJob was accepted. Preview,
   * Studio and post-phase reroll surfaces omit it and use live admission. */
  brandVisualAcceptance?: BrandVisualJobAcceptance;
  brandLookPreviewReservation?: {
    itemId: string;
    expectedImageJobId: string | null;
  };
  productSurface?: "hero_video" | "automix" | "scene_reroll" | "brand_visual_preview";
};

function extractAspectRatioFromJsonRecord(rawJson: string | null | undefined): AiImageAspectRatio | null {
  if (!rawJson) return null;
  try {
    const parsed = JSON.parse(rawJson) as Record<string, unknown>;
    const candidates: Array<Record<string, unknown> | null> = [
      parsed,
      parsed.preview && typeof parsed.preview === "object"
        ? (parsed.preview as Record<string, unknown>)
        : null,
      parsed.preview && typeof parsed.preview === "object" && (parsed.preview as Record<string, unknown>).config && typeof (parsed.preview as Record<string, unknown>).config === "object"
        ? ((parsed.preview as Record<string, unknown>).config as Record<string, unknown>)
        : null,
      parsed.config && typeof parsed.config === "object"
        ? (parsed.config as Record<string, unknown>)
        : null,
    ];
    for (const candidate of candidates) {
      if (!candidate) continue;
      if (isAiImageAspectRatio(candidate.aspectRatio)) {
        return candidate.aspectRatio;
      }
      const width = Number(candidate.width);
      const height = Number(candidate.height);
      if (Number.isFinite(width) && Number.isFinite(height) && width > 0 && height > 0) {
        if (width > height) return "16:9";
        if (width === height) return "1:1";
        return "9:16";
      }
    }
  } catch {
    // ignore malformed json
  }
  return null;
}

export async function resolveVideoHeroAspectRatio(input: {
  userId: string;
  videoJobId: string;
  aspectRatio?: AiImageAspectRatio;
}): Promise<AiImageAspectRatio> {
  if (isAiImageAspectRatio(input.aspectRatio)) {
    return input.aspectRatio;
  }
  const job = await prisma.videoJob.findFirst({
    where: { id: input.videoJobId, userId: input.userId },
    select: {
      inputJson: true,
      outputJson: true,
      project: { select: { draftJson: true } },
    },
  });
  if (job) {
    const fromProject = extractAspectRatioFromJsonRecord(job.project?.draftJson);
    if (fromProject) return fromProject;
    const fromInput = extractAspectRatioFromJsonRecord(job.inputJson);
    if (fromInput) return fromInput;
    const fromOutput = extractAspectRatioFromJsonRecord(job.outputJson);
    if (fromOutput) return fromOutput;
    return "9:16";
  }
  const storyFilm = await prisma.storyFilmProject.findFirst({
    where: { id: input.videoJobId, userId: input.userId },
    select: { aspectRatio: true },
  });
  if (storyFilm && isAiImageAspectRatio(storyFilm.aspectRatio)) {
    return storyFilm.aspectRatio;
  }
  return "9:16";
}

async function prepareHeroImageReservation(input: HeroImageGenerationInput) {
  // The verified private BF16 image needs about ten minutes for a completely
  // fresh 28 GB pull, while FlashBoot revivals complete in seconds. Keep the
  // wait bounded above the worker's 800-second initialization ceiling so the
  // exact provider job can still be cancelled and refunded on exhaustion.
  const timeoutMs = Math.max(30_000, Math.min(input.timeoutMs ?? 840_000, 900_000));
  const configuredOrphanQueueMs = Number(process.env.HERO_RUNPOD_ORPHAN_QUEUE_MS);
  const orphanQueueMs = Number.isFinite(configuredOrphanQueueMs)
    ? Math.max(30_000, Math.min(timeoutMs, Math.floor(configuredOrphanQueueMs)))
    : DEFAULT_HERO_RUNPOD_ORPHAN_QUEUE_MS;
  const aspectRatio = await resolveVideoHeroAspectRatio({
    userId: input.userId,
    videoJobId: input.videoJobId,
    aspectRatio: input.aspectRatio,
  });
  const style = input.style ?? "photoreal";
  const { width, height } = dimensionsForAspectRatio(aspectRatio);
  const projectVisual = input.brandVisualPrompt ?? await resolveProjectVisualPromptForVideoScene({
    userId: input.userId,
    videoJobId: input.videoJobId,
    sceneIndex: input.sceneIndex,
    sceneRenderingDirection: input.sceneRenderingDirection,
  });
  const actor = await prisma.user.findUnique({
    where: { id: input.userId },
    select: { id: true, email: true, role: true, plan: true, suspended: true, trialStartedAt: true },
  });
  if (!actor) throw new HeroImageGenerationError("ไม่พบบัญชีผู้ใช้", "FEATURE_LOCKED", 403);
  const heroImageAccess = await resolveHeroAiImageAccess(actor);
  const brandVisualAccess = projectVisual
    ? input.brandVisualAcceptance
      ? {
          canUse: true,
          cohort: input.brandVisualAcceptance.cohort,
          bucket: input.brandVisualAcceptance.rolloutBucket,
        }
      : await resolveBrandVisualAccessByUserId(actor)
    : null;
  // The free pictures may be used up since an order was taken in, by that very order too: it took its own
  // then, and asking for it again takes no other.
  const takenIn = heroImageAccess.reason === "allowance_exhausted" && await prisma.aiGenerationJob.count({
    where: { userId: input.userId, idempotencyKey: input.idempotencyKey },
  }) > 0;
  if (!heroImageAccess.canUse && !takenIn && !brandVisualAccess?.canUse && !input.brandVisualAcceptance) {
    if (heroImageAccess.reason === "allowance_exhausted") {
      throw new HeroImageGenerationError(
        "ใช้สิทธิ์ทดลอง Hero AI Image ครบ 8 ภาพแล้ว อัปเกรดเพื่อสร้างต่อ",
        "ALLOWANCE_EXHAUSTED",
        403,
      );
    }
    throw new HeroImageGenerationError(
      "Hero AI Image ใช้ได้กับสมาชิก PRO/BUSINESS — อัปเกรดเพื่อปลดล็อก",
      "FEATURE_LOCKED",
      403,
    );
  }
  // This is the exact provider-neutral prompt contract that passed the
  // 21-image gate. Appending the legacy photoreal preset would overwrite a
  // creator-selected comic, marker or retro format.
  const artworkPrompt = projectVisual
    ? {
        positive: projectVisual.compiled.positive,
        negative: projectVisual.compiled.negative,
      }
    : buildArtworkOnlyPrompt(input.prompt, style);
  const providerSeed = deterministicSeed(input.idempotencyKey);
  const providerPromptHash = createHash("sha256").update(artworkPrompt.positive).digest("hex");
  const activeModel = activeHeroModel();
  let prepared;
  try {
    prepared = prepareImageGeneration(activeModel, {
      prompt: artworkPrompt.positive,
      // Both `qwen-image-2512` (RunPod public) and `z-image-turbo` declare
      // `negativePromptDelivery: "ignored"`: this value is carried as the
      // protocol field and never reaches the model on the public route.
      negativePrompt: artworkPrompt.negative,
      width,
      height,
      seed: providerSeed,
      aspectRatio,
    });
  } catch {
    throw new HeroImageGenerationError(
      "Hero AI Image ยังไม่พร้อมใช้งานในขณะนี้",
      "NOT_CONFIGURED",
    );
  }
  if (prepared.provider !== "runpod" || !isHeroRunpodRoute(prepared.providerRoute)) {
    throw new HeroImageGenerationError(
      "Hero AI Image ยังไม่พร้อมใช้งาน จึงหยุดงานก่อนหักเครดิต",
      "NOT_CONFIGURED",
    );
  }

  await ensureMonthlyGrant(input.userId);
  const reserved = await createReservedImageJob({
    userId: input.userId,
    model: activeModel.id,
    inputPreview: previewGenerationInput(artworkPrompt.positive),
    inputJson: JSON.stringify({
      engine: "runpod",
      aspectRatio,
      style,
      width,
      height,
      artworkOnly: true,
      videoJobId: input.videoJobId,
      sceneIndex: input.sceneIndex,
      providerPromptHash,
      providerSeed,
      ...(input.pictureWords ? { pictureWords: input.pictureWords } : {}),
      interfaceExpected: input.interfaceExpected === true,
      brandVisualSource: projectVisual?.source ?? null,
      visualFormatId: projectVisual?.compiled.visualFormatId ?? null,
      visualRecipeVersion: projectVisual?.compiled.recipeVersion ?? null,
      visualBeatId: input.deferVisualBeatLink ? null : projectVisual?.visualBeatId ?? null,
      brandVisualIdentityKey: input.deferVisualBeatLink ? null : projectVisual?.identityKey ?? null,
      brandLookIdentityKey: projectVisual?.lookIdentityKey ?? null,
      brandVisualCohort: brandVisualAccess?.cohort ?? null,
      brandVisualRolloutBucket: brandVisualAccess?.bucket ?? null,
    }),
    creditCost: prepared.quote.credits,
    quoteVersion: prepared.quote.version,
    costBudgetUsdMicros: prepared.quote.costBudgetUsdMicros,
    provider: prepared.provider,
    providerModel: prepared.providerModel,
    providerRoute: prepared.providerRoute,
    providerEndpoint: prepared.providerEndpoint,
    estimatedCostUsdMicros: prepared.quote.estimatedProviderCostUsdMicros,
    idempotencyKey: input.idempotencyKey,
    mediaExpiresAt: videoExpiryFor(input.plan),
    productSurface: input.productSurface
      ?? (input.brandLookPreviewReservation ? "brand_visual_preview" : input.deferVisualBeatLink ? "scene_reroll" : "hero_video"),
    fundingPolicy: heroImageAccess.mode === "trial" ? "conversion-trial" : "credits-only",
    fundingSnapshot: input.brandVisualAcceptance
      ? imageFundingSnapshotFromBrandVisualAcceptance(input.brandVisualAcceptance)
      : undefined,
    dailyRateLimit: actor?.role === "ADMIN" ? undefined : { cap: HERO_IMAGE_DAILY_CAP },
    reservationLink: input.brandLookPreviewReservation ? {
      brandLookPreviewItemId: input.brandLookPreviewReservation.itemId,
      expectedImageJobId: input.brandLookPreviewReservation.expectedImageJobId,
    } : undefined,
  });
  if (!reserved.ok) {
    if (reserved.reason === "parent_terminal") {
      throw new HeroImageGenerationError(
        "งานวิดีโอถูกยกเลิกหรือจบแล้ว จึงไม่เริ่มสร้างภาพใหม่",
        "PARENT_VIDEO_TERMINAL",
        409,
      );
    }
    if (reserved.reason === "rate_limited") {
      throw new HeroImageGenerationError(
        `Hero AI Image ใช้ครบโควต้าต่อวันแล้ว ลองใหม่ได้ในอีก ~${reserved.retryAfterSec ?? 1} วินาที`,
        "RATE_LIMITED",
        429,
      );
    }
    if (reserved.reason === "allowance_exhausted") {
      throw new HeroImageGenerationError(
        "ใช้สิทธิ์ทดลอง Hero AI Image ครบ 8 ภาพแล้ว อัปเกรดเพื่อสร้างต่อหรือเปลี่ยนไปใช้ Stock ฟรี",
        "ALLOWANCE_EXHAUSTED",
        402,
      );
    }
    throw new HeroImageGenerationError(
      `เครดิตไม่พอสำหรับ Hero AI Image ต้องใช้ ${prepared.quote.credits} เครดิตต่อฉาก (คงเหลือ ${reserved.balanceAfter})`,
      "INSUFFICIENT_CREDITS",
      402,
    );
  }

  return {
    timeoutMs,
    orphanQueueMs,
    prepared,
    projectVisual,
    reserved,
  };
}

/** Reserve and durably link one image job without submitting provider work.
 * Preview uses this to commit all three paid/allowance work items before any
 * long poll begins. Calling generateHeroImageForVideo with the same input then
 * resumes this exact reservation and submits it once. */
export async function reserveHeroImageForVideo(input: HeroImageGenerationInput) {
  return (await prepareHeroImageReservation(input)).reserved.job;
}

export async function generateHeroImageForVideo(
  input: HeroImageGenerationInput,
): Promise<HeroImageGenerationResult> {
  const {
    timeoutMs,
    orphanQueueMs,
    prepared,
    projectVisual,
    reserved,
  } = await prepareHeroImageReservation(input);
  let job = reserved.job;
  if (job.status === "completed") {
    if (!input.deferVisualBeatLink && projectVisual?.visualBeatId && projectVisual.identityKey && job.outputUrl) {
      await recordVisualBeatAsset({
        userId: input.userId,
        beatId: projectVisual.visualBeatId,
        outputUrl: job.outputUrl,
        imageJobId: job.id,
        identityKey: projectVisual.identityKey,
      });
    }
    return completedResult(job);
  }
  if (job.status === "failed" || job.chargeState === "refunded") {
    const providerFailure = classifyRunpodTerminalFailure(job.errorMessage || job.errorCode);
    throw new HeroImageGenerationError(
      "งาน Hero AI Image นี้สร้างไม่สำเร็จ เครดิตหรือสิทธิ์ถูกคืนแล้ว",
      "PROVIDER_FAILED",
      503,
      providerFailure,
    );
  }

  const existingAttempt = reserved.created
    ? null
    : await latestImageGenerationAttempt(input.userId, job.id);
  // Brand Preview deliberately creates and links every durable reservation
  // before it starts provider work. Re-entering generation therefore sees an
  // existing `planned` attempt even though nobody has submitted it yet. Let
  // every replay try the same CAS claim; exactly one caller moves it to
  // `submitting`, while concurrent losers fall through to polling that job.
  let sequenceToSubmit = reserved.created
    ? 1
    : existingAttempt?.status === "planned"
      ? existingAttempt.sequence
      : existingAttempt
        ? null
        : 1;

  // At most two durable submissions of the exact same prepared request. Credits
  // stay reserved across the retry and are settled/refunded exactly once.
  while (true) {
    if (sequenceToSubmit !== null) {
      const claimed = await claimPlannedImageAttemptSubmission({
        userId: input.userId,
        jobId: job.id,
        sequence: sequenceToSubmit,
      });
      if (!claimed) {
        sequenceToSubmit = null;
        continue;
      }
      try {
        const submitted = await submitPreparedImageGeneration(prepared, input.userId);
        job = await markImageAttemptSubmitted({
          userId: input.userId,
          jobId: job.id,
          sequence: sequenceToSubmit,
          providerJobId: submitted.providerJobId,
          inProgress: submitted.status === "IN_PROGRESS",
        }) ?? job;
      } catch (error) {
        if (job.budgetQuoteId && !(error instanceof ImageGenerationConfigError)) {
          // Submission may have reached RunPod. Keep reservation and attempt identity;
          // never sell the capacity again while delivery is unknown.
          throw new VideoBudgetHoldError("image_submission_unknown");
        }
        const detail = error instanceof Error ? error.message : "Image provider submission failed";
        const providerFailure = classifyRunpodTerminalFailure(detail);
        if (providerFailure.systemic) {
          recordHeroRunpodFailure(providerFailure.code, job.id);
        }
        await failAndRefundAiJob(
          input.userId,
          job.id,
          error instanceof ImageGenerationConfigError ? error.code : providerFailure.code,
          detail,
          error instanceof ImageGenerationConfigError,
        );
        throw new HeroImageGenerationError(
          "ส่งงาน Hero AI Image ไม่สำเร็จ เครดิตหรือสิทธิ์ถูกคืนแล้ว",
          "PROVIDER_FAILED",
          503,
          providerFailure,
        );
      }
      sequenceToSubmit = null;
    }

    const attemptDeadline = Date.now() + timeoutMs;
    let durableAttempt = await latestImageGenerationAttempt(input.userId, job.id);
    let providerJobId = durableAttempt?.providerJobId ?? job.providerJobId;
    while (!providerJobId && Date.now() < attemptDeadline - 1_000) {
      await sleep(500);
      job = await prisma.aiGenerationJob.findFirst({
        where: { id: job.id, userId: input.userId },
      }) ?? job;
      if (job.status === "completed") return completedResult(job);
      if (job.status === "failed") {
        const providerFailure = classifyRunpodTerminalFailure(job.errorMessage || job.errorCode);
        throw new HeroImageGenerationError(
          "Hero AI Image สร้างไม่สำเร็จ เครดิตหรือสิทธิ์ถูกคืนแล้ว",
          "PROVIDER_FAILED",
          503,
          providerFailure,
        );
      }
      durableAttempt = await latestImageGenerationAttempt(input.userId, job.id);
      providerJobId = durableAttempt?.providerJobId ?? job.providerJobId;
    }
    if (!providerJobId || !durableAttempt) {
      // An external submission without a durable provider id cannot be safely
      // canceled or duplicated. Keep the reservation for reconciliation.
      throw new HeroImageGenerationError(
        "ระบบยังยืนยันสถานะงานสร้างภาพไม่ได้ จึงพักงานไว้เพื่อป้องกันการสร้างหรือคืนเงินซ้ำ",
        "PROVIDER_POLL_FAILED",
        503,
        {
          code: "RUNPOD_FAILED",
          systemic: false,
          retryable: true,
          stopBatch: true,
        },
      );
    }

    const attempt: ImageGenerationAttemptRef = {
      provider: durableAttempt.provider,
      providerModel: durableAttempt.providerModel,
      providerRoute: durableAttempt.providerRoute,
      providerEndpoint: durableAttempt.providerEndpoint,
      providerJobId,
    };
    const providerEndpoint = attempt.providerEndpoint;
    if (!providerEndpoint) {
      throw new HeroImageGenerationError("ข้อมูลติดตามงานสร้างภาพไม่ครบ", "PROVIDER_POLL_FAILED");
    }

    let pollFailures = 0;
    let lastProviderStatus = durableAttempt.status === "in_progress" ? "IN_PROGRESS" : "IN_QUEUE";
    let lastHealthCheckAt = 0;
    let replacementSequence: number | null = null;

    while (Date.now() < attemptDeadline - 1_000) {
      await sleep(1_000);
      let snapshot;
      try {
        snapshot = await pollImageGenerationAttempt(attempt);
        pollFailures = 0;
      } catch (error) {
        pollFailures += 1;
        if (pollFailures < 5) continue;
        if (job.budgetQuoteId) throw new VideoBudgetHoldError("image_poll_unknown");
        // Keep the reservation and provider id durable: a temporary status outage
        // must not refund work that RunPod may already have completed.
        throw new HeroImageGenerationError(
          "ตรวจสถานะงานสร้างภาพไม่สำเร็จ ระบบจะใช้รหัสงานเดิมเพื่อตรวจต่อ",
          "PROVIDER_POLL_FAILED",
          503,
          {
            code: "RUNPOD_FAILED",
            systemic: false,
            retryable: true,
            stopBatch: true,
          },
        );
      }
      lastProviderStatus = snapshot.status;

      await withTransientDbRetry(() => recordImageAttemptCost({
        userId: input.userId,
        jobId: job.id,
        sequence: durableAttempt.sequence,
        providerJobId,
        providerReportedCostUsdMicros: snapshot.providerReportedCostUsdMicros,
        providerReportedCredits: snapshot.providerReportedCredits,
      }), { label: "recordImageAttemptCost" });

      if (snapshot.status === "IN_QUEUE" || snapshot.status === "IN_PROGRESS") {
        job = await markImageAttemptProgress({
          userId: input.userId,
          jobId: job.id,
          sequence: durableAttempt.sequence,
          inProgress: snapshot.status === "IN_PROGRESS",
          delayTimeMs: snapshot.delayTimeMs,
        }) ?? job;

        const queuedMs = snapshot.status === "IN_QUEUE"
          ? Math.max(
              snapshot.delayTimeMs ?? 0,
              Date.now() - (durableAttempt.submittedAt?.getTime() ?? Date.now()),
            )
          : 0;
        if (
          snapshot.status === "IN_QUEUE"
          && durableAttempt.sequence < 2
          && queuedMs >= orphanQueueMs
          && Date.now() - lastHealthCheckAt >= 15_000
          && usesCustomRunpodEndpoint(attempt.providerRoute)
        ) {
          lastHealthCheckAt = Date.now();
          const health = await getRunpodEndpointHealth(providerEndpoint).catch(() => null);
          if (health && shouldRetryQueuedRunpodJob({ queuedMs, health, orphanQueueMs })) {
            const cancelled = await cancelRunpodImageJob(providerEndpoint, providerJobId);
            if (!cancelled) {
              throw new HeroImageGenerationError(
                "งานสร้างภาพค้างในคิวและยังยืนยันการยกเลิกไม่ได้ ระบบพักงานนี้เพื่อป้องกันงานซ้ำ",
                "PROVIDER_TIMEOUT",
                504,
                {
                  code: "RUNPOD_QUEUE_TIMEOUT",
                  systemic: false,
                  retryable: true,
                  stopBatch: true,
                },
              );
            }
            recordHeroRunpodFailure("RUNPOD_QUEUE_TIMEOUT", job.id);
            const replacement = await replaceCanceledImageAttempt({
              userId: input.userId,
              jobId: job.id,
              sequence: durableAttempt.sequence,
              providerJobId,
              cancellationConfirmed: true,
              reason: "RunPod reported an idle worker while this job remained queued",
            });
            if (replacement) {
              replacementSequence = replacement.sequence;
              break;
            }
            const concurrentReplacement = await latestImageGenerationAttempt(input.userId, job.id);
            if (concurrentReplacement && concurrentReplacement.sequence > durableAttempt.sequence) {
              replacementSequence = concurrentReplacement.sequence;
              break;
            }
          }
        }
        continue;
      }
      if (snapshot.status === "COMPLETED") {
        if (!snapshot.image) {
          const signal = recordHeroRunpodFailure("RUNPOD_OUTPUT_INVALID", job.id);
          await failAndRefundAiJob(
            input.userId,
            job.id,
            "OUTPUT_INVALID",
            snapshot.error || "RunPod completed without an image",
            true,
          );
          throw new HeroImageGenerationError(
            "Hero AI Image สร้างไม่สำเร็จ เครดิตหรือสิทธิ์ถูกคืนแล้ว",
            "OUTPUT_INVALID",
            503,
            {
              code: "RUNPOD_OUTPUT_INVALID",
              systemic: signal.circuitOpened,
              retryable: true,
              stopBatch: signal.circuitOpened,
            },
          );
        }
        try {
          // Persist the file ONCE, outside the retry: the provider work is paid
          // for and the bytes are already ours. Only the bookkeeping write is
          // retried, because SQLite's single writer can expire this interactive
          // transaction under render load — a contention signal, not a bad image.
          const outputUrl = await persistAiGenerationImage(snapshot.image);
          job = await withTransientDbRetry(
            () => completeImageJob({
              userId: input.userId,
              jobId: job.id,
              outputUrl,
              delayTimeMs: snapshot.delayTimeMs,
              executionTimeMs: snapshot.executionTimeMs,
              sceneTitle: input.sceneTitle || `Video ${input.videoJobId} · scene ${input.sceneIndex + 1}`,
            }),
            { label: "completeImageJob" },
          ) ?? job;
          recordHeroRunpodSuccess();
          return completedResult(job);
        } catch (error) {
          await failAndRefundAiJob(
            input.userId,
            job.id,
            "OUTPUT_INVALID",
            error instanceof Error ? error.message : "RunPod output could not be stored",
            true,
          );
          throw new HeroImageGenerationError("บันทึกภาพไม่สำเร็จ เครดิตหรือสิทธิ์ถูกคืนแล้ว", "OUTPUT_INVALID");
        }
      }
      if (TERMINAL_PROVIDER.has(snapshot.status)) {
        const providerFailure = classifyRunpodTerminalFailure(snapshot.error);
        if (providerFailure.systemic) {
          recordHeroRunpodFailure(providerFailure.code, job.id);
        }
        await failAndRefundAiJob(
          input.userId,
          job.id,
          providerFailure.code === "RUNPOD_FAILED"
            ? `RUNPOD_${snapshot.status}`
            : providerFailure.code,
          snapshot.error || `RunPod job ${snapshot.status.toLowerCase()}`,
          true,
        );
        throw new HeroImageGenerationError(
          "Hero AI Image สร้างไม่สำเร็จ เครดิตหรือสิทธิ์ถูกคืนแล้ว",
          "PROVIDER_FAILED",
          503,
          providerFailure,
        );
      }
    }

    if (replacementSequence !== null) {
      sequenceToSubmit = replacementSequence;
      continue;
    }

    const queueTimedOut = lastProviderStatus === "IN_QUEUE";
    const cancelled = await cancelRunpodImageJob(providerEndpoint, providerJobId);
    if (
      queueTimedOut
      && durableAttempt.sequence < 2
      && cancelled
    ) {
      recordHeroRunpodFailure("RUNPOD_QUEUE_TIMEOUT", job.id);
      const replacement = await replaceCanceledImageAttempt({
        userId: input.userId,
        jobId: job.id,
        sequence: durableAttempt.sequence,
        providerJobId,
        cancellationConfirmed: true,
        reason: "RunPod image job exceeded the bounded queue wait",
      });
      if (replacement) {
        sequenceToSubmit = replacement.sequence;
        continue;
      }
      const concurrentReplacement = await latestImageGenerationAttempt(input.userId, job.id);
      if (concurrentReplacement && concurrentReplacement.sequence > durableAttempt.sequence) {
        sequenceToSubmit = concurrentReplacement.sequence;
        continue;
      }
    }

    const signal = queueTimedOut
      ? recordHeroRunpodFailure("RUNPOD_QUEUE_TIMEOUT", job.id)
      : { circuitOpened: false };
    const providerFailure: RunpodTerminalFailure = queueTimedOut
      ? {
          code: "RUNPOD_QUEUE_TIMEOUT",
          systemic: signal.circuitOpened,
          retryable: true,
          stopBatch: true,
        }
      : {
          code: "RUNPOD_FAILED",
          systemic: false,
          retryable: true,
          stopBatch: true,
        };
    if (cancelled) {
      await failAndRefundAiJob(
        input.userId,
        job.id,
        providerFailure.code,
        queueTimedOut
          ? "RunPod image job exceeded the bounded queue wait and both same-engine attempts were exhausted"
          : "RunPod image job exceeded the bounded execution wait and was cancelled",
        true,
      );
    }
    if (job.budgetQuoteId && !cancelled) throw new VideoBudgetHoldError("image_cancel_unknown");
    throw new HeroImageGenerationError(
      cancelled
        ? "Hero AI Image รอนานเกินเวลาที่กำหนด งานเดิมถูกยกเลิกและคืนเครดิตหรือสิทธิ์แล้ว"
        : "Hero AI Image เกินเวลาที่กำหนดแต่ยังยืนยันการยกเลิกไม่ได้ ระบบพักงานนี้เพื่อป้องกันงานซ้ำ",
      "PROVIDER_TIMEOUT",
      504,
      providerFailure,
    );
  }
}

export async function generateHeroImageForBrollWindow(
  input: HeroImageGenerationInput,
): Promise<HeroImageGenerationResult> {
  return generateHeroImageForVideo(input);
}
