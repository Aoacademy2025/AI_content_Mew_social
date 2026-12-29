import { backgroundMusicVoiceFile } from "./background-music.server";
import { movementsAllowed, pictureMovementStates } from "./broll-movement.server";
import { MAX_BROLL_WINDOW_EDITS, mergeWindowEdits, validateWindowEdits, type WindowEdit } from "@/lib/broll-rerender";
import { hasStructure, originalWindowIndex, pictureLayout } from "./broll-window-structure";
import { parseVideoJobOutput } from "./mcp/video-job";
import { mediaWindows, previewWindowOwner } from "@/lib/external-media";
import { ownedDraftImports, validateExternalWindowEdits } from "@/lib/external-media.server";
import {
  STYLE_ONLY_REPLACEMENT_KIND,
  firstCreateJob,
  parsePendingEditDraft,
  sameJson,
  type PendingEditDraft,
  type PendingEditWindowEdit,
} from "@/lib/mcp/pending-edit-draft";
import type { VideoJobPreviewData } from "@/lib/mcp/video-job";
import { UnsafeMediaFileError } from "@/lib/media-storage";
import { runtimeMediaStorage } from "@/lib/media-storage-rollout";
import { isMotionBrollUri } from "@/lib/motion-broll-catalog";
import { isOwnStockPick } from "@/lib/own-broll-files.server";
import {
  CLIP_PICTURE_REPLACEMENT_KIND,
  firstWindowPicture,
  resolvePendingWindowMedia,
} from "@/lib/pending-broll-media";
import { prisma } from "@/lib/prisma";
import { sceneRerollSources } from "@/lib/scene-reroll-source";

/**
 * Picture changes the web editor saves in the Pending Edit Draft (ADR 0064 amendment, 2026-12-25).
 *
 * The request names files, so nothing in it is believed: a file must be one this person's own
 * select, upload or paid AI picture made, or one the clip already has. The first picture comes from
 * the server's own record. The merged list is checked as a whole before anything is written.
 */

/** `edit: null` = back to the picture the clip has now. `original` = back to its first picture.
 *  `asShown` = a new half that names no picture on purpose: it shows the one the clip has now. */
export type SentWindow = { index: number; edit: WindowEdit | null; original?: true; asShown?: true };

const BESIDE_FIELDS = ["removed", "splitFrom", "start", "end", "transition", "fit", "movement"] as const;
type Beside = Pick<WindowEdit, (typeof BESIDE_FIELDS)[number]>;

function beside(edit: Partial<Beside>): Beside {
  return Object.fromEntries(BESIDE_FIELDS.filter((field) => edit[field] !== undefined).map((field) => [field, edit[field]]));
}

function pictureOnly(entry: PendingEditWindowEdit) {
  const picture = { ...entry };
  for (const field of BESIDE_FIELDS) delete picture[field];
  delete picture.enabled;
  return picture;
}

/** The `windows` field of a save, or null when its shape is wrong. The last entry of a window counts. */
export function parseSentWindows(value: unknown): SentWindow[] | null {
  if (!Array.isArray(value) || value.length > MAX_BROLL_WINDOW_EDITS) return null;
  const sent = new Map<number, SentWindow>();
  for (const item of value) {
    if (!item || typeof item !== "object") return null;
    const { index, edit } = item as { index?: unknown; edit?: unknown };
    if (typeof index !== "number" || !Number.isInteger(index) || index < 0) return null;
    if (sent.has(index) && hasStructure(sent.get(index)?.edit ?? {})) return null;
    if (edit === null) {
      sent.set(index, { index, edit: null });
      continue;
    }
    if (!edit || typeof edit !== "object" || Array.isArray(edit)) return null;
    const raw = edit as Record<string, unknown>;
    if (sent.has(index) && (raw.splitFrom !== undefined || raw.removed !== undefined)) return null;
    if (raw.index !== undefined && raw.index !== index) return null;
    const original = raw.replacementKind === "original";
    const asShown = raw.replacementKind === STYLE_ONLY_REPLACEMENT_KIND && raw.src === undefined && raw.splitFrom !== undefined;
    // Of a request for the first picture only the fields beside the picture are read.
    const checked = validateWindowEdits([original
      ? { ...beside(raw as Partial<Beside>), index, enabled: raw.enabled ?? true }
      : { ...raw, index, ...(asShown ? { replacementKind: undefined } : {}) }]);
    if ("error" in checked) return null;
    const own = checked[0]!;
    if (original && raw.movement !== undefined) return null;
    if (original && raw.enabled === undefined) delete own.enabled;
    sent.set(index, { index, edit: own, ...(original ? { original: true as const } : {}), ...(asShown ? { asShown: true as const } : {}) });
  }
  return [...sent.values()];
}

/** The files among `sources` that are this person's own, by the record that made them. */
async function ownFiles(userId: string, baseJobId: string, sources: string[]) {
  const where = { userId, status: "ready", purpose: { in: ["broll_image", "broll_video"] }, resultSrc: { in: sources } };
  const [imports, pictures] = sources.length === 0 ? [[], []] : await Promise.all([
    prisma.mediaImport.findMany({ where, select: { resultSrc: true, purpose: true, durationMs: true } }),
    prisma.sceneRerollDerivative.findMany({
      where: { userId, src: { in: sources } },
      select: { src: true, imageJobId: true, status: true, sourceVideoJobId: true, sceneIndex: true },
    }),
  ]);
  const renders = await sceneRerollSources(prisma, { userId, baseJobId, sourceJobIds: pictures.map((picture) => picture.sourceVideoJobId) });
  const paid = new Set((pictures.length === 0 ? [] : await prisma.aiGenerationJob.findMany({
    where: {
      id: { in: pictures.map((picture) => picture.imageJobId) },
      userId, kind: "image", productSurface: "scene_reroll", status: "completed", chargeState: "settled",
    },
    select: { id: true },
  })).map((job) => job.id));
  const uploads = new Map(imports.map((row) => [row.resultSrc, row]));
  return {
    stock: (src: string) => isOwnStockPick(userId, src),
    upload: (src: string) => uploads.get(src) ?? null,
    /** Made for this window of this clip, or already put into a clip once (then an ordinary file). */
    ai: (src: string, imageJobId: string | undefined, index: number) => pictures.some((picture) => picture.src === src
      && picture.imageJobId === imageJobId && paid.has(picture.imageJobId)
      && (picture.status === "applied"
        || (picture.status === "ready" && renders.matches(picture.sourceVideoJobId, picture.sceneIndex, index)))),
  };
}

type Merged =
  | { ok: true; windowEdits: PendingEditWindowEdit[] }
  | { ok: false; error: "invalid_windows" | "invalid_window_media"; message?: string };

/** Puts the sent windows into the draft's list, or refuses all of them. Windows not sent stay. */
export async function mergeSentWindows(input: {
  userId: string;
  baseJobId: string;
  basePreview: VideoJobPreviewData;
  /** The clip's first render, or null when it is not on record. */
  firstPreview: VideoJobPreviewData | null;
  draft: PendingEditDraft;
  sent: SentWindow[];
}): Promise<Merged> {
  const { userId, baseJobId, basePreview, firstPreview, draft, sent } = input;
  const baseWindows = mediaWindows(basePreview.config);
  const entries = new Map(draft.windowEdits.map((edit) => [edit.index, edit]));
  const before = new Map(entries);
  /** What the draft had for this window. Another half may have had its number. */
  const storedFor = (index: number, edit: WindowEdit) => (before.get(index)?.splitFrom === edit.splitFrom ? before.get(index) : undefined);
  const imports = await ownedDraftImports(userId, draft);
  const shownNow = new Map(resolvePendingWindowMedia(firstPreview, draft.windowEdits, imports, basePreview.config).map((media) => [media.index, media.edit]));
  const own = await ownFiles(userId, baseJobId, [...new Set(sent.flatMap(({ edit }) => (edit?.src && !isMotionBrollUri(edit.src) ? [edit.src] : [])))]);

  const parents = new Map(sent.map(({ index, edit }) => [index, edit?.splitFrom ?? index]));
  const parent = (index: number) => parents.get(index) ?? index;
  const originalIndex = (index: number) => originalWindowIndex(baseWindows[parent(index)], parent(index));
  const baseShows = (index: number) => Boolean(baseWindows[parent(index)]?.src) && baseWindows[parent(index)]?.brollEnabled !== false
    && previewWindowOwner(basePreview, parent(index)) !== "presenter";
  /** The clip's present picture with something changed beside it, or null when nothing is changed. */
  const styled = (index: number, edit: Partial<WindowEdit>): PendingEditWindowEdit | null => {
    const fields = { ...beside(edit), ...(edit.enabled === undefined ? {} : { enabled: edit.enabled }) };
    return Object.keys(fields).length > 0 ? { index, src: null, replacementKind: STYLE_ONLY_REPLACEMENT_KIND, ...fields } : null;
  };
  const withoutNeedlessSwitch = (index: number, edit: WindowEdit): Partial<WindowEdit> =>
    ({ ...beside(edit), ...(edit.enabled === undefined || edit.enabled === baseShows(index) ? {} : { enabled: edit.enabled }) });

  function firstPicture(index: number, edit: WindowEdit): PendingEditWindowEdit | null | "refused" {
    const first = firstWindowPicture(firstPreview, originalIndex(index));
    if (!first) return "refused";
    const shows = Boolean(first.src) && (first.shown ? edit.enabled !== false : edit.enabled === true);
    const base = baseWindows[parent(index)];
    const same = shows
      ? baseShows(index) && base?.src === first.src && (!first.motionTemplate || sameJson(base?.motionTemplate, first.motionTemplate))
      : !baseShows(index);
    if (same && !base?.movement) return styled(index, beside(edit));
    return {
      index, src: first.src, replacementKind: "original", ...beside(edit),
      ...(edit.enabled !== undefined && edit.enabled !== first.shown ? { enabled: edit.enabled } : {}),
    };
  }

  function entryFor({ index, edit, original }: SentWindow & { edit: WindowEdit }): PendingEditWindowEdit | null | "refused" {
    if (edit.removed) return styled(index, edit);
    if (original) return firstPicture(index, edit);
    const stored = storedFor(index, edit);
    const { src, replacementKind: kind } = edit;
    // An agent's import has no file to send back while it runs: an edit without one never removes it,
    // and leaves its transition and fit unless it names them.
    if (stored?.importId && (!src || (src === shownNow.get(index)?.src && (kind ?? "upload") === "upload"))) {
      const { transition, fit, movement } = stored;
      return {
        ...pictureOnly(stored),
        ...(!src && movement && edit.fit !== "contain" ? { movement } : {}),
        ...(!src && transition ? { transition } : {}), ...(!src && fit ? { fit } : {}),
        ...beside(edit), ...(edit.enabled === false ? { enabled: false } : {}),
      };
    }
    if (!src) return styled(index, edit);
    // What stands beside a picture that is saved already may change without asking for the picture again.
    if (stored?.src === src && kind !== "motion" && (kind ?? CLIP_PICTURE_REPLACEMENT_KIND) === stored.replacementKind
      && (kind !== "ai" || (edit.imageJobId !== undefined && stored.imageJobId === edit.imageJobId))) {
      const picture = pictureOnly(stored);
      const needless = kind === "ai" && edit.enabled === true;
      return { ...picture, ...beside(edit), ...(edit.enabled === undefined || needless ? {} : { enabled: edit.enabled }) };
    }
    const base = baseWindows[parent(index)];
    if (src === base?.src && (!isMotionBrollUri(src) || sameJson(base.motionTemplate, edit.motionTemplate))) {
      return styled(index, withoutNeedlessSwitch(index, edit));
    }
    const picture = {
      index, src,
      ...(edit.clipDuration === undefined ? {} : { clipDuration: edit.clipDuration }),
      ...beside(edit),
    };
    const enabled = edit.enabled === undefined ? {} : { enabled: edit.enabled };
    const switchedOff = edit.enabled === false ? { enabled: false } : {};
    const first = kind === undefined ? firstWindowPicture(firstPreview, originalIndex(index)) : null;
    if (first?.src === src && (!isMotionBrollUri(src) || sameJson(first.motionTemplate, edit.motionTemplate))) return firstPicture(index, edit);
    if (isMotionBrollUri(src)) {
      if (kind !== undefined && kind !== "motion") return "refused";
      return { ...picture, replacementKind: "motion", ...(edit.motionTemplate ? { motionTemplate: edit.motionTemplate } : {}), ...switchedOff };
    }
    if (kind === "ai") {
      if (!own.ai(src, edit.imageJobId, parent(index))) return "refused";
      return { ...picture, imageJobId: edit.imageJobId, replacementKind: "ai", ...switchedOff };
    }
    if ((kind === undefined || kind === "stock") && own.stock(src)) {
      return { ...picture, replacementKind: "stock", ...enabled, ...(edit.keyword ? { keyword: edit.keyword } : {}) };
    }
    const upload = kind === undefined || kind === "upload" ? own.upload(src) : null;
    if (upload) {
      return {
        ...picture, replacementKind: "upload", ...enabled,
        ...(upload.durationMs && upload.durationMs > 0 ? { clipDuration: upload.durationMs / 1000 } : {}),
        ...(edit.keyword ? { keyword: edit.keyword } : {}),
        ...(upload.purpose === "broll_image" ? { stillImage: true } : {}),
      };
    }
    // Two windows of the clip swapped: the file is known, with what the server knows about it.
    const inClip = kind === undefined
      ? [...baseWindows, ...mediaWindows(firstPreview?.config)].find((window) => window.src === src)
      : undefined;
    if (!inClip) return "refused";
    const { clipDuration: _sent, ...file } = picture;
    return {
      ...file, replacementKind: CLIP_PICTURE_REPLACEMENT_KIND, ...enabled,
      ...(typeof inClip.clipDuration === "number" && inClip.clipDuration > 0 ? { clipDuration: inClip.clipDuration } : {}),
      ...(edit.keyword ? { keyword: edit.keyword } : {}),
      ...(inClip.stillImage === true ? { stillImage: true } : {}),
    };
  }

  // `stillImage: false` says the same as leaving it out.
  const plain = (edit: WindowEdit | undefined) => (edit?.stillImage === false ? { ...edit, stillImage: undefined } : edit);
  for (const window of sent) {
    if (!window.edit) {
      entries.delete(window.index);
      continue;
    }
    // Sent back exactly as it was loaded: nothing to decide about it.
    if (!window.original && sameJson(plain(window.edit), plain(shownNow.get(window.index)))) continue;
    const entry = entryFor({ ...window, edit: window.edit });
    if (entry === "refused") return { ok: false, error: "invalid_window_media" };
    if (entry) entries.set(window.index, entry);
    else entries.delete(window.index);
  }
  // A new half that names no picture has the one that waited at its parent before this save, also a file still on its way.
  // What this very save does with the parent is for the first half alone. Of a file on its way a page cannot know.
  for (const { index, edit, original, asShown } of sent) {
    if (edit?.splitFrom === undefined || original || edit.src || storedFor(index, edit)) continue;
    const left = before.get(edit.splitFrom);
    if (!left || left.removed || (asShown && (!left.importId || shownNow.get(edit.splitFrom)?.src))) continue;
    const picture = { ...left };
    delete picture.start;
    delete picture.end;
    if (asShown) delete picture.enabled;
    if (edit.fit === "contain") delete picture.movement;
    entries.set(index, { ...picture, index, ...beside(edit), ...(edit.enabled === undefined ? {} : { enabled: edit.enabled }) });
  }
  const windowEdits = [...entries.values()].sort((left, right) => left.index - right.index);
  if (windowEdits.length > MAX_BROLL_WINDOW_EDITS) return { ok: false, error: "invalid_windows" };

  if (windowEdits.some(hasStructure)) {
    const layout = pictureLayout(baseWindows, windowEdits);
    if ("error" in layout) return { ok: false, error: "invalid_windows", message: layout.error };
  }
  const sentIndices = new Set(sent.flatMap((window) => (window.edit ? [window.index] : [])));
  const resolved = resolvePendingWindowMedia(firstPreview, windowEdits, imports, basePreview.config);
  // An import that failed did so before this request: only what stands beside it was sent.
  if (resolved.some((media) => media.status === "failed" && sentIndices.has(media.index) && !entries.get(media.index)?.importId)) {
    return { ok: false, error: "invalid_window_media" };
  }
  if (resolved.some(media => media.status !== "ready" && entries.get(media.index)?.movement)) return { ok: false, error: "invalid_windows" };
  const edits = resolved.flatMap((media) => (media.edit ? [media.edit] : []));
  if (edits.length > 0) {
    const checked = validateWindowEdits(edits);
    if ("error" in checked || "error" in mergeWindowEdits(baseWindows, checked)) return { ok: false, error: "invalid_windows" };
    if (!await movementsAllowed(userId, basePreview, firstPreview, checked)) return { ok: false, error: "invalid_windows" };
    const sentEdits = checked.filter((edit) => sentIndices.has(edit.index));
    if (sentEdits.length > 0 && !(await externalMediaAllows(userId, baseJobId, sentEdits))) {
      return { ok: false, error: "invalid_window_media" };
    }
  }
  return { ok: true, windowEdits };
}

/** A clip made from the person's own media takes only such media, as when the change is applied. */
async function externalMediaAllows(userId: string, baseJobId: string, edits: WindowEdit[]): Promise<boolean> {
  try {
    return (await validateExternalWindowEdits(userId, baseJobId, edits)) === null;
  } catch (error) {
    if (error instanceof Error && error.message === "external_media_lineage_invalid") return false;
    throw error;
  }
}

async function fileIsThere(src: string): Promise<boolean> {
  const match = /^\/api\/(renders|stocks)\/([\w.-]+)$/.exec(src);
  // Not one of our files (a motion scene is drawn, not loaded): nothing that could be gone.
  if (!match) return true;
  try {
    return (await runtimeMediaStorage().stat({ area: match[1] as "renders" | "stocks", filename: match[2]! })) !== null;
  } catch (error) {
    if (error instanceof UnsafeMediaFileError) return false;
    // Storage that does not answer is no proof that the file is gone.
    console.warn("[pending-edit] first picture not checked:", error instanceof Error ? error.name : "unknown");
    return true;
  }
}

const FILE_CHECKS_AT_ONCE = 8;

export type FirstPicturesForWeb = {
  revision: number;
  voiceAvailable?: boolean;
  windows?: Awaited<ReturnType<typeof pictureMovementStates>>;
  /** `src: null` = the file is gone. Windows whose first render showed no picture are left out. */
  firstPictures: { index: number; src: string | null; stillImage: boolean }[];
};

/** The clip's first pictures, from the same record `replacementKind: "original"` uses. */
export async function firstPicturesForWeb(userId: string, projectId: string, includeMovement = false): Promise<FirstPicturesForWeb | null> {
  const project = await prisma.editorProject.findFirst({
    where: { id: projectId, userId, status: { not: "archived" } },
    select: { activeJobId: true, pendingEditRevision: true, pendingEditJson: true },
  });
  if (!project) return null;
  const first = project.activeJobId ? await firstCreateJob(userId, projectId, project.activeJobId) : null;
  const active = project.activeJobId && project.activeJobId !== first?.id
    ? await prisma.videoJob.findFirst({ where: { id: project.activeJobId, userId, projectId }, select: { outputJson: true } }) : null;
  const preview = active ? parseVideoJobOutput(active.outputJson)?.preview : first?.preview;
  const base = mediaWindows(preview?.config);
  const draft = parsePendingEditDraft(project.pendingEditJson);
  const layout = draft && draft.baseJobId === project.activeJobId && draft.windowEdits.some(hasStructure)
    ? pictureLayout(base, draft.windowEdits) : null;
  const rows = Array.isArray(layout) ? layout : base.map((w, index) => ({ index, originalIndex: originalWindowIndex(w, index) }));
  const pictures = rows.flatMap(({ index, originalIndex }) => {
    const picture = firstWindowPicture(first?.preview ?? null, originalIndex);
    return picture?.shown && picture.src ? [{ index, src: picture.src, stillImage: picture.stillImage }] : [];
  });
  const there = new Map<string, boolean>();
  const waiting = [...new Set(pictures.map((picture) => picture.src))];
  await Promise.all(Array.from({ length: FILE_CHECKS_AT_ONCE }, async () => {
    for (let src = waiting.pop(); src !== undefined; src = waiting.pop()) there.set(src, await fileIsThere(src));
  }));
  // Opt in so older clip pages do no new media probes.
  const media = includeMovement && draft && draft.baseJobId === project.activeJobId
    ? resolvePendingWindowMedia(first?.preview ?? null, draft.windowEdits, await ownedDraftImports(userId, draft), preview?.config) : [];
  const windows = includeMovement && preview ? await pictureMovementStates(userId, preview, first?.preview ?? null,
    media.flatMap(row => row.edit ? [row.edit] : []), new Set(media.filter(row => row.status !== "ready").map(row => row.index))) : undefined;
  return {
    ...(windows ? { windows, voiceAvailable: Boolean(preview && backgroundMusicVoiceFile(preview)) } : {}),
    revision: project.pendingEditRevision,
    firstPictures: pictures.map((picture) => ({ ...picture, src: there.get(picture.src) ? picture.src : null })),
  };
}
