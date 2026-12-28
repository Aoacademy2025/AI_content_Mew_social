import { lookField } from "@/lib/look";

const MAX_CAPTIONS = 10_000;
const MAX_CARDS = 1_000;
const MAX_CARD_TEXTS = 60;
const MAX_TEXT = 2_000;
/** A day. Anything longer is no time in a clip. */
const MAX_MS = 86_400_000;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);
const ms = (value: unknown): value is number => typeof value === "number" && value >= 0 && value <= MAX_MS;
const texts = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((text): text is string => typeof text === "string" && text.length <= MAX_TEXT).slice(0, MAX_CARD_TEXTS) : [];

function turns(value: unknown) {
  return !Array.isArray(value) ? [] : value.slice(0, MAX_CARDS).flatMap((turn: unknown) =>
    isRecord(turn) && ms(turn.startMs) && ms(turn.endMs) ? [{ startMs: turn.startMs, endMs: turn.endMs }] : []);
}

function captionTrack(value: unknown) {
  return !Array.isArray(value) ? [] : value.slice(0, MAX_CAPTIONS).flatMap((item: unknown) =>
    isRecord(item) && typeof item.text === "string" && item.text.length <= MAX_TEXT && ms(item.startMs) && ms(item.endMs)
      ? [{ text: item.text, startMs: item.startMs, endMs: item.endMs }] : []);
}

function motionCards(value: unknown) {
  return !Array.isArray(value) ? [] : value.slice(0, MAX_CARDS).flatMap((card: unknown) => {
    if (!isRecord(card) || !ms(card.startMs) || !ms(card.endMs)) return [];
    return [{
      startMs: card.startMs,
      endMs: card.endMs,
      texts: (Array.isArray(card.texts) ? card.texts : []).slice(0, MAX_CARD_TEXTS).flatMap((line: unknown) =>
        isRecord(line) && typeof line.text === "string" && line.text.length <= MAX_TEXT && ms(line.fromMs) && ms(line.toMs)
          ? [{ text: line.text, fromMs: line.fromMs, toMs: line.toMs, ...(line.atCut === true ? { atCut: true } : {}) }] : []),
      ...(Array.isArray(card.said) ? { said: texts(card.said) } : {}),
      ...(typeof card.captionTop === "number" && card.captionTop >= 0 && card.captionTop <= 100 ? { captionTop: card.captionTop } : {}),
      ...(ms(card.goneMs) ? { goneMs: card.goneMs } : {}),
      ...(typeof card.drawnTo === "number" && card.drawnTo >= 0 && card.drawnTo <= 100 ? { drawnTo: card.drawnTo } : {}),
    }];
  });
}

const COLOUR_KEY = /(?:colou?rs?|^accent|^paperInk)$/i;
const PLAIN_COLOUR = /^\s*(?:#(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})|(?:rgb|hsl)a?\([\d\s.,%/+-]+(?:deg[\d\s.,%/+-]+)?\)|[a-z]*)\s*$/i;

/** No part of a config lies deeper. What does is dropped: it would only use up the call stack. */
const MOST_LEVELS = 60;

/**
 * The same config without any colour that is more than a colour. A renderer puts them into CSS,
 * where `url(…)` would open an address. A part with nothing to drop is returned as it is.
 */
export function plainColours<T>(value: T, inColour = false, level = 0): T {
  if (level > MOST_LEVELS && value && typeof value === "object") return (Array.isArray(value) ? [] : {}) as T;
  if (Array.isArray(value)) {
    const kept = value.filter((item) => !(inColour && typeof item === "string" && !isPlainColour(item)));
    const out = kept.map((item) => plainColours(item, inColour, level + 1));
    return out.length === value.length && out.every((item, at) => item === value[at]) ? value : out as T;
  }
  if (!isRecord(value)) return value;
  let out: Record<string, unknown> | null = null;
  for (const [key, item] of Object.entries(value)) {
    // Its keys and words are the customer's own text.
    if (key === "thaiWordBreaks") continue;
    const colour = inColour || COLOUR_KEY.test(key);
    if (colour && typeof item === "string" && !isPlainColour(item)) {
      out ??= { ...value };
      delete out[key];
      continue;
    }
    const clean = plainColours(item, colour, level + 1);
    if (clean !== item) (out ??= { ...value })[key] = clean;
  }
  return (out ?? value) as T;
}

const isPlainColour = (value: string): boolean => value.length <= 100 && PLAIN_COLOUR.test(value);

/** Above a 30-minute clip with one word a caption. Only a broken or hostile request gets there. */
const MOST = { bgVideos: 5_000, keywordPopups: 8_000, storyOverlays: 5_000 };
const MOST_BREAK_WORDS = 20_000;
const MOST_WORDS_IN_A_CAPTION = 2_000;
/** A saved caption has at most 4,000 letters. */
const MOST_LETTERS_IN_A_CAPTION = 5_000;
/** Of all captions together. Half an hour of speech is about 30,000 letters. */
const MOST_LETTERS = 100_000;
/** Of all lists of words together; a word counts as one letter more, so empty ones have an end too. */
const MOST_LETTERS_IN_WORDS = 400_000;

/** Of all cards together: every caption is held against every text on them. Half an hour of cards has about 5,000. */
const MOST_CARD_TEXTS = 10_000;
const MOST_CARD_WORDS_SAID = 20_000;
/** How often a caption and a text of a card stand on the picture together. Half an hour with one word a caption and eight texts a card has about 64,000. */
const MOST_CAPTIONS_ON_CARDS = 200_000;

function tooManyTogether(captions: unknown, cards: unknown, fps: number): boolean {
  if (!Array.isArray(captions) || !Array.isArray(cards)) return false;
  const from: number[] = [], to: number[] = [];
  for (const card of cards.slice(0, MAX_CARDS)) {
    if (!isRecord(card) || !Array.isArray(card.texts)) continue;
    for (const line of card.texts.slice(0, MAX_CARD_TEXTS)) {
      if (!isRecord(line) || !ms(line.fromMs) || !ms(line.toMs) || line.toMs <= line.fromMs) continue;
      from.push(line.fromMs);
      to.push(line.toMs);
    }
  }
  const up = (a: number, b: number) => a - b;
  from.sort(up);
  to.sort(up);
  /** How many of the sorted times lie before `time`. */
  const before = (times: number[], time: number) => {
    let low = 0, high = times.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (times[middle] < time) low = middle + 1; else high = middle;
    }
    return low;
  };
  let together = 0;
  for (const caption of captions) {
    if (!isRecord(caption) || typeof caption.start !== "number" || typeof caption.end !== "number") continue;
    together += Math.max(0, before(from, caption.end / fps * 1000) - before(to, caption.start / fps * 1000));
    if (together > MOST_CAPTIONS_ON_CARDS) return true;
  }
  return false;
}

function tooManyCardTexts(cards: unknown): boolean {
  if (!Array.isArray(cards)) return false;
  let shown = 0, said = 0;
  for (const card of cards.slice(0, MAX_CARDS)) {
    if (!isRecord(card)) continue;
    if (Array.isArray(card.texts)) shown += Math.min(card.texts.length, MAX_CARD_TEXTS);
    if (Array.isArray(card.said)) said += Math.min(card.said.length, MAX_CARD_TEXTS);
  }
  return shown > MOST_CARD_TEXTS || said > MOST_CARD_WORDS_SAID;
}

const lettersOf = (value: unknown): number => typeof value === "string" ? value.length : 0;

function tooMuchText(captions: unknown[]): boolean {
  let letters = 0, inWords = 0;
  for (const caption of captions) {
    if (!isRecord(caption)) continue;
    const own = lettersOf(caption.text);
    if (own > MOST_LETTERS_IN_A_CAPTION) return true;
    letters += own;
    if (Array.isArray(caption.words)) {
      if (caption.words.length > MOST_WORDS_IN_A_CAPTION) return true;
      for (const word of caption.words) inWords += 1 + (isRecord(word) ? lettersOf(word.word) : lettersOf(word));
    }
    if (letters > MOST_LETTERS || inWords > MOST_LETTERS_IN_WORDS) return true;
  }
  return false;
}

/** The first list of a sent config that no real clip can fill, or null. The request is refused, never cut. */
export function oversizedRenderList(config: unknown): string | null {
  if (!isRecord(config)) return null;
  for (const [name, most] of Object.entries(MOST)) {
    const list = config[name];
    if (Array.isArray(list) && (list.length > most || tooMuchText(list))) return name;
  }
  if (tooManyCardTexts(config.motionCards) || tooManyTogether(config.keywordPopups, config.motionCards, typeof config.fps === "number" && config.fps > 0 ? config.fps : 30)) return "motionCards";
  const breaks = config.thaiWordBreaks;
  if (isRecord(breaks) && Object.values(breaks).some((list) => Array.isArray(list)
    && (list.length > MOST_BREAK_WORDS || list.some((word) => typeof word === "string" && word.length > 200)))) return "thaiWordBreaks";
  return null;
}

/**
 * A render config as it may come from outside: a request, a chat tool, a saved project or a
 * queued job. `burn`, `cardNeighbours` and `cardDip` belong to the server, which adds its own later; a
 * sent one would make the renderer open any address it names. The fields that only describe
 * the picture are rebuilt from plain texts and times, and a colour is a plain colour or it is
 * dropped. Everything else is left as it is.
 */
export function clientRenderConfig<T>(config: T): T {
  if (!isRecord(config)) return config;
  const { burn: _burn, cardNeighbours: _neighbours, cardDip: _dip, look, ...rest } = config;
  void _burn;
  void _neighbours;
  void _dip;
  const out: Record<string, unknown> = { ...rest, ...lookField(look) };
  if (Object.hasOwn(out, "captionTrack")) out.captionTrack = captionTrack(out.captionTrack);
  // `null` and a missing list mean different things to the number cards.
  if (Array.isArray(out.motionCards)) out.motionCards = motionCards(out.motionCards);
  else delete out.motionCards;
  if (Object.hasOwn(out, "presenterTurns")) out.presenterTurns = turns(out.presenterTurns);
  return plainColours(out) as T;
}
