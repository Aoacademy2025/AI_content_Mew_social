"use client";

/** The chat at work, twelve seconds an order. It starts finished, so the first look already shows a clip. */
import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { Balloon, ConnectIcon, LoopVideo, Phrases } from "./bits";

/** The three orders shown in the chat and under it. `|` is where a line may break. */
export const ORDERS = [
  "ทำคลิปจากสคริปต์นี้| ใช้สไตล์การ์ตูนดราม่า",
  "ขอเปลี่ยนซับ|ให้ตัวใหญ่ขึ้น| แล้วส่งไฟล์มาให้ด้วย",
  "เขียนสคริปต์|เรื่องเก็บเงินแสนแรก |30 วินาที |แล้วทำเป็นคลิปเลย",
] as const;
export const orderText = (order: string) => order.replaceAll("|", "");

const PRICE = ["คลิปนี้ใช้", "ประมาณ 1 นาที", "จากที่เหลือ 15 นาที", "ทำเลยไหม"];
const STORY = [
  { script: ["แค่ยอมรับฟังสิบนาที", "ชีวิตก็ไม่เหมือนเดิม"], answer: PRICE, yes: "ทำเลย", caption: "แค่ยอมรับฟังสิบนาที", large: false, done: "เสร็จแล้ว" },
  { script: null, answer: ["ได้เลย", "ปรับซับให้ใหญ่ขึ้น", "แล้วส่งไฟล์ให้"], yes: "แก้เลย", caption: "แค่ยอมรับฟังสิบนาที", large: true, done: "แก้แล้ว" },
  { script: null, answer: PRICE, yes: "ทำเลย", caption: "เงินเดือนน้อยก็ปั้นพอร์ตแสนแรก", large: false, done: "เสร็จแล้ว" },
] as const;

const segmenter = new Intl.Segmenter("th", { granularity: "grapheme" });
const signs = (text: string) => [...segmenter.segment(text)].map((part) => part.segment);

type Shot = {
  order: number;
  /** How many signs of the order are typed; null = all. */
  typed: number | null;
  /** 1 order, 2 answer, 3 yes, 4 being made, 5 the clip is out. */
  phase: number;
  /** The clip of the order before still stands there. */
  old: boolean;
  /** The order whose clip is shown. */
  film: number;
  word: string;
};
const FINISHED: Shot = { order: 0, typed: null, phase: 5, old: true, film: 0, word: STORY[0].done };

function Typed({ text, count }: { text: string; count: number }) {
  let before = 0;
  return text.split("|").map((part, index) => {
    const all = signs(part);
    const start = before;
    before += all.length;
    const shown = Math.max(0, Math.min(all.length, count - start));
    return (
      <span key={index}>
        {index > 0 && <wbr />}
        <span className="cx-ph">
          {all.slice(0, shown).join("")}
          {count >= start && count < before && <i className="cx-car" />}
          <span className="cx-rest">{all.slice(shown).join("")}</span>
        </span>
      </span>
    );
  });
}

export function ChatScene({ view, runs, staysIn, held, moves, onHold, onPlug }: {
  view: string;
  /** The example only runs where it can come true. Elsewhere it rests with the plug out. */
  runs: boolean;
  /** Connected: the plug stays in the socket. */
  staysIn: boolean;
  held: boolean;
  /** False with reduced motion or a data saver. */
  moves: boolean;
  onHold: () => void;
  /** How far the plug is in, 0 to 1. */
  onPlug: (inn: number) => void;
}) {
  const [shot, setShot] = useState<Shot>(FINISHED);
  const scene = useRef<HTMLDivElement>(null);
  const heldNow = useRef(held);
  const plug = useRef(onPlug);
  useEffect(() => { heldNow.current = held; plug.current = onPlug; });

  useEffect(() => {
    setShot(FINISHED);
    let inn = staysIn ? 1 : 0;
    plug.current(inn);
    const node = scene.current;
    if (!runs || !moves || !node) return;

    let over = false;
    let seen = true;
    const observer = new IntersectionObserver(([entry]) => { seen = entry.isIntersecting; });
    observer.observe(node);
    const sleep = (ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, ms));
    const wait = async (ms: number) => {
      await sleep(ms);
      while (!over && (!seen || heldNow.current || document.hidden)) await sleep(300);
      if (over) throw new Error("over");
    };
    const show = (change: Partial<Shot>) => setShot((now) => ({ ...now, ...change }));
    const movePlug = (to: number) => new Promise<void>((resolve) => {
      const from = inn;
      if (from === to) return resolve();
      const start = performance.now();
      const step = (now: number) => {
        if (over) return resolve();
        const k = Math.min(1, Math.max(0, now - start) / (to ? 380 : 300));
        inn = k < 1 ? from + (to - from) * (to ? k * k * (2.2 * k - 1.2) : k * (2 - k)) : to;
        plug.current(inn);
        if (k < 1) requestAnimationFrame(step);
        else resolve();
      };
      requestAnimationFrame(step);
    });
    void (async () => {
      for (let order = 0; ;) {
        await wait(5_200);
        order = (order + 1) % STORY.length;
        show({ phase: 0, old: true });
        if (!staysIn) await movePlug(0);
        await wait(420);
        const length = signs(orderText(ORDERS[order])).length;
        show({ order, typed: 0, phase: 1 });
        await wait(300);
        for (let typed = 1; typed <= length; typed += 1) {
          show({ typed });
          await wait(2_100 / length);
        }
        show({ typed: null });
        await wait(300);
        show({ phase: 2 });
        await wait(1_500);
        show({ phase: 3 });
        await wait(700);
        show({ word: "กำลังทำ" });
        if (!staysIn) await movePlug(1);
        show({ phase: 4, old: false });
        await wait(500);
        show({ film: order });
        await wait(900);
        show({ word: STORY[order].done, phase: 5 });
      }
    })().catch(() => { /* the page went on to something else */ });
    return () => { over = true; observer.disconnect(); };
  }, [view, runs, staysIn, moves]);

  const story = STORY[shot.order];
  const film = STORY[shot.film];
  const phases = [1, 2, 3, 4, 5].filter((n) => n <= shot.phase || (n === 5 && shot.old)).map((n) => `cx-a${n}`);
  const savings = shot.film === 2;
  return (
    <div ref={scene} className={cn("cx-scn", phases, shot.old && "cx-old")}>
      <div role="img" aria-label="ตัวอย่างการสั่งทำคลิปในแชท ผู้ใช้พิมพ์สั่ง HERO บอกจำนวนนาทีที่จะใช้ ผู้ใช้ตอบว่าทำเลย แล้วคลิปก็ออกมาจากแชท">
        <div className="cx-slot">
          <div className="cx-clip cx-film">
            <LoopVideo name="smile" play={moves && !held && !savings} className={savings ? undefined : "cx-on"} />
            <LoopVideo name="jar" play={moves && !held && savings} className={savings ? "cx-on" : undefined} />
            <p className={cn("cx-cap", film.large && "cx-xl")}>{film.caption}</p>
          </div>
        </div>
        <Balloon className="cx-m1" tail={["b", .2, 30, -14]} low={["l", .5, 12, 3]}>
          <p>{shot.typed === null ? <Phrases text={ORDERS[shot.order]} /> : <Typed text={ORDERS[shot.order]} count={shot.typed} />}</p>
          {story.script && <p className="cx-att"><ConnectIcon name="pen" /><span><Phrases text={story.script.join(" |")} /></span></p>}
        </Balloon>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <div className="cx-girl"><img src="/connect/girl.svg" alt="" /></div>
        <Balloon className="cx-h cx-m2" tail={["b", .26, 34, 10]} phone={["b", .22, 20, -3]} low={["b", .36, 18, 26]} style={{ "--or": "40% 120%" } as React.CSSProperties}>
          <p>
            {story.answer.map((line, index) => (
              <span key={index}>{index > 0 && <> <br /></>}<span className="cx-ph">{line === "ประมาณ 1 นาที" ? <em>{line}</em> : line}</span></span>
            ))}
          </p>
          <span className="cx-nt cx-eg">ตัวอย่าง</span>
        </Balloon>
        <Balloon className="cx-m3" tail={["t", .24, 26, -18]} style={{ "--or": "10% 0" } as React.CSSProperties}><p>{story.yes}</p></Balloon>
        <div className="cx-dock">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img className="cx-sock" src="/connect/sock.svg" alt="" />
          <span className="cx-nt cx-hn">HERO</span>
          <span className="cx-nt cx-dn">{shot.word.endsWith("แล้ว") && <ConnectIcon name="ok" />}{shot.word}</span>
        </div>
      </div>
      {moves && (
        <div className="cx-note">
          {runs && <span className="cx-nt">ย่อเวลาให้ดูเร็วขึ้น</span>}
          <button type="button" aria-label={held ? "เล่นต่อ" : "หยุดภาพเคลื่อนไหว"} onClick={onHold}><ConnectIcon name={held ? "play" : "stop"} /></button>
        </div>
      )}
    </div>
  );
}
