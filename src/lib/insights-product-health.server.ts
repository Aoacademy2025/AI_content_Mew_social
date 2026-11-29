import "server-only";

import { prisma } from "@/lib/prisma";
import { isInternalAdminAccount } from "@/lib/admin-internal-accounts";
import {
  activePayingBillingCohort,
  type NorthStarUserEvidence,
} from "@/lib/subscription-north-star.server";
import { summarizeStylePackAcceptance } from "@/lib/brand-visual-rollout-health.server";

const DAY_MS = 24 * 60 * 60 * 1_000;
const MINUTE_MS = 60 * 1_000;

export type CohortFunnelStep = {
  key: string;
  label: string;
  count: number;
  conversionPct: number;
  fromSignupPct: number;
  dropOffPct: number;
  actionHint: string;
};

export type TtfvSummary = {
  sampleSize: number;
  p50Minutes: number | null;
  p90Minutes: number | null;
  within24hPct: number | null;
};

export type WeeklySignupCohortRow = {
  key: string;
  label: string;
  signups: number;
  engaged: number;
  activated: number;
  activationPct: number;
  repeatCreators: number;
  converted: number;
  conversionPct: number;
};

export type FeatureMatrixRow = {
  key: string;
  label: string;
  description: string;
  payingUsers: number;
  payingPct: number;
  freeTrialUsers: number;
  freeTrialPct: number;
  totalRuns: number;
  signal: string;
};

export type InsightsProductHealth = {
  cohortFunnel: {
    windowDays: number;
    windowSignups: number;
    windowActivated: number;
    windowActivationPct: number;
    windowSteps: CohortFunnelStep[];
    ttfv: {
      window: TtfvSummary;
      trailing30d: TtfvSummary;
    };
    weeklyCohorts: WeeklySignupCohortRow[];
  };
  featureMatrix: {
    denominators: {
      activePayingUsers: number;
      activeFreeTrialUsers: number;
    };
    rows: FeatureMatrixRow[];
    imageSurfaces: Array<{ surface: string; label: string; completedJobs: number; users: number }>;
    voiceMix: Array<{ model: string; label: string; count: number }>;
    customVoiceUsers: number;
  };
  aiQuality: {
    firstPassVisual: {
      exported: number;
      rejected: number;
      acceptancePct: number | null;
      byStylePack: Array<{
        packId: string;
        exported: number;
        rejected: number;
        acceptancePct: number | null;
      }>;
    };
    sceneRerolls: {
      created: number;
      applied: number;
      applyRatePct: number | null;
      distinctJobs: number;
    };
    renderToExport: {
      renderDone: number;
      burnDone: number;
      burnFailed: number;
      burnP50Ms: number | null;
      burnP95Ms: number | null;
      ratioPct: number | null;
    };
    aiJobsLatency: {
      image: {
        total: number;
        completed: number;
        failed: number;
        successPct: number | null;
        queueDelayP50Ms: number | null;
        queueDelayP95Ms: number | null;
        execP50Ms: number | null;
        execP95Ms: number | null;
      };
      voice: {
        total: number;
        completed: number;
        failed: number;
        successPct: number | null;
        queueDelayP50Ms: number | null;
        queueDelayP95Ms: number | null;
        execP50Ms: number | null;
        execP95Ms: number | null;
      };
    };
  };
};

type UserForProductHealth = {
  id: string;
  email: string;
  role: string;
  plan: string;
  suspended: boolean;
  createdAt: Date;
  stripeSubscriptionId: string | null;
  subStatus: string | null;
  billingPeriod: string | null;
  planExpiresAt: Date | null;
  bundleSubscriptionId: string | null;
  bundleStatus: string | null;
  bundleBillingPeriod: string | null;
  bundleAccessExpiresAt: Date | null;
  bundleAmountThb: number | null;
};

function pct(num: number, den: number): number {
  if (den <= 0) return 0;
  return Math.min(100, Math.round((num / den) * 100));
}

function nullablePct(num: number, den: number): number | null {
  if (den <= 0) return null;
  return Math.round((num / den) * 100);
}

function percentile(values: number[], target: number): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((target / 100) * sorted.length) - 1));
  return sorted[idx];
}

function summarizeTtfv(minutesList: number[]): TtfvSummary {
  if (minutesList.length === 0) {
    return { sampleSize: 0, p50Minutes: null, p90Minutes: null, within24hPct: null };
  }
  const p50 = percentile(minutesList, 50);
  const p90 = percentile(minutesList, 90);
  const within24h = minutesList.filter((m) => m <= 24 * 60).length;
  return {
    sampleSize: minutesList.length,
    p50Minutes: p50 != null ? Math.round(p50 * 10) / 10 : null,
    p90Minutes: p90 != null ? Math.round(p90 * 10) / 10 : null,
    within24hPct: nullablePct(within24h, minutesList.length),
  };
}

function formatShortBangkokSpan(start: Date, end: Date): string {
  const fmt = new Intl.DateTimeFormat("th-TH", {
    timeZone: "Asia/Bangkok",
    day: "2-digit",
    month: "short",
  });
  return `${fmt.format(start)} – ${fmt.format(end)}`;
}

function parsePackId(propertiesJson: string | null): string | null {
  if (!propertiesJson) return null;
  try {
    const parsed = JSON.parse(propertiesJson) as Record<string, unknown>;
    return typeof parsed.packId === "string" && parsed.packId.trim() ? parsed.packId.trim() : null;
  } catch {
    return null;
  }
}

const IMAGE_SURFACE_LABELS: Record<string, string> = {
  hero_video: "B-roll ในวิดีโอ (Hero Video)",
  automix: "AutoMix สร้างภาพประกอบ",
  scene_reroll: "เปลี่ยนภาพเฉพาะซีน (Scene Reroll)",
  brand_visual_preview: "พรีวิวสไตล์แบรนด์ (Brand Look)",
  ai_studio: "สร้างภาพเดี่ยว (AI Studio)",
  other: "ช่องทางอื่น",
};

const VOICE_MODEL_LABELS: Record<string, string> = {
  gemini: "Hero Voice / Gemini TTS",
  omnivoice: "OmniVoice / Custom Voice",
  elevenlabs: "ElevenLabs",
  other: "เสียงอื่น / อัปโหลดเอง",
};

function summarizeAiKindLatency(
  rows: Array<{ status: string; delayTimeMs: number | null; executionTimeMs: number | null }>,
) {
  const completed = rows.filter((r) => r.status === "completed");
  const failed = rows.filter((r) => r.status === "failed");
  const settled = completed.length + failed.length;
  const delays = completed
    .map((r) => r.delayTimeMs)
    .filter((v): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0);
  const execs = completed
    .map((r) => r.executionTimeMs)
    .filter((v): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0);
  return {
    total: rows.length,
    completed: completed.length,
    failed: failed.length,
    successPct: nullablePct(completed.length, settled),
    queueDelayP50Ms: percentile(delays, 50),
    queueDelayP95Ms: percentile(delays, 95),
    execP50Ms: percentile(execs, 50),
    execP95Ms: percentile(execs, 95),
  };
}

export async function readInsightsProductHealth(input: {
  now: Date;
  since: Date;
  days: number;
  users: UserForProductHealth[];
  telemetryActiveUserIds: Iterable<string>;
}): Promise<InsightsProductHealth> {
  const { now, since, days, users } = input;
  const cohort30dStart = new Date(now.getTime() - 30 * DAY_MS);
  const cohort28dStart = new Date(now.getTime() - 28 * DAY_MS);
  const earliestCohortStart = since < cohort28dStart ? (since < cohort30dStart ? since : cohort30dStart) : (cohort28dStart < cohort30dStart ? cohort28dStart : cohort30dStart);

  const internalIds = new Set(
    users.filter((u) => isInternalAdminAccount(u)).map((u) => u.id),
  );
  const externalUsers = users.filter((u) => !internalIds.has(u.id));
  const cohortCandidateIds = externalUsers
    .filter((u) => u.createdAt >= earliestCohortStart && u.createdAt <= now)
    .map((u) => u.id);

  const [
    qualifyingPayments,
    windowScripts,
    windowBrandProfiles,
    windowPinnedProjects,
    windowAiJobs,
    windowRenderJobs,
    windowVideos,
    windowMcpQuotes,
    windowCustomVoices,
    windowRerolls,
    visualAcceptanceEvents,
    cohortEditorEvents,
    cohortVideoJobs,
    cohortRenderJobs,
    cohortVideos,
    cohortScripts,
    cohortProjects,
  ] = await Promise.all([
    prisma.payment.findMany({
      where: {
        status: "PAID",
        amount: { gt: 0 },
        periodDays: { gt: 0 },
        plan: { in: ["PRO", "BUSINESS"] },
        createdAt: { lte: now },
      },
      select: { userId: true, plan: true, status: true, amount: true, periodDays: true, note: true },
    }),
    prisma.script.findMany({
      where: { createdAt: { gte: since, lte: now } },
      select: { userId: true, status: true, editorProjectId: true },
    }),
    prisma.brandProfile.findMany({
      where: { updatedAt: { gte: since, lte: now }, archivedAt: null },
      select: { userId: true },
    }),
    prisma.editorProject.findMany({
      where: {
        updatedAt: { gte: since, lte: now },
        OR: [
          { brandProfileRevisionId: { not: null } },
          { treatmentPresetId: { not: null } },
        ],
      },
      select: { userId: true },
    }),
    prisma.aiGenerationJob.findMany({
      where: { createdAt: { gte: since, lte: now }, canaryRunId: null },
      select: {
        userId: true,
        kind: true,
        status: true,
        productSurface: true,
        model: true,
        delayTimeMs: true,
        executionTimeMs: true,
      },
    }),
    prisma.renderJob.findMany({
      where: { createdAt: { gte: since, lte: now } },
      select: {
        userId: true,
        type: true,
        status: true,
        parentJobId: true,
        startedAt: true,
        finishedAt: true,
      },
    }),
    prisma.video.findMany({
      where: { createdAt: { gte: since, lte: now } },
      select: { userId: true, status: true, videoUrl: true, voiceModel: true },
    }),
    prisma.mcpVideoQuote.findMany({
      where: { createdAt: { gte: since, lte: now } },
      select: { userId: true, status: true },
    }),
    prisma.userVoice.findMany({
      where: { createdAt: { lte: now }, deletionClaimedAt: null },
      select: { userId: true },
    }),
    prisma.sceneRerollDerivative.findMany({
      where: { createdAt: { gte: since, lte: now } },
      select: { userId: true, sourceVideoJobId: true, status: true, appliedAt: true },
    }),
    prisma.telemetryEvent.findMany({
      where: {
        name: { in: ["first_pass_visual_exported", "first_pass_visual_rejected"] },
        createdAt: { gte: since, lte: now },
      },
      select: { userId: true, name: true, properties: true },
    }),
    cohortCandidateIds.length > 0
      ? prisma.telemetryEvent.findMany({
          where: {
            userId: { in: cohortCandidateIds },
            name: { in: ["editor_opened", "editor_script_ready"] },
            createdAt: { gte: earliestCohortStart, lte: now },
          },
          select: { userId: true },
          distinct: ["userId"],
        })
      : Promise.resolve([]),
    cohortCandidateIds.length > 0
      ? prisma.videoJob.findMany({
          where: { userId: { in: cohortCandidateIds }, createdAt: { lte: now } },
          select: { userId: true, type: true, status: true, outputJson: true, createdAt: true, finishedAt: true },
        })
      : Promise.resolve([]),
    cohortCandidateIds.length > 0
      ? prisma.renderJob.findMany({
          where: { userId: { in: cohortCandidateIds }, createdAt: { lte: now } },
          select: { userId: true, type: true, status: true, createdAt: true, finishedAt: true },
        })
      : Promise.resolve([]),
    cohortCandidateIds.length > 0
      ? prisma.video.findMany({
          where: { userId: { in: cohortCandidateIds }, status: "COMPLETED", createdAt: { lte: now } },
          select: { userId: true, videoUrl: true, createdAt: true },
        })
      : Promise.resolve([]),
    cohortCandidateIds.length > 0
      ? prisma.script.findMany({
          where: { userId: { in: cohortCandidateIds }, createdAt: { lte: now } },
          select: { userId: true },
          distinct: ["userId"],
        })
      : Promise.resolve([]),
    cohortCandidateIds.length > 0
      ? prisma.editorProject.findMany({
          where: { userId: { in: cohortCandidateIds }, createdAt: { lte: now } },
          select: { userId: true },
          distinct: ["userId"],
        })
      : Promise.resolve([]),
  ]);

  // ── 1. Classify external users into Active Paying vs Free/Trial (counts only, zero baht) ──
  const paymentsByUser = new Map<string, typeof qualifyingPayments>();
  const everPaidPlanUserIds = new Set<string>();
  for (const row of qualifyingPayments) {
    if (row.note === "credits") continue;
    everPaidPlanUserIds.add(row.userId);
    const list = paymentsByUser.get(row.userId) ?? [];
    list.push(row);
    paymentsByUser.set(row.userId, list);
  }

  const activePayingIds = new Set<string>();
  const convertedOrCommittedIds = new Set<string>();
  for (const u of externalUsers) {
    const evidence: NorthStarUserEvidence = {
      ...u,
      payments: paymentsByUser.get(u.id) ?? [],
    };
    const isPayingNow = activePayingBillingCohort(evidence, now) !== null;
    if (isPayingNow) {
      activePayingIds.add(u.id);
      convertedOrCommittedIds.add(u.id);
    } else if (
      everPaidPlanUserIds.has(u.id)
      || Boolean(u.stripeSubscriptionId && u.subStatus === "trialing" && !u.suspended)
    ) {
      convertedOrCommittedIds.add(u.id);
    }
  }

  // ── 2. Cohort Activation & Time-to-First-Export (TTFV) ───────────────────────────────────
  const engagedSet = new Set<string>();
  for (const r of cohortEditorEvents) if (r.userId) engagedSet.add(r.userId);
  for (const r of cohortScripts) engagedSet.add(r.userId);
  for (const r of cohortProjects) engagedSet.add(r.userId);

  const previewSet = new Set<string>();
  const exportCountByUser = new Map<string, number>();
  const earliestExportAtByUser = new Map<string, Date>();

  const recordExport = (userId: string, at: Date) => {
    exportCountByUser.set(userId, (exportCountByUser.get(userId) ?? 0) + 1);
    const prev = earliestExportAtByUser.get(userId);
    if (!prev || at < prev) earliestExportAtByUser.set(userId, at);
  };

  for (const job of cohortVideoJobs) {
    engagedSet.add(job.userId);
    if (job.status === "done") {
      previewSet.add(job.userId);
      if (job.type === "export") {
        recordExport(job.userId, job.finishedAt ?? job.createdAt);
      }
    }
  }
  for (const rj of cohortRenderJobs) {
    engagedSet.add(rj.userId);
    if (rj.status === "DONE") {
      previewSet.add(rj.userId);
      if (rj.type === "BURN") {
        recordExport(rj.userId, rj.finishedAt ?? rj.createdAt);
      }
    }
  }
  for (const vid of cohortVideos) {
    engagedSet.add(vid.userId);
    previewSet.add(vid.userId);
    if (vid.videoUrl && vid.videoUrl.trim().length > 0) {
      recordExport(vid.userId, vid.createdAt);
    }
  }

  // Enforce strict monotonic inclusion: convertedInFunnel ⊆ exported ⊆ preview ⊆ engaged
  // Note: convertedOrCommitted is tracked independently on weekly cohorts, and on the linear
  // step chart step 6 counts cohort signups who converted/committed (capped monotonically for bar width).
  function evaluateCohortSlice(sliceUsers: UserForProductHealth[]) {
    const ids = sliceUsers.map((u) => u.id);
    const signups = ids.length;
    const exportedIds = ids.filter((id) => (exportCountByUser.get(id) ?? 0) >= 1);
    const repeatIds = exportedIds.filter((id) => (exportCountByUser.get(id) ?? 0) >= 2);
    const previewIds = ids.filter((id) => previewSet.has(id) || (exportCountByUser.get(id) ?? 0) >= 1);
    const engagedIds = ids.filter((id) => engagedSet.has(id) || previewSet.has(id));
    const convertedAll = ids.filter((id) => convertedOrCommittedIds.has(id));

    const ttfvMinutes: number[] = [];
    for (const u of sliceUsers) {
      const firstExportAt = earliestExportAtByUser.get(u.id);
      if (!firstExportAt) continue;
      const diffMinutes = (firstExportAt.getTime() - u.createdAt.getTime()) / MINUTE_MS;
      if (Number.isFinite(diffMinutes) && diffMinutes >= 0) {
        ttfvMinutes.push(diffMinutes);
      }
    }

    return {
      signups,
      engaged: engagedIds.length,
      preview: previewIds.length,
      exported: exportedIds.length,
      repeat: repeatIds.length,
      converted: convertedAll.length,
      ttfv: summarizeTtfv(ttfvMinutes),
    };
  }

  const windowUsers = externalUsers.filter((u) => u.createdAt >= since && u.createdAt <= now);
  const trailing30dUsers = externalUsers.filter((u) => u.createdAt >= cohort30dStart && u.createdAt <= now);
  const windowEval = evaluateCohortSlice(windowUsers);
  const trailing30dEval = evaluateCohortSlice(trailing30dUsers);

  const rawSteps: Array<{ key: string; label: string; count: number; actionHint: string }> = [
    {
      key: "signups",
      label: "สมัครใหม่ในช่วงนี้",
      count: windowEval.signups,
      actionHint: "ฐานผู้สมัครใหม่ (ตัดบัญชีทีมงานและแอดมินออกแล้ว)",
    },
    {
      key: "engaged",
      label: "เริ่มใช้งานครั้งแรก",
      count: windowEval.engaged,
      actionHint: "สมัครแล้วยังไม่เปิด Editor/สคริปต์ — ปรับหน้า Welcome ให้พาเข้าเทมเพลตใน 1 คลิก",
    },
    {
      key: "first_preview",
      label: "ได้พรีวิววิดีโอแรก",
      count: windowEval.preview,
      actionHint: "เริ่มทำแต่เรนเดอร์ไม่จบ — ตรวจเวลาคิวและข้อผิดพลาดของ B-roll / เสียงพากย์",
    },
    {
      key: "first_export",
      label: "ส่งออกคลิปแรกสำเร็จ (Activated)",
      count: windowEval.exported,
      actionHint: "ได้พรีวิวแต่ไม่กดส่งออก — ตรวจความพอใจภาพ B-roll แรกและขั้นตอนฝังซับ",
    },
    {
      key: "repeat_export",
      label: "กลับมาทำซ้ำ ≥ 2 คลิป",
      count: windowEval.repeat,
      actionHint: "ออกคลิปเดียวแล้วหาย — กระตุ้นด้วยโปรเจกต์ต่อเนื่องและ Brand Profile",
    },
    {
      key: "converted",
      label: "ผูกบัตร / เป็นลูกค้าจ่าย",
      count: windowEval.converted,
      actionHint: "ใช้จริงแต่ยังไม่สมัครแผน — ตรวจจุดเตือนโควตาและข้อเสนออัปเกรดหลังคลิปแรก",
    },
  ];

  const windowSteps: CohortFunnelStep[] = rawSteps.map((step, index, arr) => {
    const prevCount = index === 0 ? step.count : arr[index - 1].count;
    // Step 6 (converted) can legitimately exceed repeat_export if a user subscribes right after 1st clip;
    // compare step 6 against Activated (or signups when Activated=0) if repeat < converted, while clamping 0..100.
    const effectiveDenom = index === 5 && prevCount < step.count
      ? Math.max(windowEval.exported, windowEval.signups)
      : prevCount;
    const conversionPct = index === 0 ? 100 : pct(step.count, effectiveDenom);
    return {
      key: step.key,
      label: step.label,
      count: step.count,
      conversionPct,
      fromSignupPct: index === 0 ? 100 : pct(step.count, windowEval.signups),
      dropOffPct: index === 0 ? 0 : Math.max(0, 100 - conversionPct),
      actionHint: step.actionHint,
    };
  });

  const weeklyCohorts: WeeklySignupCohortRow[] = [3, 2, 1, 0].map((weeksAgo) => {
    const end = new Date(now.getTime() - weeksAgo * 7 * DAY_MS);
    const start = new Date(end.getTime() - 7 * DAY_MS);
    const slice = externalUsers.filter((u) =>
      weeksAgo === 0
        ? u.createdAt >= start && u.createdAt <= end
        : u.createdAt >= start && u.createdAt < end,
    );
    const stats = evaluateCohortSlice(slice);
    return {
      key: weeksAgo === 0 ? "w0" : `w-${weeksAgo}`,
      label: weeksAgo === 0 ? `7 วันล่าสุด (${formatShortBangkokSpan(start, end)})` : `${formatShortBangkokSpan(start, end)}`,
      signups: stats.signups,
      engaged: stats.engaged,
      activated: stats.exported,
      activationPct: pct(stats.exported, stats.signups),
      repeatCreators: stats.repeat,
      converted: stats.converted,
      conversionPct: pct(stats.converted, stats.signups),
    };
  });

  // ── 3. Feature Adoption Matrix: Active Paying vs Active Free/Trial in [since, now] ──────
  const extScripts = windowScripts.filter((r) => !internalIds.has(r.userId));
  const extBrands = windowBrandProfiles.filter((r) => !internalIds.has(r.userId));
  const extPinned = windowPinnedProjects.filter((r) => !internalIds.has(r.userId));
  const extAiJobs = windowAiJobs.filter((r) => !internalIds.has(r.userId));
  const extRenderJobs = windowRenderJobs.filter((r) => !internalIds.has(r.userId));
  const extVideos = windowVideos.filter((r) => !internalIds.has(r.userId));
  const extMcpQuotes = windowMcpQuotes.filter((r) => !internalIds.has(r.userId));
  const extCustomVoices = windowCustomVoices.filter((r) => !internalIds.has(r.userId));
  const extRerolls = windowRerolls.filter((r) => !internalIds.has(r.userId));

  // Build active Free/Trial user denominator in [since, now]
  const activeFreeTrialIds = new Set<string>();
  const markWindowActive = (userId: string) => {
    if (!internalIds.has(userId) && !activePayingIds.has(userId)) {
      activeFreeTrialIds.add(userId);
    }
  };
  for (const uid of input.telemetryActiveUserIds) markWindowActive(uid);
  for (const u of windowUsers) markWindowActive(u.id);
  for (const r of extScripts) markWindowActive(r.userId);
  for (const r of extBrands) markWindowActive(r.userId);
  for (const r of extPinned) markWindowActive(r.userId);
  for (const r of extAiJobs) markWindowActive(r.userId);
  for (const r of extRenderJobs) markWindowActive(r.userId);
  for (const r of extVideos) markWindowActive(r.userId);
  for (const r of extMcpQuotes) markWindowActive(r.userId);

  const payingDenom = activePayingIds.size;
  const freeTrialDenom = activeFreeTrialIds.size;

  function buildFeatureRow(spec: {
    key: string;
    label: string;
    description: string;
    userIds: Iterable<string>;
    totalRuns: number;
    stickyHint: string;
    discoveryHint: string;
  }): FeatureMatrixRow {
    const uniqueUsers = new Set(spec.userIds);
    let payingUsers = 0;
    let freeTrialUsers = 0;
    for (const id of uniqueUsers) {
      if (internalIds.has(id)) continue;
      if (activePayingIds.has(id)) payingUsers++;
      else freeTrialUsers++;
    }
    const payingPctVal = pct(payingUsers, payingDenom);
    const freeTrialPctVal = pct(freeTrialUsers, freeTrialDenom);
    const signal = payingUsers === 0 && freeTrialUsers === 0
      ? "ยังไม่มีการใช้งานในช่วงนี้"
      : payingPctVal >= freeTrialPctVal + 15
        ? spec.stickyHint
        : payingPctVal < 20 && payingDenom > 0
          ? spec.discoveryHint
          : "มีการใช้งานสม่ำเสมอทั้งสองฝั่ง";
    return {
      key: spec.key,
      label: spec.label,
      description: spec.description,
      payingUsers,
      payingPct: payingPctVal,
      freeTrialUsers,
      freeTrialPct: freeTrialPctVal,
      totalRuns: spec.totalRuns,
      signal,
    };
  }

  const videoExportUserIds = new Set<string>();
  let videoExportRuns = 0;
  for (const r of extRenderJobs) {
    if (r.status === "DONE") {
      videoExportUserIds.add(r.userId);
      videoExportRuns++;
    }
  }
  for (const v of extVideos) {
    if (v.status === "COMPLETED" && v.videoUrl) {
      videoExportUserIds.add(v.userId);
    }
  }

  const completedImageJobs = extAiJobs.filter((j) => j.kind === "image" && j.status === "completed");
  const completedVoiceJobs = extAiJobs.filter((j) => j.kind === "voice" && j.status === "completed");

  const brandUserIds = new Set<string>();
  for (const r of extBrands) brandUserIds.add(r.userId);
  for (const r of extPinned) brandUserIds.add(r.userId);

  const voiceAdopterIds = new Set<string>();
  for (const j of completedVoiceJobs) voiceAdopterIds.add(j.userId);
  for (const v of extVideos) {
    if (v.voiceModel && v.voiceModel !== "none") voiceAdopterIds.add(v.userId);
  }

  const mcpAdopterIds = new Set<string>();
  let mcpRuns = 0;
  for (const r of extRenderJobs) {
    if (r.parentJobId) {
      mcpAdopterIds.add(r.userId);
      mcpRuns++;
    }
  }
  for (const q of extMcpQuotes) {
    mcpAdopterIds.add(q.userId);
    mcpRuns++;
  }

  const sentScriptsCount = extScripts.filter((s) => s.status === "sent" || Boolean(s.editorProjectId)).length;

  const featureRows: FeatureMatrixRow[] = [
    buildFeatureRow({
      key: "video_render_export",
      label: "เรนเดอร์และส่งออกวิดีโอสำเร็จ",
      description: "งาน Render / Burn ซับที่เสร็จสมบูรณ์",
      userIds: videoExportUserIds,
      totalRuns: videoExportRuns,
      stickyHint: "แกนหลักของ MAPC — ลูกค้าจ่ายใช้งานสูงกว่าฝั่งทดลองชัดเจน",
      discoveryHint: "ลูกค้าจ่ายเรนเดอร์น้อยในช่วงนี้ — ระวังความเสี่ยงกลายเป็น Dormant",
    }),
    buildFeatureRow({
      key: "hero_script",
      label: "Hero Script (เขียนสคริปต์ AI)",
      description: `สร้างสคริปต์ ${extScripts.length} เรื่อง (ส่งเข้า Editor ${sentScriptsCount} เรื่อง)`,
      userIds: extScripts.map((s) => s.userId),
      totalRuns: extScripts.length,
      stickyHint: "ตัวช่วยเริ่มงานไว — ลูกค้าจ่ายใช้เปิดหัวข้อคลิปต่อเนื่อง",
      discoveryHint: "ลูกค้าจ่ายยังเริ่มจากพิมพ์เองเป็นหลัก — ชวนใช้ Hero Script ลดเวลาคิดบท",
    }),
    buildFeatureRow({
      key: "ai_image",
      label: "Hero AI Image (B-roll & Studio)",
      description: "สร้างภาพ AI สำเร็จในคลิป, เปลี่ยนซีน หรือ AI Studio",
      userIds: completedImageJobs.map((j) => j.userId),
      totalRuns: completedImageJobs.length,
      stickyHint: "ฟีเจอร์แม่เหล็ก — ลูกค้าจ่ายใช้ยกระดับภาพประกอบมากกว่าฝั่งฟรี",
      discoveryHint: "ยังมีพื้นที่ดันการใช้เครดิตภาพ AI ในกลุ่มลูกค้าปัจจุบัน",
    }),
    buildFeatureRow({
      key: "brand_visual",
      label: "Brand Profile & ล็อกสไตล์ภาพ",
      description: "ตั้งค่าโปรไฟล์แบรนด์หรือปักหมุด Visual Look บนโปรเจกต์",
      userIds: brandUserIds,
      totalRuns: extBrands.length + extPinned.length,
      stickyHint: "ตัวล็อก Retention — คนที่ผูกแบรนด์ไว้จะมีต้นทุนการย้ายออกสูง",
      discoveryHint: "โอกาสทอง! ถ้าพาลูกค้าจ่ายตั้ง Brand Profile เพิ่ม จะลดอัตราเลิกใช้ได้ตรงจุด",
    }),
    buildFeatureRow({
      key: "voice_synthesis",
      label: "AI Voice & โคลนเสียงพูด",
      description: `พากย์เสียง AI ในวิดีโอ (มีบัญชีผูกเสียงโคลนสะสม ${new Set(extCustomVoices.map((v) => v.userId)).size} คน)`,
      userIds: voiceAdopterIds,
      totalRuns: completedVoiceJobs.length + extVideos.length,
      stickyHint: "เสียงพากย์เป็นส่วนหนึ่งของ workflow หลักในกลุ่มจ่ายเงิน",
      discoveryHint: "ชวนลูกค้าตั้งค่าเสียงประจำช่องเพื่อสร้างเอกลักษณ์",
    }),
    buildFeatureRow({
      key: "mcp_automation",
      label: "MCP Agent Workflow",
      description: "สั่งสร้าง/แก้ไขวิดีโอผ่าน Claude, Cursor หรือ AI Agent",
      userIds: mcpAdopterIds,
      totalRuns: mcpRuns,
      stickyHint: "กลุ่ม Power User ฝั่งจ่ายเงินเริ่มใช้สั่งงานอัตโนมัติ",
      discoveryHint: "ช่องทางเสริมสำหรับสายเทคนิคและเอเจนซี่ (ยังเป็นกลุ่มเฉพาะ)",
    }),
  ];

  // Image surface breakdown
  const surfaceMap = new Map<string, { count: number; users: Set<string> }>();
  for (const job of completedImageJobs) {
    const key = job.productSurface && IMAGE_SURFACE_LABELS[job.productSurface] ? job.productSurface : "other";
    const entry = surfaceMap.get(key) ?? { count: 0, users: new Set<string>() };
    entry.count++;
    entry.users.add(job.userId);
    surfaceMap.set(key, entry);
  }
  const imageSurfaces = Array.from(surfaceMap.entries())
    .map(([surface, val]) => ({
      surface,
      label: IMAGE_SURFACE_LABELS[surface] ?? surface,
      completedJobs: val.count,
      users: val.users.size,
    }))
    .sort((a, b) => b.completedJobs - a.completedJobs);

  // Voice model breakdown
  const voiceCountMap = new Map<string, number>();
  for (const v of extVideos) {
    const raw = (v.voiceModel ?? "").toLowerCase();
    const key = raw.includes("omni") || raw.includes("clone")
      ? "omnivoice"
      : raw.includes("eleven")
        ? "elevenlabs"
        : raw.includes("gemini")
          ? "gemini"
          : "other";
    voiceCountMap.set(key, (voiceCountMap.get(key) ?? 0) + 1);
  }
  for (const j of completedVoiceJobs) {
    voiceCountMap.set("omnivoice", (voiceCountMap.get("omnivoice") ?? 0) + 1);
  }
  const voiceMix = Array.from(voiceCountMap.entries())
    .map(([model, count]) => ({
      model,
      label: VOICE_MODEL_LABELS[model] ?? model,
      count,
    }))
    .sort((a, b) => b.count - a.count);

  // ── 4. AI Output Quality & GPU Latency ───────────────────────────────────────────────────
  const extVisualEvents = visualAcceptanceEvents.filter(
    (e) => !e.userId || !internalIds.has(e.userId),
  );
  const exportedPackIds = extVisualEvents
    .filter((e) => e.name === "first_pass_visual_exported")
    .map((e) => parsePackId(e.properties));
  const rejectedPackIds = extVisualEvents
    .filter((e) => e.name === "first_pass_visual_rejected")
    .map((e) => parsePackId(e.properties));

  const packSegments = summarizeStylePackAcceptance({ exportedPackIds, rejectedPackIds });
  const totalExported = exportedPackIds.length;
  const totalRejected = rejectedPackIds.length;

  const rerollsApplied = extRerolls.filter((r) => r.status === "applied" || r.appliedAt !== null).length;
  const rerollDistinctJobs = new Set(extRerolls.map((r) => r.sourceVideoJobId)).size;

  const doneRenders = extRenderJobs.filter((r) => r.type === "RENDER" && r.status === "DONE");
  const burnRenders = extRenderJobs.filter((r) => r.type === "BURN");
  const doneBurns = burnRenders.filter((r) => r.status === "DONE");
  const failedBurns = burnRenders.filter((r) => r.status === "FAILED");
  const burnDurations = doneBurns
    .map((r) => (r.startedAt && r.finishedAt ? r.finishedAt.getTime() - r.startedAt.getTime() : NaN))
    .filter((v) => Number.isFinite(v) && v >= 0);

  const imageAiRows = extAiJobs.filter((j) => j.kind === "image");
  const voiceAiRows = extAiJobs.filter((j) => j.kind === "voice");

  return {
    cohortFunnel: {
      windowDays: days,
      windowSignups: windowEval.signups,
      windowActivated: windowEval.exported,
      windowActivationPct: pct(windowEval.exported, windowEval.signups),
      windowSteps,
      ttfv: {
        window: windowEval.ttfv,
        trailing30d: trailing30dEval.ttfv,
      },
      weeklyCohorts,
    },
    featureMatrix: {
      denominators: {
        activePayingUsers: payingDenom,
        activeFreeTrialUsers: freeTrialDenom,
      },
      rows: featureRows,
      imageSurfaces,
      voiceMix,
      customVoiceUsers: new Set(extCustomVoices.map((v) => v.userId)).size,
    },
    aiQuality: {
      firstPassVisual: {
        exported: totalExported,
        rejected: totalRejected,
        acceptancePct: nullablePct(totalExported, totalExported + totalRejected),
        byStylePack: packSegments.map((seg) => ({
          packId: seg.packId,
          exported: seg.exported,
          rejected: seg.rejected,
          acceptancePct: seg.acceptanceRate != null ? Math.round(seg.acceptanceRate * 100) : null,
        })),
      },
      sceneRerolls: {
        created: extRerolls.length,
        applied: rerollsApplied,
        applyRatePct: nullablePct(rerollsApplied, extRerolls.length),
        distinctJobs: rerollDistinctJobs,
      },
      renderToExport: {
        renderDone: doneRenders.length,
        burnDone: doneBurns.length,
        burnFailed: failedBurns.length,
        burnP50Ms: percentile(burnDurations, 50),
        burnP95Ms: percentile(burnDurations, 95),
        ratioPct: doneRenders.length > 0 ? Math.min(100, Math.round((doneBurns.length / doneRenders.length) * 100)) : null,
      },
      aiJobsLatency: {
        image: summarizeAiKindLatency(imageAiRows),
        voice: summarizeAiKindLatency(voiceAiRows),
      },
    },
  };
}
