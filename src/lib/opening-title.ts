// The automatic opening title: one complete thought taken from the start of the script,
// short enough to be read at a glance on a phone. It only ever picks words that are there.
import { baseGraphemeCount } from "./card-line-budget";
import { computeProtectedSubtitleSpans } from "./subtitle-text-sanitization";
import { loanwordSpans } from "./thai-loanwords";

export type OpeningTitle = {
  text: string;
  /** Opening words of `text` for the small line above the key line. "" = one line.
   *  Undefined = no natural place to divide it; the renderer wraps it. */
  lead?: string;
};

type Phrase = {
  text: string;
  units: number;
  /** The last phrase of a sentence or a line: a new thought starts after it. */
  closes: boolean;
};

/** A longer thought is shortened where one of its clauses ends. */
const MAX_THOUGHT = 30;
/** Without such a place it still fits on two large lines. */
const MAX_WHOLE_THOUGHT = 36;
/** A question loses its point when it is cut, so it may run longer. */
const MAX_QUESTION = 46;
/** A thought up to here is stronger as one large line than divided in two. */
const ONE_LINE = 12;
const MAX_LEAD = 24;
const MAX_KEY = 18;
const MAX_WHOLE_KEY = 22;

const units = (text: string) => baseGraphemeCount(text);

// A caption or a character budget can end immediately after a connector.
// Match whole tokens so words like "ทะเล" and "ตั้งแต่" are never trimmed by suffix.
const CONNECTOR = /^(?:และ|หรือ|แต่|เพราะ|เพราะว่า|เพื่อ|เพื่อให้|ซึ่ง|โดย|ถ้า|ว่า|กับ|ของ|ที่|ใน|จาก|เมื่อ|จึง|เช่น|and|or|but|because)$/iu;
const REQUIRES_COMPLEMENT = /^(?:ทุก|ไม่|ไม่ได้|ไม่ใช่|จะ|กำลัง|ต้อง|ควร|ยัง|ให้|รับ|คือ|เป็น|แค่|เพียง|สำหรับ|อย่า|อย่าเพิ่ง|เพิ่ง|ละ|วันละ)$/u;
const COMBINING_OR_REPEAT = /^[\u0E31\u0E33-\u0E3A\u0E47-\u0E4E\u0E46]/u;

/** A new clause starts at these, so a long phrase can stop before them. */
const CLAUSE_START = /^(?:และ|หรือ|แต่|เพราะ|เพราะว่า|เพื่อ|เพื่อให้|ซึ่ง|โดย|ถ้า|ที่|เมื่อ|จึง|จน|เวลา|and|or|but|because)$/iu;
/** Without a clause, these still leave a complete thought before or after them. */
const ADDS_DETAIL = /^(?:ใน|บน|หน้า|ใกล้|ตอน|ตั้งแต่|ทุกวัน|ภายใน|ระหว่าง|ท่ามกลาง|พร้อม|พร้อมกับ|สำหรับ|ด้วย)$/u;
const COMPLETES = /^(?:เลย|ด้วย|มาก|ครับ|ค่ะ|นะ|ที่สุด)$/u;
/** Words that belong to the line they introduce: a good place to start the key line. */
const LINE_START = /^(?:ที่|ใน|ของ|จาก|ผู้|แบบ|เพื่อ|เพื่อให้|ให้|กับ|ไม่(?!ได้).*|ทุก|ตั้งแต่|ตอน|ก่อน|หลัง|เมื่อ|ถ้า|เพราะ|แต่|และ|หรือ|ยัง|กำลัง|ต้อง|ทำไม|บน|ใต้|สำหรับ|ด้วย|โดย|คือ)$/u;
/** Everyday verbs: what somebody does can go below who does it. */
const DOES = /^(?:เปิด|ปิด|เดิน|นั่ง|นอน|ตื่น|หยุด|เริ่ม|เลือก|เก็บ|ลด|เพิ่ม|ใช้|ซื้อ|ส่ง|บอก|ถาม|รอ|กลับ|หาย|เกิด|พบ|เจอ|มี|ลอง|ช่วย|ดัง|ดับ|พัง|หนี|โกง|ลาออก|ปรับ)$/u;
/** A verb after these is part of a name or of a longer verb. */
const HOLDS_VERB = /(?:การ|ความ|วิธี|คน|ผู้|ที่|นัก|ช่าง|ร้าน|ห้อง|ของ|เครื่อง|ไม่|จะ|ให้|ได้|ต้อง|อยาก|กำลัง|ยัง|เคย|มา|ไป|เพิ่ง|แล้ว|ก็|จน|ๆ)$/u;
/** Words that finish the line before them. */
const LINE_END = /^(?:ที่สุด|ได้|แล้ว|ด้วย|เลย|กัน|อยู่|มา|ไป|ขึ้น|ลง|เข้า|ออก|ไว้|เสีย|ครับ|ค่ะ|คะ|นะ|จ้า|ดี|นี้|นั้น|เอง|ไหม|มั้ย|หรือเปล่า|หรือยัง|ละ|ล่ะ|ๆ|แค่|ยังไง|อย่างไร|ออนไลน์|ขาย)$/u;
/** After these the subject follows, so it can stand on its own line. */
const INTRODUCES = /(?:เรื่อง|แนะนำ|พูดถึง|รีวิว|แจก|รวม|ตอบ|สอน|พาไป|พามา|(?<!ไม่)ว่า|แกะกล่อง|ตำนาน|วิธี)$/u;

/** Time, place, condition: these set up what the next phrase says. */
const SETS_UP = /^(?:หลัง|หลังจาก|ก่อน|เมื่อ|ตอนที่|ตั้งแต่|ระหว่าง|ถ้า|หาก|สมมติ|สมมติว่า|สมมุติ|สมมุติว่า|เพราะ|เวลาที่)$/u;
const SETS_SCENE = /^(?:ใน|ที่|จาก|บน|ใต้|ตอน|ช่วง|เช้า|สำหรับ)$/u;
const SETS_TIME = /^(?:วันนี้|วันก่อน|วันหนึ่ง|เมื่อวาน|เมื่อคืน|เมื่อก่อน|คืนนี้|คืนนั้น|คืนหนึ่ง|เช้านี้|เย็นนี้|เที่ยงคืน|สัปดาห์นี้|เดือนนี้|ปีนี้|ทุกวัน|ทุกเช้า|ทุกคืน|(?:คืน|สัปดาห์|อาทิตย์|เดือน|ปี)(?:ที่แล้ว|ก่อน|หน้า|นั้น))/u;
const OPENER = /^(?:เคย)?(?:รู้|เคย|เชื่อ|ทราบ|จริง|เห็น|สงสัย|เป็น)(?:กัน)?(?:ไหม|มั้ย|หรือไม่|หรือเปล่า|หรือยัง)(?:ครับ|คะ|ค่ะ)?[?？]?$/u;
const GREETING = /^(?:สวัสดี|หวัดดี|ฮัลโหล|hello\b|hi\b|hey\b)/iu;
const QUESTION = /^ทำไม|หรือ[^ ]+ดี$|(?:ไหม|มั้ย|ไหน|อะไร|ทำไม|ยังไง|อย่างไร|หรือเปล่า|หรือยัง|หรือไม่|เมื่อไหร่|เมื่อไร|เท่าไหร่|เท่าไร|ใคร)(?:ดี|กัน|บ้าง|อยู่|แน่|ล่ะ|เนี่ย|นะ|ครับ|คะ|ค่ะ)*$|[?？]$/u;
/** The next phrase opens another thought, or only makes sense inside its own sentence. */
const MOVES_ON = /^(?:แต่|ทั้งที่|ทั้ง ?ๆ|ถึงแม้|แม้|แล้ว|ส่วน|และ|หรือ|ว่า|ซึ่ง|จน|จึง|ก็|แห่ง|ที่(?!สุด)|โดย|เพราะ|จากนั้น|ต่อมา|สุดท้าย|นอกจาก)/u;
/** An amount that ends a phrase: "20 บาท", "60%". Not part of a name ("iPhone 17") or an order ("ตอนที่ 3"). */
const ENDS_IN_AMOUNT = /(?<=[\u0E00-\u0E7F] ?)(?<!ที่ ?)[0-9๐-๙][0-9๐-๙,.:-]*(?: ?[^\s0-9๐-๙]{1,12})?$/u;
const PARTICLES = /^(?:ครับ|ค่ะ|คะ|นะ|จ้า|จ้ะ|เลย|ด้วย|กัน|แล้ว|ไหม|มั้ย|หรือยัง|หรือเปล่า|ล่ะ)+[!?！？]*$/u;

const wordSegmenter = typeof Intl.Segmenter === "function"
  ? new Intl.Segmenter("th", { granularity: "word" })
  : null;

function wordsOf(value: string): Array<{ index: number; segment: string }> {
  return wordSegmenter
    ? Array.from(wordSegmenter.segment(value), ({ index, segment }) => ({ index, segment }))
    : Array.from(value.matchAll(/\S+/gu), (m) => ({ index: m.index, segment: m[0] }));
}

export function truncateAtWordBoundary(value: string, maxChars: number, kind: "headline" | "message" = "headline"): string {
  const words = wordSegmenter ? wordSegmenter.segment(value) : wordsOf(value);
  const spans = kind === "headline" ? computeProtectedSubtitleSpans(value) : loanwordSpans(value);
  const shortening = Array.from(value).length > maxChars;
  const minClause = Math.floor(maxChars * 0.55);
  let best = "";
  let clause = "";
  for (const { index, segment } of words) {
    const end = index + segment.length;
    if (end > maxChars * 2) break;
    const prefix = value.slice(0, end);
    if (Array.from(prefix).length > maxChars) break;
    if (!segment.trim()) {
      // Prefer an existing phrase break over borrowing a word from the next
      // line. Retain the previous minimum so a short opening label can grow.
      if (Array.from(best).length >= minClause) clause = best;
      continue;
    }
    if (COMBINING_OR_REPEAT.test(value.slice(end))) continue;
    if (spans.some(span => end > span.start && end < span.end)) continue;
    // ICU tokenizes ไม่|ได้ and may also return ไม่ได้ as one token. Neither
    // is a safe endpoint before a predicate. A complete line ending in ได้
    // (or a creator's manually typed hook) must still be allowed.
    if (kind === "headline" && shortening && /\S/u.test(value.slice(end))
      && (REQUIRES_COMPLEMENT.test(segment) || (segment === "ได้" && prefix.endsWith("ไม่ได้")))) continue;
    if (CONNECTOR.test(segment) && !(kind === "headline" && prefix.endsWith("ขายของ"))) {
      // Prefer a self-contained subject over half of a relative clause.
      if (!/^(?:กับ|ของ|ที่|ใน|จาก)$/u.test(segment)
        || (segment === "ที่" && kind === "headline"
          && Array.from(best).length >= minClause)) clause = best;
      continue;
    }
    if (/^[,;:·•&/\-–—]+$/u.test(segment)) {
      clause = best;
      continue;
    }
    if (/^[.!?…ฯ]+$/u.test(segment) && best !== value.slice(0, index).trimEnd()) continue;
    best = prefix;
  }
  if (shortening && clause.length >= 4) return clause;
  return /[\p{L}\p{N}]/u.test(best) ? best : "";
}

/** Read only the opening of the text, even for a full-length narration. */
function openingOf(text: string): string {
  const firstWord = text.search(/[^\s#*_`>]/u);
  return firstWord < 0 ? "" : text.slice(firstWord, firstWord + 400);
}

export function firstHeadlineLine(text: string): string {
  return openingOf(text).split(/[\r\n]/u, 1)[0]
    .replace(/[#*_`>]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** The line cannot end here: the word needs what comes after it. */
function hangs(text: string): boolean {
  const last = wordsOf(text).at(-1)?.segment ?? "";
  if (/(?:ขายของ|ไม่ได้|รับ)$/u.test(text)) return false;
  return CONNECTOR.test(last) || REQUIRES_COMPLEMENT.test(last) || /^(?:ความ|ผู้|นัก|ชาว|น่า|ใกล้|พร้อม)$/u.test(last);
}

/** In Thai a space begins a new phrase. In Arabic, Hebrew, Russian or Korean it only parts two words. */
const PARTED_BY_SPACES = /^[^\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\P{L}]/u;
const OTHER_LETTERS = /[^\p{Script=Thai}\p{Script=Latin}\P{L}]/u;

/** Numbers, English words and a hanging word belong to the words around them. */
function belongTogether(before: string, next: string): boolean {
  return /[\p{Script=Latin}0-9๐-๙]$/u.test(before)
    || PARTED_BY_SPACES.test(next)
    || /^[\p{Script=Latin}0-9๐-๙฿$@+-]/u.test(next)
    || next.startsWith("ๆ")
    || (before.endsWith("ๆ") && (units(before) < 6 || /(?:ข้าง|หลาย|ต่าง|อื่น|เพื่อน|เด็ก|พี่|น้อง) ?ๆ$/u.test(before)))
    || PARTICLES.test(next)
    || hangs(before);
}

function phrasesOf(source: string): Phrase[] {
  const phrases: Phrase[] = [];
  const lines = openingOf(source).replace(/[\u200B\u2060\uFEFF]/gu, "").split(/[\r\n]+/u);
  for (const line of lines) {
    const sentences = line.replace(/[#*_`>]+/gu, " ").replace(/\s+/gu, " ").trim()
      .split(/(?<=[!?！？…])(?![!?！？…])\s*|(?<=[\p{L}\p{M}]{4}\.)\s+/u);
    for (const sentence of sentences) {
      const parts: string[] = [];
      for (const token of sentence.split(/\s*[,，;；:•·–—](?=\s|$)\s*|\s+-\s+|\s+/u)) {
        if (!token) continue;
        const before = parts.at(-1);
        if (before !== undefined && belongTogether(before, token)) parts[parts.length - 1] = before + " " + token;
        else parts.push(token);
      }
      parts.forEach((part, i) => {
        const text = part.replace(/(?<=[\p{L}\p{M}]{4})\.$|[…,;:]+$/u, "");
        if (/[\p{L}\p{N}]/u.test(text)) phrases.push({ text, units: units(text), closes: i === parts.length - 1 });
      });
    }
  }
  return phrases;
}

/** The complete opening of a phrase that is too long for a title. */
function shorten(text: string, max: number, whole: number): string {
  const length = Array.from(text).length;
  if (units(text) <= max) return truncateAtWordBoundary(text, length);
  const spans = computeProtectedSubtitleSpans(text);
  let clause = "";
  let longClause = "";
  let detail = "";
  let previous = "";
  for (const { index, segment } of wordsOf(text)) {
    const before = text.slice(0, index).trimEnd();
    const length = units(before);
    if (length > whole) break;
    if (length >= 10 && !hangs(before) && !COMBINING_OR_REPEAT.test(text.slice(index))
      && !spans.some((s) => index > s.start && index < s.end)) {
      if (CLAUSE_START.test(segment)) {
        if (length <= max) clause = before;
        else longClause ||= before;
      } else if (length <= max && !/[0-9๐-๙]$/u.test(before) && !(previous === "ขาย" && segment === "ของ")
        && (ADDS_DETAIL.test(segment) || (COMPLETES.test(previous) && !COMPLETES.test(segment))
          || (length >= 14 && LINE_START.test(segment)))) detail = before;
    }
    if (segment.trim()) previous = segment;
  }
  if (clause) return clause;
  if (units(text) <= whole) return truncateAtWordBoundary(text, length);
  if (detail || longClause) return detail || longClause;
  let cut = Array.from(text).findIndex((_, i, all) => units(all.slice(0, i + 1).join("")) > max);
  while (cut > 0) {
    const kept = truncateAtWordBoundary(text, cut);
    // Never stop next to the number the line is about, before the "not" that turns it around, or inside "ขายของ".
    if (!/^\s*(?:[0-9๐-๙]|ไม่|ของ)/u.test(text.slice(kept.length)) && !/[0-9๐-๙]$/u.test(kept)) return kept;
    cut = Array.from(kept).length - 1;
  }
  return "";
}

/** Divide one thought into a small lead and the key words, at a natural place only. */
function leadOf(text: string): string | undefined {
  const total = units(text);
  if (!/[\u0E00-\u0E7F]/u.test(text) && total <= 16) return "";
  // Where a thought turns is only known for Thai and English.
  if (OTHER_LETTERS.test(text)) return total <= MAX_KEY ? "" : undefined;
  const spans = computeProtectedSubtitleSpans(text);
  const words = wordsOf(text);
  let best: string | undefined;
  // A short thought is only divided where the two parts clearly differ in weight.
  let lowest = total <= ONE_LINE ? -3.5 : 12;
  for (const { index, segment } of words.slice(1)) {
    const key = text.slice(index);
    const lead = text.slice(0, index).trimEnd();
    const spaced = lead.length < index;
    const introduces = INTRODUCES.test(lead) || SETS_TIME.exec(lead)?.[0] === lead;
    if (!/^[\p{L}\p{N}]/u.test(segment) || COMBINING_OR_REPEAT.test(key) || /^(?:ไม่ได้|ยังไง)/u.test(key)
      || (!spaced && !introduces && LINE_END.test(segment))
      || spans.some((s) => index > s.start && index < s.end)) continue;
    const a = units(lead);
    const b = units(key);
    const number = /^[0-9๐-๙]/u.test(segment);
    if (a < 3 || b < 4 || a > MAX_LEAD || b > MAX_WHOLE_KEY || (hangs(lead) && !introduces && !(number && !/ที่$/u.test(lead)))
      || (number && b > 11 && /(?:อายุ|ปี|เวลา)$/u.test(lead))
      || (/(?:^|[^0-9๐-๙,])[0-9๐-๙]{1,3}$/u.test(lead) && !/ที่ ?[0-9๐-๙]+$/u.test(lead)) || (number && /\p{Script=Latin}$/u.test(lead))) continue;
    const natural = (LINE_START.test(segment) ? 5 : 0) + (introduces ? 5 : 0)
      + (number ? 5 : 0) + (spaced ? 3 : 0) + (DOES.test(segment) && !HOLDS_VERB.test(lead) ? 3 : 0);
    const cost = Math.abs(a - b) * 0.4 + (a > b ? 1 : 0) + (natural ? -natural : 2);
    if (cost < lowest) {
      best = lead;
      lowest = cost;
    }
  }
  return best ?? (total <= MAX_KEY ? "" : undefined);
}

/** The key words on two lines of about the same width, for when one line would be too small. */
export function keyLines(text: string, widthOf: (line: string) => number = units): string[] {
  const spans = computeProtectedSubtitleSpans(text);
  let lines = [text];
  let lowest = Infinity;
  for (const { index, segment } of wordsOf(text).slice(1)) {
    const first = text.slice(0, index).trimEnd();
    const last = text.slice(index);
    const spaced = first.length < index;
    if (!/^[\p{L}\p{N}]/u.test(segment) || COMBINING_OR_REPEAT.test(last) || units(first) < 3 || units(last) < 3
      // 抜いて is one word: the letters after the sign are its ending.
      || (/^\p{Script=Hiragana}/u.test(last) && /\p{Script=Han}$/u.test(first))
      || (!spaced && LINE_END.test(segment) && !/^(?:มา|ไป|ขึ้น|ลง|เข้า|ออก)$/u.test(segment))
      || spans.some((s) => index > s.start && index < s.end)) continue;
    const number = /^[0-9๐-๙]/u.test(segment);
    const [a, b] = [widthOf(first), widthOf(last)];
    const cost = Math.abs(a - b) + (a > b ? 1.2 : 0) - (spaced ? 2.5 : 0)
      - (number || LINE_START.test(segment) ? 1 : 0) + (hangs(first) && !number ? 2 : 0)
      + (/[0-9๐-๙]$/u.test(first) || (number && /\p{Script=Latin}$/u.test(first)) ? 6 : 0);
    if (cost < lowest) {
      lines = [first, last];
      lowest = cost;
    }
  }
  return lines;
}

function alone({ text: phrase }: Phrase): OpeningTitle {
  const asks = QUESTION.test(phrase) && units(phrase) <= MAX_QUESTION;
  const text = asks ? shorten(phrase, MAX_QUESTION, MAX_QUESTION) : shorten(phrase, MAX_THOUGHT, MAX_WHOLE_THOUGHT);
  return { text, ...(text ? { lead: leadOf(text) } : {}) };
}

export function openingTitle(source: string): OpeningTitle {
  const phrases = phrasesOf(source);
  if (phrases.length > 1 && GREETING.test(phrases[0].text) && phrases[0].units <= 16) phrases.shift();
  const [first, second, ...later] = phrases;
  if (!first) return { text: "" };
  const pair = (key: string): OpeningTitle => {
    const text = first.text + " " + key;
    // The amount is what such a line is about, so it gets the large line to itself.
    const amount = ENDS_IN_AMOUNT.exec(key);
    const before = amount ? key.slice(0, amount.index).trimEnd() : "";
    if (amount && before && !/[0-9๐-๙]/u.test(before) && units(amount[0]) >= 3 && units(amount[0]) <= 11) {
      const lead = first.text + " " + before;
      if (units(lead) <= MAX_LEAD) return { text, lead };
    }
    return { text, lead: first.text };
  };

  const opener = OPENER.test(first.text);
  if (!second || (QUESTION.test(first.text) && !opener)) return alone(first);

  const firstWord = wordsOf(first.text)[0]?.segment ?? "";
  const setsUp = opener
    || first.units <= 3
    || (first.text.endsWith("!") && first.units <= 11)
    || SETS_UP.test(firstWord)
    || ((SETS_SCENE.test(firstWord) || SETS_TIME.test(first.text)) && first.units <= 16);
  if (setsUp && first.units <= MAX_LEAD) {
    const key = shorten(second.text, MAX_KEY, MAX_WHOLE_KEY);
    if (units(key) >= 4) return pair(key);
    return alone(opener ? second : first);
  }
  if (first.closes) return alone(first);

  const asks = phrases.findIndex((phrase) => phrase.closes);
  if (asks > 0 && /[?？]$/u.test(phrases[asks].text) && phrases[asks].units <= MAX_KEY) {
    const lead = phrases.slice(0, asks).map((phrase) => phrase.text).join(" ");
    if (units(lead) <= MAX_LEAD) return { text: lead + " " + phrases[asks].text, lead };
  }
  if (QUESTION.test(second.text) && first.units <= 20 && second.units <= MAX_KEY) return pair(second.text);

  // Several short phrases in a row are steps under a heading; the heading is the title.
  const steps = [second, ...later.slice(0, 2)];
  const heading = steps.length === 3 && steps.every((phrase) => phrase.units <= 11 && !MOVES_ON.test(phrase.text));
  if (first.units <= 13 && second.units <= (ENDS_IN_AMOUNT.test(second.text) ? MAX_WHOLE_KEY : 15) && !heading && !MOVES_ON.test(second.text)) return pair(second.text);
  return alone(first);
}

/** One side of a comparison: "แบบปรับสูง" + "เหมาะกับโต๊ะทำงาน", with the whole line it comes from. */
export type ComparedSide = { name: string; reason: string; text: string };

/** "แบบพับได้", "รุ่น 128GB": the thing, the word for its kind, which one. Some of these words also open or end another word. */
const PICKED = /^(.*?)(?<!วัย|ต้น|รูป|กล้าม|เลียน|ตาม)(แบบ(?!ฝึก|ทดสอบ|สอบ|ฟอร์ม|แผน|อย่าง|จำลอง|เรียน)|รุ่น(?!พี่|น้อง|ลูก|หลาน|พ่อ|แม่|ปู่|ย่า)|ไซ[ซส]์|ทรง(?!ตัว|พลัง|จำ|คุณ)|เนื้อ(?!หา|ที่|เพลง|เรื่อง|ความ|คู่|เยื่อ|ตัว)|แบรนด์(?!เนม)|ยี่ห้อ|เกรด(?!เฉลี่ย)|สูตร(?!คูณ|โกง|ลับ)|โหมด|แพ็[กค](?!กระเป๋า|ของ)(?:เกจ)?|คอร์ส|แพลน)\s*(.+)$/u;
/** These name different things as often ("ห้องน้ำ", "สีทาบ้าน"), so only a size, a colour or the like after them counts. */
const SIZES = "เล็ก|กลาง|ใหญ่|จิ๋ว|มินิ|ยักษ์|พกพา|ปกติ|มาตรฐาน|ธรรมดา|พิเศษ|บาง|หนา|สั้น|ยาว|กว้าง|แคบ|เตี้ย|สูง|เบา|หนัก|ถูก|แพง|เดี่ยว|คู่|รวม|[A-Za-z0-9๐-๙].*";
const ORDINALS = "แรก|หนึ่ง|สอง|สาม|ที่\\s*(?:หนึ่ง|สอง|สาม|[0-9๐-๙]+)";
const COLOURS = "ดำ|ขาว|แดง|น้ำเงิน|ฟ้า|เขียว|เหลือง|ชมพู|เทา|น้ำตาล|ม่วง|ส้ม|ทอง|เงิน|ครีม|เบจ|นู้ด|กรม|อ่อน|เข้ม|สด|ด้าน|เงา|พาสเทล";
const SIZED = new RegExp(`^(.*?)(?:(ขนาด)\\s*(${SIZES})|(สี)\\s*((?:${COLOURS})+)|(ห้อง)\\s*(${SIZES}|แอร์|พัดลม)|(ร้าน)\\s*(${SIZES}|${ORDINALS}|ออนไลน์|ใกล้บ้าน|ในห้าง|ข้างทาง)|(เครื่อง|ตัว)\\s*(${SIZES}|${ORDINALS}))$`, "u");
const ORDINAL = new RegExp(`^(?:${ORDINALS})$`, "u");
/** Whose it is, or how it went, does not say which one to take. */
const NOT_WHICH = /^(?:ที่(?!\s*(?:หนึ่ง|สอง|สาม|[0-9๐-๙]))|คน|ผม(?!สั้น|ยาว|หยิก|ตรง|ม้า)|ฉัน|หนู|เขา|เธอ|เพื่อน|แฟน|แม่|พ่อ|พี่|น้อง|ลูก|หลาน|ยาย|ป้า|ลุง)/u;
const TOLD = /กับ|และ|หรือ|แต่(?!ง|ละ)|[,/+&]|ได้ผล|เวิร์[กค]|พัง|สำเร็จ|ล้มเหลว|ลอง/u;
/** People, parts of the body, times and medicines are described side by side, not chosen. */
const NOT_THINGS = /^(?:คน|ลูกค้า|ผู้|เด็ก|เพื่อน|พ่อ|แม่(?!พิมพ์)|พี่|น้อง|ลูก(?!ชิ้น|อม|บอล|ประคบ)|แฟน|สามี|ภรรยา|นัก|ช่าง|หมอ(?!น)|ครู|พนักงาน|หัวหน้า|ชาย|หญิง|ผิว|กล้าม|แขน|ขา(?!ตั้ง)|หน้า(?:ร้อน|หนาว|ฝน|มัน|แห้ง)|วัน|วัย|ช่วง|เช้า|เที่ยง|บ่าย|เย็น|กลาง(?:วัน|คืน)|คืน|เดือน|ปี|ฤดู|ยา(?![งวยนม]|สี|สระ))/u;
/** Alone, a shared one of these says nothing: "เครื่องดื่ม" and "เครื่องสำอาง", "ค่าน้ำ" and "ค่าไฟ". */
const TOO_WIDE = /^(?:เครื่อง|ของ|ห้อง|ร้าน|โรง|การ|ความ|ที่|น้ำ|งาน|ค่า|ยอด|เงิน|ราคา|บัตร|สี|ขนาด|ตัว)/u;
const SUITS = /^(?:ไม่)?เหมาะ(?:สม)?(?:กับ|สำหรับ|แก่)?\s*/u;
const COMPARES = ["กว่า", "เด่น", "เน้น", "ถนัด"];
/** The same thing at two moments, a cause with its result, a condition, or one thing already pointed at. */
const NO_CHOICE = /ก่อน|หลัง|เดิม|เก่า|ใหม่|เคย|อดีต|ปัจจุบัน|เดี๋ยว|วันนี้|ตอนนี้|ตอนแรก|ที่แล้ว|ทำให้|เพราะ|นี้|นั้น|เรา(?!ะ)|ไหน|ไหม|อะไร|ใคร|[?？]|^(?:ถ้า|หาก|เมื่อ|พอ|จึง|เลย|แล้ว|ดังนั้น|สุดท้าย|ผล|ไม่|อย่า(?!ง)|ห้าม|ต้อง|ควร|จะ|อยาก|อีก|ทั้ง|ทุก|บาง|คือ|เป็น|มี|ยัง|ก็)|\b(?:before|after|old|new|then|now)\b/iu;
/** "ส่วนลด" and "ส่วนใหญ่" do not open the other side. */
const NO_OTHER_SIDE = /^ส่วน(?:ใหญ่|มาก|น้อย|ลด|ผสม|ประกอบ|เกิน|บุคคล|กลาง|แบ่ง|รวม|ตัว(?!เล็ก|ใหญ่|ถูก|แพง|บาง|หนา))/u;
/** "ร้านแรก ขาย 120 บาท" and "แพ็กเล็ก เดือนละ 99 บาท" are about the shop and the pack. */
const PRICED = /\s*(?:(?:ขาย|ราคา|เริ่มต้น|เริ่ม|เพียง|แค่|อยู่|ค่าตัว)(?:ที่)?|(?:วัน|คืน|เดือน|ปี|ชั่วโมง|ชิ้น|คน|ครั้ง)ละ)$/u;

/** "รุ่นเล็กใช้ได้" with "3 วัน" after it: the name runs on into what is said about it. */
const RUNS_ON = /(?:ได้|ละ|ใช้|จุ|หนัก|ยาว|สูง|กว้าง|หนา|ลึก|นาน|อยู่|เหลือ|กิน|วิ่ง|ทน|ลด|เพิ่ม|มี|แถม|รับ|ผ่อน|เก็บ|ขาย|ราคา|แค่|เพียง|ถึง|ประมาณ|เกือบ|ราว|กว่า|เกิน|รอ|ใส่|ทำ|เป็น|คือ|ให้|ต้อง|ไม่)$/u;

/** Where both names go on with the same words, those words are not part of either name. */
function withoutSharedEnding(names: [string, string]): [string, string] {
  const starts = names.map((name) => new Set(wordsOf(name).map(({ index }) => name.length - index)));
  const [a, b] = names;
  let same = 0;
  for (let i = 1; i < Math.min(a.length, b.length) && a.at(-i) === b.at(-i); i++) {
    if (starts.every((offsets) => offsets.has(i))) same = i;
  }
  return same ? [a.slice(0, -same).trimEnd(), b.slice(0, -same).trimEnd()] : names;
}

/** The same kind of thing with another word after it: "ขาตั้งแบบพับได้" and "แบบปรับสูง". */
function isOneOfTwo(names: readonly [string, string], isWeighed: boolean): boolean {
  return [PICKED, SIZED].some((pattern) => {
    const [a, b] = names.map((name) => {
      const [, thing = "", ...rest] = pattern.exec(name) ?? [];
      const [kind, which] = rest.filter(Boolean);
      return { thing: thing.trim(), kind: kind?.replace("แพ็ค", "แพ็ก").replace("ไซส์", "ไซซ์"), which: which ?? "" };
    });
    if (!a.kind || a.kind !== b.kind || (a.thing && b.thing && a.thing !== b.thing)) return false;
    // "รอบแรก" and "รอบสอง" of one story: only a price or a reason to take it makes two of them a choice.
    return ![a, b].some(({ which }) => NOT_WHICH.test(which) || (!isWeighed && ORDINAL.test(which)));
  });
}

/** "แก้วฝาปิด" and "แก้วหูจับ" are both a "แก้ว". */
function hasSharedHead(a: string, b: string): boolean {
  let same = 0;
  while (same < Math.min(a.length, b.length) && a[same] === b[same]) same++;
  const [ofA, ofB] = [a, b].map((name) => new Set(wordsOf(name).map(({ index }) => index)));
  const wide = TOO_WIDE.exec(a)?.[0].length ?? 0;
  for (let at = same; at >= 3 && at > wide; at--) {
    if (wide ? ofA.has(at) && ofB.has(at) : ofA.has(at) || ofB.has(at)) return true;
  }
  return false;
}

/** Without a word for their kind, two things are only a choice when both are weighed in the same way. */
function isWeighedPair(names: readonly [string, string], left: ComparedSide, right: ComparedSide): boolean {
  if (names.every((name) => TOO_WIDE.test(name)) && !hasSharedHead(...names)) return false;
  const [forA, forB] = [left, right].map(({ reason }) => SUITS.test(reason) ? reason.replace(SUITS, "") : "");
  // "คนขับรถ" and "คนทำงาน", "มือใหม่" and "มือโปร": for the same sort of need.
  if (forA && forB) return hasSharedHead(...names) || wordsOf(forA)[0]?.segment === wordsOf(forB)[0]?.segment;
  return COMPARES.some((word) => left.reason.includes(word) && right.reason.includes(word))
    && (hasSharedHead(...names) || names.every((name) => /^[A-Za-z]/u.test(name)));
}

/**
 * The title over a comparison: both sides as a question, "ขาตั้งแบบพับได้" over "หรือแบบปรับสูง?",
 * so it does not give one of the answers away. Null when it is not clear that people choose between the two, or
 * when a name is too long for its line.
 */
export function pairQuestion(left: ComparedSide, right: ComparedSide): Required<OpeningTitle> | null {
  if (!left.reason || !right.reason || NO_OTHER_SIDE.test(right.text) || !/[\u0E00-\u0E7F]/u.test(left.text + right.text)) return null;
  const counted = [left, right].map(({ reason }) => /^[0-9๐-๙]/u.test(reason));
  const names: [string, string] = [left.name.trim(), right.name.trim()];
  const [first, second] = (counted.every(Boolean) ? withoutSharedEnding(names) : names).map((name, side) => {
    let named = name;
    if (counted[side]) while (PRICED.test(named)) named = named.replace(PRICED, "");
    return named;
  });
  if ([first, second].some((name, side) => counted[side] && RUNS_ON.test(name))) return null;
  if ([first, second].some((name) => NOT_THINGS.test(name) || TOLD.test(name))) return null;
  const isWeighed = [left, right].every(({ reason }) => /เหมาะ|กว่า|บาท/u.test(reason));
  if (!isOneOfTwo([first, second], isWeighed) && !isWeighedPair([first, second], left, right)) return null;
  // "แก้ว 1" + "ลิตร เหมาะกับบ้าน" and "แก้ว" + "500 มล. เหมาะกับบ้าน": the size was cut off the name.
  if ([left, right].some(({ name, reason }) => (/(?<![A-Za-z]\s*)[0-9๐-๙]$/u.test(name) || /^[0-9๐-๙]/u.test(reason)) && /\s\D{4}/u.test(reason))) return null;
  const [a, b] = [first, second].map((name) => name.replace(/\s/gu, "").toLowerCase());
  if (units(first) < 2 || units(second) < 2 || a.includes(b) || b.includes(a)) return null;
  // A name in several parts is only sure to be a name when the parts are a model or a size.
  if ([first, second].some((name) => NO_CHOICE.test(name) || !/^\S+(?:\s+[A-Za-z0-9๐-๙][^\s]*)*$|^\S{1,4}\s+\S+$/u.test(name))) return null;
  const key = `หรือ${/^[A-Za-z0-9๐-๙]/u.test(second) ? " " : ""}${second}?`;
  return units(first) > MAX_LEAD || units(key) > MAX_KEY ? null : { text: `${first} ${key}`, lead: first };
}
