"use client";

import { useRef, useState, type CSSProperties } from "react";
import { cn } from "@/lib/utils";
import { TeIcon, type TeIconName } from "./icons";
import {
  pointsAt,
  press,
  useTime,
  type MiddleBarProps,
  type TimelineClock,
  type TimelineCommand,
} from "./types";
import "./frame.css";

function fmtClock(ms: number): string {
  const tenths = Math.max(0, Math.floor(ms / 100));
  const mins = Math.floor(tenths / 600);
  const sec = ((tenths % 600) / 10).toFixed(1).padStart(4, "0");
  return `${mins}:${sec}`;
}

function fmtWhole(ms: number): string {
  const secs = Math.max(0, Math.floor(ms / 1_000));
  return `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, "0")}`;
}

function iconOfCommand(command: TimelineCommand): TeIconName {
  switch (command.id) {
    case "caption-split":
    case "picture-split":
      return "cut";
    case "caption-merge":
      return "join";
    case "caption-delete":
    case "picture-delete":
    case "headline-remove":
    case "music-remove":
      return "x";
    case "picture-shorter":
      return "minus";
    case "picture-longer":
      return "plus";
    case "headline-write":
      return "pen";
    case "presenter-shown":
      return command.name === "แสดง" ? "eye" : "shut";
    case "voice-muted":
      return command.name.includes("เปิด") ? "snd" : "mute";
    case "picture-change":
    case "music-change":
    case "presenter-corner":
    case "presenter-place":
    case "headline-here":
    default:
      return "swap";
  }
}

function ClockReadout({ clock, durationMs }: { clock: TimelineClock; durationMs: number }) {
  const nowMs = useTime(clock);
  return (
    <span className="te-time">
      <b>{fmtClock(nowMs)}</b> / <span>{fmtWhole(durationMs)}</span>
    </span>
  );
}

export function MiddleBar({ model, layout }: MiddleBarProps) {
  const barRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{ startY: number; startH: number } | null>(null);
  const [dragging, setDragging] = useState(false);

  const timelineSize = layout.sizes.timeline;
  const readTimelineHeight = () => {
    const line = barRef.current?.closest(".te-grid")?.querySelector<HTMLElement>(".te-line");
    return Math.round(line?.offsetHeight ?? timelineSize.px ?? 280);
  };
  const currentTimelineH = timelineSize.px ?? 280;

  const volPct = model.transport.muted ? 0 : Math.round(model.transport.volume * 100);
  const zoomPct = Math.round(model.view.zoom * 100);
  const preview = model.commandPreview.shown;

  return (
    <div ref={barRef} className="te-midbar">
      <div
        role="separator"
        tabIndex={0}
        aria-orientation="horizontal"
        aria-label="ปรับความสูงเส้นเวลา"
        aria-valuemin={timelineSize.min}
        aria-valuemax={timelineSize.max}
        aria-valuenow={currentTimelineH}
        data-dragging={dragging ? "true" : undefined}
        className="te-sep te-sep-h"
        onDoubleClick={() => timelineSize.set(null)}
        onPointerDown={(event) => {
          if (event.button !== 0) return;
          event.preventDefault();
          dragRef.current = { startY: event.clientY, startH: readTimelineHeight() };
          setDragging(true);
          event.currentTarget.setPointerCapture(event.pointerId);
        }}
        onPointerMove={(event) => {
          const drag = dragRef.current;
          if (!drag) return;
          timelineSize.set(drag.startH + (drag.startY - event.clientY));
        }}
        onPointerUp={() => { dragRef.current = null; setDragging(false); }}
        onPointerCancel={() => { dragRef.current = null; setDragging(false); }}
        onLostPointerCapture={() => { dragRef.current = null; setDragging(false); }}
        onKeyDown={(event) => {
          const step = event.shiftKey ? 48 : 16;
          const now = readTimelineHeight();
          if (event.key === "ArrowUp") {
            event.preventDefault();
            timelineSize.set(now + step);
          } else if (event.key === "ArrowDown") {
            event.preventDefault();
            timelineSize.set(now - step);
          } else if (event.key === "Home") {
            event.preventDefault();
            timelineSize.set(timelineSize.min);
          } else if (event.key === "End") {
            event.preventDefault();
            timelineSize.set(timelineSize.max);
          } else if (event.key === "0" || event.key === "Backspace") {
            event.preventDefault();
            timelineSize.set(null);
          }
        }}
      />

      <div className="te-b1" aria-label="ทำกับสิ่งที่เลือก">
        {model.chosen ? (
          <>
            <span className="te-chp">{model.chosen.name}</span>
            <div className="te-cm">
              {model.chosen.commands.map((command) => {
                const will = Boolean(preview?.done && preview.id === command.id);
                return (
                  <button
                    key={command.id}
                    type="button"
                    className={cn("te-cmd", will && "te-cmd-will")}
                    data-te-command={command.id}
                    aria-label={command.name}
                    title={command.name}
                    data-te-will={will ? "" : undefined}
                    aria-disabled={!command.available || undefined}
                    {...pointsAt(model, command.id)}
                    onClick={() => press(command, model.say)}
                  >
                    <TeIcon name={iconOfCommand(command)} />
                    <span>{command.name}</span>
                  </button>
                );
              })}
            </div>
          </>
        ) : null}
      </div>

      <div className="te-b2">
        <button
          type="button"
          className="te-play"
          aria-label={model.transport.playing ? "หยุด" : "เล่น"}
          onClick={model.transport.toggle}
        >
          <TeIcon name={model.transport.playing ? "stop" : "play"} />
        </button>

        <ClockReadout clock={model.transport.clock} durationMs={model.transport.durationMs} />

        <button
          type="button"
          className="te-lk"
          aria-pressed={model.transport.opening.playing}
          aria-disabled={!model.transport.opening.available || undefined}
          onClick={() => press(model.transport.opening, model.say)}
        >
          {model.transport.opening.playing ? "หยุดดู" : "ดู 3 วิแรก"}
        </button>
      </div>

      <div className="te-b3">
        <span className="te-ur">
          <button
            type="button"
            className="te-lk"
            aria-label="ย้อนกลับ"
            aria-disabled={!model.history.undo.available || undefined}
            onClick={() => press(model.history.undo, model.say)}
          >
            <TeIcon name="undo" />
            <span>ย้อนกลับ</span>
          </button>
          <button
            type="button"
            className="te-lk"
            aria-label="ทำซ้ำ"
            aria-disabled={!model.history.redo.available || undefined}
            onClick={() => press(model.history.redo, model.say)}
          >
            <TeIcon name="undo" className="te-flip" />
            <span>ทำซ้ำ</span>
          </button>
        </span>

        <span className="te-vo">
          <button
            type="button"
            className="te-ib"
            aria-label={model.transport.muted ? "เปิดเสียง" : "ปิดเสียง"}
            aria-pressed={model.transport.muted}
            onClick={() => model.transport.setMuted(!model.transport.muted)}
          >
            <TeIcon name={model.transport.muted || volPct === 0 ? "mute" : "snd"} />
          </button>
          <input
            type="range"
            className="te-rng"
            min={0}
            max={100}
            value={volPct}
            style={{ "--v": `${volPct}%` } as CSSProperties}
            aria-label="ระดับเสียง"
            onChange={(event) => model.transport.setVolume(Number(event.target.value) / 100)}
          />
        </span>

        <button
          type="button"
          className="te-sn"
          aria-pressed={model.view.snap}
          onClick={() => model.view.setSnap(!model.view.snap)}
        >
          <i className="te-swi" aria-hidden="true" />
          <span>ช่วยวางชิด</span>
        </button>

        <span className="te-zm">
          <button
            type="button"
            className="te-ib"
            aria-label="ย่อเส้นเวลา"
            title="ย่อเส้นเวลา"
            aria-disabled={model.view.zoom <= 0 || undefined}
            onClick={() => {
              if (model.view.zoom <= 0) model.say("ย่อสุดแล้ว");
              else model.view.setZoom(Math.max(0, Number((model.view.zoom - 0.2).toFixed(2))));
            }}
          >
            <TeIcon name="zout" />
          </button>
          <input
            type="range"
            className="te-rng"
            min={0}
            max={100}
            value={zoomPct}
            style={{ "--v": `${zoomPct}%` } as CSSProperties}
            aria-label="ซูมเส้นเวลา"
            onChange={(event) => model.view.setZoom(Number(event.target.value) / 100)}
          />
          <button
            type="button"
            className="te-ib"
            aria-label="ขยายเส้นเวลา"
            title="ขยายเส้นเวลา"
            aria-disabled={model.view.zoom >= 1 || undefined}
            onClick={() => {
              if (model.view.zoom >= 1) model.say("ขยายสุดแล้ว");
              else model.view.setZoom(Math.min(1, Number((model.view.zoom + 0.2).toFixed(2))));
            }}
          >
            <TeIcon name="zin" />
          </button>
        </span>
      </div>
    </div>
  );
}
