/**
 * What this browser keeps of the Create page, per account: what the person chose and typed (until a clip starts),
 * and the attempt whose job request had no answer (until this tab closes).
 */
import { parseCreateTile } from "@/app/(dashboard)/video-editor/_v2/create-job-body";
import {
  canUseAiImages,
  chosenPictures,
  CREATE_PICTURE_CHOICES,
  CREATE_TRANSITION_CHOICES,
  type CreateAdjust,
  type CreatePageData,
  type CreateTileData,
} from "@/lib/create-page";
import { GEMINI_VOICES } from "@/lib/gemini-voices";
import type { Attempt, ClipRequest } from "./start-clip";

export type CreateInputs = Omit<ClipRequest, "tileId"> & {
  tileId: ClipRequest["tileId"] | null;
  /** The script is the person's, so another example does not change it. */
  ownWords: boolean;
  /** The stock pictures in `adjust` were taken in the credits question: they are for this example only. */
  stockForTile: boolean;
};

export const NO_INPUTS: CreateInputs = {
  tileId: null, script: "", ownWords: false, scriptFromAi: false, voice: null, adjust: {}, stockForTile: false,
};

const inputsKey = (accountId: string) => `create-page:${accountId}`;
const attemptKey = (accountId: string) => `create-attempt:${accountId}`;

/** Storage can be denied or full: then nothing is remembered and nothing breaks. */
function read(storage: "localStorage" | "sessionStorage", key: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(window[storage].getItem(key) ?? "null");
    return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
  } catch {
    return null;
  }
}

function write(storage: "localStorage" | "sessionStorage", key: string, value: object | null) {
  try {
    if (value) window[storage].setItem(key, JSON.stringify(value));
    else window[storage].removeItem(key);
  } catch {
    // See `read`.
  }
}

/** Always in the same order, so the same choices are the same JSON. */
function readAdjust(value: unknown): CreateAdjust {
  if (!value || typeof value !== "object") return {};
  const { pictures, pictureCount, music, voiceSpeed, transition } = value as Record<string, unknown>;
  const adjust: CreateAdjust = {};
  const picture = CREATE_PICTURE_CHOICES.find((choice) => choice === pictures);
  if (picture) adjust.pictures = picture;
  if (typeof pictureCount === "number") adjust.pictureCount = pictureCount;
  if (music === null) adjust.music = null;
  const { kind, filename } = (music ?? {}) as Record<string, unknown>;
  if ((kind === "system" || kind === "user") && typeof filename === "string") adjust.music = { kind, filename };
  if (typeof voiceSpeed === "number") adjust.voiceSpeed = voiceSpeed;
  const change = CREATE_TRANSITION_CHOICES.find((choice) => choice === transition);
  if (change) adjust.transition = change;
  return adjust;
}

export function readInputs(accountId: string): CreateInputs | null {
  const kept = read("localStorage", inputsKey(accountId));
  if (!kept) return null;
  return {
    tileId: parseCreateTile(kept.tileId) ?? null,
    script: typeof kept.script === "string" ? kept.script : "",
    ownWords: kept.ownWords === true,
    scriptFromAi: kept.scriptFromAi === true,
    voice: kept.voice === "account" || GEMINI_VOICES.some((voice) => voice.id === kept.voice) ? kept.voice as string : null,
    adjust: readAdjust(kept.adjust),
    stockForTile: kept.stockForTile === true,
  };
}

export function keepInputs(accountId: string, inputs: CreateInputs) {
  write("localStorage", inputsKey(accountId), inputs);
}

export function requestOf(inputs: CreateInputs, tileId: ClipRequest["tileId"]): ClipRequest {
  return { tileId, script: inputs.script, scriptFromAi: inputs.scriptFromAi, voice: inputs.voice, adjust: readAdjust(inputs.adjust) };
}

/** The clip of this request has started. What the person wrote after it is for the next clip and stays. */
export function forgetInputs(accountId: string, request: string) {
  const kept = readInputs(accountId);
  if (kept?.tileId && JSON.stringify(requestOf(kept, kept.tileId)) === request) write("localStorage", inputsKey(accountId), null);
}

/** Another example brings its words, unless the person has their own, and its own pictures. */
export function withTile(inputs: CreateInputs, tile: CreateTileData): CreateInputs {
  const next = { ...inputs, tileId: tile.id, script: inputs.ownWords ? inputs.script : tile.script };
  return inputs.stockForTile && tile.id !== inputs.tileId
    ? { ...next, stockForTile: false, adjust: { ...inputs.adjust, pictures: undefined } }
    : next;
}

/** The inputs that fit this account today: a clip that is there and open, words, and pictures it may use. */
export function fitInputs(inputs: CreateInputs, data: CreatePageData): CreateInputs {
  const tile = data.tiles.find((candidate) => candidate.id === inputs.tileId && !candidate.locked)
    ?? data.tiles.find((candidate) => candidate.id === data.selectedId)
    ?? data.tiles[0];
  const fitted = withTile(inputs, tile);
  const { pictures } = fitted.adjust;
  return pictures && pictures !== "stock" && !canUseAiImages(data.aiImages)
    ? { ...fitted, adjust: { ...fitted.adjust, pictures: undefined } }
    : fitted;
}

/** The pictures a trial can still make are counted: a clip of AI pictures has no more than are left. */
export function mostPictures(adjust: CreateAdjust, tile: CreateTileData, data: CreatePageData): number {
  return data.aiImages.paidBy === "trial" && chosenPictures(tile, adjust).pictures.source === "kie-image" ? data.aiImages.left : Infinity;
}

/** The choices as they hold for this clip and account: what is shown, counted and sent. What was chosen is kept. */
export function fitAdjust(adjust: CreateAdjust, tile: CreateTileData | null, data: CreatePageData | null): CreateAdjust {
  if (!tile || !data) return adjust;
  const fitted = { ...adjust };
  if (fitted.pictures && fitted.pictures !== "stock" && !canUseAiImages(data.aiImages)) delete fitted.pictures;
  const drawn = chosenPictures(tile, fitted).pictures.source === "drawn";
  if (fitted.pictureCount && (drawn || fitted.pictureCount > mostPictures(fitted, tile, data))) delete fitted.pictureCount;
  return fitted;
}

/**
 * Small edits of written words keep their mark; other words in their place do not. What stayed is what the old and
 * the new text share at their start and their end.
 */
export function keptWords(old: string, next: string): boolean {
  let start = 0;
  while (start < old.length && start < next.length && old[start] === next[start]) start += 1;
  let end = 0;
  while (end < old.length - start && end < next.length - start && old[old.length - 1 - end] === next[next.length - 1 - end]) end += 1;
  // One letter that happens to match is not a word that stayed.
  const kept = (start >= 2 ? start : 0) + (end >= 2 ? end : 0);
  return Boolean(next) && !(kept < old.length / 4 && next.length - kept >= kept);
}

/** The attempt under which a clip may still start (see `keepAttempt`). */
export function readAttempt(accountId: string): Attempt | null {
  const kept = read("sessionStorage", attemptKey(accountId));
  if (!kept || typeof kept.id !== "string" || kept.unanswered !== true) return null;
  const sent = kept.sent as Attempt["sent"];
  const whole = sent && typeof sent.body === "string" && typeof sent.request === "string" && typeof sent.projectId === "string"
    && typeof sent.credits === "number" && sent.facts?.pictures?.weights;
  return {
    id: kept.id,
    projectId: typeof kept.projectId === "string" ? kept.projectId : null,
    sent: whole ? sent : null,
    unanswered: true,
    pressed: typeof kept.pressed === "string" ? kept.pressed : null,
  };
}

/**
 * Only an attempt under which a clip may still start is worth keeping for the next page. A page that was left (`living`
 * false) still brings its own note up to date, but keeps off one that the page after it has written.
 */
export function keepAttempt(accountId: string, attempt: Attempt | null, page: { id: string; living: boolean }) {
  const key = attemptKey(accountId);
  if (!page.living && read("sessionStorage", key)?.page !== page.id) return;
  write("sessionStorage", key, attempt?.unanswered ? { ...attempt, page: page.id } : null);
}
