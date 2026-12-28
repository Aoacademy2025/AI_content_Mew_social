// TTS-derived subtitle timing — pure helpers shared by the Gemini/ElevenLabs TTS
// routes (PR-B/PR-D) and the editor (PR-C). See docs/plan-tts-derived-subtitle-timing-2026-06-12.md
//
// Iron rule: every char index in this file refers to ONE string — the exact
// fullText sent to TTS. Chunks are contiguous slices of it (concat(chunks) ===
// fullText, no trim/re-join), so subtitle text can never drift from the audio.

// T2: relative imports (not the "@/lib/..." alias) — this module now reaches Remotion's
// bundle via renderSubtitle.tsx's cardCutBoundaries import, and @remotion/bundler's
// webpack config (run-render.ts, webpackOverride: config => config) has no alias
// resolution configured. A relative path resolves to the identical file under tsc/Next.
import { isFirstLookText } from "./look";
import { loanwordSpans } from "./thai-loanwords";
import { AWAITS_NUMBER, captionHolds } from "./caption-holds";
import { mendWordEdges } from "./thai-word-pieces";
import { opensShare } from "./thai-quantities";
import { bindsCaptionPair, captionQuantityEdges, sentenceCutCost } from "./word-caption-groups";
import { baseGraphemeCount, cardLineCount, maxCardCharsFor } from "./card-line-budget";

export type CaptionTag = "hook" | "body" | "cta";

export interface TtsScriptChunk {
  text: string;      // fullText.slice(startChar, endChar) — exact, untrimmed
  startChar: number;
  endChar: number;
}

export interface TtsSegment {
  text: string;
  startMs: number;
  durationMs: number;
}

// ElevenLabs /with-timestamps alignment, normalized + merged across chunks.
export interface TtsCharAlignment {
  characters: string[];
  startSec: number[];
  endSec: number[];
}

// A detected silence in the final audio (ffmpeg silencedetect): startMs = speech
// stops, endMs = speech resumes. The boundary snap targets endMs (speech onset).
export interface SilenceInterval { startMs: number; endMs: number }

export interface TtsTiming {
  provider: "gemini" | "elevenlabs" | "omnivoice";
  segments: TtsSegment[];
  chars: TtsCharAlignment | null; // gemini has no char-level timing
  // Real-pause midpoints (ms) from ffmpeg silencedetect over the final audio.
  // Card boundaries snap to these on the Gemini line (PR-E); ElevenLabs char
  // timing is already ground truth and never needs it. Legacy field kept for
  // back-compat; new generations also send silenceIntervals (below).
  silences?: number[] | null;
  // Full silence intervals (start/end ms) — lets the snap target the pause END
  // (speech onset) so a card appears exactly when its words are spoken, instead
  // of the pause midpoint (which showed the next card ~0.15–0.5s early).
  silenceIntervals?: SilenceInterval[] | null;
}

export interface TimedWord { word: string; startMs: number; endMs: number; startChar: number; endChar: number }

export interface TimedCaption {
  text: string;
  startMs: number;
  endMs: number;
  tag: CaptionTag;
  // Exact visible span on the TTS source. Internal only: the editor bridge strips
  // these after source-preserving short-card merges are complete.
  startChar: number;
  endChar: number;
}

export interface ScriptCard {
  startChar: number;
  endChar: number;
  tag?: CaptionTag;
}

// Thrown when timing data doesn't line up with fullText. Callers must treat
// this as "no timing available" and fall through to the transcribe path
// (fail-open) — never render subtitles from mismatched timing.
export class TtsTimingMismatchError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TtsTimingMismatchError";
  }
}

// ---------------------------------------------------------------------------
// Chunk sizing (the free-tier dial — plan §10.1)
// ---------------------------------------------------------------------------

// Short scripts use big chunks so free-tier (no billing) Gemini keys spend as
// few requests as today; long scripts use standard chunks for better in-chunk
// accuracy (those users need billing for RPM/RPD anyway). Thai speech runs
// roughly 13-16 chars/sec, so 800 chars ≈ 50-60s, 350 chars ≈ 22-27s.
export const SHORT_SCRIPT_CHARS = 1600;
export const CHUNK_CHARS_SHORT_SCRIPT = 800;
export const CHUNK_CHARS_LONG_SCRIPT = 350;

export function chooseChunkChars(totalChars: number): number {
  return totalChars <= SHORT_SCRIPT_CHARS ? CHUNK_CHARS_SHORT_SCRIPT : CHUNK_CHARS_LONG_SCRIPT;
}

// ---------------------------------------------------------------------------
// Script splitting
// ---------------------------------------------------------------------------

type WordSegmenter = { segment: (s: string) => Iterable<{ segment: string; index: number; isWordLike?: boolean }> };

function thaiWordSegmenter(): WordSegmenter | null {
  const I = Intl as unknown as { Segmenter?: new (locale: string, opts: { granularity: string }) => WordSegmenter };
  return I.Segmenter ? new I.Segmenter("th", { granularity: "word" }) : null;
}

// Thai combining marks that bind to the consonant on their LEFT (sara
// am/u/i/etc above-below vowels, tone marks, and thanthakhat ◌์). A word can
// never START with one of these — they're always glued to a preceding base
// char. Ranges: U+0E31 (mai han-akat), U+0E33 (sara am), U+0E34–U+0E3A
// (above/below vowels + phinthu), U+0E47–U+0E4E (tone marks, thanthakhat,
// nikhahit, yamakkan). U+0E4C is thanthakhat (◌์) specifically.
const THAI_GARAN = "์"; // ◌์ thanthakhat — silences the preceding consonant, always word-final
function isThaiLeftBindingMark(ch: string): boolean {
  const c = ch.charCodeAt(0);
  return c === 0x0e31 || (c >= 0x0e33 && c <= 0x0e3a) || (c >= 0x0e47 && c <= 0x0e4e);
}

// Reject a segmenter boundary that lands somewhere a Thai word can't begin.
// Intl.Segmenter("th", {granularity:"word"}) mis-splits loanwords: it breaks
// "คอมเมนต์" (comment) into "คอม | เมน | ต์", emitting a boundary right before
// the garan cluster "ต์" (ต + ◌์). Cutting there orphans "ต์" — a silent,
// always-word-final cluster — onto the next card. We drop any boundary that
//   (a) starts on a left-binding combining mark (incl. ◌์), or
//   (b) starts on a consonant immediately followed by ◌์ — a garan cluster.
// Dropping (b)'s boundary keeps the cluster attached to the prior token (the
// segmenter still has a real boundary before it, e.g. before "เมน"), so the
// loanword stays whole. Sentinels (start 0, end == length) are never filtered.
function isValidThaiWordStart(fullText: string, index: number): boolean {
  if (index <= 0 || index >= fullText.length) return true;
  const ch = fullText[index];
  if (isThaiLeftBindingMark(ch)) return false; // (a)
  if (fullText[index + 1] === THAI_GARAN) return false; // (b) consonant + ◌์ garan cluster
  return true;
}

// Initials spelled out in Thai letters (อาร์ซีเอ, เอไอ, บีทีเอส, เอ็มอาร์ที) are one name.
// The segmenter divides them letter by letter and sometimes hands the last letter to the
// next word ("เอ|สกับ"), so a run of letter names is read as a single word.
const SPELLED_LETTER = "ดับเบิลยู|เอ็กซ์|เอ็ม|เอ็น|เอฟ|เอช|เอส|แอล|อาร์|คิว|วาย|แซด|เอ|บี|ซี|ดี|อี|จี|ไอ|เจ|เค|โอ|พี|ที|ยู|วี";
const SPELLED_LETTER_END = "(?![ะ-ฺ็-๎])";
const SPELLED_RUN_RE = new RegExp(`(?:(?:${SPELLED_LETTER})${SPELLED_LETTER_END}){2,}`, "gu");
const SPELLED_LETTER_RE = new RegExp(`(?:${SPELLED_LETTER})${SPELLED_LETTER_END}`, "gu");
// These letters are also everyday words or word endings (ดี, ที, โอ, อี).
const SPELLED_COMMON_RE = /^(?:ดี|ที|โอ|อี)$/u;
const SPELLED_CLEAR_END_RE = /(?:เอ็กซ์|เอ็ม|เอ็น|เอฟ|เอช|เอส|แอล|อาร์)$/u;

/** True for a name read out letter by letter, such as เอไอ or บีทีเอส. */
export function isSpelledInitials(word: string): boolean {
  const letters = word.match(SPELLED_LETTER_RE) ?? [];
  return letters.length > 1 && letters.join("") === word && word !== "โอเค"
    && !letters.every((letter) => SPELLED_COMMON_RE.test(letter));
}

function spelledInitialSpans(text: string, edges: ReadonlySet<number>): { start: number; end: number }[] {
  const spans: { start: number; end: number }[] = [];
  for (const match of text.matchAll(SPELLED_RUN_RE)) {
    const letters = [...match[0].matchAll(SPELLED_LETTER_RE)].map((m) => ({ name: m[0], start: match.index + m.index }));
    while (letters.length && !edges.has(letters[0].start)) letters.shift();
    const endOf = (i: number) => letters[i].start + letters[i].name.length;
    while (letters.length && !edges.has(endOf(letters.length - 1))
      && !(letters.length > 2 && SPELLED_CLEAR_END_RE.test(letters[letters.length - 1].name)
        && isValidThaiWordStart(text, endOf(letters.length - 1)))) letters.pop();
    const common = letters.filter((letter) => SPELLED_COMMON_RE.test(letter.name)).length;
    if (letters.length < 2 || common === letters.length
      || letters.length === 2 && letters.some((letter) => letter.name === "ดี")) continue;
    spans.push({ start: letters[0].start, end: endOf(letters.length - 1) });
  }
  return spans;
}

// Word-boundary positions of the FULL text, from the same segmenter that
// drives the word timeline — the single source of truth for where a cut is
// allowed. Tokenizing a truncated window instead is how "โมเดลธุ|รกิจ" cuts
// happened: Thai segmentation is context-dependent, so boundaries must come
// from the whole string, never a slice. Boundaries the segmenter places inside
// a Thai garan/combining cluster are dropped (see isValidThaiWordStart).
export function wordBoundaries(fullText: string): number[] {
  const seg = thaiWordSegmenter();
  if (!seg) return [];
  // Loanwords ICU mis-splits (แอดมิน, แชตบอต, คอมเมนต์, …): drop any boundary that
  // lands INSIDE one and force boundaries at its edges, so the whole loanword
  // stays a single token. This feeds BOTH card-edge snapping (sentence/viral) and
  // the word timeline (tokenizeWords → MCP word-count + web split modes), closing
  // the gap where isValidThaiWordStart only re-glued garan clusters, not loanwords.
  const tokens = [...seg.segment(fullText)];
  const segmenterEdges = new Set([...tokens.map((token) => token.index), fullText.length]);
  const firstLook = isFirstLookText();
  const initials = firstLook ? [] : spelledInitialSpans(fullText, segmenterEdges);
  const spans = [...loanwordSpans(fullText), ...initials];
  const insideLoanword = (i: number) => spans.some((s) => i > s.start && i < s.end);
  const set = new Set<number>([0, fullText.length]);
  const suppressed = new Set<number>();
  // Where the segmenter had given the last letter to the next word, read that word again
  // from its real start until both readings agree ("เอ|สบ|อก" becomes "เอส|บอก").
  for (const { end } of initials) {
    if (segmenterEdges.has(end)) continue;
    let reached = end;
    for (const token of seg.segment(fullText.slice(end, end + 40))) {
      reached = end + token.index + token.segment.length;
      if (segmenterEdges.has(reached)) break;
      if (isValidThaiWordStart(fullText, reached) && !insideLoanword(reached)) set.add(reached);
    }
    for (const edge of segmenterEdges) if (edge > end && edge < reached) suppressed.add(edge);
  }
  for (const [index, tok] of tokens.entries()) {
    if (tok.index > 0 && !suppressed.has(tok.index) && isValidThaiWordStart(fullText, tok.index) && !insideLoanword(tok.index)) {
      set.add(tok.index);
    }
    // ICU's Thai dictionary mis-splits "เป็น" + "ก[รลว]..." clusters (เป็นกล่อง, เป็นกลุ่ม,
    // เป็นกลาง, เป็นกรด, …) into "เป็นก" | "[รลว]...". Suppress the false boundary after
    // "เป็นก" and restore the lexical boundary between "เป็น" and "ก[รลว]...".
    const tokEnd = tok.index + tok.segment.length;
    // Known ICU loanword overlaps. Suppress only the observed whole-token
    // boundary; do not invent an internal edge for already aligned audio.
    const next = tokens[index + 1];
    if (next?.index === tokEnd && ((tok.segment === "เช็" && next.segment === "กรอบ")
      || (tok.segment === "ซิ" && next.segment === "งก์"))) suppressed.add(tokEnd);
    // ICU also reads พอก|ลับ ("apply a mask" + "secret") for พอ|กลับ.
    // Require both complete adjacent tokens so genuine พอก stays intact.
    const splitReturn = tok.segment === "พอก" && next?.index === tokEnd && next.segment === "ลับ";
    if (splitReturn || (tok.segment.endsWith("เป็นก") && tokEnd < fullText.length && /^[รลว]/.test(fullText[tokEnd]))) {
      suppressed.add(tokEnd);
      const splitAt = tokEnd - 1;
      if (splitAt > 0 && isValidThaiWordStart(fullText, splitAt) && !insideLoanword(splitAt)) {
        set.add(splitAt);
      }
    }
  }
  // Defense in depth: loanwordSpans already rejects unsafe substring
  // occurrences, but no catalog entry may force a token edge before a Thai
  // combining/garan cluster even if a future span source bypasses that guard.
  for (const s of spans) {
    if (s.start > 0 && isValidThaiWordStart(fullText, s.start) && (firstLook || !insideLoanword(s.start))) set.add(s.start);
    if (s.end < fullText.length && isValidThaiWordStart(fullText, s.end) && (firstLook || !insideLoanword(s.end))) set.add(s.end);
  }
  const edges = [...set].sort((a, b) => a - b);
  return firstLook ? edges : mendWordEdges(fullText, edges);
}

// Best cut position in fullText within (from, hardMax]: prefer the last
// newline, then the last whitespace run (cut after it), then the last
// full-text word boundary in range, then hardMax. minCut avoids degenerate
// tiny chunks when a newline sits right at the start of the window.
function findCut(fullText: string, from: number, hardMax: number, minCut: number, boundaries: number[]): number {
  const window = fullText.slice(from, hardMax);

  const nl = window.lastIndexOf("\n");
  if (nl >= 0 && from + nl + 1 >= minCut) return from + nl + 1;

  let ws = -1;
  for (let i = window.length - 1; i >= 0; i--) {
    if (/\s/.test(window[i])) { ws = i; break; }
  }
  if (ws >= 0 && from + ws + 1 >= minCut) return from + ws + 1;

  let best = -1;
  for (const b of boundaries) {
    if (b > hardMax) break;
    if (b > from && b >= minCut) best = b;
  }
  if (best > from) return best;
  return hardMax;
}

// Split fullText into TTS chunks of ≤ maxChars, cutting at sentence/phrase
// boundaries. Invariant: chunks are contiguous, non-empty, and concatenate to
// exactly fullText.
export function splitScriptForTts(fullText: string, maxChars?: number): TtsScriptChunk[] {
  const limit = Math.max(1, maxChars ?? chooseChunkChars(fullText.length));
  const bounds = fullText.length > limit ? wordBoundaries(fullText) : [];
  const chunks: TtsScriptChunk[] = [];
  let pos = 0;
  while (pos < fullText.length) {
    let end: number;
    if (fullText.length - pos <= limit) {
      end = fullText.length;
    } else {
      const minCut = pos + Math.max(1, Math.floor(limit * 0.4));
      end = findCut(fullText, pos, pos + limit, minCut, bounds);
      if (end <= pos) end = Math.min(pos + limit, fullText.length);
    }
    chunks.push({ text: fullText.slice(pos, end), startChar: pos, endChar: end });
    pos = end;
  }
  return chunks;
}

// ---------------------------------------------------------------------------
// Merging per-chunk results
// ---------------------------------------------------------------------------

// Gemini path: per-chunk durations come from PCM byte length (exact), so
// offsets are exact by arithmetic.
export function mergeSegmentTiming(parts: { text: string; durationMs: number }[]): TtsSegment[] {
  let offset = 0;
  return parts.map((p) => {
    const seg = { text: p.text, startMs: offset, durationMs: p.durationMs };
    offset += p.durationMs;
    return seg;
  });
}

// ElevenLabs path: offset chunk i by the REAL audio duration (ffprobe) of
// chunks 0..i-1, not by the alignment's trailing timestamp — the model
// occasionally clips trailing silence (VideoForge lesson, 02-tts.ts).
export function mergeCharAlignments(
  parts: { characters: string[]; startSec: number[]; endSec: number[] }[],
  partDurationsSec: number[],
): TtsCharAlignment {
  if (parts.length !== partDurationsSec.length) {
    throw new TtsTimingMismatchError(`mergeCharAlignments: ${parts.length} parts vs ${partDurationsSec.length} durations`);
  }
  const merged: TtsCharAlignment = { characters: [], startSec: [], endSec: [] };
  let offset = 0;
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    if (p.characters.length !== p.startSec.length || p.characters.length !== p.endSec.length) {
      throw new TtsTimingMismatchError(`mergeCharAlignments: part ${i} array lengths differ`);
    }
    for (let c = 0; c < p.characters.length; c++) {
      merged.characters.push(p.characters[c]);
      merged.startSec.push(offset + p.startSec[c]);
      merged.endSec.push(offset + p.endSec[c]);
    }
    offset += partDurationsSec[i];
  }
  return merged;
}

export interface ReconcileCharAlignmentResult {
  alignment: TtsCharAlignment;
  edits: number;
  whitespaceEdits: number;
  punctuationEdits: number;
  letterEdits: number;
}

const ALIGN_WORD_CHAR = /[\p{L}\p{N}\p{M}]/u;

function alignCharClass(ch: string): "ws" | "punct" | "word" {
  if (/\s/.test(ch)) return "ws";
  return ALIGN_WORD_CHAR.test(ch) ? "word" : "punct";
}

function alignSingleCost(ch: string): number {
  const cls = alignCharClass(ch);
  return cls === "ws" ? 1 : cls === "punct" ? 2 : 4;
}

function alignSubCost(a: string, b: string): number {
  const ca = alignCharClass(a);
  const cb = alignCharClass(b);
  if (ca === "ws" && cb === "ws") return 1;
  if (ca === "punct" && cb === "punct") return 2;
  return 4;
}

// Reconcile an ElevenLabs character alignment back onto `expectedText` when
// there are tiny discrepancies — most commonly a 1-char trailing space/newline
// trimmed at a multi-chunk boundary (`synthesizeElevenLabsV3` trims each chunk
// before sending, or ElevenLabs itself normalizes whitespace/punctuation).
//
// Preserves the EXACT ElevenLabs timestamps for every matched character and
// linearly interpolates any inserted/missing gap between its immediate
// neighbors. Fails open (returns null) on real/large text mismatches so the
// caller drops char timing and falls back to segments-only timing.
export function reconcileCharAlignment(
  alignment: TtsCharAlignment,
  expectedText: string,
  options: { chunkDurationSec?: number } = {},
): ReconcileCharAlignmentResult | null {
  if (
    !alignment
    || !Array.isArray(alignment.characters)
    || !Array.isArray(alignment.startSec)
    || !Array.isArray(alignment.endSec)
    || alignment.characters.length !== alignment.startSec.length
    || alignment.characters.length !== alignment.endSec.length
  ) {
    return null;
  }

  // Flatten alignment entries to UTF-16 code units so buildCharClock's
  // code-unit index lookup (`startSec[i]`) always lines up 1:1 with expectedText.
  const srcChars: string[] = [];
  const srcStart: number[] = [];
  const srcEnd: number[] = [];
  for (let i = 0; i < alignment.characters.length; i++) {
    const entry = alignment.characters[i];
    const s = alignment.startSec[i];
    const e = alignment.endSec[i];
    if (typeof entry !== "string" || !Number.isFinite(s) || !Number.isFinite(e)) return null;
    if (entry.length === 0) continue;
    for (let u = 0; u < entry.length; u++) {
      srcChars.push(entry[u]);
      srcStart.push(s);
      srcEnd.push(e);
    }
  }

  const N = srcChars.length;
  const M = expectedText.length;
  if (M === 0) {
    return N === 0
      ? { alignment: { characters: [], startSec: [], endSec: [] }, edits: 0, whitespaceEdits: 0, punctuationEdits: 0, letterEdits: 0 }
      : null;
  }
  if (N === 0) return null;

  // Exact fast path
  if (N === M) {
    let exact = true;
    for (let i = 0; i < M; i++) {
      if (srcChars[i] !== expectedText[i]) { exact = false; break; }
    }
    if (exact) {
      return {
        alignment: { characters: srcChars, startSec: srcStart, endSec: srcEnd },
        edits: 0,
        whitespaceEdits: 0,
        punctuationEdits: 0,
        letterEdits: 0,
      };
    }
  }

  let nonWsExpected = 0;
  for (let j = 0; j < M; j++) {
    if (!/\s/.test(expectedText[j])) nonWsExpected++;
  }
  const maxWsEdits = Math.min(64, Math.max(16, Math.ceil(M * 0.05)));
  const maxPunctEdits = Math.min(8, Math.max(2, Math.floor(M * 0.01)));
  const maxLetterEdits = nonWsExpected < 30 ? 0 : Math.min(2, Math.floor(nonWsExpected * 0.005));
  const maxTotalDelta = Math.min(64, maxWsEdits + maxPunctEdits + maxLetterEdits);
  if (Math.abs(N - M) > maxTotalDelta) return null;

  const band = Math.min(64, Math.max(16, Math.abs(N - M) + 16));
  const width = 2 * band + 1;
  const INF = 0x3fffffff;

  let prevRow = new Int32Array(width);
  let curRow = new Int32Array(width);
  const ops = new Uint8Array((N + 1) * width);
  const OP_MATCH = 1;
  const OP_SUB = 2;
  const OP_DEL = 3;
  const OP_INS = 4;

  prevRow.fill(INF);
  prevRow[band] = 0;
  for (let j = 1; j <= Math.min(M, band); j++) {
    const col = j + band;
    prevRow[col] = prevRow[col - 1] + alignSingleCost(expectedText[j - 1]);
    ops[col] = OP_INS;
  }

  for (let i = 1; i <= N; i++) {
    curRow.fill(INF);
    const jLo = Math.max(0, i - band);
    const jHi = Math.min(M, i + band);
    const srcCh = srcChars[i - 1];
    const delPenalty = alignSingleCost(srcCh);
    const rowBase = i * width;

    for (let j = jLo; j <= jHi; j++) {
      const col = j - i + band;
      let best = INF;
      let bestOp = 0;

      if (j > 0) {
        const diagPrev = prevRow[col];
        if (diagPrev < INF) {
          const dstCh = expectedText[j - 1];
          const isMatch = srcCh === dstCh;
          const cost = diagPrev + (isMatch ? 0 : alignSubCost(srcCh, dstCh));
          if (cost < best) {
            best = cost;
            bestOp = isMatch ? OP_MATCH : OP_SUB;
          }
        }
      }

      if (col + 1 < width) {
        const delPrev = prevRow[col + 1];
        if (delPrev < INF) {
          const cost = delPrev + delPenalty;
          if (cost < best) {
            best = cost;
            bestOp = OP_DEL;
          }
        }
      }

      if (j > jLo && col - 1 >= 0) {
        const insPrev = curRow[col - 1];
        if (insPrev < INF) {
          const cost = insPrev + alignSingleCost(expectedText[j - 1]);
          if (cost < best) {
            best = cost;
            bestOp = OP_INS;
          }
        }
      }

      curRow[col] = best;
      ops[rowBase + col] = bestOp;
    }

    const tmp = prevRow;
    prevRow = curRow;
    curRow = tmp;
  }

  const endCol = M - N + band;
  if (endCol < 0 || endCol >= width || prevRow[endCol] >= INF) return null;

  const srcIndexForDst = new Int32Array(M);
  srcIndexForDst.fill(-1);
  let matched = 0;
  let whitespaceEdits = 0;
  let punctuationEdits = 0;
  let letterEdits = 0;

  let i = N;
  let j = M;
  while (i > 0 || j > 0) {
    const col = j - i + band;
    if (col < 0 || col >= width) return null;
    const op = ops[i * width + col];
    if (op === OP_MATCH) {
      srcIndexForDst[j - 1] = i - 1;
      matched++;
      i--;
      j--;
    } else if (op === OP_SUB) {
      srcIndexForDst[j - 1] = i - 1;
      const ca = alignCharClass(srcChars[i - 1]);
      const cb = alignCharClass(expectedText[j - 1]);
      if (ca === "ws" && cb === "ws") whitespaceEdits++;
      else if (ca === "punct" && cb === "punct") punctuationEdits++;
      else letterEdits++;
      i--;
      j--;
    } else if (op === OP_DEL) {
      const cls = alignCharClass(srcChars[i - 1]);
      if (cls === "ws") whitespaceEdits++;
      else if (cls === "punct") punctuationEdits++;
      else letterEdits++;
      i--;
    } else if (op === OP_INS) {
      srcIndexForDst[j - 1] = -1;
      const cls = alignCharClass(expectedText[j - 1]);
      if (cls === "ws") whitespaceEdits++;
      else if (cls === "punct") punctuationEdits++;
      else letterEdits++;
      j--;
    } else {
      return null;
    }
  }

  if (
    matched === 0
    || whitespaceEdits > maxWsEdits
    || punctuationEdits > maxPunctEdits
    || letterEdits > maxLetterEdits
  ) {
    return null;
  }

  const outChars = new Array<string>(M);
  const outStart = new Array<number>(M);
  const outEnd = new Array<number>(M);
  for (let idx = 0; idx < M; idx++) {
    outChars[idx] = expectedText[idx];
    const si = srcIndexForDst[idx];
    if (si >= 0) {
      outStart[idx] = srcStart[si];
      outEnd[idx] = srcEnd[si];
    }
  }

  // Linearly interpolate any contiguous run of inserted (unmatched) chars
  // strictly between the previous matched char's endSec and the next matched
  // char's startSec (or chunkDurationSec at the tail).
  let idx = 0;
  while (idx < M) {
    if (srcIndexForDst[idx] >= 0) { idx++; continue; }
    const runStart = idx;
    while (idx < M && srcIndexForDst[idx] < 0) idx++;
    const runEnd = idx - 1;
    const prevEnd = runStart > 0 ? outEnd[runStart - 1] : 0;
    const rawNextStart = idx < M
      ? outStart[idx]
      : (typeof options.chunkDurationSec === "number" && Number.isFinite(options.chunkDurationSec)
        ? Math.max(prevEnd, options.chunkDurationSec)
        : prevEnd);
    const lo = prevEnd;
    const hi = Math.max(lo, rawNextStart);
    const count = runEnd - runStart + 1;
    for (let k = 0; k < count; k++) {
      outStart[runStart + k] = lo + ((hi - lo) * k) / count;
      outEnd[runStart + k] = lo + ((hi - lo) * (k + 1)) / count;
    }
  }

  return {
    alignment: { characters: outChars, startSec: outStart, endSec: outEnd },
    edits: whitespaceEdits + punctuationEdits + letterEdits,
    whitespaceEdits,
    punctuationEdits,
    letterEdits,
  };
}

// ---------------------------------------------------------------------------
// Per-segment sanity guard (deterministic, no LLM)
// ---------------------------------------------------------------------------

// Flags segments whose speaking rate (non-space chars per second) falls
// outside ±tolerance of the median across all segments — the symptom of the
// API returning truncated or repeated audio for that chunk. Caller retries
// just those chunks. With <2 segments there is nothing to compare against.
export function charsPerSecGuard(
  segments: { text: string; durationMs: number }[],
  tolerance = 0.4,
): number[] {
  if (segments.length < 2) return [];
  const cps = segments.map((s) => {
    const chars = s.text.replace(/\s+/g, "").length;
    return chars / Math.max(s.durationMs, 1) * 1000;
  });
  const sorted = [...cps].sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)];
  if (median <= 0) return [];
  return cps
    .map((v, i) => (v < median * (1 - tolerance) || v > median * (1 + tolerance) ? i : -1))
    .filter((i) => i >= 0);
}

// ---------------------------------------------------------------------------
// Char clock: char index on fullText → milliseconds
// ---------------------------------------------------------------------------

interface CharClock {
  startOf(charIndex: number): number; // ms at which fullText[charIndex] starts
  endOf(charIndex: number): number;   // ms at which fullText[charIndex] ends
  totalMs: number;
}

// Gemini has no per-char timing, so within a segment we spread the segment's
// (exact) duration across its characters. A plain char-proportional split assumes
// a uniform speech rate and therefore MIS-times pause-heavy scripts: an ellipsis
// ("…" or "...") is only ~1-3 characters but the model actually pauses ~0.4-0.6s
// there, so every following card lands a beat early until the segment end
// re-anchors it ("off early, in sync by the end"). Give each ellipsis extra
// weight so the clock advances over the pause. Scripts with no ellipsis are
// byte-for-byte unchanged (all weights are 1), and ElevenLabs (real per-char
// timing) never reaches this branch. Tunable via TTS_PAUSE_WEIGHT (0 = legacy).
function ellipsisPauseWeight(): number {
  const raw = Number(process.env.TTS_PAUSE_WEIGHT);
  return Number.isFinite(raw) && raw >= 0 ? raw : 5;
}

// Per-char weight within a segment: whitespace 0, normal char 1, plus a one-time
// pause bonus on the last char of each ellipsis run ("…" or a run of 2+ ".").
function segmentCharWeights(text: string, pauseWeight: number): Float64Array {
  const w = new Float64Array(text.length);
  for (let i = 0; i < text.length; i++) w[i] = /\s/.test(text[i]) ? 0 : 1;
  if (pauseWeight > 0) {
    for (let i = 0; i < text.length; i++) {
      if (text[i] === "…") {
        w[i] += pauseWeight;
      } else if (text[i] === "." && (i + 1 >= text.length || text[i + 1] !== ".")) {
        // end of a "." run — runs of 2+ dots are an ellipsis pause
        let n = 0;
        for (let j = i; j >= 0 && text[j] === "."; j--) n++;
        if (n >= 2) w[i] += pauseWeight;
      }
    }
  }
  return w;
}

// ---------------------------------------------------------------------------
// Silence-anchored realignment (Gemini only)
// ---------------------------------------------------------------------------
//
// The char-proportional clock has exact time only at CHUNK edges (800 chars ≈
// 50-60s), so a real mid-chunk pause — breathing, sentence gap, a "…" longer
// than the fixed ellipsis weight — shifts every following subtitle early/late
// until the chunk end re-anchors it. But the audio's real pauses are already
// known: the route runs ffmpeg silencedetect and ships the intervals in
// timing.silenceIntervals. Here we use them as INTERNAL anchors of the clock
// itself: the text between pauses ("speech mass" = weighted char count) is
// matched to the audio's speech-run durations with a global monotonic DP, and
// the clock is rebuilt piecewise per run. Global matching is the point — the
// reverted #81 splitter failed because it located each pause independently via
// the (already drifted) clock; the DP instead chooses ALL anchors at once so a
// consistent shift costs nothing and a wrong assignment costs a lot.
//
// Fail-open is absolute: any degenerate input, an alignment whose cost is too
// high, or TTS_SILENCE_REALIGN=0 → the legacy proportional clock, float for
// float. ElevenLabs (real per-char timing) never reaches this code.

const REALIGN_MIN_SILENCE_MS = 80;    // intervals shorter than this are noise
const REALIGN_SEG_MARGIN_MS = 120;    // silence this close to a segment edge = lead-in/tail quiet, not an anchor
const REALIGN_BARE_BOUNDARY_PENALTY_MS = 300; // prefer anchors after whitespace/punctuation
const REALIGN_MAX_COST_RATIO = 0.35;  // total |expected−actual| per speech-ms above this → fail open
const REALIGN_MAX_DP_OPS = 40_000_000;

function silenceRealignEnabled(): boolean {
  const raw = process.env.TTS_SILENCE_REALIGN;
  return raw === undefined || raw === "" || (raw !== "0" && raw !== "false");
}

function usableSilenceIntervals(timing: TtsTiming): SilenceInterval[] | null {
  if (!silenceRealignEnabled()) return null;
  const raw = timing.silenceIntervals;
  if (!Array.isArray(raw) || raw.length === 0) return null;
  const ok = raw
    .filter((s) => Number.isFinite(s?.startMs) && Number.isFinite(s?.endMs) && s.endMs - s.startMs >= REALIGN_MIN_SILENCE_MS)
    .map((s) => ({ startMs: s.startMs, endMs: s.endMs }))
    .sort((a, b) => a.startMs - b.startMs);
  return ok.length > 0 ? ok : null;
}

// Spread chars [from, to) of the segment across [runStartMs, runEndMs) by the
// same weights the legacy clock uses. Zero-weight spans (whitespace runs) sit
// at runStartMs; trailing whitespace lands at runEndMs via cumulative weight.
function fillSpanProportional(
  startMsAt: Float64Array,
  charBase: number,
  w: Float64Array,
  from: number,
  to: number,
  runStartMs: number,
  runEndMs: number,
): void {
  let weightTotal = 0;
  for (let i = from; i < to; i++) weightTotal += w[i - charBase];
  let weightSeen = 0;
  for (let i = from; i < to; i++) {
    startMsAt[i] = runStartMs + (weightTotal > 0 ? (weightSeen / weightTotal) * (runEndMs - runStartMs) : 0);
    weightSeen += w[i - charBase];
  }
}

// Realign one segment's clock to its real pauses. Returns false (nothing
// written) whenever the alignment isn't trustworthy — caller falls back to the
// legacy proportional fill for this segment only.
function fillSegmentSilenceAnchored(
  startMsAt: Float64Array,
  fullText: string,
  charBase: number,
  seg: TtsSegment,
  boundaries: number[],
  silences: SilenceInterval[],
  pauseWeight: number,
): boolean {
  const len = seg.text.length;
  if (len === 0) return false;
  const segStartMs = seg.startMs;
  const segEndMs = seg.startMs + seg.durationMs;

  // Silences clipped to this segment. Ones hugging an edge shrink the speech
  // window (breath-in before the first word / quiet tail / chunk-seam pause);
  // the rest are internal anchors.
  const inSeg: SilenceInterval[] = [];
  for (const s of silences) {
    const a = Math.max(s.startMs, segStartMs);
    const b = Math.min(s.endMs, segEndMs);
    if (b - a >= REALIGN_MIN_SILENCE_MS) inSeg.push({ startMs: a, endMs: b });
  }
  let winStart = segStartMs;
  let winEnd = segEndMs;
  let lo = 0;
  let hi = inSeg.length - 1;
  while (lo < inSeg.length && inSeg[lo].startMs <= winStart + REALIGN_SEG_MARGIN_MS) {
    winStart = Math.max(winStart, inSeg[lo].endMs);
    lo++;
  }
  while (hi >= lo && inSeg[hi].endMs >= winEnd - REALIGN_SEG_MARGIN_MS) {
    winEnd = Math.min(winEnd, inSeg[hi].startMs);
    hi--;
  }
  const internal = inSeg.slice(lo, hi + 1).filter((s) => s.startMs > winStart && s.endMs < winEnd);
  if (winEnd - winStart < 300) return false;

  const w = segmentCharWeights(seg.text, pauseWeight);
  const pre = new Float64Array(len + 1);
  for (let i = 0; i < len; i++) pre[i + 1] = pre[i] + w[i];
  const totalMass = pre[len];
  if (totalMass <= 0) return false;

  // No internal pause → the whole window is one run (still fixes late speech
  // onset after a leading silence).
  if (internal.length === 0) {
    fillSpanProportional(startMsAt, charBase, w, charBase, charBase + len, winStart, winEnd);
    return true;
  }

  // Anchor candidates: word starts strictly inside the segment (from the SAME
  // loanword-aware boundary set as everything else — a pause anchor can never
  // split a Thai word). Whitespace positions are excluded so trailing spaces
  // stay with the run BEFORE the pause and the anchored word starts exactly at
  // speech onset.
  let cands: { pos: number; mass: number; penalty: number }[] = [];
  for (const b of boundaries) {
    if (b <= charBase || b >= charBase + len) continue;
    if (/\s/.test(fullText[b])) continue;
    const prevCh = fullText[b - 1];
    const preferred = /[\s.!?…,;:ๆฯ)"'»\]]/.test(prevCh);
    cands.push({ pos: b, mass: pre[b - charBase], penalty: preferred ? 0 : REALIGN_BARE_BOUNDARY_PENALTY_MS });
  }
  if (cands.length === 0) return false;

  const runs: { startMs: number; endMs: number }[] = [];
  let t = winStart;
  for (const s of internal) {
    runs.push({ startMs: t, endMs: s.startMs });
    t = s.endMs;
  }
  runs.push({ startMs: t, endMs: winEnd });
  const durs = runs.map((r) => Math.max(0, r.endMs - r.startMs));
  const totalSpeech = durs.reduce((a, b) => a + b, 0);
  if (totalSpeech <= 0) return false;

  const K = internal.length;
  if (K * cands.length * cands.length > REALIGN_MAX_DP_OPS) {
    const preferredOnly = cands.filter((c) => c.penalty === 0);
    if (preferredOnly.length > 0) cands = preferredOnly;
    while (K * cands.length * cands.length > REALIGN_MAX_DP_OPS && cands.length > 2) {
      cands = cands.filter((_, i) => i % 2 === 0);
    }
  }
  const C = cands.length;

  // DP over anchors: DP[i][j] = min cost with anchor i (end of run i) at
  // candidate j, anchors non-decreasing (equal = a zero-mass run, i.e. two
  // detected silences separated only by breath noise act as one long pause).
  // Run cost compares expected duration (mass at the segment's average rate)
  // against the actual run duration on a LOG-RATIO scale — speech-rate wobble
  // is multiplicative (±10% of a 6s run is fine; 6s vs 2s is not), so a
  // relative measure keeps long runs from dominating the assignment the way an
  // absolute |expected − actual| does. The +250ms floor stops 0.3s runs from
  // blowing up the ratio on detection noise. Scale ×1200 keeps the numbers in
  // ms-like territory so the bare-boundary penalty stays meaningful.
  const runCost = (mass: number, d: number) => {
    const e = (mass / totalMass) * totalSpeech;
    return 1200 * Math.abs(Math.log((e + 250) / (d + 250)));
  };
  let prevRow = new Float64Array(C);
  let curRow = new Float64Array(C);
  const parent = new Int32Array(K * C);
  for (let j = 0; j < C; j++) prevRow[j] = runCost(cands[j].mass, durs[0]) + cands[j].penalty;
  for (let i = 1; i < K; i++) {
    for (let j = 0; j < C; j++) {
      let bestJ = 0;
      let bestVal = Infinity;
      for (let jp = 0; jp <= j; jp++) {
        const v = prevRow[jp] + runCost(cands[j].mass - cands[jp].mass, durs[i]);
        if (v < bestVal) { bestVal = v; bestJ = jp; }
      }
      curRow[j] = bestVal + cands[j].penalty;
      parent[i * C + j] = bestJ;
    }
    const tmp = prevRow; prevRow = curRow; curRow = tmp;
  }
  let bestLast = -1;
  let bestTotal = Infinity;
  for (let j = 0; j < C; j++) {
    const v = prevRow[j] + runCost(totalMass - cands[j].mass, durs[K]);
    if (v < bestTotal) { bestTotal = v; bestLast = j; }
  }
  if (bestLast < 0 || !Number.isFinite(bestTotal)) return false;

  const anchorIdx = new Array<number>(K);
  anchorIdx[K - 1] = bestLast;
  for (let i = K - 1; i > 0; i--) anchorIdx[i - 1] = parent[i * C + anchorIdx[i]];
  const anchors = anchorIdx.map((j) => cands[j].pos);

  // Acceptance in plain ms (the DP objective is log-scaled): total
  // |expected − actual| of the CHOSEN assignment per speech-ms. Above the
  // ratio the alignment story doesn't fit this audio — fail open to legacy.
  let devMs = 0;
  let prevMass = 0;
  for (let i = 0; i <= K; i++) {
    const mass = i < K ? cands[anchorIdx[i]].mass : totalMass;
    devMs += Math.abs(((mass - prevMass) / totalMass) * totalSpeech - durs[i]);
    prevMass = mass;
  }
  if (devMs / totalSpeech > REALIGN_MAX_COST_RATIO) return false;

  let from = charBase;
  for (let i = 0; i < runs.length; i++) {
    const to = i < anchors.length ? anchors[i] : charBase + len;
    if (to > from) fillSpanProportional(startMsAt, charBase, w, from, to, runs[i].startMs, runs[i].endMs);
    from = Math.max(from, to);
  }
  return true;
}

// Spaces get zero duration: within a segment, time is distributed over
// non-space chars only (same weighting the transcribe interpolator uses),
// with extra weight at ellipsis pauses (see ellipsisPauseWeight).
function buildCharClock(timing: TtsTiming, fullText: string): CharClock {
  if (timing.provider === "elevenlabs" && timing.chars) {
    const { characters, startSec, endSec } = timing.chars;
    if (characters.join("") !== fullText) {
      throw new TtsTimingMismatchError(
        `elevenlabs alignment text (${characters.length} chars) != fullText (${fullText.length} chars)`,
      );
    }
    const totalMs = endSec.length ? endSec[endSec.length - 1] * 1000 : 0;
    return {
      startOf: (i) => startSec[Math.min(i, startSec.length - 1)] * 1000,
      endOf: (i) => endSec[Math.min(i, endSec.length - 1)] * 1000,
      totalMs,
    };
  }

  const joined = timing.segments.map((s) => s.text).join("");
  if (joined !== fullText) {
    throw new TtsTimingMismatchError(
      `segment texts (${joined.length} chars) != fullText (${fullText.length} chars)`,
    );
  }

  // startMsAt[i] = time at the boundary BEFORE char i; length fullText.length+1
  const startMsAt = new Float64Array(fullText.length + 1);
  const pauseWeight = ellipsisPauseWeight();
  // Real-pause anchoring (providers without char alignment): rebuild each segment's clock around the
  // detected silences; any segment where that isn't trustworthy falls back to
  // the legacy proportional spread below, float for float.
  const silAnchors = timing.provider === "gemini" || timing.provider === "omnivoice"
    ? usableSilenceIntervals(timing)
    : null;
  const silBoundaries = silAnchors ? wordBoundaries(fullText) : null;
  let charBase = 0;
  let totalMs = 0;
  for (const seg of timing.segments) {
    let anchored = false;
    if (silAnchors && silBoundaries && silBoundaries.length > 0) {
      try {
        anchored = fillSegmentSilenceAnchored(startMsAt, fullText, charBase, seg, silBoundaries, silAnchors, pauseWeight);
      } catch {
        anchored = false;
      }
    }
    if (!anchored) {
      const w = segmentCharWeights(seg.text, pauseWeight);
      let weightTotal = 0;
      for (let i = 0; i < w.length; i++) weightTotal += w[i];
      let weightSeen = 0;
      for (let i = 0; i < seg.text.length; i++) {
        startMsAt[charBase + i] = seg.startMs + (weightTotal > 0 ? (weightSeen / weightTotal) * seg.durationMs : 0);
        weightSeen += w[i];
      }
    }
    charBase += seg.text.length;
    totalMs = Math.max(totalMs, seg.startMs + seg.durationMs);
  }
  startMsAt[fullText.length] = totalMs;
  return {
    startOf: (i) => startMsAt[Math.max(0, Math.min(i, fullText.length))],
    endOf: (i) => startMsAt[Math.max(0, Math.min(i + 1, fullText.length))],
    totalMs,
  };
}

// ---------------------------------------------------------------------------
// Words + captions
// ---------------------------------------------------------------------------

function enforceMonotonic<T extends { startMs: number; endMs: number }>(items: T[], totalMs: number): T[] {
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    it.startMs = Math.round(it.startMs);
    it.endMs = Math.round(it.endMs);
    if (i > 0 && it.startMs < items[i - 1].endMs) it.startMs = items[i - 1].endMs;
    if (it.endMs <= it.startMs) it.endMs = it.startMs + 1;
  }
  if (items.length > 0 && totalMs > 0) {
    const last = items[items.length - 1];
    if (last.endMs > totalMs) last.endMs = Math.max(last.startMs + 1, Math.round(totalMs));
  }
  return items;
}

// Word tokens with char ranges on fullText (Thai-aware; falls back to
// whitespace splitting when Intl.Segmenter is unavailable).
export function tokenizeWords(fullText: string): { word: string; startChar: number; endChar: number }[] {
  const out: { word: string; startChar: number; endChar: number }[] = [];
  // Derive word tokens from the loanword-aware boundary set (single source of
  // truth) instead of raw Intl.Segmenter tokens — so loanwords ICU mis-splits
  // stay whole here too, not just at card edges. Each segment is whitespace-
  // trimmed (offsets kept exact) and punctuation-only segments are dropped.
  const bounds = wordBoundaries(fullText); // [] when Intl.Segmenter is unavailable
  if (bounds.length >= 2) {
    for (let i = 0; i < bounds.length - 1; i++) {
      let s = bounds[i];
      let e = bounds[i + 1];
      while (s < e && /\s/.test(fullText[s])) s++;
      while (e > s && /\s/.test(fullText[e - 1])) e--;
      if (e <= s) continue;
      const word = fullText.slice(s, e);
      if (!/[\p{L}\p{N}]/u.test(word)) continue; // skip punctuation/whitespace-only segments
      out.push({ word, startChar: s, endChar: e });
    }
    if (out.length > 0) return out;
  }
  const re = /\S+/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(fullText)) !== null) {
    out.push({ word: m[0], startChar: m.index, endChar: m.index + m[0].length });
  }
  return out;
}

export function buildWordsFromTiming(timing: TtsTiming, fullText: string): TimedWord[] {
  const clock = buildCharClock(timing, fullText);
  const words = tokenizeWords(fullText).map((t) => ({
    word: t.word,
    startMs: clock.startOf(t.startChar),
    endMs: clock.endOf(t.endChar - 1),
    startChar: t.startChar,
    endChar: t.endChar,
  }));
  return enforceMonotonic(words, clock.totalMs);
}

// cards = orderly char ranges on fullText (from sentence splitting now, the
// LLM split-script route later). Returns the same shape the editor's
// transcribe pipeline feeds into setCaptions.
export function buildCaptionsFromCards(cards: ScriptCard[], timing: TtsTiming, fullText: string): TimedCaption[] {
  const clock = buildCharClock(timing, fullText);
  const caps: TimedCaption[] = [];
  for (const card of cards) {
    const raw = fullText.slice(card.startChar, card.endChar);
    // FIX A: collapse pipeline-inherited interior whitespace/newlines (a script line
    // break sliced into a SENTENCE-mode card) to single spaces so the card never stacks
    // two lines via white-space:pre-line. Timing below still keys off the RAW slice's
    // leading/trailing whitespace, so start/end arithmetic is unchanged.
    const text = raw.replace(/\s+/g, " ").trim();
    if (!text) continue;
    // Time the trimmed content, not the surrounding whitespace.
    const lead = raw.length - raw.trimStart().length;
    const trail = raw.length - raw.trimEnd().length;
    const firstChar = card.startChar + lead;
    const lastChar = card.endChar - trail - 1;
    caps.push({
      text,
      startMs: clock.startOf(firstChar),
      endMs: clock.endOf(lastChar),
      tag: card.tag ?? (caps.length === 0 ? "hook" : "body"),
      startChar: firstChar,
      endChar: lastChar + 1,
    });
  }
  return enforceMonotonic(caps, clock.totalMs);
}

// Deterministic sentence/line card splitting (plan §6 phase 1) — same boundary
// rules as the TTS chunker, smaller targets. Cards cover all of fullText.
export function splitSentenceCards(fullText: string, maxCardChars = 60): ScriptCard[] {
  return splitScriptForTts(fullText, maxCardChars).map((c) => ({ startChar: c.startChar, endChar: c.endChar }));
}

// ---------------------------------------------------------------------------
// LLM card mapping + silence snapping (PR-E polish)
// ---------------------------------------------------------------------------

export interface CardPiece { text: string; tag?: CaptionTag }

// Map LLM-cut card texts back onto fullText as exact char ranges.
// Whitespace-insensitive on the pieces (LLMs reflow spaces/newlines freely)
// but every visible char must match fullText in order — any edit, skip, or
// invention → null, and the caller falls back to sentence cards. This is what
// lets the LLM choose WHERE to cut without ever being able to change WHAT the
// subtitles say.
export function mapCardTextsToRanges(fullText: string, pieces: CardPiece[]): ScriptCard[] | null {
  if (!Array.isArray(pieces) || pieces.length === 0) return null;
  const cards: ScriptCard[] = [];
  let pos = 0;
  for (const piece of pieces) {
    if (typeof piece?.text !== "string") return null;
    const visible = Array.from(piece.text).filter((c) => !/\s/.test(c));
    if (visible.length === 0) continue;
    while (pos < fullText.length && /\s/.test(fullText[pos])) pos++;
    const startChar = pos;
    for (const ch of visible) {
      while (pos < fullText.length && /\s/.test(fullText[pos])) pos++;
      if (pos >= fullText.length || fullText[pos] !== ch) return null;
      pos++;
    }
    const card: ScriptCard = { startChar, endChar: pos };
    if (piece.tag === "hook" || piece.tag === "body" || piece.tag === "cta") card.tag = piece.tag;
    cards.push(card);
  }
  // the pieces must cover every visible char of fullText (กฎ 6: ห้ามข้าม)
  while (pos < fullText.length && /\s/.test(fullText[pos])) pos++;
  if (pos !== fullText.length) return null;
  return cards.length > 0 ? cards : null;
}

// Formatting punctuation that LLMs routinely strip or normalize when cutting
// viral cards (Markdown bold/italic/underline `*`/`**`/`__`, backticks, heading `#`,
// straight/curly quotes, and ellipsis `...`/`…`). Spoken Thai/Latin words, digits,
// single periods (e.g. "1.5", "08.30"), em-dashes, and other punctuation stay strictly verbatim.
type IgnorableFormattingKind = "quote" | "star" | "underline" | "backtick" | "heading" | "ellipsis";

function ignorableFormattingTokenAt(
  s: string,
  idx: number,
): { kind: IgnorableFormattingKind; len: number } | null {
  if (idx >= s.length) return null;
  const ch = s[idx];
  if (ch === "\"" || ch === "'" || ch === "“" || ch === "”" || ch === "‘" || ch === "’") {
    return { kind: "quote", len: 1 };
  }
  if (ch === "*") {
    return { kind: "star", len: 1 };
  }
  if (ch === "_" && s[idx + 1] === "_") {
    return { kind: "underline", len: 2 };
  }
  if (ch === "`") {
    return { kind: "backtick", len: 1 };
  }
  if (ch === "#") {
    let end = idx;
    while (end < s.length && s[end] === "#" && end - idx < 6) end++;
    const runLen = end - idx;
    const atBoundary = idx === 0 || /\s/.test(s[idx - 1]);
    const isHeading = atBoundary && (runLen >= 2 || end === s.length || /\s/.test(s[end]));
    if (isHeading) {
      return { kind: "heading", len: runLen };
    }
  }
  if (ch === "…") {
    return { kind: "ellipsis", len: 1 };
  }
  if (ch === ".") {
    let end = idx;
    while (end < s.length && s[end] === ".") end++;
    if (end - idx >= 2) {
      return { kind: "ellipsis", len: end - idx };
    }
  }
  return null;
}

function firstCoreCharOf(pieceText: string): string | null {
  let i = 0;
  while (i < pieceText.length) {
    if (/\s/.test(pieceText[i])) { i++; continue; }
    const tok = ignorableFormattingTokenAt(pieceText, i);
    if (tok) { i += tok.len; continue; }
    return pieceText[i];
  }
  return Array.from(pieceText).find((c) => !/\s/.test(c)) ?? null;
}

function isOnlyWhitespaceAndIgnorableFormatting(s: string, from: number, to: number): boolean {
  let i = from;
  while (i < to) {
    if (/\s/.test(s[i])) { i++; continue; }
    const tok = ignorableFormattingTokenAt(s, i);
    if (tok && i + tok.len <= to) { i += tok.len; continue; }
    return false;
  }
  return true;
}

// Whitespace- and formatting-tolerant match of one piece's spoken chars at
// fullText[pos…]. Every non-formatting character (Thai/Latin letters, tone
// marks, digits, numbers, single periods, em-dashes, etc.) must match
// fullText verbatim in exact order; only ignorable formatting markers (`*`,
// quotes, `...`/`…`) may be normalized or skipped so cards map to exact spans
// of the original script without rejecting half the clip into sentence-fill.
function matchPieceAt(
  fullText: string,
  pos: number,
  pieceText: string,
  nextPieceText?: string,
): { ok: true; end: number } | { ok: false; expected: string; got: string; at: number } {
  let p = pos;
  let q = 0;
  let matchedAny = false;
  let lastConsumedEnd = pos;

  while (q < pieceText.length) {
    while (q < pieceText.length && /\s/.test(pieceText[q])) q++;
    if (q >= pieceText.length) break;
    while (p < fullText.length && /\s/.test(fullText[p])) p++;

    if (p < fullText.length && fullText[p] === pieceText[q]) {
      p++;
      q++;
      matchedAny = true;
      lastConsumedEnd = p;
      continue;
    }

    const fTok = p < fullText.length ? ignorableFormattingTokenAt(fullText, p) : null;
    const qTok = ignorableFormattingTokenAt(pieceText, q);

    if (fTok && qTok && fTok.kind === qTok.kind) {
      p += fTok.len;
      q += qTok.len;
      matchedAny = true;
      lastConsumedEnd = p;
      continue;
    }
    if (fTok) {
      p += fTok.len;
      lastConsumedEnd = p;
      continue;
    }
    if (qTok) {
      q += qTok.len;
      continue;
    }

    return { ok: false, expected: fullText[p] ?? "<EOF>", got: pieceText[q], at: p };
  }

  p = lastConsumedEnd;
  if (!matchedAny || p <= pos) {
    return {
      ok: false,
      expected: fullText[pos] ?? "<EOF>",
      got: pieceText.trim()[0] ?? "",
      at: pos,
    };
  }

  // Keep immediately-attached closing formatting markers (e.g. closing `**`,
  // closing `"`, closing `”`, or attached trailing `...`/`…` before whitespace
  // or EOF) on this card rather than leaking them onto the start of the next
  // card — unless the next piece explicitly opens with that same character.
  let runEnd = p;
  while (runEnd < fullText.length) {
    const tok = ignorableFormattingTokenAt(fullText, runEnd);
    if (!tok) break;
    runEnd += tok.len;
  }
  if (runEnd > p && (runEnd === fullText.length || /\s/.test(fullText[runEnd]))) {
    const nextFirst = nextPieceText?.trimStart()[0];
    if (!nextFirst || nextFirst !== fullText[p]) {
      p = runEnd;
    }
  }

  return { ok: true, end: p };
}

export interface TolerantCardsResult {
  cards: ScriptCard[];
  accepted: number;
  rejected: number;
  firstMismatch: string | null;
}

// Partial-acceptance variant of mapCardTextsToRanges: pieces that reproduce
// the script's spoken text verbatim become viral cards (tolerating Markdown
// `*`/`**`, smart/straight quotes, and `...`/`…` formatting); a piece that
// deviates on real text (em dashes, list numbering, edited words) is dropped
// and only ITS span falls back to sentence cards — instead of one bad card
// rejecting the whole clip. The iron rule is unchanged: every accepted card is
// still a verbatim slice of fullText, and gaps are covered so no text is lost.
export function mapCardTextsToRangesTolerant(
  fullText: string,
  pieces: CardPiece[],
  maxCardChars: number,
): TolerantCardsResult | null {
  if (!Array.isArray(pieces) || pieces.length === 0) return null;
  const clean = pieces.filter((p) => typeof p?.text === "string" && Array.from(p.text).some((c) => !/\s/.test(c)));
  if (clean.length === 0) return null;

  const cards: ScriptCard[] = [];
  let accepted = 0;
  let rejected = 0;
  let firstMismatch: string | null = null;

  const skipWs = (p: number) => {
    while (p < fullText.length && /\s/.test(fullText[p])) p++;
    return p;
  };

  // Step backwards over immediately-attached leading ignorable formatting
  // (e.g. `**` before `อายุ` or `“` before `ช่วย`) without crossing whitespace.
  const attachLeadingFormatting = (p: number, floor: number): number => {
    let start = p;
    while (start > floor) {
      const prev = start - 1;
      if (/\s/.test(fullText[prev])) break;
      const ch = fullText[prev];
      if (ch === "*" || ch === "`" || ch === "\"" || ch === "'" || ch === "“" || ch === "”" || ch === "‘" || ch === "’" || ch === "…") {
        start = prev;
        continue;
      }
      if (ch === "_" && prev > floor && fullText[prev - 1] === "_") {
        start = prev - 1;
        continue;
      }
      if (ch === "#") {
        let hashStart = prev;
        while (hashStart > floor && fullText[hashStart - 1] === "#") hashStart--;
        const runLen = start - hashStart;
        if (runLen >= 2 && (hashStart === floor || /\s/.test(fullText[hashStart - 1]))) {
          start = hashStart;
          continue;
        }
      }
      if (ch === ".") {
        let dotStart = prev;
        while (dotStart > floor && fullText[dotStart - 1] === ".") dotStart--;
        if (start - dotStart >= 2) {
          start = dotStart;
          continue;
        }
      }
      break;
    }
    return start;
  };

  // Search ahead (bounded) for a position where this piece matches in full.
  const findAhead = (fromPos: number, pieceText: string, nextPieceText?: string): number => {
    const firstCore = firstCoreCharOf(pieceText);
    if (!firstCore) return -1;
    let scanned = 0;
    for (let p = skipWs(fromPos); p < fullText.length && scanned < 800; p = skipWs(p + 1), scanned++) {
      if (fullText[p] !== firstCore) continue;
      const candidateStart = attachLeadingFormatting(p, fromPos);
      if (matchPieceAt(fullText, candidateStart, pieceText, nextPieceText).ok) return candidateStart;
    }
    return -1;
  };

  const fillGapWithSentences = (from: number, to: number) => {
    if (fullText.slice(from, to).trim().length === 0) return;
    for (const c of splitSentenceCards(fullText.slice(from, to), maxCardChars)) {
      cards.push({ startChar: c.startChar + from, endChar: c.endChar + from });
    }
  };

  let pos = 0;
  let i = 0;
  while (i < clean.length) {
    const start = skipWs(pos);
    const nextPieceText = i + 1 < clean.length ? clean[i + 1].text : undefined;
    const m = matchPieceAt(fullText, start, clean[i].text, nextPieceText);
    if (m.ok) {
      const card: ScriptCard = { startChar: start, endChar: m.end };
      const tag = clean[i].tag;
      if (tag === "hook" || tag === "body" || tag === "cta") card.tag = tag;
      cards.push(card);
      accepted++;
      pos = m.end;
      i++;
      continue;
    }

    if (!firstMismatch) {
      const ctx = fullText.slice(Math.max(0, m.at - 12), m.at + 12).replace(/\n/g, " ");
      firstMismatch = `piece ${i + 1}/${clean.length} "${clean[i].text.slice(0, 30)}…" expected "${m.expected}" got "${m.got}" near "…${ctx}…"`;
    }

    // resync: find the next piece that matches somewhere ahead; everything
    // between pos and that point becomes sentence cards
    let resyncPiece = -1;
    let resyncPos = -1;
    for (let j = i + 1; j < Math.min(i + 5, clean.length); j++) {
      const q = findAhead(start, clean[j].text, j + 1 < clean.length ? clean[j + 1].text : undefined);
      if (q >= 0) { resyncPiece = j; resyncPos = q; break; }
    }
    if (resyncPiece === -1) {
      rejected += clean.length - i;
      fillGapWithSentences(start, fullText.length);
      pos = fullText.length;
      break;
    }
    rejected += resyncPiece - i;
    fillGapWithSentences(start, resyncPos);
    pos = resyncPos;
    i = resyncPiece;
  }

  // leftover tail the pieces never covered (e.g. LLM stopped early)
  const tailStart = skipWs(pos);
  if (tailStart < fullText.length) {
    if (cards.length > 0 && isOnlyWhitespaceAndIgnorableFormatting(fullText, tailStart, fullText.length)) {
      cards[cards.length - 1].endChar = fullText.length;
    } else {
      fillGapWithSentences(tailStart, fullText.length);
    }
  }

  if (accepted === 0) return null;
  return { cards, accepted, rejected, firstMismatch };
}

// Keep compound captions intact without retokenizing the narration or changing
// alignment. ICU can expose three separate words in เดิน|ทาง|เดินเล่น.
function captionWordBoundaries(text: string, turnedWidth?: number): { edges: number[]; points: ReadonlySet<number> } {
  const quantityEdges = captionQuantityEdges(text);
  const bounds = wordBoundaries(text);
  const holds = captionHolds(text, bounds, turnedWidth);
  const points = new Set(holds.points.map(({ start }) => start));
  const edges = bounds.filter((edge, i) => {
    if (!i || i === bounds.length - 1 || points.has(edge)) return true;
    if (quantityEdges.has(edge) || holds.edges.has(edge)) return false;
    // "ชิ้น | ละ 120 บาท"
    if (!isFirstLookText() && /^ละ[^\S\r\n]*[0-9๐-๙]/u.test(text.slice(edge, edge + 8))) return false;
    const previous = text.slice(bounds[i - 1], edge);
    const next = text.slice(edge, bounds[i + 1]);
    return !bindsCaptionPair(text, edge, previous, next);
  });
  return { edges, points };
}

const WHOLE_POINT_CHARS = 60;
/** How far a card's end may move to where a phrase ends. */
const SNAP_REACH = 24;

/** "เหลือ | 990", "ถึง | 20.00 น.": the word before the cut waits for the number after it. */
function awaitsNumber(text: string, cut: number): boolean {
  return !isFirstLookText() && /^\s*[0-9๐-๙]/u.test(text.slice(cut, cut + 8)) && AWAITS_NUMBER.test(text.slice(Math.max(0, cut - 16), cut));
}

/** "นมข้นหวาน | 2 ช้อนโต๊ะ": the amount belongs to the word before it, so another cut is better. */
function partsAmount(text: string, cut: number): boolean {
  return !isFirstLookText() && /[ก-๎][^\S\r\n]*$/u.test(text.slice(Math.max(0, cut - 3), cut)) && /^\s*[0-9๐-๙]+(?![0-9๐-๙]*[.)])/u.test(text.slice(cut, cut + 12))
    && !opensShare(text.slice(Math.max(0, cut - 80), cut).trimEnd(), text.slice(cut, cut + 40).trimStart());
}

/** Where a caption may end, and where the points of a list start. */
function cardEdges(fullText: string): { bounds: number[]; points: ReadonlySet<number> } {
  // A repetition mark modifies the preceding word. ICU exposes a boundary
  // before it (and before its whitespace), but neither is a readable card edge.
  // Restrict caption edges only; the narration/word timing stays untouched.
  const { edges, points } = captionWordBoundaries(fullText);
  const bounds = edges.filter((boundary) => (
    !/^\s*ๆ/u.test(fullText.slice(boundary)) && (points.has(boundary) || !awaitsNumber(fullText, boundary))
  ));
  return { bounds, points };
}

/** Letters across that are read in one look: a shorter card only flashes by. */
const SHORT_CARD_WIDTH = 9;

/** So many characters more are better than a word left alone; marks above and below count as well, so most still fit. */
const SENTENCE_SLACK = 3;

/** Sentence captions of about `maxCardChars`, cut where the phrases end over the whole script at once. */
export function splitCaptionCards(fullText: string, maxCardChars = 60): ScriptCard[] {
  if (isFirstLookText() || fullText.length <= maxCardChars) return splitSentenceCards(fullText, maxCardChars);
  const { bounds, points } = cardEdges(fullText);
  const cuts = [...new Set([0, ...bounds, fullText.length])].filter((at) => at >= 0 && at <= fullText.length).sort((a, b) => a - b);
  const cutCost = sentenceCutCost(fullText);
  // What stands before each place, without the spaces around it: a card is measured from two of them.
  const size = { chars: [0], width: [0] };
  for (let at = 0, seen = false; at < fullText.length; at++) {
    const space = /\s/u.test(fullText[at]), counts = space ? !seen : true, low = /[\uDC00-\uDFFF]/.test(fullText[at]);
    seen = space;
    size.chars.push(size.chars[at] + (counts ? 1 : 0));
    size.width.push(size.width[at] + (counts && !low && (space || baseGraphemeCount(fullText[at])) ? 1 : 0));
  }
  const opens: number[] = [], closes: number[] = [], newLine: boolean[] = [];
  for (const at of cuts) {
    let from = at, to = at;
    while (from < fullText.length && /\s/u.test(fullText[from])) from++;
    while (to > 0 && /\s/u.test(fullText[to - 1])) to--;
    opens.push(from);
    closes.push(to);
    newLine.push(fullText.slice(to, at).includes("\n"));
  }
  const measure = (of: number[], start: number, end: number) => Math.max(0, of[closes[end]] - of[opens[start]]);
  const rests = cuts.map((at) => cutCost(at) === 0);
  const best = [0], cutFrom = [0];
  for (let end = 1; end < cuts.length; end++) {
    best[end] = Infinity;
    let crossed = 0;
    for (let start = end - 1; start >= 0; start--) {
      if (start < end - 1 && rests[start + 1]) crossed++;
      const over = measure(size.chars, start, end) - maxCardChars;
      if (over > SENTENCE_SLACK && start < end - 1) break;
      const width = measure(size.width, start, end);
      const cost = best[start] + 1 + (start ? cutCost(cuts[start]) : 0) + Math.max(0, over)
        // Whole phrases can share a card; the end of one and the start of the next cannot.
        + crossed * (rests[start] && rests[end] ? 0.4 : 2.5)
        + (width < SHORT_CARD_WIDTH ? (SHORT_CARD_WIDTH - width) * 0.25 + (width < 4 ? 1.5 : 0) : 0);
      if (cost < best[end]) { best[end] = cost; cutFrom[end] = start; }
      // A new line and the next point of a list start a card of their own.
      if (points.has(cuts[start]) || newLine[start]) break;
    }
  }
  const cards: ScriptCard[] = [];
  for (let end = cuts.length - 1; end > 0; end = cutFrom[end]) cards.unshift({ startChar: cuts[cutFrom[end]], endChar: cuts[end] });
  return cards;
}

// Snap card edges to real word boundaries of fullText — the guarantee that no
// card can ever split a Thai word ("ธุรกิจ" → "ธุ" | "รกิจ"), regardless of
// where the cards came from (LLM viral cuts, sentence splitter, anything
// future). Cards are normalized to contiguous coverage first (gaps between
// validated cards are whitespace-only), then each interior edge moves to the
// nearest allowed boundary; a card that collapses donates its range to its
// neighbor, so total coverage — and the iron rule — are preserved exactly.
export function snapCardsToWordBoundaries(cards: ScriptCard[], fullText: string): ScriptCard[] {
  if (cards.length === 0) return cards;
  const { bounds, points } = cardEdges(fullText);
  if (bounds.length === 0) return cards;

  const startPos = cards[0].startChar;
  const endPos = cards[cards.length - 1].endChar;
  const cutCost = isFirstLookText() ? undefined : sentenceCutCost(fullText);
  // Cards cut to a short limit keep it; the line budget measures the long ones later.
  const roomy = Math.max(...cards.map((card) => card.endChar - card.startChar)) > 2 * SNAP_REACH;
  const snap = (p: number, from: number, until: number): number => {
    // A card may end a little earlier or later where a phrase ends.
    if (cutCost && roomy && !(bounds.includes(p) && cutCost(p) <= 1)) {
      const near = bounds.filter((b) => Math.abs(b - p) <= SNAP_REACH && b > from && b < until);
      const score = (b: number) => cutCost(b) + Math.abs(b - p) * 0.12;
      if (near.length) return near.reduce((least, b) => score(b) < score(least) ? b : least);
    }
    let best = p;
    let bestDist = Infinity;
    for (const b of bounds) {
      const d = Math.abs(b - p);
      if (d < bestDist) { bestDist = d; best = b; }
      if (b > p && d > bestDist) break;
    }
    return best;
  };

  // A point that fits one card is not cut in the middle.
  const starts = [...points];
  const afterPoint = (p: number): number => {
    const point = starts.findLast((start) => start < p);
    if (point === undefined) return p;
    const line = fullText.indexOf("\n", Math.max(point + 1, p - 1));
    const end = Math.min(starts.find((start) => start > point) ?? endPos, line < 0 ? endPos : line + 1);
    return p < end && end - point <= WHOLE_POINT_CHARS ? end : p;
  };

  // interior shared edges (card i's end == card i+1's start after
  // contiguous normalization), snapped then clamped monotonic
  let prev = startPos;
  const edges = cards.slice(0, -1).map((c, i) => {
    const v = Math.min(Math.max(afterPoint(snap(c.endChar, prev, cards[i + 1].endChar)), prev), endPos);
    prev = v;
    return v;
  });

  const out: ScriptCard[] = [];
  let s = startPos;
  for (let i = 0; i < cards.length; i++) {
    const e = i < edges.length ? edges[i] : endPos;
    // Every point of a list opens its own card, with its number.
    for (const point of points) {
      if (point <= s || point >= e || baseGraphemeCount(fullText.slice(s, point).trim()) < 4) continue;
      out.push({ startChar: s, endChar: point, ...(cards[i].tag ? { tag: cards[i].tag } : {}) });
      s = point;
    }
    if (fullText.slice(s, e).trim().length > 0) {
      const card: ScriptCard = { startChar: s, endChar: e };
      if (cards[i].tag) card.tag = cards[i].tag;
      out.push(card);
    } else if (out.length > 0) {
      out[out.length - 1].endChar = e; // collapsed card donates its range backwards
    }
    s = e;
  }
  return out.length > 0 ? out : cards;
}

// Snap shared card boundaries into real pauses. Only boundaries BETWEEN cards
// move (start of first / end of last stay put), each by at most maxSnapMs, and
// never so far that a card drops below minCardMs.
//
// target "onset" (default, 2026-06-17 fix): snap to the pause END — the previous
// caption holds through the whole pause and the next caption appears exactly when
// its speech resumes. target "midpoint" (legacy rollback): snap to the pause
// centre, which made the next caption appear ~0.15–0.5s before its speech.
//
// Accepts SilenceInterval[]; an old timing that only has midpoints can pass
// degenerate intervals {startMs:m, endMs:m} → both targets collapse to the
// midpoint, i.e. exactly the legacy behaviour (graceful back-compat).
export function snapCaptionsToSilences<T extends { startMs: number; endMs: number }>(
  captions: T[],
  silences: SilenceInterval[],
  opts: { target?: "onset" | "midpoint"; maxSnapMs?: number; minCardMs?: number } = {},
): T[] {
  const target = opts.target ?? "onset";
  const maxSnapMs = opts.maxSnapMs ?? 1500;
  const minCardMs = opts.minCardMs ?? 240;
  if (captions.length < 2 || silences.length === 0) return captions;
  const sil = [...silences].sort((a, b) => a.startMs - b.startMs);
  const pointOf = (s: SilenceInterval) => (target === "onset" ? s.endMs : (s.startMs + s.endMs) / 2);
  for (let i = 0; i < captions.length - 1; i++) {
    const a = captions[i];
    const b = captions[i + 1];
    const boundary = (a.endMs + b.startMs) / 2;
    let bestPoint = NaN;
    let bestDist = Infinity;
    for (const s of sil) {
      const p = pointOf(s);
      const d = Math.abs(p - boundary);
      if (d < bestDist) { bestDist = d; bestPoint = p; }
    }
    if (!Number.isFinite(bestPoint) || bestDist > maxSnapMs) continue;
    const snapTo = Math.round(bestPoint);
    if (snapTo - a.startMs < minCardMs) continue; // would crush card i
    if (b.endMs - snapTo < minCardMs) continue;   // would crush card i+1
    a.endMs = snapTo;
    b.startMs = snapTo;
  }
  return captions;
}

// Merge any caption shown for less than minMs into the PREVIOUS caption (combine
// text + extend its end) so a fast / over-split phrase isn't flashed on screen
// too briefly to read ("ขึ้นแว้บ–หายก่อนพูดจบ"). The first caption never merges
// backward and the previous caption keeps its tag. minMs <= 0 is a no-op.
//
// Pause-aware: a short caption that BEGINS at a real pause starts a new speech
// run, so it is NOT merged back across the pause (that would re-join what
// splitCardsAtSilences deliberately split). Pass the silence intervals to enable
// this; omit them to merge purely by duration.
//
// Used ONLY on the sentence/viral caption track (after snapCaptionsToSilences).
// The per-word timeline that feeds word-count modes (cardsByWordCount) is built
// separately by buildWordsFromTiming and never passes through here, so "1 word /
// card" modes keep every card.
export function mergeShortCaptions<T extends {
  text: string;
  startMs: number;
  endMs: number;
  startChar?: number;
  endChar?: number;
}>(
  captions: T[],
  minMs: number,
  silences: SilenceInterval[] = [],
  fullText?: string,
): T[] {
  if (minMs <= 0 || captions.length < 2) return captions;
  const atPause = (t: number) => silences.some((s) => t >= s.startMs - 60 && t <= s.endMs + 60);
  const out: T[] = [];
  for (const c of captions) {
    const prev = out[out.length - 1];
    if (prev && c.endMs - c.startMs < minMs && !atPause(c.startMs)) {
      prev.endMs = c.endMs;
      const sourceStartChar = prev.startChar;
      const sourceEndChar = c.endChar;
      if (
        typeof fullText === "string"
        && typeof sourceStartChar === "number"
        && typeof sourceEndChar === "number"
        && Number.isInteger(sourceStartChar)
        && Number.isInteger(sourceEndChar)
        && sourceStartChar >= 0
        && sourceEndChar >= sourceStartChar
        && sourceEndChar <= fullText.length
      ) {
        prev.text = fullText
          .slice(sourceStartChar, sourceEndChar)
          .replace(/\s+/gu, " ")
          .trim();
      } else {
        prev.text = `${prev.text} ${c.text}`.trim();
      }
      if (typeof sourceEndChar === "number") prev.endChar = sourceEndChar;
    } else {
      out.push({ ...c });
    }
  }
  return out;
}

// Split any card whose char range STRADDLES a real pause, inserting a boundary
// at the word that ends nearest the pause — so every detected pause becomes a
// card edge. Without this a long card straddles a pause (e.g. a real 0.6s gap
// mid-card): snapCaptionsToSilences can't move a boundary that isn't there, the
// card drifts across the gap, and the next card lands late. The split point is a
// word boundary (word.endChar) so a Thai word is never cut. Cards with no
// straddled pause are returned unchanged. Gemini-only (ElevenLabs char timing
// already sits on the real pauses).
export function splitCardsAtSilences(
  cards: ScriptCard[],
  words: TimedWord[],
  silences: SilenceInterval[],
  tolMs = 600,
): ScriptCard[] {
  if (cards.length === 0 || words.length === 0 || silences.length === 0) return cards;
  // candidate split positions = end of the word spoken just before each pause
  const splitChars = new Set<number>();
  for (const s of silences) {
    let best: TimedWord | null = null;
    let bestDist = Infinity;
    for (const w of words) {
      const d = Math.abs(w.endMs - s.startMs);
      if (d < bestDist) { bestDist = d; best = w; }
    }
    if (best && bestDist <= tolMs) splitChars.add(best.endChar);
  }
  if (splitChars.size === 0) return cards;
  const out: ScriptCard[] = [];
  for (const c of cards) {
    const inside = [...splitChars].filter((p) => p > c.startChar && p < c.endChar).sort((a, b) => a - b);
    if (inside.length === 0) { out.push(c); continue; }
    let s = c.startChar;
    for (const p of inside) {
      const piece: ScriptCard = { startChar: s, endChar: p };
      if (s === c.startChar && c.tag) piece.tag = c.tag; // only the first piece keeps the tag
      out.push(piece);
      s = p;
    }
    out.push({ startChar: s, endChar: c.endChar });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Card Line Budget — the final caption pass (CONTEXT.md; plan 2026-10-01 T1)
// ---------------------------------------------------------------------------

const CARD_OPENING_CHAR = /[\p{L}\p{N}\p{Ps}\p{Pi}]/u;
const CARD_OPENING_PUNCT = /[\p{Ps}\p{Pi}]/u; // never the last character of a Caption
const CARD_BINDS_BACK_CHAR = /[ๆฯ]/u; // repetition / abbreviation marks belong to the word before
const CARD_WORD_CHAR = /[\p{L}\p{N}]/u;
const CARD_NUMERIC_TAIL = /[0-9๐-๙][.,:/-]?$/u;
const CARD_DIGIT_HEAD = /^[0-9๐-๙]/u;
const CARD_CLOCK_TAIL = /[0-9๐-๙]{1,2}:[0-9๐-๙]{2}[^\S\r\n]*$/u;
// How far past the previous caption a caption's text may start (a dropped punctuation-only
// card, a skipped blank) before the pass treats it as unmapped and leaves it alone.
const CARD_SPAN_RESYNC_CHARS = 400;

// Thai nominalizing/compound-forming prefixes that, immediately followed by more Thai
// script with no space, bind to what follows as one semantic unit — even when
// Intl.Segmenter("th") itself offers a boundary there. Each entry: การ (การบ้าน, การเดินทาง),
// ความ (ความสัมพันธ์, ความเสียหาย), ผู้ (ผู้บริหาร, ผู้หญิง), นัก (นักเรียน, นักวิจัย),
// ชาว (ชาวบ้าน, ชาวนา), ช่าง (ช่างภาพ, ช่างไฟ), เครื่อง (เครื่องบิน, เครื่องดื่ม).
// ที่ is deliberately EXCLUDED: it is overwhelmingly a free function word (relative
// pronoun / locative / ordinal marker — e.g. the defect card's own "...อยู่ที่เด็กซึ่ง...")
// rather than a bound prefix, so blocking right after it would refuse far more good cuts
// than bad ones.
//
// The decision is made on the word segment that ENDS at the candidate break (the span back
// to the previous wordBoundaries index — the ICU segment, after the garan/loanword
// filtering wordBoundaries applies), never on a raw trailing-substring match: a suffix match
// also refused ต้องการ|ให้, โครงการ|นี้, บทความ|นี้, หนัก|มาก, บริการ|ลูกค้า (PR-A whole-branch
// review A1). Session ruling, no hand-written exception list:
//   (a) the segment IS exactly a prefix (ความ|สัมพันธ์, นัก|วิจัย, ผู้|บริหาร) → refuse;
//   (b) the segment only ENDS with a prefix → refuse only when Intl.Segmenter("th") reads
//       prefix + the next segment as ONE word-like segment, i.e. a dictionary compound. The
//       plan's own defect card is this case: "ทำการบ้าน" segments as "ทำการ" + "บ้าน"
//       ("operate" + "house"), but "การบ้าน" (homework) is one ICU word, so the cut is
//       refused; "ต้องการ" + "ให้" → "การให้" is two ICU words, so that cut stays available.
const CARD_NOMINALIZING_PREFIXES = ["เครื่อง", "ความ", "ชาว", "ช่าง", "การ", "ผู้", "นัก"];
// Forward-binding segments: a segment EXACTLY equal to an entry never allows a break after it
// when Thai follows. ICU lexicalizes the light verb ทำ + nominalizer ความ as one segment
// "ทำความ" and then splits ความ|สะอาด, so neither rule above sees it — yet ทำความ never stands
// alone (ทำความสะอาด, ทำความเข้าใจ, ทำความรู้จัก). Session ruling: this one entry only; it is
// not an exception list for anything rule (a)/(b) decides.
const CARD_FORWARD_BINDING_SEGMENTS = new Set(["ทำความ"]);
const CARD_THAI_SCRIPT_CHAR = /[฀-๿]/u;

function bindsToBoundThaiPrefix(
  segmentBefore: string,
  segmentAfter: string,
  isOneWord: (value: string) => boolean,
): boolean {
  if (CARD_FORWARD_BINDING_SEGMENTS.has(segmentBefore)) return true;
  return CARD_NOMINALIZING_PREFIXES.some((prefix) => (
    segmentBefore === prefix
    || (segmentBefore.endsWith(prefix) && isOneWord(prefix + segmentAfter))
  ));
}

const displayedCardText = (value: string) => value.replace(/\s+/gu, " ").trim();

// Word boundaries where one Caption may end and the next begin. Every result is a
// wordBoundaries index; on top of that the next visible character must open a readable
// unit (a letter, a digit, an opening bracket or quote — never ๆ / ฯ, never closing
// punctuation), the previous one must not be an opening bracket or quote, and a numeric
// value such as 08:30, 1,250.50 or "08:30 น." is never cut.
//
// Exported (T2) so the display-only line-break chooser in renderSubtitle.tsx reuses the
// exact same cut-filter — never a second boundary definition. `fullText` here can be a
// standalone string (e.g. one Caption's own text), since the function depends only on
// its own characters, not on an outer document.
export function cardCutBoundaries(fullText: string, turnedWidth?: number): number[] {
  const out: number[] = [];
  const { edges: boundaries, points } = captionWordBoundaries(fullText, turnedWidth);
  // Built only when a segment ending in a bound prefix actually needs rule (b).
  let compoundSegmenter: WordSegmenter | null | undefined;
  const isOneWord = (value: string): boolean => {
    if (compoundSegmenter === undefined) compoundSegmenter = thaiWordSegmenter();
    if (!compoundSegmenter) return false;
    const parts = Array.from(compoundSegmenter.segment(value));
    return parts.length === 1 && parts[0].isWordLike === true && parts[0].segment === value;
  };
  for (let index = 0; index < boundaries.length; index++) {
    const boundary = boundaries[index];
    if (boundary <= 0 || boundary >= fullText.length) continue;
    if (points.has(boundary)) { out.push(boundary); continue; }
    let next = boundary;
    while (next < fullText.length && /\s/u.test(fullText[next])) next++;
    if (next >= fullText.length) continue;
    const ch = String.fromCodePoint(fullText.codePointAt(next)!);
    if (!CARD_OPENING_CHAR.test(ch) || CARD_BINDS_BACK_CHAR.test(ch)) continue;
    let previous = boundary - 1;
    while (previous > 0 && /\s/u.test(fullText[previous])) previous--;
    if (CARD_OPENING_PUNCT.test(fullText[previous])) continue;
    if (next === boundary && CARD_DIGIT_HEAD.test(ch)
      && CARD_NUMERIC_TAIL.test(fullText.slice(Math.max(0, boundary - 2), boundary))) continue;
    // "08:30 น." is one value (the same rule groupTimedCaptionWords applies).
    if (fullText.startsWith("น.", next) && CARD_CLOCK_TAIL.test(fullText.slice(Math.max(0, boundary - 6), next))) continue;
    // Thai era/title abbreviations ("ค.ศ. 1351", "พ.ศ. 2569", "ดร.") bind to what follows.
    const prefixBeforeBoundary = fullText.slice(Math.max(0, boundary - 10), boundary).trimEnd();
    if (/(?:^|[\s([{"'“‘ก-ฮ])(?:ค\.ศ|พ\.ศ|จ\.ศ|ร\.ศ|ดร|นพ|พญ|รศ|ผศ)\.$/u.test(prefixBeforeBoundary)) continue;
    // Never cut right after a bound Thai nominalizing/compound prefix when the next segment
    // is itself Thai script with no space in between — rules (a)/(b) in the constant's doc
    // comment above (ความ|สัมพันธ์, ทำการ|บ้าน, ทำความ|สะอาด refused; ต้องการ|ให้, หนัก|มาก
    // allowed).
    if (next === boundary && CARD_THAI_SCRIPT_CHAR.test(ch) && bindsToBoundThaiPrefix(
      fullText.slice(boundaries[index - 1], boundary),
      fullText.slice(boundary, boundaries[index + 1] ?? fullText.length),
      isOneWord,
    )) continue;
    out.push(boundary);
  }
  return out;
}

// A caption's visible span on fullText: its non-whitespace code units matched in order,
// whitespace-insensitive, at or shortly after `from`. Null when the text is not there.
function captionSourceSpan(fullText: string, text: string, from: number): { start: number; end: number } | null {
  const visible = text.replace(/\s+/gu, "");
  if (!visible) return null;
  const endOfMatchAt = (position: number): number => {
    let p = position;
    for (let i = 0; i < visible.length; i++) {
      while (p < fullText.length && /\s/u.test(fullText[p])) p++;
      if (fullText[p] !== visible[i]) return -1;
      p++;
    }
    return p;
  };
  for (let p = from, scanned = 0; p < fullText.length && scanned <= CARD_SPAN_RESYNC_CHARS; p++, scanned++) {
    if (fullText[p] !== visible[0]) continue;
    const end = endOfMatchAt(p);
    if (end >= 0) return { start: p, end };
  }
  return null;
}

// Index of the first value in the ascending list that is > `value`.
function firstIndexAbove(sorted: readonly number[], value: number): number {
  let lo = 0;
  let hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (sorted[mid] <= value) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

// Card edges inside one caption span [start, end), chosen so every piece fits the budget.
// Balanced: k = ceil(width / capacity) pieces, each cut taken by findCut (newline, then
// whitespace, then the last word boundary) at or before the balanced target width.
function cardLineBudgetCuts(
  fullText: string,
  start: number,
  end: number,
  allowed: readonly number[],
  oneLine: number,
  lines: 1 | 2,
): number[] {
  const width = (a: number, b: number) => baseGraphemeCount(displayedCardText(fullText.slice(a, b)));
  const cutCost = isFirstLookText() ? undefined : sentenceCutCost(fullText);
  const capacity = lines * oneLine;
  const fits = (a: number, b: number): boolean => {
    const w = width(a, b);
    if (w <= oneLine) return true;
    if (lines === 1 || w > capacity) return false;
    // Two lines: some allowed break leaves both lines within one line's budget.
    for (let i = firstIndexAbove(allowed, a); i < allowed.length && allowed[i] < b; i++) {
      if (width(a, allowed[i]) <= oneLine && width(allowed[i], b) <= oneLine) return true;
    }
    return false;
  };
  // Largest index ≤ end whose displayed width from `a` stays ≤ limit. Whitespace is free
  // until a visible character follows, so the window reaches the start of the next word.
  const indexAtWidth = (a: number, limit: number): number => {
    let count = 0;
    let pendingSpace = false;
    let i = a;
    while (i < end) {
      const cp = fullText.codePointAt(i)!;
      const ch = String.fromCodePoint(cp);
      if (/\s/u.test(ch)) {
        if (count > 0) pendingSpace = true;
        i += ch.length;
        continue;
      }
      const add = (pendingSpace ? 1 : 0) + (/\p{Mn}/u.test(ch) ? 0 : 1);
      if (count + add > limit) break;
      count += add;
      pendingSpace = false;
      i += ch.length;
    }
    return i;
  };

  let lastWord = end - 1;
  while (lastWord >= start && !CARD_WORD_CHAR.test(fullText[lastWord])) lastWord--;
  const cuts: number[] = [];
  let from = start;
  while (!fits(from, end)) {
    let firstWord = from;
    while (firstWord < end && !CARD_WORD_CHAR.test(fullText[firstWord])) firstWord++;
    // Usable cuts leave a letter or digit on both sides: no punctuation-only piece.
    const lo = firstIndexAbove(allowed, Math.max(from, firstWord));
    const hi = firstIndexAbove(allowed, lastWord);
    const usable = allowed.slice(lo, hi);
    if (usable.length === 0) break; // one unbreakable word: never cut inside it
    const total = width(from, end);
    const target = Math.min(capacity, Math.ceil(total / Math.max(2, Math.ceil(total / capacity))));
    const hardMax = indexAtWidth(from, target);
    const minCut = indexAtWidth(from, Math.floor(target * 0.4));
    let cut = findCut(fullText, from, hardMax, minCut, usable);
    if (partsAmount(fullText, cut)) {
      const others = usable.filter((edge) => edge >= minCut && edge <= hardMax && !partsAmount(fullText, edge));
      cut = others.findLast((edge) => /\s/u.test(fullText[edge - 1] + fullText[edge])) ?? others.at(-1) ?? cut;
    }
    if (cutCost) {
      const inReach = usable.filter((edge) => edge >= minCut && edge <= indexAtWidth(from, capacity) && fits(from, edge));
      const middle = width(from, hardMax);
      const score = (edge: number) => cutCost(edge) + Math.abs(width(from, edge) - middle) * 0.12;
      if (inReach.length) cut = inReach.reduce((least, edge) => score(edge) < score(least) ? edge : least);
    }
    if (!usable.includes(cut)) {
      const atOrBelow = firstIndexAbove(usable, hardMax) - 1;
      cut = atOrBelow >= 0 ? usable[atOrBelow] : usable[0];
    }
    // A sentence piece must also break into two lines; shrink to the previous cut until it does.
    for (let i = usable.indexOf(cut) - 1; i >= 0 && !fits(from, cut); i--) cut = usable[i];
    cuts.push(cut);
    from = cut;
  }
  return cuts;
}

/**
 * Card Line Budget, enforced once over the finished caption track — after every timing
 * rung, LLM-accepted card and merge, just before `repairCaptionTiming`. A caption wider
 * than its budget (one line for word-count modes "1"–"4", two lines for "sentence", at
 * `subtitleSize`) is split into more captions at Thai word boundaries of fullText; every
 * other caption is returned untouched, and a track with nothing over budget is returned
 * as the same array.
 *
 * Text: only captions whose text is exactly the whitespace-collapsed fullText slice they
 * cover are split, and each piece is that slice cut at a word boundary — the pieces'
 * visible characters concatenate to the original caption's, so the textExact and
 * spacing checks see the same text. A caption that does not map onto fullText is left as is.
 * Timing: a split starts at the onset of the first word after the cut when `words` time it
 * inside the caption, otherwise at the base-grapheme proportion of the caption span. The
 * pieces partition the original [startMs, endMs] exactly: never reordered, never merged.
 * Other fields are copied to every piece, except that a split "hook" stays only on the
 * first piece and a split "cta" only on the last (the others become "body").
 */
export function enforceCardLineBudget<T extends { text: string; startMs: number; endMs: number }>(
  captions: T[],
  words: readonly TimedWord[] | null | undefined,
  fullText: string,
  mode: string | null | undefined,
  subtitleSize: number,
): T[] {
  if (captions.length === 0) return captions;
  const oneLine = maxCardCharsFor(subtitleSize);
  if (captions.every((caption) => baseGraphemeCount(displayedCardText(caption.text)) <= oneLine)) return captions;
  const lines = cardLineCount(mode);
  const allowed = fullText ? cardCutBoundaries(fullText).filter((cut) => !awaitsNumber(fullText, cut)) : [];
  const timedWords = words ?? [];
  const wordStarts = timedWords.map((word) => word.startChar);

  const out: T[] = [];
  let changed = false;
  let cursor = 0;
  for (const caption of captions) {
    const displayed = displayedCardText(caption.text);
    const span = fullText ? captionSourceSpan(fullText, displayed, cursor) : null;
    if (span) cursor = span.end;
    const sourceExact = Boolean(span && displayedCardText(fullText.slice(span.start, span.end)) === displayed);
    const overOneLine = baseGraphemeCount(displayed) > oneLine;

    if (span && sourceExact) {
      const cuts = overOneLine
        ? cardLineBudgetCuts(fullText, span.start, span.end, allowed, oneLine, lines)
        : [];
      const startMs = Number(caption.startMs);
      const endMs = Number(caption.endMs);
      // Split times: the next word's onset when it lies inside the caption, else proportional.
      const totalWidth = baseGraphemeCount(displayed);
      const times: number[] = [];
      for (const cut of cuts) {
        const previous = times.length ? times[times.length - 1] : startMs;
        const wordIndex = firstIndexAbove(wordStarts, cut - 1);
        const word = timedWords[wordIndex];
        let at = word && word.startChar < span.end ? Math.round(word.startMs) : NaN;
        if (!(at > previous && at < endMs)) {
          const before = baseGraphemeCount(displayedCardText(fullText.slice(span.start, cut)));
          at = Math.round(startMs + (endMs - startMs) * (before / totalWidth));
        }
        if (!(at > previous && at < endMs)) break;
        times.push(at);
      }
      if (cuts.length === 0 || times.length !== cuts.length) {
        out.push(caption);
        continue;
      }
      const edges = [span.start, ...cuts, span.end];
      const hasCharSpan = typeof (caption as { startChar?: unknown }).startChar === "number"
        && typeof (caption as { endChar?: unknown }).endChar === "number";
      const tag = (caption as { tag?: unknown }).tag;
      const lastPiece = edges.length - 2;
      for (let i = 0; i <= lastPiece; i++) {
        const piece: T = {
          ...caption,
          text: displayedCardText(fullText.slice(edges[i], edges[i + 1])),
          startMs: i === 0 ? caption.startMs : times[i - 1],
          endMs: i === lastPiece ? caption.endMs : times[i],
        };
        // A hook is the track's first card and a cta its last: only the matching piece keeps it.
        if ((tag === "hook" && i > 0) || (tag === "cta" && i < lastPiece)) Object.assign(piece, { tag: "body" });
        if (hasCharSpan) {
          // Keep the TimedCaption contract: the exact visible span on fullText.
          let first = edges[i];
          let last = edges[i + 1];
          while (first < last && /\s/u.test(fullText[first])) first++;
          while (last > first && /\s/u.test(fullText[last - 1])) last--;
          Object.assign(piece, { startChar: first, endChar: last });
        }
        out.push(piece);
      }
      changed = true;
      continue;
    }

    // HERO-158: Fallback for over-budget captions whose text cannot map verbatim onto
    // `fullText` (e.g. ASR upload_transcription cards whose spacing/punctuation differs
    // from `tx.fullText`): split `displayed` directly at Thai word boundaries with
    // proportional monotonic timestamps so no over-budget card escapes unsplit.
    if (overOneLine) {
      const localAllowed = cardCutBoundaries(displayed);
      const localCuts = cardLineBudgetCuts(displayed, 0, displayed.length, localAllowed, oneLine, lines);
      const startMs = Number(caption.startMs);
      const endMs = Number(caption.endMs);
      const totalWidth = Math.max(1, baseGraphemeCount(displayed));
      if (localCuts.length > 0 && Number.isFinite(startMs) && Number.isFinite(endMs) && endMs - startMs > localCuts.length) {
        const times: number[] = [];
        for (let idx = 0; idx < localCuts.length; idx++) {
          const cut = localCuts[idx]!;
          const previous = times.length ? times[times.length - 1]! : startMs;
          const remaining = localCuts.length - idx;
          const maxAt = endMs - remaining;
          const before = baseGraphemeCount(displayedCardText(displayed.slice(0, cut)));
          const proportional = Math.round(startMs + (endMs - startMs) * (before / totalWidth));
          const clamped = Math.max(previous + 1, Math.min(maxAt, proportional));
          if (!(clamped > previous && clamped < endMs)) break;
          times.push(clamped);
        }
        if (times.length === localCuts.length) {
          const edges = [0, ...localCuts, displayed.length];
          const tag = (caption as { tag?: unknown }).tag;
          const lastPiece = edges.length - 2;
          for (let i = 0; i <= lastPiece; i++) {
            const pieceBase = { ...caption } as Record<string, unknown>;
            delete pieceBase.startChar;
            delete pieceBase.endChar;
            const piece = {
              ...pieceBase,
              text: displayedCardText(displayed.slice(edges[i], edges[i + 1])),
              startMs: i === 0 ? caption.startMs : times[i - 1]!,
              endMs: i === lastPiece ? caption.endMs : times[i]!,
            } as T;
            if ((tag === "hook" && i > 0) || (tag === "cta" && i < lastPiece)) Object.assign(piece, { tag: "body" });
            out.push(piece);
          }
          changed = true;
          continue;
        }
      }
    }

    out.push(caption);
  }
  return changed ? out : captions;
}

// ---------------------------------------------------------------------------
// PCM math (Gemini returns s16le PCM; duration is exact from byte length)
// ---------------------------------------------------------------------------

export function pcmDurationMs(byteLength: number, sampleRate: number, channels = 1, bytesPerSample = 2): number {
  if (sampleRate <= 0 || channels <= 0 || bytesPerSample <= 0) return 0;
  return (byteLength / (sampleRate * channels * bytesPerSample)) * 1000;
}
