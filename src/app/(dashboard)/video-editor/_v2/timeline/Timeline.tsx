"use client";

import { memo, useCallback, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { axis, limit, moment, pixel, ticks, zoomScroll, type Axis } from "@/lib/timeline-geometry";
import type { TimelineProps } from "./types";
import { PageArrows, TimelineMap } from "./TimelineMap";
import { RowName, TimelineRow } from "./TimelineRows";
import { useFilmStrip } from "./use-film-strip";
import { useTimelineDrag, type DragDisplay } from "./use-timeline-drag";
import "./timeline-rows.css";

const stamp = (ms: number) => Math.floor(ms / 60000) + ":" + String(Math.floor(ms / 1000) % 60).padStart(2, "0")
  + (ms % 1000 ? "." + Math.floor(ms % 1000 / 100) : "");

const Ruler = memo(function Ruler({ a, scroll }: { a: Axis; scroll: number }) {
  return <div className="tr-ruler" data-te-small aria-hidden>
    {ticks(a, scroll).map(({ ms, label, major }) =>
      <span key={ms} style={{ left: pixel(a, ms) }} data-major={major || undefined}>{label && stamp(ms)}</span>)}
  </div>;
});

function DragGuide({ a, scroll, display }: { a: Axis; scroll: number; display: DragDisplay }) {
  const readout = useSyncExternalStore(display.subscribe, display.get, display.get);
  if (!readout) return null;
  const delta = (readout.at - readout.from) / 1000;
  const guideX = pixel(a, readout.at) - scroll;
  return <div className="tr-guide" data-snap={readout.snapped || undefined}
    style={{ left: guideX }}>
    <b style={{ left: limit(guideX, 40, a.width - 40) - guideX }}>
      {delta > 0 ? "+" : ""}{delta.toFixed(1)}
    </b>
  </div>;
}

export const Timeline = memo(function Timeline({ model, phone, rows }: TimelineProps) {
  const viewport = useRef<HTMLDivElement>(null);
  const line = useRef<HTMLDivElement>(null);
  const hover = useRef<HTMLDivElement>(null);
  const previous = useRef<Axis | null>(null);
  const [width, setWidth] = useState(0);
  const [scroll, setScroll] = useState(0);
  const { clock, playing, durationMs } = model.transport;
  const { zoom } = model.view;
  const a = useMemo(() => axis(width, durationMs, zoom, phone), [width, durationMs, zoom, phone]);
  const preview = model.commandPreview.shown;
  const data = preview?.done ?? model;
  const tracks = rows.filter(row => data.rows[row]);
  const film = useFilmStrip(playing);
  const { bind, display, key, isEditing } = useTimelineDrag(model, a, phone);
  const map = !phone && a.max > 1;
  const names = !phone || rows.length > 2;

  useLayoutEffect(() => {
    const node = viewport.current!;
    const observer = new ResizeObserver(() => setWidth(node.clientWidth));
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  const go = useCallback((left: number) => {
    const node = viewport.current!;
    node.scrollLeft = limit(left, 0, a.max);
    setScroll(node.scrollLeft);
  }, [a]);
  useLayoutEffect(() => {
    if (!width) return;
    const node = viewport.current!;
    const old = previous.current;
    const now = clock.now();
    if (!isEditing()) {
      if (phone) go(a.scale * now);
      else if (old !== a) go(old ? zoomScroll(old, a, node.scrollLeft, now) : pixel(a, now) - width / 2);
    }
    previous.current = a;
    const draw = () => {
      const time = clock.now();
      if (phone) {
        if (!isEditing()) node.scrollLeft = a.scale * time;
        return;
      }
      const x = pixel(a, time);
      line.current!.style.transform = `translateX(${x}px)`;
      if (!isEditing() && (x < node.scrollLeft || x > node.scrollLeft + width - 1)) go(x - width * (playing ? .12 : .5));
    };
    line.current!.style.transform = `translateX(${phone ? width / 2 : pixel(a, now)}px)`;
    return clock.subscribe(draw);
  }, [a, clock, go, isEditing, phone, playing, width]);

  const selected = data.selection;
  const caption = selected?.row === "captions" && data.rows.captions.cards.find(c => c.id === selected.id);
  const narrow = caption && (caption.endMs - caption.startMs) * a.scale < (phone ? 52 : 38)
    && pixel(a, caption.endMs) > scroll && pixel(a, caption.startMs) < scroll + width;
  return <div className="tr-root" data-phone={phone || undefined} data-map={map || undefined}
    data-names={names || undefined} data-six={tracks.length === 6 || undefined}>
    {names && <div className="tr-names tr-grid">
      {map ? <PageArrows axis={a} scroll={scroll} go={go} /> : <div />}
      {tracks.map(row => <RowName key={row} row={row} rows={data.rows} model={model} />)}
    </div>}
    <div className="tr-window">
      <div ref={viewport} id="te-timeline-strip" className="tr-scroll" tabIndex={-1}
        {...bind} onScroll={event => setScroll(event.currentTarget.scrollLeft)}
        onPointerMoveCapture={event => {
          const node = hover.current!;
          node.hidden = phone || !!event.buttons || playing;
          if (node.hidden) return;
          const x = event.clientX - event.currentTarget.getBoundingClientRect().left;
          node.style.left = x + "px";
          const label = node.firstElementChild as HTMLElement;
          label.style.left = Math.min(0, width - x - 72) + "px";
          label.textContent = stamp(Math.round(moment(a, x + scroll) / 100) * 100);
        }}
        onPointerLeave={() => { hover.current!.hidden = true; }}
        onWheel={event => {
          if (event.ctrlKey || event.metaKey || event.deltaX || !event.deltaY || !map) return;
          go(scroll + event.deltaY);
        }}>
        <div className="tr-grid tr-content" style={{ width: a.extent }}>
          {width > 0 && <>
            <Ruler a={a} scroll={scroll} />
            {tracks.map(row => <TimelineRow key={row} row={row} model={model} rows={data.rows} selection={data.selection}
              film={film} axis={a} scroll={scroll} phone={phone} mark={preview?.mark ?? null} display={display} onKey={key} />)}
          </>}
          {!phone && <div className="tr-line" ref={line} />}
        </div>
      </div>
      {phone && <div className="tr-line" ref={line} />}
      {narrow && caption && !playing && <span className="tr-short" data-te-small data-te-dots
        style={{ left: limit(pixel(a, caption.startMs) - scroll + 14, 0, width - 152) }}>
        {caption.text || "ซับว่าง"} · {((caption.endMs - caption.startMs) / 1000).toFixed(1)} วิ
      </span>}
      <div hidden ref={hover} className="tr-hover" data-te-small><b /></div>
      <DragGuide a={a} scroll={scroll} display={display} />
    </div>
    {map && <TimelineMap axis={a} scroll={scroll} go={go} pictures={data.rows.pictures.cards} clock={clock} />}
  </div>;
}, (before, after) => before.model === after.model && before.phone === after.phone && before.rows.join() === after.rows.join());
