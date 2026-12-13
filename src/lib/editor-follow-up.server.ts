import { prisma } from "./prisma";
import { backgroundMusicTrackFilename } from "./background-music";
import { buildFollowUpDraft, followUpProjectId } from "./editor-follow-up";
import { isInternalAiTester } from "./internal-ai-access";

/** Creates one empty, independently editable project per owned successful export. */
export async function createEditorFollowUp(userId: string, sourceId: string): Promise<{
  projectId: string;
  fallbacks: string[];
} | null> {
  const source = await prisma.editorProject.findFirst({
    where: { id: sourceId, userId, status: "exported" },
    select: { id: true, draftJson: true, activeExportJobId: true },
  });
  if (!source?.activeExportJobId) return null;
  const [exportJob, user] = await Promise.all([
    prisma.videoJob.findFirst({
      where: { id: source.activeExportJobId, userId, projectId: source.id, type: "export", status: "done" },
      select: { id: true, outputJson: true },
    }),
    prisma.user.findUnique({
      where: { id: userId },
      select: { plan: true, elevenlabsKey: true, email: true, role: true, suspended: true },
    }),
  ]);
  if (!exportJob || !user || user.suspended) return null;
  const projectId = followUpProjectId(userId, source.id, exportJob.id);
  let sourceDraft: unknown = {};
  try { sourceDraft = JSON.parse(source.draftJson ?? "{}"); } catch {}
  let exportSnapshot: Record<string, unknown> | null = null;
  try {
    const output = JSON.parse(exportJob.outputJson ?? "{}");
    if (output?.editSnapshot && typeof output.editSnapshot === "object" && !Array.isArray(output.editSnapshot)) {
      exportSnapshot = output.editSnapshot;
    }
  } catch {}
  const old = sourceDraft && typeof sourceDraft === "object" && !Array.isArray(sourceDraft)
    ? sourceDraft as Record<string, unknown> : {};
  const editedMusic = old.backgroundMusic && typeof old.backgroundMusic === "object"
    ? (old.backgroundMusic as Record<string, unknown>).track : null;
  const oldMusic = typeof editedMusic === "string" ? editedMusic : old.musicTrack;
  const parsedMusic = backgroundMusicTrackFilename(oldMusic);
  const systemTrack = parsedMusic?.kind === "system"
    ? await prisma.music.findFirst({ where: { filename: parsedMusic.filename }, select: { mood: true } }) : null;
  const { draft, fallbacks } = buildFollowUpDraft(sourceDraft, {
    elevenlabsAllowed: user.plan !== "FREE" && Boolean(user.elevenlabsKey),
    automixAllowed: user.role === "ADMIN" && isInternalAiTester(user),
    systemMusicMood: systemTrack?.mood ?? old.musicMoodDefault ?? null,
    exportSubtitleConfig: exportSnapshot?.subtitleConfig,
    exportCardLen: exportSnapshot?.cardLen,
  });
  const existing = await prisma.editorProject.findFirst({ where: { id: projectId, userId, status: { not: "archived" } }, select: { id: true } });
  if (existing) return { projectId: existing.id, fallbacks };
  try {
    await prisma.editorProject.create({
      data: { id: projectId, userId, title: String(draft.projectTitle), draftJson: JSON.stringify(draft), status: "draft", lastOpenedAt: new Date() },
    });
  } catch (error) {
    if ((error as { code?: string }).code !== "P2002") throw error;
    const winner = await prisma.editorProject.findFirst({ where: { id: projectId, userId, status: { not: "archived" } }, select: { id: true } });
    if (!winner) throw error;
  }
  return { projectId, fallbacks };
}
