import {
  STYLE_RESOURCE_BADGE_LABELS,
  type StyleAccessTier,
  type StyleCommunityAccessDecision,
  type StyleCommunityKind,
  type StyleCommunitySubKind,
  type StyleContentCategory,
  type StylePresentationMode,
  type StyleResourceBadge,
  type StyleTechniqueTag,
} from "@/lib/style-community-contract";

export const MODE_TAB_OPTIONS: ReadonlyArray<{
  value: "all_new" | "clip_style" | "motion_insert";
  label: string;
}> = [
  { value: "all_new", label: "ทั้งหมด & มาใหม่ 🔥" },
  { value: "clip_style", label: "สไตล์ทั้งคลิป" },
  { value: "motion_insert", label: "โมชัน & อินเสิร์ต" },
];

export const PRESENTATION_MODE_LABELS: Record<StylePresentationMode, string> = {
  any: "ใช้ได้ทุกโหมด",
  faceless: "Faceless (AI พากย์)",
  real_person: "คลิปคนจริง",
  avatar: "HeyGen Avatar",
};

export const TECHNIQUE_LABELS: Record<StyleTechniqueTag, string> = {
  motion_broll: "Motion 60fps",
  stock_video: "Stock B-roll",
  ai_2d_3d: "2D/3D ภาพ AI",
  insert_overlay: "Stat & Overlay",
};

export const CATEGORY_LABELS: Record<StyleContentCategory, string> = {
  history_story: "ประวัติศาสตร์/เล่าเรื่อง",
  knowledge_business: "ความรู้/ธุรกิจ",
  news_trend: "ข่าว/กระแส",
  review_commerce: "รีวิว/ขายของ",
  horror_crime: "ลึกลับ/สืบสวน",
  vlog_lifestyle: "ไลฟ์สไตล์/Vlog",
};

export const SUBKIND_LABELS: Record<StyleCommunitySubKind, string> = {
  faceless: "ทั้งคลิป · Faceless",
  real_person: "ทั้งคลิป · คลิปคนจริง",
  avatar: "ทั้งคลิป · AI Avatar",
  motion_broll: "ฉาก Motion 60fps",
  stat_card: "Stat Card ตัวเลขเด่น",
  headline_hook: "Headline Hook พาดหัว",
  subtitle_style: "สไตล์ซับไตเติล",
};

export function resourceBadgeLabel(badge: StyleResourceBadge): string {
  return STYLE_RESOURCE_BADGE_LABELS[badge];
}

export function accessTierBadgeLabel(tier: StyleAccessTier): string {
  return tier === "FREE" ? "FREE" : "PRO";
}

export function kindLabel(kind: StyleCommunityKind): string {
  return kind === "clip_style" ? "สไตล์ทั้งคลิป" : "โมชัน & อินเสิร์ต";
}

export function lockReasonCopyThai(
  reason: StyleCommunityAccessDecision["reason"] | null | undefined,
): { title: string; body: string } {
  if (reason === "locked_trial_external_cost") {
    return {
      title: "สไตล์นี้ใช้การสร้างภาพ AI หรือ Avatar ภายนอก",
      body: "บัญชีทดลอง PRO 7 วันสามารถใช้งานสไตล์ที่สร้างด้วย Stock / Motion 0 เครดิตได้ทันที ส่วนสไตล์ที่ใช้ Hero AI Image หรือ Avatar กรุณาอัปเกรดเป็นแพ็กเกจ PRO หรือ Business",
    };
  }
  return {
    title: "สไตล์นี้สำหรับสมาชิก PRO และ Business",
    body: "คุณสามารถดูตัวอย่างวิดีโอเต็ม ผ่าโครงจังหวะตัดต่อ และทดลองจับคู่สไตล์ได้ทั้งหมด เมื่อพร้อมใช้งานหรือส่งออกคลิป อัปเกรดเป็น PRO เพื่อปลดล็อกทั้งคลัง",
  };
}
