"use client";

/**
 * Command row for the chosen item on a phone.
 * Uses the commands from `model.chosen` (full Thai names such as "แยกตรงเส้นแดง"),
 * plus the phone-specific "แก้คำ" shortcut for captions and "ย้าย" for whole-movable cards
 * (tap to enter 0.1 s nudge mode with เสร็จ, or drag horizontally straight from "ย้าย").
 * No `commandPreview` on phone.
 */
import { Fragment, useEffect, useRef, useState, type PointerEvent } from "react";
import { moveHeadlineTime } from "@/lib/headline-hook";
import { axis, captionMove, snapTime } from "@/lib/timeline-geometry";
import { press, TIMELINE, type CaptionCard, type TimelineCommandId, type TimelineEditorModel } from "../types";
import { formatClockTenths } from "./phone-format";
import { PhoneIcon, type PhoneIconName } from "./phone-icons";

const COMMAND_ICON: Record<TimelineCommandId, PhoneIconName> = {
  "caption-split": "cut",
  "caption-merge": "join",
  "caption-delete": "x",
  "picture-change": "swap",
  "picture-shorter": "minus",
  "picture-longer": "plus",
  "headline-write": "pen",
  "headline-remove": "x",
  "presenter-corner": "swap",
  "presenter-place": "mv",
  "presenter-shown": "eye",
  "music-change": "swap",
  "music-remove": "x",
  "picture-split": "cut",
  "picture-delete": "x",
  "headline-here": "swap",
  "voice-muted": "mute",
};

const PHONE_SHORT_LABEL: Partial<Record<TimelineCommandId, string>> = {
  "caption-split": "แยก",
  "picture-split": "แยก",
  "headline-here": "มาที่เส้นแดง",
  "headline-remove": "ลบ",
  "caption-merge": "รวมถัดไป",
};

const TAIL_COMMANDS = new Set<TimelineCommandId>([
  "caption-delete",
  "headline-remove",
  "music-remove",
  "picture-delete",
]);

type DragSession = {
  pointerId: number;
  startX: number;
  startMs: number;
  lengthMs: number;
  index: number;
  headline: boolean;
  scale: number;
  stops: number[];
  clipEnd: number;
  cards: CaptionCard[];
  moved: boolean;
  startedDrag: boolean;
};

export function PhoneCommandRow({
  model,
  stacked,
  compactHead,
  hideIcons,
  headTrailing,
  onWriteCaption,
  onWriteHeadline,
}: {
  model: TimelineEditorModel;
  stacked?: boolean;
  compactHead?: boolean;
  hideIcons?: boolean;
  headTrailing?: React.ReactNode;
  onWriteCaption: (cardId: string) => void;
  onWriteHeadline: () => void;
}) {
  const { chosen, selection, say, words, transport } = model;
  const [movingCardId, setMovingCardId] = useState<string | null>(null);
  const moveBtnRef = useRef<HTMLButtonElement>(null);
  const dragRef = useRef<DragSession | null>(null);
  const ignoreDragClick = useRef(false);

  const selectedCaption =
    selection?.row === "captions"
      ? model.rows.captions.cards.find((card) => card.id === selection.id) ?? null
      : null;

  const selectedTitle = selection?.row === "headline" ? model.rows.headline.cards[0] : null;
  const movable = selectedTitle ?? selectedCaption;
  const wholeAble = movable?.moves.whole ?? null;
  const inMoveMode = Boolean(
    movingCardId && movable && movable.id === movingCardId && wholeAble?.available,
  );

  // Close move mode on Escape without closing the parent rows view.
  useEffect(() => {
    if (!inMoveMode) return;
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || event.isComposing) return;
      event.preventDefault();
      event.stopPropagation();
      setMovingCardId(null);
      requestAnimationFrame(() => moveBtnRef.current?.focus({ preventScroll: true }));
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [inMoveMode]);

  // Keep latest cancel callback in a ref so unmount cleanup never cancels an active drag mid-render.
  const dragCancelRef = useRef(model.drag.cancel);
  useEffect(() => {
    dragCancelRef.current = model.drag.cancel;
  }, [model.drag.cancel]);

  useEffect(() => {
    return () => {
      if (dragRef.current?.startedDrag) {
        dragCancelRef.current();
      }
      dragRef.current = null;
    };
  }, []);

  if (!chosen) {
    return (
      <div className={["te-ph-cmd", stacked ? "is-stacked" : ""].filter(Boolean).join(" ")} role="region" aria-label="ทำกับสิ่งที่เลือก">
        <div className="te-ph-cmd-head">
          <span className="te-ph-chip is-ink">ทั้งคลิป</span>
          {headTrailing}
        </div>
        <div className="te-ph-cmd-list">
          <button
            type="button"
            className="te-ph-cmd-btn"
            aria-disabled={!words.add.available}
            onClick={() => press(words.add, say)}
          >
            {!hideIcons && <PhoneIcon name="plus" plate={words.add.available} />}
            <span>เพิ่มซับ</span>
          </button>
          <button
            type="button"
            className="te-ph-cmd-btn"
            aria-disabled={!transport.opening.available}
            onClick={() => press(transport.opening, say)}
          >
            {!hideIcons && <PhoneIcon name={transport.opening.playing ? "stop" : "play"} plate={transport.opening.available} />}
            <span>ดู 3 วิแรก</span>
          </button>
        </div>
      </div>
    );
  }

  const clipEnd = Math.max(1, transport.durationMs - model.picture.tailHoldMs);

  const room = (() => {
    if (selectedTitle) return { canLeft: selectedTitle.startMs > 0, canRight: selectedTitle.endMs < transport.durationMs };
    if (!movable) return { canLeft: false, canRight: false };
    const cards = model.rows.captions.cards;
    const listIdx = cards.findIndex((c) => c.id === movable.id);
    const prevEnd = listIdx > 0 ? cards[listIdx - 1].endMs : 0;
    const nextStart = listIdx >= 0 && listIdx < cards.length - 1 ? cards[listIdx + 1].startMs : clipEnd;
    return {
      canLeft: movable.startMs > prevEnd + 1,
      canRight: movable.endMs < nextStart - 1,
    };
  })();
  const canMoveWhole = Boolean(wholeAble?.available && (room.canLeft || room.canRight));
  const moveDisabledReason = !wholeAble?.available
    ? (wholeAble?.reason ?? "ย้ายซับนี้ไม่ได้")
    : "ติดช่วงข้างเคียงแล้ว ย้ายไม่ได้";

  const titleAt = (startMs: number, endMs: number, time: number) =>
    moveHeadlineTime({ startMs, endMs }, "whole", time, { durationMs: clipEnd, tailHoldMs: model.picture.tailHoldMs });

  const nudge = (deltaMs: number) => {
    if (!movable || !wholeAble) return;
    if (!wholeAble.available) {
      say(wholeAble.reason);
      return;
    }
    if (selectedTitle) {
      const { startMs, endMs } = selectedTitle;
      const to = titleAt(startMs, endMs, startMs + deltaMs);
      if (to.startMs === startMs) return say("ถึงขอบคลิปแล้ว");
      model.drag.start();
      model.drag.change({ row: "headline", ...to });
      model.drag.commit();
      return;
    }
    const cards = model.rows.captions.cards;
    const listIdx = cards.findIndex((c) => c.id === movable.id);
    if (listIdx < 0) return;
    const moved = captionMove(
      cards,
      listIdx,
      "whole",
      movable.startMs + deltaMs,
      clipEnd,
      { ...TIMELINE, captionStepMs: 1 },
    );
    if (!moved.length || moved[0].startMs === movable.startMs) {
      say("ติดช่วงข้างเคียงแล้ว เลื่อนไม่ได้");
      return;
    }
    model.drag.start();
    model.drag.change({ row: "captions", cards: moved });
    model.drag.commit();
  };

  if (inMoveMode && movable) {
    const { canLeft, canRight } = room;
    return (
      <div className={["te-ph-cmd is-moving", stacked ? "is-stacked" : ""].filter(Boolean).join(" ")} role="region" aria-label={selectedTitle ? "ย้ายพาดหัว" : "ย้ายซับ"}>
        <div className="te-ph-cmd-head">
          <span className="te-ph-chip">{chosen.name}</span>
          {headTrailing}
        </div>
        <div className="te-ph-mover">
          <button
            type="button"
            className="te-ph-cmd-btn te-ph-mover-step"
            data-phone-move-nudge="-100"
            aria-label="เร็วขึ้น 0.1 วินาที"
            aria-disabled={!canLeft}
            onClick={() => nudge(-TIMELINE.keyStepMs)}
          >
            <PhoneIcon name="back" plate={canLeft} />
          </button>
          <span className="te-ph-mover-time" data-phone-move-time>
            เริ่ม {formatClockTenths(movable.startMs)}
          </span>
          <button
            type="button"
            className="te-ph-cmd-btn te-ph-mover-step"
            data-phone-move-nudge="100"
            aria-label="ช้าลง 0.1 วินาที"
            aria-disabled={!canRight}
            onClick={() => nudge(TIMELINE.keyStepMs)}
          >
            <PhoneIcon name="back" flip plate={canRight} />
          </button>
          <button
            type="button"
            className="te-ph-done"
            data-phone-move-done
            onClick={() => {
              setMovingCardId(null);
              requestAnimationFrame(() => moveBtnRef.current?.focus({ preventScroll: true }));
            }}
          >
            เสร็จ
          </button>
        </div>
      </div>
    );
  }

  const onMovePointerDown = (event: PointerEvent<HTMLButtonElement>) => {
    if (event.button !== 0 || !movable || !canMoveWhole) return;
    const cards = model.rows.captions.cards;
    const listIdx = cards.findIndex((c) => c.id === movable.id);
    if (listIdx < 0 && !selectedTitle) return;
    ignoreDragClick.current = false;
    const stripWidth = document.getElementById("te-timeline-strip")?.clientWidth || window.innerWidth;
    const a = axis(stripWidth, transport.durationMs, model.view.zoom, true);
    const stops = [0, clipEnd, transport.durationMs, transport.clock.now()];
    for (const track of Object.values(model.rows)) {
      for (const other of track?.cards ?? []) {
        if (other.id === movable.id) continue;
        stops.push(other.startMs, other.endMs);
      }
    }
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      /* Ignore capture failure on synthetic events. */
    }
    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startMs: movable.startMs,
      lengthMs: movable.endMs - movable.startMs,
      index: listIdx,
      headline: !!selectedTitle,
      scale: a.scale,
      stops,
      clipEnd,
      cards,
      moved: false,
      startedDrag: false,
    };
  };

  const onMovePointerMove = (event: PointerEvent<HTMLButtonElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const dx = event.clientX - drag.startX;
    if (!drag.moved && Math.abs(dx) < 8) return;
    if (!drag.startedDrag) {
      drag.moved = true;
      drag.startedDrag = true;
      if (transport.playing) transport.pause();
      model.drag.start();
    }
    const rawTarget = drag.startMs + dx / drag.scale;
    const { time } = snapTime(
      rawTarget,
      model.view.snap && !event.altKey ? drag.stops : [],
      TIMELINE.snapPx / drag.scale,
      drag.lengthMs,
    );
    if (drag.headline) {
      model.drag.change({ row: "headline", ...titleAt(drag.startMs, drag.startMs + drag.lengthMs, time) });
      return;
    }
    const moved = captionMove(drag.cards, drag.index, "whole", time, drag.clipEnd, TIMELINE);
    if (moved.length) {
      model.drag.change({ row: "captions", cards: moved });
    }
  };

  const finishMovePointer = (event: PointerEvent<HTMLButtonElement>, cancelled: boolean) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    dragRef.current = null;
    if (drag.startedDrag) {
      ignoreDragClick.current = true;
      if (cancelled) model.drag.cancel();
      else model.drag.commit();
    }
  };

  const renderMoveButton = () => {
    if (!movable || !wholeAble) return null;
    return (
      <button
        ref={moveBtnRef}
        type="button"
        className="te-ph-cmd-btn te-ph-move-btn"
        data-phone-command="card-move"
        aria-disabled={!canMoveWhole}
        onPointerDown={onMovePointerDown}
        onPointerMove={onMovePointerMove}
        onPointerUp={(event) => finishMovePointer(event, false)}
        onPointerCancel={(event) => finishMovePointer(event, true)}
        onClick={(event) => {
          if (!canMoveWhole) {
            say(moveDisabledReason);
            return;
          }
          // Wait for the click. Replacing this button on touch-up sends
          // the following synthetic click to the nudge under the finger.
          if (!event.detail || !ignoreDragClick.current) setMovingCardId(movable.id);
        }}
      >
        {!hideIcons && <PhoneIcon name="mv" plate={canMoveWhole} />}
        <span>ย้าย</span>
      </button>
    );
  };

  return (
    <div className={["te-ph-cmd", stacked ? "is-stacked" : "", compactHead ? "is-compact-head" : ""].filter(Boolean).join(" ")} role="region" aria-label="ทำกับสิ่งที่เลือก">
      <div className="te-ph-cmd-head">
        <span className="te-ph-chip">{chosen.name}</span>
        {stacked && compactHead && selectedCaption && (
          <p className="te-ph-cmd-preview" data-te-dots>
            {selectedCaption.text || "ซับว่าง"}
          </p>
        )}
        {headTrailing}
      </div>
      {stacked && !compactHead && selectedCaption && (
        <p className="te-ph-cmd-preview" data-te-dots>
          {selectedCaption.text || "ซับว่าง"}
        </p>
      )}
      <div className="te-ph-cmd-list">
        {selectedCaption && (
          <button type="button" className="te-ph-cmd-btn" data-phone-opener="write-caption" onClick={() => onWriteCaption(selectedCaption.id)}>
            {!hideIcons && <PhoneIcon name="pen" />}
            <span>แก้คำ</span>
          </button>
        )}
        {chosen.commands.map((command) => {
          // Beside the clip on a small phone "ย้าย" goes before the long "รวมถัดไป": then all five stand in two rows.
          const moveBefore = stacked && compactHead && chosen.commands.some((c) => c.id === "caption-merge") ? "caption-merge" : "caption-delete";
          const shortLabel = PHONE_SHORT_LABEL[command.id];
          const isTail = TAIL_COMMANDS.has(command.id);
          const isWide = command.id === "caption-merge";
          return (
            <Fragment key={command.id}>
              {(command.id === moveBefore || command.id === "headline-remove") && renderMoveButton()}
              <button
                type="button"
                className={["te-ph-cmd-btn", isTail ? "is-tail" : "", isWide ? "is-wide" : ""].filter(Boolean).join(" ")}
                data-phone-command={command.id}
                aria-label={shortLabel ? command.name : undefined}
                aria-disabled={!command.available}
                onClick={() => {
                  if (command.id === "headline-write" && command.available) {
                    onWriteHeadline();
                    return;
                  }
                  press(command, say);
                }}
              >
                {!hideIcons && <PhoneIcon name={command.id === "voice-muted" && command.name === "เปิดเสียงพูด" ? "snd" : COMMAND_ICON[command.id]} plate={command.available} />}
                <span>{shortLabel ?? command.name}</span>
              </button>
            </Fragment>
          );
        })}
        {selection?.row === "voice" && <button type="button" className="te-ph-cmd-btn"
          onClick={() => model.panel.open("music")}>
          {!hideIcons && <PhoneIcon name="snd" />}<span>ความดัง</span>
        </button>}
        {selectedCaption && wholeAble && !chosen.commands.some((c) => c.id === "caption-delete") && renderMoveButton()}
      </div>
    </div>
  );
}
