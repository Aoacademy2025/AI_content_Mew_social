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
import { assignBrollWindows } from "../src/lib/broll-coverage";
import { planMotionSceneForWindow } from "../src/lib/motion-broll-catalog";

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

// 8. Broad setting/domain terms (e.g. "parcel") never match without focal English subject overlap
const courierAsset: VaultAssetRecord = {
  id: "v-courier",
  slug: "thai-biz-12",
  kind: "still",
  category: "thai-business",
  titleEn: "Friendly Thai delivery courier on scooter handing parcel box to customer",
  titleTh: "พนักงานส่งพัสดุไทยส่งกล่องพัสดุถึงมือลูกค้า",
  tags: "ขนส่ง,ไรเดอร์,ส่งของ,พัสดุ,delivery,courier,parcel,thailand",
  mood: "bright",
  r2Key: "broll-vault/stills/thai-business/thai-biz-12.jpg",
  thumbR2Key: "broll-vault/thumbs/thai-business/thai-biz-12.webp",
  width: 1080,
  height: 1920,
  durationSec: null,
  sourceModel: "chatgpt-gpt-image",
  embeddingJson: null,
  usageCount: 0,
};
assert.deepEqual(
  scoreVaultAssets({
    assets: [courierAsset],
    query: "thank you card parcel unboxing",
    kind: "still",
  }),
  [],
  "thank you card parcel unboxing must not false-match courier rider asset on broad parcel overlap alone",
);
assert.equal(
  scoreVaultAssets({
    assets: [courierAsset],
    query: "delivery courier handing parcel",
    kind: "still",
  })[0]?.asset.slug,
  "thai-biz-12",
  "focal courier/delivery match still resolves thai-biz-12",
);

// 8b. A vault picture is matched on whole words of what the window should SHOW.
// Found on production 2026-12-08: about half of the vault stills in customer clips were off
// topic, because a search word matched inside a longer word ("pot" in "spotless"), a short tag
// matched inside the narration ("ai" in "contains"), or only the narration's topic matched.
function vaultStill(slug: string, category: string, titleEn: string, titleTh: string, tags: string): VaultAssetRecord {
  return {
    id: `v-${slug}`,
    slug,
    kind: "still",
    category,
    titleEn,
    titleTh,
    tags,
    mood: "neutral",
    r2Key: `broll-vault/stills/${category}/${slug}.jpg`,
    thumbR2Key: `broll-vault/thumbs/${category}/${slug}.webp`,
    width: 1080,
    height: 1920,
    durationSec: null,
    sourceModel: "chatgpt-gpt-image",
    embeddingJson: null,
    usageCount: 0,
  };
}
const robotArm = vaultStill("finance-18", "finance-tech",
  "Sleek precision robotic arm operating in spotless high-tech smart factory",
  "ระบบหุ่นยนต์แขนกลอัตโนมัติในโรงงานไฮเทค",
  "ออโตเมชัน,หุ่นยนต์,อุตสาหกรรม,AI,เทคโนโลยี,automation,robotics,smart factory,future tech");
const plantPot = vaultStill("lifestyle-18", "thai-lifestyle",
  "Hands gently potting lush green indoor plant in terracotta pot in sunlight",
  "ปลูกต้นไม้ในกระถางดินเผาที่ระเบียงบ้าน",
  "ปลูกต้นไม้,แต่งบ้าน,สายเขียว,งานอดิเรก,plants,gardening,terracotta,hobby,home decor");
const creatorDesk = vaultStill("finance-03", "finance-tech",
  "Clean minimalist AI creator desk setup with ambient dusk lighting",
  "โต๊ะทำงานสาย AI และเทคโนโลยีแสงโทนเย็น",
  "AI,เทคโนโลยี,ตัดต่อ,โปรแกรมเมอร์,ดิจิทัล,tech,workspace,creator,coding");
const yoga = vaultStill("health-04", "health-clinic",
  "Thai woman practicing calm morning yoga stretch by sunlit window",
  "ผู้หญิงไทยเล่นโยคะยืดเหยียดรับแสงแดดเช้า",
  "โยคะ,ยืดเหยียด,ออกกำลังกาย,สุขภาพ,ผ่อนคลาย,yoga,stretching,morning,wellness,fitness");
const emptyChair = vaultStill("drama-08", "thai-drama",
  "Empty wooden chair beside sunlit window with gentle swaying sheer curtain",
  "เก้าอี้ไม้ว่างเปล่าข้างหน้าต่างแสงแดดส่องผ่าน",
  "ความคิดถึง,ความทรงจำ,สูญเสีย,เวลา,ปล่อยวาง,nostalgia,memory,empty chair,reflection,time");
const hourglass = vaultStill("drama-17", "thai-drama",
  "Minimalist glass hourglass with fine golden sand trickling in warm light",
  "นาฬิกาทรายสีทองไหลช้าๆ สื่อถึงคุณค่าของเวลา",
  "เวลา,โอกาส,ชีวิต,อย่ารอช้า,สติ,hourglass,time passing,urgency,life lesson,reflection");
const dataCenter = vaultStill("finance-12", "finance-tech",
  "Modern glass data center server corridor with subtle cool violet LED glow",
  "ห้องเซิร์ฟเวอร์ดาต้าเซ็นเตอร์แสงไฟสีน้ำเงินม่วง",
  "คลาวด์,ดาต้า,เซิร์ฟเวอร์,ไซเบอร์,ระบบ,cloud,data center,server,security,infrastructure");
const aiChip = vaultStill("finance-09", "finance-tech",
  "Macro futuristic glowing silicon AI processor chip with light pathways",
  "ชิปประมวลผล AI เรืองแสงนีออนไซเบอร์",
  "AI,ปัญญาประดิษฐ์,เทคโนโลยี,นวัตกรรม,อนาคต,artificial intelligence,chip,future,tech");
const doctorRoom = vaultStill("health-01", "health-clinic",
  "Friendly Thai doctor in bright modern clinic consultation room",
  "คุณหมอไทยในห้องตรวจคลินิกสว่างสะอาด",
  "หมอ,แพทย์,สุขภาพ,คลินิก,ปรึกษา,โรค,doctor,health,clinic,medical");
const fiberStrands = vaultStill("finance-23", "finance-tech",
  "Macro glowing violet and blue fiber optic light strands in dark studio",
  "เส้นใยแก้วนำแสงเรืองแสงความเร็วสูงโทนม่วงน้ำเงิน",
  "อินเทอร์เน็ต,ความเร็วสูง,เครือข่าย,ดิจิทัล,fiber optic,network,connectivity,speed,data");
const vaultPick = (asset: VaultAssetRecord, query: string, subtitleText = "") =>
  scoreVaultAssets({ assets: [asset], query, subtitleText, kind: "still" })[0]?.asset.slug;

assert.equal(
  vaultPick(robotArm, "wooden spoon stirring rice in a pot", "คนข้าว ใน หม้อ จนข้น"),
  undefined,
  "'pot' inside 'spotless' plus a two-letter narration word ('ใน') is not a match",
);
assert.equal(
  vaultPick(plantPot, "cook boiling noodles in a kitchen pot", "ต้มเส้น ใน หม้อใบใหญ่"),
  undefined,
  "one shared word ('pot') out of several does not make a plant picture a cooking picture",
);
assert.equal(
  vaultPick(creatorDesk, "kitchen knife set on a block", "สูตรนี้ contains แป้งสาลี ต้องแยกมีดให้ชัด"),
  undefined,
  "the tag 'AI' inside 'contains' and 'set' inside 'setup' are not matches",
);
assert.equal(
  vaultPick(yoga, "doctor checking patient health records", "เรื่องสุขภาพแบบนี้ต้องให้หมอดูผลตรวจก่อน"),
  undefined,
  "one topic word ('health') plus a narration topic tag ('สุขภาพ') does not turn yoga into a doctor",
);
assert.equal(
  vaultPick(emptyChair, "clock face time lapse", "เวลาผ่านไปเร็วมาก"),
  undefined,
  "one topic word ('time') plus a narration topic tag ('เวลา') does not turn an empty chair into a clock",
);
assert.equal(
  vaultPick(plantPot, "", "ต้มเส้น ใน หม้อใบใหญ่"),
  undefined,
  "with no search phrase, a two-letter narration word ('ใน') found inside a Thai title is not a match",
);
// What must keep matching.
assert.equal(vaultPick(hourglass, "hourglass sand falling close up"), "drama-17", "two subject words match");
assert.equal(vaultPick(dataCenter, "data center servers"), "finance-12", "plural 'servers' matches 'server'");
assert.equal(vaultPick(aiChip, "artificial intelligence"), "finance-09", "a two-word subject matches its tag");
assert.equal(
  vaultPick(doctorRoom, "doctor consultation with elderly patient"),
  "health-01",
  "doctor + consultation is a real match",
);
assert.equal(
  vaultPick(fiberStrands, "blue light strands science background"),
  "finance-23",
  "an abstract look-alike with three shared words still matches",
);
assert.equal(
  vaultPick(sampleAssets[0], "", "วันนี้ขายของออนไลน์แพ็กพัสดุส่งลูกค้า"),
  "thai-biz-01",
  "with no English search phrase the Thai narration tags still match",
);

// 9. Paced B-roll assignment leaves a missing window empty rather than stealing a future window's reserved clip
const pacedWindows = [
  { startMs: 0, endMs: 3_500 },
  { startMs: 3_500, endMs: 7_000 },
  { startMs: 7_000, endMs: 10_500 },
  { startMs: 10_500, endMs: 14_000 },
];
const pacedPool = [
  { src: "/api/stocks/w0.mp4", start: 0, end: 3.5, sourceIndex: 0, clipDuration: 10 },
  // window 1 has no asset
  { src: "/api/stocks/w2.mp4", start: 7.0, end: 10.5, sourceIndex: 2, clipDuration: 10 },
  { src: "/api/stocks/w3.mp4", start: 10.5, end: 14.0, sourceIndex: 3, clipDuration: 10 },
];
const assignedPaced = assignBrollWindows(pacedWindows, pacedPool, 14, 30, {
  pacingWindow: { minSec: 2.5, maxSec: 4.5 },
});
assert.equal(assignedPaced.complete, true);
assert.equal(assignedPaced.segments[0]?.src, "/api/stocks/w0.mp4");
assert.equal(
  assignedPaced.segments[2]?.src,
  "/api/stocks/w2.mp4",
  "window 2 keeps its own exact clip instead of being stolen to patch window 1",
);
assert.equal(
  assignedPaced.segments[3]?.src,
  "/api/stocks/w3.mp4",
  "window 3 keeps its own exact clip",
);
assert.notEqual(
  assignedPaced.segments[1]?.src,
  "/api/stocks/w2.mp4",
  "missing window 1 falls back to an unreserved clip without stealing window 2",
);

// 10. Multiple AutoMix hyperframe motion beats alternate templates via beatOrdinal even on even window indices
const beatA = planMotionSceneForWindow({
  themeId: "hyperframe-kinetic",
  windowIndex: 2,
  totalWindows: 10,
  beatOrdinal: 0,
  spokenText: "ยอดขายพุ่งขึ้น 45%",
});
const beatB = planMotionSceneForWindow({
  themeId: "hyperframe-kinetic",
  windowIndex: 6,
  totalWindows: 10,
  beatOrdinal: 1,
  spokenText: "ลดเวลาทำงาน 50%",
});
assert.equal(beatA.templateId, "hyperframe.kinetic-stat");
assert.equal(beatB.templateId, "hyperframe.flow-diagram");
assert.notEqual(beatA.templateId, beatB.templateId, "sequential AutoMix beats diversify templates");

console.log("verify-broll-vault: ALL PASS");
