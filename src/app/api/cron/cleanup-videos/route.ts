import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { stripe } from "@/lib/stripe";
import { activeRemotionBundleNames } from "@/app/api/videos/render/cancel-registry";
import { timingSafeStrEqual } from "@/lib/timing-safe-equal";
import { writeCronHeartbeat } from "@/lib/cron-heartbeat";
import {
  DEFAULT_TELEMETRY_RETENTION_BATCH_SIZE,
  DEFAULT_TELEMETRY_RETENTION_MAX_BATCHES,
  DEFAULT_TELEMETRY_RETENTION_MAX_DURATION_MS,
  DEFAULT_TELEMETRY_RETENTION_YIELD_MS,
  runChunkedIdSweep,
} from "@/lib/telemetry-retention";
import fs from "fs";
import path from "path";

export const runtime = "nodejs";

// PENDING payments older than this are auto-cancelled
const PENDING_MAX_AGE_MS = 2 * 60 * 60 * 1000; // 2 hours
const REMOTION_TMP_MAX_AGE_MS = 24 * 60 * 60 * 1000; // 24 hours; avoid active long renders
const TELEMETRY_RETENTION_MS = 90 * 24 * 60 * 60 * 1000; // keep last 90 days (DB-1)

function cleanupOldChildren(dir: string, maxAgeMs: number, excludeNames: Iterable<string> = []): number {
  let deleted = 0;
  const excludes = new Set(excludeNames);
  try {
    if (!fs.existsSync(dir)) return 0;
    const now = Date.now();
    for (const name of fs.readdirSync(dir)) {
      if (excludes.has(name)) continue;
      const child = path.join(dir, name);
      const stat = fs.statSync(child);
      if (now - stat.mtimeMs <= maxAgeMs) continue;
      fs.rmSync(child, { recursive: true, force: true });
      deleted++;
    }
  } catch (e) {
    console.error("[cron] Remotion tmp cleanup failed:", e);
  }
  return deleted;
}

// GET /api/cron/cleanup-videos
// Called by a daily cron for bounded operational housekeeping. Customer media
// retention is handled exclusively by the reviewed graph/quarantine pipeline.
// Protected by CRON_SECRET env variable — fails CLOSED if it's unset.
export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  const auth = req.headers.get("authorization");
  if (!secret || !timingSafeStrEqual(auth ?? "", `Bearer ${secret}`)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const now = new Date();
  const result = {
    pendingPaymentsCancelled: 0,
    remotionTmpDeleted: 0,
    telemetryEventsDeleted: 0,
    telemetryDedupeMarkersScrubbed: 0,
  };

  // ── 1. Expire stale PENDING payments (> 2 hours old) ───────────────────
  try {
    const stalePending = await prisma.payment.findMany({
      where: {
        status: "PENDING",
        createdAt: { lt: new Date(now.getTime() - PENDING_MAX_AGE_MS) },
      },
      select: { id: true, stripeSessionId: true },
    });

    for (const p of stalePending) {
      try {
        await stripe.checkout.sessions.expire(p.stripeSessionId);
      } catch { /* may already be expired on Stripe */ }
    }

    if (stalePending.length > 0) {
      const { count } = await prisma.payment.updateMany({
        where: { id: { in: stalePending.map(p => p.id) } },
        data: { status: "FAILED" },
      });
      result.pendingPaymentsCancelled = count;
      console.log(`[cron] Cancelled ${count} stale PENDING payments`);
    }
  } catch (e) {
    console.error("[cron] PENDING cleanup failed:", e);
  }

  // ── 2. Delete stale Remotion temp/cache files ─────────────────────────
  // Render route also cleans before each render, but the daily cron catches
  // stale bundles when no new render arrives for a while.
  result.remotionTmpDeleted = cleanupOldChildren(
    path.join(process.cwd(), ".tmp", "remotion"),
    REMOTION_TMP_MAX_AGE_MS,
    activeRemotionBundleNames(),
  );

  // ── 3. TelemetryEvent retention: keep last 90 days (DB-1 / HERO-150) ──────
  // Additive sweep for the largest table (~123k+ rows in prod). Server-owned dedupe
  // rows are durable exactly-once markers, so retain only a hashed, payload-free
  // marker after its 90-day measurement window closes. Ordinary event rows keep the
  // original deletion policy, executed in bounded 500-row batches with a brief yield
  // between batches so SQLite's writer lock never stalls concurrent web requests.
  // Fail-open — a retention error must not break the cleanup response.
  try {
    const cutoff = new Date(now.getTime() - TELEMETRY_RETENTION_MS);
    const sweepOpts = {
      batchSize: DEFAULT_TELEMETRY_RETENTION_BATCH_SIZE,
      yieldMs: DEFAULT_TELEMETRY_RETENTION_YIELD_MS,
      maxBatches: DEFAULT_TELEMETRY_RETENTION_MAX_BATCHES,
      maxDurationMs: DEFAULT_TELEMETRY_RETENTION_MAX_DURATION_MS,
    };

    const scrubSummary = await runChunkedIdSweep(
      async (limit) => {
        const rows = await prisma.telemetryEvent.findMany({
          where: {
            createdAt: { lt: cutoff },
            dedupeKey: { not: null },
            OR: [
              { userId: { not: null } },
              { sessionId: { not: null } },
              { path: { not: null } },
              { step: { not: null } },
              { status: { not: null } },
              { durationMs: { not: null } },
              { value: { not: null } },
              { properties: { not: null } },
            ],
          },
          select: { id: true },
          orderBy: { createdAt: "asc" },
          take: limit,
        });
        return rows.map((row) => row.id);
      },
      async (ids) => {
        const { count } = await prisma.telemetryEvent.updateMany({
          where: {
            id: { in: ids },
            dedupeKey: { not: null },
          },
          data: {
            userId: null,
            sessionId: null,
            path: null,
            step: null,
            status: null,
            durationMs: null,
            value: null,
            properties: null,
          },
        });
        return count;
      },
      sweepOpts,
    );
    result.telemetryDedupeMarkersScrubbed = scrubSummary.totalAffected;

    const deleteSummary = await runChunkedIdSweep(
      async (limit) => {
        const rows = await prisma.telemetryEvent.findMany({
          where: {
            createdAt: { lt: cutoff },
            dedupeKey: null,
          },
          select: { id: true },
          orderBy: { createdAt: "asc" },
          take: limit,
        });
        return rows.map((row) => row.id);
      },
      async (ids) => {
        const { count } = await prisma.telemetryEvent.deleteMany({
          where: {
            id: { in: ids },
            dedupeKey: null,
          },
        });
        return count;
      },
      sweepOpts,
    );
    result.telemetryEventsDeleted = deleteSummary.totalAffected;
    if (deleteSummary.totalAffected > 0 || deleteSummary.hasMore) {
      console.log(
        `[cron] Deleted ${deleteSummary.totalAffected} TelemetryEvent rows older than 90 days ` +
          `(batches=${deleteSummary.batchesRun}, maxBatchMs=${deleteSummary.maxBatchMs}, stopped=${deleteSummary.stoppedReason})`,
      );
    }
  } catch (e) {
    console.error("[cron] TelemetryEvent retention sweep failed:", e);
  }

  writeCronHeartbeat("cleanup-videos");
  return NextResponse.json(result);
}
