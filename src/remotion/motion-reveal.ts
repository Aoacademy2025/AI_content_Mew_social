import type { MotionTemplateConfig } from "../lib/motion-broll-catalog";

/** Entrance of the last text plus the still hold every finished card needs. */
const FINISH_SECONDS = 1.2;
/** The picture leads the voice slightly, so the words never arrive after they are heard. */
const LEAD_SECONDS = 0.14;

export type MotionClock = {
  /** When each text of the card appears, in seconds from its start. */
  at: number[];
  /** Length of the card in seconds. */
  total: number;
  /** True when the card knows its spoken times, so it carries the whole script of its span. */
  spoken: boolean;
};

/**
 * Spoken times come from `props.revealAtMs`, aligned with the card's texts in reading
 * order. Without them (older projects, catalog previews) the texts are spaced evenly.
 */
export function motionClock(config: MotionTemplateConfig, count: number, durationMs?: number): MotionClock {
  const total = durationMs && Number.isFinite(durationMs) && durationMs > 0 ? durationMs / 1000 : 5;
  const raw = (config.props as { revealAtMs?: unknown } | undefined)?.revealAtMs;
  const times = Array.isArray(raw) ? raw.filter((n): n is number => typeof n === "number" && Number.isFinite(n) && n >= 0) : [];
  // A short list may start complete, so its last line can always be read.
  const least = config.props?.listStyle ? Math.min(total * 0.45, Math.max(0, total - 1)) : total * 0.45;
  const latest = Math.max(least, total - FINISH_SECONDS);
  const spoken = count > 0 && times.length === count && times.every((n, i) => !i || n >= times[i - 1]);
  const at = Array.from({ length: count }, (_, i) => spoken
    ? Math.min(latest, Math.max(0, times[i] / 1000 - LEAD_SECONDS))
    : i * Math.min(latest, total * 0.6) / Math.max(1, count - 1));
  return { at, total, spoken };
}
