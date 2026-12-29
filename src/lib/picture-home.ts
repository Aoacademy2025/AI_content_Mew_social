/**
 * Where a picture that is on its way belongs. The number of a window is no name for it: halves get other numbers when one
 * of them goes and when the pictures are put into the clip. A home is one half of one job by its stretch of the clip, and
 * it goes along with every change the page sees. Where that is not certain it stays as it was: then it is at no place,
 * and what was meant for it is offered to the person instead of being put on another picture.
 */

export type HomeWindow = { index: number; baseIndex?: number; originalIndex?: number; startMs: number; endMs: number };
export type PictureLayout = { jobId: string; windows: readonly HomeWindow[] };
export type PictureHome = {
  jobId: string;
  /** The window of the job it is made of. `half`: the second half of it, which is not in that job yet. */
  parent: number; half: boolean; origin?: number;
  startMs: number; endMs: number;
};

/** A cut lands on a picture of the film: the same edge may be told a little later or earlier. */
const NEAR_MS = 60;
export const near = (one: number, two: number) => Math.abs(one - two) <= NEAR_MS;
const parentOf = ({ index, baseIndex = index }: HomeWindow) => baseIndex;
const isHalf = (window: HomeWindow) => parentOf(window) !== window.index;
export const sameSpan = (one: { startMs: number; endMs: number }, two: { startMs: number; endMs: number }) =>
  near(one.startMs, two.startMs) && near(one.endMs, two.endMs);

export const homeOf = (jobId: string, window: HomeWindow): PictureHome =>
  ({ jobId, origin: window.originalIndex ?? window.index, parent: parentOf(window), half: isHalf(window), startMs: window.startMs, endMs: window.endMs });

/** The number of the window that is certainly this one, or null. Across jobs the same times can belong to a different scene. */
export function findHome({ jobId, windows }: PictureLayout, home: PictureHome): number | null {
  const found = windows.find((window) => sameSpan(window, home)
    && (jobId === home.jobId ? parentOf(window) === home.parent && isHalf(window) === home.half
      : home.origin === undefined || home.origin === (window.originalIndex ?? window.index)));
  return found?.index ?? null;
}

const nameOf = ({ jobId, windows }: PictureLayout) => JSON.stringify([jobId, windows.map(({ index, startMs, endMs }) => [index, startMs, endMs])]);

/** An explicit deletion and its inverse have the same survivor. Times alone cannot tell which half it was. */
export type PictureDeletion = { parent: number; side: "left" | "right" };
export type HomeStep = (home: PictureHome) => PictureHome;

/** Looks at every change of the windows of one page and says where each home is after it. */
export function createHomeKeeper() {
  let before: PictureLayout | null = null;
  let name = "";
  return {
    layout: () => before,
    /** `own`: this page has made the change itself, so nothing about it is unknown. Null: every window is where it was. */
    follow(now: PictureLayout, own: boolean, deletion?: PictureDeletion): HomeStep | null {
      if (before?.windows === now.windows && before.jobId === now.jobId) return null;
      const nowName = nameOf(now);
      if (!now.windows.length || nowName === name) return null;
      const was = before;
      [before, name] = [now, nowName];
      if (!was) return null;
      return (home) => {
        const at = findHome(was, home);
        if (at === null) return home;
        const window = was.windows.find(({ index }) => index === at)!;
        if (was.jobId !== now.jobId) {
          const next = now.windows.find((one) => sameSpan(one, window) && (one.originalIndex ?? one.index) === (window.originalIndex ?? window.index));
          return next ? homeOf(now.jobId, next) : home;
        }
        const parent = parentOf(window);
        const halves = ({ windows }: PictureLayout) => [false, true].map((half) => windows.find((one) => parentOf(one) === parent && isHalf(one) === half));
        const [[first, second], [nextFirst, nextSecond]] = [halves(was), halves(now)];
        const leftDeleted = deletion?.parent === parent && deletion.side === "left";
        let next = isHalf(window) ? nextSecond : nextFirst;
        if (first && second && nextFirst && !nextSecond) {
          // One half is left under the number of the first. Which one it is can be seen, unless nothing stands before it.
          const secondStays = leftDeleted || (!own && near(nextFirst.startMs, second.startMs));
          const certain = own || secondStays || (near(nextFirst.startMs, first.startMs) && was.windows.some(({ startMs }) => startMs < first.startMs));
          next = certain && secondStays === isHalf(window) ? nextFirst : undefined;
        } else if (first && !second && nextSecond && leftDeleted) next = nextSecond;
        return next ? homeOf(now.jobId, next) : home;
      };
    },
  };
}
export type HomeKeeper = ReturnType<typeof createHomeKeeper>;
