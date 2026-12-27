/** A chosen style as one step of the editor's Undo: the caption design, the title and the template it brought. */
import type { HeadlineHookConfig } from "@/lib/headline-hook";
import type { ActiveStylePackId } from "@/lib/style-pack-catalog";
import type { V2SubConfig } from "./subtitle-style";

export type StyleInUse = {
  cfg: V2SubConfig;
  title: HeadlineHookConfig | undefined;
  templateId: ActiveStylePackId | null;
};

const same = (one: unknown, two: unknown) => one === two || JSON.stringify(one) === JSON.stringify(two);

/** Fields of a title that only make sense with one another. */
const TITLE_GROUPS: ReadonlyArray<ReadonlyArray<keyof HeadlineHookConfig>> = [
  ["topPercent", "anchor", "offsetPercent", "placedTop"],
  ["enabled", "headline", "leadText", "typed", "headlineFromScript"],
  ["durationMs", "timeChosen"],
];

function swapped<T extends object>(current: T, from: T, to: T, groups: ReadonlyArray<ReadonlyArray<keyof T>> = []): T {
  const grouped = new Set(groups.flat());
  const single = [...new Set([...Object.keys(from), ...Object.keys(to)] as (keyof T)[])].filter((key) => !grouped.has(key));
  const next = { ...current };
  for (const keys of [...groups, ...single.map((key) => [key])]) {
    if (keys.every((key) => same(from[key], to[key])) || !keys.every((key) => same(current[key], from[key]))) continue;
    for (const key of keys) {
      if (to[key] === undefined) delete next[key];
      else next[key] = to[key];
    }
  }
  return next;
}

/** Takes the step back, or again. What was changed by hand after it (words, sizes, colours) stays. */
export function swapStyle(current: StyleInUse, from: StyleInUse, to: StyleInUse): StyleInUse {
  const { title } = current;
  return {
    cfg: swapped(current.cfg, from.cfg, to.cfg),
    title: same(title, from.title) ? to.title
      : title && from.title && to.title ? swapped(title, from.title, to.title, TITLE_GROUPS) : title,
    templateId: same(current.templateId, from.templateId) ? to.templateId : current.templateId,
  };
}

export const sameStyle = (one: StyleInUse, two: StyleInUse) =>
  same(one.title, two.title) && one.templateId === two.templateId && same(swapped(one.cfg, one.cfg, two.cfg), one.cfg);
