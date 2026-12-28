/**
 * New words for one row of a finished clip. Words that stay keep their card, its time and its colour; what is new goes
 * into the cards it touches. The words of the other rows never change. Pure.
 */
import type {
  ApplyRowTextFn, ClipRow, ClipSpan, ClipWords,
} from "@/app/(dashboard)/video-editor/_v2/clip-session-types";
import type { V2Caption, V2CardOverrides } from "@/app/(dashboard)/video-editor/_v2/subtitle-style";
import { MIN_CAPTION_CARD_MS } from "@/lib/caption-card-editing";
import { baseGraphemeCount } from "@/lib/card-line-budget";
import { between, cardParts, joinWords, oneLine, wordStarts } from "@/lib/clip-rows";
import { withLookText } from "@/lib/look";
import { wordBoundaries } from "@/lib/tts-timing";

/** The server takes no card with more letters. */
const MAX_LETTERS = 4_000;

/** What a row says after this was typed or pasted: one line. A space at the end stays, the next word may follow. */
export const rowTextOf = (typed: string) =>
  oneLine(typed).trimStart().slice(0, MAX_LETTERS).replace(/[\ud800-\udbff]$/, "");

/**
 * For each letter of the old text its place in the new one, or -1. Equal ends first, then the words between them, when
 * most of them are still there: one "ที่" in another sentence is not a word that stayed.
 */
function whereLettersWent(old: string, next: string): Int32Array {
  const went = new Int32Array(old.length).fill(-1);
  const shorter = Math.min(old.length, next.length);
  let start = 0;
  while (start < shorter && old[start] === next[start]) { went[start] = start; start += 1; }
  let tail = 0;
  while (tail < shorter - start && old[old.length - 1 - tail] === next[next.length - 1 - tail]) {
    tail += 1;
    went[old.length - tail] = next.length - tail;
  }

  const wordsBetween = (text: string) => {
    const ends = wordBoundaries(text);
    return ends.slice(1)
      .map((to, place) => ({ from: ends[place], word: text.slice(ends[place], to) }))
      .filter(({ from, word }) => from >= start && from + word.length <= text.length - tail && word.trim());
  };
  const [was, is] = old.length - tail > start && next.length - tail > start ? [wordsBetween(old), wordsBetween(next)] : [[], []];
  if (was.length * is.length > 1_000_000) return went;
  // The longest row of words that both have, in the same order.
  const wide = is.length + 1;
  const equal = new Uint16Array((was.length + 1) * wide);
  for (let left = was.length - 1; left >= 0; left -= 1) {
    for (let right = is.length - 1; right >= 0; right -= 1) {
      equal[left * wide + right] = was[left].word === is[right].word
        ? equal[(left + 1) * wide + right + 1] + 1
        : Math.max(equal[(left + 1) * wide + right], equal[left * wide + right + 1]);
    }
  }
  const stayed: { from: number; to: number; length: number }[] = [];
  for (let left = 0, right = 0; left < was.length && right < is.length;) {
    if (was[left].word === is[right].word) {
      stayed.push({ from: was[left].from, to: is[right].from, length: was[left].word.length });
      left += 1;
      right += 1;
    } else if (equal[(left + 1) * wide + right] >= equal[left * wide + right + 1]) left += 1;
    else right += 1;
  }
  const lettersOf = (items: { word: string }[]) => items.reduce((sum, { word }) => sum + word.length, 0);
  if (stayed.reduce((sum, { length }) => sum + length, 0) * 2 >= Math.min(lettersOf(was), lettersOf(is))) {
    for (const { from, to, length } of stayed) for (let letter = 0; letter < length; letter += 1) went[from + letter] = to + letter;
  }
  return went;
}

/** Two cards may meet here: joined as every row is joined they give the text again, and no letter is torn apart. */
function canMeet(text: string, place: number): boolean {
  if (place <= 0 || place >= text.length) return true;
  const letter = String.fromCodePoint(text.codePointAt(place)!);
  return !/[\s\p{M}\p{Emoji_Modifier}\u200dะาำๅๆฯ\udc00-\udfff]/u.test(letter)
    && text[place - 1] !== "\u200d"
    && between(text.slice(0, place), text.slice(place)) === "";
}

/** Where the cards of the old text meet in the new one. */
function movedJoints(old: string, joints: readonly number[], next: string): number[] {
  const went = whereLettersWent(old, next);
  const letters = (from: number, to: number) => baseGraphemeCount(old.slice(from, to).replace(/\s/gu, ""));
  const wanted = joints.map((joint) => {
    let left = joint - 1;
    while (left >= 0 && went[left] < 0) left -= 1;
    let right = joint;
    while (right < old.length && went[right] < 0) right += 1;
    const from = left < 0 ? 0 : went[left] + 1;
    const to = right < old.length ? went[right] : next.length;
    // Between two words that stayed: what is new belongs to the card before. Else each card gets as much of the new
    // words as it had of the old ones.
    const [goneLeft, goneRight] = [letters(left + 1, joint), letters(joint, right)];
    const share = goneLeft + goneRight ? goneLeft / (goneLeft + goneRight) : 1;
    let place = Math.round(from + (to - from) * share);
    if (share === 0 || share === 1) while (next[place] === " ") place += 1;
    return { from, to, place, sure: (share === 0 || share === 1) && canMeet(next, place) };
  });

  const places = [0, ...wordStarts(next).map(({ place }) => place).filter((place) => canMeet(next, place)), next.length];
  let before = 0;
  return wanted.map(({ from, to, place, sure }, index) => {
    if (!sure) {
      const after = wanted.slice(index).find((item) => item.sure)?.place ?? next.length;
      const nearest = (low: number, high: number) => places
        .filter((item) => item >= Math.max(low, before) && item <= Math.min(high, after))
        .sort((one, two) => Math.abs(one - place) - Math.abs(two - place))[0];
      place = nearest(from, to) ?? nearest(before, after) ?? before;
    }
    before = Math.max(before, place);
    return before;
  });
}

/** One card of the row. `from` is its place in the old list. */
type Own = ClipSpan & { from: number; text: string; changed: boolean };

const inside = (time: ClipSpan, row: ClipSpan): ClipSpan => {
  const startMs = Math.min(Math.max(time.startMs, row.startMs), row.endMs);
  return { startMs, endMs: Math.max(startMs, Math.min(time.endMs, row.endMs)) };
};

/** The cards as they stand in the list now, with the cards of this row as they should be. */
function wordsWith(
  { captions, overrides }: { captions: readonly V2Caption[]; overrides: V2CardOverrides },
  /** Old cards that change, each with what it gives now. */
  changed: ReadonlyMap<number, V2Caption[]>,
  added?: { place: number; card: V2Caption },
) {
  const next = { captions: [] as V2Caption[], overrides: {} as V2CardOverrides };
  for (let place = 0; place <= captions.length; place += 1) {
    if (added?.place === place) next.captions.push(added.card);
    if (place === captions.length) break;
    for (const card of changed.get(place) ?? [captions[place]]) {
      if (overrides[place]) next.overrides[next.captions.length] = overrides[place];
      next.captions.push(card);
    }
  }
  return next;
}

/** A card cut where the rows meet, each part in the time of its row. `own` is what stands in `rowIndex` now. */
const cutAtRows = (card: V2Caption, rows: readonly ClipRow[], rowIndex: number, own?: Own): V2Caption[] =>
  cardParts(card, rows).flatMap(({ span, text }) => {
    if (span !== rowIndex) return [{ ...card, text, ...inside(card, rows[span]) }];
    return own ? [{ ...card, text: own.text, startMs: own.startMs, endMs: own.endMs }] : [];
  });

/** A card that lost its end to the next picture begins earlier, and the card before it gives way. */
function leaveTimeToRead(cards: Own[], captions: readonly V2Caption[], freeFrom: number) {
  for (let place = cards.length - 1; place >= 0; place -= 1) {
    const [before, card] = [cards[place - 1], cards[place]];
    const { startMs, endMs } = captions[card.from];
    const needed = card.endMs - Math.min(MIN_CAPTION_CARD_MS, endMs - startMs);
    const from = Math.max(needed, before ? Math.round((before.startMs + before.endMs) / 2) : freeFrom);
    if (!card.changed || from >= card.startMs) continue;
    card.startMs = from;
    if (before && before.endMs > from) Object.assign(before, { endMs: from, changed: true });
  }
}

export const applyRowText: ApplyRowTextFn = (edit) => withLookText(edit.wordLook, () => rowTextIn(edit));

function rowTextIn({ captions, overrides, rows, rowIndex, text }: Parameters<ApplyRowTextFn>[0]): ClipWords {
  const row = rows[rowIndex];
  const next = rowTextOf(text);
  if (!row || next === row.text) return { captions, overrides };

  const parts = row.captionIndexes.flatMap((from) => captions[from]
    ? cardParts(captions[from], rows).filter(({ span }) => span === rowIndex).map((part) => ({ from, text: part.text }))
    : []);
  if (!parts.length) return firstWords({ captions, overrides, rows, row, text: next });

  // The old text again, and where its cards meet: at the first letter of the later one.
  let old = "";
  const starts = parts.map(({ text: words }) => {
    let start = old.length;
    old = joinWords(old, words);
    while (old[start] === " ") start += 1;
    return start;
  });
  const cuts = [0, ...movedJoints(old, starts.slice(1), next), next.length];

  const cards: Own[] = [];
  let free: ClipSpan | null = null;
  parts.forEach(({ from, text: words }, place) => {
    const time = inside(captions[from], row);
    let own = next.slice(cuts[place], cuts[place + 1]);
    // The space between two cards is not written down where the rule for joining them gives it again.
    if (cuts[place + 1] < next.length && between(own.trimEnd(), next.slice(cuts[place + 1]))) own = own.trimEnd();
    if (own.trim()) {
      const same = own === (place ? oneLine(words) : oneLine(words).trimStart());
      cards.push({ from, text: same ? words : own, ...time, startMs: free?.startMs ?? time.startMs, changed: !same || Boolean(free) });
      free = null;
    } else if (cards.length) {
      const last = cards[cards.length - 1];
      Object.assign(last, { endMs: Math.max(last.endMs, time.endMs), changed: true });
    } else free = { startMs: Math.min(free?.startMs ?? time.startMs, time.startMs), endMs: Math.max(free?.endMs ?? 0, time.endMs) };
  });
  if (!cards.length) cards.push({ from: parts[0].from, text: "", ...free!, changed: true });
  leaveTimeToRead(cards, captions, Math.max(row.startMs, captions[parts[0].from - 1]?.endMs ?? 0));

  const changed = new Map<number, V2Caption[]>();
  for (const { from } of parts) {
    const own = cards.find((card) => card.from === from);
    if (!own || own.changed) changed.set(from, cutAtRows(captions[from], rows, rowIndex, own));
  }
  return wordsWith({ captions, overrides }, changed);
}

/** Words for a row in which nothing was said: one card in the time that is free there. */
function firstWords({ captions, overrides, rows, row, text }: {
  captions: V2Caption[]; overrides: V2CardOverrides; rows: readonly ClipRow[]; row: ClipRow; text: string;
}) {
  const later = captions.findIndex((card) => cardParts(card, rows)[0].span > row.index);
  const place = later < 0 ? captions.length : later;
  const before = captions[place - 1];
  const free = Math.max(row.startMs, before?.endMs ?? 0);
  const endMs = Math.max(row.startMs, Math.min(row.endMs, captions[place]?.startMs ?? row.endMs));
  if (free === row.startMs || endMs - free >= MIN_CAPTION_CARD_MS) {
    return wordsWith({ captions, overrides }, new Map(), { place, card: { text, startMs: free, endMs, tag: "body" } });
  }
  // A long word of the card before is still on screen here. That card is cut, and these words stand between its parts.
  const cut = cutAtRows(before, rows, row.index);
  cut.splice(cut.filter((card) => card.startMs < row.startMs).length, 0, { ...before, text, startMs: row.startMs, endMs });
  return wordsWith({ captions, overrides }, new Map([[place - 1, cut]]));
}
