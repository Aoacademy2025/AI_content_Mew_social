import { isFirstLookText } from "./look";

const COUNTED = ["หนึ่ง", "สอง", "สาม", "สี่", "ห้า", "หก", "เจ็ด", "แปด", "เก้า", "สิบ"];

/** A row without the number it was counted with, when `mark` already stands beside it. */
export function withoutOwnMark(row: string, mark: string): string {
  const word = COUNTED[Number(mark) - 1];
  return /^\d+$/u.test(mark) ? row.replace(new RegExp(`^(?:0?${mark}[.)](?![0-9๐-๙])${word ? `|${word}(?=\\s)` : ""})\\s*(?=\\S)`, "u"), "") : row;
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
