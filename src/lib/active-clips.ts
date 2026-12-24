/** What the menu says about a person's clips, wherever they are in the app (redesign step 3): the lamp and the slip. */
export type ActiveClip = { jobId: string; projectId: string | null; title: string; at: string };
export type ActiveClips = { making: ActiveClip[]; ready: ActiveClip[]; failed: ActiveClip[] };

/** News is news for a day. */
export const NEWS_FOR_MS = 24 * 60 * 60_000;
/** The finishing job writes `lastOpenedAt` itself, within a moment. Only what is written later was a person. */
export const OPENED_AFTER_MS = 5_000;
/** So many of each. */
export const MOST_CLIPS = 5;

export type ActiveClipRow = {
  id: string;
  type: string;
  status: string;
  createdAt: Date;
  finishedAt: Date | null;
  projectId: string | null;
  project: { title: string; status: string; lastOpenedAt: Date | null } | null;
};

/** `rows`: everything of one account that runs or ended in the last day, also exports, the newest first. */
export function sortActiveClips(rows: readonly ActiveClipRow[], running: readonly string[]): ActiveClips {
  const clips: ActiveClips = { making: [], ready: [], failed: [] };
  const newest = new Map<string, string>();
  for (const { projectId, id } of rows) if (projectId && !newest.has(projectId)) newest.set(projectId, id);
  const told = new Set<string>();
  let lastOpened = 0;
  for (const { id, type, status, createdAt, finishedAt, projectId, project } of rows) {
    if (type !== "create") continue;
    const clip = (at: Date): ActiveClip => ({ jobId: id, projectId, title: project?.title ?? "", at: at.toISOString() });
    if (running.includes(status)) clips.making.push(clip(createdAt));
    // A project that was thrown away has no news.
    if (!finishedAt || project?.status === "archived") continue;
    // Opened in the editor, so without a project there is nothing to open. A project is one piece of news, not one for each of its clips.
    if (status === "done" && project && projectId && !told.has(projectId)) {
      told.add(projectId);
      if ((project.lastOpenedAt?.getTime() ?? 0) <= finishedAt.getTime() + OPENED_AFTER_MS) clips.ready.push(clip(finishedAt));
      else lastOpened = Math.max(lastOpened, finishedAt.getTime());
    }
    // Tried again, or gone on with an older clip: that failure is in the past.
    if (status === "failed" && (!projectId || newest.get(projectId) === id)) clips.failed.push(clip(finishedAt));
  }
  // Who opened a clip went past the older ones: they are no news any more.
  clips.ready = clips.ready.filter(({ at }) => Date.parse(at) >= lastOpened);
  const latest = (list: ActiveClip[]) => list.sort((a, b) => b.at.localeCompare(a.at)).slice(0, MOST_CLIPS);
  return { making: latest(clips.making), ready: latest(clips.ready), failed: latest(clips.failed) };
}
