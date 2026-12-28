"use client";

/** The moving sample of a motion theme and the styles that belong to it. Both looks draw from it. */
import { useEffect, useMemo, useRef, useState } from "react";
import {
  DEFAULT_THEME_BRAND_CI,
  motionTemplatesForTheme,
  type MotionSceneProps,
  type MotionTemplateConfig,
  type MotionThemeId,
} from "@/lib/motion-broll-catalog";
import type { PublicStyleCommunitySummary } from "@/lib/style-community-contract";
import { CURRENT_LOOK } from "@/lib/look";
import { paintMotionBrollCanvas } from "@/remotion/MotionBrollScene";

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

/** Paints the theme on `canvasRef` while `cardRef` is on screen. Still with reduced motion. */
export function useMotionThemePaint(themeId: MotionThemeId, hovered: boolean) {
  const cardRef = useRef<HTMLButtonElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [inView, setInView] = useState(false);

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
      paintMotionBrollCanvas(canvas, motionConfig, 0.74, { look: CURRENT_LOOK });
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
        paintMotionBrollCanvas(canvas, motionConfig, progress, { look: CURRENT_LOOK });
      }
      raf = requestAnimationFrame(tick);
    };
    paintMotionBrollCanvas(canvas, motionConfig, 0.72, { look: CURRENT_LOOK });
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [hovered, inView, motionConfig]);

  return { cardRef, canvasRef, ci };
}
