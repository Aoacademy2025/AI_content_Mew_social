import "server-only";

import { z } from "zod";
import type { AiTemplateQaResult, AiTemplateReview, AiTemplateVersion, Prisma } from "@prisma/client";
import { templateAgents, templatePlatforms, type TemplateRelease } from "@/lib/ai-template-contract";
import { openTemplateFile } from "@/lib/ai-template-storage.server";
import { prisma } from "@/lib/prisma";

const sha = z.string().regex(/^[a-f0-9]{64}$/).refine(v => new Set(v).size > 1);
const note = z.string().trim().min(8).max(1200);
const reference = z.string().trim().regex(/^[A-Za-z0-9][A-Za-z0-9_:/.-]{5,159}$/)
  .refine(id => !id.startsWith("synthetic-"));
const versionNumber = z.string().trim().min(1).max(100).regex(/\d/);
export const releaseSchema = z.object({
  versionId: z.string().min(1).max(128), zipSha256: sha, previewSha256: sha,
}).strict();

export const teamReview = releaseSchema.extend({
  decision: z.literal("approved"),
  evidenceId: reference, codeReview: note, skillReview: note, rightsReview: note, previewReview: note,
});

// The reviewer imports one real machine report per combination. evidenceSha256
// is the digest of that run's archived log, never a shared output-video digest.
const machineFields = releaseSchema.extend({
  evidenceId: reference, evidenceSha256: sha,
  platform: z.enum(templatePlatforms), platformVersion: versionNumber,
  agent: z.enum(templateAgents), agentVersion: versionNumber,
  observations: z.object({
    testedAt: z.string().datetime({ precision: 3 }).refine(text => Date.parse(text) <= Date.now()),
    command: note, cleanFolder: note, skill: z.string().regex(/^hero-[a-z0-9-]+$/),
    skillResult: note, mediaSwap: note, sampleSha256: sha, replacementSha256: sha,
    mp4Sha256: sha, width: z.literal(1080), height: z.literal(1920),
    durationSeconds: z.number().positive().finite(), audioReview: note, visualReview: note,
    subtitleReview: note, exitCode: z.literal(0),
    outcomes: z.object({
      skill: z.literal("pass"), mediaSwap: z.literal("pass"), audio: z.literal("pass"),
      visual: z.literal("pass"), subtitles: z.literal("pass"),
    }).strict(),
  }).strict().refine(row => row.sampleSha256 !== row.replacementSha256),
});

// Apply the same cross-field check to the strict archive/stored report and
// the admin command. Zod 3 requires extending the object before refining it.
const changedOutput = (report: z.infer<typeof machineFields>) => report.observations.mp4Sha256 !== report.previewSha256;
export const machineReport = machineFields.refine(changedOutput);
export const qaAction = machineFields.extend({ action: z.literal("qa") }).refine(changedOutput);

export function sameRelease(version: AiTemplateVersion, pin: TemplateRelease) {
  return !version.withdrawnAt && pin.versionId === version.id
    && pin.zipSha256 === version.zipSha256 && pin.previewSha256 === version.previewSha256;
}

type ReviewedVersion = AiTemplateVersion & { review: AiTemplateReview | null; qaResults: AiTemplateQaResult[] };

// Both endpoints of the test interval come from the server. Never accept
// upload or review timestamps from the machine report.
export function validTestTime(createdAt: Date, testedAt: string, reviewedAt: Date) {
  const tested = Date.parse(testedAt);
  return createdAt.getTime() <= tested && tested <= reviewedAt.getTime() && reviewedAt.getTime() <= Date.now();
}

function approvedReview(version: ReviewedVersion) {
  if (!version.review || !sameRelease(version, version.review)) return false;
  const { reviewerId, reviewedAt, ...review } = version.review;
  return !!reviewerId && !!reviewedAt && version.createdAt <= reviewedAt && reviewedAt.getTime() <= Date.now()
    && teamReview.safeParse(review).success;
}

function passedResult(version: ReviewedVersion, slug: string, result: AiTemplateQaResult) {
  const { id, observationsJson, reviewerId, reviewedAt, ...fields } = result;
  if (!id || !reviewerId || !reviewedAt || !sameRelease(version, result)) return false;
  try {
    const report = machineReport.safeParse({ ...fields, observations: JSON.parse(observationsJson) });
    return report.success && report.data.observations.skill === "hero-" + slug
      && validTestTime(version.createdAt, report.data.observations.testedAt, reviewedAt);
  } catch { return false; }
}

export function releaseAssessment(version: ReviewedVersion, slug: string) {
  const review = version.review && { evidenceId: version.review.evidenceId, approved: approvedReview(version) };
  const qa = version.qaResults.map(result => ({
    platform: result.platform, agent: result.agent, evidenceId: result.evidenceId,
    passed: passedResult(version, slug, result),
  }));
  const ready = !!review?.approved && qa.length === 4 && qa.every(q => q.passed)
    && new Set(qa.map(q => q.platform + "/" + q.agent)).size === 4
    && new Set([review.evidenceId, ...qa.map(q => q.evidenceId)]).size === 5
    && new Set(version.qaResults.map(q => q.evidenceSha256)).size === 4;
  return { ready, review, qa };
}

export function readyForRelease(version: ReviewedVersion, slug: string) {
  return releaseAssessment(version, slug).ready;
}

// Hash all pinned files before taking the SQLite write lock. Re-read the QA
// records, immutable IDs and both open descriptors *inside* the same commit.
export async function withPinnedFiles<T>(
  pins: TemplateRelease[],
  commit: (verify: (version: AiTemplateVersion) => Promise<void>) => Promise<T>,
) {
  const opened = new Map<string, Awaited<ReturnType<typeof openTemplateFile>>[]>();
  try {
    for (const pin of pins) {
      const version = await prisma.aiTemplateVersion.findUnique({ where: { id: pin.versionId } });
      if (!version || !sameRelease(version, pin) || opened.has(version.id)) throw new ReleaseConflict();
      const pair = [await openTemplateFile(version, "zip")];
      opened.set(version.id, pair);
      pair.push(await openTemplateFile(version, "preview"));
    }
    return await commit(async version => {
      const pair = opened.get(version.id);
      if (!pair || version.withdrawnAt) throw new ReleaseConflict();
      for (const file of pair) await file.assertReady(version);
    });
  } finally {
    await Promise.allSettled([...opened.values()].flat().map(file => file.handle.close()));
  }
}

export class ReleaseConflict extends Error {}

export async function auditTemplate(
  tx: Prisma.TransactionClient, actorUserId: string, action: string, templateId: string,
  versionId: string | null, details: unknown,
) {
  await tx.aiTemplateAudit.create({
    data: { actorUserId, action, templateId, versionId, detailsJson: JSON.stringify(details) },
  });
}
