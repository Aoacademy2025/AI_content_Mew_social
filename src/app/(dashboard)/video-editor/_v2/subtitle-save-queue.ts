import type { WebDraftAdditions } from "./clip-session-types";
import type { SubtitleDraftState } from "./subtitle-draft-storage";
import type { V2Caption } from "./subtitle-style";

/**
 * Saves the editor's subtitle edits on the server (PUT /api/editor-projects/:id/subtitle-draft),
 * about a second after the creator stops changing them. Plain TypeScript: the clock and the
 * transport are injected, `usePendingEditDraft` owns the one instance per project.
 *
 * One request at a time, and only the latest state matters. The browser's own copy stays the
 * safety net for whatever this queue has not saved, so it may drop work but must never report a
 * state as saved that is not.
 *
 * Where pictures are saved too (`savePictures`), a request carries them beside the words
 * (`additions`). The words never wait for them: what the server refuses of the pictures is left out
 * of the next request, and the status stays "error" for as long as something is left out.
 */

export const SUBTITLE_SAVE_DELAY_MS = 1_000;
export const SUBTITLE_SAVE_RETRY_MS = [3_000, 10_000, 30_000] as const;
export const SUBTITLE_SAVE_FLUSH_MS = 5_000;
/** How long a refused export waits for the answer to a save that was still on its way. */
export const SUBTITLE_SAVE_ANSWER_MS = 20_000;
/** Browsers refuse a keepalive body of 64 KB or more. */
export const SUBTITLE_SAVE_KEEPALIVE_MAX_BYTES = 60 * 1024;

export type SubtitleSaveRequest = {
  baseJobId: string;
  expectedRevision: number | null;
  state: SubtitleDraftState;
  /** Absent: the words only. */
  additions?: WebDraftAdditions;
};
export type SubtitleSaveConflict = "stale_revision" | "draft_elsewhere";
/** `agentChanges`: what the server says is still the agent's, as it came. Absent: it said nothing. */
export type SubtitleSaved = { revision: number; webOnly: boolean; agentChanges?: unknown };
export type SubtitleSaveItem = Omit<SubtitleSaveRequest, "additions"> & {
  /** What the card-length control regroups from. Not sent: the server has the render's own. */
  originalCaptions: V2Caption[];
  /** Asked when the request goes out, so that it is measured against what is on the server by then. */
  additions?: () => WebDraftAdditions | undefined;
  /** `sent`: what went with the words. Anything else of the pictures is not saved. */
  onSaved?: (saved: SubtitleSaved, sent: WebDraftAdditions | undefined) => void;
  /** `true` = the editor took it over. Otherwise the owner of the queue falls back to a reload. */
  onConflict?: (error: SubtitleSaveConflict) => boolean | void;
};
export type SubtitleSaveReply = { status: number; body: unknown };
export type SubtitleSaveTransport = (
  request: SubtitleSaveRequest,
  options: { keepalive: boolean },
) => Promise<SubtitleSaveReply>;
export type SubtitleSaveStatus = "idle" | "saving" | "saved" | "error";
export type SubtitleSaveClock = {
  setTimeout: (run: () => void, ms: number) => unknown;
  clearTimeout: (timer: unknown) => void;
};
export type SubtitleSaveQueue = ReturnType<typeof createSubtitleSaveQueue>;

export function subtitleSaveBody(request: SubtitleSaveRequest): string {
  const { captions, overrides, cfg, cardLen, tailHoldMs } = request.state;
  return JSON.stringify({
    baseJobId: request.baseJobId,
    expectedRevision: request.expectedRevision,
    captions,
    captionOverrides: overrides,
    // No look is said as well: a page that says nothing about it is older than the looks.
    subtitleConfig: { ...cfg, look: cfg.look ?? null },
    cardLen,
    tailHoldMs,
    ...request.additions,
  });
}

type Outcome =
  | ({ kind: "saved" } & SubtitleSaved)
  | { kind: "conflict"; error: SubtitleSaveConflict }
  /** Worth asking again later. `unsure`: the server may have saved it before the answer got lost.
   *  `broke`: it was the server that failed, not the way to it. */
  | { kind: "retry"; unsure: boolean; waiting: boolean; broke?: true }
  | { kind: "disabled" }
  | { kind: "inactive" }
  | { kind: "rejected"; error: unknown };

function outcomeOf(reply: SubtitleSaveReply): Outcome {
  const body = (reply.body && typeof reply.body === "object" ? reply.body : {}) as Record<string, unknown>;
  if (reply.status >= 200 && reply.status < 300) {
    return typeof body.revision === "number"
      ? {
          kind: "saved", revision: body.revision, webOnly: body.webOnly === true,
          ...("agentChanges" in body ? { agentChanges: body.agentChanges } : {}),
        }
      : { kind: "retry", unsure: true, waiting: false };
  }
  if (body.error === "disabled") return { kind: "disabled" };
  if (body.error === "no_active_job") return { kind: "inactive" };
  if (body.error === "stale_revision" || body.error === "draft_elsewhere") return { kind: "conflict", error: body.error };
  if (body.error === "render_in_flight") return { kind: "retry", unsure: false, waiting: true };
  if (body.error === "base_changed") return { kind: "retry", unsure: false, waiting: false };
  if (reply.status >= 500) return { kind: "retry", unsure: true, waiting: false, broke: true };
  return { kind: "rejected", error: body.error };
}

const browserClock: SubtitleSaveClock = {
  setTimeout: (run, ms) => setTimeout(run, ms),
  clearTimeout: (timer) => clearTimeout(timer as ReturnType<typeof setTimeout>),
};

export function createSubtitleSaveQueue(options: {
  transport: SubtitleSaveTransport;
  clock?: SubtitleSaveClock;
  // For the owner of the queue; not called once it is closed. `off`: nothing is saved at all.
  // `structureOff`: the server takes no splits and no deletes.
  onStatus?: (status: SubtitleSaveStatus, off: boolean, structureOff: boolean) => void;
  onSaved?: (item: SubtitleSaveItem, saved: SubtitleSaved, sent: WebDraftAdditions | undefined) => void;
  onConflict?: (error: SubtitleSaveConflict) => void;
}) {
  const clock = options.clock ?? browserClock;
  /** The latest state nobody has sent yet. */
  let pending: SubtitleSaveItem | null = null;
  /** Sent, answer lost: asked again before anything newer, or our own save would look like
   *  somebody else's edit. */
  let unanswered: SubtitleSaveItem | null = null;
  let sending: SubtitleSaveItem | null = null;
  let timer: unknown = null;
  /** The typing pause (or the retry delay) is over; send as soon as nothing is in the way. */
  let due = false;
  let retries = 0;
  /** What stands in the way of sending, if anything. `refused` ends with the next change,
   *  `inactive` (the project has no current render to save for) with the next render. */
  let stopped: null | "conflict" | "refused" | "disabled" | "inactive" = null;
  let conflictRevision: number | null = null;
  /** The render the editor has open (null = not told yet). */
  let openJobId: string | null = null;
  /** Bumped when `drop()` abandons waiting/in-flight saves (e.g. adopting the server version). */
  let generation = 0;
  let lastSaved: { baseJobId: string; revision: number; state: SubtitleDraftState; withheld: boolean } | null = null;
  let failing = false;
  let closed = false;
  let status: SubtitleSaveStatus = "idle";
  let wasOff = false;
  /** The server takes no pictures. */
  let picturesOff = false;
  /** It takes pictures, but no splits and no deletes. */
  let structureOff = false;
  let wasStructureOff = false;
  /** What the server refused, word for word: it is not sent again as it is. */
  const refused: { pictures?: string; overlays?: string } = {};
  /** The server broke on a save with pictures. Until this timer ends the words go alone. */
  let wordsAlone: { timer: unknown; tries: number } = { timer: null, tries: 0 };
  /** The words are saved, but something of the pictures was left out. */
  let withheld: SubtitleSaveItem | null = null;
  const holders = new Set<unknown>();
  let flushing: Array<() => void> = [];

  /** The revision to send: at least that of our own last save on this base. */
  function revisionFor(item: SubtitleSaveItem): number | null {
    if (lastSaved?.baseJobId !== item.baseJobId) return item.expectedRevision;
    return Math.max(item.expectedRevision ?? 0, lastSaved.revision);
  }

  function clearTimer() {
    if (timer !== null) clock.clearTimeout(timer);
    timer = null;
  }

  function schedule(ms: number) {
    clearTimer();
    due = false;
    timer = clock.setTimeout(() => {
      timer = null;
      due = true;
      pump();
    }, ms);
  }

  /** Nothing is saved and nobody is told: the browser's own copy is all there is. */
  function isOff() {
    return stopped === "disabled" || stopped === "inactive";
  }

  /** What may go with the words now, and whether something has to stay behind. */
  function additionsOf(item: SubtitleSaveItem): { sent?: WebDraftAdditions; left: boolean } {
    const { overlays, ...pictures } = item.additions?.() ?? {};
    const alone = wordsAlone.timer !== null;
    const noPictures = alone || picturesOff || JSON.stringify(pictures) === refused.pictures;
    const noOverlays = alone || JSON.stringify(overlays) === refused.overlays;
    const sent = { ...(noPictures ? {} : pictures), ...(overlays && !noOverlays ? { overlays } : {}) };
    return {
      ...(Object.keys(sent).length > 0 ? { sent } : {}),
      left: Boolean((noPictures && changesPictures(pictures)) || (noOverlays && overlays)),
    };
  }

  function changesPictures({ windows, brollTransition }: WebDraftAdditions): boolean {
    return Boolean(windows?.length) || brollTransition !== undefined;
  }

  function forgetRefusals() {
    delete refused.pictures;
    delete refused.overlays;
  }

  /** False: it was not the pictures. */
  function leaveOut(sent: WebDraftAdditions | undefined, outcome: Outcome): boolean {
    if (!sent) return false;
    const { overlays, ...pictures } = sent;
    const hasPictures = Object.keys(pictures).length > 0;
    if (outcome.kind === "disabled") {
      if (!hasPictures || picturesOff) return false;
      if (pictures.windows?.some(({ edit }) => edit?.splitFrom !== undefined || edit?.removed)) {
        // Taken back, everything else can be saved again.
        structureOff = true;
        refused.pictures = JSON.stringify(pictures);
      } else picturesOff = true;
      return true;
    }
    if (outcome.kind !== "rejected") return false;
    const onlyOverlays = outcome.error === "invalid_overlays" && overlays;
    const onlyPictures = (outcome.error === "invalid_windows" || outcome.error === "invalid_window_media") && hasPictures;
    if (hasPictures && !onlyOverlays) refused.pictures = JSON.stringify(pictures);
    if (overlays && !onlyPictures) refused.overlays = JSON.stringify(overlays);
    return true;
  }

  function endWordsAlone() {
    if (wordsAlone.timer !== null) clock.clearTimeout(wordsAlone.timer);
    wordsAlone = { timer: null, tries: 0 };
  }

  function sendWordsAlone() {
    if (wordsAlone.timer !== null) return;
    const tries = wordsAlone.tries + 1;
    const ms = SUBTITLE_SAVE_RETRY_MS[Math.min(tries, SUBTITLE_SAVE_RETRY_MS.length - 1)]!;
    const timer = clock.setTimeout(() => {
      wordsAlone = { timer: null, tries };
      // Newer words that wait carry the pictures by themselves.
      if (withheld && !pending && !unanswered && !sending) {
        pending = withheld;
        due = true;
      }
      pump();
    }, ms);
    wordsAlone = { timer, tries };
  }

  function endFlushes() {
    const waiting = flushing;
    flushing = [];
    for (const resolve of waiting) resolve();
  }

  function scheduleRetry() {
    schedule(SUBTITLE_SAVE_RETRY_MS[Math.min(retries, SUBTITLE_SAVE_RETRY_MS.length - 1)]!);
    retries += 1;
  }

  function update() {
    const unsaved = Boolean(pending || unanswered || sending);
    const off = isOff();
    const next: SubtitleSaveStatus = off ? "idle"
      : stopped || failing || withheld ? "error"
        : unsaved ? "saving"
          : lastSaved ? "saved" : "idle";
    if (next !== status || off !== wasOff || structureOff !== wasStructureOff) {
      status = next;
      wasOff = off;
      wasStructureOff = structureOff;
      if (!closed) options.onStatus?.(next, off, structureOff);
    }
    if (!sending && (stopped || holders.size > 0 || !unsaved)) endFlushes();
  }

  function pump() {
    const item = unanswered ?? pending;
    if (item && !sending && !stopped && holders.size === 0 && (due || closed || flushing.length > 0)) {
      if (item === unanswered) unanswered = null;
      else pending = null;
      due = false;
      clearTimer();
      sending = item;
      void send(item, revisionFor(item));
    }
    update();
  }

  async function send(item: SubtitleSaveItem, expectedRevision: number | null) {
    const sendGeneration = generation;
    const { baseJobId, state } = item;
    const { sent, left } = additionsOf(item);
    const outcome = await options.transport({ baseJobId, expectedRevision, state, ...(sent ? { additions: sent } : {}) }, { keepalive: false })
      .then(outcomeOf, (): Outcome => ({ kind: "retry", unsure: true, waiting: false }));
    sending = null;
    if (sendGeneration !== generation) {
      pump();
      return;
    }
    if (openJobId !== null && baseJobId !== openJobId) {
      // The answer is about a render that is no longer open.
      pump();
      return;
    }
    // pump took unanswered first. Only a newer pagehide request could have filled it
    // during this send. Keep a successful revision, but never retry or stop on the older request.
    if (unanswered && outcome.kind !== "saved") {
      due = true;
      pump();
      return;
    }
    if (leaveOut(sent, outcome)) {
      // The words do not wait for the pictures: once more at once, without what was refused.
      pending ??= item;
      due = true;
    } else if (outcome.kind === "saved") {
      retries = 0;
      failing = false;
      lastSaved = { baseJobId, revision: outcome.revision, state, withheld: left };
      withheld = left ? item : null;
      if (sent) endWordsAlone();
      // The time of the words alone ended while they were on their way. Nothing else would bring what was left out.
      if (left && !pending && !unanswered && wordsAlone.timer === null && JSON.stringify(additionsOf(item).sent) !== JSON.stringify(sent)) {
        pending = item;
        due = true;
      }
      const { kind: _saved, ...saved } = outcome;
      item.onSaved?.(saved, sent);
      if (!closed) options.onSaved?.(item, saved, sent);
      // A retry may have used up the typing timer, even if pagehide moved the text to unanswered.
      if ((pending || unanswered) && timer === null) due = true;
    } else if (outcome.kind === "conflict") {
      stopped = "conflict";
      conflictRevision = expectedRevision;
      unanswered = null;
      clearTimer();
      pending ??= item;
      update();
      if (item.onConflict?.(outcome.error) !== true && !closed) options.onConflict?.(outcome.error);
    } else if (outcome.kind === "retry") {
      if (outcome.unsure) unanswered = item;
      else pending ??= item;
      failing = !outcome.waiting;
      if (outcome.broke && sent && (changesPictures(sent) || sent.overlays)) sendWordsAlone();
      if (closed) { pending = null; unanswered = null; }
      else scheduleRetry();
      // An export must not wait for a server that is down.
      endFlushes();
    } else if (outcome.kind === "rejected") {
      // The words themselves are refused, so nobody knows whether the pictures would be.
      forgetRefusals();
      if (!pending) {
        pending = item;
        stopped = "refused";
      }
    } else {
      stopped = outcome.kind;
      pending = null;
      unanswered = null;
      clearTimer();
    }
    pump();
  }

  /** The editor opened this render. Text still waiting for another one can never be saved: the
   *  server takes edits for the project's current render only. */
  function openBase(baseJobId: string) {
    openJobId = baseJobId;
    if (unanswered?.baseJobId !== baseJobId) unanswered = null;
    if (pending?.baseJobId !== baseJobId) pending = null;
    if (withheld?.baseJobId !== baseJobId) {
      withheld = null;
      forgetRefusals();
      endWordsAlone();
    }
    if (!pending && !unanswered) {
      if (stopped !== "disabled") stopped = null;
      retries = 0;
      failing = false;
      due = false;
      clearTimer();
    }
    pump();
  }

  /** Save this state. Replaces whatever was still waiting. */
  function push(item: SubtitleSaveItem) {
    if (isOff()) return;
    if (sending?.baseJobId === item.baseJobId && sending.state === item.state) {
      // On its way already.
      pending = null;
      return;
    }
    pending = item;
    if (stopped === "refused" || (stopped === "conflict" && revisionFor(item) !== conflictRevision)) {
      stopped = null;
      retries = 0;
      failing = false;
    }
    // While a retry is waiting its timer stands: typing on must not postpone it for ever.
    if (!stopped && !(retries > 0 && timer !== null)) schedule(SUBTITLE_SAVE_DELAY_MS);
    pump();
  }

  /** Forget the state still waiting: the creator took the change back, or loaded another version.
   *  `current` is what is on screen now; it is saved again only if a request with the forgotten
   *  state may have reached the server. */
  function drop(current?: SubtitleSaveItem) {
    pending = null;
    withheld = null;
    if (stopped === "conflict" || stopped === "refused") stopped = null;
    if (!current) {
      generation += 1;
      unanswered = null;
      clearTimer();
      due = false;
      retries = 0;
      failing = false;
      pump();
      return;
    }
    if (sending || unanswered) {
      push(current);
      return;
    }
    clearTimer();
    due = false;
    retries = 0;
    failing = false;
    pump();
  }

  /** Send now, also while a retry is waiting. Resolves when everything is saved, when an attempt
   *  fails, or after `limitMs`. */
  function flush(limitMs: number = SUBTITLE_SAVE_FLUSH_MS): Promise<void> {
    return new Promise((resolve) => {
      const done = () => {
        clock.clearTimeout(limit);
        resolve();
      };
      const limit = clock.setTimeout(() => {
        flushing = flushing.filter((waiting) => waiting !== done);
        resolve();
      }, limitMs);
      flushing.push(done);
      due = true;
      pump();
    });
  }

  /** The server holds a newer revision than `revision`. Our own last save, if that is what it is:
   *  its answer may still be on its way, or have got lost. */
  async function ownSaveAfter(
    baseJobId: string,
    revision: number | null,
  ): Promise<{ revision: number; state: SubtitleDraftState; withheld: boolean } | null> {
    await flush(SUBTITLE_SAVE_ANSWER_MS);
    if (unanswered) await flush(SUBTITLE_SAVE_ANSWER_MS);
    if (stopped === "conflict" || lastSaved?.baseJobId !== baseJobId || lastSaved.revision <= (revision ?? -1)) return null;
    return lastSaved;
  }

  /** Hold every save until each holder has resumed. A request already sent is not called back. */
  function pause(holder: unknown) {
    holders.add(holder);
    update();
  }

  function resume(holder: unknown) {
    if (!holders.delete(holder)) return;
    pump();
  }

  /** Back online: do not wait out the retry delay. */
  function wake() {
    if (retries === 0) return;
    due = true;
    pump();
  }

  /** The creator asked to try again. */
  function retry() {
    if (isOff()) return;
    stopped = null;
    forgetRefusals();
    due = true;
    pump();
  }

  /** The newer version behind a conflict could not be loaded: ask again after the retry delay. */
  function retryLater() {
    if (isOff()) return;
    stopped = null;
    failing = true;
    scheduleRetry();
    update();
  }

  /** The page is closing: one last request that outlives it, if it is small enough. */
  function pageHide() {
    const item = pending ?? unanswered ?? sending;
    if (!item || stopped || holders.size > 0) return;
    const words = { baseJobId: item.baseJobId, expectedRevision: revisionFor(item), state: item.state };
    const { sent } = additionsOf(item);
    const request = [...(sent ? [{ ...words, additions: sent }] : []), words]
      .find((body) => new TextEncoder().encode(subtitleSaveBody(body)).byteLength < SUBTITLE_SAVE_KEEPALIVE_MAX_BYTES);
    if (!request) return;
    void options.transport(request, { keepalive: true }).catch(() => {});
    // A page restored from the back/forward cache cannot tell whether that arrived.
    if (item !== sending) {
      unanswered = item;
      if (pending === item) pending = null;
    }
  }

  function close() {
    closed = true;
    pump();
  }

  function open() {
    closed = false;
  }

  return { openBase, push, drop, flush, ownSaveAfter, pause, resume, wake, retry, retryLater, pageHide, open, close };
}
