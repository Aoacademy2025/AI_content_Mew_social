/** Where a clip opens until there is a page for finished clips (step 4). */
export function editorHref(projectId: string | null | undefined): string {
  return projectId ? `/video-editor?projectId=${encodeURIComponent(projectId)}` : "/video-editor";
}
