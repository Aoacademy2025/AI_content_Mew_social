import { memo, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent } from "react";
import { pixel, revealZoom, visible, type Axis, type Part } from "@/lib/timeline-geometry";
import {
  type CaptionCard, type CommandPreview, type HeadlineCard, type FilmStrip, type MusicCard, type PictureCard, type TimelineCard,
  type TimelineEditorModel, type TimelineMove, type TimelineRowId, type TimelineRows, type TimelineSelection, type VoiceCard,
} from "./types";
import type { StripReader } from "./use-film-strip";
import { movement, type DragDisplay } from "./use-timeline-drag";

export const names = {
  pictures: "ภาพ", captions: "ซับ", headline: "พาดหัว", presenter: "พิธีกร", voice: "เสียงพูด", music: "เพลง",
};

export function RowName({ row, rows, model }: { row: TimelineRowId; rows: TimelineRows; model: TimelineEditorModel }) {
  const voice = model.music.voiceVolume;
  const shown = rows[row]?.shown ?? (row === "voice" && voice && !voice.available
    ? { ...voice, on: voice.value > 0, set: () => model.say(voice.reason) } : null);
  const audio = row === "music" || row === "voice";
  const on = row === "music" && rows === model.rows ? model.music.isOn : shown?.on;
  return <div className="tr-name" data-te-small>
    <span>{names[row]}</span>
    {shown && <button type="button" data-te-switch role="switch" aria-checked={on} aria-disabled={!shown.available}
      title={shown.reason ?? undefined} aria-label={names[row]}
      onClick={() => shown.available ? shown.set(!on) : model.say(shown.reason)}>
      <svg width="19" height="19" aria-hidden viewBox="0 0 20 20" fill="currentColor">
        {audio ? <path d="M2 7h4l6-5v16l-6-5H2zm12-2q7 5 0 10z" />
          : <path fillRule="evenodd" d="M1 10C5 1 15 1 19 10C15 19 5 19 1 10M7 10a3 3 0 1 0 6 0a3 3 0 1 0-6 0" />}
        {!on && <path d="M2 18L18 2" stroke="currentColor" strokeWidth="3" />}
      </svg>
    </button>}
  </div>;
}

function Tile({ film, src, time, x, width }: { film: StripReader; src: string; time: number; x: number; width: number }) {
  const tile = useRef<HTMLElement>(null);
  useEffect(() => {
    const node = tile.current!;
    return film.watch({ src, still: false, startSec: time }, url => {
      node.style.backgroundImage = url ? `url("${url}")` : "";
    });
  }, [film, src, time]);
  return <i ref={tile} style={{ left: x, width }} />;
}

/** Only decode cells on screen, even when a single picture fills many pages. */
function Frames({ film, strip, width, start, axis, scroll, phone, shift = 0 }: {
  film: StripReader; strip: FilmStrip; width: number; start: number; axis: Axis; scroll: number; phone: boolean; shift?: number;
}) {
  const count = Math.max(1, Math.round(width / (phone ? 50 : 34)));
  const unit = width / count;
  const first = Math.max(0, Math.floor((scroll - start) / unit));
  const last = Math.min(count, Math.ceil((scroll + axis.width - start) / unit));
  return <span className="tr-film" style={{ left: -shift }} aria-hidden>
    {Array.from({ length: last - first }, (_, i) => {
      const x = (first + i) * unit;
      return strip.still
        ? <i key={first + i} style={{ left: x, width: unit, backgroundImage: `url(${JSON.stringify(strip.src)})` }} />
        : <Tile key={first + i} film={film} src={strip.src} time={strip.startSec + x / axis.scale / 1000} x={x} width={unit} />;
    })}
  </span>;
}

// Decode once per source into 10 ms peaks. Keep only the envelope, not a long PCM buffer.
async function envelope(src: string, signal: AbortSignal) {
  const response = await fetch(src, { signal });
  if (!response.ok) return null;
  const bytes = await response.arrayBuffer();
  const sound = await new OfflineAudioContext(1, 1, 8000).decodeAudioData(bytes);
  const samples = sound.getChannelData(0);
  const peaks = new Float32Array(Math.ceil(samples.length / 80));
  let max = 0;
  for (let i = 0; i < samples.length; i++) {
    const value = Math.abs(samples[i]), at = Math.floor(i / 80);
    if (value > peaks[at]) peaks[at] = value;
    if (value > max) max = value;
  }
  return max ? peaks.map(n => n / max) : null;
}

function Wave({ card, axis, scroll, quiet, shift }: { shift: number; card: VoiceCard | MusicCard; axis: Axis; scroll: number; quiet: boolean }) {
  const [data, setData] = useState<Float32Array | null>(null);
  const { src } = card;
  useEffect(() => {
    if (!src) return;
    const abort = new AbortController();
    envelope(src, abort.signal).then(values => { if (!abort.signal.aborted) setData(values); }).catch(() => {});
    return () => abort.abort();
  }, [src]);
  const speech = "spoken" in card ? card.spoken : null;
  const offset = pixel(axis, card.startMs);
  const left = Math.max(0, Math.floor((scroll - offset) / 4) * 4);
  const width = Math.min((card.endMs - card.startMs) * axis.scale - left, axis.width + 4);
  let path = "", index = 0;
  for (let x = 1; x < width; x += 4) {
    const ms = (left + x) / axis.scale;
    while (speech && speech[index]?.endMs <= ms) index++;
    const sample = Math.floor(ms / 10);
    let peak = data?.[speech ? sample : sample % data.length];
    if (peak == null) peak = speech && (!speech[index] || speech[index].startMs > ms) ? 0 : (speech ? .68 : .36);
    const h = quiet ? 3 : 4 + peak * 44;
    path += `M${x} ${50 - h}v${h * 2}`;
  }
  return <svg aria-hidden style={{ left: left - shift, width }} className="tr-wave" viewBox={`0 0 ${Math.max(1, width)} 100`} preserveAspectRatio="none">
    <path d={path} stroke="currentColor" strokeWidth="2" />
  </svg>;
}

type Props = {
  model: TimelineEditorModel; rows: TimelineRows; row: TimelineRowId; selection: TimelineSelection | null;
  axis: Axis; scroll: number; phone: boolean; film: StripReader; mark: CommandPreview["mark"]; display: DragDisplay;
  onKey: (event: KeyboardEvent, row: TimelineRowId, card: TimelineCard, part: Part) => void;
};
function label(row: TimelineRowId, card: TimelineCard) {
  if (row === "music") return (card as MusicCard).title;
  if (row === "captions") return (card as CaptionCard).text || "ซับว่าง";
  if (row === "headline") return (card as HeadlineCard).text;
  if (row === "pictures") return String((card as PictureCard).number);
  return row === "presenter" ? names.presenter : "";
}

/** Only the cards involved in the gesture change. Their ids and focus survive it. */
function moving(rows: TimelineRows, change: TimelineMove): TimelineCard[] {
  if (change.row === "captions") {
    const cards = rows.captions.cards.slice();
    for (const patch of change.cards) {
      // A render can precede cancellation when a row has just lost cards.
      if (!cards[patch.index]) return rows.captions.cards;
      cards[patch.index] = { ...cards[patch.index], ...patch };
    }
    return cards;
  }
  if (change.row === "headline") return rows.headline.cards.map(c => ({ ...c, startMs: change.startMs ?? c.startMs, endMs: change.endMs }));
  return rows.pictures.cards.map((c, i, cards) => {
    if (c.windowIndex === change.leftIndex) return { ...c, endMs: change.timeMs };
    if (cards[i - 1]?.windowIndex === change.leftIndex) return { ...c, startMs: change.timeMs };
    return c;
  });
}

export const TimelineRow = memo(function TimelineRow({ model, rows, row, selection, axis, scroll, phone, film, mark, display, onKey }: Props) {
  const here = () => display.get()?.row === row ? display.get() : null;
  const readout = useSyncExternalStore(display.subscribe, here, here);
  const { shown } = rows[row]!;
  const cards = readout ? moving(rows, readout.change) : rows[row]!.cards;
  const quiet = row === "music" && rows === model.rows ? !model.music.isOn : shown?.on === false;
  const selected = selection?.row === row ? cards.findIndex(c => c.id === selection.id) : -1;
  const range = visible<TimelineCard>(cards, axis, scroll);
  const track = useRef<HTMLDivElement>(null);
  const pendingFocus = useRef<string | null>(null);
  // Selection can seek outside the rendered range. Wait for the scroll to
  // mount the requested card, without taking focus on unrelated selections.
  useLayoutEffect(() => {
    const id = pendingFocus.current;
    if (!id || selected < 0 || cards[selected].id !== id) return;
    const next = track.current?.querySelector<HTMLButtonElement>(`.tr-card[data-card-id="${CSS.escape(id)}"]`);
    if (next) {
      pendingFocus.current = null;
      next.focus({ preventScroll: true });
    }
  }, [cards, selected, scroll, axis]);
  const add = row === "music" ? "music" : row === "headline" ? "headline" : null;
  const out = !range.length && (row === "headline" || row === "presenter")
    ? cards.find(card => pixel(axis, card.startMs) >= scroll + axis.width) ?? cards.at(-1) : undefined;
  const back = out && pixel(axis, out.endMs) <= scroll;
  return <div ref={track} className="tr-row" data-track={row} data-quiet={quiet || undefined}>
    {out && <button type="button" data-te-card className="tr-away"
      style={{ left: scroll + (back ? 10 : axis.width - 10), translate: back ? undefined : "-100% 0" }}
      onClick={() => {
        const time = model.transport.clock.now();
        model.select({ row, id: out.id });
        if (time >= out.startMs && time < out.endMs) model.transport.seek(out.startMs);
      }}>
      <svg aria-hidden width="16" height="16" viewBox="0 0 20 20" style={{ scale: back ? "-1 1" : undefined }}>
        <path fill="currentColor" d="M2 8h8V3l8 7-8 7v-5H2Z" />
      </svg>
      {names[row]} {Math.floor(out.startMs / 60000)}:{String(Math.floor(out.startMs / 1000) % 60).padStart(2, "0")}
    </button>}
    {!cards.length && add && <button type="button" className="tr-add" data-te-card style={{ left: scroll + 8 }}
      onClick={() => model.panel.open(add)}>+ เพิ่ม{names[row]}</button>}
    {range.map(({ first, last, band }) => {
      const chosen = selected >= first && selected <= last;
      const card = cards[chosen ? selected : first];
      const left = pixel(axis, cards[first].startMs);
      const width = Math.max(1, (cards[last].endMs - cards[first].startMs) * axis.scale - (band ? 0 : 2));
      // visible() includes the trailing gap. Tabbing to a button hidden
      // entirely before the strip scrolls back and unmounts later cards.
      if (left + width <= scroll) return null;
      const picture = row === "pictures" ? card as PictureCard : null;
      const text = label(row, card);
      const title = [names[row], row === "captions" ? (card as CaptionCard).number : "", text, card.byAgent ? "AI แก้" : ""].filter(Boolean).join(" ");
      const offset = Math.max(0, scroll - left);
      const room = Math.min(width - offset, axis.width);
      // A wide card may extend beyond both sides of the visible window. Keep
      // keyboard focus on the visible portion without shifting the playhead.
      const crop = width > axis.width;
      const shift = crop ? offset : 0;
      const full = `${title} · ${((card.endMs - card.startMs) / 1000).toFixed(1)} วิ`;
      const choose = () => {
        model.select({ row, id: card.id });
        if (band) model.view.setZoom(revealZoom(axis, model.view.zoom, card));
      };
      const grip = phone ? 15 : 11;
      const afterGrip = row === selection?.row && first === selected + 1 && cards[selected]?.moves.end;
      const beforeGrip = row === selection?.row && last === selected - 1 && cards[selected]?.moves.start;
      const extra = afterGrip ? grip : 0;
      const textRoom = room - extra - (beforeGrip ? grip : 0);
      return <div key={cards[first].id} className="tr-slot" style={{ left, width }} data-picked={chosen || undefined}>
        <button type="button" data-te-card className="tr-card data-te-card" data-card-id={card.id} data-row={row}
          data-band={band || undefined} data-off={picture?.enabled === false || undefined}
          aria-pressed={chosen} aria-label={full} title={full}
          style={crop ? { left: shift, width: room } : undefined}
          onClick={event => { if (!event.detail) choose(); }}
          onKeyDown={event => {
            if (event.key === "ArrowUp" || event.key === "ArrowDown") {
              event.preventDefault();
              const next = cards[(chosen ? selected : first) + (event.key === "ArrowUp" ? -1 : 1)];
              if (next) {
                pendingFocus.current = next.id;
                model.select({ row, id: next.id });
              }
            } else onKey(event, row, card, "whole");
          }}>
          {picture?.strip && !band && <Frames film={film} strip={picture.strip} shift={shift} width={width} start={left} axis={axis} scroll={scroll} phone={phone} />}
          {(row === "voice" || row === "music") && <Wave key={(card as VoiceCard).src} card={card as VoiceCard | MusicCard} axis={axis} scroll={scroll} quiet={quiet} shift={shift} />}
          {chosen && band && <i className="tr-band-pick" style={{ left: pixel(axis, card.startMs) - left - shift }} />}
          {!band && text && textRoom >= (picture ? 16 + text.length * 9 : phone ? 50 : 36) &&
            <span data-te-dots className="tr-text" data-waits={picture?.waits || undefined}
              style={{ marginLeft: offset - shift + extra, maxWidth: textRoom }}>{text}</span>}
          {card.byAgent && room >= 80 && <span className="tr-ai">AI แก้</span>}
        </button>
        {chosen && !band && (["start", "end"] as const).map(edge => {
          const able = movement(rows, row, card, edge);
          if (!able) return null;
          const start = edge === "start";
          const x = left - scroll + (start ? 0 : width);
          if (x < 0 || x > axis.width) return null;
          const inward = Math.max(0, (phone ? 46 : 40) - (start ? x : axis.width - x));
          return <button key={edge} type="button" className="tr-edge data-te-card" data-te-card data-edge={edge}
            data-card-id={card.id} data-row={row} aria-disabled={!able.available}
            aria-label={`${start ? "จุดเริ่ม" : "จุดจบ"} ${title}`} title={able.reason ?? full}
            style={start ? { right: `calc(100% - ${inward}px)` } : { left: `calc(100% - ${inward}px)` }}
            onClick={event => { if (!event.detail && !able.available) model.say(able.reason); }}
            onKeyDown={event => onKey(event, row, card, edge)}>
            <i style={start ? { right: Math.min(inward, 28) } : { left: Math.min(inward, 28) }} />
          </button>;
        })}
      </div>;
    })}
    {mark?.row === row && pixel(axis, mark.endMs) > scroll && pixel(axis, mark.startMs) < scroll + axis.width && <div className="tr-mark" style={{ left: pixel(axis, mark.startMs), width: (mark.endMs - mark.startMs) * axis.scale }}>
      {mark.strip && <Frames film={film} strip={mark.strip} width={(mark.endMs - mark.startMs) * axis.scale}
        start={pixel(axis, mark.startMs)} axis={axis} scroll={scroll} phone={phone} />}
      {mark.words && <b>{mark.words}</b>}
    </div>}
    {readout?.row === row && <div className="tr-change" style={{
      left: pixel(axis, readout.part === "whole" ? readout.from : Math.min(readout.from, readout.at)),
      width: (readout.part === "whole" ? readout.length : Math.abs(readout.at - readout.from)) * axis.scale,
    }} />}
  </div>;
});
