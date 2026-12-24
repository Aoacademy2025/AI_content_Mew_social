"use client";

/** Parts of the new look that Create and the waiting page share. */
import { Fragment, useLayoutEffect, useRef, useState, type ButtonHTMLAttributes, type CSSProperties, type ReactNode } from "react";
import "./kit.css";

const SHAPES = {
  pen: "M16.300 3.500l4.200 4.200L8.200 20 3 21l1-5.200z",
  up: "M10 15.500h4v-6h4.500L12 3 5.500 9.500H10zM4 19.700H20v1.300H4z",
  play: "M6 4.200L19.500 12 6 19.800z",
  stop: "M6.500 4H9V20H6.500zM15 4H17.500V20H15z",
  chev: "M4.500 8.500L7 6.500l5 5.200 5-5.200 2.500 2L12 17z",
  plus: "M10 3.500h4V10h6.500v4H14v6.500H10V14H3.500V10H10z",
  clips: "M8.500 2.800H20.700V16.500H18.900V5H8.500zM3 8H15.700V21.200H3zM6.200 9.300v10.600l8-5.300z",
  again: "M12 4.500a7.500 7.500 0 1 1-7.200 5.400l2.500.7A4.900 4.900 0 1 0 12 7.100V10L6.500 5.800 12 1.500z",
  back: "M10.500 4.500L3.500 12l7 7.500v-5H20.500v-5H10.500z",
  down: "M10 3h4v6h4.500L12 15.500 5.500 9H10zM4 19.700H20v1.300H4z",
  snd: "M3 9.300H6.700L12 5V19L6.700 14.700H3zM15.700 9.300c1.300 1.700 1.300 3.700 0 5.400zM18.800 6.300c2.900 3.500 2.900 7.900 0 11.400 1.500-3.700 1.500-7.700 0-11.400z",
  mute: "M3 9.300H6.700L12 5V19L6.700 14.700H3zM16 9.700l4.700 4.700M20.700 9.700L16 14.400",
  ok: "M3.500 12.700l2.400-2.400 4 4L18.200 6l2.400 2.400L9.900 19z",
  x: "M5.700 3.500L12 9.800l6.300-6.300 2.200 2.200L14.200 12l6.300 6.300-2.200 2.200L12 14.200l-6.300 6.300-2.200-2.200L9.800 12 3.500 5.700z",
  undo: "M10 3.500V7.500H13.500a6.300 6.300 0 0 1 0 12.600H7.500V17.300H13.500a3.500 3.500 0 0 0 0-7H10V14L3.500 8.800z",
  swap: "M4 7H14V3.700L20.500 8.300 14 12V9.500H4zM20 15H10V12.700L3.500 16.700 10 20.700V17.500H20z",
  search: "M10 3a7 7 0 0 1 5.700 11L20.800 19 19 20.800 14 15.700A7 7 0 1 1 10 3zM10 6a4 4 0 1 0 .01 8a4 4 0 1 0-.01-8z",
  sub: "M3 5H21V19H3zM5.200 10.700H13.200V15.700H5.200zM13.500 10.700H18.800V15.700H13.500z",
  head: "M4 3.500H20V8.500H18V6.500H14V18.500H16.500V20.500H7.500V18.500H10V6.500H6V8.500H4z",
  logo: "M9.300 3.500h5.400v5.700l1.600 3.800H19.700v4.200H4.300v-4.200H7.700l1.600-3.800zM4.500 19.800h15v1h-15z",
  music: "M9 5.500L20 3.200V16a2.900 2.700 0 1 1-1.700-2.500V7.700l-7.600 1.600v9.200a2.900 2.700 0 1 1-1.700-2.500z",
  time: "M3 6H5.700V18H3zM10.700 6H13.400V18H10.700zM18.300 6H21V18H18.300z",
  cal: "M4 5.300H7V3H8V5.300H16V3H17V5.300H20V21H4zM6.200 10.500H17.800V18.800H6.200z",
} as const;
export type KitIconName = keyof typeof SHAPES;

/** An ink shape with a turquoise plate slightly off behind it, as in the menu. */
export function KitIcon({ name, className }: { name: KitIconName; className?: string }) {
  return (
    <svg className={className ? `pk-ic ${className}` : "pk-ic"} viewBox="0 0 24 24" aria-hidden="true">
      <path className="pk-ic-plate" fillRule="evenodd" d={SHAPES[name]} />
      <path fillRule="evenodd" d={SHAPES[name]} />
    </svg>
  );
}

// ── Lettering ──────────────────────────────────────────────────────────────

const RISE = [0, -.035, .02, -.02, .03, -.01];
const TURN = [-1.6, 1.2, -.6, 2, -1.2, .8];

/** The letters of a Thai line, each with the vowels and tone marks that stand on or under it. */
function letters(text: string): string[] {
  return text.match(/[\s\S][\u0E31\u0E33-\u0E3A\u0E47-\u0E4E]*/g) ?? [];
}

/**
 * A line of the headline lettering. It is drawn three times on top of itself, so the words are given to readers
 * once, by the caller (an `aria-label` or hidden text). `k`: how large a line is beside the others.
 */
export function Lettering({ rows: given }: { rows: (string | { text: string; k?: number })[] }) {
  const rows = given.map((row) => typeof row === "string" ? { text: row, k: undefined } : row);
  return (
    <span aria-hidden="true">
      {["b", "m", "f"].map((layer) => {
        let count = 0;
        return (
          <span key={layer} className={`ly ${layer}`}>
            {rows.map((row, line) => (
              <span key={line} className="rw" style={row.k ? { "--k": row.k } as CSSProperties : undefined}>
                {letters(row.text).map((letter, index) => {
                  count += 1;
                  if (letter === " ") return <Fragment key={index}> </Fragment>;
                  const style = { "--i": count, "--y": RISE[count % 6], "--r": TURN[count % 6] } as CSSProperties;
                  // Mitr draws its zero with a slash: the letter O, a little narrower, stands in for it.
                  return (
                    <i key={index} style={style} className={letter === "0" ? "z" : letter[0] === "ว" ? "w" : undefined}>
                      {letter === "0" ? "O" : letter}
                    </i>
                  );
                })}
              </span>
            ))}
          </span>
        );
      })}
    </span>
  );
}

// ── The main button ────────────────────────────────────────────────────────

function slab(w: number, h: number): { under: string; face: string } {
  const drop = Math.max(6, Math.min(18, h * .145));
  const top = [[4, h * .05], [w - 3, 0], [w, h * .93], [0, h]];
  const low = top.map(([x, y]) => [x - drop * .66, y + drop]);
  const path = (points: number[][]) => `M${points.map((point) => point.map((value) => value.toFixed(1)).join(",")).join("L")}Z`;
  return { under: path([low[0], top[0], top[1], top[2], low[2], low[3]]), face: path(top) };
}

/** The one main button of a screen. Without an icon it carries the record lamp. */
export function GoButton({ icon, children, className, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & {
  icon?: KitIconName;
  children: ReactNode;
}) {
  const button = useRef<HTMLButtonElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const node = button.current;
    if (!node) return;
    const measure = () => setSize({ w: node.clientWidth, h: node.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  const shape = slab(size.w, size.h);
  return (
    <button ref={button} type="button" className={className ? `pk-go ${className}` : "pk-go"} {...rest}>
      {size.w > 0 && (
        <svg className="sl" viewBox={`0 0 ${size.w} ${size.h}`} aria-hidden="true">
          <path className="un" d={shape.under} />
          <path className="fc" d={shape.face} />
        </svg>
      )}
      <span>
        {children}
        {icon ? <KitIcon name={icon} /> : <i className="pk-lamp" />}
      </span>
    </button>
  );
}
