import assert from "node:assert/strict";
import { execSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "first-clip-path-"));
process.env.DATABASE_URL = `file:${join(dir, "test.db")}`;
execSync("npx prisma db push --skip-generate", { stdio: "ignore", env: process.env });

async function main() {
  const jobsRoute = readFileSync("src/app/api/videos/jobs/route.ts", "utf8");
  assert.match(jobsRoute, /ensureFirstClipProjectSpine/, "job create pins First-Clip Brand Profile Revision");
  assert.match(jobsRoute, /resolveFirstClipPath/, "job create consults First-Clip Path");
  assert.match(
    jobsRoute,
    /requiresFirstClipScript\(firstClip\) && uploadMode/,
    "only the Conversion Trial First-Clip Path rejects upload/cutaway",
  );
  assert.match(jobsRoute, /onFirstClipPath && projectId && !uploadMode/, "First-Clip Path snapshots awaiting Content Preflight");
  const sidebar = readFileSync("src/components/layout/sidebar.tsx", "utf8");
  assert.doesNotMatch(
    sidebar,
    /item\.href !== "\/hero-script" \|\| \(!firstClipPath/,
    "First-Clip Path must not hide the paid Hero Script entrypoint",
  );
  assert.doesNotMatch(
    sidebar,
    /item\.href !== "\/brands" \|\| !firstClipPath/,
    "First-Clip Path must not hide the Brand Library (/brands) entrypoint",
  );
  assert.match(sidebar, /ทดลอง PRO/, "Conversion Trial has an honest plan label");
  assert.match(
    sidebar,
    /data\.effectivePlan \?\? data\.plan/,
    "Sidebar plan label uses entitlement-backed effectivePlan",
  );
  const dashboard = readFileSync("src/components/dashboard/classic-dashboard.tsx", "utf8");
  assert.match(dashboard, /ทดลอง PRO/, "Dashboard does not present Conversion Trial as a paid Pro Plan");
  const userStatsRoute = readFileSync("src/app/api/user/stats/route.ts", "utf8");
  assert.match(userStatsRoute, /resolvePaidEquivalentEntitlement/, "Dashboard stats resolve durable paid evidence");
  assert.match(userStatsRoute, /classifyEntitlement/, "Dashboard stats downgrade expired Trial labels");
  assert.doesNotMatch(userStatsRoute, /const plan = user\?\.plan/, "Dashboard stats do not trust the raw plan label");
  const supportModal = readFileSync("src/components/ui/support-modal.tsx", "utf8");
  assert.match(supportModal, /ทดลอง PRO/, "Support context distinguishes Conversion Trial from paid Pro");
  assert.match(
    supportModal,
    /d\?\.effectivePlan \?\? d\?\.plan/,
    "Support context uses entitlement-backed effectivePlan",
  );
  const heroLayout = readFileSync("src/app/(dashboard)/hero-script/layout.tsx", "utf8");
  assert.doesNotMatch(
    heroLayout,
    /resolveFirstClipPath|firstClip\.onPath/,
    "First-Clip Path must not redirect an entitled Hero Script visitor",
  );
  const brandsLayout = readFileSync("src/app/(dashboard)/brands/layout.tsx", "utf8");
  // ADR 0059: the Brand Library is open to every plan, a creator still on the
  // First-Clip Path included — it must not bounce them back to the editor.
  assert.doesNotMatch(
    brandsLayout,
    /resolveFirstClipPath|firstClip\.onPath/,
    "First-Clip Path must not redirect a Brand Library visitor",
  );
  const editor = readFileSync("src/app/(dashboard)/video-editor/_v2/EditorV2Shell.tsx", "utf8");
  assert.match(editor, /firstClipPath=\{firstClipPath\}/, "editor passes First-Clip Path into the script rail");
  assert.match(editor, /requiresFirstClipScript/, "editor shares the server's first-clip upload policy");
  assert.match(editor, /firstClipScriptOnly=\{firstClipScriptOnly\}/, "editor passes script-only policy into setup");
  assert.match(editor, /คลิปแรก: วางสคริปต์แล้วกดสร้าง/, "editor shows the First-Clip Path banner");
  const orchestrator = readFileSync("src/lib/mcp/orchestrator.ts", "utf8");
  assert.match(orchestrator, /awaiting-content-preflight/, "worker runs Content Preflight from the awaiting snapshot");
  assert.match(orchestrator, /first_clip_preflight_fail_open/, "first-clip Content Preflight is fail-open");

  const { prisma } = await import("../src/lib/prisma");
  const {
    resolveFirstClipPath,
    ensureFirstClipBrandRevision,
    ensureFirstClipProjectSpine,
    ensureFirstClipContentPreflight,
  } = await import("../src/lib/first-clip-path.server");
  const { createEditorProject } = await import("../src/lib/editor-projects");
  const now = new Date();
  const future = new Date(now.getTime() + 30 * 86_400_000);

  const grantor = await prisma.user.create({
    data: { id: "grantor", name: "Grantor", email: "grantor@example.invalid", role: "USER", plan: "PRO" },
  });
  const user = await prisma.user.create({
    data: { id: "clip-user", name: "Clip", email: "clip@example.invalid", role: "USER", plan: "PRO" },
  });
  await prisma.administratorGrant.create({
    data: {
      userId: user.id,
      plan: "PRO",
      reason: "first-clip-path verify",
      startsAt: now,
      expiresAt: future,
      grantedById: grantor.id,
    },
  });

  const before = await resolveFirstClipPath({ id: user.id, email: user.email, role: user.role });
  assert.equal(before.onPath, true, "paid-equivalent with no video is on the path");

  const starter = await ensureFirstClipBrandRevision(user.id);
  assert.equal(starter.created, true);
  assert.equal(starter.profile.name, "คลิปแรก");
  assert.ok(starter.revision.id);

  const again = await ensureFirstClipBrandRevision(user.id);
  assert.equal(again.created, false, "existing profile is reused");
  assert.equal(again.profile.id, starter.profile.id);

  const project = await createEditorProject(user.id, { title: "First clip" });
  const pin = await ensureFirstClipProjectSpine({ userId: user.id, projectId: project.id });
  const pinned = await prisma.editorProject.findUniqueOrThrow({ where: { id: project.id } });
  assert.equal(pinned.brandProfileRevisionId, pin.revisionId);

  // One tab, first clip. The page saves its draft, orders the clip (which pins the brand by itself),
  // and later saves again. The person changed nothing anywhere else, so nothing may ask them to
  // choose between two versions, and what they chose must still be there.
  const { patchEditorProjectForUser } = await import("../src/lib/editor-project-patch");
  const { pinProjectBrandRevision } = await import("../src/lib/brand-profile-library.server");
  const save = async (projectId: string, draft: Record<string, unknown>, expected: number) => {
    const response = await patchEditorProjectForUser(user.id, projectId, {
      draft, draftRevision: expected + 1, expectedDraftRevision: expected,
    });
    return { status: response.status, body: await response.json() };
  };
  const pageDraft = {
    script: "first clip", voiceEngine: "gemini", geminiVoiceName: "Kore", ttsSpeed: 1.1, pacing: "fast",
    brollTransition: "fade", punchZoom: true,
  };
  const open = await createEditorProject(user.id, { title: "One tab" });
  assert.equal(open.draftRevision, 0);
  assert.equal((await save(open.id, pageDraft, 0)).status, 200, "the page saves its draft");
  const ordered = await ensureFirstClipProjectSpine({ userId: user.id, projectId: open.id });
  const afterOrder = await prisma.editorProject.findUniqueOrThrow({ where: { id: open.id } });
  const nextSave = await save(open.id, { ...pageDraft, headlineHook: { enabled: true, text: "hook" } }, 1);
  assert.equal(nextSave.status, 200,
    `ordering the first clip made a second version of the project: ${nextSave.body.error}, server at ${nextSave.body.project?.draftRevision}`);
  assert.deepEqual(JSON.parse(afterOrder.draftJson!), pageDraft, "ordering the clip changes no choice of the person");
  assert.equal(afterOrder.brandProfileRevisionId, ordered.revisionId, "the brand is still pinned");
  assert.ok(afterOrder.projectLookUpdatedAt, "with the look fields of a pin");

  // A real second version is still asked about: another tab, and a brand the creator picks.
  assert.equal((await save(open.id, { ...pageDraft, script: "tab two" }, 2)).status, 200);
  const otherTab = await save(open.id, { ...pageDraft, script: "tab one" }, 2);
  assert.equal(otherTab.status, 409, "a save over another tab's version is refused");
  assert.equal(otherTab.body.project.draft.script, "tab two");
  await pinProjectBrandRevision({
    userId: user.id, projectId: open.id, profileId: starter.profile.id, revisionId: starter.revision.id, admission: null,
  });
  const picked = await prisma.editorProject.findUniqueOrThrow({ where: { id: open.id } });
  assert.equal(picked.draftRevision, 4, "picking a brand is a new version of the project");
  assert.equal(JSON.parse(picked.draftJson!).pacing, "normal", "and brings that brand's defaults");
  assert.equal((await save(open.id, pageDraft, 3)).status, 409, "a page that did not hear of it is refused");

  const script = "วางสคริปต์คลิปแรกตรงนี้\nแล้วกดสร้างได้เลย";
  const preflight = await ensureFirstClipContentPreflight({
    userId: user.id,
    projectId: project.id,
    script,
    analyzer: {
      async analyze(input) {
        return {
          contentDomain: "short form creator clip",
          dominantNarrativeMode: "direct spoken explanation",
          suggestedVisualFormatId: "clear-infographic" as const,
          rankedTreatmentPresetIds: [
            "expert-clarity",
            "practical-documentary",
            "modern-business-technology",
          ] as const,
          treatmentRecommendationRationale: "The source is a practical first-clip explanation.",
          formatRecommendation: null,
          storyEntities: [],
          beats: input.windows.map((window, index) => ({
            beatKey: `window-${index}`,
            sourceExcerpt: window.text.slice(0, 200) || "first clip",
            subject: "a creator and a simple visual",
            action: "explains one idea",
            setting: "a clean desk",
            emotion: "clear focus",
            emphasis: "the first clip",
            hardSceneFacts: {
              entityTypes: ["creator"],
              ages: [],
              genders: [],
              actions: ["explains one idea"],
              locationTypes: ["desk"],
              timeOfDay: null,
              historicalPeriod: null,
              count: 1,
              essentialObjects: [],
            },
            entityRefs: [],
            sceneIntensity: "clear",
            safetyBoundary: "none" as const,
          })),
        };
      },
    },
  });
  assert.equal(preflight.skipped, false, "Content Preflight actually ran");
  assert.ok(preflight.preflightId);
  const storedPreflight = await prisma.contentPreflight.findUniqueOrThrow({
    where: { id: preflight.preflightId! },
  });
  assert.equal(storedPreflight.projectId, project.id);

  await prisma.video.create({
    data: {
      userId: user.id,
      avatarModel: "none",
      voiceModel: "gemini",
      sceneCount: 1,
      status: "COMPLETED",
      videoUrl: "/renders/first.mp4",
    },
  });
  const after = await resolveFirstClipPath({ id: user.id, email: user.email, role: user.role });
  assert.equal(after.onPath, false);
  assert.equal(after.reason, "has_completed_video");

  await prisma.$disconnect();
  console.log("verify-first-clip-path-server: PASS");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
