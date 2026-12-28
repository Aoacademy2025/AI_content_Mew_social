import {
  MOTION_TEMPLATE_IDS,
  buildMotionBrollUri,
  motionCopyIsCatalogSample,
  fillMotionCatalogCopy,
  motionTemplateEntry,
  normalizeMotionTemplateConfig,
  planMotionSceneForWindow,
  resolveMotionBrandCiFromPalette,
  splitMeaningfulPhrases,
  type MotionBrandCi,
  type MotionTemplateConfig,
  type MotionTemplateId,
} from "@/lib/motion-broll-catalog";
import { parseAppliedStyleSnapshot } from "@/lib/style-community-contract";
import {
  CALL_TO_ACTION, asks, beatCopy, cardBeats, layoutFor, motionInsertCopy, phrasesInTitle, spokenKey, spokenPhrases, startsAnew, sureInsert, wholePhrases,
  type Beat, type InsertWindow, type PhraseClock,
} from "./motion-insert-copy";
import { motionAction, motionSubject } from "@/remotion/MotionAction";
import { clipArtSubject } from "@/remotion/clip-art-subject";
import { checklistMarks, marksInScript, otherCount } from "./spoken-list";
import { isFirstLookText } from "./look";
import { chatVoices } from "./chat-voices";
import { narrativeMotionDirection, type NarrativeMotionDirection } from "./motion-narrative";
import {
  normalizeStyleCommunityWindowOverrides,
  type StyleCommunityWindowOverrideEntry,
  type StyleCommunityWindowOverrideMap,
} from "@/lib/style-community-window-overrides";

/**
 * Layouts that pass a verdict on what they show — a strike-through, a red cross,
 * a falling chart beside a rising one. Dropped onto an arbitrary script window
 * they would call the customer's first phrase "wrong". A clip style uses the two
 * before/after ones only for something the script says has changed, the others never.
 * A customer can still pick one for a window.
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

/** Before/after layouts: right for a change, wrong for anything else. */
const CHANGE_LAYOUTS = new Set<MotionTemplateId>(["bento.pricing-verdict", "doodle.before-after-split"]);
const COMPARISON_LAYOUTS = new Set<MotionTemplateId>(["cue.before-after-split", "bento.era-versus-card"]);

export type StyleMotionCard = {
  templateId: MotionTemplateId;
  /** Every featured layout the script may call for, in the style's own order. */
  templateIds?: readonly MotionTemplateId[];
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
    templateIds: recipe.featuredMotionTemplateIds.filter((id) => SCRIPT_FILLED.has(id) || CHANGE_LAYOUTS.has(id)),
    itemSlug: snapshot.itemSlug,
    version: snapshot.version,
    palette: snapshot.useBrandColorsOverride ? null : [...recipe.palette],
  };
}

/** In a clip made of motion cards, two things compared deserve one picture that holds both. */
function comparisonCardFromSnapshotJson(json: string | null | undefined): StyleMotionCard | null {
  const snapshot = parseAppliedStyleSnapshot(json);
  if (snapshot?.recipe.kind !== "clip_style" || snapshot.recipe.brollStrategy !== "motion_heavy") return null;
  const templateIds = snapshot.recipe.featuredMotionTemplateIds.filter((id) => COMPARISON_LAYOUTS.has(id));
  return templateIds.length ? {
    templateId: templateIds[0], templateIds,
    itemSlug: snapshot.itemSlug, version: snapshot.version,
    palette: snapshot.useBrandColorsOverride ? null : [...snapshot.recipe.palette],
  } : null;
}

type CardWindow = { startMs: number; endMs: number; text: string; torn?: boolean };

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
  const picked = Boolean(normalizeStyleCommunityWindowOverrides(input.explicitOverrides));
  const comparison = input.automaticTimeline && !picked ? comparisonCardFromSnapshotJson(input.snapshot) : null;
  return { card, comparison, picked, needsWindows: input.automaticTimeline && (picked || Boolean(card)) };
}

const tellsStory = (card: StyleMotionCard, text: string, look: MotionBrandCi | undefined): NarrativeMotionDirection | undefined =>
  look?.narrative ? look.direction as NarrativeMotionDirection : narrativeMotionDirection(text, card.itemSlug);

/** What a card in this look can really draw. Without a picture of its own it shows a blank page. */
const drawnBy = (look: MotionBrandCi | undefined) => (text: string) => Boolean(look?.direction
  && (motionAction(look.direction, text) ?? motionSubject(look.direction, text)));

const drawnInStory = (story: NarrativeMotionDirection) => (text: string) =>
  Boolean(story === "editorial" ? motionAction(story, text) ?? motionSubject(story, text) : clipArtSubject(story, text));

/** A story card is one scene under the words that tell it, so it needs something to draw. */
const storyBeats = (phrases: readonly string[], draws: (text: string) => boolean): Beat[] =>
  phrases.flatMap((phrase, i) => i > 0 && draws(phrase) && !CALL_TO_ACTION.test(phrase) ? [{ from: i, to: i + 1 }] : []);

/** What one scene can stand for. More would be a paragraph, and an answer never stands beside its question. */
const STORY_CHARS = 120;
const oneScene = (phrases: readonly string[], draws: (text: string) => boolean) =>
  phrases.join(" ").length <= STORY_CHARS && draws(phrases.join(" ")) && !phrases.slice(0, -1).some((phrase) => asks(phrase));

/** Long enough to read, short enough to stay a beat. */
const CARD_MIN_MS = 4_000;
/** The shortest piece away from a presenter. */
const PRESENTER_CARD_MIN_MS = 3_000;
const CARD_MAX_MS = 9_000;
/** A card is held at least 4.2 s. In a window much shorter than that it would stay for other words. */
const FIXED_WINDOW_MIN_MS = 3_500;
/** Two amounts or two sides are one picture, however long it takes to say them. */
const BUILDING_CARD_MAX_MS = 12_000;

const HEADLINE_OVERLAP_MS = 1_000;

type StyleCardPlace = { templateId: MotionTemplateId; from: number; to: number; startMs: number; endMs: number; story?: NarrativeMotionDirection };

/**
 * Where the style's card belongs, on whole phrases. Null keeps the footage: that is the answer
 * whenever the script says nothing the style's layouts are made for.
 */
function styleCardPlace(input: {
  card: StyleMotionCard | null;
  clock: PhraseClock | null;
  headlineEndMs: number;
  /** The headline stands above the picture, so a card that builds up may already be there. */
  headlineOnTop: boolean;
  /** Anything shorter than this next to the card is a flash. */
  minRestMs: number;
  clipLook?: MotionBrandCi;
  /** What the title on screen says, so the card can bring something else. */
  title?: string;
  /** A presenter opens and closes the clip in person. */
  keepEnds?: boolean;
  story?: NarrativeMotionDirection;
  accepts?: (place: StyleCardPlace) => boolean;
}): StyleCardPlace | null {
  const { card, clock, minRestMs, story } = input;
  if (!card || !clock) return null;
  const minCardMs = input.keepEnds ? PRESENTER_CARD_MIN_MS : CARD_MIN_MS;
  const { phrases, at } = clock;
  const count = phrases.length;
  const draws = story ? drawnInStory(story) : drawnBy(input.clipLook);
  // A headline above the picture may still be leaving while the card arrives under it.
  const opensAtMs = Math.max(minRestMs, input.headlineEndMs - (input.headlineOnTop ? HEADLINE_OVERLAP_MS : 0));

  const settle = (templateId: MotionTemplateId, beat: Beat): StyleCardPlace | null => {
    let { from, to } = beat;
    const opens = Boolean(beat.builds) && input.headlineOnTop && !input.keepEnds;
    const closes = beat.closes || Boolean(beat.builds) && !input.keepEnds;
    const free = (i: number) => i === 0 ? opens : at[i] >= opensAtMs;
    const ends = (i: number) => i === count ? closes : at[count] - at[i] >= minRestMs;
    const neutral = (i: number) => !CALL_TO_ACTION.test(phrases[i]) && (!draws(phrases[beat.from]) || !draws(phrases[i]));
    // A number keeps its own words above it, and a statement ends before the next one begins.
    const whole = (from: number, to: number) => story || sureInsert(templateId, phrases.slice(from, to).join(" "));
    const goesOn = (i: number) => templateId !== "paper.quote-stamp" || !startsAnew(phrases[i]);
    while (!free(from) || !ends(to) || at[to] - at[from] < minCardMs) {
      if (!free(from)) {
        if (!opens || from === 0) return null;
        from--;
      } else if (!ends(to)) {
        if (to === count || beat.edge === "end" || !neutral(to) || !goesOn(to)) return null;
        to++;
      } else if (from > 0 && beat.edge !== "start" && free(from - 1) && neutral(from - 1) && whole(from - 1, to)) from--;
      else if (to < count && beat.edge !== "end" && neutral(to) && goesOn(to) && (to + 1 < count || closes)) to++;
      else return null;
    }
    if (at[to] - at[from] > (beat.builds ? BUILDING_CARD_MAX_MS : CARD_MAX_MS)) return null;
    const place = { templateId, from, to, startMs: at[from], endMs: at[to], ...(story ? { story } : {}) };
    const own = phrases.slice(from, to);
    return (story ? oneScene(own, draws) : beatCopy(templateId, own.join(" "), draws))
      && (!input.accepts || input.accepts(place)) ? place : null;
  };
  const said = phrasesInTitle(phrases, input.title);
  for (const templateId of story ? [card.templateId] : card.templateIds ?? [card.templateId]) {
    for (const beat of story ? storyBeats(phrases, draws) : cardBeats(templateId, phrases, draws, said)) {
      const place = settle(templateId, beat);
      if (place) return place;
    }
  }
  return null;
}

type Caption = { startMs: number; endMs: number; text: string };
type CardAt = { index: number; templateId: MotionTemplateId; story?: NarrativeMotionDirection };

const captionsIn = (captions: readonly Caption[], startMs: number, endMs: number) =>
  captions.flatMap((caption, index) => {
    const middle = (caption.startMs + caption.endMs) / 2;
    return middle >= startMs && middle < endMs ? [{ ...caption, index }] : [];
  });

/** The timeline with the card on its phrases and what is around it cut to fit. */
function windowsAroundCard(input: {
  place: StyleCardPlace;
  clock: PhraseClock;
  captions: readonly Caption[];
  cut: (captions: Caption[], endMs: number, text: string) => InsertWindow[];
}): { windows: InsertWindow[]; index: number } | null {
  const { place, clock, captions } = input;
  const said = (from: number, to: number) => clock.phrases.slice(from, to).join(" ");
  const around = (startMs: number, endMs: number, text: string): InsertWindow[] | null => {
    if (endMs <= startMs) return [];
    const inside = captionsIn(captions, startMs, endMs);
    if (!inside.length) return null;
    const windows = input.cut(inside.map((caption) => ({
      text: caption.text,
      startMs: Math.max(0, caption.startMs - startMs),
      endMs: Math.min(endMs, caption.endMs) - startMs,
    })), endMs - startMs, text);
    return windows.length ? windows.map((window) => ({
      ...window,
      startMs: window.startMs + startMs, endMs: window.endMs + startMs,
      captionStartIdx: inside[window.captionStartIdx]?.index ?? inside[0].index,
      captionEndIdx: inside[window.captionEndIdx]?.index ?? inside[inside.length - 1].index,
    })) : null;
  };
  const before = around(0, place.startMs, said(0, place.from));
  const after = around(place.endMs, clock.at[clock.at.length - 1], said(place.to, clock.phrases.length));
  if (!before || !after) return null;
  const inside = captionsIn(captions, place.startMs, place.endMs);
  return {
    index: before.length,
    windows: [...before, {
      startMs: place.startMs, endMs: place.endMs,
      captionStartIdx: inside[0]?.index ?? 0, captionEndIdx: inside[inside.length - 1]?.index ?? 0,
      text: said(place.from, place.to),
    }, ...after],
  };
}

/** Same number as the shortest automatic B-roll shot. */
const FOOTAGE_REST_MS = 2_500;
/** Cards on both sides of a cut are read at once, there is no picture to take in first. */
const CARD_REST_MS = 1_500;
/** A presenter may stay a little shorter: the same face returns after the card. */
const PRESENTER_REST_MS = 2_000;

/**
 * The style's card on a clip whose cuts are still free: it starts and ends with the phrases it
 * shows, and the footage is planned around it. `at` says which window it got. When the script
 * gives the card nothing to show there is no card and the footage keeps its own cuts.
 * Clips whose cuts are not ours to move go on to `placeStyleMotionCard`.
 */
export function planStyleCard<W extends InsertWindow>(input: {
  card: StyleMotionCard | null;
  /** A clip made of motion cards: only two things compared get a card of their own. */
  comparison?: StyleMotionCard | null;
  windows: readonly W[];
  /** The customer chose the inserts or the number of pictures, or pictures wait for these cuts. */
  fixed: boolean;
  clock: PhraseClock | null;
  captions: readonly Caption[];
  headlineEndMs: number;
  headlineOnTop: boolean;
  title?: string;
  clipLook?: MotionBrandCi;
  cut: (captions: Caption[], endMs: number, text: string) => InsertWindow[];
}): { card: StyleMotionCard | null; windows: readonly InsertWindow[]; at?: CardAt } {
  const { clock, captions } = input;
  const card = input.card ?? input.comparison ?? null;
  const unchanged = { card: input.card, windows: input.windows };
  if (!card || input.fixed || !clock || isFirstLookText()) return unchanged;
  const around = (place: StyleCardPlace) => {
    const plan = windowsAroundCard({ place, clock, captions, cut: input.cut });
    // More shots than before would order more pictures than the clip was priced for.
    return plan && plan.windows.length <= Math.max(1, input.windows.length) ? plan : null;
  };
  const place = styleCardPlace({
    card, clock, clipLook: input.clipLook, minRestMs: input.card ? FOOTAGE_REST_MS : CARD_REST_MS,
    story: input.card ? tellsStory(card, clock.phrases.join(" "), input.clipLook) : undefined,
    headlineEndMs: input.headlineEndMs, headlineOnTop: input.headlineOnTop, title: input.title,
    accepts: (candidate) => around(candidate) !== null,
  });
  const plan = place && around(place);
  return plan
    ? { card, windows: plan.windows, at: { index: plan.index, templateId: place.templateId, story: place.story } }
    : { card: null, windows: input.windows };
}

/**
 * The style's card on a clip with a presenter, who opens it and nearly always closes it. The card takes over one
 * of the pieces that already leave the presenter, or is the only one in a clip too short for
 * footage. Null leaves the clip as it was planned.
 */
export function planPresenterCard(input: {
  card: StyleMotionCard | null;
  clock: PhraseClock | null;
  captions: readonly Caption[];
  windows: readonly InsertWindow[];
  headlineEndMs: number;
  headlineOnTop: boolean;
  title?: string;
  clipLook?: MotionBrandCi;
  /** The first piece away from the presenter must stay footage. */
  keepFirstPiece?: boolean;
}): { windows: InsertWindow[]; at: CardAt } | null {
  const { card, clock, captions } = input;
  if (!card || !clock) return null;
  const take = (place: StyleCardPlace) => {
    const { startMs, endMs } = place;
    const closes = place.to === clock.phrases.length;
    const windows = input.windows.length === 1
      ? [0, 1, 2].map(() => ({ ...input.windows[0] }))
      : input.windows.map((window) => ({ ...window }));
    const index = input.windows.length === 1 ? 1 : windows.findIndex((window, i) =>
      i % 2 === 1 && (i > 1 || !input.keepFirstPiece)
      && window.startMs < endMs && window.endMs > startMs
      && startMs - windows[i - 1].startMs >= PRESENTER_REST_MS
      && (closes || (windows[i + 1]?.endMs ?? 0) - endMs >= PRESENTER_REST_MS));
    if (index < 0) return null;
    windows[index - 1].endMs = startMs;
    if (closes) windows.length = index + 1;
    else windows[index + 1].startMs = endMs;
    Object.assign(windows[index], { startMs, endMs });
    for (const window of windows.slice(index - 1, index + 2)) {
      const inside = captionsIn(captions, window.startMs, window.endMs);
      window.text = window === windows[index] ? clock.phrases.slice(place.from, place.to).join(" ")
        : inside.map((caption) => caption.text.trim()).join(" ");
      if (inside.length) {
        window.captionStartIdx = inside[0].index;
        window.captionEndIdx = inside[inside.length - 1].index;
      }
    }
    return { windows, at: { index, templateId: place.templateId, story: place.story } };
  };
  const place = styleCardPlace({
    card, clock, clipLook: input.clipLook, minRestMs: PRESENTER_REST_MS, keepEnds: true,
    story: tellsStory(card, clock.phrases.join(" "), input.clipLook),
    headlineEndMs: input.headlineEndMs, headlineOnTop: input.headlineOnTop, title: input.title,
    accepts: (candidate) => take(candidate) !== null,
  });
  return place && take(place);
}

/**
 * What stock found, with the card itself in the window that a card covers. Footage is trimmed
 * and swapped to keep the pace of the clip; a card has to stay as long as its words.
 */
export function stockWithCards(
  results: readonly unknown[],
  overrides: StyleCommunityWindowOverrideMap | undefined,
  windows: readonly { startMs: number; endMs: number }[],
): unknown[] {
  const rows = results.map((result, i) => {
    const own = (result as { sourceIndex?: unknown } | null)?.sourceIndex;
    return { at: Number.isInteger(own) ? Number(own) : i, result };
  });
  const cards = Object.entries(overrides ?? {}).flatMap(([key, { motionTemplate }]) => {
    const at = Number(key);
    const window = windows[at];
    if (!window) return [];
    const src = buildMotionBrollUri(motionTemplate.templateId);
    return [{ at, result: {
      sourceIndex: at, videoUrl: src, localUrl: src, provider: "motion", motionTemplate,
      duration: Math.max(6, Math.ceil((window.endMs - window.startMs) / 1_000) + 1),
      assetMeta: { provider: "motion", assetId: motionTemplate.templateId },
      selectionReason: "style_community_motion_override",
    } }];
  });
  if (!cards.length) return [...results];
  const covered = new Set(cards.map((card) => card.at));
  return [...rows.filter((row) => !covered.has(row.at)), ...cards]
    .sort((a, b) => a.at - b.at).map((row) => row.result);
}

/** Timed captions may break a Thai word into two cards. Use the author's
 * spaces for motion copy only if every spoken character aligns in order.
 * Never move text between windows or fill a silent window from the script.
 * `torn`: the window starts or ends inside a phrase of the author. */
export function motionCopyWindows<T extends { text: string }>(windows: readonly T[], script?: string): readonly (T & { torn?: boolean })[] {
  if (!script?.trim() || !windows.length) return windows;
  const spoken = windows.map(w => w.text.replace(/\s/gu, ""));
  if (spoken.join("") !== script.replace(/\s/gu, "")) return windows;
  let cursor = 0;
  const whole = isFirstLookText() ? null : wholePhrases(windows, script);
  return windows.map((window, index) => {
    let remaining = spoken[index].length;
    if (!remaining) return window;
    const torn = whole?.[index] === false;
    const start = cursor;
    while (cursor < script.length && remaining) {
      if (!/\s/u.test(script[cursor])) remaining--;
      cursor++;
    }
    const text = script.slice(start, cursor).trim();
    return text === window.text && !torn ? window : { ...window, text, ...(torn ? { torn } : {}) };
  });
}

/**
 * How a clip from before looks were numbered fills its card: a thin window reads the
 * one after it as well.
 */
function firstLookScript(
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

/** The layouts that can stand a number beside a row. */
const NUMBERS_ROWS = new Set<MotionTemplateId>(["cue.step-checklist", "paper.headline-highlighter", "paper.evidence-dossier"]);

/** Who says each message, when the script quotes somebody. */
function voicesOf(script: string, items: readonly string[]): string[] | undefined {
  const phrases = spokenPhrases(script);
  const voices = chatVoices(phrases, (phrase) => CALL_TO_ACTION.test(phrase) || startsAnew(phrase));
  if (!voices) return undefined;
  let next = 0;
  return items.map((item) => {
    const at = phrases.findIndex((phrase, i) => i >= next && spokenKey(item).startsWith(spokenKey(phrase)));
    if (at < 0) return "note";
    next = at + 1;
    return voices[at];
  });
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
  /** All that is said, when this card is one part of it. */
  script?: string;
}): MotionTemplateConfig {
  const themeId = motionTemplateEntry(input.templateId).themeId;
  const continued = input.continued === true;
  const copy = isFirstLookText() ? undefined : motionInsertCopy(input.templateId, input.spokenText, { continued })
    ?? motionInsertCopy(input.templateId, input.spokenText, { continued, crowded: true });
  // "5 อย่าง" over three rows: numbers would say that these are all of them.
  const uncounted = copy?.items && !continued && otherCount(input.spokenText, copy.items.length) ? copy.items.map(() => "") : undefined;
  const rowMarks = copy?.items && input.templateId === "chat.dm-conversation" ? voicesOf(input.script ?? input.spokenText, copy.items)
    : !copy?.items || !NUMBERS_ROWS.has(input.templateId) ? uncounted
    : (continued ? undefined : checklistMarks(input.spokenText, copy.items)) ?? (input.script ? marksInScript(input.script, copy.items) : undefined) ?? uncounted;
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
      ...(rowMarks ? { rowMarks } : {}),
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
  const whole = isFirstLookText() ? null : wholePhrases(windows);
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
    // A starter was picked for the clip, not for this window, so its layout may follow the words.
    const layout = entry.scope === "starter" && spokenText && !isFirstLookText() && motionCopyIsCatalogSample(entry.motionTemplate)
      ? layoutFor(templateId, spokenText) : templateId;
    // Nobody placed this card on these words. Half a phrase, or a card that would say something else, stays footage.
    if (whole && entry.scope === "starter" && spokenText && motionCopyIsCatalogSample(entry.motionTemplate)
      && !(whole[index] && sureInsert(layout, spokenText))) continue;
    const { brandCi, backgroundVariant, mascot } = entry.motionTemplate;
    const base = layout === templateId ? entry.motionTemplate
      : normalizeMotionTemplateConfig({ ...motionTemplateEntry(layout).defaultProps, templateId: layout, brandCi, ...(backgroundVariant ? { backgroundVariant } : {}), ...(mascot ? { mascot } : {}) })!;
    const planned = spokenText ? cardFromScript({
      templateId: layout,
      continued: Boolean(earlier),
      stepOffset: earlier?.steps,
      script: entry.scope === "starter" ? windows.map((window) => window.text).join(" ") : undefined,
      windowIndex: index,
      totalWindows: windows.length,
      spokenText,
      brandCi,
    }) : { ...entry.motionTemplate, props: { copySource: "script" as const } };
    out[key] = { ...entry, motionTemplate: fillMotionCatalogCopy(base, planned) };
    if (entry.scope === "starter") {
      part = { templateId, steps: (earlier?.steps ?? 0) + (planned.props?.items?.length ?? 0) };
    }
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

/** A window that may not move takes the card only when it holds whole phrases and a beat of its own. */
function fixedWindowForCard(
  card: StyleMotionCard,
  windows: readonly CardWindow[],
  first: number,
  draws: (text: string) => boolean,
  story: boolean,
): { index: number; templateId: MotionTemplateId } | null {
  const whole = wholePhrases(windows);
  for (const templateId of story ? [card.templateId] : card.templateIds ?? [card.templateId]) {
    for (let index = first; index < windows.length - 1; index += 1) {
      const { startMs, endMs } = windows[index];
      if (!whole[index] || endMs - startMs < FIXED_WINDOW_MIN_MS) continue;
      const text = windows[index].text.trim();
      const phrases = spokenPhrases(text);
      if (!phrases.length) continue;
      if (story) {
        if (oneScene(phrases, draws) && storyBeats(["", ...phrases], draws).length) return { index, templateId };
        continue;
      }
      // An opening line in front keeps the first phrase of the window from counting as the hook.
      if (cardBeats(templateId, ["", ...phrases, ""], draws).length && beatCopy(templateId, text, draws)) {
        return { index, templateId };
      }
    }
  }
  return null;
}

/**
 * Gives the style's motion card one B-roll window and writes its text from
 * what is said there.
 *
 * - An insert the customer picked themselves wins: the style adds no card, and
 *   the picked inserts are written from the script (`writePickedInsertsFromScript`).
 * - `at` is a window already cut around the phrases of the card (`styleCardPlace`).
 * - Without it the windows are fixed: the first one that starts once the headline has left
 *   the screen and says something a featured layout is made for, never the opening hook and
 *   never the closing window.
 * - No such window, no card: footage that shows what is said beats a page of its words.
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
  at?: CardAt | null;
}): StyleCommunityWindowOverrideMap | undefined {
  const explicit = normalizeStyleCommunityWindowOverrides(input.explicitOverrides);
  if (explicit) return writePickedInsertsFromScript(explicit, input.windows);
  const { card, windows } = input;
  if (!card || (!input.at && windows.length < 3)) return undefined;

  const headlineEndMs = Math.max(0, input.headlineEndMs);
  const firstLook = isFirstLookText();
  const story = input.at ? input.at.story : tellsStory(card, windows.map(w => w.text).join(" "), input.clipLook);
  let index = input.at?.index ?? windows.findIndex(
    (window, i) => i >= 1 && i < windows.length - 1 && window.startMs >= headlineEndMs,
  );
  if (index < (input.at ? 0 : 1)) return undefined;

  let templateId = input.at?.templateId ?? card.templateId;
  let spokenText = (windows[index]?.text ?? "").trim();
  if (firstLook) {
    // The closing window is never borrowed: it is the sign-off, not part of this beat.
    const read = firstLookScript(windows, index, 3, windows.length - 2);
    if (read.phrases.length < 2) return undefined;
    spokenText = read.spokenText;
  } else if (!input.at) {
    const chosen = fixedWindowForCard(card, windows, index, story ? drawnInStory(story) : drawnBy(input.clipLook), Boolean(story));
    if (!chosen) return undefined;
    ({ index, templateId } = chosen);
    spokenText = windows[index].text.trim();
  }
  const themeId = motionTemplateEntry(templateId).themeId;
  const shared = {
    windowIndex: index,
    totalWindows: windows.length,
    spokenText,
    brandCi: (firstLook ? undefined : input.clipLook) ?? resolveMotionBrandCiFromPalette({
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
    : cardFromScript({ ...shared, templateId });

  return {
    [String(index)]: { motionTemplate, itemSlug: card.itemSlug, version: card.version },
  };
}
