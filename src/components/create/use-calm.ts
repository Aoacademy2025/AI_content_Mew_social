"use client";

import { useEffect, useState, useSyncExternalStore } from "react";

/** A media query of the browser. This page is never rendered on the server. */
export function useMedia(query: string): boolean {
  return useSyncExternalStore(
    (listener) => {
      const list = window.matchMedia(query);
      list.addEventListener("change", listener);
      return () => list.removeEventListener("change", listener);
    },
    () => window.matchMedia(query).matches,
  );
}

/** False with reduced motion or a data saver: the page then stays with its still pictures. */
export function useClipsMayPlay(): boolean {
  const still = useMedia("(prefers-reduced-motion: reduce)");
  const [saving] = useState(() => (navigator as { connection?: { saveData?: boolean } }).connection?.saveData === true);
  return !still && !saving;
}

/** True a moment after `started`: the page is loaded and the browser has nothing better to do. */
export function useQuiet(started: boolean): boolean {
  const [quiet, setQuiet] = useState(false);
  useEffect(() => {
    if (!started || quiet) return;
    let timer = 0;
    let idle = 0;
    const settle = () => {
      if (typeof requestIdleCallback === "function") idle = requestIdleCallback(() => setQuiet(true), { timeout: 2_000 });
      else timer = window.setTimeout(() => setQuiet(true), 300);
    };
    if (document.readyState === "complete") settle();
    else window.addEventListener("load", settle, { once: true });
    return () => {
      window.removeEventListener("load", settle);
      window.clearTimeout(timer);
      if (idle) cancelIdleCallback(idle);
    };
  }, [started, quiet]);
  return quiet;
}
