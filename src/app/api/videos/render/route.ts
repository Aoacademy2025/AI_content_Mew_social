import { matchMotionFrames } from "@/lib/motion-frames";
import { readMotionFrames } from "@/lib/motion-frames.server";
import { validateExternalMediaBurn } from "@/lib/external-media.server";
import { VideoBudgetHoldError } from "@/lib/mcp/video-budget-admission";
import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/clerk-auth";
import { createNotification } from "@/lib/notifications";
import { limitsForPlan, nextPlanFor, PLAN_LABEL } from "@/lib/plan-limits";
import { prisma } from "@/lib/prisma";
import { checkClipQuota, reserveClipUsage } from "@/lib/usage-limits";
import { checkMinuteQuota, minutesFromSeconds } from "@/lib/minute-limits";
import { reserveMinutesOrCredits, refundReservation } from "@/lib/minute-credits";
import { serializeCreditFunding } from "@/lib/credits";
import { QUOTA_EXCEEDED_CODE, quotaUpgradeUserAction } from "@/lib/quota-error";
import { isBurnAlreadyPaid, recordChargedClip } from "@/lib/clip-charge";
import { rerenderSkipEligible } from "@/lib/broll-rerender";
import { parseVideoJobOutput } from "@/lib/mcp/video-job";
import {
  markTransferredVideoJobFundingRefunded,
  transferVideoJobFundingToRender,
  VideoJobFundingConfirmationRequiredError,
} from "@/lib/mcp/video-job-funding";
import { resolveServiceVideoJobId } from "@/lib/mcp/service-actor";
import { tryConsumeRerenderRate } from "@/lib/rerender-skip-budget";
import { MCP_EXPORT_NOT_FREE_CODE, MCP_RENDER_NOT_FREE_MESSAGE, videoJobMustBeFree, webRerenderNotFree } from "@/lib/mcp/render-free";
import path from "path";
import fs from "fs";
import { randomBytes } from "crypto";
import { stripDangerousCss } from "@/lib/sanitize-caption-style";
import { execFileSync } from "child_process";
import {
  cacheImageLocally,
  cacheRemoteMediaLocally,
  probeVideoDurationSec,
  RenderMediaRefusedError,
  type RemoteMediaKind,
} from "@/lib/render-input-guard";
import { recordTelemetryEvent } from "@/lib/telemetry";
import {
  BrollCoverageError,
  prepareBrollRenderAssets,
} from "@/lib/broll-coverage";
import { prepareFilledWindowRenderAssets } from "@/lib/broll-placeholders";
import { runRender, SupersededError } from "@/lib/render/run-render";
import { clientRenderConfig, oversizedRenderList } from "@/lib/render/client-config";
import type { ResolvedRenderInput } from "@/lib/render/run-render";
import { prepareRemotionBundlePublicDir } from "@/lib/render/remotion-public-dir";
import { resolveMediaBaseUrl } from "@/lib/render/media-base-url";
import { enqueueRenderJob, supersedeScope } from "@/lib/render/job-store";
import { normalizeTrustedLogoRenderInput } from "@/lib/logo-export.server";
import { normalizeHeadlineHook } from "@/lib/headline-hook";
import { sanitizeSubtitleOverlayPopups } from "@/lib/subtitle-text-sanitization";
import { assertRenderEnqueueOpen, RenderDeployDrainError, RENDER_MAINTENANCE_CUSTOMER_MESSAGE } from "@/lib/render-deploy-drain";
import {
  activeRenderCancel,
  cancelByJobId,
  renderJobDoneByUser,
  getActiveRenderCount,
  incrementActiveRenderCount,
  decrementActiveRenderCount,
  getRenderSlotQueueLength,
  activeRemotionBundleNames,
} from "./cancel-registry";

function getRenderTmpDir(): string {
  const base =
    process.env.RENDER_TMP_ROOT
      ? path.resolve(process.env.RENDER_TMP_ROOT)
      : path.join(process.cwd(), ".tmp", "remotion");
  try {
    fs.mkdirSync(base, { recursive: true });
  } catch {}
  return base;
}

function runTmpCleanup(baseDir: string, pattern: string, minMinutes: number, excludeNames?: Iterable<string>) {
  if (process.platform === "win32") return;
  try {
    // execFile (no shell) — avoids any command-injection surface from interpolated names.
    // Never delete the bundle that's currently cached/in use: a concurrent render may be
    // between its existsSync check and selectComposition (TOCTOU), and removing it under
    // that job's feet causes "index.html could not be found" 404s.
    const excludes = Array.from(excludeNames ?? []).filter(Boolean);
    const args = [
      baseDir, "-maxdepth", "1", "-name", pattern,
      ...excludes.flatMap((name) => ["!", "-name", name]),
      "-mmin", `+${minMinutes}`,
      "-exec", "rm", "-rf", "{}", "+",
    ];
    execFileSync("find", args, { stdio: "ignore" });
  } catch {}
}

export const maxDuration = 60; // only needs to start the background job, not wait for it

const RENDER_MEDIA_REFUSED_MESSAGE: Record<string, string> = {
  voiceFile: "ใช้ไฟล์เสียงพากย์นี้ไม่ได้ — ต้องเป็นไฟล์เสียงในระบบ หรือลิงก์ http(s) ไปยังไฟล์เสียงจริง (mp3, wav, m4a, ogg, aac, flac)",
  "subtitleOverlayConfig.videoUrl": "ใช้ไฟล์วิดีโอต้นฉบับนี้ไม่ได้ — ต้องเป็นวิดีโอในระบบ หรือลิงก์ http(s) ไปยังไฟล์ mp4/webm จริง",
  avatarVideoUrl: "ใช้ไฟล์วิดีโอ Avatar นี้ไม่ได้ — ต้องเป็นวิดีโอในระบบ หรือลิงก์ http(s) ไปยังไฟล์ mp4/webm จริง",
};
export const runtime = "nodejs";

// Job state persisted to disk so hot-reload and pm2 restarts don't lose in-flight jobs.
type RenderJob = {
  status: "running" | "done" | "error";
  videoUrl?: string;
  error?: string;
  startedAt: number;
  progress?: number; // 0–100
  userId?: string; // owner — used by the render-status legacy branch for ownership checks
  // Receipt fields, set only when the render was funded by credit overflow (CREDITS_LIVE).
  // Absent (undefined) on every minute/clip-funded render → no change to the persisted
  // job JSON when CREDITS_LIVE is off. The render-status route can surface these (Task 5).
  creditsSpent?: number;
  creditBalanceAfter?: number;
};

// activeRenderCount is now stored in global via cancel-registry to survive hot-reloads.

function jobsDir(): string {
  const d = path.join(process.cwd(), ".tmp", "render-jobs");
  try { fs.mkdirSync(d, { recursive: true }); } catch {}
  return d;
}

function jobFilePath(jobId: string): string {
  return path.join(jobsDir(), `${jobId.replace(/[^a-zA-Z0-9_-]/g, "_")}.json`);
}

function persistJob(jobId: string, job: RenderJob) {
  try { fs.writeFileSync(jobFilePath(jobId), JSON.stringify(job)); } catch {}
}

function readPersistedJob(jobId: string): RenderJob | undefined {
  try {
    const raw = fs.readFileSync(jobFilePath(jobId), "utf-8");
    return JSON.parse(raw) as RenderJob;
  } catch { return undefined; }
}

// In-memory cache so same process doesn't re-read file on every poll
const renderJobs = new Map<string, RenderJob>();

// Track the latest jobId per render scope. The scope is user + draft/session, so
// one account can queue multiple clips without those clips cancelling each other.
const latestJobPerRenderScope = new Map<string, string>();

function normalizeRenderScopeId(value: unknown): string {
  if (typeof value !== "string") return "default";
  const cleaned = value
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, "_")
    .slice(0, 96);
  return cleaned || "default";
}

function setRenderJob(jobId: string, job: RenderJob) {
  // Carry forward the owner userId across status updates so it's always recorded
  // (the render-status legacy branch uses it for an ownership check). Avoids having
  // to thread userId through every setRenderJob call site.
  if (job.userId === undefined) {
    const prev = renderJobs.get(jobId) ?? readPersistedJob(jobId);
    if (prev?.userId) job = { ...job, userId: prev.userId };
  }
  renderJobs.set(jobId, job);
  persistJob(jobId, job);
}

function getRenderJob(jobId: string): RenderJob | undefined {
  if (renderJobs.has(jobId)) return renderJobs.get(jobId);
  // Fallback: read from disk (hot-reload created a new module instance)
  const persisted = readPersistedJob(jobId);
  if (persisted) {
    renderJobs.set(jobId, persisted);
    return persisted;
  }
  return undefined;
}

// Cache the Remotion webpack bundle across requests AND across pm2 restarts.
// Bundle path + mtime saved to the render tmp dir so pm2 restarts
// don't re-bundle from scratch (bundling takes 2-5 min on low-CPU VPS).
let cachedBundleLocation: string | null = null;
let cachedBundleMtime: string = "";

function loadBundleCache() {
  const tmpDir = getRenderTmpDir();
  const cacheFile = path.join(tmpDir, "remotion-bundle-cache.json");
  if (cachedBundleLocation) return; // already loaded in this process
  try {
    if (!fs.existsSync(cacheFile)) return;
    const data = JSON.parse(fs.readFileSync(cacheFile, "utf-8"));
    if (
      data.bundleLocation &&
      data.entryMtime &&
      fs.existsSync(path.join(data.bundleLocation, "index.html"))
    ) {
      cachedBundleLocation = data.bundleLocation;
      cachedBundleMtime = data.entryMtime;
      console.log(`[Render] restored bundle cache from disk: ${cachedBundleLocation}`);
    }
  } catch {}
}

function saveBundleCache() {
  const tmpDir = getRenderTmpDir();
  const cacheFile = path.join(tmpDir, "remotion-bundle-cache.json");
  try {
    fs.writeFileSync(
      cacheFile,
      JSON.stringify({ bundleLocation: cachedBundleLocation, entryMtime: cachedBundleMtime })
    );
  } catch {}
}

// Design-doc §8 error contract: { code, provider, message, userAction, retryable }.
// `detail` duplicates the Thai message as a plain string for legacy clients that
// render data.error / data.detail directly (e.g. video-creator's ApiCallError message).
function quotaExceededResponse(message: string, opts?: { canBuyCredits?: boolean }) {
  return NextResponse.json(
    {
      error: {
        code: QUOTA_EXCEEDED_CODE,
        provider: "heroai",
        message,
        userAction: quotaUpgradeUserAction(opts?.canBuyCredits === true),
        retryable: false,
        ...(opts?.canBuyCredits ? { canBuyCredits: true } : {}),
      },
      detail: message,
    },
    { status: 403 }
  );
}

// The ACCEPTED free b-roll re-render cap (the `rerenderOf` charge-skip, 10/user/hour,
// in-process) lives in `@/lib/rerender-skip-budget` (T5) so the MCP free-render pre-check reads
// the same window. A slot is consumed ONLY when a re-render is otherwise valid (see the
// caller) — an over-limit re-render just falls through to normal charging.

export async function POST(req: Request) {
  const requestStartedAt = Date.now();
  loadBundleCache();
  let quotaReserved = false;
  let reservedUserId: string | null = null;
  // Funding source of THIS reservation when it overflowed minutes → credits. Stays null
  // for the minute/clip path → every refund/record below routes to the original bucket
  // (byte-identical when CREDITS_LIVE is off, since reserveMinutesOrCredits never enters
  // the credit branch and these stay null).
  let creditsSpent: number | null = null;
  let creditBalanceAfter: number | null = null;
  // Legacy monthly-bucket portion plus exact promo/purchased funding snapshot. Threaded
  // into every refund path + persisted on the queued RenderJob so a refund restores the SAME
  // buckets the spend drained (H3). Stays null on the minute/clip path (CREDITS_LIVE off too).
  let creditsFromGranted: number | null = null;
  let creditsFromPromotional: number | null = null;
  let creditFundingJson: string | null = null;
  let transferredVideoJobId: string | null = null;
  // Minute-quota flag (default OFF → byte-identical clip-cap behavior). When ON, the
  // unit reserved/refunded/recorded is whole minutes-by-output-duration instead of clips.
  const useMinuteQuota = process.env.MINUTE_QUOTA === "1";
  // Credit-overflow flag (default OFF → byte-identical). When ON, an out-of-minutes
  // reserve spends available wallet credits in expiry order instead of walling.
  const creditsLive = process.env.CREDITS_LIVE === "1";
  // Minutes to reserve, computed once the output duration is known (after
  // requestedDurationSec below, before the reserve). Initialized to 0 only to keep it
  // definitely-assigned for the outer setup-error refund; it is reassigned to the real
  // (>=1) value before any reserve runs, so the reserve never under-charges with 0.
  let reservedMinutes = 0;
  try {
    const authUser = await getCurrentUser();
    if (!authUser) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const renderTmpDir = getRenderTmpDir();
    // Windows uses TEMP / TMP — TMPDIR is a Unix-only convention and is ignored on Windows.
    // Set all three so Remotion picks up the correct temp dir on every platform.
    process.env.TMPDIR = renderTmpDir;
    process.env.TEMP  = renderTmpDir;
    process.env.TMP   = renderTmpDir;

    // Ensure renderTmpDir itself exists so Remotion's mkdirSync(newDir) (non-recursive) succeeds
    // when it creates its per-job subfolder inside our custom temp dir.
    try { fs.mkdirSync(renderTmpDir, { recursive: true }); } catch {}

    const userId = authUser.id;

    // Parse the body up-front. We need it BEFORE the quota pre-check to decide whether
    // this request is a FREE burn — a BURN (subtitle overlay) of a base render THIS
    // user already paid for must never be pre-checked OR reserved (otherwise a near-cap
    // user who finished a clip can't export it). `isSubtitleOverlay` is client-controlled,
    // so it alone CANNOT grant the skip; we verify the burn's source video resolves to a
    // ChargedClip we recorded for THIS user (recorded only when a base render actually
    // reserved + completed). Foreign/external/fabricated sources are not found → charge.
    // This still runs before any heavy work (job cancellation / bundle / render), so the
    // PR-1 fail-fast property is preserved.
    const { scenes, audioUrl, videoDuration, captions, captionSegments, avatarVideoUrl, captionStyleId, positionY, fontSizeOverride, fontWeightOverride, customCaptionStyle, width: customWidth, height: customHeight, shortVideoConfig: sentShortConfig, subtitleOverlayConfig: sentOverlayConfig, fps: requestedFps, jpegQuality: requestedJpegQuality, jobScopeId, videoId, parentJobId, rerenderOf, projectId } = await req.json();
    if (oversizedRenderList(sentShortConfig) || oversizedRenderList(sentOverlayConfig)) {
      return NextResponse.json({ error: "render_config_too_large", detail: "คลิปนี้มีฉากหรือซับมากเกินกว่าที่เรนเดอร์ได้ — แบ่งเป็นหลายคลิปแล้วลองใหม่" }, { status: 400 });
    }
    const shortVideoConfig = clientRenderConfig(sentShortConfig);
    const subtitleOverlayConfig = clientRenderConfig(sentOverlayConfig);

    // Service identity is authoritative even when the body omits its parent.
    const serviceParentJobId = await resolveServiceVideoJobId(userId);
    // Movement and its clock are authored only by the finished-clip worker,
    // after it has checked the source picture. A raw config has no such proof.
    if ((!serviceParentJobId || !rerenderOf?.sourceJobId) && Array.isArray(shortVideoConfig?.bgVideos)
      && shortVideoConfig.bgVideos.some((w: Record<string, unknown>) => w?.movement !== undefined)) {
      return NextResponse.json({ error: "invalid_edits" }, { status: 400 });
    }
    if (serviceParentJobId && parentJobId != null && parentJobId !== serviceParentJobId) {
      throw new VideoBudgetHoldError("render_parent_changed");
    }
    let verifiedParentJobId = serviceParentJobId ?? undefined;
    // Browser derivatives resolve their persisted owner-scoped source/project.
    // An ineligible free edit must retain its approval instead of becoming an
    // unrelated, newly charged render. Historical unquoted requests stay unchanged.
    const sourceJobId = rerenderOf && typeof rerenderOf === "object" ? rerenderOf.sourceJobId : undefined;
    const ownedProject = typeof projectId === "string"
      ? await prisma.editorProject.findFirst({ where: { id: projectId, userId }, select: { activeJobId: true } }) : null;
    const ownedVideo = typeof videoId === "string"
      ? await prisma.videoJob.findFirst({ where: { videoId, userId, budgetQuoteId: { not: null } }, select: { id: true } }) : null;
    for (const candidate of [sourceJobId, ownedProject?.activeJobId, ownedVideo?.id, parentJobId]) {
      if (typeof candidate !== "string") continue;
      const source = await prisma.videoJob.findFirst({ where: { id: candidate, userId, budgetQuoteId: { not: null } }, select: { id: true, budgetQuoteId: true } });
      if (!source) continue;
      if (verifiedParentJobId && verifiedParentJobId !== source.id) {
        const parent = await prisma.videoJob.findFirst({ where: { id: verifiedParentJobId, userId }, select: { budgetQuoteId: true } });
        if (parent?.budgetQuoteId !== source.budgetQuoteId) throw new VideoBudgetHoldError("render_parent_changed");
      } else verifiedParentJobId = source.id;
    }
    await assertRenderEnqueueOpen(prisma, {
      parentVideoJobId: verifiedParentJobId,
      userId,
    });

    // Support both old `captionSegments` and new `captions` field names
    const captionsData = captions ?? captionSegments ?? [];

    // avatarVideoUrl mode: render avatar video + caption overlay
    const isAvatarMode = !!avatarVideoUrl;
    const isShortVideo = !!shortVideoConfig;
    const isSubtitleOverlay = !!subtitleOverlayConfig;
    if (isSubtitleOverlay) {
      const refusal = await validateExternalMediaBurn(userId, subtitleOverlayConfig?.videoUrl);
      if (refusal) return NextResponse.json(refusal, { status: 409 });
    }

    const renderScopeId = normalizeRenderScopeId(jobScopeId);
    const renderOwnerKey = `${userId}:${renderScopeId}`;

    const rawLogoOverlay =
      subtitleOverlayConfig
      && typeof subtitleOverlayConfig === "object"
      && !Array.isArray(subtitleOverlayConfig)
        ? subtitleOverlayConfig.logoOverlay
        : undefined;
    const headlineSourceConfig = isSubtitleOverlay ? subtitleOverlayConfig : isShortVideo ? shortVideoConfig : undefined;
    const rawHeadlineHook =
      headlineSourceConfig
      && typeof headlineSourceConfig === "object"
      && !Array.isArray(headlineSourceConfig)
        ? headlineSourceConfig.headlineHook
        : undefined;
    const headlineFps = [24, 30, 50, 60].includes(Number(requestedFps)) ? Number(requestedFps) : 30;
    const headlineDurationFrames = Number(headlineSourceConfig?.durationInFrames);
    const headlineDurationMs = Number.isFinite(headlineDurationFrames) && headlineDurationFrames > 0
      ? (headlineDurationFrames / headlineFps) * 1_000
      : 60_000;
    const firstPopupTopPercent = Array.isArray(headlineSourceConfig?.keywordPopups)
      ? Number((headlineSourceConfig.keywordPopups[0] as { topPercent?: unknown } | undefined)?.topPercent)
      : NaN;
    const headlineSubtitleVerticalPos =
      Number.isFinite(firstPopupTopPercent) && firstPopupTopPercent >= 0 && firstPopupTopPercent <= 100
        ? firstPopupTopPercent
        : typeof positionY === "number" && Number.isFinite(positionY) && positionY >= 0 && positionY <= 100
          ? positionY
          : undefined;
    const normalizedHeadlineHook = rawHeadlineHook === undefined
      ? null
      : normalizeHeadlineHook(rawHeadlineHook, headlineDurationMs, headlineSubtitleVerticalPos);
    if (rawHeadlineHook !== undefined && !normalizedHeadlineHook) {
      return NextResponse.json({ error: "invalid_headline_hook" }, { status: 400 });
    }
    const normalizedLogoOverlay = normalizeTrustedLogoRenderInput(rawLogoOverlay);
    if (rawLogoOverlay !== undefined && !normalizedLogoOverlay) {
      return NextResponse.json({ error: "invalid_logo_overlay" }, { status: 400 });
    }
    if (normalizedLogoOverlay) {
      const logoFilename = normalizedLogoOverlay.src.slice("/api/renders/".length);
      const logoOverlayPath = path.join(process.cwd(), "public", "renders", logoFilename);
      try {
        if (!fs.existsSync(logoOverlayPath)) {
          return NextResponse.json({ error: "invalid_logo_overlay" }, { status: 400 });
        }
        const logoStat = fs.statSync(logoOverlayPath);
        if (!logoStat.isFile() || logoStat.size <= 0) {
          return NextResponse.json({ error: "invalid_logo_overlay" }, { status: 400 });
        }
      } catch {
        return NextResponse.json({ error: "invalid_logo_overlay" }, { status: 400 });
      }
    }

    // A burn is free IFF it references a base render this user already paid for.
    // NOT-found (external / another user's render / fabricated) → falls through and is
    // charged like a normal render below. Server-side check — not gameable from the client.
    const burnAlreadyPaid =
      isSubtitleOverlay && (await isBurnAlreadyPaid(userId, subtitleOverlayConfig?.videoUrl));

    // Server-trusted FREE b-roll re-render (`rerenderOf`, Phase 2 "Per-window Upgrade"). A base
    // re-render that only swaps b-roll windows reuses the SAME TTS/avatar of an already-paid clip
    // → it must NOT charge minutes again. This is NEVER granted from a client flag: it's valid
    // ONLY when the named source job exists, belongs to THIS user, is `done`, its output video
    // canonicalizes to a `ChargedClip` we recorded for this user (reusing isBurnAlreadyPaid — the
    // same server-trusted primitive that makes burns free), AND the incoming config matches the
    // paid source on BOTH duration AND audio identity (`voiceFile`) — `rerenderSkipEligible`. The
    // rest of shortVideoConfig (scenes/bgVideos/captions) is client-supplied, so binding just the
    // frame count let a caller keep the same length but swap in a different/longer soundtrack for
    // free; requiring voiceFile match closes that (a legit per-window edit reuses the source's
    // voiceFile verbatim). Any mismatch/lie/error → skip=false → falls through to NORMAL charging
    // (never an error). Accepted skips are rate-capped 10/user/hour.
    let rerenderSkipCharge = false;
    let freeRerendersUsed = false;
    if (rerenderOf && typeof rerenderOf === "object") {
      const sourceJobId = (rerenderOf as { sourceJobId?: unknown }).sourceJobId;
      if (typeof sourceJobId === "string" && sourceJobId) {
        try {
          const src = await prisma.videoJob.findUnique({
            where: { id: sourceJobId },
            select: { userId: true, status: true, outputJson: true },
          });
          if (src && src.userId === userId && src.status === "done") {
            const parsed = parseVideoJobOutput(src.outputJson);
            const sourceConfig = parsed?.preview?.config as Record<string, unknown> | null | undefined;
            // Config-identity gate (pure, unit-tested): duration frames AND voiceFile must match
            // the paid source; a forged same-frame config with a swapped voice fails here → charges.
            // ChargedClip existence for (userId, canonical(source videoUrl)) via the shared primitive.
            if (
              rerenderSkipEligible({ sourceConfig, incomingConfig: shortVideoConfig, fromWorker: Boolean(await resolveServiceVideoJobId(userId)) }) &&
              (await isBurnAlreadyPaid(userId, parsed?.videoUrl))
            ) {
              // Valid — consume a rate slot only now (an over-limit broll-rerender is refused below).
              rerenderSkipCharge = tryConsumeRerenderRate(userId);
              freeRerendersUsed = !rerenderSkipCharge;
            }
          }
        } catch {
          rerenderSkipCharge = false; // fail-safe: any error → normal charging, never a free bypass
        }
      }
    }

    // Browser source/project hints constrain spending; they do not authorize
    // consuming an original queued job's immutable execution reservation.
    if (!serviceParentJobId && verifiedParentJobId && !burnAlreadyPaid && !rerenderSkipCharge) {
      throw new VideoBudgetHoldError("render_execution_requires_worker");
    }

    // T5 (ADR 0064, G4) defence in depth: a job the MCP edit path enqueued carries
    // `inputJson.mcpMustBeFree`, and every `broll-rerender` job is also must-be-free. It may
    // ride ONLY the two free paths above; if neither applied, FAIL it here — before any quota
    // check, reservation, funding transfer, supersede or enqueue — instead of charging. Read
    // only for a service-actor render that is about to charge, so free renders and every browser
    // request are untouched. Web B-roll re-renders are told whether only the free budget is used up.
    if (!burnAlreadyPaid && !rerenderSkipCharge) {
      const serviceVideoJobId = await resolveServiceVideoJobId(userId);
      const mustBeFree = serviceVideoJobId && (await videoJobMustBeFree(userId, serviceVideoJobId));
      if (mustBeFree) {
        return NextResponse.json(
          {
            error: {
              ...(mustBeFree === "web" ? webRerenderNotFree(freeRerendersUsed)
                : { code: MCP_EXPORT_NOT_FREE_CODE, message: MCP_RENDER_NOT_FREE_MESSAGE }),
              provider: "heroai",
              retryable: false,
            },
          },
          { status: 409 },
        );
      }
    }

    // PR-1 fail-fast: เช็คโควต้าก่อนทำงานหนักทุกอย่าง (ก่อนยกเลิก job เดิม + ก่อน bundle/render).
    // อ่านอย่างเดียว ไม่กินโควต้า — reserveClipUsage ด้านล่างยังเป็นตัวจองจริง (atomic) ตัวเดียว.
    // ข้าม pre-check เฉพาะ burn ที่จ่ายแล้ว (ของตัวเอง) — burn แบบนั้น "ห้ามถูกบล็อก".
    // ข้าม re-render ฟรี (rerenderSkipCharge) ด้วย: ไม่มีการจองใหม่ จึงไม่ต้อง pre-check โควต้า.
    if (!burnAlreadyPaid && !rerenderSkipCharge) {
      if (useMinuteQuota) {
        // Fail-fast minute pre-check. SKIP it entirely when creditsLive: an out-of-minutes
        // user can still render by overflowing to credits, so a minute-only 403 here would
        // make that path (the reserve at ~:423) unreachable and the buy-credits CTA never
        // show. With creditsLive on we fall through to reserveMinutesOrCredits below, which
        // is the real atomic gate (minutes→credits, and returns canBuyCredits on true
        // exhaustion). creditsLive OFF → this hard-walls exactly as before (byte-identical).
        if (!creditsLive) {
          const quotaCheck = await checkMinuteQuota(userId);
          if (!quotaCheck.allowed) return quotaExceededResponse(quotaCheck.message ?? "โควต้านาทีรอบนี้ใช้ครบแล้ว");
        }
      } else {
        const quotaCheck = await checkClipQuota(userId);
        if (!quotaCheck) return NextResponse.json({ error: "User not found" }, { status: 404 });
        if (!quotaCheck.allowed) return quotaExceededResponse(quotaCheck.message);
      }
    }

    const dbUser = await prisma.user.findUnique({
      where: { id: userId },
      select: { plan: true },
    });
    if (!dbUser) return NextResponse.json({ error: "User not found" }, { status: 404 });

    if (!isSubtitleOverlay && !isShortVideo && !isAvatarMode && (!Array.isArray(scenes) || scenes.length === 0)) {
      return NextResponse.json({ error: "scenes, avatarVideoUrl, shortVideoConfig, or subtitleOverlayConfig is required" }, { status: 400 });
    }

    const fps = [24, 30, 50, 60].includes(Number(requestedFps)) ? Number(requestedFps) : 30;
    // Bill + cap from the LONGER of the client-declared duration and the config the
    // composition ACTUALLY renders. run-render forces the render length to
    // shortVideoConfig/subtitleOverlayConfig.durationInFrames (see applyCompositionOverrides),
    // so preferring a small client `videoDuration` over the config let a caller send
    // videoDuration:1 alongside a 10-min shortVideoConfig to under-reserve minutes AND slip
    // past the per-clip duration cap while a full-length clip renders. max() closes that
    // without over-billing honest clients (who omit videoDuration or send it == config);
    // plain-scenes/avatar renders carry no config here, so they still bill from videoDuration
    // exactly as before.
    const explicitDurationSec = Number(videoDuration);
    const configDurationFrames = Number(shortVideoConfig?.durationInFrames ?? subtitleOverlayConfig?.durationInFrames);
    const explicitSec = Number.isFinite(explicitDurationSec) && explicitDurationSec > 0 ? explicitDurationSec : 0;
    const configSec = Number.isFinite(configDurationFrames) && configDurationFrames > 0 ? configDurationFrames / fps : 0;
    const requestedDurationSec = explicitSec > 0 || configSec > 0 ? Math.max(explicitSec, configSec) : null;

    // Minutes to reserve, from the best available output duration at reserve-time.
    // requestedDurationSec is null only when no explicit duration AND no config frames
    // were supplied; minutesFromSeconds then falls back to 60s → 1 min (never 0/under-charge).
    // This is computed BEFORE the reserve (~below) and stays in scope for every refund path.
    reservedMinutes = minutesFromSeconds(requestedDurationSec ?? 60);

    const planLimits = limitsForPlan(dbUser.plan);
    if (requestedDurationSec && requestedDurationSec > planLimits.durationSec) {
      // Backstop only — the editor pre-flights this before TTS/HeyGen (see runAll).
      // Structured shape so handlePlanError shows the right upgrade tier (Pro→Business).
      const next = nextPlanFor(dbUser.plan);
      const capMin = planLimits.durationSec / 60;
      const message = `คลิปยาว ${(requestedDurationSec / 60).toFixed(1)} นาที เกินเพดานแผน ${PLAN_LABEL[dbUser.plan] ?? dbUser.plan} (${capMin} นาที/คลิป)`;
      const userAction = next
        ? `อัปเกรดเป็น ${PLAN_LABEL[next]} (รองรับสูงสุด ${limitsForPlan(next).durationSec / 60} นาที/คลิป) หรือตัดคลิปให้สั้นลง`
        : "ตัดคลิปให้สั้นลง";
      return NextResponse.json(
        { error: { code: "duration_exceeded", message, userAction, plan: dbUser.plan, neededPlan: next } },
        { status: 403 }
      );
    }

    // jobId doubles as the bearer token for the cookie-less, sendBeacon-driven
    // render-cancel route, so it must be unguessable: 128-bit crypto randomness,
    // not Math.random (which left the suffix only 6 base36 chars + a known userId prefix,
    // letting one user enumerate & cancel another user's in-flight render).
    const jobId = `${userId}-${Date.now()}-${randomBytes(16).toString("hex")}`;
    // Register this as the latest job for this render scope before cancelling the old one, so its
    // background catch can identify itself as superseded and refund the reserved usage.
    latestJobPerRenderScope.set(renderOwnerKey, jobId);

    const prevCancel = activeRenderCancel.get(renderOwnerKey);
    if (prevCancel) {
      console.log(`[Render] cancelling previous job for scope ${renderOwnerKey}`);
      prevCancel();
      // Wait only when the previous job is already inside renderMedia and has a
      // real cancel handle. Queued/bundling jobs are superseded by latestJobPerRenderScope
      // and will self-cancel before entering renderMedia; waiting for them here
      // makes the next request inherit the old queue delay.
      const prevDone = renderJobDoneByUser.get(renderOwnerKey);
      if (prevDone) {
        console.log(`[Render] waiting for previous active render to finish before starting ${jobId}`);
        await prevDone;
        console.log(`[Render] previous active render finished — starting ${jobId}`);
      }
    } else if (renderJobDoneByUser.has(renderOwnerKey)) {
      console.log(`[Render] superseding queued/pre-render job for scope ${renderOwnerKey} without waiting`);
    }

    // Queue-path scope identity. The in-memory cancel-registry above (legacy path)
    // can't supersede a prior render here because the queue renders in a SEPARATE
    // worker process and this route returns at enqueue. So for the queue path we
    // supersede via the RenderJob table (DB-level, cross-process) using the SAME scope
    // identity as the legacy path — `renderOwnerKey` (`${userId}:${renderScopeId}`).
    // Only when jobScopeId was actually supplied: without it renderScopeId defaults to
    // "default", and we must NOT collapse unrelated MCP jobs (which dedupe via
    // idempotencyKey) into one shared scope → leave scopeKey null + skip supersede.
    const queueScopeKey =
      process.env.RENDER_VIA_QUEUE === "1" && typeof jobScopeId === "string" && jobScopeId.trim()
        ? renderOwnerKey
        : null;
    if (queueScopeKey) {
      // Cancel any in-flight job (QUEUED → CANCELLED+refund; RUNNING → cancelRequested,
      // worker finishes it) for this scope+user before reserving/enqueuing a new one.
      // Targets only QUEUED/RUNNING of the SAME scope, so a normal sequential
      // RENDER→BURN is unaffected (the prior RENDER is already DONE by burn time).
      await supersedeScope(queueScopeKey, userId).catch((e) => {
        console.error(`[Render] supersedeScope failed for scope ${queueScopeKey}:`, e);
        return 0;
      });
    }

    // Count a clip ONCE per video. Skip reserve IFF this is a BURN of a base render
    // THIS user already paid for (burnAlreadyPaid, verified server-side above) — that
    // video's clip was already charged at its base RENDER, so re-reserving would charge
    // it twice (and a free burn never reaches any refund path, so a second reserve would
    // leak quota permanently). An UNPAID burn (external / foreign / fabricated source)
    // is NOT skipped: it reserves like a normal render — no free-render bypass. Both the
    // legacy and queue paths share this single gate.
    let transferredFunding = false;
    if (
      !burnAlreadyPaid
      && !rerenderSkipCharge
      && useMinuteQuota
      && verifiedParentJobId
    ) {
      const transfer = await transferVideoJobFundingToRender(verifiedParentJobId, userId, reservedMinutes);
      if (transfer.transferred) {
        transferredFunding = true;
        transferredVideoJobId = verifiedParentJobId;
        quotaReserved = true;
        reservedUserId = userId;
        creditsSpent = transfer.creditsSpent || null;
        creditsFromGranted = transfer.creditsFromGranted || null;
        creditsFromPromotional = transfer.creditsFromPromotional || null;
        creditFundingJson = transfer.creditFundingJson;
        creditBalanceAfter = transfer.creditBalanceAfter;
      }
    }

    if (burnAlreadyPaid || rerenderSkipCharge) {
      // FREE: a burn of this user's own paid render, OR a server-trusted b-roll re-render of an
      // already-paid clip (rerenderSkipCharge) — never reserve, never block. quotaReserved stays
      // false, so every refund path below (in-flight + setup-error) also skips (nothing to refund).
    } else if (transferredFunding) {
      // createVideoJob already reserved this exact confirmed amount. Ownership
      // moved to this render; do not reserve it a second time.
    } else if (useMinuteQuota) {
      if (verifiedParentJobId) {
        const budgetParent = await prisma.videoJob.findFirst({ where: { id: verifiedParentJobId, userId }, select: { budgetQuoteId: true } });
        if (budgetParent?.budgetQuoteId) throw new VideoBudgetHoldError("render_funding_transfer_required");
      }
      // Reserve minutes; with CREDITS_LIVE on, silently overflow to credits when the
      // monthly minute quota is exhausted. CREDITS_LIVE off → reserveMinutesOrCredits
      // never enters the credit branch, so this is byte-identical to reserveMinutes.
      const result = await reserveMinutesOrCredits(userId, reservedMinutes, { creditsLive, ref: jobId });
      // Race guard: คำขออื่นของ user เดียวกันอาจกินโควต้าไประหว่าง precheck → reserve
      if (!result.allowed) return quotaExceededResponse(result.message ?? "โควต้านาทีรอบนี้ใช้ครบแล้ว", { canBuyCredits: creditsLive });
      quotaReserved = true;
      reservedUserId = userId;
      if (result.via === "credits" || result.via === "mixed") {
        // Carry the overflow spend for both all-credit and mixed minute+credit jobs.
        // refundReservation derives the included-minute portion from the total metered
        // minutes and this spend, so a failed mixed job restores BOTH meters exactly.
        creditsSpent = result.creditsSpent;
        creditsFromGranted = result.fromGranted;
        creditsFromPromotional = result.fromPromotional;
        creditFundingJson = serializeCreditFunding(result);
        creditBalanceAfter = result.balanceAfter;
      }
    } else {
      const quota = await reserveClipUsage(userId);
      if (!quota) return NextResponse.json({ error: "User not found" }, { status: 404 });
      // Race guard: คำขออื่นของ user เดียวกันอาจกินโควต้าคลิปสุดท้ายไประหว่าง precheck → reserve
      if (!quota.allowed) return quotaExceededResponse(quota.message);
      quotaReserved = true;
      reservedUserId = userId;
    }

    const progressFile = path.join(renderTmpDir, `render-progress-${jobId.replace(/[^a-zA-Z0-9_-]/g, "_")}.json`);
    const writeProgress = (data: Record<string, unknown>) => {
      try {
        fs.writeFileSync(progressFile, JSON.stringify({ jobId, updatedAt: Date.now(), ...data }));
      } catch {}
    };

    const safeDuration = requestedDurationSec ?? 60;
    const durationInFrames = Math.max(Math.round(safeDuration * fps), fps);
    // Note: AvatarComposition uses calculateMetadata to auto-detect duration from video,
    // so durationInFrames below is only used as fallback for non-avatar mode.

    // webpackIgnore prevents Turbopack from statically analyzing these imports
    // and traversing into esbuild native binaries (README.md, .node files).
    // serverExternalPackages ensures they're loaded from node_modules at runtime.
    // The bundle/selectComposition/renderMedia core now lives in runRender; the
    // route only needs makeCancelSignal to own the cancel handle (registered in
    // the cancel-registry exactly as before).
    const { makeCancelSignal } = await import(/* webpackIgnore: true */ "@remotion/renderer" as string);

    // Ensure output directory exists (moved up so cacheImageLocally can use rendersDir)
    const rendersDir = path.join(process.cwd(), "public", "renders");
    fs.mkdirSync(rendersDir, { recursive: true });

    // Clean up stale Remotion bundles from render temp dir to prevent disk full
    try {
      if (process.platform !== "win32") {
        // Clean assets older than 30 min and webpack bundles older than 60 min.
        // Exclude the active cached bundle so an aging-but-in-use bundle isn't deleted
        // out from under a concurrent render.
        const activeBundleNames = new Set(activeRemotionBundleNames());
        if (cachedBundleLocation) activeBundleNames.add(path.basename(cachedBundleLocation));
        runTmpCleanup(renderTmpDir, "remotion-*assets*", 30);
        runTmpCleanup(renderTmpDir, "remotion-webpack-bundle-*", 60, activeBundleNames);
        runTmpCleanup(renderTmpDir, "react-motion-render*", 60);
      }
    } catch {}

    // Derive base URL from request so Remotion's Chromium can fetch assets from Next.js server.
    // Force http for localhost — Next.js runs plain HTTP internally even behind an HTTPS reverse proxy.
    // Using https://localhost causes SSL handshake failures (EPROTO wrong version number).
    const reqUrl = new URL(req.url);
    const isLocalhost = reqUrl.hostname === "localhost" || reqUrl.hostname === "127.0.0.1";
    // On VPS behind nginx, req.url is localhost:3000 — use NEXTAUTH_URL (public domain) instead
    const baseUrl = (isLocalhost && process.env.NEXTAUTH_URL)
      ? process.env.NEXTAUTH_URL.replace(/\/$/, "")
      : isLocalhost
      ? `http://${reqUrl.host}`
      : `${reqUrl.protocol}//${reqUrl.host}`;

    // STAB-1 (2026-07-17): internal media base for render-worker fetches.
    // Every OUR-OWN media URL baked into the render payload (stock videos, music,
    // renders, scene images, logo, voice, bgm, subtitle video) is fetched by the
    // render-worker's headless Chromium DURING render. By default those URLs use
    // `baseUrl` (the public domain via NEXTAUTH_URL), so the worker round-trips
    // back through nginx — the exact hop that returned 503s mid-render in the
    // 2026-07-16 audit (§5) and off-loads render media I/O onto nginx during
    // traffic spikes. When RENDER_INTERNAL_BASE_URL is set (recommended
    // "http://127.0.0.1:3000"), absolutize that media to the loopback address so
    // the worker fetches straight from ai-content, bypassing nginx entirely.
    // Unset (default) => mediaBaseUrl === baseUrl => byte-identical to before.
    // Only OUR media is affected; external-URL SSRF handling below is unchanged.
    // Instant rollback: unset the env and restart (see docs / task-1 report).
    const mediaBaseUrl = resolveMediaBaseUrl(
      baseUrl,
      process.env.RENDER_INTERNAL_BASE_URL,
      (reason) => console.warn(`[render] ignoring RENDER_INTERNAL_BASE_URL (${reason})`),
    );

    const entryPoint = path.resolve(process.cwd(), "src/remotion/index.tsx");

    // Pre-download external image URLs so Remotion doesn't fetch them during render
    // (external URLs may expire or be rate-limited → causes white frames)
    let resolvedScenes = scenes;
    if (!isAvatarMode && Array.isArray(scenes)) {
      resolvedScenes = await Promise.all(
        scenes.map(async (sc: { imageUrl?: string | null; [key: string]: unknown }) => ({
          ...sc,
          imageUrl: sc.imageUrl ? await cacheImageLocally(sc.imageUrl, rendersDir, mediaBaseUrl) : sc.imageUrl,
        }))
      );
    }

    // For ShortVideo: resolve all relative paths → absolute URL so Remotion's Chromium can fetch
    // Remotion runs its own Chromium instance on a separate port — it cannot use relative paths.
    const stocksDir = path.join(process.cwd(), "stocks");
    function resolveStockUrl(url: string | undefined | null): string {
      if (!url) return url ?? "";
      // Normalise absolute URLs pointing to our own server → relative path
      if (url.startsWith("http://") || url.startsWith("https://")) {
        try {
          const u = new URL(url);
      if (
        u.pathname.startsWith("/api/stocks/") ||
        u.pathname.startsWith("/api/renders/stock-") ||
        u.pathname.startsWith("/renders/stock-")
      ) {
        url = u.pathname;
      } else {
        return url; // external URL, leave as-is
      }
    } catch {
      return url;
    }
  }
  // Client may send old /api/renders/stock-xxx.mp4 or /renders/stock-xxx.mp4 URLs
  // Only redirect to stocks/ if the file actually exists there — otherwise keep serving from renders/
  if (url.startsWith("/api/renders/stock-") || url.startsWith("/renders/stock-")) {
    const filename = url.startsWith("/api/renders/")
      ? url.slice("/api/renders/".length)
      : url.slice("/renders/".length);

    // Helper: find file by exact name or fuzzy numeric ID match
    function findInDir(dir: string, target: string): string | null {
      const exact = path.join(dir, target);
      if (fs.existsSync(exact) && fs.statSync(exact).size > 1_500) return target;
      // Extract numeric ID suffix e.g. "9001028" from "stock-xxx-student-studying-tex-9001028.mp4"
      const numMatch = target.match(/-(\d{5,10})\.mp4$/);
      if (!numMatch) return null;
      const numId = numMatch[1];
      try {
        const files = fs.readdirSync(dir);
        const found = files.find(f => f.endsWith(".mp4") && f.includes(numId));
        if (found) {
          const fp = path.join(dir, found);
          if (fs.statSync(fp).size > 1_500) return found;
        }
      } catch {}
      return null;
    }

    const stockFound = findInDir(stocksDir, filename);
    if (stockFound) {
      url = `/api/stocks/${stockFound}`;
    } else {
      const renderFound = findInDir(rendersDir, filename);
      if (renderFound) {
        url = `/api/renders/${renderFound}`;
      } else {
        throw new Error(`Stock file missing: ${url} — please re-fetch stock videos`);
      }
    }
  }
      if (!url.startsWith("/api/stocks/")) return url;

      const filename = url.slice("/api/stocks/".length);
      const srcPath = path.join(stocksDir, filename);
      const srcStat = fs.existsSync(srcPath) ? fs.statSync(srcPath) : null;
      if (!srcStat || srcStat.size <= 1_500) {
        throw new Error(`Stock file missing or too small: ${url} — please re-fetch stock videos`);
      }

      const symlinkPath = path.join(rendersDir, filename);
      if (!fs.existsSync(symlinkPath)) {
        try {
          fs.copyFileSync(srcPath, symlinkPath);
        } catch (copyErr) {
          console.warn(`[render] copy to renders/ failed for ${filename}, serving from stocks/ directly:`, copyErr);
        }
      }
      // Always serve from /api/stocks/ — renders/ copy is just a convenience mirror, not required
      return `${mediaBaseUrl}/api/stocks/${filename}`;
    }

    // Security: resolve a user-supplied path fragment against a known base directory
    // and return the absolute path only if it stays inside that base.
    // Handles URL-encoded traversal sequences (e.g. %2e%2e) via decodeURIComponent.
    function withinDir(baseDir: string, rest: string): string | null {
      let decoded: string;
      try { decoded = decodeURIComponent(rest); } catch { return null; }
      const resolved = path.resolve(baseDir, decoded);
      // Must be the base dir itself or strictly inside it
      if (resolved !== baseDir && !resolved.startsWith(baseDir + path.sep)) return null;
      return resolved;
    }

    const musicDir = path.join(process.cwd(), "public", "music");

    function toLocalFilePath(url: string): string | null {
      if (!url) return null;
      if (url.startsWith("/api/renders/")) return withinDir(rendersDir, url.slice("/api/renders/".length));
      if (url.startsWith("/renders/")) return withinDir(rendersDir, url.slice("/renders/".length));
      if (url.startsWith("/api/stocks/")) return withinDir(stocksDir, url.slice("/api/stocks/".length));
      if (url.startsWith("/api/music/")) return withinDir(musicDir, url.slice("/api/music/".length));
      if (url.startsWith("/music/")) return withinDir(musicDir, url.slice("/music/".length));
      // absolute URL pointing to our own server
      try {
        const u = new URL(url);
        if (u.pathname.startsWith("/renders/")) return withinDir(rendersDir, u.pathname.slice("/renders/".length));
        if (u.pathname.startsWith("/api/renders/")) return withinDir(rendersDir, u.pathname.slice("/api/renders/".length));
        if (u.pathname.startsWith("/api/stocks/")) return withinDir(stocksDir, u.pathname.slice("/api/stocks/".length));
        if (u.pathname.startsWith("/api/music/")) return withinDir(musicDir, u.pathname.slice("/api/music/".length));
        if (u.pathname.startsWith("/music/")) return withinDir(musicDir, u.pathname.slice("/music/".length));
      } catch {}
      return null;
    }

    function toLocalFilePathIfInternal(url: string): string | null {
      if (!url) return null;
      if (url.startsWith("/api/") || url.startsWith("/music/")) return toLocalFilePath(url);
      if (/^https?:\/\//.test(url)) {
        try {
          const parsed = new URL(url);
          const baseOrigin = new URL(baseUrl).origin;
          // STAB-1: also recognize the internal media base (loopback) so URLs
          // absolutized via mediaBaseUrl are still treated as our-own assets.
          // When RENDER_INTERNAL_BASE_URL is unset, mediaBaseUrl === baseUrl so
          // mediaOrigin === baseOrigin and this adds nothing (unchanged behavior).
          const mediaOrigin = new URL(mediaBaseUrl).origin;
          if (parsed.origin === new URL(req.url).origin || parsed.origin === baseOrigin || parsed.origin === mediaOrigin) {
            return toLocalFilePath(parsed.pathname);
          }
        } catch {
          return null;
        }
      }
      return null;
    }

    function assertExistingAsset(url: string, label: string) {
      const localPath = toLocalFilePathIfInternal(url);
      if (!localPath) return;
      if (!fs.existsSync(localPath) || fs.statSync(localPath).size <= 1_500) {
        const err = new Error(`Missing ${label} asset: ${url}`) as Error & { code?: string };
        err.code = "render_missing_asset";
        throw err;
      }
    }

    // PR-0b: every audio/video src below is opened by Remotion's compositor, whose ffmpeg
    // auto-detects the format and follows http, hls and concat by itself. Our own stored
    // media passes unchanged, but only from the folders we serve media from; anything else
    // must be an http(s) URL, which is downloaded (every hop re-checked, byte cap), admitted
    // by the ingest gate and replaced by our own copy under renders/ (render-input-guard).
    // Returns null when the src may not reach the compositor.
    const ownOrigins = new Set([reqUrl.origin, new URL(baseUrl).origin, new URL(mediaBaseUrl).origin]);
    const ownMediaDirs: Array<[string, string]> = [
      ["/api/renders/", rendersDir],
      ["/renders/", rendersDir],
      ["/api/stocks/", stocksDir],
      ["/api/music/", musicDir],
      ["/music/", musicDir],
      ["/uploads/", path.join(process.cwd(), "public", "uploads")],
    ];
    async function renderMediaSrc(src: string, kind: RemoteMediaKind): Promise<string | null> {
      let own: URL | null = null;
      if (src.startsWith("/") && !src.startsWith("//")) {
        own = new URL(src, mediaBaseUrl);
      } else {
        try {
          const parsed = new URL(src);
          if ((parsed.protocol === "http:" || parsed.protocol === "https:") && ownOrigins.has(parsed.origin)) own = parsed;
        } catch {}
      }
      if (own) {
        const pathname = own.pathname;
        const dir = ownMediaDirs.find(([prefix]) => pathname.startsWith(prefix));
        return dir && withinDir(dir[1], pathname.slice(dir[0].length)) ? src : null;
      }
      const cached = await cacheRemoteMediaLocally(src, kind, rendersDir, mediaBaseUrl);
      if (cached.ok) return cached.src;
      console.warn(`[render] refusing external ${kind} (${cached.reason})`);
      return null;
    }

    // A required input (voice, the video under a burn, the legacy avatar video): refused → 422.
    async function requiredMediaSrc(src: string, kind: RemoteMediaKind, field: string): Promise<string> {
      if (!src) return src;
      const guarded = await renderMediaSrc(src, kind);
      if (guarded === null) throw new RenderMediaRefusedError(field);
      return guarded;
    }

    // BGM is decorative + best-effort: NEVER fail the whole render over music. Return
    // the value only if it's a real playable asset, else drop it (render with no music).
    // Guards against a stray bgm value (e.g. a bare track name "Groove" the MCP client
    // sent) that isn't an internal path → would otherwise crash Remotion's <Audio>.
    async function safeBgmOrDrop(bgm: string | undefined | null): Promise<string | undefined> {
      if (!bgm) return undefined;
      const localPath = toLocalFilePathIfInternal(bgm);
      if (localPath) {
        if (fs.existsSync(localPath) && fs.statSync(localPath).size > 1_500) return bgm;
        console.warn(`[render] dropping bgm (file missing): ${bgm}`);
        return undefined;
      }
      if (bgm.startsWith("http://") || bgm.startsWith("https://")) {
        const guarded = await renderMediaSrc(bgm, "audio");
        if (guarded) return guarded;
        console.warn("[render] dropping bgm (not our media and not safely fetchable)");
        return undefined;
      }
      console.warn(`[render] dropping bgm (not a playable src): ${bgm}`);
      return undefined;
    }

    function toAbsolute(url: string | undefined | null): string {
      if (!url) return url ?? "";
      if (url.startsWith("http://") || url.startsWith("https://")) return url;
      // Rewrite /music/ → /api/music/ so Next.js API route serves the file dynamically
      if (url.startsWith("/music/")) return `${mediaBaseUrl}/api/music/${url.slice("/music/".length)}`;
      if (url.startsWith("/")) return `${mediaBaseUrl}${url}`;
      return url;
    }

    // probeVideoDurationSec (src/lib/render-input-guard.ts) reads each stored b-roll file with a
    // pinned demuxer (G24).
    let resolvedShortConfig = shortVideoConfig;
    // HERO-42: a config carrying `backgroundColors` was produced with B-roll off, so
    // an empty `bgVideos` is the intended result. The coverage pass below exists to
    // catch a timeline that would show black gaps; here the composition paints the
    // brand background across the whole clip instead, so there is nothing to cover.
    // An empty `bgVideos` WITHOUT `backgroundColors` is still the accidental case and
    // still fails, which is what this gate is for.
    // HERO-44: the customer may since have filled some windows. Those render; the
    // windows left empty keep the brand background, and no fill is stretched over them.
    const brollDisabled = Boolean(shortVideoConfig?.backgroundColors?.length);
    if (isShortVideo && shortVideoConfig && brollDisabled) {
      // External b-roll never reaches the compositor: an entry without a local file is
      // dropped by the coverage pass (it is never fetched), here and in the branch below.
      const filledWindows = await prepareFilledWindowRenderAssets(shortVideoConfig.bgVideos, fps, {
        resolveAsset: (src) => {
          const resolvedSrc = toAbsolute(resolveStockUrl(src));
          return { src: resolvedSrc, localPath: toLocalFilePathIfInternal(resolvedSrc) };
        },
        isUsableLocalFile: (localPath) =>
          fs.existsSync(localPath) && fs.statSync(localPath).size > 1_500,
        probeDurationSec: probeVideoDurationSec,
      });
      const resolvedShortBgm = await safeBgmOrDrop(toAbsolute(resolveStockUrl(shortVideoConfig.bgmFile)));
      resolvedShortConfig = {
        ...shortVideoConfig,
        voiceFile: await requiredMediaSrc(toAbsolute(resolveStockUrl(shortVideoConfig.voiceFile)), "audio", "voiceFile"),
        bgmFile: resolvedShortBgm,
        bgmVolume: resolvedShortBgm ? shortVideoConfig.bgmVolume : 0,
        bgVideos: filledWindows,
        headlineHook: normalizedHeadlineHook?.enabled ? normalizedHeadlineHook : null,
        sfxMode: typeof shortVideoConfig.sfxMode === "string" && shortVideoConfig.sfxMode.trim()
          ? shortVideoConfig.sfxMode
          : "none",
      };
      if (resolvedShortConfig.voiceFile) assertExistingAsset(resolvedShortConfig.voiceFile, "voice");
      console.log(`[render] brand background — ${resolvedShortConfig.bgVideos?.length ?? 0} customer-filled b-roll segment(s)`);
    } else if (isShortVideo && shortVideoConfig) {
      // Resolve each bgVideo — skip files that aren't in stocks/ (stale client state)
      // Probe duration and clamp source metadata. Keep the desired timeline end intact;
      // the coverage pass below splits/reuses media instead of creating a black gap.
      const renderCoverage = await prepareBrollRenderAssets(
        shortVideoConfig.bgVideos ?? [],
        durationInFrames / fps,
        fps,
        {
          requestedWindowCount: shortVideoConfig.requestedBrollWindowCount,
          ...(shortVideoConfig.brollPacingWindow
            ? { pacingWindow: shortVideoConfig.brollPacingWindow }
            : {}),
          resolveAsset: (src) => {
            const resolvedSrc = toAbsolute(resolveStockUrl(src));
            return {
              src: resolvedSrc,
              localPath: toLocalFilePathIfInternal(resolvedSrc),
            };
          },
          isUsableLocalFile: (localPath) =>
            fs.existsSync(localPath) && fs.statSync(localPath).size > 1_500,
          probeDurationSec: probeVideoDurationSec,
          onResolutionError: (asset, error) => {
            console.warn(
              `[render] skipping missing bgVideo: ${asset.src} — ${(error as Error).message}`,
            );
          },
        },
      ).catch(async (error: unknown) => {
        if (error instanceof BrollCoverageError && error.telemetry) {
          await recordTelemetryEvent(userId, {
            name: "broll_coverage_rejected",
            category: "error",
            source: "server",
            step: "render.coverage",
            status: "error",
            properties: error.telemetry,
          }).catch(() => {});
        }
        throw error;
      });
      const { coverage, telemetry: coverageTelemetryProperties } = renderCoverage;
      if (coverageTelemetryProperties.coverageRepairCount > 0) {
        await recordTelemetryEvent(userId, {
          name: "broll_coverage_repaired",
          category: "performance",
          source: "server",
          step: "render.coverage",
          status: "done",
          properties: coverageTelemetryProperties,
        }).catch(() => {});
      }

      const shortTotalFrames = Math.max(1, Number(shortVideoConfig.durationInFrames) || Math.round(fps));
      const resolvedShortBgm = await safeBgmOrDrop(toAbsolute(resolveStockUrl(shortVideoConfig.bgmFile)));
      resolvedShortConfig = {
        ...shortVideoConfig,
        ...(Array.isArray(shortVideoConfig.keywordPopups)
          ? { keywordPopups: sanitizeSubtitleOverlayPopups(shortVideoConfig.keywordPopups, shortTotalFrames, fps, undefined, shortVideoConfig) }
          : {}),
        voiceFile: await requiredMediaSrc(toAbsolute(resolveStockUrl(shortVideoConfig.voiceFile)), "audio", "voiceFile"),
        bgmFile: resolvedShortBgm,
        bgmVolume: resolvedShortBgm ? shortVideoConfig.bgmVolume : 0,
        bgVideos: coverage.segments,
        headlineHook: normalizedHeadlineHook?.enabled ? normalizedHeadlineHook : null,
        sfxMode: typeof shortVideoConfig.sfxMode === "string" && shortVideoConfig.sfxMode.trim()
          ? shortVideoConfig.sfxMode
          : "none",
      };
      if (resolvedShortConfig.voiceFile) assertExistingAsset(resolvedShortConfig.voiceFile, "voice");
      // bgm: safeBgmOrDrop already removed any unplayable value — never throws on music
      console.log("[render] stock assets prepared from stocks -> renders");
      console.log(`[render] voiceFile: ${resolvedShortConfig.voiceFile}`);
      console.log(`[render] bgmFile: ${resolvedShortConfig.bgmFile}`);
      resolvedShortConfig.bgVideos?.forEach((v: { src: string; start: number; end: number; clipDuration?: number; clipOffset?: number }, i: number) =>
        console.log(`[render] bgVideo[${i}]: start=${v.start.toFixed(2)} end=${v.end.toFixed(2)} dur=${((v.end-v.start)).toFixed(2)} clipDuration=${v.clipDuration ?? "?"} clipOffset=${v.clipOffset ?? 0} src=${v.src.split("/").pop()}`)
      );
    }

    // Both renderers consume the same post-coverage colours, including on rerender.
    // Reuse internal media resolution only. The lookup never fetches a URL.
    if (isShortVideo && resolvedShortConfig?.bgVideos?.length) {
      const budget = AbortSignal.timeout(2500);
      resolvedShortConfig.bgVideos = await matchMotionFrames(
        resolvedShortConfig.bgVideos, fps, resolvedShortConfig.brollTransition,
        async (src, times, contain) => {
          if (budget.aborted) return null;
          const local = toLocalFilePathIfInternal(src);
          if (!local || ![stocksDir, rendersDir].includes(path.dirname(local))) return null;
          return readMotionFrames(local, times, contain, budget);
        },
      );
    }

    // For SubtitleOverlay: resolve videoUrl → absolute URL, and bgmFile (if any)
    // to a real on-disk asset so Remotion's <Audio> can load it (the avatar path
    // mixes BGM in at this burn step).
    let resolvedSubtitleConfig = subtitleOverlayConfig;
    if (isSubtitleOverlay && subtitleOverlayConfig) {
      const videoUrl = subtitleOverlayConfig.videoUrl;
      const absoluteVideoUrl = videoUrl?.startsWith("/") ? `${mediaBaseUrl}${videoUrl}` : videoUrl;
      const resolvedUrl = absoluteVideoUrl
        ? await requiredMediaSrc(String(absoluteVideoUrl), "video", "subtitleOverlayConfig.videoUrl")
        : absoluteVideoUrl;
      const resolvedBgm = subtitleOverlayConfig.bgmFile
        ? await safeBgmOrDrop(toAbsolute(resolveStockUrl(subtitleOverlayConfig.bgmFile)))
        : undefined;
      // EP5 U7: a changed music re-mixes the voice track with the new music (the composition
      // mutes the base). The voice is required media (refused → 422, never a silent video); the
      // music is best-effort like every BGM; numbers are clamped again by the composition. No
      // voice string → the mix is dropped and the base audio plays as before.
      const rawAudioMix = subtitleOverlayConfig.audioMix;
      let resolvedAudioMix: Record<string, unknown> | undefined;
      if (rawAudioMix && typeof rawAudioMix === "object" && !Array.isArray(rawAudioMix)
        && typeof rawAudioMix.voiceFile === "string" && rawAudioMix.voiceFile.trim()) {
        const mixVoice = await requiredMediaSrc(
          toAbsolute(resolveStockUrl(rawAudioMix.voiceFile)),
          "audio",
          "subtitleOverlayConfig.audioMix.voiceFile",
        );
        assertExistingAsset(mixVoice, "voice");
        const mixBgm = typeof rawAudioMix.bgmFile === "string" && rawAudioMix.bgmFile
          ? await safeBgmOrDrop(toAbsolute(resolveStockUrl(rawAudioMix.bgmFile)))
          : undefined;
        // Only plain numbers pass through (a direct POST can send anything); ranges are clamped
        // by the composition's normalizeAudioMix.
        const mixNumber = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : undefined);
        const duckSegments = Array.isArray(rawAudioMix.duckSegments)
          ? rawAudioMix.duckSegments.slice(0, 2_000).flatMap((segment: unknown) => {
            const startMs = mixNumber((segment as { startMs?: unknown } | null)?.startMs);
            const endMs = mixNumber((segment as { endMs?: unknown } | null)?.endMs);
            return startMs !== undefined && endMs !== undefined && endMs > startMs ? [{ startMs, endMs }] : [];
          })
          : [];
        resolvedAudioMix = {
          voiceFile: mixVoice,
          voiceVolume: mixNumber(rawAudioMix.voiceVolume),
          ...(rawAudioMix.voiceEdited === true ? { voiceEdited: true, voiceBaseVolume: mixNumber(rawAudioMix.voiceBaseVolume) } : {}),
          ...(mixBgm ? { bgmFile: mixBgm } : {}),
          bgmVolume: mixNumber(rawAudioMix.bgmVolume),
          ducking: rawAudioMix.ducking === true,
          ...(duckSegments.length ? { duckSegments } : {}),
        };
        console.log(`[render] subtitle-overlay audioMix: bgm=${mixBgm ?? "(none)"} ducking=${rawAudioMix.ducking === true}`);
      }
      const overlayTotalFrames = Math.max(
        1,
        (Number(subtitleOverlayConfig.durationInFrames) || Math.round(fps))
          - (Number(subtitleOverlayConfig.tailHoldFrames) || 0),
      );
      resolvedSubtitleConfig = {
        ...subtitleOverlayConfig,
        ...(Array.isArray(subtitleOverlayConfig.keywordPopups)
          ? { keywordPopups: sanitizeSubtitleOverlayPopups(subtitleOverlayConfig.keywordPopups, overlayTotalFrames, fps, undefined, subtitleOverlayConfig) }
          : {}),
        videoUrl: resolvedUrl,
        bgmFile: resolvedBgm,
        audioMix: resolvedAudioMix,
        headlineHook: normalizedHeadlineHook?.enabled ? normalizedHeadlineHook : null,
        subtitleHighlightKeywords: Boolean(subtitleOverlayConfig.subtitleHighlightKeywords),
        subtitleStatCards: Boolean(subtitleOverlayConfig.subtitleStatCards),
        ...(normalizedLogoOverlay
          ? {
              logoOverlay: {
                ...normalizedLogoOverlay,
                src: `${mediaBaseUrl}${normalizedLogoOverlay.src}`,
              },
            }
          : {}),
      };
      if (resolvedSubtitleConfig.videoUrl) assertExistingAsset(videoUrl!, "subtitle video");
      // bgm: best-effort, dropped if unplayable (no throw)
      console.log(`[render] subtitle-overlay bgmFile: ${resolvedBgm ?? "(none)"}`);
      // Warmup /api/stocks route so Remotion doesn't timeout on first compile
      if (resolvedUrl?.includes("/api/stocks/")) {
        try { await fetch(resolvedUrl, { method: "HEAD" }); } catch {}
      }
    }

    // Legacy AvatarComposition mounts avatarVideoUrl in an OffthreadVideo (only when no
    // short-video / overlay config is sent, exactly as run-render picks the composition).
    const resolvedAvatarVideoUrl = isAvatarMode && !isShortVideo && !isSubtitleOverlay
      ? await requiredMediaSrc(String(avatarVideoUrl), "video", "avatarVideoUrl")
      : avatarVideoUrl ?? null;

    // FREE-tier watermark: only add the overlay for FREE plan renders.
    // Paid plans (PRO / BUSINESS) must never be watermarked. Default false when plan unknown.
    const watermark = dbUser.plan === "FREE";

    // Fully-resolved render core input. The legacy in-process path consumes this
    // directly; the queue path persists the JSON-serializable subset (everything
    // EXCEPT bundleCache, which is a process-level object passed by reference) and
    // a future worker reconstructs the full input with its own bundleCache.
    const renderInput: ResolvedRenderInput = {
      isSubtitleOverlay,
      isShortVideo,
      isAvatarMode,
      resolvedSubtitleConfig,
      resolvedShortConfig,
      resolvedScenes,
      audioUrl: audioUrl ?? null,
      captionsData,
      avatarVideoUrl: resolvedAvatarVideoUrl,
      captionStyleId,
      // Strip url()/expression()/@import from the unvalidated style before it reaches
      // Remotion inline styles (covers both the queue payload and the legacy path).
      customCaptionStyle: stripDangerousCss(customCaptionStyle),
      positionY,
      fontSizeOverride,
      fontWeightOverride,
      durationInFrames,
      customWidth,
      customHeight,
      fps,
      requestedJpegQuality,
      entryPoint,
      bundlePublicDir: prepareRemotionBundlePublicDir(),
      rendersDir,
      watermark,
      // Shared bundle cache — process-level, on the caller, passed by reference so
      // it is reused across requests/hot-reloads. NEVER persisted (has methods).
      bundleCache: {
        get: () => ({ location: cachedBundleLocation, mtime: cachedBundleMtime }),
        set: (location: string | null, mtime: string) => {
          cachedBundleLocation = location;
          cachedBundleMtime = mtime;
          saveBundleCache();
        },
      },
    };

    // PR-7: durable queue path (behind RENDER_VIA_QUEUE). Enqueue a RenderJob row
    // and return its id instead of rendering in-process. This request reserved a clip
    // above EXACTLY when `quotaReserved` is true (base RENDER, or an UNPAID burn) and
    // did NOT reserve when `burnAlreadyPaid` (a free burn of the user's own render). We
    // flag the row with markReserved=quotaReserved so failRenderJob refunds iff this job
    // actually charged — a free burn holds no reservation, an unpaid burn refunds on fail
    // just like a render. The worker claims the row, rebuilds the full input (adding its
    // own bundleCache), renders, and records the ChargedClip on success (RENDER only).
    // Re-check after reservation in the same setup flow. If drain won the race, the outer
    // catch refunds the exact funding bucket once and returns retryable maintenance.
    await assertRenderEnqueueOpen(prisma, {
      parentVideoJobId: verifiedParentJobId,
      userId,
    });
    if (process.env.RENDER_VIA_QUEUE === "1") {
      const isBurn = isSubtitleOverlay; // !!body.subtitleOverlayConfig
      // The bundleCache reference cannot cross to a separate worker process — strip it.
      // Everything else in ResolvedRenderInput is plain data/URLs/numbers (serializable).
      const { bundleCache: _bundleCache, ...serializablePayload } = renderInput;
      const { id } = await enqueueRenderJob({
        userId,
        type: isBurn ? "BURN" : "RENDER",
        payload: serializablePayload,
        videoId: typeof videoId === "string" ? videoId : undefined,
        parentJobId: verifiedParentJobId,
        // Globally-unique key (NOT content-derived). Use the route's own jobId.
        idempotencyKey: jobId,
        // Flag the row so failRenderJob refunds iff THIS job reserved a clip. True for a
        // base RENDER and for an UNPAID burn (both reserved above); false only for a FREE
        // burn (burnAlreadyPaid) which holds no reservation to refund.
        markReserved: quotaReserved,
        // Minutes already reserved by THIS route above (MINUTE_QUOTA on). Persisted on
        // RenderJob.reservedMinutes so failRenderJob/supersedeScope refund the SAME unit
        // (minutes) the route charged — never refundClipUsage on a minutes-mode job.
        // Only when this job actually reserved (quotaReserved): a free burn holds nothing.
        // Flag off → undefined → row stays clips-mode (reservedMinutes null), unchanged.
        reservedMinutes: useMinuteQuota && quotaReserved ? reservedMinutes : undefined,
        // Credits spent if THIS reserve overflowed minutes → credits (CREDITS_LIVE on).
        // Persisted on RenderJob.creditsSpent so failRenderJob/supersedeScope refund the
        // SAME bucket (credits, not minutes/clips) and the receipt can be surfaced.
        // Null/flag-off → undefined → row stays minute/clip-funded (creditsSpent null),
        // byte-identical to before.
        creditsSpent: creditsSpent ?? undefined,
        // Granted-bucket portion of that spend → RenderJob.creditsFromGranted, so a queue-side
        // refund (failRenderJob/supersedeScope) restores the SAME buckets (H3). Null → undefined.
        creditsFromGranted: creditsFromGranted ?? undefined,
        creditsFromPromotional: creditsFromPromotional ?? undefined,
        creditFundingJson: creditFundingJson ?? undefined,
        // Scope identity for cross-process supersession (null when no jobScopeId).
        // Applied to both RENDER and BURN: supersede only targets QUEUED/RUNNING of the
        // same scope, so a sequential RENDER→BURN is unaffected (prior step is DONE).
        scopeKey: queueScopeKey,
      });
      return NextResponse.json({ jobId: id });
    }

    // Clear stale progress file and register job immediately — before bundle build
    writeProgress({ progress: 0, stage: "preparing", queued: false, queuePosition: null });
    setRenderJob(jobId, { status: "running", startedAt: Date.now(), userId });
    incrementActiveRenderCount();

    // Fire-and-forget: bundle + render in background so HTTP response returns immediately.
    // Client polls /api/videos/render-progress for % and /api/videos/render-status?jobId= for result.
    let resolveDone!: () => void;
    const donePromise = new Promise<void>(resolve => { resolveDone = resolve; });
    renderJobDoneByUser.set(renderOwnerKey, donePromise);

    (async () => {
      let renderStartedAt = Date.now();
      let jobFinalized = false;
      let quotaRefunded = false;
      let renderCancelFn: (() => void) | null = null;
      const clearCancelHandles = () => {
        if (renderCancelFn && activeRenderCancel.get(renderOwnerKey) === renderCancelFn) {
          activeRenderCancel.delete(renderOwnerKey);
        }
        cancelByJobId.delete(jobId);
      };
      const finishJob = () => {
        if (jobFinalized) return;
        jobFinalized = true;
        decrementActiveRenderCount();
        resolveDone();
      };
      const refundReservedClip = async () => {
        // Only refund if THIS request actually reserved a clip. A FREE burn
        // (burnAlreadyPaid → quotaReserved=false) never spent quota here — the
        // charge lives on the base render — so refunding it would wrongly credit
        // a clip back (quota leak). Matches the outer setup-error guard.
        if (quotaRefunded || !quotaReserved) return;
        quotaRefunded = true;
        // Bucket-aware: credit-funded (creditsSpent>0) → refundCredits; minute-funded
        // (MINUTE_QUOTA on → reservedMinutes) → refundMinutes; else (clips-mode/flag-off)
        // → refundClipUsage. With CREDITS_LIVE off, creditsSpent stays null, so this is
        // identical to the prior refundMinutes/refundClipUsage branch.
        try {
          await refundReservation(
            userId,
            {
              reservedMinutes: useMinuteQuota ? reservedMinutes : null,
              creditsSpent,
              creditsFromGranted,
              creditsFromPromotional,
              creditFundingJson,
            },
            `render-refund:${jobId}`,
          );
          if (transferredVideoJobId) {
            await markTransferredVideoJobFundingRefunded(transferredVideoJobId, userId);
          }
        } catch {}
      };
      const stopSupersededJob = async (stage: string) => {
        if (latestJobPerRenderScope.get(renderOwnerKey) === jobId) return false;

        console.log(`[Render] job=${jobId} superseded at ${stage} — skipping`);
        clearCancelHandles();
        const existing = getRenderJob(jobId);
        setRenderJob(jobId, {
          status: "error",
          error: "superseded",
          startedAt: existing?.startedAt ?? Date.now(),
        });
        writeProgress({ progress: -1, stage: "cancelled", error: "superseded", queued: false, queuePosition: null });
        await refundReservedClip();
        await recordTelemetryEvent(userId, {
          name: "render_server_cancelled",
          category: "pipeline",
          source: "server",
          step: "render",
          status: "cancelled",
          durationMs: Date.now() - renderStartedAt,
          properties: { jobId, stage },
        }).catch(() => {});
        finishJob();
        return true;
      };
      // Telemetry: a Remotion bundle had to be rebuilt mid-render.
      const recordBundleRetry = async (stage: string, reason: string) => {
        await recordTelemetryEvent(userId, {
          name: "render_bundle_rebuilt",
          category: "performance",
          source: "server",
          step: "render",
          status: "retry",
          durationMs: Date.now() - renderStartedAt,
          properties: { jobId, stage, reason },
        }).catch(() => {});
      };

      // The cancel signal is owned by the route (registered in the cancel-registry
      // exactly as before); runRender consumes it. Created up-front so the registry
      // wiring stays identical; the live handle is (re)registered via onCancelHandle
      // at the same point the legacy code registered it (just before renderMedia).
      const { cancel, cancelSignal } = makeCancelSignal();
      renderCancelFn = cancel;

      // The render core input was fully resolved above (renderInput) — the legacy
      // path reuses it directly. (req-bound asset resolution, baseUrl, caching, and
      // the shared by-reference bundle cache all happened before the queue branch.)

      try {
        console.log(`[Render] job=${jobId} starting, activeJobs=${getActiveRenderCount()}`);

        const { videoUrl } = await runRender(renderInput, {
          jobId,
          cancelSignal,
          cancel,
          onProgress: (pct, phase) => {
            // Mirror the legacy per-phase progress + job-state writes. queued is its
            // own hook (carries position); done is finalized after runRender returns.
            if (phase === "done") return;
            const p = Math.round(pct);
            writeProgress({ progress: p, stage: "rendering", queued: false, queuePosition: null });
            setRenderJob(jobId, { status: "running", startedAt: getRenderJob(jobId)?.startedAt ?? renderStartedAt, progress: p });
          },
          hooks: {
            recordBundleRetry,
            onQueued: (position) => {
              writeProgress({ progress: 0, stage: "queued", queued: true, queuePosition: position, queuedAt: Date.now() });
            },
            checkSuperseded: async (stage) => {
              if (latestJobPerRenderScope.get(renderOwnerKey) === jobId) return false;
              await stopSupersededJob(stage);
              return true;
            },
            onRenderStart: async (info) => {
              renderStartedAt = Date.now();
              writeProgress({ progress: 0, stage: "rendering", queued: false, queuePosition: null, renderQueueWaitMs: info.renderQueueWaitMs });
              await recordTelemetryEvent(userId, {
                name: "render_server_started",
                category: "performance",
                source: "server",
                step: "render",
                status: "started",
                properties: {
                  jobId,
                  compositionId: info.compositionId,
                  activeJobs: info.activeJobs,
                  activeRenderSlots: info.activeRenderSlots,
                  renderSlotLimit: info.renderSlotLimit,
                  renderQueueWaitMs: info.renderQueueWaitMs,
                  queuedJobs: getRenderSlotQueueLength(),
                  cpuCount: info.cpuCount,
                  renderConcurrency: info.renderConcurrency,
                  freeMemGb: info.freeMemGb,
                  fps: info.fps,
                  jpegQuality: info.jpegQuality,
                },
              }).catch(() => {});
            },
            onCancelHandle: (cancelFn) => {
              // Register the live render cancel handle exactly as the legacy route did,
              // right before renderMedia starts.
              activeRenderCancel.set(renderOwnerKey, cancelFn);
              cancelByJobId.set(jobId, cancelFn);
            },
            // Runs after renderMedia succeeds, before success telemetry — the exact
            // legacy point for clearCancelHandles() + finishJob() + render_complete.
            onRenderSucceeded: async () => {
              clearCancelHandles();
              finishJob();
              if (latestJobPerRenderScope.get(renderOwnerKey) === jobId) return false;
              await stopSupersededJob("render_complete");
              return true;
            },
            onRenderDone: async (info) => {
              await recordTelemetryEvent(userId, {
                name: "render_server_done",
                category: "performance",
                source: "server",
                step: "render",
                status: "done",
                durationMs: Date.now() - renderStartedAt,
                properties: {
                  jobId,
                  compositionId: info.compositionId,
                  renderEngine: info.renderEngine,
                  ...(info.fallbackReason ? { fallbackReason: info.fallbackReason } : {}),
                  ...(info.hybridFallbackReason ? { hybridFallbackReason: info.hybridFallbackReason } : {}),
                  activeJobs: info.activeJobs,
                  activeRenderSlots: info.activeRenderSlots,
                  renderSlotLimit: info.renderSlotLimit,
                  renderQueueWaitMs: info.renderQueueWaitMs,
                  renderConcurrency: info.renderConcurrency,
                  freeMemGb: info.freeMemGb,
                  outputMb: info.outputMb,
                  ...(info.motionCached !== null ? { motionCached: info.motionCached } : {}),
                  ...(info.motionRendered !== null ? { motionRendered: info.motionRendered } : {}),
                  ...(info.motionPreRenderMs !== null ? { motionPreRenderMs: info.motionPreRenderMs } : {}),
                  ...(info.fastBrollMs !== null ? { fastBrollMs: info.fastBrollMs } : {}),
                  ...(info.fastBrollSegmentsMs !== null ? { fastBrollSegmentsMs: info.fastBrollSegmentsMs } : {}),
                  ...(info.fastBrollAudioMs !== null ? { fastBrollAudioMs: info.fastBrollAudioMs } : {}),
                  ...(info.fastBrollStitchMs !== null ? { fastBrollStitchMs: info.fastBrollStitchMs } : {}),
                  ...(info.cachedWindows !== null ? { cachedWindows: info.cachedWindows } : {}),
                  ...(info.encodedWindows !== null ? { encodedWindows: info.encodedWindows } : {}),
                  ...(info.loudnormMs !== null ? { loudnormMs: info.loudnormMs } : {}),
                },
              }).catch(() => {});
            },
          },
        });

        // Success path: runRender already ran clearCancelHandles()/finishJob() via
        // onRenderSucceeded; persist the done state + notify (route-owned). The receipt
        // fields are spread in ONLY when credit-funded (creditsSpent != null) → the
        // persisted job JSON is byte-identical to before when CREDITS_LIVE is off.
        setRenderJob(jobId, {
          status: "done",
          videoUrl,
          startedAt: getRenderJob(jobId)!.startedAt,
          ...(creditsSpent != null ? { creditsSpent } : {}),
          ...(creditBalanceAfter != null ? { creditBalanceAfter } : {}),
        });
        writeProgress({ progress: 100, stage: "done", videoUrl, queued: false, queuePosition: null });
        // Record that this user was charged a clip for THIS base-render output, so a later
        // BURN of it is free (isBurnAlreadyPaid). Only base renders that actually reserved
        // (quotaReserved && not a burn). Fail-open: a bookkeeping write must not break the
        // render — the worst case is a future burn re-charges (never a free bypass).
        if (quotaReserved && !isSubtitleOverlay) {
          // 4th arg persists the credit spend (credit-funded overflow). Null → undefined
          // → byte-identical to the prior 3-arg call (creditsSpent stays null on the row).
          await recordChargedClip(userId, videoUrl, useMinuteQuota ? reservedMinutes : undefined, creditsSpent ?? undefined).catch(() => {});
        } else if (rerenderSkipCharge && !isSubtitleOverlay) {
          // FREE b-roll re-render (legacy in-process path): record the NEW base as a paid clip so
          // the subsequent BURN of it is free too (isBurnAlreadyPaid). chargedMinutes=0 = this base
          // cost no minutes. (The RENDER_VIA_QUEUE worker records the same on its own success path.)
          await recordChargedClip(userId, videoUrl, 0).catch(() => {});
        }
        createNotification({
          userId,
          type: "VIDEO_COMPLETED",
          title: "วิดีโอสร้างเสร็จแล้ว",
          body: "วิดีโอของคุณ render เสร็จสมบูรณ์ พร้อมดาวน์โหลดได้แล้ว",
        }).catch(() => {});
      } catch (error) {
        clearCancelHandles();
        finishJob();

        // Superseded — already handled (job-state + refund) inside stopSupersededJob
        // by the checkSuperseded/onRenderSucceeded hooks. Ignore here as before.
        if (error instanceof SupersededError) return;

        // Intentional cancel (page refresh / new render) — not a real failure.
        // Don't log as error, don't mark job errored, don't notify the user.
        const detail = error instanceof Error ? error.message : String(error);
        const wasCancelled = /got cancelled|Request closed|cancelSignal|aborted/i.test(detail);
        await refundReservedClip();
        if (await stopSupersededJob("error")) return; // superseded — ignore error too

        if (wasCancelled) {
          console.log(`[Render] job=${jobId} cancelled — skipping error notification`);
          const existing = getRenderJob(jobId);
          if (existing && existing.status === "running") {
            setRenderJob(jobId, { status: "error", error: "cancelled", startedAt: existing.startedAt });
          }
          await recordTelemetryEvent(userId, {
            name: "render_server_cancelled",
            category: "pipeline",
            source: "server",
            step: "render",
            status: "cancelled",
            durationMs: Date.now() - renderStartedAt,
            properties: { jobId },
          }).catch(() => {});
          return;
        }

        console.error("Render error:", error);
        setRenderJob(jobId, { status: "error", error: detail, startedAt: getRenderJob(jobId)!.startedAt });
        writeProgress({ progress: -1, stage: "error", error: detail, queued: false, queuePosition: null });
        await recordTelemetryEvent(userId, {
          name: "render_server_error",
          category: "error",
          source: "server",
          step: "render",
          status: "error",
          durationMs: Date.now() - renderStartedAt,
          properties: {
            jobId,
            message: detail.slice(0, 220),
          },
        }).catch(() => {});

        createNotification({
            userId,
            type: "VIDEO_FAILED",
            title: "วิดีโอสร้างไม่สำเร็จ",
            body: "เกิดข้อผิดพลาดระหว่างสร้างวิดีโอ กรุณาลองใหม่อีกครั้ง",
          }).catch(() => {});
      }
    })();

    return NextResponse.json({ jobId });
  } catch (error) {
    if (error instanceof VideoBudgetHoldError) return NextResponse.json({ error: error.code, code: error.code, message: error.message, reason: error.reason, additional: error.additional }, { status: 409 });
    if (quotaReserved && reservedUserId) {
      // Bucket-aware refund (mirrors the in-flight refundReservedClip). credit-funded →
      // refundCredits; minute-funded → refundMinutes; else clips. CREDITS_LIVE off →
      // creditsSpent null → identical to the prior refundMinutes/refundClipUsage branch.
      const refund = () => refundReservation(
        reservedUserId!,
        {
          reservedMinutes: useMinuteQuota ? reservedMinutes : null,
          creditsSpent,
          creditsFromGranted,
          creditsFromPromotional,
          creditFundingJson,
        },
        "render-setup-refund",
      );
      let refunded = false;
      if (error instanceof RenderDeployDrainError) {
        await error.refundOnce(async () => {
          await refund();
          refunded = true;
        }).catch(() => {});
      } else {
        await refund().then(() => { refunded = true; }).catch(() => {});
      }
      if (refunded && transferredVideoJobId) {
        await markTransferredVideoJobFundingRefunded(
          transferredVideoJobId,
          reservedUserId,
        ).catch(() => {});
      }
    }
    if (error instanceof RenderDeployDrainError) {
      return NextResponse.json(
        { error: "render_maintenance", retryable: true, message: RENDER_MAINTENANCE_CUSTOMER_MESSAGE },
        { status: 503 },
      );
    }
    if (error instanceof VideoJobFundingConfirmationRequiredError) {
      return NextResponse.json(
        {
          error: error.code,
          message: error.message,
          confirmedMinutes: error.confirmedMinutes,
          actualMinutes: error.actualMinutes,
        },
        { status: 409 },
      );
    }
    if (error instanceof RenderMediaRefusedError) {
      return NextResponse.json(
        {
          error: RENDER_MEDIA_REFUSED_MESSAGE[error.field] ?? RENDER_MEDIA_REFUSED_MESSAGE.voiceFile,
          code: error.code,
          field: error.field,
        },
        { status: 422 },
      );
    }
    if (error instanceof BrollCoverageError) {
      return NextResponse.json(
        {
          error: error.code,
          retryable: true,
          metrics: {
            requestedSpanCount: error.metrics.requestedSpanCount,
            availableAssetCount: error.metrics.availableAssetCount,
            coverageSegmentCount: error.metrics.outputSegmentCount,
            coverageGapCount: error.metrics.gapCount,
            uncoveredTailSec: error.metrics.uncoveredTailSec,
          },
        },
        { status: 422 },
      );
    }
    console.error("Render setup error:", error);
    const detail = error instanceof Error ? error.message : String(error);
    const explicitSetupCode =
      error instanceof Error && typeof (error as Error & { code?: unknown }).code === "string"
        ? (error as Error & { code: string }).code
        : undefined;
    const setupErrorCode =
      explicitSetupCode === "render_missing_asset"
      || /Missing\s+[\w\s-]{1,24}\s+asset|Stock\s+file\s+missing|\bENOENT\b/i.test(detail)
        ? "render_missing_asset"
        : undefined;
    if (reservedUserId) {
      await recordTelemetryEvent(reservedUserId, {
        name: "render_server_setup_error",
        category: "error",
        source: "server",
        step: "render",
        status: "error",
        durationMs: Date.now() - requestStartedAt,
        properties: { message: detail.slice(0, 220), ...(setupErrorCode ? { code: setupErrorCode } : {}) },
      }).catch(() => {});
    }
    return NextResponse.json(
      {
        error: "เกิดข้อผิดพลาดในการสร้างวิดีโอ กรุณาลองใหม่",
        ...(setupErrorCode ? { code: setupErrorCode } : {}),
        detail,
      },
      { status: setupErrorCode === "render_missing_asset" ? 422 : 500 },
    );
  }
}
