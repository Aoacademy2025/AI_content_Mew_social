"use client";

/** The name of the clip, changed in place. Its size is that of the words around it. */
import { useState } from "react";
import { KitIcon } from "@/components/create/kit";
import type { ClipNameProps } from "./clip-props";
import "./clip.css";

const MOST_LETTERS = 80;

export function ClipName({ name, onRename }: ClipNameProps) {
  /** What stands in the field while it is changed. Null: nothing was typed. */
  const [typed, setTyped] = useState<string | null>(null);
  const finish = () => {
    const next = typed?.trim().slice(0, MOST_LETTERS);
    setTyped(null);
    if (next && next !== name) onRename(next);
  };
  const shown = typed ?? name;
  return (
    <label className="cl-name">
      <span className="sr-only">ชื่อคลิป แก้ได้</span>
      <KitIcon name="pen" />
      <span className="f">
        {/* The field is as wide as its words. */}
        <span aria-hidden="true">{shown || " "}</span>
        <input
          type="text" size={1} maxLength={MOST_LETTERS} autoComplete="off" spellCheck={false}
          value={shown}
          onChange={(event) => setTyped(event.target.value)}
          onFocus={(event) => event.target.select()}
          onBlur={finish}
          onKeyDown={(event) => {
            if ((event.key === "Enter" || event.key === "Escape") && !event.nativeEvent.isComposing) event.currentTarget.blur();
          }}
        />
      </span>
    </label>
  );
}
