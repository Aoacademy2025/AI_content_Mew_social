"use client";

/** 2: a wall of clips that slides by, one whole clip at a time, so no title is ever cut while you read. */
import { useEffect, useRef, type CSSProperties, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from "react";
import { Clip, GoLink, HomeIcon, StopClips, Title } from "./parts";
import { useClipsMove, useMotion, useSeen, useStopped } from "./use-home";

const WORKS = ["ready", "nine", "boss", "globe", "songkran", "stamp", "fire-girl", "bowl"];
const REST = 3200;
/** Place of clip `i` when the wall has moved by `off` clips. One clip waits on the left, out of sight. */
const placeOf = (i: number, off: number) => ((i - off + 1) % WORKS.length + WORKS.length) % WORKS.length - 1;

export function Works() {
  const wall = useRef<HTMLDivElement>(null);
  const seen = useSeen(wall);
  const motion = useMotion();
  const slides = useClipsMove();
  const stopped = useStopped();
  const at = useRef({ off: 0, aim: 0, pull: null as null | { x: number; from: number; time: number; speed: number }, reading: false });

  const place = () => {
    wall.current?.querySelectorAll<HTMLElement>(".hm-col").forEach((column, i) => {
      column.style.transform = `translateX(${(placeOf(i, at.current.off) * 100).toFixed(2)}%)`;
    });
  };
  useEffect(() => {
    if (!seen) return;
    let frame = 0, last = 0, rest = 0;
    const tick = (time: number) => {
      const now = at.current;
      const step = Math.min(50, time - last || 16);
      last = time;
      if (!now.pull) {
        if (now.off !== now.aim) {
          now.off = !motion || Math.abs(now.aim - now.off) < .002 ? now.aim : now.off + (now.aim - now.off) * (1 - Math.exp(-step / 150));
          rest = 0;
          place();
        } else if (slides && !stopped && !now.reading && (rest += step) > REST) now.aim += 1;
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [seen, motion, slides, stopped]);
  useEffect(() => {
    const move = (event: PointerEvent) => {
      const { pull, off } = at.current;
      const column = wall.current?.firstElementChild as HTMLElement | null;
      if (!pull || !column) return;
      const next = pull.from - (event.clientX - pull.x) / column.offsetWidth;
      pull.speed = (next - off) / Math.max(8, event.timeStamp - pull.time);
      pull.time = event.timeStamp;
      at.current.off = next;
      place();
    };
    const up = () => {
      const { pull, off } = at.current;
      if (!pull) return;
      at.current.aim = Math.round(off + Math.max(-1, Math.min(1, pull.speed * 160)));
      at.current.pull = null;
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
    };
  }, []);
  const keys = (event: KeyboardEvent) => {
    const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
    if (!step) return;
    event.preventDefault();
    at.current.aim += step;
  };
  return (
    <section id="works" className="hm-ss hm-s2">
      <span id="outputs" />
      <div className="hm-bg" />
      <div
        ref={wall} className="hm-wall" role="group" aria-label="คลิปจากทีมงาน เลื่อนดูได้ด้วยลูกศรซ้ายขวา" tabIndex={0} onKeyDown={keys}
        onPointerDown={(event: ReactPointerEvent) => { at.current.pull = { x: event.clientX, from: at.current.off, time: event.timeStamp, speed: 0 }; }}
        onFocus={() => { at.current.reading = true; }} onBlur={() => { at.current.reading = false; }}
      >
        {WORKS.map((name, i) => (
          <div key={name} className="hm-col" style={{ transform: `translateX(${placeOf(i, 0) * 100}%)` } as CSSProperties}><Clip src={`/home/works/${name}.mp4`} /></div>
        ))}
      </div>
      <div className="hm-wall-stop"><StopClips moves={slides} className="" /></div>
      <div className="hm-bx">
        <Title text="ผลงานจากทีมเรา" rows={["ผลงานจากทีมเรา"]} phone={["ผลงาน", "จาก", { text: "ทีมเรา", k: 1.06 }]} />
        <p className="hm-who">คลิปของทีมงาน HERO <span className="hm-in-w">บางภาพทีมเตรียมเอง</span></p>
        <button type="button" className="hm-more-work" onClick={() => { at.current.aim += 1; }}>
          ดูชุดถัดไป<HomeIcon name="next" />
        </button>
        <figure className="hm-dncr">
          {/* eslint-disable-next-line @next/next/no-img-element -- already the right size */}
          <img className="hm-st" src="/home/art/stage.webp" alt="" loading="lazy" />
          {/* eslint-disable-next-line @next/next/no-img-element -- already the right size */}
          <img className="hm-dn" src="/home/art/dancer.webp" alt="ตัวละครจากคลิปสายเต้น เต้นออกมานอกกรอบ" loading="lazy" />
        </figure>
        <GoLink href="/register">ลองทำดูบ้าง</GoLink>
      </div>
    </section>
  );
}
