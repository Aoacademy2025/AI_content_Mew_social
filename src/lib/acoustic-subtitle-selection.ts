import { tokenizeWords, type SilenceInterval, type TimedWord } from "@/lib/tts-timing";
import { buildCanonicalCaptionsFromAlignedWords } from "@/lib/mcp/subtitle-quality";
import { buildSpokenSpansForAcousticAlignment } from "@/lib/acoustic-spoken-tokens";
import { projectAcousticClock, type AcousticClock, type AcousticEvidence } from "@/lib/acoustic-subtitle-clock";
import type { AcousticWorkerResult } from "@/lib/acoustic-subtitle-worker";

const rawMinVerifiedShare = process.env.SUBTITLE_ACOUSTIC_MIN_VERIFIED_SHARE;
const configuredMinVerifiedShare = Number(rawMinVerifiedShare);
const hasExplicitMinVerifiedShare =
  rawMinVerifiedShare !== undefined
  && rawMinVerifiedShare.trim() !== ""
  && Number.isFinite(configuredMinVerifiedShare)
  && configuredMinVerifiedShare > 0;
/** A remote alignment carries no acoustic evidence of its own: production clips it
 * called "aligned" rendered whole passages seconds early. An acoustic clock that
 * verified nearly every word is the better render clock even when a few spans stay
 * interpolated. Parsed once — this is a rollout knob, not a per-job decision. */
export const ACOUSTIC_PARTIAL_APPLY_MIN_VERIFIED_SHARE = hasExplicitMinVerifiedShare
  ? Math.min(1, Math.max(.5, configuredMinVerifiedShare))
  : .9;

const rawDisagreementMinVerifiedShare = process.env.SUBTITLE_ACOUSTIC_DISAGREEMENT_MIN_VERIFIED_SHARE;
const configuredDisagreementMinVerifiedShare = Number(rawDisagreementMinVerifiedShare);
const hasExplicitDisagreementMinVerifiedShare =
  rawDisagreementMinVerifiedShare !== undefined
  && rawDisagreementMinVerifiedShare.trim() !== ""
  && Number.isFinite(configuredDisagreementMinVerifiedShare)
  && configuredDisagreementMinVerifiedShare > 0;
/** HERO-140: when `forced_alignment` (remote ASR) visibly drifts from verified CTC
 * anchors, allow a partial CTC clock below the 90% unconditional cliff down to 78%
 * verified share. Raising `SUBTITLE_ACOUSTIC_MIN_VERIFIED_SHARE` in ops/tests still
 * lifts this floor unless `SUBTITLE_ACOUSTIC_DISAGREEMENT_MIN_VERIFIED_SHARE` is set. */
export const ACOUSTIC_DISAGREEMENT_APPLY_MIN_VERIFIED_SHARE = hasExplicitDisagreementMinVerifiedShare
  ? Math.min(1, Math.max(.5, configuredDisagreementMinVerifiedShare))
  : hasExplicitMinVerifiedShare
    ? Math.max(.78, ACOUSTIC_PARTIAL_APPLY_MIN_VERIFIED_SHARE > .9 ? ACOUSTIC_PARTIAL_APPLY_MIN_VERIFIED_SHARE : .78)
    : .78;

const rawDisagreementMaxMs = process.env.SUBTITLE_ACOUSTIC_DISAGREEMENT_MAX_MS;
const configuredDisagreementMaxMs = Number(rawDisagreementMaxMs);
export const ACOUSTIC_DISAGREEMENT_APPLY_MAX_MS =
  rawDisagreementMaxMs !== undefined
  && rawDisagreementMaxMs.trim() !== ""
  && Number.isFinite(configuredDisagreementMaxMs)
  && configuredDisagreementMaxMs > 0
    ? Math.round(configuredDisagreementMaxMs)
    : 450;

const rawDisagreementMedianMs = process.env.SUBTITLE_ACOUSTIC_DISAGREEMENT_MEDIAN_MS;
const configuredDisagreementMedianMs = Number(rawDisagreementMedianMs);
export const ACOUSTIC_DISAGREEMENT_APPLY_MEDIAN_MS =
  rawDisagreementMedianMs !== undefined
  && rawDisagreementMedianMs.trim() !== ""
  && Number.isFinite(configuredDisagreementMedianMs)
  && configuredDisagreementMedianMs > 0
    ? Math.round(configuredDisagreementMedianMs)
    : 180;

/** Measure the two clocks against each other over the words the acoustic pass
 * actually verified; interpolated spans carry no opinion. Unmatched words are
 * skipped so a shorter or differently tokenised existing clock cannot throw. */
function measureDisagreement(projected: AcousticClock, existingWords: TimedWord[]) {
  const existingStartMs = new Map(existingWords.map(word => [word.startChar, word.startMs]));
  const deltas = projected.words
    .filter(word => !projected.uncertainRanges.some(range =>
      word.startChar >= range.startChar && word.endChar <= range.endChar))
    .map(word => Math.abs(word.startMs - (existingStartMs.get(word.startChar) ?? NaN)))
    .filter(delta => Number.isFinite(delta))
    .sort((a, b) => a - b);
  if (!deltas.length) return {};
  const middle = deltas.length >> 1;
  return {
    disagreementMaxMs: Math.round(deltas[deltas.length - 1]),
    disagreementMedianMs: Math.round(deltas.length % 2 ? deltas[middle] : (deltas[middle - 1] + deltas[middle]) / 2),
  };
}

/** Partial lexical coverage preserves existing complete alignment unless the
 * acoustic pass verified nearly every word, bridges only bounded Thai `ๆ`
 * repeats, or proves material drift against a `forced_alignment` clock over a
 * solid majority of verified words. Provider-supplied and upload transcription
 * clocks stay protected. */
export function selectAcousticSubtitleClock(args: {
  text: string;
  maxCardChars: number;
  existingTimingSource: string;
  result: AcousticWorkerResult;
  silenceIntervals?: readonly SilenceInterval[] | null;
  /** The clock that is already rendering, on the same char offsets as
   * `tokenizeWords(text)`. Telemetry-only in `shadow` mode and for non-`forced_alignment`
   * sources; also gates `driftProvenPartial` when `mode === "apply"` on `forced_alignment`. */
  existingWords?: TimedWord[];
}): {
  evidence: AcousticEvidence;
  replacement?: {
    words: TimedWord[];
    captions: NonNullable<ReturnType<typeof buildCanonicalCaptionsFromAlignedWords>>;
    audioDurationMs: number;
    fullText: string;
  };
} {
  const { clock } = args.result;
  const evidence = { ...args.result.evidence };
  if (!clock) return { evidence };
  const projected = projectAcousticClock({
    text: args.text,
    baselineWords: tokenizeWords(args.text).map(word => ({ ...word, startMs: 0, endMs: 0 })),
    characters: clock.characters,
    silenceIntervals: args.silenceIntervals,
    alignedWords: args.existingWords,
    audioDurationMs: clock.audioDurationMs,
    spokenSpans: buildSpokenSpansForAcousticAlignment(args.text),
  });
  if (!projected) return { evidence: { ...evidence, status: "unavailable" } };
  Object.assign(evidence, {
    status: projected.uncertainRanges.length ? "partial" : "aligned",
    verifiedWordCount: projected.verifiedWordCount,
    totalWordCount: projected.totalWordCount,
    uncertainRanges: projected.uncertainRanges,
    ...(args.existingWords?.length ? measureDisagreement(projected, args.existingWords) : {}),
  });
  if (evidence.mode !== "apply") return { evidence };
  const canRepairEstimate = args.existingTimingSource === "tts_segment_timing"
    || args.existingTimingSource === "avatar_script_clock";
  const onlyBoundedRepeats = args.existingTimingSource === "forced_alignment"
    && projected.uncertainRanges.every(range =>
      args.text.slice(range.startChar, range.endChar).trim() === "ๆ"
      && range.startMs > 0 && range.endMs < clock.audioDurationMs
      && range.endMs - range.startMs <= 1500);
  const wellVerifiedPartial = args.existingTimingSource === "forced_alignment"
    && projected.totalWordCount > 0
    && projected.verifiedWordCount / projected.totalWordCount >= ACOUSTIC_PARTIAL_APPLY_MIN_VERIFIED_SHARE;
  const driftProvenPartial = args.existingTimingSource === "forced_alignment"
    && projected.totalWordCount > 0
    && projected.verifiedWordCount / projected.totalWordCount >= ACOUSTIC_DISAGREEMENT_APPLY_MIN_VERIFIED_SHARE
    && (
      (evidence.disagreementMaxMs !== undefined && evidence.disagreementMaxMs >= ACOUSTIC_DISAGREEMENT_APPLY_MAX_MS)
      || (evidence.disagreementMedianMs !== undefined && evidence.disagreementMedianMs >= ACOUSTIC_DISAGREEMENT_APPLY_MEDIAN_MS)
    );
  if (
    projected.uncertainRanges.length
    && !canRepairEstimate
    && !onlyBoundedRepeats
    && !wellVerifiedPartial
    && !driftProvenPartial
  ) {
    return { evidence };
  }
  const captions = buildCanonicalCaptionsFromAlignedWords(args.text, projected.words, args.maxCardChars);
  if (!captions) return { evidence };
  evidence.applied = true;
  return { evidence, replacement: { words: projected.words, captions,
    audioDurationMs: clock.audioDurationMs, fullText: args.text } };
}
