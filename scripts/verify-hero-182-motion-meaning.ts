import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { planMotionSceneForWindow as plan, type MotionThemeId } from "../src/lib/motion-broll-catalog";

const story = ["ทำไมขนมร้านนี้หอม", "เจ้าของร้านคั่วงาเองทุกเช้า", "กลิ่นหอมเริ่มตอนบดงา", "ค่อย ๆ พับแป้ง", "ลองดูชั้นแป้งตอนผ่าครึ่ง"];
const common = { totalWindows: 5, clipTitle: "ขนมงาคั่ว" };
for (const themeId of ["doodle-explainer", "apple-bento-glass", "cue-step-board", "hyperframe-kinetic"] as MotionThemeId[]) {
  story.forEach((spokenText, windowIndex) => {
    const scene = plan({ ...common, themeId, windowIndex, spokenText });
    assert.doesNotMatch(scene.templateId, /price|pricing|chart|split|metric|stat|screen|flow-diagram(?!$)/, spokenText);
    if (windowIndex) assert.notEqual(scene.title, common.clipTitle);
    assert.equal(scene.props.copySource, "script");
  });
}
const doodle = { ...common, themeId: "doodle-explainer" as const, windowIndex: 4 };
const bento = { ...doodle, themeId: "apple-bento-glass" as const };
assert.equal(plan({...doodle, spokenText:"พิมพ์คำว่า พร้อม ใต้คลิป"}).templateId, "doodle.price-slash-cta");
assert.equal(plan({...doodle, spokenText:"ขั้นแรกเตรียมแป้ง ขั้นที่สองนวดแป้ง ขั้นที่สามอบขนม"}).templateId, "doodle.three-cards-progression");
assert.equal(plan({...doodle, spokenText:"น้ำตกข้างบ้าน แต่ฝนตก"}).templateId, "doodle.hook-character");
assert.equal(plan({...bento, spokenText:"ยอดขายเพิ่มขึ้น 35%"}).templateId, "bento.glass-metrics");
assert.equal(plan({...bento, spokenText:"เก็บเงินจาก 100 บาท เป็น 200 บาท"}).templateId, "bento.feature-matrix");
assert.equal(plan({...bento, spokenText:"ลดเวลาจาก 20 นาที เหลือ 5 นาที"}).templateId, "bento.pricing-verdict");
assert.equal(plan({...bento, spokenText:"ส่วนแบ่ง 35%", allowedTemplateIds:["bento.feature-matrix"]}).templateId, "bento.feature-matrix");
assert.equal(plan({...doodle, spokenText:"ลองดูชั้นแป้ง", templateId:"doodle.screen-showcase"}).templateId, "doodle.screen-showcase");
assert.equal(plan({...doodle, spokenText:"ร้านคั่วงา", allowedTemplateIds:["bento.glass-metrics"]}).templateId, "doodle.hook-character");
const orchestrator = readFileSync("src/lib/mcp/orchestrator.ts","utf8");
assert.equal((orchestrator.match(/allowedTemplateIds: motionLayouts/g) ?? []).length, 2);
console.log("PASS automatic scene meaning, recipe, title, explicit pin and both planners");
