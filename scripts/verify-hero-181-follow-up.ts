// HERO-181: synthetic post-export follow-up contract. Run with `npx tsx scripts/verify-hero-181-follow-up.ts`.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readFileSync } from "node:fs";
import { buildFollowUpDraft, followUpProjectId } from "../src/lib/editor-follow-up";
import { measureFollowUpOutcomes } from "../src/lib/editor-follow-up-outcomes";

const source = {
  projectTitle: "private title", script: "private script", clipUrl: "https://private.example/upload.mp4",
  voiceEngine: "elevenlabs", voiceId: "owned-voice", geminiVoiceName: "Aoede",
  templateId: "invalid-template", brollSource: "automix", targetClipCount: 7,
  brollRegionPreference: "thai", brollVisualStyle: "cinematic",
  brandSubtitleDefault: { preset: "stroke", effect: "pop", cardLen: "sentence", fontFamily: "Kanit", bold: true, fontWeight: 900, fontSize: 80, textColor: "#ffffff", accentColor: "#ffe500", shadow: true, outline: false, outlineSize: 2, verticalPos: 82 },
  musicTrack: "/api/music/private.mp3", backgroundMusic: { track: "/api/music/private.mp3", volume: 0.2, ducking: true },
  bgmVolume: 0.2, sfxMode: "subtle", logoOverlay: { assetId: "private-asset", enabled: true },
  activeJobId: "source-job", createdVia: "mcp", storyDirectorBrief: "private brief",
  storyBgVideos: ["https://private.example/asset.mp4"], autoExportAfterPreview: true,
};

const allowed = buildFollowUpDraft(source, {
  elevenlabsAllowed: true, automixAllowed: true, systemMusicMood: "upbeat",
  exportSubtitleConfig: { ...source.brandSubtitleDefault, fontSize: 64, forbiddenText: "private caption" },
  exportCardLen: "3",
});
assert.equal(allowed.draft.script, "");
assert.equal(allowed.draft.mode, "script");
assert.equal(allowed.draft.voiceEngine, "elevenlabs");
assert.equal(allowed.draft.voiceId, "owned-voice");
assert.equal(allowed.draft.targetClipCount, 7);
assert.equal(allowed.draft.bgmVolume, 0.2);
assert.equal(allowed.draft.musicMoodDefault, "upbeat");
assert.equal(allowed.draft.sfxMode, "subtle");
assert.equal((allowed.draft.brandSubtitleDefault as { fontSize: number; cardLen: string }).fontSize, 64);
assert.equal((allowed.draft.brandSubtitleDefault as { fontSize: number; cardLen: string }).cardLen, "3");
assert.equal(allowed.draft.autoExportAfterPreview, undefined);
for (const forbidden of ["clipUrl", "musicTrack", "backgroundMusic", "logoOverlay", "activeJobId", "createdVia", "storyDirectorBrief", "storyBgVideos", "projectTitle", "scriptTargetDurationSec"]) {
  if (forbidden === "projectTitle") {
    assert.notEqual(allowed.draft.projectTitle, source.projectTitle);
  } else {
    assert.ok(!Object.hasOwn(allowed.draft, forbidden) || allowed.draft[forbidden] === "", `${forbidden} not copied`);
  }
}
assert.ok(!JSON.stringify(allowed.draft).includes("private"));
assert.ok(!JSON.stringify(allowed.draft).includes("source-job"));

const fallenBack = buildFollowUpDraft(source, {
  elevenlabsAllowed: false, automixAllowed: false, systemMusicMood: null,
});
assert.equal(fallenBack.draft.voiceEngine, "gemini");
assert.equal(fallenBack.draft.voiceId, "");
assert.equal(fallenBack.draft.brollSource, "stock");
assert.equal(fallenBack.draft.musicMoodDefault, undefined);
assert.ok(fallenBack.fallbacks.length >= 2, "Thai fallback notice explains lost selections");
assert.ok(fallenBack.fallbacks.every((s) => /[ก-๙]/.test(s)));

assert.equal(followUpProjectId("account-a", "source-a", "export-a"), followUpProjectId("account-a", "source-a", "export-a"));
assert.notEqual(followUpProjectId("account-a", "source-a", "export-a"), followUpProjectId("account-b", "source-a", "export-a"));
assert.notEqual(followUpProjectId("account-a", "source-a", "export-a"), followUpProjectId("account-a", "source-a", "export-b"));
const shell = readFileSync("src/app/(dashboard)/video-editor/_v2/EditorV2Shell.tsx", "utf8");
assert.match(shell, /<ExportedView[\s\S]*?onFollowUpProject=\{handleFollowUpProject\}/, "shared post-export view gets follow-up action");
assert.match(shell, /onFollowUpProject, followUpPending[\s\S]*?สร้างคลิปตอนต่อไป/, "responsive exported view shows the action");
assert.match(shell, /flex flex-wrap items-center justify-center gap-3/, "actions wrap on mobile");
assert.match(shell, /<BtnGhost onClick=\{onNewProject\}>เริ่มโปรเจกต์ใหม่<\/BtnGhost>/, "blank path remains");
assert.match(shell, /<BtnGhost onClick=\{onEditPreview\}>แก้ซับต่อ<\/BtnGhost>/, "source path remains");

const day = 86_400_000;
const now = 50 * day;
const jobs = [
  { userId: "payer-a", projectId: "source-a", type: "create" as const, finishedAt: 1 * day },
  { userId: "payer-a", projectId: "source-a", type: "export" as const, finishedAt: 2 * day },
  { userId: "payer-a", projectId: "source-a", type: "export" as const, finishedAt: 4 * day }, // re-export ignored
  { userId: "payer-a", projectId: "followup_new", type: "create" as const, finishedAt: 3 * day },
  { userId: "payer-a", projectId: "followup_new", type: "export" as const, finishedAt: 5 * day },
  { userId: "payer-b", projectId: "source-b", type: "export" as const, finishedAt: 45 * day }, // immature for 7/30d
  { userId: "payer-b", projectId: "new-b", type: "create" as const, finishedAt: 46 * day },
  { userId: "payer-b", projectId: "new-b", type: "export" as const, finishedAt: 47 * day },
  { userId: "internal", projectId: "source-i", type: "export" as const, finishedAt: 2 * day },
  { userId: "internal", projectId: "new-i", type: "export" as const, finishedAt: 3 * day },
];
const outcomes = measureFollowUpOutcomes({ jobs, payerIds: new Set(["payer-a", "payer-b"]), mapcPayerIds: new Set(["payer-b"]), cohortStartMs: 0, asOfMs: now });
assert.deepEqual(outcomes.newProject24h, { eligiblePayers: 2, completedPayers: 0, followUpCompletedPayers: 0 });
assert.deepEqual(outcomes.newProject7d, { eligiblePayers: 1, completedPayers: 1, followUpCompletedPayers: 1 });
assert.deepEqual(outcomes.newProject30d, { eligiblePayers: 1, completedPayers: 1, followUpCompletedPayers: 1 });
assert.deepEqual(outcomes.previewToExport24h, { eligibleProjects: 3, exportedProjects: 2 });
assert.deepEqual(outcomes.mapc, { eligiblePayers: 2, activePayers: 1 });
console.log("verify-hero-181-follow-up: PASS pure draft, fallback, privacy and idempotent identity");

async function verifyOwnedCreation() {
  const directory = mkdtempSync(join(tmpdir(), "hero-181-"));
  process.env.DATABASE_URL = `file:${join(directory, "fixture.db")}`;
  execFileSync("node", ["node_modules/prisma/build/index.js", "db", "push", "--skip-generate"], { stdio: "pipe", env: process.env });
  const { prisma } = await import("../src/lib/prisma");
  const { createEditorFollowUp } = await import("../src/lib/editor-follow-up.server");
  try {
    const owner = await prisma.user.create({ data: { name: "Synthetic owner", email: "hero181-owner@example.invalid", plan: "PRO", elevenlabsKey: "synthetic" } });
    const other = await prisma.user.create({ data: { name: "Synthetic other", email: "hero181-other@example.invalid" } });
    const sourceProject = await prisma.editorProject.create({ data: { userId: owner.id, status: "exported", draftJson: JSON.stringify(source) } });
    const exportJob = await prisma.videoJob.create({ data: { userId: owner.id, projectId: sourceProject.id, type: "export", status: "done", inputJson: "{}", outputJson: JSON.stringify({ editSnapshot: { subtitleConfig: { ...source.brandSubtitleDefault, fontSize: 65, forbiddenText: "private caption" }, cardLen: "2", captions: [{ text: "private caption" }] } }), finishedAt: new Date() } });
    await prisma.editorProject.update({ where: { id: sourceProject.id }, data: { activeExportJobId: exportJob.id } });
    const original = await prisma.editorProject.findUniqueOrThrow({ where: { id: sourceProject.id } });
    assert.equal(await createEditorFollowUp(other.id, sourceProject.id), null, "account switch cannot read source");
    const first = await createEditorFollowUp(owner.id, sourceProject.id);
    assert.ok(first, "owned successful export can start a follow-up");
    const second = await createEditorFollowUp(owner.id, sourceProject.id);
    assert.equal(second?.projectId, first?.projectId, "repeated action reopens the same draft");
    assert.equal(await prisma.editorProject.count({ where: { userId: owner.id } }), 2, "one source and one follow-up only");
    assert.deepEqual(await prisma.editorProject.findUniqueOrThrow({ where: { id: sourceProject.id } }), original, "original project stays unchanged");
    const saved = await prisma.editorProject.findUniqueOrThrow({ where: { id: first!.projectId } });
    assert.equal(saved.status, "draft");
    assert.equal(saved.activeJobId, null);
    assert.equal(saved.activeExportJobId, null);
    assert.ok(!saved.draftJson?.includes("private"));
    assert.equal(JSON.parse(saved.draftJson!).script, "");
    assert.equal(JSON.parse(saved.draftJson!).brandSubtitleDefault.fontSize, 65, "exported caption styling survives without caption text");
    await prisma.user.update({ where: { id: owner.id }, data: { plan: "FREE" } });
    const reopenedAfterDowngrade = await createEditorFollowUp(owner.id, sourceProject.id);
    assert.equal(reopenedAfterDowngrade?.projectId, first?.projectId);
    assert.ok(reopenedAfterDowngrade?.fallbacks.some((message) => message.includes("Gemini")), "reopen explains changed voice entitlement");
    const secondSource = await prisma.editorProject.create({ data: { userId: owner.id, status: "exported", draftJson: JSON.stringify(source) } });
    const secondExport = await prisma.videoJob.create({ data: { userId: owner.id, projectId: secondSource.id, type: "export", status: "done", inputJson: "{}", finishedAt: new Date() } });
    await prisma.editorProject.update({ where: { id: secondSource.id }, data: { activeExportJobId: secondExport.id } });
    const withChangedEntitlement = await createEditorFollowUp(owner.id, secondSource.id);
    assert.ok(withChangedEntitlement?.fallbacks.some((message) => message.includes("Gemini")));
    assert.equal(JSON.parse((await prisma.editorProject.findUniqueOrThrow({ where: { id: withChangedEntitlement!.projectId } })).draftJson!).voiceEngine, "gemini");
    const concurrentSource = await prisma.editorProject.create({ data: { userId: owner.id, status: "exported", draftJson: JSON.stringify(source) } });
    const concurrentExport = await prisma.videoJob.create({ data: { userId: owner.id, projectId: concurrentSource.id, type: "export", status: "done", inputJson: "{}", finishedAt: new Date() } });
    await prisma.editorProject.update({ where: { id: concurrentSource.id }, data: { activeExportJobId: concurrentExport.id } });
    const [concurrentA, concurrentB] = await Promise.all([
      createEditorFollowUp(owner.id, concurrentSource.id), createEditorFollowUp(owner.id, concurrentSource.id),
    ]);
    assert.equal(concurrentA?.projectId, concurrentB?.projectId, "simultaneous clicks converge on one draft");
    assert.equal(await prisma.editorProject.count({ where: { id: concurrentA!.projectId } }), 1);
    const noExport = await prisma.editorProject.create({ data: { userId: owner.id, status: "draft", draftJson: JSON.stringify(source) } });
    assert.equal(await createEditorFollowUp(owner.id, noExport.id), null, "unfinished source cannot create a follow-up");
    const payer = await prisma.user.create({ data: { name: "Synthetic payer", email: "hero181-payer@example.invalid", plan: "PRO", planExpiresAt: new Date("2027-01-01T00:00:00Z") } });
    await prisma.payment.create({ data: { userId: payer.id, stripeSessionId: "synthetic-payment", plan: "PRO", amount: 9900, status: "PAID", periodDays: 30 } });
    const oldProject = await prisma.editorProject.create({ data: { userId: payer.id, status: "exported" } });
    const nextProject = await prisma.editorProject.create({ data: { id: "followup_synthetic", userId: payer.id, status: "exported" } });
    for (const [projectId, type, finishedAt] of [
      [oldProject.id, "create", "2026-11-01T10:00:00Z"],
      [oldProject.id, "export", "2026-11-01T12:00:00Z"],
      [nextProject.id, "create", "2026-11-02T10:00:00Z"],
      [nextProject.id, "export", "2026-11-02T12:00:00Z"],
    ] as const) {
      await prisma.videoJob.create({ data: { userId: payer.id, projectId, type, status: "done", inputJson: "{}", finishedAt: new Date(finishedAt) } });
    }
    const output = execFileSync("node", [
      "--import", "./scripts/register-server-only-node.mjs", "--import", "tsx",
      "scripts/hero-181-follow-up-outcomes.ts", "--database", join(directory, "fixture.db"),
      "--cohort-start", "2026-11-01", "--as-of", "2026-12-13",
    ], { encoding: "utf8", env: process.env });
    const aggregate = JSON.parse(output);
    assert.deepEqual(aggregate.newProject7d, { eligiblePayers: 1, completedPayers: 1, followUpCompletedPayers: 1 });
    assert.deepEqual(aggregate.previewToExport24h, { eligibleProjects: 2, exportedProjects: 2 });
    assert.ok(!output.includes(payer.id) && !output.includes(payer.email), "aggregate emits no customer identifiers");
    console.log("verify-hero-181-follow-up: PASS ownership, idempotence, original, entitlement, unfinished source");
  } finally { await prisma.$disconnect(); }
}

void verifyOwnedCreation().catch((error) => { console.error(error); process.exitCode = 1; });
