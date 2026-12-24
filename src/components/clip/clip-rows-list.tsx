"use client";

/** What the clip says, three rows at a time with the one that is said now among them. */
import { useState } from "react";
import Link from "next/link";
import { KitIcon } from "@/components/create/kit";
import type { ClipRowsListProps } from "./clip-props";
import "./clip.css";

const AT_ONCE = 3;
const NO_WORDS = "ไม่มีคำพูด";

export const clock = (seconds: number) => {
  const whole = Math.max(0, Math.floor(seconds));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
};

export function ClipRowsList({ rows, timeMs, onJump, editHref }: ClipRowsListProps) {
  // A little early, so a press on a row marks that row and not the one before it.
  const now = Math.max(0, rows.findLastIndex((row) => timeMs >= row.startMs - 50));
  const firstAt = (row: number) => Math.max(0, Math.min(rows.length - AT_ONCE, row - 1));
  /** The first row on screen while someone goes through the list with the keyboard: it stays under the focus. */
  const [held, setHeld] = useState<number | null>(null);
  const first = held === null ? firstAt(now) : Math.max(0, Math.min(rows.length - AT_ONCE, held));
  return (
    <div
      className="cl-rows pk-pp" role="group" aria-label="คำพูดในคลิป กดเพื่อฟังตรงนั้น"
      onFocus={(event) => { if (event.target.matches(":focus-visible")) setHeld((before) => before ?? first); }}
      onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setHeld(null); }}
    >
      {rows.slice(first, first + AT_ONCE).map((row, place) => {
        const words = row.text || NO_WORDS;
        const on = first + place === now;
        return (
          <div key={row.index} className={on ? "on" : undefined}>
            <button
              type="button" aria-current={on || undefined}
              onClick={() => {
                if (held !== null) setHeld(firstAt(first + place));
                onJump(row.startMs);
              }}
            >
              <small>{clock(row.startMs / 1_000)}</small>
              <span>{words}</span>
            </button>
            <Link href={editHref(row.startMs)} aria-label={`แก้ข้อความ: ${words}`}><KitIcon name="pen" />แก้</Link>
          </div>
        );
      })}
    </div>
  );
}
