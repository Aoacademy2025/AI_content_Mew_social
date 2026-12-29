/**
 * Changes of pictures that a browser kept, put back later: maybe in another tab, on another draft or in another video of the
 * clip. The number of a window is no name for it there, as another half may have it by now. So each change says whose it is
 * (`KeptHome`), and it goes back only where that window or half still is. The rest is not lost: it is given back (`missed`).
 * Pure and safe in a browser.
 */
import { numberHalves, windowsNow, hasNewStructure, type WindowNow } from "@/lib/broll-windows-now";
import { originalWindowIndex } from "@/lib/broll-window-structure";
import { near, sameSpan } from "@/lib/picture-home";
import {
  applyPicturesPatch, patchIsEmpty, picturesDiff, type DraftPictures, type KeptHome, type PicturesPatch,
} from "./pending-edit-view";
import type { WindowEdit as HeldEdit } from "./usePostPhaseEditor";

/** The clip on screen. */
export type KeptClip = {
  jobId: string;
  base: readonly unknown[];
  /** The windows of the base that are on the time line at all. */
  spans: readonly { index: number; startMs: number; endMs: number }[];
};
type Windows = DraftPictures["windows"];
type Entry = PicturesPatch["windows"][number];
type Parts = Entry[1];

const halfOf = (windows: Windows, parent: number) => [...windows].find(([, { splitFrom }]) => splitFrom === parent);
const cutOf = (windows: Windows, parent: number) => {
  const startSec = halfOf(windows, parent)?.[1].startSec;
  return startSec === undefined ? null : Math.round(startSec * 1_000);
};
const sameCut = (one: number | null, two: number | null) => (one === null || two === null ? one === two : near(one, two));

/** What makes `to` of `from`, and of each window whose it is. `from`: what the server had as far as this page knew. */
export function keptDiff({ jobId, base, spans }: KeptClip, from: DraftPictures, to: DraftPictures): PicturesPatch | null {
  const patch = picturesDiff(from, to);
  if (!patch?.windows.length) return patch;
  const [was, is] = [from, to].map(({ windows }) => windowsNow(base, windows, spans));
  const homeOf = (index: number, parent: number, rows: WindowNow[], half: boolean): KeptHome => {
    const { startMs, endMs } = rows.find((row) => row.index === index) ?? spans.find((span) => span.index === parent) ?? { startMs: 0, endMs: 0 };
    return {
      jobId, parent, half, cuts: [cutOf(from.windows, parent), cutOf(to.windows, parent)],
      origin: originalWindowIndex(base[parent], parent), startMs, endMs,
    };
  };
  const windows = patch.windows.flatMap(([index, parts]): Entry[] => {
    const [before, after] = [from, to].map(({ windows }) => windows.get(index)?.splitFrom);
    if (before === undefined && after === undefined) return [[index, parts, homeOf(index, index, is, false)]];
    if (before === undefined || after === undefined || before === after) return [[index, parts, homeOf(index, (after ?? before)!, after === undefined ? was : is, true)]];
    // One half went and another one got its number.
    const alone = (one: DraftPictures, two: DraftPictures) => picturesDiff(
      { windows: new Map([...one.windows].filter(([at]) => at === index)), overlays: null }, { windows: new Map([...two.windows].filter(([at]) => at === index)), overlays: null },
    )!.windows[0][1];
    const none: DraftPictures = { windows: new Map(), overlays: null };
    return [[index, alone(from, none), homeOf(index, before, was, true)], [index, alone(none, to), homeOf(index, after, is, true)]];
  });
  return { ...patch, windows };
}

/** `lost` is a part of what `kept` says. */
export const withHomes = (lost: PicturesPatch["windows"], kept: PicturesPatch["windows"] | null | undefined): PicturesPatch["windows"] => lost.flatMap(([index, parts]): Entry[] => {
  const of = kept?.filter(([at]) => at === index) ?? [];
  // A half that went for another one is two changes: both were lost.
  return of.length > 1 ? of : [of[0]?.[2] ? [index, parts, of[0][2]] : [index, parts]];
});

const without = (parts: Parts, names: readonly (keyof Parts)[]): Parts => Object.fromEntries(Object.entries(parts).filter(([name]) => !names.includes(name as keyof Parts)));
const only = (parts: Parts, names: readonly (keyof Parts)[]): Parts => Object.fromEntries(Object.entries(parts).filter(([name]) => names.includes(name as keyof Parts)));
const TIMES = ["startSec", "endSec"] as const;
const PLACE = [...TIMES, "splitFrom", "removed"] as const;
const isStructure = (parts: Parts) => parts.splitFrom !== undefined || parts.removed !== undefined;

/** The change as one of the clip on screen: with its number of now. `null`: that window or half is not here. `done`: it is as wished already. */
type Placed = { index: number; parts: Parts; parent: number; half: boolean; cuts: KeptHome["cuts"] | null } | "done" | null;

/** In another video of the clip the stretch says which window it is, or that there is only one it can be. */
function inAnotherJob([, parts, home]: Entry & { 2: KeptHome }, rows: readonly WindowNow[]): Placed {
  const same = rows.filter(({ originalIndex }) => originalIndex === home.origin);
  const exact = same.find((row) => sameSpan(row, home));
  if (exact) {
    if (parts.splitFrom === null) return null;
    // It is where it was meant to be, so nothing of its place is left to say.
    const rest = without(parts, [...TIMES, "splitFrom"]);
    return Object.keys(rest).length === 0 ? "done" : { index: exact.index, parts: rest, parent: exact.baseIndex, half: exact.index !== exact.baseIndex, cuts: null };
  }
  const [alone] = same;
  if (same.length !== 1) return null;
  if (!home.half && home.cuts.every((cut) => cut === null)) return { index: alone.index, parts, parent: alone.index, half: false, cuts: null };
  if (home.half && parts.splitFrom) return { index: -1, parts: { ...parts, splitFrom: { splitFrom: alone.index } }, parent: alone.index, half: true, cuts: [null, home.cuts[1]] };
  return null;
}

function place(entry: Entry, { jobId, base }: KeptClip, rows: readonly WindowNow[]): Placed {
  const [index, parts, home] = entry;
  if (home && home.jobId !== jobId) return inAnotherJob(entry as Entry & { 2: KeptHome }, rows);
  if (home) return { index: home.half ? -1 : home.parent, parts, parent: home.parent, half: home.half, cuts: home.cuts };
  // From before the homes were kept. A split says itself what it cuts and where, any other change of a half proves nothing.
  if (index < base.length && !parts.splitFrom) return { index, parts, parent: index, half: false, cuts: null };
  const parent = parts.splitFrom?.splitFrom;
  const at = parts.startSec?.startSec;
  return parent === undefined || at === undefined ? null : { index: -1, parts, parent, half: true, cuts: [null, Math.round(at * 1_000)] };
}

/**
 * `patch` on top of `now`, as much of it as has its place. `fits`: whether the windows still follow one another. If they do
 * not, the times of the ordinary windows are left out, and then the splits and deletes: each of them as a whole.
 */
export function putKeptBack(
  now: DraftPictures, patch: PicturesPatch, clip: KeptClip, fits: (pictures: DraftPictures) => boolean = () => true,
): { pictures: DraftPictures; missed: PicturesPatch | null } {
  const { base, spans } = clip;
  const rows = windowsNow(base, now.windows, spans);
  const placed = patch.windows.map((entry) => ({ entry, at: place(entry, clip, rows) }));

  const attempt = (structure: boolean, times: boolean) => {
    const windows = new Map(now.windows);
    const missed: Entry[] = [];
    const miss = ([index, , home]: Entry, parts: Parts) => { missed.push(home ? [index, parts, home] : [index, parts]); };
    const put = (index: number, parts: Parts) => {
      const { windows: next } = applyPicturesPatch({ windows, overlays: null }, { windows: [[index, parts]], overlays: {} });
      const edit = next.get(index);
      if (edit) windows.set(index, edit);
      else windows.delete(index);
    };
    const halves = placed.filter(({ at }) => at && at !== "done" && at.half);
    // First what goes, so that its number and its window are free.
    for (const { entry, at } of [...halves].sort((left, right) => Number(right.entry[1].splitFrom === null) - Number(left.entry[1].splitFrom === null))) {
      const { index: known, parts, parent, cuts } = at as Exclude<Placed, "done" | null>;
      const there = known >= 0 ? known : halfOf(windows, parent)?.[0];
      const isIt = there !== undefined && (known >= 0 || cuts!.some((cut) => sameCut(cut, cutOf(windows, parent))));
      if (parts.splitFrom === null) {
        if (isIt && !structure) miss(entry, entry[1]);
        else if (isIt) windows.delete(there);
      } else if (parts.splitFrom && !structure) miss(entry, entry[1]);
      else if (isIt) {
        put(there, structure ? parts : without(parts, PLACE));
        if (!structure && TIMES.some((name) => name in parts)) miss(entry, only(entry[1], PLACE));
      } else if (parts.splitFrom && base[parent]) {
        // Of two cuts of one window the kept one is meant: it brings its own half along.
        const free = there ?? Math.max(base.length - 1, ...windows.keys()) + 1;
        windows.delete(free);
        put(free, parts);
      } else miss(entry, entry[1]);
    }
    for (const { entry, at } of placed) {
      if (at === "done" || (at && at.half)) continue;
      const parts = at?.parts;
      if (!at || !parts || !spans.some(({ index }) => index === at.parent) || (at.cuts && !at.cuts.some((cut) => sameCut(cut, cutOf(windows, at.parent))))) {
        miss(entry, entry[1]);
      } else if (!structure && isStructure(parts)) miss(entry, entry[1]);
      else if (times) put(at.index, parts);
      else {
        // A split or a delete is nothing without its place, so it goes as a whole.
        put(at.index, isStructure(parts) ? parts : without(parts, TIMES));
        if (!isStructure(parts) && TIMES.some((name) => name in parts)) miss(entry, only(entry[1], TIMES));
      }
    }
    const numbered: Windows = hasNewStructure(windows) || hasNewStructure(now.windows) ? numberHalves<HeldEdit>(base, windows) : windows;
    const { windows: _windows, ...others } = patch;
    return { pictures: applyPicturesPatch({ ...now, windows: numbered }, { ...others, windows: [] }), missed };
  };

  const tries = [() => attempt(true, true), () => attempt(true, false), () => attempt(false, false)];
  let result = tries[0]();
  if (patch.windows.length > 0) for (const again of tries.slice(1)) if (!fits(result.pictures)) result = again();
  const missed: PicturesPatch = { windows: result.missed, overlays: {}, ...(patch.freeOnly ? { freeOnly: true } : {}) };
  return { pictures: result.pictures, missed: patchIsEmpty(missed) ? null : missed };
}
