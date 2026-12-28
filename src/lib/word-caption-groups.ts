import { AWAITS_NUMBER, NUMBER_FIRST, TURNED_WIDTH_OF_ONE, captionHolds, countsNothing } from "./caption-holds";
import { DEFAULT_CARD_SUBTITLE_SIZE, baseGraphemeCount, maxCardCharsFor } from "./card-line-budget";
import { isFirstLookText } from "./look";
import { phraseBreaks, type BreakCost } from "./phrase-breaks";
import { motionQuantities, opensShare } from "./thai-quantities";
import { mendWordEdges } from "./thai-word-pieces";

/** Shared by editor regrouping and pipeline captions. Offsets reference the
 * authoritative narration text; grouping never estimates a new word clock. */
export interface CaptionTimedWord {
  word: string;
  startChar: number;
  endChar: number;
  startMs: number;
  endMs: number;
}
const SENTENCE_BOUNDARY_RE = /[\n,.!?…ฯ;:，；：]/;
const THAI_BINDS_NEXT = new Set([
  "ไม่", "ได้", "จะ", "กำลัง", "ต้อง", "ควร", "อยาก", "ให้", "ใน", "จาก",
  "ของ", "กับ", "เพื่อ", "โดย", "เพราะ", "ถ้า", "เมื่อ", "คือ", "เป็น", "อย่าง", "ทุก",
  "ช่วง", "ซับ", "นำ", "งาน", "สำหรับ", "ใช้",
  // Thai nominalizing & compound-forming prefixes (parity with tts-timing cardCutBoundaries)
  "การ", "ความ", "เครื่อง", "ผู้", "นัก", "ชาว", "ช่าง", "ทำความ",
  // Prepositions, conjunctions, enumerators, and era/title prefixes that must not dangle
  "บน", "ใต้", "และ", "หรือ", "แต่", "พร้อม", "ถึง", "แห่ง", "ทาง", "ข้อ", "จุด",
  "ค.ศ", "พ.ศ", "จ.ศ", "ร.ศ", "ดร", "นพ", "พญ", "ผศ", "รศ",
]);
const THAI_BINDS_PREVIOUS = new Set([
  "เดียว", "แล้ว", "อยู่", "ไว้", "มาก", "ขึ้น", "ลง", "ก่อน", "หลัง", "ทันที", "เสมอ", "จริง", "ได้",
  "ครับ", "ค่ะ", "คะ", "นะ", "นะครับ", "นะคะ",
]);
const THAI_ABBREV_TOKEN_RE = /^(?:[ก-ฮ]{1,4}(?:\.[ก-ฮ]{1,3})*|มี\.ค|เม\.ย|มิ\.ย)\.?$/u;
/** Letters without a vowel that are a word all the same, so a full stop after them ends a sentence. */
const THAI_WORDS_OF_CONSONANTS = new Set("คน นม รถ ผม ลม ฝน จน บน ตก หก ผล ศพ มด นก สด หมด รส กด จบ ครบ พบ ลด ปวด ถนน ขนม ตลก ตลอด ผสม ปน ลง หลง สงบ ตรง กรด น".split(" "));
const THAI_ERA_OR_TITLE_PREFIX_RE = /^(?:ค\.?ศ|พ\.?ศ|จ\.?ศ|ร\.?ศ|ดร|นพ|พญ|ผศ|รศ)\.?$/u;
const THAI_NUMBER_UNITS = new Set([
  "ปี", "วัน", "เดือน", "ชั่วโมง", "นาที", "วินาที", "บาท", "ล้าน", "แสน", "หมื่น", "พัน", "ร้อย", "ข้อ", "ครั้ง", "ชิ้น", "กล่อง", "คน", "สี",
]);
const THAI_COUNT_RE = /^(?:หนึ่ง|สอง|สาม|สี่|ห้า|หก|เจ็ด|แปด|เก้า|สิบ)$/u;
const THAI_NUMERAL_RE = /^(?:[0-9๐-๙][0-9๐-๙,.]*|(?:หนึ่ง|สอง|สาม|สี่|ห้า|หก|เจ็ด|แปด|เก้า|เอ็ด|ยี่|สิบ|ร้อย|พัน|หมื่น|แสน|ล้าน)+)$/u;
// Words that lean on the next one: a count or a verb is not finished without it.
const THAI_QUANTIFIERS = new Set(["สัก", "ทุก", "หลาย", "บาง", "แต่ละ", "กี่", "ครึ่ง", "ตี", "ทั้ง", "อีก", "เกือบ", "ประมาณ", "แค่", "เพียง"]);
const THAI_LEADS_VERB = new Set(["ค่อย", "เคย", "ยัง", "อย่า", "ก็", "จึง", "ที่", "ซึ่ง", "ผ่าน"]);
/** The same for the current look, where more words are known to promise the next one. */
const LEANS_NEXT = new Set(["ตอน", "ลอง", "ไร้", "ปลอด", "สูตร", "โดน"]);
/** Written against the word they describe (ค่าโดยสารใหม่, บ้านเก่า). */
const DESCRIBES_PREVIOUS = new Set(["ใหม่", "เก่า", "สุดท้าย", "ล่าสุด"]);
/** "31 มกราคม", "590 บาท": a whole amount, after which something new can start. */
const WHOLE_AMOUNT_RE = /[0-9๐-๙][^ก-๙]*[ก-๙.]{2,}$/u;
const ENGLISH_BINDS_NEXT_RE = /^(?:a|an|the|of|to|in|on|for|and|or|with|is|my|your)$/iu;
// Words that finish the one before them.
const THAI_CLOSES_PHRASE = new Set([
  "นี้", "นั้น", "นี่", "เอง", "กัน", "เลย", "ด้วย", "ไหม", "มั้ย", "อะไร", "ยังไง", "ไหน", "เท่าไหร่", "ว่า", "ล่ะ", "สิ", "หน่อย", "เดิม", "เดียวกัน", "กว่า", "หนึ่ง", "เกินไป", "แรก",
]);
const THAI_ENDS_THOUGHT = new Set(["แล้ว", "ทันที", "เสมอ", "ครับ", "ค่ะ", "คะ", "นะ", "นะครับ", "นะคะ", "ไว้"]);
const THAI_MOTION_VERBS = new Set(["กลับ", "เข้า", "ออก", "ขึ้น", "ลง", "เดิน", "วิ่ง", "พา", "นำ", "ส่ง", "หยิบ", "ยก", "เอา", "ลุก", "ทอด", "เกิน", "หาย"]);
const THAI_DIRECTIONS = new Set(["ไป", "มา", "ออก", "เข้า", "กลับ"]);
// A new part of the sentence starts here.
const THAI_CONNECTS_CLAUSE_RE = /^(?:แล้ว(?:ค่อย|ก็|จึง)|เพราะ|ถ้า|เมื่อ|แต่|และ|หรือ|เพื่อ|ซึ่ง|คือ|แปลว่า|หมายความว่า|แสดงว่า)/u;
const THAI_OPENS_PHRASE = new Set([
  "ที่", "ใน", "บน", "ใต้", "กับ", "จาก", "ถึง", "แบบ", "ให้", "โดย", "จน", "ก็", "จึง", "ส่วน", "ต้อง", "ตอน", "ตั้งแต่", "ทุก", "หลาย", "สัก", "ทั้ง", "อีก", "เข้า", "เป็น", "ของ", "สำหรับ", "ผ่าน", "ไป", "มา",
]);
const CUT_PLAIN = 2;
const CUT_MOTION = 5;
const CUT_BOUND = 8;
const CUT_INSIDE_VALUE = 24;

// Observed whole-token compounds, not substring substitutions. Keep the small
// lexical repairs shared with sentence cuts; never infer a new timed boundary.
const FIRST_CAPTION_PAIRS = new Map([
  ["ถ่าย", "รูป"], ["แผ่น", "กรอง"], ["หน้า", "ร้าน"], ["ขาย", "ดี"],
  ["ข้าง", "บน"], ["ลด", "ลง"], ["ซิ", "งก์"],
  ["ใบ", "เสร็จ"],
]);
const CAPTION_PAIRS = new Map([
  ...FIRST_CAPTION_PAIRS, ["พรุ่ง", "นี้"], ["วัน", "นี้"], ["ทุก", "วัน"], ["ต้น", "ตำรับ"],
  ["ไม่", "ได้"], ["พ่าย", "แพ้"],
]);
// Single dictionary words the segmenter returns as two tokens.
const CAPTION_WORDS = new Set((
  "ล้ม|เหลว ผิด|หวัง ผิด|พลาด ผิด|ปกติ พก|พา ต่อ|เนื่อง ต่อ|รอง ต่อ|เติม แข็ง|แรง เหนื่อย|ล้า ไข|มัน กล้าม|เนื้อ กำลัง|กาย เบา|หวาน เบา|หวิว "
  + "น้ำ|หนัก น้ำ|ร้อน น้ำ|เย็น น้ำ|แข็ง น้ำ|ท่วม น้ำ|ทิ้ง น้ำ|ดื่ม น้ำ|เปล่า น้ำ|หวาน น้ำ|พริก ไข่|เค็ม ไข่|ดาว ไข่|เจียว ไข่|ต้ม ไข่|แดง ไข่|ขาว ผล|ไม้ ผ้า|อ้อม ตู้|เย็น มือ|ถือ ผิว|หน้า กลาง|คืน กลาง|วัน เมื่อ|วาน เมื่อ|คืน เช้า|นี้ เย็น|นี้ คืน|นี้ สุด|สัปดาห์ "
  + "คำ|ตอบ คำ|สั่ง คำ|พูด คำ|แนะนำ บัตร|เครดิต เครื่อง|บิน สนาม|บิน ท่อง|เที่ยว เดิน|ทาง พัก|ผ่อน ติด|ตั้ง แลก|เปลี่ยน เปรียบ|เทียบ ตัดสิน|ใจ เร่ง|ด่วน ไฟ|ไหม้ คุ้ม|ค่า เจ้า|นาย ลูก|น้อง ยัง|ไง "
  + "ข้าง|ล่าง มือ|ใหม่ ข้าง|ใน ข้าง|นอก ข้าง|ทาง ข้าง|หน้า ข้าง|หลัง "
  + "ขา|ตั้ง ยอม|แพ้ ปวด|หลัง ทาง|เข้า ทาง|ออก ริม|น้ำ หน้า|จอ ยอด|ขาย ยอด|วิว คุณ|แม่ คุณ|พ่อ ห้อง|น้ำ ห้อง|นอน ห้อง|ครัว ลิ้น|มังกร พลู|ด่าง นัก|ประดิษฐ์ แกะ|กล่อง หมด|สต็อก หมด|สต๊อก เช็ก|สต็อก เช็ค|สต็อก กระจาย|ตัว รวม|ตัว ปรับ|ตัว ใช้|งาน มาก|ที่สุด รุ่น|หลาน รุ่น|ลูก รุ่น|พ่อ รุ่น|แม่ รุ่น|ใหม่ รุ่น|เก่า "
  + "กล้วย|ทอด ไก่|ทอด ไก่|ย่าง หมู|ทอด หมู|ย่าง หมู|ปิ้ง หมู|กรอบ ปลา|ทอด ปลา|เผา ข้าว|ผัด ข้าว|มัน ข้าว|เหนียว ข้าว|แกง ข้าว|ต้ม ส้ม|ตำ"
).split(" "));

/** Two neighbouring tokens that are really one dictionary word. */
export function isCaptionWordPair(left: string, right: string): boolean {
  if (isFirstLookText()) return FIRST_CAPTION_PAIRS.get(left) === right;
  return CAPTION_PAIRS.get(left) === right || CAPTION_WORDS.has(`${left}|${right}`);
}

// A quantity can cross whitespace, punctuation and several timed tokens.
// Block only interior cuts; preserve both source offsets and the word clock.
export function captionQuantityEdges(text: string): Set<number> {
  const edges = new Set<number>();
  if (isFirstLookText()) return edges;
  for (const match of motionQuantities(text)) {
    if (countsNothing(text, match)) continue;
    const start = match.index!;
    for (let i = 1; i < match[0].length; i++) edges.add(start + i);
  }
  return edges;
}

// Only join adjacent whole tokens. Do not consume the tail of เดินทาง or
// turn a space/pause written into the script into a compound.
export function bindsCaptionPair(text: string, edge: number, left: string, right: string) {
  if (isCaptionWordPair(left, right)) return true;
  if (!isFirstLookText()) {
    if (left === "ทุกวัน" && right === "นี้") return true;
    if (left === "สูตร" && right === "ต้น" && text.startsWith("ต้นตำรับ", edge)) return true;
    if (left === "สูตรต้น" && right === "ตำรับ") return true;
  }
  // Preserve the alternate locative readings: เนื้อในหม้อ and กระดาษด้านหน้า.
  // Bind the observed content noun before its predicate, or at a phrase end.
  const afterRight = text.slice(edge + right.length);
  if (left === "เนื้อ" && right === "ใน") return /^(?:ใช้|[\s,.!?…ฯ;:]|$)/u.test(afterRight);
  if (left === "กระดาษ" && right === "ด้าน") return !/^(?:หน้า|หลัง)/u.test(afterRight);
  // ICU consumes the final ก of เช็ก as the onset of กรอบ. Joining the two
  // supplied spans retains their measured endpoints (splitting รอบ would not).
  if (left === "เช็" && right === "กรอบ") return true;
  if (left === "คน" && /^(?:เดิน|เดินเท้า)$/.test(right) && text.slice(edge).startsWith("เดินเท้า")) return true;
  if ((left === "คนเดิน" || left === "เดิน" && text.slice(0, edge).endsWith("คนเดิน")) && right === "เท้า") return true;
  if (left === "ที" && right === "ละ" && text.slice(edge).startsWith("ละนิด")) return true;
  if ((left === "ทีละ" || left === "ละ" && text.slice(0, edge).endsWith("ทีละ")) && right === "นิด") return true;
  if (left === "บันทึก" && right === "ลง" && text.slice(edge).startsWith("ลงเครื่อง")) return true;
  if ((left === "บันทึกลง" || left === "ลง" && text.slice(0, edge).endsWith("บันทึกลง")) && right === "เครื่อง") return true;
  if (left === "ทิศ" && /^(เหนือ|ใต้|ตะวันออก|ตะวันตก)$/.test(right)) return true;
  if (left === "ใช้" && right === "เวลา") return true;
  if (left === "รอบ" && right === "ใช้" && text.slice(edge).startsWith("ใช้เวลา")) return true;
  if (left === "รอบใช้" && right === "เวลา") return true;
  if (left === "ของ" && right === "ทุก") return true;
  if ((left === "ทุก" && text.slice(0, edge).endsWith("ของทุก") || left === "ของทุก")
      && /^(ชิ้น|อย่าง|คน|อัน|ชนิด)$/.test(right)) return true;
  if (left === "สำหรับ" && right === "ผู้") return true;
  if ((left === "สำหรับผู้" || left === "ผู้" && text.slice(0, edge).endsWith("สำหรับผู้")) && right === "ที่") return true;
  if (left === "ทาง" && right === "เดิน")
    return !/(เดิน|ระหว่าง|กลาง)ทาง$/u.test(text.slice(Math.max(0, edge - 12), edge));
  return left === "เปลี่ยน" && right === "ทาง" && text.slice(0, edge).endsWith("แม่น้ำเปลี่ยน");
}

interface CaptionUnit {
  first: number; last: number; word: string; startChar: number; endChar: number; count: number;
  /** Starts with the number of a list, so nothing before it shares its card. */
  opensPoint?: boolean;
  /** The word such a unit ends with. */
  tail?: string;
}

const COUNTED_POINT_RE = /^(?:จุด|ข้อ|อย่าง|เรื่อง|วิธี|ขั้นตอน|สิ่ง)$/u;

/** One syllable. Two of them side by side are more often one word (เด็ด|ขาด, ลา|งาน) than two phrases. */
const SYLLABLE_RE = /^[เแโใไ]?(?:ห[งญนมยรลว]|อย|[กขคตปผพจซทศส]ร|[กขคปผพ]ล|[กขค]ว|[ก-ฮ])[ัิ-ู็-๋]*[ยวอ]?[ะาำ]?[่-๋]?(?:[ก-ฮ](?:[ิุ]?์)?)?(?:[ก-ฮ]์)?$/u;
/** A telephone number, a share, a full date or a time is complete: what follows after a space is something new. */
const COMPLETE_VALUE_RE = /(?:(?<![0-9])0[0-9]{1,2}[- ]?[0-9]{3}[- ]?[0-9]{3,4}|[0-9๐-๙]%|(?:คม|ยน|พันธ์|[ก-ฮ]\.)[^\S\r\n]*(?:พ\.ศ\.[^\S\r\n]*)?[0-9๐-๙]{4}|(?:ปี|ศ\.)[^\S\r\n]*[0-9๐-๙]{4}|[0-9๐-๙]{1,2}[.:][0-9๐-๙]{2}[^\S\r\n]*น\.)[^\S\r\n]+$/u;
const GOES_WITH_VALUE_RE = /^(?:ต่อ|ของ|นี้|ถึง|ได้|แล้ว|เลย|อยู่|ขึ้นไป|เท่านั้น|ทันที|ใน|ที่|เป็นต้นไป|ครับ|ค่ะ|คะ|นะ|จ้า|น\.|ๆ)/u;
/** "500 บาท | อยู่ในตะกร้า": where it is. */
const PLACED_RE = /^อยู่(?:ใน|ที่|บน|ตรง|ข้าง|หน้า|หลัง|ใต้|ริม|แถว|ใกล้)/u;

/** "ชื่อร้าน…", "ชื่อเพจ…": the name is told now. */
const TELLS_NAME_RE = /^ชื่อ(?:ร้าน|เพจ|ช่อง|แบรนด์|ไลน์|บริษัท|เฟส|เฟซ|ไอจี|บัญชี)/u;
/** "สามคน | วันนี้ผม…": time words that start telling something new. */
const TIME_OPENS_RE = /^(?:วันนี้|ตอนนี้|ตอนนั้น|เดี๋ยวนี้|ทุกวันนี้|ปีนี้|เดือนนี้)/u;
const PLACE_NAME_RE = /^(?:จังหวัด|อำเภอ|ตำบล|ประเทศ|เกาะ)[ก-๎]{2,}$/u;
/** "คู่เดียว", "ตัวเดียว" say how many of the word before. */
const ONLY_ONE_RE = /^(?:คู่|ตัว|คน|ครั้ง|ชิ้น|อัน|เล่ม|ใบ|ลูก|แก้ว|จาน|คำ|ห้อง|หลัง|เครื่อง|ข้อ|อย่าง|เรื่อง|แผ่น|ขวด)เดียว/u;
/** "อาทิตย์ที่สี่ | เสื้อ…", "บรรทัดแรก | ดู…": which one it is, then what it says. */
const WHICH_ONE_RE = /(?:^|\s)[ก-๎]{2,12}(?:ที่(?:หนึ่ง|สอง|สาม|สี่|ห้า|หก|เจ็ด|แปด|เก้า|สิบ)|แรก|สุดท้าย)$/u;
/** "ราคาเท่าไหร่ | …", "คุณเป็นใคร | …": the question is asked. */
const ASKED_RE = /(?:เท่าไหร่|เท่าไร|ยังไง|อย่างไร|(?:เป็น|คือ|ของ|กับ)ใคร)$/u;
const GOES_WITH_ASKED_RE = /^(?:ก็|ดี|บ้าง|กัน|ถึง|ให้|กับ|ต่อ|ของ|แน่|นะ|ครับ|ค่ะ|คะ|จ้า|ๆ)/u;
/** "10 นาที | ไม่เสียสักบาท", but "3 วันไม่พอ". */
const DENIES_RE = /^ไม่(?!พอ|ถึง|เกิน|แพง|มาก|ขาด|รวม|ครบ|ได้)[ก-ฮเ-ไ]/u;
/** "แล้ว…" before a verb: and then. */
const AND_THEN_RE = /^แล้ว(?!(?:ครับ|ค่ะ|คะ|นะ|จ้า|จ้ะ|ล่ะ|หรือ|ยัง|ว่า|แต่|เลย|กัน|แต่ง|ที่|ใน|จริง|มัน|แค่|เพียง|ด้วย|ทั้ง|ๆ))[ก-ฮเ-ไ]/u;
/** The same, unless something is done with it (ไปมาแล้ว, เดือนที่แล้ว) or a time follows. */
const goesOn = (before: string, after: string) => AND_THEN_RE.test(after) && !/(?:ที่|มา|ไป|เสร็จ|หมด|ครบ|เรียบร้อย|พร้อม)$/u.test(before)
  && !/^แล้ว(?:ตอน|วัน|เมื่อ|เช้า|เย็น|คืน|ปี|เดือน)/u.test(after);
const goesOnAfterThen = (before: string, after: string) => before.endsWith("แล้ว") && goesOn(before.slice(0, -"แล้ว".length), "แล้ว" + after);
/** "เหลือแต่สีส้ม", "เหลือแค่ครึ่ง". */
const ONLY_LEFT_RE = /^(?:แต่|แค่|เพียง)/u;
/** "…เลย | สุดท้ายแม่…": how it ended. */
const FINALLY_RE = /^สุดท้าย(?=[ก-ฮเ-ไ])/u;
/** "ก่อนสี่ทุ่ม", "ก่อนสิ้นเดือน": before when. */
const WHEN_RE = /^(?:[0-9๐-๙]|(?:หนึ่ง|สอง|สาม|สี่|ห้า|หก|เจ็ด|แปด|เก้า|สิบ)(?:เอ็ด|สอง)?(?:ทุ่ม|โมง)|เที่ยง|บ่าย|ตี|สิ้น|วัน|นอน|เช้า|ค่ำ|มืด)/u;
/** "ครับ", "นะคะ": the sentence is over. */
const POLITE_END_RE = /(?:ครับ|ค่ะ|คะ|จ้า|จ้ะ)[^\S\r\n]*$/u;

/** How well a card can end before `at`, as far as the words around it tell. Undefined: it never should. */
function knownBreaks(text: string): (at: number) => BreakCost | undefined {
  const known = new Map(phraseBreaks(text).map(({ index, cost }) => [index, cost]));
  return (at) => {
    const before = text.slice(Math.max(0, at - 32), at), after = text.slice(at, at + 12);
    if (COMPLETE_VALUE_RE.test(before) && /^[ก-ฮเ-ไ"“(]/u.test(after) && !GOES_WITH_VALUE_RE.test(after)) return 0;
    if (POLITE_END_RE.test(before) && /^[ก-ฮเ-ไ"“(]/u.test(after) && !/^(?:ครับ|ค่ะ|คะ|จ้า|จ้ะ|นะ|เลย|ๆ)/u.test(after)) return 0;
    if (TELLS_NAME_RE.test(after)) return 0;
    if (/เหลือ$/u.test(before) && ONLY_LEFT_RE.test(after)) return undefined;
    // "ไปซื้อบุหรี่ | แล้วไม่กลับมา", not "…แล้ว | ไม่กลับมา".
    if (goesOnAfterThen(before, after)) return 4;
    if (/(?:เลย|แล้ว|นะ|บาท)$/u.test(before) && (FINALLY_RE.test(after) || TIME_OPENS_RE.test(after))) return 0;
    if (/^[ก-ฮเ-ไ]/u.test(after) && (WHICH_ONE_RE.test(before) && !/^(?:ที่|ของ|ใน|นี้|นั้น|เลย|คือ|เท่านั้น|กับ|จาก)/u.test(after)
      || ASKED_RE.test(before) && !GOES_WITH_ASKED_RE.test(after) || WHOLE_AMOUNT_RE.test(before) && DENIES_RE.test(after) || goesOn(before, after))) return 1;
    if (/(?:ครั้ง|คน|ตัว|วัน|คำ|ที่|อัน|ใบ|ชิ้น)เดียว$|เด็ดขาด$/u.test(before) && /^[ก-ฮเ-ไ]/u.test(after) && !GOES_WITH_VALUE_RE.test(after)) return 1;
    if (PLACED_RE.test(after) && WHOLE_AMOUNT_RE.test(before.trimEnd())) return 0;
    // "ไม่ต่ำกว่า 30 | บรรทัดที่สอง…".
    if (/[0-9๐-๙]\s+$/u.test(before) && /^[ก-๎]{2,9}ที่(?:\s*[0-9๐-๙]|หนึ่ง|สอง|สาม|สี่|ห้า|หก)/u.test(after + text.slice(at + 12, at + 20))) return 0;
    return known.get(at);
  };
}

/** The cost of a cut with what is known about phrases: a sure edge is cheap, two words that may be one are dear. */
function knownCutCost(cost: number, known: BreakCost | undefined, left: string, right: string, spaced: boolean): number {
  if (cost >= CUT_INSIDE_VALUE) return cost;
  if (cost >= CUT_MOTION) return known === 0 ? cost - 2 : cost;
  // A number says how much of what stands before it, so the space there says nothing about phrases.
  if (/^[0-9๐-๙$฿]/u.test(right)) return known === 0 ? Math.min(cost, CUT_PLAIN) : cost;
  if (PLACE_NAME_RE.test(left)) return Math.min(cost, 0.5);
  if (known !== undefined && known < 4) {
    const least = THAI_DIRECTIONS.has(right) ? 1.5 : 0;
    return Math.max(least, Math.min(cost, known === 0 ? 0 : known === 1 ? 0.3 : 1.5));
  }
  if (spaced || !/[ก-๎]$/u.test(left) || !/^[ก-ฮเ-ไ]/u.test(right)) return cost + (known === undefined ? 0.5 : 0);
  return cost + (SYLLABLE_RE.test(left) && SYLLABLE_RE.test(right) ? 2.5 : known === undefined ? 1.5 : 0.5);
}

/** Less than this between two places to rest is a leftover: "เริ่ม |", "| นะคะ". */
const LEFTOVER_WIDTH = 6;

/** "รปภ. เปิดกล้อง", "ม. 1": the dot ends a short form and no sentence. */
const THAI_SHORT_FORM_RE = /(?:^|[^ก-๎])[ก-ฮ]{1,4}\.\s*$/u;
/** "15,500 | อันไหนคุ้มกว่า". */
const ASKS_NEXT_RE = /^(?:[ก-๎]{2,5}ไหน|ใคร|อะไร|ทำไม|แต่|เพราะ|แล้ว)/u;
/** "บรรทัด | ที่สอง", "เปิด | มา 35 ปี". */
const AWAITS_REST_RE = /(?:^|\s)(?:the|an?|of|to|in|on|at|for|from|with|and|or|my|your|his|her|our|their|this|that|is|are)\s+$|อย่าง$/iu;
const UNFINISHED_RE = /^(?:ที่\s*(?:หนึ่ง|สอง|สาม|สี่|ห้า|หก|[0-9๐-๙])|(?:มา|ไป)\s*[0-9๐-๙])/u;

/** "คือสิ่ง | ที่ทำงานแทนเรา", "อยู่ใกล้ | ท่อแอร์". */
const NEEDS_REST_RE = /^ใกล้$|(?<!ทุก|สรรพ|บาง|หลาย)สิ่ง$/u;
/** "…สนใจอยู่ HR 6 ใน 10 คน": a space before Latin letters is no pause, but after these the thought is over. */
const ENDS_BEFORE_LATIN_RE = /[ก-๎](?:อยู่|แล้ว|เลย|ครับ|ค่ะ|คะ|ด้วย)[^\S\r\n]+$/u;
/** "เกือบ 1,500 วัตต์": the amount starts at its first word. */
const ABOUT_RE = /^(?:เกือบ|ประมาณ|ราวๆ|ราว|ตั้ง)[^\S\r\n]*/u;

/**
 * How much a reader loses when a sentence card ends before a place in the text, from 0 for the end of
 * a phrase to 6 for the middle of one. A word left behind by its phrase costs as much.
 */
export function sentenceCutCost(text: string): (at: number) => number {
  const known = knownBreaks(text), costs = new Map<number, number>();
  const rests = (at: number) => at <= 0 || at >= text.length || /[\n,.!?…;:]\s*$/u.test(text.slice(Math.max(0, at - 4), at)) && !THAI_SHORT_FORM_RE.test(text.slice(Math.max(0, at - 9), at))
    || known(at) === 0 && !/[A-Za-z]\s+$/u.test(text.slice(Math.max(0, at - 4), at)) || ENDS_BEFORE_LATIN_RE.test(text.slice(Math.max(0, at - 9), at)) && /^[A-Z]/u.test(text.slice(at, at + 1))
    || /[ก-๎]\s+$/u.test(text.slice(Math.max(0, at - 4), at)) && /^[ก-ฮเ-ไ]/u.test(text.slice(at, at + 1))
    || /[0-9๐-๙%]\s+$/u.test(text.slice(Math.max(0, at - 4), at)) && ASKS_NEXT_RE.test(text.slice(at, at + 9));
  const short = (from: number, to: number) => baseGraphemeCount(text.slice(from, to).trim()) <= LEFTOVER_WIDTH;
  const cost = (at: number): number => {
    if (/\n\s*$/u.test(text.slice(Math.max(0, at - 4), at))) return 0;
    const k = known(at), spaced = /\s/u.test(text.charAt(at - 1)), number = /^[0-9๐-๙$฿]/u.test(text.slice(at, at + 1));
    if (rests(at)) return 0;
    const before = text.slice(Math.max(0, at - 9), at);
    if (THAI_SHORT_FORM_RE.test(before) || AWAITS_REST_RE.test(before) || !spaced && NEEDS_REST_RE.test(before.replace(/^.*(?=ใกล้$)/u, "")) || !spaced && UNFINISHED_RE.test(text.slice(at, at + 12))) return 5;
    let cost = number ? (spaced ? 3.5 : 5) : k === 1 ? 0.7 : k === 2 ? 1.5 : k === 4 ? (text.startsWith("ไม่", at) && !/(?:ที่|ซึ่ง|จะ|ก็|ว่า|ยัง|ถ้า|แต่)$/u.test(before) ? 1 : 3) : spaced ? 2 : 5;
    for (let from = at - 1; from > 0 && short(from, at); from--) if (rests(from)) { cost += 2.5; break; }
    if (at < text.length) for (let to = at + 1; short(at, to); to++) if (to >= text.length || rests(to)) { cost += 2.5; break; }
    return Math.min(cost, 6);
  };
  return (at) => {
    const found = costs.get(at) ?? cost(at);
    costs.set(at, found);
    return found;
  };
}

/** These say little without what they are done to: โบก|รถ, ร้อง|เพลง. */
const TAKES_OBJECT = new Set("ขอ ร้อง โบก หยุด ล้าง ใส่ อ่าน เขียน ฟัง จอด ขับ ขุด ยก ถือ เช็ด ตัด ต้ม ปรุง จ่าย โอน ถอด สวม หยิบ จับ กด เติม เท ผสม ปลูก รด เช่า จอง ซ่อม แปรง ซัก ตาก รีด วาด ถ่าย เสียบ ปั่น เย็บ ทา".split(" "));
const SHORT_OBJECT = 10;
/** "ขอ | อย. ก่อน": the space before a short form is typography. */
const ASKS_FOR_RE = /(?:ขอ|เลข|จาก|ของ|ผ่าน|มี|ที่|ใน|กับ|ได้|ไป|จด|แจ้ง)$/u;
const isShortForm = (word: string, after: string) => THAI_ABBREV_TOKEN_RE.test(word) && (word.endsWith(".") || after.startsWith(".")) && !THAI_WORDS_OF_CONSONANTS.has(word.replace(/\.$/u, ""));

/** "ก่อนแก้อย่างอื่น" is before doing it, "จ่ายก่อนใช้ทีหลัง" is first one and then the other. */
const BEFORE_DOING_RE = /^ก่อน(?:แก้|กิน|นอน|ออกจาก|ซื้อ|ขาย|เริ่ม|ใช้|ทำ|จ่าย|โอน|ตัดสินใจ|สมัคร|เซ็น|ส่ง|กด|เปิด|ปิด|ลงทุน|ลงมือ|ขับ|เลือก|จอง)(?!.{0,8}(?:ทีหลัง|ค่อย))/u;
/** "กางเกงยีนส์|หนึ่งตัว". */
const SPOKEN_COUNT_RE = /^(?:หนึ่ง|สอง|สาม|สี่|ห้า|หก|เจ็ด|แปด|เก้า|สิบ)+(?:ตัว|ชุด|เครื่อง|หลัง|คน|ใบ|คู่|ชิ้น|อัน|แก้ว|จาน|ชาม|ขวด|ถุง|กล่อง|คัน|เล่ม|ลูก|ครั้ง|รอบ)$/u;

/** How much a reader loses when a card ends between two words of one phrase. */
function phraseCutCost(before: CaptionUnit, right: CaptionUnit, gap: string, leftText: string, afterRight: string, opensPhrase: boolean, n: number): number {
  const left = before.tail ? { ...before, word: before.tail } : before;
  const spaced = /\s/u.test(gap);
  const thai = /[ก-๙]$/u.test(left.word) && /^[ก-๙]/u.test(right.word);
  if (!spaced && THAI_COUNT_RE.test(left.word) && right.word === "อย่าง") return CUT_INSIDE_VALUE;
  if (!spaced && (right.word === "ละ" || left.word === "ละ" && THAI_NUMERAL_RE.test(right.word))) return CUT_INSIDE_VALUE;
  if (THAI_NUMERAL_RE.test(left.word) && (THAI_NUMBER_UNITS.has(right.word) || THAI_NUMERAL_RE.test(right.word))) return CUT_INSIDE_VALUE;
  if (n > 1 && /[0-9๐-๙]$/u.test(left.word) && COUNTED_POINT_RE.test(right.word)) return CUT_INSIDE_VALUE;
  if (NUMBER_FIRST.test(right.word) && AWAITS_NUMBER.test(left.word)) return n === 1 ? CUT_PLAIN : CUT_BOUND;
  // One word per card is what the customer asked for: only a true function word leans there.
  const leaning = n === 1 ? CUT_PLAIN : CUT_BOUND;
  if (THAI_QUANTIFIERS.has(left.word)) return THAI_BINDS_NEXT.has(left.word) ? CUT_BOUND : leaning;
  if (n > 1 && !spaced && left.word.endsWith("เหลือ") && ONLY_LEFT_RE.test(right.word)) return CUT_BOUND;
  if (THAI_CONNECTS_CLAUSE_RE.test(right.word + afterRight)) return 0;
  if (n > 1 && !spaced && goesOn(leftText, right.word + afterRight)) return 1;
  if (n > 1 && !spaced && goesOnAfterThen(leftText, right.word + afterRight)) return CUT_PLAIN;
  if (!spaced && /(?:เลย|แล้ว|นะ)$/u.test(left.word) && FINALLY_RE.test(right.word + afterRight)) return 0;
  if (n > 1 && !spaced && NEEDS_REST_RE.test(left.word)) return CUT_BOUND;
  if (n > 1 && !spaced && left.word === "ก่อน" && WHEN_RE.test(right.word + afterRight)) return CUT_BOUND;
  if (n > 1 && !spaced && UNFINISHED_RE.test(right.word + afterRight)) return CUT_BOUND;
  if (left.word === "ได้") return CUT_PLAIN;
  if (left.word === "อยู่" && PLACED_RE.test(left.word + right.word)) return leaning;
  if (left.word === "แล้ว" && (opensPhrase || /^(?:ค่อย|ก็|จึง)$/u.test(right.word)) || left.word.endsWith("ผู้ที่")) return leaning;
  // "5 ของที่|ต้องมี".
  if (n > 1 && !spaced && /[0-9๐-๙]\s*ของที่$/u.test(left.word === "ที่" ? leftText : right.word === "ที่" ? leftText + "ที่" : "")) return CUT_BOUND + 6;
  if (THAI_BINDS_NEXT.has(left.word)) return CUT_BOUND;
  if (n > 1 && !spaced && left.word !== "หนึ่ง" && THAI_COUNT_RE.test(left.word) && thai) return CUT_BOUND;
  if (n > 1 && /(?:ชื่อ|แอป|แอพ|เพจ|เว็บ|แบรนด์|โปรแกรม)$/u.test(left.word) && /^["“A-Za-z]/u.test(right.word)) return CUT_BOUND;
  if (n > 1 && (THAI_DIRECTIONS.has(left.word) || left.word === "ขึ้น" || left.word === "ลง") && /^(?:ไป|มา)$/u.test(right.word)) return CUT_BOUND;
  if (n > 1 && AWAITS_NUMBER.test(left.word) && /^(?:แค่|เพียง|ประมาณ|ราว|เกือบ|ไม่ถึง)/u.test(right.word)) return CUT_BOUND;
  if (n > 1 && ABOUT_RE.test(right.word) && NUMBER_FIRST.test((right.word + afterRight).replace(ABOUT_RE, ""))) return 1;
  if (n > 1 && !spaced && ONLY_ONE_RE.test(right.word + afterRight)) return CUT_MOTION - 1;
  // "5 | ของที่ต้องมี": the number that opens a phrase counts what follows it.
  if (n > 1 && opensPhrase && /^[0-9๐-๙]+$/u.test(left.word)) return CUT_BOUND;
  if (n > 1 && !spaced && left.word === "มี" && !THAI_OPENS_PHRASE.has(right.word)) return /^(?:[0-9๐-๙]|มาก|เกือบ|ราว|(?:หนึ่ง|สอง|สาม|สี่|ห้า|หก|เจ็ด|แปด|เก้า|สิบ))/u.test(right.word) ? CUT_BOUND : CUT_MOTION;
  if (n > 1 && !spaced && (LEANS_NEXT.has(left.word) || DESCRIBES_PREVIOUS.has(right.word))) return CUT_BOUND;
  if (n > 1 && ASKS_FOR_RE.test(left.word) && isShortForm(right.word, afterRight)) return CUT_BOUND;
  if (THAI_LEADS_VERB.has(left.word) || ENGLISH_BINDS_NEXT_RE.test(left.word)) return leaning;
  if (spaced && /[A-Za-z]$/.test(left.word) && /^(?:[0-9]|[A-Za-z-]*[0-9])/.test(right.word)) return CUT_BOUND;
  if (n > 1 && spaced && PHONE_RE.test(right.word)) return 0;
  if (n > 1 && !spaced && BEFORE_DOING_RE.test(right.word + afterRight)) return 0.5;
  if (n > 1 && !spaced && BEFORE_DOING_RE.test(left.word + right.word + afterRight)) return CUT_BOUND;
  if (n > 1 && thai && !spaced && SPOKEN_COUNT_RE.test(right.word)) return CUT_MOTION;
  if (THAI_CLOSES_PHRASE.has(right.word) && !(n === 1 && !THAI_BINDS_PREVIOUS.has(right.word))) return CUT_BOUND;
  if (PLACED_RE.test(right.word + afterRight) && /^(?:[0-9๐-๙].*|บาท|กล่อง|ชิ้น|อัน|ใบ|ตัว|คน)$/u.test(left.word)) return 0;
  if (THAI_BINDS_PREVIOUS.has(right.word) && !(spaced && /[A-Za-z]$/.test(left.word))) return CUT_BOUND;
  if (THAI_MOTION_VERBS.has(left.word) && THAI_DIRECTIONS.has(right.word)) return CUT_MOTION;
  // A number says how much of what stands before it (ประหยัดแบต 30%).
  if (spaced && /[ก-๙]$/u.test(left.word) && /^[0-9๐-๙]/u.test(right.word)) return CUT_PLAIN + 1.5;
  // Thai is written with a space around Latin words and numbers, so that space says little;
  // the word after them starts something new, the word itself belongs to what came before.
  // A labelled number (ฉลากเบอร์ 5) or a name of two words is complete.
  if (spaced && /เบอร์.*[0-9๐-๙]$|^(?:รุ่น|ชั้น|ห้อง|ไซซ์|ไซส์|เวอร์ชัน).*[0-9๐-๙]$/u.test(left.word)) return -0.5;
  if (spaced && /^[A-Z]\S*\s\S*[A-Za-z0-9]$/.test(left.word)) return 0;
  if (left.word.endsWith("ๆ") || spaced && /^[ก-๙]/u.test(right.word)) return 0.5;
  if (THAI_OPENS_PHRASE.has(right.word) || right.word.startsWith("สำหรับ")) return 0;
  if (thai && WHOLE_AMOUNT_RE.test(left.word) && !/^(?:ต่อ|ละ|แรก|ครึ่ง|เต็ม|ถ้วน|หน้า|ที่แล้ว|ก่อน)/u.test(right.word)) return 0.5;
  if (THAI_CLOSES_PHRASE.has(left.word) || THAI_ENDS_THOUGHT.has(left.word)) return 0.5;
  if (n > 1 && thai && !spaced && TAKES_OBJECT.has(left.word) && !/^(?:ไม่|แล้ว|ให้|ไว้|ทุก|เอง|ใหม่)/u.test(right.word) && baseGraphemeCount(left.word + right.word) <= SHORT_OBJECT) return CUT_BOUND;
  if (right.word.startsWith("ไม่")) return 1;
  // Thai compounds are built from short syllables that the segmenter often separates
  // (ผิด|หวัง, พก|พา); prefer the cut beside a longer word.
  return CUT_PLAIN + (thai && Math.max(baseGraphemeCount(left.word), baseGraphemeCount(right.word)) <= 3 ? 1 : 0);
}

/** Read digit by digit, so it fills a card. */
const PHONE_RE = /^0[0-9]{1,2}[- ]?[0-9]{3,4}[- ]?[0-9]{3,4}$/u;
/** "Video Avatar" stays on one card, and is all of it where two words were asked for. */
const LATIN_WORDS_RE = /^[A-Za-z][A-Za-z.&+-]*(?:\s+[A-Za-z][A-Za-z.&+-]*)+$/u;
const GLANCE_WIDTH = 16;
/** Shorter than this a caption is gone before it is read. */
const BLINK_MS = 600;
const TWO_WORDS_WIDTH = 14;
/** Up to this much is a leftover (ดีไหม, หนาไหม), not a card of its own. */
const TAIL_WIDTH = 6;
/** A phrase longer than this reads better in two parts, even when it fits on the line. */
const WHOLE_WIDTH = 18;

/** Readability of one card holding `count` words when the customer asked for `n`. */
function cardLengthCost(count: number, width: number, n: number, alone: boolean, repeated: boolean, counted: boolean, held: boolean): number {
  const over = count - n;
  // A short phrase is read in one glance, however many small words it is made of.
  const glance = alone && n >= 3 && over <= 2 && width <= GLANCE_WIDTH;
  const long = over <= 0 || glance ? 0
    : n === 1 ? 6 * over
    : over === 1 ? (n === 2 && width <= 12 ? 0.5 : 1.5)
    : over === 2 ? (n < 4 && width <= 12 ? 0.5 : width <= (counted ? 22 : 18) ? 3.5 : 6)
    : 6 * over;
  const orphan = !alone && n > 1 && count === 1 && !repeated && !held ? (width <= 4 ? 5.5 : 4) : 0;
  const short = !alone && n > 2 && count > 1 && count < n ? 0.5 : 0;
  return long + orphan + short + width * width * 0.005;
}

/**
 * Caption cards for word-count modes. The writer's own spaces and punctuation are the
 * phrase edges; a phrase stays on one card when it fits the line, and only a longer one is
 * divided, at the word edges that cost the reader least and into even parts.
 * A card never joins the end of one phrase to the start of the next.
 */
export function groupTimedCaptionWords(
  words: readonly CaptionTimedWord[],
  n: number,
  fullText: string,
  subtitleSize: number = DEFAULT_CARD_SUBTITLE_SIZE,
) {
  if (isFirstLookText()) return groupFirstLookWords(words, n, fullText, subtitleSize);
  // Card Line Budget: a word-count Caption stays within one rendered line at subtitleSize.
  const oneLine = maxCardCharsFor(subtitleSize);
  const timedEdges = [...new Set([0, ...words.flatMap(({ startChar, endChar }) => [startChar, endChar]), fullText.length])].sort((a, b) => a - b);
  // Words timed before a name was known can still end inside it.
  const wordEdges = new Set(mendWordEdges(fullText, timedEdges));
  const holds = captionHolds(fullText, timedEdges, n === 1 ? TURNED_WIDTH_OF_ONE : undefined);
  const quantityEdges = new Set([...captionQuantityEdges(fullText), ...holds.edges]);
  // "#4" and "(2)" start before their first timed word.
  const pointFrom = (end: number, nextStart: number) => holds.points.find(({ start }) => start >= end && start <= nextStart);
  const pointAt = (index: number) => pointFrom(index ? words[index - 1].endChar : 0, words[index].startChar);
  const out: {text: string; startMs: number; endMs: number}[] = [];
  // Closing punctuation stays on this card; an opening delimiter belongs to
  // the next word. Use exactly the same endpoint for budgeting and flushing.
  const cardEdge = (end: number, nextStart: number) => {
    const point = pointFrom(end, nextStart);
    if (point) return point.start;
    const gap = fullText.slice(end, nextStart);
    const opening = /["“‘«(\[{]\s*$/u.exec(gap);
    if (opening) {
      const candidate = end + opening.index;
      if (opening[0][0] !== '"' || fullText.slice(0, candidate).split('"').length % 2 === 1) return candidate;
    }
    return nextStart;
  };
  const startEdge = (index: number) => index ? cardEdge(words[index - 1].endChar, words[index].startChar) : 0;
  const endEdge = (index: number) => index + 1 < words.length ? startEdge(index + 1) : fullText.length;
  const cardText = (first: number, last: number) => fullText.slice(startEdge(first), endEdge(last)).replace(/\s+/g, " ").trim();
  const width = (first: number, last: number) => baseGraphemeCount(cardText(first, last));

  // 1. Words that are one readable value or compound never separate.
  const units: CaptionUnit[] = [];
  for (let i = 0; i < words.length; i++) {
    const unit: CaptionUnit = { first: i, last: i, word: words[i].word, startChar: words[i].startChar, endChar: words[i].endChar, count: 1 };
    const point = pointAt(i);
    if (point) unit.opensPoint = true;
    while (unit.last + 1 < words.length && !pointAt(unit.last + 1)) {
      const next = words[unit.last + 1];
      const gap = fullText.slice(unit.endChar, next.startChar);
      const sameWord = gap === "" && !wordEdges.has(next.startChar);
      const numbered = point !== undefined && next.startChar < point.until;
      const quantity = quantityEdges.has(unit.endChar) && quantityEdges.has(next.startChar);
      const compound = gap === "" && [unit.tail ?? unit.word, words[unit.last].word].some((left) => bindsCaptionPair(fullText, next.startChar, left, next.word));
      // Times, decimals, dates and grouped numbers are one readable value.
      const numeric = /^[.,:/-]$/.test(gap) && /[0-9๐-๙]$/.test(unit.word) && /^[0-9๐-๙]/.test(next.word);
      const clock = /^[^\S\r\n]*$/.test(gap) && /^น\.?$/.test(next.word)
        && fullText.slice(next.startChar, next.endChar + 1).startsWith("น.")
        && /[0-9๐-๙]{1,2}[:.][0-9๐-๙]{2}\s*$/.test(fullText.slice(unit.startChar, next.startChar));
      // Thai era / title abbreviations ("ค.ศ. 1351", "พ.ศ. 2569", "ดร.") must not break at `.`.
      const abbreviation = THAI_ABBREV_TOKEN_RE.test(unit.word) && /^\.\s*$/u.test(gap)
        && (/^[0-9๐-๙]/u.test(next.word) || THAI_ERA_OR_TITLE_PREFIX_RE.test(unit.word));
      const repetition = next.word.trim() === "ๆ" && !/[\n.!?]/.test(gap);
      if (!numeric && !clock && !abbreviation && !repetition && !sameWord && !numbered
        && (!(quantity || compound) || width(unit.first, unit.last + 1) > oneLine)) break;
      unit.last++;
      unit.endChar = next.endChar;
      unit.word = fullText.slice(unit.startChar, unit.endChar);
      if (point) unit.tail = numbered || gap ? next.word : (unit.tail ?? "") + next.word;
      // A relative-purpose introducer is indivisible, but still reads as three words.
      unit.count = unit.word === "สำหรับผู้ที่" || PHONE_RE.test(unit.word) ? 3 : n === 2 && LATIN_WORDS_RE.test(unit.word) ? unit.word.split(/\s+/u).length : 1;
    }
    units.push(unit);
    i = unit.last;
  }

  // 2. Phrases end at the writer's spaces between Thai words, at punctuation and at new lines.
  const gapBefore = (index: number) => fullText.slice(units[index - 1].endChar, units[index].startChar);
  const phrases: CaptionUnit[][] = [];
  units.forEach((unit, index) => {
    const gap = index ? gapBefore(index) : "";
    const abbreviated = index > 0 && THAI_ABBREV_TOKEN_RE.test(units[index - 1].word) && /^\.\s*$/u.test(gap);
    // "ขอ อย. ก่อนขาย", "350 มก. ต่อวัน": the full stop belongs to the short form.
    const shortForm = abbreviated && !THAI_WORDS_OF_CONSONANTS.has(units[index - 1].word)
      || index > 0 && ASKS_FOR_RE.test(units[index - 1].word) && isShortForm(unit.word, fullText.slice(unit.endChar));
    const ends = !abbreviated && SENTENCE_BOUNDARY_RE.test(gap)
      || !shortForm && /\s/u.test(gap) && /[ก-๎]$/u.test(units[index - 1].word) && /^[ก-๙]/u.test(unit.word)
      // A measured duration is the point of its phrase and gets its own card.
      || /\s/u.test(gap) && /ใช้เวลา$/u.test(units[index - 1].word) && /^[0-9๐-๙]/u.test(unit.word)
      // "แบ่ง 50% ปิดหนี้ | 30% เก็บ"
      || index > 0 && /\s/u.test(gap) && opensShare(fullText.slice(Math.max(0, unit.startChar - 80), units[index - 1].endChar), fullText.slice(unit.startChar, unit.startChar + 40));
    if (!index || ends || unit.opensPoint) phrases.push([unit]);
    else phrases[phrases.length - 1].push(unit);
  });

  // 3. One loose word joins the neighbour it belongs to; nothing else crosses a phrase edge.
  const joined: CaptionUnit[][] = [];
  for (let i = 0; i < phrases.length; i++) {
    const phrase = phrases[i], previous = joined[joined.length - 1], next = phrases[i + 1];
    const only = phrase.length === 1 ? phrase[0] : null;
    const spaceOnly = (left: CaptionUnit, right: CaptionUnit) => /^[^\S\r\n]+$/.test(fullText.slice(left.endChar, right.startChar));
    if (only && previous && THAI_BINDS_PREVIOUS.has(only.word) && spaceOnly(previous[previous.length - 1], only)
      && width(previous[0].first, only.last) <= oneLine) { previous.push(only); continue; }
    if (only && next && !next[0].opensPoint && spaceOnly(only, next[0]) && words[only.last].endMs === words[next[0].first].startMs
      && width(only.first, next[next.length - 1].last) <= oneLine
      && (THAI_BINDS_NEXT.has(only.word) || n >= 3 && next.length === 2)) {
      joined.push([only, ...next]);
      i++;
      continue;
    }
    joined.push(phrase);
  }

  // 4. Divide each phrase at its cheapest word edges.
  const cards: { first: number; last: number; alone: boolean; opensPoint?: boolean }[] = [];
  const knownBreak = knownBreaks(fullText);
  for (const phrase of joined) {
    const known = phrase.map((unit) => knownBreak(unit.startChar));
    /** A new thought starts here, so what stands on both sides of it is not one card. */
    const thought = phrase.map((unit, index) => index === 0 || known[index] === 0 ? 1
      : known[index] === 1 && (THAI_CONNECTS_CLAUSE_RE.test(fullText.slice(unit.startChar, unit.startChar + 12)) || goesOn(fullText.slice(Math.max(0, unit.startChar - 16), unit.startChar), fullText.slice(unit.startChar, unit.startChar + 12))
        || TIME_OPENS_RE.test(fullText.slice(unit.startChar, unit.startChar + 12)) || (phrase[index - 1].tail ?? phrase[index - 1].word).endsWith("ว่า")) ? 0.5 : 0);
    const closing = phrase.map(({ word }) => /^(?:ครับ|ค่ะ|คะ|นะ|นะคะ|นะครับ|จ้า|จ้ะ)$/u.test(word));
    const best = [0], from = [0];
    for (let end = 1; end <= phrase.length; end++) {
      best[end] = Infinity;
      let count = 0, crossed = 0, closers = 0;
      for (let start = end - 1; start >= 0; start--) {
        const first = phrase[start], last = phrase[end - 1];
        if (start < end - 1) crossed += thought[start + 1];
        count += first.count;
        if (closing[start]) closers += first.count;
        const size = width(first.first, last.last);
        if (size > oneLine && start < end - 1) break;
        const alone = start === 0 && end === phrase.length;
        const gap = start === 0 ? "" : fullText.slice(phrase[start - 1].endChar, first.startChar);
        const plain = start === 0 ? 0 : phraseCutCost(phrase[start - 1], first, gap, fullText.slice(Math.max(0, first.startChar - 16), first.startChar), fullText.slice(first.endChar), start === 1, n);
        const cut = start === 0 ? 0 : 1 + (n === 1 ? plain : knownCutCost(plain, known[start], phrase[start - 1].tail ?? phrase[start - 1].word, first.word, /\s/u.test(gap)));
        // Whole thoughts can share a card; the end of one and the start of the next cannot.
        const whole = thought[start] > 0 && (end === phrase.length || thought[end] > 0);
        const mixed = n === 1 ? 0 : crossed * (whole ? 1 : 7);
        const digits = /[0-9๐-๙]/u.test(fullText.slice(first.startChar, last.endChar));
        // A thought that is read in one look stays whole, however many small words it is made of.
        const glance = n > 1 && whole && !crossed && size <= (n > 2 ? digits ? 22 : 20 : 14);
        const read = glance ? Math.min(count, n + 2) : n > 1 && count - n > 2 ? Math.max(n + 2, count - closers) : count;
        // "…แล้วนะคะ | แอดมิน": a name called after the sentence stands by itself.
        const called = start > 0 && end === phrase.length && /^(?:ครับ|ค่ะ|คะ|นะ|จ้า|จ้ะ)$/u.test(phrase[start - 1].word);
        // "พอชน" alone promises a sentence and says none of it.
        const stub = start === 0 && !alone && n > 2 && count === 2 && /^(?:พอ|ถ้า|เมื่อ|หาก|เพราะ|แต่|และ|หรือ)$/u.test(first.word) ? 2 : 0;
        // Without a space to rest on, a line this long is drawn small and reads slowly.
        const dense = n > 2 && !glance && size > WHOLE_WIDTH && !/[\s0-9๐-๙]|ร้อย|พัน|หมื่น|แสน|ล้าน/u.test(fullText.slice(first.startChar, last.endChar)) ? 6 : 0;
        // "เลิกขายข้าวแกง" is counted as one word and is a phrase of its own.
        const held = !digits && last.last - first.first > 1 && size > 8;
        const cost = best[start] + cut + mixed + stub + dense + cardLengthCost(read, size, n, alone, called || last.word.endsWith("ๆ"), digits, held);
        if (cost < best[end]) { best[end] = cost; from[end] = start; }
      }
    }
    const cuts: number[] = [];
    for (let end = phrase.length; end > 0; end = from[end]) cuts.unshift(from[end]);
    // The end of a phrase is not left alone on a card when it fits beside the words it completes.
    if (n > 1 && cuts.length > 1) {
      const tail = phrase.slice(cuts[cuts.length - 1]);
      const pair = phrase.slice(cuts[cuts.length - 2]);
      const spoken = (part: CaptionUnit[]) => part.reduce((sum, unit) => sum + unit.count, 0);
      const last = phrase[phrase.length - 1];
      if (spoken(tail) <= 2 && spoken(pair) <= n + 3 && !last.word.endsWith("ๆ")
        && width(tail[0].first, last.last) <= TAIL_WIDTH && width(pair[0].first, last.last) <= Math.min(oneLine, WHOLE_WIDTH)) cuts.pop();
    }
    cuts.forEach((start, index) => {
      const end = (cuts[index + 1] ?? phrase.length) - 1;
      cards.push({ first: phrase[start].first, last: phrase[end].last, alone: end === start, opensPoint: phrase[start].opensPoint });
    });
  }

  // 5. A single word said in a blink shares the card of the word before it ("มารี คูรี"), and the last word
  // of all that of its sentence.
  for (let i = cards.length - 1; i > 0 && n > 1; i--) {
    const left = cards[i - 1], right = cards[i];
    if (!right.alone || right.opensPoint || !/^[^\S\r\n]+$/u.test(fullText.slice(words[left.last].endChar, words[right.first].startChar))) continue;
    const said = ({ first, last }: typeof left) => (words[last + 1]?.startMs ?? words[last].endMs) - words[first].startMs;
    const room = i === cards.length - 1 ? WHOLE_WIDTH : left.alone && !left.opensPoint && said(left) < BLINK_MS ? TWO_WORDS_WIDTH : 0;
    if (said(right) >= BLINK_MS || width(left.first, right.last) > Math.min(room, oneLine)) continue;
    cards.splice(i - 1, 2, { first: left.first, last: right.last, alone: false, opensPoint: left.opensPoint });
  }
  for (const { first, last } of cards) {
    const text = cardText(first, last);
    if (text) out.push({ text, startMs: words[first].startMs, endMs: words[last].endMs });
  }
  return out;
}

const CLAUSE_POLITE_PARTICLE_RE = /^(?:ครับ|ค่ะ|คะ|นะ|นะครับ|นะคะ)$/u;
const CLAUSE_STARTER_RE = /^(?:ข้อ|จุด|ค\.?ศ|พ\.?ศ|บทเรียน|สรุป|ดังนั้น|แค่นี้|หรือ|และ|แต่)/u;
const CLAUSE_BINDING_NEXT_RE = /^(?:ที่|ซึ่ง|ของ|ใน|บน|กับ|ให้|เพื่อ|จาก|ถึง|โดย|แบบ|อย่าง|ได้|ไป|มา|กว่า|ที่สุด|และ|หรือ|ว่า|แต่|เพราะ|ถ้า|เมื่อ|เป็น|คือ|การ|ความ)$/u;

/** The cards of a caption design without `look`, exactly as they were cut before looks were numbered. */
function groupFirstLookWords(
  words: readonly CaptionTimedWord[],
  n: number,
  fullText: string,
  subtitleSize: number,
) {
  // Card Line Budget: a word-count Caption stays within one rendered line at subtitleSize.
  const oneLine = maxCardCharsFor(subtitleSize);
  const out: {text: string; startMs: number; endMs: number}[] = [];
  let group: CaptionTimedWord[] = [];
  let textCursor = 0;
  const flush = (endChar: number) => {
    if (!group.length) return;
    // Keep closing/sentence separators with the preceding group. Slicing only to the final
    // word's end dropped ?, periods and the colon in 08:30 from exported cards.
    const text = fullText.slice(textCursor, endChar).replace(/\s+/g, " ").trim();
    if (text) out.push({text, startMs: group[0].startMs, endMs: group[group.length - 1].endMs});
    textCursor = endChar;
    group = [];
  };
  // Closing punctuation stays on this card; an opening delimiter belongs to
  // the next word. Use exactly the same endpoint for budgeting and flushing.
  const cardEdge = (end: number, nextStart: number) => {
    const gap = fullText.slice(end, nextStart);
    const opening = /["“‘«(\[{]\s*$/u.exec(gap);
    if (opening) {
      const candidate = end + opening.index;
      if (opening[0][0] !== '"' || fullText.slice(0, candidate).split('"').length % 2 === 1) return candidate;
    }
    return nextStart;
  };
  const retainedEnd = (index: number) => words[index + 1]
    ? cardEdge(words[index].endChar, words[index + 1].startChar) : fullText.length;
  for (let i = 0; i < words.length; i++) {
    let word = words[i];
    while (i + 1 < words.length) {
      const next = words[i + 1];
      if (word.endChar !== next.startChar || !bindsCaptionPair(fullText, next.startChar, word.word, next.word)
        || baseGraphemeCount(fullText.slice(word.startChar, retainedEnd(i + 1)).trim()) > oneLine) break;
      word = { ...word, word: word.word + next.word, endChar: next.endChar, endMs: next.endMs };
      i++;
    }
    if (group.length) {
      const previous = group[group.length - 1];
      const gap = fullText.slice(previous.endChar, word.startChar);
      // Times, decimals, dates and grouped numbers are one readable value.
      const timeAbbreviation = /^[^\S\r\n]*$/.test(gap) && /^น\.?$/.test(word.word)
        && fullText.slice(word.startChar, word.endChar + 1).startsWith("น.")
        && /[0-9๐-๙]{1,2}[:.][0-9๐-๙]{2}\s*$/.test(fullText.slice(textCursor, word.startChar));
      const numericJoin = timeAbbreviation || (/^[.,:/-]$/.test(gap)
        && /[0-9๐-๙]$/.test(previous.word) && /^[0-9๐-๙]/.test(word.word));
      // Thai era / title abbreviations ("ค.ศ. 1351", "พ.ศ. 2569", "ดร.") must not break at `.`.
      const abbrevDotGap = THAI_ABBREV_TOKEN_RE.test(previous.word) && /^\.\s*$/u.test(gap);
      const abbrevJoin = abbrevDotGap
        && (/^[0-9๐-๙]/u.test(word.word) || THAI_ERA_OR_TITLE_PREFIX_RE.test(previous.word));
      const repetition = word.word.trim() === "ๆ" && !/[\n.!?]/.test(gap);
      const hardBoundary = !numericJoin && !abbrevDotGap && SENTENCE_BOUNDARY_RE.test(gap);
      // A relative-purpose introducer is indivisible, but still consumes its
      // three source words. Its predicate closes the prefix; a following short
      // verb-object phrase is a valid card, not an orphan ending.
      const wordCount = group.reduce((count, token) => count + (token.word === "สำหรับผู้ที่" ? 3 : 1), 0);
      const relativePredicate = previous.word === "สำหรับผู้ที่";
      const natural = n <= 3 && wordCount === n
        && (
          THAI_BINDS_NEXT.has(previous.word)
          || THAI_BINDS_PREVIOUS.has(word.word)
          || (/[0-9๐-๙]$/u.test(previous.word) && THAI_NUMBER_UNITS.has(word.word))
          || (THAI_COUNT_RE.test(previous.word) && word.word === "อย่าง" && gap === "")
        );
      const closing = n <= 2 && group.length === n + 1 && word.word === "ได้";
      const next = words[i + 1];
      const followingGap = next ? fullText.slice(word.endChar, next.startChar) : "";
      const endsClause = !next || SENTENCE_BOUNDARY_RE.test(followingGap)
        || /\s/u.test(followingGap) && /^[ก-๙]/u.test(next.word) && next.word !== "ๆ"
          && !CLAUSE_BINDING_NEXT_RE.test(next.word)
          && (!THAI_BINDS_PREVIOUS.has(next.word) || next.word === "แล้ว");
      // A single remaining Thai word may close a card, with at most two extra
      // tokens. This avoids orphan endings without merging across authored pauses.
      const terminal = n > 1 && wordCount >= n && wordCount <= n + 1
        && gap === "" && endsClause && /^[ก-๙]+$/u.test(word.word);
      // The joined relative-purpose prefix belongs with its following clause.
      // Counting it as one token otherwise spends a mode-4 card on both the
      // preceding action and half of that clause, despite fitting the glyph cap.
      const purposeClauseBreak = group.length >= 2 && word.word === "สำหรับผู้ที่";
      const durationValueBreak = /\s/u.test(gap) && /ใช้เวลา$/u.test(previous.word) && /^[0-9๐-๙]/u.test(word.word);
      // A space after one short word need not create an orphan card. Keep
      // the next phrase intact and respect both the narration and line budget.
      const fitsAfterLead = n >= 3 && n <= 4 && wordCount === 1 && gap === " "
        && (previous.startChar === 0 || /\s/u.test(fullText[previous.startChar - 1]))
        && previous.endMs === word.startMs && followingGap === "" && next
        && /^[ก-๙]+$/u.test(next.word)
        && (i + 2 === words.length || words[i + 2].startChar > next.endChar)
        && baseGraphemeCount(fullText.slice(textCursor, retainedEnd(i + 1)).trim()) <= oneLine;
      const clauseSpaceBreak =
        /\s/u.test(gap)
        && !numericJoin
        && !abbrevJoin
        && !repetition
        && (!THAI_BINDS_NEXT.has(previous.word) || previous.word === "อย่าง")
        && (!THAI_BINDS_PREVIOUS.has(word.word) || word.word === "แล้ว")
        && (
          CLAUSE_POLITE_PARTICLE_RE.test(previous.word)
          || CLAUSE_STARTER_RE.test(word.word)
          || (
            (n <= 4 ? !fitsAfterLead : group.length >= Math.max(2, n - 1))
            && /[ก-๙]$/u.test(previous.word)
            && /^[ก-๙]/u.test(word.word)
            && !CLAUSE_BINDING_NEXT_RE.test(word.word)
          )
        );
      // Adding this word would push the group past one line: start a new Caption here,
      // unless the word cannot stand first (ๆ, the rest of a numeric value).
      const overBudget = !numericJoin && !abbrevJoin && !repetition
        && baseGraphemeCount(fullText.slice(textCursor, retainedEnd(i)).replace(/\s+/g, " ").trim()) > oneLine;
      if (hardBoundary || overBudget || clauseSpaceBreak || purposeClauseBreak || durationValueBreak || (wordCount >= n && !relativePredicate && !numericJoin && !abbrevJoin && !repetition && !natural && !closing && !terminal)) {
        // Opening delimiters belong to the following word; a straight quote
        // alternates between opening and closing in the authoritative text.
        const opening = /["“‘«(\[{]\s*$/u.exec(gap);
        const edge = cardEdge(previous.endChar, word.startChar);
        // When a non-punctuated flush leaves a trailing bound prefix (การ/บน/ใน/ค.ศ./และ)
        // at the end of `group`, pull up to 2 bound tail words onto the next card if it fits `oneLine`.
        let backtracked = false;
        if (!hardBoundary && !clauseSpaceBreak && !purposeClauseBreak && !opening && group.length >= 2) {
          const popped: CaptionTimedWord[] = [];
          while (popped.length < 2 && group.length >= 2) {
            const tail = group[group.length - 1];
            if (!THAI_BINDS_NEXT.has(tail.word) && !THAI_ERA_OR_TITLE_PREFIX_RE.test(tail.word)) break;
            const prevRemaining = group[group.length - 2];
            const innerGap = fullText.slice(prevRemaining.endChar, tail.startChar);
            if (innerGap === "" && tail.word === "อย่าง" && THAI_COUNT_RE.test(prevRemaining.word)) break;
            if (SENTENCE_BOUNDARY_RE.test(innerGap)) break;
            const carriedText = fullText.slice(tail.startChar, retainedEnd(i)).replace(/\s+/g, " ").trim();
            if (baseGraphemeCount(carriedText) > oneLine) break;
            popped.unshift(group.pop()!);
          }
          if (popped.length > 0) {
            const flushedText = fullText.slice(textCursor, popped[0].startChar).replace(/\s+/g, " ").trim();
            if (flushedText) {
              out.push({ text: flushedText, startMs: group[0].startMs, endMs: group[group.length - 1].endMs });
              textCursor = popped[0].startChar;
              group = popped;
              backtracked = true;
            } else {
              group.push(...popped);
            }
          }
        }
        if (!backtracked) {
          flush(edge);
        }
      }
    }
    group.push(word);
  }
  flush(fullText.length);
  return out;
}
