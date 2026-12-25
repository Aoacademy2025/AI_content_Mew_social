"use client";

/** What the template pages share: the page itself, the main button as a link, the box, and the clip that teaches. */
import Link from "next/link";
import { useEffect, useRef, useState, type AnchorHTMLAttributes, type ReactNode, type RefObject } from "react";
import { createFonts } from "@/components/create/create-font";
import { KitIcon, Lettering, type KitIconName } from "@/components/create/kit";
import { Sheet } from "@/components/create/sheet";
import { anuphan } from "@/components/layout/poster/poster-font";
import { playVideoAt } from "@/components/templates/AiTemplatesHowtoPlayer";
import {
  AI_TEMPLATES_HOWTO_CHAPTERS,
  AI_TEMPLATES_HOWTO_POSTER_SRC,
  AI_TEMPLATES_HOWTO_VIDEO_SRC,
  resolveActiveHowtoChapter,
} from "@/lib/ai-template-howto";
import { cn } from "@/lib/utils";
import "./template-shop.css";

export function Page({ name, view, children }: { name: string; view?: RefObject<HTMLDivElement | null>; children: ReactNode }) {
  return (
    <div className={cn("ve-no-padding pk tp", anuphan.variable, createFonts)} data-template-page={name}>
      <div ref={view} className="tp-view">{children}</div>
    </div>
  );
}

export function Title({ rows }: { rows: string[] }) {
  return <h1 className="pk-tt red sm" aria-label={rows.join("")}><Lettering rows={rows} /></h1>;
}

/** The main button of a screen where it leads to another address. `hard`: the page is asked for anew, as the old page does. */
export function GoLink({ icon, hard, children, className, href, ...rest }: AnchorHTMLAttributes<HTMLAnchorElement> & {
  href: string;
  icon?: KitIconName;
  hard?: boolean;
}) {
  const own = { href, className: cn("pk-go tp-go", className), ...rest };
  const words = <span>{children}{icon && <KitIcon name={icon} className={icon === "back" ? "tp-way" : undefined} />}</span>;
  return hard ? <a {...own}>{words}</a> : <Link {...own}>{words}</Link>;
}

/** A box with a print in it: what a template is, and what stands where there is none. */
export function BoxArt({ className }: { className?: string }) {
  return (
    <svg className={cn("tp-box", className)} viewBox="0 0 220 210" aria-hidden="true">
      <g transform="translate(-7 9)" fill="#00d5c8" stroke="#00d5c8" strokeWidth="7" strokeLinejoin="round">
        <path d="M66 14 142 6l9 98H75zM20 98l28-26h124l28 26-14 100H34z" />
      </g>
      <g stroke="#0b0b0b" strokeWidth="5" strokeLinejoin="round" strokeLinecap="round">
        <path d="M34 98 50 74h120l16 24z" fill="#8a4b16" />
        <path d="M66 14 142 6l10 112-76 8z" fill="#fff" />
        <path d="M78 27l53-5 7 76-53 5z" fill="#ff3d1f" />
        <path d="M98 48l24 13-21 17z" fill="#fff8ee" />
        <path d="M34 98H186l-10 100H44z" fill="#f0a04b" />
        <path d="M34 98 14 122l28 4 14-28zM186 98l20 24-28 4-14-28z" fill="#f7bd78" />
        <path d="M96 100h28v34l-7-6-7 6-7-6-7 6z" fill="#fff8ee" />
        <path d="M66 176h40M66 162h24" fill="none" />
      </g>
    </svg>
  );
}

// ── The clip that teaches ──────────────────────────────────────────────────

/** The chapters in the words of the new look; times and order come from the clip's own list. */
const CHAPTER_WORDS: Record<string, string> = {
  overview: "เทมเพลตคืออะไร",
  download: "รับชุดฟรีและโหลดไฟล์ ZIP",
  "claude-render": "เปิดใน Claude หรือ Codex แล้วลองทำคลิป",
  "custom-clip": "ใส่บทของคุณ ทำคลิปจริง",
};

/** The clip with its chapters. It starts with a press; `startAt` starts it at once, because a press opened it. */
export function Lesson({ video: given, startAt }: { video?: RefObject<HTMLVideoElement | null>; startAt?: number }) {
  const own = useRef<HTMLVideoElement>(null);
  const video = given ?? own;
  const [state, setState] = useState<"still" | "playing" | "failed">("still");
  const [active, setActive] = useState(() => resolveActiveHowtoChapter(startAt ?? 0));

  useEffect(() => {
    const node = video.current;
    if (startAt === undefined) return;
    playVideoAt(node, startAt);
    return () => node?.pause();
  }, [startAt, video]);

  const play = (seconds: number) => {
    setActive(resolveActiveHowtoChapter(seconds));
    playVideoAt(video.current, seconds, () => setState("playing"));
  };

  return (
    <div className="tp-lesson">
      <div className="tp-screen">
        <video
          ref={video} src={AI_TEMPLATES_HOWTO_VIDEO_SRC} poster={AI_TEMPLATES_HOWTO_POSTER_SRC} controls={state === "playing"} playsInline preload="none"
          aria-label="คลิปสอนใช้เทมเพลต 3 นาที"
          onPlay={() => setState("playing")}
          onTimeUpdate={(event) => setActive(resolveActiveHowtoChapter(event.currentTarget.currentTime))}
          onError={() => setState("failed")}
        />
        {state === "failed" && <button type="button" className="tp-cover tp-lost" onClick={() => { setState("still"); video.current?.load(); }}><KitIcon name="again" />โหลดคลิปสอนอีกครั้ง</button>}
        {state === "still" && <button type="button" className="tp-cover" aria-label="เล่นคลิปสอนใช้เทมเพลต 3 นาที มีเสียง" onClick={() => play(0)}><span className="tp-play"><KitIcon name="play" /></span></button>}
      </div>
      <div className="tp-chapters" role="group" aria-label="ข้ามไปที่ตอนในคลิป">
        {AI_TEMPLATES_HOWTO_CHAPTERS.map((chapter, index) => (
          <button key={chapter.id} type="button" aria-pressed={state === "playing" && active === index} onClick={() => play(chapter.seconds)}>
            <b>{chapter.time.replace(/^0/, "")}</b>{CHAPTER_WORDS[chapter.id] ?? chapter.title}
          </button>
        ))}
      </div>
    </div>
  );
}

/** A word that opens the clip over the page. */
export function LessonButton({ children, startAt = 0 }: { children: ReactNode; startAt?: number }) {
  const [opener, setOpener] = useState<HTMLElement | null>(null);
  return (
    <>
      <button type="button" className="tp-word" onClick={(event) => setOpener(event.currentTarget)}><KitIcon name="play" /><span>{children}</span></button>
      {opener && (
        <Sheet title="วิธีใช้" opener={opener} onClose={() => setOpener(null)}>
          <Lesson startAt={startAt} />
          <Link className="pk-lk" href="/docs/ai-templates">อ่านคู่มือเต็ม</Link>
        </Sheet>
      )}
    </>
  );
}

export function GuideLink({ children }: { children: ReactNode }) {
  return <Link className="tp-word" href="/docs/ai-templates"><KitIcon name="sub" /><span>{children}</span></Link>;
}

/** From the file to the first clip. */
export function Steps() {
  return (
    <ol className="tp-steps">
      <li><b>แตกไฟล์ ZIP</b>Mac กดสองครั้ง ส่วน Windows เลือก Extract All ให้ได้โฟลเดอร์</li>
      <li><b>เปิดโฟลเดอร์ในแอป</b>ใช้ Claude Desktop แท็บ Code หรือ Codex Desktop อย่าลากไฟล์ ZIP ลงในแชท</li>
      <li><b>พิมพ์สั่งเป็นภาษาไทย</b>เริ่มด้วย “ช่วยอ่าน README แล้วลองทำคลิปตัวอย่างให้ดูหน่อย”</li>
    </ol>
  );
}
