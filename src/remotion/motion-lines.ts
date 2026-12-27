import { motionTextBoundaries } from "../lib/motion-text";
import { getActiveCompounds } from "../lib/thai-compounds";
import { getActiveLoanwords, loanwordSpansForTerms } from "../lib/thai-loanwords";

const words = new Intl.Segmenter("th", { granularity: "word" });

/** These open a phrase, so they start the next line and never end one. */
const OPENERS = "สำหรับ|ทั่ว|จาก|ใน|ที่|ตอน|ถึง|กับ|โดย|เพื่อ|ของ|และ|หรือ";
const STARTS = new RegExp(`^(?:${OPENERS}|หน้า|แต่|ก่อน|หลัง|ภายใน|ด้วย|เพราะ|เมื่อ|ให้)`, "u");
const DANGLES = new RegExp(`(?:${OPENERS}|แต่|ไม่|การ|ความ|ร้าน|คน|ต้อง|นั่ง|เป็น|ทุก|ทั้ง|หลาย|นอก|ลูก|แม่|อย่า|จะ|กำลัง|\\d)$`, "u");
const CLOSERS = /^(?:ไหม|นะ|ค่ะ|คะ|ครับ|แล้ว|ๆ|จ้า|เอง|เลย|กัน|มาก)/u;

/** Everyday words the dictionary reads as two, or glues to the next one. */
const WHOLE = ["แชต", "แชท", "ลูกค้า", "ลูกบ้าน", "แม่ค้า", "พ่อค้า", "ร้านค้า", "คนไข้", "น้ำเงิน", "ห้องสมุด", "หม้อหุงข้าว", "ไม้แขวนเสื้อ", "ตู้เย็น"];

export type BrokenLines = { lines: string[]; size: number };

/**
 * Break a phrase where it can be read aloud, on the fewest lines that keep it large.
 * `measure` is the width of a text at the size `max`; every word is kept, in order.
 */
export function breakLines(
  text: string,
  measure: (text: string) => number,
  box: { width: number; height: number; max: number; lines?: number; leading?: number },
): BrokenLines {
  const { width, height, max, lines: most = 4, leading = 1.3 } = box;
  const measured = new Map<string, number>();
  const wide = (line: string) => {
    let value = measured.get(line);
    if (value === undefined) measured.set(line, value = Math.max(1, measure(line)));
    return value;
  };
  const full = wide(text);
  const kept = new Set(motionTextBoundaries(text));
  const whole = loanwordSpansForTerms(text, [...getActiveLoanwords(), ...getActiveCompounds(), ...WHOLE]);
  const starts = new Set([...words.segment(text)].filter(part => part.isWordLike).map(part => part.index));
  for (const span of whole) {
    for (let i = span.start + 1; i < span.end; i++) starts.delete(i);
    starts.add(span.start).add(span.end);
  }
  const cuts = [...starts].filter(i => i > 0 && i < text.length).sort((a, b) => a - b).map(i => {
    const before = text.slice(0, i), after = text.slice(i);
    if (/\s$/u.test(before)) return { i, cost: /\d$/u.test(before.trim()) ? .5 : 0 };
    if (/(?:เริ่ม|เกิด|ได้|มา|ออก)จาก$/u.test(before)) return { i, cost: .1 };
    if (/(?:เริ่ม|เกิด|ได้|มา|ออก)$/u.test(before) && /^จาก/u.test(after)) return { i, cost: .5 };
    const cost = STARTS.test(after) ? .05 : kept.has(i) ? .12 : .3;
    return { i, cost: cost + (DANGLES.test(before) || CLOSERS.test(after) ? .5 : 0) };
  });
  type Found = { lines: string[]; cost: number } | null;
  // A last line of one short word reads as a mistake.
  const score = ({ lines, cost }: { lines: string[]; cost: number }) => {
    const spans = lines.map(wide), longest = Math.max(...spans);
    return longest / full * lines.length + cost + (Math.min(...spans) < longest * .42 ? .22 : 0);
  };
  const seen = new Map<number, Found>();
  const best = (count: number, from: number): Found => {
    if (count === 1) return { lines: [text.slice(from).trim()], cost: 0 };
    const key = count * 1000 + from;
    if (seen.has(key)) return seen.get(key)!;
    let found: Found = null;
    for (const cut of cuts) {
      if (cut.i <= from) continue;
      const line = text.slice(from, cut.i).trim();
      const rest = line ? best(count - 1, cut.i) : null;
      if (!rest) continue;
      const next = { lines: [line, ...rest.lines], cost: rest.cost + cut.cost };
      if (!found || score(next) < score(found)) found = next;
    }
    seen.set(key, found);
    return found;
  };
  const options: BrokenLines[] = [];
  for (let count = 1; count <= most; count++) {
    const found = best(count, 0);
    if (found) options.push({ lines: found.lines, size: Math.min(max, height / count / leading, width / Math.max(...found.lines.map(wide)) * max) });
  }
  return options.reduce((a, b) => b.size > a.size * 1.16 ? b : a);
}
