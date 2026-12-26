"use client";

import { useExampleVideo } from "../use-example-video";

/** Give each film its own key so a play is counted once per example. */
export function ExampleVideo({ slug, example, original, surface, silent = false }: {
  slug: string;
  silent?: boolean;
  example?: { id: string; title: string };
  original?: { video: string; poster?: string | null };
  surface: "detail" | "showcase";
}) {
  const { failed, retry, videoEvents } = useExampleVideo(slug, silent ? "typography" : example?.id, surface);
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
      aria-label={silent ? "ตัวอย่างพาดหัวและซับ ไม่มีเสียง" : example?.title ?? "ตัวอย่างต้นฉบับ"}
      src={example ? `/style-examples/${example.id}.mp4` : original?.video}
      poster={example ? `/style-examples/${example.id}.jpg` : (original?.poster ?? undefined)}
      {...videoEvents}
      controls
      playsInline
      preload="none"
    />
  );
}
