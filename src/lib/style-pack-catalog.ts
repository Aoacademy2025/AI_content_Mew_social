import type { ActiveVisualFormatId } from "@/lib/brand-visual-system";
import type { TreatmentPresetId } from "@/lib/brand-treatment-catalog";
import type { BrollTransition } from "@/lib/broll-window-style";
import type { SubtitleStylePresetConfig } from "@/lib/editor-style-preset-contract";
import type { HeadlineHookPreset } from "@/lib/headline-hook";
import { CURRENT_LOOK } from "@/lib/look";
import type { SfxMode } from "@/lib/transition-sfx";

/** Style Pack catalog V2 (HERO-94 Styled Video Templates) — extends docs/audits/2026-09-02-brands-review.md §8
 * with complete video-editing recipes (headline hook preset, keyword highlights, stat cards,
 * transition SFX, punch-in zoom, and B-roll transition).
 * Wave 1 (packs 1-7) ships active; wave 2 (`dark-story`..`motivation`) is `pending-benchmark`
 * until its narrative treatment clears the Treatment Qualification Benchmark
 * (ADR 0010) — pending packs are never customer-visible and never recommended.
 * `comic-story` (HERO-35), `shop-review`, and `listicle-fast` (HERO-94) ship active on
 * already-qualified Visual Format × Treatment pairs. */

export const ACTIVE_STYLE_PACK_IDS = [
  "thai-ghost",
  "thai-history",
  "life-drama",
  "finance-clear",
  "news-fast",
  "health-simple",
  "premium-product",
  "comic-story",
  "shop-review",
  "listicle-fast",
  "ai-tech-doc",
  "true-crime",
  "self-growth",
  "event-mission-vlog",
  "proud-moment-highlight",
  "product-beat-showcase",
] as const;
export type ActiveStylePackId = (typeof ACTIVE_STYLE_PACK_IDS)[number];

export const STYLE_PACK_IDS = [
  ...ACTIVE_STYLE_PACK_IDS,
  "dark-story",
  "politics",
  "mystery",
  "dharma",
  "motivation",
] as const;
export type StylePackId = (typeof STYLE_PACK_IDS)[number];

export type StylePackStatus = "active" | "pending-benchmark";
export type PacingLevel = "slow" | "normal" | "fast";

export const MUSIC_MOODS = [
  "ominous",
  "tense",
  "emotional",
  "upbeat",
  "calm",
  "epic",
  "serious",
  "lounge",
  "traditional",
  "eerie",
] as const;
export type MusicMood = (typeof MUSIC_MOODS)[number];

/** Treatment ids the catalog may reference; wave 2 adds the last five to
 * TreatmentPresetId once their narrative treatment ships. */
export type StylePackTreatmentId =
  | TreatmentPresetId
  | "dark-story-true-crime"
  | "political-commentary"
  | "mystery-unexplained"
  | "dharma-storytelling"
  | "stoic-motivation";

export type StockMood = {
  queryToken: string; // ONE lowercase English token appended to primary stock queries
  positive: string[]; // 8-10 filmable nouns/settings the ranker should prefer
  avoid: string[]; // 4-6 concepts to down-rank
  direction: string; // <= 20 English words: mood/tone, lighting, color, energy
  fallbackQueries: string[]; // 5 plain 2-4 word Pexels phrases
};

export type StoryDirectorPackRecipe = {
  /** Lock cuts to musical BPM beat grid (`0.95–1.55s` cuts). */
  beatSync: boolean;
  /** Default BPM when audio track onset tempo is neutral. */
  defaultBpm: number;
  /** Keep native clip speech/cheers on Cold Open shot while auto-ducking BGM. */
  keepColdOpenAudio: boolean;
  /** Insert camera shutter freeze-frame + character/title card on hero reveal. */
  heroFreezeIntro: boolean;
  /** Show top corner progress pills (`ภารกิจ 1/2`, `ภารกิจ 2/2`). */
  chapterPills: boolean;
  /** Pop sequential `✓` checklist items synced to beats. */
  checklistPop: boolean;
  /** Apply `0.58x` smooth slow-mo on the peak action clip. */
  slowMoPeakShot: boolean;
  /** Reserve final ~2.4s for fake fade-out + record-scratch behind-the-scenes gag. */
  blooperTail: boolean;
  /** Default Dual Social Export (`_withMusic` + `_tiktok-nobgm`) toggle ON. */
  dualTikTokExportDefault: boolean;
};

export type StylePack = {
  id: StylePackId;
  version: "v1.0.0";
  status: StylePackStatus;
  thaiLabel: string;
  tagline: string; // <= 40 Thai code points, shown on the card
  visualFormatId: ActiveVisualFormatId;
  treatmentPresetId: StylePackTreatmentId;
  palette: [string, string, string];
  personality: string; // Thai, <= 60 code points, feeds visual.personality
  stockMood: StockMood;
  pacing: PacingLevel;
  musicMood: MusicMood;
  subtitle: SubtitleStylePresetConfig;
  headlineHookPreset: HeadlineHookPreset;
  highlightKeywords: boolean;
  statCards: boolean;
  sfxMode: SfxMode;
  punchZoom: boolean;
  brollTransition: BrollTransition;
  scriptTone: string; // Thai, feeds script.tone
  /** Optional 1-click AI Story Director multi-clip recipe for real footage packs. */
  storyDirector?: StoryDirectorPackRecipe;
};

export const STYLE_PACKS: readonly StylePack[] = [
  {
    id: "thai-ghost",
    version: "v1.0.0",
    status: "active",
    thaiLabel: "หนังผีไทย",
    tagline: "มืด หลอน ค่อย ๆ กดดัน เหมือนหนังผีไทย",
    visualFormatId: "cinematic-realism",
    treatmentPresetId: "thai-supernatural-horror",
    palette: ["#0B0F1A", "#7C1D2B", "#C9A24C"],
    personality: "มืด เย็น หลอน แสงน้อย เงาเข้ม",
    stockMood: {
      queryToken: "night",
      positive: ["night", "moonlight", "abandoned house", "candle light", "fog", "shadow", "old temple", "forest at night", "rain at night", "flickering light"],
      avoid: ["bright daylight", "office", "smiling people", "product", "city skyline", "cartoon"],
      direction: "eerie nocturnal Thai horror, dim moonlight and candle glow, desaturated cold tones, slow dread",
      fallbackQueries: ["dark forest night", "old wooden house night", "candle in dark room", "fog at night", "empty corridor dim light"],
    },
    pacing: "normal",
    musicMood: "ominous",
    subtitle: { preset: "bold-shadow", effect: "fade", cardLen: "3", fontFamily: "Sarabun", bold: false, fontWeight: 600, fontSize: 64, textColor: "#FFFFFF", accentColor: "#E11D48", shadow: true, outline: false, outlineSize: 2, verticalPos: 78 },
    headlineHookPreset: "viral",
    highlightKeywords: true,
    statCards: false,
    sfxMode: "subtle",
    punchZoom: false,
    brollTransition: "dissolve",
    scriptTone: "เล่าช้า ๆ สร้างความกดดันทีละนิด ใช้รายละเอียดที่รู้สึกได้ ไม่เฉลยเร็ว",
  },
  {
    id: "thai-history",
    version: "v1.0.0",
    status: "active",
    thaiLabel: "ประวัติศาสตร์ย้อนยุค",
    tagline: "ย้อนยุค อบอุ่น เล่าเรื่องเก่าให้มีชีวิต",
    visualFormatId: "retro-story",
    treatmentPresetId: "thai-history-period-storytelling",
    palette: ["#3B2A1A", "#C8A86B", "#F1E6D0"],
    personality: "โทนซีเปีย กระดาษเก่า แสงอุ่น ภาพย้อนยุค",
    stockMood: {
      queryToken: "vintage",
      positive: ["old temple", "ruins", "ancient", "archive", "monument", "mural", "palace", "faded photograph"],
      avoid: ["smartphone", "neon", "modern office", "plastic products"],
      direction: "warm sepia historical Thai storytelling, aged paper texture, muted gold and cream tones, dignified unhurried pace",
      fallbackQueries: ["old thai temple", "ancient stone ruins", "vintage sepia photo", "old palace hallway", "faded mural wall"],
    },
    pacing: "normal",
    musicMood: "serious",
    subtitle: { preset: "shadow", effect: "fade", cardLen: "4", fontFamily: "Sarabun", bold: false, fontWeight: 600, fontSize: 60, textColor: "#F5E6C8", accentColor: "#D4A017", shadow: true, outline: false, outlineSize: 2, verticalPos: 78 },
    headlineHookPreset: "clean",
    highlightKeywords: true,
    statCards: false,
    sfxMode: "none",
    punchZoom: false,
    brollTransition: "dissolve",
    scriptTone: "เล่าอย่างผู้รู้ ลำดับเหตุการณ์ชัด ใส่ปี สถานที่ และบุคคลจริง ไม่ปรุงแต่งเกินหลักฐาน",
  },
  {
    id: "life-drama",
    version: "v1.0.0",
    status: "active",
    thaiLabel: "ดราม่าชีวิตจริง",
    tagline: "อบอุ่น จริงใจ เรื่องคนธรรมดาที่กระทบใจ",
    visualFormatId: "cinematic-realism",
    treatmentPresetId: "thai-human-drama",
    palette: ["#1F2933", "#B45309", "#E7D8C4"],
    personality: "แสงธรรมชาติ โทนอุ่น ใกล้ชิด สมจริง",
    stockMood: {
      queryToken: "cinematic",
      positive: ["family", "home", "rain window", "hands", "hospital corridor", "village", "evening light", "family dinner table"],
      avoid: ["corporate", "luxury", "cartoon", "neon nightclub"],
      direction: "intimate warm Thai domestic drama, natural window light, soft amber tones, gentle emotional pacing",
      fallbackQueries: ["rain on window", "family at home", "hospital corridor light", "village evening light", "hands holding hands"],
    },
    pacing: "normal",
    musicMood: "emotional",
    subtitle: { preset: "shadow", effect: "fade", cardLen: "4", fontFamily: "Noto Sans Thai", bold: false, fontWeight: 600, fontSize: 60, textColor: "#FFFFFF", accentColor: "#FDE68A", shadow: true, outline: false, outlineSize: 2, verticalPos: 78 },
    headlineHookPreset: "question-pill",
    highlightKeywords: true,
    statCards: false,
    sfxMode: "none",
    punchZoom: false,
    brollTransition: "dissolve",
    scriptTone: "เล่าจากมุมมองคนจริง ใช้ประโยคสั้น ใส่ความรู้สึก ไม่ตัดสินตัวละคร",
  },
  {
    id: "finance-clear",
    version: "v1.0.0",
    status: "active",
    thaiLabel: "ธุรกิจ-การเงินชัดเจน",
    tagline: "สะอาด ชัด ตัวเลขเข้าใจได้ในครั้งเดียว",
    visualFormatId: "clear-infographic",
    treatmentPresetId: "expert-clarity",
    palette: ["#0F172A", "#2563EB", "#F8FAFC"],
    personality: "สะอาด ทันสมัย น้ำเงินเข้ม ตัวเลขเด่น",
    stockMood: {
      queryToken: "clean",
      positive: ["chart", "coins", "laptop", "calculator", "desk", "city", "documents", "stock ticker board"],
      avoid: ["horror", "dark", "party", "cartoon"],
      direction: "clean modern financial clarity, crisp studio light, deep blue and white tones, confident brisk energy",
      fallbackQueries: ["stock market chart", "laptop and calculator", "city office desk", "coins and documents", "business city skyline"],
    },
    pacing: "fast",
    musicMood: "upbeat",
    subtitle: { preset: "box", effect: "pop", cardLen: "3", fontFamily: "IBM Plex Sans Thai", bold: true, fontWeight: 900, fontSize: 64, textColor: "#FFFFFF", accentColor: "#FACC15", shadow: false, outline: false, outlineSize: 2, verticalPos: 76 },
    headlineHookPreset: "stat-burst",
    highlightKeywords: true,
    statCards: true,
    sfxMode: "subtle",
    punchZoom: true,
    brollTransition: "cut",
    scriptTone: "อธิบายตรงประเด็น ตัวเลขชัด ยกตัวอย่างใกล้ตัว สรุปเป็นข้อ",
  },
  {
    id: "news-fast",
    version: "v1.0.0",
    status: "active",
    thaiLabel: "ข่าวสรุปเร็ว",
    tagline: "เร็ว กระชับ สรุปประเด็นแบบข่าวด่วน",
    visualFormatId: "cinematic-realism",
    treatmentPresetId: "investigative-news-crime",
    palette: ["#111827", "#DC2626", "#E5E7EB"],
    personality: "คอนทราสต์สูง แดงเข้ม กระชับ เร่งด่วน",
    stockMood: {
      queryToken: "news",
      positive: ["newsroom", "city street", "press", "documents", "courthouse", "aerial city", "microphone", "breaking news desk"],
      avoid: ["cartoon", "fantasy", "product", "romantic scene"],
      direction: "urgent investigative newsroom energy, high contrast lighting, deep red and white tones, fast tense pacing",
      fallbackQueries: ["newsroom press desk", "city street press", "courthouse steps", "aerial city view", "breaking news studio"],
    },
    pacing: "fast",
    musicMood: "tense",
    subtitle: { preset: "news", effect: "quick", cardLen: "2", fontFamily: "Kanit", bold: true, fontWeight: 900, fontSize: 68, textColor: "#FFFFFF", accentColor: "#DC2626", shadow: false, outline: false, outlineSize: 2, verticalPos: 76 },
    headlineHookPreset: "news",
    highlightKeywords: true,
    statCards: true,
    sfxMode: "subtle",
    punchZoom: true,
    brollTransition: "cut",
    scriptTone: "เปิดด้วยประเด็นสำคัญทันที ประโยคสั้น ข้อเท็จจริงนำ ไม่ใส่ความเห็นเกิน",
  },
  {
    id: "health-simple",
    version: "v1.0.0",
    status: "active",
    thaiLabel: "สุขภาพเข้าใจง่าย",
    tagline: "สว่าง สบายตา เรื่องสุขภาพที่เข้าใจง่าย",
    visualFormatId: "simple-editorial-story",
    treatmentPresetId: "expert-clarity",
    palette: ["#ECFDF5", "#10B981", "#1F2937"],
    personality: "สว่าง สะอาด เขียวสดชื่น เป็นมิตร",
    stockMood: {
      queryToken: "healthy",
      positive: ["fresh food", "exercise", "clinic", "sleep", "water", "vegetables", "morning jog", "doctor consultation"],
      avoid: ["horror", "alcohol", "graphic surgery", "junk food"],
      direction: "bright fresh wellness mood, soft natural daylight, clean green and white tones, calm friendly energy",
      fallbackQueries: ["fresh vegetables table", "morning jogging outdoors", "clinic waiting room", "glass of water", "healthy meal prep"],
    },
    pacing: "normal",
    musicMood: "calm",
    subtitle: { preset: "box-rounded", effect: "pop", cardLen: "3", fontFamily: "Prompt", bold: false, fontWeight: 600, fontSize: 60, textColor: "#FFFFFF", accentColor: "#34D399", shadow: false, outline: false, outlineSize: 2, verticalPos: 78 },
    headlineHookPreset: "question-pill",
    highlightKeywords: true,
    statCards: true,
    sfxMode: "none",
    punchZoom: false,
    brollTransition: "dissolve",
    scriptTone: "อธิบายเป็นขั้นตอน ใช้คำง่าย ใส่ข้อควรระวัง ไม่ชี้นำเกินหลักฐาน",
  },
  {
    id: "premium-product",
    version: "v1.0.0",
    status: "active",
    thaiLabel: "โฆษณาสินค้าพรีเมียม",
    tagline: "หรู นิ่ง ใส่ใจรายละเอียดแบบพรีเมียม",
    visualFormatId: "cinematic-realism",
    treatmentPresetId: "premium-product-lifestyle",
    palette: ["#111111", "#D4A017", "#F5F5F4"],
    personality: "ดำ-ทอง แสงนุ่ม พื้นผิวหรู เนิบช้า",
    stockMood: {
      queryToken: "luxury",
      positive: ["product close-up", "studio light", "marble", "unboxing", "minimal interior", "leather texture", "gold detail", "soft reflection"],
      avoid: ["crowd", "messy", "cartoon", "bright daylight outdoor"],
      direction: "luxurious restrained product mood, soft studio light, black and gold tones, slow deliberate elegance",
      fallbackQueries: ["product studio light", "marble surface closeup", "luxury unboxing", "gold detail closeup", "minimal luxury interior"],
    },
    pacing: "slow",
    musicMood: "lounge",
    subtitle: { preset: "plain", effect: "fade", cardLen: "sentence", fontFamily: "Prompt", bold: false, fontWeight: 600, fontSize: 58, textColor: "#FFFFFF", accentColor: "#D4A017", shadow: true, outline: false, outlineSize: 2, verticalPos: 80 },
    headlineHookPreset: "clean",
    highlightKeywords: false,
    statCards: false,
    sfxMode: "none",
    punchZoom: false,
    brollTransition: "dissolve",
    scriptTone: "เล่าช้าและมั่นใจ เน้นคุณค่าและรายละเอียด ไม่ขายดุดัน",
  },
  {
    id: "comic-story",
    version: "v1.0.0",
    status: "active",
    thaiLabel: "การ์ตูนคอมิก",
    tagline: "การ์ตูนเส้นหนัก อารมณ์เข้ม เล่าเรื่องคน",
    visualFormatId: "dramatic-comic",
    treatmentPresetId: "thai-human-drama",
    palette: ["#14121A", "#F97316", "#FFF4E0"],
    personality: "เส้นหมึกหนัก สีตัดชัด แสงเงาแรง อารมณ์ตัวละครเด่น",
    stockMood: {
      queryToken: "dramatic",
      positive: ["street", "home interior", "rain", "hands", "silhouette", "window light", "city night", "market", "motorbike street", "doorway"],
      avoid: ["corporate", "product", "luxury", "infographic", "bright office"],
      direction: "bold expressive human-story mood, high contrast light and shadow, warm accent against dark tones, punchy energy",
      fallbackQueries: ["rainy street night", "hands close up dramatic", "silhouette in doorway", "city street dusk", "window light room"],
    },
    pacing: "normal",
    musicMood: "emotional",
    subtitle: { preset: "pop-outline", effect: "pop", cardLen: "3", fontFamily: "K2D", bold: true, fontWeight: 900, fontSize: 64, textColor: "#FFFFFF", accentColor: "#F97316", shadow: false, outline: true, outlineSize: 3, verticalPos: 78 },
    headlineHookPreset: "viral",
    highlightKeywords: true,
    statCards: true,
    sfxMode: "subtle",
    punchZoom: true,
    brollTransition: "cut",
    scriptTone: "เล่าเป็นฉาก ๆ เหมือนช่องการ์ตูน ประโยคสั้น เปิดปมเร็ว ใส่บทพูดและอารมณ์ตัวละคร",
  },
  {
    id: "shop-review",
    version: "v1.0.0",
    status: "active",
    thaiLabel: "รีวิวสินค้า / ปักตะกร้า",
    tagline: "สนุก กระชับ เด่นจุดขาย เหมาะปักตะกร้า",
    visualFormatId: "cinematic-realism",
    treatmentPresetId: "premium-product-lifestyle",
    palette: ["#18181B", "#F43F5E", "#FEF08A"],
    personality: "สดใส ใกล้ชิด เห็นสินค้าชัด น่ากดซื้อ",
    stockMood: {
      queryToken: "unboxing",
      positive: ["unboxing", "hands holding product", "shopping bag", "skincare bottle", "package box", "desk setup", "happy shopper", "product closeup"],
      avoid: ["horror", "funeral", "abandoned", "cartoon"],
      direction: "bright energetic product review, clean natural light, vibrant rose and warm yellow accents, brisk persuasive pace",
      fallbackQueries: ["hands unboxing package", "product on table", "shopping bag closeup", "skincare bottle light", "happy woman package"],
    },
    pacing: "fast",
    musicMood: "upbeat",
    subtitle: { preset: "hormozi", effect: "pop", cardLen: "2", fontFamily: "Kanit", bold: true, fontWeight: 900, fontSize: 66, textColor: "#FFFFFF", accentColor: "#FEF08A", shadow: true, outline: true, outlineSize: 3, verticalPos: 76 },
    headlineHookPreset: "banner",
    highlightKeywords: true,
    statCards: true,
    sfxMode: "subtle",
    punchZoom: true,
    brollTransition: "cut",
    scriptTone: "เปิดด้วยปัญหาที่ใช้จริง โชว์จุดเด่นและผลลัพธ์ชัด กระชับ ชวนกดตะกร้าแบบจริงใจ",
  },
  {
    id: "listicle-fast",
    version: "v1.0.0",
    status: "active",
    thaiLabel: "จัดอันดับ / สรุปไว",
    tagline: "จังหวะไว แบ่งข้อชัด ดูจบในคลิปเดียว",
    visualFormatId: "cinematic-realism",
    treatmentPresetId: "expert-clarity",
    palette: ["#0F172A", "#F59E0B", "#FFFFFF"],
    personality: "กระชับ คมชัด สีเหลืองตัดเข้ม จังหวะไว",
    stockMood: {
      queryToken: "modern",
      positive: ["checklist", "stopwatch", "desk workspace", "smartphone screen", "notebook", "sticky notes", "lightbulb", "coffee desk"],
      avoid: ["horror", "slow", "funeral", "abandoned"],
      direction: "punchy fast listicle energy, bright studio contrast, amber yellow and slate tones, snappy rhythmic cuts",
      fallbackQueries: ["checklist notebook desk", "stopwatch timer hand", "modern desk setup", "sticky notes wall", "lightbulb idea desk"],
    },
    pacing: "fast",
    musicMood: "upbeat",
    subtitle: { preset: "karaoke-box", effect: "bounce", cardLen: "2", fontFamily: "Mitr", bold: true, fontWeight: 900, fontSize: 66, textColor: "#FFFFFF", accentColor: "#F59E0B", shadow: false, outline: false, outlineSize: 2, verticalPos: 76 },
    headlineHookPreset: "stat-burst",
    highlightKeywords: true,
    statCards: true,
    sfxMode: "subtle",
    punchZoom: true,
    brollTransition: "cut",
    scriptTone: "เรียงเป็นข้อสั้น ๆ เปิดตัวเลขหรืออันดับทันที ตัดคำฟุ่มเฟือย สรุปจบไว",
  },
  {
    id: "ai-tech-doc",
    version: "v1.0.0",
    status: "active",
    thaiLabel: "สารคดี AI & เทค",
    tagline: "ล้ำสมัย คมชัด เจาะลึกเทคและธุรกิจโลก",
    visualFormatId: "cinematic-realism",
    treatmentPresetId: "modern-business-technology",
    palette: ["#070B19", "#0EA5E9", "#E2E8F0"],
    personality: "นีออนน้ำเงินไซเบอร์ แสงสตูดิโอคม ลึก ทันสมัย",
    stockMood: {
      queryToken: "futuristic",
      positive: ["server room", "microchip", "city night neon", "modern lab", "robotics", "glass skyscraper", "data center", "studio monitor"],
      avoid: ["cartoon", "vintage", "rural", "horror"],
      direction: "sleek Netflix tech documentary mood, crisp studio cyan rim light, deep midnight navy, sharp confident momentum",
      fallbackQueries: ["data center server light", "futuristic technology lab", "city skyline neon night", "modern robotics closeup", "glass office building"],
    },
    pacing: "fast",
    musicMood: "epic",
    subtitle: { preset: "glow", effect: "pop", cardLen: "3", fontFamily: "IBM Plex Sans Thai", bold: true, fontWeight: 900, fontSize: 64, textColor: "#FFFFFF", accentColor: "#0EA5E9", shadow: true, outline: false, outlineSize: 2, verticalPos: 76 },
    headlineHookPreset: "stat-burst",
    highlightKeywords: true,
    statCards: true,
    sfxMode: "subtle",
    punchZoom: true,
    brollTransition: "cut",
    scriptTone: "เปิดด้วยจุดเปลี่ยนหรืออินไซต์เทค เล่าชัดเป็นลำดับ เชื่อมผลกระทบต่อคนดู",
  },
  {
    id: "true-crime",
    version: "v1.0.0",
    status: "active",
    thaiLabel: "คดีดัง & เรื่องเล่าดาร์ก",
    tagline: "มืด ดิบ ตึงเครียด ค่อย ๆ เปิดเงื่อนงำ",
    visualFormatId: "cinematic-realism",
    treatmentPresetId: "investigative-news-crime",
    palette: ["#090A0F", "#DC2626", "#D1D5DB"],
    personality: "ฟิล์มนัวร์มืดจัด ไฟถนนเปียกฝน เงาลึก แดงเข้ม",
    stockMood: {
      queryToken: "noir",
      positive: ["rain street night", "dim corridor", "case file", "police light", "wet alley", "shadow silhouette", "foggy street", "empty room"],
      avoid: ["bright", "smiling", "product", "cartoon"],
      direction: "gritty cinematic true-crime noir, wet rain reflections, deep charcoal shadows and stark crimson accent, tense investigative pace",
      fallbackQueries: ["rainy alley at night", "dim empty hallway", "foggy street lamp night", "shadow silhouette mist", "detective case desk"],
    },
    pacing: "normal",
    musicMood: "ominous",
    subtitle: { preset: "bold-shadow", effect: "quick", cardLen: "2", fontFamily: "Sarabun", bold: false, fontWeight: 600, fontSize: 66, textColor: "#FFFFFF", accentColor: "#EF4444", shadow: true, outline: false, outlineSize: 2, verticalPos: 78 },
    headlineHookPreset: "news",
    highlightKeywords: true,
    statCards: false,
    sfxMode: "subtle",
    punchZoom: false,
    brollTransition: "cut",
    scriptTone: "เล่าเป็นไทม์ไลน์ทีละเบาะแส สร้างความตึงเครียดด้วยข้อเท็จจริง ทิ้งปมให้ติดตามจนจบ",
  },
  {
    id: "self-growth",
    version: "v1.0.0",
    status: "active",
    thaiLabel: "ปลุกไฟ / พัฒนาตัวเอง",
    tagline: "ซีเนมาติก มีพลัง ปลุกไฟให้ลงมือทำ",
    visualFormatId: "cinematic-realism",
    treatmentPresetId: "practical-documentary",
    palette: ["#0B1626", "#D97706", "#F8FAFC"],
    personality: "แสงรุ่งอรุณสีทองตัดเงาเข้ม ทรงพลัง ซีเนมาติก",
    stockMood: {
      queryToken: "sunrise",
      positive: ["mountain sunrise", "lone runner dawn", "ocean horizon", "morning light", "city dawn", "climbing summit", "open road", "golden clouds"],
      avoid: ["horror", "cartoon", "messy room", "nightclub"],
      direction: "epic stoic cinematic motivation, golden sunrise rim light, deep steel-blue shadows, powerful rising momentum",
      fallbackQueries: ["mountain sunrise clouds", "runner at dawn", "empty road sunrise", "ocean golden sunrise", "person overlooking city"],
    },
    pacing: "normal",
    musicMood: "epic",
    subtitle: { preset: "bold-shadow", effect: "fade", cardLen: "3", fontFamily: "Prompt", bold: true, fontWeight: 900, fontSize: 64, textColor: "#FFFFFF", accentColor: "#F59E0B", shadow: true, outline: false, outlineSize: 2, verticalPos: 78 },
    headlineHookPreset: "viral",
    highlightKeywords: true,
    statCards: true,
    sfxMode: "subtle",
    punchZoom: true,
    brollTransition: "dissolve",
    scriptTone: "พูดตรงใจคนดู ประโยคสั้นหนักแน่น ไล่ระดับอารมณ์ จบด้วยแรงผลักดันให้ลงมือทำ",
  },
  {
    id: "event-mission-vlog",
    version: "v1.0.0",
    status: "active",
    thaiLabel: "ภารกิจสนุก · กิจกรรม",
    tagline: "ตัดไวตามบีต ป้ายภารกิจ+เสียงคลิปจริง",
    visualFormatId: "cinematic-realism",
    treatmentPresetId: "practical-documentary",
    palette: ["#0F172A", "#FB923C", "#FFE500"],
    personality: "สดใส สนุก มีพลัง แสงกลางแจ้ง สีสันสดชัด",
    stockMood: {
      queryToken: "festival",
      positive: ["sports day", "cheering crowd", "running track", "team celebration", "parade", "smiling kids", "sunny stadium", "medal ceremony"],
      avoid: ["horror", "dark alley", "sadness", "corporate boardroom"],
      direction: "vibrant outdoor event vlog energy, bright natural daylight, warm orange and sunny yellow accents, snappy joyful pace",
      fallbackQueries: ["sports event cheering", "running race track", "outdoor festival crowd", "team high five", "medal celebration outdoor"],
    },
    pacing: "fast",
    musicMood: "upbeat",
    subtitle: { preset: "box-rounded", effect: "slide", cardLen: "3", fontFamily: "K2D", bold: false, fontWeight: 600, fontSize: 60, textColor: "#FFFFFF", accentColor: "#FFE500", shadow: false, outline: false, outlineSize: 2, verticalPos: 76 },
    headlineHookPreset: "viral",
    highlightKeywords: true,
    statCards: true,
    sfxMode: "subtle",
    punchZoom: true,
    brollTransition: "cut",
    scriptTone: "เล่าสนุกเหมือนพาไปอยู่ในเหตุการณ์จริง แบ่งภารกิจชัดเจน เก็บโมเมนต์เรียลและตบท้ายอารมณ์ดี",
    storyDirector: {
      beatSync: true,
      defaultBpm: 126,
      keepColdOpenAudio: true,
      heroFreezeIntro: true,
      chapterPills: true,
      checklistPop: true,
      slowMoPeakShot: true,
      blooperTail: true,
      dualTikTokExportDefault: true,
    },
  },
  {
    id: "proud-moment-highlight",
    version: "v1.0.0",
    status: "active",
    thaiLabel: "ไฮไลต์ความประทับใจ",
    tagline: "เปิดตัวเท่ สโลว์โมชัน โมเมนต์ภูมิใจ",
    visualFormatId: "cinematic-realism",
    treatmentPresetId: "thai-human-drama",
    palette: ["#14121F", "#F472B6", "#FDE047"],
    personality: "อบอุ่น ภูมิใจ แสงสวย โฟกัสอารมณ์และรอยยิ้มจริง",
    stockMood: {
      queryToken: "celebration",
      positive: ["proud family", "applause", "stage spotlight", "trophy", "graduation", "warm hug", "smiling portrait", "confetti"],
      avoid: ["horror", "crime", "angry crowd", "dark factory"],
      direction: "heartwarming proud milestone highlight, golden daylight and soft bokeh, rose pink and warm gold accents, uplifting rhythm",
      fallbackQueries: ["family hug celebration", "crowd applause outdoor", "winner holding medal", "happy child smiling", "confetti celebration stage"],
    },
    pacing: "normal",
    musicMood: "upbeat",
    subtitle: { preset: "shadow", effect: "fade", cardLen: "3", fontFamily: "Pridi", bold: false, fontWeight: 600, fontSize: 60, textColor: "#FFFFFF", accentColor: "#FDE047", shadow: true, outline: false, outlineSize: 2, verticalPos: 76 },
    headlineHookPreset: "banner",
    highlightKeywords: true,
    statCards: true,
    sfxMode: "subtle",
    punchZoom: false,
    brollTransition: "cut",
    scriptTone: "เล่าด้วยความภูมิใจและอบอุ่น เปิดด้วยเสียงจริงของโมเมนต์สำคัญ ขยายจังหวะพีคให้น่าจดจำ",
    storyDirector: {
      beatSync: true,
      defaultBpm: 120,
      keepColdOpenAudio: true,
      heroFreezeIntro: true,
      chapterPills: false,
      checklistPop: true,
      slowMoPeakShot: true,
      blooperTail: true,
      dualTikTokExportDefault: true,
    },
  },
  {
    id: "product-beat-showcase",
    version: "v1.0.0",
    status: "active",
    thaiLabel: "รีวิวตัดไวตามบีต",
    tagline: "ตัดกระชับเข้าบีต ชูจุดเด่นขายคล่อง",
    visualFormatId: "cinematic-realism",
    treatmentPresetId: "premium-product-lifestyle",
    palette: ["#090D16", "#38BDF8", "#FFE500"],
    personality: "คมชัด ทันสมัย แสงสตูดิโอสดใส จังหวะกระฉับกระเฉง",
    stockMood: {
      queryToken: "showcase",
      positive: ["product showcase", "hands unboxing", "lifestyle gadget", "coffee bar", "modern studio", "fashion lookbook", "skincare bottle", "happy customer"],
      avoid: ["horror", "ruins", "sadness", "blurry"],
      direction: "crisp commercial beat-cut showcase, clean bright highlights, electric sky-blue and yellow accents, energetic pacing",
      fallbackQueries: ["hands unboxing product", "modern product studio", "coffee shop aesthetic", "skincare bottle closeup", "fashion street style"],
    },
    pacing: "fast",
    musicMood: "upbeat",
    subtitle: { preset: "box-rounded", effect: "quick", cardLen: "3", fontFamily: "Mitr", bold: false, fontWeight: 600, fontSize: 60, textColor: "#FFFFFF", accentColor: "#FFE500", shadow: false, outline: false, outlineSize: 2, verticalPos: 76 },
    headlineHookPreset: "stat-burst",
    highlightKeywords: true,
    statCards: true,
    sfxMode: "subtle",
    punchZoom: true,
    brollTransition: "cut",
    scriptTone: "เปิดด้วยจุดขายที่เห็นภาพทันที ไล่เช็กลิสต์จุดเด่นตามจังหวะเพลง ปิดด้วยคำชวนตัดสินใจสั้นกระชับ",
    storyDirector: {
      beatSync: true,
      defaultBpm: 128,
      keepColdOpenAudio: false,
      heroFreezeIntro: true,
      chapterPills: false,
      checklistPop: true,
      slowMoPeakShot: true,
      blooperTail: false,
      dualTikTokExportDefault: true,
    },
  },
  {
    id: "dark-story",
    version: "v1.0.0",
    status: "pending-benchmark",
    thaiLabel: "คดีดัง / เรื่องเล่าดาร์ก",
    tagline: "ดิบ มืด ตึงเครียด แบบเรื่องเล่าคดีดัง",
    visualFormatId: "cinematic-realism",
    treatmentPresetId: "dark-story-true-crime",
    palette: ["#0A0A0A", "#6B7280", "#B91C1C"],
    personality: "มืด ดิบ เทาเข้ม แดงเลือดเป็นจุดเน้น",
    stockMood: {
      queryToken: "dark",
      positive: ["dim room", "rain street", "police tape", "evidence", "old photo", "corridor", "CCTV", "silhouette"],
      avoid: ["bright", "smiling", "product", "cartoon"],
      direction: "raw grim true-crime mood, dim harsh lighting, dark gray and blood-red tones, tense unsettling energy",
      fallbackQueries: ["rainy city street", "police tape scene", "dim empty corridor", "old case file", "silhouette in doorway"],
    },
    pacing: "normal",
    musicMood: "ominous",
    subtitle: { preset: "bold-shadow", effect: "quick", cardLen: "2", fontFamily: "Kanit", bold: true, fontWeight: 900, fontSize: 66, textColor: "#FFFFFF", accentColor: "#B91C1C", shadow: true, outline: false, outlineSize: 2, verticalPos: 78 },
    headlineHookPreset: "news",
    highlightKeywords: true,
    statCards: false,
    sfxMode: "subtle",
    punchZoom: false,
    brollTransition: "cut",
    scriptTone: "เล่าเป็นไทม์ไลน์ ค่อย ๆ เปิดเงื่อนงำ ใช้ข้อเท็จจริง ไม่ตัดสินก่อนจบ",
  },
  {
    id: "politics",
    version: "v1.0.0",
    status: "pending-benchmark",
    thaiLabel: "เจาะประเด็นการเมือง",
    tagline: "จริงจัง เป็นกลาง เจาะประเด็นให้เห็นภาพ",
    visualFormatId: "cinematic-realism",
    treatmentPresetId: "political-commentary",
    palette: ["#1E293B", "#2563EB", "#F1F5F9"],
    personality: "น้ำเงินเข้ม เรียบ จริงจัง เป็นทางการ",
    stockMood: {
      queryToken: "editorial",
      positive: ["parliament", "flag", "podium", "city hall", "documents", "newspaper", "ballot", "rally wide shot"],
      avoid: ["cartoon", "horror", "celebrity faces", "product close-up"],
      direction: "serious formal editorial mood, flat even lighting, deep navy tones, measured deliberate pacing",
      fallbackQueries: ["parliament building exterior", "podium press conference", "city hall steps", "newspaper on desk", "rally wide shot"],
    },
    pacing: "normal",
    musicMood: "serious",
    subtitle: { preset: "news", effect: "quick", cardLen: "3", fontFamily: "Sarabun", bold: true, fontWeight: 900, fontSize: 62, textColor: "#FFFFFF", accentColor: "#2563EB", shadow: false, outline: false, outlineSize: 2, verticalPos: 76 },
    headlineHookPreset: "news",
    highlightKeywords: true,
    statCards: true,
    sfxMode: "none",
    punchZoom: false,
    brollTransition: "cut",
    scriptTone: "วางบริบทก่อน ให้ทั้งสองฝั่ง ใช้หลักฐาน สรุปผลกระทบต่อคนดู",
  },
  {
    id: "mystery",
    version: "v1.0.0",
    status: "pending-benchmark",
    thaiLabel: "ลึกลับ / ทฤษฎีสมคบคิด",
    tagline: "ลึกลับ ชวนสงสัย ค่อย ๆ เปิดปม",
    visualFormatId: "cinematic-realism",
    treatmentPresetId: "mystery-unexplained",
    palette: ["#061A1F", "#14B8A6", "#C89B3C"],
    personality: "เขียวน้ำเงินเข้ม แสงหมอก ทองหม่น ลึกลับ",
    stockMood: {
      queryToken: "mysterious",
      positive: ["fog", "night sky", "old map", "symbols", "ruins", "library", "files", "lantern"],
      avoid: ["bright office", "product", "smiling", "cartoon"],
      direction: "eerie foggy mysterious mood, dim diffused lighting, teal-green and muted gold tones, slow unsettled pacing",
      fallbackQueries: ["foggy night forest", "old paper map", "library archive shelves", "lantern in fog", "ancient ruins night"],
    },
    pacing: "slow",
    musicMood: "eerie",
    subtitle: { preset: "glow", effect: "fade", cardLen: "3", fontFamily: "Kanit", bold: false, fontWeight: 600, fontSize: 62, textColor: "#E5E7EB", accentColor: "#14B8A6", shadow: true, outline: false, outlineSize: 2, verticalPos: 78 },
    headlineHookPreset: "question-pill",
    highlightKeywords: true,
    statCards: false,
    sfxMode: "subtle",
    punchZoom: false,
    brollTransition: "dissolve",
    scriptTone: "ตั้งคำถามนำ เล่าหลักฐานทีละชิ้น ทิ้งปมให้คิดต่อ ไม่ฟันธง",
  },
  {
    id: "dharma",
    version: "v1.0.0",
    status: "pending-benchmark",
    thaiLabel: "นิทานธรรมะ",
    tagline: "สงบ อบอุ่น เรื่องเล่าธรรมะที่เข้าใจง่าย",
    visualFormatId: "simple-editorial-story",
    treatmentPresetId: "dharma-storytelling",
    palette: ["#7C2D12", "#D4A017", "#FFF7E6"],
    personality: "ทอง-น้ำตาลแดง แสงอุ่น สงบ เรียบง่าย",
    stockMood: {
      queryToken: "temple",
      positive: ["temple", "lotus", "candle", "golden light", "Buddha statue", "rice field", "morning mist", "offering"],
      avoid: ["horror", "nightlife", "violence", "product close-up"],
      direction: "calm warm dharma storytelling mood, soft golden temple light, gold and warm brown tones, gentle serene pace",
      fallbackQueries: ["buddha statue temple", "lotus flower candle", "rice field morning", "temple golden light", "monk offering ceremony"],
    },
    pacing: "slow",
    musicMood: "traditional",
    subtitle: { preset: "plain", effect: "fade", cardLen: "sentence", fontFamily: "Sarabun", bold: false, fontWeight: 600, fontSize: 58, textColor: "#FFF7E6", accentColor: "#D4A017", shadow: true, outline: false, outlineSize: 2, verticalPos: 50 },
    headlineHookPreset: "clean",
    highlightKeywords: false,
    statCards: false,
    sfxMode: "none",
    punchZoom: false,
    brollTransition: "dissolve",
    scriptTone: "เล่าอย่างสงบ ประโยคเรียบง่าย ปิดด้วยข้อคิดหนึ่งข้อ ไม่เทศนายาว",
  },
  {
    id: "motivation",
    version: "v1.0.0",
    status: "pending-benchmark",
    thaiLabel: "โมทิเวชันซีเนมาติก",
    tagline: "ทรงพลัง ซีเนมาติก ปลุกใจให้ลุกขึ้นทำ",
    visualFormatId: "cinematic-realism",
    treatmentPresetId: "stoic-motivation",
    palette: ["#0B1B2B", "#1D4ED8", "#E0B04A"],
    personality: "น้ำเงินเข้ม ทองอำพัน ยิ่งใหญ่ ซีเนมาติก",
    stockMood: {
      queryToken: "cinematic",
      positive: ["sunrise mountain", "ocean", "lone silhouette", "road", "city dawn", "storm clouds", "stars", "mountain summit"],
      avoid: ["cartoon", "product", "office meeting", "horror"],
      direction: "epic cinematic motivational mood, dramatic dawn lighting, deep navy and amber tones, building powerful energy",
      fallbackQueries: ["sunrise over mountain", "ocean waves sunrise", "lone figure silhouette", "empty road dawn", "storm clouds sky"],
    },
    pacing: "slow",
    musicMood: "epic",
    subtitle: { preset: "bold-shadow", effect: "fade", cardLen: "4", fontFamily: "Kanit", bold: true, fontWeight: 900, fontSize: 64, textColor: "#FFFFFF", accentColor: "#FFFFFF", shadow: true, outline: false, outlineSize: 2, verticalPos: 78 },
    headlineHookPreset: "viral",
    highlightKeywords: true,
    statCards: false,
    sfxMode: "subtle",
    punchZoom: true,
    brollTransition: "dissolve",
    scriptTone: "พูดตรงกับคนดู ประโยคสั้นหนักแน่น ค่อย ๆ ยกระดับ จบด้วยคำสั่งให้ลงมือ",
  },
] as const;

const STYLE_PACK_BY_ID = new Map(STYLE_PACKS.map((pack) => [pack.id, pack]));

export function stylePack(id: StylePackId): StylePack {
  const pack = STYLE_PACK_BY_ID.get(id);
  if (!pack) throw new Error(`Unknown Style Pack: ${id}`);
  return pack;
}

export function activeStylePacks(): readonly (StylePack & { id: ActiveStylePackId })[] {
  return STYLE_PACKS.filter(
    (pack): pack is StylePack & { id: ActiveStylePackId } => pack.status === "active",
  );
}

export function isStylePackId(value: unknown): value is StylePackId {
  return typeof value === "string" && (STYLE_PACK_IDS as readonly string[]).includes(value);
}

export function isActiveStylePackId(value: unknown): value is ActiveStylePackId {
  return typeof value === "string" && (ACTIVE_STYLE_PACK_IDS as readonly string[]).includes(value);
}

/** Merge a StylePack's subtitle visual preset with its video-editing subtitle flags
 * (`highlightKeywords`, `statCards`, `sfxMode`) for Editor & MCP job creation. */
export function stylePackSubtitlePreset(pack: StylePack): SubtitleStylePresetConfig {
  return {
    ...pack.subtitle,
    highlightKeywords: pack.highlightKeywords,
    statCards: pack.statCards,
    sfxMode: pack.sfxMode,
    look: CURRENT_LOOK,
  };
}

/** First ACTIVE pack using this Treatment; pending packs are never recommended. */
export function stylePackForTreatment(treatmentPresetId: string): StylePack | null {
  return STYLE_PACKS.find((pack) => pack.status === "active" && pack.treatmentPresetId === treatmentPresetId) ?? null;
}

/** The Style Pack a Content Preflight recommendation points at. The suggestion
 * is derived from the analysis, never chosen by the model.
 *
 * A Treatment does not identify a pack on its own: `expert-clarity` is shared
 * by `finance-clear` (clear-infographic) and `health-simple`
 * (simple-editorial-story), so `stylePackForTreatment` alone would hand every
 * health explainer the finance pack. The recommended Visual Format breaks that
 * tie; when it matches no ACTIVE pack for the Treatment the first one still
 * wins, and a Treatment with no ACTIVE pack suggests nothing at all. */
export function stylePackForRecommendation(input: {
  treatmentPresetId: string;
  visualFormatId?: string | null;
}): StylePack | null {
  const candidates = STYLE_PACKS.filter(
    (pack) => pack.status === "active" && pack.treatmentPresetId === input.treatmentPresetId,
  );
  if (candidates.length === 0) return null;
  return candidates.find((pack) => pack.visualFormatId === input.visualFormatId) ?? candidates[0];
}

export const PACING_CADENCE_MULTIPLIER: Record<PacingLevel, number> = {
  slow: 1.6,
  normal: 1,
  fast: 0.7,
};

export const PACING_MIN_HOLD_SEC: Record<PacingLevel, number> = {
  slow: 6,
  normal: 4,
  fast: 2.5,
};
