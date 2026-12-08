/**
 * Pure matching, scoring, and R2 key helpers for Hero AI's Curated B-roll Vault.
 * Zero I/O — unit-tested directly by `scripts/verify-broll-vault.ts`.
 */

export type VaultAssetKind = "video" | "still";

export type VaultAssetRecord = {
  id: string;
  slug: string;
  kind: VaultAssetKind;
  category: string;
  titleEn: string;
  titleTh: string;
  tags: string;
  mood: string;
  r2Key: string;
  thumbR2Key: string;
  width: number;
  height: number;
  durationSec: number | null;
  sourceModel: string;
  embeddingJson: string | null;
  usageCount: number;
};

export type ScoredVaultMatch = {
  asset: VaultAssetRecord;
  score: number;
  numericId: number;
};

export const BROLL_VAULT_R2_PREFIX = "broll-vault";
export const BROLL_VAULT_MIN_SCORE = 0.22;

const SAFE_SLUG = /^[a-z0-9][a-z0-9_-]{1,80}$/;

export function buildVaultR2Keys(input: {
  kind: VaultAssetKind;
  category: string;
  slug: string;
}): { r2Key: string; thumbR2Key: string } {
  const cat = input.category.trim().toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-|-$/g, "") || "general";
  const slug = input.slug.trim().toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/^-|-$/g, "");
  if (!SAFE_SLUG.test(slug)) {
    throw new Error(`Invalid vault slug: "${input.slug}"`);
  }
  const folder = input.kind === "video" ? "videos" : "stills";
  const ext = input.kind === "video" ? "mp4" : "jpg";
  return {
    r2Key: `${BROLL_VAULT_R2_PREFIX}/${folder}/${cat}/${slug}.${ext}`,
    thumbR2Key: `${BROLL_VAULT_R2_PREFIX}/thumbs/${cat}/${slug}.webp`,
  };
}

export function vaultNumericId(slug: string): number {
  let hash = 0;
  for (let i = 0; i < slug.length; i++) {
    hash = ((hash << 5) - hash + slug.charCodeAt(i)) | 0;
  }
  return 70_000_000 + (Math.abs(hash) % 9_000_000);
}

const EN_STOPWORDS = new Set([
  "a", "an", "the", "of", "in", "on", "at", "to", "for", "with", "and", "or",
  "by", "from", "is", "are", "was", "were", "be", "into", "over", "under", "shot",
  "close", "up", "closeup", "video", "photo", "image", "vertical", "portrait",
]);

/** Extract normalized English words and Thai substrings/tags for bilingual matching. */
export function extractBilingualTerms(text: string): { en: string[]; th: string[] } {
  const lower = text.toLowerCase();
  const enMatches = lower.match(/[a-z0-9]{2,}/g) ?? [];
  const en = Array.from(new Set(enMatches.filter((t) => !EN_STOPWORDS.has(t))));

  // Split Thai chunks by punctuation/spaces so compound tags & phrases match cleanly.
  const thChunks = lower
    .split(/[\s,;|/•·()\[\]"'?!.:-]+/)
    .map((s) => s.trim())
    .filter((s) => /[\u0E00-\u0E7F]{2,}/.test(s));
  const th = Array.from(new Set(thChunks));
  return { en, th };
}

/** A plain plural folds onto its singular so "servers" finds "server". */
function singularEn(word: string): string {
  return word.length > 3 && word.endsWith("s") && !word.endsWith("ss") ? word.slice(0, -1) : word;
}

/** The Latin words of a text. Matching goes word by word, never inside a longer word:
 * "pot" must not find "spotless", and the tag "AI" must not find "contains". */
function latinWords(text: string): string[] {
  return (text.toLowerCase().match(/[a-z0-9]+/g) ?? []).map(singularEn);
}

/** Shortest Thai narration fragment that may match a title on its own. Thai has no word
 * boundaries, so a two-letter fragment such as "ใน" sits inside almost every title. */
const MIN_THAI_CHUNK_MATCH_CHARS = 4;

export function cosineSimilarity(a: readonly number[], b: readonly number[]): number {
  if (a.length === 0 || a.length !== b.length) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom > 0 ? dot / denom : 0;
}

export function parseEmbedding(raw: string | null | undefined): number[] | null {
  if (!raw) return null;
  try {
    const arr = JSON.parse(raw) as unknown;
    if (!Array.isArray(arr) || arr.length === 0) return null;
    if (!arr.every((v) => typeof v === "number" && Number.isFinite(v))) return null;
    return arr as number[];
  } catch {
    return null;
  }
}

const GENERIC_VAULT_MODIFIERS = new Set([
  "happy", "smile", "smiling", "joyful", "joyfully", "warm", "bright", "light",
  "sunlit", "morning", "evening", "daylight", "night", "clean", "modern", "minimal",
  "natural", "aesthetic", "cinematic", "soft", "home", "house", "room", "indoor",
  "outdoor", "table", "desk", "counter", "hand", "hands", "holding", "person",
  "people", "woman", "man", "young", "thai", "thailand", "bangkok", "asian",
  "ความสุข", "น่ารัก", "อบอุ่น", "สว่าง", "แสงเช้า", "แสงเย็น", "บ้าน", "โต๊ะ",
  "คนไทย", "ผู้หญิง", "ผู้ชาย",
]);

const BROAD_CONTEXT_VAULT_TERMS = new Set([
  "unboxing", "parcel", "parcels", "package", "packages", "packaging", "box", "boxes",
  "online", "customer", "customers", "business", "shop", "store", "product", "products",
  "order", "orders", "delivery", "shipping", "ecommerce", "recommend", "recommending", "satisfied",
]);

const PET_EN_RE = /\b(?:dog|dogs|corgi|puppy|cat|cats|kitten|pet|pets)\b/i;
const PET_TH_RE = /หมา|สุนัข|คอร์กี้|แมว|สัตว์เลี้ยง/;
const FOOD_EN_RE = /\b(?:food|drink|coffee|cafe|tea|latte|barista|bakery|pastry|dessert|cake|pancake|honey|meal|dish|cooking|chef|kitchen|restaurant)\b/i;
const FOOD_TH_RE = /อาหาร|กิน|กาแฟ|คาเฟ่|ชา|เบเกอรี่|ขนม|เค้ก|แพนเค้ก|น้ำผึ้ง|ครัว|เชฟ|ร้านอาหาร/;

export function scoreVaultAssets(input: {
  assets: readonly VaultAssetRecord[];
  query: string;
  subtitleText?: string;
  kind?: VaultAssetKind;
  mood?: string;
  queryEmbedding?: readonly number[] | null;
  excludeIds?: ReadonlySet<string>;
  minScore?: number;
  limit?: number;
}): ScoredVaultMatch[] {
  const minScore = input.minScore ?? BROLL_VAULT_MIN_SCORE;
  const limit = Math.max(1, Math.min(20, input.limit ?? 5));
  const combinedQuery = `${input.query} ${input.subtitleText ?? ""}`.trim();
  const queryTerms = extractBilingualTerms(combinedQuery);
  const queryLower = combinedQuery.toLowerCase();
  const desiredMood = (input.mood ?? "").trim().toLowerCase();
  const queryWantsPets = PET_EN_RE.test(queryLower) || PET_TH_RE.test(queryLower);
  const queryWantsFood = FOOD_EN_RE.test(queryLower) || FOOD_TH_RE.test(queryLower);
  const specificEnTerms = queryTerms.en.filter((t) => !GENERIC_VAULT_MODIFIERS.has(t));
  const focalEnTerms = specificEnTerms.filter((t) => !BROAD_CONTEXT_VAULT_TERMS.has(t));
  const queryLatinPhrase = ` ${latinWords(combinedQuery).join(" ")} `;
  // `query` says what the window should SHOW; the narration only names the topic. When a
  // search phrase exists, the picture must show its subject words — a topic tag found in the
  // narration is never enough by itself.
  const visualTerms = Array.from(new Set(
    extractBilingualTerms(input.query).en
      .filter((t) => !GENERIC_VAULT_MODIFIERS.has(t))
      .map(singularEn),
  ));

  const scored: ScoredVaultMatch[] = [];
  for (const asset of input.assets) {
    if (input.kind && asset.kind !== input.kind) continue;
    if (input.excludeIds?.has(asset.id) || input.excludeIds?.has(asset.slug)) continue;

    const tagList = asset.tags
      .split(",")
      .map((t) => t.trim().toLowerCase())
      .filter(Boolean);
    const haystack = `${asset.titleEn} ${asset.titleTh} ${asset.tags} ${asset.category}`.toLowerCase();
    const assetWords = new Set(latinWords(haystack));

    const assetIsPet = PET_EN_RE.test(haystack) || PET_TH_RE.test(haystack);
    if (assetIsPet && !queryWantsPets) continue;
    if (asset.category === "food-cafe" && !queryWantsFood) continue;

    // 1. Lexical & bilingual tag overlap (works with zero external embedding call)
    let tagHits = 0;
    let specificHits = 0;
    for (const tag of tagList) {
      const tagLatin = latinWords(tag);
      const tagFound = tagLatin.length > 0
        ? queryLatinPhrase.includes(` ${tagLatin.join(" ")} `)
        : queryLower.includes(tag);
      if (tag.length >= 2 && tagFound) {
        tagHits += 1;
        if (!GENERIC_VAULT_MODIFIERS.has(tag)) specificHits += 1;
      }
    }
    let enHits = 0;
    let focalEnHits = 0;
    for (const tok of queryTerms.en) {
      if (assetWords.has(singularEn(tok))) {
        enHits += 1;
        if (!GENERIC_VAULT_MODIFIERS.has(tok)) {
          specificHits += 1;
          if (!BROAD_CONTEXT_VAULT_TERMS.has(tok)) focalEnHits += 1;
        }
      }
    }
    let thHits = 0;
    for (const chunk of queryTerms.th) {
      if (chunk.length >= MIN_THAI_CHUNK_MATCH_CHARS && haystack.includes(chunk)) {
        thHits += 1;
        if (!GENERIC_VAULT_MODIFIERS.has(chunk)) specificHits += 1;
      }
    }

    const totalQueryUnits = Math.max(1, queryTerms.en.length + queryTerms.th.length);
    const lexicalCoverage = Math.min(1, (enHits + thHits * 1.4 + tagHits * 1.6) / (totalQueryUnits + 1.5));

    // 2. Optional semantic embedding similarity
    let semanticScore = 0;
    if (input.queryEmbedding && input.queryEmbedding.length > 0) {
      const assetEmbedding = parseEmbedding(asset.embeddingJson);
      if (assetEmbedding && assetEmbedding.length === input.queryEmbedding.length) {
        semanticScore = Math.max(0, cosineSimilarity(input.queryEmbedding, assetEmbedding));
      }
    }

    // Never match purely on generic adjectives/nouns ("happy", "home", "light") without domain specificity.
    if (semanticScore === 0 && specificHits === 0) continue;
    // When focal English subject terms exist (e.g. "thank", "you", "card" in "thank you card parcel"),
    // refuse a lexical-only hit that only matched broad setting words like "parcel".
    if (semanticScore === 0 && thHits === 0 && focalEnTerms.length > 0 && focalEnHits === 0) continue;

    if (semanticScore === 0 && visualTerms.length > 0) {
      const shown = visualTerms.filter((t) => assetWords.has(t)).length;
      if (shown < Math.min(2, visualTerms.length)) continue;
    }

    let score = semanticScore > 0
      ? semanticScore * 0.65 + lexicalCoverage * 0.35
      : lexicalCoverage;

    // 3. Mild mood bonus & LRU diversity penalty so fresh clips rotate naturally
    if (desiredMood && asset.mood.toLowerCase() === desiredMood) {
      score += 0.05;
    }
    const lruBonus = 0.03 / (1 + Math.max(0, asset.usageCount) * 0.15);
    score = Math.min(1, score + lruBonus);

    if (semanticScore === 0 && thHits === 0 && enHits === 1 && score < Math.max(minScore, 0.30)) continue;

    if (score >= minScore) {
      scored.push({
        asset,
        score: Math.round(score * 1000) / 1000,
        numericId: vaultNumericId(asset.slug),
      });
    }
  }

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return a.asset.usageCount - b.asset.usageCount;
  });

  return scored.slice(0, limit);
}
