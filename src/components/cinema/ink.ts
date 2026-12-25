/**
 * The pen of the cinema: shapes with one ink line around all parts that belong together.
 * Everything here returns SVG text made of constants and numbers only, never of words a person typed.
 */
export const INK = "#0b0b0b";
export const PAPER = "#fff8ee";
export const RED = "#FF3D1F";
export const RED_DEEP = "#D92C10";
export const RED_LIGHT = "#FF6A4C";
export const TURQUOISE = "#00D5C8";
export const TURQUOISE_DEEP = "#00A79D";
export const COAL = "#2b2a28";

/** One part of a drawing: a filled shape, or with `t` a tube (a line drawn that thick). */
export interface Part {
  d: string;
  /** Colour. */
  f: string;
  t?: number;
}

export const round = (value: number) => +value.toFixed(1);
export const shape = (d: string, f: string): Part => ({ d, f });
export const tube = (d: string, t: number, f: string): Part => ({ d, t, f });

const outline = (part: Part, width: number) => part.t
  ? `<path d="${part.d}" fill="none" stroke="${INK}" stroke-width="${round(part.t + 2 * width)}" stroke-linecap="round" stroke-linejoin="round"/>`
  : `<path d="${part.d}" fill="${part.f}" stroke="${INK}" stroke-width="${round(2 * width)}" stroke-linejoin="round"/>`;
const colour = (part: Part) => part.t
  ? `<path d="${part.d}" fill="none" stroke="${part.f}" stroke-width="${round(part.t)}" stroke-linecap="round" stroke-linejoin="round"/>`
  : `<path d="${part.d}" fill="${part.f}"/>`;

/** Parts that belong together get one outline around all of them. */
export const drawn = (parts: Part[], width = 1.3) =>
  parts.map((part) => outline(part, width)).join("") + parts.map(colour).join("");

/** The same parts as one fat silhouette: the cream edge and the turquoise plate behind a figure. */
export const silhouette = (parts: Part[], pad: number, fill: string) => parts.map((part) =>
  `<path d="${part.d}" fill="${part.t ? "none" : fill}" stroke="${fill}" stroke-width="${round((part.t ?? 0) + 2 * pad)}" stroke-linecap="round" stroke-linejoin="round"/>`).join("");

export const line = (d: string, width = 1.6, stroke = INK, cap: "round" | "butt" = "round") =>
  `<path d="${d}" fill="none" stroke="${stroke}" stroke-width="${width}" stroke-linecap="${cap}" stroke-linejoin="round"/>`;

export const circle = (x: number, y: number, r: number, ry = r) =>
  `M${round(x - r)} ${round(y)}a${round(r)} ${round(ry)} 0 1 0 ${round(2 * r)} 0a${round(r)} ${round(ry)} 0 1 0 ${round(-2 * r)} 0Z`;

export const roundedBox = (x: number, y: number, w: number, h: number, r: number) =>
  `M${x + r} ${y}L${x + w - r} ${y}Q${x + w} ${y} ${x + w} ${y + r}L${x + w} ${y + h - r}Q${x + w} ${y + h} ${x + w - r} ${y + h}L${x + r} ${y + h}Q${x} ${y + h} ${x} ${y + h - r}L${x} ${y + r}Q${x} ${y} ${x + r} ${y}Z`;

/** The same "random" numbers every time, so the same hall on the server, on the phone and in a test. */
export function dice(seed: number): () => number {
  let state = seed;
  return () => {
    state = state * 16807 % 2147483647;
    return (state - 1) / 2147483646;
  };
}
export const pick = <T,>(roll: () => number, from: readonly T[]): T => from[Math.floor(roll() * from.length)];
