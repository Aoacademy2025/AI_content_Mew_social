// Read-only local aggregate. Usage:
// node --import ./scripts/register-server-only-node.mjs --import tsx scripts/hero-181-follow-up-outcomes.ts --database /path/to/local.db --cohort-start 2026-11-01 --as-of 2026-12-13
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { measureFollowUpOutcomes } from "../src/lib/editor-follow-up-outcomes";

function arg(name: string): string | undefined {
  const at = process.argv.indexOf(name);
  return at < 0 ? undefined : process.argv[at + 1];
}

async function main() {
  const database = arg("--database");
  const cohortStart = arg("--cohort-start");
  const asOf = arg("--as-of");
  if (!database || !existsSync(database) || !cohortStart || !asOf) {
    throw new Error("Supply an existing local --database file, --cohort-start and --as-of dates");
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(cohortStart) || !/^\d{4}-\d{2}-\d{2}$/.test(asOf)) throw new Error("Dates must be YYYY-MM-DD (UTC)");
  const cohortStartMs = Date.parse(`${cohortStart}T00:00:00Z`);
  const asOfMs = Date.parse(`${asOf}T23:59:59.999Z`);
  if (!Number.isFinite(cohortStartMs) || !Number.isFinite(asOfMs) || cohortStartMs >= asOfMs) throw new Error("Invalid date window");
  process.env.DATABASE_URL = `file:${resolve(database)}`;
  const [{ prisma }, { getSubscriptionNorthStarEvidence }] = await Promise.all([
    import("../src/lib/prisma"), import("../src/lib/subscription-north-star.server"),
  ]);
  try {
    const evidence = await getSubscriptionNorthStarEvidence(new Date(asOfMs));
    const rows = evidence.payerIds.size ? await prisma.videoJob.findMany({
      where: {
        userId: { in: [...evidence.payerIds] }, projectId: { not: null },
        type: { in: ["create", "export"] }, status: "done", finishedAt: { lte: new Date(asOfMs) },
      },
      select: { userId: true, projectId: true, type: true, finishedAt: true },
    }) : [];
    const counts = measureFollowUpOutcomes({
      jobs: rows.filter((row) => row.projectId && row.finishedAt).map((row) => ({
        userId: row.userId, projectId: row.projectId!, type: row.type, finishedAt: row.finishedAt!.getTime(),
      })),
      payerIds: evidence.payerIds,
      mapcPayerIds: evidence.creatorIds,
      cohortStartMs, asOfMs,
    });
    console.log(JSON.stringify({
      cohortStart, asOf, ...counts,
      definitions: "UTC inclusive dates. Current active cash payers; first export per payer is the anchor. New-project completion requires a later preview and first export on a distinct project. Each window includes only mature anchors. Preview-to-export and MAPC are separate.",
      limitation: "Local observational counts only; current payer eligibility can differ from historical eligibility. Missing finishedAt rows are excluded. No pilot or causal estimate.",
    }, null, 2));
  } finally { await prisma.$disconnect(); }
}

void main().catch((error) => { console.error(error instanceof Error ? error.message : "local outcome report failed"); process.exitCode = 1; });
