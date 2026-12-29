import { boundaryMs, MIN_BROLL_TIMELINE_WINDOW_MS } from "./broll-timeline-boundary";

// A 600s plan at the minimum 500ms cadence has at most 1200 windows.
// Five-second placeholder splitting adds at most 120. Keep draft and export bounds equal.
export const MAX_BROLL_WINDOW_EDITS = 1500;

export type PictureChange = {
  index: number;
  splitFrom?: number;
  removed?: true;
  start?: number;
  end?: number;
};

export type PicturePosition = {
  /** Stable draft number, current source position, first clip position. */
  index: number;
  baseIndex: number;
  originalIndex: number;
  start: number;
  end: number;
};

type Window = Record<string, unknown>;
export const hasStructure = (edit: Pick<PictureChange, "splitFrom" | "removed">) =>
  edit.splitFrom !== undefined || edit.removed !== undefined;

export function originalWindowIndex(window: unknown, index: number): number {
  const original = (window as Window | undefined)?.originalIndex;
  return typeof original === "number" && Number.isSafeInteger(original) && original >= 0 ? original : index;
}

export function addsStructure(before: PictureChange[], after: PictureChange[], checkCut = true): boolean {
  const previous = new Map(before.map(e => [e.index, e]));
  return after.some(e => hasStructure(e) && (e.splitFrom !== previous.get(e.index)?.splitFrom
    || e.removed !== previous.get(e.index)?.removed
    || (checkCut && e.splitFrom !== undefined && e.start !== previous.get(e.index)?.start)));
}

const invalid = { error: "แยกหรือลบช่วงภาพไม่ได้ กรุณาตรวจสอบช่วงภาพอีกครั้ง" };
const short = { error: "แต่ละช่วงภาพต้องยาวอย่างน้อย 1 วินาที" };
export const LEGACY_PICTURE_GAP = "คลิปนี้มีช่วงภาพขาดไป 1 เฟรม จึงแยกหรือลบภาพไม่ได้ ลองเปลี่ยนภาพในช่วงเดิมโดยไม่ขยับเส้นแบ่ง";
export function legacyFrameGap(end: number, start: number): boolean {
  const last = end * 30;
  const next = start * 30;
  return Math.abs(last - Math.round(last)) < 1e-6 && Math.abs(next - Math.round(next)) < 1e-6
    && Math.round(next) - Math.round(last) === 1;
}
const joint = { error: "เส้นแบ่ง B-roll ต้องต่อเนื่องและห้ามซ้อนกัน" };
const validIndex = (value: number) => Number.isSafeInteger(value) && value >= 0;
const seconds = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 86400;

/** ADR 0074. Validate the entire timeline before using any part of it. Numbers never determine playback order. */
export function pictureLayout(base: unknown[], edits: PictureChange[]): PicturePosition[] | { error: string } {
  if (!base.length || base.length > MAX_BROLL_WINDOW_EDITS || edits.length > MAX_BROLL_WINDOW_EDITS) return invalid;
  const byIndex = new Map<number, PictureChange>();
  const children = new Map<number, PictureChange>();
  for (const edit of edits) {
    if (!edit || !validIndex(edit.index) || byIndex.has(edit.index)
      || (edit.start !== undefined && !seconds(edit.start)) || (edit.end !== undefined && !seconds(edit.end))
      || (edit.removed !== undefined && edit.removed !== true)) return invalid;
    if (edit.splitFrom !== undefined) {
      if (!validIndex(edit.splitFrom) || edit.splitFrom >= base.length || children.has(edit.splitFrom)
        || edit.index < base.length || edit.removed || edit.start === undefined) return invalid;
      children.set(edit.splitFrom, edit);
    } else if (edit.index >= base.length) return invalid;
    byIndex.set(edit.index, edit);
  }
  for (let i = 0; i < children.size; i++) if (!byIndex.has(base.length + i)) return invalid;

  const survivors: PicturePosition[] = [];
  const outerStart = (base[0] as Window | null)?.start;
  const outerEnd = (base.at(-1) as Window | null)?.end;
  if (!seconds(outerStart) || !seconds(outerEnd)) return invalid;
  let cursor = outerStart;
  for (let i = 0; i < base.length; i++) {
    const source = base[i] as Window | null;
    if (!source || !seconds(source.start) || !seconds(source.end) || source.end <= source.start) return invalid;
    const edit = byIndex.get(i);
    const child = children.get(i);
    const start = edit?.start ?? source.start;
    const end = child?.end ?? (edit?.end === child?.start ? undefined : edit?.end) ?? source.end;
    if (child && edit?.end !== undefined && edit.end !== child.start && edit.end !== end) return joint;
    if (boundaryMs(start) !== boundaryMs(cursor)) {
      if (i > 0 && source.start === start && (base[i - 1] as Window).end === cursor && legacyFrameGap(cursor, start)) {
        return { error: LEGACY_PICTURE_GAP };
      }
      return joint;
    }
    if (boundaryMs(end) <= boundaryMs(start)) return joint;
    const previous = survivors.at(-1);
    if (edit?.removed) {
      if (child) return invalid;
      if (previous) previous.end = end;
    } else {
      survivors.push({ index: i, baseIndex: i, originalIndex: originalWindowIndex(source, i),
        start: previous ? cursor : outerStart, end });
    }
    cursor = end;
  }
  if (!survivors.length || survivors.length + children.size > MAX_BROLL_WINDOW_EDITS || boundaryMs(cursor) !== boundaryMs(outerEnd)) return invalid;
  survivors[survivors.length - 1].end = outerEnd;

  // Absorb deletions first. A user can split an already extended neighbour.
  const windows: PicturePosition[] = [];
  for (const row of survivors) {
    const edit = byIndex.get(row.index);
    const child = children.get(row.index);
    if (child) {
      const cut = child.start!;
      if (boundaryMs(cut) - boundaryMs(row.start) < MIN_BROLL_TIMELINE_WINDOW_MS
        || boundaryMs(row.end) - boundaryMs(cut) < MIN_BROLL_TIMELINE_WINDOW_MS) return short;
      windows.push({ ...row, end: cut }, { ...row, index: child.index, start: cut });
    } else {
      if ((edit?.start !== undefined || edit?.end !== undefined)
        && boundaryMs(row.end) - boundaryMs(row.start) < MIN_BROLL_TIMELINE_WINDOW_MS) return short;
      windows.push(row);
    }
  }
  return windows;
}

/** Copy the waiting picture as well, so replacing either half later leaves the other alone. */
export function changePictureStructure<T extends PictureChange>(
  base: unknown[], edits: T[], target: T, action: { splitAtMs: number } | { remove: true },
): T[] | { error: string } {
  const { index } = target;
  if (!validIndex(index) || index >= base.length || edits.some(e => e.splitFrom === index || (e.index === index && e.removed))) return invalid;
  const current = edits.find(e => e.index === index) ?? target;
  let next: T[];
  if ("splitAtMs" in action) {
    if (!Number.isSafeInteger(action.splitAtMs)) return invalid;
    const child = { ...current, index: base.length + edits.filter(e => e.splitFrom !== undefined).length,
      splitFrom: index, start: action.splitAtMs / 1000 };
    delete child.end;
    next = [...edits, child];
  } else {
    const removed = { ...target, removed: true as const, start: current.start, end: current.end };
    next = [...edits.filter(e => e.index !== index), removed];
  }
  const layout = pictureLayout(base, next);
  return "error" in layout ? layout : next;
}
