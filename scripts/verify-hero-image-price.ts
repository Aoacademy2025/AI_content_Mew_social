// Verifies task 1 of docs/plans/2026-08-07-hero-ai-image-p0-launch.md:
//   Hero AI Image reprice 3cr -> 2cr + the custom-route cost estimate fix that
//   keeps the quote inside the new, tighter cost-safety budget.
//
// Run via: node --conditions=react-server --import tsx scripts/verify-hero-image-price.ts
// (the react-server condition is required so the "server-only"-tagged modules
// this script exercises — image-generation-provider.server.ts / video-hero-image.server.ts —
// resolve to their no-op stub instead of throwing; see package.json's existing
// sync:runpod-image-cost / ops:refund-* scripts for the same pattern.)
//
// DATABASE_URL is pointed at a throwaway temp SQLite file BEFORE any module that
// transitively imports src/lib/prisma.ts is loaded, so the cached PrismaClient
// singleton never touches the real dev.db.

import assert from "node:assert/strict";
import { execSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

async function main() {
  // ── 1. Point DATABASE_URL at a throwaway SQLite file first, before anything
  //      that transitively constructs the shared PrismaClient is imported. ──
  const dbDir = mkdtempSync(join(tmpdir(), "hero-image-price-db-"));
  process.env.DATABASE_URL = `file:${join(dbDir, "test.db")}`;
  execSync("npx prisma db push --skip-generate", { stdio: "ignore", env: process.env });

  // ── 2. Wire a fake RunPod custom route so describeHeroImageOffer() resolves
  //      providerRoute === "runpod-custom" (the route Task 1's estimate fix
  //      targets) without needing a live RunPod endpoint. ──
  const workflowDir = mkdtempSync(join(tmpdir(), "hero-image-workflow-"));
  const workflowPath = join(workflowDir, "z-image-turbo.json");
  writeFileSync(
    workflowPath,
    JSON.stringify({
      input: {
        prompt: "{{PROMPT}}",
        negative_prompt: "{{NEGATIVE_PROMPT}}",
        width: "{{WIDTH}}",
        height: "{{HEIGHT}}",
        seed: "{{SEED}}",
      },
    }),
    "utf8",
  );
  process.env.AI_STUDIO_IMAGE_ENABLED = "1";
  process.env.CREDITS_LIVE = "1";
  process.env.RUNPOD_API_KEY = "verify-hero-image-price-test-key";
  process.env.HERO_IMAGE_MODEL_ID = "z-image-turbo";
  process.env.AI_STUDIO_Z_IMAGE_ROUTE = "custom";
  process.env.RUNPOD_IMAGE_Z_IMAGE_ENDPOINT_ID = "verify-hero-image-price-endpoint";
  process.env.RUNPOD_IMAGE_Z_IMAGE_WORKFLOW_PATH = workflowPath;
  // Deliberately unset: exercise the *default* fallback inside customRouteEstimate(),
  // not an env override, so this proves the code's own default is cost-safe.
  delete process.env.AI_IMAGE_Z_IMAGE_TURBO_ESTIMATED_COST_USD_MICROS;

  let failures = 0;
  function check(name: string, condition: boolean) {
    if (condition) console.log(`  PASS  ${name}`);
    else { failures += 1; console.error(`  FAIL  ${name}`); }
  }

  // ── 3. Cost-key + constant repriced to 2. ──
  const { creditCostFor, HERO_AI_IMAGE_CREDITS } = await import("../src/lib/credit-costs");
  check(
    'creditCostFor("image-open-custom-1k") === 2',
    creditCostFor("image-open-custom-1k") === 2,
  );
  check("HERO_AI_IMAGE_CREDITS === 2", (HERO_AI_IMAGE_CREDITS as number) === 2);

  // ── 4. Pure cost-policy math: budget at 2cr, and the new 10,000 estimate fits. ──
  const { imageProviderCostBudgetUsdMicros, isAiImageQuoteCostSafe } = await import(
    "../src/lib/ai-image-cost-policy"
  );
  const budget = imageProviderCostBudgetUsdMicros(2);
  check("imageProviderCostBudgetUsdMicros(2) === 38,888", budget === 38_888);
  check("10,000 <= budget (new estimate fits the 2cr envelope)", 10_000 <= budget);

  // ── 5. Real offer path: describeHeroImageOffer() on the custom route. ──
  const { describeHeroImageOffer } = await import("../src/lib/video-hero-image.server");
  const offer = describeHeroImageOffer();
  check("offer.providerRoute === runpod-custom", offer.providerRoute === "runpod-custom");
  check("offer.quote.credits === 2", offer.quote.credits === 2);
  check(
    "offer.quote.estimatedProviderCostUsdMicros === 10,000 (new default, no env override set)",
    offer.quote.estimatedProviderCostUsdMicros === 10_000,
  );
  check("isAiImageQuoteCostSafe(offer.quote) === true", isAiImageQuoteCostSafe(offer.quote) === true);
  check("offer.available === true", offer.available === true);

  // ── 6. DB round-trip: reserve exactly 2 credits (granted-first across a
  //      partially-empty granted bucket), then refund exactly 2 to the same
  //      buckets on failure. ──
  const { prisma } = await import("../src/lib/prisma");
  const { completeImageJob, createReservedImageJob, failAndRefundAiJob } = await import(
    "../src/lib/ai-generation-jobs.server"
  );

  const user = await prisma.user.create({
    data: {
      name: "Hero Image Price Verify",
      email: "hero-image-price-verify@example.invalid",
      plan: "PRO",
      subStatus: "active",
    },
  });
  // granted=1 < creditCost=2 forces the reservation to draw the remaining
  // credit from purchased, proving the granted-first split.
  await prisma.creditBalance.create({ data: { userId: user.id, granted: 1, purchased: 5 } });

  const reserved = await createReservedImageJob({
    userId: user.id,
    model: "z-image-turbo",
    inputPreview: "verify hero image price",
    inputJson: "{}",
    creditCost: offer.quote.credits,
    quoteVersion: offer.quote.version,
    costBudgetUsdMicros: offer.quote.costBudgetUsdMicros,
    provider: offer.provider,
    providerModel: offer.providerModel,
    providerRoute: offer.providerRoute,
    providerEndpoint: offer.providerEndpoint,
    estimatedCostUsdMicros: offer.quote.estimatedProviderCostUsdMicros,
    idempotencyKey: "video:verify-hero-image-price:scene:0",
    mediaExpiresAt: new Date(Date.now() + 60_000),
  });
  if (!reserved.ok) throw new Error("expected the 2cr reservation to succeed against a 6-credit balance");

  check("reserved.job.creditCost === 2", reserved.job.creditCost === 2);
  check(
    "reserved.job.creditsFromGranted === 1 (granted-first, bucket only had 1)",
    reserved.job.creditsFromGranted === 1,
  );
  check(
    "reserved.job.creditsFromPurchased === 1 (remainder from purchased)",
    reserved.job.creditsFromPurchased === 1,
  );

  const afterReserve = await prisma.creditBalance.findUniqueOrThrow({ where: { userId: user.id } });
  check("balance.granted === 0 after reserving", afterReserve.granted === 0);
  check("balance.purchased === 4 after reserving", afterReserve.purchased === 4);

  const refunded = await failAndRefundAiJob(
    user.id,
    reserved.job.id,
    "VERIFY_TEST_FAILURE",
    "synthetic failure injected by verify-hero-image-price.ts",
  );
  check("failAndRefundAiJob returns the job", refunded !== null);
  check("refunded job.chargeState === refunded", refunded?.chargeState === "refunded");

  const afterRefund = await prisma.creditBalance.findUniqueOrThrow({ where: { userId: user.id } });
  check("balance.granted === 1 after refund (restored to the granted bucket)", afterRefund.granted === 1);
  check("balance.purchased === 5 after refund (restored to the purchased bucket)", afterRefund.purchased === 5);

  // ── 6b. Creator-paid Scene Reroll contract. One durable request may be
  //      replayed after a lost response without creating or charging another
  //      image. A deliberately new request is a new two-credit generation,
  //      and failure refunds only that request's exact reservation. ──
  const rerollUser = await prisma.user.create({
    data: {
      name: "Scene Reroll Billing Verify",
      email: "scene-reroll-billing-verify@example.invalid",
      plan: "PRO",
      subStatus: "active",
    },
  });
  await prisma.creditBalance.create({ data: { userId: rerollUser.id, granted: 6, purchased: 0 } });
  const reserveSceneReroll = (requestId: string) => createReservedImageJob({
    userId: rerollUser.id,
    model: "z-image-turbo",
    inputPreview: "Scene reroll billing contract",
    inputJson: JSON.stringify({ videoJobId: "video-job-reroll", sceneIndex: 2 }),
    creditCost: offer.quote.credits,
    quoteVersion: offer.quote.version,
    costBudgetUsdMicros: offer.quote.costBudgetUsdMicros,
    provider: offer.provider,
    providerModel: offer.providerModel,
    providerRoute: offer.providerRoute,
    providerEndpoint: offer.providerEndpoint,
    estimatedCostUsdMicros: offer.quote.estimatedProviderCostUsdMicros,
    idempotencyKey: `broll-window:video-job-reroll:scene:2:request:${requestId}`,
    mediaExpiresAt: new Date(Date.now() + 60_000),
    productSurface: "scene_reroll",
  });
  const firstReroll = await reserveSceneReroll("11111111-1111-4111-8111-111111111111");
  if (!firstReroll.ok) throw new Error(`expected first Scene Reroll reservation: ${firstReroll.reason}`);
  const replayedReroll = await reserveSceneReroll("11111111-1111-4111-8111-111111111111");
  if (!replayedReroll.ok) throw new Error(`expected Scene Reroll replay: ${replayedReroll.reason}`);
  check(
    "same Scene Reroll request replays one job and one 2-credit charge",
    firstReroll.created
      && !replayedReroll.created
      && replayedReroll.job.id === firstReroll.job.id
      && replayedReroll.balanceAfter === 4
      && await prisma.aiGenerationJob.count({ where: { userId: rerollUser.id } }) === 1
      && await prisma.creditLedger.count({ where: { userId: rerollUser.id, kind: "spend" } }) === 1,
  );

  const secondReroll = await reserveSceneReroll("22222222-2222-4222-8222-222222222222");
  if (!secondReroll.ok) throw new Error(`expected second Scene Reroll reservation: ${secondReroll.reason}`);
  check(
    "new Scene Reroll request creates one new job and one new 2-credit charge",
    secondReroll.created
      && secondReroll.job.id !== firstReroll.job.id
      && secondReroll.balanceAfter === 2
      && await prisma.aiGenerationJob.count({ where: { userId: rerollUser.id } }) === 2
      && await prisma.creditLedger.count({ where: { userId: rerollUser.id, kind: "spend" } }) === 2,
  );

  const failedReroll = await failAndRefundAiJob(
    rerollUser.id,
    secondReroll.job.id,
    "VERIFY_SCENE_REROLL_FAILURE",
    "synthetic Scene Reroll delivery failure",
  );
  check(
    "failed Scene Reroll refunds only its exact two-credit reservation",
    failedReroll?.chargeState === "refunded"
      && (await prisma.creditBalance.findUniqueOrThrow({ where: { userId: rerollUser.id } })).granted === 4
      && (await prisma.aiGenerationJob.findUniqueOrThrow({ where: { id: firstReroll.job.id } })).chargeState === "reserved"
      && await prisma.creditLedger.count({ where: { userId: rerollUser.id, kind: "refund" } }) === 1,
  );

  // ── 7. A pre-job credit rejection must be observable even though no durable
  //      AiGenerationJob is created. This is the gap that made launch-day 402s
  //      invisible in the job/error audit.
  const shortUser = await prisma.user.create({
    data: {
      name: "Hero Image Credit Reject Verify",
      email: "hero-image-reject-verify@example.invalid",
      plan: "PRO",
      subStatus: "active",
    },
  });
  await prisma.creditBalance.create({ data: { userId: shortUser.id, granted: 1, purchased: 0 } });
  const rejected = await createReservedImageJob({
    userId: shortUser.id,
    model: "z-image-turbo",
    inputPreview: "must not be copied to telemetry",
    inputJson: "{}",
    creditCost: offer.quote.credits,
    quoteVersion: offer.quote.version,
    costBudgetUsdMicros: offer.quote.costBudgetUsdMicros,
    provider: offer.provider,
    providerModel: offer.providerModel,
    providerRoute: offer.providerRoute,
    providerEndpoint: offer.providerEndpoint,
    estimatedCostUsdMicros: offer.quote.estimatedProviderCostUsdMicros,
    idempotencyKey: "video:verify-credit-reject:scene:0",
    mediaExpiresAt: new Date(Date.now() + 60_000),
  });
  check("a 1-credit balance is rejected before job creation", !rejected.ok && rejected.balanceAfter === 1);
  const rejectionEvent = await prisma.telemetryEvent.findFirst({
    where: { userId: shortUser.id, name: "ai_image_credit_reservation_rejected" },
  });
  check("credit rejection writes server error telemetry despite having no job row", rejectionEvent !== null);
  check(
    "credit rejection telemetry carries required/available/model/surface without prompt text",
    rejectionEvent?.status === "insufficient_credits"
      && rejectionEvent.properties?.includes('"requiredCredits":2') === true
      && rejectionEvent.properties?.includes('"availableCredits":1') === true
      && rejectionEvent.properties?.includes('"model":"z-image-turbo"') === true
      && rejectionEvent.properties?.includes('"surface":"video"') === true
      && !rejectionEvent.properties?.includes("must not be copied"),
  );

  // ── 8. The hard daily cap is checked while holding the same per-user wallet
  //      lock as the job insert. Two concurrent admissions at one remaining
  //      slot may create exactly one provider-backed job, never two. ──
  const rateUser = await prisma.user.create({
    data: {
      name: "Hero Image Atomic Rate Verify",
      email: "hero-image-rate-verify@example.invalid",
      plan: "PRO",
      subStatus: "active",
    },
  });
  await prisma.creditBalance.create({ data: { userId: rateUser.id, granted: 10, purchased: 0 } });
  const reserveAtHardCap = (suffix: string) => createReservedImageJob({
    userId: rateUser.id,
    model: "z-image-turbo",
    inputPreview: "atomic hard-cap verify",
    inputJson: "{}",
    creditCost: offer.quote.credits,
    quoteVersion: offer.quote.version,
    costBudgetUsdMicros: offer.quote.costBudgetUsdMicros,
    provider: offer.provider,
    providerModel: offer.providerModel,
    providerRoute: offer.providerRoute,
    providerEndpoint: offer.providerEndpoint,
    estimatedCostUsdMicros: offer.quote.estimatedProviderCostUsdMicros,
    idempotencyKey: `video:verify-rate:${suffix}`,
    mediaExpiresAt: new Date(Date.now() + 60_000),
    dailyRateLimit: { cap: 1 },
  });
  const concurrentRateResults = await Promise.all([
    reserveAtHardCap("first"),
    reserveAtHardCap("second"),
  ]);
  check(
    "concurrent hard-cap reservations create exactly one image job",
    concurrentRateResults.filter((result) => result.ok).length === 1
      && concurrentRateResults.filter((result) => !result.ok && result.reason === "rate_limited").length === 1
      && await prisma.aiGenerationJob.count({ where: { userId: rateUser.id } }) === 1,
  );
  const fetchStockSource = readFileSync("src/app/api/videos/fetch-stock/route.ts", "utf8");
  check(
    "an atomic hard-cap loss inside a direct-image batch returns HTTP 429",
    fetchStockSource.includes('failures[0].code === "RATE_LIMITED" ? 429'),
  );

  // ── 9. Parent VideoJob lifecycle is part of the reservation transaction. ──
  // An authorization check before this seam is insufficient: cancellation can
  // win between auth and reserve, or between reserve and provider completion.
  const parentUser = await prisma.user.create({
    data: {
      name: "Hero Image Parent Guard Verify",
      email: "hero-image-parent-guard@example.invalid",
      plan: "PRO",
      subStatus: "active",
    },
  });
  await prisma.creditBalance.create({ data: { userId: parentUser.id, granted: 10, purchased: 0 } });
  const canceledBeforeReserve = await prisma.videoJob.create({
    data: {
      id: "verify-canceled-before-reserve",
      userId: parentUser.id,
      status: "canceled",
      inputJson: "{}",
      finishedAt: new Date(),
    },
  });
  const reserveForParent = (parentId: string, suffix: string) => createReservedImageJob({
    userId: parentUser.id,
    model: "z-image-turbo",
    inputPreview: "parent lifecycle guard",
    inputJson: JSON.stringify({ videoJobId: parentId, sceneIndex: 0 }),
    creditCost: offer.quote.credits,
    quoteVersion: offer.quote.version,
    costBudgetUsdMicros: offer.quote.costBudgetUsdMicros,
    provider: offer.provider,
    providerModel: offer.providerModel,
    providerRoute: offer.providerRoute,
    providerEndpoint: offer.providerEndpoint,
    estimatedCostUsdMicros: offer.quote.estimatedProviderCostUsdMicros,
    idempotencyKey: `video:${parentId}:scene:${suffix}`,
    mediaExpiresAt: new Date(Date.now() + 60_000),
  });
  const terminalReservation = await reserveForParent(canceledBeforeReserve.id, "0");
  check(
    "cancel-before-reserve is rejected atomically without debiting credits",
    !terminalReservation.ok
      && terminalReservation.reason === "parent_terminal"
      && (await prisma.creditBalance.findUniqueOrThrow({ where: { userId: parentUser.id } })).granted === 10,
  );

  const canceledBeforeComplete = await prisma.videoJob.create({
    data: {
      id: "verify-canceled-before-complete",
      userId: parentUser.id,
      status: "processing",
      inputJson: "{}",
    },
  });
  const liveReservation = await reserveForParent(canceledBeforeComplete.id, "0");
  if (!liveReservation.ok) throw new Error(`expected live parent reservation: ${liveReservation.reason}`);
  await prisma.videoJob.update({
    where: { id: canceledBeforeComplete.id },
    data: { status: "canceled", finishedAt: new Date() },
  });
  const lateCompletion = await completeImageJob({
    userId: parentUser.id,
    jobId: liveReservation.job.id,
    outputUrl: "https://verify.invalid/late-provider-output.png",
  });
  const guardedBalance = await prisma.creditBalance.findUniqueOrThrow({ where: { userId: parentUser.id } });
  check(
    "cancel-before-complete refunds the reservation and refuses the late provider output",
    lateCompletion?.status === "failed"
      && lateCompletion.chargeState === "refunded"
      && lateCompletion.errorCode === "PARENT_VIDEO_TERMINAL"
      && lateCompletion.outputUrl === null
      && lateCompletion.generatedImageId === null
      && guardedBalance.granted === 10,
  );

  await prisma.$disconnect();

  if (failures > 0) {
    console.error(`\n${failures} check(s) FAILED`);
    process.exit(1);
  }
  console.log("\nALL PASS");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
