"use client";

/**
 * What the menu of the new look knows about the person's clips. Kept outside React: it is asked for once for a page
 * load, not again for every page the person goes to. Nothing here runs on the old look, where the menu is not mounted.
 */
import { useEffect, useSyncExternalStore } from "react";
import type { ActiveClip, ActiveClips } from "@/lib/active-clips";
import { authenticatedFetch } from "@/lib/authenticated-fetch";
import { createClientPoller, type ClientPoller } from "@/lib/client-polling";
import { rememberClipTold, wasClipOpened, wasClipTold } from "@/lib/opened-clips";

export type SlipKind = "ready" | "failed";
export type Slip = ActiveClip & { kind: SlipKind };

const ASK_EVERY_MS = 15_000;
const MOST_FAILURES = 3;
const NONE: ActiveClips = { making: [], ready: [], failed: [] };

let clips = NONE;
/** Counts what changed, for React. */
let version = 0;
let askedAt = 0;
/** Whatever is being made and wherever the person looks: this question goes out. The first one of a page load, and a clip that just started. */
let wanted = true;
/** The last question got no answer. */
let unanswered = false;
let poller: ClientPoller | null = null;
let later = 0;
/** The question that `later` stands for goes out whatever is being made. */
let owed = false;

/** The slip that hangs there now. It stays until it is pressed, closed or opened elsewhere, also when newer news comes. */
let standing: string | null = null;
/** Slips of this page load: they are remembered as told, and may still come back after a page that hides them. */
const mine = new Set<string>();
const closed = new Set<string>();

const listeners = new Set<() => void>();
function changed() {
  version += 1;
  listeners.forEach((listener) => listener());
}
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

const inView = () => document.visibilityState === "visible";
/** A slip that hangs there has to go when the clip was opened on another device. */
const hasToAsk = () => clips.making.length > 0 || unanswered || (standing !== null && clips.ready.some(({ jobId }) => jobId === standing));

async function ask(signal: AbortSignal) {
  wanted = owed = false;
  askedAt = Date.now();
  unanswered = true;
  const response = await authenticatedFetch("/api/videos/jobs/active", { cache: "no-store", signal });
  // Signed out, or not on the new look: an answer too, until the next page load.
  if (response.status >= 500) throw new Error(`active clips ${response.status}`);
  const answer = response.ok ? await response.json() as Partial<ActiveClips> : null;
  if (signal.aborted) return;
  unanswered = false;
  clips = { making: answer?.making ?? [], ready: answer?.ready ?? [], failed: answer?.failed ?? [] };
  changed();
}

function askNow() {
  poller?.start();
  poller?.wake();
}

/** Asks when 15 seconds have passed since the last question, if there is something to learn by then. */
function askWhenDue() {
  window.clearTimeout(later);
  later = window.setTimeout(() => {
    if (owed) wanted = true;
    owed = false;
    if (wanted || (inView() && hasToAsk())) askNow();
  }, Math.max(0, askedAt + ASK_EVERY_MS - Date.now()));
}

function start(): () => void {
  poller = createClientPoller({
    task: ask,
    isActive: () => wanted || (inView() && hasToAsk()),
    isVisible: inView,
    nextDelayMs: ({ isVisible, failures }) => {
      if (wanted) return 0;
      if (!isVisible || failures >= MOST_FAILURES) return null;
      return clips.making.length > 0 || unanswered ? ASK_EVERY_MS : null;
    },
  });
  // Not the first time: the person comes from the editor, where the menu is not. A clip may have been started or opened there.
  owed = !wanted;
  if (wanted) askNow();
  else askWhenDue();
  const back = () => { if (inView() && hasToAsk()) askWhenDue(); };
  document.addEventListener("visibilitychange", back);
  // Another tab opened a clip.
  window.addEventListener("storage", changed);
  return () => {
    poller?.stop();
    poller = null;
    window.clearTimeout(later);
    document.removeEventListener("visibilitychange", back);
    window.removeEventListener("storage", changed);
  };
}

/** A clip started in this tab: the lamp lights now, wherever the person is. Without the menu it is asked when that comes back. */
export function clipStarted() {
  wanted = true;
  askNow();
}

export function useActiveClips(): ActiveClips {
  useEffect(start, []);
  useSyncExternalStore(subscribe, () => version, () => 0);
  return clips;
}

/** The one slip for this page. `here`: the clip whose waiting page is open, which needs no word about it. */
export function slipFor({ ready, failed }: ActiveClips, here: string | null): Slip | null {
  const news = [...ready.map((clip) => ({ ...clip, kind: "ready" as const })), ...failed.map((clip) => ({ ...clip, kind: "failed" as const }))]
    .sort((a, b) => b.at.localeCompare(a.at))
    .filter(({ jobId, kind }) => jobId !== here && !closed.has(jobId) && !(kind === "ready" && wasClipOpened(jobId)) && (mine.has(jobId) || !wasClipTold(jobId)));
  return news.find(({ jobId }) => jobId === standing) ?? news[0] ?? null;
}

/** This slip hangs there now, or none. */
export function slipHangs(jobId: string | null) {
  standing = jobId;
  if (jobId) mine.add(jobId);
}

/** Pressed or closed: it does not come back. */
export function endSlip(jobId: string) {
  closed.add(jobId);
  rememberClipTold(jobId);
  changed();
}
