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

// The keyword can describe the whole pool ("business", "night"). Use the
// concrete subject of this Thai caption as a second signal when providers
// publish only English titles. Avoid inferring a subject from a genre alone.
const subjects: readonly [RegExp, RegExp][] = [
  [/บ้านไม้|บ้านร้าง|เรือนไทย/, /\b(house|cabin|cottage|hut)s?\b/i],
  [/ประตู|ทางเข้า/, /\b(door|doorway|entrance|gate)s?\b/i],
  [/แสงเทียน|จุดเทียน|เปลวเทียน/, /\bcandle(s|light|lit)?\b/i],
  [/วัดโบราณ|วัดเก่า|เจดีย์|โบราณสถาน/, /\b(temples?|pagodas?|stupas?|ruins)\b/i],
  [/เรือสำเภา|เรือใบ|กองเรือ/, /\b(sailing ships?|sailboats?|galleons?|fleet)\b/i],
  [/จารึก/, /\b(inscriptions?|engraved stone)\b/i],
  [/พัสดุ|แกะกล่อง|แพ็กของ|แพ็คของ/, /\b(parcels?|packages?|packaging|unboxing|shipping boxes)\b/i],
  [/กระปุกออมสิน|หยอดเหรียญ|เงินเหรียญ/, /\b(coins?|piggy bank|savings jar)\b/i],
  [/ธนบัตร|เงินสด/, /\b(banknotes?|cash|paper money)\b/i],
  [/โทรศัพท์|มือถือ|สมาร์ตโฟน|สมาร์ทโฟน/, /\b(smartphones?|phones?|cellphones?)\b/i],
  [/โน้ตบุ๊ก|โน้ตบุ๊ค|แล็ปท็อป/, /\blaptops?\b/i],
  [/เซิร์ฟเวอร์|ศูนย์ข้อมูล|ดาต้าเซ็นเตอร์/, /\b(servers?|data cent(?:er|re)s?)\b/i],
  [/ประชุม/, /\b(meetings?|boardroom|conference room)\b/i],
  [/กุมมือ|จับมือ/, /\b(holding hands?|handshakes?|hands? (gently )?holding)\b/i],
  [/วิ่งออกกำลัง|วิ่งในสวน|วิ่งจ๊อกกิ้ง/, /\b(jogging|joggers?|runners?|running)\b/i],
  [/แฟ้ม|เอกสาร/, /\b(files?|folders?|documents?|paperwork)\b/i],
  [/ขวด/, /\bbottles?\b/i],
  [/เนื้อครีม|มอยส์เจอร์/, /\b(cream|moisturi[sz]er)\b/i],
  [/หยดเซรั่ม|ปลายนิ้ว/, /\b(serum drops?|fingertips?)\b/i],
  [/กาแฟ|เอสเปรสโซ/, /\b(coffee|espresso)\b/i],
  [/มัทฉะ/, /\bmatcha\b/i],
];

function captionSubjectScore(title: string, subtitle: string): number {
  if (!title || typeof subtitle !== "string" || !/[ก-ฮ]/u.test(subtitle)) return 0;
  const thai = subtitle.replace(/\s+/gu, "");
  // A concrete subject has the weight of two keyword tokens. Cap the
  // bonus even if a provider repeats the same cue or its synonyms.
  const translated = subjects.some(([cue, evidence]) => cue.test(thai) && evidence.test(title));
  // One Thai vault tag can be generic ("ตอนเช้า"). Two distinct hits,
  // e.g. "ออกกำลังกาย" + "สวนสาธารณะ", give subject-level evidence.
  const tags = new Set(title.match(/[ก-๎]{4,}/gu));
  let first = "";
  for (const tag of tags) {
    if (!thai.includes(tag)) continue;
    if (!first) first = tag;
    else if (!first.includes(tag) && !tag.includes(first)) return translated ? 5 : 4;
  }
  return translated ? 4 : first ? 1 : 0;
}

/** Only provider metadata is evidence. A shared or fallback query says nothing
 * about what is actually visible. Keep even a poor last resort for coverage. */
export function stockSceneFit(title: string, keyword: string, subtitle: string, terms: StockSceneTerms) {
  const context = `${keyword} ${subtitle}`;
  const { genre, thaiSetting } = terms.direction ?? {};
  let score = scoreCandidateSoft(title, context, terms) + captionSubjectScore(title, subtitle);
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
