"use client";

/** เปลี่ยนเสียง: the voice of the account or of the chosen clip, and the Gemini voices with their stored samples. */
import type { CreatePageData, CreateTileData, CreateVoice } from "@/lib/create-page";
import { GEMINI_VOICES } from "@/lib/gemini-voices";
import { SoundButton } from "./sound";

export function geminiLabel({ id, gender }: (typeof GEMINI_VOICES)[number]): string {
  return `${id} ${gender === "Male" ? "เสียงผู้ชาย" : "เสียงผู้หญิง"}`;
}

/** Only the Gemini voices have a stored sample. Listening calls no voice service. */
export const voiceSample = (id: string) => `/create/voices/${id}.mp3`;

/** The brand's voice, or one of the account's own at another service: it is not one of the list below it. */
const hasOwnRow = (voice: CreateVoice) => voice.label === "เสียงแบรนด์ของฉัน" || voice.engine !== "gemini";
const same = (one: CreateVoice, other: CreateVoice) => one.engine === other.engine && one.id === other.id;

type VoiceRow = {
  value: string;
  label: string;
  /** As the listen button says it. */
  name: string;
  sample: string | null;
  /** What the person has chosen with this row; null = the voice of the chosen clip. */
  choice: string | null;
};

function voiceRows(tile: CreateTileData, data: CreatePageData): VoiceRow[] {
  const rows: VoiceRow[] = [];
  const row = (value: string, choice: string | null, voice: CreateVoice) => rows.push({
    value, choice, label: voice.label, name: voice.label, sample: voice.engine === "gemini" && voice.id ? voiceSample(voice.id) : null,
  });
  if (hasOwnRow(data.voice)) row("account", "account", data.voice);
  // The clip of the last time can have had a voice that is neither the account's nor one of the list.
  if (tile.voice && tile.voice.engine !== "gemini" && !same(tile.voice, data.voice)) row("clip", null, tile.voice);
  return rows.concat(GEMINI_VOICES.map((voice) => ({
    value: voice.id, choice: voice.id, label: geminiLabel(voice), name: voice.id, sample: voiceSample(voice.id),
  })));
}

/** The row of the voice the clip will be made with. */
function chosenVoice(voice: string | null, tile: CreateTileData, data: CreatePageData): string | null {
  if (voice && voice !== "account") return voice;
  const account = hasOwnRow(data.voice) ? "account" : data.voice.id;
  if (voice === "account" || !tile.voice || same(tile.voice, data.voice)) return account;
  return tile.voice.engine === "gemini" ? tile.voice.id : "clip";
}

export function VoiceSheet({ voice, tile, data, onChoose }: {
  voice: string | null;
  tile: CreateTileData;
  data: CreatePageData;
  onChoose: (voice: string | null) => void;
}) {
  const checked = chosenVoice(voice, tile, data);
  return (
    <fieldset>
      <legend className="sr-only">เสียง</legend>
      {voiceRows(tile, data).map(({ value, label, name, sample, choice }) => (
        <div key={value} className="cr-sh-opt">
          <label>
            <input
              type="radio" name="voice" value={value} checked={checked === value} onChange={() => onChoose(choice)}
              data-first={checked === value || undefined}
            />
            <span>{label}</span>
          </label>
          {sample && <SoundButton className="cr-sh-hear" url={sample} label={`ฟังเสียง ${name}`} />}
        </div>
      ))}
    </fieldset>
  );
}
