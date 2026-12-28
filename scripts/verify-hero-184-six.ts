import assert from "node:assert/strict";
import test from "node:test";
import { createCanvas } from "@napi-rs/canvas";
import { fixtures } from "./style-pilot";
import { clipDirection } from "../src/lib/motion-direction";
import { motionTemplateEntry, planMotionSceneForWindow } from "../src/lib/motion-broll-catalog";
import { cardCutBoundaries, snapCardsToWordBoundaries, tokenizeWords } from "../src/lib/tts-timing";
import { groupTimedCaptionWords } from "../src/lib/word-caption-groups";
import { motionAction, paintAction } from "../src/remotion/MotionAction";
import { paintMotionBrollCanvas } from "../src/remotion/MotionBrollScene";

const colors = { paper: "#FDF8EC", primary: "#EF4444", accent: "#FACC15", ink: "#202020" };
function drawing(action: Parameters<typeof paintAction>[1], p: number, text: string) {
  const ctx = createCanvas(540, 960).getContext("2d");
  const tip = paintAction(ctx as unknown as CanvasRenderingContext2D, action, p, colors, text, true);
  return { tip, pixel: (x: number, y: number) => [...ctx.getImageData(x, y, 1, 1).data] };
}

function frame(id: number, p: number, coveredByCaptions = true, title?: string, overFootage = false) {
  const { script, slug, templateId } = fixtures[id - 1];
  const cfg = planMotionSceneForWindow({
    themeId: motionTemplateEntry(templateId).themeId, windowIndex: 1, totalWindows: 3,
    templateId, spokenText: script, brandCi: clipDirection({ styleSlug: slug }),
  });
  if (title) cfg.props = { ...cfg.props, title };
  if (overFootage && cfg.brandCi) {
    const sample = { color: "#857651", texture: .3, movement: .2 };
    cfg.brandCi.footage = { before: sample, after: sample };
  }
  const canvas = createCanvas(540, 960);
  const ctx = canvas.getContext("2d");
  const lines: string[] = [];
  ctx.fillText = (s) => { lines.push(s); };
  paintMotionBrollCanvas(canvas as unknown as HTMLCanvasElement, cfg, p, { look: 2, coveredByCaptions, overFootage });
  const feet = ctx.getImageData(105, 600, 330, 35).data;
  return { feet: feet.some((v, i) => i % 4 === 0 && v > 210), text: lines.join("").replace(/\s/g, ""), art: Buffer.from(ctx.getImageData(70, 335, 400, 288).data) };
}

test("fold a plain sheet, press, leave a visible crease", () => {
  const sheet = (p: number) => drawing("fold-unfold", p, fixtures[3].script);
  assert.ok(sheet(.5).pixel(175, 333)[1] > 200, "reverse face looks like a coloured cover");
  assert.notDeepEqual(sheet(.01).pixel(270, 350), sheet(1).pixel(270, 350));
  assert.ok(sheet(1).pixel(375, 330)[3] > 0);
});

test("the tethered pencil leaves an open arc, only for a drawing question", () => {
  const arc = (p: number, text = fixtures[8].script) => drawing("string", p, text);
  assert.ok(arc(.8).pixel(387, 351)[3] > 200, "missing ink behind pencil");
  assert.ok(arc(.05).pixel(387, 351)[3] < 100);
  assert.ok(arc(1).pixel(220, 242)[3] < 100);
  for (const text of ["วงกลมกับเชือก", "ถ้าเราวาดวงกลมด้วยเชือก", "วาดวงกลมด้วยเชือกไม่ได้"])
    assert.ok(arc(.8, text).pixel(387, 351)[3] < 100);
  for (const p of [.05, .35, .7, .98]) {
    const tip = arc(p).tip!;
    assert.ok(Math.abs(Math.hypot(tip.x - 268, tip.y - 351) - 119) < .01);
  }
});

test("desk shows one feature at a time with full captions, keeps custom copy", () => {
  assert.equal(frame(16, .15).text, "พับเก็บได้");
  assert.equal(frame(16, .8).text, "ปรับระดับความสูง");
  assert.ok(frame(16, .01).feet && !frame(16, .22).feet && frame(16, .85).feet, "desk should fold before rising");
  assert.ok(!frame(16, .34).art.equals(frame(16, .8).art));
  assert.equal(frame(16, .8, false).text, fixtures[15].script);
  assert.match(frame(16, .8, true, "หัวข้อเฉพาะ").text, /หัวข้อเฉพาะ/);
});

test("the channel moves before the settlement, only on a stated move", () => {
  const text = fixtures[26].script;
  assert.equal(motionAction("archive", text), "river-shift");
  for (const s of ["ถ้า" + text, text + "ไหม", "แม่น้ำเปลี่ยนทาง ชุมชนไม่ย้ายเรือน", "บ้านริมแม่น้ำ"])
    assert.equal(motionAction("archive", s), undefined);
  assert.ok(!frame(27, .04).art.equals(frame(27, .45).art));
  assert.ok(!frame(27, .45).art.equals(frame(27, .91).art));
  assert.ok(frame(27, .91).art.equals(frame(27, .91).art));
  assert.ok(!cardCutBoundaries(text).includes("เมื่อแม่น้ำเปลี่ยน".length));
});

test("compare both baht amounts during the second caption, including over footage", () => {
  for (const overlay of [false, true]) {
    assert.equal(frame(31, .2, true, undefined, overlay).text, "ราคาเดิม590บาท");
    assert.equal(frame(31, .82, true, undefined, overlay).text, "ราคาเดิม590บาทเหลือ490บาท");
  }
  assert.equal(frame(31, .82, false).text, "ราคาเดิม590บาทเหลือ490บาท");
});

test("caption edges keep ทางเดิน together without crossing a preceding verb or space", () => {
  const text = fixtures[40].script;
  const edge = "เมืองเปิดทาง".length;
  assert.ok(!cardCutBoundaries(text).includes(edge), "split ทาง|เดิน");
  const cards = snapCardsToWordBoundaries([{ startChar: 0, endChar: edge }, { startChar: edge, endChar: text.length }], text);
  assert.deepEqual(cards.map(c => text.slice(c.startChar, c.endChar)), ["เมืองเปิด", "ทางเดินเลียบคลอง"]);
  assert.ok(cardCutBoundaries("เดินทางเดินเล่น").includes("เดินทาง".length));
  assert.ok(cardCutBoundaries("ทาง เดิน").includes("ทาง".length));
});

test("editor word-count captions keep both phrases and the original clock", () => {
  for (const id of [27, 41]) {
    const text = fixtures[id - 1].script;
    const words = tokenizeWords(text).map((w, i) => Object.freeze({ ...w, startMs: 300 * i, endMs: 300 * (i + 1) }));
    for (const n of [1, 2, 3, 4]) {
      const cards = groupTimedCaptionWords(words, n, text);
      assert.equal(cards.map(c => c.text).join("").replace(/\s/g, ""), text.replace(/\s/g, ""));
      assert.ok(cards.some(c => c.text.includes(id === 27 ? "เปลี่ยนทาง" : "ทางเดิน")), JSON.stringify(cards));
      assert.equal(cards[0].startMs, 0);
      assert.equal(cards.at(-1)?.endMs, 300 * words.length);
      assert.ok(cards.every((c, i) => !i || c.startMs === cards[i - 1].endMs));
    }
  }
});
