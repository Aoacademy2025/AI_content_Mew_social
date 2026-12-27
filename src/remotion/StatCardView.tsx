import React from "react";
import { baseGraphemeCount } from "../lib/card-line-budget";
import { countDigits, numberParts } from "../lib/motion-number-scene";
import type { StatCardItem } from "../lib/stat-cards";
import { OverlayGlint } from "./OverlayGlint";

export type StatCardMotion = {
  opacity: number;
  scale: number;
  translateY: number;
  /** How far the amount has counted up, 0 to 1. Absent = the final amount. */
  count?: number;
};

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const easeOutBack = (x: number) => {
  const c1 = 1.70158;
  const c3 = c1 + 1;
  const t = clamp01(x);
  return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
};

export const STAT_CARD_ENTER_MS = 240;
export const STAT_CARD_EXIT_MS = 200;
const COUNT_FROM_MS = 100;
/** The count is over early, so the amount itself is what the viewer reads. */
const countEndMs = (durationMs: number) => Math.min(1000, Math.max(STAT_CARD_ENTER_MS, durationMs * 0.45));

/** Shared by browser preview and Remotion so stat cards enter/exit identically. */
export function statCardMotionAt(elapsedMs: number, durationMs: number): StatCardMotion {
  const enter = clamp01(elapsedMs / STAT_CARD_ENTER_MS);
  const exitStart = Math.max(0, durationMs - STAT_CARD_EXIT_MS);
  const exit = elapsedMs <= exitStart ? 0 : clamp01((elapsedMs - exitStart) / STAT_CARD_EXIT_MS);
  const opacity = Math.min(enter, 1 - exit);
  const scale = 0.76 + 0.24 * easeOutBack(enter) - 0.08 * exit;
  const translateY = (1 - enter) * 36 - exit * 16;
  const count = 1 - (1 - clamp01((elapsedMs - COUNT_FROM_MS) / (countEndMs(durationMs) - COUNT_FROM_MS))) ** 3;
  return { opacity, scale, translateY, count };
}

/**
 * Resolves the elapsed timestamp used for preview motion:
 * - While playing, uses the exact `elapsedMs` to match Remotion frame-for-frame.
 * - While paused (e.g. clicking a caption card seeks to `startMs + 10ms`), settles into
 *   the full-opacity steady window so the badge is clearly legible instead of ~4% opacity.
 */
export function statCardPreviewElapsedMs(
  elapsedMs: number,
  durationMs: number,
  playing: boolean,
): number {
  const clamped = Math.max(0, Math.min(durationMs, elapsedMs));
  if (playing) return clamped;
  const exitStart = Math.max(0, durationMs - STAT_CARD_EXIT_MS);
  if (exitStart <= STAT_CARD_ENTER_MS) {
    return durationMs / 2;
  }
  return Math.min(exitStart, Math.max(countEndMs(durationMs), clamped));
}

/** The number leads and a spelled-out unit follows it in a smaller size. */
function statValueLines(valueText: string, count: number) {
  const [, number, unit] = /^(.*[0-9๐-๙])([ก-๛A-Za-z.]{2,})$/u.exec(valueText) ?? [valueText, valueText, ""];
  const parts = count < 1 ? numberParts(number) : undefined;
  return { number, unit, shown: parts ? number.replace(parts.digits, countDigits(parts, count)) : number };
}

export function StatCardBadge({
  card,
  frameScale = 1,
  motion = { opacity: 1, scale: 1, translateY: 0 },
  fontFamily,
}: {
  card: StatCardItem;
  frameScale?: number;
  motion?: StatCardMotion;
  fontFamily?: string;
}) {
  const accent = card.accentColor || "#FACC15";
  const resolvedFont = fontFamily || "'Kanit', 'Noto Sans Thai', sans-serif";
  const px = (n: number) => `${n * frameScale}px`;
  // Work in 1080px units so preview and export choose the same type scale.
  // Grouping separators and Thai tone marks take less space than full digits.
  const { number, unit, shown } = statValueLines(card.valueText, motion.count ?? 1);
  const units = baseGraphemeCount(number) - (number.match(/[.,]/gu)?.length ?? 0) * 0.6 + (unit ? baseGraphemeCount(unit) * 0.6 + 0.3 : 0);
  const labelLength = baseGraphemeCount(card.labelText);
  const compact = units <= 4.5 && labelLength <= 12;
  const numberSize = Math.min(234, 1210 / Math.max(1, units));
  const labelSize = Math.min(69, Math.max(52, 1180 / Math.max(1, labelLength)));
  const rule: React.CSSProperties = {
    width: px(80), height: px(4), minWidth: 0,
    background: "linear-gradient(90deg, transparent, #f7c842)",
  };
  return (
    <div
      data-stat-card="true"
      data-stat-value={card.valueText}
      style={{
        display: "inline-flex",
        flexDirection: "column", position: "relative", boxSizing: "border-box",
        alignItems: "center", justifyContent: "center", textAlign: "center",
        width: px(compact ? 740 : 904), maxWidth: "100%",
        minHeight: px(compact ? 458 : 412), gap: px(24), padding: `${px(28)} ${px(30)}`,
        borderRadius: px(68),
        background: "radial-gradient(ellipse at 50% -130%, #37465b, #101929 64%, #0b1022 88%, #161125)",
        border: `${px(5)} solid #ffd75e`,
        boxShadow: `0 ${px(11)} 0 #724018, 0 ${px(17)} 0 ${px(2)} #120d1a, 0 ${px(35)} ${px(58)} #00111391, 0 0 ${px(47)} #fff29e46, inset 0 ${px(5)} ${px(8)} #fff8d324`,
        opacity: motion.opacity,
        transform: `translateY(${motion.translateY * frameScale}px) scale(${motion.scale})`,
        fontFamily: resolvedFont,
      }}
    >
      <OverlayGlint size={52 * frameScale} style={{ top: px(-28), right: px(38) }} />
      <OverlayGlint size={30 * frameScale} style={{ bottom: px(-9), left: px(22) }} />
      <span
        data-stat-card-number="true"
        style={{
          fontSize: px(numberSize),
          fontWeight: 900,
          lineHeight: /[ก-ฺเ-๎]/u.test(card.valueText) ? 1.14 : 1,
          color: accent,
          letterSpacing: "0.012em", fontVariantNumeric: "tabular-nums",
          textShadow: `0 ${px(6)} 0 #573215, 0 ${px(13)} ${px(20)} #040517`,
          maxWidth: "100%", overflowWrap: "break-word",
        }}
      >
        {shown}
        {unit && <span style={{ fontSize: "0.6em", marginLeft: "0.22em" }}>{unit}</span>}
      </span>
      <div
        data-stat-card-label="true"
        style={{
          display: "flex", alignItems: "center", gap: px(23), maxWidth: "100%",
          fontSize: px(labelSize), fontWeight: 600, lineHeight: 1.28, color: "#fffdf8",
        }}
      >
        {labelLength <= 14 && <span aria-hidden style={rule} />}
        <span style={{ minWidth: 0, overflowWrap: "break-word", textWrap: "balance" }}>{card.labelText}</span>
        {labelLength <= 14 && <span aria-hidden style={{ ...rule, transform: "rotate(180deg)" }} />}
      </div>
    </div>
  );
}
