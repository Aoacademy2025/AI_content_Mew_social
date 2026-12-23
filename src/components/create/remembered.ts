/**
 * What this browser keeps of the Create page, per account: what the person chose and typed (until a clip starts),
 * and the attempt whose job request had no answer (until this tab closes).
 */
import { parseCreateTile } from "@/app/(dashboard)/video-editor/_v2/create-job-body";
import {
  canUseAiImages,
  CREATE_PICTURE_CHOICES,
  CREATE_TRANSITION_CHOICES,
  type CreateAdjust,
  type CreatePageData,
} from "@/lib/create-page";
import { GEMINI_VOICES } from "@/lib/gemini-voices";
import type { Attempt, ClipRequest } from "./start-clip";

/** `ownWords`: the script is the person's, so another example does not change it. */
export type CreateInputs = Omit<ClipRequest, "tileId"> & { tileId: ClipRequest["tileId"] | null; ownWords: boolean };

export const NO_INPUTS: CreateInputs = {
  tileId: null, script: "", ownWords: false, scriptFromAi: false, voice: null, adjust: {},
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
  };
}

export function keepInputs(accountId: string, inputs: CreateInputs | null) {
  write("localStorage", inputsKey(accountId), inputs);
}

/** The inputs that fit this account today: a clip that is there and open, words, and pictures it may use. */
export function fitInputs(inputs: CreateInputs, data: CreatePageData): CreateInputs {
  const tile = data.tiles.find((candidate) => candidate.id === inputs.tileId && !candidate.locked)
    ?? data.tiles.find((candidate) => candidate.id === data.selectedId)
    ?? data.tiles[0];
  const { pictures, ...others } = inputs.adjust;
  return {
    ...inputs,
    tileId: tile.id,
    script: inputs.ownWords ? inputs.script : tile.script,
    adjust: pictures && pictures !== "stock" && !canUseAiImages(data.aiImages) ? others : inputs.adjust,
  };
}

/** Only an attempt that may have started a clip is worth keeping over a reload. */
export function readAttempt(accountId: string): Attempt | null {
  const kept = read("sessionStorage", attemptKey(accountId));
  if (!kept || typeof kept.id !== "string" || typeof kept.unansweredProjectId !== "string") return null;
  const sent = kept.sent as Attempt["sent"];
  return {
    id: kept.id,
    projectId: typeof kept.projectId === "string" ? kept.projectId : null,
    sent: sent && typeof sent.body === "string" && typeof sent.request === "string" && typeof sent.projectId === "string" ? sent : null,
    unansweredProjectId: kept.unansweredProjectId,
  };
}

export function keepAttempt(accountId: string, attempt: Attempt | null) {
  write("sessionStorage", attemptKey(accountId), attempt?.unansweredProjectId ? attempt : null);
}
