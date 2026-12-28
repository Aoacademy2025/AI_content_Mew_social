import React from "react";
import type { SubtitleStylePreset, SubtitleTextEffect } from "./types";
import { renderFirstLookSubtitle } from "./first-look-captions";
import { baseGraphemeCount } from "../lib/card-line-budget";
import { isCurrentLook, isFirstLookText, withLookText, type Look } from "../lib/look";
import { TURNED_WIDTH_OF_LINE } from "../lib/caption-holds";
import { cardCutBoundaries, wordBoundaries } from "../lib/tts-timing";
import { isCaptionWordPair, sentenceCutCost } from "../lib/word-caption-groups";
import { getActiveLoanwords } from "../lib/thai-loanwords";
import { getActiveCompounds } from "../lib/thai-compounds";
import {
  balanceThaiTwoLineWrap,
  chooseBalancedLineBreak,
  computeProtectedSubtitleSpans,
  sanitizeSubtitleDisplayText,
} from "../lib/subtitle-text-sanitization";
import {
  expandUnitCompanionIndices,
  isThingWithModifier,
  isStandaloneSubtitleFunctionWord,
  mergeNumericAffixTokens,
  selectHighlightedTokenIndices,
  tintNamedColors,
} from "../lib/subtitle-keyword-highlight";

/**
 * Single source of truth for subtitle rendering.
 *
 * Used in BOTH:
 *   - Client preview overlay (video-editor /page.tsx, subtitle-renderer.tsx)
 *   - Remotion render passes (ShortVideoComposition, SubtitleOverlayComposition)
 *
 * What you see in preview IS what gets burned into the MP4.
 *
 * No `remotion` package imports — safe to call from a browser component.
 * `frame` and `captionDurFrames` are only used by frame-based text effects
 * (glow-pulse / highlight / karaoke / typewriter); pass 0 / 1 from preview
 * for the "static" look that matches the resting frame.
 */

// Parse a hex color (#rgb or #rrggbb) to RGB channels. "#fff" shorthand IS expanded;
// any other non-hex value ("rgb(...)", named colors) falls back to white instead of
// making parseInt() return NaN — which would yield an invalid "rgba(...,NaN,...)"
// textShadow that Chromium silently drops at render time. subtitleColor reaches here
// unvalidated from the render API, so this normalization is the safety net.
export function hexToRgb(color: string): { r: number; g: number; b: number } {
  let hex = (color || "").trim().replace(/^#/, "");
  if (/^[0-9a-fA-F]{3}$/.test(hex)) hex = hex.split("").map((c) => c + c).join("");
  if (!/^[0-9a-fA-F]{6}$/.test(hex)) hex = "ffffff";
  return {
    r: parseInt(hex.slice(0, 2), 16),
    g: parseInt(hex.slice(2, 4), 16),
    b: parseInt(hex.slice(4, 6), 16),
  };
}

// ── Intl.Segmenter singleton ────────────────────────────────────────────────
// Constructing a Segmenter loads ICU word-break data and is expensive.
// segmentWords runs on EVERY subtitle render — in the editor preview that is
// 60×/sec during karaoke/highlight playback — so cache one instance per
// locale+granularity at module level instead of constructing per call.
const segmenterCache = new Map<string, Intl.Segmenter>();

export function getSegmenter(locale: string, granularity: "word" | "grapheme" | "sentence"): Intl.Segmenter | null {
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

export const WORD_JOINER = "\u2060";
const ZERO_WIDTH_SPACE = "\u200B";
// Every real Thai word, loanword (longest curated entry is ~12 graphemes),
// compound, or bound-prefix unit fits comfortably within 20 graphemes. Longer
// unsegmented runs (e.g. gibberish "กกกก..." > 20 graphemes) stay open to
// overflow-wrap safety rather than becoming an artificially giant unbreakable run.
const MAX_PROTECTED_SEGMENT_GRAPHEMES = 20;
export const THAI_SCRIPT_CHAR = /[\u0E00-\u0E7F]/u;
const NONSPACING_MARK = /\p{Mn}/u;
const WIDE_LATIN_CHAR = /[A-Z@#%&+=~_]/;

const computeProtectedSpans = computeProtectedSubtitleSpans;

/**
 * Chromium's Thai dictionary may consider a transliterated proper name such as
 * "อัลลัน" to be two valid line-break segments ("อัล" + "ลัน"). Protect
 * short, author-delimited tokens with WORD JOINER so a name never breaks in the
 * middle. Longer unspaced Thai phrases remain available to ICU word wrapping.
 */
export function protectSubtitleWordBreaks(value: string): string {
  const merged = computeProtectedSpans(value);
  if (merged.length === 0) return value;
  const graphemeSegmenter = getSegmenter("th", "grapheme")!;

  const graphemes = Array.from(graphemeSegmenter.segment(value));
  const firstLook = isFirstLookText();
  let spanIndex = 0;
  let output = "";
  for (let index = 0; index < graphemes.length; index++) {
    const current = graphemes[index];
    const next = graphemes[index + 1];
    while (spanIndex < merged.length && current.index >= merged[spanIndex].end) spanIndex++;
    const span = merged[spanIndex];
    const bound = span && next && current.index >= span.start && next.index < span.end;
    // Chromium can still wrap an ordinary space flanked by WORD JOINERs.
    // Use a nonbreaking space only for display, keeping the number intact
    // as a separate karaoke token (including its decimal separators).
    output += bound && current.segment === " " && !firstLook ? "\u00A0" : current.segment;
    if (bound && firstLook) output += WORD_JOINER;
    else if (bound
      && !/^\s/u.test(next.segment)
      && !(/[\p{N}.,]$/u.test(current.segment) && /^[\p{N}.,]/u.test(next.segment))) output += WORD_JOINER;
  }
  return output;
}

const segmentedThaiDisplayCache = new Map<string, string>();
const SEGMENTED_THAI_DISPLAY_CACHE_MAX = 256;
let cachedLoanwordsRef: string[] | null = null;
let cachedCompoundsRef: string[] | null = null;

function ensureSegmentedCacheFresh() {
  const activeLoanwords = getActiveLoanwords();
  const activeCompounds = getActiveCompounds();
  if (cachedLoanwordsRef !== activeLoanwords || cachedCompoundsRef !== activeCompounds) {
    segmentedThaiDisplayCache.clear();
    tokenLinesCache.clear();
    plateBreaks.clear();
    cachedLoanwordsRef = activeLoanwords;
    cachedCompoundsRef = activeCompounds;
  }
}

function segmentThaiDisplayLine(line: string): string {
  if (!THAI_SCRIPT_CHAR.test(line)) return line;
  const graphemeSegmenter = getSegmenter("th", "grapheme");
  if (!graphemeSegmenter) return line;

  const protectedSpans = computeProtectedSpans(line);
  // A caption never ends between "3" and "เทคนิค", but a line may, and each side is a word to protect.
  const spaces = isFirstLookText() ? [] : [...line.matchAll(/(?<=\S)\s+(?=\S)/gu)].map((gap) => gap.index + gap[0].length);
  const safeCuts = [...new Set([...cardCutBoundaries(line, TURNED_WIDTH_OF_LINE), ...spaces])].sort((a, b) => a - b).filter(
    (cut) => !protectedSpans.some((span) => cut > span.start && cut < span.end),
  );
  const edges = [0, ...safeCuts, line.length];
  const parts: string[] = [];

  for (let i = 0; i < edges.length - 1; i++) {
    const seg = line.slice(edges[i], edges[i + 1]);
    if (!seg) continue;
    if (!THAI_SCRIPT_CHAR.test(seg)) {
      parts.push(seg);
      continue;
    }
    const leading = seg.match(/^\s*/u)?.[0] ?? "";
    const trailing = seg.match(/\s*$/u)?.[0] ?? "";
    const core = seg.slice(leading.length, seg.length - trailing.length);
    if (!core) {
      parts.push(seg);
      continue;
    }
    if (/\s/u.test(core)) {
      parts.push(leading + protectSubtitleWordBreaks(core) + trailing);
      continue;
    }
    const graphemes = Array.from(graphemeSegmenter.segment(core), (part) => part.segment);
    if (graphemes.length > 1 && graphemes.length <= MAX_PROTECTED_SEGMENT_GRAPHEMES) {
      parts.push(leading + graphemes.join(WORD_JOINER) + trailing);
    } else {
      parts.push(leading + protectSubtitleWordBreaks(core) + trailing);
    }
  }

  let output = "";
  for (let i = 0; i < parts.length; i++) {
    const prev = i > 0 ? parts[i - 1] : "";
    const curr = parts[i];
    if (
      i > 0
      && !/\s$/u.test(prev)
      && !/^\s/u.test(curr)
      && (THAI_SCRIPT_CHAR.test(prev) || THAI_SCRIPT_CHAR.test(curr))
    ) {
      output += ZERO_WIDTH_SPACE;
    }
    output += curr;
  }
  return output;
}

/**
 * Segment Thai display text along the shared subtitle word/loanword/compound
 * boundary rules (`Intl.Segmenter` + `cardCutBoundaries` + `computeProtectedSpans`):
 *   - Joins graphemes inside each safe Thai word/loanword/compound/bound-prefix
 *     unit with WORD JOINER (U+2060) so Chromium never splits mid-word.
 *   - Inserts ZERO WIDTH SPACE (U+200B) at safe unspaced Thai word boundaries
 *     (including between adjacent protected loanwords such as อัลกอริทึม|แพลตฟอร์ม).
 *   - Preserves manual newlines and every authored character verbatim when
 *     invisible layout controls (U+2060 / U+200B) are stripped and display
 *     nonbreaking spaces in quantities are converted back to spaces.
 */
export function segmentThaiDisplayWordBreaks(value: string): string {
  if (!value || !THAI_SCRIPT_CHAR.test(value)) return value;
  ensureSegmentedCacheFresh();
  const cacheKey = isFirstLookText() ? `first:${value}` : value;
  const cached = segmentedThaiDisplayCache.get(cacheKey);
  if (cached !== undefined) return cached;

  const result = value
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map(segmentThaiDisplayLine)
    .join("\n");

  if (segmentedThaiDisplayCache.size >= SEGMENTED_THAI_DISPLAY_CACHE_MAX) {
    const oldest = segmentedThaiDisplayCache.keys().next().value;
    if (oldest !== undefined) segmentedThaiDisplayCache.delete(oldest);
  }
  segmentedThaiDisplayCache.set(cacheKey, result);
  return result;
}

function estimatedTokenBaseWidth(token: string): number {
  let width = 0;
  for (const ch of token.normalize("NFC")) {
    if (NONSPACING_MARK.test(ch)) continue;
    if (THAI_SCRIPT_CHAR.test(ch)) {
      width += 1;
    } else if (WIDE_LATIN_CHAR.test(ch)) {
      // Bold uppercase Latin / wide symbols can approach ~1.8x the 0.47em
      // Thai base glyph estimate used by maxCardCharsFor().
      width += 1.8;
    } else {
      width += 1.35;
    }
  }
  return width;
}

/**
 * True only when `value` contains a single unbreakable token (after whitespace
 * and safe Thai word-boundary segmentation) wider than `oneLineBudget` Thai
 * base graphemes. Keeps `overflowWrap: "normal"` for normal Thai/mixed text and
 * activates `overflowWrap: "break-word"` solely as overflow safety for extreme
 * unbreakable tokens (long unbroken URLs, Latin words, or gibberish runs).
 */
export function hasExtremeUnbreakableToken(value: string, oneLineBudget: number): boolean {
  if (!value.trim() || !Number.isFinite(oneLineBudget) || oneLineBudget <= 0) return false;
  for (const line of value.replace(/\r\n?/g, "\n").split("\n")) {
    if (!line.trim()) continue;
    const hasThai = THAI_SCRIPT_CHAR.test(line);
    const protectedSpans = hasThai ? computeProtectedSpans(line) : [];
    const cuts = hasThai
      ? cardCutBoundaries(line, TURNED_WIDTH_OF_LINE).filter(
          (cut) => !protectedSpans.some((span) => cut > span.start && cut < span.end),
        )
      : [];
    const edges = [0, ...cuts, line.length];
    for (let i = 0; i < edges.length - 1; i++) {
      const piece = line.slice(edges[i], edges[i + 1]);
      for (const token of piece.split(/\s+/u)) {
        if (!token) continue;
        // Hyphens and slashes remain soft-wrap points in non-Thai tokens under
        // word-break: keep-all; inspect each indivisible sub-run.
        const subTokens = THAI_SCRIPT_CHAR.test(token) ? [token] : token.split(/[-/]+/u);
        for (const sub of subTokens) {
          if (sub && estimatedTokenBaseWidth(sub) > oneLineBudget) return true;
        }
      }
    }
  }
  return false;
}

// ── Display-time balanced line break (T2 + HERO-154 Thai widow elimination) ─────────
// Shared with `src/lib/subtitle-text-sanitization.ts` so live preview, Remotion burn,
// and persisted `keywordPopups` use the exact same balanced, widow-free line breaks.
export { chooseBalancedLineBreak };

export function applyDisplayLineBreak(text: string, size: number): string {
  ensureSegmentedCacheFresh();
  return balanceThaiTwoLineWrap(text, size);
}

// Tokenize for per-word effects (highlight / karaoke) without losing any source
// characters. Separators stay in the output but do not participate in timing.
// Thai is written WITHOUT spaces between words, so a naive `split(/\s+/)`
// returns the whole line as one token → the entire caption highlights at once
// (illegible yellow-on-yellow block). Use Intl.Segmenter to split Thai into
// real words; it also handles spaced scripts (English) correctly.
export type TokenPart = { text: string; isWordLike: boolean };

// Helpers that are said together with the word after them (ที่บ้าน, ไม่ได้, สักนิด) ...
const THAI_LEANS_ON_NEXT = new Set((
  "ที่ ทีละ ก็ จะ ให้ ใน แต่ และ หรือ ของ ได้ ไม่ แค่ ว่า กับ จาก ถึง การ ความ ผู้ นัก "
  + "บน ใต้ โดย เพื่อ เมื่อ ถ้า ซึ่ง คือ เป็น อย่า ห้าม ต้อง ควร อยาก เคย ยัง กำลัง ค่อย จึง สัก ทุก อีก ช่วย ลอง ชาว ไป มา"
).split(" "));
// ... and with the word before them (ยกขึ้น, พักไว้, เสร็จแล้ว).
const THAI_LEANS_ON_PREVIOUS = new Set((
  "ครับ ค่ะ คะ นะ เลย ด้วย เอง กัน ขึ้น ลง เข้า ออก ไป มา ไว้ อยู่ แล้ว ได้ นี้ นั้น นี่ ไหม มั้ย ล่ะ สิ เถอะ หน่อย นิด มาก จ๋า"
).split(" "));
// "หนูจ๋า | มาลอยกระทง": whoever is called has been named, and what follows is said to them.
const THAI_CALLS = /จ๋า$/u;
// A longer run is a phrase, not a word.
const MAX_SPOKEN_WORD_GRAPHEMES = 10;

const WORD_CONTROL_CHAR = /[\u2060\u200B\uFEFF]/u;

export function stripWordControls(raw: string): string {
  return raw.replace(/[\u2060\u200B\uFEFF]/gu, "").trim();
}

/**
 * Joins a one-syllable helper to the word it is said with, and a thing to the word that ends
 * its name (ชา|ร้อน), so word-by-word effects stop on what a listener hears as one word.
 * Never joins across a space or into a number.
 */
function mergeUnspacedThaiParticles(parts: TokenPart[]): TokenPart[] {
  const units = parts.map((part) => {
    const clean = stripWordControls(part.text);
    return {
      ...part, clean, last: clean, helper: THAI_LEANS_ON_NEXT.has(clean),
      joins: part.isWordLike && THAI_SCRIPT_CHAR.test(clean) && !/\p{N}/u.test(clean),
    };
  });
  const pass = (bound: (left: typeof units[number], right: typeof units[number]) => boolean) => {
    for (let i = 0; i < units.length - 1;) {
      const left = units[i]!, right = units[i + 1]!;
      if (!left.joins || !right.joins || baseGraphemeCount(left.clean + right.clean) > MAX_SPOKEN_WORD_GRAPHEMES || !bound(left, right)) {
        i++;
        continue;
      }
      units.splice(i, 2, {
        ...left, text: left.text + WORD_JOINER + right.text, clean: left.clean + right.clean,
        last: right.last, helper: left.helper && right.helper,
      });
    }
  };
  pass((left, right) => isThingWithModifier(left.clean, right.clean));
  pass((left, right) => THAI_LEANS_ON_PREVIOUS.has(right.clean) && !THAI_CALLS.test(left.last)
    && (!left.helper || THAI_LEANS_ON_PREVIOUS.has(left.last)));
  pass((left) => left.helper);
  return units.map(({ text, isWordLike }) => ({ text, isWordLike }));
}

/** Joins the pieces of one spoken word: dictionary compounds (ผิด|หวัง) and a word with its ๆ. */
function mergeWordPieces(parts: TokenPart[]): TokenPart[] {
  const out: TokenPart[] = [];
  for (const part of parts) {
    const last = out.at(-1);
    if (part.isWordLike && last?.isWordLike
      && isCaptionWordPair(stripWordControls(last.text), stripWordControls(part.text))) {
      last.text += part.text;
      continue;
    }
    if (stripWordControls(part.text) === "ๆ") {
      const spaced = Boolean(last && !last.isWordLike && !stripWordControls(last.text));
      const word = spaced ? out.at(-2) : last;
      if (word?.isWordLike) {
        if (spaced) word.text += out.pop()!.text;
        word.text += part.text;
        continue;
      }
    }
    out.push({ ...part });
  }
  return out;
}

// Reads words from the same boundaries as the narration clock, so a short card is never lit
// as one block and each lit word is a word the voice timing knows. `s` may already hold
// layout controls; they stay attached to the characters they follow.
function segmentParts(s: string, mergeParticles = true): TokenPart[] {
  let plain = "";
  const sourceAt: number[] = [];
  for (let i = 0; i < s.length; i++) {
    if (WORD_CONTROL_CHAR.test(s[i])) continue;
    sourceAt.push(i);
    plain += s[i];
  }
  sourceAt.push(s.length);
  const out: TokenPart[] = [];
  const add = (from: number, to: number, isWordLike: boolean) => {
    if (to > from) out.push({ text: s.slice(from === 0 ? 0 : sourceAt[from], sourceAt[to]), isWordLike });
  };
  const bounds = plain ? wordBoundaries(plain) : [];
  for (let i = 0; i < bounds.length - 1; i++) {
    const piece = plain.slice(bounds[i], bounds[i + 1]);
    const core = /[\p{L}\p{N}](?:[^]*[\p{L}\p{M}\p{N}])?/u.exec(piece);
    const start = bounds[i] + (core ? core.index : piece.length);
    const end = core ? start + core[0].length : bounds[i + 1];
    add(bounds[i], start, false);
    if (core) add(start, end, true);
    add(end, bounds[i + 1], false);
  }
  if (out.length > 0) {
    const words = mergeWordPieces(mergeNumericAffixTokens(out));
    return mergeParticles ? mergeUnspacedThaiParticles(words) : words;
  }

  const pieces = s.match(/\s+|[\p{L}\p{M}\p{N}]+|[^\s\p{L}\p{M}\p{N}]+/gu) ?? [];
  return mergeNumericAffixTokens(
    pieces.map((part) => ({
      text: part,
      isWordLike: /[\p{L}\p{N}]/u.test(part),
    })),
  );
}

export type TokenLine = { parts: TokenPart[] };

export function splitManualLines(s: string): string[] {
  return s.replace(/\r\n?/g, "\n").split("\n");
}

/**
 * Configured subtitle sizing is the approved default for ticket #356: the size
 * control is authoritative and wrapping handles longer cards. Keep the previous
 * staircase available only as an emergency presentation rollback.
 */
export function subtitleFitV2Enabled(rawValue: string | undefined): boolean {
  return rawValue !== "0";
}

export const SUBTITLE_FIT_V2_ENABLED = subtitleFitV2Enabled(
  process.env.NEXT_PUBLIC_SUBTITLE_FIT_V2,
);

export function resolveSubtitleFontSize(
  text: string,
  configuredSize: number,
  fitV2Enabled = SUBTITLE_FIT_V2_ENABLED,
): number {
  if (fitV2Enabled) return Math.round(configuredSize);

  const charCount = splitManualLines(text).reduce(
    (longest, line) => Math.max(longest, line.length),
    0,
  );
  const lengthScale = charCount <= 6 ? 1 : charCount <= 12 ? 0.9 : charCount <= 20 ? 0.78 : 0.68;
  return Math.round(configuredSize * lengthScale);
}

// Bounded cache: tokenization is frame-invariant, but tokenLines runs once per caption
// PER FRAME for karaoke/highlight (60×/s in preview; every frame at render). Cache by text
// so the ICU word-segmentation runs once per distinct caption instead of once per frame.
// The result is treated as read-only by all callers, so sharing the reference is safe.
const tokenLinesCache = new Map<string, TokenLine[]>();
const TOKEN_LINES_CACHE_MAX = 256;

const tokenLines = (text: string, mergeParticles = true) => (
  cachedTokenLines(text, mergeParticles ? "m" : "h", (line) => segmentParts(line, mergeParticles))
);

export function cachedTokenLines(text: string, reading: string, read: (line: string) => TokenPart[]): TokenLine[] {
  ensureSegmentedCacheFresh();
  const cacheKey = `${reading}:${text}`;
  const cached = tokenLinesCache.get(cacheKey);
  if (cached) return cached;
  const result = splitManualLines(text).map((line) => ({ parts: read(line) }));
  if (tokenLinesCache.size >= TOKEN_LINES_CACHE_MAX) {
    const oldest = tokenLinesCache.keys().next().value; // Map preserves insertion order
    if (oldest !== undefined) tokenLinesCache.delete(oldest);
  }
  tokenLinesCache.set(cacheKey, result);
  return result;
}

export const KARAOKE_NUMERIC_MIN_ACTIVE_FRAMES = 8;

export interface RelativeWordTiming {
  word: string;
  /** Frame offset relative to the current subtitle Sequence's frame 0. */
  startFrame: number;
  endFrame: number;
}

function computeRawActiveTokenIndex(
  tokens: TokenPart[],
  frame: number,
  captionDurFrames: number,
  numericMinActiveFrames = 0,
  wordTimings?: readonly RelativeWordTiming[],
): number {
  if (tokens.length === 0) return -1;

  // Frame-accurate word sync when ASR / TTS word timestamps are available.
  if (wordTimings && wordTimings.length > 0) {
    if (wordTimings.length === tokens.length) {
      for (let i = 0; i < wordTimings.length; i++) {
        const wt = wordTimings[i]!;
        const nextStart = i + 1 < wordTimings.length ? wordTimings[i + 1]!.startFrame : Infinity;
        if (frame < Math.max(wt.endFrame, nextStart)) return i;
      }
      return tokens.length - 1;
    }
    // Map each wordTiming onto token character ranges when ICU tokenization splits compounds differently.
    // Count only spoken characters: spaces and layout controls take no time.
    const firstLook = isFirstLookText();
    const spoken = (value: string) => Math.max(1, firstLook ? value.trim().length : value.replace(/[\s\u2060\u200B\uFEFF]/gu, "").length);
    const tokenTotalChars = tokens.reduce((s, p) => s + spoken(p.text), 0) || 1;
    const wordTotalChars = wordTimings.reduce((s, w) => s + spoken(w.word), 0) || 1;
    let activeWordIdx = wordTimings.length - 1;
    for (let i = 0; i < wordTimings.length; i++) {
      const wt = wordTimings[i]!;
      const nextStart = i + 1 < wordTimings.length ? wordTimings[i + 1]!.startFrame : Infinity;
      if (frame < Math.max(wt.endFrame, nextStart)) {
        activeWordIdx = i;
        break;
      }
    }
    const activeWord = wordTimings[activeWordIdx]!;
    const wordSpan = Math.max(1, activeWord.endFrame - activeWord.startFrame);
    const intraProgress = Math.max(0, Math.min(0.999, (frame - activeWord.startFrame) / wordSpan));
    let charsBefore = 0;
    for (let i = 0; i < activeWordIdx; i++) {
      charsBefore += spoken(wordTimings[i]!.word);
    }
    const charRatio = (charsBefore + intraProgress * spoken(activeWord.word)) / wordTotalChars;
    let cumChars = 0;
    for (let idx = 0; idx < tokens.length; idx++) {
      cumChars += spoken(tokens[idx]!.text);
      if (charRatio < cumChars / tokenTotalChars) return idx;
    }
    return tokens.length - 1;
  }

  // A one-character number received only ~0.1s under pure character-weighted
  // timing. For Karaoke, reserve a readable minimum for numeric tokens when the
  // caption has enough frames, then distribute the remaining time using the
  // existing character weights. Highlight passes 0 and keeps its old timing.
  const totalFrames = Math.max(1, Math.round(captionDurFrames));
  const numericCount = tokens.filter((part) => /\p{N}/u.test(part.text)).length;
  if (numericMinActiveFrames > 0 && numericCount > 0 && totalFrames >= tokens.length) {
    const nonNumericCount = tokens.length - numericCount;
    const numericMinimum = Math.min(
      numericMinActiveFrames,
      Math.max(1, Math.floor((totalFrames - nonNumericCount) / numericCount)),
    );
    const minimums = tokens.map((part) => /\p{N}/u.test(part.text) ? numericMinimum : 1);
    const remainingFrames = totalFrames - minimums.reduce((sum, value) => sum + value, 0);
    const totalWeight = tokens.reduce((sum, part) => sum + Math.max(1, part.text.length), 0);
    const exactExtras = tokens.map((part) => (
      remainingFrames * Math.max(1, part.text.length) / totalWeight
    ));
    const extras = exactExtras.map(Math.floor);
    let unassigned = remainingFrames - extras.reduce((sum, value) => sum + value, 0);
    const remainderOrder = exactExtras
      .map((value, index) => ({ index, remainder: value - Math.floor(value) }))
      .sort((a, b) => b.remainder - a.remainder || a.index - b.index);
    for (let i = 0; i < remainderOrder.length && unassigned > 0; i++, unassigned--) {
      extras[remainderOrder[i].index] += 1;
    }

    const targetFrame = Math.max(0, Math.min(totalFrames - 1, Math.floor(frame)));
    let cumulativeFrames = 0;
    for (let index = 0; index < tokens.length; index++) {
      cumulativeFrames += minimums[index] + extras[index];
      if (targetFrame < cumulativeFrames) return index;
    }
    return tokens.length - 1;
  }

  const totalChars = tokens.reduce((sum, part) => sum + part.text.length, 0) || 1;
  const cumulative: number[] = [];
  let cum = 0;
  for (const part of tokens) {
    cum += part.text.length / totalChars;
    cumulative.push(cum);
  }
  const progress = captionDurFrames > 0 ? frame / captionDurFrames : 1;
  const activeIdx = cumulative.findIndex(c => progress < c);
  return activeIdx === -1 ? tokens.length - 1 : activeIdx;
}

export function activeTokenIndex(
  lines: TokenLine[],
  frame: number,
  captionDurFrames: number,
  numericMinActiveFrames = 0,
  wordTimings?: readonly RelativeWordTiming[],
): number {
  const tokens = lines.flatMap((line) => line.parts).filter((part) => part.isWordLike);
  const rawIdx = computeRawActiveTokenIndex(
    tokens,
    frame,
    captionDurFrames,
    numericMinActiveFrames,
    wordTimings,
  );
  if (rawIdx < 0) return rawIdx;
  if (tokens.length > 1 && isStandaloneSubtitleFunctionWord(tokens[rawIdx]?.text ?? "")) {
    const nextIdx = rawIdx + 1;
    if (nextIdx < tokens.length && !isStandaloneSubtitleFunctionWord(tokens[nextIdx]!.text)) {
      return nextIdx;
    }
    const prevIdx = rawIdx - 1;
    if (prevIdx >= 0 && !isStandaloneSubtitleFunctionWord(tokens[prevIdx]!.text)) {
      return prevIdx;
    }
  }
  return rawIdx;
}

export interface SubtitleDecorationOptions {
  shadow?: boolean;
  outline?: boolean;
  outlineSize?: number;
  /** EP5 #2: automatically highlight 1–2 key words/numbers per caption card with accentColor. */
  highlightKeywords?: boolean;
  /**
   * The configured subtitle size on the 1080-wide render frame, before any preview scaling.
   * The display line break (T2) is budgeted from this size, never from the `size` actually
   * drawn by a scaled preview: renderSubEl draws at fontSizePx × (frame width / 1080) and
   * passes fontSizePx here, so the preview breaks exactly where the burn does. Absent → `size`
   * (the burn already passes its 1080-frame size).
   */
  lineBudgetSize?: number;
  /** Optional real word timings (relative to this subtitle Sequence's frame 0). */
  wordTimings?: readonly RelativeWordTiming[];
  /** The design's `look`. Absent draws the caption as it was before the field existed. */
  look?: Look;
  /** Place in a list the script announces, drawn beside the words. Absent for every other caption. */
  pointNumber?: number;
}

export function mergeTextShadow(...parts: Array<React.CSSProperties["textShadow"] | undefined>): string | undefined {
  const values = parts
    .map((part) => typeof part === "string" ? part.trim() : "")
    .filter((part) => part.length > 0 && part !== "none");
  return values.length > 0 ? values.join(", ") : undefined;
}

function luminanceOf(color: string): number {
  const { r, g, b } = hexToRgb(color);
  const linear = (channel: number) => {
    const value = channel / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
}

// Pick the more legible edge against each glyph, including custom dark fills.
function contrastEdge(fill: string) {
  return luminanceOf(fill) > 0.183 ? "#050609" : "#ffffff";
}

/** Hue in degrees, or null for a grey. */
function hueOf(color: string): number | null {
  const { r, g, b } = hexToRgb(color);
  const max = Math.max(r, g, b), spread = max - Math.min(r, g, b);
  if (spread < 40) return null;
  const sixth = max === r ? ((g - b) / spread + 6) % 6 : max === g ? (b - r) / spread + 2 : (r - g) / spread + 4;
  return sixth * 60;
}

/** The accent already is the named colour, give or take a shade. */
function isSameHue(accent: string, tone: string): boolean {
  const own = hueOf(accent), named = hueOf(tone);
  if (own === null || named === null) return false;
  const apart = Math.abs(own - named);
  return Math.min(apart, 360 - apart) <= 15;
}

/** The accent with only its lightness moved until it reads at 4.5:1 on a ground of this luminance. */
function readableAccent(accent: string, ground: number): string {
  const lighter = ground < 0.183;
  const passes = (color: string) => {
    const own = luminanceOf(color);
    return lighter ? own >= 4.5 * (ground + 0.05) - 0.05 : own <= (ground + 0.05) / 4.5 - 0.05;
  };
  if (passes(accent)) return accent;
  const { r, g, b } = hexToRgb(accent);
  const [red, green, blue] = [r / 255, g / 255, b / 255];
  const max = Math.max(red, green, blue), min = Math.min(red, green, blue), spread = max - min;
  const light = (max + min) / 2;
  const saturation = spread === 0 ? 0 : spread / (1 - Math.abs(2 * light - 1));
  const hue = spread === 0 ? 0 : max === red ? ((green - blue) / spread + 6) % 6 : max === green ? (blue - red) / spread + 2 : (red - green) / spread + 4;
  const at = (lightness: number) => {
    const half = saturation * Math.min(lightness, 1 - lightness);
    const channel = (n: number) => {
      const k = (n + hue * 2) % 12;
      return Math.round(255 * (lightness - half * Math.max(-1, Math.min(k - 3, 9 - k, 1)))).toString(16).padStart(2, "0");
    };
    return `#${channel(0)}${channel(8)}${channel(4)}`;
  };
  for (let step = 1; step <= 100; step++) {
    const lightness = lighter ? light + step / 100 : light - step / 100;
    if (lightness <= 0 || lightness >= 1) break;
    if (passes(at(lightness))) return at(lightness);
  }
  return lighter ? "#ffffff" : "#050609";
}

// Drawn size of Thai in each caption font, in em from the middle of the line: half of the
// line's own box, the top of the highest tone mark, the bottom of the lowest vowel.
const THAI_INK: Record<string, readonly [half: number, up: number, down: number]> = {
  kanit: [0.75, 0.745, 0.62], prompt: [0.755, 0.75, 0.615], mitr: [0.785, 0.735, 0.715],
  notosansthai: [0.755, 0.74, 0.575], sarabun: [0.65, 0.875, 0.78], k2d: [0.65, 0.89, 0.77],
  baijamjuree: [0.625, 0.835, 0.735], krub: [0.65, 0.825, 0.71], pridi: [0.775, 0.785, 0.675],
  chonburi: [0.6, 0.72, 0.64], itim: [0.6, 0.635, 0.69], ibmplexsansthai: [0.825, 0.855, 0.655],
  chakrapetch: [0.65, 0.855, 0.71], fahkwang: [0.65, 0.87, 0.67], charm: [0.775, 1.32, 0.835],
  sriracha: [0.885, 0.87, 0.765],
};
const UNKNOWN_THAI_INK = [0.7, 0.8, 0.7] as const;
const LATIN_INK = [0.7, 0.5, 0.6] as const;
const MARK_ROOM = 0.03;

function thaiInk(fontFamily: string): readonly [half: number, up: number, down: number] {
  const stack = fontFamily.toLowerCase().replace(/[^a-z0-9]/g, "");
  let first = Infinity, ink: readonly [number, number, number] = UNKNOWN_THAI_INK;
  for (const [name, value] of Object.entries(THAI_INK)) {
    const at = stack.indexOf(name);
    if (at >= 0 && at < first) { first = at; ink = value; }
  }
  return ink;
}

// ── The running box of the karaoke-box preset ──────────────────────────────
// Everything is in em of the caption, so the preview, the overlay and the burn draw the same box.
const BOX = { side: 0.105, space: 0.08, gap: 0.07, radius: 0.24, lead: 2, trace: 0.42 };

/**
 * How strongly each token is boxed at `frame`. The box never slides over letters: for two frames
 * the next word lights up faintly, then the word before it fades, and every box always holds a
 * whole word. It starts just before the word is said and has arrived when the word is heard.
 */
function runningBoxAt(
  parts: readonly TokenPart[], frame: number, durFrames: number, wordAt: (frame: number) => number,
): Map<number, number> {
  const words = parts.flatMap((part, i) => part.isWordLike ? [i] : []);
  if (words.length === 0) return new Map();
  const at = frame + BOX.lead;
  const word = frame < 0 ? 0 : wordAt(at);
  const to = words[word] ?? words[0]!;
  for (let back = 1; frame >= 0 && back <= 2 && at - back >= 0; back++) {
    const before = wordAt(at - back);
    if (before === word) continue;
    // A very short word skips the change so that it still gets a frame of its own.
    let frames = back;
    while (frames < 3 && frame + frames - back + 1 < durFrames && wordAt(at + frames - back + 1) === word) frames++;
    const from = before < word ? words[before] : undefined;
    if (from === undefined || from === to || frames === back) break;
    return new Map(frames - back === 2 ? [[from, 1], [to, BOX.trace]] : [[from, BOX.trace], [to, 1]]);
  }
  return new Map([[to, 1]]);
}

type PlateRoom = { top: number; bottom: number };

/** How wide a Thai letter is, in em, where the font is not about as wide as the others. */
const THAI_ADVANCE: Record<string, number> = { prompt: 0.63, krub: 0.63, chonburi: 0.71, fahkwang: 0.69, charm: 0.5, itim: 0.56, pridi: 0.56 };
const plateBreaks = new Map<string, string>();
const PLATED = new Set<SubtitleStylePreset>(["box", "box-rounded", "karaoke-box", "box-white", "box-yellow", "news"]);
/** What a plate can be wide on a 1080 frame. */
const PLATE_WIDTH = 1080 * 0.92;
const SHORTEST_LINE = 3.2;

/**
 * A plate whose line wraps by itself stays as wide as the frame. So a text that is wider than the plate can
 * be is broken here, where a phrase ends and near the middle, and the plate follows its lines.
 */
function breakForPlate(text: string, size: number, preset: SubtitleStylePreset, fontFamily: string): string {
  if (!PLATED.has(preset) || text.includes("\n") || !(size > 0)) return text;
  const thai = THAI_ADVANCE[fontFamily.toLowerCase().split(",")[0].replace(/[^a-z0-9]/g, "")] ?? 0.605;
  const wide = (part: string) => {
    let em = 0;
    for (const char of part.trim().normalize("NFC")) em += /\p{Mn}/u.test(char) ? 0 : /\s/u.test(char) ? 0.25 : /[ก-๙]/u.test(char) ? thai : 0.55;
    return em;
  };
  // The plate has 0.36em on either side; the rest is what this count can be off.
  const room = PLATE_WIDTH / size - 1.2;
  if (wide(text) <= room) return text;
  ensureSegmentedCacheFresh();
  const key = `${room.toFixed(2)}${thai}\u0000${text}`, known = plateBreaks.get(key);
  if (known !== undefined) return known;
  const spans = computeProtectedSubtitleSpans(text), costAt = sentenceCutCost(text);
  let result = text, least = Infinity;
  for (const at of cardCutBoundaries(text)) {
    const left = text.slice(0, at), right = text.slice(at);
    // A line of "นะ" looks worse than a plate that is filled to its edge.
    if (Math.min(wide(left), wide(right)) < SHORTEST_LINE || Math.max(wide(left), wide(right)) > room || spans.some(({ start, end }) => at > start && at < end)) continue;
    // "ของที่ / ไม่จำเป็น" reads worse than a full plate.
    if (/(?:ที่|ซึ่ง|จะ)$/u.test(left)) continue;
    const cost = costAt(at) + Math.abs(wide(left) - wide(right)) * 0.4;
    if (cost < least) { least = cost; result = `${left.trimEnd()}\n${right.trimStart()}`; }
  }
  if (plateBreaks.size >= TOKEN_LINES_CACHE_MAX) plateBreaks.delete(plateBreaks.keys().next().value!);
  plateBreaks.set(key, result);
  return result;
}

/** `room` is what the marks (and a lit word's bar) need above and below the line. */
function subtitlePlate(
  preset: SubtitleStylePreset, fontSize: number, effect: SubtitleTextEffect, room: PlateRoom,
): React.CSSProperties | null {
  const block = (top: number, bottom: number): React.CSSProperties => ({
    paddingTop: `${+Math.max(top, room.top).toFixed(3)}em`, paddingBottom: `${+Math.max(bottom, room.bottom).toFixed(3)}em`,
  });
  const shell: React.CSSProperties = {
    fontSize, display: "inline-block", boxSizing: "border-box", maxWidth: "100%",
    background: "rgba(10,14,24,0.89)", ...block(0.09, 0.11), paddingInline: "0.28em",
    borderRadius: "0.08em",
    boxShadow: "inset 0 0.016em rgba(255,255,255,0.18), 0 0.06em 0.16em rgba(0,0,0,0.25)",
  };
  switch (preset) {
    case "box": return shell;
    case "box-rounded": return { ...shell, borderRadius: "0.34em", paddingInline: "0.36em" };
    case "karaoke-box": return {
      ...shell, borderRadius: "0.2em", background: "rgba(6,12,24,0.92)",
      // The same gap all round the running box, and corners that follow its own.
      ...(effect === "karaoke" ? {
        ...block(0, 0), paddingInline: `${+(BOX.gap + BOX.side - BOX.space).toFixed(3)}em`, borderRadius: `${+(BOX.radius + BOX.gap).toFixed(3)}em`,
      } : {}),
    };
    case "news": return { ...shell, background: "#111522", borderRadius: 0, ...block(0.05, 0.05) };
    case "box-white":
    case "box-yellow":
      return {
        ...shell,
        background: preset === "box-white" ? "#FFFFFF" : "#FFE500",
        borderRadius: preset === "box-white" ? "0.19em" : "0.06em",
        // The tour uses short quick-cut pills. Keep the broader white cards
        // for explanatory and karaoke effects at their original radius.
        ...(preset === "box-white" && effect === "quick" ? { borderRadius: "1em", paddingInline: "0.55em" } : {}),
        border: "0.04em solid #111827",
        boxShadow: "0 0.055em #111827, 0 0.1em 0.18em rgba(0,0,0,0.22)",
      };
    default: return null;
  }
}

export function renderSubtitle(
  text: string,
  color: string,
  size: number,
  isHighlight: boolean,
  preset: SubtitleStylePreset,
  fontFamily: string,
  fontWeight: number = 900,
  frame = 0,
  captionDurFrames = 1,
  textEffect: SubtitleTextEffect = "pop",
  accentColor = "#FFE500",
  decorations: SubtitleDecorationOptions = {},
) {
  // An empty (or whitespace-only) card — e.g. a freshly inserted card the user hasn't
  // typed into yet — has nothing to draw. Bail BEFORE any preset/effect branch below so
  // no container (box/box-rounded/karaoke-box/box-white/box-yellow/news backgrounds, or
  // the karaoke/typewriter wrapKaraoke() box wrapper) ever renders as an empty box.
  // This function is the single source of truth for BOTH the live preview overlay
  // (V2CaptionOverlay → renderSubEl) and the Remotion burn pass (ShortVideoComposition),
  // so guarding here — not at the burn call site — keeps preview and export WYSIWYG.
  if (!text.trim()) return null;
  const cleanedText = sanitizeSubtitleDisplayText(text);
  if (!cleanedText) return null;
  text = cleanedText;
  if (!isCurrentLook(decorations.look)) {
    return withLookText(undefined, () => renderFirstLookSubtitle(
      text, color, size, isHighlight, preset, fontFamily, fontWeight, frame, captionDurFrames, textEffect, accentColor, decorations,
    ));
  }
  if (typeof color !== "string" || !color.trim()) color = "#ffffff";
  if (typeof accentColor !== "string" || !accentColor.trim()) accentColor = "#FFE500";

  const scaledSize = resolveSubtitleFontSize(text, size);
  // T2: a display-only balanced break, inserted before protection so karaoke/highlight's
  // tokenLines() and typewriter's grapheme reveal (both below, keyed off sourceText) see
  // the same `\n` that CSS `pre-line` turns into a second line. Budgeted from the size the
  // BURN draws on the 1080-wide frame — the unscaled design size passed as lineBudgetSize
  // (preview) or `size` itself (burn), run through the same fit-mode resolution as the drawn
  // font — so a scaled preview and the burn break identically, in the configured-size mode
  // and in the NEXT_PUBLIC_SUBTITLE_FIT_V2=0 rollback alike (PR-A review B1, T2 review F1).
  const lineBudgetSize = resolveSubtitleFontSize(text, decorations.lineBudgetSize ?? size);
  // The running box needs a little air between the words, so its lines hold a little less.
  const runningBox = preset === "karaoke-box" && textEffect === "karaoke";
  const breakSize = runningBox ? Math.round(lineBudgetSize * 1.1) : lineBudgetSize;
  const withLineBreak = breakForPlate(applyDisplayLineBreak(text, breakSize), breakSize, preset, fontFamily);
  const sourceText = withLineBreak;
  text = protectSubtitleWordBreaks(withLineBreak);
  const hasThai = THAI_SCRIPT_CHAR.test(sourceText);
  // Thai display fonts (Kanit / Prompt) at weight 900 ("Black") close inner consonant loops
  // (ก ถ ภ พ ม ย ร ล ว อ ฮ) and fuse upper vowels + tone marks into blobs. Calibrate Thai
  // rendering optically so 900 ("หนา") renders as crisp SemiBold (600), keeping open loops
  // and crystal-clear tone marks while preserving stored config values.
  const opticalWeight = hasThai
    ? (fontWeight >= 800 ? 600 : fontWeight >= 600 ? 500 : 400)
    : fontWeight;
  const lightPlate = preset === "box-white" || preset === "box-yellow";
  const locked = ["classic-yellow", "hormozi", "beast", "neon-green", "neon-red", "neon-blue",
    "pastel", "retro", "box-yellow", "news"].includes(preset);
  const [half, inkUp, inkDown] = hasThai ? thaiInk(fontFamily) : LATIN_INK;
  // The running box gets a little more below, so a word without tone marks does not sit low in it.
  const barUp = inkUp + MARK_ROOM, barDown = inkDown + MARK_ROOM + (runningBox ? 0.04 : 0);
  const lineHeight = Math.max(hasThai ? 1.38 : 1.25, runningBox ? barUp + barDown + 0.04 : 0);
  // Whether a word can sit on its own bar is decided by the style, so every card is equally tall.
  const lightsWords = Boolean(decorations.highlightKeywords) || (!locked && (textEffect === "karaoke" || textEffect === "highlight"));
  const wordBar = !runningBox && lightsWords && (lightPlate ? contrastEdge(accentColor) !== "#ffffff" : contrastEdge(accentColor) === "#ffffff");
  // On the news strip the bar fills the strip; on the other plates it keeps a small even gap.
  const strip = preset === "news" ? lineHeight / 2 + 0.05 : 0;
  const wordUp = Math.max(half, barUp, strip), wordDown = Math.max(half, barDown, strip);
  const barGap = runningBox ? BOX.gap : wordBar && preset !== "news" ? 0.05 : 0;
  const plate = subtitlePlate(preset, scaledSize, textEffect, {
    top: (wordBar ? wordUp : barUp) + barGap - lineHeight / 2,
    bottom: (wordBar ? wordDown : barDown) + barGap - lineHeight / 2,
  });
  const pointNumber = Number.isInteger(decorations.pointNumber) && decorations.pointNumber! >= 1 && decorations.pointNumber! <= 7
    ? decorations.pointNumber : undefined;
  // The number sits in the accent colour, or in the card's own ink where that would not show.
  const pointStyle = (ground: number): React.CSSProperties => {
    const own = luminanceOf(accentColor);
    const stands = (Math.max(own, ground) + 0.05) / (Math.min(own, ground) + 0.05) >= 2;
    const cell = stands ? accentColor : ground > 0.5 ? "#111827" : "#ffffff";
    return { backgroundColor: cell, color: contrastEdge(cell), fontFamily, fontWeight: 700, fontStyle: "normal" };
  };
  // Inside the plate's border the corner is smaller by the border's width.
  const plateCorner = `${+Math.max(0, parseFloat(String(plate?.borderRadius ?? 0)) - (plate?.border ? 0.04 : 0)).toFixed(3)}em`;
  const wrap = (inner: React.ReactNode) => plate
    ? <div data-subtitle-plate={preset} style={pointNumber ? { ...plate, position: "relative", paddingLeft: "1.36em" } : plate}>
        {pointNumber ? <span aria-hidden="true" data-point-number={pointNumber} style={{
          ...pointStyle(preset === "box-white" ? 1 : preset === "box-yellow" ? 0.77 : 0.01),
          position: "absolute", inset: "0 auto 0 0", width: "1.06em", display: "flex", alignItems: "center", justifyContent: "center",
          borderTopLeftRadius: plateCorner, borderBottomLeftRadius: plateCorner,
        }}>{pointNumber}</span> : null}
        {inner}
      </div>
    : pointNumber
      ? <div style={{ fontSize: scaledSize, display: "flex", alignItems: "center", justifyContent: "center", gap: "0.2em", maxWidth: "100%" }}>
          <span aria-hidden="true" data-point-number={pointNumber} style={{
            ...pointStyle(0.01), flex: "none", minWidth: "1.2em", lineHeight: 1.2, textAlign: "center", borderRadius: "0.22em",
          }}>{pointNumber}</span>
          <div style={{ minWidth: 0 }}>{inner}</div>
        </div>
      : inner;
  const ink = "#050609";
  const edge = contrastEdge(color);
  const drop = "0 0.045em 0.085em rgba(0,0,0,0.7)";
  const rim = (tone: string, width = hasThai ? 0.082 : 0.094): React.CSSProperties => ({
    WebkitTextStroke: `${width}em ${tone}`, paintOrder: "stroke fill",
  });
  const glow = (fill: string, intensity = 1): React.CSSProperties => {
    const { r, g, b } = hexToRgb(fill);
    // Keep the light behind a solid keyline so it cannot wash out tone marks.
    return {
      color: fill, ...rim(contrastEdge(fill), 0.096),
      textShadow: `0 0.045em 0.055em #050609, 0 0 0.17em rgba(${r},${g},${b},${0.78 * intensity}), 0 0 0.36em rgba(${r},${g},${b},${0.58 * intensity})`,
    };
  };
  const presetStyle = (): React.CSSProperties => {
    switch (preset) {
      case "plain": return {};
      case "shadow": return { textShadow: `0 0 0.032em ${edge}, 0 0 0.052em ${edge}, 0 0.024em 0.06em ${edge}, ${drop}` };
      case "glow": return glow(color);
      case "neon-green": return glow("#00ff88");
      case "neon-red": return glow("#ff3344");
      case "neon-blue": return glow("#00cfff");
      case "pastel": return { color: "#ffb3d9", ...rim("#431834"), textShadow: "0 0.052em #6a214a, 0 0.08em 0.18em #ec65a7" };
      case "retro": return { color: "#ff730e", ...rim("#25100a"), textShadow: "0.035em 0.048em #41140d, 0.067em 0.083em #c43016" };
      case "hormozi": return { color: "#fff5b8", fontStyle: "italic", ...rim(ink, 0.14), textShadow: `0 0.058em #8b132b, ${drop}` };
      case "beast": return { color: "#ffffff", ...rim("#401600", 0.1), textShadow: `0 0.072em #ff8800, 0.025em 0.1em #441701, ${drop}` };
      case "classic-yellow": return { color: "#FFE500", ...rim(ink, 0.106), textShadow: `0 0.047em #000, ${drop}` };
      case "bold-shadow": return { ...rim(edge), textShadow: `0 0.074em ${edge}, 0 0.11em 0.18em rgba(0,0,0,0.6)` };
      case "pop-outline": return { ...rim(edge, 0.112), textShadow: `0 0.055em ${edge}, ${drop}` };
      case "outline-only":
      case "sharp-outline": {
        const sharp = preset === "sharp-outline";
        const outline = edge === ink ? ink : color;
        return { color: "#ffffff", ...rim(outline, sharp ? 0.11 : 0.068), textShadow: sharp ? `0 0.052em ${outline}, 0 0.085em ${color}, ${drop}` : undefined };
      }
      case "box-yellow":
      case "box-white": return { color: "#111827", textShadow: "none", WebkitTextStroke: "0px transparent" };
      case "news": return { color: "#ffffff", letterSpacing: hasThai ? "0.018em" : "0.04em", textShadow: "none" };
      case "box":
      case "box-rounded":
      case "karaoke-box": return edge === ink ? {} : rim(edge);
      default: return { ...rim(edge), textShadow: drop };
    }
  };

  const style: React.CSSProperties = {
    fontFamily, fontSize: `${scaledSize}px`, fontWeight: opticalWeight,
    lineHeight: +lineHeight.toFixed(3),
    display: "block", textAlign: "center", width: "100%",
    letterSpacing: hasThai ? "0.015em" : "0.01em",
    whiteSpace: "pre-line",
    // Proper names keep whole. Only what is wider than the frame breaks inside: a web address, a line of Chinese.
    wordBreak: "keep-all", overflowWrap: "break-word",
    // A caption for more than two lines has no line break of its own.
    ...(sourceText.includes("\n") ? {} : { textWrap: "balance" as React.CSSProperties["textWrap"] }),
    color, ...presetStyle(),
  };
  const fill = style.color ?? color;
  if (!locked && textEffect === "glow-pulse" && !lightPlate) {
    // A single swell, with a stable face and edge. No whole-card brightness pulse.
    const t = Math.max(0, frame) / Math.max(1, captionDurFrames - 1);
    Object.assign(style, glow(fill, 0.68 + 0.32 * Math.sin(Math.PI * t) ** 2));
  }
  if (decorations.outline && style.WebkitTextStroke !== "0px transparent") {
    const sizePx = Math.max(1, Math.min(12, Math.round(decorations.outlineSize ?? (hasThai ? 1 : 2))));
    style.WebkitTextStroke = `${sizePx * scaledSize / Math.max(1, lineBudgetSize)}px ${contrastEdge(fill)}`;
    style.paintOrder = "stroke fill";
  }
  if (decorations.shadow && style.textShadow !== "none") {
    style.textShadow = mergeTextShadow(style.textShadow, "0 0.06em 0.16em rgba(0,0,0,0.84), 0 0.015em 0.04em rgba(0,0,0,0.75)");
  }

  // A local ink wash keeps small Thai marks readable across cuts from
  // shadow to reflected light without turning the whole line into a banner.
  if (!plate && preset !== "outline-only" && (preset !== "plain" || decorations.shadow)) {
    const tone = contrastEdge(fill);
    const wash = tone === ink ? "rgba(5,6,9,0.66)" : "rgba(255,255,255,0.8)";
    style.background = wash;
    style.boxShadow = `0 0 0.24em 0.09em ${wash}`;
    style.borderRadius = "0.14em";
    style.width = "fit-content";
    style.maxWidth = "100%";
    style.marginInline = "auto";
    style.textShadow = mergeTextShadow(
      `0 0 0.055em ${tone}, 0 0 0.12em ${tone}, 0 0 0.21em ${tone}`,
      style.textShadow,
    );
  }

  const chosenAccent = fill.toLowerCase() === accentColor.toLowerCase()
    ? (fill.toLowerCase() === "#ffffff" ? "#FFE500" : "#FFFFFF")
    : accentColor;
  // What a word lit by colour alone sits on: the plate, the wash with the shadow around the glyphs, or a
  // dark picture nobody has seen yet.
  const ground = plate
    ? preset === "box-white" ? 1 : preset === "box-yellow" ? 0.77 : preset === "news" ? 0.008 : 0.022
    : style.background ? (contrastEdge(fill) === ink ? 0.022 : 0.75) : contrastEdge(fill) === ink ? 0.05 : null;
  const colorOnly = plate
    ? !runningBox && (lightPlate ? contrastEdge(chosenAccent) !== ink : contrastEdge(chosenAccent) === ink)
    : ground !== null && (contrastEdge(fill) === ink || contrastEdge(chosenAccent) !== ink);
  const accent = colorOnly && ground !== null ? readableAccent(chosenAccent, ground) : chosenAccent;
  const accentEdge = contrastEdge(accent);
  // On a white or yellow card put bright accents on a dark patch. A dark accent
  // on a dark card becomes the bar itself, with light text. Keep changes
  // paint-only so the line doesn't move when a different word becomes active.
  const accentNeedsPatch = lightPlate ? accentEdge === ink : accentEdge !== ink;
  // A filled bar behind one word. The margin gives back what the padding takes, so no word moves.
  const bar: React.CSSProperties = {
    backgroundColor: accent, color: accentEdge, margin: "0 -0.035em",
    padding: `${+(wordUp - half).toFixed(3)}em 0.035em ${+(wordDown - half).toFixed(3)}em`,
    textShadow: "none", WebkitTextStroke: "0px transparent",
    boxDecorationBreak: "clone", WebkitBoxDecorationBreak: "clone",
  };
  const accentStyle: React.CSSProperties = {
    color: accent,
    ...(!plate && accentEdge !== contrastEdge(fill) ? rim(accentEdge) : {}),
    ...(plate && accentNeedsPatch
      ? lightPlate
        ? { ...bar, backgroundColor: accentEdge, color: accent, borderRadius: "0.12em" }
        : { ...bar, borderRadius: preset === "news" ? 0 : "0.1em" }
      : {}),
    ...(plate ? { WebkitTextStroke: "0px transparent" } : {}),
  };

  if (!locked && (textEffect === "highlight" || textEffect === "karaoke")) {
    const lines = tokenLines(text);
    const highlight = textEffect === "highlight";
    const wordAt = (at: number) => activeTokenIndex(
      lines, at, captionDurFrames, highlight ? 0 : KARAOKE_NUMERIC_MIN_ACTIVE_FRAMES, decorations.wordTimings,
    );
    const parts = lines.flatMap((line) => line.parts);
    // A token too long for one line can wrap inside itself; there the lit word keeps a plain bar.
    if (runningBox && parts.every((part) => baseGraphemeCount(stripWordControls(part.text)) <= MAX_PROTECTED_SEGMENT_GRAPHEMES)) {
      const boxes = runningBoxAt(parts, frame, captionDurFrames, wordAt);
      const resting = boxes.size === 1;
      let index = -1;
      return wrap(
        <span style={{ ...style, position: "relative", isolation: "isolate" }}>
          {lines.map((line, lineIdx) => (
            <React.Fragment key={lineIdx}>
              {line.parts.map((part, partIdx) => {
                index++;
                if (!part.isWordLike) return <React.Fragment key={partIdx}>{part.text}</React.Fragment>;
                const strength = boxes.get(index), lit = strength === 1;
                return (
                  <span key={partIdx} style={{ position: "relative", margin: `0 ${BOX.space}em` }}>
                    {strength ? (
                      <span aria-hidden="true" data-running-box={resting ? "rest" : lit ? "move" : "trace"} style={{
                        position: "absolute", zIndex: -1, backgroundColor: accent, ...(lit ? {} : { opacity: strength }),
                        top: `calc(50% - ${+barUp.toFixed(3)}em)`, height: `${+(barUp + barDown).toFixed(3)}em`,
                        left: `-${BOX.side}em`, right: `-${BOX.side}em`, borderRadius: `${BOX.radius}em`,
                      }} />
                    ) : null}
                    <span data-active-word={lit && resting ? "true" : undefined}
                      style={lit ? { color: accentEdge, textShadow: "none", WebkitTextStroke: "0px transparent" } : { color: fill }}>{part.text}</span>
                  </span>
                );
              })}
              {lineIdx < lines.length - 1 ? <br /> : null}
            </React.Fragment>
          ))}
        </span>,
      );
    }
    const active = frame < 0 ? -1 : wordAt(frame);
    if (active < 0) return wrap(<span style={style}>{text}</span>);
    const { r, g, b } = hexToRgb(accent);
    const tintedMarker = lightPlate && accentEdge === ink;
    const markerFill = tintedMarker ? `rgba(${r},${g},${b},0.55)` : accentEdge;
    const above = +Math.max(0, barUp - half).toFixed(3), below = +Math.max(0, barDown - half).toFixed(3);
    const marker: React.CSSProperties = highlight ? {
      background: markerFill,
      color: tintedMarker ? "#0f172a" : accent,
      borderRadius: "0.16em",
      // Shadows make the marker taller than the font's own line box without moving the text.
      boxShadow: tintedMarker ? `inset 0 -0.055em ${accent}` : [
        ...(above ? [`0 -${above}em ${markerFill}`] : []),
        ...(below ? [`0 ${below}em ${markerFill}`, `0 ${+(below + 0.055).toFixed(3)}em ${accent}`] : [`inset 0 -0.055em ${accent}`]),
      ].join(", "),
      textShadow: "none",
      WebkitTextStroke: "0px transparent",
      boxDecorationBreak: "clone", WebkitBoxDecorationBreak: "clone",
    } : preset === "karaoke-box" ? { ...bar, borderRadius: "0.14em" } : accentStyle;
    let tokenIdx = 0;
    return wrap(
      <span style={style}>
        {lines.map((line, lineIdx) => (
          <React.Fragment key={lineIdx}>
            {line.parts.map((part, partIdx) => {
              if (!part.isWordLike) return <React.Fragment key={partIdx}>{part.text}</React.Fragment>;
              const isActive = tokenIdx++ === active;
              return (
                <span key={partIdx} data-active-word={highlight && isActive ? "true" : undefined}
                  style={isActive ? marker : { color: fill }}>{part.text}</span>
              );
            })}
            {lineIdx < lines.length - 1 ? <br /> : null}
          </React.Fragment>
        ))}
      </span>,
    );
  }

  if (!locked && textEffect === "typewriter") {
    // Reveal complete graphemes and leave the last quarter for reading.
    const segmenter = getSegmenter("th", "grapheme");
    const graphemes = segmenter ? Array.from(segmenter.segment(sourceText)) : [];
    const reveal = Math.max(1, Math.floor(captionDurFrames * 0.75));
    const count = Math.min(graphemes.length, Math.ceil(((frame + 1) / reveal) * graphemes.length));
    const last = graphemes[count - 1];
    const end = !last || frame < 0 ? sourceText.length : last.index + last.segment.length;
    return wrap(
      <span style={style}>
        <span style={{ color: fill }}>{protectSubtitleWordBreaks(sourceText.slice(0, end))}</span>
        <span style={{ visibility: "hidden" }}>{protectSubtitleWordBreaks(sourceText.slice(end))}</span>
      </span>,
    );
  }
  void isHighlight; // legacy parameter — coloring is now driven by `color`

  // EP5 #2: Auto-highlight 1–2 salient keywords/numbers per card with accentColor.
  const renderContent = (): React.ReactNode => {
    // On a numbered point the number is the one thing in colour, the same on every point.
    if (!decorations.highlightKeywords || pointNumber) return text;
    // Keep conjunctions/particles separate so keyword highlighting never colors adjacent "และ"/"หรือ"/"ที่".
    const lines = tokenLines(text, false);
    const allParts = lines.flatMap((line) => line.parts);
    const baseHighlighted = selectHighlightedTokenIndices(allParts, 2);
    const ownColor = !lightPlate && contrastEdge(fill) === ink;
    const highlighted = tintNamedColors(allParts, expandUnitCompanionIndices(allParts, baseHighlighted),
      (tone) => isSameHue(accent, tone) ? undefined : ownColor ? tone : null);
    if (highlighted.size === 0) return text;
    const keywordWeight = hasThai ? Math.min(700, opticalWeight + 100) : Math.max(opticalWeight, 800);
    let tokenIdx = 0;
    return lines.map((line, lineIdx) => {
      // A number with its unit or a word with its negation is one emphasis, so one span.
      const runs: { text: string; lit: boolean; tint?: string }[] = [];
      let gap = "";
      for (const part of line.parts) {
        const lit = part.isWordLike && highlighted.has(tokenIdx);
        const tint = lit ? highlighted.get(tokenIdx) : undefined;
        if (part.isWordLike) tokenIdx++;
        const last = runs.at(-1);
        if (!part.isWordLike && last?.lit) { gap += part.text; continue; }
        if (last && last.lit === lit && last.tint === tint) last.text += gap + part.text;
        else {
          if (gap) runs.push({ text: gap, lit: false });
          const plain = runs.at(-1);
          if (!lit && plain && !plain.lit) plain.text += part.text;
          else runs.push({ text: part.text, lit, tint });
        }
        gap = "";
      }
      if (gap) runs.push({ text: gap, lit: false });
      return (
        <React.Fragment key={lineIdx}>
          {runs.map((run, runIdx) => run.lit ? (
            <span
              key={runIdx}
              data-keyword-highlight="true"
              style={{
                ...(run.tint ? { color: run.tint, ...(plate ? { WebkitTextStroke: "0px transparent" } : {}) } : accentStyle),
                fontWeight: keywordWeight,
              }}
            >
              {run.text}
            </span>
          ) : (
            <React.Fragment key={runIdx}>{run.text}</React.Fragment>
          ))}
          {lineIdx < lines.length - 1 ? "\n" : null}
        </React.Fragment>
      );
    });
  };

  return wrap(<span style={style}>{renderContent()}</span>);
}
