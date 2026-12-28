// Timed captions and cards use the same span. Keep a range and its qualifier
// together without crossing a line or scanning arbitrarily long digit runs.
const GAP = String.raw`[^\S\r\n]{0,4}`;
const NUMBER = String.raw`[+−-]?(?:[0-9๐-๙][0-9๐-๙,]{0,19}(?:\.[0-9๐-๙]{1,12})?|(?:ศูนย์|หนึ่ง|สอง|สาม|สี่|ห้า|หก|เจ็ด|แปด|เก้า|เอ็ด|ยี่|สิบ|ร้อย|พัน|หมื่น|แสน|ล้าน){1,18})`;
// "สร้างมา|กว่า 2,000 ปี" is more than that many. "แพงกว่า 500 บาท" is dearer by that much, and stays one phrase.
const QUALIFIER = "สูงสุด|ต่ำสุด|เริ่มต้น|มากกว่า|น้อยกว่า|อย่างน้อย|อย่างมาก|ไม่เกิน|ไม่ถึง|ขั้นต่ำ|ขั้นสูง|เกิน|ต่ำกว่า|(?<=มา|นาน)กว่า";
/** A unit and what it is counted per are one word to the reader: "กิโลวัตต์", "กิโลเมตรต่อชั่วโมง", "ครั้งต่อนาที". */
const METRIC = String.raw`(?:กิโล|เมกะ|กิกะ|เทระ|มิลลิ|เซนติ|ไมโคร)(?:วัตต์(?:ชั่วโมง)?|ไบต์|บิต|แคล(?:อรี่?)?|กรัม|เมตร|ลิตร|เฮิรตซ์|โวลต์|แอมป์)`;
export const LONG_UNIT = String.raw`(?:${METRIC}|ไมล์|เมตร(?=ต่อ)|ครั้ง(?=ต่อ)|รอบ(?=ต่อ)|กิโล(?=ต่อ)|กม\.?(?=\/|ต่อ))(?:(?:ต่อ|\/)(?:ชั่วโมง|ชม\.?|วินาที|นาที|วัน|สัปดาห์|ลิตร))?`;
const ENGLISH_SCALE = String.raw`(?:thousand|million|billion|trillion)(?:\s+(?!(?:and|the|for|per|but|that|with|from|into|are|was|were|have|this)\b)[a-z]{4,})?(?![a-z])`;
// Short units must not capture the beginning of an unrelated word (3 วิธี).
const UNIT = String.raw`${LONG_UNIT}|${ENGLISH_SCALE}|วินาทีแรก|วินาที|วิว|วิ(?=$|[\s.,!?:;…ฯ]|แรก|ต่อ|สุดท้าย)|ดาว(?!น์โหลด|เทียม|ตก)|ครั้ง|เรื่อง|กล่อง|สี(?!่|น)|สัปดาห์|กิโล(?:กรัม|เมตร)?|กรัม|มิลลิลิตร|ลิตร|ระดับ|เที่ยว|แห่ง|หลักฐาน|นาที|ชั่วโมง|ชม\.?|บาท|%|เปอร์เซ็นต์|เท่า|ข้อ|ขั้นตอน|ขั้น|ตอน|เล่ม|หน้า|คน|ชิ้น|วัน|เดือน|ปี|แอป|คลิก|ซีน|องศา|dB|LUFS`;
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
export function cutsWord(text: string, found: RegExpMatchArray): boolean {
  const unit = /[\u0E00-\u0E7F]+$/u.exec(found[0]);
  if (!segmenter || !unit || !/[0-9๐-๙]\s*$/u.test(found[0].slice(0, unit.index))) return false;
  const from = found.index! + unit.index;
  const rest = /^[\u0E00-\u0E7F]+/u.exec(text.slice(from))![0];
  // The dictionary reads "3 ปีกว่า" as "ปีก|ว่า".
  if (rest.length === unit[0].length || rest.startsWith("กว่า", unit[0].length)) return false;
  const [{ segment }] = segmenter.segment(rest);
  return segment.length > unit[0].length && !AFTER_UNIT.test(segment.slice(unit[0].length));
}

/** "Hya B5 ขวดนี้", "GPT-4 ตอน": the number is a part of the name before it and counts nothing. "x2 เท่า" does. */
export const ENDS_IN_NAME = /(?:[A-Za-wyz]|[A-Za-z]{2}|[A-Za-z]-)$/u;

const SHARE_OF_ALL = String.raw`[0-9๐-๙][0-9๐-๙.]*\s*(?:%|เปอร์เซ็นต์)`;
const LEADS_SHARE = new RegExp(String.raw`(?:^|\s)(?:(?:ให้)?(?:แบ่ง|หัก|กัน|ออม|เอา|อีก)(?:ไว้|ออก)?\s*)${SHARE_OF_ALL}\s*[ก-๎]|^${SHARE_OF_ALL}\s*[ก-๎]`, "u");
const NEXT_SHARE = new RegExp(String.raw`^${SHARE_OF_ALL}\s*(?!ของ(?!ที่|ใช้|กิน|จำเป็น|ฟุ่มเฟือย)|จาก|ใน|ต่อ|ทุก|ขึ้นไป|กว่า|แรก|แล้ว|เท่า|ถึง|เลย|นะ|ครับ|ค่ะ|เฉพาะ|เมื่อ|เป็นเวลา)[ก-๎]`, "u");
const TAKES_SHARE = /(?:แบ่ง|หัก|กัน|ออม|เอา|อีก|ลด|เพิ่ม|เหลือ|(?<!อยาก)ได้|กำไร|ขาดทุน|ดอกเบี้ย|ผลตอบแทน|เป็น|แค่|เพียง|ถึง|เกิน|กว่า|ประมาณ|ราว|เกือบ|โต|ขึ้น|ลง|รวม|ครบ|ละ|ให้|มี|ที่|และ|กับ|หรือ|จาก|อัตรา|ภาษี|ไว้|ออก)$/u;
const SHARE = new RegExp(String.raw`^(?:(?:ให้)?(?:แบ่ง|หัก|กัน|ออม|เอา|อีก)(?:ไว้|ออก)?\s*)?${SHARE_OF_ALL}$`, "u");
/** "แบ่ง 50%", "อีก 20%", "30%": a share that has not said what it is for. */
export const isShare = (text: string) => SHARE.test(text);
/** "แบ่ง 50% ปิดหนี้ | 30% เก็บ": the shares of one sum lead their own phrases, so the next one belongs to what follows it. */
export const opensShare = (before: string, after: string) => NEXT_SHARE.test(after) && LEADS_SHARE.test(before) && !TAKES_SHARE.test(before.trimEnd());

/** "เหลือ 590 วันนี้เท่านั้น": a price and a day, not 590 days. */
const isPriceToday = (text: string, found: RegExpMatchArray) => /[0-9๐-๙]{3}\s*(?:วัน|เดือน|ปี)$/u.test(found[0]) && /^(?:นี้|นั้น)/u.test(text.slice(found.index! + found[0].length));

export function motionQuantities(text: string): RegExpMatchArray[] {
  return [...text.matchAll(QUANTITY)].filter((found) => !cutsWord(text, found) && !isPriceToday(text, found));
}
