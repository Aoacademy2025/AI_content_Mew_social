"use client";

import Link from "next/link";
import { ArrowRight, Sparkles, Film, NotebookPen, Coins, Layers, FileArchive } from "lucide-react";
import { docsByCategory } from "./_content/registry";

export default function DocsHome() {
  return (
    <div className="space-y-8">
      {/* Hero Banner */}
      <div
        className="rounded-2xl p-6 md:p-7 space-y-4"
        style={{
          backgroundColor: "hsl(250 30% 10%)",
          backgroundImage: "linear-gradient(145deg, hsl(262 83% 58% / 0.16), hsl(250 30% 10% / 0.94))",
          border: "1px solid hsl(262 83% 62% / 0.30)",
        }}
      >
        <div className="inline-flex items-center gap-2 rounded-full px-3 py-1 text-[11px] font-bold text-violet-200"
          style={{ background: "hsl(262 83% 58% / 0.18)", border: "1px solid hsl(262 83% 58% / 0.35)" }}>
          <Sparkles aria-hidden className="h-3.5 w-3.5 shrink-0" />
          คู่มือฉบับอัปเดตล่าสุด · พร้อมภาพประกอบทุกขั้นตอน
        </div>

        <div>
          <h1
            className="text-2xl md:text-3xl font-bold tracking-tight"
            style={{ color: "#F8F7FC", fontFamily: "'Bai Jamjuree', sans-serif" }}
          >
            คู่มือใช้งาน Hero AI Creator Studio
          </h1>
          <p className="mt-2 text-[14px] leading-relaxed" style={{ color: "#C8C3D8" }}>
            เปลี่ยนไอเดียเป็นคลิปสั้นแนวตั้ง 9:16 พร้อมลง TikTok / Reels / Shorts อัตโนมัติ —
            ไม่ต้องตัดต่อเอง ไม่ต้องตั้งค่าคีย์ให้ยุ่งยาก เริ่มต้นได้ทันทีใน 3 นาที
          </p>
        </div>

        {/* Quick Jump Shortcuts */}
        <div className="grid gap-2.5 sm:grid-cols-2 pt-1">
          <Link
            href="/docs/ai-templates"
            className="sm:col-span-2 flex min-h-11 items-center justify-between gap-2 rounded-xl px-3.5 py-2.5 text-xs font-semibold transition hover:bg-violet-500/20 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-violet-400"
            style={{ background: "hsl(262 83% 58% / 0.18)", border: "1px solid hsl(262 83% 68% / 0.42)", color: "#F8F7FC" }}
          >
            <span className="inline-flex items-center gap-2"><FileArchive aria-hidden className="h-4 w-4 shrink-0 text-violet-300" /> ใหม่ · วิธีใช้งาน AI Templates สำหรับมือใหม่ (ชุดฟรี 0 เครดิต)</span>
            <ArrowRight aria-hidden className="h-3.5 w-3.5 shrink-0 text-violet-300" />
          </Link>
          <Link
            href="/docs/getting-started"
            className="flex min-h-11 items-center justify-between gap-2 rounded-xl px-3.5 py-2.5 text-xs font-semibold transition hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-violet-400"
            style={{ background: "hsl(0 0% 100% / 0.06)", border: "1px solid hsl(0 0% 100% / 0.12)", color: "#F8F7FC" }}
          >
            <span className="inline-flex items-center gap-2"><Film aria-hidden className="h-4 w-4 shrink-0 text-violet-300" /> มือใหม่เริ่มใน 3 นาที</span>
            <ArrowRight aria-hidden className="h-3.5 w-3.5 shrink-0 text-violet-300" />
          </Link>
          <Link
            href="/docs/style-community"
            className="flex min-h-11 items-center justify-between gap-2 rounded-xl px-3.5 py-2.5 text-xs font-semibold transition hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-violet-400"
            style={{ background: "hsl(0 0% 100% / 0.06)", border: "1px solid hsl(0 0% 100% / 0.12)", color: "#F8F7FC" }}
          >
            <span className="inline-flex items-center gap-2"><Layers aria-hidden className="h-4 w-4 shrink-0 text-violet-300" /> คลังสไตล์พร้อมใช้ (/styles)</span>
            <ArrowRight aria-hidden className="h-3.5 w-3.5 shrink-0 text-violet-300" />
          </Link>
          <Link
            href="/docs/hero-script"
            className="flex min-h-11 items-center justify-between gap-2 rounded-xl px-3.5 py-2.5 text-xs font-semibold transition hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-violet-400"
            style={{ background: "hsl(0 0% 100% / 0.06)", border: "1px solid hsl(0 0% 100% / 0.12)", color: "#F8F7FC" }}
          >
            <span className="inline-flex items-center gap-2"><NotebookPen aria-hidden className="h-4 w-4 shrink-0 text-violet-300" /> คิดสคริปต์ใน 1 คลิก</span>
            <ArrowRight aria-hidden className="h-3.5 w-3.5 shrink-0 text-violet-300" />
          </Link>
          <Link
            href="/docs/minutes-credits"
            className="flex min-h-11 items-center justify-between gap-2 rounded-xl px-3.5 py-2.5 text-xs font-semibold transition hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-violet-400"
            style={{ background: "hsl(0 0% 100% / 0.06)", border: "1px solid hsl(0 0% 100% / 0.12)", color: "#F8F7FC" }}
          >
            <span className="inline-flex items-center gap-2"><Coins aria-hidden className="h-4 w-4 shrink-0 text-violet-300" /> โควตานาที &amp; เติมเครดิต</span>
            <ArrowRight aria-hidden className="h-3.5 w-3.5 shrink-0 text-violet-300" />
          </Link>
        </div>
      </div>

      {/* Category Directory */}
      {docsByCategory.map((cat) => (
        <div key={cat.name} className="space-y-3">
          <h2 className="text-[12px] font-bold uppercase tracking-wider" style={{ color: "var(--ui-text-muted)" }}>
            {cat.name}
          </h2>
          <div className="grid gap-3 sm:grid-cols-2">
            {cat.items.map((m) => (
              <Link key={m.slug} href={`/docs/${m.slug}`} className="premium-card premium-card-interactive group block p-4">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-[14.5px] font-bold" style={{ color: "var(--ui-text-primary)" }}>{m.title}</p>
                  <ArrowRight className="h-4 w-4 shrink-0 text-violet-300/60 transition-transform group-hover:translate-x-0.5 group-hover:text-violet-300" />
                </div>
                <p className="mt-1.5 text-[12.5px] leading-relaxed" style={{ color: "var(--ui-text-muted)" }}>{m.summary}</p>
              </Link>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}
