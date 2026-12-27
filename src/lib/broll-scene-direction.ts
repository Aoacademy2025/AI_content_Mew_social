import { narrativeMotionDirection } from "./motion-narrative";
import { scoreCandidateSoft, type RelevanceTerms } from "./relevance-spec";

// Shot composition, not a new subject. Both image providers already supply
// the scene, region and any rendering style the customer explicitly chose.
const framing = {
  "3d-diorama-world-history": "elevated three-quarter view, readable miniature scale and layered foreground silhouettes",
  "3d-diorama-ancient-mystery": "tactile miniature depth, a single archaeological detail in sharp focus",
  "2d-chronicle-legend": "layered silhouettes, directional light separating foreground detail from the distant setting",
  "2d-biography-turning-point": "intimate editorial framing, a decisive moment with surroundings faithful to the period in the story",
  "walking-neighborhood-tour": "pedestrian eye level, continuous street geography and a clear landmark in the middle distance",
  "technician-3-tips-authority": "clear instructional close-up of the relevant working part and its condition",
  "heritage-streetfood-story": "observational framing, natural texture of the ingredients and preparation process",
  "tiktok-affiliate-unboxing": "clean product focus, consistent packaging and proportions, realistic material detail",
} as const;

export type SceneDirection = {
  genre: "horror" | "history" | null;
  thaiSetting: boolean;
  framing?: keyof typeof framing;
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
  else if (id === "thai-history" || id === "2d-chronicle-legend" || id === "3d-diorama-world-history" || id === "3d-diorama-ancient-mystery") genre = "history";
  else if (!id) {
    const story = narrativeMotionDirection(input.script);
    if (story === "night" || /เรื่องผี(?!เสื้อ)|ผีสิง|สยองขวัญ|บ้านผี|วิญญาณหลอน|\b(horror|ghost story|haunted)\b/i.test(input.script)) genre = "horror";
    else if (story === "archive" || /สมัยอยุธยา|กรุงศรีอยุธยา|ประวัติศาสตร์ไทย|โบราณกาล|\b(ancient history|medieval|historical reenactment)\b/i.test(input.script)) genre = "history";
  }
  const thaiSetting = input.region === "thai" || ((!input.region || input.region === "auto") && input.locale === "thailand");
  return { genre, thaiSetting, ...(Object.hasOwn(framing, style) ? { framing: style as keyof typeof framing } : {}) };
}

// Positive composition only. Naming overlays in an image prompt can draw them.
export const VERTICAL_FOCUS = "main detail near frame center, quiet low-contrast foreground below";

export function imageSceneDirection(direction?: SceneDirection): string {
  const atmosphere = direction?.genre === "horror"
    ? "restrained suspense, deep layered shadows with readable detail and a single motivated light source"
    : direction?.genre === "history"
      ? "period-accurate materials and construction for the narrated era, weathered tactile detail"
      : "";
  return [atmosphere, direction?.framing && framing[direction.framing]].filter(Boolean).join(", ");
}

export type StockSceneTerms = RelevanceTerms & { direction?: SceneDirection };

// Each conflict has its own exception. A ghost story in an office can show an
// office, but that does not make a smiling corporate sales team a good match.
const conflicts = {
  horror: [
    /\b(charts?|graphs?|spreadsheets?|financial dashboards?)\b|กราฟ(?!ฟ?ิก)|แผนภูมิ/i,
    /\b(smiling|laughing|cheerful|happy|celebrating)\b|ยิ้ม|หัวเราะ|ดีใจ/i,
    /\b(office|corporate|business meeting|boardroom)\b|ออฟฟิศ|สำนักงาน|ห้องประชุม/i,
    /\b(sunny|sunshine|bright daylight|daytime)\b|แดดจ้า|กลางวัน/i,
    /\b(party|nightclub|carnival)\b|งานเลี้ยง|ปาร์ตี้/i,
  ],
  history: [
    /\b(charts?|graphs?|spreadsheets?|financial dashboards?)\b|กราฟ(?!ฟ?ิก)|แผนภูมิ/i,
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
const baht = /เงินบาท|ธนบัตรไทย|[0-9๐-๙]\s*บาท|฿|\b(?:thb|baht)\b/i;
const dollars = /ดอลลาร์|ดอลล่าร์|\b(?:usd|dollars?)\b|\$/i;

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
  [/ร้านกาแฟ|คาเฟ่/, /\b(caf[eé]s?|coffee shops?|baristas?)\b/i],
  [/ชงกาแฟ|ดริปกาแฟ/, /\b(brewing|pour over|drip coffee|baristas?)\b/i],
  [/เดินชม|เดินเล่น|ทางเท้า|ตรอก|ซอย/, /\b(pedestrians?|walking|sidewalks?|alleys?|lanes?)\b/i],
  [/ร้านริมทาง|สตรีทฟู้ด|อาหารข้างทาง|ร้านรถเข็น/, /\b(street food|food stalls?|food carts?)\b/i],
  [/ผัด(?!วัน)|กระทะ/, /\b(woks?|stir[- ]fry|frying pans?)\b/i],
  [/เครื่องปรับอากาศ|ช่างแอร์|ล้างแอร์|แอร์ไม่เย็น/, /\b(air conditioners?|air conditioning|hvac|ac units?)\b/i],
  [/แผ่นกรอง|ฟิลเตอร์/, /\b(air filters?|filter screens?)\b/i],
  [/พอดแคสต์|ไมโครโฟน/, /\b(podcasts?|microphones?|recording studio)\b/i],
  [/ตั้งเวลาโพสต์|ปฏิทิน/, /\b(calendars?|scheduling|planners?)\b/i],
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
  // Only explicit currency evidence overrides a model pick. A generic cash
  // shot remains usable, as does a currency comparison in the narration.
  let conflict = baht.test(subtitle) && !dollars.test(subtitle) && dollars.test(title) && !baht.test(title);
  if (genre && !(genre === "history" && presentDay.test(context))) {
    conflict ||= conflicts[genre].some((cue) => cue.test(title) && !cue.test(context));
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
