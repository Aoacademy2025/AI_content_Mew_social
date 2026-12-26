"use client";

import { useEffect, useState, useSyncExternalStore, type RefObject } from "react";

/** The server and the first moment in the browser say "no": what moves or is wide is added after that. */
function useMedia(query: string): boolean {
  return useSyncExternalStore(
    (changed) => {
      const media = window.matchMedia(query);
      media.addEventListener("change", changed);
      return () => media.removeEventListener("change", changed);
    },
    () => window.matchMedia(query).matches,
    () => false,
  );
}

export const useWide = () => useMedia("(min-width: 761px)");
export const useMotion = () => useMedia("(prefers-reduced-motion: no-preference)");

const saysSaveData = () => (navigator as { connection?: { saveData?: boolean } }).connection?.saveData === true;
const never = () => () => {};
/** Clips move by themselves only for who has not asked for stillness or for little data. */
export function useClipsMove(): boolean {
  const saving = useSyncExternalStore(never, saysSaveData, () => true);
  return useMotion() && !saving;
}

// The visitor's own word on this page: one press stops every clip, whichever button was pressed.
let stopped = false;
const listeners = new Set<() => void>();
const hear = (changed: () => void) => { listeners.add(changed); return () => { listeners.delete(changed); }; };
export const useStopped = () => useSyncExternalStore(hear, () => stopped, () => false);
export function setStopped(now: boolean) {
  stopped = now;
  listeners.forEach((changed) => changed());
}

/** Is it on the screen, or within `margin` of it? */
export function useSeen(ref: RefObject<Element | null>, margin = "0px"): boolean {
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    if (!ref.current) return;
    const observer = new IntersectionObserver((entries) => setSeen(entries[entries.length - 1].isIntersecting), { rootMargin: margin });
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, [ref, margin]);
  return seen;
}

/** True from the first time `now` is true. */
export function useOnce(now: boolean): boolean {
  const [once, setOnce] = useState(now);
  if (now && !once) setOnce(true);
  return once || now;
}

/** A browser may refuse to play; the picture stays then. */
export const play = (video: HTMLVideoElement | null) => { void video?.play().catch(() => {}); };
