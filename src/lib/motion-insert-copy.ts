import {
  scriptBodyGroups,
  scriptStepRows,
  type MotionSceneProps,
  type MotionTemplateConfig,
  type MotionTemplateId,
} from "@/lib/motion-broll-catalog";
import { stripNonMetricDatesAndClockTimes } from "./motion-narrative";
import { baseGraphemeCount } from "./card-line-budget";
import { readNumberScene } from "./motion-number-scene";
import { ENDS_IN_NAME, isShare, motionQuantities, opensShare, THEN_RE } from "./thai-quantities";
import { isFirstLookText } from "./look";
import { TELLS, TIME } from "./phrase-breaks";

/**
 * What a card says, written for the layout it is on.
 *
 * Every rule here keeps the words of its span complete and in spoken order: the texts of
 * the card, read one after another, are the script again. A layout that cannot hold them
 * returns null, so the caller can give the script a second card instead of losing a line.
 */
type CardCopy = Pick<MotionSceneProps,
  "title" | "subtitle" | "items" | "leftText" | "rightText" | "badgeText" | "stepOffset" | "rowMarks">;

type Layout = {
  kind: "steps" | "topic" | "messages" | "number" | "sides" | "sentence" | "planned";
  rows?: number;
};

const LAYOUTS: Record<MotionTemplateId, Layout> = {
  "doodle.hook-character": { kind: "sentence" },
  "doodle.screen-showcase": { kind: "sentence" },
  "doodle.step-checklist": { kind: "topic", rows: 3 },
  "doodle.three-cards-progression": { kind: "topic", rows: 3 },
  "doodle.flow-diagram": { kind: "topic", rows: 3 },
  "doodle.before-after-split": { kind: "sides" },
  "doodle.chart-vs-reality": { kind: "planned" },
  "doodle.price-slash-cta": { kind: "planned" },
  "cue.step-checklist": { kind: "steps", rows: 6 },
  "cue.before-after-split": { kind: "sides" },
  "cue.chart-vs-reality": { kind: "number", rows: 3 },
  "cue.price-slash-cta": { kind: "planned" },
  "hyperframe.kinetic-stat": { kind: "number", rows: 3 },
  "hyperframe.flow-diagram": { kind: "topic", rows: 3 },
  "paper.headline-highlighter": { kind: "topic", rows: 3 },
  "paper.evidence-dossier": { kind: "topic", rows: 4 },
  "paper.quote-stamp": { kind: "topic", rows: 3 },
  "paper.chronicle-timeline": { kind: "topic", rows: 3 },
  "chat.dm-conversation": { kind: "messages", rows: 4 },
  "chat.notification-stack": { kind: "messages", rows: 4 },
  "chat.viral-comment-reply": { kind: "planned" },
  "bento.glass-metrics": { kind: "number", rows: 3 },
  "bento.feature-matrix": { kind: "topic", rows: 3 },
  "bento.pricing-verdict": { kind: "sides" },
  "bento.era-versus-card": { kind: "sides" },
};

const TITLE_CHARS = 80;
const ROW_CHARS = 80;
const SIDE_CHARS = 64;
const VALUE_CHARS = 40;

/** Letters and digits only: how two spellings of the same speech are compared. */
export const spokenKey = (text: string) => text.replace(/[^\p{L}\p{M}\p{N}%฿]+/gu, "");
const tidy = (text: string) => text.replace(/[,;]+$/u, "").trim();

// Counted things a customer says that the caption rules do not need to know about.
const WEIGHED = /[0-9๐-๙][0-9๐-๙,.]*\s*(?:ล้าน|แสน|หมื่น|พัน)?\s*(?:ตัน|ไร่|กระสอบ|กระปุก|หยด|ซอง|กล่อง)(?![ก-ฮะ-ฺเ-ไ็-๎])/gu;
const COUNTED = /(?:เฉลี่ย|รวม|กว่า)?\s*[0-9๐-๙][0-9๐-๙,.]*\s*(?:(?:จาก|ใน)\s*[0-9๐-๙][0-9๐-๙,.]*\s*)?(?:ล้าน|แสน|หมื่น|พัน)?\s*(?:แก้ว|จาน|ชาม|ถุง|ขวด|แผ่น|ใบ|ตัว|คู่|ชุด|สาขา|รายการ|งาน|คะแนน|กม\.?|กก\.?|มล\.?|ซม\.?|มม\.?|(?:กิโล|เมกะ)?วัตต์|ก้าว|รอบ|เครื่อง|คัน|ห้อง|ที่นั่ง|ออ(?:ร์)?เดอร์|บท|คำ|ภาพ|รูป|คลิป|โพสต์|สูตร|เมนู|อย่าง|วิธี|จุด|แต้ม|ผู้ติดตาม|ชั้น|ต้น|ดอก|ลูก|เม็ด|แพ็ก|ล้าน|แสน|หมื่น|พัน)(?![ก-ฮ]{2}|ไหน)/gu;
const COUNTER_START = /^(?:แก้ว|จาน|ชาม|ถุง|ขวด|แผ่น|ใบ|ตัว|คู่|ชุด|สาขา|รายการ|งาน|คะแนน|กม\.?|กก\.?|มล\.?|ซม\.?|มม\.?|มก\.?|ก้าว|รอบ|เครื่อง|คัน|ห้อง|ที่นั่ง|ออ(?:ร์)?เดอร์|บท|คำ|ภาพ|รูป|คลิป|โพสต์|สูตร|เมนู|อย่าง|วิธี|จุด|แต้ม|ผู้ติดตาม|ชั้น|ต้น|ดอก|ลูก|เม็ด|แพ็ก|ฟอง|ช้อน|ซอง|เส้น|หยด|กลีบ|กระป๋อง|ถ้วย|ตารางเมตร|ตารางวา|ตร\.\s?[มว]\.?|ไร่|เมตร|เซนติเมตร|กิโลเมตร|กิโล|มิลลิลิตร|สถานี|ป้าย|องศา|วัตต์|(?:กิโล)?แคล(?:อรี่?)?|(?:มิลลิ)?กรัม|ลิตร|ซีซี|นิ้ว|ฟุต)(?![ก-ฮ]{2}|ไหน)/u;
const MONTH_START = /^(?:(?:มกรา|มีนา|พฤษภา|กรกฎา|สิงหา|ตุลา|ธันวา)(?:คม)?|กุมภา(?:พันธ์)?|(?:เมษา|มิถุนา|กันยา|พฤศจิกา)(?:ยน)?|(?:ม\.?ค|ก\.?พ|มี\.?ค|เม\.?ย|พ\.?ค|มิ\.?ย|ก\.?ค|ส\.?ค|ก\.?ย|ต\.?ค|พ\.?ย|ธ\.?ค)\.)(?!(?!นี้|หน้า|ปี)[ก-ฮ])/u;

const SHARE = /[0-9๐-๙][0-9๐-๙,.]*\s*(?:จาก|ใน)\s*[0-9๐-๙][0-9๐-๙,.]*\s*(?:คน|ครั้ง|ร้าน|ข้อ|วัน(?!นี้|นั้น))?/gu;

const SIGNED = /[$€£]\s?[0-9][0-9,.]*(?<![,.])(?:\s?(?:k|million|billion)\b)?/giu;

type Value = { start: number; end: number; text: string };

/** Amounts that can stand large on a number card. Clock times and dates are not amounts. */
export function spokenValues(text: string): Value[] {
  const metric = stripNonMetricDatesAndClockTimes(text);
  const found = [...motionQuantities(text), ...text.matchAll(COUNTED), ...(isFirstLookText() ? [] : text.matchAll(WEIGHED)), ...text.matchAll(SHARE), ...text.matchAll(SIGNED)].map(match => {
    const lead = match[0].length - match[0].trimStart().length;
    const value = match[0].trim();
    return { start: match.index! + lead, end: match.index! + lead + value.length, text: value };
  }).filter(value => /[0-9๐-๙]/u.test(value.text) || value.text.length > 3)
    // "390 วันนี้" is a price followed by a day, not 390 days.
    .filter(value => !/^(?:นี้|นั้น|หน้า|ก่อน|ที่\s*[0-9๐-๙])/u.test(text.slice(value.end)))
    .filter(value => metric.includes(value.text.replace(/\s+/gu, " ")))
    .filter(value => isFirstLookText() || !/^[0-9๐-๙]/u.test(value.text) || ENDS_IN_AMOUNT.test(value.text) || !ENDS_IN_NAME.test(text.slice(0, value.start)))
    // "66 ครั้งต่อนาที" is one amount. "%" and prices keep standing by themselves.
    .map(value => {
      const per = /ครั้ง$/u.test(value.text) ? text.slice(value.end).match(/^\s?ต่อ(?:วินาที|นาที|ชั่วโมง|วัน|คืน|สัปดาห์|เดือน|ปี)(?![ก-ฮ])/u)?.[0] ?? "" : "";
      return per ? { ...value, end: value.end + per.length, text: value.text + per } : value;
    })
    .sort((a, b) => a.start - b.start || b.end - a.end);
  const out: Value[] = [];
  for (const value of found) {
    const last = out[out.length - 1];
    if (!last || value.start >= last.end) out.push(value);
    else if (value.end > last.end) out[out.length - 1] = { start: last.start, end: value.end, text: text.slice(last.start, value.end) };
  }
  return out;
}

const AMOUNT_END = "(?:บาท|฿|%|เปอร์เซ็นต์)";
const PERIOD_START = "(?:[0-9๐-๙][0-9๐-๙,.]*|(?:ครึ่ง|หนึ่ง|สอง|สาม|สี่|ห้า|หก|เจ็ด|แปด|เก้า|สิบ|ยี่|เอ็ด|ร้อย)+)\\s*(?:นาที|ชั่วโมง|วัน|สัปดาห์|อาทิตย์|เดือน|ปี)(?=[ก-ฮเ-ไ])";
/** "วันละ 20 บาท | สิบวันได้ 200 บาท": after an amount, a stretch of time with its own verb is news. */
const NEXT_PERIOD = new RegExp(`(?<=${AMOUNT_END})\\s+(?=${PERIOD_START})`, "u");
/** "1 ชิ้น 199 บาท | 3 ชิ้น 500 บาท": the next count has a price of its own. "ปรับ 500 | ครั้งที่ 3": which time, not how many. */
const NEXT_OFFER = new RegExp(`(?<=${AMOUNT_END})\\s+(?=[0-9๐-๙][0-9๐-๙,.]*\\s*[ก-๎]+\\s*[0-9๐-๙][0-9๐-๙,.]*\\s*${AMOUNT_END})|(?<=[0-9๐-๙])\\s+(?=[ก-๎]{2,7}ที่\\s*(?:[0-9๐-๙]|$))`, "u");
const ENDS_IN_AMOUNT = new RegExp(`${AMOUNT_END}$`, "u");
const STARTS_PERIOD = new RegExp(`^${PERIOD_START}`, "u");

/** The speaker's own phrases. A space inside an English name, before a counter, after
 * "ถ้า…" or before a closing particle does not start a new line on a card. */
export function spokenPhrases(text: string): string[] {
  const groups = scriptBodyGroups(text);
  const aloud = countedAloud(groups);
  const cut = aloud ?? withCountedNoun(scriptStepRows(text, groups));
  // One marked step by itself is as whole as it is among the others.
  const rows = MARKED.test(text) && !cut.slice(1).some(row => MARKED.test(row)) ? [text] : cut;
  // Steps that carry their own marks are whole rows. What stands above the first one, and what is
  // said after the last one, is no part of a step.
  if ((rows.length > 1 || MARKED.test(text)) && rows.slice(1).every(row => MARKED.test(row))) {
    const last = rows.length - 1, parts = rows.map(row => joined(scriptBodyGroups(row)));
    const before = parts.slice(MARKED.test(rows[0]) ? 0 : 1, last);
    // Two or more steps of one phrase each: the last one is one phrase as well, and more is the next sentence.
    const alike = !isFirstLookText() && before.length > 1 && before.every(part => part.length === 1);
    return parts.flatMap((part, i) => i === 0 && !MARKED.test(rows[0]) || i === last && alike ? part : withoutNextSentence(part, i === last));
  }
  return isFirstLookText() ? joined(rows) : asAnnounced(joined(rows));
}

const CUTS = new Map<string, readonly string[]>();
/** `spokenPhrases` for a text that is asked about again and again while cards are planned. */
function phrasesOf(text: string): readonly string[] {
  const key = `${isFirstLookText() ? 1 : 2}${text}`;
  const known = CUTS.get(key);
  if (known) return known;
  if (CUTS.size > 2_000) CUTS.clear();
  const phrases = spokenPhrases(text);
  CUTS.set(key, phrases);
  return phrases;
}

const ORDINALS = ["หนึ่ง", "สอง", "สาม", "สี่", "ห้า", "หก", "เจ็ด", "แปด", "เก้า", "สิบ"];

/** "มี 3 ข้อ หนึ่ง นับคน สอง ตั้งราคา": points counted aloud, each number a word by itself. */
function countedAloud(groups: readonly string[]): string[] | null {
  const starts: number[] = [];
  let number = -1;
  for (const [i, group] of groups.entries()) {
    const at = ORDINALS.indexOf(group);
    if (at < 0 || i === groups.length - 1 || starts.length && at !== number + 1) continue;
    starts.push(i);
    number = at;
  }
  if (!starts.length || starts.length < 2 && starts[0] !== 0) return null;
  const points = starts.map((from, i) => groups.slice(from, starts[i + 1]).join(" "));
  return starts[0] ? [groups.slice(0, starts[0]).join(" "), ...points] : points;
}

/** "มี 3 | ข้อ 1 นับคน" is "มี 3 ข้อ | 1 นับคน": the noun belongs to the number before it. */
function withCountedNoun(rows: string[]): string[] {
  return rows.flatMap((row, i) => {
    const noun = i && /[0-9๐-๙]$/u.test(rows[i - 1]) ? row.match(/^(?:ขั้น(?:ตอน)?|ข้อ)(?=\s)/u)?.[0] : undefined;
    const next = /[0-9๐-๙]$/u.test(row) ? rows[i + 1]?.match(/^(?:ขั้น(?:ตอน)?|ข้อ)(?=\s)/u)?.[0] : undefined;
    return [`${noun ? row.slice(noun.length).trim() : row}${next ? ` ${next}` : ""}`];
  });
}

/** "แบ่ง 50% | ปิดหนี้บัตรเครดิต 30% | เก็บ": the shares of one sum, each with what it is for. */
function byShare(groups: readonly string[]): readonly string[] {
  if (isFirstLookText()) return groups;
  const rest = [...groups], out: string[] = [];
  let isShared = false;
  while (rest.length) {
    const group = rest.shift()!, [next] = rest;
    const [, use, share] = isShare(group) && next?.match(/^(\S.*?)\s+([0-9๐-๙][0-9๐-๙.]*\s*(?:%|เปอร์เซ็นต์))$/u) || [];
    if (use && opensShare(`${group} ${use}`, `${share} ${rest[1] ?? ""}`)) {
      out.push(`${group} ${use}`);
      rest[0] = share;
      isShared = true;
    } else if (isShared && isShare(group) && next && /^[ก-๎]/u.test(next) && !startsAnew(next)) {
      out.push(`${group} ${rest.shift()}`);
    } else out.push(group);
  }
  return out;
}

function joined(groups: readonly string[]): string[] {
  const rows = byShare(groups)
    // "เมื่อ 3 ปีก่อน" is one time, "ขายได้ 1,200 เดือนก่อน" are two things.
    .flatMap(row => row.split(/(?<=[0-9๐-๙])\s+(?=(?:วัน|เดือน|ปี)(?:นี้|นั้น))|(?<=[0-9๐-๙][0-9๐-๙,.]{2,})(?<!(?:เมื่อ|ราว|กว่า|ประมาณ)\s*[0-9๐-๙,.]+)\s+(?=(?:วัน|เดือน|ปี)ก่อน(?!คริสต))/u))
    .flatMap(row => row.split(NEXT_PERIOD))
    .flatMap(row => row.split(NEXT_OFFER));
  const out: string[] = [];
  for (const [i, row] of rows.entries()) {
    const prev = out[out.length - 1];
    if (prev && continues(prev, row, rows[i + 1])) out[out.length - 1] = `${prev} ${row}`;
    else out.push(row);
    // "ทั้งโรงงาน คลินิก และร้านอาหาร" is one thing said, unless they are the points of a list.
    const last = out[out.length - 1];
    if (out.length < 3 || !/^(?:และ|หรือ|รวมถึง)/u.test(last)) continue;
    const opens = out.findLastIndex(phrase => /^(?:ทั้ง(?!หมด|นี้|นั้น|ที่)|ไม่ว่าจะ|เช่น|ตั้งแต่)/u.test(phrase));
    const short = [out[out.length - 2], last.replace(/^(?:และ|หรือ)/u, "")].every(one => baseGraphemeCount(one) <= 9 && !ACTION.test(one));
    const from = opens >= 0 ? opens : short ? out.length - 3 : -1;
    if (from < 0 || out.length - from > 5 || out.slice(0, from + 1).some(phrase => announcedList(phrase))) continue;
    const all = out.slice(from).join(" ");
    if (baseGraphemeCount(all) <= ONE_ROW) out.splice(from, out.length - from, all);
  }
  return out;
}

const MARKED = /^(?:[0-9๐-๙]+[.)](?![0-9๐-๙])|(?:หนึ่ง|สอง|สาม|สี่|ห้า|หก|เจ็ด|แปด|เก้า|สิบ)\s|(?:ขั้น(?:ตอน)?|ข้อ)(?:แรก|(?:ที่)?\s*(?:หนึ่ง|สอง|สาม|สี่|ห้า|หก|[0-9๐-๙]+)))/u;
/** What still reads as one line of a card. */
const ONE_ROW = 46;
/** Opens the next sentence, unless it is one more thing to do in the same step. */
const NEXT_SENTENCE = /^(?:ถ้า|หาก|ใคร|คุณ|เรา|สุดท้าย|(?:ทำ|เพียง)?(?:เท่านี้|แค่นี้)|เพียงเท่านี้|ทำ(?:ครบ|ตาม|แบบนี้|ได้|ทุก)|ครบ|ทั้งหมดนี้|รับรอง|(?:แล้ว)?อย่าลืม|(?:แล้ว)?ลอง(?:ทำ|ดู|เอา|นำ|ไป)|สรุป|ตอนนี้|พรุ่งนี้|หลังจากนั้น|เห็นผล|เซฟ|บันทึก(?:ไว้|คลิป)|[ก-๎]{0,14}จะ(?!ต้อง)|now\b|then\b|that)/iu;

const QUESTION = /(?:[?？]|(?:ไหม|มั้ย|หรือยัง|หรือเปล่า|บ้าง|อะไร|ไหน|เท่าไร|เท่าไหร่|ยังไง|อย่างไร|ไหน(?!ก็)[ก-๎]{0,12}(?:กว่า|ที่สุด)(?:กัน)?)(?:คะ|ครับ|ดี|นะ)*)$/u;

/** The listener is asked something, so what follows can be the answer. */
export const asks = (phrase: string) => QUESTION.test(phrase) || /(?:รู้|ทาย)(?:ไหม|มั้ย|หรือไม่|หรือเปล่า|สิ|ซิ)ว่า|^(?:แล้ว)?(?:ทำไม|ใคร(?=เป็นคน|คือ)|อะไรคือ)/u.test(phrase);

/** The phrases of one marked step as one row, and the sentences after the last step on their own. */
function withoutNextSentence(phrases: readonly string[], last: boolean): string[] {
  const whole = phrases.join(" ");
  const next = phrases.findIndex((phrase, i) => i > 0 && (CALL_TO_ACTION.test(phrase) || NEXT_SENTENCE.test(phrase)
    || /^แล้ว/u.test(phrase) && !ACTION.test(phrase) || QUESTION.test(phrase)));
  if (last && !isFirstLookText() && baseGraphemeCount((next < 0 ? phrases : phrases.slice(0, next)).join(" ")) > ROW_CHARS) {
    // Nothing says where the last step ends, and this is more than one row can say.
    let to = 1;
    while (to < phrases.length && !OWN_TIME.test(phrases[to]) && baseGraphemeCount(phrases.slice(0, to + 1).join(" ")) <= ONE_ROW) to++;
    return [phrases.slice(0, to).join(" "), ...phrases.slice(to)];
  }
  if (next < 0 || !last && baseGraphemeCount(whole) <= ONE_ROW) return [whole];
  return [phrases.slice(0, next).join(" "), ...phrases.slice(next)];
}

/**
 * "เช็ค 5 อย่าง", then four rows of which one is two things in one breath. Where the rows have exactly
 * as many places to divide as there are points missing, every one of them is a point.
 */
function asAnnounced(phrases: readonly string[]): string[] {
  for (const [at, phrase] of phrases.entries()) {
    const count = announcedList(phrase)?.count;
    if (!count) continue;
    let to = at + 1;
    while (to < phrases.length && !announcedList(phrases[to]) && !CALL_TO_ACTION.test(phrases[to]) && !(to > at + 1 && NEXT_SENTENCE.test(phrases[to]))) to++;
    const rows = phrases.slice(at + 1, to), open = rows.flatMap(row => row.split(/(?<=[ก-๎])\s+(?=[ก-๎])/u));
    if (!rows.length || rows.some(row => MARKED.test(row)) || rows.length >= count || open.length !== count) continue;
    if (open.some(row => baseGraphemeCount(row) < 3 || /^(?:ที่|นี้|เพราะ|ซึ่ง|แต่|ก็|จะ)/u.test(row))) continue;
    return [...phrases.slice(0, at + 1), ...open, ...asAnnounced(phrases.slice(to))];
  }
  return [...phrases];
}

/** Things counted that only a list can know: "3 กระปุก", "400 บริษัท". */
const COUNTED_THING = /^(?:นอน(?=\s|$)|ล้าน|แสน|หมื่น|พัน(?!ธ์)|คืน(?!นี้|นั้น|เงิน)|ห้อง(?:นอน|น้ำ|ครัว|พัก|เรียน|ประชุม)|กระปุก|กระสอบ|กระถาง|กระบอก|บริษัท|หลอด|โหล|กล่อง|ตลับ|ม้วน|ผืน|ตาราง(?:วา|เมตร)|เมตร|กิโล|กรัม|ลิตร|มิลลิ|เซน(?:ติ)?|นิ้ว|ฟุต|ไร่|องศา|วัตต์|แคล|เหรียญ|ดอลลาร์|ยูโร|เยน|หยวน|ประเทศ|จังหวัด|อำเภอ|ครอบครัว|ครัวเรือน|โรงเรียน|โรงแรม|โครงการ|หน่วย|ยูนิต|เที่ยว|ไฟล[ท์ต]|บรรทัด|ฉบับ|เล่ม|แท่ง|ก้อน|หุ้น|แพ็[กค]|เซ็[ตท]|ลัง|แบรนด์|สไลด์|เทมเพลต|ฟีเจอร์|บัญชี|ช่องทาง|ภาษา|ธนาคาร|เพจ|แอป|เว็บ|พนักงาน|ไซซ์|ไซส์|รสชาติ|กลิ่น|ตำแหน่ง|เมือง|หมู่บ้าน|เกม|แมตช์|ดาว|เฉดสี|โมเดล|มื้อ|ถัง|ซีซัน|ซีซั่น|ซีน|ฉาก|พาร์ต|แทร็ก|เพลง|เตียง|โต๊ะ|เก้าอี้|หลังคาเรือน|หลัง(?=(?:ใน|ที่|แล้ว|ต่อ|นะ|ค่ะ|ครับ)|$)|หน้า(?=(?:ใน|ที่|แล้ว|ต่อ|นะ|ค่ะ|ครับ)|$)|สี(?=(?:ให้|ที่|ใน|นะ|ค่ะ|ครับ)|$)|แบบ(?=(?:ให้|ที่|ใน|นะ|ค่ะ|ครับ)|$)|(?:ราย|ร้าน|คน|คัน|ครั้ง|สาขา|แห่ง|เจ้า|หลัก|ชิ้น)(?=(?:ใน|ที่|แล้ว|ต่อ|ทั่ว|ภายใน|นะ|ค่ะ|ครับ)|$)|ท่าน(?=(?:ใน|ที่|แล้ว|แรก|ต่อ|นะ|ค่ะ|ครับ)|$)|คำถาม)/u;
const MONTH_NAME = /^(?:มกรา|กุมภา|มีนา|เมษา|พฤษภา|มิถุนา|กรกฎา|สิงหา|กันยา|ตุลา|พฤศจิกา|ธันวา|[ก-ฮ]{1,2}\.[คพยม]\.)/u;
const BARE_NUMBER = /(?<![0-9๐-๙.,:/-])[0-9๐-๙][0-9๐-๙,.]*$/u;
/** A number after one of these still waits for what it counts. */
const COUNTS_NEXT = /(?:มากกว่า|น้อยกว่า|เกิน|เกือบ|เพียง|แค่|อีก|ครบ|ทั้งหมด|อย่างน้อย|ประมาณ|จำนวน|กว่า|รวม|แถม|มี|ให้|พา|เลือก|เปิด)\s*$/u;
const CLAUSE_START = /^(?:แล้ว|ก็|จะ|แต่|เพราะ|ถ้า|หาก|พอ|เมื่อ|ตอน|วันนี้|คือ|และ|หรือ|กับ|เลย|ไม่|ใคร|คุณ|เรา|ผม|ฉัน|เขา|มัน|นี่|ลด|เหลือ|ราคา|จาก|ทุก|ทั้ง|ใช้|ทำ|สั่ง|ซื้อ|ส่ง)/u;

/** The word at the end that has no meaning before its name: "ไซซ์ XL", "แอป Canva", "รถ Flash". */
const NEEDS_NAME = /(?:ไซ[ซส]์|รุ่น|แบรนด์|ยี่ห้อ|แอ[ปพ](?:พลิเคชัน)?|เว็บ(?:ไซต์)?|โปรแกรม|คำว่า|ชื่อ|รหัส|โค้ด|เบอร์|บน|ใน|ผ่าน|ด้วย|ใช้|ลง|เปิด|เข้า|รถ|ระบบ|ไฟล์|สาย|ช่อง|กลุ่ม|เพจ|ร้าน|คอร์ส|ภาษา|เครื่อง|หูฟัง|กล้อง|มือถือ|โน้ตบุ๊ก|ปุ่ม|เมนู|โหมด|หน้า|แพ็กเกจ|แพลน|ถาม|หา|ขอ|ส่ง|เรียน|ทำ|เล่น|ดู|ฟัง|ซื้อ|ขาย|จอง|เรียก|ของ|จาก|ให้|ไป|เป็น|คือ|แบบ|สไตล์|เกรด|ระดับ|เวอร์ชัน)$/u;
/** Nothing can follow these within the same thought. */
const THOUGHT_ENDS = /(?:ครับ|ค่ะ|คะ|นะ|จ้า|เลย|แล้ว|ไหม|มั้ย|ไหน|ยังไง|อย่างไร|อะไร|เท่าไร|เท่าไหร่|หรือยัง|หรือเปล่า|[?？!])$/u;
/** Starts with what an English subject does: "AI ช่วยเขียนได้". */
const VERB_AFTER_SUBJECT = /^(?:ช่วย|จะ|ได้|ก็|กำลัง|คือ|เป็น|มี|ทำ(?:ให้|ได้|งาน)|ไม่|อาจ|ต้อง|ควร|ออก|เปิดตัว|ประกาศ|ปรับ|เพิ่ม|ลด|ขึ้น|ฟรี|ใช้ได้|ตอบ|เขียน)/u;
/** Goes on with what was just named in English: "Phrase ที่ใช้จริง", "Flash มารับ". */
const LEANS_ON_NAME = /^(?:ที่|ให้|มา(?!ดูกัน|ลอง|เริ่ม)|ไป|ไว้|ช่วย|วันละ|เดือนละ|ปีละ|ครั้งละ|ละ|ทุก|ใน|กับ|บน|ลง|แบบ|ได้|เพื่อ|ตาม|ด้วย|โดย|จาก|ผ่าน|ของ(?=เรา|คุณ|ตัว|เขา|ลูก|ร้าน|บริษัท)|ก่อน|หลัง|ตอน(?!นี้|นั้น|แรก)|ตั้งแต่|เป็น|จน|ถึง|นี้|นั้น|เดียว|เดิม|ใหม่|ตัวเอง|อย่าง|ต่อ|เสมอ|เข้า|ออก|อยู่)/u;
/** Belongs to what was said before it, and says little without it. "ก็มีเงิน 200 บาท" is news with its own moment. */
const COMPLETES = /^(?:ก็(?!คือ|.*[0-9๐-๙])|คือ(?!ว่า|ถ้า|เวลา)|กับ|ภายใน(?=\S)|แบบ(?:ไม่|ที่|ง่าย|นี้|สบาย|จัดเต็ม)|โดย(?:ไม่|ที่ไม่)|ต่อ(?:ปี|เดือน|วัน|คน|ครั้ง|ชิ้น|สัปดาห์|ชั่วโมง|คืน)|(?:นี้|นั้น)(?!คือ)|เท่านั้น|อีกด้วย|เหมือนกัน|ด้วยกัน|ตลอด(?:ไป|เวลา|ทั้ง|ปี|ชีวิต)|(?:จริง|มาก|สุด|บ่อย|เรื่อย|ง่าย|ช้า|เบา)\s*ๆ)/u;

/** Numbers that name a thing or a time. They count nothing: "ห้อง 407", "ปี 2498", "แผงละ 142". */
const NAMED_NUMBER = /(?:ห้อง|สาย|เบอร์|ปี|พ\.ศ\.|ค\.ศ\.|อายุ|ที่|ชั้น|หน้า|ซอย|ถนน|เลข|โทร(?:แจ้ง|หา|ศัพท์)?|แจ้ง|ละ|รุ่น|ไซ[ซส]์|ถึง|หมู่|ตี|เวลา|ช่อง|บท|ตอน|ข้อ|ภาค|เกรด|สูตร|รหัส)\s*$/u;
/** Ends the sentence before it, and starts none: "โทรแจ้ง 1441 | ทันที". */
const SENTENCE_TAIL = /^(?:อยู่(?:เลย|แล้ว|ดี)?|ทันที|ทันใด|พอดี|ก่อน|ก่อนเสมอ|เป๊ะ|ถ้วน|โดยประมาณ|ขึ้นไป|เป็นต้น(?:ไป|มา)?|ด้วยซ้ำ|เสมอ|ตามเดิม|เหมือนเดิม|เท่าเดิม|อีกที|อีกครั้ง|ทุกครั้ง|ทุกคน|ไปเลย|มาแล้ว|ไปแล้ว|ได้ทันที|นาน\s*[0-9๐-๙].*)(?:\s*ๆ)?(?:เลย|นะ|คะ|ค่ะ|ครับ|จ้า|จ้ะ)*$/u;
const FORBIDS = /^(?:จำไว้\s*)?(?:ห้าม|อย่า(?!ง)|ไม่(?:ต้อง|ควร))/u;
/** Those who do something, with nothing said about them yet. */
const SOMEONE = /^(?:คน|ผู้|ลูกค้า|สมาชิก|ใคร)(?:ที่)?(?:เคย|จะ)?(?:ใช้|ถือ|มี|ซื้อ|สมัคร|จอง|สั่ง|อยู่|เรียน|ทำ|ขับ|เลี้ยง|ชอบ|เป็น|ใส่|เล่น)/u;

/** "บทเรียนข้อแรก", "ข่าวที่สาม": which one comes next, and nothing about it. A day or a year is a time. */
const NAMES_PLACE = /^(?!.*(?:วัน|คืน|เดือน|ปี|เช้า|เย็น|สัปดาห์|อาทิตย์|ครั้ง|ชั้น|รอบ|มื้อ|นาที|ชั่วโมง|คน|ลูก|ช่วง|ตอน))[ก-๎]{2,14}(?:แรก|ที่(?:หนึ่ง|สอง|สาม|สี่|ห้า|หก|เจ็ด|แปด|เก้า|สิบ))$/u;

/** Half a name, a date or a count: it says nothing until the next word. */
function unfinished(prev: string, row: string, next: string | undefined): boolean {
  if (NAMES_PLACE.test(prev) && !announcedList(prev) && baseGraphemeCount(prev) + baseGraphemeCount(row) <= ONE_ROW) return true;
  if (/^[0-9๐-๙]+$/u.test(prev) && /^[ก-๎]/u.test(row)) return true;
  if (/^(?:[ก-ฮ]{1,4}\.)+$/u.test(prev) || /(?:พ|ค)\.\s?ศ\.$/u.test(prev) || /(?:ปี|เมื่อ|ใน|ตั้งแต่|ช่วง)$/u.test(prev) && /^(?:พ|ค)\.\s?ศ\./u.test(row)) return true;
  if (/[0-9๐-๙]\s*\S+\.$/u.test(prev) && MONTH_START.test(prev.match(/[ก-๎.]+$/u)![0]) && /^(?:2[05])?[0-9]{2}(?![0-9,.])/u.test(row)) return true;
  // "เบาะแสที่ 2 | มีขนนกตกบนพื้น", but not "สมัครก่อนวันที่ 15 | แถมเสื้อ".
  if (/^(?!.*(?:วัน|เสาร์|อาทิตย์|จันทร์|อังคาร|พุธ|พฤหัส|ศุกร์|ชั้น|ปี|เดือน))[ก-๎]{2,14}ที่\s*[0-9๐-๙]+$/u.test(prev) && !/^[0-9๐-๙]/u.test(row)) return true;
  if (/^(?:ตอน|เมื่อ)?อายุ\s*[0-9๐-๙]+(?:\s*ปี)?$/u.test(prev) && !/^[0-9๐-๙]/u.test(row) && !OWN_TIME.test(row)
    && baseGraphemeCount(prev) + baseGraphemeCount(row) <= ONE_ROW) return true;
  const number = prev.match(BARE_NUMBER);
  if (!number || !/^[ก-๎]/u.test(row)) return false;
  if (/^(?!(?:วัน|คืน|เดือน|ปี|ตอน|เช้า|เย็น|สัปดาห์|อาทิตย์|ช่วง|แบบ|ครั้ง))[ก-๎]{1,14}?(?:ต่อไป)?นี้$/u.test(row)) return true;
  const named = NAMED_NUMBER.test(prev.slice(0, number.index));
  // "ไข่เบอร์ 0 | แผงละ 142 บาท": the name has said nothing yet.
  if (named) return baseGraphemeCount(prev) <= 9 && !/^(?:โทร|แจ้ง|ปี|เวลา|ถึง)/u.test(prev) && /^[ก-๎]{1,8}ละ\s*[0-9๐-๙]/u.test(row);
  return /^[ก-๎]{1,7}$/u.test(row) && !/^[0-9๐-๙]/u.test(next ?? "") && !CLAUSE_START.test(row) && !ACTION.test(row) && !OWN_TIME.test(row) && !THOUGHT_ENDS.test(row);
}

/** A number and what it counts, a word and the name it needs, an English word and its Thai half. */
function belongs(prev: string, row: string, next: string | undefined): boolean {
  if (unfinished(prev, row, next)) return true;
  if (SENTENCE_TAIL.test(row) && !CLOSED.test(prev)) return true;
  if (/^[@#]/u.test(row) && !THOUGHT_ENDS.test(prev)) return true;
  if (/(?:%|เปอร์เซ็นต์)$/u.test(prev) && /^จาก\s*[0-9๐-๙]/u.test(row) && !/^(?:ลด)?(?:ลง)?(?:เหลือ|เป็น)/u.test(next ?? "")) return true;
  // "ซื้อ 2 | แถม 1", "มา 4 | จ่าย 3": one offer.
  if (/(?:^|\s)(?:ซื้อ|สั่ง|จอง|มา|ครบ|เลือก)\s*[0-9๐-๙]+(?:\s*[ก-๎]{1,6})?$/u.test(prev) && /^(?:แถม|ฟรี|จ่าย|ได้)\s*[0-9๐-๙]/u.test(`${row} ${next ?? ""}`)) return true;
  // "จาก 80 | บ้านเป็น 3,400 | บ้านในหกเดือน": the same word after both numbers is what they count.
  if (!isFirstLookText()) {
    if (/จาก\s*[0-9๐-๙][0-9๐-๙,.]*$/u.test(prev) && TURNS_INTO.test(`${row} ${next ?? ""}`)) return true;
    const unit = prev.match(/จาก\s*[0-9๐-๙][0-9๐-๙,.]*\s+([ก-๎]{2,12}?)(?:เป็น|เหลือ|ถึง|มาเป็น|ไปเป็น)\s*[0-9๐-๙][0-9๐-๙,.]*$/u)?.[1];
    if (unit && row.startsWith(unit)) return true;
  }
  // "ลด 50% | ทุกเมนู": what it holds for.
  if (/%$/u.test(prev) && /^(?:ทุก(?!คน|วันนี้)|เฉพาะ|ทั้งร้าน)/u.test(row) && baseGraphemeCount(row) <= 14) return true;
  // "พัดลมไร้ใบ 2,990 กับพัดลมธรรมดา 690 | ต่างกันยังไง": the question is about the pair before it.
  if (!isFirstLookText() && /.(?:กับ|หรือ|และ)/u.test(prev) && /^(?:ต่างกัน|(?:อันไหน|ตัวไหน|แบบไหน|อะไร)(?:ดี|คุ้ม|ถูก|แพง)?กว่า|เลือก(?:อะไร|อันไหน|ตัวไหน|แบบไหน))/u.test(row)
    && baseGraphemeCount(row) <= 16 && !CLOSED.test(prev) && baseGraphemeCount(prev) + baseGraphemeCount(row) <= ONE_ROW) return true;
  if (/^(?:ได้(?:เลย|นะ|แล้ว|เลยนะ)(?:ค่ะ|คะ|ครับ)?|(?:นะ|เลย)(?:คะ|ครับ|ค่ะ)|ให้)$/u.test(row)) return true;
  if (/(?:บอก|นึก|เรียก)ว่า$/u.test(prev)) return true;
  // "ใครกำลังจะเปิดร้าน | เซฟคลิปนี้ไว้": who is meant, and what they are asked to do.
  if (baseGraphemeCount(prev) + baseGraphemeCount(row) <= ONE_ROW && !/\s/u.test(prev)) {
    if (/^ใคร/u.test(prev) && !QUESTION.test(prev) && (CALL_TO_ACTION.test(row) || /^(?:เซฟ|แชร์|กด|ทัก|แท็ก|พิมพ์|บันทึก)/u.test(row))) return true;
    // "เวลาที่ได้คืนมา | ผมเอาไปถ่ายคลิป": what the next words are about.
    if (/^(?:เวลา|เงิน|ของ|ส่วน)ที่/u.test(prev) && /^(?:ผม|ฉัน|หนู|เรา|เอา)/u.test(row)) return true;
  }
  if (/^(?:หนึ่ง|สอง|สาม|สี่|ห้า|หก|เจ็ด|แปด|เก้า|สิบ)$/u.test(prev) || /ละ$/u.test(prev) && /^[$€£¥฿]\s?[0-9]/u.test(row)) return true;
  const number = prev.match(BARE_NUMBER);
  if (number && /^[ก-๎]/u.test(row)) {
    if (COUNTED_THING.test(row)) return true;
    // "มีโรงทาน 30 | ร้านกินฟรี"
    if (!isFirstLookText() && /^[0-9๐-๙]{1,3}$/u.test(number[0]) && /^(?:ร้าน|บูธ|ซุ้ม|เวที|วง|ทีม|คัน|แห่ง|ที่นั่ง)(?!นี้|นั้น|เรา|ผม)/u.test(row) && /(?:^|\s)(?:มี|รวม|กว่า|ทั้งหมด)/u.test(prev.slice(0, number.index))) return true;
    if (/^(?:[1-9]|[12][0-9]|3[01])$/u.test(number[0]) && MONTH_NAME.test(row)) return true;
    if (COUNTS_NEXT.test(prev.slice(0, number.index)) && !CLAUSE_START.test(row)) return true;
  }
  // "สอบติด 92% | จาก 150 คน": what the share is of. "จาก 500 เหลือ 400" says something of its own.
  if (/%$/u.test(prev) && (/^ของ/u.test(row) || /^จาก(?:ทั้งหมด)?\s*[0-9๐-๙]/u.test(row) && !/เหลือ|เป็น|ถึง|ไป/u.test(row)) || number && /จาก\s*$/u.test(prev.slice(0, number.index)) && /^(?:เป็น|ถึง)/u.test(row)) return true;
  if (/^(?:[ก-ฮ]{1,3}\.)+(?=\s|$)/u.test(row) && NEEDS_NAME.test(prev)) return true;
  if (/^[A-Za-z]/u.test(row)) {
    if (NEEDS_NAME.test(prev)) return true;
    // At the end, or before a new clause, the name can only belong to what came before it.
    if (!THOUGHT_ENDS.test(prev) && /^\S+$/u.test(row) && !/^[A-Za-z]/u.test(next ?? "") && !VERB_AFTER_SUBJECT.test(next ?? "") && /^[ก-๎]|^$/u.test(next ?? "")) return true;
  }
  if (/[A-Za-z]$/u.test(prev) && /[ก-๎]/u.test(prev) && LEANS_ON_NAME.test(row)
    && baseGraphemeCount(prev) + baseGraphemeCount(row) <= ONE_ROW) return true;
  return COMPLETES.test(row) && baseGraphemeCount(row) <= 22 && baseGraphemeCount(prev) + baseGraphemeCount(row) <= ONE_ROW
    && !CLOSED.test(prev);
}
/** "บ้านเป็น 3,400": the counted thing, and the number it became. */
const TURNS_INTO = /^[ก-๎]{2,12}?(?:เป็น|เหลือ|ถึง)\s*[0-9๐-๙]/u;
/** A new moment in the story: "ปีที่สองย้ายร้าน". */
const OWN_TIME = /^(?:(?:ปี|เดือน|วัน|สัปดาห์|อาทิตย์)(?:ที่|แรก|นี้|หน้า|ต่อมา|ถัด|ก่อน)|ตอนนี้|พรุ่งนี้|เมื่อวาน|ต่อมา|หลังจากนั้น|วันนี้)/u;
const CLOSED = /(?:ครับ|ค่ะ|คะ|นะ|จ้า|ไหม|มั้ย|เลย)$/u;
/** Another time or another person: the sentence before is over. */
export const startsAnew = (phrase: string) => OWN_TIME.test(phrase) || NEXT_SENTENCE.test(phrase);

/** "350 มก.": this full stop does not end anything. */
const ABBREVIATION = /(?:^|[\s0-9])(?:[ก-ฮ]{1,3}\.){1,3}$/u;

/** "259 บาท | 2 กระปุก 450 บาท": the price before is complete, and this number counts what the next price is for. */
function opensFact(prev: string, row: string, next: string | undefined): boolean {
  if (/(?:ครับ|ค่ะ|คะ|จ้า)$/u.test(prev)) return true;
  if (!ENDS_IN_AMOUNT.test(prev)) return false;
  const rest = /^[$€£]?[0-9๐-๙][0-9๐-๙,.]*$/u.test(row) ? `${row} ${next ?? ""}` : row;
  return /^[0-9๐-๙][0-9๐-๙,.]*\s*[ก-๎]+\s*[0-9๐-๙][0-9๐-๙,.]*\s*(?:บาท|฿|%)/u.test(rest);
}

function continues(prev: string, row: string, next?: string): boolean {
  if (/^[0-9๐-๙]+[.)]$/u.test(prev)) return true;
  // What must not be done ends before what must be: "ห้ามบอก OTP | โทรแจ้ง 1441".
  if (FORBIDS.test(prev) && !FORBIDS.test(row) && /\s|[A-Za-z]$/u.test(prev) && ACTION.test(row)) return false;
  // "เฉพาะวันที่ 12.12 | นี้เท่านั้น": nobody starts a phrase with "this".
  if (/^(?:นี้|นั้น)/u.test(row)) return true;
  if (/[0-9๐-๙]$/u.test(prev) && /^[ก-๎]{2,7}ที่\s*(?:[0-9๐-๙]|$)/u.test(row)) return false;
  if (/\.$/u.test(prev) && unfinished(prev, row, next)) return true;
  if (/[.!?…。]$/u.test(prev) && !(ABBREVIATION.test(prev) && (COMPLETES.test(row) || SENTENCE_TAIL.test(row))) || /[,;]$/u.test(prev)) return false;
  if (/^[0-9๐-๙]+[.)](?![0-9๐-๙])/u.test(row)) return false;
  // "5 tips for better sleep: no coffee": the first point stands by itself.
  if (/[:：]$/u.test(prev) && announcedList(prev)) return false;
  // "ปูน 1 ส่วน ทราย 2 ส่วน": a share, not "as for".
  if (row === "ส่วน" && /(?<![0-9๐-๙.,])[0-9๐-๙]{1,2}$/u.test(prev)) return true;
  if (ENDS_IN_AMOUNT.test(prev) && STARTS_PERIOD.test(row)) return false;
  if (belongs(prev, row, next)) return true;
  if (/^ๆ/u.test(row)) return true;
  if (/^(?:ครับ|ค่ะ|คะ|นะ(?:คะ|ครับ)?|จ้า|จ้ะ|เลย|ด้วย|แล้ว|ไหม(?:คะ|ครับ)?|มั้ย|หรือ(?:ยัง|เปล่า)|ค่า+|ๆ)$/u.test(row)) return true;
  if (/^(?:แต่|ส่วน|เพราะ|ถ้า|หาก|คือ|เช่น|แล้วก็|ก็|พอ|โดย)$/u.test(prev)) return true;
  if (/(?:คือ|เช่น|(?<!ก)ว่า|ได้แก่|กับ|และ|หรือ|ตั้งแต่|(?<!จำ)เป็น)$/u.test(prev)) return true;
  // "พอถึง 60 | จะมีเงิน 1 ล้านบาท": what "จะ" is about was said before it.
  if (/^(?:แต่|แล้ว)?(?:ถ้า|หาก|พอ(?!ดี|ใจ|เพียง))/u.test(prev) && /^(?:ก็)?จะ/u.test(row)
    && baseGraphemeCount(prev) + baseGraphemeCount(row) <= ONE_ROW) return true;
  // The condition and what follows from it are one statement.
  if (/^(?:ถ้า|หาก|แม้|เพราะ)/u.test(prev) && !/\s/u.test(prev) && !(/^เพราะ/u.test(prev) && /^แต่(?!ละ)/u.test(row))) {
    // One that has said what follows already is over.
    const told = /(?<!อยาก)จะ(?!ต้อง)|ก็/u.test(prev.slice(4)), other = CALL_TO_ACTION.test(row) || OWN_TIME.test(row);
    return baseGraphemeCount(prev) + baseGraphemeCount(row) <= ONE_ROW ? !(told && other) : !told && !other;
  }
  if (/[0-9๐-๙]$/u.test(prev) && (COUNTER_START.test(row) || !isFirstLookText() && /^สตางค์/u.test(row) || MONTH_START.test(row) || STARTS_LIST.test(row) || /^(?:จาก|ใน|ถึง|ต่อ)(?=\s*[0-9๐-๙]|$)|^(?:น\.|โมง|ทุ่ม|นาฬิกา|[ap]m\b|[KMG]B\b|kg\b|cm\b)/iu.test(row))) return true;
  if (!isFirstLookText() && opensShare(prev, row)) return false;
  if (/^[$€£]?[0-9๐-๙]/u.test(row)) return !opensFact(prev, row, next);
  const latinEnd = /[A-Za-z]$/u.test(prev);
  // "คนใช้บัตร Rabbit | เติมเที่ยวได้ราคาเดิม": who it is about, and what they do.
  if (latinEnd && SOMEONE.test(prev) && !/\s.*\s/u.test(prev) && (ACTION.test(row) || VERB_AFTER_SUBJECT.test(row))
    && baseGraphemeCount(prev) + baseGraphemeCount(row) <= ONE_ROW + 14) return true;
  if (/^[A-Za-z]/u.test(row)) return latinEnd || !THOUGHT_ENDS.test(prev) && baseGraphemeCount(prev.split(/\s/u).at(-1)!) <= 14;
  // "เปิดแอป Canva | เลือกเทมเพลต" are two things to do, "ใช้ Canva ทำโปสเตอร์" is one.
  if (latinEnd && ACTION.test(row) && ACTION.test(prev) && !/^(?:ใช้|ให้|สั่ง|ลอง|ขอ)/u.test(prev)) return false;
  return latinEnd && baseGraphemeCount(prev) <= 12;
}

// A first phrase that is itself an action belongs in the list, not above it.
const STEP_MARK = /^(?:[0-9๐-๙]+[.)]|ขั้น(?:ตอน)?(?:แรก|ที่)|ข้อ(?:แรก|ที่)|สเต็ป|อย่างแรก|อันดับแรก|เริ่ม(?:จาก|ด้วย|ที่))/u;
const TOPIC = /^ของ(?=ที่|ใช้|เข้า|ฝาก)|วิธี|ขั้นตอน|เคล็ดลับ|เทคนิค|สูตร|เช็กลิสต์|รายการ|สิ่งที่|(?:[0-9๐-๙]+|สอง|สาม|สี่|ห้า|หก|เจ็ด|แปด|เก้า|สิบ)\s*(?:ข้อ|อย่าง|ขั้น|สเต็ป|วิธี|สิ่ง|จุด|เรื่อง)|^(?:ก่อน|หลัง|เวลา|อยาก|ใคร|ทำไม|มา(?=ทำ|ดู|ลอง))|^เตรียม(?:ตัว|พร้อม|ถ่าย|ออก|เดิน|เปิด|ทำ|ไป|นอน|สอบ|ขาย|ไลฟ์|สัมภาษณ์|พรีเซนต์|ประชุม|เที่ยว|ย้าย|แต่ง|จัด|รับ|ส่ง|เข้า)|[?？:]$/u;
const ACTION = /^(?:แล้ว|จากนั้น|ค่อย|ก็|อย่าลืม|ห้ามลืม)*(?:จัด|จับ|เช็[กค]|ตรวจ|กด|เล่า|พูด|บอก|สรุป|ถาม|คุย|ใช้|ขอ(?!ง)|ยก|แก้|ปรับ|เปลี่ยน|ขึ้น|ลง|เซ็[ตท]|อัป|โหลด|เติม|หมัก|ตี|คั่ว|ละลาย|เคี่ยว|ตัก|เกริ่น|คิด|เริ่ม|วิเคราะห์|ทดสอบ|ทวน|ติดตั้ง|สั่ง|เปิด|ปิด|ล้าง|หั่น|ใส่|เท(?!ศ)|ผสม|ต้ม|ทอด|นวด|พัก|วาง(?!แผน)|ตั้ง|เลือก|พิมพ์|เขียน|ถ่าย|อัด|ตัด|ต่อ|โพสต์|แชร์|ดู|อ่าน|ฟัง|จด|คลิก|แตะ|เสียบ|ถอด|เช็ด|เก็บ|หยิบ|พับ|ม้วน|แพ็[กค]|ส่ง|โทร|นัด|จอง|ซื้อ|ชั่ง|ตวง|วัด|บด|ชง|คน(?=ให้|ส่วน)|กรอง|รอ|ปล่อย|ทา|ฉีด|ขัด|ย้าย|ลาก|หมุน|บันทึก|สมัคร|กรอก|ยืนยัน|โอน|จ่าย|ยืด|วิ่ง|เดิน|หายใจ|ลุก|นั่ง|ดื่ม|กิน|ลบ|เพิ่ม|ลด|แยก|รวม|เข้า|สแกน|ปัก|แช่|อบ|นึ่ง|ปอก|โรย|เตรียม|ลอง|หา|รีด|กวาด|ถู|พก|ทิ้ง|งด|(?:หลีก)?เลี่ยง|ฝึก|ซ้อม|สร้าง|ห่อ)/u;

const THAI_COUNTS = ["สอง", "สาม", "สี่", "ห้า", "หก", "เจ็ด", "แปด", "เก้า", "สิบ"];
const ENGLISH_COUNTS = ["two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];
const LIST_NOUN = "จุด(?!\\s*[0-9๐-๙])|ข้อ(?!มูล|ความ|ต่อ|เท้า|มือ|ศอก|เข่า|นิ้ว|พับ|สอบ)(?:ผิดพลาด|ห้าม|ควรรู้)?|เหตุผล|สาเหตุ|เคล็ด(?:ลับ)?|เทคนิค|ทริ[คก]|ทิป(?:ส์)?|สัญญาณ|อย่าง|เรื่อง|วิธี(?:การ)?|ขั้น(?:ตอน)?|สเต็ป|สเตป|สิ่ง|สูตร|ไอเดีย|หัวข้อ|ประเด็น|บทเรียน|นิสัย|กฎ(?!หมาย)|แนวทาง|คำถาม|ท่า(?!น(?!ี้)|เรือ|ที)";
/** Time, money, people and other amounts are counted too, but nothing is listed after them. */
const NO_LIST = "วัน|คืน|เดือน|ปี|สัปดาห์|อาทิตย์|ชั่วโมง|นาที|วินาที|วิ|บาท|คน|ครั้ง|รอบ|ร้าน|สาขา|เท่า|ล้าน|แสน|หมื่น|พัน|ร้อย";
const STARTS_LIST = new RegExp(`^(?:${LIST_NOUN})`, "u");
const ANNOUNCES = new RegExp(
  "(?<![0-9๐-๙.,:/-]|สิบ|ร้อย|พัน|หมื่น|แสน|ล้าน|ยี่|เท่า)(?<!(?:ทั้ง|ที่|ข้อ|เรื่อง|วิธี|ขั้นตอน|อีก)\\s*)"
  + `(?:((?:1[0-5]|[2-9]|๑[๐-๕]|[๒-๙])(?![0-9๐-๙])|${THAI_COUNTS.join("|")})\\s*(?:${LIST_NOUN})`
  // Any other noun only after digits: "สาม" also starts "สามารถ".
  + `|([2-9๒-๙])\\s*(?!${NO_LIST})[ก-๎]{2,14}?(?=(?:ต่อไป)?นี้))(?!\\s*(?:แรก|สุดท้าย|ก่อนหน้า|ที่แล้ว|ที่ผ่านมา|ข้างต้น|นั้น|แล้ว))`, "u",
);
const ANNOUNCES_ENGLISH = new RegExp(
  `(?:^|\\s)(1[0-5]|[2-9]|${ENGLISH_COUNTS.join("|")})\\s+(?:[a-z]+\\s+){0,2}?(?:steps|tips|ways|things|rules|ideas|reasons|hacks|tricks|mistakes|habits|secrets|signs|points|lessons|questions|tools|techniques)\\b`, "iu",
);
/** What may follow the count. Anything else is a topic ("3 วิธีลดน้ำหนัก") or already the first point. */
const AFTER_COUNT = /^(?:$|(?:ต่อไป)?นี้|ดังนี้|ที่|ก่อน|ง่าย|หลัก|สำคัญ|ด้วยกัน|เลย|เท่านั้น|พอ|ครับ|ค่ะ|คะ|นะ|ให้|ได้|จำ|รู้|ห้าม|ควร|สำหรับ|เพื่อ|เกี่ยวกับ|ของ|ใน)/u;

/** "3 ขั้นตอนนี้", "5 เทคนิคถ่ายรูป", "3 steps": how many points come next. Not a look back at a list that is over. */
export function announcedList(phrase: string): { count: number; plain: boolean } | null {
  const thai = phrase.match(ANNOUNCES);
  if (thai) {
    const rest = phrase.slice(thai.index! + thai[0].length).trim();
    const lead = phrase.slice(0, thai.index).trim();
    if (/ครบ$/u.test(lead) && !/^(?:ต่อไป)?นี้/u.test(rest)) return null;
    if (!AFTER_COUNT.test(rest) && (/(?:มี|คือ|ได้แก่|ทำ|ลอง)$/u.test(lead) || lead && isStep(lead))) return null;
    const spoken = THAI_COUNTS.indexOf(thai[1]);
    const digits = (thai[1] ?? thai[2]).replace(/[๐-๙]/gu, (digit) => String("๐๑๒๓๔๕๖๗๘๙".indexOf(digit)));
    return { count: spoken >= 0 ? spoken + 2 : Number(digits), plain: /^(?:ต่อไป)?นี้|^ดังนี้/u.test(rest) || !lead || /^(?:แค่|เพียง|มี|แจก|รวม|แชร์|บอก|เปิด)$/u.test(lead) };
  }
  const english = phrase.match(ANNOUNCES_ENGLISH);
  if (!english || /\b(?:these|those|all|the|last)\s*$/iu.test(phrase.slice(0, english.index! + 1))) return null;
  const spoken = ENGLISH_COUNTS.indexOf(english[1].toLowerCase());
  return { count: spoken >= 0 ? spoken + 2 : Number(english[1]), plain: true };
}

/** Announcing the steps is not one of them, even when it opens with "เริ่มจาก". */
export const isStep = (row: string): boolean => (ACTION.test(row) || STEP_MARK.test(row)) && !announcedList(row)?.plain;

/** A list of things to do, in order. One row may add to the step before it. */
export function listsActions(rows: readonly string[]): boolean {
  const acts = rows.map(isStep);
  return acts.length > 1 && acts[0] && acts.filter(act => !act).length <= (acts.length > 2 ? 1 : 0);
}

/** Names what comes next, and is no step itself. */
export const namesTopic = (phrase: string) => TOPIC.test(phrase) && !isStep(phrase);

/** How many phrases from the start the title on screen already says. */
export function phrasesInTitle(phrases: readonly string[], title: string | undefined): number {
  const key = spokenKey(title ?? "");
  let said = "";
  const next = phrases.findIndex(phrase => !key.startsWith(said += spokenKey(phrase)));
  return next < 0 ? phrases.length : next;
}

/** "เช็กก่อนส่งพัสดุ", "เตรียมตัวก่อนไปญี่ปุ่น": what the steps are for. The thing to check is still to come. */
const OCCASION = /^(?:เช็[กค]|ตรวจ(?:เช็[กค]|สอบ)?|เตรียม(?:ตัว|พร้อม)?|ดู|อ่าน|ทำ|จำ)(?:ให้(?:ดี|ครบ|พร้อม|ชัวร์))?\s*(?:ก่อน(?!นอน|เลย|นะ|$)|หลังจาก|ทุกครั้งที่|เวลา)\s*\S/u;

export function opensWithHeading(phrases: readonly string[]): boolean {
  const [first, ...rest] = phrases;
  if (!rest.length) return false;
  if (announcedList(first)?.plain) return true;
  if (STEP_MARK.test(first)) return false;
  if (TOPIC.test(first) || rest.length > 1 && OCCASION.test(first)) return true;
  if (ACTION.test(first) || rest.length < 2) return false;
  return rest.filter(phrase => ACTION.test(phrase)).length * 2 >= rest.length
    || rest.every(phrase => baseGraphemeCount(phrase) < baseGraphemeCount(first));
}

/** "ลูกค้าถามต่อว่า": tells what someone wrote. */
const SAID = /(?:ถาม|ตอบ|บอก|พิมพ์)(?:มา|ต่อ|กลับ|เพิ่ม|อีก|ไป)*ว่า/u;
/** Words of someone in the chat, not about it. */
const SPEAKS = /^(?:เดี๋ยว|ได้(?:เลย|ค่ะ|ครับ)|โอเค|ขอ(?!ง)|รบกวน|สวัสดี|ยินดี|รับทราบ)|(?:ค่ะ|คะ|ครับ|นะ|จ้า|ไหม|มั้ย|[?？])$/u;

/** Joins the two neighbours that are shortest together until the rows fit. */
function gather(rows: readonly string[], limit: number): string[] {
  const out = [...rows];
  while (out.length > limit) {
    let at = 0;
    for (let i = 1; i < out.length - 1; i++) {
      if (out[i].length + out[i + 1].length < out[at].length + out[at + 1].length) at = i;
    }
    out.splice(at, 2, `${out[at]} ${out[at + 1]}`);
  }
  return out;
}

const BEFORE = /(?:เมื่อก่อน|แต่ก่อน|ก่อน(?:หน้านี้|ปรับ|แก้|ใช้|ทำ|ซ่อม|เริ่ม)|แบบเดิม|ของเดิม|เดิม(?:ที)?|ราคา(?:เดิม|เต็ม|ปกติ)|จาก(?:ราคา)?(?=\s*[0-9๐-๙]))/u;
const AFTER = /(?:ตอนนี้|เดี๋ยวนี้|ทุกวันนี้|ปัจจุบัน|หลัง(?:จาก|ปรับ|แก้|ใช้|ทำ|ซ่อม|เริ่ม)|แบบใหม่|ของใหม่|(?:ลด|เพิ่ม|ขึ้น|กลาย)?(?:ลง|ขึ้น)?(?:เหลือ|เป็น)|วันนี้(?=.*[0-9๐-๙]))/u;
const OTHER_SIDE = /^(?:ส่วน|แต่|แทนที่จะ|เทียบกับ|(?:ใน)?ขณะที่|กับ|อีก(?:แบบ|ตัว|รุ่น|ฝั่ง|อัน)|vs\.?)/iu;
/** What two compared things are called: "แบบพับ" and "แบบสูง", "รุ่นเล็ก" and "รุ่นใหญ่". */
const SORT = /แบบ|รุ่น|ตัว|สี|ไซซ์|ขนาด|แบรนด์|ยี่ห้อ|เครื่อง|แพ็กเกจ|ฝั่ง|ร้าน|คอร์ส|สูตร|กลุ่ม|สาย/u;

/** The phrase before `right` that names the other thing of the same sort, or -1. */
function sameSort(phrases: readonly string[], right: number): number {
  const sort = phrases[right].match(SORT)?.[0];
  return sort ? phrases.slice(0, right).map(phrase => phrase.includes(sort)).lastIndexOf(true) : -1;
}

/** "โต๊ะก่อนจัด … | หลังจัด …": the same deed, before and after it. `lead`: what stands before "ก่อน" in its phrase. */
function pairedChange(phrases: readonly string[]): { before: number; after: number; lead: string } | null {
  for (let after = 1; after < phrases.length; after++) {
    const deed = phrases[after].match(/^หลัง(?:จาก)?([ก-๎]{3})/u)?.[1];
    if (!deed) continue;
    const before = phrases.slice(0, after).findLastIndex(phrase => phrase.includes(`ก่อน${deed}`));
    const lead = before < 0 ? "" : phrases[before].slice(0, phrases[before].indexOf(`ก่อน${deed}`)).trim();
    if (before >= 0 && baseGraphemeCount(lead) <= 14) return { before, after, lead };
  }
  return null;
}

/** Whether the words name two sides. Any two phrases can stand in two panels, but not every two are a comparison. */
function contrasts(phrases: readonly string[]): boolean {
  const amount = (from: number, to: number) => phrases.slice(from, to).some(phrase => spokenValues(phrase).length);
  const at = (pattern: RegExp) => phrases.findIndex(phrase => phrase.search(pattern) === 0);
  const before = at(BEFORE), after = phrases.findIndex((phrase, i) => i !== before && phrase.search(AFTER) === 0);
  // A question is no side, and "but … but …" turns more than once.
  const sides = twoSides(phrases);
  // "รู้ว่าเงินไปไหน" asks nothing.
  const open = (phrase: string) => asks(phrase) && !/(?<!ก|ไหม|มั้ย|หรือไม่|หรือเปล่า|สิ|ซิ)ว่า/u.test(phrase);
  if (!sides || [sides.leftText, sides.rightText].some(side => phrasesOf(side ?? "").some(open))
    || phrases.filter((phrase, i) => i > 0 && /^แต่(?!ละ|ก่อน)/u.test(phrase)).length > 1) return false;
  // "แต่ลมเบากว่า" can still be about the first one: after "but" the other thing has to be named.
  const names = (phrase: string, i: number) => i > 0 && OTHER_SIDE.test(phrase)
    && (isFirstLookText() || !/^แต่/u.test(phrase) || sameSort(phrases, i) >= 0 || phrase.replace(/^แต่/u, "").search(AFTER) === 0);
  return before >= 0 && after >= 0 || Boolean(pairedChange(phrases)) || phrases.some(names)
    || after > 0 && amount(0, after) && amount(after, phrases.length) || phrases.length < 2;
}

/** "เช่า 10 ปีจ่าย 1.4 ล้าน | … | ผ่อน 10 ปีจ่าย 1.8 ล้าน | …": the same thing said about two others, as much about the one as about the other. */
function mirrored(phrases: readonly string[]): number {
  const right = phrases.length / 2;
  if (!Number.isInteger(right) || right > 2) return -1;
  const [a, b] = [phrases[0], phrases[right]].map(phrase => phrase.match(/^([ก-๎A-Za-z]{2,12})\s*([0-9๐-๙][0-9๐-๙,.]*\s*[ก-๎]{4,})/u));
  if (!a || !b || a[1] === b[1]) return -1;
  let same = 0;
  while (same < a[2].length && a[2][same] === b[2][same]) same += 1;
  return same >= 6 && /[ก-๎]{3}$/u.test(a[2].slice(0, same)) ? right : -1;
}

/** "โครงการนี้", "กระทะใบนี้": a name with nothing said about it yet, so the number after it is about this thing. */
const namesThing = (phrase: string) => /^\S{2,20}(?:นี้|นั้น)$/u.test(phrase) && !ACTION.test(phrase)
  // "รายได้", "ค่าใช้จ่าย" and "ผู้ใช้" are things, whatever verb is in them.
  && !TELLS.test(phrase.replace(/^(?:ราย|ค่า|ยอด|ผู้|ความ|การ)[ก-๎]{2,6}/u, ""));

/**
 * Whether a card for these words says only what they say. Two panels want two sides, a large
 * number wants its own words above it, and no line joins two sentences.
 */
export function sureInsert(templateId: MotionTemplateId, text: string): boolean {
  const { kind, rows = 1 } = LAYOUTS[templateId];
  if (kind === "planned" || kind === "sentence") return true;
  const phrases = withSilentSigns(phrasesOf(text.trim()));
  if (kind === "sides") return contrasts(phrases) || mirrored(phrases) > 0;
  // Steps without a step are an empty panel under a heading.
  if (templateId === "hyperframe.flow-diagram" && phrases.length < 2 && !isFirstLookText()) return false;
  if (kind !== "number") return phrases.length < 2 || Boolean(motionInsertCopy(templateId, text) ?? motionInsertCopy(templateId, text, { continued: true }));
  const copy = numberCopy(text.trim(), rows, true);
  // A number card without its number is an empty dial.
  if (!copy?.badgeText) return false;
  if (phrasesOf(text.slice((copy.title?.length ?? 0) + copy.badgeText.length + 1)).length > rows) return false;
  let at = 0, said = "";
  const end = spokenKey(copy.title ?? "").length;
  while (at < phrases.length && (said + spokenKey(phrases[at])).length <= end) said += spokenKey(phrases[at++]);
  // When it was, or the thing itself, may stand before "ลด 44%". A sentence of its own may not.
  // "ลดจาก 78 | เหลือ 66 ครั้ง" is one statement, from the phrase that names the old amount on.
  const old = !isFirstLookText() && CHANGED.test(text) ? phrases.slice(0, at).findLastIndex(phrase => /จาก|เดิม|ราคาเต็ม|ปกติ/u.test(phrase)) : -1;
  if (old >= 0) at = old;
  // The change has to be the one the number tells: "วิ่งครบ 30 วัน | ระยะรวม 142 กิโล | ลดจาก 78 เหลือ 66" says it later.
  const changes = CHANGED.test(isFirstLookText() ? text : text.slice(0, text.indexOf(copy.badgeText, copy.title?.length ?? 0) + copy.badgeText.length));
  const before = phrases.slice(0, at).filter(phrase => TIME.exec(phrase)?.[0] !== phrase), lead = phrases[at] ?? "";
  return !before.length || !before.some(phrase => CLOSED.test(phrase) || QUESTION.test(phrase) || FORBIDS.test(phrase))
    && (changes && old < 0 || before.length === 1 && !/[0-9๐-๙]/u.test(before[0]) && baseGraphemeCount(before[0]) <= 30
      && (/^(?:ลด|เหลือ|ราคา|แค่|เพียง|เริ่มต้น|พิเศษ|ขาย|ประหยัด|จ่าย)/u.test(lead) || namesThing(before[0])));
}

const NUMBER_TWIN: Partial<Record<MotionTemplateId, MotionTemplateId>> = {
  "bento.pricing-verdict": "bento.glass-metrics", "cue.before-after-split": "cue.chart-vs-reality",
};
/** The layout of the same family that shows a sentence as it is said, with no number and no sides. */
const PLAIN_TWIN: Partial<Record<MotionTemplateId, MotionTemplateId>> = {
  "doodle.before-after-split": "doodle.hook-character",
  "bento.glass-metrics": "bento.feature-matrix", "bento.pricing-verdict": "bento.feature-matrix", "bento.era-versus-card": "bento.feature-matrix",
  "cue.before-after-split": "cue.step-checklist", "cue.chart-vs-reality": "cue.step-checklist",
  "hyperframe.kinetic-stat": "hyperframe.flow-diagram",
};
/** For every window whether its words start and end where the speaker's phrases do. The spaces of the script tell. */
export function wholePhrases(windows: readonly { text: string; torn?: boolean }[], script?: string): boolean[] {
  let at = 0;
  const said = windows.map(window => window.text).join(" ");
  const edges = new Set([0, ...spokenPhrases(script && spokenKey(script) === spokenKey(said) ? script : said).map(phrase => at += spokenKey(phrase).length)]);
  at = 0;
  return windows.map(window => {
    const from = at;
    at += spokenKey(window.text).length;
    return !window.torn && edges.has(from) && edges.has(at);
  });
}

/** One row that is a small paragraph: several things said, all readable before the first of them is over. */
export const gluedRow = (row: string) => spokenPhrases(row).length > 2;

/** An amount and nothing to compare. */
const oneAmount = (text: string) => statesAmount(text) && !contrasts(phrasesOf(text.trim()));
/**
 * The layout for these words: a card for two sides gives way to the number card of its family when there
 * is one amount and nothing to compare, or when it cannot hold them. What neither can say goes on the plain one.
 */
export function layoutFor(templateId: MotionTemplateId, text: string): MotionTemplateId {
  const number = NUMBER_TWIN[templateId], plain = PLAIN_TWIN[templateId];
  // "มูลค่า 2,990 บาท เหลือเพียง 1,290 บาท ประหยัดไฟ 40%": beside other facts the new price is lost on a side.
  const twin = number && (oneAmount(text) || changeEnd(text, spokenValues(text).filter(value => !PERIOD.test(value.text))) || !motionInsertCopy(templateId, text, { crowded: true })) ? number : templateId;
  return plain && !sureInsert(twin, text) && motionInsertCopy(plain, text) && sureInsert(plain, text) ? plain : twin;
}

/** Two sides in the speaker's own words. `at` counts the phrases before each side. */
function twoSides(phrases: readonly string[]): Pick<CardCopy, "title" | "leftText" | "rightText"> | null {
  if (phrases.length < 2) {
    // "จาก 790 เหลือ 650" can be written without a single space.
    const joined = phrases[0]?.match(/^(.*?จาก(?:ราคา)?\s*[0-9๐-๙].*?)\s*((?:ลด|เพิ่ม|ขึ้น|กลาย)?(?:ลง|ขึ้น)?(?:เหลือ|เป็น).+)$/u);
    return joined ? { leftText: joined[1].trim(), rightText: joined[2].trim() } : null;
  }
  const starts = (pattern: RegExp) => (phrase: string) => phrase.search(pattern) === 0;
  const before = phrases.findIndex(starts(BEFORE));
  // "เหลือ 40 นาที | เมื่อก่อนลืมตอบ | ตอนนี้ไม่ลืม": what is said after the old state is its new one.
  const later = before < 0 ? -1 : phrases.findIndex((phrase, i) => i > before && starts(AFTER)(phrase));
  const after = later > 0 ? later : phrases.findIndex((phrase, i) => i !== before && starts(AFTER)(phrase));
  let left = 0;
  let right = mirrored(phrases);
  let swap = false;
  const pair = right > 0 || before >= 0 ? null : pairedChange(phrases);
  if (pair) {
    const said = (from: number, to: number) => phrases.slice(from, to).join(" ").trim();
    const title = [said(0, pair.before), pair.lead].filter(Boolean).join(" ");
    return {
      ...(title ? { title } : {}),
      leftText: said(pair.before, pair.after).slice(pair.lead.length).trim(), rightText: said(pair.after, phrases.length),
    };
  }
  if (right > 0) {
    left = 0;
  } else if (before >= 0 && after >= 0) {
    left = Math.min(before, after);
    right = Math.max(before, after);
    swap = after < before;
  } else {
    right = phrases.findIndex((phrase, i) => i > 0 && OTHER_SIDE.test(phrase));
    if (right < 0 && after > 0) right = after;
    if (right < 0) right = phrases.length - 1;
    if (right === phrases.length - 1 && phrases.length === 3 && !OTHER_SIDE.test(phrases[right])) left = 1;
    if (right < 0 || (phrases.length > 3 && !OTHER_SIDE.test(phrases[right]) && right !== after)) return null;
    if (OTHER_SIDE.test(phrases[right])) left = Math.max(left, sameSort(phrases, right));
  }
  const said = (from: number, to: number) => phrases.slice(from, to).join(" ").trim();
  const sides = [said(left, right), said(right, phrases.length)];
  const title = said(0, left);
  return {
    ...(title ? { title } : {}),
    leftText: sides[swap ? 1 : 0], rightText: sides[swap ? 0 : 1],
  };
}

/** One changed amount: the new figure is the news, the old one stays in the sentence. */
const CHANGED = /(?:จาก|(?:ราคา|แบบ|ของ)เดิม|ราคา(?:เต็ม|ปกติ)).*(?:เหลือ|เป็น|ถึง|ไป)|มูลค่า.*เหลือ/u;
/** "คนหนึ่งคน ดื่มได้ 7 ปี": this "one" is no amount next to a counted one. */
const ONE_OF = /^หนึ่ง(?!.*(?:เท่า|บาท|ล้าน|แสน|หมื่น|พัน|ร้อย|เปอร์เซ็นต์))/u;
/** "น้ำหนักลด 3.5 กิโล หัวใจลดจาก 78 เหลือ 66 ครั้ง": the first amount is a fact of its own. */
const factBefore = (text: string, values: readonly Value[], last: Value) => {
  const from = text.slice(0, last.start).search(CHANGED);
  return values.some(value => value.end <= from && !PERIOD.test(value.text) && unitOf(value.text) !== unitOf(last.text));
};

/** "ลดจาก 82 เหลือ 75 กิโล รอบเอวลด 9 เซนติเมตร": the change ends at 75, and what follows is a fact of its own. */
const changeEnd = (text: string, values: readonly Value[]) => {
  const end = values.find(value => CHANGED.test(text.slice(0, value.start)));
  return end && unitOf(end.text) !== unitOf(values[values.length - 1].text) ? end : undefined;
};

/** An amount under a denial, a condition or a guess is not a result to put up large. */
const UNSURE = /ไม่|ห้าม|อย่า(?!ง)|ถ้า|หาก|อาจ(?!ารย์)|น่าจะ|คาดว่า|คาดคะเน|ไหม|มั้ย|หรือ|เป้าหมาย|(?<!งบ)ประมาณ|เกือบ|อย่างน้อย|คร่าว|(?:^|\s)ราว|ขึ้นไป|อย่างต่ำ|อย่างสูง|[?？]/u;

/** What the speaker has said up to the end of the phrase around `at`, since the last "แต่". */
function scopeOf(text: string, value: Value): string {
  // "รู้ไหมว่ากาแฟแก้วเดียวใช้น้ำ 140 ลิตร" asks nothing about the amount.
  if (!isFirstLookText()) text = text.replace(/(?:รู้|ทราบ|เชื่อ)(?:หรือไม่|หรือเปล่า|ไหม|มั้ย)(?=ว่า)/u, (asked) => "-".repeat(asked.length));
  const start = Math.max(0, ...[...text.slice(0, value.start).matchAll(/แต่(?!ละ)/gu)].map(match => match.index!));
  return text.slice(/^(?:ถ้า|หาก)/u.test(text) ? 0 : start, value.end) + (text.slice(value.end).match(/^\s?(?!(?:แบบ|โดย)(?:ที่)?ไม่)\S*/u)?.[0] ?? "");
}

const MONEY = /บาท|[฿$€£%]|เปอร์เซ็นต์/u;
const PERIOD = /(?:วินาที|นาที|ชั่วโมง|วัน|คืน|สัปดาห์|อาทิตย์|เดือน|ปี)$/u;
const TOTAL = /รวม(?!ค่า|ส่ง|แล้ว|ภาษี)|ทั้งหมด|ทั้งสิ้น|สุทธิ|กำไร|จ่ายจริง|เท่ากับ|=|\b(?:total|adds? up|have|makes?)\b/iu;

/** The amount that belongs large, out of more than one: money before a count, and of those what the others add up to. */
function mainAmount(text: string, values: readonly Value[]): Value {
  const money = values.filter(value => MONEY.test(value.text)), best = money.length ? money : values;
  // A savings card tells the whole sum from its first amount on.
  const total = /ออม|เก็บ|สะสม|หยอด/u.test(text) ? undefined
    : best.findLast((value, i) => i > 0 && value.start <= TITLE_CHARS && TOTAL.test(text.slice(best[i - 1].end, value.start)));
  return total ?? best[0];
}

/** "จากปกติ 2,490 บาท": an old price is no news. It stays in the sentence. */
const isOldPrice = (text: string, value: Value) => /บาท|฿/u.test(value.text) && /(?:ปกติ|เดิม|เต็ม)\s*$/u.test(text.slice(0, value.start));
/** "เมื่อวาน 62 บาท วันนี้ 71 บาท": the first amount is no news next to the second. */
function isPastAmount(text: string, values: readonly Value[], i: number): boolean {
  const then = (at: number) => THEN_RE.test(text.slice(values[at - 1]?.end ?? 0, values[at].start));
  return then(i) && values.some((_, at) => at !== i && !then(at) && unitOf(values[at].text) === unitOf(values[i].text));
}
/** "ราคา 1,590 บาท | จากปกติ 2,490 บาท": the second phrase means nothing without the first. */
const namesOldPrice = (phrase: string, prev: string) => MONEY.test(prev) && spokenValues(phrase).some(value => isOldPrice(phrase, value));

function numberCopy(text: string, rows: number, crowded: boolean): CardCopy | null {
  const phrases = phrasesOf(text);
  const said = spokenValues(text);
  const counted = said.some(value => /[0-9๐-๙]/u.test(value.text));
  const sure = said.filter((value, i) => !(counted && ONE_OF.test(value.text)) && !UNSURE.test(scopeOf(text, value)) && !isOldPrice(text, value) && !isPastAmount(text, said, i));
  // "รวมสองเดือน 305,000 บาท": the time in which an amount came together is no amount of its own.
  const values = sure.some(value => MONEY.test(value.text)) ? sure.filter(value => MONEY.test(value.text) || !PERIOD.test(value.text)) : sure;
  if (!values.length) return topicCopy(phrases, rows, crowded);
  const last = values[values.length - 1];
  const changed = values.length > 1 && CHANGED.test(text.slice(0, last.start)) && !factBefore(text, values, last);
  if (values.length > 1 && !changed && !crowded) return null;
  const value = changed ? changeEnd(text, values) ?? last : mainAmount(text, values);
  if (value.text.length > VALUE_CHARS) return null;
  const title = text.slice(0, value.start).trim();
  const after = text.slice(value.end).trim();
  let items = /[\p{L}\p{N}]/u.test(after) ? [...phrasesOf(after)] : [];
  if (items.length > rows) {
    if (!crowded) return null;
    items = gather(items, rows);
  }
  // An amount at the end of three other sentences is not what the card is about.
  if (title.length > TITLE_CHARS || title.length > 48 && phrasesOf(title).length > 2) return null;
  return { title: title || undefined, badgeText: value.text, items: items.length ? items : undefined };
}

function topicCopy(phrases: readonly string[], rows: number, crowded: boolean): CardCopy | null {
  const [title, ...rest] = phrases;
  if (!title) return null;
  if (rest.length > rows && !crowded) return null;
  const items = gather(rest, rows);
  return { title: tidy(title), items: items.length ? items : undefined };
}

/**
 * The texts of one card for `text`, or null when the layout cannot hold them.
 * `crowded`: this window cannot be divided, so neighbouring phrases share a line.
 * `continued`: an earlier card of the same clip already carries the heading.
 */
export function motionInsertCopy(
  templateId: MotionTemplateId,
  text: string,
  options: { crowded?: boolean; continued?: boolean } = {},
): CardCopy | null {
  const layout = LAYOUTS[templateId];
  const crowded = options.crowded === true;
  const limit = layout.rows ?? 1;
  let phrases = withSilentSigns(phrasesOf(text.trim()));
  if (!phrases.length || layout.kind === "planned") return null;
  // A condition over a whole list is its heading: every row below it stays under it.
  const condition = layout.kind === "steps" && !options.continued && phrases.length > 2
    ? phrases[0].match(/^((?:ถ้า|หาก)\S+)\s+(.+)$/u) : null;
  const firstMark = phrases.findIndex(phrase => MARKED.test(phrase));
  if (condition) phrases = [condition[1], condition[2], ...phrases.slice(1)];
  // Everything said before the first numbered step stands above the steps.
  else if (["steps", "topic"].includes(layout.kind) && !options.continued && firstMark > 1
    && phrases.slice(0, firstMark).join(" ").length <= TITLE_CHARS) {
    phrases = [phrases.slice(0, firstMark).join(" "), ...phrases.slice(firstMark)];
  }
  // "จัดโต๊ะให้โล่ง | เริ่มจาก 3 ขั้นตอนนี้": both stand above the steps.
  else if (layout.kind === "steps" && !options.continued && phrases.length > 3 && announcedList(phrases[1])?.plain) {
    const lead = `${phrases[0]} ${phrases[1]}`;
    if (lead.length <= TITLE_CHARS / 2) phrases = [lead, ...phrases.slice(2)];
  }
  let copy: CardCopy | null = null;
  if (layout.kind === "sentence") {
    copy = { title: text.replace(/\s+/gu, " ").trim() };
  } else if (layout.kind === "sides") {
    // A price that did not drop has no old and new side.
    copy = /(?:ไม่|ถ้า|หาก|อาจ(?!ารย์)).*จาก.*เหลือ/u.test(text) ? null : twoSides(phrases);
  } else if (layout.kind === "number") {
    copy = numberCopy(text.trim(), limit, crowded);
  } else if (layout.kind === "topic") {
    copy = topicCopy(phrases, limit, crowded);
  } else {
    // Who is asking, or when, stands above a conversation. It is not a message in it.
    const setting = layout.kind === "messages"
      ? phrases.length > 1 && !SAID.test(phrases[0]) && !SPEAKS.test(phrases[0]) && SAID.test(phrases[1])
      : Boolean(condition) || !options.continued && opensWithHeading(phrases);
    const rows = setting ? phrases.slice(1) : phrases;
    if (rows.length <= limit || crowded) {
      copy = {
        title: setting ? tidy(phrases[0]) : undefined,
        items: gather(rows, limit).map(tidy),
      };
    }
  }
  if (!copy) return null;
  const over = (value: string | undefined, limit: number) => Boolean(value && value.length > limit);
  if (over(copy.title, TITLE_CHARS) || copy.items?.some(item => over(item, ROW_CHARS))
    || over(copy.leftText, SIDE_CHARS) || over(copy.rightText, SIDE_CHARS)) return null;
  return {
    title: copy.title, items: copy.items, badgeText: copy.badgeText,
    leftText: copy.leftText, rightText: copy.rightText,
  };
}

/** The texts of a card in the order `revealAtMs` counts them. */
export function motionCardTexts(config: Pick<MotionTemplateConfig, "templateId" | "props">): string[] {
  const props = config.props ?? {};
  const kind = LAYOUTS[config.templateId]?.kind;
  const texts = kind === "sides" && props.leftText && props.rightText
    ? [props.title, props.leftText, props.rightText]
    : kind === "number" ? [props.title, props.badgeText, ...props.items ?? []]
    : [props.title, ...props.items ?? []];
  return texts.filter((text): text is string => Boolean(text?.trim()));
}

export type SpokenToken = { word?: string; text?: string; startMs: number; endMs: number };
type Speech = { key: string; start: number[]; end: number[] };
/** A timed word is "60" where the card says "60%": signs are heard with the number, and an emoji is not heard. */
const heardKey = (text: string) => spokenKey(text).replace(/[%฿\uFE0E\uFE0F\u20E3]/gu, "");

export function speechOf(tokens: readonly SpokenToken[], keyOf: (text: string) => string = heardKey): Speech {
  const speech: Speech = { key: "", start: [], end: [] };
  for (const token of tokens) {
    const key = keyOf(token.word ?? token.text ?? "");
    const length = Math.max(0, token.endMs - token.startMs);
    if (!key || !Number.isFinite(token.startMs) || !Number.isFinite(length)) continue;
    for (let i = 0; i < key.length; i++) {
      speech.start.push(token.startMs + length * i / key.length);
      speech.end.push(token.startMs + length * (i + 1) / key.length);
    }
    speech.key += key;
  }
  return speech;
}

/**
 * Where `texts` are said, one after another, nearest to `aroundMs`. A text nobody can hear
 * ("&", "฿", an emoji) comes with the one after it, and at the end with the last thing said.
 */
function heardAt(texts: readonly string[], speech: Speech, aroundMs: number) {
  const keys = texts.map(heardKey);
  const all = keys.join("");
  if (!all) return null;
  let from = -1;
  for (let at = speech.key.indexOf(all); at >= 0; at = speech.key.indexOf(all, at + 1)) {
    if (from < 0 || Math.abs(speech.start[at] - aroundMs) < Math.abs(speech.start[from] - aroundMs)) from = at;
  }
  if (from < 0) return null;
  let cursor = from;
  const places = keys.map(key => (cursor += key.length) - key.length);
  return { from, to: cursor, places, times: places.map(place => speech.start[Math.min(place, cursor - 1)]) };
}

/** Counting what comes next is not a result: "3 วิธี" opens a list. */
const LIST_COUNT = /(?:ข้อ|อย่าง|จุด|วิธี|เรื่อง|ขั้น(?:ตอน)?|สเต็ป|สิ่ง|สูตร|แบบ|ประเภท)$/u;
const statesAmount = (text: string) => spokenValues(text).some(value => /[0-9๐-๙]/u.test(value.text)
  && !LIST_COUNT.test(value.text) && !UNSURE.test(scopeOf(text, value)));

const COMPARED = /^(?:ส่วน(?!ใหญ่|มาก|น้อย|ตัว|ลด|ผสม|สูง|ประกอบ|เกิน|บุคคล|กลาง|แบ่ง|รวม)|เทียบกับ|(?:ใน)?ขณะที่|อีก(?:แบบ|ตัว|รุ่น|ฝั่ง|อัน|เจ้า|ยี่ห้อ|ร้าน)|vs\.?(?=\s|$))/iu;
const JUDGED = ["เหมาะ", "กว่า", "เด่น", "เน้น", "ถนัด"] as const;
const HYPOTHESIS = /ถ้า|หาก|อาจ(?!ารย์)|ไหม|มั้ย|หรือ(?:เปล่า|ยัง|ไม่)|[?？]/u;

/** Two named things, each with its own reason. A new topic that opens with "ส่วน" is not one. */
function comparedBeat(phrases: readonly string[]): Beat[] {
  for (let right = 1; right < phrases.length; right++) {
    if (!COMPARED.test(phrases[right])) continue;
    let left = sameSort(phrases, right);
    if (left < 0) {
      const reach = Math.min(2, right, phrases.length - right);
      const said = (from: number) => phrases.slice(from, from + reach).join(" ");
      if (!JUDGED.some(word => said(right - reach).includes(word) && said(right).includes(word))) continue;
      left = right - reach;
    }
    const to = Math.min(phrases.length, 2 * right - left);
    if (right - left <= 3 && !HYPOTHESIS.test(phrases.slice(left, to).join(" "))) return [{ from: left, to, builds: true, edge: "end" }];
  }
  return [];
}

/** The same thing before and after. */
function changedBeat(phrases: readonly string[]): Beat[] {
  const at = (pattern: RegExp) => phrases.findIndex(phrase => phrase.search(pattern) === 0);
  const before = at(BEFORE);
  const after = phrases.findIndex((phrase, i) => i !== before && phrase.search(AFTER) === 0);
  if (before < 0 || after < 0 || Math.abs(before - after) > 3) return [];
  const from = Math.min(before, after);
  const right = Math.max(before, after);
  const to = Math.min(phrases.length, 2 * right - from);
  return HYPOTHESIS.test(phrases.slice(from, to).join(" ")) ? [] : [{ from, to, builds: true, edge: "end" }];
}

const unitOf = (text: string) => spokenValues(text).at(-1)!.text.replace(/[0-9๐-๙.,\s]|ล้าน|แสน|หมื่น|พัน/gu, "");

/** Amounts of the same thing said close together grow or shrink on one card. */
function amountBeats(phrases: readonly string[]): Beat[] {
  // "3 อย่างที่คนชอบลืม": a card for the amount of one point alone would leave the others out.
  const points = new Set(phrases.flatMap((phrase, at) => Array.from({ length: announcedList(phrase)?.count ?? 0 }, (_, i) => at + 1 + i)));
  const stated = phrases.flatMap((phrase, i) => !points.has(i) && statesAmount(phrase) ? [i] : []);
  const groups: number[][] = [];
  for (const i of stated) {
    const group = groups[groups.length - 1];
    const last = group?.[group.length - 1] ?? 0;
    if (group && i - last <= 3 && unitOf(phrases[i]) === unitOf(phrases[last])) group.push(i);
    else groups.push([i]);
  }
  return groups.flatMap(group => [
    ...(group.length > 1 ? [{ from: group[0], to: group[group.length - 1] + 1, builds: true }] : []),
    ...group.map(i => ({ from: i, to: i + 1 })),
  ]);
}

export const CALL_TO_ACTION = /กดติดตาม|ติดตาม(?:ไว้|ช่อง|เรา)|คอมเมนต์|กดไลก์|กดแชร์|แชร์(?:คลิป|ให้เพื่อน)|ทักแชต|ลิงก์|พิมพ์คำว่า|สั่งซื้อ|จองเลย/u;
const CLAIM = /^(?:หัวใจ|เคล็ดลับ|เริ่ม(?:จาก|ที่|ด้วย)|อย่า(?!ง)|ต้อง|จำไว้|คนเรา|ความ(?:สำเร็จ|ลับ|สุข|จริง)|บทเรียน)|สำคัญ|ที่สุด|เสมอ|ไม่ใช่|เชื่อว่า|ไม่มีใคร|ทุกคน(?:ต้อง|ควร)/u;
const LINKED = /^(?:แล้ว|ก็|ซึ่ง|ที่(?!สำคัญ)|และ|เพราะ|แต่|หรือ|กับ|จน|ทำให้|เลย)/u;

/** "บทเรียนข้อแรก …", "ข้อสอง …": the place of a phrase in a list that is counted aloud, or 0. */
const placeAloud = (phrase: string): number => {
  const own = phrase.match(/^[ก-๎]{0,12}?(?:ข้อ|ขั้น(?:ตอน)?|อย่าง|เรื่อง|บทเรียน)(?:(แรก)|(?:ที่)?\s*(หนึ่ง|สอง|สาม|สี่|ห้า|หก|เจ็ด|แปด|เก้า|สิบ|[1-9](?![0-9])))(?=\s|[ก-๎])/u);
  return !own ? 0 : own[1] ? 1 : ORDINALS.indexOf(own[2]) + 1 || Number(own[2]);
};

/** A statement worth reading again, between the opening and the sign-off. */
function quoteBeats(phrases: readonly string[], said: number): Beat[] {
  const beats: Beat[] = [];
  const places = phrases.map(placeAloud);
  // Points counted aloud stand together or not at all.
  const parted = (from: number, to: number) => places[from] > 1 || places[to] > 1 && places[to] === places[to - 1] + 1;
  const together = (from: number) => {
    let to = from + 1;
    while (places[from] === 1 && places[to] === to - from + 1) to++;
    return to - from;
  };
  for (let from = 1; from < phrases.length - 1; from++) for (const rows of together(from) > 1 ? [together(from)] : [2, 1, 3]) {
    const to = from + rows;
    if (to >= phrases.length || rows > 4 || parted(from, to) || !isFirstLookText() && phrases.slice(from + 1, to).some(startsAnew) || LINKED.test(phrases[from]) || !CLAIM.test(phrases[from])) continue;
    if (!phrases.slice(from, to).some(phrase => CALL_TO_ACTION.test(phrase) || statesAmount(phrase))) beats.push({ from, to, edge: "start", ...(places[from] ? { builds: true } : {}) });
  }
  // The title made the statement. What follows from it is still to be read.
  if (phrases.slice(0, said).some(phrase => CLAIM.test(phrase))) for (const rows of [2, 1, 3]) {
    const next = phrases.slice(said, said + rows);
    if (next.length === rows && !parted(said, said + rows) && !(!isFirstLookText() && next.slice(1).some(startsAnew)) && !next.some(phrase => CALL_TO_ACTION.test(phrase) || statesAmount(phrase))) {
      beats.push({ from: said, to: said + rows, edge: "start", closes: true });
    }
  }
  return beats;
}

/**
 * Phrases `from` up to `to`. `builds`: they only make sense shown together, from the first one.
 * `edge`: the side where no other phrase may join them, because it would change what they say.
 * `closes`: the clip may end on them, even one with a presenter.
 */
export type Beat = { from: number; to: number; builds?: boolean; edge?: "start" | "end"; closes?: boolean };

/**
 * The phrases a layout was made for, best first: an amount for a number card, two named sides
 * for a comparison, a statement for a quote, and for every other layout something the card can
 * really draw. Empty when the script has none, so whatever is on screen can stay.
 * `said`: phrases the title already shows. A card that only repeats them comes last.
 */
export function cardBeats(
  templateId: MotionTemplateId,
  phrases: readonly string[],
  draws: (text: string) => boolean,
  said = 0,
): Beat[] {
  const beats = beatsOf(templateId, phrases, draws, said);
  const news = (beat: Beat) => beat.builds ? beat.to > said : beat.from >= said;
  return [...beats.filter(news), ...beats.filter(beat => !news(beat))];
}

function beatsOf(
  templateId: MotionTemplateId,
  phrases: readonly string[],
  draws: (text: string) => boolean,
  said: number,
): Beat[] {
  const { kind } = LAYOUTS[templateId];
  if (kind === "number") return amountBeats(phrases);
  if (kind === "sides") {
    // These two strike one side out, which is only right for something that really changed.
    const judges = templateId === "bento.pricing-verdict" || templateId === "doodle.before-after-split";
    const changed = changedBeat(phrases);
    return judges || changed.length ? changed : comparedBeat(phrases);
  }
  if (templateId === "paper.quote-stamp") return quoteBeats(phrases, said);
  return phrases.flatMap((phrase, i) => i > 0 && draws(phrase) ? [{ from: i, to: i + 1 }] : []);
}

/** The copy of a card made for a beat, or null when the layout lost what it was chosen for. */
export function beatCopy(templateId: MotionTemplateId, text: string, draws: (text: string) => boolean): CardCopy | null {
  const { kind } = LAYOUTS[templateId];
  if (kind === "planned") return draws(text) ? {} : null;
  const copy = motionInsertCopy(templateId, text) ?? motionInsertCopy(templateId, text, { crowded: true });
  if (!copy) return null;
  if (kind === "number") return copy.badgeText ? copy : null;
  if (kind === "sides") return copy.leftText && copy.rightText ? copy : null;
  return templateId === "paper.quote-stamp" || draws(text) ? copy : null;
}

const EDGE_MS = 180;

/**
 * Stamps when each text of a card is said, in ms from the card's own start. Only a card
 * that carries everything said while it is on screen gets times: a card that leaves words
 * out keeps its even spacing and its caption, unless it was drawn with room for one.
 */
export function timeMotionCard(
  config: MotionTemplateConfig,
  span: { startMs: number; endMs: number },
  ...sources: readonly (readonly SpokenToken[] | null | undefined)[]
): MotionTemplateConfig {
  const props = { ...config.props };
  const plain = { ...config, props } as MotionTemplateConfig;
  delete props.revealAtMs;
  delete props.statementAtMs;
  delete plain.revealAtMs;
  if (props.copySource !== "script") return plain;
  const texts = motionCardTexts(plain);
  for (const tokens of sources) {
    if (!tokens?.length) continue;
    const speech = speechOf(tokens);
    let heard = heardAt(texts, speech, span.startMs);
    // The side called "before" can be the one said last.
    if (!heard && texts.length === 2 && props.leftText && props.rightText) {
      const swapped = heardAt([texts[1], texts[0]], speech, span.startMs);
      heard = swapped && { ...swapped, places: [...swapped.places].reverse(), times: [...swapped.times].reverse() };
    }
    if (!heard) continue;
    const { from, to, times } = heard;
    const leftOut = !props.captionBelow && speech.key.length > 0 && speech.start.some((start, i) => (i < from || i >= to)
      && start >= span.startMs + EDGE_MS && speech.end[i] <= span.endMs - EDGE_MS);
    // A card with a caption of its own may repeat a list that is already over: all of it stands there at once.
    const over = !props.captionBelow && speech.end[to - 1] <= span.startMs + EDGE_MS;
    if (leftOut || over || times.some(time => time > span.endMs)) continue;
    const onCard = (time: number) => Math.max(0, Math.round(time - span.startMs));
    const revealAtMs = times.map(onCard);
    const scene = readNumberScene(plain.templateId, props);
    const said = scene?.kind === "versus" && props.leftText && props.rightText
      ? [scene.left, scene.right].map(({ text, reason }, i) => {
        const [whole, statement] = [heardKey(text), heardKey(reason)];
        return statement && whole.endsWith(statement)
          ? speech.start[heard.places[i + texts.length - 2] + whole.length - statement.length] : NaN;
      }) : [];
    const statementAtMs = said.length && said.every(Number.isFinite) ? said.map(onCard) : undefined;
    return { ...plain, revealAtMs, props: { ...props, revealAtMs, ...(statementAtMs ? { statementAtMs } : {}) } };
  }
  return plain;
}

/** `timeMotionCard` for every motion card on a finished timeline (seconds). */
export function timeMotionWindows<T extends Record<string, unknown>>(
  windows: readonly T[] | undefined,
  ...sources: readonly (readonly SpokenToken[] | null | undefined)[]
): T[] | undefined {
  return windows?.map(row => {
    const card = row.motionTemplate as MotionTemplateConfig | undefined;
    if (!card || typeof card !== "object" || !card.templateId || row.brollEnabled === false) return row;
    return { ...row, motionTemplate: timeMotionCard(card, {
      startMs: (Number(row.start) || 0) * 1_000, endMs: (Number(row.end) || 0) * 1_000,
    }, ...sources) };
  });
}

/** After cut points move: only cards that were timed before get new times. One with words the
 * customer corrected is not in the old speech, and keeps the times it has. */
export function retimeMotionWindows<T extends Record<string, unknown>>(
  windows: readonly T[],
  ...sources: readonly (readonly SpokenToken[] | null | undefined)[]
): T[] {
  const said = sources.map(tokens => speechOf(tokens ?? []).key);
  return windows.map(row => {
    const card = row.motionTemplate as MotionTemplateConfig | undefined;
    return card?.props?.revealAtMs && motionCardTexts(card).every(text => said.some(key => key.includes(heardKey(text))))
      ? timeMotionWindows([row], ...sources)![0] : row;
  });
}

/** The script's phrases on the voice's clock. `at[i]` is when phrase i starts, and the last
 * one is the end of the audio. Null when the words heard are not the words written. */
export type PhraseClock = { phrases: string[]; at: number[] };

/** A sign nobody says is no phrase of its own: "-" stands before the next one, "&" between two, and "🔥" after the last one. */
function withSilentSigns(phrases: readonly string[]): string[] {
  const out: string[] = [];
  let joins = false;
  for (const phrase of phrases) {
    const silent = !heardKey(phrase);
    const leads = silent && (/^[-–—•·*→👉]+$/u.test(phrase) || phrase === phrases[0]);
    if (out.length && (joins || silent && !leads)) out[out.length - 1] += ` ${phrase}`;
    else out.push(phrase);
    joins = silent && (leads || /^[&+=/|×]$/u.test(phrase) || !heardKey(out[out.length - 1]));
  }
  return out;
}

export function phraseClock(input: {
  script: string;
  captions: readonly SpokenToken[];
  words?: readonly SpokenToken[] | null;
  audioEndMs: number;
}): PhraseClock | null {
  const script = input.script.trim();
  if (!script || !input.captions.length || !(input.audioEndMs > 0)) return null;
  const phrases = withSilentSigns(phrasesOf(script));
  const heard = [input.words, input.captions].reduce<ReturnType<typeof heardAt>>((found, tokens) =>
    found ?? (tokens?.length ? heardAt(phrases, speechOf(tokens), 0) : null), null);
  return heard && {
    phrases, at: [0, ...heard.times.slice(1).map(time => Math.round(time)), input.audioEndMs],
  };
}

export type InsertWindow = {
  startMs: number; endMs: number; captionStartIdx: number; captionEndIdx: number; text: string;
};

const MIN_CARD_MS = 2_000;
const TARGET_CARD_MS = 5_000;
/** One piece of footage without a card. */
const MAX_FOOTAGE_MS = 6_500;
/** A moment without a card is better than a wrong one, and worse than a crowded one. */
const NO_CARD = 4;
/** A share and the people or things it is counted from. */
const SHARE_OF = /(?:%|เปอร์เซ็นต์)\s*(?:จาก|ของ)(?:ทั้งหมด)?\s*[0-9๐-๙][0-9๐-๙,.]*\s*[ก-๎]{1,10}$/u;
/** "รุ่นใหญ่ใช้ในห้อง 45 ตารางเมตร": what follows is about this one. */
const NAMES_A_MODEL = /^(?:(?:แต่|ส่วน|และ)\s*)?(?:รุ่น|แบบ|ไซ[ซส]์|ขนาด|แพ็[กค]เกจ|สูตร|ตัว)\s*(?:ใหญ่|เล็ก|กลาง|ใหม่|เก่า|เดิม|แรก|ที่?สอง|ท็อป|ถูก|แพง|ธรรมดา|พิเศษ|[A-Za-z0-9])/iu;
/** A card stays alive while something new arrives on it. */
const MS_PER_TEXT = 5_000;

/**
 * How many cards a picked insert needs for a whole script: one when the layout holds every
 * phrase, otherwise the fewest calm cuts between phrases. A window whose words make no sure
 * card is left without one. Null when the script cannot be placed on the clock.
 */
export function planInsertWindows(input: {
  templateId: MotionTemplateId;
  script: string;
  captions: readonly { startMs: number; endMs: number; text: string }[];
  words?: readonly SpokenToken[] | null;
  audioEndMs: number;
}): InsertWindow[] | null {
  const { templateId, captions, audioEndMs } = input;
  const clock = phraseClock(input);
  if (!clock) return null;
  const { phrases, at } = clock;
  const count = phrases.length;
  const edge = (i: number) => at[Math.max(0, Math.min(count, i))];
  const { kind, rows = 1 } = LAYOUTS[templateId];
  const planned = kind === "planned";
  const amounts = phrases.map(phrase => spokenValues(phrase).length);
  const ends = phrases.reduce((list, phrase) => [...list, list[list.length - 1] + phrase.length + 1], [0]);
  // No card is longer or fuller than this, whatever it says. Asked before any card is written.
  const most = {
    ms: planned ? 2 * TARGET_CARD_MS : MS_PER_TEXT * (rows + 2) + 2_500,
    chars: planned || kind === "sentence" ? TITLE_CHARS : TITLE_CHARS + Math.max(2 * SIDE_CHARS, rows * ROW_CHARS) + VALUE_CHARS,
    phrases: planned ? 3 : kind === "sentence" ? count : rows + 5,
  };
  /** What a card for these phrases costs, or null when there is none. */
  const cardCost = (from: number, to: number): number | null => {
    const ms = edge(to) - edge(from);
    const text = phrases.slice(from, to).join(" ");
    if (planned) return 0;
    const layout = layoutFor(templateId, text);
    // The plain layout is for what is left over. It takes no words the picked one can say.
    if (layout === PLAIN_TWIN[templateId] || !sureInsert(layout, text)) return null;
    const calm = motionInsertCopy(layout, text, { continued: from > 0 });
    const props = calm ?? motionInsertCopy(layout, text, { continued: from > 0, crowded: true });
    if (!props || ms > MS_PER_TEXT * motionCardTexts({ templateId: layout, props }).length + 2_500) return null;
    const moved = layout !== templateId && !oneAmount(text);
    // "สอบติด 92% จาก 150 คน | เปิดรอบใหม่ 6 มกราคม": below the share, the next sentence would read as part of it.
    const runsOn = !isFirstLookText() && phrases.slice(from, to - 1).some((phrase, i) => SHARE_OF.test(phrase) && !LINKED.test(phrases[from + i + 1]));
    // "กินไฟ 35 วัตต์ | รุ่นใหญ่ใช้ในห้อง 45 ตารางเมตร": the number of one model would read as that of the next.
    const mixesModels = !isFirstLookText() && amounts[from] > 0 && !NAMES_A_MODEL.test(phrases[from]) && phrases.slice(from + 1, to).some(phrase => NAMES_A_MODEL.test(phrase));
    return (from > 0 && namesOldPrice(phrases[from], phrases[from - 1]) || mixesModels ? 3 : 0) + (runsOn ? 1.5 : 0)
      // One phrase with two amounts cannot be divided any further.
      + (!moved && (calm || to - from === 1 && count > 1) ? 0 : Math.max(1, amounts.slice(from, to).reduce((sum, n) => sum + n, 0) - 1));
  };
  const costs = (from: number, to: number): number | null => {
    const ms = edge(to) - edge(from);
    if (ms < Math.min(MIN_CARD_MS, audioEndMs)) return null;
    const room = ms <= most.ms && ends[to] - ends[from] <= most.chars + 1 && to - from <= most.phrases;
    const card = room ? cardCost(from, to) : null;
    // Words no card can hold for sure are heard over the footage.
    // Steps want two of them: one sentence left over after a large number would stand on an empty ground.
    const steps = !isFirstLookText() && PLAIN_TWIN[templateId] === "hyperframe.flow-diagram" && sureInsert("hyperframe.flow-diagram", phrases.slice(from, to).join(" "));
    const footage = to - from === 1 || ms <= MAX_FOOTAGE_MS ? 0.3 + (steps ? NO_CARD / 2 : NO_CARD) * ms / TARGET_CARD_MS : null;
    return card === null ? footage : footage === null ? card : Math.min(card, footage);
  };
  const divide = (): number[] | null => {
    const cost = Array<number>(count + 1).fill(Infinity);
    const back = Array<number>(count + 1).fill(-1);
    cost[0] = 0;
    for (let to = 1; to <= count; to++) for (let from = to - 1; from >= 0; from--) {
      if (from < to - 1 && edge(to) - edge(from) > Math.max(most.ms, MAX_FOOTAGE_MS)) break;
      if (!Number.isFinite(cost[from])) continue;
      const own = costs(from, to);
      if (own === null) continue;
      // A numbered list stays together while the card can hold it.
      const next = cost[from] + own + (from && MARKED.test(phrases[from]) && MARKED.test(phrases[from - 1]) ? 0.5 : 0) + ((edge(to) - edge(from) - TARGET_CARD_MS) / TARGET_CARD_MS) ** 2;
      if (next < cost[to]) { cost[to] = next; back[to] = from; }
    }
    if (!Number.isFinite(cost[count])) return null;
    const cuts = [count];
    while (cuts[0] > 0) cuts.unshift(back[cuts[0]]);
    return cuts;
  };
  const whole = costs(0, count);
  const cuts = whole !== null && whole < 1 ? [0, count] : divide();
  if (!cuts) return null;
  return cuts.slice(1).map((to, i) => {
    const startMs = edge(cuts[i]);
    const endMs = edge(to);
    const inside = captions.flatMap((caption, index) => {
      const middle = (caption.startMs + caption.endMs) / 2;
      return middle >= startMs && middle < endMs ? [index] : [];
    });
    const near = Math.max(0, captions.findIndex(caption => caption.endMs > startMs));
    return {
      startMs, endMs, text: phrases.slice(cuts[i], to).join(" "),
      captionStartIdx: inside[0] ?? near, captionEndIdx: inside.at(-1) ?? near,
    };
  });
}
