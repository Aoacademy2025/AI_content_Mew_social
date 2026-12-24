/** Where a person goes when their clip has started: the page where they can wait, or leave it. */
export function afterStart(clip: { jobId: string }): string {
  return `/making/${encodeURIComponent(clip.jobId)}`;
}
