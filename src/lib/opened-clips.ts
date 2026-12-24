/**
 * What this browser knows about finished clips. The server's `lastOpenedAt` says for every device whether a clip was
 * opened, but the finishing job writes it too, so in the first seconds only the browser knows.
 */
import { authenticatedFetch } from "@/lib/authenticated-fetch";
import { FIRST_CLIP_COMPLETED_EVENT } from "@/lib/first-clip-convert-events";
import { currentStudioLook } from "@/lib/use-studio-look";

const OPENED = "studio-opened-clips";
/** Slips that were shown, pressed or closed. */
const TOLD = "studio-told-clips";
const MOST = 20;

function read(key: string): string[] {
  try {
    const kept: unknown = JSON.parse(window.localStorage.getItem(key) ?? "[]");
    return Array.isArray(kept) ? kept.filter((id): id is string => typeof id === "string") : [];
  } catch {
    return [];
  }
}

function remember(key: string, jobId: string) {
  try {
    window.localStorage.setItem(key, JSON.stringify([jobId, ...read(key).filter((id) => id !== jobId)].slice(0, MOST)));
  } catch {
    // Storage full or denied: the server still knows a moment later.
  }
}

export const wasClipOpened = (jobId: string) => read(OPENED).includes(jobId);
export const rememberClipOpened = (jobId: string) => remember(OPENED, jobId);
export const wasClipTold = (jobId: string) => read(TOLD).includes(jobId);
export const rememberClipTold = (jobId: string) => remember(TOLD, jobId);

/** Tells every device that this project was opened. It changes nothing else about the project. */
export function markProjectOpened(projectId: string) {
  void authenticatedFetch(`/api/editor-projects/${encodeURIComponent(projectId)}`, {
    method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ touchLastOpened: true }), keepalive: true,
  }).catch(() => {});
}

/** Later than the finishing job itself writes the same field. */
const SEEN_AFTER_MS = 6_000;
const seen = new Set<string>();

/**
 * For the editor, with an open project: once its clip is finished, everyone has seen it. The new look only, once for a
 * clip, and never beside a save that is on its way. Returns the way to stop.
 */
export function watchForFinishedClip(projectId: string, saved: () => Promise<void>): () => void {
  const timers = new Map<string, number>();
  let stopped = false;
  const finished = (event: Event) => {
    const clip = (event as CustomEvent<{ jobId?: string; projectId?: string | null; type?: string | null } | null>).detail;
    if (!clip?.jobId || clip.projectId !== projectId || clip.type !== "create") return;
    const { jobId } = clip;
    if (timers.has(jobId) || seen.has(jobId) || currentStudioLook() !== "poster") return;
    // This browser knows it now: no slip about it for a person who goes on at once.
    rememberClipOpened(jobId);
    timers.set(jobId, window.setTimeout(() => {
      void saved().then(() => {
        if (stopped || seen.has(jobId) || currentStudioLook() !== "poster") return;
        seen.add(jobId);
        markProjectOpened(projectId);
      });
    }, SEEN_AFTER_MS));
  };
  window.addEventListener(FIRST_CLIP_COMPLETED_EVENT, finished);
  return () => {
    stopped = true;
    timers.forEach((timer) => window.clearTimeout(timer));
    window.removeEventListener(FIRST_CLIP_COMPLETED_EVENT, finished);
  };
}
