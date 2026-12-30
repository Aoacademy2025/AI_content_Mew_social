/**
 * AI pictures that were ordered and are not in the clip on the server yet. Each is paid for once: the request, its job and
 * its scene are the name the server charges by (`broll-window-hero.ts`), so all three are written down before the first
 * request goes out and are sent again exactly as they were. An order ends when the server has the picture in the clip, or
 * when it has plainly said no before making one. A save that was refused ends nothing.
 *
 * Both editing pages share this. It lives in the browser, and in memory where the browser keeps nothing.
 */
import type { TreatmentPresetId } from "./brand-treatment-catalog";
import { findHome, homeOf, type HomeStep, type PictureHome, type PictureLayout } from "./picture-home";

export type AiPictureRequest = {
  requestId: string; videoJobId: string; sceneIndex: number; durationSec: number;
  prompt?: string; treatment?: TreatmentPresetId;
};
export type MadeAiPicture = { src: string; imageJobId: string; clipDuration: number };
export type AiPictureOrder = AiPictureRequest & {
  at: number;
  home: PictureHome;
  /** The same window in the clip as it was first made: by it the server knows the picture in a later job. */
  origin: number;
  made?: MadeAiPicture;
  /** Another picture was chosen for the row since. The order can still be asked for, but the row does not speak of it. */
  aside?: boolean;
  /** Hide only the download notice. A compatible row may still return. */
  dismissed?: boolean;
};

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
/** Later the server may not have the picture any more, and an order that can never end would block the row. */
const LIVES_MS = 24 * 60 * 60_000;
const PREFIX = "clip-ai-picture:";

export const clipOf = (accountId: string | null, projectId: string) => `${accountId ?? ""}:${projectId}`;

type Place = { keys: () => string[]; get: (key: string) => string | null; set: (key: string, value: string) => void; remove: (key: string) => void };
const browserPlace = (storage: () => Storage): Place => ({
  keys: () => Object.keys(storage()), get: (key) => storage().getItem(key),
  set: (key, value) => storage().setItem(key, value), remove: (key) => storage().removeItem(key),
});
const memory = new Map<string, string>();
const PLACES: Place[] = [
  browserPlace(() => window.localStorage), browserPlace(() => window.sessionStorage),
  { keys: () => [...memory.keys()], get: (key) => memory.get(key) ?? null, set: (key, value) => void memory.set(key, value), remove: (key) => void memory.delete(key) },
];

const read = (place: Place, key: string): unknown => {
  try { return JSON.parse(place.get(key) ?? "null"); } catch { return null; }
};
const remove = (key: string) => {
  for (const place of PLACES) {
    try { place.remove(key); } catch { /* this place keeps nothing */ }
  }
};
/** In the first place that takes it. */
function write(key: string, order: AiPictureOrder) {
  remove(key);
  for (const place of PLACES) {
    try {
      place.set(key, JSON.stringify(order));
      if (place.get(key)) return;
    } catch { /* full, or not allowed: the next one */ }
  }
}
const isOpen = (value: Partial<AiPictureOrder> | null | undefined) =>
  ID.test(value?.requestId ?? "") && typeof value?.videoJobId === "string" && Date.now() - Number(value.at) < LIVES_MS;
const keyOf = (clip: string, requestId: string) => `${PREFIX}${clip}:${requestId}`;

/** The oldest first. */
export function aiOrders(clip: string): AiPictureOrder[] {
  const orders = new Map<string, AiPictureOrder>();
  for (const place of PLACES) {
    try {
      for (const key of place.keys()) {
        const id = key.startsWith(`${PREFIX}${clip}:`) ? key.slice(PREFIX.length + clip.length + 1) : "";
        if (!ID.test(id) || orders.has(id)) continue;
        const order = read(place, key) as AiPictureOrder | null;
        if (isOpen(order) && order?.home && typeof order.sceneIndex === "number") orders.set(id, order);
        else remove(key);
      }
    } catch { /* this place keeps nothing */ }
  }
  return [...orders.values()].sort((one, two) => one.at - two.at);
}

// A reply may arrive after the picker was closed. The keeper can also move orders during a render.
let version = 0;
const listeners = new Set<() => void>();
const changed = () => {
  version++;
  queueMicrotask(() => listeners.forEach((tell) => tell()));
};
export const aiOrderVersion = () => version;
export function watchAiOrders(tell: () => void) {
  const other = (event: StorageEvent) => { if (event.key?.startsWith(PREFIX)) changed(); };
  listeners.add(tell);
  window.addEventListener("storage", other);
  return () => { listeners.delete(tell); window.removeEventListener("storage", other); };
}
export function putAiOrder(clip: string, order: AiPictureOrder) {
  write(keyOf(clip, order.requestId), order);
  changed();
}
export function changeAiOrder(clip: string, requestId: string, change: Partial<Pick<AiPictureOrder, "home" | "made" | "aside" | "dismissed">>) {
  const order = aiOrders(clip).find((one) => one.requestId === requestId);
  if (order) putAiOrder(clip, { ...order, ...change });
}
export function endAiOrder(clip: string, requestId: string) {
  remove(keyOf(clip, requestId));
  changed();
}
export const requestOf = ({ requestId, videoJobId, sceneIndex, durationSec, prompt, treatment }: AiPictureOrder): AiPictureRequest =>
  ({ requestId, videoJobId, sceneIndex, durationSec, ...(prompt === undefined ? {} : { prompt }), ...(treatment === undefined ? {} : { treatment }) });

/** Shown by the page that is open, whether the server has taken it or not. The next page starts without. */
const placed = new Set<string>();
export const aiPicturePlaced = (imageJobId: string, is = true) => { if (is) placed.add(imageJobId); else placed.delete(imageJobId); };
export const forgetPlaced = (clip: string) => aiOrders(clip).forEach(({ made }) => { if (made) placed.delete(made.imageJobId); });

/** The server takes the picture at this window: the rule of `sceneRerollSources`. */
export function aiPictureFits(order: Pick<AiPictureOrder, "videoJobId" | "sceneIndex" | "origin">, { jobId, windows }: PictureLayout, index: number): boolean {
  const window = windows.find((one) => one.index === index);
  if (!window) return false;
  return order.videoJobId === jobId ? order.sceneIndex === (window.baseIndex ?? index) : order.origin === (window.originalIndex ?? index);
}

/** Even a perfect time match can belong to the wrong scene. */
export function aiOrderTarget(order: AiPictureOrder, layout: PictureLayout): number | null {
  const home = findHome(layout, order.home);
  if (home !== null && aiPictureFits(order, layout, home)) return home;
  return layout.windows.find(({ index }) => aiPictureFits(order, layout, index))?.index ?? null;
}

/** The order that waits for this window: its own, or one whose own window is gone and that fits here first. */
export function openAiOrder(clip: string, layout: PictureLayout, index: number): AiPictureOrder | null {
  return aiOrders(clip).find((order) => {
    if (order.made && placed.has(order.made.imageJobId)) return false;
    return aiOrderTarget(order, layout) === index;
  }) ?? null;
}

/** The windows have changed: every order goes along with its own. */
export function followAiOrders(clip: string, step: HomeStep) {
  for (const order of aiOrders(clip)) {
    const home = step(order.home);
    if (home !== order.home) putAiOrder(clip, { ...order, home });
  }
}

/** `isIn`: the server has this picture in the clip, or in what waits for it. */
export function settleAiOrders(clip: string, isIn: (made: MadeAiPicture) => boolean) {
  for (const { requestId, made } of aiOrders(clip)) if (made && isIn(made)) endAiOrder(clip, requestId);
}

/** Orders of before 2026-12-30 stand under the number of a window and name no scene: it was that number. */
export function adoptOldAiOrders(accountId: string | null, projectId: string, layout: PictureLayout) {
  const clip = clipOf(accountId, projectId);
  for (const { index } of layout.windows) {
    for (const key of [`${PREFIX}${clip}:${index}`, `timeline-picture:${JSON.stringify([accountId, projectId, index])}`]) {
      for (const place of PLACES) {
        const old = read(place, key) as (Partial<AiPictureOrder> & { request?: AiPictureRequest }) | null;
        if (!old) continue;
        const window = layout.windows.find((one) => one.index === index)!;
        const order = { sceneIndex: index, durationSec: (window.endMs - window.startMs) / 1_000, ...old, ...old.request } as AiPictureOrder & { request?: unknown };
        delete order.request;
        remove(key);
        // The numbers of another job say nothing here. Then it is offered where the server would take it.
        const home = order.videoJobId === layout.jobId ? homeOf(layout.jobId, window) : { jobId: order.videoJobId, parent: index, half: false, startMs: -1, endMs: -1 };
        if (isOpen(order)) putAiOrder(clip, { ...order, home, origin: order.videoJobId === layout.jobId ? window.originalIndex ?? index : index });
      }
    }
  }
}
