"use client";

/** The finished-clip page of the new look (`/clip/<projectId>`). The design is `done.html` of the approved set 1b. */
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type ReactNode, type RefObject } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { ClipPlayback, ClipSession, ClipStatus } from "@/app/(dashboard)/video-editor/_v2/clip-session-types";
import { createFonts } from "@/components/create/create-font";
import { GrantStrip } from "@/components/create/grant-strip";
import { GoButton, KitIcon, Lettering, type KitIconName } from "@/components/create/kit";
import { PrinterMan } from "@/components/create/printer-man";
import type { PrinterMan as PrinterManHandle } from "@/components/create/printer-man-draw";
import { anuphan } from "@/components/layout/poster/poster-font";
import { cn } from "@/lib/utils";
import { clipEditHref, detailEditorHref } from "./clip-href";
import { ClipName } from "./clip-name";
import { ClipPlayer } from "./clip-player";
import { CLIP_STAGES, clipPose, type ClipPoseName, type ClipStageName } from "./clip-poses";
import { clipDay, type ClipFile, type ClipPageProps } from "./clip-props";
import { ClipRowsList, clock } from "./clip-rows-list";
import { Confetti, PaperBurst, useFirstVisit } from "./confetti";
import { useDetailedEdits } from "./use-detailed-edits";
import "./clip.css";

const CREATE_HREF = "/dashboard";
const CLIPS_HREF = "/videos";
const UPLOAD_HREF = "/video-editor";

// ── What the headline says and what the printer does ───────────────────────

type HeadRow = { text: string; k?: number };
type Head = {
  /** The headline in one piece, for readers. */
  say: string;
  rows: HeadRow[];
  /** One line on a phone. Left out: the same rows. */
  phoneRow?: string;
  /** A sentence instead of two words: smaller letters. */
  long?: true;
  pose: ClipPoseName;
};

const LOADING: Head = { say: "กำลังเปิดคลิป", rows: [{ text: "กำลัง" }, { text: "เปิดคลิป", k: 1.1 }], pose: "roll" };
const READY: Head = {
  say: "คลิปพร้อมแล้ว", rows: [{ text: "คลิปพร้อมแล้ว", k: .8 }], phoneRow: "คลิปพร้อมแล้ว", pose: "yay",
};
const MAKING: Head = { say: "กำลังเตรียมไฟล์ให้คุณ", rows: [{ text: "กำลังเตรียม" }, { text: "ไฟล์ให้คุณ", k: 1.08 }], pose: "roll" };
const STARTED: Head = {
  say: "เริ่มดาวน์โหลดแล้ว", rows: [{ text: "เริ่ม", k: 1.24 }, { text: "ดาวน์โหลดแล้ว" }], phoneRow: "เริ่มดาวน์โหลดแล้ว", pose: "got",
};
const FAILED: Head = { say: "ทำไฟล์ไม่ได้ ลองอีกครั้งนะ", rows: [{ text: "ทำไฟล์ไม่ได้", k: 1.08 }, { text: "ลองอีกครั้งนะ" }], pose: "oops" };

/** What the file does with the headline of a clip that is there. */
function fileHead(file: ClipFile, thenMakeFile: boolean): Head {
  if (file.state === "making" || (file.state === "pictures" && thenMakeFile)) return MAKING;
  if (file.state === "started") return STARTED;
  if (file.state === "failed" || file.state === "refused") return FAILED;
  return READY;
}

/** There is no clip to show, and one way on. */
type NoClip = Head & { rest?: string; main: { text: string; icon: KitIconName; does: "reload" | { goes: string } } };
function noClip({ status, uploaded, projectId }: Pick<ClipSession, "status" | "uploaded" | "projectId">): NoClip | null {
  if (status === "gone") {
    const what = uploaded ? "ไฟล์ของคลิปนี้" : "ภาพและไฟล์ของคลิปนี้";
    return {
      say: `${what}หมดเวลาเก็บแล้ว`, rows: [{ text: what }, { text: "หมดเวลาเก็บแล้ว" }], long: true, pose: "oops",
      ...(uploaded
        ? { rest: "อัปโหลดไฟล์เดิมอีกครั้งเพื่อทำใหม่ได้", main: { text: "อัปโหลดอีกครั้ง", icon: "up", does: { goes: UPLOAD_HREF } } }
        : { rest: "สคริปต์ยังอยู่ ทำใหม่ได้", main: { text: "ทำคลิปนี้ใหม่", icon: "again", does: { goes: `${CREATE_HREF}?from=${encodeURIComponent(projectId)}` } } }),
    };
  }
  if (status === "not_found") {
    return { say: "ไม่พบคลิปนี้", rows: [{ text: "ไม่พบ" }, { text: "คลิปนี้", k: 1.1 }], pose: "oops", main: { text: "ไปที่คลิปของฉัน", icon: "clips", does: { goes: CLIPS_HREF } } };
  }
  if (status === "load_failed") {
    return { say: "เปิดคลิปไม่ได้ตอนนี้", rows: [{ text: "เปิดคลิป" }, { text: "ไม่ได้ตอนนี้" }], pose: "oops", main: { text: "ลองอีกครั้ง", icon: "again", does: "reload" } };
  }
  return null;
}

/** A low vowel in the first line, or a high one with a tone mark in the second: the lines need more room. */
const linesTouch = (rows: HeadRow[]) =>
  rows.length > 1 && (/[\u0E38-\u0E3A]/.test(rows[0].text) || /[\u0E31\u0E34-\u0E37][\u0E48-\u0E4B]/.test(rows[1].text));

// ── The stage: the print and the printer ───────────────────────────────────

/** A media query that also answers on the server, with no: the first picture of the page can come from there. */
function useMediaOr(query: string): boolean {
  return useSyncExternalStore(
    (listener) => {
      const list = window.matchMedia(query);
      list.addEventListener("change", listener);
      return () => list.removeEventListener("change", listener);
    },
    () => window.matchMedia(query).matches,
    () => false,
  );
}

/** Where he stands when nothing may move. */
const STILL_AT = 1.1;
const SHUT_FOR = .13;

function Printer({ pose, stage }: { pose: ClipPoseName; stage: ClipStageName }) {
  const still = useMediaOr("(prefers-reduced-motion: reduce)");
  const man = useRef<PrinterManHandle | null>(null);
  const { sw, sh, x, y, s } = CLIP_STAGES[stage];
  useLayoutEffect(() => {
    const paint = (seconds: number) => man.current?.paint(clipPose(pose, seconds, stage));
    if (still) return void paint(STILL_AT);
    let frame = 0;
    let blinks = performance.now() / 1_000 + 2;
    const move = (ms: number) => {
      const seconds = ms / 1_000;
      frame = requestAnimationFrame(move);
      paint(seconds);
      man.current?.blink(seconds > blinks);
      if (seconds > blinks + SHUT_FOR) blinks = seconds + 2 + Math.random() * 3;
    };
    move(performance.now());
    return () => cancelAnimationFrame(frame);
  }, [pose, stage, still]);
  return <PrinterMan className="cl-man" viewBox={`0 0 ${sw} ${sh}`} x={x} y={y} s={s} onReady={(handle) => { man.current = handle; }} />;
}

function Stage({ stage, pose, dots, film, controls }: {
  stage: ClipStageName;
  pose: ClipPoseName;
  dots: boolean;
  /** Null: an empty sheet. */
  film: ReactNode;
  controls: ReactNode;
}) {
  const { sw, sh, px, py, pw, ph, pad } = CLIP_STAGES[stage];
  const sheet = `M0,3 L${pw - 2},0 L${pw},${ph - 3} L3,${ph}Z`;
  const places = { "--sw": sw, "--sh": sh, "--px": px, "--py": py, "--pw": pw, "--ph": ph, "--pad": pad } as CSSProperties;
  return (
    <div className="cl-stage" style={places}>
      {dots && <Confetti phone={stage !== "wide"} />}
      <div className="cl-poster">
        <svg className="cl-sheet" viewBox={`0 0 ${pw} ${ph}`} preserveAspectRatio="none" aria-hidden="true">
          <path d={sheet} fill="#0b0b0b" transform="translate(-7 9)" />
          <path d={sheet} fill="#fff8ee" />
        </svg>
        <div className="cl-pic">{film ?? <div className="cl-empty" />}</div>
        {controls && <div className="cl-ctl">{controls}</div>}
      </div>
      {dots && film && pose === "yay" && <PaperBurst phone={stage !== "wide"} />}
      <Printer pose={pose} stage={stage} />
    </div>
  );
}

// ── What plays the clip ────────────────────────────────────────────────────

/** Tells the place in the clip with each picture while it plays, without drawing the page again. */
function useMoments({ videoRef, playing, timeMs }: ClipPlayback, durationMs: number, tell: (seconds: number, length: number) => void) {
  const latest = useRef(tell);
  useEffect(() => { latest.current = tell; });
  useEffect(() => {
    const video = videoRef.current;
    let frame = 0;
    const now = () => latest.current(video ? video.currentTime : timeMs / 1_000, video && Number.isFinite(video.duration) ? video.duration : durationMs / 1_000);
    const run = () => { now(); frame = requestAnimationFrame(run); };
    if (playing) run();
    else now();
    video?.addEventListener("durationchange", now);
    return () => {
      cancelAnimationFrame(frame);
      video?.removeEventListener("durationchange", now);
    };
  }, [videoRef, playing, timeMs, durationMs]);
}

/** Leads the clip to this place. The page knows it at once, not only when the film got there. */
function windTo({ videoRef, setTimeMs }: ClipPlayback, seconds: number) {
  const video = videoRef.current;
  if (video) video.currentTime = seconds;
  setTimeMs(seconds * 1_000);
}

const spoken = (seconds: number, length: number) => `${clock(seconds)} / ${clock(Math.round(length))}`;

function TimeBar({ player, durationMs }: { player: ClipPlayback; durationMs: number }) {
  const bar = useRef<HTMLInputElement>(null);
  const show = (seconds: number, length: number) => {
    if (!bar.current) return;
    const part = length ? Math.min(1, seconds / length) : 0;
    bar.current.value = String(Math.round(part * 1_000));
    bar.current.style.setProperty("--p", `${part * 100}%`);
    bar.current.setAttribute("aria-valuetext", spoken(seconds, length));
  };
  useMoments(player, durationMs, show);
  return (
    <input
      ref={bar} className="cl-bar" type="range" min={0} max={1_000} step={1} defaultValue={0} aria-label="เลื่อนดูในคลิป"
      onChange={(event) => {
        const video = player.videoRef.current;
        const length = video && Number.isFinite(video.duration) ? video.duration : durationMs / 1_000;
        const seconds = Number(event.target.value) / 1_000 * length;
        windTo(player, seconds);
        show(seconds, length);
      }}
    />
  );
}

function PlayTime({ player, durationMs }: { player: ClipPlayback; durationMs: number }) {
  const time = useRef<HTMLSpanElement>(null);
  useMoments(player, durationMs, (seconds, length) => {
    const words = spoken(seconds, length);
    if (time.current && time.current.textContent !== words) time.current.textContent = words;
  });
  return <span ref={time} className="cl-time" />;
}

// ── The page around it ─────────────────────────────────────────────────────

/** The shadow of a button and some air, between it and the menu at the bottom of a phone. */
const UNDER_MAIN = 20;
const UNDER_OTHERS = 14;
/** The other buttons are on the first screen too, as long as the scene keeps this height. */
const SCENE_KEEPS = 270;
const PARTS = ".cl-head, .cl-track, .cl-nr, .cl-say, .cl-file, .cl-act, .cl-keep, .cl-row, .cl-offer, .cl-words";
/** The buttons under the main one: the page's own row, or after a download the one of the file. */
const ROW = ".cl-row, .cf-two";
/** In the order in which they stand on a phone under the main button. */
const FOLDS = [".cf-two", ".cf-links", ".cl-keep", ".cl-row", ".cl-offer", ".cl-words"];

/**
 * On a phone the scene gets what the words and the buttons leave of the first screen (`--rest`): all buttons, or the main
 * one where that is too little. No other part is cut by the menu at the bottom: it stands above it whole or begins under it.
 */
function useFirstScreen(view: RefObject<HTMLDivElement | null>, phone: boolean, layoutKey: string) {
  useLayoutEffect(() => {
    const box = view.current;
    const wrap = box?.querySelector<HTMLElement>(".cl-wrap");
    const stage = wrap?.querySelector<HTMLElement>(".cl-stage");
    if (!phone || !box || !wrap || !stage) return;
    // Looked up each time: what stands under the file comes and goes with the net and with what the phone can share.
    const unfold = () => {
      const folds = FOLDS.flatMap((selector) => [...wrap.querySelectorAll<HTMLElement>(selector)]);
      folds.forEach((part) => { part.style.marginTop = ""; });
      return folds;
    };
    const fit = () => {
      const folds = unfold();
      const top = wrap.getBoundingClientRect().top;
      const line = box.clientHeight - parseFloat(getComputedStyle(wrap.parentElement!).paddingBottom);
      const scene = stage.getBoundingClientRect();
      const restTo = (part: Element | null, under = 0) => {
        if (!part) return Infinity;
        const { top: up, bottom } = part.getBoundingClientRect();
        return bottom - top - (up >= scene.bottom - 1 ? scene.height : 0) + under;
      };
      const all = restTo(wrap.querySelector(ROW), UNDER_OTHERS);
      const main = restTo(wrap.querySelector(".cl-file .pk-go, .cl-act .pk-go"), UNDER_MAIN);
      const words = restTo(wrap.querySelector(".cl-file:has(> *)") ?? wrap.querySelector(".cl-nr") ?? wrap.querySelector(".cl-head"));
      const rest = line - all >= SCENE_KEEPS ? all : Number.isFinite(main) ? main : words;
      wrap.style.setProperty("--rest", `${Math.ceil(rest)}px`);
      for (const part of folds) {
        const { top: up, bottom, height } = part.getBoundingClientRect();
        if (!height || up - top >= line || bottom - top + 8 <= line) continue;
        part.style.marginTop = `${parseFloat(getComputedStyle(part).marginTop) + line - (up - top) + 8}px`;
      }
    };
    fit();
    // Not at once: a push inside `.cl-file` changes a height that is being watched here.
    let frame = 0;
    const observer = new ResizeObserver(() => { cancelAnimationFrame(frame); frame = requestAnimationFrame(fit); });
    for (const node of [box, ...wrap.querySelectorAll(PARTS)]) observer.observe(node);
    let gone = false;
    // The letters of the design come after the first picture and are wider or higher than those before them.
    void document.fonts?.ready.then(() => { if (!gone) fit(); });
    return () => {
      gone = true;
      observer.disconnect();
      cancelAnimationFrame(frame);
      wrap.style.removeProperty("--rest");
      unfold();
    };
  }, [view, phone, layoutKey]);
}

function Frame({ state, head, phone, strips, track, name, children, film, controls, dots = false }: {
  state: ClipStatus;
  head: Head;
  phone: boolean;
  /** Above the page, over its whole width. */
  strips?: ReactNode;
  /** The time bar of a phone, under the clip. */
  track?: ReactNode;
  name?: ReactNode;
  children?: ReactNode;
  film?: ReactNode;
  controls?: ReactNode;
  dots?: boolean;
}) {
  const short = useMediaOr("(max-width: 760px) and (max-height: 759px)");
  const page = useRef<HTMLDivElement>(null);
  const view = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  /** The part of this page that has the focus. */
  const focused = useRef<Element | null>(null);

  // Said when the page opens and when the clip itself becomes another matter. What the file does its own part tells.
  const [opened, setOpened] = useState({ state, say: head.say });
  if (opened.state !== state) setOpened({ state, say: head.say });

  const rows = phone && head.phoneRow ? [{ text: head.phoneRow }] : head.rows;
  const stage: ClipStageName = !phone ? "wide" : short && film && (head.pose === "roll" || head === FAILED) ? "low" : "phone";
  useFirstScreen(view, phone, [state, head.say, stage, Boolean(film), Boolean(name)].join("|"));

  // What had the focus is gone with the state it belonged to: go on at the new main button, not at the top of the site.
  useLayoutEffect(() => {
    if (!focused.current || focused.current.isConnected || (document.activeElement && document.activeElement !== document.body)) return;
    focused.current = null;
    (page.current?.querySelector<HTMLElement>(".pk-go") ?? heading.current)?.focus({ preventScroll: true });
  });

  return (
    <div
      ref={page} className={cn("ve-no-padding pk cl", anuphan.variable, createFonts)} data-clip-page="finished" data-clip-state={state}
      onFocus={(event) => { focused.current = event.target; }}
      // When the whole window loses the focus, the page keeps its own.
      onBlur={(event) => { if (document.activeElement !== event.target) focused.current = null; }}
    >
      <p className="sr-only" role="status">{opened.say}</p>
      {strips}
      <div className="cl-view" ref={view}>
        <div className="cl-page">
          <div className="cl-ground" aria-hidden="true"><i /></div>
          <div className="cl-wrap" data-stage={stage} data-bare={!film || undefined} aria-busy={state === "loading" || undefined}>
            <section className="cl-side">
              <h1
                ref={heading} tabIndex={-1} className="pk-tt cl-head" aria-label={head.say}
                data-two={rows.length > 1 || undefined} data-long={head.long} data-low={linesTouch(rows) || undefined}
              >
                <Lettering key={head.say} rows={rows} />
              </h1>
              {track && <div className="cl-track">{track}</div>}
              {name && <div className="cl-nr">{name}</div>}
              {children}
            </section>
            <Stage stage={stage} pose={head.pose} dots={dots} film={film} controls={controls} />
          </div>
        </div>
      </div>
    </div>
  );
}

export const usePhone = () => useMediaOr("(max-width: 760px)");

function WayOn({ main, onReload }: { main: NoClip["main"]; onReload: () => void }) {
  const router = useRouter();
  return (
    <div className="cl-act">
      <GoButton icon={main.icon} onClick={() => { if (main.does === "reload") onReload(); else router.push(main.does.goes); }}>{main.text}</GoButton>
    </div>
  );
}

/** Without a clip behind it: while the address decides which page it is, and when that ends with nothing to open. */
export function ClipOpening({ status = "loading", onReload = () => {} }: { status?: "loading" | "not_found" | "load_failed"; onReload?: () => void }) {
  const none = noClip({ status, uploaded: false, projectId: "" });
  return <Frame state={status} head={none ?? LOADING} phone={usePhone()}>{none && <WayOn main={none.main} onReload={onReload} />}</Frame>;
}

// ── The page ───────────────────────────────────────────────────────────────

function RestoreStrip({ restore }: { restore: NonNullable<ClipSession["restore"]> }) {
  return (
    <div className="cl-strip">
      <p><b>{restore.title}</b> <span>{restore.description}</span></p>
      <div>
        <button type="button" className="pk-lk" onClick={restore.restore}>{restore.restoreLabel}</button>
        <button type="button" className="pk-lk" onClick={restore.discard}>{restore.discardLabel}</button>
      </div>
    </div>
  );
}

function DetailedStrip({ waits, projectId }: { waits: NonNullable<ReturnType<typeof useDetailedEdits>>; projectId: string }) {
  return (
    <div className="cl-strip">
      <p><b>{waits.title}</b> <span>{waits.description}</span></p>
      <div>
        {waits.hasEditor
          ? <Link className="pk-lk" href={detailEditorHref(projectId)}>{waits.openLabel}</Link>
          : <button type="button" className="pk-lk" onClick={waits.keep}>{waits.keepLabel}</button>}
        <button type="button" className="pk-lk" onClick={waits.discard}>{waits.discardLabel}</button>
      </div>
    </div>
  );
}

export function ClipPage({ session, file, surface, parts: { FileStatus, OfferStrip } }: ClipPageProps) {
  const router = useRouter();
  const phone = usePhone();
  const { status, projectId, player, durationMs, rows, latestFile } = session;
  const there = status === "ready" || status === "file_only";
  const first = useFirstVisit({ accountId: session.accountId, projectId, ready: status === "ready" });
  const waits = useDetailedEdits(session);

  const strips = (
    <>
      {session.expiringGrant && <GrantStrip grant={session.expiringGrant} />}
      {session.restore && <RestoreStrip restore={session.restore} />}
      {waits && <DetailedStrip waits={waits} projectId={projectId} />}
    </>
  );
  const nameField = <ClipName name={session.name} onRename={session.setName} />;

  if (!there) {
    const none = noClip(session);
    if (!none) return <Frame state={status} head={LOADING} phone={phone} strips={strips} />;
    return (
      <Frame state={status} head={none} phone={phone} strips={strips} name={session.name && nameField}>
        {none.rest && <p className="cl-say">{none.rest}</p>}
        <WayOn main={none.main} onReload={session.reload} />
      </Frame>
    );
  }

  // ── Playing ──────────────────────────────────────────────────────────────

  const { videoRef, playing, previewMuted } = player;
  const play = () => void videoRef.current?.play().catch(() => {});
  const flip = () => { if (videoRef.current?.paused) play(); else videoRef.current?.pause(); };
  const playFrom = (ms: number) => {
    windTo(player, ms / 1_000);
    if (previewMuted) player.togglePreviewMute();
    play();
  };
  const film = player.previewVideoUrl && (
    <ClipPlayer session={session} autoPlay>
      {/* A press on the picture does what the button beside it does. */}
      <div className="cl-tap" aria-hidden="true" onClick={flip}>
        {!playing && <span className="cl-big"><svg viewBox="0 0 24 24"><path d="M6 3.500L20.500 12 6 20.500z" stroke="#0b0b0b" strokeWidth="2.4" strokeLinejoin="round" /></svg></span>}
      </div>
      <button type="button" className="cl-snd" data-on={!previewMuted || undefined} onClick={() => { if (previewMuted) playFrom(0); else player.togglePreviewMute(); }}>
        <KitIcon name={previewMuted ? "mute" : "snd"} /><span>{previewMuted ? "เปิดเสียง" : "ปิดเสียง"}</span>
      </button>
    </ClipPlayer>
  );
  const bar = <TimeBar player={player} durationMs={durationMs} />;
  const time = <PlayTime player={player} durationMs={durationMs} />;

  // ── What can be done with it ─────────────────────────────────────────────

  const head = fileHead(file, session.thenMakeFile);
  const busy = head === MAKING;
  const fileOnly = status === "file_only";
  const started = file.state === "started";
  const edit = !fileOnly && file.state !== "empty_row" && (
    <Link className="pk-b2" href={clipEditHref(projectId)}><KitIcon name="pen" />แก้คลิป</Link>
  );
  return (
    <Frame
      state={status} head={head} phone={phone} strips={strips} film={film || null} dots={first && !busy && head !== FAILED}
      track={film && phone && bar}
      name={<>{nameField}{film && phone && time}</>}
      controls={film && (
        <>
          <button type="button" className="cl-pl" aria-label={playing ? "หยุดชั่วคราว" : "เล่นคลิป"} onClick={flip}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d={playing ? "M5 3.500h5v17H5zM14 3.500h5v17h-5z" : "M7 3.500L21 12 7 20.500z"} /></svg>
          </button>
          {!phone && <>{bar}{time}</>}
        </>
      )}
    >
      <div className="cl-file">
        {/* After a download the main button is the next clip, and "แก้คลิป" stands beside the second download. */}
        <FileStatus
          file={file} surface={surface} offline={session.offline}
          keepUntil={!fileOnly && session.media?.status === "available" ? session.media.expiresAt : null}
          onFixRow={(rowIndex) => router.push(clipEditHref(projectId, rows[rowIndex]?.startMs))}
          beside={started && edit}
        />
      </div>
      {fileOnly && (
        <p className="cl-keep">
          <KitIcon name="cal" />
          <span>แก้คลิปนี้ไม่ได้แล้ว{latestFile?.expiresAt && ` ยังโหลดไฟล์ล่าสุดได้ถึง ${clipDay(latestFile.expiresAt)}`}</span>
        </p>
      )}
      {!busy && !started && (
        <div className="cl-row">
          {edit}
          <Link className="pk-lk" href={CREATE_HREF}><KitIcon name="plus" />ทำคลิปถัดไป</Link>
        </div>
      )}
      <div className="cl-offer">{file.handedOver && <OfferStrip page="finished" />}</div>
      {!busy && (session.subtitleNote || rows.length > 0) && (
        <div className="cl-words">
          {session.subtitleNote && <p className="cl-note">{session.subtitleNote}</p>}
          {rows.length > 0 && (
            <ClipRowsList rows={rows} timeMs={player.timeMs} onJump={(startMs) => playFrom(startMs + 20)} editHref={(startMs) => clipEditHref(projectId, startMs)} />
          )}
        </div>
      )}
    </Frame>
  );
}
