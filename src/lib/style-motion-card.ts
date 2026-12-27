import {
  MOTION_TEMPLATE_IDS,
  motionCopyIsCatalogSample,
  fillMotionCatalogCopy,
  motionTemplateEntry,
  planMotionSceneForWindow,
  resolveMotionBrandCiFromPalette,
  splitMeaningfulPhrases,
  type MotionBrandCi,
  type MotionTemplateConfig,
  type MotionTemplateId,
} from "@/lib/motion-broll-catalog";
import { parseAppliedStyleSnapshot } from "@/lib/style-community-contract";
import { motionInsertCopy } from "./motion-insert-copy";
import { narrativeMotionDirection } from "./motion-narrative";
import {
  normalizeStyleCommunityWindowOverrides,
  type StyleCommunityWindowOverrideEntry,
  type StyleCommunityWindowOverrideMap,
} from "@/lib/style-community-window-overrides";

/**
 * Layouts that pass a verdict on what they show — a strike-through, a red cross,
 * a falling chart beside a rising one. Dropped onto an arbitrary script window
 * they would call the customer's first phrase "wrong", so a clip style never
 * places them on its own. A customer can still pick one for a window.
 */
const VERDICT_LAYOUT_TEMPLATES: readonly MotionTemplateId[] = [
  "bento.pricing-verdict",
  "doodle.before-after-split",
  "doodle.chart-vs-reality",
  "paper.evidence-dossier",
];

/**
 * Motion templates a clip style may place by itself. Every template writes its
 * card from the script alone (`verify-style-motion-card` paints all of them and
 * fails on a stray line), so only the verdict layouts stay out.
 */
export const SCRIPT_FILLED_MOTION_CARD_TEMPLATES: readonly MotionTemplateId[] =
  MOTION_TEMPLATE_IDS.filter((id) => !VERDICT_LAYOUT_TEMPLATES.includes(id));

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

/** One decision for stock planning and final placement, including accounts
 * using the legacy (per-caption) stock path. Story/external plans own their cuts. */
export function styleMotionPlan(input: {
  snapshot?: string | null;
  explicitOverrides?: unknown;
  brollDisabled: boolean;
  automaticTimeline: boolean;
}) {
  const card = input.automaticTimeline && !input.brollDisabled
    ? styleMotionCardFromSnapshotJson(input.snapshot) : null;
  const needsWindows = input.automaticTimeline
    && Boolean(card || normalizeStyleCommunityWindowOverrides(input.explicitOverrides));
  return { card, needsWindows };
}

/** Timed captions may break a Thai word into two cards. Use the author's
 * spaces for motion copy only if every spoken character aligns in order.
 * Never move text between windows or fill a silent window from the script. */
export function motionCopyWindows<T extends { text: string }>(windows: readonly T[], script?: string) {
  if (!script?.trim() || !windows.length) return windows;
  const spoken = windows.map(w => w.text.replace(/\s/gu, ""));
  if (spoken.join("") !== script.replace(/\s/gu, "")) return windows;
  let cursor = 0;
  return windows.map((window, index) => {
    let remaining = spoken[index].length;
    if (!remaining) return window;
    const start = cursor;
    while (cursor < script.length && remaining) {
      if (!/\s/u.test(script[cursor])) remaining--;
      cursor++;
    }
    const text = script.slice(start, cursor).trim();
    return text === window.text ? window : { ...window, text };
  });
}

/**
 * What is said while a card is on screen. A card is held ~4 s, usually into the
 * next window, so a thin window reads the one after it as well.
 */
function scriptForCard(
  windows: readonly { text: string }[],
  index: number,
  enoughPhrases: number,
  lastReadableIndex: number,
): { spokenText: string; phrases: string[] } {
  let spokenText = (windows[index]?.text ?? "").trim();
  let phrases = splitMeaningfulPhrases(spokenText, 4, 26);
  if (phrases.length < enoughPhrases && index + 1 <= lastReadableIndex) {
    spokenText = `${spokenText} ${(windows[index + 1]?.text ?? "").trim()}`.trim();
    phrases = splitMeaningfulPhrases(spokenText, 4, 26);
  }
  return { spokenText, phrases };
}

/** The starter of a whole look, untouched since it was picked: the script decides its cards. */
export function wholeClipStarter(overrides: unknown): StyleCommunityWindowOverrideEntry | null {
  const map = normalizeStyleCommunityWindowOverrides(overrides);
  const entry = map?.["0"];
  return entry?.scope === "starter" && Object.keys(map!).length === 1
    && motionCopyIsCatalogSample(entry.motionTemplate) ? entry : null;
}

/** One card, every line of it taken from `spokenText`. */
function cardFromScript(input: {
  templateId: MotionTemplateId;
  windowIndex: number;
  totalWindows: number;
  spokenText: string;
  brandCi: Partial<MotionBrandCi> | undefined;
  /** An earlier card of the same insert carries the heading and this many steps. */
  continued?: boolean;
  stepOffset?: number;
}): MotionTemplateConfig {
  const themeId = motionTemplateEntry(input.templateId).themeId;
  const continued = input.continued === true;
  const copy = motionInsertCopy(input.templateId, input.spokenText, { continued })
    ?? motionInsertCopy(input.templateId, input.spokenText, { continued, crowded: true });
  return planMotionSceneForWindow({
    themeId,
    templateId: input.templateId,
    windowIndex: input.windowIndex,
    totalWindows: input.totalWindows,
    spokenText: input.spokenText,
    brandCi: input.brandCi,
    propsOverride: {
      // "STEP 3/8" counts the windows of a whole motion clip; one card among stock
      // footage is not step three of anything.
      ...(themeId === "cue-step-board" ? { headerText: undefined } : {}),
      ...copy,
      // Without a label the amount is the first thing said. The sentence must not
      // stand above it as one.
      ...(copy?.badgeText && !copy.title ? { subtitle: undefined } : {}),
      ...(input.stepOffset ? { stepOffset: input.stepOffset } : {}),
    },
  });
}

/**
 * Rewrites every picked insert that still carries the catalog's sample text, using
 * what is said in its window. Individually authored fields and visual styling survive.
 * An unedited insert on a window where nothing is said is dropped — the window keeps
 * its normal B-roll rather than showing text the customer never wrote.
 *
 * A starter that runs over several windows is one card told in parts: only the first
 * part has the heading, and steps keep counting.
 */
export function writePickedInsertsFromScript(
  overrides: StyleCommunityWindowOverrideMap | undefined,
  windows: readonly { text: string }[],
): StyleCommunityWindowOverrideMap | undefined {
  if (!overrides) return undefined;
  const out: StyleCommunityWindowOverrideMap = {};
  type Part = { templateId: MotionTemplateId; steps: number };
  let part = null as Part | null;
  for (const [key, entry] of Object.entries(overrides)) {
    if (entry.motionTemplate.copySource === "script" || entry.motionTemplate.props?.copySource === "script") {
      out[key] = entry;
      continue;
    }
    const index = Number(key);
    // A picked insert belongs to this window. Silence must not borrow the next claim.
    const spokenText = (windows[index]?.text ?? "").trim();
    if (!spokenText && motionCopyIsCatalogSample(entry.motionTemplate)) continue;
    const templateId = entry.motionTemplate.templateId;
    const earlier: Part | null = entry.scope === "starter" && part?.templateId === templateId ? part : null;
    const planned = spokenText ? cardFromScript({
      templateId,
      continued: Boolean(earlier),
      stepOffset: earlier?.steps,
      windowIndex: index,
      totalWindows: windows.length,
      spokenText,
      brandCi: entry.motionTemplate.brandCi,
    }) : { ...entry.motionTemplate, props: { copySource: "script" as const } };
    out[key] = { ...entry, motionTemplate: fillMotionCatalogCopy(entry.motionTemplate, planned) };
    if (entry.scope === "starter") {
      part = { templateId, steps: (earlier?.steps ?? 0) + (planned.props?.items?.length ?? 0) };
    }
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

/**
 * Gives the style's motion card one B-roll window and writes its text from
 * what is said there.
 *
 * - An insert the customer picked themselves wins: the style adds no card, and
 *   the picked inserts are written from the script (`writePickedInsertsFromScript`).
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
  clipLook?: MotionBrandCi;
}): StyleCommunityWindowOverrideMap | undefined {
  const explicit = normalizeStyleCommunityWindowOverrides(input.explicitOverrides);
  if (explicit) return writePickedInsertsFromScript(explicit, input.windows);
  const { card, windows } = input;
  if (!card || windows.length < 3) return undefined;

  const headlineEndMs = Math.max(0, input.headlineEndMs);
  const index = windows.findIndex(
    (window, i) => i >= 1 && i < windows.length - 1 && window.startMs >= headlineEndMs,
  );
  if (index < 1) return undefined;

  // The closing window is never borrowed: it is the sign-off, not part of this beat.
  const { spokenText, phrases } = scriptForCard(windows, index, 3, windows.length - 2);
  if (phrases.length < 2) return undefined;

  const themeId = motionTemplateEntry(card.templateId).themeId;
  const story = input.clipLook?.narrative ? input.clipLook.direction
    : narrativeMotionDirection(windows.map(w => w.text).join(" "), card.itemSlug);
  const shared = {
    windowIndex: index,
    totalWindows: windows.length,
    spokenText,
    brandCi: input.clipLook ?? resolveMotionBrandCiFromPalette({
      themeId,
      palette: card.palette ?? input.brandPalette,
      fontFamily: input.fontFamily,
      accentColor: card.palette ? null : input.accentColor,
    }),
  };
  // A featured card is an automatic suggestion. Only picked inserts above
  // are entitled to pin a layout independently of the script.
  const motionTemplate = story
    ? planMotionSceneForWindow({
        ...shared,
        themeId,
        brandCi: { ...shared.brandCi, narrative: true, direction: story },
      })
    : cardFromScript({ ...shared, templateId: card.templateId });

  return {
    [String(index)]: { motionTemplate, itemSlug: card.itemSlug, version: card.version },
  };
}
