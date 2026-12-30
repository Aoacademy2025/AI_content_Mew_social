import { CURRENT_LOOK, isCurrentLook, lookField, withLookText, type Look } from "./look";
import type { ActiveStylePackId } from "./style-pack-catalog";
import { openingTitle, truncateAtWordBoundary } from "./opening-title";
import { sanitizeSubtitleDisplayText } from "./subtitle-text-sanitization";
import { clampTailHoldMs } from "./tail-hold";

export { firstHeadlineLine, truncateAtWordBoundary } from "./opening-title";

export const HEADLINE_HOOK_PRESETS = [
  "viral",
  "news",
  "clean",
  "banner",
  "stat-burst",
  "question-pill",
] as const;

export type HeadlineHookPreset = (typeof HEADLINE_HOOK_PRESETS)[number];

export const HEADLINE_HOOK_FONTS = [
  { value: "Kanit", label: "Kanit — หนา ชัด", cssFamily: "'Kanit', 'Noto Sans Thai', sans-serif" },
  { value: "Prompt", label: "Prompt — โมเดิร์น", cssFamily: "'Prompt', 'Noto Sans Thai', sans-serif" },
  { value: "Sarabun", label: "Sarabun — อ่านง่าย", cssFamily: "'Sarabun', 'Noto Sans Thai', sans-serif" },
  { value: "Chonburi", label: "Chonburi — ละคร", cssFamily: "'Chonburi', 'Noto Sans Thai', sans-serif" },
  { value: "Fahkwang", label: "Fahkwang — หรูหรา", cssFamily: "'Fahkwang', 'Noto Sans Thai', sans-serif" },
  { value: "Pridi", label: "Pridi — สารคดี", cssFamily: "'Pridi', 'Noto Sans Thai', serif" },
  { value: "IBM Plex Sans Thai", label: "IBM Plex Sans Thai — ข้อมูล", cssFamily: "'IBM Plex Sans Thai', 'Noto Sans Thai', sans-serif" },
  { value: "K2D", label: "K2D — สนุก", cssFamily: "'K2D', 'Noto Sans Thai', sans-serif" },
  { value: "Mitr", label: "Mitr — เป็นกันเอง", cssFamily: "'Mitr', 'Noto Sans Thai', sans-serif" },
  { value: "Noto Sans Thai", label: "Noto Sans Thai — เรียบกลาง", cssFamily: "'Noto Sans Thai', sans-serif" },
] as const;

export type HeadlineHookFontFamily = (typeof HEADLINE_HOOK_FONTS)[number]["value"];

export const HEADLINE_HOOK_FONT_WEIGHTS = [400, 600, 900] as const;
export type HeadlineHookFontWeight = (typeof HEADLINE_HOOK_FONT_WEIGHTS)[number];

export const HEADLINE_HOOK_ANCHORS = ["top", "bottom"] as const;
export type HeadlineHookAnchor = (typeof HEADLINE_HOOK_ANCHORS)[number];

export type HeadlineHookConfig = {
  enabled: boolean;
  headline: string;
  subheadline?: string;
  /** Timeline milliseconds. Missing means the opening. Whole clip ignores both edges. */
  startMs?: number;
  wholeClip?: boolean;
  durationMs: number;
  /** Somebody set `durationMs`, also when it is the standard time: the title stays exactly that long. */
  timeChosen?: true;
  preset: HeadlineHookPreset;
  /** Somebody picked this preset for the title, so it keeps the colour it was picked with. */
  presetChosen?: true;
  /** Set when a title is made or restyled. Without it the title keeps the drawing, place and
   * time it was saved with. New words alone never set it. */
  look?: Look;
  /** Optional for old projects and manually styled hooks. */
  artDirection?: ActiveStylePackId;
  /**
   * % from the top edge of the 1080×1920 canvas to the headline's vertical CENTER — the value
   * the renderer (`HeadlineHookOverlay`/`HeadlineHookPreview`) actually reads.
   * When `anchor`/`offsetPercent` are present, this is DERIVED from them (clamped against the
   * subtitle band and the safe area, `clampHeadlineHookCenterPercent`) and may fall outside
   * 10–42. Omitted `anchor`/`offsetPercent` means this field alone is authoritative and stays
   * clamped to 10–42 exactly as it always has — old headlines render exactly as today (EP5 #13).
   */
  topPercent: number;
  /** Omitted means anchored to the top, same as today (EP5 #13). */
  anchor?: HeadlineHookAnchor;
  /**
   * Offset from the anchored edge, as % (0–100) of the canvas height. Omitted means the legacy
   * `topPercent`-only placement above. The MCP tool and the web control also accept the same
   * offset in px of the 1080×1920 canvas (`offsetPx` on input) — it is converted to this field
   * immediately and never stored separately, so this is always the single canonical position.
   */
  offsetPercent?: number;
  /** Omitted means the legacy Kanit default. */
  fontFamily?: HeadlineHookFontFamily;
  /** Omitted means size automatically follows headline length. */
  fontSize?: number;
  /** Omitted preserves the legacy extra-bold headline/subheadline pair. */
  fontWeight?: HeadlineHookFontWeight;
  /** Omitted means size automatically follows the headline size. */
  subheadlineFontSize?: number;
  /**
   * A headline style was applied before the project had any script, so there is no text yet:
   * the editor fills `headline` from the script's first line (`fillHeadlineFromScript`). Only
   * ever stored next to a blank `headline` — a headline the creator cleared never carries it.
   */
  headlineFromScript?: true;
  /**
   * Set on a title taken from the script: the opening words of `headline` that go on the
   * small line above the key line. "" means the whole title is the key line. Omitted on older
   * and hand-made titles, which keep the layout they were saved with.
   */
  leadText?: string;
  /** Words someone wrote over such a title. They are never exchanged for another automatic one. */
  typed?: true;
  /** Somebody switched it on: it stays, also over a card that says the same. */
  asked?: true;
  /** Ink for the key line when the title opens on a light motion card (`positionOpeningTitle`). */
  paperInk?: string;
  /** Colour of the key line when the cards of the clip have another one (`positionOpeningTitle`). */
  accent?: string;
  /** The title is gone from this moment on: its last word was spoken (`positionOpeningTitle`). */
  leaveAtMs?: number;
  /** The title stands on footage: a wide soft shade goes with it (`positionOpeningTitle`). */
  shade?: true;
  /** Where `positionOpeningTitle` put the title. Still there = the creator has not moved it. */
  placedTop?: number;
};

export type HeadlineHookSuggestion = {
  headline: string;
  subheadline?: string;
};

type TitleDirection = {
  font: HeadlineHookFontFamily;
  accent: string;
  top: number;
  /** Where titles saved before the placement change sit. */
  formerTop?: number;
  layout: "cinema" | "editorial" | "data" | "bulletin" | "ink" | "soft";
  enterMs: number;
};

export const TITLE_DIRECTIONS: Record<ActiveStylePackId, TitleDirection> = {
  "thai-ghost": { font: "Chonburi", accent: "#FF674B", top: 24, layout: "cinema", enterMs: 520 },
  "thai-history": { font: "Pridi", accent: "#FFDA91", top: 17, formerTop: 21, layout: "editorial", enterMs: 440 },
  "life-drama": { font: "Sarabun", accent: "#FFE1C9", top: 45, layout: "cinema", enterMs: 420 },
  "finance-clear": { font: "IBM Plex Sans Thai", accent: "#83C5FF", top: 19, layout: "data", enterMs: 250 },
  "news-fast": { font: "Kanit", accent: "#FF5948", top: 17, formerTop: 47, layout: "bulletin", enterMs: 170 },
  "health-simple": { font: "Prompt", accent: "#99F3CB", top: 17, layout: "soft", enterMs: 320 },
  "premium-product": { font: "Fahkwang", accent: "#FFF0C7", top: 21, layout: "editorial", enterMs: 480 },
  "comic-story": { font: "K2D", accent: "#FFD978", top: 48, formerTop: 16, layout: "ink", enterMs: 210 },
  "shop-review": { font: "Mitr", accent: "#FFF084", top: 48, formerTop: 17, layout: "bulletin", enterMs: 200 },
  "listicle-fast": { font: "Kanit", accent: "#FFC367", top: 18, layout: "data", enterMs: 180 },
  "ai-tech-doc": { font: "IBM Plex Sans Thai", accent: "#7EEAFF", top: 19, layout: "data", enterMs: 300 },
  "true-crime": { font: "Pridi", accent: "#FF9885", top: 16, formerTop: 46, layout: "bulletin", enterMs: 380 },
  "self-growth": { font: "Prompt", accent: "#FFDB8D", top: 20, layout: "cinema", enterMs: 360 },
  "event-mission-vlog": { font: "Mitr", accent: "#93F4DF", top: 18, layout: "ink", enterMs: 220 },
  "proud-moment-highlight": { font: "Fahkwang", accent: "#FFE3AB", top: 22, layout: "editorial", enterMs: 460 },
  "product-beat-showcase": { font: "K2D", accent: "#FFEF86", top: 16, layout: "ink", enterMs: 180 },
};

const PLATE_ACCENT: Record<Exclude<HeadlineHookPreset, "viral">, string> = {
  clean: "#FDE68A", news: "#FF9AA6", banner: "#FDBA74", "stat-burst": "#FEF08A", "question-pill": "#7DD3FC",
};

/** The colour of the key line as the title's own design has it. */
export function titleAccent(hook: Pick<HeadlineHookConfig, "artDirection" | "preset">): string {
  return isTitleDirection(hook.artDirection) ? TITLE_DIRECTIONS[hook.artDirection].accent
    : PLATE_ACCENT[hook.preset === "viral" ? "clean" : hook.preset];
}

/** Whether the title has today's design. A style layout or a lead line never existed before it. */
export function hasCurrentTitleLook(hook: Partial<HeadlineHookConfig> | null | undefined): boolean {
  return Boolean(hook) && (isCurrentLook(hook!.look) || isTitleDirection(hook!.artDirection) || hook!.leadText !== undefined);
}

export function isTitleDirection(id: unknown): id is ActiveStylePackId {
  return typeof id === "string" && Object.prototype.hasOwnProperty.call(TITLE_DIRECTIONS, id);
}

/** Whether the title still sits where its direction put it. */
export function isDirectionTop(id: ActiveStylePackId, topPercent: number | undefined): boolean {
  const { top, formerTop } = TITLE_DIRECTIONS[id];
  return topPercent === top || (formerTop !== undefined && topPercent === formerTop)
    || (id === "news-fast" && topPercent === SPLIT_SCREEN_TITLE_TOP);
}

/** A card on the line between the two pictures of a split screen. */
export const SPLIT_SCREEN_TITLE_TOP = 52;
export function isSplitScreenTitle(hook: { artDirection?: unknown; preset?: unknown }): boolean {
  return hook.artDirection === "news-fast" && hook.preset === "banner";
}

function bandAt(topPercent: number): Pick<HeadlineHookConfig, "topPercent" | "anchor" | "offsetPercent"> {
  const low = topPercent > MAX_HEADLINE_HOOK_TOP_PERCENT;
  return { topPercent, anchor: low ? "bottom" : undefined, offsetPercent: low ? 100 - topPercent : undefined };
}

/** The title as its style has it, without the place found for it over other pictures. */
export function unplacedTitle<T extends Partial<HeadlineHookConfig>>(hook: T): T {
  const { placedTop, topPercent, anchor, artDirection } = hook;
  if (placedTop === undefined || placedTop !== topPercent
    || anchor !== (placedTop > MAX_HEADLINE_HOOK_TOP_PERCENT ? "bottom" : "top")) return hook;
  const home = !isTitleDirection(artDirection) ? DEFAULT_HEADLINE_HOOK_TOP_PERCENT
    : isSplitScreenTitle(hook) ? SPLIT_SCREEN_TITLE_TOP : TITLE_DIRECTIONS[artDirection].top;
  return { ...hook, ...bandAt(home), placedTop: undefined };
}

/**
 * The title in the look of the clip's captions, so that one clip never shows two looks. The words
 * stay. Back in the former look it loses what only today's titles have.
 */
export function titleInLook<T extends HeadlineHookConfig | null | undefined>(hook: T, look: unknown): T {
  if (!hook || isCurrentLook(look) === hasCurrentTitleLook(hook)) return hook;
  if (isCurrentLook(look)) return { ...hook, look };
  const {
    look: _look, artDirection, leadText: _lead, typed: _typed, asked: _asked, paperInk: _ink, leaveAtMs: _leave, shade: _shade,
    accent: _accent, presetChosen: _chosen, placedTop: _placed, anchor, offsetPercent, topPercent, ...title
  } = unplacedTitle<HeadlineHookConfig>(hook);
  const moved = !isTitleDirection(artDirection) || !isDirectionTop(artDirection, topPercent);
  return {
    ...title,
    topPercent: moved ? topPercent : DEFAULT_HEADLINE_HOOK_TOP_PERCENT,
    ...(moved && anchor ? { anchor } : {}),
    ...(moved && offsetPercent !== undefined ? { offsetPercent } : {}),
  } as T;
}

/** Only move the generated position. An authored anchor, offset or font wins. */
export function directTemplateTitle(
  saved: Partial<HeadlineHookConfig> | null | undefined,
  id: unknown,
  preset?: HeadlineHookPreset,
): Partial<HeadlineHookConfig> {
  const design: Partial<HeadlineHookConfig> = { look: CURRENT_LOOK, presetChosen: undefined };
  if (!isTitleDirection(id)) return { ...design, artDirection: undefined };
  const current = saved && unplacedTitle(saved);
  const previous = current?.artDirection;
  const moved = current?.topPercent !== undefined && !(isTitleDirection(previous)
    ? isDirectionTop(previous, current.topPercent)
    : current.topPercent === DEFAULT_HEADLINE_HOOK_TOP_PERCENT);
  if (moved || (current?.anchor && !previous)) return { ...design, artDirection: id };
  return {
    ...design,
    artDirection: id,
    ...bandAt(isSplitScreenTitle({ artDirection: id, preset }) ? SPLIT_SCREEN_TITLE_TOP : TITLE_DIRECTIONS[id].top),
  };
}

export function titleEnterMs(hook?: HeadlineHookConfig | null): number {
  return isTitleDirection(hook?.artDirection) ? TITLE_DIRECTIONS[hook.artDirection].enterMs : 240;
}

export function resolvedTitleFont(hook: HeadlineHookConfig): HeadlineHookFontFamily {
  return hook.fontFamily ?? (isTitleDirection(hook.artDirection)
    ? TITLE_DIRECTIONS[hook.artDirection].font : DEFAULT_HEADLINE_HOOK_FONT);
}

export const MIN_HEADLINE_HOOK_DURATION_MS = 3_000;
export const MAX_HEADLINE_HOOK_DURATION_MS = 20_000;
export const MIN_SMART_DEFAULT_HEADLINE_CLIP_MS = 8_000;
export const SMART_DEFAULT_HEADLINE_DURATION_MS = 3_000;
/** A title needs this long to be read, whatever the first shot does. */
export const MIN_OPENING_TITLE_MS = 1_600;
export const MAX_OPENING_TITLE_MS = 6_500;
export const SMART_DEFAULT_HEADLINE_MAX_CLIP_SHARE = 0.35;
export const MAX_SMART_DEFAULT_HEADLINE_CHARS = 36;
export const MAX_AUTO_HEADLINE_HOOK_CHARS = 44;
export const MIN_HEADLINE_HOOK_TOP_PERCENT = 10;
export const MAX_HEADLINE_HOOK_TOP_PERCENT = 42;
export const MAX_HEADLINE_HOOK_CHARS = 64;
export const MAX_HEADLINE_HOOK_SUBHEAD_CHARS = 90;
export const DEFAULT_HEADLINE_HOOK_PRESET: HeadlineHookPreset = "viral";
export const DEFAULT_HEADLINE_HOOK_TOP_PERCENT = 20;
export const DEFAULT_HEADLINE_HOOK_FONT: HeadlineHookFontFamily = "Kanit";
export const MIN_HEADLINE_HOOK_FONT_SIZE = 52;
export const MAX_HEADLINE_HOOK_FONT_SIZE = 120;
export const MIN_HEADLINE_HOOK_SUBHEAD_FONT_SIZE = 32;
export const MAX_HEADLINE_HOOK_SUBHEAD_FONT_SIZE = 88;

/** The canvas every px-based headline field (`offsetPx` on input) is expressed against. */
export const HEADLINE_HOOK_CANVAS_WIDTH_PX = 1080;
export const HEADLINE_HOOK_CANVAS_HEIGHT_PX = 1920;

export const MIN_HEADLINE_HOOK_OFFSET_PERCENT = 0;
export const MAX_HEADLINE_HOOK_OFFSET_PERCENT = 100;

/** Never closer than this to the very top/bottom edge of the canvas (the horizontal equivalent
 *  — `left/right: 6%` — already guards `HeadlineHookOverlay`/`HeadlineHookPreview`). */
export const HEADLINE_HOOK_SAFE_AREA_PERCENT = 4;
/** Generous half-height reserve (% of canvas height) for the headline's own text block, so the
 *  clamp below never lets its box crowd the canvas edge or the subtitle band. */
export const HEADLINE_HOOK_HALF_HEIGHT_PERCENT = 9;
/** Generous half-height reserve (% of canvas height) around the subtitle's own vertical
 *  position — the "subtitle band" `clampHeadlineHookCenterPercent` keeps the headline out of.
 *  Deliberately generous (covers a 2–3 line card at the largest allowed subtitle font) rather
 *  than exact, since the real card height depends on text length/wrapping too. */
export const SUBTITLE_BAND_HALF_HEIGHT_PERCENT = 10;
/** `DEFAULT_V2_SUB.verticalPos` (subtitle-style.ts) duplicated as a literal to avoid a circular
 *  import. Used only as the subtitle band reference when a caller normalizes a headline without
 *  the project's actual subtitle position at hand — keep in sync if that default ever changes. */
const DEFAULT_SUBTITLE_VERTICAL_POS_FOR_CLAMP = 82;

const clamp = (value: number, min: number, max: number) =>
  Math.min(max, Math.max(min, value));

const finiteOr = (value: unknown, fallback: number) =>
  typeof value === "number" && Number.isFinite(value) ? value : fallback;

function truncateCodePoints(value: string, maxChars: number): string {
  const chars = Array.from(value);
  return chars.length <= maxChars ? value : chars.slice(0, maxChars).join("").trimEnd();
}
export function sanitizeHeadlineHookText(
  value: unknown,
  opts: { maxChars: number; maxLines: number },
): string {
  if (typeof value !== "string") return "";
  const cleaned = sanitizeSubtitleDisplayText(value);
  if (!cleaned) return "";
  const lines = cleaned
    .split("\n")
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .slice(0, opts.maxLines);
  return truncateCodePoints(lines.join("\n"), opts.maxChars);
}

/** Keep a controlled text field editable while still enforcing its structural
 * limits. Persist/render boundaries use `sanitizeHeadlineHookText`; the draft
 * variant deliberately preserves whitespace exactly as the browser produced
 * it so React never rewrites the value and moves a mid-sentence caret. */
function sanitizeHeadlineHookDraftText(
  value: unknown,
  opts: { maxChars: number; maxLines: number },
): string {
  if (typeof value !== "string") return "";
  const draft = value
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .slice(0, opts.maxLines)
    .join("\n");
  return Array.from(draft).slice(0, opts.maxChars).join("");
}

export function isHeadlineHookPreset(value: unknown): value is HeadlineHookPreset {
  return typeof value === "string"
    && HEADLINE_HOOK_PRESETS.some((preset) => preset === value);
}

function isHeadlineHookFontFamily(value: unknown): value is HeadlineHookFontFamily {
  return typeof value === "string"
    && HEADLINE_HOOK_FONTS.some((font) => font.value === value);
}

function isHeadlineHookFontWeight(value: unknown): value is HeadlineHookFontWeight {
  return typeof value === "number"
    && HEADLINE_HOOK_FONT_WEIGHTS.some((weight) => weight === value);
}

export function headlineHookFontCssFamily(value: HeadlineHookFontFamily | null | undefined): string {
  return HEADLINE_HOOK_FONTS.find((font) => font.value === value)?.cssFamily
    ?? HEADLINE_HOOK_FONTS[0].cssFamily;
}

export function clampHeadlineHookFontSize(value: number): number {
  return Math.round(clamp(value, MIN_HEADLINE_HOOK_FONT_SIZE, MAX_HEADLINE_HOOK_FONT_SIZE));
}

export function clampHeadlineHookSubheadFontSize(value: number): number {
  return Math.round(clamp(
    value,
    MIN_HEADLINE_HOOK_SUBHEAD_FONT_SIZE,
    MAX_HEADLINE_HOOK_SUBHEAD_FONT_SIZE,
  ));
}

export function headlineHookFontWeights(
  value: HeadlineHookFontWeight | null | undefined,
): { headline: number; subheadline: number } {
  if (value === 400) return { headline: 400, subheadline: 400 };
  if (value === 600) return { headline: 600, subheadline: 600 };
  return { headline: 900, subheadline: 800 };
}

/**
 * Default headline hold by final clip length:
 * - under 30s: 25% of the clip, clamped to 3–8s
 * - up to 60s: 10s
 * - up to 120s: 15s
 * - longer clips: 20s
 */
export function autoHeadlineHookDurationMs(totalDurationMs: number): number {
  const total = Math.max(1_000, finiteOr(totalDurationMs, 60_000));
  if (total < 30_000) {
    return Math.round(clamp(total * 0.25, MIN_HEADLINE_HOOK_DURATION_MS, 8_000));
  }
  if (total <= 60_000) return Math.min(10_000, total);
  if (total <= 120_000) return 15_000;
  return 20_000;
}

export function clampHeadlineHookDurationMs(value: number, totalDurationMs: number): number {
  const total = Math.max(1_000, finiteOr(totalDurationMs, 60_000));
  const maximum = Math.min(MAX_HEADLINE_HOOK_DURATION_MS, total);
  const smartCapFloor = total >= MIN_SMART_DEFAULT_HEADLINE_CLIP_MS
    ? Math.min(MIN_HEADLINE_HOOK_DURATION_MS, Math.floor(total * SMART_DEFAULT_HEADLINE_MAX_CLIP_SHARE))
    : MIN_HEADLINE_HOOK_DURATION_MS;
  const minimum = Math.min(smartCapFloor, maximum);
  return Math.round(clamp(finiteOr(value, autoHeadlineHookDurationMs(total)), minimum, maximum));
}

/**
 * EP5 #13: keeps the headline's own reserved band off both the subtitle's reserved band and the
 * very top/bottom edge of the canvas. `centerPercent` and the result are both "% from the top
 * edge of the canvas to the headline's vertical center" — the same meaning `topPercent` always
 * had. `anchor` only decides which side the clamp prefers to push towards when the requested
 * position overlaps the subtitle band; the physical result is identical either way once pushed
 * to the limit, since both anchors are clamping the same rectangle.
 */
export function clampHeadlineHookCenterPercent(
  centerPercent: number,
  anchor: HeadlineHookAnchor,
  subtitleVerticalPos: number = DEFAULT_SUBTITLE_VERTICAL_POS_FOR_CLAMP,
): number {
  const safeSubtitlePos = clamp(
    finiteOr(subtitleVerticalPos, DEFAULT_SUBTITLE_VERTICAL_POS_FOR_CLAMP),
    0,
    100,
  );
  const lo = Math.min(
    HEADLINE_HOOK_SAFE_AREA_PERCENT + HEADLINE_HOOK_HALF_HEIGHT_PERCENT,
    100 - HEADLINE_HOOK_SAFE_AREA_PERCENT - HEADLINE_HOOK_HALF_HEIGHT_PERCENT,
  );
  const hi = Math.max(
    HEADLINE_HOOK_SAFE_AREA_PERCENT + HEADLINE_HOOK_HALF_HEIGHT_PERCENT,
    100 - HEADLINE_HOOK_SAFE_AREA_PERCENT - HEADLINE_HOOK_HALF_HEIGHT_PERCENT,
  );
  let next = clamp(finiteOr(centerPercent, DEFAULT_HEADLINE_HOOK_TOP_PERCENT), lo, hi);

  const subTop = safeSubtitlePos - SUBTITLE_BAND_HALF_HEIGHT_PERCENT;
  const subBottom = safeSubtitlePos + SUBTITLE_BAND_HALF_HEIGHT_PERCENT;
  const overlapsBand = next + HEADLINE_HOOK_HALF_HEIGHT_PERCENT > subTop
    && next - HEADLINE_HOOK_HALF_HEIGHT_PERCENT < subBottom;
  if (overlapsBand) {
    const above = subTop - HEADLINE_HOOK_HALF_HEIGHT_PERCENT;
    const below = subBottom + HEADLINE_HOOK_HALF_HEIGHT_PERCENT;
    const aboveOk = above >= lo;
    const belowOk = below <= hi;
    if (anchor === "bottom" && aboveOk) next = clamp(above, lo, hi);
    else if (belowOk) next = clamp(below, lo, hi);
    else if (aboveOk) next = clamp(above, lo, hi);
    // else: the safe area is too narrow to clear the band at all with these constants — keep
    // the safe-area clamp already applied above as the best-effort fallback.
  }
  return Math.round(next);
}

/** The offset-from-anchor-edge (%) implied by `hook`, whether it was set through the new
 *  `anchor`/`offsetPercent` fields or is still a legacy `topPercent`-only headline. Shared by the
 *  web controls/preview so both read and write the one number the renderer will apply. */
export function headlineHookOffsetPercent(hook: HeadlineHookConfig): number {
  if (typeof hook.offsetPercent === "number" && Number.isFinite(hook.offsetPercent)) {
    return hook.offsetPercent;
  }
  return hook.anchor === "bottom" ? 100 - hook.topPercent : hook.topPercent;
}

export function validHeadlineTiming(input: { startMs?: unknown; wholeClip?: unknown }): boolean {
  return (input.startMs === undefined || (typeof input.startMs === "number" && Number.isSafeInteger(input.startMs) && input.startMs >= 0))
    && (input.wholeClip === undefined || typeof input.wholeClip === "boolean");
}

/** Preserve the chosen length when a card is moved past the last possible start.
 * A project can be read without its clip. In that case keep both edges until binding. */
export function headlineTiming(hook: { startMs?: number; durationMs: number; wholeClip?: boolean }, totalDurationMs: number) {
  const total = Math.max(1, Math.round(totalDurationMs));
  if (hook.wholeClip) return { startMs: 0, durationMs: total };
  const durationMs = Math.min(total, clampHeadlineHookDurationMs(hook.durationMs, total));
  return { startMs: clamp(hook.startMs ?? 0, 0, total - durationMs), durationMs };
}

/** The title has a place of its own on the time line: it starts later, or stays for the whole clip. */
export const isTimedHeadline = (hook: { startMs?: number; wholeClip?: boolean } | null | undefined): boolean =>
  Boolean(hook?.startMs || hook?.wholeClip);

/** The clip length a title is measured with. A timed one may stand over the held end too, by the frames of the file. */
export function headlineClipMs(
  hook: { startMs?: number; wholeClip?: boolean } | null | undefined, durationMs: number, tailHoldMs: number,
): number {
  if (!isTimedHeadline(hook)) return durationMs;
  return Math.round((Math.round(durationMs * 30 / 1000) + Math.round(clampTailHoldMs(tailHoldMs) * 30 / 1000)) * 1000 / 30);
}

/**
 * Where a hand puts the title: its start, its end, or all of it. `clip`: its length without the held end. One that starts
 * with the clip ends inside the film, a later one may stand over the held end too.
 */
export function moveHeadlineTime(
  { startMs, endMs }: { startMs: number; endMs: number }, part: "start" | "end" | "whole", toMs: number,
  clip: { durationMs: number; tailHoldMs: number },
): { startMs: number; endMs: number } {
  if (part === "end" && !startMs) return { startMs, endMs: clampHeadlineHookDurationMs(toMs, clip.durationMs) };
  const total = headlineClipMs({ startMs: 1 }, clip.durationMs, clip.tailHoldMs);
  const length = (ms: number) => clampHeadlineHookDurationMs(ms, total);
  if (part === "end") return { startMs, endMs: startMs + Math.min(length(toMs - startMs), total - startMs) };
  if (part === "start") return { startMs: clamp(Math.round(toMs), Math.max(0, endMs - length(total)), Math.max(0, endMs - length(0))), endMs };
  const own = length(endMs - startMs);
  const from = clamp(Math.round(toMs), 0, total - own);
  return { startMs: from, endMs: from + own };
}

export type HeadlineTime = Pick<HeadlineHookConfig, "startMs" | "durationMs" | "timeChosen">;

/**
 * What a change means for the time of the title. A start or a length of its own ends "the whole clip", and switching that
 * off brings back `before`, the time it had until then. Null: nobody knows, so it gets the usual opening time.
 */
export function headlineTimePatch(
  patch: Partial<HeadlineHookConfig>, current: HeadlineHookConfig, before: HeadlineTime | null,
): Partial<HeadlineHookConfig> {
  if (patch.wholeClip) return { ...patch, startMs: undefined };
  const own = patch.startMs !== undefined || patch.durationMs !== undefined;
  const chosen = patch.startMs !== undefined && !("timeChosen" in patch) ? { timeChosen: true as const } : {};
  if (!current.wholeClip || !(own || "wholeClip" in patch)) return { ...patch, ...chosen };
  return {
    startMs: before?.startMs, durationMs: before?.durationMs, timeChosen: before?.timeChosen,
    ...patch, ...chosen, wholeClip: undefined,
  };
}

export function headlineStartFrame(hook: { startMs?: number; wholeClip?: boolean } | null | undefined, fps: number) {
  return hook?.startMs && !hook.wholeClip ? Math.ceil(hook.startMs * fps / 1000) : 0;
}

/** Reads before a base clip is available must not move a title to the
 * default one-minute boundary or turn a whole-clip duration into a day. */
export function savedHeadlineHook(value: unknown, fallbackMs = 60_000, verticalPos?: number) {
  const hook = value as Partial<HeadlineHookConfig> | null;
  const duration = hook?.wholeClip && typeof hook.durationMs === "number" && Number.isFinite(hook.durationMs)
    ? clamp(hook.durationMs, 1, 86_400_000) : hook?.startMs ? 86_400_000 : fallbackMs;
  const normalized = normalizeHeadlineHook(value, duration, verticalPos);
  // At 8s the smart minimum is 2800ms. A placeholder duration must not
  // stretch this saved choice before it can be bound to the actual clip.
  if (normalized?.startMs && typeof hook?.durationMs === "number" && hook.durationMs < MIN_HEADLINE_HOOK_DURATION_MS) {
    normalized.durationMs = clampHeadlineHookDurationMs(hook.durationMs, MIN_SMART_DEFAULT_HEADLINE_CLIP_MS);
  }
  return normalized;
}

export function normalizeHeadlineHook(
  value: unknown,
  totalDurationMs = 60_000,
  subtitleVerticalPos?: number,
): HeadlineHookConfig | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const input = value as Record<string, unknown>;
  if (!validHeadlineTiming(input)) return null;
  const headline = sanitizeHeadlineHookText(input.headline, {
    maxChars: MAX_HEADLINE_HOOK_CHARS,
    maxLines: 2,
  });
  const subheadline = sanitizeHeadlineHookText(input.subheadline, {
    maxChars: MAX_HEADLINE_HOOK_SUBHEAD_CHARS,
    maxLines: 1,
  });

  // EP5 #13: `anchor`/`offsetPx`/`offsetPercent` are the new position fields. Absent all three,
  // `topPercent` alone is authoritative and keeps its original hard-coded 10–42 clamp exactly —
  // old headlines with none of these fields render exactly as today. `offsetPx` is in px of the
  // 1080×1920 canvas and is converted to `offsetPercent` immediately; only the percent form is
  // ever stored, so a later patch can never leave a stale px/percent pair out of sync.
  const offsetPxInput = typeof input.offsetPx === "number" && Number.isFinite(input.offsetPx)
    ? input.offsetPx
    : undefined;
  const offsetPercentInput = typeof input.offsetPercent === "number" && Number.isFinite(input.offsetPercent)
    ? input.offsetPercent
    : undefined;
  const hasNewPositionFields = input.anchor !== undefined
    || offsetPxInput !== undefined
    || offsetPercentInput !== undefined;

  let topPercent: number;
  let anchor: HeadlineHookAnchor | undefined;
  let offsetPercent: number | undefined;

  if (!hasNewPositionFields) {
    topPercent = Math.round(clamp(
      finiteOr(input.topPercent, DEFAULT_HEADLINE_HOOK_TOP_PERCENT),
      MIN_HEADLINE_HOOK_TOP_PERCENT,
      MAX_HEADLINE_HOOK_TOP_PERCENT,
    ));
  } else {
    anchor = input.anchor === "bottom" ? "bottom" : "top";
    const requestedOffsetPercent = offsetPxInput !== undefined
      ? (offsetPxInput / HEADLINE_HOOK_CANVAS_HEIGHT_PX) * 100
      : offsetPercentInput !== undefined
        ? offsetPercentInput
        : DEFAULT_HEADLINE_HOOK_TOP_PERCENT;
    const clampedRequested = clamp(
      requestedOffsetPercent,
      MIN_HEADLINE_HOOK_OFFSET_PERCENT,
      MAX_HEADLINE_HOOK_OFFSET_PERCENT,
    );
    const rawCenterPercent = anchor === "bottom" ? 100 - clampedRequested : clampedRequested;
    // A title placed by `positionOpeningTitle` has no caption under it while it is there.
    const isPlaced = typeof input.leadText === "string" && input.placedTop === Math.round(rawCenterPercent);
    topPercent = clampHeadlineHookCenterPercent(rawCenterPercent, anchor, isPlaced ? 100 : subtitleVerticalPos);
    offsetPercent = Math.round(anchor === "bottom" ? 100 - topPercent : topPercent);
  }

  const requested = finiteOr(input.durationMs, autoHeadlineHookDurationMs(totalDurationMs));
  const timed = Boolean(input.startMs || input.wholeClip);
  const { startMs, durationMs } = timed
    ? headlineTiming({ durationMs: requested, startMs: input.startMs as number | undefined, wholeClip: input.wholeClip === true }, totalDurationMs)
    : { startMs: 0, durationMs: clampHeadlineHookDurationMs(requested, totalDurationMs) };
  return {
    enabled: input.enabled === true && headline.length > 0,
    headline,
    ...(subheadline ? { subheadline } : {}),
    durationMs,
    ...(startMs ? { startMs } : {}),
    ...(input.wholeClip === true ? { wholeClip: true } : {}),
    ...(input.timeChosen === true ? { timeChosen: true as const } : {}),
    ...lookField(input.look),
    ...(isTitleDirection(input.artDirection) ? { artDirection: input.artDirection } : {}),
    preset: isHeadlineHookPreset(input.preset)
      ? input.preset
      : DEFAULT_HEADLINE_HOOK_PRESET,
    ...(input.presetChosen === true ? { presetChosen: true as const } : {}),
    topPercent,
    ...(anchor ? { anchor } : {}),
    ...(offsetPercent !== undefined ? { offsetPercent } : {}),
    ...(isHeadlineHookFontFamily(input.fontFamily)
      ? { fontFamily: input.fontFamily }
      : {}),
    ...(typeof input.fontSize === "number" && Number.isFinite(input.fontSize)
      ? { fontSize: clampHeadlineHookFontSize(input.fontSize) }
      : {}),
    ...(isHeadlineHookFontWeight(input.fontWeight)
      ? { fontWeight: input.fontWeight }
      : {}),
    ...(typeof input.subheadlineFontSize === "number" && Number.isFinite(input.subheadlineFontSize)
      ? { subheadlineFontSize: clampHeadlineHookSubheadFontSize(input.subheadlineFontSize) }
      : {}),
    ...(input.headlineFromScript === true && headline.length === 0
      ? { headlineFromScript: true as const }
      : {}),
    ...openingTitleFields(input, headline, durationMs, topPercent),
  };
}

/** The standard opening beat that nobody set: a title from the script then leaves with its last word. */
export function followsVoice(hook: { typed?: unknown; timeChosen?: unknown }, durationMs: number): boolean {
  return hook.typed !== true && hook.timeChosen !== true && durationMs === SMART_DEFAULT_HEADLINE_DURATION_MS;
}

/** The longer time a style brings for a title it holds low over a presenter. */
const LOW_TITLE_DURATION_MS = 3_500;

/** A title in that place and time, which nobody set: it leaves with the shot it was placed for. */
export function followsShot(hook: { typed?: unknown; timeChosen?: unknown; preset?: unknown }, durationMs: number): boolean {
  return hook.typed !== true && hook.timeChosen !== true && hook.preset === "viral" && durationMs === LOW_TITLE_DURATION_MS;
}

/** A title taken from the script, with the words it was given there. */
export const isScriptTitle = (hook: Partial<HeadlineHookConfig>) => hook.leadText !== undefined && !hook.typed;

/** The time of a title nobody set one for: with the voice for a title from the script, else by the length of the clip. */
export function automaticTitleTime(
  hook: HeadlineHookConfig, totalDurationMs: number,
): Pick<HeadlineHookConfig, "durationMs" | "timeChosen" | "startMs" | "wholeClip"> {
  const durationMs = isScriptTitle(hook) ? SMART_DEFAULT_HEADLINE_DURATION_MS : autoHeadlineHookDurationMs(totalDurationMs);
  return { durationMs: clampHeadlineHookDurationMs(durationMs, totalDurationMs), timeChosen: undefined,
    ...(isTimedHeadline(hook) ? { startMs: undefined, wholeClip: undefined } : {}) };
}

/**
 * The time a saved style, or the title that was there before, hands on. It counts as set by somebody
 * when it was so there, or when the title already had that same time from somebody.
 */
export function timeOfStyle(
  style: { durationMs: number; timeChosen?: true },
  current?: Partial<HeadlineHookConfig> | null,
): Pick<HeadlineHookConfig, "durationMs" | "timeChosen" | "wholeClip" | "startMs"> {
  const { durationMs } = style;
  return {
    durationMs: current?.wholeClip ? current.durationMs ?? durationMs : durationMs,
    timeChosen: style.timeChosen ?? (current?.durationMs === durationMs ? current.timeChosen : undefined),
    ...(current?.startMs ? { startMs: current.startMs } : {}),
    ...(current?.wholeClip ? { wholeClip: true } : {}),
  };
}

const isHexColor = (value: unknown): value is string => typeof value === "string" && /^#[0-9a-f]{6}$/iu.test(value);

/** What only a title taken from the script carries. */
function openingTitleFields(
  input: Record<string, unknown>,
  headline: string,
  durationMs: number,
  topPercent: number,
): Pick<HeadlineHookConfig, "leadText" | "typed" | "asked" | "paperInk" | "accent" | "leaveAtMs" | "shade" | "placedTop"> {
  if (typeof input.leadText !== "string" || !headline.trim()) return {};
  const lead = input.leadText.replace(/\s+/gu, " ").trim();
  // Edited words no longer open with the old lead: the whole title is the key line then.
  const leadText = headline.startsWith(lead) && headline.slice(lead.length).trim() ? lead : "";
  return {
    leadText,
    ...(input.typed === true ? { typed: true as const } : {}),
    ...(input.asked === true ? { asked: true as const } : {}),
    ...(isHexColor(input.paperInk) ? { paperInk: input.paperInk } : {}),
    ...(isHexColor(input.accent) ? { accent: input.accent } : {}),
    ...(input.shade === true ? { shade: true as const } : {}),
    // Only the standard opening beat follows the voice. A chosen duration stays as chosen.
    ...(!input.startMs && !input.wholeClip && typeof input.leaveAtMs === "number"
      && (followsVoice(input, durationMs) || (followsShot(input, durationMs) && input.leaveAtMs < durationMs))
      && input.leaveAtMs >= MIN_OPENING_TITLE_MS && input.leaveAtMs <= MAX_OPENING_TITLE_MS
      ? { leaveAtMs: Math.round(input.leaveAtMs) } : {}),
    ...(input.placedTop === topPercent ? { placedTop: topPercent } : {}),
  };
}

/** Normalize non-text settings for live editor state without trimming the
 * whitespace the creator just typed. Render/API boundaries and draft reloads
 * still call `normalizeHeadlineHook`, so durable output remains canonical. */
export function normalizeHeadlineHookDraft(
  value: unknown,
  totalDurationMs = 60_000,
  subtitleVerticalPos?: number,
): HeadlineHookConfig | null {
  const normalized = normalizeHeadlineHook(value, totalDurationMs, subtitleVerticalPos);
  if (!normalized || !value || typeof value !== "object" || Array.isArray(value)) return normalized;
  const input = value as Record<string, unknown>;
  const headline = sanitizeHeadlineHookDraftText(input.headline, {
    maxChars: MAX_HEADLINE_HOOK_CHARS,
    maxLines: 2,
  });
  const subheadline = sanitizeHeadlineHookDraftText(input.subheadline, {
    maxChars: MAX_HEADLINE_HOOK_SUBHEAD_CHARS,
    maxLines: 1,
  });
  const { subheadline: _normalizedSubheadline, ...withoutSubheadline } = normalized;
  return {
    ...withoutSubheadline,
    enabled: input.enabled === true && headline.trim().length > 0,
    headline,
    ...(subheadline.length > 0 ? { subheadline } : {}),
  };
}

/** The words and the two lines of an automatic title. Web and MCP both come here. */
export function scriptHeadline(sourceText: string): { headline: string; leadText?: string } {
  const { text, lead = "" } = openingTitle(sourceText);
  return text ? { headline: text, leadText: lead } : { headline: "" };
}

/** The words of an automatic title from before looks were numbered: the first sentence, cut to size. */
function firstLookHeadline(sourceText: string): string {
  const plain = sourceText.replace(/[#*_`>]+/g, " ").replace(/\s+/g, " ").trim();
  const sentence = plain.split(/(?<=[.!?…ฯ])\s+/u)[0] ?? plain;
  return firstLookExcerpt(sentence, MAX_AUTO_HEADLINE_HOOK_CHARS);
}

function firstLookExcerpt(text: string, maxChars: number): string {
  return withLookText(undefined, () => truncateAtWordBoundary(text, maxChars, "message"));
}

export function createDefaultHeadlineHook(
  sourceText: string,
  totalDurationMs: number,
): HeadlineHookConfig {
  const { headline, leadText } = scriptHeadline(sourceText);
  return {
    enabled: headline.length > 0,
    headline,
    durationMs: autoHeadlineHookDurationMs(totalDurationMs),
    preset: DEFAULT_HEADLINE_HOOK_PRESET,
    look: CURRENT_LOOK,
    topPercent: DEFAULT_HEADLINE_HOOK_TOP_PERCENT,
    ...(leadText === undefined ? {} : { leadText }),
  };
}

function firstLookDefault(sourceText: string, totalDurationMs: number): HeadlineHookConfig {
  const headline = firstLookHeadline(sourceText);
  return {
    enabled: headline.length > 0,
    headline,
    durationMs: autoHeadlineHookDurationMs(totalDurationMs),
    preset: DEFAULT_HEADLINE_HOOK_PRESET,
    topPercent: DEFAULT_HEADLINE_HOOK_TOP_PERCENT,
  };
}

/** Somebody chose a style for the title, the one it has included. New words are not a choice of style. */
export function isTitleStylePick(patch: Partial<HeadlineHookConfig>): boolean {
  return Boolean(patch.preset || patch.artDirection);
}

/**
 * When a creator explicitly toggles the Headline Hook ON (`patch.enabled === true`)
 * while the current draft headline is blank, seed the headline from the script/transcript
 * fallback so `normalizeHeadlineHookDraft` does not silently force `enabled` back to `false`.
 */
export function applyHeadlineHookPatchWithFallback(
  current: HeadlineHookConfig,
  patch: Partial<HeadlineHookConfig>,
  sourceText: string,
  totalDurationMs: number,
): HeadlineHookConfig {
  const merged: HeadlineHookConfig = { ...current, ...patch };
  // A manual preset replaces the template layout even if its fallback preset is the same.
  if (patch.preset && !patch.artDirection) delete merged.artDirection;
  if ("look" in patch ? isCurrentLook(patch.look) : isTitleStylePick(patch)) merged.look = CURRENT_LOOK;
  // A style saved before looks were numbered brings its own drawing along.
  else if ("look" in patch) {
    delete merged.look;
    delete merged.leadText;
  }
  // A template names its layout next to the preset, and undo hands back a whole title. A person only picks the preset.
  if (patch.preset && !("artDirection" in patch) && !("look" in patch)) merged.presetChosen = hasCurrentTitleLook(merged) || undefined;
  if (patch.headline?.trim() && patch.headline !== current.headline && !("typed" in patch)) merged.typed = true;
  if (patch.durationMs !== undefined && patch.durationMs !== current.durationMs && !("timeChosen" in patch)) merged.timeChosen = true;
  if (patch.enabled === true && !current.enabled && !isTitleStylePick(patch)) merged.asked = true;
  else if (patch.enabled === false && !("asked" in patch)) delete merged.asked;
  if (patch.enabled === true && !merged.headline.trim()) {
    const current = hasCurrentTitleLook(merged);
    const fallback = current ? createDefaultHeadlineHook(sourceText, totalDurationMs) : firstLookDefault(sourceText, totalDurationMs);
    if (fallback.headline) {
      merged.headline = fallback.headline;
      if (current) merged.leadText = fallback.leadText;
      delete merged.typed;
    } else if (!isTitleStylePick(patch)) {
      // No safe short title in this script, but somebody switched one on: give them words to edit.
      merged.headline = firstLookHeadline(sourceText);
      if (merged.headline) delete merged.typed;
    }
  }
  return merged;
}

/**
 * Gives a headline that is still waiting for its text (`headlineFromScript`) the first line of
 * the script and turns it on, keeping the style it was applied with. Any other headline —
 * including one the creator cleared — is returned untouched, as is a waiting one while the
 * script is still empty.
 */
export function fillHeadlineFromScript(
  hook: HeadlineHookConfig,
  sourceText: string,
  totalDurationMs = 60_000,
  subtitleVerticalPos?: number,
): HeadlineHookConfig {
  if (!hook.headlineFromScript || hook.headline.trim()) return hook;
  const title = hasCurrentTitleLook(hook) ? scriptHeadline(sourceText) : { headline: firstLookHeadline(sourceText) };
  if (!title.headline) return hook;
  return normalizeHeadlineHook(
    { ...hook, ...title, enabled: true },
    totalDurationMs,
    subtitleVerticalPos,
  ) ?? hook;
}

/** Optional draft fields must be omitted because editor autosave accepts JSON values only. */
export function headlineHookDraftFragment(
  hook: HeadlineHookConfig | null | undefined,
): { headlineHook?: HeadlineHookConfig } {
  return hook ? { headlineHook: hook } : {};
}

export function headlineHookEndMs(
  hook: HeadlineHookConfig | null | undefined,
  totalDurationMs: number,
): number {
  if (!hook?.enabled || !hook.headline.trim()) return 0;
  if (hook.startMs || hook.wholeClip) {
    const time = headlineTiming(hook, totalDurationMs);
    return time.startMs + time.durationMs;
  }
  const endMs = clampHeadlineHookDurationMs(hook.durationMs, totalDurationMs);
  return hook.leaveAtMs === undefined ? endMs : Math.min(hook.leaveAtMs, Math.max(endMs, finiteOr(totalDurationMs, 0)));
}

export function isHeadlineHookActive(
  hook: HeadlineHookConfig | null | undefined,
  timeMs: number,
  totalDurationMs: number,
): boolean {
  const endMs = headlineHookEndMs(hook, totalDurationMs);
  return endMs > 0 && timeMs >= (hook?.startMs ? headlineTiming(hook, totalDurationMs).startMs : 0) && timeMs < endMs;
}

/** Keeps source captions immutable while clipping only their visible overlay span. */
export function visibleCaptionRangeAfterHeadline(
  caption: { startMs: number; endMs: number },
  hook: HeadlineHookConfig | null | undefined,
  totalDurationMs: number,
): { startMs: number; endMs: number } | null {
  if (hook?.wholeClip) return caption;
  if (hook?.enabled && hook.startMs) {
    const { startMs } = headlineTiming(hook, totalDurationMs);
    if (caption.startMs < startMs) return { ...caption, endMs: Math.min(caption.endMs, startMs) };
  }
  const hookEnd = headlineHookEndMs(hook, totalDurationMs);
  const startMs = Math.max(caption.startMs, hookEnd);
  if (caption.endMs <= startMs) return null;
  return { startMs, endMs: caption.endMs };
}

export function headlineHookEndFrame(
  hook: HeadlineHookConfig | null | undefined,
  fps: number,
  totalFrames: number,
): number {
  if (hook?.enabled && hook.wholeClip && hook.headline.trim()) return totalFrames;
  if (hook?.startMs) return Math.min(totalFrames, Math.ceil(headlineHookEndMs(hook, totalFrames * 1000 / fps) * fps / 1000));
  const safeFps = Number.isFinite(fps) && fps > 0 ? fps : 30;
  const totalMs = Math.max(1_000, (Math.max(1, totalFrames) / safeFps) * 1_000);
  return Math.min(totalFrames, Math.round((headlineHookEndMs(hook, totalMs) / 1_000) * safeFps));
}

export function normalizeHeadlineHookSuggestions(value: unknown): HeadlineHookSuggestion[] {
  if (!value || typeof value !== "object" || Array.isArray(value)) return [];
  const items = (value as { suggestions?: unknown }).suggestions;
  if (!Array.isArray(items)) return [];

  const unique = new Set<string>();
  const out: HeadlineHookSuggestion[] = [];
  for (const item of items) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const candidate = item as Record<string, unknown>;
    const headline = sanitizeHeadlineHookText(candidate.headline, {
      maxChars: MAX_HEADLINE_HOOK_CHARS,
      maxLines: 2,
    });
    const boundedHeadline = truncateAtWordBoundary(headline, MAX_AUTO_HEADLINE_HOOK_CHARS);
    if (!boundedHeadline) continue;
    const key = boundedHeadline.toLocaleLowerCase("th-TH");
    if (unique.has(key)) continue;
    unique.add(key);
    const subheadline = sanitizeHeadlineHookText(candidate.subheadline, {
      maxChars: MAX_HEADLINE_HOOK_SUBHEAD_CHARS,
      maxLines: 1,
    });
    out.push({ headline: boundedHeadline, ...(subheadline ? { subheadline } : {}) });
    if (out.length === 3) break;
  }
  return out;
}

export function headlineHookFontSizes(
  headline: string,
  fontSize?: number,
  subheadlineFontSize?: number,
): { headline: number; subheadline: number } {
  const longestLine = Math.max(...headline.split("\n").map((line) => Array.from(line).length), 0);
  const autoHeadlineSize = longestLine <= 22 ? 96
    : longestLine <= 32 ? 84
      : longestLine <= 44 ? 72
        : 58;
  const headlineSize = typeof fontSize === "number" && Number.isFinite(fontSize)
    ? clampHeadlineHookFontSize(fontSize)
    : autoHeadlineSize;
  const resolvedSubheadlineSize = typeof subheadlineFontSize === "number" && Number.isFinite(subheadlineFontSize)
    ? clampHeadlineHookSubheadFontSize(subheadlineFontSize)
    : Math.max(42, Math.round(headlineSize * 0.62));
  return { headline: headlineSize, subheadline: resolvedSubheadlineSize };
}

export type InitialHeadlineHookJobInput = {
  look?: unknown;
  headlineHook?: HeadlineHookConfig | string | unknown;
  headlineHookSubtext?: string | unknown;
  headlineHookStyle?: string | unknown;
  headlineHookDurationMs?: number | unknown;
  visualHook?: string | unknown;
  visualHookStyle?: string | unknown;
};

/**
 * Resolves a first-3-second visual hook (`HeadlineHookConfig`) from either an already-structured
 * `headlineHook` object or flat MCP job creation fields (`headlineHook` / `visualHook`,
 * `headlineHookSubtext`, `headlineHookStyle` / `visualHookStyle`, `headlineHookDurationMs`).
 * Defaults `durationMs` to 3000ms (0–3s hook window) when not specified on flat inputs.
 * A job with a saved caption design gets its title in the look of that design.
 */
export function resolveInitialHeadlineHookFromJobInput(
  input: InitialHeadlineHookJobInput | Record<string, unknown> | null | undefined,
  totalDurationMs = 60_000,
  subtitleVerticalPos?: number,
  transcript?: string,
): HeadlineHookConfig | undefined {
  const title = readJobTitle(input, totalDurationMs, subtitleVerticalPos, transcript);
  const design = (input as { subtitleDesign?: { look?: unknown } } | null | undefined)?.subtitleDesign;
  return design ? titleInLook(title, design.look) : title;
}

function readJobTitle(
  input: InitialHeadlineHookJobInput | Record<string, unknown> | null | undefined,
  totalDurationMs: number,
  subtitleVerticalPos?: number,
  transcript?: string,
): HeadlineHookConfig | undefined {
  if (!input || typeof input !== "object") return undefined;
  if (typeof input.headlineHook === "object" && input.headlineHook !== null) {
    const hook = normalizeHeadlineHook(input.headlineHook, totalDurationMs, subtitleVerticalPos);
    return hook && transcript
      ? fillHeadlineFromScript(hook, transcript, totalDurationMs, subtitleVerticalPos)
      : hook ?? undefined;
  }
  const rawHeadline = typeof input.headlineHook === "string" && input.headlineHook.trim().length > 0
    ? input.headlineHook
    : typeof input.visualHook === "string" && input.visualHook.trim().length > 0
      ? input.visualHook
      : "";
  if (!rawHeadline) return undefined;

  const rawStyle = input.headlineHookStyle ?? input.visualHookStyle;
  const preset: HeadlineHookPreset = isHeadlineHookPreset(rawStyle)
    ? rawStyle
    : typeof input.visualHook === "string" && input.visualHook.trim().length > 0
      ? "banner"
      : DEFAULT_HEADLINE_HOOK_PRESET;

  const askedMs = typeof input.headlineHookDurationMs === "number" && Number.isFinite(input.headlineHookDurationMs)
    ? input.headlineHookDurationMs
    : undefined;

  return normalizeHeadlineHook(
    {
      enabled: true,
      headline: rawHeadline,
      ...(typeof input.headlineHookSubtext === "string" && input.headlineHookSubtext.trim().length > 0
        ? { subheadline: input.headlineHookSubtext }
        : {}),
      preset,
      ...lookField(input.look),
      durationMs: askedMs ?? MIN_HEADLINE_HOOK_DURATION_MS,
      ...(askedMs === undefined ? {} : { timeChosen: true }),
      topPercent: DEFAULT_HEADLINE_HOOK_TOP_PERCENT,
    },
    totalDurationMs,
    subtitleVerticalPos,
  ) ?? undefined;
}

const SMART_HEADLINE_QUESTION_RE =
  /[?？]|(?:ทำไม|ยังไง|อย่างไร|ไหม|หรือไม่|จริงไหม|หรือเปล่า|รู้ไหม|เคยไหม)/u;

function trimSmartHeadlineAtWordBoundary(raw: string, maxCodePoints: number, firstLook?: boolean): string {
  const cleaned = raw
    .replace(/[\u2060\u200B\uFEFF]/gu, "")
    .replace(/[#*_`>"'“”‘’[\]()]+/gu, " ")
    .replace(/\s+/gu, " ")
    .replace(/^[!?:;,\-–—·•…ฯ\s]+/gu, "")
    .replace(/([!?])\1+/gu, "$1")
    .replace(/[,:;\-–—·•…\s]+$/gu, "")
    .trim();
  if (!cleaned) return "";

  const firstClause = (cleaned.split(/(?<=[.!?…ฯ])\s+/u)[0] ?? cleaned)
    .replace(/[,:;\-–—·•…\s]+$/gu, "")
    .trim();
  const source = Array.from(firstClause).length >= 4 ? firstClause : cleaned;
  return firstLook ? firstLookExcerpt(source, maxCodePoints) : truncateAtWordBoundary(source, maxCodePoints);
}

export type SmartDefaultHeadlineCaptionInput = {
  text: string;
  startMs: number;
  endMs: number;
  tag?: string;
};

export type DeriveSmartDefaultHeadlineHookInput = {
  captions: ReadonlyArray<SmartDefaultHeadlineCaptionInput>;
  /** The whole script. One caption is often only a part of the sentence. */
  sourceText?: string;
  totalDurationMs: number;
  accentColor?: string;
  subtitleVerticalPos?: number;
  enabledByEnv?: boolean;
  firstLook?: boolean;
};

/**
 * HERO-142: Auto-seeds a concise 3s opening `HeadlineHookConfig` from the opening `hook`
 * caption (or `captions[0]`) for clips >= 8s when `NEXT_PUBLIC_SMART_VIRAL_DEFAULTS !== "0"`.
 * Trims cleanly on Thai/English word boundaries to <= 36 code points / graphemes (never
 * slicing mid-Thai combining mark) and clamps duration safely to <= 35% of clip duration.
 */
export function deriveSmartDefaultHeadlineHook(
  input: DeriveSmartDefaultHeadlineHookInput,
): HeadlineHookConfig | undefined {
  const envFlag =
    typeof process !== "undefined" && process.env
      ? process.env.NEXT_PUBLIC_SMART_VIRAL_DEFAULTS
      : undefined;
  const smartEnabled = input.enabledByEnv ?? (envFlag !== "0");
  if (!smartEnabled) return undefined;
  if (!Array.isArray(input.captions) || input.captions.length === 0) return undefined;
  if (!Number.isFinite(input.totalDurationMs) || input.totalDurationMs < MIN_SMART_DEFAULT_HEADLINE_CLIP_MS) {
    return undefined;
  }

  const openingCaption =
    input.captions.find(
      (cap, idx) => idx <= 1 && cap?.tag === "hook" && typeof cap.text === "string" && cap.text.trim().length > 0,
    ) ?? input.captions.find((cap) => typeof cap?.text === "string" && cap.text.trim().length > 0);
  if (!openingCaption) return undefined;

  const source = input.firstLook ? "" : input.sourceText?.trim() ?? "";
  const whole = source ? scriptHeadline(source.slice(Math.max(0, source.indexOf(openingCaption.text.trim())))) : null;
  const headline = whole ? whole.headline : trimSmartHeadlineAtWordBoundary(
    openingCaption.text,
    MAX_SMART_DEFAULT_HEADLINE_CHARS,
    input.firstLook,
  );
  if (!headline) return undefined;
  const opening = input.firstLook ? null : whole ?? scriptHeadline(headline);

  const durationMs = Math.min(
    SMART_DEFAULT_HEADLINE_DURATION_MS,
    Math.floor(input.totalDurationMs * SMART_DEFAULT_HEADLINE_MAX_CLIP_SHARE),
  );
  const preset: HeadlineHookPreset = SMART_HEADLINE_QUESTION_RE.test(headline)
    ? "question-pill"
    : "banner";

  const normalized = normalizeHeadlineHook(
    {
      enabled: true,
      headline,
      ...(opening ? { leadText: opening.headline === headline ? opening.leadText : "", look: CURRENT_LOOK } : {}),
      durationMs,
      preset,
      topPercent: DEFAULT_HEADLINE_HOOK_TOP_PERCENT,
    },
    input.totalDurationMs,
    input.subtitleVerticalPos,
  );
  return normalized && normalized.enabled ? normalized : undefined;
}

export type ResolveInitialPostPhaseHeadlineHookInput = {
  headlineOverride?: HeadlineHookConfig;
  initialHeadlineHook?: HeadlineHookConfig;
  hasSavedSnapshot?: boolean;
  activeTemplateId?: string | null;
  activeTemplateHookPreset?: HeadlineHookPreset | null;
  captions: ReadonlyArray<SmartDefaultHeadlineCaptionInput>;
  headlineSourceText: string;
  totalDurationMs: number;
  subtitleVerticalPos?: number;
  accentColor?: string;
  enabledByEnv?: boolean;
  /** The clip was made before titles carried `look`: an automatic title stays the one it had. */
  firstLook?: boolean;
};

/**
 * Resolves the active `HeadlineHookConfig` for Editor v2 Post-Phase:
 * 1. Explicit user/Step-1/pending-draft `headlineOverride ?? initialHeadlineHook` ALWAYS wins
 *    (including explicit `enabled: false` user opt-out so reloading NEVER turns it back on).
 *    One that is still waiting for its text (`headlineFromScript`) gets the script's first line.
 * 2. Active Style Pack seeds its configured `headlineHookPreset`.
 * 3. Saved `editSnapshot` without a `headlineHook` decision stays disabled (never retro-enables).
 * 4. Fresh preview (>= 8s, smart defaults enabled) auto-seeds a 3s `deriveSmartDefaultHeadlineHook`,
 *    falling back to a disabled draft shell when < 8s or `NEXT_PUBLIC_SMART_VIRAL_DEFAULTS === "0"`.
 */
export function resolveInitialPostPhaseHeadlineHook(
  input: ResolveInitialPostPhaseHeadlineHookInput,
): HeadlineHookConfig {
  const explicit = normalizeHeadlineHookDraft(
    input.headlineOverride ?? input.initialHeadlineHook,
    input.totalDurationMs,
    input.subtitleVerticalPos,
  );
  if (explicit) {
    return fillHeadlineFromScript(
      explicit,
      input.headlineSourceText,
      input.totalDurationMs,
      input.subtitleVerticalPos,
    );
  }

  const baseDefault = input.firstLook
    ? firstLookDefault(input.headlineSourceText, input.totalDurationMs)
    : createDefaultHeadlineHook(input.headlineSourceText, input.totalDurationMs);
  if (input.activeTemplateHookPreset && input.headlineSourceText.length > 0) {
    const seeded = input.firstLook ? { ...baseDefault, preset: input.activeTemplateHookPreset, enabled: true } : applyHeadlineHookPatchWithFallback(
      baseDefault,
      { ...directTemplateTitle(null, input.activeTemplateId), preset: input.activeTemplateHookPreset, enabled: true },
      input.headlineSourceText,
      input.totalDurationMs,
    );
    return normalizeHeadlineHookDraft(
      seeded,
      input.totalDurationMs,
      input.subtitleVerticalPos,
    ) ?? baseDefault;
  }

  if (!input.hasSavedSnapshot) {
    const smartSeeded = deriveSmartDefaultHeadlineHook({
      captions: input.captions,
      sourceText: input.headlineSourceText,
      totalDurationMs: input.totalDurationMs,
      accentColor: input.accentColor,
      subtitleVerticalPos: input.subtitleVerticalPos,
      enabledByEnv: input.enabledByEnv,
      firstLook: input.firstLook,
    });
    if (smartSeeded) {
      return normalizeHeadlineHookDraft(
        smartSeeded,
        input.totalDurationMs,
        input.subtitleVerticalPos,
      ) ?? smartSeeded;
    }
  }

  return { ...baseDefault, enabled: false };
}

/** The title the editor writes for a clip nobody titled, for the tools that finish one without opening it. */
export function automaticHeadlineHook(clip: {
  script?: unknown;
  fullText?: string;
  captions: ReadonlyArray<SmartDefaultHeadlineCaptionInput>;
  durationMs: number;
  design: { verticalPos: number; accentColor?: string; look?: Look };
  templateId?: string;
  templatePreset?: HeadlineHookPreset;
}): HeadlineHookConfig | undefined {
  const script = typeof clip.script === "string" ? clip.script.trim() : "";
  const title = titleInLook(resolveInitialPostPhaseHeadlineHook({
    captions: clip.captions,
    headlineSourceText: script || clip.fullText?.trim() || clip.captions.map((caption) => caption?.text ?? "").join(" ").trim(),
    totalDurationMs: clip.durationMs,
    subtitleVerticalPos: clip.design.verticalPos,
    accentColor: clip.design.accentColor,
    activeTemplateId: clip.templateId,
    activeTemplateHookPreset: clip.templatePreset,
  }), clip.design.look);
  return title?.enabled ? title : undefined;
}

