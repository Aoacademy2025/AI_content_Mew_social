/**
 * The one history of the detailed editor: words, card times, pictures, looks, headline, logo, music and layers together.
 *
 * What a clip is made of falls apart in parts (`partsOf`). A step holds what the parts it changed were before, and
 * nothing else: so a step goes back without touching what an AI agent or another window has changed meanwhile. A part
 * that somebody else has changed cannot go back at all, and takes the steps with it that hold it.
 */
import type { PictureDeletion } from "@/lib/picture-home";
import type { ClipWork, ClipWorkParts, WindowEdit } from "../usePostPhaseEditor";

export type PartName =
  | "words" | "cfg" | "tailHoldMs" | "transition" | "title" | "templateId" | "logo" | "music" | "voice" | "layers"
  /** What waits at one place, by `ClipWindow.index`. Missing: nothing waits there. */
  | `window:${number}`;
export type WorkPart = Map<PartName, unknown>;

const WINDOW = "window:";
const isWindow = (name: PartName) => name.startsWith(WINDOW);
/** These wait until they are put into the clip, and cannot be taken back after that. */
export const isPicturePart = (name: PartName) => isWindow(name) || name === "transition";

export function partsOf(work: ClipWork): WorkPart {
  const { windows, ...others } = work;
  const parts = new Map(Object.entries(others)) as WorkPart;
  windows.forEach((edit, index) => parts.set(`window:${index}`, edit));
  return parts;
}

/** The parts as `putWork` takes them. */
export function workOf(parts: WorkPart): ClipWorkParts {
  const others = [...parts].filter(([name]) => !isWindow(name));
  const windows = [...parts].filter(([name]) => isWindow(name))
    .map(([name, edit]) => ({ index: Number(name.slice(WINDOW.length)), edit: (edit as WindowEdit | undefined) ?? null }));
  return { ...Object.fromEntries(others), ...(windows.length ? { windows } : {}) };
}

/** The same, whatever object it is. A field that is `undefined` is none. */
export function alike(one: unknown, other: unknown): boolean {
  if (Object.is(one, other)) return true;
  if (!one || !other || typeof one !== "object" || typeof other !== "object") return false;
  if (Array.isArray(one) !== Array.isArray(other)) return false;
  if (Array.isArray(one) && one.length !== (other as unknown[]).length) return false;
  const [left, right] = [one, other] as Record<string, unknown>[];
  return Object.keys({ ...left, ...right }).every((key) => alike(left[key], right[key]));
}

function sameWindow(one: WindowEdit | undefined, other: WindowEdit | undefined): boolean {
  if (!one?.original || !other?.original) return alike(one, other);
  // The words of the first scene come from the server's record, a moment later.
  return alike({ ...one, motionTemplate: undefined }, { ...other, motionTemplate: undefined });
}
const samePart = (name: PartName, one: unknown, other: unknown) =>
  isWindow(name) ? sameWindow(one as WindowEdit | undefined, other as WindowEdit | undefined) : alike(one, other);

const placeOf = (parts: WorkPart, name: PartName) => {
  const { splitFrom, removed, startSec, endSec } = (parts.get(name) as WindowEdit | undefined) ?? {};
  return { splitFrom, removed, startSec, endSec };
};
/** Splits or deletes wait, and between these two somebody has changed where pictures begin and end. */
export const movesPlaces = (before: WorkPart, after: WorkPart): boolean => {
  const names = [...new Set([...before.keys(), ...after.keys()])].filter(isWindow);
  return [before, after].some((parts) => names.some((name) => { const { splitFrom, removed } = placeOf(parts, name); return splitFrom !== undefined || removed; }))
    && names.some((name) => !alike(placeOf(before, name), placeOf(after, name)));
};

/** The parts that are different, and what they were in `before`. */
export function changedParts(before: WorkPart, after: WorkPart): WorkPart {
  const names = new Set([...before.keys(), ...after.keys()]);
  return new Map([...names].filter((name) => !samePart(name, before.get(name), after.get(name))).map((name) => [name, before.get(name)]));
}

/** `was`: the parts it changed, as they were before. `same`: goes on with the step before it when that has the same (typing). */
type Step = { was: WorkPart; same: string | null; deletion?: PictureDeletion };

/**
 * `now` is always the clip as it is at that moment. `put` puts parts into it and says whether it did; `putSoon` too, and it
 * may be called while the page is being drawn: `now` has them at once all the same. `tell`: another thing can be undone or redone.
 */
export function createTimelineHistory({ now, put, putSoon, tell }: {
  now: () => WorkPart;
  put: (parts: WorkPart, deletion?: PictureDeletion) => boolean;
  putSoon: (parts: WorkPart) => boolean;
  tell: () => void;
}) {
  type Hand = Map<PartName, { was: unknown; mine: unknown }>;
  let past: Step[] = [];
  let future: Step[] = [];
  /** What the hand that moves something has changed until now. Null: nothing is moved. */
  let hand: Hand | null = null;
  /** What it had moved and let go of, while the clip could not take it back. */
  let owed: Hand | null = null;
  let typing: string | null = null;

  const push = (was: WorkPart, same: string | null = null, deletion?: PictureDeletion) => {
    if (!was.size) return;
    past = [...past, { was, same, deletion }];
    future = [];
  };
  /** The parts of the hand that are not again what they were. */
  const moved = (): WorkPart => {
    const parts = now();
    return new Map([...(hand ?? [])].filter(([name, { was }]) => !samePart(name, was, parts.get(name))).map(([name, { was }]) => [name, was]));
  };
  const commit = () => {
    if (!hand) return;
    const was = moved();
    hand = null;
    push(was);
    tell();
  };
  /** Takes back what the hand has done, and nothing else: another change of the same part stays. False: not possible now. */
  const takeBack = (from: Hand): boolean => {
    const parts = now();
    const back: WorkPart = new Map([...from]
      .filter(([name, { mine }]) => samePart(name, mine, parts.get(name))).map(([name, { was }]) => [name, was]));
    return ![...back].some(([name, was]) => !samePart(name, was, parts.get(name))) || putSoon(back);
  };
  const letGo = () => {
    const from = hand;
    hand = null;
    // What an earlier hand still has to give back was there before this one took hold.
    if (from && !takeBack(from)) owed = new Map([...from, ...(owed ?? [])]);
  };
  /** Without the steps that hold one of these parts, and without what stands on them. The nearest one is the last. */
  const without = (steps: Step[], broken: Iterable<PartName>): Step[] => {
    const names = new Set(broken);
    return steps.reduceRight<Step[]>((kept, step) => {
      if (![...step.was.keys()].some((name) => names.has(name))) return [step, ...kept];
      step.was.forEach((_, name) => names.add(name));
      return kept;
    }, []);
  };
  const go = (back: boolean): boolean => {
    const held = hand !== null;
    if (held) letGo();
    const step = (back ? past : future).at(-1);
    if (held) hand = new Map();
    if (!step) return false;
    const parts = now();
    const other: Step = { deletion: step.deletion, was: new Map([...step.was.keys()].map((name) => [name, parts.get(name)])), same: null };
    if (!put(step.was, step.deletion)) return false;
    typing = null;
    if (back) [past, future] = [past.slice(0, -1), [...future, other]];
    else [past, future] = [[...past, other], future.slice(0, -1)];
    tell();
    return true;
  };

  return {
    /** The parts of the next step back, and of the next one forward. Null: there is none. */
    back: () => past.at(-1)?.was ?? null,
    forth: () => future.at(-1)?.was ?? null,
    steps: () => past.length,
    undo: () => go(true),
    redo: () => go(false),
    /** Something was changed. `was`: the changed parts as they were (`changedParts`). */
    add: (was: WorkPart, same: string | null = null, deletion?: PictureDeletion) => {
      if (!was.size) return;
      const parts = now();
      if (hand) {
        for (const [name, before] of was) hand.set(name, { was: hand.has(name) ? hand.get(name)!.was : before, mine: parts.get(name) });
        typing = null;
        return tell();
      }
      const last = past.at(-1);
      if (same && same === typing && last?.same === same) {
        const all = new Map([...was, ...last.was]);
        const isBack = [...all].every(([name, before]) => samePart(name, before, parts.get(name)));
        past = isBack ? past.slice(0, -1) : [...past.slice(0, -1), { was: all, same }];
        if (isBack) typing = null;
        future = [];
      } else {
        push(was, same, deletion);
        typing = same;
      }
      tell();
    },
    /** Another card or tool was touched: what is typed next is a step of its own. */
    rest: () => { typing = null; },
    /** The clip was drawn anew: perhaps it can take back now what a hand has let go of. */
    giveBack: () => {
      const from = owed;
      if (!from) return;
      owed = null;
      if (!takeBack(from)) owed = from;
    },
    drag: {
      isOn: () => hand !== null,
      /** What a part was when the hand took hold. */
      was: (name: PartName) => hand?.get(name)?.was,
      start: () => { commit(); hand = new Map(); typing = null; tell(); },
      commit,
      cancel: () => { if (hand) { letGo(); tell(); } },
    },
    /**
     * Somebody else changed these parts: an AI agent, another window, or the answer to a question about two versions.
     * `places`: also where pictures begin and end (`movesPlaces`). Windows only fit together, so no step with one can go back.
     */
    foreign: (names: Iterable<PartName>, places = false) => {
      const all = [...names];
      if (!all.length) return;
      if (places) {
        for (const from of [hand, owed, ...[...past, ...future].map(({ was }) => was)]) {
          for (const name of from?.keys() ?? []) if (isWindow(name) && !all.includes(name)) all.push(name);
        }
      }
      all.forEach((name) => { hand?.delete(name); owed?.delete(name); });
      const [before, after] = [past.length, future.length];
      past = without(past, all);
      future = without(future, all);
      if (past.length !== before || future.length !== after) { typing = null; tell(); }
    },
    /** The waiting pictures are in the clip now. Undo never goes past that, and redo ends before it. */
    picturesAreIn: () => {
      const hasPicture = ({ was }: Step) => [...was.keys()].some(isPicturePart);
      past = past.slice(past.findLastIndex(hasPicture) + 1);
      future = future.slice(future.findLastIndex(hasPicture) + 1);
      for (const held of [hand, owed]) [...(held?.keys() ?? [])].filter(isPicturePart).forEach((name) => held?.delete(name));
      typing = null;
      tell();
    },
    clear: () => {
      past = [];
      future = [];
      hand = null;
      owed = null;
      typing = null;
      tell();
    },
  };
}
