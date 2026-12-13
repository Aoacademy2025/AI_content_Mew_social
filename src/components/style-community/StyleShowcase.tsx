"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import { flushSync } from "react-dom";
import { ArrowLeft, ArrowRight, ChevronLeft, ChevronRight, Play, Volume2 } from "lucide-react";
import type {
  PublicStyleCommunitySummary as Item,
  PublicStyleCommunityViewerInfo,
} from "@/lib/style-community-contract";
import { galleryFor, type StyleExample } from "@/lib/style-showcase";
import { trackEvent } from "@/lib/client-telemetry";
import { cn } from "@/lib/utils";
import { resourceBadgeLabel } from "./style-community-labels";
import { StyleLockedPreviewModal } from "./StyleLockedPreviewModal";
import { useStyleQuickApply } from "./useStyleQuickApply";

type Entry = { item: Item; example: StyleExample };

function Poster({ example }: { example: StyleExample }) {
  return (
    <span className="relative block overflow-hidden rounded-xl bg-zinc-900">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        loading="lazy"
        className="aspect-[9/16] w-full object-cover"
        src={`/style-examples/${example.id}.jpg`}
        alt=""
      />
      <span className="absolute bottom-2 left-2 rounded-full bg-black/70 p-2 text-white">
        <Play className="size-3 fill-current" />
      </span>
    </span>
  );
}

export function ShowcaseStrip({ entries }: { entries: Entry[] }) {
  return (
    <section
      aria-label="สร้างด้วย HERO AI"
      className="col-span-full min-w-0 border-y border-[var(--ui-divider)] py-5"
    >
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-lg font-semibold sm:text-xl">สร้างด้วย HERO AI</h2>
        <Link
          href="/styles/showcase"
          className="text-sm font-semibold text-violet-800 [.dark_&]:text-violet-300 hover:underline"
        >
          ดูทั้งหมด {entries.length} คลิป →
        </Link>
      </div>
      <div className="flex snap-x gap-3 overflow-x-auto pb-2 sm:grid sm:grid-cols-6">
        {entries.slice(0, 6).map(({ example }) => (
          <Link
            href={`/styles/showcase?example=${example.id}`}
            key={example.id}
            prefetch={false}
            className="w-[36%] shrink-0 snap-start space-y-2 text-sm font-medium hover:underline sm:w-full"
          >
            <Poster example={example} />
            <span className="block">{example.title}</span>
          </Link>
        ))}
      </div>
    </section>
  );
}

// Remount per selection. Only count actual playback, never a poster impression or replay.
export function ExampleVideo({
  slug,
  example,
  original,
  surface,
}: {
  slug: string;
  example?: StyleExample;
  original?: { video: string; poster?: string | null };
  surface: "detail" | "showcase";
}) {
  const counted = useRef(false);
  const [failed, setFailed] = useState(false);
  if (failed)
    return (
      <div className="grid h-full place-content-center gap-3 p-4 text-center text-sm text-white" role="alert">
        เปิดคลิปนี้ไม่ได้
        <button className="underline" onClick={() => setFailed(false)}>
          ลองอีกครั้ง
        </button>
      </div>
    );
  return (
    <video
      aria-label={example?.title ?? "ตัวอย่างต้นฉบับ"}
      src={example ? `/style-examples/${example.id}.mp4` : original?.video}
      poster={example ? `/style-examples/${example.id}.jpg` : (original?.poster ?? undefined)}
      onPlaying={() => {
        if (counted.current) return;
        counted.current = true;
        trackEvent("style_preview_played", {
          properties: { slug, example: example?.id ?? "original", surface },
        });
      }}
      onError={() => setFailed(true)}
      controls
      playsInline
      preload="none"
      className="h-full w-full object-contain"
    />
  );
}

export function StyleShowcase({
  items,
  viewer,
  initialId,
}: {
  items: Item[];
  viewer: PublicStyleCommunityViewerInfo;
  initialId?: string;
}) {
  const entries = galleryFor(items);
  const [selected, setSelected] = useState(initialId);
  const index = Math.max(
    0,
    entries.findIndex((e) => e.example.id === selected),
  );
  const { applyingSlug, lockedItem, setLockedItem, handleQuickApply } = useStyleQuickApply(viewer);
  const stage = useRef<HTMLDivElement>(null);
  const back = (
    <Link href="/styles" className="inline-flex min-h-10 items-center gap-2 text-sm hover:underline">
      <ArrowLeft className="size-4" />
      คลังเทมเพลต
    </Link>
  );
  if (!entries.length)
    return (
      <main className="p-6">
        {back}
        <p>ยังไม่มีตัวอย่างที่เปิดให้ชม ลองเลือกเทมเพลตจากคลัง</p>
      </main>
    );
  const { item, example } = entries[index];
  const locked = viewer.authenticated && item.access && !item.access.canApply;
  function choose(next: number) {
    const id = entries[(next + entries.length) % entries.length].example.id;
    // Keep play inside the user's click so mobile browsers allow sound.
    flushSync(() => setSelected(id));
    void stage.current
      ?.querySelector("video")
      ?.play()
      .catch(() => {
        // Native controls remain available when autoplay is blocked.
      });
    window.history.replaceState(null, "", `/styles/showcase?example=${id}`);
    stage.current?.scrollIntoView({ block: "start" });
  }
  return (
    <main className="mx-auto w-full max-w-6xl px-4 pb-12 pt-2 sm:px-6">
      {back}
      <h1 className="mb-4 font-[family-name:var(--font-kanit)] text-2xl font-semibold sm:text-4xl">
        สร้างด้วย HERO AI
      </h1>
      <div
        ref={stage}
        className="grid scroll-mt-16 items-start gap-2 md:grid-cols-[minmax(260px,36%)_1fr] md:gap-8"
      >
        <div className="mx-auto aspect-[9/16] w-full max-w-[min(100%,26dvh)] overflow-hidden rounded-2xl bg-zinc-950 md:sticky md:top-20 md:max-w-[min(100%,45dvh)]">
          <ExampleVideo key={example.id} example={example} slug={item.slug} surface="showcase" />
        </div>
        <div className="min-w-0">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-2 text-sm text-[var(--ui-text-secondary)]">
              <Volume2 className="size-4" /> เสียง Gemini
            </span>
            <div className="flex items-center gap-2 text-sm tabular-nums">
              <button
                aria-label="คลิปก่อนหน้า"
                className="grid size-11 place-items-center rounded-full hover:bg-violet-500/15"
                onClick={() => choose(index - 1)}
              >
                <ChevronLeft />
              </button>
              {index + 1} / {entries.length}
              <button
                aria-label="คลิปถัดไป"
                className="grid size-11 place-items-center rounded-full hover:bg-violet-500/15"
                onClick={() => choose(index + 1)}
              >
                <ChevronRight />
              </button>
            </div>
          </div>
          <div aria-live="polite">
            <h2 className="text-xl font-bold sm:text-3xl">{example.title}</h2>
            <p className="mt-1 text-sm leading-relaxed text-[var(--ui-text-secondary)]">{example.note}</p>
          </div>
          <div className="my-3 flex flex-wrap items-center justify-between gap-3 border-y border-[var(--ui-divider)] py-3">
            <div className="min-w-0 flex-1 basis-48">
              <Link
                className="font-semibold hover:underline"
                href={`/styles/${item.slug}?example=${example.id}`}
              >
                {item.thaiTitle} ↗
              </Link>
              <p className="mt-1 text-xs text-[var(--ui-text-secondary)]">
                {item.kind === "clip_style" ? "ทั้งคลิป" : "ส่วนประกอบ"} · {item.accessTier} ·{" "}
                {resourceBadgeLabel(item.resourceBadge)}
              </p>
            </div>
            <button
              className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-violet-600 px-4 text-sm font-semibold text-white hover:bg-violet-500 disabled:opacity-60 max-sm:w-full"
              disabled={!!applyingSlug}
              onClick={() => void handleQuickApply(item)}
            >
              {applyingSlug ? "กำลังเปิด..." : locked ? "ปลดล็อก PRO" : "ใช้สไตล์นี้"}{" "}
              <ArrowRight className="size-4" />
            </button>
          </div>
          <p className="mb-4 text-xs text-[var(--ui-text-secondary)]">
            นำการตั้งค่าสไตล์ไปใช้กับบทของคุณ ภาพและเสียงในตัวอย่างจะไม่ถูกคัดลอกไปด้วย
          </p>
          <h2 className="mb-3 text-lg font-semibold">เลือกดูผลงาน</h2>
          <div className="grid grid-cols-3 gap-3 sm:grid-cols-4">
            {entries.map(({ example: clip }, i) => (
              <button
                key={clip.id}
                aria-pressed={index === i}
                onClick={() => choose(i)}
                className={cn(
                  "self-start rounded-xl text-left text-sm hover:underline",
                  index === i && "font-semibold text-violet-800 [.dark_&]:text-violet-300",
                )}
              >
                <span
                  className={cn("block rounded-xl", index === i && "ring-2 ring-violet-500 ring-offset-2")}
                >
                  <Poster example={clip} />
                </span>
                <span className="mt-2 block">{clip.title}</span>
              </button>
            ))}
          </div>
        </div>
      </div>
      <StyleLockedPreviewModal item={lockedItem} open={!!lockedItem} onClose={() => setLockedItem(null)} />
    </main>
  );
}
