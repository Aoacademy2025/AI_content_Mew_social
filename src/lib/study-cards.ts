import { baseGraphemeCount } from "./card-line-budget";
import { MAX_OPENING_TITLE_MS, MIN_OPENING_TITLE_MS } from "./headline-hook";
import type { MotionSceneProps } from "./motion-broll-catalog";
import {
  listsActions, namesTopic, opensWithHeading, phrasesInTitle, type InsertWindow, type PhraseClock,
} from "./motion-insert-copy";

/** The two looks that draw their own heading and picture: the shop mascot and the glass expert. */
export type StudyLook = "shop" | "expert";
export type PresenterSeconds = { mode?: string | null; introSecs: number; tailSecs: number };
export type StudyPlan = {
  windows: InsertWindow[];
  /** Copy of each window's card. `null`: the presenter is on screen, no card. */
  copy: (Partial<MotionSceneProps> | null)[];
  /** How long the presenter is really on screen. Never more seconds than were asked for. */
  presenter?: { mode: "bookend-both"; introSecs: number; tailSecs: number };
};
type Caption = { startMs: number; endMs: number; text: string };

const SHAPE = {
  // One idea and its picture. Two short ones may share a phone.
  shop: { targetMs: 3_800, minMs: 1_800, rows: 2, rowChars: 24 },
  // A list that fills up while it is explained.
  expert: { targetMs: 6_500, minMs: 3_000, rows: 4, rowChars: 44 },
} as const;
const MIN_TURN_MS = 1_200;
const MIN_MIDDLE_MS = 2_000;
/** A shorter caption is a piece of a phrase, not a row of a card. */
const MIN_ROW_LETTERS = 5;
/** What a card can store: rows, and letters in one row. */
const MAX_ROWS = 6;
const MAX_ROW = 80;
const LEANS_BACK = /^(?:แล้ว|ก่อน|ก็|ซึ่ง|และ|เพราะ|แต่|หรือ|จน|ทำให้|เลย|จึง)/u;
const LEANS_ON = /^(?:ถ้า|หาก|แม้|เมื่อ|เวลา|พอ|เพราะ|แทนที่จะ)/u;

/**
 * Cuts a clip of drawn cards where the speaker starts a new phrase, so a card says what is
 * heard while it is up and nothing of the card before it. With a presenter who opens and
 * closes the clip, the cards get the middle.
 */
export function planStudyCards(input: {
  study: StudyLook;
  clock: PhraseClock | null;
  captions: readonly Caption[];
  audioEndMs: number;
  /** What the title on screen says. */
  title?: string;
  presenter?: PresenterSeconds | null;
}): StudyPlan | null {
  const { captions } = input;
  // Phrases too long for the presenter's seconds are cut where their captions change.
  const wholeRows = captions.length > 0 && captions.every((caption) => baseGraphemeCount(caption.text.trim()) >= MIN_ROW_LETTERS);
  const byCaption: PhraseClock | null = input.presenter && wholeRows ? {
    phrases: captions.map((caption) => caption.text.trim()),
    at: [0, ...captions.slice(1).map((caption) => Math.round(caption.startMs)), input.audioEndMs],
  } : null;
  return cutCards(input, input.clock, captions) ?? cutCards(input, byCaption, captions);
}

function cutCards(
  input: { study: StudyLook; title?: string; presenter?: PresenterSeconds | null },
  clock: PhraseClock | null,
  captions: readonly Caption[],
): StudyPlan | null {
  const { study } = input;
  if (!clock || clock.phrases.length < 2 || clock.phrases.some((phrase) => !phrase || phrase.length > MAX_ROW)) return null;
  const { phrases, at } = clock;
  const count = phrases.length;
  const said = phrasesInTitle(phrases, input.title);
  const turns = study === "expert" ? presenterTurns(clock, said, input.presenter) : null;
  if (input.presenter && !turns) return null;

  const from = turns?.from ?? 0, to = turns?.to ?? count;
  const { targetMs, minMs, rows, rowChars } = SHAPE[study];
  // The shop's title leaves with the first picture, so the next card starts on fresh words.
  const opening = study === "shop" && said < count && at[said] >= MIN_OPENING_TITLE_MS && at[said] <= MAX_OPENING_TITLE_MS ? said : 0;
  const heading = (a: number, b: number) => {
    if (study === "shop") return 0;
    if (a === 0 && said > 0 && said < b) return said;
    if (b - a < 3) return 0;
    return (a ? namesTopic(phrases[a]) && !LEANS_BACK.test(phrases[a]) : opensWithHeading(phrases.slice(0, b))) ? 1 : 0;
  };
  const cost = (a: number, b: number) => {
    if (opening && a < opening && (a > 0 || b !== opening)) return Infinity;
    const ms = at[b] - at[a];
    const shown = b - a - heading(a, b);
    if (shown > MAX_ROWS) return Infinity;
    const long = phrases.slice(a, b).some((phrase) => baseGraphemeCount(phrase) > rowChars);
    return ((ms - targetMs) / targetMs) ** 2
      + (ms < minMs ? 4 : 0)
      + 3 * Math.max(0, shown - rows)
      + (long && shown > rows / 2 ? 1.5 : 0)
      + (study === "expert" && shown === 1 ? .5 : 0)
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

  const span = (a: number, b: number): InsertWindow => {
    const inside = captions.flatMap((caption, index) => {
      const middle = (caption.startMs + caption.endMs) / 2;
      return middle >= at[a] && middle < at[b] ? [index] : [];
    });
    const near = Math.max(0, captions.findIndex((caption) => caption.endMs > at[a]));
    return {
      startMs: at[a], endMs: at[b], text: phrases.slice(a, b).join(" "),
      captionStartIdx: inside[0] ?? near, captionEndIdx: inside.at(-1) ?? near,
    };
  };
  const rowsOf = (b: number, i: number) => phrases.slice(cuts[i] + heading(cuts[i], b), b);
  // Numbers run through the whole clip, or there are none.
  const listStyle = study === "expert" && cuts.slice(1).every((b, i) => listsActions(rowsOf(b, i))) ? "steps" as const : "lines" as const;
  let steps = 0;
  const cards = cuts.slice(1).map((b, i) => {
    const a = cuts[i];
    const items = rowsOf(b, i);
    const title = phrases.slice(a, b - items.length).join(" ");
    const stepOffset = listStyle === "steps" ? steps : 0;
    steps += items.length;
    const window = span(a, b);
    return { window, copy: {
      title: title || undefined, headerText: undefined, badgeText: undefined, leftText: undefined, rightText: undefined,
      items, listStyle, subtitle: window.text.length <= 120 ? window.text : undefined,
      ...(stepOffset ? { stepOffset } : {}),
    } };
  });
  const windows = cards.map((card) => card.window);
  const copy = cards.map((card) => card.copy);
  if (!turns) return { windows, copy };
  return {
    windows: [span(0, from), ...windows, span(to, count)],
    copy: [null, ...copy, null],
    presenter: { mode: "bookend-both", introSecs: at[from] / 1_000, tailSecs: (at[count] - at[to]) / 1_000 },
  };
}

/**
 * The phrases the presenter opens and closes with. An opening-only presenter shares the
 * seconds that were asked for between both ends.
 */
function presenterTurns(
  { phrases, at }: PhraseClock,
  said: number,
  presenter: PresenterSeconds | null | undefined,
): { from: number; to: number } | null {
  if (!presenter?.mode?.startsWith("bookend")) return null;
  const count = at.length - 1, total = at[count];
  const both = presenter.mode === "bookend-both";
  const introMs = presenter.introSecs * 1_000;
  const tailMs = (both ? presenter.tailSecs : presenter.introSecs) * 1_000;
  let found: { from: number; to: number; score: number } | null = null;
  for (let from = 1; from < count - 1; from++) for (let to = from + 1; to < count; to++) {
    const opens = at[from], closes = total - at[to];
    if (opens < MIN_TURN_MS || closes < MIN_TURN_MS || opens > introMs || closes > tailMs) continue;
    if (!both && opens + closes > introMs || opens + closes > total * 2 / 3 || at[to] - at[from] < MIN_MIDDLE_MS) continue;
    // Both ends as long as they may be, the opening through the words of its title. The card
    // gets half of the time where the phrases allow it, and starts on a phrase of its own.
    const score = opens + closes - .5 * Math.abs(opens - closes) - 3 * Math.max(0, opens + closes - total / 2)
      - (from < said ? 1_000 : 0) - (LEANS_BACK.test(phrases[from]) ? 2_000 : 0);
    if (!found || score > found.score) found = { from, to, score };
  }
  return found;
}
