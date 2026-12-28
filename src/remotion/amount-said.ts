/** How long a text takes to say, in letters. A digit is a word of its own. */
const spoken = (text: string) => Array.from(text).reduce((sum, letter) => sum + (/[0-9๐-๙]/u.test(letter) ? 3 : /[\p{L}\p{M}%฿$]/u.test(letter) ? 1 : 0), 0);
/** The slowest a voice reads a letter. A longer gap after the text is a pause. */
const LETTER_SECONDS = 0.095;
/** So soon after its phrase starts an amount comes in with it. */
const NO_WAIT = 0.5;

/** How bright an amount stands on a page before it is said. */
export const AMOUNT_SOFT = 0.42;

/**
 * The second an amount inside a phrase is said. Only the phrases have a time of their own, so its place
 * between the start of its phrase and the start of the next one is told by what is said before it.
 */
export function amountSaid(text: string, index: number, from: number, next: number): number {
  const before = spoken(text.slice(0, index)), all = spoken(text);
  const wait = all ? Math.min(Math.max(0, next - from), all * LETTER_SECONDS) * before / all : 0;
  return wait < NO_WAIT ? from : from + wait;
}
