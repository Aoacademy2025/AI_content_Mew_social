"use client";

import Link from "next/link";
import { ArrowUpRight, BookOpen, Check, Monitor, Play, PlayCircle, RotateCcw, Sparkles, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { PublicTemplate } from "@/lib/ai-templates.server";
import { trackEvent } from "@/lib/client-telemetry";
import { partitionGalleryTemplates, TEMPLATE_FUNNEL_EVENTS } from "@/lib/ai-template-funnel";

export function priceLabel(price: number) {
  return price === 0 ? "ฟรี" : price.toLocaleString("th-TH") + " เครดิต";
}

const tier = new Map([[0, "Free"], [20, "Basic"], [30, "Premium"], [50, "Signature"], [100, "Masterpiece"]]);
const focusRing = "focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-primary";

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

export function TemplateGallery({ items, initialFree = false }: { items: PublicTemplate[]; initialFree?: boolean }) {
  const [category, setCategory] = useState("");
  const [free, setFree] = useState(initialFree);
  const [guideVideoOpen, setGuideVideoOpen] = useState(false);
  const guideVideoRef = useRef<HTMLVideoElement>(null);
  const categories = [...new Set(items.map(item => item.category))];
  // HERO-206 funnel: one list view per page load.
  useEffect(() => {
    trackEvent(TEMPLATE_FUNNEL_EVENTS.listView, { properties: { count: items.length, freeFilter: initialFree } });
  }, [items.length, initialFree]);
  const { visible, starterBand, gridItems, freeCount } = partitionGalleryTemplates(items, {
    category,
    freeOnly: free,
  });

  useEffect(() => {
    if (!guideVideoOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setGuideVideoOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    const video = guideVideoRef.current;
    if (video) {
      video.currentTime = 0;
      video.muted = false;
      void video.play().catch(() => {
        video.muted = true;
        void video.play().catch(() => {});
      });
    }
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      video?.pause();
    };
  }, [guideVideoOpen]);

  function toggleFreeShortcut() {
    const next = !free;
    setCategory("");
    setFree(next);
    if (next) {
      document.getElementById("template-grid")?.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }

  return (
    <div className="mx-auto max-w-7xl px-3 py-6 text-foreground sm:px-6 sm:py-8">
      <header className="mb-5">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="min-w-0">
            <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">AI Templates</h1>
            <p className="mt-2 max-w-2xl text-sm leading-6 text-foreground/80 sm:text-base">
              ชุดไฟล์ ZIP สำหรับเปิดใช้ในแอป <strong>Claude Desktop (แท็บ Code)</strong> หรือ <strong>Codex Desktop</strong> บนเครื่องของคุณ — ไม่เสียนาที HERO ปลดล็อกครั้งเดียวใช้ซ้ำได้ตลอด{" "}
              <Link href="/styles" className={`${focusRing} inline font-medium text-primary underline underline-offset-4`}>
                อยากตัดบนเว็บทันที? ไปคลังสไตล์ตัดต่อ
              </Link>
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {freeCount > 0 && (
              <button
                type="button"
                aria-pressed={free}
                onClick={toggleFreeShortcut}
                className={`${focusRing} inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-xl px-4 py-2 text-sm font-semibold transition ${
                  free
                    ? "border border-emerald-500/45 bg-emerald-500/15 text-emerald-700 [.dark_&]:text-emerald-200 hover:bg-emerald-500/20"
                    : "bg-primary text-primary-foreground hover:bg-primary/90"
                }`}
              >
                {free ? <Check aria-hidden className="size-4 shrink-0" /> : <Sparkles aria-hidden className="size-4 shrink-0" />}
                {free ? `กำลังดูชุดฟรี (${freeCount}) · แสดงทั้งหมด` : `ลองชุดฟรี ${freeCount} ชุด`}
              </button>
            )}
            <button
              type="button"
              onClick={() => setGuideVideoOpen(true)}
              className={`${focusRing} inline-flex min-h-11 shrink-0 items-center gap-2 rounded-xl border border-primary/40 bg-card px-4 py-2 text-sm font-semibold text-foreground transition hover:bg-primary/10`}
            >
              <PlayCircle aria-hidden className="size-4 shrink-0 text-primary" />
              ดูคลิปสรุป 34 วิ
            </button>
            <Link
              href="/docs/ai-templates"
              className={`${focusRing} inline-flex min-h-11 shrink-0 items-center gap-2 rounded-xl border border-primary/40 bg-primary/10 px-4 py-2 text-sm font-semibold text-foreground transition hover:bg-primary/20`}
            >
              <BookOpen aria-hidden className="size-4 shrink-0 text-primary" />
              คู่มือมือใหม่
            </Link>
          </div>
        </div>

        <div
          aria-label="เริ่มต้นใช้งาน AI Templates ใน 3 ขั้นตอน"
          className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border border-border bg-card/70 px-3.5 py-2.5 text-xs text-foreground/85"
        >
          <span className="inline-flex items-start gap-1.5 font-semibold text-foreground">
            <Monitor aria-hidden className="mt-0.5 size-4 shrink-0 text-primary" />
            <span>3 ขั้นตอนเริ่มใช้:</span>
          </span>
          <span><strong className="text-primary">1.</strong> กดรับชุดฟรี 0 เครดิต</span>
          <span aria-hidden className="hidden text-foreground/35 sm:inline">→</span>
          <span><strong className="text-primary">2.</strong> โหลด ZIP จาก <em>My Templates</em> แล้วแตกไฟล์เป็นโฟลเดอร์</span>
          <span aria-hidden className="hidden text-foreground/35 sm:inline">→</span>
          <span><strong className="text-primary">3.</strong> เปิดโฟลเดอร์ในแอป Claude / Codex แล้วพิมพ์สั่งภาษาไทย</span>
        </div>

        {guideVideoOpen && (
          <div
            role="dialog"
            aria-modal="true"
            aria-label="คลิปสรุปวิธีใช้งาน AI Templates 34 วินาที"
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-xs"
            onClick={() => setGuideVideoOpen(false)}
          >
            <div
              className="relative flex w-full max-w-[360px] flex-col gap-3 rounded-2xl border border-border bg-card p-3 shadow-2xl"
              onClick={event => event.stopPropagation()}
            >
              <div className="flex items-center justify-between gap-2 px-1">
                <span className="text-sm font-semibold text-foreground">AI Templates จบใน 3 ขั้น (34 วิ)</span>
                <button
                  type="button"
                  onClick={() => setGuideVideoOpen(false)}
                  aria-label="ปิดหน้าต่างวิดีโอ"
                  className={`${focusRing} inline-flex size-9 items-center justify-center rounded-lg border border-border text-foreground/80 hover:bg-muted`}
                >
                  <X aria-hidden className="size-4" />
                </button>
              </div>
              <div className="relative aspect-[9/16] w-full overflow-hidden rounded-xl bg-zinc-950">
                <video
                  ref={guideVideoRef}
                  src="/showcase/ai-templates-guide-9x16.mp4"
                  poster="/showcase/ai-templates-guide-9x16.jpg"
                  controls
                  playsInline
                  className="size-full object-cover"
                />
              </div>
              <div className="flex items-center justify-between gap-2 px-1 text-xs text-foreground/75">
                <span>คลิปนี้ทำจากชุด 04 Three Tips จริง</span>
                <Link
                  href="/docs/ai-templates"
                  onClick={() => setGuideVideoOpen(false)}
                  className={`${focusRing} font-semibold text-primary underline underline-offset-4`}
                >
                  อ่านคู่มือเต็ม
                </Link>
              </div>
            </div>
          </div>
        )}
      </header>
      {items.length ? (
        <div className="mb-5 flex flex-wrap items-center gap-3 border-y border-border py-2.5 text-sm">
          <select aria-label="หมวดหมู่" className={`${focusRing} min-h-11 max-w-full rounded-lg border border-border bg-card px-3`}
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
          <Link className={`${focusRing} ml-1 font-semibold underline underline-offset-4`} href="/styles">คลังสไตล์ตัดต่อบนเว็บ</Link>
        </p>
      )}
      {!visible.length && !!items.length && (
        <p>ไม่พบชุดที่ตรงกับตัวกรอง
          <button className={`${focusRing} ml-3 min-h-11 font-semibold underline underline-offset-4`}
            onClick={() => { setCategory(""); setFree(false); }}>ล้างตัวกรอง</button>
        </p>
      )}
      {starterBand.length > 0 && (
        <section
          id="free-starter-band"
          aria-labelledby="free-starter-band-heading"
          className="mb-8 rounded-2xl border border-emerald-500/35 bg-emerald-500/[0.06] p-4 sm:p-5"
        >
          <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
            <div>
              <h2 id="free-starter-band-heading" className="flex items-center gap-2 text-lg font-bold text-foreground sm:text-xl">
                <Sparkles aria-hidden className="size-5 shrink-0 text-emerald-500" />
                เริ่มลองฟรี {starterBand.length} ชุด (0 เครดิต)
              </h2>
              <p className="mt-1 text-xs leading-5 text-foreground/80 sm:text-sm">
                ไม่หักเครดิต ใช้ได้ทุกแพ็กเกจ — กดดูตัวอย่างแล้วลองเปิดใช้ใน Claude Desktop หรือ Codex ได้เลย
              </p>
            </div>
            <span className="rounded-full border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-1 text-xs font-semibold text-emerald-700 [.dark_&]:text-emerald-200">
              แนะนำสำหรับเริ่มต้น
            </span>
          </div>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {starterBand.map(item => (
              <article
                key={item.versionId}
                className="flex min-w-0 items-start gap-3.5 rounded-2xl border border-border bg-card/90 p-3.5 [overflow-wrap:anywhere] sm:gap-4 sm:p-4"
              >
                <div className="w-28 shrink-0 sm:w-36">
                  <TemplatePreview item={item} />
                </div>
                <div className="flex min-w-0 flex-1 flex-col">
                  <div className="flex flex-wrap items-center gap-2 text-xs font-semibold">
                    <span className="rounded-md border border-emerald-500/35 bg-emerald-500/15 px-2 py-0.5 text-emerald-700 [.dark_&]:text-emerald-200">
                      ฟรี · 0 เครดิต
                    </span>
                    <span className="text-foreground/70">{collectionLabel(item)}</span>
                  </div>
                  <h3 className="mt-2 text-base font-bold text-foreground sm:text-lg">
                    <Link href={"/templates/" + item.slug} className={`${focusRing} rounded hover:underline`}>
                      {item.title}
                    </Link>
                  </h3>
                  <p className="mt-1 line-clamp-3 text-xs leading-5 text-foreground/75 sm:text-sm">
                    {item.description}
                  </p>
                  <div className="mt-auto pt-3">
                    <Link
                      href={"/templates/" + item.slug}
                      className={`${focusRing} inline-flex min-h-11 items-center gap-1.5 rounded-xl bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground transition hover:bg-primary/90`}
                    >
                      รับฟรีเลย (0 เครดิต)
                      <ArrowUpRight aria-hidden className="size-4 shrink-0" />
                    </Link>
                  </div>
                </div>
              </article>
            ))}
          </div>
        </section>
      )}
      {starterBand.length > 0 && gridItems.length > 0 && (
        <div className="mb-4 flex items-baseline justify-between gap-2">
          <h2 className="text-base font-semibold text-foreground sm:text-lg">
            ชุดพรีเมียม (ใช้เครดิต · {gridItems.length} ชุด)
          </h2>
          <span className="text-xs text-foreground/70">ปลดล็อกครั้งเดียวใช้ซ้ำได้ตลอด</span>
        </div>
      )}
      {gridItems.length > 0 && (
        <div id="template-grid" className="grid scroll-mt-6 grid-cols-2 gap-x-3 gap-y-8 sm:grid-cols-3 sm:gap-x-5 lg:grid-cols-4 xl:grid-cols-5">
          {gridItems.map(item => {
            const isFree = item.price === 0;
            return (
              <article key={item.versionId} className="min-w-0 [overflow-wrap:anywhere]">
                <TemplatePreview item={item} />
                <Link href={"/templates/" + item.slug} className={`${focusRing} group block rounded-lg pt-3`}>
                  <div className="flex items-center justify-between gap-1 text-sm font-semibold">
                    <span
                      className={`rounded-md px-2 py-1 ${
                        isFree
                          ? "border border-emerald-500/35 bg-emerald-500/15 text-emerald-700 [.dark_&]:text-emerald-200"
                          : "bg-primary/10"
                      }`}
                    >
                      {isFree ? "ฟรี · ลองได้เลย" : priceLabel(item.price)}
                    </span>
                    <ArrowUpRight aria-hidden className="size-5 shrink-0 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
                  </div>
                  <h2 className="mb-1 mt-2 font-semibold group-hover:underline sm:text-lg">{item.title}</h2>
                  <p className="text-sm text-foreground/75">{collectionLabel(item)}</p>
                  <p className="mt-1.5 text-xs font-semibold text-primary group-hover:underline">
                    {isFree ? "ดูรายละเอียดและรับฟรี →" : "ดูรายละเอียด →"}
                  </p>
                </Link>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
