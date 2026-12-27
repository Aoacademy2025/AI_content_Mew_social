import { baseGraphemeCount } from "./card-line-budget";
import { isFirstLookText } from "./look";
import { motionQuantities } from "./thai-quantities";
import { isSpelledInitials } from "./tts-timing";

/**
 * EP5/S2 Backlog #2 — Auto-Highlight Keywords in Subtitles (`highlightKeywords: boolean`).
 *
 * Pure, deterministic keyword selector shared by the Remotion subtitle renderer
 * (`renderSubtitle.tsx`) and the browser preview (`V2CaptionOverlay`).
 *
 * One focal point per card, in `accentColor`, chosen by what the card is about:
 * 1. A quantity, with its unit (`20 บาท`, `สิบวัน`, `50%`, `10x`). Two quantities on one card
 *    may both light up, because then the comparison is the message.
 * 2. A result, turning point, warning or benefit (`สำเร็จ`, `ล้มเหลว`, `ฟรี`, `พกพา`), or a
 *    Latin name. A negation in front belongs to it: `ไม่ยอมแพ้` never lights up as `ยอมแพ้`.
 * 3. The thing the card names (`กุญแจ`, `สถานีรถไฟ`), when other words are left to contrast.
 *    A vague thing (`มุม`, `เวลา`) needs the rest of its name first.
 * Anything else stays plain. A connector is never lit, and no word is chosen for its length.
 * A word that names a colour (`สีเขียว`) is lit in that colour or not at all (`tintNamedColors`).
 */

export type HighlightableToken = {
  text: string;
  isWordLike: boolean;
};

const THAI_STOP_WORDS = new Set([
  "ครับ",
  "ค่ะ",
  "คะ",
  "นะ",
  "นะครับ",
  "นะคะ",
  "ที่",
  "ซึ่ง",
  "และ",
  "หรือ",
  "หรือไม่",
  "ของ",
  "ใน",
  "การ",
  "ความ",
  "ให้",
  "ได้",
  "มี",
  "เป็น",
  "จะ",
  "ก็",
  "มา",
  "ไป",
  "กัน",
  "ว่า",
  "กับ",
  "แก่",
  "ต่อ",
  "เพื่อ",
  "โดย",
  "ตาม",
  "แต่",
  "จาก",
  "ถึง",
  "ยัง",
  "เคย",
  "เพิ่ง",
  "กำลัง",
  "เพียง",
  "แล้ว",
  "อยู่",
  "คือ",
  "ไม่",
  "นี้",
  "นั้น",
  "โน้น",
  "เรา",
  "คุณ",
  "ผม",
  "ฉัน",
  "เขา",
  "มัน",
  "ด้วย",
  "เลย",
  "มาก",
  "กว่า",
  "เมื่อ",
  "เพราะ",
  "ถ้า",
  "จึง",
  "ต้อง",
  "ไม่ต้อง",
  "จำเป็น",
  "ไม่จำเป็น",
  "ไม่จำเป็นต้อง",
  "แบบ",
  "เรื่อง",
  "อย่าง",
  "ทำ",
  "คน",
  "ตัว",
  "อัน",
  "สิ่ง",
  "ตอน",
  "วัน",
  "ทุกวัน",
  "ต่อไป",
  "อีกต่อไป",
  "เหมือน",
  "ธรรมดา",
  "เหลือ",
  "แค่",
  "ตัวเอง",
  "ทันทีที่",
  "the",
  "and",
  "for",
  "with",
  "to",
  "in",
  "of",
  "is",
  "on",
  "at",
  "by",
  "or",
  "as",
  "be",
  "an",
  "a",
  "it",
  "this",
  "that",
  "from",
  "are",
  "was",
  "were",
]);

const STANDALONE_FUNCTION_WORDS = new Set([
  "และ",
  "หรือ",
  "หรือไม่",
  "ที่",
  "ใน",
  "ของ",
  "กับ",
  "แต่",
  "ว่า",
  "ให้",
  "จะ",
  "ก็",
  "จาก",
  "ถึง",
  "เพื่อ",
  "โดย",
  "ตาม",
  "คือ",
  "เป็น",
  "มี",
  "ได้",
  "ครับ",
  "ค่ะ",
  "คะ",
  "นะ",
  "เลย",
  "ด้วย",
  "กัน",
  "การ",
  "ความ",
  "the",
  "and",
  "or",
  "to",
  "of",
  "in",
  "for",
  "with",
  "a",
  "an",
  "is",
  "are",
]);

const POWER_WORDS = new Set([
  "ฟรี",
  "ลับ",
  "ความลับ",
  "ด่วน",
  "สำคัญ",
  "ห้าม",
  "หยุด",
  "ระวัง",
  "เตือน",
  "เพิ่ม",
  "ลด",
  "รวย",
  "พัง",
  "ไวรัล",
  "ทะลุ",
  "ล้าน",
  "แสน",
  "หมื่น",
  "พัน",
  "เปอร์เซ็นต์",
  "ทันที",
  "กำไร",
  "ขาดทุน",
  "ยอดขาย",
  "ยอดวิว",
  "เทคนิค",
  "การตลาด",
  "สร้างแบรนด์",
  "อัตโนมัติ",
  "มืออาชีพ",
  "สรุป",
  "คุ้ม",
  "คุ้มค่า",
  "ประหยัด",
  "ฟรีๆ",
  "สำเร็จ",
  "ความสำเร็จ",
  "พลาด",
  "ผิดพลาด",
  "เปิดโปง",
  "ความจริง",
  "เบื้องหลัง",
  "จุดเปลี่ยน",
  "หักมุม",
  "คำสาป",
  "ปริศนา",
  "ตำนาน",
  "อันตราย",
  "ถูกหลอก",
  "โกง",
  "เจ๊ง",
  "รอด",
  "ตัวท็อป",
  "แกะกล่อง",
  "ป้ายยา",
  "ซื้อซ้ำ",
  "ขายดี",
  "ปิดการขาย",
  "เงินแสน",
  "เงินล้าน",
  "ดอกเบี้ย",
  "ทบต้น",
  "ภาษี",
  "โบนัส",
  "หลับลึก",
  "วินัย",
]);

// Results, feelings, warnings and benefits a viewer should catch. Whole words or word runs.
const RESULT_WORDS = new Set((
  "ล้มเหลว ผิดหวัง สมหวัง ยอมแพ้ พ่ายแพ้ ชนะ แพ้ ล้มละลาย เจ๊งไม่เป็นท่า สูญเสีย เสียชีวิต หายไป หายตัวไป ล่มสลาย รอดชีวิต เปลี่ยนชีวิต ลาออก ถูกปฏิเสธ "
  + "ปลดหนี้ หมดหนี้ หนี้ ดอกเบี้ย ส่วนลด ลดราคา คืนเงิน เงินเก็บ เงินออม รายได้ ต้นทุน เสียเงิน เสียเวลา ประหยัดเวลา คุ้มกว่า ถูกกว่า แพงกว่า ขายหมด "
  + "ซ่อนอยู่ ห้องลับ ทางลับ สมบัติ หลักฐาน ฆาตกร คดี ผี วิญญาณ น้ำท่วม แผ่นดินไหว ไฟไหม้ "
  + "พกพา พกง่าย พับได้ ปรับสูง ปรับระดับ ปรับได้ กันน้ำ กันแดด ทนทาน ใช้ง่าย ไร้สาย เบาสบาย "
  + "หอม อร่อย กรอบ นุ่ม หวาน เผ็ด เค็ม สดใหม่ เหนียว บางเบา "
  + "พัก พักผ่อน ดื่มน้ำ นอนหลับ ออกกำลังกาย ลดน้ำหนัก แข็งแรง ปวดหลัง เหนื่อยล้า เครียด หิว "
  + "เร็วขึ้น ดีขึ้น ง่ายขึ้น แย่ลง นานขึ้น เปิดตัว ล่าสุด ครั้งแรก ครั้งเดียว คนแรก อันดับหนึ่ง ที่สุด หมดเร็ว ส่งงาน เท่าเดิม ครึ่งหนึ่ง รถติด"
).split(" "));

// Everyday things a card can be about. Words that also work as grammar (ตัว คน ทาง ใจ) stay out.
const OBJECT_WORDS = new Set((
  "บ้าน ห้อง ห้องน้ำ ห้องนอน ห้องครัว ห้องนั่งเล่น คอนโด ตึก อาคาร โรงแรม โรงเรียน โรงงาน โรงพยาบาล ออฟฟิศ สำนักงาน ร้าน ร้านค้า ร้านอาหาร ร้านกาแฟ ตลาด ห้าง วัด โบสถ์ พระราชวัง ปราสาท สวน สวนสาธารณะ ลาน สนามบิน สนาม สถานี สถานีรถไฟ ท่าเรือ "
  + "สะพาน ถนน ซอย ทางเดิน ทางเข้า ทางออก ทางด่วน คลอง ลำคลอง แม่น้ำ ทะเล ชายหาด ภูเขา ป่า น้ำตก เกาะ เมือง หมู่บ้าน ชุมชน มุม ประตู หน้าต่าง บันได กำแพง หลังคา พื้น "
  + "รถ รถไฟ รถไฟฟ้า รถเมล์ รถยนต์ มอเตอร์ไซค์ จักรยาน เรือ เครื่องบิน ตั๋ว บัตร บัตรเครดิต กระเป๋า กระเป๋าเดินทาง กระเป๋าสตางค์ กุญแจ ร่ม หมวก แว่น นาฬิกา รองเท้า เสื้อ เสื้อผ้า กางเกง กระโปรง "
  + "โต๊ะ โต๊ะทำงาน เก้าอี้ เตียง หมอน ผ้าห่ม โซฟา ตู้ ตู้เย็น พัดลม แอร์ โคมไฟ ไฟ ปลั๊ก สายชาร์จ แบตเตอรี่ แบต ขาตั้ง กล้อง หูฟัง ลำโพง ไมค์ จอ หน้าจอ คอม คอมพิวเตอร์ โน้ตบุ๊ก แท็บเล็ต มือถือ โทรศัพท์ โทรศัพท์มือถือ "
  + "กล่อง ถุง ขวด แก้ว ถ้วย จาน ชาม ช้อน มีด หม้อ กระทะ เตา ถัง กระดาษ ปากกา ดินสอ สมุด หนังสือ แผนที่ จดหมาย รูปถ่าย รูป ภาพ ป้าย ของขวัญ ของเล่น ดอกไม้ ต้นไม้ ใบไม้ ผลไม้ ผัก "
  + "อาหาร ข้าว ก๋วยเตี๋ยว ขนม ขนมปัง เค้ก ไข่ ไก่ หมู ปลา กุ้ง นม ชา กาแฟ ลาเต้ น้ำ น้ำร้อน น้ำเย็น น้ำแข็ง น้ำตาล เกลือ พริก น้ำมัน สูตร เมนู "
  + "เงิน เหรียญ ธนบัตร ทอง หุ้น กองทุน ประกัน บัญชี ใบเสร็จ บิล ราคา งบ เงินเดือน ลูกค้า สินค้า ออเดอร์ พัสดุ แบรนด์ ธุรกิจ บริษัท ทีม เจ้านาย พนักงาน ประชุม ประเด็น รายงาน เอกสาร โปรเจกต์ แผน เป้าหมาย "
  + "คำถาม คำตอบ คำสั่ง คำแนะนำ ข้อความ แชต แชท อีเมล โพสต์ คอมเมนต์ คลิป วิดีโอ รูปภาพ แคปชั่น สคริปต์ ข่าว เว็บ เว็บไซต์ แอป ไฟล์ ข้อมูล รหัสผ่าน อินเทอร์เน็ต เพลง หนัง เกม "
  + "แม่ พ่อ คุณแม่ คุณพ่อ ลูก เด็ก ครอบครัว เพื่อน แฟน หมอ ครู นักเรียน นักประดิษฐ์ นักวิทยาศาสตร์ ทหาร ตำรวจ กษัตริย์ เจ้าหญิง หมา แมว สุนัข นก ช้าง เสือ งู "
  + "ผิว ผิวหน้า หน้า สิว ผม ฟัน ตา มือ เท้า หัวใจ สมอง กระดูก เลือด ยา วิตามิน ครีม ครีมกันแดด เซรั่ม แชมพู สบู่ ลิปสติก ผ้าอ้อม พระอาทิตย์ ดวงจันทร์ ดาว ฝน แดด หิมะ ลม แสง เสียง กลิ่น สี เวลา หน้ากาก เหยือก กรวย ตะกร้า ลิ้นชัก กรอบรูป "
  + "พลูด่าง ลิ้นมังกร กระถาง ดิน ปุ๋ย ที่ดิน กุญแจรถ"
).split(" "));

// Words that finish the name of the thing before them (แผนที่เก่า, ประตูหิน, ตลาดริมน้ำ).
const OBJECT_MODIFIERS = new Set((
  "เก่า ใหม่ ใหญ่ เล็ก ร้อน เย็น หิน ไม้ เหล็ก ทองคำ โบราณ ลับ แดง ดำ ขาว เขียว สีแดง สีดำ สีขาว กว้าง แคบ สด ดริป ดิจิทัล ออนไลน์ ริมน้ำ ริมทะเล ริมทาง ข้างทาง ข้างบ้าน ด้านหน้า ด้านหลัง ด้านใน ด้านนอก ลึก ร่มไม้ ใต้ดิน กลางคืน ทำงาน มือใหม่ เปิดใหม่"
).split(" "));

// The colours a card can name, each with the tone that shows it on a dark card.
// An empty tone is a colour that text on a dark card cannot show.
const COLOR_TONES = new Map(Object.entries({
  แดง: "#FF5C5C", ส้ม: "#FB923C", เหลือง: "#FACC15", เขียว: "#4ADE80", ฟ้า: "#7DD3FC", น้ำเงิน: "#60A5FA", คราม: "#818CF8",
  ม่วง: "#C084FC", ชมพู: "#F9A8D4", ทอง: "#EAB308", ทองคำ: "#EAB308", น้ำตาล: "", เทา: "", ดำ: "", ขาว: "", เงิน: "", ครีม: "",
}));
const FULL_COLORS = new Set([...COLOR_TONES.keys()].map((name) => `สี${name}`));
for (const name of FULL_COLORS) OBJECT_WORDS.add(name);
// These are colours without สี in front too. The others also name a thing (ส้ม ฟ้า น้ำตาล ทอง เงิน ครีม).
const BARE_COLORS = new Set("แดง เขียว เหลือง น้ำเงิน ม่วง ชมพู ดำ ขาว เทา".split(" "));
// Before these the word is no colour: เขียว|หวาน, แดง|เดือด, ดำ|น้ำ.
const NOT_A_COLOR_BEFORE = new Set("หวาน เดือด น้ำ นา".split(" "));

/** True for a thing and the word that ends its name: ชา + ร้อน, สถานี + รถไฟ. */
export function isThingWithModifier(thing: string, next: string): boolean {
  return OBJECT_WORDS.has(thing) && (OBJECT_MODIFIERS.has(next) || OBJECT_WORDS.has(thing + next));
}

// Things that say nothing alone (อีกมุมที่คนไม่ค่อยเห็น). They count only when their name goes on
// (มุมร่มไม้, แสงแดด); otherwise the card stays plain.
const VAGUE_WORDS = new Set("มุม พื้น หน้า เวลา สี แสง ภาพ รูป เสียง ลม กลิ่น ข้อมูล แผน ประเด็น ทีม".split(" "));

const NEGATION_RE = /^(?:ไม่|อย่า|ห้าม)(?:เคย|มี|ได้|ต้อง|ค่อย|ยอม)?$/u;
const NEGATION_LINK_RE = /^(?:เคย|มี|ได้|ต้อง|ค่อย|ใช่|ให้|ยอม)$/u;

const COMPOUND_POWER_ROOTS = [
  "ยอดขาย",
  "ยอดวิว",
  "กำไร",
  "ขาดทุน",
  "เทคนิค",
  "การตลาด",
  "สร้างแบรนด์",
  "อัตโนมัติ",
  "มืออาชีพ",
  "ความลับ",
  "ไวรัล",
  "ประหยัดเวลา",
  "เบื้องหลัง",
  "จุดเปลี่ยน",
  "หักมุม",
  "แกะกล่อง",
  "ป้ายยา",
  "ซื้อซ้ำ",
  "ปิดการขาย",
  "ประหยัด",
  "เงินแสน",
  "เงินล้าน",
  "ดอกเบี้ย",
  "ทบต้น",
  "หลับลึก",
  "ความสำเร็จ",
] as const;

const NUMERIC_TOKEN_RE = /[\d\u0E50-\u0E59]+(?:[.,][\d\u0E50-\u0E59]+)*(?:%|x|X|เท่า|บาท|วิ|วินาที|นาที|ชั่วโมง|ชม\.?|วัน|สัปดาห์|เดือน|ปี|คน|ข้อ|ขั้นตอน|แอป|คลิก|ซีน|เฟรม|แบบ|ล้าน|แสน|หมื่น|พัน)?|[฿$€¥]\s*[\d\u0E50-\u0E59]+/u;
const THAI_SPOKEN_QUANTITY_RE = /^(?:(?:หนึ่ง|สอง|สาม|สี่|ห้า|หก|เจ็ด|แปด|เก้า|สิบ|ยี่สิบ|สามสิบ|ห้าสิบ|ร้อย|พัน|หมื่น|แสน|ล้าน)+(?:ชั่วโมง|ชม|นาที|วินาที|วิ|วัน|สัปดาห์|เดือน|ปี|เท่า|เปอร์เซ็นต์|บาท|แอป|คลิก|ขั้นตอน|ข้อ|ซีน|เฟรม|คลิป|หัวข้อ)|คลิกเดียว|ที่เดียว|คำต่อคำ)$/u;
export const UNIT_CLASSIFIER_RE = /^(?:ชั่วโมง|ชม\.?|นาที|วินาที|วิ|วัน|สัปดาห์|เดือน|ปี|บาท|เท่า|เปอร์เซ็นต์|แอป|คลิก|ขั้นตอน|ข้อ|ซีน|เฟรม|คลิป|คน|หัวข้อ)$/u;
export const NUMBER_WORD_RE = /^(?:[+-]?[\d\u0E50-\u0E59]+(?:[.,][\d\u0E50-\u0E59]+)*|หนึ่ง|สอง|สาม|สี่|ห้า|หก|เจ็ด|แปด|เก้า|สิบ|ยี่สิบ|สามสิบ|ห้าสิบ|ร้อย|พัน|หมื่น|แสน|ล้าน)$/u;
const LATIN_ACRONYM_OR_TERM_RE = /^[A-Za-z][A-Za-z0-9+-]{1,}$/u;

export function cleanToken(raw: string): string {
  return raw
    .replace(/[\u2060\u200B\uFEFF]/gu, "")
    .replace(/^[^\p{L}\p{M}\p{N}฿$€¥%]+|[^\p{L}\p{M}\p{N}%]+$/gu, "")
    .trim();
}

/** True when `rawToken` is a standalone Thai/English conjunction or function particle. */
export function isStandaloneSubtitleFunctionWord(rawToken: string): boolean {
  const token = cleanToken(rawToken);
  if (!token) return false;
  return STANDALONE_FUNCTION_WORDS.has(token) || STANDALONE_FUNCTION_WORDS.has(token.toLowerCase());
}

export function scoreSubtitleTokenForHighlight(rawToken: string): number {
  const token = cleanToken(rawToken);
  if (!token) return 0;

  if (NUMERIC_TOKEN_RE.test(token) || THAI_SPOKEN_QUANTITY_RE.test(token)) {
    return 100 + Math.min(15, baseGraphemeCount(token));
  }

  const lower = token.toLowerCase();
  if (THAI_STOP_WORDS.has(token) || THAI_STOP_WORDS.has(lower)) {
    return 0;
  }

  // Never highlight negated modal auxiliaries like "ไม่จำเป็น" / "ไม่ต้อง" / "ไม่ควร"
  if (/^ไม่(?:จำเป็น|ต้อง|ควร|ใช่|ค่อย|อาจ)/u.test(token)) {
    return 0;
  }

  // Alone it has no number, so it is only lit in a design saved when it still was.
  const firstLook = isFirstLookText();
  if (POWER_WORDS.has(token) || POWER_WORDS.has(lower) || firstLook && token === "เท่า") {
    return 85 + Math.min(10, baseGraphemeCount(token));
  }

  if (COMPOUND_POWER_ROOTS.some((root) => token.includes(root))) {
    return 80 + Math.min(10, baseGraphemeCount(token));
  }

  if (LATIN_ACRONYM_OR_TERM_RE.test(token) && token.length >= 2 || !firstLook && isSpelledInitials(token)) {
    return 78 + Math.min(10, token.length);
  }

  // Restraint over randomness: ordinary verbs/nouns that are not numbers, named Latin
  // terms, or curated high-salience domain keywords receive 0 so cards never highlight
  // arbitrary words just because they are 3+ characters long.
  return 0;
}

type WordAt = { text: string; clean: string; partIdx: number };

function wordsOf(parts: readonly HighlightableToken[]): WordAt[] {
  return parts.flatMap((part, partIdx) => (
    part.isWordLike ? [{ text: part.text, clean: cleanToken(part.text), partIdx }] : []
  ));
}

const touches = (left: WordAt | undefined, right: WordAt | undefined) => (
  Boolean(left && right && right.partIdx === left.partIdx + 1)
);

/** Longest run of touching words from `at` that spells an entry of `list`; 0 when none does. */
function runLength(words: readonly WordAt[], at: number, list: ReadonlySet<string>): number {
  let joined = "", found = 0;
  for (let i = at; i < words.length && i < at + 4; i++) {
    if (i > at && !touches(words[i - 1], words[i])) break;
    joined += words[i]!.clean;
    if (list.has(joined)) found = i - at + 1;
  }
  return found;
}

/** Words covered by each measured quantity, as [first, last] word indices. */
function quantityRuns(parts: readonly HighlightableToken[], words: readonly WordAt[]): [number, number][] {
  let text = "";
  const startOf = parts.map((part) => {
    const at = text.length;
    text += part.text.replace(/[\u2060\u200B\uFEFF]/gu, "");
    return at;
  });
  return motionQuantities(text).flatMap((match) => {
    const inside = words.flatMap((word, i) => {
      const at = startOf[word.partIdx]!;
      return at >= match.index! && at < match.index! + match[0].length ? [i] : [];
    });
    return inside.length ? [[inside[0]!, inside[inside.length - 1]!] as [number, number]] : [];
  });
}

const QUANTITY = 4, RESULT = 3, CHANGE = 2, OBJECT = 1;
// These need the word after them (ลดต้นทุน, เพิ่มยอดขาย), so any other result beats them.
const CHANGE_WORDS = new Set(["ลด", "เพิ่ม"]);

/**
 * Given the word-segmented tokens of a caption card (where `tokenIdx` counts only
 * `isWordLike` tokens in reading order), returns the set of `tokenIdx` values (0-based
 * among word-like tokens) that should be highlighted with `accentColor`.
 */
export function selectHighlightedTokenIndices(
  tokens: readonly (HighlightableToken | string)[],
  maxHighlights = 2,
): Set<number> {
  const parts = tokens.map((part): HighlightableToken => (
    typeof part === "string" ? { text: part, isWordLike: part.trim().length > 0 } : part
  ));
  const words = wordsOf(parts);
  if (words.length === 0 || maxHighlights <= 0) return new Set();

  const counted = new Set<number>();
  for (const [first, last] of quantityRuns(parts, words)) {
    for (let i = first; i <= last; i++) {
      if (NUMBER_WORD_RE.test(words[i]!.clean)) { counted.add(i); break; }
    }
  }
  const candidates: { at: number; length: number; rank: number; score: number }[] = [];
  for (let at = 0; at < words.length; at++) {
    const score = scoreSubtitleTokenForHighlight(words[at]!.text);
    if (score >= 100 || counted.has(at)) {
      candidates.push({ at, length: 1, rank: QUANTITY, score: Math.max(100, score) });
      continue;
    }
    const result = Math.max(runLength(words, at, POWER_WORDS), runLength(words, at, RESULT_WORDS));
    const length = result || (score > 0 ? 1 : 0);
    if (length) {
      candidates.push({ at, length, rank: length === 1 && CHANGE_WORDS.has(words[at]!.clean) ? CHANGE : RESULT, score });
      at += length - 1;
      continue;
    }
    const thing = runLength(words, at, OBJECT_WORDS);
    const named = !(thing === 1 && VAGUE_WORDS.has(words[at]!.clean)) || (touches(words[at], words[at + 1])
      && Math.max(runLength(words, at + 1, OBJECT_MODIFIERS), runLength(words, at + 1, OBJECT_WORDS)) > 0);
    if (thing && named && thing < words.length) {
      candidates.push({ at, length: thing, rank: OBJECT, score: 0 });
      at += thing - 1;
    }
  }
  // Strong words go before plain results. Among equals the first one wins: in Thai the thing
  // comes before the place it is in.
  candidates.sort((a, b) => b.rank - a.rank
    || (a.rank === QUANTITY ? b.score - a.score : Number(b.score > 0) - Number(a.score > 0))
    || a.at - b.at);

  // Two focal points only when two quantities are being compared
  // ("300% ใน 7 วัน"); otherwise one, so the card never reads as patchwork.
  const quantities = candidates.filter((item) => item.rank === QUANTITY).length;
  const cap = quantities >= 2 && words.length > 2
    ? Math.min(maxHighlights, Math.max(1, Math.floor(words.length / 2)))
    : 1;
  const chosen = new Set<number>();
  for (const { at, length } of candidates.slice(0, cap)) {
    for (let i = at; i < at + length; i++) chosen.add(i);
  }
  return chosen;
}

/**
 * Grows a chosen word to the phrase it belongs to when it is drawn: a number takes its unit
 * (`3` + `ชั่วโมง`), a word takes its negation (`ไม่` + `ยอมแพ้`), a thing takes the word that
 * finishes its name (`แผนที่` + `เก่า`).
 */
export function expandUnitCompanionIndices(
  parts: readonly HighlightableToken[],
  highlightedWordIndices: ReadonlySet<number>,
): Set<number> {
  if (highlightedWordIndices.size === 0) return new Set();
  const words = wordsOf(parts);
  const expanded = new Set(highlightedWordIndices);
  const runs = quantityRuns(parts, words);
  const grow = (from: number, to: number) => {
    for (let i = from; i <= to; i++) expanded.add(i);
  };
  for (const at of highlightedWordIndices) {
    const run = runs.find(([first, last]) => at >= first && at <= last);
    if (run) {
      for (let i = run[0]; i <= run[1]; i++) expanded.add(i);
      continue;
    }
    const word = words[at], next = words[at + 1];
    if (!word) continue;
    if (NUMBER_WORD_RE.test(word.clean)) {
      const between = next ? parts.slice(word.partIdx + 1, next.partIdx).map((p) => p.text).join("") : "";
      if (next && UNIT_CLASSIFIER_RE.test(next.clean) && /^\s*$/u.test(between.replace(/[\u2060\u200B\uFEFF]/gu, ""))) expanded.add(at + 1);
      // A number that finishes a name: SPF 50, iPhone 15.
      else if (at > 0 && LATIN_ACRONYM_OR_TERM_RE.test(words[at - 1]!.clean)) expanded.add(at - 1);
      continue;
    }
    if (!highlightedWordIndices.has(at - 1)) {
      let from = at;
      while (from > 0 && touches(words[from - 1], words[from]) && NEGATION_LINK_RE.test(words[from - 1]!.clean)) from--;
      if (from > 0 && touches(words[from - 1], words[from]) && NEGATION_RE.test(words[from - 1]!.clean)) grow(from - 1, at - 1);
    }
    if (next && !highlightedWordIndices.has(at + 1) && touches(word, next)
      && scoreSubtitleTokenForHighlight(word.text) === 0) {
      let from = at;
      while (highlightedWordIndices.has(from - 1)) from--;
      if (runLength(words, from, OBJECT_WORDS) !== at - from + 1) continue;
      let end = at;
      while (end - from < 3 && touches(words[end], words[end + 1])) {
        const tail = Math.max(runLength(words, end + 1, OBJECT_MODIFIERS), runLength(words, end + 1, OBJECT_WORDS));
        if (!tail) break;
        end += tail;
      }
      if (end === at) continue;
      grow(at + 1, end);
      // The card is nothing but the name of the thing, so nothing would stand out.
      if (expanded.size >= words.length) return new Set();
    }
  }
  return expanded;
}

/**
 * The tint of each lit word (counted like `tokenIdx`); undefined is the accent. A run that names a
 * colour takes that colour: `show` gets its tone and answers with the tint to draw, or null when this
 * card cannot show it. Then the colour's name stays plain and only the thing before it is lit.
 */
export function tintNamedColors(
  parts: readonly HighlightableToken[],
  lit: ReadonlySet<number>,
  show: (tone: string) => string | undefined | null,
): Map<number, string | undefined> {
  const words = wordsOf(parts);
  const tints = new Map<number, string | undefined>();
  for (let first = 0; first < words.length; first++) {
    if (!lit.has(first)) continue;
    let last = first;
    while (lit.has(last + 1) && touches(words[last], words[last + 1])) last++;
    let from = -1, tone = "";
    for (let at = first; at <= last; at++) {
      const full = runLength(words, at, FULL_COLORS);
      const length = full || (at > first ? runLength(words, at, BARE_COLORS) : 0);
      const end = at + length - 1, next = words[end + 1];
      if (!length || end > last || (!full && touches(words[end], next) && NOT_A_COLOR_BEFORE.has(next!.clean))) continue;
      const name = words.slice(at, end + 1).map((word) => word.clean).join("");
      const own = COLOR_TONES.get(full ? name.slice("สี".length) : name) ?? "";
      tone = from < 0 || tone === own ? own : "";
      // A vague thing says nothing without its colour (แสง|สีทอง).
      if (from < 0) from = at === first + 1 && VAGUE_WORDS.has(words[first]!.clean) ? first : at;
      at = end;
    }
    const tint = from < 0 ? undefined : tone ? show(tone) : null;
    for (let i = first; i <= last && (tint !== null || i < from); i++) tints.set(i, tint ?? undefined);
    first = last;
  }
  return tints;
}

/**
 * Merges adjacent currency/sign prefixes (`+`, `฿`, `$`, `€`, `¥`) and percentage suffixes (`%`)
 * into numeric word-like tokens so `Intl.Segmenter("th", { granularity: "word" })` keeps
 * `+300%` or `฿990` as a single highlightable unit without losing any characters.
 */
export function mergeNumericAffixTokens(parts: readonly HighlightableToken[]): HighlightableToken[] {
  const merged: HighlightableToken[] = [];
  // Layout controls between a number and its sign do not part them.
  const bare = (text: string) => text.replace(/[\u2060\u200B\uFEFF]/gu, "");
  for (let i = 0; i < parts.length; i++) {
    const cur = parts[i];
    const next = parts[i + 1];
    if (
      !cur.isWordLike
      && /^[+$฿€¥]+$/u.test(bare(cur.text))
      && next?.isWordLike
      && /^[\d\u0E50-\u0E59]/u.test(bare(next.text))
    ) {
      let combinedText = cur.text + next.text;
      let skip = 1;
      const afterNext = parts[i + 2];
      if (afterNext && !afterNext.isWordLike && /^%$/u.test(bare(afterNext.text))) {
        combinedText += afterNext.text;
        skip = 2;
      }
      merged.push({ text: combinedText, isWordLike: true });
      i += skip;
      continue;
    }
    if (
      cur.isWordLike
      && /[\d\u0E50-\u0E59]$/u.test(bare(cur.text))
      && next
      && !next.isWordLike
      && /^%$/u.test(bare(next.text))
    ) {
      merged.push({ text: cur.text + next.text, isWordLike: true });
      i += 1;
      continue;
    }
    merged.push({ ...cur });
  }
  return merged;
}

/**
 * Convenience helper for tests and previews: segments a caption string using `Intl.Segmenter("th", { granularity: "word" })`
 * and returns the 1–2 highlighted keyword strings in reading order.
 */
export function extractHighlightedKeywords(text: string, maxHighlights = 2): string[] {
  const trimmed = (text || "").trim();
  if (!trimmed) return [];

  let rawParts: HighlightableToken[] = [];
  const Seg = (Intl as unknown as { Segmenter?: typeof Intl.Segmenter }).Segmenter;
  if (Seg) {
    const seg = new Seg("th", { granularity: "word" });
    for (const item of seg.segment(trimmed)) {
      rawParts.push({
        text: item.segment,
        isWordLike: item.isWordLike === true && item.segment.trim().length > 0,
      });
    }
  } else {
    const matches = trimmed.match(/\s+|[\p{L}\p{M}\p{N}]+|[^\s\p{L}\p{M}\p{N}]+/gu) ?? [];
    rawParts = matches.map((m) => ({
      text: m,
      isWordLike: /[\p{L}\p{N}]/u.test(m),
    }));
  }

  const parts = mergeNumericAffixTokens(rawParts);
  const indices = selectHighlightedTokenIndices(parts, maxHighlights);
  const words = parts.filter((p) => p.isWordLike);
  return words
    .filter((_, idx) => indices.has(idx))
    .map((w) => w.text.trim());
}
