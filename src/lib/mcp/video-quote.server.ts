import "server-only";
import type { McpVideoQuote, User } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { getBalance, getReservedCredits } from "@/lib/credits";
import { minutesFromSeconds } from "@/lib/minute-round";
import { resolveHeroAiImageAccess, isInternalAiBetaEnabledFor } from "@/lib/internal-ai-access";
import { resolveEffectiveEntitlement } from "@/lib/entitlements";
import { validateMcpStarterTrialQuoteInput } from "@/lib/mcp/starter-trial";
import { getStarterAiImageAllowanceStatus } from "@/lib/starter-ai-image-allowance.server";
import { estimateClipSecV2 } from "@/app/(dashboard)/video-editor/_v2/estimate";
import { estimatePacedDurationSeconds } from "@/lib/tts-pace";
import { estimatedDurationPlanWarning } from "@/lib/render-plan-preflight";
import { resolveTightenOptions } from "@/lib/presenter-tighten";
import { computeStitchedDurationMs } from "@/lib/presenter-stitch";
import { prepareVideoJobInputSchema, type PrepareVideoJobInput } from "./create-video-input";
import { parseClipJobArgs } from "./clip-video-job";
import { resolveAvatarRequest } from "./avatar-steps";
import { getAvatarPreset, resolveAvatarLayout } from "@/lib/avatar-preset";
import { resolveMcpBrandSubtitleStyle, listActiveBrandProfilesForMcp, type McpBrandSubtitleLookup } from "@/lib/brand-profile-library.server";
import { isPaid } from "@/lib/plan-limits";
import { TEMPLATE_TTS_SPEED_BY_PACING, TEMPLATE_VOICE_STYLE_BY_ID } from "@/lib/video-template-apply";
import { isSmartViralDefaultsEnabled, resolveSmartDefaultV2Sub } from "@/app/(dashboard)/video-editor/_v2/subtitle-style";
import { statCardSubtitlePreset } from "@/lib/style-community.server";
import { resolveMcpSubtitleDesign } from "./orchestrator-steps";
import {
  buildProjectVisualPinFromLookSnapshot,
  resolveMcpStyleForQuote,
  type ResolvedMcpAppliedStyleMeta,
  type ResolvedMcpStyleForQuote,
} from "./style-community-job.server";
import { directTemplateTitle, normalizeHeadlineHook, resolveInitialHeadlineHookFromJobInput, scriptHeadline, SMART_DEFAULT_HEADLINE_DURATION_MS, titleInLook } from "@/lib/headline-hook";
import { CURRENT_LOOK } from "@/lib/look";
import { resolveGeminiVoiceStyle } from "@/lib/gemini-voice-styles";
import { resolveGeminiVoiceId } from "@/lib/gemini-voices";
import { resolveBgm, resolveMusicMoodTrack, isNoneInput } from "./bgm-resolve";
import { isActiveStylePackId, stylePack, stylePackSubtitlePreset } from "@/lib/style-pack-catalog";
import { stylePackSnapshotOf } from "@/lib/style-pack-snapshot";
import { elevenLabsSpeechModel } from "@/lib/elevenlabs-model";
import { mcpBrollJobFields } from "./broll-source";
import { withVideoJobSqliteRetry } from "./video-job";
import type { SubtitleStylePresetConfig } from "@/lib/editor-style-preset-contract";
import { isMotionMascotId, isMotionThemeId, type MotionMascotId, type MotionThemeId } from "@/lib/motion-broll-catalog";
import { keepNumbers } from "@/lib/numbered-points";
import { analyzeUploadedFootageItems } from "@/lib/story-director-analyzer.server";
import {
  buildStoryDirectorPlan,
  buildStoryDirectorPlanFromVisionSelection,
  isStoryVoiceMode,
  type StoryDirectorPlan,
  type StoryVoiceMode,
  type VisionDirectorSelection,
} from "@/lib/story-director-planner";
import type { createMcpVideoJob } from "./chain-export";
type VideoJobInput = Parameters<typeof createMcpVideoJob>[1];
import {
  QUOTE_TTL_MS, buildQuoteReceipt, currentQuotePricing, normalizeQuoteInput, quoteFailure,
  quoteHash, quoteStatus, stableQuoteJson, quoteAccountDefaultsRefusal, type VideoQuoteReply, type VideoQuoteView,
  type QuoteReceipt, type QuoteFailure, type QuoteSource,
} from "./video-quote";

export type QuoteExecution = {
  jobInput: VideoJobInput;
  exportMode: "auto" | "hold";
  presenterImportId: string | null;
  presenterImportIds?: string[];
  musicTitle?: string | null;
  appliedStyle?: ResolvedMcpAppliedStyleMeta;
};
function publicOrigin() {
  return process.env.MCP_PUBLIC_ORIGIN?.trim() || process.env.NEXT_PUBLIC_APP_URL?.trim() || "https://studio.heroaiengine.com";
}
function view(row: McpVideoQuote, editorUrl?: string | null): VideoQuoteView {
  const status = quoteStatus(row);
  return {
    ...JSON.parse(row.receiptJson) as QuoteReceipt,
    quoteId: row.id, status, expiresAt: row.expiresAt.toISOString(), approvedAt: row.approvedAt?.toISOString() ?? null,
    rootJobId: row.rootJobId,
    ...(editorUrl ? { editorUrl } : {}),
    confirmationUrl: new URL(`/mcp/confirm/${encodeURIComponent(row.id)}`, publicOrigin()).toString(),
    // A root draft is approved by create_video_job({quoteId}) itself (HERO-85); only an incremental
    // (parentQuoteId) draft for a held job still needs the owner to approve it in the browser.
    next: status === "draft" && !row.parentQuoteId ? "สรุปใบประเมินวงเงินนี้ให้ผู้ใช้ เมื่อผู้ใช้ตกลงในแชทแล้วให้เรียก create_video_job({quoteId}) ได้ทันที ไม่ต้องเปิด confirmationUrl ในเบราว์เซอร์ (confirmationUrl ใช้เฉพาะเมื่อผู้ใช้อยากตรวจในเว็บเอง)"
      : status === "draft" ? "ส่ง confirmationUrl ให้เจ้าของบัญชีเปิดและยืนยันใน Studio (ต้องแสดงลิงก์ confirmationUrl ให้ผู้ใช้คลิกเปิดในเบราว์เซอร์เพื่อกดปุ่มเริ่มงาน การพิมพ์ตอบตกลงในแชทเริ่มงานไม่ได้) แล้วเรียก get_video_quote หรือ create_video_job"
      : status === "approved" ? "เรียก create_video_job ด้วย quoteId นี้ โดยใช้ข้อมูลงานเดิม"
      : status === "consumed" ? "เรียก get_video_status ด้วย rootJobId — อย่าสร้างงานซ้ำ"
      : row.parentQuoteId ? `เรียก prepare_video_job พร้อม resumeJobId: ${row.rootJobId} เพื่อยืนยันงานที่บันทึกไว้` : "เรียก prepare_video_job เพื่อเริ่มใบยืนยันใหม่",
  };
}
const notFound = () => quoteFailure("quote_not_found", "ไม่พบใบยืนยันนี้", "ใช้ quoteId ของบัญชีนี้ หรือเรียก prepare_video_job ใหม่");
const importRequired = () => quoteFailure("presenter_import_required", "ยังไม่ทราบความยาวคลิปจริง จึงยังยืนยันค่าใช้จ่ายไม่ได้", "ใช้ create_upload_url(kind: presenter) แล้ว PUT คลิป รอให้นำเข้าสำเร็จ จากนั้นเรียก prepare_video_job พร้อม clipUploadId ของบัญชีนี้");

/** Local estimation and shared entitlement/balance reads (which may materialize existing
 * allowance/expiry bookkeeping). Never imports media, creates a VideoJob,
 * calls a provider, or reserves funding. Quota snapshots deliberately do not sync grants;
 * consumption must refresh entitlement/usage and funding before starting. */
export async function prepareVideoQuote(
  user: User,
  raw: PrepareVideoJobInput,
  opts?: { toolName?: string },
): Promise<VideoQuoteReply> {
  const parsed = prepareVideoJobInputSchema.safeParse(raw);
  if (!parsed.success) return quoteFailure("invalid_input", "ข้อมูลงานไม่ถูกต้อง", "ตรวจชนิดและช่วงค่าตาม schema ของ prepare_video_job");
  if (user.suspended) return quoteFailure("account_suspended", "บัญชีนี้ยังสร้างงานไม่ได้", "ติดต่อฝ่ายช่วยเหลือใน Studio");
  if (parsed.data.resumeJobId) {
    const { renewBudgetQuote } = await import("./video-budget-checkpoint");
    const renewed = await renewBudgetQuote(user.id, parsed.data.resumeJobId);
    return renewed ? getVideoQuote(user.id, renewed) : quoteFailure("resume_unavailable", "ยังไม่มีงานพร้อมขอยืนยันเพิ่มเติม", "เรียก get_video_status ของงานเดิมเพื่อตรวจสถานะ");
  }
  const input = normalizeQuoteInput(parsed.data);
  const clip = parseClipJobArgs(input);
  if (!clip.ok) return clip.failure;
  let storyPlan: StoryDirectorPlan | null = null;
  if (Array.isArray(input.storyUploadIds) && input.storyUploadIds.length > 0) {
    if (clip.clip) {
      return quoteFailure(
        "invalid_input",
        "ใช้ storyUploadIds ร่วมกับ clipUrl/clipUploadId พร้อมกันไม่ได้",
        "เลือกส่ง storyUploadIds สำหรับโหมดผู้กำกับฟุตเทจ หรือส่ง clipUploadId สำหรับโหมดคลิปพิธีกรอย่างใดอย่างหนึ่ง",
      );
    }
    const cleanStoryIds = input.storyUploadIds.map((s) => s.trim()).filter(Boolean);
    const rows = await prisma.mediaImport.findMany({
      where: { userId: user.id, id: { in: cleanStoryIds } },
      select: { id: true, status: true, purpose: true, resultSrc: true, durationMs: true },
    });
    const byId = new Map(rows.map((r) => [r.id, r]));
    for (const sid of cleanStoryIds) {
      const row = byId.get(sid);
      if (!row || row.status !== "ready" || !row.resultSrc) {
        return quoteFailure(
          "story_import_required",
          "ไฟล์ฟุตเทจใน storyUploadIds ยังไม่พร้อมหรือไม่ใช่ของบัญชีนี้",
          "อัปโหลดไฟล์ผ่าน create_upload_url (kind: video หรือ image) ให้พร้อมก่อน แล้วเรียก prepare_video_job / create_video_job ใหม่",
        );
      }
    }
    const analyzed = await analyzeUploadedFootageItems(
      cleanStoryIds.map((sid, idx) => {
        const r = byId.get(sid)!;
        return {
          id: r.id,
          src: r.resultSrc!,
          filename: `ช็อต ${idx + 1}`,
          stillImage: r.purpose === "broll_image",
          durationSec: r.durationMs ? r.durationMs / 1000 : 5,
        };
      }),
    );
    const resolvedStoryVoiceMode: StoryVoiceMode = isStoryVoiceMode(input.storyVoiceMode)
      ? input.storyVoiceMode
      : input.storyEdlJson
        ? "real-moments"
        : "tts";
    if (typeof input.storyEdlJson === "string" && input.storyEdlJson.trim()) {
      let parsedSelection: VisionDirectorSelection | null = null;
      try {
        parsedSelection = JSON.parse(input.storyEdlJson) as VisionDirectorSelection;
      } catch {
        return quoteFailure(
          "invalid_input",
          "storyEdlJson ไม่ใช่ JSON ที่ถูกต้อง",
          "ส่ง storyEdlJson เป็น JSON object ที่มี shots: [{ clipIndex, inSec, outSec, ... }]",
        );
      }
      if (!parsedSelection || !Array.isArray(parsedSelection.shots) || parsedSelection.shots.length === 0) {
        return quoteFailure(
          "invalid_input",
          "storyEdlJson ต้องมีรายการ shots อย่างน้อย 1 ช็อต",
          "ตรวจผลจาก inspect_footage_pack แล้วระบุ shots: [{ clipIndex, inSec, outSec, captionText }] ใน storyEdlJson",
        );
      }
      storyPlan = buildStoryDirectorPlanFromVisionSelection({
        brief: input.storyBrief ?? input.title ?? input.script ?? "",
        templateId: input.templateId ?? null,
        voiceMode: resolvedStoryVoiceMode,
        clips: analyzed,
        selection: parsedSelection,
        targetDurationSec: input.targetDurationSec,
      });
    } else {
      storyPlan = buildStoryDirectorPlan({
        brief: input.storyBrief ?? input.title ?? input.script ?? "",
        templateId: input.templateId ?? null,
        voiceMode: resolvedStoryVoiceMode,
        clips: analyzed,
        targetDurationSec: input.targetDurationSec,
        authoredScriptLines: input.script?.trim()
          ? input.script.split(/\n+/).map((l) => l.trim()).filter(Boolean)
          : null,
        authoredHeadline: input.headlineHook ?? input.visualHook ?? null,
        authoredSubheadline: input.headlineHookSubtext ?? null,
      });
    }
    if (!input.script?.trim() && storyPlan.voiceMode === "tts") {
      input.script = storyPlan.script;
    }
    if (!input.templateId) {
      input.templateId = storyPlan.templateId;
    }
  }
  const storyRealMomentsSec = storyPlan?.voiceMode === "real-moments"
    ? Math.max(
        2,
        Math.round(
          storyPlan.bgVideos.reduce((mx, v) => Math.max(mx, Number(v.end) || 0), 0) * 100,
        ) / 100,
      )
    : 0;
  let durationSeconds = storyRealMomentsSec > 0
    ? storyRealMomentsSec
    : estimateClipSecV2(input.script ?? "");
  let quoteWarnings: string[] = [];
  let presenter: { id: string; resultSrc: string | null; durationMs: number | null } | null = null;
  const presenters: Array<{ id: string; resultSrc: string | null; durationMs: number | null }> = [];
  if (clip.clip) {
    if (clip.clip.source.kind !== "upload") return importRequired();
    const uploadIds =
      clip.clip.source.ids && clip.clip.source.ids.length > 1
        ? clip.clip.source.ids
        : [clip.clip.source.id];
    for (const uploadId of uploadIds) {
      const row = await prisma.mediaImport.findFirst({
        where: { id: uploadId, userId: user.id, purpose: "presenter", status: "ready" },
        select: { id: true, resultSrc: true, durationMs: true },
      });
      if (!row?.resultSrc || !row.durationMs || !Number.isFinite(row.durationMs) || row.durationMs <= 0) {
        return importRequired();
      }
      presenters.push(row);
    }
    presenter = presenters[0] ?? null;
    const stitchedPlan = computeStitchedDurationMs(presenters.map((p) => p.durationMs!));
    const tightenResolved = resolveTightenOptions(input);
    durationSeconds = tightenResolved.enabled
      ? Math.max(1, Math.round(((stitchedPlan.totalDurationMs / 1000) / tightenResolved.speed) * 100) / 100)
      : stitchedPlan.totalDurationMs / 1000;
  }
  if (!(durationSeconds > 0) || !Number.isFinite(durationSeconds)) return quoteFailure("invalid_input", "ไม่พบเนื้อหาที่ใช้สร้างวิดีโอ", "ส่ง script ที่มีคำพูด หรือคลิปพิธีกรที่นำเข้าสำเร็จแล้ว");
  const quoteNow = new Date();
  const effectivePlan = (await resolveEffectiveEntitlement(user, quoteNow)).effectivePlan;
  const styleResolution = await resolveMcpStyleForQuote({
    user,
    effectivePlan,
    input,
    explicitBrollSource: parsed.data.brollSource !== undefined,
    hasPresenter: Boolean(presenter),
    hasStoryFootage: Boolean(storyPlan),
    now: quoteNow,
    toolName: opts?.toolName ?? "prepare_video_job",
  });
  if ("error" in styleResolution) return styleResolution;
  // A clip style can set the narration speed even when the caller omitted it.
  // Pace once before the duration gates and AutoMix estimate. Recorded media
  // already has a measured duration and gets no generated narration.
  const ttsSpeed = input.ttsSpeed ?? styleResolution.clipStyleTtsSpeed;
  if (!presenter && !storyRealMomentsSec && (ttsSpeed !== undefined || input.targetDurationSec !== undefined)) {
    const paced = estimatePacedDurationSeconds(durationSeconds, { ttsSpeed, targetDurationSec: input.targetDurationSec });
    durationSeconds = paced.durationSeconds;
    if (paced.warning) quoteWarnings.push(paced.warning);
  }
  // An avatar is a separate provider charge. Never silently opt in, or
  // quietly send a faceless job when the caller selected an avatar recipe.
  if (styleResolution.clipStyleDefaults?.useAvatar && !input.avatarMode && !presenter) {
    return quoteFailure(
      "invalid_input",
      "สไตล์นี้ต้องเลือกวิธีใช้อวตารก่อน",
      "ส่ง avatarMode เป็น bookend, bookend-both หรือ full พร้อมตั้งค่า HeyGen หรือเลือก none เพื่อทำคลิปแบบไม่ใช้อวตาร",
    );
  }
  if (styleResolution.clipStyleDefaults?.presentationMode === "real_person" && !presenter && !storyPlan) {
    return quoteFailure(
      "invalid_input",
      "สไตล์นี้ต้องใช้คลิปพูดหน้ากล้อง",
      "นำเข้าคลิปแล้วส่ง clipUploadId หรือเลือกสไตล์ที่ใช้สคริปต์พากย์ได้",
    );
  }
  if (styleResolution.warnings.length > 0) {
    quoteWarnings = [...quoteWarnings, ...styleResolution.warnings];
  }
  const effectiveBrollSource = styleResolution.derivedBrollSource ?? (input.brollSource ?? "stock");
  const starterTrialRefusal = await validateMcpStarterTrialQuoteInput(
    user,
    { ...input, brollSource: effectiveBrollSource },
    durationSeconds,
    quoteNow,
    opts?.toolName ?? "prepare_video_job",
  );
  if (starterTrialRefusal) return starterTrialRefusal;
  // Advisory only: the exact post-TTS gate decides. Presenter clips are exact and gated at import.
  const planLengthWarning = presenter ? null : estimatedDurationPlanWarning(durationSeconds, effectivePlan);
  if (planLengthWarning) quoteWarnings = [...quoteWarnings, `${planLengthWarning.message} — ${planLengthWarning.userAction}`];
  const execution = await resolveQuoteExecution(
    user,
    effectivePlan,
    input,
    presenters,
    parsed.data.brollSource !== undefined,
    storyPlan,
    styleResolution,
    effectiveBrollSource,
  );
  if ("error" in execution) return execution;
  const hasMotionTheme = Boolean(execution.jobInput.motionThemeId);
  const hasStoryFootage = Boolean(storyPlan);
  const source = effectiveBrollSource;
  const noAutomaticBroll = hasMotionTheme || hasStoryFootage || source === "external" || clip.clip?.cutawayLayout === "fillYourself";
  const usesImages = !noAutomaticBroll && (source === "hero-ai-image" || source === "automix");
  const access = usesImages ? await resolveHeroAiImageAccess(user) : null;
  if (access && !access.canUse) return quoteFailure("image_access_required", "บัญชียังไม่มีสิทธิ์สร้างภาพ Hero AI Image", "ตรวจสิทธิ์ทดลองหรือแผนใน Studio หรือให้ผู้ใช้เลือกแหล่งสื่ออื่นด้วยตนเอง");
  const trial = access?.mode === "trial" ? await getStarterAiImageAllowanceStatus(user.id) : null;
  const pricing = currentQuotePricing();
  const [balance, reserved, minuteQuota, pendingRender] = await Promise.all([
    getBalance(user.id), getReservedCredits(user.id),
    prisma.user.findUniqueOrThrow({ where: { id: user.id }, select: { minutesUsed: true, minutesLimit: true } }),
    prisma.videoJob.aggregate({ where: { userId: user.id, fundingState: "reserved" }, _sum: { fundedCreditsSpent: true } }),
  ]);
  // Without the minute meter, existing clip quota enforcement handles render usage.
  const remainingMinutes = pricing.minuteQuotaLive ? Math.max(0, Math.floor(minuteQuota.minutesLimit - minuteQuota.minutesUsed)) : minutesFromSeconds(durationSeconds);
  const voiceProvider = input.voiceProvider ?? (user.ttsProvider === "elevenlabs" ? "elevenlabs" : "gemini");
  const baseReceipt = buildQuoteReceipt({
    source, durationSeconds, exactDuration: Boolean(presenter || storyRealMomentsSec > 0), remainingMinutes,
    totalMinutes: pricing.minuteQuotaLive ? minuteQuota.minutesLimit : remainingMinutes,
    availableCredits: balance.total, reservedCredits: reserved + (pendingRender._sum.fundedCreditsSpent ?? 0),
    trialImageAllowance: trial ? { remaining: trial.remainingImages, limit: trial.limitImages } : null,
    hasAvatar: !presenter && Boolean(input.avatarMode && input.avatarMode !== "none"), avatarEngine: input.avatarEngine,
    voiceProvider: presenter || storyRealMomentsSec > 0 ? undefined : voiceProvider, noAutomaticBroll, pricing,
  });
  const receipt: QuoteReceipt = quoteWarnings.length > 0 ? { ...baseReceipt, warnings: quoteWarnings } : baseReceipt;
  // Bound unconsumed rows. The transaction prevents concurrent prepares bypassing the cap.
  const result = await withVideoJobSqliteRetry("prepare quote", () => prisma.$transaction(async (tx) => {
    const now = new Date();
    const active = await tx.mcpVideoQuote.count({ where: { userId: user.id, status: { in: ["draft", "approved"] }, expiresAt: { gt: now } } });
    if (active >= 20) return null;
    return tx.mcpVideoQuote.create({ data: {
      userId: user.id, inputJson: stableQuoteJson(input), inputHash: quoteHash(input),
      executionJson: stableQuoteJson(execution), executionHash: quoteHash(execution),
      pricingJson: stableQuoteJson(pricing), pricingHash: quoteHash(pricing), receiptJson: JSON.stringify(receipt),
      source, imageCountCeiling: receipt.imageCountCeiling, imageCreditCeiling: receipt.imageCreditCeiling,
      includedRenderMinutes: receipt.includedRenderMinutes, renderCreditCeiling: receipt.renderCreditCeiling,
      totalHeroCreditCeiling: receipt.totalHeroCreditCeiling, expiresAt: new Date(now.getTime() + QUOTE_TTL_MS),
    } });
  }));
  return result ? view(result) : quoteFailure("too_many_quotes", "มีใบยืนยันที่ยังใช้งานได้หลายรายการ", "ปฏิเสธใบยืนยันเก่าใน Studio หรือรอ 30 นาทีแล้วลองใหม่");
}

async function resolveQuoteExecution(
  user: User,
  effectivePlan: string,
  input: ReturnType<typeof normalizeQuoteInput>,
  presenters: Array<{ id: string; resultSrc: string | null }>,
  explicitBrollSource = false,
  storyPlan: StoryDirectorPlan | null = null,
  styleResolution: ResolvedMcpStyleForQuote = { warnings: [] },
  resolvedBrollSource?: QuoteSource,
): Promise<QuoteExecution | QuoteFailure> {
  const presenter = presenters[0] ?? null;
  const avatar = resolveAvatarRequest(input, user);
  if (avatar.kind === "error") return quoteFailure(avatar.payload.error, avatar.payload.message);
  let brandLookup: Extract<McpBrandSubtitleLookup, { found: true }> | null = null;
  let brandStyle: SubtitleStylePresetConfig | null = null;
  let brandMotionThemeId: MotionThemeId | undefined;
  let brandMotionMascot: MotionMascotId | undefined;
  let brandPalette: string[] | undefined;
  let brandId = input.brandProfileId;
  if (!brandId) {
    const brands = await listActiveBrandProfilesForMcp(user.id);
    if (brands.length === 1) brandId = brands[0].brandProfileId;
  }
  if (brandId) {
    const lookup = await resolveMcpBrandSubtitleStyle(user.id, brandId);
    if (!lookup.found) return quoteFailure("brand_not_found", "ไม่พบแบรนด์นี้ หรือยังใช้ไม่ได้");
    brandLookup = lookup;
    brandStyle = lookup.style ?? null;
    if (isMotionThemeId(lookup.motionThemeId)) brandMotionThemeId = lookup.motionThemeId;
    if (isMotionMascotId(lookup.motionMascot)) brandMotionMascot = lookup.motionMascot;
    if (Array.isArray(lookup.palette) && lookup.palette.length > 0) brandPalette = lookup.palette;
  }
  const clipDefaults = styleResolution.clipStyleDefaults;
  const effectiveTemplateId = input.templateId && isActiveStylePackId(input.templateId)
    ? input.templateId
    : (clipDefaults?.stylePackId && isActiveStylePackId(clipDefaults.stylePackId)
      ? clipDefaults.stylePackId
      : (brandLookup?.stylePackId && isActiveStylePackId(brandLookup.stylePackId) ? brandLookup.stylePackId : null));
  const templatePack = effectiveTemplateId ? stylePack(effectiveTemplateId) : null;
  const templateSnapshot = templatePack ? stylePackSnapshotOf(templatePack) : null;
  const brandVd = brandLookup?.videoDefaults;
  // Explicit brollSource overrides default Motion themes unless motionThemeId was explicitly requested.
  const resolvedMotionThemeId = isMotionThemeId(input.motionThemeId)
    ? input.motionThemeId
    : (explicitBrollSource && resolvedBrollSource !== "external"
      ? undefined
      : (clipDefaults ? clipDefaults.motionThemeId : styleResolution.starterMotionThemeId ?? brandMotionThemeId));
  const resolvedMotionMascot = isMotionMascotId(input.motionMascot)
    ? input.motionMascot
    : brandMotionMascot;
  // Only standalone cards/hooks start with the editor's fresh-project defaults.
  // Explicit MCP subtitle fields still merge last in resolveMcpSubtitleDesign.
  const standaloneInsert = !clipDefaults && !templatePack && !brandStyle && !resolvedMotionThemeId
    && input.insertWindowIndex === undefined && (styleResolution.statCardInsert || styleResolution.headlineInsertConfig);
  const insertSubtitle = standaloneInsert && styleResolution.statCardInsert
    ? statCardSubtitlePreset(styleResolution.statCardInsert) : undefined;
  const insertDefaults = standaloneInsert
    ? resolveSmartDefaultV2Sub({ brandSubtitleConfig: insertSubtitle }) : null;
  const baseSubtitleStyle = (styleResolution.subtitleInsertPreset && keepNumbers(styleResolution.subtitleInsertPreset, clipDefaults?.subtitle))
    ?? insertSubtitle
    ?? (input.templateId && templatePack
      ? stylePackSubtitlePreset(templatePack)
      : (clipDefaults?.subtitle
        ?? (brandStyle ?? (templatePack ? stylePackSubtitlePreset(templatePack) : null))));
  const resolvedBrandPalette = clipDefaults?.palette ?? brandPalette;
  const smartStatCardDefault =
    isSmartViralDefaultsEnabled() && !resolvedMotionThemeId && resolvedBrollSource !== "external"
      ? true
      : undefined;
  const subtitle = resolveMcpSubtitleDesign(
    {
      ...input,
      // A clip's own motion theme controls its artwork. Its subtitle preset
      // still owns type and timing, unless the caller chose a theme explicitly.
      ...(resolvedMotionThemeId && !clipDefaults?.subtitle ? { motionThemeId: resolvedMotionThemeId } : {}),
      // Asked for now, so the whole clip is in today's look. What a brand saved keeps its own.
      styleChosen: Boolean(input.headlineHookStyle || input.visualHookStyle || styleResolution.headlineInsertConfig
        || styleResolution.statCardInsert || isMotionThemeId(input.motionThemeId)),
      ...(!input.subtitleAccentColor && styleResolution.statCardInsert
        ? { subtitleAccentColor: styleResolution.statCardInsert.accentColor }
        : {}),
      highlightKeywords:
        input.highlightKeywords
        ?? clipDefaults?.highlightKeywords
        ?? brandVd?.highlightKeywords
        ?? templatePack?.highlightKeywords
        ?? insertDefaults?.highlightKeywords,
      statCards:
        input.statCards
        ?? (styleResolution.statCardInsert ? true : undefined)
        ?? clipDefaults?.statCards
        ?? brandVd?.statCards
        ?? templatePack?.statCards
        ?? baseSubtitleStyle?.statCards
        ?? smartStatCardDefault,
    },
    baseSubtitleStyle,
  );
  const brandHookDisabled =
    brandVd?.headlineHookEnabled === false
    && !input.headlineHook
    && !input.visualHook
    && !input.headlineHookStyle
    && !input.visualHookStyle
    && !input.templateId
    && !clipDefaults
    && !styleResolution.headlineInsertConfig;
  const resolvedHeadlineHookStyle =
    input.headlineHookStyle
    ?? input.visualHookStyle
    ?? styleResolution.headlineInsertConfig?.preset
    ?? clipDefaults?.headlineHookPreset
    ?? (!brandHookDisabled ? (brandVd?.headlineHookPreset ?? templatePack?.headlineHookPreset ?? undefined) : undefined);
  // Somebody picked this preset, for this clip or for the brand. One that a template brings follows its cards.
  const isPresetChosen = Boolean(input.headlineHookStyle || input.visualHookStyle)
    || (resolvedHeadlineHookStyle !== undefined && !styleResolution.headlineInsertConfig?.preset
      && !clipDefaults?.headlineHookPreset && brandVd?.headlineHookPreset === resolvedHeadlineHookStyle);
  // The script comes first: `title` names the job in the customer's list and is often a
  // working label, so it is the seed only when there is no script to read (a presenter
  // clip, whose words are not known until it is transcribed).
  const fallbackTitle =
    !input.headlineHook
    && !input.visualHook
    && !brandHookDisabled
    && (templatePack || clipDefaults || styleResolution.headlineInsertConfig || brandVd?.headlineHookEnabled)
      ? scriptHeadline(input.script?.trim() || input.title?.trim() || styleResolution.headlineInsertConfig?.headline || "")
      : undefined;
  // A presenter upload may have no words until transcription. Keep the
  // chosen style and timing ready for the first export, before any edits.
  const askedHeadlineHook = resolveInitialHeadlineHookFromJobInput(
    {
      ...input,
      ...(fallbackTitle?.headline ? { headlineHook: fallbackTitle.headline } : {}),
      ...(resolvedHeadlineHookStyle ? { headlineHookStyle: resolvedHeadlineHookStyle } : {}),
      look: CURRENT_LOOK,
    },
    60_000,
    subtitle.design.verticalPos,
  );
  const requestedHeadlineHook = askedHeadlineHook && isPresetChosen
    ? { ...askedHeadlineHook, presetChosen: true as const } : askedHeadlineHook;
  const baseHeadlineHook = (requestedHeadlineHook && fallbackTitle?.headline
    ? { ...requestedHeadlineHook, leadText: fallbackTitle.leadText }
    : requestedHeadlineHook) ?? (presenter && clipDefaults && !styleResolution.headlineInsertConfig
    ? normalizeHeadlineHook({
        enabled: false, headline: "", headlineFromScript: true, look: CURRENT_LOOK,
        preset: resolvedHeadlineHookStyle, subheadline: input.headlineHookSubtext,
        durationMs: input.headlineHookDurationMs ?? SMART_DEFAULT_HEADLINE_DURATION_MS,
        ...(input.headlineHookDurationMs !== undefined ? { timeChosen: true } : {}),
      }, 60_000, subtitle.design.verticalPos) ?? undefined
    : undefined);
  const initialHeadlineHook = titleInLook(styleResolution.headlineInsertConfig
    ? (normalizeHeadlineHook(
        {
          ...styleResolution.headlineInsertConfig,
          headline:
            input.headlineHook?.trim()
            || input.visualHook?.trim()
            || baseHeadlineHook?.headline
            || styleResolution.headlineInsertConfig.headline,
          ...(fallbackTitle?.headline ? { leadText: fallbackTitle.leadText } : {}),
          ...(input.headlineHookSubtext !== undefined
            ? { subheadline: input.headlineHookSubtext.trim() || undefined }
            : {}),
          ...(input.headlineHookDurationMs !== undefined
            ? { durationMs: input.headlineHookDurationMs, timeChosen: true }
            : {}),
          preset:
            input.headlineHookStyle
            ?? input.visualHookStyle
            ?? styleResolution.headlineInsertConfig.preset,
          presetChosen: true,
          enabled: true,
        },
        60_000,
        subtitle.design.verticalPos,
      ) ?? baseHeadlineHook)
    : baseHeadlineHook && !input.headlineHookStyle && !input.visualHookStyle && (clipDefaults?.titleDirection || !brandVd?.headlineHookPreset)
      ? normalizeHeadlineHook({ ...baseHeadlineHook, ...directTemplateTitle(null, clipDefaults?.titleDirection ?? effectiveTemplateId, baseHeadlineHook.preset) },
          60_000, subtitle.design.verticalPos) ?? baseHeadlineHook
      : baseHeadlineHook, subtitle.design.look);
  const resolvedPunchZoom = input.punchZoom ?? clipDefaults?.punchZoom ?? brandVd?.punchZoom ?? templatePack?.punchZoom;
  // Motion themes default to subtle pop/whoosh SFX unless the caller explicitly asked for "none".
  const resolvedSfxMode =
    input.sfxMode
    ?? clipDefaults?.sfxMode
    ?? brandVd?.sfxMode
    ?? templatePack?.sfxMode
    ?? (resolvedMotionThemeId ? "subtle" : insertDefaults?.sfxMode);
  const resolvedBrollTransition =
    clipDefaults?.brollTransition
    ?? brandVd?.brollTransition
    ?? templatePack?.brollTransition
    ?? undefined;
  const layout = avatar.kind === "ok" ? resolveAvatarLayout(input, await getAvatarPreset(user.id, avatar.avatarId)) : null;
  const source = resolvedBrollSource ?? (input.brollSource ?? "stock");
  const brandVoice = brandLookup?.voice;
  const canUseBrandElevenLabs = brandVoice?.provider === "elevenlabs"
    && isPaid(effectivePlan)
    && Boolean(user.elevenlabsKey)
    && Boolean((brandVoice.voiceId ?? user.elevenlabsVoiceId)?.trim());
  const inheritedVoiceProvider = brandVoice?.provider === "elevenlabs"
    ? (canUseBrandElevenLabs ? "elevenlabs" : "gemini")
    : brandVoice?.provider === "gemini"
      ? "gemini"
      : undefined;
  const voiceProvider = input.voiceProvider
    ?? inheritedVoiceProvider
    ?? (user.ttsProvider === "elevenlabs" ? "elevenlabs" : "gemini");
  const voiceId = (
    input.voiceId
    ?? (voiceProvider === "elevenlabs" && brandVoice?.provider === "elevenlabs" ? brandVoice.voiceId : null)
    ?? user.elevenlabsVoiceId
  )?.trim();
  const resolvedGeminiVoiceName = resolveGeminiVoiceId(
    input.geminiVoiceName
    || (brandVoice?.provider === "gemini" ? brandVoice.voiceId : null)
    || user.geminiVoiceName,
  );
  const resolvedGeminiVoiceStyleInput = input.geminiVoiceStyle
    ?? brandVoice?.geminiVoiceStyle
    ?? (templatePack && isActiveStylePackId(templatePack.id) ? TEMPLATE_VOICE_STYLE_BY_ID[templatePack.id] : undefined);
  const resolvedTtsSpeed = input.ttsSpeed
    ?? styleResolution.clipStyleTtsSpeed
    ?? brandVoice?.ttsSpeed
    ?? (templatePack && TEMPLATE_TTS_SPEED_BY_PACING[templatePack.pacing] !== 1
      ? TEMPLATE_TTS_SPEED_BY_PACING[templatePack.pacing]
      : undefined);
  const isStoryRealMoments = storyPlan?.voiceMode === "real-moments";
  if (!presenter && !isStoryRealMoments && voiceProvider === "elevenlabs" && !voiceId) {
    return quoteFailure("voice_setup_required", "ยังไม่ได้เลือกเสียง ElevenLabs สำหรับงานนี้", "เลือกเสียงใน Studio หรือส่ง voiceId ที่ต้องการ แล้วเรียก prepare_video_job ใหม่");
  }
  const resolvedMusicMood =
    styleResolution.clipStyleMusicMood
    ?? (brandVd?.musicMood !== undefined ? brandVd.musicMood : (templatePack?.musicMood ?? null));
  // Same catalog ordering/ownership and pure selector used by /api/music + the worker.
  // Resolve locally now: a later catalog insert must not pick a different approved track.
  let music: { bgmFile: string; title: string } | null = null;
  if (input.bgmFile !== undefined) {
    if (!isNoneInput(input.bgmFile)) {
      const [systemTracks, ownerTracks] = await Promise.all([
        prisma.music.findMany({ orderBy: { createdAt: "desc" }, select: { title: true, filename: true } }),
        prisma.userMusic.findMany({ where: { userId: user.id }, orderBy: { createdAt: "desc" }, select: { title: true, filename: true } }),
      ]);
      const tracks = [
        ...systemTracks.map((track) => ({ title: track.title, bgmFile: `/music/${track.filename}` })),
        ...ownerTracks.map((track) => ({ title: track.title, bgmFile: `/api/music/${track.filename}` })),
      ];
      const resolved = resolveBgm(input.bgmFile, tracks);
      if (resolved.kind !== "resolved" || !tracks.some((track) => track.bgmFile === resolved.bgmFile)) {
        return quoteFailure("bgm_not_found", "ไม่พบเพลงที่เลือกในคลังเพลงที่คุณใช้ได้", "เรียก get_video_options แล้วเลือกเพลงที่มีอยู่ หรือระบุ bgmFile: none จากนั้นเตรียมใบยืนยันใหม่");
      }
      music = resolved;
    }
  } else if (resolvedMusicMood) {
    const [systemTracks, ownerTracks] = await Promise.all([
      prisma.music.findMany({ orderBy: { createdAt: "desc" }, select: { title: true, filename: true, mood: true } }),
      prisma.userMusic.findMany({ where: { userId: user.id }, orderBy: { createdAt: "desc" }, select: { title: true, filename: true } }),
    ]);
    const tracks = [
      ...systemTracks.map((track) => ({ title: track.title, bgmFile: `/music/${track.filename}`, mood: track.mood })),
      ...ownerTracks.map((track) => ({ title: track.title, bgmFile: `/api/music/${track.filename}` })),
    ];
    music = resolveMusicMoodTrack(resolvedMusicMood, tracks);
  }
  const styleOpen = isInternalAiBetaEnabledFor(user, process.env.GEMINI_TTS_38_PUBLIC === "1");
  const inheritedLogoOverlay = isPaid(effectivePlan) && brandLookup?.logoOverlay?.enabled
    ? brandLookup.logoOverlay
    : null;
  const jobInput: VideoJobInput = {
    script: presenter || isStoryRealMoments ? (input.script ?? "") : input.script!, title: input.title,
    look: CURRENT_LOOK,
    ...(templatePack && templateSnapshot ? { templateId: templatePack.id, templateSnapshot } : {}),
    ...(resolvedMotionThemeId ? { motionThemeId: resolvedMotionThemeId } : {}),
    ...(resolvedMotionMascot ? { motionMascot: resolvedMotionMascot } : {}),
    ...(styleResolution.insertWindowOverrides
      ? { styleCommunityWindowOverrides: styleResolution.insertWindowOverrides }
      : {}),
    ...(resolvedBrandPalette && resolvedBrandPalette.length > 0 ? { brandPalette: resolvedBrandPalette } : {}),
    ...(resolvedBrollTransition ? { brollTransition: resolvedBrollTransition } : {}),
    ...(inheritedLogoOverlay ? { logoOverlay: inheritedLogoOverlay } : {}),
    ...(presenter
      ? {
          mode: "upload",
          clipImportId: presenter.id,
          clipUrl: presenter.resultSrc!,
          ...(presenters.length > 1
            ? {
                clipImportIds: presenters.map((p) => p.id),
                clipUrls: presenters.map((p) => p.resultSrc!),
              }
            : {}),
          cutawayLayout: input.cutawayLayout ?? "auto",
          ...(input.tighten !== undefined ? { tighten: input.tighten } : {}),
          ...(input.tightenMaxGapMs !== undefined ? { tightenMaxGapMs: input.tightenMaxGapMs } : {}),
          ...(input.tightenSpeed !== undefined ? { tightenSpeed: input.tightenSpeed } : {}),
        }
      : {
          voiceProvider,
          ...(voiceProvider === "elevenlabs" ? { voiceId, elevenlabsModel: elevenLabsSpeechModel(user.elevenlabsModel) } : {}),
          geminiVoiceName: resolvedGeminiVoiceName,
          geminiVoiceStyle: styleOpen ? resolveGeminiVoiceStyle(resolvedGeminiVoiceStyleInput ?? undefined).id : "neutral",
          ...(resolvedTtsSpeed !== undefined && resolvedTtsSpeed !== null ? { ttsSpeed: resolvedTtsSpeed } : {}),
          ...(input.targetDurationSec !== undefined ? { targetDurationSec: input.targetDurationSec } : {}),
        }),
    ...(resolvedPunchZoom !== undefined ? { punchZoom: resolvedPunchZoom } : {}),
    ...(resolvedSfxMode !== undefined ? { sfxMode: resolvedSfxMode } : {}),
    ...(resolvedHeadlineHookStyle ? { headlineHookStyle: resolvedHeadlineHookStyle } : {}),
    ...(typeof input.allowMotionBeats === "boolean" ? { allowMotionBeats: input.allowMotionBeats } : {}),
    ...(source === "external" ? { brollSource: "external" } : {}),
    avatarMode: "none",
    ...(avatar.kind === "ok" && layout ? { avatarMode: avatar.avatarMode, avatarId: avatar.avatarId, avatarEngine: avatar.avatarEngine, avatarIntroSecs: avatar.introSecs, avatarTailSecs: avatar.tailSecs, avatarScale: layout.scale, avatarOffsetX: layout.offsetX, avatarOffsetY: layout.offsetY } : {}),
    ...(music ? { bgmFile: music.bgmFile, bgmVolume: input.bgmVolume ?? 0.12 } : {}),
    subtitleDesign: subtitle.design, subtitleCardLen: subtitle.cardLen,
    ...(initialHeadlineHook ? { headlineHook: initialHeadlineHook } : {}),
    ...(input.subtitleMode ? { subtitleMode: input.subtitleMode } : {}),
    ...(input.subtitlePosition ? { subtitlePosition: input.subtitlePosition } : {}),
    ...(storyPlan
      ? {
          storyBgVideos: storyPlan.bgVideos,
          storyOverlays: storyPlan.storyOverlays,
          storyVoiceMode: storyPlan.voiceMode,
          ...(storyPlan.momentCaptions.length > 0 ? { storyMomentCaptions: storyPlan.momentCaptions } : {}),
          dualTikTokExport: input.dualTikTokExport ?? storyPlan.dualTikTokExport,
          stockSource: "none",
        }
      : {
          ...(input.dualTikTokExport !== undefined ? { dualTikTokExport: input.dualTikTokExport } : {}),
          ...(source === "external" || input.cutawayLayout === "fillYourself" || resolvedMotionThemeId
            ? { stockSource: "none" }
            : mcpBrollJobFields(source)),
        }),
  };
  return {
    jobInput,
    exportMode: source === "external" ? "hold" : input.exportMode ?? "auto",
    presenterImportId: presenter?.id ?? null,
    ...(presenters.length > 1 ? { presenterImportIds: presenters.map((p) => p.id) } : {}),
    musicTitle: music?.title ?? null,
    ...(styleResolution.appliedStyle ? { appliedStyle: styleResolution.appliedStyle } : {}),
  };
}

async function resolveConsumedEditorUrl(userId: string, rootJobId: string | null): Promise<string | null> {
  if (!rootJobId) return null;
  const job = await prisma.videoJob.findFirst({ where: { id: rootJobId, userId }, select: { projectId: true } });
  return job?.projectId ? `/video-editor?projectId=${job.projectId}` : null;
}

export async function getVideoQuote(userId: string, quoteId: string): Promise<VideoQuoteReply> {
  const row = await prisma.mcpVideoQuote.findFirst({ where: { id: quoteId, userId } });
  if (!row) return notFound();
  return view(row, await resolveConsumedEditorUrl(userId, row.rootJobId));
}

/** Protected human review only; never return the private work through a public tool reply. */
export async function getVideoQuoteReview(userId: string, quoteId: string) {
  const row = await prisma.mcpVideoQuote.findFirst({ where: { id: quoteId, userId } });
  if (!row) return null;
  const editorUrl = await resolveConsumedEditorUrl(userId, row.rootJobId);
  return { quote: view(row, editorUrl), input: JSON.parse(row.inputJson) as PrepareVideoJobInput, execution: JSON.parse(row.executionJson) as QuoteExecution };
}

/** Only the Clerk-browser HTTP adapter calls this. CAS protects approve/reject vs consumption
 * without opening an interactive transaction that would queue on SQLite's BEGIN IMMEDIATE lock. */
export async function decideVideoQuote(userId: string, quoteId: string, action: "approve" | "reject"): Promise<VideoQuoteReply> {
  const row = await prisma.mcpVideoQuote.findFirst({ where: { id: quoteId, userId } });
  if (!row) return notFound();
  if (action === "approve" && row.status === "consumed" && row.rootJobId) {
    return view(row, await resolveConsumedEditorUrl(userId, row.rootJobId));
  }
  if (quoteStatus(row) === "expired") return quoteFailure("quote_expired", "ใบยืนยันหมดอายุแล้ว");
  if (row.status !== "draft" && row.status !== "approved") return quoteFailure("quote_not_actionable", "ใบยืนยันนี้ไม่สามารถเปลี่ยนสถานะได้แล้ว");
  if (action === "approve" && quoteHash(currentQuotePricing()) !== row.pricingHash) return quoteFailure("quote_price_changed", "ราคา หรือเงื่อนไขเปลี่ยนไป กรุณาตรวจใบยืนยันใหม่");
  if (action === "approve") {
    const currentAccount = await prisma.user.findUnique({ where: { id: userId }, select: { elevenlabsModel: true } });
    const defaultsRefusal = quoteAccountDefaultsRefusal(row, currentAccount);
    if (defaultsRefusal) return defaultsRefusal;
  }
  const now = new Date();
  const data = action === "approve"
    ? { status: "approved", approvedAt: row.approvedAt ?? now }
    : { status: "rejected", rejectedAt: now };
  const changed = await withVideoJobSqliteRetry("decide quote", () =>
    prisma.mcpVideoQuote.updateMany({
      where: { id: quoteId, userId, status: row.status, expiresAt: { gt: now } },
      data,
    }),
  );
  if (changed.count !== 1) return quoteFailure("quote_not_actionable", "สถานะใบยืนยันเปลี่ยนแล้ว กรุณาเปิดใหม่");
  return view({ ...row, ...data, updatedAt: now });
}
