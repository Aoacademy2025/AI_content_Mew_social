import {
  DEFAULT_HEADLINE_HOOK_TOP_PERCENT, headlineHookEndMs, isDirectionTop, isSplitScreenTitle, isTitleDirection,
  MAX_HEADLINE_HOOK_TOP_PERCENT, MAX_OPENING_SHOT_MS, MIN_OPENING_SHOT_MS, SMART_DEFAULT_HEADLINE_DURATION_MS,
  unplacedTitle, type HeadlineHookConfig,
} from "./headline-hook";
import { baseGraphemeCount } from "./card-line-budget";
import { HEADLINE_SUBTITLE_COLLISION_PERCENT } from "./face-safe-placement";
import {
  isMotionBrollUri, motionTemplateEntry, normalizeMotionBrandCi, normalizeMotionTemplateConfig,
  parseMotionTemplateIdFromUri,
} from "./motion-broll-catalog";
import { facesDuringOverlay, overlayFaceZones, type OverlayShot } from "./overlay-face-zones";

/** The cuts under the title, as the preview knows them. */
export type OpeningScene = OverlayShot & { src?: unknown; motionTemplate?: unknown; motionBackdrop?: unknown };

/** The same title for the web preview and for every export of that preview. */
export function titleForPreview(hook: HeadlineHookConfig, config: unknown, subtitleTop: number | null): HeadlineHookConfig {
  const { shotFaceZones, bgVideos, faceSafePlacement } = (config ?? {}) as {
    shotFaceZones?: readonly OverlayShot[]; bgVideos?: readonly OpeningScene[]; faceSafePlacement?: boolean;
  };
  if (faceSafePlacement === false) return hook;
  return positionOpeningTitle(hook, shotFaceZones?.length ? shotFaceZones : bgVideos, subtitleTop, bgVideos);
}

/** Where the title lands over these pictures, for the cards that have to make room for it. */
export function titleTopOver(
  hook: HeadlineHookConfig | undefined, bgVideos: readonly OpeningScene[], subtitleTop: number,
): number {
  return hook ? titleForPreview(hook, { bgVideos }, subtitleTop).topPercent : DEFAULT_HEADLINE_HOOK_TOP_PERCENT;
}

/** When that title is gone, for the cards that hold their words back until then. 0 without a title. */
export function titleEndOver(hook: HeadlineHookConfig | undefined, bgVideos: readonly OpeningScene[], totalMs: number): number {
  return hook ? headlineHookEndMs(titleForPreview(hook, { bgVideos }, null), totalMs) : 0;
}

/** The empty band a motion card leaves for the title when it gives up its own header. */
const CARD_TITLE_TOP = 17;
/** Above the face of a person who talks to the camera. */
const PLATE_TITLE_TOP = 17;
/** Below the face of a person at a desk, and as low as the captions leave room for. */
const PILL_TITLE_TOP = 60;
const READ_MS_PER_LETTER = 70;

const channels = (hex: string) => [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16));
const luminance = (hex: string) => {
  const [r, g, b] = channels(hex).map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: string, b: string) => {
  const [low, high] = [luminance(a), luminance(b)].sort((x, y) => x - y);
  return (high + 0.05) / (low + 0.05);
};
const isHex = (value: unknown): value is string => typeof value === "string" && /^#[0-9a-f]{6}$/iu.test(value);

/** The card's own colour, dark enough to read on its paper. Undefined on a dark card or over footage. */
function paperInkOf(scene: OpeningScene): string | undefined {
  const card = normalizeMotionTemplateConfig(scene.motionTemplate, parseMotionTemplateIdFromUri(scene.src) ?? undefined);
  if (!card || scene.motionBackdrop) return undefined;
  const brand = normalizeMotionBrandCi(card.brandCi, card.themeId);
  const variant = card.props?.backgroundVariant ?? motionTemplateEntry(card.templateId).defaultBackgroundVariant;
  const paper = brand.direction || brand.study || variant === "cream-dots" ? brand.backgroundColor : undefined;
  if (!isHex(paper) || luminance(paper) < 0.6) return undefined;
  if (!isHex(brand.primaryColor)) return "#1C1917";
  let ink = brand.primaryColor;
  for (let shade = 0.95; contrast(ink, paper) < 4.6 && shade > 0; shade -= 0.05) {
    ink = "#" + channels(brand.primaryColor).map((v) => Math.round(v * shade).toString(16).padStart(2, "0")).join("");
  }
  return ink;
}

/**
 * Pick one stable band for the entire opening, including cuts. Never track
 * faces frame by frame or relocate an author's custom placement.
 *
 * Stock and AI footage come without face boxes. A title taken from the script then keeps
 * the band its style was designed for, except on a motion card, which leaves room at the top.
 */
export function positionOpeningTitle(
  requested: HeadlineHookConfig,
  shots: readonly OverlayShot[] | undefined,
  subtitleTop: number | null = 76,
  /** Only where the cuts are known: the preview, and the export settings made from it. */
  scenes?: readonly OpeningScene[],
): HeadlineHookConfig {
  if (!requested.enabled) return requested;
  // A title that was placed before is placed again: the pictures or the style may have changed.
  const hook = Array.isArray(scenes) ? unplacedTitle(requested) : requested;
  const generated = hook.leadText !== undefined;
  const untouched = !hook.artDirection && !hook.anchor
    && hook.offsetPercent === undefined && hook.topPercent === DEFAULT_HEADLINE_HOOK_TOP_PERCENT;
  const autoPill = hook.preset === "viral" && untouched;
  const autoDirection = isTitleDirection(hook.artDirection) && isDirectionTop(hook.artDirection, hook.topPercent);

  let placed = hook;
  let rest = hook.topPercent;
  if (generated && Array.isArray(scenes)) {
    const visible = scenes.filter((scene) => scene && scene.brollEnabled !== false);
    const isCard = (scene: OpeningScene) => Boolean(scene.motionTemplate) || isMotionBrollUri(scene.src);
    const startOf = (scene: OpeningScene) => scene.startMs ?? (scene.start ?? 0) * 1000;
    const first = visible.find((scene) => startOf(scene) < 100);
    const card = first && isCard(first) ? first : undefined;
    // The title leaves with the shot it opened on once it can be read, sooner for a card with
    // its own message. On a card of its own it stays until that card ends.
    const readMs = Math.max(MIN_OPENING_SHOT_MS, baseGraphemeCount(hook.headline) * READ_MS_PER_LETTER);
    const cuts = visible.filter((scene) => scene !== first).sort((a, b) => startOf(a) - startOf(b));
    const cut = cuts.find((scene) => startOf(scene) >= (isCard(scene) ? MIN_OPENING_SHOT_MS : readMs)
      && startOf(scene) < hook.durationMs)
      ?? (card && cuts[0] && startOf(cuts[0]) >= hook.durationMs ? cuts[0] : undefined);
    const leaveAtMs = cut && hook.durationMs === SMART_DEFAULT_HEADLINE_DURATION_MS
      && startOf(cut) <= MAX_OPENING_SHOT_MS ? Math.round(startOf(cut)) : undefined;
    const paperInk = card && paperInkOf(card);
    placed = { ...hook };
    delete placed.paperInk;
    delete placed.leaveAtMs;
    if (paperInk) placed.paperInk = paperInk;
    if (leaveAtMs) placed.leaveAtMs = leaveAtMs;
    if (card && (autoDirection || untouched) && !isSplitScreenTitle(hook)) rest = CARD_TITLE_TOP;
    else if (untouched) {
      rest = hook.preset !== "viral" ? PLATE_TITLE_TOP
        : Math.min(PILL_TITLE_TOP, (subtitleTop ?? 100) - HEADLINE_SUBTITLE_COLLISION_PERCENT);
    }
  }
  const at = (topPercent: number): HeadlineHookConfig => (topPercent === hook.topPercent ? placed : {
    ...placed, topPercent,
    anchor: topPercent > MAX_HEADLINE_HOOK_TOP_PERCENT ? "bottom" : "top",
    offsetPercent: topPercent > MAX_HEADLINE_HOOK_TOP_PERCENT ? 100 - topPercent : topPercent,
    ...(generated ? { placedTop: topPercent } : {}),
  });
  if (!(autoPill || autoDirection || rest !== hook.topPercent)) return placed;

  const faces = facesDuringOverlay(overlayFaceZones(shots), 0, hook.durationMs);
  if (!faces.length) return at(rest);

  const radius = autoPill ? 13 : hook.subheadline ? 17 : 13;
  const overlaps = (center: number) => faces.some((f) =>
    center + radius > f.y * 100 && center - radius < (f.y + f.height) * 100);
  if (!overlaps(rest)) return at(rest);

  const candidates = [16, 20, 25, 30, 35, 40, 44, 48, ...(autoPill ? [54, 60, 66, 72] : [])]
    .filter((p) => p >= radius + 3 && (autoPill && subtitleTop === null
      || Math.abs((subtitleTop ?? 76) - p) >= HEADLINE_SUBTITLE_COLLISION_PERCENT))
    .sort((a, b) => Math.abs(a - rest) - Math.abs(b - rest));
  return at(candidates.find((p) => !overlaps(p)) ?? rest);
}
