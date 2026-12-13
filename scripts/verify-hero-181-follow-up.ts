// HERO-181: synthetic post-export follow-up contract. Run with `npx tsx scripts/verify-hero-181-follow-up.ts`.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readFileSync } from "node:fs";
import { buildFollowUpDraft, followUpProjectId } from "../src/lib/editor-follow-up";
import { measureFollowUpOutcomes } from "../src/lib/editor-follow-up-outcomes";
import { createCatalogTreatmentPin, treatmentPresetThaiLabel } from "../src/lib/brand-treatment-catalog";
import { recipeFor } from "../src/lib/project-visual-context";
import { activeStylePacks } from "../src/lib/style-pack-catalog";
import { stylePackSnapshotOf } from "../src/lib/style-pack-snapshot";

const source = {
  projectTitle: "private title", script: "private script", clipUrl: "https://private.example/upload.mp4",
  voiceEngine: "elevenlabs", voiceId: "owned-voice", geminiVoiceName: "Aoede",
  templateId: "invalid-template", brollSource: "automix", mixPreset: "full", autoMixProviders: ["video", "kie-ai"], targetClipCount: 7,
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
assert.equal(allowed.draft.mixPreset, "full");
assert.deepEqual(allowed.draft.autoMixProviders, ["video", "kie-ai"]);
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
const silent = buildFollowUpDraft({ musicTrack: null, backgroundMusic: { track: "/api/music/previous.mp3" }, musicMoodDefault: "upbeat" }, {
  elevenlabsAllowed: false, automixAllowed: false, systemMusicMood: "upbeat",
});
assert.equal(silent.draft.musicTrack, null, "explicit no-music remains a completed selection");
assert.ok(!silent.fallbacks.some((message) => message.includes("เพลงเดิม")), "no music does not produce a stale track notice");
const invalidMusicMood = buildFollowUpDraft({ musicTrack: "/api/music/old.mp3" }, {
  elevenlabsAllowed: false, automixAllowed: false, systemMusicMood: "unavailable",
});
assert.equal(invalidMusicMood.draft.musicMoodDefault, undefined);
assert.ok(invalidMusicMood.fallbacks.some((message) => message.includes("เลือกเพลงใหม่")), "notice must match the mood actually saved");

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
  process.env.BRAND_VISUAL_SYSTEM_ENABLED = "1";
  execFileSync("node", ["node_modules/prisma/build/index.js", "db", "push", "--skip-generate"], { stdio: "pipe", env: process.env });
  const { prisma } = await import("../src/lib/prisma");
  const { createEditorFollowUp } = await import("../src/lib/editor-follow-up.server");
  try {
    const owner = await prisma.user.create({ data: { name: "Synthetic owner", email: "hero181-owner@example.invalid", plan: "PRO", elevenlabsKey: "synthetic" } });
    const other = await prisma.user.create({ data: { name: "Synthetic other", email: "hero181-other@example.invalid" } });
    const profile = await prisma.brandProfile.create({ data: { userId: owner.id, name: "Synthetic brand", niche: "education", audience: "creators", tone: "clear", activeRevisionNumber: 1 } });
    const revision = await prisma.brandProfileRevision.create({ data: { brandProfileId: profile.id, version: 1, payloadJson: "{}", visualRecipeJson: JSON.stringify({ visualFormatId: "cinematic-realism", recipeVersion: "cinematic-realism-v1", brandVisualLanguage: { palette: ["#111111"], personality: "clear", memorableCues: [] }, defaultTreatment: "clear" }) } });
    const sourceProject = await prisma.editorProject.create({ data: { userId: owner.id, status: "exported", draftJson: JSON.stringify(source), brandProfileRevisionId: revision.id } });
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
    assert.equal(saved.brandProfileRevisionId, revision.id, "owned available brand revision remains selected");
    await prisma.user.update({ where: { id: owner.id }, data: { plan: "FREE", elevenlabsKey: null } });
    const reopenedAfterDowngrade = await createEditorFollowUp(owner.id, sourceProject.id);
    assert.equal(reopenedAfterDowngrade?.projectId, first?.projectId);
    assert.ok(reopenedAfterDowngrade?.fallbacks.some((message) => message.includes("Gemini")), "reopen explains changed voice entitlement");
    const reopenedDraft = JSON.parse((await prisma.editorProject.findUniqueOrThrow({ where: { id: first!.projectId } })).draftJson!);
    assert.equal(reopenedDraft.voiceEngine, "gemini", "notice matches saved destination after downgrade");
    assert.ok(!(await createEditorFollowUp(owner.id, sourceProject.id))?.fallbacks.some((message) => message.includes("Gemini")), "repeat does not emit a stale voice fallback");
    await prisma.editorProject.update({ where: { id: first!.projectId }, data: { draftJson: JSON.stringify({ ...reopenedDraft, script: "edited follow-up content" }), status: "exported" } });
    const edited = await createEditorFollowUp(owner.id, sourceProject.id);
    assert.equal(edited?.projectId, first!.projectId);
    assert.equal(JSON.parse((await prisma.editorProject.findUniqueOrThrow({ where: { id: first!.projectId } })).draftJson!).script, "edited follow-up content", "reopening preserves edits");
    await prisma.editorProject.update({ where: { id: first!.projectId }, data: { status: "archived" } });
    const archived = await prisma.editorProject.findUniqueOrThrow({ where: { id: first!.projectId } });
    const replacement = await createEditorFollowUp(owner.id, sourceProject.id);
    assert.ok(replacement && replacement.projectId !== first!.projectId, "archiving permits a fresh separate draft");
    assert.equal((await createEditorFollowUp(owner.id, sourceProject.id))?.projectId, replacement.projectId, "replacement is idempotent");
    assert.deepEqual(await prisma.editorProject.findUniqueOrThrow({ where: { id: first!.projectId } }), archived, "archived clip remains intact");
    await prisma.editorProject.update({ where: { id: replacement.projectId }, data: { status: "archived" } });
    const [thirdA, thirdB] = await Promise.all([createEditorFollowUp(owner.id, sourceProject.id), createEditorFollowUp(owner.id, sourceProject.id)]);
    assert.equal(thirdA?.projectId, thirdB?.projectId, "simultaneous requests after repeated archive converge");
    assert.notEqual(thirdA?.projectId, replacement.projectId);
    assert.equal(await prisma.editorProject.count({ where: { userId: owner.id, status: "archived" } }), 2, "archived rows remain separate");
    await prisma.brandProfile.update({ where: { id: profile.id }, data: { archivedAt: new Date() } });
    const secondSource = await prisma.editorProject.create({ data: { userId: owner.id, status: "exported", draftJson: JSON.stringify(source), brandProfileRevisionId: revision.id } });
    const secondExport = await prisma.videoJob.create({ data: { userId: owner.id, projectId: secondSource.id, type: "export", status: "done", inputJson: "{}", finishedAt: new Date() } });
    await prisma.editorProject.update({ where: { id: secondSource.id }, data: { activeExportJobId: secondExport.id } });
    const withChangedEntitlement = await createEditorFollowUp(owner.id, secondSource.id);
    assert.ok(withChangedEntitlement?.fallbacks.some((message) => message.includes("Gemini")));
    assert.ok(withChangedEntitlement?.fallbacks.some((message) => message.includes("แบรนด์")), "unavailable brand has a Thai notice");
    assert.equal(JSON.parse((await prisma.editorProject.findUniqueOrThrow({ where: { id: withChangedEntitlement!.projectId } })).draftJson!).voiceEngine, "gemini");
    assert.equal((await prisma.editorProject.findUniqueOrThrow({ where: { id: withChangedEntitlement!.projectId } })).brandProfileRevisionId, null);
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
    process.env.HERO_AI_IMAGE_PUBLIC = "1";
    const paidSource = await prisma.editorProject.create({ data: { userId: payer.id, status: "exported", draftJson: JSON.stringify({ ...source, voiceEngine: "gemini", musicTrack: null, brollSource: "automix", mixPreset: "full", autoMixProviders: ["video", "kie-ai"] }) } });
    const paidJob = await prisma.videoJob.create({ data: { userId: payer.id, projectId: paidSource.id, type: "export", status: "done", inputJson: "{}" } });
    await prisma.editorProject.update({ where: { id: paidSource.id }, data: { activeExportJobId: paidJob.id } });
    const paidFollowUp = await createEditorFollowUp(payer.id, paidSource.id);
    const paidDraft = JSON.parse((await prisma.editorProject.findUniqueOrThrow({ where: { id: paidFollowUp!.projectId } })).draftJson!);
    assert.equal(paidDraft.brollSource, "automix", "current cash payer retains AutoMix");
    assert.equal(paidDraft.mixPreset, "full", "paid preset remains selected");
    assert.equal(paidDraft.musicTrack, null, "explicit no-music survives persistence");
    const treatmentPin = createCatalogTreatmentPin("expert-clarity", "creator");
    const look = { schemaVersion: 2, visualFormatId: "cinematic-realism", recipeVersion: recipeFor("cinematic-realism"), treatment: treatmentPresetThaiLabel(treatmentPin), treatmentPin, brandVisualLanguage: { palette: ["#123456"], personality: "clear", memorableCues: [] }, privateAssetUrl: "https://private.example/asset.png" };
    const lookSource = await prisma.editorProject.create({ data: { userId: payer.id, status: "exported", draftJson: JSON.stringify({ script: "private source content" }), projectLookJson: JSON.stringify(look) } });
    const lookJob = await prisma.videoJob.create({ data: { userId: payer.id, projectId: lookSource.id, type: "export", status: "done", inputJson: "{}" } });
    await prisma.editorProject.update({ where: { id: lookSource.id }, data: { activeExportJobId: lookJob.id } });
    const lookFollowUp = await createEditorFollowUp(payer.id, lookSource.id);
    const savedLook = await prisma.editorProject.findUniqueOrThrow({ where: { id: lookFollowUp!.projectId } });
    assert.equal(JSON.parse(savedLook.projectLookJson!).visualFormatId, look.visualFormatId, "supported visual recipe carries to the new clip");
    assert.equal(JSON.parse(savedLook.projectLookJson!).privateAssetUrl, undefined, "private look data is stripped");
    assert.deepEqual(JSON.parse(savedLook.projectLookJson!).brandVisualLanguage, { palette: ["#123456"], personality: "", memorableCues: [] }, "safe palette survives without source prose");
    assert.ok(lookFollowUp?.fallbacks.some((message) => message.includes("ไม่ได้คัดลอก")), "omitted look details have a Thai notice");
    assert.equal(savedLook.brandVisualPinAdmittedCohort, null, "old image admission is never copied");
    const unsafeLookSource = await prisma.editorProject.create({ data: { userId: payer.id, status: "exported", projectLookJson: JSON.stringify({ ...look, brandVisualLanguage: { ...look.brandVisualLanguage, visualNotes: "https://private.example/asset.png" } }) } });
    const unsafeLookJob = await prisma.videoJob.create({ data: { userId: payer.id, projectId: unsafeLookSource.id, type: "export", status: "done", inputJson: "{}" } });
    await prisma.editorProject.update({ where: { id: unsafeLookSource.id }, data: { activeExportJobId: unsafeLookJob.id } });
    const unsafeLookFollowUp = await createEditorFollowUp(payer.id, unsafeLookSource.id);
    const savedUnsafeLook = await prisma.editorProject.findUniqueOrThrow({ where: { id: unsafeLookFollowUp!.projectId } });
    assert.ok(!savedUnsafeLook.projectLookJson?.includes("https://private.example/asset.png"), "HTTP asset reference inside visual language is not copied");
    assert.equal(JSON.parse(savedUnsafeLook.projectLookJson!).visualFormatId, look.visualFormatId, "safe visual format survives an omitted note");
    assert.ok(unsafeLookFollowUp?.fallbacks.some((message) => message.includes("ไม่ได้คัดลอก")));
    const relativeAssetPath = "/uploads/synthetic-private.mp4";
    const relativeLookSource = await prisma.editorProject.create({ data: { userId: payer.id, status: "exported", projectLookJson: JSON.stringify({ ...look, brandVisualLanguage: { palette: ["#123456"], personality: "/uploads/synthetic-personality.txt", peopleAndSetting: "/uploads/synthetic-setting.png", memorableCues: ["/uploads/synthetic-cue.jpg"], visualNotes: relativeAssetPath } }) } });
    const relativeLookJob = await prisma.videoJob.create({ data: { userId: payer.id, projectId: relativeLookSource.id, type: "export", status: "done", inputJson: "{}" } });
    await prisma.editorProject.update({ where: { id: relativeLookSource.id }, data: { activeExportJobId: relativeLookJob.id } });
    const originalRelativeLook = await prisma.editorProject.findUniqueOrThrow({ where: { id: relativeLookSource.id } });
    const relativeLookFollowUp = await createEditorFollowUp(payer.id, relativeLookSource.id);
    const savedRelativeLook = await prisma.editorProject.findUniqueOrThrow({ where: { id: relativeLookFollowUp!.projectId } });
    assert.ok(!savedRelativeLook.projectLookJson?.includes("/uploads/"), "relative uploaded asset paths must not carry into follow-up");
    assert.deepEqual(JSON.parse(savedRelativeLook.projectLookJson!).brandVisualLanguage, { palette: ["#123456"], personality: "", memorableCues: [] }, "freeform source text is omitted but valid colors remain");
    assert.equal(savedRelativeLook.treatmentPresetId, treatmentPin.presetId, "validated treatment pin survives");
    assert.equal(savedRelativeLook.brandVisualPinAdmittedCohort, null, "source pin admission is not reused");
    assert.ok(relativeLookFollowUp?.fallbacks.some((message) => message.includes("ไม่ได้คัดลอก")), "omitted visual note has a Thai notice");
    assert.deepEqual(await prisma.editorProject.findUniqueOrThrow({ where: { id: relativeLookSource.id } }), originalRelativeLook, "source look remains unchanged");
    const paletteSource = await prisma.editorProject.create({ data: { userId: payer.id, status: "exported", projectLookJson: JSON.stringify({ ...look, privateAssetUrl: undefined, brandVisualLanguage: { palette: ["/uploads/synthetic-palette.png"], personality: "", memorableCues: [] } }) } });
    const paletteJob = await prisma.videoJob.create({ data: { userId: payer.id, projectId: paletteSource.id, type: "export", status: "done", inputJson: "{}" } });
    await prisma.editorProject.update({ where: { id: paletteSource.id }, data: { activeExportJobId: paletteJob.id } });
    const paletteFollowUp = await createEditorFollowUp(payer.id, paletteSource.id);
    const savedPaletteLook = JSON.parse((await prisma.editorProject.findUniqueOrThrow({ where: { id: paletteFollowUp!.projectId } })).projectLookJson!);
    assert.equal(savedPaletteLook.brandVisualLanguage, null, "a non-color palette value is omitted");
    assert.ok(paletteFollowUp?.fallbacks.some((message) => message.includes("ไม่ได้คัดลอก")), "omitted palette has a Thai notice");
    const cleanSource = await prisma.editorProject.create({ data: { userId: payer.id, status: "exported", projectLookJson: JSON.stringify({ ...look, privateAssetUrl: undefined, brandVisualLanguage: { palette: ["#123456"], personality: "", memorableCues: [] } }) } });
    const cleanJob = await prisma.videoJob.create({ data: { userId: payer.id, projectId: cleanSource.id, type: "export", status: "done", inputJson: "{}" } });
    await prisma.editorProject.update({ where: { id: cleanSource.id }, data: { activeExportJobId: cleanJob.id } });
    const cleanFollowUp = await createEditorFollowUp(payer.id, cleanSource.id);
    assert.ok(!cleanFollowUp?.fallbacks.some((message) => message.includes("แนวภาพ")), "unchanged reusable look has no omission notice");
    const pack = activeStylePacks()[0];
    const packPin = createCatalogTreatmentPin(pack.treatmentPresetId, "creator");
    const packLook = { schemaVersion: 2, visualFormatId: pack.visualFormatId, recipeVersion: recipeFor(pack.visualFormatId), treatment: treatmentPresetThaiLabel(packPin), treatmentPin: packPin, brandVisualLanguage: null, stylePack: { ...stylePackSnapshotOf(pack), stockMood: { ...pack.stockMood, direction: "/uploads/synthetic-stock-query.mp4" } } };
    const packSource = await prisma.editorProject.create({ data: { userId: payer.id, status: "exported", projectLookJson: JSON.stringify(packLook) } });
    const packJob = await prisma.videoJob.create({ data: { userId: payer.id, projectId: packSource.id, type: "export", status: "done", inputJson: "{}" } });
    await prisma.editorProject.update({ where: { id: packSource.id }, data: { activeExportJobId: packJob.id } });
    const packFollowUp = await createEditorFollowUp(payer.id, packSource.id);
    const savedPackLook = JSON.parse((await prisma.editorProject.findUniqueOrThrow({ where: { id: packFollowUp!.projectId } })).projectLookJson!);
    assert.deepEqual(savedPackLook.stylePack, stylePackSnapshotOf(pack), "current catalog pack replaces source stock text");
    assert.ok(!JSON.stringify(savedPackLook).includes("/uploads/"));
    assert.ok(packFollowUp?.fallbacks.some((message) => message.includes("ถูกปรับ")), "replaced pack text has a Thai notice");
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
