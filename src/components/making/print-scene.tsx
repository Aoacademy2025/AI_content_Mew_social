"use client";

/** The poster of the clip, the printer who rolls colour over it, and the plug that comes out when the net is gone. */
import { useEffect, useId, useLayoutEffect, useRef, type CSSProperties, type RefObject } from "react";
import { PRESS_SIZES, startPress, type Press, type PressScene } from "./press";

const INK = "#0b0b0b";
const PAPER = "#fff8ee";
const PLATE = "#00D5C8";
/** The colours of the four steps, as on the roller. */
const DOTS = ["#00D5C8", "#F5A65B", "#FFB3A0", "#fff"];

/** Turquoise, turquoise and orange, all colours: what the inks make of the picture. */
function inks(...colours: string[]) {
  const channel = (at: number) => colours.map((colour) => (parseInt(colour.slice(at, at + 2), 16) / 255).toFixed(3)).join(" ");
  return { r: channel(1), g: channel(3), b: channel(5) };
}
const ONE = inks("#008A84", "#00B8AE", "#5EDDD3", "#C9F1E6", "#FFF8EE");
const TWO = inks("#00857F", "#2FA79B", "#F39A4E", "#FBC78F", "#FFF3E0");
const GREY = ".299 .587 .114 0 0  .299 .587 .114 0 0  .299 .587 .114 0 0  0 0 0 1 0";

function InkFilters() {
  return (
    <svg className="mk-filters" width="0" height="0" aria-hidden="true">
      {([["mk-one", ONE], ["mk-two", TWO]] as const).map(([id, table]) => (
        <filter key={id} id={id} colorInterpolationFilters="sRGB">
          <feColorMatrix values={GREY} />
          <feComponentTransfer>
            <feFuncR type="table" tableValues={table.r} />
            <feFuncG type="table" tableValues={table.g} />
            <feFuncB type="table" tableValues={table.b} />
          </feComponentTransfer>
        </filter>
      ))}
      <filter id="mk-lift" colorInterpolationFilters="sRGB">
        <feColorMatrix values=".78 0 0 0 .24  0 .84 0 0 .13  0 0 .86 0 .09  0 0 0 1 0" />
      </filter>
    </svg>
  );
}

function Line({ d, width, colour }: { d: string; width: number; colour: string }) {
  return <path d={d} fill="none" stroke={colour} strokeWidth={width} strokeLinecap="round" strokeLinejoin="round" />;
}
function Shape({ d, fill }: { d: string; fill: string }) {
  return <path d={d} fill={fill} stroke={INK} strokeWidth="5" strokeLinejoin="round" />;
}

const CORD = "M8,-420 C-22,-330 14,-250 0,-190 C-14,-130 16,-90 0,-34";
const BODY = "M-27,-36 C-27,-48 27,-48 27,-36 L30,6 C30,24 -30,24 -30,6Z";
const PINS = "M-12,16 L-12,44 M12,16 L12,44";
const SOCKET = "M-32,2 C-32,-10 32,-10 32,2 L32,40 C32,62 -32,62 -32,40Z";
const WALL_CORD = "M0,54 C0,100 34,110 26,150 C20,180 0,190 0,240";

/** No net: a plug that has come out of its socket. Both lie flat, the cord runs off the page. */
function Plug({ phone, place }: { phone: boolean; place: RefObject<SVGGElement | null> }) {
  const plug = (colour: string) => <><Line d={CORD} width={28} colour={colour} /><Line d={BODY} width={21} colour={colour} /><Line d={PINS} width={24} colour={colour} /></>;
  const socket = (colour: string) => <><Line d={WALL_CORD} width={28} colour={colour} /><Line d={SOCKET} width={21} colour={colour} /></>;
  return (
    <g ref={place}>
      <g transform="rotate(96) translate(-6 -22)">
        <g className="mk-sway">
          <g transform="translate(10 9)">{plug(PLATE)}</g>
          {plug(PAPER)}
          <Line d={CORD} width={13} colour={INK} />
          <Line d={PINS} width={12} colour={INK} />
          <Line d={PINS} width={4} colour="#cfc9be" />
          <Shape d={BODY} fill="#FF3D1F" />
          <Line d="M-15,-30 L-15,-4" width={5} colour="#ffb3a0" />
        </g>
      </g>
      <g transform="rotate(80) translate(6 54)">
        <g transform="translate(10 9)">{socket(PLATE)}</g>
        {socket(PAPER)}
        <Line d={WALL_CORD} width={13} colour={INK} />
        <Shape d={SOCKET} fill={PAPER} />
        <Line d="M-12,4 L-12,16 M12,4 L12,16" width={8} colour={INK} />
      </g>
      <Line
        d={phone ? "M-32,-48 l-7,-17 M-8,-51 l2,-18 M-32,50 l-7,16 M-8,52 l3,17" : "M-34,-50 l-9,-24 M-8,-54 l3,-26 M-34,54 l-8,22 M-8,56 l5,24"}
        width={7}
        colour={INK}
      />
    </g>
  );
}

/** The page around the scene: its words take room on a phone. A `ref` of the page is not there yet when the scene starts. */
const pageOf = (stage: HTMLElement | null) => stage?.closest<HTMLElement>(".mk-wrap") ?? null;

export function PrintScene({ scene, name, inked, plugOut, phone, still, layoutKey, onBroken }: {
  scene: PressScene;
  /** The first words of the clip; "" = not known. */
  name: string;
  /** How many of the four inks are on the poster; null = no ink dots. */
  inked: number | null;
  plugOut: boolean;
  phone: boolean;
  still: boolean;
  /** Changes when words that take room come or go. */
  layoutKey: string;
  /** The picture of the example cannot be loaded. */
  onBroken: () => void;
}) {
  const id = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const stage = useRef<HTMLDivElement>(null);
  const under = useRef<HTMLDivElement>(null);
  const slider = useRef<HTMLDivElement>(null);
  const over = useRef<HTMLDivElement>(null);
  const man = useRef<SVGSVGElement>(null);
  const plug = useRef<SVGGElement>(null);
  const press = useRef<Press | null>(null);
  const broken = useRef(onBroken);
  useEffect(() => { broken.current = onBroken; });

  useLayoutEffect(() => {
    const page = pageOf(stage.current);
    if (!page || !stage.current || !under.current || !slider.current || !over.current || !man.current) return;
    const moving = () => ({
      plug: plug.current,
      heading: page.querySelector<HTMLElement>(".mk-head")!,
      counter: page.querySelector<HTMLElement>(".mk-work"),
    });
    const running = startPress(
      { wrap: page, stage: stage.current, under: under.current, window: slider.current, over: over.current, man: man.current, ...moving() },
      { phone, still, id, onBroken: () => broken.current() },
    );
    press.current = running;
    let first = true;
    const observer = new ResizeObserver(() => {
      if (first) first = false;
      else running.fit(moving());
    });
    observer.observe(page.parentElement ?? page);
    let gone = false;
    // The letters of the design come after the first picture and are wider or higher than those before them.
    void document.fonts?.ready.then(() => { if (!gone) running.fit(moving()); });
    return () => {
      gone = true;
      observer.disconnect();
      running.stop();
      press.current = null;
    };
  }, [phone, still, id]);

  const { mode, step, sweat, clip } = scene;
  const tile = clip?.tile ?? null;
  const words = clip?.words ?? null;
  useLayoutEffect(() => {
    press.current?.show({ mode, step, sweat, clip: words === null ? null : { tile, words } });
  }, [mode, step, sweat, tile, words, phone, still]);
  useLayoutEffect(() => {
    const page = pageOf(stage.current);
    if (page) press.current?.fit({ plug: plug.current, counter: page.querySelector<HTMLElement>(".mk-work") });
  }, [layoutKey, plugOut, phone, still]);

  const size = PRESS_SIZES[phone ? "phone" : "wide"];
  const { pw: w, ph: h } = size;
  const sheet = `M0,4 L${w - 2},0 L${w},${h - 2} L74,${h} C48,${h - 6} 20,${h - 26} 3,${h - 66}Z`;
  const places = { "--sw": size.sw, "--sh": size.sh, "--px": size.px, "--py": size.py, "--pw": w, "--ph": h, "--pad": size.pad } as CSSProperties;
  return (
    <div className="mk-stage" ref={stage} style={places} data-mode={mode}>
      <InkFilters />
      {name && (
        <p className="mk-plate">
          <span className="sr-only">คลิป </span>
          {/* On the tag the name turns between words, not inside one. */}
          <span className="mk-name">{name.split(" ").map((word, index) => <span key={index}>{index > 0 && " "}<i data-whole={word.length < 20 || undefined}>{word}</i></span>)}</span>
        </p>
      )}
      <svg className="mk-plug" viewBox={`0 0 ${size.sw} ${size.sh}`} aria-hidden="true">
        {plugOut && <Plug phone={phone} place={plug} />}
      </svg>
      <div className="mk-poster" aria-hidden="true">
        <svg className="mk-sheet" viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none">
          <path d={sheet} fill={INK} transform="translate(-7 9)" />
          <path d={sheet} fill={PAPER} />
        </svg>
        <div className="mk-pic">
          <div className="mk-lay" ref={under} />
          <div className="mk-win" ref={slider}><div className="mk-lay" ref={over} /></div>
        </div>
        <div className="mk-cap">
          <span>{name}</span>
          {/* A long name gets the room of the ink dots. */}
          {inked !== null && name.length <= 18 && (
            <span className="mk-inks">{DOTS.map((colour, index) => <i key={colour} style={index < inked ? { background: colour } : undefined} />)}</span>
          )}
        </div>
        <svg className="mk-sheet" viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none">
          <path
            d={`M74,${h} C54,${h - 22} 48,${h - 44} 56,${h - 68} C38,${h - 58} 18,${h - 58} 3,${h - 66} C20,${h - 26} 48,${h - 6} 74,${h}Z`}
            fill="#e6d3b5" stroke={INK} strokeWidth="4.5" strokeLinejoin="round"
          />
          <path d={`M16,${h - 55} C30,${h - 53} 40,${h - 55} 48,${h - 59}`} stroke={PAPER} strokeWidth="5" fill="none" strokeLinecap="round" />
        </svg>
      </div>
      <svg className="mk-man" ref={man} viewBox={`0 0 ${size.sw} ${size.sh}`} aria-hidden="true" />
    </div>
  );
}
