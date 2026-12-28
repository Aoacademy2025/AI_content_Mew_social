"use client";

import { useExampleVideo } from "../use-example-video";

/** Give each film its own key so a play is counted once per example. */
export function ExampleVideo({ slug, example, preview, surface }: {
  slug: string;
  example?: { id: string; title: string };
  preview?: {
    id: string;
    title: string;
    label?: string;
    media: { previewVideoUrl: string | null; previewPosterUrl: string | null };
  };
  surface: "detail" | "showcase";
}) {
  const { failed, retry, videoEvents } = useExampleVideo(slug, example?.id ?? preview?.id, surface);
  if (failed) {
    return (
      <span className="st-broken" role="alert">
        เปิดคลิปนี้ไม่ได้
        <button type="button" className="pk-lk" onClick={retry}>ลองอีกครั้ง</button>
      </span>
    );
  }
  return (
    <video
      className="st-watch"
      aria-label={example?.title ?? preview?.label ?? preview?.title}
      src={example ? `/style-examples/${example.id}.mp4` : (preview?.media.previewVideoUrl ?? undefined)}
      poster={example ? `/style-examples/${example.id}.jpg` : (preview?.media.previewPosterUrl ?? undefined)}
      {...videoEvents}
      controls
      playsInline
      preload="none"
    />
  );
}
