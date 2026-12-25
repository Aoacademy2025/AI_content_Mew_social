"use client";

import Link from "next/link";
import { BookOpen, Monitor, Play, PlayCircle, RotateCcw, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import {
  AI_TEMPLATES_HOWTO_CHAPTERS,
  AI_TEMPLATES_HOWTO_DURATION_SHORT,
  AI_TEMPLATES_HOWTO_POSTER_SRC,
  AI_TEMPLATES_HOWTO_VIDEO_SRC,
  resolveActiveHowtoChapter,
} from "@/lib/ai-template-howto";

const focusRing = "focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-primary";

export function playVideoAt(video: HTMLVideoElement | null, seconds?: number, onStart?: () => void) {
  if (!video) return;
  if (typeof seconds === "number" && Number.isFinite(seconds)) {
    const seek = () => {
      video.currentTime = seconds;
    };
    if (video.readyState >= 1) {
      seek();
    } else {
      video.addEventListener("loadedmetadata", seek, { once: true });
    }
  }
  video.muted = false;
  onStart?.();
  void video.play().catch(() => {
    video.muted = true;
    void video.play().catch(() => {});
  });
}

/**
 * HERO-212: Inline 16:9 widescreen how-to walkthrough player with clickable
 * chapter jump buttons. Never autoplays; shows crisp 16:9 poster + play CTA
 * until the user starts playback or clicks a chapter.
 */
export function AiTemplatesHowtoSection({
  showDocsLink = true,
  showTemplatesLink = false,
  id = "howto-walkthrough",
  videoRefExternal,
}: {
  showDocsLink?: boolean;
  showTemplatesLink?: boolean;
  id?: string;
  videoRefExternal?: React.RefObject<HTMLVideoElement | null>;
}) {
  const internalRef = useRef<HTMLVideoElement>(null);
  const videoRef = videoRefExternal ?? internalRef;
  const [started, setStarted] = useState(false);
  const [failed, setFailed] = useState(false);
  const [activeIdx, setActiveIdx] = useState(0);

  function handlePlay(seconds?: number) {
    setFailed(false);
    if (typeof seconds === "number") {
      setActiveIdx(resolveActiveHowtoChapter(seconds));
    }
    playVideoAt(videoRef.current, seconds, () => setStarted(true));
  }

  return (
    <section
      id={id}
      aria-labelledby={`${id}-heading`}
      className="mb-7 scroll-mt-6 rounded-2xl border border-primary/30 bg-card/90 p-4 shadow-sm sm:p-5"
    >
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)] lg:items-center lg:gap-6">
        <div className="relative aspect-video w-full overflow-hidden rounded-xl border border-border bg-zinc-950 shadow-md">
          <video
            ref={videoRef}
            src={AI_TEMPLATES_HOWTO_VIDEO_SRC}
            poster={AI_TEMPLATES_HOWTO_POSTER_SRC}
            controls={started}
            playsInline
            preload="metadata"
            aria-label="คลิปสอนวิธีใช้งาน AI Templates ตั้งแต่ต้นจนจบ 3 นาที"
            className="size-full object-contain"
            onPlay={() => setStarted(true)}
            onTimeUpdate={e => {
              const idx = resolveActiveHowtoChapter(e.currentTarget.currentTime);
              setActiveIdx(prev => (prev === idx ? prev : idx));
            }}
            onError={() => setFailed(true)}
          />
          {failed ? (
            <button
              type="button"
              onClick={() => {
                setFailed(false);
                setStarted(false);
                videoRef.current?.load();
              }}
              className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-zinc-950/90 text-sm font-medium text-zinc-100"
            >
              <RotateCcw aria-hidden className="size-5" />
              โหลดคลิปสอนใช้งานอีกครั้ง
            </button>
          ) : (
            !started && (
              <button
                type="button"
                onClick={() => handlePlay(0)}
                aria-label="เล่นคลิปสอนวิธีใช้งาน AI Templates 3 นาที (มีเสียง)"
                className={`${focusRing} group absolute inset-0 flex flex-col items-center justify-center gap-2.5 bg-zinc-950/25 transition hover:bg-zinc-950/40`}
              >
                <span className="flex size-16 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-xl ring-4 ring-white/25 transition group-hover:scale-105">
                  <Play aria-hidden className="ml-1 size-7 fill-current" />
                </span>
                <span className="rounded-full bg-zinc-950/85 px-3.5 py-1.5 text-xs font-semibold text-white shadow">
                  ดูคลิปสอนใช้งานจริง ({AI_TEMPLATES_HOWTO_DURATION_SHORT} นาที · มีเสียง)
                </span>
              </button>
            )
          )}
        </div>

        <div className="min-w-0 space-y-3">
          <div className="inline-flex items-center gap-1.5 rounded-full border border-primary/35 bg-primary/10 px-3 py-1 text-xs font-semibold text-primary">
            <Monitor aria-hidden className="size-3.5 shrink-0" />
            How-To สอนทำจริงทีละคลิก · {AI_TEMPLATES_HOWTO_DURATION_SHORT} นาที
          </div>
          <h2 id={`${id}-heading`} className="text-lg font-bold leading-snug text-foreground sm:text-xl">
            ยังไม่เคยใช้? ดูคลิปสอนทำจริง 3 นาทีจบ
          </h2>
          <p className="text-xs leading-relaxed text-foreground/80 sm:text-sm">
            พาดูหน้าจอจริงตั้งแต่กดรับชุดฟรี 0 เครดิต โหลดและแตกไฟล์ ZIP เปิดในแอป{" "}
            <strong>Claude Desktop (แท็บ Code)</strong> หรือ <strong>Codex</strong> จนได้คลิปแนวตั้ง 9:16 พร้อมโพสต์
          </p>

          <div className="space-y-1.5" role="group" aria-label="ข้ามไปยังหัวข้อในคลิปสอนใช้งาน">
            {AI_TEMPLATES_HOWTO_CHAPTERS.map((chapter, idx) => {
              const isActive = started && activeIdx === idx;
              return (
                <button
                  key={chapter.id}
                  type="button"
                  aria-pressed={isActive}
                  onClick={() => handlePlay(chapter.seconds)}
                  className={`${focusRing} flex w-full items-start gap-2.5 rounded-xl border px-3 py-2 text-left transition ${
                    isActive
                      ? "border-primary/50 bg-primary/12 text-foreground"
                      : "border-border bg-background/60 text-foreground/85 hover:border-primary/35 hover:bg-primary/5"
                  }`}
                >
                  <span className="mt-0.5 shrink-0 rounded-md bg-primary/15 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-primary">
                    {chapter.time}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-xs font-semibold leading-snug text-foreground sm:text-[13px]">
                      {chapter.title}
                    </span>
                    <span className="mt-0.5 block text-[11px] leading-snug text-foreground/70">
                      {chapter.detail}
                    </span>
                  </span>
                </button>
              );
            })}
          </div>

          {(showDocsLink || showTemplatesLink) && (
            <div className="flex flex-wrap items-center gap-3 pt-1">
              {showTemplatesLink && (
                <Link
                  href="/templates?free=1"
                  className={`${focusRing} inline-flex min-h-10 items-center gap-1.5 rounded-xl bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground transition hover:bg-primary/90`}
                >
                  ไปลองชุดฟรี 0 เครดิต
                </Link>
              )}
              {showDocsLink && (
                <Link
                  href="/docs/ai-templates"
                  className={`${focusRing} inline-flex min-h-10 items-center gap-1.5 text-xs font-semibold text-primary underline underline-offset-4`}
                >
                  <BookOpen aria-hidden className="size-3.5 shrink-0" />
                  อ่านคู่มือฉบับเต็มพร้อมคำสั่งตัวอย่าง
                </Link>
              )}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}

/**
 * HERO-212: Widescreen 16:9 modal for playing the 3-minute AI Templates how-to
 * walkthrough from Dashboard starter card, template detail page, or My Templates.
 */
export function AiTemplatesHowtoModal({
  open,
  onClose,
  initialSeconds = 0,
}: {
  open: boolean;
  onClose: () => void;
  initialSeconds?: number;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [activeIdx, setActiveIdx] = useState(() => resolveActiveHowtoChapter(initialSeconds));

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    setActiveIdx(resolveActiveHowtoChapter(initialSeconds));
    playVideoAt(videoRef.current, initialSeconds);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      videoRef.current?.pause();
    };
  }, [open, initialSeconds, onClose]);

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="คลิปสอนวิธีใช้งาน AI Templates 3 นาที"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-3 backdrop-blur-xs sm:p-5"
      onClick={onClose}
    >
      <div
        className="relative flex max-h-[92vh] w-full max-w-4xl flex-col gap-3 overflow-y-auto rounded-2xl border border-border bg-card p-3.5 text-foreground shadow-2xl sm:p-5"
        onClick={event => event.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <h2 className="text-sm font-bold sm:text-base">
              วิธีใช้งาน AI Templates ตั้งแต่ต้นจนจบ ({AI_TEMPLATES_HOWTO_DURATION_SHORT} นาที)
            </h2>
            <p className="text-xs text-foreground/75">
              รับชุดฟรี 0 เครดิต → โหลด ZIP → เปิดใน Claude / Codex → ได้คลิป MP4 แนวตั้ง 9:16
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="ปิดหน้าต่างวิดีโอสอนใช้งาน"
            className={`${focusRing} inline-flex size-9 shrink-0 items-center justify-center rounded-lg border border-border text-foreground/80 hover:bg-muted`}
          >
            <X aria-hidden className="size-4" />
          </button>
        </div>

        <div className="relative aspect-video w-full overflow-hidden rounded-xl bg-zinc-950">
          <video
            ref={videoRef}
            src={AI_TEMPLATES_HOWTO_VIDEO_SRC}
            poster={AI_TEMPLATES_HOWTO_POSTER_SRC}
            controls
            playsInline
            className="size-full object-contain"
            onTimeUpdate={e => {
              const idx = resolveActiveHowtoChapter(e.currentTarget.currentTime);
              setActiveIdx(prev => (prev === idx ? prev : idx));
            }}
          />
        </div>

        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4" role="group" aria-label="เลือกบทในคลิปสอนใช้งาน">
          {AI_TEMPLATES_HOWTO_CHAPTERS.map((chapter, idx) => {
            const isActive = activeIdx === idx;
            return (
              <button
                key={chapter.id}
                type="button"
                aria-pressed={isActive}
                onClick={() => {
                  setActiveIdx(idx);
                  playVideoAt(videoRef.current, chapter.seconds);
                }}
                className={`${focusRing} rounded-xl border px-3 py-2 text-left transition ${
                  isActive
                    ? "border-primary/50 bg-primary/12 text-foreground"
                    : "border-border bg-background/60 text-foreground/85 hover:border-primary/35 hover:bg-primary/5"
                }`}
              >
                <span className="font-mono text-[11px] font-semibold text-primary">{chapter.time}</span>
                <span className="mt-0.5 block text-xs font-semibold leading-snug text-foreground">{chapter.title}</span>
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-2.5 text-xs text-foreground/75">
          <span>ใช้ได้ทั้ง Mac และ Windows · ไม่ต้องเขียนโค้ด ไม่เสียนาที HERO</span>
          <Link
            href="/docs/ai-templates"
            onClick={onClose}
            className={`${focusRing} font-semibold text-primary underline underline-offset-4`}
          >
            อ่านคู่มือเต็มพร้อมคำสั่งตัวอย่าง →
          </Link>
        </div>
      </div>
    </div>
  );
}

/**
 * HERO-212: Reusable client button that opens the 3-minute 16:9 walkthrough modal
 * (handy for Server Components like `MyTemplates` and client cards alike).
 */
export function AiTemplatesHowtoModalButton({
  label = "ดูคลิปสอนวิธีใช้ 3 นาที",
  initialSeconds = 0,
  className,
}: {
  label?: string;
  initialSeconds?: number;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={
          className ??
          `${focusRing} inline-flex min-h-11 items-center gap-2 rounded-xl border border-primary/40 bg-card px-4 text-sm font-semibold text-foreground transition hover:bg-primary/10`
        }
      >
        <PlayCircle aria-hidden className="size-4 shrink-0 text-primary" />
        {label}
      </button>
      <AiTemplatesHowtoModal open={open} onClose={() => setOpen(false)} initialSeconds={initialSeconds} />
    </>
  );
}
