"use client";

/** A full bucket that spills over: the head of the prices when there is no campaign. */
import { useId } from "react";
import { bucket, kernel } from "./popcorn";

type Flying = [x: number, y: number, size: number, turn: number];
const WIDE: Flying[] = [[-150, -40, 1.5, 20], [-190, -96, 1.2, 90], [-125, -104, 1.7, 50], [-72, -118, 1.1, 150], [66, -112, 1.5, 10], [112, -78, 1.25, 70], [164, -112, 1.6, 200], [-238, -46, 1.4, 120], [-262, -108, 1.05, 30], [208, -52, 1.15, 300]];
/** On a phone the words stand to the left of the bucket. */
const PHONE: Flying[] = [[150, -70, 1.6, 200], [60, -112, 1.3, 10], [105, -95, 1.5, 70]];
const fly = (kernels: Flying[]) => kernels.map((at) => kernel(...at)).join("");

export function PopcornRain({ className }: { className?: string }) {
  const id = `cn${useId().replace(/\W/g, "")}`;
  return (
    <svg
      className={className ? `cn-pic cn-rain ${className}` : "cn-pic cn-rain"} viewBox="-270 -190 500 300" aria-hidden="true"
      dangerouslySetInnerHTML={{ __html: `${bucket(80, id).svg}<g class="cn-rain-wide">${fly(WIDE)}</g><g class="cn-rain-phone">${fly(PHONE)}</g>` }}
    />
  );
}
