import { DEFAULT_HEADLINE_HOOK_TOP_PERCENT, isTitleDirection, TITLE_DIRECTIONS, type HeadlineHookConfig } from "./headline-hook";
import { HEADLINE_SUBTITLE_COLLISION_PERCENT } from "./face-safe-placement";
import { facesDuringOverlay, overlayFaceZones, type OverlayShot } from "./overlay-face-zones";

/** Pick one stable band for the entire opening, including cuts. Never track
 * faces frame by frame or relocate an author's custom placement. */
export function positionOpeningTitle(
  hook: HeadlineHookConfig,
  shots: readonly OverlayShot[] | undefined,
  subtitleTop: number | null = 76,
): HeadlineHookConfig {
  const autoPill = hook.preset === "viral" && !hook.artDirection && !hook.anchor
    && hook.offsetPercent === undefined && hook.topPercent === DEFAULT_HEADLINE_HOOK_TOP_PERCENT;
  const autoDirection = isTitleDirection(hook.artDirection)
    && TITLE_DIRECTIONS[hook.artDirection].top === hook.topPercent;
  if (!hook.enabled || !(autoPill || autoDirection) || !shots?.length) return hook;

  const faces = facesDuringOverlay(overlayFaceZones(shots), 0, hook.durationMs);
  if (!faces.length) return hook;

  const radius = autoPill ? 13 : hook.subheadline ? 17 : 13;
  const overlaps = (center: number) => faces.some((f) =>
    center + radius > f.y * 100 && center - radius < (f.y + f.height) * 100);
  if (!overlaps(hook.topPercent)) return hook;

  const candidates = [16, 20, 25, 30, 35, 40, 44, 48, ...(autoPill ? [54, 60, 66, 72] : [])]
    .filter((p) => p >= radius + 3 && (autoPill && subtitleTop === null
      || Math.abs((subtitleTop ?? 76) - p) >= HEADLINE_SUBTITLE_COLLISION_PERCENT))
    .sort((a, b) => Math.abs(a - hook.topPercent) - Math.abs(b - hook.topPercent));
  const topPercent = candidates.find((p) => !overlaps(p));
  if (topPercent === undefined) return hook;
  return {
    ...hook, topPercent,
    anchor: topPercent > 42 ? "bottom" : "top",
    offsetPercent: topPercent > 42 ? 100 - topPercent : topPercent,
  };
}
