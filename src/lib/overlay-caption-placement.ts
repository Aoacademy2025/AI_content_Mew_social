import type { CoordinatedSubtitlePopup } from "./face-safe-placement";
import { isCurrentLook, type Look } from "./look";
import type { OverlayMotionCard } from "./motion-visible-copy";
import { headlineHookEndFrame, type HeadlineHookConfig } from "./headline-hook";
import { shownPieces, textKey, TITLE_TAIL_MS, type VisibleText } from "./shown-text";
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
};
type Surfaces = {
  fps: number;
  headlineHook?: { enabled?: boolean; headline?: string; subheadline?: string; topPercent?: number } | null;
  hookEndFrame?: number;
  motionCards?: readonly OverlayMotionCard[] | null;
  /** Omitted: a caption design from before this step. Its captions stay as they come. */
  look?: Look;
};

/** The picture may bring a word this much later than the voice does. */
const LATE_MS = 700;
/** The same words may be gone this long between two cards. */
const GAP_MS = 500;
/** What is left of a caption after its title or card has gone. Too short to read again. */
const TAIL_MS = 1_000;
const LEAST_SHOWN_MS = 600;
/** Caption heights that come with a preset or a clip style. Any other one was chosen by hand. */
const DEFAULT_TOPS: readonly number[] = [72, 74, 76, 77, 78, 80, 82];

/** The part of a caption that still has to be drawn, in ms, or null when none of it has. */
function captionWindow(
  text: string, startMs: number, endMs: number,
  spokenAt: (offset: number, length: number) => number,
  surfaces: readonly (VisibleText & { title?: boolean })[],
): [number, number] | null {
  const near = surfaces.filter(line => line.toMs > startMs && line.fromMs < endMs);
  const pieces = near.length ? shownPieces(text, near.map(line => line.text)) : null;
  if (!pieces) return [startMs, endMs];
  const { key } = textKey(text);
  let from = startMs;
  let to = endMs;
  let tailMs = TAIL_MS;
  let atCut = false;
  for (const piece of pieces) {
    const words = key.slice(piece.from, piece.to);
    let { fromMs, toMs, title } = near[piece.index];
    // The next card or the title can carry the same words on.
    for (const line of near) {
      if (line === near[piece.index] || line.fromMs > toMs + GAP_MS || line.toMs < fromMs - GAP_MS) continue;
      if (!textKey(line.text).key.includes(words)) continue;
      fromMs = Math.min(fromMs, line.fromMs);
      if (line.toMs > toMs) ({ toMs, title } = line);
    }
    if (fromMs > spokenAt(piece.from, key.length) + LATE_MS && fromMs > from) {
      from = fromMs;
      atCut = !!near[piece.index].atCut;
    }
    if (toMs < spokenAt(piece.to, key.length) - GAP_MS / 2 && toMs < to) {
      to = toMs;
      tailMs = title ? TITLE_TAIL_MS : TAIL_MS;
    }
  }
  const left = endMs - to;
  const over = left < TAIL_MS || left <= tailMs && tailMs > TAIL_MS || left <= Math.min(TAIL_MS * 1.5, (endMs - startMs) / 4);
  if (from > startMs) {
    return over && (atCut || endMs - from > LEAST_SHOWN_MS) ? [startMs, from] : [startMs, endMs];
  }
  return over ? null : [to, endMs];
}

/** The captions of the web preview, laid out like the exported file. Index and length stay the same. */
export function previewCaptions(
  captions: readonly { text: string; startMs: number; endMs: number }[],
  { suppressUntilMs = 0, topPercent, ...surfaces }: Omit<Surfaces, "hookEndFrame"> & {
    headlineHook?: HeadlineHookConfig | null; suppressUntilMs?: number; topPercent: number;
  },
) {
  const { fps } = surfaces;
  const frame = (ms: number) => Math.round(ms * fps / 1000);
  const last = captions.reduce((end, caption) => Math.max(end, caption.endMs), 0);
  return settleCaptions(captions.map((caption, i) => {
    const start = frame(caption.startMs), end = frame(caption.endMs), visibleStart = Math.max(start, frame(suppressUntilMs));
    const before = captions[i - 1], after = captions[i + 1];
    return {
      popup: {
        text: caption.text, start, end,
        contiguousPrev: Boolean(before && start - frame(before.endMs) <= 2),
        contiguousNext: Boolean(after && frame(after.startMs) - end <= 2),
      },
      visibleStart, dur: Math.max(0, end - visibleStart),
      startMs: Math.max(caption.startMs, suppressUntilMs), endMs: caption.endMs, topPercent,
    };
  }), { ...surfaces, hookEndFrame: headlineHookEndFrame(surfaces.headlineHook, fps, frame(last)) });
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
  const surfaces: (VisibleText & { title?: boolean })[] = [];
  if (headlineHook?.enabled && hookEndFrame > 0) {
    for (const text of [headlineHook.headline, headlineHook.subheadline]) {
      if (text?.trim()) surfaces.push({ text, fromMs: 0, toMs: hookEndFrame / fps * 1000, title: true });
    }
  }
  for (const card of motionCards ?? []) surfaces.push(...card.texts ?? []);
  const zones = (motionCards ?? []).filter(card => card.captionTop);
  if (!surfaces.length && !zones.length || !captions.length) return captions;

  let changed = false;
  const settled = captions.map(caption => {
    const { popup, visibleStart, dur } = caption;
    const startMs = popup.start / fps * 1000, endMs = popup.end / fps * 1000;
    const words = popup.words ?? [];
    const spoken = words.map(word => textKey(word.word).key.length);
    const letters = spoken.reduce((sum, length) => sum + length, 0);
    const window = captionWindow(popup.text, startMs, endMs, (offset, length) => {
      const share = offset / Math.max(1, length);
      let at = share * letters;
      for (let i = 0; letters > 0 && i < words.length; i++) {
        if (at <= spoken[i] && spoken[i]) {
          const { startFrame, endFrame } = words[i];
          return (startFrame + (endFrame - startFrame) * at / spoken[i]) / fps * 1000;
        }
        at -= spoken[i];
      }
      return startMs + (endMs - startMs) * share;
    }, surfaces);
    if (window && window[0] === startMs && window[1] === endMs) return caption;
    changed = true;
    const from = Math.max(visibleStart, window ? Math.round(window[0] * fps / 1000) : visibleStart);
    const to = Math.min(visibleStart + dur, window ? Math.round(window[1] * fps / 1000) : visibleStart);
    const left = to - from >= fps * .3 ? to - from : 0;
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
  if (!changed) return placed;
  return placed.map((caption, i) => {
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
  });
}
