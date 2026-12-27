// How wide a title line is before it is painted, so it can be sized to fill the frame.
// The web preview, the overlay render and the server all have to reach the same size.
import type { HeadlineHookFontFamily } from "./headline-hook";

const FONT_WIDTH: Record<HeadlineHookFontFamily, number> = {
  Kanit: 1, Prompt: 1.04, Sarabun: 1.03, Chonburi: 1.21, Fahkwang: 1.13, Pridi: 0.93,
  "IBM Plex Sans Thai": 1.01, K2D: 1.03, Mitr: 1, "Noto Sans Thai": 1,
};
const ZERO = /[\p{Mn}\u200B\u2060]/u;
const NARROW = /[\sเะโใไ.,:;!'()|Iijl]/u;
const SLIM = /[าำๅรว\-frt]/u;
const WIDE = /[ฌญณฒ๗MWmw%@]/u;
const CAPITAL = /[A-Z]/u;

/** Width of one line in em. Slightly generous: a title may be a little small, never cut. */
export function titleLineEm(text: string, font: HeadlineHookFontFamily): number {
  let em = 0;
  for (const char of text.normalize("NFC")) {
    if (ZERO.test(char)) continue;
    em += 0.01 + (NARROW.test(char) ? 0.36 : SLIM.test(char) ? 0.52 : WIDE.test(char) ? 0.97 : CAPITAL.test(char) ? 0.71 : 0.66);
  }
  return em * FONT_WIDTH[font];
}
