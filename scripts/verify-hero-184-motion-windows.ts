import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync, writeFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import evidence from "./fixtures/hero-184-automatic-motion.json";
import { buildBrollWindows, buildFixedCountBrollWindows, capFillYourselfBrollWindows } from "../src/lib/broll-windows";
import { buildScriptedMotionWindows, keepAmountsWhole } from "../src/lib/motion-windows";
import { isMotionThemeId, planMotionSceneForWindow } from "../src/lib/motion-broll-catalog";
import { motionAction, motionSubject } from "../src/remotion/MotionAction";

// Exact script, pre-render caption timings and windows from task 3d's six real
// generate-config requests at 3ad73c8e. Exported captions are frame-rounded later.
const inputs = evidence.map(row => ({ ...row, cadenceSec: 4 * .68 }));
const legacy = (row: typeof inputs[number]) => capFillYourselfBrollWindows(
  buildBrollWindows(row.captions, row.cadenceSec, row.audioEndMs, { cadenceMultiplier: row.cadenceMultiplier }), row.captions,
);

// Execute the real orchestration decision block without importing DB, provider or
// route modules. This also checks authored/non-motion gates at the caller seam.
const source = readFileSync(new URL("../src/lib/mcp/orchestrator.ts", import.meta.url), "utf8");
const begin = source.indexOf("    const scriptedMotionWindows =");
const end = source.indexOf("    // A clip style's preview shows one motion card;", begin);
assert.ok(begin > 0 && end > begin);
function automatic(row: typeof inputs[number], overrides: Record<string, unknown> = {}) {
  return runInNewContext(source.slice(begin, end) + "\nrawBrollWindows;", {
    motionThemeId: row.themeId, manualBrollCount: 0, narrativeAlignedWindows: null,
    input: { script: row.script }, timedCaptionInput: row.captions, durMs: row.audioEndMs,
    brollWindowSec: 4, scriptCadenceMultiplier: row.cadenceMultiplier, brollDisabled: true,
    brollWindowsRaw: buildBrollWindows(row.captions, row.cadenceSec, row.audioEndMs, { cadenceMultiplier: row.cadenceMultiplier }),
    scriptShouldCapAuto: false, starterWindows: null, studyPlan: null, currentLook: false, buildScriptedMotionWindows, capFillYourselfBrollWindows, ...overrides,
  }) as ReturnType<typeof buildScriptedMotionWindows>;
}

test("captured requests reproduce the automatic planner's original six cuts", () => {
  for (const row of inputs) assert.deepEqual(legacy(row).map(({ startMs, endMs }) => ({ startMs, endMs })), row.previousWindows);
});

for (const [index, subject] of [
  [0, "park-bank"], [1, "ac-onset"], [2, "cake-serve"],
  [3, "store-categories"], [4, "station-walk"], [5, "umbrella"],
] as const) {
  test(`${subject}: automatic windows reach the final semantic illustration`, () => {
    const row = inputs[index];
    const themeId = row.themeId;
    assert.ok(isMotionThemeId(themeId));
    const direction = index === 3 ? "product" : "editorial";
    const windows = automatic(row);
    const configs = windows.map((window, windowIndex) => planMotionSceneForWindow({
      themeId, windowIndex, totalWindows: windows.length,
      // The orchestrator plans the theme first; the applied style supplies the
      // direction at render time. Do not pin a hand-authored template or copy.
      spokenText: window.text,
    }));
    const context = configs.map(config => config.props?.subtitle ?? "");
    const full = context.at(-1)!;
    assert.equal(motionAction(direction, full) ?? motionSubject(direction, full, context.slice(-4)), subject,
      JSON.stringify(windows));
    const props = configs.at(-1)!.props!;
    assert.ok([props.title, props.badgeText, props.leftText, props.rightText, ...props.items ?? []]
      .every(value => !value || full.includes(value)), "renderer must classify this copy as automatic");
    assert.ok(configs.every(config => !config.templateId.includes("pricing") && !config.templateId.includes("price-slash")));
  });
}

test("six real requests conserve captions, time, ordering, source copy and safe holds", () => {
  for (const row of inputs) {
    const original = JSON.stringify(row);
    const windows = automatic(row);
    assert.deepEqual(windows, buildScriptedMotionWindows(row));
    assert.equal(windows[0].startMs, 0);
    assert.equal(windows.at(-1)!.endMs, row.audioEndMs);
    assert.equal(windows.map(w => w.text).join("").replace(/\s/gu, ""), row.script.replace(/\s/gu, ""));
    // Scope-sensitive scripts fall back unchanged; accepted plans preserve exact spaces too.
    if (!row.script.includes("ไหม")) assert.equal(windows.map(w => w.text).join(""), row.script);
    windows.forEach((window, index) => {
      assert.ok(window.endMs > window.startMs && window.endMs - window.startMs <= 5_000);
      if (index) {
        assert.equal(window.startMs, windows[index - 1].endMs);
        assert.equal(window.captionStartIdx, windows[index - 1].captionEndIdx + 1);
        assert.ok(row.captions.some(c => c.startMs === window.startMs || c.endMs === window.startMs));
      }
      assert.ok(window.text.replace(/\s/gu, "").includes(row.captions.slice(window.captionStartIdx, window.captionEndIdx + 1)
        .map(c => c.text).join("").replace(/\s/gu, "")));
    });
    assert.equal(JSON.stringify(row), original);
    assert.deepEqual(automatic(row), windows, "repeat planning/seek must not depend on prior state");
  }
});

test("authored counts, narrative windows, inserts, story plans and non-motion paths retain their planner", () => {
  const row = inputs[1];
  for (const override of [
    { motionThemeId: undefined },
    { motionThemeId: undefined, brollDisabled: false },
    { input: { script: row.script, styleCommunityWindowOverrides: { "1": { motionTemplate: { templateId: "paper.quote-stamp" } } } } },
    { input: { script: row.script, storyBgVideos: [{}] } },
    { input: { script: row.script, brollSource: "external" } },
    { manualBrollCount: 2 },
    { narrativeAlignedWindows: legacy(row) },
  ]) assert.deepEqual(automatic(row, override), legacy(row));
  const authored = buildFixedCountBrollWindows(row.captions, 2, row.audioEndMs);
  assert.deepEqual(automatic(row, { manualBrollCount: 2, brollWindowsRaw: authored }),
    capFillYourselfBrollWindows(authored, row.captions));
});

test("unusable alignment and unsafe source boundaries fall back without changing text or clock", () => {
  const row = inputs[1];
  for (const changed of [
    { script: "" }, { script: row.script + " เพิ่ม" }, { captions: [] },
    { captions: row.captions.slice().reverse() },
    { captions: row.captions.map((c, i) => ({ ...c, startMs: i === 1 ? NaN : c.startMs })) },
    { script: row.script.replace(/\s/gu, ""), captions: row.captions },
    { audioEndMs: 1 },
  ]) {
    const input = { ...row, ...changed };
    assert.deepEqual(buildScriptedMotionWindows(input), legacy(input));
  }
  for (const script of [
    "ถ้าฝนตก แล้วเดินไปถึงหน้าสถานี", "ไม่เดินไป ถึงหน้าสถานี", "เดินไป ถึงหน้าสถานีไหม",
    "หากเปิดกล่อง แล้วหยิบสินค้า", "เมื่อฝนตก เดินไปถึงหน้าสถานี", "ทำไมคนเดิน ไปถึงหน้าสถานี", "อย่าแยกหมวด ให้หาเจอหน้าเดียว", "if it rains walk to the station",
  ]) {
    const parts = script.split(" ");
    const input = { ...row, script, audioEndMs: parts.length * 1_000,
      captions: parts.map((text, i) => ({ text, startMs: i * 1_000, endMs: (i + 1) * 1_000 })) };
    assert.deepEqual(buildScriptedMotionWindows(input), legacy(input), script);
  }
});

test("ordinary English spaces and spaces around numeric values are not invented clause cuts", () => {
  for (const script of ["walk to the station", "ลดลง 20% แล้วบันทึก", "ราคา 590 บาท เหลือ 490 บาท"]) {
    const parts = script.split(" ");
    const row = { ...inputs[0], script, audioEndMs: parts.length * 700,
      captions: parts.map((text, i) => ({ text, startMs: i * 700, endMs: (i + 1) * 700 })) };
    const windows = buildScriptedMotionWindows(row);
    assert.equal(windows.map(w => w.text).join(""), script);
    for (const phrase of script.match(/\d+\s*(?:บาท|%)/gu) ?? [script]) {
      assert.ok(windows.some(w => w.text.includes(phrase)), phrase);
    }
  }
});

test("new nouns and slower pacing use the same bounded, exact source alignment", () => {
  const script = "อ่านหมายเลขเครื่อง บันทึกข้อมูลบนกระดาษ แล้วแจ้งผู้ดูแลเรื่องอาการขัดข้อง";
  const row = { ...inputs[1], script, audioEndMs: 9_000, captions: [
    { text: "อ่านหมายเลขเครื่อง", startMs: 0, endMs: 2_200 },
    { text: "บันทึกข้อมูลบนกระดาษ", startMs: 2_500, endMs: 4_600 },
    { text: "แล้วแจ้ง", startMs: 5_000, endMs: 5_600 },
    { text: "ผู้ดูแลเรื่องอาการขัดข้อง", startMs: 5_600, endMs: 8_500 },
  ] };
  for (const cadenceMultiplier of [.7, 1, 1.6]) {
    const windows = buildScriptedMotionWindows({ ...row, cadenceMultiplier });
    assert.equal(windows.map(w => w.text).join(""), script);
    assert.ok(windows.every(w => w.endMs - w.startMs >= 2_000 && w.endMs - w.startMs <= 5_000));
    assert.match(windows.at(-1)!.text, /แล้วแจ้งผู้ดูแลเรื่องอาการขัดข้อง/);
  }
});

test("decimal points and Thai digits do not masquerade as sentence or phrase boundaries", () => {
  for (const [script, parts] of [
    ["ราคา 3.5 บาท", ["ราคา 3.", "5 บาท"]],
    ["ราคา ๕๙๐ บาท", ["ราคา ๕๙๐", "บาท"]],
  ] as const) {
    const windows = buildScriptedMotionWindows({ ...inputs[0], script, audioEndMs: 5_000,
      captions: parts.map((text, i) => ({ text, startMs: i * 2_500, endMs: (i + 1) * 2_500 })) });
    assert.equal(windows.length, 1, script);
    assert.equal(windows[0].text, script);
  }
});

test("a cut never stands between a number and what it counts", () => {
  const phrases = ["วันยาวกว่าโลก 40 นาที", "อากาศหนาวติดลบ 60 องศา"];
  const captions = [["วันยาวกว่า", 0, 900], ["โลก 40", 900, 2_000], ["นาที อากาศ", 2_000, 2_900], ["หนาวติดลบ 60 องศา", 2_900, 5_000]]
    .map(([text, startMs, endMs]) => ({ text: String(text), startMs: Number(startMs), endMs: Number(endMs) }));
  const planned = (cut: number, end = 5_000) => [
    { startMs: 0, endMs: cut, captionStartIdx: 0, captionEndIdx: 1, text: "วันยาวกว่า โลก 40" },
    { startMs: cut, endMs: end, captionStartIdx: 2, captionEndIdx: 3, text: "นาที อากาศ หนาวติดลบ 60 องศา" },
  ];
  const clock = { phrases, at: [0, 2_400, 5_000] };
  const whole = keepAmountsWhole(planned(2_000), clock, captions);
  assert.deepEqual(whole.map(w => [w.startMs, w.endMs, w.text]), [
    [0, 2_400, "วันยาวกว่า โลก 40 นาที"], [2_400, 5_000, "อากาศ หนาวติดลบ 60 องศา"],
  ]);
  assert.deepEqual(whole.map(w => [w.captionStartIdx, w.captionEndIdx]), [[0, 2], [2, 3]]);
  // No clock, another text, or no room on either side: the plan stays.
  assert.deepEqual(keepAmountsWhole(planned(2_000), null, captions), planned(2_000));
  assert.deepEqual(keepAmountsWhole(planned(2_000), { phrases: ["อื่น"], at: [0, 5_000] }, captions), planned(2_000));
  assert.deepEqual(keepAmountsWhole(planned(2_000, 3_000), clock, captions), planned(2_000, 3_000));
  // A phrase that ends in its number is whole already.
  const year = [{ ...planned(2_000)[0], text: "เปิดปี 2567" }, { ...planned(2_000)[1], text: "มีสามสาขา" }];
  assert.deepEqual(keepAmountsWhole(year, { phrases: ["เปิดปี 2567", "มีสามสาขา"], at: [0, 2_100, 5_000] }, captions), year);
});

if (process.env.HERO_MOTION_WINDOW_EVIDENCE) {
  writeFileSync(process.env.HERO_MOTION_WINDOW_EVIDENCE, JSON.stringify(inputs.map(row => ({
    slug: row.slug, script: row.script, previous: legacy(row), planned: automatic(row),
  })), null, 2) + "\n");
}
