import { lineCuts } from "../lib/phrase-breaks";

export type BrokenLines = { lines: string[]; size: number };

/**
 * Break a phrase where it can be read aloud, on the fewest lines that keep it large.
 * `measure` is the width of a text at the size `max`; every word is kept, in order.
 */
export function breakLines(
  text: string,
  measure: (text: string) => number,
  box: { width: number; height: number; max: number; lines?: number; leading?: number },
): BrokenLines {
  const { width, height, max, lines: most = 4, leading = 1.3 } = box;
  const measured = new Map<string, number>();
  const wide = (line: string) => {
    let value = measured.get(line);
    if (value === undefined) measured.set(line, value = Math.max(1, measure(line)));
    return value;
  };
  const full = wide(text);
  const cuts = lineCuts(text);
  const costAt = new Map(cuts.map(({ index, cost }) => [index, cost]));
  // "ทุกวันประหยัด" between two others reads as one phrase, while its real edge lies inside the line.
  const crosses = (from: number, to: number) => {
    const edge = Math.max(costAt.get(from) ?? 0, costAt.get(to) ?? 0);
    return cuts.some(({ index, cost }) => index > from && index < to && cost < edge - 0.04) ? 0.6 : 0;
  };
  type Found = { lines: string[]; cost: number } | null;
  // A last line of one short word reads as a mistake.
  const score = ({ lines, cost }: { lines: string[]; cost: number }) => {
    const spans = lines.map(wide), longest = Math.max(...spans);
    return longest / full * lines.length + cost + (Math.min(...spans) < longest * .42 ? .22 : 0);
  };
  const seen = new Map<number, Found>();
  const best = (count: number, from: number): Found => {
    if (count === 1) return { lines: [text.slice(from).trim()], cost: crosses(from, text.length) };
    const key = count * 1000 + from;
    if (seen.has(key)) return seen.get(key)!;
    let found: Found = null;
    for (const cut of cuts) {
      if (cut.index <= from) continue;
      const line = text.slice(from, cut.index).trim();
      const rest = line ? best(count - 1, cut.index) : null;
      if (!rest) continue;
      const next = { lines: [line, ...rest.lines], cost: rest.cost + cut.cost + crosses(from, cut.index) };
      if (!found || score(next) < score(found)) found = next;
    }
    seen.set(key, found);
    return found;
  };
  const options: BrokenLines[] = [];
  for (let count = 1; count <= most; count++) {
    const found = best(count, 0);
    if (found) options.push({ lines: found.lines, size: Math.min(max, height / count / leading, width / Math.max(...found.lines.map(wide)) * max) });
  }
  return options.reduce((a, b) => b.size > a.size * 1.16 ? b : a);
}
