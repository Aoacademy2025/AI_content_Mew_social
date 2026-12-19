/**
 * HERO-205: where the last subtitle card may end.
 *
 * The transcribe route used to stretch the last caption to the END OF THE AUDIO. That is
 * right for TTS narration (no trailing silence) but wrong for an uploaded video with a
 * music / B-roll outro: the last card then hung on screen for the whole silent tail
 * (13/26 customer upload clips, avg 6.9 s past the last word).
 *
 * The route already measures where speech ends (`speechCoverage.spokenEndMs`, the start of
 * the trailing silence). The tail target is that point plus a small pad, never past the audio.
 * Without a measured trailing silence the target stays the audio end — old behaviour.
 */
export const CAPTION_SPEECH_TAIL_PAD_MS = 300;
/** A trimmed last card never gets shorter than this, so a short closing line stays readable. */
export const LAST_CARD_MIN_MS = 1_000;

export function captionTailTargetMs(audioDurationMs: number, spokenEndMs?: number | null): number {
  if (!(audioDurationMs > 0)) return audioDurationMs;
  if (typeof spokenEndMs !== "number" || !Number.isFinite(spokenEndMs) || spokenEndMs <= 0) {
    return audioDurationMs;
  }
  return Math.min(audioDurationMs, Math.round(spokenEndMs) + CAPTION_SPEECH_TAIL_PAD_MS);
}

/**
 * Principle #2 (last subtitle ends with the speech), applied in place:
 * - stretch a last card that ends 250 ms–8 s short of the tail target up to it;
 * - trim a last card that runs past the tail target (over silence) back to it, keeping
 *   at least LAST_CARD_MIN_MS on screen;
 * - never past the audio end.
 */
export function clampLastCaptionToSpeechEnd<T extends { startMs: number; endMs: number }>(
  caps: T[],
  audioDurationMs: number,
  spokenEndMs?: number | null,
): T[] {
  if (caps.length === 0 || audioDurationMs <= 0) return caps;
  const target = captionTailTargetMs(audioDurationMs, spokenEndMs);
  const last = caps[caps.length - 1];
  const gap = target - last.endMs;
  if (gap > 250 && gap < 8000) {
    last.endMs = target;
  } else if (last.endMs > target) {
    last.endMs = Math.min(last.endMs, Math.max(target, last.startMs + LAST_CARD_MIN_MS));
  }
  if (last.endMs > audioDurationMs) {
    last.endMs = Math.max(last.startMs + 1, audioDurationMs);
  }
  return caps;
}
