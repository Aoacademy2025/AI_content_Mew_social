import type { Prisma, PrismaClient } from "@prisma/client";
import {
  STYLE_BATCH_1,
  STYLE_BATCH_1_ITEMS,
  validateStyleBatch1Seed,
} from "@/lib/style-community-batch1-data";
import type { StyleCommunitySeedItem } from "@/lib/style-community-contract";
import {
  FOUNDING_STYLE_BATCH,
  FOUNDING_STYLE_ITEMS,
  validateFoundingStyleSeed,
} from "@/lib/style-community-seed-data";

export type StyleCommunitySeedDb = PrismaClient | Prisma.TransactionClient;

async function ensureStyleBatchRow(
  db: StyleCommunitySeedDb,
  spec: { slug: string; title: string; tagline: string; status: "published" },
  now: Date,
): Promise<string> {
  const existing = await db.styleBatch.findUnique({
    where: { slug: spec.slug },
    select: { id: true },
  });
  if (existing) return existing.id;

  const created = await db.styleBatch.create({
    data: {
      slug: spec.slug,
      title: spec.title,
      tagline: spec.tagline,
      status: spec.status,
      publishedAt: now,
    },
    select: { id: true },
  });
  return created.id;
}

/**
 * Idempotently insert the Founding Style Batch (42 items) and Style Batch #1 (8 items)
 * without importing `"server-only"` so both server runtime and `npx tsx prisma/seed.ts`
 * execute the exact same logic. Never overwrites existing rows.
 */
export async function seedFoundingStyleCommunity(
  db: StyleCommunitySeedDb,
  now: Date = new Date(),
): Promise<{ batchId: string; insertedCount: number }> {
  validateFoundingStyleSeed();
  validateStyleBatch1Seed();

  const [foundingBatchId, batch1Id, existing] = await Promise.all([
    ensureStyleBatchRow(db, FOUNDING_STYLE_BATCH, now),
    ensureStyleBatchRow(db, STYLE_BATCH_1, now),
    db.styleCommunityItem.findMany({ select: { slug: true } }),
  ]);

  const existingSlugs = new Set(existing.map((row) => row.slug));

  const batches: ReadonlyArray<{ batchId: string; items: readonly StyleCommunitySeedItem[] }> = [
    { batchId: foundingBatchId, items: FOUNDING_STYLE_ITEMS },
    { batchId: batch1Id, items: STYLE_BATCH_1_ITEMS },
  ];

  let insertedCount = 0;
  for (const group of batches) {
    for (const item of group.items) {
      if (existingSlugs.has(item.slug)) continue;
      await db.styleCommunityItem.create({
        data: {
          slug: item.slug,
          kind: item.kind,
          subKind: item.subKind,
          status: item.status,
          version: item.version,
          thaiTitle: item.thaiTitle,
          tagline: item.tagline,
          accessTier: item.accessTier,
          resourceBadge: item.resourceBadge,
          hasExternalProviderCost: item.hasExternalProviderCost,
          presentationMode: item.presentationMode,
          techniquesJson: JSON.stringify(item.techniques),
          contentCategoriesJson: JSON.stringify(item.contentCategories),
          fitTagsJson: JSON.stringify(item.fitTags),
          recipeJson: JSON.stringify(item.recipe),
          anatomyJson: JSON.stringify(item.anatomy),
          starterScriptBlueprintJson: item.starterScriptBlueprint
            ? JSON.stringify(item.starterScriptBlueprint)
            : null,
          constituentSlugsJson: JSON.stringify(item.constituentSlugs),
          previewVideoUrl: item.previewVideoUrl,
          previewPosterUrl: item.previewPosterUrl,
          featured: item.featured,
          sortOrder: item.sortOrder,
          batchId: group.batchId,
          publishedAt: item.status === "published" ? now : null,
        },
      });
      existingSlugs.add(item.slug);
      insertedCount += 1;
    }
  }

  return { batchId: foundingBatchId, insertedCount };
}
