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

export const AUTO_BROLL_MIN_WINDOW_MS = 2_500;
export const AUTO_BROLL_MAX_WINDOW_MS = 4_500;
export const AUTO_BROLL_SPLIT_THRESHOLD_MS = 5_500;

/**
 * Choose piece count `k` inside `[ceil(span / maxMs), floor(span / minMs)]` that maximizes
 * the safety margin from `[minMs, maxMs]` (centered around `(minMs + maxMs) / 2`, breaking
 * ties toward the higher cut count so e.g. `8.4s` splits into `2.8s + 2.8s + 2.8s` rather
 * than `4.2s + 4.2s`, while `7.5s` splits into `3.75s + 3.75s` instead of razor-thin `2.5s`).
 */
export function chooseBalancedBrollSplitCount(
  spanMs: number,
  minMs: number = AUTO_BROLL_MIN_WINDOW_MS,
  maxMs: number = AUTO_BROLL_MAX_WINDOW_MS,
): number {
  if (!Number.isFinite(spanMs) || spanMs <= maxMs) return 1;
  const safeMax = Number.isFinite(maxMs) && maxMs > 0 ? maxMs : AUTO_BROLL_MAX_WINDOW_MS;
  const safeMin = Number.isFinite(minMs) && minMs > 0 ? Math.min(minMs, safeMax) : AUTO_BROLL_MIN_WINDOW_MS;
  const minPieces = Math.max(2, Math.ceil(spanMs / safeMax));
  const maxPieces = Math.max(minPieces, Math.floor(spanMs / safeMin));
  let bestK = minPieces;
  let bestMargin = -Infinity;
  for (let k = minPieces; k <= maxPieces; k += 1) {
    const piece = spanMs / k;
    const margin = Math.min(piece - safeMin, safeMax - piece);
    if (margin > bestMargin + 1e-6 || (Math.abs(margin - bestMargin) <= 1e-6 && k > bestK)) {
      bestMargin = margin;
      bestK = k;
    }
  }
  return bestK;
}

/**
 * Whole-ms interior cut boundaries for one span `[startMs, endMs]` split into `pieceCount`
 * pieces where EVERY resulting piece strictly satisfies `minMs <= dur <= maxMs`.
 * Interior cuts snap to a nearby caption boundary within `snapToleranceMs` ONLY when the snap
 * preserves `[minMs, maxMs]` for both the closed piece and the remaining pieces.
 */
function splitBalancedWindowBoundaries(
  startMs: number,
  endMs: number,
  pieceCount: number,
  boundaryCandidates: number[],
  minMs: number,
  maxMs: number,
  snapToleranceMs: number,
): number[] {
  const span = endMs - startMs;
  if (pieceCount <= 1) return [startMs, endMs];
  const avgPiece = span / pieceCount;
  // Leave a small 50ms cushion against 30fps frame-quantization drift whenever there is room.
  const snapMin = avgPiece >= minMs + 100 ? minMs + 50 : minMs;
  const snapMax = avgPiece <= maxMs - 100 ? maxMs - 50 : maxMs;

  const nominals: number[] = [];
  for (let k = 1; k < pieceCount; k += 1) {
    nominals.push(Math.round(startMs + (span * k) / pieceCount));
  }

  const boundaries = [startMs];
  for (let k = 0; k < nominals.length; k += 1) {
    const nominal = nominals[k]!;
    const previous = boundaries[boundaries.length - 1]!;
    const remainingPieces = pieceCount - 1 - k;
    const minCut = Math.max(previous + minMs, endMs - remainingPieces * maxMs);
    const maxCut = Math.min(previous + maxMs, endMs - remainingPieces * minMs);
    const clampedNominal = Math.max(minCut, Math.min(maxCut, nominal));

    const nextNominalOrEnd = k + 1 < nominals.length ? nominals[k + 1]! : endMs;
    const snapped = snapToleranceMs > 0
      ? nearestBoundaryWithin(boundaryCandidates, clampedNominal, snapToleranceMs)
      : null;
    const canSnap = snapped !== null
      && snapped >= Math.max(minCut, previous + snapMin)
      && snapped <= Math.min(maxCut, previous + snapMax)
      && endMs - snapped >= remainingPieces * snapMin
      && endMs - snapped <= remainingPieces * snapMax
      && nextNominalOrEnd - snapped >= snapMin
      && nextNominalOrEnd - snapped <= snapMax;

    const chosen = canSnap ? Math.round(snapped as number) : Math.round(clampedNominal);
    boundaries.push(Math.max(previous + 1, Math.min(endMs - 1, chosen)));
  }
  boundaries.push(endMs);
  return boundaries;
}

function windowCaptionFieldsForSpan(
  filteredCaptions: BrollWindowCaption[],
  fallbackWindows: BrollWindow[],
  startMs: number,
  endMs: number,
): Pick<BrollWindow, "captionStartIdx" | "captionEndIdx" | "text"> {
  let firstIdx: number | null = null;
  let lastIdx: number | null = null;
  for (let idx = 0; idx < filteredCaptions.length; idx += 1) {
    const caption = filteredCaptions[idx]!;
    if (caption.endMs > startMs && caption.startMs < endMs) {
      if (firstIdx === null) firstIdx = idx;
      lastIdx = idx;
    }
  }
  if (firstIdx !== null && lastIdx !== null) {
    return {
      captionStartIdx: firstIdx,
      captionEndIdx: lastIdx,
      text: joinCaptionText(filteredCaptions.slice(firstIdx, lastIdx + 1)),
    };
  }

  // Pure pause / silence span: inherit from the overlapping or nearest parent window.
  const midpoint = (startMs + endMs) / 2;
  const overlapping = fallbackWindows.filter((w) => w.endMs > startMs && w.startMs < endMs);
  if (overlapping.length > 0) {
    return {
      captionStartIdx: overlapping[0]!.captionStartIdx,
      captionEndIdx: overlapping[overlapping.length - 1]!.captionEndIdx,
      text: overlapping.map((w) => w.text.trim()).filter(Boolean).join(" ") || overlapping[0]!.text,
    };
  }
  if (fallbackWindows.length > 0) {
    const nearest = fallbackWindows.reduce((best, candidate) => {
      const bestDist = Math.abs((best.startMs + best.endMs) / 2 - midpoint);
      const candDist = Math.abs((candidate.startMs + candidate.endMs) / 2 - midpoint);
      return candDist < bestDist ? candidate : best;
    });
    return {
      captionStartIdx: nearest.captionStartIdx,
      captionEndIdx: nearest.captionEndIdx,
      text: nearest.text,
    };
  }
  return { captionStartIdx: 0, captionEndIdx: 0, text: "" };
}

/**
 * HERO-156: Rebalance automatic Stock / AutoMix B-roll windows into the target pacing
 * band (`2.5–4.5s/shot` by default, scaled by `cadenceMultiplier > 1` for slower Style Packs):
 *
 * 1. Short tail / orphan windows (`< minMs`): merges into a neighboring window when the
 *    merged span stays `<= maxMs`, or rebalances the pair/group evenly into `[minMs, maxMs]`
 *    (e.g., `4.0s + 1.4s` -> `2.7s + 2.7s`, `4.0s + 1.2s` -> `2.6s + 2.6s`).
 * 2. Over-long single-shot windows (`> maxMs`): splits `>= 2 * minMs` spans evenly into
 *    `[minMs, maxMs]` pieces (e.g., `6.0s` -> `3.0s + 3.0s`, `8.4s` -> `2.8s + 2.8s + 2.8s`),
 *    and combines `(maxMs, 2 * minMs)` spans (e.g. `4.8s`) with a neighbor before splitting
 *    so EVERY emitted window lands strictly inside `[minMs, maxMs]` whenever `totalSpan >= 2 * minMs`.
 * 3. Preserves exact whole-ms contiguous tiling `[timelineStart, timelineEnd]` and scopes each
 *    window's `captionStartIdx`, `captionEndIdx`, and `text` to its overlapping captions.
 */
export function rebalanceAutoBrollWindows(
  windows: BrollWindow[],
  captions: BrollWindowCaption[],
  options?: {
    minWindowMs?: number;
    maxWindowMs?: number;
    cadenceMultiplier?: number;
    snapToleranceMs?: number;
  },
): BrollWindow[] {
  if (!Array.isArray(windows) || windows.length === 0) return windows ?? [];
  const validWindows = windows
    .filter((w) => w && Number.isFinite(w.startMs) && Number.isFinite(w.endMs) && w.endMs > w.startMs)
    .map((w) => ({
      ...w,
      startMs: Math.round(w.startMs),
      endMs: Math.round(w.endMs),
    }));
  if (validWindows.length === 0) return [];

  const baseMax = options?.maxWindowMs && options.maxWindowMs > 0
    ? Math.round(options.maxWindowMs)
    : AUTO_BROLL_MAX_WINDOW_MS;
  const multiplier = options?.cadenceMultiplier && options.cadenceMultiplier > 1
    ? options.cadenceMultiplier
    : 1;
  const maxMs = multiplier > 1
    ? Math.min(10_000, Math.round(baseMax * multiplier))
    : baseMax;
  const baseMin = options?.minWindowMs && options.minWindowMs > 0
    ? Math.round(options.minWindowMs)
    : AUTO_BROLL_MIN_WINDOW_MS;
  const minMs = Math.min(baseMin, maxMs);
  const snapToleranceMs = options?.snapToleranceMs !== undefined && Number.isFinite(options.snapToleranceMs)
    ? Math.max(0, Math.round(options.snapToleranceMs))
    : FILL_YOURSELF_SNAP_TOLERANCE_MS;

  const filteredCaptions = validFillYourselfCaptions(captions);
  const boundaryCandidates = filteredCaptions.flatMap((c) => [Math.round(c.startMs), Math.round(c.endMs)]);

  // Ensure exact contiguous whole-ms spans from timelineStart to timelineEnd.
  const timelineStart = validWindows[0]!.startMs;
  const timelineEnd = validWindows.reduce((latest, w) => Math.max(latest, w.endMs), timelineStart);
  const totalSpan = timelineEnd - timelineStart;
  if (totalSpan <= 0) return [];

  const toWindows = (spans: Array<{ startMs: number; endMs: number }>): BrollWindow[] =>
    spans.map((span) => ({
      startMs: span.startMs,
      endMs: span.endMs,
      ...windowCaptionFieldsForSpan(filteredCaptions, validWindows, span.startMs, span.endMs),
    }));

  // Total clip shorter than 2 * minMs cannot be split into >= 2 pieces >= minMs.
  if (totalSpan <= maxMs || totalSpan < minMs * 2) {
    return toWindows([{ startMs: timelineStart, endMs: timelineEnd }]);
  }

  let spans: Array<{ startMs: number; endMs: number }> = [];
  let cursor = timelineStart;
  for (let idx = 0; idx < validWindows.length; idx += 1) {
    const win = validWindows[idx]!;
    const endMs = idx === validWindows.length - 1
      ? timelineEnd
      : Math.max(cursor + 1, Math.min(timelineEnd, win.endMs));
    if (endMs > cursor) {
      spans.push({ startMs: cursor, endMs });
      cursor = endMs;
    }
  }
  if (spans.length === 0) {
    return toWindows([{ startMs: timelineStart, endMs: timelineEnd }]);
  }
  spans[spans.length - 1]!.endMs = timelineEnd;

  const splitRange = (startMs: number, endMs: number): Array<{ startMs: number; endMs: number }> => {
    const span = endMs - startMs;
    if (span <= maxMs || span < minMs * 2) {
      return [{ startMs, endMs }];
    }
    const pieceCount = chooseBalancedBrollSplitCount(span, minMs, maxMs);
    const boundaries = splitBalancedWindowBoundaries(
      startMs,
      endMs,
      pieceCount,
      boundaryCandidates,
      minMs,
      maxMs,
      snapToleranceMs,
    );
    const out: Array<{ startMs: number; endMs: number }> = [];
    for (let p = 0; p < boundaries.length - 1; p += 1) {
      out.push({ startMs: boundaries[p]!, endMs: boundaries[p + 1]! });
    }
    return out;
  };

  // Pass 1: Eliminate every short window (< minMs) by merging into a neighbor when <= maxMs,
  // or rebalancing the combined pair/group evenly into [minMs, maxMs].
  let guard = 0;
  const maxPasses = spans.length * 4 + 16;
  while (spans.length > 1 && guard < maxPasses) {
    guard += 1;
    const shortIdx = spans.findIndex((s) => s.endMs - s.startMs < minMs);
    if (shortIdx === -1) break;

    const curr = spans[shortIdx]!;
    const currDur = curr.endMs - curr.startMs;
    const hasLeft = shortIdx > 0;
    const hasRight = shortIdx < spans.length - 1;
    const leftDur = hasLeft ? spans[shortIdx - 1]!.endMs - spans[shortIdx - 1]!.startMs : Infinity;
    const rightDur = hasRight ? spans[shortIdx + 1]!.endMs - spans[shortIdx + 1]!.startMs : Infinity;

    const canMergeLeft = hasLeft && leftDur + currDur <= maxMs;
    const canMergeRight = hasRight && currDur + rightDur <= maxMs;
    if (canMergeLeft || canMergeRight) {
      const mergeWithLeft = canMergeLeft && (!canMergeRight || leftDur <= rightDur);
      if (mergeWithLeft) {
        spans[shortIdx - 1] = { startMs: spans[shortIdx - 1]!.startMs, endMs: curr.endMs };
        spans.splice(shortIdx, 1);
      } else {
        spans[shortIdx + 1] = { startMs: curr.startMs, endMs: spans[shortIdx + 1]!.endMs };
        spans.splice(shortIdx, 1);
      }
      continue;
    }

    // Cannot simply merge <= maxMs — expand around shortIdx until combined span is
    // either <= maxMs or >= 2 * minMs (always reachable since totalSpan >= 2 * minMs).
    let lo = shortIdx;
    let hi = shortIdx;
    while (lo > 0 || hi < spans.length - 1) {
      const preferLeft = lo > 0 && (
        hi === spans.length - 1
        || (spans[lo - 1]!.endMs - spans[lo - 1]!.startMs) <= (spans[hi + 1]!.endMs - spans[hi + 1]!.startMs)
      );
      if (preferLeft) lo -= 1;
      else hi += 1;
      const combined = spans[hi]!.endMs - spans[lo]!.startMs;
      if (combined <= maxMs || combined >= minMs * 2) break;
    }
    const replacement = splitRange(spans[lo]!.startMs, spans[hi]!.endMs);
    spans.splice(lo, hi - lo + 1, ...replacement);
  }

  // Pass 2: Eliminate every over-long window (> maxMs).
  let i = 0;
  let splitGuard = 0;
  const maxSplitGuard = spans.length * 4 + 32;
  while (i < spans.length && splitGuard < maxSplitGuard) {
    splitGuard += 1;
    const curr = spans[i]!;
    const dur = curr.endMs - curr.startMs;
    if (dur <= maxMs) {
      i += 1;
      continue;
    }
    if (dur >= minMs * 2) {
      const replacement = splitRange(curr.startMs, curr.endMs);
      spans.splice(i, 1, ...replacement);
      i += replacement.length;
      continue;
    }
    // dur is in (maxMs, 2 * minMs), e.g. 4.6s–4.99s: combine with adjacent neighbor
    // (combined is guaranteed >= 4.5s + 2.5s = 7.0s >= 2 * minMs) and split evenly.
    if (spans.length === 1) {
      i += 1;
      continue;
    }
    const hasLeft = i > 0;
    const hasRight = i < spans.length - 1;
    const leftDur = hasLeft ? spans[i - 1]!.endMs - spans[i - 1]!.startMs : Infinity;
    const rightDur = hasRight ? spans[i + 1]!.endMs - spans[i + 1]!.startMs : Infinity;
    const useLeft = hasLeft && (!hasRight || leftDur <= rightDur);
    const lo = useLeft ? i - 1 : i;
    const hi = useLeft ? i : i + 1;
    const replacement = splitRange(spans[lo]!.startMs, spans[hi]!.endMs);
    spans.splice(lo, hi - lo + 1, ...replacement);
    i = lo + replacement.length;
  }

  return toWindows(spans);
}

/**
 * HERO-156: Build caption-aligned automatic B-roll windows directly targeting the
 * `[minWindowMs, maxWindowMs]` pacing window (`2.5–4.5s/shot`), stopping on a caption
 * boundary BEFORE overshooting `maxWindowMs` whenever the accumulated window already meets
 * `minWindowMs`, then finalizing with `rebalanceAutoBrollWindows` to eliminate any short
 * tails/orphans or single long captions/pauses.
 */
export function buildPacedAutoBrollWindows(
  captions: BrollWindowCaption[],
  cadenceSec: number,
  audioEndMs?: number,
  options?: {
    minWindowMs?: number;
    maxWindowMs?: number;
    cadenceMultiplier?: number;
    snapToleranceMs?: number;
  },
): BrollWindow[] {
  const caps = validFillYourselfCaptions(captions);
  if (caps.length === 0) return [];

  const baseCadenceSec = cadenceSec > 0 ? cadenceSec : 4;
  const multiplier = options?.cadenceMultiplier;
  const effectiveCadenceSec = multiplier && multiplier > 0
    ? Math.min(10, Math.max(2, baseCadenceSec * multiplier))
    : baseCadenceSec;
  const baseMax = options?.maxWindowMs && options.maxWindowMs > 0
    ? Math.round(options.maxWindowMs)
    : AUTO_BROLL_MAX_WINDOW_MS;
  const slowScale = multiplier && multiplier > 1 ? multiplier : 1;
  const maxMs = slowScale > 1 ? Math.min(10_000, Math.round(baseMax * slowScale)) : baseMax;
  const baseMin = options?.minWindowMs && options.minWindowMs > 0
    ? Math.round(options.minWindowMs)
    : AUTO_BROLL_MIN_WINDOW_MS;
  const minMs = Math.min(baseMin, maxMs);
  const targetMs = Math.min(maxMs, Math.max(minMs, Math.round(effectiveCadenceSec * 1000)));

  const windows: BrollWindow[] = [];
  let i = 0;
  while (i < caps.length) {
    const start = i === 0 ? 0 : caps[i]!.startMs;
    let j = i;
    while (j < caps.length - 1) {
      const currentSpan = caps[j]!.endMs - start;
      if (currentSpan >= targetMs) break;
      const nextSpan = caps[j + 1]!.endMs - start;
      // Avoid overshooting maxMs when we already reached minMs: close cleanly on the
      // caption boundary rather than forcing a mid-caption split later.
      if (currentSpan >= minMs && nextSpan > maxMs) break;
      j += 1;
    }
    windows.push({
      startMs: caps[i]!.startMs,
      endMs: caps[j]!.endMs,
      captionStartIdx: i,
      captionEndIdx: j,
      text: joinCaptionText(caps.slice(i, j + 1)),
    });
    i = j + 1;
  }

  let cursor = 0;
  for (let index = 0; index < windows.length; index += 1) {
    const win = windows[index]!;
    win.startMs = cursor;
    if (index < windows.length - 1) {
      win.endMs = Math.max(win.endMs, windows[index + 1]!.startMs);
    } else if (Number.isFinite(audioEndMs) && (audioEndMs ?? 0) > 0) {
      win.endMs = Math.max(win.endMs, audioEndMs as number);
    }
    cursor = win.endMs;
  }

  return rebalanceAutoBrollWindows(windows, caps, {
    minWindowMs: minMs,
    maxWindowMs: maxMs,
    cadenceMultiplier: slowScale,
    snapToleranceMs: options?.snapToleranceMs,
  });
}

/**
 * HERO-126 / HERO-67 / HERO-156: cap automatic free Stock / AutoMix B-roll windows.
 *
 * - When `options.enforcePacingWindow === true` (or `options.minWindowMs` is supplied),
 *   enforces the strict HERO-156 pacing band (`2.5–4.5s/shot`, scaled by slow Style Pack
 *   `cadenceMultiplier > 1`) via `rebalanceAutoBrollWindows`, eliminating both `<2.5s` short
 *   tails/orphans and `>4.5s` over-long holds.
 * - Legacy callers without `enforcePacingWindow` / `minWindowMs` preserve the HERO-126
 *   `5,500ms` hysteresis split threshold into `<= 4,500ms` pieces.
 */
export function capAutoBrollWindows(
  windows: BrollWindow[],
  captions: BrollWindowCaption[],
  options?: {
    minWindowMs?: number;
    maxWindowMs?: number;
    splitThresholdMs?: number;
    cadenceMultiplier?: number;
    enforcePacingWindow?: boolean;
  },
): BrollWindow[] {
  if (!Array.isArray(windows) || windows.length === 0) return windows ?? [];
  if (options?.enforcePacingWindow || (options?.minWindowMs && options.minWindowMs > 0)) {
    return rebalanceAutoBrollWindows(windows, captions, {
      minWindowMs: options.minWindowMs ?? AUTO_BROLL_MIN_WINDOW_MS,
      maxWindowMs: options.maxWindowMs ?? AUTO_BROLL_MAX_WINDOW_MS,
      cadenceMultiplier: options.cadenceMultiplier,
    });
  }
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
  const effectiveThreshold = Math.max(effectiveMax, baseThreshold);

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
  /** Optional pacing bounds (ms) from Style Pack cadence (defaults to 2500–4500ms). */
  minWindowMs?: number;
  maxWindowMs?: number;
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
  // HERO-214: Fail closed when multi-window narrative alignment would compress average
  // beat duration below 1s (e.g. 8 beats on a 2.4s clip -> 0.07s–0.73s strobe flashes),
  // letting the caller fall back to standard cadence B-roll instead of burning AI/stock slots.
  if (narrativeWindows.length >= 2 && audioEndMs < narrativeWindows.length * 1_000) return null;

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

  // HERO-161 / HERO-197: Keep narrative-aligned windows inside the shot-pacing band
  // (default 2.5–4.5s) in integer 30fps frames so neither sub-floor flashes (2.37s) nor
  // over-long holds (4.6–5.7s) nor 1-frame rounding drift leak into auto-mix renders, while
  // preserving window count, order, and exact [0, audioEndMs] coverage.
  const windowCount = narrativeWindows.length;
  const requestedMinMs =
    typeof input.minWindowMs === "number" && Number.isFinite(input.minWindowMs) && input.minWindowMs > 0
      ? Math.round(input.minWindowMs)
      : AUTO_BROLL_MIN_WINDOW_MS;
  const requestedMaxMs =
    typeof input.maxWindowMs === "number" && Number.isFinite(input.maxWindowMs) && input.maxWindowMs > 0
      ? Math.max(requestedMinMs, Math.round(input.maxWindowMs))
      : Math.max(requestedMinMs, AUTO_BROLL_MAX_WINDOW_MS);
  const fps = 30;
  const totalFrames = Math.round((audioEndMs * fps) / 1_000);
  const effectiveMinMs = windowCount >= 2
    ? Math.min(requestedMinMs, Math.floor(audioEndMs / windowCount))
    : 0;
  if (effectiveMinMs >= 500 && totalFrames >= windowCount) {
    const baseMinFrames = Math.max(
      1,
      Math.min(Math.ceil((requestedMinMs * fps) / 1_000), Math.floor(totalFrames / windowCount)),
    );
    const baseMaxFrames = Math.max(baseMinFrames, Math.floor((requestedMaxMs * fps) / 1_000));
    const roundedEndMs = (totalFrames * 1_000) / fps;
    const minFramesFor = (idx: number) =>
      idx === windowCount - 1 && roundedEndMs > audioEndMs && baseMinFrames < baseMaxFrames
        ? baseMinFrames + 1
        : baseMinFrames;
    const maxFramesFor = (idx: number) =>
      idx === windowCount - 1 && roundedEndMs < audioEndMs && baseMaxFrames > baseMinFrames
        ? baseMaxFrames - 1
        : baseMaxFrames;

    const boundaryFrames = boundaryTimes.map((ms, idx) => {
      if (idx === 0) return 0;
      if (idx === windowCount) return totalFrames;
      return Math.round((ms * fps) / 1_000);
    });
    // Ensure strictly increasing frame boundaries before rebalancing.
    for (let b = 1; b < windowCount; b += 1) {
      const minB = boundaryFrames[b - 1] + 1;
      const maxB = totalFrames - (windowCount - b);
      boundaryFrames[b] = Math.max(minB, Math.min(maxB, boundaryFrames[b]));
    }

    const winFrames = (idx: number) => boundaryFrames[idx + 1] - boundaryFrames[idx];

    // Pass 1 (floor): lift windows below minFrames by borrowing surplus from nearest neighbors.
    for (let idx = 0; idx < windowCount; idx += 1) {
      let need = minFramesFor(idx) - winFrames(idx);
      if (need <= 0) continue;

      for (let donor = idx + 1; donor < windowCount && need > 0; donor += 1) {
        const surplus = winFrames(donor) - minFramesFor(donor);
        if (surplus <= 0) continue;
        const take = Math.min(need, surplus);
        for (let b = idx + 1; b <= donor; b += 1) boundaryFrames[b] += take;
        need -= take;
      }

      for (let donor = idx - 1; donor >= 0 && need > 0; donor -= 1) {
        const surplus = winFrames(donor) - minFramesFor(donor);
        if (surplus <= 0) continue;
        const take = Math.min(need, surplus);
        for (let b = donor + 1; b <= idx; b += 1) boundaryFrames[b] -= take;
        need -= take;
      }
    }

    // Pass 2 (ceiling): trim windows above maxFrames into nearest neighbors with headroom.
    for (let idx = 0; idx < windowCount; idx += 1) {
      let excess = winFrames(idx) - maxFramesFor(idx);
      if (excess <= 0) continue;

      for (let donor = idx + 1; donor < windowCount && excess > 0; donor += 1) {
        const headroom = maxFramesFor(donor) - winFrames(donor);
        if (headroom <= 0) continue;
        const give = Math.min(excess, headroom);
        for (let b = idx + 1; b <= donor; b += 1) boundaryFrames[b] -= give;
        excess -= give;
      }

      for (let donor = idx - 1; donor >= 0 && excess > 0; donor -= 1) {
        const headroom = maxFramesFor(donor) - winFrames(donor);
        if (headroom <= 0) continue;
        const give = Math.min(excess, headroom);
        for (let b = donor + 1; b <= idx; b += 1) boundaryFrames[b] += give;
        excess -= give;
      }
    }

    for (let b = 1; b < windowCount; b += 1) {
      boundaryTimes[b] = Math.max(
        boundaryTimes[b - 1] + 1,
        Math.min(audioEndMs - (windowCount - b), Math.round((boundaryFrames[b] * 1_000) / fps)),
      );
    }
  }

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

    const prevKey = emittedPrev && emittedPrev.src ? canonicalStockMediaKey({ url: emittedPrev.src }) : "";
    const nextSeg = i + 1 < segments.length ? segments[i + 1] : undefined;
    const nextKey = nextSeg && nextSeg.src ? canonicalStockMediaKey({ url: nextSeg.src }) : "";
    const futureClaimedKeys = new Set<string>();
    for (let j = i + 1; j < segments.length; j += 1) {
      const futureSrc = (segments[j]?.src ?? "").trim();
      if (!futureSrc) continue;
      const fKey = canonicalStockMediaKey({ url: futureSrc });
      if (fKey) futureClaimedKeys.add(fKey);
    }

    // 1. Swap to an unused stockVideos item whose playable duration covers `windowDur`.
    //    Prefer truly spare items not claimed by later windows before borrowing one.
    const findUnusedCandidate = (
      minSpareSec: number,
      avoidFutureClaimed: boolean,
    ): DedupeStockPoolItem | undefined =>
      usablePool.find((sv) => {
        const candSrc = (sv.localUrl ?? sv.videoUrl ?? "").trim();
        const candKey = canonicalStockMediaKey({ url: candSrc });
        if (!candKey || seenKeys.has(candKey)) return false;
        if (candKey === prevKey) return false;
        if (avoidFutureClaimed && futureClaimedKeys.has(candKey)) return false;
        const candDur = sv.duration > 0 ? sv.duration : 10;
        return candDur - minSpareSec >= windowDur - 1e-6;
      });

    const replacement =
      findUnusedCandidate(1.0, true)
      ?? findUnusedCandidate(guardSec, true)
      ?? findUnusedCandidate(1.0, false)
      ?? findUnusedCandidate(guardSec, false);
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

    // 2. Zero unused stockVideos remain.
    //    2a. If this duplicate is ADJACENT to the emitted previous shot (prevKey === key),
    //        swap to a non-adjacent playable clip from `usablePool` (with a fresh clipOffset
    //        when possible) so adjacent shots never repeat the same asset.
    if (usablePool.length > 0) {
      if (prevKey && prevKey === key) {
        const nonAdjacent =
          usablePool.find((sv) => {
            const candSrc = (sv.localUrl ?? sv.videoUrl ?? "").trim();
            const candKey = canonicalStockMediaKey({ url: candSrc });
            if (!candKey || candKey === prevKey || candKey === nextKey) return false;
            const candDur = sv.duration > 0 ? sv.duration : 10;
            return candDur - guardSec >= windowDur - 1e-6;
          })
          ?? usablePool.find((sv) => {
            const candSrc = (sv.localUrl ?? sv.videoUrl ?? "").trim();
            const candKey = canonicalStockMediaKey({ url: candSrc });
            if (!candKey || candKey === prevKey) return false;
            const candDur = sv.duration > 0 ? sv.duration : 10;
            return candDur - guardSec >= windowDur - 1e-6;
          });
        if (nonAdjacent) {
          const candSrc = (nonAdjacent.localUrl ?? nonAdjacent.videoUrl).trim();
          const candKey = canonicalStockMediaKey({ url: candSrc });
          const candDur = nonAdjacent.duration > 0 ? nonAdjacent.duration : 10;
          const candProvider = nonAdjacent.assetMeta?.provider ?? nonAdjacent.provider;
          const priorUsedEnd = usedEndByKey.get(candKey) ?? windowDur;
          const canOffset = candDur >= priorUsedEnd + windowDur + 1;
          const nextOffset = canOffset ? Number(priorUsedEnd.toFixed(3)) : 0;
          usedEndByKey.set(candKey, nextOffset + windowDur);
          out.push({
            ...seg,
            src: candSrc,
            clipOffset: nextOffset,
            clipDuration: candDur,
            keyword: nonAdjacent.keyword,
            ...(nonAdjacent.title !== undefined ? { title: nonAdjacent.title } : {}),
            ...(nonAdjacent.query !== undefined ? { query: nonAdjacent.query } : {}),
            ...(candProvider !== undefined ? { provider: candProvider } : {}),
            ...(nonAdjacent.contentProfile !== undefined ? { contentProfile: nonAdjacent.contentProfile } : {}),
            selectionReason: nonAdjacent.selectionReason
              ? `${nonAdjacent.selectionReason}:dedupe-anti-adjacent`
              : "dedupe-anti-adjacent",
            ...(nonAdjacent.relevanceScore !== undefined ? { relevanceScore: nonAdjacent.relevanceScore } : {}),
          });
          continue;
        }
      }

      // 2b. Assign a distinct non-overlapping clipOffset slice when the source clip is long enough.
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

      // 2c. HERO-161: When the repeated clip itself is too short for a non-overlapping slice,
      //     pick a non-adjacent longer clip from `usablePool` that still has an unplayed slice.
      const findPoolOffsetCandidate = (avoidNext: boolean): {
        item: DedupeStockPoolItem;
        candSrc: string;
        candKey: string;
        candDur: number;
        offset: number;
      } | undefined => {
        for (const sv of usablePool) {
          const candSrc = (sv.localUrl ?? sv.videoUrl ?? "").trim();
          const candKey = canonicalStockMediaKey({ url: candSrc });
          if (!candKey || candKey === key || candKey === prevKey) continue;
          if (avoidNext && nextKey && candKey === nextKey) continue;
          const candDur = sv.duration > 0 ? sv.duration : 10;
          const candPriorUsedEnd = usedEndByKey.get(candKey) ?? windowDur;
          const candOffset = Math.max(candPriorUsedEnd, windowDur);
          if (candDur >= windowDur * 2 + 1 && candDur >= candOffset + windowDur + 1) {
            return {
              item: sv,
              candSrc,
              candKey,
              candDur,
              offset: Number(candOffset.toFixed(3)),
            };
          }
        }
        return undefined;
      };
      const poolOffsetSwap = findPoolOffsetCandidate(true) ?? findPoolOffsetCandidate(false);
      if (poolOffsetSwap) {
        const candProvider = poolOffsetSwap.item.assetMeta?.provider ?? poolOffsetSwap.item.provider;
        seenKeys.add(poolOffsetSwap.candKey);
        usedEndByKey.set(poolOffsetSwap.candKey, poolOffsetSwap.offset + windowDur);
        out.push({
          ...seg,
          src: poolOffsetSwap.candSrc,
          clipOffset: poolOffsetSwap.offset,
          clipDuration: poolOffsetSwap.candDur,
          keyword: poolOffsetSwap.item.keyword,
          ...(poolOffsetSwap.item.title !== undefined ? { title: poolOffsetSwap.item.title } : {}),
          ...(poolOffsetSwap.item.query !== undefined ? { query: poolOffsetSwap.item.query } : {}),
          ...(candProvider !== undefined ? { provider: candProvider } : {}),
          ...(poolOffsetSwap.item.contentProfile !== undefined ? { contentProfile: poolOffsetSwap.item.contentProfile } : {}),
          selectionReason: poolOffsetSwap.item.selectionReason
            ? `${poolOffsetSwap.item.selectionReason}:dedupe-pool-offset`
            : "dedupe-pool-offset",
          ...(poolOffsetSwap.item.relevanceScore !== undefined ? { relevanceScore: poolOffsetSwap.item.relevanceScore } : {}),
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
