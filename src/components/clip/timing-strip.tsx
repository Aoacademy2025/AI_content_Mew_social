"use client";

/**
 * "ปรับจังหวะละเอียด": the pictures of the clip on one strip, and a joint to pull between two of them (`edit.html` of the
 * approved set 1b). Where a joint may go is the editor's own rule; it is told once, when the finger lets go.
 */
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from "react";
import type { ClipWindow } from "@/app/(dashboard)/video-editor/_v2/clip-session-types";
import { moveBrollBoundary } from "@/lib/broll-timeline-boundary";
import type { TimingStripProps } from "./clip-props";
import "./timing.css";

/** What an arrow key moves. */
const STEP_MS = 100;
const STAYS_AFTER_PULL_MS = 1_200;
const STAYS_AFTER_KEY_MS = 1_500;
/** Below this length whole seconds say almost nothing: the tag says tenths. */
const SHORT_CLIP_MS = 10_000;
/** A picture is at least this wide for its height. A wider piece shows it again beside itself. */
const NARROWEST = .58;
const MOST_TILES = 8;

/** The window as it stands after a move. */
function moved(windows: readonly ClipWindow[], left: number, ms: number) {
  const move = moveBrollBoundary(windows, left, ms);
  if (!move) return null;
  const after = windows.map((one) => ({ ...one, ...move.changes.find((change) => change.index === one.index) }));
  return { windows: after, ms: move.boundaryMs };
}

function Piece({ window: shown, tiles, on, style }: { window: ClipWindow; tiles: number; on: boolean; style: CSSProperties }) {
  const place = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(false);
  const moves = shown.picture !== null && !shown.picture.still;
  // A film is fetched only for a piece that is on screen or beside it: ten minutes have a hundred and fifty.
  useEffect(() => {
    if (!moves || !place.current) return;
    const watch = new IntersectionObserver(([entry]) => setNear(entry.isIntersecting), { rootMargin: "0px 300px" });
    watch.observe(place.current);
    return () => watch.disconnect();
  }, [moves]);
  const { picture } = shown;
  return (
    <div ref={place} className="tm-piece" data-on={on ? "" : undefined} data-off={shown.enabled ? undefined : ""} style={style} aria-hidden="true">
      {picture && (picture.still || near) && Array.from({ length: tiles }, (_, tile) => picture.still
        // eslint-disable-next-line @next/next/no-img-element -- a file of the clip, already small on screen
        ? <img key={tile} src={picture.src} alt="" loading="lazy" decoding="async" draggable={false} />
        : <video key={tile} src={`${picture.src}#t=${picture.atSec ?? 0.1}`} preload="metadata" muted playsInline disablePictureInPicture tabIndex={-1} />)}
    </div>
  );
}

export function TimingStrip({ windows, durationMs, timeMs, onMove }: TimingStripProps) {
  const scroll = useRef<HTMLDivElement>(null);
  const ruler = useRef<HTMLDivElement>(null);
  /** The joint under the finger, by the window left of it, and where the finger would put it. */
  const [held, setHeld] = useState<{ left: number; to: number } | null>(null);
  const pull = useRef<{ pointer: number; left: number; x: number; from: number; msPerPx: number } | null>(null);
  /** The joint whose tag is shown. */
  const [told, setTold] = useState<number | null>(null);
  const hush = useRef(0);
  const [size, setSize] = useState({ width: 0, height: 0 });

  const tell = (left: number | null, stays = 0) => {
    window.clearTimeout(hush.current);
    setTold(left);
    if (stays) hush.current = window.setTimeout(() => setTold(null), stays);
  };
  useEffect(() => () => window.clearTimeout(hush.current), []);

  const has = windows.length > 0;
  useLayoutEffect(() => {
    const strip = ruler.current;
    if (!strip) return;
    const measure = () => {
      const width = strip.clientWidth;
      const height = strip.querySelector<HTMLElement>(".tm-piece")?.offsetHeight ?? 0;
      setSize((before) => before.width === width && before.height === height ? before : { width, height });
    };
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(strip);
    return () => watch.disconnect();
  }, [has]);

  const shown = (held && moved(windows, held.left, held.to)?.windows) || windows;
  const on = shown.findIndex((one) => timeMs >= one.startMs && timeMs < one.endMs);
  // A long strip is wound to the picture that is on screen.
  useLayoutEffect(() => {
    const box = scroll.current;
    const piece = box?.querySelector<HTMLElement>(".tm-piece[data-on]");
    if (!box || !piece) return;
    const from = piece.getBoundingClientRect().left - box.getBoundingClientRect().left;
    if (from < 0 || from + piece.offsetWidth > box.clientWidth) box.scrollLeft += from - (box.clientWidth - piece.offsetWidth) / 2;
  }, [on, size.width]);

  if (!has) return null;

  const clock = (ms: number) => {
    if (durationMs < SHORT_CLIP_MS) return `0:${(ms / 1_000).toFixed(1).padStart(4, "0")}`;
    const seconds = Math.floor(ms / 1_000);
    return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
  };
  const span = ({ startMs, endMs }: ClipWindow) => `${clock(startMs)} ถึง ${clock(endMs)}`;
  const share = (ms: number) => durationMs ? ms / durationMs * 100 : 0;
  // Only where two pictures touch: between them and the presenter's stretches there is nothing to move.
  const joints = shown.slice(1).flatMap((right, place) => {
    const left = shown[place];
    return moveBrollBoundary(shown, left.index, left.endMs) ? [{ left, right, number: place + 1 }] : [];
  });
  const tagged = joints.find((one) => one.left.index === told);

  const move = (left: number, to: number) => {
    const after = moved(windows, left, to);
    if (after && after.ms !== windows.find((one) => one.index === left)?.endMs) onMove(left, after.ms);
  };
  const wanted = (event: PointerEvent) => {
    const from = pull.current!;
    return from.from + (event.clientX - from.x) * from.msPerPx;
  };
  const release = (event: PointerEvent, take: boolean) => {
    const from = pull.current;
    if (!from || from.pointer !== event.pointerId) return;
    const to = wanted(event);
    pull.current = null;
    setHeld(null);
    if (!take) return tell(null);
    tell(from.left, STAYS_AFTER_PULL_MS);
    if (to !== from.from) move(from.left, to);
  };
  const joint = (left: ClipWindow) => ({
    onPointerDown: (event: PointerEvent<HTMLElement>) => {
      if (event.button || pull.current) return;
      event.currentTarget.setPointerCapture(event.pointerId);
      pull.current = { pointer: event.pointerId, left: left.index, x: event.clientX, from: left.endMs, msPerPx: durationMs / ruler.current!.clientWidth };
      setHeld({ left: left.index, to: left.endMs });
      tell(left.index);
    },
    onPointerMove: (event: PointerEvent<HTMLElement>) => {
      if (pull.current?.pointer === event.pointerId) setHeld({ left: pull.current.left, to: wanted(event) });
    },
    onPointerUp: (event: PointerEvent<HTMLElement>) => release(event, true),
    onPointerCancel: (event: PointerEvent<HTMLElement>) => release(event, false),
    onKeyDown: (event: KeyboardEvent<HTMLElement>) => {
      const step = { ArrowRight: STEP_MS, ArrowUp: STEP_MS, ArrowLeft: -STEP_MS, ArrowDown: -STEP_MS }[event.key];
      if (!step || pull.current) return;
      event.preventDefault();
      tell(left.index, STAYS_AFTER_KEY_MS);
      move(left.index, left.endMs + step);
    },
  });

  return (
    <section className="tm" aria-label="จังหวะของภาพ" data-told={tagged ? "" : undefined}>
      {joints.length > 0 && <p>ลากรอยต่อ เพื่อให้ภาพเปลี่ยนเร็วขึ้นหรือช้าลง</p>}
      <div className="tm-scroll" ref={scroll}>
        <div className="tm-ruler" ref={ruler} style={{ "--tm-n": windows.length } as CSSProperties}>
          {shown.map((one, place) => (
            <Piece
              key={one.index} window={one} on={place === on}
              tiles={Math.max(1, Math.min(MOST_TILES, Math.floor(share(one.endMs - one.startMs) / 100 * size.width / (size.height * NARROWEST || Infinity))))}
              style={{
                left: `${share(one.startMs)}%`,
                width: place < shown.length - 1 ? `calc(${share(one.endMs - one.startMs)}% - .3 * var(--r, 10px))` : `${share(one.endMs - one.startMs)}%`,
              }}
            />
          ))}
          {joints.map(({ left, right, number }) => (
            <div
              key={left.index} className="tm-joint" role="slider" tabIndex={0} style={{ left: `${share(left.endMs)}%` }}
              aria-label={`รอยต่อระหว่างภาพที่ ${number} กับ ${number + 1}`}
              aria-valuemin={Math.round(left.startMs / 100 + 10) / 10} aria-valuemax={Math.round(right.endMs / 100 - 10) / 10}
              aria-valuenow={Math.round(left.endMs / 100) / 10} aria-valuetext={span(right)}
              {...joint(left)}
            />
          ))}
          <i className="tm-pointer" aria-hidden="true" style={{ left: `${share(timeMs)}%` }} />
          {tagged && (
            // Said by the joint itself (`aria-valuetext`), so it is not read a second time.
            <span
              className="tm-tag" aria-hidden="true"
              style={{ left: `clamp(max(7.4 * var(--r, 10px), 73px), ${share((tagged.right.startMs + tagged.right.endMs) / 2)}%, 100% - max(7.4 * var(--r, 10px), 73px))` }}
            >
              {span(tagged.right)}
            </span>
          )}
        </div>
      </div>
    </section>
  );
}
