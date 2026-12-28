import { baseGraphemeCount } from "./card-line-budget";
import { isFirstLookText } from "./look";
import { MAX_OPENING_TITLE_MS, MIN_OPENING_TITLE_MS } from "./headline-hook";
import type { MotionSceneProps } from "./motion-broll-catalog";
import {
  announcedList, CALL_TO_ACTION, isStep, listsActions, namesTopic, opensWithHeading, phrasesInTitle, speechOf, spokenKey,
  type InsertWindow, type PhraseClock,
} from "./motion-insert-copy";
import { CLOSES_LIST, openListPhrases, spokenLists, SUPPORTS, type SpokenList } from "./spoken-list";

/** The two looks that draw their own heading and picture: the shop mascot and the glass expert. */
export type StudyLook = "shop" | "expert";
export type PresenterSeconds = { mode?: string | null; introSecs: number; tailSecs: number };
export type StudyPlan = {
  windows: InsertWindow[];
  /** Copy of each window's card. `null`: the presenter is on screen, no card. */
  copy: (Partial<MotionSceneProps> | null)[];
};
type Caption = { startMs: number; endMs: number; text: string };

const SHAPE = {
  // One idea and its picture. Two short ones may share a phone.
  shop: { targetMs: 3_800, minMs: 1_800, rows: 2, rowChars: 24 },
  // A list that fills up while it is explained.
  expert: { targetMs: 6_500, minMs: 3_000, rows: 4, rowChars: 44 },
} as const;
/** A card on screen for less than this cannot be read. */
export const MIN_CARDS_MS = 1_500;
/** What is left of a phrase when the presenter leaves. With less the cards start on the next one. */
const MIN_REST_MS = 400;
/** What the presenter may still say of the last row after coming back. */
const MAX_REST_MS = 800;
/** The clip may end on a phrase this long that is a caption under the last card. */
const MAX_CLOSING_MS = 4_000;
/** Voice and picture may be this far apart. */
const EDGE_MS = 180;
/** A shorter caption is a piece of a phrase, not a row of a card. */
const MIN_ROW_LETTERS = 5;
/** What a card can store: rows, and letters in one row. */
const MAX_ROWS = 6;
const MAX_ROW = 80;
/** A lead and the announcement of the list may stand together above it. */
const MAX_LEAD = 44;
const LEANS_BACK = /^(?:แล้ว|ก่อน|ก็|ซึ่ง|และ|เพราะ|แต่|หรือ|จน|ทำให้|เลย|จึง)/u;
const WRAPS_UP = /สรุป|ทบทวน|เท่านี้|แค่นี้|เพียงเท่านี้/u;
const CONTINUES = /^(?:ที่|ให้|ไว้|กับ|ใน|ของ|โดย|ด้วย|ตาม|จาก|คือ|ว่า)/u;
const LEANS_ON = /^(?:ถ้า|หาก|แม้|เมื่อ|เวลา|พอ|เพราะ|แทนที่จะ)/u;

/** What a presenter who opens, or opens and closes, leaves for the cards. */
const cardsSpan = (presenter: PresenterSeconds, audioEndMs: number) => ({
  startMs: presenter.introSecs * 1_000,
  endMs: audioEndMs - (presenter.mode === "bookend-both" ? presenter.tailSecs * 1_000 : 0),
});

/** False when the presenter is back, or the clip over, before a card could be read. */
export function hasRoomForCards(presenter: PresenterSeconds, audioEndMs: number): boolean {
  if (!presenter.mode?.startsWith("bookend")) return true;
  const span = cardsSpan(presenter, audioEndMs);
  return span.endMs - span.startMs >= MIN_CARDS_MS;
}

/**
 * Cuts a clip of drawn cards where the speaker starts a new phrase, so a card says what is
 * heard while it is up and nothing of the card before it. A presenter keeps exactly the
 * seconds that were chosen, and the cards get the rest.
 */
export function planStudyCards(input: {
  study: StudyLook;
  clock: PhraseClock | null;
  captions: readonly Caption[];
  audioEndMs: number;
  /** What the title on screen says. */
  title?: string;
  presenter?: PresenterSeconds | null;
  /** False: the customer switched the numbers of a list off. */
  numbers?: boolean;
}): StudyPlan | null {
  const { study, captions, audioEndMs, presenter } = input;
  if (!presenter) return cutCards(input, input.clock, null);
  if (study !== "expert" || !presenter.mode?.startsWith("bookend")) return null;
  const span = cardsSpan(presenter, audioEndMs);
  if (!hasRoomForCards(presenter, audioEndMs)) {
    return { windows: [windowOf(captions, 0, audioEndMs, captions.map((caption) => caption.text.trim()).join(" "))], copy: [null] };
  }
  // A script that cannot be cut into phrases is cut where its captions change.
  const wholeRows = captions.length > 0 && captions.every((caption) => baseGraphemeCount(caption.text.trim()) >= MIN_ROW_LETTERS);
  const byCaption: PhraseClock | null = wholeRows ? {
    phrases: captions.map((caption) => caption.text.trim()),
    at: [0, ...captions.slice(1).map((caption) => Math.round(caption.startMs)), audioEndMs],
  } : null;
  const oneBreath = input.clock?.phrases.length === 1 ? input.clock : null;
  return cutCards(input, oneBreath ? null : input.clock, span) ?? cutCards(input, byCaption, span) ?? cutCards(input, oneBreath, span);
}

function windowOf(captions: readonly Caption[], startMs: number, endMs: number, text: string): InsertWindow {
  const inside = captions.flatMap((caption, index) => {
    const middle = (caption.startMs + caption.endMs) / 2;
    return middle >= startMs && middle < endMs ? [index] : [];
  });
  const near = Math.max(0, captions.findIndex((caption) => caption.endMs > startMs));
  return { startMs, endMs, text, captionStartIdx: inside[0] ?? near, captionEndIdx: inside.at(-1) ?? near };
}

/** The clock with the points of a list apart that were written as one phrase. */
function withOpenLists(clock: PhraseClock, captions: readonly Caption[]): PhraseClock {
  const phrases = openListPhrases(clock.phrases);
  if (phrases.length === clock.phrases.length) return clock;
  const speech = speechOf(captions, spokenKey), at: number[] = [];
  let i = -1, letters = 0, left = 0;
  for (const phrase of phrases) {
    const size = spokenKey(phrase).length;
    if (left <= 0) {
      left = spokenKey(clock.phrases[++i]).length;
      at.push(clock.at[i]);
    } else {
      const whole = spokenKey(clock.phrases[i]).length;
      const heard = speech.start[letters] ?? clock.at[i] + (clock.at[i + 1] - clock.at[i]) * (1 - left / whole);
      at.push(Math.min(clock.at[i + 1], Math.max(clock.at[i], Math.round(heard))));
    }
    letters += size;
    left -= size;
  }
  return { phrases: [...phrases], at: [...at, clock.at[clock.at.length - 1]] };
}

function cutCards(
  input: { study: StudyLook; title?: string; captions: readonly Caption[]; numbers?: boolean },
  spoken: PhraseClock | null,
  /** The part of the clip between the presenter's turns. */
  free: { startMs: number; endMs: number } | null,
): StudyPlan | null {
  if (!spoken || !free && spoken.phrases.length < 2) return null;
  const clock = input.study === "expert" ? withOpenLists(spoken, input.captions) : spoken;
  const { phrases, at } = clock;
  if (phrases.some((phrase) => !phrase || phrase.length > MAX_ROW)) return null;
  const count = phrases.length;
  const said = phrasesInTitle(phrases, input.title);
  const lists = input.study === "expert" ? spokenLists(phrases) : [];
  if (!free) {
    const cards = cardsOf(input, clock, said, lists, { from: 0, to: count });
    return cards && { windows: cards.map((card) => card.window), copy: cards.map((card) => card.copy) };
  }

  const { from, to } = phrasesBetween(clock, said, free);
  // Steps the presenter has said already are shown as done where they fit. Without them the
  // points of an announced list keep the numbers they were announced with.
  // What only announces a list, new or named again, says nothing by itself: at the end it is a caption.
  const announces = (i: number) => input.study === "expert" && !!announcedList(phrases[i])?.plain && !lists.some((one) => one.points.has(i));
  const list = lists.find((one) => from >= one.from && from < one.to)
    ?? (to - 1 === from && announces(from) ? lists.find((one) => one.to === from) : undefined);
  let before = from;
  if (list) {
    const start = list.announced >= said ? list.announced : list.from;
    if ([...list.points.keys()].filter((i) => i < from).length < SHAPE.expert.rows) before = Math.max(start, 0);
  } else if (!lists.length) while (before > said && isStep(phrases[before - 1])) before--;
  const ends = (start: number) => to - 1 > start && announces(to - 1)
    || to === count && free.endMs === at[count] && leavesLastToCaption(clock, start, lists) ? to - 1 : to;
  const between = (start: number) => ends(start) > start
    ? cardsOf(input, clock, said, lists, { from: start, to: ends(start), now: from, ...free }) : null;
  const recap = before < from && (list || from - before < SHAPE.expert.rows) ? between(before) : null;
  const cards = recap && (list || recap.every((card) => card.copy.listStyle === "steps")) ? recap : between(from);
  if (!cards) return null;
  const presenter = (startMs: number, endMs: number) => windowOf(input.captions, startMs, endMs,
    phrases.filter((_, i) => at[i] < endMs && at[i + 1] > startMs).join(" "));
  const closes = free.endMs < at[count];
  return {
    windows: [presenter(0, free.startMs), ...cards.map((card) => card.window), ...(closes ? [presenter(free.endMs, at[count])] : [])],
    copy: [null, ...cards.map((card) => card.copy), ...(closes ? [null] : [])],
  };
}

/** Cards for the phrases `from` up to `to`. With `startMs` and `endMs` they fill exactly that time. */
function cardsOf(
  { study, captions, numbers }: { study: StudyLook; captions: readonly Caption[]; numbers?: boolean },
  { phrases, at: spokenAt }: PhraseClock,
  said: number,
  lists: readonly SpokenList[],
  /** `now`: the phrase heard when the first card comes up. The ones before it are over. */
  { from, to, now = from, startMs = 0, endMs = spokenAt[to] }: { from: number; to: number; now?: number; startMs?: number; endMs?: number },
) {
  const count = phrases.length;
  const at = spokenAt.map((ms, i) => i >= to ? endMs : i <= now ? startMs : Math.min(endMs, Math.max(startMs, ms)));
  const { targetMs, minMs, rows, rowChars } = SHAPE[study];
  // The shop's title leaves with the first picture, so the next card starts on fresh words.
  const opening = study === "shop" && said < count && at[said] >= MIN_OPENING_TITLE_MS && at[said] <= MAX_OPENING_TITLE_MS ? said : 0;
  const points = new Map(lists.flatMap((list) => [...list.points]));
  /** Where the shop's lists end. What follows is no point of theirs and stands on its own card. */
  const over = study === "shop" && !isFirstLookText() ? spokenLists(phrases).map((list) => list.to) : [];
  /** Says how many points come next. That is a heading, never a row of its own. */
  const announces = (i: number) => study === "expert" && !points.has(i) && !!announcedList(phrases[i])?.plain;
  const heading = (a: number, b: number) => {
    if (study === "shop") return 0;
    // What is announced stands above its points: it is none of them.
    const list = lists.find((one) => one.announced >= a && one.from < b);
    if (list) {
      const lead = phrases.slice(a, list.from).join(" ");
      if (list.announced === a || a === 0 && list.announced === said || list.announced === a + 1 && !points.has(a) && lead.length <= MAX_LEAD) {
        if (lead.length <= MAX_ROW) return list.from - a;
      }
    }
    if (a === 0 && said > 0 && said < b) return said;
    if (b - a > 1 && announces(a)) return 1;
    if (b - a < 3 || points.has(a)) return 0;
    return (a ? namesTopic(phrases[a]) && !LEANS_BACK.test(phrases[a]) : opensWithHeading(phrases.slice(0, b))) ? 1 : 0;
  };
  /** A list that is torn from what announced it, or shares a card with what is said after it. */
  const torn = (a: number, b: number) => lists.reduce((sum, { announced, from: first, to: end }) => sum
    + (announced >= a + heading(a, b) && announced < b ? 8 : 0)
    + (announced >= a && b <= first && b < to ? 2 : 0)
    + (a < end && b > end ? .4 : 0), 0);
  const cost = (a: number, b: number) => {
    if (opening && a < opening && (a > 0 || b !== opening)) return Infinity;
    const ms = at[b] - at[a];
    const shown = b - a - heading(a, b);
    if (shown > MAX_ROWS || ms <= 0) return Infinity;
    const long = phrases.slice(a, b).some((phrase) => baseGraphemeCount(phrase) > rowChars);
    return ((ms - targetMs) / targetMs) ** 2
      + (ms < minMs ? 4 : 0)
      + 3 * Math.max(0, shown - rows)
      + (long && shown > rows / 2 ? 1.5 : 0)
      + (study === "expert" && shown === 1 ? .5 : 0)
      + torn(a, b)
      + (over.some((end) => a < end && b > end) ? 6 : 0)
      + 100 * phrases.slice(a + heading(a, b), b).filter((_, row) => announces(a + heading(a, b) + row)).length
      + (a > from && LEANS_BACK.test(phrases[a]) ? 1 : 0)
      + (b < count && LEANS_ON.test(phrases[b - 1]) ? 2 : 0)
      // Of two equal plans the one that groups the earlier phrases reads as a set.
      + (b - a === 1 ? .001 * (count - a) : 0);
  };
  const best = Array<number>(count + 1).fill(Infinity);
  const back = Array<number>(count + 1).fill(-1);
  best[from] = 0;
  for (let b = from + 1; b <= to; b++) for (let a = from; a < b; a++) {
    const next = best[a] + cost(a, b);
    if (next < best[b]) { best[b] = next; back[b] = a; }
  }
  if (!Number.isFinite(best[to])) return null;
  const cuts = [to];
  while (cuts[0] > from) cuts.unshift(back[cuts[0]]);

  const rowsOf = (b: number, i: number) => phrases.slice(cuts[i] + heading(cuts[i], b), b);
  // Only an announced list is counted. Other things to do get a tick, and statements neither.
  const acts = study === "expert" && !lists.length && cuts.slice(1).every((b, i) => listsActions(rowsOf(b, i)));
  const markOf = (i: number) => points.has(i) ? numbers === false ? "check" : String(points.get(i))
    : acts && ![CLOSES_LIST, CALL_TO_ACTION].some((other) => other.test(phrases[i]))
      && (isStep(phrases[i]) || !SUPPORTS.test(phrases[i]) && !LEANS_BACK.test(phrases[i])) ? "check" : "";
  const listStyle = points.size || acts ? "steps" as const : "lines" as const;
  // Some of what is said before the first row or after the last one is on no card, so its caption needs a place.
  const captionBelow = (i: number) => i === 0 && spokenAt[now] - startMs > EDGE_MS || i === cuts.length - 2 && endMs - spokenAt[to] > EDGE_MS;
  return cuts.slice(1).map((b, i) => {
    const a = cuts[i];
    const items = rowsOf(b, i);
    const title = phrases.slice(a, b - items.length).join(" ");
    const rowMarks = items.map((_, row) => markOf(b - items.length + row));
    const window = windowOf(captions, at[a], at[b], phrases.slice(a, b).join(" "));
    return { window, copy: {
      title: title || undefined, headerText: undefined, badgeText: undefined, leftText: undefined, rightText: undefined,
      items, listStyle, subtitle: window.text.length <= 120 ? window.text : undefined,
      ...(listStyle === "steps" ? { rowMarks } : {}),
      ...(captionBelow(i) ? { captionBelow: true } : {}),
    } };
  });
}

/** The phrases said between the presenter's turns, who may stop in the middle of one. */
function phrasesBetween(
  { phrases, at }: PhraseClock, said: number, { startMs, endMs }: { startMs: number; endMs: number },
): { from: number; to: number } {
  const count = phrases.length;
  let from = at.findLastIndex((ms, i) => i < count && ms <= startMs);
  const next = phrases[from + 1];
  if (from + 1 < count && at[from + 1] - startMs < MIN_REST_MS && (!LEANS_BACK.test(next) || announcedList(next)?.plain)) from++;
  let to = count;
  if (endMs < at[count]) {
    to = at.findLastIndex((ms, i) => i < count && ms < endMs) + 1;
    // Mostly heard with the presenter back on screen: that phrase is a caption.
    const rest = at[to] - endMs;
    if (to - 1 > from && rest > MAX_REST_MS && rest > .4 * (at[to] - at[to - 1])) to--;
  }
  return { from: said > from && said < to ? said : from, to };
}

/** A clip that ends on a card may sum up in a caption under it, once the list above is complete. */
function leavesLastToCaption({ phrases, at }: PhraseClock, from: number, lists: readonly SpokenList[]): boolean {
  const last = phrases.length - 1, phrase = phrases[last];
  if (last - from < 2 || at[last + 1] - at[last] > MAX_CLOSING_MS) return false;
  if (lists.length) return last >= Math.max(...lists.map((list) => list.to)) || CALL_TO_ACTION.test(phrase);
  return WRAPS_UP.test(phrase) || CALL_TO_ACTION.test(phrase)
    || listsActions(phrases.slice(from, last)) && !isStep(phrase) && !LEANS_BACK.test(phrase) && !CONTINUES.test(phrase);
}
