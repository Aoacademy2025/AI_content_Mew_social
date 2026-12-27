import type { HeadlineHookConfig } from "./headline-hook";
import { compactStatValue, findActiveStatCard, isAmbiguousStatCaption, STAT_CARD_DEFAULT_TOP_PERCENT, type StatCardItem } from "./stat-cards";

const compact = (text: string) => text.replace(/[\s\u200B\u2060]/gu, "");

/** Return null only while the overlay already presents the entire caption.
 * Never drop a caption from the timeline or change the fast burn master indices. */
export function overlayCaptionTop(
  text: string,
  topPercent: number,
  timeMs: number,
  cards?: readonly StatCardItem[],
  hook?: HeadlineHookConfig | null,
): number | null {
  if (hook?.enabled && hook.preset === "viral" && !hook.artDirection && timeMs < hook.durationMs) {
    const caption = compact(text);
    const title = compact(hook.headline);
    const sub = compact(hook.subheadline ?? "");
    if (caption && (caption === title || caption === sub || caption === title + sub)) return null;
  }

  const card = cards?.length ? findActiveStatCard(cards, timeMs) : null;
  if (!card) return topPercent;
  if (!card.labelText.endsWith("…") && !isAmbiguousStatCaption(text)) {
    const label = compact(card.labelText);
    const source = compact(text).replace(/(?:เปอร์เซ็นต์|percent)(?![A-Za-z])/giu, "%");
    if (source === label || compactStatValue(text) === card.valueText) return null;
    // Re-extracting the card drops punctuation. Require all remaining
    // characters, including qualifiers, to appear on the rendered label.
    const at = source.indexOf(card.valueText);
    if (at >= 0 && source.slice(0, at) + source.slice(at + card.valueText.length) === label) return null;
  }
  // An abbreviated label or overlapping dialogue still needs a readable caption.
  const center = card.topPercent ?? STAT_CARD_DEFAULT_TOP_PERCENT;
  if (Math.abs(topPercent - center) < 24) {
    return center > 50 || (center === 50 && topPercent < center) ? 22 : 78;
  }
  return topPercent;
}
