/** Counts only. Callers may supply owner-scoped job rows but this result never exposes identifiers. */
export function measureFollowUpOutcomes(input: {
  jobs: readonly { userId: string; projectId: string; type: string; finishedAt: number }[];
  payerIds: ReadonlySet<string>;
  mapcPayerIds: ReadonlySet<string>;
  cohortStartMs: number;
  asOfMs: number;
}) {
  const day = 86_400_000;
  const projects = new Map<string, { userId: string; projectId: string; preview: number | null; export: number | null }>();
  for (const job of input.jobs) {
    if (!input.payerIds.has(job.userId) || !job.projectId || !Number.isFinite(job.finishedAt)
      || job.finishedAt > input.asOfMs || (job.type !== "create" && job.type !== "export")) continue;
    const key = JSON.stringify([job.userId, job.projectId]);
    const project = projects.get(key) ?? { userId: job.userId, projectId: job.projectId, preview: null, export: null };
    if (job.type === "create") project.preview = Math.min(project.preview ?? Infinity, job.finishedAt);
    else project.export = Math.min(project.export ?? Infinity, job.finishedAt);
    projects.set(key, project);
  }
  const values = [...projects.values()];
  const anchors = new Map<string, typeof values[number]>();
  for (const project of values) {
    if (project.export === null || project.export < input.cohortStartMs) continue;
    const prior = anchors.get(project.userId);
    if (!prior || project.export < prior.export!) anchors.set(project.userId, project);
  }
  const newProject = (windowMs: number) => {
    let eligiblePayers = 0;
    let completedPayers = 0;
    let followUpCompletedPayers = 0;
    for (const anchor of anchors.values()) {
      if (anchor.export! + windowMs > input.asOfMs) continue;
      eligiblePayers++;
      const completed = values.filter((project) => project.userId === anchor.userId
        && project.projectId !== anchor.projectId
        && project.preview !== null && project.preview > anchor.export!
        && project.export !== null && project.export >= project.preview
        && project.export <= anchor.export! + windowMs);
      if (completed.length > 0) completedPayers++;
      if (completed.some((project) => project.projectId.startsWith("followup_"))) followUpCompletedPayers++;
    }
    return { eligiblePayers, completedPayers, followUpCompletedPayers };
  };
  const eligiblePreviews = values.filter((project) => project.preview !== null
    && project.preview >= input.cohortStartMs && project.preview + day <= input.asOfMs);
  return {
    newProject24h: newProject(day),
    newProject7d: newProject(7 * day),
    newProject30d: newProject(30 * day),
    previewToExport24h: {
      eligibleProjects: eligiblePreviews.length,
      exportedProjects: eligiblePreviews.filter((project) => project.export !== null
        && project.export >= project.preview! && project.export <= project.preview! + day).length,
    },
    mapc: { eligiblePayers: input.payerIds.size, activePayers: input.mapcPayerIds.size },
  };
}
