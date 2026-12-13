import { cardCutBoundaries } from './tts-timing';

const THAI = /[\u0E00-\u0E7F]/u;
// Layout may break at a grammatical phrase opening, but dictionary words alone
// are insufficient: ICU can read ว่า+ยอด as ว่าย+อด, or split a Thai compound.
const PHRASE_OPENING = /^(?:ที่|ให้|ว่า|เมื่อ|เพราะ|เพื่อ|ซึ่ง|ถ้า|แต่|แล้ว|และ|หรือ|โดย|กับ|ใน|จาก|ของ|ก่อน|หลัง)/u;
const QUANTITY_TAIL = /[0-9๐-๙]\s*$/u;
const UNIT_HEAD = /^\s*(?:บาท|กรัม|กิโล|มิลลิลิตร|ลิตร|วินาที|นาที|ชั่วโมง|วัน|เดือน|ปี|ชิ้น|เที่ยว|แห่ง|ระดับ|เท่า|เปอร์เซ็นต์|%|ข้อ|ขั้นตอน|ขั้น|ตอน|เล่ม|วิว|แอป|คลิก|ซีน|dB|LUFS)/iu;

/** Conservative, display-only phrase cuts. Does not change timed narration tokens. */
export function motionTextBoundaries(text: string, whitespaceOnly = false): number[] {
  return cardCutBoundaries(text).filter(edge => {
    const left = text.slice(0, edge);
    const right = text.slice(edge);
    if (QUANTITY_TAIL.test(left) && UNIT_HEAD.test(right)) return false;
    if (/\s$/u.test(left) || /^\s/u.test(right)) return true;
    if (whitespaceOnly) return false;
    if (THAI.test(left.at(-1) ?? '') && THAI.test(right[0] ?? '')) {
      return PHRASE_OPENING.test(right);
    }
    return true;
  });
}
