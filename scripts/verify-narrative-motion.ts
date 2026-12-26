import assert from "node:assert/strict";
import { planAutoMixMotionBeatIndices, planSemanticAutoMixSources } from "../src/lib/automix-plan";
import { MOTION_THEME_IDS, normalizeMotionTemplateConfig, planMotionSceneForWindow } from "../src/lib/motion-broll-catalog";
import { clipDirection, directionForInsert } from "../src/lib/motion-direction";
import { narrativeMotionDirection } from "../src/lib/motion-narrative";
import { placeStyleMotionCard } from "../src/lib/style-motion-card";

const windowInput = { windowIndex: 1, totalWindows: 3, spokenText: "อีก 30 นาทีต่อมา เขาเดินกลับไปตามทางเดิม" };
const stories = [
  ["clip-thai-ghost", "เรื่อง ผี ในห้องพัก", "night"],
  ["clip-true-crime", "คดีคนหายที่ยังไขไม่ได้", "night"],
  ["clip-thai-history", "สมัยกรุงศรีอยุธยา", "archive"],
  ["clip-life-drama", "วันที่เขาสูญเสียแม่", "editorial"],
  ["dark-story", "คืนนั้นตอนตี ๓ มีเสียงเคาะประตู", "night"],
] as const;

for (const [styleSlug, text, direction] of stories) {
  assert.equal(narrativeMotionDirection(text), direction);
  const look = clipDirection({ styleSlug, palette: ["#123456", "#789ABC", "#FEDCBA"] });
  assert.equal(look?.direction, direction);
  const frozen = directionForInsert({ motionLook: look }, null, "", {});
  for (const themeId of MOTION_THEME_IDS) {
    const card = planMotionSceneForWindow({ ...windowInput, themeId, brandCi: frozen, keyword: "office presentation" });
    assert.equal(card.themeId, "paper-cutout-doc");
    assert.equal(card.brandCi?.direction, direction);
    assert.equal(card.brandCi?.backgroundColor, "#123456");
    assert.equal(card.subtitle, windowInput.spokenText);
    assert.equal(card.badgeText ?? card.boardStyle ?? card.headerText ?? card.leftText ?? card.rightText, undefined);
    assert.equal(normalizeMotionTemplateConfig(JSON.parse(JSON.stringify(card)))?.brandCi?.narrative, true);
  }
  const captions = [text, windowInput.spokenText, "เขาอยู่ที่นั่นมา 10 ปีแล้ว"];
  assert.deepEqual(planAutoMixMotionBeatIndices(captions.map(text => ({ text }))), []);
  const sources = planSemanticAutoMixSources(3, { video: 1, photo: 1, ai: 1 }, captions, { allowMotionBeats: true });
  assert.ok(!sources.includes("motion"));
  assert.equal(sources.filter(s => s === "ai").length, 1);
  const windows = captions.map((text, i) => ({ text, startMs: i * 4000, endMs: (i + 1) * 4000 }));
  const card = { templateId: "bento.glass-metrics", itemSlug: "clip-finance-clear", palette: null, version: "1.0.0" } as const;
  const placed = placeStyleMotionCard({ card, windows, headlineEndMs: 0 });
  assert.equal(placed?.["1"]?.motionTemplate.brandCi?.direction, direction);
  const picked = placeStyleMotionCard({ card, windows, headlineEndMs: 0, explicitOverrides: {
    "1": { motionTemplate: { templateId: card.templateId, title: "ตั้งใจเลือกเอง" }, itemSlug: "motion-picked", version: card.version },
  } });
  assert.equal(picked?.["1"]?.motionTemplate.templateId, card.templateId);
  assert.equal(picked?.["1"]?.motionTemplate.title, "ตั้งใจเลือกเอง");
}

const plan = (spokenText: string) => planMotionSceneForWindow({ ...windowInput, themeId: "hyperframe-kinetic", spokenText });
assert.equal(plan("พ.ศ. ๒๕๖๙ เวลา 02:30 น.").badgeText, undefined);
assert.equal(plan("ใช้เวลา 30 นาที").badgeText, "30 นาที");
assert.equal(plan("ปี 2569 ยอดขายเพิ่ม 35%").templateId, "hyperframe.kinetic-stat");
assert.equal(plan("ปี 2569 ยอดขายเพิ่ม 35%").badgeText, "35%");
assert.equal(narrativeMotionDirection("เล่าเรื่องผีเสื้อในสวน"), undefined);
assert.equal(narrativeMotionDirection("สถิติคดีฆาตกรรมลดลง 15%"), undefined);
assert.equal(narrativeMotionDirection("ยอดขายสูงสุดเป็นประวัติการณ์ โต 35%"), undefined);
assert.equal(narrativeMotionDirection("ตำนานผีไทย"), "night");
assert.equal(narrativeMotionDirection("เวลา 03:00 น. มีเสียงฝีเท้าที่หน้าประตู"), "night");
assert.deepEqual(planAutoMixMotionBeatIndices([{ text: "ยอดขายเพิ่ม 35%" }]), [0]);
console.log("PASS narrative motion across themes, style cards, AutoMix, explicit picks and data controls");
