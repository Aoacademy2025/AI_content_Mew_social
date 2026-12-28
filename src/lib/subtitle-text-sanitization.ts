/**
 * HERO-154: Pure subtitle display sanitization, Thai widow-line rebalancing,
 * and flash-card timing smoothing.
 *
 * Pure leaf module using ONLY relative imports so Remotion's webpack bundler,
 * Next.js client/server bundles, and Node worker processes all share one
 * single source of truth.
 *
 * Guarantees:
 * - Never drops or alters spoken letters, Thai marks, or digits (`[\p{L}\p{M}\p{N}]`),
 *   so HERO-147 acoustic `words[]` alignment (`normalizeCaptionLexicalText`) and
 *   Narration Master checks (`compareSubtitleContentToNarration`) stay invariant.
 * - Preserves legitimate Thai punctuation, decimals (`1.5`), clock times (`08:30 น.`),
 *   currency (`฿599`, `170,000 บาท`, `50%`, `100,000+`), repetition (`ช้า ๆ`),
 *   abbreviations (`พ.ศ.`, `กม./ชม.`), hashtags (`#1`, `#TikTok`), and quotes.
 * - Respects `cardCutBoundaries` and `loanwordSpans` / `THAI_COMPOUNDS` so a
 *   rebalanced line break never splits inside a protected loanword, compound,
 *   short proper name, or bound Thai prefix.
 */

import { DEFAULT_CARD_SUBTITLE_SIZE, baseGraphemeCount, maxCardCharsFor } from "./card-line-budget";
import { isCurrentLook, isFirstLookText, withLookText } from "./look";
import { getActiveCompounds } from "./thai-compounds";
import { getActiveLoanwords, loanwordSpans } from "./thai-loanwords";
import { motionQuantities } from "./thai-quantities";
import { cardCutBoundaries } from "./tts-timing";

const THAI_SCRIPT_CHAR = /[\u0E00-\u0E7F]/u;
const MAX_PROTECTED_TOKEN_GRAPHEMES = 8;

/** Minimum readable card duration (ms) matching HERO-151 `CARD_FLASH_MIN_MS`. */
export const SUBTITLE_FLASH_MIN_MS = 400;

// ICU/Chromium splits these common Thai compounds into fragments that are not
// acceptable visual line boundaries (for example ผลก|ระ|ทบ). Display-only:
// can only move a line break and never changes transcript timing or word offsets.
export const THAI_DISPLAY_NO_BREAK_TERMS = [
  "บรูกส์",
  "ผลกระทบ",
  "ต่อเนื่อง",
  "ทุกเรื่อง",
  "ทุกวัน",
  "วันนี้",
  "พรุ่งนี้",
  "สูตรต้นตำรับ",
  "ต้นตำรับ",
  "ไม่ได้",
  "พ่ายแพ้",
  "มองไม่เห็น",
  "หลงทาง",
  "ครีเอเตอร์",
  "เทมเพลต",
  "อัตโนมัติ",
  "รายละเอียด",
  "คำอธิบาย",
  "ภาพคำตอบ",
  "คอมเมนต์",
  "ทีละซีน",
  "ทีละเฟรม",
  "ไม่เสร็จ",
  "สักที",
  "คลิกเดียว",
  "คำต่อคำ",
  "พร้อมใช้",
  "สามชั่วโมง",
  "สิบนาที",
  "ห้าแอป",
  "หนึ่งหัวข้อ",
  "หนึ่งไอเดีย",
  "เสียงพากย์",
  "ภาพประกอบ",
  "ตั้งเวลาโพสต์",
  "มือถือ",
  "หน้ากล้อง",
  "หน้าร้าน",
  "การทำงาน",
] as const;

/** Added after `look` existed, so a design saved before it still breaks these where it did. */
const LATER_NO_BREAK_TERMS: ReadonlySet<string> = new Set(["ทุกวัน", "วันนี้", "พรุ่งนี้", "สูตรต้นตำรับ", "ต้นตำรับ", "ไม่ได้", "พ่ายแพ้"]);

// ── Cached Intl.Segmenter instances ──────────────────────────────────────────

const segmenterCache = new Map<string, Intl.Segmenter>();

function getSegmenter(
  locale: string,
  granularity: "word" | "grapheme" | "sentence",
): Intl.Segmenter | null {
  const Seg = (Intl as unknown as { Segmenter?: typeof Intl.Segmenter }).Segmenter;
  if (!Seg) return null;
  const key = `${locale}|${granularity}`;
  const cached = segmenterCache.get(key);
  if (cached) return cached;
  try {
    const seg = new Seg(locale, { granularity });
    segmenterCache.set(key, seg);
    return seg;
  } catch {
    return null;
  }
}

// ── 1. Markdown, Raw Ellipsis & Thai Spacing Sanitization ────────────────────

/**
 * Strip stray Markdown formatting (`**`, `__`, paired `*italic*`/`_italic_`,
 * heading `#`/`##`/`###`, backticks), normalize stray/leading/trailing raw
 * ellipsis (`...` / `…`), and repair Thai spacing anomalies (double spaces,
 * stray space before combining marks/tone marks, stray space after preposed
 * leading vowels) without altering any `\p{L}\p{M}\p{N}` character or
 * legitimate Thai punctuation/numbers.
 */
export function sanitizeSubtitleDisplayText(raw: string): string {
  if (typeof raw !== "string" || !raw) return "";

  let s = raw.normalize("NFC").replace(/\r\n?/g, "\n");

  // 1. Strip backticks (inline `code` or stray ``` markers) while keeping inner text verbatim.
  s = s.replace(/`+/g, "");

  // 2. Strip double-asterisk bold (**) and double-underscore bold/italic (__),
  //    including half-pairs that were split across two cards.
  s = s.replace(/\*\*|__/g, "");

  // 3. Unwrap paired single-asterisk / single-underscore Markdown emphasis
  //    (e.g. *สุขภาพและการเงิน*, _เน้นคำ_) while leaving math (2 * 3) and
  //    snake_case identifiers (my_var) untouched.
  s = s.replace(/(?<![\p{L}\p{N}*])\*([^\s*](?:[^*\n]*?[^\s*])?)\*(?![\p{L}\p{N}*])/gu, "$1");
  s = s.replace(/(?<![\p{L}\p{N}_])_([^\s_](?:[^_\n]*?[^\s_])?)_(?![\p{L}\p{N}_])/gu, "$1");

  // 4. Strip Markdown headings (# / ## / ### at line start with space/EOL, or ##..###### anywhere after whitespace/start).
  //    Preserves single hashtags like #TikTok or #1.
  s = s.replace(/(^|\n)[ \t\u00A0]*#{1,6}(?:[ \t\u00A0]+|(?=\n|$))/g, "$1");
  s = s.replace(/(^|\s)#{2,6}(?:[ \t\u00A0]+|(?=\S|$))/g, "$1");

  // 5. Normalize stray/leading/trailing ellipsis artifacts (`...`, `....`, `…`).
  //    Single decimal/abbreviation periods (1.5, 08.30, น., พ.ศ., กม./ชม.) are untouched.
  s = s.replace(/(^|\n)[ \t\u00A0]*(?:\.{3,}|…+)[ \t\u00A0]*/gu, "$1");
  //    A run of spaces or dots is read from its first one only, else a long run would be read once per sign.
  s = s.replace(/(?:(?<![ \t\u00A0])[ \t\u00A0]+)?(?:(?<!\.)\.{3,}|(?<!…)…+)(?=[ \t\u00A0]*(?:\n|$))/gu, "");
  s = s.replace(/(?:(?<![ \t\u00A0])[ \t\u00A0]+)?(?:\.{3,}|…+)[ \t\u00A0]*/gu, " ");

  // 6. Normalize horizontal whitespace (NBSP / tabs -> space) and repair Thai spacing anomalies:
  //    - stray space before Thai combining vowels / tone marks / sara am / thanthakhat
  //    - stray space right after Thai preposed leading vowels (เ แ โ ใ ไ) before Thai consonants
  //    - double/multiple horizontal spaces
  s = s.replace(/[\t\u00A0]+/g, " ");
  s = s.replace(/([^\s])[ ]+([\u0E31\u0E33-\u0E3A\u0E47-\u0E4E])/gu, "$1$2");
  s = s.replace(/([\u0E40-\u0E44])[ ]+([\u0E01-\u0E2E])/gu, "$1$2");

  const lines = s
    .split("\n")
    .map((line) => line.replace(/ {2,}/g, " ").trim())
    .filter((line) => line.length > 0);

  // A mark can meet its letter only now, when what stood between them is gone. A clip from before keeps its text.
  const clean = lines.join("\n");
  return isFirstLookText() ? clean : clean.normalize("NFC");
}

// ── 2. Protected Spans & Thai Widow-Safe Balanced Line Break ─────────────────

export type ProtectedSpan = { start: number; end: number };

/**
 * Compute merged, sorted spans that neither CSS wrapping nor forced line breaks
 * may split inside: short author-delimited Thai proper names (<= 8 graphemes),
 * `THAI_DISPLAY_NO_BREAK_TERMS`, and active `loanwordSpans` / `THAI_COMPOUNDS`.
 */
export function computeProtectedSubtitleSpans(value: string): ProtectedSpan[] {
  const graphemeSegmenter = getSegmenter("th", "grapheme");
  const wordSegmenter = getSegmenter("th", "word");
  if (!graphemeSegmenter || !wordSegmenter || !THAI_SCRIPT_CHAR.test(value)) return [];

  const spans: ProtectedSpan[] = [];
  const addSpan = (start: number, end: number) => {
    if (end > start) spans.push({ start, end });
  };

  const firstLook = isFirstLookText();
  if (!firstLook) {
    for (const match of motionQuantities(value)) addSpan(match.index!, match.index! + match[0].length);
  }

  for (const match of value.matchAll(/[^\s]+/gu)) {
    const token = match[0];
    const start = match.index;
    if (!THAI_SCRIPT_CHAR.test(token)) continue;
    const graphemeCount = Array.from(graphemeSegmenter.segment(token)).length;
    const wordLikeCount = Array.from(wordSegmenter.segment(token)).filter((part) => part.isWordLike).length;
    if (graphemeCount > 1 && graphemeCount <= MAX_PROTECTED_TOKEN_GRAPHEMES && wordLikeCount >= 2) {
      addSpan(start, start + token.length);
    }
  }

  for (const term of THAI_DISPLAY_NO_BREAK_TERMS) {
    if (firstLook && LATER_NO_BREAK_TERMS.has(term)) continue;
    let from = 0;
    let index: number;
    while ((index = value.indexOf(term, from)) !== -1) {
      addSpan(index, index + term.length);
      from = index + term.length;
    }
  }

  for (const span of loanwordSpans(value)) {
    addSpan(span.start, span.end);
  }

  spans.sort((a, b) => a.start - b.start || b.end - a.end);
  const merged: ProtectedSpan[] = [];
  for (const span of spans) {
    const previous = merged.at(-1);
    if (previous && span.start < previous.end) {
      previous.end = Math.max(previous.end, span.end);
    } else {
      merged.push({ ...span });
    }
  }
  return merged;
}

function widthOf(value: string): number {
  return baseGraphemeCount(value.replace(/\s+/gu, " ").trim());
}

/** `widthOf` of every beginning of the text, counted in one pass; the index is the length in code units. */
function widthsFromStart(chars: readonly string[]): number[] {
  const widths = [0];
  let width = 0, seen = false, gap = false;
  for (const char of chars) {
    if (/\s/u.test(char)) gap = seen;
    else {
      if (gap) width += 1;
      gap = false;
      seen = true;
      if (!/\p{Mn}/u.test(char)) width += 1;
    }
    for (let unit = 0; unit < char.length; unit += 1) widths.push(width);
  }
  return widths;
}

function thaiWordLikeCount(line: string): number {
  const seg = getSegmenter("th", "word");
  if (!seg) return line.trim() ? line.trim().split(/\s+/).length : 0;
  let count = 0;
  for (const part of seg.segment(line)) {
    if ((part as { isWordLike?: boolean }).isWordLike) count += 1;
  }
  return count;
}

/**
 * True when a 2-line split leaves a single-syllable / tiny Thai widow on line 2
 * dangling under a substantially longer line 1 (matches `ops-clip-quality-audit.ts`
 * `hasThaiWidowBottomLine`).
 */
export function isThaiWidowSplit(line1: string, line2: string): boolean {
  const prev = line1.trim();
  const last = line2.trim();
  if (!prev || !last || !THAI_SCRIPT_CHAR.test(last)) return false;
  const prevBase = baseGraphemeCount(prev);
  const lastBase = baseGraphemeCount(last);
  return prevBase >= 6 && (lastBase <= 3 || (lastBase <= 4 && thaiWordLikeCount(last) <= 1));
}

/**
 * Pick the Thai word-boundary index in `text` that most evenly balances two
 * lines within `oneLineBudget` base graphemes, refusing to split inside
 * protected loanwords/compounds/names and avoiding Thai widow bottom lines
 * whenever a non-widow boundary exists.
 */
export function chooseBalancedLineBreak(text: string, oneLineBudget: number): number | null {
  if (widthOf(text) <= oneLineBudget) return null;
  const boundaries = cardCutBoundaries(text);
  if (boundaries.length === 0) return null;
  const protectedSpans = computeProtectedSubtitleSpans(text);
  const candidates = boundaries.filter((b) => !protectedSpans.some((s) => b > s.start && b < s.end));
  if (candidates.length === 0) return null;

  const chars = Array.from(text);
  const fromStart = widthsFromStart(chars), fromEnd = widthsFromStart(chars.reverse());
  const before = (b: number) => fromStart[b], after = (b: number) => fromEnd[text.length - b];
  const diffAt = (b: number) => Math.abs(before(b) - after(b));
  const fitsBoth = candidates.filter((b) => before(b) <= oneLineBudget && after(b) <= oneLineBudget);
  const budgetPool = fitsBoth.length > 0 ? fitsBoth : candidates;
  // Only a last line of up to 4 letters can be a widow.
  const nonWidowPool = budgetPool.filter((b) => after(b) > 4 || !isThaiWidowSplit(text.slice(0, b), text.slice(b)));
  const pool = nonWidowPool.length > 0 ? nonWidowPool : budgetPool;

  const minDiff = Math.min(...pool.map(diffAt));
  const nearBest = pool.filter((b) => diffAt(b) - minDiff <= 1);
  const atSpace = (b: number) => /\s/u.test(text[b] ?? "") || /\s/u.test(text[b - 1] ?? "");
  const spaceCandidates = nearBest.filter(atSpace);
  const finalPool = spaceCandidates.length > 0 ? spaceCandidates : nearBest;
  return Math.max(...finalPool);
}

function joinThaiLinesForRebalance(line1: string, line2: string): string {
  const left = line1.trimEnd();
  const right = line2.trimStart();
  if (!left) return right;
  if (!right) return left;
  const bothThai = THAI_SCRIPT_CHAR.test(left[left.length - 1]) && THAI_SCRIPT_CHAR.test(right[0]);
  return bothThai ? `${left}${right}` : `${left} ${right}`;
}

function rebalanceExplicitWidowTwoLine(
  line1: string,
  line2: string,
  oneLineBudget: number,
): string | null {
  if (!isThaiWidowSplit(line1, line2)) return null;
  const joined = joinThaiLinesForRebalance(line1, line2);
  const totalWidth = widthOf(joined);

  // Case 1: Combined text overflows one line → run the balanced non-widow chooser.
  if (totalWidth > oneLineBudget) {
    const cut = chooseBalancedLineBreak(joined, oneLineBudget);
    if (cut !== null) {
      const before = joined.slice(0, cut).trimEnd();
      const after = joined.slice(cut).trimStart();
      if (before && after && !isThaiWidowSplit(before, after)) {
        return `${before}\n${after}`;
      }
    }
    return null;
  }

  // Case 2: Combined text fits one line, but author/pipeline had an explicit 2-line
  // break leaving a tiny widow on line 2. Try pulling word(s) down from line 1 at a
  // safe boundary so it stays a balanced 2-line card with zero widow.
  const boundaries = cardCutBoundaries(joined);
  const protectedSpans = computeProtectedSubtitleSpans(joined);
  const safe = boundaries.filter((b) => (
    b < line1.length
    && !protectedSpans.some((s) => b > s.start && b < s.end)
  ));
  const valid = safe.filter((b) => {
    const before = joined.slice(0, b).trimEnd();
    const after = joined.slice(b).trimStart();
    if (!before || !after) return false;
    const w1 = widthOf(before);
    const w2 = widthOf(after);
    return w1 >= 4 && w1 <= oneLineBudget && w2 <= oneLineBudget && !isThaiWidowSplit(before, after);
  });

  if (valid.length > 0) {
    const diffAt = (b: number) => Math.abs(widthOf(joined.slice(0, b)) - widthOf(joined.slice(b)));
    const minDiff = Math.min(...valid.map(diffAt));
    const nearBest = valid.filter((b) => diffAt(b) - minDiff <= 1);
    const atSpace = (b: number) => /\s/u.test(joined[b] ?? "") || /\s/u.test(joined[b - 1] ?? "");
    const spaceCandidates = nearBest.filter(atSpace);
    const chosen = Math.max(...(spaceCandidates.length > 0 ? spaceCandidates : nearBest));
    const before = joined.slice(0, chosen).trimEnd();
    const after = joined.slice(chosen).trimStart();
    if (before && after) return `${before}\n${after}`;
  }

  // Case 3: No safe 2-line non-widow split exists (e.g. one protected loanword + "นะ"),
  // and the combined text fits comfortably on a single line → collapse to 1 clean line.
  return joined;
}

const balancedWrapCache = new Map<string, string>();
const BALANCED_WRAP_CACHE_MAX = 256;
let cachedLoanwordsRef: string[] | null = null;
let cachedCompoundsRef: string[] | null = null;

function ensureWrapCacheFresh(): void {
  const activeLoanwords = getActiveLoanwords();
  const activeCompounds = getActiveCompounds();
  if (cachedLoanwordsRef !== activeLoanwords || cachedCompoundsRef !== activeCompounds) {
    balancedWrapCache.clear();
    cachedLoanwordsRef = activeLoanwords;
    cachedCompoundsRef = activeCompounds;
  }
}

/**
 * Balance a subtitle card to at most two Thai-widow-free lines at `subtitleSize`.
 * - Single-line text that fits `maxCardCharsFor(subtitleSize)` is returned untouched.
 * - Single-line text exceeding one line gets a balanced, widow-free `\n` at a safe
 *   word/loanword boundary. Text for more than two lines is left to the browser's balanced wrap.
 * - Manual multi-line text is preserved UNLESS it is a 2-line card with a Thai
 *   single-syllable widow on line 2, in which case it is rebalanced cleanly.
 */
export function balanceThaiTwoLineWrap(
  text: string,
  subtitleSize: number = DEFAULT_CARD_SUBTITLE_SIZE,
): string {
  if (!text) return text;
  ensureWrapCacheFresh();
  const cacheKey = `${isFirstLookText() ? "first" : ""}${subtitleSize}\u0000${text}`;
  const cached = balancedWrapCache.get(cacheKey);
  if (cached !== undefined) return cached;

  const budget = maxCardCharsFor(subtitleSize);
  let result = text;

  if (text.includes("\n")) {
    const lines = text.replace(/\r\n?/g, "\n").split("\n").map((l) => l.trim()).filter(Boolean);
    if (lines.length === 2 && isThaiWidowSplit(lines[0], lines[1])) {
      const rebalanced = rebalanceExplicitWidowTwoLine(lines[0], lines[1], budget);
      if (rebalanced !== null) result = rebalanced;
    }
  } else if (isFirstLookText() || widthOf(text) <= 2 * budget + 1) {
    const cut = chooseBalancedLineBreak(text, budget);
    if (cut !== null) {
      const before = text.slice(0, cut).replace(/\s+$/u, "");
      const after = text.slice(cut).replace(/^\s+/u, "");
      // More than two lines: one break in the middle would leave a short line there. The check
      // above says the same for a text that cannot fit, whatever the cut.
      const isLonger = !isFirstLookText() && Math.max(widthOf(before), widthOf(after)) > budget;
      if (before && after && !isLonger) result = `${before}\n${after}`;
    }
  }

  if (balancedWrapCache.size >= BALANCED_WRAP_CACHE_MAX) {
    const oldest = balancedWrapCache.keys().next().value;
    if (oldest !== undefined) balancedWrapCache.delete(oldest);
  }
  balancedWrapCache.set(cacheKey, result);
  return result;
}

/**
 * Full display-text pipeline for subtitle cards / `keywordPopups`:
 * 1. Sanitize stray Markdown, raw ellipsis, and Thai spacing anomalies.
 * 2. Balance 2-line Thai wrapping and eliminate single-syllable widow lines.
 */
export function formatSubtitleCardDisplayText(
  text: string,
  subtitleSize: number = DEFAULT_CARD_SUBTITLE_SIZE,
): string {
  const cleaned = sanitizeSubtitleDisplayText(text);
  if (!cleaned) return "";
  return balanceThaiTwoLineWrap(cleaned, subtitleSize);
}

/** A caption as the file draws it. `source`: its text without the line break that was put in for display. */
export function subtitleCardText(raw: string, size: number | undefined, look: unknown): { text: string; source?: string } {
  return withLookText(look, () => {
    const text = formatSubtitleCardDisplayText(raw, size), source = sanitizeSubtitleDisplayText(raw);
    return { text, ...(isCurrentLook(look) && source !== text ? { source } : {}) };
  });
}

// ── 3. Safe Flash-Card (<400ms) Timing Smoothing ─────────────────────────────

type TimedWordFrameLike = {
  word: string;
  startFrame: number;
  endFrame: number;
};

type PopupTimingLike = {
  start: number;
  end: number;
  words?: TimedWordFrameLike[];
};

/** Changes the words in place. Give it words of its own. */
function clampPopupWordsToSpan({ words, start, end }: PopupTimingLike): void {
  if (!Array.isArray(words)) return;
  const maxStart = Math.max(start, end - 1);
  for (const w of words) {
    const ws = Math.min(maxStart, Math.max(start, Math.round(w.startFrame)));
    w.endFrame = Math.min(end, Math.max(ws + 1, Math.round(w.endFrame)));
    w.startFrame = ws;
  }
}

/**
 * Puts captions one after another inside the clip: each starts when the one before it is over and
 * lasts at least a frame, with room kept for the ones that follow. `null` = no room left for this one.
 */
export function queuePopupTimings(
  times: readonly { start: number; end: number }[],
  durationInFrames: number,
): ({ start: number; end: number } | null)[] {
  const keepsRoom = durationInFrames >= times.length;
  let cursor = 0;
  return times.map((time, i) => {
    if (cursor >= durationInFrames) return null;
    const maxEnd = keepsRoom ? durationInFrames - (times.length - 1 - i) : durationInFrames;
    const start = Math.min(Math.max(cursor, time.start), Math.max(cursor, maxEnd - 1));
    cursor = Math.min(Math.max(time.end, start + 1), maxEnd);
    return { start, end: cursor };
  });
}

/**
 * Prevent unintentional `<400ms` flash cards in `keywordPopups` without creating
 * timestamp overlaps or breaking speech sync:
 *  1. First extend into trailing silence gap (keeps speech onset exact).
 *  2. Next extend into leading silence gap.
 *  3. If tightly packed and still below floor, borrow the remaining deficit from
 *     adjacent cards that have slack above the floor (`prev` tail first, then `next` head).
 *
 * When every popup already meets `minFlashMs`, returns the input timings unchanged.
 */
export function smoothFlashPopupTimings<T extends PopupTimingLike>(
  popups: readonly T[],
  durationInFrames: number,
  fps = 30,
  minFlashMs = SUBTITLE_FLASH_MIN_MS,
): T[] {
  if (popups.length === 0) return [];
  const safeFps = Number.isFinite(fps) && fps > 0 ? fps : 30;
  const totalFrames = Math.max(1, Math.round(Number(durationInFrames) || 1));
  const minFrames = Math.max(1, Math.ceil((minFlashMs / 1_000) * safeFps));

  // Fast path: if every popup already meets the floor and is monotonic, preserve verbatim.
  const allOk = popups.every((p, idx) => (
    p.end - p.start >= minFrames
    && p.start >= 0
    && p.end <= totalFrames
    && (idx === 0 || p.start >= popups[idx - 1].end)
  ));
  if (allOk) return popups.map((p) => ({ ...p }));

  const out: T[] = popups.map((p) => (Array.isArray(p.words) ? { ...p, words: p.words.map((w) => ({ ...w })) } : { ...p }));

  // Pass 1: Extend short cards into free trailing / leading gaps (zero neighbor impact).
  for (let i = 0; i < out.length; i += 1) {
    const p = out[i];
    let deficit = minFrames - (p.end - p.start);
    if (deficit <= 0) continue;

    const nextStart = i + 1 < out.length ? out[i + 1].start : totalFrames;
    const trailingGap = Math.max(0, nextStart - p.end);
    if (trailingGap > 0) {
      const addEnd = Math.min(deficit, trailingGap);
      p.end += addEnd;
      deficit -= addEnd;
    }

    if (deficit > 0) {
      const prevEnd = i > 0 ? out[i - 1].end : 0;
      const leadingGap = Math.max(0, p.start - prevEnd);
      if (leadingGap > 0) {
        const addStart = Math.min(deficit, leadingGap);
        p.start -= addStart;
      }
    }
  }

  // Pass 2: Borrow bounded slack from earlier cards (shifting any intervening run
  // left) first so following speech onsets stay on beat, then from later cards if needed.
  // No card before `dry` has a gap or slack left.
  let dry = 0;
  // A card can move thousands of times. Of several moves in one direction only the first and the last
  // one decide where its words end up, and the last one of all is made up for below.
  const moved: ("left" | "right" | undefined)[] = [];
  const move = (card: number, to: "left" | "right", start: number, end: number) => {
    const isNewWay = moved[card] !== to;
    if (isNewWay && moved[card]) clampPopupWordsToSpan(out[card]);
    out[card].start += start;
    out[card].end += end;
    if (isNewWay) clampPopupWordsToSpan(out[card]);
    moved[card] = to;
  };
  for (let i = 0; i < out.length; i += 1) {
    const p = out[i];
    let deficit = minFrames - (p.end - p.start);
    if (deficit <= 0) continue;
    if (moved[i]) clampPopupWordsToSpan(p);
    moved[i] = undefined;

    // 2a. Reclaim free gap or slack backwards across earlier cards (preserving >= minFrames on every donor).
    for (let j = i - 1; j >= dry && deficit > 0; j -= 1) {
      const donor = out[j];
      const freeGap = Math.max(0, out[j + 1].start - donor.end);
      const slack = Math.max(0, (donor.end - donor.start) - minFrames);
      const avail = freeGap + slack;
      if (avail <= 0) continue;
      const take = Math.min(deficit, avail);
      const fromDonor = Math.max(0, take - freeGap);
      if (fromDonor > 0) move(j, "left", 0, -fromDonor);
      for (let k = j + 1; k < i; k += 1) move(k, "left", -take, -take);
      p.start -= take;
      deficit -= take;
    }

    if (deficit > 0) dry = i;

    // 2b. If still short (e.g. near clip start), reclaim free gap or slack forwards from later cards.
    for (let j = i + 1; j < out.length && deficit > 0; j += 1) {
      const donor = out[j];
      const freeGap = Math.max(0, donor.start - out[j - 1].end);
      const slack = Math.max(0, (donor.end - donor.start) - minFrames);
      const avail = freeGap + slack;
      if (avail <= 0) continue;
      const take = Math.min(deficit, avail);
      const fromDonor = Math.max(0, take - freeGap);
      if (fromDonor > 0) move(j, "right", fromDonor, 0);
      for (let k = j - 1; k > i; k -= 1) move(k, "right", take, take);
      p.end += take;
      deficit -= take;
    }
    // Both ways were read to the end: no later card finds anything either.
    if (deficit > 0) break;
  }

  // Clamp any adjusted words arrays and verify monotonic bounds.
  for (const p of out) clampPopupWordsToSpan(p);

  return out;
}

/**
 * Server-boundary safety net for raw `subtitleOverlayConfig.keywordPopups` /
 * `shortVideoConfig.keywordPopups` arrays arriving at `/api/videos/render`:
 * sanitizes text, balances Thai widow lines, drops blank entries, smooths
 * `<400ms` flash cards, and recomputes `contiguousPrev`/`contiguousNext`.
 */
export function sanitizeSubtitleOverlayPopups<T extends Record<string, unknown>>(
  rawPopups: readonly T[],
  durationInFrames: number,
  fps = 30,
  defaultSize = DEFAULT_CARD_SUBTITLE_SIZE,
  /** The design's `look`. Left out: the current word rules. */
  design?: { look?: unknown },
): T[] {
  if (!Array.isArray(rawPopups) || rawPopups.length === 0) return [];
  const totalFrames = Math.max(1, Math.round(Number(durationInFrames) || 1));

  type CleanedPopup = T & { start: number; end: number; text: string; words?: TimedWordFrameLike[] };
  const cleaned: CleanedPopup[] = [];
  let cursor = 0;

  for (const item of rawPopups) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const rawText = typeof item.text === "string" ? item.text : "";
    const rawSize = typeof item.size === "number" && Number.isFinite(item.size) && item.size > 0
      ? item.size
      : defaultSize;
    const text = design ? withLookText(design.look, () => formatSubtitleCardDisplayText(rawText, rawSize)) : formatSubtitleCardDisplayText(rawText, rawSize);
    if (!text) continue;

    const rawStart = Number(item.start);
    const rawEnd = Number(item.end);
    if (!Number.isFinite(rawStart) || !Number.isFinite(rawEnd)) continue;
    if (cursor >= totalFrames) break;
    const start = Math.min(Math.max(0, Math.round(rawStart), cursor), totalFrames - 1);
    const end = Math.min(Math.max(Math.round(rawEnd), start + 1), totalFrames);
    if (end <= start) continue;

    const rawWords = Array.isArray(item.words) ? (item.words as TimedWordFrameLike[]) : undefined;
    const cleanedWords = rawWords?.map((w) => ({
      ...w,
      word: sanitizeSubtitleDisplayText(typeof w.word === "string" ? w.word : "") || w.word,
    }));

    cleaned.push({
      ...item,
      text,
      start,
      end,
      ...(cleanedWords ? { words: cleanedWords } : {}),
    });
    cursor = end;
  }

  const smoothed = smoothFlashPopupTimings(cleaned, totalFrames, fps);
  return smoothed.map((popup, idx) => {
    const prev = idx > 0 ? smoothed[idx - 1] : undefined;
    const next = idx + 1 < smoothed.length ? smoothed[idx + 1] : undefined;
    const contiguousPrev = prev ? popup.start - prev.end <= 2 : false;
    const contiguousNext = next ? next.start - popup.end <= 2 : false;
    const out = { ...popup } as Record<string, unknown>;
    if (contiguousPrev) out.contiguousPrev = true;
    else delete out.contiguousPrev;
    if (contiguousNext) out.contiguousNext = true;
    else delete out.contiguousNext;
    return out as T;
  });
}
