import { narrativeMotionDirection } from "./motion-narrative";
import { scoreCandidateSoft, type RelevanceTerms } from "./relevance-spec";

export type SceneDirection = {
  genre: "horror" | "history" | null;
  thaiSetting: boolean;
};

/** Resolve once per project. Language alone does not establish a location. */
export function sceneDirection(input: {
  styleSlug?: unknown;
  moodId?: string;
  region?: unknown;
  locale?: string;
  script: string;
}): SceneDirection {
  const style = typeof input.styleSlug === "string" ? input.styleSlug.replace(/^clip-/, "") : "";
  const id = style || input.moodId;
  let genre: SceneDirection["genre"] = null;
  if (id === "thai-ghost" || id === "dark-story" || id === "2d-myth-folklore-twist") genre = "horror";
  else if (id === "thai-history" || id === "2d-chronicle-legend" || id === "3d-diorama-world-history") genre = "history";
  else if (!id) {
    const story = narrativeMotionDirection(input.script);
    if (story === "night" || /เรื่องผี(?!เสื้อ)|ผีสิง|สยองขวัญ|บ้านผี|วิญญาณหลอน|\b(horror|ghost story|haunted)\b/i.test(input.script)) genre = "horror";
    else if (story === "archive" || /สมัยอยุธยา|กรุงศรีอยุธยา|ประวัติศาสตร์ไทย|โบราณกาล|\b(ancient history|medieval|historical reenactment)\b/i.test(input.script)) genre = "history";
  }
  const thaiSetting = input.region === "thai" || ((!input.region || input.region === "auto") && input.locale === "thailand");
  return { genre, thaiSetting };
}

// Positive composition only. Naming overlays in an image prompt can draw them.
export const VERTICAL_FOCUS = "main detail near frame center, quiet low-contrast foreground below";

export function imageSceneDirection(direction?: SceneDirection): string {
  switch (direction?.genre) {
    case "horror": return "restrained suspense, deep layered shadows with readable detail and a single motivated light source";
    case "history": return "period-accurate materials and construction for the narrated era, weathered tactile detail";
    default: return "";
  }
}

export type StockSceneTerms = RelevanceTerms & { direction?: SceneDirection };

// Each conflict has its own exception. A ghost story in an office can show an
// office, but that does not make a smiling corporate sales team a good match.
const conflicts = {
  horror: [
    /\b(smiling|laughing|cheerful|happy|celebrating)\b|ยิ้ม|หัวเราะ|ดีใจ/i,
    /\b(office|corporate|business meeting|boardroom)\b|ออฟฟิศ|สำนักงาน|ห้องประชุม/i,
    /\b(sunny|sunshine|bright daylight|daytime)\b|แดดจ้า|กลางวัน/i,
    /\b(party|nightclub|carnival)\b|งานเลี้ยง|ปาร์ตี้/i,
  ],
  history: [
    /\b(smartphones?|cell ?phones?|laptops?|computers?|tablet computers?)\b|มือถือ|โทรศัพท์|คอมพิวเตอร์/i,
    /\b(skyscrapers?|modern skyline|neon|high rise)\b|ตึกสูง|นีออน/i,
    /\b(office|corporate|boardroom)\b|สำนักงาน|ออฟฟิศ/i,
    /\b(motorways?|freeways?|cars?|traffic|motorcycles?)\b|รถยนต์|การจราจร|มอเตอร์ไซค์/i,
  ],
};
const atmosphere = {
  horror: /\b(eerie|haunted|abandoned|shadowy|moonlight|dimly lit|foggy|misty|candlelit|dark)\b/i,
  history: /\b(ancient|archival|historic|historical|ruins|antique|mural|inscription|manuscript)\b/i,
};
const thaiPlace = /\b(thai|thailand|bangkok|ayutthaya|sukhothai|chiang mai|phuket|siam)\b/i;
const otherPlace = /\b(new york|london|paris|tokyo|kyoto|seoul|eiffel tower|times square)\b|นิวยอร์ก|ลอนดอน|ปารีส|โตเกียว|เกียวโต|โซล/i;
const presentDay = /ปัจจุบัน|ทุกวันนี้|สมัยใหม่|\b(today|present day|modern|nowadays)\b/i;

/** Only provider metadata is evidence. A shared or fallback query says nothing
 * about what is actually visible. Keep even a poor last resort for coverage. */
export function stockSceneFit(title: string, keyword: string, subtitle: string, terms: StockSceneTerms) {
  const context = `${keyword} ${subtitle}`;
  const { genre, thaiSetting } = terms.direction ?? {};
  let score = scoreCandidateSoft(title, context, terms);
  let conflict = false;
  if (genre && !(genre === "history" && presentDay.test(context))) {
    conflict = conflicts[genre].some((cue) => cue.test(title) && !cue.test(context));
    if (atmosphere[genre].test(title)) score += 1;
  }
  if (thaiSetting) {
    if (thaiPlace.test(title)) score += 1;
    if (otherPlace.test(title) && !otherPlace.test(context) && !thaiPlace.test(title)) conflict = true;
  }
  return { score: conflict ? score - 4 : score, conflict };
}

type RankedShot = { index: number; score: number; conflict: boolean };

/** Model preference is decisive within the same compatibility group. */
export function compareStockShots(a: RankedShot, b: RankedShot, preferredIndex: number) {
  return Number(a.conflict) - Number(b.conflict)
    || Number(b.index === preferredIndex) - Number(a.index === preferredIndex)
    || b.score - a.score;
}
