import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { moveBrollBoundary } from "@/lib/broll-timeline-boundary";
import { clampHeadlineHookDurationMs } from "@/lib/headline-hook";
import { captionMove, limit, moment, revealZoom, snapTime, type Axis, type Part } from "@/lib/timeline-geometry";
import { TIMELINE, type TimelineCard, type TimelineEditorModel, type TimelineMove, type TimelineRowId } from "./types";

type Hit = { row: TimelineRowId; card: TimelineCard; part: Part };
export type Readout = { row: TimelineRowId; from: number; at: number; snapped: boolean; part: Part; length: number; change: TimelineMove };
const origin = ({ card, part }: Hit) => part === "end" ? card.endMs : card.startMs;

function prepare(model: TimelineEditorModel, hit: Hit, axis: Axis, keyboard = false) {
  const { row, card, part } = hit;
  const from = origin(hit);
  const length = card.endMs - card.startMs;
  const { rows, transport } = model;
  const stops = [0, axis.duration, transport.clock.now()];
  for (const [name, track] of Object.entries(rows)) {
    for (const other of track?.cards ?? []) {
      if (name === row && other.id === card.id) continue;
      for (const edge of [other.startMs, other.endMs]) {
        if (row !== name || row !== "pictures" || edge !== from) stops.push(edge);
      }
    }
  }
  const index = rows[row]!.cards.findIndex(other => other.id === card.id);
  const left = index - Number(part === "start");
  const windows = rows.pictures.cards.map(({ windowIndex: index, startMs, endMs }) => ({ index, startMs, endMs }));
  return (delta: number, snap: boolean) => {
    const { time, snapped } = snapTime(from + delta, snap ? stops : [], TIMELINE.snapPx / axis.scale, part === "whole" ? length : 0);
    let change: TimelineMove;
    let target: number;
    if (row === "captions") {
      const cards = captionMove(rows.captions.cards, index, part, time, axis.duration, keyboard ? { ...TIMELINE, captionStepMs: 1 } : TIMELINE);
      if (!cards.length) return null;
      target = part === "end" ? cards[0].endMs : cards[0].startMs;
      change = { row, cards };
    } else if (row === "pictures") {
      const leftIndex = windows[left]?.index;
      const joint = moveBrollBoundary(windows, leftIndex, time);
      if (!joint) return null;
      target = joint.boundaryMs;
      change = { row, leftIndex, timeMs: target };
    } else if (row === "headline") {
      target = clampHeadlineHookDurationMs(time, axis.duration);
      change = { row, endMs: target };
    } else return null;
    return { row, from, at: target, snapped: snapped && Math.abs(target - time) <= 5, part, length, change };
  };
}

/** A pointer sample wakes only the row under the hand and the ruler label. */
function dragDisplay() {
  let value: Readout | null = null;
  const listeners = new Set<() => void>();
  return {
    get: () => value,
    set(next: Readout | null) {
      value = next;
      listeners.forEach(listener => listener());
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
  };
}
export type DragDisplay = ReturnType<typeof dragDisplay>;

type Gesture = { move: (x: number, alt: boolean) => void; end: (cancel: boolean) => void };
export function useTimelineDrag(model: TimelineEditorModel, axis: Axis, phone: boolean) {
  const [display] = useState(dragDisplay);
  const active = useRef<Gesture | null>(null);
  const touches = useRef(new Map<number, number>());
  function finish(cancel: boolean) {
    const current = active.current;
    active.current = null;
    current?.end(cancel);
  }
  useEffect(() => {
    const cancel = () => {
      touches.current.clear();
      finish(true);
    };
    const escape = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape" && active.current) {
        event.preventDefault();
        cancel();
      }
    };
    const second = (event: globalThis.PointerEvent) => {
      if (active.current && !event.isPrimary) finish(true);
    };
    window.addEventListener("keydown", escape);
    window.addEventListener("blur", cancel);
    window.addEventListener("pointerdown", second, true);
    return () => {
      window.removeEventListener("keydown", escape);
      window.removeEventListener("blur", cancel);
      window.removeEventListener("pointerdown", second, true);
      finish(true);
    };
  }, []);

  const key = useCallback((event: KeyboardEvent, row: TimelineRowId, card: TimelineCard, part: Part) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight" || event.ctrlKey || event.metaKey) return;
    const able = card.moves[part];
    if (!able) return;
    event.preventDefault();
    if (!able.available) return model.say(able.reason);
    if (active.current) return;
    if (model.selection?.id !== card.id) model.select({ row, id: card.id });
    const delta = (event.key === "ArrowLeft" ? -1 : 1) * (event.shiftKey ? TIMELINE.keyLongStepMs : TIMELINE.keyStepMs);
    model.drag.start();
    const result = prepare(model, { row, card, part }, axis, true)(delta, false);
    if (result && result.at !== result.from) model.drag.change(result.change);
    model.drag.commit();
  }, [model, axis]);

  function down(event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0 || !(event.target instanceof Element) || event.target.closest(".tr-add,.tr-away")) return;
    const viewport = event.currentTarget;
    const { pointerId, clientX: x } = event;
    viewport.setPointerCapture(pointerId);
    const points = touches.current;
    points.set(pointerId, x);
    if (points.size > 1) {
      finish(true);
      const distance = () => Math.max(1, Math.abs([...points.values()][0] - [...points.values()][1]));
      const start = distance();
      if (phone && axis.ratio > 1) active.current = {
        move: () => model.view.setZoom(limit(model.view.zoom + Math.log(distance() / start) / Math.log(axis.ratio), 0, 1)),
        end: () => {},
      };
      return;
    }
    const scroll = viewport.scrollLeft;
    const offset = viewport.getBoundingClientRect().left;
    const now = model.transport.clock.now();
    if (model.transport.playing) model.transport.pause();
    const item = event.target.closest<HTMLElement>("[data-card-id]");
    const row = item?.dataset.row as TimelineRowId;
    const cards = row && model.rows[row]?.cards;
    const time = moment(axis, x - offset + scroll);
    const card = cards && ((item?.hasAttribute("data-band") &&
      cards.find(one => one.startMs <= time && time < one.endMs)) || cards.find(one => one.id === item!.dataset.cardId));
    const part = (item?.dataset.edge ?? "whole") as Part;
    const selected = model.selection?.id === card?.id && model.selection?.row === row;
    const able = card?.moves[part];
    const draggable = card && able && !item?.hasAttribute("data-band") && (part !== "whole" || !phone || selected);
    const seek = (pos: number) => model.transport.seek(moment(axis, pos - offset + scroll));
    let moved = false;
    // Preview the moving geometry in this row only. Rebuilding the entire editor
    // (including hidden captions) on each pointer sample would starve the next frame.
    let edit: ReturnType<typeof prepare> | undefined;
    let pending: Readout | null = null;
    if (!phone && !item) seek(x);
    active.current = {
      move(pos, alt) {
        const delta = pos - x;
        if (!moved && Math.abs(delta) < 3) return;
        if (!moved && draggable) {
          if (!able.available) model.say(able.reason);
          else {
            if (!selected) model.select({ row, id: card.id });
            model.drag.start();
            edit = prepare(model, { row, card, part }, axis);
          }
        }
        moved = true;
        if (edit) {
          pending = edit(delta / axis.scale, model.view.snap && !alt);
          display.set(pending);
        } else if (!draggable && phone) model.transport.seek(Math.round(limit(now - delta / axis.scale, 0, axis.duration)));
        else if (!item) seek(pos);
      },
      end(cancel) {
        if (edit) {
          if (cancel) model.drag.cancel();
          else {
            if (pending && pending.from !== pending.at) model.drag.change(pending.change);
            model.drag.commit();
          }
          display.set(null);
        } else if (cancel) {
          if (model.transport.clock.now() !== now) model.transport.seek(now);
        } else if (!moved) {
          if (part !== "whole" && able && !able.available) model.say(able.reason);
          else if (card) {
            // The invisible reach of a grip is for dragging. A tap beyond the
            // painted handle still chooses the neighbouring card under it.
            const outside = part !== "whole" && Math.abs(time - origin({ row, card, part })) * axis.scale > 16;
            const tapped = outside && cards?.find(other => other.startMs <= time && time < other.endMs);
            model.select({ row, id: tapped ? tapped.id : card.id });
            if (item?.hasAttribute("data-band")) model.view.setZoom(revealZoom(axis, model.view.zoom, card));
          }
          else if (phone) seek(x);
        }
      },
    };
  }
  function up(event: PointerEvent) {
    if (!touches.current.delete(event.pointerId)) return;
    finish(event.type !== "pointerup");
  }
  return {
    display, key,
    bind: {
      onPointerDown: down,
      onPointerMove(event: PointerEvent) {
        if (!touches.current.has(event.pointerId)) return;
        touches.current.set(event.pointerId, event.clientX);
        active.current?.move(event.clientX, event.altKey);
      },
      onPointerUp: up, onPointerCancel: up, onLostPointerCapture: up,
    },
  };
}
