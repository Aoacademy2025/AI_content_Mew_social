/**
 * The finished clips that this browser has opened. The server's `lastOpenedAt` says the same for every device, but the
 * finishing job writes it too, so in the first seconds only the browser knows.
 */
const KEY = "studio-opened-clips";
const MOST = 20;

function read(): string[] {
  try {
    const kept: unknown = JSON.parse(window.localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(kept) ? kept.filter((id): id is string => typeof id === "string") : [];
  } catch {
    return [];
  }
}

export function wasClipOpened(jobId: string): boolean {
  return read().includes(jobId);
}

export function rememberClipOpened(jobId: string) {
  try {
    window.localStorage.setItem(KEY, JSON.stringify([jobId, ...read().filter((id) => id !== jobId)].slice(0, MOST)));
  } catch {
    // Storage full or denied: the server still knows a moment later.
  }
}
