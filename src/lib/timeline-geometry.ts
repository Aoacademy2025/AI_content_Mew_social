/** The time axis uses whole milliseconds. Keep pixels fractional until the browser scrolls. */
export type Span = { startMs: number; endMs: number };
type Caption = Span & { index: number };
export type Part = "start" | "end" | "whole";
export const limit = (n: number, low: number, high: number) => Math.max(low, Math.min(n, high));

export function axis(width: number, durationMs: number, zoom: number, phone: boolean) {
  const duration = Math.max(1, durationMs);
  const inset = phone ? width / 2 : 8;
  const fit = Math.max(1, width - (phone ? 0 : 36)) / duration;
  const ratio = Math.max(1, (phone ? .26 : fit * duration / 3600) / fit);
  const scale = fit * ratio ** limit(zoom, 0, 1);
  const length = duration * scale;
  const extent = phone ? length + width : length + 36;
  return { duration, width, inset, scale, length, extent, max: Math.max(0, extent - width), ratio };
}
export type Axis = ReturnType<typeof axis>;
export const pixel = (a: Axis, ms: number) => a.inset + ms * a.scale;
export const moment = (a: Axis, x: number) => Math.round(limit((x - a.inset) / a.scale, 0, a.duration));

export function zoomScroll(before: Axis, after: Axis, scroll: number, time: number) {
  const anchor = pixel(before, time) - scroll;
  return limit(pixel(after, time) - (anchor < 0 || anchor > before.width ? after.width / 2 : anchor), 0, after.max);
}

/** Bring a card picked in a collapsed band back to a usable width. */
export function revealZoom(a: Axis, zoom: number, card: Span) {
  if (a.ratio <= 1) return zoom;
  const width = (card.endMs - card.startMs) * a.scale;
  return limit(zoom + Math.log(64 / width) / Math.log(a.ratio), zoom, 1);
}

export function mapWindow(a: Axis, scroll: number) {
  const width = Math.min(a.width, Math.max(10, a.width * a.width / a.extent));
  const travel = a.width - width;
  return { width, left: a.max ? travel * scroll / a.max : 0, perPixel: travel ? a.max / travel : 0 };
}

/** Labels and subdivisions stay far enough apart at any scale. */
export function ticks(a: Axis, scroll: number) {
  const step = [500, 1000, 2000, 5000, 10000, 15000, 30000, 60000, 120000, 300000].find(ms => ms * a.scale >= 60) ?? 600000;
  const minor = step / (step * a.scale >= 100 ? 10 : 4);
  const end = moment(a, scroll + a.width);
  const result = [];
  for (let i = Math.floor(moment(a, scroll) / minor); i * minor <= end; i++) {
    const ms = i * minor;
    result.push({ ms, label: ms % step === 0 && (a.duration - ms) * a.scale >= 46, major: ms % step === 0 });
  }
  return result;
}

/** A whole card can catch at either end. Choose by distance, independent of row order. */
export function snapTime(target: number, stops: readonly number[], radius: number, length = 0) {
  let best = Infinity;
  for (const edge of stops) {
    for (const delta of [edge - target, edge - target - length]) {
      if (Math.abs(delta) <= radius && Math.abs(delta) < Math.abs(best)) best = delta;
    }
  }
  return { time: target + (best === Infinity ? 0 : best), snapped: best !== Infinity };
}

/**
 * Compute from the press, never from the last move. Returning after taking
 * time restores the neighbour and any original gap automatically.
 */
export function captionMove(cards: readonly Caption[], index: number, part: Part, target: number, duration: number,
  rules: { captionMinMs: number; captionStepMs: number }) {
  const { captionMinMs: min, captionStepMs: step } = rules;
  const { startMs, endMs } = cards[index];
  const previous = cards[index - 1], next = cards[index + 1];
  const time = Math.round(target / step) * step;
  const length = endMs - startMs;
  if (part === "whole") {
    const from = limit(time, previous?.endMs ?? 0, (next?.startMs ?? duration) - length);
    return [{ index, startMs: from, endMs: from + length }];
  }
  // A clip may already have short subtitles. Never borrow from one of those.
  const left = part === "start";
  const neighbour = left ? previous : next;
  const low = left ? (previous ? Math.min(previous.endMs, previous.startMs + min) : 0) : startMs + min;
  const high = left ? endMs - min : (next ? Math.max(next.startMs, next.endMs - min) : duration);
  if (low > high) return [];
  const at = limit(time, low, high);
  const result = [{ index, startMs: left ? at : startMs, endMs: left ? endMs : at }];
  if (neighbour && (left ? at < neighbour.endMs : at > neighbour.startMs)) {
    result.push({
      index: neighbour.index, startMs: left ? neighbour.startMs : Math.max(at, neighbour.startMs),
      endMs: left ? Math.min(at, neighbour.endMs) : neighbour.endMs,
    });
  }
  return result;
}

/** Sorted non-overlapping cards. A run too narrow to read gets a single paint operation. */
export function visible<T extends Span>(cards: readonly T[], a: Axis, scroll: number) {
  const from = moment(a, scroll), to = moment(a, scroll + a.width);
  let lo = 0, hi = cards.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (cards[mid].endMs <= from) lo = mid + 1;
    else hi = mid;
  }
  const result: { first: number; last: number; band: boolean }[] = [];
  for (let i = lo; i < cards.length && cards[i].startMs < to; i++) {
    const card = cards[i], last = result.at(-1);
    const band = (card.endMs - card.startMs) * a.scale < 6;
    if (band && last?.band && (card.startMs - cards[last.last].endMs) * a.scale < 6) last.last = i;
    else result.push({ first: i, last: i, band });
  }
  return result;
}
