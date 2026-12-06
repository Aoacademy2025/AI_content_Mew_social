import assert from "node:assert/strict";
import {
  buildVaultR2Keys,
  cosineSimilarity,
  extractBilingualTerms,
  scoreVaultAssets,
  vaultNumericId,
  type VaultAssetRecord,
} from "../src/lib/broll-vault";
import {
  buildFocalCropFilter,
  parseVisionFocusX,
  providerQualityRank,
} from "../src/lib/broll-source-quality";
import {
  parseVisionFocusMap,
  parseVisionRerankResponse,
} from "../src/lib/vision-rerank-parse";

// 1. Vault R2 key layout
assert.deepEqual(
  buildVaultR2Keys({ kind: "still", category: "thai-business", slug: "thai-biz-01" }),
  {
    r2Key: "broll-vault/stills/thai-business/thai-biz-01.jpg",
    thumbR2Key: "broll-vault/thumbs/thai-business/thai-biz-01.webp",
  },
);
assert.deepEqual(
  buildVaultR2Keys({ kind: "video", category: "Skincare Product!", slug: "skincare-01" }),
  {
    r2Key: "broll-vault/videos/skincare-product/skincare-01.mp4",
    thumbR2Key: "broll-vault/thumbs/skincare-product/skincare-01.webp",
  },
);
assert.throws(() => buildVaultR2Keys({ kind: "still", category: "x", slug: "a" }));
assert.ok(vaultNumericId("thai-biz-01") >= 70_000_000);

// 2. Bilingual extraction & Vault scoring
const terms = extractBilingualTerms("เจ้าของร้านออนไลน์แพ็กพัสดุ thai business parcels");
assert.ok(terms.en.includes("parcels"));
assert.ok(terms.th.length >= 1);

const sampleAssets: VaultAssetRecord[] = [
  {
    id: "v1",
    slug: "thai-biz-01",
    kind: "still",
    category: "thai-business",
    titleEn: "Thai online shop owner packing shipping parcels",
    titleTh: "เจ้าของร้านออนไลน์ไทยแพ็กกล่องพัสดุ",
    tags: "ขายของออนไลน์,แพ็กของ,พัสดุ,ecommerce,parcels",
    mood: "bright",
    r2Key: "broll-vault/stills/thai-business/thai-biz-01.jpg",
    thumbR2Key: "broll-vault/thumbs/thai-business/thai-biz-01.webp",
    width: 1080,
    height: 1920,
    durationSec: null,
    sourceModel: "chatgpt-gpt-image",
    embeddingJson: JSON.stringify([0.9, 0.1, 0.0]),
    usageCount: 0,
  },
  {
    id: "v2",
    slug: "skincare-01",
    kind: "still",
    category: "skincare-product",
    titleEn: "Unbranded amber skincare dropper bottle on travertine stone",
    titleTh: "ขวดเซรั่มแก้วสีอำพันบนหินทราเวอร์ทีน",
    tags: "สกินแคร์,เซรั่ม,skincare,serum,beauty",
    mood: "minimal",
    r2Key: "broll-vault/stills/skincare-product/skincare-01.jpg",
    thumbR2Key: "broll-vault/thumbs/skincare-product/skincare-01.webp",
    width: 1080,
    height: 1920,
    durationSec: null,
    sourceModel: "chatgpt-gpt-image",
    embeddingJson: JSON.stringify([0.0, 0.95, 0.1]),
    usageCount: 3,
  },
];

const bizHits = scoreVaultAssets({
  assets: sampleAssets,
  query: "ecommerce parcels",
  subtitleText: "วันนี้ขายของออนไลน์แพ็กพัสดุส่งลูกค้า",
  kind: "still",
});
assert.equal(bizHits[0]?.asset.slug, "thai-biz-01");
assert.ok(bizHits[0].score > 0.4);

// Exclude already-used asset
const excludedHits = scoreVaultAssets({
  assets: sampleAssets,
  query: "ecommerce parcels",
  subtitleText: "ขายของออนไลน์",
  kind: "still",
  excludeIds: new Set(["v1"]),
});
assert.equal(excludedHits.length, 0);

// Cosine similarity check
assert.ok(cosineSimilarity([1, 0], [1, 0]) > 0.999);
assert.equal(cosineSimilarity([1, 0], [0, 1]), 0);

// 3. Smart Subject-Aware 16:9 -> 9:16 focal crop filter
assert.equal(buildFocalCropFilter(1080, 1920, 0.5), null, "already portrait returns null");
assert.equal(
  buildFocalCropFilter(1920, 1080, 0.5),
  "crop=606:1080:656:0,scale=1080:1920:flags=lanczos:out_range=tv,scale=trunc(iw/2)*2:trunc(ih/2)*2",
);
assert.equal(
  buildFocalCropFilter(1920, 1080, 0.0),
  "crop=606:1080:0:0,scale=1080:1920:flags=lanczos:out_range=tv,scale=trunc(iw/2)*2:trunc(ih/2)*2",
);
assert.equal(
  buildFocalCropFilter(1920, 1080, 1.0),
  "crop=606:1080:1314:0,scale=1080:1920:flags=lanczos:out_range=tv,scale=trunc(iw/2)*2:trunc(ih/2)*2",
);
assert.equal(parseVisionFocusX(-0.5), 0);
assert.equal(parseVisionFocusX(1.8), 1);
assert.equal(parseVisionFocusX("bad"), 0.5);

// 4. Provider quality tiebreak order
assert.ok(providerQualityRank("vault") > providerQualityRank("pexels"));
assert.ok(providerQualityRank("pexels") === providerQualityRank("coverr"));
assert.ok(providerQualityRank("coverr") > providerQualityRank("pixabay"));

// 5. Vision re-rank parser supports both legacy string picks and {pick, focusX} objects
const mixedJson = '{"S0":"B","S1":{"pick":"A","focusX":0.25},"S2":"NONE"}';
assert.deepEqual(parseVisionRerankResponse(mixedJson), { S0: "B", S1: "A", S2: "NONE" });
assert.deepEqual(parseVisionFocusMap(mixedJson), { S1: 0.25 });

console.log("verify-broll-vault: ALL PASS");
