import { VideoBudgetHoldError } from "@/lib/mcp/video-budget-admission";
import { NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { getCurrentUser } from "@/lib/clerk-auth";
import { prisma } from "@/lib/prisma";
import { serveMediaGet } from "@/lib/media-serving";
import { runtimeMediaStorage } from "@/lib/media-storage-rollout";
import { fetchMediaToTempFile } from "@/lib/media-import/fetch";
import {
  applyKenBurns,
  downloadAndCrop,
  isValidMp4Path,
  normalizedMarkerPath,
  safeUnlink,
} from "@/lib/broll-asset-lib";
import { parseHeroBrollWindowRequest } from "@/lib/broll-window-hero";
import { HERO_AI_IMAGE_CREDITS } from "@/lib/credit-costs";
import { getBalance } from "@/lib/credits";
import { checkHeroImageRate, heroImageRateLimitMessage } from "@/lib/hero-image-rate-limit";
import { isHeroRunpodRoute, usesCustomRunpodEndpoint } from "@/lib/hero-image-route-policy";
import { getRunpodImageCostSnapshot } from "@/lib/runpod-image-cost.server";
import { resolveBrandVisualAccess } from "@/lib/brand-visual-rollout.server";
import {
  parseBrandVisualJobAcceptance,
  prepareBrandVisualJobAcceptance,
  resolveBrandVisualRenderAccess,
} from "@/lib/brand-visual-job-acceptance.server";
import {
  parseProjectVisualContext,
  projectHasAdmittedPersistedPin,
  resolveProjectVisualPromptForVideoScene,
} from "@/lib/project-look.server";
import {
  CUTAWAY_PRESENTER_SCENE_REROLL_MESSAGE,
  cutawayTimelineSourceFromJob,
  sceneRerollBeatTarget,
} from "@/lib/cutaway-plan";
import { sceneRerollUnavailablePayload } from "@/lib/project-visual-context";
import { resolveSceneRerollCapability } from "@/lib/scene-reroll-capability";
import { getStarterAiImageAllowanceStatus } from "@/lib/starter-ai-image-allowance.server";
import { recordTelemetryEvent } from "@/lib/telemetry";
import {
  describeHeroImageOffer,
  generateHeroImageForVideo,
  HeroImageGenerationError,
  resolveVideoHeroAspectRatio,
  type HeroImageGenerationResult,
} from "@/lib/video-hero-image.server";
import { refundSettledVideoImageJob } from "@/lib/video-image-batch-settlement";
import { recordFirstPassVisualRejection } from "@/lib/first-pass-visual-acceptance.server";
import { englishPictureWords, orderedPictureWords, PictureWordsError } from "@/lib/picture-words.server";

// POST /api/videos/broll-window/generate — regenerate one existing B-roll
// window through the same RunPod-only Hero AI Image product used by new videos.
// Browser-supplied model/provider fields are intentionally ignored: this route
// never reads a KIE key and cannot cross-fallback to Cloud API.
export const runtime = "nodejs";
export const maxDuration = 900;

async function copyOwnedHeroImage(outputUrl: string, imagePath: string): Promise<void> {
  if (!outputUrl.startsWith("/api/renders/")) {
    await downloadAndCrop(outputUrl, imagePath);
    return;
  }
  const filename = decodeURIComponent(outputUrl.slice("/api/renders/".length));
  if (!filename || path.basename(filename) !== filename) {
    throw new Error("invalid local Hero image path");
  }
  const sourcePath = path.join(process.cwd(), "public", "renders", filename);
  if (!fs.existsSync(sourcePath)) throw new Error("persisted Hero image is missing");
  fs.copyFileSync(sourcePath, imagePath);
}

/** The original image behind an order, even after its scene was deleted. No generation or billing on this path. */
export async function GET(req: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const id = new URL(req.url).searchParams.get("imageJobId");
  const missing = () => NextResponse.json({ error: "Not found" }, { status: 404 });
  if (!id || id.length > 128) return missing();
  const job = await prisma.aiGenerationJob.findFirst({
    where: { id, userId: user.id, kind: "image", productSurface: "scene_reroll", status: "completed", chargeState: "settled" },
    select: { outputUrl: true },
  });
  const url = job?.outputUrl;
  if (!url) return missing();
  const local = /^\/api\/renders\/(ai-image-[a-z0-9-]+\.(?:png|jpg|webp))$/i.exec(url);
  const cacheControl = "private, no-store";
  const headers = { "X-Content-Type-Options": "nosniff" };
  if (local) return serveMediaGet(req, { area: "renders", filename: local[1], storage: runtimeMediaStorage(), cors: headers, cacheControl });
  // Production originals can live on a different origin. Only the stored URL is used, with the media import limits.
  if (!url.startsWith("https://")) return missing();
  try {
    const file = await fetchMediaToTempFile(url, { accept: { image: 25 * 1024 * 1024 }, signal: req.signal, deadlineMs: 30_000 });
    try {
      return new Response(await fs.promises.readFile(file.path), { headers: { ...headers, "Content-Type": file.mime, "Cache-Control": cacheControl } });
    } finally {
      safeUnlink(file.path);
    }
  } catch {
    return NextResponse.json({ error: "Image unavailable" }, { status: 502 });
  }
}

export async function POST(req: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const body = await req.json().catch(() => null);
  const parsed = parseHeroBrollWindowRequest(body);
  if (!parsed.ok) {
    return NextResponse.json(
      { error: parsed.error, message: parsed.message },
      { status: 400 },
    );
  }
  const input = parsed.value;

  const sourceJob = await prisma.videoJob.findFirst({
    where: { id: input.videoJobId, userId: user.id },
    select: {
      status: true,
      projectId: true,
      contentPreflightId: true,
      projectVisualContextJson: true,
      inputJson: true,
      outputJson: true,
    },
  });
  if (!sourceJob) {
    return NextResponse.json(
      { error: "video_not_found", message: "ไม่พบวิดีโอต้นฉบับ" },
      { status: 404 },
    );
  }
  if (sourceJob.status !== "done") {
    return NextResponse.json(
      { error: "video_not_ready", message: "วิดีโอต้นฉบับยังไม่พร้อมแก้ไข" },
      { status: 409 },
    );
  }
  const sceneRerollCapability = resolveSceneRerollCapability({
    projectId: sourceJob.projectId,
    contentPreflightId: sourceJob.contentPreflightId,
    hasProjectVisualContext: parseProjectVisualContext(sourceJob.projectVisualContextJson) !== null,
  });
  if (
    !sceneRerollCapability.available
    || !sourceJob.projectId
    || !sourceJob.contentPreflightId
    || !sourceJob.projectVisualContextJson
  ) {
    return NextResponse.json(
      {
        error: "scene_reroll_unavailable",
        message: sceneRerollCapability.available
          ? "คลิปนี้ยังไม่มีข้อมูลฉากที่สมบูรณ์สำหรับลองภาพใหม่"
          : sceneRerollCapability.message,
      },
      { status: 409 },
    );
  }
  const projectId = sourceJob.projectId;
  const contentPreflightId = sourceJob.contentPreflightId;
  const projectVisualContextJson = sourceJob.projectVisualContextJson;
  const beatTarget = sceneRerollBeatTarget(
    input.sceneIndex,
    cutawayTimelineSourceFromJob(sourceJob),
  );
  if (beatTarget.kind === "presenter") {
    return NextResponse.json(
      {
        error: "scene_reroll_unavailable",
        message: CUTAWAY_PRESENTER_SCENE_REROLL_MESSAGE,
      },
      { status: 409 },
    );
  }
  const visualBeatSequence = beatTarget.visualBeatSequence;
  // Replay is resolved before every mutable admission gate. A response lost at
  // the daily-cap boundary or after COGS telemetry becomes stale must still
  // recover the exact paid/allowance image instead of minting a second request.
  const findOrder = () => prisma.aiGenerationJob.findFirst({
    where: { userId: user.id, idempotencyKey: input.idempotencyKey },
  });
  let existingImageJob = await findOrder();
  let customPrompt = input.prompt;
  if (customPrompt && !existingImageJob) {
    let refusal: PictureWordsError | null = null;
    try {
      customPrompt = await englishPictureWords({
        userId: user.id, words: customPrompt, orderKey: input.idempotencyKey,
      });
    } catch (error) {
      if (!(error instanceof PictureWordsError)) throw error;
      refusal = error;
    }
    // That took a while: the same request may have come twice, and the other one may be taken in by now.
    existingImageJob = await findOrder();
    if (refusal && !existingImageJob) {
      return NextResponse.json(
        { error: refusal.code, retryable: refusal.code === "picture_words_failed", message: refusal.message },
        { status: refusal.status },
      );
    }
  }
  // An order goes on with the very words it was taken in with.
  if (customPrompt && existingImageJob) customPrompt = orderedPictureWords(existingImageJob.inputJson) ?? input.prompt;
  let brandVisualPrompt;
  try {
    brandVisualPrompt = await resolveProjectVisualPromptForVideoScene({
      userId: user.id,
      videoJobId: input.videoJobId,
      sceneIndex: visualBeatSequence,
      treatmentPresetId: input.treatment,
      customPrompt,
    });
  } catch (error) {
    const unavailable = sceneRerollUnavailablePayload(error);
    if (unavailable) {
      return NextResponse.json(unavailable, { status: 409 });
    }
    throw error;
  }
  if (!brandVisualPrompt?.visualBeatId || !brandVisualPrompt.identityKey) {
    return NextResponse.json(
      {
        error: "scene_reroll_unavailable",
        message: "ไม่พบฉากที่ตรงกับคลิปนี้ กรุณาโหลดโปรเจกต์ใหม่",
      },
      { status: 409 },
    );
  }

  let acceptance = null;
  if (!existingImageJob) {
    // The owned source job and its durable Visual Beat are the authorization
    // boundary. Requiring a previously generated AI asset here prevented a
    // Stock scene from using the same server-owned Brand Visual prompt even
    // though billing, rate limits, idempotency, and Apply verification are
    // identical for both source types.
    const access = resolveBrandVisualRenderAccess({
      requestsBrandVisualImage: true,
      // The pin's own recorded admission, never an assumed one (#430): the
      // source job proves ownership, not entitlement to managed images.
      hasAdmittedPersistedPin: projectId
        ? await projectHasAdmittedPersistedPin({ userId: user.id, projectId })
        : false,
      liveAccess: await resolveBrandVisualAccess(user),
    });
    if (!access) {
      return NextResponse.json(
        { error: "brand_visual_unavailable", message: "แนวภาพยังไม่เปิดให้บัญชีนี้ใช้งาน" },
        { status: 403 },
      );
    }

    // Rate cap (public-launch abuse guard) — one rerolled scene = one planned
    // image. Existing idempotent work bypasses this preflight above; the image
    // reservation transaction remains the final concurrency-safe cap.
    if (user.role !== "ADMIN") {
      const heroRate = await checkHeroImageRate(user.id, 1);
      if (!heroRate.ok) {
        return NextResponse.json(
          {
            error: "RATE_LIMITED",
            message: heroImageRateLimitMessage(heroRate),
            retryAfterSec: heroRate.retryAfterSec,
          },
          { status: 429, headers: { "Retry-After": String(heroRate.retryAfterSec) } },
        );
      }
    }

    const offer = describeHeroImageOffer();
    if (!offer.available || !isHeroRunpodRoute(offer.providerRoute)) {
      return NextResponse.json(
        {
          error: "hero_image_unavailable",
          message: "Hero AI Image ยังไม่พร้อมใช้งานในขณะนี้",
        },
        { status: 503 },
      );
    }
    if (usesCustomRunpodEndpoint(offer.providerRoute)) {
      const costSnapshot = await getRunpodImageCostSnapshot({ endpointId: offer.providerEndpoint });
      if (!costSnapshot.admitted) {
        return NextResponse.json(
          {
            error: "hero_image_cost_guard",
            retryable: true,
            message: costSnapshot.status === "stale"
              ? "ระบบตรวจสอบต้นทุน Hero AI Image ขาดข้อมูลล่าสุด จึงยังไม่รับงานใหม่"
              : "ต้นทุน Hero AI Image สูงกว่าเพดาน จึงยังไม่รับงานใหม่",
          },
          { status: 503 },
        );
      }
    }
    acceptance = parseBrandVisualJobAcceptance(await prepareBrandVisualJobAcceptance({
      userId: user.id,
      projectId,
      projectVisualPin: {
        contentPreflightId,
        projectVisualContextJson,
      },
      access,
    }));
  }

  const stocksDir = path.join(process.cwd(), "stocks");
  fs.mkdirSync(stocksDir, { recursive: true });
  const stamp = `${Date.now()}-${randomUUID()}`;
  const outFile = `broll-ai-${stamp}.mp4`;
  const outPath = path.join(stocksDir, outFile);
  const tmpImagePath = path.join(os.tmpdir(), `broll-hero-src-${stamp}.png`);
  let generated: Pick<
    HeroImageGenerationResult,
    "jobId" | "outputUrl" | "creditCost" | "fundingSource" | "allowanceUnits"
  > | null = null;
  let registeredDerivativeSrc: string | null = null;

  try {
    generated = existingImageJob?.status === "completed"
      && existingImageJob.chargeState === "settled"
      && existingImageJob.outputUrl
      ? {
          jobId: existingImageJob.id,
          outputUrl: existingImageJob.outputUrl,
          creditCost: existingImageJob.creditCost,
          fundingSource: existingImageJob.fundingSource,
          allowanceUnits: existingImageJob.allowanceUnits,
        }
      : await generateHeroImageForVideo({
          userId: user.id,
          plan: user.plan,
          prompt: `Scene reroll ${input.sceneIndex + 1}`,
          idempotencyKey: input.idempotencyKey,
          videoJobId: input.videoJobId,
          sceneIndex: input.sceneIndex,
          sceneTitle: `B-roll scene ${input.sceneIndex + 1}`,
          brandVisualPrompt,
          ...(customPrompt ? { pictureWords: customPrompt } : {}),
          deferVisualBeatLink: true,
          ...(acceptance ? { brandVisualAcceptance: acceptance } : {}),
          productSurface: "scene_reroll",
        });
    const aspectRatio = await resolveVideoHeroAspectRatio({
      userId: user.id,
      videoJobId: input.videoJobId,
    });
    await copyOwnedHeroImage(generated.outputUrl, tmpImagePath);
    await applyKenBurns(tmpImagePath, outPath, input.kenBurnsDurationSec, { aspectRatio });
    if (!isValidMp4Path(outPath)) throw new Error("Hero Ken Burns produced no usable output");
    try { fs.writeFileSync(normalizedMarkerPath(outPath), ""); } catch {}
    const derivativeSrc = `/api/stocks/${outFile}`;
    await prisma.sceneRerollDerivative.create({
      data: {
        userId: user.id,
        imageJobId: generated.jobId,
        sourceVideoJobId: input.videoJobId,
        sceneIndex: input.sceneIndex,
        src: derivativeSrc,
      },
    });
    registeredDerivativeSrc = derivativeSrc;
    const [balance, allowanceStatus] = await Promise.all([
      getBalance(user.id),
      getStarterAiImageAllowanceStatus(user.id),
    ]);
    if (!existingImageJob) {
      const measuredContext = await prisma.videoJob.findUnique({
        where: { id: input.videoJobId },
        select: { projectVisualContextJson: true },
      });
      await recordFirstPassVisualRejection(user.id, {
        actor: user,
        projectId,
        videoJobId: input.videoJobId,
        sceneIndex: input.sceneIndex,
        reason: "scene_reroll",
        projectVisualContextJson: measuredContext?.projectVisualContextJson,
        // Task 9 (Telemetry, fix-up): same cohort value `brand_look_scene_rerolled`
        // below already carries — reused, not recomputed.
        cohort: acceptance?.cohort ?? null,
      }).catch((error) => {
        console.error("[broll-window/generate] first-pass telemetry failed:", error);
      });
      await recordTelemetryEvent(user.id, {
        name: "brand_look_scene_rerolled",
        category: "product",
        source: "server",
        step: "scene_reroll",
        status: "succeeded",
        value: 1,
        properties: {
          surface: "post-phase",
          videoJobId: input.videoJobId,
          sceneIndex: input.sceneIndex,
          aiGenerationJobId: generated.jobId,
          visualFormatId: brandVisualPrompt.compiled.visualFormatId,
          brandVisualIdentityKey: brandVisualPrompt.identityKey,
          brandLookIdentityKey: brandVisualPrompt.lookIdentityKey,
          cohort: acceptance?.cohort ?? null,
          fundingSource: generated.fundingSource,
        },
      }).catch((error) => {
        console.error("[broll-window/generate] telemetry failed:", error);
      });
    }
    return NextResponse.json({
      src: derivativeSrc,
      clipDuration: input.kenBurnsDurationSec,
      imageJobId: generated.jobId,
      imageOutputUrl: generated.outputUrl,
      creditsSpent: generated.fundingSource === "credits" ? generated.creditCost : 0,
      quotedCreditCost: generated.creditCost,
      fundingSource: generated.fundingSource,
      allowanceUsed: generated.allowanceUnits,
      allowanceRemaining: allowanceStatus.eligible ? allowanceStatus.remainingImages : null,
      allowanceLimit: allowanceStatus.eligible ? allowanceStatus.limitImages : null,
      balanceAfter: balance.total,
      replayed: Boolean(existingImageJob),
    });
  } catch (error) {
    if (error instanceof VideoBudgetHoldError) return NextResponse.json({ error: error.code, code: error.code, message: error.message, next: "ขอใบยืนยันสำหรับการสร้างภาพใหม่ใน Studio ก่อนลองอีกครั้ง" }, { status: 409 });
    safeUnlink(outPath);
    safeUnlink(normalizedMarkerPath(outPath));
    if (registeredDerivativeSrc) {
      await prisma.sceneRerollDerivative.deleteMany({
        where: { userId: user.id, src: registeredDerivativeSrc, status: "ready" },
      }).catch((cleanupError) => {
        console.error("[broll-window/generate] derivative binding cleanup failed:", cleanupError);
      });
    }
    let refundPending = false;

    // The durable Hero service refunds provider failures itself. If RunPod
    // succeeded but the customer-facing clip failed locally, compensate that
    // exact settled image so the user never pays for an unusable B-roll asset.
    if (generated && !existingImageJob) {
      try {
        await refundSettledVideoImageJob({
          userId: user.id,
          jobId: generated.jobId,
          reason: "broll_window_post_processing_failed",
        });
      } catch (refundError) {
        refundPending = true;
        console.error("[broll-window/generate] Hero output refund failed:", refundError);
      }
    }

    if (generated && existingImageJob) {
      return NextResponse.json(
        {
          error: "reroll_derivative_failed",
          retryable: true,
          retrySameRequest: true,
          message: "เตรียมภาพสำหรับวิดีโอยังไม่สำเร็จ กรุณาลองคำขอเดิมอีกครั้ง",
        },
        { status: 503 },
      );
    }

    console.error("[broll-window/generate] Hero generation failed:", error);
    if (refundPending) {
      return NextResponse.json(
        {
          error: "refund_pending",
          retryable: true,
          retrySameRequest: true,
          message: "สร้างคลิปจากภาพไม่สำเร็จและยังยืนยันการคืนเครดิตไม่ได้ กรุณาลองคำขอเดิมอีกครั้ง",
        },
        { status: 503 },
      );
    }
    if (error instanceof HeroImageGenerationError) {
      const durable = await prisma.aiGenerationJob.findFirst({
        where: { userId: user.id, idempotencyKey: input.idempotencyKey },
        select: { status: true, chargeState: true },
      });
      const retrySameRequest = Boolean(
        durable && durable.status !== "failed" && durable.chargeState !== "refunded",
      );
      if (error.code === "ALLOWANCE_EXHAUSTED") {
        return NextResponse.json(
          {
            error: "allowance_exhausted",
            remainingImages: 0,
            message: error.message,
            upgradeUrl: "/pricing",
            stockAction: "use-stock",
          },
          { status: 402 },
        );
      }
      if (error.code === "INSUFFICIENT_CREDITS") {
        const balance = (await getBalance(user.id)).total;
        return NextResponse.json(
          {
            error: "insufficient_credits",
            need: HERO_AI_IMAGE_CREDITS,
            balance,
            message: "เครดิตไม่พอสำหรับ Hero AI Image",
          },
          { status: 402 },
        );
      }
      return NextResponse.json(
        {
          error: error.code.toLowerCase(),
          retryable: error.providerFailure?.retryable ?? error.code !== "NOT_CONFIGURED",
          ...(retrySameRequest ? { retrySameRequest: true } : {}),
          message: error.message || "Hero AI Image ไม่สำเร็จ กรุณาลองใหม่อีกครั้ง",
        },
        { status: error.status },
      );
    }
    // Whatever broke says nothing about the order. One that is still open, or that cannot be looked up
    // now, is asked for again under the same id; only one that was given back is said to be.
    const order = await prisma.aiGenerationJob.findFirst({
      where: { userId: user.id, idempotencyKey: input.idempotencyKey },
      select: { status: true, chargeState: true },
    }).catch(() => "unknown" as const);
    const open = order === "unknown"
      || (order !== null && order.status !== "failed" && order.chargeState !== "refunded");
    return NextResponse.json(
      {
        error: "generation_failed",
        retryable: true,
        ...(open ? { retrySameRequest: true } : {}),
        message: open
          ? "เตรียมภาพสำหรับวิดีโอยังไม่สำเร็จ กรุณาลองคำขอเดิมอีกครั้ง"
          : order?.chargeState === "refunded"
            ? "สร้าง Hero AI Image ไม่สำเร็จ ระบบคืนเครดิตแล้ว กรุณาลองใหม่อีกครั้ง"
            : "Hero AI Image ไม่สำเร็จ กรุณาลองใหม่อีกครั้ง",
      },
      { status: 503 },
    );
  } finally {
    safeUnlink(tmpImagePath);
  }
}
