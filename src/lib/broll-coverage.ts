import type { BrollVideo } from "../remotion/types";
import { brollWindowStyle } from "./broll-window-style";
import { isMotionBrollUri } from "./motion-broll-catalog";

export const BROLL_SEQUENCE_GUARD_FRAMES = 10;
export const BROLL_PROBE_SAFETY_MARGIN_SEC = 0.5;
export const BROLL_MIN_REPAIR_HOLD_SEC = 1;
export const BROLL_PACING_MIN_SEC = 2.5;
export const BROLL_PACING_MAX_SEC = 4.5;
export const BROLL_SUPPORTED_FPS = [24, 30, 50, 60] as const;
export const MAX_BROLL_DURATION_SEC = 600;
export const MAX_BROLL_SEGMENTS = MAX_BROLL_DURATION_SEC * 60;

export type BrollCoverageAsset = BrollVideo & {
  sourceIndex?: number;
  /** Original end in seconds of a split or extended picture that repeats its own footage. */
  loopWindowEnd?: number;
  /** Resume this picture at its previous start after a leading deletion. */
  resumeAt?: number;
};
export type BrollCoverageWindow = { startMs: number; endMs: number };
export type BrollPacingWindowOptions = {
  /** Minimum target shot duration in seconds (default 2.5). */
  minSec?: number;
  /** Maximum target shot duration in seconds (default 4.5). */
  maxSec?: number;
};
export type BrollCoverageOptions = {
  /** HERO-156: Enforce target shot pacing (`2.5–4.5s/shot`) on non-protected B-roll spans
   *  and gap repairs while preserving presenter cutaways, MotionBrollScene beats, and user edits. */
  pacingWindow?: BrollPacingWindowOptions | false;
};

export type BrollCoverageMetrics = {
  requestedSpanCount: number;
  availableAssetCount: number;
  outputSegmentCount: number;
  repairedSegmentCount: number;
  gapCount: number;
  coveredSec: number;
  effectiveEndSec: number;
  uncoveredTailSec: number;
  coverageRatio: number;
};

export type BrollCoverageResult = {
  segments: BrollCoverageAsset[];
  metrics: BrollCoverageMetrics;
  complete: boolean;
};

export type ProbedBrollAsset = {
  asset: BrollCoverageAsset;
  actualDurationSec: number | null;
  probeRequired: boolean;
};

export type ProbedBrollCoverageResult = BrollCoverageResult & {
  droppedAssetCount: number;
  probedAssetCount: number;
};

export type BrollRenderCoverageTelemetry = {
  requestedWindowCount: number;
  availableAssetCount: number;
  distinctAssetCount: number;
  coverageSegmentCount: number;
  coverageGapCount: number;
  coverageRepairCount: number;
  coverageRatio: number;
  uncoveredTailSec: number;
  coverageRejected: boolean;
};

export class BrollCoverageError extends Error {
  readonly code = "broll_coverage_incomplete";

  constructor(
    message: string,
    readonly metrics: BrollCoverageMetrics,
    readonly telemetry?: BrollRenderCoverageTelemetry,
  ) {
    super(message);
    this.name = "BrollCoverageError";
  }
}

type TargetSpan = {
  start: number;
  end: number;
  preferred?: BrollCoverageAsset;
};

const DEFAULT_CLIP_DURATION_SEC = 10;
const EPSILON_SEC = 1e-6;

export function isSupportedBrollFps(fps: number): boolean {
  return BROLL_SUPPORTED_FPS.includes(fps as (typeof BROLL_SUPPORTED_FPS)[number]);
}

function timelineSegmentCapacity(durationSec: number, fps: number): number {
  if (
    !Number.isFinite(durationSec) ||
    durationSec <= 0 ||
    durationSec > MAX_BROLL_DURATION_SEC ||
    !isSupportedBrollFps(fps)
  ) {
    return 0;
  }
  return Math.min(MAX_BROLL_SEGMENTS, Math.ceil(durationSec * fps));
}

export function selectRepresentativeItems<T>(items: T[], limit: number): T[] {
  const count = Math.max(0, Math.min(items.length, Math.floor(limit)));
  if (count === 0) return [];
  if (count === items.length) return [...items];

  return Array.from(
    { length: count },
    (_, index) => items[Math.floor(((index + 0.5) * items.length) / count)],
  );
}

function finiteOr(value: number | undefined, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function sourceDuration(asset: BrollCoverageAsset): number {
  return finiteOr(asset.clipDuration, DEFAULT_CLIP_DURATION_SEC);
}

function playableDuration(
  asset: BrollCoverageAsset,
  offset: number,
  guardSec: number,
): number {
  // A timeline-aligned presenter is the authoritative source recording, so it
  // may play through its final frame. The sequence guard exists for reusable
  // B-roll clips whose probe/loop boundary needs spare frames.
  return sourceDuration(asset) - offset - (asset.timelineAligned === true ? 0 : guardSec);
}

function normalizePool(
  pool: BrollCoverageAsset[],
  guardSec: number,
  minPlayableSec: number,
): BrollCoverageAsset[] {
  return pool.filter((asset) => {
    if (!asset?.src) return false;
    return playableDuration(asset, 0, guardSec) >= minPlayableSec - EPSILON_SEC;
  });
}

function invalidCoverageResult(
  requestedSpanCount: number,
  availableAssetCount: number,
  durationSec: number,
): BrollCoverageResult {
  const uncoveredTailSec = Number.isFinite(durationSec) && durationSec > 0 ? durationSec : 0;
  return {
    segments: [],
    metrics: {
      requestedSpanCount,
      availableAssetCount,
      outputSegmentCount: 0,
      repairedSegmentCount: 0,
      gapCount: uncoveredTailSec > 0 ? 1 : 0,
      coveredSec: 0,
      effectiveEndSec: 0,
      uncoveredTailSec,
      coverageRatio: 0,
    },
    complete: false,
  };
}

/**
 * HERO-156: Returns `true` for intentional non-standard segments that AutoMix/Stock
 * shot-pacing must NEVER split, merge, or re-time:
 * - `timelineAligned` presenter / talking-head cutaways
 * - hidden fill-yourself placeholders (`brollEnabled === false`)
 * - intentional `MotionBrollScene` beats (`provider === "motion"`, `motion://`, `motionTemplate`)
 * - explicit uploaded stills/clips (`stillImage`, `provider === "upload"`, `broll-upload-`)
 * - paid Hero AI image beats (`provider === "kie-ai" | "runpod"`)
 * - Story Director real-moment clips (`keepClipAudio`, non-1 `playbackRate`, `freezeAtEndFrames`)
 */
export function isProtectedBrollSegment(asset: BrollCoverageAsset | undefined): boolean {
  if (!asset) return false;
  if (asset.timelineAligned === true) return true;
  if (asset.brollEnabled === false) return true;
  if (asset.stillImage === true || asset.movement) return true;
  if (
    asset.provider === "motion"
    || (typeof asset.src === "string" && isMotionBrollUri(asset.src))
    || Boolean(asset.motionTemplate)
  ) {
    return true;
  }
  if (asset.provider === "upload" || asset.provider === "kie-ai" || asset.provider === "runpod") {
    return true;
  }
  if (
    asset.keepClipAudio === true
    || (typeof asset.playbackRate === "number" && Number.isFinite(asset.playbackRate) && asset.playbackRate !== 1)
    || (typeof asset.freezeAtEndFrames === "number" && Number.isFinite(asset.freezeAtEndFrames) && asset.freezeAtEndFrames > 0)
  ) {
    return true;
  }
  if (typeof asset.src === "string" && asset.src.includes("broll-upload-")) {
    return true;
  }
  return false;
}

type ResolvedPacingWindow = { minSec: number; maxSec: number };

function resolvePacingWindow(
  raw: BrollPacingWindowOptions | false | undefined,
): ResolvedPacingWindow | null {
  if (!raw) return null;
  const maxSec = typeof raw.maxSec === "number" && Number.isFinite(raw.maxSec) && raw.maxSec > 0
    ? raw.maxSec
    : BROLL_PACING_MAX_SEC;
  const minSec = typeof raw.minSec === "number" && Number.isFinite(raw.minSec) && raw.minSec > 0
    ? Math.min(raw.minSec, maxSec)
    : Math.min(BROLL_PACING_MIN_SEC, maxSec);
  return { minSec, maxSec };
}

function chooseBalancedFrameSplitCount(
  spanFrames: number,
  minFrames: number,
  maxFrames: number,
): number {
  if (spanFrames <= maxFrames) return 1;
  const minPieces = Math.max(2, Math.ceil(spanFrames / maxFrames));
  const maxPieces = Math.max(minPieces, Math.floor(spanFrames / minFrames));
  let bestK = minPieces;
  let bestMargin = -Infinity;
  for (let k = minPieces; k <= maxPieces; k += 1) {
    const piece = spanFrames / k;
    const margin = Math.min(piece - minFrames, maxFrames - piece);
    if (margin > bestMargin + 1e-6 || (Math.abs(margin - bestMargin) <= 1e-6 && k > bestK)) {
      bestMargin = margin;
      bestK = k;
    }
  }
  return bestK;
}

/**
 * HERO-156: Rebalance contiguous runs of standard (non-protected) coverage targets
 * into `[minSec, maxSec]` (`2.5–4.5s`) using exact integer frames so frame rounding never
 * pushes a shot out of range. Fixed anchors (`isProtectedBrollSegment(target.preferred)`)
 * are preserved untouched.
 */
function rebalanceTargetsForPacing(
  targets: TargetSpan[],
  fps: number,
  pacing: ResolvedPacingWindow,
  standardPool: BrollCoverageAsset[],
): TargetSpan[] {
  if (targets.length === 0) return targets;
  const minFrames = Math.max(1, Math.ceil(pacing.minSec * fps - EPSILON_SEC));
  const maxFrames = Math.max(minFrames, Math.floor(pacing.maxSec * fps + EPSILON_SEC));

  // A reusable clip needs the sequence guard even if the file is nominally
  // as long as its window. Two distinct playable sources allow alternating cuts.
  const playableFrames = new Map<string, number>();
  for (const asset of standardPool) {
    const frames = Math.floor(playableDuration(asset, 0, BROLL_SEQUENCE_GUARD_FRAMES / fps) * fps + EPSILON_SEC);
    playableFrames.set(asset.src, Math.max(playableFrames.get(asset.src) ?? 0, frames));
  }
  const [longest = 0, second = 0] = [...playableFrames.values()].sort((a, b) => b - a);

  type FrameTarget = { startF: number; endF: number; preferred?: BrollCoverageAsset };

  const splitFrameRange = (
    startF: number,
    endF: number,
    preferredPool: Array<BrollCoverageAsset | undefined>,
    limit = maxFrames,
  ): FrameTarget[] => {
    const spanF = endF - startF;
    if (spanF <= limit || spanF < minFrames * 2) {
      const primary = preferredPool.find((p): p is BrollCoverageAsset => Boolean(p));
      return [{ startF, endF, preferred: primary }];
    }
    const pieceCount = chooseBalancedFrameSplitCount(spanF, minFrames, limit);
    const distinctPreferred: BrollCoverageAsset[] = [];
    const seenSrc = new Set<string>();
    for (const p of preferredPool) {
      if (p?.src && !seenSrc.has(p.src)) {
        seenSrc.add(p.src);
        distinctPreferred.push(p);
      }
    }
    const basePiece = Math.floor(spanF / pieceCount);
    const remainder = spanF - basePiece * pieceCount;
    const pieces: FrameTarget[] = [];
    let cursorF = startF;
    for (let idx = 0; idx < pieceCount; idx += 1) {
      const durF = basePiece + (idx < remainder ? 1 : 0);
      const nextF = idx === pieceCount - 1 ? endF : cursorF + durF;
      pieces.push({
        startF: cursorF,
        endF: nextF,
        preferred: distinctPreferred[idx],
      });
      cursorF = nextF;
    }
    return pieces;
  };

  const out: TargetSpan[] = [];
  let idx = 0;
  while (idx < targets.length) {
    const current = targets[idx]!;
    if (isProtectedBrollSegment(current.preferred)) {
      // HERO-214: Auto Mix synthesized `smart_viral_motion_beat` slots stay protected against
      // replacement, but on long clips (e.g. 60-window cap on a 6-minute clip -> 9.8s window)
      // holding one kinetic beat past `pacing.maxSec` causes `broll_pacing_out_of_range`.
      // Split excess tail back to standard stock/photo slots while keeping the motion beat
      // at the window start within `[minSec, maxSec]`. User/scripted motion beats stay untouched.
      const isAutoMixMotionBeat =
        current.preferred?.provider === "motion"
        && current.preferred?.selectionReason === "smart_viral_motion_beat";
      const curStartF = Math.round(current.start * fps);
      const curEndF = Math.round(current.end * fps);
      const curSpanF = curEndF - curStartF;
      if (isAutoMixMotionBeat && standardPool.length > 0 && curSpanF > maxFrames && curSpanF >= minFrames * 2) {
        const pieces = splitFrameRange(curStartF, curEndF, [current.preferred], maxFrames);
        for (let pIdx = 0; pIdx < pieces.length; pIdx += 1) {
          const piece = pieces[pIdx]!;
          out.push({
            start: pIdx === 0 ? current.start : piece.startF / fps,
            end: pIdx === pieces.length - 1 ? current.end : piece.endF / fps,
            preferred: piece.preferred,
          });
        }
      } else {
        out.push(current);
      }
      idx += 1;
      continue;
    }

    // Collect contiguous run of non-protected targets.
    const runStartIdx = idx;
    while (idx < targets.length && !isProtectedBrollSegment(targets[idx]!.preferred)) {
      idx += 1;
    }
    const run = targets.slice(runStartIdx, idx);
    const runStartSec = run[0]!.start;
    const runEndSec = run[run.length - 1]!.end;
    const runStartF = Math.round(runStartSec * fps);
    const runEndF = Math.round(runEndSec * fps);
    const totalF = runEndF - runStartF;

    if (totalF <= 0) {
      out.push(...run);
      continue;
    }
    if (totalF <= maxFrames || totalF < minFrames * 2) {
      // Single target covers the entire run — pick the preferred asset with the longest span.
      const bestPreferred = run.reduce<TargetSpan | undefined>((best, cand) => {
        if (!cand.preferred) return best;
        if (!best || (cand.end - cand.start) > (best.end - best.start)) return cand;
        return best;
      }, undefined)?.preferred;
      out.push({ start: runStartSec, end: runEndSec, preferred: bestPreferred });
      continue;
    }

    const spans: FrameTarget[] = [];
    let cursorF = runStartF;
    for (let r = 0; r < run.length; r += 1) {
      const item = run[r]!;
      const endF = r === run.length - 1
        ? runEndF
        : Math.max(cursorF + 1, Math.min(runEndF, Math.round(item.end * fps)));
      if (endF > cursorF) {
        spans.push({ startF: cursorF, endF, preferred: item.preferred });
        cursorF = endF;
      }
    }
    if (spans.length === 0) {
      out.push({ start: runStartSec, end: runEndSec });
      continue;
    }
    spans[spans.length - 1]!.endF = runEndF;

    // Pass 1: Eliminate short targets (< minFrames).
    let guard = 0;
    const maxGuard = spans.length * 4 + 16;
    while (spans.length > 1 && guard < maxGuard) {
      guard += 1;
      const shortIdx = spans.findIndex((s) => s.endF - s.startF < minFrames);
      if (shortIdx === -1) break;

      const curr = spans[shortIdx]!;
      const currF = curr.endF - curr.startF;
      const hasLeft = shortIdx > 0;
      const hasRight = shortIdx < spans.length - 1;
      const leftF = hasLeft ? spans[shortIdx - 1]!.endF - spans[shortIdx - 1]!.startF : Infinity;
      const rightF = hasRight ? spans[shortIdx + 1]!.endF - spans[shortIdx + 1]!.startF : Infinity;

      const canMergeLeft = hasLeft && leftF + currF <= maxFrames;
      const canMergeRight = hasRight && currF + rightF <= maxFrames;
      if (canMergeLeft || canMergeRight) {
        const mergeLeft = canMergeLeft && (!canMergeRight || leftF <= rightF);
        if (mergeLeft) {
          const left = spans[shortIdx - 1]!;
          spans[shortIdx - 1] = {
            startF: left.startF,
            endF: curr.endF,
            preferred: left.preferred ?? curr.preferred,
          };
          spans.splice(shortIdx, 1);
        } else {
          const right = spans[shortIdx + 1]!;
          spans[shortIdx + 1] = {
            startF: curr.startF,
            endF: right.endF,
            preferred: right.preferred ?? curr.preferred,
          };
          spans.splice(shortIdx, 1);
        }
        continue;
      }

      let lo = shortIdx;
      let hi = shortIdx;
      while (lo > 0 || hi < spans.length - 1) {
        const preferLeft = lo > 0 && (
          hi === spans.length - 1
          || (spans[lo - 1]!.endF - spans[lo - 1]!.startF) <= (spans[hi + 1]!.endF - spans[hi + 1]!.startF)
        );
        if (preferLeft) lo -= 1;
        else hi += 1;
        const combinedF = spans[hi]!.endF - spans[lo]!.startF;
        if (combinedF <= maxFrames || combinedF >= minFrames * 2) break;
      }
      const slice = spans.slice(lo, hi + 1);
      const replacement = splitFrameRange(
        slice[0]!.startF,
        slice[slice.length - 1]!.endF,
        slice.map((s) => s.preferred),
      );
      spans.splice(lo, hi - lo + 1, ...replacement);
    }

    // Pass 2: Eliminate over-long targets (> maxFrames).
    let sIdx = 0;
    let splitGuard = 0;
    const maxSplitGuard = spans.length * 4 + 32;
    while (sIdx < spans.length && splitGuard < maxSplitGuard) {
      splitGuard += 1;
      const curr = spans[sIdx]!;
      const durF = curr.endF - curr.startF;
      if (durF <= maxFrames) {
        sIdx += 1;
        continue;
      }
      if (durF >= minFrames * 2) {
        const replacement = splitFrameRange(curr.startF, curr.endF, [curr.preferred]);
        spans.splice(sIdx, 1, ...replacement);
        sIdx += replacement.length;
        continue;
      }
      if (spans.length === 1) {
        sIdx += 1;
        continue;
      }
      const hasLeft = sIdx > 0;
      const hasRight = sIdx < spans.length - 1;
      const leftF = hasLeft ? spans[sIdx - 1]!.endF - spans[sIdx - 1]!.startF : Infinity;
      const rightF = hasRight ? spans[sIdx + 1]!.endF - spans[sIdx + 1]!.startF : Infinity;
      const useLeft = hasLeft && (!hasRight || leftF <= rightF);
      const lo = useLeft ? sIdx - 1 : sIdx;
      const hi = useLeft ? sIdx : sIdx + 1;
      const slice = spans.slice(lo, hi + 1);
      const replacement = splitFrameRange(
        slice[0]!.startF,
        slice[slice.length - 1]!.endF,
        slice.map((s) => s.preferred),
      );
      spans.splice(lo, hi - lo + 1, ...replacement);
      sIdx = lo + replacement.length;
    }

    // A 4s slot split after assignment becomes two 2s flashes. Rebalance
    // only where no source can cover a slot, or two consecutive slots would
    // require the same sole long source. Never cross a protected boundary.
    if (second >= minFrames && second < maxFrames) {
      for (let first = 0; first < spans.length; first++) {
        const current = spans[first]!;
        if (current.endF - current.startF <= second) continue;
        let last = first;
        while (last + 1 < spans.length && spans[last + 1]!.endF - spans[last + 1]!.startF > second) last++;
        if (first === last && current.endF - current.startF <= longest) continue;
        let lo = first;
        let hi = last;
        // Include adjacent slots only if necessary to fit whole legal shots.
        while (true) {
          const start = spans[lo]!.startF;
          const end = spans[hi]!.endF;
          if (Math.ceil((end - start) / second) <= Math.floor((end - start) / minFrames)) {
            const pool = spans.slice(lo, hi + 1).map(s => s.preferred);
            const balanced = splitFrameRange(start, end, pool, second);
            spans.splice(lo, hi - lo + 1, ...balanced);
            first = lo + balanced.length - 1;
            break;
          }
          if (hi + 1 < spans.length) hi++;
          else if (lo > 0) lo--;
          else { first = last; break; }
        }
      }
    }

    // Convert frame spans back to seconds, pinning exact run endpoints to preserve zero-gap tiling.
    for (let s = 0; s < spans.length; s += 1) {
      const span = spans[s]!;
      const startSec = s === 0 ? runStartSec : span.startF / fps;
      const endSec = s === spans.length - 1 ? runEndSec : span.endF / fps;
      if (endSec > startSec + EPSILON_SEC) {
        out.push({ start: startSec, end: endSec, preferred: span.preferred });
      }
    }
  }

  return out;
}

function makeTargets(
  desired: BrollCoverageAsset[],
  durationSec: number,
  toleranceSec: number,
  pacing: ResolvedPacingWindow | null = null,
): TargetSpan[] {
  const normalized = desired
    .filter((span) => span?.src && Number.isFinite(span.start) && Number.isFinite(span.end))
    .map((span) => ({
      ...span,
      start: Math.max(
        0,
        Math.min(durationSec, Math.floor(span.start / toleranceSec + EPSILON_SEC) * toleranceSec),
      ),
      end: Math.max(
        0,
        Math.min(durationSec, Math.ceil(span.end / toleranceSec - EPSILON_SEC) * toleranceSec),
      ),
    }))
    .filter((span) => span.end - span.start > EPSILON_SEC)
    .sort((left, right) => left.start - right.start || left.end - right.end);

  const targets: TargetSpan[] = [];
  let cursor = 0;

  for (const span of normalized) {
    if (span.start > cursor + toleranceSec) {
      targets.push({ start: cursor, end: span.start });
      cursor = span.start;
    }

    // A <= one-frame gap is accepted by the coverage policy, but must still be
    // filled in the emitted geometry. Keeping span.start here produced complete
    // previews with a real one-frame hole that later blocked all timing edits.
    // Larger gaps already have their own repair target above. Start this target
    // at the shared cursor and let normal playable-duration checks cover it.
    const start = cursor;
    if (span.end > start + EPSILON_SEC) {
      const previous = targets[targets.length - 1];
      const pacingAllowsMerge = !pacing
        || isProtectedBrollSegment(previous?.preferred)
        || isProtectedBrollSegment(span)
        || (previous ? span.end - previous.start <= pacing.maxSec + EPSILON_SEC : false);
      const sameContinuousSource = pacingAllowsMerge
        && previous?.preferred?.src === span.src
        && previous.preferred.loopWindowEnd === undefined && span.loopWindowEnd === undefined
        && previous.preferred.sourceIndex === span.sourceIndex
        && previous.preferred.brollEnabled === span.brollEnabled
        && previous.preferred.transition === span.transition
        && !previous.preferred.movement && !span.movement
        && previous.preferred.fit === span.fit
        && Math.abs(previous.end - start) <= toleranceSec
        && Math.abs(
          finiteOr(previous.preferred.clipOffset, 0) - finiteOr(span.clipOffset, 0),
        ) <= toleranceSec;
      if (sameContinuousSource) {
        previous.end = span.end;
      } else {
        const resume = Math.ceil(finiteOr(span.resumeAt, 0) / toleranceSec - EPSILON_SEC) * toleranceSec;
        if (!span.movement && resume > start + EPSILON_SEC && resume < span.end - EPSILON_SEC && !span.timelineAligned) {
          targets.push({ start, end: resume, preferred: span }, { start: resume, end: span.end, preferred: span });
        } else {
          targets.push({ start, end: span.end, preferred: span });
        }
      }
      cursor = span.end;
    }
  }

  if (cursor < durationSec - toleranceSec) {
    targets.push({ start: cursor, end: durationSec });
  } else if (cursor < durationSec && targets.length > 0) {
    targets[targets.length - 1].end = durationSec;
  }

  if (targets.length === 0 && durationSec > EPSILON_SEC) {
    targets.push({ start: 0, end: durationSec });
  }

  return targets;
}

function summarizeCoverage(
  segments: BrollCoverageAsset[],
  requestedSpanCount: number,
  availableAssetCount: number,
  durationSec: number,
  toleranceSec: number,
): BrollCoverageResult {
  const spans = segments
    .map((segment) => ({
      start: Math.max(0, Math.min(durationSec, segment.start)),
      end: Math.max(0, Math.min(durationSec, segment.end)),
    }))
    .filter((span) => span.end - span.start > EPSILON_SEC)
    .sort((left, right) => left.start - right.start || left.end - right.end);

  let coveredSec = 0;
  let effectiveEndSec = 0;
  let gapCount = 0;
  let unionStart: number | null = null;
  let unionEnd = 0;
  let contiguous = true;

  for (const span of spans) {
    if (unionStart === null) {
      unionStart = span.start;
      unionEnd = span.end;
      if (span.start > toleranceSec) {
        gapCount += 1;
        contiguous = false;
      } else {
        effectiveEndSec = span.end;
      }
      continue;
    }

    if (span.start > unionEnd + toleranceSec) {
      coveredSec += unionEnd - unionStart;
      gapCount += 1;
      unionStart = span.start;
      unionEnd = span.end;
      contiguous = false;
      continue;
    }

    unionEnd = Math.max(unionEnd, span.end);
    if (contiguous) effectiveEndSec = unionEnd;
  }

  if (unionStart !== null) coveredSec += unionEnd - unionStart;

  if (spans.length === 0) {
    effectiveEndSec = 0;
  } else if (contiguous) {
    effectiveEndSec = unionEnd;
  }

  const uncoveredTailSec = Math.max(0, durationSec - effectiveEndSec);
  const coverageRatio = durationSec > 0 ? Math.min(1, coveredSec / durationSec) : 1;
  const complete =
    durationSec <= 0 ||
    (spans.length > 0 && gapCount === 0 && uncoveredTailSec <= toleranceSec);

  return {
    segments,
    metrics: {
      requestedSpanCount,
      availableAssetCount,
      outputSegmentCount: segments.length,
      repairedSegmentCount: Math.max(0, segments.length - requestedSpanCount),
      gapCount,
      coveredSec,
      effectiveEndSec,
      uncoveredTailSec,
      coverageRatio,
    },
    complete,
  };
}

function compactContinuousPlayback(
  segments: BrollCoverageAsset[],
  toleranceSec: number,
  guardSec: number,
  pacing: ResolvedPacingWindow | null = null,
): BrollCoverageAsset[] {
  const compacted: BrollCoverageAsset[] = [];
  for (const segment of segments) {
    const previous = compacted[compacted.length - 1];
    const previousOffset = previous ? Math.max(0, finiteOr(previous.clipOffset, 0)) : 0;
    const expectedOffset = previousOffset + (previous ? previous.end - previous.start : 0);
    const sameSourceIndex = previous?.sourceIndex === segment.sourceIndex
      || (previous?.sourceIndex === undefined && segment.sourceIndex === undefined);
    const pacingAllowsMerge = !pacing
      || isProtectedBrollSegment(previous)
      || isProtectedBrollSegment(segment)
      || (previous ? segment.end - previous.start <= pacing.maxSec + EPSILON_SEC : false);
    const canMerge = pacingAllowsMerge
      && previous?.src === segment.src
      && sameSourceIndex
      && previous.brollEnabled === segment.brollEnabled
      && previous.transition === segment.transition
      && !previous.movement && !segment.movement
      && previous.fit === segment.fit
      && Math.abs(previous.end - segment.start) <= toleranceSec
      && Math.abs(expectedOffset - Math.max(0, finiteOr(segment.clipOffset, 0))) <= toleranceSec
      && segment.end - previous.start
        <= playableDuration(previous, previousOffset, guardSec) + toleranceSec;
    if (canMerge) {
      previous.end = segment.end;
    } else {
      compacted.push({ ...segment });
    }
  }
  return compacted;
}

export function coverBrollTimeline(
  desired: BrollCoverageAsset[],
  pool: BrollCoverageAsset[],
  durationSec: number,
  fps: number,
  options?: BrollCoverageOptions,
): BrollCoverageResult {
  const maxSegmentCount = timelineSegmentCapacity(durationSec, fps);
  if (maxSegmentCount === 0 || desired.length > maxSegmentCount) {
    return invalidCoverageResult(desired.length, pool.filter((asset) => asset?.src).length, durationSec);
  }

  const safeDurationSec = durationSec;
  const safeFps = fps;
  const toleranceSec = 1 / safeFps;
  const guardSec = BROLL_SEQUENCE_GUARD_FRAMES / safeFps;
  const minPlayableSec = 1 / safeFps;
  const pacing = resolvePacingWindow(options?.pacingWindow);
  const boundedPool = pool.length > maxSegmentCount
    ? selectRepresentativeItems(pool, maxSegmentCount)
    : pool;
  const assets = normalizePool(boundedPool, guardSec, minPlayableSec);
  // Hidden entries are valid timeline placeholders, but must never leak into a repair for a
  // different visible window. If the whole reel is intentionally hidden, they remain the only
  // fallback and produce a complete neutral-background render.
  const visibleAssets = assets.filter((asset) => asset.brollEnabled !== false);
  const fallbackAssets = visibleAssets.length > 0 ? visibleAssets : assets;
  const standardFallbackCandidates = fallbackAssets.filter((asset) => !isProtectedBrollSegment(asset));
  const pacingFallbackPool = standardFallbackCandidates.length > 0 ? standardFallbackCandidates : fallbackAssets;
  const assetIndexBySrc = new Map<string, number>();
  fallbackAssets.forEach((asset, index) => {
    if (!assetIndexBySrc.has(asset.src)) assetIndexBySrc.set(asset.src, index);
  });
  const rawTargets = makeTargets(desired, safeDurationSec, toleranceSec, pacing);
  const targets = pacing
    ? rebalanceTargetsForPacing(rawTargets, safeFps, pacing, standardFallbackCandidates)
    : rawTargets;
  const segments: BrollCoverageAsset[] = [];
  let poolCursor = 0;
  let segmentLimitExceeded = false;

  // Track usage and furthest consumed playback timestamp across emitted standard segments
  // & future preferred targets so gap/short-clip repairs pick unused assets first, or fresh
  // non-overlapping `clipOffset` slices when reusing multi-second clips (`broll_repeated_asset = 0`).
  const usedSrcCount = new Map<string, number>();
  const usedEndBySrc = new Map<string, number>();
  const reservedPreferredSrcCount = new Map<string, number>();
  if (pacing) {
    for (const target of targets) {
      if (target.preferred?.src && !isProtectedBrollSegment(target.preferred)) {
        reservedPreferredSrcCount.set(
          target.preferred.src,
          (reservedPreferredSrcCount.get(target.preferred.src) ?? 0) + 1,
        );
      }
    }
  }

  type PacedFallbackPick = {
    asset: BrollCoverageAsset;
    clipOffset: number;
    nonOverlapping: boolean;
  };

  const resolveNonOverlappingOffset = (
    candidate: BrollCoverageAsset,
    minNeededSec: number,
  ): number | null => {
    if ((usedSrcCount.get(candidate.src) ?? 0) === 0) {
      return playableDuration(candidate, 0, guardSec) >= minNeededSec - EPSILON_SEC ? 0 : null;
    }
    const nextOffset = Number((usedEndBySrc.get(candidate.src) ?? 0).toFixed(3));
    if (playableDuration(candidate, nextOffset, guardSec) >= minNeededSec - EPSILON_SEC) {
      return nextOffset;
    }
    return null;
  };

  const pickPacedFallback = (
    minNeededSec: number,
    prevSrc: string | undefined,
    nextPreferredSrc: string | undefined,
  ): PacedFallbackPick | undefined => {
    const eligible = pacingFallbackPool.filter(
      (candidate) => playableDuration(candidate, 0, guardSec) >= minNeededSec - EPSILON_SEC,
    );
    if (eligible.length === 0) return undefined;

    const pickWithFreshOffsetFirst = (
      candidates: BrollCoverageAsset[],
    ): PacedFallbackPick | undefined => {
      if (candidates.length === 0) return undefined;
      const fresh: Array<{ asset: BrollCoverageAsset; offset: number }> = [];
      for (const cand of candidates) {
        const offset = resolveNonOverlappingOffset(cand, minNeededSec);
        if (offset !== null) fresh.push({ asset: cand, offset });
      }
      if (fresh.length > 0) {
        fresh.sort((a, b) => {
          const countDiff = (usedSrcCount.get(a.asset.src) ?? 0) - (usedSrcCount.get(b.asset.src) ?? 0);
          if (countDiff !== 0) return countDiff;
          return playableDuration(b.asset, b.offset, guardSec) - playableDuration(a.asset, a.offset, guardSec);
        });
        return { asset: fresh[0]!.asset, clipOffset: fresh[0]!.offset, nonOverlapping: true };
      }
      const sorted = [...candidates].sort(
        (a, b) => (usedSrcCount.get(a.src) ?? 0) - (usedSrcCount.get(b.src) ?? 0),
      );
      return { asset: sorted[0]!, clipOffset: 0, nonOverlapping: false };
    };

    // Tier 1: completely unused AND not reserved by a future target AND non-adjacent
    const unusedUnreserved = eligible.find(
      (cand) =>
        (usedSrcCount.get(cand.src) ?? 0) === 0
        && (reservedPreferredSrcCount.get(cand.src) ?? 0) === 0
        && cand.src !== prevSrc
        && cand.src !== nextPreferredSrc,
    );
    if (unusedUnreserved) return { asset: unusedUnreserved, clipOffset: 0, nonOverlapping: true };

    // Tier 2: unreserved by future targets (already played elsewhere, non-adjacent) — prefer
    // a fresh non-overlapping `clipOffset` slice over stealing a future spoken window's clip.
    const unreservedNonAdjacent = eligible.filter(
      (cand) =>
        (reservedPreferredSrcCount.get(cand.src) ?? 0) === 0
        && cand.src !== prevSrc
        && cand.src !== nextPreferredSrc,
    );
    if (unreservedNonAdjacent.length > 0) {
      return pickWithFreshOffsetFirst(unreservedNonAdjacent);
    }

    // Tier 3: completely unused AND non-adjacent (fallback when no unreserved past clip exists, e.g. missing window 0)
    const unusedNonAdjacent = eligible.find(
      (cand) =>
        (usedSrcCount.get(cand.src) ?? 0) === 0
        && cand.src !== prevSrc
        && cand.src !== nextPreferredSrc,
    );
    if (unusedNonAdjacent) return { asset: unusedNonAdjacent, clipOffset: 0, nonOverlapping: true };

    // Tier 4: least-used AND non-adjacent to both previous and next
    const nonAdjacentBoth = eligible.filter(
      (cand) => cand.src !== prevSrc && cand.src !== nextPreferredSrc,
    );
    if (nonAdjacentBoth.length > 0) return pickWithFreshOffsetFirst(nonAdjacentBoth);

    // Tier 5: least-used AND not repeating previous shot
    const nonAdjacentPrev = eligible.filter((cand) => cand.src !== prevSrc);
    if (nonAdjacentPrev.length > 0) return pickWithFreshOffsetFirst(nonAdjacentPrev);

    // Tier 6: least-used (1-clip pool fallback)
    return pickWithFreshOffsetFirst(eligible);
  };

  targetLoop: for (let targetIdx = 0; targetIdx < targets.length; targetIdx += 1) {
    const target = targets[targetIdx]!;
    // Explicit movements consume only frame zero. Keep a single continuous path
    // even past a decoder guard, resumeAt or loopWindowEnd.
    if (target.preferred?.movement && target.preferred.src) {
      if (segments.length >= maxSegmentCount) { segmentLimitExceeded = true; break; }
      segments.push({ ...target.preferred, start: target.start, end: target.end, clipOffset: 0 });
      continue;
    }
    if (pacing && target.preferred?.src && !isProtectedBrollSegment(target.preferred)) {
      const remaining = (reservedPreferredSrcCount.get(target.preferred.src) ?? 1) - 1;
      if (remaining <= 0) reservedPreferredSrcCount.delete(target.preferred.src);
      else reservedPreferredSrcCount.set(target.preferred.src, remaining);
    }

    let cursor = target.start;
    let preferred = target.preferred;
    const isProtectedTarget = isProtectedBrollSegment(target.preferred);

    if (pacing && !isProtectedTarget) {
      const prevEmitted = segments[segments.length - 1];
      const prevSrc = prevEmitted && !isProtectedBrollSegment(prevEmitted) ? prevEmitted.src : undefined;
      const nextTarget = targetIdx + 1 < targets.length ? targets[targetIdx + 1] : undefined;
      const nextPreferredSrc = nextTarget?.preferred && !isProtectedBrollSegment(nextTarget.preferred)
        ? nextTarget.preferred.src
        : undefined;
      const targetSpanSec = target.end - cursor;

      if (!preferred) {
        const picked = pickPacedFallback(targetSpanSec, prevSrc, nextPreferredSrc);
        if (picked) {
          preferred = { ...picked.asset, clipOffset: picked.clipOffset };
        }
      } else {
        const prefOffset = Math.max(0, finiteOr(preferred.clipOffset, 0));
        const prefCanCover = playableDuration(preferred, prefOffset, guardSec) >= targetSpanSec - EPSILON_SEC;
        const repeatsPrev = Boolean(prevSrc && preferred.src === prevSrc);
        const alreadyUsed = (usedSrcCount.get(preferred.src) ?? 0) > 0;
        const overlapsPriorSlice = alreadyUsed && prefOffset < (usedEndBySrc.get(preferred.src) ?? 0) - 0.05;
        if (!prefCanCover || repeatsPrev || alreadyUsed) {
          const picked = pickPacedFallback(targetSpanSec, prevSrc, nextPreferredSrc);
          const ownFreshOffset =
            !repeatsPrev && overlapsPriorSlice
              ? resolveNonOverlappingOffset(preferred, targetSpanSec)
              : null;
          if (picked) {
            const shouldSwapToUnused = alreadyUsed && (usedSrcCount.get(picked.asset.src) ?? 0) === 0;
            const shouldSwap =
              !prefCanCover
              || (repeatsPrev && picked.asset.src !== prevSrc)
              || shouldSwapToUnused
              || (overlapsPriorSlice && ownFreshOffset === null && picked.nonOverlapping);
            if (shouldSwap) {
              preferred = { ...picked.asset, clipOffset: picked.clipOffset };
            } else if (ownFreshOffset !== null) {
              preferred = { ...preferred, clipOffset: ownFreshOffset };
            }
          } else if (ownFreshOffset !== null) {
            preferred = { ...preferred, clipOffset: ownFreshOffset };
          }
        }
      }
    }

    // A structural edit owns its playback offset. Loop short footage in its own
    // interval so an extension cannot borrow the next picture and advance its
    // start frame. Keep the original repair policy for legacy timelines.
    const loopEnd = target.preferred?.loopWindowEnd;
    const localPlayback = !pacing && typeof loopEnd === "number" && Number.isFinite(loopEnd);
    const repeat = target.preferred?.stillImage === true || (localPlayback && !target.preferred?.timelineAligned)
      ? target.preferred : undefined;
    // Keep an old repair cut even when a deletion extends the window.
    const repairEnd = localPlayback ? Math.ceil(loopEnd * safeFps - EPSILON_SEC) / safeFps : target.end;
    // EP5 #11 / U3: transition and fit belong to the WINDOW being filled, so every segment
    // on its span (borrowed fallback footage included) carries the window's own style and
    // never the style of the window the footage was borrowed from. Legacy: adds no keys.
    const windowStyle = brollWindowStyle(target.preferred);
    let attemptsWithoutProgress = 0;

    while (cursor < target.end - EPSILON_SEC) {
      const isPreferredAttempt = preferred !== undefined;
      const prevSegForLoop = segments[segments.length - 1];
      const prevSrcForLoop = prevSegForLoop && !isProtectedBrollSegment(prevSegForLoop)
        ? prevSegForLoop.src
        : undefined;
      const nextTargetForLoop = targetIdx + 1 < targets.length ? targets[targetIdx + 1] : undefined;
      const nextSrcForLoop = nextTargetForLoop?.preferred && !isProtectedBrollSegment(nextTargetForLoop.preferred)
        ? nextTargetForLoop.preferred.src
        : undefined;
      const fallbackPick = !preferred && !repeat && pacing && !isProtectedTarget
        ? (pickPacedFallback(target.end - cursor, prevSrcForLoop, nextSrcForLoop)
          ?? pickPacedFallback(minPlayableSec, prevSrcForLoop, nextSrcForLoop))
        : undefined;
      const asset = preferred
        ?? repeat
        ?? (pacing && !isProtectedTarget
          ? (fallbackPick?.asset
            ?? pacingFallbackPool[poolCursor % Math.max(pacingFallbackPool.length, 1)])
          : fallbackAssets[poolCursor % Math.max(fallbackAssets.length, 1)]);
      let offset = asset?.timelineAligned === true
        ? cursor
        : preferred
          ? Math.max(0, finiteOr(asset?.clipOffset, 0))
          : (fallbackPick?.clipOffset ?? 0);
      preferred = undefined;

      const previousSegment = segments[segments.length - 1];
      const continuesPreviousSource = !localPlayback && isPreferredAttempt
        && !previousSegment?.movement && previousSegment?.loopWindowEnd === undefined
        && offset <= toleranceSec
        && previousSegment?.src === asset?.src
        && Math.abs(previousSegment.end - cursor) <= toleranceSec;
      if (continuesPreviousSource) {
        const continuedOffset = Math.max(0, finiteOr(previousSegment.clipOffset, 0))
          + (previousSegment.end - previousSegment.start);
        if (playableDuration(asset, continuedOffset, guardSec) >= minPlayableSec - EPSILON_SEC) {
          offset = continuedOffset;
        } else if (!repeat) {
          continue;
        }
      }

      if (
        !asset?.src ||
        playableDuration(asset, offset, guardSec) < minPlayableSec - EPSILON_SEC
      ) {
        if (isPreferredAttempt) continue;
        attemptsWithoutProgress += 1;
        if (fallbackAssets.length === 0 || attemptsWithoutProgress >= fallbackAssets.length) break;
        poolCursor = (poolCursor + 1) % fallbackAssets.length;
        continue;
      }

      let spanSec = Math.min(
        target.end - cursor,
        playableDuration(asset, offset, guardSec),
      );
      if (spanSec <= EPSILON_SEC) break;

      const remainderSec = repairEnd <= target.end + EPSILON_SEC ? repairEnd - (cursor + spanSec) : 0;
      const minHoldForRepair = pacing && !isProtectedTarget
        ? Math.min(pacing.minSec, (target.end - cursor) / 2)
        : BROLL_MIN_REPAIR_HOLD_SEC;
      if (remainderSec > EPSILON_SEC && remainderSec < minHoldForRepair) {
        const shiftSec = minHoldForRepair - remainderSec;
        if (spanSec - shiftSec >= minHoldForRepair) {
          spanSec -= shiftSec;
        }
      }

      if (segments.length >= maxSegmentCount) {
        segmentLimitExceeded = true;
        break targetLoop;
      }

      const {
        transition: _borrowedTransition,
        fit: _borrowedFit,
        stillShotCount: rawStillShotCount,
        ...assetFields
      } = asset;
      // A fallback may borrow footage, never the source window's movement.
      if (assetFields.movement) {
        delete assetFields.movement;
        delete assetFields.movementStart;
        delete assetFields.movementEnd;
      }
      void _borrowedTransition;
      void _borrowedFit;
      // HERO-210: `stillShotCount` describes how many Ken Burns framings were baked into the
      // full rendered still MP4. When coverage splits or trims that MP4 into a shorter slice
      // (e.g. a 5.6s 2-shot photo split into two 2.8s segments), scale `stillShotCount` to the
      // number of framings actually visible in `spanSec` and strip it once only 1 shot fits.
      let scaledStillShotCount: number | undefined;
      if (typeof rawStillShotCount === "number" && Number.isInteger(rawStillShotCount) && rawStillShotCount >= 2) {
        const origPlayableSec = Math.max(spanSec, sourceDuration(asset) - (asset.timelineAligned === true ? 0 : 1));
        const shotLengthSec = origPlayableSec / rawStillShotCount;
        const visibleShots = Math.min(
          rawStillShotCount,
          Math.max(1, Math.floor((spanSec + shotLengthSec * 0.2) / shotLengthSec)),
        );
        if (visibleShots >= 2) scaledStillShotCount = visibleShots;
      }
      segments.push({
        ...assetFields,
        ...(scaledStillShotCount !== undefined ? { stillShotCount: scaledStillShotCount } : {}),
        ...windowStyle,
        start: cursor,
        end: cursor + spanSec,
        clipOffset: offset,
        clipDuration: sourceDuration(asset),
      });
      if (!isProtectedBrollSegment(asset)) {
        usedSrcCount.set(asset.src, (usedSrcCount.get(asset.src) ?? 0) + 1);
        usedEndBySrc.set(asset.src, Math.max(usedEndBySrc.get(asset.src) ?? 0, offset + spanSec));
      }
      cursor += spanSec;
      attemptsWithoutProgress = 0;

      if (fallbackAssets.length > 0) {
        const matchedIndex = assetIndexBySrc.get(asset.src) ?? -1;
        poolCursor = ((matchedIndex >= 0 ? matchedIndex : poolCursor) + 1) % fallbackAssets.length;
      }
    }
  }

  const compactedSegments = compactContinuousPlayback(segments, toleranceSec, guardSec, pacing);
  const result = summarizeCoverage(
    compactedSegments,
    desired.length,
    assets.length,
    safeDurationSec,
    toleranceSec,
  );
  return segmentLimitExceeded ? { ...result, complete: false } : result;
}

export function coverProbedBrollTimeline(
  probedAssets: ProbedBrollAsset[],
  durationSec: number,
  fps: number,
  options?: BrollCoverageOptions,
): ProbedBrollCoverageResult {
  if (!Number.isFinite(durationSec) || durationSec <= 0 || !Number.isFinite(fps) || fps <= 0) {
    return {
      ...invalidCoverageResult(
        probedAssets.length,
        probedAssets.filter((entry) => entry.asset?.src).length,
        durationSec,
      ),
      droppedAssetCount: probedAssets.length,
      probedAssetCount: probedAssets.filter((entry) => entry.probeRequired).length,
    };
  }

  const guardSec = BROLL_SEQUENCE_GUARD_FRAMES / fps;
  const minimumSafeDurationSec = guardSec + 1 / fps;
  const usable: BrollCoverageAsset[] = [];
  let droppedAssetCount = 0;
  let probedAssetCount = 0;

  for (const entry of probedAssets) {
    if (!entry.asset?.src) {
      droppedAssetCount += 1;
      continue;
    }
    if (entry.asset.brollEnabled === false || isMotionBrollUri(entry.asset.src)) {
      // A hidden segment or procedural Motion B-Roll scene renders directly inside Remotion
      // and does not consume frames from a disk video file. Preserve it as coverage without I/O.
      usable.push({
        ...entry.asset,
        clipDuration: durationSec + guardSec + BROLL_PROBE_SAFETY_MARGIN_SEC,
        clipOffset: 0,
      });
      continue;
    }
    if (!entry.probeRequired) {
      // Render coverage is only a real invariant when playable duration came from
      // media we could inspect locally. External URLs must be cached/probed first.
      droppedAssetCount += 1;
      continue;
    }

    probedAssetCount += 1;
    const actualDurationSec = entry.actualDurationSec;
    // Reusable stock may be cut from arbitrary offsets and crossfaded, so keep
    // the conservative probe margin that protects decoder tails. A
    // timeline-aligned upload is different: its source clock is the timeline
    // clock, and playableDuration intentionally lets it reach the final frame.
    // Subtracting the stock margin here invents a missing tail on every exact-
    // duration presenter upload and blocks the RenderJob before Remotion runs.
    const probeSafetyMarginSec = entry.asset.timelineAligned === true
      ? 0
      : BROLL_PROBE_SAFETY_MARGIN_SEC;
    const safeDurationSec =
      typeof actualDurationSec === "number" && Number.isFinite(actualDurationSec)
        ? actualDurationSec - probeSafetyMarginSec
        : Number.NaN;
    if (!Number.isFinite(safeDurationSec) || safeDurationSec < minimumSafeDurationSec) {
      droppedAssetCount += 1;
      continue;
    }

    const rawOffset = Math.max(0, finiteOr(entry.asset.clipOffset, 0));
    // A split can fall after the first loop. The loop ends at the decoder
    // guard, not the end of the file. Keep the resumed offset on the same clock.
    const loop = Number.isFinite(entry.asset.loopWindowEnd) && !entry.asset.timelineAligned && !options?.pacingWindow;
    const period = loop ? safeDurationSec - guardSec : safeDurationSec;
    usable.push({
      ...entry.asset,
      clipDuration: safeDurationSec,
      clipOffset: rawOffset >= period ? rawOffset % period : rawOffset,
    });
  }

  const coverage = coverBrollTimeline(usable, usable, durationSec, fps, options);
  return {
    ...coverage,
    droppedAssetCount,
    probedAssetCount,
  };
}

export function buildBrollRenderCoverage(
  probedAssets: ProbedBrollAsset[],
  durationSec: number,
  fps: number,
  options: {
    requestedWindowCount?: unknown;
    resolutionDroppedAssetCount?: number;
    pacingWindow?: BrollPacingWindowOptions | false;
  } = {},
): {
  coverage: ProbedBrollCoverageResult;
  telemetry: BrollRenderCoverageTelemetry;
} {
  const coverage = coverProbedBrollTimeline(probedAssets, durationSec, fps, {
    pacingWindow: options.pacingWindow,
  });
  const capacity = timelineSegmentCapacity(durationSec, fps) || MAX_BROLL_SEGMENTS;
  const rawRequestedWindowCount = options.requestedWindowCount;
  const normalizedRequestedWindowCount =
    typeof rawRequestedWindowCount === "number" &&
    Number.isFinite(rawRequestedWindowCount) &&
    rawRequestedWindowCount >= 0
      ? Math.min(capacity, Math.floor(rawRequestedWindowCount))
      : 0;
  const sourceWindowCount = Math.min(
    capacity,
    new Set(
      probedAssets
        .map((entry) => entry.asset.sourceIndex)
        .filter(
          (sourceIndex): sourceIndex is number =>
            typeof sourceIndex === "number" &&
            Number.isFinite(sourceIndex) &&
            sourceIndex >= 0,
        )
        .map(Math.floor),
    ).size,
  );
  const requestedWindowCount =
    normalizedRequestedWindowCount || sourceWindowCount || Math.min(capacity, probedAssets.length);
  const resolutionDroppedAssetCount =
    typeof options.resolutionDroppedAssetCount === "number" &&
    Number.isFinite(options.resolutionDroppedAssetCount) &&
    options.resolutionDroppedAssetCount > 0
      ? Math.min(capacity, Math.floor(options.resolutionDroppedAssetCount))
      : 0;
  const coverageRepairCount =
    coverage.metrics.repairedSegmentCount +
    coverage.droppedAssetCount +
    resolutionDroppedAssetCount;

  return {
    coverage,
    telemetry: {
      requestedWindowCount,
      availableAssetCount: coverage.metrics.availableAssetCount,
      distinctAssetCount: new Set(coverage.segments.map((segment) => segment.src)).size,
      coverageSegmentCount: coverage.metrics.outputSegmentCount,
      coverageGapCount: coverage.metrics.gapCount,
      coverageRepairCount,
      coverageRatio: coverage.metrics.coverageRatio,
      uncoveredTailSec: coverage.metrics.uncoveredTailSec,
      coverageRejected: !coverage.complete,
    },
  };
}

export async function prepareBrollRenderAssets(
  assets: BrollCoverageAsset[],
  durationSec: number,
  fps: number,
  options: {
    requestedWindowCount?: unknown;
    pacingWindow?: BrollPacingWindowOptions | false;
    resolveAsset: (src: string) => { src: string; localPath: string | null };
    isUsableLocalFile: (localPath: string) => boolean;
    probeDurationSec: (localPath: string) => Promise<number | null>;
    onResolutionError?: (asset: BrollCoverageAsset, error: unknown) => void;
  },
): Promise<{
  coverage: ProbedBrollCoverageResult;
  telemetry: BrollRenderCoverageTelemetry;
}> {
  const capacity = timelineSegmentCapacity(durationSec, fps);
  if (capacity === 0 || assets.length > capacity) {
    const rejected = buildBrollRenderCoverage([], durationSec, fps, {
      requestedWindowCount: options.requestedWindowCount,
      resolutionDroppedAssetCount: assets.length,
    });
    throw new BrollCoverageError(
      "B-roll coverage ไม่ครบหลังตรวจไฟล์จริง — กรุณาลองเรนเดอร์ใหม่",
      rejected.coverage.metrics,
      rejected.telemetry,
    );
  }

  const probedAssets: ProbedBrollAsset[] = [];
  const probeByLocalPath = new Map<string, Promise<number | null>>();
  let resolutionDroppedAssetCount = 0;

  type ResolvedAssetSlot =
    | { kind: "skip"; asset: BrollCoverageAsset; actualDurationSec: number | null }
    | { kind: "resolved"; asset: BrollCoverageAsset; src: string; localPath: string | null; probeRequired: boolean; usable: boolean }
    | { kind: "dropped" };

  const slots: ResolvedAssetSlot[] = [];
  const uniquePathsToProbe: string[] = [];
  const seenPaths = new Set<string>();

  for (const asset of assets) {
    if (asset.brollEnabled === false || isMotionBrollUri(asset.src)) {
      slots.push({
        kind: "skip",
        asset: { ...asset },
        actualDurationSec: isMotionBrollUri(asset.src) ? durationSec + 10 : null,
      });
      continue;
    }
    try {
      const resolved = options.resolveAsset(asset.src);
      const probeRequired = resolved.localPath !== null;
      const usable = probeRequired && options.isUsableLocalFile(resolved.localPath as string);
      if (usable && resolved.localPath && !seenPaths.has(resolved.localPath)) {
        seenPaths.add(resolved.localPath);
        uniquePathsToProbe.push(resolved.localPath);
      }
      slots.push({
        kind: "resolved",
        asset,
        src: resolved.src,
        localPath: resolved.localPath,
        probeRequired,
        usable,
      });
    } catch (error) {
      resolutionDroppedAssetCount += 1;
      options.onResolutionError?.(asset, error);
      slots.push({ kind: "dropped" });
    }
  }

  // HERO-58: Probe unique local media files with bounded concurrency (4) instead of
  // spawning sequential ffprobe child processes one-by-one before queueing the render.
  const PROBE_CONCURRENCY = 4;
  let probeCursor = 0;
  const runProbeWorker = async () => {
    while (probeCursor < uniquePathsToProbe.length) {
      const localPath = uniquePathsToProbe[probeCursor];
      probeCursor += 1;
      if (!localPath) continue;
      const p = Promise.resolve().then(() => options.probeDurationSec(localPath));
      probeByLocalPath.set(localPath, p);
      await p.catch(() => null);
    }
  };
  if (uniquePathsToProbe.length > 0) {
    await Promise.all(
      Array.from(
        { length: Math.min(PROBE_CONCURRENCY, uniquePathsToProbe.length) },
        () => runProbeWorker(),
      ),
    );
  }

  for (const slot of slots) {
    if (slot.kind === "dropped") continue;
    if (slot.kind === "skip") {
      probedAssets.push({
        asset: slot.asset,
        actualDurationSec: slot.actualDurationSec,
        probeRequired: false,
      });
      continue;
    }
    try {
      const actualDurationSec = slot.usable && slot.localPath
        ? await (probeByLocalPath.get(slot.localPath) ?? Promise.resolve(null))
        : null;
      probedAssets.push({
        asset: { ...slot.asset, src: slot.src },
        actualDurationSec,
        probeRequired: slot.probeRequired,
      });
    } catch (error) {
      resolutionDroppedAssetCount += 1;
      options.onResolutionError?.(slot.asset, error);
    }
  }

  const result = buildBrollRenderCoverage(probedAssets, durationSec, fps, {
    requestedWindowCount: options.requestedWindowCount,
    resolutionDroppedAssetCount,
    pacingWindow: options.pacingWindow,
  });
  if (!result.coverage.complete) {
    throw new BrollCoverageError(
      "B-roll coverage ไม่ครบหลังตรวจไฟล์จริง — กรุณาลองเรนเดอร์ใหม่",
      result.coverage.metrics,
      result.telemetry,
    );
  }
  return result;
}

export function assignBrollWindows(
  windows: BrollCoverageWindow[],
  pool: BrollCoverageAsset[],
  durationSec: number,
  fps: number,
  options?: BrollCoverageOptions,
): BrollCoverageResult {
  const usable = pool.filter((asset) => asset?.src);
  const indexed = usable.filter((asset) => Number.isFinite(asset.sourceIndex));

  const exactByWindow = new Map<number, BrollCoverageAsset>();
  const exactSrcs = new Set<string>();
  for (let windowIndex = 0; windowIndex < windows.length; windowIndex += 1) {
    const match = indexed.find((candidate) => candidate.sourceIndex === windowIndex);
    if (match) {
      exactByWindow.set(windowIndex, match);
      exactSrcs.add(match.src);
    }
  }
  const unusedSpares = usable.filter(
    (asset) => !exactSrcs.has(asset.src) && !isProtectedBrollSegment(asset),
  );
  const pacingActive = Boolean(resolvePacingWindow(options?.pacingWindow));
  const usedFallbackSrcs = new Set<string>();
  let prevAssignedSrc: string | undefined;

  const desired = windows
    .map((window, windowIndex) => {
      const exact = exactByWindow.get(windowIndex);
      let asset = exact;
      if (!asset) {
        const nextExactSrc = exactByWindow.get(windowIndex + 1)?.src;
        // 1. Prefer an unused spare asset from the fetched pool first (`broll_repeated_asset = 0`).
        const spare = unusedSpares.find(
          (cand) => !usedFallbackSrcs.has(cand.src) && cand.src !== prevAssignedSrc && cand.src !== nextExactSrc,
        ) ?? unusedSpares.find(
          (cand) => !usedFallbackSrcs.has(cand.src),
        );
        if (spare) {
          asset = spare;
          usedFallbackSrcs.add(spare.src);
        } else if (pacingActive) {
          // Leave missing paced windows unassigned so `makeTargets` emits a gap target and
          // `coverBrollTimeline`'s reserved-aware fallback fills it from an unreserved past
          // clip without stealing future windows' spoken B-roll.
          prevAssignedSrc = undefined;
          return null;
        } else if (indexed.length > 0) {
          // 2. Avoid picking an adjacent window's clip (prevents both adjacent repeats and
          //    accidental `sameContinuousSource` mega-merges when `noCandidateKeywords >= 1`).
          const nonAdjacent = indexed.filter(
            (cand) =>
              !isProtectedBrollSegment(cand)
              && cand.src !== prevAssignedSrc
              && cand.src !== nextExactSrc,
          );
          const candidates = nonAdjacent.length > 0
            ? nonAdjacent
            : indexed.filter((cand) => !isProtectedBrollSegment(cand) && cand.src !== prevAssignedSrc);
          const searchPool = candidates.length > 0 ? candidates : indexed;
          asset = searchPool.reduce((nearest, candidate) => {
            const nearestDistance = Math.abs((nearest.sourceIndex ?? 0) - windowIndex);
            const candidateDistance = Math.abs((candidate.sourceIndex ?? 0) - windowIndex);
            return candidateDistance < nearestDistance ? candidate : nearest;
          });
        }
      }
      asset ??= usable[windowIndex % Math.max(usable.length, 1)];
      if (!asset) return null;

      prevAssignedSrc = asset.src;
      return {
        ...asset,
        // Keep exact window identity on fallback-assigned entries so adjacent windows never
        // collapse into one over-long segment during target normalization.
        ...(!exact ? { sourceIndex: windowIndex } : {}),
        start: window.startMs / 1000,
        end: window.endMs / 1000,
      };
    })
    .filter((segment): segment is BrollCoverageAsset => segment !== null);

  return coverBrollTimeline(desired, usable, durationSec, fps, options);
}

export type RenderedWindowSpan = { startMs: number; endMs: number };

/**
 * U1 (MCP `get_edit_state` real-timeline fix): the start/end each `bgVideos[]` entry ("window",
 * keyed by its own array position / `sourceIndex`) will ACTUALLY get on screen, per the exact
 * same `coverProbedBrollTimeline` the render route calls — reused, not reimplemented. A window's
 * *stored* `start`/`end` is only a fill TARGET (see `coverBrollTimeline`'s target-filling loop);
 * when a window's own clip is too short for its target, the renderer backfills the shortfall
 * from a neighboring window's own clip, which can start playing early and cascade. This mirrors
 * that without touching what actually renders, and without re-probing any file: callers must
 * already know each entry's real `clipDuration` (the value stored at creation, or a
 * replacement's already-probed `MediaImport.durationMs`) — exactly the inputs `get_edit_state`
 * already has on hand.
 *
 * Only an entry's FIRST (earliest) resulting segment is reported. A clip that gets borrowed
 * into an earlier window's shortfall and later also reappears for an unrelated gap (a rare tail
 * edge case, not the common forward cascade) is still reported at its own real primary slot, not
 * the union of every appearance — the single number an agent placing media actually needs.
 *
 * A window whose own clip never gets any turn at all (fully squeezed out) is absent from the
 * result — callers read that as "never rendered," not a zero-width span.
 */
export function renderedWindowSpansMs(
  bgVideos: unknown[],
  durationSec: number,
  fps: number,
): Map<number, RenderedWindowSpan> {
  const result = new Map<number, RenderedWindowSpan>();
  if (!Array.isArray(bgVideos) || bgVideos.length === 0) return result;
  if (!Number.isFinite(durationSec) || durationSec <= 0) return result;
  if (!Number.isFinite(fps) || fps <= 0) return result;

  const probed: ProbedBrollAsset[] = [];
  bgVideos.forEach((raw, index) => {
    if (!raw || typeof raw !== "object") return;
    const v = raw as Record<string, unknown>;
    const start = Number(v.start);
    const end = Number(v.end);
    const src = typeof v.src === "string" ? v.src : "";
    const brollEnabled = typeof v.brollEnabled === "boolean" ? v.brollEnabled : undefined;
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return;
    if (brollEnabled !== false && !src) return;
    const clipDuration = Number(v.clipDuration);
    const asset: BrollCoverageAsset = {
      src,
      start,
      end,
      sourceIndex: index,
      ...(typeof v.loopWindowEnd === "number" ? { loopWindowEnd: v.loopWindowEnd } : {}),
      ...(v.movement ? { movement: v.movement as BrollVideo["movement"] } : {}),
      ...(typeof v.resumeAt === "number" ? { resumeAt: v.resumeAt } : {}),
      clipOffset: typeof v.clipOffset === "number" ? v.clipOffset : 0,
      ...(typeof v.stillImage === "boolean" ? { stillImage: v.stillImage } : {}),
      ...(typeof v.timelineAligned === "boolean" ? { timelineAligned: v.timelineAligned } : {}),
      ...(brollEnabled !== undefined ? { brollEnabled } : {}),
    };
    probed.push({
      asset,
      actualDurationSec: brollEnabled === false
        ? null
        : (Number.isFinite(clipDuration) && clipDuration > 0 ? clipDuration : null),
      probeRequired: brollEnabled !== false,
    });
  });
  if (probed.length === 0) return result;

  const coverage = coverProbedBrollTimeline(probed, durationSec, fps);
  for (const segment of coverage.segments) {
    const idx = segment.sourceIndex;
    if (typeof idx !== "number" || result.has(idx)) continue; // first (earliest) appearance only
    const startMs = Math.round(Math.max(0, segment.start) * 1_000);
    const endMs = Math.round(Math.min(durationSec, segment.end) * 1_000);
    if (endMs <= startMs) continue;
    result.set(idx, { startMs, endMs });
  }
  return result;
}
