import { baseGraphemeCount, maxCardCharsFor } from "./card-line-budget";
import { tokenizeWords } from "./tts-timing";

const THAI_NUMBERS = ["สอง", "สาม", "สี่", "ห้า", "หก", "เจ็ด"];
const ANY_NUMBER = "[0-9๐-๙]|ศูนย์|หนึ่ง|เอ็ด|สอง|สาม|สี่|ห้า|หก|เจ็ด|แปด|เก้า|สิบ|ร้อย|พัน";

// "ช่างดูสามจุด", "ลดค่าไฟ 3 วิธี". Not a part of a longer number, not a look back at a list
// that is already over (ทั้งสามข้อ), and not a word that only starts like a counting word.
const ANNOUNCES = new RegExp(
  "(?<![0-9๐-๙.,:/-]|สิบ|ร้อย|พัน|หมื่น|แสน|ล้าน|ยี่|เท่า)(?<!(?:ทั้ง|ครบ|ที่|ข้อ|เรื่อง|วิธี|ขั้นตอน)\\s*)"
  + `([2-7๒-๗]|${THAI_NUMBERS.join("|")})\\s*`
  + `(?:จุด(?!\\s*(?:${ANY_NUMBER}))|ข้อ(?!มูล|ความ|ต่อ|เท้า|มือ|ศอก|เข่า|นิ้ว|พับ|สอบ)|อย่าง|เรื่อง|วิธี|ขั้นตอน|สิ่ง)`
  + "(?!\\s*(?:แรก|สุดท้าย|ก่อนหน้า|ที่แล้ว|ที่ผ่านมา|ข้างต้น))",
  "gu",
);
const HAS_OWN_NUMBER = new RegExp(
  `^\\s*(?:${ANY_NUMBER}|สุดท้าย|(?:ข้อ|จุด|อย่าง|เรื่อง|วิธี|ขั้นตอน|ขั้น|สิ่ง)\\s*(?:ที่|แรก|สุดท้าย|${ANY_NUMBER}))`, "u",
);
const ASKS = /(?:ไหม|มั้ย|หรือยัง|รึยัง|หรือเปล่า|รึเปล่า)(?:ครับ|คะ|ค่ะ|นะ)?$/u;
// Words that open or close any sentence say nothing about a list.
const COMMON_EDGE = new Set((
  "แล้ว และ แต่ ก็ ที่ ซึ่ง หรือ เพราะ ว่า คือ จะ ของ ใน ให้ มี เป็น นี้ นั้น นี่ ครับ ค่ะ คะ จ้า จ้ะ นะ เลย ด้วย กัน อยู่ ได้ มาก ไป มา ๆ"
).split(" "));

const plain = (text: string) => text.replace(/[\u2060\u200B\uFEFF]/gu, "").replace(/\s+/gu, " ").replace(/[\s.!?…,]+$/u, "").trim();

function sharedForms(text: string): Set<string> {
  const words = tokenizeWords(text).map(({ word }) => word);
  const forms = new Set<string>();
  if (ASKS.test(text)) forms.add("asks");
  const first = words[0], last = words[words.length - 1];
  if (words.length > 1 && first && !COMMON_EDGE.has(first)) forms.add(`first:${first}`);
  if (words.length > 1 && last && !COMMON_EDGE.has(last)) forms.add(`last:${last}`);
  return forms;
}

// What may still follow the count: "สามจุดนี้ก่อน", "3 สิ่งที่ห้ามทำ". Anything else may already be the first point.
const REST_OF_ANNOUNCEMENT = /^(?:นี้|ที่|ต่อไปนี้|ก่อน|ง่าย|หลัก|สำคัญ|ด้วยกัน|เลย|เท่านั้น|พอ|ครับ|ค่ะ|คะ|นะ|$)/u;

function announcedCount(text: string): number {
  const found = [...text.matchAll(ANNOUNCES)];
  if (found.length !== 1 || !REST_OF_ANNOUNCEMENT.test(text.slice(found[0]!.index + found[0]![0].length).trim())) return 0;
  const raw = found[0]![1]!;
  const spoken = THAI_NUMBERS.indexOf(raw);
  if (spoken >= 0) return spoken + 2;
  const digit = "๐๑๒๓๔๕๖๗".indexOf(raw);
  return digit > 0 ? digit : Number(raw);
}

/**
 * The points of a list the script itself announces: caption index → 1, 2, 3 …
 * "ช่างดูสามจุด | แผ่นกรองหนาไหม | คอยล์สกปรกไหม | น้ำทิ้งไหลดีไหม". Only when exactly that many
 * captions of one form follow straight after it; in any doubt there are no numbers at all.
 */
export function numberedPoints(captions: readonly { text: string }[], subtitleSize: number): Map<number, number> {
  const points = new Map<number, number>();
  const texts = captions.map(({ text }) => plain(typeof text === "string" ? text : ""));
  // Room for the number itself, so a caption never needs a second line because of it.
  const room = maxCardCharsFor(subtitleSize) - 3;
  for (let at = 0; at < texts.length; at++) {
    const count = announcedCount(texts[at]!);
    // "3 สิ่ง | ที่ห้ามทำ" is one announcement on two captions.
    const first = at + (/^(?:ที่|นี้|ต่อไปนี้)/u.test(texts[at + 1] ?? "") ? 2 : 1);
    const items = count ? texts.slice(first, first + count) : [];
    if (!count || items.length !== count) continue;
    if (items.some((text) => !text || baseGraphemeCount(text) > room || HAS_OWN_NUMBER.test(text) || announcedCount(text) > 0)) continue;
    const forms = items.map(sharedForms);
    const after = sharedForms(texts[first + count] ?? "");
    const shared = [...forms[0]!].filter((form) => forms.every((set) => set.has(form)));
    if (!shared.length || shared.some((form) => after.has(form))) continue;
    if (new Set(items).size !== count) continue;
    items.forEach((_, index) => points.set(first + index, index + 1));
    at = first + count - 1;
  }
  return points;
}

/** Styles where one word at a time is the show keep their captions free of numbers. */
export function takesPointNumbers(style: { preset: string; effect: string; cardLen?: string }): boolean {
  return style.preset !== "karaoke-box" && !["karaoke", "highlight", "typewriter"].includes(style.effect) && style.cardLen !== "1";
}

/** The number each caption shows in this style; empty for every style that did not ask for it. */
export function captionPointNumbers(
  captions: readonly { text: string }[],
  style: { numberPoints?: boolean; preset: string; effect: string; fontSize: number },
): Map<number, number> {
  return style.numberPoints && takesPointNumbers(style) ? numberedPoints(captions, style.fontSize) : new Map();
}
