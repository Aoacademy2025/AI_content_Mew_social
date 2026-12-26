"use client";

/** Small parts that the sections of the new home page share. */
import Link from "next/link";
import { useEffect, useRef, useState, type ReactNode, type Ref, type RefObject } from "react";
import { KitIcon, Lettering, type KitIconName } from "@/components/create/kit";
import { play, setStopped, useClipsMove, useMotion, useOnce, useSeen, useStopped } from "./use-home";

export const cx = (...names: (string | false | undefined)[]) => names.filter(Boolean).join(" ");

type Rows = Parameters<typeof Lettering>[0]["rows"];

/** A headline: readers and search engines get the words once, the letters are a picture. `phone`: other lines on a phone. */
export function Title({ as: Tag = "h2", text, rows, phone, className }: { as?: "h1" | "h2" | "b" | "span"; text: string; rows: Rows; phone?: Rows; className?: string }) {
  return (
    <Tag className={cx("pk-tt", className)}>
      <span className="sr-only">{text}</span>
      {phone ? <><span className="hm-d-only"><Lettering rows={rows} /></span><span className="hm-m-only"><Lettering rows={phone} /></span></> : <Lettering rows={rows} />}
    </Tag>
  );
}

const OWN_SHAPES = {
  plug: "M7.700 2.800H8.700V8.500H15.300V2.800H16.300V8.500H19V11.500c0 3.500-2.600 5.600-5.600 6V21.200H10.600V17.500C7.600 17.100 5 15 5 11.500V8.500H7.700z",
  next: "M13.500 4.500L20.500 12l-7 7.500v-5H3.500v-5H13.500z",
};
export function HomeIcon({ name }: { name: keyof typeof OWN_SHAPES }) {
  return (
    <svg className="pk-ic" viewBox="0 0 24 24" aria-hidden="true">
      <path className="pk-ic-plate" d={OWN_SHAPES[name]} />
      <path d={OWN_SHAPES[name]} />
    </svg>
  );
}

/** The main button as a link. Its slab is drawn by the stylesheet, so it stands there before any script runs. */
export function GoLink({ href, icon, children, className, ref }: { href: string; icon?: "plug"; children: ReactNode; className?: string; ref?: Ref<HTMLAnchorElement> }) {
  return (
    <Link ref={ref} href={href} prefetch={false} className={cx("pk-go hm-go", className)} data-main="">
      <span>{children}{icon ? <HomeIcon name={icon} /> : <i className="pk-lamp" />}</span>
    </Link>
  );
}

export function PaperLink({ href, icon, children, className }: { href: string; icon?: "plug"; children: ReactNode; className?: string }) {
  return <Link href={href} prefetch={false} className={cx("pk-b2", className)}>{icon && <HomeIcon name={icon} />}{children}</Link>;
}

export const Icon = ({ name }: { name: KitIconName }) => <KitIcon name={name} />;

/** Stops and starts all clips of the page. Not there for whom nothing moves by itself. */
export function StopClips({ moves, className }: { moves: boolean; className: string }) {
  const stopped = useStopped();
  if (!moves) return null;
  return (
    <button type="button" className={cx("hm-stop", className)} aria-label={stopped ? "ให้คลิปเคลื่อนไหวต่อ" : "หยุดคลิปทั้งหน้า"} onClick={() => setStopped(!stopped)} onPointerDown={(event) => event.stopPropagation()}>
      <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d={stopped ? "M7 4.500L19.500 12 7 19.500z" : "M6 5H10.200V19H6zM13.800 5H18V19H13.800z"} /></svg>
    </button>
  );
}

/** A clip: its picture is in the page, the film comes when it is near and moves only while it is seen. */
export function Clip({ src, poster, label, from = 0, loop = true, rate = 1, film, className }: {
  src: string; poster?: string; label?: string;
  /** Second at which it starts again. */
  from?: number; loop?: boolean; rate?: number; className?: string;
  /** For who has to know its time. */
  film?: RefObject<HTMLVideoElement | null>;
}) {
  const box = useRef<HTMLSpanElement>(null);
  const own = useRef<HTMLVideoElement>(null);
  const video = film ?? own;
  const near = useSeen(box, "200px");
  const wanted = useOnce(useClipsMove() && near);
  const stopped = useStopped();
  const moves = useClipsMove() && !stopped;
  useEffect(() => {
    if (near && moves) play(video.current);
    else video.current?.pause();
  }, [near, moves, wanted, video]);
  return (
    <span ref={box} className={cx("hm-film-box", className)} role={label ? "img" : undefined} aria-label={label}>
      {/* eslint-disable-next-line @next/next/no-img-element -- already the right size */}
      <img src={poster ?? src.replace(/\.mp4$/, ".webp")} alt="" loading="lazy" decoding="async" />
      {wanted && (
        <video
          ref={video} src={src} muted playsInline loop={loop} preload="auto" aria-hidden="true" tabIndex={-1}
          onLoadedMetadata={({ currentTarget }) => {
            currentTarget.playbackRate = currentTarget.defaultPlaybackRate = rate;
            if (from) currentTarget.currentTime = from;
          }}
          onEnded={(event) => { event.currentTarget.currentTime = from; play(event.currentTarget); }}
        />
      )}
    </span>
  );
}

const drawings = new Map<string, Promise<string>>();
function fetchDrawing(name: string): Promise<string> {
  let file = drawings.get(name);
  if (!file) {
    file = fetch(`/home/art/${name}.svg`).then((answer) => answer.ok ? answer.text() : Promise.reject(new Error(String(answer.status))));
    file.catch(() => drawings.delete(name));
    drawings.set(name, file);
  }
  return file;
}

/** A large drawing. It is a picture first; near the screen the same file is put into the page, so that its parts can move. */
export function Drawing({ name, className, eager, onReady }: { name: string; className?: string; eager?: boolean; onReady?: () => void }) {
  const box = useRef<HTMLSpanElement>(null);
  const near = useOnce(useSeen(box, "200px"));
  const motion = useMotion();
  const [svg, setSvg] = useState("");
  useEffect(() => {
    if (!near || !motion) return;
    let gone = false;
    fetchDrawing(name).then((text) => { if (!gone) setSvg(text); }, () => {});
    return () => { gone = true; };
  }, [near, motion, name]);
  useEffect(() => { if (svg) onReady?.(); }, [svg, onReady]);
  return svg
    ? <span ref={box} className={cx("hm-drawing", className)} aria-hidden="true" dangerouslySetInnerHTML={{ __html: svg }} />
    : (
      <span ref={box} className={cx("hm-drawing", className)} aria-hidden="true">
        {/* eslint-disable-next-line @next/next/no-img-element -- a drawing */}
        <img src={`/home/art/${name}.svg`} alt="" loading={eager ? "eager" : "lazy"} />
      </span>
    );
}

/** A small drawing that is part of the script already. */
export const Inline = ({ svg, box, className }: { svg: string; box: string; className?: string }) =>
  <svg className={className} viewBox={box} aria-hidden="true" dangerouslySetInnerHTML={{ __html: svg }} />;
