"use client";

import { useKeyDrag } from "../use-key-drag";
import { useRef } from "react";
import { press, type Able, type PartProps, type Switch } from "../types";

export function Toggle({ model, label, control }: PartProps & { label: string; control: Switch }) {
  return (
    <button type="button" className="te-toggle" role="switch" aria-checked={control.on}
      aria-disabled={!control.available} onClick={() => press({ ...control, run: control.set }, model.say, !control.on)}>
      {label}<i aria-hidden="true" />
    </button>
  );
}

export function Level({ model, label, value, min = 0, max = 100, step = 1, set, right, unit = "%" }: PartProps & {
  label: string; value: number; min?: number; max?: number; step?: number; set: (n: number) => void;
  right?: Able; unit?: string;
}) {
  const startKey = useKeyDrag(model.drag);
  const moving = useRef<number | null>(null);
  const cancelled = useRef(false);
  const end = (cancel: boolean) => {
    if (moving.current === null) return;
    moving.current = null;
    cancelled.current = cancel;
    if (cancel) model.drag.cancel();
    else model.drag.commit();
  };
  const blocked = right?.reason;
  return (
    <label className="te-level">
      <strong>{label}</strong>
      <input type="range" aria-label={label} aria-valuetext={value + unit} min={min} max={max} step={step}
        title={value + unit} value={value} aria-disabled={!!blocked}
        style={{ backgroundSize: ((value - min) / (max - min) * 100) + "% 4px, 100% 4px" }}
        onPointerDown={(event) => {
          if (blocked) { event.preventDefault(); model.say(blocked); return; }
          if (moving.current !== null) { end(true); return; }
          if (event.button !== 0) return;
          cancelled.current = false;
          moving.current = event.pointerId;
          event.currentTarget.setPointerCapture(event.pointerId);
          model.drag.start();
        }}
        onPointerUp={() => end(false)} onLostPointerCapture={() => end(true)} onPointerCancel={() => end(true)}
        onKeyDown={(event) => {
          if (event.key === "Escape") end(true);
          else cancelled.current = false;
          if (blocked && /^(Arrow|Page|Home|End|Enter| )/.test(event.key)) { event.preventDefault(); model.say(blocked); }
          if (!blocked && moving.current === null) startKey(event);
        }}
        onChange={(event) => { if (!blocked && !cancelled.current) set(event.target.valueAsNumber); }} />
    </label>
  );
}

export function NoneIcon() {
  return <svg aria-hidden="true" className="te-none-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3">
    <circle cx="12" cy="12" r="9" /><path d="M6 6l12 12" />
  </svg>;
}
