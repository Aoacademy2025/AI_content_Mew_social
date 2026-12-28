import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { createCanvas, GlobalFonts } from "@napi-rs/canvas";
import { fixtures } from "./style-pilot";
import { planMotionSceneForWindow, motionTemplateEntry } from "../src/lib/motion-broll-catalog";
import { paintMotionBrollCanvas } from "../src/remotion/MotionBrollScene";
import { cardCutBoundaries, tokenizeWords, snapCardsToWordBoundaries } from "../src/lib/tts-timing";
import { groupTimedCaptionWords } from "../src/lib/word-caption-groups";

// Optional offline frame evidence; the suite itself needs no font downloads.
if (process.env.HERO_184_FONT_FILE) GlobalFonts.registerFromPath(process.env.HERO_184_FONT_FILE, "Kanit");

function draw(id: number, end = 999, text = fixtures[id - 1].script, authored = false, captions = true) {
  const f = fixtures[id - 1];
  const cfg = planMotionSceneForWindow({ themeId: motionTemplateEntry(f.templateId).themeId,
    templateId: f.templateId, spokenText: text, windowIndex: 1, totalWindows: 3 });
  if (authored) cfg.props = { ...cfg.props, title: "หัวข้อเฉพาะ", items: ["ข้อมูลที่เขียนเอง"] };
  assert.equal(cfg.props?.subtitle, text);
  const canvas = createCanvas(540, 960), ctx = canvas.getContext("2d");
  const labels: {text: string; x: number; y: number; font: string; alpha: number}[] = [];
  const arcs: number[][] = [], rects: number[][] = [];
  const fillText = ctx.fillText.bind(ctx), arc = ctx.arc.bind(ctx), fillRect = ctx.fillRect.bind(ctx);
  ctx.fillText = (text, x, y, width) => { labels.push({text, x, y, font: ctx.font, alpha: ctx.globalAlpha}); fillText(text, x, y, width); };
  ctx.arc = (x,y,r,start,stop,ccw) => { arcs.push([x,y,r,start,stop]); arc(x,y,r,start,stop,ccw); };
  ctx.fillRect = (x,y,w,h) => { rects.push([x,y,w,h]); fillRect(x,y,w,h); };
  paintMotionBrollCanvas(canvas as unknown as HTMLCanvasElement, cfg, .8, {
    look: 2,
    coveredByCaptions: captions, captionEndChar: end,
  });
  return {labels, arcs, rects, canvas, text: labels.map(l=>l.text).join("").replace(/\s/g, "")};
}

test("percentage is a proportion, battery fill is the stated remaining charge", () => {
  assert.ok(draw(11).arcs.some(a => Math.abs(a[4]-a[3]-Math.PI*2*.2)<.001));
  assert.ok(draw(17).rects.some(r => Math.abs(r[2] / 280 - .37) < .001 && r[3] === 78));
  assert.ok(draw(17,999,"แบตเตอรี่เหลือ 62%").rects.some(r => Math.abs(r[2] / 280 - .62) < .001 && r[3] === 78));
});
// Exact geometry is a factual claim even when captions repeat a qualifier.
const metricQualifiers = [
  "ต่ำกว่า", "มากกว่า", "น้อยกว่า", "เกิน", "ไม่เกิน", "อย่างน้อย", "อย่างมาก",
  "ขั้นต่ำ", "สูงสุด", "ประมาณ", "ราว", "เกือบ", "ไม่ถึง", "กว่า", "ราว ๆ",
];
const metricClaims: [string, boolean][] = [
  ["โดยประมาณ ยอดขายลดลง 20%", false],
  ["คร่าว ๆ ยอดขายลดลง 20%", false],
  ["ยอดขายเกือบเพิ่มขึ้น 20%", false],
  ["ยอดขายเกือบลดลง 20%", false],
  ["ประเมินว่ายอดขายลดลง 20%", false],
  ["ราว ๆ แบตเตอรี่เหลือ 37%", false],
  ["งบประมาณลดลง 20%", true],
  ...["เป็นอย่างต่ำ", "อย่างต่ำ", "เหรอ", "กระมัง", "โดยคร่าว ๆ", "เป็นอย่างสูง"].map(q => [`แบตเตอรี่เหลือ 37% ${q}`, false] as [string, boolean]),
  ["แบตเตอรี่เหลือสัก 37%", false],
  ["เวลาเตรียมงานลดลง 20% อย่างต่ำ", false],
  ["เวลาเตรียมงานลดลงสัก 20%", false],
  ...[0, 1, 62, 100].map(n => [`แบตเตอรี่เหลือ ${n}%`, true] as [string, boolean]),
  ["เวลาเตรียมงานลดลง 12.5%", true],
  ["มีผู้สมัครเพิ่มขึ้น 12% จากเดือนก่อน", true],
  ["ยอดขายลดลง 15% จากปีก่อน", true],
  ["ยอดขายลดลง 15% จากปีก่อนโดยประมาณ", false],
  ...metricQualifiers.map(q => [`แบตเตอรี่เหลือ${q} 37%`, false] as [string, boolean]),
  ["อย่าให้แบตเตอรี่เหลือ 37%", false],
  ["หากแบตเตอรี่เหลือ 37%", false],
  ["แบตเตอรี่อาจเหลือ 37%", false],
  ["แบตเตอรี่เหลือ 37% หรือยัง", false],
  ["ทำไมแบตเตอรี่เหลือ 37%", false],
  ["แบตเตอรี่เหลือ 37% เป็นอย่างน้อย", false],
  ["แบตเตอรี่เหลือ 37% โดยประมาณ", false],
  ["แบตเตอรี่เหลือ 37% เป็นขั้นต่ำ", false],
  ["แบตเตอรี่น่าจะเหลือ 37%", false],
  ["แบตเตอรี่ควรเหลือ 37%", false],
  ["เหมือนแบตเตอรี่เหลือ 37%", false],
  ["แบตเตอรี่เหลือ 37% เป็นเป้าหมาย", false],
  ["แบตเตอรี่เหลือ 37% ขึ้นไป", false],
  ["แบตเตอรี่เหลือ 37% ลงมา", false],
  ["แบตเตอรี่เหลือ 37% หรือน้อยกว่า", false],
  ["แบตเตอรี่เหลือ 37%", true],
  ["แบตเตอรี่เหลือ 37% พอดี", true],
  ["แบตเตอรี่เหลือ 37% แต่ไม่ชาร์จ", true],
  ["แบตเตอรี่เหลือ 37% แต่หากดับให้ชาร์จ", true],
  ["เวลาเตรียมงานลดลง 20%", true],
  ["งานชั่วคราวลดลง 20%", true],
  ["แบตเตอรี่อาจารย์เหลือ 37%", true],
  ["เวลาเตรียมงานลดลงอย่างน้อย 20%", false],
  ["เวลาเตรียมงานอาจลดลง 20%", false],
  ["อย่าให้เวลาเตรียมงานลดลง 20%", false],
  ["เวลาเตรียมงานลดลง 20% ไหม", false],
  ["เวลาเตรียมงานลดลง 20% แต่ไม่ลดคน", true],
];
for (const captions of [false, true]) for (const [text, exact] of metricClaims) {
  test(`R2.1 captions=${captions}: ${text}`, () => {
    const d = draw(17, 999, text, false, captions);
    const fill = d.rects.some(r => r[3] === 78);
    const arc = d.arcs.some(a => a[2] === 108 && a[4] - a[3] < Math.PI * 2);
    assert.equal(fill || arc, exact, text);
    assert.ok(d.text.includes(text.replace(/\s/gu, "")), `lost qualifier: ${d.text}`);
  });
}
test("duration has a timer icon and preserves number and unit", () => {
  for (const id of [13,19]) {
    const d=draw(id);
    assert.ok(d.arcs.some(a=>a[2]===36), "missing timer dial");
    assert.match(d.text,id===13 ? /45วินาที/ : /8นาที/);
    assert.ok(!d.arcs.some(a=>a[2]>80), "duration must not be a percentage gauge");
  }
});
test("alternatives follow the supplied caption clock and retain หรือ", () => {
  const first=draw(12, "บันทึกลงเครื่อง".length), last=draw(12);
  const alpha=(d: typeof first,s: string)=>{
    const x=s.startsWith("บันทึก")?148:392;
    assert.equal(d.labels.filter(l=>l.x===x).map(l=>l.text).join(""),s);
    return d.labels.find(l=>l.x===x)?.alpha;
  };
  assert.ok(alpha(first,"บันทึกลงเครื่อง")! > alpha(first,"ซิงก์ข้ามอุปกรณ์")!);
  assert.ok(alpha(last,"บันทึกลงเครื่อง")! < alpha(last,"ซิงก์ข้ามอุปกรณ์")!);
  assert.match(first.text,/หรือ/);
  assert.deepEqual(first.labels,draw(12,"บันทึกลงเครื่อง".length).labels);
});
test("rooms have equal cards, compartments and paper use compact labels", () => {
  const d=draw(14), a=d.labels.find(l=>l.x===148), b=d.labels.find(l=>l.x===392);
  assert.ok(a&&b); assert.equal(a.y,b.y); assert.equal(a.font,b.font);
  assert.match(draw(18).text,/ใบเสร็จ.*สัญญา/); assert.ok(!draw(18).text.includes("เก็บ"));
  assert.match(draw(20).text,/หน้าปก.*กระดาษด้าน.*เนื้อใน.*กระดาษบาง/);
  assert.ok(!draw(20).text.includes("ใช้"));
});
test("authored, captionless and nonliteral copy survives", () => {
  for (const id of [11,12,13,14,17,18,19,20]) {
    assert.match(draw(id,999,undefined,true).text,/หัวข้อเฉพาะ/);
    const plain=draw(id,999,undefined,false,false).text;
    for(const word of tokenizeWords(fixtures[id-1].script)) assert.ok(plain.includes(word.word), `${id}: ${word.word}`);
  }
  for (const text of ["ถ้าแบตเตอรี่เหลือ 37%", "แบตเตอรี่ไม่ได้เหลือ 37%", "แบตเตอรี่เหลือ 37% ไหม", "หากแบตเตอรี่เหลือ 37%", "เหมือนแบตเตอรี่เหลือ 37%", "แบตเตอรี่เหลือ 37% หรือเปล่า"]) {
    const d=draw(17,999,text); assert.ok(!d.rects.some(r=>r[3]===78)); assert.ok(d.text.includes(text.replace(/\s/g,"")));
  }
});

test("shared caption boundaries keep semantic Thai phrases and the original clock", () => {
  for (const [id,phrase] of [[8,"ทิศเหนือ"],[13,"ใช้เวลา"],[37,"ของทุกชิ้น"],[43,"ชั่วคราว"],[45,"สำหรับผู้"]] as const) {
    const text=fixtures[id-1].script, start=text.indexOf(phrase), stop=start+phrase.length;
    assert.ok(!cardCutBoundaries(text).some(c=>c>start&&c<stop), `${id} split ${phrase}`);
    const words=tokenizeWords(text).map((w,i)=>Object.freeze({...w,startMs:100+i*307,endMs:350+i*307}));
    for (const n of [1,2,3,4]) {
      const cards=groupTimedCaptionWords(words,n,text);
      assert.equal(cards.map(c=>c.text).join("").replace(/\s/g,""),text.replace(/\s/g,""));
      assert.ok(cards.some(c=>c.text.includes(phrase)), `${id}/${n}: ${JSON.stringify(cards)}`);
      assert.ok(cards.every(c=>words.some(w=>w.startMs===c.startMs)&&words.some(w=>w.endMs===c.endMs)));
    }
  }
});
test("spaced steps break after the first complete instruction", () => {
  const text=fixtures[1].script;
  const words=tokenizeWords(text).map((w,i)=>({...w,startMs:i*300,endMs:(i+1)*300}));
  assert.equal(groupTimedCaptionWords(words,3,text)[0].text,"เตรียมดิน");
  const duration=fixtures[12].script, edge=duration.indexOf("เวลา");
  const timed=tokenizeWords(duration).map((w,i)=>({...w,startMs:i*300,endMs:(i+1)*300}));
  assert.deepEqual(groupTimedCaptionWords(timed,3,duration).map(c=>c.text),["หนึ่งรอบใช้เวลา","45 วินาที"]);
  const library=fixtures[44].script;
  assert.deepEqual(groupTimedCaptionWords(tokenizeWords(library).map((w,i)=>({...w,startMs:i*300,endMs:(i+1)*300})),3,library).slice(-2).map(c=>c.text),["สำหรับผู้ที่ต้องการ","ใช้สมาธิ"]);
  assert.deepEqual(snapCardsToWordBoundaries([{startChar:0,endChar:edge},{startChar:edge,endChar:duration.length}],duration).map(c=>duration.slice(c.startChar,c.endChar).trim()),["หนึ่งรอบใช้เวลา","45 วินาที"]);
  assert.ok(cardCutBoundaries("ทิศ เหนือ").includes(3));
});

if (process.env.HERO_184_FRAME_DIR) {
  const dir = process.env.HERO_184_FRAME_DIR;
  mkdirSync(dir, { recursive: true });
  const sheet = createCanvas(1080, 960), ctx = sheet.getContext("2d");
  for (const [i, id] of [11,12,13,14,17,18,19,20].entries()) {
    for (const [name, end] of [["first", 1], ["last", 999]] as const) {
      const {canvas} = draw(id, end);
      writeFileSync(path.join(dir, `${id}-${name}.png`), canvas.toBuffer("image/png"));
      if (name === "last") ctx.drawImage(canvas, i % 4 * 270, Math.floor(i / 4) * 480, 270, 480);
    }
  }
  writeFileSync(path.join(dir, "contact.png"), sheet.toBuffer("image/png"));
}
