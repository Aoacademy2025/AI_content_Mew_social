import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { withTransientSqliteRetry } from "@/lib/sqlite-retry";
import { normalizeEditorExportDraft, sameSubtitleFields, subtitleFields } from "@/lib/editor-export-snapshot";
import { MAX_EDITOR_PROJECT_DRAFT_BYTES } from "@/lib/editor-projects";
import { normalizeSubtitleStylePresetConfig } from "@/lib/editor-style-preset-contract";
import { resolveMcpChain } from "@/lib/mcp/chain-export";
import {
  agentChangesOf, bindTimelineTitle,
  discardPendingEditDraft,
  firstCreateJob,
  freeOnlyAfter,
  latestExportSnapshot,
  nextAgentChanges,
  parsePendingEditDraft,
  pendingEditDraftJson,
  sameJson,
  savePendingEditDraft,
  windowRows,
  type AgentChanges,
  type PendingEditDraft,
} from "@/lib/mcp/pending-edit-draft";
import { addsStructure } from "@/lib/broll-window-structure";
import { mergeSentWindows, parseSentWindows, type SentWindow } from "@/lib/pending-broll-media.server";
import { normalizeBackgroundMusicEdit } from "@/lib/background-music";
import { isBrollTransition, type BrollTransition } from "@/lib/broll-window-style";
import { backgroundMusicVoiceFile, VOICE_UNAVAILABLE } from "./background-music.server";
import { isVoiceVolume } from "./background-music";
import { savedHeadlineHook, titleInLook } from "@/lib/headline-hook";
import { normalizeLogoOverlayConfig } from "@/lib/logo-overlay";
import { CURRENT_LOOK, isCurrentLook, lookField } from "@/lib/look";
import { resolvedMcpSubtitleDesignFromInput, type ResolvedMcpSubtitleJobInput } from "@/lib/mcp/orchestrator-steps";
import { parseVideoJobOutput } from "@/lib/mcp/video-job";
import { VIDEO_JOB_INFLIGHT_STATUSES } from "@/lib/mcp/video-job-status";
import { effectiveSfxMode, isSfxMode } from "@/lib/transition-sfx";

/**
 * The web editor as a second writer of the Pending Edit Draft (ADR 0064 amendment, 2026-12-23).
 *
 * It owns five fields: captions, card colours, subtitle style, card length and tail hold. A save may
 * also bring picture changes (`windows`, by window: the ones not sent stay), how one picture gives way
 * to the next in the whole clip (`brollTransition`; null: as the clip was made) and, over an agent's
 * draft, headline, logo and music (`overlays`; in the creator's own draft those are the project's).
 * Over an agent's draft it replaces what it brings and nothing else; with no draft for the current
 * base it creates a `webOnly` one. Every write is a compare-and-swap on `pendingEditRevision`,
 * so a save never lands on top of an edit the browser has not seen, and is whole or not at all.
 */

export const WEB_SUBTITLE_DRAFT_MAX_BYTES = 256 * 1024;

/** The request body as text, or null once it passes the limit (nothing more is read then). */
export async function readDraftBody(req: Request): Promise<string | null> {
  if (Number(req.headers.get("content-length")) > WEB_SUBTITLE_DRAFT_MAX_BYTES) return null;
  if (!req.body) return "";
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  const reader = req.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return Buffer.concat(chunks).toString("utf8");
    bytes += value.byteLength;
    if (bytes > WEB_SUBTITLE_DRAFT_MAX_BYTES) {
      await reader.cancel().catch(() => {});
      return null;
    }
    chunks.push(value);
  }
}

export type SaveWebSubtitleDraftError =
  | "disabled"
  | "invalid_draft"
  | "invalid_windows"
  | "invalid_window_media"
  | "voice_unavailable"
  | "invalid_overlays"
  | "draft_too_large"
  | "not_found"
  | "no_active_job"
  | "base_changed"
  | "render_in_flight"
  | "draft_elsewhere"
  | "stale_revision";

export type SaveWebSubtitleDraftResult =
  // `agentChanges`: what is left of the agent's after this save, when `windows`, `brollTransition` or
  // `overlays` were sent over an agent's draft.
  | { ok: true; revision: number; webOnly: boolean; agentChanges?: AgentChanges }
  | { ok: false; status: 400 | 404 | 409 | 413 | 503; error: SaveWebSubtitleDraftError; message?: string };

function refuse(
  status: 400 | 404 | 409 | 413 | 503,
  error: SaveWebSubtitleDraftError,
): SaveWebSubtitleDraftResult {
  return { ok: false, status, error };
}

type SubtitleFields = Pick<
  PendingEditDraft,
  "captions" | "captionOverrides" | "subtitleConfig" | "cardLen" | "tailHoldMs"
>;

type Overlays = Pick<PendingEditDraft, "headlineHook" | "logoOverlay" | "backgroundMusic" | "voiceVolume">;

type ParsedInput = {
  baseJobId: string;
  expectedRevision: number | null;
  fields: SubtitleFields;
  /** The page says which look the captions have (`null` = the one from before the numbers). */
  namesLook: boolean;
  windows: SentWindow[] | undefined;
  /** Null: taken away. */
  brollTransition: BrollTransition | null | undefined;
  /** Only the fields that were sent; undefined in one of them = taken away. */
  overlays: Overlays | undefined;
  /** The detailed editor saves: what this changes of the pictures never costs a minute (`FreeOnlyChanges`). */
  freeOnly: boolean;
};

/** Read by the same rules as a stored draft. Null when a field is there and is not what it says. */
function parseOverlays(value: unknown, verticalPos: number): Overlays | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const read = {
    headlineHook: (raw: unknown) => savedHeadlineHook(raw, 86_400_000, verticalPos),
    logoOverlay: normalizeLogoOverlayConfig,
    backgroundMusic: normalizeBackgroundMusicEdit,
    voiceVolume: (raw: unknown) => isVoiceVolume(raw) ? raw : null,
  };
  const overlays: Record<string, unknown> = {};
  for (const [name, normalize] of Object.entries(read)) {
    const raw = (value as Record<string, unknown>)[name];
    if (raw === undefined) continue;
    const config = raw === null ? undefined : normalize(raw);
    if (config === null) return null;
    overlays[name] = config;
  }
  return overlays as Overlays;
}

function parseInput(value: unknown): ParsedInput | "invalid_draft" | "invalid_windows" | "invalid_overlays" {
  const words = parseSubtitles(value);
  if (!words) return "invalid_draft";
  const input = value as Record<string, unknown>;
  const windows = input.windows === undefined ? undefined : parseSentWindows(input.windows);
  if (windows === null) return "invalid_windows";
  const { brollTransition } = input;
  if (brollTransition !== undefined && brollTransition !== null && !isBrollTransition(brollTransition)) return "invalid_windows";
  const overlays = input.overlays === undefined
    ? undefined
    : parseOverlays(input.overlays, words.fields.subtitleConfig.verticalPos);
  if (overlays === null) return "invalid_overlays";
  return { ...words, windows, brollTransition, overlays, freeOnly: input.freeOnly === true };
}

function parseSubtitles(value: unknown): Pick<ParsedInput, "baseJobId" | "expectedRevision" | "fields" | "namesLook"> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const input = value as Record<string, unknown>;
  const { baseJobId, expectedRevision } = input;
  if (typeof baseJobId !== "string" || !baseJobId || baseJobId.length > 128) return null;
  if (expectedRevision !== null
    && !(typeof expectedRevision === "number" && Number.isInteger(expectedRevision) && expectedRevision >= 0)) return null;
  if (typeof input.tailHoldMs !== "number") return null;
  const draft = normalizeEditorExportDraft({
    version: 1,
    captions: input.captions,
    originalCaptions: [],
    subtitleConfig: input.subtitleConfig,
    cardLen: input.cardLen,
    captionOverrides: input.captionOverrides,
    tailHoldMs: input.tailHoldMs,
  });
  return draft ? {
    baseJobId,
    expectedRevision,
    fields: subtitleFields(draft) as SubtitleFields,
    namesLook: Object.hasOwn(input.subtitleConfig as object, "look"),
  } : null;
}

type NewerSettings = { look?: unknown; numberPoints?: boolean };

const parsedObject = (json: string | null | undefined): Record<string, unknown> => {
  try { return Object(JSON.parse(json ?? "{}")) as Record<string, unknown>; } catch { return {}; }
};

/** The caption design the page opens a clip with while nobody has a draft of it: its last file's, the
 *  project's own style, else the one it was made with. */
async function designOnOpen(userId: string, projectId: string, rootJobId: string, projectDraftJson: string | null): Promise<NewerSettings> {
  const exported = await latestExportSnapshot(userId, projectId);
  const style = exported?.subtitleConfig ?? normalizeSubtitleStylePresetConfig(parsedObject(projectDraftJson).brandSubtitleDefault);
  if (style) return style;
  const root = await prisma.videoJob.findFirst({ where: { id: rootJobId, userId, projectId }, select: { inputJson: true } });
  return resolvedMcpSubtitleDesignFromInput(parsedObject(root?.inputJson) as ResolvedMcpSubtitleJobInput).design;
}

/** A page opened before the last release does not know these two settings, so the clip keeps its own. */
function fieldsWithOwnDesign(body: unknown, { look, numberPoints }: NewerSettings): SubtitleFields {
  const sent = body as { subtitleConfig: Record<string, unknown> };
  const own = { ...lookField(look), ...(numberPoints === undefined ? {} : { numberPoints }) };
  return parseSubtitles({ ...sent, subtitleConfig: { ...own, ...sent.subtitleConfig } })!.fields;
}

/** A B-roll re-render that has not ended. When it finishes it moves the draft to its own output by
 *  compare-and-swap, so a save landing meanwhile would make it fail. (`inputJson` is compact JSON:
 *  inside a text value these quotes would be escaped.) */
const BROLL_RERENDER_IN_FLIGHT = {
  type: "create",
  status: { in: [...VIDEO_JOB_INFLIGHT_STATUSES] },
  inputJson: { contains: '"mode":"broll-rerender"' },
} satisfies Prisma.VideoJobWhereInput;

export async function saveWebSubtitleDraft(
  userId: string,
  projectId: string,
  body: unknown,
): Promise<SaveWebSubtitleDraftResult> {
  // Off switch: the editor then keeps subtitle drafts in the browser only, as before.
  if (process.env.EDITOR_SUBTITLE_SERVER_SAVE === "0") return refuse(503, "disabled");
  const input = parseInput(body);
  if (typeof input === "string") return refuse(400, input);
  const { baseJobId, expectedRevision, windows, brollTransition, overlays } = input;
  const sendsPictures = windows !== undefined || brollTransition !== undefined;
  // Off switch for the pictures alone: the page then keeps those in the browser, the words are saved.
  if (sendsPictures && process.env.EDITOR_PICTURE_SERVER_SAVE === "0") return refuse(503, "disabled");

  // Twice: a save that lost the compare-and-swap looks again, so it is answered by what is stored
  // now (often its own earlier attempt).
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const project = await prisma.editorProject.findFirst({
      where: { id: projectId, userId, status: { not: "archived" } },
      select: { activeJobId: true, draftJson: true, pendingEditJson: true, pendingEditRevision: true },
    });
    if (!project) return refuse(404, "not_found");
    if (!project.activeJobId) return refuse(409, "no_active_job");
    if (project.activeJobId !== baseJobId) return refuse(409, "base_changed");
    const base = await prisma.videoJob.findFirst({
      where: { id: baseJobId, userId, projectId, status: "done" },
      select: { outputJson: true },
    });
    const output = parseVideoJobOutput(base?.outputJson ?? null);
    const preview = output?.preview;
    if (!preview || !Array.isArray(preview.captions)) return refuse(409, "base_changed");

    if (overlays?.voiceVolume !== undefined && !backgroundMusicVoiceFile(preview)) {
      return { ok: false, status: 400, error: "voice_unavailable", message: VOICE_UNAVAILABLE };
    }
    const stored = parsePendingEditDraft(project.pendingEditJson);
    const live = stored?.baseJobId === baseJobId ? stored : null;
    const upToDate = expectedRevision === project.pendingEditRevision;
    const agentDraft = live && !live.webOnly ? live : null;
    const agentChanges = async (draft: PendingEditDraft): Promise<AgentChanges> => agentChangesOf(
      userId, projectId, draft, { id: baseJobId, videoUrl: output.videoUrl ?? "", preview });
    const answer = async (revision: number, draft: PendingEditDraft): Promise<SaveWebSubtitleDraftResult> => ({
      ok: true,
      revision,
      webOnly: draft.webOnly === true,
      ...((sendsPictures || overlays) && !draft.webOnly ? { agentChanges: await agentChanges(draft) } : {}),
    });

    let start: PendingEditDraft;
    if (live) {
      start = live;
    } else {
      const chain = await resolveMcpChain(userId, baseJobId);
      const rootJobId = chain?.kind === "held"
        ? chain.root.id
        : (await firstCreateJob(userId, projectId, baseJobId))?.id ?? baseJobId;
      start = {
        version: 1,
        rootJobId,
        baseJobId,
        originalCaptions: preview.captions,
        ...input.fields,
        windowEdits: [],
        webOnly: true,
      };
    }
    const fields = input.namesLook ? input.fields : fieldsWithOwnDesign(body, live?.subtitleConfig
      ?? await designOnOpen(userId, projectId, start.rootJobId, project.draftJson));
    const merged = windows?.length
      ? await mergeSentWindows({
        userId,
        baseJobId,
        basePreview: preview,
        firstPreview: (await firstCreateJob(userId, projectId, start.rootJobId))?.preview ?? null,
        draft: start,
        sent: windows,
      })
      : { ok: true as const, windowEdits: start.windowEdits };
    const next: PendingEditDraft = {
      ...start,
      ...fields,
      ...(merged.ok ? { windowEdits: merged.windowEdits } : {}),
      ...(brollTransition === undefined ? {} : { brollTransition: brollTransition ?? undefined }),
      ...(start.webOnly ? {} : overlays),
    };
    bindTimelineTitle(next, preview);
    if (next.headlineHook) next.headlineHook = titleInLook(next.headlineHook, next.subtitleConfig.look);
    if (input.freeOnly) next.freeOnly = freeOnlyAfter(live, next);

    // Nothing to write. Over an agent's draft only when this page knows its latest revision:
    // the agent may have changed something other than the subtitles, which the page must load. The
    // same goes for a picture another device saved, which this request does not name.
    const namesAllPictures = live?.windowEdits.every((edit) => windows?.some((window) => window.index === edit.index))
      && (live.brollTransition === undefined || brollTransition !== undefined);
    if (live && (upToDate || (live.webOnly && namesAllPictures))
      && merged.ok && sameSubtitleFields(live, fields) && sameJson(live.windowEdits, next.windowEdits)
      && (["brollTransition", "headlineHook", "logoOverlay", "backgroundMusic", "voiceVolume"] as const).every((name) => sameJson(live[name], next[name]))) {
      return answer(project.pendingEditRevision, live);
    }
    if (await prisma.videoJob.count({ where: { ...BROLL_RERENDER_IN_FLIGHT, userId, projectId } })) {
      return refuse(409, "render_in_flight");
    }
    if (stored && !live && !stored.webOnly) return refuse(409, "draft_elsewhere");
    if (live && !upToDate) return refuse(409, "stale_revision");
    if (!merged.ok) return { ...merged, status: 400 };
    if (process.env.EDITOR_WINDOW_STRUCTURE === "0" && addsStructure(start.windowEdits, next.windowEdits)) {
      return refuse(503, "disabled");
    }

    // Sound effects live twice: the web exports `subtitleConfig.sfxMode`, an agent's export the
    // draft's own `sfxMode` (absent = the render's). Follow the web only when it changed the
    // setting, by the rule of the MCP edit tools, so an agent's choice is not undone by typing.
    const baseSfx = (preview.config as { sfxMode?: unknown } | undefined)?.sfxMode;
    const previousSfx = live ? live.subtitleConfig.sfxMode ?? (isSfxMode(baseSfx) ? baseSfx : undefined) : undefined;
    const sfxMode = fields.subtitleConfig.sfxMode;
    if (sfxMode !== undefined && sfxMode !== previousSfx) {
      if (sfxMode === effectiveSfxMode(baseSfx)) delete next.sfxMode;
      else next.sfxMode = sfxMode;
    }
    if (agentDraft) {
      next.agentChanges = nextAgentChanges(
        await agentChanges(agentDraft), agentDraft, next, "web", windowRows(preview, agentDraft.windowEdits),
      );
    }

    const json = pendingEditDraftJson(next);
    if (Buffer.byteLength(json, "utf8") > MAX_EDITOR_PROJECT_DRAFT_BYTES) return refuse(413, "draft_too_large");
    // Never report "saved" for a draft no reader would accept back.
    if (!parsePendingEditDraft(json)) return refuse(400, "invalid_draft");
    // A render or another base that got in since the checks above makes the write itself fail.
    const written = await withTransientSqliteRetry(() => savePendingEditDraft(
      userId, projectId, project.pendingEditRevision, next,
      { activeJobId: baseJobId, status: { not: "archived" }, jobs: { none: BROLL_RERENDER_IN_FLIGHT } },
    ));
    if (written) return answer(project.pendingEditRevision + 1, next);
  }
  return refuse(409, "stale_revision");
}

/** The captions saved for the clip a project holds: the ones that wait in its draft, else the ones in its last file. */
export async function savedClipCaptions(userId: string, projectId: string) {
  const project = await prisma.editorProject.findFirst({
    where: { id: projectId, userId },
    select: { activeJobId: true, activeExportJobId: true, pendingEditJson: true, pendingEditRevision: true },
  });
  if (!project?.activeJobId) return null;
  const draft = parsePendingEditDraft(project.pendingEditJson);
  if (draft && draft.baseJobId !== project.activeJobId) return null;
  const exported = draft || !project.activeExportJobId ? null : await prisma.videoJob.findFirst({
    where: {
      id: project.activeExportJobId, userId, projectId, type: "export", status: "done",
      inputJson: { contains: `"sourceJobId":"${project.activeJobId}"` },
    },
    select: { outputJson: true },
  });
  const saved = draft ?? parseVideoJobOutput(exported?.outputJson ?? null)?.editSnapshot;
  // An agent's own title wins over the project's.
  return saved ? { saved, baseJobId: project.activeJobId, revision: project.pendingEditRevision, agentTitle: Boolean(draft && !draft.webOnly && draft.headlineHook) } : null;
}

/**
 * The style shop put a title style on a clip that is already made. Captions saved for that clip win
 * over the project's own style, so they are taken along here: one clip has one look.
 */
export async function takeSavedCaptionsToCurrentLook(userId: string, projectId: string): Promise<void> {
  const clip = await savedClipCaptions(userId, projectId);
  if (!clip || clip.agentTitle || isCurrentLook(clip.saved.subtitleConfig.look)) return;
  const { saved } = clip;
  await saveWebSubtitleDraft(userId, projectId, {
    baseJobId: clip.baseJobId,
    expectedRevision: clip.revision,
    captions: saved.captions,
    captionOverrides: saved.captionOverrides,
    subtitleConfig: { ...saved.subtitleConfig, look: CURRENT_LOOK },
    cardLen: saved.cardLen,
    tailHoldMs: saved.tailHoldMs ?? 0,
  });
}

export type DiscardWebPendingEditResult =
  | { ok: true; revision: number }
  | { ok: false; status: 400; error: "invalid_request" }
  | { ok: false; status: 404; error: "not_found" }
  | { ok: false; status: 409; error: "stale_revision" | "render_in_flight" };

/**
 * "Back to before the agent": throws the agent's draft away and leaves none, so the page shows the
 * project's own headline, logo and music and the last export's words again. Only the revision the
 * person was asked about, and not under a running render, which may be using the draft. The
 * creator's own draft is not an agent's: nothing happens to it.
 */
export async function discardWebPendingEdit(userId: string, projectId: string, body: unknown): Promise<DiscardWebPendingEditResult> {
  const expectedRevision = (body as { expectedRevision?: unknown } | null)?.expectedRevision;
  if (typeof expectedRevision !== "number" || !Number.isInteger(expectedRevision) || expectedRevision < 0) {
    return { ok: false, status: 400, error: "invalid_request" };
  }
  const inFlight = { status: { in: [...VIDEO_JOB_INFLIGHT_STATUSES] } } satisfies Prisma.VideoJobWhereInput;
  const project = await prisma.editorProject.findFirst({
    where: { id: projectId, userId, status: { not: "archived" } },
    select: { activeJobId: true, pendingEditJson: true, pendingEditRevision: true },
  });
  if (!project) return { ok: false, status: 404, error: "not_found" };
  if (await prisma.videoJob.count({ where: { ...inFlight, userId, projectId } })) {
    return { ok: false, status: 409, error: "render_in_flight" };
  }
  if (project.pendingEditRevision !== expectedRevision) return { ok: false, status: 409, error: "stale_revision" };
  const draft = parsePendingEditDraft(project.pendingEditJson);
  if (!draft || draft.webOnly) return { ok: true, revision: project.pendingEditRevision };

  const root = await prisma.videoJob.findFirst({
    where: { id: { in: [draft.rootJobId, project.activeJobId ?? ""] }, userId, projectId },
    orderBy: { createdAt: "asc" },
    select: { id: true, inputJson: true, projectId: true },
  });
  if (!root) return { ok: false, status: 404, error: "not_found" };
  const discarded = await withTransientSqliteRetry(() => discardPendingEditDraft(userId, root, {
    expectedRevision,
    leaveNoDraft: true,
    onlyIf: { status: { not: "archived" }, jobs: { none: inFlight } },
  }));
  if (discarded.ok) return { ok: true, revision: discarded.state.revision };
  return discarded.code === "stale_revision"
    ? { ok: false, status: 409, error: "stale_revision" }
    : { ok: false, status: 404, error: "not_found" };
}
