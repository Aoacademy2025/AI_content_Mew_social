import { baseGraphemeCount } from "./card-line-budget";
import { previewWindowOwner } from "./external-media";
import {
  normalizeMotionBrandCi,
  normalizeMotionTemplateConfig,
  resolveMotionBrandCiFromPalette,
  type MotionBrandCi,
  type MotionMascotId,
  type MotionTemplateConfig,
  type MotionTemplateId,
  type MotionThemeId,
} from "./motion-broll-catalog";
import { spokenKey, timeMotionCard, type SpokenToken } from "./motion-insert-copy";
import { presenterSpans } from "./motion-visible-copy";
import { firstClearWindow } from "./style-community-window-overrides";
import { MIN_CARDS_MS } from "./study-cards";

/** What applying a style again does to a clip that is already made: its presenter and its own cards stay. */

type Span = { index: number; startMs: number; endMs: number };
type Caption = { text: string; startMs: number; endMs: number };
type Preview = Parameters<typeof previewWindowOwner>[0] & Parameters<typeof presenterSpans>[0];

/** Less of a window than this beside the presenter is no picture of its own. */
const SEEN_MS = 100;

/**
 * The windows that belong to the presenter: the uploaded speaker's own, and those a made
 * presenter covers from start to end. One who stays for the whole clip stands in front of the
 * cards, which are the backdrop then, so none of those windows count. Every window does when
 * the presenter leaves too little time to read a card.
 */
export function presenterWindows(preview: Preview, spans: readonly Span[], totalMs: number): Set<number> {
  const seconds = preview?.avatarMode?.startsWith("bookend") ? presenterSpans({ ...preview, cutawayPersonRanges: null }, totalMs) : [];
  const free = seconds.reduce((left, { startMs, endMs }) => left - (Math.min(endMs, totalMs) - startMs), totalMs);
  if (seconds.length && free < MIN_CARDS_MS) return new Set(spans.map((span) => span.index));
  return new Set(spans.filter((span) => previewWindowOwner(preview, span.index) === "presenter"
    || seconds.some(({ startMs, endMs }) =>
      span.endMs - span.startMs - (Math.min(span.endMs, endMs) - Math.max(span.startMs, startMs)) <= SEEN_MS))
    .map((span) => span.index));
}

/** Where a card nobody gave a window goes: the first one the presenter leaves long enough to read. */
export function firstCardWindow(preview: Preview, spans: readonly Span[], totalMs: number): number | undefined {
  const presenter = presenterWindows(preview, spans, totalMs);
  const seconds = preview?.avatarMode?.startsWith("bookend") ? presenterSpans({ ...preview, cutawayPersonRanges: null }, totalMs) : [];
  const free = spans.filter((span) => !presenter.has(span.index));
  return (firstClearWindow(free, seconds) ?? free[0])?.index;
}

/** Captions whose words were changed after the clip was made, with what was said there. */
function retyped(was: { captions: readonly Caption[]; words?: readonly SpokenToken[] | null }, now: readonly Caption[]) {
  const heard = (caption: Caption) => {
    const same = was.captions.find((row) => row.startMs === caption.startMs && row.endMs === caption.endMs);
    if (same) return same.text;
    return (was.words ?? []).filter((word) => {
      const middle = (word.startMs + word.endMs) / 2;
      return middle >= caption.startMs && middle < caption.endMs;
    }).map((word) => word.word ?? word.text ?? "").join(" ");
  };
  const all = spokenKey(was.captions.map((caption) => caption.text).join(" "));
  // Another grouping of the same words is no change.
  if (all === spokenKey(now.map((caption) => caption.text).join(" "))) return [];
  return now.flatMap((caption) => {
    const before = heard(caption);
    return spokenKey(before) === spokenKey(caption.text) ? [] : [{ ...caption, before }];
  });
}

/** Matches the same letters however they are spaced. */
const loosely = (text: string) =>
  [...text.replace(/\s+/gu, "")].map((letter) => letter.replace(/[\\^$.*+?()[\]{}|/]/u, "\\$&")).join("\\s*");

/** `rows` with `before` rewritten as `text`, or null when it cannot be told which row changed. */
function reword(rows: readonly string[], before: string, text: string): string[] | null {
  const joined = rows.join("\n"), found = before.trim() ? joined.match(new RegExp(loosely(before), "u")) : null;
  if (!found) return null;
  const lines = found[0].split("\n"), head: string[] = [], tail: string[] = [];
  let left = text.trim();
  // A caption can end one row and start the next. The part that is the same shows where.
  while (lines.length > 1) {
    const start = left.match(new RegExp(`^${loosely(lines[0])}`, "u"));
    const end = left.match(new RegExp(`${loosely(lines[lines.length - 1])}$`, "u"));
    if (start) { head.push(lines.shift()!); left = left.slice(start[0].length).trim(); }
    else if (end) { tail.unshift(lines.pop()!); left = left.slice(0, end.index).trim(); }
    else return null;
  }
  return (joined.slice(0, found.index) + [...head, left, ...tail].join("\n") + joined.slice(found.index! + found[0].length)).split("\n");
}

/** A study card with the customer's new words in the place of the old ones. */
function rewordCard(card: MotionTemplateConfig, edits: readonly { before: string; text: string }[]): MotionTemplateConfig | null {
  const props = card.props ?? {};
  let rows = [props.title ?? "", ...props.items ?? []];
  let subtitle = [props.subtitle ?? ""];
  for (const { before, text } of edits) {
    // Words the card leaves to the caption need no new card.
    rows = reword(rows, before, text) ?? rows;
    subtitle = reword(subtitle, before, text) ?? subtitle;
  }
  if (rows.slice(1).some((row) => !row) || rows.some((row) => baseGraphemeCount(row) > 80 || row.length > 80)) return null;
  const copy = {
    ...(props.title ? { title: rows[0] } : {}),
    ...(props.items ? { items: rows.slice(1) } : {}),
    ...(props.subtitle ? { subtitle: subtitle[0].slice(0, 140) } : {}),
  };
  return { ...card, ...copy, props: { ...props, ...copy } };
}

/** A font is stored by its name in one place and as a CSS stack in another. */
export const fontName = (font?: string | null) => (font ?? "").split(",")[0].replace(/["']/gu, "").trim().toLowerCase();

const colours = (brand: MotionBrandCi) =>
  [brand.primaryColor, brand.accentColor, brand.backgroundColor, fontName(brand.fontFamily)].join("|").toLowerCase();

/**
 * Per window what the clip already has for the chosen style: "stays" when the picture made with
 * the clip is that style's own, a card when only its words or colours have to follow, and null
 * when the window has to be planned.
 */
export function ownStyleCards(input: {
  preview: { config: unknown; captions: readonly Caption[]; words?: readonly SpokenToken[] | null };
  spans: readonly Span[];
  captions: readonly Caption[];
  words?: readonly SpokenToken[] | null;
  themeId: MotionThemeId;
  brandCi: Partial<MotionBrandCi>;
  layouts?: readonly MotionTemplateId[];
  mascot?: MotionMascotId;
  palette?: readonly string[];
  accentColor?: string;
  /** The clip was made with this very theme (and template), in the colours it still has. */
  madeWithTheme: boolean;
  /** The palette is the style's own, so a card in it was made in this style, however the style looked then. */
  stylePalette?: boolean;
}): ("stays" | MotionTemplateConfig | null)[] {
  const { preview, themeId, layouts, mascot } = input;
  const config = (preview.config ?? {}) as { bgVideos?: unknown; motionLook?: unknown };
  const windows = Array.isArray(config.bgVideos) ? config.bgVideos as (Record<string, unknown> | null)[] : [];
  const look = normalizeMotionBrandCi(input.brandCi, themeId);
  // A clip made before looks were frozen took its colours straight from the palette.
  const plain = resolveMotionBrandCiFromPalette({
    themeId, palette: input.palette, fontFamily: look.fontFamily, accentColor: input.accentColor,
  });
  const edits = retyped(preview, input.captions);
  const frozen = config.motionLook ? normalizeMotionBrandCi(config.motionLook, themeId) : null;
  const ownClip = input.madeWithTheme && (frozen
    ? colours(frozen) === colours(look) && frozen.study === look.study && frozen.direction === look.direction : !input.palette);
  return input.spans.map((span) => {
    const row = windows[span.index];
    const card = row?.brollEnabled === false ? null : normalizeMotionTemplateConfig(row?.motionTemplate);
    // No card where the style draws one: the customer's own picture, or nothing is said.
    if (!card) return ownClip ? "stays" : null;
    const picked = !!card.catalogSample, brandCi = normalizeMotionBrandCi(card.brandCi, card.themeId);
    if (mascot && card.props?.mascot !== mascot) return null;
    const sameColours = colours(brandCi) === colours(look);
    const earlier = !!input.stylePalette && sameColours;
    if (!picked && !brandCi.narrative
      && (card.themeId !== themeId || !earlier && layouts?.length && !layouts.includes(card.templateId))) return null;
    const drawnPlain = !brandCi.direction && !brandCi.study && (ownClip && !frozen || colours(brandCi) === colours(plain));
    const sameDesign = brandCi.study === look.study && (brandCi.narrative || brandCi.direction === look.direction);
    const here = edits.filter((edit) => edit.endMs > span.startMs && edit.startMs < span.endMs);
    if (picked) return sameColours || drawnPlain ? "stays" : null;
    if (!here.length && (drawnPlain || earlier || sameDesign && sameColours)) return "stays";
    if (!sameDesign || here.length && !look.study) return null;
    const coloured = { ...card, brandCi: sameColours ? brandCi : look };
    if (!here.length) return coloured;
    const next = rewordCard(coloured, here);
    return next && timeMotionCard(next, span, input.words, input.captions);
  });
}
