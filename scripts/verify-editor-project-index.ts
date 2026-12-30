import assert from "node:assert/strict";

/**
 * Proves that `findLastClip` (`src/lib/create-page.server.ts`) resolves via
 * the covering index `EditorProject_userId_status_createdAt_id_idx` without
 * opening the `EditorProject` table B-tree (avoiding multi-MB `draftJson`
 * overflow page reads) — both before and after SQLite `ANALYZE`.
 *
 * Runs against a throwaway SQLite database; see `verify:editor-project-index`.
 */

type PlanRow = { detail: string };

async function main() {
  assert(
    process.env.DATABASE_URL?.includes("editor-project-index"),
    "refusing to run against anything but the throwaway database",
  );

  const { prisma } = await import("../src/lib/prisma");

  await prisma.editorProject.deleteMany();
  await prisma.user.deleteMany();

  const userA = await prisma.user.create({
    data: { name: "ep-a", email: "editor-project-index-a@t.test" },
  });
  const userB = await prisma.user.create({
    data: { name: "ep-b", email: "editor-project-index-b@t.test" },
  });

  const finishedStatuses = ["post", "exporting", "exported"] as const;
  const bigDraft = JSON.stringify({ pad: "x".repeat(50_000) });
  const baseMs = Date.UTC(2026, 7, 1);

  const expectedFinishedIds: string[] = [];
  for (let i = 0; i < 60; i++) {
    const id = `proj-a-fin-${String(i).padStart(3, "0")}`;
    await prisma.editorProject.create({
      data: {
        id,
        userId: userA.id,
        status: finishedStatuses[i % finishedStatuses.length],
        draftJson: bigDraft,
        createdAt: new Date(baseMs + i * 60_000),
      },
    });
    expectedFinishedIds.push(id);
  }
  for (let i = 0; i < 40; i++) {
    await prisma.editorProject.create({
      data: {
        id: `proj-a-draft-${String(i).padStart(3, "0")}`,
        userId: userA.id,
        status: i % 2 === 0 ? "draft" : "archived",
        draftJson: bigDraft,
        createdAt: new Date(baseMs + (100 + i) * 60_000),
      },
    });
  }
  for (let i = 0; i < 20; i++) {
    await prisma.editorProject.create({
      data: {
        id: `proj-b-fin-${String(i).padStart(3, "0")}`,
        userId: userB.id,
        status: "exported",
        draftJson: bigDraft,
        createdAt: new Date(baseMs + (200 + i) * 60_000),
      },
    });
  }

  const checkPlan = async (label: string) => {
    const plan = await prisma.$queryRawUnsafe<PlanRow[]>(
      `EXPLAIN QUERY PLAN SELECT "id" FROM "EditorProject" WHERE ("userId" = ? AND "status" IN (?,?,?)) ORDER BY "createdAt" DESC LIMIT ?`,
      userA.id,
      "post",
      "exporting",
      "exported",
      20,
    );
    const details = plan.map((row) => row.detail).join(" | ");
    console.log(`[verify-editor-project-index] ${label}:`, details);

    assert(
      /USING COVERING INDEX EditorProject_userId_status_createdAt_id_idx/.test(details),
      `expected ${label} to use COVERING INDEX EditorProject_userId_status_createdAt_id_idx, got: ${details}`,
    );
    assert(
      !/SCAN .*EditorProject/i.test(details),
      `expected no table SCAN on EditorProject (${label}), got: ${details}`,
    );
  };

  // Production reality: SQLite without ANALYZE statistics.
  await checkPlan("findLastClip (before ANALYZE)");

  await prisma.$executeRawUnsafe(`ANALYZE`);
  await checkPlan("findLastClip (after ANALYZE)");

  // `resolveFirstClipProgress` (`src/lib/first-clip-path.server.ts:74`) also benefits.
  const progressPlan = await prisma.$queryRawUnsafe<PlanRow[]>(
    `EXPLAIN QUERY PLAN SELECT "status" FROM "EditorProject" WHERE ("userId" = ? AND "status" IN (?,?,?)) LIMIT ?`,
    userA.id,
    "post",
    "exporting",
    "exported",
    100,
  );
  const progressDetails = progressPlan.map((row) => row.detail).join(" | ");
  console.log("[verify-editor-project-index] resolveFirstClipProgress:", progressDetails);
  assert(
    /USING COVERING INDEX/.test(progressDetails),
    `expected resolveFirstClipProgress to use a covering index, got: ${progressDetails}`,
  );

  // Verify the actual Prisma query returns the exact 20 newest finished project IDs for userA.
  const rows = await prisma.editorProject.findMany({
    where: { userId: userA.id, status: { in: ["post", "exporting", "exported"] } },
    orderBy: { createdAt: "desc" },
    select: { id: true },
    take: 20,
  });
  assert.deepEqual(
    rows.map((r) => r.id),
    expectedFinishedIds.slice(-20).reverse(),
  );

  await prisma.editorProject.deleteMany();
  await prisma.user.deleteMany();
  await prisma.$disconnect();
  console.log("\n✅ EDITOR PROJECT COVERING INDEX CHECKS PASSED");
}

main().catch(async (e) => {
  console.error(e);
  const { prisma } = await import("../src/lib/prisma");
  await prisma.$disconnect();
  process.exit(1);
});
