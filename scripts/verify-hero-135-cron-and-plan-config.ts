/**
 * HERO-135 verification suite:
 * 1) ecosystem.config.js schedules `founding-sweep`, `reconcile-processing`, and
 *    `reconcile-ai-images` on non-overlapping 15-minute intervals that never hit
 *    `:00`, `:15`, `:30`, or `:45`, and do not collide with `renewal-reminders` (`15 2`),
 *    `trial-reminders` (`15 3`), `north-star-snapshot` (`15 17`), `cleanup-videos` (`0 3`),
 *    or `media-cleanup` (`30 3`) (nor any other scheduled PM2 cron).
 * 2) `getPlanConfig()` issues only 1 `siteConfig.findMany` call (0 `findUnique` calls),
 *    serves warm calls within TTL with 0 extra DB queries, deduplicates concurrent cold
 *    calls into 1 `findMany`, falls back to `PLAN_CONFIG_DEFAULTS` if DB throws, and
 *    refreshes immediately after `invalidatePlanConfigCache()`.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { PrismaClient } from "@prisma/client";

const require = createRequire(import.meta.url);
const repoRoot = resolve(__dirname, "..");

function expandCronField(field: string, min: number, max: number): number[] {
  const out = new Set<number>();
  for (const part of field.split(",")) {
    const trimmed = part.trim();
    if (trimmed === "*") {
      for (let v = min; v <= max; v++) out.add(v);
      continue;
    }
    const stepMatch = trimmed.match(/^\*\/(\d+)$/);
    if (stepMatch) {
      const step = Number(stepMatch[1]);
      assert.ok(step > 0, `invalid cron step: ${field}`);
      for (let v = min; v <= max; v += step) out.add(v);
      continue;
    }
    const num = Number(trimmed);
    assert.ok(Number.isInteger(num) && num >= min && num <= max, `unsupported cron token "${trimmed}" in "${field}"`);
    out.add(num);
  }
  return [...out].sort((a, b) => a - b);
}

function dailyTriggerSlotSet(cronExpr: string): { minutes: number[]; hours: number[]; slots: Set<string> } {
  const parts = cronExpr.trim().split(/\s+/);
  assert.equal(parts.length, 5, `expected 5-field cron expression, got "${cronExpr}"`);
  assert.equal(parts[2], "*", `expected day-of-month '*', got "${cronExpr}"`);
  assert.equal(parts[3], "*", `expected month '*', got "${cronExpr}"`);
  assert.equal(parts[4], "*", `expected day-of-week '*', got "${cronExpr}"`);

  const minutes = expandCronField(parts[0], 0, 59);
  const hours = expandCronField(parts[1], 0, 23);
  const slots = new Set<string>();
  for (const h of hours) {
    for (const m of minutes) {
      slots.add(`${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`);
    }
  }
  return { minutes, hours, slots };
}

function verifyEcosystemSchedules(): void {
  const ecosystem = require(join(repoRoot, "ecosystem.config.js")) as {
    apps: Array<{ name: string; cron_restart?: string }>;
  };

  const scheduleByName = new Map<string, string>();
  for (const app of ecosystem.apps) {
    if (app.cron_restart) {
      scheduleByName.set(app.name, app.cron_restart);
    }
  }

  const expectedFifteenMin: Record<string, string> = {
    "founding-sweep": "2,17,32,47 * * * *",
    "reconcile-processing": "6,21,36,51 * * * *",
    "reconcile-ai-images": "11,26,41,56 * * * *",
  };

  const quarterMinutes = new Set([0, 15, 30, 45]);
  const parsedFifteenMin = new Map<string, ReturnType<typeof dailyTriggerSlotSet>>();

  for (const [name, expectedExpr] of Object.entries(expectedFifteenMin)) {
    const actualExpr = scheduleByName.get(name);
    assert.equal(actualExpr, expectedExpr, `${name} must use staggered schedule "${expectedExpr}"`);

    const parsed = dailyTriggerSlotSet(actualExpr!);
    parsedFifteenMin.set(name, parsed);

    assert.equal(parsed.hours.length, 24, `${name} must run every hour`);
    assert.equal(parsed.minutes.length, 4, `${name} must fire 4 times per hour`);

    for (let i = 0; i < parsed.minutes.length; i++) {
      const curr = parsed.minutes[i];
      const next = parsed.minutes[(i + 1) % parsed.minutes.length];
      const delta = (next - curr + 60) % 60;
      assert.equal(delta, 15, `${name} must maintain exact 15-minute spacing (${curr} -> ${next})`);
      assert.ok(!quarterMinutes.has(curr), `${name} must never fire on quarter-hour minute :${String(curr).padStart(2, "0")}`);
    }
  }

  // Pairwise non-overlapping check across the 3 15-minute crons
  const fifteenNames = Object.keys(expectedFifteenMin);
  for (let i = 0; i < fifteenNames.length; i++) {
    for (let j = i + 1; j < fifteenNames.length; j++) {
      const a = fifteenNames[i];
      const b = fifteenNames[j];
      const slotsA = parsedFifteenMin.get(a)!.slots;
      const slotsB = parsedFifteenMin.get(b)!.slots;
      for (const slot of slotsA) {
        assert.ok(!slotsB.has(slot), `${a} and ${b} must never collide (both hit ${slot})`);
      }
    }
  }

  // Verify required anchor crons and ensure zero collisions with ANY other cron in ecosystem.config.js
  const expectedAnchors: Record<string, string> = {
    "renewal-reminders": "15 2 * * *",
    "trial-reminders": "15 3 * * *",
    "north-star-snapshot": "15 17 * * *",
    "cleanup-videos": "0 3 * * *",
    "media-cleanup": "30 3 * * *",
  };

  for (const [anchorName, expectedExpr] of Object.entries(expectedAnchors)) {
    assert.equal(
      scheduleByName.get(anchorName),
      expectedExpr,
      `${anchorName} schedule must remain "${expectedExpr}"`,
    );
  }

  for (const [otherName, otherExpr] of scheduleByName.entries()) {
    if (otherName in expectedFifteenMin) continue;
    const otherParsed = dailyTriggerSlotSet(otherExpr);
    for (const fifteenName of fifteenNames) {
      const fifteenSlots = parsedFifteenMin.get(fifteenName)!.slots;
      for (const slot of otherParsed.slots) {
        assert.ok(
          !fifteenSlots.has(slot),
          `${fifteenName} must not collide with ${otherName} (${otherExpr}) at ${slot}`,
        );
      }
    }
  }

  console.log("PASS [1/2] ecosystem.config.js staggers 15-min crons off :00/:15/:30/:45 with zero collisions across all PM2 crons");
}

async function verifyPlanConfigBatchAndCache(): Promise<void> {
  const tempDir = mkdtempSync(join(tmpdir(), "hero135-plan-config-"));
  const dbUrl = `file:${join(tempDir, "test.db")}`;
  process.env.DATABASE_URL = dbUrl;

  execFileSync("npx", ["prisma", "db", "push", "--skip-generate"], {
    cwd: repoRoot,
    env: { ...process.env, DATABASE_URL: dbUrl },
    stdio: "pipe",
  });

  const countingClient = new PrismaClient({
    datasourceUrl: dbUrl,
    log: [{ level: "query", emit: "event" }],
  });
  (globalThis as unknown as { prisma?: PrismaClient }).prisma = countingClient;

  let sqlQueryCount = 0;
  (countingClient as unknown as { $on: (ev: "query", cb: () => void) => void }).$on("query", () => {
    sqlQueryCount += 1;
  });

  const realFindMany = countingClient.siteConfig.findMany.bind(countingClient.siteConfig);
  const realFindUnique = countingClient.siteConfig.findUnique.bind(countingClient.siteConfig);

  let findManyCalls = 0;
  let findUniqueCalls = 0;
  let lastFindManyArgs: unknown = null;
  let artificialDelayMs = 0;
  let artificialError: Error | null = null;
  let throwSynchronously = false;

  (countingClient.siteConfig as unknown as { findMany: (...args: unknown[]) => unknown }).findMany = (
    ...args: unknown[]
  ) => {
    findManyCalls += 1;
    lastFindManyArgs = args[0];
    if (artificialError && throwSynchronously) {
      throw artificialError;
    }
    return (async () => {
      if (artificialDelayMs > 0) {
        await new Promise((r) => setTimeout(r, artificialDelayMs));
      }
      if (artificialError) {
        throw artificialError;
      }
      return await (realFindMany as (...a: unknown[]) => Promise<unknown>)(...args);
    })();
  };

  (countingClient.siteConfig as unknown as { findUnique: (...args: unknown[]) => unknown }).findUnique = (
    ...args: unknown[]
  ) => {
    findUniqueCalls += 1;
    return (realFindUnique as (...a: unknown[]) => unknown)(...args);
  };

  const resetCounters = () => {
    sqlQueryCount = 0;
    findManyCalls = 0;
    findUniqueCalls = 0;
  };

  try {
    const {
      PLAN_CONFIG_DB_KEYS,
      PLAN_CONFIG_DEFAULTS,
      PLAN_CONFIG_TTL_MS,
      getPlanConfig,
      invalidatePlanConfigCache,
    } = await import("../src/lib/plan-config");

    assert.equal(PLAN_CONFIG_DB_KEYS.length, 15, "PLAN_CONFIG_DB_KEYS must list all 15 plan_<tier>_<field> keys");
    assert.equal(new Set(PLAN_CONFIG_DB_KEYS).size, 15, "PLAN_CONFIG_DB_KEYS must not contain duplicates");
    assert.equal(PLAN_CONFIG_TTL_MS, 30_000, "PLAN_CONFIG_TTL_MS must be 30_000ms");

    // 2a. Cold call on empty SiteConfig table -> 1 findMany, 0 findUnique, exact defaults shape
    invalidatePlanConfigCache();
    resetCounters();
    const t0 = 1_700_000_000_000;
    const coldDefaults = await getPlanConfig({ now: t0 });

    assert.equal(findManyCalls, 1, "cold getPlanConfig() must issue exactly 1 siteConfig.findMany");
    assert.equal(findUniqueCalls, 0, "getPlanConfig() must issue 0 siteConfig.findUnique calls");
    assert.equal(sqlQueryCount, 1, "cold getPlanConfig() must execute 1 SQL SELECT");
    assert.deepEqual(
      lastFindManyArgs,
      {
        where: { key: { in: [...PLAN_CONFIG_DB_KEYS] } },
        select: { key: true, value: true },
      },
      "findMany must query exact PLAN_CONFIG_DB_KEYS and select { key, value }",
    );
    assert.deepEqual(coldDefaults, {
      free: {
        price: 0,
        name: PLAN_CONFIG_DEFAULTS.free_name,
        badge: null,
        tagline: PLAN_CONFIG_DEFAULTS.free_tagline,
        features: PLAN_CONFIG_DEFAULTS.free_features.split("|").map((s) => s.trim()).filter(Boolean),
      },
      pro: {
        price: Number(PLAN_CONFIG_DEFAULTS.pro_price),
        name: PLAN_CONFIG_DEFAULTS.pro_name,
        badge: PLAN_CONFIG_DEFAULTS.pro_badge,
        tagline: PLAN_CONFIG_DEFAULTS.pro_tagline,
        features: PLAN_CONFIG_DEFAULTS.pro_features.split("|").map((s) => s.trim()).filter(Boolean),
      },
      business: {
        price: Number(PLAN_CONFIG_DEFAULTS.business_price),
        name: PLAN_CONFIG_DEFAULTS.business_name,
        badge: null,
        tagline: PLAN_CONFIG_DEFAULTS.business_tagline,
        features: PLAN_CONFIG_DEFAULTS.business_features.split("|").map((s) => s.trim()).filter(Boolean),
      },
    });

    // Mutate returned object to ensure cached entry stays isolated
    coldDefaults.pro.features.push("caller-mutated-feature");

    // Seed custom values in DB while cache is still warm
    await countingClient.siteConfig.createMany({
      data: [
        { key: "plan_pro_price", value: "699" },
        { key: "plan_pro_badge", value: "   " },
        { key: "plan_business_tagline", value: "เอเจนซีแบบจัดเต็ม" },
        { key: "plan_business_features", value: "ฟีเจอร์ 1 | ฟีเจอร์ 2 | " },
      ],
    });

    // 2b. Warm calls within 30s TTL -> 0 DB queries and unmutated features
    resetCounters();
    const warm1 = await getPlanConfig({ now: t0 + 5_000 });
    const warm2 = await getPlanConfig({ now: t0 + PLAN_CONFIG_TTL_MS - 1 });
    assert.equal(findManyCalls, 0, "warm calls within TTL must issue 0 findMany calls");
    assert.equal(findUniqueCalls, 0, "warm calls within TTL must issue 0 findUnique calls");
    assert.equal(sqlQueryCount, 0, "warm calls within TTL must issue 0 SQL queries");
    assert.equal(warm1.pro.price, Number(PLAN_CONFIG_DEFAULTS.pro_price), "warm call returns cached price until TTL expires");
    assert.ok(!warm2.pro.features.includes("caller-mutated-feature"), "cached PlanConfig must be safe against caller mutation");

    // 2c. TTL expiration -> refetches with 1 findMany and reflects DB rows
    resetCounters();
    const afterTtl = await getPlanConfig({ now: t0 + PLAN_CONFIG_TTL_MS });
    assert.equal(findManyCalls, 1, "post-TTL call must issue 1 findMany");
    assert.equal(findUniqueCalls, 0, "post-TTL call must issue 0 findUnique");
    assert.equal(afterTtl.pro.price, 699, "post-TTL call reflects updated plan_pro_price");
    assert.equal(afterTtl.pro.badge, null, "whitespace-only plan_pro_badge clears default badge to null");
    assert.equal(afterTtl.business.tagline, "เอเจนซีแบบจัดเต็ม", "post-TTL call reflects updated tagline");
    assert.deepEqual(afterTtl.business.features, ["ฟีเจอร์ 1", "ฟีเจอร์ 2"], "post-TTL call trims and filters pipe-separated features");

    // 2d. Immediate refresh after invalidatePlanConfigCache()
    await countingClient.siteConfig.update({
      where: { key: "plan_pro_price" },
      data: { value: "799" },
    });
    resetCounters();
    const stillWarm = await getPlanConfig({ now: t0 + PLAN_CONFIG_TTL_MS + 1_000 });
    assert.equal(stillWarm.pro.price, 699, "before invalidation, warm cache still serves 699");
    assert.equal(findManyCalls, 0);

    invalidatePlanConfigCache();
    const refreshed = await getPlanConfig({ now: t0 + PLAN_CONFIG_TTL_MS + 1_000 });
    assert.equal(findManyCalls, 1, "read after invalidatePlanConfigCache() issues 1 findMany immediately");
    assert.equal(findUniqueCalls, 0);
    assert.equal(refreshed.pro.price, 799, "read after invalidatePlanConfigCache() immediately returns new DB value");

    // 2e. Concurrent cold calls deduplicate into a single in-flight findMany
    invalidatePlanConfigCache();
    artificialDelayMs = 40;
    resetCounters();
    const concurrentResults = await Promise.all(
      Array.from({ length: 12 }, () => getPlanConfig({ now: t0 + 100_000 })),
    );
    artificialDelayMs = 0;

    assert.equal(findManyCalls, 1, "12 concurrent cold calls must share 1 in-flight findMany");
    assert.equal(findUniqueCalls, 0, "concurrent cold calls must issue 0 findUnique");
    assert.equal(sqlQueryCount, 1, "12 concurrent cold calls must issue 1 SQL query");
    for (const item of concurrentResults) {
      assert.equal(item.pro.price, 799, "all concurrent callers receive the resolved DB PlanConfig");
    }

    // 2f. Fail-open fallback to PLAN_CONFIG_DEFAULTS when DB throws (async rejection & sync throw)
    invalidatePlanConfigCache();
    artificialDelayMs = 20;
    artificialError = new Error("SQLITE_BUSY: database is locked");
    resetCounters();
    const failedAsyncResults = await Promise.all(
      Array.from({ length: 5 }, () => getPlanConfig({ now: t0 + 200_000 })),
    );
    assert.equal(findManyCalls, 1, "concurrent calls during DB failure still deduplicate to 1 findMany attempt");
    assert.equal(findUniqueCalls, 0);
    for (const fallback of failedAsyncResults) {
      assert.equal(fallback.pro.price, Number(PLAN_CONFIG_DEFAULTS.pro_price), "DB rejection falls back to PLAN_CONFIG_DEFAULTS");
      assert.equal(fallback.pro.badge, PLAN_CONFIG_DEFAULTS.pro_badge);
    }

    // Sync throw resilience check
    artificialDelayMs = 0;
    throwSynchronously = true;
    resetCounters();
    const failedSyncResult = await getPlanConfig({ now: t0 + 200_500 });
    assert.equal(findManyCalls, 1, "sync throw invokes findMany once and fails open");
    assert.equal(failedSyncResult.pro.price, Number(PLAN_CONFIG_DEFAULTS.pro_price));

    // Recovery check: transient error was not cached, so next call immediately reads live DB
    artificialError = null;
    throwSynchronously = false;
    resetCounters();
    const recovered = await getPlanConfig({ now: t0 + 201_000 });
    assert.equal(findManyCalls, 1, "next call after transient DB error refetches live DB without waiting for TTL");
    assert.equal(recovered.pro.price, 799, "recovered call returns live DB config");

    // 2g. Admin settings route wires invalidatePlanConfigCache() in PATCH without adding non-route exports
    const adminRouteSource = readFileSync(join(repoRoot, "src/app/api/admin/settings/route.ts"), "utf8");
    assert.match(
      adminRouteSource,
      /import\s*\{\s*invalidatePlanConfigCache\s*\}\s*from\s*["']@\/lib\/plan-config["']/,
      "admin settings route must import invalidatePlanConfigCache",
    );
    assert.match(
      adminRouteSource,
      /export\s+async\s+function\s+PATCH[\s\S]*invalidatePlanConfigCache\(\)/,
      "admin settings PATCH handler must call invalidatePlanConfigCache()",
    );
    const exportMatches = [...adminRouteSource.matchAll(/export\s+(?:async\s+)?(?:function|const|let|var|class|type|interface)\s+(\w+)/g)]
      .map((m) => m[1]);
    assert.deepEqual(
      exportMatches,
      ["GET", "PATCH"],
      "admin settings route must export only GET and PATCH handlers for Next.js route-type safety",
    );

    console.log("PASS [2/2] getPlanConfig() batches 15 keys in 1 findMany, caches 30s, deduplicates cold bursts, fails open, and invalidates on admin save");
  } finally {
    await countingClient.$disconnect();
    rmSync(tempDir, { recursive: true, force: true });
  }
}

async function main(): Promise<void> {
  verifyEcosystemSchedules();
  await verifyPlanConfigBatchAndCache();
  console.log("ALL HERO-135 CHECKS PASSED");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
