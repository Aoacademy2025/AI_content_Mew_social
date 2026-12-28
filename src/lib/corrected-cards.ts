import { baseGraphemeCount } from "./card-line-budget";
import { between, oneLine } from "./clip-rows";
import type { MotionSceneProps, MotionTemplateConfig } from "./motion-broll-catalog";
import { speechOf, spokenKey, spokenPhrases, timeMotionCard, type SpokenToken } from "./motion-insert-copy";
import { tokenizeWords } from "./tts-timing";

/** Words the customer corrects in the captions, brought to the cards that show them. */

type Caption = { text: string; startMs: number; endMs: number };
/** A whole word or number with the signs that belong to it. `from` to `to` count its letters in the text. */
type Word = { form: string; start: number; end: number; from: number; to: number };
/** Letters `from` to `to` of what was said are now `text`. */
type Change = {
  from: number; to: number; text: string; letters: number;
  /** The caption also has the word before it, or the word after it. */
  before: boolean; after: boolean;
  /** More words than there were: some may belong to what is said next to them. */
  more: boolean;
  startMs: number; endMs: number;
};
type Clock = { start: readonly number[]; end: readonly number[] };
type Place = { a: number; b: number; said: boolean };

const SIGN = /[\p{Sc}\p{Sm}%°]/u;
/** What a card can store: rows, letters in one row, and letters under all of them. */
const MAX_ROWS = 6;
const MAX_ROW = 80;
const MAX_SUBTITLE = 120;
/** Captions in a row that have to be the same before they count as found again. */
const SURE = 3;
const EXACT_MS = 5;

/** How a word is compared: "1,290" is "1290", and "2.5" is not "25". */
const formOf = (text: string) => text
  .replace(/(?<=[\d๐-๙]),(?=[\d๐-๙])/gu, "")
  .replace(/(?<![\d๐-๙])[.]|[.](?![\d๐-๙])|[^\p{L}\p{M}\p{N}\p{Sc}\p{Sm}%°.−-]/gu, "");

/** Where each letter that is heard stands in the text. */
const placesOf = (text: string) => [...text.matchAll(/[\p{L}\p{M}\p{N}%฿]/gu)]
  .flatMap(({ index, 0: letter }) => letter.length > 1 ? [index, index + 1] : [index]);

/** A stretch of the text with the signs that touch it. */
function withSigns(text: string, start: number, end: number): [number, number] {
  while (start > 0 && SIGN.test(text[start - 1])) start--;
  if (/[-−]/u.test(text[start - 1] ?? "") && /[\d๐-๙]/u.test(text[start]) && !/\S/u.test(text[start - 2] ?? " ")) start--;
  while (end < text.length && SIGN.test(text[end])) end++;
  return [start, end];
}

function wordsOf(text: string): Word[] {
  const places = placesOf(text), words: Word[] = [];
  const add = (from: number, to: number) => {
    const [start, end] = withSigns(text, places[from], places[to - 1] + 1);
    while (to < places.length && places[to] < end) to++;
    words.push({ form: formOf(text.slice(start, end)), start, end, from, to });
    return to;
  };
  let next = 0;
  for (const { startChar, endChar } of tokenizeWords(text)) {
    while (next < places.length && places[next] < startChar) next = add(next, next + 1);
    let to = next;
    while (to < places.length && places[to] < endChar) to++;
    if (to > next) next = add(next, to);
  }
  while (next < places.length) next = add(next, next + 1);
  return words;
}

/** What was changed in one stretch of captions. A caption that starts exactly with a word is compared by itself. */
function changesIn(text: string, from: number, said: Clock, captions: readonly Caption[]): Change[] {
  const starts = wordsOf(text).map((word) => word.from).filter((at) => at > 0), places = placesOf(text);
  const changes: Change[] = [];
  let first = 0, at = 0;
  for (let card = 1; card <= captions.length; card++) {
    const cut = card === captions.length ? places.length
      : starts.find((one) => one > at && Math.abs(said.start[from + one] - captions[card].startMs) <= EXACT_MS);
    if (cut === undefined) continue;
    const piece = text.slice(at ? places[at - 1] + 1 : 0, places[cut] ?? text.length);
    changes.push(...wordChanges(piece, from + at, said, captions.slice(first, card)));
    [first, at] = [card, cut];
  }
  return captions.length ? changes : wordChanges(text, from, said, []);
}

/** What was changed there, word by word. */
function wordChanges(text: string, from: number, said: Clock, captions: readonly Caption[]): Change[] {
  const old = wordsOf(text);
  const now = captions.flatMap((caption, card) => {
    const line = oneLine(caption.text), all = placesOf(line).length || 1;
    return wordsOf(line).map((word) => ({
      ...word, card, line, atMs: caption.startMs + (caption.endMs - caption.startMs) * word.from / all,
    }));
  });
  // The longest text that stayed. Of two equal ones the one said at the same time.
  const width = now.length + 1;
  const best = new Float64Array((old.length + 1) * width);
  const kept = (i: number, j: number) => old[i].form && old[i].form === now[j].form
    ? old[i].to - old[i].from + .5 / (1 + Math.abs(said.start[from + old[i].from] - now[j].atMs) / 1_000) : -Infinity;
  for (let i = old.length - 1; i >= 0; i--) for (let j = now.length - 1; j >= 0; j--) {
    best[i * width + j] = Math.max(best[(i + 1) * width + j], best[i * width + j + 1], best[(i + 1) * width + j + 1] + kept(i, j));
  }
  const pairs: [number, number][] = [];
  for (let i = 0, j = 0; i < old.length && j < now.length;) {
    if (best[i * width + j] === best[(i + 1) * width + j + 1] + kept(i, j)) pairs.push([i++, j++]);
    else if (best[i * width + j] === best[(i + 1) * width + j]) i++;
    else j++;
  }
  const changes: Change[] = [];
  let [i, j] = [0, 0];
  for (const [nextOld, nextNow] of [...pairs, [old.length, now.length]]) {
    const gone = old.slice(i, nextOld), came = now.slice(j, nextNow);
    if (gone.length || came.length) {
      const at = from + (gone[0]?.from ?? old[i]?.from ?? placesOf(text).length), to = gone.length ? from + gone[gone.length - 1].to : at;
      const before = !!came.length && now[j - 1]?.card === came[0].card;
      const after = !!came.length && now[nextNow]?.card === came[came.length - 1].card;
      let words = before && /\s$/u.test(came[0].line.slice(now[j - 1].end, came[0].start)) ? " " : "";
      for (let k = 0; k < came.length; k++) {
        const last = came[k - 1];
        const word = came[k].line.slice(last?.card === came[k].card ? last.end : came[k].start, came[k].end);
        words += (last?.card === came[k].card ? "" : between(words, word)) + word;
      }
      if (after && /^\s/u.test(now[nextNow].line.slice(came[came.length - 1].end, now[nextNow].start))) words += " ";
      const cards = came.map((word) => captions[word.card]);
      changes.push({
        from: at, to, text: words, letters: spokenKey(words).length, before, after, more: came.length > gone.length,
        startMs: Math.min(said.start[at] ?? Infinity, ...cards.map((card) => card.startMs)),
        endMs: Math.max(to > at ? said.end[to - 1] : 0, ...cards.map((card) => card.endMs)),
      });
    }
    [i, j] = [nextOld + 1, nextNow + 1];
  }
  return changes;
}

export type Corrections = ReturnType<typeof correctionsOf>;

/** What was said, and what the captions say there now. */
export function correctionsOf(
  was: { captions: readonly Caption[]; words?: readonly SpokenToken[] | null; fullText?: string | null }, now: readonly Caption[],
) {
  const cards = was.captions.map((caption) => caption.text).join(" ");
  const text = was.fullText && spokenKey(was.fullText) === spokenKey(cards) ? was.fullText : cards;
  const places = placesOf(text), captioned = speechOf(was.captions, spokenKey), worded = speechOf(was.words ?? [], spokenKey);
  const said = worded.key === captioned.key ? worded : captioned;
  const keys = now.map((caption) => spokenKey(caption.text));
  const slice = (from: number, to: number) => text.slice(...withSigns(text, places[from], places[to - 1] + 1));
  const same = (card: number, at: number) => said.key.startsWith(keys[card], at)
    && formOf(slice(at, at + keys[card].length)) === formOf(oneLine(now[card].text).trim());
  const changes: Change[] = [];
  for (let card = 0, at = 0; card < now.length || at < said.key.length;) {
    if (card < now.length && keys[card] && same(card, at)) { at += keys[card++].length; continue; }
    // Changed from here on. It ends where the captions are the same again, at about the same time.
    let next = card, found = said.key.length;
    while (++next < now.length) {
      const run = keys.slice(next, next + SURE), all = run.join("");
      if (!keys[next]) continue;
      let near = -1;
      for (let place = said.key.indexOf(all, at); place >= 0; place = said.key.indexOf(all, place + 1)) {
        if (next + run.length >= now.length && place + all.length < said.key.length) continue;
        let letters = place;
        if (!run.every((key, i) => !key || same(next + i, (letters += key.length) - key.length))) continue;
        const off = (one: number) => Math.abs(said.start[one] - now[next].startMs);
        if (near < 0 || off(place) < off(near)) near = place;
      }
      if (near >= 0) { found = near; break; }
    }
    next = Math.min(next, now.length);
    const old = found > at ? text.slice(at ? places[at - 1] + 1 : 0, places[found] ?? text.length) : "";
    changes.push(...changesIn(old, at, said, now.slice(card, next)));
    [card, at] = [next, found];
    if (next >= now.length) break;
  }

  // How many letters the captions have now before each letter that was said. A place where
  // something was put in has two answers, and the inside of a changed stretch has none.
  const low: number[] = [], high: number[] = [], back = new Map<number, number[]>();
  let moved = 0, change = 0;
  for (let i = 0; i <= said.key.length; i++) {
    const inside = changes[change] && changes[change].from < i && i < changes[change].to;
    low[i] = inside ? NaN : i + moved;
    while (changes[change] && changes[change].to === i) {
      const { from, to, letters } = changes[change++];
      if (from < to) low[i] += letters - (to - from);
      moved += letters - (to - from);
    }
    high[i] = inside ? NaN : i + moved;
    for (const one of new Set([low[i], high[i]])) if (one >= 0) back.set(one, [...back.get(one) ?? [], i]);
  }
  return { said, text, places, changes, low, high, back, now: keys.join(""), captions: now };
}

/** Where a card's rows are said, one after the other, as they were or as they are now. */
function placesOnClock(rows: readonly string[], { said, low, high, back, now }: Corrections, span: { startMs: number; endMs: number }) {
  const walk = (row: number, a: number): Place[] | null => {
    if (row === rows.length) return [];
    const options: Place[] = said.key.startsWith(rows[row], a) ? [{ a, b: a + rows[row].length, said: true }] : [];
    for (const one of new Set([low[a], high[a]])) {
      if (one >= 0 && now.startsWith(rows[row], one)) {
        for (const b of back.get(one + rows[row].length) ?? []) if (b > a) options.push({ a, b, said: false });
      }
    }
    for (const option of options) {
      const rest = walk(row + 1, option.b);
      if (rest) return [option, ...rest];
    }
    return null;
  };
  if (!rows.length || rows.some((row) => !row)) return null;
  let best: Place[] | null = null;
  for (let a = 0; a < said.key.length; a++) {
    if (best && Math.abs(said.start[a] - span.startMs) >= Math.abs(said.start[best[0].a] - span.startMs)) continue;
    const places = walk(0, a);
    if (places && said.start[a] < span.endMs && said.end[places[places.length - 1].b - 1] > span.startMs) best = places;
  }
  return best;
}

/** Which side new words belong to where one row ends and the next starts. Phrases have a space between them. */
function sideOf({ text, before, after }: Change): "before" | "after" | null {
  if (before !== after) return before ? "before" : "after";
  const left = /^\s/u.test(text), right = /\s$/u.test(text);
  return !before || left === right || /\s/u.test(text.trim()) ? null : right ? "before" : "after";
}

/**
 * A stretch of text with the changes that belong to it, or null when that is not certain. A new
 * word next to the first or the last row of a card may be left to the caption.
 */
function corrected(
  row: string, { a, b }: Pick<Place, "a" | "b">, changes: readonly Change[], first = true, last = true,
): string | null {
  let text = row, changed = false;
  const places = placesOf(row);
  for (const change of [...changes].reverse()) {
    const { from, to, before, after, more } = change;
    if (from === to) {
      if (from < a || from > b) continue;
      if (from === a || from === b) {
        const side = sideOf(change);
        if (!side && (from === a ? first : last)) continue;
        if (!side) return null;
        if ((side === "before") !== (from === b)) continue;
      }
    } else {
      if (to <= a || from >= b) continue;
      if (from < a || to > b || more && (from === a && before && sideOf({ ...change, after: true }) !== "after"
        || to === b && after && sideOf({ ...change, before: true }) !== "before")) return null;
    }
    changed = true;
    const start = from === b ? row.length : places[from - a];
    const [cut, end] = from === to ? [start, start] : withSigns(row, start, places[to - a - 1] + 1);
    const left = text.slice(0, cut), right = text.slice(end);
    const open = (one: string, other: string) => /\s$/u.test(one) || /^\s/u.test(other);
    const gap = (one: string, other: string, together: boolean) => open(one, other) ? " " : together ? "" : between(one, other);
    if (!change.text) text = left.trimEnd() + (open(left, right) ? " " : "") + right.trimStart();
    else if (from < to) text = left + change.text.trim() + right;
    else {
      text = left.trimEnd() + gap(left, change.text, before) + change.text.trim()
        + gap(change.text, right, after) + right.trimStart();
    }
  }
  if (!changed) return row;
  return oneLine(text).trim();
}

const fits = (row: string | null) => !!row && !!spokenKey(row) && row.length <= MAX_ROW && baseGraphemeCount(row) <= MAX_ROW;

const rowsOf = ({ props }: MotionTemplateConfig) =>
  [props?.title, ...props?.items ?? []].filter((row): row is string => Boolean(row?.trim()));

/**
 * The card with the customer's words on it. The same card when none of them are on it, and null
 * when it is not certain which row they belong to.
 */
export function correctedCard(
  card: MotionTemplateConfig, span: { startMs: number; endMs: number }, corrections: Corrections,
): MotionTemplateConfig | null {
  const props: MotionSceneProps = card.props ?? {};
  if (props.badgeText || props.leftText || props.rightText) return null;
  const rows = rowsOf(card);
  const places = placesOnClock(rows.map(spokenKey), corrections, span);
  const next = places?.map((place, i) => place.said ? corrected(rows[i], place, corrections.changes, i === 0, i === rows.length - 1) : rows[i]);
  if (!next?.every(fits)) return null;
  if (next.every((row, i) => row === rows[i])) return card;
  const all = next.join(" ");
  const copy = {
    ...(props.title?.trim() ? { title: next[0]! } : {}),
    ...(props.items ? { items: next.slice(props.title?.trim() ? 1 : 0) as string[] } : {}),
    subtitle: spokenKey(props.subtitle ?? "") === spokenKey(rows.join(" ")) && all.length <= MAX_SUBTITLE ? all : undefined,
  };
  return { ...card, ...copy, props: { ...props, ...copy } };
}

/**
 * A card with what the captions say now, for when it is not certain which row changed: the
 * phrases alone, without a heading or numbers.
 */
export function plainCard(
  card: MotionTemplateConfig, span: { startMs: number; endMs: number }, corrections: Corrections,
): MotionTemplateConfig | null {
  const { said, text, places, changes } = corrections;
  const own = placesOnClock(rowsOf(card).map(spokenKey), corrections, span);
  const ends = spokenPhrases(text).reduce((list, phrase) => [...list, list[list.length - 1] + spokenKey(phrase).length], [0]);
  const near = (list: readonly number[], times: readonly number[], ms: number) => list.reduce((best, at) =>
    Math.abs(times[at] - ms) < Math.abs(times[best] - ms) ? at : best);
  let a = own?.[0].a ?? near(ends.slice(0, -1), said.start, span.startMs);
  let b = own?.[own.length - 1].b ?? near(ends.slice(1).map((end) => end - 1), said.end, span.endMs) + 1;
  // Words that run on past the card stay with the caption.
  for (const { from, to } of changes) {
    if (from < a && a < to) a = ends.find((end) => end >= to) ?? b;
    if (from < b && b < to) b = ends.findLast((end) => end <= from) ?? a;
  }
  const now = b > a ? corrected(text.slice(...withSigns(text, places[a], places[b - 1] + 1)), { a, b }, changes) : null;
  const items = now ? spokenPhrases(now) : [];
  if (!items.length || items.length > MAX_ROWS || !items.every(fits)) return null;
  const copy = { title: undefined, items, subtitle: undefined, listStyle: "lines" as const };
  const others = { badgeText: undefined, leftText: undefined, rightText: undefined, rowMarks: undefined, stepOffset: undefined };
  return timeMotionCard({ ...card, ...copy, props: { ...card.props, ...copy, ...others } }, span, corrections.captions);
}
