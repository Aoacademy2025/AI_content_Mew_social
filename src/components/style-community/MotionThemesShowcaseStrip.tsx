"use client";

import { useMemo, useState } from "react";
import { ArrowRight, Play, Sparkles, X } from "lucide-react";
import {
  MOTION_THEME_DISPLAY_ORDER,
  MOTION_THEME_META,
} from "@/app/(dashboard)/brands/_components/brand-kit-constants";
import type { MotionThemeId } from "@/lib/motion-broll-catalog";
import type { PublicStyleCommunitySummary } from "@/lib/style-community-contract";
import { cn } from "@/lib/utils";
import { itemMatchesMotionTheme, useMotionThemePaint } from "./motion-theme-paint";

export { itemMatchesMotionTheme };

function LiveMotionThemeCard({
  themeId,
  selected,
  matchingCount,
  onSelect,
}: {
  themeId: MotionThemeId;
  selected: boolean;
  matchingCount: number;
  onSelect: () => void;
}) {
  const [hovered, setHovered] = useState(false);
  const meta = MOTION_THEME_META[themeId];
  const { cardRef, canvasRef, ci } = useMotionThemePaint(themeId, hovered);

  return (
    <button
      ref={cardRef}
      type="button"
      onClick={onSelect}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      aria-pressed={selected}
      className={cn(
        "group relative flex min-w-0 flex-col overflow-hidden rounded-2xl border text-left transition-all duration-200",
        "hover:-translate-y-0.5 hover:border-[#8B5CF6]/70",
        selected
          ? "border-[#8B5CF6] ring-2 ring-[#8B5CF6]/45 shadow-lg shadow-[#8B5CF6]/15"
          : "border-white/10",
      )}
      style={{ background: "var(--ui-card-bg)" }}
    >
      <div
        className="relative aspect-[9/12] w-full overflow-hidden"
        style={{ backgroundColor: ci.backgroundColor }}
      >
        <canvas
          ref={canvasRef}
          width={252}
          height={336}
          aria-hidden="true"
          className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
        />
        <div className="pointer-events-none absolute inset-x-2 top-2 flex items-center justify-between gap-1">
          <span className="inline-flex items-center gap-1 rounded-full bg-black/70 px-2 py-0.5 text-[10px] font-semibold text-emerald-300 backdrop-blur-sm">
            <Play className="h-2.5 w-2.5 fill-current" />
            Motion 60fps
          </span>
          <span className="rounded-full bg-black/65 px-2 py-0.5 text-[10px] font-medium text-white/85 backdrop-blur-sm">
            0 เครดิต
          </span>
        </div>
      </div>

      <div className="flex flex-1 flex-col justify-between gap-1.5 p-2.5">
        <div>
          <p
            className="text-xs font-semibold leading-snug"
            style={{
              fontFamily: "var(--font-kanit), Kanit, sans-serif",
              color: "var(--ui-text-primary)",
            }}
          >
            {meta.shortLabel}
          </p>
          <p
            className="mt-0.5 line-clamp-2 text-[11px] leading-snug"
            style={{ color: "var(--ui-text-secondary)" }}
          >
            {meta.tagline}
          </p>
        </div>

        <div className="flex items-center justify-between pt-0.5 text-[10px]">
          <span className="truncate" style={{ color: "var(--ui-text-muted)" }}>
            {meta.bestFor}
          </span>
          {matchingCount > 0 ? (
            <span className="shrink-0 font-semibold text-[#C4B5FD]">
              {matchingCount} แบบ
            </span>
          ) : null}
        </div>
      </div>
    </button>
  );
}

/**
 * Live 6-theme HTML5 Canvas Motion B-Roll showcase (reusing the exact same
 * `paintMotionBrollCanvas` renderer featured on `/brands`) surfaced directly on `/styles`.
 */
export function MotionThemesShowcaseStrip({
  items,
  selectedTheme,
  onSelectTheme,
  onOpenAllMotions,
}: {
  items: readonly PublicStyleCommunitySummary[];
  selectedTheme: MotionThemeId | null;
  onSelectTheme: (themeId: MotionThemeId | null) => void;
  onOpenAllMotions: () => void;
}) {
  const countsByTheme = useMemo(() => {
    const map = {} as Record<MotionThemeId, number>;
    for (const themeId of MOTION_THEME_DISPLAY_ORDER) {
      map[themeId] = items.filter((item) => itemMatchesMotionTheme(item, themeId)).length;
    }
    return map;
  }, [items]);

  return (
    <section
      aria-label="ตัวอย่างกราฟิก Motion B-Roll 6 ธีม"
      className="space-y-3 rounded-2xl border p-4 sm:p-5"
      style={{
        background: "linear-gradient(180deg, rgba(139,92,246,0.08) 0%, rgba(15,23,42,0.02) 100%)",
        borderColor: "rgba(139,92,246,0.28)",
      }}
    >
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-0.5">
          <div className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[#C4B5FD]">
            <Sparkles className="h-3.5 w-3.5" />
            Motion B-Roll 6 ธีมจาก Brand Studio · ขยับจริง 60fps (ไม่หักเครดิตภาพ)
          </div>
          <h2
            className="text-base font-bold tracking-tight sm:text-lg"
            style={{
              fontFamily: "var(--font-kanit), Kanit, sans-serif",
              color: "var(--ui-text-primary)",
            }}
          >
            ตัวอย่างฉากโมชันกราฟิกแบบเดียวกับในหน้าแบรนด์
          </h2>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {selectedTheme ? (
            <button
              type="button"
              onClick={() => onSelectTheme(null)}
              className="inline-flex items-center gap-1 rounded-xl border border-[#8B5CF6]/45 bg-[#8B5CF6]/15 px-3 py-1.5 text-xs font-semibold text-[#DDD6FE] hover:bg-[#8B5CF6]/25"
            >
              <X className="h-3.5 w-3.5" />
              แสดงทุกธีม
            </button>
          ) : null}
          <button
            type="button"
            onClick={onOpenAllMotions}
            className="inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold transition-colors hover:bg-white/5"
            style={{
              borderColor: "var(--ui-card-border)",
              color: "var(--ui-text-primary)",
            }}
          >
            ดูโมชันทั้งหมด
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        {MOTION_THEME_DISPLAY_ORDER.map((themeId) => (
          <LiveMotionThemeCard
            key={themeId}
            themeId={themeId}
            selected={selectedTheme === themeId}
            matchingCount={countsByTheme[themeId] ?? 0}
            onSelect={() => onSelectTheme(selectedTheme === themeId ? null : themeId)}
          />
        ))}
      </div>
    </section>
  );
}
