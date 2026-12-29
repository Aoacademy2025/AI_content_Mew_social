import { useLayoutEffect, useRef, type KeyboardEvent } from "react";
import { limit, mapWindow, type Axis, type Span } from "@/lib/timeline-geometry";
import type { TimelineClock } from "./types";

type Navigation = { axis: Axis; scroll: number; go: (left: number) => void };
export function PageArrows({ axis, scroll, go }: Navigation) {
  return <div className="tr-pages">
    {[-1, 1].map(direction => <button type="button" key={direction}
      aria-label={direction < 0 ? "ช่วงก่อนหน้า" : "ช่วงถัดไป"}
      disabled={direction < 0 ? scroll < 1 : axis.max - scroll < 1}
      onClick={() => go(scroll + direction * axis.width * .85)}>
      <svg aria-hidden width="18" height="18" viewBox="0 0 20 20" style={{ scale: direction + " 1" }}>
        <path fill="currentColor" d="M2 8h8V3l8 7-8 7v-5H2Z" />
      </svg>
    </button>)}
  </div>;
}

export function TimelineMap({ axis, scroll, go, pictures, clock }: Navigation & { pictures: Span[]; clock: TimelineClock }) {
  const knob = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; scroll: number } | null>(null);
  const { width, left, perPixel } = mapWindow(axis, scroll);
  useLayoutEffect(() => {
    const draw = () => { knob.current!.style.left = 100 * clock.now() / axis.duration + "%"; };
    draw();
    return clock.subscribe(draw);
  }, [clock, axis.duration]);
  function key(event: KeyboardEvent) {
    const steps: Record<string, number> = {
      ArrowLeft: -40, ArrowRight: 40, PageUp: -axis.width, PageDown: axis.width, Home: -axis.max, End: axis.max,
    };
    if (event.key === "Escape" && drag.current) {
      go(drag.current.scroll);
      drag.current = null;
    }
    if (!(event.key in steps)) return;
    event.preventDefault();
    go(scroll + steps[event.key]);
  }
  return <div className="tr-map" role="scrollbar" aria-label="เลื่อนเส้นเวลา" aria-orientation="horizontal"
    aria-controls="te-timeline-strip" aria-valuenow={Math.round(scroll)} aria-valuemin={0} aria-valuemax={Math.ceil(axis.max)}
    tabIndex={0} onKeyDown={key}
    onPointerDown={event => {
      const node = event.currentTarget;
      node.setPointerCapture(event.pointerId);
      const x = event.clientX - node.getBoundingClientRect().left;
      const start = x >= left && x <= left + width ? scroll : limit((x - width / 2) * perPixel, 0, axis.max);
      go(start);
      drag.current = { x: event.clientX, scroll: start };
    }}
    onPointerMove={event => {
      if (drag.current) go(drag.current.scroll + (event.clientX - drag.current.x) * perPixel);
    }}
    onLostPointerCapture={() => { drag.current = null; }}>
    <svg width="100%" height="5" viewBox={`0 0 ${axis.duration} 5`} preserveAspectRatio="none" aria-hidden>
      <path d={pictures.map(p => `M${p.startMs} 2.5H${p.endMs - Math.min(p.endMs - p.startMs, 2 * axis.duration / axis.width)}`).join("")}
        stroke="#827766" strokeWidth="5" />
    </svg>
    <div className="tr-thumb" style={{ left, width }} /><div className="tr-now" ref={knob} />
  </div>;
}
