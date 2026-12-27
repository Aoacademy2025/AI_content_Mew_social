import type { SubPreset, SubTextEffect } from "./types";
import { renderSubtitle } from "@/remotion/renderSubtitle";
import type { RelativeWordTiming } from "@/remotion/renderSubtitle";
import type { Look } from "@/lib/look";

/**
 * Render subtitle text with a given preset style for the editor preview.
 *
 * THIS WRAPS THE SAME `renderSubtitle` FUNCTION THE REMOTION RENDER USES.
 * What the user sees in preview is exactly what gets burned into the MP4.
 *
 * Old signature is preserved so existing callers don't have to change.
 *
 * @param scale  multiplier on font size to fit the preview viewport
 *               (full render = 1; small preview overlay = 200/1080 etc.)
 */
export function renderSubEl(
  text: string,
  color: string,
  accentColor: string,
  isAccent: boolean,
  preset: SubPreset,
  fontFamily: string,
  fontSizePx: number,
  fontWeight: number,
  scale = 1,
  textEffect: SubTextEffect = "pop",
  // Pass a live frame + the caption's total duration (in frames) to drive the
  // frame-based effects (glow-pulse / highlight / karaoke / typewriter) in the
  // preview. Default frame = -1 = the resting/fully-visible look (entrance skipped),
  // so static callers (style/font cards) never render the text at opacity 0.
  frame = -1,
  captionDurFrames = 1,
  shadow = false,
  outline = false,
  outlineSize = 2,
  highlightKeywords = false,
  // When each word is said, in frames from the start of this caption, as the burn gets it.
  wordTimings?: readonly RelativeWordTiming[],
  pointNumber?: number,
  look?: Look,
): React.ReactNode {
  // The Remotion renderer expects the final pixel size; scale it here so the
  // preview overlay (e.g. 260/1080 phone frame) matches what gets rendered at 1080.
  // The unscaled fontSizePx still goes along as lineBudgetSize: the display line break
  // must be budgeted from the 1080-frame size the burn uses, or the preview never breaks
  // where the export does (PR-A review B1).
  const scaledSize = Math.max(1, Math.round(fontSizePx * scale));
  const effectiveColor = isAccent && !highlightKeywords ? accentColor : color;
  return renderSubtitle(
    text,
    effectiveColor,
    scaledSize,
    isAccent,
    preset,
    fontFamily,
    fontWeight,
    frame,
    captionDurFrames,
    textEffect,
    accentColor,
    { shadow, outline, outlineSize, lineBudgetSize: fontSizePx, highlightKeywords, wordTimings, pointNumber, look },
  );
}
