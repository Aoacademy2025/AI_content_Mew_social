import React, { useState } from "react";
import { Freeze, Img, OffthreadVideo } from "remotion";
import type { MotionBackdrop } from "./types";

export const clipGrade = "brightness(0.92) contrast(1.12) saturate(1.08)";

// One push into the outgoing shot and a pull back out of the incoming shot.
// The dissolve is deliberately short so two faces don't linger over each other.
function edgePose(p: number) {
  const t = Math.min(1, Math.max(0, (p - 0.44) / 0.12));
  return { mix: t * t * (3 - 2 * t), zoom: 1 + 0.085 * Math.sin(Math.PI * p) };
}

// Don't flash the first (possibly trimmed out) frame while the preview seeks.
function PausedVideo({ src, time, style }: { src: string; time: number; style: React.CSSProperties }) {
  const [ready, setReady] = useState(false);
  return (
    <video
      muted
      playsInline
      preload="auto"
      src={src}
      style={{ ...style, visibility: ready ? "visible" : "hidden" }}
      onLoadedMetadata={(e) => {
        if (time > 0) e.currentTarget.currentTime = time;
      }}
      onLoadedData={() => {
        if (time === 0) setReady(true);
      }}
      onSeeked={() => setReady(true)}
    />
  );
}

export function MotionBackdropLayer({
  backdrop,
  progress,
  previewFps,
}: {
  backdrop: MotionBackdrop;
  progress: number;
  previewFps?: number;
}) {
  const { mix, zoom } = edgePose(progress);
  return (
    <div style={{ position: "absolute", inset: 0, overflow: "hidden", pointerEvents: "none" }}>
      {[backdrop.before, backdrop.after].map(({ src, frame, ungraded }, i) => {
        const style: React.CSSProperties = {
          position: "absolute",
          inset: 0,
          width: "100%",
          height: "100%",
          objectFit: "cover",
          transform: "scale(" + zoom + ")",
          opacity: i === 0 ? 1 : mix,
          filter: ungraded ? undefined : clipGrade,
        };
        const key = JSON.stringify([i, src, frame]);
        const still = /\.(?:png|jpe?g|webp)(?:[?#]|$)/i.test(src);
        if (previewFps)
          return still ? (
            <img key={key} src={src} alt="" style={style} />
          ) : (
            <PausedVideo key={key} style={style} src={src} time={frame / previewFps} />
          );
        if ((i === 0 && mix === 1) || (i === 1 && mix === 0)) return null;
        return still ? (
          <Img key={key} src={src} style={style} />
        ) : (
          <Freeze key={key} frame={0}>
            <OffthreadVideo muted src={src} startFrom={frame} style={style} />
          </Freeze>
        );
      })}
    </div>
  );
}
