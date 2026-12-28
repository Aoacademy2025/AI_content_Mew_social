import {
  snapCardsToWordBoundaries,
  splitCaptionCards,
  splitSentenceCards,
  tokenizeWords,
  type TimedWord,
} from "@/lib/tts-timing";
import { prepareHeroVoiceSpeechText } from "@/lib/hero-voice-speech";
import { compareSubtitleContentToNarration } from "@/lib/subtitle-content-contract";
import {
  assessSubtitleSpeechCoverage,
  subtitleTimingRequiresSpeechCoverage,
  type SubtitleSpeechCoverage,
} from "@/lib/subtitle-speech-coverage";
import { fitsCardLineBudget } from "@/lib/card-line-budget";

export type SubtitleTimingSource =
  | "provider_alignment"
  | "tts_segment_timing"
  | "generated_tts_fallback"
  | "forced_alignment"
  | "partial_forced_alignment"
  | "upload_transcription"
  | "avatar_script_clock";

export type SubtitleQualityStatus = "passed" | "warning" | "failed";

export type SubtitleQualityCode =
  | "empty_script"
  | "empty_captions"
  | "empty_caption"
  | "text_mismatch"
  | "spacing_mismatch"
  | "unverified_alignment"
  | "invalid_timing"
  | "overlapping_timing"
  | "timing_out_of_bounds"
  | "missing_speech_coverage"
  | "invalid_speech_coverage"
  | "speech_coverage_incomplete"
  | "broken_thai_grapheme"
  | "punctuation_only_card"
  | "card_too_short"
  | "card_before_speech"
  | "card_exceeds_line_budget";

/** Everything a finding carries, shared by `failed` and `warning` (ADR 0056). */
type SubtitleQualityFinding = {
  timingSource: SubtitleTimingSource;
  textExact: boolean;
  code: SubtitleQualityCode;
  captionIndex?: number;
  speechCoverage?: SubtitleSpeechCoverage;
};

export type SubtitleQualityReport =
  | {
      status: "passed";
      timingSource: SubtitleTimingSource;
      textExact: boolean;
      captionCount: number;
      audioDurationMs: number;
      speechCoverage?: SubtitleSpeechCoverage;
    }
  | ({ status: "failed" } & SubtitleQualityFinding)
  | ({ status: "warning" } & SubtitleQualityFinding);

export interface SubtitleQualityInput {
  script: string;
  captions: Array<{ text: string; startMs: number; endMs: number }>;
  audioDurationMs: number;
  timingSource: SubtitleTimingSource;
  /** Acoustic end-of-speech evidence from the audio that produced these captions. */
  speechCoverage?: SubtitleSpeechCoverage;
  /** Applied word clock before grouping, repair or editing. */
  acousticWords?: readonly TimedWord[];
  /**
   * Card Line Budget (CONTEXT.md) inputs for the T3 line-fit finding — the job's
   * resolved subtitle mode and size (T4; read back through
   * `resolvedMcpSubtitleDesignFromInput`, never re-derived here). Omit to skip the
   * check entirely (a caller that has not resolved these yet) — it is never
   * promoted to a finding when absent.
   */
  cardLineBudget?: { mode: string | null | undefined; size: number };
}

export interface TranscriptWord {
  word: string;
  startMs: number;
  endMs: number;
}

const THAI_COMBINING_MARK_AT_START = /^[\u0E31\u0E34-\u0E3A\u0E47-\u0E4E]/u;
const PUNCTUATION_OR_SYMBOLS_ONLY = /^[\p{P}\p{S}\s]+$/u;
export const SUBTITLE_MIN_CARD_MS = 240;
const MIN_CARD_MS = SUBTITLE_MIN_CARD_MS;
const AUDIO_END_TOLERANCE_MS = 250;

function canonicalVisibleText(value: string): string {
  return value.normalize("NFC").replace(/\s+/gu, "");
}

// Compare by position in the complete spoken text, not by card index or
// substring search: regrouping and repeated Thai phrases are both common.
export function findEarlySubtitleCards(
  captions: SubtitleQualityInput["captions"], words: readonly TimedWord[], audioDurationMs: number,
): number[] {
  const lexical = (text: string) => text.normalize("NFC").replace(/[^\p{L}\p{M}\p{N}]/gu, "");
  const starts = new Map<number, number>();
  let spoken = "";
  for (const w of words) {
    if (!w || typeof w.word !== "string" || !Number.isFinite(w.startMs)
      || !(w.startMs >= 0 && w.startMs < w.endMs && w.endMs <= audioDurationMs)) return [];
    const token = lexical(w.word);
    if (token) starts.set(spoken.length, w.startMs);
    spoken += token;
  }
  const early: number[] = [];
  let cursor = 0;
  for (const [index, card] of captions.entries()) {
    const token = lexical(card.text);
    if (!spoken.startsWith(token, cursor)) return [];
    const onset = starts.get(cursor);
    // Leave room for frame rounding, short-card repair and normal animation.
    if (token && onset !== undefined && onset - card.startMs >= 300) early.push(index);
    cursor += token.length;
  }
  return cursor === spoken.length ? early : [];
}

function canonicalCardSpacing(value: string): string {
  return value
    .normalize("NFC")
    .trim()
    .replace(/([^\s])[ \t\u00A0]+([\u0E31\u0E33-\u0E3A\u0E47-\u0E4E])/gu, "$1$2")
    .replace(/([\u0E40-\u0E44])[ \t\u00A0]+([\u0E01-\u0E2E])/gu, "$1$2")
    .replace(/(?<=[\u0E00-\u0E7F])\r?\n(?=[\u0E00-\u0E7F])/gu, "")
    .replace(/\s+/gu, " ");
}

/**
 * Card boundaries may consume surrounding source whitespace because each card is rendered
 * independently. Whitespace inside a displayed card must remain exact after normalizing a
 * run (including authored line breaks) to one space.
 */
function hasExactInternalSpacing(
  script: string,
  captions: SubtitleQualityInput["captions"],
): { passed: true } | { passed: false; captionIndex: number } {
  const source = script.normalize("NFC");
  const visibleSource: Array<{ start: number; end: number }> = [];
  let offset = 0;
  for (const char of source) {
    const start = offset;
    offset += char.length;
    if (!/\s/u.test(char)) visibleSource.push({ start, end: offset });
  }

  let visibleCursor = 0;
  for (let captionIndex = 0; captionIndex < captions.length; captionIndex += 1) {
    const caption = captions[captionIndex];
    const visibleLength = Array.from(caption.text.normalize("NFC"))
      .filter((char) => !/\s/u.test(char)).length;
    if (visibleLength === 0) return { passed: false, captionIndex };
    const first = visibleSource[visibleCursor];
    const last = visibleSource[visibleCursor + visibleLength - 1];
    if (!first || !last) return { passed: false, captionIndex };
    const sourceCard = source.slice(first.start, last.end);
    if (canonicalCardSpacing(caption.text) !== canonicalCardSpacing(sourceCard)) {
      return { passed: false, captionIndex };
    }
    visibleCursor += visibleLength;
  }
  return { passed: true };
}

export type TranscriptAlignmentFailureCode =
  | "empty_source"
  | "empty_transcript"
  | "no_usable_words"
  | "overlapping_timing"
  | "implausible_timing_density"
  | "text_mismatch"
  | "numeric_claim_mismatch"
  | "numeric_context_mismatch"
  | "incomplete_alignment";

export type TranscriptAlignmentResult =
  | { status: "aligned"; words: TimedWord[]; method: "exact" | "fuzzy"; similarity: number }
  | {
      status: "failed";
      code: TranscriptAlignmentFailureCode;
      /**
       * HERO-13: the words the exact walk DID measure before it ran out of
       * transcript. Present only for `incomplete_alignment`, where the matcher
       * stopped because one side ended rather than because the two texts
       * diverged. The caller may project these onto the script and span the
       * rest; it is evidence, never a clock on its own.
       */
      partialWords?: TimedWord[];
    };

const MIN_FUZZY_ALIGNMENT_SIMILARITY = 0.92;
const MAX_FUZZY_ALIGNMENT_CELLS = 12_000_000;
const DENSE_TIMING_WINDOW_WORDS = 5;
const MIN_DENSE_TIMING_WINDOW_MS = 300;

/**
 * Reject a transcript projection that is monotonic but acoustically impossible.
 * Fuzzy text alignment can otherwise map a missing ASR phrase onto a one-digit
 * millisecond span; the captions remain text-exact while flashing unreadably.
 */
export function hasPlausibleAlignedWordTiming(
  words: Array<{ startMs: number; endMs: number }>,
): boolean {
  if (words.length < DENSE_TIMING_WINDOW_WORDS) return true;
  for (let index = 0; index + DENSE_TIMING_WINDOW_WORDS <= words.length; index += 1) {
    const first = words[index];
    const last = words[index + DENSE_TIMING_WINDOW_WORDS - 1];
    if (last.endMs - first.startMs < MIN_DENSE_TIMING_WINDOW_MS) return false;
  }
  return true;
}
const THAI_DIGIT_WORDS = [
  "ศูนย์", "หนึ่ง", "สอง", "สาม", "สี่", "ห้า", "หก", "เจ็ด", "แปด", "เก้า",
] as const;
const THAI_NUMBER_WORDS = new Set<string>([
  ...THAI_DIGIT_WORDS,
  "เอ็ด", "ยี่", "ยี่สิบ", "สิบ", "ร้อย", "พัน", "หมื่น", "แสน", "ล้าน", "จุด", "ลบ", "บวก",
]);
const THAI_NUMBER_SPEECH_PARTS = [...THAI_NUMBER_WORDS].sort((left, right) => right.length - left.length);
const THAI_DIGITS = "๐๑๒๓๔๕๖๗๘๙";
const CONTEXTUAL_DIGIT_SEQUENCE_RE = /(?:เบอร์(?:โทร(?:ศัพท์)?)?|โทรศัพท์|OTP|PIN|รหัส(?:ผ่าน|ยืนยัน|ไปรษณีย์|สินค้า)?|เลขบัญชี|เลขบัตร(?:ประชาชน|เครดิต)?|เลขประจำตัว)(\s*)([\p{N}](?:[\p{N} -]*[\p{N}])?)/giu;

function canonicalSpeechText(value: string): string {
  // TTS and ASR are allowed to use the spoken Thai form of authored numbers
  // and reviewed pronunciations (for example `2026` → `สองพันยี่สิบหก`).
  // Normalize both sides through the same deterministic speech contract before
  // transferring timestamps; displayed caption text still comes only from the
  // untouched source ranges below.
  return prepareHeroVoiceSpeechText(value)
    .normalize("NFC")
    .replace(/\u0E4D\u0E32/gu, "\u0E33")
    .replace(/\u0E40\u0E40/gu, "\u0E41")
    .replace(/[\u200B-\u200D\uFEFF\u00AD]/gu, "")
    .toLocaleLowerCase("th")
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, "");
}

function sourceWordHasNumericClaim(value: string): boolean {
  const normalized = value.normalize("NFC");
  return /\p{N}/u.test(normalized) || THAI_NUMBER_WORDS.has(canonicalSpeechText(normalized));
}

function isEntireThaiNumberSpeech(value: string): boolean {
  if (!value) return false;
  let cursor = 0;
  while (cursor < value.length) {
    const part = THAI_NUMBER_SPEECH_PARTS.find((candidate) => value.startsWith(candidate, cursor));
    if (!part) return false;
    cursor += part.length;
  }
  return true;
}

function contextualDigitSequenceWordIndexes(
  fullText: string,
  sourceWords: ReturnType<typeof tokenizeWords>,
): Set<number> {
  const indexes = new Set<number>();
  CONTEXTUAL_DIGIT_SEQUENCE_RE.lastIndex = 0;
  for (const match of fullText.matchAll(CONTEXTUAL_DIGIT_SEQUENCE_RE)) {
    const digitSequence = match[2];
    const matchStart = match.index ?? 0;
    const sequenceOffset = match[0].lastIndexOf(digitSequence);
    const sequenceStart = matchStart + Math.max(0, sequenceOffset);
    const sequenceEnd = sequenceStart + digitSequence.length;
    sourceWords.forEach((word, wordIndex) => {
      if (
        sourceWordHasNumericClaim(word.word)
        && word.endChar > sequenceStart
        && word.startChar < sequenceEnd
      ) {
        indexes.add(wordIndex);
      }
    });
  }
  CONTEXTUAL_DIGIT_SEQUENCE_RE.lastIndex = 0;
  return indexes;
}

function canonicalDigitSequenceText(value: string): string {
  return value
    .normalize("NFC")
    .replace(/[๐-๙]/gu, (digit) => String(THAI_DIGITS.indexOf(digit)))
    .replace(/\d/gu, (digit) => THAI_DIGIT_WORDS[Number(digit)])
    .replace(/[^\p{L}\p{M}]+/gu, "");
}

type ComparableSourceWords = {
  words: string[];
  hardNumericWordIndexes: Set<number>;
};

function applyPreparedSpeechSpan(
  fullText: string,
  sourceWords: ReturnType<typeof tokenizeWords>,
  comparable: string[],
  hardNumericWordIndexes: Set<number>,
  startChar: number,
  endChar: number,
): void {
  const wordIndexes = sourceWords
    .map((word, wordIndex) => word.endChar > startChar && word.startChar < endChar ? wordIndex : -1)
    .filter((wordIndex) => wordIndex >= 0);
  if (wordIndexes.length === 0) return;
  const speechChars = Array.from(canonicalSpeechText(fullText.slice(startChar, endChar)));
  if (speechChars.length < wordIndexes.length) return;

  let speechCursor = 0;
  let remainingWeight = wordIndexes.reduce(
    (sum, wordIndex) => sum + Math.max(1, Array.from(comparable[wordIndex]).length),
    0,
  );
  wordIndexes.forEach((wordIndex, localIndex) => {
    const remainingWords = wordIndexes.length - localIndex - 1;
    const available = speechChars.length - speechCursor;
    const weight = Math.max(1, Array.from(comparable[wordIndex]).length);
    const take = localIndex === wordIndexes.length - 1
      ? available
      : Math.min(
          available - remainingWords,
          Math.max(1, Math.round((available * weight) / Math.max(1, remainingWeight))),
        );
    comparable[wordIndex] = speechChars.slice(speechCursor, speechCursor + take).join("");
    hardNumericWordIndexes.add(wordIndex);
    speechCursor += take;
    remainingWeight -= weight;
  });
}

function comparableSourceWords(
  fullText: string,
  sourceWords: ReturnType<typeof tokenizeWords>,
  transcriptComparableText: string,
): ComparableSourceWords {
  const comparable = sourceWords.map((word) => canonicalSpeechText(word.word));
  const hardNumericWordIndexes = new Set<number>();
  const digitSequenceWordIndexes = contextualDigitSequenceWordIndexes(fullText, sourceWords);
  digitSequenceWordIndexes.forEach((wordIndex) => {
    comparable[wordIndex] = canonicalDigitSequenceText(sourceWords[wordIndex].word);
    hardNumericWordIndexes.add(wordIndex);
  });

  sourceWords.forEach((word, wordIndex) => {
    if (!/\p{N}/u.test(word.word)) return;
    const previousEnd = wordIndex > 0 ? sourceWords[wordIndex - 1].endChar : 0;
    const prefixGap = fullText.slice(previousEnd, word.startChar);
    const contextualPrefix = prefixGap.match(/([+\-฿$€£])\s*$/u)?.[1];
    let spokenPrefix = "";
    if (contextualPrefix) {
      const signPosition = word.startChar - prefixGap.length + prefixGap.lastIndexOf(contextualPrefix);
      const beforeSign = signPosition > 0 ? fullText[signPosition - 1] : "";
      if (
        "฿$€£".includes(contextualPrefix)
        || !beforeSign
        || !/[\p{L}\p{M}\p{N}]/u.test(beforeSign)
      ) {
        spokenPrefix = contextualPrefix;
        comparable[wordIndex] = canonicalSpeechText(`${contextualPrefix}${word.word}`);
      }
    }

    const next = sourceWords[wordIndex + 1];
    const suffixEnd = next?.startChar ?? fullText.length;
    const suffixGap = fullText.slice(word.endChar, suffixEnd);
    if (/^\s*%/u.test(suffixGap)) {
      comparable[wordIndex] = canonicalSpeechText(`${word.word}%`);
    }

    // Contextual units can change the spoken form of the number itself. Thai
    // baht decimals are the important case: `1.05 บาท` is spoken as
    // `หนึ่งบาทห้าสตางค์`, not `หนึ่งจุดศูนย์ห้าบาท`. Keep a monotonic display
    // projection by assigning the amount prefix to the numeric token and the
    // remaining currency speech to the authored unit token.
    if (next?.word === "บาท") {
      const phrase = fullText.slice(word.startChar, next.endChar);
      const spokenPhrase = canonicalSpeechText(`${spokenPrefix}${phrase}`);
      const bahtIndex = spokenPhrase.indexOf("บาท");
      const satangIndex = spokenPhrase.indexOf("สตางค์");
      const splitAt = bahtIndex > 0 ? bahtIndex : satangIndex > 0 ? satangIndex : -1;
      if (splitAt > 0 && transcriptComparableText.includes(spokenPhrase)) {
        comparable[wordIndex] = spokenPhrase.slice(0, splitAt);
        comparable[wordIndex + 1] = spokenPhrase.slice(splitAt);
      }
    }

    if (next) {
      const contextualPhrase = canonicalSpeechText(
        `${spokenPrefix}${fullText.slice(word.startChar, next.endChar)}`,
      );
      const numericSpeech = comparable[wordIndex];
      if (
        numericSpeech.length > 0
        && contextualPhrase.startsWith(numericSpeech)
        && contextualPhrase.length > numericSpeech.length
        && transcriptComparableText.includes(contextualPhrase)
      ) {
        comparable[wordIndex + 1] = contextualPhrase.slice(numericSpeech.length);
      }
    }
  });

  // Structured numeric expressions are rewritten as a phrase by the speech
  // contract, so no single display token owns all spoken characters. Partition
  // the prepared phrase monotonically across its authored words. Sentence-card
  // timing remains acoustic, and the whole phrase is marked hard so a changed
  // date/time/range can never pass through fuzzy edit distance.
  const structuredPatterns = [
    /วันที่\s+[\p{N}]{1,2}[/-][\p{N}]{1,2}[/-][\p{N}]{4}/giu,
    /(?<![\p{N}])[\p{N}]{4}-[\p{N}]{2}-[\p{N}]{2}(?![\p{N}])/giu,
    /เวลา\s*[\p{N}]{1,2}[:.][\p{N}]{2}(?:\s*น\.)?/giu,
    /[\p{N}]{1,2}[:.][\p{N}]{2}\s*น\./giu,
    /[+-]?[\p{N}][\p{N},]*(?:\.[\p{N}]+)?\s*[–—]\s*[+-]?[\p{N}][\p{N},]*(?:\.[\p{N}]+)?/giu,
    /[+-]?[\p{N}][\p{N},]*(?:\.[\p{N}]+)?\s+-\s+[+-]?[\p{N}][\p{N},]*(?:\.[\p{N}]+)?/giu,
  ];
  const structuredRanges = structuredPatterns.flatMap((pattern) =>
    [...fullText.matchAll(pattern)].flatMap((match) => {
      const prepared = canonicalSpeechText(match[0]);
      return transcriptComparableText.includes(prepared)
        ? [{
            startChar: match.index ?? 0,
            endChar: (match.index ?? 0) + match[0].length,
          }]
        : [];
    }),
  ).sort((left, right) =>
    left.startChar - right.startChar
    || (right.endChar - right.startChar) - (left.endChar - left.startChar),
  );
  const appliedRanges: Array<{ startChar: number; endChar: number }> = [];
  for (const range of structuredRanges) {
    if (appliedRanges.some((applied) =>
      range.startChar < applied.endChar && range.endChar > applied.startChar,
    )) continue;
    applyPreparedSpeechSpan(
      fullText,
      sourceWords,
      comparable,
      hardNumericWordIndexes,
      range.startChar,
      range.endChar,
    );
    appliedRanges.push(range);
  }
  return { words: comparable, hardNumericWordIndexes };
}

function alignTranscriptWordsExactly(
  sourceWords: ReturnType<typeof tokenizeWords>,
  usableTranscript: TranscriptWord[],
): TranscriptAlignmentResult {
  const tokenText = (value: string) => canonicalVisibleText(value.trim());
  const aligned: TimedWord[] = [];
  let sourceIndex = 0;
  let transcriptIndex = 0;
  while (sourceIndex < sourceWords.length && transcriptIndex < usableTranscript.length) {
    const sourceStart = sourceIndex;
    const transcriptStart = transcriptIndex;
    let sourceText = tokenText(sourceWords[sourceIndex++].word);
    let transcriptText = tokenText(usableTranscript[transcriptIndex++].word);

    while (sourceText !== transcriptText) {
      if (sourceText.length < transcriptText.length && transcriptText.startsWith(sourceText)) {
        if (sourceIndex >= sourceWords.length) return { status: "failed", code: "text_mismatch" };
        sourceText += tokenText(sourceWords[sourceIndex++].word);
      } else if (transcriptText.length < sourceText.length && sourceText.startsWith(transcriptText)) {
        if (transcriptIndex >= usableTranscript.length) return { status: "failed", code: "text_mismatch" };
        transcriptText += tokenText(usableTranscript[transcriptIndex++].word);
      } else {
        return { status: "failed", code: "text_mismatch" };
      }
    }

    const sourceGroup = sourceWords.slice(sourceStart, sourceIndex);
    const transcriptGroup = usableTranscript.slice(transcriptStart, transcriptIndex);
    const transcriptLengths = transcriptGroup.map((word) => tokenText(word.word).length);
    const totalChars = transcriptLengths.reduce((sum, length) => sum + length, 0);
    if (totalChars <= 0) return { status: "failed", code: "text_mismatch" };

    const timeAt = (charOffset: number, edge: "start" | "end"): number => {
      let cursor = 0;
      for (let index = 0; index < transcriptGroup.length; index += 1) {
        const word = transcriptGroup[index];
        const length = transcriptLengths[index];
        const next = cursor + length;
        if (charOffset < next || (edge === "end" && charOffset === next)) {
          const ratio = Math.max(0, Math.min(1, (charOffset - cursor) / Math.max(1, length)));
          return word.startMs + (word.endMs - word.startMs) * ratio;
        }
        cursor = next;
      }
      return transcriptGroup[transcriptGroup.length - 1].endMs;
    };

    let sourceCharOffset = 0;
    for (const source of sourceGroup) {
      const length = tokenText(source.word).length;
      const startMs = timeAt(sourceCharOffset, "start");
      sourceCharOffset += length;
      const endMs = timeAt(sourceCharOffset, "end");
      aligned.push({
        word: source.word,
        startMs: Math.round(startMs),
        endMs: Math.max(Math.round(startMs) + 1, Math.round(endMs)),
        startChar: source.startChar,
        endChar: source.endChar,
      });
    }
  }
  if (sourceIndex === sourceWords.length && transcriptIndex === usableTranscript.length) {
    return { status: "aligned", words: aligned, method: "exact", similarity: 1 };
  }
  // HERO-13: one side ran out. The words matched up to that point are real
  // measurements — hand them back so a long clip whose transcript lost a chunk
  // keeps the timing it did earn instead of falling all the way to the estimate.
  return { status: "failed", code: "incomplete_alignment", ...(aligned.length ? { partialWords: aligned } : {}) };
}

/**
 * Recover timestamps from a complete ASR projection that differs from the authored
 * script only by a small spelling/segmentation error. The text that reaches captions
 * still comes exclusively from `sourceWords`; this routine only transfers monotonic
 * acoustic timestamps. Numeric claims are compared through the deterministic
 * speech contract and remain exact across their aligned acoustic span, so fuzzy
 * recovery can accept `5,000` ↔ `ห้าพัน` but never turn 5,000 into 500.
 */
function alignTranscriptWordsFuzzily(
  fullText: string,
  sourceWords: ReturnType<typeof tokenizeWords>,
  usableTranscript: TranscriptWord[],
): TranscriptAlignmentResult {
  const transcriptComparableWords = usableTranscript.map((word) => canonicalSpeechText(word.word));
  const transcriptComparableText = transcriptComparableWords.join("");
  const sourceChars: string[] = [];
  const sourceWordByChar: number[] = [];
  const comparableSource = comparableSourceWords(fullText, sourceWords, transcriptComparableText);
  const sourceComparableWords = comparableSource.words;
  sourceWords.forEach((word, wordIndex) => {
    const comparableWord = sourceComparableWords[wordIndex];
    for (const char of Array.from(comparableWord)) {
      sourceChars.push(char);
      sourceWordByChar.push(wordIndex);
    }
  });

  const transcriptChars: string[] = [];
  const transcriptCharTimes: Array<{ startMs: number; endMs: number }> = [];
  const transcriptWordByChar: number[] = [];
  const transcriptWordCharRanges: Array<{ start: number; end: number }> = [];
  for (let wordIndex = 0; wordIndex < usableTranscript.length; wordIndex += 1) {
    const word = usableTranscript[wordIndex];
    const chars = Array.from(transcriptComparableWords[wordIndex]);
    const start = transcriptChars.length;
    chars.forEach((char, index) => {
      const startRatio = index / chars.length;
      const endRatio = (index + 1) / chars.length;
      transcriptChars.push(char);
      transcriptWordByChar.push(wordIndex);
      transcriptCharTimes.push({
        startMs: word.startMs + (word.endMs - word.startMs) * startRatio,
        endMs: word.startMs + (word.endMs - word.startMs) * endRatio,
      });
    });
    transcriptWordCharRanges.push({ start, end: transcriptChars.length });
  }

  const n = sourceChars.length;
  const m = transcriptChars.length;
  if (n === 0 || m === 0 || (n + 1) * (m + 1) > MAX_FUZZY_ALIGNMENT_CELLS) {
    return { status: "failed", code: "text_mismatch" };
  }
  // Direction matrix: 1=diagonal, 2=delete source char, 3=insert transcript char.
  // One byte per cell keeps a three-minute Thai script well below worker memory limits.
  const stride = m + 1;
  const directions = new Uint8Array((n + 1) * stride);
  let previous = new Uint32Array(stride);
  let current = new Uint32Array(stride);
  for (let j = 1; j <= m; j += 1) {
    previous[j] = j;
    directions[j] = 3;
  }
  for (let i = 1; i <= n; i += 1) {
    current[0] = i;
    directions[i * stride] = 2;
    for (let j = 1; j <= m; j += 1) {
      const diagonal = previous[j - 1] + (sourceChars[i - 1] === transcriptChars[j - 1] ? 0 : 1);
      const deletion = previous[j] + 1;
      const insertion = current[j - 1] + 1;
      if (diagonal <= deletion && diagonal <= insertion) {
        current[j] = diagonal;
        directions[i * stride + j] = 1;
      } else if (deletion <= insertion) {
        current[j] = deletion;
        directions[i * stride + j] = 2;
      } else {
        current[j] = insertion;
        directions[i * stride + j] = 3;
      }
    }
    [previous, current] = [current, previous];
  }

  const distance = previous[m];
  const similarity = 1 - distance / Math.max(n, m);
  if (similarity < MIN_FUZZY_ALIGNMENT_SIMILARITY) {
    return { status: "failed", code: "text_mismatch" };
  }

  const transcriptCharBySourceChar = new Int32Array(n);
  transcriptCharBySourceChar.fill(-1);
  let i = n;
  let j = m;
  while (i > 0 || j > 0) {
    const direction = directions[i * stride + j];
    if (direction === 1) {
      transcriptCharBySourceChar[i - 1] = j - 1;
      i -= 1;
      j -= 1;
    } else if (direction === 2) {
      i -= 1;
    } else if (direction === 3) {
      j -= 1;
    } else {
      return { status: "failed", code: "text_mismatch" };
    }
  }

  // A numeric value is a hard content claim. Speech normalization lets an
  // authored value align to its equivalent spoken form, but fuzzy edit distance
  // must never turn one value into another inside an otherwise long script.
  // Require every normalized character of each numeric source token to match a
  // contiguous transcript range, with no inserted speech at either boundary.
  // Thus `5,000` ↔ `ห้าพัน` passes while `5,000` ↔ `ห้าร้อย` and
  // `20` ↔ `ยี่สิบห้า` both fail closed.
  const numericWordIndexSet = new Set<number>(comparableSource.hardNumericWordIndexes);
  sourceWords.forEach((word, wordIndex) => {
    if (!sourceWordHasNumericClaim(word.word)) return;
    numericWordIndexSet.add(wordIndex);
    const nextWord = sourceWords[wordIndex + 1];
    if (
      nextWord
      && sourceComparableWords[wordIndex + 1] !== canonicalSpeechText(nextWord.word)
    ) {
      numericWordIndexSet.add(wordIndex + 1);
    }
  });
  const numericWordIndexes = [...numericWordIndexSet].sort((left, right) => left - right);
  const containsNumericTranscriptSpeech = (start: number, end: number): boolean => {
    if (end <= start) return false;
    const wordIndexes = new Set(transcriptWordByChar.slice(start, end));
    return [...wordIndexes].some((wordIndex) => {
      const fullWord = transcriptComparableWords[wordIndex];
      if (!isEntireThaiNumberSpeech(fullWord)) return false;
      const range = transcriptWordCharRanges[wordIndex];
      const overlap = transcriptChars.slice(Math.max(start, range.start), Math.min(end, range.end)).join("");
      return isEntireThaiNumberSpeech(overlap);
    });
  };
  const nearestMappedTranscriptBefore = (sourceCharIndex: number): number => {
    for (let index = sourceCharIndex - 1; index >= 0; index -= 1) {
      const mapped = transcriptCharBySourceChar[index];
      if (mapped >= 0) return mapped;
    }
    return -1;
  };
  const nearestMappedTranscriptAfter = (sourceCharIndex: number): number => {
    for (let index = sourceCharIndex + 1; index < sourceChars.length; index += 1) {
      const mapped = transcriptCharBySourceChar[index];
      if (mapped >= 0) return mapped;
    }
    return transcriptChars.length;
  };
  for (const numericWordIndex of numericWordIndexes) {
    const sourceIndexes: number[] = [];
    for (let sourceCharIndex = 0; sourceCharIndex < sourceWordByChar.length; sourceCharIndex += 1) {
      if (sourceWordByChar[sourceCharIndex] === numericWordIndex) sourceIndexes.push(sourceCharIndex);
    }
    if (sourceIndexes.length === 0) return { status: "failed", code: "numeric_claim_mismatch" };

    let mapped = sourceIndexes.map((sourceCharIndex) => transcriptCharBySourceChar[sourceCharIndex]);
    const isExactContiguousMapping = () => mapped.every((transcriptCharIndex, index) =>
      transcriptCharIndex >= 0
      && transcriptChars[transcriptCharIndex] === sourceChars[sourceIndexes[index]]
      && (index === 0 || transcriptCharIndex === mapped[index - 1] + 1),
    );
    if (!isExactContiguousMapping()) {
      // Global edit distance can assign one character of a correct numeric word
      // to a nearby repeated phrase (prod: authored/ASR both said "ตีสาม", but
      // an inserted sound effect made the final ม map to the following word).
      // Recover only an exact local occurrence near the partial DP anchor. A
      // wholly changed value still has numeric speech in the acoustic gap and
      // remains red. If ASR omitted the source number entirely, report missing
      // alignment evidence instead so generated TTS can use its explicit
      // degraded fallback without treating silence as a contradictory claim.
      const mappedEvidence = mapped.filter((transcriptCharIndex) => transcriptCharIndex >= 0);
      if (mappedEvidence.length === 0) {
        const previousMapped = nearestMappedTranscriptBefore(sourceIndexes[0]);
        const nextMapped = nearestMappedTranscriptAfter(sourceIndexes[sourceIndexes.length - 1]);
        return {
          status: "failed",
          code: containsNumericTranscriptSpeech(
            previousMapped < 0 ? 0 : previousMapped + 1,
            nextMapped,
          )
            ? "numeric_claim_mismatch"
            : "incomplete_alignment",
        };
      }
      const target = sourceIndexes.map((sourceCharIndex) => sourceChars[sourceCharIndex]).join("");
      const anchorStart = Math.min(...mappedEvidence);
      const previousMapped = nearestMappedTranscriptBefore(sourceIndexes[0]);
      const nextMapped = nearestMappedTranscriptAfter(sourceIndexes[sourceIndexes.length - 1]);
      const maxAnchorDistance = Math.max(12, target.length * 2);
      const candidates: number[] = [];
      let candidateStart = transcriptComparableText.indexOf(target);
      while (candidateStart >= 0) {
        const candidateEnd = candidateStart + target.length;
        if (
          Math.abs(candidateStart - anchorStart) <= maxAnchorDistance
          && (previousMapped < 0 || candidateStart > previousMapped)
          && (nextMapped < 0 || candidateEnd <= nextMapped)
        ) {
          candidates.push(candidateStart);
        }
        candidateStart = transcriptComparableText.indexOf(target, candidateStart + 1);
      }
      if (candidates.length === 0) return { status: "failed", code: "numeric_claim_mismatch" };
      const recoveredStart = candidates.sort((left, right) =>
        Math.abs(left - anchorStart) - Math.abs(right - anchorStart),
      )[0];
      const recovered = sourceIndexes.map((_, index) => recoveredStart + index);
      const recoveredSet = new Set(recovered);
      // Do not let an adjacent omitted source word keep borrowing a character
      // that is now proven to belong to the numeric claim. It will correctly
      // surface as incomplete_alignment instead of inventing speech timing.
      transcriptCharBySourceChar.forEach((transcriptCharIndex, sourceCharIndex) => {
        if (!sourceIndexes.includes(sourceCharIndex) && recoveredSet.has(transcriptCharIndex)) {
          transcriptCharBySourceChar[sourceCharIndex] = -1;
        }
      });
      sourceIndexes.forEach((sourceCharIndex, index) => {
        transcriptCharBySourceChar[sourceCharIndex] = recovered[index];
      });
      mapped = recovered;
    }

    const firstSourceIndex = sourceIndexes[0];
    const lastSourceIndex = sourceIndexes[sourceIndexes.length - 1];
    // ASR may omit or misspell the first character of the neighboring word.
    // Bound the context by the nearest acoustic evidence instead of treating an
    // unmapped immediate neighbor as a numeric failure. Any inserted numeric
    // continuation still remains inside this wider gap and is rejected below.
    const previousTranscriptIndex = nearestMappedTranscriptBefore(firstSourceIndex);
    const nextTranscriptIndex = nearestMappedTranscriptAfter(lastSourceIndex);
    const sourcePrefix = sourceChars.slice(0, firstSourceIndex).join("");
    const sourceSuffix = sourceChars.slice(lastSourceIndex + 1).join("");
    const leftAdjacentIndex = mapped[0] - 1;
    const rightAdjacentIndex = mapped[mapped.length - 1] + 1;
    const leftAdjacentWordIndex = leftAdjacentIndex >= 0
      ? transcriptWordByChar[leftAdjacentIndex]
      : -1;
    const rightAdjacentWordIndex = rightAdjacentIndex < transcriptChars.length
      ? transcriptWordByChar[rightAdjacentIndex]
      : -1;
    const leftContinuation = leftAdjacentWordIndex >= 0
      && isEntireThaiNumberSpeech(transcriptComparableWords[leftAdjacentWordIndex])
      ? transcriptChars.slice(
          transcriptWordCharRanges[leftAdjacentWordIndex].start,
          mapped[0],
        ).join("")
      : "";
    const rightContinuation = rightAdjacentWordIndex >= 0
      && isEntireThaiNumberSpeech(transcriptComparableWords[rightAdjacentWordIndex])
      ? transcriptChars.slice(
          rightAdjacentIndex,
          transcriptWordCharRanges[rightAdjacentWordIndex].end,
        ).join("")
      : "";
    const hasChangedLeftNumericContinuation = isEntireThaiNumberSpeech(leftContinuation)
      && !sourcePrefix.endsWith(leftContinuation);
    const hasChangedRightNumericContinuation = isEntireThaiNumberSpeech(rightContinuation)
      && !sourceSuffix.startsWith(rightContinuation);
    // Benign ASR insertions next to a fully proven number must not invalidate
    // that number. Numeric continuations remain fail-closed: 20→25 creates a
    // right gap of "ห้า"; 3→13 creates a left gap of "สิบ".
    if (
      hasChangedLeftNumericContinuation
      || hasChangedRightNumericContinuation
      || containsNumericTranscriptSpeech(
        firstSourceIndex === 0 ? 0 : Math.max(0, previousTranscriptIndex + 1),
        mapped[0],
      )
      || containsNumericTranscriptSpeech(
        mapped[mapped.length - 1] + 1,
        lastSourceIndex === sourceChars.length - 1 ? transcriptChars.length : nextTranscriptIndex,
      )
    ) {
      return { status: "failed", code: "numeric_context_mismatch" };
    }
  }

  const mappedCharsByWord = sourceWords.map(() => [] as number[]);
  transcriptCharBySourceChar.forEach((transcriptCharIndex, sourceCharIndex) => {
    if (transcriptCharIndex >= 0) {
      mappedCharsByWord[sourceWordByChar[sourceCharIndex]].push(transcriptCharIndex);
    }
  });
  if (mappedCharsByWord.some((mapped) => mapped.length === 0)) {
    const partialWords: TimedWord[] = [];
    let prevEndMs = -1;
    for (let wordIndex = 0; wordIndex < sourceWords.length; wordIndex += 1) {
      const mapped = mappedCharsByWord[wordIndex];
      if (!mapped || mapped.length === 0) continue;
      const source = sourceWords[wordIndex];
      const first = transcriptCharTimes[mapped[0]];
      const last = transcriptCharTimes[mapped[mapped.length - 1]];
      if (!first || !last) continue;
      const startMs = Math.round(first.startMs);
      const endMs = Math.max(startMs + 1, Math.round(last.endMs));
      if (startMs < prevEndMs) continue;
      prevEndMs = endMs;
      partialWords.push({
        word: source.word,
        startMs,
        endMs,
        startChar: source.startChar,
        endChar: source.endChar,
      });
    }
    return {
      status: "failed",
      code: "incomplete_alignment",
      ...(partialWords.length > 0 ? { partialWords } : {}),
    };
  }

  const words: TimedWord[] = [];
  let prevRawEndMs = -1;
  let prevEndMs = -1;
  for (let wordIndex = 0; wordIndex < sourceWords.length; wordIndex += 1) {
    const source = sourceWords[wordIndex];
    const mapped = mappedCharsByWord[wordIndex];
    const first = transcriptCharTimes[mapped[0]];
    const last = transcriptCharTimes[mapped[mapped.length - 1]];
    let startMs = Math.round(first.startMs);
    // Avoid failing an otherwise valid fuzzy alignment over a 1ms rounding bump
    // from `Math.max(startMs + 1, Math.round(last.endMs))` on the previous word.
    if (prevEndMs >= 0 && startMs < prevEndMs && first.startMs >= prevRawEndMs - 1) {
      startMs = prevEndMs;
    }
    const endMs = Math.max(startMs + 1, Math.round(last.endMs));
    prevRawEndMs = last.endMs;
    prevEndMs = endMs;
    words.push({
      word: source.word,
      startMs,
      endMs,
      startChar: source.startChar,
      endChar: source.endChar,
    });
  }
  if (words.some((word, index) => index > 0 && word.startMs < words[index - 1].endMs)) {
    return { status: "failed", code: "overlapping_timing" };
  }
  return { status: "aligned", words, method: "fuzzy", similarity };
}

/** Attach transcript timestamps to canonical source tokens and retain the
 * exact rejection reason for production diagnosis. */
export function alignTranscriptWordsToSourceDetailed(
  fullText: string,
  transcriptWords: TranscriptWord[],
): TranscriptAlignmentResult {
  const sourceWords = tokenizeWords(fullText);
  if (sourceWords.length === 0) return { status: "failed", code: "empty_source" };
  if (transcriptWords.length === 0) return { status: "failed", code: "empty_transcript" };
  const usableTranscript = transcriptWords.filter((word) =>
    typeof word?.word === "string"
    && word.word.trim().length > 0
    && Number.isFinite(word.startMs)
    && Number.isFinite(word.endMs)
    && word.startMs >= 0
    && word.endMs > word.startMs,
  );
  if (usableTranscript.length === 0) return { status: "failed", code: "no_usable_words" };
  if (usableTranscript.some((word, index) => index > 0 && word.startMs < usableTranscript[index - 1].endMs)) {
    return { status: "failed", code: "overlapping_timing" };
  }

  const exact = alignTranscriptWordsExactly(sourceWords, usableTranscript);
  if (exact.status === "aligned") {
    return hasPlausibleAlignedWordTiming(exact.words)
      ? exact
      : { status: "failed", code: "implausible_timing_density" };
  }
  if (exact.code !== "text_mismatch" && exact.code !== "incomplete_alignment") return exact;
  const fuzzy = alignTranscriptWordsFuzzily(fullText, sourceWords, usableTranscript);
  // HERO-13: a failed fuzzy pass must not discard the exact pass's partial
  // measurements. Carry them on the failure so the caller can decide.
  if (fuzzy.status !== "aligned") {
    return exact.partialWords?.length && fuzzy.status === "failed" && !fuzzy.partialWords?.length
      ? { ...fuzzy, partialWords: exact.partialWords }
      : fuzzy;
  }
  return hasPlausibleAlignedWordTiming(fuzzy.words)
    ? fuzzy
    : { status: "failed", code: "implausible_timing_density" };
}

/**
 * Compatibility wrapper for authored-script/forced-alignment callers, where a
 * mismatch must still fail closed.
 */
export function alignTranscriptWordsToSource(
  fullText: string,
  transcriptWords: TranscriptWord[],
): TimedWord[] | null {
  const result = alignTranscriptWordsToSourceDetailed(fullText, transcriptWords);
  return result.status === "aligned" ? result.words : null;
}

export type UploadTranscriptWordResolution = {
  words: TimedWord[];
  regroupingAvailable: boolean;
  failureCode: TranscriptAlignmentFailureCode | null;
};

/**
 * Upload captions are already timestamped from the clip's own audio. Character
 * offsets exist only for the optional "split by word count" editor control, so
 * an ASR text-projection mismatch disables that control without discarding the
 * acoustically aligned captions or failing the whole VideoJob.
 */
export function resolveUploadTranscriptWords(
  fullText: string,
  transcriptWords: TranscriptWord[],
): UploadTranscriptWordResolution {
  const result = alignTranscriptWordsToSourceDetailed(fullText, transcriptWords);
  return result.status === "aligned"
    ? { words: result.words, regroupingAvailable: true, failureCode: null }
    : { words: [], regroupingAvailable: false, failureCode: result.code };
}

export interface CanonicalAlignedCaption {
  text: string;
  startMs: number;
  endMs: number;
  tag: "hook" | "body";
  startChar: number;
  endChar: number;
}

/**
 * Build sentence captions whose timestamps come from a proven transcript-word
 * alignment while every displayed character comes from the canonical script.
 * Forced-alignment providers routinely normalize quotes, ellipses, punctuation
 * and spacing in their display captions; those captions are useful timing hints,
 * but must never replace the exact text that was sent to TTS.
 */
export function buildCanonicalCaptionsFromAlignedWords(
  fullText: string,
  words: TimedWord[],
  maxCardChars: number,
  cardsOverride?: ReturnType<typeof splitSentenceCards>,
  minCardMs = MIN_CARD_MS,
): CanonicalAlignedCaption[] | null {
  if (!fullText.trim() || words.length === 0) return null;
  if (words.some((word, index) =>
    !Number.isInteger(word.startChar)
    || !Number.isInteger(word.endChar)
    || word.startChar < 0
    || word.endChar <= word.startChar
    || word.endChar > fullText.length
    || !Number.isFinite(word.startMs)
    || !Number.isFinite(word.endMs)
    || word.startMs < 0
    || word.endMs <= word.startMs
    || (index > 0 && (
      word.startChar < words[index - 1].endChar
      || word.startMs < words[index - 1].endMs
    )),
  )) return null;

  const cards = snapCardsToWordBoundaries(
    cardsOverride ?? splitCaptionCards(fullText, Math.max(10, maxCardChars)),
    fullText,
  );
  if (cards.length === 0) return null;

  const captions: CanonicalAlignedCaption[] = [];
  let pendingStartChar = cards[0].startChar;
  let wordIndex = 0;
  for (const card of cards) {
    while (wordIndex < words.length && words[wordIndex].endChar <= card.startChar) wordIndex += 1;
    const firstWordIndex = wordIndex;
    while (wordIndex < words.length && words[wordIndex].startChar < card.endChar) wordIndex += 1;
    const firstWord = words[firstWordIndex];
    const lastWord = words[wordIndex - 1];
    if (!firstWord || !lastWord || firstWordIndex >= wordIndex) continue;
    const text = fullText.slice(pendingStartChar, card.endChar).replace(/\s+/gu, " ").trim();
    if (!text) continue;
    captions.push({
      text,
      startMs: firstWord.startMs,
      endMs: lastWord.endMs,
      tag: captions.length === 0 ? "hook" : "body",
      startChar: pendingStartChar,
      endChar: card.endChar,
    });
    pendingStartChar = card.endChar;
  }
  if (captions.length === 0) return null;

  // A punctuation-only tail has no timestamp of its own. Attach it to the last
  // spoken card; its timing remains the timestamp of that card's final word.
  if (pendingStartChar < fullText.length) {
    const last = captions[captions.length - 1];
    last.endChar = fullText.length;
    last.text = fullText.slice(last.startChar, last.endChar).replace(/\s+/gu, " ").trim();
  }

  // Merge a card below the caller's readable minimum into a neighbor using one
  // literal source range. The shared default stays at the 240 ms release floor;
  // Story Film opts into a calmer one-second minimum.
  if (captions.length > 1 && captions[0].endMs - captions[0].startMs < minCardMs) {
    const first = captions.shift()!;
    const next = captions[0];
    next.startChar = first.startChar;
    next.startMs = first.startMs;
    next.tag = "hook";
    next.text = fullText.slice(next.startChar, next.endChar).replace(/\s+/gu, " ").trim();
  }
  const readable: CanonicalAlignedCaption[] = [];
  for (const caption of captions) {
    const previous = readable[readable.length - 1];
    if (previous && caption.endMs - caption.startMs < minCardMs) {
      previous.endChar = caption.endChar;
      previous.endMs = caption.endMs;
      previous.text = fullText.slice(previous.startChar, previous.endChar).replace(/\s+/gu, " ").trim();
    } else {
      readable.push(caption);
    }
  }

  const rendered = readable.map((caption) => caption.text).join("");
  return canonicalVisibleText(rendered) === canonicalVisibleText(fullText) ? readable : null;
}

/**
 * Preserve creator-authored caption card boundaries while replacing an
 * estimated clock with proven acoustic word timestamps. This is used by the
 * legacy export recovery path: text and card styling stay untouched, only
 * start/end times are repaired from the Narration Master.
 */
export function retimeCanonicalCaptionsFromAlignedWords<
  T extends { text: string; startMs: number; endMs: number },
>(
  fullText: string,
  captions: T[],
  words: TimedWord[],
): T[] | null {
  if (!fullText.trim() || captions.length === 0 || words.length === 0) return null;
  if (canonicalVisibleText(captions.map((caption) => caption.text).join("")) !== canonicalVisibleText(fullText)) {
    return null;
  }

  // Word char offsets index the literal TTS source, so never normalize this
  // string before slicing it. Comparison helpers normalize the slices instead.
  const source = fullText;
  const visibleSource: Array<{ start: number; end: number }> = [];
  let sourceOffset = 0;
  for (const char of source) {
    const start = sourceOffset;
    sourceOffset += char.length;
    if (!/\s/u.test(char)) visibleSource.push({ start, end: sourceOffset });
  }

  let visibleCursor = 0;
  const retimed: T[] = [];
  for (const caption of captions) {
    const visibleLength = Array.from(caption.text.normalize("NFC"))
      .filter((char) => !/\s/u.test(char)).length;
    if (visibleLength === 0) return null;
    const firstVisible = visibleSource[visibleCursor];
    const lastVisible = visibleSource[visibleCursor + visibleLength - 1];
    if (!firstVisible || !lastVisible) return null;

    const sourceText = source.slice(firstVisible.start, lastVisible.end);
    if (canonicalCardSpacing(caption.text) !== canonicalCardSpacing(sourceText)) return null;
    const matchingWords = words.filter((word) =>
      word.endChar > firstVisible.start && word.startChar < lastVisible.end,
    );
    const firstWord = matchingWords[0];
    const lastWord = matchingWords[matchingWords.length - 1];
    if (!firstWord || !lastWord) return null;
    retimed.push({
      ...caption,
      startMs: firstWord.startMs,
      endMs: lastWord.endMs,
    });
    visibleCursor += visibleLength;
  }

  if (visibleCursor !== visibleSource.length) return null;
  return retimed.every((caption, index) =>
    Number.isFinite(caption.startMs)
    && Number.isFinite(caption.endMs)
    && caption.startMs >= 0
    && caption.endMs > caption.startMs
    && (index === 0 || caption.startMs >= retimed[index - 1].endMs),
  ) ? retimed : null;
}

/** The only subtitle findings that make a clip un-renderable. Everything else is a
 *  report the creator sees in the Post phase (ADR 0056: subtitle QA is a report, not a gate). */
export const BLOCKING_SUBTITLE_CODES = ["empty_script", "empty_captions"] as const;
const BLOCKING_SUBTITLE_CODE_SET = new Set<string>(BLOCKING_SUBTITLE_CODES);

export const INLINE_FIXABLE_SUBTITLE_CODES = ["spacing_mismatch", "punctuation_only_card", "card_too_short"] as const;
export type InlineFixableSubtitleCode = (typeof INLINE_FIXABLE_SUBTITLE_CODES)[number];
const INLINE_FIXABLE_SUBTITLE_CODE_SET = new Set<string>(INLINE_FIXABLE_SUBTITLE_CODES);
export function isInlineFixableSubtitleCode(code: string | undefined): code is InlineFixableSubtitleCode {
  return Boolean(code && INLINE_FIXABLE_SUBTITLE_CODE_SET.has(code));
}

export function subtitleQualityShouldFailJob(report: SubtitleQualityReport): boolean {
  return report.status === "failed";
}

/**
 * Deterministic, render-safe timing repair. Never changes text; drops blank cards;
 * clamps to [0, audioDurationMs]; enforces monotonic non-overlapping cards ≥ 240 ms.
 *
 * A tail run of short cards is pulled back inside the audio by shortening the cards before
 * it; only when cards × 240 ms exceeds the audio duration (cannot fit) is the forward-pass
 * result kept and the tail may overshoot. A zero-length card is a Remotion hazard, so text
 * is never dropped for timing.
 *
 * When `audioDurationMs` is not a positive finite number no bounds clamp is applied.
 * `repaired` only reports whether this function changed anything — it is not an
 * in-bounds guarantee.
 */
export function repairCaptionTiming<T extends { text: string; startMs: number; endMs: number }>(
  captions: T[], audioDurationMs: number,
): { captions: T[]; repaired: boolean; dropped: number } {
  const kept = captions.filter((c) => c.text.trim().length > 0);
  const dropped = captions.length - kept.length;
  const out: T[] = [];
  let cursor = 0;
  for (const c of kept) {
    let start = Math.max(cursor, Number.isFinite(c.startMs) ? Math.max(0, Math.round(c.startMs)) : cursor);
    let end = Number.isFinite(c.endMs) ? Math.round(c.endMs) : start + MIN_CARD_MS;
    if (end - start < MIN_CARD_MS) end = start + MIN_CARD_MS;
    if (audioDurationMs > 0 && end > audioDurationMs) {
      end = audioDurationMs;
      if (end - start < MIN_CARD_MS) start = Math.max(cursor, end - MIN_CARD_MS);
      // The previous card already consumed the room this one needs: overshoot the audio
      // end rather than emit a card shorter than the floor.
      if (end - start < MIN_CARD_MS) end = start + MIN_CARD_MS;
    }
    out.push({ ...c, startMs: start, endMs: end });
    cursor = end;
  }

  // Backward pass: a squeezed tail card pushed the cursor past the audio, so reclaim the
  // time from the cards before it instead of pushing the tail further out. Cards only ever
  // move earlier, which preserves both the order and the floor.
  if (audioDurationMs > 0) {
    const forward = out.slice();
    let limit = audioDurationMs;
    for (let i = out.length - 1; i >= 0; i -= 1) {
      const c = out[i];
      const end = Math.min(c.endMs, limit);
      const start = Math.min(c.startMs, end - MIN_CARD_MS);
      if (start < 0) {
        // Cannot fit: cards × MIN_CARD_MS exceeds the audio. A bounded overshoot beats
        // dropping text, so keep what the forward pass produced.
        out.splice(0, out.length, ...forward);
        break;
      }
      out[i] = { ...c, startMs: start, endMs: end };
      limit = start;
    }
  }

  const repaired = dropped > 0 || out.some((c, i) => c.startMs !== kept[i].startMs || c.endMs !== kept[i].endMs);
  return { captions: repaired ? out : captions, repaired, dropped };
}

export function subtitleQualityInlineCopy(code: InlineFixableSubtitleCode): string {
  switch (code) {
    case "spacing_mismatch":
      return "ช่องว่างในซับเพี้ยน — แก้ในการ์ดซับด้านซ้ายได้";
    case "punctuation_only_card":
      return "มีการ์ดที่เป็นเครื่องหมายอย่างเดียว — ลบหรือรวมการ์ดได้";
    case "card_too_short":
      return "มีการ์ดสั้นเกินไป — ยืดเวลาหรือรวมการ์ดได้";
  }
}

/**
 * Final, provider-independent subtitle inspection.
 *
 * This inspects the exact captions that will be burned, not an earlier draft. Whitespace
 * reflow and presentation-only punctuation edits are allowed, while every spoken word and
 * numeric claim is compared against the immutable Narration Master. It reports the first
 * finding as `failed`; `validateSubtitleQuality` applies the ADR 0056 blocking policy on top.
 */
function classifySubtitleQuality(input: SubtitleQualityInput): SubtitleQualityReport {
  const script = input.script.trim();
  if (!script) {
    return { status: "failed", timingSource: input.timingSource, textExact: false, code: "empty_script" };
  }
  if (!Array.isArray(input.captions) || input.captions.length === 0) {
    return { status: "failed", timingSource: input.timingSource, textExact: false, code: "empty_captions" };
  }

  const renderedText = input.captions.map((caption) => caption.text).join("");
  const textExact = canonicalVisibleText(renderedText) === canonicalVisibleText(script);
  const contentComparison = compareSubtitleContentToNarration(script, input.captions);
  const emptyCaptionIndex = input.captions.findIndex((caption) => !caption.text.trim());
  if (emptyCaptionIndex >= 0) {
    return {
      status: "failed",
      timingSource: input.timingSource,
      textExact,
      code: "empty_caption",
      captionIndex: emptyCaptionIndex,
    };
  }
  if (contentComparison.status === "content_mismatch") {
    return {
      status: "failed",
      timingSource: input.timingSource,
      textExact,
      code: "text_mismatch",
      captionIndex: contentComparison.captionIndex,
    };
  }
  if (input.timingSource === "tts_segment_timing" || input.timingSource === "avatar_script_clock"
    || input.timingSource === "partial_forced_alignment") {
    return {
      status: "failed",
      timingSource: input.timingSource,
      textExact,
      code: "unverified_alignment",
    };
  }
  let previousEnd = -1;
  for (let index = 0; index < input.captions.length; index += 1) {
    const caption = input.captions[index];
    const startMs = Number(caption.startMs);
    const endMs = Number(caption.endMs);
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || startMs < 0 || endMs <= startMs) {
      return { status: "failed", timingSource: input.timingSource, textExact, code: "invalid_timing", captionIndex: index };
    }
    if (startMs < previousEnd) {
      return { status: "failed", timingSource: input.timingSource, textExact, code: "overlapping_timing", captionIndex: index };
    }
    if (endMs > input.audioDurationMs + AUDIO_END_TOLERANCE_MS) {
      return { status: "failed", timingSource: input.timingSource, textExact, code: "timing_out_of_bounds", captionIndex: index };
    }
    previousEnd = endMs;
  }

  if (subtitleTimingRequiresSpeechCoverage(input.timingSource) || input.speechCoverage) {
    const speechCoverage = assessSubtitleSpeechCoverage({
      captions: input.captions,
      audioDurationMs: input.audioDurationMs,
      speechCoverage: input.speechCoverage,
    });
    if (speechCoverage.status === "missing") {
      return {
        status: "failed",
        timingSource: input.timingSource,
        textExact,
        code: "missing_speech_coverage",
      };
    }
    if (speechCoverage.status === "invalid") {
      return {
        status: "failed",
        timingSource: input.timingSource,
        textExact,
        code: "invalid_speech_coverage",
        speechCoverage: input.speechCoverage,
      };
    }
    if (speechCoverage.status === "incomplete") {
      return {
        status: "failed",
        timingSource: input.timingSource,
        textExact,
        code: "speech_coverage_incomplete",
        captionIndex: input.captions.length - 1,
        speechCoverage: input.speechCoverage,
      };
    }
  }

  if (!contentComparison.presentationChanged) {
    const spacing = hasExactInternalSpacing(script, input.captions);
    if (!spacing.passed) {
      return {
        status: "failed",
        timingSource: input.timingSource,
        textExact,
        code: "spacing_mismatch",
        captionIndex: spacing.captionIndex,
        ...(input.speechCoverage ? { speechCoverage: input.speechCoverage } : {}),
      };
    }
  }

  for (let index = 0; index < input.captions.length; index += 1) {
    const caption = input.captions[index];
    const text = caption.text.trim();
    const startMs = Number(caption.startMs);
    const endMs = Number(caption.endMs);
    if (THAI_COMBINING_MARK_AT_START.test(text)) {
      return { status: "failed", timingSource: input.timingSource, textExact, code: "broken_thai_grapheme", captionIndex: index, ...(input.speechCoverage ? { speechCoverage: input.speechCoverage } : {}) };
    }
    if (PUNCTUATION_OR_SYMBOLS_ONLY.test(text)) {
      return { status: "failed", timingSource: input.timingSource, textExact, code: "punctuation_only_card", captionIndex: index, ...(input.speechCoverage ? { speechCoverage: input.speechCoverage } : {}) };
    }
    if (endMs - startMs < MIN_CARD_MS) {
      return { status: "failed", timingSource: input.timingSource, textExact, code: "card_too_short", captionIndex: index, ...(input.speechCoverage ? { speechCoverage: input.speechCoverage } : {}) };
    }
  }

  if (input.acousticWords?.length) {
    const [captionIndex] = findEarlySubtitleCards(input.captions, input.acousticWords, input.audioDurationMs);
    if (captionIndex !== undefined) {
      return { status: "failed", timingSource: input.timingSource, textExact,
        code: "card_before_speech", captionIndex, speechCoverage: input.speechCoverage };
    }
  }

  // Card Line Budget (T3) — lowest precedence of every finding above. It runs last, after
  // every ADR 0056 measurement/content/timing check, so it can never mask a higher-precedence
  // code: it only fires when the report would otherwise be `passed`. T1 (final enforceCardLineBudget
  // pass) and T2 (display-time break) already keep fresh renders inside budget, so in practice
  // this mainly surfaces legacy jobs and creator-edited cards (CONTEXT.md Card Line Budget).
  if (input.cardLineBudget) {
    const { mode, size } = input.cardLineBudget;
    const overBudgetIndex = input.captions.findIndex(
      (caption) => !fitsCardLineBudget(caption.text, mode, size),
    );
    if (overBudgetIndex >= 0) {
      return {
        status: "failed",
        timingSource: input.timingSource,
        textExact,
        code: "card_exceeds_line_budget",
        captionIndex: overBudgetIndex,
        ...(input.speechCoverage ? { speechCoverage: input.speechCoverage } : {}),
      };
    }
  }

  return {
    status: "passed",
    timingSource: input.timingSource,
    textExact,
    captionCount: input.captions.length,
    audioDurationMs: input.audioDurationMs,
    ...(input.speechCoverage ? { speechCoverage: input.speechCoverage } : {}),
  };
}

/**
 * The Subtitle QA Report every render and export persists (ADR 0056).
 *
 * A finding only fails the job when it is a Blocking Subtitle Code — there is nothing to
 * show. Every other finding is downgraded to `warning`: the clip proceeds, timing is
 * repaired by `repairCaptionTiming` where the caller can, and the Post phase surfaces
 * the report to the creator.
 */
export function validateSubtitleQuality(input: SubtitleQualityInput): SubtitleQualityReport {
  const report = classifySubtitleQuality(input);
  if (report.status === "failed" && !BLOCKING_SUBTITLE_CODE_SET.has(report.code)) {
    return { ...report, status: "warning" };
  }
  return report;
}
