"use client";

import Link from "next/link";
import { ArrowUpRight, Play, RotateCcw } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { PublicTemplate } from "@/lib/ai-templates.server";

export function priceLabel(price: number) {
  return price === 0 ? "ฟรี" : price.toLocaleString("th-TH") + " เครดิต";
}

const tier = new Map([[0, "Free"], [20, "Basic"], [30, "Premium"], [50, "Signature"], [100, "Masterpiece"]]);

export function collectionLabel({ launchNumber, category, price }: PublicTemplate) {
  return [launchNumber && String(launchNumber).padStart(2, "0"), category, tier.get(price)].filter(Boolean).join(" · ");
}

// Use the opening frame of the pinned release as its poster. No autoplay,
// including on hover. Native controls remain available once playback starts.
export function TemplatePreview({ item }: { item: PublicTemplate }) {
  const ref = useRef<HTMLVideoElement>(null);
  const [failed, setFailed] = useState(false);
  const [started, setStarted] = useState(false);
  const src = "/api/templates/" + item.slug + "/preview?versionId=" + encodeURIComponent(item.versionId);
  useEffect(() => {
    const video = ref.current!;
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) video.pause();
      else if (!video.hasAttribute("src")) video.src = src;
    });
    observer.observe(video);
    return () => observer.disconnect();
  }, [src]);

  return (
    <div className="relative aspect-[9/16] overflow-hidden rounded-2xl bg-zinc-950 text-zinc-50">
      <video ref={ref} className="size-full" aria-label={"ตัวอย่าง " + item.title}
        controls={started} muted playsInline preload="metadata"
        onLoadedMetadata={e => {
          // With range requests Chrome can fire loadeddata before a drawable
          // frame is available. Seek just inside the clip before taking the still.
          if (e.currentTarget.paused) e.currentTarget.currentTime = 0.1;
        }}
        onSeeked={e => {
          const video = e.currentTarget;
          if (video.poster || started) return;
          const frame = document.createElement("canvas");
          frame.width = 360;
          frame.height = 640;
          frame.getContext("2d")?.drawImage(video, 0, 0, frame.width, frame.height);
          video.poster = frame.toDataURL("image/jpeg");
        }}
        onError={() => setFailed(true)} />
      {failed ? (
        <button className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-zinc-900 text-sm"
          onClick={() => { setFailed(false); setStarted(false); ref.current?.load(); }}>
          <RotateCcw aria-hidden className="size-5" /> โหลดคลิปอีกครั้ง
        </button>
      ) : !started && (
        <button className="absolute inset-0 grid place-content-center focus-visible:outline-2 focus-visible:-outline-offset-4"
          aria-label={"เล่นตัวอย่าง " + item.title}
          onClick={() => {
            const video = ref.current!;
            if (!video.hasAttribute("src")) video.src = src;
            if (video.currentTime) video.currentTime = 0;
            video.muted = true;
            video.play().then(() => { setStarted(true); video.focus({ preventScroll: true }); })
              .catch(error => { if (error.name !== "AbortError") setFailed(true); });
          }}>
          <Play aria-hidden className="size-12 rounded-full bg-zinc-950/75 fill-current p-3" />
        </button>
      )}
    </div>
  );
}

export function TemplateGallery({ items }: { items: PublicTemplate[] }) {
  const [category, setCategory] = useState("");
  const [free, setFree] = useState(false);
  const categories = [...new Set(items.map(item => item.category))];
  const visible = items.filter(item => (!category || item.category === category) && (!free || !item.price));

  return (
    <div className="mx-auto max-w-7xl px-3 py-6 text-foreground sm:px-6 sm:py-10">
      <header className="mb-6">
        <h1 className="text-4xl font-bold tracking-tight sm:text-5xl">AI Templates</h1>
        <p className="mt-3 max-w-2xl leading-7 text-foreground/80">
          ดูคลิปตัวอย่างแล้วเลือกชุดตัดต่อสำหรับ Claude Code หรือ Codex
          ดาวน์โหลด ZIP ไปใช้กับสื่อของคุณบน Mac หรือ Windows ปลดล็อกครั้งเดียว ใช้ซ้ำได้ตลอด
        </p>
      </header>
      {items.length ? (
        <div className="mb-6 flex flex-wrap items-center gap-3 border-y border-border py-3 text-sm">
          <select aria-label="หมวดหมู่" className="min-h-11 max-w-full rounded-lg border border-border bg-card px-3"
            value={category} onChange={e => setCategory(e.target.value)}>
            <option value="">ทุกหมวด</option>
            {categories.map(name => <option key={name}>{name}</option>)}
          </select>
          <label className="flex min-h-11 cursor-pointer items-center gap-2 px-1">
            <input type="checkbox" className="size-5 accent-primary" checked={free}
              onChange={e => setFree(e.target.checked)} />
            เฉพาะชุดฟรี
          </label>
          <span role="status" className="ml-auto">{visible.length} ชุด</span>
        </div>
      ) : (
        <p className="border-t border-border pt-6">ยังไม่มีชุดที่เปิดให้ดาวน์โหลด ระหว่างนี้ลองดู
          <Link className="ml-1 font-semibold underline underline-offset-4" href="/styles">คลังสไตล์ตัดต่อบนเว็บ</Link>
        </p>
      )}
      {!visible.length && !!items.length && (
        <p>ไม่พบชุดที่ตรงกับตัวกรอง
          <button className="ml-3 min-h-11 font-semibold underline underline-offset-4"
            onClick={() => { setCategory(""); setFree(false); }}>ล้างตัวกรอง</button>
        </p>
      )}
      <div className="grid grid-cols-2 gap-x-3 gap-y-8 sm:grid-cols-3 sm:gap-x-5 lg:grid-cols-4 xl:grid-cols-5">
        {visible.map(item => (
          <article key={item.versionId} className="min-w-0 [overflow-wrap:anywhere]">
            <TemplatePreview item={item} />
            <Link href={"/templates/" + item.slug} className="group block rounded-lg pt-3 focus-visible:outline-offset-4">
              <div className="flex items-center justify-between gap-1 text-sm font-semibold">
                <span className="rounded-md bg-primary/10 px-2 py-1">{priceLabel(item.price)}</span>
                <ArrowUpRight aria-hidden className="size-5" />
              </div>
              <h2 className="mb-1 mt-2 font-semibold group-hover:underline sm:text-lg">{item.title}</h2>
              <p className="text-sm text-foreground/75">{collectionLabel(item)}</p>
            </Link>
          </article>
        ))}
      </div>
    </div>
  );
}
