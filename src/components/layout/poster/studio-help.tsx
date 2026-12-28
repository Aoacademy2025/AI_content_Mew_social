"use client";

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { usePathname } from "next/navigation";
import { useAuth } from "@clerk/nextjs";
import { CircleHelp, BookOpen, Compass, MessageCircle, Clapperboard, X } from "lucide-react";
import type { MeData } from "@/lib/use-me";
import { clipHref } from "@/components/clip/clip-href";
import { anuphan } from "./poster-font";
import "./studio-help.css";

const menu = [
  [".pk-nav a[href='/dashboard']", "สร้างคลิป", "เริ่มคลิปใหม่ที่เมนูสร้าง เลือกตัวอย่างที่ชอบแล้วใส่สคริปต์"],
  [".pk-nav a[href='/videos']", "คลิปของฉัน", "คลิปที่ทำไว้และงานที่ยังทำไม่เสร็จอยู่ที่นี่"],
  [".pk-nav a[href='/styles']", "สไตล์และแบรนด์", "เลือกสไตล์คลิป หรือจัดการแบรนด์ของคุณ"],
  [".pk-me", "โปรไฟล์", "เปิดตั้งค่า ดูวิธีใช้งาน หรือเลือก “กลับไปหน้าตาเดิม” ได้ที่นี่"],
] as const;
const first = [
  [".cr-wall[role=radiogroup]", "เลือกตัวอย่าง", "แตะคลิปที่ชอบเพื่อใช้เป็นต้นแบบ"],
  ["#create-script", "ใส่สคริปต์", "พิมพ์ข้อความเอง หรือใช้สคริปต์ตัวอย่างแล้วแก้ให้เป็นเรื่องของคุณ"],
  [".cr-launch", "สร้างคลิป", "เช็กยอดที่ใช้ข้างปุ่ม แล้วกดสร้างคลิปเมื่อพร้อม"],
  [".cf-done[data-file-state=ready] .cf-main .pk-go", "ดาวน์โหลดคลิป", "ดูตัวอย่างแล้วกดดาวน์โหลดเพื่อเก็บไฟล์"],
] as const;

const chapters: Record<string, string> = {
  dashboard: "getting-started", making: "create-video", videos: "create-video",
  clip: "create-video", "video-editor": "create-video", "hero-script": "hero-script",
  styles: "style-community", style: "style-community", templates: "ai-templates",
  "my-templates": "ai-templates", brands: "brand-kit", pricing: "minutes-credits",
  settings: "setup-api-keys", mcp: "mcp-agent",
};

function Panel({ title, children, close }: { title: string; children: ReactNode; close: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return <dialog ref={ref} className="pk tour-box tour-panel" aria-label={title}
    onCancel={close} onClick={e => { if (e.target === ref.current) close(); }}>
    <div className="tour-in">
      <button className="tour-x" aria-label="ปิด" onClick={close}><X /></button>
      <h2>{title}</h2>
      {children}
    </div>
  </dialog>;
}

type Walk = { kind: "menu" | "first"; index: number };
type View = "welcome" | "start" | "help" | Walk | null;

function Tip({ walk, show, close }: { walk: Walk; show: (view: View) => void; close: () => void }) {
  const { index, kind } = walk;
  const [selector, title, copy] = (kind === "menu" ? menu : first)[index];
  const ref = useRef<HTMLDivElement>(null);
  const ring = useRef<HTMLDivElement>(null);
  const last = index === 3;
  useLayoutEffect(() => {
    const card = ref.current!;
    const highlight = ring.current!;
    let target: HTMLElement | null = null;
    let frame = 0;
    function place() {
      if (!target) return;
      const r = target.getBoundingClientRect();
      // Mobile tile labels hang below their grid cells.
      if (kind === "first" && index === 0 && innerWidth <= 760) r.height += 16;
      const viewport = window.visualViewport;
      const top = viewport?.offsetTop ?? 0;
      const bottom = top + (viewport?.height ?? innerHeight);
      const h = card.offsetHeight;
      const x = Math.max(12, Math.min(innerWidth - card.offsetWidth - 12, r.left + (r.width - card.offsetWidth) / 2));
      const below = r.bottom + h + 26 <= bottom || r.top - top < h + 26;
      card.style.left = x + "px";
      card.style.top = Math.max(top + 6, Math.min(bottom - h - 6, below ? r.bottom + 19 : r.top - h - 19)) + "px";
      card.dataset.below = String(below);
      card.style.setProperty("--tip-x", Math.max(24, Math.min(card.offsetWidth - 24, r.left + r.width / 2 - x)) + "px");
      const left = Math.max(4, r.left - 4);
      const y = Math.max(top + 3, r.top - 4);
      Object.assign(highlight.style, {
        left: left + "px", top: y + "px",
        width: Math.min(innerWidth - 4, r.right + 4) - left + "px",
        height: Math.min(bottom - 3, r.bottom + 4) - y + "px",
      });
      highlight.style.visibility = card.style.visibility = r.width && r.bottom > top && r.top < bottom && bottom - top > h + r.height + 12 ? "visible" : "hidden";
    }
    const update = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(place);
    };
    const resize = new ResizeObserver(update);
    function find() {
      const node = document.querySelector<HTMLElement>(selector);
      if (node === target) return;
      if (target) {
        resize.unobserve(target);
        target.removeAttribute("data-tour-focus");
      }
      target = node;
      if (!target) { highlight.style.visibility = card.style.visibility = "hidden"; return; }
      target.setAttribute("data-tour-focus", "");
      resize.observe(target);
      if (kind === "first") target.scrollIntoView({ block: "center", inline: "nearest", behavior: "instant" });
      place();
      card.querySelector("button")?.focus({ preventScroll: true });
    }
    find();
    const observer = new MutationObserver(find);
    observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["data-file-state"] });
    resize.observe(card);
    window.addEventListener("scroll", update, true);
    window.visualViewport?.addEventListener("resize", update);
    window.visualViewport?.addEventListener("scroll", update);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      resize.disconnect();
      target?.removeAttribute("data-tour-focus");
      window.removeEventListener("scroll", update, true);
      window.visualViewport?.removeEventListener("resize", update);
      window.visualViewport?.removeEventListener("scroll", update);
    };
  }, [selector, kind, index]);

  return <><div ref={ring} className="tour-ring" aria-hidden="true" />
  <div className="pk tour-box tour-tip" ref={ref} role="region" aria-label={title}>
    <div aria-live="polite"><h2><span>{index + 1}/4</span>{title}</h2><p>{copy}</p></div>
    <div className="tour-actions">
      <button onClick={close}>ข้าม</button>
      {index > 0 && !(kind === "first" && last) && <button onClick={() => show({ kind, index: index - 1 })}>ย้อนกลับ</button>}
      {!(kind === "first" && index >= 2) && <button className="tour-go" onClick={() => last ? close() : show({ kind, index: index + 1 })}>
        {last ? "เข้าใจแล้ว" : "ถัดไป"}
      </button>}
    </div>
  </div></>;
}

const seen = new Set<string>();
type HelpProps = { me: MeData | null; support: () => void };

export function StudioHelp(props: HelpProps) {
  const path = usePathname();
  const { userId } = useAuth();
  return <HelpForPage key={JSON.stringify([path, userId])} {...props} path={path} userId={userId} />;
}

function HelpForPage({ me, support, path, userId }: HelpProps & { path: string; userId?: string | null }) {
  const [view, show] = useState<View>(null);
  const guided = useRef(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const key = userId && me?.id ? "studio:intro-v1:" + userId : null;
  const dashboard = path === "/dashboard";
  const slug = path.startsWith("/clip/") && path.endsWith("/edit") ? "subtitles" : chapters[path.split("/")[1]] ?? "troubleshooting";

  useEffect(() => {
    if (!key) return;
    const replay = dashboard ? new URLSearchParams(window.location.search).get("tour") : null;
    if (replay === "menu" || replay === "first") {
      const frame = requestAnimationFrame(() => {
        const url = new URL(window.location.href);
        url.searchParams.delete("tour");
        history.replaceState(history.state, "", url);
        guided.current = replay === "first";
        show({ kind: replay, index: 0 });
      });
      return () => cancelAnimationFrame(frame);
    }
    try {
      if (path.startsWith("/clip/") && sessionStorage.getItem(key) === path) {
        const frame = requestAnimationFrame(() => show({ kind: "first", index: 3 }));
        return () => cancelAnimationFrame(frame);
      }
      if (!dashboard || window.location.search || me?.firstClipPath === undefined || seen.has(key) || localStorage.getItem(key)) return;
    } catch { return; }
    if (me.firstClipProgress?.activeRender || me.firstClipProgress?.renderedClip) return;
    const start = () => {
      if (!document.querySelector('.cr-stage[data-state="ready"]') || document.activeElement !== document.body) return;
      observer.disconnect();
      show(me.firstClipPath ? "start" : "welcome");
    };
    const observer = new MutationObserver(start);
    observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["data-state"] });
    const frame = requestAnimationFrame(start);
    const stop = () => { observer.disconnect(); cancelAnimationFrame(frame); };
    window.addEventListener("pointerdown", stop, { once: true });
    return () => { stop(); window.removeEventListener("pointerdown", stop); };
  }, [dashboard, key, path, me]);

  useEffect(() => {
    if (!key || !me?.id) return;
    function created(event: Event) {
      const detail = (event as CustomEvent).detail;
      if (!key || !guided.current || detail?.account !== me?.id || typeof detail.project !== "string") return;
      try { sessionStorage.setItem(key, clipHref(detail.project)); } catch { /* No storage. */ }
      guided.current = false;
    }
    window.addEventListener("studio:clip-started", created);
    return () => window.removeEventListener("studio:clip-started", created);
  }, [key, me]);

  useEffect(() => {
    if (!view) return;
    if (key && (view === "welcome" || view === "start")) {
      seen.add(key);
      try { localStorage.setItem(key, "seen"); } catch { /* No storage. */ }
    }
    if (key && typeof view === "object" && view.kind === "first" && view.index === 3) {
      try { sessionStorage.removeItem(key); } catch { /* No storage. */ }
    }
    const escape = (e: KeyboardEvent) => {
      if (e.key === "Escape" && typeof view === "object") {
        guided.current = false;
        show(null);
        trigger.current?.focus({ preventScroll: true });
      }
    };
    const act = (event: MouseEvent) => {
      if (!(event.target instanceof Element) || typeof view !== "object") return;
      if (view.kind === "menu" && event.target.closest(".pk-nav, .pk-me")) show(null);
      if (view.kind !== "first") return;
      if (event.target.closest(".cr-pick") && view.index === 0) show({ kind: "first", index: 1 });
      if (event.target.closest(".cf-main, .cr-go")) show(null);
    };
    window.addEventListener("keydown", escape);
    document.addEventListener("click", act, true);
    return () => {
      window.removeEventListener("keydown", escape);
      document.removeEventListener("click", act, true);
    };
  }, [view, key]);

  function choose(next: View) {
    if (next && typeof next === "object") guided.current = next.kind === "first";
    else if (next === null) guided.current = false;
    show(next);
    if (!next) trigger.current?.focus({ preventScroll: true });
  }

  return <>
    <button type="button" className="tour-trigger" aria-label="ช่วยเหลือ" aria-haspopup="dialog"
      ref={trigger} onClick={() => choose("help")}><CircleHelp /></button>
    {view && createPortal(<div className={anuphan.variable}>
      {view === "help" ? <Panel title="ช่วยเหลือ" close={() => choose(null)}>
        <div className="tour-list">
          <a href={"/docs/" + slug} target="_blank" rel="noopener noreferrer"><BookOpen />วิธีใช้หน้านี้</a>
          <a href="/docs" target="_blank" rel="noopener noreferrer"><BookOpen />คู่มือทั้งหมด</a>
          {path === "/video-editor" ? <a href="/dashboard?tour=menu" target="_blank" rel="noopener noreferrer"><Compass />พาชมเมนูใหม่</a>
            : <button onClick={() => choose({ kind: "menu", index: 0 })}><Compass />พาชมเมนูใหม่</button>}
          {dashboard ? <button onClick={() => choose({ kind: "first", index: 0 })}><Clapperboard />สอนทำคลิปแรก</button>
            : <a href="/dashboard?tour=first" target="_blank" rel="noopener noreferrer"><Clapperboard />สอนทำคลิปแรก</a>}
          <button onClick={() => { choose(null); support(); }}><MessageCircle />ติดต่อทีมช่วยเหลือ</button>
        </div>
      </Panel> : typeof view === "string" ? <Panel title={view === "start" ? "ทำคลิปแรกกัน" : "HERO โฉมใหม่"} close={() => choose(null)}>
        <p>{view === "start" ? "เลือกตัวอย่าง ใส่สคริปต์ แล้วสร้างคลิปของคุณ" : "คลิปเดิมยังอยู่ครบ มาดูเมนูที่ใช้บ่อยกัน"}</p>
        <div className="tour-actions">
          <button onClick={() => choose(null)}>{view === "start" ? "ข้าม" : "เริ่มใช้งานเลย"}</button>
          <button className="tour-go" onClick={() => choose({ kind: view === "start" ? "first" : "menu", index: 0 })}>
            {view === "start" ? "เริ่มทีละขั้น" : "พาชมของใหม่"}
          </button>
        </div>
      </Panel> : <Tip key={view.index} walk={view} show={show} close={() => choose(null)} />}
    </div>, document.body)}
  </>;
}
