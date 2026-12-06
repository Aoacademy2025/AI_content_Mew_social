"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowRight, Play, Sparkles, X } from "lucide-react";
import {
  MOTION_THEME_DISPLAY_ORDER,
  MOTION_THEME_META,
} from "@/app/(dashboard)/brands/_components/brand-kit-constants";
import {
  DEFAULT_THEME_BRAND_CI,
  motionTemplatesForTheme,
  type MotionSceneProps,
  type MotionTemplateConfig,
  type MotionThemeId,
} from "@/lib/motion-broll-catalog";
import type { PublicStyleCommunitySummary } from "@/lib/style-community-contract";
import { paintMotionBrollCanvas } from "@/remotion/MotionBrollScene";
import { cn } from "@/lib/utils";

const MOTION_SHOWCASE_PROPS: Record<MotionThemeId, Partial<MotionSceneProps>> = {
  "apple-bento-glass": {
    headerText: "KEY METRICS",
    title: "โตไวขึ้น 4 เท่า",
    subtitle: "การ์ดกระจก 60fps คุมสีแบรนด์อัตโนมัติ",
    items: ["จัดเลย์เอาต์ให้อัตโนมัติ", "ไฮไลต์สถิติกลางเฟรม", "ไม่ต้องเสียเครดิตภาพเพิ่ม"],
    badgeText: "BENTO 60FPS",
  },
  "paper-cutout-doc": {
    headerText: "SPECIAL REPORT",
    title: "ทำไม 90% ถึงพลาดจุดนี้",
    subtitle: "ตัดแปะสารคดี + ปากกาไฮไลต์ปาดสด",
    items: ["1. เปิดประเด็นด้วยหลักฐานจริง", "2. ขยี้จุดเปลี่ยนให้เห็นภาพชัด"],
    badgeText: "SARABUN DOC",
  },
  "social-chat-sim": {
    headerText: "CUSTOMER INBOX · VERIFIED",
    title: "รีวิวลูกค้าซื้อซ้ำจริง",
    subtitle: "แชตเด้ง + แจ้งเตือนยอดขายเรียลไทม์",
    items: [
      "ได้รับของไวมาก แพ็กดีสุดๆ ค่ะ",
      "ลองใช้ครบสัปดาห์แล้วเห็นผลจริง",
      "สั่งเพิ่มอีก 2 ชุดเลยครับ",
    ],
    badgeText: "รีวิว 4.9★",
  },
  "doodle-explainer": {
    headerText: "DOODLE EXPLAINER",
    title: "เล่าเรื่องยากให้เข้าใจไว",
    subtitle: "ตัวละครหัวขาว + เช็กลิสต์เดินเรื่อง",
    items: ["เปิดด้วยคำถามชวนสงสัย", "อธิบายทีละขั้นเข้าใจทันที"],
    badgeText: "?",
    backgroundVariant: "sky-desert",
  },
  "cue-step-board": {
    headerText: "CREATOR WORKFLOW",
    title: "3 ขั้นตอนปิดคลิปไว",
    subtitle: "บอร์ดสเต็ปมืด + ไฮไลต์นีออน",
    items: [
      "เปิดฮุกชัดใน 3 วินาทีแรก",
      "สลับ B-Roll ตามจังหวะคำพูด",
      "สรุปตัวเลขสำคัญท้ายคลิป",
    ],
    badgeText: "STEP 1/3",
  },
  "hyperframe-kinetic": {
    headerText: "GROWTH RADAR",
    title: "เร่งยอดวิวทะลุเป้า",
    subtitle: "กราฟิกตัวเลขและโฟลว์ความเร็วสูง",
    items: ["จับจังหวะตามคำสำคัญ", "ปั้นคลิปสั้นคมชัด 60fps", "0 เครดิตภาพ AI เพิ่มเติม"],
    badgeText: "+340%",
  },
};

const THEME_SLUG_PREFIX: Record<MotionThemeId, string> = {
  "apple-bento-glass": "motion-bento-",
  "paper-cutout-doc": "motion-paper-",
  "social-chat-sim": "motion-chat-",
  "doodle-explainer": "motion-doodle-",
  "cue-step-board": "motion-cue-",
  "hyperframe-kinetic": "motion-hyperframe-",
};

const EXTRA_THEME_SLUGS: Record<MotionThemeId, readonly string[]> = {
  "apple-bento-glass": [
    "clip-avatar-expert-bento",
    "clip-tiktok-affiliate-unboxing",
    "clip-salaryman-wealth-formula",
    "clip-value-vs-price-battle",
  ],
  "paper-cutout-doc": [
    "clip-news-fast",
    "clip-true-crime",
    "clip-3d-diorama-world-history",
    "clip-3d-diorama-ancient-mystery",
    "clip-2d-chronicle-legend",
    "clip-2d-biography-turning-point",
    "clip-2d-myth-folklore-twist",
    "clip-podcast-dual-cutaway",
  ],
  "social-chat-sim": ["clip-comic-story"],
  "doodle-explainer": ["clip-faceless-doodle-explainer", "clip-health-simple"],
  "cue-step-board": ["clip-listicle-fast", "clip-value-vs-price-battle"],
  "hyperframe-kinetic": ["clip-ai-news-60s-radar", "clip-tiktok-affiliate-unboxing"],
};

export function itemMatchesMotionTheme(
  item: Pick<PublicStyleCommunitySummary, "slug">,
  themeId: MotionThemeId,
): boolean {
  if (item.slug.startsWith(THEME_SLUG_PREFIX[themeId])) return true;
  return EXTRA_THEME_SLUGS[themeId].includes(item.slug);
}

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
  const cardRef = useRef<HTMLButtonElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [inView, setInView] = useState(false);
  const [hovered, setHovered] = useState(false);

  const meta = MOTION_THEME_META[themeId];
  const ci = DEFAULT_THEME_BRAND_CI[themeId];
  const template = useMemo(() => motionTemplatesForTheme(themeId)[0] ?? null, [themeId]);

  const motionConfig = useMemo<MotionTemplateConfig | null>(() => {
    if (!template) return null;
    const override = MOTION_SHOWCASE_PROPS[themeId];
    return {
      templateId: template.id,
      themeId,
      brandCi: ci,
      mascot: "stickman-scarf",
      props: {
        ...template.defaultProps,
        ...override,
        mascot: "stickman-scarf",
      },
    };
  }, [ci, template, themeId]);

  useEffect(() => {
    const el = cardRef.current;
    if (!el || typeof IntersectionObserver === "undefined") {
      setInView(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        setInView(Boolean(entries[0]?.isIntersecting));
      },
      { threshold: 0.15 },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!motionConfig) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const reduced = typeof window !== "undefined"
      && typeof window.matchMedia === "function"
      && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    if (reduced || !inView) {
      paintMotionBrollCanvas(canvas, motionConfig, 0.74);
      return;
    }

    let raf = 0;
    let lastDraw = 0;
    const startedAt = performance.now();
    const intervalMs = hovered ? 34 : 55;
    const tick = (now: number) => {
      if (now - lastDraw >= intervalMs) {
        lastDraw = now;
        const progress = (((now - startedAt) / 1000) % 3.6) / 3.6;
        paintMotionBrollCanvas(canvas, motionConfig, progress);
      }
      raf = requestAnimationFrame(tick);
    };
    paintMotionBrollCanvas(canvas, motionConfig, 0.72);
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [hovered, inView, motionConfig]);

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
