import { originalWindowIndex } from "./broll-window-structure";
import { externalMediaPlan, mediaWindows, previewWindowOwner } from "./external-media";
import type { WindowEdit } from "./broll-rerender";
import { isMotionBrollUri, normalizeMotionTemplateConfig, parseMotionTemplateIdFromUri, type MotionTemplateConfig } from "./motion-broll-catalog";
import type { PendingEditWindowEdit } from "./mcp/pending-edit-draft";
import type { VideoJobPreviewData } from "./mcp/video-job";
export type OwnedImportView = { status: string; errorCode: string | null; resultSrc: string | null; durationMs: number | null; purpose: string | null };
/**
 * `original`: the edit puts the clip's first picture back (the edit itself names no such kind).
 * `beside`: transition and fit saved beside a file that is not there (yet). Shown only: `edit` is what can be applied now.
 */
export type PendingWindowMedia = {
  index: number; status: "ready" | "pending" | "failed"; error?: string; edit?: WindowEdit; original?: true;
  beside?: Pick<WindowEdit, "transition" | "fit" | "movement">;
};

/** A picture this clip already has in another window (two windows swapped on the web). Stored only;
 *  the resolved edit carries no kind for it. */
export const CLIP_PICTURE_REPLACEMENT_KIND = "clip";

const STOCK_FILE_RE = /^\/api\/stocks\/[\w.-]+\.mp4$/;
const CLIP_FILE_RE = /^\/api\/(renders|stocks)\/[\w.-]+\.mp4$/;

/** What a window of the clip's first render had. `shown: false` = the presenter was there, or nothing. */
export type FirstWindowPicture = {
  shown: boolean;
  src: string | null;
  stillImage: boolean;
  clipDuration?: number;
  motionTemplate?: MotionTemplateConfig;
};

/** The one record behind "the first picture": null = no such window, or it names no file. */
export function firstWindowPicture(firstPreview: VideoJobPreviewData | null, index: number): FirstWindowPicture | null {
  const window = mediaWindows(firstPreview?.config)[index];
  if (!firstPreview || !window) return null;
  // Resetting an empty external original hides the slot; the immutable requirement remains.
  if ((!window.src && window.brollEnabled === false) || externalMediaPlan(firstPreview.config)?.slots[index]?.required) {
    return { shown: false, src: null, stillImage: false };
  }
  const presenter = previewWindowOwner(firstPreview, index) === "presenter";
  if (typeof window.src !== "string" || !window.src) return presenter ? { shown: false, src: null, stillImage: false } : null;
  const motionTemplate = isMotionBrollUri(window.src) ? normalizeMotionTemplateConfig(window.motionTemplate) : null;
  return {
    shown: !presenter,
    src: window.src,
    stillImage: window.stillImage === true,
    ...(typeof window.clipDuration === "number" ? { clipDuration: window.clipDuration } : {}),
    ...(motionTemplate ? { motionTemplate } : {}),
  };
}

/** One owner-resolved projection used by both clients and final-export validation. */
export function resolvePendingWindowMedia(rootPreview: VideoJobPreviewData | null, edits: PendingEditWindowEdit[], imports: Map<string, OwnedImportView>, baseConfig?: unknown): PendingWindowMedia[] {
  const base = mediaWindows(baseConfig);
  return edits.map(edit => {
    // Time, transition and fit stand beside every kind of picture.
    const style = {
      ...(edit.transition ? { transition: edit.transition } : {}),
      ...(edit.fit ? { fit: edit.fit } : {}),
      ...(edit.movement ? { movement: edit.movement } : {}),
    };
    const beside = {
      ...style,
      ...(edit.splitFrom !== undefined ? { splitFrom: edit.splitFrom } : {}),
      ...(edit.removed ? { removed: true as const } : {}),
      ...(edit.start !== undefined ? { start: edit.start } : {}),
      ...(edit.end !== undefined ? { end: edit.end } : {}),
    };
    const enabled = edit.enabled ?? true;
    const storedEnabled = edit.enabled === undefined ? {} : { enabled: edit.enabled };
    // What the web changed beside a file that is not there (yet) can be used without it.
    const without = {
      ...(Object.keys(style).length > 0 ? { beside: style } : {}),
      ...(edit.start !== undefined || edit.end !== undefined || edit.enabled !== undefined
        ? { edit: { index: edit.index, ...storedEnabled, ...beside } }
        : {}),
    };
    if (edit.importId) {
      const row = imports.get(edit.importId);
      if (!row || !["broll_image", "broll_video"].includes(row.purpose ?? "") || row.status === "failed") return { index: edit.index, status: "failed", error: row?.errorCode ?? "import_missing", ...without };
      if (row.status !== "ready") return { index: edit.index, status: "pending", ...without };
      if (!row.resultSrc || !STOCK_FILE_RE.test(row.resultSrc)) return { index: edit.index, status: "failed", error: "import_missing", ...without };
      return { index: edit.index, status: "ready", edit: { index: edit.index, src: row.resultSrc, enabled, replacementKind: "upload", ...(row.purpose === "broll_image" ? { stillImage: true } : {}), ...(row.durationMs && row.durationMs > 0 ? { clipDuration: row.durationMs / 1000 } : {}), ...beside } };
    }
    if (edit.replacementKind === "style") return { index: edit.index, status: "ready", edit: { index: edit.index, ...storedEnabled, ...beside } };
    if (edit.replacementKind === "motion") {
      if (typeof edit.src !== "string" || !isMotionBrollUri(edit.src)) {
        return { index: edit.index, status: "failed", error: "import_missing" };
      }
      const tid = parseMotionTemplateIdFromUri(edit.src);
      const motionTemplate = edit.motionTemplate
        ?? (tid ? normalizeMotionTemplateConfig({ templateId: tid }) ?? undefined : undefined);
      return {
        index: edit.index,
        status: "ready",
        edit: {
          index: edit.index,
          src: edit.src,
          enabled,
          replacementKind: "motion",
          ...(motionTemplate ? { motionTemplate } : {}),
          ...beside,
        },
      };
    }
    if (edit.replacementKind === "ai") {
      if (
        typeof edit.src !== "string"
        || !STOCK_FILE_RE.test(edit.src)
        || typeof edit.imageJobId !== "string"
        || !edit.imageJobId
      ) {
        return { index: edit.index, status: "failed", error: "import_missing", ...without };
      }
      return {
        index: edit.index,
        status: "ready",
        edit: {
          index: edit.index,
          src: edit.src,
          enabled,
          replacementKind: "ai",
          imageJobId: edit.imageJobId,
          stillImage: true,
          ...(typeof edit.clipDuration === "number" && edit.clipDuration > 0 ? { clipDuration: edit.clipDuration } : {}),
          ...beside,
        },
      };
    }
    // Saved by the web, which names the file itself (checked when it was saved).
    const kind = edit.replacementKind;
    if ((kind === "stock" || kind === "upload" || kind === CLIP_PICTURE_REPLACEMENT_KIND) && edit.src
      && (CLIP_FILE_RE.test(edit.src) || (kind === CLIP_PICTURE_REPLACEMENT_KIND && isMotionBrollUri(edit.src)))) {
      return {
        index: edit.index,
        status: "ready",
        edit: {
          index: edit.index,
          src: edit.src,
          ...(edit.keyword ? { keyword: edit.keyword } : {}),
          ...(edit.clipDuration !== undefined ? { clipDuration: edit.clipDuration } : {}),
          ...(edit.stillImage ? { stillImage: true } : {}),
          ...storedEnabled,
          ...(kind === CLIP_PICTURE_REPLACEMENT_KIND ? {} : { replacementKind: kind }),
          ...(edit.motionTemplate ? { motionTemplate: edit.motionTemplate } : {}),
          ...beside,
        },
      };
    }
    const first = kind === "original" ? firstWindowPicture(rootPreview, originalWindowIndex(base[edit.splitFrom ?? edit.index], edit.splitFrom ?? edit.index)) : null;
    if (!first) return { index: edit.index, status: "failed", error: "original_unavailable" };
    // Where the first render showed no picture, only the person's own switch brings one up.
    if (!first.src || !(first.shown || edit.enabled === true)) return { index: edit.index, status: "ready", original: true, edit: { index: edit.index, enabled: false, ...beside } };
    return { index: edit.index, status: "ready", original: true, edit: { index: edit.index, src: first.src, enabled, ...(first.stillImage ? { stillImage: true } : {}), ...(first.clipDuration !== undefined ? { clipDuration: first.clipDuration } : {}), ...(first.motionTemplate ? { motionTemplate: first.motionTemplate } : {}), ...beside } };
  });
}
