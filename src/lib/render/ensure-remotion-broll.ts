import fs from "node:fs";
import {
  compatibleMarkerPath,
  normalizedMarkerPath,
  normalizeForRemotion,
} from "@/lib/broll-asset-lib";
import type { SafeInputDemuxer } from "@/lib/media-probe-args";
import { resolveContainedFastBrollMedia } from "@/lib/render/fast-broll-compositor";

export type RemotionBrollEntry = {
  src?: unknown;
  brollEnabled?: unknown;
};

/**
 * Remotion `<OffthreadVideo>` fallback safety net (HERO-149):
 *
 * `fetch-stock` skips upfront libx264 re-encoding for stock MP4s that are already
 * browser + `fast-broll-compositor` compatible (marking them with `.fast-compat`
 * instead of `.normalized`). If a job later falls back to Remotion `renderMedia` or
 * `renderStill` (`ShortVideoComposition`), this helper lazily normalizes any
 * `.fast-compat` stock clips to strict 30fps CFR / `-bf 0` / `tv/bt709` before
 * Remotion mounts `<OffthreadVideo>` on them.
 *
 * Normalization runs in parallel (bounded internally by `NORMALIZE_CONCURRENCY`)
 * and upgrades each file to `.normalized` so subsequent Remotion renders skip it.
 */
export async function ensureRemotionNormalizedBgVideos(opts: {
  bgVideos: ReadonlyArray<RemotionBrollEntry | null | undefined>;
  rendersDir: string;
  jobId: string;
  isCancelled?: () => boolean;
}): Promise<{ checkedCount: number; normalizedCount: number; failedCount: number; durationMs: number }> {
  const targets = new Map<string, SafeInputDemuxer>();
  for (const entry of opts.bgVideos) {
    if (!entry || entry.brollEnabled === false || typeof entry.src !== "string" || !entry.src.trim()) {
      continue;
    }
    const media = resolveContainedFastBrollMedia(entry.src, opts.rendersDir, ["video"]);
    if (!media) continue;
    if (targets.has(media.realpath)) continue;
    if (fs.existsSync(normalizedMarkerPath(media.realpath))) continue;
    if (!fs.existsSync(compatibleMarkerPath(media.realpath))) continue;
    targets.set(media.realpath, media.demuxer);
  }

  if (targets.size === 0) {
    return { checkedCount: 0, normalizedCount: 0, failedCount: 0, durationMs: 0 };
  }

  const startedAt = Date.now();
  let normalizedCount = 0;
  let failedCount = 0;

  await Promise.all(
    [...targets.entries()].map(async ([filePath, demuxer]) => {
      if (opts.isCancelled?.()) return;
      const result = await normalizeForRemotion(filePath, { inputFormat: demuxer });
      if (result.status === "normalized") normalizedCount++;
      else if (result.status === "failed") failedCount++;
    }),
  );

  const durationMs = Date.now() - startedAt;
  if (normalizedCount > 0 || failedCount > 0) {
    console.log(
      `[Render] job=${opts.jobId} lazy-normalized ${normalizedCount}/${targets.size} fast-compat stock clip(s) before Remotion fallback` +
        `${failedCount > 0 ? ` (${failedCount} failed)` : ""} in ${durationMs}ms`,
    );
  }

  return {
    checkedCount: targets.size,
    normalizedCount,
    failedCount,
    durationMs,
  };
}
