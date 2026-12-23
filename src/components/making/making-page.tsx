"use client";

/** The waiting page of the new look (ADR 0072). The design is `wait.html` of the approved set 1b. */
import { Fragment, useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { createFonts } from "@/components/create/create-font";
import { CreditQuestion } from "@/components/create/credit-question";
import { GoButton, KitIcon, Lettering, type KitIconName } from "@/components/create/kit";
import { useMedia } from "@/components/create/use-calm";
import { anuphan } from "@/components/layout/poster/poster-font";
import { authenticatedFetch } from "@/lib/authenticated-fetch";
import { trackEvent } from "@/lib/client-telemetry";
import { refusalWords, type CreateReceipt } from "@/lib/create-page";
import { emitFirstClipRenderActive } from "@/lib/first-clip-convert-events";
import { rememberClipOpened } from "@/lib/opened-clips";
import { cn } from "@/lib/utils";
import { CANCEL_QUESTION, STEP_DONE, waitView, type WaitAction, type WaitState, type WaitView } from "@/lib/wait-view";
import { editorHref } from "./editor-href";
import "./making.css";
import type { PressScene } from "./press";
import { PrintScene } from "./print-scene";
import { retryClip } from "./retry-clip";
import { useWaitClip } from "./use-wait-clip";
import { useWaitJob } from "./use-wait-job";

/** A finished clip opens by itself after this time in view. */
const OPENS_AFTER_MS = 1_200;
const CLIPS_HREF = "/videos";
const CREATE_HREF = "/dashboard";
const ICONS: Partial<Record<WaitAction, KitIconName>> = { retry: "again", script: "pen", clips: "clips", open: "play" };

/** 1, 4, 9 and 16 dots for the four steps: the same dots that the picture is made of. */
function Mark({ step, is }: { step: number; is: WaitView["steps"][number]["is"] }) {
  const size = 36 / step;
  const colour = is === "next" ? "#c9b89d" : is === "done" ? "#0b0b0b" : "#FF3D1F";
  return (
    <svg className="mk-mark" viewBox="0 0 40 40" aria-hidden="true">
      {is === "done" && <path d="M4 19.500l7-6.500 6.500 7L30 6l5.500 5.500L18 32z" fill={colour} />}
      {is === "failed" && <path d="M9 4l10.500 9L30 3.500l6 6.500-9.500 10 9.500 10-6 6L20 26.500 10 36l-6-6 9-10-9-9.500z" fill={colour} />}
      {(is === "now" || is === "next") && Array.from({ length: step * step }, (_, index) => {
        const [across, down] = [index % step, Math.floor(index / step)];
        return (
          <circle
            key={index} className={is === "now" ? "mk-dot" : undefined} style={{ "--i": across + down } as CSSProperties} fill={colour}
            cx={2 + size * (across + .5)} cy={2 + size * (down + .5)} r={size * (step === 1 ? .42 : .45)}
          />
        );
      })}
    </svg>
  );
}

/** What happens now, on a dark strip. In the queue it stands before the four steps, else it is one of them. */
function Strip({ view, mark }: { view: WaitView; mark: ReactNode }) {
  const { strip } = view;
  if (!strip) return null;
  return (
    <li className="now" aria-current="step">
      {mark}
      <span className="w">
        <b>{strip.text}</b>
        <small>
          {strip.time && <span>{strip.time}</span>}
          {strip.usual && <span>{strip.usual}</span>}
          {strip.presenter && <span className="mk-foot">{strip.presenter}</span>}
        </small>
      </span>
      {view.count && <em className="of">{view.count}</em>}
    </li>
  );
}

/** A line turns between phrases, not inside one. */
function Phrases({ text }: { text: string }) {
  return text.split(" ").map((phrase, index) => <Fragment key={index}>{index > 0 && " "}<span>{phrase}</span></Fragment>);
}

/** Every way on except the main one: a link when it leads to another page. */
function Way({ way, className, href, onPress }: {
  way: { does: WaitAction; text: string };
  className: "pk-b2" | "pk-lk";
  href: string | undefined;
  onPress: (does: WaitAction) => void;
}) {
  const icon = className === "pk-b2" ? ICONS[way.does] : undefined;
  const inside = <>{icon && <KitIcon name={icon} />}{way.text}</>;
  return href
    ? <Link className={className} href={href}>{inside}</Link>
    : <button type="button" className={className} onClick={() => onPress(way.does)}>{inside}</button>;
}

/** A low vowel in the first line, or a high one with a tone mark in the second: the lines need more room. */
function linesTouch(rows: WaitView["rows"]): boolean {
  return rows.length > 1 && (/[\u0E38-\u0E3A]/.test(rows[0].text) || /[\u0E31\u0E34-\u0E37][\u0E48-\u0E4B]/.test(rows[1].text));
}

const PRINTING: readonly WaitState[] = ["working", "long", "offline"];
function sceneOf(view: WaitView): Omit<PressScene, "clip"> {
  const mode = view.state === "done" ? "done"
    : view.state === "failed" || view.state === "missing" ? "oops"
      : PRINTING.includes(view.state) && view.step > 0 ? "work" : "rest";
  return { mode, step: view.step, sweat: view.state === "long" };
}

/** Asks once before the clip stops. */
function StopQuestion({ onKeep, onStop }: { onKeep: () => void; onStop: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  // Closed while it is still on the page: only then the focus goes back to where it was.
  useLayoutEffect(() => {
    const node = dialog.current;
    node?.showModal();
    return () => node?.close();
  }, []);
  return (
    <dialog ref={dialog} className="cr-ask mk-ask" aria-labelledby="stop-question" onCancel={(event) => { event.preventDefault(); onKeep(); }}>
      <div className="cr-ask-paper pk-pp">
        <h2 className="pk-tt red sm" id="stop-question" aria-label={CANCEL_QUESTION.ask}><Lettering rows={[CANCEL_QUESTION.ask]} /></h2>
        <p>{CANCEL_QUESTION.tell}</p>
        <div className="cr-ask-row">
          <GoButton icon="play" onClick={onKeep}>{CANCEL_QUESTION.keep}</GoButton>
          <button type="button" className="pk-lk" onClick={onStop}>{CANCEL_QUESTION.stop}</button>
        </div>
      </div>
    </dialog>
  );
}

export default function MakingPage({ jobId }: { jobId: string }) {
  const router = useRouter();
  const { job, now, failedForMs, answers, online, askNow, markStopped } = useWaitJob(jobId);
  const known = job && job !== "missing" ? job : null;
  const projectId = known ? known.projectId : undefined;
  const clip = useWaitClip(projectId, answers);

  const [asksToStop, setAsksToStop] = useState(false);
  const [stop, setStop] = useState<"tooLate" | "unheard" | null>(null);
  const [retrying, setRetrying] = useState(false);
  const [refused, setRefused] = useState<{ bold: string; rest: string } | null>(null);
  const [credits, setCredits] = useState<{ count: CreateReceipt; balance: number } | null>(null);
  /** The picture of the example did not load. Without the net that says nothing about the picture. */
  const [broken, setBroken] = useState<"gone" | "no net" | null>(null);

  /** Set at once by a press: a second one can come before the page is drawn again. */
  const busy = useRef(false);
  const alive = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const phone = useMedia("(max-width: 760px)");
  const still = useMedia("(prefers-reduced-motion: reduce)");

  const view = waitView(job, {
    now, online, failedForMs, presenter: clip?.presenter, tooLate: stop === "tooLate", stopFailed: stop === "unheard",
  });
  const { state, step } = view;
  const note = refused ?? view.note;

  useEffect(() => {
    alive.current = true;
    // As long as this page is open the offer to upgrade waits, as on the old waiting screen.
    emitFirstClipRenderActive(true);
    const before = document.title;
    return () => {
      alive.current = false;
      emitFirstClipRenderActive(false);
      document.title = before;
    };
  }, []);
  // Written again with each answer: what loads after the page may have set the title of the site.
  useEffect(() => { document.title = view.tab; }, [view.tab, answers]);

  const viewed = useRef(false);
  useEffect(() => {
    if (viewed.current || state === "loading" || answers === 0) return;
    viewed.current = true;
    trackEvent("making_viewed", { properties: { state, step } });
  }, [state, step, answers]);

  // ── It is finished ───────────────────────────────────────────────────────

  const opened = useRef(false);
  const open = useCallback(() => {
    if (opened.current) return;
    opened.current = true;
    rememberClipOpened(jobId);
    if (!projectId) return router.replace(CLIPS_HREF);
    void authenticatedFetch(`/api/editor-projects/${encodeURIComponent(projectId)}`, {
      method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ touchLastOpened: true }), keepalive: true,
    }).catch(() => {});
    router.replace(editorHref(projectId));
  }, [jobId, projectId, router]);
  useEffect(() => {
    if (state !== "done") return;
    let timer = 0;
    const inView = () => {
      window.clearTimeout(timer);
      if (document.visibilityState === "visible" && online) timer = window.setTimeout(open, OPENS_AFTER_MS);
    };
    inView();
    document.addEventListener("visibilitychange", inView);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", inView);
    };
  }, [state, online, open]);

  // ── It failed ────────────────────────────────────────────────────────────

  // The project has a newer clip: this page is about the past.
  const newer = state === "failed" && clip?.activeJobId && clip.activeJobId !== jobId ? clip.activeJobId : null;
  useEffect(() => {
    if (newer) router.replace(`/making/${encodeURIComponent(newer)}`);
  }, [newer, router]);

  async function retry(agreedCredits = 0, stock = false) {
    if (!known || busy.current) return;
    setCredits(null);
    setRefused(null);
    // Only a clip made from its script can be asked for from here. The editor has the rest.
    if (!known.projectId || known.type !== "create") return router.push(editorHref(known.projectId));
    busy.current = true;
    setRetrying(true);
    const result = await retryClip({ jobId, projectId: known.projectId, agreedCredits, stock });
    if (!alive.current) return;
    if (result.kind === "started") {
      trackEvent("making_retried", { properties: { state, step } });
      return router.replace(`/making/${encodeURIComponent(result.jobId)}`);
    }
    if (result.kind === "editor") return router.push(editorHref(known.projectId));
    busy.current = false;
    setRetrying(false);
    if (result.kind === "costs_more") return setCredits(result);
    // A message of the server can be three sentences long: the first one says why.
    const [words, more] = refusalWords(result.refusal);
    const [bold, ...rest] = words.split(" — ");
    setRefused({ bold, rest: [...rest, more].filter(Boolean).join(" ") });
  }

  // ── It has to stop ───────────────────────────────────────────────────────

  async function stopIt() {
    if (busy.current) return;
    busy.current = true;
    setAsksToStop(false);
    setStop(null);
    const response = await authenticatedFetch(`/api/videos/jobs/${encodeURIComponent(jobId)}`, { method: "DELETE" }).catch(() => null);
    busy.current = false;
    if (!alive.current) return;
    if (response?.ok) {
      trackEvent("making_canceled", { properties: { state, step } });
      markStopped();
      return heading.current?.focus();
    }
    setStop(response?.status === 409 ? "tooLate" : "unheard");
    askNow();
  }

  // ── What can be pressed ──────────────────────────────────────────────────

  const scriptHref = clip?.inCreate && projectId ? `${CREATE_HREF}?from=${encodeURIComponent(projectId)}` : projectId ? editorHref(projectId) : CREATE_HREF;
  const hrefs: Partial<Record<WaitAction, string>> = { script: scriptHref, clips: CLIPS_HREF, another: CREATE_HREF };
  const press = (does: WaitAction) => {
    if (does === "retry") return void retry();
    if (does === "open") return open();
    if (does === "cancel") return setAsksToStop(true);
    if (does === "reconnect") return askNow();
    const href = hrefs[does];
    if (href) router.push(href);
  };

  const name = clip?.name ?? "";
  const blank = !clip || state === "missing" || state === "loading";
  const bare = !view.strip;
  const buttons = Boolean(view.main || view.second);

  return (
    <div className={cn("ve-no-padding pk mk", anuphan.variable, createFonts)}>
      <p className="sr-only" role="status">{refused ? `${refused.bold} ${refused.rest}` : view.spoken}</p>
      <div className="mk-view">
        <div className="mk-page">
          <div className="mk-ground" aria-hidden="true"><i /></div>
          <div
            className="mk-wrap" data-state={state} data-step={step}
            data-bare={bare || undefined} data-buttons={buttons || undefined} aria-busy={state === "loading" || undefined}
          >
            <section className="mk-side">
              <h1 ref={heading} tabIndex={-1} className="pk-tt mk-head" aria-label={view.heading} data-low={linesTouch(view.rows) || undefined}>
                <Lettering key={view.heading} rows={view.rows} />
              </h1>
              {(note || view.aside) && (
                <div className="mk-leave">
                  <p>{note && <><b>{note.bold}</b><Phrases text={note.rest} /></>}</p>
                  {view.aside && <Way way={view.aside} className="pk-b2" href={hrefs[view.aside.does]} onPress={press} />}
                </div>
              )}
              {!bare && (
                <div className="mk-work pk-pp" data-alone={view.steps.length === 0 || undefined}>
                  <ol className="mk-steps">
                    {step === 0 && <Strip view={view} mark={<Mark step={1} is={state === "failed" ? "failed" : "now"} />} />}
                    {view.steps.map(({ text, is }, index) => (is === "now" || is === "failed"
                      ? <Strip key={text} view={view} mark={<Mark step={index + 1} is={is} />} />
                      : <li key={text} className={is}><Mark step={index + 1} is={is} /><span className="w">{text}{is === "done" && <span className="sr-only"> {STEP_DONE}</span>}</span></li>))}
                  </ol>
                </div>
              )}
              {(buttons || view.links.length > 0) && (
                <div className="mk-more">
                  <div className="mk-more-in">
                    {view.main && (
                      <GoButton
                        icon={ICONS[view.main.does]} aria-disabled={retrying || undefined} data-pressed={retrying || undefined}
                        onClick={() => view.main && press(view.main.does)}
                      >
                        {view.main.text}
                      </GoButton>
                    )}
                    {view.second && <Way way={view.second} className="pk-b2" href={hrefs[view.second.does]} onPress={press} />}
                    {view.links.map((link) => <Way key={link.does} way={link} className="pk-lk" href={hrefs[link.does]} onPress={press} />)}
                  </div>
                </div>
              )}
            </section>
            <PrintScene
              scene={{ ...sceneOf(view), clip: blank ? null : { tile: broken === "gone" || (broken && !online) ? null : clip.tile, words: name } }}
              name={blank ? "" : name}
              inked={bare && state !== "done" ? null : Math.max(0, state === "failed" ? step - 1 : step)}
              plugOut={state === "offline"}
              phone={phone}
              still={still}
              layoutKey={[state, step, note?.bold, note?.rest, view.strip?.presenter].join("|")}
              onBroken={() => setBroken(online ? "gone" : "no net")}
            />
          </div>
        </div>
      </div>
      {asksToStop && view.links.some((link) => link.does === "cancel") && (
        <StopQuestion onKeep={() => setAsksToStop(false)} onStop={() => void stopIt()} />
      )}
      {credits && state === "failed" && (
        <CreditQuestion
          count={credits.count}
          balance={credits.balance}
          onAgree={() => void retry(credits.count.receipt.totalEstimatedCredits)}
          onStock={() => void retry(0, true)}
          onPlans={() => router.push("/pricing")}
          onBack={() => setCredits(null)}
        />
      )}
    </div>
  );
}
