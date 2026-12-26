"use client";

/** One line of the script on the edit page, and the open one with its words and its picture. */
import { memo, useEffect, useMemo, useRef, useState, type ComponentType, type ReactNode, type Ref } from "react";
import { flushSync } from "react-dom";
import Link from "next/link";
import type { ClipPicture, ClipRow } from "@/app/(dashboard)/video-editor/_v2/clip-session-types";
import { KitIcon } from "@/components/create/kit";
import type { PictureUnderWay } from "./use-row-picture";

// ── The printed dots on the red ────────────────────────────────────────────

type Pair = [number, number];

/** Dots on a grid that leans, larger toward the lower left. `size`: the radius at a place; under half a unit there is none. */
function dots(width: number, height: number, first: Pair, step: Pair, size: (x: number, y: number) => number): string {
  const all: string[] = [];
  const reach = Math.ceil((width + height) / Math.hypot(...step)) + 2;
  for (let along = -reach; along <= reach; along += 1) {
    for (let across = -reach; across <= reach; across += 1) {
      const x = first[0] + along * step[0] + across * step[1];
      const y = first[1] + along * step[1] - across * step[0];
      if (x < -15 || x > width || y < 0 || y > height + 16) continue;
      const r = size(x, y);
      if (r < .5) continue;
      all.push(`M${(x - r).toFixed(1)} ${y.toFixed(1)}a${r.toFixed(1)} ${r.toFixed(1)} 0 1 0 ${(2 * r).toFixed(1)} 0a${r.toFixed(1)} ${r.toFixed(1)} 0 1 0 ${(-2 * r).toFixed(1)} 0`);
    }
  }
  return all.join("");
}

const SLOT_DOTS = dots(838, 148, [-5.3, 19.1], [3.48, 6.96], (x, y) => -.07 + .0025 * x + .0262 * y - .0000788 * x * y + .0000687 * y * y);
const FRAME_DOTS = dots(430, 340, [-6.6, 9.7], [3.83, 7.57], (x, y) => .173 + .0005 * x + .0217 * y - .000041 * x * y - .000014 * y * y);

/** The dots of the red frame around the clip. */
export const FrameDots = () => (
  <svg viewBox="0 0 430 340" aria-hidden="true"><path fill="#cf290e" d={FRAME_DOTS} /></svg>
);

/** The present line is pulled out of the clip like a strip of paper; under it the red poster shows. */
const MARK = (
  <div className="ed-mark" aria-hidden="true">
    <i className="ed-slot"><b><svg viewBox="0 0 838 148" preserveAspectRatio="xMinYMax slice"><path fill="#cf290e" d={SLOT_DOTS} /></svg></b></i>
    <i className="ed-tape" />
    <i className="ed-lamp" />
  </div>
);

// ── The small picture ──────────────────────────────────────────────────────

/** A moving picture is loaded only while its line is near the part of the list that can be seen. */
function RowPicture({ picture, changes }: { picture: ClipPicture | null; changes: boolean }) {
  const place = useRef<HTMLSpanElement>(null);
  const [near, setNear] = useState(false);
  const moves = picture !== null && !picture.still;
  useEffect(() => {
    if (!moves || !place.current) return;
    const watch = new IntersectionObserver(([entry]) => setNear(entry.isIntersecting), { rootMargin: "300px 0px" });
    watch.observe(place.current);
    return () => watch.disconnect();
  }, [moves]);
  return (
    <span ref={place} className="ed-pic" data-none={picture ? undefined : ""} aria-hidden="true">
      {/* eslint-disable-next-line @next/next/no-img-element -- a file of the clip, already small on screen */}
      {picture?.still && <img src={picture.src} alt="" loading="lazy" decoding="async" draggable={false} />}
      {moves && near && <video src={`${picture.src}#t=${picture.atSec ?? 0.1}`} preload="metadata" muted playsInline disablePictureInPicture tabIndex={-1} />}
      {changes && <i className="ed-dot" />}
    </span>
  );
}

// ── The words ──────────────────────────────────────────────────────────────

const letters = (text: string) => text.replace(/\s+/g, "");

/** What the page is told. Stays the same function all the time, so a line is drawn again only when it changes itself. */
export type RowActs = {
  jump: (index: number, byKeyboard: boolean) => void;
  type: (index: number, text: string) => void;
  typing: (index: number, on: boolean) => void;
  pictures: (index: number) => void;
};

function RowWords({ row, acts, field }: { row: ClipRow; acts: RowActs; field: Ref<HTMLTextAreaElement> }) {
  // The clip keeps the words without the spaces between its cards. While somebody types, their own spaces stay on screen.
  const [typed, setTyped] = useState<string | null>(null);
  const [composing, setComposing] = useState(false);
  const text = typed !== null && (composing || letters(typed) === letters(row.text)) ? typed : row.text;
  return (
    <div className="ed-tx ed-words">
      <span aria-hidden="true">{text || "ไม่มีคำพูด"}{"\u200b"}</span>
      <textarea
        ref={field}
        lang="th"
        rows={1}
        value={text}
        spellCheck={false}
        autoComplete="off"
        enterKeyHint="done"
        aria-label="ข้อความของช่วงนี้ แก้ได้"
        placeholder="ไม่มีคำพูด"
        onFocus={() => acts.typing(row.index, true)}
        onBlur={() => { setTyped(null); setComposing(false); acts.typing(row.index, false); }}
        onCompositionStart={() => setComposing(true)}
        onCompositionEnd={() => setComposing(false)}
        onChange={(event) => {
          const next = event.target.value.replace(/\s*\n\s*/g, " ");
          setTyped(next);
          acts.type(row.index, next);
        }}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          // On a phone the buttons of the line are away while somebody writes. With Tab they are the next ones.
          if (event.key === "Tab") return flushSync(() => acts.typing(row.index, false));
          if (event.key !== "Enter" && event.key !== "Escape") return;
          event.preventDefault();
          // Escape ends the writing and nothing else.
          event.stopPropagation();
          event.currentTarget.blur();
        }}
      />
    </div>
  );
}

// ── The line ───────────────────────────────────────────────────────────────

type EditRowProps = {
  row: ClipRow;
  /** The present line. */
  open: boolean;
  typing: boolean;
  /** "เปลี่ยนภาพ" is there. */
  pictures: boolean;
  /** Another picture is on its way for this line. */
  coming: PictureUnderWay["kind"] | null;
  /** An AI picture was ordered for this line, and nobody has put it in yet. */
  ordered: boolean;
  /** The tag "AI แก้", for a line an AI agent changed. */
  Tag: ComponentType | null;
  /** "อยากเปลี่ยนเสียงพูดด้วย". Null for an uploaded clip: its voice is the person's own. */
  voiceHref: string | null;
  field: Ref<HTMLTextAreaElement>;
  acts: RowActs;
  /** The pictures to choose from, when they are open. */
  picker: ReactNode;
};

/** Keeps the keyboard of a phone open: the press does not take the focus away from the words. */
export const keepWriting = {
  onPointerDown: (event: { preventDefault: () => void }) => event.preventDefault(),
  onMouseDown: (event: { preventDefault: () => void }) => event.preventDefault(),
};

/** Under the open field: what typing here does not change, and the way to a new voice. */
export function VoiceNote({ href }: { href: string | null }) {
  return (
    <p className="ed-voice">
      <span>แก้เฉพาะซับ เสียงพูดเหมือนเดิม</span>
      {href && <Link className="pk-lk" href={href} {...keepWriting}>อยากเปลี่ยนเสียงพูดด้วย</Link>}
    </p>
  );
}

/** In the words of the picker. */
const COMING = { ai: "กำลังสร้าง", file: "กำลังอัปโหลด", stock: "เปลี่ยนภาพ" } as const;
const ORDERED = "ภาพ AI ที่สั่งไว้ยังไม่ได้ใส่";

function rowTime(ms: number) {
  const tenths = Math.round(ms / 100);
  return `${Math.floor(tenths / 600)}:${String(Math.floor(tenths / 10) % 60).padStart(2, "0")}.${tenths % 10}`;
}

function Row({ row, open, typing, pictures, coming, ordered, Tag, voiceHref, field, acts, picker }: EditRowProps) {
  const timing = (
    <p className="ed-range">
      <b>ช่วง {String(row.index + 1).padStart(2, "0")}</b>
      <span>{rowTime(row.startMs)} – {rowTime(row.endMs)}</span>
    </p>
  );
  const picture = <RowPicture picture={row.picture} changes={coming !== null} />;
  const said = coming && coming !== "stock" && <span className="sr-only">{COMING[coming]}</span>;
  if (!open) {
    return (
      <li className="ed-row" data-row={row.index}>
        <div className="ed-line">
          <button
            type="button"
            className="ed-hit"
            aria-label={`ไปที่ ${row.text || "ไม่มีคำพูด"}`}
            {...keepWriting}
            onClick={(event) => acts.jump(row.index, event.detail === 0)}
          />
          {picture}
          <div className="ed-body">
            {timing}
            <p className="ed-tx" data-none={row.text ? undefined : ""}>{row.text || "ไม่มีคำพูด"}{Tag && <> <Tag /></>}</p>
            {ordered && <p className="ed-ord">{ORDERED}</p>}
            {said}
          </div>
        </div>
      </li>
    );
  }
  return (
    <li className="ed-row on" data-row={row.index} aria-current="true">
      {MARK}
      <div className="ed-line">
        {picture}
        <div className="ed-body">
          {timing}
          <RowWords row={row} acts={acts} field={field} />
          <div className="ed-acts">
            <button
              type="button"
              className="ed-a2"
              data-pen=""
              onPointerDown={(event) => { if (typing) event.preventDefault(); }}
              onMouseDown={(event) => { if (typing) event.preventDefault(); }}
              onClick={(event) => {
                const words = event.currentTarget.closest("li")?.querySelector("textarea");
                if (typing) return words?.blur();
                words?.focus({ preventScroll: true });
                words?.setSelectionRange(words.value.length, words.value.length);
              }}
            >
              <KitIcon name={typing ? "ok" : "pen"} /><span>{typing ? "เสร็จแล้ว" : "แก้ข้อความ"}</span>
            </button>
            {pictures && (
              <button type="button" className="ed-a2" data-swap="" aria-expanded={picker !== null} onClick={() => acts.pictures(row.index)}>
                <KitIcon name="swap" /><span>เปลี่ยนภาพ</span>
              </button>
            )}
            {coming && (pictures ? said : <p className="ed-a2" aria-busy="true"><i className="ed-dot" />{COMING[coming]}</p>)}
            {/* The picker says it itself. */}
            {ordered && !picker && (pictures
              ? <button type="button" className="pk-lk ed-ord" onClick={() => acts.pictures(row.index)}>{ORDERED}</button>
              : <p className="ed-ord">{ORDERED}</p>)}
            {Tag && <Tag />}
            <VoiceNote href={voiceHref} />
          </div>
        </div>
      </div>
      {picker && <div className="ed-alt">{picker}</div>}
    </li>
  );
}

const samePicture = (a: ClipPicture | null, b: ClipPicture | null) => a === b || (a?.src === b?.src && a?.still === b?.still && a?.atSec === b?.atSec);
const looksSame = (a: ClipRow, b: ClipRow) => a.index === b.index && a.text === b.text && samePicture(a.picture, b.picture);

/** Every change of a word makes a new list of rows. A closed line that looks the same is not drawn again. */
const EditRow = memo(Row, (a, b) =>
  !a.open && !b.open
    ? looksSame(a.row, b.row) && a.coming === b.coming && a.ordered === b.ordered && a.Tag === b.Tag && a.acts === b.acts
    : (Object.keys(b) as (keyof EditRowProps)[]).every((key) => a[key] === b[key]));

// ── All of them ────────────────────────────────────────────────────────────

type OpenLine = Pick<EditRowProps, "typing" | "pictures" | "voiceHref" | "field" | "picker"> & { index: number };
type EditRowsProps = {
  /** A line without a picture of its own (the presenter, somebody's own film) shows its moment of the clip. */
  rows: readonly ClipRow[];
  /** The present line and what belongs to it. Null without lines. */
  open: OpenLine | null;
  /** The lines an AI agent changed. */
  marked: ReadonlySet<number>;
  /** By window, not by line. */
  underWay: ReadonlyMap<number, PictureUnderWay>;
  /** By window too. */
  ordered: ReadonlySet<number>;
  Tag: ComponentType;
  acts: RowActs;
};
const comingTo = ({ windowIndex }: ClipRow, underWay: EditRowsProps["underWay"]) => (windowIndex !== null && underWay.get(windowIndex)?.kind) || null;
const isOrdered = ({ windowIndex }: ClipRow, ordered: EditRowsProps["ordered"]) => windowIndex !== null && ordered.has(windowIndex);

/** A press or a letter changes one line. In a clip of ten minutes the groups without it are not even gone through. */
const GROUP = 10;
const Group = memo(function Group({ rows, open, marked, underWay, ordered, Tag, acts }: EditRowsProps) {
  return rows.map((row) => {
    const mine = open?.index === row.index ? open : null;
    return (
      <EditRow
        key={row.index} row={row} open={mine !== null} typing={mine?.typing ?? false} pictures={mine?.pictures ?? false}
        coming={comingTo(row, underWay)} ordered={isOrdered(row, ordered)} Tag={marked.has(row.index) ? Tag : null} voiceHref={mine?.voiceHref ?? null} field={mine?.field ?? null} acts={acts} picker={mine?.picker ?? null}
      />
    );
  });
}, (a, b) =>
  !a.open && !b.open && a.Tag === b.Tag && a.acts === b.acts && a.rows.length === b.rows.length
  && a.rows.every((row, place) => looksSame(row, b.rows[place]) && a.marked.has(row.index) === b.marked.has(row.index)
    && comingTo(row, a.underWay) === comingTo(b.rows[place], b.underWay)
    && isOrdered(row, a.ordered) === isOrdered(b.rows[place], b.ordered)));

export function EditRows({ rows: given, film, open, ...rest }: EditRowsProps & { film: string | null }) {
  const rows = useMemo(() => !film ? given : given.map((row) => row.picture ? row
    : { ...row, picture: { src: film, still: false, atSec: (row.startMs + row.endMs) / 2_000 } }), [given, film]);
  const groups = Array.from({ length: Math.ceil(rows.length / GROUP) }, (_, place) => rows.slice(place * GROUP, (place + 1) * GROUP));
  return (
    <ol>
      {groups.map((lines, place) => (
        <Group key={place} rows={lines} open={lines.some((row) => row.index === open?.index) ? open : null} {...rest} />
      ))}
    </ol>
  );
}
