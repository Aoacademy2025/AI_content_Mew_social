/**
 * Per-window B-roll presentation (EP5 #11 hard cut, U3 fit). Pure — shared by the core edit
 * model (broll-rerender), coverage, the Remotion composition, the web editor and MCP.
 *
 * Every field is optional and an absent field means today's look, so a config written before
 * this existed renders exactly as it did:
 *  - `transition` (window) — how the window ENDS: "dissolve" (crossfade into the next window;
 *    the last window fades to black) or "cut" (hard cut; the last window ends without the fade).
 *    Absent = the project default `brollTransition` (config level), absent = "dissolve".
 *  - `movement` (picture) — choose the camera path from the widest frame.
 *  - `fit` (window) — "cover" (fill the frame, crop) or "contain" (whole picture, letterboxed
 *    over a blurred, darkened copy of itself). Absent = "cover".
 */
export const BROLL_TRANSITIONS = ["dissolve", "cut"] as const;
export type BrollTransition = (typeof BROLL_TRANSITIONS)[number];

export const BROLL_FITS = ["cover", "contain"] as const;
export type BrollFit = (typeof BROLL_FITS)[number];

/** Edit-only value: drop the window's own transition so it follows the project default again. */
export const BROLL_TRANSITION_FOLLOW_DEFAULT = "default";
export type BrollTransitionEdit = BrollTransition | typeof BROLL_TRANSITION_FOLLOW_DEFAULT;

export function isBrollTransition(value: unknown): value is BrollTransition {
  return value === "dissolve" || value === "cut";
}

export function isBrollTransitionEdit(value: unknown): value is BrollTransitionEdit {
  return isBrollTransition(value) || value === BROLL_TRANSITION_FOLLOW_DEFAULT;
}

export function isBrollFit(value: unknown): value is BrollFit {
  return value === "cover" || value === "contain";
}

/** The window's own value wins, then the project default, then today's dissolve. */
export function effectiveBrollTransition(windowValue: unknown, projectDefault: unknown): BrollTransition {
  if (isBrollTransition(windowValue)) return windowValue;
  return projectDefault === "cut" ? "cut" : "dissolve";
}

export function effectiveBrollFit(windowValue: unknown): BrollFit {
  return windowValue === "contain" ? "contain" : "cover";
}

/** Only the style fields a window actually set (no `undefined` keys — legacy output stays identical). */
export function brollWindowStyle(
  window: { transition?: unknown; fit?: unknown; movement?: unknown } | null | undefined,
): { transition?: BrollTransition; fit?: BrollFit; movement?: BrollMovement } {
  return {
    ...(isBrollTransition(window?.transition) ? { transition: window.transition } : {}),
    ...(isBrollFit(window?.fit) ? { fit: window.fit } : {}),
    ...(isBrollMovement(window?.movement) ? { movement: window.movement } : {}),
  };
}

/**
 * Per rendered segment, in timeline order: `true` = no dissolve after segment i (and, for the
 * last segment, no fade to black at the end of the video).
 */
export function brollCutAfter(
  segments: readonly { transition?: unknown; src?: unknown; clock?: MovementClock; startFrame?: number; endFrame?: number }[],
  projectDefault: unknown,
): boolean[] {
  return segments.map((segment, i) => {
    const next = segments[i + 1];
    // Two halves sample the same continuous path. A dissolve here would expose the
    // background through two partially transparent copies of the same frame.
    if (segment.clock && next?.clock && segment.src === next.src && segment.endFrame === next.startFrame
      && segment.clock.movement === next.clock.movement && segment.clock.frames === next.clock.frames
      && segment.clock.offset + Number(segment.endFrame) - Number(segment.startFrame) === next.clock.offset) return true;
    return effectiveBrollTransition(segment.transition, projectDefault) === "cut";
  });
}

export const BROLL_MOVEMENTS = ["still", "in", "out", "left", "right", "up"] as const;
export type BrollMovement = (typeof BROLL_MOVEMENTS)[number];
export function isBrollMovement(value: unknown): value is BrollMovement {
  return typeof value === "string" && BROLL_MOVEMENTS.some(m => m === value);
}

export type PictureMovement = {
  movement?: BrollMovement;
  /** Original timeline seconds across a split or an extension. Never accepted from an edit. */
  movementStart?: number;
  movementEnd?: number;
};

export type MovementClock = { movement: BrollMovement; offset: number; frames: number };

export function movementClock(
  window: PictureMovement & { start: number; end: number; timelineAligned?: boolean; fit?: unknown; stillShotCount?: number },
  fps: number,
): MovementClock | undefined {
  if (!isBrollMovement(window.movement) || window.fit === "contain" || window.timelineAligned
    || (window.stillShotCount ?? 1) !== 1) return;
  const tick = (t: number) => Math.ceil(t * fps - 1e-6);
  const start = tick(window.movementStart ?? window.start);
  const end = tick(window.movementEnd ?? window.end);
  const offset = tick(window.start) - start;
  if (![start, end, offset].every(Number.isSafeInteger) || start < 0 || end <= start || end > 86400 * fps) return;
  return { movement: window.movement, offset, frames: end - start };
}

/** Zoom about a fractional point of the centre-covered picture. Shared with the editor. */
export function movementPose(movement: BrollMovement, progress: number) {
  const u = Math.max(0, Math.min(1, progress));
  const scale = movement === "in" ? 1 + 0.78 * u : movement === "out" ? 1.78 - 0.78 * u : movement === "still" ? 1.03 : 1.42;
  const x = movement === "left" ? 0.98 - 0.96 * u : movement === "right" ? 0.02 + 0.96 * u : 0.5;
  const y = movement === "up" ? 0.98 - 0.96 * u : 0.5;
  return { scale, x, y };
}

export function movementAtFrame(clock: MovementClock, frame: number) {
  return movementPose(clock.movement, (clock.offset + frame) / Math.max(1, clock.frames - 1));
}
