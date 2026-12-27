import { cardCutBoundaries } from './tts-timing';
import { baseGraphemeCount } from './card-line-budget';
import { motionQuantities } from './thai-quantities';
export { motionQuantities } from './thai-quantities';

const THAI = /[\u0E00-\u0E7F]/u;
// Layout may break at a grammatical phrase opening, but dictionary words alone
// are insufficient: ICU can read ว่า+ยอด as ว่าย+อด, or split a Thai compound.
const PHRASE_OPENING = /^(?:ที่|ให้|ว่า|เมื่อ|เพราะ|เพื่อ|ซึ่ง|ถ้า|แต่|แล้ว|และ|หรือ|โดย|กับ|ใน|จาก|ของ)/u;
const QUANTITY_TAIL = /[0-9๐-๙]\s*$/u;
const UNIT_HEAD = /^\s*(?:บาท|กรัม|กิโล|มิลลิลิตร|ลิตร|วินาที|นาที|ชั่วโมง|วัน|เดือน|ปี|ชิ้น|เที่ยว|แห่ง|ระดับ|เท่า|เปอร์เซ็นต์|%|ข้อ|ขั้นตอน|ขั้น|ตอน|เล่ม|หน้า|คน|วิว|แอป|คลิก|ซีน|dB|LUFS)/iu;

/** Conservative, display-only phrase cuts. Does not change timed narration tokens. */
export function motionTextBoundaries(text: string, whitespaceOnly = false): number[] {
  const quantities = motionQuantities(text);
  const words = [...new Intl.Segmenter('th', {granularity:'word'}).segment(text)];
  return cardCutBoundaries(text).filter(edge => {
    if (quantities.some(q => edge > q.index! && edge < q.index! + q[0].length)) return false;
    const left = text.slice(0, edge);
    const right = text.slice(edge);
    if (QUANTITY_TAIL.test(left) && UNIT_HEAD.test(right)) return false;
    if (/\s$/u.test(left) || /^\s/u.test(right)) return true;
    if (whitespaceOnly) return false;
    if (THAI.test(left.at(-1) ?? '') && THAI.test(right[0] ?? '')) {
      // Short dictionary fragments can be halves of compounds, or an ambiguous
      // parse of adjacent words. Prefer grammar, with long whole words as a
      // fallback so ordinary unspaced Thai still has usable wrapping points.
      const nextWord = words.find(word => word.index === edge);
      return PHRASE_OPENING.test(right) || Boolean(nextWord?.isWordLike && baseGraphemeCount(nextWord.segment) >= 5);
    }
    return true;
  });
}
