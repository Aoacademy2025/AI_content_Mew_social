import type { TimedWord } from "@/lib/tts-timing";
import type { BrollVideo } from "@/remotion/types";

export type BrollWindowCaption = { startMs: number; endMs: number; text: string };
export type BrollWindow = {
  startMs: number;
  endMs: number;
  captionStartIdx: number;
  captionEndIdx: number;
  text: string;
};

/**
 * Group consecutive captions into ~cadenceSec windows — the single unit b-roll uses.
 * Each window grows by including captions until its span reaches the cadence (cut on a
 * caption boundary); a caption longer than the cadence is its own window. Windows tile
 * [0, audioEnd] with no gaps/overlaps. Count ≈ ceil(audioDuration / cadenceSec).
 *
 * `options.cadenceMultiplier` scales the target cadence for a Style Pack's Pacing
 * (`PACING_CADENCE_MULTIPLIER` — slow=1.6, normal=1, fast=0.7): a slower pack holds each
 * window longer (fewer, longer windows), a faster pack cuts more often (more, shorter
 * windows). The scaled cadence is clamped to [2, 10] s so an extreme multiplier can never
 * strobe faster than 2s/cut or drag past 10s/cut. Omitting `options` (or passing a
 * non-positive multiplier) reproduces the exact pre-wave-1 cadence — no behavior change for
 * callers that don't pass it.
 */
export function buildBrollWindows(
  captions: BrollWindowCaption[],
  cadenceSec: number,
  audioEndMs?: number,
  options?: { cadenceMultiplier?: number },
): BrollWindow[] {
  const caps = (captions ?? []).filter(
    (c) => c && Number.isFinite(c.startMs) && Number.isFinite(c.endMs) && c.endMs > c.startMs,
  );
  if (caps.length === 0) return [];
  const baseCadenceSec = cadenceSec > 0 ? cadenceSec : 4;
  const multiplier = options?.cadenceMultiplier;
  const effectiveCadenceSec = multiplier && multiplier > 0
    ? Math.min(10, Math.max(2, baseCadenceSec * multiplier))
    : baseCadenceSec;
  const cadenceMs = Math.max(500, effectiveCadenceSec * 1000);

  const windows: BrollWindow[] = [];
  let i = 0;
  while (i < caps.length) {
    const start = caps[i].startMs;
    let j = i;
    // grow until this window's span reaches the cadence, or we run out of captions
    while (j < caps.length - 1 && caps[j].endMs - start < cadenceMs) j++;
    windows.push({
      startMs: start,
      endMs: caps[j].endMs,
      captionStartIdx: i,
      captionEndIdx: j,
      text: caps.slice(i, j + 1).map((c) => c.text.trim()).filter(Boolean).join(" "),
    });
    i = j + 1;
  }

  // Captions from real TTS contain short natural pauses. Keep the previous visual on
  // screen through those pauses so coverage never interprets them as standalone cuts.
  let cursor = 0;
  for (let index = 0; index < windows.length; index += 1) {
    const window = windows[index];
    window.startMs = cursor;
    if (index < windows.length - 1) {
      window.endMs = Math.max(window.endMs, windows[index + 1].startMs);
    } else if (Number.isFinite(audioEndMs) && (audioEndMs ?? 0) > 0) {
      window.endMs = Math.max(window.endMs, audioEndMs as number);
    }
    cursor = window.endMs;
  }
  return windows;
}

/**
 * Build the exact number of contiguous B-roll chapters requested by the user.
 *
 * When enough subtitle cards exist, chapter boundaries stay on caption boundaries
 * nearest to evenly-spaced time targets. This preserves authored sentence timing
 * while preventing a long clip from becoming five arbitrary equal-time slices.
 * When the requested count exceeds the caption count, time is split evenly and the
 * nearest/overlapping caption text is reused only as prompt context; the visual slots
 * themselves remain distinct and still tile the full audio timeline.
 */
export function buildFixedCountBrollWindows(
  captions: BrollWindowCaption[],
  requestedCount: number,
  audioEndMs?: number,
  maxCount = 60,
): BrollWindow[] {
  const caps = (captions ?? [])
    .filter((caption) => (
      caption
      && Number.isFinite(caption.startMs)
      && Number.isFinite(caption.endMs)
      && caption.endMs > caption.startMs
    ))
    .sort((left, right) => left.startMs - right.startMs || left.endMs - right.endMs);
  const countCap = Number.isFinite(maxCount) ? Math.max(0, Math.floor(maxCount)) : 60;
  const count = Number.isFinite(requestedCount)
    ? Math.max(0, Math.min(countCap, Math.floor(requestedCount)))
    : 0;
  if (caps.length === 0 || count === 0) return [];

  const lastCaptionEndMs = caps.reduce((latest, caption) => Math.max(latest, caption.endMs), 0);
  const timelineEndMs = Math.max(
    1,
    lastCaptionEndMs,
    Number.isFinite(audioEndMs) && (audioEndMs ?? 0) > 0 ? Math.round(audioEndMs as number) : 0,
  );

  if (count <= caps.length) {
    const groups: Array<{ startIdx: number; endIdx: number }> = [];
    let startIdx = 0;
    for (let groupIndex = 0; groupIndex < count - 1; groupIndex += 1) {
      const remainingGroups = count - groupIndex - 1;
      const maxEndIdx = caps.length - remainingGroups - 1;
      const targetEndMs = (timelineEndMs * (groupIndex + 1)) / count;
      let bestEndIdx = startIdx;
      let bestDistance = Number.POSITIVE_INFINITY;
      for (let candidate = startIdx; candidate <= maxEndIdx; candidate += 1) {
        const distance = Math.abs(caps[candidate].endMs - targetEndMs);
        if (distance < bestDistance) {
          bestDistance = distance;
          bestEndIdx = candidate;
        }
      }
      groups.push({ startIdx, endIdx: bestEndIdx });
      startIdx = bestEndIdx + 1;
    }
    groups.push({ startIdx, endIdx: caps.length - 1 });

    let cursorMs = 0;
    return groups.map((group, index) => {
      const nextGroup = groups[index + 1];
      const endMs = nextGroup
        ? Math.max(cursorMs + 1, Math.min(timelineEndMs, caps[nextGroup.startIdx].startMs))
        : timelineEndMs;
      const window: BrollWindow = {
        startMs: cursorMs,
        endMs,
        captionStartIdx: group.startIdx,
        captionEndIdx: group.endIdx,
        text: caps.slice(group.startIdx, group.endIdx + 1)
          .map((caption) => caption.text.trim())
          .filter(Boolean)
          .join(" "),
      };
      cursorMs = endMs;
      return window;
    });
  }

  // More requested visuals than caption cards: preserve the exact user count by
  // splitting time. Prompt context follows whichever card overlaps that slot.
  return Array.from({ length: count }, (_, index) => {
    const startMs = Math.round((timelineEndMs * index) / count);
    const endMs = index === count - 1
      ? timelineEndMs
      : Math.round((timelineEndMs * (index + 1)) / count);
    const overlapping = caps
      .map((caption, captionIndex) => ({ caption, captionIndex }))
      .filter(({ caption }) => caption.endMs > startMs && caption.startMs < endMs);
    const midpoint = (startMs + endMs) / 2;
    const nearest = overlapping.length > 0
      ? overlapping
      : [caps
          .map((caption, captionIndex) => ({ caption, captionIndex }))
          .reduce((best, candidate) => {
            const bestMidpoint = (best.caption.startMs + best.caption.endMs) / 2;
            const candidateMidpoint = (candidate.caption.startMs + candidate.caption.endMs) / 2;
            return Math.abs(candidateMidpoint - midpoint) < Math.abs(bestMidpoint - midpoint)
              ? candidate
              : best;
          })];
    return {
      startMs,
      endMs,
      captionStartIdx: nearest[0].captionIndex,
      captionEndIdx: nearest[nearest.length - 1].captionIndex,
      text: nearest.map(({ caption }) => caption.text.trim()).filter(Boolean).join(" "),
    };
  });
}

/**
 * HERO-62 "ใส่ B-roll เอง": fill-yourself windows can run 12–15 s (a caption longer than
 * the cadence is its own window, and the pause-smoothing pass above can stretch a window
 * over a long trailing silence). A single still picture then has to hold for that whole
 * span. This caps every window a fill-yourself caller plans at `maxWindowMs` by splitting
 * it into the fewest equal pieces that are each <= maxWindowMs.
 */
export const FILL_YOURSELF_MAX_WINDOW_MS = 5_000;
/** A cut point snaps to a caption boundary only when it falls within this distance of the
 *  even split point — otherwise the cut lands mid-caption. */
export const FILL_YOURSELF_SNAP_TOLERANCE_MS = 750;

/** Same validity predicate `buildBrollWindows` filters captions by, duplicated here (not
 *  shared/exported) so `buildBrollWindows` itself stays untouched. A window's
 *  `captionStartIdx`/`captionEndIdx` are indices into THIS filtered-and-order-preserved
 *  array, never the raw caller-supplied list — rebuilding it identically is required to
 *  land on the same captions a parent window's indices already point at. */
function validFillYourselfCaptions(captions: BrollWindowCaption[]): BrollWindowCaption[] {
  return (Array.isArray(captions) ? captions : []).filter(
    (c): c is BrollWindowCaption =>
      Boolean(c) && Number.isFinite(c.startMs) && Number.isFinite(c.endMs) && c.endMs > c.startMs,
  );
}

const joinCaptionText = (caps: BrollWindowCaption[]): string =>
  caps.map((c) => c.text.trim()).filter(Boolean).join(" ");

/**
 * The `captionStartIdx`/`captionEndIdx`/`text` one split piece should carry, scoped to the
 * piece's own `[pieceStartMs, pieceEndMs)` rather than inheriting the whole parent window's
 * range. Content Preflight (`ensureUploadContentPreflight`) reads these fields as the
 * window's `sourceExcerpt`; every sibling piece reporting the identical parent text would
 * plan the same AI-image prompt for windows that are visually distinct once split.
 *
 * Only captions within the PARENT's own `[captionStartIdx..captionEndIdx]` are considered —
 * a piece never reaches into a caption the parent window didn't itself cover. A piece that
 * overlaps none of them (a pure-pause piece, e.g. the tail stretched over trailing silence)
 * falls back to the parent's own fields: there is nothing more specific to report.
 */
function pieceCaptionFields(
  parentWindow: BrollWindow,
  filteredCaptions: BrollWindowCaption[],
  pieceStartMs: number,
  pieceEndMs: number,
): Pick<BrollWindow, "captionStartIdx" | "captionEndIdx" | "text"> {
  let firstIdx: number | null = null;
  let lastIdx: number | null = null;
  for (let idx = parentWindow.captionStartIdx; idx <= parentWindow.captionEndIdx; idx += 1) {
    const caption = filteredCaptions[idx];
    if (!caption) continue;
    if (caption.endMs > pieceStartMs && caption.startMs < pieceEndMs) {
      if (firstIdx === null) firstIdx = idx;
      lastIdx = idx;
    }
  }
  if (firstIdx === null || lastIdx === null) {
    return {
      captionStartIdx: parentWindow.captionStartIdx,
      captionEndIdx: parentWindow.captionEndIdx,
      text: parentWindow.text,
    };
  }
  return {
    captionStartIdx: firstIdx,
    captionEndIdx: lastIdx,
    text: joinCaptionText(filteredCaptions.slice(firstIdx, lastIdx + 1)),
  };
}

function nearestBoundaryWithin(
  candidates: number[],
  target: number,
  toleranceMs: number,
): number | null {
  let best: number | null = null;
  let bestDistance = Infinity;
  for (const candidate of candidates) {
    const distance = Math.abs(candidate - target);
    if (distance <= toleranceMs && distance < bestDistance) {
      best = candidate;
      bestDistance = distance;
    }
  }
  return best;
}

/**
 * Whole-ms cut points for one over-long window, split into `pieceCount` pieces.
 * Each interior cut starts at the even split point, then snaps to the nearest caption
 * boundary within `FILL_YOURSELF_SNAP_TOLERANCE_MS` IF that snap still keeps both the
 * piece it closes and the piece it opens at or under `maxWindowMs` — a snap that would
 * push either neighbour over the cap is treated the same as "no boundary nearby" (cut
 * stays at the even point). This keeps the <= maxWindowMs guarantee exact regardless of
 * where captions happen to fall.
 */
function splitWindowBoundaries(
  startMs: number,
  endMs: number,
  pieceCount: number,
  boundaryCandidates: number[],
  maxWindowMs: number,
): number[] {
  const span = endMs - startMs;
  const nominals: number[] = [];
  for (let k = 1; k < pieceCount; k += 1) {
    nominals.push(Math.round(startMs + (span * k) / pieceCount));
  }
  const boundaries = [startMs];
  for (let k = 0; k < nominals.length; k += 1) {
    const nominal = nominals[k];
    const previous = boundaries[boundaries.length - 1];
    const nextNominalOrEnd = k + 1 < nominals.length ? nominals[k + 1] : endMs;
    const snapped = nearestBoundaryWithin(boundaryCandidates, nominal, FILL_YOURSELF_SNAP_TOLERANCE_MS);
    const canSnap = snapped !== null
      && snapped > previous
      && snapped < endMs
      && snapped - previous <= maxWindowMs
      && nextNominalOrEnd - snapped <= maxWindowMs;
    const chosen = canSnap ? (snapped as number) : nominal;
    boundaries.push(Math.max(previous + 1, Math.min(endMs - 1, Math.round(chosen))));
  }
  boundaries.push(endMs);
  return boundaries;
}

/**
 * Split every window longer than `maxWindowMs` into the fewest equal (whole-ms) pieces
 * each <= `maxWindowMs`, snapping interior cuts to a nearby caption boundary when safe
 * (see `splitWindowBoundaries`). Windows at or under the cap pass through unchanged, so
 * calling this with a non-fill-yourself caller's windows reproduces them exactly — the
 * cap only ever applies where a caller opts in.
 *
 * Each resulting piece gets its own `captionStartIdx`/`captionEndIdx`/`text`, scoped to
 * that piece's span (see `pieceCaptionFields`) rather than inheriting the whole parent
 * window's range. The full set of pieces still tiles exactly `[window.startMs,
 * window.endMs]`, so tiling across the whole timeline is preserved, and each piece's array
 * position is still what gives it its own `sourceIndex` downstream — see
 * `buildPlaceholderBgVideos`.
 */
export function capFillYourselfBrollWindows(
  windows: BrollWindow[],
  captions: BrollWindowCaption[],
  maxWindowMs: number = FILL_YOURSELF_MAX_WINDOW_MS,
): BrollWindow[] {
  if (!Array.isArray(windows) || windows.length === 0) return windows ?? [];
  const cap = Number.isFinite(maxWindowMs) && maxWindowMs > 0 ? maxWindowMs : FILL_YOURSELF_MAX_WINDOW_MS;
  const filteredCaptions = validFillYourselfCaptions(captions);
  const boundaryCandidates = filteredCaptions.flatMap((c) => [c.startMs, c.endMs]);

  const result: BrollWindow[] = [];
  for (const window of windows) {
    const span = window.endMs - window.startMs;
    if (!Number.isFinite(span) || span <= cap) {
      result.push(window);
      continue;
    }
    const pieceCount = Math.max(2, Math.ceil(span / cap));
    const boundaries = splitWindowBoundaries(window.startMs, window.endMs, pieceCount, boundaryCandidates, cap);
    for (let p = 0; p < boundaries.length - 1; p += 1) {
      const pieceStartMs = boundaries[p];
      const pieceEndMs = boundaries[p + 1];
      result.push({
        startMs: pieceStartMs,
        endMs: pieceEndMs,
        ...pieceCaptionFields(window, filteredCaptions, pieceStartMs, pieceEndMs),
      });
    }
  }
  return result;
}

export const AUTO_BROLL_MAX_WINDOW_MS = 4_500;
export const AUTO_BROLL_SPLIT_THRESHOLD_MS = 5_500;

/**
 * HERO-126 / HERO-67: cap automatic free Stock / AutoMix B-roll windows at `4,500ms`
 * whenever a window stagnates past `AUTO_BROLL_SPLIT_THRESHOLD_MS` (`5,500ms`, giving
 * natural `4.5s–5.4s` sentence-aligned windows a 1s hysteresis band so they are never
 * chopped into `<2.75s` mid-caption strobe cuts, while every stagnant `>5.5s` window is
 * split into `<= 4,500ms` pieces). Scaled up when a slower Style Pack `cadenceMultiplier > 1`
 * is pinned (`slow = 1.6 -> 7,200ms` target / `8,800ms` trigger).
 */
export function capAutoBrollWindows(
  windows: BrollWindow[],
  captions: BrollWindowCaption[],
  options?: { maxWindowMs?: number; splitThresholdMs?: number; cadenceMultiplier?: number },
): BrollWindow[] {
  if (!Array.isArray(windows) || windows.length === 0) return windows ?? [];
  const baseMax = options?.maxWindowMs && options.maxWindowMs > 0
    ? options.maxWindowMs
    : AUTO_BROLL_MAX_WINDOW_MS;
  const baseThreshold = options?.splitThresholdMs && options.splitThresholdMs > 0
    ? Math.max(baseMax, options.splitThresholdMs)
    : Math.max(baseMax, AUTO_BROLL_SPLIT_THRESHOLD_MS);
  const multiplier = options?.cadenceMultiplier && options.cadenceMultiplier > 1
    ? options.cadenceMultiplier
    : 1;
  const effectiveMax = multiplier > 1
    ? Math.min(10_000, Math.round(baseMax * multiplier))
    : baseMax;
  const effectiveThreshold = multiplier > 1
    ? Math.min(11_000, Math.max(effectiveMax, Math.round(baseThreshold * multiplier)))
    : baseThreshold;

  const result: BrollWindow[] = [];
  for (const window of windows) {
    const span = window.endMs - window.startMs;
    if (!Number.isFinite(span) || span <= effectiveThreshold) {
      result.push(window);
      continue;
    }
    result.push(...capFillYourselfBrollWindows([window], captions, effectiveMax));
  }
  return result;
}

type NarrativeAlignedBrollInput = {
  captions: BrollWindowCaption[];
  words: TimedWord[];
  spokenText: string;
  narrativeWindows: string[];
  audioEndMs?: number;
};

function narrativePresentationCharacters(value: string): string[] {
  switch (value) {
    case "…":
      return [".", ".", "."];
    case "“":
    case "”":
      return ["\""];
    case "‘":
    case "’":
      return ["'"];
    default:
      return [value];
  }
}

function visibleCharacters(text: string): Array<{ value: string; startChar: number; endChar: number }> {
  const characters: Array<{ value: string; startChar: number; endChar: number }> = [];
  let offset = 0;
  for (const value of text) {
    const startChar = offset;
    offset += value.length;
    if (/\s/u.test(value)) continue;
    narrativePresentationCharacters(value).forEach((presentationValue) => {
      characters.push({ value: presentationValue, startChar, endChar: offset });
    });
  }
  return characters;
}

function boundaryTimeFromWords(words: TimedWord[], boundaryChar: number): number | null {
  const ordered = words
    .filter((word) => (
      Number.isFinite(word.startMs)
      && Number.isFinite(word.endMs)
      && word.endMs > word.startMs
      && Number.isSafeInteger(word.startChar)
      && Number.isSafeInteger(word.endChar)
      && word.endChar > word.startChar
    ))
    .sort((left, right) => left.startChar - right.startChar || left.endChar - right.endChar);
  if (ordered.length === 0) return null;
  for (const word of ordered) {
    if (boundaryChar <= word.startChar) return Math.round(word.startMs);
    if (boundaryChar < word.endChar) {
      const ratio = (boundaryChar - word.startChar) / (word.endChar - word.startChar);
      return Math.round(word.startMs + ratio * (word.endMs - word.startMs));
    }
  }
  return Math.round(ordered[ordered.length - 1].endMs);
}

/**
 * Put the exact Narrative windows accepted by Content Preflight onto the TTS
 * timeline. Scene N therefore speaks the same source excerpt Visual Beat N was
 * analyzed from; an unrelated fixed-count timing planner can never silently
 * pair a Beat with different words.
 *
 * Whitespace and equivalent typographic punctuation are presentation-only for
 * this alignment. Every narrative character must otherwise match exactly and
 * in order. A mismatch returns null so Brand Visual callers can fail closed
 * before image/provider spend.
 */
export function buildNarrativeAlignedBrollWindows(
  input: NarrativeAlignedBrollInput,
): BrollWindow[] | null {
  const narrativeWindows = input.narrativeWindows.map((window) => window.trim());
  if (narrativeWindows.length === 0 || narrativeWindows.some((window) => !window)) return null;
  const spokenVisible = visibleCharacters(input.spokenText);
  const windowVisible = narrativeWindows.map(visibleCharacters);
  const narrativeVisibleText = windowVisible.flat().map((character) => character.value).join("");
  if (
    spokenVisible.length === 0
    || narrativeVisibleText !== spokenVisible.map((character) => character.value).join("")
  ) return null;

  const captions = input.captions
    .filter((caption) => (
      Number.isFinite(caption.startMs)
      && Number.isFinite(caption.endMs)
      && caption.endMs > caption.startMs
    ))
    .sort((left, right) => left.startMs - right.startMs || left.endMs - right.endMs);
  const lastTimedEnd = Math.max(
    0,
    ...captions.map((caption) => caption.endMs),
    ...input.words.map((word) => Number.isFinite(word.endMs) ? word.endMs : 0),
  );
  const audioEndMs = Math.max(
    1,
    lastTimedEnd,
    Number.isFinite(input.audioEndMs) && (input.audioEndMs ?? 0) > 0
      ? Math.round(input.audioEndMs as number)
      : 0,
  );
  if (audioEndMs < narrativeWindows.length) return null;

  const boundaryTimes = [0];
  let visibleOffset = 0;
  for (let index = 0; index < windowVisible.length - 1; index += 1) {
    visibleOffset += windowVisible[index].length;
    const boundaryChar = spokenVisible[visibleOffset]?.startChar;
    if (boundaryChar === undefined) return null;
    const boundaryTime = boundaryTimeFromWords(input.words, boundaryChar);
    if (boundaryTime === null) return null;
    const minimum = boundaryTimes[boundaryTimes.length - 1] + 1;
    const remainingWindows = narrativeWindows.length - index - 1;
    const maximum = audioEndMs - remainingWindows;
    if (minimum > maximum) return null;
    boundaryTimes.push(Math.max(minimum, Math.min(maximum, boundaryTime)));
  }
  boundaryTimes.push(audioEndMs);

  return narrativeWindows.map((text, index) => {
    const startMs = boundaryTimes[index];
    const endMs = boundaryTimes[index + 1];
    const overlapping = captions
      .map((caption, captionIndex) => ({ caption, captionIndex }))
      .filter(({ caption }) => caption.endMs > startMs && caption.startMs < endMs);
    const midpoint = (startMs + endMs) / 2;
    const nearest = overlapping.length > 0
      ? overlapping
      : captions.length > 0
        ? [captions
            .map((caption, captionIndex) => ({ caption, captionIndex }))
            .reduce((best, candidate) => {
              const bestMidpoint = (best.caption.startMs + best.caption.endMs) / 2;
              const candidateMidpoint = (candidate.caption.startMs + candidate.caption.endMs) / 2;
              return Math.abs(candidateMidpoint - midpoint) < Math.abs(bestMidpoint - midpoint)
                ? candidate
                : best;
            })]
        : [];
    return {
      startMs,
      endMs,
      captionStartIdx: nearest[0]?.captionIndex ?? 0,
      captionEndIdx: nearest[nearest.length - 1]?.captionIndex ?? 0,
      text,
    };
  });
}

// ── HERO-126: Within-clip canonical stock identity & deduplication helpers ──

export function normalizeStockUrlForDedupe(rawUrl: string | undefined | null): string {
  const trimmed = (rawUrl ?? "").trim();
  if (!trimmed) return "";
  try {
    const parsed = new URL(trimmed);
    return `${parsed.origin.toLowerCase()}${parsed.pathname.replace(/\/+$/, "")}`;
  } catch {
    return (trimmed.split("?")[0]?.split("#")[0] ?? "").trim().replace(/\/+$/, "");
  }
}

export function canonicalStockMediaKeys(input: {
  provider?: string | null;
  id?: number | string | null;
  url?: string | null;
}): string[] {
  const keys: string[] = [];
  const provider = typeof input.provider === "string" ? input.provider.trim().toLowerCase() : "";
  if (provider && input.id !== undefined && input.id !== null && String(input.id).trim() !== "") {
    let normalizedId = String(input.id).trim();
    if (
      provider === "pixabay"
      && typeof input.id === "number"
      && Number.isFinite(input.id)
      && input.id >= 9_000_000
      && input.id < 1_000_000_000
    ) {
      normalizedId = String(input.id - 9_000_000);
    }
    keys.push(`${provider}:${normalizedId}`);
  }
  const urlKey = normalizeStockUrlForDedupe(input.url);
  if (urlKey) keys.push(`url:${urlKey}`);
  return keys;
}

export function canonicalStockMediaKey(input: {
  provider?: string | null;
  id?: number | string | null;
  url?: string | null;
}): string {
  return canonicalStockMediaKeys(input)[0] ?? "";
}

export type DedupeStockPoolItem = {
  keyword: string;
  sourceIndex?: number;
  clipOffset?: number;
  timelineAligned?: boolean;
  localUrl?: string;
  videoUrl: string;
  duration: number;
  title?: string;
  query?: string;
  provider?: BrollVideo["provider"];
  assetMeta?: { provider?: BrollVideo["provider"] };
  contentProfile?: string;
  selectionReason?: string;
  relevanceScore?: number;
};

/**
 * HERO-126: Deduplicate repeated stock `src` occurrences across `bgVideos` windows while
 * preserving exact timeline coverage (`[start, end]` untouched) and Fast FFmpeg eligibility:
 * 1. Ignores hidden placeholders (`brollEnabled === false`), `timelineAligned` presenter
 *    cutaways, `stillImage` AI/photo frames, `motion://` procedural scenes, and intentional
 *    contiguous extends of the same source clip.
 * 2. First swaps any duplicate occurrence to an unused playable item in `stockPool`.
 * 3. When zero unused `stockPool` items remain (`stockPool.length > 0`), assigns a distinct
 *    non-overlapping `clipOffset` slice whenever `clipDuration >= windowDur * 2 + 1` (and
 *    `clipDuration >= usedEnd + windowDur + 1` so probe/sequence guards stay intact).
 * 4. Optional `synthesizeMotionFallback` runs ONLY when `allowMotionFallback === true`
 *    (`process.env.BROLL_DEDUPE_MOTION_FALLBACK === "1"`).
 */
export function dedupeBrollBgVideos(
  segments: readonly BrollVideo[],
  stockPool: readonly DedupeStockPoolItem[],
  options?: {
    fps?: number;
    allowMotionFallback?: boolean;
    synthesizeMotionFallback?: (segment: BrollVideo, index: number, total: number) => BrollVideo | null;
  },
): BrollVideo[] {
  if (!Array.isArray(segments) || segments.length <= 1) return [...(segments ?? [])];
  const safeFps = options?.fps && Number.isFinite(options.fps) && options.fps > 0 ? options.fps : 30;
  const frameToleranceSec = 1 / safeFps + 0.002;
  const guardSec = 10 / safeFps;

  const usablePool = (stockPool ?? []).filter((sv) => {
    if (!sv || sv.timelineAligned === true) return false;
    const src = (sv.localUrl ?? sv.videoUrl ?? "").trim();
    return Boolean(src) && !src.startsWith("motion://");
  });

  const seenKeys = new Set<string>();
  const usedEndByKey = new Map<string, number>();
  const out: BrollVideo[] = [];

  for (let i = 0; i < segments.length; i += 1) {
    const seg = segments[i]!;
    const rawSrc = (seg.src ?? "").trim();
    if (
      !rawSrc
      || seg.brollEnabled === false
      || seg.timelineAligned === true
      || seg.stillImage === true
      || rawSrc.startsWith("motion://")
    ) {
      out.push(seg);
      continue;
    }

    const origPrev = i > 0 ? segments[i - 1] : undefined;
    const emittedPrev = out.length > 0 ? out[out.length - 1] : undefined;
    const origPrevOffset = origPrev && Number.isFinite(origPrev.clipOffset) ? Number(origPrev.clipOffset) : 0;
    const segOffset = Number.isFinite(seg.clipOffset) ? Number(seg.clipOffset) : 0;
    const isContiguousExtend = Boolean(
      origPrev
      && emittedPrev
      && origPrev.src === seg.src
      && emittedPrev.src === seg.src
      && Math.abs(origPrev.end - seg.start) <= frameToleranceSec
      && Math.abs((origPrevOffset + (origPrev.end - origPrev.start)) - segOffset) <= 0.05,
    );

    const key = canonicalStockMediaKey({ url: rawSrc });
    const windowDur = Math.max(1 / safeFps, seg.end - seg.start);

    if (isContiguousExtend || !seenKeys.has(key)) {
      seenKeys.add(key);
      const consumedEnd = Math.max(usedEndByKey.get(key) ?? 0, segOffset + windowDur);
      usedEndByKey.set(key, consumedEnd);
      out.push(seg);
      continue;
    }

    // 1. Swap to an unused stockVideos item whose playable duration covers `windowDur`.
    const findUnusedCandidate = (minSpareSec: number): DedupeStockPoolItem | undefined =>
      usablePool.find((sv) => {
        const candSrc = (sv.localUrl ?? sv.videoUrl ?? "").trim();
        const candKey = canonicalStockMediaKey({ url: candSrc });
        if (!candKey || seenKeys.has(candKey)) return false;
        const candDur = sv.duration > 0 ? sv.duration : 10;
        return candDur - minSpareSec >= windowDur - 1e-6;
      });

    const replacement = findUnusedCandidate(1.0) ?? findUnusedCandidate(guardSec);
    if (replacement) {
      const candSrc = (replacement.localUrl ?? replacement.videoUrl).trim();
      const candKey = canonicalStockMediaKey({ url: candSrc });
      const candDur = replacement.duration > 0 ? replacement.duration : 10;
      const candProvider = replacement.assetMeta?.provider ?? replacement.provider;
      seenKeys.add(candKey);
      usedEndByKey.set(candKey, windowDur);
      out.push({
        ...seg,
        src: candSrc,
        clipOffset: 0,
        clipDuration: candDur,
        keyword: replacement.keyword,
        ...(replacement.title !== undefined ? { title: replacement.title } : {}),
        ...(replacement.query !== undefined ? { query: replacement.query } : {}),
        ...(candProvider !== undefined ? { provider: candProvider } : {}),
        ...(replacement.contentProfile !== undefined ? { contentProfile: replacement.contentProfile } : {}),
        selectionReason: replacement.selectionReason
          ? `${replacement.selectionReason}:dedupe-swap`
          : "dedupe-swap",
        ...(replacement.relevanceScore !== undefined ? { relevanceScore: replacement.relevanceScore } : {}),
      });
      continue;
    }

    // 2. Zero unused stockVideos remain — assign a distinct non-overlapping clipOffset slice
    //    when the source clip is long enough (`clipDuration >= windowDur * 2 + 1`).
    if (usablePool.length > 0) {
      const clipDuration = seg.clipDuration && seg.clipDuration > 0 ? Number(seg.clipDuration) : 10;
      const priorUsedEnd = usedEndByKey.get(key) ?? windowDur;
      const distinctOffset = Math.max(priorUsedEnd, windowDur);
      if (clipDuration >= windowDur * 2 + 1 && clipDuration >= distinctOffset + windowDur + 1) {
        const roundedOffset = Number(distinctOffset.toFixed(3));
        usedEndByKey.set(key, roundedOffset + windowDur);
        out.push({
          ...seg,
          clipOffset: roundedOffset,
          clipDuration,
        });
        continue;
      }

      if (options?.allowMotionFallback && options.synthesizeMotionFallback) {
        const motionSeg = options.synthesizeMotionFallback(seg, i, segments.length);
        if (motionSeg) {
          out.push(motionSeg);
          continue;
        }
      }
    }

    out.push(seg);
  }

  return out;
}
