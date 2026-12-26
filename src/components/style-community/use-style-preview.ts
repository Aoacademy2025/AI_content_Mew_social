"use client";

/** The moving sample of a style in a list: plays under the mouse or on a tap, one at a time. Both looks draw from it. */
import { useEffect, useRef, useState, type PointerEvent, type SyntheticEvent } from "react";
import { trackEvent } from "@/lib/client-telemetry";
import type { PublicStyleCommunitySummary } from "@/lib/style-community-contract";

export function useStylePreview(item: PublicStyleCommunitySummary, exampleId = "original") {
  const counted = useRef(false);
  const explicitPlay = useRef(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [playing, setPlaying] = useState(false);
  const [previewFailed, setPreviewFailed] = useState(false);

  /** `asked`: a tap, which counts as watched. A mouse passing over it or a sample that starts by itself does not. */
  function playPreview(asked = false) {
    explicitPlay.current = asked;
    const video = videoRef.current;
    if (!video || !item.previewVideoUrl || previewFailed) return;
    if (!video.hasAttribute("src")) video.src = item.previewVideoUrl;
    void video.play().catch((error: DOMException) => {
      if (error.name !== "AbortError") setPreviewFailed(true);
    });
  }

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !playing) return;
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) video.pause();
    });
    observer.observe(video);
    return () => observer.disconnect();
  }, [playing]);

  function togglePreview() {
    if (videoRef.current?.paused) {
      playPreview(true);
    } else videoRef.current?.pause();
  }

  const hoverEvents = {
    onPointerEnter: (event: PointerEvent) => {
      if (event.pointerType === "mouse" && !window.matchMedia("(prefers-reduced-motion: reduce)").matches)
        playPreview();
    },
    onPointerLeave: (event: PointerEvent) => {
      if (event.pointerType === "mouse") {
        explicitPlay.current = false;
        videoRef.current?.pause();
      }
    },
  };

  function countPlay() {
    if (counted.current) return;
    trackEvent("style_preview_played", {
      properties: { slug: item.slug, example: exampleId, surface: "library" },
    });
    counted.current = true;
  }

  const videoEvents = {
    onPlaying: (event: SyntheticEvent<HTMLVideoElement>) => {
      document.querySelectorAll<HTMLVideoElement>("video[data-style-preview]").forEach((video) => {
        if (video !== event.currentTarget && !video.paused && !video.closest("[data-preview-card]")) video.pause();
      });
      if (explicitPlay.current) countPlay();
      explicitPlay.current = false;
      setPlaying(true);
    },
    onPause: () => setPlaying(false),
    onError: () => {
      setPlaying(false);
      setPreviewFailed(true);
    },
  };

  return { videoRef, playing, previewFailed, playPreview, togglePreview, hoverEvents, videoEvents, countPlay };
}
