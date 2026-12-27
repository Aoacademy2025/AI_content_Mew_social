import assert from "node:assert/strict";
import { test } from "node:test";
import { buildBrollWindows } from "../src/lib/broll-windows";
import { buildCutawayCompositeFilter, normalizeSplitIntro, planSplitIntro, splitIntroInputArgs } from "../src/lib/cutaway-composite";
import { imageSceneDirection, sceneDirection, stockSceneFit } from "../src/lib/broll-scene-direction";
import { clipDirection, directMotionWindows } from "../src/lib/motion-direction";
import {
  markMotionCatalogSample, motionTemplateEntry, normalizeMotionBrandCi, normalizeMotionTemplateConfig,
  planMotionSceneForWindow, splitMeaningfulPhrases, type MotionTemplateId,
} from "../src/lib/motion-broll-catalog";
import { motionQuantities } from "../src/lib/thai-quantities";
import { motionCopyWindows, placeStyleMotionCard, styleMotionPlan } from "../src/lib/style-motion-card";
import { motionWindowCopy } from "../src/lib/picked-motion-insert";
import { shotPlan } from "../src/lib/stock-shot-plan";

const pick = (id: MotionTemplateId) => ({
  0: { motionTemplate: markMotionCatalogSample(normalizeMotionTemplateConfig({}, id)!) },
});

test("split intro previews only the available first cutaway and keeps the speaker on time", () => {
  const ranges = [{ start: 0, end: 2.572 }, { start: 5.143, end: 7.715 }];
  const shot = { start: 2.6, end: 5.166, src: "screen.mp4" };
  const split = planSplitIntro(true, [shot], ranges, "camera.mp4", 8 / 30)!;
  assert.ok(split.startSec > shot.start && split.startSec + split.durationSec <= ranges[1].start + 0.001);
  assert.deepEqual(splitIntroInputArgs("base.mp4", split),
    ["-ss", split.startSec.toFixed(6), "-t", split.durationSec.toFixed(6), "-i", "base.mp4"]);
  const filter = buildCutawayCompositeFilter(ranges, { splitIntro: split })!;
  assert.ok(filter.includes("[2:v]") && filter.includes("lt(t,2.572000)") && filter.includes("[1:v]"));
  assert.equal(planSplitIntro(false, [shot], ranges, "camera.mp4", 0), undefined);
  assert.equal(planSplitIntro(true, [], ranges, "camera.mp4", 0), undefined);
  for (const changes of [{ brollEnabled: false }, { timelineAligned: true }, { fit: "contain" },
    { src: "camera.mp4" }, { src: "motion://doodle.hook-character" }, { end: 2.7 }, { start: 4.5 }]) {
    const missing = planSplitIntro(true, [{ ...shot, ...changes }], ranges, "camera.mp4", 0);
    assert.equal(missing, undefined);
    assert.equal(buildCutawayCompositeFilter(ranges, { splitIntro: missing }), buildCutawayCompositeFilter(ranges));
  }
  assert.equal(normalizeSplitIntro({ startSec: "2.6", durationSec: 2 }, ranges), undefined);
  assert.equal(normalizeSplitIntro({ startSec: 2.6, durationSec: 4 }, ranges), undefined);
  assert.equal(buildCutawayCompositeFilter([], { splitIntro: split }), null);
});

function written(id: MotionTemplateId, text: string) {
  const placed = placeStyleMotionCard({
    card: null, headlineEndMs: 0,
    explicitOverrides: JSON.parse(JSON.stringify(pick(id))),
    windows: [{ startMs: 0, endMs: 5000, text }],
  });
  const config = normalizeMotionTemplateConfig(JSON.parse(JSON.stringify(placed!["0"].motionTemplate)))!;
  assert.ok(config.catalogSample);
  assert.equal(config.templateId, id);
  assert.equal(config.copySource, "script");
  assert.equal(config.subtitle, text);
  return config;
}

test("a stock job with window mode off still plans a picked card, using only the matching speech", () => {
  const explicitOverrides = pick("chat.notification-stack");
  const settings = { explicitOverrides, brollDisabled: false, automaticTimeline: true };
  const plan = styleMotionPlan(settings);
  assert.equal(plan.needsWindows, true);
  assert.equal(styleMotionPlan({ ...settings, automaticTimeline: false }).needsWindows, false);
  assert.equal(styleMotionPlan({ ...settings, explicitOverrides: { 0: {} } }).needsWindows, false);
  const script = "ยอดเข้าวันนี้ 1470 บาท ลูกค้าให้ 5 ดาว";
  const captions = ["ยอดเข้าวัน", "นี้ 1470 บาท", "ลูกค้าให้ 5 ดาว"].map((text, i) => ({
    startMs: i * 1400, endMs: (i + 1) * 1400, text,
  }));
  const windows = plan.needsWindows ? buildBrollWindows(captions, 4, 4200) : [];
  const restored = motionCopyWindows(windows, script);
  const placed = placeStyleMotionCard({ card: plan.card, explicitOverrides, windows: restored, headlineEndMs: 0 });
  assert.deepEqual(placed?.["0"].motionTemplate.items, ["ยอดเข้าวันนี้ 1470 บาท", "ลูกค้าให้ 5 ดาว"]);
  assert.equal(windows[0].text, "ยอดเข้าวัน นี้ 1470 บาท ลูกค้าให้ 5 ดาว");
  assert.equal(motionCopyWindows(windows, "บทอื่น"), windows);
  assert.deepEqual(motionCopyWindows([{ text: "วัน นี้" }, { text: "" }, { text: "5 ดาว" }], "วันนี้ 5 ดาว"),
    [{ text: "วันนี้" }, { text: "" }, { text: "5 ดาว" }]);
  assert.equal(placeStyleMotionCard({ card: null, explicitOverrides, windows: [], headlineEndMs: 0 }), undefined);
});

test("reapplying a motion insert restores Thai spacing only for untouched captions", () => {
  const spans = [{ startMs: 0, endMs: 2000 }, { startMs: 2000, endMs: 3000 }];
  const captions = [
    { startMs: 0, endMs: 1000, text: "ได้รับของแล้ว" },
    { startMs: 1000, endMs: 2000, text: "นะคะ" },
  ];
  const preview = { captions, fullText: "ได้รับของแล้วนะคะ" };
  assert.deepEqual(motionWindowCopy(spans, captions, preview), [{ text: preview.fullText }, { text: "" }]);
  const edited = [{ ...captions[0], text: "ได้รับของ แล้ว" }, captions[1]];
  assert.equal(motionWindowCopy(spans, edited, preview)[0].text, "ได้รับของ แล้ว นะคะ");
  assert.equal(motionWindowCopy(spans, captions, null)[0].text, "ได้รับของแล้ว นะคะ");
});

test("seven inserts keep their picked composition while replacing examples from speech", () => {
  written("doodle.hook-character", "คนดูตามตัวละคร ที่เดินเรื่อง");
  const comparison = written("doodle.before-after-split", "เมื่อก่อน ใช้เวลา 3 ชั่วโมง ตอนนี้ ใช้เวลา 5 นาที");
  assert.equal(comparison.leftText, "เมื่อก่อน ใช้เวลา 3 ชั่วโมง");
  assert.equal(comparison.rightText, "ตอนนี้ ใช้เวลา 5 นาที");
  assert.deepEqual(written("cue.step-checklist", "จับฮุกแรกภายใน 3 วิ ใส่ภาพหรือโมชันอธิบาย สรุปเช็กลิสต์พร้อม CTA").items,
    ["จับฮุกแรกภายใน 3 วิ", "ใส่ภาพหรือโมชันอธิบาย", "สรุปเช็กลิสต์พร้อม CTA"]);
  const headline = written("paper.headline-highlighter", "ทำไม 90% ถึงพลาดจุดนี้ คนดูตัดสินใจใน 1.8 วินาทีแรก");
  assert.equal(headline.title, "ทำไม 90% ถึงพลาดจุดนี้");
  assert.equal(headline.badgeText, undefined);
  const dossier = written("paper.evidence-dossier", "3 หลักฐานที่พิสูจน์แล้ว โครงสร้างเปิดคลิป จังหวะตัดภาพ เน้นคำพูด");
  assert.equal(dossier.title, "3 หลักฐานที่พิสูจน์แล้ว");
  assert.deepEqual(dossier.items, ["โครงสร้างเปิดคลิป", "จังหวะตัดภาพ", "เน้นคำพูด"]);
  assert.deepEqual(written("chat.notification-stack", "ยอดเข้าวันนี้ 1,470 บาท ลูกค้าให้ ๕ ดาว").items,
    ["ยอดเข้าวันนี้ 1,470 บาท", "ลูกค้าให้ ๕ ดาว"]);
  assert.deepEqual(written("chat.dm-conversation", "ได้รับของแล้วนะคะ แพ็กดีมาก ส่งเร็วมาก").items,
    ["ได้รับของแล้วนะคะ", "แพ็กดีมาก", "ส่งเร็วมาก"]);
});

test("units, numbers and estimates stay together without creating metrics from dates or questions", () => {
  assert.deepEqual(motionQuantities("3 วิธี 2 วิดีโอ 5 ดาว 3 วิ ๒–๔ ครั้ง 3\nชิ้น").map(q => q[0]),
    ["5 ดาว", "3 วิ", "๒–๔ ครั้ง"]);
  assert.deepEqual(splitMeaningfulPhrases("1.5 ล้านบาท ลูกค้าให้  5  ดาว"), ["1.5 ล้านบาท", "ลูกค้าให้ 5 ดาว"]);
  const themeId = motionTemplateEntry("hyperframe.kinetic-stat").themeId;
  for (const value of ["1.25 นาที", "1.250 นาที", "๓.๕๐ ชั่วโมง", "12.50%"]) {
    const card = planMotionSceneForWindow({
      themeId, templateId: "hyperframe.kinetic-stat", windowIndex: 0, totalWindows: 3, spokenText: "ลดเวลา " + value,
    });
    assert.equal(card.badgeText, value);
  }
  for (const spokenText of ["วันที่ ๓ มีนาคม", "เวลา 02:30 น.", "ยอดเพิ่ม 30% ไหม", "ใช้เวลา 3 วิ?", "ไม่เคยเพิ่ม 50%"]) {
    const card = planMotionSceneForWindow({ themeId, windowIndex: 0, totalWindows: 3, spokenText });
    assert.notEqual(card.templateId, "hyperframe.kinetic-stat");
    assert.equal(card.badgeText, undefined);
  }
});

test("Bento uses the selected composition but never assumes a price cut or a metric on a question", () => {
  const shop = clipDirection({ styleSlug: "clip-pixza-bio-shop-promo" })!;
  const expert = clipDirection({ styleSlug: "clip-avatar-expert-bento" })!;
  assert.equal(shop.study, "shop");
  assert.equal(expert.study, "expert");
  for (const brandCi of [shop, expert]) {
    const quiet = planMotionSceneForWindow({
      themeId: "apple-bento-glass", brandCi, windowIndex: 1, totalWindows: 3, spokenText: " ",
    });
    const saved = normalizeMotionTemplateConfig(JSON.parse(JSON.stringify(quiet)))!;
    assert.equal(saved.copySource, "script");
    assert.equal(saved.title ?? saved.subtitle ?? saved.headerText ?? saved.items ?? saved.badgeText, undefined);
  }
  assert.equal(normalizeMotionBrandCi({ study: "other" }).study, undefined);
  assert.equal(clipDirection({ styleSlug: "clip-pixza-bio-shop-promo-copy" })?.study, undefined);
  const request = { themeId: "apple-bento-glass", windowIndex: 0, totalWindows: 3, spokenText: "ใช้เวลา 5 นาที?" } as const;
  const offered = ["bento.pricing-verdict", "doodle.before-after-split"] as const;
  const neutral = planMotionSceneForWindow({ ...request, brandCi: shop, allowedTemplateIds: offered });
  assert.equal(neutral.templateId, offered[0]);
  assert.equal(neutral.subtitle, request.spokenText);
  assert.equal(neutral.headerText ?? neutral.title ?? neutral.badgeText ?? neutral.leftText ?? neutral.rightText, undefined);
  assert.equal(normalizeMotionTemplateConfig(JSON.parse(JSON.stringify(neutral)))?.brandCi?.study, "shop");
  assert.equal(planMotionSceneForWindow({ ...request, brandCi: expert }).templateId, "bento.feature-matrix");
  assert.equal(planMotionSceneForWindow({ ...request, brandCi: expert, spokenText: "ยอดขายเพิ่ม 20%" }).templateId, "bento.glass-metrics");
  const explicit = planMotionSceneForWindow({ ...request, brandCi: expert, templateId: "bento.feature-matrix" });
  const directed = directMotionWindows([{ motionTemplate: explicit }], shop)![0].motionTemplate;
  assert.equal((directed as typeof explicit).brandCi?.study, undefined);
});

test("scene direction keeps era and subject cues even without a motion card", () => {
  const history = sceneDirection({ styleSlug: "clip-3d-diorama-world-history", script: "เมืองท่า" });
  assert.match(imageSceneDirection(history), /period-accurate.*miniature/);
  const terms = { domainLabel: "general", positive: [], avoid: [], fallbackQueries: [], direction: history };
  assert.ok(stockSceneFit("business charts", "", "เมืองท่า", terms).conflict);
  assert.equal(stockSceneFit("business charts", "", "กราฟยอดขาย", terms).conflict, false);
  const tech = sceneDirection({ styleSlug: "clip-technician-3-tips-authority", script: "" });
  assert.match(imageSceneDirection(tech), /working part/);
  assert.ok(stockSceneFit("AC unit", "", "ช่างแอร์", terms).score > stockSceneFit("cellar", "", "ช่างแอร์", terms).score);
  assert.deepEqual(shotPlan("clip-technician-3-tips-authority", ["บ้าน", "แผ่นกรอง", "ล้างแอร์", "ลมเย็น"]),
    ["place", "detail", "action", "outcome"]);
});
