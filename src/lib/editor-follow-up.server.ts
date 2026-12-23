import { isDeepStrictEqual } from "node:util";
import type { Prisma } from "@prisma/client";
import { prisma } from "./prisma";
import { backgroundMusicTrackFilename } from "./background-music";
import { archivedFollowUpProjectId, buildFollowUpDraft, followUpProjectId, revalidateFollowUpChoices } from "./editor-follow-up";
import { resolveHeroAiImageAccess } from "./internal-ai-access";
import { getBrandProfileAvailabilityState } from "./brand-profile-library.server";
import { decideBrandLibraryAccess, resolveBrandVisualAccessByUserId } from "./brand-visual-rollout.server";
import { brandVisualPinAdmissionFields, pinAdmissionFromDecision } from "./brand-visual-pin-admission";
import { isActiveVisualFormatId } from "./brand-visual-system";
import { catalogTreatmentPinForVersion, treatmentPresetThaiLabel } from "./brand-treatment-catalog";
import { isActiveStylePackId, stylePack } from "./style-pack-catalog";
import { stylePackSnapshotOf } from "./style-pack-snapshot";
import { normalizeHexPalette } from "./hex-color";
import { parseProjectLook, parseRevision, recipeFor } from "./project-visual-context";

export function parseDraft(value: string | null): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(value ?? "{}");
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as Record<string, unknown> : null;
  } catch { return null; }
}

/** The account columns that decide what a new clip may take over. */
export const FOLLOW_UP_ACCOUNT_SELECT = {
  id: true, plan: true, elevenlabsKey: true, email: true, role: true, suspended: true, trialStartedAt: true,
} as const;
export type FollowUpAccount = Prisma.UserGetPayload<{ select: typeof FOLLOW_UP_ACCOUNT_SELECT }>;

/** The columns of the old clip that a new one can take something from. */
export const FOLLOW_UP_SOURCE_SELECT = {
  draftJson: true, brandProfileRevisionId: true, projectLookJson: true, appliedStyleSnapshotJson: true,
} as const;
export type FollowUpSource = Prisma.EditorProjectGetPayload<{ select: typeof FOLLOW_UP_SOURCE_SELECT }>;

/**
 * What a new clip takes over from an old one of the same person. Nothing is written. The project may be
 * exported or only have a finished preview: the caller says which of its subtitle edits counts.
 */
export async function carryOverFromProject(userId: string, user: FollowUpAccount, source: FollowUpSource, options: {
  /** The subtitles as the person last had them: of the export, or edits not exported yet. */
  subtitles: { subtitleConfig?: unknown; cardLen?: unknown } | null;
  aiImagesAllowed: boolean;
  /** Off for the button "สร้างคลิปตอนต่อไป". See `buildFollowUpDraft`. */
  keepAiImagesAndSpeed?: boolean;
}) {
  const sourceDraft = parseDraft(source.draftJson) ?? {};
  const editedMusic = sourceDraft.backgroundMusic && typeof sourceDraft.backgroundMusic === "object"
    ? (sourceDraft.backgroundMusic as Record<string, unknown>).track : null;
  const oldMusic = sourceDraft.musicTrack === null ? null : typeof editedMusic === "string" ? editedMusic : sourceDraft.musicTrack;
  const parsedMusic = backgroundMusicTrackFilename(oldMusic);
  const systemTrack = parsedMusic?.kind === "system"
    ? await prisma.music.findFirst({ where: { filename: parsedMusic.filename }, select: { mood: true } }) : null;
  const choices = {
    elevenlabsAllowed: user.plan !== "FREE" && Boolean(user.elevenlabsKey),
    automixAllowed: options.aiImagesAllowed,
  };
  const { draft, fallbacks } = buildFollowUpDraft(sourceDraft, {
    ...choices,
    systemMusicMood: sourceDraft.musicTrack === null ? null : systemTrack?.mood ?? sourceDraft.musicMoodDefault ?? null,
    exportSubtitleConfig: options.subtitles?.subtitleConfig,
    exportCardLen: options.subtitles?.cardLen,
    keepAiImagesAndSpeed: options.keepAiImagesAndSpeed,
  });

  let brandProfileRevisionId: string | null = null;
  let projectLookJson: string | null = null;
  let treatmentPin: { presetId: string; version: string; source: string } | null = null;
  if (source.brandProfileRevisionId || source.projectLookJson) {
    if (decideBrandLibraryAccess(user).canUse) {
      if (source.brandProfileRevisionId) {
        const sourceRevision = await prisma.brandProfileRevision.findFirst({
          where: { id: source.brandProfileRevisionId, brandProfile: { userId } },
          select: { brandProfile: { select: { id: true, activeRevisionNumber: true, archivedAt: true } } },
        });
        if (sourceRevision && !sourceRevision.brandProfile.archivedAt) {
          const availability = await getBrandProfileAvailabilityState({ userId });
          if (!availability.selectionRequired && availability.activeProfileIds.includes(sourceRevision.brandProfile.id)) {
            const current = await prisma.brandProfileRevision.findUnique({
              where: { brandProfileId_version: { brandProfileId: sourceRevision.brandProfile.id, version: sourceRevision.brandProfile.activeRevisionNumber } },
              select: { id: true, visualRecipeJson: true },
            });
            const recipe = parseRevision(current?.visualRecipeJson);
            if (current && recipe && isActiveVisualFormatId(recipe.visualFormatId)
              && (!recipe.stylePack || isActiveStylePackId(recipe.stylePack.id))) brandProfileRevisionId = current.id;
          }
        }
        if (!brandProfileRevisionId) fallbacks.push("แบรนด์เดิมยังเลือกใช้กับคลิปใหม่ไม่ได้ กรุณาเลือกแบรนด์อีกครั้ง");
        else if (brandProfileRevisionId !== source.brandProfileRevisionId) fallbacks.push("แบรนด์มีเวอร์ชันใหม่แล้ว คลิปใหม่นี้ใช้เวอร์ชันปัจจุบัน กรุณาตรวจสอบแนวภาพ");
      }
      const look = parseProjectLook(source.projectLookJson);
      const supportedPin = look?.schemaVersion === 2
        ? catalogTreatmentPinForVersion(look.treatmentPin.presetId, look.treatmentPin.version, look.treatmentPin.source)
        : null;
      if (look?.schemaVersion === 2 && isActiveVisualFormatId(look.visualFormatId) && supportedPin
        && look.treatment === treatmentPresetThaiLabel(supportedPin)
        && (!look.stylePack || isActiveStylePackId(look.stylePack.id))) {
        const palette = look.brandVisualLanguage ? normalizeHexPalette(look.brandVisualLanguage.palette) : null;
        // Rebuild from closed catalog choices. Source prose, paths and stored
        // stock queries must never cross into a separate project's look.
        const carriedLook = {
          schemaVersion: 2 as const,
          visualFormatId: look.visualFormatId,
          recipeVersion: recipeFor(look.visualFormatId),
          treatment: treatmentPresetThaiLabel(supportedPin),
          treatmentPin: supportedPin,
          brandVisualLanguage: palette ? { palette, personality: "", memorableCues: [] } : null,
          ...("stylePack" in look ? { stylePack: look.stylePack ? stylePackSnapshotOf(stylePack(look.stylePack.id)) : null } : {}),
        };
        projectLookJson = JSON.stringify(carriedLook);
        treatmentPin = supportedPin;
        if (!isDeepStrictEqual(JSON.parse(source.projectLookJson!), carriedLook)) {
          fallbacks.push("รายละเอียดแนวภาพเดิมบางส่วนถูกปรับหรือไม่ได้คัดลอก กรุณาตรวจสอบแนวภาพคลิปใหม่");
        }
      } else if (source.projectLookJson) {
        fallbacks.push("แนวภาพเดิมใช้ซ้ำกับคลิปใหม่ไม่ได้ กรุณาเลือกแนวภาพอีกครั้ง");
      }
    } else {
      fallbacks.push("การตั้งค่าแบรนด์เดิมยังไม่พร้อมใช้กับคลิปใหม่ กรุณาตรวจสอบการตั้งค่าแบรนด์");
    }
  }
  if (source.appliedStyleSnapshotJson) fallbacks.push("สไตล์ที่ใช้กับคลิปเดิมไม่ได้ถูกคัดลอก กรุณาเลือกสไตล์ที่ใช้ได้ในคลิปใหม่");
  const admission = brandProfileRevisionId || projectLookJson
    ? pinAdmissionFromDecision(await resolveBrandVisualAccessByUserId(user)) : null;
  return {
    draft,
    fallbacks,
    choices,
    /** The brand, the look and its pin for the new project row. */
    columns: {
      brandProfileRevisionId, projectLookJson,
      treatmentPresetId: treatmentPin?.presetId ?? null,
      treatmentPresetVersion: treatmentPin?.version ?? null,
      treatmentPinSource: treatmentPin?.source ?? null,
      ...(treatmentPin ? { treatmentPinnedAt: new Date() } : {}),
      ...brandVisualPinAdmissionFields(admission),
    },
  };
}

/** Creates one empty, independently editable project per owned successful export. */
export async function createEditorFollowUp(userId: string, sourceId: string): Promise<{
  projectId: string;
  fallbacks: string[];
} | null> {
  const source = await prisma.editorProject.findFirst({
    where: { id: sourceId, userId, status: "exported" },
    select: { id: true, activeExportJobId: true, ...FOLLOW_UP_SOURCE_SELECT },
  });
  if (!source?.activeExportJobId) return null;
  const [exportJob, user] = await Promise.all([
    prisma.videoJob.findFirst({
      where: { id: source.activeExportJobId, userId, projectId: source.id, type: "export", status: "done" },
      select: { id: true, outputJson: true },
    }),
    prisma.user.findUnique({
      where: { id: userId },
      select: FOLLOW_UP_ACCOUNT_SELECT,
    }),
  ]);
  if (!exportJob || !user || user.suspended) return null;
  const projectId = followUpProjectId(userId, source.id, exportJob.id);
  let exportSnapshot: Record<string, unknown> | null = null;
  try {
    const output = JSON.parse(exportJob.outputJson ?? "{}");
    if (output?.editSnapshot && typeof output.editSnapshot === "object" && !Array.isArray(output.editSnapshot)) {
      exportSnapshot = output.editSnapshot;
    }
  } catch {}
  const { draft, fallbacks, choices, columns } = await carryOverFromProject(userId, user, source, {
    subtitles: exportSnapshot,
    aiImagesAllowed: (await resolveHeroAiImageAccess(user)).canUse,
  });
  for (let index = 0; ; index += 1) {
    const candidateId = index === 0 ? projectId : archivedFollowUpProjectId(projectId, index);
    const existing = await prisma.editorProject.findUnique({
      where: { id: candidateId },
      select: { id: true, userId: true, status: true, draftJson: true, draftRevision: true, brandProfileRevisionId: true, projectLookJson: true, appliedStyleSnapshotJson: true },
    });
    if (existing) {
      // A hash collision must never disclose or alter another account's project.
      if (existing.userId !== userId) return null;
      if (existing.status === "archived") continue;
      const currentDraft = parseDraft(existing.draftJson);
      if (!currentDraft) return { projectId: existing.id, fallbacks: ["ไม่สามารถตรวจสอบการตั้งค่าคลิปเดิมได้ กรุณาตรวจสอบก่อนสร้างคลิป"] };
      const checked = revalidateFollowUpChoices(currentDraft, choices);
      if (JSON.stringify(checked.draft) !== JSON.stringify(currentDraft)) {
        const updated = await prisma.editorProject.updateMany({
          where: { id: candidateId, userId, status: { not: "archived" }, draftRevision: existing.draftRevision },
          data: { draftJson: JSON.stringify(checked.draft), draftRevision: { increment: 1 } },
        });
        if (updated.count === 0) { index -= 1; continue; }
      }
      return {
        projectId: existing.id,
        fallbacks: [
          ...checked.fallbacks,
          ...(source.brandProfileRevisionId && !existing.brandProfileRevisionId && !existing.projectLookJson
            ? ["คลิปตอนต่อไปยังไม่ได้เลือกแบรนด์ กรุณาเลือกแบรนด์ที่ใช้ได้"] : []),
          ...(source.projectLookJson && !existing.projectLookJson && !existing.brandProfileRevisionId
            ? ["คลิปตอนต่อไปยังไม่ได้เลือกแนวภาพ กรุณาตรวจสอบแนวภาพ"] : []),
          ...(source.appliedStyleSnapshotJson && !existing.appliedStyleSnapshotJson
            ? ["คลิปตอนต่อไปยังไม่ได้เลือกสไตล์ กรุณาเลือกสไตล์ที่ใช้ได้"] : []),
          ...(existing.status === "exported" ? ["คลิปตอนต่อไปที่เคยสร้างไว้ส่งออกแล้ว กำลังเปิดคลิปเดิม"] : []),
        ],
      };
    }
    try {
      await prisma.editorProject.create({
        data: {
          id: candidateId, userId, title: String(draft.projectTitle), draftJson: JSON.stringify(draft), status: "draft", lastOpenedAt: new Date(),
          ...columns,
        },
      });
      return { projectId: candidateId, fallbacks };
    } catch (error) {
      if ((error as { code?: string }).code !== "P2002") throw error;
      index -= 1; // Another click won; inspect that row on the next pass.
    }
  }
}
