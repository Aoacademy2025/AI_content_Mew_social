import { useKeyDrag } from "./use-key-drag";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { MIN_BROLL_TIMELINE_WINDOW_MS, moveBrollBoundary } from "@/lib/broll-timeline-boundary";
import { moveHeadlineTime } from "@/lib/headline-hook";
import { captionMove, limit, moment, revealZoom, snapTime, type Axis, type Part } from "@/lib/timeline-geometry";
import { TIMELINE, type TimelineCard, type TimelineEditorModel, type TimelineMove, type TimelineRowId, type TimelineRows } from "./types";

type Hit = { row: TimelineRowId; card: TimelineCard; part: Part };
export type Readout = { row: TimelineRowId; from: number; at: number; snapped: boolean; part: Part; length: number; change: TimelineMove };
const origin = ({ card, part }: Hit) => part === "end" ? card.endMs : card.startMs;

/** The model supplies availability (including processing locks). An otherwise
 * available joint still needs enough time for both windows to fit. */
export function movement(rows: TimelineRows, row: TimelineRowId, card: TimelineCard, part: Part) {
  const able = card.moves[part];
  if (!able?.available || row !== "pictures" || part === "whole") return able;
  const cards = rows.pictures.cards;
  const index = cards.findIndex(other => other.id === card.id) - Number(part === "start");
  const left = cards[index], right = cards[index + 1];
  if (!left || !right || right.endMs - left.startMs <= 2 * MIN_BROLL_TIMELINE_WINDOW_MS) {
    return { available: false, reason: "ภาพสองช่วงนี้สั้นเกินไป" } as const;
  }
  return able;
}

function prepare(model: TimelineEditorModel, hit: Hit, axis: Axis, keyboard = false) {
  const { row, card, part } = hit;
  const from = origin(hit);
  const length = card.endMs - card.startMs;
  const { rows, transport } = model;
  const clipEnd = axis.duration - model.picture.tailHoldMs;
  const stops = [0, clipEnd, axis.duration, transport.clock.now()];
  for (const [name, track] of Object.entries(rows)) {
    for (const other of track?.cards ?? []) {
      if (name === row && other.id === card.id) continue;
      for (const edge of [other.startMs, other.endMs]) {
        if (row !== name || part === "whole" || edge !== from) stops.push(edge);
      }
    }
  }
  const index = rows[row]!.cards.findIndex(other => other.id === card.id);
  const left = index - Number(part === "start");
  const windows = rows.pictures.cards.map(({ windowIndex: index, place, startMs, endMs }) => ({ index, place, startMs, endMs }));
  return (delta: number, snap: boolean) => {
    const { time, snapped } = snapTime(from + delta, snap ? stops : [], TIMELINE.snapPx / axis.scale, part === "whole" ? length : 0);
    let change: TimelineMove;
    let target: number;
    if (row === "captions") {
      const cards = captionMove(rows.captions.cards, index, part, time, clipEnd, keyboard ? { ...TIMELINE, captionStepMs: 1 } : TIMELINE);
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
      const to = moveHeadlineTime(card, part, time, { durationMs: clipEnd, tailHoldMs: model.picture.tailHoldMs });
      target = part === "end" ? to.endMs : to.startMs;
      change = part === "end" ? { row, endMs: to.endMs } : { row, ...to };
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

type Gesture = {
  track?: { row: TimelineRowId; ids: string[] };
  editing?: boolean;
  move: (x: number, y: number, alt: boolean) => void;
  end: (cancel: boolean) => void;
};
export function useTimelineDrag(model: TimelineEditorModel, axis: Axis, phone: boolean) {
  const [display] = useState(dragDisplay);
  const active = useRef<Gesture | null>(null);
  const touches = useRef(new Map<number, { x: number; y: number }>());
  const isEditing = useCallback(() => !!active.current?.editing, []);
  function finish(cancel: boolean) {
    const current = active.current;
    active.current = null;
    current?.end(cancel);
  }
  // Moves address positions. An undo, redo or remote edit can change which
  // card owns a position even before the first pointer move arrives.
  useLayoutEffect(() => {
    const track = active.current?.track;
    if (!track) return;
    const cards = model.rows[track.row]?.cards;
    if (cards?.length !== track.ids.length || track.ids.some((id, i) => cards[i].id !== id)) finish(true);
  }, [model.rows]);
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

  const startKey = useKeyDrag(model.drag);
  const key = useCallback((event: KeyboardEvent, row: TimelineRowId, card: TimelineCard, part: Part) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight" || event.ctrlKey || event.metaKey) return;
    const able = movement(model.rows, row, card, part);
    if (!able) return;
    event.preventDefault();
    if (!able.available) return model.say(able.reason);
    if (active.current) return;
    if (model.selection?.id !== card.id) model.select({ row, id: card.id });
    const delta = (event.key === "ArrowLeft" ? -1 : 1) * (event.shiftKey ? TIMELINE.keyLongStepMs : TIMELINE.keyStepMs);
    startKey(event);
    const result = prepare(model, { row, card, part }, axis, true)(delta, false);
    if (result && result.at !== result.from) model.drag.change(result.change);
  }, [model, axis, startKey]);

  function down(event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0 || !(event.target instanceof Element) || event.target.closest(".tr-add,.tr-away")) return;
    const viewport = event.currentTarget;
    const { pointerId, clientX: x, clientY: y } = event;
    viewport.setPointerCapture(pointerId);
    const points = touches.current;
    points.set(pointerId, { x, y });
    if (points.size > 1) {
      finish(true);
      const distance = () => {
        const [a, b] = points.values();
        return Math.max(1, Math.hypot(a.x - b.x, a.y - b.y));
      };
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
    const filmEnd = model.transport.durationMs - model.picture.tailHoldMs;
    const wasHolding = model.transport.playing && now >= filmEnd && model.picture.tailHoldMs > 0;
    if (model.transport.playing) model.transport.pause();
    const item = event.target.closest<HTMLElement>("[data-card-id]");
    const row = item?.dataset.row as TimelineRowId;
    const cards = row && model.rows[row]?.cards;
    const time = moment(axis, x - offset + scroll);
    const card = cards && ((item?.hasAttribute("data-band") &&
      cards.find(one => one.startMs <= time && time < one.endMs)) || cards.find(one => one.id === item!.dataset.cardId));
    const part = (item?.dataset.edge ?? "whole") as Part;
    const selected = model.selection?.id === card?.id && model.selection?.row === row;
    const able = card && movement(model.rows, row, card, part);
    const threshold = event.pointerType === "touch" ? 8 : 3;
    const draggable = card && able && !item?.hasAttribute("data-band") && (part !== "whole" || !phone || selected);
    const seek = (pos: number) => model.transport.seek(moment(axis, pos - offset + scroll));
    let moved = false;
    // Preview the moving geometry in this row only. Rebuilding the entire editor
    // (including hidden captions) on each pointer sample would starve the next frame.
    let edit: ReturnType<typeof prepare> | undefined;
    let pending: Readout | null = null;
    let vScroll: { el: HTMLElement; startTop: number } | null = null;
    if (!phone && !item) seek(x);
    active.current = {
      track: draggable && cards ? { row, ids: cards.map(c => c.id) } : undefined,
      move(pos, posY, alt) {
        const delta = pos - x;
        const deltaY = posY - y;
        if (!moved) {
          const dist = phone && !draggable ? Math.hypot(delta, deltaY) : Math.abs(delta);
          if (dist < threshold) return;
          if (phone && !draggable) {
            const root = viewport.closest<HTMLElement>(".tr-root");
            if (root && root.scrollHeight > root.clientHeight + 1 && Math.abs(deltaY) > Math.abs(delta)) {
              vScroll = { el: root, startTop: root.scrollTop };
            }
          }
        }
        if (!moved && draggable) {
          if (!able.available) model.say(able.reason);
          else {
            this.editing = true;
            if (!selected) model.select({ row, id: card.id });
            model.drag.start();
            edit = prepare(model, { row, card, part }, axis);
          }
        }
        moved = true;
        if (vScroll) {
          vScroll.el.scrollTop = vScroll.startTop - deltaY;
        } else if (edit) {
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
        // Scrubbing pauses the hold on pointer-down. Resume the film once the red line lands in it.
        if (wasHolding && !cancel && !edit && (!item || (phone && moved)) && model.transport.clock.now() < filmEnd) {
          model.transport.toggle();
        }
      },
    };
  }
  function up(event: PointerEvent) {
    if (!touches.current.delete(event.pointerId)) return;
    finish(event.type !== "pointerup");
  }
  return {
    display, key, isEditing,
    bind: {
      onPointerDown: down,
      onPointerMove(event: PointerEvent) {
        if (!touches.current.has(event.pointerId)) return;
        touches.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
        active.current?.move(event.clientX, event.clientY, event.altKey);
      },
      onPointerUp: up, onPointerCancel: up, onLostPointerCapture: up,
    },
  };
}
