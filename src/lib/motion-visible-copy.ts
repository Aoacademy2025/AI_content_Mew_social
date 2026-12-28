import {
  motionTemplateEntry, normalizeMotionBrandCi, normalizeMotionSceneProps, normalizeMotionTemplateConfig,
  parseMotionTemplateIdFromUri, type MotionTemplateConfig, type MotionTemplateId,
} from "./motion-broll-catalog";
import { brollCutAfter } from "./broll-window-style";
import { CURRENT_LOOK, isCurrentLook } from "./look";
import { HELD_STEP_MS, noteStart, readNumberScene, resultStart, savingLinesFrom, savingLineTimes } from "./motion-number-scene";
import { shownPieces, type VisibleText } from "./shown-text";
import { motionClock } from "../remotion/motion-reveal";
import { motionAction, motionSubject } from "../remotion/MotionAction";
import { clipArtSubject } from "../remotion/clip-art-subject";
import { hookPages } from "../remotion/study-doodle";
import { headingAfterMs, headlineHoldMs } from "../remotion/number-scene-picture";

type Layout = {
  /** Lines below the title that stay in view together. */
  rows: number;
  /** More lines than `rows` turn into pages: only the title stays, or nothing at all. */
  pages?: "title" | "none";
  sides?: true;
  badge?: true;
  /** A longer line than this is drawn too small to stand in for a caption. */
  chars?: number;
};

const PAGED: Layout = { rows: 3, pages: "title", sides: true, badge: true };
/** What the drawn cards are sure to keep on screen. A layout that is not listed drops or
 * replaces texts, so nothing is promised for it and the captions stay. */
const LAYOUTS: Partial<Record<MotionTemplateId, Layout>> = {
  "doodle.hook-character": PAGED,
  "doodle.step-checklist": PAGED,
  "doodle.three-cards-progression": PAGED,
  "doodle.flow-diagram": PAGED,
  "doodle.before-after-split": { rows: 2, sides: true },
  "cue.step-checklist": { rows: 3, pages: "title" },
  "cue.before-after-split": { rows: 2 },
  "cue.chart-vs-reality": { rows: 2, badge: true },
  "cue.price-slash-cta": { rows: 2 },
  "hyperframe.kinetic-stat": { rows: 3, pages: "title", badge: true },
  "hyperframe.flow-diagram": { rows: 2 },
  "paper.headline-highlighter": { rows: 3 },
  "paper.evidence-dossier": { rows: 2, pages: "none" },
  "paper.quote-stamp": { rows: 2 },
  "paper.chronicle-timeline": { rows: 3 },
  "chat.dm-conversation": { rows: 4, pages: "none" },
  "chat.notification-stack": { rows: 4, pages: "none" },
  "chat.viral-comment-reply": { rows: 3, chars: 50 },
  "bento.glass-metrics": PAGED,
  "bento.feature-matrix": PAGED,
  "bento.pricing-verdict": { rows: 2, sides: true },
  "bento.era-versus-card": { rows: 3 },
};
/** Templates built around one amount. */
const NUMBER_CARDS = new Set<MotionTemplateId>(["cue.chart-vs-reality", "hyperframe.kinetic-stat", "bento.glass-metrics"]);
/** Templates with a picture of their own for a card the customer picked. */
const PICKED = new Set<MotionTemplateId>([
  "chat.notification-stack", "chat.dm-conversation", "paper.headline-highlighter", "paper.evidence-dossier",
  "paper.quote-stamp", "doodle.hook-character", "doodle.before-after-split", "cue.step-checklist",
]);
/** A guide or a scene ends above this height. A drawing of the thing or the action itself reaches lower. */
const SCENE_DRAWN_TO = 53;
/** The heading's place on a study card that starts under the clip's title. */
const EMPTY_HEADING_TOP = 18;
/**
 * Free space for a caption that stays, where the usual place lies on the text of the card
 * (percent from the top). A card that knows its spoken times fills the whole picture.
 */
function captionPlace({ templateId }: Card, { props, brand, script, times, study, picture }: ReturnType<typeof readCard>, headed: boolean): number | undefined {
  if (study) {
    // Rows drawn with `captionBelow` leave the usual place free themselves. A picture without rows does so too:
    // the captions of one card stay in one place when the clip's title above it leaves.
    const rows = props.listStyle && !props.captionBelow && brand.study !== "shop" ? props.items?.length ?? 0 : 0;
    return rows && (headed || !props.title) ? EMPTY_HEADING_TOP : rows > 1 ? 94 : undefined;
  }
  if (picture) return undefined;
  // The third line of these stands where their captions do, and four lines fill the usual place.
  const lines = props.items?.length ?? 0;
  if (templateId === "hyperframe.kinetic-stat") return times && lines > 3 ? 80 : headed || lines ? 72 : undefined;
  if (templateId === "doodle.before-after-split") return times || !script || lines > 2 ? 34 : 82;
  if (templateId === "cue.step-checklist") return 62;
  if (templateId === "paper.quote-stamp") return 82;
  if (templateId === "paper.headline-highlighter" || templateId === "paper.evidence-dossier") return times || !script ? 94 : 82;
  if (templateId === "chat.dm-conversation" || templateId === "chat.notification-stack") return times || !script ? 90 : 82;
}

/** Room of a chat for its messages, as the drawing counts it, and what one message takes of it at most. */
const CHAT_FLOOR = 812, CHAT_SMALLEST = .76, CHAT_LINE = 14, CHAT_HEADING = 170;
/** When each text of a chat has been pushed off the screen by the later ones. Counted early rather than late. */
function chatScrollsAt(texts: readonly string[], times: readonly number[], notice: boolean, headed: boolean, titled: boolean): number[] {
  const lines = (text: string) => Math.min(3, Math.ceil(text.replace(/[\u0e31\u0e34-\u0e3a\u0e47-\u0e4e\s]/gu, "").length / CHAT_LINE)) || 1;
  const heights = texts.map((text, i) => titled && !i ? CHAT_HEADING : notice ? Math.max(212, 58 + lines(text) * 65) : 54 + lines(text) * 73);
  const room = (CHAT_FLOOR - (headed ? 250 : 44)) / CHAT_SMALLEST;
  return texts.map((_, i) => {
    let used = 0;
    for (let j = i; j < texts.length; j++) {
      used += heights[j] + (j > i ? notice ? 20 : 34 : 0);
      if (used > room && j > i) return times[j];
    }
    return Infinity;
  });
}
/** Share of the card by which an older layout has drawn its title and each next line. */
const DRAWN_BY = [.06, .25, .38, .52, .52];
const LAST_HOLD_MS = 1_200;
const LINE_CHARS = 70;
/** A phrase of a hook card is readable this long after it starts to come in, and until this long before the page turns. */
const PHRASE_IN_MS = 120, PAGE_OUT_MS = 100;
/** A text needs this long to come in. */
const ENTER_MS = 300;
/** "ราคาเดิม 990 บาท ลดเหลือ 590 บาท" keeps its amounts on the card. */
const PRICE_CHANGE = /^ราคา(?:เดิม)?\s*\d[\d,.]*\s*บาท\s*(?:ลด)?เหลือ\s*\d[\d,.]*\s*บาท$/u;

/** The instructions ClipMotionArt draws one step at a time: sowing, folding, turning a map. */
const TAKES_TURNS_RE = /^(?:\S*เตรียมดิน\S*\s+\S*เมล็ด\S*\s+\S*กลบ|\S+\s+\S*(?:รีดสัน\S*\s+\S*(?:กางออก|คลี่ออก)|ทิศเหนือ\S*\s+\S*ลากเส้น))/u;

type Card = Pick<MotionTemplateConfig, "templateId" | "themeId" | "props" | "brandCi" | "catalogSample" | "copySource" | "suppressTopHeader" | "titleUntilMs" | "captionsSpeak">;

/** `amountsInWords`: "สองเดือน" is an amount too. Clips from before looks were numbered do not know that. */
function readCard(config: Card, amountsInWords = true) {
  const props = normalizeMotionSceneProps(config, config.templateId);
  const brand = normalizeMotionBrandCi(config.brandCi, config.themeId);
  const script = props.copySource === "script";
  const raw = (config.props as { revealAtMs?: unknown } | undefined)?.revealAtMs;
  let times = script && Array.isArray(raw) && raw.length && raw.every(ms =>
    typeof ms === "number" && Number.isFinite(ms) && ms >= 0) ? raw as number[] : null;
  const inTurn = !!times?.every((ms, i) => !i || ms >= times![i - 1]);
  // These layouts put a spoken amount or a comparison up as their picture, with every word of it.
  const { archetypeId, themeId } = motionTemplateEntry(config.templateId);
  const counted = !["paper-cutout-doc", "social-chat-sim", "doodle-explainer"].includes(themeId) && times ? times.length - (props.title ? 1 : 0) : 0;
  const amounts = NUMBER_CARDS.has(config.templateId);
  const amount = props.badgeText ?? "";
  const figures = amounts ? inTurn && (/[0-9๐-๙]/u.test(amount) || amountsInWords && !!amount && !!readNumberScene(config.templateId, { ...props, revealAtMs: times! })) && counted === 1 + (props.items?.length ?? 0)
    : archetypeId === "before-after-split" && !!props.leftText && !!props.rightText && counted === 2
      // Only two sides on their own can be said in the other order.
      && (inTurn || !props.title);
  if (!inTurn && !figures) times = null;
  const study = !!brand.study && config.templateId.startsWith("bento.");
  const picture = !!brand.direction && script && !props.hyperframeCode && !config.catalogSample && !study && !figures;
  return { props, brand, script, times, figures, amounts, study, picture };
}

/** Whether the captions on screen carry a card's whole sentence, nearly word for word. */
export function captionCoversMotion(
  sentence: string | undefined,
  captions: readonly { popup: { text: string }; visibleStart: number; dur: number }[],
  start: number, end: number, fps: number,
): boolean {
  if (!sentence?.trim() || !captions.length || end <= start) return false;
  const near = captions.flatMap(({ popup, visibleStart, dur }) => {
    const from = Math.max(start, visibleStart);
    const to = Math.min(end, visibleStart + dur);
    return to > from ? [{ text: popup.text, from, to }] : [];
  });
  const pieces = shownPieces(sentence, near.map(caption => caption.text));
  if (!pieces) return false;
  const first = pieces[0].index, last = pieces[pieces.length - 1].index;
  let until = start;
  let duration = 0;
  for (const [i, { from, to }] of near.entries()) {
    if (i > last) break;
    // Captions of the shot before may still be up when the card comes in.
    if (from < until || from - until > Math.ceil(fps * .5)) return false;
    until = to;
    if (i < first) continue;
    if (to - from < fps * .2) return false;
    duration += to - from;
  }
  // Allow a short hold after speech, but don't give a fleeting caption
  // responsibility for a long card.
  const least = Math.min((end - start) * .6, Math.max(fps * 1.3, (end - start) * .45));
  return duration >= least && end - until <= fps * 1.5;
}

/** `captionCoversMotion` as it was before looks were numbered: the captions had to be the line itself. */
export function firstLookCaptionCover(
  sentence: string | undefined,
  captions: readonly { popup: { text: string }; visibleStart: number; dur: number }[],
  start: number, end: number, fps: number,
) {
  if (!sentence?.trim() || !captions.length || end <= start) return false;
  const margin = Math.ceil(fps * .5);
  let until = start;
  let shown = "";
  let duration = 0;
  for (const {popup,visibleStart,dur} of captions) {
    const stop = visibleStart + dur;
    if (stop <= start || visibleStart >= end) continue;
    if (visibleStart < until || stop > end || visibleStart - until > margin || dur < fps * .2) return false;
    shown += popup.text;
    duration += dur;
    until = stop;
  }
  // Allow a short hold after speech, but don't give a fleeting caption
  // responsibility for a long card.
  const minDuration = Math.min((end-start)*.6, Math.max(fps*1.3,(end-start)*.45));
  return duration >= minDuration && end-until <= fps*1.5
    && shown.replace(/\s/gu,"") === sentence.replace(/\s/gu,"");
}

/** A story card whose words name nothing to draw. It shows the words themselves, never an empty landscape. */
const wordsAlone = (direction: string | undefined, sentence: string, look: unknown) =>
  isCurrentLook(look) && (direction === "night" || direction === "archive") && !clipArtSubject(direction, sentence);

/** Whether a card is drawn as a picture without words, because the captions say them.
 * Every render of the card and every caption placed over it asks this same question. */
export function captionsSpeakForCard(
  config: Card | null | undefined,
  captions: Parameters<typeof captionCoversMotion>[1],
  start: number, end: number, fps: number,
  /** The clip's. A card in a clip without one keeps the picture it had. */
  look: unknown = CURRENT_LOOK,
): boolean {
  if (!config || !captions.length) return false;
  const { props, brand, picture } = readCard(config);
  if (!picture || brand.direction === "editorial" && config.templateId === "paper.quote-stamp") return false;
  if (config.captionsSpeak) return true;
  const sentence = props.subtitle?.trim();
  if (!sentence || [props.title, props.badgeText, props.leftText, props.rightText, ...props.items ?? []].some(text => text && !sentence.includes(text))) return false;
  return !PRICE_CHANGE.test(sentence) && !wordsAlone(brand.direction, sentence, look) && captionCoversMotion(sentence, captions, start, end, fps);
}

/**
 * The texts a card keeps on screen, in reading order, with the ms from the card's start at
 * which each one can be read. Only what every version of the drawing shows is listed: a
 * text that is shortened, swapped for the next one or left out is not.
 */
export function motionVisibleCopy(
  config: Card,
  durationMs: number,
  options: { silent?: boolean; overFootage?: boolean; suppressTopHeader?: boolean; titleUntilMs?: number; amountsInWords?: boolean; look?: unknown } = {},
): VisibleText[] {
  if (options.silent || !(durationMs > 0)) return [];
  const { props, brand, script, times, figures, amounts, study, picture } = readCard(config, options.amountsInWords);
  if (props.hyperframeCode || props.codeLines?.length || props.stackLabels?.length) return [];
  const { title, subtitle, items = [], leftText, rightText, badgeText } = props;
  const until = (text: string, from: number, to = 1): VisibleText => ({ text, fromMs: Math.round(durationMs * from), toMs: Math.round(durationMs * to) });
  const picked = !!config.catalogSample || !script && !brand.direction;

  if (options.overFootage && !picture) {
    // A number card is drawn over the footage as one line, or alone as its own picture. Both show it for this long.
    if (!figures || study || !brand.direction || !subtitle || [title, badgeText, leftText, rightText, ...items].some(text => text && !subtitle.includes(text))) return [];
    return motionVisibleCopy(config, durationMs, { ...options, overFootage: false })
      .map(line => ({ ...line, fromMs: Math.max(line.fromMs, Math.round(durationMs * .14)), toMs: Math.min(line.toMs, Math.round(durationMs * .91)) }))
      .filter(line => line.toMs > line.fromMs);
  }
  if (study && props.listStyle && items.length) {
    // The shop's lines are its heading. The expert's rows stand below the place of the title.
    const lines = [title, ...items].filter((text): text is string => !!text);
    const headed = options.suppressTopHeader || config.suppressTopHeader;
    const { at } = motionClock(config, lines.length, durationMs);
    return lines.flatMap((text, i) => headed && (brand.study === "shop" || title && !i) ? []
      : { ...until(text, at[i] * 1000 / durationMs), ...(at[i] ? {} : { atCut: true }) });
  }
  if (study) {
    const line = title || props.headerText || subtitle || items[0];
    const whole = subtitle?.trim();
    return !line || options.suppressTopHeader || config.suppressTopHeader ? []
      : [until(whole && whole.startsWith(line) && whole.length <= 80 ? whole : line, 0)];
  }
  const stamp = config.templateId === "paper.quote-stamp" && brand.direction === "editorial";
  if (picture && !stamp) {
    const sentence = subtitle?.trim();
    const from = options.overFootage ? .14 : DRAWN_BY[0], to = options.overFootage ? .91 : 1;
    if (!sentence || [title, badgeText, leftText, rightText, ...items].some(text => text && !sentence.includes(text))) {
      return title && !leftText ? [until(title, from, to)] : [];
    }
    if (!options.overFootage && wordsAlone(brand.direction, sentence, "look" in options ? options.look : CURRENT_LOOK)) return [until(sentence, from, to)];
    // Three short instructions can take turns on the card.
    if (sentence.split(/\s+/u).length === 3 && (options.amountsInWords === false || brand.direction === "illustrated" && TAKES_TURNS_RE.test(sentence))) return [];
    if (/\d/u.test(sentence) || !items.length) return [until(sentence, from, to)];
    return title ? [until(title, from, to)] : [];
  }

  const layout = LAYOUTS[config.templateId];
  const ownPicture = picked && PICKED.has(config.templateId) || stamp;
  if (!layout && !figures) return [];
  // Under a title on screen the older layouts drop their own heading, and a chat without spoken times turns into pages.
  const headed = !!(options.suppressTopHeader || config.suppressTopHeader), chat = config.templateId.startsWith("chat.");
  // The scenes made from a script only move down a little.
  if (headed && !figures && !(script && layout === PAGED) && (!ownPicture || chat && items.length > 2 && !times)) return [];
  const sides = leftText && rightText && (figures || ownPicture || layout?.sides) ? [leftText, rightText] : [];
  const badge = badgeText && (figures || layout?.badge) ? [badgeText] : [];
  const readable = (text: string) => ownPicture || figures || text.length <= (layout?.chars ?? LINE_CHARS);
  if (ownPicture && config.templateId === "doodle.hook-character") {
    // The line is brought in breath by breath, and a long one turns the page.
    if (!title || items.length || sides.length || !times && (title.length > 36 || /[?？]\s*\S/u.test(title))) return [];
    if (options.amountsInWords !== false) {
      const { at, total } = motionClock({ ...config, props: { ...props, revealAtMs: times ?? undefined } } as MotionTemplateConfig, 1, durationMs);
      const { pages } = hookPages([title], title, at, total);
      return pages.flatMap((page, i) => page.map(({ text, at: from }) => ({
        text, fromMs: i || from > .2 ? Math.round(from * 1000 + PHRASE_IN_MS) : 0,
        toMs: Math.round(pages[i + 1] ? pages[i + 1][0].at * 1000 - PAGE_OUT_MS : durationMs),
      }))).filter(({ fromMs, toMs }) => toMs > fromMs);
    }
    const start = times?.[0] ?? 0, speech = durationMs - start - ENTER_MS;
    const breaths = [...title.matchAll(/\S+/gu)];
    const at = breaths.map(({ index }) => Math.max(ENTER_MS, start + speech * index / title.length));
    const together = title.length <= 36 && breaths.length <= 3;
    return breaths.map(([text], i) => ({ text, fromMs: Math.round(at[i]), toMs: Math.round(together ? durationMs : at[i + 1] ?? durationMs) }));
  }
  let texts: (string | undefined)[];
  if (times) {
    // The planner counts [title?, left, right], [title?, badge, ...items] or [title?, ...items].
    const orders = [[title, ...sides], [title, badgeText, ...items], [title, ...items]]
      .map(order => order.filter((text): text is string => !!text));
    const order = orders.find((order, i) => order.length === times.length && (i || sides.length));
    if (!order) return [];
    if (config.templateId === "bento.glass-metrics" && !figures && !ownPicture && options.amountsInWords !== false) {
      // Without an amount it is a heading that stands from the first frame, and up to three rows at a pace of their own.
      const rows = order.slice(title ? 1 : 0);
      return [
        ...(title && readable(title) ? [{ ...until(title, 0), atCut: true }] : []),
        ...(rows.length <= 3 ? rows.filter(readable).map((text) => until(text, .16 + rows.indexOf(text) * .09)) : []),
      ];
    }
    const latest = Math.max(durationMs * .45, durationMs - LAST_HOLD_MS);
    // Without an amount these cards bring their lines in at a pace of their own.
    const rows = ownPicture || figures ? 9 : amounts ? 0 : layout?.rows ?? 0;
    if (!ownPicture && !figures && (items.length > rows && layout?.pages || badgeText && !badge.length || leftText && !sides.length)) return [];
    const scene = figures ? readNumberScene(config.templateId, { ...props, revealAtMs: times }) : undefined;
    if (scene) {
      // Under the clip's headline a number card is all picture; its words come in one after the other once that has gone.
      const held = headed ? headlineHoldMs(scene, options.titleUntilMs ?? config.titleUntilMs, durationMs) : 0;
      // A result said near the end of the card comes with its phrase, later than other texts may.
      const last = Math.max(latest, noteStart(scene, times, durationMs), resultStart(scene, times, durationMs, props.statementAtMs));
      const at = (i: number) => Math.max(Math.min(last, times[i] ?? 0), held && held + i * HELD_STEP_MS);
      const inPlace = times.length === (scene.kind === "saving" ? scene.count : order.length);
      // The two sides of a drawn story stand below the clip's headline. Their heading waits until it is gone.
      if (headed && title && ownPicture && scene.kind === "versus") {
        const free = headingAfterMs(options.titleUntilMs ?? config.titleUntilMs, durationMs);
        return order.flatMap((text, i) => {
          const from = i ? Math.min(last, times[i]) : free;
          return from === undefined ? [] : [{ text, fromMs: Math.round(Math.max(ENTER_MS, from)), toMs: Math.round(durationMs) }];
        }).sort((a, b) => a.fromMs - b.fromMs);
      }
      const from = held && scene.kind === "saving" && inPlace ? savingLinesFrom(scene, i => Math.min(last, times[i] ?? 0), held - 100) : 0;
      const lines = scene.kind === "saving" && inPlace ? savingLineTimes(scene, at).map((ms, i) => ({ text: scene.lines[i], ms })).slice(from)
        : order.map((text, i) => ({ text, ms: at(i) }));
      return lines.map(({ text, ms }) => ({ text, fromMs: Math.round(Math.max(ENTER_MS, ms)), toMs: Math.round(durationMs) }))
        .sort((a, b) => a.fromMs - b.fromMs);
    }
    const gone = chat && ownPicture ? chatScrollsAt(order, times, config.templateId === "chat.notification-stack", headed, !!title && items.length > 0) : [];
    return order.slice(0, rows + (title ? 1 : 0) + badge.length)
      .map((text, i) => ({ text, fromMs: Math.round(Math.max(ENTER_MS, Math.min(latest, times[i]))), toMs: Math.round(Math.min(durationMs, gone[i] ?? durationMs)) }))
      .filter(({ text, fromMs, toMs }) => readable(text) && toMs > fromMs).sort((a, b) => a.fromMs - b.fromMs);
  }
  if (ownPicture) {
    if (layout?.pages === "none" && items.length > 4) return [];
    texts = [title, ...(sides.length ? sides : items)];
  } else {
    const paged = items.length > layout!.rows && layout!.pages;
    if (paged === "none") return [];
    const both = sides.length > 0 && !sides.every(side => items.includes(side));
    const lines = paged || both && items.length ? [] : items.slice(0, layout!.rows);
    texts = [title, ...badge, ...(items.length ? lines : sides)];
  }
  const shown = texts.filter((text): text is string => !!text);
  return shown.flatMap((text, i) => !readable(text) ? [] : until(text, Math.max(
    // The quote is written out word by word.
    ownPicture ? (config.templateId === "paper.quote-stamp" ? .22 : .06) : DRAWN_BY[Math.min(i, DRAWN_BY.length - 1)],
    // Newer drawings bring the lines in at an even pace.
    shown.length > 1 ? .62 * i / (shown.length - 1) : 0,
  )));
}

/** What a card says in its own heading and picture, also under the clip's title, in reading order.
 * Empty for the layouts that leave the words to the title, and for a sum that goes on in its place after it. */
export function wordsUnderTitle(config: Card, titleMs: number, durationMs: number): string[] {
  const { props, brand, script, times, figures, study, picture } = readCard(config);
  const sum = figures && times ? readNumberScene(config.templateId, { ...props, revealAtMs: times }) : undefined;
  if (sum?.kind === "saving" && headlineHoldMs(sum, titleMs, durationMs)) return [];
  const picked = !!config.catalogSample || !script && !brand.direction;
  if (study || picture || props.hyperframeCode || !figures && !(picked && PICKED.has(config.templateId))) return [];
  return [props.title, figures ? props.badgeText : undefined, props.leftText, props.rightText, ...props.items ?? []]
    .filter((text): text is string => !!text?.trim());
}

/** One card of the base video, as the captions drawn over it need to know it. */
export type OverlayMotionCard = {
  startMs: number;
  endMs: number;
  /** In ms of the clip. */
  texts: VisibleText[];
  /** What a card from before looks were numbered says, for the number cards alone. */
  said?: string[];
  /** Where a caption stays clear of this card, when the usual place does not. */
  captionTop?: number;
  /** When its picture has faded into the next one, if that is after `endMs`. */
  goneMs?: number;
  /** How far down a picture without words reaches (percent from the top), for a number card that looks for room. */
  drawnTo?: number;
};

export type CaptionTrackItem = { text: string; startMs: number; endMs: number };
type Shot = {
  src?: string; start?: number; end?: number; brollEnabled?: boolean; motionTemplate?: MotionTemplateConfig | null;
  timelineAligned?: boolean; provider?: string; transition?: unknown;
};
type Presenter = {
  avatarModel?: string | null; avatarMode?: string | null; avatarIntroSecs?: number | null; avatarTailSecs?: number | null;
  cutawayPersonRanges?: readonly { start: number; end: number }[] | null;
};

/** The captions a base video was made with, in the shape the compositions use. */
export function captionTrackPopups(track: unknown, fps: number) {
  if (!Array.isArray(track)) return [];
  return track.flatMap((item: Partial<CaptionTrackItem> | null) => {
    if (typeof item?.text !== "string" || !Number.isFinite(item.startMs) || !Number.isFinite(item.endMs)) return [];
    const visibleStart = Math.round(item.startMs! * fps / 1000);
    const dur = Math.round(item.endMs! * fps / 1000) - visibleStart;
    return dur > 0 ? [{ popup: { text: item.text }, visibleStart, dur }] : [];
  });
}

/** `captionTrack` for a base video that has motion cards, so a card can leave the words to the captions. */
export function captionTrackField(shots: unknown, captions: readonly CaptionTrackItem[]): { captionTrack?: CaptionTrackItem[] } {
  if (!Array.isArray(shots) || !captions.length || !(shots as Shot[]).some(hasCard)) return {};
  return { captionTrack: captions.map(({ text, startMs, endMs }) => ({ text, startMs, endMs })) };
}

/** Pictures of the base video fade into each other over this many frames. */
const FADE_FRAMES = 8;
const hasCard = (shot: Shot | null | undefined) => !!shot && (!!shot.motionTemplate || !!shot.src?.startsWith("motion:"));

/** Both pictures at this place are drawn cards. */
const cardMeetsCard = (shots: readonly Shot[], i: number) => hasCard(shots[i]) && hasCard(shots[i + 1]) && shots[i + 1].brollEnabled !== false;

/**
 * Which pictures end on a hard cut. Two drawn cards in a row do: both carry words, and half of
 * each on top of the other can not be read. A fade chosen for that very picture is a `CardDip`.
 */
export function pictureCutAfter(shots: readonly Shot[], brollTransition: unknown, look: unknown): boolean[] {
  const cuts = brollCutAfter(shots, brollTransition);
  return !isCurrentLook(look) ? cuts : cuts.map((cut, i) => cut || cardMeetsCard(shots, i));
}

/** A drawn card that comes out of a plain colour, goes into one, or both. */
export type CardDip = { in?: { frames: number; color: string }; out?: { frames: number; color: string } };
const DIP_FRAMES = 5;

/**
 * A fade the customer chose between two drawn cards: the first goes into the colour of its paper
 * and the next comes out of it. It still reads as a fade, and their words never lie on each other.
 */
export function cardDips(shots: readonly Shot[], frames: readonly number[], look: unknown): (CardDip | undefined)[] {
  const after = shots.map((shot, i) => {
    if (!isCurrentLook(look) || shot.transition !== "dissolve" || shot.brollEnabled === false || !cardMeetsCard(shots, i)) return undefined;
    const card = shotCard(shot);
    const length = Math.min(DIP_FRAMES, Math.floor(Math.min(frames[i], frames[i + 1]) / 3));
    return card && length > 0 ? { frames: length, color: normalizeMotionBrandCi(card.brandCi, card.themeId).backgroundColor } : undefined;
  });
  return shots.map((_, i) => after[i] || after[i - 1] ? { ...(after[i - 1] ? { in: after[i - 1] } : {}), ...(after[i] ? { out: after[i] } : {}) } : undefined);
}

/**
 * Whether the clip ends on its last full picture. Footage fades to black unless its window
 * ends on a cut; a drawn card holds its finished message, unless a fade was chosen for it.
 */
export function clipEndsWithoutFade(shots: readonly (Shot & { transition?: unknown })[], brollTransition: unknown): boolean {
  const last = shots.at(-1);
  if (!last) return false;
  return brollCutAfter([last], brollTransition)[0] || last.brollEnabled !== false && last.transition !== "dissolve" && hasCard(last);
}

/** The end of a base video. One without `look` keeps its longer fade, after a card too. */
export function clipEnding({ bgVideos, brollTransition, look }: {
  bgVideos: Parameters<typeof clipEndsWithoutFade>[0]; brollTransition?: unknown; look?: unknown;
}): { cut: boolean; fadeFrames: number } {
  return isCurrentLook(look)
    // Short, so the picture is still clear under the last word.
    ? { cut: clipEndsWithoutFade(bgVideos, brollTransition), fadeFrames: 8 }
    : { cut: bgVideos.length > 0 && brollCutAfter(bgVideos.slice(-1), brollTransition)[0], fadeFrames: 12 };
}

function baseLengthMs(base: unknown, fps = 30): number {
  const { bgVideos, durationInFrames } = (base ?? {}) as { bgVideos?: unknown; durationInFrames?: number };
  return Number(durationInFrames) > 0 ? Number(durationInFrames) / fps * 1000
    : Math.max(0, ...(Array.isArray(bgVideos) ? bgVideos as Shot[] : []).map(shot => (shot?.end ?? 0) * 1000));
}

/** `motionCards` for what is drawn over this base video, and when a presenter stands in front of it.
 * Cards from before looks were numbered are drawn otherwise: no caption makes room for what they are
 * thought to show, and only a number card leaves its amount to them. */
export function motionCardsField(
  ...args: Parameters<typeof overlayMotionCards>
): { motionCards?: OverlayMotionCard[]; presenterTurns?: { startMs: number; endMs: number }[] } {
  const base = args[0] as { look?: unknown; faceSafePlacement?: boolean } | null | undefined;
  const current = isCurrentLook(base?.look);
  const cards = overlayMotionCards(args[0], { ...args[1], amountsInWords: current });
  const motionCards = current ? cards
    : cards.map(({ startMs, endMs, texts }) => ({ startMs, endMs, texts: [], said: texts.map(({ text }) => text) }));
  const totalMs = baseLengthMs(base, args[1]?.fps);
  const presenterTurns = presenterSpans(base?.faceSafePlacement === false ? null : args[1]?.presenter ?? null, totalMs)
    .map(({ startMs, endMs }) => ({ startMs, endMs: Math.min(endMs, totalMs) }));
  return { ...(motionCards.length ? { motionCards } : {}), ...(presenterTurns.length ? { presenterTurns } : {}) };
}

function shotCard(shot: Shot): MotionTemplateConfig | null {
  const id = parseMotionTemplateIdFromUri(shot.src);
  return shot.motionTemplate || id ? normalizeMotionTemplateConfig(shot.motionTemplate, id ?? undefined) : null;
}

/** The motion cards a base video shows full screen, and what can be read on them. */
export function overlayMotionCards(
  base: unknown,
  { presenter, captions, titleEndMs = 0, fps = 30, amountsInWords }: {
    presenter?: Presenter | null;
    /** The captions the cards were drawn with. Default: the base video's `captionTrack`. */
    captions?: ReturnType<typeof captionTrackPopups>;
    titleEndMs?: number;
    fps?: number;
    amountsInWords?: boolean;
  } = {},
): OverlayMotionCard[] {
  const config = (base ?? {}) as { bgVideos?: unknown; captionTrack?: unknown; brollTransition?: unknown; look?: unknown };
  const shots = Array.isArray(config.bgVideos) ? config.bgVideos as Shot[] : [];
  if (!shots.some(hasCard)) return [];
  const track = captions ?? captionTrackPopups(config.captionTrack, fps);
  const hidden = presenterSpans(presenter ?? null, baseLengthMs(base, fps));
  const sentences = shots.flatMap(shot => shot?.motionTemplate?.props?.subtitle ?? []);
  const cuts = pictureCutAfter(shots.map(shot => shot ?? {}), config.brollTransition, config.look);
  return shots.flatMap((shot, i) => {
    if (!shot || shot.brollEnabled === false) return [];
    const startMs = (shot.start ?? 0) * 1000, endMs = (shot.end ?? 0) * 1000;
    if (!(endMs > startMs)) return [];
    const covered = hidden.filter(span => Math.min(span.endMs, endMs) - Math.max(span.startMs, startMs) > 300);
    // The presenter may stand in front of the start or the end of a card.
    const openMs = Math.max(startMs, ...covered.filter(span => span.startMs <= startMs + 300).map(span => span.endMs));
    const closeMs = Math.min(endMs, ...covered.filter(span => span.startMs > startMs + 300).map(span => span.startMs));
    if (!(closeMs > openMs)) return [];
    const card = shotCard(shot);
    if (!card) return [];
    const silent = captionsSpeakForCard(card, track, Math.round(startMs * fps / 1000), Math.round(endMs * fps / 1000), fps, config.look ?? null);
    const before = shots[i - 1], after = shots[i + 1];
    const read = readCard(card, amountsInWords);
    const { picture, brand, props } = read;
    const captionTop = read.study || card.catalogSample || !card.brandCi?.direction
      ? captionPlace(card, read, startMs < titleEndMs || !!card.suppressTopHeader) : undefined;
    const overFootage = card.brandCi?.followFootage === true && !!before?.timelineAligned && before.src === after?.src;
    const texts = motionVisibleCopy(card, endMs - startMs, {
      silent, amountsInWords, look: config.look,
      ...(startMs < titleEndMs ? { suppressTopHeader: true, titleUntilMs: titleEndMs - startMs } : {}),
      // Between two halves of one uploaded shot the card may be drawn over the footage.
      overFootage,
    }).map(text => ({
      ...text,
      fromMs: Math.round(Math.max(openMs, startMs + text.fromMs)),
      toMs: Math.round(Math.min(closeMs, startMs + text.toMs)),
    })).filter(text => text.toMs > text.fromMs);
    // The next picture fades in over this one, for at most a third of the shorter of the two.
    const frames = (part: Shot) => Math.round((part.end ?? 0) * fps) - Math.round((part.start ?? 0) * fps);
    const direction = brand.direction, sentence = props.subtitle ?? "";
    const scene = silent && picture && !overFootage && !!direction && !motionAction(direction, sentence) && !motionSubject(direction, sentence, sentences);
    const fades = closeMs === endMs && after && after.brollEnabled !== false && !cuts[i];
    const fade = fades ? Math.min(FADE_FRAMES, Math.floor(Math.min(frames(shot), frames(after)) / 3)) : 0;
    return [{
      startMs: Math.round(openMs), endMs: Math.round(closeMs), texts, ...(captionTop ? { captionTop } : {}),
      ...(fade > 0 ? { goneMs: Math.round(endMs + fade * 1000 / fps) } : {}),
      ...(texts.length ? {} : { drawnTo: scene ? SCENE_DRAWN_TO : 100 }),
    }];
  });
}

/** Where a presenter covers the picture. An unknown mode counts as the whole clip. */
export function presenterSpans(presenter: Presenter | null, totalMs: number) {
  const mode = presenter?.avatarModel === "upload-cutaway" && !presenter.cutawayPersonRanges ? "unknown" : presenter?.avatarMode;
  const spans = (presenter?.cutawayPersonRanges ?? []).map(range => ({ startMs: range.start * 1000, endMs: range.end * 1000 }));
  if (!mode || mode === "none") return spans;
  if (!mode.startsWith("bookend")) return [{ startMs: 0, endMs: Infinity }];
  spans.push({ startMs: 0, endMs: (Number(presenter?.avatarIntroSecs) || 5) * 1000 });
  if (mode === "bookend-both") spans.push({ startMs: totalMs - (Number(presenter?.avatarTailSecs) || 5) * 1000, endMs: Infinity });
  return spans;
}
