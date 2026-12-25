"use client";

/** Small parts of the new เชื่อม AI pages. */
import { createContext, Fragment, useContext, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { KitIcon, type KitIconName } from "@/components/create/kit";
import { useMedia } from "@/components/create/use-calm";
import { cn } from "@/lib/utils";
import { copyText, howToCopyByHand, selectText } from "./copy";

const MORE_SHAPES = {
  copy: "M9 3H20.800V16H18.500V5.300H9zM3.200 8.300H15.200V21H3.200z",
  next: "M13.500 4.500L20.500 12l-7 7.500v-5H3.500v-5H13.500z",
  plug: "M7.700 2.800H8.700V8.500H15.300V2.800H16.300V8.500H19V11.500c0 3.500-2.600 5.600-5.600 6V21.200H10.600V17.500C7.600 17.100 5 15 5 11.500V8.500H7.700z",
  warn: "M12 3L22 21H2zM10.100 8.300H13.900V14.600H10.100zM10.100 14.900H13.900V18.900H10.100z",
} as const;
export type ConnectIconName = KitIconName | keyof typeof MORE_SHAPES;

export function ConnectIcon({ name }: { name: ConnectIconName }) {
  if (!(name in MORE_SHAPES)) return <KitIcon name={name as KitIconName} />;
  const shape = MORE_SHAPES[name as keyof typeof MORE_SHAPES];
  return (
    <svg className="pk-ic" viewBox="0 0 24 24" aria-hidden="true">
      <path className="pk-ic-plate" fillRule="evenodd" d={shape} />
      <path fillRule="evenodd" d={shape} />
    </svg>
  );
}

/** Thai has no spaces to break a line at: `|` parts what may stand on lines of its own. */
export function Phrases({ text }: { text: string }) {
  return text.split("|").map((part, index) => {
    const words = part.trim();
    return (
      <Fragment key={index}>
        {part.startsWith(" ") && " "}
        {index > 0 && <wbr />}
        <span className="cx-ph">{words}</span>
        {part.endsWith(" ") && " "}
      </Fragment>
    );
  });
}

/** Says it once to a screen reader; `show` puts it before everyone's eyes too. */
export const SayContext = createContext<(text: string, show?: boolean) => void>(() => {});
export const useSay = () => useContext(SayContext);

export function CopyButton({ text, what, from, did, onCopied, onRefused }: {
  text: string;
  /** What is copied, for those who do not see where the button stands. */
  what: string;
  /** The words to mark when the browser does not copy. */
  from?: () => Node | null | undefined;
  did?: boolean;
  onCopied?: () => void;
  onRefused?: () => void;
}) {
  const say = useSay();
  const [fresh, setFresh] = useState(false);
  const timer = useRef(0);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const done = did || fresh;
  return (
    <button
      type="button"
      className={cn("cx-cp", done && "cx-did")}
      onClick={async () => {
        if (await copyText(text)) {
          setFresh(true);
          window.clearTimeout(timer.current);
          timer.current = window.setTimeout(() => setFresh(false), 4_000);
          if (!onCopied) say("คัดลอกแล้ว");
          onCopied?.();
          return;
        }
        selectText(from?.());
        if (onRefused) onRefused();
        else say(`เบราว์เซอร์ไม่ให้คัดลอกเอง ${howToCopyByHand("ข้อความ")}`, true);
      }}
    >
      <ConnectIcon name={done ? "ok" : "copy"} />
      <span>{done ? "คัดลอกแล้ว" : "คัดลอก"}<span className="cx-sr"> {what}</span></span>
    </button>
  );
}

// ── Paper speech balloons ──────────────────────────────────────────────────

type Side = "t" | "b" | "l";
/** Where the tail stands, how far along that side, how long it is and which way it leans. */
export type Tail = readonly [side: Side, along: number, length: number, lean: number];

/** Soft corners, a curled tail, an underside slightly off. */
function balloon(w: number, h: number, r: number, [side, along, length, lean]: Tail): string {
  const parts: string[] = [];
  if (side === "t") {
    const x = w * along;
    parts.push(`M${r} 2L${x - 15} 1Q${x + lean * .3 - 7} ${-length * .5} ${x + lean} ${-length}Q${x + lean * .2 + 13} ${-length * .45} ${x + 17} 0L${w - r} 0`);
  } else parts.push(`M${r} 2Q${w / 2} -3 ${w - r} 0`);
  parts.push(`Q${w} 0 ${w} ${r}Q${w + 3} ${h / 2} ${w - 1} ${h - r}Q${w - 2} ${h} ${w - r} ${h}`);
  if (side === "b") {
    const x = w * along;
    parts.push(`L${x + 17} ${h + 1}Q${x + lean * .4 + 12} ${h + length * .5} ${x + lean} ${h + length}Q${x + lean * .3 - 10} ${h + length * .5} ${x - 15} ${h + 1}`);
  }
  parts.push(`L${r} ${h - 1}Q1 ${h} 1 ${h - r}`);
  if (side === "l") {
    const y = h * along;
    parts.push(`L0 ${y + 16}Q${-length * .45} ${y + lean * .3 + 9} ${-length} ${y + lean}Q${-length * .4} ${y + lean * .3 - 8} 0 ${y - 14}`);
  }
  parts.push(`Q-2 ${h / 2} 0 ${r}Q0 2 ${r} 2Z`);
  return parts.join("");
}

export function Balloon({ tail, phone, low, className, style, children }: {
  tail: Tail;
  phone?: Tail;
  /** On a phone with little height. */
  low?: Tail;
  className?: string;
  style?: CSSProperties;
  children: ReactNode;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const wide = useMedia("(min-width: 1001px)");
  const short = useMedia("(max-width: 1000px) and (max-height: 760px)");
  useLayoutEffect(() => {
    const node = box.current;
    if (!node) return;
    const measure = () => setSize({ w: node.offsetWidth, h: node.offsetHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  const [side, along, length, lean] = (short && low) || (!wide && phone) || tail;
  const scale = wide ? (size.w > 300 ? 1 : .9) : .8;
  const d = size.w ? balloon(size.w, size.h, Math.min(26, size.h * .34), [side, along, length * scale, lean * scale]) : "";
  return (
    <div ref={box} className={cn("cx-bal", className)} style={style}>
      {d && (
        <svg className="cx-bg" viewBox={`0 0 ${size.w} ${size.h}`} aria-hidden="true">
          <path className="cx-u" transform="translate(-6 8)" d={d} />
          {side === "t" && <path className="cx-u" transform="translate(-6 1)" d={d} />}
          <path className="cx-f" d={d} />
        </svg>
      )}
      {children}
    </div>
  );
}

// ── Clips ──────────────────────────────────────────────────────────────────

/** A small clip without sound. It is fetched when it is first seen, and runs only while it is seen. */
export function LoopVideo({ name, play, className }: { name: string; play: boolean; className?: string }) {
  const video = useRef<HTMLVideoElement>(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const node = video.current;
    if (!node) return;
    const observer = new IntersectionObserver(([entry]) => setSeen(entry.isIntersecting));
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    const node = video.current;
    if (!node) return;
    if (seen && play) void node.play().catch(() => { /* the still picture stays */ });
    else node.pause();
  }, [seen, play]);
  return <video ref={video} className={className} src={`/connect/${name}.mp4`} poster={`/connect/${name}.webp`} preload="none" muted loop playsInline tabIndex={-1} />;
}
