import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { PrismaClient } from "@prisma/client";
import type { RemoteMediaReplicaVerifier } from "../src/lib/media-storage-r2";

const REPO_ROOT = process.cwd();
const FIXTURE_ROOT = mkdtempSync(join(tmpdir(), "hero-153-media-graph-"));
const DATABASE_URL = `file:${join(FIXTURE_ROOT, "hero-153.db")}`;
const NOW = new Date("2026-12-03T12:00:00.000Z");
const DAY_MS = 86_400_000;

process.env.DATABASE_URL = DATABASE_URL;
mkdirSync(join(FIXTURE_ROOT, "public", "renders"), { recursive: true });
mkdirSync(join(FIXTURE_ROOT, "stocks"), { recursive: true });
execFileSync(
  join(REPO_ROOT, "node_modules", ".bin", "prisma"),
  ["db", "push", "--skip-generate"],
  { cwd: REPO_ROOT, env: process.env, stdio: "pipe" },
);

function dateAtOffset(days: number): Date {
  return new Date(NOW.getTime() + days * DAY_MS);
}

function writeMedia(
  area: "renders" | "stocks",
  filename: string,
  mtime: Date,
  content: string,
): { absolutePath: string; sha256: string; sizeBytes: number; mtimeMs: number } {
  const root = area === "renders"
    ? join(FIXTURE_ROOT, "public", "renders")
    : join(FIXTURE_ROOT, "stocks");
  const absolutePath = join(root, filename);
  writeFileSync(absolutePath, content);
  utimesSync(absolutePath, mtime, mtime);
  return {
    absolutePath,
    sha256: createHash("sha256").update(content).digest("hex"),
    sizeBytes: Buffer.byteLength(content),
    mtimeMs: mtime.getTime(),
  };
}

function buildNestedObject(depth: number, leaf: unknown): unknown {
  let current: unknown = leaf;
  for (let i = 0; i < depth; i++) {
    current = { level: current };
  }
  return current;
}

class AlwaysVerifiedRemote implements RemoteMediaReplicaVerifier {
  calls = 0;

  async verifyReplica(): Promise<boolean> {
    this.calls++;
    return true;
  }
}

let prisma: PrismaClient | undefined;

async function main(): Promise<void> {
  const [
    prismaModule,
    cleanupModule,
    graphModule,
    evictionModule,
    storageModule,
  ] = await Promise.all([
    import("../src/lib/prisma"),
    import("../src/lib/media-cleanup"),
    import("../src/lib/media-reference-graph"),
    import("../src/lib/media-local-eviction"),
    import("../src/lib/media-storage"),
  ]);
  prisma = prismaModule.prisma;
  const {
    MAX_MEDIA_REFERENCE_DEPTH,
    collectCanonicalMediaRefs,
    getMediaCleanupPlan,
    mediaRootPaths,
  } = cleanupModule;
  const { buildMediaReferenceGraph } = graphModule;
  const { runLocalMediaEviction } = evictionModule;
  const { contentAddressedMediaIdentity } = storageModule;

  const roots = mediaRootPaths(FIXTURE_ROOT);
  const oldMtime = dateAtOffset(-25);

  // ── 1. Direct depth boundary checks on collectCanonicalMediaRefs ────────────
  assert.ok(
    MAX_MEDIA_REFERENCE_DEPTH >= 16,
    `expected MAX_MEDIA_REFERENCE_DEPTH >= 16 for Motion B-Roll nesting, got ${MAX_MEDIA_REFERENCE_DEPTH}`,
  );
  const boundaryFile = writeMedia("stocks", "depth-boundary.mp4", oldMtime, "boundary-bytes");
  const atLimit = collectCanonicalMediaRefs(
    buildNestedObject(MAX_MEDIA_REFERENCE_DEPTH, "/api/stocks/depth-boundary.mp4"),
    roots,
  );
  assert.equal(atLimit.errors.length, 0, "nesting at exact MAX_MEDIA_REFERENCE_DEPTH must succeed");
  assert.deepEqual(
    atLimit.refs.map((ref) => ref.key),
    ["stocks/depth-boundary.mp4"],
    "canonical media ref at exact depth limit must be extracted",
  );

  const overLimitByOne = collectCanonicalMediaRefs(
    buildNestedObject(MAX_MEDIA_REFERENCE_DEPTH + 1, "/api/stocks/depth-boundary.mp4"),
    roots,
  );
  assert.deepEqual(
    overLimitByOne.errors,
    ["media_reference_depth_exceeded"],
    "nesting at MAX_MEDIA_REFERENCE_DEPTH + 1 must fail closed",
  );
  assert.equal(overLimitByOne.refs.length, 0);

  const runaway = collectCanonicalMediaRefs(
    buildNestedObject(25, "/api/stocks/depth-boundary.mp4"),
    roots,
  );
  assert.deepEqual(
    runaway.errors,
    ["media_reference_depth_exceeded"],
    "runaway nesting (depth 25) must fail closed with media_reference_depth_exceeded",
  );
  assert.equal(runaway.refs.length, 0);

  // ── 2. Full graph + cleanup + eviction with Motion B-Roll & .fast-compat ───
  writeMedia("renders", "motion-final.mp4", oldMtime, "motion-final-bytes");
  writeMedia("stocks", "motion-sibling.mp4", oldMtime, "motion-sibling-bytes");
  writeMedia("stocks", "motion-item-icon.png", oldMtime, "motion-item-icon-bytes");
  writeMedia("stocks", "motion-deep-badge.png", oldMtime, "motion-deep-badge-bytes");

  // HERO-149 .fast-compat markers: live, expired, unreferenced orphan, and special chars
  writeMedia("stocks", "fast-compat-live.mp4", oldMtime, "fast-compat-live-bytes");
  writeMedia("stocks", "fast-compat-live.mp4.fast-compat", oldMtime, "");
  writeMedia("stocks", "hash#fast.mp4", oldMtime, "hash-fast-bytes");
  writeMedia("stocks", "hash#fast.mp4.fast-compat", oldMtime, "");

  const expiredFastCompat = writeMedia(
    "stocks",
    "fast-compat-expired.mp4",
    oldMtime,
    "fast-compat-expired-bytes",
  );
  writeMedia("stocks", "fast-compat-expired.mp4.fast-compat", oldMtime, "");
  writeMedia("stocks", "orphan-fast.mp4.fast-compat", oldMtime, "");

  await prisma.user.create({
    data: {
      id: "hero153-user",
      name: "HERO-153 User",
      email: "hero153@example.test",
      plan: "PRO",
    },
  });

  // Production-shaped Motion B-Roll VideoJob.outputJson reaching depth 10–12:
  // outputJson(0).editSnapshot(1).preview(2).config(3).bgVideos(4)[i](5)
  //   .motionTemplate(6).props(7).items(8)[j](9).nested(10).asset(11).src(12)
  const motionOutputJson = {
    videoUrl: "/api/renders/motion-final.mp4",
    editSnapshot: {
      preview: {
        config: {
          bgVideos: [
            {
              src: "/api/stocks/motion-sibling.mp4",
              motionTemplate: {
                id: "stat-list-v1",
                props: {
                  title: "Top 3 Stats",
                  items: [
                    {
                      label: "Retention",
                      value: "94%",
                      imageUrl: "/api/stocks/motion-item-icon.png", // depth 10
                      nested: {
                        asset: {
                          src: "/api/stocks/motion-deep-badge.png", // depth 12
                        },
                      },
                    },
                  ],
                },
              },
            },
            {
              src: "/api/stocks/fast-compat-live.mp4",
            },
            {
              src: "/api/stocks/hash%23fast.mp4",
            },
            {
              src: "/api/stocks/missing-fast.mp4",
            },
          ],
        },
      },
    },
  };

  await prisma.videoJob.createMany({
    data: [
      {
        id: "hero153-motion-live-job",
        userId: "hero153-user",
        status: "done",
        inputJson: "{}",
        outputJson: JSON.stringify(motionOutputJson),
        mediaExpiresAt: dateAtOffset(5),
      },
      {
        id: "hero153-fast-compat-expired-job",
        userId: "hero153-user",
        status: "done",
        inputJson: "{}",
        outputJson: JSON.stringify({
          editSnapshot: {
            preview: {
              config: {
                bgVideos: [{ src: "/api/stocks/fast-compat-expired.mp4" }],
              },
            },
          },
        }),
        mediaExpiresAt: dateAtOffset(-5),
      },
    ],
  });

  await prisma.generatedImage.create({
    data: {
      id: "hero153-already-fast-compat",
      userId: "hero153-user",
      prompt: "already-fast-compat",
      url: "/api/stocks/already.fast-compat",
      imageModel: "test",
    },
  });

  // Register expired stock clip as R2-verified in MediaObject so local eviction can evict it
  const remoteExpired = contentAddressedMediaIdentity(
    { area: "stocks", filename: "fast-compat-expired.mp4" },
    expiredFastCompat.sha256,
  );
  await prisma.mediaObject.create({
    data: {
      area: "stocks",
      filename: "fast-compat-expired.mp4",
      objectKey: "media/v1/stocks/fast-compat-expired.mp4",
      contentType: "video/mp4",
      sizeBytes: BigInt(expiredFastCompat.sizeBytes),
      sha256: expiredFastCompat.sha256,
      remoteFilename: remoteExpired.filename,
      remoteState: "verified",
      localState: "present",
      localMtimeMs: BigInt(expiredFastCompat.mtimeMs),
      lastVerifiedAt: NOW,
    },
  });

  const graph = await buildMediaReferenceGraph(NOW, { workspaceRoot: FIXTURE_ROOT });
  assert.deepEqual(
    graph.errors,
    [],
    `Motion B-Roll depth 10–12 and .fast-compat sidecars must yield 0 graphErrors: ${JSON.stringify(graph.errors)}`,
  );

  // Verify deep motionTemplate refs + sibling bgVideos + derived .fast-compat protection
  for (const protectedKey of [
    "renders/motion-final.mp4",
    "stocks/motion-sibling.mp4",
    "stocks/motion-item-icon.png",
    "stocks/motion-deep-badge.png",
    "stocks/fast-compat-live.mp4",
    "stocks/fast-compat-live.mp4.normalized",
    "stocks/fast-compat-live.mp4.fast-compat",
    "stocks/hash#fast.mp4",
    "stocks/hash#fast.mp4.fast-compat",
  ]) {
    assert.ok(graph.refs.has(protectedKey), `expected protected graph key ${protectedKey}`);
  }
  assert.deepEqual(
    graph.refs.get("stocks/fast-compat-live.mp4.fast-compat"),
    graph.refs.get("stocks/fast-compat-live.mp4"),
    ".fast-compat companion must inherit exact source protection",
  );
  assert.equal(
    graph.refs.has("stocks/already.fast-compat.fast-compat"),
    false,
    ".fast-compat companions must not be recursively derived",
  );
  assert.equal(
    graph.refs.has("stocks/already.fast-compat.normalized"),
    false,
    ".fast-compat companions must not derive .normalized markers",
  );

  // Cleanup plan: 0 graphErrors, live .fast-compat protected, expired + orphan .fast-compat eligible
  const plan = await getMediaCleanupPlan({
    cwd: FIXTURE_ROOT,
    now: NOW,
    olderThanDays: 3,
    includeStocks: true,
  });
  assert.deepEqual(plan.graphErrors, [], "cleanup plan must have 0 graphErrors");

  const candidateReasons = new Map(plan.candidates.map((c) => [c.key, c.reason]));
  for (const liveKey of [
    "renders/motion-final.mp4",
    "stocks/motion-sibling.mp4",
    "stocks/motion-item-icon.png",
    "stocks/motion-deep-badge.png",
    "stocks/fast-compat-live.mp4",
    "stocks/fast-compat-live.mp4.fast-compat",
    "stocks/hash#fast.mp4",
    "stocks/hash#fast.mp4.fast-compat",
  ]) {
    assert.equal(
      candidateReasons.has(liveKey),
      false,
      `live media/marker ${liveKey} must remain protected from cleanup`,
    );
  }
  assert.equal(
    candidateReasons.get("stocks/fast-compat-expired.mp4"),
    "all_references_expired",
    "expired stock clip must be eligible for cleanup/eviction",
  );
  assert.equal(
    candidateReasons.get("stocks/fast-compat-expired.mp4.fast-compat"),
    "all_references_expired",
    "expired stock .fast-compat sidecar must be eligible for cleanup alongside its parent",
  );
  assert.equal(
    candidateReasons.get("stocks/orphan-fast.mp4.fast-compat"),
    "unreferenced_14d",
    "old unreferenced .fast-compat sidecar must be eligible as unreferenced_14d",
  );

  // Missing inventory must categorize .fast-compat as derived (never primary/critical)
  const missingFastCompat = plan.missingInventory.find(
    (entry) => entry.key === "stocks/missing-fast.mp4.fast-compat",
  );
  assert.ok(missingFastCompat, "expected missing derived .fast-compat record");
  assert.equal(missingFastCompat.category, "derived");
  assert.equal(missingFastCompat.sourceKey, "stocks/missing-fast.mp4");

  // Local eviction: evicts verified expired stock clip cleanly without .fast-compat blocking or erroring
  const remote = new AlwaysVerifiedRemote();
  const evictionReport = await runLocalMediaEviction(plan, {
    mode: "apply",
    now: NOW,
    remote,
    maxObjects: 10,
    maxBytes: 10 * 1024 * 1024,
    env: {
      MEDIA_READ_MODE: "r2-local",
      MEDIA_LOCAL_EVICTION: "1",
      MEDIA_R2_DELETE: "0",
    },
  });
  assert.equal(evictionReport.errors, 0, "local eviction must complete with 0 errors");
  assert.equal(evictionReport.evicted.count, 1, "verified expired stock clip must be evicted");
  assert.equal(
    existsSync(expiredFastCompat.absolutePath),
    false,
    "evicted stock clip must be removed locally",
  );
  assert.ok(
    evictionReport.skipped.catalog_unverified >= 2,
    "0-byte .fast-compat markers must be skipped cleanly as catalog_unverified",
  );
  assert.equal(
    existsSync(join(FIXTURE_ROOT, "stocks", "fast-compat-live.mp4.fast-compat")),
    true,
    "live stock .fast-compat marker must remain intact on disk",
  );

  // ── 3. Excessive depth (> MAX_MEDIA_REFERENCE_DEPTH) still fails closed ────
  await prisma.videoJob.create({
    data: {
      id: "hero153-excessive-depth-job",
      userId: "hero153-user",
      status: "done",
      inputJson: "{}",
      outputJson: JSON.stringify(buildNestedObject(25, "/api/stocks/depth-boundary.mp4")),
      mediaExpiresAt: dateAtOffset(5),
    },
  });

  const failedGraph = await buildMediaReferenceGraph(NOW, { workspaceRoot: FIXTURE_ROOT });
  assert.ok(
    failedGraph.errors.some(
      (err) =>
        err.ownerKind === "video-job" &&
        err.ownerId === "hero153-excessive-depth-job" &&
        err.field === "outputJson" &&
        err.code === "media_reference_depth_exceeded",
    ),
    `excessive depth (25) must record media_reference_depth_exceeded: ${JSON.stringify(failedGraph.errors)}`,
  );

  const failedPlan = await getMediaCleanupPlan({
    cwd: FIXTURE_ROOT,
    now: NOW,
    olderThanDays: 3,
    includeStocks: true,
  });
  assert.equal(failedPlan.graphErrors.length, 1, "excessive depth must surface in plan.graphErrors");
  assert.equal(failedPlan.candidates.length, 0, "incomplete graph must fail closed with 0 candidates");

  await assert.rejects(
    runLocalMediaEviction(failedPlan, {
      mode: "dry-run",
      now: NOW,
      remote,
      env: {
        MEDIA_READ_MODE: "r2-local",
        MEDIA_LOCAL_EVICTION: "1",
        MEDIA_R2_DELETE: "0",
      },
    }),
    /media graph incomplete: 1 error\(s\)/,
    "local eviction must refuse to run when depth limit is exceeded",
  );

  // Suppress unused variable warning for boundaryFile
  assert.ok(existsSync(boundaryFile.absolutePath));

  console.log("PASS HERO-153 media graph depth & .fast-compat sidecar regression");
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    try {
      await prisma?.$disconnect();
    } finally {
      rmSync(FIXTURE_ROOT, { recursive: true, force: true });
    }
  });
