"use client";

/** The listening list: one line for each choice, a track with a button to hear it. For ปรับเพิ่ม of Create and เพลง of a clip. */
import { useEffect, useRef } from "react";
import { SoundButton } from "./sound";
import "./sheets.css";

/** `whole`: shown on hover, where there may be no room for all the words. */
export type MusicLine = { value: string; words: string; whole?: string; track: { filename: string; title: string } | null };

export function MusicList<Line extends MusicLine>({ lines, chosen, name, onChoose }: {
  lines: readonly Line[];
  /** The value of the marked line. One that no line has marks none. */
  chosen: string;
  /** The name of the group: two lists on one page need two. */
  name: string;
  onChoose: (line: Line) => void;
}) {
  const list = useRef<HTMLDivElement>(null);
  // The chosen track is in view when the list opens, also when the tracks arrive after it. Only the list moves.
  useEffect(() => {
    const box = list.current;
    const marked = box?.querySelector("input:checked")?.closest(".cr-sh-opt");
    if (!box || !marked) return;
    const from = marked.getBoundingClientRect().top - box.getBoundingClientRect().top;
    box.scrollTop += from - (box.clientHeight - marked.clientHeight) / 2;
  }, [lines.length]);
  return (
    <div ref={list} className="cr-sh-music">
      {lines.map((line) => (
        <div key={line.value} className="cr-sh-opt">
          <label title={line.whole}>
            <input type="radio" name={name} value={line.value} checked={chosen === line.value} onChange={() => onChoose(line)} />
            <span>{line.words}</span>
          </label>
          {line.track && <SoundButton className="cr-sh-hear" url={`/api/music/${encodeURIComponent(line.track.filename)}`} label={`ฟังเพลง ${line.track.title}`} />}
        </div>
      ))}
    </div>
  );
}
