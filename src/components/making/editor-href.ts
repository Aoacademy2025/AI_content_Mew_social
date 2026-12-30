/** Where a clip opens until there is a page for finished clips (step 4). */
export function editorHref(projectId: string | null | undefined): string {
  return projectId ? `/video-editor?projectId=${encodeURIComponent(projectId)}` : "/video-editor";
}

/** "ทำต่อ" of an unfinished video: straight to its project when known, else resolved by `?resume=`. */
export function resumeVideoHref(videoId: string, projectId?: string | null): string {
  return projectId ? editorHref(projectId) : `/video-editor?resume=${encodeURIComponent(videoId)}`;
}
