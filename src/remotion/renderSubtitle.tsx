import React from "react";
import type { SubtitleStylePreset, SubtitleTextEffect } from "./types";
import { baseGraphemeCount } from "../lib/card-line-budget";
import { cardCutBoundaries, wordBoundaries } from "../lib/tts-timing";
import { isCaptionWordPair } from "../lib/word-caption-groups";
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
  isStandaloneSubtitleFunctionWord,
  mergeNumericAffixTokens,
  selectHighlightedTokenIndices,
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
function hexToRgb(color: string): { r: number; g: number; b: number } {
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

function getSegmenter(locale: string, granularity: "word" | "grapheme" | "sentence"): Intl.Segmenter | null {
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

const WORD_JOINER = "\u2060";
const ZERO_WIDTH_SPACE = "\u200B";
// Every real Thai word, loanword (longest curated entry is ~12 graphemes),
// compound, or bound-prefix unit fits comfortably within 20 graphemes. Longer
// unsegmented runs (e.g. gibberish "กกกก..." > 20 graphemes) stay open to
// overflow-wrap safety rather than becoming an artificially giant unbreakable run.
const MAX_PROTECTED_SEGMENT_GRAPHEMES = 20;
const THAI_SCRIPT_CHAR = /[\u0E00-\u0E7F]/u;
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
    output += bound && current.segment === " " ? "\u00A0" : current.segment;
    if (bound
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
    cachedLoanwordsRef = activeLoanwords;
    cachedCompoundsRef = activeCompounds;
  }
}

function segmentThaiDisplayLine(line: string): string {
  if (!THAI_SCRIPT_CHAR.test(line)) return line;
  const graphemeSegmenter = getSegmenter("th", "grapheme");
  if (!graphemeSegmenter) return line;

  const protectedSpans = computeProtectedSpans(line);
  const safeCuts = cardCutBoundaries(line).filter(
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
  const cached = segmentedThaiDisplayCache.get(value);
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
  segmentedThaiDisplayCache.set(value, result);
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
      ? cardCutBoundaries(line).filter(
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
type TokenPart = { text: string; isWordLike: boolean };

const UNSPACED_THAI_PREFIX_PARTICLES = new Set([
  "ที่",
  "ที",
  "ทีละ",
  "ก็",
  "จะ",
  "ให้",
  "ใน",
  "แต่",
  "และ",
  "หรือ",
  "ของ",
  "ได้",
  "ไม่",
  "แค่",
  "ว่า",
  "กับ",
  "จาก",
  "ถึง",
  "การ",
  "ความ",
  "ผู้",
  "นัก",
]);

const UNSPACED_THAI_SUFFIX_PARTICLES = new Set([
  "ครับ",
  "ค่ะ",
  "คะ",
  "นะ",
  "เลย",
  "ด้วย",
  "เอง",
  "กัน",
]);

const WORD_CONTROL_CHAR = /[\u2060\u200B\uFEFF]/u;

function stripWordControls(raw: string): string {
  return raw.replace(/[\u2060\u200B\uFEFF]/gu, "").trim();
}

/**
 * Merges tiny unspaced Thai function particles (e.g. `ที`, `ที่`, `ก็`, `จะ`, `ให้`, `ใน`)
 * with their adjacent unspaced Thai content word so word-by-word highlight/karaoke advances
 * on natural prosodic words instead of flashing 1-syllable function particles. Never merges
 * across whitespace or into numeric tokens.
 */
function mergeUnspacedThaiParticles(parts: TokenPart[]): TokenPart[] {
  if (parts.length <= 1) return parts;
  const pass1: TokenPart[] = [];
  for (let i = 0; i < parts.length; i++) {
    const cur = parts[i]!;
    const next = parts[i + 1];
    const curClean = stripWordControls(cur.text);
    const nextClean = next ? stripWordControls(next.text) : "";
    if (
      cur.isWordLike
      && next?.isWordLike
      && THAI_SCRIPT_CHAR.test(curClean)
      && THAI_SCRIPT_CHAR.test(nextClean)
      && !/\p{N}/u.test(curClean)
      && !/\p{N}/u.test(nextClean)
      && UNSPACED_THAI_PREFIX_PARTICLES.has(curClean)
      && baseGraphemeCount(curClean + nextClean) <= 10
    ) {
      pass1.push({ text: cur.text + WORD_JOINER + next.text, isWordLike: true });
      i += 1;
      continue;
    }
    pass1.push({ ...cur });
  }
  const pass2: TokenPart[] = [];
  for (let i = 0; i < pass1.length; i++) {
    const cur = pass1[i]!;
    const prev = pass2.at(-1);
    const curClean = stripWordControls(cur.text);
    const prevClean = prev ? stripWordControls(prev.text) : "";
    if (
      prev?.isWordLike
      && cur.isWordLike
      && THAI_SCRIPT_CHAR.test(prevClean)
      && THAI_SCRIPT_CHAR.test(curClean)
      && !/\p{N}/u.test(prevClean)
      && !/\p{N}/u.test(curClean)
      && UNSPACED_THAI_SUFFIX_PARTICLES.has(curClean)
      && baseGraphemeCount(prevClean + curClean) <= 10
    ) {
      prev.text += WORD_JOINER + cur.text;
      continue;
    }
    pass2.push(cur);
  }
  return pass2;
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

type TokenLine = { parts: TokenPart[] };

function splitManualLines(s: string): string[] {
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

function tokenLines(text: string, mergeParticles = true): TokenLine[] {
  ensureSegmentedCacheFresh();
  const cacheKey = `${mergeParticles ? "m" : "h"}:${text}`;
  const cached = tokenLinesCache.get(cacheKey);
  if (cached) return cached;
  const result = splitManualLines(text).map((line) => ({
    parts: segmentParts(line, mergeParticles),
  }));
  if (tokenLinesCache.size >= TOKEN_LINES_CACHE_MAX) {
    const oldest = tokenLinesCache.keys().next().value; // Map preserves insertion order
    if (oldest !== undefined) tokenLinesCache.delete(oldest);
  }
  tokenLinesCache.set(cacheKey, result);
  return result;
}

const KARAOKE_NUMERIC_MIN_ACTIVE_FRAMES = 8;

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
    const spoken = (value: string) => Math.max(1, value.replace(/[\s\u2060\u200B\uFEFF]/gu, "").length);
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

function activeTokenIndex(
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
}

function mergeTextShadow(...parts: Array<React.CSSProperties["textShadow"] | undefined>): string | undefined {
  const values = parts
    .map((part) => typeof part === "string" ? part.trim() : "")
    .filter((part) => part.length > 0 && part !== "none");
  return values.length > 0 ? values.join(", ") : undefined;
}

// Pick the more legible edge against each glyph, including custom dark fills.
function contrastEdge(fill: string) {
  const { r, g, b } = hexToRgb(fill);
  const linear = (channel: number) => {
    const value = channel / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  const luminance = 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
  return luminance > 0.179 ? "#050609" : "#ffffff";
}

function subtitlePlate(preset: SubtitleStylePreset, fontSize: number, effect: SubtitleTextEffect): React.CSSProperties | null {
  const shell: React.CSSProperties = {
    fontSize, display: "inline-block", boxSizing: "border-box", maxWidth: "100%",
    background: "rgba(10,14,24,0.89)", padding: "0.09em 0.28em 0.11em",
    borderRadius: "0.08em",
    boxShadow: "inset 0 0.016em rgba(255,255,255,0.18), 0 0.06em 0.16em rgba(0,0,0,0.25)",
  };
  switch (preset) {
    case "box": return shell;
    case "box-rounded": return { ...shell, borderRadius: "0.34em", paddingInline: "0.36em" };
    case "karaoke-box": return { ...shell, borderRadius: "0.2em", background: "rgba(6,12,24,0.92)" };
    case "news": return { ...shell, background: "#111522", borderRadius: 0, paddingBlock: "0.05em" };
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
  const withLineBreak = applyDisplayLineBreak(text, lineBudgetSize);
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
  const plate = subtitlePlate(preset, scaledSize, textEffect);
  const lightPlate = preset === "box-white" || preset === "box-yellow";
  const wrap = (inner: React.ReactNode) => plate ? <div data-subtitle-plate={preset} style={plate}>{inner}</div> : inner;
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
    lineHeight: hasThai ? 1.38 : 1.25,
    display: "block", textAlign: "center", width: "100%",
    letterSpacing: hasThai ? "0.015em" : "0.01em",
    whiteSpace: "pre-line",
    // Protect proper names from arbitrary Thai character breaks.
    wordBreak: "keep-all", overflowWrap: "normal",
    color, ...presetStyle(),
  };
  const fill = style.color ?? color;
  const locked = ["classic-yellow", "hormozi", "beast", "neon-green", "neon-red", "neon-blue",
    "pastel", "retro", "box-yellow", "news"].includes(preset);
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

  const accent = fill.toLowerCase() === accentColor.toLowerCase()
    ? (fill.toLowerCase() === "#ffffff" ? "#FFE500" : "#FFFFFF")
    : accentColor;
  const accentEdge = contrastEdge(accent);
  // On a white or yellow card put bright accents on a dark patch. A dark accent
  // on a dark card becomes the bar itself, with light text. Keep changes
  // paint-only so the line doesn't move when a different word becomes active.
  const accentNeedsPatch = lightPlate ? accentEdge === ink : accentEdge !== ink;
  // A filled bar behind one word. The margin gives back what the padding takes, so no word moves.
  const bar: React.CSSProperties = {
    background: accent, color: accentEdge, padding: "0 0.035em", margin: "0 -0.035em",
    textShadow: "none", WebkitTextStroke: "0px transparent",
    boxDecorationBreak: "clone", WebkitBoxDecorationBreak: "clone",
  };
  const accentStyle: React.CSSProperties = {
    color: accent,
    ...(!plate && accentEdge !== contrastEdge(fill) ? rim(accentEdge) : {}),
    ...(plate && accentNeedsPatch
      ? lightPlate
        ? { background: accentEdge, borderRadius: "0.12em", textShadow: "none" }
        : { ...bar, borderRadius: "0.1em" }
      : {}),
    ...(plate ? { WebkitTextStroke: "0px transparent" } : {}),
  };

  if (!locked && (textEffect === "highlight" || textEffect === "karaoke")) {
    const lines = tokenLines(text);
    const highlight = textEffect === "highlight";
    const active = frame < 0 ? -1 : activeTokenIndex(
      lines, frame, captionDurFrames, highlight ? 0 : KARAOKE_NUMERIC_MIN_ACTIVE_FRAMES, decorations.wordTimings,
    );
    if (active < 0) return wrap(<span style={style}>{text}</span>);
    const { r, g, b } = hexToRgb(accent);
    const tintedMarker = lightPlate && accentEdge === ink;
    const marker: React.CSSProperties = highlight ? {
      background: tintedMarker ? `rgba(${r},${g},${b},0.55)` : accentEdge,
      color: tintedMarker ? "#0f172a" : accent,
      borderRadius: "0.16em",
      boxShadow: `inset 0 -0.055em ${accent}`,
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
    if (!decorations.highlightKeywords) return text;
    // Keep conjunctions/particles separate so keyword highlighting never colors adjacent "และ"/"หรือ"/"ที่".
    const lines = tokenLines(text, false);
    const allParts = lines.flatMap((line) => line.parts);
    const baseHighlighted = selectHighlightedTokenIndices(allParts, 2);
    const highlighted = expandUnitCompanionIndices(allParts, baseHighlighted);
    if (highlighted.size === 0) return text;
    const keywordWeight = hasThai ? Math.min(700, opticalWeight + 100) : Math.max(opticalWeight, 800);
    let tokenIdx = 0;
    return lines.map((line, lineIdx) => {
      // A number with its unit or a word with its negation is one emphasis, so one span.
      const runs: { text: string; lit: boolean }[] = [];
      let gap = "";
      for (const part of line.parts) {
        const lit = part.isWordLike && highlighted.has(tokenIdx);
        if (part.isWordLike) tokenIdx++;
        const last = runs.at(-1);
        if (!part.isWordLike && last?.lit) { gap += part.text; continue; }
        if (last && last.lit === lit) last.text += gap + part.text;
        else {
          if (gap) runs.push({ text: gap, lit: false });
          const plain = runs.at(-1);
          if (!lit && plain && !plain.lit) plain.text += part.text;
          else runs.push({ text: part.text, lit });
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
                ...accentStyle,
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
