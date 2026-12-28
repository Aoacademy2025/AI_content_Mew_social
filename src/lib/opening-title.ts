// The automatic opening title: one complete thought taken from the start of the script,
// short enough to be read at a glance on a phone. It only ever picks words that are there.
import { baseGraphemeCount } from "./card-line-budget";
import { hasMainClause, INTRODUCES, mainClauseOf, phraseBreaks, startsClause, TELLS, UNKNOWN_BREAK } from "./phrase-breaks";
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

/** A longer thought is shortened, but only where what is left surely says the same. */
const MAX_THOUGHT = 36;
/** Without such a place all of it still fits: a small line and two large ones. */
const MAX_WHOLE_THOUGHT = 50;
/** Latin letters are narrower. */
const MAX_LATIN_THOUGHT = 60;
/** A saved title keeps this many characters. */
const MAX_CHARS = 64;
/** A thought up to here is stronger as one large line than divided in two. */
const ONE_LINE = 12;
const MAX_LEAD = 24;
const MAX_KEY = 18;
const MAX_WHOLE_KEY = 22;
/** The key words on two lines. */
const MAX_TWO_LINE_KEY = 36;

const units = (text: string) => baseGraphemeCount(text);
const HAS_THAI = /[\u0E00-\u0E7F]/u;

// A caption or a character budget can end immediately after a connector.
// Match whole tokens so words like "ทะเล" and "ตั้งแต่" are never trimmed by suffix.
const CONNECTOR = /^(?:และ|หรือ|แต่|เพราะ|เพราะว่า|เพื่อ|เพื่อให้|ซึ่ง|โดย|ถ้า|ว่า|กับ|ของ|ที่|ใน|จาก|เมื่อ|จึง|เช่น|and|or|but|because)$/iu;
const REQUIRES_COMPLEMENT = /^(?:ทุก|ไม่|ไม่ได้|ไม่ใช่|จะ|กำลัง|ต้อง|ควร|ยัง|ให้|รับ|คือ|เป็น|แค่|เพียง|สำหรับ|อย่า|อย่าเพิ่ง|เพิ่ง|ละ|วันละ)$/u;
const COMBINING_OR_REPEAT = /^[\u0E31\u0E33-\u0E3A\u0E47-\u0E4E\u0E46]/u;

/** Words that belong to the line they introduce: a good place to start the key line. */
const LINE_START = /^(?:ที่|ใน|ของ|จาก|ผู้|แบบ|เพื่อ|เพื่อให้|ให้|กับ|ไม่(?!ได้).*|ทุก|ตั้งแต่|ตอน|ก่อน|หลัง|เมื่อ|ถ้า|เพราะ|แต่|และ|หรือ|ยัง|กำลัง|ต้อง|ทำไม|บน|ใต้|สำหรับ|ด้วย|โดย|คือ)$/u;

/** A sentence is over after these. */
const SAID = /(?:ครับ|ค่ะ|คะ|ไหม|มั้ย|หรือเปล่า|หรือยัง)$/u;
/** What stands before these is complete without them: a reason, a turn, a time or a place. */
const STOPS_BEFORE = /^(?:เพราะ|ไม่(?:เคย)?(?:คิด|นึก)(?:ว่า|เลย|ฝัน)|เพิ่งรู้|จาก(?:เมื่อวาน|เมื่อก่อน|ปกติ|เดิม|ราคา(?:เดิม|เต็ม|ปกติ)|(?:ปี|เดือน|สัปดาห์)(?:ที่แล้ว|ก่อน))|(?:บริษัท|แบรนด์|ร้าน|เมือง|ประเทศ|แอป|เกม|หนัง|ทีม)ที่|แต่|ซึ่ง|โดยไม่|หลังจาก|ก่อนที่|ตั้งแต่|ทั้งที่|แม้|ถึงแม้|ท่ามกลาง|ตอน(?!นี้|นั้น)|เริ่ม(?:วันที่|วันนี้|พรุ่งนี้| ?[0-9๐-๙]{1,2} ?(?:[ก-ฮ]{3}|[ก-ฮ]{1,2}\.[ก-ฮ]\.))|หน้า(?:ร้าน|บ้าน|ปากซอย|โรงเรียน|สถานี|ตึก|ประตู|ตลาด|วัด|หมู่บ้าน|โรงงาน|ออฟฟิศ)|ใจกลาง|กลาง(?:เมือง|กรุง|ป่า|ทะเล)|ย่าน|ริม(?!ฝีปาก)|(?:because|but|so that|which|and (?:how|i|you|we|they|he|she|it|my|your|our))\s)/iu;
/** "พายุเข้าอ่าวไทยคืนนี้ | สิบจังหวัดเตรียมรับมือ", "ผมร่วงทุกครั้งที่สระผม | อย่าเพิ่งโทษแชมพู": the first one is told. */
const TOLD_WHEN = /(?:วันนี้|คืนนี้|เช้านี้|เย็นนี้|เมื่อวาน|เมื่อคืน)$/u;
const ABOUT_SOMEBODY = /^(?:คน|ใคร|ผู้|ลูกค้า|นัก)|ที่(?!สุด)/u;
const SAYS_NUMBER = /^(?:สอง|สาม|สี่|ห้า|หก|เจ็ด|แปด|เก้า|สิบ|ยี่สิบ|ร้อย|พัน|หมื่น|แสน|ล้าน)/u;
/** Somebody starts to speak about something else. */
const SPEAKS = /^(?:ผม|ดิฉัน|ฉัน|หมอ|ครู|เรา)(?:ขอ|ว่า|บอกว่า|จะ(?:มา|พา|บอก|เล่า|สอน|แนะนำ))/u;
/** "อย่าซื้อ | เพราะถูก": without the reason a "not" says something else. */
const TURNS_ROUND = /อย่า(?!ง)|ห้าม|ไม่(?:ใช่|ได้|ต้อง|เคย|ควร|มี|อยาก|จำเป็น)|\b(?:not|never|no|don't)\b/iu;
/** Only the first half of a sentence, or only who it is about. */
const HALF = /^(?:ถ้า|หาก|เมื่อ(?!คืน|วาน|เช้า|ก่อน)|ก่อน(?!อื่น)|หลัง(?!คา)|ตอน(?!นี้|ที่ ?[0-9๐-๙])|เวลา|ระหว่าง|ขณะ|เพราะ|แม้|ถึงแม้|พอ(?!ดี|ใจ|เพียง)|สมมติ|สมมุติ|นอกจาก|แทนที่|ทั้งที่|สำหรับ|(?:คน|ผู้|สิ่ง|เรื่อง|เหตุผล|วัน|อย่างหนึ่ง)ที่|(?:if|when|before|after|while|because)\s)|ไม่ใช่แค่|(?<!หรือ)ไม่ว่า|ยิ่ง(?!ใหญ่)|นอกจาก|ไม่เพียง|\bnot only\b/iu;
/** "แขกห้อง 302" is somebody, "ตั้งแต่ปี 2498" and "85,000 บาท" end what is said. */
const NAMES_ONE = /(?<!ตั้งแต่|ใน|เมื่อ|ตอน|จาก|ถึง|ที่)(?:ห้อง|ชั้น|รุ่น|เบอร์|ข้อ|ปี|อายุ|สาย|ประตู|แถว|วันที่|เลขที่|เดือน|บ้าน) ?[0-9๐-๙]+$/u;
const IN_YEAR = /(?:ปี|พ\.ศ\.|ค\.ศ\.) ?[0-9๐-๙]{4}$/u;
/** After the name of a thing: which one it is, or what it did. The name alone is a title too. */
const TELLS_MORE = /^(?:ที่(?!สุด)|ซึ่ง|ไม่(?:ได้|เคย)|เคย|จะ|ถูก|กำลัง)/u;
/** What it says about the phrase before it: that one is not a thought without it. */
const GOES_ON = /^(?:จะ|มัก|ต้อง|ไม่|คือ|เป็น|ยัง|กำลัง|ก็|ทำให้|ช่วยให้|อาจ|ถูก(?!ใจ)|ควร|จึง|เลย|กลายเป็น|ที่(?!สุด)|ใน|ภายใน|จนถึง|ซึ่ง|ของ(?!แถม|ขวัญ)|\S{2,8}(?:ที่สุด|กว่า(?!า))$|(?:is|are|was|were|will|can)\s)/iu;

/** Time, place, condition: these set up what the next phrase says. */
const SETS_UP = /^(?:หลัง|หลังจาก|ก่อน|เมื่อ|ตอนที่|ตั้งแต่|ระหว่าง|ถ้า|หาก|สมมติ|สมมติว่า|สมมุติ|สมมุติว่า|เพราะ|เวลาที่)$/u;
const SETS_SCENE = /^(?:ใน|ที่|จาก|บน|ใต้|ตอน|ช่วง|เช้า|สำหรับ)$/u;
const SETS_TIME = /^(?:(?:เช้า|เย็น|บ่าย|ค่ำ)?วันนี้|วันก่อน|วันหนึ่ง|เมื่อวาน|เมื่อคืน|เมื่อก่อน|คืนนี้|คืนนั้น|คืนหนึ่ง|เช้านี้|เย็นนี้|เที่ยงคืน|สัปดาห์นี้|เดือนนี้|ปีนี้|ทุกวัน|ทุกเช้า|ทุกคืน|(?:คืน|สัปดาห์|อาทิตย์|เดือน|ปี)(?:ที่แล้ว|ก่อน|หน้า|นั้น))/u;
const OPENER = /^(?:เคย)?(?:รู้|เคย|เชื่อ|ทราบ|จริง|เห็น|สงสัย|เป็น)(?:กัน)?(?:ไหม|มั้ย|หรือไม่|หรือเปล่า|หรือยัง)(?:ครับ|คะ|ค่ะ)?[?？]?$/u;
/** "รู้หรือไม่ว่าหมึกมีหัวใจ 3 ดวง": what follows is told, not asked. */
const ASKS_FIRST = /^(?:เคย)?(?:รู้|ทราบ|เชื่อ)(?:กัน)?(?:ไหม|มั้ย|หรือไม่|หรือเปล่า|หรือยัง)(?:ครับ|คะ)?ว่า/u;
const GREETING = /^(?:สวัสดี|หวัดดี|ฮัลโหล|hello\b|hi\b|hey\b)/iu;
const QUESTION = /^ทำไม|หรือ[^ ]+ดี$|(?:ไหม|มั้ย|ไหน|อะไร|ทำไม|ยังไง|อย่างไร|หรือเปล่า|หรือยัง|หรือไม่|เมื่อไหร่|เมื่อไร|เท่าไหร่|เท่าไร|ใคร)(?:ขึ้น|ดี|กัน|บ้าง|อยู่|แน่|ล่ะ|เนี่ย|นะ|ครับ|คะ|ค่ะ)*$|[?？]$/u;
/** The next phrase opens another thought, or only makes sense inside its own sentence. */
const MOVES_ON = /^(?:แต่|ทั้งที่|ทั้ง ?ๆ|ถึงแม้|แม้|แล้ว|ส่วน|และ|หรือ|ว่า|ซึ่ง|จน|จึง|ก็|แห่ง|ที่(?!สุด)|โดย|เพราะ|จากนั้น|ต่อมา|สุดท้าย|นอกจาก)/u;
/** An amount that ends a phrase: "20 บาท", "60%". Not part of a name ("iPhone 17") or an order ("ตอนที่ 3"). */
const ENDS_IN_AMOUNT = /(?<=[\u0E00-\u0E7F] ?)(?<!ที่ ?)[0-9๐-๙][0-9๐-๙,.:-]*(?: ?[^\s0-9๐-๙]{1,12})?$/u;
const PRICE = /^(?:ลด)?(?:เหลือ|เพียง|แค่|ราคา|เริ่มต้น|เหลือแค่|เหลือเพียง)(?!ไหน|นี้|นั้น)[^0-9๐-๙]{0,14}[0-9๐-๙]/u;
const PARTICLES = /^(?:ครับ|ค่ะ|คะ|นะ|จ้า|จ้ะ|เลย|ด้วย|กัน|แล้ว|ไหม|มั้ย|หรือยัง|หรือเปล่า|ล่ะ)+[!?！？]*$/u;

/** "ครูคะ": who is spoken to. What is said comes after it. */
const CALLED = /^(?:ครู|อาจารย์|พี่|แม่|พ่อ|หมอ|ป้า|ลุง|น้า|น้อง|ยาย|แอดมิน|คุณ[ก-๎]{0,8})(?:คะ|ครับ|ขา|จ๋า)$/u;
/** "…ประกาศงดเดินเรือ | วันที่ 14 มกราคม": a long first sentence says its news without the date. */
const ITS_DATE = /^(.*?[ก-๎])\s*(?:ใน|เมื่อ)?วัน(?:จันทร์|อังคาร|พุธ|พฤหัส(?:บดี)?|ศุกร์|เสาร์|อาทิตย์)?ที่\s*[0-9๐-๙]{1,2}\s*(?:มกรา|กุมภา|มีนา|เมษา|พฤษภา|มิถุนา|กรกฎา|สิงหา|กันยา|ตุลา|พฤศจิกา|ธันวา|[ก-ฮ]{1,2}\.[คพยม]\.)[ก-๎]*(?:\s*[0-9๐-๙]{4})?$/u;
/** "ชาวบ้านเล่าว่า | ทุกปีในคืนน้ำลด | จะได้ยินเสียงระฆัง": who tells it, when it happens, what happens. */
const RETOLD = /^[ก-๎]{2,24}?(?:เล่า|เชื่อ|พูด|ลือ)(?:กัน)?(?:มา|ต่อกันมา)?ว่า((?:ทุก|ใน|ตอน|เมื่อ|คืน|วัน)[ก-๎]{2,40}?)จะ(?=[ก-๎])/u;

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

/** "1.", "2)", "①": the first of several things, so what stands before it is over. A bare 1 only counts with a 2 after it. */
const LIST_MARK = /(?:^|\s+)(?=(?:[0-9๐-๙]{1,2}[.)](?![0-9๐-๙])|[①-⑳]|[0-9]\uFE0F?\u20E3)\s*[^\s0-9๐-๙])/u;
const BARE_LIST_MARK = /(?<!ที่|ข้อ|ขั้น|ตอน|บท|ชั้น|วัน|step|day|part|ep)\s+(?=[1๑] [^\s0-9๐-๙](?!.*(?:^|\s)[1๑] ).* [2๒] [^\s0-9๐-๙])/iu;
const LEADING_MARK = /^(?:[0-9๐-๙]{1,2}[.)](?![0-9๐-๙])|[①-⑳]|[0-9]\uFE0F?\u20E3)\s*/u;

/** "Gemini 3 Pro. It reads": a short word ends a sentence too, a short form does not. */
const SHORT_FORMS = "etc|min|max|vs|mr|mrs|ms|dr|st|no|inc|ltd|co|jr|sr|vol|fig|dept|est|approx|jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec|mon|tue|wed|thu|fri|sat|sun"
  .split("|").flatMap((word) => [word, word[0].toUpperCase() + word.slice(1), word.toUpperCase()]).join("|");
const SENTENCE_END = new RegExp(String.raw`(?<=[!?！？…。])(?![!?！？…。])\s*|(?<=[\p{L}\p{M}]{4}\.)\s+|(?<=\s(?!(?:${SHORT_FORMS})\.)[A-Za-z]{2,3}\.|[A-Z]\w* [0-9]{1,4}\.)\s+(?=[A-Z])`, "u");
const FULL_STOP = new RegExp(String.raw`(?<=[\p{L}\p{M}]{4}|[a-z]{3}|\s(?!(?:${SHORT_FORMS})\.)[A-Za-z]{2,3}|[A-Z]\w* [0-9]{1,4})\.$|[…,;:]+$`, "u");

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
  // One endless word is no part of the sentence before it.
  if (Array.from(next).length > MAX_UNBROKEN + 8 && !HAS_THAI.test(next)) return false;
  return /[\p{Script=Latin}0-9๐-๙]$/u.test(before)
    || PARTED_BY_SPACES.test(next)
    || /^[\p{Script=Latin}0-9๐-๙฿$@+-]/u.test(next)
    || next.startsWith("ๆ")
    || (before.endsWith("ๆ") && (units(before) < 6 || /(?:ข้าง|หลาย|ต่าง|อื่น|เพื่อน|เด็ก|พี่|น้อง) ?ๆ$/u.test(before)))
    || PARTICLES.test(next)
    || (/ปี$/u.test(before) && /^[พค]\.ศ\./u.test(next))
    || hangs(before);
}

/**
 * "Put one link in your bio, show your price": the number of words before each comma that ends what is said. A comma in
 * a list ("red, green, and blue") or after half a sentence ("If you sell online, …") does not.
 */
function clausesOf(sentence: string): Set<number> {
  const clauses = sentence.split(/(?<=[A-Za-z0-9'’],)\s+/u);
  const ends = new Set<number>();
  let said = 0;
  for (let i = 0; i < clauses.length - 1; i++) {
    const words = clauses[i].trim().split(/\s+/u);
    said += words.length;
    if (words.length >= 4 && clauses[i + 1].trim().split(/\s+/u).length >= 3 && !HALF.test(clauses[i])
      && !/^(?:in|on|at|by|with|since|once|for|from|as)\s/iu.test(clauses[i]) && !/^(?:and|or|which|who|where|then)\s/iu.test(clauses[i + 1])) ends.add(said);
  }
  return ends;
}

function phrasesOf(source: string): Phrase[] {
  const phrases: Phrase[] = [];
  const lines = openingOf(source).replace(/[\u200B\u2060\uFEFF]/gu, "").split(/[\r\n]+/u);
  for (const line of lines) {
    const sentences = line.replace(/[#*_`>]+/gu, " ").replace(/\s+/gu, " ").trim()
      .split(SENTENCE_END)
      .flatMap((sentence) => sentence.split(LIST_MARK)).flatMap((sentence) => sentence.split(BARE_LIST_MARK))
      .map((sentence) => sentence.replace(LEADING_MARK, ""));
    for (const sentence of sentences) {
      const parts: string[] = [];
      const pauses = HAS_THAI.test(sentence) ? null : clausesOf(sentence);
      let said = 0;
      for (const token of sentence.split(/(?<=[A-Za-z0-9'’][,:])\s+|\s*(?:(?<![A-Za-z0-9'’])[,:]|[，;；•·–—])(?=\s|$)\s*|\s*(?![©®™])\p{Extended_Pictographic}[\p{Extended_Pictographic}\p{Emoji_Modifier}\uFE0F\u200D]*\s*|\s+-\s+|\s+/u)) {
        if (!token) continue;
        const before = parts.at(-1);
        const isPause = pauses?.has(said);
        said += token.split(" ").length;
        if (before !== undefined && !isPause && belongTogether(before, token)) parts[parts.length - 1] = before + " " + token;
        else parts.push(token);
      }
      parts.forEach((part, i) => {
        const text = part.replace(FULL_STOP, "");
        if (/[\p{L}\p{N}]/u.test(text)) phrases.push({ text, units: units(text), closes: i === parts.length - 1 });
      });
    }
  }
  return phrases;
}

const isWhole = (text: string, max: number) => units(text) <= max && Array.from(text).length <= MAX_CHARS;
const DIGITS = /[0-9๐-๙]/u;
const STARTS_AMOUNT = /^[฿$]?[0-9๐-๙]/u;

/** Where `text` can stop and still say what it said. "" when it is too long and there is no such place. */
function completeThought(text: string, max: number, longest: number): string {
  const long = HAS_THAI.test(text) ? longest : Math.max(longest, MAX_LATIN_THOUGHT);
  if (isWhole(text, max)) return /(?:และ|หรือ|แต่|เพราะ|เพื่อ|ซึ่ง|ถ้า|เมื่อ)$/u.test(text) ? truncateAtWordBoundary(text, MAX_CHARS) : text;
  const sure: string[] = [];
  const afterNumber: string[] = [];
  let topic = "";
  let clause = "";
  for (const { index, cost } of phraseBreaks(text)) {
    const kept = text.slice(0, index).trimEnd().replace(/[,:]$/u, "");
    const rest = text.slice(index);
    if (cost === UNKNOWN_BREAK || units(kept) < 10 || !isWhole(kept, long)) continue;
    const isOver = cost <= 1 && SAID.test(kept);
    if (isOver) sure.push(kept);
    if (isOver || HALF.test(kept) || hangs(kept)) continue;
    if (HAS_THAI.test(kept) && !TELLS.test(kept)) {
      if (units(kept) >= 14 && units(kept) <= max && TELLS_MORE.test(rest)) topic ||= kept;
    } else if (cost > 1) continue;
    else if (SPEAKS.test(rest) || (STOPS_BEFORE.test(rest) && (!TURNS_ROUND.test(kept) || (/^แต่/u.test(rest) && !isWhole(text, long))) && !/(?:มา|รอ|นั่ง|นอน|ยืน|จอด|วาง)$/u.test(kept))) sure.push(kept);
    else if (units(kept) >= 14 && !ABOUT_SOMEBODY.test(kept) && TOLD_WHEN.test(kept) && (SAYS_NUMBER.test(rest) || startsClause(kept, rest))) sure.push(kept);
    else if (units(kept) >= 14 && /^อย่า(?!ง)/u.test(rest) && /ทุกครั้ง/u.test(kept)) sure.push(kept);
    else if (startsClause(kept, rest) && units(kept) >= 14 && units(kept) <= max && !ABOUT_SOMEBODY.test(kept) && !TURNS_ROUND.test(kept)) clause ||= kept;
    else if (kept.length < index && !GOES_ON.test(rest) && !STARTS_AMOUNT.test(rest) && (!NAMES_ONE.test(kept) || SETS_TIME.test(rest) || (IN_YEAR.test(kept) && !/ที่(?!สุด)/u.test(kept)))) afterNumber.push(kept);
  }
  const short = sure.filter((kept) => units(kept) <= max).at(-1);
  // The number is what such a line is about: it stays when it fits.
  const counted = afterNumber.find((kept) => kept.length > (short?.length ?? 0) && DIGITS.test(kept.slice(short?.length ?? 0)));
  if (counted && units(counted) <= max && !QUESTION.test(text.replace(ASKS_FIRST, ""))) return counted;
  if (isWhole(text, long)) return short && !DIGITS.test(text.slice(short.length)) ? short : text;
  return counted ?? short ?? sure.at(-1) ?? (topic || clause);
}

const AMOUNT_ONLY = /^[฿$]?[0-9๐-๙][0-9๐-๙,.:-]*(?: ?[^\s0-9๐-๙]{1,9})?$/u;
const ANSWERS = /^(?:จะ|ทำให้|ก็|ถึง(?:จะ|ได้)|ส่งฟรี|รับ(?:ฟรี|ทันที|เลย)|แถม)/u;

/** Divide one thought into a small lead and the key words, at a natural place only. */
function leadOf(text: string): string | undefined {
  const total = units(text);
  if (!HAS_THAI.test(text) && total <= 24) return "";
  // Where a thought turns is only known for Thai and English.
  if (OTHER_LETTERS.test(text)) return total <= MAX_KEY ? "" : undefined;
  let best: string | undefined;
  // A short thought is only divided where the two parts clearly differ in weight.
  let lowest = total <= ONE_LINE ? -3.5 : 12;
  const places = phraseBreaks(text);
  for (const { index, cost } of places) {
    if (cost === UNKNOWN_BREAK) continue;
    const lead = text.slice(0, index).trimEnd();
    const key = text.slice(index);
    const [a, b] = [units(lead), units(key)];
    if (a < 3 || b < 4 || a > MAX_LEAD + Math.min(6, (lead.match(/[A-Za-z]/gu)?.length ?? 0) / 4) || b > MAX_TWO_LINE_KEY) continue;
    const spaced = lead.length < index;
    const number = /^[0-9๐-๙]/u.test(key);
    if (number && (DIGITS.test(lead) || (a < 6 && /[0-9๐-๙][^0-9๐-๙]*\s[0-9๐-๙]/u.test(key)))) continue;
    if (number && b > 11 && /(?:อายุ|ปี|เวลา)$/u.test(lead)) continue;
    // "ถ้าไม่นอน 3 วัน | จะเกิดอะไรขึ้น", "สั่งครบ 300 | ส่งฟรี": the amount ends the half before it.
    if (number && places.some((place) => place.cost <= 2 && place.index > index && ANSWERS.test(text.slice(place.index)) && AMOUNT_ONLY.test(text.slice(index, place.index).trimEnd()))) continue;
    const opens = LINE_START.test(wordsOf(key)[0]?.segment ?? "");
    const natural = (spaced ? 3 : 0) + (number ? 5 : 0) + ((opens && (spaced || cost <= 1)) || (!spaced && !number && cost <= 1) ? 5 : 0) + (cost === 2 ? 3 : 0)
      + (INTRODUCES.test(lead) ? (opens ? 5 : a > 5 ? 3 : 0) : 0);
    // A long key goes on two lines: each of them is compared with the lead.
    const line = b > MAX_WHOLE_KEY ? b / 2 : b;
    const weight = Math.abs(a - line) * 0.4 + (a > line ? 1 : 0) + (b > MAX_WHOLE_KEY ? 2 : 0) + (natural ? -natural : 2)
      + (DIGITS.test(lead) && DIGITS.test(key) ? 3 : 0)
      // "โพสต์ | ทุกวันแต่ไม่มีคนทัก": there is a better place right after it.
      + (cost === 2 && places.some((place) => place.cost <= 1 && place.index > index && units(text.slice(index, place.index)) < 8) ? 4 : 0);
    if (weight < lowest) {
      best = lead;
      lowest = weight;
    }
  }
  // The number and what it counts are what people look for: they do not go in the small line,
  // unless all of it in large letters would be small too.
  if (best && total <= MAX_TWO_LINE_KEY && DIGITS.test(best) && !IN_YEAR.test(best) && !DIGITS.test(text.slice(best.length))) return "";
  return best ?? (total <= MAX_WHOLE_KEY ? "" : undefined);
}

/** A line of this many letters is still easy to read, so it is not broken at a place that is only a guess. */
const MAX_UNBROKEN = 32;

/** The key words on lines of about the same width, for when one line would be too small. */
export function keyLines(text: string, widthOf: (line: string) => number = units): string[] {
  const isOther = OTHER_LETTERS.test(text);
  const places = isOther
    ? wordsOf(text).slice(1).filter(({ index, segment }) => /^[\p{L}\p{N}]/u.test(segment) && !COMBINING_OR_REPEAT.test(segment)
      // 抜いて is one word: the letters after the sign are its ending.
      && !(/^\p{Script=Hiragana}/u.test(segment) && /\p{Script=Han}$/u.test(text.slice(0, index))))
      .map(({ index }) => ({ index, cost: /\s$/u.test(text.slice(0, index)) ? 0 : 2 }))
    : phraseBreaks(text).filter(({ cost }) => cost !== UNKNOWN_BREAK || units(text) > MAX_UNBROKEN);
  const penalty = [0, 2.4, 3.6, 0, 10];
  let lines = [text];
  let lowest = Infinity;
  for (const { index, cost } of places) {
    const [first, last] = [text.slice(0, index).trimEnd(), text.slice(index)];
    if (units(first) < 4 || units(last) < 3) continue;
    // "รัชดา | 19 ห้อง", "ราคา | 590 บาท": one short word is no line above its number.
    if (units(first) <= 5 && !/\s/u.test(first) && /^[0-9๐-๙]/u.test(last)) continue;
    const [a, b] = [widthOf(first), widthOf(last)];
    const weight = Math.abs(a - b) + (a > b ? 1.2 : 0) + penalty[cost];
    if (weight < lowest) {
      lines = [first, last];
      lowest = weight;
    }
  }
  return lines;
}

/** Broken at known places only. */
function linesOf(text: string): string[] {
  const lead = leadOf(text);
  const key = lead ? text.slice(lead.length).trim() : text;
  const places = phraseBreaks(key).filter(({ cost }) => cost !== UNKNOWN_BREAK);
  return units(key) > MAX_WHOLE_KEY && places.length ? keyLines(key) : [key];
}

function alone({ text: phrase }: Phrase): OpeningTitle {
  const text = completeThought(phrase, MAX_THOUGHT, MAX_WHOLE_THOUGHT);
  // Too long for one line and no place where it can surely be divided: no title is better than half a word on a line.
  const widest = HAS_THAI.test(text) ? MAX_UNBROKEN : MAX_UNBROKEN + 8;
  if (units(text) > widest && !OTHER_LETTERS.test(text) && Math.max(...linesOf(text).map(units)) > widest) return { text: "" };
  return { text, ...(text ? { lead: leadOf(text) } : {}) };
}

/** "ด่วน!", "เด้อ!": a call for attention that says nothing yet. */
const isCall = (text: string) => units(text) <= 3 || (text.endsWith("!") && units(text) <= 11 && !TELLS.test(text));

const ANNOUNCES = /[0-9๐-๙]+ ?(?:ข้อ|วิธี|อย่าง|เรื่อง|สิ่ง|ขั้น|ท่า|สัญญาณ|เคล็ดลับ|เหตุผล|นิสัย|เมนู|ที่|จุด|ตัว|แบบ|ทฤษฎี|ways|things|steps|reasons|tips|signs)(?![0-9๐-๙])/iu;
/** A time that only says when. Without a condition the rest says something else, without a time it does not. */
const WHEN = /^(?:ก่อน(?!อื่น)|หลัง(?!คา)|ตอน(?!นี้)|เมื่อ|เวลา|ระหว่าง|ขณะ)/u;
const CONDITION = /^(?:ถ้า|หาก|สมมติ|สมมุติ|เพราะ|แม้|ถึงแม้|ไม่ว่า|ยิ่ง|ไม่ใช่แค่|นอกจาก|พอ(?!ดี|ใจ|เพียง))/u;
const STARTS_VERB = new RegExp(`^(?:เตือน|ทรง|${TELLS.source})`, "u");
/** What is only said of a person or a company. */
const LIFE = /^(?:เกิด(?:เมื่อ|ปี|ที่|ใน|วันที่)|เสียชีวิต|ถูก|เคย|ก่อตั้ง|ค้นพบ|ประดิษฐ์|คว้า|เป็น(?:คน|ผู้|นัก|ลูก))/u;
/** One of several steps, or somebody and something named before. */
const NEEDS_MORE = /^(?:(?:ข้าง|ด้าน)(?:ใน|นอก|บน|ล่าง|หลัง)(?=มี|เป็น|พบ|เจอ)|ใน(?:นั้น|ตู้มี|กล่องมี)|หนึ่ง|สอง|สาม|สี่|ห้า|ข้อ|อันดับ|ขั้น|เบาะแส|อย่างแรก|อย่างที่|มัน|เขา|เธอ|นี่|นั่น|แบบนี้|แบบนั้น|คำตอบ|ปัญหา|สาเหตุ|เคล็ดลับ|วิธีนี้|เริ่มจาก|ลองดู|เช่น|อย่างเช่น|สิ(?=พา|ไป|กิน|มา)|(?:it|he|she|they|this|that|these|those|then|so|and|but|or)\b)|(?:คน|ตัว|อัน|ที่|แบบ)นั้น|จะได้(?=ไม่|มี)|^(?:คัน|ตัว|คน|อัน|ใบ)(?:หลัง|แรก|นี้)/iu;
/** What to press or whom to call is the end of a clip, not its opening. */
const CALLS_TO_ACT = /โทร|ทักมา|ทักแชท|ลิงก์|ลิงค์|ลิ้ง|แอดไลน์|คอมเมนต์|คอมเม้น|กดติดตาม|กดไลก์|กดแชร์|สนใจ|พร้อมส่ง|ขอบคุณ|จองคิว|@|\b(?:comment|follow|subscribe|click|dm)\b/iu;
/** "มาดูกันว่าทำยังไง" says that something comes, not what. */
const FILLER = /^(?:งั้น|เดี๋ยว|วันนี้)?(?:เรา|จะ|พา)*(?:มา|ไป)(?:ดู|ฟัง|หา|เริ่ม|ลอง|รู้จัก|ทำความรู้จัก|เรียนรู้)|^(?:ดู|ฟัง|อ่าน)(?:ให้|จน)จบ|^(?:ตามมา|เล่าให้ฟัง)/u;
const ONLY_WHEN = /^(?:(?:เริ่ม|ตั้งแต่|ถึง|จน|เวลา|เปิด|ปิด|(?:คืน|วัน|เช้า|เย็น|บ่าย|ค่ำ|พรุ่ง|เดือน|สัปดาห์)(?:นี้|หน้า)|วันที่|โมง|ทุ่ม|น\.|นาฬิกา|เป็นต้นไป)|[0-9๐-๙\s.:,-])+$/u;
/** About two sentences are an opening. A list may be announced a little later. */
const OPENING_UNITS = 90;
const LIST_UNITS = 130;

/** What is counted, by its first two letters: "10 ปี" and "ปี". */
const countedIn = (text: string) => Array.from(text.matchAll(/[0-9๐-๙][0-9๐-๙,.]* ?([^\s0-9๐-๙]{2})/gu), ([, unit]) => unit);

/** When the script opens with half a sentence or a long one: a whole short thought from its first two sentences. */
function laterThought(phrases: Phrase[]): OpeningTitle | null {
  let best: OpeningTitle | null = null;
  let highest = 0;
  let said = 0;
  for (let i = 0; i < phrases.length && said < LIST_UNITS; said += phrases[i].units, i++) {
    const [before, phrase, next] = [phrases[i - 1], phrases[i], phrases[i + 1]];
    let text = phrase.text;
    if (WHEN.test(text)) {
      const opens = mainClauseOf(text);
      if (opens < 0) continue;
      text = text.slice(opens);
      // "ตอนขับรถ | อย่าใช้มือถือ": never is not what it says.
      if (TURNS_ROUND.test(text.replace(/^อย่าลืม/u, ""))) continue;
    } else if (!i) continue;
    // "มารี คูรี | เกิดปี 1867": without the name nobody knows who.
    if (before && !before.closes && before.units <= 12 && !TELLS.test(before.text) && STARTS_VERB.test(text)) continue;
    // "เริ่มคืนนี้เวลา 22.00 น.": when, but not what.
    if (ONLY_WHEN.test(text) || FILLER.test(text) || HALF.test(text) || GOES_ON.test(text) || MOVES_ON.test(text) || NEEDS_MORE.test(text) || CALLS_TO_ACT.test(text) || hangs(text)) continue;
    const asks = QUESTION.test(text), announces = ANNOUNCES.test(text);
    if (before && !before.closes && !announces && CONDITION.test(before.text) && !hasMainClause(before.text)) continue;
    const title = alone({ ...phrase, text });
    if (units(title.text) < 10 || units(title.text) > MAX_THOUGHT) continue;
    // Its last words are only sure when nothing goes on from them.
    if (title.text === text && next && !phrase.closes && (GOES_ON.test(next.text) || /^(?:ว่า|จน|แห่ง|โดย)/u.test(next.text)) && !/^(?:ก็|เลย|จึง)/u.test(next.text)) continue;
    if (!announces && (said >= OPENING_UNITS || (!asks && !TELLS.test(title.text)))) continue;
    // The second number of a kind is only clear next to the first one.
    const counted = countedIn(title.text);
    if (!asks && !announces && phrases.slice(0, i).some((earlier) => countedIn(earlier.text).some((unit) => counted.includes(unit)))) continue;
    const value = (asks ? 3 : 0) + (announces ? 3 : 0) + (DIGITS.test(title.text) ? 1 : 0) + 2 - said / LIST_UNITS;
    if (value > highest) [best, highest] = [title, value];
  }
  return best;
}

const CHANGES = /^(?:(?:ปรับ)?(?:ลด|เพิ่ม|ขึ้น)(?:ลง|ขึ้น|ราคา|อีก|เป็น)|พุ่ง|ร่วง|ตก(?=เหลือ|ลง|ฮวบ))/u;
const TWO_SIDES = /^(\S.*?) (กับ\S.*?) (?:อันไหน|แบบไหน|อย่างไหน|อะไร|ต่างกัน|เลือก)/u;

/** A first sentence that is too long: what it is about, "ราคาทุเรียนหมอนทองหน้าสวน | เช้านี้ร่วงเหลือ…". A later sentence would leave that out. */
function beginningOf([first]: Phrase[]): OpeningTitle | null {
  if (!first || first.units <= MAX_WHOLE_THOUGHT || HALF.test(first.text) || WHEN.test(first.text) || CONDITION.test(first.text) || SETS_TIME.test(first.text) || !HAS_THAI.test(first.text)) return null;
  // "เช่าบ้านเดือนละ 12,000 | กับผ่อนบ้านเดือนละ 15,500 | อันไหนคุ้มกว่า": the two sides are the question.
  const [, one, other] = TWO_SIDES.exec(first.text) ?? [];
  if (one && units(one) <= MAX_LEAD && units(other) <= MAX_TWO_LINE_KEY && isWhole(one + " " + other, MAX_WHOLE_THOUGHT)) return { text: one + " " + other, lead: one };
  const about = phraseBreaks(first.text).find(({ index, cost }) => {
    const [kept, rest] = [first.text.slice(0, index).trimEnd(), first.text.slice(index)];
    // "ปล่อยน้ำเขื่อนเจ้าพระยา | เพิ่มเป็น 1,850": a new amount surely starts what is told of it.
    return (cost <= 2 || /^(?:เพิ่ม|ลด|ขึ้น|ลง)เป็น ?[0-9๐-๙]/u.test(rest)) && units(kept) >= 11 && units(kept) <= MAX_THOUGHT && !hangs(kept) && !ABOUT_SOMEBODY.test(kept)
      && (SETS_TIME.test(rest) || startsClause(kept, rest) || TELLS_MORE.test(rest) || CHANGES.test(rest));
  });
  return about ? alone({ ...first, text: first.text.slice(0, about.index).trimEnd() }) : null;
}

export function openingTitle(source: string): OpeningTitle {
  const phrases = phrasesOf(source).map((phrase, i) => {
    const news = i < 2 && phrase.units > MAX_THOUGHT ? ITS_DATE.exec(phrase.text)?.[1] : undefined;
    return news && units(news) >= 10 && !hangs(news) ? { ...phrase, text: news, units: units(news) } : phrase;
  });
  if (phrases.length > 1 && CALLED.test(phrases[0].text)) phrases.shift();
  const title = titleOf([...phrases]);
  const retold = phrases[0]?.text.startsWith(title.text) ? RETOLD.exec(phrases[0].text) : null;
  if (retold && title.text.length < retold[0].length) {
    const happens = alone({ ...phrases[0], text: phrases[0].text.slice(retold[0].length) });
    if (units(happens.text) >= 10) return happens;
  }
  if (title.text && !isCall(title.text)) return title;
  const other = beginningOf(phrases) ?? laterThought(phrases);
  if (other) return other;
  // "เมื่อปี พ.ศ. 2510 ชาวบ้านคนหนึ่ง…", and all of it is too long: the year stands over the picture by itself.
  // So does "14 กุมภาพันธ์ 2541".
  const year = /^(?:(?:เมื่อ|ใน)?ปี ?(?:[พค]\.ศ\. ?)?|(?:(?:เมื่อ)?วันที่ ?)?[0-9๐-๙]{1,2} [ก-ฮเ-ไ][\u0E00-\u0E7F]{3,10}(?:คม|ยน|พันธ์) ?(?:พ\.ศ\. ?)?)[0-9๐-๙]{4}(?=\s|$)/u.exec(phrases[0]?.text ?? "")?.[0];
  return year ? { text: year, lead: "" } : { text: "" };
}

function titleOf(phrases: Phrase[]): OpeningTitle {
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
    return { text, lead: units(text) <= MAX_TWO_LINE_KEY && DIGITS.test(first.text) && !DIGITS.test(key) ? "" : first.text };
  };

  const opener = OPENER.test(first.text);
  // "กรมอุตุฯ | เตือน 18 จังหวัด": who it is about alone says nothing.
  if (second && !first.closes && first.units <= 10 && !opener && !TELLS.test(first.text) && STARTS_VERB.test(second.text)) {
    const key = completeThought(second.text, MAX_WHOLE_KEY, MAX_TWO_LINE_KEY);
    return key ? pair(key) : { text: "" };
  }
  if (!second || (QUESTION.test(first.text) && !opener)) return alone(first);
  // "สตีฟ จ็อบส์ | ถูกไล่ออกจาก Apple": a name in two parts, and what happened. "มารี" only looks like it has a verb in it.
  const isName = (!TELLS.test(first.text) && !TELLS.test(second.text)) || (later[0] && LIFE.test(later[0].text) && [first, second].every((part) => part.units <= 8 && !/\s/u.test(part.text)));
  if (later[0] && !second.closes && isName && (GOES_ON.test(later[0].text) || STARTS_VERB.test(later[0].text))) {
    const name = first.text + " " + second.text;
    const key = completeThought(later[0].text, MAX_WHOLE_KEY, MAX_TWO_LINE_KEY);
    if (units(name) <= MAX_KEY && key && isWhole(name + " " + key, MAX_WHOLE_THOUGHT)) return { text: name + " " + key, lead: name };
  }

  // "ก่อนใช้ 3 ชั่วโมง | หลังใช้ 10 นาที", "ไม่ใช่ 50% | แต่เป็น 70%": one half says nothing, or something else.
  const isBoth = DIGITS.test(first.text) && DIGITS.test(second.text) && /^(?:แต่)?ก่อน(?!อื่น)/u.test(first.text) && /^หลัง(?!คา)/u.test(second.text);
  if (isBoth || (/^ไม่ใช่/u.test(first.text) && /^แต่(?!ละ|ง)/u.test(second.text))) {
    return first.units <= MAX_LEAD && second.units <= MAX_TWO_LINE_KEY && isWhole(first.text + " " + second.text, MAX_WHOLE_THOUGHT) ? { text: first.text + " " + second.text, lead: first.text } : { text: "" };
  }
  // "สมัคร Fitness รายปีวันนี้ | เหลือเดือนละ 799 บาท": the price is the news.
  if (!first.closes && first.units >= 10 && first.units <= MAX_LEAD && !DIGITS.test(first.text) && !HALF.test(first.text) && PRICE.test(second.text) && ENDS_IN_AMOUNT.test(second.text)
    && second.units <= MAX_WHOLE_KEY) return pair(second.text);

  const firstWord = wordsOf(first.text)[0]?.segment ?? "";
  const setsUp = opener
    || first.units <= 3
    || (first.text.endsWith("!") && first.units <= 11)
    || SETS_UP.test(firstWord)
    || ((SETS_SCENE.test(firstWord) || SETS_TIME.test(first.text)) && first.units <= 16);
  if (setsUp && first.units <= MAX_LEAD) {
    const key = completeThought(second.text, MAX_WHOLE_KEY, MAX_TWO_LINE_KEY);
    if (HALF.test(key) && !hasMainClause(key)) return { text: "" };
    if (units(key) >= 4 && isWhole(first.text + " " + key, MAX_LATIN_THOUGHT)) return pair(key);
    // Half a sentence, or only "last night", is no title.
    return opener ? alone(second) : HALF.test(first.text) || SETS_TIME.exec(first.text)?.[0] === first.text ? { text: "" } : alone(first);
  }
  if (first.closes) return alone(first);
  const isHalf = HALF.test(first.text) && !hasMainClause(first.text);
  if (GOES_ON.test(second.text) || isHalf) {
    const key = completeThought(second.text, MAX_WHOLE_KEY, MAX_TWO_LINE_KEY);
    const text = first.text + " " + key;
    if (!key || !isWhole(text, MAX_WHOLE_THOUGHT)) return isHalf ? { text: "" } : alone(first);
    return first.units <= MAX_LEAD ? pair(key) : { text, lead: leadOf(text) };
  }

  const asks = phrases.findIndex((phrase) => phrase.closes);
  if (asks > 0 && /[?？]$/u.test(phrases[asks].text) && phrases[asks].units <= MAX_KEY) {
    const lead = phrases.slice(0, asks).map((phrase) => phrase.text).join(" ");
    if (units(lead) <= MAX_LEAD) return { text: lead + " " + phrases[asks].text, lead };
  }
  if (QUESTION.test(second.text) && !SAID.test(first.text) && first.units <= 20 && second.units <= MAX_TWO_LINE_KEY
    && isWhole(first.text + " " + second.text, MAX_WHOLE_THOUGHT)) return pair(second.text);

  // Several short phrases in a row are steps under a heading; the heading is the title.
  const steps = [second, ...later.slice(0, 2)];
  const heading = steps.length === 3 && steps.every((phrase) => phrase.units <= 11 && !MOVES_ON.test(phrase.text));
  if (first.units <= 13 && second.units <= (ENDS_IN_AMOUNT.test(second.text) ? MAX_WHOLE_KEY : 15) && !heading && !MOVES_ON.test(second.text)) return pair(second.text);
  // "ครม. | เคาะแจกเงินเกษตรกรไร่ละ 1,000 บาท": a short name alone says nothing.
  if (first.units <= 10 && !TELLS.test(first.text) && !heading && !MOVES_ON.test(second.text) && !HALF.test(second.text)) {
    const key = completeThought(second.text, MAX_WHOLE_KEY, MAX_TWO_LINE_KEY);
    // "เมืองริมน้ำ | เรือสินค้าจากแดนไกล | จอดเทียบท่า": only who, not what happens.
    const says = hasMainClause(key) || ENDS_IN_AMOUNT.test(key) || (key === second.text && (second.closes || !later[0]));
    if (key && says && isWhole(first.text + " " + key, MAX_WHOLE_THOUGHT)) return pair(key);
    if (/^[\u0E00-\u0E7F.]{1,8}\.$/u.test(first.text)) return { text: "" };
  }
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
