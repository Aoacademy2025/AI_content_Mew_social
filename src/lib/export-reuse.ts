import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import type { VideoJob } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { canManageBrandMark, getBrandAssetPath } from "@/lib/brand-assets.server";
import type { EditorExportSnapshot } from "@/lib/editor-export-snapshot";
import { normalizeTrustedLogoRenderInput } from "@/lib/logo-export.server";
import { normalizeLogoOverlayConfig } from "@/lib/logo-overlay";
import { resolveProjectMediaState } from "@/lib/media-retention";
import { EXPORT_REUSE_IDEMPOTENCY_PREFIX } from "@/lib/mcp/chain-key";
import {
  clearPendingEditDraftIfRevision,
  draftHasBrollChanges,
  parsePendingEditDraft,
} from "@/lib/mcp/pending-edit-draft";
import { parseVideoJobOutput } from "@/lib/mcp/video-job";
import { LOANWORD_STORE_KEY, parseLoanwordStore } from "@/lib/thai-loanwords-runtime";

/**
 * "The same file is not made twice" (plan 2026-12-24, section 2): the export that already holds
 * exactly the content of a new request.
 *
 * A mistake here puts the wrong content in a customer's file, so the comparison only ever errs
 * one way. The whole burn config and the whole editor snapshot are compared, so a field this
 * module does not know counts as a difference; what the server decides later (watermark, music it
 * had to leave out, the Thai word list) is read from the burn that was really made; and anything
 * missing, unreadable, gone or about to expire means a normal export.
 */

const HOUR_MS = 60 * 60 * 1000;
const MAX_CANDIDATES = 50;
/**
 * A deploy may change how the same content looks when it is burned, and nothing stored says so.
 * Paid files live up to 14 days; after three days the file is made again.
 */
const MAX_BURN_AGE_MS = 72 * HOUR_MS;
/**
 * The comparing is one piece of work that lets no other request in, so it stays with what a clip
 * can really be: a usual one has about 12,000 characters, a draft may have 256 KB. Anything longer
 * is made as usual.
 */
const MAX_COMPARED_CHARS = 256 * 1024;
/** Everything a stored export input may hold (see `enqueueEditorExport`). */
const KNOWN_INPUT_KEYS = new Set([
  "mode", "sourceJobId", "subtitleOverlayConfig", "editSnapshot", "exportWordList",
  // Not in the file: the Gallery row's text and scene count, and links to the chain or draft.
  "exportScript", "exportSceneCount", "mcpChainExport", "mcpRootJobId", "mcpMustBeFree", "mcpPendingEditRevision",
]);
/** The process that wraps the cards re-reads the word list every 10 minutes (`startLoanwordRefresh`). */
const WORD_LIST_SETTLED_MS = 15 * 60 * 1000;

type JsonObject = Record<string, unknown>;

export type ExportContent = {
  sourceJobId: string;
  /** Burn config without the logo, plus editor snapshot, as canonical JSON. */
  body: string;
  /** Hash of the picture, position, size and opacity; null = no logo. */
  logo: string | null;
  /** The texts to be burned, for the Thai word list. */
  overlay: JsonObject;
};

function isRecord(value: unknown): value is JsonObject {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (!isRecord(value)) return value;
  return Object.fromEntries(Object.keys(value).sort().map((key) => [key, sortKeys(value[key])]));
}

/** The JSON the database would hold, with its keys in one order. */
function canonical(value: unknown): string {
  return JSON.stringify(sortKeys(JSON.parse(JSON.stringify(value))));
}

function sha256(value: string | Buffer): string {
  return createHash("sha256").update(value).digest("hex");
}

function bodyOf(overlay: JsonObject, editSnapshot: unknown): string {
  const rest = { ...overlay };
  delete rest.logoOverlay;
  return canonical({ overlay: rest, editSnapshot });
}

async function logoOf(filePath: string, logo: { position: string; sizePct: number; opacity: number }): Promise<string> {
  return canonical([sha256(await readFile(filePath)), logo.position, logo.sizePct, logo.opacity]);
}

/**
 * What the requested export would burn, or null when it cannot be compared. A logo that staging
 * would refuse (no right to it, malformed, not found) is null too: the normal path then answers.
 */
export async function describeRequestedExport(input: {
  /** What staging would be given: whose logo, and the right to use it. */
  logoStaging: () => Promise<{ userId: string; plan: string; brandVisualAllowed: boolean; rawLogoOverlay: unknown }>;
  sourceJobId: string;
  /** After the server's own changes to it, without the logo. */
  overlay: JsonObject;
  editSnapshot: EditorExportSnapshot | null | undefined;
}): Promise<ExportContent | null> {
  if (!input.editSnapshot) return null;
  const body = bodyOf(input.overlay, input.editSnapshot);
  if (body.length > MAX_COMPARED_CHARS) return null;
  let logo: string | null = null;
  const staging = await input.logoStaging();
  const raw = staging.rawLogoOverlay;
  if (isRecord(raw) && raw.enabled === true) {
    const config = normalizeLogoOverlayConfig(raw);
    if (!config || config.position !== raw.position || typeof raw.sizePct !== "number" || typeof raw.opacity !== "number") return null;
    if (!canManageBrandMark(staging.plan, staging.brandVisualAllowed)) return null;
    const filePath = await getBrandAssetPath(staging.userId, config.assetId);
    if (!filePath) return null;
    try {
      logo = await logoOf(filePath, config);
    } catch {
      return null;
    }
  }
  return { sourceJobId: input.sourceJobId, body, logo, overlay: { ...input.overlay } };
}

/** Does this stored export input hold the same content? */
async function holdsContent(stored: unknown, content: ExportContent): Promise<boolean> {
  if (!isRecord(stored) || Object.keys(stored).some((key) => !KNOWN_INPUT_KEYS.has(key))) return false;
  const overlay = stored.subtitleOverlayConfig;
  if (stored.mode !== "export" || stored.sourceJobId !== content.sourceJobId || !isRecord(overlay) || !isRecord(stored.editSnapshot)) return false;
  if (bodyOf(overlay, stored.editSnapshot) !== content.body) return false;
  const logo = normalizeTrustedLogoRenderInput(overlay.logoOverlay);
  if (logo === undefined) return content.logo === null;
  if (logo === null || content.logo === null) return false;
  // The snapshot's file name is new for every export; only its bytes say which picture it is.
  const snapshotPath = path.join(process.cwd(), "public", "renders", path.posix.basename(logo.src));
  return (await logoOf(snapshotPath, logo)) === content.logo;
}

type WordList = { updatedAt: Date; inThisClip: string } | null;

/** The Thai word list decides where a burned line breaks: its entries that occur in these texts. */
async function wordListFor(overlay: JsonObject): Promise<WordList> {
  const row = await prisma.siteConfig.findUnique({ where: { key: LOANWORD_STORE_KEY } });
  if (!row) return null;
  const store = parseLoanwordStore(row.value);
  const compact = (text: string) => text.replace(/[\s\u200B-\u200D\u2060\uFEFF]/gu, "");
  const texts: string[] = [];
  const collect = (value: unknown): void => {
    if (typeof value === "string") texts.push(compact(value));
    else if (value && typeof value === "object") Object.values(value).forEach(collect);
  };
  collect(overlay);
  // One search per word. No cleaned text or word holds a line break, so nothing is found across two texts.
  const allTexts = texts.join("\n");
  const occurring = (words: readonly string[]) =>
    [...new Set(words)].filter((word) => allTexts.includes(compact(word))).sort();
  return {
    updatedAt: row.updatedAt,
    inThisClip: sha256(canonical([occurring(store.words), occurring(store.compounds ?? []), occurring(store.denylist)])),
  };
}

/**
 * Stored on the export's input so a later request can tell that the list changed only in words
 * this clip does not use (it is rewritten every night). Absent while a change may still be on its
 * way to every process.
 */
export async function exportWordListStamp(content: ExportContent): Promise<string | undefined> {
  const list = await wordListFor(content.overlay);
  return list && Date.now() - list.updatedAt.getTime() > WORD_LIST_SETTLED_MS ? list.inThisClip : undefined;
}

/** Did this burn use what the server would use today for the parts the request does not say? */
function burnedAsToday(
  burn: { payload: string; createdAt: Date },
  stored: JsonObject,
  today: { watermark: boolean; words: WordList },
): boolean {
  const payload: unknown = JSON.parse(burn.payload);
  if (!isRecord(payload) || payload.watermark !== today.watermark || !isRecord(payload.resolvedSubtitleConfig)) return false;
  // Music that could not be played is left out without an error.
  const asked = stored.subtitleOverlayConfig as JsonObject;
  const burned = payload.resolvedSubtitleConfig;
  if (asked.bgmFile && !burned.bgmFile) return false;
  if (isRecord(asked.audioMix) && asked.audioMix.bgmFile && !(isRecord(burned.audioMix) && burned.audioMix.bgmFile)) return false;
  return !today.words
    || burn.createdAt.getTime() - today.words.updatedAt.getTime() > WORD_LIST_SETTLED_MS
    || stored.exportWordList === today.words.inThisClip;
}

/** The finished file is on our server and in the person's Gallery for at least another hour. */
async function fileStays(job: VideoJob, output: { videoUrl: string; tiktokSoundVideoUrl?: string }, wantsSecondFile: boolean): Promise<boolean> {
  const inAnHour = new Date(Date.now() + HOUR_MS);
  const urls = wantsSecondFile ? [output.videoUrl, output.tiktokSoundVideoUrl] : [output.videoUrl];
  for (const videoUrl of urls) {
    if (!videoUrl || !/^\/(api\/)?renders\//.test(videoUrl)) return false;
    const media = await resolveProjectMediaState({ videoUrl, mediaExpiresAt: job.mediaExpiresAt, now: inAnHour });
    if (media.status !== "available") return false;
  }
  if (!job.videoId) return false;
  const video = await prisma.video.findFirst({
    where: { id: job.videoId, userId: job.userId, videoUrl: output.videoUrl },
    select: { expiresAt: true },
  });
  return !!video?.expiresAt && video.expiresAt > inAnHour;
}

async function usable(job: VideoJob, content: ExportContent, today: { watermark: boolean; words: WordList }): Promise<boolean> {
  // Beside the same content there are only a script, the logo's file name and a few ids.
  if (job.inputJson.length > 2 * MAX_COMPARED_CHARS) return false;
  const stored = JSON.parse(job.inputJson) as JsonObject;
  if (!(await holdsContent(stored, content))) return false;
  const burnOf = { parentJobId: job.id, userId: job.userId, type: "BURN" };
  if (job.status === "done") {
    const output = parseVideoJobOutput(job.outputJson);
    if (!output?.videoUrl) return false;
    const burn = await prisma.renderJob.findFirst({ where: { ...burnOf, status: "DONE", videoUrl: output.videoUrl } });
    return !!burn && Date.now() - burn.createdAt.getTime() < MAX_BURN_AGE_MS
      && burnedAsToday(burn, stored, today)
      && await fileStays(job, { ...output, videoUrl: output.videoUrl }, content.overlay.dualTikTokExport === true);
  }
  const burn = await prisma.renderJob.findFirst({ where: burnOf, orderBy: { createdAt: "desc" } });
  // No burn yet: it will be made with today's rules.
  if (!burn) return true;
  return ["QUEUED", "RUNNING", "DONE"].includes(burn.status) && burnedAsToday(burn, stored, today);
}

/** The newest export of this content in the project that can be given instead of a new one. */
export async function findReusableExport(userId: string, projectId: string, content: ExportContent): Promise<VideoJob | null> {
  const candidates = await prisma.videoJob.findMany({
    where: {
      userId,
      projectId,
      type: "export",
      status: { in: ["queued", "processing", "done"] },
      inputJson: { contains: content.sourceJobId },
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: MAX_CANDIDATES,
    select: { id: true },
  });
  if (candidates.length === 0) return null;
  // The render route decides the watermark from the stored plan, so read it the same way.
  const account = await prisma.user.findUnique({ where: { id: userId }, select: { plan: true } });
  if (!account) return null;
  const today = { watermark: account.plan === "FREE", words: await wordListFor(content.overlay) };
  for (const { id } of candidates) {
    try {
      const job = await prisma.videoJob.findFirst({ where: { id, userId } });
      if (job && await usable(job, content, today)) return job;
    } catch (error) {
      console.warn(`[export-reuse] job ${id} cannot be compared:`, (error as { code?: string })?.code ?? (error as Error)?.name);
    }
  }
  return null;
}

/**
 * The key a new export of this content is stored under: the next free number after the older ones
 * the rules refused. Two presses that both found nothing get the same key, and the database's
 * unique index lets one of them in. Read it BEFORE the search: read after it, the second press
 * could see the first one's row here, take the next number and make a second file.
 */
export async function nextExportReuseKey(userId: string, content: ExportContent): Promise<string> {
  const prefix = `${EXPORT_REUSE_IDEMPOTENCY_PREFIX}${content.sourceJobId}:${sha256(canonical([content.body, content.logo]))}:`;
  const taken = await prisma.videoJob.findMany({
    where: { userId, idempotencyKey: { startsWith: prefix } },
    select: { idempotencyKey: true },
  });
  const numbers = taken.map((row) => Number(row.idempotencyKey?.slice(prefix.length))).filter(Number.isSafeInteger);
  return `${prefix}${Math.max(-1, ...numbers) + 1}`;
}

/**
 * Clearing a draft that still holds picture changes starts it again from the project's NEWEST
 * export (`clearPendingEditDraftIfRevision`). With an older file as the answer that would bring
 * another export's text into the draft.
 */
async function clearingWouldMixExports(userId: string, projectId: string, jobId: string): Promise<boolean> {
  const project = await prisma.editorProject.findFirst({ where: { id: projectId, userId }, select: { pendingEditJson: true } });
  const draft = parsePendingEditDraft(project?.pendingEditJson ?? null);
  if (!draft || !draftHasBrollChanges(draft)) return false;
  const newest = await prisma.videoJob.findFirst({
    where: { userId, projectId, type: "export", status: "done" },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: { id: true },
  });
  return newest?.id !== jobId;
}

export type ExportHandover = "given" | "changed" | "unsuitable";

/**
 * Make the found export the project's current one, as its own finish (or start) would have.
 * "changed": it stopped running since the search, search again. "unsuitable": make a new one.
 */
export async function giveExistingExport(input: {
  userId: string;
  projectId: string;
  job: VideoJob;
  /** The draft revision this request confirmed; the draft is cleared at it. */
  draftRevision: number | undefined;
}): Promise<ExportHandover> {
  const { userId, projectId, job, draftRevision } = input;
  const project = { id: projectId, userId, status: { not: "archived" } };
  if (job.status !== "done") {
    // Its own finish clears the draft and moves the project on.
    return prisma.$transaction(async (tx) => {
      const running = await tx.videoJob.count({ where: { id: job.id, userId, status: { in: ["queued", "processing"] } } });
      if (running === 0) return "changed";
      await tx.editorProject.updateMany({
        where: project,
        data: { activeExportJobId: job.id, status: "exporting", lastOpenedAt: new Date() },
      });
      return "given";
    });
  }
  if (draftRevision !== undefined && await clearingWouldMixExports(userId, projectId, job.id)) return "unsuitable";
  await prisma.editorProject.updateMany({
    where: project,
    data: { activeExportJobId: job.id, latestVideoId: job.videoId, status: "exported", lastOpenedAt: new Date() },
  });
  if (draftRevision !== undefined) {
    // Best effort, as after a finished export: a draft that stays is only applied again.
    await clearPendingEditDraftIfRevision(userId, projectId, draftRevision).catch((error) => {
      console.warn(`[export-reuse] job ${job.id} could not clear the pending edit draft:`, error);
    });
  }
  return "given";
}
