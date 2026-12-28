import { isFirstLookText } from "./look";

const COUNTED = ["หนึ่ง", "สอง", "สาม", "สี่", "ห้า", "หก", "เจ็ด", "แปด", "เก้า", "สิบ"];

/** A row without the number it was counted with, when `mark` already stands beside it. */
export function withoutOwnMark(row: string, mark: string): string {
  const word = COUNTED[Number(mark) - 1];
  if (/^\d+$/u.test(mark) && !isFirstLookText()) {
    const place = `(?:ที่\\s*)?(?:0?${mark}(?![0-9๐-๙.]\\d?)${word ? `|${word}` : ""})${mark === "1" ? "|แรก" : ""}`;
    const own = row.replace(/^(?:และ|แล้ว(?:ก็)?(?!แต่|เสร็จ|ไง|ล่ะ))\s*(?=\S)/u, "")
      .replace(new RegExp(`^(?:ข้อ|ขั้น(?:ตอน)?|สเต็ป|อย่าง|เรื่อง|จุด|วิธี|step)\\s*(?:${place})(?!เอ็ด|สิบ|ร้อย|พัน|ที่|นี้|ของ|และ|กับ|ถึง|[0-9๐-๙])\\s*(?:คือ\\s*)?(?=\\S)`, "iu"), "");
    if (own !== row) return own;
  }
  return /^\d+$/u.test(mark) ? row.replace(new RegExp(`^(?:0?${mark}[.)](?![0-9๐-๙])${word ? `|${word}(?=\\s)` : ""})\\s*(?=\\S)`, "u"), "") : row;
}

/** The number a row gives itself: "2. ล้าง", "ข้อที่ 2 …", "เบาะแสที่ 3 …". A date or an address is no place in a list. */
export function ownMark(row: string): string {
  const own = row.match(/^(?:0?([1-9]\d?)[.)](?!\d)|(?!วัน|เลข|บ้าน|ห้อง|ชั้น|ปี|เวลา|อายุ|เมื่อ)[ก-๎]{2,10}ที่\s*([1-9]\d?)(?=\s|$)(?!\s*(?:%|บาท|คน|ปี|เดือน|วัน|ชั่วโมง|นาที)))/u);
  return own?.[1] ?? own?.[2] ?? "";
}

/** Whether a card comes in while the sentence before it is still being said. */
export const startsLate = (firstAt: number) => firstAt > 0.4;

/** A price, a share, or what came out of it. */
const TELLS = /[0-9๐-๙]\s*(?:%|บาท|ดอลลาร์|เหรียญ|เปอร์เซ็นต์)|[฿$€£]\s*[0-9]|ฟรี|^(?:แล้ว|และ|จน|ก็)*(?:เหลือ|เฉลย|คำตอบ|ผล(?:คือ|ลัพธ์|ที่ได้|ออกมา)|สรุป|กลายเป็น|ความจริง|ที่จริง|ที่แท้)/u;

/**
 * How many rows of a card, from the top, may be read before they are said. Steps may wait in the
 * open. A price or a result may not, and neither may what is said after it.
 * `marked`: this row is a step of the list, so an amount in it is something to do.
 * `firstAt`: when the first row is said, in seconds. A card that comes in earlier, over the end of a question, keeps that row back too.
 */
export function readableEarly(rows: readonly string[], marked: (row: number) => boolean, firstAt = 0): number {
  if (isFirstLookText()) return rows.length;
  const tells = rows.findIndex((row, i) => (i > 0 || startsLate(firstAt))
    && (TELLS.test(row) || !marked(i) && /[0-9๐-๙]/u.test(row)));
  return tells < 0 ? rows.length : tells;
}
