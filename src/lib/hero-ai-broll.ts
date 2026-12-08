export const HERO_AI_BROLL_FPS = 30;
export const HERO_AI_BROLL_MIN_MOTION_SEC = 5;
export const HERO_AI_BROLL_RENDER_SAFETY_SEC = 1;
export const HERO_AI_BROLL_MAX_WINDOW_SEC = 600;

/** Top of the 2.5–4.5 s shot pacing band: one framing of a still is never held longer. */
export const HERO_AI_BROLL_MAX_SHOT_SEC = 4.5;

export type HeroAiWindowGenerationPlanItem = {
  keyword: string;
  sourceIndex: number;
  kenBurnsDurationSec: number;
  /** Seconds into the clip where the still cuts to its second framing; null keeps one move. */
  secondShotAtSec: number | null;
};

/**
 * HERO-173: a still that stays on screen longer than the pacing band is shown as two shots
 * of the same picture. The cut sits in the middle of the window, on a whole frame.
 */
export function secondShotAtSecForWindow(windowDurationSec: number): number | null {
  if (!Number.isFinite(windowDurationSec) || windowDurationSec <= HERO_AI_BROLL_MAX_SHOT_SEC) return null;
  const window = Math.min(HERO_AI_BROLL_MAX_WINDOW_SEC, windowDurationSec);
  return Math.round((window / 2) * HERO_AI_BROLL_FPS) / HERO_AI_BROLL_FPS;
}

function motionDurationForWindow(windowDurationSec: number): number {
  const safeWindowDuration = Number.isFinite(windowDurationSec) && windowDurationSec > 0
    ? Math.min(HERO_AI_BROLL_MAX_WINDOW_SEC, windowDurationSec)
    : 0;
  const required = Math.max(
    HERO_AI_BROLL_MIN_MOTION_SEC,
    safeWindowDuration + HERO_AI_BROLL_RENDER_SAFETY_SEC,
  );
  return Math.ceil(required * HERO_AI_BROLL_FPS) / HERO_AI_BROLL_FPS;
}

/**
 * Auto Hero AI Image owns one generated asset per semantic B-roll window.
 * The plan never silently clamps or samples the window list: billing preflight
 * decides whether all images can be afforded before any provider job starts.
 */
export function planHeroAiWindowGeneration(
  keywords: string[],
  windowDurationsSec: number[],
  // Off by default: chapters whose count the customer chose keep one continuous move.
  options: { splitLongStills?: boolean } = {},
): HeroAiWindowGenerationPlanItem[] {
  return keywords.map((keyword, sourceIndex) => ({
    keyword,
    sourceIndex,
    kenBurnsDurationSec: motionDurationForWindow(windowDurationsSec[sourceIndex] ?? 0),
    secondShotAtSec: options.splitLongStills
      ? secondShotAtSecForWindow(windowDurationsSec[sourceIndex] ?? 0)
      : null,
  }));
}
