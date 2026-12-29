/**
 * The pictures of a clip as they will be: the ones in the present base with everything that waits, splits and deletes too
 * (ADR 0074). Rows, preview, picture count and the clip pages read this list; the base alone does not know them.
 * Pure and safe in a browser. The server puts the same changes in with the same functions.
 */
import { mergeWindowEdits, type WindowEdit as ServerEdit } from "./broll-rerender";
import { boundaryMs, moveBrollBoundary } from "./broll-timeline-boundary";
import { changePictureStructure, hasStructure, originalWindowIndex, pictureLayout, type PicturePosition } from "./broll-window-structure";

/** The part of a waiting change that says where a window is. The editor keeps seconds under these names. */
export type WaitingTimes = { startSec?: number; endSec?: number; splitFrom?: number; removed?: true };
type Raw = Record<string, unknown>;

export type WindowNow = {
  /** The number the server knows it by. A new half has a number after those of the base. */
  index: number;
  /** Where it plays among the others. Only while splits or deletes wait: else its number says it. */
  place?: number;
  /** The window of the present base it is made of, and of the clip as it was first made. */
  baseIndex: number;
  originalIndex: number;
  startMs: number;
  endMs: number;
  /** The window as the next file has it. */
  window: Raw;
};

/** What a waiting change is on the server. The names of times and kind differ there. */
const toServer = <T extends WaitingTimes>(edits: ReadonlyMap<number, T>) => Array.from(edits, ([index, { startSec, endSec, ...edit }]) => ({
  ...edit, index, ...(startSec === undefined ? {} : { start: startSec }), ...(endSec === undefined ? {} : { end: endSec }),
}));

/** Splits or deletes wait. Without them the numbers of the base are the places of the pictures, as ever. */
export const hasNewStructure = (edits: ReadonlyMap<number, WaitingTimes>): boolean => [...edits.values()].some(hasStructure);

/** Where the windows are, in the order they play. Null: these changes do not fit each other. */
export function placesNow(base: readonly unknown[], edits: ReadonlyMap<number, WaitingTimes>): PicturePosition[] | null {
  const layout = pictureLayout([...base], toServer(edits));
  return "error" in layout ? null : layout;
}

/** Why no picture of this clip can be split or deleted, in words for the person. Null: nothing stands in the way. */
export function structureProblem(base: readonly unknown[], edits: ReadonlyMap<number, WaitingTimes>): string | null {
  const layout = pictureLayout([...base], toServer(edits));
  return "error" in layout ? layout.error : null;
}

/** The base with the waiting changes in it, or null when they do not fit it. */
export function mergedWindows(base: readonly unknown[], edits: ReadonlyMap<number, WaitingTimes>): Raw[] | null {
  const merged = mergeWindowEdits([...base], toServer(edits) as ServerEdit[]);
  return "error" in merged ? null : merged.bgVideos;
}

/** `spans`: the windows of the base that are on the time line at all, as `brollWindowSpans` reads them. */
export function windowsNow(
  base: readonly unknown[] | null | undefined, edits: ReadonlyMap<number, WaitingTimes>, spans: readonly { index: number; startMs: number; endMs: number }[],
): WindowNow[] {
  if (!base?.length) return [];
  const merged = mergedWindows(base, edits);
  const layout = hasNewStructure(edits) ? placesNow(base, edits) : null;
  if (layout) {
    const last = spans.at(-1)?.endMs ?? 0;
    return layout.flatMap(({ start, end, ...row }, at) => {
      const [startMs, endMs] = [start, end].map((time) => Math.min(last, boundaryMs(time)));
      return endMs > startMs ? [{ ...row, place: at, startMs, endMs, window: merged?.[at] ?? (base[row.baseIndex] as Raw) }] : [];
    });
  }
  return spans.map(({ index, startMs, endMs }) => {
    const { startSec, endSec } = edits.get(index) ?? {};
    return {
      index, baseIndex: index, originalIndex: originalWindowIndex(base[index], index),
      startMs: typeof startSec === "number" ? startSec * 1_000 : startMs,
      endMs: typeof endSec === "number" ? endSec * 1_000 : endMs,
      window: (merged ?? (base as Raw[]))[index],
    };
  }).sort((left, right) => left.startMs - right.startMs);
}

// ── Changing them ──────────────────────────────────────────────────────────

type Edits<T> = ReadonlyMap<number, T>;
const isNothing = (edit: object) => Object.values(edit).every((value) => value === undefined);
const withoutNothing = <T extends object>(edit: T): T => Object.fromEntries(Object.entries(edit).filter(([, value]) => value !== undefined)) as T;
const put = <T extends object>(edits: Map<number, T>, index: number, edit: T) => {
  if (isNothing(edit)) edits.delete(index);
  else edits.set(index, edit);
};
const seconds = (window: unknown, side: "start" | "end") => (window as Raw)[side] as number;
const splitOf = (edits: Edits<WaitingTimes>, parent: number) => [...edits].find(([, { splitFrom }]) => splitFrom === parent)?.[0];

/** The numbers of new halves follow those of the base without a hole. */
export function numberHalves<T extends WaitingTimes>(base: readonly unknown[], edits: Edits<T>): Map<number, T> {
  const halves = [...edits].filter(([, { splitFrom }]) => splitFrom !== undefined).sort(([left], [right]) => left - right);
  const others = [...edits].filter(([, { splitFrom }]) => splitFrom === undefined);
  return new Map([...others, ...halves.map(([, edit], at) => [base.length + at, edit] as const)]);
}

/**
 * Moves the joint after `left` while splits or deletes wait. The time of a deleted window belongs to the one before it, so
 * the edges of the deleted ones between the two go along. Null: it cannot move.
 */
export function moveJointNow<T extends WaitingTimes>(
  base: readonly unknown[], edits: Edits<T>, left: number, targetMs: number,
): { boundaryMs: number; edits: Map<number, T> } | null {
  const rows = placesNow(base, edits);
  const at = rows?.findIndex(({ index }) => index === left) ?? -1;
  if (!rows || at < 0 || at + 1 >= rows.length) return null;
  // The rule of the least length is written for neighbours by number.
  const moved = moveBrollBoundary(
    rows.map(({ start, end }, index) => ({ index, startMs: boundaryMs(start), endMs: boundaryMs(end) })), at, targetMs,
  )?.boundaryMs;
  if (moved === undefined) return null;
  const [before, after] = [rows[at], rows[at + 1]];
  const next = new Map(edits);
  const change = (index: number, times: WaitingTimes) => put(next, index, withoutNothing({ ...next.get(index), ...times } as T));
  /** Nothing is said of an edge that is where the base has it. */
  const edge = (window: number, side: "start" | "end", ms: number) => (boundaryMs(seconds(base[window], side)) === ms ? undefined : ms / 1_000);
  if (after.index !== after.baseIndex) {
    // Between two halves it is the cut itself. The end of both is said by the second one alone.
    const end = next.get(after.index)!.endSec ?? next.get(before.index)?.endSec;
    change(before.index, { endSec: undefined });
    change(after.index, { startSec: moved / 1_000, endSec: end });
  } else {
    const gone = Array.from({ length: after.baseIndex - before.baseIndex - 1 }, (_, i) => before.baseIndex + 1 + i);
    /** Where each window between them ends, and the one before them. A deleted one without room any more keeps a sliver. */
    const ends = [moved];
    for (const index of [...gone].reverse()) {
      const start = boundaryMs(next.get(index)?.startSec ?? seconds(base[index], "start"));
      ends.unshift(Math.min(start, ends[0] - 1));
    }
    if (before.index !== before.baseIndex) change(before.baseIndex, { endSec: undefined });
    change(before.index, { endSec: edge(before.baseIndex, "end", ends[0]) });
    gone.forEach((index, i) => change(index, { startSec: edge(index, "start", ends[i]), endSec: edge(index, "end", ends[i + 1]) }));
    change(after.index, { startSec: edge(after.index, "start", moved) });
  }
  return placesNow(base, next) ? { boundaryMs: moved, edits: next } : null;
}

/** Cuts a window in two at this time. The second half shows the same picture going on. Null: it cannot be cut there. */
export function splitWindow<T extends WaitingTimes>(base: readonly unknown[], edits: Edits<T>, index: number, atMs: number): Map<number, T> | null {
  if (index >= base.length || splitOf(edits, index) !== undefined) return null;
  const list = toServer(edits);
  const target = list.find((edit) => edit.index === index) ?? { index };
  const next = changePictureStructure([...base], list as ServerEdit[], target as ServerEdit, { splitAtMs: Math.round(atMs) });
  if ("error" in next) return null;
  const own = edits.get(index);
  const halves = new Map(edits);
  // An end that a joint has moved is that of the second half now.
  if (own?.endSec !== undefined) put(halves, index, withoutNothing({ ...own, endSec: undefined }));
  return halves.set(next.at(-1)!.index, { ...own, startSec: next.at(-1)!.start, splitFrom: index } as T);
}

const TIMES = ["startSec", "endSec", "splitFrom", "removed"] as const;
const timesOf = (edit: WaitingTimes | undefined): WaitingTimes => withoutNothing({ startSec: edit?.startSec, endSec: edit?.endSec });
/** Everything of a change but the place. */
const pictureOf = <T extends WaitingTimes>(edit: T | undefined): T => {
  const picture = { ...edit } as T;
  for (const key of TIMES) delete picture[key];
  return picture;
};

/** The number each window has once these changes are in: the server counts them anew in the order they play. */
export const numbersAfter = (base: readonly unknown[], edits: ReadonlyMap<number, WaitingTimes>): Map<number, number> =>
  new Map((hasNewStructure(edits) ? placesNow(base, edits) ?? [] : []).map(({ index }, at) => [index, at]));

/** Nothing waits for this window any more, as far as the others allow it: where it is goes back only if all still fit. */
export function withoutEdit<T extends WaitingTimes>(base: readonly unknown[], edits: Edits<T>, index: number): Map<number, T> {
  const own = edits.get(index);
  if (!own) return new Map(edits);
  if (own.splitFrom !== undefined) return deleteWindow(base, edits, index) ?? new Map(edits);
  const bare = new Map(edits);
  bare.delete(index);
  if (placesNow(base, bare)) return bare;
  const kept = new Map(edits);
  put(kept, index, timesOf(own) as T);
  return placesNow(base, kept) ? kept : new Map(edits);
}

/**
 * Takes a window away. The one before it plays on; of the first ones, the one after it begins earlier. A half that is
 * not in the clip yet simply joins the other half again. Null: it is the last one, or it cannot go.
 */
export function deleteWindow<T extends WaitingTimes>(base: readonly unknown[], edits: Edits<T>, index: number): Map<number, T> | null {
  const rows = placesNow(base, edits);
  const at = rows?.findIndex((row) => row.index === index) ?? -1;
  if (!rows || at < 0 || rows.length < 2) return null;
  const row = rows[at];
  const next = new Map(edits);
  const fits = (changed: Map<number, T>) => (placesNow(base, changed) ? changed : null);
  if (row.index !== row.baseIndex) {
    const half = next.get(index)!;
    next.delete(index);
    if (half.endSec !== undefined) next.set(row.baseIndex, { ...next.get(row.baseIndex), endSec: half.endSec } as T);
    return fits(numberHalves(base, next));
  }
  const halfIndex = splitOf(edits, index);
  if (halfIndex !== undefined) {
    // The second half stays and takes the number. The time of the first goes to the one before, if there is one.
    const half = next.get(halfIndex)!;
    const cutMs = boundaryMs(half.startSec!);
    const first = next.get(index);
    next.delete(halfIndex);
    put(next, index, { ...pictureOf(half), ...timesOf({ startSec: first?.startSec, endSec: half.endSec ?? first?.endSec }) });
    const joined = numberHalves(base, next);
    if (at === 0) return fits(joined);
    const before = rows[at - 1];
    const left = before.index < base.length ? before.index : splitOf(joined, before.baseIndex)!;
    return moveJointNow(base, joined, left, cutMs)?.edits ?? null;
  }
  next.set(index, { ...timesOf(next.get(index)), removed: true } as T);
  return fits(next);
}
