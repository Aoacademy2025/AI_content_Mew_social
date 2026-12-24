"use client";

import { useEffect, useId, useLayoutEffect, useRef, type CSSProperties } from "react";
import { drawPrinterMan, type PrinterMan as PrinterManHandle, type PrinterManConfig } from "./printer-man-draw";

export type PrinterManProps = Partial<Omit<PrinterManConfig, "id">> & {
  viewBox?: string;
  className?: string;
  style?: CSSProperties;
  /** Given the figure once he is drawn, to pose and move him. Without it he stands with open hands. */
  onReady?: (man: PrinterManHandle) => void;
};

/** The printer of the waiting page. He is drawn in the browser; on the server the svg is empty. */
export function PrinterMan({ x = 0, y = 0, s = 1, tube = 0, viewBox = "-120 -40 640 700", className, style, onReady }: PrinterManProps) {
  const svg = useRef<SVGSVGElement>(null);
  const id = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const ready = useRef(onReady);
  useEffect(() => { ready.current = onReady; }, [onReady]);

  useLayoutEffect(() => {
    if (!svg.current) return;
    const man = drawPrinterMan(svg.current, { x, y, s, tube, id });
    if (ready.current) {
      ready.current(man);
      return;
    }
    // The pose the design leaves him in when a clip is finished.
    man.paint({
      k1: 1, k2: 1, tube: 0, pole: 0, eye: "happy", hr: 4,
      h1: ["open", x - 20 * s, y + 250 * s, -24],
      h2: ["open", x + 420 * s, y + 230 * s, 20, -1],
      b1: [-40, 60], b2: [40, 60],
    });
  }, [x, y, s, tube, id]);

  return <svg ref={svg} className={className} style={style} viewBox={viewBox} overflow="visible" aria-hidden="true" />;
}
