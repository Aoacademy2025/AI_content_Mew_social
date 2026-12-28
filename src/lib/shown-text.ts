/** A line someone can read on the picture, in ms of the timeline it belongs to.
 * `atCut`: it is there from the first frame of its picture. */
export type VisibleText = { text: string; fromMs: number; toMs: number; atCut?: boolean };

/** An opening title may leave this much before its line has been said. */
export const TITLE_TAIL_MS = 1_500;

type TextKey = {
  /** Letters, digits and signs only. */
  key: string;
  /** Offsets in `key` where a word starts or ends. */
  edges: ReadonlySet<number>;
  /** Offsets in `key` that follow a space or a mark in the text. */
  gaps: ReadonlySet<number>;
};
export type ShownPiece = { index: number; from: number; to: number };

/** A text on the picture. `card`: which card it stands on, for a card that copies the script. */
export type PictureText = { text: string; card?: number };
/** What is said before and after a caption, as one key each. */
export type SaidAround = { before: string; after: string };

const MARK = /[\u0e31\u0e34-\u0e3a\u0e47-\u0e4e\u0300-\u036f]/u;
const DIGIT = /[0-9]/u;
const LATIN = /[a-z0-9]/u;
const segmenter = typeof Intl !== "undefined" && "Segmenter" in Intl
  ? new Intl.Segmenter("th", { granularity: "word" }) : null;

const cache = new Map<string, TextKey>();

function clean(text: string): string {
  return text.normalize("NFC").toLowerCase()
    .replace(/เเ/gu, "แ").replace(/\u0e4d([\u0e48-\u0e4b]?)\u0e32/gu, "$1\u0e33")
    .replace(/[๐-๙]/gu, n => String(n.charCodeAt(0) - 0x0e50))
    .replace(/เปอร์เซ็นต์|percent(?![a-z])/gu, "%")
    .replace(/(\d),(?=\d{3}(?!\d))/gu, "$1")
    .replace(/[−–—]/gu, "-");
}

/** Two spellings of the same line get the same key. Digits keep their point, their sign
 * and a break from the next number, so 1.5, 15 and "1 5" stay three different things. */
export function textKey(text: string): TextKey {
  const known = cache.get(text);
  if (known) return known;
  const source = clean(text);
  const words = new Set<number>([0, source.length]);
  if (segmenter) for (const part of segmenter.segment(source)) words.add(part.index);
  let key = "";
  const edges = new Set<number>([0]);
  const gaps = new Set<number>([0]);
  let open = false;
  for (let i = 0; i < source.length; i++) {
    if (words.has(i)) edges.add(key.length);
    const char = source[i];
    const before = source[i - 1] ?? "";
    const inNumber = DIGIT.test(source[i + 1] ?? "")
      && (char === "." ? DIGIT.test(before) : char === "-" && !/[\p{L}\p{M}\p{N}]/u.test(before));
    if (!/[\p{L}\p{M}\p{N}%฿$+#]/u.test(char) && !inNumber || char === "ๆ") {
      open = true;
      continue;
    }
    if (open) {
      if (DIGIT.test(char) && DIGIT.test(key.at(-1) ?? "")) key += "|";
      gaps.add(key.length);
      edges.add(key.length);
      open = false;
    }
    key += char;
  }
  edges.add(key.length);
  gaps.add(key.length);
  const value = { key, edges, gaps };
  if (cache.size > 800) cache.clear();
  cache.set(text, value);
  return value;
}

/** Whether `key` can be cut at `at` without splitting a word, a number or a Thai vowel. */
function cleanCut({ key, edges, gaps }: TextKey, at: number, taken: number): boolean {
  if (at <= 0 || at >= key.length || gaps.has(at)) return true;
  const before = key[at - 1], after = key[at];
  if (MARK.test(after) || /[เแโใไ]/u.test(before)) return false;
  if (LATIN.test(before) && LATIN.test(after) || (before === "." || after === ".")) return false;
  // Captions are cut by speech, so a longer piece need not end on a dictionary word.
  return edges.has(at) || taken >= 5;
}

// Next to these the rest of a line means something else: "ไม่ฟรี" and "ฟรี", "สี่ร้อย" and "ร้อย", "ดีไหม" and "ดี".
const DENIES = "ไม่|มิ|ไร้|ห้าม|อย่า|งด|เลิก|หยุด|เลี่ยง|เกือบ|แทบ|ถ้า|หาก|ก่อน|ต้อง|ได้|ควร|เคย|ยัง|เพิ่ง|จะ|ลอง|ใช่|not|no|non|never|without|stop|avoid|if|almost|dont|doesnt|didnt|isnt|arent|wasnt|cant|cannot|wont";
const ASKS = "ไม่|ไหม|มั้ย|(?:หรือ|รึ)(?:ไม่|ยัง|เปล่า)|ยาก|น้อย|เท่า|กว่า|not|free|less";
const COUNTED = "[0-9]|ศูนย์|หนึ่ง|เอ็ด|สอง|สาม|สี่|ห้า(?!ม|ง)|หก|เจ็ด|แปด|เก้า|สิบ|ร้อย|พัน|หมื่น|แสน|ล้าน|ครึ่ง|%";
const TURNS_BEFORE = new RegExp(`(?:${DENIES}|[-+]|${COUNTED})$`, "u");
const TURNS_AFTER = new RegExp(`^(?:${ASKS}|${COUNTED})`, "u");
const DENIED = new RegExp(`(?:${DENIES})$`, "u"), ASKED = new RegExp(`^(?:${ASKS})`, "u");
const bare = (key: string) => key.replaceAll("|", "");

/** Whether a phrase of a caption still means the same without what is said right before and after it. */
export const phraseStands = (before: string, after: string) => !DENIED.test(before) && !ASKED.test(after);

/** Whether the words of `said` from `from` to `to`, found in `line` at `hit`, say there what the caption says. */
function sameMeaning(said: TextKey, from: number, to: number, line: TextKey, hit: number, card: number | undefined, around: SaidAround | undefined): boolean {
  if (!around) return true;
  const end = hit + to - from;
  const before = bare(line.key.slice(0, hit)), after = bare(line.key.slice(end));
  if (!before && !after) return true;
  // The voice says the rest of the line right before and after: this is the line it was cut from.
  if ((around.before + bare(said.key.slice(0, from))).endsWith(before) && (bare(said.key.slice(to)) + around.after).startsWith(after)) return true;
  // A card repeats the script, so a caption that fits it no longer has been corrected.
  return card === undefined && !TURNS_BEFORE.test(before) && !TURNS_AFTER.test(after);
}

/** Whether one text on the picture shows the words of a caption's key from `from` to `to`. */
export function textShows(caption: string, from: number, to: number, { text, card }: PictureText, around?: SaidAround): boolean {
  const said = textKey(caption), line = textKey(text), words = said.key.slice(from, to);
  for (let hit = words ? line.key.indexOf(words) : -1; hit >= 0; hit = line.key.indexOf(words, hit + 1)) {
    if (cleanCut(line, hit, words.length) && cleanCut(line, hit + words.length, words.length)
      && sameMeaning(said, from, to, line, hit, card, around)) return true;
  }
  return false;
}

// A joining word a card may leave out. Never a number, a denial, a condition or a name.
const JOINERS = ["แล้วก็", "แล้ว", "และ", "ส่วน", "คือ", "ว่า", "ก็"];
const ENDINGS = /^(?:นะ)?(?:คะ|ค่ะ|ครับ|จ้า|จ้ะ)?$/u;
const LEAST_SHOWN = .6;

/**
 * How `caption` can be read off `texts`, in order: each piece names the text it stands in
 * and its place in the caption's key. Null = some of its words are not on the picture.
 * With `around` the texts must also mean the same: a corrected caption is not on an old card.
 */
export function shownPieces(caption: string, texts: readonly (string | PictureText)[], around?: SaidAround): ShownPiece[] | null {
  const said = textKey(caption);
  const { key } = said;
  if (!/[\p{L}\p{N}]/u.test(key)) return null;
  const lines = texts.map(line => typeof line === "string" ? { text: line, card: undefined } : line);
  const shown = lines.map(line => textKey(line.text));
  const means = (i: number, hit: number, from: number, to: number) => sameMeaning(said, from, to, shown[i], hit, lines[i].card, around);

  const read = (start: number, next: number, joined: boolean): ShownPiece[] | null => {
    const at = key[start] === "|" ? start + 1 : start;
    const rest = key.slice(at);
    if (!rest) return [];
    for (let i = next; i < shown.length; i++) {
      const text = shown[i];
      if (!text.key) continue;
      const piece = (length: number): ShownPiece => ({ index: i, from: at, to: at + length });
      // The end of the caption is a part of this text.
      for (let hit = at === 0 ? text.key.indexOf(rest) : text.key.startsWith(rest) ? 0 : -1; hit >= 0;
        hit = at === 0 ? text.key.indexOf(rest, hit + 1) : -1) {
        if (cleanCut(text, hit, rest.length) && cleanCut(text, hit + rest.length, rest.length)
          && means(i, hit, at, key.length)) return [piece(rest.length)];
      }
      if (rest.startsWith(text.key)) {
        const more = read(at + text.key.length, i + 1, joined);
        if (more) return [piece(text.key.length), ...more];
      }
      if (at === 0) {
        // The caption starts in the middle of this text and goes on in the next one.
        for (let length = Math.min(rest.length, text.key.length) - 1; length > 1; length--) {
          if (!text.key.endsWith(rest.slice(0, length)) || !cleanCut(text, text.key.length - length, length)
            || !means(i, text.key.length - length, 0, length)) continue;
          const more = read(length, i + 1, joined);
          if (more) return [piece(length), ...more];
        }
      }
    }
    if (at > 0 && said.edges.has(at) && ENDINGS.test(rest)) return [];
    if (!joined && said.gaps.has(at)) {
      for (const joiner of JOINERS) {
        if (!rest.startsWith(joiner) || rest.length === joiner.length) continue;
        const more = read(at + joiner.length, next, true);
        if (more?.length) return more;
      }
    }
    return null;
  };

  const pieces = read(0, 0, false);
  if (!pieces?.length) return null;
  // A line of the same card between two pieces has been taken out of the caption.
  if (around && pieces.some(({ index }, i) => i > 0 && lines[index].card !== undefined && lines[index].card === lines[pieces[i - 1].index].card
    && lines.slice(pieces[i - 1].index + 1, index).some(line => line.card === lines[index].card))) return null;
  const covered = pieces.reduce((sum, piece) => sum + piece.to - piece.from, 0);
  return covered >= key.length * LEAST_SHOWN ? pieces : null;
}
