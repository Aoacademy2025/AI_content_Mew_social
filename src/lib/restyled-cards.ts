import { correctedCard, correctionsOf, plainCard } from "./corrected-cards";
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
import type { SpokenToken } from "./motion-insert-copy";
import { presenterSpans } from "./motion-visible-copy";
import { firstClearWindow } from "./style-community-window-overrides";
import { MIN_CARDS_MS } from "./study-cards";

/** What applying a style again does to a clip that is already made: its presenter and its own cards stay. */

type Span = { index: number; baseIndex?: number; startMs: number; endMs: number };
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
  return new Set(spans.filter((span) => previewWindowOwner(preview, span.baseIndex ?? span.index) === "presenter"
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
  preview: { config: unknown; captions: readonly Caption[]; words?: readonly SpokenToken[] | null; fullText?: string | null };
  spans: readonly Span[];
  captions: readonly Caption[];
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
  const corrections = correctionsOf(preview, input.captions);
  const frozen = config.motionLook ? normalizeMotionBrandCi(config.motionLook, themeId) : null;
  const ownClip = input.madeWithTheme && (frozen
    ? colours(frozen) === colours(look) && frozen.study === look.study && frozen.direction === look.direction : !input.palette);
  return input.spans.map((span) => {
    const row = windows[span.baseIndex ?? span.index];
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
    if (picked) return sameColours || drawnPlain ? "stays" : null;
    // A card may also show what was said before it came up, so its own words decide.
    const touched = corrections.changes.some((change) => change.endMs > span.startMs && change.startMs < span.endMs);
    const next = look.study && correctedCard(card, span, corrections)
      || (!touched ? card : look.study ? plainCard(card, span, corrections) : null);
    if (next === card && (drawnPlain || earlier || sameDesign && sameColours)) return "stays";
    return next && sameDesign ? { ...next, brandCi: sameColours ? brandCi : look } : null;
  });
}
