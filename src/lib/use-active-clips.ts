"use client";

/**
 * What the menu of the new look knows about the person's clips. Kept outside React: it is asked for once for a page
 * load, not again for every page the person goes to. All of it belongs to one account: the page stays loaded when
 * somebody else signs in. Nothing here runs on the old look, where the menu is not mounted.
 */
import { useAuth } from "@clerk/nextjs";
import { useEffect, useSyncExternalStore } from "react";
import { forgetStarted } from "@/components/create/started-toast";
import type { ActiveClip, ActiveClips } from "@/lib/active-clips";
import { askedFiles } from "@/lib/asked-files";
import { clearAuthSessionEnded } from "@/lib/auth-session-ended";
import { authenticatedFetch } from "@/lib/authenticated-fetch";
import { createClientPoller, type ClientPoller } from "@/lib/client-polling";
import { rememberClipTold, wasClipOpened, wasClipTold } from "@/lib/opened-clips";

/** The last two tell about a file of a clip, not about the clip. */
export type SlipKind = "ready" | "failed" | "file_ready" | "file_failed";
export type Slip = Pick<ActiveClip, "jobId" | "projectId" | "title" | "at"> & { kind: SlipKind };

const ASK_EVERY_MS = 15_000;
/** After three questions without an answer it goes on, but slowly. */
const MOST_FAILURES = 3;
const ASK_SLOWLY_MS = 60_000;
/** A question that has no answer by then gets none. */
const ANSWER_WITHIN_MS = 30_000;
const NONE: ActiveClips = { making: [], ready: [], failed: [], files: [] };

/** Whose clips these are. */
let owner: string | null = null;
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

/** The slip that hangs there now. It stays until it is pressed, closed, opened elsewhere, or newer news comes. */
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
/** The files of the answer that this browser asked for and has not handed over: the only ones it has a word about. */
function awaited(files: ActiveClips["files"]): ActiveClips["files"] {
  if (!files.length) return files;
  const asked = new Set(askedFiles(owner).filter(({ state }) => state === "asked").map(({ jobId }) => jobId));
  return files.filter(({ jobId }) => asked.has(jobId));
}
/** Something is on its way that the person will be told about: a clip, or a file that was asked for here. */
const running = () => clips.making.length > 0 || awaited(clips.files).some(({ state }) => state === "making");
/** A slip that hangs there has to go when the clip was opened on another device. */
const hasToAsk = () => running() || unanswered || (standing !== null && clips.ready.some(({ jobId }) => jobId === standing));

async function ask(signal: AbortSignal) {
  wanted = owed = false;
  askedAt = Date.now();
  unanswered = true;
  const question = new AbortController();
  const end = () => question.abort();
  signal.addEventListener("abort", end);
  const limit = window.setTimeout(end, ANSWER_WITHIN_MS);
  let answer: Partial<ActiveClips> | null;
  try {
    const response = await authenticatedFetch("/api/videos/jobs/active", { cache: "no-store", signal: question.signal });
    // Signed out, or not on the new look: an answer too, until the next page load.
    const nothingToTell = [401, 403, 404].includes(response.status);
    if (!response.ok && !nothingToTell) throw new Error(`active clips ${response.status}`);
    answer = nothingToTell ? null : await response.json() as Partial<ActiveClips>;
  } finally {
    window.clearTimeout(limit);
  }
  // Also when somebody else has signed in since.
  if (signal.aborted) return;
  unanswered = false;
  clips = { making: answer?.making ?? [], ready: answer?.ready ?? [], failed: answer?.failed ?? [], files: answer?.files ?? [] };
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

/** Nothing of the last account stays, and the next one is asked for at once. */
function belongsTo(account: string | null) {
  if (account === owner) return;
  // Not on the first one: the page of a clip says what it opened before the menu knows who is here.
  if (owner) forgetStarted();
  owner = account;
  clips = NONE;
  askedAt = 0;
  wanted = true;
  unanswered = owed = false;
  standing = null;
  mine.clear();
  closed.clear();
  changed();
}

function start(account: string): () => void {
  belongsTo(account);
  // Known from before somebody signed in again.
  clearAuthSessionEnded();
  poller = createClientPoller({
    task: ask,
    isActive: () => wanted || (inView() && hasToAsk()),
    isVisible: inView,
    nextDelayMs: ({ isVisible, failures }) => {
      if (wanted) return 0;
      if (!isVisible || (!running() && !unanswered)) return null;
      return failures >= MOST_FAILURES ? ASK_SLOWLY_MS : ASK_EVERY_MS;
    },
  });
  // Not the first time: the person comes from the editor, where the menu is not. A clip may have been started or opened there.
  owed = !wanted;
  if (wanted) askNow();
  else askWhenDue();
  const back = () => { if (inView() && hasToAsk()) askWhenDue(); };
  document.addEventListener("visibilitychange", back);
  window.addEventListener("online", back);
  // Another tab opened a clip.
  window.addEventListener("storage", changed);
  return () => {
    poller?.stop();
    poller = null;
    window.clearTimeout(later);
    document.removeEventListener("visibilitychange", back);
    window.removeEventListener("online", back);
    window.removeEventListener("storage", changed);
  };
}

/** A clip started in this tab: the lamp lights now, wherever the person is. Without the menu it is asked when that comes back. */
export function clipStarted() {
  wanted = true;
  askNow();
}

export function useActiveClips(): ActiveClips {
  // undefined = not known yet, null = nobody.
  const { userId } = useAuth();
  useEffect(() => {
    if (userId) return start(userId);
    if (userId === null) belongsTo(null);
  }, [userId]);
  useSyncExternalStore(subscribe, () => version, () => 0);
  // Before the effect above has run, what is known may still be somebody else's.
  return userId && userId === owner ? clips : NONE;
}

/** For a page that lists clips: `then` runs when one of them is not being made any more. It asks for nothing itself, the menu does. */
export function useClipEnded(then: () => void) {
  useEffect(() => {
    let { making } = clips;
    return subscribe(() => {
      const ended = making.some(({ jobId }) => !clips.making.some((clip) => clip.jobId === jobId));
      making = clips.making;
      if (ended) then();
    });
  }, [then]);
}

/**
 * New pictures make the clip once more: a finished clip is no news to the browser that asked for a file of it since.
 * By the server's clock where it names the file, that of a browser may be behind.
 */
const filedSince = ({ projectId, at }: ActiveClip, files: ActiveClips["files"]) => askedFiles(owner).some((asked) =>
  asked.projectId === projectId
  && Math.max(asked.at, ...files.filter(({ jobId }) => jobId === asked.jobId).map((file) => Date.parse(file.at))) >= Date.parse(at));

/**
 * The one slip for this page: the newest news that the person has not heard. Of the finished clips only the last one
 * is news: older ones wait in "คลิปของฉัน" and never come up behind it. Every failure is told, it stands nowhere else.
 * A file that was asked for here and is ready or failed is news too; a finished clip goes before it.
 * `here`: the clip whose waiting page is open, `hereProject`: the one whose own page is. They need no word about it.
 */
export function slipFor({ ready, failed, files }: ActiveClips, here: string | null, hereProject: string | null = null): Slip | null {
  const newest = (news: Slip[]) => news.sort((a, b) => b.at.localeCompare(a.at)).find(({ jobId, projectId, kind }) =>
    jobId !== here && !(hereProject && projectId === hereProject) && !closed.has(jobId) && !(kind === "ready" && wasClipOpened(jobId))
    && (mine.has(jobId) || !wasClipTold(jobId))) ?? null;
  const clip = newest([...ready.slice(0, 1).filter((one) => !filedSince(one, files)).map((one) => ({ ...one, kind: "ready" as const })), ...failed.map((one) => ({ ...one, kind: "failed" as const }))]);
  if (clip?.kind === "ready") return clip;
  const file = newest(awaited(files).flatMap(({ state, ...one }) => state === "making" ? [] : [{ ...one, kind: `file_${state}` as const }]));
  return file && !(clip && clip.at >= file.at) ? file : clip;
}

/** The title of the tab. A clip that was finished before the present one started is old news there. */
export function tabTitleFor({ making }: ActiveClips, slip: Slip | null): string | null {
  if (slip?.kind === "ready" && making.every(({ at }) => at < slip.at)) return "คลิปเสร็จแล้ว";
  return making.length > 0 ? "กำลังทำคลิป" : null;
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
