import React from "react";
import { baseGraphemeCount } from "../lib/card-line-budget";
import { isCurrentLook, type Look } from "../lib/look";
import { lineCuts } from "../lib/phrase-breaks";
import { statLabelLines, type StatCardItem } from "../lib/stat-cards";
import { OverlayGlint } from "./OverlayGlint";

export { statLabelLines };

export type StatCardMotion = {
  opacity: number;
  scale: number;
  translateY: number;
  /** Size of the amount as it lands, 1 = at rest. */
  punch?: number;
  /** Place of the light that runs over the card, 0 to 1. Absent or at an end = none. */
  sheen?: number;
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
const PUNCH_FROM_MS = 120;
/** The landing is over early, so the viewer reads a still amount. */
const landedMs = (durationMs: number) => Math.min(1000, Math.max(STAT_CARD_ENTER_MS, durationMs * 0.45));

/** Shared by browser preview and Remotion so stat cards enter/exit identically. */
export function statCardMotionAt(elapsedMs: number, durationMs: number, look?: Look): StatCardMotion {
  const enter = clamp01(elapsedMs / STAT_CARD_ENTER_MS);
  const exitStart = Math.max(0, durationMs - STAT_CARD_EXIT_MS);
  const exit = elapsedMs <= exitStart ? 0 : clamp01((elapsedMs - exitStart) / STAT_CARD_EXIT_MS);
  const opacity = Math.min(enter, 1 - exit);
  if (!isCurrentLook(look)) {
    return { opacity, scale: 0.88 + 0.12 * easeOutBack(enter) - 0.06 * exit, translateY: (1 - enter) * 18 - exit * 10 };
  }
  const scale = 0.76 + 0.24 * easeOutBack(enter) - 0.08 * exit;
  const translateY = (1 - enter) * 36 - exit * 16;
  // The amount is the script's own from the first frame: a counter would open on a wrong sum.
  const landing = clamp01((elapsedMs - PUNCH_FROM_MS) / (landedMs(durationMs) - PUNCH_FROM_MS));
  const punch = 1 + 0.17 * Math.sin(Math.PI * Math.sqrt(landing)) * (1 - landing);
  return { opacity, scale, translateY, punch, sheen: landing };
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
  look?: Look,
): number {
  const clamped = Math.max(0, Math.min(durationMs, elapsedMs));
  if (playing) return clamped;
  const exitStart = Math.max(0, durationMs - STAT_CARD_EXIT_MS);
  if (exitStart <= STAT_CARD_ENTER_MS) {
    return durationMs / 2;
  }
  return Math.min(exitStart, Math.max(isCurrentLook(look) ? landedMs(durationMs) : STAT_CARD_ENTER_MS, clamped));
}

/** The number leads and a spelled-out unit follows it in a smaller size. */
function statValueLines(valueText: string) {
  const [, number, unit] = /^(.*[0-9๐-๙])([ก-๛A-Za-z.]{2,})$/u.exec(valueText) ?? [valueText, valueText, ""];
  return { number, unit };
}

const words = typeof Intl.Segmenter === "function" ? new Intl.Segmenter("th", { granularity: "word" }) : null;
/** A label too long for one line turns between two phrases: "ตัวถูกกินไฟ | เดือนละ", never "กิน | ไฟ". */
function phraseLabel(text: string): string {
  if (!words || baseGraphemeCount(text) <= 14) return text;
  const turns = new Set(lineCuts(text).filter(({ index, cost }) => cost <= 0.5 && index > 3 && index < text.length - 3).map(({ index }) => index));
  if (!turns.size) return text;
  return [...words.segment(text)].map(({ segment, index }) => (index && !/\s$/u.test(text.slice(0, index)) && !/^\s/u.test(segment) ? turns.has(index) ? "\u200B" : "\u2060" : "") + segment).join("");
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
  const resolvedFont = fontFamily || "'Kanit', 'Noto Sans Thai', sans-serif";
  const px = (n: number) => `${n * frameScale}px`;
  if (!isCurrentLook(card.look)) return (
    <div
      data-stat-card="true"
      data-stat-value={card.valueText}
      style={{
        display: "inline-flex", alignItems: "center", gap: px(18), padding: `${px(16)} ${px(26)}`, borderRadius: px(24),
        background: "linear-gradient(135deg, rgba(10, 12, 24, 0.92) 0%, rgba(24, 20, 44, 0.88) 100%)",
        border: `${Math.max(1.5, 2.5 * frameScale)}px solid rgba(251, 191, 36, 0.65)`,
        boxShadow: `0 ${px(14)} ${px(36)} rgba(0, 0, 0, 0.52), 0 0 ${px(24)} rgba(251, 191, 36, 0.18)`,
        backdropFilter: "blur(12px)",
        opacity: motion.opacity,
        transform: `translateY(${motion.translateY * frameScale}px) scale(${motion.scale})`,
        transformOrigin: "center top", maxWidth: "88%", fontFamily: resolvedFont,
      }}
    >
      <span
        data-stat-card-number="true"
        style={{
          fontSize: px(56), fontWeight: 900, lineHeight: 1, letterSpacing: px(-1), whiteSpace: "nowrap",
          color: card.accentColor || "#FBBF24", textShadow: `0 ${px(3)} ${px(12)} rgba(0, 0, 0, 0.65)`,
        }}
      >
        {card.valueText}
      </span>
      <div style={{
        width: `${Math.max(1, 2 * frameScale)}px`, alignSelf: "stretch", borderRadius: 999,
        background: "rgba(255, 255, 255, 0.18)",
      }} />
      <span
        data-stat-card-label="true"
        style={{ fontSize: px(30), fontWeight: 600, lineHeight: 1.2, color: "#F8FAFC", textAlign: "left" }}
      >
        {card.labelText}
      </span>
    </div>
  );
  const accent = card.accentColor || "#FACC15";
  // Work in 1080px units so preview and export choose the same type scale.
  // Grouping separators and Thai tone marks take less space than full digits.
  const { number, unit } = statValueLines(card.valueText);
  const sheen = motion.sheen ?? 0;
  const { above, below, lead, tail } = statLabelLines(card);
  const small = (text: string, size: number) => text ? baseGraphemeCount(text) * size + 0.3 : 0;
  const units = baseGraphemeCount(number) - (number.match(/[.,]/gu)?.length ?? 0) * 0.6 + small(unit + tail, 0.6) + small(lead, 0.44);
  const labelLength = Math.max(baseGraphemeCount(above), baseGraphemeCount(below));
  const ruled = labelLength > 0 && labelLength <= 14 && !(above && below);
  const compact = units <= 4.5 && labelLength <= 11;
  const numberSize = Math.min(234, 1210 / Math.max(1, units));
  const labelSize = Math.min(80, Math.max(56, 1180 / Math.max(1, labelLength)));
  const rule: React.CSSProperties = {
    width: px(80), height: px(4), minWidth: 0,
    background: "linear-gradient(90deg, transparent, #f7c842)",
  };
  const label = (text: string, place: "above" | "below") => (
    <div
      data-stat-card-label={place}
      style={{
        display: "flex", alignItems: "center", gap: px(23), maxWidth: "100%",
        fontSize: px(labelSize), fontWeight: 700, lineHeight: 1.28, color: "#fffdf8",
        // Digits leave the top of their line empty.
        marginBottom: place === "above" ? px(-20) : undefined,
      }}
    >
      {ruled && <span aria-hidden style={rule} />}
      {/* The lines beside a label give way before it turns. */}
      <span style={{ minWidth: 0, ...(ruled ? { flexShrink: 0, maxWidth: `calc(100% - ${px(46)})` } : {}), overflowWrap: "break-word", textWrap: "balance" }}>{phraseLabel(text)}</span>
      {ruled && <span aria-hidden style={{ ...rule, transform: "rotate(180deg)" }} />}
    </div>
  );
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
      {sheen > 0 && sheen < 1 && (
        <div aria-hidden style={{ position: "absolute", inset: 0, overflow: "hidden", borderRadius: "inherit" }}>
          <div style={{
            position: "absolute", top: "-30%", bottom: "-30%", left: 0, width: "34%",
            background: "linear-gradient(90deg, #fff6cf00, #fff6cf5c, #fff6cf00)",
            opacity: Math.sin(Math.PI * sheen),
            transform: `translateX(${-120 + 460 * sheen}%) rotate(14deg)`,
          }} />
        </div>
      )}
      <OverlayGlint size={52 * frameScale} style={{ top: px(-28), right: px(38) }} />
      <OverlayGlint size={30 * frameScale} style={{ bottom: px(-9), left: px(22) }} />
      {above && label(above, "above")}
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
          transform: `scale(${motion.punch ?? 1})`,
        }}
      >
        {lead && <span style={{ fontSize: "0.44em", marginRight: "0.3em", color: "#fffdf8" }}>{lead}</span>}
        {number}
        {unit + tail && <span style={{ fontSize: "0.6em", marginLeft: "0.22em" }}>{unit + tail}</span>}
      </span>
      {below && label(below, "below")}
    </div>
  );
}
