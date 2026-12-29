"use client";

/**
 * Play/pause, live time readout, segmented picture scrub strip, and sound toggle.
 * Subscribes to `model.transport.clock` via `useTime` so only this leaf updates during playback.
 */
import { useCallback, useRef, type KeyboardEvent, type PointerEvent } from "react";
import { useTime, type TimelineEditorModel } from "../types";
import { formatClockTenths, formatMinutesSeconds } from "./phone-format";
import { PhoneIcon } from "./phone-icons";

export function PhoneTransportBar({
  model,
  showStrip,
  showMute,
  trailing,
  className,
}: {
  model: TimelineEditorModel;
  showStrip: boolean;
  showMute: boolean;
  trailing?: React.ReactNode;
  className?: string;
}) {
  const { transport, rows } = model;
  const nowMs = useTime(transport.clock);
  const durationMs = Math.max(1, transport.durationMs);
  const pct = Math.min(100, Math.max(0, (nowMs / durationMs) * 100));

  const trackRef = useRef<HTMLDivElement>(null);
  const draggingRef = useRef(false);

  const seekFromClientX = useCallback(
    (clientX: number) => {
      const node = trackRef.current;
      if (!node) return;
      const rect = node.getBoundingClientRect();
      if (rect.width <= 0) return;
      const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
      transport.seek(Math.round(ratio * durationMs));
    },
    [durationMs, transport],
  );

  const onStripPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 && event.pointerType === "mouse") return;
    if (transport.playing) transport.pause();
    draggingRef.current = true;
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      /* Synthetic pointer events may not carry an active pointer id. */
    }
    seekFromClientX(event.clientX);
  };

  const onStripPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return;
    seekFromClientX(event.clientX);
  };

  const onStripPointerEnd = () => {
    draggingRef.current = false;
  };

  const onStripKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = event.shiftKey ? 5_000 : 1_000;
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      transport.seek(Math.max(0, nowMs - step));
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      transport.seek(Math.min(durationMs, nowMs + step));
    } else if (event.key === "Home") {
      event.preventDefault();
      transport.seek(0);
    } else if (event.key === "End") {
      event.preventDefault();
      transport.seek(durationMs);
    }
  };

  const pictures = rows.pictures.cards;

  return (
    <div className={["te-ph-transport", className ?? ""].filter(Boolean).join(" ")}>
      <div className="te-ph-transport-main">
        <button
          type="button"
          className="te-ph-play"
          aria-label={transport.playing ? "หยุด" : "เล่น"}
          onClick={transport.toggle}
        >
          <PhoneIcon name={transport.playing ? "stop" : "play"} plate={false} />
        </button>

        <span className="te-ph-time">
          <b>{formatClockTenths(nowMs)}</b>
          <span> / {formatMinutesSeconds(durationMs)}</span>
        </span>

        {trailing}
      </div>

      {showStrip && (
        <div className="te-ph-strip-wrap">
          <div
            ref={trackRef}
            className="te-ph-map"
            role="slider"
            tabIndex={0}
            aria-label="เลื่อนไปในคลิป"
            aria-valuemin={0}
            aria-valuemax={Math.round(durationMs / 100) / 10}
            aria-valuenow={Math.round(nowMs / 100) / 10}
            aria-valuetext={`${formatClockTenths(nowMs)} จาก ${formatMinutesSeconds(durationMs)}`}
            onPointerDown={onStripPointerDown}
            onPointerMove={onStripPointerMove}
            onPointerUp={onStripPointerEnd}
            onPointerCancel={onStripPointerEnd}
            onKeyDown={onStripKeyDown}
          >
            <div className="te-ph-map-rail" aria-hidden="true">
              {pictures.length > 0 ? (
                pictures.map((pic) => (
                  <i
                    key={pic.id}
                    style={{
                      left: `${(pic.startMs / durationMs) * 100}%`,
                      width: `calc(${((pic.endMs - pic.startMs) / durationMs) * 100}% - 2px)`,
                    }}
                  />
                ))
              ) : (
                <i style={{ left: "0%", width: "100%" }} />
              )}
              <u style={{ left: `${pct}%` }} />
            </div>
          </div>

          {showMute && (
            <button
              type="button"
              className="te-ph-ib te-ph-mute"
              aria-label={transport.muted ? "เปิดเสียง" : "ปิดเสียง"}
              aria-pressed={transport.muted}
              onClick={() => transport.setMuted(!transport.muted)}
            >
              <PhoneIcon name={transport.muted ? "mute" : "snd"} />
            </button>
          )}
        </div>
      )}
    </div>
  );
}
