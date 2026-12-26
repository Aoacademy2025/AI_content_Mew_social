import { isTitleDirection, TITLE_DIRECTIONS, type HeadlineHookConfig } from "./headline-hook";
import { normalizeFaceBoxes, HEADLINE_SUBTITLE_COLLISION_PERCENT } from "./face-safe-placement";

type OpeningShot = {
  startMs?: number;
  endMs?: number;
  start?: number;
  end?: number;
  brollEnabled?: boolean;
  faceBoxes?: unknown;
};

/** Pick one stable band for the entire opening, including cuts. Never track
 * faces frame by frame or relocate an author's custom placement. */
export function positionOpeningTitle(
  hook: HeadlineHookConfig,
  shots: readonly OpeningShot[] | undefined,
  subtitleTop = 76,
): HeadlineHookConfig {
  if (!hook.enabled || !isTitleDirection(hook.artDirection)
    || TITLE_DIRECTIONS[hook.artDirection].top !== hook.topPercent
    || !Array.isArray(shots) || !shots.length) return hook;

  const faces = shots.flatMap((shot) => {
    if (!shot || shot.brollEnabled === false) return [];
    const start = shot.startMs ?? (shot.start ?? 0) * 1000;
    const end = shot.endMs ?? (shot.end ?? 0) * 1000;
    return start < hook.durationMs && end > 0 ? normalizeFaceBoxes(shot.faceBoxes) : [];
  }).filter((face) => face.x + face.width > 0.06 && face.x < 0.94);
  if (!faces.length) return hook;

  const radius = hook.subheadline ? 17 : 13;
  const overlaps = (center: number) => faces.some((f) =>
    center + radius > f.y * 100 && center - radius < (f.y + f.height) * 100);
  if (!overlaps(hook.topPercent)) return hook;

  const candidates = [16, 20, 25, 30, 35, 40, 44, 48]
    .filter((p) => p >= radius + 3 && Math.abs(subtitleTop - p) >= HEADLINE_SUBTITLE_COLLISION_PERCENT)
    .sort((a, b) => Math.abs(a - hook.topPercent) - Math.abs(b - hook.topPercent));
  const topPercent = candidates.find((p) => !overlaps(p));
  if (topPercent === undefined) return hook;
  return {
    ...hook, topPercent,
    anchor: topPercent > 42 ? "bottom" : "top",
    offsetPercent: topPercent > 42 ? 100 - topPercent : topPercent,
  };
}
