"use client";

/** 4: one clip taken apart. Take a layer off and the clip loses it; the pencil changes a word in the sheet and in the clip. */
import { useCallback, useEffect, useRef, useState } from "react";
import { PAWS } from "./drawings";
import { TRY } from "./home-words";
import { Clip, Drawing, GoLink, Inline, Title, cx } from "./parts";
import { useMotion, useSeen, useWide } from "./use-home";

/** `phone`: another name where the line below it has no room. */
const LAYERS = [
  { name: "ภาพ", phone: "ภาพตามเนื้อหา", says: "เปลี่ยนตามเนื้อหา" },
  { name: "ซับตรงเสียง", phone: "", says: "" },
  { name: "เสียงพากย์ไทย", phone: "15 เสียงไทย", says: "เลือกได้ 15 แบบ" },
  { name: "เพลง", phone: "", says: "เลือกเพลงและความดังได้" },
];
const WORDS = ["ของดี", "ของใหม่", "ของขวัญ"];
/** Every word begins with this; only what follows is rubbed out and written again. */
const STAYS = "ของ".length;
/** The clean clip, slowed down: the second at which each card is spoken. */
const CARDS = [0, 2.9, 4.1];
const RATE = .62;
const PENCIL = [[-122, 346, 4, 0], [0, 0, 110, .14], [-52, -2, 104, .42], [-50, 3, 106, .5], [2, 0, 112, .82], [-122, 346, 4, 1]];

export function Layers() {
  const section = useRef<HTMLElement>(null);
  const whole = useRef<HTMLVideoElement>(null);
  const picture = useRef<HTMLVideoElement>(null);
  const pencil = useRef<HTMLImageElement>(null);
  const seen = useSeen(section);
  const motion = useMotion();
  const wide = useWide();
  const [on, setOn] = useState([true, true, true, true]);
  const [card, setCard] = useState(0);
  const [word, setWord] = useState(WORDS[0]);
  const n = useRef(0);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);

  const change = useCallback((still: boolean) => {
    timers.current.forEach(clearTimeout);
    const old = WORDS[n.current % WORDS.length];
    n.current += 1;
    const next = WORDS[n.current % WORDS.length];
    if (still) { setWord(next); return; }
    const hand = pencil.current;
    if (hand && hand.offsetWidth) {
      const unit = hand.offsetWidth / 158;
      hand.animate(PENCIL.map(([x, y, turn, offset]) => ({ transform: `translate(${x * unit}px,${y * unit}px) rotate(${turn}deg)`, offset })), { duration: 2300, easing: "ease-in-out" });
    }
    const later = (text: string, wait: number) => setTimeout(() => setWord(text), wait);
    timers.current = [
      ...Array.from({ length: old.length - STAYS }, (_, i) => later(old.slice(0, old.length - 1 - i), 340 + i * 130)),
      ...Array.from({ length: next.length - STAYS }, (_, i) => later(next.slice(0, STAYS + 1 + i), 1180 + i * 150)),
    ];
  }, []);
  useEffect(() => () => timers.current.forEach(clearTimeout), []);

  // One clock for all layers: the clip.
  useEffect(() => {
    if (!seen) return;
    let frame = 0, was = Infinity;
    const beat = () => {
      const film = whole.current;
      if (film && film.readyState > 1) {
        const t = film.currentTime;
        setCard(CARDS.findLastIndex((start) => t >= start));
        const twin = picture.current;
        if (twin && twin.readyState > 1 && Math.abs(twin.currentTime - t) > .25) twin.currentTime = t;
        if (motion && was < .45 && t >= .45 && t < 1.2) change(false);
        was = t;
      }
      frame = requestAnimationFrame(beat);
    };
    frame = requestAnimationFrame(beat);
    return () => cancelAnimationFrame(frame);
  }, [seen, motion, change]);

  const press = () => {
    // Back to the sentence that has the word, just past the moment at which it changes by itself.
    if (whole.current && whole.current.readyState > 0) whole.current.currentTime = .5;
    setCard(0);
    change(!motion);
  };
  const cards = [<>แกะกล่อง<em>{word}</em></>, "จัดเสร็จ", "โต๊ะโล่งทันที"];
  const pill = (i: number) => cx("hm-pill", card === i && "hm-now");
  const inside = [
    <Clip key="picture" src="/home/clips/unboxing.mp4" film={picture} rate={RATE} />,
    <span key="words">
      <span className={pill(0)} style={{ top: "10%" }}><span className="hm-d-only">แกะกล่อง</span><em>{word}</em></span>
      <span className={pill(1)} style={{ top: "31%" }}>จัดเสร็จ</span>
      <span className={pill(2)} style={{ top: "52%" }}>โต๊ะโล่งทันที</span>
      {/* eslint-disable-next-line @next/next/no-img-element -- already the right size */}
      <img ref={pencil} className="hm-pn" src="/home/art/pencil.webp" alt="" loading="lazy" />
    </span>,
    <Drawing key={wide ? "voices" : "voices-six"} name={wide ? "voices" : "voices-six"} />,
    <Drawing key={wide ? "note" : "note-small"} name={wide ? "note" : "note-small"} />,
  ];
  return (
    <section ref={section} id="all" className="hm-ss hm-s4 hm-cream">
      <div className="hm-bg" />
      <div className="hm-bx">
        <Title className="red hm-h" text="ครบในคลิปเดียว" rows={["ครบในคลิปเดียว"]} phone={["ครบใน", { text: "คลิปเดียว", k: 1.24 }]} />
        <p className="hm-ln">กดแต่ละชั้น แล้วดูคลิปเปลี่ยน</p>
        <svg className="hm-eq" viewBox="0 0 1440 900" aria-hidden="true">
          <g fill="#0b0b0b" stroke="#fff8ee" strokeWidth="16" paintOrder="stroke" strokeLinejoin="round">
            {[0, 252, 504].map((x) => <path key={x} transform={`translate(${x})`} d="M286 482h14v-14h14v14h14v14h-14v14h-14v-14h-14z" />)}
            <path d="M1034 474h40v13h-40zM1034 495h40v13h-40z" />
          </g>
        </svg>
        {LAYERS.map((layer, i) => (
          <button key={layer.name} type="button" className={`hm-lay hm-l${i + 1}`} aria-pressed={on[i]} onClick={() => setOn((all) => all.map((each, k) => k === i ? !each : each))}>
            <span className="hm-sh" aria-hidden="true">{inside[i]}</span>
            <span className="hm-nm">{layer.phone ? <><span className="hm-d-only">{layer.name}</span><span className="hm-m-only">{layer.phone}</span></> : layer.name}</span>
            {layer.says && <span className="hm-ds">{layer.says}</span>}
          </button>
        ))}
        <button type="button" className="hm-pencil" onClick={press}>
          {/* eslint-disable-next-line @next/next/no-img-element -- already the right size */}
          <img src="/home/art/pencil.webp" alt="" loading="lazy" />แก้ได้ทุกคำก่อนโหลด
        </button>
        <figure className={cx("hm-clip hm-fin", ...on.map((each, i) => !each && `hm-no${i + 1}`))} aria-label="คลิปที่รวมทุกชั้นแล้ว">
          <Drawing className="hm-pv" name="grandmother" />
          <Clip src="/home/clips/unboxing.mp4" film={whole} rate={RATE} />
          <figcaption className="hm-cap"><span>{cards[card]}</span></figcaption>
          <Drawing className="hm-pm" name="note-small" />
          <Inline className="hm-paws" box="-20 -8 340 70" svg={PAWS} />
        </figure>
        <GoLink href="/register">{TRY}</GoLink>
      </div>
    </section>
  );
}
