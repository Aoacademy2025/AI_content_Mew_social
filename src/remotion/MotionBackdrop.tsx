import React, { useEffect, useRef, useState } from "react";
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
function PreviewVideo({
  src,
  time,
  playing = false,
  style,
}: {
  src: string;
  time: number;
  playing?: boolean;
  style: React.CSSProperties;
}) {
  const ref = useRef<HTMLVideoElement>(null);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const video = ref.current;
    if (!video) return;
    const sync = () => {
      if (Math.abs(video.currentTime - time) > (playing ? 0.085 : 0.001)) {
        video.currentTime = time;
      }
      if (playing && video.paused) void video.play().catch(() => {});
      if (!playing) video.pause();
    };
    if (video.readyState >= 1) sync();
    else video.addEventListener("loadedmetadata", sync, { once: true });
    return () => video.removeEventListener("loadedmetadata", sync);
  }, [time, playing]);
  return (
    <video
      ref={ref}
      muted
      playsInline
      preload="auto"
      src={src}
      style={{ ...style, visibility: ready ? "visible" : "hidden" }}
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
  offsetSec = 0,
  playing = false,
}: {
  backdrop: MotionBackdrop;
  progress: number;
  previewFps?: number;
  offsetSec?: number;
  playing?: boolean;
}) {
  const start = backdrop.presenterStartFrame;
  if (start !== undefined) {
    const src = backdrop.before.src;
    const style: React.CSSProperties = {
      position: "absolute",
      inset: 0,
      width: "100%",
      height: "100%",
      objectFit: "cover",
      pointerEvents: "none",
    };
    // Keep the source muted. The composition's existing voice track owns audio.
    return previewFps ? (
      <PreviewVideo
        key={src + ":" + start}
        src={src}
        style={style}
        playing={playing}
        time={start / previewFps + offsetSec}
      />
    ) : (
      <OffthreadVideo src={src} startFrom={start} muted style={style} />
    );
  }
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
            <PreviewVideo key={key} style={style} src={src} time={frame / previewFps} />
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
