import {
  buildMotionBrollUri,
  normalizeMotionTemplateConfig,
  type MotionTemplateConfig,
} from "@/lib/motion-broll-catalog";

export type StyleCommunityWindowOverrideEntry = {
  motionTemplate: MotionTemplateConfig;
  itemSlug?: string;
  version?: string;
  /** A starter belongs to the whole look. A window was picked separately by the editor. */
  scope?: "starter" | "window";
  /** Nobody chose the window: the clip decides it once its presenter and windows are known. */
  unplaced?: true;
};

export type StyleCommunityWindowOverrideMap = Record<string, StyleCommunityWindowOverrideEntry>;

/**
 * Validates and normalizes `draftJson.styleCommunityWindowOverrides` so malformed
 * window indices or motion payloads never leak into jobs or Remotion configs.
 */
export function normalizeStyleCommunityWindowOverrides(
  raw: unknown,
): StyleCommunityWindowOverrideMap | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const out: StyleCommunityWindowOverrideMap = {};
  let count = 0;

  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    const idx = Number(key);
    if (!Number.isInteger(idx) || idx < 0 || idx >= 120) continue;
    if (!value || typeof value !== "object" || Array.isArray(value)) continue;
    const record = value as Record<string, unknown>;
    const normalizedMotion = normalizeMotionTemplateConfig(record.motionTemplate);
    if (!normalizedMotion) continue;

    const itemSlug =
      typeof record.itemSlug === "string" && record.itemSlug.trim()
        ? record.itemSlug.trim().slice(0, 120)
        : undefined;
    const version =
      typeof record.version === "string" && record.version.trim()
        ? record.version.trim().slice(0, 32)
        : undefined;

    out[String(idx)] = {
      motionTemplate: normalizedMotion,
      ...(itemSlug ? { itemSlug } : {}),
      ...(version ? { version } : {}),
      ...(record.scope === "starter" || record.scope === "window" ? { scope: record.scope } : {}),
      ...(record.unplaced === true ? { unplaced: true as const } : {}),
    };
    count += 1;
    if (count >= 48) break;
  }

  return count > 0 ? out : undefined;
}

/** The first window that shows at least a readable card beside the presenter's seconds. */
export function firstClearWindow<T extends { startMs: number; endMs: number }>(
  windows: readonly T[],
  presenter: readonly { startMs: number; endMs: number }[],
): T | undefined {
  return windows.find((window) => window.endMs - window.startMs - presenter.reduce(
    (sum, span) => sum + Math.max(0, Math.min(window.endMs, span.endMs) - Math.max(window.startMs, span.startMs)), 0,
  ) >= 1_500);
}

/** Moves an insert nobody gave a window to `index`; one with a chosen window stays where it is. */
export function placeUnplacedInsert(raw: unknown, index: number): StyleCommunityWindowOverrideMap | undefined {
  const overrides = normalizeStyleCommunityWindowOverrides(raw);
  if (!overrides || index < 0) return overrides;
  return Object.fromEntries(Object.entries(overrides).map(([key, { unplaced, ...entry }]) =>
    [unplaced ? String(index) : key, entry]));
}

export const MIN_MOTION_INSERT_HOLD_SEC = 4.2;
export const MIN_MOTION_NEIGHBOR_HOLD_SEC = 2.0;
export const PREFERRED_MOTION_NEIGHBOR_HOLD_SEC = 2.5;

/**
 * Ensures any window carrying a `motion_broll` override has enough screen time
 * for its animated card/timeline to be read comfortably (`>= 4.2s` by default),
 * borrowing surplus time from adjacent non-overridden windows without changing
 * window count, total timeline duration, or leaving gaps/overlaps.
 */
export function enforceMotionOverrideWindowMinHoldMs<
  T extends { startMs: number; endMs: number },
>(
  windows: readonly T[],
  rawOverrides: unknown,
  audioEndMs?: number,
  options?: {
    minHoldMs?: number;
    minNeighborMs?: number;
    minOpeningWindowMs?: number;
  },
): T[] {
  const normalized = normalizeStyleCommunityWindowOverrides(rawOverrides);
  if (!normalized || !Array.isArray(windows) || windows.length < 2) {
    return [...windows];
  }

  const out = windows.map((w) => ({ ...w }));
  const totalMs =
    typeof audioEndMs === "number" && Number.isFinite(audioEndMs) && audioEndMs > 0
      ? Math.round(audioEndMs)
      : Math.round(out[out.length - 1]!.endMs);
  const requestedMinMs = Math.round(
    options?.minHoldMs ?? MIN_MOTION_INSERT_HOLD_SEC * 1_000,
  );
  const targetMinMs = Math.min(requestedMinMs, Math.floor(totalMs * 0.45));
  const minNeighborMs = Math.max(
    1_000,
    Math.round(options?.minNeighborMs ?? MIN_MOTION_NEIGHBOR_HOLD_SEC * 1_000),
  );
  const preferredNeighborMs = Math.max(
    minNeighborMs,
    Math.round(PREFERRED_MOTION_NEIGHBOR_HOLD_SEC * 1_000),
  );
  const minOpeningMs = Math.max(
    minNeighborMs,
    Math.round(options?.minOpeningWindowMs ?? 3_000),
  );

  for (let idx = 0; idx < out.length; idx += 1) {
    if (!normalized[String(idx)]) continue;
    const curDur = out[idx]!.endMs - out[idx]!.startMs;
    if (curDur >= targetMinMs) continue;

    let needMs = targetMinMs - curDur;

    // HERO-161: First try borrowing while keeping neighbors >= 2.5s (B-roll pacing floor),
    // while keeping a tight opening hook (< 3.5s) untouched whenever the following window
    // alone can satisfy the hold within `minNeighborMs`.
    const borrowAfter = (floorMs: number) => {
      if (needMs <= 0 || idx + 1 >= out.length || normalized[String(idx + 1)]) return;
      const nextFloor = idx + 1 === 0 ? Math.max(minOpeningMs, floorMs) : floorMs;
      const availAfter = Math.max(0, (out[idx + 1]!.endMs - out[idx + 1]!.startMs) - nextFloor);
      const takeAfter = Math.min(needMs, availAfter);
      if (takeAfter > 0) {
        out[idx]!.endMs += takeAfter;
        out[idx + 1]!.startMs += takeAfter;
        needMs -= takeAfter;
      }
    };
    const borrowBefore = (floorMs: number) => {
      if (needMs <= 0 || idx - 1 < 0 || normalized[String(idx - 1)]) return;
      const prevFloor = idx - 1 === 0 ? Math.max(minOpeningMs, floorMs) : floorMs;
      const availBefore = Math.max(0, (out[idx - 1]!.endMs - out[idx - 1]!.startMs) - prevFloor);
      const takeBefore = Math.min(needMs, availBefore);
      if (takeBefore > 0) {
        out[idx - 1]!.endMs -= takeBefore;
        out[idx]!.startMs -= takeBefore;
        needMs -= takeBefore;
      }
    };

    const prevIsTightOpeningHook =
      idx - 1 === 0
      && (out[0]!.endMs - out[0]!.startMs) < Math.max(minOpeningMs + 500, 3_500);

    borrowAfter(preferredNeighborMs);
    if (prevIsTightOpeningHook) {
      borrowAfter(minNeighborMs);
      borrowBefore(preferredNeighborMs);
      borrowBefore(minNeighborMs);
    } else {
      borrowBefore(preferredNeighborMs);
      borrowAfter(minNeighborMs);
      borrowBefore(minNeighborMs);
    }
  }

  return out;
}

/**
 * Overlays modular per-window `motion_broll` inserts applied before base render
 * onto constructed `bgVideos[]` without disturbing non-overridden windows,
 * while guaranteeing sufficient hold time & procedural `clipDuration`.
 */
export function applyStyleCommunityWindowOverridesToBgVideos<
  T extends Record<string, unknown>,
>(
  bgVideos: readonly T[],
  rawOverrides: unknown,
): T[] {
  const normalized = normalizeStyleCommunityWindowOverrides(rawOverrides);
  if (!normalized || !Array.isArray(bgVideos) || bgVideos.length === 0) {
    return [...bgVideos];
  }

  const out = bgVideos.map((seg, idx) => {
    const entry = normalized[String(idx)];
    if (!entry) return { ...seg };
    const startSec = Number(seg.start);
    const endSec = Number(seg.end);
    const segDurSec =
      Number.isFinite(startSec) && Number.isFinite(endSec) && endSec > startSec
        ? endSec - startSec
        : MIN_MOTION_INSERT_HOLD_SEC;
    return {
      ...seg,
      src: buildMotionBrollUri(entry.motionTemplate.templateId),
      provider: "motion",
      brollEnabled: true,
      motionTemplate: entry.motionTemplate,
      clipDuration: Math.max(Number(seg.clipDuration) || 0, Math.ceil(segDurSec + 1), 6),
    } as T;
  });

  // Defense in depth (e.g. upload or post-config paths that bypassed brollWindows min-hold):
  // expand short overridden segments up to 4.0s using surplus neighbor budget when safe.
  const fallbackMinSec = 4.0;
  for (let idx = 0; idx < out.length; idx += 1) {
    if (!normalized[String(idx)]) continue;
    const seg = out[idx] as Record<string, unknown>;
    const startSec = Number(seg.start);
    const endSec = Number(seg.end);
    if (!Number.isFinite(startSec) || !Number.isFinite(endSec) || endSec <= startSec) continue;
    let needSec = fallbackMinSec - (endSec - startSec);
    if (needSec <= 0.05) continue;

    for (const neighborFloorSec of [PREFERRED_MOTION_NEIGHBOR_HOLD_SEC, MIN_MOTION_NEIGHBOR_HOLD_SEC]) {
      if (needSec > 0 && idx + 1 < out.length && !normalized[String(idx + 1)]) {
        const nextSeg = out[idx + 1] as Record<string, unknown>;
        const nStart = Number(nextSeg.start);
        const nEnd = Number(nextSeg.end);
        if (
          nextSeg.timelineAligned !== true
          && Number.isFinite(nStart)
          && Number.isFinite(nEnd)
        ) {
          const avail = Math.max(0, (nEnd - nStart) - neighborFloorSec);
          const take = Math.min(needSec, avail);
          if (take > 0) {
            seg.end = Number((Number(seg.end) + take).toFixed(3));
            nextSeg.start = seg.end;
            needSec -= take;
          }
        }
      }

      if (needSec > 0 && idx - 1 >= 0 && !normalized[String(idx - 1)]) {
        const prevSeg = out[idx - 1] as Record<string, unknown>;
        const pStart = Number(prevSeg.start);
        const pEnd = Number(prevSeg.end);
        if (
          prevSeg.timelineAligned !== true
          && Number.isFinite(pStart)
          && Number.isFinite(pEnd)
        ) {
          const prevFloor = idx - 1 === 0 ? 3.0 : neighborFloorSec;
          const avail = Math.max(0, (pEnd - pStart) - prevFloor);
          const take = Math.min(needSec, avail);
          if (take > 0) {
            prevSeg.end = Number((pEnd - take).toFixed(3));
            seg.start = prevSeg.end;
            needSec -= take;
          }
        }
      }

      if (needSec <= 0.05) break;
    }

    const finalDur = Number(seg.end) - Number(seg.start);
    seg.clipDuration = Math.max(Number(seg.clipDuration) || 0, Math.ceil(finalDur + 1), 6);
  }

  return out;
}
