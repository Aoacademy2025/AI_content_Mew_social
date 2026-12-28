import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createCanvas } from "@napi-rs/canvas";
import { clipDirection, directionForInsert, directMotionWindows } from "../src/lib/motion-direction";
import { motionTemplateEntry, normalizeMotionTemplateConfig, planMotionSceneForWindow } from "../src/lib/motion-broll-catalog";
import { CURRENT_LOOK, withLookText } from "../src/lib/look";
import { paintMotionBrollCanvas } from "../src/remotion/MotionBrollScene";

const template = planMotionSceneForWindow({themeId:"apple-bento-glass", templateId:"bento.glass-metrics",windowIndex:1,totalWindows:3,spokenText:"ปิดไฟก่อนนอน"});
const original = JSON.stringify(template);
const looks = [
  ["thai-ghost","night","เงาผีในบ้านร้าง"],
  ["health-simple","wellness","การนอนหลับเพื่อสุขภาพ"],
  ["clip-faceless-doodle-explainer","illustrated","การ์ตูนที่เล่าเรื่องด้วยภาพวาด"],
] as const;
for (const [templateId, direction, text] of looks) {
  const look = clipDirection({styleSlug:templateId,text});
  assert.equal(look?.direction, direction);
  assert.equal(clipDirection({text})?.direction, direction);
  for (const src of ["ai.jpg","stock.jpg","ai.mp4","stock.mp4"]) {
    const first = {src};
    const rows = directMotionWindows([first,{src:"motion://bento.glass-metrics",motionTemplate:template}],look)!;
    assert.equal(rows[0],first);
    const saved = normalizeMotionTemplateConfig(JSON.parse(JSON.stringify(rows[1].motionTemplate)))!;
    assert.equal(saved.brandCi?.direction,direction);
    assert.deepEqual(saved.props,template.props);
    const brand = directionForInsert({motionLook:look},null, "", {fontFamily:"Kanit"});
    assert.equal(brand?.direction,direction);
    const canvas=createCanvas(375,667);
    paintMotionBrollCanvas(canvas as unknown as HTMLCanvasElement,saved,.6, { look: 2 });
    const ctx=canvas.getContext("2d");
    const rgb=ctx.getImageData(20,60,1,1).data;
    assert.ok(direction==="night" ? rgb[0]<80 && rgb[2]<125 : rgb[1]>140, String(rgb));
  }
}
assert.equal(JSON.stringify(template),original);
assert.equal(clipDirection({text:"ผีเสื้อบินในสวน"}),undefined);
assert.equal(clipDirection({text:"เรื่องทั่วไป"}),undefined);
assert.equal(clipDirection({templateId:"health-simple",text:"เล่าเรื่องบ้านร้าง",palette:["#123456","#456789","#FFFFFF"]})?.primaryColor,"#456789");
assert.equal(directionForInsert({motionLook:{direction:"unknown"}},null,"",{}),undefined);
console.log("PASS direction inheritance, neutral fallback, brand, persistence and rendered pixels across four media sources");
const night = clipDirection({templateId:"thai-ghost"})!;
const locked = {motionTemplate:{...template,brandCi:night}};
const manual = {motionTemplate:{templateId:"bento.glass-metrics",title:"ตั้งใจใช้สีเดิม"}};
for (const row of [locked,manual]) {
  assert.equal(directMotionWindows([row],clipDirection({templateId:"health-simple"}))![0],row);
}
assert.equal(directionForInsert({motionLook:night,motionLookTemplateId:"thai-ghost"},"health-simple","",{})?.direction,"wellness");
assert.equal(clipDirection({text:"การนอนหลับ",motionThemeId:"doodle-explainer"})?.direction,"illustrated");
assert.equal(clipDirection({styleSlug:"clip-heritage-streetfood-story",palette:["#1C1917","#F59E0B","#FEF3C7"]})?.backgroundColor,"#1C1917");

// Fragment extraction can separate numbers from units or a Thai noun from its ending.
for (const spokenText of ["ราคาเดิม 590 บาท เหลือ 490 บาท","ขาตั้งปรับได้ 3 ระดับ","ในกล่องมีสายชาร์จแต่ไม่มีหัวปลั๊ก"]) {
  const canvas = createCanvas(375,667);
  const ctx = canvas.getContext("2d");
  const lines: string[] = [];
  ctx.fillText = line => { lines.push(line); };
  const config = planMotionSceneForWindow({
    themeId:"apple-bento-glass",templateId:"bento.pricing-verdict",windowIndex:1,totalWindows:3,
    spokenText, brandCi:clipDirection({templateId:"premium-product"}),
  });
  paintMotionBrollCanvas(canvas as unknown as HTMLCanvasElement,config,.85, { look: 2 });
  assert.equal(lines.join("").replace(/\s/g,""),spokenText.replace(/\s/g,""));
}

// The scripted Bento price tag must never signal an unspoken reduction.
function priceLines(spokenText: string, progress: number, title?: string) {
  const canvas = createCanvas(540, 960);
  const lines: string[] = [];
  canvas.getContext("2d").fillText = text => { lines.push(text); };
  const card = planMotionSceneForWindow({
    themeId: "apple-bento-glass", templateId: "bento.pricing-verdict",
    windowIndex: 0, totalWindows: 1, spokenText,
  });
  if (title) card.props = { ...card.props, title };
  const saved = JSON.stringify(card);
  paintMotionBrollCanvas(canvas as unknown as HTMLCanvasElement, card, progress, { look: 2 });
  assert.equal(JSON.stringify(card), saved);
  return lines;
}
const sale = "ราคาเดิม 590 บาท ตอนนี้เหลือ 490 บาท";
assert.deepEqual(priceLines(sale, .25), ["ราคาเดิม", "590 บาท"]);
assert.deepEqual(priceLines(sale, .75), ["ราคาเดิม", "590 บาท", "ตอนนี้เหลือ", "490 บาท"]);
assert.deepEqual(priceLines("ราคาเดิม ๑,๒๙๐ บาท เหลือ ๙๙๐ บาท", .75),
  ["ราคาเดิม", "๑,๒๙๐ บาท", "เหลือ", "๙๙๐ บาท"]);
assert.ok(priceLines(sale, .75, "ตัวเลือกของฉัน").includes("ตัวเลือกของฉัน"));
for (const text of [
  "ราคาเดิม 590 บาท เหลือ 690 บาท", "ราคาเดิม 590 บาท เหลือ 590 บาท",
  "ราคาเดิม 590 บาท เหลือ 490 ชิ้น", "ถ้าราคาเดิม 590 บาท เหลือ 490 บาท",
  "ราคาเดิม 590 บาท เหลือ 490 บาทไหม", "ราคาเดิม 5,90 บาท เหลือ 490 บาท",
]) {
  assert.ok(!priceLines(text, .75).includes("ราคาเดิม"), text);
}
console.log("PASS scripted Bento price order, Thai digits, units, qualifiers and preserved titles");

// Compare the illustrated area only. Changing the text alone is insufficient.
function artwork(styleSlug:string, spokenText:string, checklist=false) {
  const canvas = createCanvas(270,480);
  const card = planMotionSceneForWindow({
    themeId:checklist?"doodle-explainer":"apple-bento-glass",
    templateId:checklist?"doodle.step-checklist":"bento.glass-metrics",
    windowIndex:1,totalWindows:3,spokenText,brandCi:clipDirection({styleSlug}),
  });
  paintMotionBrollCanvas(canvas as unknown as HTMLCanvasElement,card,.67, { look: 2 });
  return Buffer.from(canvas.getContext("2d").getImageData(10,80,250,175).data);
}
for(const [slug, a, b] of [
  ["clip-tiktok-affiliate-unboxing","ราคา 490 บาท","ในกล่องมีอะไรบ้าง"],
  ["clip-tiktok-affiliate-unboxing","ชาร์จเต็มใน 2 ชั่วโมง","ขวด 450 มิลลิลิตร"],
  ["clip-2d-chronicle-legend","สมุดที่หายไป","ชุมชนโบราณ"],
  ["clip-news-fast","ฝนตกหนักในเขตเมือง","ตลาดเช้าในเมือง"],
]) assert.ok(!artwork(slug,a).equals(artwork(slug,b)), slug + " repeated unrelated artwork");
assert.ok(!artwork("clip-faceless-doodle-explainer","เตรียมดิน วางเมล็ด กลบดิน",true)
  .equals(artwork("clip-faceless-doodle-explainer","เงายาวขึ้น")));

// A clip without `look` is drawn as before looks were numbered. The sums are what the painter of
// that time told the canvas to do; text is measured narrow, so no line break decides them.
function drawing(paint: (canvas: HTMLCanvasElement, progress: number) => void) {
  const steps: string[] = [];
  const say = (value: unknown) => typeof value === "number" ? String(Math.round(value * 10) / 10 || 0) : typeof value === "string" ? value : "";
  const own: Record<string, unknown> = { measureText: (text: string) => ({ width: text.length * 2 }), globalAlpha: 1, lineWidth: 1, font: "10px x", filter: "none" };
  for (const kind of ["Linear", "Radial", "Conic"]) own[`create${kind}Gradient`] = () => ({ addColorStop: (at: number, color: string) => { steps.push(say(at) + color); } });
  const ctx = new Proxy(own, {
    get: (target, key) => key in target ? target[key as string] : (...args: unknown[]) => { steps.push(`${String(key)} ${args.map(say)}`); },
    set: (target, key, value) => { target[key as string] = value; steps.push(`${String(key)}=${say(value)}`); return true; },
  });
  for (const progress of [.2, .6, 1]) paint({ width: 540, height: 960, getContext: () => ctx } as unknown as HTMLCanvasElement, progress);
  return createHash("sha256").update(steps.join("\n")).digest("hex").slice(0, 12);
}
const FIRST_CARDS = [
  ["hyperframe.kinetic-stat", null, "อ่านหนังสือจบ 8 เล่ม", "cba528220c18"],
  ["doodle.before-after-split", "clip-comic-story", "เมื่อก่อนจดมือ ตอนนี้ใช้แอป", "3593dfe39ad5"],
  ["doodle.step-checklist", "clip-comic-story", "ผสมสี ทาสี รอแห้ง", "5767ac4ad2cf"],
  ["paper.chronicle-timeline", "clip-2d-chronicle-legend", "เรือนไทยหลังเก่า", "77549d8eece9"],
  ["paper.quote-stamp", "clip-news-fast", "ราคาทอง 40,000 บาท", "057a09103a80"],
  ["paper.headline-highlighter", "clip-news-fast", "ปิดโคมไฟก่อนนอน", "989a5b04b921"],
  ["bento.glass-metrics", "clip-value-vs-price-battle", "ปิดโคมไฟก่อนนอน", "f947575d348c"],
  ["bento.pricing-verdict", "clip-value-vs-price-battle", "จาก 590 บาท เหลือ 490 บาท", "8d1a3e590a3f"],
  ["chat.notification-stack", "clip-health-simple", "ปิดไฟก่อนนอน", "a3be50c8b93f"],
  ["paper.evidence-dossier", "clip-thai-ghost", "เงาผีในบ้านร้าง", "99b406b24df0"],
] as const;
const redrawn: string[] = [];
for (const [templateId, styleSlug, spokenText, sum] of FIRST_CARDS) {
  const themeId = motionTemplateEntry(templateId).themeId;
  const card = withLookText(undefined, () => planMotionSceneForWindow({
    themeId, templateId, windowIndex: 1, totalWindows: 3, spokenText,
    ...(styleSlug ? { brandCi: clipDirection({ styleSlug, text: spokenText }) } : {}),
  }));
  const at = (look?: unknown) => drawing((canvas, progress) => paintMotionBrollCanvas(canvas, card, progress, { look }));
  assert.equal(at(), sum, `${templateId} of an older clip is drawn as it was`);
  if (at(CURRENT_LOOK) !== sum) redrawn.push(templateId);
}
assert.ok(redrawn.length >= 6, `new clips have drawings of their own: ${redrawn}`);
// The story of an older clip, and the cards written for it, stay what they were.
const ghost = { text: "เรื่องผีในบ้านร้าง", motionThemeId: "doodle-explainer" } as const;
assert.equal(withLookText(undefined, () => clipDirection(ghost))?.direction, "illustrated");
assert.equal(clipDirection(ghost)?.direction, "night");
const nightCard = () => planMotionSceneForWindow({ themeId: "doodle-explainer", windowIndex: 1, totalWindows: 3, spokenText: ghost.text, brandCi: night }).themeId;
assert.equal(withLookText(undefined, nightCard), "doodle-explainer");
assert.equal(nightCard(), "paper-cutout-doc");
console.log("PASS an older clip keeps its cards, its story and its layouts");
