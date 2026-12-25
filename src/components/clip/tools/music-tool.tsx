"use client";

/** เพลง: none, three loudnesses, and another track from the listening list of Create. */
import { useEffect, useId, useState } from "react";
import { useMusic } from "@/components/create/more-sheet";
import { MusicList } from "@/components/create/music-list";
import { stopSound } from "@/components/create/sound";
import { backgroundMusicTrackFilename, backgroundMusicTrackPath } from "@/lib/background-music";
import type { ClipTool, MusicToolProps } from "../clip-props";
import { Seg } from "./seg";
import "./tools.css";

const VOLUMES = [
  { value: "soft", words: "เบาๆ", volume: 0.06 },
  { value: "mid", words: "พอดี", volume: 0.12 },
  { value: "loud", words: "ดังชัด", volume: 0.25 },
] as const;

/** The music of the clip as it was made, when it is no file of the library: it plays, and no choice stands for it. */
const ownMusic = ({ value, changed, baseHasMusic }: MusicToolProps["music"]) => value.track === null && !changed && baseHasMusic;
const loudness = ({ value }: MusicToolProps["music"]) => VOLUMES.find(({ volume }) => Math.abs(volume - value.volume) < 0.001);
const marked = (music: MusicToolProps["music"]) =>
  music.value.track !== null ? loudness(music)?.value ?? null : ownMusic(music) ? null : "off" as const;

/** "Pop-Happy-Groovy" breaks at every hyphen in the narrow column: with spaces a line takes as many words as fit. */
const withSpaces = (title: string) => title.replace(/(\p{L})-(?=\p{L})/gu, "$1 ");

function MusicPanel({ music, allowed, onChange }: MusicToolProps) {
  if (!allowed) return <div className="tl tl-music"><p>คลิปนี้เปลี่ยนเพลงไม่ได้</p></div>;
  return <MusicChoices music={music} onChange={onChange} />;
}

function MusicChoices({ music, onChange }: Pick<MusicToolProps, "music" | "onChange">) {
  const [tracks, read] = useMusic();
  const [open, setOpen] = useState(false);
  const title = useId();
  const listId = useId();
  useEffect(() => { void read(); }, [read]);
  // Nothing plays on behind a closed panel.
  useEffect(() => () => stopSound(), []);
  const none = music.value.track === null;
  const playing = backgroundMusicTrackFilename(music.value.track);
  return (
    <div className="tl tl-music">
      <h2 id={title}>เพลงคลอ</h2>
      <Seg
        className="tl-seg tl-stack" labelledBy={title} chosen={marked(music)}
        choices={[
          { value: "off" as const, face: <span>ไม่ใส่เพลง</span> },
          // Without a track a loudness changes nothing.
          ...VOLUMES.map(({ value, words }) => ({ value, face: <span>{words}</span>, shut: none })),
        ]}
        onChoose={(value) => onChange(value === "off" ? { track: null } : { volume: VOLUMES.find((one) => one.value === value)!.volume })}
      />
      {tracks.length > 0 && (
        <button
          type="button" className="pk-lk" aria-expanded={open} aria-controls={open ? listId : undefined}
          onClick={() => {
            if (open) stopSound();
            setOpen(!open);
          }}
        >
          เปลี่ยนเพลง
        </button>
      )}
      {open && (
        <div id={listId} ref={(node) => node?.scrollIntoView({ block: "nearest" })}>
          <MusicList
            name={listId}
            lines={tracks.map((track) => ({ value: `${track.kind}:${track.filename}`, words: withSpaces(track.title), whole: track.title, track }))}
            chosen={playing ? `${playing.kind}:${playing.filename}` : ""}
            onChoose={({ track }) => {
              const path = backgroundMusicTrackPath(track.filename, track.kind);
              if (path) onChange({ track: path });
            }}
          />
        </div>
      )}
    </div>
  );
}

export const musicTool: ClipTool<MusicToolProps> = {
  Panel: MusicPanel,
  now: ({ music, allowed }) => {
    if (!allowed) return "";
    const chosen = marked(music);
    return chosen === "off" ? "ไม่ใส่" : VOLUMES.find((one) => one.value === chosen)?.words ?? "";
  },
};
