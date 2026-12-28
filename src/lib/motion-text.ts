import { cardCutBoundaries } from './tts-timing';
import { TURNED_WIDTH_OF_LINE } from './caption-holds';
import { baseGraphemeCount } from './card-line-budget';
import { isFirstLookText } from './look';
import { countedOnly, LAST_RESORT, lineCuts } from './phrase-breaks';
import { motionQuantities as currentQuantities } from './thai-quantities';

const THAI = /[\u0E00-\u0E7F]/u;
// Layout may break at a grammatical phrase opening, but dictionary words alone
// are insufficient: ICU can read ว่า+ยอด as ว่าย+อด, or split a Thai compound.
const PHRASE_OPENING = /^(?:ที่|ให้|ว่า|เมื่อ|เพราะ|เพื่อ|ซึ่ง|ถ้า|แต่|แล้ว|และ|หรือ|โดย|กับ|ใน|จาก|ของ)/u;
const QUANTITY_TAIL = /[0-9๐-๙]\s*$/u;
const UNIT_HEAD = /^\s*(?:บาท|กรัม|กิโล|มิลลิลิตร|ลิตร|วินาที|นาที|ชั่วโมง|วัน|เดือน|ปี|ชิ้น|เที่ยว|แห่ง|ระดับ|เท่า|เปอร์เซ็นต์|%|ข้อ|ขั้นตอน|ขั้น|ตอน|เล่ม|หน้า|คน|วิว|แอป|คลิก|ซีน|dB|LUFS)/iu;

// The numbers a card kept in one piece before looks were numbered.
const FIRST_NUMBER = String.raw`[+−-]?(?:[0-9๐-๙][0-9๐-๙,]*(?:\.[0-9๐-๙]+)?|(?:ศูนย์|หนึ่ง|สอง|สาม|สี่|ห้า|หก|เจ็ด|แปด|เก้า|เอ็ด|ยี่|สิบ|ร้อย|พัน|หมื่น|แสน|ล้าน)+)`;
const FIRST_QUANTITY = new RegExp(String.raw`(?:(?:สูงสุด|ต่ำสุด|เริ่มต้น|มากกว่า|น้อยกว่า|อย่างน้อย|อย่างมาก|ไม่เกิน|ไม่ถึง|ขั้นต่ำ|ขั้นสูง|เกิน|ต่ำกว่า)\s*)?${FIRST_NUMBER}(?:\s*(?:[-–—]|ถึง)\s*${FIRST_NUMBER})?\s*(?:ล้าน|แสน|หมื่น|พัน)?\s*(?:วินาทีแรก|วินาที|นาที|ชั่วโมง|ชม\.?|บาท|%|เปอร์เซ็นต์|เท่า|ข้อ|ขั้นตอน|ขั้น|ตอน|เล่ม|หน้า|คน|ชิ้น|วิว|วัน|เดือน|ปี|แอป|คลิก|ซีน|องศา|dB|LUFS)`, 'giu');

export function motionQuantities(text: string): RegExpMatchArray[] {
  return isFirstLookText() ? [...text.matchAll(FIRST_QUANTITY)] : countedOnly(text, currentQuantities(text));
}

/** A line longer than this gets its less certain cuts too. */
const LONG_LINE = 18;

/** The surest cuts, and less sure ones only inside a part that would stay too long for a line. */
function phraseCuts(text: string): number[] {
  const breaks = lineCuts(text).filter(({ cost }) => cost < LAST_RESORT);
  const longest = Math.min(LONG_LINE, baseGraphemeCount(text) * 0.62);
  const kept = new Set<number>();
  for (const most of [0.05, 0.15, 0.5, 0.8]) {
    const edges = [0, ...[...kept].sort((a, b) => a - b), text.length];
    for (let k = 1; k < edges.length; k++) {
      const [from, to] = [edges[k - 1], edges[k]];
      if (most > 0.05 && baseGraphemeCount(text.slice(from, to).trim()) <= longest) continue;
      for (const { index, cost } of breaks) if (cost <= most && index > from && index < to) kept.add(index);
    }
  }
  return [...kept].sort((a, b) => a - b);
}

/** Conservative, display-only phrase cuts. Does not change timed narration tokens. */
export function motionTextBoundaries(text: string, whitespaceOnly = false): number[] {
  const quantities = motionQuantities(text);
  if (!whitespaceOnly && !isFirstLookText()) {
    return phraseCuts(text).filter(edge => !quantities.some(q => edge > q.index! && edge < q.index! + q[0].length));
  }
  const words = [...new Intl.Segmenter('th', {granularity:'word'}).segment(text)];
  return cardCutBoundaries(text, TURNED_WIDTH_OF_LINE).filter(edge => {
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
