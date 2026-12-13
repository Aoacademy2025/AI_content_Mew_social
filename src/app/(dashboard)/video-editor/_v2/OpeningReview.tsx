"use client";

import { useEffect, useRef, useState } from "react";
import { startPlayback } from "@/lib/media-playback";
import { color, radius } from "./tokens";
import type { PostPhaseEditor } from "./usePostPhaseEditor";

// Read only the base picture. Captions, logo and headline stay visible in the
// editor without contributing bright pixels to the opening check.
function darkUpperHalf(video: HTMLVideoElement) {
  try {
    const canvas = document.createElement("canvas");
    canvas.width = 96;
    canvas.height = 86;
    const ctx = canvas.getContext("2d");
    if (!ctx || !video.videoWidth || video.readyState < 2) return false;
    ctx.drawImage(video, 0, 0, video.videoWidth, video.videoHeight / 2, 0, 0, canvas.width, canvas.height);
    const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
    let black = 0;
    for (let i = 0; i < data.length; i += 4) {
      const luma = 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
      if (data[i + 3] && luma <= 0.06 * 255) black++;
    }
    return black >= 0.97 * canvas.width * canvas.height;
  } catch {
    return false; // Cross-origin video may play without allowing pixel reads.
  }
}

export function OpeningReview({ ed, onEdit }: {
  ed: PostPhaseEditor;
  onEdit?: (index: number) => void;
}) {
  const [playing, setPlaying] = useState(false);
  const [suggest, setSuggest] = useState(false);
  const cancel = useRef<(() => void) | null>(null);
  const replay = useRef<HTMLButtonElement>(null);
  const first = ed.brollTimelineSpans.find(s => ed.isBrollWindowEnabled(s.index));
  const staged = ed.brollTimelineSpans.some(s => s.startMs < 3000 && ed.windowEdits.has(s.index));
  useEffect(() => () => cancel.current?.(), []);
  useEffect(() => { if (staged) setSuggest(false); }, [staged]);

  function review() {
    if (cancel.current) return cancel.current();
    const video = ed.videoRef.current;
    if (!video || !Number.isFinite(video.duration) || video.duration <= 0 || video.error) return;
    const previous = video.currentTime;
    const end = Math.min(3, video.duration);
    let samples = 0;
    let dark = !staged;
    let frame = 0;
    const stop = () => finish(false);
    const pause = () => { if (video.paused) finish(video.ended); };
    const timeout = window.setTimeout(stop, 12000);

    const finish = (complete: boolean) => {
      if (cancel.current !== stop) return;
      cancel.current = null;
      window.clearTimeout(timeout);
      cancelAnimationFrame(frame);
      video.removeEventListener("pause", pause);
      video.removeEventListener("error", stop);
      setPlaying(false);
      setSuggest(complete && dark && samples === 3);
      if (ed.videoRef.current !== video) return;
      video.pause();
      if (Number.isFinite(video.duration)) {
        video.currentTime = previous;
        ed.setTimeMs(previous * 1000);
      }
    };

    const tick = () => {
      const time = video.currentTime;
      const target = 0.5 + samples;
      if (!video.seeking && samples < 3 && time >= target) {
        const nearBlack = time - target < 0.12 && darkUpperHalf(video);
        dark = dark && nearBlack;
        samples++;
      }
      if (time >= end) finish(true);
      else frame = requestAnimationFrame(tick);
    };

    cancel.current = stop;
    setPlaying(true);
    setSuggest(false);
    video.addEventListener("pause", pause);
    video.addEventListener("error", stop);
    video.currentTime = 0;
    ed.setTimeMs(0);
    frame = requestAnimationFrame(tick);
    void startPlayback(video).then(started => { if (!started) stop(); });
  }

  const button = {
    minHeight: 44, padding: "0 10px", cursor: "pointer", color: color.primary300,
    background: color.selectedBg, border: 0, borderRadius: radius.card, fontSize: 13,
  };
  return (
    <div
      style={{ display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "center", gap: 4, flexShrink: 0 }}
      onKeyDown={event => { if (event.key === " ") event.stopPropagation(); }}
    >
      <button ref={replay} type="button" style={button} onClick={review}>
        {playing ? "หยุดดูช่วงเปิด" : "ดู 3 วินาทีแรก"}
      </button>
      {suggest && !staged && (
        <>
          <span role="status" style={{ fontSize: 13, color: color.warningText }}>
            ภาพช่วงเปิดมืดมาก อาจมองไม่เห็นตัวแบบ
          </span>
          <button type="button" style={button} onClick={() => { setSuggest(false); replay.current?.focus(); }}>
            คงไว้
          </button>
          {first && onEdit && (
            <button type="button" style={button} onClick={() => { setSuggest(false); onEdit(first.index); }}>
              แก้ช็อตแรก
            </button>
          )}
        </>
      )}
    </div>
  );
}
