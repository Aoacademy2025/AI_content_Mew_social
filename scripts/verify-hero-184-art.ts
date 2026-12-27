import assert from "node:assert/strict";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { createCanvas, GlobalFonts } from "@napi-rs/canvas";
import { motionAction, motionSubject, paintAction } from "../src/remotion/MotionAction";
import { paintMotionBrollCanvas } from "../src/remotion/MotionBrollScene";
import { clipDirection } from "../src/lib/motion-direction";
import { motionTemplateEntry, planMotionSceneForWindow } from "../src/lib/motion-broll-catalog";
import { fixtures } from "./style-pilot";

const colors = { paper: "#FFF5DD", primary: "#2668C7", accent: "#F7B733", ink: "#171717" };
// Local native-canvas evidence uses the installed Thai font. Browser renders
// continue to load the project's normal web fonts through their existing path.
const thaiFont = "/System/Library/Fonts/Supplemental/Thonburi.ttc";
const fontFamily = existsSync(thaiFont) && GlobalFonts.registerFromPath(thaiFont, "Thonburi") ? "Thonburi" : undefined;
type Direction = Parameters<typeof motionAction>[0];
function drawing(direction: Direction, text: string, p: number) {
  const action = motionAction(direction, text) ?? motionSubject(direction, text);
  assert.ok(action, `No subject: ${text}`);
  const canvas = createCanvas(540, 600);
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = colors.paper;
  ctx.fillRect(0, 0, 540, 600);
  const blocks: number[][] = [];
  const fillRect = ctx.fillRect.bind(ctx);
  ctx.fillRect = (x, y, w, h) => { blocks.push([x, y, w, h]); fillRect(x, y, w, h); };
  const focus = paintAction(ctx as unknown as CanvasRenderingContext2D, action, p, colors, text);
  return { canvas, blocks, focus, pixels: (x = 0, y = 0, w = 540, h = 600) => Buffer.from(ctx.getImageData(x, y, w, h).data) };
}
let failed = 0;
function check(name: string, run: () => void) {
  try { run(); console.log(`PASS ${name}`); }
  catch (error) { failed++; console.error(`FAIL ${name}: ${(error as Error).message}`); }
}
check("2: covering soil hides the seed, planting alone leaves it visible", () => {
  const covered = drawing("illustrated", "วางเมล็ดแล้วกลบดิน", .96);
  const exposed = drawing("illustrated", "วางเมล็ดลงดิน", .96);
  const seedPixels = (frame: ReturnType<typeof drawing>) => {
    const pixels = frame.pixels(255, 403, 30, 26);
    let count = 0;
    for (let i = 0; i < pixels.length; i += 4) if (pixels[i] > 180 && pixels[i + 1] > 100 && pixels[i + 2] < 100) count++;
    return count;
  };
  assert.ok(seedPixels(exposed) > 150);
  assert.equal(seedPixels(covered), 0, "seed remains drawn on top of covering soil");
});
check("6: mixing starts with separate colours and leaves paint at brush contact", () => {
  const early = drawing("illustrated", "ผสมสีบนจาน", .05);
  const late = drawing("illustrated", "ผสมสีบนจาน", .81);
  // Two paints wait on the board, and nothing is mixed before the brush has fetched them.
  const left = early.pixels(192, 280, 1, 1), right = early.pixels(329, 262, 1, 1);
  assert.ok(!left.equals(right), "both waiting paints have one colour");
  assert.ok(!late.pixels(338, 375, 1, 1).equals(early.pixels(338, 375, 1, 1)), "nothing was mixed");
});
check("7: flat and pleated sheets carry identical visible loads", () => {
  const { blocks } = drawing("illustrated", fixtures[6].script, .9);
  const loads = blocks.filter(([, , w, h]) => w === 38 && h === 32);
  assert.equal(loads.length, 2, "show one equal-sized load on each sheet");
  assert.notEqual(loads[0][0], loads[1][0]);
});
// Exercise the planner and shared painter, including captionless exports.
function runtimeArt(id: number, text: string, captions: boolean) {
  const f = fixtures[id - 1];
  const config = planMotionSceneForWindow({
    themeId: motionTemplateEntry(f.templateId).themeId, templateId: f.templateId,
    spokenText: text, windowIndex: 1, totalWindows: 3,
    brandCi: clipDirection({ styleSlug: f.slug, fontFamily }),
  });
  assert.equal(config.props?.subtitle, text);
  const canvas = createCanvas(540, 960), ctx = canvas.getContext("2d");
  const blocks: number[][] = [], lines: number[][] = [], labels: string[] = [];
  const fillRect = ctx.fillRect.bind(ctx), lineTo = ctx.lineTo.bind(ctx), fillText = ctx.fillText.bind(ctx);
  ctx.fillRect = (x, y, w, h) => { blocks.push([x, y, w, h]); fillRect(x, y, w, h); };
  ctx.lineTo = (x, y) => { lines.push([x, y]); lineTo(x, y); };
  ctx.fillText = (t, x, y, max) => { labels.push(t); fillText(t, x, y, max); };
  paintMotionBrollCanvas(canvas as unknown as HTMLCanvasElement, config, .9, { look: 2, coveredByCaptions: captions });
  if (!captions) assert.ok(labels.join("").replace(/\s/gu, "").includes(text.replace(/\s/gu, "")), text);
  return { loads: blocks.filter(r => r[2] === 38 && r[3] === 32).length,
    crossing: lines.some(([x, y]) => x === 484 && y === 409) };
}
const loadClaims: [string, boolean][] = [
  [fixtures[6].script, true],
  ["กระดาษเป็นลอนรับน้ำหนักได้", true],
  ["กระดาษเป็นลอนรับแรงได้", true],
  ["กระดาษเป็นลอนรับน้ำหนักได้ แต่ไม่กันน้ำ", true],
  ["กระดาษเป็นลอนรับน้ำหนักได้ แต่หากเปียกให้เก็บ", true],
  ["กระดาษเป็นลอนไม่กันน้ำ แต่รับน้ำหนักได้", true],
  ["หากกระดาษเป็นลอนไม่กันน้ำ แต่รับน้ำหนักได้", false],
  ["กระดาษเป็นลอนรับน้ำหนักได้อย่างมั่นคง", true],
  ["กระดาษพับเป็นลอนไม่รับน้ำหนัก", false],
  ["กระดาษเป็นลอนรับน้ำหนักไม่ได้", false],
  ["หากกระดาษเป็นลอนรับน้ำหนักได้", false],
  ["กระดาษเป็นลอนอาจรับน้ำหนักได้", false],
  ["อย่าให้กระดาษเป็นลอนรับน้ำหนัก", false],
  ["กระดาษเป็นลอนรับน้ำหนักได้ไหม", false],
  ["กระดาษเป็นลอนรับน้ำหนักได้หรือเปล่า", false],
  ["ทำไมกระดาษเป็นลอนไม่รับน้ำหนัก", false],
  ["ทำไมกระดาษเป็นลอนอาจรับน้ำหนักได้", false],
  ["กระดาษเป็นลอนสำหรับทดสอบน้ำหนัก", false],
  ["กระดาษเป็นลอนกับน้ำหนัก", false],
  ["กระดาษเป็นลอน", false],
  ["กระดาษเป็นลอน แต่กล่องรับน้ำหนักได้", false],
  ["กระดาษเป็นลอน แต่ไม่รับน้ำหนัก", false],
  ["กระดาษเป็นลอนรับน้ำหนักไม่ได้ แต่กันน้ำ", false],
];
const crossingClaims: [string, boolean][] = [
  [fixtures[29].script, true],
  ["สองฝั่งคลองเชื่อมถึงกันแล้ว", true],
  ["สองฝั่งคลองเชื่อมถึงกัน แต่ไม่เปิดไฟ", true],
  ["สองฝั่งคลองเชื่อมถึงกัน แต่หากฝนตกให้อยู่บ้าน", true],
  ["คลองไม่ลึก แต่สองฝั่งคลองเชื่อมถึงกัน", true],
  ["หากฝั่งคลองไม่ลึก แต่สองฝั่งคลองเชื่อมถึงกัน", false],
  ["สองฝั่งคลองเชื่อมถึงกันอย่างมั่นคง", true],
  ["หากสองฝั่งคลองเชื่อมถึงกัน จะเดินทางสะดวกขึ้น", false],
  ["สองฝั่งคลองอาจเชื่อมถึงกัน", false],
  ["ถ้าสองฝั่งคลองเชื่อมถึงกัน", false],
  ["เมื่อสองฝั่งคลองเชื่อมถึงกัน จะเดินทางง่ายขึ้น", false],
  ["อย่าเชื่อมสองฝั่งคลอง", false],
  ["ปฏิเสธการเชื่อมสองฝั่งคลอง", false],
  ["สองฝั่งคลองไร้การเชื่อมถึงกัน", false],
  ["สองฝั่งคลองเชื่อมถึงกันไหม", false],
  ["สองฝั่งคลองเชื่อมถึงกันหรือยัง", false],
  ["ทำไมสองฝั่งคลองยังไม่เชื่อมถึงกัน", false],
  ["สองฝั่งคลองน่าจะเชื่อมถึงกัน", false],
  ["สองฝั่งคลองจะเชื่อมถึงกัน", false],
  ["สองฝั่งคลองยังไม่เชื่อมถึงกัน แต่มีไฟ", false],
];
for (const captions of [false, true]) {
  for (const [text, supported] of loadClaims) check(`R1.1 captions=${captions}: ${text}`, () => {
    assert.equal(runtimeArt(7, text, captions).loads, supported ? 2 : 0);
  });
  for (const [text, supported] of crossingClaims) check(`R1.2 captions=${captions}: ${text}`, () => {
    assert.equal(motionAction("archive", text), supported ? "cross-canal" : undefined);
    assert.equal(runtimeArt(30, text, captions).crossing, supported);
  });
}
check("10: timer, note-taking and sharing use an explicit sequence", () => {
  assert.equal(motionAction("illustrated", fixtures[9].script), "observe-share");
  assert.equal(motionAction("illustrated", "จับเวลา จดรายละเอียด แล้วบอกเพื่อน"), "observe-share");
  assert.equal(motionAction("illustrated", "ถ้าตั้งเวลา จดสิ่งที่เห็น เล่าให้เพื่อนฟัง"), undefined);
});
check("21: crossing ferry has shore landings distinct from a cruising boat", () => {
  assert.ok(!drawing("archive", "เรือข้ามฟาก", .5).pixels(0, 380, 100, 100)
    .equals(drawing("archive", "เรือแล่นผ่าน", .5).pixels(0, 380, 100, 100)));
});
check("23: page-count briefs use a turning book, not the generic archive", () => {
  assert.equal(motionSubject("archive", fixtures[22].script), "book");
  assert.equal(motionSubject("archive", "เอกสารมี 4 หน้า"), "book");
  const text = "บันทึกมี 3 หน้า";
  for (const [rest, turning] of [[.15, .39], [.5, .64]]) {
    assert.ok(!drawing("archive", text, rest).pixels(270, 220, 190, 270)
      .equals(drawing("archive", text, turning).pixels(270, 220, 190, 270)), "missing page turn");
  }
});
check("26: time passage changes the paper condition without writing a date", () => {
  assert.ok(!drawing("archive", "สมุดที่หายไปนาน 20 ปี", .8).pixels()
    .equals(drawing("archive", "สมุดบันทึก", .8).pixels()));
});
check("28: an explicit kiln adds a visible kiln mouth to the pottery study", () => {
  assert.ok(!drawing("archive", "เตาเผาเก่าเล่าเรื่องช่างปั้น", .7).pixels()
    .equals(drawing("archive", "เครื่องปั้น", .7).pixels()));
});
check("30: connecting canal banks selects a crossing, not a promenade", () => {
  assert.equal(motionAction("archive", fixtures[29].script), "cross-canal");
  assert.equal(motionAction("archive", "สองฝั่งคลองยังไม่เชื่อมถึงกัน"), undefined);
});
check("crossing scope preserves existing archive action precedence", () => {
  assert.equal(motionAction("archive", "ทางเกวียนสู่ถนน สองฝั่งคลองเชื่อมถึงกัน"), "cart-road");
});
check("34: each specified stand level holds still before moving to the next", () => {
  const text = "ขาตั้งปรับได้ 3 ระดับ";
  for (const [a, b] of [[.12, .22], [.46, .56], [.84, .94]]) {
    assert.ok(drawing("product", text, a).pixels().equals(drawing("product", text, b).pixels()), `no dwell at ${a}`);
  }
  assert.ok(!drawing("product", text, .16).pixels().equals(drawing("product", text, .5).pixels()));
  assert.ok(!drawing("product", text, .5).pixels().equals(drawing("product", text, .9).pixels()));
});
check("37: a side zipper is distinct from a front zipper", () => {
  assert.ok(!drawing("product", "ซิปด้านข้างเปิดได้โดยไม่ต้องยกของ", .8).pixels()
    .equals(drawing("product", "ซิปหน้าเปิดได้โดยไม่ต้องยกของ", .8).pixels()));
});
check("43: station forecourt and temporary stalls differ from permanent market", () => {
  const temporary = drawing("editorial", "ตลาดเช้าย้ายไปหน้าสถานีชั่วคราว", .7);
  assert.ok(!temporary.pixels(80, 200, 380, 140).equals(drawing("editorial", "ตลาดเช้า", .7).pixels(80, 200, 380, 140)));
  assert.ok(!temporary.pixels(40, 340, 460, 180).equals(drawing("editorial", "ตลาดเช้าหน้าสถานี", .7).pixels(40, 340, 460, 180)));
});
check("45: reading space includes seating, not only shelves and a book", () => {
  assert.ok(!drawing("editorial", fixtures[44].script, .7).pixels()
    .equals(drawing("editorial", "ห้องสมุด", .7).pixels()));
});
check("46: relative opening time selects a countdown with no clock face", () => {
  assert.equal(motionAction("editorial", fixtures[45].script), "countdown");
  assert.equal(motionAction("editorial", "เริ่มรับสมัครอีก 15 นาที"), "countdown");
  assert.equal(motionAction("editorial", "เปิดลงทะเบียนเวลา 9 นาฬิกา"), undefined);
  assert.equal(motionAction("editorial", "ไม่เปิดลงทะเบียนอีก 30 นาที"), undefined);
});
check("new subject details respect the scope of negation", () => {
  for (const [direction, a, b] of [
    ["archive", "สมุดไม่เก่า", "สมุด"],
    ["archive", "เครื่องปั้นไม่มีเตาเผา", "เครื่องปั้น"],
    ["editorial", "ตลาดเช้าไม่ย้ายไปหน้าสถานีชั่วคราว", "ตลาดเช้า"],
    ["editorial", "ห้องสมุดไม่มีที่นั่งอ่าน", "ห้องสมุด"],
  ] as const) assert.ok(drawing(direction, a, .7).pixels().equals(drawing(direction, b, .7).pixels()), a);
});

// Real caller path: preserve copy, render all 50 cases on a phone, and seek
// backward/forward without retaining drawing state. Optional local evidence.
const selected = [2, 6, 7, 10, 21, 23, 26, 28, 30, 34, 37, 43, 45, 46];
const out = process.argv[2] ? resolve(process.argv[2]) : undefined;
if (out) mkdirSync(out, { recursive: true });
check("all 50 runtime scenes retain copy and deterministic phone frames", () => {
  for (const [index, f] of fixtures.entries()) {
    const config = planMotionSceneForWindow({
      themeId: motionTemplateEntry(f.templateId).themeId, templateId: f.templateId,
      spokenText: f.script, windowIndex: 1, totalWindows: 3, brandCi: clipDirection({ styleSlug: f.slug, fontFamily }),
    });
    const sheet = createCanvas(375 * 3, 667);
    const canvas = createCanvas(375, 667);
    const ctx = canvas.getContext("2d");
    const text: string[] = [];
    const fillText = ctx.fillText.bind(ctx);
    ctx.fillText = (s, x, y, max) => { text.push(s); fillText(s, x, y, max); };
    const paint = (p: number) => paintMotionBrollCanvas(canvas as unknown as HTMLCanvasElement, config, p, { look: 2 });
    for (const [i, p] of [.15, .5, .9].entries()) { paint(p); sheet.getContext("2d").drawImage(canvas, i * 375, 0); }
    const last = canvas.toBuffer("image/png");
    paint(.2); paint(.9);
    assert.ok(last.equals(canvas.toBuffer("image/png")), f.id + " is not seek stable");
    assert.ok(f.script.replace(/\s/gu, "").split("").every(char => text.join("").includes(char)), f.id + " lost copy");
    if (selected.includes(index + 1)) assert.ok(text.join("").replace(/\s/gu, "").includes(f.script.replace(/\s/gu, "")), f.id + " changed the sentence");
    if (out && selected.includes(index + 1)) writeFileSync(resolve(out, `row-${index + 1}.png`), sheet.toBuffer("image/png"));
    if (out && index === 22) {
      for (const [i, p] of [.39, .64, .9].entries()) { paint(p); sheet.getContext("2d").drawImage(canvas, i * 375, 0); }
      writeFileSync(resolve(out, "row-23-turns.png"), sheet.toBuffer("image/png"));
    }
    if (selected.includes(index + 1)) {
      for (const [i, p] of [.15, .5, .9].entries()) {
        paintMotionBrollCanvas(canvas as unknown as HTMLCanvasElement, config, p, { look: 2, coveredByCaptions: true, suppressTopHeader: true });
        sheet.getContext("2d").drawImage(canvas, i * 375, 0);
      }
      if (out) writeFileSync(resolve(out, `row-${index + 1}-caption-space.png`), sheet.toBuffer("image/png"));
    }
  }
});
if (failed) process.exitCode = 1;
