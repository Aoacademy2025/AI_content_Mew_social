import { matchCaptionTimedWords, normalizeCaptionLexicalText, type CaptionTimedWordInput } from "./caption-timed-words";
import { coordinateSubtitlePopups, subtitleWaitsForHeadline, type FaceBox, type CoordinatedSubtitlePopup } from "./face-safe-placement";
import { isCurrentLook, withLookText, type Look } from "./look";
import type { OverlayMotionCard } from "./motion-visible-copy";
import { headlineHookEndFrame, type HeadlineHookConfig } from "./headline-hook";
import { phraseStands, shownPieces, textKey, textShows, type PictureText, type SaidAround, type VisibleText } from "./shown-text";
import { queuePopupTimings, sanitizeSubtitleDisplayText, smoothFlashPopupTimings } from "./subtitle-text-sanitization";
import { compactStatValue, findActiveStatCard, isAmbiguousStatCaption, statCardTop, withoutTie, type StatCardItem } from "./stat-cards";

const compact = (text: string) => text.replace(/[\s\u200B\u2060]/gu, "");
/** The polite word a sentence closes with says nothing the card leaves out. */
const CLOSING_RE = /(?:นะ)?(?:ครับ|คับ|ค่ะ|คะ|จ้า|จ้ะ|นะ)$/u;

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
    const said = compact(withoutTie(text.trim())).replace(/(?:เปอร์เซ็นต์|percent)(?![A-Za-z])/giu, "%");
    const source = CLOSING_RE.test(label) ? said : said.replace(CLOSING_RE, "");
    if (source === label || compactStatValue(text) === card.valueText) return null;
    // Re-extracting the card drops punctuation. Require all remaining
    // characters, including qualifiers, to appear on the rendered label.
    const at = source.indexOf(card.valueText);
    if (at >= 0 && source.slice(0, at) + source.slice(at + card.valueText.length) === label) return null;
    // One half of a phrase that the card shows whole. The card leaves out the polite ending.
    const above = compact(card.aboveText ?? ""), whole = above + card.valueText + label.slice(above.length);
    const half = source.replace(/(?:นะ)?(?:คะ|ค่ะ|ครับ)$/u, "");
    if (above && half && (whole.startsWith(half) || whole.endsWith(half) && !/[0-9.,]$/u.test(whole.slice(0, -half.length)))) return null;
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
  source?: string;
};
type Surfaces = {
  fps: number;
  headlineHook?: { enabled?: boolean; headline?: string; subheadline?: string; topPercent?: number; startMs?: number; wholeClip?: boolean } | null;
  hookEndFrame?: number;
  motionCards?: readonly OverlayMotionCard[] | null;
  /** Omitted: a caption design from before this step. Its captions stay as they come. */
  look?: Look;
};

/** Spoken words may be missing on the picture for this long, give or take half a frame. */
const BLINK_MS = 317;
/** Short gaps in one caption may add up to this. A caption for them would only say the rest twice. */
const GAPS_MS = 500;
/** Nobody notices a gap this short, such as the change from one line to the next. */
const UNSEEN_MS = 100;
/** A caption that comes in late or leaves early is there for at least this long. Before a picture that brings
 * its words sooner, and keeps them, it would only flash or say them twice, so it is left out. */
const LEAST_SHOWN_MS = 600;
/** The part of a caption that leaves to the picture is said for at least this long. */
const LEAST_LEFT_MS = 1_000;
/** No text on a card or in a title is longer than this. */
const LONGEST_LINE = 400;
/** A space between two phrases. One next to a number or a Latin word is only how those are written. */
const PHRASE_GAP = /(?<=[.,!?…:;%])\s+(?![0-9])|(?<![A-Za-z0-9฿$])\s+(?![A-Za-z0-9฿$])/gu;
/** Caption heights that come with a preset or a clip style. Any other one was chosen by hand. */
const DEFAULT_TOPS: readonly number[] = [55, 72, 74, 76, 77, 78, 80, 82];

/** A free place above this is where the opening title stands. */
const TITLE_ENDS = 30;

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
  let missingMs = 0, longestMs = 0, lateMs = 0, runFrom = startMs, runTo = startMs, from = endMs, to = startMs;
  const missing = (gapFrom: number, gapTo: number, showFrom: number, showTo: number) => {
    if (gapTo - gapFrom <= UNSEEN_MS) return;
    missingMs += gapTo - gapFrom;
    // Two phrases in a row without words are one gap.
    if (gapFrom - runTo > 1) runFrom = gapFrom;
    runTo = gapTo;
    if (runFrom - startMs < 1 && runTo - startMs <= LEAST_SHOWN_MS && showTo < endMs) lateMs = runTo - startMs;
    longestMs = Math.max(longestMs, runTo - runFrom);
    from = Math.min(from, showFrom);
    to = Math.max(to, showTo);
  };
  pieces.forEach((piece, i) => {
    // A joining word that the card leaves out is said too.
    const saidMs = spokenAt(i ? piece.from : 0);
    const untilMs = i + 1 < pieces.length ? spokenAt(pieces[i + 1].from) : endMs;
    // The next card or the title can carry the same words on.
    const lines = near.filter(line => line === near[piece.index] || textShows(text, piece.from, piece.to, line, around))
      .sort((a, b) => a.fromMs - b.fromMs);
    let shownMs = 0, shownTo = -Infinity;
    for (const line of lines) {
      shownMs += Math.max(0, line.toMs - Math.max(shownTo, line.fromMs));
      shownTo = Math.max(shownTo, line.toMs);
    }
    if (shownMs < least - UNSEEN_MS) return missing(saidMs, untilMs, startMs, endMs);
    let at = saidMs;
    for (const line of lines) {
      if (at < untilMs) missing(at, Math.min(untilMs, line.fromMs), at === saidMs ? startMs : at, line.fromMs);
      at = Math.max(at, line.toMs);
    }
    missing(at, untilMs, at, endMs);
  });
  // A card that turned its page before the last word was said has shown them all: the same words would come back below.
  const tailMs = runFrom > startMs && endMs - runTo < 1 && from === runFrom ? runTo - runFrom : 0;
  const nextPage = surfaces.some(({ card, fromMs, toMs }) => card !== undefined && toMs > endMs && fromMs <= endMs + BLINK_MS);
  if (tailMs && nextPage && tailMs <= LEAST_SHOWN_MS && missingMs <= tailMs && runFrom - startMs >= LEAST_SHOWN_MS) return null;
  if (lateMs && missingMs <= lateMs || longestMs <= BLINK_MS && missingMs <= Math.min(GAPS_MS, (endMs - startMs) / 2)) return null;
  to = Math.min(endMs, Math.max(to, from + least));
  from = Math.max(startMs, Math.min(from, to - least));
  // On its own time it comes and goes with the voice, unless the words stand on a new picture from its first frame.
  if (from - startMs <= BLINK_MS) from = startMs;
  if (endMs - to <= BLINK_MS && !near.some(line => line.atCut && Math.abs(line.fromMs - to) < 1)) to = endMs;
  return [from, to];
}

/** What a caption says, without the line break of its drawing. */
const plainText = ({ text, source }: CaptionPopup) => source && compact(source) === compact(text) ? source : text;

/** When each letter of a caption's key is said: by its words where they are known, evenly between them. */
function spokenClock(popup: CaptionPopup, fps: number): (offset: number) => number {
  const { start, end, words } = popup, { key } = textKey(plainText(popup));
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

/**
 * A long caption of which the picture shows a part, cut there for display: the phrases on the
 * picture are left out while they are said, the others stand below in their own time.
 * It is cut between two phrases only, and never into something too short to read.
 */
function captionParts<T extends CaptionPopup>(
  caption: CoordinatedSubtitlePopup<T>, fps: number, surfaces: readonly Surface[], around: SaidAround,
): CoordinatedSubtitlePopup<T>[] {
  const { popup, visibleStart, dur } = caption, text = plainText(popup);
  const startMs = popup.start / fps * 1000, endMs = popup.end / fps * 1000;
  const first = text.search(/\S/u), gaps = [...text.trimEnd().matchAll(PHRASE_GAP)].filter(({ index }) => index > first);
  const phrases = [{ index: 0, 0: text.slice(0, first) }, ...gaps].map(({ index, 0: space }, i) =>
    ({ from: index + space.length, to: gaps[i]?.index ?? text.trimEnd().length }));
  // The numbers of a list belong to whole captions.
  if (dur <= 0 || popup.pointNumber || phrases.length < 2 || endMs - startMs < LEAST_LEFT_MS + LEAST_SHOWN_MS
    || !surfaces.some(line => line.toMs > startMs && line.fromMs < endMs)) return [caption];
  const { key } = textKey(text), clock = spokenClock(popup, fps);
  const at = [...phrases.map(({ from }) => textKey(text.slice(0, from)).key.length), key.length];
  const ms = at.map((offset, i) => i ? i < phrases.length ? clock(offset) : endMs : startMs);
  const said = (from: number, to: number) => text.slice(phrases[from].from, phrases[to - 1].to);
  const onPicture = (from: number, to: number) => {
    const before = around.before + key.slice(0, at[from]), after = key.slice(at[to]) + around.after;
    return ms[to] - ms[from] >= LEAST_LEFT_MS && phraseStands(key.slice(0, at[from]), key.slice(at[to]))
      && !captionWindow(said(from, to), ms[from], ms[to], offset => clock(at[from] + offset), surfaces, { before: before.replaceAll("|", ""), after: after.replaceAll("|", "") });
  };
  const parts: { from: number; to: number; left: boolean }[] = [];
  const add = (from: number, to: number, left: boolean) => {
    const last = parts[parts.length - 1];
    if (last && !left && !last.left) last.to = to;
    else parts.push({ from, to, left });
  };
  for (let from = 0; from < phrases.length;) {
    let to = phrases.length;
    while (to > from && !onPicture(from, to)) to--;
    add(from, Math.max(to, from + 1), to > from);
    from = Math.max(to, from + 1);
  }
  // Words too short to stand alone keep the phrase next to them.
  for (;;) {
    const lasts = ({ from, to }: { from: number; to: number }) => ms[to] - ms[from];
    const i = parts.findIndex(part => !part.left && lasts(part) < LEAST_SHOWN_MS);
    const near = [parts[i - 1], parts[i + 1]].filter(part => i >= 0 && part?.left).sort((a, b) => lasts(a) - lasts(b))[0];
    if (!near) break;
    near.left = false;
    const again = parts.splice(0);
    again.forEach(part => add(part.from, part.to, part.left));
  }
  if (parts.length < 2) return [caption];
  return parts.map(({ from, to }, i) => {
    const start = from ? Math.round((ms[from] / 1000) * fps) : popup.start, end = to < phrases.length ? Math.round((ms[to] / 1000) * fps) : popup.end;
    const shows = Math.max(visibleStart, start), left = Math.max(0, Math.min(visibleStart + dur, end) - shows);
    const words = popup.words?.filter(word => word.startFrame >= start && word.startFrame < end);
    const fits = words?.length && normalizeCaptionLexicalText(words.map(({ word }) => word).join("")) === normalizeCaptionLexicalText(said(from, to));
    return {
      ...caption, ...(i ? { saidBefore: undefined } : {}), visibleStart: shows, dur: left, startMs: shows / fps * 1000, endMs: (shows + left) / fps * 1000,
      popup: {
        ...popup, text: said(from, to), source: undefined, start, end, ...(popup.words ? { words: fits ? words : [] } : {}),
        ...(i ? { contiguousPrev: true } : {}), ...(i < parts.length - 1 ? { contiguousNext: true } : {}),
      },
    };
  });
}

/** When a caption that opens with the last words of the title comes in: after the title, so that nobody reads them twice. */
function afterTitle(popup: CaptionPopup, fps: number, titles: readonly Surface[]): number | null {
  const startMs = popup.start / fps * 1000, endMs = popup.end / fps * 1000, text = compact(plainText(popup));
  const clock = spokenClock(popup, fps);
  for (const { text: title, toMs } of titles) {
    if (startMs <= 0 || toMs <= startMs || endMs - toMs < LEAST_SHOWN_MS) continue;
    let said = "";
    for (const word of popup.words?.length ? popup.words.map(({ word }) => word) : plainText(popup).trim().split(/\s+/u)) {
      said += compact(word);
      if (said.length >= text.length || !text.startsWith(said)) break;
      // A word that the title does not have may miss its first moment only.
      if (said.length > 2 && compact(title).endsWith(said) && clock(textKey(said).key.length) >= toMs - BLINK_MS) return toMs;
    }
  }
  return null;
}

/** The captions of the web preview, laid out like the exported file. `popup.index` is the caption's place in the list. */
export function previewCaptions(
  captions: readonly { text: string; startMs: number; endMs: number }[],
  { suppressUntilMs = 0, topPercent, words, pointNumbers, clipMs = 0, resolveFaceBoxesAtMs, ...surfaces }: Omit<Surfaces, "hookEndFrame"> & {
    headlineHook?: HeadlineHookConfig | null; suppressUntilMs?: number; topPercent: number;
    resolveFaceBoxesAtMs?: (ms: number) => readonly FaceBox[] | undefined;
    /** When each word is said, as the file gets it. */
    words?: readonly CaptionTimedWordInput[] | null;
    pointNumbers?: ReadonlyMap<number, number>;
    /** How long the clip is. Left out: until its last caption ends. */
    clipMs?: number;
  },
) {
  const { fps, look } = surfaces, current = isCurrentLook(look);
  const frame = (ms: number) => Math.round((ms / 1000) * fps);
  const popup = (index: number, text: string, start: number, end: number) => {
    const { startMs, endMs } = captions[index], pointNumber = pointNumbers?.get(index);
    return {
      index, text, start, end,
      ...(words?.length ? { words: matchCaptionTimedWords({ captionText: text, startMs, endMs, startFrame: start, endFrame: end, fps, timedWords: words }) } : {}),
      ...(pointNumber ? { pointNumber } : {}),
    };
  };
  const total = Math.max(frame(Math.max(clipMs, captions[captions.length - 1]?.endMs ?? 0)), fps);
  let popups: ReturnType<typeof popup>[];
  if (current) {
    // The file leaves out empty captions, moves overlapping ones apart and gives a very short one more time.
    const filled = captions.map(({ text, startMs, endMs }, index) =>
      ({ index, text: withLookText(look, () => sanitizeSubtitleDisplayText(text)), start: frame(startMs), end: frame(endMs) })).filter(({ text }) => text);
    popups = smoothFlashPopupTimings(queuePopupTimings(filled, total)
      .flatMap((time, i) => time ? [popup(filled[i].index, filled[i].text, time.start, time.end)] : []), total, fps);
  } else popups = captions.map(({ text, startMs, endMs }, index) => popup(index, text, frame(startMs), frame(endMs)));
  const hookEndFrame = headlineHookEndFrame(surfaces.headlineHook, fps, total);
  const timed = surfaces.headlineHook?.startMs || surfaces.headlineHook?.wholeClip;
  if (timed) {
    const cards = popups.map((item, i) => ({
      ...item, topPercent,
      contiguousPrev: i > 0 && item.start - popups[i - 1].end <= 2,
      contiguousNext: i + 1 < popups.length && popups[i + 1].start - item.end <= 2,
    }));
    return settleCaptions(coordinateSubtitlePopups({ popups: cards, fps, resolveFaceBoxesAtMs, headlineHook: surfaces.headlineHook, hookEndFrame }),
      { ...surfaces, hookEndFrame });
  }
  return settleCaptions(popups.map((item, i) => {
    const { start, end } = item, caption = captions[item.index], visibleStart = Math.max(start, frame(suppressUntilMs));
    const before = popups[i - 1], after = popups[i + 1];
    const at = (at: number, ms: number) => at === frame(ms) ? ms : at / fps * 1000;
    return {
      popup: {
        ...item,
        contiguousPrev: Boolean(before && start - before.end <= 2),
        contiguousNext: Boolean(after && after.start - end <= 2),
      },
      visibleStart, dur: Math.max(0, end - visibleStart),
      startMs: Math.max(at(start, caption.startMs), suppressUntilMs), endMs: at(end, caption.endMs), topPercent,
    };
  }), { ...surfaces, hookEndFrame });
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
 * or a motion card shows all of its words, and a long one of which the picture shows a part
 * comes back in parts. This is a display decision: no word leaves the caption list itself.
 * A caption that stays moves off the art of a card, unless its height was chosen by hand.
 */
export function settleCaptions<T extends CaptionPopup>(
  list: CoordinatedSubtitlePopup<T>[],
  { fps, headlineHook, hookEndFrame = 0, motionCards, look }: Surfaces,
): CoordinatedSubtitlePopup<T>[] {
  if (!isCurrentLook(look)) return list;
  const surfaces: Surface[] = [];
  if (headlineHook?.enabled && !headlineHook.startMs && !headlineHook.wholeClip && hookEndFrame > 0) {
    for (const text of [headlineHook.headline, headlineHook.subheadline]) {
      if (text?.trim()) surfaces.push({ text, fromMs: 0, toMs: hookEndFrame / fps * 1000 });
    }
  }
  const titles = [...surfaces];
  motionCards?.forEach((motion, card) => surfaces.push(...(motion.texts ?? []).map(line => ({ ...line, card }))));
  const zones = (motionCards ?? []).filter(card => card.captionTop);
  if (!surfaces.length && !zones.length || !list.length) return wholeLists(list);

  const spoken = (captions: typeof list) => {
    const keyOf = (text: string) => textKey(text).key.replaceAll("|", "");
    const keys = captions.map(({ popup, saidBefore = "" }) => [keyOf(saidBefore), keyOf(plainText(popup))]), said = keys.flat().join("");
    let to = 0;
    return keys.map(([unseen, key]) => {
      const from = to + unseen.length;
      to = from + key.length;
      return { before: said.slice(Math.max(0, from - LONGEST_LINE), from), after: said.slice(to, to + LONGEST_LINE) };
    });
  };
  const wholes = spoken(list);
  const captions = list.flatMap((caption, i) => captionParts(caption, fps, surfaces, wholes[i]));
  const around = captions.length === list.length ? wholes : spoken(captions);
  let changed = false;
  const windows = captions.map((caption, i) => {
    const { popup, visibleStart, dur } = caption;
    const startMs = popup.start / fps * 1000, endMs = popup.end / fps * 1000;
    const window = captionWindow(plainText(popup), startMs, endMs, spokenClock(popup, fps), surfaces, around[i]);
    if (window && window[0] === startMs) window[0] = afterTitle(popup, fps, titles) ?? startMs;
    return window;
  });
  const settled = captions.map((caption, i) => {
    const { popup, visibleStart, dur } = caption;
    const startMs = popup.start / fps * 1000, endMs = popup.end / fps * 1000;
    const next = captions[i + 1];
    // "พอชน" for a moment, before a card that says "พอชนกับอากาศ…" and leaves no other caption of it.
    const opensCard = popup.contiguousNext && next && !windows[i + 1] && endMs - startMs < LEAST_SHOWN_MS && surfaces.some(({ text, fromMs, card }) =>
      card !== undefined && fromMs > startMs && fromMs - startMs <= LEAST_LEFT_MS && compact(text).startsWith(compact(plainText(popup)) + compact(plainText(next.popup))));
    const window = opensCard ? null : windows[i];
    if (window && window[0] === startMs && window[1] === endMs) return caption;
    changed = true;
    const from = Math.max(visibleStart, window ? Math.round((window[0] / 1000) * fps) : visibleStart);
    const to = Math.min(visibleStart + dur, window ? Math.round((window[1] / 1000) * fps) : visibleStart);
    const left = Math.max(0, to - from);
    const start = left ? from : visibleStart;
    return {
      ...caption, visibleStart: start, dur: left,
      startMs: start / fps * 1000, endMs: (start + left) / fps * 1000,
    };
  });
  const placed = zones.length ? settled.map(caption => {
    if (caption.dur <= 0 || !DEFAULT_TOPS.includes(caption.topPercent)) return caption;
    const { startMs, endMs } = caption;
    const card = zones.find(zone => Math.min(zone.endMs, endMs) - Math.max(zone.startMs, startMs) > (endMs - startMs) * .6);
    if (!card?.captionTop || card.captionTop === caption.topPercent) return caption;
    if (headlineHook?.wholeClip || headlineHook?.startMs) {
      if (caption.visibleStart < hookEndFrame && endMs > (headlineHook.startMs ?? 0)
        && subtitleWaitsForHeadline(card.captionTop, { topPercent: headlineHook.topPercent })) return caption;
    } else if (card.captionTop < TITLE_ENDS && caption.visibleStart < hookEndFrame) return caption;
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
