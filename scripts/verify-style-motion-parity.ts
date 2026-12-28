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
import {
  layoutFor, motionCardTexts, motionInsertCopy, planInsertWindows, spokenPhrases, timeMotionCard, timeMotionWindows,
} from "../src/lib/motion-insert-copy";
import { readNumberScene } from "../src/lib/motion-number-scene";
import { marksInScript } from "../src/lib/spoken-list";
import { readableEarly, withoutOwnMark } from "../src/lib/waiting-rows";
import { motionCopyWindows, placeStyleMotionCard, styleMotionPlan, wholeClipStarter } from "../src/lib/style-motion-card";
import { motionWindowCopy, pickedMotionInsert } from "../src/lib/picked-motion-insert";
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
    [{ text: "วันนี้", torn: true }, { text: "" }, { text: "5 ดาว", torn: true }]);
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

test("reapplying a motion insert gives a window its own steps, not the number of the next one", () => {
  const fullText = "ล้างแอร์เอง 1. ปิดเบรกเกอร์ทิ้งไว้ 10 นาที 2. ถอดแผ่นกรองไปล้าง 3. เป่าฝุ่นออกจากช่องลม";
  const captions = ["ล้างแอร์เอง 1.", "ปิดเบรกเกอร์", "ทิ้งไว้ 10 นาที 2.", "ถอดแผ่นกรองไปล้าง 3.", "เป่าฝุ่นออกจากช่องลม"]
    .map((text, i) => ({ text, startMs: i * 1500, endMs: (i + 1) * 1500 }));
  // The cut stands where "2." is said, inside the third caption.
  const spans = [{ startMs: 0, endMs: 4350 }, { startMs: 4350, endMs: 7500 }];
  const said = motionWindowCopy(spans, captions, { captions, fullText });
  assert.equal(said[0].text, "ล้างแอร์เอง 1. ปิดเบรกเกอร์ทิ้งไว้ 10 นาที");
  assert.equal(said[1].text, "2. ถอดแผ่นกรองไปล้าง 3. เป่าฝุ่นออกจากช่องลม");
  const card = pickedMotionInsert({ template: "cue.step-checklist", captionText: said[0].text, index: 0, count: 2, span: spans[0], speech: [captions] });
  assert.ok(card?.props?.items?.length);
  assert.ok(!/2\./u.test(JSON.stringify(card.props)), "no row carries the next number");
  // A cut that was not made between phrases keeps the words of its captions.
  const middle = [{ startMs: 0, endMs: 2250 }, { startMs: 2250, endMs: 7500 }];
  assert.equal(motionWindowCopy(middle, captions, { captions, fullText })[0].text.startsWith("ล้างแอร์เอง 1. ปิดเบรกเกอร์"), true);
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

/** Speech at an even pace: what a transcript of `script` looks like. */
function spoken(script: string, ms: number) {
  const parts = script.split(/\s+/);
  const total = parts.join("").length;
  let at = 0;
  const words = parts.map((text) => {
    const startMs = Math.round(at);
    at += ms * text.length / total;
    return { word: text, text, startMs, endMs: Math.round(at) };
  });
  return { words, captions: words.map(({ text, startMs, endMs }) => ({ text, startMs, endMs })) };
}

/** The cards a starter gets for a whole clip, the way the orchestrator plans them. */
function wholeClip(id: MotionTemplateId, script: string, ms: number) {
  const { words, captions } = spoken(script, ms);
  const starter = { ...pick(id)[0], itemSlug: "a-picked-insert", version: "1", scope: "starter" as const };
  const entry = wholeClipStarter({ 0: starter })!;
  assert.ok(entry);
  const windows = planInsertWindows({ templateId: id, script, captions, words, audioEndMs: ms })!;
  const placed = placeStyleMotionCard({
    card: null, headlineEndMs: 0, windows,
    explicitOverrides: Object.fromEntries(windows.map((_, i) => [String(i), entry])),
  })!;
  const rows = windows.map((window, i) => ({
    start: window.startMs / 1000, end: window.endMs / 1000, motionTemplate: placed[String(i)].motionTemplate,
  }));
  return { windows, words, captions, cards: timeMotionWindows(rows, words, captions)!.map(row => row.motionTemplate) };
}

test("a picked insert keeps a whole short script on one card, each phrase timed when it is said", () => {
  const cases: [MotionTemplateId, string, string[]][] = [
    ["cue.step-checklist", "วิธีชงกาแฟดริป ต้มน้ำ บดเมล็ด เทน้ำวน", ["วิธีชงกาแฟดริป", "ต้มน้ำ", "บดเมล็ด", "เทน้ำวน"]],
    ["cue.step-checklist", "ล้างหน้า ทาครีม ทากันแดด", ["ล้างหน้า", "ทาครีม", "ทากันแดด"]],
    ["hyperframe.kinetic-stat", "วันนี้ขายได้ 120 แก้ว มากกว่าเดือนก่อน", ["วันนี้ขายได้", "120 แก้ว", "มากกว่าเดือนก่อน"]],
    ["bento.glass-metrics", "ลูกค้าพอใจ 4 จาก 5 คน", ["ลูกค้าพอใจ", "4 จาก 5 คน"]],
    ["bento.pricing-verdict", "คอร์สนี้ ปกติ 2,500 บาท เหลือ 990 บาท", ["คอร์สนี้", "ปกติ 2,500 บาท", "เหลือ 990 บาท"]],
    ["doodle.before-after-split", "เดิมตอบแชตเอง ตอนนี้ให้ AI ช่วย", ["เดิมตอบแชตเอง", "ตอนนี้ให้ AI ช่วย"]],
    ["paper.evidence-dossier", "แมวหายจากบ้าน ขนบนรั้ว ชามว่าง ประตูแง้ม", ["แมวหายจากบ้าน", "ขนบนรั้ว", "ชามว่าง", "ประตูแง้ม"]],
    ["paper.headline-highlighter", "iPhone 17 ลดราคา วันศุกร์นี้", ["iPhone 17", "ลดราคา", "วันศุกร์นี้"]],
    ["chat.dm-conversation", "มีไซซ์ M ไหมคะ มีค่ะ รับสีไหนดีคะ", ["มีไซซ์ M ไหมคะ", "มีค่ะ", "รับสีไหนดีคะ"]],
    ["chat.notification-stack", "ออเดอร์เข้า 12 รายการ แพ็กเสร็จ รถมารับแล้ว", ["ออเดอร์เข้า 12 รายการ", "แพ็กเสร็จ", "รถมารับแล้ว"]],
    ["doodle.hook-character", "ทำไมร้านข้าง ๆ คนแน่นทุกวัน", ["ทำไมร้านข้าง ๆ คนแน่นทุกวัน"]],
  ];
  for (const [id, script, texts] of cases) {
    const { cards, words } = wholeClip(id, script, 6_000);
    assert.equal(cards.length, 1, script);
    assert.deepEqual(motionCardTexts(cards[0]), texts, script);
    const at = cards[0].props!.revealAtMs!;
    assert.equal(at.length, texts.length, script);
    assert.deepEqual(at, texts.map((_, i) => {
      const said = texts.slice(0, i).join(" ").split(/\s+/).filter(Boolean).length;
      return words[said].startMs;
    }), script);
    // Saved and read back, the times stay with the card.
    assert.deepEqual(normalizeMotionTemplateConfig(JSON.parse(JSON.stringify(cards[0])))!.props!.revealAtMs, at);
  }
});

test("a script too long for one card continues the same card instead of starting again", () => {
  const scripts: [MotionTemplateId, string, number][] = [
    ["cue.step-checklist", "ก่อนออกทริป เช็กพาสปอร์ต แพ็กเสื้อผ้า ชาร์จแบต จองรถไปสนามบิน โหลดแผนที่ แลกเงิน ปิดน้ำปิดไฟ ล็อกบ้าน", 20_000],
    ["chat.notification-stack", "ออเดอร์ใหม่ 3 รายการ โอนแล้ว 1,250 บาท แพ็กของเสร็จ รถมารับแล้ว ลูกค้าได้รับของ รีวิว 5 ดาว", 12_000],
    ["bento.glass-metrics", "ยอดขายโต 35% ลูกค้าใหม่ 200 คน กำไร 12,000 บาท", 8_000],
  ];
  for (const [id, script, ms] of scripts) {
    const { cards, windows } = wholeClip(id, script, ms);
    assert.ok(cards.length > 1, script);
    assert.equal(windows[0].startMs, 0);
    assert.equal(windows.at(-1)!.endMs, ms);
    windows.slice(1).forEach((window, i) => assert.equal(window.startMs, windows[i].endMs));
    assert.ok(cards.every(card => card.templateId === id && card.props!.revealAtMs));
    assert.equal(new Set(cards.map(card => JSON.stringify(card.brandCi))).size, 1);
    assert.equal(cards.map(motionCardTexts).flat().join(" "), script);
  }
  const { cards } = wholeClip(...scripts[0]);
  assert.equal(cards[0].props!.title, "ก่อนออกทริป");
  let steps = 0;
  cards.forEach((card, i) => {
    if (i) assert.equal(card.props!.title, undefined);
    assert.equal(card.props!.stepOffset ?? 0, steps);
    steps += card.props!.items!.length;
  });
  assert.equal(steps, 8);
});

test("the website and an MCP edit write and time one picked card the same way", () => {
  for (const [id, script] of [
    ["cue.step-checklist", "เตรียมไลฟ์สด จัดฉาก เช็กไมค์ กดเริ่ม"],
    ["hyperframe.kinetic-stat", "เดือนที่แล้ว วิ่งไป 42 กม."],
    ["bento.pricing-verdict", "จาก 1,290 บาท เหลือ 990 บาท"],
    ["chat.dm-conversation", "สินค้าถึงแล้ว สวยมาก ขอบคุณค่ะ"],
  ] as [MotionTemplateId, string][]) {
    const { cards, words, captions } = wholeClip(id, script, 5_000);
    const picked = pickedMotionInsert({
      template: pick(id)[0].motionTemplate, index: 0, count: 1, captionText: script,
      span: { startMs: 0, endMs: 5_000 }, speech: [words, captions],
    })!;
    assert.deepEqual(motionCardTexts(picked), motionCardTexts(cards[0]), script);
    assert.deepEqual(picked.props!.revealAtMs, cards[0].props!.revealAtMs, script);
  }
});

test("a card gets no spoken times when it does not say all that is heard, or the customer wrote it", () => {
  const { words } = spoken("ล้างหน้า ทาครีม ทากันแดด แล้วออกจากบ้าน", 6_000);
  const card = (props: Record<string, unknown>) => normalizeMotionTemplateConfig(
    { templateId: "cue.step-checklist", props }, "cue.step-checklist")!;
  const span = { startMs: 0, endMs: 6_000 };
  const partial = timeMotionCard(card({ copySource: "script", items: ["ล้างหน้า", "ทาครีม"] }), span, words);
  assert.equal(partial.props!.revealAtMs, undefined);
  const typed = timeMotionCard(card({ items: ["ล้างหน้า", "ทาครีม", "ทากันแดด", "แล้วออกจากบ้าน"] }), span, words);
  assert.equal(typed.props?.revealAtMs, undefined);
  const whole = card({ copySource: "script", items: ["ล้างหน้า", "ทาครีม", "ทากันแดด", "แล้วออกจากบ้าน"] });
  assert.equal(timeMotionCard(whole, span, words).props!.revealAtMs!.length, 4);
  assert.equal(timeMotionCard(whole, span, null).props!.revealAtMs, undefined);
});

test("the largest thing on a number card is the amount the sentence is about", () => {
  const large = (text: string) => motionInsertCopy("hyperframe.kinetic-stat", text)?.badgeText;
  assert.equal(large("รวมสองเดือน 305,000 บาท"), "305,000 บาท");
  assert.equal(large("ค่าไฟ 2,400 บาทต่อเดือน"), "2,400 บาท");
  assert.equal(large("That is $1,040 a year"), "$1,040");
  // The old price stays in the sentence and never stands large.
  const price = motionInsertCopy("hyperframe.kinetic-stat", "กระเป๋าใบนี้ จากปกติ 2,490 บาท เหลือ 1,590 บาท");
  assert.equal(price?.badgeText, "1,590 บาท");
  assert.match(price?.title ?? "", /2,490 บาท/u);
  // What it was yesterday is no news next to what it is today, whichever is said first.
  assert.equal(large("ค่าไข่เมื่อวานแผงละ 110 บาท วันนี้ขึ้นเป็น 125 บาท"), "125 บาท");
  assert.equal(large("วันนี้ไข่แผงละ 125 บาท จากเมื่อวาน 110 บาท"), "125 บาท");
  assert.equal(large("เดือนที่แล้วขายได้ 90 กล่อง"), "90 กล่อง");
});

test("a number keeps its unit and a date its month", () => {
  assert.deepEqual(spokenPhrases("ลดราคาวันที่ 5 มกราคมนี้"), ["ลดราคาวันที่ 5 มกราคมนี้"]);
  assert.deepEqual(spokenPhrases("วิ่งได้ 400 เมตร"), ["วิ่งได้ 400 เมตร"]);
  assert.deepEqual(spokenPhrases("ลูกค้ากลับมาซื้อซ้ำ 88% จาก 640 คน"), ["ลูกค้ากลับมาซื้อซ้ำ 88% จาก 640 คน"]);
  assert.deepEqual(spokenPhrases("เปิดร้าน วันที่ 5 มีนาคม ลูกค้าแน่น"), ["เปิดร้าน", "วันที่ 5 มีนาคม", "ลูกค้าแน่น"]);
});

test("a card for two sides gives way to a number card when there is nothing to compare", () => {
  assert.equal(layoutFor("bento.pricing-verdict", "ค่าส่งเดือนนี้ 4,200 บาท"), "bento.glass-metrics");
  assert.equal(layoutFor("cue.before-after-split", "ร้านเปิดมา 15 ปี"), "cue.chart-vs-reality");
  assert.equal(layoutFor("bento.pricing-verdict", "ปกติ 2,500 บาท เหลือ 990 บาท"), "bento.pricing-verdict");
  assert.equal(layoutFor("cue.step-checklist", "ค่าส่งเดือนนี้ 4,200 บาท"), "cue.step-checklist");
  // Only a starter follows the words. A card picked for its own window keeps its layout.
  const text = "ค่าส่งเดือนนี้ 4,200 บาท", id = "bento.pricing-verdict" as const;
  assert.equal(wholeClip(id, text, 3_000).cards[0].templateId, "bento.glass-metrics");
  assert.equal(placeStyleMotionCard({ card: null, headlineEndMs: 0, explicitOverrides: pick(id), windows: [{ startMs: 0, endMs: 3000, text }] })?.["0"].motionTemplate.templateId, id);
});

test("a denied, guessed or conditional amount is never put up as a result", () => {
  for (const text of ["ไม่ลดราคาจาก 200 บาท เหลือ 100 บาท", "ถ้าขายได้ 100 ชิ้น จะแจกของ", "ยอดขายอาจเพิ่ม 35%", "เป้าหมาย 50 คน"]) {
    assert.equal(motionInsertCopy("hyperframe.kinetic-stat", text)?.badgeText, undefined, text);
  }
  assert.equal(motionInsertCopy("bento.pricing-verdict", "ไม่ลดราคาจาก 200 บาท เหลือ 100 บาท"), null);
});

test("a card row is a whole phrase, and the closing sentence is no part of the last step", () => {
  for (const [script, rows] of [
    ["ร้านนี้ส่งของให้มากกว่า 250 โรงเรียน ทั่วประเทศ", ["มากกว่า 250 โรงเรียน"]],
    ["รอบนี้แถมให้อีก 2 กระปุก นะคะ", ["2 กระปุก"]],
    ["ลูกค้าถามหาไซซ์ M ของเข้าพรุ่งนี้", ["ไซซ์ M"]],
    ["ลูกค้าบอกว่า ชอบมาก", ["บอกว่า ชอบมาก"]],
    ["งานเริ่มวันที่ 9 เมษายน 2570", ["9 เมษายน"]],
    ["ใครกำลังจะย้ายบ้าน เซฟคลิปนี้ไว้", ["ใครกำลังจะย้ายบ้าน เซฟคลิปนี้ไว้"]],
  ] as const) for (const row of rows) assert.ok(spokenPhrases(script).some(phrase => phrase.includes(row)), `${script}: ${spokenPhrases(script).join(" | ")}`);
  // A result keeps its own moment, so it is not on screen before it is said.
  assert.deepEqual(spokenPhrases("ครบเจ็ดวัน ก็มีเงิน 350 บาท"), ["ครบเจ็ดวัน", "ก็มีเงิน 350 บาท"]);
  assert.deepEqual(spokenPhrases("1. ล้างหน้า 2. ทาครีม แล้วคุณจะเห็นผลในสองสัปดาห์"), ["1. ล้างหน้า", "2. ทาครีม", "แล้วคุณจะเห็นผลในสองสัปดาห์"]);
  assert.deepEqual(spokenPhrases("4. รอเอกสาร 3 วัน แล้วอย่าลืมเก็บใบเสร็จไว้"), ["4. รอเอกสาร 3 วัน", "แล้วอย่าลืมเก็บใบเสร็จไว้"]);
  assert.deepEqual(spokenPhrases("เรื่องนี้มี 2 ข้อ หนึ่ง นับสต็อกทุกเช้า สอง จดทุกบาทที่จ่าย"), ["เรื่องนี้มี 2 ข้อ", "หนึ่ง นับสต็อกทุกเช้า", "สอง จดทุกบาทที่จ่าย"]);
});

test("a waiting row hides a price, a share or a result, and a step keeps the number it has in the script", () => {
  const plain = () => false, step = () => true;
  assert.equal(readableEarly(["เราเคยใช้เวลาทั้งวัน", "พอเปลี่ยนระบบ", "เหลือแค่ 2 ชั่วโมง"], plain), 2);
  assert.equal(readableEarly(["ต้มน้ำ", "บดเมล็ด", "เทน้ำวน"], step), 3);
  assert.equal(readableEarly(["ต้มน้ำ", "พักไว้ 5 นาที", "เทน้ำวน"], step), 3, "an amount inside a step is something to do");
  assert.equal(readableEarly(["สมัครวันนี้", "ลด 40%", "ส่งฟรี"], step), 1);
  const answer = ["ลูกค้าเก่าใช้ 90 นาที", "พอเปลี่ยนวิธี"];
  assert.deepEqual([readableEarly(answer, plain), readableEarly(answer, plain, 1.2)], [2, 0], "the first row waits too when the question before it is still being asked");
  assert.equal(withoutOwnMark("3. บดเมล็ด", "3"), "บดเมล็ด");
  assert.equal(withoutOwnMark("สอง ตั้งราคา", "2"), "ตั้งราคา");
  assert.equal(withoutOwnMark("สองคนช่วยกัน", "2"), "สองคนช่วยกัน");
  assert.equal(withoutOwnMark("3.5 ลิตรต่อวัน", "3"), "3.5 ลิตรต่อวัน");
  const script = "ชงกาแฟ 3 ขั้นตอน 1. ต้มน้ำ 2. บดเมล็ด 3. เทน้ำวน ถ้าชอบกดติดตามไว้";
  assert.deepEqual(marksInScript(script, ["3. เทน้ำวน", "ถ้าชอบกดติดตามไว้"]), ["3", ""], "what follows the list gets no invented number");
});

test("the two sides of a verdict never part a number from what it counts", () => {
  const scene = readNumberScene("bento.pricing-verdict", { copySource: "script", leftText: "ผ่อน 6 เดือนไม่มีดอกเบี้ย", rightText: "ส่งฟรีภายใน 20 กิโลเมตร" });
  assert.ok(scene?.kind === "versus");
  assert.deepEqual([scene.left.name, scene.left.reason], ["ผ่อน", "6 เดือนไม่มีดอกเบี้ย"]);
});

test("what someone writes in a chat is a message, also when it opens the card", () => {
  const copy = motionInsertCopy("chat.dm-conversation", "ลูกค้าถามต่อว่า ส่งวันนี้ไหม แอดมินตอบว่า ส่งทันค่ะ")!;
  assert.equal(copy.title, undefined);
  assert.equal(copy.items!.length, 2);
});
