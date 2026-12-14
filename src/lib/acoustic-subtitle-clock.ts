import type { SilenceInterval, TimedWord } from "@/lib/tts-timing";
import {
  buildSpokenSpansForAcousticAlignment,
  stripSilentThaiGaran,
  toThaiCtcCharacters,
  type AcousticSpokenSpan,
} from "@/lib/acoustic-spoken-tokens";

const THAI_TONE_OR_SHORT_DIACRITIC_RE = /^[\u0E47-\u0E4B]$/u;
const MAX_TIGHT_BOUNDARY_BORROW_WORDS = 6;

export const ACOUSTIC_CLOCK_VERSION = "thai-ctc-v1";
export const ACOUSTIC_MODEL_REVISION = "3155938c549b23eee16b1d4b55dcb161b7fe4bcf";
export const MAX_ACOUSTIC_AUDIO_DURATION_SEC = 480;
export const MAX_ACOUSTIC_AUDIO_DURATION_MS = MAX_ACOUSTIC_AUDIO_DURATION_SEC * 1_000;

export function isSupportedAcousticAudioDurationMs(durationMs: number): boolean {
  return Number.isFinite(durationMs) && durationMs > 0 && durationMs <= MAX_ACOUSTIC_AUDIO_DURATION_MS;
}

export type AcousticCharacter = {
  startChar: number;
  endChar: number;
  startMs: number;
  endMs: number;
  confidence: number;
};
export type AcousticRange = { startMs: number; endMs: number; startChar: number; endChar: number };
export type AcousticClock = {
  words: TimedWord[];
  uncertainRanges: AcousticRange[];
  verifiedWordCount: number;
  totalWordCount: number;
};
export const ACOUSTIC_PHASES = ["lockWait", "modelLoad", "audioDecode", "emissions", "alignment"] as const;
export type AcousticPhase = (typeof ACOUSTIC_PHASES)[number];
export type AcousticAudioLengthBucket = "lt_30s" | "30_119s" | "120_239s" | "240_360s" | "gt_360s";
export type AcousticEvidence = {
  status: "aligned" | "partial" | "unavailable" | "timeout" | "skipped";
  version: string;
  modelRevision: string;
  mode: "shadow" | "apply";
  applied: boolean;
  durationMs: number;
  cacheHit?: boolean;
  audioHash?: string;
  textHash?: string;
  verifiedWordCount?: number;
  totalWordCount?: number;
  uncertainRanges?: AcousticRange[];
  /** How far the clock that was already rendering disagreed with the acoustic one,
   * over verified words only. Recorded for every projection — shadow included — and
   * used in `apply` mode on `forced_alignment` to replace demonstrably drifted clocks. */
  disagreementMaxMs?: number;
  disagreementMedianMs?: number;
  /** Content-free worker diagnostics. Keys and values are whitelisted at the process boundary. */
  phaseTimingsMs?: Partial<Record<AcousticPhase, number>>;
  timeoutPhase?: AcousticPhase | "startup";
  audioLengthBucket?: AcousticAudioLengthBucket;
};

/** Preserve reliable acoustic islands. Missing words get a bounded, explicitly
 * approximate span between their neighbours, never a new whole-clip clock. */
export function projectAcousticClock(args: {
  text: string;
  baselineWords: TimedWord[];
  characters: AcousticCharacter[];
  audioDurationMs: number;
  spokenSpans?: AcousticSpokenSpan[];
  silenceIntervals?: readonly SilenceInterval[] | null;
  alignedWords?: readonly TimedWord[];
}): AcousticClock | null {
  const { text, baselineWords, characters, audioDurationMs } = args;
  if (!Number.isFinite(audioDurationMs) || audioDurationMs <= 0 || !baselineWords.length || !characters.length) return null;
  if (characters.some((c, i) => !c
    || !Number.isInteger(c.startChar) || !Number.isInteger(c.endChar)
    || c.startChar < 0 || c.endChar <= c.startChar || c.endChar > text.length
    || !Number.isFinite(c.startMs) || !Number.isFinite(c.endMs) || !Number.isFinite(c.confidence)
    || c.startMs < 0 || c.endMs <= c.startMs || c.endMs > audioDurationMs
    || c.confidence < 0 || c.confidence > 1
    || (i > 0 && (
      !((c.startChar === characters[i - 1].startChar && c.endChar === characters[i - 1].endChar)
        || c.startChar >= characters[i - 1].endChar)
      || c.startMs < characters[i - 1].endMs
    )))) return null;
  if (baselineWords.some((w, i) => !Number.isInteger(w.startChar) || !Number.isInteger(w.endChar)
    || w.startChar < 0 || w.endChar <= w.startChar || w.endChar > text.length
    || text.slice(w.startChar, w.endChar) !== w.word
    || (i > 0 && w.startChar < baselineWords[i - 1].endChar))) return null;

  const resolvedSpokenSpans = args.spokenSpans ?? buildSpokenSpansForAcousticAlignment(text);
  const spokenCharsBySpan = new Map<string, string[]>();
  const spokenWeightByStartChar = new Map<number, number>();
  for (const span of resolvedSpokenSpans) {
    const chars = [...stripSilentThaiGaran(span.spokenThai)]
      .filter(c => /[\p{L}\p{M}\p{N}]/u.test(c) && c !== "ฯ" && c !== "ๆ");
    if (chars.length > 0) {
      spokenCharsBySpan.set(`${span.startChar}:${span.endChar}`, chars);
      spokenWeightByStartChar.set(span.startChar, chars.length);
    }
  }

  const aligned = new Map(args.alignedWords?.map(w => [w.startChar, w]));
  let characterIndex = 0;
  const words = baselineWords.map((word) => {
    while (characterIndex < characters.length && characters[characterIndex].endChar <= word.startChar) characterIndex++;
    const inside: AcousticCharacter[] = [];
    for (let i = characterIndex; i < characters.length && characters[i].startChar < word.endChar; i++) {
      if (characters[i].startChar >= word.startChar && characters[i].endChar <= word.endChar) inside.push(characters[i]);
    }
    const directSpokenChars = [...stripSilentThaiGaran(word.word)]
      .filter(c => /[\p{L}\p{M}\p{N}]/u.test(c) && c !== "ฯ" && c !== "ๆ");
    const spokenChars = spokenCharsBySpan.get(`${word.startChar}:${word.endChar}`) ?? directSpokenChars;
    const spokenUnits = spokenChars.length;
    const meanConfidence = inside.reduce((sum, c) => sum + c.confidence, 0) / Math.max(1, inside.length);
    const weak = inside.filter(c => c.confidence < .2).length;
    // A confident character spike can attach to the previous phrase. A long
    // blank run inside one lexical word is not evidence of its spoken onset.
    // Keep that span approximate instead of promoting the isolated early spike.
    const separatedCharacters = inside.some((c, i) => i > 0 && c.startMs - inside[i - 1].endMs > 500);
    const strictVerified = meanConfidence >= .8 && weak / Math.max(1, inside.length) <= .15;
    // HERO-155: On fast Thai Gemini TTS prosody, wav2vec2 CTC frequently assigns
    // lower peak probability to tone/short-diacritic marks (็ ่ ้ ๊ ๋) even when the
    // word's base consonants/vowels are strongly anchored (>=0.80 mean, <=15% weak).
    let toneTolerantVerified = false;
    if (!strictVerified && inside.length > 0 && meanConfidence >= .65) {
      const alignedChars = inside.length === spokenChars.length
        ? spokenChars
        : [...toThaiCtcCharacters(word.word)];
      if (alignedChars.length === inside.length) {
        const baseChars = inside.filter((_, idx) => !THAI_TONE_OR_SHORT_DIACRITIC_RE.test(alignedChars[idx]));
        if (baseChars.length > 0 && baseChars.length < inside.length) {
          const baseMean = baseChars.reduce((sum, c) => sum + c.confidence, 0) / baseChars.length;
          const baseWeak = baseChars.filter(c => c.confidence < .2).length;
          toneTolerantVerified = baseMean >= .8 && baseWeak / baseChars.length <= .15;
        }
      }
    }
    const verified = !separatedCharacters && inside.length >= spokenUnits && spokenUnits > 0
      && (strictVerified || toneTolerantVerified)
      && inside[0].confidence >= .35;
    // A weak interior character can invalidate a word even when its onset is
    // measurable. Require independent support before excluding a leading pause.
    const first = inside[0];
    let onsetMs: number | undefined;
    if (!verified && !separatedCharacters && first?.startChar === word.startChar
      && first.confidence >= .35 && inside.length >= spokenUnits && spokenUnits > 0) {
      const pause = Array.isArray(args.silenceIntervals) && args.silenceIntervals.some(s =>
        s && Number.isFinite(s.startMs) && s.startMs >= 0 && s.endMs <= audioDurationMs
        && s.endMs - s.startMs >= 250 && Math.abs(s.endMs - first.startMs) <= 120);
      const other = aligned.get(word.startChar);
      const corroborated = other && other.endChar === word.endChar && other.word === word.word
        && other.startMs >= 0 && other.startMs < other.endMs && other.endMs <= audioDurationMs
        && Math.abs(other.startMs - first.startMs) <= 200
        && inside.filter(c => c.confidence >= .8).length >= 2;
      if (pause || corroborated) onsetMs = first.startMs;
    }
    return {
      ...word,
      onsetMs,
      ...(verified ? { startMs: inside[0].startMs, endMs: inside[inside.length - 1].endMs } : {}),
      verified,
    };
  });
  return fillUnverifiedSpans(words, audioDurationMs, spokenWeightByStartChar);
}

/**
 * Span the words no evidence reached, between the measured islands around them.
 * HERO-13 extracted this from `projectAcousticClock` so the partial forced-
 * alignment clock fills its gaps by exactly the same rule the acoustic clock
 * uses — one definition, per the repairer/validator lesson in CLAUDE.md.
 *
 * Every unverified run is stretched proportionally to spoken/base word weight
 * between its verified neighbours (or the clip edges), and recorded in
 * `uncertainRanges` so callers can group those cards instead of flashing them.
 * Returns null when no word is verified, or when a run is too tight to give
 * each word a millisecond even after bounded 1-ms boundary borrowing.
 */
export function fillUnverifiedSpans(
  words: Array<TimedWord & { verified: boolean; onsetMs?: number }>,
  audioDurationMs: number,
  spokenWeights?: ReadonlyMap<number, number>,
): AcousticClock | null {
  const verifiedWordCount = words.filter(w => w.verified).length;
  if (!verifiedWordCount) return null;
  const uncertainRanges: AcousticRange[] = [];
  for (let i = 0; i < words.length;) {
    if (words[i].verified) { i++; continue; }
    const startIndex = i;
    while (i < words.length && !words[i].verified) i++;
    const runCount = i - startIndex;
    let startMs = startIndex > 0 ? words[startIndex - 1].endMs : 0;
    let endMs = i < words.length ? words[i].startMs : audioDurationMs;
    // Trim only the leading gap of an interior run. Never move a verified
    // neighbour, consume the run, or turn an unbounded prefix into a verified one.
    const onset = words[startIndex].onsetMs;
    if (startIndex > 0 && i < words.length && onset !== undefined
      && onset - startMs >= 300 && endMs - onset >= runCount) startMs = onset;
    // HERO-155: When CTC frames for adjacent verified words touch (endMs === startMs)
    // across a short unverified interior span (e.g. an unlisted English word), borrow
    // the minimal needed milliseconds from the immediate verified neighbours instead
    // of aborting the entire clip's acoustic clock to `unavailable`.
    if (endMs - startMs < runCount && runCount <= MAX_TIGHT_BOUNDARY_BORROW_WORDS) {
      let deficit = runCount - (endMs - startMs);
      if (startIndex > 0 && deficit > 0) {
        const prev = words[startIndex - 1];
        const prevDur = prev.endMs - prev.startMs;
        const maxBorrowLeft = Math.max(0, Math.min(deficit, Math.floor((prevDur - 1) / 2)));
        if (maxBorrowLeft > 0) {
          prev.endMs -= maxBorrowLeft;
          startMs = prev.endMs;
          deficit -= maxBorrowLeft;
        }
      }
      if (i < words.length && deficit > 0) {
        const next = words[i];
        const nextDur = next.endMs - next.startMs;
        const maxBorrowRight = Math.max(0, Math.min(deficit, Math.floor((nextDur - 1) / 2)));
        if (maxBorrowRight > 0) {
          next.startMs += maxBorrowRight;
          endMs = next.startMs;
          deficit -= maxBorrowRight;
        }
      }
    }
    if (endMs - startMs < runCount) return null;
    const weights = words.slice(startIndex, i).map(w => {
      const explicit = spokenWeights?.get(w.startChar);
      if (explicit !== undefined && explicit > 0) return explicit;
      const baseCount = [...stripSilentThaiGaran(w.word)]
        .filter(c => !/[\u0E31\u0E34-\u0E3A\u0E47-\u0E4E\s]/u.test(c))
        .length;
      return Math.max(1, baseCount || [...w.word].length);
    });
    const totalWeight = weights.reduce((sum, n) => sum + n, 0);
    let cursor = startMs;
    let weightCursor = 0;
    for (let j = startIndex; j < i; j++) {
      weightCursor += weights[j - startIndex];
      const end = j === i - 1 ? endMs : Math.min(endMs - (i - j - 1), Math.max(cursor + 1,
        startMs + Math.round((endMs - startMs) * weightCursor / totalWeight)));
      words[j].startMs = cursor;
      words[j].endMs = end;
      cursor = end;
    }
    uncertainRanges.push({ startMs, endMs, startChar: words[startIndex].startChar, endChar: words[i - 1].endChar });
  }
  return { words: words.map(w => ({ word: w.word, startChar: w.startChar, endChar: w.endChar,
    startMs: w.startMs, endMs: w.endMs })), uncertainRanges,
    verifiedWordCount, totalWordCount: words.length };
}

const LEXICAL_CHAR_RE = /[\p{L}\p{N}]/u;

function canonicalLexicalSequence(captions: ReadonlyArray<{ text: string }>): string {
  return captions
    .map((c) => c.text)
    .join("")
    .normalize("NFC")
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, "");
}

function resolveContiguousSourceSpans<T extends { text: string; startChar?: number; endChar?: number }>(
  cards: readonly T[],
  rawSource: string,
  normalizedSource: string,
): { text: string; spans: Array<{ start: number; end: number }> } | null {
  // 1. Prefer explicit startChar/endChar spans on rawSource when every card carries them
  //    monotonically and no lexical characters are skipped between adjacent cards.
  let hasAllExplicitSpans = cards.length > 0;
  const explicitSpans: Array<{ start: number; end: number }> = [];
  let prevEnd = 0;
  for (const c of cards) {
    if (
      typeof c.startChar !== "number"
      || typeof c.endChar !== "number"
      || !Number.isInteger(c.startChar)
      || !Number.isInteger(c.endChar)
      || c.startChar < prevEnd
      || c.endChar <= c.startChar
      || c.endChar > rawSource.length
    ) {
      hasAllExplicitSpans = false;
      break;
    }
    const gap = rawSource.slice(prevEnd, c.startChar);
    if (LEXICAL_CHAR_RE.test(gap)) {
      hasAllExplicitSpans = false;
      break;
    }
    const rawSliceNorm = rawSource.slice(c.startChar, c.endChar).replace(/\s+/gu, " ").trim();
    const cardNorm = c.text.replace(/\s+/gu, " ").trim();
    if (!cardNorm || rawSliceNorm !== cardNorm) {
      hasAllExplicitSpans = false;
      break;
    }
    explicitSpans.push({ start: c.startChar, end: c.endChar });
    prevEnd = c.endChar;
  }
  if (hasAllExplicitSpans && explicitSpans.length === cards.length) {
    return { text: rawSource, spans: explicitSpans };
  }

  // 2. Sequential scan on whitespace-normalized source with strict lexical-gap guard:
  //    HERO-158: never let indexOf jump past real words to a later duplicate substring.
  let cursor = 0;
  const spans: Array<{ start: number; end: number }> = [];
  for (const c of cards) {
    const needle = c.text.replace(/\s+/gu, " ").trim();
    if (!needle) return null;
    const start = normalizedSource.indexOf(needle, cursor);
    if (start < 0) return null;
    if (LEXICAL_CHAR_RE.test(normalizedSource.slice(cursor, start))) return null;
    cursor = start + needle.length;
    spans.push({ start, end: cursor });
  }
  return { text: normalizedSource, spans };
}

/** Group uncertain word flashes into a phrase. Caption text is concatenated
 * exactly: callers already obtained each slice from the canonical narration. */
export function mergeUncertainCaptionCards<T extends { text: string; startMs: number; endMs: number }>(
  captions: T[], ranges: Array<{ startMs: number; endMs: number }>, sourceText: string, maxChars = 40,
): T[] {
  const source = sourceText.replace(/\s+/gu, " ").trim();
  const baselineLexical = canonicalLexicalSequence(captions);
  let result = captions;
  for (const range of ranges) {
    const resolved = resolveContiguousSourceSpans(
      result as Array<T & { startChar?: number; endChar?: number }>,
      sourceText,
      source,
    );
    if (!resolved) return result;
    const { text: sliceSource, spans } = resolved;
    const start = result.findIndex(c => c.endMs > range.startMs && c.startMs < range.endMs);
    if (start < 0) continue;
    const grouped: T[] = result.slice(0, start);
    let cursorIndex = start;
    while (cursorIndex < result.length && result[cursorIndex].startMs < range.endMs) {
      let end = cursorIndex + 1;
      while (end < result.length && result[end].startMs < range.endMs
        && spans[end].end - spans[cursorIndex].start <= maxChars) end++;
      const last = result[end - 1] as T & { endChar?: number };
      const mergedText = sliceSource
        .slice(spans[cursorIndex].start, spans[end - 1].end)
        .replace(/\s+/gu, " ")
        .trim();
      grouped.push({ ...result[cursorIndex], text: mergedText,
        ...(typeof last.endChar === "number" ? { endChar: last.endChar } : {}),
        endMs: last.endMs });
      cursorIndex = end;
    }
    const candidate = [...grouped, ...result.slice(cursorIndex)];
    if (canonicalLexicalSequence(candidate) !== baselineLexical) {
      continue;
    }
    result = candidate;
  }
  return result;
}

/** Resolve the readable minimum by grouping words, not by pushing later
 * acoustic starts forward. The existing repair floor remains a last resort. */
export function mergeShortAcousticCards<T extends { text: string; startMs: number; endMs: number }>(
  captions: T[], sourceText: string, minMs: number,
): T[] {
  let result = captions;
  while (result.length > 1) {
    const short = result.findIndex((c, i) => c.endMs - c.startMs < minMs && (
      i < result.length - 1 ? result[i + 1].startMs - c.startMs < minMs
        : i > 0 && c.startMs - result[i - 1].endMs < minMs
    ));
    if (short < 0) break;
    const neighbour = short < result.length - 1 ? short + 1 : short - 1;
    const first = Math.min(short, neighbour), last = Math.max(short, neighbour);
    const merged = mergeUncertainCaptionCards(result, [{ startMs: result[first].startMs,
      endMs: result[last].endMs }], sourceText, Number.POSITIVE_INFINITY);
    if (merged.length >= result.length) break;
    result = merged;
  }
  return result;
}
