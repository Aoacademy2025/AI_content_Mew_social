import React from "react";
import {
  HEADLINE_HOOK_CANVAS_HEIGHT_PX, headlineHookFontCssFamily, isSplitScreenTitle, isTitleDirection, resolvedTitleFont, titleAccent, TITLE_DIRECTIONS,
  type HeadlineHookConfig, type HeadlineHookPreset,
} from "../lib/headline-hook";
import { keyLines } from "../lib/opening-title";
import { textDir, titleLineEm } from "../lib/title-width";

/** The middle 80 % of the frame: phone apps put their own buttons over the rest. */
const LINE_WIDTH_PX = 864;
const DARK = "5, 8, 15";
/** A tone mark over a vowel reaches up to the line above. */
export const STACKED_MARKS = /[\u0E31\u0E34-\u0E37\u0E47\u0E4D][\u0E48-\u0E4C]|[\u0E48-\u0E4B]\u0E33/u;
const PAPER_LEAD = "#1C1917";

export type TitleLines = { lead: string; key: string[]; leadPx: number; keyPx: number };

/** Sizes both lines so the key line fills the width and the lead stays clearly smaller. */
export function fitTitleLines(
  hook: HeadlineHookConfig,
  text: { lead: string; key: string },
  { width, maxKeyPx, minKeyPx }: {
    width: number; maxKeyPx: number;
    /** A key line that would be smaller than this goes on two lines instead. */
    minKeyPx: number;
  },
): TitleLines {
  const font = resolvedTitleFont(hook);
  const fit = (lines: string[]) => width / Math.max(...lines.map((line) => titleLineEm(line, font)));
  let key = [text.key];
  if (fit(key) < (hook.fontSize ?? minKeyPx)) key = keyLines(text.key, (line) => titleLineEm(line, font));
  const keyPx = Math.round(Math.min(hook.fontSize ?? (key.length > 1 ? maxKeyPx * 0.79 : maxKeyPx), fit(key)));
  const leadPx = text.lead
    ? Math.round(Math.min(Math.max(keyPx * 0.6, 58), 92, fit([text.lead])))
    : 0;
  return { lead: text.lead, key, leadPx, keyPx };
}

/** Nearer than this to the top or the bottom a title looks cut. */
const EDGE_PX = 48;

/** How far a tall title moves so that all of it is in the picture. It hangs on its middle. */
export function backInFramePx(topPercent: number, heightPx: number): number {
  const middle = HEADLINE_HOOK_CANVAS_HEIGHT_PX * topPercent / 100;
  const [above, below] = [middle - heightPx / 2 - EDGE_PX, HEADLINE_HOOK_CANVAS_HEIGHT_PX - EDGE_PX - middle - heightPx / 2];
  return above < 0 ? -above : below < 0 ? Math.max(below, -above) : 0;
}

/** The plate of each headline preset. The older single-size layout paints on the same ones. */
export function presetPlate(
  preset: Exclude<HeadlineHookPreset, "viral" | "news">, frameScale: number,
  /** Six-digit hex for the edge and the glow, when the letters do not have the preset's own colour. */
  accent?: string,
): React.CSSProperties {
  const tint = (own: string) => (accent ? [1, 3, 5].map((i) => Number.parseInt(accent.slice(i, i + 2), 16)).join(", ") : own);
  const px = (n: number) => `${n * frameScale}px`;
  const shadow = `0 ${px(12)} ${px(34)} rgba(0, 0, 0, 0.42)`;
  const line = (width: number, color: string) => `${Math.max(1, width * frameScale)}px solid ${color}`;
  if (preset === "clean") return {
    padding: `${px(22)} ${px(32)} ${px(24)}`, borderRadius: px(24),
    background: "rgba(10, 14, 24, 0.72)", border: line(1, "rgba(255, 255, 255, 0.14)"), boxShadow: shadow,
  };
  if (preset === "banner") return {
    padding: `${px(24)} ${px(34)} ${px(26)}`, borderRadius: px(22),
    background: "linear-gradient(180deg, rgba(15, 23, 42, 0.88) 0%, rgba(9, 13, 22, 0.94) 100%)",
    border: line(1, `rgba(${tint("251, 146, 60")}, 0.28)`),
    boxShadow: `${shadow}, inset 0 ${px(3.5)} 0 rgba(${tint("251, 146, 60")}, 0.9)`,
  };
  if (preset === "stat-burst") return {
    padding: `${px(24)} ${px(34)} ${px(26)}`, borderRadius: px(24),
    background: `radial-gradient(120% 90% at 50% 0%, rgba(${tint("250, 204, 21")}, 0.16) 0%, rgba(10, 14, 24, 0.90) 68%)`,
    border: line(1.2, `rgba(${tint("250, 204, 21")}, 0.34)`), boxShadow: shadow,
  };
  return {
    padding: `${px(22)} ${px(36)} ${px(24)}`, borderRadius: px(28),
    background: "linear-gradient(145deg, rgba(15, 23, 42, 0.88) 0%, rgba(23, 37, 84, 0.86) 100%)",
    border: line(1.2, `rgba(${tint("125, 211, 252")}, 0.30)`), boxShadow: shadow,
  };
}

/** A title in the middle stands on the subject: a wide shade there would dirty it. The letters bring their own. */
const hasShade = (hook: HeadlineHookConfig) => Boolean(hook.shade) && (hook.topPercent < 35 || hook.topPercent > 55);

/** Over this much of the height the shade fades out past the words: clear of the eyes below or above them. */
const SHADE_FADE_PERCENT = 19;

/**
 * Takes the light down behind a title on footage. It is as wide as the picture, comes in from
 * its nearest edge, is full behind the words and fades out past them, so it reads as the light
 * of the shot and not as a box or a smudge.
 */
export function TitleShade({ hook, frameScale, opacity, reachPercent }: {
  hook: HeadlineHookConfig; frameScale: number; opacity: number;
  /** From the middle of the title to the far edge of its words. A pill has its own ground and needs none. */
  reachPercent?: number;
}) {
  if (!hasShade(hook)) return null;
  const { topPercent } = hook;
  const high = topPercent < 35;
  // A pill has its own ground: only the line under it needs help.
  const depth = reachPercent === undefined ? 0.4 : 0.5;
  const spread = reachPercent === undefined ? 28 : reachPercent + SHADE_FADE_PERCENT;
  const from = high ? 0 : Math.max(0, topPercent - spread);
  const to = high ? topPercent + spread : 100;
  // It is full behind the letters and eased out from there: a straight ramp shows its end on a plain sky.
  const full = ((high ? topPercent : 100 - topPercent) + (reachPercent ?? -1)) / (to - from) * 100;
  const stops = Array.from({ length: 9 }, (_, i) => {
    const t = i / 8;
    return `rgba(${DARK}, ${(depth * (1 - t * t * (3 - 2 * t))).toFixed(3)}) ${(full + (100 - full) * t).toFixed(1)}%`;
  });
  const height = HEADLINE_HOOK_CANVAS_HEIGHT_PX * frameScale;
  // The title box starts 6 % in from both sides and is centred on `topPercent`.
  return <div aria-hidden data-title-shade="true" style={{
    position: "absolute", left: "-6.9%", right: "-6.9%", pointerEvents: "none", opacity,
    top: `calc(50% - ${(topPercent - from) / 100 * height}px)`, height: (to - from) / 100 * height,
    background: `linear-gradient(${high ? 180 : 0}deg, ${stops.join(", ")})`,
  }} />;
}

/**
 * Darkness that follows the letters and fades to nothing, for a title that stands on footage
 * without a box: pale, red and blue letters can all be read on a white wall.
 */
export function letterShade(frameScale: number): string {
  // Thin letters throw a thin shadow: the middle ones are laid twice to stay dark between the strokes.
  return [[2, 6, 0.9], [2, 14, 1], [2, 14, 0.9], [2, 28, 1], [2, 28, 0.9], [4, 56, 0.8], [6, 96, 0.6]]
    .map(([y, blur, alpha]) => `0 ${y * frameScale}px ${blur * frameScale}px rgba(${DARK}, ${alpha})`).join(", ");
}

/** Mitr crosses its zero: at a price it reads as another letter. Its numbers come from Kanit, as on the number cards. */
function withPlainZeros(line: string, hook: HeadlineHookConfig): React.ReactNode {
  if (hook.fontFamily || resolvedTitleFont(hook) !== "Mitr" || !line.includes("0")) return line;
  return line.split(/([0-9]+(?:[.,:][0-9]+)*)/u).map((part, index) => (index % 2
    ? <span key={index} style={{ fontFamily: headlineHookFontCssFamily("Kanit") }}>{part}</span> : part));
}

/** A title taken from the script: a small lead line over one large key line. */
export function OpeningTitleView({
  hook, text, frameScale, motion,
}: {
  hook: HeadlineHookConfig;
  text: { lead: string; key: string };
  frameScale: number;
  motion: { opacity: number; translateY: number; scale: number; shade?: number };
}) {
  const px = (n: number) => `${n * frameScale}px`;
  const direction = isTitleDirection(hook.artDirection) ? TITLE_DIRECTIONS[hook.artDirection] : null;
  const layout = direction?.layout;
  const paper = hook.paperInk;
  const seam = isSplitScreenTitle(hook) && hook.topPercent > 42;
  const left = !seam && (layout === "data" || layout === "bulletin");
  const bar = layout === "bulletin" && !seam;
  const ink = layout === "ink";
  const display = layout === "cinema" || layout === "editorial";
  const plated = !paper && (!direction || layout === "soft" || seam);
  const lines = fitTitleLines(hook, text, {
    width: LINE_WIDTH_PX - (plated ? 88 : bar ? 40 : 0),
    maxKeyPx: plated ? 128 : display ? 146 : 152,
    // A plate over a presenter has to stay above the eyes, so it is kept to two lines for longer.
    minKeyPx: plated ? 80 : 100,
  });

  const plate: React.CSSProperties = !plated ? {} : seam ? {
    padding: `${px(14)} ${px(40)} ${px(18)}`, borderRadius: px(22), background: "#FAFCFF",
    boxShadow: `0 ${px(9)} #0899BE, 0 ${px(15)} ${px(30)} #020A2390`,
  } : layout === "soft" ? {
    padding: `${px(16)} ${px(44)} ${px(20)}`, borderRadius: px(40), background: "rgba(3, 28, 34, 0.86)",
  } : hook.preset === "news" ? {
    ...presetPlate("clean", frameScale), background: "rgba(9, 13, 22, 0.9)", borderRadius: px(18),
    borderLeft: `${px(8)} solid #E11D48`,
  } : {
    ...presetPlate(hook.preset === "viral" ? "clean" : hook.preset, frameScale, hook.accent),
    ...(hook.preset === "clean" ? { background: "rgba(10, 14, 24, 0.86)" } : {}),
  };

  const accent = paper ?? (seam ? "#005E86" : hook.accent ?? titleAccent(hook));
  const leadColor = paper ? PAPER_LEAD : seam ? "#0A1935" : display ? "#FFF5DF" : "#FFFFFF";
  // One plain line on a plate already stands out; colour there is for the half that matters.
  const keyColor = plated && !lines.lead && !seam && !direction ? "#FFFFFF" : accent;
  const shaded = hasShade(hook) && !paper && !plated && !ink;
  // The outline and the shadow follow the letters, so nothing dark shows beside them.
  const letters: React.CSSProperties = paper || plated ? { textShadow: "none" } : ink ? {
    WebkitTextStroke: `${px(18)} rgb(${DARK})`, textShadow: `0 ${px(9)} 0 rgb(${DARK})`,
  } : hook.shade ? {
    WebkitTextStroke: `${px(shaded ? (display ? 3 : 4) : display ? 4 : 7)} rgba(${DARK}, ${shaded ? 0.7 : 0.88})`,
    textShadow: letterShade(frameScale),
  } : {
    WebkitTextStroke: `${px(display ? 4 : 7)} rgba(${DARK}, 0.88)`,
    textShadow: `0 ${px(3)} ${px(5)} rgba(${DARK}, 0.9), 0 ${px(6)} ${px(20)} rgba(${DARK}, 0.62), 0 0 ${px(44)} rgba(${DARK}, 0.45)`,
  };
  const hasThai = /[\u0E00-\u0E7F]/u.test(hook.headline);
  const heightPx = (lines.leadPx + lines.keyPx * lines.key.length) * (hasThai ? 1.3 : 1.14) + (plated ? 50 : 0);
  const shiftPx = Math.max(lines.key.length > 1 && hook.topPercent < 30 ? 24 : 0, backInFramePx(hook.topPercent, heightPx));
  // To the foot of the last line, or the head of the first one when the shade comes from below.
  const reachPercent = (heightPx / 2 + (hook.topPercent < 35 ? shiftPx - lines.keyPx * 0.2 : -shiftPx)) / HEADLINE_HOOK_CANVAS_HEIGHT_PX * 100;
  const weight = hook.fontWeight ?? (hook.artDirection === "premium-product" ? 500 : display ? 600 : 700);
  const row: React.CSSProperties = {
    display: "block", whiteSpace: "nowrap", paintOrder: "stroke fill", lineHeight: hasThai ? 1.3 : 1.14,
    letterSpacing: hasThai ? "0.01em" : "-0.01em", ...letters,
    ...(hook.artDirection === "news-fast" ? { transform: "skewX(-6deg)", transformOrigin: "left bottom" } : {}),
  };

  return (
    <>
    {shaded && <TitleShade hook={hook} frameScale={frameScale} opacity={motion.shade ?? motion.opacity} reachPercent={reachPercent} />}
    <div
      data-headline-hook-text="true"
      data-headline-hook-preset={hook.preset}
      data-title-direction={hook.artDirection}
      data-title-tiers={lines.lead ? 2 : 1}
      style={{
        position: "relative", width: "100%", minWidth: 0, boxSizing: "border-box", textAlign: left ? "left" : "center",
        paddingLeft: left ? px(43) : undefined,
        opacity: motion.opacity,
        transform: `translateY(${px(motion.translateY + shiftPx)}) scale(${motion.scale})`,
        transformOrigin: left ? "left center" : "center",
      }}
    >
      <div style={{
        display: "inline-block", boxSizing: "border-box", maxWidth: "100%", textAlign: "inherit",
        transform: ink ? "rotate(-2deg)" : undefined,
        ...(bar ? { position: "relative", padding: `${px(4)} 0 0 ${px(39)}` } : {}),
        ...plate,
      }}>
        {bar && <span aria-hidden style={{
          position: "absolute", left: 0, top: 0, bottom: 0, width: px(11), background: accent,
          boxShadow: hook.shade ? `0 0 ${px(6)} rgba(${DARK}, 0.85), 0 0 ${px(18)} ${px(3)} rgba(${DARK}, 0.8), 0 0 ${px(52)} rgba(${DARK}, 0.6)` : undefined,
        }} />}
        <p dir={textDir(hook.headline)} style={{
          margin: 0, fontFamily: headlineHookFontCssFamily(resolvedTitleFont(hook)),
        }}>
          {lines.lead && <span style={{
            ...row, color: leadColor, fontSize: px(lines.leadPx), fontWeight: hook.fontWeight ?? (display ? 500 : 600),
          }}>{withPlainZeros(lines.lead, hook)}</span>}
          {lines.key.map((line, index) => <span key={index} style={{
            ...row, color: keyColor, fontSize: px(lines.keyPx), fontWeight: weight,
            marginTop: index === 0 && lines.lead && STACKED_MARKS.test(line) ? "0.1em" : undefined,
            // The bar ends with the letters, not with the empty foot of their line.
            marginBottom: bar && index === lines.key.length - 1 ? "-0.1em" : undefined,
          }}>{withPlainZeros(line, hook)}</span>)}
        </p>
      </div>
    </div>
    </>
  );
}
