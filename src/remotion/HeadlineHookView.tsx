import React from "react";
import { OverlayGlint } from "./OverlayGlint";
import { backInFramePx, fitTitleLines, letterShade, OpeningTitleView, STACKED_MARKS, TitleShade } from "./OpeningTitleView";
import { HAS_NO_SPACES, textDir, titleLineEm, underPillPx, widestWordEm, wrappedLines } from "../lib/title-width";
import { baseGraphemeCount } from "../lib/card-line-budget";
import { keyLines } from "../lib/opening-title";
import { CURRENT_LOOK, isFirstLookText, withLookText } from "../lib/look";
import {
  hasCurrentTitleLook,
  HEADLINE_HOOK_CANVAS_WIDTH_PX,
  MIN_HEADLINE_HOOK_FONT_SIZE,
  headlineHookFontCssFamily,
  resolvedTitleFont,
  titleEnterMs,
  isTitleDirection,
  TITLE_DIRECTIONS,
  headlineHookFontSizes,
  headlineHookFontWeights,
  type HeadlineHookConfig,
  type HeadlineHookPreset,
} from "../lib/headline-hook";
import {
  hasExtremeUnbreakableToken,
  segmentThaiDisplayWordBreaks,
} from "./renderSubtitle";

export type HeadlineHookMotion = {
  opacity: number;
  translateY: number;
  scale: number;
  /** The dark behind the title comes and goes at its own, calmer pace. */
  shade?: number;
};

// HeadlineHookOverlay and HeadlineHookPreview both anchor the headline at
// `left: "6%", right: "6%"` (88% of the 1080px canvas = 950.4px). Each preset's
// unscaled 1080-frame font scale and horizontal padding/border/bar are defined
// here once so overflow-safety budgeting is completely independent of
// `frameScale` — Web Editor preview and Remotion burn wrap identically.
const HEADLINE_CONTAINER_WIDTH_PX = HEADLINE_HOOK_CANVAS_WIDTH_PX * 0.88;
const THAI_CHAR_RE = /[\u0E00-\u0E7F]/u;
const WORD_JOINER = "\u2060";
const ZERO_WIDTH_SPACE = "\u200B";

const PRESET_WRAP_METRICS: Record<
  HeadlineHookPreset,
  { headlineScale: number; subheadlineScale: number; horizontalChromePx: number }
> = {
  viral: { headlineScale: 0.96, subheadlineScale: 0.96, horizontalChromePx: 36 },
  news: { headlineScale: 0.88, subheadlineScale: 0.88, horizontalChromePx: 70 },
  clean: { headlineScale: 0.86, subheadlineScale: 0.94, horizontalChromePx: 66 },
  banner: { headlineScale: 0.88, subheadlineScale: 0.88, horizontalChromePx: 70 },
  "stat-burst": { headlineScale: 0.9, subheadlineScale: 0.88, horizontalChromePx: 70 },
  "question-pill": { headlineScale: 0.85, subheadlineScale: 0.86, horizontalChromePx: 74 },
};

function headlineOneLineBudget(fontSizePx: number, horizontalChromePx: number): number {
  const usableWidth = Math.max(320, HEADLINE_CONTAINER_WIDTH_PX - horizontalChromePx);
  const safeSize = Number.isFinite(fontSizePx) && fontSizePx > 0 ? fontSizePx : 84;
  return Math.max(10, Math.floor(usableWidth / (safeSize * 0.47)));
}

/**
 * Prevents ugly single-word Thai orphans at the end of wrapped headlines (such as
 * `เลิกนั่งหา B-Roll เองทีละ\nซีน!` or `ไอเดียเต็มหัว แต่คลิปไม่\nเสร็จ?`) without
 * inserting literal `\n` characters: binds the final unspaced `\u200B` break opportunity
 * with `\u2060` (WORD JOINER) when the trailing word is short and the combined tail fits
 * comfortably within half the line budget. Stripping invisible controls (`\u2060\u200B`)
 * restores the authored text 100% verbatim.
 */
function bindTrailingThaiOrphans(segmented: string, oneLineBudget: number): string {
  // 1. Keep short hyphenated compounds (e.g. "B-Roll", "1-Click", "Z-Image") whole on one line
  // using U+2060 WORD JOINER so Chromium wraps at the surrounding space instead of "B-\nRoll".
  let prepared = segmented.replace(
    /\b([A-Za-z0-9]{1,8})-([A-Za-z0-9]{1,8})\b/gu,
    `$1${WORD_JOINER}-${WORD_JOINER}$2`,
  );
  // 2. When a new Thai clause starts after an ASCII space with a short conjunction (" แต่คลิป...",
  // " ให้จบ...", " เพราะ..."), bind the conjunction to its following word so Chromium wraps AT
  // the space before the conjunction ("ไอเดียเต็มหัว\nแต่คลิปไม่เสร็จ?") instead of stranding "แต่" at line end.
  prepared = prepared.replace(
    /(\s)((?:แต่|เพราะ|หรือ|และ|ให้|จน|แค่)(?:\u2060[\u0E00-\u0E7F])*)\u200B/gu,
    `$1$2${WORD_JOINER}`,
  );

  if (!prepared.includes(ZERO_WIDTH_SPACE)) return prepared;
  const maxTailGraphemes = Math.max(7, Math.min(12, Math.floor(oneLineBudget * 0.54)));

  // Keep a short noun with its whole-unit phrase (บ้านทั้งหลัง, รถทั้งคัน).
  // Only join automatic boundaries within the clause, never authored spaces.
  const bindWholeUnits = (clause: string) => {
    if (isFirstLookText()) return clause;
    const words = clause.split(ZERO_WIDTH_SPACE);
    for (let i = 1; i + 1 < words.length; i++) {
      if (words[i].replaceAll(WORD_JOINER, "") !== "ทั้ง") continue;
      const unit = words[i + 1].replaceAll(WORD_JOINER, "");
      if (!/^(?:หลัง|คัน|เล่ม|ใบ|ห้อง|เมือง|ประเทศ)$/u.test(unit)) continue;
      const noun = words[i - 1].replaceAll(WORD_JOINER, "");
      if (!/^[ก-๙]+$/u.test(noun) || baseGraphemeCount(noun + "ทั้ง" + unit) > maxTailGraphemes) continue;
      words.splice(i - 1, 3, words.slice(i - 1, i + 2).join(WORD_JOINER));
    }
    return words.join(ZERO_WIDTH_SPACE);
  };

  const bindClauseEndOrphan = (clause: string, isLineEnd: boolean): string => {
    const lastZws = clause.lastIndexOf(ZERO_WIDTH_SPACE);
    if (lastZws <= 0) return clause;
    const tail = clause.slice(lastZws + 1).replace(/[\u2060\u200B]/gu, "");
    if (!tail || /\s/u.test(tail)) return clause;
    const tailGraphemes = baseGraphemeCount(tail);
    if (tailGraphemes > 6) return clause;
    const before = clause.slice(0, lastZws);
    const prevBreak = before.lastIndexOf(ZERO_WIDTH_SPACE);
    if (isLineEnd && prevBreak < 0) return clause;
    const prevSeg = before.slice(prevBreak >= 0 ? prevBreak + 1 : 0).replace(/[\u2060\u200B]/gu, "");
    const combinedGraphemes = baseGraphemeCount(prevSeg + tail);
    if (combinedGraphemes > maxTailGraphemes) return clause;
    return before + WORD_JOINER + clause.slice(lastZws + 1);
  };

  return prepared
    .split("\n")
    .map((line) => {
      const parts = line.split(/(\s+)/u);
      const hasMultipleClauses = parts.length > 1;
      return parts
        .map((part, idx) => {
          if (!part || /^\s+$/u.test(part)) return part;
          const isLastClause = idx === parts.length - 1;
          return bindClauseEndOrphan(bindWholeUnits(part), isLastClause && !hasMultipleClauses);
        })
        .join("");
    })
    .join("\n");
}

/** `atSpaces`: only where the writer left a space, for a title that has room to stay whole. */
function balancedTitleBreak(text: string, atSpaces: boolean): [string, string] | null {
  let selected: [string, string] | null = null;
  let distance = Infinity;
  for (const match of text.matchAll(atSpaces ? /\u200B* [ \u200B]*/gu : /[ \u200B]+/gu)) {
    const a = text.slice(0, match.index);
    const b = text.slice(match.index + match[0].length);
    if (a.endsWith(WORD_JOINER) || b.startsWith(WORD_JOINER)) continue;
    const first = baseGraphemeCount(a.replace(/[\u2060\u200B]/gu, ""));
    const last = baseGraphemeCount(b.replace(/[\u2060\u200B]/gu, ""));
    if (first < 3 || last < 3 || first > 11 || last > 10 || /[0-9๐-๙]$/u.test(a)) continue;
    const delta = Math.abs(first - last);
    if (delta < distance) {
      selected = [a, b];
      distance = delta;
    }
  }
  return selected;
}

/** The two parts of a title taken from the script, or null for a title that keeps its own layout. */
function openingTitleParts(hook: HeadlineHookConfig): { lead: string; key: string } | null {
  if (hook.leadText === undefined || hook.subheadline || hook.headline.includes("\n")
    || baseGraphemeCount(hook.headline) > (hook.leadText && hasCurrentTitleLook(hook) ? 58 : 48)) return null;
  // One or two lines of these would be too small to read, so they wrap instead: a web address, a full line of Chinese.
  const font = resolvedTitleFont(hook);
  const longest = Math.max(widestWordEm(hook.headline, font), titleLineEm(hook.headline, font) / 2.15);
  if (longest * MIN_HEADLINE_HOOK_FONT_SIZE > 776) return null;
  const headline = hook.headline.trim();
  const key = headline.startsWith(hook.leadText) ? headline.slice(hook.leadText.length).trim() : "";
  return hook.leadText && key ? { lead: hook.leadText, key } : { lead: "", key: headline };
}

const clamp01 = (value: number) => Math.min(1, Math.max(0, value));
const easeOutQuart = (value: number) => 1 - Math.pow(1 - clamp01(value), 4);
const easeInQuart = (value: number) => Math.pow(clamp01(value), 4);

const smooth = (value: number) => clamp01(value) ** 2 * (3 - 2 * clamp01(value));
const TITLE_EXIT_MS = 220;
/** The last picture with the title is drawn this long before its end. */
const LAST_FRAME_MS = 34;

/** Shared by browser preview and Remotion so the headline enters/exits identically. */
export function headlineHookMotionAt(
  elapsedMs: number,
  durationMs: number,
  hook?: HeadlineHookConfig,
): HeadlineHookMotion {
  const direction = isTitleDirection(hook?.artDirection) ? TITLE_DIRECTIONS[hook.artDirection] : null;
  const t = clamp01(elapsedMs / titleEnterMs(hook));
  const dissolve = direction?.layout === "cinema" || direction?.layout === "editorial";
  const enter = dissolve ? smooth(t) : easeOutQuart(t);
  const exitStart = Math.max(0, durationMs - TITLE_EXIT_MS);
  if (!hasCurrentTitleLook(hook)) {
    const exit = elapsedMs <= exitStart ? 0 : easeInQuart((elapsedMs - exitStart) / TITLE_EXIT_MS);
    return { opacity: Math.min(enter, 1 - exit), translateY: 14 * (1 - enter) - 8 * exit, scale: 0.96 + 0.04 * enter };
  }
  // It is gone in its last frame: half a title that is cut off there makes the picture jump in brightness.
  const exit = smooth((elapsedMs - exitStart) / (TITLE_EXIT_MS - LAST_FRAME_MS));
  const shown = { opacity: Math.min(enter, 1 - exit), shade: Math.min(smooth(t), 1 - exit) };
  // Fast burn reuses the resting frame. Finish the pop before titleEnterMs.
  if (!direction && hook?.preset === "viral") {
    return {
      ...shown,
      translateY: 42 * (1 - enter) - 22 * exit,
      scale: 1 + (t - 1) ** 2 * (0.66 * t - 0.2) - 0.08 * exit,
    };
  }
  return {
    ...shown,
    translateY: (direction?.layout === "bulletin" ? 32 : 14) * (1 - enter) - 8 * exit,
    scale: dissolve ? 1.018 - 0.018 * enter : 0.96 + 0.04 * enter,
  };
}

const cleanContour = (scale: number, strokePx = 1.4) => ({
  WebkitTextStroke: `${Math.max(0.6, strokePx * scale)}px rgba(6, 9, 18, 0.88)`,
  paintOrder: "stroke fill" as const,
  textShadow: `0 ${Math.max(2, 4 * scale)}px ${Math.max(6, 18 * scale)}px rgba(0,0,0,0.86), 0 ${Math.max(1, 2 * scale)}px ${Math.max(2, 5 * scale)}px rgba(0,0,0,0.78)`,
});

type HeadlineHookViewProps = {
  hook: HeadlineHookConfig;
  frameScale?: number;
  motion?: HeadlineHookMotion;
};

export function HeadlineHookView(props: HeadlineHookViewProps) {
  return withLookText(hasCurrentTitleLook(props.hook) ? CURRENT_LOOK : undefined, () => drawHeadline(props));
}

function drawHeadline({
  hook,
  frameScale = 1,
  motion = { opacity: 1, translateY: 0, scale: 1 },
}: HeadlineHookViewProps) {
  const sizes = headlineHookFontSizes(hook.headline, hook.fontSize, hook.subheadlineFontSize);
  const weights = headlineHookFontWeights(hook.fontWeight);
  const hasThai = THAI_CHAR_RE.test(hook.headline) || THAI_CHAR_RE.test(hook.subheadline ?? "");
  // Optically calibrate Thai weights: Kanit/Prompt 900 closes Thai loop counters and collides
  // tone marks; 700 (Bold) + 500 (Medium) gives crisp editorial contrast and hierarchy.
  const effectiveHeadlineWeight = hasThai
    ? (weights.headline >= 800 ? 700 : weights.headline)
    : weights.headline;
  const effectiveSubWeight = hasThai
    ? (weights.subheadline >= 800 ? 500 : weights.subheadline >= 600 ? 500 : 400)
    : weights.subheadline;

  const presetMetrics = PRESET_WRAP_METRICS[hook.preset] ?? PRESET_WRAP_METRICS.viral;
  const headlineSize = sizes.headline * frameScale;
  const subheadlineSize = sizes.subheadline * frameScale;
  const fontFamily = headlineHookFontCssFamily(resolvedTitleFont(hook));
  const headlineBudget = headlineOneLineBudget(
    sizes.headline * presetMetrics.headlineScale,
    presetMetrics.horizontalChromePx,
  );
  const subheadlineBudget = headlineOneLineBudget(
    sizes.subheadline * presetMetrics.subheadlineScale,
    presetMetrics.horizontalChromePx,
  );
  const headlineText = bindTrailingThaiOrphans(
    segmentThaiDisplayWordBreaks(hook.headline),
    headlineBudget,
  );
  const subheadlineText = hook.subheadline
    ? bindTrailingThaiOrphans(
        segmentThaiDisplayWordBreaks(hook.subheadline),
        subheadlineBudget,
      )
    : undefined;

  // Never use overflow-wrap:anywhere here — it lets Chromium break Thai words
  // at arbitrary characters. Keep word-boundary wrapping (keep-all + normal) by
  // default and allow break-word only when a single unbreakable token exceeds
  // the container's 1080-frame line budget.
  const isCurrent = hasCurrentTitleLook(hook);
  const titleFont = resolvedTitleFont(hook);
  const dir = isCurrent ? textDir(hook.headline) : undefined;
  const isTooWide = (text: string, sizePx: number) => isCurrent
    && widestWordEm(text, titleFont) * sizePx > HEADLINE_CONTAINER_WIDTH_PX - 72;
  const headlineOverflowWrap: React.CSSProperties["overflowWrap"] =
    hasExtremeUnbreakableToken(hook.headline, headlineBudget) || isTooWide(hook.headline, sizes.headline) ? "break-word" : "normal";
  const subheadlineOverflowWrap: React.CSSProperties["overflowWrap"] =
    hook.subheadline && (hasExtremeUnbreakableToken(hook.subheadline, subheadlineBudget) || isTooWide(hook.subheadline, sizes.subheadline))
      ? "break-word"
      : "normal";
  const wordBreak = (text: string | undefined): React.CSSProperties["wordBreak"] =>
    isCurrent && HAS_NO_SPACES.test(text ?? "") ? "normal" : "keep-all";
  /** Keeps a title of many lines in the picture. `sizePx`: how large its words are. */
  const heightOf = (sizePx: number) => wrappedLines(hook.headline, titleFont, sizePx, 880) * sizePx * 1.34 + 50
    + (hook.subheadline ? wrappedLines(hook.subheadline, titleFont, sizes.subheadline, 880) * sizes.subheadline * 1.36 + 12 : 0);

  const commonHeadline: React.CSSProperties = {
    margin: 0,
    color: "#F8FAFC",
    fontFamily,
    fontSize: headlineSize,
    fontWeight: effectiveHeadlineWeight,
    lineHeight: hasThai ? 1.34 : 1.15,
    letterSpacing: hasThai ? "0.01em" : `${-0.6 * frameScale}px`,
    textAlign: "center",
    textWrap: "balance" as React.CSSProperties["textWrap"],
    whiteSpace: "pre-line",
    wordBreak: wordBreak(hook.headline),
    overflowWrap: headlineOverflowWrap,
    ...cleanContour(frameScale, hasThai ? 1.3 : 2.2),
  };
  const commonSubheadline: React.CSSProperties = {
    margin: 0,
    marginTop: 12 * frameScale,
    color: "#FDE047",
    fontFamily,
    fontSize: subheadlineSize,
    fontWeight: effectiveSubWeight,
    lineHeight: hasThai ? 1.36 : 1.22,
    letterSpacing: hasThai ? "0.01em" : "0px",
    textAlign: "center",
    textWrap: "balance" as React.CSSProperties["textWrap"],
    whiteSpace: "pre-line",
    wordBreak: wordBreak(hook.subheadline),
    overflowWrap: subheadlineOverflowWrap,
    ...cleanContour(frameScale, hasThai ? 1.0 : 1.8),
  };

  const opening = openingTitleParts(hook);
  if (opening && (hook.preset !== "viral" || isTitleDirection(hook.artDirection))) {
    return <OpeningTitleView hook={hook} text={opening} frameScale={frameScale} motion={motion} />;
  }

  if (isTitleDirection(hook.artDirection)) {
    const { accent, layout } = TITLE_DIRECTIONS[hook.artDirection];
    const newsCard = hook.artDirection === "news-fast" && hook.preset === "banner" && hook.anchor === "bottom";
    const left = !newsCard && (layout === "data" || layout === "bulletin");
    const display = layout === "cinema" || layout === "editorial";
    const ink = layout === "ink";
    const news = hook.artDirection === "news-fast";
    const ghost = hook.artDirection === "thai-ghost";
    const dark = "rgba(5, 9, 17, 0.92)";
    const width = baseGraphemeCount(hook.headline);
    const wholeScale = width <= 14 ? 1.14 : width <= 22 ? 1.02 : 0.94;
    const fitsOneLine = titleLineEm(hook.headline, resolvedTitleFont(hook)) * sizes.headline * wholeScale <= 864;
    // Only use a two-tier title when both halves can stand alone and fit.
    // Keep author line breaks, Thai compounds, model numbers and units intact.
    const split = !hook.subheadline && !hook.fontSize && width <= 19 && !headlineText.includes("\n")
      ? balancedTitleBreak(headlineText, fitsOneLine) : null;
    const scale = hook.fontSize ? 1 : split ? 1.34 : wholeScale;
    const mainSize = headlineSize * scale * (news && split ? 1.12 : 1);
    const shadow = letterShade(frameScale);
    const heightPx = split ? 0 : heightOf(sizes.headline * scale * (newsCard ? 0.89 : 1));
    // Slanted lines lean out of their card: the more of them, the further.
    const leanPx = newsCard && heightPx > 190 ? heightPx * 0.05 : 0;
    return (
      <div
        data-headline-hook-text="true"
        dir={dir}
        data-headline-hook-preset={hook.preset}
        data-title-direction={hook.artDirection}
        style={{
          width: "100%", minWidth: 0, position: "relative", isolation: "isolate",
          textAlign: left ? "left" : "center",
          opacity: motion.opacity,
          transform: "translateY(" + (motion.translateY + backInFramePx(hook.topPercent, heightPx)) * frameScale + "px) scale(" + motion.scale + ")",
          transformOrigin: left ? "left center" : "center",
        }}
      >
        <div style={{
          display: "inline-block", boxSizing: "border-box", maxWidth: "100%",
          padding: (10 * frameScale) + "px " + ((22 + leanPx) * frameScale) + "px",
          borderLeft: layout === "bulletin" ? (11 * frameScale) + "px solid " + accent : undefined,
          borderRadius: layout === "soft" ? 34 * frameScale : 0,
          background: layout === "soft" ? "rgba(3,28,34,0.78)" : undefined,
          ...(newsCard ? {
            background: "#FAFCFF", borderLeft: 0, borderRadius: 18 * frameScale,
            boxShadow: "0 " + 9 * frameScale + "px #0899BE, 0 " + 15 * frameScale + "px " + 30 * frameScale + "px #020A2390",
          } : {}),
        }}>
          <p style={{
            ...commonHeadline, textAlign: "inherit", fontSize: mainSize,
            fontWeight: hook.fontWeight ? effectiveHeadlineWeight : display ? (hook.artDirection === "premium-product" ? 500 : 600) : 700,
            color: display ? "#FFF5DF" : "#FFFFFF",
            textShadow: shadow, lineHeight: 1.34, overflowWrap: "break-word",
            WebkitTextStroke: ink ? (9 * frameScale) + "px " + dark : newsCard ? "0px" : (4 * frameScale) + "px rgba(5, 9, 17, 0.7)",
            transform: ink ? "rotate(-2deg)" : news ? "skewX(-6deg)" : undefined,
            ...(newsCard ? { color: "#0A1935", textShadow: "none", fontSize: mainSize * .89 } : {}),
          }}>
            {split ? <>
              <span style={{ display: "block", fontSize: "0.74em", fontWeight: hook.fontWeight ? effectiveHeadlineWeight : 500 }}>{split[0]}</span>
              <span style={{ display: "block", color: newsCard ? "#005E86" : ghost ? "#FFF1D8" : accent, fontSize: "1.09em" }}>
                {ghost && /[?!]$/u.test(split[1])
                  ? <>{split[1].slice(0, -1)}<span style={{ color: accent }}>{split[1].slice(-1)}</span></>
                  : split[1]}
              </span>
            </> : headlineText}
          </p>
          {subheadlineText && <p style={{ ...commonSubheadline, textAlign: "inherit", color: newsCard ? "#005E86" : accent, textShadow: newsCard ? "none" : shadow }}>
            {subheadlineText}
          </p>}
        </div>
      </div>
    );
  }

  if (hook.preset === "viral" && hasCurrentTitleLook(hook)) {
    // A short, single auto-sized title of two phrases can use both tiers. Never repartition
    // an authored line break, explicit typography or a separate subheading.
    const length = baseGraphemeCount(hook.headline);
    const single = !opening && !subheadlineText && !hook.fontSize && !hook.subheadlineFontSize
      && !headlineText.includes("\n") && length >= 10 && length <= 19;
    const split = single ? balancedTitleBreak(headlineText, true) : null;
    const font = resolvedTitleFont(hook);
    const pillText = opening ? (opening.lead ? { lead: "", key: opening.lead } : opening)
      : single && !split ? { lead: "", key: hook.headline.trim() } : null;
    const pill = pillText && fitTitleLines(hook, pillText, baseGraphemeCount(pillText.key) <= 11
      ? { width: 690, maxKeyPx: 168, minKeyPx: 84 } : { width: 760, maxKeyPx: 156, minKeyPx: 84 });
    const lead = pill?.key.join("\n") ?? split?.[0] ?? headlineText;
    const under = opening ? (opening.lead ? opening.key : undefined) : split?.[1] ?? subheadlineText;
    // Long words of someone's own: two lines that can be read instead of a very small one.
    const follow = opening && under && 864 / titleLineEm(under, font) < MIN_HEADLINE_HOOK_FONT_SIZE
      ? keyLines(under, (line) => titleLineEm(line, font)).join("\n") : under;
    const followEm = follow ? Math.max(...follow.split("\n").map((line) => titleLineEm(line, font))) : 1;
    const count = (text: string) => Math.max(1, baseGraphemeCount(text.replace(/[\u2060\u200B]/gu, "")));
    // Wide Latin capitals need more horizontal room than Thai base glyphs.
    const widthUnits = (text: string) => count(text) + (text.match(/[A-Z]/gu)?.length ?? 0) * 0.5
      + (text.match(/[MW]/gu)?.length ?? 0) * 0.5;
    const px = (n: number) => `${n * frameScale}px`;
    const short = count(lead) <= 11 && !lead.includes("\n");
    const [padX, borderPx] = [short ? 74 : 38, 8];
    // Counting letters is rough: a line wider than its badge would run out on the right.
    const roomPx = (HEADLINE_CONTAINER_WIDTH_PX - 2 * (padX + borderPx)) / titleLineEm(lead, font);
    const titlePx = pill ? pill.keyPx : hook.fontSize ? sizes.headline : short
      ? Math.min(168, 1370 / widthUnits(lead), roomPx) : sizes.headline;
    // Room for a tone mark over a vowel, so it does not run into the rim.
    const padTop = !short ? 14 : STACKED_MARKS.test(lead) ? titlePx * 0.1 : 0;
    // The same below, for the tail of a vowel under a letter.
    const padBottom = !short ? 14 : /[\u0E38-\u0E3A]/u.test(lead) ? titlePx * 0.1 : 0;
    const pillPx = Math.min(HEADLINE_CONTAINER_WIDTH_PX, 2 * (padX + borderPx)
      + titlePx * Math.max(...lead.split("\n").map((line) => titleLineEm(line, font))));
    const fitPx = opening && follow ? Math.min(hook.fontSize ?? 122, 864 / followEm)
      : hook.subheadlineFontSize || hook.fontSize || !follow
      ? sizes.subheadline : Math.min(122, Math.max(sizes.subheadline, 1460 / widthUnits(follow)));
    const ownSize = hook.fontSize || (!opening && hook.subheadlineFontSize);
    const followPx = follow && !ownSize ? underPillPx(follow.split("\n").sort((a, b) => titleLineEm(b, font) - titleLineEm(a, font))[0], font, pillPx, fitPx) : fitPx;
    const rows = (text: string, sizePx: number, widthPx: number) => sizePx * 1.34
      * (opening ? text.split("\n").length : wrappedLines(text, font, sizePx, widthPx));
    const heightPx = padTop + padBottom + 2 * (borderPx + 6)
      + rows(lead, titlePx, HEADLINE_CONTAINER_WIDTH_PX - 2 * (padX + borderPx))
      + (follow ? 22 + rows(follow, followPx, HEADLINE_CONTAINER_WIDTH_PX) : 0);
    return (
      <>
      {opening && <TitleShade hook={hook} frameScale={frameScale} opacity={motion.shade ?? motion.opacity} />}
      <div
        data-headline-hook-text="true"
        dir={dir}
        data-headline-hook-preset={hook.preset}
        style={{
          position: "relative", width: "100%", minWidth: 0, textAlign: "center",
          display: "flex", flexDirection: "column", alignItems: "center",
          opacity: motion.opacity,
          transform: `translateY(${px(motion.translateY + backInFramePx(hook.topPercent, heightPx))}) scale(${motion.scale})`,
        }}
      >
        <div data-viral-pill="true" style={{
          position: "relative", boxSizing: "border-box", maxWidth: "100%",
          padding: `${px(padTop)} ${px(padX)} ${px(padBottom)}`,
          borderRadius: short ? px(160) : px(74),
          background: "linear-gradient(180deg, #ff6b72, #f52b53 32%, #dc123a 65%, #ad0335)",
          border: `${px(borderPx)} solid #fffbed`,
          boxShadow: `0 0 0 ${px(6)} #080b24, 0 ${px(14)} 0 ${px(6)} #080b24, 0 ${px(25)} ${px(48)} #03052099, inset 0 ${px(8)} ${px(14)} #ffffff38`,
        }}>
          <div aria-hidden style={{
            position: "absolute", left: "10%", top: px(9), width: "32%", height: px(5),
            background: "linear-gradient(90deg,#fffce5bd,transparent)", borderRadius: px(6),
          }} />
          <OverlayGlint size={48 * frameScale} style={{ left: px(-17), top: "10%" }} />
          <OverlayGlint size={35 * frameScale} style={{ right: px(-12), bottom: "14%" }} />
          <p style={{
            ...commonHeadline, fontSize: px(titlePx), color: "#fffdf8",
            lineHeight: short ? 1.22 : commonHeadline.lineHeight,
            textShadow: `0 ${px(6)} 0 #700528, 0 ${px(8)} ${px(18)} #240223a8`,
          }}>{lead}</p>
        </div>
        {follow && <p style={{
          ...commonSubheadline, marginTop: px(22), fontSize: px(followPx),
          maxWidth: "100%", color: "#ffea62",
          WebkitTextStroke: `${px(7)} #080b24`,
          textShadow: `0 ${px(5)} ${px(3)} #080b24, 0 ${px(8)} ${px(22)} #030520`,
        }}>{follow}</p>}
      </div>
      </>
    );
  }

  const softCardShadow = `0 ${12 * frameScale}px ${34 * frameScale}px rgba(0, 0, 0, 0.42)`;
  const subtleTextShadow = `0 ${2 * frameScale}px ${10 * frameScale}px rgba(0, 0, 0, 0.65)`;

  const content = hook.preset === "news" ? (
    <div
      style={{
        display: "inline-flex",
        maxWidth: "100%",
        boxSizing: "border-box",
        alignItems: "stretch",
        borderRadius: 18 * frameScale,
        overflow: "hidden",
        background: "rgba(9, 13, 22, 0.86)",
        border: `${Math.max(1, 1 * frameScale)}px solid rgba(255, 255, 255, 0.14)`,
        boxShadow: softCardShadow,
      }}
    >
      <span
        style={{
          width: 6 * frameScale,
          flex: "none",
          background: "linear-gradient(180deg, #FB7185 0%, #E11D48 100%)",
        }}
      />
      <div
        style={{
          minWidth: 0,
          boxSizing: "border-box",
          padding: `${22 * frameScale}px ${30 * frameScale}px ${24 * frameScale}px`,
        }}
      >
        <p
          style={{
            ...commonHeadline,
            fontSize: headlineSize * 0.88,
            WebkitTextStroke: "0px transparent",
            textShadow: subtleTextShadow,
          }}
        >
          {headlineText}
        </p>
        {subheadlineText && (
          <p
            style={{
              ...commonSubheadline,
              fontSize: subheadlineSize * 0.88,
              color: "#FDA4AF",
              WebkitTextStroke: "0px transparent",
              textShadow: "none",
            }}
          >
            {subheadlineText}
          </p>
        )}
      </div>
    </div>
  ) : hook.preset === "clean" ? (
    <div
      style={{
        display: "inline-block",
        maxWidth: "100%",
        boxSizing: "border-box",
        padding: `${22 * frameScale}px ${32 * frameScale}px ${24 * frameScale}px`,
        borderRadius: 24 * frameScale,
        background: "rgba(10, 14, 24, 0.72)",
        border: `${Math.max(1, 1 * frameScale)}px solid rgba(255, 255, 255, 0.14)`,
        boxShadow: softCardShadow,
      }}
    >
      <p
        style={{
          ...commonHeadline,
          fontSize: headlineSize * 0.86,
          WebkitTextStroke: "0px transparent",
          textShadow: subtleTextShadow,
        }}
      >
        {headlineText}
      </p>
      {subheadlineText && (
        <p
          style={{
            ...commonSubheadline,
            fontSize: subheadlineSize * 0.94,
            color: "#FDE68A",
            WebkitTextStroke: "0px transparent",
            textShadow: subtleTextShadow,
          }}
        >
          {subheadlineText}
        </p>
      )}
    </div>
  ) : hook.preset === "banner" ? (
    <div
      style={{
        display: "inline-block",
        maxWidth: "100%",
        boxSizing: "border-box",
        padding: `${24 * frameScale}px ${34 * frameScale}px ${26 * frameScale}px`,
        borderRadius: 22 * frameScale,
        background: "linear-gradient(180deg, rgba(15, 23, 42, 0.88) 0%, rgba(9, 13, 22, 0.94) 100%)",
        border: `${Math.max(1, 1 * frameScale)}px solid rgba(251, 146, 60, 0.28)`,
        boxShadow: `${softCardShadow}, inset 0 ${3.5 * frameScale}px 0 rgba(251, 146, 60, 0.9)`,
      }}
    >
      <p
        style={{
          ...commonHeadline,
          fontSize: headlineSize * 0.88,
          color: "#FFFFFF",
          WebkitTextStroke: "0px transparent",
          textShadow: subtleTextShadow,
        }}
      >
        {headlineText}
      </p>
      {subheadlineText && (
        <p
          style={{
            ...commonSubheadline,
            fontSize: subheadlineSize * 0.88,
            color: "#FED7AA",
            WebkitTextStroke: "0px transparent",
            textShadow: "none",
          }}
        >
          {subheadlineText}
        </p>
      )}
    </div>
  ) : hook.preset === "stat-burst" ? (
    <div
      style={{
        display: "inline-block",
        maxWidth: "100%",
        boxSizing: "border-box",
        padding: `${24 * frameScale}px ${34 * frameScale}px ${26 * frameScale}px`,
        borderRadius: 24 * frameScale,
        background: "radial-gradient(120% 90% at 50% 0%, rgba(250, 204, 21, 0.16) 0%, rgba(10, 14, 24, 0.90) 68%)",
        border: `${Math.max(1, 1.2 * frameScale)}px solid rgba(250, 204, 21, 0.34)`,
        boxShadow: softCardShadow,
      }}
    >
      <p
        style={{
          ...commonHeadline,
          fontSize: headlineSize * 0.9,
          color: "#FEF08A",
          WebkitTextStroke: "0px transparent",
          textShadow: subtleTextShadow,
        }}
      >
        {headlineText}
      </p>
      {subheadlineText && (
        <p
          style={{
            ...commonSubheadline,
            fontSize: subheadlineSize * 0.88,
            color: "#F1F5F9",
            WebkitTextStroke: "0px transparent",
            textShadow: "none",
          }}
        >
          {subheadlineText}
        </p>
      )}
    </div>
  ) : hook.preset === "viral" ? (
    // Before the pill: plain letters on a soft shade.
    <div
      style={{
        display: "inline-block",
        maxWidth: "100%",
        boxSizing: "border-box",
        padding: `${16 * frameScale}px ${22 * frameScale}px`,
        background: "radial-gradient(closest-side, rgba(6, 9, 18, 0.42) 0%, rgba(6, 9, 18, 0.16) 56%, rgba(6, 9, 18, 0) 100%)",
      }}
    >
      <p style={{ ...commonHeadline, fontSize: headlineSize * 0.96 }}>{headlineText}</p>
      {subheadlineText && (
        <p style={{ ...commonSubheadline, fontSize: subheadlineSize * 0.96 }}>{subheadlineText}</p>
      )}
    </div>
  ) : (
    <div
      style={{
        display: "inline-block",
        maxWidth: "100%",
        boxSizing: "border-box",
        padding: `${22 * frameScale}px ${36 * frameScale}px ${24 * frameScale}px`,
        borderRadius: 28 * frameScale,
        background: "linear-gradient(145deg, rgba(15, 23, 42, 0.88) 0%, rgba(23, 37, 84, 0.86) 100%)",
        border: `${Math.max(1, 1.2 * frameScale)}px solid rgba(125, 211, 252, 0.30)`,
        boxShadow: softCardShadow,
      }}
    >
      <p
        style={{
          ...commonHeadline,
          fontSize: headlineSize * 0.85,
          color: "#F8FAFC",
          WebkitTextStroke: "0px transparent",
          textShadow: subtleTextShadow,
        }}
      >
        {headlineText}
      </p>
      {subheadlineText && (
        <p
          style={{
            ...commonSubheadline,
            fontSize: subheadlineSize * 0.86,
            color: "#BAE6FD",
            WebkitTextStroke: "0px transparent",
            textShadow: "none",
          }}
        >
          {subheadlineText}
        </p>
      )}
    </div>
  );

  return (
    <div
      data-headline-hook-text="true"
      dir={dir}
      data-headline-hook-preset={hook.preset}
      style={{
        width: "100%",
        minWidth: 0,
        boxSizing: "border-box",
        textAlign: "center",
        opacity: motion.opacity,
        transform: `translateY(${(motion.translateY + (isCurrent ? backInFramePx(hook.topPercent, heightOf(sizes.headline * presetMetrics.headlineScale)) : 0)) * frameScale}px) scale(${motion.scale})`,
        transformOrigin: "center center",
      }}
    >
      {content}
    </div>
  );
}
