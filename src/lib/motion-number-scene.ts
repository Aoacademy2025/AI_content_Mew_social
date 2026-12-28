import { baseGraphemeCount } from "./card-line-budget";
import { motionQuantities } from "./motion-text";
import { moneyUse } from "./spoken-price";
import { motionTemplateEntry, type MotionSceneProps, type MotionTemplateId } from "./motion-broll-catalog";

/** A quantity taken apart without changing it: "สูงสุด 1,290 บาท" = head, digits, unit. */
export type NumberParts = {
  head: string;
  digits: string;
  unit: string;
  /** What the digits stand for, including ล้าน and พัน. */
  amount: number;
  decimals: number;
};

export type NumberArt = "books" | "pages" | "coins" | "clock" | "days" | "tiles" | "battery" | "trend" | "wave";
export type NumberShare = { part: number; cells: number; filled: number; done: boolean };

export type ValueScene = {
  kind: "value";
  label: string;
  value: string;
  /** What is said after the value. */
  note: string;
  /** The texts the note is made of, when there are more than one. */
  notes?: string[];
  /** Place of the value among the texts of the card, and how many texts there are. */
  order: { value: number; count: number };
  parts?: NumberParts;
  share?: NumberShare;
  trend?: "up" | "down";
  /** The words before the amount ask for it, so nothing on the card may give it away early. */
  asks?: boolean;
  /** One short phrase that leads to the amount, so it may stand there softly before it is said. */
  leads?: boolean;
  /** The share is what the battery has lost. */
  drains?: boolean;
  art: NumberArt;
};
export type PriceSide = { label: string; value: string; note: string; parts: NumberParts };
export type PriceScene = { kind: "price"; title: string; before: PriceSide; after: PriceSide; lower: boolean; baht: boolean; /** Baht off, when both amounts are surely prices of one thing. */ saved?: string };
export type VersusSide = { name: string; reason: string; text: string };
export type VersusScene = { kind: "versus"; title: string; left: VersusSide; right: VersusSide; /** Two rates of a number card: its texts are name, rate and the whole second side. */ rates?: true };
export type SavingScene = {
  kind: "saving";
  lines: string[];
  /** Where each line starts among the texts of the card: 1.5 is halfway through the second. */
  starts: number[];
  /** How many texts the card has. */
  count: number;
  /** Line that carries the final amount, taken apart. */
  goal: PriceSide;
  /** Coins that add up to exactly the final amount, when both amounts allow it. */
  coins?: number;
};
export type NumberScene = ValueScene | PriceScene | VersusScene | SavingScene;

const DIGIT = "0-9๐-๙";
/** Such a sign belongs to the digits: "$1,040". */
export const SIGN = /^[$€£฿]$/u;
const squash = (text: string) => text.replace(/\s/gu, "");
/** Where `part` stands in `text`. "20 บาท" does not stand in "120 บาท". */
function placeOf(text: string, part: string): number {
  const number = new RegExp(`^[${DIGIT}]`, "u").test(part), longer = new RegExp(`[${DIGIT}][,.]?$`, "u");
  let at = text.indexOf(part);
  while (at > 0 && number && longer.test(text.slice(0, at))) at = text.indexOf(part, at + 1);
  return at;
}
const within = (text: string, part: string) => placeOf(squash(text), squash(part)) >= 0;
const latin = (text: string) => text.replace(/[๐-๙]/gu, n => String(n.charCodeAt(0) - 0x0e50));
const DENIED = /ไม่|อย่า(?!ง)|ห้าม|ถ้า|หาก|อาจ(?!ารย์)|น่าจะ|ควร|เหมือน|ทำไม|ไหม|มั้ย|มั้ง|เหรอ|กระมัง|หรือ(?:ยัง|เปล่า)|[?？]/u;
const LOOSE = /(?<!งบ)ประมาณ|คร่าว|เกือบ|ประเมิน|คาด|(?<!เรื่อง)ราว\s*ๆ?\s*$|(?:^|\s)ราว(?:\s|ๆ)|สัก\s*$|สูงสุด|ต่ำสุด|กว่า|เกิน|อย่าง(?:น้อย|มาก|ต่ำ|สูง)|ขั้นต่ำ|ขึ้นไป|ลงมา|เริ่มต้น|ถึง\s*$|เป้า/u;
const LOOSE_AFTER = /^(?:กว่า|หรือ)|โดยประมาณ|คร่าว|ขึ้นไป|ลงมา|อย่าง(?:น้อย|มาก|ต่ำ|สูง)|ขั้นต่ำ|เป้าหมาย/u;
const RISING = /เพิ่ม|โต(?!๊)|(?:สูง|มาก|ดี|เร็ว|แพง|ไว)ขึ้น/u;
const FALLING = /ลด|หดตัว|(?:น้อย|ถูก|ช้า|ต่ำ)ลง|ตก(?!แต่ง|ลง|หลุม)/u;
/**
 * A chart that climbs or falls needs a verb that surely means the amount: one that says its direction
 * ("ลดลง"), or a bare one with only small words up to the amount ("เพิ่มเป็น"). "ลดหย่อนได้" is neither.
 */
const TO_AMOUNT = "(?:ไป|มา|แล้ว|อีก|ได้|เป็น|เหลือ|ถึง|จาก|เฉลี่ย|ราว|ทันที|(?:วัน|เดือน|ปี)ละ|\\s)*$";
const CLIMBS = new RegExp(`(?:เพิ่ม|เติบโต|โต|พุ่ง|สูง|มาก|ดี|เร็ว|แพง|ไว)ขึ้น|(?:เพิ่ม|เติบโต|โต(?!๊)|พุ่ง)${TO_AMOUNT}`, "u");
const DROPS = new RegExp(`(?:ลด|หด|น้อย|ถูก|ช้า|ต่ำ)ลง|(?:ลด|หดตัว|ตก(?!ลง))${TO_AMOUNT}`, "u");
const ASKS = /เท่า(?:ไร|ไหร่)|(?<!เ)กี่|อะไร|ใคร|ที่ไหน|ยังไง|อย่างไร|รู้(?:ไหม|มั้ย|ยัง|หรือ)|(?:ลอง|ให้)?(?:ทาย|เดา)(?:สิ|ดู|กัน|ว่า|ซิ)|\b(?:how (?:much|many)|guess|what)\b/iu;
/** Whether these words ask for what comes after them. */
export const asksFirst = (text: string) => ASKS.test(text);
const DRAINS = /กิน|หมด|เปลือง|ดูด|ใช้(?:ไป|แบต)|เสีย|หายไป/u, REMAINS = /เหลือ|อยู่ที่|ชาร์จ|เต็ม/u;
const RATE = /กำไร|ดอกเบี้ย|ผลตอบแทน|เงินคืน|คืนเงิน|ภาษี|อัตรา|เร็วกว่า/u;
const COUNTED = /^(?:คน|ราย|ท่าน|ชิ้น|ครั้ง|ข้อ|เรื่อง|กล่อง|สี|แห่ง|เที่ยว|ดาว|แอป|คลิก|ซีน|ขั้น|ขั้นตอน|ตอน|หน้า|สัปดาห์|เดือน|ปี|เล่ม|บท|แก้ว|จาน|ชาม|ถุง|ขวด|แผ่น|ใบ|ตัว|คู่|ชุด|สาขา|ร้าน|รายการ|งาน|รอบ|เครื่อง|คัน|ห้อง|ออร์เดอร์|ออเดอร์|คำ|ภาพ|รูป|คลิป|วิดีโอ|โพสต์|สูตร|เมนู|อย่าง|วิธี|จุด|แต้ม|ต้น|ดอก|ลูก|เม็ด|แพ็ก|มื้อ|ประเทศ|จังหวัด)$/u;
const SECONDS: Record<string, number> = { วินาที: 1, วิ: 1, นาที: 60, ชั่วโมง: 3600, ชม: 3600, "ชม.": 3600, วัน: 86400, สัปดาห์: 604800, เดือน: 2592000, ปี: 31536000 };
const SAVING = /ออม|เก็บ|สะสม|หยอด|กระปุก|มีเงิน|เงินก้อน|ฝาก/u;

export function numberParts(value: string): NumberParts | undefined {
  const match = new RegExp(`^([^${DIGIT}]*?)([+−-]?[${DIGIT}][${DIGIT},]*(?:\\.[${DIGIT}]+)?)\\s*([^${DIGIT}]*)$`, "u").exec(value.trim());
  if (!match) return;
  const plain = latin(match[2]).replace(/,/g, "").replace("−", "-");
  const scale = /^(ล้าน|แสน|หมื่น|พัน)/u.exec(match[3])?.[1];
  const amount = Number(plain) * (scale ? { ล้าน: 1e6, แสน: 1e5, หมื่น: 1e4, พัน: 1e3 }[scale]! : 1);
  if (!Number.isFinite(amount)) return;
  return { head: match[1].trim(), digits: match[2], unit: match[3].trim(), amount, decimals: plain.split(".")[1]?.length ?? 0 };
}

const wordsOf = new Intl.Segmenter("th", { granularity: "word" });
/** Which way the amount after `label` went, by the phrase right before it. */
function trendOf(label: string): "up" | "down" | undefined {
  const phrases = label.split(/\s+/u), last = phrases.length > 1 && /^(?:จาก|เป็น|ถึง|อีก|เหลือ)/u.test(phrases.at(-1)!) ? phrases.slice(-2).join(" ") : phrases.at(-1)!;
  const starts = new Set([...wordsOf.segment(last)].map(({ index }) => index));
  const says = (verb: RegExp) => { const at = last.search(verb); return at >= 0 && starts.has(at); };
  const up = says(CLIMBS), down = says(DROPS);
  return up === down ? undefined : up ? "up" : "down";
}

/** Fewest boxes that show the share exactly; ten with one part-filled box otherwise. */
function shareOf(part: number, whole: number, done: boolean): NumberShare | undefined {
  if (!(whole > 0) || part < 0 || part > whole) return;
  const share = part / whole;
  const exact = (n: number) => Math.abs(share * n - Math.round(share * n)) < 1e-6;
  const cells = whole >= 2 && whole <= 12 && Number.isInteger(whole) && Number.isInteger(part)
    ? whole : [4, 5, 6, 8, 10].find(exact) ?? 10;
  return { part: share, cells, filled: exact(cells) ? Math.round(share * cells) : share * cells, done };
}

function side(text: string): PriceSide | undefined {
  const found = motionQuantities(text).at(-1);
  const parts = found && numberParts(found[0]);
  if (!parts) return;
  const label = text.slice(0, found.index).trim();
  const note = text.slice(found.index! + found[0].length).trim();
  return label.length > 28 || note.length > 20 ? undefined : { label, value: found[0].trim(), note, parts };
}

const SAME_PRICE = /ราคา|จาก|เดิม|ปกติ|เต็ม|พิเศษ|โปรโมชั่น|โปร|ตอนนี้|วันนี้|เดือนนี้|ขาย|ลด|เหลือ|เพียง|แค่|ใหม่|เท่านั้น|เอง|ถ้วน|แล้ว|อยู่|ที่|เป็น|มา|ก็|ค่ะ|คะ|ครับ|จ้า|นะ|\s/gu;
const PART_PRICE = /ผ่อน|งวด|ดาวน์|มัดจำ|จอง|(?<!ตัด)ต่อ|ละ(?:\s|$)|ราย(?:วัน|เดือน|ปี)|เฉลี่ย|รวม|คู่|แพ็ก|เซ็ต|ชุด|ที่สอง|อีก|ส่วนลด/u;
/** The difference of two prices. Undefined unless the new amount can only be the price of the thing named before it. */
function savedBaht(title: string, before: PriceSide, after: PriceSide): string | undefined {
  const off = before.parts.amount - after.parts.amount, words = [title, before.label, before.note, after.label, after.note].join(" ");
  if (!(off > 0) || ![before, after].every(({ parts }) => parts.unit === "บาท" && !parts.head && latin(parts.digits) === parts.digits) || !/ราคา/u.test(before.label)
    // "ลดราคา 140 บาท" is the discount itself, "ลดเหลือ 650 บาท" the new price.
    || !(/เหลือ/u.test(after.label) || !/ลด/u.test(after.label) && /ราคา|เพียง|แค่|เป็น/u.test(after.label)) || new RegExp(`[${DIGIT}]`, "u").test(words) || PART_PRICE.test(words) || LOOSE.test(words)
    || [before.note, after.label, after.note].some(text => text.replace(SAME_PRICE, ""))) return;
  const digits = Math.max(before.parts.decimals, after.parts.decimals);
  return off.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

/** What may stand next to a new amount without naming another thing. */
const FILLER = /^(?:ใช้|เวลา|ทำ|เสร็จ|ได้|มี|ใน|ภายใน|จะ|ทั้งหมด|ทันที|เร็ว|ขึ้น|ลง|กลาย|เรา|ร้าน|จ่าย|จริง|ซื้อ|รับ|ไป|เลย|สุทธิ|หลัง|ช่วง|รอบ|ไลฟ์|นี้|เดียว|ทุก|คน|เงิน|ยัง|ถึง|กับ|ให้|คุณ|แต่|และ|โปร|ต่ำ|กว่า|ประมาณ|เกือบ|ราว|ๆ)$/u;
const RENEWED = /(?:รุ่น|แบบ|สูตร|ร้าน|สาขา|เจ้า|ที่|งาน|บ้าน|ตัว|อัน|ชุด|กล่อง|เครื่อง|แพ็กเกจ|เมนู|คน)(?:ใหม่|เดิม|เก่า|อื่น)|คู่แข่ง|(?:ท้อง|ราคา)ตลาด|ทั่วไป/u;
/**
 * Whether the second amount takes the place of the first. A discount, a fee or a rate is
 * no new price, and what costs 80 baht has to be the thing that cost 120.
 */
function replaces(title: string, before: PriceSide, after: PriceSide, lower: boolean): boolean {
  if (["off", "spared"].includes(moneyUse(after.label, after.note, { last: "old" })) || /ลด/u.test(before.label.replace(/ก่อนลด/gu, "")) || !lower && /เหลือ|ลด|เพียง|แค่/u.test(after.label)) return false;
  if ([before, after].some(({ label, note }) => RENEWED.test(`${label} ${note}`)) || /เฉพาะ|สำหรับ|เมื่อ|(?<!ตัด)ต่อ(?!เนื่อง)|ละ(?:\s|$)/u.test(after.note)) return false;
  if (/บาท$/u.test(after.parts.unit)) {
    // A fee may fall too: "ค่าส่งปกติ 60 บาท" to "ค่าส่งเหลือ 20 บาท".
    const fee = /^ค่า\S*?(?=\s*(?:ราคา)?(?:ปกติ|เดิม|เต็ม|เคย|จาก))/u.exec(before.label)?.[0] ?? "";
    const plain = (label: string) => (fee && label.startsWith(fee) ? label.slice(fee.length) : label).replace(/เกือบ|ประมาณ|(?<!เรื่อง)ราว/gu, "");
    if (!["old", "price"].includes(moneyUse(plain(before.label), before.note)) || !["final", "price"].includes(moneyUse(plain(after.label), after.note, { last: "old" })) || /ผ่อน|งวด|ดาวน์|มัดจำ|จอง/u.test(after.label)) return false;
  }
  const known = squash(`${title} ${before.label}`);
  return [...wordsOf.segment(after.label.replace(SAME_PRICE, " "))].every(({ segment, isWordLike }) => !isWordLike || FILLER.test(segment) || known.includes(segment));
}

const opening = (text: string) => text.trim().replace(/^(?:ส่วน|แต่|และ|กับ|หรือ|(?:ใน)?ขณะที่|เทียบกับ|vs\.?(?=\s))\s*(?=\S{3})/iu, "");
/** "iPhone 16" and "MacBook Air M4" are one name. "Netflix 4 จอ" is a name and an amount. */
function latinName(words: readonly string[]): number {
  let end = 0;
  while (end < words.length - 1 && (end ? /^[A-Za-z0-9][A-Za-z0-9.+-]*$/u : /^[A-Za-z][A-Za-z0-9.+-]*$/u).test(words[end])) end += 1;
  return end > 1 && /^[0-9.]+$/u.test(words[end - 1]) && (COUNTED.test(words[end]) || SECONDS[words[end]] || words[end].length < 4) ? end - 1 : end;
}

function versusSide(text: string, reason?: string): VersusSide {
  const copy = opening(text);
  if (reason) return { name: copy, reason, text };
  const amount = side(text);
  if (amount?.label && !amount.note) return { name: opening(amount.label), reason: amount.value, text };
  const words = copy.split(/\s+/u);
  let head = latinName(words) || (words.length > 2 && words[0].length < 5 ? 2 : 1);
  // "ผ่อน 10 เดือน": a number stays with what it counts.
  if (/^[0-9๐-๙][0-9๐-๙.,]*$/u.test(words[head - 1]) && /^[ก-๎]/u.test(words[head] ?? "")) head += head > 1 ? -1 : 1;
  return { name: words.slice(0, head).join(" "), reason: words.slice(head).join(" "), text };
}

function twoSided(props: MotionSceneProps): PriceScene | VersusScene | undefined {
  const items = props.items ?? [];
  const pair = props.leftText && props.rightText ? [props.leftText, props.rightText]
    : items.length === 2 ? items : undefined;
  if (!pair) return;
  const spoken = pair.map(squash).join("");
  const title = props.title && !spoken.includes(squash(props.title)) ? props.title : "";
  const [before, after] = pair.map(side);
  const size = ({ parts }: PriceSide) => parts.amount * (SECONDS[parts.unit] ?? 1);
  const alike = before && after && (before.parts.unit === after.parts.unit
    || Boolean(SECONDS[before.parts.unit] && SECONDS[after.parts.unit]));
  if (alike && !DENIED.test([title, ...pair].join(" "))) {
    const lower = size(after) < size(before);
    const was = /เดิม|จาก|ปกติ|เคย|ก่อน|เต็ม/u.test(before.label);
    const now = /เหลือ|ลด|ตอนนี้|พิเศษ|เพียง|แค่|ใหม่|เป็น|วันนี้/u.test(after.label);
    if (was && now && size(before) !== size(after) && replaces(title, before, after, lower)) {
      const saved = savedBaht(title, before, after);
      return { kind: "price", title, before, after, lower, baht: /บาท$/u.test(before.parts.unit), ...(saved ? { saved } : {}) };
    }
  }
  const reasons = props.leftText && props.rightText ? items.filter(item => !spoken.includes(squash(item))) : [];
  const [left, right] = pair.map((text, i) => versusSide(text, reasons.length === 2 ? reasons[i] : undefined));
  return { kind: "versus", title, left, right };
}

const RESULT = /มี|ได้|เป็น|ครบ|รวม|เก็บ|ออม|สะสม|เงินก้อน|ถึง|เป้า|เท่ากับ|ยอด|เหลือ|(?:วัน|สัปดาห์|เดือน|ปี)ละ/u;
const SPENT = /ซื้อ|จ่าย|(?<!เงิน|ไว้)ใช้|กิน|(?<!มูล)ค่า|ถอน|ดอกเบี้ย|อยาก|ราคา|ลด|เสีย|โอน|(?<!ทำ)ให้|บริจาค|ยืม|หาย|ขาด|อีก/u;
function saving(props: MotionSceneProps): SavingScene | undefined {
  let lines: string[] = [], starts: number[] | undefined;
  for (const line of [props.title, ...(props.items ?? []), props.leftText, props.rightText])
    if (line && !lines.some(shown => within(shown, line))) lines.push(line);
  if (props.badgeText && !lines.some(line => within(line, props.badgeText!))) {
    const title = props.title ?? "", items = props.items ?? [];
    if (title && items.length) {
      // The amount is said right after the title, so it completes the title's last phrase.
      const cut = title.lastIndexOf(" ") + 1;
      lines = [title.slice(0, cut).trim(), `${title.slice(cut)} ${props.badgeText}`, ...items].filter(Boolean);
      // The voice rests between the phrases, so the last one starts later than its place in the text.
      starts = [...(cut ? [0] : []), cut ? 1 - 0.7 * (1 - cut / title.length) : 0, ...items.map((_, i) => i + 2)];
    } else if (items.length) lines = [props.badgeText, ...items];
    else lines.push(props.badgeText);
  }
  const text = lines.join(" ");
  if (lines.length < 2 || lines.length > 5 || !SAVING.test(text) || /ไม่|อย่า(?!ง)|ห้าม|หนี้|หมด/u.test(text)) return;
  const goal = side(lines[lines.length - 1]);
  if (!goal || !/บาท$/u.test(goal.parts.unit) || goal.note) return;
  const amounts = lines.slice(0, -1).flatMap(line => motionQuantities(line))
    .map(found => numberParts(found[0])).filter(parts => parts && /บาท$/u.test(parts.unit));
  if (!amounts.length) return;
  const times = goal.parts.amount / amounts[0]!.amount;
  // What the money is spent on, or a smaller amount, is not what the saving adds up to.
  if (!(times > 1) || SPENT.test(goal.label) || goal.label && !RESULT.test(goal.label)) return;
  starts ??= lines.map((_, i) => i);
  return { kind: "saving", lines, starts, count: props.badgeText && props.title && props.items?.length ? props.items.length + 2 : lines.length, goal, ...(Number.isInteger(times) && times >= 2 && times <= 21 ? { coins: times } : {}) };
}

/** When each line of a savings card is said, from the time each text of the card is said. */
export function savingLineTimes({ starts, count }: SavingScene, at: (i: number, count: number) => number): number[] {
  return starts.map(start => {
    const i = Math.floor(start), from = at(i, count);
    return start > i ? from + (at(i + 1, count) - from) * (start - i) : from;
  });
}

/** A result stands at least this long, even when its phrase starts later. */
const RESULT_LEFT_MS = 500;
/** A single amount can wait for its own word until this long before the end of the card. */
const AMOUNT_LEFT_MS = 1050;

/** When the text after the amount that has another amount in it is said; 0 without one. */
export function noteStart(scene: NumberScene, times: readonly number[], durationMs: number): number {
  return scene.kind === "value" && times.length === scene.order.count && new RegExp(`[${DIGIT}]`, "u").test(scene.note)
    ? Math.max(0, Math.min(times[times.length - 1], durationMs - RESULT_LEFT_MS)) : 0;
}

/**
 * From when a card may show its result, from the time each text of the card is said: never before the
 * phrase that brings it. 0 when the card has no times for its own texts.
 */
export function resultStart(scene: NumberScene, times: readonly number[], durationMs: number, statements: readonly number[] = []): number {
  const early = (ms: number) => Math.max(0, Math.min(ms, durationMs - RESULT_LEFT_MS));
  if (scene.kind === "price" || scene.kind === "versus") return times.length === (scene.title || scene.kind === "versus" && scene.rates ? 3 : 2) ? early(Math.max(...times, ...statements)) : 0;
  if (scene.kind === "saving") return times.length === scene.count ? early(savingLineTimes(scene, i => times[i]).at(-1)!) : 0;
  const { order: { value: place, count }, label } = scene;
  if (times.length !== count) return 0;
  const before = place ? times[place - 1] : 0, word = Math.min(times[place], durationMs - AMOUNT_LEFT_MS);
  // The words right before an amount belong to its phrase; the voice rests before that phrase.
  const cut = label.lastIndexOf(" ") + 1;
  return Math.max(word, early(cut && place ? before + (times[place] - before) * (1 - 0.7 * (1 - cut / label.length)) : before));
}

/** The first line above the total that a card brings in once its headline has gone. The lines
 * said under the headline were read as captions; the last one always stays, so the total is explained. */
export function savingLinesFrom(scene: SavingScene, said: (i: number, count: number) => number, held: number): number {
  const steps = savingLineTimes(scene, said).slice(0, -1), next = steps.findIndex(at => at >= held);
  return Math.max(0, next < 0 ? steps.length - 1 : next);
}

/** Lines that waited for the headline to leave come in one after the other, this far apart. */
export const HELD_STEP_MS = 120;

/** "เดือนนี้ อ่านหนังสือจบ": a name or a time and one phrase. A whole sentence before the last phrase is a story, and its amount waits. */
function leadsOn(label: string): boolean {
  const before = label.slice(0, Math.max(0, label.lastIndexOf(" ")));
  return label !== "" && !ASKS.test(label) && !new RegExp(`[${DIGIT}]`, "u").test(before) && baseGraphemeCount(before) <= 12;
}

/** "ร้านทั่วไปโดน 7.49%", "ร้าน Mall โดน 10.7%": the rates of two of a kind stand side by side, neither above the other. */
function twoRates(props: MotionSceneProps): VersusScene | undefined {
  const { title, badgeText: badge, items } = props, second = items?.length === 1 ? side(items[0]) : undefined;
  if (!title || !badge || !second?.label || second.note || DENIED.test(`${title} ${items![0]}`) || title.length > 40) return;
  const first = numberParts(badge.trim());
  if (!first || first.head || !/^(?:%|เปอร์เซ็นต์)$/u.test(first.unit) || second.parts.unit !== first.unit || motionQuantities(title).length) return;
  // Of a kind: both names open with the same word.
  const [{ segment }] = wordsOf.segment(second.label);
  if (segment.length < 3 || segment === second.label || !title.startsWith(segment) || /^(?:ลด|เพิ่ม|โต|กำไร|ยอด)/u.test(segment)) return;
  return { kind: "versus", title: "", rates: true, left: { name: title, reason: badge, text: `${title} ${badge}` }, right: { name: second.label, reason: second.value, text: items![0] } };
}

/** The chart of what goes down says the wrong thing over words about what is gained. */
const GAINED = /กำไร|คืนทุน|คุ้ม|รายได้|ยอดขาย|ได้เงิน/u;
/** "โตขึ้น 54% แบบไม่ต้องยิงแอด": how it was done does not deny the amount. */
const WITHOUT = /(?:แบบ|โดย)(?:ที่)?ไม่/gu;
const PUT_BY = /เก็บ|ออม|สะสม|หยอด|ผ่อน|จ่าย|ได้|ครบ|ระดม/u, NEW_PRICE = /เหลือ|ราคา|ลด|เพียง|แค่/u;

function value(props: MotionSceneProps): ValueScene | undefined {
  const badge = props.badgeText?.trim();
  if (!badge || !new RegExp(`[${DIGIT}]|[ก-๙]`, "u").test(badge)) return;
  const title = props.title ?? "";
  const items = props.items ?? [];
  const inOrder = [title, badge, ...items].filter(Boolean);
  const sentence = inOrder.join(" ");
  const of = new RegExp(`([${DIGIT}][${DIGIT},.]*)\\s*([^\\s${DIGIT}]{0,10}?)\\s*(จาก(?:ทั้งหมด)?|ใน)\\s*([${DIGIT}][${DIGIT},.]*)\\s*([^\\s${DIGIT}]{0,12})`, "u").exec(sentence);
  const counted = of && of[2] !== "%" && squash(of[0]).includes(squash(badge))
    && (of[3] !== "ใน" || (!of[2] && !/วินาที|นาที|ชั่วโมง|วัน|สัปดาห์|เดือน|ปี/u.test(of[5]))) ? of : null;
  // "เหลือ 199 จาก 1,000 บาท": a new price and the old one, no share of anything.
  const amounts = counted ? [counted[1], counted[4]].map(text => Number(latin(text).replace(/,/g, ""))) : [];
  const before = sentence.slice(0, counted?.index ?? 0);
  const repriced = counted && counted[3] === "จาก" && !counted[2] && /^(?:บาท|฿)/u.test(counted[5]) && amounts[0] < amounts[1] && (NEW_PRICE.test(before) || !PUT_BY.test(before));
  const shown = repriced ? counted[1] : counted ? counted[0].trim() : badge;
  const at = counted ? placeOf(sentence, shown) : title ? title.length + 1 : 0;
  if (at < 0) return;
  const label = sentence.slice(0, at).trim();
  const note = sentence.slice(at + shown.length).trim();
  if (label.length > 80 || note.length > 90) return;
  // Every authored field has to be on the card. Anything else keeps the plain layout.
  const said = squash(sentence);
  if ([title, ...items, props.leftText, props.rightText].some(text => text && !said.includes(squash(text)))) return;
  const parts = counted && !repriced ? undefined : numberParts(shown);
  const scope = `${label} ${parts?.head ?? ""}`;
  const plain = !DENIED.test(sentence.replace(WITHOUT, " ")) && !LOOSE.test(scope) && !LOOSE_AFTER.test(note);
  const up = RISING.test(label), down = FALLING.test(label);
  const way = plain ? trendOf(label) : undefined, trend = way === "down" && GAINED.test(note) ? undefined : way;
  const done = /เสร็จ|สำเร็จ|ผ่าน|ครบ|คืบหน้า|ทำ|ส่ง|เรียน|ตอบ|เช็ก|ตรวจ|เตรียม|แพ็ก/u.test(sentence);
  const share = !plain || up || down || RATE.test(label) ? undefined
    : counted ? repriced ? undefined : shareOf(amounts[0], amounts[1], true)
      : parts && /^(?:%|เปอร์เซ็นต์)$/u.test(parts.unit) ? shareOf(parts.amount, 100, done) : undefined;
  const unit = parts?.unit ?? "";
  const whole = parts && Number.isInteger(parts.amount) ? parts.amount : 0;
  const reading = /อ่าน|หนังสือ|นิยาย|การ์ตูน|นิทาน/u.test(sentence);
  const art: NumberArt = share && /แบต/u.test(label) ? "battery"
    : /เล่ม$/u.test(shown) && whole > 0 && whole <= 12 ? "books"
    : reading && /(?:หน้า|บท|ตอน|เล่ม)$/u.test(shown) ? "pages"
    : trend ? "trend"
    : repriced || /บาท$/u.test(shown) ? "coins"
    : /(?:วินาที|วิ|นาที|ชั่วโมง|ชม\.?)$/u.test(shown) ? "clock"
    : unit === "วัน" && whole > 0 && whole <= 31 ? "days"
    : plain && COUNTED.test(unit) && whole > 1 && whole <= 60 ? "tiles" : "wave";
  return { kind: "value", label, value: shown, note, ...(items.length > 1 && note === items.join(" ") ? { notes: items } : {}), order: { value: title ? 1 : 0, count: inOrder.length }, ...(parts ? { parts } : {}), ...(share ? { share } : {}), ...(trend ? { trend } : {}), ...(ASKS.test(label) ? { asks: true } : leadsOn(label) ? { leads: true } : {}),
    ...(art === "battery" && DRAINS.test(label.split(/\s+/u).at(-1)!) && !REMAINS.test(label.split(/\s+/u).at(-1)!) ? { drains: true } : {}), art };
}

/**
 * Reads the number, price pair or comparison a script-written card holds. Undefined
 * means the card keeps its plain layout.
 */
export function readNumberScene(templateId: MotionTemplateId, props: MotionSceneProps): NumberScene | undefined {
  if (props.copySource !== "script" || props.hyperframeCode || props.codeLines?.length || props.stackLabels?.length) return;
  const { archetypeId, themeId } = motionTemplateEntry(templateId);
  if (themeId === "paper-cutout-doc" || themeId === "social-chat-sim" || themeId === "doodle-explainer") return;
  const chart = archetypeId === "chart-vs-reality";
  if (archetypeId === "before-after-split" || (chart && props.leftText && props.rightText && !props.badgeText)) return twoSided(props);
  if (chart || templateId === "hyperframe.kinetic-stat" || templateId === "bento.glass-metrics") {
    if (props.boardStyle && !["terminal-spec", "lufs-meter"].includes(props.boardStyle)) return;
    return saving(props) ?? twoRates(props) ?? value(props);
  }
}
