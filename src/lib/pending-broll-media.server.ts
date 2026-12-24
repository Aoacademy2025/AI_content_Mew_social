import { MAX_BROLL_WINDOW_EDITS, mergeWindowEdits, validateWindowEdits, type WindowEdit } from "@/lib/broll-rerender";
import { mediaWindows, previewWindowOwner } from "@/lib/external-media";
import { ownedDraftImports, validateExternalWindowEdits } from "@/lib/external-media.server";
import {
  STYLE_ONLY_REPLACEMENT_KIND,
  firstCreateJob,
  sameJson,
  type PendingEditDraft,
  type PendingEditWindowEdit,
} from "@/lib/mcp/pending-edit-draft";
import type { VideoJobPreviewData } from "@/lib/mcp/video-job";
import { UnsafeMediaFileError } from "@/lib/media-storage";
import { runtimeMediaStorage } from "@/lib/media-storage-rollout";
import { isMotionBrollUri } from "@/lib/motion-broll-catalog";
import {
  CLIP_PICTURE_REPLACEMENT_KIND,
  firstWindowPicture,
  isPutAsideAiPicture,
  resolvePendingWindowMedia,
} from "@/lib/pending-broll-media";
import { prisma } from "@/lib/prisma";

/**
 * Picture changes the web editor saves in the Pending Edit Draft (ADR 0064 amendment, 2026-12-25).
 *
 * The request names files, so nothing in it is believed: a file must be one this person's own
 * select, upload or paid AI picture made, or one the clip already has. The first picture comes from
 * the server's own record. The merged list is checked as a whole before anything is written.
 */

/** `edit: null` = back to the picture the clip has now. `original` = back to its first picture. */
export type SentWindow = { index: number; edit: WindowEdit | null; original?: true };

const BESIDE_FIELDS = ["start", "end", "transition", "fit"] as const;
type Beside = Pick<WindowEdit, (typeof BESIDE_FIELDS)[number]>;

function beside(edit: Partial<Beside>): Beside {
  return Object.fromEntries(BESIDE_FIELDS.filter((field) => edit[field] !== undefined).map((field) => [field, edit[field]]));
}

/** The `windows` field of a save, or null when its shape is wrong. The last entry of a window counts. */
export function parseSentWindows(value: unknown): SentWindow[] | null {
  if (!Array.isArray(value) || value.length > MAX_BROLL_WINDOW_EDITS) return null;
  const sent = new Map<number, SentWindow>();
  for (const item of value) {
    if (!item || typeof item !== "object") return null;
    const { index, edit } = item as { index?: unknown; edit?: unknown };
    if (typeof index !== "number" || !Number.isInteger(index) || index < 0) return null;
    if (edit === null) {
      sent.set(index, { index, edit: null });
      continue;
    }
    if (!edit || typeof edit !== "object" || Array.isArray(edit)) return null;
    const raw = edit as Record<string, unknown>;
    if (raw.index !== undefined && raw.index !== index) return null;
    const original = raw.replacementKind === "original";
    // Of a request for the first picture only the fields beside the picture are read.
    const checked = validateWindowEdits([original
      ? { ...beside(raw as Partial<Beside>), index, enabled: raw.enabled ?? true }
      : { ...raw, index }]);
    if ("error" in checked) return null;
    const own = checked[0]!;
    if (original && raw.enabled === undefined) delete own.enabled;
    sent.set(index, { index, edit: own, ...(original ? { original: true as const } : {}) });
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
  const paid = new Set((pictures.length === 0 ? [] : await prisma.aiGenerationJob.findMany({
    where: {
      id: { in: pictures.map((picture) => picture.imageJobId) },
      userId, kind: "image", productSurface: "scene_reroll", status: "completed", chargeState: "settled",
    },
    select: { id: true },
  })).map((job) => job.id));
  const uploads = new Map(imports.map((row) => [row.resultSrc, row]));
  const stockPrefix = `/api/stocks/stock-${userId}-window-`;
  return {
    stock: (src: string) => src.startsWith(stockPrefix) && /^(pexels|pixabay)-[0-9a-f]{16}\.mp4$/.test(src.slice(stockPrefix.length)),
    upload: (src: string) => uploads.get(src) ?? null,
    /** Made for this window of this render, or already put into a clip once (then an ordinary file). */
    ai: (src: string, imageJobId: string | undefined, index: number) => pictures.some((picture) => picture.src === src
      && picture.imageJobId === imageJobId && paid.has(picture.imageJobId)
      && (picture.status === "applied"
        || (picture.status === "ready" && picture.sourceVideoJobId === baseJobId && picture.sceneIndex === index))),
  };
}

type Merged =
  | { ok: true; windowEdits: PendingEditWindowEdit[] }
  | { ok: false; error: "invalid_windows" | "invalid_window_media" };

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
  const imports = await ownedDraftImports(userId, draft);
  const shownNow = new Map(resolvePendingWindowMedia(firstPreview, draft.windowEdits, imports).map((media) => [media.index, media.edit]));
  const own = await ownFiles(userId, baseJobId, [...new Set(sent.flatMap(({ edit }) => (edit?.src && !isMotionBrollUri(edit.src) ? [edit.src] : [])))]);

  const baseShows = (index: number) => Boolean(baseWindows[index]?.src) && baseWindows[index]?.brollEnabled !== false
    && previewWindowOwner(basePreview, index) !== "presenter";
  /** The clip's present picture with something changed beside it, or null when nothing is changed. */
  const styled = (index: number, edit: Partial<WindowEdit>): PendingEditWindowEdit | null => {
    const fields = { ...beside(edit), ...(edit.enabled === undefined ? {} : { enabled: edit.enabled }) };
    return Object.keys(fields).length > 0 ? { index, src: null, replacementKind: STYLE_ONLY_REPLACEMENT_KIND, ...fields } : null;
  };
  const withoutNeedlessSwitch = (index: number, edit: WindowEdit): Partial<WindowEdit> =>
    ({ ...beside(edit), ...(edit.enabled === undefined || edit.enabled === baseShows(index) ? {} : { enabled: edit.enabled }) });

  function firstPicture(index: number, edit: WindowEdit): PendingEditWindowEdit | null | "refused" {
    const first = firstWindowPicture(firstPreview, index);
    if (!first) return "refused";
    const shows = Boolean(first.src) && (first.shown ? edit.enabled !== false : edit.enabled === true);
    const base = baseWindows[index];
    const same = shows
      ? baseShows(index) && base?.src === first.src && (!first.motionTemplate || sameJson(base?.motionTemplate, first.motionTemplate))
      : !baseShows(index);
    if (same) return styled(index, beside(edit));
    return {
      index, src: first.src, replacementKind: "original", ...beside(edit),
      ...(edit.enabled !== undefined && edit.enabled !== first.shown ? { enabled: edit.enabled } : {}),
    };
  }

  function entryFor({ index, edit, original }: SentWindow & { edit: WindowEdit }): PendingEditWindowEdit | null | "refused" {
    if (original) return firstPicture(index, edit);
    const stored = entries.get(index);
    const { src, replacementKind: kind } = edit;
    // An agent's import has no file to send back while it runs, nor has a picture that was put aside:
    // an edit without one never removes it, and leaves its transition and fit unless it names them.
    if (stored && (stored.importId
      ? !src || (src === shownNow.get(index)?.src && (kind ?? "upload") === "upload")
      : !src && isPutAsideAiPicture(stored))) {
      const { start: _start, end: _end, transition, fit, enabled: _enabled, ...file } = stored;
      return {
        ...file,
        ...(!src && transition ? { transition } : {}), ...(!src && fit ? { fit } : {}),
        ...beside(edit), ...(edit.enabled === false ? { enabled: false } : {}),
      };
    }
    if (!src) return styled(index, edit);
    // What stands beside a picture that is saved already may change without asking for the picture again.
    if (stored?.src === src && kind !== "motion" && (kind ?? CLIP_PICTURE_REPLACEMENT_KIND) === stored.replacementKind
      && (kind !== "ai" || (edit.imageJobId !== undefined && stored.imageJobId === edit.imageJobId))) {
      const { start: _start, end: _end, transition: _transition, fit: _fit, enabled: _enabled, ...picture } = stored;
      const needless = kind === "ai" && edit.enabled === true;
      return { ...picture, ...beside(edit), ...(edit.enabled === undefined || needless ? {} : { enabled: edit.enabled }) };
    }
    const base = baseWindows[index];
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
    const first = kind === undefined ? firstWindowPicture(firstPreview, index) : null;
    if (first?.src === src && (!isMotionBrollUri(src) || sameJson(first.motionTemplate, edit.motionTemplate))) return firstPicture(index, edit);
    if (isMotionBrollUri(src)) {
      if (kind !== undefined && kind !== "motion") return "refused";
      return { ...picture, replacementKind: "motion", ...(edit.motionTemplate ? { motionTemplate: edit.motionTemplate } : {}), ...switchedOff };
    }
    if (kind === "ai") {
      if (!own.ai(src, edit.imageJobId, index)) return "refused";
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
  const windowEdits = [...entries.values()].sort((left, right) => left.index - right.index);
  if (windowEdits.length > MAX_BROLL_WINDOW_EDITS) return { ok: false, error: "invalid_windows" };

  const sentIndices = new Set(sent.flatMap((window) => (window.edit ? [window.index] : [])));
  const resolved = resolvePendingWindowMedia(firstPreview, windowEdits, imports);
  // Failed before this request, and only what stands beside it was sent.
  const failedBefore = (edit: PendingEditWindowEdit | undefined) => Boolean(edit && (edit.importId || isPutAsideAiPicture(edit)));
  if (resolved.some((media) => media.status === "failed" && sentIndices.has(media.index) && !failedBefore(entries.get(media.index)))) {
    return { ok: false, error: "invalid_window_media" };
  }
  const edits = resolved.flatMap((media) => (media.edit ? [media.edit] : []));
  if (edits.length > 0) {
    const checked = validateWindowEdits(edits);
    if ("error" in checked || "error" in mergeWindowEdits(baseWindows, checked)) return { ok: false, error: "invalid_windows" };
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
  /** `src: null` = the file is gone. Windows whose first render showed no picture are left out. */
  firstPictures: { index: number; src: string | null; stillImage: boolean }[];
};

/** The clip's first pictures, from the same record `replacementKind: "original"` uses. */
export async function firstPicturesForWeb(userId: string, projectId: string): Promise<FirstPicturesForWeb | null> {
  const project = await prisma.editorProject.findFirst({
    where: { id: projectId, userId, status: { not: "archived" } },
    select: { activeJobId: true, pendingEditRevision: true },
  });
  if (!project) return null;
  const first = project.activeJobId ? await firstCreateJob(userId, projectId, project.activeJobId) : null;
  const pictures = mediaWindows(first?.preview?.config).flatMap((_window, index) => {
    const picture = firstWindowPicture(first!.preview, index);
    return picture?.shown && picture.src ? [{ index, src: picture.src, stillImage: picture.stillImage }] : [];
  });
  const there = new Map<string, boolean>();
  const waiting = [...new Set(pictures.map((picture) => picture.src))];
  await Promise.all(Array.from({ length: FILE_CHECKS_AT_ONCE }, async () => {
    for (let src = waiting.pop(); src !== undefined; src = waiting.pop()) there.set(src, await fileIsThere(src));
  }));
  return {
    revision: project.pendingEditRevision,
    firstPictures: pictures.map((picture) => ({ ...picture, src: there.get(picture.src) ? picture.src : null })),
  };
}
