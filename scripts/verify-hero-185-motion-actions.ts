import { captionCoversMotion } from "../src/remotion/ClipMotionArt";
import { motionAction, motionSubject } from "../src/remotion/MotionAction";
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
  paintMotionBrollCanvas(canvas as unknown as HTMLCanvasElement, config, p, { look: 2, suppressTopHeader });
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

// Compare the artwork alone. Changing the caption must not disguise a repeated icon.
for (const [style, a, b] of [
  [doodle, "ฝูงมดเดินตามกัน", "ลูกโป่งลอยขึ้น"],
  [doodle, "ผสมสีบนจาน", "พับกระดาษเป็นลอน"],
  [doodle, "วาดวงกลมด้วยเชือกได้ไหม", "เราจะวาดวงกลมได้ไหม"],
  [shop, "มีสายชาร์จแต่ไม่มีหัวปลั๊ก", "แบตเตอรี่ใกล้หมด"],
  [shop, "ขาตั้งปรับระดับได้", "มีแผ่นกรองฝุ่น"],
  [shop, "เปิดฝาออก", "ลองรูดซิปกระเป๋า"],
  [shop, "ปากกาหนัก 20 กรัม", "ถุงนี้หนัก 20 กรัม"],
  ["clip-news-fast", "ปิดสะพานข้ามแม่น้ำ", "เปิดห้องสมุด"],
  ["clip-news-fast", "รถไฟเปลี่ยนชานชาลา", "รับบริจาคสิ่งของ"],
  ["clip-news-fast", "ทางเดินริมคลอง", "ขยายพื้นที่สีเขียว"],
  ["clip-2d-chronicle-legend", "เผาเครื่องปั้นในเตาเผา", "จากทางเกวียนสู่ถนน"],
  ["clip-2d-chronicle-legend", "เรือนริมน้ำ", "ตลาดน้ำเก่า"],
  ["clip-2d-chronicle-legend", "ประตูเมืองยามเช้า", "แพไม้กลางน้ำ"],
]) {
  const last = frame(style, a, 0.81);
  assert.ok(!last.pixels.equals(frame(style, b, 0.81).pixels), a + " repeats " + b);
  assert.ok(!last.pixels.equals(frame(style, a, 0.16).pixels), a + " is static");
  assert.equal(last.words, a.replace(/\s/g, ""));
  assert.ok(last.pixels.equals(frame(style, a, 0.81).pixels));
}
console.log("PASS subject-specific art, visible motion and verbatim captions");
const news = "clip-news-fast";
for (const [sentence, fact] of [
  ["เปิดลงทะเบียนอีก 30 นาที", "30 นาที"],
  ["ปากกาด้ามนี้หนัก 12 กรัม", "12 กรัม"],
]) {
  const config = planMotionSceneForWindow({
    themeId: "apple-bento-glass",
    templateId: "bento.glass-metrics",
    spokenText: sentence,
    windowIndex: 1,
    totalWindows: 3,
    brandCi: clipDirection({ styleSlug: news, fontFamily: "Thonburi" }),
  });
  const canvas = createCanvas(375, 667);
  const lines: string[] = [];
  canvas.getContext("2d").fillText = (line) => {
    lines.push(line);
  };
  paintMotionBrollCanvas(canvas as unknown as HTMLCanvasElement, config, 0.7, { look: 2 });
  assert.ok(
    lines.some((line) => line.includes(fact)),
    JSON.stringify(lines),
  );
}
const park = frame(news, "เพิ่มพื้นที่สีเขียว 15%", 0.75).pixels;
let green = 0;
for (let i = 0; i < park.length; i += 4) if (park[i + 1] > park[i] + 20 && park[i + 1] > park[i + 2] + 10) green++;
assert.ok(green > 500, "missing green canopy");

assert.equal(motionSubject("product", "มีสายชาร์จแต่ไม่มีหัวปลั๊ก"), "cable");
assert.equal(motionSubject("product", "ไม่มีสายชาร์จ"), undefined);
assert.equal(motionSubject("illustrated", "หมดงานวันนี้"), undefined);
assert.equal(motionSubject("editorial", "สะพานฟัน"), undefined);
assert.equal(motionAction("archive", "ประตูเมืองยังไม่เปิด"), undefined);
assert.equal(motionAction("product", "ห้ามเปิดฝาขวด"), undefined);
assert.equal(motionAction("product", "ขาตั้งปรับไม่ได้"), undefined);
assert.equal(motionAction("product", "เปิดซิปกระเป๋า"), "unzip");
console.log("PASS colour meaning, quantities, negative scope and ambiguous nouns");

// Paired controls isolate the verb. A prohibition, a hypothetical and a
// descriptive noun must not perform the action shown in the affirmative.
const archive = "clip-2d-chronicle-legend";
for (const [style, verb, neutral] of [
  [news, "ปิดสะพาน 2 วัน", "สะพานข้ามคลอง"],
  [news, "รถไฟเปลี่ยนชานชาลา", "รถไฟที่ชานชาลา"],
  [shop, "ลองจับแก้วตอนมือเปียก", "แก้วน้ำ"],
  [shop, "ซิปด้านข้างเปิดได้โดยไม่ต้องยกของ", "ซิปด้านข้าง"],
  [archive, "จากทางเกวียนสู่ถนนสายแรก", "ถนนสายแรก"],
  [archive, "เรือนริมฝั่งแม่น้ำ", "ตลาดริมน้ำ"],
]) {
  const pose = frame(style, verb, 0.73);
  assert.ok(!pose.pixels.equals(frame(style, neutral, 0.73).pixels), verb + " still shows " + neutral);
  assert.ok(!pose.pixels.equals(frame(style, verb, 0.19).pixels), verb + " has no motion");
  assert.equal(pose.words, verb.replace(/\s/g, ""));
  assert.ok(pose.pixels.equals(frame(style, verb, 0.73).pixels));
}
for (const [dir, line] of [
  ["editorial", "เปิดสะพานแล้ว"],
  ["editorial", "ยังไม่ปิดสะพาน"],
  ["editorial", "ปิดสะพานฟัน"],
  ["editorial", "รถไฟไม่เปลี่ยนชานชาลา"],
  ["product", "ห้ามจับแก้ว"],
  ["product", "แก้วน้ำใบนี้"],
  ["product", "ซิปด้านข้างเปิดไม่ได้"],
  ["product", "อย่าเปิดซิปโดยไม่ต้องขออนุญาต"],
  ["product", "เปิดฝาได้ไหม"],
  ["archive", "อดีตของถนนสายแรก"],
] as const)
  assert.equal(motionAction(dir, line), undefined, line);
console.log("PASS contrastive verbs and safe neutral poses");

const covered = planMotionSceneForWindow({
  themeId: "apple-bento-glass",
  templateId: "bento.glass-metrics",
  spokenText: "ปิดสะพาน 2 วัน",
  windowIndex: 1,
  totalWindows: 3,
  brandCi: clipDirection({ styleSlug: news }),
});
const sub = (text: string, visibleStart: number, dur: number) => ({ popup: { text }, visibleStart, dur });
const parts = [sub("ปิดสะพาน", 3, 31), sub("2 วัน", 34, 33)];
function capture(coveredByCaptions: boolean, config = covered) {
  const canvas = createCanvas(375, 667);
  const lines: string[] = [];
  canvas.getContext("2d").fillText = (line) => {
    lines.push(line);
  };
  paintMotionBrollCanvas(canvas as unknown as HTMLCanvasElement, config, 0.54, { look: 2, coveredByCaptions });
  return lines.join("").replace(/\s/g, "");
}
assert.equal(capture(false), "ปิดสะพาน2วัน");
assert.equal(capture(true), "", "duplicate label above the visible subtitles");
assert.ok(capture(true, { ...covered, props: { ...covered.props, title: "แจ้งเตือนพิเศษ" } }).includes("แจ้งเตือนพิเศษ"));
const matches = (captions: typeof parts) => captionCoversMotion(covered.props?.subtitle, captions, 0, 72, 24);
assert.ok(matches(parts));
assert.ok(!matches([]));
assert.ok(!matches(parts.slice(0, 1)));
assert.ok(!matches([parts[0], sub("3 วัน", 34, 33)]));
assert.ok(!matches([sub("ปิดสะพาน 2 วัน", 60, 50)]));
assert.ok(!matches([sub("ปิดสะพาน", 3, 10), sub("2 วัน", 55, 11)]));
assert.ok(!matches([sub("ปิดสะพาน 2 วัน", 0, 3)]));
console.log("PASS exact visible caption coverage and fallback to original labels");
// A short spoken phrase can finish before a three-second illustration holds.
assert.ok(matches([sub("ปิดสะพาน 2 วัน", 3, 35)]), "a complete 1.46s caption duplicated during the hold");
assert.ok(!matches([sub("ปิดสะพาน 2 วัน", 3, 11)]));
assert.ok(!matches([sub("ปิดสะพาน 2 วัน", 32, 39)]));
assert.equal(motionSubject("editorial", "ดูฝุ่นบนแผ่นกรอง"), "filter");
assert.equal(motionSubject("editorial", "ไม่มีแผ่นกรอง"), undefined);
assert.equal(motionAction("product", "ปิดซิป"), undefined);
assert.equal(motionAction("product", "อย่าจับแก้วตอนมือเปียก"), undefined);
assert.equal(motionAction("editorial", "ถ้าปิดสะพาน"), undefined);
assert.equal(motionAction("editorial", "เปิดสะพานให้รถวิ่ง"), undefined);
