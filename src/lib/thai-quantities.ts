// Timed captions and cards use the same span. Keep a range and its qualifier
// together without crossing a line or scanning arbitrarily long digit runs.
const GAP = String.raw`[^\S\r\n]{0,4}`;
const NUMBER = String.raw`[+−-]?(?:[0-9๐-๙][0-9๐-๙,]{0,19}(?:\.[0-9๐-๙]{1,12})?|(?:ศูนย์|หนึ่ง|สอง|สาม|สี่|ห้า|หก|เจ็ด|แปด|เก้า|เอ็ด|ยี่|สิบ|ร้อย|พัน|หมื่น|แสน|ล้าน){1,18})`;
const QUALIFIER = "สูงสุด|ต่ำสุด|เริ่มต้น|มากกว่า|น้อยกว่า|อย่างน้อย|อย่างมาก|ไม่เกิน|ไม่ถึง|ขั้นต่ำ|ขั้นสูง|เกิน|ต่ำกว่า";
// Short units must not capture the beginning of an unrelated word (3 วิธี).
const UNIT = String.raw`วินาทีแรก|วินาที|วิว|วิ(?=$|[\s.,!?:;…ฯ]|แรก|ต่อ|สุดท้าย)|ดาว(?!น์โหลด|เทียม|ตก)|ครั้ง|เรื่อง|กล่อง|สี(?!่|น)|สัปดาห์|กิโล(?:กรัม|เมตร)?|กรัม|มิลลิลิตร|ลิตร|ระดับ|เที่ยว|แห่ง|หลักฐาน|นาที|ชั่วโมง|ชม\.?|บาท|%|เปอร์เซ็นต์|เท่า|ข้อ|ขั้นตอน|ขั้น|ตอน|เล่ม|หน้า|คน|ชิ้น|วัน|เดือน|ปี|แอป|คลิก|ซีน|องศา|dB|LUFS`;
const segmenter = typeof Intl.Segmenter === "function" ? new Intl.Segmenter("th", { granularity: "word" }) : null;
const QUANTITY = new RegExp(
  String.raw`(?<![0-9๐-๙,.])(?:(?:${QUALIFIER})${GAP})?${NUMBER}(?:${GAP}(?:[-–—]|ถึง)${GAP}${NUMBER})?${GAP}(?:(?:ล้าน|แสน|หมื่น|พัน)${GAP})?(?:${UNIT})`,
  "giu",
);

/** What an amount was before. Next to the new one it is no news: "จากเมื่อวาน 130 บาท". */
export const THEN_RE = /เมื่อ(?:วาน|ก่อน|คืน)|ก่อนหน้า|แต่ก่อน|(?:ปี|เดือน|สัปดาห์|อาทิตย์|วัน|ครั้ง|ไตรมาส|รอบ)(?:ที่แล้ว|ก่อน|ที่ผ่านมา)|(?<!กว่า|เหมือน|เช่น|เท่า)เดิม(?!พัน)|เคย(?!ชิน)|(?<!ผิด)ปกติ|ราคาเต็ม|\b(?:yesterday|last (?:week|month|year)|used to|was|were|before|originally)\b/iu;

/** What may follow the counting word inside one word of the dictionary: "3 วัน|ที่", "2 ครั้ง|แรก". */
const AFTER_UNIT = /^(?:ที่|นี้|นั้น|แรก|เดียว|หลัง|ก่อน|หน้า|ละ|กว่า|ครึ่ง|ต่อ|จะ|ก็|แล้ว|เต็ม|ไทย|เศษ|ถ้วน)/u;
/** "ที่ 1 หน้าต่าง": the word after the number only starts like one that counts. */
function isOtherWord(text: string, found: RegExpMatchArray): boolean {
  const unit = /[\u0E00-\u0E7F]+$/u.exec(found[0]);
  if (!segmenter || !unit || !/[0-9๐-๙]\s*$/u.test(found[0].slice(0, unit.index))) return false;
  const from = found.index! + unit.index;
  const rest = /^[\u0E00-\u0E7F]+/u.exec(text.slice(from))![0];
  if (rest.length === unit[0].length) return false;
  const [{ segment }] = segmenter.segment(rest);
  return segment.length > unit[0].length && !AFTER_UNIT.test(segment.slice(unit[0].length));
}

export function motionQuantities(text: string): RegExpMatchArray[] {
  return [...text.matchAll(QUANTITY)].filter((found) => !isOtherWord(text, found));
}
