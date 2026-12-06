import "server-only";

import fs from "node:fs";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { Readable } from "node:stream";
import { GetObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { prisma } from "@/lib/prisma";
import { r2StorageConfigFromEnv, type R2CredentialRole } from "@/lib/media-storage-r2";
import {
  buildVaultR2Keys,
  scoreVaultAssets,
  type ScoredVaultMatch,
  type VaultAssetKind,
  type VaultAssetRecord,
} from "@/lib/broll-vault";

const VAULT_CACHE_TTL_MS = 5 * 60_000;
let cachedAssets: { loadedAt: number; rows: VaultAssetRecord[] } | null = null;

function createVaultS3Client(role: R2CredentialRole) {
  const cfg = r2StorageConfigFromEnv(process.env, role);
  const client = new S3Client({
    region: "auto",
    endpoint: cfg.endpoint,
    forcePathStyle: true,
    credentials: {
      accessKeyId: cfg.accessKeyId,
      secretAccessKey: cfg.secretAccessKey,
    },
    maxAttempts: cfg.maxAttempts,
  });
  return { client, bucket: cfg.bucket };
}

export function isBrollVaultR2Configured(role: R2CredentialRole = "read"): boolean {
  try {
    r2StorageConfigFromEnv(process.env, role);
    return true;
  } catch {
    return false;
  }
}

export function invalidateBrollVaultCache(): void {
  cachedAssets = null;
}

let starterSeedAttempted = false;

async function seedStarterVaultIfEmpty(): Promise<void> {
  if (starterSeedAttempted) return;
  starterSeedAttempted = true;
  if (!isBrollVaultR2Configured("read")) return;
  const manifestPath = path.join(process.cwd(), "data", "vault-prompts-starter.json");
  if (!fs.existsSync(manifestPath)) return;
  try {
    const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8")) as {
      items?: Array<{ id: string; category: string; titleTh: string; titleEn: string; tags: string; mood?: string }>;
    };
    const items = manifest.items ?? [];
    if (items.length === 0) return;
    for (const item of items) {
      const keys = buildVaultR2Keys({ kind: "still", category: item.category, slug: item.id });
      await prisma.brollVaultAsset.upsert({
        where: { slug: item.id },
        create: {
          slug: item.id,
          kind: "still",
          category: item.category,
          titleEn: item.titleEn,
          titleTh: item.titleTh,
          tags: item.tags,
          mood: item.mood ?? "neutral",
          r2Key: keys.r2Key,
          thumbR2Key: keys.thumbR2Key,
          width: 1080,
          height: 1920,
          durationSec: null,
          sourceModel: "codex-chatgpt-image",
          active: true,
        },
        update: {},
      });
    }
  } catch {
    // Non-fatal: fail open if starter manifest cannot be seeded.
  }
}

async function loadActiveVaultAssets(): Promise<VaultAssetRecord[]> {
  const now = Date.now();
  if (cachedAssets && now - cachedAssets.loadedAt < VAULT_CACHE_TTL_MS) {
    return cachedAssets.rows;
  }
  try {
    let rows = await prisma.brollVaultAsset.findMany({
      where: { active: true },
      orderBy: [{ usageCount: "asc" }, { createdAt: "desc" }],
      take: 1_500,
    });
    if (rows.length === 0) {
      await seedStarterVaultIfEmpty();
      rows = await prisma.brollVaultAsset.findMany({
        where: { active: true },
        orderBy: [{ usageCount: "asc" }, { createdAt: "desc" }],
        take: 1_500,
      });
    }
    const normalized: VaultAssetRecord[] = rows.map((row) => ({
      id: row.id,
      slug: row.slug,
      kind: row.kind === "video" ? "video" : "still",
      category: row.category,
      titleEn: row.titleEn,
      titleTh: row.titleTh,
      tags: row.tags,
      mood: row.mood,
      r2Key: row.r2Key,
      thumbR2Key: row.thumbR2Key,
      width: row.width,
      height: row.height,
      durationSec: row.durationSec,
      sourceModel: row.sourceModel,
      embeddingJson: row.embeddingJson,
      usageCount: row.usageCount,
    }));
    cachedAssets = { loadedAt: now, rows: normalized };
    return normalized;
  } catch {
    // Fail open if the table hasn't been pushed yet on a dev DB — never break stock fetch.
    return [];
  }
}

export async function searchBrollVault(input: {
  query: string;
  subtitleText?: string;
  kind?: VaultAssetKind;
  mood?: string;
  excludeIds?: ReadonlySet<string>;
  minScore?: number;
  limit?: number;
}): Promise<ScoredVaultMatch[]> {
  if (process.env.BROLL_VAULT_DISABLED === "1") return [];
  const assets = await loadActiveVaultAssets();
  if (assets.length === 0) return [];
  return scoreVaultAssets({
    assets,
    query: input.query,
    subtitleText: input.subtitleText,
    kind: input.kind,
    mood: input.mood,
    excludeIds: input.excludeIds,
    minScore: input.minScore,
    limit: input.limit,
  });
}

/**
 * Materialize a curated Vault asset from local shared cache or Cloudflare R2
 * into `destPath`. Local cache lives under `public/stocks/vault/` so repeated
 * renders across users reuse the exact normalized file with zero network I/O.
 */
export async function materializeVaultAsset(
  asset: Pick<VaultAssetRecord, "id" | "slug" | "kind" | "r2Key">,
  destPath: string,
): Promise<boolean> {
  const ext = asset.kind === "video" ? "mp4" : "jpg";
  const cacheDir = path.join(process.cwd(), "public", "stocks", "vault");
  const cachePath = path.join(cacheDir, `${asset.slug}.${ext}`);

  fs.mkdirSync(cacheDir, { recursive: true });
  fs.mkdirSync(path.dirname(destPath), { recursive: true });

  if (!fs.existsSync(cachePath) || fs.statSync(cachePath).size <= 1_500) {
    if (!isBrollVaultR2Configured("read")) return false;
    const { client, bucket } = createVaultS3Client("read");
    const tmp = `${cachePath}.${process.pid}.${Date.now()}.part`;
    try {
      const response = await client.send(new GetObjectCommand({
        Bucket: bucket,
        Key: asset.r2Key,
      }));
      if (!response.Body) return false;
      const nodeStream = response.Body instanceof Readable
        ? response.Body
        : Readable.fromWeb(response.Body.transformToWebStream() as Parameters<typeof Readable.fromWeb>[0]);
      await pipeline(nodeStream, fs.createWriteStream(tmp));
      if (!fs.existsSync(tmp) || fs.statSync(tmp).size <= 1_500) {
        try { fs.unlinkSync(tmp); } catch {}
        return false;
      }
      fs.renameSync(tmp, cachePath);
    } catch (error) {
      try { if (fs.existsSync(tmp)) fs.unlinkSync(tmp); } catch {}
      console.warn(`[broll-vault] failed to download ${asset.r2Key}:`, error instanceof Error ? error.message : error);
      return false;
    }
  }

  if (path.resolve(cachePath) !== path.resolve(destPath)) {
    fs.copyFileSync(cachePath, destPath);
  }

  // Increment usageCount asynchronously for LRU rotation; never block rendering.
  prisma.brollVaultAsset
    .update({ where: { id: asset.id }, data: { usageCount: { increment: 1 } } })
    .catch(() => {});

  return true;
}

export async function uploadVaultObjectToR2(input: {
  r2Key: string;
  localFilePath: string;
  contentType: string;
}): Promise<void> {
  const { client, bucket } = createVaultS3Client("write");
  const body = fs.readFileSync(input.localFilePath);
  await client.send(new PutObjectCommand({
    Bucket: bucket,
    Key: input.r2Key,
    Body: body,
    ContentType: input.contentType,
    CacheControl: "public, max-age=31536000, immutable",
  }));
}
