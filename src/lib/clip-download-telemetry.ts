// A press on a finished-clip download button; on the clip pages (`finished_*`, `edit_*`) the moment the
// browser is given the file, because a press there may first have to make it, and that may fail. nginx serves
// the files itself, so this is the only thing the app ever learns about a download (docs/ops/clip-download-metric.md).

import { trackEvent } from "@/lib/client-telemetry";

export const CLIP_DOWNLOAD_EVENT = "clip_download_clicked";

export type ClipDownload = {
  surface: "post_desktop" | "post_mobile" | "exported_view" | "gallery_desktop" | "gallery_mobile"
    | "finished_desktop" | "finished_mobile" | "edit_desktop" | "edit_mobile";
  /** `share`: a phone's share sheet took the file. Only from the clip pages. */
  kind: "clip" | "tiktok_sound" | "share";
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
