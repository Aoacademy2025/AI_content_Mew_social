/**
 * Says at once that the person leaves a page. Next keeps the old page alive until the next one is loaded: without
 * this, its timers and late answers would take the person somewhere else than where they wanted to go.
 */
const LEAVING = "hero-leaving";

/** Called by `instrumentation-client.ts` for every change of page: a link, a button, the way back. */
export function announceLeaving(to: string): void {
  window.dispatchEvent(new CustomEvent(LEAVING, { detail: new URL(to, window.location.href).pathname }));
}

export function onLeaving(run: () => void): () => void {
  // On the way back the address has changed before anyone hears of it, so the page remembers its own.
  const own = window.location.pathname;
  // Only another page: a change behind the ? or the # stays on this one.
  const changes = (event: Event) => { if ((event as CustomEvent<string>).detail !== own) run(); };
  window.addEventListener(LEAVING, changes);
  // A page outside this app, or a new document.
  window.addEventListener("beforeunload", run);
  return () => {
    window.removeEventListener(LEAVING, changes);
    window.removeEventListener("beforeunload", run);
  };
}
