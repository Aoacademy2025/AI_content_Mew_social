/** Plain words for the marks of the catalogue. The names and lines of the styles themselves come from the catalogue. */
import type {
  StyleCommunityKind,
  StyleCommunitySubKind,
  StyleContentCategory,
  StylePresentationMode,
  StyleTechniqueTag,
} from "@/lib/style-community-contract";
import type { LibraryTab, startingLabels } from "../style-discovery";

export const KINDS: Record<LibraryTab, string> = {
  clip_style: "ทั้งคลิป",
  motion_insert: "ฉากโมชัน",
  overlay: "ส่วนเสริม",
  all_new: "ทุกชนิด",
};

export const KIND_TITLES: Record<LibraryTab, string> = {
  clip_style: "สไตล์ทั้งคลิป",
  motion_insert: "ฉากโมชัน",
  overlay: "พาดหัว ซับ และการ์ดตัวเลข",
  all_new: "สไตล์ทั้งหมด",
};

export const TOPICS: Record<StyleContentCategory, string> = {
  review_commerce: "ขายของ",
  history_story: "เล่าเรื่อง",
  knowledge_business: "ให้ความรู้",
  news_trend: "ข่าว",
  horror_crime: "ลึกลับ",
  vlog_lifestyle: "ไลฟ์สไตล์",
};

export const PRESENTERS: Record<StylePresentationMode, string> = {
  any: "ใช้ได้ทุกแบบ",
  faceless: "ไม่ต้องเห็นหน้า",
  real_person: "คนจริงพูด",
  avatar: "พิธีกร AI พูด",
};

export const TECHNIQUES: Record<StyleTechniqueTag, string> = {
  motion_broll: "ภาพกราฟิกขยับ",
  stock_video: "วิดีโอจากคลัง",
  ai_2d_3d: "รูป AI แบบ 2D และ 3D",
  insert_overlay: "ตัวเลขและพาดหัว",
};

export const PARTS: Record<StyleCommunitySubKind, string> = {
  faceless: "ทั้งคลิป",
  real_person: "ทั้งคลิป",
  avatar: "ทั้งคลิป",
  motion_broll: "ฉากโมชัน",
  stat_card: "การ์ดตัวเลข",
  headline_hook: "พาดหัว",
  subtitle_style: "แบบซับ",
};

export const WISH_KINDS: Record<StyleCommunityKind, string> = {
  clip_style: "สไตล์ทั้งคลิป",
  motion_insert: "ฉากหรือส่วนเสริม",
};

export const STARTS: Record<keyof typeof startingLabels, string> = {
  script: "เริ่มจากบท",
  avatar: "ใช้พิธีกร AI",
  upload: "ใช้คลิปของคุณ",
};
