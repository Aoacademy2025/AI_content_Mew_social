import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import {
  applyHeadlineHookPatchWithFallback,
  automaticTitleTime,
  autoHeadlineHookDurationMs,
  automaticHeadlineHook,
  clampHeadlineHookCenterPercent,
  createDefaultHeadlineHook,
  deriveSmartDefaultHeadlineHook,
  fillHeadlineFromScript,
  headlineHookDraftFragment,
  headlineHookFontCssFamily,
  headlineHookEndFrame,
  headlineHookEndMs,
  headlineHookFontSizes,
  headlineHookFontWeights,
  headlineHookOffsetPercent,
  normalizeHeadlineHook,
  normalizeHeadlineHookDraft,
  normalizeHeadlineHookSuggestions,
  resolveInitialHeadlineHookFromJobInput,
  resolveInitialPostPhaseHeadlineHook,
  scriptHeadline,
  timeOfStyle,
  visibleCaptionRangeAfterHeadline,
  titleInLook,
} from "@/lib/headline-hook";
import { withLookText } from "@/lib/look";
import { scriptBodyGroups } from "@/lib/motion-broll-catalog";
import { keyLines, openingTitle, pairQuestion } from "@/lib/opening-title";
import { lineCuts, phraseBreaks } from "@/lib/phrase-breaks";
import { motionQuantities } from "@/lib/thai-quantities";
import { titleForPreview, titleOfPair, titleOver } from "@/lib/title-placement";
import { createEditorProjectAutosaveCandidate } from "@/lib/editor-project-autosave-lineage";
import { coordinateSubtitlePopups, subtitleWaitsForHeadline } from "@/lib/face-safe-placement";
import { headlineHookMotionAt } from "@/remotion/HeadlineHookView";
import {
  DEFAULT_V2_SUB,
  buildV2BurnConfig,
  type V2Caption,
} from "../src/app/(dashboard)/video-editor/_v2/subtitle-style";

assert.equal(autoHeadlineHookDurationMs(20_000), 5_000);
assert.equal(autoHeadlineHookDurationMs(29_000), 7_250);
assert.equal(autoHeadlineHookDurationMs(30_000), 10_000);
assert.equal(autoHeadlineHookDurationMs(90_000), 15_000);
assert.equal(autoHeadlineHookDurationMs(180_000), 20_000);

const normalized = normalizeHeadlineHook({
  enabled: true,
  headline: "  เมืองไทย\nกำลังเปลี่ยน?\nบรรทัดเกิน  ",
  subheadline: "  เข้าใจประเด็น   แม้ปิดเสียง  ",
  durationMs: 99_000,
  preset: "not-a-preset",
  topPercent: -10,
  fontFamily: "Prompt",
  fontSize: 84,
  fontWeight: 600,
  subheadlineFontSize: 48,
}, 60_000);
assert.deepEqual(normalized, {
  enabled: true,
  headline: "เมืองไทย\nกำลังเปลี่ยน?",
  subheadline: "เข้าใจประเด็น แม้ปิดเสียง",
  durationMs: 20_000,
  preset: "viral",
  topPercent: 10,
  fontFamily: "Prompt",
  fontSize: 84,
  fontWeight: 600,
  subheadlineFontSize: 48,
});

assert.equal(normalizeHeadlineHook({ enabled: true, headline: "" }, 60_000)?.enabled, false);
assert.equal(normalizeHeadlineHook(null), null);
assert.equal(
  normalizeHeadlineHookDraft({ enabled: true, headline: "พิมพ์คำถัดไป " }, 60_000)?.headline,
  "พิมพ์คำถัดไป ",
  "controlled headline draft preserves the trailing space needed to type the next word",
);
const headlineAfterMiddleSpace = "คำแรก  คำสอง";
assert.equal(
  normalizeHeadlineHookDraft({ enabled: true, headline: headlineAfterMiddleSpace }, 60_000)?.headline,
  headlineAfterMiddleSpace,
  "controlled headline draft must not rewrite a space inserted at the caret and move it to the sentence end",
);
assert.equal(
  normalizeHeadlineHook({ enabled: true, headline: headlineAfterMiddleSpace }, 60_000)?.headline,
  "คำแรก คำสอง",
  "persisted/rendered headline still canonicalizes repeated draft whitespace",
);
assert.equal(
  normalizeHeadlineHook({ enabled: true, headline: "พิมพ์คำถัดไป " }, 60_000)?.headline,
  "พิมพ์คำถัดไป",
  "persisted/rendered headline remains normalized",
);
assert.equal(headlineHookFontCssFamily("Prompt"), "'Prompt', 'Noto Sans Thai', sans-serif");
assert.deepEqual(headlineHookFontSizes("หัวข้อ", 84), { headline: 84, subheadline: 52 });
assert.deepEqual(headlineHookFontSizes("หัวข้อ", 84, 64), { headline: 84, subheadline: 64 });
assert.deepEqual(headlineHookFontWeights(undefined), { headline: 900, subheadline: 800 });
assert.deepEqual(headlineHookFontWeights(400), { headline: 400, subheadline: 400 });
assert.deepEqual(headlineHookFontWeights(600), { headline: 600, subheadline: 600 });
const guardedTypography = normalizeHeadlineHook({
  enabled: true,
  headline: "ทดสอบขอบเขต",
  fontFamily: "Comic Sans",
  fontSize: 999,
  fontWeight: 500,
  subheadlineFontSize: 999,
})!;
assert.equal(guardedTypography.fontFamily, undefined);
assert.equal(guardedTypography.fontSize, 120);
assert.equal(guardedTypography.fontWeight, undefined);
assert.equal(guardedTypography.subheadlineFontSize, 88);

const generatedDefault = createDefaultHeadlineHook(
  "นี่คือประเด็นแรกที่ต้องรู้! ประโยคถัดไปไม่ควรถูกนำมาใช้",
  45_000,
);
assert.equal(generatedDefault.enabled, true);
assert.equal(generatedDefault.headline, "นี่คือประเด็นแรกที่ต้องรู้!");
assert.equal(generatedDefault.durationMs, 10_000);

// Fresh clip styles get a short opening beat, including an upload that
// only acquires its text after the initial job is created.
for (const durationMs of [3_000, 7_250]) {
  const waiting = { enabled: false, headline: "", headlineFromScript: true, preset: "clean", durationMs, look: 2 };
  const upload = resolveInitialHeadlineHookFromJobInput({ headlineHook: waiting }, 18_000, 78, "เปิดร้านวันนี้\nประโยคที่สอง");
  assert.equal(upload?.headline, "เปิดร้านวันนี้");
  assert.equal(upload?.enabled, true);
  assert.equal(upload?.durationMs, durationMs);
  assert.equal(upload?.headlineFromScript, undefined);
  assert.equal(waiting.headline, "");
  const disabled = resolveInitialHeadlineHookFromJobInput(
    { headlineHook: { ...waiting, headlineFromScript: undefined } }, 18_000, 78, "เห็นเฉพาะในซับ",
  );
  assert.equal(disabled?.enabled, false);
  assert.equal(disabled?.headline, "");
  assert.equal(resolveInitialHeadlineHookFromJobInput({
    headlineHook: "คำของฉัน", headlineHookDurationMs: durationMs,
  }, 18_000, 78, "อย่าแทนที่คำเดิม")?.durationMs, durationMs);
}

const blankDisabledHook = normalizeHeadlineHookDraft(
  { enabled: false, headline: "" },
  45_000,
)!;
assert.equal(blankDisabledHook.enabled, false);
const reenabledFromBlank = normalizeHeadlineHookDraft(
  applyHeadlineHookPatchWithFallback(
    blankDisabledHook,
    { enabled: true },
    "เปิดพาดหัวใหม่หลังลบข้อความ! ประโยคที่สอง",
    45_000,
  ),
  45_000,
)!;
assert.equal(reenabledFromBlank.enabled, true);
assert.equal(reenabledFromBlank.headline, "เปิดพาดหัวใหม่หลังลบข้อความ!");

const hook = normalizeHeadlineHook({
  enabled: true,
  headline: "Headline",
  durationMs: 10_000,
  preset: "news",
  topPercent: 20,
  fontFamily: "Prompt",
  fontSize: 84,
}, 60_000)!;

const setupDraft = {
  script: "สคริปต์ที่กำลังแก้ไข",
  ...headlineHookDraftFragment(undefined),
};
assert.equal(Object.hasOwn(setupDraft, "headlineHook"), false);
assert.ok(createEditorProjectAutosaveCandidate({
  projectId: "headline-hook-setup-draft",
  revision: 0,
  draft: setupDraft,
}), "setup draft without a configured headline must remain autosave-safe");

const configuredDraft = {
  script: "สคริปต์ที่กำลังแก้ไข",
  ...headlineHookDraftFragment(hook),
};
assert.deepEqual(configuredDraft.headlineHook, hook);
assert.ok(createEditorProjectAutosaveCandidate({
  projectId: "headline-hook-configured-draft",
  revision: 0,
  draft: configuredDraft,
}), "configured headline draft must remain autosave-safe");

assert.equal(visibleCaptionRangeAfterHeadline({ startMs: 0, endMs: 4_000 }, hook, 60_000), null);
assert.deepEqual(
  visibleCaptionRangeAfterHeadline({ startMs: 8_000, endMs: 12_000 }, hook, 60_000),
  { startMs: 10_000, endMs: 12_000 },
);
assert.deepEqual(
  visibleCaptionRangeAfterHeadline({ startMs: 14_000, endMs: 18_000 }, hook, 60_000),
  { startMs: 14_000, endMs: 18_000 },
);
assert.equal(headlineHookEndFrame(hook, 30, 1_800), 300);

const suggestions = normalizeHeadlineHookSuggestions({
  suggestions: [
    { headline: "คำถามเดียวกัน", subheadline: "แบบแรก" },
    { headline: "คำถามเดียวกัน", subheadline: "ซ้ำ" },
    { headline: "มุมขัดแย้ง" },
    { headline: "ผลกระทบต่อคนดู" },
    { headline: "ตัวเลือกเกิน" },
  ],
});
assert.deepEqual(suggestions, [
  { headline: "คำถามเดียวกัน", subheadline: "แบบแรก" },
  { headline: "มุมขัดแย้ง" },
  { headline: "ผลกระทบต่อคนดู" },
]);

const captions: V2Caption[] = [
  { text: "ซับแรก", startMs: 0, endMs: 4_000, tag: "hook" },
  { text: "ซับคร่อม", startMs: 8_000, endMs: 12_000, tag: "body" },
  { text: "ซับหลังพาดหัว", startMs: 14_000, endMs: 18_000, tag: "body" },
];
const burn = buildV2BurnConfig(
  "https://example.com/video.mp4",
  captions,
  60_000,
  DEFAULT_V2_SUB,
  30,
  {},
  undefined,
  undefined,
  hook,
);
assert.deepEqual(burn.headlineHook, hook);
assert.deepEqual(burn.keywordPopups.map((popup) => [popup.start, popup.end]), [
  [0, 120],
  [240, 360],
  [420, 540],
]);
assert.deepEqual(captions.map((caption) => [caption.startMs, caption.endMs]), [
  [0, 4_000],
  [8_000, 12_000],
  [14_000, 18_000],
]);

assert.equal(headlineHookMotionAt(0, 10_000).opacity, 0);
assert.equal(headlineHookMotionAt(240, 10_000).opacity, 1);
assert.equal(headlineHookMotionAt(5_000, 10_000).opacity, 1);
assert.ok(headlineHookMotionAt(9_900, 10_000).opacity < 1);

const controlsSource = readFileSync(
  "src/app/(dashboard)/video-editor/_v2/HeadlineHookControls.tsx",
  "utf8",
);
assert.match(controlsSource, /aria-label="ตั้งค่าขั้นสูงของพาดหัว"/);
assert.match(controlsSource, /aria-label="ฟอนต์พาดหัว"/);
assert.match(controlsSource, /aria-label="ขนาดพาดหัว"/);
assert.match(controlsSource, /aria-label="น้ำหนักตัวอักษรพาดหัว"/);
assert.match(controlsSource, /aria-label="ขนาดบรรทัดเสริม"/);
const postPhaseEditorSource = readFileSync(
  "src/app/(dashboard)/video-editor/_v2/usePostPhaseEditor.ts",
  "utf8",
);
assert.match(
  postPhaseEditorSource,
  /const next = normalizeHeadlineHookDraft\(/,
  "the controlled input path must use the whitespace-preserving draft normalizer",
);

// ── EP5 #13: anchor + offset (top/bottom, px or %) ──────────────────────────────────────────

// Old headlines with none of the new fields render exactly as today: same shape, same 10–42
// clamp, no anchor/offsetPercent keys at all.
const legacyOnly = normalizeHeadlineHook({ enabled: true, headline: "เดิม", topPercent: 25 }, 60_000)!;
assert.equal(Object.hasOwn(legacyOnly, "anchor"), false);
assert.equal(Object.hasOwn(legacyOnly, "offsetPercent"), false);
assert.equal(legacyOnly.topPercent, 25);

// anchor "bottom" + offsetPercent: measured from the bottom edge, converted to the same
// top-from-center `topPercent` the renderer reads, then clamped off the (default) subtitle band.
const bottomNearEdge = normalizeHeadlineHook({
  enabled: true,
  headline: "ล่างสุด",
  anchor: "bottom",
  offsetPercent: 0,
}, 60_000)!;
assert.equal(bottomNearEdge.anchor, "bottom");
assert.equal(
  bottomNearEdge.topPercent,
  clampHeadlineHookCenterPercent(100, "bottom"),
  "flush-bottom request is clamped off the safe area + default subtitle band",
);
assert.ok(bottomNearEdge.topPercent < 70, "must not overlap the default subtitle band near 82%");

// offsetPx (px of the 1080×1920 canvas) converts to the same result as the equivalent %.
const halfwayByPx = normalizeHeadlineHook({
  enabled: true,
  headline: "กลางจอ",
  anchor: "bottom",
  offsetPx: 960, // 50%
}, 60_000)!;
const halfwayByPercent = normalizeHeadlineHook({
  enabled: true,
  headline: "กลางจอ",
  anchor: "bottom",
  offsetPercent: 50,
}, 60_000)!;
assert.equal(halfwayByPx.topPercent, halfwayByPercent.topPercent);
assert.equal(halfwayByPx.offsetPercent, 50);

// Both offsetPx and offsetPercent given: offsetPx wins (documented in the MCP tool schema).
const bothUnits = normalizeHeadlineHook({
  enabled: true,
  headline: "ทั้งคู่",
  anchor: "top",
  offsetPx: 384, // 20%, inside the safe area so the clamp does not also intervene
  offsetPercent: 80,
}, 60_000)!;
assert.equal(bothUnits.offsetPercent, 20);

// A headline anchored "top" is pushed below a subtitle band that has moved near the top instead
// of its default near-bottom position — the clamp reacts to the REAL subtitle position, not a
// hard-coded assumption that subtitles are always at the bottom.
const pushedBelowTopSubtitles = normalizeHeadlineHook({
  enabled: true,
  headline: "ดันลง",
  anchor: "top",
  offsetPercent: 20,
}, 60_000, 15)!;
assert.ok(
  pushedBelowTopSubtitles.topPercent > 29,
  `expected the headline pushed clear of a subtitle band at 15%, got ${pushedBelowTopSubtitles.topPercent}`,
);

// headlineHookOffsetPercent reads the same number back regardless of representation.
assert.equal(headlineHookOffsetPercent(legacyOnly), 25);
assert.equal(headlineHookOffsetPercent(bottomNearEdge), 100 - bottomNearEdge.topPercent);

// The draft normalizer forwards the subtitle position too, and keeps the same whitespace-safe
// headline/subheadline handling it always had.
const bottomDraft = normalizeHeadlineHookDraft({
  enabled: true,
  headline: "กำลังพิมพ์ ",
  anchor: "bottom",
  offsetPercent: 20,
}, 60_000, 15)!;
assert.equal(bottomDraft.headline, "กำลังพิมพ์ ");
assert.equal(bottomDraft.anchor, "bottom");

// The Remotion overlay must still read the single resolved `topPercent` field directly — the
// anchor/offset resolution happens entirely in normalizeHeadlineHook, so the render layer needs
// no anchor-awareness of its own.
const overlaySource = readFileSync("src/remotion/HeadlineHookOverlay.tsx", "utf8");
assert.match(
  overlaySource,
  /top: `\$\{hook\.topPercent\}%`/,
  "HeadlineHookOverlay must position from the resolved topPercent (anchor/offset already baked in)",
);

const headlineControlsSource = readFileSync(
  "src/app/(dashboard)/video-editor/_v2/HeadlineHookControls.tsx",
  "utf8",
);
assert.match(headlineControlsSource, /อ้างอิงตำแหน่งจากขอบ/, "controls must expose the new anchor toggle");


// HERO-178: a caption boundary can fall immediately after a conjunction.
for (const [source, expected] of [
  ["รถไฟมาถึงแล้วหรือ", "รถไฟมาถึงแล้ว"],
  ["เมืองนี้เปลี่ยนไปแค่ไหน และ", "เมืองนี้เปลี่ยนไปแค่ไหน"],
  ["รู้จัก AI และ", "รู้จัก AI"],
  ["เลือกแผน A หรือ B?", "เลือกแผน A หรือ B?"],
  ["หรือ", ""],
  ["เราไม่รีบร้อน", "เราไม่รีบร้อน"],
  ["A".repeat(65), ""],
  ["ก้าวแรก " + "X".repeat(60), "ก้าวแรก"],
] as const) {
  const seeded = createDefaultHeadlineHook(source, 20_000);
  assert.equal(seeded.headline, expected, source);
  assert.equal(seeded.enabled, !!expected);
  const smart = deriveSmartDefaultHeadlineHook({
    totalDurationMs: 20_000, enabledByEnv: true, captions: [{ text: source, startMs: 0, endMs: 1500 }],
  });
  assert.equal(smart?.headline ?? "", expected, source);
}
const boundary = "วันนี้เราจะพาไปชมตลาดเช้าในชุมชน";
const oversized = boundary + " หรือ " + "Supercalifragilistic".repeat(3);
assert.equal(createDefaultHeadlineHook(oversized, 30000).headline, boundary);
assert.equal(normalizeHeadlineHookSuggestions({ suggestions: [{headline: oversized}] })[0]?.headline, boundary);
const thai = "ไม่ว่าจะเริ่มต้นเรียนรู้ภาษาในวันนี้หรือวันไหนก็ยังไม่สายเกินไปที่จะลอง";
assert.equal(createDefaultHeadlineHook(thai, 20000).headline, "", "half of \"no matter whether\" is no title");
const typed = "ก".repeat(60) + "หรือ";
assert.equal(normalizeHeadlineHook({enabled:true, headline:typed}, 20_000)?.headline, typed);
assert.deepEqual(normalizeHeadlineHookSuggestions({suggestions: [{headline: "รู้จัก AI และ"}]}), [{headline: "รู้จัก AI"}]);
// The page hides subtitles under the headline by the same rule as the file: only where the two would touch.
for (const [subtitle, headline, waits] of [[78, 18, false], [78, undefined, false], [46, 18, false], [45, 18, true], [30, undefined, true], [78, 60, true]] as const) {
  assert.equal(subtitleWaitsForHeadline(subtitle, { topPercent: headline }), waits, `${subtitle} under ${headline}`);
  const [inTheFile] = coordinateSubtitlePopups({
    popups: [{ start: 0, end: 90, topPercent: subtitle }], fps: 30, headlineHook: { enabled: true, topPercent: headline }, hookEndFrame: 60,
  });
  assert.equal(inTheFile.visibleStart, waits ? 60 : 0, `the file: ${subtitle} under ${headline}`);
}
assert.match(
  readFileSync("src/app/(dashboard)/video-editor/_v2/usePostPhaseEditor.ts", "utf8"),
  /subtitleSuppressionEndMs = subtitleWaitsForHeadline\(cfg\.verticalPos, resolvedHeadlineHook\) \? headlineEndMs : 0/,
);

// An automatic title is one complete thought from the script, with its opening words on a small line of their own.
for (const [script, headline, leadText] of [
  ["ร้านข้าวมันไก่ใต้ตึก ขายหมดก่อนเที่ยง\nทุกวันมีคนต่อคิวยาว", "ร้านข้าวมันไก่ใต้ตึก", "ร้านข้าวมันไก่"],
  // Words that only set the scene bring the next phrase with them.
  ["ก่อนนอนคืนนี้ ปิดปลั๊กให้ครบ แล้วค่อยพัก", "ก่อนนอนคืนนี้ ปิดปลั๊กให้ครบ", "ก่อนนอนคืนนี้"],
  ["รู้ไหม คนนอนน้อยหิวง่ายกว่า", "รู้ไหม คนนอนน้อยหิวง่ายกว่า", "รู้ไหม"],
  // An amount at the end is the point, so it has the large line to itself.
  ["รู้ไหม แมวนอนวันละ 16 ชั่วโมง", "รู้ไหม แมวนอนวันละ 16 ชั่วโมง", "รู้ไหม แมวนอนวันละ"],
  ["ร้านเรา ลดเหลือ 1,290 บาท", "ร้านเรา ลดเหลือ 1,290 บาท", "ร้านเรา ลดเหลือ"],
  ["ก่อนอายุ 30 เก็บเงินได้ 1 ล้าน", "ก่อนอายุ 30 เก็บเงินได้ 1 ล้าน", "ก่อนอายุ 30"],
  ["วันนี้ เปิดร้านวันที่ 5 มกราคม", "วันนี้ เปิดร้านวันที่ 5 มกราคม", "วันนี้"],
  ["โปรเดือนนี้ ซื้อ 2 แถม 1", "โปรเดือนนี้ ซื้อ 2 แถม 1", "โปรเดือนนี้"],
  ["สวัสดีครับ วันนี้พาไปดูบ้านไม้เก่า", "วันนี้พาไปดูบ้านไม้เก่า", "วันนี้พาไป"],
  // A question stays whole, and a space after its mark changes nothing.
  ["ใช้เงินเท่าไหร่? ถึงจะเที่ยวได้ทั้งเดือน", "ใช้เงินเท่าไหร่?", ""],
  ["ใช้เงินเท่าไหร่?ถึงจะเที่ยวได้ทั้งเดือน", "ใช้เงินเท่าไหร่?", ""],
  ["คนที่ประสบความสำเร็จส่วนใหญ่ตื่นก่อนหกโมงเช้าจริงหรือเปล่า", "คนที่ประสบความสำเร็จส่วนใหญ่ตื่นก่อนหกโมงเช้าจริงหรือเปล่า", "คนที่ประสบความสำเร็จส่วนใหญ่"],
  // Without spaces it still ends where a clause ends, and keeps a number with its unit.
  ["หมาจรจัดตัวหนึ่งนั่งรอเจ้าของหน้าสถานีรถไฟทุกวัน", "หมาจรจัดตัวหนึ่งนั่งรอเจ้าของ", "หมาจรจัดตัวหนึ่ง"],
  ["ตลาดหุ้นไทยวันนี้ปิดลบ 12 จุดท่ามกลางแรงขายหุ้นธนาคาร", "ตลาดหุ้นไทยวันนี้ปิดลบ 12 จุด", "ตลาดหุ้นไทยวันนี้"],
  ["iPhone 17 Pro ดีจริงไหม ใช้มาแล้วสามเดือน", "iPhone 17 Pro ดีจริงไหม", ""],
  // Never inside "เสียเวลา", a model name or a name, never on "ผม", a list number or a word that waits for a date.
  ["บริษัทของคุณเสียเวลากับงานเอกสารเดือนละกี่ชั่วโมงคะ ลูกค้าเราเคยใช้ 120 ชั่วโมง", "บริษัทของคุณเสียเวลากับงานเอกสารเดือนละกี่ชั่วโมงคะ", "บริษัทของคุณเสียเวลา"],
  ["แกะกล่องหูฟัง Bose QC45 Ultra ตัดเสียงได้ไหม", "แกะกล่องหูฟัง Bose QC45 Ultra ตัดเสียงได้ไหม", "แกะกล่อง"],
  ["6 เมนูไมโครเวฟสำหรับคนอยู่หอ 1. ไข่ตุ๋น 2. ข้าวต้ม 3. โจ๊ก", "6 เมนูไมโครเวฟสำหรับคนอยู่หอ", ""],
  ["ห้อง 509 ไม่มีใครพักมาสองปีแล้ว แต่ไฟเปิดทุกคืน", "ห้อง 509 ไม่มีใครพักมาสองปีแล้ว", ""],
  ["สะพานนี้เปิดใช้ครั้งแรกปี 2475 คนสมัยนั้นต่อแถวข้าม", "สะพานนี้เปิดใช้ครั้งแรกปี 2475", undefined],
  ["ลิฟต์ตัวที่ 3 ของตึกนี้ไม่มีใครกล้ากดชั้น 13 คืนนั้นแม่บ้านลืมของไว้", "ลิฟต์ตัวที่ 3 ของตึกนี้ไม่มีใครกล้ากดชั้น 13", undefined],
  ["รัฐบาลประกาศขึ้นค่าแรงขั้นต่ำเป็น 450 บาททั่วประเทศเริ่ม 1 มกราคม นายจ้างขอเวลาปรับตัว", "รัฐบาลประกาศขึ้นค่าแรงขั้นต่ำเป็น 450 บาททั่วประเทศ", undefined],
  ["พัสดุหายใครรับผิดชอบ ร้านค้าหรือขนส่ง", "พัสดุหายใครรับผิดชอบ", "พัสดุหาย"],
  ["Stop scrolling. This one habit saves an hour a day.", "Stop scrolling", ""],
] as const) {
  if (leadText === undefined) {
    assert.equal(scriptHeadline(script).headline, headline, script);
    continue;
  }
  assert.deepEqual(scriptHeadline(script), { headline, leadText }, script);
  const seeded = createDefaultHeadlineHook(script, 20_000);
  assert.deepEqual([seeded.headline, seeded.leadText], [headline, leadText], "the hook carries both lines");
  const filled = fillHeadlineFromScript({ ...seeded, headline: "", leadText: undefined, headlineFromScript: true }, script, 20_000);
  assert.deepEqual([filled.headline, filled.leadText], [headline, leadText], "and so does one that waited for the script");
}
assert.deepEqual(scriptHeadline("???"), { headline: "" });
{
  // No safe title in the script: none appears by itself, but somebody who switches one on gets words to edit.
  const none = createDefaultHeadlineHook(thai, 20_000);
  assert.equal(none.enabled, false);
  const on = applyHeadlineHookPatchWithFallback(none, { enabled: true }, thai, 20_000);
  assert.ok(on.enabled && on.headline && thai.startsWith(on.headline));
  // The first caption is only a part of the sentence. The title is made from the sentence.
  const script = "บริษัทของคุณเสียเวลากับงานเอกสารเดือนละกี่ชั่วโมงคะ ลูกค้าเราเคยใช้ 120 ชั่วโมง";
  const smart = deriveSmartDefaultHeadlineHook({
    totalDurationMs: 20_000, enabledByEnv: true, sourceText: script, captions: [{ text: "บริษัทของคุณเสีย", startMs: 0, endMs: 900 }],
  });
  assert.equal(smart?.headline, "บริษัทของคุณเสียเวลากับงานเอกสารเดือนละกี่ชั่วโมงคะ");
}
assert.deepEqual(keyLines("เริ่มวันละ 20 บาท"), ["เริ่มวันละ", "20 บาท"], "a number stays with its unit on the second line");
assert.deepEqual(keyLines("ส่งฟรี"), ["ส่งฟรี"], "too short to divide");

const automatic = createDefaultHeadlineHook("ก่อนนอนคืนนี้ ปิดปลั๊กให้ครบ", 12_000);
const opening = { ...automatic, durationMs: 3_000, paperInk: "#7A3E00", accent: "#F59E0B", leaveAtMs: 4_200, shade: true as const };
assert.deepEqual(normalizeHeadlineHook(JSON.parse(JSON.stringify(opening)), 12_000), { ...opening, durationMs: 3_000 });
assert.equal(normalizeHeadlineHook({ ...opening, headline: "คำใหม่ที่พิมพ์เอง" }, 12_000)?.leadText, "", "edited words drop the old first line");
for (const key of ["leadText", "paperInk", "accent", "leaveAtMs", "shade"]) {
  assert.ok(!(key in normalizeHeadlineHook({ ...opening, leadText: undefined }, 12_000)!), `${key}: only on a title from the script`);
}
assert.equal(normalizeHeadlineHook({ ...opening, durationMs: 6_000 }, 60_000)?.leaveAtMs, undefined, "a chosen duration stays as chosen");
assert.equal(normalizeHeadlineHook({ ...opening, paperInk: "red" }, 12_000)?.paperInk, undefined);
assert.equal(normalizeHeadlineHook({ ...opening, accent: "gold;" }, 12_000)?.accent, undefined);
for (const [leaveAtMs, kept] of [[1_600, 1_600], [6_500, 6_500], [900, undefined], [9_000, undefined]] as const) {
  assert.equal(normalizeHeadlineHook({ ...opening, leaveAtMs }, 12_000)?.leaveAtMs, kept, "long enough to read, and never half the clip");
}
assert.equal(headlineHookEndMs(opening, 12_000), 4_200, "the title leaves with its own words");
assert.equal(headlineHookEndMs({ ...opening, leaveAtMs: 2_000 }, 12_000), 2_000);
assert.equal(headlineHookEndMs({ ...opening, leaveAtMs: undefined }, 12_000), 3_000);

// Two sides of a comparison as a question. Null keeps the title the script gives.
for (const [name, reason, otherName, otherReason, question] of [
  ["แก้วฝาปิด", "เหมาะกับคนขับรถ", "แก้วหูจับ", "เหมาะกับโต๊ะทำงาน", "แก้วฝาปิด หรือแก้วหูจับ?"],
  ["รองเท้าทรงกว้าง", "ใส่เดินทั้งวัน", "ทรงแคบ", "วิ่งได้เร็ว", "รองเท้าทรงกว้าง หรือทรงแคบ?"],
  ["กาแฟ", "เหมาะกับช่วงเช้า", "มัทฉะ", "เหมาะกับช่วงบ่าย", "กาแฟ หรือมัทฉะ?"],
  ["รุ่น 128GB", "เหมาะกับคนถ่ายรูป", "รุ่น 256GB", "เหมาะกับคนถ่ายคลิป", "รุ่น 128GB หรือรุ่น 256GB?"],
  ["Canva", "เหมาะกับมือใหม่", "Photoshop", "เหมาะกับมือโปร", "Canva หรือ Photoshop?"],
  ["แพ็กเล็ก เดือนละ", "99 บาท", "แพ็กใหญ่ เดือนละ", "199 บาท", "แพ็กเล็ก หรือแพ็กใหญ่?"],
  ["รุ่นเล็กใช้ได้", "3 วัน", "รุ่นใหญ่ใช้ได้", "7 วัน", "รุ่นเล็ก หรือรุ่นใหญ่?"],
  ["เกรดเอขายกิโลละ", "180 บาท", "เกรดบีขายกิโลละ", "120 บาท", "เกรดเอ หรือเกรดบี?"],
  ["แบบเล็กจุได้", "5 คน", "แบบใหญ่จุได้", "9 คน", "แบบเล็ก หรือแบบใหญ่?"],
  ["ห้องเล็กอยู่ได้", "2 คน", "ห้องใหญ่อยู่ได้", "4 คน", "ห้องเล็ก หรือห้องใหญ่?"],
  ["รุ่นเล็กทาได้", "10 วัน", "รุ่นใหญ่ใช้ได้", "2 เดือน", null],
  ["แบบเล็กหนัก", "1.2 กิโล", "แบบใหญ่จุได้", "9 คน", null],
  ["แบบเดิม", "ใช้เวลาทั้งวัน", "แบบใหม่", "ใช้เวลาชั่วโมงเดียว", null],
  ["เมื่อก่อน", "เหมาะกับร้านเล็ก", "ตอนนี้", "เหมาะกับร้านใหญ่", null],
  ["เพราะแบบนี้", "ลูกค้าหาย", "ร้านแบบนั้น", "เลยขายดี", null],
  ["ค่าเช่า", "8,000 บาท", "ค่าน้ำ", "300 บาท", null],
  ["แก้ว 1", "ลิตร เหมาะกับบ้าน", "แก้ว 2", "ลิตร เหมาะกับออฟฟิศ", null],
  ["ขาตั้งกล้องแบบพับเก็บใส่กระเป๋าได้", "เหมาะกับเดินทาง", "แบบปรับสูง", "เหมาะกับโต๊ะ", null],
  ["แบบพับ", "", "แบบปรับสูง", "เหมาะกับโต๊ะ", null],
  ["เสื้อสีดำ", "ซ่อนรอยเปื้อนดีกว่า", "สีขาว", "เย็นกว่า", "เสื้อสีดำ หรือสีขาว?"],
  ["ห้องแอร์", "คืนละ 700 บาท", "ห้องพัดลม", "คืนละ 400 บาท", "ห้องแอร์ หรือห้องพัดลม?"],
  ["เครื่องบดมือ", "เหมาะกับคนชงแก้วเดียว", "เครื่องบดไฟฟ้า", "เหมาะกับคนชงหลายแก้ว", "เครื่องบดมือ หรือเครื่องบดไฟฟ้า?"],
  ["แบบแรก", "เหมาะกับมือใหม่", "แบบที่สอง", "เหมาะกับมือโปร", "แบบแรก หรือแบบที่สอง?"],
  ["iPad", "จอสวยกว่า", "Galaxy Tab", "ราคาดีกว่า", "iPad หรือ Galaxy Tab?"],
  // Not two of the same kind, or not something people pick.
  ["ขนาดคุณยาย", "ใช้เวลา 5 นาที", "ขนาดหลาน", "ใช้เวลา 3 นาที", null],
  ["เครื่องเขียน", "ลด 20%", "เครื่องครัว", "ลด 40%", null],
  ["ห้องครัว", "เหมาะกับไฟขาว", "ห้องนอน", "เหมาะกับไฟส้ม", null],
  ["สีข้าว", "3 ชั่วโมง", "สีซอ", "2 ชั่วโมง", null],
  ["ร้านอาหาร", "ลด 10%", "ร้านตัดผม", "ลด 30%", null],
  ["ค่าไฟ", "แพงกว่า", "ค่าน้ำ", "ถูกกว่า", null],
  ["วัยรุ่นไทย", "นอน 6 ชั่วโมง", "วัยรุ่นญี่ปุ่น", "นอน 7 ชั่วโมง", null],
  ["แบบฝึกหัด", "10 ข้อ", "แบบทดสอบ", "20 ข้อ", null],
  ["ลูกค้าแบบต่อราคา", "ซื้อ 1 ชิ้น", "ลูกค้าแบบเงียบๆ", "ซื้อ 5 ชิ้น", null],
  ["ผิวแห้ง", "เหมาะกับครีม", "ผิวมัน", "เหมาะกับเจล", null],
  ["สูตรแรกพัง", "3 รอบ", "สูตรสองสำเร็จ", "1 รอบ", null],
  ["รุ่นแรก", "ขายได้ 10 ชิ้น", "รุ่นสอง", "ขายได้ 200 ชิ้น", null],
  ["แบบที่ผมใช้", "5 นาที", "แบบที่แฟนใช้", "20 นาที", null],
  ["แบบเล็กและแบบกลาง", "99 บาท", "แบบใหญ่", "199 บาท", null],
  ["ไม้แขวน", "เหมาะกับเสื้อเชิ้ต", "กล่องพลาสติก", "เหมาะกับถุงเท้า", null],
] as const) {
  const asked = pairQuestion({ name, reason, text: `${name} ${reason}` }, { name: otherName, reason: otherReason, text: `ส่วน${otherName} ${otherReason}` });
  assert.equal(asked?.text ?? null, question, `${name} / ${otherName}`);
  if (asked) assert.ok(asked.text.startsWith(`${asked.lead} หรือ`), "each side has its own line");
}

// A time somebody set stays, also when it is the standard one. Only the standard time that nobody set follows the voice.
{
  const said = [{ text: "ก่อนนอนคืนนี้", startMs: 0, endMs: 2_600 }, { text: "ปิดปลั๊กให้ครบ", startMs: 2_600, endMs: 5_400 }, { text: "แล้วค่อยนอน", startMs: 5_400, endMs: 7_000 }];
  const leaves = (hook: ReturnType<typeof normalizeHeadlineHook>) => headlineHookEndMs(
    titleForPreview(normalizeHeadlineHook(JSON.parse(JSON.stringify(hook)), 60_000)!, { bgVideos: [{ start: 0, end: 7 }, { start: 7, end: 14 }] }, 78, said), 60_000,
  );
  const script = "ก่อนนอนคืนนี้ ปิดปลั๊กให้ครบ แล้วค่อยนอน";
  const standard = { ...createDefaultHeadlineHook(script, 60_000), durationMs: 3_000 };
  const patch = (hook: typeof standard, change: object) => applyHeadlineHookPatchWithFallback(hook, change, script, 60_000)!;
  assert.equal(leaves(standard), 5_400, "with its last word");
  const chosen = patch(standard, { durationMs: 3_000, timeChosen: true });
  assert.equal(leaves(chosen), 3_000, "exactly as long as asked");
  assert.equal(leaves(patch(chosen, { preset: "news", fontSize: 90 })), 3_000, "another style keeps the time");
  assert.equal(leaves(patch(patch(standard, { durationMs: 5_000 }), { durationMs: 3_000 })), 3_000, "back to the standard time by hand");
  assert.equal(leaves(patch(standard, { preset: "news" })), 5_400, "nobody set a time");
  assert.equal(leaves(patch(chosen, { durationMs: 3_000, timeChosen: undefined })), 5_400, "undo takes both back");
  assert.equal(leaves(patch(patch(standard, { durationMs: 9_000, timeChosen: true }), automaticTitleTime(standard, 60_000))), 5_400, "Auto follows the voice again");
  const own = patch(chosen, { headline: "คำของฉันเอง" });
  assert.deepEqual(automaticTitleTime(own, 60_000), { durationMs: autoHeadlineHookDurationMs(60_000), timeChosen: undefined }, "Auto of typed words: by the length of the clip");

  const job = (more: object) => resolveInitialHeadlineHookFromJobInput({ headlineHook: standard.headline, look: 2, ...more }, 60_000, 78, script)!;
  assert.deepEqual([job({}).timeChosen, job({ headlineHookDurationMs: 3_000 }).timeChosen], [undefined, true], "asked for in the chat");
  for (const [style, current, kept] of [
    [{ durationMs: 3_000 }, undefined, undefined], [{ durationMs: 3_000 }, standard, undefined], [{ durationMs: 3_000 }, chosen, true],
    [{ durationMs: 3_000 }, { ...chosen, durationMs: 6_000 }, undefined], [{ durationMs: 3_000, timeChosen: true }, standard, true],
  ] as const) assert.deepEqual(timeOfStyle(style, current), { durationMs: 3_000, timeChosen: kept }, "a style hands on its time and who set it");
}

// Words someone wrote are remembered as theirs, until the title is cleared and written again.
const typedTitle = applyHeadlineHookPatchWithFallback(automatic, { headline: "พาดหัวของฉันเอง" }, "สคริปต์ของคลิปนี้", 12_000)!;
assert.equal(typedTitle.typed, true);
assert.equal(normalizeHeadlineHook(JSON.parse(JSON.stringify(typedTitle)), 12_000)?.typed, true, "it survives a save");
assert.ok(!("typed" in normalizeHeadlineHook(automatic, 12_000)!), "a title from the script is not marked");

// A title without `look` is drawn, placed and timed as it was saved, until another style is chosen.
{
  const saved = { enabled: true, headline: "ร้านเปิดแล้ววันนี้", preset: "viral" as const, durationMs: 5_000, topPercent: automatic.topPercent };
  const change = (patch: Parameters<typeof applyHeadlineHookPatchWithFallback>[1], from: Parameters<typeof applyHeadlineHookPatchWithFallback>[0] = saved) =>
    applyHeadlineHookPatchWithFallback(from, patch, "สคริปต์ของคลิปนี้", 20_000)!;
  for (const patch of [
    { headline: "ร้านปิดแล้ว" }, { subheadline: "ถึงสองทุ่ม" }, { fontSize: 90 }, { topPercent: 40 }, { durationMs: 7_000 },
  ]) assert.ok(!("look" in change(patch)), `${Object.keys(patch)[0]} alone keeps the saved drawing`);
  const restyled = change({ preset: "banner" });
  assert.equal(restyled.look, 2, "another preset is a title of today");
  assert.equal(change({ preset: "viral" }).look, 2, "and so is the same one, chosen again");
  assert.equal(change({ headline: "คำใหม่" }, restyled).look, 2, "and new words keep it");
  assert.ok(!("look" in change({ ...saved, look: undefined }, restyled)), "undo and an older saved style bring their own drawing back");
  assert.equal(change({ artDirection: "thai-history" }).look, 2);
  assert.equal(createDefaultHeadlineHook("เปิดร้านวันนี้", 20_000).look, 2);
  for (const [look, kept] of [[2, 2], [1, undefined], [3, undefined], ["2", undefined], [true, undefined], [undefined, undefined]] as const) {
    const normal = normalizeHeadlineHook({ ...saved, look }, 20_000)!;
    assert.equal(normal.look, kept, `look ${String(look)}`);
    assert.equal("look" in normal, kept === 2, "an old title gets no new field");
    assert.equal(resolveInitialHeadlineHookFromJobInput({ headlineHook: { ...saved, look } }, 20_000, 78, "")?.look, kept);
  }

  // One clip, one look: the title goes with the captions, and back with them.
  const lifted = titleInLook(saved, 2);
  assert.deepEqual(lifted, { ...saved, look: 2 });
  assert.deepEqual(titleInLook(lifted, undefined), saved);
  assert.equal(titleInLook(saved, undefined), saved);
  assert.equal(titleInLook(undefined, 2), undefined);
  for (const sentence of ["เปิดร้านวันนี้", "กาแฟแก้วนี้ขมไหม ลองทำตาม 3 ข้อ", "ลดค่าไฟเดือนละ 500 บาท", "Notion กับ Trello เลือกอะไรดี"]) {
    const title = createDefaultHeadlineHook(sentence, 20_000);
    const back = titleInLook({ ...title, shade: true, accent: "#F59E0B", presetChosen: true }, undefined);
    assert.equal(back.headline, title.headline, "every word stays");
    for (const field of ["look", "artDirection", "leadText", "shade", "accent", "presetChosen"]) assert.ok(!(field in back), `${field} is of today`);
  }
  for (const [design, look] of [[{ look: 2 }, 2], [{}, undefined]] as const) {
    for (const hook of [saved, lifted]) {
      assert.equal(resolveInitialHeadlineHookFromJobInput({ headlineHook: hook, subtitleDesign: design }, 20_000, 78, "")?.look, look, "a job's title is drawn like its captions");
    }
  }
  const place = (look?: 2) => titleForPreview({ ...saved, ...(look ? { look } : {}) }, { bgVideos: [{ start: 0, end: 6, faceBoxes: [{ x: 0.2, y: 0.02, width: 0.6, height: 0.24 }] }] }, 78,
    [{ text: saved.headline, startMs: 0, endMs: 1_900 }], []);
  assert.deepEqual(place(), saved, "an old title is not moved, shaded or cut short");
  assert.equal(place(2).topPercent, 40, "a title of today leaves the face free");

  // A clip from before opens with the automatic title it had.
  const open = (firstLook: boolean, script = "ก่อนนอนคืนนี้ ปิดปลั๊กให้ครบ แล้วค่อยนอน") => resolveInitialPostPhaseHeadlineHook({
    captions: [{ text: script, startMs: 0, endMs: 4_000, tag: "hook" }], enabledByEnv: true,
    headlineSourceText: script, totalDurationMs: 20_000, subtitleVerticalPos: 78, firstLook,
  });
  const [then, now] = [open(true), open(false)];
  assert.ok(then && !("look" in then) && !("leadText" in then), "no new field on an old clip");
  assert.equal(now?.look, 2);
}
// Where a line may end. `|` in the text is the place in question.
{
  const costOf = (marked: string) => {
    const at = marked.indexOf("|");
    return phraseBreaks(marked.replace("|", "")).find(({ index }) => index === at)?.cost ?? null;
  };
  for (const marked of [
    "ของหมดสต็|อกแล้วค่ะ", "ของหมด|สต็อกแล้วค่ะ", "เหลืออีก 5 |กล่องสุดท้าย", "วิ่งมาครึ่ง|ทางแล้วเริ่มปวดเข่า", "กลับไป|ทำงานวันจันทร์",
    "ก็กลัวลูกค้า|หนี", "พ่อกลัวลูก|จมน้ำ", "หม้อใบนี้ใช้|มาสิบปี", "รถคันนี้ขับ|มาแปดปี", "เปิดเมื่อวันที่ 9 |มีนาคม",
    "เปิดเมื่อวันที่ 9 มีนาคม |2562 ครับ", "ย้ายมาอยู่ตั้งแต่ปี |พ.ศ. 2541", "ทำไมอากาศสีฟ้า|กระจายตัว", "ถามไปไม่ตอบสัก|ข้อ", "ขอพักสัก|ครู่ก่อน", "รื้อทั้งตู้ก็หาไม่|เจอ", "ลูกกินข้าว|ไม่เป็นเวลา", "ในตู้เหลือ|แต่ไข่สองฟอง", "จ่ายครบแล้ว เช่า |12 ปีก็ไม่ได้บ้าน", "ผ้าผืนนี้ขยาย|ตัวได้มาก", "ก่อนนอนเตรียม|ตัวให้พร้อม", "ซื้อคัน|ที่สองลดครึ่งราคา", "ปิดสะพานพระราม |9 ขาออกเมือง", "บ้าน|ริมคลองหลังเก่า", "ตลาดนัดเปิดทุกวัน|เสาร์",
    "ข่าวฝนถล่ม 9 จังหวัดภาค|ใต้วันนี้", "บ้านสองชั้น 4 |ห้องนอน", "คอนโด 1 ห้อง 3 |เตียง", "แจกฟรี เฉพาะ |30 คนแรก",
  ]) assert.equal(costOf(marked), null, `${marked}: never here`);
  for (const [better, worse] of [
    ["จะปรับค่าส่ง|ก็กลัวลูกค้าบ่น", "จะปรับ|ค่าส่งก็กลัวลูกค้าบ่น"],
    ["ผ้า|ผืนเดียวใช้ได้ทั้งบ้าน", "ผ้าผืนเดียว|ใช้ได้ทั้งบ้าน"],
    ["ทำไมอากาศ|สีฟ้ากระจายตัว", "ทำไมอากาศสีฟ้า|กระจายตัว"],
    ["เบาะแสที่ 2 |รอยเท้าหน้าบ้าน", "เบาะแสที่ 2 รอย|เท้าหน้าบ้าน"],
    ["ใช้ครีมนี้|มาสองเดือนแล้ว", "ใช้ครีมนี้มา|สองเดือนแล้ว"],
    ["ลองใช้ GPT-4 |ตอนเดือนที่แล้ว", "ลองใช้ GPT-4 ตอน|เดือนที่แล้ว"],
    ["พัดลมสีเทา|ขายหมดแล้ว", "พัดลม|สีเทาขายหมดแล้ว"],
    ["ลด 20 |เฉพาะ 30 คนแรก", "ลด |20 เฉพาะ 30 คนแรก"],
    ["กระถางไร้ต้น |ระเบียงดูโล่ง", "กระถาง|ไร้ต้น ระเบียงดูโล่ง"],
    ["ก่อนใช้ระบบ|เขียนใบเสร็จด้วยมือ", "ก่อนใช้|ระบบเขียนใบเสร็จด้วยมือ"],
    ["วันที่ 5 มีนาคม |200 คนแรกรับฟรี", "วันที่ 5 มีนาคม 200 คน|แรกรับฟรี"],
  ]) {
    const [good, bad] = [costOf(better), costOf(worse)];
    assert.ok(good !== null && (bad === null || good < bad), `${better} before ${worse} (${good}, ${bad})`);
  }
  // The cards ask in every frame and share the answer.
  const line = "ร้านนี้เปิดมาแปดปี วันนี้ลดทั้งร้าน";
  assert.equal(lineCuts(line), lineCuts(line), "remembered");
  assert.ok(Object.isFrozen(lineCuts(line)), "and nobody can change it");
  const [chapter, first] = ["พวกเขาเริ่มจาก", "พวกเขาเริ่มจากบท"].map((before) => lineCuts("พวกเขาเริ่มจากบทแรกใหม่หมดเลย").find(({ index }) => index === before.length)?.cost ?? 9);
  assert.ok(chapter < first, "a line too long for any good place keeps 'บทแรก' whole");
}

// A title is a whole thought from the opening of the script, in its own words.
{
  for (const [script, text, lead] of [
    ["ลดราคา! ส่งฟรีถึงเที่ยงคืน", "ลดราคา! ส่งฟรีถึงเที่ยงคืน", "ลดราคา!"],
    ["3 วิธีเก็บผักให้อยู่ได้ทั้งสัปดาห์ เริ่มจากล้างให้สะอาด", "3 วิธีเก็บผักให้อยู่ได้ทั้งสัปดาห์", ""],
    ["แอป Notion 3.0 เปิดตัวแล้ว มีของใหม่สี่อย่าง", "แอป Notion 3.0 เปิดตัวแล้ว", ""],
    ["รู้หรือไม่ว่าวัวมีกระเพาะ 4 ห้อง สองห้องแรกไว้หมักหญ้า", "รู้หรือไม่ว่าวัวมีกระเพาะ 4 ห้อง", "รู้หรือไม่ว่าวัวมีกระเพาะ"],
    ["กกต. เคาะวันเลือกตั้งใหม่ 28 เขต ไม่เกินสิ้นเดือนนี้", "กกต. เคาะวันเลือกตั้งใหม่ 28 เขต", "กกต. เคาะวันเลือกตั้งใหม่"],
    ["ก่อนลงแอป 4 ชั่วโมง หลังลงแอป 20 นาที มาดูกันว่าทำยังไง", "ก่อนลงแอป 4 ชั่วโมง หลังลงแอป 20 นาที", "ก่อนลงแอป 4 ชั่วโมง"],
    ["ไม่ใช่ 20% แต่เป็น 45% ที่ร้านเราประหยัดได้", "ไม่ใช่ 20% แต่เป็น 45%", "ไม่ใช่ 20%"],
    ["ราคามังคุดหน้าสวนจันทบุรีวันนี้ลดลงเหลือกิโลละ 25 บาทจากเมื่อวาน 40 บาท ชาวสวนเริ่มกังวล", "ราคามังคุดหน้าสวนจันทบุรีวันนี้ลดลงเหลือกิโลละ 25 บาท", "ราคามังคุดหน้าสวนจันทบุรีวันนี้"],
    ["Sony just launched PlayStation 6 Pro. It costs less than you think.", "Sony just launched PlayStation 6 Pro", "Sony just launched"],
    ["Put your phone away at dinner, your family will notice", "Put your phone away at dinner", "Put your phone away"],
  ]) assert.deepEqual(openingTitle(script), { text, lead }, script);
  for (const [script, text] of [
    ["ริมกำแพงเก่า พ่อค้าผ้าไหมจากต่างเมือง ปูเสื่อรอลูกค้าทุกเช้า", "ริมกำแพงเก่า"],
    ["ท่าเรือเก่า เรือสำเภาจากเมืองจีน ต้องแวะที่นี่ก่อน", "ท่าเรือเก่า"],
  ]) assert.equal(openingTitle(script).text, text, "who, without what happens, is not added");
  assert.notEqual(openingTitle("สปส. ประกาศจ่ายเงินชดเชยรายละ 1,000 บาทเริ่มเดือนหน้าเป็นต้นไป").text, "สปส.", "an abbreviation alone is no title");
  assert.match(openingTitle("ร้านเปิดเมื่อวันที่ 9 มีนาคม 2562 จนถึงวันนี้").text, /9 มีนาคม 2562/u, "a date is whole");
  assert.equal(openingTitle("Canva เปิดตัว Magic-3 เมื่อวันที่ 9 มีนาคม 2569 ให้ใช้ฟรีทุกคน แต่ต้องอัปเดตก่อน").text, "Canva เปิดตัว Magic-3", "and never half of one");
  for (const [script, text] of [
    ["ครูคะ หนูได้ทุนเรียนต่อแล้วค่ะ ขอบคุณครูมากนะคะ", "หนูได้ทุนเรียนต่อแล้วค่ะ"],
    ["ชาวบ้านริมบึงเล่าว่าทุกปีในคืนเดือนมืดจะเห็นแสงไฟลอยขึ้นมาจากกลางน้ำ ไม่มีใครกล้าพายเรือออกไป", "เห็นแสงไฟลอยขึ้นมาจากกลางน้ำ"],
    ["งานประจำปีวัดบ้านหนองปรือและงานออกร้านของชุมชนวันอาทิตย์ที่ 22 กุมภาพันธ์นี้ เริ่ม 7 โมงเช้า", "งานประจำปีวัดบ้านหนองปรือและงานออกร้านของชุมชน"],
  ]) assert.equal(openingTitle(script).text, text, "a title says what happens, without the call, the teller or the date");
  for (const [script, text] of [
    ["ด่วนกรมชลประทานแจ้งปล่อยน้ำเขื่อนเจ้าพระยาเพิ่มเป็น 1,850 ลูกบาศก์เมตรต่อวินาที เริ่มคืนนี้เวลา 22.00 น. ให้รีบยกของขึ้นที่สูง", "ด่วนกรมชลประทานแจ้งปล่อยน้ำเขื่อนเจ้าพระยา"],
    ["14 กุมภาพันธ์ 2541 พนักงานสถานีขนส่งเปิดตู้ฝากของหมายเลข 27 ที่ไม่มีใครมาไขนาน 6 เดือน ข้างในมีกระเป๋าหนังสีน้ำตาล", "14 กุมภาพันธ์ 2541"],
  ]) assert.equal(withLookText(2, () => openingTitle(script).text), text, "a title is not only the hour, and not what somebody found later");
  assert.deepEqual(keyLines("ที่เด็กยุค 90 คิดถึงที่สุด"), ["ที่เด็กยุค 90", "คิดถึงที่สุด"]);
  assert.equal(openingTitle("สบู่ขมิ้นน้ำผึ้งทำเองกับมือก้อนละ 59 บาท ซื้อ 3 ก้อน 150 บาทส่งฟรี").lead, "สบู่ขมิ้นน้ำผึ้งทำเองกับมือก้อนละ");
  // "2 หน้าต่าง" counts windows, "3 หน้า" counts pages.
  assert.deepEqual(motionQuantities("เปิด 2 หน้าต่างพร้อมกัน อ่าน 3 หน้าทุกวัน").map(([found]) => found), ["3 หน้า"]);
  const clues = "เบาะแสที่ 2 รอยเท้าหน้าบ้าน เบาะแสที่ 3 กุญแจหาย";
  assert.deepEqual(scriptBodyGroups(clues), ["เบาะแสที่ 2 รอยเท้าหน้าบ้าน", "เบาะแสที่ 3 กุญแจหาย"]);
  assert.equal(withLookText(undefined, () => scriptBodyGroups(clues)).length, 6, "an old clip keeps its groups");
}

// The card a clip opens on and its title never say the same line.
{
  const card = (title: string, suppressTopHeader = false) => [{
    start: 0, end: 6, provider: "motion", src: "motion://doodle.before-after-split",
    motionTemplate: { templateId: "doodle.before-after-split", props: { title, leftText: "จ่ายสด", rightText: "ผ่อน 12 เดือน" }, durationMs: 6_000, suppressTopHeader, catalogSample: true },
  }];
  const script = "จ่ายสดหรือผ่อนดีกว่ากัน มาคิดเลขกัน";
  const title = createDefaultHeadlineHook(script, 20_000);
  const same = card(title.headline);
  assert.equal(titleForPreview(title, { bgVideos: same }, 78).enabled, false, "the card is the title");
  assert.deepEqual(titleOver(title, same, 78).endMs, 0, "and it needs no room");
  assert.equal(titleForPreview({ ...title, typed: true }, { bgVideos: same }, 78).enabled, true, "typed words stay");
  const off = applyHeadlineHookPatchWithFallback(title, { enabled: false }, script, 20_000)!;
  const on = applyHeadlineHookPatchWithFallback(off, { enabled: true }, script, 20_000)!;
  assert.equal(on.asked, true);
  assert.equal(normalizeHeadlineHook(JSON.parse(JSON.stringify(on)), 20_000)?.asked, true, "it survives a save");
  assert.equal(titleForPreview(on, { bgVideos: same }, 78).enabled, true, "so does one somebody switched on");
  assert.equal(titleForPreview(title, { bgVideos: card("ค่าใช้จ่ายสองแบบ") }, 78).enabled, true, "other words are no copy");
  // A finished card prints its heading, unless it made room for the title.
  const drawn = (suppressTopHeader: boolean) => [{
    start: 0, end: 6, provider: "motion", src: "motion://bento.glass-metrics",
    motionTemplate: { templateId: "bento.glass-metrics", props: { copySource: "script", title: title.headline }, durationMs: 6_000, suppressTopHeader },
  }];
  assert.equal(titleOfPair(title, drawn(false)).enabled, true, "a plan can still make room");
  assert.equal(titleOfPair(title, drawn(false), true).enabled, false, "a drawn card says it already");
  assert.equal(titleOfPair(title, drawn(true), true).enabled, true, "nobody else says it");
  assert.equal(titleOfPair({ ...title, typed: true }, drawn(false), true).enabled, true, "typed words stay");
}

// The tools that finish a clip without the editor write the title the editor would.
{
  const script = "3 วิธีเก็บผักให้อยู่ได้ทั้งสัปดาห์ เริ่มจากล้างให้สะอาด";
  const captions = [{ text: script, startMs: 0, endMs: 5_000, tag: "hook" as const }];
  const clip = { script, captions, durationMs: 20_000, design: { verticalPos: 78, look: 2 as const } };
  const web = resolveInitialPostPhaseHeadlineHook({ captions, headlineSourceText: script, totalDurationMs: 20_000, subtitleVerticalPos: 78 });
  assert.ok(web?.enabled);
  assert.deepEqual(automaticHeadlineHook(clip), web);
}
console.log("headline-hook: all checks passed including HERO-178");
