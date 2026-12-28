/**
 * verify-style-community-wave1.ts — End-to-end verification for Wave 1 of คลังสไตล์ตัดต่อ:
 * (1) Founding seed integrity (42 items, 19 clip_style + 23 motion_insert, 20-25% FREE,
 *     all FREE zero external cost, public asset paths exist, idempotency preserves DB edits).
 * (2) Privacy & Draft boundary (internalRefUrl / internalRefNotes never leak publicly;
 *     draft items hidden from anon/FREE/Trial/PRO and evil-aoacademy.co, visible to
 *     verified @aoacademy.co team & owner).
 * (3) Full ADR 0068 entitlement matrix across Anonymous, Suspended, FREE, active 7-day
 *     Conversion Trial (zero-external-cost PRO allowed, AI-image/HeyGen PRO locked),
 *     expired Trial, Paid PRO, Paid BUSINESS, and AdministratorGrant.
 * (4) FREE user applying FREE clip_style creates an EditorProject (`admitsFreeUserToEditor`)
 *     while `brandVisualPinAdmittedCohort` stays null (ADR 0059 non-bypass).
 * (5) ADR 0069 BrandProfile + BrandPreference inheritance + immutable StyleSnapshot isolation.
 * (6) Modular motion_insert applied onto an existing EditorProject updates only the targeted
 *     window/layer without overwriting script or whole-clip appliedStyleSnapshotJson.
 * (7) Deterministic Smart Matcher (`matchStylesForScriptOrTopic`) + FREE runnable fallback
 *     with PRO upgrade recommendation + usageCount external-only increment.
 *
 * Self-contained: builds its own throwaway SQLite DB.
 * Run: node --conditions=react-server --import tsx scripts/verify-style-community-wave1.ts
 */

import assert from "node:assert/strict";
import { execSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const ROOT = process.cwd();
const dir = mkdtempSync(join(tmpdir(), "style-community-wave1-"));
const brandRoot = mkdtempSync(join(tmpdir(), "style-community-brand-"));
process.env.DATABASE_URL = `file:${join(dir, "test.db")}`;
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
      `  FAIL  ${name} threw: ${error instanceof Error ? error.stack ?? error.message : String(error)}`,
    );
  }
}

async function main() {
  const { prisma } = await import("../src/lib/prisma");
  const { validateFoundingStyleSeed, FOUNDING_STYLE_ITEMS, FOUNDING_STYLE_BATCH } =
    await import("../src/lib/style-community-seed-data");
  const {
    parseAppliedStyleSnapshot,
    resolveAppliedClipStyleProjectDefaults,
  } = await import("../src/lib/style-community-contract");
  const {
    evaluateStyleCommunityItemAccess,
    isStyleCommunityTeamMember,
  } = await import("../src/lib/style-community-access");
  const { resolveStyleCommunityViewerContext } = await import(
    "../src/lib/style-community-access.server"
  );
  const { matchStylesForScriptOrTopic } = await import("../src/lib/style-community-matcher");
  const {
    StyleCommunityAccessError,
    applyStyleCommunityItemToProject,
    ensureFoundingStyleCommunitySeeded,
    getStyleCommunityDetail,
    incrementStyleCommunityUsage,
    listStyleCommunityCatalog,
    resetStyleCommunitySeedMemoForTests,
  } = await import("../src/lib/style-community.server");
  const { seedFoundingStyleCommunity } = await import("../src/lib/style-community-seed");
  const { brandVisualPinAdmissionFields } = await import(
    "../src/lib/brand-visual-pin-admission"
  );

  const now = new Date("2026-12-06T12:00:00.000Z");
  const futureDate = new Date("2027-01-06T12:00:00.000Z");
  const pastDate = new Date("2026-11-01T12:00:00.000Z");

  // Create test users spanning the full entitlement matrix
  const users = {
    free: await prisma.user.create({
      data: {
        id: "user-free",
        email: "free@example.com",
        name: "Free Creator",
        plan: "FREE",
        role: "USER",
        ttsProvider: "gemini",
        geminiVoiceName: "Aoede",
      },
    }),
    suspended: await prisma.user.create({
      data: {
        id: "user-suspended",
        email: "suspended@example.com",
        name: "Suspended User",
        plan: "PRO",
        role: "USER",
        suspended: true,
      },
    }),
    activeTrial: await prisma.user.create({
      data: {
        id: "user-trial-active",
        email: "trial@example.com",
        name: "Trial Creator",
        plan: "PRO",
        role: "USER",
        trialStartedAt: pastDate,
        trialEndsAt: futureDate,
      },
    }),
    expiredTrial: await prisma.user.create({
      data: {
        id: "user-trial-expired",
        email: "expired@example.com",
        name: "Expired Trial",
        plan: "FREE",
        role: "USER",
        trialStartedAt: new Date("2026-10-01T00:00:00.000Z"),
        trialEndsAt: pastDate,
        trialEndedAt: pastDate,
      },
    }),
    paidPro: await prisma.user.create({
      data: {
        id: "user-paid-pro",
        email: "pro@example.com",
        name: "Paid Pro",
        plan: "PRO",
        role: "USER",
        stripeSubscriptionId: "sub_pro_live",
        subStatus: "active",
        planExpiresAt: futureDate,
        ttsProvider: "gemini",
        geminiVoiceName: "Aoede",
      },
    }),
    paidBusiness: await prisma.user.create({
      data: {
        id: "user-paid-biz",
        email: "biz@example.com",
        name: "Paid Business",
        plan: "BUSINESS",
        role: "USER",
        stripeSubscriptionId: "sub_biz_live",
        subStatus: "active",
        planExpiresAt: futureDate,
      },
    }),
    adminGrantUser: await prisma.user.create({
      data: {
        id: "user-admin-grant",
        email: "granted@example.com",
        name: "Granted Creator",
        plan: "PRO",
        role: "USER",
      },
    }),
    aoTeam: await prisma.user.create({
      data: {
        id: "user-ao-team",
        email: "editor@aoacademy.co",
        name: "AO Team Editor",
        plan: "FREE",
        role: "USER",
      },
    }),
    owner: await prisma.user.create({
      data: {
        id: "user-owner",
        email: "duckyhero@gmail.com",
        name: "Mew Owner",
        plan: "FREE",
        role: "USER",
      },
    }),
    lookalikeEvil: await prisma.user.create({
      data: {
        id: "user-lookalike",
        email: "attacker@evil-aoacademy.co",
        name: "Lookalike",
        plan: "FREE",
        role: "USER",
      },
    }),
  };

  await prisma.payment.create({
    data: {
      userId: users.paidPro.id,
      stripeSessionId: "cs_test_pro_live",
      amount: 59000,
      plan: "PRO",
      periodDays: 30,
      status: "PAID",
      paidAt: pastDate,
    },
  });
  await prisma.payment.create({
    data: {
      userId: users.paidBusiness.id,
      stripeSessionId: "cs_test_biz_live",
      amount: 149000,
      plan: "BUSINESS",
      periodDays: 30,
      status: "PAID",
      paidAt: pastDate,
    },
  });
  await prisma.administratorGrant.create({
    data: {
      userId: users.adminGrantUser.id,
      grantedById: users.owner.id,
      plan: "PRO",
      reason: "Wave 1 verification grant",
      startsAt: pastDate,
      expiresAt: futureDate,
      permanent: false,
    },
  });

  await section("1. Founding seed integrity & non-destructive idempotency", async () => {
    const summary = validateFoundingStyleSeed();
    check("Founding seed total is 42 items", summary.total === 42, `got ${summary.total}`);
    check("Founding seed has 19 clip_style", summary.clipStyles === 19, `got ${summary.clipStyles}`);
    check("Founding seed has 23 motion_insert", summary.motionInserts === 23, `got ${summary.motionInserts}`);
    check(
      "FREE ratio is in [0.20, 0.25]",
      summary.freeRatio >= 0.2 && summary.freeRatio <= 0.25,
      `got ${summary.freeRatio.toFixed(4)}`,
    );
    check(
      "Every FREE item has hasExternalProviderCost === false",
      FOUNDING_STYLE_ITEMS.every((item) => item.accessTier !== "FREE" || !item.hasExternalProviderCost),
    );
    for (const item of FOUNDING_STYLE_ITEMS) {
      if (item.previewPosterUrl) {
        check(
          `Poster file exists on disk (${item.slug})`,
          existsSync(join(ROOT, "public", item.previewPosterUrl)),
          item.previewPosterUrl,
        );
      }
      if (item.previewVideoUrl) {
        check(
          `Preview mp4 exists on disk (${item.slug})`,
          existsSync(join(ROOT, "public", item.previewVideoUrl)),
          item.previewVideoUrl,
        );
      }
    }

    const firstSeed = await ensureFoundingStyleCommunitySeeded(prisma, now);
    check("First seed inserts Founding (42) + Batch #1 (8) = 50 rows", firstSeed.insertedCount === 50);

    const dbCount = await prisma.styleCommunityItem.count();
    check("DB holds 50 StyleCommunityItem rows", dbCount === 50, `got ${dbCount}`);

    // Simulate admin edit on live DB, then verify re-seeding preserves edits
    await prisma.styleCommunityItem.update({
      where: { slug: "clip-thai-history" },
      data: { accessTier: "FREE", featured: false },
    });
    resetStyleCommunitySeedMemoForTests();
    const secondSeed = await seedFoundingStyleCommunity(prisma, now);
    check("Second seed inserts 0 rows", secondSeed.insertedCount === 0);

    const edited = await prisma.styleCommunityItem.findUnique({
      where: { slug: "clip-thai-history" },
      select: { accessTier: true, featured: true },
    });
    check(
      "Re-seed preserves admin edits (accessTier & featured)",
      edited?.accessTier === "FREE" && edited?.featured === false,
    );
    // Restore for subsequent tests
    await prisma.styleCommunityItem.update({
      where: { slug: "clip-thai-history" },
      data: { accessTier: "PRO", featured: true },
    });
  });

  await section("2. Privacy stripping & draft team boundary", async () => {
    const batch = await prisma.styleBatch.findUnique({
      where: { slug: FOUNDING_STYLE_BATCH.slug },
      select: { id: true },
    });
    assert(batch);

    await prisma.styleCommunityItem.update({
      where: { slug: "clip-news-fast" },
      data: {
        internalRefUrl: "https://drive.google.com/internal-secret-ref-1",
        internalRefNotes: "Secret internal deconstruction notes",
      },
    });

    await prisma.styleCommunityItem.create({
      data: {
        slug: "clip-draft-3d-history",
        kind: "clip_style",
        subKind: "faceless",
        status: "draft",
        version: "v1.0.0",
        thaiTitle: "ประวัติศาสตร์ 3D Diorama (Draft)",
        tagline: "ร่างรอตรวจสำหรับ Batch #1",
        accessTier: "PRO",
        resourceBadge: "uses_ai_image_credits",
        hasExternalProviderCost: true,
        presentationMode: "faceless",
        techniquesJson: JSON.stringify(["ai_2d_3d"]),
        contentCategoriesJson: JSON.stringify(["history_story"]),
        fitTagsJson: JSON.stringify({
          topics: ["ประวัติศาสตร์", "3D"],
          narrativeStructures: ["chronological_story"],
          moods: ["อลังการ"],
          recommendedDurationSec: [45, 90],
          hasNumbersOrStats: false,
        }),
        recipeJson: JSON.stringify(
          FOUNDING_STYLE_ITEMS.find((i) => i.slug === "clip-thai-history")!.recipe,
        ),
        anatomyJson: JSON.stringify([
          { atSec: 0, label: "3D เปิดฉาก", whyItWorks: "ทดสอบร่าง" },
        ]),
        starterScriptBlueprintJson: null,
        constituentSlugsJson: "[]",
        internalRefUrl: "https://drive.google.com/draft-secret",
        internalRefNotes: "Draft ref note",
        featured: false,
        sortOrder: 999,
        batchId: batch.id,
      },
    });

    check("Verified @aoacademy.co is team", isStyleCommunityTeamMember(users.aoTeam));
    check("Owner duckyhero@gmail.com is team", isStyleCommunityTeamMember(users.owner));
    check(
      "Lookalike attacker@evil-aoacademy.co is NOT team",
      !isStyleCommunityTeamMember(users.lookalikeEvil),
    );

    for (const [label, userId] of [
      ["Anonymous", null],
      ["FREE", users.free.id],
      ["Active Trial", users.activeTrial.id],
      ["Paid PRO", users.paidPro.id],
      ["Lookalike domain", users.lookalikeEvil.id],
    ] as const) {
      const catalog = await listStyleCommunityCatalog({ userId, now });
      const rawJson = JSON.stringify(catalog.items);
      check(
        `${label}: internalRefUrl/Notes stripped in list`,
        !rawJson.includes("internal-secret-ref-1") && !rawJson.includes("Secret internal"),
      );
      check(
        `${label}: draft item hidden from list`,
        !catalog.items.some((i) => i.slug === "clip-draft-3d-history"),
      );
      const detailNews = await getStyleCommunityDetail({ slug: "clip-news-fast", userId, now });
      const detailJson = JSON.stringify(detailNews.item);
      check(
        `${label}: internalRefUrl/Notes & teamAuthoringMeta absent in detail`,
        detailNews.item !== null
          && !detailJson.includes("internal-secret-ref-1")
          && detailNews.item.teamAuthoringMeta === undefined,
      );
      const detailDraft = await getStyleCommunityDetail({
        slug: "clip-draft-3d-history",
        userId,
        now,
      });
      check(`${label}: draft item detail returns null`, detailDraft.item === null);
    }

    const teamList = await listStyleCommunityCatalog({
      userId: users.aoTeam.id,
      includeStatuses: ["draft", "published"],
      now,
    });
    check(
      "AO team sees draft when explicitly requested",
      teamList.items.some((i) => i.slug === "clip-draft-3d-history"),
    );
    const teamDetail = await getStyleCommunityDetail({
      slug: "clip-draft-3d-history",
      userId: users.aoTeam.id,
      now,
    });
    check(
      "AO team sees teamAuthoringMeta.internalRefUrl on detail",
      teamDetail.item?.teamAuthoringMeta?.internalRefUrl === "https://drive.google.com/draft-secret",
    );
  });

  await section("3. Full ADR 0068 entitlement matrix", async () => {
    const freeItem = { status: "published", accessTier: "FREE" as const, hasExternalProviderCost: false };
    const proZeroCost = { status: "published", accessTier: "PRO" as const, hasExternalProviderCost: false };
    const proAiCost = { status: "published", accessTier: "PRO" as const, hasExternalProviderCost: true };

    const [
      anonViewer,
      suspendedViewer,
      freeViewer,
      trialViewer,
      expiredTrialViewer,
      proViewer,
      bizViewer,
      grantViewer,
    ] = await Promise.all([
      resolveStyleCommunityViewerContext(null, now),
      resolveStyleCommunityViewerContext(users.suspended.id, now),
      resolveStyleCommunityViewerContext(users.free.id, now),
      resolveStyleCommunityViewerContext(users.activeTrial.id, now),
      resolveStyleCommunityViewerContext(users.expiredTrial.id, now),
      resolveStyleCommunityViewerContext(users.paidPro.id, now),
      resolveStyleCommunityViewerContext(users.paidBusiness.id, now),
      resolveStyleCommunityViewerContext(users.adminGrantUser.id, now),
    ]);

    check(
      "Anon can browse published FREE but apply returns login_required",
      evaluateStyleCommunityItemAccess({ item: freeItem, viewer: anonViewer }).canBrowse
        && evaluateStyleCommunityItemAccess({ item: freeItem, viewer: anonViewer }).reason === "login_required",
    );
    check(
      "Suspended user blocked with account_suspended",
      evaluateStyleCommunityItemAccess({ item: freeItem, viewer: suspendedViewer }).reason === "account_suspended",
    );

    const freeOnFree = evaluateStyleCommunityItemAccess({ item: freeItem, viewer: freeViewer });
    const freeOnProZero = evaluateStyleCommunityItemAccess({ item: proZeroCost, viewer: freeViewer });
    check(
      "FREE user can apply FREE style and admitsFreeUserToEditor=true",
      freeOnFree.canApply && freeOnFree.admitsFreeUserToEditor && freeOnFree.reason === "allowed_free",
    );
    check(
      "FREE user locked on PRO zero-cost style (locked_pro_preview)",
      !freeOnProZero.canApply && freeOnProZero.canBrowse && freeOnProZero.reason === "locked_pro_preview",
    );

    const trialOnProZero = evaluateStyleCommunityItemAccess({ item: proZeroCost, viewer: trialViewer });
    const trialOnProAi = evaluateStyleCommunityItemAccess({ item: proAiCost, viewer: trialViewer });
    check(
      "Active 7-day Trial allowed on zero-external-cost PRO style",
      trialOnProZero.canApply && trialOnProZero.reason === "allowed_trial_zero_external_cost",
    );
    check(
      "Active 7-day Trial locked on external-cost PRO style (locked_trial_external_cost)",
      !trialOnProAi.canApply && trialOnProAi.canBrowse && trialOnProAi.reason === "locked_trial_external_cost",
    );

    const expiredOnProZero = evaluateStyleCommunityItemAccess({
      item: proZeroCost,
      viewer: expiredTrialViewer,
    });
    check(
      "Expired Trial reverts to locked_pro_preview",
      !expiredOnProZero.canApply && expiredOnProZero.reason === "locked_pro_preview",
    );

    // The Create page's fixed examples (ADR 0072). Only an active trial gets something from the mark.
    const asExample = (item: typeof freeItem | typeof proAiCost, viewer: typeof trialViewer) =>
      evaluateStyleCommunityItemAccess({ item, viewer, exampleClip: true });
    const trialExample = asExample(proAiCost, trialViewer);
    check(
      "Active Trial may use an external-cost PRO style as an example clip (allowed_trial_example_clip)",
      trialExample.canApply && trialExample.canBrowse && trialExample.reason === "allowed_trial_example_clip"
        && !trialExample.admitsFreeUserToEditor,
      JSON.stringify(trialExample),
    );
    for (const mark of [undefined, false, "true", 1, {}]) {
      const decision = evaluateStyleCommunityItemAccess({ item: proAiCost, viewer: trialViewer, exampleClip: mark as never });
      check(
        `exampleClip ${JSON.stringify(mark) ?? "missing"} changes nothing for the Trial`,
        decision.reason === "locked_trial_external_cost" && !decision.canApply,
        JSON.stringify(decision),
      );
    }
    const unpublished = { ...proAiCost, status: "draft" };
    for (const [name, viewer] of [
      ["signed out", anonViewer],
      ["suspended", suspendedViewer],
      ["FREE", freeViewer],
      ["expired Trial", expiredTrialViewer],
      ["paid PRO", proViewer],
      ["paid BUSINESS", bizViewer],
      ["AdministratorGrant PRO", grantViewer],
      ["suspended Trial", trialViewer && { ...trialViewer, suspended: true }],
    ] as const) {
      check(
        `exampleClip changes nothing for ${name}`,
        [freeItem, proZeroCost, proAiCost, unpublished].every((item) =>
          JSON.stringify(asExample(item, viewer)) === JSON.stringify(evaluateStyleCommunityItemAccess({ item, viewer }))),
      );
    }
    check(
      "exampleClip changes nothing for a Trial on a FREE, a zero-cost PRO or an unpublished style",
      [freeItem, proZeroCost, unpublished].every((item) =>
        JSON.stringify(asExample(item, trialViewer)) === JSON.stringify(evaluateStyleCommunityItemAccess({ item, viewer: trialViewer })))
        && asExample(unpublished, trialViewer).reason === "item_unavailable",
    );

    for (const [name, v] of [
      ["Paid PRO", proViewer],
      ["Paid BUSINESS", bizViewer],
      ["AdministratorGrant PRO", grantViewer],
    ] as const) {
      check(
        `${name} allowed on zero-cost PRO and external-cost PRO`,
        evaluateStyleCommunityItemAccess({ item: proZeroCost, viewer: v }).canApply
          && evaluateStyleCommunityItemAccess({ item: proAiCost, viewer: v }).canApply,
      );
    }
  });

  await section("4. FREE user apply creates EditorProject without ADR 0059 AI-image admission bypass", async () => {
    let lockedErr: unknown = null;
    try {
      await applyStyleCommunityItemToProject({
        userId: users.free.id,
        slug: "clip-listicle-fast",
        now,
      });
    } catch (err) {
      lockedErr = err;
    }
    check(
      "FREE user rejected with StyleCommunityAccessError 403 on PRO clip style",
      lockedErr instanceof StyleCommunityAccessError
        && lockedErr.status === 403
        && lockedErr.code === "locked_pro_preview",
    );

    const appliedFree = await applyStyleCommunityItemToProject({
      userId: users.free.id,
      slug: "clip-finance-clear",
      now,
    });
    check("FREE user created EditorProject from FREE style", appliedFree.createdNewProject && appliedFree.starterScriptApplied);

    const projectRow = await prisma.editorProject.findUnique({
      where: { id: appliedFree.projectId },
    });
    check(
      "ADR 0059: brandVisualPinAdmittedCohort stays null for FREE user",
      projectRow?.brandVisualPinAdmittedCohort === null && projectRow?.brandVisualPinAdmittedAt === null,
    );
    check(
      "appliedStyleSnapshotJson persisted on project",
      parseAppliedStyleSnapshot(projectRow?.appliedStyleSnapshotJson)?.itemSlug === "clip-finance-clear",
    );
    // The Create page's fixed examples: `exampleClip` reaches the access decision, and only a trial gains.
    const applyExample = async (userId: string | null, exampleClip?: boolean) => {
      try {
        return (await applyStyleCommunityItemToProject({ userId, slug: "clip-comic-story", exampleClip, now })).itemSlug;
      } catch (error) {
        if (error instanceof StyleCommunityAccessError) return error.code;
        throw error;
      }
    };
    for (const [name, userId, exampleClip, expected] of [
      ["Trial, no mark", users.activeTrial.id, undefined, "locked_trial_external_cost"],
      ["Trial, example clip", users.activeTrial.id, true, "clip-comic-story"],
      ["FREE, example clip", users.free.id, true, "locked_pro_preview"],
      ["expired Trial, example clip", users.expiredTrial.id, true, "locked_pro_preview"],
      ["suspended, example clip", users.suspended.id, true, "account_suspended"],
      ["signed out, example clip", null, true, "login_required"],
    ] as const) {
      const answer = await applyExample(userId, exampleClip);
      check(`apply an external-cost PRO style: ${name} -> ${expected}`, answer === expected, answer);
    }
    // Ensure pin admission helper sanity also agrees
    check("brandVisualPinAdmissionFields(null) writes null", brandVisualPinAdmissionFields(null).brandVisualPinAdmittedCohort === null);
  });

  await section("5. ADR 0069 BrandProfile & BrandPreference inheritance + immutable snapshot", async () => {
    // Create BrandProfile + BrandPreference with a real file on BRAND_ASSET_ROOT
    const logoAssetId = "asset-pro-logo";
    mkdirSync(join(brandRoot, users.paidPro.id), { recursive: true });
    writeFileSync(join(brandRoot, users.paidPro.id, "logo.webp"), Buffer.from("RIFF0000WEBP"));
    await prisma.brandAsset.create({
      data: {
        id: logoAssetId,
        userId: users.paidPro.id,
        originalName: "channel-logo.webp",
        storageKey: `${users.paidPro.id}/logo.webp`,
        mimeType: "image/webp",
        sizeBytes: 12,
        width: 128,
        height: 128,
      },
    });
    await prisma.brandPreference.create({
      data: {
        userId: users.paidPro.id,
        defaultAssetId: logoAssetId,
        enabled: true,
        position: "top-right",
        sizePct: 18,
        opacity: 0.9,
      },
    });

    const brandProfile = await prisma.brandProfile.create({
      data: {
        userId: users.paidPro.id,
        name: "Mew Brand",
        niche: "การเงิน",
        audience: "ผู้เริ่มต้น",
        tone: "เป็นกันเอง",
        activeRevisionNumber: 1,
      },
    });
    const originalPayload = {
      schemaVersion: 1,
      name: "Mew Brand",
      niche: "การเงิน",
      audience: "ผู้เริ่มต้น",
      script: { styleId: null, tone: "เป็นกันเอง", bannedWords: [], ctaStyle: "follow", language: "th" },
      voice: { provider: "elevenlabs", voiceId: "el_mew_voice_123", geminiVoiceStyle: "cheerful" },
      subtitle: { presetId: null, config: {} },
      brandMark: { assetId: logoAssetId, enabled: true, position: "top-right", sizePct: 18, opacity: 0.9 },
      visual: { palette: ["#FF00AA", "#11EE88", "#000011"], personality: "สีชมพูสด" },
    };
    await prisma.brandProfileRevision.create({
      data: {
        brandProfileId: brandProfile.id,
        version: 1,
        payloadJson: JSON.stringify(originalPayload),
        visualRecipeJson: JSON.stringify({ visualFormatId: "cinematic-realism" }),
      },
    });

    // Apply faceless Clip Style with default useBrandColorsOverride=false
    const resFaceless = await applyStyleCommunityItemToProject({
      userId: users.paidPro.id,
      slug: "clip-thai-history",
      now,
    });
    const projFaceless = await prisma.editorProject.findUnique({ where: { id: resFaceless.projectId } });
    assert(projFaceless?.draftJson);
    const draftFaceless = JSON.parse(projFaceless.draftJson);

    check(
      "Faceless inherits voice from BrandProfile (elevenlabs / el_mew_voice_123)",
      draftFaceless.voiceEngine === "elevenlabs" && draftFaceless.voiceId === "el_mew_voice_123",
    );
    check(
      "PRO inherits corner logoOverlay from BrandPreference",
      draftFaceless.logoOverlay?.assetId === logoAssetId,
    );
    check(
      "Preview fidelity preserved: palette & subtitle follow Clip Style (not #FF00AA/#11EE88)",
      resFaceless.snapshot.recipe.kind === "clip_style"
        && draftFaceless.brandSubtitleDefault?.accentColor === resFaceless.snapshot.recipe.subtitle.accentColor
        && draftFaceless.brandSubtitleDefault?.accentColor !== "#11EE88",
    );

    // Apply real_person Clip Style: keeps logoOverlay, does NOT overwrite voice mode with BrandProfile TTS
    const resReal = await applyStyleCommunityItemToProject({
      userId: users.paidPro.id,
      slug: "clip-event-mission-vlog",
      now,
    });
    const projReal = await prisma.editorProject.findUnique({ where: { id: resReal.projectId } });
    const draftReal = JSON.parse(projReal!.draftJson!);
    check(
      "Real-person style sets upload mode, keeps logoOverlay, skips BrandProfile TTS inheritance",
      draftReal.mode === "upload"
        && draftReal.logoOverlay?.assetId === logoAssetId
        && resReal.inheritedVoiceProvider === undefined,
    );

    // Pure inheritance check with useBrandColorsOverride=true
    const overridden = resolveAppliedClipStyleProjectDefaults({
      snapshot: { ...resFaceless.snapshot, useBrandColorsOverride: true },
      brandChannelDefaults: {
        voiceProvider: "elevenlabs",
        voiceId: "el_mew_voice_123",
        brandPalette: ["#FF00AA", "#11EE88", "#000011"],
        allowLogoOverlay: true,
      },
    });
    check(
      "useBrandColorsOverride=true swaps palette & subtitle accentColor to BrandProfile palette",
      overridden.palette[0] === "#FF00AA" && overridden.subtitle.accentColor === "#11EE88",
    );

    // Verify BrandProfile in DB remained 100% untouched
    const revAfter = await prisma.brandProfileRevision.findFirst({
      where: { brandProfileId: brandProfile.id },
    });
    check("Saved BrandProfileRevision never mutated", revAfter?.payloadJson === JSON.stringify(originalPayload));

    // Verify catalog mutation/archival leaves appliedStyleSnapshotJson untouched
    const snapshotBefore = projFaceless.appliedStyleSnapshotJson;
    await prisma.styleCommunityItem.update({
      where: { slug: "clip-thai-history" },
      data: {
        status: "archived",
        version: "v2.0.0",
        thaiTitle: "Mutated Title After Project Apply",
      },
    });
    const projAfter = await prisma.editorProject.findUnique({ where: { id: resFaceless.projectId } });
    check(
      "Catalog edit/archival leaves EditorProject.appliedStyleSnapshotJson byte-for-byte unchanged",
      projAfter?.appliedStyleSnapshotJson === snapshotBefore && projAfter?.appliedStyleVersion === "v1.0.0",
    );
    await prisma.styleCommunityItem.update({
      where: { slug: "clip-thai-history" },
      data: { status: "published", version: "v1.0.0", thaiTitle: "เล่าเรื่องประวัติศาสตร์ · 2D ภาพพิมพ์ย้อนยุค" },
    });
  });

  await section("6. Modular motion_insert preserves existing project script & whole-clip snapshot", async () => {
    const chat = await applyStyleCommunityItemToProject({
      userId: users.paidPro.id,
      slug: "motion-chat-notification-stack",
      now,
    });
    const chatProject = await prisma.editorProject.findUniqueOrThrow({ where: { id: chat.projectId } });
    const chatSub = JSON.parse(chatProject.draftJson!).brandSubtitleDefault;
    check(
      "A fresh chat starter uses the motion subtitle look and avoids duplicate stat cards",
      chatSub?.preset === "box-white" && chatSub.cardLen === "3" && chatSub.fontSize === 56
        && chatSub.verticalPos === 82 && chatSub.highlightKeywords === true && chatSub.statCards === false,
    );
    const baseClip = await applyStyleCommunityItemToProject({
      userId: users.paidPro.id,
      slug: "clip-listicle-fast",
      now,
    });
    const beforeProj = await prisma.editorProject.findUnique({ where: { id: baseClip.projectId } });
    const beforeDraft = JSON.parse(beforeProj!.draftJson!);

    const insertApplied = await applyStyleCommunityItemToProject({
      userId: users.paidPro.id,
      slug: "motion-bento-glass-metrics",
      projectId: baseClip.projectId,
      targetWindowIndex: 2,
      now,
    });

    const afterProj = await prisma.editorProject.findUnique({ where: { id: baseClip.projectId } });
    const afterDraft = JSON.parse(afterProj!.draftJson!);

    check(
      "A window insert preserves the existing subtitle choices",
      !!beforeDraft.brandSubtitleDefault
        && JSON.stringify(afterDraft.brandSubtitleDefault) === JSON.stringify(beforeDraft.brandSubtitleDefault),
    );
    check(
      "Modular apply updates existing project without creating new row",
      !insertApplied.createdNewProject && insertApplied.replacedWindowIndex === 2,
    );
    check(
      "Target window #2 receives motion://bento.glass-metrics override",
      afterDraft.styleCommunityWindowOverrides?.["2"]?.src === "motion://bento.glass-metrics"
        && afterDraft.styleCommunityWindowOverrides?.["2"]?.motionTemplate?.templateId === "bento.glass-metrics",
    );
    check(
      "Existing script, mode, and whole-clip appliedStyleSnapshotJson remain intact",
      afterDraft.script === beforeDraft.script
        && afterProj?.appliedStyleSlug === "clip-listicle-fast"
        && afterProj?.appliedStyleSnapshotJson === beforeProj?.appliedStyleSnapshotJson,
    );

    // A row that is already published keeps the recipe it was stored with.
    const karaoke = await prisma.styleCommunityItem.findUniqueOrThrow({ where: { slug: "insert-subtitle-karaoke-box" } });
    const stored = JSON.parse(karaoke.recipeJson);
    await prisma.styleCommunityItem.update({
      where: { slug: karaoke.slug },
      data: { recipeJson: JSON.stringify({ ...stored, subtitle: { ...stored.subtitle, effect: "bounce" } }) },
    });
    await applyStyleCommunityItemToProject({
      userId: users.paidPro.id, slug: karaoke.slug, projectId: baseClip.projectId, now,
    });
    const karaokeProj = await prisma.editorProject.findUnique({ where: { id: baseClip.projectId } });
    const karaokeSub = JSON.parse(karaokeProj!.draftJson!).brandSubtitleDefault;
    check(
      "The karaoke insert lights word by word, also from a row stored with the old effect",
      karaokeSub?.preset === "karaoke-box" && karaokeSub.effect === "karaoke",
      JSON.stringify(karaokeSub),
    );
    check(
      "A clip style that chose the bounce in the same box keeps it",
      beforeDraft.brandSubtitleDefault?.preset === "karaoke-box" && beforeDraft.brandSubtitleDefault.effect === "bounce",
      JSON.stringify(beforeDraft.brandSubtitleDefault),
    );
  });

  await section("7. Smart Matcher (history/horror/comparison/finance) + FREE fallback & usageCount", async () => {
    const freeCatalog = await listStyleCommunityCatalog({ userId: users.free.id, now });
    const freeAccessMap = new Map(
      freeCatalog.items
        .filter((item) => Boolean(item.access))
        .map((item) => [item.slug, item.access!]),
    );

    const historyMatch = matchStylesForScriptOrTopic({
      text: "เรื่องราวปี พ.ศ. 2112 ในสมัยกรุงศรีอยุธยา ประวัติศาสตร์ที่ถูกบันทึกไว้ในพงศาวดาร",
      items: freeCatalog.items,
      viewerAccessBySlug: freeAccessMap,
      filters: { kind: "clip_style" },
    });
    check(
      "History script ranks clip-thai-history #1 and provides FREE fallback + PRO upgrade suggestion",
      historyMatch.matches[0]?.slug === "clip-thai-history"
        && historyMatch.selectedForAutoApply !== null
        && historyMatch.selectedForAutoApply.accessTier === "FREE"
        && historyMatch.proUpgradeSuggestion?.slug === "clip-thai-history",
    );

    const horrorMatch = matchStylesForScriptOrTopic({
      text: "เรื่องผีหลอนหลังเที่ยงคืนกับเสียงเคาะประตูอาถรรพ์ในบ้านเก่า",
      items: freeCatalog.items,
      viewerAccessBySlug: freeAccessMap,
      filters: { kind: "clip_style" },
    });
    check(
      "Horror script ranks clip-thai-ghost or clip-true-crime #1",
      horrorMatch.matches[0]?.slug === "clip-thai-ghost"
        || horrorMatch.matches[0]?.slug === "clip-true-crime",
    );

    const financeMatch = matchStylesForScriptOrTopic({
      text: "สูตรออมเงินเดือนละ 10 เปอร์เซ็นต์ เทียบวิธีเก็บเงินของคนมีวินัยทางการเงิน",
      items: freeCatalog.items,
      viewerAccessBySlug: freeAccessMap,
      filters: { kind: "clip_style" },
    });
    check(
      "Finance script ranks clip-finance-clear #1 and selects it directly for FREE user",
      financeMatch.matches[0]?.slug === "clip-finance-clear"
        && financeMatch.selectedForAutoApply?.slug === "clip-finance-clear"
        && financeMatch.proUpgradeSuggestion === null,
    );

    const comparisonMotion = matchStylesForScriptOrTopic({
      text: "เปรียบเทียบวิธีทำงานแบบเดิม vs วิธีใหม่ที่เร็วกว่า 4 เท่า",
      items: freeCatalog.items,
      viewerAccessBySlug: freeAccessMap,
      filters: { kind: "motion_insert" },
    });
    check(
      "Comparison motion_insert matches comparison motion & gives non-empty reasonsThai",
      comparisonMotion.matches.length > 0
        && comparisonMotion.matches[0].reasonsThai.length > 0
        && comparisonMotion.selectedForAutoApply?.accessTier === "FREE",
    );

    // usageCount increments only for external accounts
    const beforeUsage = await prisma.styleCommunityItem.findUnique({
      where: { slug: "clip-finance-clear" },
      select: { usageCount: true },
    });
    await incrementStyleCommunityUsage("clip-finance-clear", { isInternalAccount: true });
    const afterInternalUsage = await prisma.styleCommunityItem.findUnique({
      where: { slug: "clip-finance-clear" },
      select: { usageCount: true },
    });
    check(
      "incrementStyleCommunityUsage ignores internal accounts",
      afterInternalUsage?.usageCount === beforeUsage?.usageCount,
    );
    await incrementStyleCommunityUsage("clip-finance-clear", { isInternalAccount: false });
    const afterExternalUsage = await prisma.styleCommunityItem.findUnique({
      where: { slug: "clip-finance-clear" },
      select: { usageCount: true },
    });
    check(
      "incrementStyleCommunityUsage increments by 1 for external accounts",
      afterExternalUsage?.usageCount === (beforeUsage?.usageCount ?? 0) + 1,
    );
  });

  await prisma.$disconnect();
  console.log(`\nSummary: ${passed} passed, ${failed} failed`);
  if (failed > 0) process.exitCode = 1;
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    try {
      const { prisma } = await import("../src/lib/prisma");
      await prisma.$disconnect();
    } catch {}
    rmSync(dir, { recursive: true, force: true });
    rmSync(brandRoot, { recursive: true, force: true });
  });
