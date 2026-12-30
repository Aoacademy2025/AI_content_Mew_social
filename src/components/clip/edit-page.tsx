"use client";

/** The edit page of the new look (`/clip/<projectId>/edit`). The design is `edit.html` of the approved set 1b. */
import {
  useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState,
  type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode, type RefObject,
} from "react";
import { flushSync } from "react-dom";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { ClipRow } from "@/app/(dashboard)/video-editor/_v2/clip-session-types";
import { createFonts } from "@/components/create/create-font";
import { GrantStrip } from "@/components/create/grant-strip";
import { KitIcon, Lettering, type KitIconName } from "@/components/create/kit";
import { useMedia } from "@/components/create/use-calm";
import { anuphan } from "@/components/layout/poster/poster-font";
import { moveBrollBoundary } from "@/lib/broll-timeline-boundary";
import { cn } from "@/lib/utils";
import { clipHref, detailEditorHref } from "./clip-href";
import type { ClipTool, EditPageProps } from "./clip-props";
import { EditRows, FrameDots, VoiceNote, keepWriting, type RowActs } from "./edit-row";
import { SaveSign } from "./edit-save-sign";
import { useDetailedEdits } from "./use-detailed-edits";
import { useUnplacedAiPicture } from "./use-unplaced-ai-picture";
import { useLostPictures, useOrderedPictures, usePicturesUnderWay } from "./use-row-picture";
import "./edit.css";

const FRAME = cn("ve-no-padding pk ed", anuphan.variable, createFonts);
/** Below this number the lines share the height, each with its whole picture. */
const FEW = 7;
/** A little into a line: there the clip shows its own picture and not the last one of the line before. */
const INSIDE_MS = 20;
/** With more lines than this, their marks on the way through the clip would run into one another. */
const MOST_MARKS = 40;
/** With less room above the keyboard, the line that is written stands alone. */
const TIGHT_PX = 470;

const clock = (ms: number) => {
  const seconds = Math.floor(ms / 1_000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
};

/** The line that is on screen at this time. -1 without lines. */
function rowAt(rows: readonly ClipRow[], ms: number): number {
  let found = 0;
  while (found < rows.length - 1 && rows[found + 1].startMs <= ms) found += 1;
  return rows.length ? found : -1;
}
const startOf = (row: ClipRow) => row.startMs > 0 ? row.startMs + INSIDE_MS : 0;

// These never change, so nothing goes through them again when the page does.
const TITLE = (
  <div className="ed-let"><h1 className="pk-tt red" aria-label="แก้ได้เลย"><Lettering rows={["แก้ได้เลย"]} /></h1></div>
);
const BACK = (
  <Link className="ed-bk" href="/videos" aria-label="กลับไปคลิปของฉัน"><KitIcon name="back" /></Link>
);
const RED_FRAME = <div className="ed-win" aria-hidden="true"><i><FrameDots /></i></div>;
const UNDO = <><KitIcon name="undo" /><span>ย้อนกลับ</span></>;
const Opening = ({ wordsFirst }: { wordsFirst: boolean }) => (
  <p className="ed-wait" role="status">
    <b><i className="ed-dot" />กำลังเปิดคลิป</b>
    {wordsFirst && <span>แก้ข้อความไปก่อนได้</span>}
  </p>
);

/** Before the hooks have anything. With rows, `EditPage` itself shows its loading state: they can be changed already. */
export function EditOpening() {
  return (
    <div className={FRAME} data-clip-page="edit" data-clip-state="loading">
      <div className="ed-stage loading">
        <div className="ed-box">
          {BACK}
          <div className="ed-hd">{TITLE}</div>
          {RED_FRAME}
          <div className="ed-clp"><div className="ed-scr"><Opening wordsFirst={false} /></div></div>
        </div>
      </div>
    </div>
  );
}

/** Only the last file is left, the clip is gone, or it did not load: the clip's own page says which. */
function ToClipPage({ projectId }: { projectId: string }) {
  const router = useRouter();
  useEffect(() => { router.replace(clipHref(projectId)); }, [projectId, router]);
  return <EditOpening />;
}

type Props = EditPageProps & {
  /** The clip is as it was before the agent. Without it the session is only read again. */
  onWentBack?: () => void;
};

export function EditPage(props: Props) {
  const { status, rows, projectId } = props.session;
  if (status === "file_only" || status === "gone" || status === "not_found" || (status === "load_failed" && !rows.length)) {
    return <ToClipPage projectId={projectId} />;
  }
  if (status === "loading" && !rows.length) return <EditOpening />;
  return <Editing {...props} />;
}

// ── Where the lines stand ──────────────────────────────────────────────────

const linesOf = (box: Element) => [...box.querySelectorAll<HTMLElement>("[data-row]")];
const isOpen = (line: Element) => line.getAttribute("aria-current") === "true";
/** From the top of all that is scrolled. The open line has air above and below it. */
function placeIn(box: HTMLElement, line: HTMLElement) {
  const { top, bottom } = line.getBoundingClientRect();
  const from = box.getBoundingClientRect().top - box.scrollTop;
  const style = isOpen(line) ? getComputedStyle(line) : null;
  return {
    top: top - from, bottom: bottom - from,
    above: top - from - (style ? parseFloat(style.marginTop) : 0), below: bottom - from + (style ? parseFloat(style.marginBottom) : 0),
  };
}

/** Computer: the open line in the middle, or as much of it as fits, from its top. */
function centre(sheet: HTMLElement, behavior: ScrollBehavior) {
  const line = sheet.querySelector<HTMLElement>("[aria-current=true]");
  if (!line || sheet.scrollHeight <= sheet.clientHeight + 2) return;
  const { above, below } = placeIn(sheet, line);
  const air = sheet.clientHeight - (below - above);
  sheet.scrollTo({ top: above - Math.max(0, air / 2), behavior });
}

/** Computer: which end of the list still hides lines. */
function ends(sheet: HTMLElement) {
  sheet.toggleAttribute("data-up", sheet.scrollTop > 4);
  sheet.toggleAttribute("data-dn", sheet.scrollTop + sheet.clientHeight < sheet.scrollHeight - 6);
}

/** Phone: the list begins at a whole line, the open one if there are enough lines below it. */
function seat(list: HTMLElement, behavior: ScrollBehavior) {
  const lines = linesOf(list);
  const open = lines.findIndex(isOpen);
  if (open < 0) return;
  const height = list.clientHeight;
  const end = placeIn(list, lines[lines.length - 1]).below;
  let last = lines.length - 1;
  while (last > 0 && end - placeIn(list, lines[last - 1]).above <= height) last -= 1;
  const from = placeIn(list, lines[last]).above;
  list.querySelector("ol")!.style.paddingBottom = `${Math.max(0, height - (end - from))}px`;
  const first = Math.min(open, last);
  // The notes stand above the first line. They stay in view when the open line does too.
  const top = first === 0 && placeIn(list, lines[open]).bottom <= height ? 0 : placeIn(list, lines[first]).above;
  list.scrollTo({ top, behavior });
}

/** Phone: a line that is only seen in part is not shown. A word in the air it leaves says how many are still below. */
function cut(list: HTMLElement, more: HTMLElement, quiet: boolean) {
  const lines = linesOf(list);
  if (!lines.length) return;
  const from = list.scrollTop;
  const end = from + list.clientHeight;
  const isWhole = (line: HTMLElement, to: number) => { const { top, bottom } = placeIn(list, line); return top >= from - 2 && bottom <= to + 1; };
  // Below the notes there may be room for one line only: then it stands there and not the word.
  const room = quiet || placeIn(list, lines[lines.length - 1]).bottom <= end + 1 || !lines.some((line) => isWhole(line, end - 50)) ? end : end - 50;
  let low = from;
  let left = 0;
  const parts: HTMLElement[] = [];
  for (const line of lines) {
    const { top, bottom, below } = placeIn(list, line);
    if (!isOpen(line) && ((top < from - 2 && bottom > from + 1) || (bottom > room + 1 && top < end))) parts.push(line);
    if (bottom > room + 1 && !isOpen(line)) left += 1;
    // The open line is there also when it does not fit. Nothing is written over it.
    else if (top < end) low = Math.max(low, below);
  }
  for (const line of parts) line.setAttribute("data-cut", "");
  more.hidden = quiet || !left || end - low < 44;
  more.firstElementChild!.textContent = `อีก ${left} ประโยค`;
}
function whole(list: HTMLElement, more: HTMLElement) {
  for (const line of list.querySelectorAll("[data-cut]")) line.removeAttribute("data-cut");
  more.hidden = true;
}

/** Phone: what is left above the keyboard, as the browser says it. Set only while somebody writes. */
function useRoomAboveKeyboard(root: RefObject<HTMLElement | null>, stage: RefObject<HTMLElement | null>, writing: boolean) {
  useLayoutEffect(() => {
    const view = window.visualViewport;
    const page = root.current;
    const inside = stage.current;
    if (!writing || !view || !page || !inside) return;
    const fit = () => {
      // Pinched larger by hand: that is no keyboard.
      if (view.scale > 1.01) return;
      page.style.setProperty("--ed-vh", `${view.height}px`);
      page.style.setProperty("--ed-vt", `${view.offsetTop}px`);
      inside.toggleAttribute("data-tight", view.height < TIGHT_PX);
      inside.toggleAttribute("data-kb", window.innerHeight - view.height > 120);
    };
    fit();
    view.addEventListener("resize", fit);
    view.addEventListener("scroll", fit);
    return () => {
      view.removeEventListener("resize", fit);
      view.removeEventListener("scroll", fit);
      page.style.removeProperty("--ed-vh");
      page.style.removeProperty("--ed-vt");
      inside.removeAttribute("data-tight");
      inside.removeAttribute("data-kb");
    };
  }, [root, stage, writing]);
}

// ── The page ───────────────────────────────────────────────────────────────

type ToolName = "subtitle" | "headline" | "logo" | "music";
type Shown = { name: ToolName; icon: KitIconName; label: string; now: string; panel: () => ReactNode };

function shownTool<Props extends object>(name: ToolName, icon: KitIconName, label: string, { Panel, now }: ClipTool<Props>, props: Props): Shown {
  return { name, icon, label, now: now(props), panel: () => <Panel {...props} /> };
}

function Editing({ session, history, file, surface, startMs, parts, onWentBack = session.reload }: Props) {
  const { Player, Name, FileStatus, OfferStrip, PicturePicker, TimingStrip, AiChanges, AiTag, agentRows } = parts;
  const { projectId, status, rows, windows, durationMs, player, rights, agentChanges, draftRevision, baseJobId } = session;
  const { videoRef, previewVideoUrl, timeMs, playing } = player;
  const { edits } = history;
  const router = useRouter();
  const phone = useMedia("(max-width: 760px)");
  const calm = useMedia("(prefers-reduced-motion: reduce)");

  const root = useRef<HTMLDivElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const column = useRef<HTMLDivElement>(null);
  const sheet = useRef<HTMLDivElement>(null);
  const more = useRef<HTMLButtonElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const lamp = useRef<HTMLElement>(null);

  /** The line whose words have the cursor. */
  const [typing, setTyping] = useState<number | null>(null);
  const [tool, setTool] = useState<ToolName | null>(null);
  /** The line whose pictures are open. */
  const [picking, setPicking] = useState<number | null>(null);
  const [timing, setTiming] = useState(false);
  /** `session.changes` when the clip turned out to be changed elsewhere. Said until the person changes something here. */
  const [elsewhere, setElsewhere] = useState<number | null>(null);
  /** The words of a tool have the cursor. */
  const [toolWriting, setToolWriting] = useState(false);

  const opening = status === "loading" || !previewVideoUrl;
  /** Everything but the words waits: it is being opened, or its pictures are being put in. */
  const frozen = status !== "ready" || session.puttingPicturesIn;
  const underWay = usePicturesUnderWay(projectId);
  const ordered = useOrderedPictures(session.accountId, projectId, windows);
  const lost = useLostPictures(projectId);
  const unplacedAi = useUnplacedAiPicture(session);
  /** A picture has come that is not in the clip yet, so it is not saved either. */
  const pictureWaits = windows.some(({ index }) => underWay.get(index)?.waits);

  // ── The clip and its time ────────────────────────────────────────────────

  /** Where the clip stands. Another film (with new pictures in it) goes on from here. */
  const place = useRef(0);
  /** The film whose time counts. A new one says 0 before it is wound to its place. */
  const [film, setFilm] = useState(previewVideoUrl);
  /** Stops at the end of the line that was pressed. */
  const until = useRef<number | null>(null);
  const [held, setHeld] = useState<number | null>(null);
  /** `place`, told again with every line: what counts while another film is not wound yet. */
  const [stood, setStood] = useState(0);
  const timed = rowAt(rows, film === previewVideoUrl ? timeMs : stood);
  const present = Math.min(typing ?? held ?? timed, rows.length - 1);
  const now = rows[present] as ClipRow | undefined;

  const pause = () => { until.current = null; videoRef.current?.pause(); };
  const play = (stopAt: number | null) => { until.current = stopAt; void videoRef.current?.play().catch(() => {}); };
  const seek = (ms: number) => {
    const to = Math.max(0, Math.min(ms, durationMs ? durationMs - 50 : ms));
    place.current = to;
    setStood(to);
    setFilm(previewVideoUrl);
    player.setTimeMs(to);
    if (videoRef.current) videoRef.current.currentTime = to / 1_000;
  };

  const begun = useRef(false);
  useLayoutEffect(() => {
    if (begun.current) return;
    begun.current = true;
    const row = startMs === null ? undefined : rows[rowAt(rows, startMs)];
    if (row && row.index > 0) seek(startOf(row));
  });

  const { setTimeMs, setPlaying } = player;
  const tell = useRef({ setTimeMs, setPlaying });
  useLayoutEffect(() => { tell.current = { setTimeMs, setPlaying }; });
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    const wind = () => {
      if (Math.abs(video.currentTime * 1_000 - place.current) > 30) video.currentTime = place.current / 1_000;
      // Another film stops without saying so, and has said 0 already.
      tell.current.setPlaying(!video.paused);
      tell.current.setTimeMs(place.current);
      setFilm(previewVideoUrl);
    };
    const again = () => { place.current = 0; setStood(0); video.currentTime = 0; };
    if (video.readyState > 0) wind();
    video.addEventListener("loadedmetadata", wind);
    video.addEventListener("ended", again);
    return () => { video.removeEventListener("loadedmetadata", wind); video.removeEventListener("ended", again); };
  }, [previewVideoUrl, videoRef]);

  const share = (ms: number) => `${durationMs ? Math.min(100, ms / durationMs * 100) : 0}%`;
  /** Where the lines begin, on the way through the clip. */
  const starts = rows.map((row) => row.startMs).join();
  const marks = useMemo(() => {
    const all = starts.split(",").map(Number).filter((ms) => ms > 0);
    return durationMs && all.length <= MOST_MARKS ? all.map((ms) => <b key={ms} style={{ left: `${ms / durationMs * 100}%` }} />) : null;
  }, [starts, durationMs]);
  /** While it plays, the lamp moves with every picture. The page is told only when another line begins. */
  const tick = () => {
    const video = videoRef.current;
    if (!video || film !== previewVideoUrl) return;
    const ms = video.currentTime * 1_000;
    if (until.current !== null && ms >= until.current - 60) pause();
    place.current = ms;
    if (lamp.current) {
      lamp.current.style.left = share(ms);
      lamp.current.parentElement?.style.setProperty("--ed-progress", share(ms));
    }
    if (rowAt(rows, ms) === timed) return;
    setStood(ms);
    player.setTimeMs(ms);
  };

  // ── What is pressed ──────────────────────────────────────────────────────

  const focusIn = (selector: string) => stage.current?.querySelector<HTMLElement>(selector)?.focus({ preventScroll: true });
  const write = (index: number) => {
    // In the same press, or a phone does not open its keyboard, and closes one that is open.
    flushSync(() => { pause(); setTool(null); setPicking(null); setTyping(index); seek(startOf(rows[index])); });
    const words = field.current;
    words?.focus({ preventScroll: true });
    words?.setSelectionRange(words.value.length, words.value.length);
  };
  const close = () => {
    if (typing !== null) return field.current?.blur();
    const from = picking !== null ? "[data-swap]" : `[data-tool=${tool}]`;
    flushSync(() => { setPicking(null); setTool(null); });
    focusIn(from);
  };
  const press = {
    jump: (index: number, byKeyboard: boolean) => {
      const row = rows[index];
      if (!row) return;
      if (phone && typing !== null) return write(index);
      flushSync(() => { setTyping(null); setPicking(null); seek(startOf(row)); });
      if (byKeyboard) focusIn("[data-pen]");
      if (!opening && !calm) play(row.endMs);
    },
    type: (index: number, text: string) => edits.setRowText(index, text),
    typing: (index: number, on: boolean) => {
      if (!on) return setTyping((before) => before === index ? null : before);
      pause();
      setTool(null);
      setPicking(null);
      setTyping(index);
    },
    pictures: (index: number) => {
      pause();
      setTool(null);
      setPicking((before) => before === index ? null : index);
    },
  } satisfies RowActs;
  const openTool = (name: ToolName) => {
    if (tool === name) return setTool(null);
    setPicking(null);
    setTool(name);
    // A headline that is over at this time cannot be judged.
    const { enabled, startMs = 0, durationMs: lasts, wholeClip } = session.headline;
    if (name === "headline" && enabled && !wholeClip && (timeMs < startMs || timeMs > startMs + lasts)) { pause(); seek(startMs); }
  };

  const latest = useRef({ press, tick, pictureWaits });
  useLayoutEffect(() => { latest.current = { press, tick, pictureWaits }; });
  const jump = useCallback<RowActs["jump"]>((index, byKeyboard) => latest.current.press.jump(index, byKeyboard), []);
  const type = useCallback<RowActs["type"]>((index, text) => latest.current.press.type(index, text), []);
  const typingOn = useCallback<RowActs["typing"]>((index, on) => latest.current.press.typing(index, on), []);
  const pictures = useCallback<RowActs["pictures"]>((index) => latest.current.press.pictures(index), []);
  const acts = useMemo<RowActs>(() => ({ jump, type, typing: typingOn, pictures }), [jump, type, typingOn, pictures]);

  useEffect(() => {
    if (!playing) return;
    let frame = requestAnimationFrame(function run() {
      latest.current.tick();
      frame = requestAnimationFrame(run);
    });
    return () => cancelAnimationFrame(frame);
  }, [playing]);

  const drag = useRef<{ x: number; frame: number; wasPlaying: boolean } | null>(null);
  const timeOf = (track: HTMLElement, x: number) => {
    const { left, width } = track.getBoundingClientRect();
    return Math.max(0, Math.min(1, (x - left) / width)) * durationMs;
  };
  const track = {
    onPointerDown: (event: PointerEvent<HTMLElement>) => {
      if (event.button || opening) return;
      event.currentTarget.setPointerCapture(event.pointerId);
      drag.current = { x: event.clientX, frame: 0, wasPlaying: playing };
      pause();
      setHeld(present);
      setPicking(null);
      seek(timeOf(event.currentTarget, event.clientX));
    },
    onPointerMove: (event: PointerEvent<HTMLElement>) => {
      const pulled = drag.current;
      if (!pulled) return;
      pulled.x = event.clientX;
      const line = event.currentTarget;
      if (!pulled.frame) pulled.frame = requestAnimationFrame(() => { pulled.frame = 0; if (drag.current) seek(timeOf(line, pulled.x)); });
    },
    onPointerUp: (event: PointerEvent<HTMLElement>) => letGo(event),
    onPointerCancel: (event: PointerEvent<HTMLElement>) => letGo(event),
    onKeyDown: (event: KeyboardEvent<HTMLElement>) => {
      const step = { ArrowRight: 1_000, ArrowUp: 1_000, ArrowLeft: -1_000, ArrowDown: -1_000 }[event.key];
      const to = event.key === "Home" ? 0 : event.key === "End" ? durationMs : step && timeMs + step;
      if (to === undefined || opening) return;
      event.preventDefault();
      until.current = null;
      seek(to);
    },
  };
  function letGo(event: PointerEvent<HTMLElement>) {
    const pulled = drag.current;
    if (!pulled) return;
    drag.current = null;
    cancelAnimationFrame(pulled.frame);
    if (event.type === "pointerup") seek(timeOf(event.currentTarget, event.clientX));
    setHeld(null);
    if (pulled.wasPlaying) play(null);
  }

  const toggle = () => {
    if (opening) return;
    if (playing) return pause();
    if (timeMs > durationMs - 200) seek(0);
    play(null);
  };
  const sound = () => {
    const silent = player.previewMuted;
    player.togglePreviewMute();
    if (silent && !playing) play(null);
  };
  const leaving = useRef(false);
  const toDetails = async () => {
    if (leaving.current) return;
    leaving.current = true;
    const saved = await session.saveNow();
    leaving.current = false;
    // Not saved: the sign says so, and the page stays.
    if (saved && !latest.current.pictureWaits) router.push(detailEditorHref(projectId));
  };

  // ── What is shown ────────────────────────────────────────────────────────

  const marked = useMemo(() => agentRows(agentChanges, rows), [agentChanges, agentRows, rows]);
  const window_ = now && now.windowIndex !== null ? windows.find((one) => one.index === now.windowIndex) : undefined;
  const mayChange = rights.pictures && !frozen && baseJobId !== null && window_ !== undefined;
  const choosing = mayChange && now !== undefined && picking === now.index;
  const voiceHref = session.uploaded ? null : `/dashboard?from=${encodeURIComponent(projectId)}`;
  const tools: Shown[] = [
    shownTool("subtitle", "sub", "ซับ", parts.subtitle, { look: session.look, madeLook: session.madeLook, onChange: edits.setLook }),
    shownTool("headline", "head", "พาดหัว", parts.headline, { headline: session.headline, durationMs, onChange: edits.setHeadline }),
    shownTool("logo", "logo", "โลโก้", parts.logo, {
      logo: session.logo, file: session.logoFile, allowed: rights.logo, onUpload: edits.uploadLogo, onChange: edits.setLogo,
    }),
    shownTool("music", "music", "เพลง", parts.music, { music: session.music, allowed: rights.music, onChange: edits.setMusic }),
  ];
  const openPanel = tools.find((one) => one.name === tool);
  const panel = openPanel && (
    <section
      key={`panel-${openPanel.name}`} className="ed-panel" id="ed-panel" aria-label={openPanel.label}
      onFocus={(event) => setToolWriting(event.target.matches("textarea, input[type=text], input:not([type])"))}
      onBlur={() => setToolWriting(false)}
    >
      <fieldset disabled={frozen}>{openPanel.panel()}</fieldset>
    </section>
  );
  const detail = !session.offline && (
    <button type="button" className="ed-a2" onClick={() => void toDetails()}><span>ปรับแบบละเอียด</span></button>
  );
  const few = rows.length > 0 && rows.length < FEW;
  /** An uploaded clip and a clip of one picture have none. */
  const joints = useMemo(() => windows.some(({ index, endMs }) => moveBrollBoundary(windows, index, endMs) !== null), [windows]);
  const strip = joints && timing && !phone;
  const writing = typing !== null;
  /** The strip of the agent says it itself as long as it is there. */
  const saidElsewhere = elsewhere === session.changes && !agentChanges;

  // ── Fitting ──────────────────────────────────────────────────────────────

  useRoomAboveKeyboard(root, stage, phone && (writing || (toolWriting && tool !== null)));

  /** Brings the open line into view and shows whole lines only. */
  const quiet = tool !== null || choosing;
  /** Where the list stood when its lines were last looked at. The page winds it too, and that is told a moment later. */
  const cutAt = useRef(-1);
  const arrange = (behavior: ScrollBehavior, atNotes = false) => {
    const list = column.current;
    const lines = sheet.current;
    const word = more.current;
    if (!list || !lines || !word) return;
    if (!phone) { whole(list, word); lines.querySelector("ol")!.style.paddingBottom = ""; centre(lines, behavior); return ends(lines); }
    whole(list, word);
    cutAt.current = -1;
    if (writing) { list.scrollTop = 0; return; }
    seat(list, behavior);
    if (atNotes) list.scrollTop = 0;
    if (behavior !== "instant") return;
    cut(list, word, quiet);
    cutAt.current = list.scrollTop;
  };
  const settle = useRef(arrange);
  useLayoutEffect(() => { settle.current = arrange; });

  const wasPresent = useRef(-1);
  const waits = useDetailedEdits(session);
  const hasNotes = session.restore !== null || waits !== null;
  useLayoutEffect(() => {
    // The first time and after a change of the page it stands there. From line to line it glides.
    const glides = wasPresent.current !== -1 && wasPresent.current !== present && !calm && !writing;
    wasPresent.current = present;
    settle.current(glides ? "smooth" : "instant");
  }, [present, phone, writing, tool, choosing, strip, calm, few]);

  /** The rest of the page changes its height by itself: what the file has to say, a panel, notes, the keyboard. */
  useLayoutEffect(() => {
    const page = root.current;
    const inside = stage.current;
    const list = column.current;
    const lines = sheet.current;
    const word = more.current;
    if (!page || !inside || !list || !lines || !word) return;
    let height = "";
    let had = Infinity;
    const measure = () => {
      const set = (name: string, node: HTMLElement | null) => { if (node?.offsetHeight) page.style.setProperty(name, `${node.offsetHeight}px`); };
      set("--ed-gb", inside.querySelector(".ed-file"));
      set("--ed-nh", inside.querySelector(".ed-note"));
      const open = inside.querySelector<HTMLElement>(":scope > .ed-panel");
      if (open) {
        const style = getComputedStyle(open);
        const natural = open.firstElementChild!.scrollHeight + parseFloat(style.paddingTop) + parseFloat(style.paddingBottom) + 3;
        page.style.setProperty("--ed-ph", `${Math.min(natural, parseFloat(style.maxHeight) || natural)}px`);
        inside.toggleAttribute("data-full", inside.clientHeight - natural - list.offsetTop - 4 < 100);
      } else {
        inside.removeAttribute("data-full");
      }
    };
    const watch = new ResizeObserver(() => {
      measure();
      // The list itself became higher or lower, or its lines did, or a note came late (the offer).
      const above = inside.querySelector<HTMLElement>(".ed-notes")!;
      const next = [list.clientHeight, lines.scrollHeight, above.offsetHeight].join();
      if (next === height) return;
      height = next;
      const count = above.childElementCount;
      // Phone: a list that begins at a new note, or stood at its notes, stays there.
      settle.current("instant", phone && count > 0 && (count > had || list.scrollTop === 0));
      had = count;
    });
    for (const node of [list, lines, ...inside.querySelectorAll(".ed-file, .ed-note, .ed-notes, .ed-panel > fieldset, ol")]) watch.observe(node);
    measure();
    return () => watch.disconnect();
  }, [phone, tool, session.offline]);

  /** Phone: something new stands above the lines, so the list begins there. */
  const notes = [
    session.restore, waits, saidElsewhere || null, session.subtitleNote, session.expiringGrant, agentChanges, file.handedOver || null,
  ].filter((one) => one !== null).length;
  const hadNotes = useRef(startMs === null || hasNotes ? 0 : notes);
  useLayoutEffect(() => {
    if (phone && notes > hadNotes.current && !writing) column.current?.scrollTo({ top: 0, behavior: "instant" });
    hadNotes.current = notes;
  }, [notes, phone, writing]);

  useEffect(() => {
    const box = phone ? column.current : sheet.current;
    const list = column.current;
    const word = more.current;
    if (!box || !list || !word) return;
    let rest = 0;
    const scrolled = () => {
      if (!phone) return ends(box);
      if (writing || cutAt.current === list.scrollTop) return;
      whole(list, word);
      cutAt.current = -1;
      window.clearTimeout(rest);
      rest = window.setTimeout(() => { cut(list, word, quiet); cutAt.current = list.scrollTop; }, 140);
    };
    box.addEventListener("scroll", scrolled, { passive: true });
    return () => { box.removeEventListener("scroll", scrolled); window.clearTimeout(rest); };
  }, [phone, writing, quiet]);

  const showMore = () => {
    const list = column.current;
    const next = list && linesOf(list).find((line) => !isOpen(line) && placeIn(list, line).bottom > list.scrollTop + list.clientHeight - 49);
    if (next) list.scrollTo({ top: placeIn(list, next).above, behavior: calm ? "instant" : "smooth" });
  };

  /** A long panel of a low tool: as much of it as there is room for. */
  useLayoutEffect(() => {
    if (!tool || phone) return;
    const column = stage.current?.querySelector(".ed-tools");
    const bar = column?.querySelector<HTMLElement>("[aria-expanded=true]");
    if (!column || !bar || column.scrollHeight <= column.clientHeight) return;
    column.scrollTo({ top: bar.offsetTop - 6, behavior: "instant" });
  }, [tool, phone]);

  return (
    <div className={FRAME} ref={root} data-clip-page="edit" data-clip-state={status}>
      <div
        ref={stage}
        className={cn("ed-stage", { typing: writing, po: tool !== null, pick: choosing, few, loading: opening, off: session.offline })}
        style={{ "--n": rows.length, "--time-w": durationMs >= 600_000 ? "170px" : undefined } as CSSProperties}
        onKeyDown={(event) => {
          if (event.key !== "Escape" || event.defaultPrevented || (event.target as Element).closest("dialog")) return;
          if (choosing || tool) close();
        }}
      >
        <div className="ed-box">
          {BACK}
          <div className="ed-hd">
            {TITLE}
            <div className="ed-meta">
              <div className="ed-name"><Name name={session.name} onRename={session.setName} /></div>
              <div className="ed-st">
                <SaveSign save={pictureWaits ? "unsaved" : session.save} />
                <button
                  type="button" className="ed-undo" aria-disabled={!history.canUndo} {...keepWriting}
                  onClick={() => { if (history.canUndo) history.undo(); }}
                >
                  {UNDO}
                </button>
              </div>
            </div>
          </div>

          <div className="ed-col" ref={column}>
            <div className="ed-notes">
              {session.restore && (
                <section className="ed-back" aria-label={session.restore.title}>
                  <p><b>{session.restore.title}</b>{session.restore.description}</p>
                  <div>
                    <button type="button" className="pk-b2" onClick={session.restore.restore}>{session.restore.restoreLabel}</button>
                    <button type="button" className="pk-lk" onClick={session.restore.discard}>{session.restore.discardLabel}</button>
                  </div>
                </section>
              )}
              {waits && (
                <section className="ed-back" aria-label={waits.title}>
                  <p><b>{waits.title}</b>{waits.description}</p>
                  <div>
                    {waits.hasEditor
                      ? <button type="button" className="pk-b2" onClick={() => void toDetails()}>{waits.openLabel}</button>
                      : <button type="button" className="pk-b2" onClick={waits.keep}>{waits.keepLabel}</button>}
                    <button type="button" className="pk-lk" onClick={waits.discard}>{waits.discardLabel}</button>
                  </div>
                </section>
              )}
              {saidElsewhere && <p className="ed-tip" role="alert"><b>คลิปนี้ถูกแก้จากที่อื่น</b> โหลดอันล่าสุดให้แล้ว</p>}
              {session.subtitleNote && <p className="ed-tip">{session.subtitleNote}</p>}
              {unplacedAi && (
                <section className="ed-back ed-lost" aria-label={unplacedAi.words}>
                  <p><b>{unplacedAi.words}</b></p>
                  <div>
                    <button type="button" className="pk-b2" onClick={unplacedAi.save}>บันทึกภาพลงเครื่อง</button>
                    <button type="button" className="pk-lk" onClick={unplacedAi.dismiss}>ไม่ใช้</button>
                  </div>
                </section>
              )}
              {lost.map(({ id, fits, putInto, drop }) => (
                <section key={id} className="ed-back ed-lost" aria-label="ช่องเดิมของภาพไม่อยู่แล้ว">
                  <p><b>ช่องเดิมของภาพไม่อยู่แล้ว</b>เก็บภาพไว้ให้แล้ว</p>
                  <div>
                    {window_ && mayChange && fits(window_.index) && <button type="button" className="pk-b2" onClick={() => putInto(window_.index)}>ใส่ในช่วงนี้</button>}
                    <button type="button" className="pk-lk" onClick={drop}>ปิด</button>
                  </div>
                </section>
              ))}
              {session.expiringGrant && <GrantStrip grant={session.expiringGrant} />}
              {agentChanges && draftRevision !== null && (
                <AiChanges
                  projectId={projectId} draftRevision={draftRevision} changes={agentChanges} rowCount={marked.size}
                  onWentBack={onWentBack} onChangedElsewhere={() => { setElsewhere(session.changes); session.reload(); }}
                />
              )}
              {file.handedOver && <OfferStrip page="edit" />}
            </div>
            <div className="ed-sheet" ref={sheet}>
              <EditRows
                rows={rows} film={previewVideoUrl} marked={marked} underWay={underWay} ordered={ordered} Tag={AiTag} acts={acts}
                open={now ? {
                  index: now.index, typing: writing, pictures: mayChange, voiceHref, field,
                  picker: choosing && window_ && baseJobId !== null ? (
                    <PicturePicker
                      key={window_.index} accountId={session.accountId} projectId={projectId} row={now}
                      window={window_} search={session.pictureSearch} rights={rights} onClose={close}
                    />
                  ) : null,
                } : null}
              />
            </div>
            {strip && (
              <div className="ed-tl" id="ed-timing" inert={frozen}>
                <TimingStrip
                  windows={windows} durationMs={durationMs} timeMs={timeMs}
                  onMove={(...joint) => {
                    pause();
                    const landed = edits.moveJoint(...joint);
                    if (landed !== null) seek(landed + INSIDE_MS);
                    return landed;
                  }}
                />
              </div>
            )}
          </div>
          <button type="button" className="ed-more" ref={more} hidden onClick={showMore}><span /><KitIcon name="chev" /></button>

          {RED_FRAME}
          <div className="ed-clp">
            <div className="ed-scr" onClick={toggle}>
              <Player session={session} autoPlay={false}>{opening && <Opening wordsFirst />}</Player>
            </div>
          </div>
          <div
            className="ed-track"
            style={{ "--ed-progress": share(timeMs) } as CSSProperties}
            {...(opening ? { "aria-hidden": true } : {
              role: "slider", tabIndex: 0, "aria-label": "เลื่อนไปตามคลิป",
              "aria-valuemin": 0, "aria-valuemax": Math.round(durationMs / 1_000), "aria-valuenow": Math.round(timeMs / 1_000), "aria-valuetext": clock(timeMs), ...track,
            })}
          >
            {marks}
            <i className="ed-lamp" ref={lamp} style={{ left: share(timeMs) }} />
          </div>
          <div className="ed-ctl">
            <button type="button" className="ed-play" aria-label={playing ? "หยุด" : "เล่น"} disabled={opening} onClick={toggle}>
              <KitIcon name={playing ? "stop" : "play"} />
            </button>
            <span className="ed-time">{clock(timeMs)} / {clock(Math.round(durationMs / 1_000) * 1_000)}</span>
            <button type="button" className="ed-snd" disabled={opening} onClick={sound}>
              <KitIcon name={player.previewMuted ? "mute" : "snd"} /><b>{player.previewMuted ? "เปิดเสียง" : "ปิดเสียง"}</b>
            </button>
          </div>

          <div className="ed-low">
            {joints && (
              <button type="button" className="ed-a2" aria-expanded={strip} aria-controls="ed-timing" onClick={() => setTiming(!timing)}>
                <KitIcon name="time" /><span>ปรับจังหวะละเอียด</span><KitIcon name="chev" className="ch" />
              </button>
            )}
            {!phone && detail}
          </div>

          <div className="ed-side">
            <div className="ed-tools">
              <h2>ตกแต่งคลิป</h2>
              {tools.flatMap((one) => [
                <button
                  key={one.name} type="button" className="ed-tool" data-tool={one.name}
                  aria-expanded={tool === one.name} aria-controls="ed-panel" onClick={() => openTool(one.name)}
                >
                  <KitIcon name={one.icon} /><span>{one.label}<small>{one.now}</small></span><KitIcon name="x" className="shut" />
                </button>,
                !phone && tool === one.name && panel,
              ])}
              {phone && detail}
            </div>
            <div className="ed-file">
              <FileStatus
                file={file} surface={surface} keepUntil={session.latestFile?.expiresAt ?? null} offline={session.offline} onFixRow={write}
              />
            </div>
          </div>
          {session.offline && <p className="ed-note" role="alert">ที่แก้ไว้อยู่ในเครื่องนี้ บันทึกได้แล้วจะเข้าไปในไฟล์</p>}
        </div>
        {phone && panel}
        {phone && writing && <div className="ed-say"><VoiceNote href={voiceHref} /></div>}
        {phone && (writing || choosing || tool !== null) && (
          <button type="button" className="ed-done" {...keepWriting} onClick={close}><KitIcon name="ok" /><span>เสร็จแล้ว</span></button>
        )}
      </div>
    </div>
  );
}
