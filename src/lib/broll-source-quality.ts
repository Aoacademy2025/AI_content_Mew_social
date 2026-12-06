/**
 * Pure helpers for picking higher-quality b-roll out of the free stock APIs.
 * Kept separate from the fetch-stock route so they can be unit-tested in isolation
 * (scripts/verify-broll-source-quality.ts).
 */

/**
 * Long side of a clip, CLAMPED to 1920. Used as the HD tiebreaker when two
 * candidates score equally on relevance: prefer the sharper clip, but cap at 1920
 * so anything already ≥Full-HD ranks the same. The clamp matters because Pexels and
 * Pixabay report raw dimensions differently — without it a provider that returns
 * larger raw clips (e.g. Pixabay "large") would always win the tiebreak regardless
 * of real quality. It is load-bearing, not just defensive: the rare Pexels portrait
 * last-resort fallback can still return a >1920 file, and this clamp keeps such a clip
 * from dominating the tiebreak on real quality grounds.
 */
export function clampedLongSide(width?: number, height?: number): number {
  return Math.min(1920, Math.max(width ?? 0, height ?? 0));
}

export type StockVariant = { url?: string; width?: number; height?: number } | undefined;

/**
 * #8 Full-HD resolution floor for Pixabay while respecting #63 (never pull 4K >1920).
 * The render output is 1080×1920. Pixabay `medium` is frequently 360×640 or 540×960,
 * which looks visibly blurry when upscaled 2–3× to 1080×1920. Whenever `medium` is
 * sub-Full-HD (<1080 long side) and `large` offers higher resolution without exceeding
 * 1920px (avoiding 4K 2160×3840 downloads), upgrade to `large`.
 *
 * When dimensions are unknown (0), behaves like the `medium ?? large` fallback.
 */
export function pickPixabayVariant(
  medium: StockVariant,
  large: StockVariant,
): { url: string; width?: number; height?: number } {
  const medLong = Math.max(medium?.width ?? 0, medium?.height ?? 0);
  const lgLong = Math.max(large?.width ?? 0, large?.height ?? 0);
  const useLarge =
    (!medium?.url || (medLong > 0 && medLong < 1080 && lgLong > medLong))
    && !!large?.url
    && ( !medium?.url || (lgLong > 0 && lgLong <= 1920) );
  const chosen = useLarge ? large : (medium ?? large);
  return { url: chosen?.url ?? "", width: chosen?.width, height: chosen?.height };
}

/**
 * Clamp a vision-estimated horizontal subject focal point into [0.0, 1.0].
 * 0.0 = far left, 0.5 = center, 1.0 = far right. Non-numeric values fall back to 0.5.
 */
export function parseVisionFocusX(raw: unknown): number {
  const n = typeof raw === "number" ? raw : Number(raw);
  if (!Number.isFinite(n)) return 0.5;
  return Math.max(0, Math.min(1, n));
}

/**
 * Compute a subject-aware FFmpeg crop+scale filter for reframing a landscape
 * stock clip (width > height) into vertical 9:16 (1080×1920) without losing an
 * off-center subject. Returns `null` when the source is already portrait or
 * dimensions are unknown.
 */
export function buildFocalCropFilter(
  sourceWidth?: number,
  sourceHeight?: number,
  focusX = 0.5,
  targetAspect: "9:16" | "16:9" | "1:1" | "4:5" = "9:16",
): string | null {
  if (targetAspect !== "9:16") return null;
  if (!sourceWidth || !sourceHeight || sourceWidth <= 0 || sourceHeight <= 0) return null;
  if (sourceHeight >= sourceWidth) return null; // already portrait or square

  const clampedFocus = parseVisionFocusX(focusX);
  const rawCropW = Math.floor((sourceHeight * 9) / 16);
  const cropW = Math.max(2, Math.min(sourceWidth, rawCropW - (rawCropW % 2)));
  const cropH = Math.max(2, sourceHeight - (sourceHeight % 2));
  const maxOffset = Math.max(0, sourceWidth - cropW);
  const rawX = Math.round(clampedFocus * sourceWidth - cropW / 2);
  const clampedX = Math.max(0, Math.min(maxOffset, rawX));
  const evenX = clampedX - (clampedX % 2);
  return `crop=${cropW}:${cropH}:${evenX}:0,scale=1080:1920:flags=lanczos:out_range=tv,scale=trunc(iw/2)*2:trunc(ih/2)*2`;
}

/**
 * Quality tiebreak rank across stock providers when relevance scores tie.
 * Higher is preferred: curated R2 vault > Pexels / Coverr HD > Pixabay / Wikimedia / NASA.
 */
export function providerQualityRank(provider?: string): number {
  switch (provider) {
    case "vault":
      return 5;
    case "pexels":
      return 4;
    case "coverr":
      return 4;
    case "pixabay":
      return 2;
    case "wikimedia-video":
      return 2;
    case "nasa-video":
      return 2;
    default:
      return 1;
  }
}
