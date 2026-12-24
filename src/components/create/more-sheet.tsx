"use client";

/** ปรับเพิ่ม: five things that work and three links. Every row starts on "leave it as the example has it". */
import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { authenticatedFetch } from "@/lib/authenticated-fetch";
import { CREATE_PICTURE_COUNTS, type CreateAdjust } from "@/lib/create-page";
import { EditorStatus, type Handoff } from "./open-editor";
import { SoundButton } from "./sound";
import { ANSWER_WAIT_MS } from "./start-clip";

type Track = { kind: "system" | "user"; filename: string; title: string };

/** The library of `/api/music`, read when the sheet opens. The last list stays while the next one is on its way. */
export function useMusic() {
  const [tracks, setTracks] = useState<Track[]>([]);
  const read = useCallback(async () => {
    try {
      const response = await authenticatedFetch("/api/music", { cache: "no-store", signal: AbortSignal.timeout(ANSWER_WAIT_MS) });
      if (!response.ok) return;
      const body = await response.json() as { tracks?: Omit<Track, "kind">[]; userTracks?: Omit<Track, "kind">[] };
      const of = (kind: Track["kind"], list: Omit<Track, "kind">[] = []) => list.map(({ filename, title }) => ({ kind, filename, title }));
      setTracks([...of("system", body.tracks), ...of("user", body.userTracks)]);
    } catch {
      // Without the list the two choices that need no list still work.
    }
  }, []);
  return [tracks, read] as const;
}

const PICTURES = [["stock", "วิดีโอสต็อก"], ["mix", "ผสมสต็อกกับภาพ AI"], ["ai", "ภาพ AI ทั้งหมด"]] as const;
const SPEEDS = [["0.9", "ช้าลง 0.9"], ["1", "ปกติ 1"], ["1.1", "เร็วขึ้น 1.1"], ["1.2", "เร็ว 1.2"]] as const;
const TRANSITIONS = [["dissolve", "ค่อยๆ เปลี่ยน"], ["cut", "ตัดทันที"]] as const;
const AS_THE_CLIP = "ตามคลิปที่เลือก";

function Row({ name, label, first = AS_THE_CLIP, value, options, onChoose }: {
  name: string;
  label: string;
  first?: string;
  value: string;
  options: readonly (readonly [string, string])[];
  /** Empty = the first choice. */
  onChoose: (value: string) => void;
}) {
  return (
    <label className="cr-sh-field">
      <span className="cr-sh-label">{label}</span>
      <select name={name} value={value} onChange={(event) => onChoose(event.target.value)}>
        <option value="">{first}</option>
        {options.map(([option, words]) => <option key={option} value={option}>{words}</option>)}
      </select>
    </label>
  );
}

export function MoreSheet({ adjust, drawn, counted, ai, most, tracks, handoff, onChange, onEditor }: {
  /** The choices as they hold for this clip (`fitAdjust`). */
  adjust: CreateAdjust;
  /** A motion theme draws the pictures: they have no number. */
  drawn: boolean;
  /** The clip has its own number of pictures: the first choice keeps that one. */
  counted: boolean;
  /** This account can use AI pictures. */
  ai: boolean;
  /** The most pictures this clip can have. */
  most: number;
  tracks: Track[];
  handoff: Handoff;
  /** `undefined` = back to the first choice. */
  onChange: <K extends keyof CreateAdjust>(row: K, value: CreateAdjust[K] | undefined) => void;
  onEditor: () => void;
}) {
  const music = adjust.music === undefined ? "" : adjust.music === null ? "none" : `${adjust.music.kind}:${adjust.music.filename}`;
  const choices = [
    { value: "", words: AS_THE_CLIP, set: undefined, track: null },
    { value: "none", words: "ไม่ใส่เพลง", set: null, track: null },
    ...tracks.map((track) => ({
      value: `${track.kind}:${track.filename}`, words: track.title, set: { kind: track.kind, filename: track.filename }, track,
    })),
  ];
  const list = useRef<HTMLDivElement>(null);
  // The chosen track is in view when the sheet opens, also when the list arrives after it. Only the list moves.
  useEffect(() => {
    const box = list.current;
    const chosen = box?.querySelector("input:checked")?.closest(".cr-sh-opt");
    if (!box || !chosen) return;
    const from = chosen.getBoundingClientRect().top - box.getBoundingClientRect().top;
    box.scrollTop += from - (box.clientHeight - chosen.clientHeight) / 2;
  }, [tracks.length]);
  return (
    <>
      <Row
        name="pictures" label="ภาพ" value={adjust.pictures ?? ""}
        options={PICTURES.filter(([choice]) => choice === "stock" || ai)}
        onChoose={(value) => onChange("pictures", PICTURES.find(([choice]) => choice === value)?.[0])}
      />
      {!drawn && (
        <Row
          name="pictureCount" label="จำนวนภาพ" first={counted ? AS_THE_CLIP : "ตามจังหวะเสียง"} value={String(adjust.pictureCount ?? "")}
          options={CREATE_PICTURE_COUNTS.filter((count) => count <= most).map((count) => [String(count), String(count)] as const)}
          onChoose={(value) => onChange("pictureCount", value ? Number(value) : undefined)}
        />
      )}
      <fieldset>
        <legend className="cr-sh-label">เพลง</legend>
        <div ref={list} className="cr-sh-music">
          {choices.map(({ value, words, set, track }) => (
            <div key={value} className="cr-sh-opt">
              <label>
                <input type="radio" name="music" value={value} checked={music === value} onChange={() => onChange("music", set)} />
                <span>{words}</span>
              </label>
              {track && <SoundButton className="cr-sh-hear" url={`/api/music/${encodeURIComponent(track.filename)}`} label={`ฟังเพลง ${track.title}`} />}
            </div>
          ))}
        </div>
      </fieldset>
      <Row
        name="voiceSpeed" label="ความเร็วเสียง" value={String(adjust.voiceSpeed ?? "")} options={SPEEDS}
        onChoose={(value) => onChange("voiceSpeed", value ? Number(value) : undefined)}
      />
      <Row
        name="transition" label="เปลี่ยนภาพ" value={adjust.transition ?? ""} options={TRANSITIONS}
        onChoose={(value) => onChange("transition", TRANSITIONS.find(([choice]) => choice === value)?.[0])}
      />
      <div className="cr-sh-links">
        <button type="button" className="pk-lk" disabled={handoff.waiting} onClick={onEditor}>ใส่พิธีกร AI</button>
        <button type="button" className="pk-lk" disabled={handoff.waiting} onClick={onEditor}>ใช้เสียง ElevenLabs</button>
        <Link className="pk-lk" href="/styles">ดูสไตล์ทั้งหมด</Link>
      </div>
      <EditorStatus handoff={handoff} />
    </>
  );
}
