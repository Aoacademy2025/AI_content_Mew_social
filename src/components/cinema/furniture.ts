/** The three plans as something to sit on (a stool, a cinema seat, a sofa) and the two ways to pay. */
import { COAL, INK, PAPER, RED, RED_DEEP, RED_LIGHT, TURQUOISE, dice, drawn, line, roundedBox, shape } from "./ink";

export interface Drawing { svg: string; box: string }

export const STOOL: Drawing = {
  box: "-6 -6 292 216",
  svg: drawn([shape("M58 42L88 42L80 178L58 178ZM192 42L222 42L222 178L200 178Z","#e2d3bf")],3)
  + `<path d="M86 96L194 96L194 112L85 112Z" fill="#e2d3bf" stroke="${INK}" stroke-width="5"/>`
  + drawn([shape("M30 40L70 40L52 200C50 206 24 206 22 200ZM210 40L250 40L258 200C256 206 230 206 228 200Z","#fff")],3)
  + drawn([shape("M32 118L248 118L250 138L30 138Z","#fff")],3)
  + drawn([shape("M22 14C24 4 36 2 48 2L232 2C244 2 256 4 258 14L264 44C265 54 256 56 246 56L34 56C24 56 15 54 16 44Z","#fff")],3.2)
  + `<path d="M118 16L162 16C168 16 170 26 164 27L116 27C110 26 112 16 118 16Z" fill="#cdbba4" stroke="${INK}" stroke-width="4"/>`
  + line("M34 44C80 47 200 47 246 44",3.5,"#d9c9b4"),
};
export const SEAT: Drawing = {
  box: "-10 -8 500 456",
  svg: drawn([shape("M62 418L418 418L414 446L394 446L390 430L90 430L86 446L66 446Z",COAL)],3)
  + drawn([shape("M-2 214C-2 196 60 196 60 214L58 404C58 422 2 422 2 404ZM482 214C482 196 420 196 420 214L422 404C422 422 478 422 478 404Z",COAL)],3)
  + drawn([shape("M40 330C22 240 20 130 34 66C46 12 90 2 240 2C390 2 434 12 446 66C460 130 458 240 440 330Z",RED)],3.4)
  + `<path d="M70 306C56 230 56 134 66 82C74 44 108 34 240 34C372 34 406 44 414 82C424 134 424 230 410 306Z" fill="${RED_LIGHT}"/>`
  + line("M54 92C60 48 92 22 150 18M52 118L51 134",5,"#ff9c85")
  + drawn([shape("M42 322C42 306 60 302 240 302C420 302 438 306 438 322L430 402C428 416 416 420 240 420C64 420 52 416 50 402Z",RED_DEEP)],3.4)
  + line("M66 318C120 312 360 312 414 318",4.5,RED)
  + drawn([shape("M-8 206C-8 194 46 194 46 206C46 220 -8 220 -8 206ZM488 206C488 194 434 194 434 206C434 220 488 220 488 206Z","#4a4743")],3),
};
export const SOFA: Drawing = {
  box: "-12 -8 544 456",
  svg: drawn([shape("M66 420L104 420L98 446L74 446ZM416 420L454 420L446 446L422 446Z","#8a5a2b")],3)
  + drawn([shape("M50 340C34 260 32 150 42 88C50 40 84 26 150 26C200 26 236 34 260 48C284 34 320 26 370 26C436 26 470 40 478 88C488 150 486 260 470 340Z",COAL)],3.4)
  + `<path d="M82 310C70 240 70 156 78 104C84 70 108 60 154 60C204 60 236 66 260 82C284 66 316 60 366 60C412 60 436 70 442 104C450 156 450 240 438 310Z" fill="#3b3936"/>`
  + line("M62 112C66 72 92 50 140 46M60 138L59 152",5,"#6d6963")
  + drawn([shape("M50 334C50 312 60 308 258 308C262 308 460 308 470 334L470 420L50 420Z","#1d1c1b")],3.4)
  + line("M68 326C130 318 390 318 452 326",4.5,"#55514c")
  + drawn([shape("M-6 232C-8 192 14 180 30 187C54 196 60 222 58 248L58 408C58 424 48 428 28 428C6 428 0 424 0 408ZM526 232C528 192 506 180 490 187C466 196 460 222 462 248L462 408C462 424 472 428 492 428C514 428 520 424 520 408Z",COAL)],3.4)
  + line("M10 244C9 214 20 201 32 205C43 209 46 226 44 244M510 244C511 214 500 201 488 205C477 209 474 226 476 244",4,"#8d8880"),
};

/** A pattern that looks like a QR code and is none: nothing can be scanned from a drawing. */
function qrPattern(): string {
  const roll = dice(41);
  const cells = 13;
  const size = 4;
  const corner = (a: number, b: number) => (a < 4 && b < 4) || (a > cells - 5 && b < 4) || (a < 4 && b > cells - 5);
  let d = "";
  for (let i = 0; i < cells; i += 1) {
    for (let j = 0; j < cells; j += 1) {
      if (!corner(i, j) && roll() < .5) d += `M${i * size} ${j * size}h${size}v${size}h${-size}Z`;
    }
  }
  const eye = (x: number, y: number) =>
    `<path d="${roundedBox(x,y,14,14,3)}" fill="${INK}"/><path d="${roundedBox(x+2.6,y+2.6,8.8,8.8,1.6)}" fill="#fff"/><path d="${roundedBox(x+4.6,y+4.6,4.8,4.8,1)}" fill="${RED}"/>`;
  return `<path d="${d}" fill="${INK}"/>${eye(-1, -1)}${eye(39, -1)}${eye(-1, 39)}`;
}

export const PAY_PHONE: Drawing = {
  box: "-8 -4 92 140",
  svg: `<g transform="rotate(-6 40 66)"><path d="${roundedBox(-1,7,72,124,11)}" fill="${TURQUOISE}"/>`
  + drawn([shape(roundedBox(4,2,72,124,11),INK)],1)
  + `<path d="${roundedBox(9,8,62,112,6)}" fill="${TURQUOISE}"/><path d="${roundedBox(9,8,62,24,6)}" fill="${RED}"/><path d="M34 14h12" stroke="${INK}" stroke-width="4" stroke-linecap="round"/>`
  + drawn([shape(roundedBox(5,34,70,70,5),"#fff")],2)
  + `<g transform="translate(14 43)">${qrPattern()}</g><path d="M26 112h28" stroke="${INK}" stroke-width="4.5" stroke-linecap="round"/></g>`,
};
export const PAY_CARD: Drawing = {
  box: "-10 -14 152 116",
  svg: `<g transform="rotate(7 66 44)"><path d="${roundedBox(-5,7,132,84,11)}" fill="${TURQUOISE}"/>`
  + drawn([shape(roundedBox(0,0,132,84,11),RED)],3)
  + `<path d="M10 9C40 4 92 4 122 9" fill="none" stroke="${RED_LIGHT}" stroke-width="4" stroke-linecap="round"/>`
  + drawn([shape(roundedBox(14,24,26,20,4),PAPER)],2)
  + line("M14 34H24M30 34H40M24 25V43M30 25V43",2)
  + `<path d="M52 27C57 31 57 37 52 41M60 23C67 29 67 39 60 45" fill="none" stroke="${INK}" stroke-width="3.5" stroke-linecap="round"/>`
  + line("M16 58H34M44 58H62M72 58H90M100 58H116",5,PAPER)
  + line("M16 71H52",4.5,INK)+"</g>",
};
