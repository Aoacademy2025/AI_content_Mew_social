import {
  motionTemplateEntry,
  planMotionSceneForWindow,
  resolveMotionBrandCiFromPalette,
  splitMeaningfulPhrases,
  type MotionTemplateId,
} from "@/lib/motion-broll-catalog";
import { parseAppliedStyleSnapshot } from "@/lib/style-community-contract";
import {
  normalizeStyleCommunityWindowOverrides,
  type StyleCommunityWindowOverrideMap,
} from "@/lib/style-community-window-overrides";

/**
 * Motion templates that can be filled from a script window with nothing left
 * over: every Thai line they draw is the customer's own words, and what
 * remains is a neutral label ("TIMELINE", "ERA A").
 *
 * The other templates still draw copy the customer never wrote — a fixed
 * "พิมพ์ สนใจ" call to action, "100% · PRO GRADE", pipeline labels — so they
 * stay out until their own text is fixed. `verify-style-motion-card` paints
 * each entry here and fails if a stray line appears.
 */
export const SCRIPT_FILLED_MOTION_CARD_TEMPLATES = [
  "paper.chronicle-timeline",
  "paper.headline-highlighter",
  "paper.quote-stamp",
  "bento.era-versus-card",
] as const satisfies readonly MotionTemplateId[];

const SCRIPT_FILLED = new Set<MotionTemplateId>(SCRIPT_FILLED_MOTION_CARD_TEMPLATES);

export type StyleMotionCard = {
  templateId: MotionTemplateId;
  itemSlug: string;
  version: string;
  /** The style's palette, or `null` when the customer chose their brand colours. */
  palette: readonly string[] | null;
};

/**
 * The motion card an applied clip style shows in its preview clip.
 *
 * Read from the snapshot frozen at apply time, never from the live catalog.
 * `null` for motion-heavy styles (every window is already a motion scene),
 * for styles with no script-fillable featured card, and for anything unreadable.
 */
export function styleMotionCardFromSnapshotJson(
  json: string | null | undefined,
): StyleMotionCard | null {
  const snapshot = parseAppliedStyleSnapshot(json);
  if (!snapshot || snapshot.recipe.kind !== "clip_style") return null;
  const recipe = snapshot.recipe;
  if (recipe.brollStrategy === "motion_heavy") return null;
  const templateId = recipe.featuredMotionTemplateIds.find((id) => SCRIPT_FILLED.has(id));
  if (!templateId) return null;
  return {
    templateId,
    itemSlug: snapshot.itemSlug,
    version: snapshot.version,
    palette: snapshot.useBrandColorsOverride ? null : [...recipe.palette],
  };
}

type CardWindow = { startMs: number; endMs: number; text: string };

/**
 * Gives the style's motion card one B-roll window and writes its text from
 * what is said there.
 *
 * - An insert the customer picked themselves wins: the map is returned as is.
 * - The card takes the first window that starts once the headline has left
 *   the screen, never the opening hook and never the closing window.
 * - A window with too little to say gets no card — sample text must never
 *   stand in for the script.
 */
export function placeStyleMotionCard(input: {
  card: StyleMotionCard | null;
  windows: readonly CardWindow[];
  headlineEndMs: number;
  explicitOverrides?: unknown;
  brandPalette?: readonly string[] | null;
  fontFamily?: string | null;
  accentColor?: string | null;
}): StyleCommunityWindowOverrideMap | undefined {
  const explicit = normalizeStyleCommunityWindowOverrides(input.explicitOverrides);
  if (explicit) return explicit;
  const { card, windows } = input;
  if (!card || windows.length < 3) return undefined;

  const headlineEndMs = Math.max(0, input.headlineEndMs);
  const index = windows.findIndex(
    (window, i) => i >= 1 && i < windows.length - 1 && window.startMs >= headlineEndMs,
  );
  if (index < 1) return undefined;

  // The card is held ~4 s, usually into the next window, so read both when one is thin.
  let phrases = splitMeaningfulPhrases(windows[index]!.text, 4, 26);
  let spokenText = windows[index]!.text;
  if (phrases.length < 3 && index + 1 < windows.length - 1) {
    spokenText = `${spokenText} ${windows[index + 1]!.text}`;
    phrases = splitMeaningfulPhrases(spokenText, 4, 26);
  }
  if (phrases.length < 2) return undefined;

  const themeId = motionTemplateEntry(card.templateId).themeId;
  const motionTemplate = planMotionSceneForWindow({
    themeId,
    templateId: card.templateId,
    windowIndex: index,
    totalWindows: windows.length,
    spokenText,
    brandCi: resolveMotionBrandCiFromPalette({
      themeId,
      palette: card.palette ?? input.brandPalette,
      fontFamily: input.fontFamily,
      accentColor: card.palette ? null : input.accentColor,
    }),
    propsOverride: {
      title: phrases[0],
      items: phrases.length >= 3 ? phrases.slice(1) : phrases,
    },
  });

  return {
    [String(index)]: { motionTemplate, itemSlug: card.itemSlug, version: card.version },
  };
}
