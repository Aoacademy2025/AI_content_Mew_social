import { DEFAULT_CARD_SUBTITLE_SIZE, baseGraphemeCount, maxCardCharsFor } from "./card-line-budget";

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
  "ช่วง", "ซับ", "นำ", "งาน", "สำหรับ", "ที่", "ใช้",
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
const THAI_ERA_OR_TITLE_PREFIX_RE = /^(?:ค\.?ศ|พ\.?ศ|จ\.?ศ|ร\.?ศ|ดร|นพ|พญ|ผศ|รศ)\.?$/u;
const THAI_NUMBER_UNITS = new Set([
  "ปี", "วัน", "เดือน", "ชั่วโมง", "นาที", "วินาที", "บาท", "ล้าน", "แสน", "หมื่น", "พัน", "ร้อย", "ข้อ", "ครั้ง", "ชิ้น", "กล่อง", "คน",
]);
const CLAUSE_POLITE_PARTICLE_RE = /^(?:ครับ|ค่ะ|คะ|นะ|นะครับ|นะคะ)$/u;
const CLAUSE_STARTER_RE = /^(?:ข้อ|จุด|ค\.?ศ|พ\.?ศ|บทเรียน|สรุป|ดังนั้น|แค่นี้)/u;
const CLAUSE_BINDING_NEXT_RE = /^(?:ที่|ซึ่ง|ของ|ใน|บน|กับ|ให้|เพื่อ|จาก|ถึง|โดย|แบบ|อย่าง|ได้|ไป|มา|กว่า|ที่สุด|และ|หรือ|ว่า|แต่|เพราะ|ถ้า|เมื่อ|เป็น|คือ|การ|ความ)$/u;

// Only join adjacent whole tokens. Do not consume the tail of เดินทาง or
// turn a space/pause written into the script into a compound.
export function bindsCaptionPair(text: string, edge: number, left: string, right: string) {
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

export function groupTimedCaptionWords(
  words: readonly CaptionTimedWord[],
  n: number,
  fullText: string,
  subtitleSize: number = DEFAULT_CARD_SUBTITLE_SIZE,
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
  for (let i = 0; i < words.length; i++) {
    let word = words[i];
    while (i + 1 < words.length) {
      const next = words[i + 1];
      if (word.endChar !== next.startChar || !bindsCaptionPair(fullText, next.startChar, word.word, next.word)) break;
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
      const natural = n <= 3 && group.length === n
        && (
          THAI_BINDS_NEXT.has(previous.word)
          || THAI_BINDS_PREVIOUS.has(word.word)
          || (/[0-9๐-๙]$/u.test(previous.word) && THAI_NUMBER_UNITS.has(word.word))
        );
      const closing = n <= 2 && group.length === n + 1 && word.word === "ได้";
      const durationValueBreak = /\s/u.test(gap) && /ใช้เวลา$/u.test(previous.word) && /^[0-9๐-๙]/u.test(word.word);
      const clauseSpaceBreak =
        /\s/u.test(gap)
        && !numericJoin
        && !abbrevJoin
        && !repetition
        && !THAI_BINDS_NEXT.has(previous.word)
        && !THAI_BINDS_PREVIOUS.has(word.word)
        && (
          CLAUSE_POLITE_PARTICLE_RE.test(previous.word)
          || CLAUSE_STARTER_RE.test(word.word)
          || (
            group.length >= Math.max(2, n - 1)
            && /[ก-๙]$/u.test(previous.word)
            && /^[ก-๙]/u.test(word.word)
            && !CLAUSE_BINDING_NEXT_RE.test(word.word)
          )
        );
      // Adding this word would push the group past one line: start a new Caption here,
      // unless the word cannot stand first (ๆ, the rest of a numeric value).
      const overBudget = !numericJoin && !abbrevJoin && !repetition
        && baseGraphemeCount(fullText.slice(textCursor, word.endChar).replace(/\s+/g, " ").trim()) > oneLine;
      if (hardBoundary || overBudget || clauseSpaceBreak || durationValueBreak || (group.length >= n && !numericJoin && !abbrevJoin && !repetition && !natural && !closing)) {
        // Opening delimiters belong to the following word; a straight quote
        // alternates between opening and closing in the authoritative text.
        const opening = /["“‘«(\[{]\s*$/u.exec(gap);
        let edge = word.startChar;
        if (opening) {
          const candidate = previous.endChar + opening.index;
          const opens = opening[0][0] !== '"'
            || fullText.slice(0, candidate).split('"').length % 2 === 1;
          if (opens) edge = candidate;
        }
        // When a non-punctuated flush leaves a trailing bound prefix (การ/บน/ใน/ค.ศ./และ)
        // at the end of `group`, pull up to 2 bound tail words onto the next card if it fits `oneLine`.
        let backtracked = false;
        if (!hardBoundary && !opening && group.length >= 2) {
          const popped: CaptionTimedWord[] = [];
          while (popped.length < 2 && group.length >= 2) {
            const tail = group[group.length - 1];
            if (!THAI_BINDS_NEXT.has(tail.word) && !THAI_ERA_OR_TITLE_PREFIX_RE.test(tail.word)) break;
            const prevRemaining = group[group.length - 2];
            const innerGap = fullText.slice(prevRemaining.endChar, tail.startChar);
            if (SENTENCE_BOUNDARY_RE.test(innerGap)) break;
            const carriedText = fullText.slice(tail.startChar, word.endChar).replace(/\s+/g, " ").trim();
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
