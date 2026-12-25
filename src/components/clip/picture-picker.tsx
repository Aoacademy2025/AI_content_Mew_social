"use client";

/** "เปลี่ยนภาพ" of the edit page: other pictures for one row. The page gives it the place under the open row. */
import Link from "next/link";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { KitIcon, type KitIconName } from "../create/kit";
import { useClipsMayPlay, useMedia } from "../create/use-calm";
import { AiPictureQuestion } from "./ai-picture-question";
import type { PicturePickerProps } from "./clip-props";
import "./picture-picker.css";
import { FIRST, OWN_FILES, useRowPicture, type StockPicture, type Trouble } from "./use-row-picture";

/** Places kept while pictures are looked for. */
const WAITING = 6;
const STEPS: Record<string, (at: number, last: number) => number> = {
  ArrowRight: (at, last) => at < last ? at + 1 : 0, ArrowDown: (at, last) => at < last ? at + 1 : 0,
  ArrowLeft: (at, last) => at > 0 ? at - 1 : last, ArrowUp: (at, last) => at > 0 ? at - 1 : last,
  Home: () => 0, End: (_, last) => last,
};

/** The round tick of the design. */
const Tick = () => (
  <svg className="pic-ok" viewBox="0 0 48 48" aria-hidden="true">
    <circle cx="24" cy="24" r="20" fill="var(--pk-paper)" stroke="var(--pk-ink)" strokeWidth="4" />
    <path d="M12 26l5-5 5 5.500L31 15l5 5-14 15z" fill="var(--pk-action)" />
    <path d="M14 24l5-5 5 5.500L33 13l5 5-14 15z" fill="var(--pk-ink)" />
  </svg>
);

/** `atSec`: one moment of the whole clip. It stands still. */
type Tile = { id: string; name: string; still: string; film: string | null; atSec?: number; choose: () => void };

function Picture({ tile: { still, film, atSec }, plays }: { tile: Tile; plays: boolean }) {
  return (
    <>
      {still
        // eslint-disable-next-line @next/next/no-img-element -- small pictures of the stock libraries and files of the clip
        ? <img src={still} alt="" draggable={false} />
        : film && <video src={atSec === undefined ? film : `${film}#t=${atSec}`} muted playsInline preload="metadata" tabIndex={-1} aria-hidden="true" />}
      {plays && film && atSec === undefined && <video src={film} muted autoPlay loop playsInline tabIndex={-1} aria-hidden="true" />}
    </>
  );
}

/** Another way to a picture. `busy`: its words while it is under way; `off`: something is. */
function Action({ name, icon, busy, off, onPress }: { name: string; icon: KitIconName; busy: string | null; off: boolean; onPress: () => void }) {
  return (
    <button type="button" className="pic-act" aria-disabled={off || undefined} onClick={() => { if (!off) onPress(); }}>
      {busy ? <i className="pic-dot" /> : <KitIcon name={icon} />}
      <span>{busy ?? name}</span>
    </button>
  );
}

export function PicturePicker(props: PicturePickerProps) {
  const { accountId, row, window: span, rights, onClose } = props;
  const panel = useRef<HTMLDivElement>(null);
  const strip = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const file = useRef<HTMLInputElement>(null);
  const note = useRef<HTMLDivElement>(null);
  const picture = useRowPicture(props, panel);
  const { pictures, noPictures, work, trouble, stop } = picture;
  const [asking, setAsking] = useState(false);
  /** The picture that has the one Tab stop, and the one that moves. */
  const [stopAt, setStopAt] = useState<string | null>(null);
  const [moving, setMoving] = useState<string | null>(null);
  const mayPlay = useClipsMayPlay();
  const phone = useMedia("(max-width: 760px)");

  useEffect(() => {
    if (trouble) note.current?.scrollIntoView({ block: "nearest" });
  }, [trouble]);

  const first = span.first.state === "shown" ? span.picture : span.first.state === "there" ? span.first.picture : null;
  const stockTile = (one: StockPicture): Tile => ({
    id: one.id, name: one.title || row.keyword || "", still: one.thumb, film: one.videoUrl, choose: () => picture.choose(one),
  });
  const tiles: Tile[] = [
    // Also when there is nothing to show of it: a scene drawn by code that is not in the film.
    ...span.first.state !== "gone" ? [{
      id: FIRST, name: "ภาพเดิม", still: first?.still ? first.src : "", film: first && !first.still ? first.src : null, atSec: first?.atSec,
      choose: picture.original,
    }] : [],
    ...(pictures ?? []).map(stockTile),
  ];
  const chosen = span.first.state === "shown" ? FIRST : picture.chosen;
  const tabStop = [stopAt, chosen, tiles[0]?.id].find((id) => tiles.some((tile) => tile.id === id));

  const walk = (event: KeyboardEvent) => {
    const at = tiles.findIndex((tile) => tile.id === tabStop);
    const to = STEPS[event.key]?.(at, tiles.length - 1);
    if (to === undefined) return;
    event.preventDefault();
    strip.current?.querySelectorAll<HTMLElement>("[role=radio]")[to]?.focus();
  };
  /** The button that was pressed goes away with the words beside it: the focus stays in the picker. */
  const once = (again: () => void) => () => {
    panel.current?.focus({ preventScroll: true });
    again();
  };
  const help = ({ again, press = "ลองอีกครั้ง", plans }: Trouble) => (
    <>
      {again && <button type="button" className="pk-lk" onClick={once(again)}>{press}</button>}
      {plans && <Link className="pk-lk" href="/pricing">ดูแพ็กเกจ</Link>}
    </>
  );
  const uploading = work?.kind === "file" ? "กำลังอัปโหลด" : null;
  const making = work?.kind === "ai" ? "กำลังสร้าง" : null;
  const waits = trouble?.press !== undefined;
  const say = (
    <div ref={note} className="pic-say">
      <p role="status" className={trouble ? undefined : "sr-only"}>{trouble?.words ?? uploading ?? making}</p>
      {trouble && help(trouble)}
    </div>
  );

  return (
    <>
      <div ref={panel} className="pic" tabIndex={-1} onKeyDown={(event) => {
        if (event.key !== "Escape" || event.nativeEvent.isComposing) return;
        event.preventDefault();
        onClose();
      }}>
        {/* What was paid for comes first: on a phone the end of the picker is out of sight. */}
        {waits && say}
        <div className="pic-top">
          {(tiles.length > 0 || !pictures) && (
            <div ref={strip} className="pic-strip" role="radiogroup" aria-label="เลือกภาพของช่วงนี้" aria-busy={!pictures} onKeyDown={walk}>
              {tiles.map((tile) => {
                const busy = work?.kind === "stock" && work.id === tile.id;
                return (
                  <button
                    key={tile.id} type="button" role="radio" className="pic-tile" aria-label={tile.name} aria-checked={tile.id === chosen}
                    aria-disabled={work ? true : undefined} aria-busy={busy || undefined} tabIndex={tile.id === tabStop ? 0 : -1}
                    onClick={() => { if (!work && tile.id !== chosen) tile.choose(); }}
                    onFocus={(event) => { setStopAt(tile.id); if (event.currentTarget.matches(":focus-visible")) setMoving(tile.id); }}
                    onBlur={() => setMoving(null)}
                    onPointerEnter={(event) => { if (event.pointerType === "mouse") setMoving(tile.id); }}
                    onPointerLeave={() => setMoving(null)}
                  >
                    <Picture tile={tile} plays={mayPlay && moving === tile.id} />
                    {busy && <i className="pic-dot" />}
                    {tile.id === chosen ? <Tick /> : tile.id === FIRST && <span className="pic-name">{tile.name}</span>}
                  </button>
                );
              })}
              {!pictures && Array.from({ length: WAITING }, (_, place) => <i key={place} className="pic-tile pic-wait" />)}
            </div>
          )}
          <div className={noPictures ? "pic-none" : undefined}>
            <p role="status">{noPictures?.words}</p>
            {noPictures && help(noPictures)}
          </div>
        </div>
        {span.first.state === "gone" && <p className="pic-gone">ภาพเดิมหมดเวลาเก็บแล้ว</p>}

        <div className="pic-more">
          <form className="pic-find" role="search" onSubmit={(event) => {
            event.preventDefault();
            picture.find(field.current?.value ?? "");
            // The keyboard of a phone lies over what is found.
            if (phone) panel.current?.focus({ preventScroll: true });
          }}>
            <input ref={field} type="text" enterKeyHint="search" autoComplete="off" maxLength={200} placeholder="หาภาพอื่น" aria-label="หาภาพอื่น" />
            <button type="submit" aria-label="ค้นหา"><KitIcon name="search" /></button>
          </form>
          <Action name="ใช้ไฟล์ของฉัน" icon="up" busy={uploading} off={work !== null} onPress={() => {
            if (rights.ownFile) file.current?.click();
            else picture.noOwnFile();
          }} />
          <input ref={file} type="file" hidden accept={OWN_FILES} onChange={({ target }) => {
            const [given] = target.files ?? [];
            target.value = "";
            if (given) picture.ownFile(given);
          }} />
          {rights.aiPicture && accountId && <Action name="สร้างภาพ AI ใหม่" icon="plus" busy={making} off={work !== null} onPress={() => {
            // An order without an answer was agreed to already, and may be paid: it goes out again as it was.
            if (picture.isOrdered()) picture.make();
            else setAsking(true);
          }} />}
        </div>
        {!waits && say}
      </div>
      {rights.aiPicture && (asking || stop) && (
        <AiPictureQuestion
          right={rights.aiPicture} stop={stop}
          onAgree={() => { setAsking(false); picture.make(); }}
          onBack={() => { setAsking(false); picture.clear(); }}
        />
      )}
    </>
  );
}
