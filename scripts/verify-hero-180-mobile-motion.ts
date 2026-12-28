import assert from "node:assert/strict";
import { createCanvas } from "@napi-rs/canvas";
import { motionTemplateEntry, planMotionSceneForWindow, type MotionTemplateId } from "../src/lib/motion-broll-catalog";
import { paintMotionBrollCanvas } from "../src/remotion/MotionBrollScene";

function inspect(id: MotionTemplateId, text: string, details: string[], badgeText?: string) {
  const themeId = motionTemplateEntry(id).themeId;
  const config = planMotionSceneForWindow({
    themeId, templateId: id, windowIndex: 1, totalWindows: 4, spokenText: text,
    propsOverride: { title: text, headerText: text, subtitle: text, items: [" " + text + " ", ...details], badgeText },
  });
  const saved = JSON.stringify(config);
  const canvas = createCanvas(375, 667);
  const ctx = canvas.getContext("2d");
  const lines: {text:string; font:number; y:number}[] = [];
  const draw = ctx.fillText.bind(ctx);
  ctx.fillText = (line, x, y, max) => {
    const {a, d, f} = ctx.getTransform();
    lines.push({text:line.trim(),font: Number(ctx.font.match(/([.\d]+)px/)?.[1]) * a, y:y*d+f});
    draw(line, x, y, max);
  };
  paintMotionBrollCanvas(canvas as unknown as HTMLCanvasElement, config, .9, { look: 2, suppressTopHeader:true});
  assert.equal(JSON.stringify(config), saved);
  const painted = lines.map(l=>l.text).join("").replace(/\s/g,"");
  for (const phrase of [text,...details]) assert.equal(painted.split(phrase.replace(/\s/g,"")).length, 2, id+" "+painted);
  for (const line of lines.filter(l=>/[ก-๙0-9]/.test(l.text))) {
    assert.ok(line.font >= 15.9, JSON.stringify(line));
    assert.ok(line.y > 190 && line.y < 483, JSON.stringify(line));
  }
}
for (const id of ["doodle.hook-character","doodle.step-checklist","doodle.flow-diagram","doodle.three-cards-progression","bento.feature-matrix","bento.glass-metrics"] as const) {
  inspect(id,"งาคั่ว",["บดละเอียด","หอมขึ้น"]);
  inspect(id,"ส่วนแบ่งเพิ่มขึ้น",["เปรียบเทียบกับเดือนก่อน"],"35%");
  inspect(id,"ร้านกาแฟเล็ก ๆ ที่ยังคั่วเมล็ดกาแฟเองทุกเช้า",[]);
}
console.log("PASS 18 phone fixtures, unique script copy, phone size, safe area and immutable inputs");
const sample = planMotionSceneForWindow({themeId:"apple-bento-glass",templateId:"bento.glass-metrics",spokenText:"หนึ่งรอบใช้เวลา 45 วินาที",windowIndex:1,totalWindows:3});
const canvas = createCanvas(375,667);
const lines: string[] = [];
canvas.getContext("2d").fillText = line => {lines.push(line);};
paintMotionBrollCanvas(canvas as unknown as HTMLCanvasElement,sample,.85, { look: 2 });
assert.equal(lines.join("").split("วินาที").length,2);

// A lone value in a sentence deserves the same hierarchy as a standalone badge.
// The ring frames the fact, it does not encode a fabricated percentage.
for (const [source, value] of [
  ["แบตเตอรี่เหลือ 37%", "37%"],
  ["เวลาเตรียมงานลดลง 20%", "20%"],
  ["งานพิมพ์เสร็จใน 8 นาที", "8 นาที"],
  ["หนึ่งรอบใช้เวลา 45 วินาที", "45 วินาที"],
]) {
  const card = planMotionSceneForWindow({themeId:"apple-bento-glass",templateId:"bento.glass-metrics",spokenText:source,windowIndex:1,totalWindows:3});
  const draws: {text:string; size:number; y:number}[] = [];
  const ctx=canvas.getContext("2d");
  ctx.fillText=(text,_,y)=>{const {a,d,f}=ctx.getTransform(); draws.push({text,size:a*Number(ctx.font.match(/([.\d]+)px/)?.[1]),y:d*y+f});};
  paintMotionBrollCanvas(canvas as unknown as HTMLCanvasElement,card,.85,{ look: 2, suppressTopHeader:true});
  assert.equal(draws.map(r=>r.text).join("").replace(/\s/g,""), source.replace(/\s/g,""));
  const fact=draws.find(r=>r.text===value);
  assert.ok(fact && fact.size>=31 && fact.y<473 && fact.y>190,JSON.stringify(draws));
}
for (const sentence of ["เก็บในเครื่อง หรือเก็บบนคลาวด์", "หน้าปกใช้กระดาษด้าน ส่วนเนื้อในใช้กระดาษบาง"]) {
  const card = planMotionSceneForWindow({themeId:"apple-bento-glass",templateId:"bento.feature-matrix",spokenText:sentence,windowIndex:1,totalWindows:3});
  lines.length = 0;
  canvas.getContext("2d").fillText = line => {lines.push(line);};
  paintMotionBrollCanvas(canvas as unknown as HTMLCanvasElement,card,.9, { look: 2 });
  assert.equal(lines.join("").replace(/\s/g,""),sentence.replace(/\s/g,""));
}
