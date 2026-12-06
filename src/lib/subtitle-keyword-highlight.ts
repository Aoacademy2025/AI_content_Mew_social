import { baseGraphemeCount } from "./card-line-budget";

/**
 * EP5/S2 Backlog #2 — Auto-Highlight Keywords in Subtitles (`highlightKeywords: boolean`).
 *
 * Pure, deterministic keyword selector shared by the Remotion subtitle renderer
 * (`renderSubtitle.tsx`) and the browser preview (`V2CaptionOverlay`).
 *
 * Rules:
 * - Highlights at most 1–2 salient word-like tokens per caption card using `accentColor`
 *   so key numbers, stats, power words, or primary content words pop without turning the
 *   entire card into a wall of accent color.
 * - Priority 1: Numeric / stat / currency / percentage / multiplier tokens (`3`, `10x`, `50%`, `฿990`, Thai digits).
 * - Priority 2: High-impact Thai/English power & emphasis words (`ฟรี`, `ลับ`, `ด่วน`, `สำคัญ`, `ห้าม`, `ต้อง`, `หยุด`, `ระวัง`, `เพิ่ม`, `ลด`, `รวย`, `พัง`, `ไวรัล`, `ทะลุ`, `ล้าน`, `เท่า`, `ทันที`, `ง่าย`, `จริง`, `AI`, etc.) or English acronyms/loanwords (`/[A-Za-z]{2,}/`).
 * - Priority 3: Longest content word (`baseGraphemeCount >= 3`) that is not a common Thai function/stop word.
 * - Short cards (≤ 2 word-like tokens total) highlight at most 1 token so the card keeps contrast.
 */

export type HighlightableToken = {
  text: string;
  isWordLike: boolean;
};

const THAI_STOP_WORDS = new Set([
  "ครับ",
  "ค่ะ",
  "คะ",
  "นะ",
  "นะครับ",
  "นะคะ",
  "ที่",
  "ซึ่ง",
  "และ",
  "หรือ",
  "หรือไม่",
  "ของ",
  "ใน",
  "การ",
  "ความ",
  "ให้",
  "ได้",
  "มี",
  "เป็น",
  "จะ",
  "ก็",
  "มา",
  "ไป",
  "กัน",
  "ว่า",
  "กับ",
  "แก่",
  "ต่อ",
  "เพื่อ",
  "โดย",
  "ตาม",
  "แต่",
  "จาก",
  "ถึง",
  "ยัง",
  "เคย",
  "เพิ่ง",
  "กำลัง",
  "เพียง",
  "แล้ว",
  "อยู่",
  "คือ",
  "ไม่",
  "นี้",
  "นั้น",
  "โน้น",
  "เรา",
  "คุณ",
  "ผม",
  "ฉัน",
  "เขา",
  "มัน",
  "ด้วย",
  "เลย",
  "มาก",
  "กว่า",
  "เมื่อ",
  "เพราะ",
  "ถ้า",
  "จึง",
  "ต้อง",
  "ไม่ต้อง",
  "จำเป็น",
  "ไม่จำเป็น",
  "ไม่จำเป็นต้อง",
  "แบบ",
  "เรื่อง",
  "อย่าง",
  "ทำ",
  "คน",
  "ตัว",
  "อัน",
  "สิ่ง",
  "ตอน",
  "วัน",
  "ทุกวัน",
  "ต่อไป",
  "อีกต่อไป",
  "เหมือน",
  "ธรรมดา",
  "เหลือ",
  "แค่",
  "ตัวเอง",
  "ทันทีที่",
  "the",
  "and",
  "for",
  "with",
  "to",
  "in",
  "of",
  "is",
  "on",
  "at",
  "by",
  "or",
  "as",
  "be",
  "an",
  "a",
  "it",
  "this",
  "that",
  "from",
  "are",
  "was",
  "were",
]);

const STANDALONE_FUNCTION_WORDS = new Set([
  "และ",
  "หรือ",
  "หรือไม่",
  "ที่",
  "ใน",
  "ของ",
  "กับ",
  "แต่",
  "ว่า",
  "ให้",
  "จะ",
  "ก็",
  "จาก",
  "ถึง",
  "เพื่อ",
  "โดย",
  "ตาม",
  "คือ",
  "เป็น",
  "มี",
  "ได้",
  "ครับ",
  "ค่ะ",
  "คะ",
  "นะ",
  "เลย",
  "ด้วย",
  "กัน",
  "การ",
  "ความ",
  "the",
  "and",
  "or",
  "to",
  "of",
  "in",
  "for",
  "with",
  "a",
  "an",
  "is",
  "are",
]);

const POWER_WORDS = new Set([
  "ฟรี",
  "ลับ",
  "ความลับ",
  "ด่วน",
  "สำคัญ",
  "ห้าม",
  "หยุด",
  "ระวัง",
  "เตือน",
  "เพิ่ม",
  "ลด",
  "รวย",
  "พัง",
  "ไวรัล",
  "ทะลุ",
  "ล้าน",
  "แสน",
  "หมื่น",
  "พัน",
  "เปอร์เซ็นต์",
  "เท่า",
  "ทันที",
  "กำไร",
  "ขาดทุน",
  "ยอดขาย",
  "ยอดวิว",
  "เทคนิค",
  "การตลาด",
  "สร้างแบรนด์",
  "อัตโนมัติ",
  "มืออาชีพ",
  "สรุป",
  "คุ้ม",
  "คุ้มค่า",
  "ประหยัด",
  "ฟรีๆ",
  "สำเร็จ",
  "ความสำเร็จ",
  "พลาด",
  "ผิดพลาด",
  "เปิดโปง",
  "ความจริง",
  "เบื้องหลัง",
  "จุดเปลี่ยน",
  "หักมุม",
  "คำสาป",
  "ปริศนา",
  "ตำนาน",
  "อันตราย",
  "ถูกหลอก",
  "โกง",
  "เจ๊ง",
  "รอด",
  "ตัวท็อป",
  "แกะกล่อง",
  "ป้ายยา",
  "ซื้อซ้ำ",
  "ขายดี",
  "ปิดการขาย",
  "เงินแสน",
  "เงินล้าน",
  "ดอกเบี้ย",
  "ทบต้น",
  "ภาษี",
  "โบนัส",
  "หลับลึก",
  "วินัย",
]);

const COMPOUND_POWER_ROOTS = [
  "ยอดขาย",
  "ยอดวิว",
  "กำไร",
  "ขาดทุน",
  "เทคนิค",
  "การตลาด",
  "สร้างแบรนด์",
  "อัตโนมัติ",
  "มืออาชีพ",
  "ความลับ",
  "ไวรัล",
  "ประหยัดเวลา",
  "เบื้องหลัง",
  "จุดเปลี่ยน",
  "หักมุม",
  "แกะกล่อง",
  "ป้ายยา",
  "ซื้อซ้ำ",
  "ปิดการขาย",
  "ประหยัด",
  "เงินแสน",
  "เงินล้าน",
  "ดอกเบี้ย",
  "ทบต้น",
  "หลับลึก",
  "ความสำเร็จ",
] as const;

const NUMERIC_TOKEN_RE = /[\d\u0E50-\u0E59]+(?:[.,][\d\u0E50-\u0E59]+)*(?:%|x|X|เท่า|บาท|วิ|วินาที|นาที|ชั่วโมง|ชม\.?|วัน|สัปดาห์|เดือน|ปี|คน|ข้อ|ขั้นตอน|แอป|คลิก|ซีน|เฟรม|แบบ|ล้าน|แสน|หมื่น|พัน)?|[฿$€¥]\s*[\d\u0E50-\u0E59]+/u;
const THAI_SPOKEN_QUANTITY_RE = /^(?:(?:หนึ่ง|สอง|สาม|สี่|ห้า|หก|เจ็ด|แปด|เก้า|สิบ|ยี่สิบ|สามสิบ|ห้าสิบ|ร้อย|พัน|หมื่น|แสน|ล้าน)+(?:ชั่วโมง|ชม|นาที|วินาที|วิ|วัน|สัปดาห์|เดือน|ปี|เท่า|เปอร์เซ็นต์|บาท|แอป|คลิก|ขั้นตอน|ข้อ|ซีน|เฟรม|คลิป|หัวข้อ)|คลิกเดียว|ที่เดียว|คำต่อคำ)$/u;
const UNIT_CLASSIFIER_RE = /^(?:ชั่วโมง|ชม\.?|นาที|วินาที|วิ|วัน|สัปดาห์|เดือน|ปี|บาท|เท่า|เปอร์เซ็นต์|แอป|คลิก|ขั้นตอน|ข้อ|ซีน|เฟรม|คลิป|คน|หัวข้อ)$/u;
const PURE_NUMERIC_OR_THAI_NUM_RE = /^(?:[+-]?[\d\u0E50-\u0E59]+(?:[.,][\d\u0E50-\u0E59]+)*|หนึ่ง|สอง|สาม|สี่|ห้า|หก|เจ็ด|แปด|เก้า|สิบ|ยี่สิบ|สามสิบ|ห้าสิบ|ร้อย|พัน|หมื่น|แสน|ล้าน)$/u;
const LATIN_ACRONYM_OR_TERM_RE = /^[A-Za-z][A-Za-z0-9+-]{1,}$/u;

function cleanToken(raw: string): string {
  return raw
    .replace(/[\u2060\u200B\uFEFF]/gu, "")
    .replace(/^[^\p{L}\p{M}\p{N}฿$€¥%]+|[^\p{L}\p{M}\p{N}%]+$/gu, "")
    .trim();
}

/** True when `rawToken` is a standalone Thai/English conjunction or function particle. */
export function isStandaloneSubtitleFunctionWord(rawToken: string): boolean {
  const token = cleanToken(rawToken);
  if (!token) return false;
  return STANDALONE_FUNCTION_WORDS.has(token) || STANDALONE_FUNCTION_WORDS.has(token.toLowerCase());
}

export function scoreSubtitleTokenForHighlight(rawToken: string): number {
  const token = cleanToken(rawToken);
  if (!token) return 0;

  if (NUMERIC_TOKEN_RE.test(token) || THAI_SPOKEN_QUANTITY_RE.test(token)) {
    return 100 + Math.min(15, baseGraphemeCount(token));
  }

  const lower = token.toLowerCase();
  if (THAI_STOP_WORDS.has(token) || THAI_STOP_WORDS.has(lower)) {
    return 0;
  }

  // Never highlight negated modal auxiliaries like "ไม่จำเป็น" / "ไม่ต้อง" / "ไม่ควร"
  if (/^ไม่(?:จำเป็น|ต้อง|ควร|ใช่|ค่อย|อาจ)/u.test(token)) {
    return 0;
  }

  if (POWER_WORDS.has(token) || POWER_WORDS.has(lower)) {
    return 85 + Math.min(10, baseGraphemeCount(token));
  }

  if (COMPOUND_POWER_ROOTS.some((root) => token.includes(root))) {
    return 80 + Math.min(10, baseGraphemeCount(token));
  }

  if (LATIN_ACRONYM_OR_TERM_RE.test(token) && token.length >= 2) {
    return 78 + Math.min(10, token.length);
  }

  // Restraint over randomness: ordinary verbs/nouns that are not numbers, named Latin
  // terms, or curated high-salience domain keywords receive 0 so cards never highlight
  // arbitrary words just because they are 3+ characters long.
  return 0;
}

/**
 * Given the word-segmented tokens of a caption card (where `tokenIdx` counts only
 * `isWordLike` tokens in reading order), returns the set of `tokenIdx` values (0-based
 * among word-like tokens) that should be highlighted with `accentColor`.
 */
export function selectHighlightedTokenIndices(
  tokens: readonly (HighlightableToken | string)[],
  maxHighlights = 2,
): Set<number> {
  const wordTokens: { wordIdx: number; text: string; score: number }[] = [];
  let wordIdx = 0;
  for (const rawPart of tokens) {
    const part: HighlightableToken = typeof rawPart === "string"
      ? { text: rawPart, isWordLike: rawPart.trim().length > 0 }
      : rawPart;
    if (!part.isWordLike) continue;
    const score = scoreSubtitleTokenForHighlight(part.text);
    wordTokens.push({ wordIdx, text: part.text, score });
    wordIdx += 1;
  }

  if (wordTokens.length === 0 || maxHighlights <= 0) {
    return new Set();
  }

  const candidates = wordTokens
    .filter((item) => item.score > 0 && (wordTokens.length > 1 || item.score >= 75))
    .sort((a, b) => b.score - a.score || a.wordIdx - b.wordIdx);

  if (candidates.length === 0) return new Set();

  // Highlight up to 2 tokens only when comparing two numeric/quantity anchors (score >= 100,
  // e.g. "300% ใน 7 วัน" or "สามชั่วโมง เหลือ สิบนาที"); for non-numeric power words, cap at 1
  // focal keyword per card so the subtitle never looks like random multi-colored patchwork.
  const hasMultipleNumericStats = candidates.filter((item) => item.score >= 100).length >= 2;
  const baseCap = wordTokens.length <= 2
    ? 1
    : Math.min(maxHighlights, Math.max(1, Math.floor(wordTokens.length / 2)));
  const effectiveCap = hasMultipleNumericStats ? baseCap : Math.min(1, baseCap);

  const chosen = new Set<number>();
  for (const candidate of candidates) {
    if (chosen.size >= effectiveCap) break;
    chosen.add(candidate.wordIdx);
  }

  return chosen;
}

/**
 * Expands highlighted numeric word indices to include an immediately following unit/classifier
 * token (e.g. `3` + `ชั่วโมง`, `10` + `นาที`, `7` + `วัน`) when rendered visually on a caption card,
 * so numbers and their units read as a single cohesive semantic highlight.
 */
export function expandUnitCompanionIndices(
  parts: readonly HighlightableToken[],
  highlightedWordIndices: ReadonlySet<number>,
): Set<number> {
  if (highlightedWordIndices.size === 0) return new Set();
  const expanded = new Set(highlightedWordIndices);
  const wordPartIndices: { wordIdx: number; partIdx: number; clean: string }[] = [];
  let wordIdx = 0;
  for (let i = 0; i < parts.length; i++) {
    if (!parts[i]!.isWordLike) continue;
    wordPartIndices.push({ wordIdx, partIdx: i, clean: cleanToken(parts[i]!.text) });
    wordIdx += 1;
  }
  for (let k = 0; k < wordPartIndices.length - 1; k++) {
    const cur = wordPartIndices[k]!;
    const nxt = wordPartIndices[k + 1]!;
    if (!highlightedWordIndices.has(cur.wordIdx)) continue;
    if (!PURE_NUMERIC_OR_THAI_NUM_RE.test(cur.clean)) continue;
    if (!UNIT_CLASSIFIER_RE.test(nxt.clean)) continue;
    const between = parts.slice(cur.partIdx + 1, nxt.partIdx).map((p) => p.text).join("");
    if (/^\s*$/u.test(between)) {
      expanded.add(nxt.wordIdx);
    }
  }
  return expanded;
}

/**
 * Merges adjacent currency/sign prefixes (`+`, `฿`, `$`, `€`, `¥`) and percentage suffixes (`%`)
 * into numeric word-like tokens so `Intl.Segmenter("th", { granularity: "word" })` keeps
 * `+300%` or `฿990` as a single highlightable unit without losing any characters.
 */
export function mergeNumericAffixTokens(parts: readonly HighlightableToken[]): HighlightableToken[] {
  const merged: HighlightableToken[] = [];
  for (let i = 0; i < parts.length; i++) {
    const cur = parts[i];
    const next = parts[i + 1];
    if (
      !cur.isWordLike
      && /^[+$฿€¥]+$/u.test(cur.text)
      && next?.isWordLike
      && /^[\d\u0E50-\u0E59]/u.test(next.text)
    ) {
      let combinedText = cur.text + next.text;
      let skip = 1;
      const afterNext = parts[i + 2];
      if (afterNext && !afterNext.isWordLike && /^%$/u.test(afterNext.text)) {
        combinedText += afterNext.text;
        skip = 2;
      }
      merged.push({ text: combinedText, isWordLike: true });
      i += skip;
      continue;
    }
    if (
      cur.isWordLike
      && /[\d\u0E50-\u0E59]$/u.test(cur.text)
      && next
      && !next.isWordLike
      && /^%$/u.test(next.text)
    ) {
      merged.push({ text: cur.text + next.text, isWordLike: true });
      i += 1;
      continue;
    }
    merged.push({ ...cur });
  }
  return merged;
}

/**
 * Convenience helper for tests and previews: segments a caption string using `Intl.Segmenter("th", { granularity: "word" })`
 * and returns the 1–2 highlighted keyword strings in reading order.
 */
export function extractHighlightedKeywords(text: string, maxHighlights = 2): string[] {
  const trimmed = (text || "").trim();
  if (!trimmed) return [];

  let rawParts: HighlightableToken[] = [];
  const Seg = (Intl as unknown as { Segmenter?: typeof Intl.Segmenter }).Segmenter;
  if (Seg) {
    const seg = new Seg("th", { granularity: "word" });
    for (const item of seg.segment(trimmed)) {
      rawParts.push({
        text: item.segment,
        isWordLike: item.isWordLike === true && item.segment.trim().length > 0,
      });
    }
  } else {
    const matches = trimmed.match(/\s+|[\p{L}\p{M}\p{N}]+|[^\s\p{L}\p{M}\p{N}]+/gu) ?? [];
    rawParts = matches.map((m) => ({
      text: m,
      isWordLike: /[\p{L}\p{N}]/u.test(m),
    }));
  }

  const parts = mergeNumericAffixTokens(rawParts);
  const indices = selectHighlightedTokenIndices(parts, maxHighlights);
  const words = parts.filter((p) => p.isWordLike);
  return words
    .filter((_, idx) => indices.has(idx))
    .map((w) => w.text.trim());
}
