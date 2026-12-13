"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { ArrowRight, Bookmark, Lock, Pause, Play, Sparkles } from "lucide-react";
import type { PublicStyleCommunitySummary } from "@/lib/style-community-contract";
import {
  accessTierBadgeLabel,
  SUBKIND_LABELS,
  resourceBadgeLabel,
} from "@/components/style-community/style-community-labels";
import { startingLabels, startingPoint } from "./style-discovery";
import { examplesFor } from "@/lib/style-showcase";
import { trackEvent } from "@/lib/client-telemetry";
import { cn } from "@/lib/utils";

export function StyleCommunityCard({
  item,
  reasonBadges,
  busy = false,
  compact = false,
  bookmarked,
  onToggleBookmark,
  onQuickApply,
}: {
  item: PublicStyleCommunitySummary;
  reasonBadges?: string[];
  busy?: boolean;
  compact?: boolean;
  bookmarked?: boolean;
  onToggleBookmark?: (item: PublicStyleCommunitySummary) => void;
  onQuickApply?: (item: PublicStyleCommunitySummary) => void;
}) {
  const extraCount = examplesFor(item.slug, item.version).length;
  const counted = useRef(false);
  const explicitPlay = useRef(false);
  const isBookmarked = bookmarked ?? Boolean(item.bookmarked);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [playing, setPlaying] = useState(false);
  const [previewFailed, setPreviewFailed] = useState(false);

  function playPreview() {
    const video = videoRef.current;
    if (!video || !item.previewVideoUrl || previewFailed) return;
    if (!video.hasAttribute("src")) video.src = item.previewVideoUrl;
    void video.play().catch((error: DOMException) => {
      if (error.name !== "AbortError") setPreviewFailed(true);
    });
  }

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !playing) return;
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) video.pause();
    });
    observer.observe(video);
    return () => observer.disconnect();
  }, [playing]);

  const isPro = item.accessTier === "PRO";
  const isLocked = Boolean(item.access && !item.access.canApply && item.access.reason !== "login_required");

  return (
    <article
      data-style-slug={item.slug}
      className={cn(
        "group relative flex flex-col overflow-hidden rounded-2xl border transition-all duration-200",
        "hover:border-[#8B5CF6]/55 hover:-translate-y-0.5",
      )}
      style={{
        background: "var(--ui-card-bg)",
        borderColor: "var(--ui-card-border)",
      }}
    >
      <div
        className="relative aspect-[9/16] w-full overflow-hidden bg-black/50"
        onPointerEnter={(event) => {
          if (event.pointerType === "mouse" && !window.matchMedia("(prefers-reduced-motion: reduce)").matches)
            playPreview();
        }}
        onPointerLeave={(event) => {
          if (event.pointerType === "mouse") {
            explicitPlay.current = false;
            videoRef.current?.pause();
          }
        }}
      >
        {item.previewPosterUrl ? (
          /* eslint-disable-next-line @next/next/no-img-element */
          <img
            src={item.previewPosterUrl}
            alt={item.thaiTitle}
            loading="lazy"
            className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.02]"
          />
        ) : (
          <div className="flex h-full w-full items-center justify-center bg-gradient-to-br from-[#161622] to-[#0d0d14] p-3 text-center text-xs text-white/60">
            {item.thaiTitle}
          </div>
        )}
        {item.previewVideoUrl ? (
          <video
            ref={videoRef}
            onPlaying={(event) => {
              document.querySelectorAll<HTMLVideoElement>("video[data-style-preview]").forEach((video) => {
                if (video !== event.currentTarget && !video.paused) video.pause();
              });
              if (explicitPlay.current && !counted.current) {
                trackEvent("style_preview_played", {
                  properties: { slug: item.slug, example: "original", surface: "library" },
                });
                counted.current = true;
              }
              explicitPlay.current = false;
              setPlaying(true);
            }}
            data-style-preview
            onPause={() => setPlaying(false)}
            onError={() => {
              setPlaying(false);
              setPreviewFailed(true);
            }}
            preload="none"
            muted
            loop
            playsInline
            aria-hidden="true"
            className={cn(
              "pointer-events-none absolute inset-0 h-full w-full object-cover transition-opacity duration-200",
              playing ? "opacity-100" : "opacity-0",
            )}
          />
        ) : null}

        {item.previewVideoUrl && !previewFailed ? (
          <button
            type="button"
            aria-label={`${playing ? "หยุด" : "เล่น"}ตัวอย่าง ${item.thaiTitle}`}
            className="absolute inset-0 flex items-end p-2.5 focus-visible:outline-2 focus-visible:-outline-offset-4 focus-visible:outline-violet-300"
            onClick={() => {
              if (videoRef.current?.paused) {
                explicitPlay.current = true;
                playPreview();
              } else videoRef.current?.pause();
            }}
          >
            <span className="rounded-full bg-black/65 p-2.5 text-[#fff]">
              {playing ? <Pause className="size-4" /> : <Play className="size-4 fill-current" />}
            </span>
          </button>
        ) : (
          <Link
            href={`/styles/${encodeURIComponent(item.slug)}`}
            aria-label={item.thaiTitle}
            className="absolute inset-0 flex items-end p-2"
          >
            {previewFailed && (
              <span className="rounded bg-black/75 px-2 py-1 text-xs text-[#fff]">เปิดรายละเอียด →</span>
            )}
          </Link>
        )}

        <div className="pointer-events-none absolute inset-x-0 top-0 flex items-start justify-between gap-1.5 bg-gradient-to-b from-black/70 via-black/25 to-transparent p-2.5">
          <div className="flex flex-wrap items-center gap-1">
            <span
              className={cn(
                "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold tracking-wide",
                isPro ? "bg-[#8B5CF6] text-[#fff]" : "bg-emerald-500/90 text-slate-950",
              )}
            >
              {isLocked ? <Lock className="h-2.5 w-2.5" /> : null}
              {accessTierBadgeLabel(item.accessTier)}
            </span>
          </div>

          {onToggleBookmark ? (
            <button
              type="button"
              onClick={() => onToggleBookmark(item)}
              aria-pressed={isBookmarked}
              aria-label={isBookmarked ? "นำออกจากสไตล์ที่เซฟไว้" : "บันทึกสไตล์ไว้"}
              className={cn(
                "pointer-events-auto flex h-9 w-9 items-center justify-center rounded-full border transition-colors",
                isBookmarked
                  ? "border-[#8B5CF6] bg-[#8B5CF6] text-[#fff]"
                  : "border-white/20 bg-black/65 text-[#fff] hover:bg-black/80",
              )}
            >
              <Bookmark className={cn("h-3.5 w-3.5", isBookmarked && "fill-current")} />
            </button>
          ) : null}
        </div>
      </div>

      {/* Editorial Footer */}
      <div className={cn("flex flex-1 flex-col justify-between gap-2.5", compact ? "p-2.5" : "p-3")}>
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center justify-between gap-1 text-xs">
            <span className="font-medium text-violet-800 [.dark_&]:text-violet-300">
              {item.kind === "clip_style"
                ? startingLabels[startingPoint(item)]
                : SUBKIND_LABELS[item.subKind]}
            </span>
            {item.usageCount > 0 && (
              <span className="text-[var(--ui-text-secondary)]">
                ใช้สะสม {item.usageCount.toLocaleString("th-TH")} ครั้ง
              </span>
            )}
          </div>
          <Link
            href={`/styles/${encodeURIComponent(item.slug)}`}
            className="block text-sm sm:text-base font-semibold leading-snug tracking-tight transition-colors hover:text-[#C4B5FD]"
            style={{
              fontFamily: "var(--font-kanit), Kanit, sans-serif",
              color: "var(--ui-text-primary)",
            }}
          >
            {item.thaiTitle}
          </Link>
          <p className="text-xs leading-relaxed" style={{ color: "var(--ui-text-secondary)" }}>
            {item.tagline}
          </p>
        </div>

        {reasonBadges && reasonBadges.length > 0 ? (
          <div className="flex flex-wrap gap-1">
            {reasonBadges.slice(0, 2).map((reason) => (
              <span
                key={reason}
                className="rounded-md border border-[#8B5CF6]/30 bg-[#8B5CF6]/10 px-1.5 py-0.5 text-[10px] text-violet-900 [.dark_&]:text-violet-200"
              >
                {reason}
              </span>
            ))}
          </div>
        ) : null}

        <div className="space-y-2 pt-0.5">
          <div className="flex flex-wrap items-center justify-between gap-1.5">
            <span
              className="rounded-md border px-1.5 py-0.5 text-[10px] font-medium"
              style={{
                background: "var(--ui-btn-bg)",
                borderColor: "var(--ui-btn-border)",
                color: "var(--ui-text-secondary)",
              }}
            >
              {resourceBadgeLabel(item.resourceBadge)}
            </span>
            <Link
              href={`/styles/${encodeURIComponent(item.slug)}`}
              className="shrink-0 text-xs font-medium text-violet-800 [.dark_&]:text-violet-300 hover:underline"
            >
              {extraCount ? `ดู ${extraCount + Number(!!item.previewVideoUrl)} ตัวอย่าง` : "ผ่าโครง"} →
            </Link>
          </div>

          {onQuickApply ? (
            <button
              type="button"
              disabled={busy}
              onClick={() => onQuickApply(item)}
              className={cn(
                "flex w-full items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-xs font-semibold transition-colors",
                isLocked
                  ? "border border-[#8B5CF6]/40 bg-[#8B5CF6]/10 text-violet-900 [.dark_&]:text-violet-200 hover:bg-[#8B5CF6]/20"
                  : "bg-[#8B5CF6] text-[#fff] hover:bg-[#7C3AED]",
                busy && "cursor-wait opacity-65",
              )}
            >
              {isLocked ? (
                <>
                  <Lock className="h-3.5 w-3.5" />
                  ปลดล็อก PRO
                </>
              ) : (
                <>
                  <Sparkles className="h-3.5 w-3.5" />
                  {busy ? "กำลังเปิด..." : "ใช้สไตล์นี้"}
                  <ArrowRight className="h-3 w-3" />
                </>
              )}
            </button>
          ) : null}
        </div>
      </div>
    </article>
  );
}
