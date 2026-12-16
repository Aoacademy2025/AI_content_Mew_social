"use client";

import { Play, RotateCcw } from "lucide-react";
import { useEffect, useRef, useState } from "react";

// Use the opening frame of the pinned release as its poster. No autoplay,
// including on hover. Native controls remain available once playback starts.
export function TemplatePreview({ title, versionId }: { title: string; versionId: string }) {
  const ref = useRef<HTMLVideoElement>(null);
  const [failed, setFailed] = useState(false);
  const [started, setStarted] = useState(false);
  const src = "/api/templates/" + encodeURIComponent(versionId) + "/preview";
  useEffect(() => {
    const video = ref.current!;
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) video.pause();
      else if (!video.hasAttribute("src")) video.src = src;
    });
    observer.observe(video);
    return () => observer.disconnect();
  }, [src]);

  return (
    <div className="relative aspect-[9/16] overflow-hidden rounded-2xl bg-zinc-950 text-zinc-50">
      <video ref={ref} className="size-full" aria-label={"ตัวอย่าง " + title}
        controls={started} muted playsInline preload="metadata"
        onLoadedMetadata={e => {
          // With range requests Chrome can fire loadeddata before a drawable
          // frame is available. Seek just inside the clip before taking the still.
          if (e.currentTarget.paused) e.currentTarget.currentTime = 0.1;
        }}
        onSeeked={e => {
          const video = e.currentTarget;
          if (video.poster || started) return;
          const frame = document.createElement("canvas");
          frame.width = 360;
          frame.height = 640;
          frame.getContext("2d")?.drawImage(video, 0, 0, frame.width, frame.height);
          video.poster = frame.toDataURL("image/jpeg");
        }}
        onError={() => setFailed(true)} />
      {failed ? (
        <button className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-zinc-900 text-sm"
          onClick={() => { setFailed(false); setStarted(false); ref.current?.load(); }}>
          <RotateCcw aria-hidden className="size-5" /> โหลดคลิปอีกครั้ง
        </button>
      ) : !started && (
        <button className="absolute inset-0 grid place-content-center focus-visible:outline-2 focus-visible:-outline-offset-4"
          aria-label={"เล่นตัวอย่าง " + title}
          onClick={() => {
            const video = ref.current!;
            if (!video.hasAttribute("src")) video.src = src;
            if (video.currentTime) video.currentTime = 0;
            video.muted = true;
            video.play().then(() => { setStarted(true); video.focus({ preventScroll: true }); })
              .catch(error => { if (error.name !== "AbortError") setFailed(true); });
          }}>
          <Play aria-hidden className="size-12 rounded-full bg-zinc-950/75 fill-current p-3" />
        </button>
      )}
    </div>
  );
}
