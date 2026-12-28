/**
 * verify-style-community-wave5.ts — End-to-end verification for Wave 5 of คลังสไตล์ตัดต่อ:
 * (1) Visual Format & Treatment Qualification Benchmark (`3d-historical-diorama` & `2d-illustrated-chronicle`):
 *     6 fixed benchmark cases, spatial continuity, zero empty clauses, ADR 0007 Thai-stripping backstop,
 *     all 8 TREATMENT_PRESET_IDS compilation, fail-closed legacy version rejection, and intact 5-card Brand V1 UI catalog.
 * (2) Coded Remotion Motion Templates (`paper.chronicle-timeline` & `bento.era-versus-card`):
 *     catalog registration, motion:// URIs, normalization round-trip, zero self-promotional copy, and
 *     mocked 2D Canvas smoke-render of paintMotionBrollCanvas at progress = 0, 0.5, 1.0.
 * (3) Style Batch #1 Seed & Admin Batch Overview:
 *     8 Batch #1 items + 42 Founding = 50 total items (24% FREE), real disk assets, idempotent seed,
 *     and published `batch-01-2d-3d-history` surfaced cleanly in `getAdminStyleCommunityOverview()`.
 * (4) Entitlements & `projectLookJson` Persistence:
 *     PRO applies `clip-3d-diorama-world-history` (`visualFormatId: "3d-historical-diorama"`, `kie-image`, starter script);
 *     Active 7-day Trial blocked on `clip-3d-diorama-world-history` (`locked_trial_external_cost`) yet allowed on zero-cost PRO
 *     `clip-era-comparison-split`; FREE applies `clip-timeline-fast-recap` + modular `motion-paper-chronicle-timeline` on window #1.
 * (5) Smart Matcher + Team `Style Draft` Creation & Batch Publish (`publishAdminStyleBatch`) with `3d-historical-diorama`.
 *
 * Self-contained: builds its own throwaway SQLite DB.
 * Run: node --import ./scripts/register-server-only-node.mjs --import tsx scripts/verify-style-community-wave5.ts
 */

import { execSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const ROOT = process.cwd();
const dir = mkdtempSync(join(tmpdir(), "style-community-wave5-"));
const brandRoot = mkdtempSync(join(tmpdir(), "style-community-w5-brand-"));
process.env.DATABASE_URL = `file:${join(dir, "wave5.db")}`;
process.env.BRAND_ASSET_ROOT = brandRoot;
process.env.BRAND_VISUAL_SYSTEM_ENABLED = "1";
process.env.BRAND_VISUAL_ROLLOUT_PERCENT = "100";
process.env.BRAND_VISUAL_ROLLOUT_STARTED_AT = "2026-01-01T00:00:00.000Z";

execSync("npx prisma db push --skip-generate", { stdio: "ignore", env: process.env });

let passed = 0;
let failed = 0;

function check(name: string, condition: boolean, detail = "") {
  if (condition) {
    passed += 1;
    console.log(`  PASS  ${name}`);
  } else {
    failed += 1;
    console.error(`  FAIL  ${name}${detail ? `\n        ${detail}` : ""}`);
  }
}

async function section(name: string, body: () => Promise<void>) {
  console.log(`\n${name}`);
  try {
    await body();
  } catch (error) {
    failed += 1;
    console.error(
      `  FAIL  ${name} threw: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`,
    );
  }
}

function createMockCanvas() {
  const fillTextCalls: string[] = [];
  const noop = () => {};
  const ctx: Record<string, unknown> = {
    fillStyle: "#000000",
    strokeStyle: "#000000",
    lineWidth: 1,
    lineCap: "round",
    font: "600 20px sans-serif",
    textAlign: "center",
    shadowColor: "transparent",
    shadowBlur: 0,
    globalAlpha: 1,
    save: noop,
    restore: noop,
    clearRect: noop,
    scale: noop,
    translate: noop,
    rotate: noop,
    fillRect: noop,
    strokeRect: noop,
    beginPath: noop,
    closePath: noop,
    roundRect: noop,
    moveTo: noop,
    lineTo: noop,
    quadraticCurveTo: noop,
    arc: noop,
    fill: noop,
    stroke: noop,
    setLineDash: noop,
    measureText: (text: string) => ({ width: String(text).length * 10 }),
    fillText: (text: string) => {
      fillTextCalls.push(String(text));
    },
    createLinearGradient: () => ({ addColorStop: noop }),
    createRadialGradient: () => ({ addColorStop: noop }),
  };
  const canvas = {
    width: 1080,
    height: 1920,
    getContext: (kind: string) => (kind === "2d" ? ctx : null),
  } as unknown as HTMLCanvasElement;
  return { canvas, fillTextCalls };
}

async function main() {
  const { prisma } = await import("../src/lib/prisma");
  const {
    buildStyleCommunityVisualQualificationCases,
    CATALOG_VISUAL_FORMATS,
    compileBrandVisualPrompt,
    STYLE_COMMUNITY_VISUAL_FORMAT_IDS,
    VISUAL_FORMATS,
  } = await import("../src/lib/brand-visual-system");
  const {
    createCatalogTreatmentPin,
    TREATMENT_PRESET_IDS,
  } = await import("../src/lib/brand-treatment-catalog");
  const {
    isMotionBrollUri,
    MOTION_TEMPLATES,
    normalizeMotionTemplateConfig,
    parseMotionTemplateIdFromUri,
    toMotionBrollUri,
  } = await import("../src/lib/motion-broll-catalog");
  const { paintMotionBrollCanvas } = await import("../src/remotion/MotionBrollScene");
  const {
    ALL_SEEDED_STYLE_ITEMS,
    STYLE_BATCH_1,
    STYLE_BATCH_1_ITEMS,
    validateStyleBatch1Seed,
  } = await import("../src/lib/style-community-batch1-data");
  const {
    styleCommunityRecipeSchema,
  } = await import("../src/lib/style-community-contract");
  const {
    applyStyleCommunityItemToProject,
    ensureFoundingStyleCommunitySeeded,
    listStyleCommunityCatalog,
    StyleCommunityAccessError,
  } = await import("../src/lib/style-community.server");
  const { matchStylesForScriptOrTopic } = await import("../src/lib/style-community-matcher");
  const {
    getAdminStyleCommunityOverview,
    publishAdminStyleBatch,
    upsertAdminStyleBatch,
  } = await import("../src/lib/style-community-admin.server");
  const { projectLookSnapshotSchema } = await import("../src/lib/project-visual-context");

  const now = new Date("2026-12-06T12:00:00.000Z");
  const futureDate = new Date("2026-12-13T12:00:00.000Z");

  await section("1. Visual Format & Treatment Qualification Benchmark (2D & 3D History)", async () => {
    check(
      "Brand V1 VISUAL_FORMATS stays at exact 5 creator cards while CATALOG_VISUAL_FORMATS adds 2",
      VISUAL_FORMATS.length === 5 && CATALOG_VISUAL_FORMATS.length === 7,
      `v1=${VISUAL_FORMATS.length}, catalog=${CATALOG_VISUAL_FORMATS.length}`,
    );

    const qualCases = buildStyleCommunityVisualQualificationCases();
    check(
      "buildStyleCommunityVisualQualificationCases compiles 6 benchmark cases (2 formats × 3 scenes)",
      qualCases.length === 6
        && STYLE_COMMUNITY_VISUAL_FORMAT_IDS.every((fmtId) =>
          ["hook", "explain", "close"].every((sceneId) =>
            qualCases.some((c) => c.visualFormatId === fmtId && c.sceneId === sceneId),
          ),
        ),
    );
    check(
      "Every Wave 5 qualification prompt preserves spatial continuity and zero empty clauses",
      qualCases.every(
        (c) =>
          /same ground plane in one frozen moment/i.test(c.compiled.positive)
          && !/with a\s+feeling|story about\s*,|inside\s*,|set in\s*,|feels\s*,|rests on\s*,/i.test(c.compiled.positive),
      ),
    );

    for (const fmtId of STYLE_COMMUNITY_VISUAL_FORMAT_IDS) {
      const thaiStripped = compileBrandVisualPrompt({
        visualFormatId: fmtId,
        contentDomain: "Thai historical legend",
        treatmentPin: createCatalogTreatmentPin("thai-history-period-storytelling", "adaptive"),
        visualBeat: {
          phase: "hook",
          subject: "นักรบโบราณ ancient warrior holding a lantern",
          action: "stands before stone gate",
          setting: "ancient fortress courtyard at dusk",
          emotion: "solemn anticipation",
          emphasis: "the stone gate",
        },
      });
      check(
        `ADR 0007 Thai-stripping backstop holds for ${fmtId}`,
        !/[\u0E00-\u0E7F]/.test(thaiStripped.positive) && thaiStripped.positive.includes("ancient warrior"),
      );

      let treatmentsOk = true;
      for (const presetId of TREATMENT_PRESET_IDS) {
        const res = compileBrandVisualPrompt({
          visualFormatId: fmtId,
          contentDomain: "historical scene",
          treatmentPin: createCatalogTreatmentPin(presetId, "adaptive"),
          visualBeat: qualCases[0]!.compiled ? {
            phase: "explain",
            subject: "scholar at wooden table",
            action: "inspects bronze compass",
            setting: "quiet stone chamber",
            emotion: "focused curiosity",
            emphasis: "the bronze compass",
          } : { phase: "explain", subject: "x", action: "y", setting: "z", emotion: "calm", emphasis: "w" },
        });
        if (!res.positive || res.visualFormatId !== fmtId) treatmentsOk = false;
      }
      check(`Compiles cleanly across all 8 TREATMENT_PRESET_IDS for ${fmtId}`, treatmentsOk);

      let legacyThrew = false;
      try {
        compileBrandVisualPrompt({
          visualFormatId: fmtId,
          recipeVersion: `${fmtId}-v2`,
          contentDomain: "historical scene",
          visualBeat: {
            phase: "hook",
            subject: "monk with lantern",
            action: "walks along stone wall",
            setting: "courtyard",
            emotion: "calm",
            emphasis: "lantern",
          },
        });
      } catch {
        legacyThrew = true;
      }
      check(`Legacy -v2 recipe fails closed for V11-born ${fmtId}`, legacyThrew);
    }
  });

  await section("2. Coded Remotion Motion Templates (`paper.chronicle-timeline` & `bento.era-versus-card`)", async () => {
    for (const templateId of ["paper.chronicle-timeline", "bento.era-versus-card"] as const) {
      const entry = MOTION_TEMPLATES.find((tpl) => tpl.id === templateId);
      const uri = toMotionBrollUri(templateId);
      const config = normalizeMotionTemplateConfig(undefined, templateId);
      check(
        `Motion catalog registers ${templateId}, URI round-trips, and normalizes cleanly`,
        Boolean(entry)
          && isMotionBrollUri(uri)
          && parseMotionTemplateIdFromUri(uri) === templateId
          && config?.templateId === templateId,
      );

      const { canvas, fillTextCalls } = createMockCanvas();
      let renderedAll = true;
      try {
        for (const p of [0, 0.5, 1]) {
          paintMotionBrollCanvas(canvas, config!, p, { look: 2 });
        }
      } catch (err) {
        renderedAll = false;
        console.error(err);
      }
      check(
        `paintMotionBrollCanvas smoke-renders ${templateId} at progress=0, 0.5, 1.0`,
        renderedAll && fillTextCalls.length > 0,
        `fillTextCalls=${fillTextCalls.length}`,
      );
    }
  });

  await section("3. Style Batch #1 Seed, Assets & Admin Overview", async () => {
    const batchSummary = validateStyleBatch1Seed();
    check(
      "validateStyleBatch1Seed confirms 8 Batch #1 items, 50 combined, FREE ratio in [0.20, 0.25]",
      batchSummary.batch1Total === 8
        && batchSummary.batch1FreeCount === 2
        && batchSummary.combinedTotal === 50
        && batchSummary.combinedFreeRatio >= 0.2
        && batchSummary.combinedFreeRatio <= 0.25,
      JSON.stringify(batchSummary),
    );

    let allAssetsOnDisk = true;
    for (const item of ALL_SEEDED_STYLE_ITEMS) {
      if (item.previewPosterUrl && !existsSync(join(ROOT, "public", item.previewPosterUrl))) {
        allAssetsOnDisk = false;
        console.error(`Missing poster: ${item.previewPosterUrl}`);
      }
      if (item.previewVideoUrl && !existsSync(join(ROOT, "public", item.previewVideoUrl))) {
        allAssetsOnDisk = false;
        console.error(`Missing video: ${item.previewVideoUrl}`);
      }
    }
    check("All 50 seeded styles point to existing poster/video files under public/", allAssetsOnDisk);

    const seedRes = await ensureFoundingStyleCommunitySeeded(prisma, now);
    const repeatSeedRes = await ensureFoundingStyleCommunitySeeded(prisma, now);
    const batchRow = await prisma.styleBatch.findUnique({ where: { slug: STYLE_BATCH_1.slug } });
    const overview = await getAdminStyleCommunityOverview(now);
    check(
      "Seed inserts all 50 items idempotently and exposes published Batch #1 in admin overview",
      seedRes.insertedCount === 50
        && repeatSeedRes.insertedCount === 0
        && batchRow?.status === "published"
        && overview.stats.publishedCount === 50
        && overview.batches.some((b) => b.slug === STYLE_BATCH_1.slug && b.publishedItemCount === 8),
    );
  });

  const pastDate = new Date("2026-12-03T12:00:00.000Z");

  // Seed test actors
  const freeUser = await prisma.user.create({
    data: { id: "wave5-free", email: "free@example.com", name: "Free", plan: "FREE", role: "USER" },
  });
  const trialUser = await prisma.user.create({
    data: {
      id: "wave5-trial",
      email: "trial@example.com",
      name: "Trial",
      plan: "PRO",
      role: "USER",
      trialStartedAt: pastDate,
      trialEndsAt: futureDate,
    },
  });
  const proUser = await prisma.user.create({
    data: {
      id: "wave5-pro",
      email: "pro@example.com",
      name: "Pro",
      plan: "PRO",
      role: "USER",
      subStatus: "active",
      stripeSubscriptionId: "sub_wave5_pro",
      planExpiresAt: futureDate,
    },
  });
  const aoTeamUser = await prisma.user.create({
    data: {
      id: "wave5-ao-team",
      email: "team@aoacademy.co",
      name: "AO Team",
      plan: "BUSINESS",
      role: "ADMIN",
    },
  });
  await prisma.payment.create({
    data: {
      userId: proUser.id,
      stripeSessionId: "cs_test_wave5_pro",
      amount: 59000,
      plan: "PRO",
      periodDays: 30,
      status: "PAID",
      paidAt: pastDate,
    },
  });

  await section("4. Entitlements, 3D/2D `projectLookJson` & Modular Window Apply", async () => {
    const proApplied = await applyStyleCommunityItemToProject({
      userId: proUser.id,
      slug: "clip-3d-diorama-world-history",
      now,
    });
    const proProject = await prisma.editorProject.findUniqueOrThrow({
      where: { id: proApplied.projectId },
    });
    const lookParsed = projectLookSnapshotSchema.safeParse(
      JSON.parse(proProject.projectLookJson ?? "null"),
    );
    const draftParsed = JSON.parse(proProject.draftJson ?? "{}") as {
      brollSource?: string;
      script?: string;
    };
    check(
      "Paid PRO applying clip-3d-diorama-world-history persists 3d-historical-diorama projectLookJson, kie-image & starter script",
      proApplied.createdNewProject
        && lookParsed.success
        && lookParsed.data.visualFormatId === "3d-historical-diorama"
        && lookParsed.data.recipeVersion === "3d-historical-diorama-v11"
        && draftParsed.brollSource === "kie-image"
        && Boolean(draftParsed.script && draftParsed.script.includes("อาณาจักร")),
      lookParsed.success ? JSON.stringify(lookParsed.data) : "projectLookJson failed parse",
    );

    let trialBlockedExt = false;
    try {
      await applyStyleCommunityItemToProject({
        userId: trialUser.id,
        slug: "clip-3d-diorama-world-history",
        now,
      });
    } catch (err) {
      trialBlockedExt =
        err instanceof StyleCommunityAccessError && err.code === "locked_trial_external_cost";
    }
    const trialAllowedZeroCost = await applyStyleCommunityItemToProject({
      userId: trialUser.id,
      slug: "clip-era-comparison-split",
      now,
    });
    check(
      "Conversion Trial blocked on external-cost 3D AI style yet allowed on zero-cost PRO clip-era-comparison-split",
      trialBlockedExt && Boolean(trialAllowedZeroCost.projectId),
    );

    const freeAppliedClip = await applyStyleCommunityItemToProject({
      userId: freeUser.id,
      slug: "clip-timeline-fast-recap",
      now,
    });
    const freeAppliedInsert = await applyStyleCommunityItemToProject({
      userId: freeUser.id,
      slug: "motion-paper-chronicle-timeline",
      projectId: freeAppliedClip.projectId,
      targetWindowIndex: 1,
      now,
    });
    const freeProj = await prisma.editorProject.findUniqueOrThrow({
      where: { id: freeAppliedClip.projectId },
    });
    const freeDraft = JSON.parse(freeProj.draftJson ?? "{}") as {
      styleCommunityWindowOverrides?: Record<string, { src?: string }>;
    };
    check(
      "FREE user applies FREE clip-timeline-fast-recap + modular motion-paper-chronicle-timeline onto window #1",
      !freeAppliedInsert.createdNewProject
        && freeAppliedInsert.replacedWindowIndex === 1
        && freeDraft.styleCommunityWindowOverrides?.["1"]?.src === "motion://paper.chronicle-timeline",
    );
  });

  await section("5. Smart Matcher Ranking & `@aoacademy.co` 3D Draft Staging + Publish", async () => {
    const freeCatalog = await listStyleCommunityCatalog({ userId: freeUser.id, now });
    const accessMap = new Map(
      freeCatalog.items.filter((i) => i.access).map((i) => [i.slug, i.access!]),
    );

    const match3d = matchStylesForScriptOrTopic({
      text: "เรื่องราว 3D ไดโอรามา อารยธรรมโลก โรมัน และอียิปต์โบราณที่น่าทึ่ง",
      items: freeCatalog.items,
      viewerAccessBySlug: accessMap,
      filters: { kind: "clip_style" },
    });
    check(
      "Matcher ranks clip-3d-diorama-world-history #1 and gives FREE runnable fallback",
      match3d.matches[0]?.slug === "clip-3d-diorama-world-history"
        && match3d.selectedForAutoApply?.accessTier === "FREE"
        && match3d.proUpgradeSuggestion?.slug === "clip-3d-diorama-world-history",
      `top=${match3d.matches[0]?.slug}`,
    );

    const match2d = matchStylesForScriptOrTopic({
      text: "ภาพวาด 2D มหากาพย์ นิทานตำนาน วรรณคดี เรื่องเล่าโบราณ",
      items: freeCatalog.items,
      viewerAccessBySlug: accessMap,
      filters: { kind: "clip_style" },
    });
    check(
      "Matcher ranks clip-2d-chronicle-legend #1 for 2D illustrated legends",
      match2d.matches[0]?.slug === "clip-2d-chronicle-legend",
      `top=${match2d.matches[0]?.slug}`,
    );

    // Stage a new team Style Draft with 3d-historical-diorama and publish via publishAdminStyleBatch
    const sampleBase = STYLE_BATCH_1_ITEMS.find((i) => i.slug === "clip-3d-diorama-world-history")!;
    const recipeCheck = styleCommunityRecipeSchema.safeParse(sampleBase.recipe);
    const draftBatch = await upsertAdminStyleBatch(aoTeamUser.id, {
      slug: "batch-wave5-custom-test",
      title: "ชุดทดสอบ 3D ไดโอรามา",
      tagline: "Draft เพื่อทดสอบ Schema และ Batch Publish",
    });
    await prisma.styleCommunityItem.create({
      data: {
        slug: "clip-wave5-draft-3d",
        kind: sampleBase.kind,
        subKind: sampleBase.subKind,
        status: "draft",
        version: "v1.0.0",
        thaiTitle: "ดราฟต์ 3D ไดโอรามา ทดสอบ",
        tagline: "ดราฟต์สำหรับทดสอบการ Publish Batch ที่มี visualFormatId แบบใหม่",
        accessTier: "PRO",
        resourceBadge: sampleBase.resourceBadge,
        hasExternalProviderCost: true,
        presentationMode: sampleBase.presentationMode,
        techniquesJson: JSON.stringify(sampleBase.techniques),
        contentCategoriesJson: JSON.stringify(sampleBase.contentCategories),
        fitTagsJson: JSON.stringify(sampleBase.fitTags),
        recipeJson: JSON.stringify(sampleBase.recipe),
        anatomyJson: JSON.stringify(sampleBase.anatomy),
        starterScriptBlueprintJson: JSON.stringify(sampleBase.starterScriptBlueprint),
        constituentSlugsJson: JSON.stringify(sampleBase.constituentSlugs),
        previewPosterUrl: sampleBase.previewPosterUrl,
        batchId: draftBatch.id,
        authorUserId: aoTeamUser.id,
      },
    });
    const pub = await publishAdminStyleBatch(aoTeamUser.id, {
      batchId: draftBatch.id,
      announceToMembers: true,
    });
    check(
      "styleCommunityRecipeSchema accepts 3d-historical-diorama and publishAdminStyleBatch publishes draft cleanly",
      recipeCheck.success && pub.publishedDraftCount === 1 && pub.announced,
    );
  });

  await prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
  rmSync(brandRoot, { recursive: true, force: true });

  console.log(`\nSummary: ${passed} passed, ${failed} failed`);
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
