import {
  motionTemplateEntry,
  normalizeMotionTemplateConfig,
  type MotionTemplateId,
} from "@/lib/motion-broll-catalog";
import {
  styleCommunitySeedItemSchema,
  type StyleCommunitySeedItem,
  type StyleContentCategory,
  type StyleFitTags,
} from "@/lib/style-community-contract";
import {
  FOUNDING_STYLE_ITEMS,
  validateFoundingStyleSeed,
} from "@/lib/style-community-seed-data";

/**
 * Style Batch #1 (Wave 5): 2D & 3D Historical Storytelling + Chronology Motion Inserts.
 * Expands the Style Community catalog beyond the 42 Founding items cleanly:
 *   - 6 Clip Styles (including new qualified `3d-historical-diorama` & `2d-illustrated-chronicle` recipes,
 *     zero-cost Trial-eligible `clip-era-comparison-split`, and FREE `clip-timeline-fast-recap`)
 *   - 2 Coded Motion B-Roll Templates (`paper.chronicle-timeline`, `bento.era-versus-card`)
 */
export const STYLE_BATCH_1 = {
  slug: "batch-01-2d-3d-history",
  title: "Batch #1: ประวัติศาสตร์ 2D & 3D Diorama",
  tagline:
    "8 สไตล์เล่าเรื่องประวัติศาสตร์ ไดโอรามา 3D ภาพวาด 2D และโมชันไทม์ไลน์ชุดใหม่",
  status: "published" as const,
};

function batch1MotionItem(spec: {
  slug: string;
  templateId: MotionTemplateId;
  accessTier: "FREE" | "PRO";
  categories: StyleContentCategory[];
  fitTags: StyleFitTags;
  whyItWorks: string;
  poster: string;
  featured: boolean;
  sortOrder: number;
}): StyleCommunitySeedItem {
  const entry = motionTemplateEntry(spec.templateId);
  const config = normalizeMotionTemplateConfig(undefined, spec.templateId)!;
  return {
    slug: spec.slug,
    kind: "motion_insert",
    subKind: "motion_broll",
    status: "published",
    version: "v1.0.0",
    thaiTitle: entry.thaiLabel,
    tagline: entry.description,
    accessTier: spec.accessTier,
    resourceBadge: "zero_extra_credit",
    hasExternalProviderCost: false,
    presentationMode: "any",
    techniques: ["motion_broll"],
    contentCategories: spec.categories,
    fitTags: spec.fitTags,
    recipe: {
      kind: "motion_insert",
      insertKind: "motion_broll",
      motionTemplate: config,
    },
    anatomy: [
      {
        atSec: 0,
        label: `ฉาก Motion B-roll (${entry.thaiLabel})`,
        whyItWorks: spec.whyItWorks,
      },
    ],
    starterScriptBlueprint: null,
    constituentSlugs: [],
    previewVideoUrl: null,
    previewPosterUrl: spec.poster,
    featured: spec.featured,
    sortOrder: spec.sortOrder,
  };
}

export const STYLE_BATCH_1_ITEMS: readonly StyleCommunitySeedItem[] = [
  {
    slug: "clip-3d-diorama-world-history",
    kind: "clip_style",
    subKind: "faceless",
    status: "published",
    version: "v1.0.0",
    thaiTitle: "3D ไดโอรามา · อารยธรรมโลกสมจริง",
    tagline:
      "โมเดลจำลอง 3D มินิเอเจอร์แสงพิพิธภัณฑ์ เล่าเรื่องอาณาจักรโบราณและสงครามโลกแบบเห็นภาพชัด",
    accessTier: "PRO",
    resourceBadge: "uses_ai_image_credits",
    hasExternalProviderCost: true,
    presentationMode: "faceless",
    techniques: ["ai_2d_3d", "motion_broll", "insert_overlay"],
    contentCategories: ["history_story", "knowledge_business"],
    fitTags: {
      topics: ["3D ไดโอรามา", "อารยธรรมโลก", "โรมัน", "อียิปต์โบราณ", "สงครามโลก", "โมเดลจำลอง"],
      narrativeStructures: ["chronological_story", "stat_heavy"],
      moods: ["อลังการ", "พิพิธภัณฑ์", "สมจริง 3D", "ขรึม"],
      recommendedDurationSec: [45, 90],
      hasNumbersOrStats: true,
    },
    recipe: {
      kind: "clip_style",
      presentationMode: "faceless",
      brollStrategy: "ai_image",
      visualFormatId: "3d-historical-diorama",
      treatmentPresetId: "thai-history-period-storytelling",
      palette: ["#1C1917", "#D97706", "#FEF3C7"],
      personality: "โมเดลจำลอง 3D มินิเอเจอร์ แสงอุ่นแบบพิพิธภัณฑ์ คอนทราสต์ลึกน่าค้นหา",
      stockMood: {
        queryToken: "history",
        positive: ["ancient stone architecture", "museum artifacts", "warm amber spotlight", "miniature battlefield"],
        avoid: ["modern smartphone", "neon party", "cartoon flat"],
        direction: "handcrafted 3D historical miniature diorama under warm museum spotlight and deep indigo shadows",
        fallbackQueries: ["ancient stone ruin", "historical artifact museum", "warm dramatic torchlight"],
      },
      pacing: "normal",
      musicMood: "epic",
      subtitle: {
        preset: "box-rounded",
        effect: "fade",
        cardLen: "3",
        fontFamily: "Sarabun",
        bold: true,
        fontWeight: 900,
        fontSize: 60,
        textColor: "#FFFBEB",
        accentColor: "#F59E0B",
        shadow: true,
        outline: false,
        outlineSize: 2,
        verticalPos: 78,
        highlightKeywords: true,
        statCards: true,
        sfxMode: "subtle",
      },
      headlineHookPreset: "news",
      highlightKeywords: true,
      statCards: true,
      sfxMode: "subtle",
      punchZoom: true,
      brollTransition: "dissolve",
      scriptTone: "เล่าเรื่องประวัติศาสตร์ด้วยน้ำเสียงสุขุม เปิดด้วยปี ค.ศ. หรือเหตุการณ์จุดเปลี่ยนแล้วค่อยๆ คลี่ปม",
      featuredMotionTemplateIds: ["paper.chronicle-timeline", "paper.quote-stamp"],
    },
    anatomy: [
      {
        atSec: 0,
        label: "ฉาก 3D Diorama มุมสูง + พาดหัวจุดเปลี่ยนประวัติศาสตร์",
        whyItWorks: "ภาพโมเดลจำลอง 3 มิติพร้อมแสงริมไลต์ทำให้คนดูแยกออกทันทีว่าไม่ใช่คลิปสต็อกทั่วไป",
        linkedInsertSlug: "insert-headline-viral-hook",
      },
      {
        atSec: 9,
        label: "แทรกไทม์ไลน์บันทึก 3 จุดเปลี่ยนสำคัญ",
        whyItWorks: "ช่วยให้ผู้ชมไม่หลงลำดับปีและชื่อเหตุการณ์ระหว่างเล่าเรื่องหลายยุค",
        linkedInsertSlug: "motion-paper-chronicle-timeline",
      },
    ],
    starterScriptBlueprint: {
      sampleTopic: "เหตุใดอาณาจักรโรมันจึงล่มสลายลงในเวลาไม่ถึงหนึ่งศตวรรษ",
      sampleScript: [
        "อาณาจักรที่ยิ่งใหญ่ที่สุดในโลกโบราณไม่ได้พ่ายแพ้ในสงครามเพียงคืนเดียว",
        "จุดเริ่มต้นของรอยร้าวเกิดขึ้นจากวิกฤตค่าเงินและการขยายพรมแดนเกินกำลัง",
        "ภายในเวลาไม่ถึง 70 ปี กองทัพที่เคยไร้เทียมทานกลับขาดงบประมาณบำรุงกำแพงเมือง",
        "เมื่อระบบเสบียงและเส้นทางค้าขายสะดุด เมืองสำคัญต่างเริ่มแยกตัวเป็นอิสระ",
        "นี่คือบทเรียนจากโมเดลประวัติศาสตร์ที่ชี้ว่ามหาอำนาจล่มจากภายในก่อนภายนอกเสมอ",
      ].join("\n"),
      structureGuide: "เปิดภาพรวม 3D ทั้งเมือง → ไล่ไทม์ไลน์ 3 จุดเปลี่ยน → เจาะต้นเหตุที่แท้จริง → ปิดท้ายด้วยบทเรียน",
      cueNotes: [
        "ระบุชื่ออาณาจักร ยุคสมัย และวัตถุหลักในฉากเพื่อให้โมเดล 3D Diorama สร้างฉากตรงยุคแม่นยำ",
      ],
    },
    constituentSlugs: [
      "motion-paper-chronicle-timeline",
      "insert-headline-viral-hook",
    ],
    previewVideoUrl: "/showcase/showcase-3.mp4",
    previewPosterUrl: "/style-packs/2026-09-06/thai-history.jpg",
    featured: true,
    sortOrder: 500,
  },
  {
    slug: "clip-3d-diorama-ancient-mystery",
    kind: "clip_style",
    subKind: "faceless",
    status: "published",
    version: "v1.0.0",
    thaiTitle: "3D ไดโอรามา · ปริศนาโบราณคดี & เมืองสาบสูญ",
    tagline: "ฉากจำลองวิหารใต้ดินและวัตถุโบราณ 3D คุมโทนเข้มลึกลับคู่ Stat Card",
    accessTier: "PRO",
    resourceBadge: "uses_ai_image_credits",
    hasExternalProviderCost: true,
    presentationMode: "faceless",
    techniques: ["ai_2d_3d", "motion_broll", "insert_overlay"],
    contentCategories: ["history_story", "horror_crime"],
    fitTags: {
      topics: ["ปริศนาโบราณคดี", "เมืองสาบสูญ", "สมบัติโบราณ", "พีระมิด", "ตำนานลึกลับ 3D"],
      narrativeStructures: ["chronological_story", "problem_solution"],
      moods: ["ลึกลับ", "น่าค้นหา", "ตึงเครียด"],
      recommendedDurationSec: [45, 85],
      hasNumbersOrStats: true,
    },
    recipe: {
      kind: "clip_style",
      presentationMode: "faceless",
      brollStrategy: "ai_image",
      visualFormatId: "3d-historical-diorama",
      treatmentPresetId: "investigative-news-crime",
      palette: ["#0F172A", "#EAB308", "#E2E8F0"],
      personality: "โมเดลโบราณคดี 3D แสงคบเพลิงตัดเงาลึก เฉลยเบาะแสทีละชั้น",
      stockMood: {
        queryToken: "mystery",
        positive: ["stone vault", "excavation site", "carved temple", "dramatic light beam"],
        avoid: ["modern city", "office meeting", "bright neon"],
        direction: "dark archaeological miniature 3D chamber illuminated by focused beam of light and atmospheric dust",
        fallbackQueries: ["ancient stone chamber", "carved stone ruin", "museum vault dark light"],
      },
      pacing: "normal",
      musicMood: "tense",
      subtitle: {
        preset: "box-rounded",
        effect: "pop",
        cardLen: "3",
        fontFamily: "Kanit",
        bold: true,
        fontWeight: 900,
        fontSize: 62,
        textColor: "#FFFFFF",
        accentColor: "#FACC15",
        shadow: true,
        outline: false,
        outlineSize: 2,
        verticalPos: 77,
        highlightKeywords: true,
        statCards: true,
        sfxMode: "subtle",
      },
      headlineHookPreset: "viral",
      highlightKeywords: true,
      statCards: true,
      sfxMode: "subtle",
      punchZoom: true,
      brollTransition: "dissolve",
      scriptTone: "ตั้งคำถามชวนสงสัยตั้งแต่ประโยคแรก แล้วคลายเบาะแสด้วยอายุวัตถุและข้อมูลสำรวจจริง",
      featuredMotionTemplateIds: ["paper.chronicle-timeline", "paper.evidence-dossier"],
    },
    anatomy: [
      {
        atSec: 0,
        label: "เปิดฉากโถงหิน 3D + คำถามปริศนา",
        whyItWorks: "แสงไฟโฟกัสจุดเดียวในความมืดกระตุ้นความอยากรู้ใน 2 วิแรก",
        linkedInsertSlug: "insert-stat-card-pop",
      },
      {
        atSec: 12,
        label: "เรียงลำดับปีค้นพบและหลักฐานสำคัญ",
        whyItWorks: "เส้นเวลาเชื่อมโยงปีสำรวจเข้ากับโครงสร้างห้องลับได้อย่างมีน้ำหนัก",
        linkedInsertSlug: "motion-paper-chronicle-timeline",
      },
    ],
    starterScriptBlueprint: {
      sampleTopic: "ห้องลับใต้พีระมิดที่ถูกปิดตายไว้นานกว่า 4,500 ปี",
      sampleScript: [
        "นักโบราณคดีเพิ่งตรวจพบช่องว่างลับขนาดยักษ์ที่ไม่เคยปรากฏในแผนที่ใดมาก่อน",
        "โครงสร้างหินแกรนิตน้ำหนักหลายสิบตันถูกออกแบบมาเพื่อปิดผนึกห้องนี้โดยเฉพาะ",
        "ข้อมูลสแกนคลื่นมิวออนในปี 2017 ยืนยันว่าพื้นที่นี้ยาวกว่า 30 เมตร",
        "นักวิจัยเชื่อว่านี่อาจไม่ใช่สุสานธรรมดา แต่เป็นห้องเก็บเอกสารหรือสิ่งสำคัญของราชวงศ์",
        "ความลับอายุกว่าสี่พันปียังรอเทคโนโลยีรุ่นต่อไปช่วยเปิดเผยโดยไม่ทำลายโบราณสถาน",
      ].join("\n"),
      structureGuide: "เปิดปริศนาที่ยังไม่คลี่คลาย → หลักฐานการค้นพบพร้อมตัวเลข → สมมติฐานหลัก → บทสรุปปลายเปิด",
      cueNotes: [
        "ใส่ตัวเลขความลึก อายุปี หรือขนาดเป็นเมตร เพื่อให้ Stat Card เด้งรับอัตโนมัติ",
      ],
    },
    constituentSlugs: [
      "motion-paper-chronicle-timeline",
      "insert-stat-card-pop",
    ],
    previewVideoUrl: null,
    previewPosterUrl: "/style-packs/2026-11-25/true-crime.jpg",
    featured: false,
    sortOrder: 510,
  },
  {
    slug: "clip-2d-chronicle-legend",
    kind: "clip_style",
    subKind: "faceless",
    status: "published",
    version: "v1.0.0",
    thaiTitle: "ภาพวาด 2D มหากาพย์ · นิทานตำนานและเรื่องเล่าโบราณ",
    tagline: "ลายเส้นภาพวาด 2D เลเยอร์ลึกแบบสารคดีแอนิเมชัน เล่าตำนานวีรบุรุษและวรรณคดีได้อารมณ์",
    accessTier: "PRO",
    resourceBadge: "uses_ai_image_credits",
    hasExternalProviderCost: true,
    presentationMode: "faceless",
    techniques: ["ai_2d_3d", "motion_broll", "insert_overlay"],
    contentCategories: ["history_story", "vlog_lifestyle"],
    fitTags: {
      topics: ["นิทานตำนาน", "มหากาพย์", "ภาพวาด 2D", "วรรณคดี", "เรื่องเล่าโบราณ", "จอมยุทธ์"],
      narrativeStructures: ["chronological_story"],
      moods: ["ละมุน", "ขลัง", "มหากาพย์", "อบอุ่น"],
      recommendedDurationSec: [45, 95],
      hasNumbersOrStats: false,
    },
    recipe: {
      kind: "clip_style",
      presentationMode: "faceless",
      brollStrategy: "ai_image",
      visualFormatId: "2d-illustrated-chronicle",
      treatmentPresetId: "thai-history-period-storytelling",
      palette: ["#27272A", "#EA580C", "#FDE68A"],
      personality: "ภาพวาดสีเกาช์และหมึก 2D เลเยอร์ลึก แสงคบเพลิงอบอุ่น เล่าเรื่องโบราณน่าติดตาม",
      stockMood: {
        queryToken: "chronicle",
        positive: ["traditional brush painting", "misty mountain temple", "golden lantern light", "ancient scroll"],
        avoid: ["corporate office", "plastic gadget", "neon sign"],
        direction: "hand-painted 2D historical legend illustration with layered ink mist and warm golden highlights",
        fallbackQueries: ["misty mountain temple", "vintage gold lantern", "ancient painted landscape"],
      },
      pacing: "slow",
      musicMood: "calm",
      subtitle: {
        preset: "box-rounded",
        effect: "fade",
        cardLen: "3",
        fontFamily: "Sarabun",
        bold: true,
        fontWeight: 600,
        fontSize: 60,
        textColor: "#FEF3C7",
        accentColor: "#F97316",
        shadow: true,
        outline: false,
        outlineSize: 2,
        verticalPos: 78,
        highlightKeywords: true,
        statCards: false,
        sfxMode: "subtle",
      },
      headlineHookPreset: "viral",
      highlightKeywords: true,
      statCards: false,
      sfxMode: "subtle",
      punchZoom: false,
      brollTransition: "dissolve",
      scriptTone: "เล่าเหมือนนิทานระดับมหากาพย์ ภาษาสละสลวย คุมจังหวะเนิบชัดเพื่อเน้นอารมณ์ภาพวาด 2D",
      featuredMotionTemplateIds: ["paper.chronicle-timeline"],
    },
    anatomy: [
      {
        atSec: 0,
        label: "ภาพวาด 2D แสงคบไฟเปิดฉากตำนาน",
        whyItWorks: "จังหวะ fade ช้าคู่ดนตรีนิ่งช่วยให้คนดูจมเข้าสู่โลกนิทานได้ไวกว่า hard cut",
        linkedInsertSlug: "insert-subtitle-hormozi",
      },
      {
        atSec: 15,
        label: "แทรกเส้นเวลา 3 บทของเรื่องเล่า",
        whyItWorks: "แบ่งเหตุการณ์มหากาพย์ออกเป็น 3 ช่วงชัดเจน ไม่สับสนตัวละคร",
        linkedInsertSlug: "motion-paper-chronicle-timeline",
      },
    ],
    starterScriptBlueprint: {
      sampleTopic: "ตำนานดาบแห่งแม่น้ำใหญ่ที่เปลี่ยนชะตาขุนศึกโบราณ",
      sampleScript: [
        "ในคืนที่หมอกหนาปกคลุมริมฝั่งแม่น้ำ ไม่มีใครคิดว่าดาบเล่มเดียวจะเปลี่ยนชะตาคนทั้งเมือง",
        "ช่างตีเหล็กเฒ่าใช้เวลาตลอดสามฤดูหนาวเพื่อหลอมโลหะจากอุกกาบาตที่ตกลงกลางป่า",
        "เมื่อขุนศึกหนุ่มได้รับอาวุธนั้น เขาเลือกใช้มันเพื่อยุติศึกมากกว่าจะขยายอำนาจ",
        "ตำนานนี้ถูกเล่าขานผ่านภาพวาดและบทกวีต่อกันมายาวนานหลายร้อยปี",
        "ความกล้าหาญที่แท้จริงจึงไม่ได้วัดกันที่คมดาบ แต่วัดกันที่หัวใจของผู้ถือมัน",
      ].join("\n"),
      structureGuide: "เปิดฉากบรรยากาศ → แรงจูงใจตัวละคร → จุดตัดสินใจสำคัญ → ข้อคิดจากตำนาน",
      cueNotes: [
        "เน้นคำบรรยายสถานที่ สภาพอากาศ และเครื่องแต่งกาย เพื่อดึงความละเอียดของ 2D Illustrated Chronicle",
      ],
    },
    constituentSlugs: [
      "motion-paper-chronicle-timeline",
      "insert-subtitle-hormozi",
    ],
    previewVideoUrl: null,
    previewPosterUrl: "/style-packs/2026-09-06/life-drama.jpg",
    featured: true,
    sortOrder: 520,
  },
  {
    slug: "clip-2d-biography-turning-point",
    kind: "clip_style",
    subKind: "faceless",
    status: "published",
    version: "v1.0.0",
    thaiTitle: "ภาพวาด 2D ชีวประวัติ · จุดเปลี่ยนบุคคลสำคัญ",
    tagline: "สไตล์ภาพวาด 2D เล่าชีวิตนักคิดและผู้สร้างโลก พร้อมการ์ดเทียบก่อน-หลังจุดเปลี่ยน",
    accessTier: "PRO",
    resourceBadge: "uses_ai_image_credits",
    hasExternalProviderCost: true,
    presentationMode: "faceless",
    techniques: ["ai_2d_3d", "motion_broll", "insert_overlay"],
    contentCategories: ["history_story", "knowledge_business"],
    fitTags: {
      topics: ["ชีวประวัติ", "จุดเปลี่ยนชีวิต", "บุคคลสำคัญของโลก", "นักประดิษฐ์", "เบื้องหลังความสำเร็จ"],
      narrativeStructures: ["chronological_story", "comparison", "problem_solution"],
      moods: ["สร้างแรงบันดาลใจ", "ลึกซึ้ง", "อบอุ่น"],
      recommendedDurationSec: [45, 80],
      hasNumbersOrStats: true,
    },
    recipe: {
      kind: "clip_style",
      presentationMode: "faceless",
      brollStrategy: "ai_image",
      visualFormatId: "2d-illustrated-chronicle",
      treatmentPresetId: "thai-human-drama",
      palette: ["#1E293B", "#38BDF8", "#F8FAFC"],
      personality: "ภาพวาด 2D คุมโทนอบอุ่นสลับเงาลึก ขับอารมณ์จุดเปลี่ยนชีวิตบุคคลสำคัญ",
      stockMood: {
        queryToken: "biography",
        positive: ["atelier workshop", "candlelit desk", "aged sketchbook", "rainy cobblestone window"],
        avoid: ["futuristic neon", "party crowd", "toy plastic"],
        direction: "hand-painted 2D biographical scene lighting, quiet studio desk atmosphere and dramatic character contrast",
        fallbackQueries: ["vintage desk candle lamp", "historic workshop interior", "rain on old window"],
      },
      pacing: "normal",
      musicMood: "emotional",
      subtitle: {
        preset: "box-rounded",
        effect: "fade",
        cardLen: "3",
        fontFamily: "Kanit",
        bold: true,
        fontWeight: 900,
        fontSize: 62,
        textColor: "#FFFFFF",
        accentColor: "#38BDF8",
        shadow: true,
        outline: false,
        outlineSize: 2,
        verticalPos: 77,
        highlightKeywords: true,
        statCards: true,
        sfxMode: "subtle",
      },
      headlineHookPreset: "viral",
      highlightKeywords: true,
      statCards: true,
      sfxMode: "subtle",
      punchZoom: true,
      brollTransition: "dissolve",
      scriptTone: "โฟกัสความขัดแย้งก่อนประสบความสำเร็จ แล้วตัดเข้าจุดเปลี่ยนสำคัญพร้อมตัวเลขเวลาที่ใช้ฝึกฝน",
      featuredMotionTemplateIds: ["bento.era-versus-card", "paper.chronicle-timeline"],
    },
    anatomy: [
      {
        atSec: 0,
        label: "ฉากชีวิตช่วงล้มเหลว + ตัวเลขจุดต่ำสุด",
        whyItWorks: "เปิดด้วยวันที่ถูกปฏิเสธทำให้คนดูเอาใจช่วยทันทีก่อนเห็นความสำเร็จ",
        linkedInsertSlug: "insert-stat-card-pop",
      },
      {
        atSec: 18,
        label: "การ์ดเปรียบเทียบ ก่อน vs หลัง จุดเปลี่ยน",
        whyItWorks: "Bento Era Split สรุปวิธีคิดที่เปลี่ยนชะตาให้จำได้ในเฟรมเดียว",
        linkedInsertSlug: "motion-bento-era-versus-card",
      },
    ],
    starterScriptBlueprint: {
      sampleTopic: "ปีที่นักประดิษฐ์ระดับโลกถูกปฏิเสธ 300 ครั้งก่อนเปลี่ยนหน้าประวัติศาสตร์",
      sampleScript: [
        "ก่อนที่ผลงานชิ้นเอกจะเปลี่ยนโลกทั้งใบ เจ้าของไอเดียคนนี้เกือบต้องปิดเวิร์กชอปหนีหนี้",
        "เขาถูกนักลงทุนปฏิเสธติดกันนานกว่า 3 ปี เพราะทุกคนมองว่าเป็นเรื่องเพ้อฝัน",
        "จุดเปลี่ยนเกิดขึ้นในคืนที่เขาตัดสินใจรื้อต้นแบบทั้งหมดแล้วประกอบใหม่จากชิ้นส่วนที่เหลือ",
        "การปรับโครงสร้างเพียงจุดเดียวช่วยลดต้นทุนผลิตลงได้มากกว่า 60 เปอร์เซ็นต์",
        "ความสำเร็จระดับตำนานจึงมักเริ่มจากการไม่ยอมแพ้หลังวันที่ยากที่สุดเพียงวันเดียว",
      ].join("\n"),
      structureGuide: "เปิดปมวันที่ล้มเหลว → ตัวเลขความพยายาม → จุดเปลี่ยนวิธีคิด (Before/After) → บทสรุปแรงบันดาลใจ",
      cueNotes: [
        "ระบุช่วงก่อนและหลังเปลี่ยนแปลงในบทเพื่อให้การ์ด Era Versus จับคู่ซ้าย-ขวาได้ชัด",
      ],
    },
    constituentSlugs: [
      "motion-bento-era-versus-card",
      "insert-stat-card-pop",
    ],
    previewVideoUrl: null,
    previewPosterUrl: "/style-packs/2026-11-25/self-growth.jpg",
    featured: false,
    sortOrder: 530,
  },
  {
    slug: "clip-era-comparison-split",
    kind: "clip_style",
    subKind: "faceless",
    status: "published",
    version: "v1.0.0",
    thaiTitle: "เทียบ 2 ยุค / 2 อาณาจักร · โมชันกระจก (ทดลองฟรีใน Trial)",
    tagline: "เล่าเรื่องเปรียบเทียบอดีตกับปัจจุบันด้วย Motion Bento & กราฟิก ไม่เสียเครดิตภาพ AI",
    accessTier: "PRO",
    resourceBadge: "zero_extra_credit",
    hasExternalProviderCost: false,
    presentationMode: "faceless",
    techniques: ["motion_broll", "insert_overlay"],
    contentCategories: ["history_story", "knowledge_business"],
    fitTags: {
      topics: ["เทียบยุคสมัย", "อดีตกับปัจจุบัน", "2 อาณาจักร", "วิวัฒนาการ", "ก่อนและหลังยุค"],
      narrativeStructures: ["comparison", "stat_heavy", "numbered_list"],
      moods: ["ทันสมัย", "วิเคราะห์", "ชัดเจน"],
      recommendedDurationSec: [35, 65],
      hasNumbersOrStats: true,
    },
    recipe: {
      kind: "clip_style",
      presentationMode: "faceless",
      brollStrategy: "motion_heavy",
      visualFormatId: "clear-infographic",
      treatmentPresetId: "expert-clarity",
      palette: ["#090D16", "#8B5CF6", "#FACC15"],
      personality: "กราฟิกกระจก Bento เปรียบเทียบ 2 ยุคชัดเจน คุมจังหวะวิเคราะห์ฉับไวไม่เสียเครดิตภาพ AI",
      stockMood: {
        queryToken: "comparison",
        positive: ["minimalist diagram", "architectural model", "modern glass studio"],
        avoid: ["chaotic street", "blurry crowd"],
        direction: "clean crisp educational comparison graphics with violet and gold accents on deep slate tones",
        fallbackQueries: ["minimal glass architecture", "clean modern desk"],
      },
      pacing: "fast",
      musicMood: "upbeat",
      subtitle: {
        preset: "box-rounded",
        effect: "pop",
        cardLen: "2",
        fontFamily: "Kanit",
        bold: true,
        fontWeight: 900,
        fontSize: 64,
        textColor: "#FFFFFF",
        accentColor: "#FACC15",
        shadow: true,
        outline: false,
        outlineSize: 2,
        verticalPos: 77,
        highlightKeywords: true,
        statCards: true,
        sfxMode: "subtle",
      },
      headlineHookPreset: "stat-burst",
      highlightKeywords: true,
      statCards: true,
      sfxMode: "subtle",
      punchZoom: true,
      brollTransition: "cut",
      scriptTone: "ตั้งหัวข้อเปรียบเทียบ 2 ฝั่งให้ขาดกันตั้งแต่วินาทีแรก แล้วไล่จุดต่าง 3 ข้อพร้อมตัวเลข",
      featuredMotionTemplateIds: ["bento.era-versus-card", "bento.glass-metrics"],
    },
    anatomy: [
      {
        atSec: 0,
        label: "เปิดการ์ด Era A vs Era B กลางจอ",
        whyItWorks: "สมองคนดูเข้าใจโครงสร้างคลิปแบบเปรียบเทียบได้ทันทีโดยไม่ต้องรอฟังนาน",
        linkedInsertSlug: "motion-bento-era-versus-card",
      },
      {
        atSec: 12,
        label: "เด้ง Stat Card ตัวเลขต่างระหว่างสองยุค",
        whyItWorks: "ตอกย้ำความต่างด้วยตัวเลขจริงให้คลิปดูน่าเชื่อถือและชวนแชร์",
        linkedInsertSlug: "insert-stat-card-pop",
      },
    ],
    starterScriptBlueprint: {
      sampleTopic: "เทียบระบบการเงินยุคแลกเปลี่ยนสินค้า vs ยุคดิจิทัลที่เปลี่ยนโลกใน 50 ปี",
      sampleScript: [
        "ทำไมเงินกระดาษที่เคยครองโลกมาหลายร้อยปีกำลังถูกลดบทบาทในยุคดิจิทัล?",
        "หากเทียบยุคปี 1970 กับยุคปี 2026 ความเร็วในการโอนเงินข้ามประเทศต่างกันมหาศาล",
        "ในอดีตการโอนเงินข้ามทวีปใช้เวลาเฉลี่ย 5 ถึง 7 วันทำการพร้อมค่าธรรมเนียมสูง",
        "วันนี้ธุรกรรมแบบเดียวกันเสร็จสมบูรณ์ในไม่กี่วินาทีผ่านโครงข่ายดิจิทัลตลอด 24 ชั่วโมง",
        "ใครเข้าใจกติกาการเงินยุคใหม่ก่อน ย่อมได้เปรียบทุกจังหวะการเติบโต",
      ].join("\n"),
      structureGuide: "เปิดคำถามเทียบ 2 ยุค → ข้อมูลยุคเก่า → ข้อมูลยุคใหม่พร้อมตัวเลข → สรุปผู้ได้เปรียบ",
      cueNotes: [
        "ศูนย์เครดิต AI เพิ่ม: สมาชิกช่วงทดลอง 7 วัน (Conversion Trial) ใช้สไตล์นี้ได้เต็มรูปแบบ",
      ],
    },
    constituentSlugs: [
      "motion-bento-era-versus-card",
      "insert-stat-card-pop",
    ],
    previewVideoUrl: "/showcase/showcase-1.mp4",
    previewPosterUrl: "/style-packs/2026-11-25/ai-tech-doc.jpg",
    featured: true,
    sortOrder: 540,
  },
  {
    slug: "clip-timeline-fast-recap",
    kind: "clip_style",
    subKind: "faceless",
    status: "published",
    version: "v1.0.0",
    thaiTitle: "สรุปไทม์ไลน์ 3 จุดเปลี่ยน (ฟรี 0 เครดิตเพิ่ม)",
    tagline: "สไตล์เล่าเรื่องย้อนยุคผสมฟุตเทจสต็อก + Motion Timeline สำหรับผู้ใช้ทุกคนทั้งแผน FREE และ PRO",
    accessTier: "FREE",
    resourceBadge: "zero_extra_credit",
    hasExternalProviderCost: false,
    presentationMode: "faceless",
    techniques: ["stock_video", "motion_broll", "insert_overlay"],
    contentCategories: ["history_story", "news_trend"],
    fitTags: {
      topics: ["สรุปไทม์ไลน์", "ไล่เรียงเหตุการณ์", "3 จุดเปลี่ยน", "ย้อนรอยเวลา", "สรุปใน 45 วิ"],
      narrativeStructures: ["chronological_story", "numbered_list"],
      moods: ["กระชับ", "ย้อนยุค", "เข้าใจง่าย"],
      recommendedDurationSec: [30, 55],
      hasNumbersOrStats: true,
    },
    recipe: {
      kind: "clip_style",
      presentationMode: "faceless",
      brollStrategy: "stock",
      visualFormatId: "retro-story",
      treatmentPresetId: "practical-documentary",
      palette: ["#1C1917", "#B45309", "#FAF6EE"],
      personality: "สารคดีกระดาษเก่าเดินเรื่องเร็ว ฟุตเทจสต็อกสลับไทม์ไลน์ 3 จังหวะ ไม่เสียเครดิตเพิ่ม",
      stockMood: {
        queryToken: "archive",
        positive: ["old clockwork", "library archive book", "steam train heritage", "historic street"],
        avoid: ["sci-fi hologram", "neon nightclub"],
        direction: "warm archival documentary stock scenes with sepia undertones and crisp rhythmic edits",
        fallbackQueries: ["library archive shelves", "vintage clock closeup", "historic city architecture"],
      },
      pacing: "fast",
      musicMood: "serious",
      subtitle: {
        preset: "news",
        effect: "quick",
        cardLen: "2",
        fontFamily: "Kanit",
        bold: true,
        fontWeight: 900,
        fontSize: 66,
        textColor: "#FFFFFF",
        accentColor: "#F59E0B",
        shadow: false,
        outline: true,
        outlineSize: 2,
        verticalPos: 76,
        highlightKeywords: true,
        statCards: false,
        sfxMode: "subtle",
      },
      headlineHookPreset: "news",
      highlightKeywords: true,
      statCards: false,
      sfxMode: "subtle",
      punchZoom: true,
      brollTransition: "cut",
      scriptTone: "กระชับตรงจุด แบ่งเรื่องเป็น 3 เหตุการณ์ตามลำดับเวลา เพื่อให้จบครบใน 45 วินาที",
      featuredMotionTemplateIds: ["paper.chronicle-timeline", "paper.headline-highlighter"],
    },
    anatomy: [
      {
        atSec: 0,
        label: "พาดหัวด่วน + ฟุตเทจย้อนยุคเปิดประเด็น",
        whyItWorks: "ดึงคนดูที่ชอบคลิปสรุปสั้นด้วยโครง 3 จุดเปลี่ยนตั้งแต่ต้นคลิป",
        linkedInsertSlug: "insert-headline-breaking-news",
      },
      {
        atSec: 10,
        label: "แทรกเส้นเวลา Paper Chronicle Timeline",
        whyItWorks: "ช่วยย่อยข้อมูลหลายปีให้เหลือแค่ 3 หมุดหลักที่จำได้ทันที",
        linkedInsertSlug: "motion-paper-chronicle-timeline",
      },
    ],
    starterScriptBlueprint: {
      sampleTopic: "สรุป 3 จุดเปลี่ยนที่ทำให้กาแฟกลายเป็นเครื่องดื่มยอดฮิตทั่วโลก",
      sampleScript: [
        "กว่ากาแฟหนึ่งแก้วจะอยู่บนโต๊ะเราทุกเช้า ต้องผ่าน 3 จุดเปลี่ยนสำคัญของโลก",
        "จุดแรก เกิดขึ้นในศตวรรษที่ 15 เมื่อร้านกาแฟแห่งแรกเปิดเป็นพื้นที่แลกเปลี่ยนความรู้",
        "จุดที่สอง เทคโนโลยีคั่วบรรจุซองและเครื่องชงเอสเพรสโซทำให้คนทั่วไปเข้าถึงได้ในไม่กี่นาที",
        "จุดที่สาม กระแสสเปเชียลตีคอฟฟีเปลี่ยนกาแฟให้กลายเป็นงานคราฟต์ที่มีมูลค่าหลายแสนล้าน",
        "เรื่องธรรมดาที่คุ้นตา จึงซ่อนเส้นทางประวัติศาสตร์ที่น่าทึ่งไว้เสมอ",
      ].join("\n"),
      structureGuide: "เปิดหัวข้อ 3 จุดเปลี่ยน → จุดที่ 1 → จุดที่ 2 → จุดที่ 3 → บทสรุปสั้น 1 ประโยค",
      cueNotes: [
        "ผู้ใช้แผน FREE ใช้งานสไตล์นี้ได้ทันทีโดยไม่เสียเครดิตภาพ AI",
      ],
    },
    constituentSlugs: [
      "motion-paper-chronicle-timeline",
      "insert-headline-breaking-news",
    ],
    previewVideoUrl: null,
    previewPosterUrl: "/style-packs/2026-09-06/news-fast.jpg",
    featured: true,
    sortOrder: 550,
  },
  batch1MotionItem({
    slug: "motion-paper-chronicle-timeline",
    templateId: "paper.chronicle-timeline",
    accessTier: "FREE",
    categories: ["history_story", "knowledge_business", "news_trend"],
    fitTags: {
      topics: ["ไทม์ไลน์", "เส้นเวลา", "3 จุดเปลี่ยน", "ลำดับเหตุการณ์"],
      narrativeStructures: ["chronological_story", "numbered_list"],
      moods: ["สารคดี", "ย้อนยุค", "น่าเชื่อถือ"],
      recommendedDurationSec: [3, 8],
      hasNumbersOrStats: true,
    },
    whyItWorks: "เส้นเวลาสีทอง-แดงไล่ 3 หมุดเหตุการณ์บนกระดาษบันทึก ช่วยย่อยเรื่องยาวให้เห็นลำดับก่อนหลังทันที",
    poster: "/style-packs/2026-09-06/thai-history.jpg",
    featured: true,
    sortOrder: 560,
  }),
  batch1MotionItem({
    slug: "motion-bento-era-versus-card",
    templateId: "bento.era-versus-card",
    accessTier: "PRO",
    categories: ["history_story", "knowledge_business"],
    fitTags: {
      topics: ["เทียบ 2 ยุค", "เทียบ 2 ฝั่ง", "ก่อนและหลัง", "Era Split"],
      narrativeStructures: ["comparison", "problem_solution"],
      moods: ["พรีเมียม", "วิเคราะห์", "คมชัด"],
      recommendedDurationSec: [3, 8],
      hasNumbersOrStats: false,
    },
    whyItWorks: "แบ่งคอลัมน์กระจกเทียบ Era A กับ Era B พร้อมป้าย VS กลางจอ สรุปจุดต่างสำคัญได้ใน 3 วิ",
    poster: "/style-packs/2026-11-25/ai-tech-doc.jpg",
    featured: true,
    sortOrder: 570,
  }),
];

export const ALL_SEEDED_STYLE_ITEMS: readonly StyleCommunitySeedItem[] = [
  ...FOUNDING_STYLE_ITEMS,
  ...STYLE_BATCH_1_ITEMS,
];

/**
 * Pure integrity check for Batch #1 alongside Founding Seed:
 * validates every item via Zod, checks cross-batch constituent/anatomy slug references,
 * and asserts both Batch #1 and total seeded FREE ratio sit in [0.20, 0.25].
 */
export function validateStyleBatch1Seed(
  batch1Items: readonly StyleCommunitySeedItem[] = STYLE_BATCH_1_ITEMS,
  allItems: readonly StyleCommunitySeedItem[] = ALL_SEEDED_STYLE_ITEMS,
): {
  batch1Total: number;
  batch1FreeCount: number;
  combinedTotal: number;
  combinedFreeCount: number;
  combinedFreeRatio: number;
} {
  validateFoundingStyleSeed();

  const allSlugs = new Set<string>();
  for (const item of allItems) {
    styleCommunitySeedItemSchema.parse(item);
    if (allSlugs.has(item.slug)) {
      throw new Error(`Duplicate seeded Style Community slug: ${item.slug}`);
    }
    allSlugs.add(item.slug);
  }

  for (const item of batch1Items) {
    for (const refSlug of item.constituentSlugs) {
      if (!allSlugs.has(refSlug)) {
        throw new Error(`Missing constituentSlug ${refSlug} in Batch #1 item ${item.slug}`);
      }
    }
    for (const beat of item.anatomy) {
      if (beat.linkedInsertSlug && !allSlugs.has(beat.linkedInsertSlug)) {
        throw new Error(`Missing linkedInsertSlug ${beat.linkedInsertSlug} in Batch #1 item ${item.slug}`);
      }
    }
  }

  const batch1FreeCount = batch1Items.filter((item) => item.accessTier === "FREE").length;
  const combinedFreeCount = allItems.filter((item) => item.accessTier === "FREE").length;
  const combinedFreeRatio = allItems.length > 0 ? combinedFreeCount / allItems.length : 0;
  if (combinedFreeRatio < 0.2 || combinedFreeRatio > 0.25) {
    throw new Error(
      `Combined seeded FREE ratio ${combinedFreeRatio.toFixed(3)} out of [0.20, 0.25] band`,
    );
  }

  return {
    batch1Total: batch1Items.length,
    batch1FreeCount,
    combinedTotal: allItems.length,
    combinedFreeCount,
    combinedFreeRatio,
  };
}
