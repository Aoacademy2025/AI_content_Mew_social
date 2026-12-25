"use client";

/** The small parts the brand page is made of. */
import { useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { KitIcon } from "@/components/create/kit";
import { cn } from "@/lib/utils";

/** A choice among others: cut paper, the chosen one with an ok mark. */
export function Choice({ on, disabled, label, note, className, onPick, children }: {
  on: boolean;
  disabled?: boolean;
  label: ReactNode;
  note?: ReactNode;
  className?: string;
  onPick: () => void;
  children?: ReactNode;
}) {
  return (
    <button type="button" className={cn("bw-ch", className)} aria-pressed={on} disabled={disabled} onClick={onPick}>
      {children}
      <span className="bw-ch-w"><b>{label}</b>{note && <span>{note}</span>}</span>
      {on && <KitIcon name="ok" className="bw-ch-ok" />}
    </button>
  );
}

export function Pro() {
  return <span className="bw-pro">PRO</span>;
}

export function Switch({ id, on, disabled, label, note, onChange }: {
  id: string;
  on: boolean;
  disabled?: boolean;
  label: ReactNode;
  note?: string;
  onChange: (on: boolean) => void;
}) {
  return (
    <label className="bw-sw" htmlFor={id}>
      <span><b>{label}</b>{note && <span id={`${id}-note`}>{note}</span>}</span>
      <input
        id={id} type="checkbox" role="switch" checked={on} disabled={disabled}
        aria-describedby={note ? `${id}-note` : undefined}
        onChange={(event) => onChange(event.target.checked)}
      />
    </label>
  );
}

export function Field({ id, label, note, children }: { id: string; label: string; note?: string; children: ReactNode }) {
  return (
    <div className="bw-fd">
      <label className="bw-lb" htmlFor={id}>{label}</label>
      {note && <p className="bw-nt">{note}</p>}
      {children}
    </div>
  );
}

/** A group of choices with its name. */
export function Group({ label, note, side, className, children }: {
  label: ReactNode;
  note?: string;
  side?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <div className="bw-fd" role="group" aria-labelledby={id}>
      <div className="bw-fd-h"><p className="bw-lb" id={id}>{label}</p>{side}</div>
      {note && <p className="bw-nt">{note}</p>}
      <div className={className ?? "bw-row"}>{children}</div>
    </div>
  );
}

export function Range({ id, label, min, max, value, disabled, onChange }: {
  id: string;
  label: string;
  min: number;
  max: number;
  value: number;
  disabled?: boolean;
  onChange: (value: number) => void;
}) {
  return (
    <div className="bw-rg">
      <label htmlFor={id}>{label}</label><output htmlFor={id}>{value}%</output>
      <input
        id={id} type="range" min={min} max={max} value={value} disabled={disabled} aria-valuetext={`${value}%`}
        onChange={(event) => onChange(Number(event.target.value))}
      />
    </div>
  );
}

/** Settings few people need: they stay folded, with a word on what is inside. */
export function More({ label, open, onToggle, children }: {
  label: string;
  open?: boolean;
  onToggle?: (open: boolean) => void;
  children: ReactNode;
}) {
  return (
    <details className="bw-more" open={open} onToggle={onToggle && ((event) => onToggle(event.currentTarget.open))}>
      <summary><KitIcon name="chev" /><span>{label}</span></summary>
      <div className="bw-more-in">{children}</div>
    </details>
  );
}

/** How wide the picture of a clip is drawn; its letters are made for this width. */
const DRAWN = 236;

/** The real picture of a clip as a print on paper. What is inside keeps its proportions at every size. */
export function Print({ children, className }: { children: ReactNode; className?: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);
  useLayoutEffect(() => {
    const node = box.current;
    if (!node) return;
    const measure = () => setScale(node.clientWidth / DRAWN || 1);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  return (
    <div ref={box} className={cn("bw-print", className)}>
      <div className="bw-print-in" style={{ width: DRAWN, transform: `scale(${scale})` }}>{children}</div>
    </div>
  );
}
