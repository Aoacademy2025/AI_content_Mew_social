import { announcedList, CALL_TO_ACTION, isStep, spokenKey, spokenPhrases } from "./motion-insert-copy";
import { numberedPoints } from "./numbered-points";
import { tokenizeWords } from "./tts-timing";

/** One list the speaker names: "3 ขั้นตอนนี้", then the points. */
export type SpokenList = {
  /** The phrase that announces it, or -1 when the points only carry their own numbers. */
  announced: number;
  /** The first and one past the last phrase of the list. */
  from: number;
  to: number;
  /** Phrase index → the number of that point. A phrase between two points has none. */
  points: Map<number, number>;
};

/** The list is over: a summing-up or a promise, never one more point. */
export const CLOSES_LIST = /^(?:แล้ว|และ)?(?:(?:ทำ|เพียง)?(?:เท่านี้|แค่นี้)|เพียงเท่านี้|เสร็จ(?:แล้ว|เรียบร้อย|สิ้น)?(?=\s|$)|จบ(?:แล้ว|เลย)?(?=\s|$)|(?:ทำ)?ครบ|ทั้งหมดนี้|สรุป(?:คือ|ว่า|แล้ว|ง่าย|สั้น)|that'?s (?:it|all))/iu;
/** Adds to the point before it, or speaks about the list. */
export const SUPPORTS = /^(?:เพราะ|ทำให้|ทันที|ซึ่ง|จะ|ก็|เพื่อ|โดย|เช่น|ไม่งั้น|ไม่อย่างนั้น|ช่วย|แต่|ที่|คือ|หรือ|และจะ|because|so\b|หลายคน|คน(?:ส่วนใหญ่|ทั่วไป)|ส่วนใหญ่|รู้ไหม|เชื่อไหม|ง่ายมาก|ไม่ยาก|บอกเลย|จำไว้)|^\S*จะ(?!ต้อง)/iu;
/** What a speaker adds once every point is said. */
const AFTERWARDS = /^(?:ตอนนี้|หลังจากนั้น|ทำ(?:แค่|ทุก|ตาม|ต่อ|ได้|แล้ว|เป็นประจำ)|รับรอง|ใคร|ถ้า|พรุ่งนี้|then\b|now\b)|เห็นผล|ได้เลย|แน่นอน|ดีขึ้น|ช่วยได้/iu;
const SOFT_CLOSE = /^(?:แล้ว)?ลอง(?:ทำ|ดู|เอา|นำ|ไป)/u;
const LEANS = /^(?:แล้ว|จากนั้น|สุดท้าย|และ|ก่อน)/u;
/** Still part of the announcement: "3 สิ่ง | ที่ห้ามทำ". */
const REST = /^(?:ที่|นี้|ต่อไปนี้|ง่าย\s*ๆ|ดังนี้|คือ$|มีอะไรบ้าง|มีดังนี้)/u;

const THAI_DIGITS = "๐๑๒๓๔๕๖๗๘๙";
const ORDER = ["", "หนึ่ง", "สอง", "สาม", "สี่", "ห้า", "หก", "เจ็ด", "แปด", "เก้า", "สิบ"];
const ENGLISH_ORDER = ["", "first", "second", "third", "fourth", "fifth", "sixth", "seventh", "eighth", "ninth", "tenth"];
const SORT = "(?:ข้อ|ขั้น(?:ตอน)?|สเต็ป|สเตป|วิธี|อย่าง|เรื่อง|จุด|อันดับ|สิ่ง|step|tip|no\\.?|number)";
const NUMERAL = `([0-9๐-๙]{1,2}|${ORDER.slice(1).join("|")})`;
const OWN_MARK = new RegExp(`^(?:${NUMERAL}[.)](?![0-9๐-๙])|(${ORDER.slice(1).join("|")})\\s)`, "u");
const OWN_ORDER = new RegExp(`^${SORT}\\s*(?:ที่\\s*)?${NUMERAL}(?![0-9๐-๙])`, "iu");
const FIRST = new RegExp(`^(?:${SORT}แรก|เริ่มแรก|first\\b)`, "iu");
const LAST = new RegExp(`^(?:และ)?(?:${SORT})?สุดท้าย|^(?:and )?(?:finally|last)\\b`, "iu");

const numberOf = (text: string) => ORDER.indexOf(text) > 0 ? ORDER.indexOf(text)
  : Number([...text].map((digit) => THAI_DIGITS.includes(digit) ? THAI_DIGITS.indexOf(digit) : digit).join(""));

/** The number a phrase gives itself: "1.", "ข้อสอง", "ขั้นที่ 3", "สุดท้าย". */
function ownNumber(phrase: string, last: number): number {
  const own = phrase.match(OWN_MARK) ?? phrase.match(OWN_ORDER);
  if (own) return numberOf(own[1] ?? own[2]);
  if (FIRST.test(phrase)) return 1;
  const english = ENGLISH_ORDER.indexOf(phrase.split(/[\s,:]/u)[0].toLowerCase());
  return english > 0 ? english : last && LAST.test(phrase) ? last + 1 : 0;
}

/** Points that carry their own numbers, from 1 on without a gap. */
function selfNumbered(phrases: readonly string[], from: number, to: number): Map<number, number> | null {
  const points = new Map<number, number>();
  for (let i = from; i < to; i++) {
    const number = ownNumber(phrases[i], points.size);
    if (number && number === points.size + 1) points.set(i, number);
    else if (number) return null;
  }
  return points.size > 1 ? points : null;
}

const firstWord = (phrase: string) => tokenizeWords(phrase)[0]?.word ?? "";

/** Which of the phrases after "`count` ข้อ" are its points, or null when that is not certain. */
function pointsOf(phrases: readonly string[], from: number, to: number, count: number): number[] | null {
  const all = Array.from({ length: to - from }, (_, i) => from + i);
  const own = all.filter((i) => isStep(phrases[i]) || !SUPPORTS.test(phrases[i]));
  const first = own.slice(0, count);
  if (first.length < count) return null;
  // "บัตรประชาชน เงินสด เล่มเก่า และจองคิว": "and" stands before the last point, and it is the one that completes the count.
  const closes = first.filter((i) => /^(?:และ|แล้วก็)/u.test(phrases[i]));
  if (count > 2 && closes.length === 1 && closes[0] === first[count - 1] && own[count] !== undefined && !LEANS.test(phrases[own[count]])) return first;
  // "งดน้ำหวาน งดของทอด งดมื้อดึก": one form, and what follows has another.
  const word = firstWord(phrases[first[0]]);
  const same = (i: number | undefined) => i !== undefined && firstWord(phrases[i]) === word;
  if (word && first.every(same) && !same(own[count])) return first;
  const steps = own.filter((i) => isStep(phrases[i]));
  const without = (...patterns: RegExp[]) => steps.filter((i) => i === from || !patterns.some((pattern) => pattern.test(phrases[i])));
  for (const some of [steps, without(SOFT_CLOSE), without(LEANS), without(SOFT_CLOSE, LEANS)]) if (some.length === count) return some;
  // Things to look at, then "แล้วลอง…": that last one is not of their kind.
  const turns = (i: number) => LEANS.test(phrases[i]) && isStep(phrases[i]) && !isStep(phrases[first[0]]);
  if (first.some(turns)) return null;
  const next = own[count];
  return next === undefined || LEANS.test(phrases[next]) && !first.some((i) => LEANS.test(phrases[i]))
    || !isStep(phrases[next]) && AFTERWARDS.test(phrases[next]) ? first : null;
}

/** "แก้สองข้อนี้" after a list of two: the points just named, not two new ones. */
function looksBack(phrases: readonly string[], lists: readonly SpokenList[], i: number): boolean {
  const said = announcedList(phrases[i]);
  if (!said?.plain || !lists.some((list) => list.to <= i && list.points.size === said.count)) return false;
  // "แล้วพก 3 อย่างนี้ พกน้ำ พกยา พกไฟฉาย" does name new ones.
  const next = phrases.slice(i + 1, i + 1 + said.count);
  return next.length < said.count || !next.every(isStep) && next.some((phrase) => firstWord(phrase) !== firstWord(next[0]));
}

/**
 * The lists a script announces, with the number of each point as the speaker counts them.
 * In any doubt about which phrases are the points there is no list, so nothing gets a wrong number.
 */
export function spokenLists(phrases: readonly string[]): SpokenList[] {
  const lists: SpokenList[] = [];
  const count = phrases.length;
  // What the captions number, the card numbers the same way.
  const captioned = numberedPoints(phrases.map((text) => ({ text })), 40);
  const heads = phrases.flatMap((phrase, i) => {
    const found = announcedList(phrase);
    return found ? [{ at: i, ...found }] : [];
  });
  for (const [h, head] of heads.entries()) {
    const at = head.at;
    if (looksBack(phrases, lists, at)) continue;
    let from = at + 1;
    while (from < count && REST.test(phrases[from])) from++;
    let to = from;
    while (to < (heads[h + 1]?.at ?? count) && !CLOSES_LIST.test(phrases[to]) && !CALL_TO_ACTION.test(phrases[to])) to++;
    const same = Array.from({ length: head.count }, (_, i) => from + i);
    const chosen = same.every((i, n) => captioned.get(i) === n + 1) ? same : null;
    const points = chosen ? null : selfNumbered(phrases, from, to);
    const found = points ? [...points.keys()] : chosen ?? pointsOf(phrases, from, to, head.count);
    if (found) lists.push({ announced: at, from, to: found.at(-1)! + 1, points: points ?? new Map(found.map((i, n) => [i, n + 1])) });
  }
  if (lists.length) return lists;
  const points = selfNumbered(phrases, 0, count);
  if (!points) return [];
  const found = [...points.keys()];
  return [{ announced: -1, from: found[0], to: found.at(-1)! + 1, points }];
}

/** Where two phrases were written as one: a reason and what follows, or a short name in Latin letters. */
const JOINT = /^(?:เพราะ\S+|(?=.{1,16}\s+[ก-๎])\S*(?: \S+)?[A-Za-z])\s+(?=[ก-๎])/u;
const partsOf = (phrase: string): string[] => {
  const first = phrase.match(JOINT)?.[0];
  return first && !SUPPORTS.test(phrase.slice(first.length)) ? [first.trim(), ...partsOf(phrase.slice(first.length))] : [phrase];
};

/**
 * The phrases with the points of a list apart that were written as one: "ดู 3 จุด ค่า SPF เนื้อครีม
 * วันหมดอายุ". Only when there are too few points without it, and exactly as many as announced with it.
 */
export function openListPhrases(phrases: readonly string[]): readonly string[] {
  const lists = spokenLists(phrases);
  for (const [at, phrase] of phrases.entries()) {
    const count = announcedList(phrase)?.count;
    if (!count || lists.some((list) => list.announced === at || list.points.has(at)) || looksBack(phrases, lists, at)) continue;
    let to = at + 1;
    while (to < phrases.length && !announcedList(phrases[to]) && !CLOSES_LIST.test(phrases[to]) && !CALL_TO_ACTION.test(phrases[to])) to++;
    const own = (some: readonly string[]) => some.filter((one) => !SOFT_CLOSE.test(one) && !REST.test(one) && (isStep(one) || !SUPPORTS.test(one))).length;
    const closed = phrases.slice(at + 1, to), open = closed.flatMap(partsOf);
    if (own(closed) >= count || own(open) !== count) continue;
    const all = [...phrases.slice(0, at + 1), ...open, ...phrases.slice(to)];
    if (spokenLists(all).some((list) => list.announced === at)) return openListPhrases(all);
  }
  return phrases;
}

/** The number of each row in the list the whole script tells, for a card that shows a part of it. What is no point has none. */
export function marksInScript(script: string, items: readonly string[]): string[] | undefined {
  const phrases = spokenPhrases(script);
  const points = new Map(spokenLists(phrases).flatMap((list) => [...list.points].map(([i, number]) => [spokenKey(phrases[i]), String(number)] as const)));
  return points.size ? items.map((item) => points.get(spokenKey(item)) ?? "") : undefined;
}

/** Whether `text` announces a list of another length than these rows. */
export function otherCount(text: string, rows: number): boolean {
  const said = spokenPhrases(text).map((phrase) => announcedList(phrase)?.count).find(Boolean);
  return said !== undefined && said !== rows;
}

/** The marks of a numbered checklist made from `text`, when it announces its points. The other rows get none. */
export function checklistMarks(text: string, items: readonly string[]): string[] | undefined {
  const phrases = spokenPhrases(text);
  const points = spokenLists(phrases).flatMap((list) => [...list.points].map(([i, number]) => [spokenKey(phrases[i]), number] as const));
  const marks = items.map((item) => points.find(([key]) => key === spokenKey(item))?.[1]);
  return points.length && marks.filter(Boolean).length === points.length ? marks.map((mark) => mark ? String(mark) : "") : undefined;
}
