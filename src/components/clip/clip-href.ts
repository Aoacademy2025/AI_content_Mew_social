/** Addresses of a clip in the new look. `/video-editor?projectId=` without `detail=1` leads back to these pages. */
const clip = (projectId: string) => `/clip/${encodeURIComponent(projectId)}`;

/** The finished clip. */
export const clipHref = clip;

/** Its edit page, at the first row or at the one that is said at `startMs`. The address has seconds. */
export function clipEditHref(projectId: string, startMs?: number): string {
  const at = startMs && startMs > 0 ? `?t=${Math.round(startMs) / 1_000}` : "";
  return `${clip(projectId)}/edit${at}`;
}

/** What `?t=` says, in milliseconds. Null for anything that is no time. */
export function startMsOf(t: string | null | undefined): number | null {
  if (!t?.trim()) return null;
  const ms = Math.round(Number(t) * 1_000);
  return Number.isFinite(ms) && ms >= 0 ? ms : null;
}

/** "ปรับแบบละเอียด": the editor, always. */
export const detailEditorHref = (projectId: string) =>
  `/video-editor?projectId=${encodeURIComponent(projectId)}&detail=1`;
