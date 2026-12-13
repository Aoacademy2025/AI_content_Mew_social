import {
  buildBrollWindows, capFillYourselfBrollWindows, FILL_YOURSELF_MAX_WINDOW_MS,
  type BrollWindow, type BrollWindowCaption,
} from "./broll-windows";

/** Automatic scripted motion only; authored counts and media plans keep their own windows. */
export function buildScriptedMotionWindows(input: {
  script: string;
  captions: BrollWindowCaption[];
  audioEndMs: number;
  cadenceSec: number;
  cadenceMultiplier?: number;
}) {
  const fallback = () => capFillYourselfBrollWindows(
    buildBrollWindows(input.captions, input.cadenceSec, input.audioEndMs, { cadenceMultiplier: input.cadenceMultiplier }),
    input.captions,
  );
  const { script, captions, audioEndMs } = input;
  // A source separator is useful only with an exact, ordered timing alignment.
  // Never infer word timing inside a caption or repair an ASR/script mismatch here.
  const compact = (text: string) => text.replace(/\s/gu, "");
  if (!script.trim() || !captions.length || !Number.isFinite(audioEndMs)
    || captions.some((c, i) => !compact(c.text) || !Number.isFinite(c.startMs) || !Number.isFinite(c.endMs)
      || c.startMs < 0 || c.endMs <= c.startMs || c.endMs > audioEndMs
      || (i > 0 && c.startMs < captions[i - 1].endMs))
    || compact(script) !== captions.map(c => compact(c.text)).join("")) return fallback();

  // These scopes can govern later space-delimited phrases. Keep the existing plan
  // rather than turning a condition, denial or question into an isolated assertion.
  if (/ไม่|อย่า(?!ง)|ห้าม|ถ้า|หาก|เมื่อ|สมมติ|สมมุติ|แทนที่จะ|ยกเว้น|อาจ(?!ารย์)|ควร|ต้อง|เพื่อ|สำหรับ|น่าจะ|คงจะ|เป้าหมาย|คาดว่า|คาดการณ์|ไหม|หรือ|ทำไม|อย่างไร|เพราะอะไร|\?|？|\b(?:if|unless|when|not|never|without|don't|may|might|should|must|will|would|could)\b/iu.test(script)) return fallback();

  // Preserve source whitespace verbatim. Caption-card spaces are display choices,
  // not clause boundaries (e.g. a card ending in a verb before its object).
  const sourceOffsets: number[] = [];
  for (let i = 0; i < script.length; i++) if (!/\s/u.test(script[i])) sourceOffsets.push(i);
  type Boundary = { ms: number; char: number; caption: number };
  const boundaries: Boundary[] = [{ ms: 0, char: 0, caption: 0 }];
  let visibleOffset = 0;
  for (let i = 1; i < captions.length; i++) {
    visibleOffset += compact(captions[i - 1].text).length;
    const char = sourceOffsets[visibleOffset];
    const before = script.slice(0, char);
    const after = script.slice(char);
    // Thai spaces are phrase separators; English inter-word spaces are not.
    // Sentence punctuation/newlines also provide explicit source boundaries.
    // Exclude Thai digits and decimal points: neither separates a value/unit.
    const sentenceBoundary = /(?:[.!;]\s+|[。！]\s*|\n\s*)$/u.test(before);
    const thaiPhraseBoundary = /[\u0E01-\u0E4E]\s+$/u.test(before) && /^[\u0E01-\u0E4E]/u.test(after);
    if (!sentenceBoundary && !thaiPhraseBoundary) continue;
    for (const ms of new Set([captions[i].startMs, captions[i - 1].endMs])) {
      boundaries.push({ ms, char, caption: i });
    }
  }
  boundaries.push({ ms: audioEndMs, char: script.length, caption: captions.length });
  boundaries.sort((a, b) => a.ms - b.ms || a.caption - b.caption);

  // Choose the cadence-nearest complete path using source boundaries only. Both
  // sides of a cut must fit: no greedy cut that leaves a flash tail or a >5s hold.
  // When a clause cannot fit safely, retain the established capped planner.
  const base = input.cadenceSec > 0 ? input.cadenceSec : 4;
  const multiplier = input.cadenceMultiplier && input.cadenceMultiplier > 0 ? input.cadenceMultiplier : 1;
  const targetMs = Math.min(FILL_YOURSELF_MAX_WINDOW_MS, Math.max(2_000, base * multiplier * 1_000));
  const scores = boundaries.map(() => Infinity);
  const previous = boundaries.map(() => -1);
  scores[0] = 0;
  for (let end = 1; end < boundaries.length; end++) {
    for (let start = end - 1; start >= 0; start--) {
      const span = boundaries[end].ms - boundaries[start].ms;
      if (span > FILL_YOURSELF_MAX_WINDOW_MS) break;
      if (span < Math.min(2_000, audioEndMs) || boundaries[end].caption <= boundaries[start].caption) continue;
      const score = scores[start] + ((span - targetMs) / targetMs) ** 2;
      if (score < scores[end]) { scores[end] = score; previous[end] = start; }
    }
  }
  if (!Number.isFinite(scores.at(-1))) return fallback();
  const windows: BrollWindow[] = [];
  for (let end = boundaries.length - 1; end > 0; end = previous[end]) {
    const a = boundaries[previous[end]], b = boundaries[end];
    windows.push({ startMs: a.ms, endMs: b.ms, captionStartIdx: a.caption, captionEndIdx: b.caption - 1,
      text: script.slice(a.char, b.char) });
  }
  return windows.reverse();
}
