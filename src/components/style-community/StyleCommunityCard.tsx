"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import { ArrowRight, Bookmark, Flame, Lock, Play, Sparkles, Users } from "lucide-react";
import type { PublicStyleCommunitySummary } from "@/lib/style-community-contract";
import {
  accessTierBadgeLabel,
  PRESENTATION_MODE_LABELS,
  resourceBadgeLabel,
} from "@/components/style-community/style-community-labels";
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
  const isBookmarked = bookmarked ?? Boolean(item.bookmarked);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [hoverPlaying, setHoverPlaying] = useState(false);

  const startHoverVideo = () => {
    setHoverPlaying(true);
    const el = videoRef.current;
    if (!el) return;
    el.currentTime = 0;
    void el.play().catch(() => {});
  };

  const stopHoverVideo = () => {
    setHoverPlaying(false);
    const el = videoRef.current;
    if (!el) return;
    el.pause();
  };

  const isPro = item.accessTier === "PRO";
  const isLocked = Boolean(item.access && !item.access.canApply && item.access.reason !== "login_required");

  return (
    <article
      data-style-slug={item.slug}
      onMouseEnter={startHoverVideo}
      onMouseLeave={stopHoverVideo}
      className={cn(
        "group relative flex flex-col overflow-hidden rounded-2xl border transition-all duration-200",
        "hover:border-[#8B5CF6]/55 hover:-translate-y-0.5",
      )}
      style={{
        background: "var(--ui-card-bg)",
        borderColor: "var(--ui-card-border)",
      }}
    >
      {/* 9:16 Preview Stage — hover triggers lightweight HTML5 <video preload="none"> */}
      <Link
        href={`/styles/${encodeURIComponent(item.slug)}`}
        className="relative block aspect-[9/16] w-full overflow-hidden bg-black/50"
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
            src={hoverPlaying ? item.previewVideoUrl : undefined}
            poster={item.previewPosterUrl ?? undefined}
            preload="none"
            muted
            loop
            playsInline
            aria-hidden="true"
            className={cn(
              "pointer-events-none absolute inset-0 h-full w-full object-cover transition-opacity duration-200",
              hoverPlaying ? "opacity-100" : "opacity-0",
            )}
          />
        ) : null}

        {/* Subtle Mobbin-style top scrim + badges */}
        <div className="pointer-events-none absolute inset-x-0 top-0 flex items-start justify-between gap-1.5 bg-gradient-to-b from-black/70 via-black/25 to-transparent p-2.5">
          <div className="flex flex-wrap items-center gap-1">
            <span
              className={cn(
                "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold tracking-wide",
                isPro
                  ? "bg-[#8B5CF6] text-white"
                  : "bg-emerald-500/90 text-slate-950",
              )}
            >
              {isLocked ? <Lock className="h-2.5 w-2.5" /> : null}
              {accessTierBadgeLabel(item.accessTier)}
            </span>
            {item.featured ? (
              <span className="inline-flex items-center gap-0.5 rounded-full bg-black/65 px-2 py-0.5 text-[10px] font-medium text-amber-300 backdrop-blur-sm">
                <Flame className="h-2.5 w-2.5" />
                แนะนำ
              </span>
            ) : null}
          </div>

          {onToggleBookmark ? (
            <button
              type="button"
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                onToggleBookmark(item);
              }}
              aria-label={isBookmarked ? "นำออกจากสไตล์ที่เซฟไว้" : "บันทึกสไตล์ไว้"}
              className={cn(
                "pointer-events-auto flex h-7 w-7 items-center justify-center rounded-full border backdrop-blur-sm transition-colors",
                isBookmarked
                  ? "border-[#8B5CF6] bg-[#8B5CF6] text-white"
                  : "border-white/20 bg-black/55 text-white/85 hover:bg-black/80",
              )}
            >
              <Bookmark className={cn("h-3.5 w-3.5", isBookmarked && "fill-current")} />
            </button>
          ) : (
            <span className="flex h-6 w-6 items-center justify-center rounded-full bg-black/55 text-white/80 opacity-90 transition-opacity group-hover:opacity-0">
              <Play className="h-3 w-3 translate-x-[0.5px]" />
            </span>
          )}
        </div>

        {/* Bottom gradient + real usage counter & mode pill */}
        <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/85 via-black/40 to-transparent px-2.5 pb-2.5 pt-8">
          <div className="flex flex-wrap items-center justify-between gap-1.5 text-[10px] text-white/90">
            <div className="flex flex-wrap items-center gap-1">
              <span className="rounded-md bg-white/15 px-1.5 py-0.5 font-medium backdrop-blur-sm">
                {PRESENTATION_MODE_LABELS[item.presentationMode]}
              </span>
              {item.subKind === "motion_broll" ? (
                <span className="rounded-md bg-emerald-500/25 px-1.5 py-0.5 font-semibold text-emerald-200 backdrop-blur-sm">
                  Motion 60fps
                </span>
              ) : null}
            </div>
            {item.usageCount > 0 ? (
              <span className="inline-flex items-center gap-1 rounded-md bg-black/60 px-1.5 py-0.5 text-white/85">
                <Users className="h-2.5 w-2.5 text-[#C4B5FD]" />
                ใช้แล้ว {item.usageCount.toLocaleString()}
              </span>
            ) : null}
          </div>
        </div>
      </Link>

      {/* Editorial Footer */}
      <div className={cn("flex flex-1 flex-col justify-between gap-2.5", compact ? "p-2.5" : "p-3")}>
        <div className="space-y-1">
          <Link
            href={`/styles/${encodeURIComponent(item.slug)}`}
            className="block text-[13.5px] font-semibold leading-snug tracking-tight transition-colors hover:text-[#C4B5FD]"
            style={{
              fontFamily: "var(--font-kanit), Kanit, sans-serif",
              color: "var(--ui-text-primary)",
            }}
          >
            {item.thaiTitle}
          </Link>
          <p
            className="line-clamp-2 text-[11.5px] leading-relaxed"
            style={{ color: "var(--ui-text-secondary)" }}
          >
            {item.tagline}
          </p>
        </div>

        {reasonBadges && reasonBadges.length > 0 ? (
          <div className="flex flex-wrap gap-1">
            {reasonBadges.slice(0, 2).map((reason) => (
              <span
                key={reason}
                className="rounded-md border border-[#8B5CF6]/30 bg-[#8B5CF6]/10 px-1.5 py-0.5 text-[10px] text-[#DDD6FE]"
              >
                {reason}
              </span>
            ))}
          </div>
        ) : null}

        <div className="space-y-2 pt-0.5">
          <div className="flex items-center justify-between gap-1.5">
            <span
              className="truncate rounded-md border px-2 py-0.5 text-[10px] font-medium"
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
              className="shrink-0 text-[10.5px] font-medium text-[#C4B5FD] hover:underline"
            >
              ผ่าโครง →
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
                  ? "border border-[#8B5CF6]/40 bg-[#8B5CF6]/10 text-[#DDD6FE] hover:bg-[#8B5CF6]/20"
                  : "bg-[#8B5CF6] text-white hover:bg-[#7C3AED]",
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
