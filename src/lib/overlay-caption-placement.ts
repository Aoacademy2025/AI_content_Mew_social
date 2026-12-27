import { matchCaptionTimedWords, type CaptionTimedWordInput } from "./caption-timed-words";
import type { CoordinatedSubtitlePopup } from "./face-safe-placement";
import { isCurrentLook, type Look } from "./look";
import type { OverlayMotionCard } from "./motion-visible-copy";
import { headlineHookEndFrame, type HeadlineHookConfig } from "./headline-hook";
import { shownPieces, textKey, textShows, type PictureText, type SaidAround, type VisibleText } from "./shown-text";
import { compactStatValue, findActiveStatCard, isAmbiguousStatCaption, statCardTop, type StatCardItem } from "./stat-cards";

const compact = (text: string) => text.replace(/[\s\u200B\u2060]/gu, "");

/** Return null only while a number card already presents the entire caption.
 * Never drop a caption from the timeline or change the fast burn master indices. */
export function overlayCaptionTop(
  text: string,
  topPercent: number,
  timeMs: number,
  cards?: readonly StatCardItem[],
): number | null {
  const card = cards?.length ? findActiveStatCard(cards, timeMs) : null;
  if (!card || !isCurrentLook(card.look)) return topPercent;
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
  const center = statCardTop(card);
  if (Math.abs(topPercent - center) < 24) {
    return center > 50 || (center === 50 && topPercent < center) ? 22 : 78;
  }
  return topPercent;
}

type CaptionPopup = {
  text: string;
  start: number;
  end: number;
  topPercent?: number;
  contiguousPrev?: boolean;
  contiguousNext?: boolean;
  words?: readonly { word: string; startFrame: number; endFrame: number }[];
  pointNumber?: number;
};
type Surfaces = {
  fps: number;
  headlineHook?: { enabled?: boolean; headline?: string; subheadline?: string; topPercent?: number } | null;
  hookEndFrame?: number;
  motionCards?: readonly OverlayMotionCard[] | null;
  /** Omitted: a caption design from before this step. Its captions stay as they come. */
  look?: Look;
};

/** Spoken words may be missing on the picture for this long, give or take half a frame. */
const BLINK_MS = 317;
/** Nobody notices a gap this short, such as the change from one line to the next. */
const UNSEEN_MS = 100;
/** A caption that comes in late or leaves early is there for at least this long. */
const LEAST_SHOWN_MS = 600;
/** No text on a card or in a title is longer than this. */
const LONGEST_LINE = 400;
/** Caption heights that come with a preset or a clip style. Any other one was chosen by hand. */
const DEFAULT_TOPS: readonly number[] = [72, 74, 76, 77, 78, 80, 82];

/** `card` counts the motion cards; the opening title has none. */
type Surface = VisibleText & PictureText;

/**
 * The part of a caption that has to be drawn, in ms, or null when the picture says it all.
 * While a word is said that cannot be read there, the caption is: from its start until the
 * picture has caught up, or from the moment the picture lets go until its end.
 */
function captionWindow(
  text: string, startMs: number, endMs: number, spokenAt: (offset: number) => number,
  surfaces: readonly Surface[], around: SaidAround,
): [number, number] | null {
  const near = surfaces.filter(line => line.toMs > startMs && line.fromMs < endMs);
  const pieces = near.length ? shownPieces(text, near, around) : null;
  if (!pieces) return [startMs, endMs];
  const least = Math.min(LEAST_SHOWN_MS, endMs - startMs);
  let missingMs = 0, from = endMs, to = startMs;
  const missing = (gapFrom: number, gapTo: number, showFrom: number, showTo: number) => {
    if (gapTo - gapFrom <= UNSEEN_MS) return;
    missingMs += gapTo - gapFrom;
    from = Math.min(from, showFrom);
    to = Math.max(to, showTo);
  };
  pieces.forEach((piece, i) => {
    const saidMs = spokenAt(piece.from);
    const untilMs = i + 1 < pieces.length ? spokenAt(pieces[i + 1].from) : endMs;
    // The next card or the title can carry the same words on.
    const lines = near.filter(line => line === near[piece.index] || textShows(text, piece.from, piece.to, line, around))
      .sort((a, b) => a.fromMs - b.fromMs);
    let shownMs = 0, shownTo = -Infinity;
    for (const line of lines) {
      shownMs += Math.max(0, line.toMs - Math.max(shownTo, line.fromMs));
      shownTo = Math.max(shownTo, line.toMs);
    }
    if (shownMs < least) return missing(saidMs, untilMs, startMs, endMs);
    let at = saidMs;
    for (const line of lines) {
      if (at < untilMs) missing(at, Math.min(untilMs, line.fromMs), at === saidMs ? startMs : at, line.fromMs);
      at = Math.max(at, line.toMs);
    }
    missing(at, untilMs, at, endMs);
  });
  if (missingMs <= Math.min(BLINK_MS, (endMs - startMs) / 2)) return null;
  to = Math.min(endMs, Math.max(to, from + least));
  from = Math.max(startMs, Math.min(from, to - least));
  // On its own time it comes and goes with the voice, unless the words stand on a new picture from its first frame.
  if (from - startMs <= BLINK_MS) from = startMs;
  if (endMs - to <= BLINK_MS && !near.some(line => line.atCut && Math.abs(line.fromMs - to) < 1)) to = endMs;
  return [from, to];
}

/** When each letter of a caption's key is said: by its words where they are known, evenly between them. */
function spokenClock({ text, start, end, words }: CaptionPopup, fps: number): (offset: number) => number {
  const { key } = textKey(text);
  const at: [number, number][] = [[0, start]];
  for (const { word, startFrame, endFrame } of words ?? []) {
    const letters = textKey(word).key;
    const from = letters ? key.indexOf(letters, at[at.length - 1][0]) : -1;
    if (from < 0) continue;
    at.push([from, startFrame], [from + letters.length, endFrame]);
  }
  at.push([key.length, end]);
  return offset => {
    const i = Math.max(1, at.findIndex(([letters]) => letters >= offset));
    // Where one word ends and the next begins, the next one counts.
    const next = at.findLast(([letters]) => letters === offset);
    const [a, from] = at[i - 1], [b, to] = at[i];
    return (next ? next[1] : from + (to - from) * (offset - a) / Math.max(1, b - a)) / fps * 1000;
  };
}

/** The captions of the web preview, laid out like the exported file. Index and length stay the same. */
export function previewCaptions(
  captions: readonly { text: string; startMs: number; endMs: number }[],
  { suppressUntilMs = 0, topPercent, words, pointNumbers, ...surfaces }: Omit<Surfaces, "hookEndFrame"> & {
    headlineHook?: HeadlineHookConfig | null; suppressUntilMs?: number; topPercent: number;
    /** When each word is said, as the file gets it. */
    words?: readonly CaptionTimedWordInput[] | null;
    pointNumbers?: ReadonlyMap<number, number>;
  },
) {
  const { fps } = surfaces;
  const frame = (ms: number) => Math.round(ms * fps / 1000);
  const last = captions.reduce((end, caption) => Math.max(end, caption.endMs), 0);
  return settleCaptions(captions.map((caption, i) => {
    const start = frame(caption.startMs), end = frame(caption.endMs), visibleStart = Math.max(start, frame(suppressUntilMs));
    const before = captions[i - 1], after = captions[i + 1];
    const pointNumber = pointNumbers?.get(i);
    return {
      popup: {
        text: caption.text, start, end,
        ...(words?.length ? { words: matchCaptionTimedWords({ captionText: caption.text, startMs: caption.startMs, endMs: caption.endMs, startFrame: start, endFrame: end, fps, timedWords: words }) } : {}),
        ...(pointNumber ? { pointNumber } : {}),
        contiguousPrev: Boolean(before && start - frame(before.endMs) <= 2),
        contiguousNext: Boolean(after && frame(after.startMs) - end <= 2),
      },
      visibleStart, dur: Math.max(0, end - visibleStart),
      startMs: Math.max(caption.startMs, suppressUntilMs), endMs: caption.endMs, topPercent,
    };
  }), { ...surfaces, hookEndFrame: headlineHookEndFrame(surfaces.headlineHook, fps, frame(last)) });
}

/** The numbers of a list stand on all of its captions or on none: the ones a card says cannot carry theirs. */
function wholeLists<T extends CaptionPopup>(captions: CoordinatedSubtitlePopup<T>[]): CoordinatedSubtitlePopup<T>[] {
  const bare = new Set<number>();
  for (let first = 0; first < captions.length; first++) {
    if (captions[first].popup.pointNumber !== 1) continue;
    let end = first + 1;
    while (captions[end]?.popup.pointNumber === end - first + 1) end++;
    if (captions.slice(first, end).some(caption => caption.dur <= 0)) for (let i = first; i < end; i++) bare.add(i);
  }
  return bare.size ? captions.map((caption, i) => bare.has(i) ? { ...caption, popup: { ...caption.popup, pointNumber: undefined } } : caption) : captions;
}

/**
 * Leaves out what the picture already says: a caption is not drawn while the opening title
 * or a motion card shows all of its words. This is a display decision for one frame of the
 * video. The caption list keeps its length and order, and a caption changes at most once.
 * A caption that stays moves off the art of a card, unless its height was chosen by hand.
 */
export function settleCaptions<T extends CaptionPopup>(
  captions: CoordinatedSubtitlePopup<T>[],
  { fps, headlineHook, hookEndFrame = 0, motionCards, look }: Surfaces,
): CoordinatedSubtitlePopup<T>[] {
  if (!isCurrentLook(look)) return captions;
  const surfaces: Surface[] = [];
  if (headlineHook?.enabled && hookEndFrame > 0) {
    for (const text of [headlineHook.headline, headlineHook.subheadline]) {
      if (text?.trim()) surfaces.push({ text, fromMs: 0, toMs: hookEndFrame / fps * 1000 });
    }
  }
  motionCards?.forEach((motion, card) => surfaces.push(...(motion.texts ?? []).map(line => ({ ...line, card }))));
  const zones = (motionCards ?? []).filter(card => card.captionTop);
  if (!surfaces.length && !zones.length || !captions.length) return wholeLists(captions);

  const keys = captions.map(({ popup }) => textKey(popup.text).key.replaceAll("|", ""));
  const said = keys.join("");
  let saidTo = 0;
  let changed = false;
  const settled = captions.map((caption, i) => {
    const saidFrom = saidTo;
    saidTo += keys[i].length;
    const { popup, visibleStart, dur } = caption;
    const startMs = popup.start / fps * 1000, endMs = popup.end / fps * 1000;
    const window = captionWindow(popup.text, startMs, endMs, spokenClock(popup, fps), surfaces, {
      before: said.slice(Math.max(0, saidFrom - LONGEST_LINE), saidFrom), after: said.slice(saidTo, saidTo + LONGEST_LINE),
    });
    if (window && window[0] === startMs && window[1] === endMs) return caption;
    changed = true;
    const from = Math.max(visibleStart, window ? Math.round(window[0] * fps / 1000) : visibleStart);
    const to = Math.min(visibleStart + dur, window ? Math.round(window[1] * fps / 1000) : visibleStart);
    const left = Math.max(0, to - from);
    const start = left ? from : visibleStart;
    return {
      ...caption, visibleStart: start, dur: left,
      startMs: start / fps * 1000, endMs: (start + left) / fps * 1000,
    };
  });
  const placed = zones.length ? settled.map(caption => {
    if (caption.dur <= 0 || !DEFAULT_TOPS.includes(caption.topPercent) || caption.visibleStart < hookEndFrame) return caption;
    const { startMs, endMs } = caption;
    const card = zones.find(zone => Math.min(zone.endMs, endMs) - Math.max(zone.startMs, startMs) > (endMs - startMs) * .6);
    if (!card?.captionTop || card.captionTop === caption.topPercent) return caption;
    return { ...caption, topPercent: card.captionTop, popup: { ...caption.popup, topPercent: card.captionTop } };
  }) : settled;
  if (!changed) return wholeLists(placed);
  return wholeLists(placed.map((caption, i) => {
    if (!caption.dur) return caption;
    // A caption next to a hidden one comes in and leaves on its own.
    const before = settled[i - 1], after = settled[i + 1];
    const alone = caption.popup.contiguousPrev && before && before.dur !== captions[i - 1].dur || caption.visibleStart > captions[i].visibleStart;
    const last = caption.popup.contiguousNext && after && after.dur !== captions[i + 1].dur || caption.endMs < captions[i].endMs;
    if (!alone && !last) return caption;
    return {
      ...caption,
      popup: { ...caption.popup, ...(alone ? { contiguousPrev: false } : {}), ...(last ? { contiguousNext: false } : {}) },
    };
  }));
}
