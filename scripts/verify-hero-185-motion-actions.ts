import { motionAction } from "../src/remotion/MotionAction";
import assert from "node:assert/strict";
import { createCanvas } from "@napi-rs/canvas";
import { clipDirection } from "../src/lib/motion-direction";
import { planMotionSceneForWindow } from "../src/lib/motion-broll-catalog";
import { paintMotionBrollCanvas } from "../src/remotion/MotionBrollScene";

function frame(styleSlug: string, spokenText: string, p: number, suppressTopHeader = false) {
  const config = planMotionSceneForWindow({
    themeId: styleSlug === doodle ? "doodle-explainer" : "apple-bento-glass",
    templateId: styleSlug === doodle ? "doodle.step-checklist" : "bento.glass-metrics",
    windowIndex: 1,
    totalWindows: 3,
    spokenText,
    brandCi: clipDirection({ styleSlug }),
  });
  const canvas = createCanvas(375, 667);
  const ctx = canvas.getContext("2d");
  const words: string[] = [];
  ctx.fillText = (s) => {
    words.push(s);
  };
  paintMotionBrollCanvas(canvas as unknown as HTMLCanvasElement, config, p, { suppressTopHeader });
  return {
    header: Buffer.from(ctx.getImageData(0, 0, 375, 151).data),
    pixels: Buffer.from(ctx.getImageData(0, 105, 375, 265).data),
    words: words.join("").replace(/\s/g, ""),
  };
}

const dark = "clip-thai-ghost",
  wellness = "clip-health-simple",
  doodle = "clip-faceless-doodle-explainer";
const shop = "clip-tiktok-affiliate-unboxing";
for (const [style, a, b] of [
  [dark, "ประตูค่อย ๆ เปิดเอง", "ประตูค่อย ๆ ปิดเอง"],
  [wellness, "ปิดไฟก่อนนอน", "เปิดไฟข้างเตียง"],
  [shop, "เปิดกล่องดูของข้างใน", "ปิดกล่องให้สนิท"],
  [doodle, "เมล็ดเริ่มงอก", "พับครึ่ง รีดสัน กางออก"],
  [doodle, "เริ่มจากวาดวงกลม", "วางเมล็ดลงในดิน"],
  [wellness, "ค่อย ๆ เทน้ำลงในแก้ว", "ค่อย ๆ หายใจเข้า"],
  ["clip-news-fast", "รถไฟวิ่งผ่านเมือง", "เมืองเปิดทางเดินใหม่"],
  ["clip-2d-chronicle-legend", "เรือแล่นข้ามแม่น้ำ", "บ้านเก่าริมแม่น้ำ"],
]) {
  const start = frame(style, a, 0.05),
    end = frame(style, a, 0.92);
  assert.ok(!end.pixels.equals(frame(style, b, 0.92).pixels), a + " uses the same drawing as " + b);
  assert.ok(!start.pixels.equals(end.pixels), a + " does not move");
  assert.ok(end.pixels.equals(frame(style, a, 0.92).pixels), "seeking changed the frame");
  assert.equal(end.words, a.replace(/\s/g, ""), a);
}
console.log("PASS distinct action drawings, seek stability and intact Thai copy");

const controls = [
  ["night", "อย่าเปิดประตู"],
  ["night", "ประตูยังไม่เปิด"],
  ["night", "เปิดประตูเมือง"],
  ["night", "เปิดประตูแล้วปิดประตู"],
  ["wellness", "เปิดไฟล์รูป"],
  ["wellness", "เปิดไฟฉาย"],
  ["illustrated", "เมล็ดไม่งอก"],
  ["illustrated", "เราวาดวงกลมด้วยเชือกได้ไหม"],
  ["illustrated", "พับกระดาษได้ไหม"],
  ["product", "เปิดกล่องข้อความ"],
  ["product", "วิธีเลือกกล่อง"],
  ["product", "แก้วน้ำมีความจุ 450 มิลลิลิตร"],
  ["editorial", "รถไฟหยุดวิ่งผ่านเมือง"],
] as const;
for (const [d, text] of controls) assert.equal(motionAction(d, text), undefined, text);
assert.equal(motionAction("illustrated", "ทำไมเงาถึงยาวขึ้น"), "shadow");
assert.equal(motionAction("illustrated", "เปิดแผนที่ หาทิศเหนือ ลากเส้นตามถนน"), "map");
assert.equal(motionAction("illustrated", "นาฬิกาทรายเดินยังไง"), "hourglass");
assert.equal(motionAction("product", "ชาร์จเต็มใน 2 ชั่วโมง"), "charge");
assert.equal(motionAction("product", "ราคาเดิม 590 บาท เหลือ 490 บาท"), "price");
assert.equal(motionAction("wellness", "เปิดไฟข้างเตียง"), "lamp-on");
assert.equal(motionAction("wellness", "ปิดไฟก่อนนอน"), "lamp-off");
console.log("PASS negative instructions, implicit questions, ambiguity, nouns and explicit action choices");
for (const steps of [
  ["เตรียมดิน", "วางเมล็ด", "กลบดิน"],
  ["พับครึ่ง", "รีดสัน", "กางออก"],
]) {
  assert.deepEqual(
    [0.15, 0.45, 0.9].map((p) => frame(doodle, steps.join(" "), p).words),
    steps,
  );
}
assert.equal(frame(shop, "ราคาเดิม 590 บาท เหลือ 490 บาท", 0.85).words, "ราคาเดิม590บาทเหลือ490บาท");
console.log("PASS Thai steps and both prices with units");
const safe = frame(dark, "ประตูค่อย ๆ เปิดเอง", 0.92, true);
assert.ok(safe.header.equals(frame(dark, "ประตูค่อย ๆ ปิดเอง", 0.92, true).header), "action overlaps the headline");
assert.ok(!safe.header.equals(frame(dark, "ประตูค่อย ๆ เปิดเอง", 0.92, false).header), "headline reserve ignored");
assert.equal(frame(doodle, "ทำไมเงาถึงยาวขึ้น", 0.75).words, "ทำไมเงาถึงยาวขึ้น");
const map = ["เปิดแผนที่", "หาทิศเหนือ", "ลากเส้นตามถนน"];
assert.deepEqual(
  [0.15, 0.45, 0.9].map((p) => frame(doodle, map.join(" "), p).words),
  map,
);
assert.equal(motionAction("night", "แทนที่จะเปิดประตู"), undefined);
