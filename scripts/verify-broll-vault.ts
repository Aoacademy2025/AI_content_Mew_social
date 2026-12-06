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
import { detectContentProfile } from "../src/lib/broll-profile";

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

// 6. Vault generic-modifier & subject-domain guards prevent cross-domain mismatches (e.g. corgi/pancakes on ecommerce queries)
const noisyAssets: VaultAssetRecord[] = [
  {
    id: "v-corgi",
    slug: "lifestyle-16",
    kind: "still",
    category: "thai-lifestyle",
    titleEn: "Happy corgi dog running joyfully across sunlit green park lawn",
    titleTh: "สุนัขคอร์กี้น่ารักวิ่งเล่นบนสนามหญ้าแสงเย็น",
    tags: "หมา,สัตว์เลี้ยง,น่ารัก,ความสุข,สวนสาธารณะ,dog,corgi,pet,happy,park",
    mood: "bright",
    r2Key: "broll-vault/stills/thai-lifestyle/lifestyle-16.jpg",
    thumbR2Key: "broll-vault/thumbs/thai-lifestyle/lifestyle-16.webp",
    width: 1080,
    height: 1920,
    durationSec: null,
    sourceModel: "chatgpt-gpt-image",
    embeddingJson: null,
    usageCount: 0,
  },
  {
    id: "v-pancake",
    slug: "food-25",
    kind: "still",
    category: "food-cafe",
    titleEn: "Golden honey pouring over fluffy pancake breakfast stack in cafe",
    titleTh: "เทน้ำผึ้งสีทองเหนียวข้นลงบนแพนเค้กนุ่มฟู",
    tags: "อาหารเช้า,แพนเค้ก,น้ำผึ้ง,คาเฟ่,pancake,breakfast,cafe,honey",
    mood: "warm",
    r2Key: "broll-vault/stills/food-cafe/food-25.jpg",
    thumbR2Key: "broll-vault/thumbs/food-cafe/food-25.webp",
    width: 1080,
    height: 1920,
    durationSec: null,
    sourceModel: "chatgpt-gpt-image",
    embeddingJson: null,
    usageCount: 0,
  },
  {
    id: "v-office",
    slug: "biz-office-01",
    kind: "still",
    category: "thai-business",
    titleEn: "Modern Bangkok startup office warm daylight",
    titleTh: "ออฟฟิศธุรกิจไทยบรรยากาศอบอุ่นแสงเช้า",
    tags: "ออฟฟิศ,ธุรกิจ,office,business,warm,home",
    mood: "warm",
    r2Key: "broll-vault/stills/thai-business/biz-office-01.jpg",
    thumbR2Key: "broll-vault/thumbs/thai-business/biz-office-01.webp",
    width: 1080,
    height: 1920,
    durationSec: null,
    sourceModel: "chatgpt-gpt-image",
    embeddingJson: null,
    usageCount: 0,
  },
];

assert.deepEqual(
  scoreVaultAssets({
    assets: noisyAssets,
    query: "happy customer opening package home unboxing",
    kind: "still",
  }),
  [],
  "ecommerce unboxing query must never match corgi, pancake, or pure-modifier overlap",
);
assert.deepEqual(
  scoreVaultAssets({
    assets: noisyAssets,
    query: "happy warm home",
    kind: "still",
  }),
  [],
  "purely generic modifier words alone must not trigger a Vault hit",
);
assert.equal(
  scoreVaultAssets({
    assets: noisyAssets,
    query: "corgi dog playing in park",
    kind: "still",
  })[0]?.asset.slug,
  "lifestyle-16",
);
assert.equal(
  scoreVaultAssets({
    assets: noisyAssets,
    query: "cafe pancake honey breakfast",
    kind: "still",
  })[0]?.asset.slug,
  "food-25",
);

// 7. E-commerce Thai words ("ร้านค้า", "แพ็กของ", "พัสดุ") route to business_finance rather than travel_food
assert.equal(
  detectContentProfile("ร้านค้าออนไลน์ไทย แพ็กของใส่กล่องพัสดุจัดส่งไว เพิ่มลูกค้าซื้อซ้ำ"),
  "business_finance",
);
assert.equal(
  detectContentProfile("พาเที่ยวคาเฟ่ ร้านกาแฟ และร้านอาหารบรรยากาศดีในเมือง"),
  "travel_food",
);

console.log("verify-broll-vault: ALL PASS");
