import React from "react";
import {
  headlineHookFontCssFamily, isSplitScreenTitle, isTitleDirection, resolvedTitleFont, TITLE_DIRECTIONS,
  type HeadlineHookConfig, type HeadlineHookPreset,
} from "../lib/headline-hook";
import { keyLines } from "../lib/opening-title";
import { titleLineEm } from "../lib/title-width";

/** The middle 80 % of the frame: phone apps put their own buttons over the rest. */
const LINE_WIDTH_PX = 864;
const DARK = "5, 8, 15";
/** A tone mark over a vowel reaches up to the line above. */
const STACKED_MARKS = /[\u0E31\u0E34-\u0E37\u0E47\u0E4D][\u0E48-\u0E4C]|[\u0E48-\u0E4B]\u0E33/u;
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

/** The plate of each headline preset. The older single-size layout paints on the same ones. */
export function presetPlate(
  preset: Exclude<HeadlineHookPreset, "viral" | "news">, frameScale: number,
): React.CSSProperties {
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
    border: line(1, "rgba(251, 146, 60, 0.28)"),
    boxShadow: `${shadow}, inset 0 ${px(3.5)} 0 rgba(251, 146, 60, 0.9)`,
  };
  if (preset === "stat-burst") return {
    padding: `${px(24)} ${px(34)} ${px(26)}`, borderRadius: px(24),
    background: "radial-gradient(120% 90% at 50% 0%, rgba(250, 204, 21, 0.16) 0%, rgba(10, 14, 24, 0.90) 68%)",
    border: line(1.2, "rgba(250, 204, 21, 0.34)"), boxShadow: shadow,
  };
  return {
    padding: `${px(22)} ${px(36)} ${px(24)}`, borderRadius: px(28),
    background: "linear-gradient(145deg, rgba(15, 23, 42, 0.88) 0%, rgba(23, 37, 84, 0.86) 100%)",
    border: line(1.2, "rgba(125, 211, 252, 0.30)"), boxShadow: shadow,
  };
}

const PLATE_ACCENT: Record<Exclude<HeadlineHookPreset, "viral">, string> = {
  clean: "#FDE68A", news: "#FF9AA6", banner: "#FDBA74", "stat-burst": "#FEF08A", "question-pill": "#7DD3FC",
};

/** A title taken from the script: a small lead line over one large key line. */
export function OpeningTitleView({
  hook, text, frameScale, motion,
}: {
  hook: HeadlineHookConfig;
  text: { lead: string; key: string };
  frameScale: number;
  motion: { opacity: number; translateY: number; scale: number };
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
    ...presetPlate(hook.preset === "viral" ? "clean" : hook.preset, frameScale),
    ...(hook.preset === "clean" ? { background: "rgba(10, 14, 24, 0.86)" } : {}),
  };

  const accent = paper ?? (seam ? "#005E86" : direction?.accent ?? PLATE_ACCENT[hook.preset === "viral" ? "clean" : hook.preset]);
  const leadColor = paper ? PAPER_LEAD : seam ? "#0A1935" : display ? "#FFF5DF" : "#FFFFFF";
  // One plain line on a plate already stands out; colour there is for the half that matters.
  const keyColor = plated && !lines.lead && !seam && !direction ? "#FFFFFF" : accent;
  // The outline and the shadow follow the letters, so nothing dark shows beside them.
  const letters: React.CSSProperties = paper || plated ? { textShadow: "none" } : ink ? {
    WebkitTextStroke: `${px(18)} rgb(${DARK})`, textShadow: `0 ${px(9)} 0 rgb(${DARK})`,
  } : {
    WebkitTextStroke: `${px(display ? 4 : 7)} rgba(${DARK}, 0.88)`,
    textShadow: `0 ${px(3)} ${px(5)} rgba(${DARK}, 0.9), 0 ${px(6)} ${px(20)} rgba(${DARK}, 0.62), 0 0 ${px(44)} rgba(${DARK}, 0.45)`,
  };
  const hasThai = /[\u0E00-\u0E7F]/u.test(hook.headline);
  const weight = hook.fontWeight ?? (hook.artDirection === "premium-product" ? 500 : display ? 600 : 700);
  const row: React.CSSProperties = {
    display: "block", whiteSpace: "nowrap", paintOrder: "stroke fill", lineHeight: hasThai ? 1.3 : 1.14,
    letterSpacing: hasThai ? "0.01em" : "-0.01em", ...letters,
    ...(hook.artDirection === "news-fast" ? { transform: "skewX(-6deg)", transformOrigin: "left bottom" } : {}),
  };

  return (
    <div
      data-headline-hook-text="true"
      data-headline-hook-preset={hook.preset}
      data-title-direction={hook.artDirection}
      data-title-tiers={lines.lead ? 2 : 1}
      style={{
        width: "100%", minWidth: 0, boxSizing: "border-box", textAlign: left ? "left" : "center",
        paddingLeft: left ? px(43) : undefined,
        opacity: motion.opacity,
        transform: `translateY(${px(motion.translateY + (lines.key.length > 1 && hook.topPercent < 30 ? 24 : 0))}) scale(${motion.scale})`,
        transformOrigin: left ? "left center" : "center",
      }}
    >
      <div style={{
        display: "inline-block", boxSizing: "border-box", maxWidth: "100%", textAlign: "inherit",
        transform: ink ? "rotate(-2deg)" : undefined,
        ...(bar ? { borderLeft: `${px(11)} solid ${accent}`, padding: `${px(4)} 0 ${px(8)} ${px(28)}` } : {}),
        ...plate,
      }}>
        <p style={{
          margin: 0, fontFamily: headlineHookFontCssFamily(resolvedTitleFont(hook)),
        }}>
          {lines.lead && <span style={{
            ...row, color: leadColor, fontSize: px(lines.leadPx), fontWeight: hook.fontWeight ?? (display ? 500 : 600),
          }}>{lines.lead}</span>}
          {lines.key.map((line, index) => <span key={index} style={{
            ...row, color: keyColor, fontSize: px(lines.keyPx), fontWeight: weight,
            marginTop: index === 0 && lines.lead && STACKED_MARKS.test(line) ? "0.1em" : undefined,
          }}>{line}</span>)}
        </p>
      </div>
    </div>
  );
}
