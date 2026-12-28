/**
 * Motion B-Roll & HyperFrames Scene Catalog (Phase 1: Theme-locked Motion Style + Brand CI).
 *
 * Pure, deterministic, zero-I/O module shared by:
 * - Remotion renderer (`src/remotion/MotionBrollScene.tsx`, `ShortVideoComposition.tsx`)
 * - B-roll coverage & re-render validation (`broll-coverage.ts`, `broll-rerender.ts`)
 * - Studio Editor V2 (`BrollWindowInspector.tsx`, `StagedBrollPreview.tsx`)
 * - MCP tools (`create_video_job`, `replace_broll_window`, `get_edit_state`, `get_video_options`)
 *
 * Every motion scene uses a canonical virtual URI `motion://<templateId>` in `BrollVideo.src`
 * plus structured `motionTemplate` metadata (`templateId`, `themeId`, `brandCi`, `props`).
 * Because `motion://` is procedural (rendered live in React/Canvas/SVG frame-by-frame),
 * it requires zero external stock/AI calls and zero local `.mp4` probing.
 */

export const MOTION_URI_PREFIX = "motion://";

import { validFootage, type Footage } from "./motion-frames";
import { baseGraphemeCount } from "./card-line-budget";
import { motionTextBoundaries, motionQuantities } from "./motion-text";
import { narrativeMotionDirection, stripNonMetricDatesAndClockTimes } from "./motion-narrative";
import { isFirstLookText } from "./look";

export const MOTION_THEME_IDS = [
  "doodle-explainer",
  "cue-step-board",
  "hyperframe-kinetic",
  "paper-cutout-doc",
  "social-chat-sim",
  "apple-bento-glass",
] as const;

export type MotionThemeId = (typeof MOTION_THEME_IDS)[number];

export const MOTION_ARCHETYPE_IDS = [
  "hook-character",
  "step-checklist",
  "three-cards-progression",
  "flow-diagram",
  "chart-vs-reality",
  "before-after-split",
  "screen-showcase",
  "price-slash-cta",
] as const;

export type MotionArchetypeId = (typeof MOTION_ARCHETYPE_IDS)[number];

export const MOTION_TEMPLATE_IDS = [
  "doodle.hook-character",
  "doodle.step-checklist",
  "doodle.three-cards-progression",
  "doodle.flow-diagram",
  "doodle.chart-vs-reality",
  "doodle.before-after-split",
  "doodle.screen-showcase",
  "doodle.price-slash-cta",
  "cue.step-checklist",
  "cue.before-after-split",
  "cue.chart-vs-reality",
  "cue.price-slash-cta",
  "hyperframe.kinetic-stat",
  "hyperframe.flow-diagram",
  "paper.headline-highlighter",
  "paper.evidence-dossier",
  "paper.quote-stamp",
  "paper.chronicle-timeline",
  "chat.dm-conversation",
  "chat.notification-stack",
  "chat.viral-comment-reply",
  "bento.glass-metrics",
  "bento.feature-matrix",
  "bento.pricing-verdict",
  "bento.era-versus-card",
] as const;

export type MotionTemplateId = (typeof MOTION_TEMPLATE_IDS)[number];

export const MOTION_MASCOT_IDS = [
  "stickman-scarf",
  "stickman-glasses",
  "stickman-cap",
  "ai-bot",
] as const;

export type MotionMascotId = (typeof MOTION_MASCOT_IDS)[number];

const DIRECTIONS = ["night", "wellness", "illustrated", "archive", "editorial", "product"] as const;

export type MotionBrandCi = {
  /** A selected clip recipe with its own composition. Unset on legacy cards. */
  study?: "shop" | "expert";
  /** Frozen on newly planned inserts only. Legacy configs keep their original theme. */
  direction?: typeof DIRECTIONS[number];
  /** Distinguishes a dramatic story from a news report in the same editorial palette. */
  narrative?: true;
  /** New directed inserts opt in. An explicitly chosen brand stays fixed. */
  followFootage?: true;
  footage?: Footage;
  /** Primary brand color (e.g. character scarf, primary stroke/fill accent, main CTA button). */
  primaryColor: string;
  /** Secondary highlight color (e.g. karaoke word highlight, price tag, active badge). */
  accentColor: string;
  /** Background surface color (e.g. warm cream paper, dark navy board). */
  backgroundColor: string;
  /** Brand typography family (e.g. Kanit, Prompt, Sarabun). */
  fontFamily: string;
};

export const CUE_BOARD_STYLES = [
  "terminal-spec",
  "script-table",
  "pronounce-map",
  "audio-waveform",
  "code-editor",
  "lufs-meter",
  "contact-sheet-qa",
  "comment-cta",
] as const;

export type CueBoardStyle = (typeof CUE_BOARD_STYLES)[number];

export type MotionSceneProps = {
  /** Top pill / card header text (<= 48 chars). */
  headerText?: string;
  /** Main title or focal label inside the canvas/card. */
  title?: string;
  /** Subtitle or secondary note (e.g. file path `scout.md` or `voice/script.json`). */
  subtitle?: string;
  /** Bullet items, steps, or flow nodes (up to 6 items). */
  items?: string[];
  /** Left-side comparison or "before / old price" value. */
  leftText?: string;
  /** Right-side comparison or "after / new price" value. */
  rightText?: string;
  /** Highlight badge or callout pill (e.g. "หมดไฟ", "100 เล่มแรก", "STEP 1/9"). */
  badgeText?: string;
  /** Cumulative step labels stacked on the bottom-right of Cue Step Board (e.g. ["ไอเดีย", "บท", "VO"]). */
  stackLabels?: string[];
  /** Specialized rich board layout for Cue Step Board / HyperFrames. */
  boardStyle?: CueBoardStyle;
  /** Optional code/terminal lines for `terminal-spec` / `code-editor` boards. */
  codeLines?: string[];
  /** Background variant within the theme ("sky-desert" | "cream-dots" | "dark-grid"). */
  backgroundVariant?: "sky-desert" | "cream-dots" | "dark-grid";
  /** Character mascot variation ("stickman-scarf" | "stickman-glasses" | "stickman-cap" | "ai-bot"). */
  mascot?: MotionMascotId;
  /** Optional custom HTML/SVG/GSAP snippet for HyperFrames adapter scenes. */
  hyperframeCode?: string;
  /**
   * When each text of the card is spoken, in ms from the start of the card. Aligned with
   * [title?, ...items], [title?, leftText, rightText] on a two-sided card, or
   * [title?, badgeText, ...items] on a number card. Absent = reveal at an even pace.
   */
  revealAtMs?: number[];
  /**
   * When the statement about each side of a comparison is spoken, [left, right], in ms from the
   * start of the card. `revealAtMs` is when the side is named. Absent = follows the pace of the voice.
   */
  statementAtMs?: number[];
  /** Steps already shown on earlier cards of the same insert, so numbering continues. */
  stepOffset?: number;
  /** The card shows its items one by one as they are said: numbered steps, or plain lines. */
  listStyle?: "steps" | "lines";
  /** What stands before each of `items`: its number in the list, "check", or "" for a line that is no step. */
  rowMarks?: string[];
  /** The card stays above the usual place of the captions: something is said that is not on it. */
  captionBelow?: boolean;
  /**
   * "script" = every line on this card was taken from the customer's script. A field
   * the script did not fill stays empty and its element is not drawn — the catalog's
   * sample text is never used to fill the gap. Absent = a catalog preview.
   */
  copySource?: "script";
};

export type MotionTemplateConfig = {
  templateId: MotionTemplateId;
  themeId: MotionThemeId;
  archetypeId?: MotionArchetypeId;
  brandCi?: Partial<MotionBrandCi>;
  props?: MotionSceneProps;
  headerText?: string;
  title?: string;
  subtitle?: string;
  items?: string[];
  leftText?: string;
  rightText?: string;
  badgeText?: string;
  stackLabels?: string[];
  boardStyle?: CueBoardStyle;
  codeLines?: string[];
  backgroundVariant?: "sky-desert" | "cream-dots" | "dark-grid";
  mascot?: MotionMascotId;
  hyperframeCode?: string;
  revealAtMs?: number[];
  statementAtMs?: number[];
  stepOffset?: number;
  listStyle?: "steps" | "lines";
  rowMarks?: string[];
  captionBelow?: boolean;
  copySource?: "script";
  /**
   * The clip's headline is on screen while this card plays, so the card leaves out its
   * own top header and sits lower. Set at plan time (`yieldMotionHeadersToHeadline`):
   * the preview is rendered before the headline is laid over it.
   */
  suppressTopHeader?: boolean;
  /** The card starts or ends inside a phrase, so its picture stands under the captions without words of its own. */
  captionsSpeak?: boolean;
  /** Ms from the card's start at which that headline is gone. Until then a number card keeps its words back. */
  titleUntilMs?: number;
  /** Frozen published copy at apply time; compare per field to preserve later edits. */
  catalogSample?: MotionSceneProps;
};

export type MotionThemeCatalogEntry = {
  id: MotionThemeId;
  thaiLabel: string;
  englishLabel: string;
  description: string;
};

export const MOTION_THEMES: readonly MotionThemeCatalogEntry[] = [
  {
    id: "doodle-explainer",
    thaiLabel: "การ์ตูนหัวขาวเดินเรื่อง (Doodle Explainer)",
    englishLabel: "Doodle Stickman Explainer",
    description: "ฉากวาดเส้นการ์ตูนหัวขาว ผ้าพันคอสีแบรนด์ ป้ายหัวข้อ และอินโฟกราฟิกขยับตามจังหวะพูด",
  },
  {
    id: "cue-step-board",
    thaiLabel: "กระดานสเต็ปมืด + ไฮไลต์นีออน (Cue Step Board)",
    englishLabel: "Cue Dark Step Board",
    description: "กระดานเอียงโทนเข้ม ป้าย STEP 1..N เช็กลิสต์ กราฟคลื่นเสียง และกล่องคอมเมนต์ CTA",
  },
  {
    id: "hyperframe-kinetic",
    thaiLabel: "กราฟิกตัวเลขและโฟลว์ความเร็วสูง (HyperFrames Kinetic)",
    englishLabel: "HyperFrames Kinetic Canvas",
    description: "โมชันกราฟิก 60fps เน้นตัวเลขสถิติขนาดใหญ่และแผนผังโฟลว์เรืองแสงตามสี Brand CI",
  },
  {
    id: "paper-cutout-doc",
    thaiLabel: "ตัดแปะหนังสือพิมพ์ & ไฮไลต์สารคดี (Paper Cutout Doc)",
    englishLabel: "Newspaper & Documentary Cutout",
    description: "ฉากกระดาษหนังสือพิมพ์ฉีกแปะ ปากกาเน้นข้อความปาดสด แฟ้มหลักฐาน และตราประทับสไตล์สารคดี Vox/Johnny Harris",
  },
  {
    id: "social-chat-sim",
    thaiLabel: "แชตเด้ง & แจ้งเตือนโซเชียล (Social Chat & Notification)",
    englishLabel: "Social Chat & Notification Simulator",
    description: "หน้าจอแชตเด้งทีละบับเบิล จุดกำลังพิมพ์ แจ้งเตือนยอดเข้า และกล่องตอบคอมเมนต์ไวรัล",
  },
  {
    id: "apple-bento-glass",
    thaiLabel: "การ์ดกระจก Apple Bento & ตัวเลขวิ่ง (Apple Bento Glass)",
    englishLabel: "Apple Keynote Bento Glassmorphism",
    description: "การ์ดกระจกใสขอบเรืองแสงสไตล์ Apple Keynote ตัวเลขวิ่งขึ้นอัตโนมัติ และตารางเทียบสเปกพรีเมียม",
  },
] as const;

export type MotionTemplateCatalogEntry = {
  id: MotionTemplateId;
  themeId: MotionThemeId;
  archetypeId: MotionArchetypeId;
  archetype?: MotionArchetypeId;
  thaiLabel: string;
  description: string;
  defaultBackgroundVariant: "sky-desert" | "cream-dots" | "dark-grid";
  defaultProps: Required<Pick<MotionSceneProps, "headerText" | "title">> & MotionSceneProps;
};

export const DEFAULT_THEME_BRAND_CI: Record<MotionThemeId, MotionBrandCi> = {
  "doodle-explainer": {
    primaryColor: "#EF4444",
    accentColor: "#FACC15",
    backgroundColor: "#FDF8EC",
    fontFamily: "Kanit",
  },
  "cue-step-board": {
    primaryColor: "#A3E635",
    accentColor: "#FACC15",
    backgroundColor: "#0F172A",
    fontFamily: "Kanit",
  },
  "hyperframe-kinetic": {
    primaryColor: "#38BDF8",
    accentColor: "#F43F5E",
    backgroundColor: "#090D16",
    fontFamily: "Kanit",
  },
  "paper-cutout-doc": {
    primaryColor: "#DC2626",
    accentColor: "#FDE047",
    backgroundColor: "#F6F1E3",
    fontFamily: "Kanit",
  },
  "social-chat-sim": {
    primaryColor: "#10B981",
    accentColor: "#38BDF8",
    backgroundColor: "#0B1120",
    fontFamily: "Kanit",
  },
  "apple-bento-glass": {
    primaryColor: "#8B5CF6",
    accentColor: "#38BDF8",
    backgroundColor: "#070913",
    fontFamily: "Kanit",
  },
};

export const MOTION_NEW_THEME_IDS = [
  "paper-cutout-doc",
  "social-chat-sim",
  "apple-bento-glass",
] as const satisfies readonly MotionThemeId[];

export const MOTION_FEATURED_THEME_IDS = [
  "paper-cutout-doc",
  "social-chat-sim",
  "apple-bento-glass",
  "doodle-explainer",
] as const satisfies readonly MotionThemeId[];

const NEW_MOTION_THEME_SET = new Set<string>(MOTION_NEW_THEME_IDS);

export function isNewMotionTheme(id: unknown): boolean {
  return typeof id === "string" && NEW_MOTION_THEME_SET.has(id);
}

export type FeaturedMotionThemeEntry = MotionThemeCatalogEntry & {
  shortLabel: string;
  tagline: string;
  isNew: boolean;
  palette: readonly [string, string, string];
};

const FEATURED_MOTION_THEME_COPY: Record<
  (typeof MOTION_FEATURED_THEME_IDS)[number],
  { shortLabel: string; tagline: string }
> = {
  "paper-cutout-doc": {
    shortLabel: "Paper Cutout",
    tagline: "ตัดแปะสารคดี + ไฮไลต์สด",
  },
  "social-chat-sim": {
    shortLabel: "Social Chat",
    tagline: "แชตเด้ง + แจ้งเตือนไวรัล",
  },
  "apple-bento-glass": {
    shortLabel: "Apple Bento",
    tagline: "การ์ดกระจก + ตัวเลขวิ่ง",
  },
  "doodle-explainer": {
    shortLabel: "Doodle Explainer",
    tagline: "การ์ตูนหัวขาวเดินเรื่อง",
  },
};

export function featuredMotionThemes(): readonly FeaturedMotionThemeEntry[] {
  return MOTION_FEATURED_THEME_IDS.map((id) => {
    const base = MOTION_THEMES.find((theme) => theme.id === id);
    if (!base) {
      throw new Error(`Missing featured motion theme in MOTION_THEMES: ${id}`);
    }
    const brand = DEFAULT_THEME_BRAND_CI[id];
    const copy = FEATURED_MOTION_THEME_COPY[id];
    return {
      ...base,
      shortLabel: copy.shortLabel,
      tagline: copy.tagline,
      isNew: isNewMotionTheme(id),
      palette: [brand.backgroundColor, brand.primaryColor, brand.accentColor] as const,
    };
  });
}

export const MOTION_TEMPLATE_CATALOG: readonly MotionTemplateCatalogEntry[] = [
  {
    id: "doodle.hook-character",
    themeId: "doodle-explainer",
    archetypeId: "hook-character",
    thaiLabel: "การ์ตูนเดินเรื่อง + นาฬิกา/คำถาม",
    description: "ตัวละครหัวขาวเดินบนพื้นทราย พร้อมนาฬิกาเด้งนับเวลาและเครื่องหมายคำถาม",
    defaultBackgroundVariant: "sky-desert",
    defaultProps: {
      headerText: "ทำไมคนดูจนจบ?",
      title: "10 นาที",
      subtitle: "คนดูตามตัวละครที่เดินเรื่อง",
      badgeText: "?",
      backgroundVariant: "sky-desert",
    },
  },
  {
    id: "doodle.three-cards-progression",
    themeId: "doodle-explainer",
    archetypeId: "three-cards-progression",
    thaiLabel: "การ์ด 3 ช่วง (ไฟค่อยๆ หมด)",
    description: "การ์ด 3 ใบเรียงลำดับ ตอน 1, 2, 3 แสดงการเปรียบเทียบหรืออาการหมดไฟ",
    defaultBackgroundVariant: "cream-dots",
    defaultProps: {
      headerText: "ทำเองแล้วหมดไฟ?",
      title: "ทำเองทีละตอน",
      items: ["ตอน 1", "ตอน 2", "ตอน 3"],
      badgeText: "หมดไฟ",
      backgroundVariant: "cream-dots",
    },
  },
  {
    id: "doodle.chart-vs-reality",
    themeId: "doodle-explainer",
    archetypeId: "chart-vs-reality",
    thaiLabel: "กราฟกากบาท vs เช็กลิสต์ทำซ้ำ",
    description: "เปรียบเทียบกราฟที่ถูกกากบาททับ กับกล่องเช็กลิสต์ที่ติ๊กถูกทีละข้อ",
    defaultBackgroundVariant: "sky-desert",
    defaultProps: {
      headerText: "ผลงานจริง",
      title: "วิธีที่ทำซ้ำได้จริง",
      leftText: "สัญญายอดวิว",
      rightText: "ทำซ้ำทุกสัปดาห์",
      items: ["วางโครงเรื่อง", "คุมตัวละคร", "ซับตรงคำพูด", "ตรวจทุกเฟรม"],
      backgroundVariant: "sky-desert",
    },
  },
  {
    id: "doodle.step-checklist",
    themeId: "doodle-explainer",
    archetypeId: "step-checklist",
    thaiLabel: "หนังสือ/คู่มือ + เช็กลิสต์ 4 ข้อ",
    description: "ไอคอนหนังสือหรือคู่มือด้านซ้าย พร้อมรายการติ๊กถูกสีแดงทีละข้อตามจังหวะพูด",
    defaultBackgroundVariant: "cream-dots",
    defaultProps: {
      headerText: "E-book + Agent Skill",
      title: "Doodle Guide",
      items: ["วางซีรีส์", "ตัวละครประจำช่อง", "สูตร Hook", "โครงตอน 8-15 นาที"],
      backgroundVariant: "cream-dots",
    },
  },
  {
    id: "doodle.flow-diagram",
    themeId: "doodle-explainer",
    archetypeId: "flow-diagram",
    thaiLabel: "แผนผัง Flow ลูกศร 4 ขั้น",
    description: "วงกลมไอคอน 4 จุด พร้อมลูกศรโค้งวาดเชื่อมกันตามลำดับขั้นตอน",
    defaultBackgroundVariant: "cream-dots",
    defaultProps: {
      headerText: "ระบบทำงานยังไง?",
      title: "4 ขั้นตอนอัตโนมัติ",
      items: ["บท", "เสียง", "ฉาก", "คลิปยาว + Shorts"],
      backgroundVariant: "cream-dots",
    },
  },
  {
    id: "doodle.before-after-split",
    themeId: "doodle-explainer",
    archetypeId: "before-after-split",
    thaiLabel: "เปรียบเทียบ ซ้าย → ขวา",
    description: "จับคู่เปรียบเทียบแบบเดิม vs แบบใหม่ หรือคำอ่านซ้ายไปขวา",
    defaultBackgroundVariant: "cream-dots",
    defaultProps: {
      headerText: "เปรียบเทียบชัดๆ",
      title: "เปลี่ยนวิธีทำงาน",
      leftText: "ทำมือทั้งวัน",
      rightText: "ใช้เทมเพลตอัตโนมัติ",
      items: ["เขียนโค้ดเอง → เลือกเทมเพลต", "แก้ทีละเฟรม → ระบบซิงค์คำพูด"],
      backgroundVariant: "cream-dots",
    },
  },
  {
    id: "doodle.screen-showcase",
    themeId: "doodle-explainer",
    archetypeId: "screen-showcase",
    thaiLabel: "กรอบจอทีวี / โชว์ผลงาน",
    description: "กรอบจอภาพขนาดใหญ่ตรงกลาง พร้อมตัวละครยืนชี้และป้ายคำอธิบาย",
    defaultBackgroundVariant: "sky-desert",
    defaultProps: {
      headerText: "ดูเพลินเหมือนการ์ตูน",
      title: "วาดด้วยโค้ดทุกเฟรม",
      subtitle: "ดูบนจอทีวีและมือถือได้คมชัด",
      badgeText: "8:00+",
      backgroundVariant: "sky-desert",
    },
  },
  {
    id: "doodle.price-slash-cta",
    themeId: "doodle-explainer",
    archetypeId: "price-slash-cta",
    thaiLabel: "ป้ายลดราคา + ปุ่มสั่งซื้อ/คอมเมนต์",
    description: "ป้ายราคาสีเหลือง ขีดฆ่าราคาเดิม เด้งราคาพิเศษ พร้อมปุ่มกดสั่งซื้อ/คอมเมนต์",
    defaultBackgroundVariant: "cream-dots",
    defaultProps: {
      headerText: "ราคาพิเศษ",
      title: "สั่งซื้อ / คอมเมนต์",
      leftText: "990",
      rightText: "450.-",
      badgeText: "100 เล่มแรก",
      backgroundVariant: "cream-dots",
    },
  },
  {
    id: "cue.step-checklist",
    themeId: "cue-step-board",
    archetypeId: "step-checklist",
    thaiLabel: "บอร์ดขั้นตอนมืด + เช็กลิสต์นีออน",
    description: "การ์ดโค้ดโทนมืดพร้อมแถบ STEP ด้านบนและรายการติ๊กถูกสีเขียวนีออน (สไตล์คลิป Ref 2)",
    defaultBackgroundVariant: "dark-grid",
    defaultProps: {
      headerText: "STEP 1/9",
      title: "เรื่องที่คนอยากรู้คำตอบ",
      items: ["บ้านฉันจะจมไหม?", "เลขจากต้นทาง", "ตรวจข้อมูลจริง"],
      badgeText: "ไอเดีย",
      backgroundVariant: "dark-grid",
    },
  },
  {
    id: "cue.before-after-split",
    themeId: "cue-step-board",
    archetypeId: "before-after-split",
    thaiLabel: "บอร์ดจับคู่คำอ่าน / เปรียบเทียบ",
    description: "การ์ดจับคู่ซ้าย-ขวา พร้อมลูกศรสีเขียวนีออนชี้ทีละบรรทัด",
    defaultBackgroundVariant: "dark-grid",
    defaultProps: {
      headerText: "STEP 3/9",
      title: "ทำรายการคำอ่าน",
      items: ["ChatGPT → แชตจีพีที", "Claude → คลอด", "Gemini → เจมีไน"],
      badgeText: "คำอ่าน",
      backgroundVariant: "dark-grid",
    },
  },
  {
    id: "cue.chart-vs-reality",
    themeId: "cue-step-board",
    archetypeId: "chart-vs-reality",
    thaiLabel: "บอร์ดวัดระดับเสียง / กราฟคลื่น",
    description: "การ์ดแสดงตัวเลขสถิติขนาดใหญ่ พร้อมแถบ Progress Bar และคลื่นเสียง",
    defaultBackgroundVariant: "dark-grid",
    defaultProps: {
      headerText: "STEP 8/9",
      title: "เพลงเบากว่าเสียงพูด",
      leftText: "-15.4 LUFS",
      rightText: "เพลง -10 dB",
      items: ["เสียงพูดชัดสุด", "เอฟเฟกต์ลงตรงจังหวะ"],
      badgeText: "มิกซ์",
      backgroundVariant: "dark-grid",
    },
  },
  {
    id: "cue.price-slash-cta",
    themeId: "cue-step-board",
    archetypeId: "price-slash-cta",
    thaiLabel: "บอร์ดพิมพ์คอมเมนต์ CTA อัตโนมัติ",
    description: "การ์ดสีเขียวนีออนพร้อมช่องค้นหา/คอมเมนต์ที่พิมพ์ข้อความทีละตัวอักษร",
    defaultBackgroundVariant: "dark-grid",
    defaultProps: {
      headerText: "คอมเมนต์รับรายละเอียด",
      title: "พิมพ์คำว่า CUE ใต้คลิป",
      rightText: "cue",
      badgeText: "ส่งให้ในแชต",
      backgroundVariant: "dark-grid",
    },
  },
  {
    id: "hyperframe.kinetic-stat",
    themeId: "hyperframe-kinetic",
    archetypeId: "chart-vs-reality",
    thaiLabel: "HyperFrames Kinetic Stat Card",
    description: "การ์ดตัวเลขพุ่งขึ้นสไตล์โมเดิร์น HTML+GSAP พร้อมกราฟเรืองแสงตามสีแบรนด์",
    defaultBackgroundVariant: "dark-grid",
    defaultProps: {
      headerText: "KEY METRICS",
      title: "สรุปผลลัพธ์ชัดเจน",
      subtitle: "ไฮไลต์ข้อมูลสำคัญตามจังหวะเนื้อหา",
      items: ["ประเด็นหลักชัดเจน", "ข้อมูลเข้าใจง่าย", "นำไปใช้งานได้จริง"],
      badgeText: "INSIGHT",
      backgroundVariant: "dark-grid",
    },
  },
  {
    id: "hyperframe.flow-diagram",
    themeId: "hyperframe-kinetic",
    archetypeId: "flow-diagram",
    thaiLabel: "HyperFrames Timeline Flow",
    description: "แผนผังขั้นตอนโมเดิร์นเรียงการ์ดพร้อมเส้นแสงวิ่งเชื่อมตามจังหวะพูด",
    defaultBackgroundVariant: "dark-grid",
    defaultProps: {
      headerText: "PROCESS FLOW",
      title: "ลำดับขั้นตอนสำคัญ",
      items: ["เริ่มต้นวางแผน", "ลงมือทำตามระบบ", "ตรวจสอบคุณภาพ", "สรุปผลลัพธ์"],
      badgeText: "STEP FLOW",
      backgroundVariant: "dark-grid",
    },
  },
  {
    id: "paper.headline-highlighter",
    themeId: "paper-cutout-doc",
    archetypeId: "hook-character",
    thaiLabel: "ตัดแปะพาดหัวข่าว + ปากกาไฮไลต์ปาดสด",
    description: "พาดหัวข่าวหนังสือพิมพ์ฉีกแปะบนกระดาษคราฟต์ พร้อมปากกาเน้นข้อความปาดทับคำสำคัญแบบสารคดี",
    defaultBackgroundVariant: "cream-dots",
    defaultProps: {
      headerText: "SPECIAL REPORT · 2026",
      title: "ทำไม 90% ถึงพลาดจุดนี้",
      subtitle: "จากการวิเคราะห์คลิปสั้นกว่า 10,000 ชิ้นในตลาด",
      items: ["คนดูตัดสินใจใน 1.8 วินาทีแรก", "ภาพนิ่งซ้ำๆ ทำให้คนปัดทิ้งทันที", "Motion B-Roll ดึงสายตาได้นานกว่า 3.4 เท่า"],
      badgeText: "EXCLUSIVE",
      backgroundVariant: "cream-dots",
    },
  },
  {
    id: "paper.evidence-dossier",
    themeId: "paper-cutout-doc",
    archetypeId: "step-checklist",
    thaiLabel: "แฟ้มหลักฐานโพลารอยด์ + ด้ายแดงเชื่อมปม",
    description: "การ์ดภาพโพลารอยด์แปะเทปกาวและหมุดปัก พร้อมเส้นด้ายแดงลากเชื่อมหลักฐานทีละจุด",
    defaultBackgroundVariant: "cream-dots",
    defaultProps: {
      headerText: "CASE FILE #409",
      title: "3 หลักฐานที่พิสูจน์แล้ว",
      items: ["หลักฐานที่ 1: โครงสร้างเปิดคลิป", "หลักฐานที่ 2: จังหวะตัดภาพทุก 2.7 วิ", "หลักฐานที่ 3: ซับตรงคำพูด 100%"],
      leftText: "ก่อนปรับระบบ",
      rightText: "หลังใช้สูตรนี้",
      badgeText: "VERIFIED",
      backgroundVariant: "cream-dots",
    },
  },
  {
    id: "paper.quote-stamp",
    themeId: "paper-cutout-doc",
    archetypeId: "price-slash-cta",
    thaiLabel: "คอลัมน์สรุป + ตราประทับกระแทกเฟรม",
    description: "ใบตัดหนังสือพิมพ์สรุปประเด็นสำคัญ พร้อมตราประทับสีแดงกระแทกลงกระดาษในจังหวะปิดท้าย",
    defaultBackgroundVariant: "cream-dots",
    defaultProps: {
      headerText: "EDITORIAL VERDICT",
      title: "สรุปชัดใน 1 หน้ากระดาษ",
      subtitle: "ระบบที่ทำซ้ำได้ชนะการพึ่งดวงเสมอ",
      rightText: "CONFIRMED",
      badgeText: "MUST READ",
      backgroundVariant: "cream-dots",
    },
  },
  {
    id: "paper.chronicle-timeline",
    themeId: "paper-cutout-doc",
    archetypeId: "three-cards-progression",
    thaiLabel: "ไทม์ไลน์บันทึกประวัติศาสตร์ 3 จุดเปลี่ยน",
    description: "กระดาษบันทึกยุคเก่าไล่เส้นเวลา 3 เหตุการณ์สำคัญ พร้อมหมุดทองและไฮไลต์จังหวะเล่าเรื่อง",
    defaultBackgroundVariant: "cream-dots",
    defaultProps: {
      headerText: "HISTORICAL CHRONICLE",
      title: "3 จุดเปลี่ยนของเหตุการณ์",
      subtitle: "ไล่ลำดับเวลาจากต้นเหตุสู่บทสรุป",
      items: [
        "จุดเริ่มต้น: ชนวนเหตุสำคัญของยุค",
        "จุดพลิกผัน: การตัดสินใจเปลี่ยนเกม",
        "ผลลัพธ์: มรดกที่สืบต่อถึงปัจจุบัน",
      ],
      badgeText: "TIMELINE",
      backgroundVariant: "cream-dots",
    },
  },
  {
    id: "chat.dm-conversation",
    themeId: "social-chat-sim",
    archetypeId: "hook-character",
    thaiLabel: "แชต DM เด้งทีละบับเบิล + จุดกำลังพิมพ์",
    description: "หน้าจอแชตโซเชียลเด้งข้อความถาม-ตอบตามจังหวะพูด พร้อมจุดกำลังพิมพ์และอิโมจิรีแอ็กชัน",
    defaultBackgroundVariant: "dark-grid",
    defaultProps: {
      headerText: "VERIFIED CHAT",
      title: "คำถามที่พบบ่อย",
      subtitle: "ตอบกลับทันที · Online",
      items: [
        "เริ่มต้นจากจุดไหนดีที่สุดครับ?",
        "โฟกัสจุดที่สร้างผลลัพธ์ชัดที่สุดก่อนเลยครับ!",
        "ทำตามขั้นตอนนี้เห็นความต่างทันที 🔥",
      ],
      badgeText: "ACTIVE NOW",
      backgroundVariant: "dark-grid",
    },
  },
  {
    id: "chat.notification-stack",
    themeId: "social-chat-sim",
    archetypeId: "three-cards-progression",
    thaiLabel: "แจ้งเตือนยอดเข้า & รีวิวเด้งซ้อนหน้าจอ",
    description: "การ์ดแจ้งเตือน iOS / Social Pop-up เด้งซ้อนกันพร้อมป้ายตัวเลขและสถานะยืนยัน",
    defaultBackgroundVariant: "dark-grid",
    defaultProps: {
      headerText: "LIVE NOTIFICATIONS",
      title: "+12,450 วิวใน 1 ชั่วโมง",
      items: [
        "มีผู้ติดตามใหม่ +340 คนจากคลิปเมื่อกี้",
        "ลูกค้าคอมเมนต์ขอรายละเอียด 48 รายการ",
        "ระบบส่งลิงก์อัตโนมัติใน DM สำเร็จ 100%",
      ],
      badgeText: "NEW ALERT",
      backgroundVariant: "dark-grid",
    },
  },
  {
    id: "chat.viral-comment-reply",
    themeId: "social-chat-sim",
    archetypeId: "price-slash-cta",
    thaiLabel: "กล่องปักหมุดคอมเมนต์ + ปุ่มทักแชต",
    description: "การ์ดปักหมุดคอมเมนต์ยอดฮิตจากผู้ชม พร้อมกรอบตอบกลับของครีเอเตอร์และปุ่ม CTA",
    defaultBackgroundVariant: "dark-grid",
    defaultProps: {
      headerText: "PINNED COMMENT",
      title: "พิมพ์คำว่า MEW ใต้คลิปนี้ได้เลย",
      leftText: "ขอทราบวิธีตั้งค่าหน่อยครับ",
      rightText: "MEW",
      badgeText: "ส่งให้ทางแชต",
      backgroundVariant: "dark-grid",
    },
  },
  {
    id: "bento.glass-metrics",
    themeId: "apple-bento-glass",
    archetypeId: "chart-vs-reality",
    thaiLabel: "Apple Bento Glass + ตัวเลขวิ่ง 60fps",
    description: "การ์ดกระจกใสขอบเรืองแสงสไตล์ Apple Keynote พร้อมตัวเลขสถิติวิ่งขึ้นและกราฟเส้นเรืองแสง",
    defaultBackgroundVariant: "dark-grid",
    defaultProps: {
      headerText: "PERFORMANCE ENGINE",
      title: "3.8x",
      subtitle: "Retention สูงขึ้นด้วยกราฟิกระดับ Keynote",
      leftText: "60 FPS",
      rightText: "100% CI",
      items: ["ซิงค์สีแบรนด์อัตโนมัติ", "เรนเดอร์คมชัดระดับ 1080p", "0 เครดิตค่าภาพสต็อก"],
      badgeText: "PRO GRADE",
      backgroundVariant: "dark-grid",
    },
  },
  {
    id: "bento.feature-matrix",
    themeId: "apple-bento-glass",
    archetypeId: "step-checklist",
    thaiLabel: "Apple Bento Grid 4 ช่องสรุปฟีเจอร์",
    description: "ตาราง Bento Grid กระจกใส 4 ช่อง ไฮไลต์ทีละบล็อกตามจังหวะพูดอย่างลื่นไหล",
    defaultBackgroundVariant: "dark-grid",
    defaultProps: {
      headerText: "ARCHITECTURE",
      title: "ครบทุกองค์ประกอบในเฟรมเดียว",
      items: ["เสียงพากย์ธรรมชาติ", "ซับไตเติลแม่นยำ", "Motion B-Roll คุมโทน", "เพลงพร้อม Ducking"],
      badgeText: "ALL-IN-ONE",
      backgroundVariant: "dark-grid",
    },
  },
  {
    id: "bento.pricing-verdict",
    themeId: "apple-bento-glass",
    archetypeId: "before-after-split",
    thaiLabel: "การ์ดกระจกเทียบความคุ้มค่า Old vs New",
    description: "เทียบวิธีแบบเดิมกับการใช้ระบบอัตโนมัติบนการ์ดกระจก Frosted Glass พร้อมป้ายสรุป",
    defaultBackgroundVariant: "dark-grid",
    defaultProps: {
      headerText: "SMART UPGRADE",
      title: "ยกระดับงานโปรดักชันทันที",
      leftText: "ตัดเอง 4 ชั่วโมง/คลิป",
      rightText: "เสร็จใน 3 นาที",
      items: ["ไม่ต้องหาฟุตเทจเอง", "ไม่ต้องคีย์เฟรมทีละจุด", "พร้อมโพสต์ทุกแพลตฟอร์ม"],
      badgeText: "RECOMMENDED",
      backgroundVariant: "dark-grid",
    },
  },
  {
    id: "bento.era-versus-card",
    themeId: "apple-bento-glass",
    archetypeId: "before-after-split",
    thaiLabel: "การ์ดเทียบ 2 ยุค / 2 ขั้วอำนาจ (Era Split)",
    description: "การ์ดกระจกเข้มเทียบข้อมูล 2 ฝั่ง อดีต vs ปัจจุบัน หรือ 2 อาณาจักร พร้อมป้ายสรุปจุดชี้ขาด",
    defaultBackgroundVariant: "dark-grid",
    defaultProps: {
      headerText: "ERA COMPARISON",
      title: "ความต่างที่เปลี่ยนประวัติศาสตร์",
      leftText: "ยุคอดีต",
      rightText: "ยุคปัจจุบัน",
      items: [
        "โครงสร้างอำนาจและการจัดการ",
        "เทคโนโลยีและอาวุธที่ใช้จริง",
        "บทเรียนสำคัญที่ยังส่งผลวันนี้",
      ],
      badgeText: "ERA VS ERA",
      backgroundVariant: "dark-grid",
    },
  },
] as const;

export const MOTION_TEMPLATES: readonly (MotionTemplateCatalogEntry & { archetype: MotionArchetypeId })[] =
  MOTION_TEMPLATE_CATALOG.map((entry) => ({
    ...entry,
    archetype: entry.archetypeId,
  }));

const CATALOG_BY_ID = new Map<MotionTemplateId, MotionTemplateCatalogEntry & { archetype: MotionArchetypeId }>(
  MOTION_TEMPLATES.map((entry) => [entry.id, entry]),
);

export function isMotionThemeId(value: unknown): value is MotionThemeId {
  return typeof value === "string" && (MOTION_THEME_IDS as readonly string[]).includes(value);
}

export function isMotionMascotId(value: unknown): value is MotionMascotId {
  return typeof value === "string" && (MOTION_MASCOT_IDS as readonly string[]).includes(value);
}

export function isMotionTemplateId(value: unknown): value is MotionTemplateId {
  return typeof value === "string" && (MOTION_TEMPLATE_IDS as readonly string[]).includes(value);
}

export function motionTemplateEntry(id: MotionTemplateId): MotionTemplateCatalogEntry & { archetype: MotionArchetypeId } {
  const found = CATALOG_BY_ID.get(id);
  if (!found) {
    throw new Error(`Unknown MotionTemplateId: ${id}`);
  }
  return found;
}

export function motionTemplate(id: unknown): (MotionTemplateCatalogEntry & { archetype: MotionArchetypeId }) | null {
  if (!isMotionTemplateId(id)) return null;
  return CATALOG_BY_ID.get(id) ?? null;
}

export function motionTemplatesForTheme(
  themeId?: MotionThemeId,
): readonly (MotionTemplateCatalogEntry & { archetype: MotionArchetypeId })[] {
  if (!themeId) return MOTION_TEMPLATES;
  return MOTION_TEMPLATES.filter((entry) => entry.themeId === themeId);
}

export function toMotionBrollUri(templateId: MotionTemplateId): string {
  return `${MOTION_URI_PREFIX}${templateId}`;
}

export const buildMotionBrollUri = toMotionBrollUri;

export function isMotionBrollUri(src: unknown): src is `motion://${MotionTemplateId}` {
  if (typeof src !== "string" || !src.startsWith(MOTION_URI_PREFIX)) return false;
  const id = src.slice(MOTION_URI_PREFIX.length).trim();
  return isMotionTemplateId(id);
}

export function parseMotionTemplateIdFromUri(src: unknown): MotionTemplateId | null {
  if (typeof src !== "string" || !src.startsWith(MOTION_URI_PREFIX)) return null;
  const id = src.slice(MOTION_URI_PREFIX.length).trim();
  return isMotionTemplateId(id) ? id : null;
}

function cleanShortString(value: unknown, maxLen: number): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim().slice(0, maxLen);
  return trimmed.length > 0 ? trimmed : undefined;
}

function cleanStringArray(value: unknown, maxItems = 6, maxLen = 80): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const out: string[] = [];
  for (const item of value) {
    const cleaned = cleanShortString(item, maxLen);
    if (cleaned) out.push(cleaned);
    if (out.length >= maxItems) break;
  }
  return out.length > 0 ? out : undefined;
}

/** `text` within `max` characters, cut after a whole word and never inside a value and its unit. */
function cutAtWord(text: string, max: number): string {
  const full = text.trim();
  if (full.length <= max) return full;
  const room = max - 1;
  const phrase = motionTextBoundaries(full).filter(edge => edge <= room).at(-1) ?? 0;
  const values = motionQuantities(full).map(q => [q.index!, q.index! + q[0].length]);
  const word = phrase >= room * .7 ? phrase : Math.max(phrase, ...[...new Intl.Segmenter("th", { granularity: "word" }).segment(full)]
    .map(part => part.index).filter(edge => edge <= room && !values.some(([from, to]) => edge > from && edge < to)));
  return `${full.slice(0, word || room).replace(/[\s,;:·•\-–—(]+$/u, "")}…`;
}

const COPY_LIMITS = { headerText: 64, title: 80, subtitle: 140, leftText: 64, rightText: 64, badgeText: 40 } as const;

/** New card copy, fitted to the lengths a stored card keeps, so storing it cuts no word in half. */
export function fitCardCopy<T extends Partial<MotionSceneProps>>(copy: T): T {
  if (isFirstLookText()) return copy;
  const out: Partial<MotionSceneProps> = { ...copy };
  for (const key of Object.keys(COPY_LIMITS) as (keyof typeof COPY_LIMITS)[]) {
    if (typeof out[key] === "string") out[key] = cutAtWord(out[key], COPY_LIMITS[key]);
  }
  if (Array.isArray(out.items)) out.items = out.items.map(item => typeof item === "string" ? cutAtWord(item, 80) : item);
  return out as T;
}

const HEX_COLOR_RE = /^#[0-9A-Fa-f]{6}$/;

export function normalizeMotionBrandCi(
  raw: unknown,
  themeId: MotionThemeId = "doodle-explainer",
): MotionBrandCi {
  const defaults = DEFAULT_THEME_BRAND_CI[themeId];
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { ...defaults };
  const obj = raw as Record<string, unknown>;
  const primaryColor = typeof obj.primaryColor === "string" && HEX_COLOR_RE.test(obj.primaryColor.trim())
    ? obj.primaryColor.trim()
    : defaults.primaryColor;
  const accentColor = typeof obj.accentColor === "string" && HEX_COLOR_RE.test(obj.accentColor.trim())
    ? obj.accentColor.trim()
    : defaults.accentColor;
  const backgroundColor = typeof obj.backgroundColor === "string" && HEX_COLOR_RE.test(obj.backgroundColor.trim())
    ? obj.backgroundColor.trim()
    : defaults.backgroundColor;
  const fontFamily = cleanShortString(obj.fontFamily, 60) ?? defaults.fontFamily;
  const direction = DIRECTIONS.find(value => value === obj.direction);
  return {
    primaryColor, accentColor, backgroundColor, fontFamily, ...(direction ? { direction } : {}),
    ...(obj.study === "shop" || obj.study === "expert" ? { study: obj.study } : {}),
    ...(direction && obj.narrative === true ? { narrative: true as const } : {}),
    ...(direction && obj.followFootage === true ? {
      followFootage: true as const,
      ...(validFootage(obj.footage) ? { footage: obj.footage } : {}),
    } : {}),
  };
}

/** Derive MotionBrandCi automatically from a Brand Profile / StylePack palette & font. */
export function resolveMotionBrandCiFromPalette(input: {
  themeId: MotionThemeId;
  palette?: readonly string[] | null;
  fontFamily?: string | null;
  accentColor?: string | null;
 }): MotionBrandCi {
  const defaults = DEFAULT_THEME_BRAND_CI[input.themeId];
  const validColors = (input.palette ?? []).filter(
    (c): c is string => typeof c === "string" && HEX_COLOR_RE.test(c.trim()),
  );
  // For light paper themes (doodle-explainer, paper-cutout-doc), palette[1] is the vivid primary accent and defaults.backgroundColor is warm paper
  if (input.themeId === "doodle-explainer" || input.themeId === "paper-cutout-doc") {
    return {
      primaryColor: validColors[1] ?? validColors[0] ?? defaults.primaryColor,
      accentColor: (input.accentColor && HEX_COLOR_RE.test(input.accentColor) ? input.accentColor : null) ?? defaults.accentColor,
      backgroundColor: defaults.backgroundColor,
      fontFamily: cleanShortString(input.fontFamily, 60) ?? defaults.fontFamily,
    };
  }
  return {
    primaryColor: validColors[1] ?? defaults.primaryColor,
    accentColor: (input.accentColor && HEX_COLOR_RE.test(input.accentColor) ? input.accentColor : null) ?? validColors[2] ?? defaults.accentColor,
    backgroundColor: validColors[0] ?? defaults.backgroundColor,
    fontFamily: cleanShortString(input.fontFamily, 60) ?? defaults.fontFamily,
  };
}

export function normalizeMotionSceneProps(
  raw: unknown,
  templateId: MotionTemplateId,
): MotionSceneProps {
  const entry = motionTemplateEntry(templateId);
  const defaults = entry.defaultProps;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ...defaults };
  }
  const obj = raw as Record<string, unknown>;
  const nested =
    obj.props && typeof obj.props === "object" && !Array.isArray(obj.props)
      ? (obj.props as Record<string, unknown>)
      : null;
  const pick = (key: string) => (nested && nested[key] !== undefined ? nested[key] : obj[key]);

  // A card written from the script never borrows the catalog's sample text: what the
  // script did not say stays empty. Only a catalog preview falls back to the samples.
  const fromScript = pick("copySource") === "script";
  const sample: Partial<MotionSceneProps> = fromScript ? {} : defaults;

  const headerText = cleanShortString(pick("headerText"), 64) ?? sample.headerText;
  const title = cleanShortString(pick("title"), 80) ?? sample.title;
  const subtitle = cleanShortString(pick("subtitle"), 140) ?? sample.subtitle;
  const items = cleanStringArray(pick("items"), 6, 80) ?? sample.items;
  const leftText = cleanShortString(pick("leftText"), 64) ?? sample.leftText;
  const rightText = cleanShortString(pick("rightText"), 64) ?? sample.rightText;
  const badgeText = cleanShortString(pick("badgeText"), 40) ?? sample.badgeText;
  const stackLabels = cleanStringArray(pick("stackLabels"), 10, 28) ?? sample.stackLabels;
  const boardStyleRaw = pick("boardStyle");
  const boardStyle = CUE_BOARD_STYLES.includes(boardStyleRaw as CueBoardStyle)
    ? (boardStyleRaw as CueBoardStyle)
    : defaults.boardStyle;
  const codeLines = cleanStringArray(pick("codeLines"), 8, 80) ?? sample.codeLines;
  const bgRaw = pick("backgroundVariant");
  const backgroundVariant =
    bgRaw === "sky-desert" || bgRaw === "cream-dots" || bgRaw === "dark-grid"
      ? bgRaw
      : entry.defaultBackgroundVariant;
  const mascotRaw = pick("mascot");
  const mascot = isMotionMascotId(mascotRaw) ? mascotRaw : defaults.mascot;
  const hyperframeCode = cleanShortString(pick("hyperframeCode"), 4000);
  const spokenTimes = (key: string, max: number) => {
    const raw = pick(key);
    return fromScript && Array.isArray(raw) && raw.length > 0 && raw.length <= max
      && raw.every(ms => typeof ms === "number" && Number.isFinite(ms) && ms >= 0)
      ? raw.map(ms => Math.round(ms)) : undefined;
  };
  const revealAtMs = spokenTimes("revealAtMs", 9);
  const statementAtMs = revealAtMs && spokenTimes("statementAtMs", 2);
  const stepRaw = pick("stepOffset");
  const stepOffset = fromScript && typeof stepRaw === "number" && Number.isInteger(stepRaw) && stepRaw > 0 && stepRaw < 100
    ? stepRaw : undefined;
  const listRaw = pick("listStyle");
  const listStyle = fromScript && (listRaw === "steps" || listRaw === "lines") ? listRaw : undefined;
  const marksRaw = pick("rowMarks");
  const rowMarks = fromScript && Array.isArray(marksRaw) && marksRaw.length === items?.length
    && marksRaw.every((mark): mark is string => typeof mark === "string" && /^(?:check|note|left|right|[1-9]\d?)?$/u.test(mark)) ? marksRaw : undefined;

  return {
    ...(headerText ? { headerText } : {}),
    ...(title ? { title } : {}),
    ...(subtitle ? { subtitle } : {}),
    ...(items ? { items } : {}),
    ...(leftText ? { leftText } : {}),
    ...(rightText ? { rightText } : {}),
    ...(badgeText ? { badgeText } : {}),
    ...(stackLabels ? { stackLabels } : {}),
    ...(boardStyle ? { boardStyle } : {}),
    ...(codeLines ? { codeLines } : {}),
    backgroundVariant,
    ...(mascot ? { mascot } : {}),
    ...(hyperframeCode ? { hyperframeCode } : {}),
    ...(revealAtMs ? { revealAtMs } : {}),
    ...(statementAtMs?.length === 2 ? { statementAtMs } : {}),
    ...(stepOffset ? { stepOffset } : {}),
    ...(listStyle ? { listStyle } : {}),
    ...(rowMarks ? { rowMarks: [...rowMarks] } : {}),
    ...(listStyle && pick("captionBelow") === true ? { captionBelow: true } : {}),
    ...(fromScript ? { copySource: "script" as const } : {}),
  };
}

const MOTION_COPY_FIELDS = [
  "headerText",
  "title",
  "subtitle",
  "items",
  "leftText",
  "rightText",
  "badgeText",
  "stackLabels",
  "codeLines",
] as const;

/**
 * True when a card still carries the catalog's sample text untouched — the state of a
 * Style Community insert the customer picked but never edited. Such a card is rewritten
 * from the script at render; a card the customer typed into is left alone.
 */
export function motionCopyIsCatalogSample(config: MotionTemplateConfig): boolean {
  if (config.copySource === "script" || config.props?.copySource === "script") return false;
  const shown = normalizeMotionSceneProps(config, config.templateId);
  const sample = normalizeMotionSceneProps(
    config.catalogSample ?? motionTemplateEntry(config.templateId).defaultProps,
    config.templateId,
  );
  return MOTION_COPY_FIELDS.every(
    (field) => JSON.stringify(shown[field] ?? null) === JSON.stringify(sample[field] ?? null),
  );
}

/** Freeze the published example before the editor can change individual fields. */
export function markMotionCatalogSample(config: MotionTemplateConfig): MotionTemplateConfig {
  return { ...config, catalogSample: normalizeMotionSceneProps(config, config.templateId) };
}

/** Replace untouched example fields while retaining every authored field and visual setting. */
export function fillMotionCatalogCopy(config: MotionTemplateConfig, planned: MotionTemplateConfig): MotionTemplateConfig {
  if (config.copySource === "script" || config.props?.copySource === "script") return config;
  const shown = normalizeMotionSceneProps(config, config.templateId);
  const sample = normalizeMotionSceneProps(config.catalogSample ?? motionTemplateEntry(config.templateId).defaultProps, config.templateId);
  const props = { ...shown, copySource: "script" as const };
  for (const field of MOTION_COPY_FIELDS) {
    if (JSON.stringify(shown[field] ?? null) === JSON.stringify(sample[field] ?? null)) {
      // Assignment through a record keeps the union of string and string-array fields intact.
      (props as Record<string, unknown>)[field] = planned.props?.[field];
    }
  }
  if (planned.props?.stepOffset && props.items === planned.props.items) props.stepOffset = planned.props.stepOffset;
  if (planned.props?.rowMarks && props.items === planned.props.items) props.rowMarks = planned.props.rowMarks;
  return { ...config, ...props, props };
}

/**
 * The layout label a template may keep on a script-written card: its sample header when
 * that is a plain Latin caption ("KEY METRICS"), with any number or year cut off
 * ("CASE FILE #409" → "CASE FILE"). A sample header that is a sentence gives nothing.
 */
function layoutLabelFromSampleHeader(header: string | undefined): string | undefined {
  const label = (header ?? "").replace(/\s*[·#]\s*#?\d.*$/u, "").trim();
  return /^[A-Z][A-Z &-]*$/.test(label) ? label : undefined;
}

export function normalizeMotionTemplateConfig(
  raw: unknown,
  fallbackTemplateId?: MotionTemplateId,
): MotionTemplateConfig | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    if (!fallbackTemplateId) return null;
    const entry = motionTemplateEntry(fallbackTemplateId);
    const props = normalizeMotionSceneProps(entry.defaultProps, entry.id);
    return {
      templateId: entry.id,
      themeId: entry.themeId,
      archetypeId: entry.archetypeId,
      brandCi: DEFAULT_THEME_BRAND_CI[entry.themeId],
      props,
      ...props,
    };
  }
  const obj = raw as Record<string, unknown>;
  const templateId = isMotionTemplateId(obj.templateId)
    ? obj.templateId
    : fallbackTemplateId;
  if (!templateId) return null;
  const entry = motionTemplateEntry(templateId);
  const themeId = isMotionThemeId(obj.themeId) ? obj.themeId : entry.themeId;
  const props = normalizeMotionSceneProps(obj, entry.id);
  return {
    templateId: entry.id,
    themeId,
    archetypeId: entry.archetypeId,
    brandCi: normalizeMotionBrandCi(obj.brandCi, themeId),
    props,
    ...props,
    ...(obj.suppressTopHeader === true ? { suppressTopHeader: true } : {}),
    ...(obj.captionsSpeak === true ? { captionsSpeak: true } : {}),
    ...(obj.suppressTopHeader === true && Number.isFinite(obj.titleUntilMs) && Number(obj.titleUntilMs) > 0
      ? { titleUntilMs: Math.round(Number(obj.titleUntilMs)) } : {}),
    ...(obj.catalogSample && typeof obj.catalogSample === "object"
      ? { catalogSample: normalizeMotionSceneProps(obj.catalogSample, entry.id) } : {}),
  };
}

/**
 * Tells every motion card that starts while the headline is on screen to give up its
 * own top header — the headline is the header.
 *
 * The headline is laid over the finished preview at export, so the preview render never
 * sees it and cannot make room on its own; without this the card's header and title sit
 * exactly where the headline lands. Segments that are not motion cards, and cards that
 * start after the headline has left, are returned untouched.
 */
export function yieldMotionHeadersToHeadline<T extends Record<string, unknown>>(
  bgVideos: readonly T[],
  headlineEndMs: number,
): T[] {
  if (!(headlineEndMs > 0)) return [...bgVideos];
  return bgVideos.map((segment) => {
    if (segment.brollEnabled === false) return segment;
    if (!segment.motionTemplate && !isMotionBrollUri(segment.src)) return segment;
    const startMs = Math.round((Number(segment.start) || 0) * 1000);
    if (startMs >= headlineEndMs) return segment;
    const config = normalizeMotionTemplateConfig(
      segment.motionTemplate,
      parseMotionTemplateIdFromUri(segment.src) ?? undefined,
    );
    if (!config) return segment;
    return { ...segment, motionTemplate: { ...config, suppressTopHeader: true, titleUntilMs: headlineEndMs - startMs } };
  });
}

const DANGLING_TAIL_RE = /(?:\s*[+·•,&/-]|\s+(?:ให้|ที่|ใน|ด้วย|แบบ|จาก|ไป|มา|และ|หรือ|แต่|ว่า|ของ)|(?<=[\u0E00-\u0E7F]{5})(?:ที่|ซึ่ง|เพื่อ))$/u;

/**
 * Generated titles use a soft length budget: prefer authored breath groups, and
 * keep the first complete group when it exceeds the budget. A dictionary word
 * boundary is not necessarily a complete Thai phrase (or even a compound).
 * The painter measures and wraps the result; never shorten the source in place.
 */
export function trimPhraseAtWordBoundary(raw: string, maxBaseGraphemes: number): string {
  const cleaned = raw
    .replace(/[\u2060\u200B\uFEFF]/gu, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return "";
  const budget = Math.max(4, Math.round(maxBaseGraphemes));
  if (baseGraphemeCount(cleaned) <= budget) return cleaned;

  // A title budget cannot delete a value, range endpoint or its unit.
  if (motionQuantities(cleaned).length) return cleaned;
  const edges = [...motionTextBoundaries(cleaned, true), cleaned.length];
  let best = "";
  for (const edge of edges) {
    const candidate = cleaned.slice(0, edge).trim();
    if (!candidate) continue;
    if (baseGraphemeCount(candidate) <= budget) best = candidate;
    else return best || candidate;
  }
  return best || cleaned;
}

function stripLeadingConjunction(s: string): string {
  return s
    .replace(/^(?:เพราะว่า|เพราะ|แต่ว่า|แต่|แทนที่จะ|เปลี่ยนจาก|จน|แล้ว|ส่วน|และ|หรือ|วันนี้ที่ช่อง|วันนี้|ทำไมช่องของ|ทำไม|ตั้งแต่|ทั้ง)\s*/u, "")
    .replace(DANGLING_TAIL_RE, "")
    .trim();
}

export function splitMeaningfulPhrases(text: string, maxItems = 4, maxItemChars = 26): string[] {
  const firstLook = isFirstLookText();
  const body = text
    .replace(firstLook ? /^(?:\d+[.)]\s*|ข้อ(?:ที่)?\s*(?:หนึ่ง|สอง|สาม|สี่|\d+)\s*)/u : /^(?:\d+[.)](?!\d)\s*|ข้อ(?:ที่)?\s*(?:หนึ่ง|สอง|สาม|สี่|\d+)\s*)/u, "")
    .trim();

  // 1. Explicit enumerations ("ทั้ง A B C และ D" / "ตั้งแต่ A B C ไปจนถึง D")
  const enumMatch = motionQuantities(body).length ? null : body.match(/(?:ทั้ง|ตั้งแต่)\s+(.+)/u);
  if (enumMatch?.[1]) {
    const parts = enumMatch[1]
      .split(/\s*(?:ไปจนถึง|จนถึง|รวมถึง|และ|หรือ|(?<![0-9๐-๙]),|·|•|\|)\s*|\s+/u)
      .map((s) => stripLeadingConjunction(s.trim()))
      .filter((s) => baseGraphemeCount(s) >= 3 && !/^(?:เอง|ครับ|ค่ะ|นะ|เลย|ได้)$/u.test(s));
    if (parts.length >= 2) {
      return parts.slice(0, maxItems).map((c) => trimPhraseAtWordBoundary(c, maxItemChars));
    }
  }

  // 2. Progressive episode / stage clauses ("ตอนแรก ... พอคลิปที่สอง ... คลิปที่สาม ...")
  const stageClauses = body
    .split(/(?=(?:ตอน(?:แรก|ที่\s*\S+|\s*\d+)|คลิป(?:แรก|ที่\s*\S+|\s*\d+)|ขั้น(?:แรก|ที่\s*\S+|\s*\d+)))/u)
    .map((s) => s.replace(/^พอ\s*/u, "").trim())
    .filter((s) => baseGraphemeCount(s) >= 4);
  if (stageClauses.length >= 2) {
    return stageClauses.slice(0, maxItems).map((c) => trimPhraseAtWordBoundary(c, maxItemChars));
  }

  // 3. Explicit discourse-conjunction clauses
  const explicitClauses = body
    .split(firstLook
      ? /(?<![0-9๐-๙]),|[\n·•|]+|(?:\s+(?:แต่|เพราะ|แทนที่จะ|ให้เหลือ(?:แค่)?|ไปจนถึง|จน|แล้ว|ส่วน|และ|หรือ)\s+)|(?:\s{2,})/u
      : /(?<![0-9๐-๙]),|[\n·•|]+|(?:\s+(?:แต่|เพราะ|แทนที่จะ|ให้เหลือ(?:แค่)?|ไปจนถึง|จน|แล้ว|ส่วน|และ|หรือ)\s+)/u)
    .map((s) => stripLeadingConjunction(s.trim()))
    .filter((s) => baseGraphemeCount(s) >= 3);
  if (explicitClauses.length >= 2) {
    return explicitClauses.slice(0, maxItems).map((c) => trimPhraseAtWordBoundary(c, maxItemChars));
  }

  // 4. Space-delimited natural breath groups (only when each group is a real phrase >= 4 base graphemes)
  const spaceParts = scriptBodyGroups(body)
    .map((s) => stripLeadingConjunction(s.trim()))
    .filter((s) => (baseGraphemeCount(s) >= 4 || !firstLook && motionQuantities(s).length > 0) && !/^\d+[.)]?$/u.test(s));
  if (spaceParts.length >= 2) {
    return spaceParts.slice(0, maxItems).map((c) => trimPhraseAtWordBoundary(c, maxItemChars));
  }
  return [];
}

const DEFAULT_CUE_STEP_STACK = [
  "ไอเดีย",
  "บท",
  "คำอ่าน",
  "VO",
  "ฉาก",
  "ซับ",
  "มิกซ์",
  "QA",
  "โพสต์",
] as const;

const ORDINAL_OPEN = /[\u0E00-\u0E7F](?<!วัน(?:จันทร์|อังคาร|พุธ|พฤหัส(?:บดี)?|ศุกร์|เสาร์|อาทิตย์)?)ที่\s*[0-9๐-๙]{1,2}$/u;

/** Lossless body groups: unlike visual keywords these retain speakers, scope and
 * conjunctions. Whitespace inside a quantity, or before its value, is not a row. */
export function scriptBodyGroups(text: string): string[] {
  const firstLook = isFirstLookText();
  const quantities = motionQuantities(text);
  const groups: string[] = [];
  let start = 0;
  for (const gap of text.matchAll(/\s+/gu)) {
    const end = gap.index!;
    const next = end + gap[0].length;
    const clause = text.slice(start, end);
    // Keep a unit with its number and the number with its subject. Preserve
    // the second half of "ทำไม 90% ถึง..." and the object of "พร้อม CTA".
    if (quantities.some(q => end >= q.index! && end < q.index! + q[0].length || next === q.index!)
      || !firstLook && (/(?:พร้อม|ภายใน|ระหว่าง|ตามด้วย|มาพร้อมกับ|ต้องใช้|ให้คะแนน|ด้วยคำว่า)$/u.test(clause)
        || (/^ทำไม/u.test(clause) && /^ถึง/u.test(text.slice(next)))
        // "เบาะแสที่ 1" says nothing without what it is.
        || ORDINAL_OPEN.test(clause) || ORDINAL_OPEN.test(`${clause} ${/^[0-9๐-๙]{0,2}(?=\s|$)/u.exec(text.slice(next))?.[0] ?? ""}`))) continue;
    if (clause.trim()) groups.push(clause.trim());
    start = next;
  }
  const last = text.slice(start).trim();
  if (last) groups.push(last);
  return groups;
}

export function scriptStepRows(text: string, groups: string[]): string[] {
  // Explicit step markers delimit whole actions, even when an action contains spaces.
  const steps = text.split(/\s+(?=(?:[0-9๐-๙]+[.)]|(?:ขั้น(?:ตอน)?|ข้อ)(?:แรก|(?:ที่)?\s*(?:หนึ่ง|สอง|สาม|สี่|ห้า|หก|[0-9๐-๙]+)))\s+)/u);
  if (steps.length > 1) return steps;

  // A standalone connector introduces the following action, never a step of its own.
  const rows: string[] = [];
  for (const group of groups) {
    if (rows.length && /^(?:และ|แล้ว|จากนั้น|ต่อด้วย|หรือ|จึง)$/u.test(rows[rows.length - 1])) {
      rows[rows.length - 1] += " " + group;
    } else {
      rows.push(group);
    }
  }
  return rows;
}

/**
 * Deterministic Script-to-Motion-Scene Planner:
 * Inspects each window's Thai/English spoken text, numbers, keywords, and position
 * (hook, body, CTA) to pick the best-fitting MotionTemplateId within the chosen theme
 * and synthesize non-redundant visual cues (never copy-pasting the full subtitle sentence).
 */
export function planMotionSceneForWindow(input: {
  themeId: MotionThemeId;
  windowIndex: number;
  totalWindows: number;
  beatOrdinal?: number;
  spokenText?: string;
  captionText?: string;
  clipTitle?: string;
  keyword?: string;
  brandCi?: Partial<MotionBrandCi>;
  mascot?: MotionMascotId;
  propsOverride?: Partial<MotionSceneProps>;
  /** A frozen clip style can constrain automatic choices. Explicit inserts still win. */
  allowedTemplateIds?: readonly MotionTemplateId[];
  /** Pins the template instead of letting the theme pick one — the text is still read from the window. */
  templateId?: MotionTemplateId;
}): MotionTemplateConfig {
  const { themeId, windowIndex, totalWindows } = input;
  const rotationIndex = typeof input.beatOrdinal === "number" ? input.beatOrdinal : windowIndex;
  const text = (input.spokenText ?? input.captionText ?? "").trim();
  const headerSource = (input.clipTitle ?? input.keyword ?? "").trim();
  const isFirst = windowIndex === 0;
  const isLast = totalWindows > 1 && windowIndex === totalWindows - 1;

  // Required motion windows still need an illustration. Directed paper cards
  // keep the complete spoken sentence, including any dates or times, together.
  // A pinned template is an authored insert and bypasses this automatic choice.
  const look = input.brandCi;
  // A clip without the current look gets the card it was planned with.
  const firstLook = isFirstLookText();
  const story = firstLook ? undefined : look?.narrative || look?.direction === "night" || look?.direction === "archive"
    ? look.direction : narrativeMotionDirection([input.clipTitle, text].join(" "));
  if (!input.templateId && story) {
    const timeline = story === "archive" && (!input.allowedTemplateIds?.length
      || input.allowedTemplateIds.includes("paper.chronicle-timeline"));
    const entry = motionTemplateEntry(timeline ? "paper.chronicle-timeline" : "paper.headline-highlighter");
    const subtitle = trimPhraseAtWordBoundary(text, 120);
    const props = normalizeMotionSceneProps(fitCardCopy({
      copySource: "script", title: subtitle.length <= 80 ? subtitle : undefined, subtitle,
      ...input.propsOverride,
    }), entry.id);
    return {
      templateId: entry.id, themeId: entry.themeId, archetypeId: entry.archetypeId,
      brandCi: normalizeMotionBrandCi({ ...look, direction: story, narrative: true }, entry.themeId),
      props, ...props,
    };
  }

  // Do not lift a condition, denial or estimate into an asserted standalone label.
  const scopePattern = firstLook
    ? /ไม่|ห้าม|อย่า(?!ง)|ถ้า|หาก|อาจ(?!ารย์)|น่าจะ|คาดว่า|(?<!งบ)ประมาณ|เกือบ|อย่างน้อย|ไหม|หรือ(?:ยัง|เปล่า|ไม่)|[?？]|\b(?:not|never|if|may|might)\b/iu
    : /ไม่|ห้าม|อย่า(?!ง)|ถ้า|หาก|อาจ(?!ารย์)|น่าจะ|คาดว่า|(?<!งบ)ประมาณ|เกือบ|อย่างน้อย|ไหม|มั้ย|ทำไม|หรือ(?:ยัง|เปล่า|ไม่)|[?？]|\b(?:not|never|if|may|might)\b/iu;
  const uncertainPattern = /คร่าว|ประเมินว่า|คาดคะเน|(?:^|\s)ราว|เหมือน|ควร|เป้าหมาย|ขึ้นไป|ลงมา|เป็นอย่าง|อย่างต่ำ|อย่างสูง/iu;
  const scoped = scopePattern.test(text) || uncertainPattern.test(text);
  const extractedPhrases = scoped ? [] : splitMeaningfulPhrases(text, 4, 26);
  const hasPriceOrCta = !scoped && /สั่งซื้อ|ทักแชต|พิมพ์คำว่า|คอมเมนต์คำว่า|กดติดตาม|คลิกลิงก์|จองเลย|ลดเหลือ/.test(text);
  const metricText = firstLook ? text : stripNonMetricDatesAndClockTimes(text);
  const metric = firstLook ? /\d[\d,.]*\s*(?:%|เปอร์เซ็นต์|เท่า|บาท|วิว|วินาที|นาที|ชั่วโมง|วัน|dB|LUFS)/iu.test(text)
    : !scoped && motionQuantities(metricText).some(q =>
      /(?:%|เปอร์เซ็นต์|เท่า|บาท|วิว|วิ|วินาที|นาที|ชั่วโมง|วัน|dB|LUFS)$/iu.test(q[0]));
  const reduction = !scoped && /จาก\s*\d[\d,.]*\s*[^\s\d]*\s*(?:ให้)?เหลือ(?:แค่)?\s*\d/u.test(text);
  const sequence = /ขั้น(?:ตอน|แรก|ที่)|สเต็ป|\bstep\b|จากนั้น|ต่อด้วย|แล้วจึง|1[.)].*2[.)]/iu.test(text);
  const contrast = !scoped && /แทนที่จะ.+(?:ลอง|เปลี่ยนมา)|(?:เดิม|ก่อน).+(?:ตอนนี้|หลังจาก|แบบใหม่)/u.test(text);
  const permits = (id: MotionTemplateId) =>
    !input.allowedTemplateIds?.length || input.allowedTemplateIds.includes(id);

  let templateId: MotionTemplateId;

  if (input.templateId) {
    templateId = input.templateId;
  } else if (themeId === "doodle-explainer") {
    // Charts and red crosses imply a judgement. A number or a sentence
    // containing "ตก" alone is not evidence for either side of that story.
    if (hasPriceOrCta && permits("doodle.price-slash-cta")) templateId = "doodle.price-slash-cta";
    else if (contrast && extractedPhrases.length >= 2 && permits("doodle.before-after-split")) templateId = "doodle.before-after-split";
    else if (sequence && extractedPhrases.length >= 3 && permits("doodle.three-cards-progression")) templateId = "doodle.three-cards-progression";
    else if (sequence && extractedPhrases.length >= 2 && permits("doodle.flow-diagram")) templateId = "doodle.flow-diagram";
    else if (/หน้าจอ|จอทีวี|ยูทูบ|โค้ด/i.test(text) && permits("doodle.screen-showcase")) templateId = "doodle.screen-showcase";
    else if (extractedPhrases.length >= 2 && !isFirst && permits("doodle.step-checklist")
      && /ทั้ง|รายการ|ข้อ|เช็ก|เตรียม|ประกอบด้วย/.test(text)) templateId = "doodle.step-checklist";
    else templateId = "doodle.hook-character";
  } else if (themeId === "cue-step-board") {
    templateId = hasPriceOrCta && permits("cue.price-slash-cta") ? "cue.price-slash-cta"
      : contrast && permits("cue.before-after-split") ? "cue.before-after-split"
      : metric && permits("cue.chart-vs-reality") ? "cue.chart-vs-reality"
      : "cue.step-checklist";
  } else if (themeId === "paper-cutout-doc") {
    if (isFirst) {
      templateId = "paper.headline-highlighter";
    } else if (isLast || hasPriceOrCta) {
      templateId = "paper.quote-stamp";
    } else {
      const rotation: MotionTemplateId[] = [
        "paper.evidence-dossier",
        "paper.headline-highlighter",
        "paper.quote-stamp",
      ];
      templateId = rotation[rotationIndex % rotation.length];
    }
  } else if (themeId === "social-chat-sim") {
    if (isFirst) {
      templateId = "chat.dm-conversation";
    } else if (isLast || hasPriceOrCta) {
      templateId = "chat.viral-comment-reply";
    } else {
      const rotation: MotionTemplateId[] = [
        "chat.notification-stack",
        "chat.dm-conversation",
        "chat.viral-comment-reply",
      ];
      templateId = rotation[rotationIndex % rotation.length];
    }
  } else if (themeId === "apple-bento-glass") {
    // The shop layout also has a neutral storefront face. No crossed-out
    // price, comparison labels or invented percentage on questions.
    templateId = (look?.study === "shop" || reduction) && permits("bento.pricing-verdict") ? "bento.pricing-verdict"
      : metric && !/จาก.+(?:เป็น|ถึง|เหลือ)/.test(text) && permits("bento.glass-metrics") ? "bento.glass-metrics"
      : "bento.feature-matrix";
  } else {
    // A number permits a stat, but consecutive AutoMix beats still alternate
    // with a narrative layout when both are available.
    const vary = input.beatOrdinal != null && input.beatOrdinal % 2 === 1 && permits("hyperframe.flow-diagram");
    templateId = metric && !vary && permits("hyperframe.kinetic-stat") ? "hyperframe.kinetic-stat" : "hyperframe.flow-diagram";
  }

  const entry = motionTemplateEntry(templateId);
  // A quiet beat inside a selected Bento style has art but no sales copy.
  // It is distinct from a gallery fallback with no project context.
  if (!text && !input.templateId && themeId === "apple-bento-glass" && look?.study) {
    const props = normalizeMotionSceneProps(fitCardCopy({ ...input.propsOverride, copySource: "script" }), entry.id);
    return {
      templateId, themeId, archetypeId: entry.archetypeId,
      brandCi: normalizeMotionBrandCi(look, themeId), props, ...props,
    };
  }
  // With a script to read, the card says only what the script says. The catalog's sample
  // text stands in only when there is no script at all (a gallery preview).
  const scripted = text.length > 0;
  const sampleProps: Partial<MotionSceneProps> = scripted ? {} : entry.defaultProps;

  // Detect explicit before -> after contrast in Thai ("เปลี่ยนจาก X ให้เหลือ(แค่)? Y" / "แทนที่จะ X ... Y")
  const contrastMatch = scoped ? null :
    text.match(/(?:เปลี่ยนจาก|จาก)\s*([^\s,]+(?:\s+[^\s,]+)?)\s*(?:ให้เหลือ(?:แค่)?|เหลือ(?:แค่)?|เป็น)\s*([^\s,]+(?:\s+[^\s,]+)?)/u) ??
    text.match(/แทนที่จะ\s*([^,]+?)\s+(?:ลอง|มา|ให้|เปลี่ยนมา)\s*([^,]+)/u);
  const autoBeforeText = contrastMatch?.[1] ? trimPhraseAtWordBoundary(contrastMatch[1], 22) : undefined;
  const autoAfterText = contrastMatch?.[2] ? trimPhraseAtWordBoundary(contrastMatch[2], 22) : undefined;

  // Synthesize a concise 2-4 word visual headline (distinct from full spoken sentence)
  const cleanHeader = (isFirst || !scripted || input.templateId ? headerSource : "").replace(/^STEP\s*\d+\/\d+\s*[·•-]?\s*/i, "").trim();
  const shortTitle =
    (cleanHeader ? trimPhraseAtWordBoundary(cleanHeader, 24) : "") ||
    trimPhraseAtWordBoundary(extractedPhrases[0] ?? text, scoped ? 80 : 22) ||
    sampleProps.title;

  // Keep signs, ranges, decimals and magnitude words together. Unknown units stay
  // in the sentence instead of turning a fragment into a standalone statistic.
  // A later independent denial/condition cannot erase an earlier exact value.
  // A condition before the value still scopes all subsequent clauses.
  let conditional = false;
  const metricClause = metricText.split(/แต่(?!ละ)/u).find(clause => {
    conditional ||= /ถ้า|หาก|\bif\b/iu.test(clause);
    return !conditional && !scopePattern.test(clause)
      && !uncertainPattern.test(clause) && !/หรือ/u.test(clause)
      && motionQuantities(clause).length > 0;
  });
  // "159 จาก 198 บาท": the second number alone would be the old price, or the whole of a share.
  const firstAmount = (clause: string) => {
    const [found] = motionQuantities(clause), amount = found?.[0].trim();
    const of = !firstLook && found ? /(?:^|[^0-9๐-๙,.])([0-9๐-๙][0-9๐-๙,.]*\s*จาก\s*)$/u.exec(clause.slice(0, found.index))?.[1] : undefined;
    return of ? of + amount : amount;
  };
  const extractedBadge = scripted
    ? (metricClause ? firstAmount(metricClause) : undefined)
    : sampleProps.badgeText;

  const ctaKeywordMatch = scoped ? null :
    text.match(/(?:คอมเมนต์คำว่า|พิมพ์คำว่า|คำว่า)\s*["'“”]?([A-Za-z0-9ก-๙_-]{2,14})["'“”]?/) ??
    text.match(/(?:พิมพ์|คอมเมนต์)\s*["'“”]?([A-Za-z0-9_-]{2,14})["'“”]?/);
  const ctaKeyword = ctaKeywordMatch ? ctaKeywordMatch[1] : undefined;

  const stepHeader =
    themeId === "cue-step-board"
      ? `STEP ${windowIndex + 1}/${Math.max(1, totalWindows)}`
      : trimPhraseAtWordBoundary(
          cleanHeader
            || (scripted ? layoutLabelFromSampleHeader(entry.defaultProps.headerText) : entry.defaultProps.headerText)
            || "",
          26,
        ) || undefined;

  // Pick a specialized rich board layout for Cue Step Board so every window uses a visual metaphor
  const cueBoardRotation: CueBoardStyle[] = [
    "terminal-spec",
    "audio-waveform",
    "lufs-meter",
    "pronounce-map",
    "script-table",
    "contact-sheet-qa",
  ];
  const autoBoardStyle: CueBoardStyle | undefined =
    themeId === "cue-step-board" || themeId === "hyperframe-kinetic"
      ? (scripted ? Boolean(ctaKeyword) : isLast || hasPriceOrCta)
        ? "comment-cta"
        : /เสียง|พากย์|\bvo\b|waveform|หายใจ/i.test(text)
          ? "audio-waveform"
          : metric && /lufs|db|เดซิเบล|เพลง|มิกซ์|เวลา|นาที|ชั่วโมง|%/i.test(text)
            ? "lufs-meter"
            : /โค้ด|เทมเพลต|remotion|hyperframe|brand ci/i.test(text)
              ? "code-editor"
              : /คำอ่าน|เพี้ยน|ออกเสียง|สลับ|เทียบ/i.test(text)
                ? "pronounce-map"
                : /ตรวจ|เฟรม|ล้นขอบ|qa/i.test(text)
                  ? "contact-sheet-qa"
                  : scripted ? "terminal-spec" : cueBoardRotation[windowIndex % cueBoardRotation.length]
      : undefined;

  const stackCount = Math.min(DEFAULT_CUE_STEP_STACK.length, Math.max(1, windowIndex + 1));
  // The stack names the steps of the sample production pipeline — not the customer's.
  const autoStackLabels =
    themeId === "cue-step-board" && !scripted
      ? DEFAULT_CUE_STEP_STACK.slice(0, stackCount)
      : undefined;

  // Alternate Doodle background between sky-desert and cream-dots for visual rhythm
  const autoBgVariant: "sky-desert" | "cream-dots" | "dark-grid" =
    themeId === "doodle-explainer"
      ? isFirst || isLast || windowIndex % 3 === 0
        ? "sky-desert"
        : "cream-dots"
      : entry.defaultBackgroundVariant;

  const items =
    extractedPhrases.length >= 2
      ? extractedPhrases
      : scripted
        ? (extractedPhrases.length === 1 ? extractedPhrases : undefined)
        : entry.defaultProps.items;

  // Templates that show two labels side by side, and templates whose right-hand slot is
  // the word viewers are asked to type. The second kind only ever gets a word the script
  // itself asks for — never the "after" half of a comparison.
  const showsTwoLabels =
    entry.archetypeId === "before-after-split" || entry.archetypeId === "chart-vs-reality";
  const rightIsCtaKeyword =
    entry.archetypeId === "price-slash-cta" || autoBoardStyle === "comment-cta";
  const leftText =
    autoBeforeText
    ?? (showsTwoLabels && extractedPhrases.length >= 2
      ? trimPhraseAtWordBoundary(extractedPhrases[0], 22)
      : sampleProps.leftText);
  const rightText =
    rightIsCtaKeyword && (ctaKeyword || scripted)
      ? ctaKeyword
      : autoAfterText
        ?? (showsTwoLabels && extractedPhrases.length >= 2
          ? trimPhraseAtWordBoundary(extractedPhrases[1], 22)
          : sampleProps.rightText);

  // Synthesize topic-derived subtitle instead of hardcoded internal repo file paths
  // Directed illustrations read the subtitle as a sentence. Removing ทำไม
  // or แทนที่จะ can turn a question or a rejected action into an instruction.
  // Scripted Bento metrics likewise need the complete scope before drawing a proportion.
  const cleanSpokenSubtitle = trimPhraseAtWordBoundary(text, scripted ? 120 : 46);
  const bodyGroups = scripted ? scriptBodyGroups(text) : [];
  // A generated title must fit its storage role before normalization. Keep the
  // remaining complete clauses in body rows rather than hard-cutting narration.
  const kineticContext = extractedBadge && text.endsWith(extractedBadge)
    ? text.slice(0, -extractedBadge.length).trim() : text;
  const kineticTitle = kineticContext.length <= 80 ? kineticContext
    : bodyGroups[0]?.length <= 80 ? bodyGroups[0] : undefined;
  const kineticDetails = bodyGroups.filter(group => !kineticTitle?.includes(group));
  // Reported speech has its own boundaries. A question is not an unsafe claim
  // to discard, and a response exists only when it is present in the script.
  const reportedSpeech = text.split(/\s+(?=\S*(?:ถามว่า|ตอบว่า|บอกว่า))/u);
  const chatContext = reportedSpeech.length > 1 && !/(?:ถามว่า|ตอบว่า|บอกว่า)/u.test(reportedSpeech[0])
    ? reportedSpeech[0] : undefined;
  const chatBody = reportedSpeech.length > 1
    ? reportedSpeech.slice(chatContext ? 1 : 0) : scoped ? [text] : bodyGroups;
  // An explicit contrast can have multiple breath groups on each side.
  // Keep the speaker's own labels and qualifiers, including all units.
  const comparison = !firstLook && templateId === "doodle.before-after-split" && !scoped
    ? text.match(/^((?:เมื่อก่อน|แต่ก่อน|ก่อน(?:ปรับ|แก้|ใช้)?|แบบเดิม|เดิม)\s*.+?)\s+((?:ตอนนี้|หลัง(?:ปรับ|แก้|ใช้)?|แบบใหม่|ปัจจุบัน)\s*.+)$/u)
    : null;
  const structuredCopy: Partial<MotionSceneProps> = !scripted ? {}
    : comparison ? {
      title: cleanHeader || undefined,
      leftText: comparison[1], rightText: comparison[2],
      items: undefined, badgeText: undefined,
    }
    : themeId === "apple-bento-glass" && look?.study && !input.templateId ? {
      headerText: undefined,
      title: undefined,
      leftText: reduction ? autoBeforeText : undefined,
      rightText: reduction ? autoAfterText : undefined,
      items: scoped ? undefined : items,
    } : !firstLook && templateId === "paper.evidence-dossier" && !cleanHeader && bodyGroups.length >= 2 ? {
      title: bodyGroups[0],
      items: bodyGroups.slice(1),
      badgeText: undefined,
    } : !firstLook && templateId === "paper.headline-highlighter" && !cleanHeader && /^ทำไม/u.test(text) ? {
      title: bodyGroups[0],
      items: bodyGroups.slice(1),
      badgeText: undefined,
    }
    : templateId === "hyperframe.kinetic-stat" && !cleanHeader ? {
      title: kineticTitle,
      // An oversized first clause stays in the sentence/subtitle role; it must
      // not be cut into the title and then repeated as an incomplete body row.
      items: kineticContext.length > 80 ? (kineticTitle ? kineticDetails : undefined) : items,
      // A quantity already in a body clause keeps that clause's context.
      badgeText: kineticContext.length > 80 && extractedBadge && kineticDetails.some(item => item.includes(extractedBadge))
        ? undefined : extractedBadge,
    } : templateId === "chat.dm-conversation" || templateId === "chat.notification-stack" ? {
      title: cleanHeader || chatContext,
      items: chatBody,
    } : templateId === "cue.step-checklist" ? {
      title: cleanHeader || undefined,
      items: scoped ? [text] : scriptStepRows(text, bodyGroups),
    } : {};
  const props = normalizeMotionSceneProps(
    fitCardCopy({
      ...(scripted
        ? { copySource: "script" as const, boardStyle: entry.defaultProps.boardStyle, mascot: entry.defaultProps.mascot }
        : entry.defaultProps),
      headerText: !firstLook && scripted && templateId === "hyperframe.kinetic-stat" && !cleanHeader ? undefined : stepHeader,
      title: extractedPhrases.length && /^(?:paper\.(?:headline-highlighter|chronicle-timeline))$/.test(templateId)
        && !cleanHeader ? extractedPhrases[0] : shortTitle,
      subtitle:
        cleanSpokenSubtitle ||
        (autoBoardStyle === "terminal-spec"
          ? "SUMMARY · KEY CHECKPOINTS"
          : autoBoardStyle === "script-table"
            ? "STRUCTURED BREAKDOWN"
            : autoBoardStyle === "pronounce-map"
              ? "KEY POINTS · ACTION PLAN"
              : autoBoardStyle === "audio-waveform"
                ? "VOICE & RHYTHM TIMELINE"
                : autoBoardStyle === "code-editor"
                  ? "SYSTEM BLUEPRINT"
                  : autoBoardStyle === "lufs-meter"
                    ? "BALANCE & CLARITY METER"
                    : autoBoardStyle === "contact-sheet-qa"
                      ? "QUALITY CHECKLIST"
                      : sampleProps.subtitle),
      items: /^paper\.(?:headline-highlighter|chronicle-timeline)$/.test(templateId)
        ? items?.filter(item => item !== (!cleanHeader ? extractedPhrases[0] : shortTitle)) : items,
      leftText,
      rightText,
      badgeText: extractedBadge,
      backgroundVariant: autoBgVariant,
      ...(autoStackLabels ? { stackLabels: [...autoStackLabels] } : {}),
      ...(autoBoardStyle ? { boardStyle: autoBoardStyle } : {}),
      ...(input.mascot ? { mascot: input.mascot } : {}),
      ...structuredCopy,
      ...(input.propsOverride ?? {}),
    }),
    templateId,
  );

  return {
    templateId,
    themeId,
    archetypeId: entry.archetypeId,
    // A pinned template is the author's layout, not a generated clip scene.
    brandCi: normalizeMotionBrandCi(input.templateId && look?.study ? { ...look, study: undefined } : look, themeId),
    props,
    ...props,
  };
}
