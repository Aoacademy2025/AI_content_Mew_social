/** A chosen style as one step of the editor's Undo: the captions' design, the title, the template and how pictures change. */
import type { BrollTransition } from "@/lib/broll-window-style";
import { unplacedTitle, type HeadlineHookConfig } from "@/lib/headline-hook";
import type { ActiveStylePackId } from "@/lib/style-pack-catalog";
import type { V2SubConfig } from "./subtitle-style";

export type StyleInUse = {
  cfg: V2SubConfig;
  /** The saved title. A clip without one shows a title from its script. */
  title: HeadlineHookConfig | undefined;
  templateId: ActiveStylePackId | null;
  /** The title on screen: what later words were typed over. */
  shown?: HeadlineHookConfig;
  /** Left out where pictures cannot be changed. */
  transition?: BrollTransition;
};

const same = (one: unknown, two: unknown) => one === two || JSON.stringify(one) === JSON.stringify(two);
const keysOf = <T extends object>(...values: T[]) => [...new Set(values.flatMap((value) => Object.keys(value)))] as (keyof T)[];
const alike = <T extends object>(one: T | undefined, two: T | undefined) =>
  one === two || Boolean(one && two && keysOf(one, two).every((key) => same(one[key], two[key])));

function take<T extends object>(target: T, source: T, keys: readonly (keyof T)[]) {
  for (const key of keys) {
    if (source[key] === undefined) delete target[key];
    else target[key] = source[key];
  }
}

function swapDesign(current: V2SubConfig, from: V2SubConfig, to: V2SubConfig): V2SubConfig {
  if (alike(current, from)) return to;
  const next = { ...to };
  take(next, current, keysOf(current, from, to).filter((key) => !same(current[key], from[key])));
  return next;
}

type TitleKey = keyof HeadlineHookConfig;
const PLACE: readonly TitleKey[] = ["topPercent", "anchor", "offsetPercent", "placedTop"];
const WORDS: readonly TitleKey[] = ["enabled", "headline", "headlineFromScript"];
const TIME: readonly TitleKey[] = ["durationMs", "timeChosen"];
/** Follows from the rest of the title, never set by hand. */
const DERIVED: readonly TitleKey[] = ["leadText", "typed", "paperInk", "accent", "leaveAtMs", "shade"];

/** The title of the other end of the step, with everything somebody changed on this one since. */
function swapTitle(title: HeadlineHookConfig | undefined, from: StyleInUse, to: StyleInUse) {
  if (alike(title, from.title)) return to.title;
  const goal = to.title ?? to.shown;
  const left = [from.title, from.shown].filter((known) => known !== undefined);
  // A title somebody took off stays off.
  if (!title || !goal || !left.length) return title;
  const changed = (keys: readonly TitleKey[]) => !left.some((known) => keys.every((key) => same(title[key], known[key])));
  const next = { ...goal };
  if (unplacedTitle(title) === title && changed(PLACE)) take(next, title, PLACE);
  if (changed(TIME)) take(next, title, TIME);
  if (changed(["headline"]) || (title.typed && changed(["typed"]))) {
    take(next, title, WORDS);
    if (goal.leadText !== undefined) next.typed = true;
  } else if (changed(["enabled"])) take(next, title, ["enabled"]);
  const grouped = new Set([...PLACE, ...WORDS, ...TIME, ...DERIVED]);
  take(next, title, keysOf(title, ...left).filter((key) => !grouped.has(key) && changed([key])));
  return next;
}

/** Takes the step back, or again. What was changed by hand after it (words, sizes, colours) stays. */
export function swapStyle(current: StyleInUse, from: StyleInUse, to: StyleInUse): StyleInUse {
  return {
    cfg: swapDesign(current.cfg, from.cfg, to.cfg),
    title: swapTitle(current.title, from, to),
    templateId: current.templateId === from.templateId ? to.templateId : current.templateId,
    ...(current.transition === undefined ? {}
      : { transition: to.transition && current.transition === from.transition ? to.transition : current.transition }),
  };
}

export const sameStyle = (one: StyleInUse, two: StyleInUse) =>
  alike(one.title, two.title) && one.templateId === two.templateId && alike(one.cfg, two.cfg) && one.transition === two.transition;
