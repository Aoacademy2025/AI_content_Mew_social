import assert from "node:assert/strict";
import { test } from "node:test";
import { createCanvas, GlobalFonts } from "@napi-rs/canvas";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { motionSubject, paintAction } from "../src/remotion/MotionAction";
import { paintMotionBrollCanvas } from "../src/remotion/MotionBrollScene";
import { planMotionSceneForWindow, type MotionTemplateConfig } from "../src/lib/motion-broll-catalog";

const font = "/System/Library/Fonts/Supplemental/Thonburi.ttc";
if (existsSync(font)) GlobalFonts.registerFromPath(font, "Kanit");
const colors = { paper: "#F8FAFC", primary: "#0F172A", accent: "#38BDF8", ink: "#000000" };
const subjects = [
  ["editorial", "เดินข้ามไปอีกฝั่งถึงสวน", ["เดินไปถึงสะพาน"], "park-bank"],
  ["editorial", "เตรียมสามอย่างก่อน", ["ช่างมาดูเครื่องปรับอากาศ", "จดรุ่นแอร์", "ถ่ายรูปแผ่นกรอง", "บอกช่างว่าเริ่มมีอาการเมื่อไร"], "ac-checklist"],
  ["editorial", "จดรุ่นเครื่องปรับอากาศ", [], "ac-model"],
  ["editorial", "ถ่ายภาพไส้กรอง", [], "filter-photo"],
  ["editorial", "แจ้งช่างว่าเริ่มมีอาการเมื่อไร", ["จดรุ่นแอร์"], "ac-onset"],
  ["editorial", "เข้าตลาดได้กลิ่นกะทิ", ["แคะขนมครก"], "cake-market"],
  ["editorial", "ค่อยเทแป้งใส่เบ้า", ["ขนมครก"], "cake-pour"],
  ["editorial", "รอจนขอบกรอบ", ["ขนมครก"], "cake-crisp"],
  ["editorial", "แคะขนมครกลงกล่อง", [], "cake-serve"],
  ["product", "จัดหน้าร้านให้เลือกสะดวก", [], "storefront"],
  ["product", "วางสินค้าขายดีด้านบน", [], "store-top"],
  ["product", "แยกหมวดให้หาเจอหน้าเดียว", ["จัดหน้าร้าน", "สินค้าขายดี"], "store-categories"],
  ["editorial", "เดินเท้าไปถึงหน้าสถานี", [], "station-walk"],
  ["editorial", "ก่อนออกจากบ้านเช็กสามอย่าง", ["ดูว่าฝนจะตกไหม", "เช็กรอบรถ", "หยิบร่ม"], "departure-checklist"],
  ["editorial", "ดูว่าฝนจะตกไหม", [], "weather-question"],
  ["editorial", "ตรวจรอบรถโดยสาร", [], "bus-schedule"],
  ["editorial", "หยิบร่มติดมือ", [], "umbrella"],
] as const;

function draw(subject: NonNullable<ReturnType<typeof motionSubject>>, p = .8, text = "", palette = colors) {
  const canvas = createCanvas(540, 600), ctx = canvas.getContext("2d");
  ctx.fillStyle = palette.paper; ctx.fillRect(0, 0, 540, 600);
  const labels: string[] = [];
  ctx.fillText = (s) => { labels.push(s); };
  paintAction(ctx as unknown as CanvasRenderingContext2D, subject, p, palette, text);
  return { canvas, labels, pixels: (x = 0, y = 0, w = 540, h = 600) => Buffer.from(ctx.getImageData(x, y, w, h).data) };
}

test("fresh subjects resolve from meaning, including bounded context", () => {
  for (const [direction, text, context, expected] of subjects)
    assert.equal(motionSubject(direction, text, context), expected, text);
});

test("paired steps on automatic cards preserve all context and reject unrelated clauses", () => {
  const onset = "บอกช่างว่าเริ่มมีอาการเมื่อไร";
  const model = "จดรุ่นเครื่องปรับอากาศ ถ่ายภาพไส้กรอง";
  assert.equal(motionSubject("editorial", onset, [model]), "ac-onset");
  assert.equal(motionSubject("editorial", "เตรียมสามอย่างก่อน", [model, onset]), "ac-checklist");
  assert.equal(motionSubject("editorial", onset, [model + " ถ่ายรูปเครื่องพิมพ์"]), undefined);
  assert.equal(motionSubject("editorial", onset, ["ไม่" + model]), undefined);
  const park = "เดินข้ามไปอีกฝั่งถึงสวน";
  assert.equal(motionSubject("editorial", park, ["เริ่มที่ตลาดเย็น เดินไปถึงสะพาน"]), "park-bank");
  assert.equal(motionSubject("editorial", park, ["ถ้าเริ่มที่ตลาดเย็น เดินไปถึงสะพาน"]), undefined);
  assert.equal(motionSubject("editorial", "ก่อนออกจากบ้าน เช็กสามอย่าง",
    ["ดูว่า ฝนจะตกไหม เช็กรอบรถ", "หยิบร่ม"]), "departure-checklist");
});

test("pouring vessel remains visible against a dark recipe background", () => {
  const frame = draw("cake-pour", .03, "", { paper: "#1C1917", primary: "#F59E0B", accent: "#FEF3C7", ink: "#FFFFFF" });
  assert.ok(!frame.pixels(145,230,10,10).equals(frame.pixels(20,230,10,10)), "vessel disappears into background");
});

test("isolated, negative, conditional and conflicting topics do not borrow an action", () => {
  for (const [text, context] of [
    ["รอให้ขอบกรอบ", []], ["เตรียมสามอย่าง", []], ["แยกหมวดในหน้าเดียว", []],
    ["รอให้ขอบกรอบ", ["ไม่ทำขนมครก"]], ["รอให้ขอบกรอบ", ["ขนมครก", "แพนเค้ก"]],
    ["ถ้ารอให้ขอบกรอบ", ["ขนมครก"]], ["ไม่แคะขนมครกใส่กล่อง", []],
    ["รอให้ขอบกรอบไหม", ["ขนมครก"]], ["หยิบร่มหรือหยิบหมวก", []],
    ["จดรุ่นเครื่องพิมพ์", ["จดรุ่นแอร์"]], ["เช็กรอบรถแข่ง", []],
    ["ข้ามไปสวนกระแส", []], ["จัดหน้าร้านไหม", []], ["เดินข้ามไปอีกฝั่งถึงสวน", []],
  ] as const) assert.equal(motionSubject("editorial", text, context), undefined, text);
  for (const [direction, text, context] of subjects) for (const guarded of ["ไม่"+text, "ถ้า"+text, text+"หรือเปล่า"]) {
    assert.equal(motionSubject(direction, guarded, context), motionSubject(direction, guarded), guarded);
  }
});

test("action art depicts changing objects, with no fabricated labels or clock readings", () => {
  const art = subjects.map(([d, text, context]) => draw(motionSubject(d, text, context)!, .8, text));
  assert.equal(new Set(art.map(a => a.pixels().toString("base64"))).size, subjects.length, "repeated art across distinct subjects");
  for (const [d, text, context, subject] of subjects) {
    const selected = motionSubject(d, text, context)!;
    const early = draw(selected, .03, text), late = draw(selected, .94, text);
    assert.deepEqual(late.labels, [], `${subject} invented visible labels`);
    if (subject !== "weather-question") assert.ok(!early.pixels().equals(late.pixels()), `${subject} has no action`);
    assert.ok(late.pixels().equals(draw(selected, .94, text).pixels()), `${subject} is not seek stable`);
  }
  // Semantic regions: filling a mold, browning its rim, and transferring a cake
  // into the serving tray must change those objects, not only a moving decoration.
  const cake = (s: "cake-pour" | "cake-crisp" | "cake-serve", p: number) => draw(s, p).pixels;
  assert.ok(!cake("cake-pour", .03)(145, 337, 50, 36).equals(cake("cake-pour", .94)(145, 337, 50, 36)));
  assert.ok(!cake("cake-crisp", .03)(145, 337, 50, 36).equals(cake("cake-crisp", .94)(145, 337, 50, 36)));
  assert.ok(!cake("cake-serve", .03)(355, 395, 85, 60).equals(cake("cake-serve", .94)(355, 395, 85, 60)));
});

test("caller copy, captionless scenes, and authored labels survive subject selection", () => {
  for (const [direction, text, context] of subjects) {
    const config = planMotionSceneForWindow({ themeId: "paper-cutout-doc", templateId: "paper.headline-highlighter",
      windowIndex: 0, totalWindows: 1, spokenText: text, brandCi: { ...colors, direction } });
    for (const authored of [false, true]) {
      if (authored) config.props = { ...config.props, title: "หัวข้อเฉพาะ", badgeText: "ข้อมูล 12 หน่วย" };
      const canvas = createCanvas(540, 960), ctx = canvas.getContext("2d");
      const labels: string[] = []; ctx.fillText = s => { labels.push(s); };
      const before = JSON.stringify(config);
      paintMotionBrollCanvas(canvas as unknown as HTMLCanvasElement, config, .8, { look: 2, artContext: context });
      assert.equal(JSON.stringify(config), before);
      assert.ok(labels.join("").replace(/\s/g, "").includes((authored ? "หัวข้อเฉพาะ" : text).replace(/\s/g, "")), text);
      if (authored) assert.ok(labels.join("").includes("12"));
      if (authored) {
        const withContext = canvas.toBuffer("image/png");
        paintMotionBrollCanvas(canvas as unknown as HTMLCanvasElement, config, .8, { look: 2 });
        assert.ok(withContext.equals(canvas.toBuffer("image/png")), "context overrode authored layout");
      } else {
        labels.length = 0;
        paintMotionBrollCanvas(canvas as unknown as HTMLCanvasElement, config, .8, { look: 2, artContext: context, coveredByCaptions: true });
        assert.equal(labels.length, 0, "covered captions duplicated on artwork");
      }
    }
  }
});

// Optional real planned configurations: no API, voice generation or fixture IDs
// in production. The directory supplies the six candidate output JSON files.
if (process.env.HERO_PREVIEW_INPUTS) test("actual planned scenes retain copy and deterministic phone frames", () => {
  const out = resolve(process.env.HERO_PREVIEW_EVIDENCE ?? "artifacts/hero-round2-task3b");
  mkdirSync(out, { recursive: true });
  const expected = [
    ["market", "bridge", "park-bank"], ["ac-checklist", "ac-model", "filter-photo", "ac-onset"],
    ["cake-market", "cake-pour", "cake-crisp", "cake-serve"], ["storefront", "store-top", "store-categories"],
    ["canal", "bridge", "station-walk"], ["departure-checklist", "weather-question", "bus-schedule", "umbrella"],
  ];
  for (let i = 1; i <= 6; i++) {
    const input = JSON.parse(readFileSync(resolve(process.env.HERO_PREVIEW_INPUTS!, `${i}.json`), "utf8")) as {
      bgVideos: { motionTemplate: MotionTemplateConfig; start: number }[];
      headlineHook: { enabled: boolean; durationMs: number; topPercent: number };
    };
    const context = input.bgVideos.map(b => b.motionTemplate.props?.subtitle ?? "");
    const sheet = createCanvas(context.length * 300, 3 * 534);
    const coveredSheet = createCanvas(context.length * 300, 534);
    for (const [j, b] of input.bgVideos.entries()) {
      const config = b.motionTemplate;
      const artContext = context.slice(Math.max(0, j-3),j+4);
      const suppressTopHeader = input.headlineHook.enabled && b.start < input.headlineHook.durationMs/1000 && input.headlineHook.topPercent <= 45;
      assert.equal(motionSubject(config.brandCi?.direction, context[j], artContext), expected[i - 1][j]);
      const canvas = createCanvas(300, 534);
      const ctx = canvas.getContext("2d"), labels: string[] = [];
      const fill = ctx.fillText.bind(ctx); ctx.fillText = (s, x, y, w) => { labels.push(s); fill(s,x,y,w); };
      for (const [k,p] of [.08,.5,.95].entries()) {
        paintMotionBrollCanvas(canvas as unknown as HTMLCanvasElement, config, p, { look: 2, artContext, suppressTopHeader });
        sheet.getContext("2d").drawImage(canvas, j * 300, k * 534);
      }
      const last = canvas.toBuffer("image/png");
      paintMotionBrollCanvas(canvas as unknown as HTMLCanvasElement, config, .12, { look: 2, artContext, suppressTopHeader });
      paintMotionBrollCanvas(canvas as unknown as HTMLCanvasElement, config, .95, { look: 2, artContext, suppressTopHeader });
      assert.ok(last.equals(canvas.toBuffer("image/png")));
      assert.ok(labels.join("").replace(/\s/g, "").includes(context[j].replace(/\s/g, "")));
      paintMotionBrollCanvas(canvas as unknown as HTMLCanvasElement, config, .95, { look: 2, artContext, suppressTopHeader, coveredByCaptions: true });
      coveredSheet.getContext("2d").drawImage(canvas, j * 300, 0);
    }
    writeFileSync(resolve(out, `candidate-${i}.png`), sheet.toBuffer("image/png"));
    writeFileSync(resolve(out, `candidate-${i}-caption-space.png`), coveredSheet.toBuffer("image/png"));
  }
});

// Exercise the normal planner and shared Canvas renderer, including captionless output.
const contextRegressions: [string, string[]][] = [
  ["ทอดไข่เจียวแล้วรอให้ขอบกรอบ", ["แคะขนมครกใส่กล่อง"]],
  ["รอให้ขอบกรอบ", ["แคะขนมครกใส่กล่อง", "วันนี้ไม่ทำขนมครก", "ทอดไข่เจียว"]],
  ["รอให้ขอบกรอบ", ["แคะขนมครกใส่กล่อง", "ทอดเต้าหู้"]],
  ["รอให้ขอบกรอบ", ["อาจทำขนมครก"]],
  ["รอให้ขอบกรอบ", ["สมมุติว่าทำขนมครก"]],
  ["รอให้ขอบกรอบ", ["ขนมครก", "วันนี้ไม่ทำขนมครก"]],
  ["รอให้ขอบกรอบ", ["ขนมครก", "จดรุ่นแอร์"]],
  ["คนเดินเท้าอาจไปถึงหน้าสถานี", []],
  ["สมมุติว่าแคะขนมครกใส่กล่อง", []],
  ["บอกช่างซ่อมรถว่าเริ่มมีอาการตอนไหน", ["จดรุ่นแอร์"]],
];
for (const [text, context] of contextRegressions) test(`scope through planner/painter: ${text} / ${context}`, () => {
  const config = planMotionSceneForWindow({ themeId: "paper-cutout-doc", templateId: "paper.headline-highlighter",
    windowIndex: 0, totalWindows: 1, spokenText: text, brandCi: { direction: "editorial" } });
  const selected = motionSubject("editorial", config.props!.subtitle!, context);
  for (const coveredByCaptions of [false, true]) {
    const actual = createCanvas(300, 534), fallback = createCanvas(300, 534);
    paintMotionBrollCanvas(actual as unknown as HTMLCanvasElement, config, .95, { look: 2, artContext: context, coveredByCaptions });
    paintMotionBrollCanvas(fallback as unknown as HTMLCanvasElement, config, .95, { look: 2, coveredByCaptions });
    assert.ok(actual.toBuffer("image/png").equals(fallback.toBuffer("image/png")), "unrelated context changed artwork");
  }
  assert.equal(selected, undefined, "unsupported completed subject");
});

test("explicit local topics win over stale context", () => {
  for (const [direction, text, expected] of [
    ["editorial", "ขนมครกรอให้ขอบกรอบ", "cake-crisp"],
    ["editorial", "จดรุ่นแอร์", "ac-model"],
    ["product", "จัดหน้าร้านให้เลือกสะดวก", "storefront"],
  ] as const) {
    const context = ["วันนี้ไม่ทำขนมครก", "ทอดไข่เจียว", "จดรุ่นเครื่องพิมพ์"];
    assert.equal(motionSubject(direction,text,context), expected);
    const config = planMotionSceneForWindow({themeId:"paper-cutout-doc",templateId:"paper.headline-highlighter",
      windowIndex:0,totalWindows:1,spokenText:text,brandCi:{direction}});
    const a=createCanvas(300,534), b=createCanvas(300,534);
    paintMotionBrollCanvas(a as unknown as HTMLCanvasElement,config,.95,{ look: 2, artContext:context});
    paintMotionBrollCanvas(b as unknown as HTMLCanvasElement,config,.95, { look: 2 });
    assert.ok(a.toBuffer("image/png").equals(b.toBuffer("image/png")));
  }
});
