// A press on a finished-clip download button. nginx serves the files itself, so this is the
// only thing the app ever learns about a download (docs/ops/clip-download-metric.md).

import { trackEvent } from "@/lib/client-telemetry";

export const CLIP_DOWNLOAD_EVENT = "clip_download_clicked";

export type ClipDownload = {
  surface: "post_desktop" | "post_mobile" | "exported_view" | "gallery_desktop" | "gallery_mobile";
  kind: "clip" | "tiktok_sound";
  videoId?: string;
  jobId?: string | null;
};

/** Ids only: never the URL, title, script or file name. Never throws, so it cannot stop the download. */
export function trackClipDownload({ surface, kind, videoId, jobId }: ClipDownload) {
  try {
    trackEvent(CLIP_DOWNLOAD_EVENT, {
      properties: { surface, kind, videoId, jobId: jobId ?? undefined },
    });
  } catch {
    // Counting is never worth a lost download.
  }
}
