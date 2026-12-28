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

/**
 * A render config as it may come from outside: a request, a chat tool, a saved project or a
 * queued job. `burn` and `cardNeighbours` belong to the server, which adds its own later; a
 * sent one would make the renderer open any address it names. The fields that only describe
 * the picture are rebuilt from plain texts and times. Everything else is left as it is.
 */
export function clientRenderConfig<T>(config: T): T {
  if (!isRecord(config)) return config;
  const { burn: _burn, cardNeighbours: _neighbours, look, ...rest } = config;
  void _burn;
  void _neighbours;
  const out: Record<string, unknown> = { ...rest, ...lookField(look) };
  if (Object.hasOwn(out, "captionTrack")) out.captionTrack = captionTrack(out.captionTrack);
  // `null` and a missing list mean different things to the number cards.
  if (Array.isArray(out.motionCards)) out.motionCards = motionCards(out.motionCards);
  else delete out.motionCards;
  if (Object.hasOwn(out, "presenterTurns")) out.presenterTurns = turns(out.presenterTurns);
  return out as T;
}
