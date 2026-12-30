import {
  DEFAULT_HEADLINE_HOOK_TOP_PERCENT, followsShot, followsVoice, hasCurrentTitleLook, headlineHookEndMs, isDirectionTop, isSplitScreenTitle, isTitleDirection,
  MAX_HEADLINE_HOOK_TOP_PERCENT, MAX_OPENING_TITLE_MS, MIN_OPENING_TITLE_MS, SMART_DEFAULT_HEADLINE_DURATION_MS,
  resolvedTitleFont, titleAccent, unplacedTitle, type HeadlineHookConfig,
} from "./headline-hook";
import { baseGraphemeCount } from "./card-line-budget";
import { HEADLINE_SUBTITLE_COLLISION_PERCENT } from "./face-safe-placement";
import {
  isMotionBrollUri, motionTemplateEntry, normalizeMotionBrandCi, normalizeMotionTemplateConfig,
  parseMotionTemplateIdFromUri,
} from "./motion-broll-catalog";
import { motionVisibleCopy, wordsUnderTitle } from "./motion-visible-copy";
import { facesDuringOverlay, overlayFaceZones, type OverlayShot } from "./overlay-face-zones";
import { readNumberScene } from "./motion-number-scene";
import { pairQuestion } from "./opening-title";
import { textKey, TITLE_TAIL_MS } from "./shown-text";
import { titleLineEm } from "./title-width";
import { pictureStandsAlone } from "../remotion/number-scene-picture";

/** The cuts under the title, as the preview knows them. */
export type OpeningScene = OverlayShot & { src?: unknown; motionTemplate?: unknown; motionBackdrop?: unknown };

/** A caption as it is spoken. */
export type SpokenLine = { text: string; startMs: number; endMs: number };

/** A word as it is spoken. A caption can stay on through the pause after its last word. */
export type SpokenWord = { startMs: number; endMs: number };

/** The same title for the web preview and for every export of that preview. */
export function titleForPreview(
  hook: HeadlineHookConfig, config: unknown, subtitleTop: number | null, captions?: readonly SpokenLine[],
  words?: readonly SpokenWord[],
): HeadlineHookConfig {
  const { shotFaceZones, bgVideos, faceSafePlacement } = (config ?? {}) as {
    shotFaceZones?: readonly OverlayShot[]; bgVideos?: readonly OpeningScene[]; faceSafePlacement?: boolean;
  };
  if (faceSafePlacement === false) return hook.wholeClip ? positionOpeningTitle(hook, undefined, subtitleTop) : hook;
  return positionOpeningTitle(hook, shotFaceZones?.length ? shotFaceZones : bgVideos, subtitleTop, bgVideos, captions, words, false);
}

/** Where the title lands over these pictures and when it is gone, for the cards that make room for it.
 * `endMs` 0: there will be no title, and the cards keep their place. */
export function titleOver(
  hook: HeadlineHookConfig | undefined, bgVideos: readonly OpeningScene[], subtitleTop: number,
  captions?: readonly SpokenLine[], words?: readonly SpokenWord[],
): { topPercent: number; endMs?: number } {
  if (hook?.startMs) return { topPercent: DEFAULT_HEADLINE_HOOK_TOP_PERCENT, endMs: 0 };
  if (!hook) return { topPercent: DEFAULT_HEADLINE_HOOK_TOP_PERCENT };
  const placed = positionOpeningTitle(hook, bgVideos, subtitleTop, bgVideos, captions, words);
  if (!placed.enabled) return { topPercent: DEFAULT_HEADLINE_HOOK_TOP_PERCENT, endMs: 0 };
  return { topPercent: placed.topPercent, endMs: placed.wholeClip ? placed.durationMs : headlineHookEndMs(placed, Number.MAX_SAFE_INTEGER) };
}

/** The empty band a motion card leaves for the title when it gives up its own header. */
const CARD_TITLE_TOP = 17;
/** Above the face of a person who talks to the camera. */
const PLATE_TITLE_TOP = 17;
/** Below the chin and the hands of a person at a desk. */
const PILL_TITLE_TOP = 64;
/** With no caption under it a low title takes that room too, off the neck and off the middle of a drawing. */
const LONE_TITLE_TOP = 67;
const LONE_TITLE_GAP = 11;
/** A title of one line hangs from the same height as one of two, so it keeps off the hair too. */
const ONE_LINE_LIFT = 3;
const isOneLine = (hook: HeadlineHookConfig) => hook.leadText === ""
  && titleLineEm(hook.headline, resolvedTitleFont(hook)) < 8.6;
/** A plate of two lines has the room to hang there too, and then ends above the fringe. */
const isTwoLines = (hook: HeadlineHookConfig) => {
  const font = resolvedTitleFont(hook);
  return !!hook.leadText && titleLineEm(hook.leadText, font) < 12
    && titleLineEm(hook.headline.slice(hook.leadText.length).trim(), font) < 9.7;
};
/** A title over open footage stays this long, also when its words are said sooner. */
const SHORT_TITLE_MS = 2_000;
const READ_MS_PER_LETTER = 70;
const readMs = (headline: string) => Math.max(1_800, baseGraphemeCount(headline) * READ_MS_PER_LETTER);
/** The question over a comparison is gone this long before the first answer, so the card can grow. */
const BEFORE_ANSWER_MS = 250;
/** Up to here a title waits for its last words. Past it, only when they are nearly over. */
const LONG_TITLE_MS = 5_500;
/** A cut this close to the last word takes the title with it. */
const NEAR_CUT_MS = 350;
/** The sound of a word can ring on this long after a cut. */
const LAST_SOUND_MS = 150;

const channels = (hex: string) => [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16));
const luminance = (hex: string) => {
  const [r, g, b] = channels(hex).map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: string, b: string) => {
  const [low, high] = [luminance(a), luminance(b)].sort((x, y) => x - y);
  return (high + 0.05) / (low + 0.05);
};
const toHex = (rgb: number[]) => "#" + rgb.map((v) => Math.round(v).toString(16).padStart(2, "0")).join("");
const isHex = (value: unknown): value is string => typeof value === "string" && /^#[0-9a-f]{6}$/iu.test(value);

/** The colours a title can name and be written in on light paper. */
const NAMED_INKS: readonly (readonly [RegExp, string])[] = [
  [/สีฟ้า/u, "#1673c4"], [/สีน้ำเงิน/u, "#1d4fb8"], [/สีเขียว/u, "#1f7a3d"], [/สีแดง/u, "#cb3a3a"],
  [/สีชมพู/u, "#c2367a"], [/สีม่วง/u, "#7a3fb5"], [/สีส้ม/u, "#b85410"], [/สีน้ำตาล/u, "#7a4a21"],
];
/** The one colour a title is about: "ทำไมฟ้าถึงเป็นสีฟ้า" is not written in red. */
function namedInk(title: string): string | undefined {
  const named = NAMED_INKS.filter(([word]) => word.test(title));
  return named.length === 1 && !/สี(?:ดำ|ขาว|เหลือง|เทา|ทอง|เงิน)/u.test(title) ? named[0][1] : undefined;
}

/** The card's own colour, dark enough to read on its paper. Undefined on a dark card or over footage. */
function paperInkOf(scene: OpeningScene, title: string): string | undefined {
  const card = normalizeMotionTemplateConfig(scene.motionTemplate, parseMotionTemplateIdFromUri(scene.src) ?? undefined);
  if (!card || scene.motionBackdrop) return undefined;
  const brand = normalizeMotionBrandCi(card.brandCi, card.themeId);
  const variant = card.props?.backgroundVariant ?? motionTemplateEntry(card.templateId).defaultBackgroundVariant;
  const paper = brand.direction || brand.study || variant === "cream-dots" ? brand.backgroundColor : undefined;
  if (!isHex(paper) || luminance(paper) < 0.6) return undefined;
  if (!isHex(brand.primaryColor)) return "#1C1917";
  const own = namedInk(title) ?? brand.primaryColor;
  let ink = own;
  for (let shade = 0.95; contrast(ink, paper) < 4.6 && shade > 0; shade -= 0.05) {
    ink = toHex(channels(own).map((v) => v * shade));
  }
  return ink;
}

/** Below this a colour is paper, ink or cream: it goes with everything. */
const MIN_ACCENT_CHROMA = 72;
/** Two colours this near on the colour wheel read as one accent. */
const SAME_HUE_DEGREES = 32;
const TITLE_GROUND = "#0A0E18";
const isAccent = (value: unknown): value is string => isHex(value)
  && Math.max(...channels(value)) - Math.min(...channels(value)) >= MIN_ACCENT_CHROMA;
const hue = (hex: string) => {
  const [r, g, b] = channels(hex);
  return Math.atan2(Math.sqrt(3) * (g - b), 2 * r - g - b) * 180 / Math.PI;
};
const sameHue = (a: string, b: string) => {
  const gap = Math.abs(hue(a) - hue(b)) % 360;
  return Math.min(gap, 360 - gap) <= SAME_HUE_DEGREES;
};

/** A card that begins this early belongs to the opening, also when the title has just left. */
const OPENING_CARDS_MS = 6_000;

/**
 * The opening has one accent: a title takes the colour of the cards that come with it, light enough
 * for its dark ground. Undefined when its own colour already goes with them. A card later in the
 * clip is never seen next to the title and has no say.
 */
function accentOfCards(hook: HeadlineHookConfig, scenes: readonly OpeningScene[], titleEndMs: number): string | undefined {
  const own = titleAccent(hook);
  if (hook.presetChosen || !isAccent(own)) return undefined;
  for (const scene of scenes) {
    if (startOf(scene) >= Math.max(titleEndMs, OPENING_CARDS_MS)) continue;
    const card = isCard(scene) && normalizeMotionTemplateConfig(scene.motionTemplate, parseMotionTemplateIdFromUri(scene.src) ?? undefined);
    if (!card) continue;
    const brand = normalizeMotionBrandCi(card.brandCi, card.themeId);
    const colors = [brand.primaryColor, brand.accentColor].filter(isAccent);
    if (!colors.length) continue;
    if (colors.some((color) => sameHue(color, own))) return undefined;
    let accent = colors[0];
    for (let light = 0.05; contrast(accent, TITLE_GROUND) < 6.5 && light < 1; light += 0.05) {
      accent = toHex(channels(colors[0]).map((v) => v + (255 - v) * light));
    }
    return accent;
  }
  return undefined;
}

const isCard = (scene: OpeningScene) => Boolean(scene.motionTemplate) || isMotionBrollUri(scene.src);
const startOf = (scene: OpeningScene) => scene.startMs ?? (scene.start ?? 0) * 1000;

/**
 * The moments the title can leave without cutting its own line short, the last word of it last.
 * Empty when the voice does not say all of it: a title that only starts like the script is
 * someone's own line.
 */
function spokenEnds(headline: string, captions: readonly SpokenLine[]): number[] {
  const letters = (text: string) => textKey(text).key.replaceAll("|", "");
  const key = letters(headline);
  const lines = captions.filter(({ startMs }) => startMs < 20_000).map((line) => ({ ...line, said: letters(line.text) }));
  const from = lines.map(({ said }) => said).join("").indexOf(key);
  const to = from + key.length;
  const ends: number[] = [];
  if (!key || from < 0) return ends;
  let read = 0;
  for (const { said, startMs, endMs } of lines) {
    const before = read;
    read += said.length;
    // A greeting can come before the line the title is made of.
    if (read <= from) {
      if (endMs >= SMART_DEFAULT_HEADLINE_DURATION_MS) break;
    } else if (read <= to) {
      ends.push(endMs);
    } else {
      // This caption finishes the title and goes on. It is read as a caption, unless the title
      // would be gone too soon without it.
      if (before < to && !((ends.at(-1) ?? 0) >= MIN_OPENING_TITLE_MS)) {
        ends.push(startMs + (endMs - startMs) * (to - before) / said.length);
      }
      break;
    }
  }
  return ends;
}

/**
 * When a title taken from the script leaves: with the last of its own words. Then it never
 * covers the next line, and its own line never comes back as a caption.
 */
function openingTitleEnd(
  headline: string, scenes: readonly OpeningScene[], captions: readonly SpokenLine[] | undefined, fixedMs: number,
  words: readonly SpokenWord[] | undefined, minMs: number,
): number | undefined {
  const first = scenes.find((scene) => startOf(scene) < 100);
  const card = first && isCard(first) ? first : undefined;
  const cuts = scenes.filter((scene) => scene !== first).sort((a, b) => startOf(a) - startOf(b));
  const ends = captions?.length ? spokenEnds(headline, captions) : [];
  const said = ends.at(-1);
  if (said === undefined) {
    // Its words are not in the captions. It leaves with the shot it opened on once it can be read,
    // sooner for a card with its own message. On a card of its own it stays until that card ends.
    const cut = cuts.find((scene) => startOf(scene) >= (isCard(scene) ? 1_800 : readMs(headline)) && startOf(scene) < fixedMs)
      ?? (card && cuts[0] && startOf(cuts[0]) >= fixedMs ? cuts[0] : undefined);
    return cut && startOf(cut) <= 5_000 ? startOf(cut) : undefined;
  }
  const between = (from: number, to: number) => ends.filter((end) => end >= from && end <= to).at(-1);
  let end = Math.max(minMs, said <= MAX_OPENING_TITLE_MS ? said
    : between(MIN_OPENING_TITLE_MS, LONG_TITLE_MS) ?? LONG_TITLE_MS);
  // A card has its own message, and the ink for a paper card cannot be read off it.
  const limit = cuts.find((scene) => startOf(scene) >= MIN_OPENING_TITLE_MS && (card || isCard(scene)));
  if (limit && startOf(limit) < end) {
    const cut = startOf(limit);
    // More than a short rest of the line would come back: that caption keeps all of its time.
    end = end - cut > TITLE_TAIL_MS ? between(MIN_OPENING_TITLE_MS, cut) ?? cut : cut;
  }
  // In the pause after its last word it goes with its picture: at the cut, not a moment later
  // over the next shot, and not a moment before it.
  const saidBy = words?.filter((word) => word.startMs < Math.min(said, end)).at(-1)?.endMs ?? end;
  const next = captions?.find((caption) => caption.startMs >= end)?.startMs ?? Infinity;
  return cuts.map(startOf).find((at) => at >= MIN_OPENING_TITLE_MS && at <= MAX_OPENING_TITLE_MS && (at < end
    ? end - at <= NEAR_CUT_MS || (at >= saidBy - LAST_SOUND_MS && end - at <= TITLE_TAIL_MS)
    : at <= next && at - end <= NEAR_CUT_MS)) ?? end;
}

/**
 * A low title is placed for the person in the first shot. Nobody knows where the face is in the
 * next one, so it leaves at that cut, once its words are said, and sooner when a caption needs its room.
 */
function shotTitleEnd(
  headline: string, scenes: readonly OpeningScene[], captions: readonly SpokenLine[] | undefined, fixedMs: number,
): number | undefined {
  const said = (captions?.length ? spokenEnds(headline, captions).at(-1) : undefined) ?? readMs(headline);
  const cut = scenes.map(startOf).sort((a, b) => a - b)
    .find((at) => at >= Math.max(SHORT_TITLE_MS, said - LAST_SOUND_MS) && at < fixedMs);
  const next = captions?.find((caption) => caption.startMs >= said)?.startMs;
  return cut !== undefined && next !== undefined && cut - next > NEAR_CUT_MS ? Math.max(MIN_OPENING_TITLE_MS, next) : cut;
}

/** The two sides of a comparison written from the script, when the clip opens on that card. */
function openingPair(scenes: readonly OpeningScene[]) {
  const scene = scenes.find((item) => startOf(item) < 100);
  if (!scene || !isCard(scene) || scene.motionBackdrop) return undefined;
  const card = normalizeMotionTemplateConfig(scene.motionTemplate, parseMotionTemplateIdFromUri(scene.src) ?? undefined);
  const { statementAtMs, revealAtMs } = card?.props ?? {};
  const sides = card?.props && statementAtMs && revealAtMs?.length === 2 ? readNumberScene(card.templateId, card.props) : undefined;
  if (sides?.kind !== "versus" || sides.title) return undefined;
  const question = pairQuestion(sides.left, sides.right);
  if (!question) return undefined;
  const inTurn = revealAtMs![0] <= revealAtMs![1] ? [sides.left, sides.right] : [sides.right, sides.left];
  // A card that is all picture waits for the title. Any other one keeps its words below it.
  const until = pictureStandsAlone(sides) ? Math.min(...statementAtMs!) - BEFORE_ANSWER_MS : Math.max(...revealAtMs!);
  return { ...question, said: textKey(inTurn.map((side) => side.text).join(" ")).key, untilMs: startOf(scene) + until };
}

const cardOf = (scene: OpeningScene) => isCard(scene)
  ? normalizeMotionTemplateConfig(scene.motionTemplate, parseMotionTemplateIdFromUri(scene.src) ?? undefined) : null;

const LATE_WORD_MS = 1_000;

/** A heading shorter than this names a thing. It is not yet the line of the title. */
const MIN_REPEATED = 10;

/** The clip opens on a card that says the line of the title in its own large letters. */
function cardSaysTitle({ headline, durationMs }: HeadlineHookConfig, scenes: readonly OpeningScene[], isDrawn: boolean): boolean {
  const scene = scenes.find((item) => startOf(item) < 100);
  const card = scene && !scene.motionBackdrop ? cardOf(scene) : null;
  if (!card) return false;
  const until = Math.min(...scenes.map(startOf).filter((ms) => ms > 100), scene!.endMs ?? (scene!.end ?? Infinity) * 1000);
  // It waits for its last word, so it can stay a little longer than planned.
  const words = wordsUnderTitle(card, durationMs + LATE_WORD_MS, until);
  const { key } = textKey(headline);
  // A card that was drawn without room for a title shows its heading, whatever its layout.
  if (key && isDrawn && card.suppressTopHeader !== true && textKey(motionVisibleCopy(card, until)[0]?.text ?? "").key.startsWith(key)) return true;
  if (!key || !words.length) return false;
  const heading = textKey(words[0]).key;
  return textKey(words.join(" ")).key.includes(key) || (baseGraphemeCount(words[0]) >= MIN_REPEATED && key.startsWith(heading));
}

/**
 * What an automatic title says over the picture the clip opens on. One that only repeats the start
 * of a comparison asks about both sides instead. One that repeats the heading of a card is not
 * shown: the card is the title. Words that someone wrote or switched on stay.
 */
export function titleOfPair(
  hook: HeadlineHookConfig, scenes: readonly OpeningScene[] | undefined,
  /** The cards of a finished preview: they make no more room. */
  isDrawn = false,
): HeadlineHookConfig {
  if (hook.startMs || hook.wholeClip) return hook;
  if (hook.leadText === undefined || hook.typed || hook.subheadline || !Array.isArray(scenes)) return hook;
  const visible = scenes.filter((scene) => scene && scene.brollEnabled !== false);
  const pair = openingPair(visible);
  const { key } = textKey(hook.headline);
  if (pair && key && pair.said.startsWith(key)) return { ...hook, headline: pair.text, leadText: pair.lead };
  return !hook.asked && !pair && cardSaysTitle(hook, visible, isDrawn) ? { ...hook, enabled: false } : hook;
}

/**
 * Pick one stable band for the entire opening, including cuts. Never track
 * faces frame by frame or relocate an author's custom placement.
 *
 * Stock and AI footage come without face boxes. A title taken from the script then keeps
 * the band its style was designed for, except on a motion card, which leaves room at the top.
 */
export function positionOpeningTitle(
  requested: HeadlineHookConfig,
  shots: readonly OverlayShot[] | undefined,
  subtitleTop: number | null = 76,
  /** Only where the cuts are known: the preview, and the export settings made from it. */
  scenes?: readonly OpeningScene[],
  /** The spoken lines of the whole clip. Without them the title follows the cuts only. */
  captions?: readonly SpokenLine[],
  words?: readonly SpokenWord[],
  /** The cards of a finished preview keep the place they were drawn in. Elsewhere they still make room. */
  cardsMakeRoom = true,
): HeadlineHookConfig {
  // A timeline title is independent of the opening shot, its words and its cuts.
  // Keep a whole-clip title in one band, with subtitle clearance even if no
  // candidate can also clear every face. Never shorten it to the first cut.
  if (requested.enabled && requested.wholeClip) {
    const faces = facesDuringOverlay(overlayFaceZones(shots), 0, requested.durationMs);
    const radius = requested.subheadline || requested.headline.includes("\n") ? 17 : 13;
    const candidates = [requested.topPercent, 18, 82, 24, 76, 30, 70, 38, 62, 50]
      .filter(p => p >= radius + 1 && p <= 99 - radius
        && (subtitleTop === null || Math.abs(subtitleTop - p) >= HEADLINE_SUBTITLE_COLLISION_PERCENT));
    const topPercent = candidates.find(p => !faces.some(f =>
      p + radius > f.y * 100 && p - radius < (f.y + f.height) * 100)) ?? candidates[0];
    if (topPercent === requested.topPercent) return requested;
    const low = topPercent > MAX_HEADLINE_HOOK_TOP_PERCENT;
    return { ...requested, topPercent, anchor: low ? "bottom" : "top", offsetPercent: low ? 100 - topPercent : topPercent };
  }
  if (requested.startMs || !requested.enabled || !hasCurrentTitleLook(requested)) return requested;
  // A title that was placed before is placed again: the pictures or the style may have changed.
  const hook = Array.isArray(scenes) ? titleOfPair(unplacedTitle(requested), scenes, !cardsMakeRoom) : requested;
  if (!hook.enabled) return hook;
  const generated = hook.leadText !== undefined;
  const untouched = !hook.artDirection && !hook.anchor
    && hook.offsetPercent === undefined && hook.topPercent === DEFAULT_HEADLINE_HOOK_TOP_PERCENT;
  const autoPill = hook.preset === "viral" && untouched;
  const autoDirection = isTitleDirection(hook.artDirection) && isDirectionTop(hook.artDirection, hook.topPercent);

  const opening = Array.isArray(scenes)
    ? scenes.find((scene) => scene && scene.brollEnabled !== false && startOf(scene) < 100) : undefined;
  // A card that made no room has its own words at the top: the title goes below them.
  const card = !cardsMakeRoom && opening && !opening.motionBackdrop ? cardOf(opening) : null;
  const full = !!card && card.suppressTopHeader !== true && (untouched || autoDirection) && !isSplitScreenTitle(hook);

  let placed = hook;
  let rest = full ? Math.min(PILL_TITLE_TOP, (subtitleTop ?? 100) - HEADLINE_SUBTITLE_COLLISION_PERCENT) : hook.topPercent;
  if (generated && Array.isArray(scenes)) {
    const visible = scenes.filter((scene) => scene && scene.brollEnabled !== false);
    const first = visible.find((scene) => startOf(scene) < 100);
    const card = first && isCard(first) ? first : undefined;
    // A chosen duration and words someone wrote stay as long as they were given.
    const pair = openingPair(visible);
    // A low title gives its room to the caption that comes after its words.
    const high = !card && !autoPill && hook.topPercent < 40;
    const end = followsShot(hook, hook.durationMs) ? shotTitleEnd(hook.headline, visible, captions, hook.durationMs)
      : !followsVoice(hook, hook.durationMs) ? undefined
      : pair?.text === hook.headline ? Math.max(readMs(hook.headline), Math.min(pair.untilMs, MAX_OPENING_TITLE_MS))
      : openingTitleEnd(hook.headline, visible, captions, hook.durationMs, words, high ? SHORT_TITLE_MS : MIN_OPENING_TITLE_MS);
    // The ink is for that card only, so not for a title that outlives it.
    const gone = end ?? hook.durationMs;
    const paperInk = card && !(hook.typed && visible.some((scene) => scene !== card && startOf(scene) < gone))
      ? paperInkOf(card, hook.headline) : undefined;
    placed = { ...hook };
    delete placed.paperInk;
    delete placed.accent;
    delete placed.leaveAtMs;
    delete placed.shade;
    if (paperInk) placed.paperInk = paperInk;
    const accent = accentOfCards(hook, visible, gone);
    if (accent) placed.accent = accent;
    if (end) placed.leaveAtMs = Math.round(end);
    // A presenter is no scene of its own: with nothing else on the screen, it is footage too.
    if (!card) placed.shade = true;
    if (card && !full && (autoDirection || untouched) && !isSplitScreenTitle(hook)) rest = CARD_TITLE_TOP;
    else if (!full) {
      // While it says what is spoken there is no caption under it to keep away from.
      const alone = captions?.length && spokenEnds(hook.headline, captions).some((said) => said >= gone - NEAR_CUT_MS);
      const low = alone ? Math.min(LONE_TITLE_TOP, (subtitleTop ?? 100) - LONE_TITLE_GAP)
        : Math.min(PILL_TITLE_TOP, (subtitleTop ?? 100) - HEADLINE_SUBTITLE_COLLISION_PERCENT);
      if (untouched) rest = hook.preset === "viral" ? low : PLATE_TITLE_TOP - (isTwoLines(hook) ? ONE_LINE_LIFT : 0);
      // A drawn panel has its subject in the middle.
      else if (autoDirection && alone && hook.artDirection === "comic-story" && rest > 40) rest = low;
    }
    if (!card && (untouched || autoDirection) && rest < 30 && isOneLine(hook)) rest -= ONE_LINE_LIFT;
  }
  const at = (topPercent: number): HeadlineHookConfig => (topPercent === hook.topPercent ? placed : {
    ...placed, topPercent,
    anchor: topPercent > MAX_HEADLINE_HOOK_TOP_PERCENT ? "bottom" : "top",
    offsetPercent: topPercent > MAX_HEADLINE_HOOK_TOP_PERCENT ? 100 - topPercent : topPercent,
    ...(generated ? { placedTop: topPercent } : {}),
  });
  if (!(autoPill || autoDirection || rest !== hook.topPercent)) return placed;

  const radius = autoPill ? 13 : hook.subheadline ? 17 : 13;
  const zones = overlayFaceZones(shots);
  const clearUntil = (endMs: number) => {
    const faces = facesDuringOverlay(zones, 0, endMs);
    return (center: number) => !faces.some((f) =>
      center + radius > f.y * 100 && center - radius < (f.y + f.height) * 100);
  };
  const endMs = placed.leaveAtMs ?? hook.durationMs;
  const isClear = clearUntil(endMs);
  if (isClear(rest)) return at(rest);

  const candidates = [16, 20, 25, 30, 35, 40, 44, 48, ...(autoPill ? [54, 60, 66, 72] : [])]
    .filter((p) => p >= radius + 3 && (autoPill && subtitleTop === null
      || Math.abs((subtitleTop ?? 76) - p) >= HEADLINE_SUBTITLE_COLLISION_PERCENT))
    .sort((a, b) => Math.abs(a - rest) - Math.abs(b - rest));
  const clear = candidates.find(isClear);
  if (clear !== undefined || placed.leaveAtMs === undefined) return at(clear ?? rest);
  // No band is clear of the faces in every shot. The title then stays with the first of them.
  const cut = zones.map((zone) => zone.startMs).sort((a, b) => a - b)
    .find((startMs) => startMs >= MIN_OPENING_TITLE_MS && startMs < endMs);
  const first = cut === undefined ? undefined : [rest, ...candidates].find(clearUntil(cut));
  if (first === undefined) return at(rest);
  placed = { ...placed, leaveAtMs: Math.round(cut!) };
  return at(first);
}
