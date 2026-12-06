import type { Prisma, PrismaClient } from "@prisma/client";
import {
  FOUNDING_STYLE_BATCH,
  FOUNDING_STYLE_ITEMS,
  validateFoundingStyleSeed,
} from "@/lib/style-community-seed-data";

export type StyleCommunitySeedDb = PrismaClient | Prisma.TransactionClient;

/**
 * Idempotently insert the Founding Style Batch and any missing Founding items
 * without importing `"server-only"` so both server runtime and `npx tsx prisma/seed.ts`
 * execute the exact same logic. Never overwrites existing rows.
 */
export async function seedFoundingStyleCommunity(
  db: StyleCommunitySeedDb,
  now: Date = new Date(),
): Promise<{ batchId: string; insertedCount: number }> {
  validateFoundingStyleSeed();

  let batch = await db.styleBatch.findUnique({
    where: { slug: FOUNDING_STYLE_BATCH.slug },
    select: { id: true },
  });
  if (!batch) {
    batch = await db.styleBatch.create({
      data: {
        slug: FOUNDING_STYLE_BATCH.slug,
        title: FOUNDING_STYLE_BATCH.title,
        tagline: FOUNDING_STYLE_BATCH.tagline,
        status: FOUNDING_STYLE_BATCH.status,
        publishedAt: now,
      },
      select: { id: true },
    });
  }

  const existing = await db.styleCommunityItem.findMany({
    select: { slug: true },
  });
  const existingSlugs = new Set(existing.map((row) => row.slug));

  let insertedCount = 0;
  for (const item of FOUNDING_STYLE_ITEMS) {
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
        batchId: batch.id,
        publishedAt: item.status === "published" ? now : null,
      },
    });
    insertedCount += 1;
  }

  return { batchId: batch.id, insertedCount };
}
