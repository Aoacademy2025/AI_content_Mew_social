/**
 * The rows beside a finished clip (`CONTEXT.md`, "Clip Row"): one picture with the words said while it is on screen, and
 * a row by sentence where the clip shows no picture of its own. Pure.
 */
import type {
  ClipRow, ClipRowsFn, ClipSpan, ClipWindow,
} from "@/app/(dashboard)/video-editor/_v2/clip-session-types";
import type { V2Caption } from "@/app/(dashboard)/video-editor/_v2/subtitle-style";
import { baseGraphemeCount } from "@/lib/card-line-budget";
import { isFirstLookText, withLookText } from "@/lib/look";
import { cardCutBoundaries } from "@/lib/tts-timing";

/** A shorter time without a picture is a joint that does not quite meet, and a shorter silence is not the end of a sentence. */
const SHORT_MS = 300;
/** Pictures change on a frame, cards on a millisecond: a card this close before the next picture begins with it. */
const NEAR_MS = 50;
/** A sentence of cards that follow each other without a pause is at least this long. */
const SENTENCE_MS = 2_000;

/** Words as one line. Letters that nobody sees go, every other white space is one space. */
export const oneLine = (text: string) =>
  text.replace(/[^\P{Cc}\s]|[\u00ad\u200b\u2060\ufeff]/gu, "").replace(/\s+/gu, " ");

const THAI = /[฀-๿]/u;
/** What stands between the words of two cards. As the editor joins cards: nothing between Thai and Thai. */
export function between(left: string, right: string): "" | " " {
  if (!left || !right || left.endsWith(" ") || right.startsWith(" ")) return "";
  return THAI.test(left[left.length - 1]) && THAI.test(right[0]) ? "" : " ";
}

/** `said`: how much of the text is said before it, from 0 to 1. */
type WordStart = { place: number; said: number };
/** Every key press asks again for all rows, and cutting Thai costs a third of a millisecond a card. */
const remembered = new Map<string, WordStart[]>();
/** Where a card may be cut: each place is the first letter of a word. The two ends are not in it. */
export function wordStarts(text: string): readonly WordStart[] {
  const key = isFirstLookText() ? `first:${text}` : text;
  const known = remembered.get(key);
  if (known) return known;
  const letters = baseGraphemeCount(text) || 1;
  const starts = cardCutBoundaries(text)
    .filter((place) => !/\s/u.test(text[place]))
    .map((place) => ({ place, said: baseGraphemeCount(text.slice(0, place)) / letters }));
  if (remembered.size >= 4_000) remembered.clear();
  remembered.set(key, starts);
  return starts;
}

/** The last span that has begun by then. */
function spanAt(spans: readonly ClipSpan[], timeMs: number): number {
  let low = 0;
  let high = spans.length - 1;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (spans[middle].startMs <= timeMs) low = middle;
    else high = middle - 1;
  }
  return low;
}

/** The part of a card that belongs to `spans[span]`. */
export type CardPart = { span: number; text: string };

/**
 * Whose words a card holds. A word belongs to the span it starts in, and where it starts is told by the letters before
 * it. `spans` are in the order of time; what is said between two of them belongs to the one before.
 */
export function cardParts(card: V2Caption, spans: readonly ClipSpan[]): CardPart[] {
  if (!spans.length) return [];
  let span = spanAt(spans, card.startMs);
  const next = spans[span + 1];
  if (next && card.startMs > spans[span].startMs && next.startMs - card.startMs <= NEAR_MS) span += 1;
  if (!card.text.trim() || !spans[span + 1] || card.endMs <= spans[span + 1].startMs) return [{ span, text: card.text }];

  const parts: CardPart[] = [];
  let from = 0;
  for (const { place, said } of wordStarts(card.text)) {
    const own = Math.max(span, spanAt(spans, card.startMs + (card.endMs - card.startMs) * said));
    if (own === span) continue;
    parts.push({ span, text: card.text.slice(from, place).trim() });
    from = place;
    span = own;
  }
  parts.push({ span, text: parts.length ? card.text.slice(from).trimStart() : card.text });
  return parts;
}

type Stretch = ClipSpan & { window: ClipWindow | null };

/** The whole time of the clip, cut where the picture changes. Where the presenter fills the screen there is no picture. */
function stretchesOf(windows: readonly ClipWindow[], presenterSpans: readonly ClipSpan[], endMs: number): Stretch[] {
  const ordered = <T extends ClipSpan>(items: readonly T[]) => {
    let at = 0;
    return items
      .map((item) => ({ ...item, startMs: Math.round(item.startMs), endMs: Math.round(item.endMs) }))
      .sort((left, right) => left.startMs - right.startMs)
      .flatMap((item) => {
        const startMs = Math.max(at, item.startMs);
        if (item.endMs <= startMs) return [];
        at = item.endMs;
        return [{ ...item, startMs }];
      });
  };
  const presenter: Stretch[] = ordered(presenterSpans).map(({ startMs, endMs: to }) => ({ startMs, endMs: to, window: null }));
  const seen: Stretch[] = [];
  for (const window of ordered(windows.filter((item) => item.enabled))) {
    let from = window.startMs;
    const show = (to: number) => {
      const whole = from === window.startMs && to === window.endMs;
      if (to - from >= (whole ? 1 : SHORT_MS)) seen.push({ startMs: from, endMs: to, window });
    };
    for (const span of presenter) {
      if (span.endMs <= from || span.startMs >= window.endMs) continue;
      show(span.startMs);
      from = span.endMs;
    }
    show(window.endMs);
  }

  const all: Stretch[] = [];
  let at = 0;
  for (const stretch of [...presenter, ...seen].sort((left, right) => left.startMs - right.startMs)) {
    if (stretch.startMs - at >= SHORT_MS) all.push({ startMs: at, endMs: stretch.startMs, window: null });
    else if (all.length) all[all.length - 1].endMs = stretch.startMs;
    all.push({ ...stretch, startMs: all.length ? stretch.startMs : Math.min(at, stretch.startMs) });
    at = stretch.endMs;
  }
  if (endMs - at >= SHORT_MS || (!all.length && endMs > 0)) all.push({ startMs: at, endMs, window: null });
  else if (all.length) all[all.length - 1].endMs = Math.max(at, endMs);
  return all;
}

/**
 * A stretch without a picture as sentences: at a pause, else about every two seconds at the start of a card. Only the
 * times of the cards count, so a row stays the same row while its words are changed.
 */
function sentences(stretch: Stretch, cards: readonly ClipSpan[]): Stretch[] {
  const pauseBefore = (place: number) => !cards[place] || cards[place].startMs - cards[place - 1].endMs >= SHORT_MS;
  const starts = [stretch.startMs];
  let last = 0;
  for (let place = 1; place < cards.length; place += 1) {
    const { startMs } = cards[place];
    if (last < place) for (last = place; !pauseBefore(last + 1);) last += 1;
    const long = startMs - starts[starts.length - 1] >= SENTENCE_MS && cards[last].endMs - startMs >= SENTENCE_MS;
    if (long || pauseBefore(place)) starts.push(startMs);
  }
  return starts.map((startMs, place) => ({ startMs, endMs: starts[place + 1] ?? stretch.endMs, window: null }));
}

/** Everything else of an edit is only seen in the detailed editor and leaves the picture where it is. */
const BESIDE: readonly string[] = ["fit", "transition", "movement"];
const waits = ({ edit }: ClipWindow) =>
  Object.entries(edit ?? {}).some(([key, value]) => value !== undefined && !BESIDE.includes(key));

export const clipRows: ClipRowsFn = (clip) => withLookText(clip.wordLook, () => rowsOf(clip));

function rowsOf({ windows, captions, durationMs, presenterSpans }: Parameters<ClipRowsFn>[0]): ClipRow[] {
  const endMs = Math.round(Math.max(durationMs, ...windows.map((item) => item.endMs), ...captions.map((item) => item.endMs), 0));
  const stretches = stretchesOf(windows, presenterSpans, endMs);
  const spoken: ClipSpan[][] = stretches.map(() => []);
  for (const card of captions) {
    for (const { span } of cardParts(card, stretches)) {
      const { startMs, endMs: to } = stretches[span];
      spoken[span].push({ startMs: Math.max(startMs, card.startMs), endMs: Math.min(to, card.endMs) });
    }
  }
  const spans = stretches.flatMap((stretch, place) =>
    stretch.window ? [stretch] : spoken[place].length ? sentences(stretch, spoken[place]) : []);

  const rows = spans.map(({ startMs, endMs: to, window }, index): ClipRow => ({
    index, startMs, endMs: to,
    windowIndex: window?.index ?? null,
    picture: window?.picture ?? null,
    keyword: window?.keyword ?? null,
    text: "",
    captionIndexes: [],
    waits: window ? waits(window) : false,
  }));
  captions.forEach((card, place) => {
    for (const { span, text } of cardParts(card, spans)) {
      rows[span].captionIndexes.push(place);
      rows[span].text = joinWords(rows[span].text, text);
    }
  });
  return rows;
}

/** The words of a row with those of its next card. Cards without words leave no trace. */
export function joinWords(before: string, card: string): string {
  const words = oneLine(card);
  if (!words.trim()) return before;
  if (!before || before.endsWith(" ")) return before + words.trimStart();
  return before + between(before, words) + words;
}
