/**
 * The one who cannot sit still: he jumps out of the hall with his popcorn. A cream edge and a turquoise plate behind
 * him lift him off the ground, as every figure of the new look.
 */
import { COAL, INK, PAPER, RED, TURQUOISE, circle, drawn, line, round, shape, silhouette, tube } from "./ink";
import { CHEEKS, GLASSES, HAIRS, HEAD, NECK, SKIN, ears, hand, smallBucket } from "./people";
import { kernel } from "./popcorn";

const PAIR = /(-?[\d.]+) (-?[\d.]+)/g;
/** A path turned by `angle` degrees and moved to x, y. */
function turned(d: string, angle: number, x: number, y: number): string {
  const r = angle * Math.PI / 180;
  return d.replace(PAIR, (_, p: string, q: string) => `${round(+p * Math.cos(r) - +q * Math.sin(r) + x)} ${round(+p * Math.sin(r) + +q * Math.cos(r) + y)}`);
}
const mirrored = (d: string) => d.replace(PAIR, (_, p: string, q: string) => `${-p} ${q}`);
/** The same line on both shoes. */
const onShoes = (d: string) => [turned(mirrored(d), 14, -41, 48), turned(d, -24, 57, 37)];

const SHOE = "M8 -9C2 -12 -7 -11 -9 -7L-9 1C-9 8 -4 9 4 9C12 9 23 10 24 5C25 -1 15 -2 8 -9Z";
const SOLE = "M-8 5.5C0 8 14 8 23 4";
const LACES = "M0 -5L6 -7M3 -1.5L10 -3.5";
const LAUGH = `<path d="M-9.5 -52C-4 -50.8 4 -50.8 9.5 -52C10 -44.5 6 -41.6 0 -41.6C-6 -41.6 -10 -44.5 -9.5 -52Z" fill="${INK}"/><path d="M-7.8 -51C-3 -50.2 3 -50.2 7.8 -51L7.1 -48.2C3 -47.3 -3 -47.3 -7.1 -48.2Z" fill="#fff"/><path d="M-5.2 -44C-2.5 -46.6 2.5 -46.6 5.2 -44C2.5 -42.2 -2.5 -42.2 -5.2 -44Z" fill="#ff7a66"/>`;
/** x, y, size, turn */
const FLYING = [[-74, -112, 1, 20], [-60, -124, 1.15, 80], [-42, -120, .9, 140], [-88, -96, .85, 200], [-84, -128, .8, 10], [-26, -128, 1, 60], [-98, -114, 1.05, 100], [-66, -142, .9, 300], [-46, -140, 1.1, 30]];

function draw(): string {
  const skin = SKIN[0];
  const shirt = "#ffffff";
  const L = 1.15;
  const hair = HAIRS.tuft(INK, TURQUOISE);
  const legs = [tube("M-9 6C-13 18 -26 18 -32 26C-35 31 -36 36 -38 42", 14.5, COAL), tube("M9 6C14 15 27 9 37 14C46 19 49 25 53 31", 14.5, COAL)];
  const shoes = onShoes(SHOE).map((d) => shape(d, RED));
  const soles = line(onShoes(SOLE).join(""), 3, PAPER) + line(onShoes(LACES).join(""), 1.8, PAPER);
  const body = [shape("M-23 10C-26 -14 -23 -31 -9 -35.5C-4 -36.5 4 -36.5 9 -35.5C23 -31 26 -14 23 10C14 15 -14 15 -23 10Z", shirt)];
  const sleeves = [tube("M-18 -25C-32 -31 -38 -46 -37 -62", 11.5, shirt), tube("M18 -25C32 -32 38 -47 36 -66", 11.5, shirt)];
  const hands = [shape(circle(-37, -72, 6.5), skin), tube("M-41 -74L-46 -78M-39 -77L-42 -83", 5, skin), ...hand(37, -77, 10, 1.25, skin)];
  const head = [shape(HEAD, skin)];
  const popcorn = shape(turned("M-18 -24L-15 -36L-4 -42L7 -41L15 -34L18 -24L12 6L-12 6Z", -24, -47, -72), PAPER);
  const all = [...legs, ...shoes, ...body, ...sleeves, ...hands, ...hair.b, ...hair.f, ...ears(skin), ...head, popcorn];
  const EDGE = 3.4;

  return `<g transform="translate(-3.2 3.6)">${silhouette(all, EDGE, TURQUOISE)}</g>${silhouette(all, EDGE + .9, INK)}${silhouette(all, EDGE, PAPER)}`
    + drawn(hair.b, L) + drawn(hands, L)
    + `<g transform="translate(-47 -72) rotate(-24)">${smallBucket(0, 6, 1.25)}</g>`
    + drawn([tube("M-43 -70L-49 -73M-41 -66L-47 -68", 4.8, skin)], L)
    + drawn(legs, L) + drawn(shoes, L) + soles + drawn([...body, ...sleeves], L)
    + line("M-23.5 -7Q0 -2 23.5 -7M-23.3 -16.5Q0 -11.5 23.3 -16.5M-21 -26Q0 -20.5 21 -26M-22.8 2.5Q0 7.5 22.8 2.5", 3.6, RED, "butt")
    + drawn([shape(NECK, skin)], L) + drawn(ears(skin), L) + drawn(head, L) + CHEEKS + LAUGH + drawn(hair.f, L) + GLASSES;
}

const flying = FLYING.map(([x, y, size, turn], i) => {
  const edge = [circle(x - 4.6 * size, y - 1.6 * size, 5 * size), circle(x + 1.4 * size, y - 5 * size, 5.2 * size), circle(x + 5.6 * size, y, 5 * size), circle(x, y + 4 * size, 5.4 * size)].join("");
  return `<g class="cn-kernel" style="--k:${i}">${silhouette([shape(edge, "")], 2.6, PAPER)}${kernel(x, y, size, turn)}</g>`;
}).join("");

export const STAR = `<g class="cn-jump">${draw()}</g>${flying}`;
export const STAR_BOX = "-104 -152 190 216";
/** The same figure with a little more room, for the strip. */
export const STAR_STRIP_BOX = "-104 -152 198 218";
