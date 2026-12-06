import {
  buildMotionBrollUri,
  normalizeMotionTemplateConfig,
  type MotionTemplateConfig,
} from "@/lib/motion-broll-catalog";

export type StyleCommunityWindowOverrideEntry = {
  motionTemplate: MotionTemplateConfig;
  itemSlug?: string;
  version?: string;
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
    };
    count += 1;
    if (count >= 48) break;
  }

  return count > 0 ? out : undefined;
}

/**
 * Overlays modular per-window `motion_broll` inserts applied before base render
 * onto constructed `bgVideos[]` without disturbing non-overridden windows.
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

  return bgVideos.map((seg, idx) => {
    const entry = normalized[String(idx)];
    if (!entry) return seg;
    return {
      ...seg,
      src: buildMotionBrollUri(entry.motionTemplate.templateId),
      provider: "motion",
      brollEnabled: true,
      motionTemplate: entry.motionTemplate,
    } as T;
  });
}
