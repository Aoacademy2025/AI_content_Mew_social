/**
 * The people of the cinema. Each is drawn with the feet of the drawing at 0,0, the head about at -60 and 60 wide,
 * with 3D glasses on. Drawn once by hand for the campaign and only typed here.
 */
import { COAL, INK, PAPER, RED, RED_DEEP, RED_LIGHT, TURQUOISE, TURQUOISE_DEEP, circle, dice, drawn, line, pick, round, shape, tube, type Part } from "./ink";
import { kernel } from "./popcorn";

export const SKIN = ["#F8CFA9", "#EDB88C", "#D89A6B", "#F9D9BD", "#B97A50"] as const;

export const HEAD = "M-18.5 -60C-18.5 -72 -11 -79 0 -79C11 -79 18.5 -72 18.5 -60C18.5 -47.5 10.5 -40.5 0 -40.5C-10.5 -40.5 -18.5 -47.5 -18.5 -60Z";

/** b: behind the head, f: over it, m: a moustache, v: a veil around the face. */
interface Hair { b: Part[]; f: Part[]; m?: string; v?: Part[] }
export type HairName = "bob" | "bun" | "boy" | "tuft" | "perm" | "long" | "tails" | "cap" | "gran" | "veil" | "kid";
/** h: the colour of the hair, c: of the cap or the veil. */
export const HAIRS: Record<HairName, (h: string, c: string) => Hair> = {
  bob:h=>({b:[shape("M-22 -44C-26 -62 -22 -84 0 -84C22 -84 26 -62 22 -44C19 -39 12 -40 11 -44L-11 -44C-12 -40 -19 -39 -22 -44Z",h)],f:[shape("M-19.5 -58C-20 -76 -12 -82 0 -82C12 -82 20 -76 19.5 -58C16 -63 13 -66.5 10 -68C2 -65.5 -9 -65.5 -13 -67C-16 -65 -18 -62 -19.5 -58Z",h)]}),
  bun:h=>({b:[shape(circle(0,-89,8.5),h)],f:[shape("M-19.5 -58C-21 -76 -12 -83 0 -83C12 -83 21 -76 19.5 -58C17 -66 12 -71 3 -72C-6 -71.5 -15 -68 -19.5 -58Z",h)]}),
  boy:h=>({b:[],f:[shape("M-19.5 -58C-23 -76 -14 -86 1 -86C15 -87 23 -76 19.5 -58C18 -64 16 -67 14 -69C8 -66 -4 -66.5 -8 -72C-11 -67 -17 -66 -19.5 -58Z",h)]}),
  tuft:h=>({b:[],f:[shape("M-19.5 -57C-24 -68 -22 -75 -17 -77C-18 -84 -11 -88 -7 -84C-4 -92 6 -92 7 -85C13 -90 20 -84 18 -77C23 -74 23 -66 19.5 -57C18 -64 15 -68 11 -69C5 -66.5 -5 -66.5 -11 -69C-15 -68 -18 -64 -19.5 -57Z",h)]}),
  perm:h=>({b:[shape([circle(-18,-66,9),circle(18,-66,9),circle(-19,-54,7.5),circle(19,-54,7.5)].join(""),h)],f:[shape([circle(-14,-77,8.5),circle(-4,-82,8.8),circle(7,-81.5,8.8),circle(16,-75,8)].join("")+"M-16 -70L16 -70L12 -80L-12 -80Z",h)]}),
  long:h=>({b:[shape("M-22 -30C-27 -50 -25 -84 0 -84C25 -84 27 -50 22 -30C19 -25 12 -26 11 -30L-11 -30C-12 -26 -19 -25 -22 -30Z",h)],f:[shape("M-19.5 -56C-21 -75 -12 -82.5 0 -82.5C12 -82.5 21 -75 19.5 -56C17 -66 8 -70 1 -76C-4 -70 -16 -67 -19.5 -56Z",h)]}),
  tails:h=>({b:[shape(circle(-24,-68,8.5,10)+circle(24,-68,8.5,10),h)],f:[shape("M-19.5 -58C-21 -76 -12 -83 0 -83C12 -83 21 -76 19.5 -58C17 -65 12 -69 8 -70C3 -67 -4 -67 -8 -70C-13 -69 -17 -65 -19.5 -58Z",h)]}),
  cap:(h,c)=>({b:[shape("M-19 -52C-21 -60 -20 -66 -18 -70L18 -70C20 -66 21 -60 19 -52Z",h)],f:[shape("M-19.5 -67C-19 -80 -10 -87 1 -87C12 -87 19.5 -80 19.5 -67C10 -70 -8 -70 -19.5 -67Z",c),shape("M-9 -69C2 -73 22 -73 31 -66.5C32 -63.5 28 -62.5 24 -64C14 -67.5 2 -67.5 -8 -65.5C-11 -65.5 -11 -68 -9 -69Z",c)]}),
  gran:h=>({b:[shape(circle(-18.5,-61,5.5,8)+circle(18.5,-61,5.5,8),h)],f:[],m:"M0 -52.5C-5 -56 -11 -53 -12 -49.5C-8 -47.5 -3 -48 0 -50C3 -48 8 -47.5 12 -49.5C11 -53 5 -56 0 -52.5Z"}),
  veil:(h,c)=>({b:[shape("M-24 -26C-29 -52 -25 -86 0 -86C25 -86 29 -52 24 -26Z",c)],f:[],v:[shape("M-22 -58C-24 -78 -13 -86 0 -86C13 -86 24 -78 22 -58C23 -44 13 -35 0 -35C-13 -35 -23 -44 -22 -58ZM-15.5 -60C-15.5 -49 -9 -42.5 0 -42.5C9 -42.5 15.5 -49 15.5 -60C15.5 -69.5 9 -73 0 -73C-9 -73 -15.5 -69.5 -15.5 -60Z",c)]}),
  kid:h=>({b:[shape("M-2 -80C-9 -88 -9 -96 -4 -97C-1 -94 1 -94 3 -98C9 -96 8 -87 2 -80Z",h)],f:[shape("M-19 -60C-20 -76 -11 -82.5 0 -82.5C11 -82.5 20 -76 19 -60C17 -68 12 -72 0 -72C-12 -72 -17 -68 -19 -60Z",h)]}),
};
const HAIR_NAMES = Object.keys(HAIRS) as HairName[];

export const GLASSES = `<path d="M-18.5 -66.5C-12 -68 -6 -67.5 0 -66.5C6 -67.5 12 -68 18.5 -66.5L17.5 -55.5C16.5 -52.5 5 -51.5 3 -55.5C2 -58 -2 -58 -3 -55.5C-5 -51.5 -16.5 -52.5 -17.5 -55.5Z" fill="${PAPER}" stroke="${INK}" stroke-width="2" stroke-linejoin="round"/><path d="M-16 -64.5C-11 -65.5 -7 -65 -3 -64.3C-3 -60 -4 -57 -5.5 -55.8C-8 -54.4 -13.5 -54.6 -15.3 -56.3Z" fill="${RED}"/><path d="M16 -64.5C11 -65.5 7 -65 3 -64.3C3 -60 4 -57 5.5 -55.8C8 -54.4 13.5 -54.6 15.3 -56.3Z" fill="${TURQUOISE}"/>`+line("M-12.8 -58.2q3 -4.3 6 0M6.8 -58.2q3 -4.3 6 0",1.7);

const MOUTHS = {
  laugh: `<path d="M-8.5 -51.5C-4 -50.5 4 -50.5 8.5 -51.5C8.5 -45 5 -42.2 0 -42.2C-5 -42.2 -8.5 -45 -8.5 -51.5Z" fill="${INK}"/><path d="M-6.8 -50.6C-3 -50 3 -50 6.8 -50.6L6.2 -48.4C3 -47.7 -3 -47.7 -6.2 -48.4Z" fill="#fff"/><path d="M-4.2 -44.3C-2 -46.2 2 -46.2 4.2 -44.3C2 -42.9 -2 -42.9 -4.2 -44.3Z" fill="#ff7a66"/>`,
  smile: line("M-6.5 -49.5Q0 -42.5 6.5 -49.5",1.9),
  grin: `<path d="M-7.5 -50.5C-3 -49.5 3 -49.5 7.5 -50.5C7 -45.5 4 -43.8 0 -43.8C-4 -43.8 -7 -45.5 -7.5 -50.5Z" fill="#fff" stroke="${INK}" stroke-width="1.7" stroke-linejoin="round"/>`,
  oh: `<path d="${circle(0,-46.8,4,3.8)}" fill="${INK}"/><path d="${circle(0,-45,2.4,1.7)}" fill="#ff7a66"/>`,
};
export const CHEEKS = `<g fill="#ff5a3a" opacity=".42"><path d="${circle(-12.5, -49.5, 3.6, 2.6)}"/><path d="${circle(12.5, -49.5, 3.6, 2.6)}"/></g>`;

/** An open friendly hand: a palm and four short round fingers. */
export function hand(x: number, y: number, turn: number, size: number, skin: string): Part[] {
  const angle = turn * Math.PI / 180;
  const at = (a: number, b: number) => {
    const [p, q] = [a * size, b * size];
    return `${round(x + p * Math.cos(angle) - q * Math.sin(angle))} ${round(y + p * Math.sin(angle) + q * Math.cos(angle))}`;
  };
  const fingers = [[-3.2, -2, -4.6, -8.5], [0, -3, 0, -10], [3.2, -2, 4.6, -8.5], [3, 2, 8, -2]]
    .map(([a, b, c, d]) => `M${at(a, b)}L${at(c, d)}`).join("");
  return [tube(`${fingers}M${at(-1, 1)}L${at(1, 1)}`, 4.4 * size, skin), shape(circle(x, y, 5.2 * size), skin)];
}

/** The small bucket somebody holds. The one whose kernels are counted is in popcorn.ts. */
export const smallBucket = (x: number, y: number, size: number) =>
  `<g transform="translate(${x} ${y}) scale(${size})">`
  + [[-8,-26],[-2,-29],[5,-28],[10,-24],[-4,-23],[3,-22.5]].map(([a,b],i)=>kernel(a,b,.78,i*50)).join("")
  + drawn([shape("M-13 -21L13 -21L9.5 0L-9.5 0Z",PAPER)],1.3)
  + `<path d="M-9.3 -20.3L-4.3 -20.3L-3.5 -.8L-7.3 -.8ZM.2 -20.3L5 -20.3L3.9 -.8L.3 -.8ZM9 -20.3L12 -20.3L8.8 -.8L7 -.8Z" fill="${RED}"/>`
  + drawn([shape("M-14.5 -23.5L14.5 -23.5L14 -19.5L-14 -19.5Z",PAPER)],1.2)+"</g>";
const drink = (x: number, y: number) =>
  `<g transform="translate(${x} ${y})">`
  + line("M2 -18L5 -29L10 -31",2.4,RED)
  + drawn([shape("M-7 -17L8 -17L6 0L-5 0Z",TURQUOISE)],1.3)
  + drawn([shape("M-8.5 -19.5L9.5 -19.5L9 -16L-8 -16Z",PAPER)],1.2)+"</g>";

export interface Person {
  hair: HairName;
  hairColour: string;
  skin: string;
  cloth: string;
  pattern?: "stripes" | "collar" | "straps";
  patternColour?: string;
  cap?: string;
  mouth: keyof typeof MOUTHS;
  /** What the arms do. "phone" and "card" are the two ways to pay. */
  arms?: "right" | "left" | "both" | "popcorn" | "clap" | "drink" | "phone" | "card";
}

export const NECK = "M-6.5 -44L6.5 -44L7 -35.5C4 -31.5 -4 -31.5 -7 -35.5Z";
export const ears = (skin: string) => [shape(circle(-18.5, -58, 3.8, 4.4), skin), shape(circle(18.5, -58, 3.8, 4.4), skin)];

/** Arms in front of the body, with what they hold. */
function held(arms: Person["arms"], c: string, k: string, L: number): string {
  switch (arms) {
    case "popcorn":
      return smallBucket(0,3,1)
        + drawn([tube("M-24 -16C-24 -7 -19 -5 -12 -7",9.5,c),tube("M24 -16C24 -7 19 -5 12 -7",9.5,c)],L)
        + drawn([shape(circle(-11,-8,4.8),k),shape(circle(11,-8,4.8),k)],L);
    case "clap":
      return drawn([tube("M-23 -14C-22 -4 -14 -8 -5 -19",9.5,c),tube("M23 -14C22 -4 14 -8 5 -19",9.5,c)],L)
        + drawn([tube("M-3 -22L-5 -31M-1 -21L-1 -32",4.6,k),tube("M3 -22L5 -30M1 -21L2 -32",4.6,k),shape(circle(0,-22,5.4),k)],L);
    case "drink":
      return drink(13,1)
        + drawn([tube("M24 -16C26 -6 22 -3 17 -7",9.5,c)],L)
        + drawn([shape(circle(15,-8,5),k)],L);
    case "phone":
      return drawn([tube("M24 -16C27 -4 22 -2 15 -8",9.5,c),tube("M-24 -16C-27 -4 -22 -2 -14 -5",9.5,c)],L)
        + `<g transform="translate(3 -14) rotate(6)">`
        + drawn([shape("M-12 -19C-12 -22 12 -22 12 -19L12 17C12 20 -12 20 -12 17Z",COAL)],1.2)
        + `<path d="M-9.5 -17L9.5 -17L9.5 13.5L-9.5 13.5Z" fill="${PAPER}"/><path d="M-7 -11h5v5h-5zM2 -11h5v5h-5zM-7 -2h5v5h-5zM2 -2h2v2h-2zM5 1h2v2h-2zM1.5 1.5h2v2h-2zM5 -2.5h2v2h-2z" fill="${INK}"/></g>`
        + drawn([shape(circle(16,-7,4.8),k),shape(circle(-11,-5,4.8),k)],L);
    case "card":
      return drawn([tube("M21 -20C31 -17 41 -20 43 -31",9.5,c)],L)
        + `<g transform="translate(44 -47) rotate(-9)">`
        + drawn([shape("M-17 -10C-17 -12 17 -12 17 -10L17 10C17 12 -17 12 -17 10Z",TURQUOISE)],1.3)
        + `<path d="M-17 -6.5L17 -6.5L17 -2L-17 -2Z" fill="${INK}"/><path d="M-13 3h9v4h-9z" fill="${PAPER}"/></g>`
        + drawn([tube("M38 -37L40 -42M43 -36L45 -41M48 -37L49 -40",4.4,k),shape(circle(43,-35,5),k)],L);
    default: return "";
  }
}

export function person(who: Person): string {
  const { skin: k, cloth: c, arms } = who;
  const hair = HAIRS[who.hair](who.hairColour, who.cap ?? TURQUOISE);
  const L = 1.35;
  const body = [shape("M-25 2C-26.5 -18 -23 -32 -9 -35.5C-4 -36.5 4 -36.5 9 -35.5C23 -32 26.5 -18 25 2Z", c)];
  const raised = arms === "both" ? [1, -1] : arms === "right" ? [1] : arms === "left" ? [-1] : [];
  const sleeves = raised.map((q) => tube(`M${19 * q} -26C${29 * q} -34 ${33 * q} -46 ${30 * q} -60`, 10.5, c));
  const hands = raised.flatMap((q) => hand(29 * q, -70, -8 * q, 1.05, k));

  let s = drawn(hair.b, L) + drawn(hands, L) + drawn([...body, ...sleeves], L);
  if (who.pattern === "stripes") s += line("M-24.5 -9Q0 -4 24.5 -9M-23.8 -18Q0 -13 23.8 -18M-20.5 -27Q0 -22 20.5 -27", 3.4, who.patternColour ?? RED, "butt");
  if (who.pattern === "straps") s += `<path d="M-15 2L-15 -16Q0 -12 15 -16L15 2Z" fill="${who.patternColour ?? COAL}"/>` + line("M-14 -15L-13 -34M14 -15L13 -34", 3.6, who.patternColour ?? COAL);
  s += drawn([shape(NECK, k)], L);
  if (who.pattern === "collar") s += drawn([shape("M-9.5 -37L0 -30.5L-7.5 -25Z", PAPER), shape("M9.5 -37L0 -30.5L7.5 -25Z", PAPER)], 1);
  if (who.hair !== "veil") s += drawn(ears(k), L);
  s += drawn([shape(HEAD, k)], L) + CHEEKS;
  s += MOUTHS[hair.m && who.mouth !== "smile" ? "laugh" : who.mouth];
  if (hair.m) s += drawn([shape(hair.m, who.hairColour)], 1.1);
  // The veil is a ring: its inside stays open for the face.
  if (hair.v) s += drawn(hair.v, L).replace(/<path d="M-22/g, '<path fill-rule="evenodd" d="M-22');
  return s + drawn(hair.f, L) + GLASSES + held(arms, c, k, L);
}

const CLOTHES: { cloth: string; pattern?: Person["pattern"]; patternColour?: string }[] = [
  { cloth: PAPER, pattern: "stripes", patternColour: RED },
  { cloth: TURQUOISE },
  { cloth: "#ffffff", pattern: "collar" },
  { cloth: COAL, pattern: "stripes", patternColour: PAPER },
  { cloth: PAPER, pattern: "straps", patternColour: TURQUOISE_DEEP },
  { cloth: "#FFD94D" },
  { cloth: TURQUOISE, pattern: "straps", patternColour: COAL },
  { cloth: COAL },
  { cloth: "#ffffff", pattern: "stripes", patternColour: TURQUOISE },
  { cloth: PAPER },
];
const HAIR_COLOURS = [INK, INK, "#3a1d10", "#5b3216", INK];
const ARMS: Person["arms"][] = ["both", "popcorn", "right", undefined, "both", "clap", "left", "drink", "both", "popcorn", undefined, "right"];

/** So many different people, the same ones for the same seed. */
export function cast(count: number, seed = 7): Person[] {
  const roll = dice(seed);
  return Array.from({ length: count }, (_, i) => {
    const hair = HAIR_NAMES[(i * 4 + Math.floor(i / 11) * 3) % HAIR_NAMES.length];
    return {
      hair,
      hairColour: hair === "gran" ? "#fff" : pick(roll, HAIR_COLOURS),
      skin: pick(roll, SKIN),
      ...CLOTHES[(i * 3 + Math.floor(i / 10)) % CLOTHES.length],
      cap: pick(roll, [TURQUOISE, COAL, PAPER]),
      mouth: pick(roll, ["laugh", "laugh", "laugh", "grin", "laugh", "smile"] as const),
      arms: ARMS[(i * 5 + Math.floor(i / 12)) % 12],
    };
  });
}

/** An armchair of the hall: red is free, turquoise is taken. */
const chair = (a: string, l: string, d: string) =>
  drawn([shape("M-31 -34C-31 -37 -25 -37 -25 -34L-24 -3C-24 1 -31 1 -31 -3ZM31 -34C31 -37 25 -37 25 -34L24 -3C24 1 31 1 31 -3Z",COAL)],1.2)
  + drawn([shape("M-26 -10C-28.5 -36 -28.5 -56 -25 -66C-22 -74.5 22 -74.5 25 -66C28.5 -56 28.5 -36 26 -10Z",a)],1.3)
  + `<path d="M-19.5 -36C-20.5 -48 -20 -58 -18 -63C-16 -67.5 16 -67.5 18 -63C20 -58 20.5 -48 19.5 -36Z" fill="${l}"/>`
  + drawn([shape("M-24.5 -29C-24.5 -33 24.5 -33 24.5 -29L23 -7C22.5 -3 -22.5 -3 -23 -7Z",d)],1.3)
  + line("M-17 -26C-8 -27.5 8 -27.5 17 -26",2.2,a);
export const FREE_SEAT = chair(RED, RED_LIGHT, RED_DEEP);
export const TAKEN_SEAT = chair("#00b3a8", "#19ded2", "#00877f");
