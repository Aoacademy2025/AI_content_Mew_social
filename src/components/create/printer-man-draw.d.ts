/** Types of printer-man-draw.js. All places are in the units of the svg's viewBox. */

export type PrinterManConfig = {
  /** Where the figure's own (0,0) stands. */
  x: number;
  y: number;
  /** Size; 1 is as drawn. */
  s?: number;
  /** Width of the roller. Without it there is no roller. */
  tube?: number;
  /** Put into the ids of the clip paths, so two printers on one page stay apart. */
  id: string;
};

/** A hand: which one, where (x, y), turned how far, and its own size (-1 mirrors it). */
export type PrinterHand = [shape: "grip" | "up" | "open" | "hold" | "scratch", x: number, y: number, turn: number, size?: number];

/** What the figure is doing. Only what is given changes; the rest stays as it was. */
export type PrinterPose = Partial<{
  eye: "open" | "happy" | "wink";
  mouth: "big" | "small" | "awk";
  sweat: boolean | number;
  brow: number;
  bt: number;
  tash: number;
  hr: number;
  hx: number;
  hy: number;
  fx: number;
  fy: number;
  by: number;
  lean: number;
  pen: number;
  mug: 0 | [x: number, y: number, turn?: number];
  roll: 0 | [x: number, y: number, turn: number];
  tube: boolean | number;
  pole: number;
  h1: PrinterHand;
  h2: PrinterHand;
  /** How the elbows hang. */
  b1: [number, number];
  b2: [number, number];
  /** 1: the arm comes out from behind the body (a raised arm). */
  k1: number;
  k2: number;
  j1: string;
  j2: string;
}>;

export type PrinterMan = {
  st: PrinterPose;
  /** A place on the figure, in viewBox units. */
  P(x: number, y: number): [number, number];
  paint(pose?: PrinterPose): PrinterMan;
  /** Moves the roller. */
  tube(x: number, y: number, turn?: number): void;
  /** The pole of the roller, from one end to the other. */
  pole(from: [number, number], to: [number, number]): void;
  blink(shut: boolean | number): void;
  /** The ink on the roller: colour, shine, dots. */
  ink(colour: string, shine: string, dots: string): void;
};

/** Draws him into the svg, replacing what was there. He has no arms until he is painted. */
export function drawPrinterMan(svg: SVGSVGElement, config: PrinterManConfig): PrinterMan;
