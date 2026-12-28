/** Paints a script names, and the colour they make. Pure text reading, no drawing. */

const HUES = {
  yellow: ["#FACC15", "เหลือง", "yellow"],
  red: ["#EF4444", "แดง", "red"],
  blue: ["#2563EB", "น้ำเงิน|คราม", "blue"],
  sky: ["#38BDF8", "ฟ้า", "sky blue|light blue|cyan"],
  green: ["#2FAE5F", "เขียว", "green"],
  orange: ["#F97316", "ส้ม|แสด", "orange"],
  purple: ["#8B5CF6", "ม่วง", "purple|violet"],
  pink: ["#F78FB8", "ชมพู", "pink"],
  brown: ["#8B5A3C", "น้ำตาล", "brown"],
  grey: ["#9AA1AE", "เทา", "grey|gray"],
  white: ["#FFFFFF", "ขาว", "white"],
  black: ["#2B2833", "ดำ", "black"],
  cream: ["#F3DFB6", "ครีม|เบจ|เนื้อ", "cream|beige"],
  gold: ["#D9A441", "ทอง", "gold"],
} as const;
export type PaintHue = keyof typeof HUES;
export type Paint = { hue: PaintHue; hex: string; at: number };
export type PaintMix = {
  /** Paints put on the palette, in spoken order. `at` is the place in the text, 0 to 1. */
  parts: Paint[];
  /** What the mixture turns into: named by the script, or a pair everybody can check. */
  result: Paint | null;
  /** The answer is left open here: a question, or a later picture names it. */
  open: boolean;
  /** Paints already on the palette when this picture starts. */
  held: number;
  /** The mixture had its final colour before this picture starts. */
  settled: boolean;
};

const PAIRS: Record<string, PaintHue> = {
  "blue+yellow": "green", "sky+yellow": "green", "red+yellow": "orange", "blue+red": "purple",
  "red+white": "pink", "black+white": "grey", "blue+white": "sky", "green+red": "brown",
  "orange+blue": "brown", "purple+yellow": "brown", "brown+white": "cream",
};
export const pairResult = (a: PaintHue, b: PaintHue): PaintHue | null => PAIRS[`${a}+${b}`] ?? PAIRS[`${b}+${a}`] ?? null;

const NAMES = Object.entries(HUES).flatMap(([hue, [, th, en]]) => [
  ...th.split("|").map(name => ({ name, hue: hue as PaintHue })),
  ...en.split("|").map(name => ({ name, hue: hue as PaintHue })),
]).sort((a, b) => b.name.length - a.name.length);
const NAME = NAMES.map(item => item.name).join("|");
// "ฟ้า" or "ทอง" alone is rarely a paint, so a bare name counts only next to a mixing word.
const MENTION = new RegExp(
  `(สี(?:โทน)?\\s*|(?:ผสม|กับ|บวก|และ|แต้ม|เติม|หยด|[+&])\\s*|(?<![a-z]))(${NAME})(?![a-z])(อ่อน|เข้ม|พาสเทล)?(?:(?=\\s*(ผสม|กับ|บวก|[+&]))|)`, "giu");
const RESULT = /(?:เป็น|ได้|เกิด|ออกมา|กลาย|เห็น|คือ|จะ|[=→]|\bmakes?|\bbecomes?)\s*(?:เป็น|ได้)?\s*(?:เฉด|โทน)?$/iu;
const DENIED = /(?:ไม่(?!นาน|กี่|ยาก)|อย่า(?!ง)|ห้าม|ยกเว้น|แทนที่จะ|ไม่ต้อง)[^\s]{0,14}$/u;
/** Said without "สี" these are food, metal or weather. */
const NEEDS_LEAD = /^(?:น้ำตาล|ครีม|เนื้อ|ทอง|ส้ม|ฟ้า|คราม|แสด)$/u;
const MIXING = /จานสี|ผสม(?:กับ)?\s*สี|สี.{0,16}(?:ผสม|บวก)|คน.{0,12}(?:เป็น|ได้)\s*สี|(?:แตะ|จุ่ม|บีบ|ป้าย|แต้ม|หยด)\s*สี/u;
/** True when the words are about mixing paint, or go on with a mix from an earlier picture. */
export function mixesPaint(text: string, before: readonly string[] = []): boolean {
  if (/สีผม|ย้อมผม|สีข้าว|สีฟัน/u.test(text)) return false;
  if (MIXING.test(text)) return true;
  const own = readPaintMix(text);
  if (own.parts.length > 1 && /ผสม|บวก|รวมกับ|\+|\bmix/iu.test(text)) return true;
  return (own.parts.length > 0 || !!own.result || /คน(?:ให้|จน)|ผสม|สีใหม่/u.test(text)) && before.some(copy => mixesPaint(copy));
}

function shade(hex: string, tone?: string) {
  if (!tone) return hex;
  const to = tone === "เข้ม" ? 0 : 255, amount = tone === "เข้ม" ? .32 : .42;
  return "#" + [1, 3, 5].map(i => Math.round(parseInt(hex.slice(i, i + 2), 16) * (1 - amount) + to * amount).toString(16).padStart(2, "0")).join("").toUpperCase();
}

/** `before` and `after` are what the neighbouring pictures of the same clip say. */
export function readPaintMix(text: string, before: readonly string[] = [], after: readonly string[] = []): PaintMix {
  const has = (list: readonly Paint[], paint: Paint) => list.some(part => part.hex === paint.hex);
  const scan = (copy: string, opening = "") => {
    const parts: Paint[] = [];
    let result: Paint | null = null;
    for (const match of copy.matchAll(MENTION)) {
      const [, lead, name, tone, next] = match;
      const latin = /^[a-z]/i.test(name);
      if (!lead && !next && !latin || !/^สี/u.test(lead) && NEEDS_LEAD.test(name)) continue;
      const start = match.index, ahead = opening + copy.slice(0, start);
      if (DENIED.test(ahead + (/^สี/u.test(lead) ? "" : lead))) continue;
      const item = NAMES.find(entry => entry.name === name.toLowerCase())!;
      const paint: Paint = { hue: item.hue, hex: shade(HUES[item.hue][0], tone), at: start / Math.max(1, copy.length) };
      const from = /^\s*(?:ได้|เกิด|มา|ทำ)\s*จาก/u.test(copy.slice(start + match[0].length));
      if (from || RESULT.test(ahead.trimEnd())) result = paint;
      else if (!has(parts, paint)) parts.push(paint);
    }
    return { parts, result };
  };
  const held: Paint[] = [];
  let made: Paint | null = null, late: Paint[] = [];
  // Neighbouring windows can repeat a phrase, so a paint already on the palette is not picked twice,
  // and a colour that was mixed here is already in the middle.
  const fresh = (list: readonly Paint[]) => list.filter(part => !has(held, part) && !(held.length > 1 && part.hex === made?.hex));
  const opening = (i: number) => before[i] ? before[i] + " " : "";
  before.forEach((copy, i) => {
    const said = scan(copy, opening(i - 1)), added = fresh(said.parts);
    if (said.result) late = []; else if (made && held.length > 1) late.push(...added);
    made = said.result ?? made;
    held.push(...added);
  });
  const own = scan(text, opening(before.length - 1)), added = fresh(own.parts), was = made as Paint | null;
  const parts = [...held.map(part => ({ ...part, at: 0 })), ...added].slice(0, 4);
  // A new paint put into a finished colour changes it, so that colour is no longer the answer.
  if (was && held.length > 1) late.push(...added);
  const changed = !own.result && !!was && late.length > 0;
  let result = own.result ?? (changed ? null : was);
  const open = !result && (/อะไร|สีไหน|ไหม|หรือเปล่า|[?？]/u.test(text)
    || after.some(copy => scan(copy).result || /คน(?:ให้|จน|ไป)|ผสม|สีใหม่/u.test(copy)));
  const pair = changed ? late.length === 1 ? [was, late[0]] : [] : parts;
  if (!result && !open && pair.length === 2) {
    const [a, b] = pair, hue = pairResult(a.hue, b.hue);
    const base = b.hue === "white" || b.hue === "black" ? a : b, other = base === a ? b : a;
    if (hue) result = { hue, hex: HUES[hue][0], at: 1 };
    // White lightens and black darkens any other paint.
    else if (other.hue === "white" || other.hue === "black") result = { hue: base.hue, hex: shade(base.hex, other.hue === "white" ? "อ่อน" : "เข้ม"), at: 1 };
  }
  return { parts, result, open, held: Math.min(held.length, parts.length), settled: !own.result && !changed && !!was };
}
