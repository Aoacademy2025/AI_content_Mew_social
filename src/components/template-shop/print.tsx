"use client";

/** Muted loop while browsing. Press to take over with native controls. */
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { KitIcon } from "@/components/create/kit";
import { useLibraryPreview } from "../style-community/use-library-preview";
import { cn } from "@/lib/utils";

const TURNS = [-.8, .7, -.5, .9, -.9, .5];

export function Print({ src, title, tag, place = 0, className, instead }: {
  src: string;
  title: string;
  /** Words on the print, such as the price. */
  tag?: ReactNode;
  /** Its number on the wall: neighbours lean a little differently. */
  place?: number;
  className?: string;
  /** Shown when there is no sample, in place of the button that loads it again. */
  instead?: ReactNode;
}) {
  const ref = useRef<HTMLVideoElement>(null);
  const [state, setState] = useState<"waiting" | "still" | "playing" | "failed">("waiting");

  useLibraryPreview(ref, state === "still" ? src : null);

  // Loaded when it comes into sight, and quiet when it leaves.
  useEffect(() => {
    const video = ref.current!;
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) video.pause();
      else if (!video.hasAttribute("src")) video.src = src;
    });
    observer.observe(video);
    return () => observer.disconnect();
  }, [src]);

  // The button that was pressed is gone: go on at the clip, which has its own controls now.
  useEffect(() => { if (state === "playing") ref.current?.focus({ preventScroll: true }); }, [state]);

  const play = () => {
    const video = ref.current!;
    if (!video.hasAttribute("src")) video.src = src;
    // Focus leaves the cover as the native controls take over. Stop managing this as a hover preview first.
    video.dataset.manual = "true";
    if (video.currentTime) video.currentTime = 0;
    video.muted = true;
    video.play().then(() => setState("playing"))
      .catch((error: Error) => { if (error.name !== "AbortError") setState("failed"); });
  };
  const again = () => { setState("waiting"); delete ref.current!.dataset.manual; ref.current?.load(); };

  return (
    <div data-preview-card className={cn("tp-print", className)} data-print={state} style={{ "--r": `${TURNS[place % TURNS.length]}deg` } as CSSProperties}>
      <video
        ref={ref} data-on-intent aria-label={`ตัวอย่าง ${title}`} controls={state === "playing"} loop={state === "still"} muted playsInline preload="metadata"
        // Just inside the clip: with parts of a file Chrome can be ready before there is a picture to show.
        onLoadedMetadata={(event) => { if (event.currentTarget.paused) event.currentTarget.currentTime = .1; }}
        onSeeked={(event) => {
          const video = event.currentTarget;
          if (video.poster || state !== "waiting") return;
          const frame = document.createElement("canvas");
          frame.width = 360;
          frame.height = 640;
          frame.getContext("2d")?.drawImage(video, 0, 0, frame.width, frame.height);
          video.poster = frame.toDataURL("image/jpeg");
          setState((now) => now === "waiting" ? "still" : now);
        }}
        onError={() => setState("failed")}
      />
      {state === "failed"
        ? instead ?? <button type="button" className="tp-cover tp-lost" aria-label={`โหลดตัวอย่าง ${title} อีกครั้ง`} onClick={again}><KitIcon name="again" />โหลดอีกครั้ง</button>
        : state !== "playing" && <button type="button" className="tp-cover" aria-label={`เล่นตัวอย่าง ${title}`} onClick={play}><span className="tp-play"><KitIcon name="play" /></span></button>}
      {tag && state !== "playing" && <span className="tp-tag">{tag}</span>}
    </div>
  );
}
