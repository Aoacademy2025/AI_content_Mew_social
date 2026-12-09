export const HERO_AI_BROLL_FPS = 30;
export const HERO_AI_BROLL_MIN_MOTION_SEC = 5;
export const HERO_AI_BROLL_RENDER_SAFETY_SEC = 1;
export const HERO_AI_BROLL_MAX_WINDOW_SEC = 600;

/** Top of the 2.5–4.5 s shot pacing band: one framing of a still is never held longer. */
export const HERO_AI_BROLL_MAX_SHOT_SEC = 4.5;

/** The most shots one still can be cut into: the longest window in shots of the full limit. */
export const HERO_AI_BROLL_MAX_STILL_SHOTS = Math.ceil(HERO_AI_BROLL_MAX_WINDOW_SEC / HERO_AI_BROLL_MAX_SHOT_SEC);

/** One still shown as `count` framings of the same picture, each `lengthSec` long. */
export type StillShots = { count: number; lengthSec: number };

export type HeroAiWindowGenerationPlanItem = {
  keyword: string;
  sourceIndex: number;
  kenBurnsDurationSec: number;
  /** The framings this still is cut into; null keeps one continuous move. */
  shots: StillShots | null;
};

/**
 * HERO-173: a still that stays on screen longer than the pacing band is shown as several
 * shots of the same picture. The window is split evenly into the fewest shots that keep
 * each one inside the band, and every cut sits on a whole frame.
 */
export function stillShotsForWindow(windowDurationSec: number): StillShots | null {
  if (!Number.isFinite(windowDurationSec) || windowDurationSec <= HERO_AI_BROLL_MAX_SHOT_SEC) return null;
  const window = Math.min(HERO_AI_BROLL_MAX_WINDOW_SEC, windowDurationSec);
  const count = Math.ceil(window / HERO_AI_BROLL_MAX_SHOT_SEC);
  return { count, lengthSec: Math.round((window / count) * HERO_AI_BROLL_FPS) / HERO_AI_BROLL_FPS };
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
  // Off by default: callers outside a script render keep one continuous move per still.
  options: { splitLongStills?: boolean } = {},
): HeroAiWindowGenerationPlanItem[] {
  return keywords.map((keyword, sourceIndex) => ({
    keyword,
    sourceIndex,
    kenBurnsDurationSec: motionDurationForWindow(windowDurationsSec[sourceIndex] ?? 0),
    shots: options.splitLongStills ? stillShotsForWindow(windowDurationsSec[sourceIndex] ?? 0) : null,
  }));
}
