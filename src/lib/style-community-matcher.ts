import type {
  PublicStyleCommunitySummary,
  StyleAccessTier,
  StyleCommunityAccessDecision,
  StyleCommunityKind,
  StyleContentCategory,
  StyleNarrativeStructure,
  StylePresentationMode,
  StyleResourceBadge,
  StyleTechniqueTag,
} from "@/lib/style-community-contract";

/**
 * Pure deterministic Script/Topic-to-Style Matcher (ADR 0070).
 * Used identically by Web Smart Match and Public HeroAI MCP discovery.
 */

export type MatchableStyleItem = Pick<
  PublicStyleCommunitySummary,
  | "slug"
  | "thaiTitle"
  | "tagline"
  | "kind"
  | "subKind"
  | "status"
  | "accessTier"
  | "resourceBadge"
  | "presentationMode"
  | "techniques"
  | "contentCategories"
  | "fitTags"
  | "featured"
  | "sortOrder"
>;

export type StyleMatchFilters = {
  kind?: StyleCommunityKind;
  presentationMode?: StylePresentationMode;
  technique?: StyleTechniqueTag;
  category?: StyleContentCategory;
  accessTier?: StyleAccessTier;
};

export type StyleMatchCandidate = {
  slug: string;
  thaiTitle: string;
  kind: StyleCommunityKind;
  accessTier: StyleAccessTier;
  resourceBadge: StyleResourceBadge;
  score: number;
  reasonsThai: string[];
  canApply: boolean;
  lockReason: StyleCommunityAccessDecision["reason"] | null;
};

export type StyleMatchResult = {
  matches: StyleMatchCandidate[];
  selectedForAutoApply: StyleMatchCandidate | null;
  proUpgradeSuggestion: StyleMatchCandidate | null;
  detectedSignals: {
    hasNumbersOrStats: boolean;
    structures: StyleNarrativeStructure[];
    categories: StyleContentCategory[];
  };
};

type ExtractedSignals = {
  normalizedText: string;
  hasNumbersOrStats: boolean;
  structures: StyleNarrativeStructure[];
  categories: StyleContentCategory[];
};

const STRUCTURE_SIGNAL_RULES: ReadonlyArray<{
  structure: StyleNarrativeStructure;
  pattern: RegExp;
  label: string;
}> = [
  {
    structure: "stat_heavy",
    pattern: /%|เปอร์เซ็นต์|สถิติ|กราฟ|เท่า|บาท|ล้าน|ยอดวิว|lufs|db|\d[\d,.]*/iu,
    label: "เนื้อหามีตัวเลขหรือสถิติเด่น",
  },
  {
    structure: "numbered_list",
    pattern: /ข้อแรก|ข้อที่\s*\d+|ข้อ\s*\d+|\d+\s*(?:ข้อ|วิธี|เทคนิค|ขั้นตอน|อันดับ|อย่าง)|เช็กลิสต์|ขั้นตอน/iu,
    label: "เล่าเป็นข้อหรือเช็กลิสต์เป็นลำดับ",
  },
  {
    structure: "comparison",
    pattern: /เทียบ|ต่างกัน|ก่อน.*หลัง|แบบเดิม|วิธีใหม่|แทนที่จะ|vs|คุ้มกว่า|ดีกว่า/iu,
    label: "มีโครงสร้างเปรียบเทียบซ้าย-ขวา",
  },
  {
    structure: "chronological_story",
    pattern: /พ\.ศ\.|ค\.ศ\.|สมัย|ประวัติศาสตร์|กรุงศรี|อยุธยา|โบราณ|ตำนาน|พงศาวดาร|เรื่องเล่า|คืนนั้น|วันนั้น/iu,
    label: "เล่าเรื่องตามลำดับเวลาหรือเหตุการณ์",
  },
  {
    structure: "news_brief",
    pattern: /ข่าวด่วน|สรุปข่าว|ด่วน|ล่าสุด|ประเด็นร้อน|กระแส|ประกาศล่าสุด|ผู้เชี่ยวชาญชี้/iu,
    label: "เหมาะกับสรุปข่าวและประเด็นเร่งด่วน",
  },
  {
    structure: "problem_solution",
    pattern: /ปัญหา|ทำไม|แก้|วิธีแก้|สาเหตุ|เคล็ดลับ|ช่วยลด/iu,
    label: "เปิดด้วยปัญหาแล้วคลี่คลายด้วยวิธีแก้",
  },
  {
    structure: "showcase_montage",
    pattern: /แกะกล่อง|โชว์|ไฮไลต์|ภารกิจ|บรรยากาศ|vlog|โมเมนต์/iu,
    label: "โชว์ภาพจริงและไฮไลต์ตามจังหวะ",
  },
];

const CATEGORY_SIGNAL_RULES: ReadonlyArray<{
  category: StyleContentCategory;
  pattern: RegExp;
  label: string;
}> = [
  {
    category: "history_story",
    pattern: /พ\.ศ\.|ค\.ศ\.|ประวัติศาสตร์|อยุธยา|กรุงศรี|โบราณ|ตำนาน|ราชา|อาณาจักร|ยุค|สมัย/iu,
    label: "ตรงหมวดประวัติศาสตร์และเรื่องเล่าย้อนยุค",
  },
  {
    category: "horror_crime",
    pattern: /ผี|หลอน|อาถรรพ์|สยอง|คดี|ฆาตกรรม|สืบสวน|ลึกลับ|เที่ยงคืน|หลักฐาน|วงจรปิด/iu,
    label: "ตรงหมวดเรื่องหลอนและคดีสืบสวน",
  },
  {
    category: "review_commerce",
    pattern: /รีวิว|ป้ายยา|สินค้า|ตะกร้า|ลดราคา|โปรโมชัน|คุ้ม|แกะกล่อง|สกินแคร์|ช้อป/iu,
    label: "ตรงหมวดรีวิวสินค้าและขายของ",
  },
  {
    category: "news_trend",
    pattern: /ข่าว|ด่วน|กระแส|ล่าสุด|ประกาศ|ตลาด|ประเด็นร้อน/iu,
    label: "ตรงหมวดข่าวสารและกระแสวันนี้",
  },
  {
    category: "knowledge_business",
    pattern: /การเงิน|ออมเงิน|เงินเดือน|ภาษี|ลงทุน|ธุรกิจ|ai|ซอฟต์แวร์|เทค|ระบบ|งาน|productivity|สุขภาพ|นอน|อาหาร/iu,
    label: "ตรงหมวดความรู้ ธุรกิจ เทค และสุขภาพ",
  },
  {
    category: "vlog_lifestyle",
    pattern: /กำลังใจ|ชีวิต|ครอบครัว|แรงบันดาลใจ|vlog|วิ่ง|กิจกรรม|รับปริญญา|เพื่อน|เหนื่อย/iu,
    label: "ตรงหมวดไลฟ์สไตล์ แรงบันดาลใจ และโมเมนต์ชีวิต",
  },
];

function extractSignals(rawText: string): ExtractedSignals {
  const normalizedText = rawText.trim().toLowerCase();
  const hasNumbersOrStats = /%|เปอร์เซ็นต์|สถิติ|บาท|ล้าน|เท่า|\d[\d,.]*/iu.test(rawText);
  const structures: StyleNarrativeStructure[] = [];
  for (const rule of STRUCTURE_SIGNAL_RULES) {
    if (rule.pattern.test(rawText)) structures.push(rule.structure);
  }
  const categories: StyleContentCategory[] = [];
  for (const rule of CATEGORY_SIGNAL_RULES) {
    if (rule.pattern.test(rawText)) categories.push(rule.category);
  }
  return { normalizedText, hasNumbersOrStats, structures, categories };
}

function passesFilters(item: MatchableStyleItem, filters?: StyleMatchFilters): boolean {
  if (!filters) return true;
  if (filters.kind && item.kind !== filters.kind) return false;
  if (filters.accessTier && item.accessTier !== filters.accessTier) return false;
  if (
    filters.presentationMode
    && filters.presentationMode !== "any"
    && item.presentationMode !== "any"
    && item.presentationMode !== filters.presentationMode
  ) {
    return false;
  }
  if (filters.technique && !item.techniques.includes(filters.technique)) return false;
  if (filters.category && !item.contentCategories.includes(filters.category)) return false;
  return true;
}

function scoreItem(
  item: MatchableStyleItem,
  signals: ExtractedSignals,
  access: StyleCommunityAccessDecision | undefined,
): StyleMatchCandidate {
  let score = 0;
  const reasons: string[] = [];

  if (item.kind === "clip_style") {
    score += 4;
  }

  for (const cat of signals.categories) {
    if (item.contentCategories.includes(cat)) {
      score += 28;
      const rule = CATEGORY_SIGNAL_RULES.find((r) => r.category === cat);
      if (rule && !reasons.includes(rule.label)) reasons.push(rule.label);
    }
  }

  for (const structure of signals.structures) {
    if (item.fitTags.narrativeStructures.includes(structure)) {
      score += 18;
      const rule = STRUCTURE_SIGNAL_RULES.find((r) => r.structure === structure);
      if (rule && !reasons.includes(rule.label)) reasons.push(rule.label);
    }
  }

  if (signals.hasNumbersOrStats && item.fitTags.hasNumbersOrStats) {
    score += 10;
    const label = "รองรับการเน้นตัวเลขและสถิติให้เด่นชัด";
    if (!reasons.includes(label)) reasons.push(label);
  }

  const matchedTopics: string[] = [];
  for (const topic of item.fitTags.topics) {
    const token = topic.trim().toLowerCase();
    if (token.length >= 2 && signals.normalizedText.includes(token)) {
      score += 14;
      matchedTopics.push(topic);
    }
  }
  if (matchedTopics.length > 0) {
    reasons.push(`เข้ากับคีย์เวิร์ดหัวข้อ: ${matchedTopics.slice(0, 3).join(", ")}`);
  }

  for (const mood of item.fitTags.moods) {
    const token = mood.trim().toLowerCase();
    if (token.length >= 2 && signals.normalizedText.includes(token)) {
      score += 6;
    }
  }

  if (
    signals.normalizedText.includes("คนจริง")
    || signals.normalizedText.includes("พูดหน้ากล้อง")
    || signals.normalizedText.includes("อัปโหลดคลิป")
  ) {
    if (item.presentationMode === "real_person") {
      score += 24;
      reasons.push("รองรับคลิปคนจริงพูดหน้ากล้อง");
    }
  }

  if (
    signals.normalizedText.includes("avatar")
    || signals.normalizedText.includes("อวาตาร์")
  ) {
    if (item.presentationMode === "avatar") {
      score += 28;
      reasons.push("ใช้รูปแบบ AI Avatar นำเสนอ");
    }
  }

  if (item.featured) {
    score += 2;
  }

  if (reasons.length === 0) {
    reasons.push(
      item.kind === "clip_style"
        ? `สไตล์พร้อมใช้: ${item.tagline}`
        : `ชิ้นส่วนเสริมเข้าจังหวะ: ${item.tagline}`,
    );
  }

  const canApply = access ? access.canApply : false;
  const lockReason = access && !access.canApply ? access.reason : null;

  return {
    slug: item.slug,
    thaiTitle: item.thaiTitle,
    kind: item.kind,
    accessTier: item.accessTier,
    resourceBadge: item.resourceBadge,
    score,
    reasonsThai: reasons.slice(0, 4),
    canApply,
    lockReason,
  };
}

export function matchStylesForScriptOrTopic(input: {
  text: string;
  items: readonly MatchableStyleItem[];
  viewerAccessBySlug: ReadonlyMap<string, StyleCommunityAccessDecision>;
  filters?: StyleMatchFilters;
  limit?: number;
}): StyleMatchResult {
  const limit = Math.max(1, Math.min(20, Math.floor(input.limit ?? 5)));
  const signals = extractSignals(input.text);
  const sortOrderBySlug = new Map(input.items.map((item) => [item.slug, item]));

  const candidates = input.items
    .filter((item) => item.status === "published" && passesFilters(item, input.filters))
    .map((item) => scoreItem(item, signals, input.viewerAccessBySlug.get(item.slug)));

  candidates.sort((left, right) => {
    if (right.score !== left.score) return right.score - left.score;
    const leftMeta = sortOrderBySlug.get(left.slug)!;
    const rightMeta = sortOrderBySlug.get(right.slug)!;
    if (leftMeta.featured !== rightMeta.featured) return rightMeta.featured ? 1 : -1;
    return leftMeta.sortOrder - rightMeta.sortOrder;
  });

  const matches = candidates.slice(0, limit);
  const topCandidate = candidates[0] ?? null;

  let selectedForAutoApply: StyleMatchCandidate | null = null;
  let proUpgradeSuggestion: StyleMatchCandidate | null = null;

  if (topCandidate) {
    if (topCandidate.canApply) {
      selectedForAutoApply = topCandidate;
      proUpgradeSuggestion = null;
    } else {
      selectedForAutoApply = candidates.find((candidate) => candidate.canApply) ?? null;
      proUpgradeSuggestion =
        candidates.find((candidate) => candidate.accessTier === "PRO") ?? null;
    }
  }

  return {
    matches,
    selectedForAutoApply,
    proUpgradeSuggestion,
    detectedSignals: {
      hasNumbersOrStats: signals.hasNumbersOrStats,
      structures: signals.structures,
      categories: signals.categories,
    },
  };
}
