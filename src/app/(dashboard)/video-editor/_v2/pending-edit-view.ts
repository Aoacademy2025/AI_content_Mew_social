import { validateWindowEdits, type WindowEdit } from "@/lib/broll-rerender";
export { originalWindowIndex } from "@/lib/broll-window-structure";
import type { PendingWindowMedia } from "@/lib/pending-broll-media";
import type { ExternalWindowState } from "@/lib/external-media";
import { isBrollMovement, isBrollTransition, type BrollTransition } from "@/lib/broll-window-style";
import { normalizeLogoOverlayConfig, type LogoOverlayConfig } from "@/lib/logo-overlay";
import type { AgentChanges, WebDraftAdditions, WebDraftOverlays, WebWindowEdit } from "./clip-session-types";
import type { WindowEdit as HeldEdit } from "./usePostPhaseEditor";
/**
 * T8 (ADR 0064, plan G21): the client-safe view of a Pending Edit Draft, matching
 * `pendingEditForWeb()`'s shape (`src/lib/mcp/pending-edit-draft.ts`, server-only — that module
 * imports `prisma` and must never be imported from a "use client" file) field-for-field. Kept as
 * its own small module so `usePostPhaseEditor.ts` / `usePendingEditDraft.ts` never need to import
 * the server module, only this one.
 *
 * B-roll replacements are owner-resolved by the server before reaching this projection.
 */
import type { VideoJobPreviewData } from "@/lib/mcp/video-job";
import type { V2CardLen, V2CardOverrides, V2Caption, V2SubConfig } from "./subtitle-style";
import type { HeadlineHookConfig } from "@/lib/headline-hook";
import { isVoiceVolume, normalizeBackgroundMusicEdit, type BackgroundMusicEdit } from "@/lib/background-music";
import { clampTailHoldMs } from "@/lib/tail-hold";

export type WebPendingEditDraft = {
  /** The creator's own web edits, not an agent's: no AI-agent banner, and the project's headline,
   *  logo and music apply. */
  webOnly?: true;
  captions: V2Caption[];
  originalCaptions: V2Caption[];
  words?: NonNullable<VideoJobPreviewData["words"]>;
  fullText?: string;
  cardLen: V2CardLen;
  subtitleConfig: V2SubConfig;
  captionOverrides: V2CardOverrides;
  headlineHook?: HeadlineHookConfig;
  backgroundMusic?: BackgroundMusicEdit;
  /** How loud the voice is, beside whatever music. 0 is a value: silent. */
  voiceVolume?: number;
  /** An agent's draft: the logo that will be in the file. Absent = none. */
  logoOverlay?: LogoOverlayConfig;
  /** An agent's draft: what is still the agent's. */
  agentChanges?: AgentChanges;
  /** EP5 backlog #14 — absent (a pre-existing MCP draft) reads as 0 by every caller. */
  tailHoldMs?: number;
  windowEdits?: WindowEdit[];
  windowMedia?: PendingWindowMedia[];
  requiredWindows?: ExternalWindowState[];
  brollTransition?: BrollTransition;
};

export type WebPendingEdit = {
  revision: number;
  /** The render these edits were made on. */
  baseJobId?: string;
  draft: WebPendingEditDraft;
};

/** Exact banner text the plan specifies — shown whenever a draft was loaded. */
export const PENDING_EDIT_BANNER_TEXT = "มีการแก้จาก AI agent ที่ยังไม่ export";

function isCaptionArray(value: unknown): value is V2Caption[] {
  return Array.isArray(value) && value.every((item) => (
    !!item && typeof item === "object"
    && typeof (item as { text?: unknown }).text === "string"
    && typeof (item as { startMs?: unknown }).startMs === "number"
    && typeof (item as { endMs?: unknown }).endMs === "number"
  ));
}

export function normalizeAgentChanges(value: unknown): AgentChanges | null {
  if (!value || typeof value !== "object") return null;
  const { windows, text, other } = value as Record<string, unknown>;
  if (!Array.isArray(windows) || !Array.isArray(text) || !Array.isArray(other)) return null;
  const changes: AgentChanges = {
    windows: windows.filter((index) => Number.isInteger(index)),
    text: text.filter((span) => typeof span?.startMs === "number" && typeof span?.endMs === "number")
      .map(({ startMs, endMs }) => ({ startMs, endMs })),
    other: other.filter((name) => name === "headline" || name === "music" || name === "look"),
  };
  return changes.windows.length + changes.text.length + changes.other.length > 0 ? changes : null;
}

/**
 * Defensive parse of whatever `GET /api/editor-projects/:id` returned as `project.pendingEdit` —
 * the client never trusts the network response's shape. Anything malformed reads as `null`,
 * which every caller treats exactly like "no draft" (today's unchanged behaviour).
 */
export function normalizeWebPendingEdit(value: unknown): WebPendingEdit | null {
  if (!value || typeof value !== "object") return null;
  const revision = (value as { revision?: unknown }).revision;
  const draft = (value as { draft?: unknown }).draft;
  if (typeof revision !== "number" || !Number.isFinite(revision)) return null;
  if (!draft || typeof draft !== "object") return null;
  const d = draft as Record<string, unknown>;
  if (!isCaptionArray(d.captions) || !isCaptionArray(d.originalCaptions)) return null;
  if (typeof d.cardLen !== "string") return null;
  if (!d.subtitleConfig || typeof d.subtitleConfig !== "object") return null;
  if (!d.captionOverrides || typeof d.captionOverrides !== "object") return null;
  const baseJobId = (value as { baseJobId?: unknown }).baseJobId;
  return {
    revision,
    ...(typeof baseJobId === "string" && baseJobId ? { baseJobId } : {}),
    draft: {
      ...(d.webOnly === true ? { webOnly: true as const } : {}),
      windowEdits: Array.isArray(d.windowEdits) && !("error" in validateWindowEdits(d.windowEdits)) ? validateWindowEdits(d.windowEdits) as WindowEdit[] : [],
      windowMedia: Array.isArray(d.windowMedia) ? d.windowMedia as PendingWindowMedia[] : [],
      requiredWindows: Array.isArray(d.requiredWindows) ? d.requiredWindows as ExternalWindowState[] : [],
      ...(isBrollTransition(d.brollTransition) ? { brollTransition: d.brollTransition } : {}),
      captions: d.captions,
      originalCaptions: d.originalCaptions,
      ...(Array.isArray(d.words) ? { words: d.words as WebPendingEditDraft["words"] } : {}),
      ...(typeof d.fullText === "string" ? { fullText: d.fullText } : {}),
      cardLen: d.cardLen as V2CardLen,
      subtitleConfig: d.subtitleConfig as V2SubConfig,
      captionOverrides: d.captionOverrides as V2CardOverrides,
      ...(d.headlineHook && typeof d.headlineHook === "object"
        ? { headlineHook: d.headlineHook as HeadlineHookConfig }
        : {}),
      ...(normalizeBackgroundMusicEdit(d.backgroundMusic)
        ? { backgroundMusic: normalizeBackgroundMusicEdit(d.backgroundMusic)! }
        : {}),
      ...(isVoiceVolume(d.voiceVolume) ? { voiceVolume: d.voiceVolume } : {}),
      ...agentsOwn(d),
      ...(typeof d.tailHoldMs === "number" ? { tailHoldMs: clampTailHoldMs(d.tailHoldMs) } : {}),
    },
  };
}

/** What the creator's own draft never has. */
function agentsOwn(d: Record<string, unknown>): Pick<WebPendingEditDraft, "logoOverlay" | "agentChanges"> {
  if (d.webOnly === true) return {};
  const logoOverlay = normalizeLogoOverlayConfig(d.logoOverlay);
  const agentChanges = normalizeAgentChanges(d.agentChanges);
  return { ...(logoOverlay ? { logoOverlay } : {}), ...(agentChanges ? { agentChanges } : {}) };
}

/** Matches the existing inspector shape; desktop/mobile use the same hook. */
export function webPendingWindowEdits(draft: WebPendingEditDraft | null) {
  return new Map((draft?.windowEdits ?? []).map(({ index, replacementKind, start, end, ...edit }) => [index, {
    ...edit, ...(replacementKind ? { kind: replacementKind } : {}),
    ...(start !== undefined ? { startSec: start } : {}), ...(end !== undefined ? { endSec: end } : {}),
  }]));
}

/** Import status may change without a draft revision. Update only untouched server edits. */
export function refreshPendingWindowMedia<T>(current: Map<number, T>, previous: Map<number, T>, incoming: Map<number, T>): Map<number, T> {
  const next = new Map(current);
  for (const index of new Set([...previous.keys(), ...incoming.keys()])) {
    const untouched = previous.has(index)
      ? current.has(index) && JSON.stringify(current.get(index)) === JSON.stringify(previous.get(index))
      : !current.has(index);
    if (!untouched) continue;
    if (incoming.has(index)) next.set(index, incoming.get(index)!);
    else next.delete(index);
  }
  return next;
}

// ── Picture changes that go to the server too (ADR 0064 amendment, `savePictures`) ──────────────

/** What a picture brings with it. Everything else of a change stands beside it. */
export const PICTURE_KEYS = ["src", "keyword", "clipDuration", "stillImage", "kind", "label", "imageJobId", "motionTemplate", "original"] as const;
/** A change of one window falls apart in these. Each of them is somebody's whole choice. */
const PARTS = {
  picture: PICTURE_KEYS, startSec: ["startSec"], endSec: ["endSec"], enabled: ["enabled"], transition: ["transition"], fit: ["fit"],
  movement: ["movement"], splitFrom: ["splitFrom"], removed: ["removed"],
} as const satisfies Record<string, readonly (keyof HeldEdit)[]>;
type Part = keyof typeof PARTS;
const PART_NAMES = Object.keys(PARTS) as Part[];
const OVERLAY_NAMES = ["headlineHook", "logoOverlay", "backgroundMusic", "voiceVolume"] as const;
/** These say which windows there are. A change of them stands or falls with everything else of its window (ADR 0074). */
const STRUCTURE = ["splitFrom", "removed"] as const satisfies readonly Part[];

/** The changes that wait: of the pictures by window, and over an agent's draft headline, logo, music and voice
 *  (`null` in one of them: none). In the creator's own draft those four are the project's: `overlays` is null. */
export type DraftPictures = {
  windows: ReadonlyMap<number, HeldEdit>;
  /** How one picture gives way to the next in the whole clip. Absent: as the clip was made. */
  transition?: BrollTransition;
  overlays: Required<WebDraftOverlays> | null;
};
/** Whose a kept change is (`kept-pictures.ts`). The number of a half can belong to another one later. */
export type KeptHome = {
  jobId: string;
  /** The window of that job. `half`: the second half of it. */
  parent: number; half: boolean;
  /** Where the window was cut, in ms: on the server as the page knew it, and on the page. Null: in one piece. */
  cuts: [there: number | null, here: number | null];
  /** For another job: the window in the clip as it was first made, and the stretch it had on the page. */
  origin: number; startMs: number; endMs: number;
};
/** Changes on top of some `DraftPictures`. `null` for a part: taken away. */
export type PicturesPatch = {
  windows: [index: number, parts: Partial<Record<Part, HeldEdit | null>>, home?: KeptHome][];
  transition?: BrollTransition | null;
  overlays: WebDraftOverlays;
  /** Only in what a browser keeps: chosen in the detailed editor, so putting them in never costs a minute. */
  freeOnly?: true;
};
export const NO_PICTURES: DraftPictures = { windows: new Map(), overlays: null };

/** The later one last: it wins where both say something. */
export const joinPatches = (...patches: (PicturesPatch | null | undefined)[]): PicturesPatch | null => patches.reduce<PicturesPatch | null>(
  (all, patch) => (all && patch ? {
    ...all, ...patch, windows: [...all.windows, ...patch.windows], overlays: { ...all.overlays, ...patch.overlays },
  } : all ?? patch ?? null),
  null,
);

/** The same whatever the order of the fields. */
function plain(value: unknown): string {
  return JSON.stringify(value, (_key, item: unknown) => (item && typeof item === "object" && !Array.isArray(item)
    ? Object.fromEntries(Object.entries(item).sort(([left], [right]) => (left < right ? -1 : 1))) : item)) ?? "null";
}

/** Whether two patches change the same in the same way. */
export function samePatch(left: PicturesPatch | null | undefined, right: PicturesPatch | null | undefined): boolean {
  const [one, other] = [left, right].map((patch) => {
    const windows: Record<string, object> = {};
    for (const [index, parts, home] of patch?.windows ?? []) {
      const name = home ? plain([home.jobId, home.parent, home.half, home.cuts]) : String(index);
      windows[name] = { ...windows[name], ...parts };
    }
    return plain({ windows, transition: patch?.transition, overlays: patch?.overlays ?? {} });
  });
  return one === other;
}

function partOf(edit: HeldEdit | undefined, part: Part): HeldEdit | null {
  const fields = PARTS[part].flatMap((key) => (edit?.[key] === undefined ? [] : [[key, edit[key]] as const]));
  return fields.length > 0 ? Object.fromEntries(fields) : null;
}

function sameWindowPart(part: Part, left: HeldEdit | null, right: HeldEdit | null): boolean {
  if (left === right) return true;
  if (!left || !right) return false;
  if (part !== "picture") return plain(left) === plain(right);
  if (left.original || right.original) return left.original === right.original;
  // The name of a picture is only shown, and `stillImage: false` says the same as leaving it out.
  const said = ({ label: _label, stillImage, ...picture }: HeldEdit) => plain({ ...picture, ...(stillImage ? { stillImage } : {}) });
  return said(left) === said(right);
}

const windowNumbers = (...lists: DraftPictures[]) => [...new Set(lists.flatMap(({ windows }) => [...windows.keys()]))].sort((a, b) => a - b);

/** The pictures of a loaded draft, or of none. */
export function draftPictures(draft: WebPendingEditDraft | null | undefined): DraftPictures {
  if (!draft) return NO_PICTURES;
  const windows = new Map<number, HeldEdit>(webPendingWindowEdits(draft));
  for (const { index, original } of draft.windowMedia ?? []) {
    const edit = original && windows.get(index);
    if (edit) windows.set(index, { ...edit, original });
  }
  return {
    windows,
    ...(draft.brollTransition ? { transition: draft.brollTransition } : {}),
    overlays: draft.webOnly ? null : {
      headlineHook: draft.headlineHook ?? null, logoOverlay: draft.logoOverlay ?? null, backgroundMusic: draft.backgroundMusic ?? null,
      voiceVolume: draft.voiceVolume ?? null,
    },
  };
}

/** What makes `to` of `from`. Null: nothing. */
export function picturesDiff(from: DraftPictures, to: DraftPictures): PicturesPatch | null {
  const patch: PicturesPatch = { windows: [], overlays: {} };
  for (const index of from.windows === to.windows ? [] : windowNumbers(from, to)) {
    const parts: PicturesPatch["windows"][number][1] = {};
    for (const part of PART_NAMES) {
      const [before, after] = [partOf(from.windows.get(index), part), partOf(to.windows.get(index), part)];
      if (!sameWindowPart(part, before, after)) parts[part] = after;
    }
    if (Object.keys(parts).length > 0) patch.windows.push([index, parts]);
  }
  if (from.transition !== to.transition) patch.transition = to.transition ?? null;
  if (from.overlays && to.overlays) {
    for (const name of OVERLAY_NAMES) {
      if (plain(from.overlays[name]) !== plain(to.overlays[name])) Object.assign(patch.overlays, { [name]: to.overlays[name] });
    }
  }
  return patchIsEmpty(patch) ? null : patch;
}

export function patchIsEmpty({ windows, transition, overlays }: PicturesPatch): boolean {
  return windows.length === 0 && transition === undefined && Object.keys(overlays).length === 0;
}

export function applyPicturesPatch(to: DraftPictures, patch: PicturesPatch): DraftPictures {
  const windows = new Map(to.windows);
  for (const [index, parts] of patch.windows) {
    const edit = Object.assign({}, ...PART_NAMES.map((part) => (parts[part] === undefined ? partOf(windows.get(index), part) : parts[part]))) as HeldEdit;
    if (Object.keys(edit).length > 0) windows.set(index, edit);
    else windows.delete(index);
  }
  const transition = patch.transition === undefined ? to.transition : patch.transition;
  return { windows, ...(transition ? { transition } : {}), overlays: to.overlays && { ...to.overlays, ...patch.overlays } };
}

/**
 * Two people changed the same draft. `base` is what this page last knew to be on the server, `mine` what stands
 * here, `theirs` what is on the server now. What only one of them changed is kept; what both changed is theirs,
 * and mine comes back as `lost`, for the person to put back.
 * `fits`: whether the windows still follow one another. If not, the times are all theirs, and then the splits and deletes.
 * `mineWins`: nobody else has written since (the same revision, an import has arrived): nothing is lost.
 */
export function mergePictures(
  base: DraftPictures, mine: DraftPictures, theirs: DraftPictures,
  { fits = () => true, mineWins = false }: { fits?: (merged: DraftPictures) => boolean; mineWins?: boolean } = {},
): { merged: DraftPictures; lost: PicturesPatch | null } {
  // An agent's draft has begun or has ended: what the project has is not a change of that draft.
  const [from, here] = [base, mine].map(({ overlays, ...pictures }) => ({ ...pictures, overlays: theirs.overlays && (overlays ?? theirs.overlays) })) as [DraftPictures, DraftPictures];
  const changed = picturesDiff(from, here);
  if (!changed) return { merged: withLabels(theirs, mine), lost: null };
  if (mineWins) return { merged: withLabels(applyPicturesPatch(theirs, changed), mine), lost: null };
  const keep: PicturesPatch = { windows: [], overlays: {} };
  const lost: PicturesPatch = { windows: [], overlays: {} };
  for (const [index, parts] of changed.windows) {
    if (isAnotherWindow(from.windows.get(index), parts, theirs.windows.get(index))) {
      lost.windows.push([index, parts]);
      continue;
    }
    const [kept, gone]: [typeof parts, typeof parts] = [{}, {}];
    for (const part of Object.keys(parts) as Part[]) {
      const [was, is] = [partOf(from.windows.get(index), part), partOf(theirs.windows.get(index), part)];
      (sameWindowPart(part, was, is) || sameWindowPart(part, parts[part]!, is) ? kept : gone)[part] = parts[part];
    }
    if (Object.keys(kept).length > 0) keep.windows.push([index, kept]);
    if (Object.keys(gone).length > 0) lost.windows.push([index, gone]);
  }
  if (changed.transition !== undefined) {
    const free = [from.transition, changed.transition ?? undefined].includes(theirs.transition);
    (free ? keep : lost).transition = changed.transition;
  }
  for (const name of OVERLAY_NAMES) {
    if (!(name in changed.overlays)) continue;
    const free = [from.overlays![name], changed.overlays[name]].some((value) => plain(value) === plain(theirs.overlays![name]));
    Object.assign(free ? keep.overlays : lost.overlays, { [name]: changed.overlays[name] });
  }
  let merged = applyPicturesPatch(theirs, keep);
  if (!fits(merged)) {
    for (const [index, parts] of keep.windows) {
      if (STRUCTURE.some((part) => part in parts)) continue;
      for (const part of ["startSec", "endSec"] as const) {
        if (!(part in parts)) continue;
        const gone = lost.windows.find(([at]) => at === index)?.[1] ?? {};
        if (!lost.windows.some(([at]) => at === index)) lost.windows.push([index, gone]);
        gone[part] = parts[part];
        delete parts[part];
      }
    }
    merged = applyPicturesPatch(theirs, keep);
    const restructures = ([, parts]: PicturesPatch["windows"][number]) => STRUCTURE.some((part) => part in parts);
    if (keep.windows.some(restructures) && !fits(merged)) {
      lost.windows.push(...keep.windows.filter(restructures));
      merged = applyPicturesPatch(theirs, { ...keep, windows: keep.windows.filter((entry) => !restructures(entry)) });
    }
  }
  return {
    merged: withLabels(merged, mine),
    lost: patchIsEmpty(lost) ? null : lost,
  };
}

/** `parts` were changed in a window that is another one on the server by now: split off, deleted, or its number was given
 *  to another. Or they split it off or delete it, and somebody has changed it meanwhile. Halves of both would be neither. */
function isAnotherWindow(from: HeldEdit | undefined, parts: PicturesPatch["windows"][number][1], theirs: HeldEdit | undefined): boolean {
  const theirsChanged = (part: Part) => !sameWindowPart(part, partOf(from, part), partOf(theirs, part));
  const agreed = (part: Part) => part in parts && sameWindowPart(part, parts[part] ?? null, partOf(theirs, part));
  if (STRUCTURE.some((part) => theirsChanged(part) && !agreed(part))) return true;
  return STRUCTURE.some((part) => part in parts) && PART_NAMES.some((part) => theirsChanged(part) && !agreed(part));
}

/** The server does not know the names of the pictures. */
function withLabels(pictures: DraftPictures, from: DraftPictures): DraftPictures {
  const windows = new Map([...pictures.windows].map(([index, edit]) => {
    const label = edit.src && !edit.label && edit.src === from.windows.get(index)?.src ? from.windows.get(index)?.label : undefined;
    return [index, label ? { ...edit, label } : edit];
  }));
  return { ...pictures, windows };
}

/** A waiting change in the server's names: the same ones `putPicturesIn` in usePostPhaseEditor.ts sends to a re-render. */
function serverWindowEdit(e: HeldEdit): Omit<WindowEdit, "index"> {
  return {
    ...(typeof e.startSec === "number" ? { start: e.startSec } : {}),
    ...(typeof e.endSec === "number" ? { end: e.endSec } : {}),
    ...(e.src ? { src: e.src } : {}),
    ...(e.keyword ? { keyword: e.keyword } : {}),
    ...(typeof e.clipDuration === "number" ? { clipDuration: e.clipDuration } : {}),
    ...(typeof e.stillImage === "boolean" ? { stillImage: e.stillImage } : {}),
    ...(typeof e.enabled === "boolean" ? { enabled: e.enabled } : {}),
    ...(e.kind ? { replacementKind: e.kind } : {}),
    ...(e.imageJobId ? { imageJobId: e.imageJobId } : {}),
    ...(e.transition ? { transition: e.transition } : {}),
    ...(e.fit ? { fit: e.fit } : {}),
    ...(e.motionTemplate ? { motionTemplate: e.motionTemplate } : {}),
    ...structureAndMovement(e),
  };
}

/** Splits, deletes and movement in the server's names. The clock of a movement is the server's own and is never sent. */
export function structureAndMovement(e: Pick<HeldEdit, "movement" | "splitFrom" | "removed">): Pick<WindowEdit, "movement" | "splitFrom" | "removed"> {
  return {
    ...(e.movement ? { movement: e.movement } : {}),
    ...(typeof e.splitFrom === "number" ? { splitFrom: e.splitFrom } : {}),
    ...(e.removed ? { removed: true as const } : {}),
  };
}

/** The same as the draft takes it: the first picture is taken from the server's own record. */
function draftWindowEdit(edit: HeldEdit): WebWindowEdit {
  if (!edit.original) return serverWindowEdit(edit);
  const { startSec, endSec, enabled, transition, fit, movement, splitFrom, removed } = edit;
  return { replacementKind: "original", ...serverWindowEdit({ startSec, endSec, enabled, transition, fit, movement, splitFrom, removed }) };
}

/**
 * What a save sends beside the words. `onServer` is what the draft holds as far as this page knows.
 * The creator's own draft is named whole, so that nothing another device saved is missed. Of an agent's
 * draft only what was changed here is sent, or the agent's work would count as the person's.
 */
export function draftAdditions(onServer: DraftPictures, now: DraftPictures): WebDraftAdditions | undefined {
  const entry = (index: number) => {
    const edit = now.windows.get(index);
    // The server gives a new half without a picture the one that waits at its parent. This page knows better.
    const asShown = edit?.splitFrom !== undefined && !edit.src && !edit.original
      && onServer.windows.get(index)?.splitFrom !== edit.splitFrom && onServer.windows.has(edit.splitFrom);
    return { index, edit: edit ? { ...draftWindowEdit(edit), ...(asShown ? { replacementKind: "style" as const } : {}) } : null };
  };
  if (!onServer.overlays) {
    const windows = windowNumbers(onServer, now).map(entry);
    const namesTransition = Boolean(onServer.transition ?? now.transition);
    return windows.length > 0 || namesTransition ? {
      ...(windows.length > 0 ? { windows } : {}), ...(namesTransition ? { brollTransition: now.transition ?? null } : {}),
    } : undefined;
  }
  const { windows = [], transition, overlays = {} } = picturesDiff(onServer, now) ?? {};
  return {
    windows: windows.map(([index]) => entry(index)),
    ...(transition === undefined ? {} : { brollTransition: transition }),
    ...(Object.keys(overlays).length > 0 ? { overlays } : {}),
  };
}

/** What the draft holds after such a save. What was not sent (a picture was refused) is as it was `before`. */
export function savedPictures(before: DraftPictures, sent: DraftPictures, additions: WebDraftAdditions | undefined, webOnly: boolean): DraftPictures {
  const { transition } = additions?.brollTransition === undefined ? before : sent;
  return {
    windows: additions?.windows ? sent.windows : before.windows,
    ...(transition ? { transition } : {}),
    overlays: webOnly || !before.overlays ? null : { ...before.overlays, ...additions?.overlays },
  };
}

/** `current` with the pictures of a save in it. Of a file that is still on its way nothing is said in `additions`, so it stays. */
export function withSavedPictures(
  current: Pick<WebPendingEditDraft, "windowMedia" | "requiredWindows"> | null, pictures: DraftPictures, additions: WebDraftAdditions,
): Pick<WebPendingEditDraft, "windowEdits" | "windowMedia" | "requiredWindows" | "brollTransition" | "headlineHook" | "logoOverlay" | "backgroundMusic" | "voiceVolume"> {
  const settled = new Set((additions.windows ?? []).filter(({ edit }) => !edit || edit.src || edit.replacementKind === "original").map(({ index }) => index));
  const { headlineHook, logoOverlay, backgroundMusic, voiceVolume } = pictures.overlays ?? {};
  return {
    windowEdits: [...pictures.windows].map(([index, edit]) => ({ index, ...serverWindowEdit(edit) })),
    windowMedia: [
      ...(current?.windowMedia ?? []).filter(({ index }) => !settled.has(index)),
      ...[...pictures.windows].filter(([index, { original }]) => original && settled.has(index))
        .map(([index]) => ({ index, status: "ready" as const, original: true as const })),
    ],
    requiredWindows: current?.requiredWindows ?? [],
    brollTransition: pictures.transition,
    headlineHook: headlineHook ?? undefined, logoOverlay: logoOverlay ?? undefined, backgroundMusic: backgroundMusic ?? undefined,
    voiceVolume: voiceVolume ?? undefined,
  };
}

const isTime = (value: unknown) => typeof value === "number" && Number.isFinite(value);
const isNumber = (value: unknown) => Number.isSafeInteger(value) && (value as number) >= 0;
const isKeptHome = (value: unknown): value is KeptHome => isPlainObject(value) && typeof value.jobId === "string" && isNumber(value.parent)
  && typeof value.half === "boolean" && isNumber(value.origin) && isTime(value.startMs) && isTime(value.endMs)
  && Array.isArray(value.cuts) && value.cuts.length === 2 && value.cuts.every((cut) => cut === null || isTime(cut));
const isPlainObject = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === "object" && !Array.isArray(value);

/** Reads what this browser kept. Null when it is not what it should be. */
export function readPicturesPatch(value: unknown): PicturesPatch | null {
  if (!isPlainObject(value) || !Array.isArray(value.windows) || !isPlainObject(value.overlays)) return null;
  const types: Partial<Record<keyof HeldEdit, string>> = {
    startSec: "number", endSec: "number", clipDuration: "number", stillImage: "boolean", enabled: "boolean", motionTemplate: "object", original: "boolean",
    splitFrom: "number", removed: "boolean",
  };
  for (const item of value.windows as unknown[]) {
    if (!Array.isArray(item) || !Number.isInteger(item[0]) || item[0] < 0 || !isPlainObject(item[1])
      || (item[2] !== undefined && !isKeptHome(item[2]))) return null;
    for (const [part, fields] of Object.entries(item[1])) {
      if (!(part in PARTS) || (fields !== null && !isPlainObject(fields))) return null;
      const known: readonly string[] = PARTS[part as Part];
      if (Object.entries(fields ?? {}).some(([key, field]) => !known.includes(key) || typeof field !== (types[key as keyof HeldEdit] ?? "string")
        || (key === "movement" && !isBrollMovement(field)) || (key === "removed" && field !== true)
        || (key === "splitFrom" && !(Number.isSafeInteger(field) && (field as number) >= 0)))) return null;
    }
  }
  const { transition } = value;
  if (transition !== undefined && transition !== null && !isBrollTransition(transition)) return null;
  const { headlineHook, logoOverlay, backgroundMusic, voiceVolume } = value.overlays;
  const music = backgroundMusic ? normalizeBackgroundMusicEdit(backgroundMusic) : null;
  const logo = logoOverlay ? normalizeLogoOverlayConfig(logoOverlay) : null;
  if ((headlineHook && !isPlainObject(headlineHook)) || (backgroundMusic && !music) || (logoOverlay && !logo)
    || (voiceVolume != null && !isVoiceVolume(voiceVolume))) return null;
  return {
    windows: value.windows as PicturesPatch["windows"],
    ...(transition === undefined ? {} : { transition }),
    overlays: {
      ...(headlineHook === undefined ? {} : { headlineHook: headlineHook as HeadlineHookConfig | null }),
      ...(logoOverlay === undefined ? {} : { logoOverlay: logo }),
      ...(backgroundMusic === undefined ? {} : { backgroundMusic: music }),
      ...(voiceVolume === undefined ? {} : { voiceVolume: voiceVolume as number | null }),
    },
    ...(value.freeOnly === true ? { freeOnly: true } : {}),
  };
}
