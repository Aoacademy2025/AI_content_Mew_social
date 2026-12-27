/**
 * Titles and caption designs made or restyled today carry this number as `look`. One without it
 * was saved before the number existed and is drawn, placed and timed as it was then.
 */
export const CURRENT_LOOK = 2;
export type Look = typeof CURRENT_LOOK;

export const isCurrentLook = (value: unknown): value is Look => value === CURRENT_LOOK;

/** `look` as an optional field, for the places that rebuild a saved object field by field. */
export const lookField = (value: unknown): { look?: Look } => (isCurrentLook(value) ? { look: CURRENT_LOOK } : {});

/** A finished clip from before looks were numbered: it opens and exports with the captions and title it had. */
export const isFirstLookClip = (preview: { config?: unknown } | null | undefined): boolean =>
  Boolean(preview?.config) && !isCurrentLook((preview!.config as { look?: unknown }).look);

let firstLookDepth = 0;

/** True while the text of a design without `look` is laid out: later word lists stay out of it. */
export const isFirstLookText = () => firstLookDepth > 0;

/** Runs a synchronous drawing or formatting step with the word rules that design was saved under. */
export function withLookText<T>(look: unknown, draw: () => T): T {
  if (isCurrentLook(look)) {
    if (!firstLookDepth) return draw();
    const depth = firstLookDepth;
    firstLookDepth = 0;
    try { return draw(); } finally { firstLookDepth = depth; }
  }
  firstLookDepth++;
  try { return draw(); } finally { firstLookDepth--; }
}
