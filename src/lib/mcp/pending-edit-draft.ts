import type { Prisma } from "@prisma/client";
import { externalWindowStates, mediaWindows, type ExternalWindowState } from "@/lib/external-media";
import { ownedDraftImports, validateExternalMediaExport } from "@/lib/external-media.server";
import { resolvePendingWindowMedia, type PendingWindowMedia } from "@/lib/pending-broll-media";
import { addsStructure, hasStructure, pictureLayout, type PicturePosition } from "@/lib/broll-window-structure";
import { MAX_BROLL_WINDOW_EDITS, mergeWindowEdits, type WindowEdit } from "@/lib/broll-rerender";
import { prisma } from "@/lib/prisma";
import { withTransientSqliteRetry } from "@/lib/sqlite-retry";
import { parseVideoJobOutput, type VideoJobPreviewData } from "@/lib/mcp/video-job";
import {
  normalizeEditorExportDraft,
  parseEditorExportSnapshot,
  type EditorExportDraft,
  type EditorExportSnapshot,
} from "@/lib/editor-export-snapshot";
import {
  buildV2BurnConfig,
  enforceV2ExportCardLineBudget,
  type V2CardLen,
  type V2CardOverrides,
  type V2Caption,
  type V2SubConfig,
} from "@/app/(dashboard)/video-editor/_v2/subtitle-style";
import {
  freshWordCaptions,
  resolvedMcpSubtitleDesignFromInput,
  type ResolvedMcpSubtitleJobInput,
} from "@/lib/mcp/orchestrator-steps";
import {
  automaticHeadlineHook,
  fillHeadlineFromScript,
  normalizeHeadlineHook, savedHeadlineHook,
  resolveInitialHeadlineHookFromJobInput,
  titleInLook,
  type HeadlineHookConfig,
} from "@/lib/headline-hook";
import { isFirstLookClip } from "@/lib/look";
import { isActiveStylePackId, stylePack } from "@/lib/style-pack-catalog";
import { titleForPreview, titleOfPair, type OpeningScene } from "@/lib/title-placement";
import { normalizeLogoOverlayConfig, type LogoOverlayConfig } from "@/lib/logo-overlay";
import { backgroundMusicVoiceFile } from "@/lib/background-music.server";
import { baseVoiceVolume, isVoiceVolume, normalizeBackgroundMusicEdit, type BackgroundMusicEdit } from "@/lib/background-music";
import { MAX_EDITOR_PROJECT_DRAFT_BYTES, MAX_EDITOR_PROJECT_DRAFT_REVISION } from "@/lib/editor-projects";
import {
  isBrollFit,
  isBrollMovement,
  type BrollMovement,
  isBrollTransition,
  isBrollTransitionEdit,
  type BrollFit,
  type BrollTransition,
  type BrollTransitionEdit,
} from "@/lib/broll-window-style";
import { normalizeMotionTemplateConfig, type MotionTemplateConfig } from "@/lib/motion-broll-catalog";
import { clampTailHoldMs } from "@/lib/tail-hold";
import { effectiveSfxMode, isSfxMode, planTransitionSfxCues, type SfxMode } from "@/lib/transition-sfx";

/**
 * T6 (ADR 0064, plan G10-G12): the Pending Edit Draft an MCP agent edits between tool calls.
 *
 * Storage is two additive `EditorProject` columns: `pendingEditJson` (this draft, or null) and
 * `pendingEditRevision` (monotonic, never reset). Every write is a compare-and-swap on the
 * revision, so two writers (two agent calls, later the web editor) never silently overwrite
 * each other.
 *
 * - A project with no stored draft reads as a fresh seed (G11) at the current revision; the seed
 *   is only written by the first edit (reads never write).
 * - An export records the revision it applied (`mcpPendingEditRevision` on the export input) and,
 *   on success, clears the draft only if the revision still matches (G12). The clear also bumps
 *   the revision, so the next export of the cleared project gets a fresh `mcp-export:` key.
 */

export const PENDING_EDIT_DRAFT_VERSION = 1;

export type PendingEditWindowEdit = {
  splitFrom?: number;
  removed?: true;
  index: number;
  src: string | null;
  importId?: string;
  imageJobId?: string;
  clipDuration?: number;
  /** "upload" / "original" / "ai" / "motion", or "style" = the picture stays (src stays null).
   *  Only the web stores "stock", an "upload" with its own `src`, and "clip" (a picture this clip
   *  already has in another window). */
  replacementKind: string;
  /** EP5 #11: how this window ends ("default" = drop its own value, follow the project default). */
  transition?: BrollTransitionEdit;
  /** U3: "cover" (fill, crop) or "contain" (whole picture over a blurred, darkened copy). */
  fit?: BrollFit;
  movement?: BrollMovement;
  /** Procedural Canvas / HyperFrames Motion B-Roll scene configuration. */
  motionTemplate?: MotionTemplateConfig;
  /** Only a pending whole-style pass owns this card. Manual picks omit this marker. */
  appliedMotionStyle?: true;
  /** From here on only the web writes: the window's new time (seconds), its switch (absent = as the
   *  picture says), and what the page must get back with a picture it chose itself. */
  start?: number;
  end?: number;
  enabled?: boolean;
  keyword?: string;
  stillImage?: boolean;
};

/** What an agent changed and no person has changed again since, for the tags on the web page. */
export type AgentChanges = {
  /** Indexes of windows. */
  windows: number[];
  /** The times of the cards. */
  text: { startMs: number; endMs: number }[];
  other: ("headline" | "music" | "look")[];
};

const AGENT_CHANGES_OTHER = ["headline", "music", "look"] as const;
const NO_AGENT_CHANGES: AgentChanges = { windows: [], text: [], other: [] };

/** EP5 #11 / U3: a window edit that changes only how the window looks, not its media. */
export const STYLE_ONLY_REPLACEMENT_KIND = "style";

export type PendingEditDraft = {
  version: 1;
  rootJobId: string;
  /** `project.activeJobId` when the draft was seeded (informational; the export always uses
   *  the project's CURRENT activeJobId as its source, G9). */
  baseJobId: string;
  captions: V2Caption[];
  originalCaptions: V2Caption[];
  words?: NonNullable<VideoJobPreviewData["words"]>;
  fullText?: string;
  cardLen: V2CardLen;
  subtitleConfig: V2SubConfig;
  /** Carried through unchanged (MCP never edits per-card colours). */
  captionOverrides: V2CardOverrides;
  headlineHook?: HeadlineHookConfig;
  /** Carried through unchanged from the project draft (MCP never edits the logo). */
  logoOverlay?: LogoOverlayConfig;
  /** EP5 U7: the music chosen after creation (`set_background_music`). Absent = the base
   *  render's own music, burned exactly as today. */
  backgroundMusic?: BackgroundMusicEdit;
  voiceVolume?: number;
  /** EP5 backlog #14 (ADR 0066: shared draft field, exposed to both web and MCP). 0-3000 ms,
   *  default 0 = today's behaviour. */
  tailHoldMs: number;
  windowEdits: PendingEditWindowEdit[];
  /** EP5 #11: a new project-default B-roll transition the next export re-renders with. */
  brollTransition?: BrollTransition;
  /** EP5 #4: a new project-level presenter auto punch-in zoom setting the next export re-renders with. */
  punchZoom?: boolean;
  /** EP5 #3: transition sound effects mode ("none" | "subtle"). */
  sfxMode?: SfxMode;
  /** The draft exists only because the creator edited subtitles on the web (ADR 0064 amendment).
   *  Headline, logo and music then come from the project, never from this draft. Any agent edit
   *  removes it (`updatePendingEditDraft`). It may hold picture changes too. */
  webOnly?: true;
  /** Absent on a `webOnly` draft, after a reset, and on a draft of an older release
   *  (`agentChangesOf` works it out then). Never part of an MCP answer. */
  agentChanges?: AgentChanges;
  freeOnly?: FreeOnlyChanges;
};

/**
 * What was changed of the pictures in the web's detailed editor, where putting pictures in never costs a minute. The
 * promise belongs to the change, not to the page: whatever page puts it in is refused rather than charged. Only the
 * changed fields stand here, as they were saved (`src: null`: the picture itself was not changed). What the draft does
 * not hold like that any more was put in, replaced or taken away, and is not promised any longer (`stillFreeOnly`).
 * An older release does not know the key and drops it.
 */
export type FreeOnlyChanges = Pick<PendingEditDraft, "windowEdits" | "brollTransition">;

/** True when the next export must re-render the B-roll/base (window edits, project transition, or punchZoom). */
export function draftHasBrollChanges(draft: Pick<PendingEditDraft, "windowEdits" | "brollTransition" | "punchZoom">): boolean {
  return draft.windowEdits.length > 0 || draft.brollTransition !== undefined || draft.punchZoom !== undefined;
}

/** The base render an export burns onto: `project.activeJobId`'s finished preview. */
export type PendingEditBase = {
  id: string;
  videoUrl: string;
  preview: VideoJobPreviewData;
};

export type PendingEditState = {
  projectId: string;
  revision: number;
  draft: PendingEditDraft;
  /** false = no usable stored draft; `draft` is a fresh seed that has not been written. */
  stored: boolean;
  base: PendingEditBase;
};

export type PendingEditLoadResult =
  | { ok: true; state: PendingEditState }
  | { ok: false; code: "project_not_found" | "source_not_exportable" };

/** `takenBack`: the window whose change was asked to be undone, the person's switch with it. */
export type PendingEditMutation =
  | { ok: true; draft: PendingEditDraft; takenBack?: number }
  | { ok: false; code: string; message: string };

export type PendingEditUpdateResult =
  | { ok: true; state: PendingEditState }
  | { ok: false; code: string; message?: string };

/** Revision value the CAS refuses to grow past (Int column). */
export const MAX_PENDING_EDIT_REVISION = 2_147_483_646;

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function parseJson(raw: string | null | undefined): unknown {
  if (!raw) return null;
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return null;
  }
}

/** Shared with T7's `set_headline_hook` so both seeding and later edits clamp against the
 *  identical clip-duration definition (never duplicated). */
export function draftDurationMs(preview: VideoJobPreviewData, captions: readonly V2Caption[]): number {
  return Math.max(preview.audioDurationMs || 0, captions[captions.length - 1]?.endMs ?? 0, 1_000);
}

/** Use the exact two frame roundings in buildV2BurnConfig, including the held tail. */
export function timelineDurationMs(preview: VideoJobPreviewData, captions: readonly V2Caption[], tailHoldMs = 0) {
  return Math.round((Math.round(draftDurationMs(preview, captions) * 30 / 1000)
    + Math.round(clampTailHoldMs(tailHoldMs) * 30 / 1000)) * 1000 / 30);
}

export function bindTimelineTitle(draft: PendingEditDraft, preview: VideoJobPreviewData) {
  if (draft.headlineHook?.wholeClip || draft.headlineHook?.startMs) {
    draft.headlineHook = normalizeHeadlineHook(draft.headlineHook,
      timelineDurationMs(preview, draft.captions, draft.tailHoldMs), draft.subtitleConfig.verticalPos) ?? undefined;
  }
}

function editorFields(draft: Pick<PendingEditDraft, "captions" | "originalCaptions" | "subtitleConfig" | "cardLen" | "captionOverrides" | "tailHoldMs">): EditorExportDraft {
  return {
    version: 1,
    captions: draft.captions,
    originalCaptions: draft.originalCaptions,
    subtitleConfig: draft.subtitleConfig,
    cardLen: draft.cardLen,
    captionOverrides: draft.captionOverrides,
    tailHoldMs: draft.tailHoldMs,
  };
}

/** Equal whatever the order of the keys; an absent field and an undefined one are the same. */
export function sameJson(left: unknown, right: unknown): boolean {
  const ordered = (_key: string, value: unknown) => (record(value)
    ? Object.fromEntries(Object.entries(value as object).sort(([a], [b]) => (a < b ? -1 : 1)))
    : value);
  return JSON.stringify(left, ordered) === JSON.stringify(right, ordered);
}

const isSeconds = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value >= 0;

function parseWindowEdits(value: unknown): PendingEditWindowEdit[] | null {
  if (!Array.isArray(value) || value.length > MAX_BROLL_WINDOW_EDITS) return null;
  const edits: PendingEditWindowEdit[] = [];
  for (const candidate of value) {
    const item = record(candidate);
    if (
      !item
      || !Number.isInteger(item.index)
      || (item.index as number) < 0
      || (item.splitFrom !== undefined && (!Number.isSafeInteger(item.splitFrom) || (item.splitFrom as number) < 0 || item.removed !== undefined))
      || (item.removed !== undefined && (item.removed !== true || item.src !== null || item.importId !== undefined || item.replacementKind !== "style"))
      || (item.src !== null && typeof item.src !== "string")
      || (item.importId !== undefined && typeof item.importId !== "string")
      || (item.imageJobId !== undefined && typeof item.imageJobId !== "string")
      || (item.clipDuration !== undefined && (typeof item.clipDuration !== "number" || !Number.isFinite(item.clipDuration) || item.clipDuration <= 0))
      || typeof item.replacementKind !== "string"
      || (item.transition !== undefined && !isBrollTransitionEdit(item.transition))
      || (item.movement !== undefined && (!isBrollMovement(item.movement) || item.removed || item.fit === "contain" || item.replacementKind === "motion"))
      || (item.fit !== undefined && !isBrollFit(item.fit))
      || (item.start !== undefined && !isSeconds(item.start))
      || (item.end !== undefined && !isSeconds(item.end))
      || (item.enabled !== undefined && typeof item.enabled !== "boolean")
      || (item.keyword !== undefined && typeof item.keyword !== "string")
      || (item.stillImage !== undefined && typeof item.stillImage !== "boolean")
    ) return null;
    const motionTemplate = item.motionTemplate !== undefined
      ? normalizeMotionTemplateConfig(item.motionTemplate)
      : undefined;
    if (item.motionTemplate !== undefined && !motionTemplate) return null;
    edits.push({
      index: item.index as number,
      src: item.src as string | null,
      ...(typeof item.importId === "string" ? { importId: item.importId } : {}),
      ...(typeof item.imageJobId === "string" ? { imageJobId: item.imageJobId } : {}),
      ...(typeof item.clipDuration === "number" && Number.isFinite(item.clipDuration) && item.clipDuration > 0
        ? { clipDuration: item.clipDuration }
        : {}),
      replacementKind: item.replacementKind,
      ...(isBrollTransitionEdit(item.transition) ? { transition: item.transition } : {}),
      ...(isBrollMovement(item.movement) ? { movement: item.movement } : {}),
      ...(isBrollFit(item.fit) ? { fit: item.fit } : {}),
      ...(motionTemplate ? { motionTemplate } : {}),
      ...(motionTemplate && item.replacementKind === "motion" && item.appliedMotionStyle === true
        ? { appliedMotionStyle: true as const } : {}),
      // After the older fields: a re-render finds the entries it applied by their exact JSON.
      ...(typeof item.splitFrom === "number" ? { splitFrom: item.splitFrom } : {}),
      ...(item.removed === true ? { removed: true } : {}),
      ...(isSeconds(item.start) ? { start: item.start } : {}),
      ...(isSeconds(item.end) ? { end: item.end } : {}),
      ...(typeof item.enabled === "boolean" ? { enabled: item.enabled } : {}),
      ...(typeof item.keyword === "string" ? { keyword: item.keyword } : {}),
      ...(typeof item.stillImage === "boolean" ? { stillImage: item.stillImage } : {}),
    });
  }
  return edits;
}

const BESIDE_THE_PICTURE = ["removed", "splitFrom", "start", "end", "transition", "fit", "movement"] as const;
/** What a re-render is asked for has no `null` and no kind it does not need; the draft has both. */
type ChangedWindow = Partial<Omit<PendingEditWindowEdit, "src">> & { index: number; src?: string | null };

/** The first picture of a window that had none: off, without saying so. */
const switchOf = ({ enabled, replacementKind, src }: ChangedWindow) => enabled ?? (replacementKind === "original" && !src ? false : undefined);

/** Of `promised` what is still there, word for word, in a draft or in what a page asks to put in. Undefined: nothing. */
export function stillFreeOnly(
  promised: FreeOnlyChanges | undefined, now: { windowEdits: ChangedWindow[]; brollTransition?: BrollTransition },
): FreeOnlyChanges | undefined {
  if (!promised) return undefined;
  const edits = new Map(now.windowEdits.map((edit) => [edit.index, edit]));
  const windowEdits = promised.windowEdits.flatMap(({ index, src, replacementKind, motionTemplate, enabled, ...beside }) => {
    const edit = edits.get(index);
    if (!edit) return [];
    const picture = src !== null && edit.src === src && (!motionTemplate || sameJson(motionTemplate, edit.motionTemplate));
    const switched = src === null && enabled !== undefined && switchOf(edit) === enabled && (!enabled || !edit.src);
    const same = BESIDE_THE_PICTURE.filter((field) => beside[field] !== undefined && beside[field] === edit[field]);
    return picture || switched || same.length > 0 ? [{
      index, src: picture ? src : null, replacementKind: picture ? replacementKind : STYLE_ONLY_REPLACEMENT_KIND,
      ...(picture && motionTemplate ? { motionTemplate } : {}),
      ...(switched ? { enabled } : {}),
      ...Object.fromEntries(same.map((field) => [field, beside[field]])),
    }] : [];
  });
  const transition = promised.brollTransition !== undefined && promised.brollTransition === now.brollTransition;
  return windowEdits.length > 0 || transition
    ? { windowEdits, ...(transition ? { brollTransition: promised.brollTransition } : {}) } : undefined;
}

/** What is promised once the detailed editor has saved `after` over `before`. */
export function freeOnlyAfter(before: Pick<PendingEditDraft, "windowEdits" | "brollTransition" | "freeOnly"> | null, after: PendingEditDraft): FreeOnlyChanges | undefined {
  const byIndex = (edits: PendingEditWindowEdit[] = []) => new Map(edits.map((edit) => [edit.index, edit]));
  const [earlier, promised] = [byIndex(before?.windowEdits), byIndex(before?.freeOnly?.windowEdits)];
  const windowEdits = after.windowEdits.map((edit) => {
    const was: ChangedWindow = earlier.get(edit.index) ?? { index: edit.index, src: null };
    const { index, src, replacementKind, motionTemplate } = edit;
    const enabled = switchOf(edit);
    const picture = (was.src ?? null) !== src || !sameJson(was.motionTemplate, motionTemplate) || switchOf(was) !== enabled;
    return {
      ...(promised.get(index) ?? { index, src: null, replacementKind: STYLE_ONLY_REPLACEMENT_KIND }),
      ...(picture ? { src, replacementKind, motionTemplate, enabled } : {}),
      ...Object.fromEntries(BESIDE_THE_PICTURE.filter((field) => edit[field] !== undefined && edit[field] !== was[field]).map((field) => [field, edit[field]])),
    };
  });
  const brollTransition = after.brollTransition !== before?.brollTransition ? after.brollTransition : before?.freeOnly?.brollTransition;
  return stillFreeOnly({ windowEdits, ...(brollTransition ? { brollTransition } : {}) }, after);
}

function parseFreeOnly(value: unknown): FreeOnlyChanges | undefined {
  const input = record(value);
  const windowEdits = input && parseWindowEdits(input.windowEdits);
  if (!windowEdits) return undefined;
  return { windowEdits, ...(isBrollTransition(input.brollTransition) ? { brollTransition: input.brollTransition } : {}) };
}

/** Malformed reads as absent: the list is only for display and can be worked out again. */
function parseAgentChanges(value: unknown): AgentChanges | undefined {
  const input = record(value);
  if (!input || !Array.isArray(input.windows) || !Array.isArray(input.text) || !Array.isArray(input.other)) return undefined;
  const text = input.text.map(record);
  if (!input.windows.every((index) => Number.isInteger(index) && index >= 0)
    || !text.every((span) => span && Number.isFinite(span.startMs) && Number.isFinite(span.endMs))
    || !input.other.every((name) => AGENT_CHANGES_OTHER.includes(name))) return undefined;
  return {
    windows: input.windows as number[],
    text: text.map((span) => ({ startMs: span!.startMs as number, endMs: span!.endMs as number })),
    other: input.other as AgentChanges["other"],
  };
}

/**
 * The one way a draft becomes stored text. A `webOnly` draft is stored without the fields that are
 * the project's or the render's. With picture changes it also carries `webPictures`: `webOnly` next
 * to window edits, or to a `brollTransition`, was never written before, and stays unbelieved without that mark.
 */
export function pendingEditDraftJson(draft: PendingEditDraft): string {
  if (draft.freeOnly) draft = { ...draft, freeOnly: stillFreeOnly(draft.freeOnly, draft) };
  if (!draft.webOnly) return JSON.stringify(draft);
  const { words: _words, fullText: _fullText, headlineHook: _headline, logoOverlay: _logo, backgroundMusic: _music, agentChanges: _changes, ...own } = draft;
  delete own.voiceVolume;
  const pictures = draft.windowEdits.length > 0 || draft.brollTransition !== undefined;
  return JSON.stringify({ ...own, ...(pictures ? { webPictures: true } : {}) });
}

/** Tolerant reader: anything malformed reads as "no stored draft" (the caller reseeds). */
export function parsePendingEditDraft(raw: string | null | undefined): PendingEditDraft | null {
  const input = record(parseJson(raw));
  if (!input || input.version !== PENDING_EDIT_DRAFT_VERSION) return null;
  if (typeof input.rootJobId !== "string" || !input.rootJobId) return null;
  if (typeof input.baseJobId !== "string" || !input.baseJobId) return null;
  const editor = normalizeEditorExportDraft({ ...input, version: 1 });
  const windowEdits = parseWindowEdits(input.windowEdits);
  if (!editor || !windowEdits || windowEdits.some(e => e.splitFrom !== undefined && e.start === undefined)) return null;
  const freeOnly = parseFreeOnly(input.freeOnly);
  if (input.webOnly === true && ((windowEdits.length === 0 && input.brollTransition === undefined) || input.webPictures === true)
    && input.punchZoom === undefined) {
    // Whatever else is stored is ignored: the project's own headline, logo and music, and the
    // render's own words and full text, are always newer than a copy of them would be.
    return {
      version: 1,
      rootJobId: input.rootJobId,
      baseJobId: input.baseJobId,
      captions: editor.captions,
      originalCaptions: editor.originalCaptions,
      cardLen: editor.cardLen,
      subtitleConfig: editor.subtitleConfig as V2SubConfig,
      captionOverrides: editor.captionOverrides,
      tailHoldMs: clampTailHoldMs(editor.tailHoldMs),
      windowEdits,
      ...(isBrollTransition(input.brollTransition) ? { brollTransition: input.brollTransition } : {}),
      ...(isSfxMode(input.sfxMode) ? { sfxMode: input.sfxMode } : {}),
      webOnly: true,
      ...(freeOnly ? { freeOnly } : {}),
    };
  }
  const words = Array.isArray(input.words) ? input.words as PendingEditDraft["words"] : undefined;
  const fullText = typeof input.fullText === "string" ? input.fullText : undefined;
  const headlineHook = input.headlineHook === undefined
    ? undefined
    : savedHeadlineHook(input.headlineHook, 86_400_000, editor.subtitleConfig.verticalPos);
  const logoOverlay = input.logoOverlay === undefined ? undefined : normalizeLogoOverlayConfig(input.logoOverlay);
  const backgroundMusic = input.backgroundMusic === undefined ? undefined : normalizeBackgroundMusicEdit(input.backgroundMusic);
  if (input.voiceVolume !== undefined && !isVoiceVolume(input.voiceVolume)) return null;
  if (headlineHook === null || logoOverlay === null || backgroundMusic === null) return null;
  const subtitleConfig = editor.subtitleConfig as V2SubConfig;
  if (input.brollTransition !== undefined && !isBrollTransition(input.brollTransition)) return null;
  if (input.punchZoom !== undefined && typeof input.punchZoom !== "boolean") return null;
  if (input.sfxMode !== undefined && !isSfxMode(input.sfxMode)) return null;
  const agentChanges = parseAgentChanges(input.agentChanges);
  return {
    version: 1,
    rootJobId: input.rootJobId,
    baseJobId: input.baseJobId,
    captions: editor.captions,
    originalCaptions: editor.originalCaptions,
    ...(words ? { words } : {}),
    ...(fullText !== undefined ? { fullText } : {}),
    cardLen: editor.cardLen,
    subtitleConfig,
    captionOverrides: editor.captionOverrides,
    ...(headlineHook ? { headlineHook: titleInLook(headlineHook, subtitleConfig.look) } : {}),
    ...(logoOverlay ? { logoOverlay } : {}),
    ...(backgroundMusic ? { backgroundMusic } : {}),
    ...(isVoiceVolume(input.voiceVolume) ? { voiceVolume: input.voiceVolume } : {}),
    tailHoldMs: clampTailHoldMs(editor.tailHoldMs),
    windowEdits,
    ...(isBrollTransition(input.brollTransition) ? { brollTransition: input.brollTransition } : {}),
    ...(typeof input.punchZoom === "boolean" ? { punchZoom: input.punchZoom } : {}),
    ...(isSfxMode(input.sfxMode) ? { sfxMode: input.sfxMode } : {}),
    ...(agentChanges ? { agentChanges } : {}),
    ...(freeOnly ? { freeOnly } : {}),
  };
}

type TimeSpan = { startMs: number; endMs: number };

/** The times of the B-roll windows, with the joints a draft moves: one row on the page each. */
export function windowRows(preview: Pick<VideoJobPreviewData, "config">, windowEdits: PendingEditWindowEdit[]): TimeSpan[] {
  if (windowEdits.some(hasStructure)) {
    const layout = pictureLayout(mediaWindows(preview.config), windowEdits);
    if (Array.isArray(layout)) return layout.map(({ start, end }) => ({ startMs: start * 1000, endMs: end * 1000 }));
  }
  const edits = new Map(windowEdits.map((edit) => [edit.index, edit]));
  return mediaWindows(preview.config).map((window, index) => ({
    startMs: Number(edits.get(index)?.start ?? window.start) * 1_000,
    endMs: Number(edits.get(index)?.end ?? window.end) * 1_000,
  }));
}

/**
 * The cards of `cards` that `others` does not have. After a change of the card length the cards are
 * cut anew, so only those count where the words themselves differ.
 */
function differentCards(cards: V2Caption[], others: V2Caption[], cutAnew: boolean): Set<V2Caption> {
  const key = (card: V2Caption) => `${card.startMs}|${card.endMs}|${card.text}`;
  const known = new Set(others.map(key));
  const different = cards.filter((card) => !known.has(key(card)));
  if (!cutAnew) return new Set(different);
  const words = (list: V2Caption[]) => list.map((card) => card.text.replace(/\s+/g, ""));
  const own = words(cards);
  const [text, other] = [own.join(""), words(others).join("")];
  if (text === other) return new Set();
  const limit = Math.min(text.length, other.length);
  let from = 0;
  while (from < limit && text[from] === other[from]) from += 1;
  let tail = 0;
  while (tail < limit - from && text[text.length - 1 - tail] === other[other.length - 1 - tail]) tail += 1;
  // Words only left out here still belong to the card they were in or next to.
  const to = Math.max(text.length - tail, from + 1);
  const changed = new Set<V2Caption>();
  let at = 0;
  cards.forEach((card, index) => {
    const end = at + own[index]!.length;
    if (at < to && end > from) changed.add(card);
    at = end;
  });
  return changed;
}

/** At least half of the shorter one lies in the other. */
function covers(span: TimeSpan, card: TimeSpan): boolean {
  const overlap = Math.min(span.endMs, card.endMs) - Math.max(span.startMs, card.startMs);
  return overlap > 0 && overlap * 2 >= Math.min(span.endMs - span.startMs, card.endMs - card.startMs);
}

/**
 * Both writers go through this: what an agent changes is added, and what a person changes on the web
 * leaves the list (a word takes its whole row along: `rows`, the windows of the clip).
 */
export function nextAgentChanges(
  current: AgentChanges,
  before: PendingEditDraft,
  after: PendingEditDraft,
  writer: "agent" | "web",
  rows: TimeSpan[] = [],
): AgentChanges {
  const agent = writer === "agent";

  const windows = new Set(current.windows);
  const was = new Map(before.windowEdits.map((edit) => [edit.index, edit]));
  const is = new Map(after.windowEdits.map((edit) => [edit.index, edit]));
  for (const index of new Set([...was.keys(), ...is.keys()])) {
    const edit = is.get(index);
    if (sameJson(was.get(index), edit)) continue;
    const something = edit && (edit.replacementKind !== STYLE_ONLY_REPLACEMENT_KIND || edit.transition || edit.fit || edit.movement || hasStructure(edit));
    // An agent that takes a change back: its own is no longer there, a person's was changed.
    if (agent && (something || !windows.has(index))) windows.add(index);
    else windows.delete(index);
  }

  const cutAnew = before.cardLen !== after.cardLen;
  const changed = differentCards(after.captions, before.captions, cutAnew);
  const inRow = (row: TimeSpan, card: TimeSpan) => {
    const middle = (card.startMs + card.endMs) / 2;
    return middle >= row.startMs && middle < row.endMs;
  };
  const touched = agent
    ? []
    : [...changed, ...differentCards(before.captions, after.captions, cutAnew)]
      .flatMap((card) => rows.filter((row) => inRow(row, card)));
  const text = after.captions.filter((card) => (agent
    ? changed.has(card) || current.text.some((span) => covers(span, card))
    : !changed.has(card) && !touched.some((row) => inRow(row, card)) && current.text.some((span) => covers(span, card))));

  const look = (draft: PendingEditDraft) => {
    const { sfxMode: _sfxMode, ...subtitleConfig } = draft.subtitleConfig;
    return [subtitleConfig, draft.cardLen, draft.tailHoldMs, draft.sfxMode, draft.brollTransition, draft.punchZoom];
  };
  const sounds = [before.subtitleConfig.sfxMode, after.subtitleConfig.sfxMode] as const;
  // The page always sends the sound setting; one that was not there before is not a change.
  const soundChanged = sounds[0] !== sounds[1] && (agent || (sounds[0] !== undefined && sounds[1] !== undefined));
  const differs = {
    headline: !sameJson(before.headlineHook, after.headlineHook),
    music: !sameJson(before.backgroundMusic, after.backgroundMusic) || before.voiceVolume !== after.voiceVolume,
    look: soundChanged || !sameJson(look(before), look(after)),
  };
  return {
    windows: [...windows].sort((left, right) => left - right),
    text: text.map(({ startMs, endMs }) => ({ startMs, endMs })),
    other: AGENT_CHANGES_OTHER.filter((name) => (differs[name] ? agent : current.other.includes(name))),
  };
}

/**
 * G11: a fresh draft, each field from its named source:
 *  - captions: the latest export's `editSnapshot.captions`, else the base preview's captions;
 *  - originalCaptions / words / fullText: the latest export snapshot, else the base preview;
 *  - cardLen / subtitleConfig: the snapshot, else the root's resolved MCP design (T4);
 *  - captionOverrides: the snapshot (carried unchanged), else none;
 *  - headlineHook / logoOverlay / backgroundMusic: the project's `draftJson` (an MCP export writes
 *    the headline and music it applied there, #7 — see `clearPendingEditDraftIfRevision`; the web
 *    autosaves its own values there);
 *  - windowEdits: empty (replacements an export already rendered live in the base itself), or the
 *    pictures the creator chose on the web, with the transition between them.
 *
 * `webDraft` (a `webOnly` draft of this base) stands in for the export snapshot in every field it
 * carries: the result is what the web shows, ready for the agent.
 */
export function seedPendingEditDraft(input: {
  rootJobId: string;
  rootInputJson: string;
  base: PendingEditBase;
  latestExportSnapshot: EditorExportSnapshot | null;
  projectDraftJson: string | null;
  webDraft?: PendingEditDraft;
}): PendingEditDraft {
  const snapshot = input.latestExportSnapshot;
  const edits = input.webDraft ?? snapshot;
  const preview = input.base.preview;
  const rootInput = (record(parseJson(input.rootInputJson)) ?? {}) as ResolvedMcpSubtitleJobInput;
  const job = rootInput as Record<string, unknown>;
  const templateId = isActiveStylePackId(job.templateId) ? job.templateId : undefined;
  const design = resolvedMcpSubtitleDesignFromInput(rootInput);
  const originalCaptions = (edits?.originalCaptions ?? preview.captions).map((caption) => ({ ...caption }));
  const words = snapshot?.preview.words ?? preview.words;
  const fullText = snapshot?.preview.fullText ?? preview.fullText;
  const projectDraft = record(parseJson(input.projectDraftJson)) ?? {};
  const subtitleConfig = (edits?.subtitleConfig as V2SubConfig | undefined) ?? { ...design.design };
  // Match the editor's first open, including uploads with sentence-level ASR.
  // Saved edits and snapshots already own their text, tags and timing.
  const captions = !edits && design.cardLen !== "sentence" && originalCaptions.length && !isFirstLookClip(preview)
    ? freshWordCaptions(preview, design.cardLen, subtitleConfig)
    : (edits?.captions ?? originalCaptions).map(caption => ({ ...caption }));
  const savedTitle = record(projectDraft.headlineHook ?? job.headlineHook);
  const totalDurationMs = savedTitle?.wholeClip || savedTitle?.startMs
    ? timelineDurationMs(preview, captions, edits?.tailHoldMs) : draftDurationMs(preview, captions);
  const projectHeadlineHook = projectDraft.headlineHook !== undefined
    ? normalizeHeadlineHook(projectDraft.headlineHook, totalDurationMs, subtitleConfig.verticalPos)
    : undefined;
  const requestedHook = titleInLook(projectDraft.headlineHook !== undefined
    ? projectHeadlineHook && fillHeadlineFromScript(
        projectHeadlineHook,
        fullText?.trim() || captions.map((caption) => caption.text).join(" ").trim(),
        totalDurationMs,
        subtitleConfig.verticalPos,
      )
    : resolveInitialHeadlineHookFromJobInput(
        rootInput as Record<string, unknown>,
        totalDurationMs,
        subtitleConfig.verticalPos,
        fullText?.trim() || captions.map(c => c.text).join(" "),
      ) ?? (edits || isFirstLookClip(preview) ? undefined : automaticHeadlineHook({
        script: job.script, fullText, captions, durationMs: totalDurationMs, design: subtitleConfig,
        templateId, templatePreset: templateId && stylePack(templateId).headlineHookPreset,
      })), subtitleConfig.look);
  // The agent reads and edits the words the picture shows.
  const { bgVideos, faceSafePlacement } = (preview.config ?? {}) as { bgVideos?: OpeningScene[]; faceSafePlacement?: boolean };
  const headlineHook = requestedHook && faceSafePlacement !== false ? titleOfPair(requestedHook, bgVideos, true) : requestedHook;
  const logoOverlay = normalizeLogoOverlayConfig(projectDraft.logoOverlay);
  const backgroundMusic = normalizeBackgroundMusicEdit(projectDraft.backgroundMusic);
  return {
    version: 1,
    rootJobId: input.rootJobId,
    baseJobId: input.webDraft?.baseJobId ?? input.base.id,
    captions,
    originalCaptions,
    ...(Array.isArray(words) ? { words } : {}),
    ...(typeof fullText === "string" ? { fullText } : {}),
    cardLen: edits?.cardLen ?? design.cardLen,
    subtitleConfig,
    captionOverrides: edits?.captionOverrides ?? {},
    ...(headlineHook ? { headlineHook } : {}),
    ...(logoOverlay ? { logoOverlay } : {}),
    ...(backgroundMusic ? { backgroundMusic } : {}),
    ...(isVoiceVolume(projectDraft.voiceVolume) && backgroundMusicVoiceFile(preview) ? { voiceVolume: projectDraft.voiceVolume } : {}),
    tailHoldMs: clampTailHoldMs(edits?.tailHoldMs),
    windowEdits: input.webDraft?.windowEdits.map((edit) => ({ ...edit })) ?? [],
    ...(input.webDraft?.brollTransition ? { brollTransition: input.webDraft.brollTransition } : {}),
    ...(input.webDraft?.sfxMode ? { sfxMode: input.webDraft.sfxMode } : {}),
    ...(input.webDraft?.freeOnly ? { freeOnly: input.webDraft.freeOnly } : {}),
    ...(input.webDraft ? { webOnly: true as const } : {}),
  };
}

/**
 * The edits of the export the clip stands at. A press for a file that was made before is answered
 * with that older export, and the project then names it; else it is the newest finished one.
 */
export async function latestExportSnapshot(userId: string, projectId: string): Promise<EditorExportSnapshot | null> {
  const finished = { userId, projectId, type: "export", status: "done" };
  const project = await prisma.editorProject.findFirst({ where: { id: projectId, userId }, select: { activeExportJobId: true } });
  if (project?.activeExportJobId) {
    const active = await prisma.videoJob.findFirst({ where: { ...finished, id: project.activeExportJobId }, select: { outputJson: true } });
    const snapshot = parseVideoJobOutput(active?.outputJson ?? null)?.editSnapshot;
    if (snapshot) return snapshot;
  }
  const latest = await prisma.videoJob.findFirst({
    where: finished,
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: { outputJson: true },
  });
  return parseVideoJobOutput(latest?.outputJson ?? null)?.editSnapshot ?? null;
}

/** `draft.agentChanges`, or for a draft without it (an older release, a reset) the difference to a
 *  fresh draft: the last export, else the clip as it was made. */
export async function agentChangesOf(userId: string, projectId: string, draft: PendingEditDraft, base: PendingEditBase): Promise<AgentChanges> {
  if (draft.webOnly) return NO_AGENT_CHANGES;
  if (draft.agentChanges) return draft.agentChanges;
  const [root, project, snapshot] = await Promise.all([
    prisma.videoJob.findFirst({ where: { id: draft.rootJobId, userId }, select: { inputJson: true } }),
    prisma.editorProject.findFirst({ where: { id: projectId, userId }, select: { draftJson: true } }),
    latestExportSnapshot(userId, projectId),
  ]);
  if (!root || !project) return NO_AGENT_CHANGES;
  // Through the reader, so both sides went through the same clean-up.
  const seed = parsePendingEditDraft(JSON.stringify(seedPendingEditDraft({
    rootJobId: draft.rootJobId,
    rootInputJson: root.inputJson,
    base,
    latestExportSnapshot: snapshot,
    projectDraftJson: project.draftJson,
  })));
  return seed ? nextAgentChanges(NO_AGENT_CHANGES, seed, draft, "agent") : NO_AGENT_CHANGES;
}

/**
 * The clip's first render, found by following `sourceJobId` back from any job of the project (a
 * Held Preview is its own first render). Null when the way back is broken: then nobody knows what
 * the first pictures were.
 */
export async function firstCreateJob(userId: string, projectId: string, jobId: string): Promise<{ id: string; inputJson: string; preview: VideoJobPreviewData | null } | null> {
  const visited = new Set<string>();
  let id = jobId;
  while (!visited.has(id)) {
    visited.add(id);
    const job = await prisma.videoJob.findFirst({ where: { id, userId, projectId }, select: { type: true, inputJson: true } });
    if (!job) return null;
    const source = record(parseJson(job.inputJson))?.sourceJobId;
    if (typeof source === "string" && source) {
      id = source;
      continue;
    }
    if (job.type !== "create") return null;
    const first = await prisma.videoJob.findFirst({ where: { id, userId, projectId }, select: { outputJson: true } });
    return { id, inputJson: job.inputJson, preview: parseVideoJobOutput(first?.outputJson ?? null)?.preview ?? null };
  }
  return null;
}

type ResolvedProjectAndBase = {
  ok: true;
  project: { id: string; activeJobId: string | null; draftJson: string | null; pendingEditJson: string | null; pendingEditRevision: number };
  base: PendingEditBase;
  baseInputJson: string;
};
type ResolveProjectAndBaseResult = ResolvedProjectAndBase | { ok: false; code: "project_not_found" | "source_not_exportable" };

/** Owner-scoped project + base lookup shared by `loadPendingEditState` and `discardPendingEditDraft`
 *  (G9: the base is always the project's CURRENT `activeJobId`, a finished render with a preview). */
async function resolveProjectAndBase(
  userId: string,
  root: { id: string; projectId: string | null },
): Promise<ResolveProjectAndBaseResult> {
  if (!root.projectId) return { ok: false, code: "project_not_found" };
  const project = await prisma.editorProject.findFirst({
    where: { id: root.projectId, userId, status: { not: "archived" } },
    select: { id: true, activeJobId: true, draftJson: true, pendingEditJson: true, pendingEditRevision: true },
  });
  if (!project) return { ok: false, code: "project_not_found" };
  const baseRow = await prisma.videoJob.findFirst({
    where: { id: project.activeJobId ?? root.id, userId, projectId: project.id, status: "done" },
    select: { id: true, inputJson: true, outputJson: true },
  });
  const output = parseVideoJobOutput(baseRow?.outputJson ?? null);
  const preview = output?.preview;
  if (!baseRow || !output?.videoUrl || !preview || !Array.isArray(preview.captions) || preview.captions.length === 0) {
    return { ok: false, code: "source_not_exportable" };
  }
  const base: PendingEditBase = { id: baseRow.id, videoUrl: output.videoUrl, preview };
  return { ok: true, project, base, baseInputJson: baseRow.inputJson };
}

/**
 * Owner-scoped load of the draft for a held root's project. The base is the project's current
 * `activeJobId` (G9), which must be a finished render of this project with a preview.
 *
 * A `webOnly` draft counts whenever it is for the current base, whatever root it was saved under:
 * a base the web re-rendered carries no link to the Held Preview, and an agent that did not see
 * the creator's saved subtitles would write over them. For another base it is not a live draft,
 * except right after the agent's own export re-rendered the base this draft was made on: the hop
 * that follows moves the draft along and exports it.
 */
export async function loadPendingEditState(
  userId: string,
  root: { id: string; inputJson: string; projectId: string | null },
): Promise<PendingEditLoadResult> {
  const resolved = await resolveProjectAndBase(userId, root);
  if (!resolved.ok) return resolved;
  const { project, base } = resolved;

  const stored = parsePendingEditDraft(project.pendingEditJson);
  const baseInput = record(parseJson(resolved.baseInputJson)) ?? {};
  const reRenderedBase = baseInput.mode === "broll-rerender" && baseInput.mcpRootJobId === root.id ? baseInput.sourceJobId : null;
  const webDraft = stored?.webOnly && (stored.baseJobId === base.id || stored.baseJobId === reRenderedBase) ? stored : undefined;
  if (stored && !stored.webOnly && stored.rootJobId === root.id) {
    bindTimelineTitle(stored, base.preview);
    return { ok: true, state: { projectId: project.id, revision: project.pendingEditRevision, draft: stored, stored: true, base } };
  }
  const draft = seedPendingEditDraft({
    rootJobId: root.id,
    rootInputJson: root.inputJson,
    base,
    latestExportSnapshot: await latestExportSnapshot(userId, project.id),
    projectDraftJson: project.draftJson,
    webDraft,
  });
  return { ok: true, state: { projectId: project.id, revision: project.pendingEditRevision, draft, stored: Boolean(webDraft), base } };
}

/**
 * T7 (G20): reset the draft to a fresh seed of the CURRENT base, discarding any stored edits.
 * CAS write with one internal retry, same shape as `updatePendingEditDraft`.
 *
 * For the web page's "back to before the agent": `expectedRevision` = only that revision may be
 * thrown away (no retry on a newer one), `leaveNoDraft` = store no draft instead of the seed,
 * `onlyIf` = more conditions on the project, checked in the same statement.
 */
export async function discardPendingEditDraft(
  userId: string,
  root: { id: string; inputJson: string; projectId: string | null },
  options: { expectedRevision?: number; leaveNoDraft?: boolean; onlyIf?: Prisma.EditorProjectWhereInput } = {},
): Promise<PendingEditUpdateResult> {
  for (let attempt = 0; attempt < (options.expectedRevision === undefined ? 2 : 1); attempt += 1) {
    const resolved = await resolveProjectAndBase(userId, root);
    if (!resolved.ok) return { ok: false, code: resolved.code };
    const { project, base } = resolved;
    if (options.expectedRevision !== undefined && options.expectedRevision !== project.pendingEditRevision) break;
    const draft = seedPendingEditDraft({
      rootJobId: root.id,
      rootInputJson: root.inputJson,
      base,
      latestExportSnapshot: await latestExportSnapshot(userId, project.id),
      projectDraftJson: project.draftJson,
    });
    const stored = !options.leaveNoDraft;
    if (await savePendingEditDraft(userId, project.id, project.pendingEditRevision, stored ? draft : null, options.onlyIf)) {
      return {
        ok: true,
        state: { projectId: project.id, revision: project.pendingEditRevision + 1, draft, stored, base },
      };
    }
  }
  return { ok: false, code: "stale_revision" };
}

/**
 * CAS write: stores `draft` (null = no draft) at `expectedRevision + 1` only if the row is still at
 * `expectedRevision`. `false` = another writer won (or the draft is too large to store).
 * `onlyIf` adds conditions on the project, checked in the same statement.
 */
export async function savePendingEditDraft(
  userId: string,
  projectId: string,
  expectedRevision: number,
  draft: PendingEditDraft | null,
  onlyIf: Prisma.EditorProjectWhereInput = {},
): Promise<boolean> {
  if (!Number.isInteger(expectedRevision) || expectedRevision < 0 || expectedRevision > MAX_PENDING_EDIT_REVISION) {
    return false;
  }
  const json = draft && pendingEditDraftJson(draft);
  if (json && Buffer.byteLength(json, "utf8") > MAX_EDITOR_PROJECT_DRAFT_BYTES) return false;
  const written = await prisma.editorProject.updateMany({
    where: { ...onlyIf, id: projectId, userId, pendingEditRevision: expectedRevision },
    data: { pendingEditJson: json, pendingEditRevision: expectedRevision + 1 },
  });
  return written.count === 1;
}

/**
 * The agent tools know a window's picture, transition and fit. What the creator changed beside
 * those stays when a tool replaces or removes the entry: the window's time always, and its switch
 * unless the tool put another picture there or says that it took the window back (`takenBack`).
 */
function keepWebWindowFields(before: PendingEditDraft, after: PendingEditDraft, takenBack?: number): PendingEditWindowEdit[] {
  const removed = new Map(before.windowEdits.filter(e => e.removed).map(e => [e.index, e]));
  const edits = after.windowEdits.map(edit => ({ ...(removed.get(edit.index) ?? edit) }));
  const byIndex = new Map(edits.map((edit) => [edit.index, edit]));
  for (const earlier of before.windowEdits) {
    const time = {
      ...(earlier.splitFrom !== undefined ? { splitFrom: earlier.splitFrom } : {}),
      ...(earlier.removed ? { removed: true as const } : {}),
      ...(earlier.start !== undefined ? { start: earlier.start } : {}),
      ...(earlier.end !== undefined ? { end: earlier.end } : {}),
    };
    const edit = byIndex.get(earlier.index);
    if (edit) {
      Object.assign(edit, time);
      continue;
    }
    const keepSwitch = earlier.replacementKind === STYLE_ONLY_REPLACEMENT_KIND && earlier.enabled !== undefined
      && earlier.index !== takenBack;
    if (Object.keys(time).length === 0 && !keepSwitch) continue;
    edits.push({ index: earlier.index, src: null, replacementKind: STYLE_ONLY_REPLACEMENT_KIND, ...time, ...(keepSwitch ? { enabled: earlier.enabled } : {}) });
  }
  return edits;
}

/**
 * Load → mutate → CAS save, retried once on a lost CAS (G10). A second loss returns
 * `stale_revision`; a mutation refusal is returned unchanged and writes nothing.
 * Every caller is an agent edit, so the saved draft is never `webOnly`, and what changed is noted
 * as the agent's (`agentChanges`).
 */
export async function updatePendingEditDraft(
  userId: string,
  root: { id: string; inputJson: string; projectId: string | null },
  mutate: (draft: PendingEditDraft, state: PendingEditState) => PendingEditMutation,
): Promise<PendingEditUpdateResult> {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const loaded = await loadPendingEditState(userId, root);
    if (!loaded.ok) return { ok: false, code: loaded.code };
    const { state } = loaded;
    const mutation = mutate(structuredClone(state.draft), state);
    if (!mutation.ok) return { ok: false, code: mutation.code, message: mutation.message };
    const { webOnly, ...before } = state.draft;
    delete mutation.draft.webOnly;
    bindTimelineTitle(mutation.draft, state.base.preview);
    if (mutation.draft.headlineHook) mutation.draft.headlineHook = titleInLook(mutation.draft.headlineHook, mutation.draft.subtitleConfig.look);
    mutation.draft.windowEdits = keepWebWindowFields(before, mutation.draft, mutation.takenBack);
    const edits = mutation.draft.windowEdits;
    if (edits.length > MAX_BROLL_WINDOW_EDITS) return { ok: false, code: "invalid_input" };
    if (edits.some(hasStructure)) {
      if (before.baseJobId !== state.base.id) return { ok: false, code: "stale_revision" };
      if (process.env.EDITOR_WINDOW_STRUCTURE === "0" && addsStructure(before.windowEdits, edits)) return { ok: false, code: "invalid_input" };
      const layout = pictureLayout(mediaWindows(state.base.preview.config), edits);
      if ("error" in layout) return { ok: false, code: "invalid_input", message: layout.error };
    }
    // A caption edit must not probe every file in a picture draft.
    if (edits.some(e => e.movement) && !sameJson(before.windowEdits, edits)) {
      const first = await firstCreateJob(userId, state.projectId, state.base.id);
      const resolved = resolvePendingWindowMedia(first?.preview ?? null, edits, await ownedDraftImports(userId, mutation.draft), state.base.preview.config);
      const ready = resolved.flatMap(row => row.status === "ready" && row.edit ? [row.edit] : []);
      const { movementsAllowed } = await import("../broll-movement.server");
      if (ready.filter(e => e.movement).length !== edits.filter(e => e.movement).length
        || !await movementsAllowed(userId, state.base.preview, first?.preview ?? null, ready)) {
        return { ok: false, code: "invalid_input", message: "ช่วงนี้ใช้การขยับภาพไม่ได้ ดู windows[].allowedMovements ใน get_edit_state" };
      }
    }
    const current = state.stored && !webOnly
      ? await agentChangesOf(userId, state.projectId, before, state.base)
      : NO_AGENT_CHANGES;
    mutation.draft.agentChanges = nextAgentChanges(current, before, mutation.draft, "agent");
    if (await savePendingEditDraft(userId, state.projectId, state.revision, mutation.draft)) {
      return { ok: true, state: { ...state, revision: state.revision + 1, draft: mutation.draft, stored: true } };
    }
  }
  return { ok: false, code: "stale_revision" };
}

type ProjectDraftHeadlineWrite =
  | { kind: "unchanged" }
  | { kind: "write"; json: string }
  | { kind: "blocked"; reason: "draft_not_object" | "draft_too_large" | "draft_revision_exhausted" };

/**
 * #7 (ADR 0066 §4): the project draft (`EditorProject.draftJson`, which the web editor loads and
 * every later seed reads) with the exported `headlineHook` and/or `backgroundMusic` set (EP5 U7
 * persists the music the same way). `unchanged` = the values are already there;
 * `blocked` = the project draft cannot take it (not a JSON object — never overwritten; the result
 * would exceed the draft cap; `draftRevision` cannot grow), so the caller must keep the pending
 * draft, the headline's only copy.
 */
function projectDraftWithHeadline(
  draftJson: string | null,
  draftRevision: number,
  exported: { headlineHook?: HeadlineHookConfig; backgroundMusic?: BackgroundMusicEdit; voiceVolume?: number },
): ProjectDraftHeadlineWrite {
  const draft = draftJson ? record(parseJson(draftJson)) : {};
  if (!draft) return { kind: "blocked", reason: "draft_not_object" };
  const patch: Record<string, unknown> = {};
  if (exported.headlineHook) {
    const current = draft.headlineHook === undefined ? null : savedHeadlineHook(draft.headlineHook, 86_400_000);
    if (!current || JSON.stringify(current) !== JSON.stringify(exported.headlineHook)) patch.headlineHook = exported.headlineHook;
  }
  if (isVoiceVolume(exported.voiceVolume) && exported.voiceVolume !== draft.voiceVolume) patch.voiceVolume = exported.voiceVolume;
  if (exported.backgroundMusic) {
    const current = normalizeBackgroundMusicEdit(draft.backgroundMusic);
    if (!current || JSON.stringify(current) !== JSON.stringify(exported.backgroundMusic)) patch.backgroundMusic = exported.backgroundMusic;
  }
  if (Object.keys(patch).length === 0) return { kind: "unchanged" };
  if (!Number.isInteger(draftRevision) || draftRevision < 0 || draftRevision >= MAX_EDITOR_PROJECT_DRAFT_REVISION) {
    return { kind: "blocked", reason: "draft_revision_exhausted" };
  }
  const json = JSON.stringify({ ...draft, ...patch });
  if (Buffer.byteLength(json, "utf8") > MAX_EDITOR_PROJECT_DRAFT_BYTES) return { kind: "blocked", reason: "draft_too_large" };
  return { kind: "write", json };
}

/** A title an export wrote by itself becomes the project's: the editor and later edits show it again.
 * What the project already decided about its title stays. */
export async function keepExportedTitle(userId: string, projectId: string, headlineHook: HeadlineHookConfig): Promise<void> {
  const project = await prisma.editorProject.findFirst({ where: { id: projectId, userId }, select: { draftJson: true, draftRevision: true } });
  if (!project || record(parseJson(project.draftJson))?.headlineHook !== undefined) return;
  const write = projectDraftWithHeadline(project.draftJson, project.draftRevision, { headlineHook });
  if (write.kind !== "write") return;
  await withTransientSqliteRetry(() => prisma.editorProject.updateMany({
    where: { id: projectId, userId, draftRevision: project.draftRevision },
    data: { draftJson: write.json, draftRevision: { increment: 1 } },
  }));
}

const PROJECT_DRAFT_RACE = new Error("pending_edit_project_draft_race");

/**
 * G12: clear the draft after a successful export of `appliedRevision` — only if no edit landed
 * while the export ran. The clear bumps the revision so the next export gets a fresh key.
 *
 * T13 fix round 1 (A3): an export never renders B-roll window edits (only export_video's
 * re-render does), so a draft that still holds some — the web exported the agent's draft — keeps
 * them: the draft is re-seeded from the export just delivered (G11) with the window edits carried
 * over (with the stored baseJobId, so an in-flight re-render's hop can still rebase), and the
 * agent's next export_video applies them. If that re-seed cannot be built, the draft is left
 * exactly as it is; window edits are never dropped silently.
 *
 * #7 (ADR 0064 "the new draft starts from that Export's edits", ADR 0066 §4): the headline hook
 * (and, EP5 U7, the background music) are the draft fields the export snapshot does not carry —
 * seeds read them from the project draft. `persistHeadlineHook` persists BOTH (the name predates
 * the music). With it (an MCP export, where the stored draft is exactly what was
 * burned) the applied headline is written into `EditorProject.draftJson` in the SAME transaction
 * as the clear, bumping `draftRevision` so an open web session reloads instead of overwriting it.
 * A web export never sets it: the web autosaves its own headline, and the stored draft may hold
 * an agent value the creator already changed there. The headline is never dropped: if the project
 * draft cannot take it (not an object, too large, revision exhausted) or moved under us twice,
 * nothing is cleared — the pending draft keeps the headline (get_edit_state and the web still
 * show it) and a later export re-applies it.
 */
export async function clearPendingEditDraftIfRevision(
  userId: string,
  projectId: string,
  appliedRevision: number,
  options: { persistHeadlineHook?: boolean } = {},
): Promise<boolean> {
  if (!Number.isInteger(appliedRevision) || appliedRevision < 0 || appliedRevision > MAX_PENDING_EDIT_REVISION) {
    return false;
  }
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const project = await prisma.editorProject.findFirst({
      where: { id: projectId, userId, pendingEditRevision: appliedRevision },
      select: { pendingEditJson: true, draftJson: true, draftRevision: true },
    });
    if (!project) return false;
    const stored = parsePendingEditDraft(project.pendingEditJson);
    const headlineWrite = options.persistHeadlineHook && (stored?.headlineHook || stored?.backgroundMusic || stored?.voiceVolume !== undefined)
      ? projectDraftWithHeadline(project.draftJson, project.draftRevision, {
        headlineHook: stored.headlineHook,
        backgroundMusic: stored.backgroundMusic,
        voiceVolume: stored.voiceVolume,
      })
      : null;
    if (headlineWrite?.kind === "blocked") {
      // Same rule as the oversized re-seed below: keep the draft rather than drop an edit.
      console.warn(`[pending-edit] project ${projectId}: exported headline/music not persisted (${headlineWrite.reason}); pending draft kept`);
      return false;
    }
    const projectDraftJson = headlineWrite?.kind === "write" ? headlineWrite.json : null;
    let next: string | null = null;
    if (stored && draftHasBrollChanges(stored)) {
      const root = await prisma.videoJob.findFirst({
        where: { id: stored.rootJobId, userId, projectId },
        select: { id: true, inputJson: true, projectId: true },
      });
      const resolved = root ? await resolveProjectAndBase(userId, root) : null;
      if (!root || !resolved?.ok) return false;
      const seed = seedPendingEditDraft({
        rootJobId: root.id,
        rootInputJson: root.inputJson,
        base: resolved.base,
        latestExportSnapshot: await latestExportSnapshot(userId, projectId),
        projectDraftJson: projectDraftJson ?? resolved.project.draftJson,
      });
      // Still the creator's draft: the project's headline, logo and music stay the project's.
      const { webOnly, agentChanges } = stored;
      const pending = new Set(stored.windowEdits.map((edit) => edit.index));
      // R1/N1: keep the stored base. A re-render's hop rebases this draft only while baseJobId
      // still names the job it started from; re-basing on the export here would make that CAS miss
      // and leave the window edits it already applied pending, to be re-rendered a second time.
      next = pendingEditDraftJson({
        ...seed,
        ...(webOnly ? { webOnly } : {}),
        // What was delivered is no longer news; what still waits is.
        ...(agentChanges ? { agentChanges: {
          windows: agentChanges.windows.filter((index) => pending.has(index)),
          text: [],
          other: agentChanges.other.filter((name) => name === "look" && (stored.brollTransition || stored.punchZoom !== undefined)),
        } } : {}),
        baseJobId: stored.baseJobId,
        windowEdits: stored.windowEdits,
        ...(stored.brollTransition ? { brollTransition: stored.brollTransition } : {}),
        ...(typeof stored.punchZoom === "boolean" ? { punchZoom: stored.punchZoom } : {}),
        ...(stored.sfxMode ? { sfxMode: stored.sfxMode } : {}),
        ...(stored.freeOnly ? { freeOnly: stored.freeOnly } : {}),
      });
      if (Buffer.byteLength(next, "utf8") > MAX_EDITOR_PROJECT_DRAFT_BYTES) return false;
    }
    // CAS on the same revision: an edit that landed since the read wins and nothing is cleared.
    const clearWhere = { id: projectId, userId, pendingEditRevision: appliedRevision };
    const clearData = { pendingEditJson: next, pendingEditRevision: appliedRevision + 1 };
    if (projectDraftJson === null) {
      const cleared = await withTransientSqliteRetry(() => prisma.editorProject.updateMany({ where: clearWhere, data: clearData }));
      return cleared.count === 1;
    }
    try {
      return await withTransientSqliteRetry(() => prisma.$transaction(async (tx) => {
        const cleared = await tx.editorProject.updateMany({ where: clearWhere, data: clearData });
        if (cleared.count !== 1) return false;
        // CAS on the project draft: a web autosave that landed since the read rolls the clear back.
        const persisted = await tx.editorProject.updateMany({
          where: { id: projectId, userId, draftRevision: project.draftRevision },
          data: { draftJson: projectDraftJson, draftRevision: { increment: 1 } },
        });
        if (persisted.count !== 1) throw PROJECT_DRAFT_RACE;
        return true;
      }));
    } catch (error) {
      if (error !== PROJECT_DRAFT_RACE) throw error;
    }
  }
  return false;
}

/**
 * HERO-217: Mirror Web Editor V2's export Card Line Budget pass (`HERO-214`) on MCP
 * exports (`export_video`, `rerender-chain`, and `preview-frame`) so edited cards or
 * larger `fontSize` never leak over-budget popups into the burned overlay or snapshot.
 */
function enforcePendingDraftExportCardLineBudget(
  draft: PendingEditDraft,
  preview?: Pick<VideoJobPreviewData, "words" | "fullText"> | null,
): { captions: V2Caption[]; captionOverrides: V2CardOverrides } {
  const { captions, overrides } = enforceV2ExportCardLineBudget(
    draft.captions,
    draft.captionOverrides,
    preview?.words,
    preview?.fullText,
    draft.cardLen,
    draft.subtitleConfig.fontSize,
    draft.subtitleConfig,
  );
  return { captions, captionOverrides: overrides };
}

/** The export's burn config, built exactly the way the web editor builds it (`buildV2BurnConfig`). */
export function toBurnConfig(draft: PendingEditDraft, base: Pick<PendingEditBase, "videoUrl" | "preview">) {
  const { captions: exportCaptions, captionOverrides: exportOverrides } =
    enforcePendingDraftExportCardLineBudget(draft, base.preview);
  const baseConfigSfx = (base.preview.config as { sfxMode?: unknown } | undefined)?.sfxMode;
  const requestedSfx = effectiveSfxMode(draft.sfxMode ?? baseConfigSfx);
  // If the base video already baked `sfxMode: "subtle"` into its audio track and isn't being
  // muted/replaced by a `backgroundMusic` edit (or `direct` avatar audio), skip re-baking SFX
  // on the overlay pass so whooshes/pops never double-layer.
  const baseAlreadyHasAudibleSfx =
    baseConfigSfx === "subtle"
    && base.preview.avatarMode !== "direct"
    && !draft.backgroundMusic && (draft.voiceVolume === undefined || draft.voiceVolume === baseVoiceVolume(base.preview.config)
      || !backgroundMusicVoiceFile(base.preview));
  const effectiveSfx = requestedSfx === "subtle" && !baseAlreadyHasAudibleSfx ? "subtle" : "none";
  const rawBgVideos = Array.isArray((base.preview.config as { bgVideos?: unknown } | undefined)?.bgVideos)
    ? ((base.preview.config as { bgVideos: Array<{ start?: number; brollEnabled?: boolean; src?: string }> }).bgVideos)
    : [];
  const audioDurMs = base.preview.audioDurationMs ?? 0;
  const sfxCues = effectiveSfx === "subtle"
    ? planTransitionSfxCues({
        sfxMode: "subtle",
        hasOpeningHook: Boolean(draft.headlineHook?.enabled && !draft.headlineHook.startMs),
        headlineStartMs: draft.headlineHook?.enabled ? draft.headlineHook.startMs : undefined,
        brollStartTimesSec: rawBgVideos
          .filter((v) => v && v.brollEnabled !== false && Boolean(v.src) && typeof v.start === "number")
          .map((v) => v.start as number),
        punchCueTimesSec: exportCaptions
          .filter((c) => c.tag === "hook")
          .map((c) => c.startMs / 1000),
        totalDurationSec: (draft.headlineHook?.startMs ? timelineDurationMs(base.preview, exportCaptions, draft.tailHoldMs) : audioDurMs) / 1000,
      })
    : undefined;
  const burn = buildV2BurnConfig(
    base.videoUrl,
    exportCaptions,
    audioDurMs,
    draft.subtitleConfig,
    30,
    exportOverrides,
    draft.logoOverlay,
    undefined,
    draft.headlineHook
      && titleForPreview(draft.headlineHook, base.preview.config, exportCaptions.length ? draft.subtitleConfig.verticalPos : null, exportCaptions, base.preview.words),
    draft.tailHoldMs,
    effectiveSfx,
    base.preview.words,
  );
  const baseCfgRecord = (base.preview.config ?? {}) as Record<string, unknown>;
  const extraStoryFields: Record<string, unknown> = {};
  if (Array.isArray(baseCfgRecord.storyOverlays) && baseCfgRecord.storyOverlays.length > 0) {
    extraStoryFields.storyOverlays = baseCfgRecord.storyOverlays;
  }
  if (Array.isArray(baseCfgRecord.shotFaceZones) && baseCfgRecord.shotFaceZones.length > 0) {
    extraStoryFields.shotFaceZones = baseCfgRecord.shotFaceZones;
  }
  if (baseCfgRecord.dualTikTokExport === true) {
    extraStoryFields.dualTikTokExport = true;
  }
  return {
    ...burn,
    ...extraStoryFields,
    ...(sfxCues && sfxCues.length > 0 ? { sfxCues } : {}),
  };
}

/** The editor-native draft `enqueueEditorExport` turns into the export's editSnapshot. */
export function toEditorSnapshotDraft(
  draft: PendingEditDraft,
  preview?: Pick<VideoJobPreviewData, "words" | "fullText"> | null,
): EditorExportDraft {
  if (!preview) {
    return structuredClone(editorFields(draft));
  }
  const { captions, captionOverrides } = enforcePendingDraftExportCardLineBudget(draft, preview);
  return structuredClone(editorFields({ ...draft, captions, captionOverrides }));
}

/** Shared client-safe caption/style projection. Async owner-resolved media is added below. */
export type PendingEditForWeb = {
  revision: number;
  /** The render these edits were made on. */
  baseJobId: string;
  draft: {
    /** Saved by the creator on the web, not by an agent (no AI-agent banner). */
    webOnly?: true;
    captions: V2Caption[];
    originalCaptions: V2Caption[];
    words?: NonNullable<VideoJobPreviewData["words"]>;
    fullText?: string;
    cardLen: V2CardLen;
    subtitleConfig: V2SubConfig;
    captionOverrides: V2CardOverrides;
    headlineHook?: HeadlineHookConfig;
    /** The logo an agent's export burns (its draft holds the one the project had then). */
    logoOverlay?: LogoOverlayConfig;
    backgroundMusic?: BackgroundMusicEdit;
    voiceVolume?: number;
    /** Always there for an agent's draft, also when empty. */
    agentChanges?: AgentChanges;
    tailHoldMs: number;
    windowEdits?: WindowEdit[];
    windowMedia?: PendingWindowMedia[];
    requiredWindows?: ExternalWindowState[];
    brollTransition?: BrollTransition;
    punchZoom?: boolean;
    sfxMode?: SfxMode;
  };
};

export function pendingEditForWeb(project: {
  activeJobId: string | null;
  pendingEditJson: string | null;
  pendingEditRevision: number;
}): PendingEditForWeb | null {
  if (!project.activeJobId) return null;
  const draft = parsePendingEditDraft(project.pendingEditJson);
  if (!draft || draft.baseJobId !== project.activeJobId) return null;
  return {
    revision: project.pendingEditRevision,
    baseJobId: draft.baseJobId,
    draft: {
      ...(draft.webOnly ? { webOnly: true as const } : {}),
      captions: draft.captions,
      originalCaptions: draft.originalCaptions,
      ...(draft.words ? { words: draft.words } : {}),
      ...(draft.fullText !== undefined ? { fullText: draft.fullText } : {}),
      cardLen: draft.cardLen,
      subtitleConfig: draft.subtitleConfig,
      captionOverrides: draft.captionOverrides,
      ...(draft.headlineHook ? { headlineHook: draft.headlineHook } : {}),
      ...(draft.logoOverlay ? { logoOverlay: draft.logoOverlay } : {}),
      ...(draft.backgroundMusic ? { backgroundMusic: draft.backgroundMusic } : {}),
      ...(draft.voiceVolume !== undefined ? { voiceVolume: draft.voiceVolume } : {}),
      ...(draft.sfxMode ? { sfxMode: draft.sfxMode } : {}),
      tailHoldMs: draft.tailHoldMs,
    },
  };
}

/** Owner-resolved web projection: raw import IDs/URLs never become browser render sources. */
export async function pendingEditForWebResolved(userId: string, project: Parameters<typeof pendingEditForWeb>[0]): Promise<PendingEditForWeb | null> {
  const view = pendingEditForWeb(project);
  const draft = parsePendingEditDraft(project.pendingEditJson);
  if (!view || !draft) return null;
  const rows = await prisma.videoJob.findMany({ where: { userId, id: { in: [draft.rootJobId, draft.baseJobId] } }, select: { id: true, outputJson: true, projectId: true } });
  const base = rows.find(r => r.id === draft.baseJobId);
  const root = rows.find(r => r.id === draft.rootJobId);
  if (!root || !base || root.projectId !== base.projectId) return null;
  const baseOutput = parseVideoJobOutput(base.outputJson);
  const basePreview = baseOutput?.preview;
  if (!basePreview) return null;
  bindTimelineTitle(draft, basePreview);
  if (draft.headlineHook) view.draft.headlineHook = draft.headlineHook;
  const first = root.projectId ? await firstCreateJob(userId, root.projectId, root.id) : null;
  const rootPreview = first?.preview ?? parseVideoJobOutput(root.outputJson)?.preview ?? null;
  const windowMedia = resolvePendingWindowMedia(rootPreview, draft.windowEdits, await ownedDraftImports(userId, draft), basePreview.config);
  const windowEdits = windowMedia.flatMap(w => w.edit ? [w.edit] : []);
  const merged = mergeWindowEdits((basePreview.config as { bgVideos?: unknown[] }).bgVideos ?? [], windowEdits);
  const refusal = await validateExternalMediaExport({ userId, sourceJobId: draft.baseJobId, draft, allowPending: true });
  const requiredWindows = refusal?.windows ?? externalWindowStates(rootPreview?.config, "error" in merged ? basePreview.config : { bgVideos: merged.bgVideos }, "error" in merged ? undefined : merged.layout);
  for (const media of windowMedia) {
    const window = requiredWindows.find(w => w.index === media.index);
    if (window && media.status !== "ready") { window.state = media.status; if (media.error) window.importError = media.error; }
  }
  return {
    ...view,
    draft: {
      ...view.draft,
      ...(draft.webOnly || !base.projectId ? {} : {
        agentChanges: await agentChangesOf(userId, base.projectId, draft, { id: base.id, videoUrl: baseOutput.videoUrl ?? "", preview: basePreview }),
      }),
      windowEdits,
      windowMedia,
      requiredWindows,
      ...(draft.brollTransition ? { brollTransition: draft.brollTransition } : {}),
      ...(typeof draft.punchZoom === "boolean" ? { punchZoom: draft.punchZoom } : {}),
      ...(draft.sfxMode ? { sfxMode: draft.sfxMode } : {}),
    },
  };
}

/** Apply is the only point at which draft numbers change. Map every reference in the same transaction. */
export function reindexDraft(draft: PendingEditDraft, layout: PicturePosition[]) {
  const numbers = new Map(layout.map((row, i) => [row.index, i]));
  const remap = (edits: PendingEditWindowEdit[]) => edits.flatMap(e => {
    const index = numbers.get(e.index);
    if (index === undefined) return [];
    const remaining = { ...e, index };
    delete remaining.splitFrom;
    delete remaining.removed;
    return [remaining];
  });
  draft.windowEdits = remap(draft.windowEdits);
  if (draft.freeOnly) draft.freeOnly = { ...draft.freeOnly, windowEdits: remap(draft.freeOnly.windowEdits) };
  if (draft.agentChanges) {
    const marks = new Set(draft.agentChanges.windows);
    draft.agentChanges = { ...draft.agentChanges, windows: layout.flatMap((row, i) => marks.has(row.index) ? [i] : []) };
  }
}

export class StaleWebApplyError extends Error {
  constructor() {
    super("มีการแก้ไขใหม่ระหว่างใช้การเปลี่ยนแปลง งานนี้ยังไม่ถูกนำไปใช้ กรุณาโหลด Editor ใหม่ ตรวจสอบการแก้ไขล่าสุด แล้วกด Apply อีกครั้ง");
    this.name = "StaleWebApplyError";
  }
}

/** Completion and activation share this transaction: a newer draft must abort both. */
export async function rebaseWebPendingMedia(tx: Prisma.TransactionClient, input: { userId: string; projectId: string; sourceJobId: string; jobId: string; revision: number; indices: number[]; layout?: PicturePosition[]; transitionApplied: boolean; punchZoomApplied?: boolean }) {
  const project = await tx.editorProject.findFirst({
    where: { id: input.projectId, userId: input.userId, pendingEditRevision: input.revision,
      ...(input.layout ? { activeJobId: input.sourceJobId, status: { not: "archived" } } : {}) },
    select: { pendingEditJson: true },
  });
  // Even a direct split with no draft checks the base and revision before it can activate.
  if (input.layout && project?.pendingEditJson === null) return;
  const draft = parsePendingEditDraft(project?.pendingEditJson ?? null);
  if (!draft || draft.baseJobId !== input.sourceJobId) throw new StaleWebApplyError();
  const indices = new Set(input.indices);
  const job = draft.windowEdits.some(e => (hasStructure(e) || e.importId || e.imageJobId || (input.layout && e.src)) && indices.has(e.index))
    ? await tx.videoJob.findFirst({ where: { id: input.jobId, userId: input.userId }, select: { inputJson: true } })
    : null;
  const applied = record(parseJson(job?.inputJson))?.windowEdits;
  const edits = new Map(Array.isArray(applied) ? applied.map(record).map(item => [item?.index, item]) : []);
  const windowEdits = draft.windowEdits.flatMap(e => {
    if (!indices.has(e.index)) return [e];
    // Only what stands beside an import that is not there (yet) was applied: the file itself was not used.
    const edit = edits.get(e.index);
    if (hasStructure(e) && !input.layout) {
      // A page applying only ordinary edits cannot consume a waiting cut or removal.
      if (e.removed || !edit || (!edit.src && (e.importId || e.src))) return [e];
      return [{ index: e.index, splitFrom: e.splitFrom, start: e.start, end: e.end, src: null, replacementKind: STYLE_ONLY_REPLACEMENT_KIND }];
    }
    const waitingFile = e.importId || e.imageJobId || (input.layout && e.src && e.replacementKind !== "original");
    if (!waitingFile || !edit || edit.src !== undefined) return [];
    const rest = { ...e };
    if (input.layout) delete rest.splitFrom;
    for (const field of ["start", "end", "transition", "fit", "movement"] as const) if (edit[field] !== undefined) delete rest[field];
    // The switch as it was applied, so the file does not come up by itself when it is there.
    if (edit.enabled === false) rest.enabled = false;
    else if (edit.enabled === true) delete rest.enabled;
    return [rest];
  });
  const next = { ...draft, baseJobId: input.jobId, windowEdits };
  if (input.layout) {
    reindexDraft(next, input.layout);
    // A subset may leave a joint pointing to a deleted neighbour. Roll back both
    // the draft and the activation instead of storing an impossible next edit.
    if (windowEdits.some(e => e.start !== undefined || e.end !== undefined)
      && "error" in pictureLayout(input.layout, next.windowEdits)) throw new StaleWebApplyError();
  }
  if (input.transitionApplied) delete next.brollTransition;
  if (input.punchZoomApplied) delete next.punchZoom;
  const updated = await tx.editorProject.updateMany({ where: { id: input.projectId, userId: input.userId, pendingEditRevision: input.revision }, data: { pendingEditJson: pendingEditDraftJson(next), pendingEditRevision: { increment: 1 } } });
  if (updated.count !== 1) throw new StaleWebApplyError();
}
