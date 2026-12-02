export type CaptionTimedWordInput = {
  word: string;
  startMs: number;
  endMs: number;
};

export type MatchedCaptionWordFrame = {
  word: string;
  startFrame: number;
  endFrame: number;
};

export function normalizeCaptionLexicalText(text: string): string {
  return text.replace(/[^\p{L}\p{M}\p{N}]/gu, "").toLowerCase();
}

/**
 * Match overlapping `timedWords` to `captionText` and emit frame-clamped word
 * timings ONLY when their normalized characters match `captionText` (allowing
 * 1 leading word, 1 trailing word, or both to be trimmed when adjacent cards
 * bleed by ±30ms across the 20ms overlap filter). When a user manually drags
 * card timings across stale `preview.words` or edits card text, returns `[]`
 * so karaoke/highlight renders cleanly by proportional card progress instead
 * of highlighting another sentence's words.
 */
export function matchCaptionTimedWords(args: {
  captionText: string;
  startMs: number;
  endMs: number;
  startFrame: number;
  endFrame: number;
  fps: number;
  timedWords?: readonly CaptionTimedWordInput[] | null;
}): MatchedCaptionWordFrame[] {
  const { captionText, startMs, endMs, startFrame, endFrame, fps, timedWords } = args;
  if (!Array.isArray(timedWords) || timedWords.length === 0) return [];
  const expectedNorm = normalizeCaptionLexicalText(captionText);
  if (!expectedNorm) return [];

  const candidates = timedWords.filter(
    (w): w is CaptionTimedWordInput =>
      Boolean(
        w
          && typeof w.word === "string"
          && w.word.trim()
          && Number.isFinite(w.startMs)
          && Number.isFinite(w.endMs)
          && w.endMs > startMs + 20
          && w.startMs < endMs - 20,
      ),
  );
  if (candidates.length === 0) return [];

  const normWords = (items: readonly CaptionTimedWordInput[]) =>
    normalizeCaptionLexicalText(items.map((w) => w.word).join(""));

  const candidateSlices: Array<readonly CaptionTimedWordInput[]> = [candidates];
  if (candidates.length > 1) {
    candidateSlices.push(candidates.slice(1));
    candidateSlices.push(candidates.slice(0, -1));
  }
  if (candidates.length > 2) {
    candidateSlices.push(candidates.slice(1, -1));
  }

  const selectedWords = candidateSlices.find(
    (slice) => slice.length > 0 && normWords(slice) === expectedNorm,
  );
  if (!selectedWords) return [];

  return selectedWords.map((w) => ({
    word: w.word,
    startFrame: Math.max(startFrame, Math.round((w.startMs / 1_000) * fps)),
    endFrame: Math.min(endFrame, Math.max(startFrame + 1, Math.round((w.endMs / 1_000) * fps))),
  }));
}
