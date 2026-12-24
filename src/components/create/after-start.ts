/** Where a person goes when their clip has started: the editor, until the waiting page is there (task 9). */
export function afterStart(clip: { jobId: string; projectId: string | null }): string {
  return clip.projectId ? `/video-editor?projectId=${encodeURIComponent(clip.projectId)}` : "/video-editor";
}
