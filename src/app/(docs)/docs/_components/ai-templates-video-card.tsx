"use client";

import Link from "next/link";
import { ArrowRight, Play, Sparkles } from "lucide-react";
import { useRef, useState } from "react";

const VIDEO_SRC = "/showcase/ai-templates-guide-9x16.mp4";
const POSTER_SRC = "/showcase/ai-templates-guide-9x16.jpg";
const focusRing = "focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-violet-400";

export function AiTemplatesVideoCard() {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [started, setStarted] = useState(false);

  function handleStart() {
    const video = videoRef.current;
    if (!video) return;
    setStarted(true);
    video.muted = false;
    void video.play().catch(() => {
      // Fallback to muted play if browser autoplay policy requires it.
      video.muted = true;
      void video.play().catch(() => {});
    });
  }

  return (
    <div
      className="rounded-2xl p-4 sm:p-5"
      style={{
        background: "var(--ui-card-bg)",
        border: "1px solid var(--ui-card-border)",
      }}
    >
      <div className="flex flex-col items-center gap-5 sm:flex-row sm:items-center sm:gap-6">
        <div className="relative aspect-[9/16] w-[220px] shrink-0 overflow-hidden rounded-2xl border border-violet-500/35 bg-zinc-950 shadow-lg sm:w-[240px]">
          <video
            ref={videoRef}
            src={VIDEO_SRC}
            poster={POSTER_SRC}
            controls={started}
            playsInline
            preload="metadata"
            aria-label="คลิปสรุปวิธีใช้งาน AI Templates ใน 34 วินาที"
            className="size-full object-cover"
            onPlay={() => setStarted(true)}
          />
          {!started && (
            <button
              type="button"
              onClick={handleStart}
              aria-label="เล่นคลิปสรุปวิธีใช้งาน AI Templates 34 วินาที"
              className={`absolute inset-0 flex flex-col items-center justify-center gap-2 bg-zinc-950/30 transition hover:bg-zinc-950/45 ${focusRing}`}
            >
              <span className="flex size-14 items-center justify-center rounded-full bg-violet-600 text-white shadow-xl ring-4 ring-white/25 transition hover:scale-105">
                <Play aria-hidden className="ml-0.5 size-6 fill-current" />
              </span>
              <span className="rounded-full bg-zinc-950/85 px-3 py-1 text-xs font-semibold text-white">
                ดูสรุป 34 วินาที (มีเสียง)
              </span>
            </button>
          )}
        </div>

        <div className="min-w-0 flex-1 space-y-3 text-left">
          <div className="inline-flex items-center gap-1.5 rounded-full border border-violet-500/35 bg-violet-500/12 px-3 py-1 text-[11px] font-semibold text-violet-700 [.dark_&]:text-violet-300">
            <Sparkles aria-hidden className="size-3.5 shrink-0" />
            ดูจบใน 34 วิ · สร้างจาก AI Template ของระบบจริง
          </div>
          <h2 className="text-lg font-bold leading-snug sm:text-xl" style={{ color: "var(--ui-text-primary)" }}>
            เห็นภาพรวม AI Templates ครบ 3 ขั้นในคลิปเดียว
          </h2>
          <p className="text-sm leading-relaxed" style={{ color: "var(--ui-text-secondary)" }}>
            คลิปแนวตั้งด้านซ้ายเรนเดอร์จากชุด <strong>04 Three Tips</strong> ของ HERO AI Studio เอง — พาดูตั้งแต่กดรับชุดฟรี 0 เครดิต โยนบทจาก <strong>HERO Script</strong> สั่งภาษาไทยใน Claude / Codex จนได้ไฟล์ MP4 แนวตั้งไร้ลายน้ำ
          </p>
          <ul className="space-y-1.5 text-[13px]" style={{ color: "var(--ui-text-secondary)" }}>
            <li><strong className="text-violet-600 [.dark_&]:text-violet-300">1.</strong> รับชุดฟรี 0 เครดิต แล้วโหลดไฟล์ ZIP (ใช้ได้ทั้ง Mac / Windows)</li>
            <li><strong className="text-violet-600 [.dark_&]:text-violet-300">2.</strong> โยนบทจาก HERO Script พิมพ์สั่งภาษาไทยใน Claude หรือ Codex Desktop</li>
            <li><strong className="text-violet-600 [.dark_&]:text-violet-300">3.</strong> ได้คลิป 9:16 Full HD ไม่มีลายน้ำ ไม่เสียนาทีบนเว็บ ใช้ซ้ำได้ตลอด</li>
          </ul>
          <div className="flex flex-wrap items-center gap-2.5 pt-1">
            <Link
              href="/templates"
              className={`inline-flex min-h-10 items-center gap-1.5 rounded-xl bg-violet-600 px-4 py-2 text-xs font-semibold text-white transition hover:bg-violet-500 ${focusRing}`}
            >
              ไปลองชุดฟรี 0 เครดิต
              <ArrowRight aria-hidden className="size-3.5" />
            </Link>
            {!started && (
              <button
                type="button"
                onClick={handleStart}
                className={`inline-flex min-h-10 items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-semibold transition hover:bg-violet-500/10 ${focusRing}`}
                style={{ borderColor: "var(--ui-card-border)", color: "var(--ui-text-primary)" }}
              >
                <Play aria-hidden className="size-3.5 text-violet-500" />
                เปิดเล่นคลิปตอนนี้
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
