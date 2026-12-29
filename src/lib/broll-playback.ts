// These sources are stills even when delivered as an encoded video.
// Keep the held frame consistent across full, hybrid and preview rendering.
const STILL_PROVIDERS = new Set(["kie-ai", "runpod", "unsplash", "wikimedia", "flickr", "nasa", "met"]);

export function isStillBroll(v: { stillImage?: boolean; provider?: string }) {
  return v.stillImage === true || (!!v.provider && STILL_PROVIDERS.has(v.provider));
}

export type BrollPlaybackPlan = {
  safeStart: number;
  endAt: number;
  /** Repeat this many source frames when the replacement is shorter than its window. */
  loopDurationInFrames: number | null;
};

/**
 * Build the decoder-safe source range for one B-roll window.
 *
 * Remotion keeps a two-frame guard at the end of uploaded/stock files because some codecs do
 * not expose their final decoded frames reliably. When that usable source range is shorter than
 * the locked subtitle window, loop only the usable range so another B-roll layer is never
 * exposed early.
 */
export function resolveBrollPlaybackPlan(input: {
  startFrom: number;
  totalFrames: number;
  clipDurFrames: number | null;
}): BrollPlaybackPlan {
  const requestedStart = Number.isFinite(input.startFrom)
    ? Math.max(0, Math.floor(input.startFrom))
    : 0;
  const totalFrames = Number.isFinite(input.totalFrames)
    ? Math.max(1, Math.floor(input.totalFrames))
    : 1;
  const clipDurFrames = input.clipDurFrames && Number.isFinite(input.clipDurFrames)
    ? Math.max(1, Math.floor(input.clipDurFrames))
    : null;

  if (!clipDurFrames) {
    return {
      safeStart: requestedStart,
      endAt: requestedStart + totalFrames,
      loopDurationInFrames: null,
    };
  }

  const guardedEnd = Math.max(1, clipDurFrames - 2);
  let safeStart = requestedStart >= guardedEnd ? 0 : requestedStart;
  if (safeStart > 0 && safeStart + totalFrames > guardedEnd) {
    // Pull `safeStart` back when an offset pushes the window past `guardedEnd` so a clip
    // with enough frames plays continuously through the outgoing crossfade instead of
    // hitting EOF / loop-wrapping right before the transition.
    safeStart = Math.max(0, guardedEnd - totalFrames);
  }
  const usableFrames = Math.max(1, guardedEnd - safeStart);
  const mustLoop = totalFrames > usableFrames;
  return {
    safeStart,
    endAt: safeStart + Math.min(totalFrames, usableFrames),
    loopDurationInFrames: mustLoop ? usableFrames : null,
  };
}

export const CROSSFADE_FRAMES = 8;

export function brollOverlap(
  current: { startFrame: number; endFrame: number; brollEnabled: boolean },
  next: typeof current | undefined,
  cut: boolean,
) {
  if (cut || !current.brollEnabled || !next?.brollEnabled || next.startFrame > current.endFrame) return 0;
  return Math.min(CROSSFADE_FRAMES, Math.floor(Math.min(current.endFrame - current.startFrame, next.endFrame - next.startFrame) / 3));
}

export function brollSourceFrames(clipOffset: number, clipDuration: number | null, fps: number) {
  const clipDurFrames = clipDuration ? Math.max(1, Math.round(clipDuration * fps)) : null;
  const offset = Math.round(clipOffset * fps);
  const startFromFrame = clipDurFrames
    ? ((offset % clipDurFrames) + clipDurFrames) % clipDurFrames
    : Math.max(0, offset);
  return { clipDurFrames, startFromFrame };
}

export const KB_DRIFT_VECTORS: readonly [number, number][] = [
  [-12, -8],
  [12, -6],
  [-10, 8],
  [10, 8],
];
