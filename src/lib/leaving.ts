/**
 * Says at once that the person leaves a page. Next keeps the old page alive until the next one is loaded: without
 * this, its timers and late answers would take the person somewhere else than where they wanted to go.
 */
const LEAVING = "hero-leaving";

/** Called by `instrumentation-client.ts` for every change of page: a link, a button, the way back. */
export function announceLeaving(to: string): void {
  // Only another page: a change behind the ? or the # stays on this one.
  if (new URL(to, window.location.href).pathname !== window.location.pathname) window.dispatchEvent(new Event(LEAVING));
}

export function onLeaving(run: () => void): () => void {
  window.addEventListener(LEAVING, run);
  // A page outside this app, or a new document.
  window.addEventListener("beforeunload", run);
  return () => {
    window.removeEventListener(LEAVING, run);
    window.removeEventListener("beforeunload", run);
  };
}
