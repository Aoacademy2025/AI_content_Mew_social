"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { authenticatedFetch } from "@/lib/authenticated-fetch";
import { createClientPoller, type ClientPoller } from "@/lib/client-polling";
import { askAgainAfterMs, failedAgoMs, type WaitJob } from "@/lib/wait-view";

export type KnownJob = WaitJob & { type: string; projectId: string | null };
type Seen = {
  /** null = no answer yet. */
  job: KnownJob | "missing" | null;
  /** The server's clock at the last question. */
  now: number;
  /** How long ago it failed. */
  failedForMs: number;
  /** Counts the answers. */
  answers: number;
};

/** A question that gets no answer in this time counts as lost; the next one may then go. */
const ANSWER_WAIT_MS = 20_000;
/** So many lost questions in a row: the net is gone, whatever the browser says about it. */
const LOST_AFTER = 3;
/** However often the window comes back: at most one question in this time. */
const ASK_APART_MS = 1_000;

/**
 * Asks about one clip as long as there is something to learn: every 5 s in view, every 30 s out of view or after three
 * failures, one question at a time. Nothing runs on after the page is gone. The clip itself does not know about any of it.
 */
export function useWaitJob(jobId: string) {
  const [seen, setSeen] = useState<Seen>(() => ({ job: null, now: Date.now(), failedForMs: 0, answers: 0 }));
  const [lost, setLost] = useState(() => !navigator.onLine);
  const poller = useRef<ClientPoller | null>(null);
  const known = useRef<Seen["job"]>(null);
  /** Asked for by a press: this question goes also when there was nothing more to learn. */
  const wanted = useRef(false);

  useEffect(() => {
    let clock = 0;
    let failureSeen = 0;
    let failedForMs = 0;
    let unanswered = 0;
    let answers = 0;
    let askedAt = 0;
    let soon = 0;
    const note = (job: Seen["job"], answered: boolean) => {
      known.current = job;
      if (answered) answers += 1;
      const now = Date.now() + clock;
      if (job !== "missing" && job?.status === "failed") {
        failureSeen ||= Date.now();
        failedForMs = failedAgoMs(job, now, Date.now() - failureSeen);
      }
      setSeen({ job, now, failedForMs, answers });
    };
    const isLost = () => !navigator.onLine || unanswered >= LOST_AFTER;

    const asking = createClientPoller({
      isActive: () => wanted.current || askAgainAfterMs(known.current, { visible: true, failures: 0, failedForMs }) !== null,
      isVisible: () => document.visibilityState === "visible",
      nextDelayMs: ({ isVisible, failures }) => askAgainAfterMs(known.current, { visible: isVisible, failures, failedForMs }),
      task: async (signal) => {
        wanted.current = false;
        askedAt = Date.now();
        const question = new AbortController();
        const giveUp = () => question.abort();
        signal.addEventListener("abort", giveUp);
        const tooLong = setTimeout(giveUp, ANSWER_WAIT_MS);
        try {
          const response = await authenticatedFetch(`/api/videos/jobs/${encodeURIComponent(jobId)}`, { cache: "no-store", signal: question.signal });
          unanswered = 0;
          const said = Date.parse(response.headers.get("date") ?? "");
          if (Number.isFinite(said)) clock = said - Date.now();
          if (!response.ok && response.status !== 404) throw new Error(`job answer ${response.status}`);
          const job = response.ok ? await response.json() as KnownJob : "missing";
          // Asked before the clip was stopped, or before the page was left: it is about the past.
          if (!signal.aborted) note(job, true);
        } catch (error) {
          if (signal.aborted) return;
          // An answer that says "not now" is still an answer: the net is there.
          if (!(error instanceof Error && error.message.startsWith("job answer"))) unanswered += 1;
          note(known.current, false);
          throw error;
        } finally {
          clearTimeout(tooLong);
          signal.removeEventListener("abort", giveUp);
          if (!signal.aborted) setLost(isLost());
        }
      },
    });
    poller.current = asking;
    const wake = () => {
      setLost(isLost());
      if (navigator.onLine && document.visibilityState === "visible") asking.wake();
    };
    const inFront = () => {
      const early = Math.min(ASK_APART_MS, askedAt + ASK_APART_MS - Date.now());
      if (early <= 0) return wake();
      soon ||= window.setTimeout(() => {
        soon = 0;
        // Not `wake`: the window can have come back, and asked, in the moment before this.
        inFront();
      }, early);
    };
    const gone = () => setLost(true);
    window.addEventListener("online", wake);
    window.addEventListener("offline", gone);
    window.addEventListener("focus", inFront);
    document.addEventListener("visibilitychange", inFront);
    asking.start();
    return () => {
      asking.stop();
      poller.current = null;
      window.clearTimeout(soon);
      window.removeEventListener("online", wake);
      window.removeEventListener("offline", gone);
      window.removeEventListener("focus", inFront);
      document.removeEventListener("visibilitychange", inFront);
    };
  }, [jobId]);

  /** Ask now, not at the next turn. */
  const askNow = useCallback(() => {
    wanted.current = true;
    poller.current?.wake();
  }, []);
  /** The server just said that the clip is stopped. That is the last word: a question that is on its way is dropped. */
  const markStopped = useCallback(() => {
    if (!known.current || known.current === "missing") return;
    poller.current?.stop();
    const job = { ...known.current, status: "canceled" };
    known.current = job;
    setSeen((before) => ({ ...before, job }));
  }, []);
  return { ...seen, online: !lost, askNow, markStopped };
}
