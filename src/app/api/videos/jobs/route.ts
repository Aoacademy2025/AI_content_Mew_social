import { NextResponse } from "next/server";
import { fillYourselfWantsScenePlan } from "@/lib/broll-fill-yourself";
import { getCurrentUser } from "@/lib/clerk-auth";
import { prisma } from "@/lib/prisma";
import {
  createVideoJob,
  VideoJobFundingError,
  VIDEO_JOB_INFLIGHT_STATUSES,
} from "@/lib/mcp/video-job";
import { minutesFromSeconds } from "@/lib/minute-limits";
import { estimateScriptPacedDurationSec } from "@/app/(dashboard)/video-editor/_v2/estimate";
import { avatarFullDurationViolation } from "@/lib/avatar-duration";
import { checkClipQuota } from "@/lib/usage-limits";
import { resolveGeminiKey, KeyRequiredError } from "@/lib/gemini-key";
import { decryptKey } from "@/lib/key-crypto";
import {
  preflightElevenLabs,
  preflightStockProviders,
  stockVideoProvidersMayBeUsed,
  type PreflightBlock,
  type StockProvider,
} from "@/lib/key-preflight";
import { checkHeygenReadiness, toHeygenBlockedResponse } from "@/lib/heygen-readiness";
import { resolveAvatarRequest } from "@/lib/mcp/avatar-steps";
import { getHeyGenOwnAvatars } from "@/lib/heygen-own-avatars";
import {
  HEYGEN_ENGINE_INCOMPATIBLE_MESSAGE,
  HEYGEN_ENGINE_UNKNOWN_MESSAGE,
  heygenLookEngineCompatibility,
} from "@/lib/heygen-avatar-engine";
import { getAvatarPreset, resolveAvatarLayout } from "@/lib/avatar-preset";
import { resolveKieImageAccess } from "@/lib/kie-image-guards";
import { parseAutoMixWeights } from "@/lib/automix-weights";
import { parseAutoMixReceiptImageCeiling } from "@/lib/automix-plan";
import { normalizeBrollRegionPreference, normalizeBrollVisualStyle } from "@/lib/broll-preferences";
import { assertEditorProjectOwner } from "@/lib/editor-projects";
import { normalizeSubtitleStylePresetConfig } from "@/lib/editor-style-preset-contract";
import { resolveMcpSubtitleDesign, type McpSubtitleStyleArgs } from "@/lib/mcp/orchestrator-steps";
import { BrandAssetError } from "@/lib/brand-assets.server";
import { BrandProfileLibraryError } from "@/lib/brand-profile-library.server";
import { normalizeStyleCommunityWindowOverrides } from "@/lib/style-community-window-overrides";
import {
  enqueueBrollRerender,
  enqueueEditorExport,
  type EditorEnqueueRefusal,
} from "@/lib/editor-export-enqueue";
import { MAX_PENDING_EDIT_REVISION } from "@/lib/mcp/pending-edit-draft";
import {
  fingerprintVideoJobRequest,
  legacyVideoJobKeyPrefix,
  resolveLegacyVideoJobAttemptKey,
  videoJobOperationKind,
} from "@/lib/video-job-idempotency";
import { assertRenderEnqueueOpen, RenderDeployDrainError, RENDER_MAINTENANCE_CUSTOMER_MESSAGE } from "@/lib/render-deploy-drain";
import { resolveGeminiVoiceStyle } from "@/lib/gemini-voice-styles";
import {
  checkOmniVoiceReady,
  isOmniVoiceUserAllowed,
  isValidOmniVoiceId,
  OmniVoiceConfigError,
  omnivoiceConfig,
  type OmniVoiceBackend,
} from "@/lib/omnivoice";
import { omnivoiceScriptCharCapForPlan } from "@/lib/omnivoice-limits";
import {
  AI_AUDIO_CEILING_FLOOR_MIN,
  aiAudioCeilingRefusal,
  managedAudioCeilingApplies,
  voiceProviderPlanViolation,
} from "@/lib/render-plan-preflight";
import { canFundAiAudioOverflowFromWallet, checkAiAudioCeiling } from "@/lib/ai-spend-limits";
import { prepareHeroVoiceSpeech } from "@/lib/hero-voice-speech";
import {
  HERO_AI_IMAGE_PLAN_REQUIRED_RESPONSE,
  HERO_AI_IMAGE_ALLOWANCE_EXHAUSTED_RESPONSE,
  resolveHeroAiImageAccess,
  isInternalAiBetaEnabledFor,
  isInternalAiTester,
} from "@/lib/internal-ai-access";
import {
  isHeroImageModelId,
  resolveHeroImageModelDefinition,
  resolveHeroImageModelId,
} from "@/lib/ai-image-policy";
import { QUOTA_EXCEEDED_CODE, quotaUpgradeUserAction } from "@/lib/quota-error";
import { describeImageOffer } from "@/lib/image-generation-provider.server";
import { isHeroRunpodRoute, usesCustomRunpodEndpoint } from "@/lib/hero-image-route-policy";
import { getRunpodImageCostSnapshot } from "@/lib/runpod-image-cost.server";
import { decideBrandLibraryAccess, resolveBrandVisualAccess } from "@/lib/brand-visual-rollout.server";
import { pinAdmissionFromDecision } from "@/lib/brand-visual-pin-admission";
import {
  prepareProjectVisualPin,
  prepareProjectVisualSnapshotAwaitingPreflight,
  prepareUploadProjectVisualSnapshot,
  projectHasAdmittedPersistedPin,
  projectHasPersistedVisualPin,
  ProjectLookError,
  syncTemplateStylePackLookForRender,
} from "@/lib/project-look.server";
import { contentPreflightSourceHash, type NarrativeSourceKind } from "@/lib/content-preflight.server";
import {
  sceneContentPolicyFromPreference,
} from "@/lib/scene-content-policy";
import {
  prepareBrandVisualJobAcceptance,
  resolveBrandVisualRenderAccess,
} from "@/lib/brand-visual-job-acceptance.server";
import { ensureFirstClipProjectSpine, resolveFirstClipPath } from "@/lib/first-clip-path.server";
import { canSeeNewLook } from "@/lib/studio-look.server";
import { requiresFirstClipScript } from "@/lib/first-clip-path";
import { resolveManagedStockAccess } from "@/lib/managed-stock.server";
import { isReservedMcpChainIdempotencyKey } from "@/lib/mcp/chain-key";
import {
  TARGET_DURATION_SEC_MAX,
  TTS_SPEED_MAX,
  TARGET_DURATION_SEC_MIN,
  TTS_SPEED_MIN,
} from "@/lib/tts-pace";
import {
  TIGHTEN_MAX_MAX_GAP_MS,
  TIGHTEN_MAX_SPEED,
  TIGHTEN_MIN_MAX_GAP_MS,
  TIGHTEN_MIN_SPEED,
} from "@/lib/presenter-tighten";
import { isBrollTransition } from "@/lib/broll-window-style";
import { CURRENT_LOOK } from "@/lib/look";
import { isActiveStylePackId, stylePack } from "@/lib/style-pack-catalog";
import { stylePackSnapshotOf } from "@/lib/style-pack-snapshot";
import { isSfxMode } from "@/lib/transition-sfx";
import { isMotionMascotId, isMotionThemeId } from "@/lib/motion-broll-catalog";
import { isStoryVoiceMode, type StoryMomentCaption } from "@/lib/story-director-planner";

// POST /api/videos/jobs — Editor v2 background render (ADR 0001).
// Creates a VideoJob in PREVIEW MODE: the shared orchestrator runs the full generation
// pipeline server-side (TTS → captions → b-roll → base render → avatar composite) and
// STOPS BEFORE burn, persisting captions/config in outputJson v2 so the editor resumes
// at the subtitle phase. Processed by the same mcp-video-worker as MCP jobs.
//
// Mirrors the MCP create_video_job guards (keys, quota, in-flight cap) but with WEB
// rules: no PRO gate — FREE users render within their clip quota exactly like the
// legacy editor. Charging: the base render reserves the clip/minutes (orchestrator
// skips its burn-refund in preview mode), web burn later charges nothing extra
// (ChargedClip once-per-video, same as today's web flow).

type Body = {
  mode?: unknown; clipUrl?: unknown; clipUrls?: unknown; presenterFit?: unknown;
  script?: unknown; voiceProvider?: unknown; voiceId?: unknown; geminiVoiceName?: unknown; geminiVoiceStyle?: unknown; omniVoiceId?: unknown;
  avatarMode?: unknown; avatarId?: unknown; avatarEngine?: unknown; avatarIntroSecs?: unknown; avatarTailSecs?: unknown;
  bgmFile?: unknown; bgmVolume?: unknown; stockSource?: unknown;
  targetClipCount?: unknown; kieModel?: unknown; autoMixProviders?: unknown; autoMixWeights?: unknown;
  maxAiImages?: unknown; allowMotionBeats?: unknown;
  contentPreflightId?: unknown; narrativeSourceKind?: unknown;
  imageEngine?: unknown; imageModel?: unknown;
  brollRegionPreference?: unknown; brollVisualStyle?: unknown; sceneContentPolicy?: unknown;
  subtitleMode?: unknown; subtitlePosition?: unknown; idempotencyKey?: unknown; projectId?: unknown;
  subtitlePreset?: unknown;
  confirmedMeteredMinutes?: unknown;
  // "create" = the project was made on the Create page (ADR 0072); any other value counts as missing
  startedFrom?: unknown;
  // Phase 2 free per-window re-render (mode: "broll-rerender")
  sourceJobId?: unknown; windowEdits?: unknown; brollTransition?: unknown;
  // Optional legacy/detailed-editor client field (kept in the request fingerprint for idempotency);
  // every `broll-rerender` order through this route is must-be-free on the server regardless.
  mustBeFree?: unknown;
  // Wave 1 backlog: TTS pace / length target, presenter tighten, presenter punch-in zoom
  ttsSpeed?: unknown; targetDurationSec?: unknown;
  tighten?: unknown; tightenMaxGapMs?: unknown; tightenSpeed?: unknown;
  punchZoom?: unknown;
  // HERO-94: Styled Video Template & SFX mode
  templateId?: unknown; sfxMode?: unknown;
  // Motion B-Roll & HyperFrames theme + mascot + Style Community window overrides
  motionThemeId?: unknown; motionMascot?: unknown; styleCommunityWindowOverrides?: unknown;
  // Story Director pre-planned multi-clip EDL, transparent overlays, Real-Moments voice mode, and Dual TikTok export
  storyBgVideos?: unknown; storyOverlays?: unknown; storyVoiceMode?: unknown; storyMomentCaptions?: unknown; dualTikTokExport?: unknown;
  // Editor v2 durable export (mode: "export")
  subtitleOverlayConfig?: unknown; exportSceneCount?: unknown; editorSnapshot?: unknown;
  // T8 (ADR 0064, G21): the Pending Edit Draft revision the Post phase loaded, if any.
  expectedPendingRevision?: unknown;
  // The version of the project the detailed editor shows; without it nothing is compared.
  expectedProjectRevision?: unknown;
  // EP5 U7: music changed in the Post phase (validated by enqueueEditorExport).
  backgroundMusic?: unknown;
  voiceVolume?: unknown;
  // Only exactly `true` counts: give the export that already holds this content (export-reuse.ts).
  reuseUnchanged?: unknown;
};

// b-roll sources the v2 UI may request. kie-image / auto-mix = Beta, ADMIN only —
// gate SERVER-SIDE (the UI disables the cards, but that's not security).
// "none" (HERO-42) stays a distinct value rather than collapsing to "stock" below,
// because it is the one source that contacts no provider at all.
const STOCK_SOURCES = new Set(["stock", "kie-image", "auto-mix", "none"]);

const SUB_MODES = new Set(["sentence", "1", "2", "3", "4"]);
const SUB_POSITIONS = new Set(["top", "middle", "bottom"]);
const AVATAR_MODES = new Set(["none", "full", "bookend", "bookend-both"]);
// Best-effort only: bundles served before 2026-07-16 have NO code reading `warning` /
// `reloadRecommended` from this response, so a genuinely stale tab shows nothing. The real
// mitigation for stale clients is the legacy attempt-key rotation below (a terminal attempt
// never pins the tab to a dead job), not this payload.
const LEGACY_CLIENT_WARNING = "หน้าเว็บนี้เป็นเวอร์ชันเก่า งานถูกส่งแล้ว กรุณารีเฟรชหน้าก่อนสั่งงานครั้งถัดไป";

/** Read at call time, not module load — a pm2 restart with --update-env must take effect. */
function creditsLiveNow(): boolean {
  return process.env.CREDITS_LIVE === "1";
}

function str(v: unknown, max: number): string | undefined {
  return typeof v === "string" && v.trim() && v.length <= max ? v : undefined;
}

// Read-only recovery of an accepted submit whose POST response was lost. The lookup is
// scoped to the authenticated owner and returns no job input or customer media.
export async function GET(req: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const idempotencyKey = str(new URL(req.url).searchParams.get("idempotencyKey"), 120);
  const sourceJobId = str(new URL(req.url).searchParams.get("sourceJobId"), 120);
  if (!idempotencyKey || !sourceJobId) return NextResponse.json({ error: "invalid_key" }, { status: 400 });
  const job = await prisma.videoJob.findFirst({
    where: { userId: user.id, idempotencyKey },
    select: { id: true, projectId: true, inputJson: true },
  });
  if (!job) return NextResponse.json({ error: "not_found" }, { status: 404 });
  let input: { mode?: unknown; sourceJobId?: unknown } | null = null;
  try { input = JSON.parse(job.inputJson); } catch { /* invalid input is never recoverable */ }
  if (input?.mode !== "broll-rerender" || input.sourceJobId !== sourceJobId) {
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }
  return NextResponse.json({ jobId: job.id, projectId: job.projectId });
}
function num(v: unknown, min: number, max: number): number | undefined {
  return typeof v === "number" && Number.isFinite(v) && v >= min && v <= max ? v : undefined;
}

async function replayIdempotentVideoJob(
  userId: string,
  idempotencyKey: string,
  idempotencyFingerprint: string,
  legacyClient = false,
) {
  const existing = await prisma.videoJob.findFirst({
    where: { userId, idempotencyKey },
    select: {
      id: true,
      status: true,
      idempotencyKey: true,
      idempotencyFingerprint: true,
    },
  });
  if (!existing) return null;
  if (
    !existing.idempotencyFingerprint
    || existing.idempotencyFingerprint !== idempotencyFingerprint
  ) {
    return NextResponse.json(
      {
        error: "idempotency_conflict",
        message: "idempotencyKey นี้ถูกใช้กับคำขออื่นแล้ว",
      },
      { status: 409 },
    );
  }
  return NextResponse.json({
    jobId: existing.id,
    status: existing.status,
    idempotencyKey: existing.idempotencyKey,
    idempotencyFingerprint: existing.idempotencyFingerprint,
    idempotentReplay: true,
    ...(legacyClient
      ? {
          legacyClient: true,
          reloadRecommended: true,
          warning: LEGACY_CLIENT_WARNING,
        }
      : {}),
  });
}

/** An in-band refusal from the shared editor enqueue (T5), in this route's existing shape. */
function editorEnqueueRefusalResponse(refusal: EditorEnqueueRefusal) {
  return NextResponse.json(
    { error: refusal.error, ...(refusal.message ? { message: refusal.message } : {}), ...(refusal.next ? { next: refusal.next } : {}), ...(refusal.windowIndices ? { windowIndices: refusal.windowIndices } : {}) },
    { status: refusal.status },
  );
}

/** The accepted response of an export / B-roll re-render enqueue. The key and fingerprint are this
 *  request's own, also when `reusedStatus` says that an older export is the answer. */
function queuedJobResponse(
  jobId: string,
  idempotencyKey: string,
  idempotencyFingerprint: string,
  legacyClient: boolean,
  reusedStatus?: string,
) {
  return NextResponse.json({
    jobId,
    status: reusedStatus ?? "queued",
    idempotencyKey,
    idempotencyFingerprint,
    ...(reusedStatus ? { reused: true } : {}),
    ...(legacyClient
      ? {
          legacyClient: true,
          reloadRecommended: true,
          warning: LEGACY_CLIENT_WARNING,
        }
      : {}),
  });
}

export async function POST(req: Request) {
  try {
    const user = await getCurrentUser();
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    const [heroAiImageAccess, brandVisualAccess] = await Promise.all([
      resolveHeroAiImageAccess(user),
      resolveBrandVisualAccess(user),
    ]);

    const body = (await req.json().catch(() => null)) as Body | null;
    if (!body) return NextResponse.json({ error: "invalid_body" }, { status: 400 });

    const hasIdempotencyKey = Object.prototype.hasOwnProperty.call(body, "idempotencyKey");
    const requestedIdempotencyKey = str(body.idempotencyKey, 120);
    if (hasIdempotencyKey && !requestedIdempotencyKey) {
      return NextResponse.json(
        { error: "idempotency_key_required", message: "ไม่พบรหัสยืนยันคำขอ กรุณาลองใหม่" },
        { status: 400 },
      );
    }
    // ADR 0063: `mcp-chain:` keys belong to the server-chained MCP export; no caller may claim one.
    if (isReservedMcpChainIdempotencyKey(requestedIdempotencyKey)) {
      return NextResponse.json(
        { error: "idempotency_conflict", message: "idempotencyKey นี้ถูกใช้แล้ว" },
        { status: 409 },
      );
    }
    const operation = videoJobOperationKind(body as Record<string, unknown>);
    const idempotencyFingerprint = await fingerprintVideoJobRequest(
      operation,
      body as Record<string, unknown>,
    );
    const legacyClient = !hasIdempotencyKey;
    // Legacy mode (client ไม่ได้ส่งคีย์เอง): เลือก "ช่อง attempt" ก่อนแตะอะไรที่ mutable.
    // แท็บเก่าไม่มีคีย์ของตัวเองให้หมุน ถ้าใช้คีย์เดียวตลอดกาล การกดสั่งซ้ำด้วย config เดิม
    // จะได้ job ใบเดิมที่พังไปแล้วคืนตลอด → หมุนเป็น :r2, :r3 เมื่อใบล่าสุด terminal และพ้น window.
    // อ่านอย่างเดียว + deterministic ต่อสถานะ DB จึงยัง dedupe ทั้ง retry เร็ว ๆ และสองแท็บพร้อมกัน
    // (แพ้ unique → P2002 → re-query คีย์เดิมแล้ว replay ด้านล่าง).
    const idempotencyKey = requestedIdempotencyKey ?? resolveLegacyVideoJobAttemptKey(
      idempotencyFingerprint,
      await prisma.videoJob.findMany({
        where: {
          userId: user.id,
          idempotencyKey: { startsWith: legacyVideoJobKeyPrefix(idempotencyFingerprint) },
        },
        select: { idempotencyKey: true, status: true, createdAt: true },
      }),
    );
    const replay = await replayIdempotentVideoJob(
      user.id,
      idempotencyKey,
      idempotencyFingerprint,
      legacyClient,
    );
    if (replay) return replay;
    await assertRenderEnqueueOpen();

    // ── Phase 2: free per-window b-roll re-render (mode: "broll-rerender") ─────────
    // Reuses the source job's TTS + avatar and only swaps b-roll windows → NOTHING new is
    // fetched or charged, so this SKIPS the API-key guards and the clip-quota reserve. It KEEPS
    // auth (above), the in-flight cap of 3, and idempotency. Every order here is `mustBeFree: true`
    // so over-budget or ineligible re-renders are refused (never charged), both before enqueue and
    // in the render route's server-trusted `rerenderOf` / `videoJobMustBeFree` defence in depth.
    if (body.mode === "broll-rerender") {
      // Window numbers belong to a specific draft. Never clamp a malformed revision
      // to one that happens to match when applying a split or removal.
      if (Array.isArray(body.windowEdits) && body.windowEdits.some(edit => edit?.splitFrom !== undefined || edit?.removed || edit?.movement !== undefined)
        && body.expectedPendingRevision !== undefined
        && (!Number.isSafeInteger(body.expectedPendingRevision) || Number(body.expectedPendingRevision) < 0
          || Number(body.expectedPendingRevision) > MAX_PENDING_EDIT_REVISION)) {
        return NextResponse.json({ error: "stale_revision" }, { status: 409 });
      }
      try {
        const result = await enqueueBrollRerender({
          user,
          sourceJobId: str(body.sourceJobId, 120),
          windowEdits: body.windowEdits,
          brollTransition: body.brollTransition,
          punchZoom: body.punchZoom,
          expectedPendingRevision: num(body.expectedPendingRevision, 0, MAX_PENDING_EDIT_REVISION),
          mustBeFree: true,
          idempotencyKey,
          idempotencyFingerprint,
        });
        if (!result.ok) return editorEnqueueRefusalResponse(result);
        return queuedJobResponse(result.job.id, idempotencyKey, idempotencyFingerprint, legacyClient);
      } catch (e) {
        if ((e as { code?: string })?.code === "P2002") {
          return (await replayIdempotentVideoJob(user.id, idempotencyKey, idempotencyFingerprint, legacyClient))
            ?? NextResponse.json(
              { error: "idempotency_conflict", message: "idempotencyKey นี้ถูกใช้แล้ว" },
              { status: 409 },
            );
        }
        throw e;
      }
    }

    // ── Durable export (mode: "export") ──────────────────────────────────────
    // The browser submits the burn config plus a compact native editor snapshot. The route
    // validates it and joins it to server-owned preview metadata before the worker owns the
    // long burn + Gallery save + project transition (T5: shared with the MCP chain export
    // through `enqueueEditorExport`).
    if (body.mode === "export") {
      try {
        const result = await enqueueEditorExport({
          user,
          brandVisualAccess,
          sourceJobId: str(body.sourceJobId, 120),
          subtitleOverlayConfig: body.subtitleOverlayConfig,
          editorSnapshot: body.editorSnapshot,
          idempotencyKey,
          idempotencyFingerprint,
          exportScript: str(body.script, 20000),
          exportSceneCount: num(body.exportSceneCount, 1, 1000),
          expectedPendingRevision: num(body.expectedPendingRevision, 0, MAX_PENDING_EDIT_REVISION),
          expectedProjectRevision: num(body.expectedProjectRevision, 0, Number.MAX_SAFE_INTEGER),
          backgroundMusic: body.backgroundMusic,
          voiceVolume: body.voiceVolume,
          reuseUnchanged: body.reuseUnchanged === true,
        });
        if (!result.ok) return editorEnqueueRefusalResponse(result);
        return queuedJobResponse(
          result.job.id, idempotencyKey, idempotencyFingerprint, legacyClient,
          result.reused ? result.job.status : undefined,
        );
      } catch (e) {
        if ((e as { code?: string })?.code === "P2002") {
          return (await replayIdempotentVideoJob(user.id, idempotencyKey, idempotencyFingerprint, legacyClient))
            ?? NextResponse.json(
              { error: "idempotency_conflict", message: "idempotencyKey นี้ถูกใช้แล้ว" },
              { status: 409 },
            );
        }
        throw e;
      }
    }

    const projectId = typeof body.projectId === "string" && body.projectId.trim()
      ? await assertEditorProjectOwner(user.id, body.projectId.trim())
      : null;
    const firstClip = await resolveFirstClipPath({ id: user.id, email: user.email, role: user.role });
    const onFirstClipPath = firstClip.onPath;
    // The Create page lets the person choose an example with its own look and picture source, so its first
    // clip keeps both (ADR 0072). This is a wish, not a right: every check on plan, trial and AI pictures
    // below still applies, and the reservation in the database has the last word on a trial's eight pictures.
    const startedFromCreate = body.startedFrom === "create" && canSeeNewLook(user);
    if (onFirstClipPath && !projectId) {
      return NextResponse.json(
        { error: "project_required", message: "คลิปแรกต้องมีโปรเจกต์ก่อนสร้าง" },
        { status: 400 },
      );
    }

    // โหมดอัปคลิปเอง (cutaway) — gate ด้วย flag เดียวกับปุ่มใน UI (flip พร้อม EDITOR_V2 วัน launch)
    const uploadMode = body.mode === "upload";
    const isAllowedLocalClipUrl = (u: string) =>
      u.startsWith("/api/") || u.startsWith("/renders/") || u.startsWith("/uploads/");
    const rawClipUrls = uploadMode && Array.isArray(body.clipUrls)
      ? body.clipUrls
          .map((item) => str(item, 500))
          .filter((item): item is string => Boolean(item))
      : undefined;
    const clipUrl = uploadMode
      ? (str(body.clipUrl, 500) ?? rawClipUrls?.[0])
      : undefined;
    const clipUrls = uploadMode && rawClipUrls && rawClipUrls.length > 1
      ? rawClipUrls
      : undefined;
    const presenterFit = uploadMode && (body.presenterFit === "crop" || body.presenterFit === "contain")
      ? body.presenterFit
      : undefined;
    if (uploadMode) {
      if (process.env.NEXT_PUBLIC_CLIP_CUTAWAY !== "1") {
        return NextResponse.json({ error: "not_enabled", message: "โหมดใช้คลิปที่ถ่ายเองยังไม่เปิดใช้งาน" }, { status: 403 });
      }
      // รับเฉพาะไฟล์ที่อัปโหลดเข้าระบบเราเอง (จาก /api/videos/upload-avatar) — กัน SSRF
      if (!clipUrl || !isAllowedLocalClipUrl(clipUrl)) {
        return NextResponse.json({ error: "invalid_clip", message: "อัปโหลดคลิปก่อนเรนเดอร์" }, { status: 400 });
      }
      if (clipUrls && (clipUrls.length > 10 || clipUrls.some((u) => !isAllowedLocalClipUrl(u)))) {
        return NextResponse.json({ error: "invalid_clip", message: "รายการคลิปที่อัปโหลดไม่ถูกต้อง (สูงสุด 10 คลิป)" }, { status: 400 });
      }
    }

    const storyVoiceMode = !uploadMode && isStoryVoiceMode(body.storyVoiceMode) ? body.storyVoiceMode : undefined;
    const hasStoryBgVideos = !uploadMode && Array.isArray(body.storyBgVideos) && body.storyBgVideos.length > 0;
    const storyRealMomentsMode = hasStoryBgVideos && storyVoiceMode === "real-moments";

    const script = typeof body.script === "string" ? body.script.trim() : "";
    if (!uploadMode && ((!script && !storyRealMomentsMode) || script.length > 20000)) {
      return NextResponse.json({ error: "invalid_script", message: "สคริปต์ว่างหรือยาวเกิน 20,000 ตัวอักษร" }, { status: 400 });
    }
    const ttsSpeed = !uploadMode && !storyRealMomentsMode ? num(body.ttsSpeed, TTS_SPEED_MIN, TTS_SPEED_MAX) : undefined;
    const targetDurationSec = !uploadMode
      ? num(body.targetDurationSec, TARGET_DURATION_SEC_MIN, TARGET_DURATION_SEC_MAX)
      : undefined;
    const tighten = uploadMode && typeof body.tighten === "boolean" ? body.tighten : undefined;
    const tightenMaxGapMs = uploadMode
      ? num(body.tightenMaxGapMs, TIGHTEN_MIN_MAX_GAP_MS, TIGHTEN_MAX_MAX_GAP_MS)
      : undefined;
    const tightenSpeed = uploadMode
      ? num(body.tightenSpeed, TIGHTEN_MIN_SPEED, TIGHTEN_MAX_SPEED)
      : undefined;
    const punchZoom = typeof body.punchZoom === "boolean" ? body.punchZoom : undefined;

    const storyPlannedDurationSec = storyRealMomentsMode && Array.isArray(body.storyBgVideos)
      ? Math.max(
          2,
          Math.round(
            body.storyBgVideos.reduce((mx: number, v: unknown) => {
              const end = v && typeof v === "object" ? Number((v as { end?: unknown }).end) : 0;
              return Number.isFinite(end) ? Math.max(mx, end) : mx;
            }, 0),
          ),
        )
      : 0;
    const pacedScriptDurationSec = uploadMode
      ? 0
      : storyRealMomentsMode
        ? storyPlannedDurationSec
        : estimateScriptPacedDurationSec(script, { ttsSpeed, targetDurationSec });
    const estimatedScriptDurationSec = uploadMode
      ? 0
      : storyRealMomentsMode
        ? storyPlannedDurationSec
        : Math.max(1, Math.round(pacedScriptDurationSec));
    const avatarModeRaw = !uploadMode && typeof body.avatarMode === "string" && AVATAR_MODES.has(body.avatarMode)
      ? body.avatarMode
      : undefined;
    const fullAvatarDurationViolation = avatarFullDurationViolation({
      mode: avatarModeRaw,
      durationSec: estimatedScriptDurationSec,
    });
    if (fullAvatarDurationViolation) {
      return NextResponse.json({
        error: fullAvatarDurationViolation.code,
        message: fullAvatarDurationViolation.message,
        userAction: fullAvatarDurationViolation.userAction,
        maxDurationSec: fullAvatarDurationViolation.maxDurationSec,
        estimatedDurationSec: fullAvatarDurationViolation.durationSec,
      }, { status: 400 });
    }
    if (requiresFirstClipScript(firstClip) && uploadMode) {
      return NextResponse.json(
        { error: "first_clip_script_required", message: "คลิปแรกใช้สคริปต์ ไม่ใช่คลิปที่ถ่ายเอง" },
        { status: 400 },
      );
    }
    if (onFirstClipPath && projectId && !startedFromCreate) {
      try {
        await ensureFirstClipProjectSpine({ userId: user.id, projectId });
      } catch (error) {
        if (error instanceof BrandProfileLibraryError) {
          return NextResponse.json({ error: error.code, message: error.message }, { status: 400 });
        }
        throw error;
      }
    }
    const receiptMinutes = Number(body.confirmedMeteredMinutes);
    const hasConfirmedReceipt = Number.isInteger(receiptMinutes) && receiptMinutes > 0;
    if (process.env.CREDITS_LIVE === "1" && !hasConfirmedReceipt) {
      return NextResponse.json(
        { error: "render_receipt_required", message: "กรุณายืนยันสรุปนาทีและเครดิตก่อนเรนเดอร์" },
        { status: 400 },
      );
    }
    const serverEstimatedMinutes = uploadMode
      ? (hasConfirmedReceipt ? receiptMinutes : 1)
      : storyRealMomentsMode
        ? minutesFromSeconds(storyPlannedDurationSec)
        : minutesFromSeconds(pacedScriptDurationSec);
    if (!uploadMode && hasConfirmedReceipt && receiptMinutes !== serverEstimatedMinutes) {
      return NextResponse.json(
        { error: "render_receipt_changed", message: "ประมาณการคลิปเปลี่ยนแล้ว กรุณาตรวจและยืนยันอีกครั้ง" },
        { status: 409 },
      );
    }
    const meteredMinutes = hasConfirmedReceipt ? serverEstimatedMinutes : Math.max(1, serverEstimatedMinutes);

    const voiceProvider = body.voiceProvider === "elevenlabs"
      ? "elevenlabs"
      : body.voiceProvider === "omnivoice"
        ? "omnivoice"
        : body.voiceProvider === "gemini"
          ? "gemini"
          : undefined;
    const voiceId = str(body.voiceId, 120);
    const geminiVoiceName = str(body.geminiVoiceName, 60);
    // Style preset: beta-gated here AND re-gated in tts-gemini (fail-closed both
    // layers). Non-beta callers silently get neutral — today's behavior.
    const geminiVoiceStyle = isInternalAiBetaEnabledFor(
      user,
      process.env.GEMINI_TTS_38_PUBLIC === "1",
    )
      ? resolveGeminiVoiceStyle(typeof body.geminiVoiceStyle === "string" ? body.geminiVoiceStyle : undefined).id
      : "neutral";
    const omniVoiceId = str(body.omniVoiceId, 64);
    let voiceBackend: OmniVoiceBackend | undefined;
    const hasMotionTheme = isMotionThemeId(body.motionThemeId);
    let requestedSource = hasMotionTheme || hasStoryBgVideos
      ? "none"
      : typeof body.stockSource === "string" && STOCK_SOURCES.has(body.stockSource)
        ? body.stockSource
        : "stock";
    let requestedImageEngine = body.imageEngine === "runpod" ? "runpod" : undefined;
    let requestedImageModel = str(body.imageModel, 60);
    // Conversion Trial sample clip spends the 8-image Hero AI Image allowance.
    // GRANT/paid First-Clip Path keeps the caller's stock/AI choice (#267), and so does the Create page.
    if (
      firstClip.reason === "conversion_trial" && !uploadMode && !hasMotionTheme && !hasStoryBgVideos
      && (!startedFromCreate || requestedSource === "kie-image")
    ) {
      requestedSource = "kie-image";
      requestedImageEngine = "runpod";
      requestedImageModel = requestedImageModel || resolveHeroImageModelId();
    }

    if (!uploadMode && !storyRealMomentsMode && voiceProvider === "omnivoice") {
      if (!isOmniVoiceUserAllowed(user)) {
        return NextResponse.json({ error: "not_enabled", message: "Hero Voice ยังไม่เปิดใช้งานสำหรับบัญชีนี้" }, { status: 403 });
      }
      let config: ReturnType<typeof omnivoiceConfig>;
      try {
        config = omnivoiceConfig();
        voiceBackend = config.backend;
      } catch (error) {
        if (error instanceof OmniVoiceConfigError) {
          return NextResponse.json({
            error: "omnivoice_unavailable",
            message: "Hero Voice ยังไม่พร้อมใช้งาน กรุณาสลับเป็น Gemini หรือ ElevenLabs",
          }, { status: 503 });
        }
        throw error;
      }
      if (!await checkOmniVoiceReady(config)) {
        return NextResponse.json({
          error: "omnivoice_unavailable",
          message: "Hero Voice ยังไม่พร้อมรับงาน กรุณาลองใหม่ภายหลังหรือสลับเป็น Gemini/ElevenLabs",
        }, { status: 503 });
      }
      const planScriptCap = omnivoiceScriptCharCapForPlan(user.plan);
      if (script.length > planScriptCap) {
        return NextResponse.json({
          error: "omnivoice_script_too_long",
          message: `สคริปต์ Hero Voice ยาวเกินแพ็กเกจ ${user.plan} กรุณาย่อให้ไม่เกินประมาณ ${planScriptCap.toLocaleString("th-TH")} ตัวอักษร`,
          maxChars: planScriptCap,
        }, { status: 413 });
      }
      if (!omniVoiceId || !isValidOmniVoiceId(omniVoiceId)) {
        return NextResponse.json({ error: "missing_voice_id", message: "กรุณาเลือกเสียง Hero Voice" }, { status: 400 });
      }
      const blockingSpeechRisks = prepareHeroVoiceSpeech(script).risks.filter(
        (risk) => risk.severity === "block",
      );
      if (blockingSpeechRisks.length > 0) {
        return NextResponse.json({
          error: "omnivoice_speech_token_unsupported",
          message: "Hero Voice พบสัญลักษณ์ที่ยังไม่มีคำอ่านภาษาไทย กรุณาเขียนสัญลักษณ์นั้นเป็นคำแล้วลองใหม่",
          riskCategories: blockingSpeechRisks.map((risk) => risk.code),
        }, { status: 422 });
      }
    }

    // Key guards — same checks as MCP create_video_job, same wording surface (web shows toasts)
    // upload mode & storyRealMomentsMode ไม่ใช้ TTS → ข้าม guard ฝั่งเสียงพากย์
    const useEleven = !uploadMode && !storyRealMomentsMode && (voiceProvider === "elevenlabs" || (!voiceProvider && user.ttsProvider === "elevenlabs"));
    // Plan gate BEFORE the job row exists (#301). `/api/videos/tts` already refuses a
    // FREE account, but only once the pipeline reaches the TTS step — the customer has
    // waited, minutes are reserved, and the refusal lands in VideoJob.errorMessage with
    // no CTA. Same rule, applied here, turns that into an actionable 403.
    const voicePlanViolation = useEleven
      ? voiceProviderPlanViolation("elevenlabs", user.plan)
      : null;
    if (voicePlanViolation) {
      return NextResponse.json({
        error: voicePlanViolation.code,
        // The editor toast renders `message` only (apiErrorMessage in useV2Job), so the
        // way out has to live in it — `userAction` stays for structured consumers.
        message: `${voicePlanViolation.message} — ${voicePlanViolation.userAction}`,
        userAction: voicePlanViolation.userAction,
        neededPlan: voicePlanViolation.neededPlan,
      }, { status: 403 });
    }
    if (useEleven && !user.elevenlabsKey) {
      return NextResponse.json({ error: "missing_key", missingKey: "elevenlabs", message: "ต้องใส่ ElevenLabs API key ก่อน (Settings → API Keys)" }, { status: 400 });
    }
    if (useEleven && !voiceId && !user.elevenlabsVoiceId) {
      return NextResponse.json({ error: "missing_voice_id", message: "ต้องระบุ ElevenLabs Voice ID" }, { status: 400 });
    }
    let geminiKeyMode: "managed" | "byok" = "byok";
    try { geminiKeyMode = resolveGeminiKey(user).mode; }
    catch (e) {
      if (e instanceof KeyRequiredError) return NextResponse.json({ error: "missing_key", missingKey: "gemini", message: "ต้องใส่ Gemini API key ก่อน (Settings → API Keys)" }, { status: 400 });
      throw e;
    }

    // AI-audio ceiling BEFORE the job row exists (HERO-25). The reserve in
    // /api/videos/tts-gemini and /api/videos/tts-omnivoice stays the authoritative gate,
    // but it only refuses once the pipeline has reached the TTS step: the customer has
    // waited, the refusal lands in VideoJob.errorMessage with no CTA, and nothing stops
    // the next attempt. Two accounts collected seven such failures in one morning.
    // A remaining allowance under AI_AUDIO_CEILING_FLOOR_MIN refuses here — a fact (any
    // real script fails under it), never an estimate of this script's length. An
    // account whose Hero credit wallet can fund overflow is exempt, same as the
    // in-pipeline gate (`allowOverCeiling` in /api/videos/tts-gemini).
    const narrationEngine = uploadMode || storyRealMomentsMode
      ? "upload"
      : useEleven
        ? "elevenlabs"
        : voiceProvider === "omnivoice"
          ? "omnivoice"
          : "gemini";
    if (managedAudioCeilingApplies(narrationEngine, geminiKeyMode)) {
      const audioCeiling = await checkAiAudioCeiling(user.id, { enforce: true });
      const walletCanFundOverflow = audioCeiling.remaining < AI_AUDIO_CEILING_FLOOR_MIN
        ? await canFundAiAudioOverflowFromWallet(user.id)
        : false;
      const refusal = aiAudioCeilingRefusal(audioCeiling, user.plan, { walletCanFundOverflow });
      if (refusal) {
        return NextResponse.json({
          error: refusal.code,
          // The editor toast renders `message` only (apiErrorMessage in useV2Job), so the
          // way out has to live in it — `userAction` stays for structured consumers.
          message: `${refusal.message} — ${refusal.userAction}`,
          userAction: refusal.userAction,
          neededPlan: refusal.neededPlan,
        }, { status: 429 });
      }
    }
    // Managed stock key (#297, ADR 0025 + Amendment 2026-08-26) — flag-gated
    // exception to the BYOK gate. MANAGED_STOCK unset/0 → resolveManagedStockAccess
    // short-circuits to { eligible: false } with ZERO DB work, so this block is the
    // pre-#297 400 exactly. Flag ON → ANY account with no stock key of its own —
    // FREE, trial, PRO, BUSINESS, coupon/grant, bundle — searches on the team key
    // instead of being stopped here, so a PAID keyless account no longer 400s.
    // Only an own key (BYOK wins), a suspension, or a missing server key still refuses.
    if (requestedSource !== "kie-image" && requestedSource !== "none" && !user.pexelsKey && !user.pixabayKey) {
      const managedStock = await resolveManagedStockAccess(user, {
        hasOwnPexelsKey: false,
        hasOwnPixabayKey: false,
      });
      if (!managedStock.eligible) {
        return NextResponse.json({ error: "missing_key", missingKey: "broll", message: "ต้องใส่ Pexels หรือ Pixabay key อย่างน้อย 1 ตัวสำหรับ B-roll" }, { status: 400 });
      }
    }

    // ElevenLabs VALIDITY preflight (Task 7, 2026-07-16 stability audit) — see the
    // combined preflight block below (after stockSource is resolved) for the full
    // rationale and the Pexels half, which needs stockSource to gate correctly.
    const preflightChecks: Promise<PreflightBlock | null>[] = [];
    if (useEleven && user.elevenlabsKey) preflightChecks.push(preflightElevenLabs(decryptKey(user.elevenlabsKey)));

    // Avatar (optional) — same resolver as MCP; layout falls back to the saved preset.
    // upload mode = ไม่มีอวตารตามดีไซน์
    const avatar = resolveAvatarRequest(
      {
        avatarMode: avatarModeRaw as "none" | "full" | "bookend" | "bookend-both" | undefined,
        avatarId: str(body.avatarId, 120),
        avatarEngine: body.avatarEngine,
        avatarIntroSecs: num(body.avatarIntroSecs, 1, 30),
        avatarTailSecs: num(body.avatarTailSecs, 1, 30),
      },
      user,
    );
    if (avatar.kind === "error") return NextResponse.json(avatar.payload, { status: 400 });
    const avatarLayout = avatar.kind === "ok"
      ? resolveAvatarLayout({}, await getAvatarPreset(user.id, avatar.avatarId))
      : null;
    const heygenReadiness = avatar.kind === "ok" && user.heygenKey
      ? await checkHeygenReadiness({ apiKey: decryptKey(user.heygenKey) })
      : null;
    if (heygenReadiness?.kind === "blocked") {
      const blocked = toHeygenBlockedResponse(heygenReadiness);
      return NextResponse.json(blocked.body, { status: blocked.status });
    }
    if (avatar.kind === "ok" && user.heygenKey) {
      let compatibility: ReturnType<typeof heygenLookEngineCompatibility> = "unknown";
      try {
        const own = await getHeyGenOwnAvatars(user.id, decryptKey(user.heygenKey), { refresh: true });
        compatibility = heygenLookEngineCompatibility(own.avatars, avatar.avatarId, avatar.avatarEngine);
      } catch {
        // A catalog timeout is a known pre-create refusal. Keep the exact unknown-
        // capability copy and let the customer retry without parking a reservation.
      }
      if (compatibility === "unknown") {
        return NextResponse.json({
          error: "avatar_engine_unknown",
          message: HEYGEN_ENGINE_UNKNOWN_MESSAGE,
        }, { status: 422 });
      }
      if (compatibility === "incompatible") {
        return NextResponse.json({
          error: "avatar_engine_incompatible",
          message: HEYGEN_ENGINE_INCOMPATIBLE_MESSAGE,
        }, { status: 422 });
      }
    }
    const heygenWarning = heygenReadiness?.kind === "unknown" ? heygenReadiness.message : undefined;

    // Minute metering replaces the legacy clip-count cap. Keeping both would strand
    // Purchased Credits after FREE's old two-clip limit even though the wallet can
    // fund more <=2-minute renders.
    if (process.env.MINUTE_QUOTA !== "1") {
      const q = await checkClipQuota(user.id);
      if (q && !q.allowed) {
        // Same envelope fields the render route sends (message + userAction + canBuyCredits),
        // so the editor's quota parser shows one upgrade path regardless of which route refused.
        return NextResponse.json(
          {
            error: QUOTA_EXCEEDED_CODE,
            message: q.message,
            userAction: quotaUpgradeUserAction(false),
            canBuyCredits: false,
          },
          { status: 403 },
        );
      }
    }
    const inflight = await prisma.videoJob.count({ where: { userId: user.id, status: { in: [...VIDEO_JOB_INFLIGHT_STATUSES] } } });
    if (inflight >= 3) return NextResponse.json({ error: "too_many_jobs", message: "มีงานค้างอยู่หลายชิ้นแล้ว — รอให้เสร็จก่อนค่อยสั่งใหม่" }, { status: 429 });

    // B-roll source: "stock" and "none" (ใส่ B-roll เอง) remain public. AI images and
    // AutoMix are gated below; the same server policy is checked again inside fetch-stock.
    const useHeroRunpodImage = requestedSource === "kie-image" && requestedImageEngine === "runpod";
    const isAdmin = user.role === "ADMIN";
    const { canUseKieImages } = resolveKieImageAccess({
      managedKieOn: process.env.MANAGED_KIE === "1",
      creditsLive: process.env.CREDITS_LIVE === "1",
      isAdmin,
      isPaidPlan: user.plan === "PRO" || user.plan === "BUSINESS",
      isInternalTester: isInternalAiTester(user),
    });
    const autoMixProviders = requestedSource === "auto-mix" && Array.isArray(body.autoMixProviders)
      ? (body.autoMixProviders.filter((x) => typeof x === "string" && x.length <= 40).slice(0, 12) as string[])
      : undefined;
    const autoMixWeights = requestedSource === "auto-mix"
      ? parseAutoMixWeights(body.autoMixWeights) ?? undefined
      : undefined;
    const autoMixRequestsAi = requestedSource === "auto-mix"
      && (autoMixProviders === undefined || autoMixProviders.includes("kie-ai"))
      && (autoMixWeights?.ai ?? 1) > 0;
    // HERO-44 (b): a fill-it-yourself job carries a visual context when the account can
    // use Hero AI Image, so the worker plans scenes and the per-window AI tab works later.
    const fillYourselfPlan = fillYourselfWantsScenePlan({
      stockSource: requestedSource,
      projectId,
      canUseHeroAiImage: heroAiImageAccess.canUse || brandVisualAccess.canUse,
    });
    const requestsBrandVisualImage = Boolean(
      projectId && (useHeroRunpodImage || autoMixRequestsAi || fillYourselfPlan),
    );
    // Resolve an established immutable pin BEFORE the live Hero rollout gate.
    // Rollback closes new adoption, but must not reject a FREE/Trial project
    // whose exact Project Look/Revision already exists (ADR-0005) AND was
    // ADMITTED to managed images when it was pinned (#430) — an unadmitted pin
    // keeps its look and renders with stock, it never buys image generation.
    const hasAdmittedPersistedPin = requestsBrandVisualImage && projectId
      ? await projectHasAdmittedPersistedPin({ userId: user.id, projectId })
      : false;
    const brandVisualRenderAccess = resolveBrandVisualRenderAccess({
      requestsBrandVisualImage,
      hasAdmittedPersistedPin,
      liveAccess: brandVisualAccess,
    });
    if (useHeroRunpodImage) {
      if (!heroAiImageAccess.canUse && !brandVisualRenderAccess) {
        if (heroAiImageAccess.reason === "allowance_exhausted") {
          return NextResponse.json(HERO_AI_IMAGE_ALLOWANCE_EXHAUSTED_RESPONSE.body, { status: HERO_AI_IMAGE_ALLOWANCE_EXHAUSTED_RESPONSE.status });
        }
        if (process.env.HERO_AI_IMAGE_PUBLIC === "1") {
          return NextResponse.json(HERO_AI_IMAGE_PLAN_REQUIRED_RESPONSE.body, { status: HERO_AI_IMAGE_PLAN_REQUIRED_RESPONSE.status });
        }
        return NextResponse.json({ error: "beta_only", message: "Hero AI Image ยังเปิดเฉพาะทีมงาน (Beta)" }, { status: 403 });
      }
      if (!isHeroImageModelId(requestedImageModel)) {
        return NextResponse.json({ error: "invalid_image_model", message: "Hero AI Image ต้องใช้โมเดลภาพที่ระบบรองรับ" }, { status: 400 });
      }
      const model = resolveHeroImageModelDefinition();
      const offer = describeImageOffer(model);
      if (!offer.available || !isHeroRunpodRoute(offer.providerRoute)) {
        return NextResponse.json({
          error: "hero_image_unavailable",
          message: "Hero AI Image ยังไม่พร้อมใช้งานในขณะนี้",
        }, { status: 503 });
      }
      if (usesCustomRunpodEndpoint(offer.providerRoute)) {
        const runpodCost = await getRunpodImageCostSnapshot({
          endpointId: offer.providerEndpoint,
        });
        if (!runpodCost.admitted) {
          return NextResponse.json({
            error: "hero_image_cost_guard",
            message: runpodCost.status === "stale"
              ? "ระบบตรวจสอบต้นทุน Hero AI Image ขาดข้อมูลล่าสุด จึงยังไม่รับงานใหม่"
              : "ต้นทุน Hero AI Image สูงกว่าเพดาน ฿1.08/รูป จึงยังไม่รับงานใหม่",
            retryable: true,
          }, { status: 503 });
        }
      }
    } else if (requestedSource === "auto-mix") {
      // AutoMix "ai" slots now generate on the Hero RunPod seam (fetch-stock), so the
      // mode follows the SAME Hero rollout gate as Hero-only mode; the legacy
      // managed-kie beta cohort keeps its existing access. fetch-stock re-checks both.
      if (!heroAiImageAccess.canUse && !canUseKieImages && !brandVisualRenderAccess) {
        if (heroAiImageAccess.reason === "allowance_exhausted") {
          return NextResponse.json(HERO_AI_IMAGE_ALLOWANCE_EXHAUSTED_RESPONSE.body, { status: HERO_AI_IMAGE_ALLOWANCE_EXHAUSTED_RESPONSE.status });
        }
        if (process.env.HERO_AI_IMAGE_PUBLIC === "1") {
          return NextResponse.json(HERO_AI_IMAGE_PLAN_REQUIRED_RESPONSE.body, { status: HERO_AI_IMAGE_PLAN_REQUIRED_RESPONSE.status });
        }
        return NextResponse.json({ error: "beta_only", message: "ภาพ AI / AutoMix ยังเปิดเฉพาะทีมงาน (Beta)" }, { status: 403 });
      }
    } else if (requestedSource !== "stock" && requestedSource !== "none" && (!canUseKieImages || !isAdmin)) {
      // Legacy kie image mode: paused for customers, admin-only (ADR 0004).
      return NextResponse.json({ error: "beta_only", message: "ภาพ AI / AutoMix ยังเปิดเฉพาะทีมงาน (Beta)" }, { status: 403 });
    }
    const stockSource = requestedSource === "stock" ? undefined : requestedSource;

    // ขั้นสูง (P6c): จำนวนคลิป + ตัวเลือก AI-gen (Beta fields ผ่านได้เฉพาะเมื่อ source เป็น Beta
    // ซึ่งผ่าน admin gate ด้านบนแล้ว)
    let targetClipCount = num(body.targetClipCount, 1, 60);
    // Disclosure ceiling: the exact NEW/affected AI-image count in the Render Receipt.
    // Current retained assets are reused without consuming this ceiling.
    let maxAiImages = requestedSource === "auto-mix"
      ? parseAutoMixReceiptImageCeiling(body.maxAiImages)
      : null;
    const trialPicturesCapped = startedFromCreate
      // From the Create page only AI pictures count, for every clip of the trial and not just the first.
      ? (firstClip.reason === "conversion_trial" || heroAiImageAccess.mode === "trial")
        && (requestedSource === "kie-image" || requestedSource === "auto-mix")
      : firstClip.reason === "conversion_trial" && !uploadMode;
    if (trialPicturesCapped) {
      const trialImageCap = Math.max(0, heroAiImageAccess.remainingTrialImages);
      if (trialImageCap < 1) {
        return NextResponse.json(HERO_AI_IMAGE_ALLOWANCE_EXHAUSTED_RESPONSE.body, {
          status: HERO_AI_IMAGE_ALLOWANCE_EXHAUSTED_RESPONSE.status,
        });
      }
      if (startedFromCreate && requestedSource === "auto-mix") {
        // A mix is mostly footage: fewer AI pictures, not a shorter list of scenes. Without a ceiling
        // (null) the mix is refused below, or gets no AI picture in fetch-stock.
        if (maxAiImages !== null) maxAiImages = Math.min(maxAiImages, trialImageCap);
      } else {
        targetClipCount = Math.min(targetClipCount ?? trialImageCap, trialImageCap);
      }
    }
    const brollRegionPreference = normalizeBrollRegionPreference(body.brollRegionPreference);
    const brollVisualStyle = normalizeBrollVisualStyle(body.brollVisualStyle);
    const sceneContentPolicy = sceneContentPolicyFromPreference(
      body.sceneContentPolicy ?? brollRegionPreference,
    );
    const kieModel = stockSource && !useHeroRunpodImage ? str(body.kieModel, 60) : undefined;
    // Mix-preset weights (D5.1): only well-formed {video,photo,ai} ints 0–9 are stored;
    // fetch-stock re-validates + gates them behind MANAGED_KIE authoritatively.
    if (requestedSource === "auto-mix" && autoMixRequestsAi && !isAdmin && maxAiImages === null) {
      return NextResponse.json({
        error: "render_receipt_required",
        message: "กรุณาตรวจและยืนยันใบรับงานก่อนเริ่มสร้างภาพ AutoMix",
      }, { status: 400 });
    }
    const templateId = isActiveStylePackId(body.templateId) ? body.templateId : undefined;
    const brandLibraryAccess = decideBrandLibraryAccess(user);
    if (templateId && projectId && brandLibraryAccess.canUse) {
      await syncTemplateStylePackLookForRender({
        userId: user.id,
        projectId,
        templateId,
        admission: pinAdmissionFromDecision(brandVisualAccess),
      });
    }
    const requestedContentPreflightId = str(body.contentPreflightId, 120);
    const requestedNarrativeSourceKind: NarrativeSourceKind | undefined = body.narrativeSourceKind === "ai-script"
      || body.narrativeSourceKind === "creator-script"
      ? body.narrativeSourceKind
      : undefined;
    const prepareProjectVisualSnapshot = async () => uploadMode
      ? prepareUploadProjectVisualSnapshot({ userId: user.id, projectId: projectId! })
      : requestedContentPreflightId
        ? prepareProjectVisualPin({
            userId: user.id,
            projectId: projectId!,
            preflightId: requestedContentPreflightId,
            // Script-mode callers may originate from either authored or AI-assisted
            // input. Both kinds hash the same normalized text independently; accept
            // only an analysis of this request's narrative, never merely the newest
            // analysis another tab happened to create.
            sourceHashes: (requestedNarrativeSourceKind
              ? [requestedNarrativeSourceKind]
              : (["ai-script", "creator-script"] as const))
              .map((kind) => contentPreflightSourceHash(kind, script, {
                ...(targetClipCount ? { windowCount: targetClipCount } : {}),
                sceneContentPolicy,
              })),
          })
        : prepareProjectVisualSnapshotAwaitingPreflight({
            userId: user.id,
            projectId: projectId!,
            narrativeSourceKind: requestedNarrativeSourceKind ?? "creator-script",
          });
    // ADR 0059 + amendment (wave 1b D1): pinning is a LIBRARY action, so a
    // pinned project must carry its visual context into the job for EVERY plan —
    // the pack's stock mood, subtitle preset, pacing and music are all read off
    // `projectVisualContextJson`. Only the IMAGE decision below still decides
    // whether the job also gets an acceptance envelope.
    const snapshotForLibraryPin = Boolean(
      !brandVisualRenderAccess
      && brandLibraryAccess.canUse
      && projectId
      // The First-Clip Path already snapshots below, and its auto-spine pins
      // every project it touches — routing it through here instead would change
      // the sample clip's behaviour for no gain, so it keeps its own branch.
      // A Create page project skipped the auto-spine and still has the look
      // of its example, so it is read here like on any later clip.
      && (!onFirstClipPath || startedFromCreate)
      // M-5: fail open like every other read in this seam (ADR 0023) — a
      // project that vanished between ownership checks must not turn this
      // Boolean(...) into an unhandled ProjectLookError("NOT_FOUND").
      && await projectHasPersistedVisualPin({ userId: user.id, projectId }).catch((error) => {
        if (error instanceof ProjectLookError) return false;
        throw error;
      }),
    );
    const projectVisualPin = brandVisualRenderAccess
      ? await prepareProjectVisualSnapshot()
      : snapshotForLibraryPin
        // ADR 0023 fail-open: an unadmitted pin renders with stock, never an
        // error. If its context cannot be prepared (no analysis yet, an
        // incomplete preflight, the treatment emergency stop) the clip still
        // renders — it only loses the pack's styling for this run.
        ? await prepareProjectVisualSnapshot().catch(async (error) => {
            if (!(error instanceof ProjectLookError)) throw error;
            if (uploadMode || !requestedContentPreflightId) return null;
            return prepareProjectVisualSnapshotAwaitingPreflight({
              userId: user.id,
              projectId: projectId!,
              narrativeSourceKind: requestedNarrativeSourceKind ?? "creator-script",
            }).catch((fallbackError) => {
              if (fallbackError instanceof ProjectLookError) return null;
              throw fallbackError;
            });
          })
        : (onFirstClipPath && projectId && !uploadMode)
          ? await prepareProjectVisualSnapshotAwaitingPreflight({
              userId: user.id,
              projectId,
              narrativeSourceKind: requestedNarrativeSourceKind ?? "creator-script",
            })
          : null;
    // `prepareBrandVisualJobAcceptance` throws on a refused decision, and
    // `fetch-stock` treats a missing envelope as "no managed image" — so an
    // unadmitted pin gets a snapshot and NO envelope, which is exactly the
    // stock-only render ADR 0023 asks for.
    const brandVisualAcceptanceJson = projectVisualPin && projectId && brandVisualRenderAccess
      ? await prepareBrandVisualJobAcceptance({
          userId: user.id,
          projectId,
          projectVisualPin,
          access: brandVisualRenderAccess,
        })
      : null;

    // Pexels VALIDITY preflight (Task 7, 2026-07-16 stability audit): 20/59 weekly
    // VideoJob failures were BYOK keys that exist but don't work (ElevenLabs missing
    // the text_to_speech scope — pushed onto preflightChecks above — and an invalid
    // Pexels key) — the presence guards above only check existence, so these jobs were
    // accepted and failed mid-pipeline with a raw JSON dump as the only user-facing
    // message. Fail-open (@/lib/key-preflight): a network hiccup or slow provider
    // never blocks a legitimate job, only a confirmed 401/403.
    // Gated on the RESOLVED stockSource (must run after it's parsed above):
    //  - kie-image never touches Pexels/Pixabay at all.
    //  - auto-mix only touches them when the "video" bucket is enabled (default on;
    //    off only if the caller explicitly excluded it via autoMixProviders).
    // Every configured provider is checked. A confirmed-bad provider is excluded from
    // this job when another provider remains; known-bad keys can therefore never become a
    // late stock-stage failure, while a valid backup still lets the job proceed.
    const stockVideoMayBeUsed = stockVideoProvidersMayBeUsed({ stockSource: requestedSource, autoMixProviders });
    let stockProviders: StockProvider[] | undefined;
    // Only the caller's OWN keys are preflighted. On the managed path there is
    // nothing of the user's to validate, and publishing the resulting EMPTY
    // `stockProviders` allowlist downstream would disable both providers in
    // fetch-stock. Flag off this condition is unreachable (the 400 above fires
    // first), so BYOK behaviour is unchanged.
    const stockPreflightPromise = stockVideoMayBeUsed && (user.pexelsKey || user.pixabayKey)
      ? preflightStockProviders({
          pexelsKey: user.pexelsKey ? decryptKey(user.pexelsKey) : null,
          pixabayKey: user.pixabayKey ? decryptKey(user.pixabayKey) : null,
        })
      : null;
    if (preflightChecks.length) {
      const blocks = (await Promise.all(preflightChecks)).filter((b): b is PreflightBlock => b !== null);
      if (blocks[0]) {
        return NextResponse.json({ error: "invalid_key", missingKey: blocks[0].key, message: blocks[0].message }, { status: 400 });
      }
    }
    if (stockPreflightPromise) {
      const stockPreflight = await stockPreflightPromise;
      if (stockPreflight.block) {
        return NextResponse.json({ error: "invalid_key", missingKey: stockPreflight.block.key, message: stockPreflight.block.message }, { status: 400 });
      }
      stockProviders = stockPreflight.providers;
    }

    const subtitleMode = typeof body.subtitleMode === "string" && SUB_MODES.has(body.subtitleMode) ? body.subtitleMode : undefined;
    const subtitlePosition = typeof body.subtitlePosition === "string" && SUB_POSITIONS.has(body.subtitlePosition) ? body.subtitlePosition : undefined;
    const subtitlePreset = projectId && !hasStoryBgVideos
      ? normalizeSubtitleStylePresetConfig(body.subtitlePreset)
      : null;
    const subtitle = subtitlePreset ? resolveMcpSubtitleDesign({
      subtitleMode: subtitleMode as McpSubtitleStyleArgs["subtitleMode"],
      subtitlePosition: subtitlePosition as McpSubtitleStyleArgs["subtitlePosition"],
    }, subtitlePreset) : null;
    const bgmFile = str(body.bgmFile, 300);
    const templateSnapshot = templateId ? stylePackSnapshotOf(stylePack(templateId)) : undefined;
    const motionThemeId = isMotionThemeId(body.motionThemeId) ? body.motionThemeId : undefined;
    const motionMascot = isMotionMascotId(body.motionMascot) ? body.motionMascot : undefined;
    const styleCommunityWindowOverrides = normalizeStyleCommunityWindowOverrides(
      body.styleCommunityWindowOverrides,
    );
    const dualTikTokExport = body.dualTikTokExport === true ? true : undefined;
    // Validate ownership of any Story Director pre-planned footage (`storyBgVideos`)
    let verifiedStoryBgVideos: Record<string, unknown>[] | undefined;
    if (!uploadMode && Array.isArray(body.storyBgVideos) && body.storyBgVideos.length > 0) {
      const candidateSegs = body.storyBgVideos.slice(0, 48).filter(
        (v): v is Record<string, unknown> => Boolean(v && typeof v === "object" && typeof (v as { src?: unknown }).src === "string"),
      );
      if (candidateSegs.some(v => v.movement !== undefined || v.movementStart !== undefined || v.movementEnd !== undefined)) {
        return NextResponse.json({ error: "invalid_edits" }, { status: 400 });
      }
      const uniqueSrcs = [...new Set(candidateSegs.map((v) => String(v.src).trim()).filter(Boolean))];
      if (uniqueSrcs.length > 0) {
        const owned = await prisma.mediaImport.findMany({
          where: { userId: user.id, status: "ready", resultSrc: { in: uniqueSrcs } },
          select: { resultSrc: true },
        });
        const ownedSet = new Set(owned.map((r) => r.resultSrc ?? ""));
        const allowed = candidateSegs.filter((v) => ownedSet.has(String(v.src).trim()));
        if (allowed.length > 0) verifiedStoryBgVideos = allowed;
      }
    }
    if (storyRealMomentsMode && !verifiedStoryBgVideos) {
      return NextResponse.json(
        { error: "invalid_story_footage", message: "ไม่พบฟุตเทจพร้อมใช้งานสำหรับโหมดผู้กำกับฟุตเทจ กรุณาอัปโหลดใหม่" },
        { status: 400 },
      );
    }
    const storyMomentCaptions: StoryMomentCaption[] | undefined =
      verifiedStoryBgVideos && Array.isArray(body.storyMomentCaptions) && body.storyMomentCaptions.length > 0
        ? body.storyMomentCaptions
            .slice(0, 48)
            .flatMap((c): StoryMomentCaption[] => {
              if (!c || typeof c !== "object") return [];
              const item = c as { text?: unknown; startMs?: unknown; endMs?: unknown; tag?: unknown };
              const text = typeof item.text === "string" ? item.text.trim().slice(0, 200) : "";
              const startMs = Number(item.startMs);
              const endMs = Number(item.endMs);
              if (!text || !Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) return [];
              const tag = item.tag === "hook" || item.tag === "body" || item.tag === "cta" ? item.tag : undefined;
              return [{ text, startMs: Math.max(0, Math.round(startMs)), endMs: Math.round(endMs), ...(tag ? { tag } : {}) }];
            })
        : undefined;
    const rawStoryOverlays = Array.isArray(body.storyOverlays) && body.storyOverlays.length > 0
      ? body.storyOverlays.slice(0, 24)
      : undefined;
    const sfxMode = isSfxMode(body.sfxMode)
      ? body.sfxMode
      : ((motionThemeId || verifiedStoryBgVideos) ? "subtle" : undefined);
    const brollTransition = isBrollTransition(body.brollTransition) ? body.brollTransition : undefined;

    try {
      const job = await createVideoJob(
        user.id,
        {
          script: uploadMode ? "" : script,
          ...(uploadMode
            ? {
                mode: "upload",
                clipUrl,
                ...(clipUrls ? { clipUrls } : {}),
                ...(presenterFit ? { presenterFit } : {}),
              }
            : {}),
          previewMode: true,
          look: CURRENT_LOOK,
          ...(voiceProvider ? { voiceProvider } : {}),
          ...(voiceId ? { voiceId } : {}),
          ...(geminiVoiceName ? { geminiVoiceName } : {}),
          ...(geminiVoiceStyle !== "neutral" ? { geminiVoiceStyle } : {}),
          ...(omniVoiceId ? { omniVoiceId } : {}),
          ...(voiceBackend ? { voiceBackend } : {}),
          ...(avatar.kind === "ok" && avatarLayout && !storyRealMomentsMode
            ? { avatarMode: avatar.avatarMode, avatarId: avatar.avatarId, avatarEngine: avatar.avatarEngine, avatarIntroSecs: avatar.introSecs, avatarTailSecs: avatar.tailSecs,
                avatarScale: avatarLayout.scale, avatarOffsetX: avatarLayout.offsetX, avatarOffsetY: avatarLayout.offsetY }
            : {}),
          ...(bgmFile ? { bgmFile, bgmVolume: num(body.bgmVolume, 0, 1) } : {}),
          ...(verifiedStoryBgVideos
            ? {
                stockSource: "none",
                storyBgVideos: verifiedStoryBgVideos,
                ...(storyVoiceMode ? { storyVoiceMode } : {}),
                ...(storyMomentCaptions?.length ? { storyMomentCaptions } : {}),
              }
            : motionThemeId
              ? { stockSource: "none", motionThemeId }
              : stockSource
                ? { stockSource }
                : {}),
          ...(rawStoryOverlays ? { storyOverlays: rawStoryOverlays } : {}),
          ...(dualTikTokExport ? { dualTikTokExport: true } : {}),
          ...(motionMascot ? { motionMascot } : {}),
          ...(styleCommunityWindowOverrides ? { styleCommunityWindowOverrides } : {}),
          ...(targetClipCount ? { targetClipCount: Math.round(targetClipCount) } : {}),
          ...(brollRegionPreference ? { brollRegionPreference } : {}),
          ...(brollVisualStyle ? { brollVisualStyle } : {}),
          sceneContentPolicy,
          ...(requestedNarrativeSourceKind ? { narrativeSourceKind: requestedNarrativeSourceKind } : {}),
          ...(kieModel ? { kieModel } : {}),
          ...(useHeroRunpodImage ? { imageEngine: "runpod", imageModel: resolveHeroImageModelId() } : {}),
          ...(autoMixProviders?.length ? { autoMixProviders } : {}),
          ...(autoMixWeights ? { autoMixWeights } : {}),
          ...(maxAiImages !== null ? { maxAiImages } : {}),
          ...(typeof body.allowMotionBeats === "boolean" ? { allowMotionBeats: body.allowMotionBeats } : {}),
          ...(stockProviders?.length ? { stockProviders } : {}),
          ...(subtitleMode ? { subtitleMode } : {}),
          ...(subtitlePosition ? { subtitlePosition } : {}),
          ...(subtitle ? { subtitleDesign: subtitle.design, subtitleCardLen: subtitle.cardLen } : {}),
          ...(ttsSpeed !== undefined ? { ttsSpeed } : {}),
          ...(targetDurationSec !== undefined ? { targetDurationSec } : {}),
          ...(tighten !== undefined ? { tighten } : {}),
          ...(tightenMaxGapMs !== undefined ? { tightenMaxGapMs } : {}),
          ...(tightenSpeed !== undefined ? { tightenSpeed } : {}),
          ...(punchZoom !== undefined ? { punchZoom } : {}),
          ...(templateId ? { templateId } : {}),
          ...(templateSnapshot ? { templateSnapshot } : {}),
          ...(sfxMode ? { sfxMode } : {}),
          ...(brollTransition ? { brollTransition } : {}),
        },
        idempotencyKey,
        {
          projectId,
          idempotencyFingerprint,
          projectVisualPin,
          brandVisualAcceptanceJson,
          ...(process.env.MINUTE_QUOTA === "1" && process.env.CREDITS_LIVE === "1"
            ? {
                funding: {
                  meteredMinutes,
                  creditsLive: process.env.CREDITS_LIVE === "1",
                },
              }
            : {}),
        },
      );
      if (projectId) {
        await prisma.editorProject.updateMany({
          where: { id: projectId, userId: user.id },
          data: { activeJobId: job.id, status: "rendering", lastOpenedAt: new Date() },
        });
      }
      return NextResponse.json({
        jobId: job.id,
        status: "queued",
        idempotencyKey,
        idempotencyFingerprint,
        ...((legacyClient || heygenWarning)
          ? {
              warning: [legacyClient ? LEGACY_CLIENT_WARNING : null, heygenWarning]
                .filter((value): value is string => !!value)
                .join(" "),
            }
          : {}),
        ...(legacyClient ? { legacyClient: true, reloadRecommended: true } : {}),
      });
    } catch (e) {
      if ((e as { code?: string })?.code === "P2002") {
        return (await replayIdempotentVideoJob(user.id, idempotencyKey, idempotencyFingerprint, legacyClient))
          ?? NextResponse.json(
            { error: "idempotency_conflict", message: "idempotencyKey นี้ถูกใช้แล้ว" },
            { status: 409 },
          );
      }
      throw e;
    }
  } catch (err) {
    if (err instanceof BrandAssetError) {
      return NextResponse.json(
        { error: err.code, message: err.message },
        { status: err.status },
      );
    }
    if (err instanceof BrandProfileLibraryError) {
      return NextResponse.json({ error: err.code, message: err.message }, { status: 400 });
    }
    if (err instanceof ProjectLookError) {
      const status = err.code === "NOT_FOUND" ? 404
        : err.code === "PREFLIGHT_REQUIRED" ? 409
          : 422;
      return NextResponse.json({ error: err.code, message: err.message }, { status });
    }
    if (err instanceof RenderDeployDrainError) {
      return NextResponse.json(
        { error: "render_maintenance", retryable: true, message: RENDER_MAINTENANCE_CUSTOMER_MESSAGE },
        { status: 503 },
      );
    }
    if (err instanceof VideoJobFundingError) {
      return NextResponse.json(
        {
          error: QUOTA_EXCEEDED_CODE,
          message: err.message,
          userAction: quotaUpgradeUserAction(creditsLiveNow()),
          remainingMinutes: err.remainingMinutes,
          canBuyCredits: creditsLiveNow(),
        },
        { status: 403 },
      );
    }
    if ((err as { code?: string })?.code === "project_not_found") {
      return NextResponse.json({ error: "project_not_found" }, { status: 404 });
    }
    if ((err as { code?: string })?.code === "stale_export_source") {
      return NextResponse.json(
        {
          error: "stale_export_source",
          message: "โปรเจกต์มีวิดีโอเวอร์ชันใหม่กว่า — กรุณากลับไปใช้เวอร์ชันล่าสุดแล้วส่งออกอีกครั้ง",
        },
        { status: 409 },
      );
    }
    console.error("[api/videos/jobs] error:", err);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}
