/**
 * HERO-150: Bounded chunked SQLite retention sweep helpers for `TelemetryEvent`.
 *
 * Unbounded `DELETE FROM TelemetryEvent WHERE createdAt < ?` holds SQLite's single
 * writer lock across all 7 indexes for 9+ seconds when thousands of rows expire at
 * once, stalling concurrent web requests (`siteConfig.findMany`, `coupon.findUnique`,
 * etc.). Selecting small ID batches ordered by `createdAt ASC`, mutating by primary
 * key (`id IN (...)`), and yielding briefly between batches caps every individual
 * write lock to tens of milliseconds while draining backlogs safely across runs.
 */

export const DEFAULT_TELEMETRY_RETENTION_BATCH_SIZE = 500;
export const DEFAULT_TELEMETRY_RETENTION_YIELD_MS = 25;
export const DEFAULT_TELEMETRY_RETENTION_MAX_BATCHES = 100;
export const DEFAULT_TELEMETRY_RETENTION_MAX_DURATION_MS = 30_000;

export interface ChunkedBatchSweepOptions {
  /** Max rows selected and mutated per SQLite write statement (default 500). */
  batchSize?: number;
  /** Event-loop / writer-lock yield delay between batches in ms (default 25). */
  yieldMs?: number;
  /** Max batches per invocation so huge backlogs drain across runs (default 100). */
  maxBatches?: number;
  /** Max total wall-clock budget in ms per invocation (default 30_000). */
  maxDurationMs?: number;
  /** Clock override for deterministic tests. */
  now?: () => number;
  /** Sleep override for deterministic tests. */
  sleep?: (ms: number) => Promise<void>;
}

export interface ChunkedBatchSweepResult {
  totalAffected: number;
  batchesRun: number;
  hasMore: boolean;
  stoppedReason: "exhausted" | "max_batches" | "time_budget";
  maxBatchMs: number;
}

const defaultSleep = (ms: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });

function clampPositiveInt(value: number | undefined, fallback: number, min: number, max: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(value)));
}

export async function runChunkedIdSweep(
  selectBatchIds: (limit: number) => Promise<string[]>,
  mutateBatchIds: (ids: string[]) => Promise<number>,
  opts: ChunkedBatchSweepOptions = {},
): Promise<ChunkedBatchSweepResult> {
  const batchSize = clampPositiveInt(opts.batchSize, DEFAULT_TELEMETRY_RETENTION_BATCH_SIZE, 1, 5_000);
  const yieldMs = clampPositiveInt(opts.yieldMs, DEFAULT_TELEMETRY_RETENTION_YIELD_MS, 0, 5_000);
  const maxBatches = clampPositiveInt(opts.maxBatches, DEFAULT_TELEMETRY_RETENTION_MAX_BATCHES, 1, 10_000);
  const maxDurationMs = clampPositiveInt(
    opts.maxDurationMs,
    DEFAULT_TELEMETRY_RETENTION_MAX_DURATION_MS,
    1,
    300_000,
  );
  const now = opts.now ?? Date.now;
  const sleep = opts.sleep ?? defaultSleep;

  const startedAt = now();
  let totalAffected = 0;
  let batchesRun = 0;
  let maxBatchMs = 0;

  while (true) {
    if (batchesRun > 0 && now() - startedAt >= maxDurationMs) {
      return {
        totalAffected,
        batchesRun,
        hasMore: true,
        stoppedReason: "time_budget",
        maxBatchMs,
      };
    }
    if (batchesRun >= maxBatches) {
      return {
        totalAffected,
        batchesRun,
        hasMore: true,
        stoppedReason: "max_batches",
        maxBatchMs,
      };
    }

    const ids = await selectBatchIds(batchSize);
    if (ids.length === 0) {
      return {
        totalAffected,
        batchesRun,
        hasMore: false,
        stoppedReason: "exhausted",
        maxBatchMs,
      };
    }

    const batchStart = now();
    const affected = await mutateBatchIds(ids);
    const batchMs = Math.max(0, now() - batchStart);
    if (batchMs > maxBatchMs) maxBatchMs = batchMs;

    totalAffected += affected;
    batchesRun += 1;

    // Fewer rows than requested means no backlog remains; also break defensively if
    // a batch mutated 0 rows so a stale predicate can never spin infinitely.
    if (ids.length < batchSize || affected === 0) {
      return {
        totalAffected,
        batchesRun,
        hasMore: false,
        stoppedReason: "exhausted",
        maxBatchMs,
      };
    }

    if (batchesRun < maxBatches && now() - startedAt < maxDurationMs && yieldMs > 0) {
      await sleep(yieldMs);
    }
  }
}

export interface TelemetryEventRetentionClient {
  telemetryEvent: {
    findMany: (args: {
      where: Record<string, unknown>;
      select: { id: true };
      orderBy: { createdAt: "asc" };
      take: number;
    }) => Promise<Array<{ id: string }>>;
    updateMany: (args: {
      where: Record<string, unknown>;
      data: Record<string, null>;
    }) => Promise<{ count: number }>;
    deleteMany: (args: {
      where: Record<string, unknown>;
    }) => Promise<{ count: number }>;
  };
}

export interface TelemetryRetentionSweepSummary {
  scrubbed: ChunkedBatchSweepResult;
  deleted: ChunkedBatchSweepResult;
}

/**
 * Reusable chunked 90-day `TelemetryEvent` retention sweep for tests and scripts:
 * 1. Scrubs payload fields off expired durable `dedupeKey` markers in bounded batches.
 * 2. Deletes expired non-dedupe rows (`dedupeKey: null`) in bounded batches.
 */
export async function sweepExpiredTelemetryEvents(
  client: TelemetryEventRetentionClient,
  cutoff: Date,
  opts: ChunkedBatchSweepOptions = {},
): Promise<TelemetryRetentionSweepSummary> {
  const scrubbed = await runChunkedIdSweep(
    async (limit) => {
      const rows = await client.telemetryEvent.findMany({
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
      const { count } = await client.telemetryEvent.updateMany({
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
    opts,
  );

  const deleted = await runChunkedIdSweep(
    async (limit) => {
      const rows = await client.telemetryEvent.findMany({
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
      const { count } = await client.telemetryEvent.deleteMany({
        where: {
          id: { in: ids },
          dedupeKey: null,
        },
      });
      return count;
    },
    opts,
  );

  return { scrubbed, deleted };
}
