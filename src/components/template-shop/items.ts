import type { getMyTemplates } from "@/lib/ai-templates.server";
import type { teamTemplates } from "@/lib/template-team.server";

export type MineItems = Awaited<ReturnType<typeof getMyTemplates>>;
export type TeamItems = NonNullable<Awaited<ReturnType<typeof teamTemplates>>>;

/** The same rounding as the old page. */
export function fileSize(bytes: number): string {
  if (bytes < 1000) return `${bytes} B`;
  if (bytes < 1_000_000) return `${(bytes / 1000).toFixed(1)} KB`;
  return `${(bytes / 1_000_000).toFixed(1)} MB`;
}

export const previewOf = (slug: string, versionId: string) =>
  `/api/templates/${slug}/preview?versionId=${encodeURIComponent(versionId)}`;

/** The team's active release first, also after a rollback; then the others, newest first. */
export function releasesOf({ template: { currentVersionId, versions } }: MineItems[number]) {
  const current = versions.find((version) => version.id === currentVersionId);
  return { current, others: versions.filter((version) => version !== current) };
}
