"use client";

/** The first screen: a woman with a megaphone, and a pile of clips that come out of her stories. */
import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type CSSProperties, type RefObject } from "react";
import { preload } from "react-dom";
import { InkAccent, PrintRim } from "@/components/cinema/ink-accent";
import { Drawing, GoLink, HomeIcon, Icon, StopClips, Title, cx } from "./parts";
import { TRY } from "./home-words";
import { play, useClipsMove, useMotion, useSeen, useStopped, useWide } from "./use-home";

/** `top`, `light`: where the clip sits in the printed ground and how light it prints. `prop`: what jumps out of the picture. */
const CLIPS = [
  { file: "girl", prop: "cup", top: "24%", light: 1.3 },
  { file: "unboxing", prop: "box", top: "0%", light: 1.05 },
  { file: "boat", prop: "boat", top: "4%", light: 1.05 },
  { file: "coffee-comic", prop: "drip", top: "22%", light: 1.3 },
  { file: "first-100k", prop: "coins", top: "28%", light: 1.25 },
];
const FIRST_TURN = 5400;
const TURN = 6200;

const LINKS = [["/docs", "วิธีใช้งาน"], ["/docs/mcp-agent", "เชื่อม AI"], ["#works", "ผลงาน"], ["/pricing", "ราคา"]] as const;

function Menu() {
  const box = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const close = (back: boolean) => {
      if (!box.current?.open) return;
      box.current.open = false;
      if (back) box.current.querySelector("summary")?.focus();
    };
    const key = (event: KeyboardEvent) => { if (event.key === "Escape") close(true); };
    const away = (event: Event) => { if (event.target instanceof Node && !box.current?.contains(event.target)) close(false); };
    document.addEventListener("keydown", key);
    document.addEventListener("pointerdown", away);
    document.addEventListener("focusin", away);
    return () => {
      document.removeEventListener("keydown", key);
      document.removeEventListener("pointerdown", away);
      document.removeEventListener("focusin", away);
    };
  }, []);
  return (
    <details ref={box} className="hm-mm">
      <summary className="hm-mb" aria-label="เมนู">
        <svg viewBox="0 0 26 26" fill="none" stroke="currentColor" strokeWidth="4.4" strokeLinecap="round" aria-hidden="true"><path d="M3 6H23" /><path d="M3 13H23" /><path d="M3 20H23" /></svg>
      </summary>
      <nav className="hm-ms" aria-label="เมนู" onClick={() => { if (box.current) box.current.open = false; }}>
        {LINKS.map(([href, label]) => <Link key={href} href={href} prefetch={false}>{label}</Link>)}
      </nav>
    </details>
  );
}

/** The chosen clip, printed on the red ground. A new print grows in a ring out of the clip that changed. */
function Print({ n, pile, moves }: { n: number; pile: RefObject<HTMLDivElement | null>; moves: boolean }) {
  const press = useRef<HTMLDivElement>(null);
  const film = useWide() && moves;
  const [prints, setPrints] = useState([{ n: 0, turn: 0, x: "70%", y: "50%" }]);
  const last = prints[prints.length - 1];
  useEffect(() => {
    if (last.n === n) return;
    let gone = false;
    const image = new Image();
    image.src = `/home/first/${CLIPS[n].file}-print.webp`;
    // The old print stays until the new one has a picture.
    void image.decode().catch(() => {}).then(() => {
      if (gone || !press.current || !pile.current) return;
      const ground = press.current.getBoundingClientRect();
      const from = pile.current.getBoundingClientRect();
      const x = `${((from.left + from.width / 2 - ground.left) / ground.width * 100).toFixed(1)}%`;
      const y = `${((from.top + from.height / 2 - ground.top) / ground.height * 100).toFixed(1)}%`;
      setPrints((all) => [...all.slice(-1), { n, turn: all[all.length - 1].turn + 1, x, y }]);
    });
    return () => { gone = true; };
  }, [n, last.n, pile]);
  useEffect(() => {
    if (prints.length < 2) return;
    const tidy = setTimeout(() => setPrints((all) => all.slice(-1)), 1300);
    return () => clearTimeout(tidy);
  }, [prints]);
  const from = { "--ox": last.x, "--oy": last.y } as CSSProperties;
  return (
    <div className="hm-prn" aria-hidden="true">
      <div className="hm-press" ref={press}>
        {prints.map((print) => {
          const { file, top, light } = CLIPS[print.n];
          return (
            <div key={print.turn} className="hm-im hm-go-r" style={{ "--ox": print.x, "--oy": print.y, "--gy": top, "--gb": light } as CSSProperties}>
              {/* eslint-disable-next-line @next/next/no-img-element -- printed as dots */}
              <img src={`/home/first/${file}-print.webp`} alt="" />
              {film && <video src={`/home/first/${file}-print.mp4`} muted loop playsInline autoPlay tabIndex={-1} />}
            </div>
          );
        })}
        <i key={last.turn} className="hm-ring hm-go-r" style={from} /><i className="hm-calm" /><i className="hm-scr" />
      </div>
    </div>
  );
}

/** The clips lie on each other; the one on top plays, two wait behind it with their clean pictures, one gets ready. */
function Sheet({ file, place, next, moves, seen }: { file: string; place: number; next: boolean; moves: boolean; seen: boolean }) {
  const video = useRef<HTMLVideoElement>(null);
  const top = place === 0;
  const film = moves && (top || place === 1 || next);
  useEffect(() => {
    if (top && video.current) video.current.currentTime = 0;
  }, [top]);
  useEffect(() => {
    if (top && film && seen) play(video.current);
    else video.current?.pause();
  }, [top, film, seen]);
  return (
    <div className="hm-sheet" data-p={place}>
      {/* eslint-disable-next-line @next/next/no-img-element -- already the right size */}
      {(top || place === 1 && moves || next) && <img src={`/home/first/${file}.webp`} alt="" />}
      {film && <video ref={video} src={`/home/first/${file}.mp4`} muted loop playsInline preload="auto" tabIndex={-1} />}
      {/* No half words at the edges of a clip that waits. */}
      {/* eslint-disable-next-line @next/next/no-img-element -- already the right size */}
      {(place === 1 || place === 2) && <img className="hm-cl" src={`/home/first/${file}-print.webp`} alt="" />}
      {top && <PrintRim />}
    </div>
  );
}

/** She looks at a new clip, laughs at you, checks the button; a moving pointer has her full attention. */
function useHerEyes(stage: RefObject<HTMLElement | null>, pile: RefObject<HTMLDivElement | null>, go: RefObject<HTMLAnchorElement | null>, n: number, ready: boolean) {
  const held = useRef(-Infinity);
  const look = useCallback((x?: number, y?: number) => {
    const her = stage.current?.querySelector<SVGElement>(".hm-her svg");
    const eyes = her?.querySelector<SVGElement>(".ee");
    const laughing = her?.querySelector<SVGElement>(".wk");
    if (!her || !eyes || !laughing) return;
    const open = x !== undefined && y !== undefined;
    eyes.style.display = open ? "inline" : "none";
    laughing.style.display = open ? "none" : "";
    if (!open) return;
    const box = her.getBoundingClientRect();
    const dx = x - box.left - box.width * .514;
    const dy = y - box.top - box.height * .4;
    const far = Math.max(Math.hypot(dx, dy), box.width * .4);
    eyes.style.translate = `${(dx / far * 13).toFixed(1)}px ${(dy / far * 9).toFixed(1)}px`;
  }, [stage]);
  useEffect(() => {
    if (!ready) return;
    const at = (element: Element | null) => {
      if (!element) return;
      const box = element.getBoundingClientRect();
      look(box.left + box.width / 2, box.top + box.height / 2);
    };
    const plan: [() => void, number][] = n === 0
      ? [[() => at(pile.current), 2600], [() => look(), 3500]]
      : [[() => at(pile.current), 240], [() => look(), 1300], [() => at(go.current), 3900], [() => look(), 4700]];
    const timers = plan.map(([act, wait]) => setTimeout(() => { if (performance.now() - held.current > 1500) act(); }, wait));
    return () => timers.forEach(clearTimeout);
  }, [n, ready, look, pile, go]);
  useEffect(() => {
    if (!ready) return;
    let back: ReturnType<typeof setTimeout>;
    const follow = (event: PointerEvent) => {
      if (event.pointerType !== "mouse") return;
      held.current = performance.now();
      look(event.clientX, event.clientY);
      clearTimeout(back);
      back = setTimeout(() => look(), 1600);
    };
    window.addEventListener("pointermove", follow, { passive: true });
    return () => { clearTimeout(back); window.removeEventListener("pointermove", follow); };
  }, [ready, look]);
}

/** Things that are nearer to you move more when the pointer moves. */
function useDepth(stage: RefObject<HTMLElement | null>, on: boolean) {
  useEffect(() => {
    const node = stage.current;
    if (!on || !node || !window.matchMedia("(hover: hover)").matches) return;
    let x = 0, y = 0, toX = 0, toY = 0, frame = 0;
    const step = () => {
      x += (toX - x) * .09;
      y += (toY - y) * .09;
      node.style.setProperty("--mx", x.toFixed(3));
      node.style.setProperty("--my", y.toFixed(3));
      frame = Math.abs(toX - x) + Math.abs(toY - y) > .002 ? requestAnimationFrame(step) : 0;
    };
    const move = (event: PointerEvent) => {
      toX = event.clientX / window.innerWidth * 2 - 1;
      toY = event.clientY / window.innerHeight * 2 - 1;
      if (!frame) frame = requestAnimationFrame(step);
    };
    window.addEventListener("pointermove", move, { passive: true });
    return () => { cancelAnimationFrame(frame); window.removeEventListener("pointermove", move); };
  }, [stage, on]);
}

export function FirstScreen({ ref: stage, trialMinutes }: { trialMinutes: number | null; ref: RefObject<HTMLElement | null> }) {
  for (const picture of ["girl", "girl-print"]) preload(`/home/first/${picture}.webp`, { as: "image", fetchPriority: "high" });
  const pile = useRef<HTMLDivElement>(null);
  const go = useRef<HTMLAnchorElement>(null);
  const moves = useClipsMove();
  const motion = useMotion();
  const stopped = useStopped();
  const seen = useSeen(stage) && !stopped;
  const [turn, setTurn] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const [drawn, setDrawn] = useState(false);
  const n = turn % CLIPS.length;
  const ready = useCallback(() => setDrawn(true), []);
  // What comes later waits until the first view has everything.
  useEffect(() => {
    if (document.readyState === "complete") { const soon = setTimeout(() => setLoaded(true)); return () => clearTimeout(soon); }
    const done = () => setLoaded(true);
    window.addEventListener("load", done);
    return () => window.removeEventListener("load", done);
  }, []);
  useEffect(() => {
    if (!moves || !seen || !loaded) return;
    let wait: ReturnType<typeof setTimeout>;
    const next = () => {
      if (document.hidden) wait = setTimeout(next, TURN);
      else setTurn((now) => now + 1);
    };
    wait = setTimeout(next, turn === 0 ? FIRST_TURN : TURN);
    return () => clearTimeout(wait);
  }, [moves, seen, loaded, turn]);
  useHerEyes(stage, pile, go, n, motion && drawn && !stopped);
  useDepth(stage, motion && !stopped);
  const count = CLIPS.length;
  return (
    <section className={cx("hm-stage", turn === 0 && "hm-first", stopped && "hm-paused")} ref={stage} aria-label="HERO AI Creator Studio">
      <Print n={n} pile={pile} moves={moves && !stopped} />
      <div className="hm-box">
        <header className="hm-top">
          {/* eslint-disable-next-line @next/next/no-img-element -- the drawn logo */}
          <Link className="hm-logo" href="/" prefetch={false} aria-label="HERO AI Creator Studio หน้าแรก"><img src="/brand/logo-row.svg" alt="" width={261} height={24} /></Link>
          <nav className="hm-links" aria-label="เมนูหลัก">{LINKS.map(([href, label]) => <Link key={href} className="hm-in" href={href} prefetch={false}>{label}</Link>)}</nav>
          <Link className="hm-in hm-log" href="/login" prefetch={false}>เข้าสู่ระบบ</Link>
          <Menu />
        </header>
        <Title as="h1" className="hm-head" text="แค่มีเรื่องเล่า ก็มีคลิปพร้อมลง" rows={["แค่มีเรื่องเล่า", { text: "ก็มี", k: .95 }, { text: "พร้อมลง", k: 1.11 }]} />
        {/* One word of the headline is drawn, not typed: คลิป. It stands in the gap that the letters leave. */}
        {/* eslint-disable-next-line @next/next/no-img-element -- a drawing */}
        <div className="hm-klip" aria-hidden="true"><img src="/home/art/word.svg" alt="" /></div>
        <div className="hm-pile" ref={pile} aria-hidden="true">
          {CLIPS.map(({ file }, i) => {
            return <Sheet key={file} file={file} place={(n - i + count) % count} next={loaded && moves && i === (n + 1) % count} moves={moves} seen={seen} />;
          })}
        </div>
        <div className="hm-reel hm-pile-stop" role="group" aria-label="ตัวอย่างคลิป">
          <StopClips moves={moves} className="" />
          <button type="button" aria-label={`ดูคลิปถัดไป ขณะนี้คลิปที่ ${n + 1} จาก ${count}`} onClick={() => setTurn((now) => now + 1)}>
            <span>{n + 1} / {count}</span><HomeIcon name="next" />
          </button>
        </div>
        <div className="hm-fig hm-auntie hm-star" aria-hidden="true"><div><div className="hm-tw">
          {/* eslint-disable-next-line @next/next/no-img-element -- a drawing */}
          <img src="/home/art/hole.svg" alt="" />
          <Drawing key="her" name="woman" className="hm-her" eager onReady={ready} />
          <InkAccent kind="wave" />
        </div></div></div>
        {CLIPS.map(({ prop }, i) => (i === n || (loaded && moves && i === (n + 1) % count)) && (
          <div key={prop} className={cx("hm-fig hm-act", `hm-prop-${prop}`, i === n && "hm-on")} aria-hidden="true">
            {/* eslint-disable-next-line @next/next/no-img-element -- a drawing */}
            <div><div className="hm-bo"><img src={`/home/art/${prop}.svg`} alt="" /></div></div>
          </div>
        ))}
        <i className="hm-desk" />
        <p className="hm-say">วางสคริปต์ ได้คลิปพร้อมเสียงพากย์และซับไทย</p>
        <GoLink ref={go} href="/register">{TRY}</GoLink>
        <a className="hm-how-link" href="#how"><Icon name="play" />ดูวิธีทำ</a>
        <p className="hm-note">{trialMinutes !== null && `ทำคลิปได้รวม ${trialMinutes} นาที · `}ไม่ต้องใช้บัตร<span>ครบ 7 วัน กลับไปใช้แผนฟรีอัตโนมัติ</span></p>
      </div>
    </section>
  );
}
