import "server-only";

import { createHash } from "node:crypto";
import type { Prisma, User } from "@prisma/client";
import {
  parseCreateTile,
  storedVoiceSpeed,
  type CreateTile,
} from "@/app/(dashboard)/video-editor/_v2/create-job-body";
import { estimateScriptPacedDurationSec } from "@/app/(dashboard)/video-editor/_v2/estimate";
import { PRESET_WEIGHTS } from "@/app/(dashboard)/video-editor/_v2/mix-presets";
import { backgroundMusicTrackFilename, normalizeBackgroundMusicEdit } from "@/lib/background-music";
import { resolveBrandVisualAccessByUserId } from "@/lib/brand-visual-rollout.server";
import { catalogChoice, isCatalogTile, type CatalogTile } from "@/lib/create-catalog";
import { featuredStylePreview } from "@/lib/style-showcase";
import {
  canUseAiImages,
  chosenPictures,
  CREATE_EXAMPLES,
  CREATE_LAST_TILE,
  CREATE_PICTURE_CHOICES,
  CREATE_PICTURES,
  CREATE_TRANSITION_CHOICES,
  createAiImages,
  createHeadline,
  createPageState,
  createReceipt,
  exampleTilesFor,
  setPictures,
  type CreateAdjust,
  type CreateAiImages,
  type CreateExampleTile,
  type CreateNumbers,
  type CreatePageData,
  type CreatePictures,
  type CreateTileData,
  type CreateVoice,
} from "@/lib/create-page";
import { creditCostFor, HERO_AI_IMAGE_CREDITS } from "@/lib/credit-costs";
import { resolveCreditBalanceEntitlementMeta } from "@/lib/credit-packs";
import { ensureMonthlyGrant, getBalance, getReservedCredits } from "@/lib/credits";
import { EDITOR_DEFAULT_DRAFT } from "@/lib/editor-default-draft";
import { buildFollowUpDraft, LOGO_NOT_COPIED } from "@/lib/editor-follow-up";
import { carryOverFromProject, FOLLOW_UP_SOURCE_SELECT, parseDraft } from "@/lib/editor-follow-up.server";
import {
  advanceEditorProjectBrandAsset,
  EditorProjectBrandAssetError,
  type EditorProjectBrandAssetFence,
} from "@/lib/editor-project-brand-asset.server";
import { encodeEditorProjectDraft, sanitizeEditorProjectTitle } from "@/lib/editor-projects";
import { classifyEntitlement } from "@/lib/entitlements";
import { requiresFirstClipScript } from "@/lib/first-clip-path";
import { FIRST_CLIP_AUTOMATIC_BRAND, resolveFirstClipPath } from "@/lib/first-clip-path.server";
import { GEMINI_VOICES, resolveGeminiVoiceId } from "@/lib/gemini-voices";
import { autoHeadlineHookDurationMs, normalizeHeadlineHook, scriptHeadline, unplacedTitle } from "@/lib/headline-hook";
import { CURRENT_LOOK } from "@/lib/look";
import { resolveHeroScriptAccess } from "@/lib/hero-script-rollout.server";
import { heroScriptGenerationLimit, SCRIPT_WINDOW_DAYS } from "@/lib/hero-script.server";
import { isInternalAiTester, resolveHeroAiImageAccess } from "@/lib/internal-ai-access";
import { parsePendingEditDraft } from "@/lib/mcp/pending-edit-draft";
import { VIDEO_JOB_INFLIGHT_STATUSES } from "@/lib/mcp/video-job-status";
import { syncMinuteWindow } from "@/lib/minute-limits";
import { isMotionThemeId } from "@/lib/motion-broll-catalog";
import { pickDefaultMusicTrack } from "@/lib/music-mood";
import { isValidOmniVoiceId } from "@/lib/omnivoice-core";
import { isOmniVoiceUserAllowed } from "@/lib/omnivoice-policy";
import { durationCapSecFor } from "@/lib/plan-limits";
import { prisma } from "@/lib/prisma";
import { voiceProviderPlanViolation } from "@/lib/render-plan-preflight";
import { withTransientSqliteRetry } from "@/lib/sqlite-retry";
import { STARTER_AI_IMAGE_ALLOWANCE_LIMIT } from "@/lib/starter-ai-image-allowance.server";
import { recordStyleApplied } from "@/lib/style-applied-telemetry.server";
import { evaluateStyleCommunityItemAccess, type StyleCommunityViewerContext } from "@/lib/style-community-access";
import { resolveStyleCommunityViewerContext } from "@/lib/style-community-access.server";
import { resolveAppliedClipStyleProjectDefaults, styleCommunityRecipeSchema } from "@/lib/style-community-contract";
import {
  buildClipStyleProject,
  ensureFoundingStyleCommunitySeeded,
  openStyleToApply,
  resolveBrandChannelInheritance,
  StyleCommunityAccessError,
  styleVoiceSpeed,
  type BrandChannelInheritance,
  type StyleToApply,
} from "@/lib/style-community.server";
import type { MusicMood } from "@/lib/style-pack-catalog";
import { parseTtsProvider } from "@/lib/tts-providers";
import { checkClipQuota, usageResetAt } from "@/lib/usage-limits";

/**
 * The server side of the Create page (redesign step 3, ADR 0072): what the page needs, and the project of one
 * press on "สร้างคลิป". Everything a request says is checked here again; the page's own numbers are never read.
 */

/** A refusal with words for the person. */
export class CreatePageError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) {
    super(message);
    this.name = "CreatePageError";
  }
}

type Draft = Record<string, unknown>;

// ── What this account may use ──────────────────────────────────────────────

type Rights = {
  user: User;
  now: Date;
  viewer: StyleCommunityViewerContext;
  aiImages: CreateAiImages;
  channel: BrandChannelInheritance;
  /** The voice of the brand, else the normal voice of the account. */
  voice: CreateVoice;
  /** The editor gives these accounts the recommended mix, whatever the draft says. */
  mixIsAlwaysRecommended: boolean;
};

async function readAiImages(user: User): Promise<CreateAiImages> {
  const [heroImages, brandImages] = await Promise.all([resolveHeroAiImageAccess(user), resolveBrandVisualAccessByUserId(user)]);
  // The jobs route opens AI pictures with either of the two. A trial only ever has its own eight.
  return createAiImages({ ...heroImages, canUse: heroImages.canUse || brandImages.canUse }, STARTER_AI_IMAGE_ALLOWANCE_LIMIT);
}

async function readRights(user: User, now: Date): Promise<Rights> {
  const viewer = await resolveStyleCommunityViewerContext(user.id, now);
  if (!viewer) throw new CreatePageError(401, "unauthorized", "กรุณาเข้าสู่ระบบอีกครั้ง");
  const [aiImages, channel] = await Promise.all([
    readAiImages(user),
    resolveBrandChannelInheritance({ userId: user.id, effectivePlan: viewer.effectivePlan }),
  ]);
  return {
    user,
    now,
    viewer,
    aiImages,
    channel,
    voice: accountVoice(user, channel),
    mixIsAlwaysRecommended: user.role === "ADMIN" && isInternalAiTester(user),
  };
}

// ── Voices ─────────────────────────────────────────────────────────────────

function geminiVoice(id: unknown): CreateVoice {
  const voice = GEMINI_VOICES.find((candidate) => candidate.id === resolveGeminiVoiceId(id))!;
  return { engine: "gemini", id: voice.id, label: `${voice.id} ${voice.gender === "Male" ? "เสียงผู้ชาย" : "เสียงผู้หญิง"}` };
}

/** This exact voice, or null when the account cannot make a clip with it today. */
function usableVoice(user: User, engine: unknown, id: unknown): CreateVoice | null {
  const voiceId = typeof id === "string" ? id.trim() : "";
  if (!voiceId) return null;
  if (engine === "gemini") return GEMINI_VOICES.some((voice) => voice.id === voiceId) ? geminiVoice(voiceId) : null;
  if (engine === "elevenlabs") {
    const usable = voiceId.length <= 120 && user.elevenlabsKey && !voiceProviderPlanViolation("elevenlabs", user.plan);
    return usable ? { engine, id: voiceId, label: "เสียง ElevenLabs ของฉัน" } : null;
  }
  if (engine === "omnivoice") {
    return isValidOmniVoiceId(voiceId) && isOmniVoiceUserAllowed(user) ? { engine, id: voiceId, label: "Hero Voice" } : null;
  }
  return null;
}

function accountVoice(user: User, { channelDefaults, accountFallbackVoice }: BrandChannelInheritance): CreateVoice {
  const brandVoice = usableVoice(user, channelDefaults.voiceProvider, channelDefaults.voiceId);
  if (brandVoice) return { ...brandVoice, label: "เสียงแบรนด์ของฉัน" };
  const { voiceEngine, voiceId, geminiVoiceName } = accountFallbackVoice;
  const own = voiceEngine === "elevenlabs" ? usableVoice(user, voiceEngine, voiceId)
    : voiceEngine === "omnivoice" ? usableVoice(user, voiceEngine, EDITOR_DEFAULT_DRAFT.omniVoiceId)
      : null;
  return own ?? geminiVoice(geminiVoiceName);
}

function setVoice(draft: Draft, voice: CreateVoice) {
  draft.voiceEngine = voice.engine;
  draft.geminiVoiceName = voice.engine === "gemini" ? voice.id : EDITOR_DEFAULT_DRAFT.geminiVoiceName;
  draft.voiceId = voice.engine === "elevenlabs" ? voice.id : EDITOR_DEFAULT_DRAFT.voiceId;
  draft.omniVoiceId = voice.engine === "omnivoice" ? voice.id : EDITOR_DEFAULT_DRAFT.omniVoiceId;
}

// ── Pictures and pace of a draft ───────────────────────────────────────────

type ClipFacts = Pick<CreateTileData, "pictures" | "pictureCount" | "voiceSpeed">;

function picturesOf(draft: Draft, mixIsAlwaysRecommended: boolean): CreatePictures {
  if (isMotionThemeId(draft.motionThemeId)) return CREATE_PICTURES.drawn;
  if (draft.brollSource === "kie-image") return CREATE_PICTURES.ai;
  if (draft.brollSource === "automix") {
    return draft.mixPreset === "full" && !mixIsAlwaysRecommended
      ? { source: "automix", weights: PRESET_WEIGHTS.full }
      : CREATE_PICTURES.mix;
  }
  return CREATE_PICTURES.stock;
}

/** The numbers of a clip without the money: only the pictures and the length are read from the answer. */
function countPictures(input: { aiImages: CreateAiImages; clip: ClipFacts; script: string; adjust: CreateAdjust }) {
  return createReceipt({
    data: {
      plan: "", minutes: { limit: 0, left: 0 }, clips: null, credits: null,
      perImageCredits: HERO_AI_IMAGE_CREDITS, minuteCreditRate: 0, aiImages: input.aiImages,
    },
    tile: input.clip,
    script: input.script,
    adjust: input.adjust,
  }).targetClipCount;
}

// ── The example styles ─────────────────────────────────────────────────────

/** The only styles that Create may open for a trial although their pictures cost money. */
const EXAMPLE_STYLES: ReadonlySet<string> = new Set(Object.values(CREATE_EXAMPLES).map((example) => example.styleSlug));

const missingStylesLogged = new Set<string>();

/** What the page shows of each example style: read from the style, never from a list in the code. */
async function readExampleStyles(slugs: string[], { viewer, channel, now, mixIsAlwaysRecommended }: Rights) {
  await ensureFoundingStyleCommunitySeeded(prisma, now);
  const rows = await prisma.styleCommunityItem.findMany({
    where: { slug: { in: slugs }, status: "published" },
    select: { slug: true, status: true, accessTier: true, hasExternalProviderCost: true, recipeJson: true },
  });
  const styles = new Map<string, ClipFacts & { open: boolean }>();
  for (const row of rows) {
    const recipe = styleCommunityRecipeSchema.safeParse(parseDraft(row.recipeJson));
    if (!recipe.success || recipe.data.kind !== "clip_style") continue;
    const applied = resolveAppliedClipStyleProjectDefaults({
      snapshot: { recipe: recipe.data, useBrandColorsOverride: false },
      brandChannelDefaults: channel.channelDefaults,
    });
    styles.set(row.slug, {
      pictures: picturesOf(applied, mixIsAlwaysRecommended),
      pictureCount: null,
      voiceSpeed: storedVoiceSpeed(styleVoiceSpeed(applied.ttsSpeed, channel.channelDefaults.ttsSpeed)),
      open: evaluateStyleCommunityItemAccess({
        item: { ...row, accessTier: row.accessTier === "FREE" ? "FREE" : "PRO" },
        viewer,
        exampleClip: true,
      }).canApply,
    });
  }
  for (const slug of slugs) {
    if (styles.has(slug) || missingStylesLogged.has(slug)) continue;
    missingStylesLogged.add(slug);
    console.warn(`[create-page] the example style ${slug} is not published or cannot be read: its tile is left out`);
  }
  return styles;
}

function exampleMedia(id: CreateExampleTile): CreateTileData["media"] {
  return {
    smallClip: `/create/${id}/small.mp4`, bigClip: `/create/${id}/big.mp4`,
    smallPicture: `/create/${id}/small.jpg`, bigPicture: `/create/${id}/big.jpg`,
  };
}

async function exampleTiles(rights: Rights): Promise<CreateTileData[]> {
  const shown = exampleTilesFor(canUseAiImages(rights.aiImages));
  const styles = await readExampleStyles([...new Set(shown.map(({ id }) => CREATE_EXAMPLES[id].styleSlug))], rights);
  return shown.flatMap(({ id, locked }) => {
    const { name, short, script, styleSlug } = CREATE_EXAMPLES[id];
    const style = styles.get(styleSlug);
    if (!style) return [];
    const { open, ...facts } = style;
    return [{ id, kind: "example" as const, name, short, script, locked: locked || !open, ...facts, media: exampleMedia(id) }];
  });
}

// ── "แบบล่าสุดของฉัน" ──────────────────────────────────────────────────────

/** The preview is done, or it was exported. */
const FINISHED_PROJECT_STATUSES = ["post", "exporting", "exported"];
/** A person whose last clips are all their own footage or a presenter gets no such tile. */
const NEWEST_CLIPS_LOOKED_AT = 20;

const LAST_CLIP_SELECT = {
  ...FOLLOW_UP_SOURCE_SELECT, id: true, appliedStyleSlug: true, pendingEditJson: true, activeExportJobId: true,
} as const;

type LastClip = {
  row: Prisma.EditorProjectGetPayload<{ select: typeof LAST_CLIP_SELECT }>;
  /** The draft of that clip as it is stored. */
  source: Draft;
  /** What a new clip can take from it today. */
  carried: Draft;
  facts: ClipFacts;
  voice: CreateVoice;
};

/** The newest own clip that has neither a presenter nor the person's own footage. */
async function findLastClip(rights: Rights): Promise<LastClip | null> {
  const { user } = rights;
  const newest = await prisma.editorProject.findMany({
    where: { userId: user.id, status: { in: FINISHED_PROJECT_STATUSES } },
    orderBy: { createdAt: "desc" },
    select: { id: true },
    take: NEWEST_CLIPS_LOOKED_AT,
  });
  for (const { id } of newest) {
    const row = await prisma.editorProject.findUnique({ where: { id }, select: LAST_CLIP_SELECT });
    const source = row?.draftJson ? parseDraft(row.draftJson) : null;
    if (!row || !source || source.mode === "upload" || source.useAvatar) continue;
    if (Array.isArray(source.storyBgVideos) && source.storyBgVideos.length > 0) continue;
    const { draft: carried } = buildFollowUpDraft(source, {
      elevenlabsAllowed: false, // the voice is decided below
      automixAllowed: canUseAiImages(rights.aiImages),
      systemMusicMood: null,
      keepAiImagesAndSpeed: true,
    });
    const pictures = picturesOf(carried, rights.mixIsAlwaysRecommended);
    return {
      row,
      source,
      carried,
      facts: { pictures, pictureCount: Math.min(Number(carried.targetClipCount), 60) || null, voiceSpeed: storedVoiceSpeed(carried.ttsSpeed) },
      voice: usableVoice(user, parseTtsProvider(source.voiceEngine), voiceIdOf(source))
        ?? (parseTtsProvider(source.voiceEngine) === "gemini" ? geminiVoice(source.geminiVoiceName) : rights.voice),
    };
  }
  return null;
}

function voiceIdOf(draft: Draft): unknown {
  const engine = parseTtsProvider(draft.voiceEngine);
  return engine === "elevenlabs" ? draft.voiceId : engine === "omnivoice" ? draft.omniVoiceId : draft.geminiVoiceName;
}

async function lastTile(rights: Rights): Promise<CreateTileData | null> {
  const last = await findLastClip(rights);
  if (!last) return null;
  const video = await prisma.video.findFirst({
    where: { projectId: last.row.id, userId: rights.user.id, thumbnail: { not: null } },
    orderBy: { createdAt: "desc" },
    select: { thumbnail: true },
  });
  const cover = video?.thumbnail || null;
  return {
    id: "last",
    kind: "last",
    ...CREATE_LAST_TILE,
    script: "",
    locked: false,
    ...last.facts,
    media: { smallClip: null, bigClip: null, smallPicture: cover, bigPicture: cover },
    voice: last.voice,
    firstLine: createHeadline(typeof last.source.script === "string" ? last.source.script : ""),
  };
}

// ── The numbers of now ─────────────────────────────────────────────────────

/** The limit of the plan, also when more was used than that (after a change of plan). */
function minutesOf(limit: number, used: number): CreatePageData["minutes"] {
  return { limit, left: Math.max(0, limit - used) };
}

/** Starts a new month first when one is due. */
async function readMinutes(userId: string): Promise<CreatePageData["minutes"]> {
  const window = await syncMinuteWindow(userId);
  return minutesOf(window?.minutesLimit ?? 0, window?.minutesUsed ?? 0);
}

async function readCredits(userId: string): Promise<CreatePageData["credits"]> {
  if (process.env.CREDITS_LIVE !== "1") return null;
  await ensureMonthlyGrant(userId);
  const [balance, reserved] = await Promise.all([getBalance(userId), getReservedCredits(userId)]);
  return { left: balance.total, reserved };
}

/**
 * The same numbers without writing anything. A month that is over counts as empty; the credits that a new month
 * brings are not counted before they are there.
 */
async function peekNumbers(user: User): Promise<CreateNumbers> {
  const now = new Date();
  const [{ minutesLimit, minutesUsed, usagePeriodStartedAt }, balance, gifts, reserved, aiImages] = await Promise.all([
    prisma.user.findUniqueOrThrow({ where: { id: user.id }, select: { minutesLimit: true, minutesUsed: true, usagePeriodStartedAt: true } }),
    prisma.creditBalance.findUnique({ where: { userId: user.id }, select: { granted: true, purchased: true } }),
    prisma.promotionalCreditGrant.aggregate({
      where: { userId: user.id, expiresAt: { gt: now }, remainingAmount: { gt: 0 } }, _sum: { remainingAmount: true },
    }),
    getReservedCredits(user.id),
    readAiImages(user),
  ]);
  const monthIsOver = !usagePeriodStartedAt || usageResetAt(usagePeriodStartedAt) <= now;
  return {
    minutes: minutesOf(minutesLimit, monthIsOver ? 0 : minutesUsed),
    credits: process.env.CREDITS_LIVE === "1"
      ? { left: (balance?.granted ?? 0) + (balance?.purchased ?? 0) + (gifts._sum.remainingAmount ?? 0), reserved }
      : null,
    aiImages,
  };
}

// ── GET /api/create-page ───────────────────────────────────────────────────

async function readScriptHelp(user: User, now: Date): Promise<CreatePageData["scriptHelp"]> {
  const access = await resolveHeroScriptAccess(user, now);
  const limit = access.canUse ? heroScriptGenerationLimit(access.cohort) : Infinity;
  if (!Number.isFinite(limit)) return { allowed: access.canUse, left: null, heroScript: access.canUse };
  // As `reserveScriptGeneration` counts them, without its clean-up.
  const used = await prisma.scriptGenerationUsage.count({
    where: {
      userId: user.id,
      bucket: access.cohort === "trial" ? "trial" : "free",
      OR: [
        { status: "succeeded", createdAt: { gte: new Date(now.getTime() - SCRIPT_WINDOW_DAYS * 86_400_000) } },
        { status: "reserved", expiresAt: { gt: now } },
      ],
    },
  });
  const left = Math.max(0, limit - used);
  return { allowed: left > 0, left, heroScript: true };
}

function ownBrand({ profile, channelDefaults }: BrandChannelInheritance): CreatePageData["brand"] {
  if (!profile) return null;
  if (profile.name === FIRST_CLIP_AUTOMATIC_BRAND.name && profile.niche === FIRST_CLIP_AUTOMATIC_BRAND.niche) return null;
  const logo = channelDefaults.logoOverlay?.assetId;
  return { name: profile.name, logoUrl: logo ? `/api/user/brand-assets/${encodeURIComponent(logo)}/image` : null };
}

/** The clip of `?from=`: any own one that is not put away. Reads only. */
async function readResume(userId: string, projectId: string | null): Promise<CreatePageData["resume"]> {
  if (!projectId || projectId.length > 64) return null;
  const project = await prisma.editorProject.findFirst({
    where: { id: projectId, userId, status: { not: "archived" } },
    select: {
      id: true, draftJson: true, status: true, latestVideoId: true, activeJobId: true, activeExportJobId: true, pendingEditJson: true,
      jobs: { where: { status: "done" }, select: { id: true }, take: 1 },
    },
  });
  if (!project) return null;
  const draft = parseDraft(project.draftJson);
  const tileId = parseCreateTile(draft?.createTile) ?? null;
  const written = typeof draft?.script === "string" && draft.script.trim() ? draft.script : null;
  const finished = project.jobs.length > 0 || project.latestVideoId !== null || FINISHED_PROJECT_STATUSES.includes(project.status);
  return {
    projectId: tileId && !finished ? project.id : null,
    tileId,
    script: written ?? await spokenWords(userId, project),
    scriptFromAi: written !== null && draft?.narrativeSourceKind === "ai-script",
  };
}

/** The words of a clip that has no script (an own film): its subtitles as the person last had them. */
async function spokenWords(userId: string, project: SubtitleSource & { activeJobId: string | null }): Promise<string> {
  let captions = (await lastSubtitles(userId, project))?.captions;
  if (!captions && project.activeJobId) {
    const job = await prisma.videoJob.findFirst({
      where: { id: project.activeJobId, userId, projectId: project.id, status: "done" },
      select: { outputJson: true },
    });
    captions = asObject(parseDraft(job?.outputJson ?? null)?.preview)?.captions;
  }
  if (!Array.isArray(captions)) return "";
  return captions.map((caption) => String(asObject(caption)?.text ?? "").trim()).filter(Boolean).join(" ");
}

/** Catalog selections never inherit the trial exception reserved for the ten examples. */
async function openCatalogStyle(rights: Rights, id: CatalogTile) {
  const style = await openStyleToApply({ userId: rights.user.id, now: rights.now, ...catalogChoice(id) });
  const { recipe } = style.snapshot;
  if (style.detail.status !== "published" || recipe.kind !== "clip_style" || recipe.presentationMode !== "faceless") {
    throw new CreatePageError(404, "item_unavailable", "แนวนี้ยังไม่เปิดให้ใช้ เลือกแนวอื่นได้เลย");
  }
  return style;
}

async function catalogTile(rights: Rights, id: CatalogTile): Promise<CreateTileData> {
  const { detail, snapshot } = await openCatalogStyle(rights, id);
  const applied = resolveAppliedClipStyleProjectDefaults({ snapshot, brandChannelDefaults: rights.channel.channelDefaults });
  const localMedia = (url: string | null) => url && /^\/(?![\/\\])/.test(url) ? url : null;
  const { media } = featuredStylePreview(detail);
  const poster = localMedia(media.previewPosterUrl);
  const video = localMedia(media.previewVideoUrl);
  return {
    id, kind: "catalog", name: detail.thaiTitle, short: detail.thaiTitle.split(" · ", 1)[0], locked: false,
    script: detail.starterScriptBlueprint?.sampleScript?.trim() ?? "",
    pictures: picturesOf(applied, rights.mixIsAlwaysRecommended),
    pictureCount: null,
    voiceSpeed: storedVoiceSpeed(styleVoiceSpeed(applied.ttsSpeed, rights.channel.channelDefaults.ttsSpeed)),
    media: { smallClip: null, bigClip: video, smallPicture: poster, bigPicture: poster },
  };
}

export async function readCreatePage(user: User, from: string | null, style: string | null = null): Promise<CreatePageData> {
  const now = new Date();
  const rights = await readRights(user, now);
  const { viewer } = rights;
  const [examples, last, minutes, clipQuota, credits, scriptHelp, firstClip, resume] = await Promise.all([
    exampleTiles(rights),
    lastTile(rights),
    readMinutes(user.id),
    process.env.MINUTE_QUOTA === "1" ? null : checkClipQuota(user.id),
    readCredits(user.id),
    readScriptHelp(user, now),
    resolveFirstClipPath(user),
    readResume(user.id, from),
  ]);
  const tiles = last ? [last, ...examples] : examples;
  const choice = resume ? resume.tileId : style;
  let catalogUnavailable = false;
  if (isCatalogTile(choice)) {
    try {
      const catalog = await catalogTile(rights, choice);
      // The wall has room for seven, including the person's latest clip.
      tiles.unshift(catalog);
      if (tiles.length > 7) tiles.pop();
    } catch (error) {
      if (!(error instanceof StyleCommunityAccessError || error instanceof CreatePageError)
        || (error.status !== 403 && error.status !== 404)) throw error;
      catalogUnavailable = true;
    }
  }
  const clips = clipQuota && { limit: clipQuota.usageLimit, left: Math.max(0, clipQuota.usageLimit - clipQuota.usageCount) };
  const minuteCreditRate = creditCostFor("minute");
  const { postTrialFree } = resolveCreditBalanceEntitlementMeta({
    rawPlan: user.plan,
    effectivePlan: viewer.effectivePlan,
    entitlementSource: classifyEntitlement(user, now).source,
    trialEndsAt: user.trialEndsAt,
    trialEndedAt: user.trialEndedAt,
    planExpiresAt: user.planExpiresAt,
    suspended: user.suspended,
    now,
  });
  const selected = tiles.find((tile) => tile.id === choice && !tile.locked)
    ?? tiles.find((tile) => !tile.locked)
    ?? tiles[0];
  return {
    state: createPageState({
      minutesLeft: minutes.left, clips, creditsLeft: credits?.left ?? null, minuteCreditRate, trialOverOnFree: postTrialFree,
    }),
    plan: viewer.effectivePlan,
    tiles,
    selectedId: selected?.id ?? "",
    ...(catalogUnavailable ? { catalogUnavailable } : {}),
    minutes,
    clips,
    maxClipMinutes: durationCapSecFor(viewer.effectivePlan) / 60,
    credits,
    perImageCredits: HERO_AI_IMAGE_CREDITS,
    minuteCreditRate,
    aiImages: rights.aiImages,
    voice: rights.voice,
    scriptHelp,
    brand: ownBrand(rights.channel),
    ownClipAllowed: !requiresFirstClipScript(firstClip),
    resume,
  };
}

// ── POST /api/create-page/prepare: the request ─────────────────────────────

const MAX_SCRIPT_CHARS = 20_000;
const MAX_PROJECT_ID_CHARS = 120;
const CREATE_TARGETS = ["job", "editor", "upload"] as const;
/** Half of a character pair: the database refuses it, with an error instead of an answer. */
const HALF_A_CHARACTER = /\p{Surrogate}/u;

export type CreatePrepareRequest = {
  attemptId: string;
  tileId: CreateTile;
  script: string;
  scriptFromAi: boolean;
  /** One of the Gemini voices, or "account" for `CreatePageData.voice`. Left out = the voice of the chosen clip. */
  voice?: string;
  adjust: CreateAdjust;
  projectId?: string;
  target: (typeof CREATE_TARGETS)[number];
  telemetrySession?: unknown;
};

/** The request is not one the page sends. `field` is for the developer; it never repeats what was sent. */
function invalidRequest(field: string): CreatePageError {
  return new CreatePageError(400, `invalid_${field}`, "ข้อมูลที่ส่งมาไม่ถูกต้อง ลองโหลดหน้านี้ใหม่");
}

function asObject(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function parseMusic(value: unknown): CreateAdjust["music"] {
  if (value === null) return null;
  const music = asObject(value);
  if (!music || (music.kind !== "system" && music.kind !== "user")) throw invalidRequest("music");
  if (typeof music.filename !== "string" || !music.filename || music.filename.length > 255
    || HALF_A_CHARACTER.test(music.filename)) throw invalidRequest("music");
  return { kind: music.kind, filename: music.filename };
}

function parseAdjust(value: unknown): CreateAdjust {
  if (value === undefined) return {};
  const raw = asObject(value);
  if (!raw) throw invalidRequest("adjust");
  const adjust: CreateAdjust = {};
  if (raw.pictures !== undefined) {
    adjust.pictures = CREATE_PICTURE_CHOICES.find((choice) => choice === raw.pictures);
    if (!adjust.pictures) throw invalidRequest("pictures");
  }
  if (raw.pictureCount !== undefined) {
    const count = raw.pictureCount;
    if (typeof count !== "number" || !Number.isInteger(count) || count < 1 || count > 60) throw invalidRequest("picture_count");
    adjust.pictureCount = count;
  }
  if (raw.music !== undefined) adjust.music = parseMusic(raw.music);
  if (raw.voiceSpeed !== undefined) {
    const speed = raw.voiceSpeed;
    if (typeof speed !== "number" || !(speed >= 0.85 && speed <= 1.25)) throw invalidRequest("voice_speed");
    adjust.voiceSpeed = storedVoiceSpeed(speed);
  }
  if (raw.transition !== undefined) {
    adjust.transition = CREATE_TRANSITION_CHOICES.find((choice) => choice === raw.transition);
    if (!adjust.transition) throw invalidRequest("transition");
  }
  return adjust;
}

/** `lookupOnly` needs only the attempt; everything else is checked against a closed list or a range. */
export function parsePrepareRequest(value: unknown): { attemptId: string; lookupOnly: true } | (CreatePrepareRequest & { lookupOnly: false }) {
  const body = asObject(value);
  if (!body) throw invalidRequest("request");
  const attemptId = body.attemptId;
  if (typeof attemptId !== "string" || !/^[A-Za-z0-9_-]{8,64}$/.test(attemptId)) throw invalidRequest("attempt");
  if (body.lookupOnly !== undefined && typeof body.lookupOnly !== "boolean") throw invalidRequest("lookup_only");
  if (body.lookupOnly) return { attemptId, lookupOnly: true };

  const tileId = parseCreateTile(body.tileId);
  if (!tileId) throw invalidRequest("tile");
  const target = CREATE_TARGETS.find((candidate) => candidate === body.target);
  if (!target) throw invalidRequest("target");
  const script = body.script;
  if (typeof script !== "string") throw invalidRequest("script");
  if (script.length > MAX_SCRIPT_CHARS) {
    throw new CreatePageError(400, "invalid_script", "สคริปต์ยาวเกิน 20,000 ตัวอักษร");
  }
  if (target === "job" && !script.trim()) throw new CreatePageError(400, "invalid_script", "ใส่สคริปต์ก่อนนะ");
  if (body.scriptFromAi !== undefined && typeof body.scriptFromAi !== "boolean") throw invalidRequest("script_source");
  if (body.voice !== undefined && body.voice !== "account" && !GEMINI_VOICES.some((voice) => voice.id === body.voice)) {
    throw invalidRequest("voice");
  }
  const projectId = body.projectId;
  if (projectId !== undefined && (
    typeof projectId !== "string" || projectId.length > MAX_PROJECT_ID_CHARS || HALF_A_CHARACTER.test(projectId)
  )) throw invalidRequest("project");
  return {
    lookupOnly: false,
    attemptId,
    tileId,
    target,
    script,
    scriptFromAi: body.scriptFromAi === true,
    voice: body.voice as string | undefined,
    adjust: parseAdjust(body.adjust),
    projectId,
    telemetrySession: body.telemetrySession,
  };
}

// ── The draft ──────────────────────────────────────────────────────────────

type BuiltProject = {
  draft: Draft;
  /** The style, the look and the brand of the new project row. */
  columns: Partial<Prisma.EditorProjectUncheckedCreateInput>;
  assetFence: EditorProjectBrandAssetFence | null;
  notices: string[];
};

function defaultDraft(request: CreatePrepareRequest): Draft {
  return {
    ...EDITOR_DEFAULT_DRAFT,
    autoMixProviders: [...EDITOR_DEFAULT_DRAFT.autoMixProviders],
    script: request.script,
    narrativeSourceKind: request.scriptFromAi ? "ai-script" : "creator-script",
  };
}

async function buildFromStyle(rights: Rights, style: StyleToApply, baseDraft: Draft): Promise<BuiltProject> {
  const title = scriptHeadline(String(baseDraft.script));
  const built = await buildClipStyleProject({
    userId: rights.user.id,
    style,
    // The headline is in the draft before the style: the style then gives it its look and keeps the words.
    baseDraft: title.headline ? { ...baseDraft, headlineHook: { enabled: true, ...title } } : baseDraft,
    existingProject: null,
    starterScript: "never",
    now: rights.now,
  });
  return { draft: built.draft, columns: { ...built.styleFields, ...built.lookFields }, assetFence: built.assetFence, notices: [] };
}

/** What the person chose in the finished clip; it goes over the style again. */
const OWN_CHOICES = [
  "geminiVoiceStyle", "brandSubtitleDefault", "sfxMode", "brollTransition", "bgmVolume",
  "brollSource", "mixPreset", "autoMixProviders", "brollRegionPreference", "brollVisualStyle",
] as const;
/** Of these, "not there" is a choice too. */
const OWN_CHOICES_OR_NONE = ["ttsSpeed", "motionThemeId", "motionMascot"] as const;

type SubtitleSource = { id: string; pendingEditJson: string | null; activeExportJobId: string | null };

/** The subtitles as the person last had them: edits not exported yet, else those of the export. */
async function lastSubtitles(userId: string, row: SubtitleSource): Promise<Record<string, unknown> | null> {
  const pending = parsePendingEditDraft(row.pendingEditJson);
  if (pending) return pending;
  if (!row.activeExportJobId) return null;
  const job = await prisma.videoJob.findFirst({
    where: { id: row.activeExportJobId, userId, projectId: row.id, type: "export", status: "done" },
    select: { outputJson: true },
  });
  return asObject(parseDraft(job?.outputJson ?? null)?.editSnapshot);
}

/** Taken back when the person chooses the pictures. */
const AI_PICTURES_GONE = "แบบเดิมใช้ภาพ AI ตอนนี้ใช้ภาพสต็อกแทน";

async function buildFromLastClip(rights: Rights, last: LastClip, baseDraft: Draft): Promise<BuiltProject> {
  const { user } = rights;
  const { source } = last;
  const { draft: carried, columns, fallbacks } = await carryOverFromProject(user.id, user, last.row, {
    subtitles: await lastSubtitles(user.id, last.row),
    aiImagesAllowed: canUseAiImages(rights.aiImages),
    keepAiImagesAndSpeed: true,
  });
  const style = await openLastStyle(rights, last.row);
  let project: BuiltProject;
  if (style) {
    project = await buildFromStyle(rights, style, baseDraft);
    for (const field of OWN_CHOICES) {
      if (carried[field] !== undefined) project.draft[field] = carried[field];
    }
    for (const field of OWN_CHOICES_OR_NONE) {
      if (carried[field] !== undefined) project.draft[field] = carried[field];
      else delete project.draft[field];
    }
  } else {
    const { script, narrativeSourceKind } = baseDraft;
    project = { draft: { ...carried, script, narrativeSourceKind }, columns, assetFence: null, notices: [] };
  }
  project.draft.headlineHook = lastHeadline(source, project.draft) ?? project.draft.headlineHook;
  const usedAiImages = !isMotionThemeId(source.motionThemeId)
    && (source.brollSource === "kie-image" || source.brollSource === "automix");
  if (usedAiImages && last.facts.pictures.source === "stock") {
    project.notices.push(AI_PICTURES_GONE);
  }
  // The style may have brought the logo of the brand.
  if (fallbacks.includes(LOGO_NOT_COPIED) && !project.draft.logoOverlay) project.notices.push(LOGO_NOT_COPIED);
  return project;
}

/** The headline of the last clip with the words of the new script. One that was switched off stays off. */
function lastHeadline(source: Draft, draft: Draft) {
  const old = asObject(source.headlineHook);
  const title = scriptHeadline(String(draft.script));
  if (!old && !title.headline) return null;
  const enabled = old?.enabled !== false;
  const verticalPos = asObject(draft.brandSubtitleDefault)?.verticalPos;
  // These belong to the words and the pictures of the last clip, not to how its headline looks.
  const itsOwn = { typed: undefined, paperInk: undefined, accent: undefined, shade: undefined, leaveAtMs: undefined };
  return normalizeHeadlineHook(
    {
      ...(old ? unplacedTitle(old) : { look: CURRENT_LOOK }), ...itsOwn, enabled, ...title,
      subheadline: "", headlineFromScript: enabled && !title.headline ? true : undefined,
    },
    60_000,
    typeof verticalPos === "number" ? verticalPos : undefined,
  );
}

/** The style of the last clip when this account may still use it. */
async function openLastStyle(rights: Rights, row: LastClip["row"]): Promise<StyleToApply | null> {
  const slug = row.appliedStyleSlug;
  if (!slug) return null;
  try {
    const style = await openStyleToApply({
      userId: rights.user.id, slug, exampleClip: EXAMPLE_STYLES.has(slug), now: rights.now,
      useBrandColorsOverride: parseDraft(row.appliedStyleSnapshotJson)?.useBrandColorsOverride === true,
    });
    const { recipe } = style.snapshot;
    // Create makes no clip with a presenter or with own footage, and a single insert is not a look.
    return recipe.kind === "clip_style" && recipe.presentationMode === "faceless" ? style : null;
  } catch (error) {
    if (error instanceof StyleCommunityAccessError) return null;
    throw error;
  }
}

/** Refuses a clip that needs AI pictures the account cannot have. Nothing is made quietly with other pictures. */
function requireAiImages({ aiImages }: Rights) {
  if (canUseAiImages(aiImages)) return;
  throw aiImages.paidBy === "trial"
    ? new CreatePageError(403, "trial_allowance_exhausted", "ใช้ภาพ AI ของช่วงทดลองครบแล้ว เลือกแนวอื่นหรือใช้ภาพสต็อกได้")
    : new CreatePageError(403, "plan_required", "แนวนี้ใช้ภาพ AI ใช้ได้ในแผน Pro");
}

/** A track that is there today: a system track, or one of this person's own. */
async function trackExists(userId: string, { kind, filename }: NonNullable<CreateAdjust["music"]>): Promise<boolean> {
  const track = kind === "system"
    ? await prisma.music.findFirst({ where: { filename }, select: { id: true } })
    : await prisma.userMusic.findFirst({ where: { filename, userId }, select: { id: true } });
  return Boolean(track);
}

/** The music of the last clip: null = without music, undefined = none was chosen or it is gone. */
async function lastMusic(userId: string, source: Draft): Promise<CreateAdjust["music"]> {
  // A change after the clip was made counts; the draft then holds a library path instead of a file name.
  const edit = normalizeBackgroundMusicEdit(source.backgroundMusic);
  if (edit ? edit.track === null : source.musicTrack === null) return null;
  const music = edit
    ? backgroundMusicTrackFilename(edit.track)
    : typeof source.musicTrack === "string" && source.musicTrack
      ? { filename: source.musicTrack, kind: source.musicTrackKind === "user" ? "user" as const : "system" as const }
      : null;
  return music && await trackExists(userId, music) ? music : undefined;
}

/**
 * Puts a real track in the draft. The editor picks one when it opens a project that only has a mood; a clip
 * from Create, and its retry on the waiting page, start without the editor.
 */
async function setMusic(rights: Rights, draft: Draft, last: LastClip | null, asked: CreateAdjust["music"]) {
  const userId = rights.user.id;
  if (asked && !await trackExists(userId, asked)) {
    throw new CreatePageError(400, "music_not_found", "ไม่พบเพลงนี้แล้ว ลองเลือกเพลงอื่น");
  }
  const music = asked === undefined && last ? await lastMusic(userId, last.source) : asked;
  if (music === null) {
    draft.musicTrack = null;
  } else if (music) {
    draft.musicTrack = music.filename;
    draft.musicTrackKind = music.kind;
  } else {
    // The same list and the same pick as the editor.
    const tracks = await prisma.music.findMany({ orderBy: { createdAt: "desc" }, select: { filename: true, mood: true } });
    draft.musicTrack = pickDefaultMusicTrack(tracks, draft.musicMoodDefault as MusicMood | null | undefined) ?? "";
    draft.musicTrackKind = "system";
  }
}

async function buildProject(rights: Rights, request: CreatePrepareRequest): Promise<BuiltProject> {
  const { tileId, adjust, script, target } = request;
  const baseDraft = defaultDraft(request);
  let last: LastClip | null = null;
  let project: BuiltProject;
  let clip: ClipFacts;
  if (tileId === "last") {
    last = await findLastClip(rights);
    if (!last) throw new CreatePageError(404, "last_clip_missing", "ยังไม่มีคลิปเดิมให้ทำตาม เลือกตัวอย่างอื่นได้เลย");
    project = await buildFromLastClip(rights, last, baseDraft);
    clip = last.facts;
  } else {
    const style = isCatalogTile(tileId) ? await openCatalogStyle(rights, tileId) : await openStyleToApply({
      userId: rights.user.id, slug: CREATE_EXAMPLES[tileId].styleSlug, exampleClip: true, now: rights.now,
    });
    if (style.detail.status !== "published") {
      throw new CreatePageError(404, "item_unavailable", "แนวนี้ยังไม่เปิดให้ใช้ เลือกแนวอื่นได้เลย");
    }
    project = await buildFromStyle(rights, style, baseDraft);
    const { draft } = project;
    clip = {
      pictures: picturesOf(draft, rights.mixIsAlwaysRecommended), pictureCount: null, voiceSpeed: storedVoiceSpeed(draft.ttsSpeed),
    };
  }
  const { draft } = project;
  const { pictures } = chosenPictures(clip, adjust);
  if (pictures.weights.ai > 0) requireAiImages(rights);
  if (adjust.pictures) {
    setPictures(draft, adjust.pictures);
    project.notices = project.notices.filter((notice) => notice !== AI_PICTURES_GONE);
  }

  setVoice(draft, request.voice === undefined ? last?.voice ?? rights.voice
    : request.voice === "account" ? rights.voice : geminiVoice(request.voice));
  if (adjust.voiceSpeed === 1) delete draft.ttsSpeed;
  else if (adjust.voiceSpeed) draft.ttsSpeed = adjust.voiceSpeed;
  if (adjust.transition) draft.brollTransition = adjust.transition;
  await setMusic(rights, draft, last, adjust.music);
  // The number the page shows is the number that goes out. An own clip has no script to count from.
  draft.targetClipCount = countPictures({ aiImages: rights.aiImages, clip, adjust, script: target === "upload" ? "" : script });
  draft.createTile = tileId;
  if (target === "upload") {
    // Last: a style always opens on "script".
    draft.mode = "upload";
    // Nobody knows its words yet, and the name of the last clip or of the style is not its name.
    draft.projectTitle = baseDraft.projectTitle;
  } else {
    // Its own words, not the name of the style: many clips of one style are told apart in every list.
    draft.projectTitle = createHeadline(script) || draft.projectTitle;
    shortenHeadline(draft, script);
  }
  return project;
}

/** From this length on, the time that a style or the last clip gives the headline stays as it is. */
const SHORT_CLIP_MS = 30_000;

/**
 * Subtitles near the headline are not drawn while it stands. Styles are applied before anybody knows how long the clip
 * gets and count on a minute; on a short clip that would hide such subtitles for half of it.
 */
function shortenHeadline(draft: Draft, script: string) {
  const hook = asObject(draft.headlineHook);
  const clipMs = estimateScriptPacedDurationSec(script, { ttsSpeed: storedVoiceSpeed(draft.ttsSpeed) }) * 1000;
  if (!hook || !(clipMs > 0) || clipMs >= SHORT_CLIP_MS) return;
  const most = autoHeadlineHookDurationMs(clipMs);
  draft.headlineHook = { ...hook, durationMs: typeof hook.durationMs === "number" ? Math.min(hook.durationMs, most) : most };
}

// ── Storing it ─────────────────────────────────────────────────────────────

/** The job of one attempt: the page sends this key to the jobs route. */
export function createJobKey(attemptId: string): string {
  return `create-${attemptId}`;
}

/** Nobody comes near this: every step is a project that made a clip, holds another one or was put away. */
const MOST_PROJECTS_OF_ONE_REQUEST = 50;

/**
 * The project ids of one request, in the order they are tried. The same request of the same attempt and person
 * always gives the same project and a changed one gives another, so a job request that comes late still finds its
 * own words and look. `projectId` and the telemetry session say nothing about the clip and do not count.
 */
function createProjectIds(userId: string, request: CreatePrepareRequest): string[] {
  const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
  const clip = hash([userId, { ...request, projectId: undefined, telemetrySession: undefined }]);
  return Array.from({ length: MOST_PROJECTS_OF_ONE_REQUEST }, (_, index) => `create_${hash([clip, index]).slice(0, 32)}`);
}

function jobOfAttempt(client: Prisma.TransactionClient, userId: string, attemptId: string) {
  return client.videoJob.findUnique({
    where: { userId_idempotencyKey: { userId, idempotencyKey: createJobKey(attemptId) } },
    select: { id: true, projectId: true },
  });
}

/** An earlier project may be filled again only when Create made it for this person and no clip came of it. */
async function canBeFilledAgain(client: Prisma.TransactionClient, userId: string, project: {
  id: string; userId: string; status: string; latestVideoId: string | null; draftJson: string | null;
}): Promise<boolean> {
  if (project.userId !== userId || project.status !== "draft" || project.latestVideoId) return false;
  if (!parseCreateTile(parseDraft(project.draftJson)?.createTile)) return false;
  const jobs = await client.videoJob.count({
    where: { projectId: project.id, status: { in: [...VIDEO_JOB_INFLIGHT_STATUSES, "done"] } },
  });
  return jobs === 0;
}

/** Everything an earlier filling may have left in the row. */
const EMPTY_PROJECT = {
  activeJobId: null, activeExportJobId: null, brandProfileRevisionId: null,
  projectLookJson: null, projectLookUpdatedAt: null,
  treatmentPresetId: null, treatmentPresetVersion: null, treatmentPinSource: null, treatmentPinnedAt: null,
  brandVisualPinAdmittedCohort: null, brandVisualPinAdmittedAt: null,
  appliedStyleSlug: null, appliedStyleVersion: null, appliedStyleSnapshotJson: null, appliedStyleAt: null,
} as const;

type StoredProject = { projectId: string; created: boolean } | { projectId: string | null; jobId: string };

/** One transaction: the job of this attempt is looked for once more, then one project is filled or made. */
async function storeProject(rights: Rights, request: CreatePrepareRequest, project: BuiltProject): Promise<StoredProject> {
  const userId = rights.user.id;
  const data = {
    title: sanitizeEditorProjectTitle(project.draft.projectTitle),
    draftJson: encodeEditorProjectDraft(project.draft),
    lastOpenedAt: rights.now,
    ...project.columns,
  };
  const ownIds = createProjectIds(userId, request);
  return withTransientSqliteRetry(() => prisma.$transaction(async (tx) => {
    const job = await jobOfAttempt(tx, userId, request.attemptId);
    if (job) return { projectId: job.projectId, jobId: job.id };
    const stored = async (projectId: string, created: boolean) => {
      await advanceEditorProjectBrandAsset(tx, userId, project.assetFence);
      return { projectId, created };
    };
    for (const id of request.projectId ? [request.projectId, ...ownIds] : ownIds) {
      const existing = await tx.editorProject.findUnique({
        where: { id }, select: { id: true, userId: true, status: true, latestVideoId: true, draftJson: true },
      });
      if (existing) {
        if (!await canBeFilledAgain(tx, userId, existing)) continue;
        // The page names a project only while no job request can be on its way to it. One that it did not name and
        // that was filled with another clip since may be waiting for exactly that: it is left alone.
        if (id !== request.projectId && existing.draftJson !== data.draftJson) continue;
        await tx.editorProject.update({ where: { id }, data: { ...EMPTY_PROJECT, ...data, draftRevision: { increment: 1 } } });
        return stored(id, false);
      }
      if (id === request.projectId) continue;
      await tx.editorProject.create({ data: { ...data, id, userId, status: "draft" } });
      return stored(id, true);
    }
    throw new CreatePageError(409, "attempt_used_up", "ยังเริ่มไม่ได้ ลองโหลดหน้านี้ใหม่");
  }));
}

/** Another request took the logo, or the same new row, a moment earlier: work it out again. */
function isLostRace(error: unknown): boolean {
  return (error instanceof EditorProjectBrandAssetError && error.code === "brand_asset_lifecycle_conflict")
    || (error as { code?: unknown })?.code === "P2002";
}

/** Always with the numbers of now: the page counts with them before it asks for a job. */
export type CreatePrepareAnswer = CreateNumbers & (
  | { projectId: string; draft: Draft; notices: string[]; hasPersistedVisualPin: boolean }
  /** The clip this attempt already started. Nothing was written. */
  | { projectId: string | null; jobId: string }
  /** The answer to `lookupOnly` when none has started. */
  | { projectId: null; jobId: null }
);

export async function prepareCreateProject(user: User, body: unknown): Promise<CreatePrepareAnswer> {
  const request = parsePrepareRequest(body);
  const started = await jobOfAttempt(prisma, user.id, request.attemptId);
  if (started) return { projectId: started.projectId, jobId: started.id, ...await peekNumbers(user) };
  if (request.lookupOnly) return { projectId: null, jobId: null, ...await peekNumbers(user) };

  const rights = await readRights(user, new Date());
  if (request.target === "upload" && requiresFirstClipScript(await resolveFirstClipPath(user))) {
    throw new CreatePageError(400, "first_clip_script_required", "คลิปแรกเริ่มจากสคริปต์ก่อน คลิปต่อไปใช้คลิปของคุณได้");
  }
  for (let attempt = 1; ; attempt += 1) {
    const project = await buildProject(rights, request);
    let stored: StoredProject;
    try {
      stored = await storeProject(rights, request, project);
    } catch (error) {
      if (attempt >= 3 || !isLostRace(error)) throw error;
      continue;
    }
    if ("jobId" in stored) return { ...stored, ...await peekNumbers(user) };
    if (stored.created && request.tileId !== "last") {
      await recordStyleApplied({
        userId: user.id,
        projectId: stored.projectId,
        slug: isCatalogTile(request.tileId) ? catalogChoice(request.tileId).slug : CREATE_EXAMPLES[request.tileId].styleSlug,
        telemetrySession: request.telemetrySession,
      });
    }
    const [minutes, credits] = await Promise.all([readMinutes(user.id), readCredits(user.id)]);
    return {
      minutes,
      credits,
      aiImages: rights.aiImages,
      projectId: stored.projectId,
      draft: project.draft,
      notices: project.notices,
      hasPersistedVisualPin: Boolean(project.columns.projectLookJson || project.columns.brandProfileRevisionId),
    };
  }
}
