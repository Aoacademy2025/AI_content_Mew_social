/** Popcorn: one kernel is one minute of clips, and every kernel can be counted. */
import { INK, PAPER, RED, circle, dice, drawn, line, round, shape } from "./ink";

/** One kernel around 0,0, about 20 wide. */
export const KERNEL = drawn([shape([circle(-4.6,-1.6,5),circle(1.4,-5,5.2),circle(5.6,.6,4.7),circle(.6,4.2,5.4)].join(""),"#fff3cf")],1.5)
  + `<path d="${circle(.4,-.6,5.4)}" fill="#fff3cf"/>`
  + line("M-4.5 -3.5q2 -2.5 4 -.5M1.5 2.2q2.6 1.5 4 -1.4",1.3,"#c98a2c")
  + `<path d="${circle(-.6,1.2,1.5)}" fill="#e2a43a"/>`;

export const kernel = (x: number, y: number, size = 1, turn = 0) =>
  `<g transform="translate(${round(x)} ${round(y)}) rotate(${round(turn)}) scale(${round(size * 100) / 100})">${KERNEL}</g>`;

/** The rows of the heap from the rim up, for the minutes the plans have today. */
const HEAPS: Record<number, number[]> = {
  5: [3, 2],
  15: [6, 5, 3, 1],
  80: [14, 13, 12, 11, 9, 8, 6, 4, 2, 1],
  150: [20, 19, 18, 17, 16, 14, 13, 11, 9, 7, 4, 2],
};
/** Above this many the kernels would be dust: the bucket then stands for the number, it no longer counts it. */
const MOST = 400;

/** Rows for any number of kernels: always exactly that many, each row shorter than the one below. */
export function heapRows(kernels: number): number[] {
  const count = Math.min(MOST, Math.max(1, Math.round(kernels)));
  if (HEAPS[count]) return HEAPS[count];
  for (let base = 1; ; base += 1) {
    const height = Math.max(1, Math.round(base * .62));
    const rows = Array.from({ length: height }, (_, row) => Math.max(1, Math.round(base * Math.sqrt(1 - (row / height) ** 2))));
    let over = rows.reduce((sum, row) => sum + row, 0) - count;
    if (over < 0) continue;
    // Too many: take them from the top.
    while (over > 0) {
      const top = rows.length - 1;
      const less = Math.min(over, rows[top]);
      rows[top] -= less;
      over -= less;
      if (rows[top] === 0) rows.pop();
    }
    return rows;
  }
}

export interface BucketDrawing { svg: string; box: [x: number, y: number, w: number, h: number]; kernels: number }

/** The striped bucket with its heap. `id` keeps two buckets on one page apart. */
export function bucket(minutes: number, id: string): BucketDrawing {
  const rows = heapRows(minutes);
  const kernels = rows.reduce((sum, row) => sum + row, 0);
  const roll = dice(kernels + 3);
  const gap = 15;
  const width = Math.max(3, rows[0]) * gap;
  const height = Math.max(58, width * .62);
  const foot = width * .36;
  const rim = width / 2 + 5;
  const top = -(rows.length - 1) * 10.8 - 16;
  const heap = rows.map((row, i) => Array.from({ length: row }, (_, j) => {
    const x = round((j - (row - 1) / 2) * gap * (1 - i * .004) + (roll() - .5) * 4);
    const y = round(-i * 10.8 + (roll() - .5) * 4);
    const turn = Math.floor(roll() * 360);
    return `<use href="#${id}" data-kernel="" transform="translate(${x} ${y}) rotate(${turn}) scale(${round((.92 + roll() * .16) * 100) / 100})"/>`;
  }).join("")).join("");
  const count = Math.max(3, Math.round(width / 30));
  const stripes = Array.from({ length: count }, (_, i) => {
    const a = (i + .25) / count * 2 - 1;
    const z = (i + .75) / count * 2 - 1;
    return `M${round(a * rim)} 10L${round(z * rim)} 10L${round(z * foot)} ${round(height)}L${round(a * foot)} ${round(height)}Z`;
  }).join("");
  const paper = `M${-rim} 10L${rim} 10L${round(foot)} ${round(height)}L${round(-foot)} ${round(height)}Z`;
  const svg = `<defs><g id="${id}">${KERNEL}</g></defs>${heap}`
    + drawn([shape(paper, PAPER)], 1.8)
    + `<path d="${stripes}" fill="${RED}"/><path d="${paper}" fill="none" stroke="${INK}" stroke-width="3.6" stroke-linejoin="round"/>`
    + drawn([shape(`M${-rim - 4} 2C${-rim - 4} -2 ${rim + 4} -2 ${rim + 4} 2L${rim + 2} 12C${rim + 2} 15 ${-rim - 2} 15 ${-rim - 2} 12Z`, PAPER)], 1.8);
  return { svg, box: [round(-rim - 8), round(top - 6), round(2 * rim + 16), round(height - top + 10)], kernels };
}
