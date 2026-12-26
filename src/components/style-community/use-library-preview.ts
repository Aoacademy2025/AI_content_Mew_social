"use client";

import { useEffect, type RefObject } from "react";

/** One playback budget for the mounted library, even as filters replace individual cards. */
function previewQueue() {
  const cards = new Map<HTMLVideoElement, string>();
  const visible = new Set<HTMLVideoElement>();
  const running = new Set<HTMLVideoElement>();
  const small = window.matchMedia("(max-width: 760px)");
  const still = window.matchMedia("(prefers-reduced-motion: reduce)");
  let selected: HTMLVideoElement | undefined;

  function sync() {
    const busy = document.hidden || still.matches || document.querySelector("dialog[open]") ||
      Array.from(document.querySelectorAll<HTMLVideoElement>("video[controls]")).some((v) => !v.paused);
    const available = (v: HTMLVideoElement) => visible.has(v) && v.dataset.userPaused !== "true" &&
      (!v.hasAttribute("data-on-intent") || selected === v || small.matches);
    const next = busy ? [] : selected && available(selected) ? [selected]
      : Array.from(cards.keys()).filter(available).slice(0, small.matches ? 1 : 2);
    for (const video of running) {
      if (next.includes(video)) continue;
      running.delete(video);
      if (!video.controls && !video.dataset.manual) video.pause();
    }
    for (const video of next) {
      if (running.has(video) || video.controls || video.dataset.manual) continue;
      running.add(video);
      video.muted = true;
      if (!video.hasAttribute("src")) video.src = cards.get(video)!;
      // A blocked autoplay must leave the poster and manual play action intact.
      void video.play().catch(() => {});
    }
  }

  const observer = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      const video = entry.target as HTMLVideoElement;
      if (entry.intersectionRatio >= .36) visible.add(video);
      else visible.delete(video);
    }
    sync();
  }, { threshold: [.36] });
  const mediaChanged = (event: Event) => {
    if (event.target instanceof HTMLVideoElement && event.target.controls) sync();
  };
  small.addEventListener("change", sync);
  still.addEventListener("change", sync);
  document.addEventListener("visibilitychange", sync);
  document.addEventListener("toggle", sync, true);
  document.addEventListener("play", mediaChanged, true);
  document.addEventListener("pause", mediaChanged, true);
  return (video: HTMLVideoElement, src: string) => {
    cards.set(video, src);
    observer.observe(video);
    const card = video.closest<HTMLElement>("[data-preview-card]") ?? video;
    const select = () => { selected = video; sync(); };
    const leave = () => { if (selected === video) { selected = undefined; sync(); } };
    card.addEventListener("pointerenter", select);
    card.addEventListener("focusin", select);
    card.addEventListener("pointerleave", leave);
    card.addEventListener("focusout", leave);
    return () => {
      card.removeEventListener("pointerenter", select);
      card.removeEventListener("focusin", select);
      card.removeEventListener("pointerleave", leave);
      card.removeEventListener("focusout", leave);
      observer.unobserve(video);
      visible.delete(video);
      cards.delete(video);
      if (selected === video) selected = undefined;
      sync();
      if (cards.size) return;
      observer.disconnect();
      small.removeEventListener("change", sync);
      still.removeEventListener("change", sync);
      document.removeEventListener("visibilitychange", sync);
      document.removeEventListener("toggle", sync, true);
      document.removeEventListener("play", mediaChanged, true);
      document.removeEventListener("pause", mediaChanged, true);
      register = undefined;
    };
  };
}

let register: ReturnType<typeof previewQueue> | undefined;

export function useLibraryPreview(ref: RefObject<HTMLVideoElement | null>, src?: string | null) {
  useEffect(() => {
    const video = ref.current;
    const connection = (navigator as { connection?: { saveData?: boolean } }).connection;
    if (!src || !video || connection?.saveData || typeof IntersectionObserver === "undefined") return;
    register ??= previewQueue();
    return register(video, src);
  }, [ref, src]);
}
