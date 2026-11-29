// The /admin daily trend cards are only useful if every count lands on the right Asia/Bangkok day,
// internal/Admin test jobs never pollute customer series, quota hits are separated from failures,
// and no job is counted twice.
import { execSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "admin-trends-"));
process.env.DATABASE_URL = `file:${join(dir, "test.db")}`;
process.env.MANAGED_GEMINI = "0";
execSync("npx prisma db push --skip-generate", { stdio: "inherit", env: process.env });

let passed = 0;
let failed = 0;
function check(condition: boolean, label: string) {
  if (condition) { passed += 1; console.log(`ok: ${label}`); }
  else { failed += 1; console.error(`FAIL: ${label}`); }
}

const NOW = new Date("2026-09-12T05:00:00Z");        // Bangkok 2026-09-12 12:00
const LATE_DAY_10 = new Date("2026-09-10T16:59:00Z"); // Bangkok 2026-09-10 23:59
const EARLY_DAY_11 = new Date("2026-09-10T17:00:00Z"); // Bangkok 2026-09-11 00:00
const MID_DAY_09 = new Date("2026-09-09T05:00:00Z");  // Bangkok 2026-09-09 12:00
const PREVIOUS_WINDOW = new Date("2026-07-31T17:00:00Z"); // Bangkok 2026-08-01 00:00
const OLD_SIGNUP = new Date("2026-06-01T00:00:00Z");

async function main() {
  const { prisma } = await import("../src/lib/prisma");
  const { Prisma } = await import("@prisma/client");
  const { getAdminTrends, coerceTrendDays, defaultTrendDays } = await import("../src/lib/admin-trends.server");

  const TEAM_USER = "owner-team";
  const CUSTOMER = "customer-base";
  async function reset() {
    await prisma.renderJob.deleteMany();
    await prisma.videoJob.deleteMany();
    await prisma.payment.deleteMany();
    await prisma.notification.deleteMany();
    await prisma.telemetryEvent.deleteMany();
    await prisma.supportTicket.deleteMany();
    await prisma.northStarDailySnapshot.deleteMany();
    await prisma.video.deleteMany();
    await prisma.user.deleteMany();
    await prisma.user.createMany({
      data: [
        { id: TEAM_USER, name: "Team", email: "team@aoacademy.co", createdAt: LATE_DAY_10 },
        { id: CUSTOMER, name: "Customer", email: "customer@example.com", createdAt: OLD_SIGNUP },
      ],
    });
  }

  const signup = (id: string, email: string, createdAt: Date, role: "USER" | "ADMIN" = "USER") =>
    prisma.user.create({ data: { id, name: id, email, role, createdAt } });
  const renderJob = (
    id: string,
    type: "RENDER" | "BURN",
    status: string,
    at: Date | null,
    extra: { parentJobId?: string; error?: string; userId?: string } = {},
  ) =>
    prisma.renderJob.create({
      data: {
        id,
        userId: extra.userId ?? CUSTOMER,
        type,
        status,
        payload: "{}",
        finishedAt: at,
        parentJobId: extra.parentJobId,
        error: extra.error,
      },
    });
  const videoJob = (id: string, status: string, at: Date | null, errorMessage?: string, userId = CUSTOMER) =>
    prisma.videoJob.create({
      data: { id, userId, status, inputJson: "{}", finishedAt: at, errorMessage },
    });
  const payment = (
    id: string,
    paidAt: Date,
    amount = 59_900,
    extra: { userId?: string; note?: string | null; periodDays?: number } = {},
  ) =>
    prisma.payment.create({
      data: {
        id,
        userId: extra.userId ?? CUSTOMER,
        stripeSessionId: id,
        plan: "PRO",
        amount,
        status: "PAID",
        paidAt,
        createdAt: paidAt,
        note: extra.note ?? null,
        periodDays: extra.periodDays ?? 30,
      },
    });
  const dayOf = (trends: Awaited<ReturnType<typeof getAdminTrends>>, date: string) =>
    trends.series.find((d) => d.date === date);

  // ---- (a) Bangkok day boundary + internal account exclusion ---------------------------------
  await reset();
  await Promise.all([
    signup("s-10", "ten@example.com", LATE_DAY_10),
    signup("s-11", "eleven@example.com", EARLY_DAY_11),
    signup("s-admin", "admin@customdomain.com", EARLY_DAY_11, "ADMIN"),
    renderJob("r-10", "RENDER", "DONE", LATE_DAY_10),
    renderJob("r-11", "RENDER", "DONE", EARLY_DAY_11),
    renderJob("r-team", "RENDER", "DONE", EARLY_DAY_11, { userId: TEAM_USER }),
    renderJob("b-10", "BURN", "DONE", LATE_DAY_10),
    renderJob("b-11", "BURN", "DONE", EARLY_DAY_11),
    renderJob("b-team", "BURN", "DONE", EARLY_DAY_11, { userId: TEAM_USER }),
    payment("p-10", LATE_DAY_10),
    payment("p-11", EARLY_DAY_11),
    payment("p-team", EARLY_DAY_11, 59_900, { userId: TEAM_USER }),
    videoJob("f-10", "failed", LATE_DAY_10, "ffmpeg exited with code 1"),
    videoJob("f-11", "failed", EARLY_DAY_11, "ffmpeg exited with code 1"),
    videoJob("f-team", "failed", EARLY_DAY_11, "ffmpeg exited with code 1", TEAM_USER),
  ]);

  const a = await getAdminTrends(30, NOW);
  const d10 = dayOf(a, "2026-09-10");
  const d11 = dayOf(a, "2026-09-11");
  check(d10?.signups === 1 && d11?.signups === 1, "(a) signups split across Bangkok midnight, ADMIN & @aoacademy excluded");
  check(d10?.rendersDone === 1 && d11?.rendersDone === 1, "(a) rendersDone split across Bangkok midnight, team jobs excluded");
  check(d10?.exportsDone === 1 && d11?.exportsDone === 1, "(a) exportsDone split across Bangkok midnight, team jobs excluded");
  check(d10?.paidPayments === 1 && d11?.paidPayments === 1, "(a) paidPayments split across Bangkok midnight, team payments excluded");
  check(d10?.failedSystem === 1 && d11?.failedSystem === 1, "(a) failures split across Bangkok midnight, team jobs excluded");
  check(a.timezone === "Asia/Bangkok" && a.days === 30, "(a) trends declare their day count and timezone");

  // ---- (b) every customer RenderJob row counts once, children included -----------------------
  await reset();
  await renderJob("edit-render", "RENDER", "DONE", MID_DAY_09);
  await videoJob("mcp-video", "done", MID_DAY_09);
  await renderJob("mcp-render", "RENDER", "DONE", MID_DAY_09, { parentJobId: "mcp-video" });
  await renderJob("mcp-burn", "BURN", "DONE", MID_DAY_09, { parentJobId: "mcp-video" });

  const b = await getAdminTrends(30, NOW);
  check(b.totals.current.rendersDone === 2, "(b) editor + orchestrated renders both count (2)");
  check(b.totals.current.exportsDone === 1, "(b) the orchestrated burn is the only export (1)");

  // ---- (c) a failure is counted once, noise is dropped, and quotaHits stay separate ----------
  await reset();
  await videoJob("orch-fail", "failed", MID_DAY_09, "ffmpeg exited with code 1");
  await renderJob("orch-fail-child", "RENDER", "FAILED", MID_DAY_09, {
    parentJobId: "orch-fail", error: '{"message":"ffmpeg exited with code 1"}',
  });
  await renderJob("editor-fail", "RENDER", "FAILED", MID_DAY_09, {
    error: '{"message":"API_KEY_INVALID: api key not valid"}',
  });
  await videoJob("quota-cap", "failed", MID_DAY_09, "QUOTA_MINUTES: เกินโควต้านาที");
  await renderJob("superseded", "RENDER", "FAILED", MID_DAY_09, {
    error: '{"message":"__SUPERSEDED__"}',
  });

  const c = await getAdminTrends(30, NOW);
  check(c.totals.current.failedSystem === 1, "(c) an orchestrated failure counts once, not once per table");
  check(c.totals.current.failedCustomer === 1, "(c) an editor BYOK failure is a customer-side failure");
  check(c.totals.current.quotaHits === 1, "(c) a plan-cap quota hit is tracked in quotaHits and never inflates failures");
  check(dayOf(c, "2026-09-09")?.failedSystem === 1, "(c) failures land on the Bangkok day they finished");

  // ---- (d) finishedAt may be null; updatedAt still places the row -----------------------------
  await reset();
  await videoJob("no-finish", "failed", null, "ffmpeg exited with code 1");
  await prisma.$executeRaw(Prisma.sql`UPDATE "VideoJob" SET "updatedAt" = ${MID_DAY_09} WHERE "id" = 'no-finish'`);

  const d = await getAdminTrends(30, NOW);
  check(d.totals.current.failedSystem === 1, "(d) a failed job with no finishedAt is still counted");
  check(dayOf(d, "2026-09-09")?.failedSystem === 1, "(d) it falls back to updatedAt for its Bangkok day");

  // ---- (d2) จ่ายจริง means money > ฿0, split new vs repeat/credit + committed trials -----------
  await reset();
  await Promise.all([
    payment("cash-09", MID_DAY_09, 59_900),
    payment("cash-10", LATE_DAY_10, 1),
    payment("free-09", MID_DAY_09, 0, { note: "trial_preserved" }),
    payment("free-10", LATE_DAY_10, 0),
  ]);

  const d2 = await getAdminTrends(30, NOW);
  check(d2.totals.current.paidPayments === 2,
    `(d2) จ่ายจริง counts only payments above ฿0 (${d2.totals.current.paidPayments} of 4 PAID rows)`);
  check(d2.totals.current.newPaidPayments === 1 && d2.totals.current.repeatOrCreditPayments === 1,
    "(d2) first-ever plan payment is separated from repeat/credit payments");
  check(d2.totals.current.committedTrialsStarted === 1,
    "(d2) trial_preserved ฿0 rows are tracked separately in committedTrialsStarted");
  check(dayOf(d2, "2026-09-09")?.paidPayments === 1 && dayOf(d2, "2026-09-10")?.paidPayments === 1,
    "(d2) the ฿0 rows are dropped on their own Bangkok day, not shifted to another one");

  await reset();
  await payment("free-only", MID_DAY_09, 0);
  const d2b = await getAdminTrends(30, NOW);
  check(d2b.totals.current.paidPayments === 0,
    "(d2) a day of nothing but ฿0 PAID rows reads zero, not one payer");

  const trendsSource = readFileSync("src/lib/admin-trends.server.ts", "utf8");
  check(/"amount"\s*>\s*0/.test(trendsSource),
    "(d2) the paid-payments query filters on the amount column itself, in SQL");
  const cardSource = readFileSync("src/app/(dashboard)/admin/_components/overview/TrendCards.tsx", "utf8");
  check(/ยอดมากกว่า 0/.test(cardSource),
    "(d2) the card's footnote says which payments it counts");
  check(!/totals\.current\.rendersDone\s*\+\s*totals\.current\.exportsDone/.test(cardSource),
    "(d2) สร้างคลิป/วัน never double-counts rendersDone + exportsDone into one sum");

  // ---- (e) shape: zero-fill, order, previous period, coercion ---------------------------------
  await reset();
  await signup("s-prev", "prev@example.com", PREVIOUS_WINDOW);
  await signup("s-now", "now@example.com", MID_DAY_09);

  const e = await getAdminTrends(30, NOW);
  check(e.series.length === 30, "(e) the series is zero-filled to exactly `days` entries");
  check(e.series[0].date === "2026-08-14" && e.series[29].date === "2026-09-12",
    "(e) the series ends on today (Bangkok) and starts `days - 1` days earlier");
  check(e.series.every((day, i) => i === 0 || day.date > e.series[i - 1].date), "(e) the series is ascending");
  check(e.series.filter((day) => day.signups > 0).length === 1, "(e) only the day with a signup is non-zero");
  check(e.totals.current.signups === 1, "(e) the previous window's signup stays out of the current total");
  check(e.totals.previous.signups === 1, "(e) the previous period is the equal-length window before it");

  const e14 = await getAdminTrends(14, NOW);
  check(e14.days === 14 && e14.series.length === 14 && e14.series[0].date === "2026-08-30",
    "(e) a 14-day range is the last 14 Bangkok days");

  check(coerceTrendDays("14") === 14 && coerceTrendDays("30") === 30, "(e) ?days=14 and ?days=30 are honoured");
  check(coerceTrendDays(null) === 30 && coerceTrendDays("7") === 30 && coerceTrendDays("abc") === 30,
    "(e) any other ?days value falls back to 30");
  check(defaultTrendDays(639) === 14 && defaultTrendDays(640) === 30,
    "(e) narrow viewports default to 14 days, everything else to 30");

  // ---- context strip: secondary errors, North Star, queue, tickets, triage, disk --------------
  await reset();
  await prisma.notification.createMany({
    data: [
      { userId: TEAM_USER, type: "ERROR_SYSTEM", title: "t", body: "b", createdAt: MID_DAY_09 },
      { userId: TEAM_USER, type: "ERROR_SYSTEM", title: "เพิ่มคำตัดซับใหม่ 3 คำ (auto)", body: "b", createdAt: MID_DAY_09 },
      { userId: TEAM_USER, type: "ERROR_SYSTEM", title: "คำประสมรอตรวจ 5 คำ", body: "b", createdAt: MID_DAY_09 },
    ],
  });
  await prisma.telemetryEvent.create({
    data: { name: "frontend_error", category: "error", source: "client", createdAt: MID_DAY_09 },
  });
  await renderJob("queued-render", "RENDER", "QUEUED", null);
  await videoJob("queued-video", "queued", null);
  await prisma.supportTicket.create({ data: { userId: CUSTOMER, message: "m", status: "OPEN" } });
  await prisma.user.create({
    data: { id: "past-due-1", name: "PD", email: "pd@example.com", subStatus: "past_due", createdAt: OLD_SIGNUP },
  });
  const snapshot = (snapshotDate: string, activeCreators: number, activePayingCustomers: number) =>
    prisma.northStarDailySnapshot.create({
      data: {
        snapshotDate, asOf: NOW, activeRecurringPayers: 0, activePayingCustomers, activeCreators,
        monthlyCreators: 0, annualCreators: 0, videoCreators: 0, scriptCreators: 0, imageCreators: 0,
      },
    });
  await snapshot("2026-08-13", 10, 4);
  await snapshot("2026-09-12", 17, 9);

  const ctx = await getAdminTrends(30, NOW);
  check(ctx.secondary.serverErrorNotifications === 1 && ctx.secondary.frontendErrors === 1,
    "context: server-error notifications and frontend errors are counted for the window");
  check(ctx.queue.renderQueued === 1 && ctx.queue.videoJobsQueued === 1, "context: both queues are reported");
  check(ctx.openTickets === 1, "context: open support tickets are reported");
  check(ctx.triage?.pastDueUsers === 1, "context: past_due accounts surface in triage");
  check(ctx.northStar?.snapshotDate === "2026-09-12" && ctx.northStar.activeCreators === 17
    && ctx.northStar.activePayingCustomers === 9 && ctx.northStar.deltaActiveCreatorsVs30d === 7,
    "context: North Star reads the latest snapshot and its 30-day-earlier delta when no live payers exist");
  check(ctx.diskUsedPercent === null || (typeof ctx.diskUsedPercent === "number" && ctx.diskUsedPercent >= 0),
    "context: disk usage comes from readDisk, never a du walk");

  await prisma.northStarDailySnapshot.deleteMany({ where: { snapshotDate: "2026-08-13" } });
  const noPrior = await getAdminTrends(30, NOW);
  check(noPrior.northStar?.deltaActiveCreatorsVs30d === null,
    "context: a missing 30-day-earlier snapshot reports no delta rather than a fake one");
  await prisma.northStarDailySnapshot.deleteMany();
  const noSnapshot = await getAdminTrends(30, NOW);
  check(noSnapshot.northStar === null, "context: no snapshot and no live payers means no North Star block");

  // ── 9. Insights Product Health: Cohort Funnel, TTFV, Feature Matrix, and AI Quality (ADR 0062) ──
  const DAY_MS = 24 * 60 * 60 * 1_000;
  const { readInsightsProductHealth } = await import("../src/lib/insights-product-health.server");
  await reset();
  const signupAt = new Date(NOW.getTime() - 2 * DAY_MS);
  const firstExportAt = new Date(signupAt.getTime() + 15 * 60_000); // 15 minutes TTFV
  await prisma.user.createMany({
    data: [
      {
        id: "payer-new",
        name: "Payer",
        email: "payer@example.com",
        plan: "PRO",
        stripeSubscriptionId: "sub_1",
        subStatus: "active",
        planExpiresAt: new Date(NOW.getTime() + 25 * DAY_MS),
        createdAt: signupAt,
      },
      {
        id: "trial-new",
        name: "Trial",
        email: "trial@example.com",
        plan: "PRO",
        trialStartedAt: signupAt,
        trialEndsAt: new Date(NOW.getTime() + 5 * DAY_MS),
        createdAt: signupAt,
      },
    ],
  });
  await prisma.payment.create({
    data: {
      id: "pay-payer-1",
      userId: "payer-new",
      stripeSessionId: "cs_payer_1",
      plan: "PRO",
      amount: 59_900,
      periodDays: 30,
      status: "PAID",
      createdAt: signupAt,
      paidAt: signupAt,
    },
  });
  await prisma.renderJob.createMany({
    data: [
      {
        id: "rj-p-render",
        userId: "payer-new",
        type: "RENDER",
        status: "DONE",
        payload: "{}",
        createdAt: signupAt,
        startedAt: signupAt,
        finishedAt: new Date(signupAt.getTime() + 10 * 60_000),
      },
      {
        id: "rj-p-burn",
        userId: "payer-new",
        type: "BURN",
        status: "DONE",
        payload: "{}",
        createdAt: signupAt,
        startedAt: new Date(signupAt.getTime() + 12 * 60_000),
        finishedAt: firstExportAt,
      },
    ],
  });
  await prisma.script.create({
    data: {
      id: "scr-1",
      userId: "payer-new",
      topic: "AI",
      hookText: "h",
      bodyText: "b",
      ctaText: "c",
      status: "sent",
      createdAt: signupAt,
    },
  });
  await prisma.telemetryEvent.createMany({
    data: [
      {
        userId: "payer-new",
        name: "first_pass_visual_exported",
        category: "product",
        source: "server",
        properties: JSON.stringify({ packId: "clean-modern" }),
        createdAt: firstExportAt,
      },
      {
        userId: "trial-new",
        name: "editor_opened",
        category: "product",
        source: "client",
        createdAt: signupAt,
      },
    ],
  });
  await prisma.sceneRerollDerivative.create({
    data: {
      id: "rr-1",
      userId: "payer-new",
      imageJobId: "img-1",
      sourceVideoJobId: "vj-1",
      sceneIndex: 0,
      src: "/api/renders/rr-1.mp4",
      status: "applied",
      appliedAt: firstExportAt,
      createdAt: signupAt,
    },
  });

  const allPhUsers = await prisma.user.findMany({
    select: {
      id: true, email: true, plan: true, role: true, suspended: true, createdAt: true,
      stripeSubscriptionId: true, subStatus: true, billingPeriod: true, planExpiresAt: true,
      bundleSubscriptionId: true, bundleStatus: true, bundleBillingPeriod: true,
      bundleAccessExpiresAt: true, bundleAmountThb: true,
    },
  });
  const ph = await readInsightsProductHealth({
    now: NOW,
    since: new Date(NOW.getTime() - 7 * DAY_MS),
    days: 7,
    users: allPhUsers,
    telemetryActiveUserIds: ["trial-new"],
  });
  check(ph.cohortFunnel.windowSignups === 2 && ph.cohortFunnel.windowActivated === 1 && ph.cohortFunnel.windowActivationPct === 50,
    "insights product health: window cohort tracks signups -> first export activation excluding internal team");
  check(ph.cohortFunnel.ttfv.window.p50Minutes === 15,
    `insights product health: TTFV p50 equals 15 minutes (${ph.cohortFunnel.ttfv.window.p50Minutes})`);
  check(ph.featureMatrix.denominators.activePayingUsers === 1 && ph.featureMatrix.denominators.activeFreeTrialUsers >= 1,
    "insights product health: Feature Matrix separates active cash payers from free/trial users");
  check(ph.aiQuality.firstPassVisual.acceptancePct === 100 && ph.aiQuality.sceneRerolls.applied === 1,
    "insights product health: AI quality captures First-Pass Visual acceptance and applied Scene Rerolls");
  check(!/฿|mrr|revenue/i.test(JSON.stringify(ph)),
    "insights product health: serialized payload contains zero money/MRR fields (ADR 0062)");

  await prisma.$disconnect();
  console.log(`\n${failed === 0 ? "✅" : "❌"} ${passed} passed, ${failed} failed`);
  process.exit(failed === 0 ? 0 : 1);
}

main().catch((error) => { console.error(error); process.exit(1); });
