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
/** One picture, also when it is made of several: a family, a skin tone, a flag, a number in a box. */
const EMOJI = /(?:\p{Emoji_Presentation}|\p{Extended_Pictographic}\uFE0F)[\uFE0F\u{1F3FB}-\u{1F3FF}]*(?:\u200D\p{Extended_Pictographic}[\uFE0F\u{1F3FB}-\u{1F3FF}]*)*|[0-9#*]\uFE0F?\u20E3/gu;
const EMOJI_EM = 1.4;
/** Letters as wide as they are high. None of the title fonts has them, so the font does not count. */
const SQUARE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\u3000-\u303F\u30FC\uFF01-\uFF60]/gu;
const SQUARE_EM = 1.02;
/** Chinese and Japanese have no spaces: a line can end between any two of their letters. */
export const HAS_NO_SPACES = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;

const FROM_RIGHT = /[\p{Script=Arabic}\p{Script=Hebrew}]/u;
/** For Arabic and Hebrew, so that the "!" stands at the end of the line. */
export const textDir = (text: string | undefined): "rtl" | undefined => (FROM_RIGHT.test(text ?? "") ? "rtl" : undefined);

/** Width of one line in em. Slightly generous: a title may be a little small, never cut. */
export function titleLineEm(text: string, font: HeadlineHookFontFamily): number {
  let em = 0;
  let square = 0;
  const letters = text.normalize("NFC").replace(EMOJI, () => { square += EMOJI_EM; return ""; })
    .replace(SQUARE, () => { square += SQUARE_EM; return ""; });
  for (const char of letters) {
    if (ZERO.test(char)) continue;
    em += 0.01 + (NARROW.test(char) ? 0.36 : SLIM.test(char) ? 0.52 : WIDE.test(char) ? 0.97 : CAPITAL.test(char) ? 0.71 : 0.66);
  }
  return em * FONT_WIDTH[font] + square;
}

/** The widest piece without a natural place to end a line: a long English word, a web address, a row of emoji. */
export function widestWordEm(text: string, font: HeadlineHookFontFamily): number {
  const words = text.match(/[^\s\u200B\p{Script=Thai}\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]+/gu) ?? [];
  return Math.max(0, ...words.map((word) => titleLineEm(word, font)));
}

/** About how many lines a text takes that wraps by itself. Rather one too many. */
export function wrappedLines(text: string, font: HeadlineHookFontFamily, sizePx: number, widthPx: number): number {
  return text.split("\n").reduce((sum, line) => sum + Math.max(1, Math.ceil(titleLineEm(line, font) * sizePx / (widthPx * 0.9))), 0);
}

/** The second line is set in a lighter weight than the bold one the widths above are for. */
const LIGHT_WEIGHT = 0.9;
/** Under a badge a short line stays this much narrower: at the same width the two compete. */
const UNDER_PILL_SHARE = 0.8;
/** Smaller than this is hard to read on a phone. */
const UNDER_PILL_MIN_PX = 84;

/**
 * The size of the line under a badge. `fitPx` is the largest that fits the frame. A line too long
 * to stay inside the badge at a readable size keeps it.
 */
export function underPillPx(
  line: string, font: HeadlineHookFontFamily, pillWidthPx: number, fitPx: number,
): number {
  const px = pillWidthPx * UNDER_PILL_SHARE / (titleLineEm(line, font) * LIGHT_WEIGHT);
  return px >= UNDER_PILL_MIN_PX ? Math.min(fitPx, px) : fitPx;
}
