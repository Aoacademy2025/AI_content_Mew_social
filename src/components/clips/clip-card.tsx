"use client";

/** One print on the line, and what can be done with it. */
import Link from "next/link";
import { useEffect, useRef, useState, type CSSProperties, type RefObject } from "react";
import { KitIcon } from "@/components/create/kit";
import { authenticatedFetch } from "@/lib/authenticated-fetch";
import { trackClipDownload } from "@/lib/clip-download-telemetry";
import { MAX_EDITOR_PROJECT_TITLE_LENGTH } from "@/lib/editor-project-title";
import { markProjectOpened } from "@/lib/opened-clips";
import { Art } from "./art";
import { clipLength, fileName, lastDay, type ClipCard } from "./clip-list";

const SHAPES = {
  bin: "M9 3H15V5.500H20V7H4V5.500H9zM5.500 11H18.500L17.500 21H6.500zM9.700 13.300H9.900V18.700H9.700zM14.100 13.300H14.300V18.700H14.100z",
  dots: "M5 10.800a1.200 1.200 0 1 1-.01 2.400a1.200 1.200 0 1 1 .01-2.400zM12 10.800a1.200 1.200 0 1 1-.01 2.400a1.200 1.200 0 1 1 .01-2.400zM19 10.800a1.200 1.200 0 1 1-.01 2.400a1.200 1.200 0 1 1 .01-2.400z",
} as const;
/** The two shapes that only this page has. */
export function OwnIcon({ name }: { name: keyof typeof SHAPES }) {
  return (
    <svg className="pk-ic" viewBox="0 0 24 24" aria-hidden="true">
      <path className="pk-ic-plate" fillRule="evenodd" d={SHAPES[name]} />
      <path fillRule="evenodd" d={SHAPES[name]} />
    </svg>
  );
}

/** "ตอน 2" and "ตอนจบ" never break apart. */
export const unbroken = (name: string) => name.replace(/ตอน (\d)/g, "ตอน\u00a0$1").replace(/ตอนจบ/g, "ตอน\u2060จบ");

export const isPhone = () => window.matchMedia("(max-width: 760px)").matches;

export const canRename = (card: ClipCard) => card.projectId !== null;
export const canSchedule = (card: ClipCard) => card.kind === "done" && card.file !== null;
/** The server is at work on the others. */
export const canDelete = (card: ClipCard) => card.videoId !== null || (card.projectId !== null && card.kind !== "making" && !card.filing);

// ── What a clip without a file looks like ──────────────────────────────────

type Look = { clip: string | null; keepUntil: string | null; gone: boolean };
const NOTHING: Look = { clip: null, keepUntil: null, gone: false };
const looks = new Map<string, Promise<Look>>();

function lookAt(jobId: string): Promise<Look> {
  const known = looks.get(jobId);
  if (known) return known;
  const asked = authenticatedFetch(`/api/videos/jobs/${encodeURIComponent(jobId)}`, { cache: "no-store" })
    .then(async (response) => {
      if (!response.ok) throw new Error(`job ${response.status}`);
      const job = await response.json() as { output?: { videoUrl?: string | null } | null; mediaState?: { status?: string; expiresAt?: string | null } | null };
      const there = job.mediaState?.status === "available";
      return { clip: there ? job.output?.videoUrl ?? null : null, keepUntil: there ? job.mediaState?.expiresAt ?? null : null, gone: Boolean(job.mediaState) && !there };
    })
    .catch(() => {
      // Asked again when the page is opened again.
      looks.delete(jobId);
      return NOTHING;
    });
  looks.set(jobId, asked);
  return asked;
}

function useLook(jobId: string | null, near: boolean): Look {
  const [look, setLook] = useState(NOTHING);
  useEffect(() => {
    if (!jobId || !near) return;
    let here = true;
    void lookAt(jobId).then((answer) => { if (here) setLook(answer); });
    return () => { here = false; };
  }, [jobId, near]);
  return look;
}

/** True while it is on the screen or nearly. */
function useNear(node: RefObject<HTMLElement | null>): boolean {
  const [near, setNear] = useState(false);
  useEffect(() => {
    if (!node.current) return;
    const watch = new IntersectionObserver((seen) => setNear(seen[seen.length - 1].isIntersecting), { rootMargin: "300px 0px" });
    watch.observe(node.current);
    return () => watch.disconnect();
  }, [node]);
  return near;
}

function slowLine(): boolean {
  const { connection } = navigator as { connection?: { saveData?: boolean; effectiveType?: string } };
  return connection?.saveData === true || connection?.effectiveType === "slow-2g" || connection?.effectiveType === "2g";
}
/** The address that is played: the small copy on a slow line. */
export const playableClip = (card: ClipCard) => (slowLine() && card.smallClip) || card.clip;

/** The picture of a finished clip: its first moment, and the clip itself while it plays. */
function Moving({ src, poster, plays, onLength }: { src: string; poster: string | null; plays: boolean; onLength: (seconds: number) => void }) {
  const video = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const node = video.current;
    if (!node) return;
    if (plays) void node.play().catch(() => {});
    else node.pause();
  }, [plays]);
  return (
    <video
      ref={video} src={`${src}#t=0.1`} poster={poster ?? undefined} muted loop playsInline preload="metadata" tabIndex={-1} aria-hidden="true"
      onLoadedMetadata={(event) => onLength(event.currentTarget.duration)}
    />
  );
}

// ── The card ───────────────────────────────────────────────────────────────

export type CardState = "rename" | "ask" | "deleting" | "gone" | "retrying" | null;
export type CardActions = {
  /** Plays a clip that has no page of its own. */
  play: (card: ClipCard, opener: HTMLElement) => void;
  more: (card: ClipCard, opener: HTMLElement) => void;
  rename: (card: ClipCard, name: string) => void;
  /** Nothing is changed: the name stays, the clip stays. */
  leave: (card: ClipCard) => void;
  remove: (card: ClipCard) => void;
  again: (card: ClipCard) => void;
  took: (card: ClipCard) => void;
};

const LEAN = [-.9, .8, -.5, 1.1, -1.2, .6];
/** Where the strips of a print that went wrong stand. */
const SLIPS = [0, -7, 10, -13, 6];

function NameField({ card, onEnd }: { card: ClipCard; onEnd: (name: string | null) => void }) {
  const field = useRef<HTMLInputElement>(null);
  const ended = useRef(false);
  const end = (keep: boolean) => {
    if (ended.current) return;
    ended.current = true;
    const name = field.current?.value;
    // The name in sight may come from the script: left as it was, it is not a name anybody gave.
    onEnd(keep && name !== undefined && name.trim() !== card.name ? name : null);
  };
  useEffect(() => { field.current?.focus(); field.current?.select(); }, []);
  return (
    <div className="mc-rename" onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) end(true); }}>
      <input
        ref={field} type="text" aria-label="ชื่อคลิป" defaultValue={card.name} maxLength={MAX_EDITOR_PROJECT_TITLE_LENGTH}
        onKeyDown={(event) => {
          // Enter also ends a word that is being composed.
          if (event.nativeEvent.isComposing || (event.key !== "Enter" && event.key !== "Escape")) return;
          event.preventDefault();
          event.stopPropagation();
          end(event.key === "Enter");
        }}
      />
      <div>
        <button type="button" className="mc-word" onClick={() => end(true)}><KitIcon name="ok" />บันทึก</button>
        <button type="button" className="mc-word" onClick={() => end(false)}>ยกเลิก</button>
      </div>
    </div>
  );
}

function Ask({ card, busy, onYes, onNo }: { card: ClipCard; busy: boolean; onYes: () => void; onNo: () => void }) {
  const no = useRef<HTMLButtonElement>(null);
  useEffect(() => no.current?.focus(), []);
  const what = card.kind === "draft" ? "ฉบับร่าง" : "คลิป";
  return (
    <div className="mc-ask" role="alertdialog" aria-label={`ลบ${what}นี้ไหม ${card.name}`} onKeyDown={(event) => { if (event.key === "Escape" && !busy) { event.stopPropagation(); onNo(); } }}>
      <p><b>ลบ{what}นี้ไหม</b><br />ลบแล้ว<wbr />{"กู้คืน\u2060ไม่ได้"}</p>
      <button type="button" className="pk-b2 mc-yes" aria-disabled={busy || undefined} onClick={() => { if (!busy) onYes(); }}>{busy ? "กำลังลบ" : "ลบเลย"}</button>
      <button ref={no} type="button" className="pk-b2" disabled={busy} onClick={onNo}>เก็บไว้</button>
    </div>
  );
}

export function ClipPrint({ card, place, big, plays, hoverPlays, state, now, actions }: {
  card: ClipCard;
  place: number;
  big?: boolean;
  /** This one moves now. */
  plays: boolean;
  /** Moves under the pointer. */
  hoverPlays: boolean;
  state: CardState;
  now: number;
  actions: CardActions;
}) {
  const node = useRef<HTMLElement>(null);
  const near = useNear(node);
  const look = useLook(card.lookAtJob, near);
  const [over, setOver] = useState(false);
  const [length, setLength] = useState<string | null>(null);
  const [taken, setTaken] = useState(false);
  useEffect(() => {
    if (!taken) return;
    const timer = window.setTimeout(() => setTaken(false), 3_200);
    return () => window.clearTimeout(timer);
  }, [taken]);

  const { kind, name } = card;
  const src = (near && playableClip(card)) || look.clip;
  const day = kind === "done" ? lastDay(card.keepUntil ?? look.keepUntil, now) : null;
  const example = card.tile ? `/create/${card.tile}/small.jpg` : null;
  const more = canRename(card) || canSchedule(card) || canDelete(card);
  const open = () => { if (kind === "done" && card.projectId && !card.file) markProjectOpened(card.projectId); };
  const take = () => {
    trackClipDownload({ surface: isPhone() ? "gallery_mobile" : "gallery_desktop", kind: "clip", videoId: card.videoId ?? undefined });
    setTaken(true);
    actions.took(card);
  };

  const picture = kind === "done"
    ? <>
        {src && near
          ? <Moving src={src} poster={card.thumbnail} plays={plays || (hoverPlays && over)} onLength={(seconds) => setLength(clipLength(seconds))} />
          // eslint-disable-next-line @next/next/no-img-element -- made by the renderer, already small
          : card.thumbnail && <img src={card.thumbnail} alt="" loading="lazy" />}
        {length && <span className="mc-len">{length}</span>}
      </>
    // eslint-disable-next-line @next/next/no-img-element -- a small picture of our own
    : kind === "making" && <>{example && <img src={example} alt="" loading="lazy" />}<Art name="roller" className="mc-roller" /></>;
  // The name says the same and is the stop for the keyboard; this is the larger place to press.
  const frame = card.href && kind !== "draft" && kind !== "failed"
    ? <Link className="mc-clip" href={card.href} tabIndex={-1} aria-hidden="true" onClick={open} prefetch={false}>{picture}</Link>
    : kind === "done"
      ? <button type="button" className="mc-clip" tabIndex={-1} aria-hidden="true" disabled={!card.clip} onClick={(event) => actions.play(card, event.currentTarget)}>{picture}</button>
      : kind === "failed"
        ? <div className="mc-clip">
            {example && SLIPS.map((x, index) => (
              <i key={x} style={{ top: `${index * 14.2}%`, backgroundImage: `url(${example})`, backgroundPositionY: `${index * 16.55}%`, transform: `translateX(${x}%)` }} />
            ))}
            <button type="button" className="pk-b2 mc-on" aria-label={`ลองอีกครั้ง ${name}`} aria-disabled={state === "retrying" || undefined} onClick={() => { if (state !== "retrying") actions.again(card); }}>
              {state === "retrying" ? "กำลังเริ่มใหม่" : "ลองอีกครั้ง"}
            </button>
          </div>
        : <div className="mc-clip">
            <p>{card.words}</p>
            <Link className="pk-b2 mc-on" href={card.href ?? "/dashboard"} aria-label={`ทำต่อ ${name}`} prefetch={false}>ทำต่อ</Link>
          </div>;

  const moreButton = more && (big
    ? <button type="button" className="mc-word" aria-haspopup="menu" data-more aria-label={`เพิ่มเติม ${name}`} onClick={(event) => actions.more(card, event.currentTarget)}><OwnIcon name="dots" />เพิ่มเติม</button>
    : <button type="button" className="mc-tool" aria-haspopup="menu" data-more aria-label={`เพิ่มเติม ${name}`} title="เพิ่มเติม" onClick={(event) => actions.more(card, event.currentTarget)}><OwnIcon name="dots" /></button>);
  const file = card.file && { href: card.file, download: fileName(card), rel: "noreferrer", onClick: take };
  const title = unbroken(name);
  const words = kind === "done"
    ? [card.filing ? "กำลังทำไฟล์" : card.file ? null : "ยังไม่ได้ทำไฟล์", look.gone ? "หมดเวลาเก็บแล้ว" : day?.text].filter(Boolean)
    : [kind === "making" ? "กำลังทำอยู่" : kind === "failed" ? "ทำไม่สำเร็จ" : "ยังไม่ได้สร้าง"];

  return (
    <article
      ref={node}
      className={["mc-it", kind, big && "big", day?.when && "last", state === "gone" && "gone"].filter(Boolean).join(" ")}
      data-key={card.key}
      style={{ "--r": `${big ? -.7 : LEAN[place % LEAN.length]}deg` } as CSSProperties}
    >
      <div className="mc-hang" onPointerEnter={(event) => { if (event.pointerType === "mouse") setOver(true); }} onPointerLeave={() => setOver(false)}>
        <Art name="peg" className="mc-peg p1" />
        <Art name="peg" className="mc-peg p2" />
        {frame}
        {kind === "draft" && <Art name="pencil" className="mc-pencil" />}
        {day?.tag && <span className="mc-tag">{day.tag}</span>}
        {taken && <span className="mc-took">เริ่มดาวน์โหลดแล้ว</span>}
        {(state === "ask" || state === "deleting") && (
          <Ask card={card} busy={state === "deleting"} onYes={() => actions.remove(card)} onNo={() => actions.leave(card)} />
        )}
      </div>
      <div className="mc-inf">
        {state === "rename"
          ? <NameField card={card} onEnd={(wanted) => wanted === null ? actions.leave(card) : actions.rename(card, wanted)} />
          : <>
              <h2 className="mc-nm" title={name}>
                {card.href
                  ? <Link href={card.href} onClick={open} prefetch={false}>{title}</Link>
                  : kind === "done" && card.clip
                    ? <button type="button" onClick={(event) => actions.play(card, event.currentTarget)}>{title}</button>
                    : <span>{title}</span>}
              </h2>
              <p className="mc-dt">{words.map((line) => <span key={line}>{line}</span>)}</p>
              {big && kind === "making" && <p className="mc-soonhere">เสร็จแล้วคลิปจะขึ้นตรงนี้เอง</p>}
              {big
                ? <div className="mc-acts">
                    {kind === "making" && card.href && <Link className="pk-b2" href={card.href} prefetch={false}>ดูตอนกำลังทำ</Link>}
                    {kind === "done" && (file
                      ? <a className="pk-b2" {...file}><KitIcon name="down" />ดาวน์โหลด</a>
                      : card.href && <Link className="pk-b2" href={card.href} onClick={open} prefetch={false}><KitIcon name="play" />เปิดคลิป</Link>)}
                    {card.editHref && <Link className="pk-b2" href={card.editHref} prefetch={false}><KitIcon name="pen" />แก้คลิป</Link>}
                    {moreButton}
                  </div>
                : <div className="mc-rail">
                    {file && (day?.when
                      ? <a className="mc-word mc-keep" aria-label={`โหลดเก็บไว้ ${name}`} {...file}><KitIcon name="down" />โหลดเก็บไว้</a>
                      : <a className="mc-tool" aria-label={`ดาวน์โหลด ${name}`} title="ดาวน์โหลด" {...file}><KitIcon name="down" /></a>)}
                    {card.editHref && !day?.when && <Link className="mc-tool" href={card.editHref} aria-label={`แก้คลิป ${name}`} title="แก้คลิป" prefetch={false}><KitIcon name="pen" /></Link>}
                    {moreButton}
                  </div>}
            </>}
      </div>
    </article>
  );
}
