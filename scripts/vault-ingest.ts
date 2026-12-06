/**
 * Hero AI Curated B-roll Vault Ingestion CLI
 *
 * Designed for Mew's ChatGPT / Codex CLI batch image generation workflow
 * (and optional I2V `.mp4` video loops):
 *
 *   1. Generate 9:16 images (or videos) using prompts from `data/vault-prompts-starter.json`
 *      and save each file as `<id>.jpg` / `<id>.png` / `<id>.webp` / `<id>.mp4`
 *      inside a staging folder (e.g. `.tmp/vault-staging/`).
 *   2. Dry-run to validate matching files & dimensions:
 *      npx tsx scripts/vault-ingest.ts --dir .tmp/vault-staging --dry-run
 *   3. Normalize to crisp 1080x1920 + 360x640 WebP thumb, upload to R2 (`broll-vault/`),
 *      and upsert into Prisma `BrollVaultAsset`:
 *      npx tsx scripts/vault-ingest.ts --dir .tmp/vault-staging --source-model chatgpt-gpt-image
 */

import "dotenv/config";
import fs from "node:fs";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { PrismaClient } from "@prisma/client";
import sharp from "sharp";
import { getFfmpegPath } from "../src/lib/ffmpeg-path";
import { r2StorageConfigFromEnv } from "../src/lib/media-storage-r2";
import { buildVaultR2Keys, type VaultAssetKind } from "../src/lib/broll-vault";

const execFileAsync = promisify(execFile);

type ManifestItem = {
  id: string;
  category: string;
  titleTh: string;
  titleEn: string;
  tags: string;
  mood?: string;
  prompt?: string;
};

type ManifestFile = {
  items: ManifestItem[];
};

function parseArgs(argv: string[]) {
  const args: Record<string, string | boolean> = {};
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (!token.startsWith("--")) continue;
    const key = token.slice(2);
    const next = argv[i + 1];
    if (!next || next.startsWith("--")) {
      args[key] = true;
    } else {
      args[key] = next;
      i++;
    }
  }
  return {
    manifest: String(args.manifest || "data/vault-prompts-starter.json"),
    dir: String(args.dir || ".tmp/vault-staging"),
    sourceModel: String(args["source-model"] || "chatgpt-gpt-image"),
    dryRun: Boolean(args["dry-run"]),
    skipEmbeddings: Boolean(args["skip-embeddings"]),
  };
}

function findMediaFile(dir: string, id: string): { filePath: string; kind: VaultAssetKind } | null {
  const videoExts = [".mp4", ".mov", ".webm"];
  const imageExts = [".jpg", ".jpeg", ".png", ".webp"];
  for (const ext of videoExts) {
    const candidate = path.join(dir, `${id}${ext}`);
    if (fs.existsSync(candidate)) return { filePath: candidate, kind: "video" };
  }
  for (const ext of imageExts) {
    const candidate = path.join(dir, `${id}${ext}`);
    if (fs.existsSync(candidate)) return { filePath: candidate, kind: "still" };
  }
  // Also search one level of category subdirectories (<dir>/<category>/<id>.<ext>)
  if (fs.existsSync(dir)) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const sub = path.join(dir, entry.name);
      for (const ext of [...videoExts, ...imageExts]) {
        const candidate = path.join(sub, `${id}${ext}`);
        if (fs.existsSync(candidate)) {
          return { filePath: candidate, kind: videoExts.includes(ext) ? "video" : "still" };
        }
      }
    }
  }
  return null;
}

async function normalizeStill(_ffmpeg: string, src: string, outJpg: string, outThumb: string) {
  await sharp(src)
    .rotate()
    .resize(1080, 1920, { fit: "cover", position: "attention" })
    .jpeg({ quality: 90, mozjpeg: true })
    .toFile(outJpg);
  await sharp(outJpg)
    .resize(360, 640, { fit: "cover" })
    .webp({ quality: 80 })
    .toFile(outThumb);
}

async function normalizeVideo(ffmpeg: string, src: string, outMp4: string, outThumb: string): Promise<number> {
  await execFileAsync(ffmpeg, [
    "-y", "-i", src,
    "-t", "10",
    "-an",
    "-vf", "scale=1080:1920:force_original_aspect_ratio=increase:flags=lanczos:out_range=tv,crop=1080:1920",
    "-c:v", "libx264", "-preset", "veryfast", "-crf", "20",
    "-pix_fmt", "yuv420p",
    "-color_range", "tv", "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709",
    "-r", "30", "-g", "30", "-keyint_min", "30", "-bf", "0", "-vsync", "cfr",
    "-movflags", "+faststart",
    outMp4,
  ]);
  const tmpFrame = `${outThumb}.frame.jpg`;
  await execFileAsync(ffmpeg, [
    "-y", "-ss", "0.5", "-i", outMp4, "-vframes", "1",
    "-q:v", "2",
    tmpFrame,
  ]);
  await sharp(tmpFrame)
    .resize(360, 640, { fit: "cover" })
    .webp({ quality: 80 })
    .toFile(outThumb);
  try { fs.unlinkSync(tmpFrame); } catch {}
  return 5.0;
}

async function computeGeminiEmbedding(text: string): Promise<string | null> {
  const key = (process.env.GEMINI_SERVER_KEY ?? "").trim();
  if (!key) return null;
  try {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/text-embedding-004:embedContent?key=${encodeURIComponent(key)}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content: { parts: [{ text }] } }),
        signal: AbortSignal.timeout(15_000),
      },
    );
    if (!res.ok) return null;
    const data = (await res.json()) as { embedding?: { values?: number[] } };
    const values = data.embedding?.values;
    if (!Array.isArray(values) || values.length === 0) return null;
    return JSON.stringify(values);
  } catch {
    return null;
  }
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const manifestPath = path.resolve(opts.manifest);
  const stagingDir = path.resolve(opts.dir);

  if (!fs.existsSync(manifestPath)) {
    throw new Error(`Manifest not found: ${manifestPath}`);
  }
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8")) as ManifestFile;
  const items = manifest.items ?? [];
  console.log(`[vault-ingest] manifest=${manifestPath} (${items.length} items) dir=${stagingDir} dryRun=${opts.dryRun}`);

  const matched = items
    .map((item) => ({ item, media: findMediaFile(stagingDir, item.id) }))
    .filter((entry): entry is { item: ManifestItem; media: { filePath: string; kind: VaultAssetKind } } => Boolean(entry.media));

  console.log(`[vault-ingest] matched ${matched.length}/${items.length} assets in ${stagingDir}`);
  if (matched.length === 0) {
    console.log("[vault-ingest] nothing to ingest yet. Save generated files as <id>.jpg/.png/.mp4 in the staging dir and rerun.");
    return;
  }

  if (opts.dryRun) {
    for (const { item, media } of matched) {
      const keys = buildVaultR2Keys({ kind: media.kind, category: item.category, slug: item.id });
      console.log(`  DRY-RUN ${item.id} (${media.kind}) -> ${keys.r2Key} [${media.filePath}]`);
    }
    return;
  }

  const ffmpeg = getFfmpegPath();
  const r2Cfg = r2StorageConfigFromEnv(process.env, "write");
  const s3 = new S3Client({
    region: "auto",
    endpoint: r2Cfg.endpoint,
    forcePathStyle: true,
    credentials: {
      accessKeyId: r2Cfg.accessKeyId,
      secretAccessKey: r2Cfg.secretAccessKey,
    },
  });
  const prisma = new PrismaClient();
  const workDir = path.join(process.cwd(), ".tmp", "vault-ingest-work");
  fs.mkdirSync(workDir, { recursive: true });

  let okCount = 0;
  try {
    for (const { item, media } of matched) {
      const keys = buildVaultR2Keys({ kind: media.kind, category: item.category, slug: item.id });
      const outMain = path.join(workDir, `${item.id}.${media.kind === "video" ? "mp4" : "jpg"}`);
      const outThumb = path.join(workDir, `${item.id}.webp`);

      let durationSec: number | null = null;
      if (media.kind === "video") {
        durationSec = await normalizeVideo(ffmpeg, media.filePath, outMain, outThumb);
      } else {
        await normalizeStill(ffmpeg, media.filePath, outMain, outThumb);
      }

      const contentType = media.kind === "video" ? "video/mp4" : "image/jpeg";
      await s3.send(new PutObjectCommand({
        Bucket: r2Cfg.bucket,
        Key: keys.r2Key,
        Body: fs.readFileSync(outMain),
        ContentType: contentType,
        CacheControl: "public, max-age=31536000, immutable",
      }));
      await s3.send(new PutObjectCommand({
        Bucket: r2Cfg.bucket,
        Key: keys.thumbR2Key,
        Body: fs.readFileSync(outThumb),
        ContentType: "image/webp",
        CacheControl: "public, max-age=31536000, immutable",
      }));

      const embeddingJson = opts.skipEmbeddings
        ? null
        : await computeGeminiEmbedding(`${item.titleEn} ${item.titleTh} ${item.tags} ${item.category}`);

      await prisma.brollVaultAsset.upsert({
        where: { slug: item.id },
        create: {
          slug: item.id,
          kind: media.kind,
          category: item.category,
          titleEn: item.titleEn,
          titleTh: item.titleTh,
          tags: item.tags,
          mood: item.mood ?? "neutral",
          r2Key: keys.r2Key,
          thumbR2Key: keys.thumbR2Key,
          width: 1080,
          height: 1920,
          durationSec,
          sourceModel: opts.sourceModel,
          embeddingJson,
          active: true,
        },
        update: {
          kind: media.kind,
          category: item.category,
          titleEn: item.titleEn,
          titleTh: item.titleTh,
          tags: item.tags,
          mood: item.mood ?? "neutral",
          r2Key: keys.r2Key,
          thumbR2Key: keys.thumbR2Key,
          durationSec,
          sourceModel: opts.sourceModel,
          ...(embeddingJson ? { embeddingJson } : {}),
          active: true,
        },
      });
      okCount++;
      console.log(`  OK ${item.id} (${media.kind}) -> r2://${r2Cfg.bucket}/${keys.r2Key}`);
    }
  } finally {
    await prisma.$disconnect();
  }
  console.log(`[vault-ingest] completed ${okCount}/${matched.length} assets.`);
}

main().catch((err) => {
  console.error("[vault-ingest] failed:", err);
  process.exit(1);
});
