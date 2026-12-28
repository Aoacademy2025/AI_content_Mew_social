// Run: npm run verify:stat-cards-preview
// Regression test for HERO-117: Stat cards live editor preview parity with Remotion export,
// live match-count formatting on the toggle (zero-match vs multi-match), and desktop/mobile wiring.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { overlayCaptionTop, previewCaptions } from "../src/lib/overlay-caption-placement";
import { overlayFaceZones } from "../src/lib/overlay-face-zones";
import { normalizeMotionTemplateConfig, type MotionSceneProps, type MotionTemplateId } from "../src/lib/motion-broll-catalog";
import { readNumberScene, resultStart } from "../src/lib/motion-number-scene";
import { versusPlace } from "../src/remotion/number-scene-picture";
import { motionCardsField, motionVisibleCopy, overlayMotionCards } from "../src/lib/motion-visible-copy";
import { layoutFor, motionInsertCopy, timeMotionCard } from "../src/lib/motion-insert-copy";
import { motionQuantities } from "../src/lib/thai-quantities";
import { positionOpeningTitle, titleOfPair, titleOver } from "../src/lib/title-placement";
import { boardStepArt } from "../src/remotion/board-step-art";
import { paintMotionBrollCanvas } from "../src/remotion/MotionBrollScene";
import { computeBurnRenderPlan, computeOverlayFrameSchedule } from "../src/lib/render/burn-overlay-compositor";
import {
  STAT_CARD_DEFAULT_TOP_PERCENT,
  STAT_CARD_ZERO_MATCH_HINT,
  findActiveStatCard,
  formatStatCardToggleStatus,
  planEditorStatCards as planEditorCards,
  planStatCardsForCaptions as planCards,
  showsAmount,
  statCardTop,
  statLabelLines,
  type StatCardItem,
} from "../src/lib/stat-cards";
import {
  createDefaultHeadlineHook,
  headlineHookEndFrame,
  headlineHookEndMs,
  normalizeHeadlineHook,
} from "../src/lib/headline-hook";
import {
  StatCardBadge,
  statCardMotionAt,
  statCardPreviewElapsedMs,
} from "../src/remotion/StatCardView";
import {
  DEFAULT_V2_SUB,
  buildV2BurnConfig,
  type V2Caption,
  type V2SubConfig,
} from "../src/app/(dashboard)/video-editor/_v2/subtitle-style";
import {
  StatCardPreview,
  StatCardToggleBadge,
  StatCardToggleHint,
} from "../src/app/(dashboard)/video-editor/_v2/StatCardPreview";

const FPS = 30;

// These checks are about the current look; a design saved without `look` is checked at the end.
const planStatCardsForCaptions: typeof planCards = (captions, opts) => planCards(captions, { look: 2, ...opts });
const planEditorStatCards: typeof planEditorCards = (opts) => planEditorCards({ look: 2, ...opts });

/**
 * Mirrors SubtitleOverlayComposition's exact stat card planning logic from a burn config.
 */
function planRemotionExportStatCards(burn: ReturnType<typeof buildV2BurnConfig>, fps = FPS) {
  if (!burn.subtitleStatCards) return [];
  const hookEndFrame = headlineHookEndFrame(burn.headlineHook, fps, burn.durationInFrames);
  const accentColor = burn.subtitleAccentColor ?? "#FFE500";
  return planStatCardsForCaptions(
    burn.keywordPopups.map((popup) => ({
      text: popup.text,
      startMs: (popup.start / fps) * 1000,
      endMs: (popup.end / fps) * 1000,
      tag: popup.tag,
    })),
    {
      enabled: true,
      headlineHookEndMs: (hookEndFrame / fps) * 1000,
      totalDurationMs: ((burn.durationInFrames - (burn.tailHoldFrames ?? 0)) / fps) * 1000,
      shots: burn.faceSafePlacement === false ? undefined : burn.shotFaceZones,
      accentColor,
    },
  );
}

// A short stat insert may reach the editor split at a caption boundary.
{
  const split = [
    { text: "เก็บสัปดาห์ละ", tag: "hook", startMs: 0, endMs: 1667 },
    { text: "80 บาท", tag: "cta", startMs: 1667, endMs: 5000 },
  ];
  const opts = { enabled: true, totalDurationMs: 5000 };
  const joined = [{ text: split.map(c => c.text).join(" "), startMs: 0, endMs: 5000 }];
  const cards = planEditorStatCards({ ...opts, captions: split }).activeCards;
  assert.deepEqual(cards, planEditorStatCards({ ...opts, captions: joined }).activeCards);
  assert.equal(cards.length, 1);
  assert.equal(cards[0].labelText, split[0].text);
  assert.equal(cards[0].valueText, "80บาท");
  assert.equal(overlayCaptionTop(split[0].text, 78, 800, cards), null);
  assert.equal(overlayCaptionTop(split[1].text, 78, 2400, cards), null);
  assert.equal(overlayCaptionTop(split[1].text, 78, 4200, cards), 78);
  assert.equal(overlayCaptionTop("80 บาทต่อคน", 78, 2400, cards), 78);
  // The card leaves out the polite ending of its own words, and no other word.
  assert.deepEqual(["80 บาทค่ะ", "80 บาทนะคะ", "80 บาทไหมคะ"].map(text => overlayCaptionTop(text, 78, 2400, [{ ...cards[0], aboveText: cards[0].aboveText ?? cards[0].labelText }])), [null, null, 78]);
  const plan = (text: string, startMs = 1667) =>
    planStatCardsForCaptions([split[0], { ...split[1], text, startMs }], opts);
  assert.equal(plan("80 บาท", 2300).length, 0, "do not borrow across pauses");
  assert.equal(plan("80").length, 0, "do not promote a bare number");
  assert.equal(plan("20 เปอร์เซ็นต์")[0]?.valueText, "20%");
  assert.equal(planStatCardsForCaptions(split, { ...opts, headlineHookEndMs: 3000 }).length, 0);
  assert.deepEqual(planStatCardsForCaptions(split, { ...opts, totalDurationMs: 16000 }), planStatCardsForCaptions(split, opts), "a split label joins its amount in a longer clip too");
  assert.deepEqual(split.map(c => c.endMs), [1667, 5000]);
}

// Two amounts, one or both split from their labels, each get a card in the same place.
{
  const beats = (...texts: string[]) => texts.map((text, i) => ({ text, startMs: i * 1100, endMs: (i + 1) * 1100 }));
  const show = (captions: ReturnType<typeof beats>, totalDurationMs = 5800) =>
    planStatCardsForCaptions(captions, { enabled: true, totalDurationMs }).map(c => `${c.labelText}|${c.valueText}|${c.topPercent ?? 50}`);
  const saved = [
    { text: "เก็บวันละ", startMs: 0, endMs: 900 }, { text: "20 บาท", startMs: 900, endMs: 1900 },
    { text: "ครบปีได้ 7,300 บาท", startMs: 1900, endMs: 4400 },
  ];
  assert.deepEqual(show(saved, 4400), ["เก็บวันละ|20บาท|50", "ครบปีได้|7,300บาท|50"]);
  assert.deepEqual(show(beats("ปีที่แล้วขาย", "120 กล่อง", "ปีนี้ขาย", "480 กล่อง")), ["ปีที่แล้วขาย|120กล่อง|50", "ปีนี้ขาย|480กล่อง|50"]);
  assert.deepEqual(show(beats("ค่าส่ง", "฿40", "ซื้อครบ", "฿300")), ["ค่าส่ง|฿40|50", "ซื้อครบ|฿300|50"]);
  assert.deepEqual(show(beats("ลดน้ำหนัก", "5 กิโล", "ไม่ต้องอดข้าว")), ["ลดน้ำหนัก|5กิโล|50"]);
  assert.deepEqual(show(beats("20 บาท", "ครบปีได้", "7,300 บาท")), ["ครบปีได้|7,300บาท|50"], "middle words label the amount after them");
  for (const words of [["สวัสดีครับ", "20 บาท"], ["แค่", "20 บาท"], ["วันนี้ดีไหม?", "50%"], ["ตอนที่", "12"], ["ไม่ได้ลด", "20%"]]) {
    assert.deepEqual(show(beats(...words)), [], `no card for ${words.join(" ")}`);
  }
  // In a longer clip the joined card never pushes out an amount that has its own label.
  assert.deepEqual(show(saved, 20_000), ["ครบปีได้|7,300บาท|50"]);
  const later = [...saved.slice(0, 2), { text: "แล้วทำแบบนี้ทุกวัน", startMs: 1900, endMs: 5200 }, { text: "ครบปีได้ 7,300 บาท", startMs: 5200, endMs: 7800 }];
  assert.deepEqual(show(later, 20_000), ["เก็บวันละ|20บาท|50", "ครบปีได้|7,300บาท|50"]);

  const cards = planStatCardsForCaptions(saved, { enabled: true, totalDurationMs: 4400 });
  assert.deepEqual([overlayCaptionTop("เก็บวันละ", 78, 400, cards), overlayCaptionTop("20 บาท", 78, 1500, cards), overlayCaptionTop(saved[2].text, 78, 3000, cards)], [null, null, null]);
  const dims = { fps: 30, durationInFrames: 132, width: 1080, height: 1920 };
  const cfg = { videoUrl: "test.mp4", durationInFrames: 132, look: 2 as const, subtitleStatCards: true, keywordPopups: saved.map(c => ({
    start: Math.round(c.startMs * 0.03), end: Math.round(c.endMs * 0.03), text: c.text, size: 72, color: "#fff", isHighlight: false, tag: "body" as const,
  })) };
  const plan = computeBurnRenderPlan(cfg, dims), schedule = computeOverlayFrameSchedule(cfg, dims);
  for (const frame of [6, 15, 40, 70, 80]) {
    assert.equal(plan.actions[frame].kind, "chromium_direct", "the counting card is drawn frame by frame");
    assert.equal(schedule.leaderFrames[frame], frame);
  }
}

// A design saved without `look` keeps its own rules, its small card and its place.
{
  const split = [{ text: "เก็บวันละ", startMs: 0, endMs: 900 }, { text: "20 บาท", startMs: 900, endMs: 1900 }, { text: "ครบปีได้ 7,300 บาท", startMs: 1900, endMs: 4400 }];
  const plan = (look?: 2) => planCards(split, { enabled: true, totalDurationMs: 4400, look });
  assert.deepEqual(plan().map((card) => [card.labelText, card.valueText, "look" in card, statCardTop(card)]), [["ครบปีได้", "7,300บาท", false, 18]]);
  assert.deepEqual(plan(2).map((card) => [card.look, statCardTop(card)]), [[2, 50], [2, 50]]);
  assert.equal(overlayCaptionTop(split[2]!.text, 78, 3000, plan()), 78, "its caption stays under it");
  // The card stays for a rest that is too short to read as a caption, and leaves a long rest to it.
  const ends = (endMs: number, look?: 2) => planCards([{ text: "ครบปีได้ 7,300 บาท", startMs: 0, endMs }], { enabled: true, totalDurationMs: endMs, look })[0]!.endMs;
  assert.deepEqual([ends(3000, 2), ends(3700, 2), ends(4400, 2), ends(3700)], [3000, 3700, 3200, 3200]);
  const drawn = (look?: 2) => renderToStaticMarkup(React.createElement(StatCardBadge, { card: { ...plan()[0]!, look } }));
  assert.ok(drawn().includes("display:inline-flex") && drawn().includes("font-size:56px"), "a small card, the amount beside its words");
  assert.ok(drawn(2).includes("flex-direction:column"));
}

// A motion card that already shows the amount keeps the screen to itself, in every render path.
{
  const captions = [{ text: "ก็มีเงิน", startMs: 6000, endMs: 6700 }, { text: "200 บาท", startMs: 6700, endMs: 8000 }];
  const count = (extra: object) => planStatCardsForCaptions(captions, { enabled: true, totalDurationMs: 8000, ...extra }).length;
  const on = (text: string, startMs = 0, endMs = 8000) => ({ motionCards: [{ startMs, endMs, texts: [{ text }] }] });
  assert.equal(count({}), 1);
  for (const text of ["ก็มีเงิน 200 บาท", "200 บาท", "๒๐๐ บาท"]) assert.equal(count(on(text)), 0, text);
  for (const text of ["ก็มีเงิน 1,200 บาท", "20 บาท", "ครบสิบวัน"]) {
    assert.equal(count(on(text, 0, 6000)), 1, text);
    assert.equal(count(on(text)), 0, `${text}: two cards never share the screen, the amount stays in its caption`);
  }
  assert.equal(count(on("200 บาท", 0, 6000)), 1, "the card has left");
  assert.equal(count({ motionCards: [{ startMs: 0, endMs: 8000 }] }), 1);
  const shot = (props: object, brollEnabled = true) => ({ shots: [{ start: 0, end: 8, brollEnabled, motionTemplate: { props } }] });
  assert.equal(count(shot({ copySource: "script", items: ["ก็มีเงิน 200 บาท"] })), 0, "the editor reads the shot's own card");
  assert.equal(count(shot({ copySource: "script", items: ["ก็มีเงิน 200 บาท"] }, false)), 1);
  assert.equal(count(shot({ copySource: "script", subtitle: "ก็มีเงิน 200 บาท" })), 1, "an illustration does not show its sentence");
  assert.equal(planEditorStatCards({ captions, enabled: true, totalDurationMs: 8000, ...on("200 บาท") }).activeCards.length, 0);
  const cfg = { videoUrl: "test.mp4", durationInFrames: 240, look: 2 as const, subtitleStatCards: true, keywordPopups: captions.map(c => ({
    start: c.startMs * 0.03, end: c.endMs * 0.03, text: c.text, size: 72, color: "#fff", isHighlight: false, tag: "body" as const,
  })) };
  const dims = { fps: 30, durationInFrames: 240, width: 1080, height: 1920 };
  const burnt = (extra: object) => computeBurnRenderPlan({ ...cfg, ...extra }, dims).actions[215].kind;
  assert.equal(burnt({}), "chromium_direct");
  assert.notEqual(burnt({ motionCards: [{ startMs: 0, endMs: 8000, texts: [{ text: "ก็มีเงิน 200 บาท", fromMs: 6000, toMs: 8000 }] }] }), "chromium_direct");
}

// While a presenter is on screen the number stands above the face like the title, or not at all, in every render path.
{
  const captions = [{ text: "วันนี้มี 3 วิธี", startMs: 1000, endMs: 3000 }, { text: "ประหยัดได้ 500 บาท", startMs: 8000, endMs: 10_000 }];
  const tops = (extra: object, rows = captions) => planStatCardsForCaptions(rows, { enabled: true, totalDurationMs: 20_000, ...extra }).map(statCardTop);
  const presenterTurns = [{ startMs: 0, endMs: 5000 }];
  assert.deepEqual(tops({}), [50, 50]);
  assert.deepEqual(tops({ presenterTurns }), [17, 50]);
  assert.deepEqual(tops({ presenterTurns: [{ startMs: 0, endMs: 1000 }, { startMs: 9900, endMs: 20_000 }] }), [50, 17], "a turn counts from its first to its last moment");
  assert.deepEqual(tops({ presenterTurns, look: undefined }), [18, 18], "an older design stays as it is");
  const highFace = [{ startMs: 0, endMs: 5000, faceBoxes: [{ x: .3, y: .1, width: .3, height: .25 }] }];
  assert.deepEqual(tops({ shots: highFace }), [55, 50]);
  assert.deepEqual(tops({ presenterTurns, shots: highFace }), [50], "no room, no card");
  const cards = planStatCardsForCaptions(captions, { enabled: true, totalDurationMs: 20_000, presenterTurns });
  assert.equal(overlayCaptionTop(captions[0].text, 78, 2000, cards), null, "the card takes the place of its caption");
  const longText = "ยอดขายเพิ่มขึ้น 300% เมื่อเทียบกับปีก่อนหน้านี้";
  assert.equal(overlayCaptionTop(longText, 78, 2000, planStatCardsForCaptions([{ text: longText, startMs: 1000, endMs: 4000 }], { enabled: true, presenterTurns })), 78,
    "a caption the card cannot carry whole stays under the face");
  assert.deepEqual(planEditorStatCards({ captions, enabled: true, totalDurationMs: 20_000, presenterTurns }).activeCards.map(statCardTop), [17, 50]);

  const base = { look: 2, durationInFrames: 600, bgVideos: [{ start: 0, end: 20 }] };
  const turns = (presenter: object | null, config: object = base) => motionCardsField(config, { presenter }).presenterTurns;
  assert.deepEqual(turns({ avatarMode: "bookend", avatarIntroSecs: 4 }), [{ startMs: 0, endMs: 4000 }]);
  assert.deepEqual(turns({ avatarMode: "bookend-both", avatarIntroSecs: 4, avatarTailSecs: 3 }), [{ startMs: 0, endMs: 4000 }, { startMs: 17_000, endMs: 20_000 }]);
  assert.deepEqual(turns({ avatarMode: "full" }), [{ startMs: 0, endMs: 20_000 }], "a number that JSON can carry");
  assert.deepEqual(turns({ avatarMode: "full" }, { look: 2, bgVideos: base.bgVideos }), [{ startMs: 0, endMs: 20_000 }]);
  for (const [presenter, config] of [[null, base], [{ avatarMode: "none" }, base], [{ avatarMode: "full" }, { ...base, faceSafePlacement: false }]] as const) {
    assert.deepEqual(motionCardsField(config, { presenter }), {}, "nothing is added to the export");
  }

  // A new style over an older video: its pictures have no look, the text has the current one.
  {
    const presenter = { avatarMode: "bookend", avatarIntroSecs: 5 };
    const drawn = { start: 6, end: 11, src: "motion://doodle.hook-character", motionTemplate: { templateId: "doodle.hook-character", props: { copySource: "script", title: "ประหยัดได้ 500 บาท" } } };
    const older = (shot: object) => motionCardsField({ ...base, look: undefined, bgVideos: [{ start: 0, end: 6 }, shot, { start: 11, end: 20 }] }, { presenter });
    const plain = older({ start: 6, end: 11 });
    assert.deepEqual(plain, { presenterTurns: [{ startMs: 0, endMs: 5000 }] }, "a presenter counts whatever look the video has");
    assert.deepEqual(tops(plain), [17, 50]);
    assert.deepEqual(tops({ ...plain, look: undefined }), [18, 18], "text that kept the older look stays as it is");
    const field = older(drawn);
    assert.deepEqual(field.motionCards?.map(({ startMs, endMs, texts, said }) => [startMs, endMs, texts, said]), [[6000, 11_000, [], ["ประหยัดได้ 500 บาท"]]]);
    assert.deepEqual(tops(field), [17], "the picture is already a card about this amount");
    assert.deepEqual(tops({ ...field, look: undefined }), [18, 18]);
  }

  const cfg = { videoUrl: "test.mp4", durationInFrames: 600, look: 2 as const, subtitleStatCards: true, shotFaceZones: highFace, keywordPopups: [{ text: longText, startMs: 1000, endMs: 4000 }].map(c => ({
    start: c.startMs * .03, end: c.endMs * .03, text: c.text, size: 72, color: "#fff", isHighlight: false, tag: "body" as const,
  })) };
  const dims = { fps: 30, durationInFrames: 600, width: 1080, height: 1920 };
  const statFrames = (extra: object) => [computeBurnRenderPlan({ ...cfg, ...extra }, dims).actions[60].kind === "chromium_direct", computeOverlayFrameSchedule({ ...cfg, ...extra }, dims).leaderFrames[60] === 60];
  assert.deepEqual(statFrames({}), [true, true]);
  assert.deepEqual(statFrames({ presenterTurns }), [false, false], "the fast burn leaves the same card out");
  const remotion = readFileSync(path.join(process.cwd(), "src/remotion/SubtitleOverlayComposition.tsx"), "utf8");
  assert.match(remotion, /planStatCardsForCaptions\([\s\S]*?motionCards,\s*presenterTurns,/, "and so does the full export");
  const editor = readFileSync(path.join(process.cwd(), "src/app/(dashboard)/video-editor/_v2/usePostPhaseEditor.ts"), "utf8");
  assert.match(editor, /planEditorStatCards\(\{[\s\S]*?motionCards,\s*presenterTurns,/, "and the preview");
  assert.match(editor, /motionCards: \[\],\s*\.\.\.motionCardsField\(nextConfig,/, "a card behind the presenter does not count there either");
  assert.match(editor, /titleForPreview\(asked, nextConfig,/, "the title fits the pictures that still wait, as in the next file");
}

// What a script-written number card says, for scripts that are not in the gallery.
{
  const read = (id: MotionTemplateId, props: MotionSceneProps) => readNumberScene(id, { copySource: "script", ...props });
  const value = (props: MotionSceneProps, id: MotionTemplateId = "bento.glass-metrics") => {
    const scene = read(id, props);
    assert.equal(scene?.kind, "value");
    return scene as Extract<typeof scene, { kind: "value" }>;
  };
  // The ring stands for the share that is said, and only when it is one.
  for (const [title, badgeText, cells, filled] of [["โครงการนี้ เสร็จไปแล้ว", "60%", 5, 3], ["งานวันนี้เสร็จแล้ว", "3 จาก 5", 5, 3], ["ส่งของแล้ว", "75%", 4, 3], ["อ่านจบ", "100%", 4, 4], ["ตอบแชตแล้ว", "37 เปอร์เซ็นต์", 10, 3.7]] as const) {
    const { share } = value({ title, badgeText });
    assert.deepEqual([share?.cells, Math.round((share?.filled ?? 0) * 10) / 10], [cells, filled], badgeText);
  }
  for (const [title, badgeText] of [["มีคนสมัครแล้ว", "1,200 คน"], ["ยอดขายโตขึ้น", "35%"], ["ดอกเบี้ย", "5%"], ["งานยังไม่เสร็จ", "60%"], ["เป้าเดือนนี้", "80%"], ["ยอดรวม", "150%"]]) {
    assert.equal(value({ title, badgeText }).share, undefined, `${title} ${badgeText}`);
  }
  // A guess, a bound or a question never gets an exact picture.
  for (const [title, badgeText, item] of [["เสร็จไปแล้วราว", "60%"], ["เสร็จไปแล้วราว ๆ", "60%"], ["เสร็จไปแล้วสัก", "60%"], ["เสร็จไปแล้ว", "60%", "เหรอ"], ["เสร็จไปแล้ว", "60%", "โดยประมาณ"], ["ควรเสร็จ", "60%"], ["แบตเตอรี่เหลือ", "37%", "เป็นอย่างต่ำ"], ["ทำไมแบตเตอรี่เหลือ", "37%"], ["ยอดขายลดลงสัก", "15%"], ["ยอดขายลดลง", "15%", "จากปีก่อนโดยประมาณ"]]) {
    const scene = value({ title, badgeText, ...(item ? { items: [item] } : {}) });
    assert.deepEqual([scene.share, scene.trend], [undefined, undefined], `${title} ${badgeText} ${item ?? ""}`);
  }
  assert.equal(value({ title: "แบตเตอรี่เหลือ", badgeText: "37%" }).art, "battery");
  assert.equal(value({ title: "ยอดขายลดลง", badgeText: "15%", items: ["จากปีก่อน"] }).trend, "down");
  const books = value({ title: "เดือนนี้ อ่านหนังสือจบ", badgeText: "8 เล่ม" }, "hyperframe.kinetic-stat");
  assert.deepEqual([books.label, books.value, books.art, books.order], ["เดือนนี้ อ่านหนังสือจบ", "8 เล่ม", "books", { value: 1, count: 2 }]);
  const noted = value({ title: "ปีนี้วิ่งไปแล้ว", badgeText: "420 กิโลเมตร", items: ["เหลืออีก 80 กิโลเมตร"] }, "hyperframe.kinetic-stat");
  assert.deepEqual([noted.label, noted.value, noted.note], ["ปีนี้วิ่งไปแล้ว", "420 กิโลเมตร", "เหลืออีก 80 กิโลเมตร"]);

  const price = (leftText: string, rightText: string) => read("bento.pricing-verdict", { leftText, rightText });
  for (const [left, right, lower] of [["จากราคา 790 บาท", "ลดเหลือ 650 บาท", true], ["เดิม 1,290 บาท", "วันนี้เหลือ 990 บาท", true], ["เดิม 2 ชั่วโมง", "ตอนนี้เหลือ 45 นาที", true], ["เดิม 20 คน", "ตอนนี้เป็น 80 คน", false]] as const) {
    const scene = price(left, right);
    assert.ok(scene?.kind === "price" && scene.lower === lower, left);
  }
  assert.equal(price("ร้านแรกขาย 120 บาท", "ร้านที่สองขาย 95 บาท")?.kind, "versus", "two shops are not a price cut");
  // What a price cut saves is only worked out when both amounts are surely the price of one thing.
  for (const [left, right, saved] of [
    ["จากราคา 790 บาท", "ลดเหลือ 650 บาท", "140"], ["ราคาเดิม 1,290.50 บาท", "ตอนนี้เหลือ 990 บาท", "300.50"], ["หูฟังตัวนี้ จากราคา 2,590 บาท", "วันนี้เหลือเพียง 1,190 บาท", "1,400"],
    ["ราคาปกติ 590 บาท", "ราคาพิเศษ 490 บาท เท่านั้น", "100"],
    // A discount, a rate, a deposit or another thing's price is not the new price: the two amounts stand side by side.
    ["จากราคา 790 บาท", "ลดราคา 140 บาท", "no price"], ["จากราคา 790 บาท", "ลดแค่ 140 บาท", "no price"], ["จากราคา 790 บาท", "ลดเหลือวันละ 65 บาท", "no price"], ["ราคาเต็ม 12,000 บาท", "ผ่อนเหลือ 1,000 บาท", "no price"],
    ["ราคาเต็ม 12,000 บาท", "เหลือ 1,000 บาท ต่อเดือน", "no price"], ["จากเงินเดือน 30,000 บาท", "ตอนนี้เหลือ 5,000 บาท", "no price"], ["ราคาปกติไซซ์ใหญ่ 790 บาท", "ไซซ์เล็กเหลือ 650 บาท", "no price"],
    ["จากราคา 790 บาท", "ซื้อ 2 ชิ้นเหลือ 650 บาท", "no price"], ["กาแฟราคาปกติ 120 บาท", "เค้กวันนี้เหลือ 80 บาท", "no price"], ["แชมพูปกติ 329 บาท", "ครีมนวดลดเหลือ 199 บาท", "no price"],
    ["เสื้อเดิม 390 บาท", "กางเกงลดเหลือ 290 บาท", "no price"], ["ราคาเต็ม 1,990 บาท", "ส่วนลดวันนี้ 300 บาท", "no price"], ["จากราคา 1,590 บาท", "ลดพิเศษ 200 บาท", "no price"], ["ราคาเดิม 450 บาท", "ประหยัดแค่ 50 บาท", "no price"],
    ["จากเดิม 1,500 บาท", "ตอนนี้ค่าส่ง 50 บาท", "no price"], ["ร้านอื่นเคยขาย 590 บาท", "ร้านเราวันนี้ 390 บาท", "no price"], ["รุ่นเดิม 5,900 บาท", "รุ่นใหม่ 4,900 บาท", "no price"], ["เคยหนัก 80 กิโลกรัม", "ลดไปแล้ว 12 กิโลกรัม", "no price"],
    ["เค้กปกติ 95 บาท", "เหลือ 80 บาท เฉพาะสมาชิก", "no price"], ["ราคาปกติ 100 บาท", "วันนี้เหลือ 180 บาท", "no price"], ["ราคาปกติ 20 ดอลลาร์", "ลดราคา 5 ดอลลาร์", "no price"],
    ["ราคาปกติตัวละ 590 บาท", "วันนี้ลดตัวละ 100 บาท", "no price"], ["ราคาปกติตัวละ 590 บาท", "วันนี้ประหยัดตัวละ 100 บาท", "no price"], ["ราคาเต็ม 9,900 บาท", "จ่ายวันนี้เพียง 990 บาท", "no price"], ["ราคาปกติ 590 บาท", "ค่าส่งเหลือ 20 บาท", "no price"],
    ["ค่าส่งปกติ 60 บาท", "วันนี้เหลือ 20 บาท"], ["ราคาปกติตัวละ 590 บาท", "วันนี้เหลือตัวละ 490 บาท"],
    ["กาแฟราคาปกติ 120 บาท", "กาแฟวันนี้เหลือ 80 บาท"], ["ปกติชิ้นละ 59 บาท", "วันนี้ชิ้นละ 39 บาท"], ["เซ็ตนี้ปกติ 1,290 บาท", "โปรวันนี้ 990 บาท"], ["เดิมใช้เวลา 3 ชั่วโมง", "ตอนนี้ทำเสร็จใน 20 นาที"],
    ["จากราคาเกือบ 790 บาท", "ลดเหลือ 650 บาท"], ["จากราคา 650 บาท", "ตอนนี้เป็น 790 บาท"], ["เดิม 2 ชั่วโมง", "ตอนนี้เหลือ 45 นาที"],
  ]) {
    const scene = price(left, right);
    assert.equal(scene?.kind === "price" ? scene.saved : "no price", saved, `${left} ${right}`);
  }
  const stand = read("cue.before-after-split", { leftText: "ขาตั้งแบบพับได้ เหมาะกับการพกพา", rightText: "ส่วนแบบปรับสูง เหมาะกับโต๊ะทำงาน" });
  assert.ok(stand?.kind === "versus");
  assert.deepEqual([stand.left.name, stand.left.reason, stand.right.name, stand.right.reason], ["ขาตั้งแบบพับได้", "เหมาะกับการพกพา", "แบบปรับสูง", "เหมาะกับโต๊ะทำงาน"]);

  const save = (props: MotionSceneProps) => {
    const scene = read("hyperframe.kinetic-stat", props);
    return scene?.kind === "saving" ? { lines: scene.lines, coins: scene.coins, count: scene.count } : scene?.kind;
  };
  assert.deepEqual(save({ title: "สมมติว่าเรา ออมวันละ", badgeText: "20 บาท", items: ["ครบสิบวัน", "ก็มีเงิน 200 บาท"] }),
    { lines: ["สมมติว่าเรา", "ออมวันละ 20 บาท", "ครบสิบวัน", "ก็มีเงิน 200 บาท"], coins: 10, count: 4 });
  assert.deepEqual(save({ title: "ออมวันละ", badgeText: "20 บาท", items: ["ครบหกวัน", "ก็มีเงิน 120 บาท"] }),
    { lines: ["ออมวันละ 20 บาท", "ครบหกวัน", "ก็มีเงิน 120 บาท"], coins: 6, count: 4 }, "20 is not read off 120");
  assert.deepEqual(save({ title: "เก็บเดือนละ", badgeText: "500 บาท", items: ["ครบปีมี 6,000 บาท"] }), { lines: ["เก็บเดือนละ 500 บาท", "ครบปีมี 6,000 บาท"], coins: 12, count: 3 });
  assert.equal(save({ title: "ออมวันละ", badgeText: "20 บาท", items: ["ก็ยังไม่พอ", "ต้องใช้ 200 บาท"] }), "value");
  // What the money is spent on, or what is missing, is no sum the saving adds up to.
  for (const [title, badgeText, item] of [["เก็บเงิน", "100 บาท", "แล้วเอาไปซื้อขนม 30 บาท"], ["ออมเงินไว้", "5,000 บาท", "จ่ายค่าเทอม 3,000 บาท"], ["ฝากเงิน", "10,000 บาท", "ได้ดอกเบี้ย 150 บาท"], ["เก็บเงินมาทั้งปี", "9,000 บาท", "ใช้ไปเที่ยว 12,000 บาท"],
    ["เก็บเดือนละ", "2,000 บาท", "อยากได้กล้อง 24,000 บาท"], ["มีเงินเก็บ", "50,000 บาท", "ถอนออกมา 60,000 บาท"], ["เก็บเงินได้", "800 บาท", "ขาดอีก 1,200 บาท"]])
    assert.equal(save({ title, badgeText, items: [item] }), "value", `${title} ${badgeText} ${item}`);
  for (const [title, badgeText, item] of [["เก็บเงินวันละ", "40 บาท", "ครบเดือนได้ 1,200 บาท"], ["หยอดกระปุกวันละ", "15 บาท", "สิ้นปีมี 5,475 บาท"], ["เก็บเงินเดือนละ", "3,000 บาท", "ปีละ 36,000 บาท"]])
    assert.equal(read("hyperframe.kinetic-stat", { title, badgeText, items: [item] })?.kind, "saving", `${title} ${badgeText} ${item}`);

  // A card that was not written from the script keeps its own layout.
  assert.equal(readNumberScene("bento.glass-metrics", { title: "เสร็จแล้ว", badgeText: "60%" }), undefined);
}

// The same amount in another spelling is the same amount. Another amount never is.
for (const [shown, amount, same] of [
  ["ราคา 1290 บาท", "1,290บาท", true], ["ราคา 1,290 บาท", "1290บาท", true], ["ราคา ฿1,290", "1290บาท", true], ["เหลือ 990 บาท", "฿990", true], ["เหลือ ฿ 990", "990บาท", true],
  ["เหลือ 990฿ เท่านั้น", "990บาท", true], ["งบ ฿2 ล้าน", "2ล้านบาท", true], ["ยอด 1,234,567 บาท", "1234567บาท", true], ["ลด 50 เปอร์เซ็นต์", "50%", true], ["โต ๒๐๐ %", "200%", true],
  ["ราคา 12,90 บาท", "1,290บาท", false], ["ราคา 1.290 บาท", "1,290บาท", false], ["ราคา 1290 บาท", "1.290บาท", false], ["ราคา 1290 บาท", "290บาท", false], ["ราคา 1,290 บาท", "290บาท", false],
  ["ลูกค้า 990 คน", "990บาท", false], ["รุ่น 1 290 บาท", "1290บาท", false], ["เหลือ ฿990", "99บาท", false], ["เหลือ 9.90 บาท", "990บาท", false],
] as const) assert.equal(showsAmount(shown, amount), same, `"${shown}" ${same ? "shows" : "does not show"} ${amount}`);

// No number card stands on a motion card that still shows words: it waits for the one before it and leaves before the next one.
{
  const captions = [{ text: "เหลือหลอดละ 233 บาท", startMs: 4600, endMs: 6400 }];
  const at = (cards: object[], current = true) => planCards(captions, { enabled: true, totalDurationMs: 9000, ...(current ? { look: 2 } : {}), motionCards: cards as { startMs: number; endMs: number }[] })
    .map(card => [card.startMs, card.waitMs ?? 0, card.endMs].join());
  const texts = [{ text: "ซื้อ 2 แถม 1" }];
  const [free] = at([]), closes = Number(free.split(",")[2]);
  assert.equal(free, `4600,0,${closes}`);
  assert.deepEqual(at([{ startMs: 0, endMs: 4500, texts }]), [free], "a card that has gone");
  assert.deepEqual(at([{ startMs: 0, endMs: 4500, goneMs: 4767, texts }]), [`4600,167,${closes}`], "a card that is still fading");
  assert.deepEqual(at([{ startMs: 0, endMs: 4614, goneMs: 4881, texts }]), [`4600,281,${closes}`]);
  assert.deepEqual(at([{ startMs: 0, endMs: 5300, texts }]), [], "too late to wait for: the amount stays in the caption");
  assert.deepEqual(at([{ startMs: 5800, endMs: 9000, texts }]), ["4600,0,5800"], "the next card finds an empty screen");
  assert.deepEqual(at([{ startMs: 5600, endMs: 9000, texts }]), [], "no time to read it before the next card");
  assert.deepEqual(at([{ startMs: 0, endMs: 9000, texts: [] }]), [free], "a drawing without words carries the number");
  assert.deepEqual(at([{ startMs: 0, endMs: 4614, goneMs: 4881, texts }], false), at([], false), "a design saved without look is not touched");
  const shots = (transition?: string) => ({ bgVideos: [
    { start: 0, end: 4.6, src: "motion://x", ...(transition ? { transition } : {}), motionTemplate: { templateId: "bento.feature-matrix", themeId: "bento-grid-tech", props: { copySource: "script", items: ["ซื้อ 2 แถม 1"], revealAtMs: [0] } } },
    { start: 4.6, end: 9, src: "stock.mp4" },
  ], durationInFrames: 270 });
  assert.equal(overlayMotionCards(shots())[0].goneMs, 4867, "eight frames of fade");
  assert.equal(overlayMotionCards(shots("cut"))[0].goneMs, undefined, "a hard cut leaves nothing behind");
  assert.equal(overlayMotionCards({ ...shots(), brollTransition: "cut" })[0].goneMs, undefined);
  const pair = (look?: 2) => { const { bgVideos: [card, next], ...rest } = shots(); return { ...rest, ...(look ? { look } : {}), bgVideos: [card, { ...card, start: next.start, end: next.end }] }; };
  assert.equal(overlayMotionCards(pair(2))[0].goneMs, undefined, "a card changes to the next card on a cut");
  assert.equal(overlayMotionCards(pair())[0].goneMs, 4867, "a clip saved without look still fades");
}

// Nothing is shown before it is said, everything stays, and the end holds still.
{
  type Drawn = { text: string; alpha: number; at: string };
  const draw = (templateId: MotionTemplateId, props: MotionSceneProps, seconds: number, total: number, titleUntilMs?: number, study?: "shop") => {
    const drawn: Drawn[] = [];
    const state: Record<string, unknown> = { globalAlpha: 1, font: "10px x" }, stack: Record<string, unknown>[] = [];
    const own: Record<string, unknown> = {
      save: () => stack.push({ ...state }), restore: () => Object.assign(state, stack.pop()),
      measureText: (text: string) => {
        const width = text.replace(/[\u0e31\u0e34-\u0e3a\u0e47-\u0e4e]/gu, "").length * Number(/([\d.]+)px/u.exec(String(state.font))?.[1]) * 0.55;
        return { width, actualBoundingBoxAscent: 10, actualBoundingBoxDescent: 4, actualBoundingBoxLeft: 0, actualBoundingBoxRight: width };
      },
      fillText: (text: string, x: number, y: number) => { drawn.push({ text, alpha: Number(state.globalAlpha), at: `${Math.round(x)},${Math.round(y)} ${state.font}` }); },
      getTransform: () => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }),
    };
    const gradient = { addColorStop() {} };
    const context = new Proxy(state, {
      get: (target, key: string) => own[key] ?? (key in target ? target[key] : /^create/u.test(key) ? () => gradient : () => undefined),
      set: (target, key: string, next) => { target[key] = next; return true; },
    });
    const config = normalizeMotionTemplateConfig({ templateId, props: { copySource: "script", ...props }, catalogSample: {}, ...(study ? { brandCi: { study, direction: "neutral" } } : {}), ...(titleUntilMs ? { suppressTopHeader: true, titleUntilMs } : {}) })!;
    paintMotionBrollCanvas({ width: 540, height: 960, getContext: () => context } as unknown as HTMLCanvasElement, config, seconds / total, { look: 2, durationMs: total * 1000 });
    return drawn.filter(row => row.alpha > 0.05);
  };
  const cases: [MotionTemplateId, MotionSceneProps, number, [string, number][]][] = [
    ["bento.pricing-verdict", { leftText: "จากราคา 790 บาท", rightText: "ลดเหลือ 650 บาท", revealAtMs: [0, 3000] }, 6, [["790", 0], ["650", 3]]],
    ["bento.pricing-verdict", { leftText: "จากเดิม 1,500 บาท", rightText: "เหลือแค่ 900 บาท", revealAtMs: [2400, 0] }, 5, [["900", 0], ["1,500", 2.4]]],
    ["cue.before-after-split", { leftText: "กาแฟดำ แคลอรีต่ำ", rightText: "ชานม แคลอรีสูง", revealAtMs: [0, 2600] }, 6, [["กาแฟดำ", 0], ["ชานม", 2.6]]],
    ["cue.before-after-split", { leftText: "กาแฟดำ แคลอรีต่ำ", rightText: "ชานม แคลอรีสูง", revealAtMs: [2600, 0] }, 6, [["ชานม", 0], ["กาแฟดำ", 2.6]]],
    ["hyperframe.kinetic-stat", { title: "สมมติว่าเรา ออมวันละ", badgeText: "20 บาท", items: ["ครบสิบวัน", "ก็มีเงิน 200 บาท"], revealAtMs: [0, 2667, 4000, 6000] }, 8, [["สมมติว่าเรา", 0], ["ครบสิบวัน", 4], ["200", 6], ["ก็มีเงิน", 6]]],
    ["hyperframe.kinetic-stat", { title: "ปีนี้วิ่งไปแล้ว", badgeText: "420 กิโลเมตร", items: ["เหลืออีก 80 กิโลเมตร"], revealAtMs: [0, 1500, 3000] }, 6, [["ปีนี้วิ่งไปแล้ว", 0], ["420", 0], ["เหลืออีก", 3]]],
    ["bento.glass-metrics", { title: "โครงการนี้ เสร็จไปแล้ว", badgeText: "60%", revealAtMs: [0, 3333] }, 5, [["โครงการนี้", 0], ["60%", 0]]],
    ["bento.glass-metrics", { title: "หยอดกระปุกวันละ", badgeText: "10 บาท", items: ["ครบหนึ่งปี", "ได้เงิน 3,650 บาท"], revealAtMs: [0, 1500, 3000, 4200] }, 6, [["หยอดกระปุกวันละ", 0], ["ครบหนึ่งปี", 3], ["3,650", 4.2]]],
    ["bento.glass-metrics", { title: "เดือนนี้ อ่านหนังสือจบ", badgeText: "8 เล่ม", revealAtMs: [0, 3333] }, 5, [["เดือนนี้", 0], ["8", 0]]],
    ["bento.glass-metrics", { title: "ลูกค้าที่กลับมาซื้อซ้ำ", badgeText: "3 จาก 5 คน", revealAtMs: [0, 2600] }, 5, [["ลูกค้าที่กลับมาซื้อซ้ำ", 0], ["3 จาก 5", 0]]],
    ["bento.pricing-verdict", { leftText: "จากราคา 1,290 บาท", rightText: "เหลือ 990 บาท", revealAtMs: [0, 2000] }, 4, [["1,290", 0], ["990", 2]]],
  ];
  for (const [id, props, total, texts] of cases) {
    const at = (seconds: number) => draw(id, props, seconds, total);
    const shows = (seconds: number, text: string) => at(seconds).map(row => row.text).join(" ").includes(text);
    for (const [text, said] of texts) {
      if (said > 0.2) assert.ok(!shows(said - 0.15, text), `${id}: ${text} waits for the voice`);
      for (let t = said + 0.75; t <= total; t += 0.4) assert.ok(shows(t, text), `${id}: ${text} is on screen at ${t.toFixed(1)}`);
    }
    assert.deepEqual(at(total - 0.75), at(total), `${id}: the finished picture holds still`);
  }

  // The final amount of a result is never readable before its own phrase, however late that is said.
  // One amount that its own words lead to stands there softly until its word, and is bright for the last second.
  for (const [title, badgeText, items, times, total, final] of [
    ["ออมวันละ", "20 บาท", ["ครบสิบวัน", "ก็มีเงิน 200 บาท"], [0, 900, 2000, 3400], 4.2, "200"],
    ["เก็บเงินวันละ", "50 บาท", ["ครบ 30 วัน", "มีเงิน 1,500 บาท"], [0, 700, 1500, 2300], 3.2, "1,500"],
    ["ยอดขายเดือนนี้", "12,500 บาท", [], [0, 2900], 3.8, "12,500"], ["ส่วนลดวันนี้", "5%", [], [0, 1800], 3, "5%"], ["อ่านจบ", "1 เล่ม", [], [0, 1700], 3, "1 เล่ม"],
    ["วิ่งครบ", "42.5 กิโลเมตร", [], [0, 2100], 3.4, "42.5"],
  ] as [string, string, string[], number[], number, string][]) for (const id of ["bento.glass-metrics", "hyperframe.kinetic-stat", "cue.chart-vs-reality"] as const) {
    const props = { title, badgeText, ...(items.length ? { items } : {}), revealAtMs: times }, said = times[times.length - 1] / 1000;
    const words = (t: number) => draw(id, props, t, total).map(row => row.text).join(" ");
    const readable = (text: string) => new RegExp(`(?<![\\d.,])${final.replace(/\s/gu, "").replace(/[.]/gu, "\\.")}`, "u").test(text.replace(/\s/gu, ""));
    const first = items.length ? said : Math.min(said, total - 1.05);
    const light = (t: number) => Math.max(0, ...draw(id, props, t, total).filter(row => final.replace(/\s/gu, "").startsWith(row.text.replace(/\s/gu, ""))).map(row => row.alpha));
    for (let t = items.length ? 0 : 0.2; t < first - 0.05; t += 1 / 30) assert.ok(items.length ? !readable(words(t)) : readable(words(t)) && light(t) < 0.7, `${id}: ${final} at ${t.toFixed(2)}, said at ${said} (${words(t)})`);
    for (let t = Math.min(said + 0.5, total - 0.2); t <= total; t += 0.1) assert.ok(readable(words(t)), `${id}: ${final} is there at ${t.toFixed(2)} (${words(t)})`);
    // Captions make room for the amount only once it is there.
    const card = normalizeMotionTemplateConfig({ templateId: id, props: { copySource: "script", ...props }, catalogSample: {} })!;
    const shown = motionVisibleCopy(card, total * 1000).find(row => readable(row.text));
    if (shown) assert.ok(readable(words(Math.min(total, shown.fromMs / 1000 + 0.5))) && shown.fromMs >= first * 1000 - 50, `${id}: ${final} is claimed from ${shown.fromMs}`);
  }
  // What follows the amount comes in text by text, each in its own place, and a second amount never before it is said.
  for (const [items, times, total] of [[["ได้กำไร 2,500 บาท", "ใน 3 เดือน"], [0, 700, 2600, 4800], 7], [["ดีต่อผิว", "ลดหิว", "จ่ายแค่ 15 บาท"], [0, 500, 1400, 2300, 3300], 4]] as [string[], number[], number][]) {
    const props = { title: "ใช้เงิน", badgeText: "40 บาท", items, revealAtMs: times };
    const row = (t: number) => draw("hyperframe.kinetic-stat", props, t, total).map(({ text }) => text.trim()).join(" ");
    items.forEach((item, i) => {
      assert.ok(!row(times[i + 2] / 1000 - 0.05).includes(item), `${item} waits`);
      assert.ok(row(Math.min(total, times[i + 2] / 1000 + 0.45)).includes(item), `${item} is there when it is said`);
    });
    const card = normalizeMotionTemplateConfig({ templateId: "hyperframe.kinetic-stat", props: { copySource: "script", ...props }, catalogSample: {} })!;
    assert.deepEqual(motionVisibleCopy(card, total * 1000).slice(2).map(({ fromMs }) => fromMs), times.slice(2).map(ms => Math.min(ms, total * 1000 - 500)), items.join());
  }
  // A story, a question or a second amount before it keeps the amount back until it is said.
  for (const [title, badgeText, first] of [["ภรรยาอยากให้กลับไปทำงาน แต่เขาขอเวลา", "3 เดือน", "3"], ["ขอบคุณลูกค้าทุกคนนะคะ ปีหน้าตั้งเป้า", "60,000 ถุง", "60,000"], ["เดือนนี้ขายได้กี่ชิ้น", "1,250 ชิ้น", "1,250"], ["รับ 20 ที่ คอร์สละ", "4,500 บาท", "4,500"]]) for (const id of ["bento.glass-metrics", "hyperframe.kinetic-stat"] as const) {
    const there = (t: number) => draw(id, { title, badgeText, revealAtMs: [0, 3000] }, t, 5).some(row => row.text.startsWith(first));
    for (const t of [0, 1, 2]) assert.ok(!there(t), `${title}: ${first} at ${t}`);
    assert.ok(there(3.5), `${title}: ${first} is there when it is said`);
  }
  assert.equal(resultStart(readNumberScene("bento.glass-metrics", { copySource: "script", title: "ออมวันละ", badgeText: "20 บาท" }), [], 5000), 0, "without times there is nothing to wait for");

  // No amount ever counts up: whichever frame is stopped, every number on it is one the script says.
  for (const [id, props, total] of [...cases.map(([id, props, total]) => [id, props, total] as const),
    ["bento.glass-metrics", { title: "ปีนี้เก็บเงินได้", badgeText: "294,938 บาท", revealAtMs: [0, 2000] }, 5], ["hyperframe.kinetic-stat", { title: "ผู้ติดตามเพิ่มเป็น", badgeText: "12,400 คน", revealAtMs: [0, 1800] }, 5],
    ["hyperframe.kinetic-stat", { title: "ปีนี้อ่านได้", badgeText: "12 เล่ม", revealAtMs: [0, 2200] }, 5], ["hyperframe.kinetic-stat", { title: "หยอดกระปุกวันละ", badgeText: "20 บาท", items: ["รวมเป็นเงิน 7,300 บาท"], revealAtMs: [0, 900, 3000] }, 6],
  ] as [MotionTemplateId, MotionSceneProps, number][]) for (const gone of [undefined, 1800]) {
    const amounts = (text: string) => text.match(/[0-9][0-9,.]*/gu) ?? [], said = new Set(amounts(JSON.stringify([props.title, props.badgeText, props.items, props.leftText, props.rightText])));
    for (let t = 0; t <= total; t += 1 / 30) for (const row of draw(id, props, t, total, gone)) for (const amount of amounts(row.text)) assert.ok(said.has(amount) || row.text.startsWith("-"), `${id}: "${row.text}" at ${t.toFixed(2)}`);
  }
  // A gauge shows its amount from the first frame, softly until it is said. Only a question keeps it back, and then the gauge is not filled either.
  for (const [title, badgeText, asks] of [["โครงการนี้ เสร็จไปแล้ว", "60%", false], ["แบตตอนนี้ เหลือ", "35%", false], ["คนที่ตอบใช่ มี", "4 ใน 5 คน", false], ["ลูกค้าซื้อซ้ำมีกี่คน คำตอบคือ", "72%", true], ["แบตเหลือเท่าไร ตอนนี้", "18%", true]] as const) for (const gone of [undefined, 1500]) {
    const props = { title, badgeText, revealAtMs: [0, 3000] }, first = badgeText.split(" ")[0];
    const light = (t: number) => Math.max(0, ...draw("bento.glass-metrics", props, t, 5, gone).filter(row => row.text.startsWith(first)).map(row => row.alpha));
    for (const t of [0, 0.4, 1.2, 2.8]) assert.ok(asks ? light(t) === 0 : light(t) > 0.3 && light(t) < 0.8 || gone !== undefined && light(t) > 0.2, `${title} ${badgeText} at ${t}: ${light(t)}`);
    for (const t of [3.4, 4, 5]) assert.ok(light(t) > 0.95, `${title} ${badgeText} is bright at ${t}: ${light(t)}`);
  }
  // A chart falls or climbs only when the verb before the amount says so, never for a part of a longer word.
  for (const [title, badgeText, trend] of [["ลดหย่อนได้", "15,000 บาท", undefined], ["ค่าลดหย่อนพ่อแม่", "30,000 บาท", undefined], ["ส่วนลดวันนี้", "200 บาท", undefined], ["อาหารเพิ่มเติม", "90 บาท", undefined], ["ร้านในโตเกียว", "35 ร้าน", undefined],
    ["ค่าไฟลดลง", "900 บาท", "down"], ["ลูกค้าทั่วไปโดนเพิ่มเป็น", "7.49%", "up"], ["ยอดขายเพิ่มขึ้น", "30%", "up"], ["ยอดขายเพิ่มขึ้น กำไรเดือนนี้", "5,000 บาท", undefined]] as const) {
    const scene = readNumberScene("bento.glass-metrics", { copySource: "script", title, badgeText });
    assert.equal(scene?.kind === "value" ? scene.trend : "none", trend, title);
  }
  // A battery that is eaten up loses the amount; one that has it left is filled to it.
  assert.deepEqual([["หน้าจอกินแบตไป", "45%"], ["แบตเหลือ", "20%"], ["แบตหมดไว ตอนนี้เหลือ", "20%"]].map(([title, badgeText]) => { const scene = readNumberScene("bento.glass-metrics", { copySource: "script", title, badgeText }); return scene?.kind === "value" && scene.art === "battery" && Boolean(scene.drains); }), [true, false, false]);

  // The amount is final the moment it is said, so no caption has to say it below.
  for (const [title, badgeText, spoken, value, total] of [
    ["โครงการนี้ เสร็จไปแล้ว", "60%", 3333, "60%", 5], ["ปีนี้วิ่งไปแล้ว", "420 กิโลเมตร", 1500, "420", 5], ["แบตเหลือ", "12%", 600, "12%", 4], [undefined, "35%", 0, "35%", 4],
  ] as [string | undefined, string, number, string, number][]) for (const id of ["bento.glass-metrics", "hyperframe.kinetic-stat", "cue.chart-vs-reality"] as const) {
    const props = { ...(title ? { title } : {}), badgeText, items: ["ของทั้งหมด"], revealAtMs: [...(title ? [0] : []), spoken, spoken + 900] };
    for (const after of [0.05, 0.2]) {
      const row = draw(id, props, Math.max(0.35, spoken / 1000 + after), total).map(({ text }) => text).join("");
      assert.ok(row.includes(value), `${id}: ${badgeText} is final when it is said (${row})`);
    }
  }
  // The voice says "60" where the card says "60%". Card and caption still take the word's own time.
  for (const [title, badgeText, number] of [["โครงการนี้ เสร็จไปแล้ว", "60%", "60"], ["ค่าส่งวันนี้ เหลือ", "฿40", "40"], ["แบตเตอรี่ตอนนี้ เหลือ", "12.5%", "12.5"], ["เดือนนี้ อ่านจบ", "8 เล่ม", "8"]] as const) {
    const [first, second] = title.split(" "), at = (word: string, startMs: number, endMs: number) => ({ word, startMs, endMs });
    const words = [at(first, 0, 1_100), at(second, 1_500, 3_300), at(number, 3_300, 3_900), ...(badgeText.endsWith("เล่ม") ? [at("เล่ม", 3_900, 4_300)] : [])];
    const captions = [{ text: first, startMs: 0, endMs: 1_400 }, { text: `${second} ${badgeText}`, startMs: 1_500, endMs: 5_000 }];
    const card = timeMotionCard({ templateId: "bento.glass-metrics", props: { copySource: "script", title, badgeText } }, { startMs: 0, endMs: 5_000 }, words, captions)!;
    assert.deepEqual(card.props!.revealAtMs, [0, 3_300], `${badgeText} has the time of its word`);
    const motionCards = [{ startMs: 0, endMs: 5_000, texts: motionVisibleCopy(card as Parameters<typeof motionVisibleCopy>[0], 5_000) }];
    assert.deepEqual(previewCaptions(captions, { fps: 30, topPercent: 78, look: 2, words, motionCards }).map(caption => caption.dur), [0, 0], `${badgeText} is not said twice`);
  }

  // However short the card is, its last six frames show the finished amount.
  for (const [props, digits] of [
    [{ title: "ยอดขายวันนี้", badgeText: "1,250 บาท" }, "1,250"], [{ title: "ลูกค้ากลับมาซื้อซ้ำ", badgeText: "87.5%" }, "87.5%"], [{ title: "อ่านวันละ", badgeText: "200 หน้า" }, "200"], [{ title: "อ่านหนังสือ", badgeText: "12 เล่ม" }, "12"],
    [{ title: "มีคนเข้าร้าน", badgeText: "9,840 คน" }, "9,840"], [{ title: "เก็บเงินวันละ", badgeText: "25 บาท", items: ["ครบ 30 วันได้ 750 บาท"] }, "750"],
  ] as [MotionSceneProps, string][]) for (const total of [0.8, 1.1, 1.2, 1.3, 1.4, 1.5, 2.2]) for (const gone of [undefined, 800]) {
    const parts = props.items ? 3 : 2, revealAtMs = Array.from({ length: parts }, (_, i) => Math.round(i * total * 1000 / parts));
    for (let frame = 6; frame > 0; frame--) {
      const words = draw("hyperframe.kinetic-stat", { ...props, revealAtMs }, total - frame / 30, total, gone).map(row => row.text).join(" ");
      assert.ok(words.includes(digits), `${digits} is final ${frame} frames before the end of a ${total} s card (${words})`);
    }
  }

  // A title as long as a card takes stays readable: lines of about the same length, never one tiny one.
  const LONG = "ชุดบำรุงผิวหน้าสูตรอ่อนโยนสำหรับคนผิวแพ้ง่ายที่อยากให้หน้าใสขึ้นโดยไปคลินิกน้อย", TAGGED = "หูฟังไร้สายรุ่นใหม่ตัดเสียงรบกวนได้ดีมากแบตเตอรี่อยู่ได้นานทั้งวันใส่สบายหู";
  for (const title of [LONG, TAGGED, "คอร์สสอนตัดต่อวิดีโอด้วยมือถือสำหรับแม่ค้าออนไลน์เรียนจบใน 7 วันทำได้จริง"]) for (const [id, props] of [
    ["bento.pricing-verdict", { leftText: "ราคาปกติ 790 บาท", rightText: "วันนี้เหลือ 590 บาท" }], ["bento.pricing-verdict", { leftText: "ทำเอง ใช้เวลา 3 ชั่วโมง", rightText: "ใช้ระบบ เสร็จใน 5 นาที" }],
    ["bento.glass-metrics", { badgeText: "60%" }], ["bento.glass-metrics", { badgeText: "1,250 บาท" }], ["hyperframe.kinetic-stat", { badgeText: "12 เล่ม" }],
  ] as [MotionTemplateId, MotionSceneProps][]) for (const gone of [undefined, 1200]) {
    const count = props.badgeText ? 2 : 3, rows = draw(id, { ...props, title, revealAtMs: Array.from({ length: count }, (_, i) => i * 900) }, 5, 5, gone);
    const lines = rows.filter(row => row.text.length > 5 && title.includes(row.text)), sizes = lines.map(row => Number(/([\d.]+)px/u.exec(row.at)![1])), lengths = lines.map(row => row.text.length);
    assert.equal(lines.map(row => row.text).join("").replace(/\s/gu, ""), title.replace(/\s/gu, ""), `${id}: the whole title is there`);
    assert.ok(lines.length > 1 && Math.min(...sizes) >= 22, `${id}: ${lines.length} lines of ${sizes} px`);
    assert.ok(Math.min(...lengths) >= Math.max(...lengths) * 0.4, `${id}: ${lines.map(row => row.text).join(" | ")}`);
  }

  // The answer below a question waits until it is said, also on a card without a picture of its own.
  const quiz: MotionSceneProps = { title: "รู้ไหมว่าผึ้งหนึ่งรังมีกี่ตัว", items: ["คำตอบคือ 40,000 ตัว", "จากการนับ 300 รัง"], revealAtMs: [0, 4000, 5600] };
  const seen = (seconds: number, props = quiz) => draw("bento.glass-metrics", props, seconds, 8).filter(row => quiz.items!.includes(row.text)).map(row => row.text);
  assert.deepEqual([seen(3.5), seen(4.6), seen(6.5)], [[], quiz.items!.slice(0, 1), quiz.items!]);
  assert.deepEqual(seen(3.5, { ...quiz, title: "ผึ้งหนึ่งรังมีหลายตัว" }), [], "a number waits for the voice below a statement too");
  const plain = ["ผึ้งงานออกหาน้ำหวาน", "ผึ้งนางพญาวางไข่"], light = (seconds: number) => draw("bento.glass-metrics", { ...quiz, title: "ผึ้งหนึ่งรังมีหลายตัว", items: plain }, seconds, 8).filter(row => plain.includes(row.text)).map(row => row.alpha);
  assert.ok(light(3.5).length === 2 && light(3.5).every(alpha => alpha < 0.6), `plain lines below a statement stand there softly: ${light(3.5)}`);
  assert.ok(light(4.6)[0] > 0.95 && light(4.6)[1] < 0.6 && light(6.5).every(alpha => alpha > 0.95), `each line lights up as it is said: ${light(4.6)} ${light(6.5)}`);

  // The tag on the shop's phone turns to the amount to pay when that is said, and never shows a discount.
  for (const [items, tags] of [
    [["ราคาปกติ 1,200 บาท", "วันนี้ราคา 890 บาท", "ทักมาได้เลย"], ["1,200 บาท", "890 บาท", "890 บาท"]],
    [["เสื้อตัวละ 390 บาท", "ใส่โค้ดลดราคา 50 บาท", "จ่ายแค่ 340 บาท"], ["390 บาท", "฿", "340 บาท"]],
    [["ราคาเพียง 20 ดอลลาร์", "ใส่โค้ดลดอีก 5 ดอลลาร์", "เหลือ 15 ดอลลาร์"], ["20 ดอลลาร์", "$", "15 ดอลลาร์"]],
  ] as const) tags.forEach((tag, i) => {
    const rows = draw("bento.feature-matrix", { items: [...items], listStyle: "lines", subtitle: items.join(" "), revealAtMs: [0, 2000, 4000] }, i * 2 + 1.6, 6, undefined, "shop");
    // The lines are centred on the page; what hangs on the phone is drawn around its own middle.
    assert.equal(rows.filter(row => row.at.startsWith("0,")).map(row => row.text).join(" "), tag, `the tag at "${items[i]}"`);
  });

  // A line that says the saving is done comes in when it is said, and the total waits for its own phrase, with a headline or without.
  for (const [items, times, final] of [
    [["ครบสิบวัน", "ก็มีเงิน 200 บาท"], [0, 1500, 4000, 6000], "200"], [["ครบสิบวัน", "ก็มีเงิน 200 บาท"], [0, 900, 2000, 2700], "200"], [["ผ่านไปครึ่งปี", "ได้เงิน 3,600 บาท"], [0, 1500, 3300, 4400], "3,600"],
  ] as [string[], number[], string][]) for (const gone of [undefined, 3000]) {
    let alone = false;
    for (let t = 0; t <= 8; t += 1 / 30) {
      const texts = draw("hyperframe.kinetic-stat", { title: "ออมวันละ", badgeText: "20 บาท", items, revealAtMs: times }, t, 8, gone).map(row => row.text);
      const total = texts.find(text => /^[\d,]+ บาท$/u.test(text)), result = Math.max(times[3], gone ?? 0) / 1000;
      if (t < result) assert.equal(total, undefined, `${items[0]}: no total at ${t.toFixed(2)}`);
      if (t > result + 0.4) assert.equal(total, `${final} บาท`, `${items[0]} at ${t.toFixed(2)}`);
      if (t > Math.max(times[2], gone ?? 0) / 1000 + 0.3) assert.ok(texts.includes(items[0]), `${items[0]} is there at ${t.toFixed(2)}`);
      alone ||= !total && texts.includes(items[0]);
    }
    assert.ok(alone || times[3] < (gone ?? 0), `${items[0]}: stands alone until the total is said`);
  }
  // The saved amount closes a price cut, and never comes before both prices are read.
  {
    const at = (rightText: string, seconds: number) => draw("bento.pricing-verdict", { leftText: "จากราคา 790 บาท", rightText, revealAtMs: [0, 3000] }, seconds, 6).map(row => row.text);
    for (let t = 0; t <= 3.7; t += 0.1) assert.ok(!at("ลดเหลือ 650 บาท", t).includes("-140"), `no saving yet at ${t.toFixed(1)}`);
    for (const t of [5.1, 6]) assert.ok(at("ลดเหลือ 650 บาท", t).includes("-140"));
    for (let t = 0; t <= 6; t += 0.1) assert.ok(!at("ลดเหลือวันละ 65 บาท", t).some(text => text.startsWith("-")), "a daily rate is no saving");
  }

  // Under the clip's headline a number card with a drawing shows only that, and a gauge its amount; the words come in once the headline has gone.
  const headed: [MotionTemplateId, MotionSceneProps, number, number, string[], string[]?][] = [
    ["hyperframe.kinetic-stat", { title: "สมมติว่าเรา ออมวันละ", badgeText: "20 บาท", items: ["ครบสิบวัน", "ก็มีเงิน 200 บาท"], revealAtMs: [0, 1500, 4000, 6000] }, 8, 3, ["ครบสิบวัน", "ก็มีเงิน", "200 บาท"], ["สมมติว่าเรา", "20 บาท ครบ"]],
    // Every line above the total was said under the headline: the last one still explains it.
    ["hyperframe.kinetic-stat", { title: "ออมวันละ", badgeText: "50 บาท", items: ["ครบหกวัน", "ก็มีเงิน 300 บาท"], revealAtMs: [0, 900, 2000, 4500] }, 7, 3, ["ครบหกวัน", "ก็มีเงิน", "300 บาท"], ["ออมวันละ"]],
    ["cue.before-after-split", { leftText: "ขาตั้งแบบพับ พกง่าย", rightText: "แบบปรับสูง วางบนโต๊ะ", revealAtMs: [0, 4000] }, 7, 3, ["ขาตั้งแบบพับ", "พกง่าย", "แบบปรับสูง", "วางบนโต๊ะ"]],
    ["bento.glass-metrics", { title: "โครงการนี้ เสร็จไปแล้ว", badgeText: "60%", revealAtMs: [0, 1800] }, 6, 3, ["โครงการนี้", "60%"]],
    ["hyperframe.kinetic-stat", { title: "เดือนนี้ อ่านหนังสือจบ", badgeText: "8 เล่ม", revealAtMs: [0, 1500] }, 6, 3, ["เดือนนี้", "8", "เล่ม"]],
    // A headline that speaks about the first side stays past the second: both sides still come after it.
    ["cue.before-after-split", { leftText: "ขาตั้งแบบพับได้ เหมาะกับการพกพา", rightText: "แบบปรับสูง เหมาะกับโต๊ะทำงาน", revealAtMs: [0, 4600] }, 9, 4.5, ["ขาตั้งแบบพับได้", "กับการพกพา", "แบบปรับสูง", "กับโต๊ะทำงาน"]],
  ];
  for (const [id, props, total, gone, words, left = []] of headed) {
    const at = (seconds: number) => draw(id, props, seconds, total, gone * 1000);
    const written = (seconds: number) => at(seconds).filter(row => /[\u0e00-\u0e7f0-9]/u.test(row.text)).map(row => row.text).join(" ");
    for (let t = 0; t <= gone; t += 0.1) assert.equal(written(t).replaceAll("฿", "").replace(/^60%(?: 60%)*$/u, "").trim(), "", `${id}: no words under the headline at ${t.toFixed(1)}`);
    for (const word of words) assert.ok(written(total - 1).includes(word), `${id}: ${word} is on the finished card for a second (${written(total - 1)})`);
    for (const word of left) for (let t = gone; t <= total; t += 0.5) assert.ok(!written(t).includes(word), `${id}: ${word} was read under the headline already`);
    assert.deepEqual(at(total - 0.75), at(total), `${id}: the finished picture holds still after a headline`);
  }
  // The headline stays longer than this card can wait: its words are said below it, never in its place.
  {
    const card: [MotionTemplateId, MotionSceneProps] = ["bento.glass-metrics", { title: "โครงการนี้ เสร็จไปแล้ว", badgeText: "60%", revealAtMs: [0, 900] }];
    for (const t of [0.6, 1.7, 2.9]) {
      const rows = draw(...card, t, 3, 3000).filter(row => /[\u0e00-\u0e7f0-9]/u.test(row.text) && !row.at.startsWith("0,0 "));
      assert.ok(rows.length > 0, `the words get their time under a long headline at ${t}`);
      for (const row of rows) assert.ok(Number(/,(-?\d+)/u.exec(row.at)![1]) > 276, `${row.text} stays below the headline at ${t} (${row.at})`);
    }
    assert.equal(motionVisibleCopy({ templateId: card[0], props: { copySource: "script", ...card[1] } } as Parameters<typeof motionVisibleCopy>[0], 3000, { suppressTopHeader: true, titleUntilMs: 3000 })[0]?.fromMs, 300);
  }
  // A web preview has no title yet, but its cards wait for the one the editor will write from the script.
  {
    const said = ["ขาตั้งแบบพับได้", "เหมาะกับการพกพา", "ส่วนแบบปรับสูง", "เหมาะกับโต๊ะทำงาน"];
    const title = { ...createDefaultHeadlineHook(said.join(" "), 3_000), durationMs: 3_000, preset: "banner" as const };
    const lines = said.map((text, i) => ({ text, startMs: i * 2_250, endMs: (i + 1) * 2_250 }));
    assert.equal(titleOver(title, [{ start: 0, end: 9, provider: "motion" }] as Parameters<typeof titleOver>[1], 78, lines).endMs, 4_500, "the title stays until its last word is said");
    const planner = readFileSync(path.join(__dirname, "../src/lib/mcp/orchestrator.ts"), "utf8");
    assert.equal(planner.match(/titleOver\(\w+ \?\? titleToCome\(/gu)?.length, 2, "both render paths plan for a title that is still to come");
  }
  // Over a comparison from the script the title asks about both sides, and is gone before the first answer.
  {
    type Scenes = NonNullable<Parameters<typeof titleOfPair>[1]>;
    const opening = (said: string[], left: string, right: string) => {
      const lines = said.map((text, i) => ({ text, startMs: i * 2_250, endMs: (i + 1) * 2_250 }));
      const card = timeMotionCard({ templateId: "cue.before-after-split", props: { copySource: "script", leftText: left, rightText: right } }, { startMs: 0, endMs: said.length * 2_250 }, lines)!;
      const scenes = (props: MotionSceneProps = card.props!) => [{ start: 0, end: said.length * 2.25, provider: "motion", src: "motion://cue.before-after-split", motionTemplate: { ...card, props } }] as unknown as Scenes;
      const hook = { ...createDefaultHeadlineHook(said.join(" "), 3_000), durationMs: 3_000, preset: "banner" as const };
      return { lines, card, hook, scenes, titled: titleOfPair(hook, scenes()) };
    };
    const stand = opening(["ขาตั้งแบบพับได้", "เหมาะกับการพกพา", "ส่วนแบบปรับสูง", "เหมาะกับโต๊ะทำงาน"], "ขาตั้งแบบพับได้ เหมาะกับการพกพา", "ส่วนแบบปรับสูง เหมาะกับโต๊ะทำงาน");
    assert.deepEqual([stand.titled.leadText, stand.titled.headline], ["ขาตั้งแบบพับได้", "ขาตั้งแบบพับได้ หรือแบบปรับสูง?"]);
    assert.deepEqual(stand.card.props!.revealAtMs, [0, 4_500]);
    assert.deepEqual(stand.card.props!.statementAtMs, [2_250, 6_750], "each statement has the moment it is said");
    assert.deepEqual(normalizeMotionTemplateConfig(JSON.parse(JSON.stringify(stand.card)))!.props!.statementAtMs, [2_250, 6_750], "a saved card keeps those moments");
    const over = titleOver(stand.hook, stand.scenes() as Parameters<typeof titleOver>[1], 78, stand.lines);
    assert.ok(over.endMs >= 1_800 && over.endMs < 2_250, `the title is read and gone before the first answer (${over.endMs})`);
    const placed = positionOpeningTitle(stand.hook, undefined, 78, stand.scenes(), stand.lines);
    assert.deepEqual([placed.headline, placed.leaveAtMs], [stand.titled.headline, over.endMs], "the editor and the plan agree");
    assert.deepEqual(positionOpeningTitle(placed, undefined, 78, stand.scenes(), stand.lines), placed, "placing it again changes nothing");

    const { statementAtMs: _said, ...older } = stand.card.props!;
    assert.equal(titleOfPair(stand.hook, stand.scenes(older)).headline, stand.hook.headline, "a card saved before keeps its title");
    const typed = { ...stand.hook, typed: true as const };
    assert.equal(titleOfPair(typed, stand.scenes()), typed, "a typed title stays");
    const own = { ...stand.hook, headline: "เลือกขาตั้งให้ถูกงาน" };
    assert.equal(titleOfPair(own, stand.scenes()), own, "a title with other words stays");
    assert.equal(titleOfPair(stand.hook, [{ start: 0, end: 9, src: "https://example.com/a.mp4" }] as unknown as Scenes), stand.hook, "only over the comparison itself");
    const change = opening(["เมื่อก่อนตัดคลิปเอง", "ใช้เวลา 3 ชั่วโมง", "ตอนนี้ใช้ระบบช่วย", "เหลือ 10 นาที"], "เมื่อก่อนตัดคลิปเอง ใช้เวลา 3 ชั่วโมง", "ตอนนี้ใช้ระบบช่วย เหลือ 10 นาที");
    assert.deepEqual(change.titled, { ...change.hook, enabled: false }, "before and after is no choice, and the card itself says the line");

    // The statement comes with its own words, not with the name.
    const says = (props: MotionSceneProps, seconds: number, words: string) => draw("cue.before-after-split", props, seconds, 9, over.endMs).some(row => row.text.includes(words));
    assert.ok(!says(stand.card.props!, 6.2, "กับโต๊ะทำงาน") && says(stand.card.props!, 7.4, "กับโต๊ะทำงาน"), "the second statement waits until it is said");
    assert.ok(says(stand.card.props!, 6.2, "แบบปรับสูง"), "its name does not");
  }
  // A comparison shows where a side is used only when that side says so.
  for (const [text, place] of [
    ["แบบปรับสูง เหมาะกับโต๊ะทำงาน", "desk"], ["ตั้งในออฟฟิศสะดวก", "desk"], ["Best for your desk", "desk"], ["ขาตั้งแบบพับได้ เหมาะกับการพกพา", "bag"], ["พกง่าย", "bag"], ["ใส่กระเป๋าไปได้ทุกที่", "bag"],
    ["ไม่เหมาะกับโต๊ะทำงาน", undefined], ["แข็งแรงทนทาน", undefined], ["จ่ายจากกระเป๋าเงิน", undefined], ["ราคา 590 บาท", undefined],
  ] as const) assert.equal(versusPlace(text), place, text);
  // Without a drawing there would be nothing to look at, so the words stay.
  for (const [id, props, first] of [
    ["cue.before-after-split", { leftText: "Notion เหมาะกับจดงานทีม", rightText: "Excel เหมาะกับตัวเลข", revealAtMs: [0, 2600] }, "Notion"],
    ["bento.pricing-verdict", { leftText: "ปกติ 1,290 บาท", rightText: "วันนี้เหลือ 890 บาท", revealAtMs: [0, 3600] }, "1,290 บาท"],
    ["hyperframe.kinetic-stat", { title: "เดินวันนี้", badgeText: "8,000 ก้าว", revealAtMs: [0, 1200] }, "เดินวันนี้"],
  ] as [MotionTemplateId, MotionSceneProps, string][]) {
    assert.ok(draw(id, props, 1.2, 6, 3000).some(row => row.text.includes(first)), `${id}: ${first} is under the headline`);
    assert.equal(motionVisibleCopy({ templateId: id, props: { copySource: "script", ...props } } as Parameters<typeof motionVisibleCopy>[0], 6000, { suppressTopHeader: true, titleUntilMs: 3000 })[0]?.fromMs, 300, `${id}: the captions know`);
  }

  // Steps are ticked when they are said, and a later card keeps counting.
  const steps = { title: "เตรียมถ่ายคลิป", items: ["จัดไฟ", "เช็กเสียง", "กดอัด"], revealAtMs: [0, 1250, 2500, 3750] };
  const open = (seconds: number, props: MotionSceneProps = steps) => draw("cue.step-checklist", props, seconds, 5).map(row => row.text).filter(text => /^\d\d$/u.test(text));
  assert.deepEqual([open(1), open(1.8), open(3), open(4.6)], [["01", "02", "03"], ["02", "03"], ["03"], []]);
  assert.deepEqual(open(4, { ...steps, revealAtMs: [0, 1250, 2500, 4900] }), [], "the finished list stays up for a second");
  assert.deepEqual(open(0.3, { items: ["ตัดต่อ", "ใส่ซับ"], stepOffset: 3, revealAtMs: [800, 2400] }), ["04", "05"]);
}

// The label reads in the order it is said: words before the amount above it, words after it below.
{
  const read = (card: Pick<StatCardItem, "valueText" | "labelText" | "aboveText">) => renderToStaticMarkup(React.createElement(StatCardBadge, { card: { id: "a", startMs: 0, endMs: 2500, look: 2, ...card } }))
    .replace(/<[^>]*>/gu, "|").split(/\|+/u).filter(Boolean).join("|");
  for (const [said, shown] of [
    ["ครบปีได้ 7,300 บาท", "ครบปีได้|7,300|บาท"],
    ["300 บาท ต่อเดือน", "300|บาท|ต่อเดือน"],
    ["ประหยัดได้ 45% ทุกเดือน", "ประหยัดได้|45%|ทุกเดือน"],
    ["- กำไรโต 5 เท่า -", "กำไรโต|5|เท่า"],
    ["ใช้เวลาแค่ 15 นาที!", "ใช้เวลา|แค่|15|นาที"],
    ["10x faster than before", "10x|faster than before"],
    ["Save ฿990 today", "Save|฿990|today"],
    // Too long for a card: only whole phrases, or no card.
    ["ลูกค้าใหม่ที่เข้ามาจากคลิปสั้นเพิ่มขึ้น 80%", ""],
    ["ยอดขายเพิ่มขึ้น 300% เมื่อเทียบกับปีก่อนหน้านี้", "ยอดขายเพิ่มขึ้น|300%"],
    // A joining word goes with the amount, the end of the amount stays with it, and one word is never cut.
    ["ผู้ใช้งานจะเพิ่มเป็น 28%", "ผู้ใช้งาน|จะเพิ่มเป็น|28%"],
    ["ยอดขายโตขึ้นเป็น 35%", "ยอดขาย|โตขึ้นเป็น|35%"],
    ["ยอดจองปรับเพิ่มขึ้นเป็น 35%", "ยอดจองปรับเพิ่มขึ้นเป็น|35%"],
    ["แปลงเป็น 35%", "แปลง|เป็น|35%"],
    ["ปีหนึ่งก็ 23,400 บาท", "ปีหนึ่ง|23,400|บาท"],
    ["ดูแลกันมากว่า 20 ปี", "ดูแลกันมา|กว่า|20|ปี"],
    ["แพงกว่า 500 บาท", "แพงกว่า|500|บาท"],
    ["ของจำเป็น 5 อย่าง", "ของจำเป็น|5|อย่าง"],
    ["คนเข้าถึง 3 ล้านคน", "คนเข้าถึง|3|ล้านคน"],
    ["เปิดร้านมา 3 ปีกว่า", "เปิดร้านมา|3|ปีกว่า"],
    ["โดน 10.7% แม่ค้า", "โดน|10.7%"],
  ]) {
    const [card] = planStatCardsForCaptions([{ text: said, startMs: 0, endMs: 2500 }], { enabled: true });
    assert.equal(card ? read(card).replace(/[\u200B\u2060]/gu, "") : "", shown, said);
  }
  assert.equal(read({ valueText: "20บาท", labelText: "ต่อวัน" }), "20|บาท|ต่อวัน", "a label without a side keeps its place below");
}

// The amount is the script's own from the first frame on. A small unit keeps its space.
{
  const text = (valueText: string, elapsed: number, durationMs = 2500) => renderToStaticMarkup(React.createElement(StatCardBadge, {
    card: { id: "a", valueText, labelText: "ครบปีได้", startMs: 0, endMs: durationMs, look: 2 }, motion: statCardMotionAt(elapsed, durationMs),
  })).replace(/^.*data-stat-card-number[^>]*>/u, "").replace(/<div.*$/u, "").replace(/<[^>]*>/gu, "|");
  for (const [value, shown] of [["7,300บาท", "7,300|บาท||"], ["฿990", "฿990|"], ["300%", "300%|"], ["4.8/5", "4.8/5|"], ["๕๐บาท", "๕๐|บาท||"], ["1.5ล้าน", "1.5|ล้าน||"], ["10x", "10x|"]]) {
    for (const elapsed of [0, 100, 300, 1000, 1800, 2300]) assert.equal(text(value, elapsed), shown);
  }
  assert.equal(text("7,300บาท", statCardPreviewElapsedMs(10, 2500, false)), "7,300|บาท||", "a paused editor shows the final amount");
  assert.equal(text("7,300บาท", statCardPreviewElapsedMs(10, 700, false), 700), "7,300|บาท||");
}

// The robot shows the thing a step is about, and nothing for a step that leaves it out.
for (const [step, thing] of [
  ["จัดไฟ", "light"], ["เปิดไฟหน้าโต๊ะ", "light"], ["หามุมที่แสงสวย", "light"], ["ใช้ไฟอย่างน้อย 2 ดวง", "light"], ["เช็กเสียง", "sound"], ["ใส่หูฟังก่อนฟัง", "sound"], ["ใส่เพลงประกอบ", "sound"],
  ["กดอัด", "record"], ["อัดวิดีโอ 3 รอบ", "record"], ["เริ่มถ่ายเลย", "record"],
  ["ส่งไฟล์ให้ลูกค้า", null], ["ขึ้นรถไฟฟ้าไปทำงาน", null], ["ปิดไฟก่อนนอน", null], ["ไม่ต้องใส่เพลง", null], ["เลือกหัวข้อ", null], ["Export เป็น 1080p", null],
] as const) assert.equal(boardStepArt(step), thing, step);

// Never present a question or a competing number as one unqualified claim.
for (const text of ["ไม่ได้ลด 20% แต่ลด 10%", "ลดจาก 100 บาท เหลือ 50 บาท", "ยอดโต 20% ไม่ใช่ 50%", "ผลตอบแทน 200%?", "ไม่ได้ลด 20%"]) {
  const cards = planStatCardsForCaptions([{ text, startMs: 0, endMs: 2500 }], { enabled: true });
  assert.equal(cards.length, 0, `ambiguous claim must stay in the caption: ${text}`);
}
{
  const cards = planStatCardsForCaptions([{ text: "ลดราคา 20 เปอร์เซ็นต์", startMs: 0, endMs: 2500 }], { enabled: true });
  assert.equal(overlayCaptionTop("ลดราคา 20 เปอร์เซ็นต์", 78, 500, cards), null);
  for (const text of ["ลดราคา 20%?", "ลดราคา 20%!", "ลดราคา 20% วันนี้", "ไม่ได้ลดราคา 20%"]) {
    assert.equal(overlayCaptionTop(text, 78, 500, cards), 78, `keep source qualifiers: ${text}`);
  }
}

// Separate comparison beats remain eligible.
{
  const pair = [
    { startMs: 0, endMs: 2133, text: "ราคาเดิม ฿90" },
    { startMs: 2200, endMs: 4367, text: "ราคาใหม่ ฿65" },
  ];
  const opts = { enabled: true, totalDurationMs: 4400 };
  const cards = planStatCardsForCaptions(pair, opts);
  assert.deepEqual(cards.map(c => c.valueText), ["฿90", "฿65"]);
  assert.equal(overlayCaptionTop(pair[1].text, 78, 3400, cards), null);
  assert.equal(planStatCardsForCaptions(pair, { ...opts, minGapMs: 800 }).length, 1);
  assert.equal(planStatCardsForCaptions(pair, { ...opts, maxCards: 1 }).length, 1);
  assert.equal(planStatCardsForCaptions(pair, { ...opts, totalDurationMs: 15_000 }).length, 1);
  assert.equal(planStatCardsForCaptions([...pair, { ...pair[1], startMs: 4400, endMs: 5500 }], opts).length, 1);
  assert.equal(planStatCardsForCaptions([pair[0], { ...pair[1], text: pair[0].text }], opts).length, 1);
  assert.equal(planStatCardsForCaptions([pair[0], { ...pair[1], endMs: 3100 }], opts).length, 0, "the old price alone is no news");
  assert.equal(planStatCardsForCaptions([pair[0], { ...pair[1], startMs: 2100 }], opts).length, 1);
  assert.equal(planStatCardsForCaptions(pair, { ...opts, headlineHookEndMs: 3000 }).length, 0);
  for (const fps of [24, 30, 60]) {
    const dims = { fps, durationInFrames: Math.round(fps * 4.4), width: 1080, height: 1920 };
    const keywordPopups = pair.map(c => ({
      start: Math.round(c.startMs * fps / 1000), end: Math.round(c.endMs * fps / 1000),
      text: c.text, size: 72, color: "#fff", isHighlight: false, tag: "body" as const,
    }));
    const cfg = { videoUrl: "test.mp4", durationInFrames: dims.durationInFrames, look: 2 as const, keywordPopups, subtitleStatCards: true };
    const plan = computeBurnRenderPlan(cfg, dims);
    const schedule = computeOverlayFrameSchedule(cfg, dims);
    for (const frame of [fps, 3 * fps]) {
      assert.equal(plan.actions[frame].kind, "chromium_direct");
      assert.equal(schedule.leaderFrames[frame], frame);
    }
    const longPlan = computeBurnRenderPlan(cfg, { ...dims, durationInFrames: fps * 20 });
    assert.equal(longPlan.actions[fps].kind, "synthetic_resting");
  }

  const shots = [{ start: 1, end: 2.2, faceBoxes: [{ x: 0.3, y: 0.28, width: 0.4, height: 0.26 }] }];
  const shifted = planStatCardsForCaptions(pair, { ...opts, shots });
  assert.equal(shifted[0].topPercent, 70, "a mid-card cut affects placement for the whole card");
  assert.equal(shifted[1].topPercent, undefined, "a shot ending at the next card does not affect it");
  const editor = planEditorStatCards({ ...opts, captions: pair, shots: overlayFaceZones(shots) });
  assert.deepEqual(editor.activeCards.map(c => c.topPercent), shifted.map(c => c.topPercent));
  const preview = renderToStaticMarkup(React.createElement(StatCardPreview, {
    cards: shifted, videoRef: { current: null }, timeMs: 400, playing: false,
  }));
  assert.ok(preview.includes("top:70%"));
  const blocked = planStatCardsForCaptions(pair, { ...opts, shots: [
    ...shots, { start: 0, end: 1, faceBoxes: [{ x: 0.3, y: 0.5, width: 0.4, height: 0.4 }] },
  ] });
  assert.deepEqual(blocked.map(c => c.valueText), ["฿65"], "keep the caption when there is no face-safe card band");
  assert.equal(overlayCaptionTop(pair[0].text, 78, 1200, blocked), 78);
  assert.deepEqual(planStatCardsForCaptions(pair, { ...opts, shots: [{ ...shots[0], brollEnabled: false }] }), cards);
}

// ── 1. Planner parity between Editor preview and Remotion export ────────────────────────────
const captions: V2Caption[] = [
  { startMs: 0, endMs: 2_500, text: "ยอดขายโตขึ้น 200% ตั้งแต่ต้นคลิป", tag: "hook" },
  { startMs: 3_000, endMs: 5_500, text: "ยอดขายโตขึ้น 300% ในเดือนแรก", tag: "body" },
  { startMs: 6_000, endMs: 8_000, text: "ประหยัดค่าโฆษณา 45% ทันที", tag: "body" }, // inside 3s gap after 5500 -> skipped
  { startMs: 9_000, endMs: 11_500, text: "ลูกค้าเก่ากลับมาซื้อซ้ำ 5 เท่า", tag: "body" },
  { startMs: 15_000, endMs: 17_500, text: "ลดต้นทุนได้ 10,000 บาท ต่อเดือน", tag: "cta" },
];
const totalDurationMs = 18_000;
const headlineHook = normalizeHeadlineHook(
  {
    enabled: true,
    headline: "เคล็ดลับเพิ่มยอดขาย",
    durationMs: 3_000,
    preset: "viral",
    topPercent: 20,
  },
  totalDurationMs,
)!;
const enabledCfg: V2SubConfig = {
  ...DEFAULT_V2_SUB,
  statCards: true,
  accentColor: "#38BDF8",
  fontFamily: "'Prompt', sans-serif",
};

const suppressionEndMs = headlineHookEndMs(headlineHook, totalDurationMs);
assert.equal(suppressionEndMs, 3_000, "opening headline hook suppresses captions before 3000ms");

const editorPlan = planEditorStatCards({
  captions,
  enabled: Boolean(enabledCfg.statCards),
  subtitlesVisible: true,
  headlineHookEndMs: suppressionEndMs,
  accentColor: enabledCfg.accentColor,
});

const burnWithCards = buildV2BurnConfig(
  "https://example.com/base.mp4",
  captions,
  totalDurationMs,
  enabledCfg,
  FPS,
  {},
  undefined,
  { avatar: true, subtitles: true },
  headlineHook,
);
const remotionCards = planRemotionExportStatCards(burnWithCards, FPS);

assert.equal(editorPlan.activeCards.length, 3, "3 qualifying captions after opening headline hook and 3s gap");
assert.deepEqual(
  editorPlan.activeCards,
  remotionCards,
  "editor preview stat cards must match Remotion export stat cards identically",
);
assert.deepEqual(
  editorPlan.activeCards.map((c) => c.valueText),
  ["300%", "5เท่า", "10,000บาท"],
  "opening 200% card is suppressed by headlineHook and 45% card respects minGapMs",
);
assert.equal(editorPlan.activeCards[0]?.accentColor, "#38BDF8", "accentColor propagates to planned cards");

// Turning headline hook OFF immediately includes the opening 200% caption in BOTH preview and export
const disabledHook = { ...headlineHook, enabled: false };
const noHookSuppressionEndMs = headlineHookEndMs(disabledHook, totalDurationMs);
const editorPlanNoHook = planEditorStatCards({
  captions,
  enabled: true,
  subtitlesVisible: true,
  headlineHookEndMs: noHookSuppressionEndMs,
  accentColor: enabledCfg.accentColor,
});
const burnNoHook = buildV2BurnConfig(
  "https://example.com/base.mp4",
  captions,
  totalDurationMs,
  enabledCfg,
  FPS,
  {},
  undefined,
  { avatar: true, subtitles: true },
  disabledHook,
);
const remotionNoHook = planRemotionExportStatCards(burnNoHook, FPS);
assert.deepEqual(
  editorPlanNoHook.activeCards,
  remotionNoHook,
  "disabling headlineHook updates editor preview and Remotion export identically",
);
assert.equal(editorPlanNoHook.activeCards[0]?.valueText, "200%", "opening stat card activates when headline hook is off");
assert.equal(editorPlanNoHook.status.badgeText, `พบ ${remotionNoHook.length} จุด`);

// Extending headline hook duration to 6000ms suppresses both 200% and 300% identically
const longerHook = normalizeHeadlineHook({ ...headlineHook, durationMs: 6_000 }, totalDurationMs)!;
const editorPlanLongerHook = planEditorStatCards({
  captions,
  enabled: true,
  subtitlesVisible: true,
  headlineHookEndMs: headlineHookEndMs(longerHook, totalDurationMs),
  accentColor: enabledCfg.accentColor,
});
const burnLongerHook = buildV2BurnConfig(
  "https://example.com/base.mp4",
  captions,
  totalDurationMs,
  enabledCfg,
  FPS,
  {},
  undefined,
  { avatar: true, subtitles: true },
  longerHook,
);
assert.deepEqual(
  editorPlanLongerHook.activeCards,
  planRemotionExportStatCards(burnLongerHook, FPS),
  "changing headline hook duration keeps preview and export in exact parity",
);

// Toggle OFF keeps detectedCards/count live for toggle feedback while clearing activeCards & export flag
const disabledCfg: V2SubConfig = { ...enabledCfg, statCards: false };
const editorPlanToggleOff = planEditorStatCards({
  captions,
  enabled: false,
  subtitlesVisible: true,
  headlineHookEndMs: suppressionEndMs,
  accentColor: disabledCfg.accentColor,
});
const burnToggleOff = buildV2BurnConfig(
  "https://example.com/base.mp4",
  captions,
  totalDurationMs,
  disabledCfg,
  FPS,
  {},
  undefined,
  { avatar: true, subtitles: true },
  headlineHook,
);
assert.equal(editorPlanToggleOff.activeCards.length, 0, "preview renders no stat cards when toggle is off");
assert.equal(planRemotionExportStatCards(burnToggleOff, FPS).length, 0, "export renders no stat cards when toggle is off");
assert.equal(editorPlanToggleOff.detectedCards.length, 3, "live match count still reports 3 qualifying cards while toggle is off");
assert.equal(editorPlanToggleOff.status.badgeText, "พบ 3 จุด");

// Subtitle layer hidden suppresses stat cards in BOTH preview and export
const editorPlanSubtitlesHidden = planEditorStatCards({
  captions,
  enabled: true,
  subtitlesVisible: false,
  headlineHookEndMs: suppressionEndMs,
  accentColor: enabledCfg.accentColor,
});
const burnSubtitlesHidden = buildV2BurnConfig(
  "https://example.com/base.mp4",
  captions,
  totalDurationMs,
  enabledCfg,
  FPS,
  {},
  undefined,
  { avatar: true, subtitles: false },
  headlineHook,
);
assert.equal(editorPlanSubtitlesHidden.activeCards.length, 0, "preview suppresses stat cards when subtitles layer is hidden");
assert.equal(burnSubtitlesHidden.keywordPopups.length, 0, "burn omits popups when subtitles layer is hidden");
assert.equal(planRemotionExportStatCards(burnSubtitlesHidden, FPS).length, 0, "export produces 0 stat cards when subtitles layer is hidden");

// ── 2. Zero-match vs multi-match live count formatting & non-expansion guard ────────────────
const spelledOutThaiCaptions: V2Caption[] = [
  { startMs: 0, endMs: 2_500, text: "ยอดขายเติบโตสามเท่าในเจ็ดวัน", tag: "hook" },
  { startMs: 3_000, endMs: 5_500, text: "ประหยัดเวลาทำงานได้หลายชั่วโมงเลยครับ", tag: "body" },
  { startMs: 6_000, endMs: 8_500, text: "มี 3 เรื่องที่อยากแชร์ให้ทุกคนรู้", tag: "cta" }, // bare single digit ignored
];
const zeroMatchPlan = planEditorStatCards({
  captions: spelledOutThaiCaptions,
  enabled: true,
  subtitlesVisible: true,
  headlineHookEndMs: 0,
  accentColor: enabledCfg.accentColor,
});
assert.equal(zeroMatchPlan.detectedCards.length, 0, "spelled-out Thai words and bare single digits must not trigger stat cards");
assert.equal(zeroMatchPlan.activeCards.length, 0);
assert.deepEqual(zeroMatchPlan.status, {
  count: 0,
  hasMatches: false,
  badgeText: "ไม่พบตัวเลขในซับ",
  helperText: STAT_CARD_ZERO_MATCH_HINT,
});
assert.match(zeroMatchPlan.status.helperText ?? "", /300%/, "zero-match hint includes percentage example");
assert.match(zeroMatchPlan.status.helperText ?? "", /5 เท่า/, "zero-match hint includes multiplier example");
assert.match(zeroMatchPlan.status.helperText ?? "", /10,000 บาท/, "zero-match hint includes currency example");

const singleMatchStatus = formatStatCardToggleStatus(editorPlan.activeCards.slice(0, 1));
assert.deepEqual(singleMatchStatus, {
  count: 1,
  hasMatches: true,
  badgeText: "พบ 1 จุด",
  helperText: null,
});

const multiMatchStatus = formatStatCardToggleStatus(editorPlan.activeCards);
assert.deepEqual(multiMatchStatus, {
  count: 3,
  hasMatches: true,
  badgeText: "พบ 3 จุด",
  helperText: null,
});

// Live caption text edit flips zero-match -> 1 match immediately
const editedCaptions = spelledOutThaiCaptions.map((cap, idx) =>
  idx === 1 ? { ...cap, text: "ยอดขายโตขึ้น 300% ภายในเดือนเดียว" } : cap,
);
const afterEditPlan = planEditorStatCards({
  captions: editedCaptions,
  enabled: true,
  subtitlesVisible: true,
  headlineHookEndMs: 0,
  accentColor: enabledCfg.accentColor,
});
assert.equal(afterEditPlan.activeCards.length, 1);
assert.equal(afterEditPlan.status.badgeText, "พบ 1 จุด");
assert.equal(afterEditPlan.status.helperText, null);

// ── 3. Playback timing, paused visibility, and SSR preview markup parity ────────────────────
const firstCard = editorPlan.activeCards[0]!;
assert.equal(STAT_CARD_DEFAULT_TOP_PERCENT, 50);
const sourceText = captions[1]!.text;
assert.equal(overlayCaptionTop(sourceText, 78, firstCard.startMs, editorPlan.activeCards), null);
assert.equal(overlayCaptionTop(sourceText, 78, firstCard.endMs, editorPlan.activeCards), 78);
assert.equal(overlayCaptionTop(sourceText, 50, firstCard.startMs, []), 50);
assert.equal(overlayCaptionTop("คำพูดอื่น", 50, firstCard.startMs, editorPlan.activeCards), 78);
assert.equal(overlayCaptionTop("คำพูดอื่น", 14, firstCard.startMs, editorPlan.activeCards), 14);
const longText = "ยอดขายเพิ่มขึ้น 300% เมื่อเทียบกับช่วงเวลาเดียวกันของปีก่อน";
const abbreviated = planStatCardsForCaptions([{ text: longText, startMs: 0, endMs: 2500 }], { enabled: true });
assert.equal(abbreviated[0]?.labelText, "ยอดขายเพิ่มขึ้น");
assert.equal(overlayCaptionTop(longText, 78, 500, abbreviated), 78, "do not lose omitted words");
assert.equal(findActiveStatCard(editorPlan.activeCards, firstCard.startMs - 1), null);
assert.equal(findActiveStatCard(editorPlan.activeCards, firstCard.startMs)?.id, firstCard.id);
assert.equal(findActiveStatCard(editorPlan.activeCards, firstCard.endMs - 1)?.id, firstCard.id);
assert.equal(findActiveStatCard(editorPlan.activeCards, firstCard.endMs), null);

// Playing uses exact elapsedMs; paused right after caption-click seek (+10ms) clamps to steady state
assert.equal(statCardPreviewElapsedMs(10, 2_500, true), 10, "playing keeps exact entrance ramp");
const pausedElapsed = statCardPreviewElapsedMs(10, 2_500, false);
const pausedMotion = statCardMotionAt(pausedElapsed, 2_500);
assert.equal(pausedMotion.opacity, 1, "paused preview renders stat card at full opacity");
assert.ok(Math.abs(pausedMotion.scale - 1) < 1e-4, "paused preview renders stat card at full scale");

const nullVideoRef = { current: null };
const activePreviewHtml = renderToStaticMarkup(
  React.createElement(StatCardPreview, {
    cards: editorPlan.activeCards,
    videoRef: nullVideoRef,
    timeMs: firstCard.startMs + 10,
    playing: false,
    fontFamily: enabledCfg.fontFamily,
  }),
);
const expectedBadgeHtml = renderToStaticMarkup(
  React.createElement(StatCardBadge, {
    card: firstCard,
    frameScale: 0.3,
    motion: pausedMotion,
    fontFamily: enabledCfg.fontFamily,
  }),
);
assert.ok(activePreviewHtml.includes('data-stat-card-preview="true"'), "active preview mounts overlay container");
assert.ok(activePreviewHtml.includes("pointer-events-none"), "preview overlay is non-blocking (pointer-events-none)");
assert.ok(activePreviewHtml.includes(`top:${STAT_CARD_DEFAULT_TOP_PERCENT}%`), "preview matches Remotion topPercent");
assert.ok(activePreviewHtml.includes(expectedBadgeHtml), "preview renders the exact shared StatCardBadge markup");
assert.ok(expectedBadgeHtml.includes("flex-direction:column"));
assert.ok(expectedBadgeHtml.includes(firstCard.valueText) && firstCard.labelText.split(" ").every(word => expectedBadgeHtml.includes(word)));
assert.ok(expectedBadgeHtml.includes(firstCard.accentColor!));

const inactivePreviewHtml = renderToStaticMarkup(
  React.createElement(StatCardPreview, {
    cards: editorPlan.activeCards,
    videoRef: nullVideoRef,
    timeMs: 500, // inside opening headlineHook window, before firstCard.startMs
    playing: false,
    fontFamily: enabledCfg.fontFamily,
  }),
);
assert.ok(!inactivePreviewHtml.includes('data-stat-card-preview="true"'), "no stat card renders outside active windows");
assert.ok(inactivePreviewHtml.includes('class="hidden"'), "inactive preview keeps hidden anchor for ResizeObserver");

const emptyBadgeHtml = renderToStaticMarkup(
  React.createElement(StatCardToggleBadge, { status: zeroMatchPlan.status, enabled: true }),
);
const emptyHintHtml = renderToStaticMarkup(
  React.createElement(StatCardToggleHint, {
    status: zeroMatchPlan.status,
    enabled: true,
    subtitlesVisible: true,
  }),
);
assert.ok(emptyBadgeHtml.includes("ไม่พบตัวเลขในซับ") && emptyBadgeHtml.includes('data-stat-cards-count="0"'));
assert.ok(emptyHintHtml.includes('data-stat-cards-hint="empty"') && emptyHintHtml.includes("300%"));

const matchBadgeHtml = renderToStaticMarkup(
  React.createElement(StatCardToggleBadge, { status: multiMatchStatus, enabled: true }),
);
const hiddenLayerHintHtml = renderToStaticMarkup(
  React.createElement(StatCardToggleHint, {
    status: multiMatchStatus,
    enabled: true,
    subtitlesVisible: false,
  }),
);
assert.ok(matchBadgeHtml.includes("พบ 3 จุด") && matchBadgeHtml.includes('data-stat-cards-count="3"'));
assert.ok(hiddenLayerHintHtml.includes('data-stat-cards-hint="subtitles-hidden"'));

// ── Which number gets a card, what stands next to it, and where ─────────────────────────────
{
  const plan = (texts: string[], opts: object = {}) => planCards(texts.map((text, i) => ({ text, startMs: i * 1500, endMs: (i + 1) * 1500 })),
    { enabled: true, look: 2, totalDurationMs: texts.length * 1500, ...opts });
  const read = (texts: string[], opts: object = {}) => plan(texts, opts).map(card => [card.valueText, card.labelText]);
  const first = { look: undefined };

  // A joining word alone says nothing about the amount: it takes the phrase before it, or there is no card.
  assert.deepEqual(read(["ใน 12 เดือน"]), []);
  assert.deepEqual(read(["ภายใน 7 วัน"]), []);
  assert.deepEqual(read(["ปิดให้จบ", "ใน 12 เดือน"]), [["12เดือน", "ปิดให้จบใน"]]);
  assert.deepEqual(read(["ปีนี้เก็บได้ 18,250 บาท เอาไป", "เที่ยวกับแม่"]), [["18,250บาท", "ปีนี้เก็บได้"]]);
  assert.deepEqual(read(["ปิดให้จบ", "ใน 12 เดือน"], first), [["12เดือน", "ใน"]], "an older clip keeps its card");
  assert.deepEqual(read(["ปีนี้เก็บได้ 18,250 บาท เอาไป"], first), [["18,250บาท", "ปีนี้เก็บได้ เอาไป"]], "an older clip keeps its label");

  // Both halves of the phrase on the card are hidden as captions; another phrase is not.
  const [whole] = plan(["ปิดให้จบ", "ใน 12 เดือน"]);
  assert.equal(overlayCaptionTop("ใน 12 เดือน", 78, whole.startMs + 10, [whole]), null);
  assert.equal(overlayCaptionTop("ปิดให้จบ", 78, whole.startMs + 10, [whole]), null);
  assert.notEqual(overlayCaptionTop("ไปเที่ยวกัน", 78, whole.startMs + 10, [whole]), null);

  // What the sum comes to goes first.
  const sum = ["ค่ากาแฟวันละ 65 บาท", "ค่าขนมวันละ 40 บาท", "ค่ารถวันละ 90 บาท", "รวมเดือนละ 5,850 บาท"];
  assert.deepEqual(read(sum, { maxCards: 1 }), [["5,850บาท", "รวมเดือนละ"]]);
  assert.deepEqual(read(sum, { maxCards: 1, ...first }), [["65บาท", "ค่ากาแฟวันละ"]]);

  // A list or a comparison is shown whole or not at all.
  const at = (texts: [string, number][], opts: object = {}) => { let ms = 0; return planCards(texts.map(([text, long]) => ({ text, startMs: ms, endMs: ms += long })), { enabled: true, look: 2, totalDurationMs: 30_000, ...opts }).map(card => [card.valueText, card.labelText]); };
  const steps: [string, number][] = [["แช่น้ำ 20 นาที", 1500], ["พักไว้ 10 นาที", 1500], ["นึ่งต่อ 45 นาที", 1500], ["เสิร์ฟได้เลย", 1500]];
  assert.deepEqual(at(steps).map(([value]) => value), ["20นาที", "10นาที", "45นาที"]);
  assert.deepEqual(at(steps.map(([text, long], i) => [text, i === 1 ? 800 : long])), [], "one of three is too short to read");
  assert.deepEqual(at([["เลือกแบบไหนดี", 3000], ["ตู้เล็กกินไฟ", 900], ["เดือนละ 300 บาท", 1500], ["ตู้ใหญ่กินไฟ", 900], ["เดือนละ 700 บาท", 1500]]),
    [["300บาท", "ตู้เล็กกินไฟเดือนละ"], ["700บาท", "ตู้ใหญ่กินไฟเดือนละ"]], "each says what it is about");

  assert.deepEqual(at([["ลองทำแบบนี้", 1200], ["ยกแขน 8 วินาที", 1500], ["ค้างไว้ 8 วินาที", 1500], ["ปล่อยลง 12 วินาที", 1500]], { headlineHookEndMs: 1500 }), [], "the headline leaves no room for the first of three");
  assert.deepEqual(at([["จ่ายค่าเทอม 9,000 บาท", 1600], ["ซื้อหนังสือ 2,000 บาท", 1600], ["ที่เหลือ 4,000 บาท", 1600]]).map(([value]) => value), ["9,000บาท", "2,000บาท", "4,000บาท"], "the rest is one more part");
  assert.deepEqual(at([["จ่ายค่าเทอม 9,000 บาท", 1600], ["ซื้อหนังสือ 2,000 บาท", 1600], ["เดือนนี้เหลือ 4,000 บาท", 1600]], { maxCards: 1 }).map(([value]) => value), ["4,000บาท"], "what is left is the result");

  // Next to the new amount the old one is no news.
  const price: [string, number][] = [["วันนี้มะนาวลูกละ 4 บาท", 2000], ["จากเมื่อวาน 7 บาท", 2000], ["รีบซื้อนะ", 3000]];
  assert.deepEqual(at(price), [["4บาท", "วันนี้มะนาวลูกละ"]]);
  assert.deepEqual(at(price.slice(1)).map(([value]) => value), ["7บาท"], "alone it is all there is");

  // A card that would only flash is left out, and so is one that lost its "not".
  assert.deepEqual(at([["พนักงานรวม 80 คน", 1000], ["ทุกคนมาครบ", 6000]]), []);
  assert.deepEqual(at([["ห้าม", 500], ["ผ่อนนาน 60 เดือน", 1500], ["เด็ดขาด", 5000]]), []);

  // A low title leaves the upper frame to the person in it, and so does the card.
  const placed = (opts: object) => plan(["ปีนี้เก็บได้ 18,250 บาท"], opts).map(card => card.topPercent);
  assert.deepEqual([placed({ titleTopPercent: 67 }), placed({ titleTopPercent: 17 }), placed({ titleTopPercent: 48 })], [[67], [undefined], [undefined]]);
  // The closing word of the sentence is not left behind as a caption.
  const [polite] = plan(["ตอบกลับใน 24 ชั่วโมงค่ะ"]);
  assert.equal(overlayCaptionTop("ตอบกลับใน 24 ชั่วโมงค่ะ", 78, polite.startMs + 10, [polite]), null);

  // Over a drawing the card stands below it, or is left out.
  const over = (drawnTo?: number, opts: object = {}) => plan(["ปีนี้เก็บได้ 18,250 บาท"], { motionCards: [{ startMs: 0, endMs: 1500, drawnTo }], ...opts }).map(card => card.topPercent);
  assert.deepEqual(over(), [undefined]);
  assert.deepEqual(over(53), [67]);
  assert.deepEqual(over(100), []);
  assert.deepEqual(over(100, first), [undefined]);
}

// ── An amount, its unit and its own words stay together ──────────────────────────────────────
{
  const units = (text: string) => motionQuantities(text).map(found => found[0].trim());
  assert.deepEqual(units("ติดโซลาร์ 5 กิโลวัตต์ คืนทุนใน 5 ปี"), ["5 กิโลวัตต์", "5 ปี"]);
  assert.deepEqual(units("วิ่ง 12 กิโลเมตรต่อชั่วโมง ดื่มน้ำ 300 มิลลิลิตร"), ["12 กิโลเมตรต่อชั่วโมง", "300 มิลลิลิตร"]);
  assert.deepEqual(units("ลดเหลือ 590 วันนี้เท่านั้น"), [], "a price and a day");
  assert.deepEqual(units("สร้างมากว่า 2,000 ปี แพงกว่า 500 บาท"), ["กว่า 2,000 ปี", "500 บาท"]);
  assert.deepEqual(units("It reads 1 million tokens at once"), ["1 million tokens"]);

  const cards = (texts: string[], opts: object = {}) => planCards(texts.map((text, i) => ({ text, startMs: i * 1800, endMs: (i + 1) * 1800 })), { enabled: true, look: 2, totalDurationMs: texts.length * 1800, ...opts })
    .map(card => { const { above, lead, tail, below } = statLabelLines(card); return [above, lead, card.valueText, tail, below].filter(Boolean).join("|"); });
  assert.deepEqual(cards(["ลดเหลือ 590 วันนี้เท่านั้น"]), ["ลดเหลือ|590|วันนี้เท่านั้น"]);
  assert.deepEqual(cards(["แคลเซียม 1,200 มิลลิกรัม"]), ["แคลเซียม|1,200มิลลิกรัม"]);
  assert.deepEqual(cards(["เด็กไทย 40% นอนไม่พอ"]), ["เด็กไทย|40%|นอนไม่พอ"]);
  assert.deepEqual(cards(["เด็กไทย 40%", "นอนไม่พอ", "เพราะอะไร"]), [], "half a statement is no card");
  assert.deepEqual(cards(["เซ็ตคู่ 159 จาก 198 บาท"]), ["เซ็ตคู่|159|จาก 198 บาท"], "the new price is the news");
  assert.deepEqual(cards(["แต่ดอกเบี้ย 16% ต่อปี"]), ["ดอกเบี้ย|16%|ต่อปี"]);
  assert.deepEqual(cards(["คุณยายเจ้าเก่าแท้ๆ", "ชามละ 60 บาท"]), ["ชามละ|60บาท"], "the price is not that of the cook");
  assert.deepEqual(cards(["ก๋วยเตี๋ยวเรือคุณยาย", "เจ้าเก่าแท้ๆชามละ 60 บาท"]), [], "nor read twice");
  assert.deepEqual(cards(["ใช้เต็มที่จ่าย", "เดือนละ $20", "หรือประมาณ 650 บาท"]).filter(card => /650/.test(card)), [], "the same amount once more is no sum");
  assert.deepEqual(cards(["ครีมกันแดดหลอดใหญ่", "มีของแล้ววันนี้", "จากปกติ 650 บาท", "ทักมาได้เลย"]), [], "an old price is no news");
  assert.deepEqual(cards(["ฝากทุกเดือน", "ครบ 15 ปี", "จะมีประมาณ 1.2 ล้านบาท"]).at(-1), "ครบ 15 ปี|จะมีประมาณ|1.2ล้านบาท");
  assert.deepEqual(planCards([{ text: "เซ็ตคู่ 159 จาก 198 บาท", startMs: 0, endMs: 1800 }], { enabled: true }).map(card => card.valueText), ["198บาท"], "an older clip keeps its card");

  const many = Array.from({ length: 400 }, (_, i) => `ชิ้นที่ ${i} ราคา ${i + 100} บาท`).join(" "), from = performance.now();
  cards([many]);
  assert.ok(performance.now() - from < 700, "many amounts in one caption stay quick");
}

// ── Which amount of a motion card is the large one, and what is drawn under it ───────────────
{
  const scene = (text: string) => {
    const copy = motionInsertCopy("hyperframe.kinetic-stat", text, { crowded: true });
    return copy && readNumberScene("hyperframe.kinetic-stat", { copySource: "script", ...copy } as MotionSceneProps);
  };
  const seen = (text: string) => { const found = scene(text); return found?.kind === "value" ? [found.value, found.note, found.trend ?? found.art, !!found.share] : [found?.kind]; };
  assert.deepEqual(seen("พอให้คนหนึ่งคน ดื่มได้ 9 เดือน"), ["9 เดือน", "", "tiles", false]);
  assert.deepEqual(seen("เหลือ 299 จาก 900 บาท"), ["299", "จาก 900 บาท", "coins", false], "a price is no share of the old one");
  assert.deepEqual(seen("เก็บได้ 300 จาก 1,000 บาท"), ["300 จาก 1,000 บาท", "", "coins", true]);
  assert.deepEqual(seen("มูลค่า 3,990 บาท เหลือเพียง 1,490 บาท")[0], "1,490 บาท");
  assert.deepEqual(seen("ลูกค้าโตขึ้น 40% แบบไม่ต้องลดราคา")[2], "up", "how it was done denies nothing");
  assert.deepEqual(seen("ค่าน้ำลดเดือนละ 300 บาท ที่เหลือคือกำไร")[2], "coins", "nothing falls over what is gained");
  assert.deepEqual(seen("ค่าน้ำลดเดือนละ 300 บาท")[2], "down");
  assert.equal(motionInsertCopy("hyperframe.kinetic-stat", "ไขมันลด 2.5 กิโล ชีพจรลดจาก 80 เหลือ 70 ครั้งต่อนาที"), null, "two facts are two cards");
  assert.equal(seen("ไขมันลด 2.5 กิโล ชีพจรลดจาก 80 เหลือ 70 ครั้งต่อนาที")[0], "2.5 กิโล");
  const rates = scene("ร้านเล็กโดน 5% ร้านใหญ่โดน 12%");
  assert.deepEqual(rates?.kind === "versus" && [rates.left.reason, rates.right.name, rates.right.reason], ["5%", "ร้านใหญ่โดน", "12%"], "two rates of a kind stand side by side");
  assert.equal(resultStart(rates!, [0, 900, 2000], 5000), 2000);
  assert.equal(seen("กำไรเพิ่ม 20% ต้นทุนลด 10%")[0], "20%");
  const slimmer = motionInsertCopy("bento.glass-metrics", "ความดันลดจาก 150 เหลือ 120 มิลลิเมตร น้ำหนักลด 4 กิโล", { crowded: true });
  assert.deepEqual([slimmer?.badgeText, slimmer?.items], ["120 มิลลิเมตร", ["น้ำหนักลด 4 กิโล"]], "a change ends at its own amount");
  assert.equal(layoutFor("bento.pricing-verdict", "มูลค่า 4,500 บาท เหลือเพียง 2,200 บาท ประหยัดน้ำ 30%"), "bento.glass-metrics", "the new price is not lost beside other facts");
  assert.equal(layoutFor("bento.pricing-verdict", "จากราคา 850 บาท ลดเหลือ 620 บาท"), "bento.pricing-verdict");
  assert.equal(motionInsertCopy("hyperframe.kinetic-stat", "พี่ว่าควรพักก่อนนะ แต่น้องอยากไปต่อเลย งั้นคนละครึ่งทางดีไหมคะพี่ เดินต่อ 30%", { crowded: true })?.badgeText, undefined, "three other sentences are no label");
}

// ── 4. Desktop/mobile wiring and Remotion boundary hygiene ──────────────────────────────────
const root = process.cwd();
const read = (relPath: string) => readFileSync(path.join(root, relPath), "utf8");

const hookSource = read("src/app/(dashboard)/video-editor/_v2/usePostPhaseEditor.ts");
const desktopSource = read("src/app/(dashboard)/video-editor/_v2/PostPhase.tsx");
const mobileSource = read("src/app/(dashboard)/video-editor/_v2/PostPhaseMobile.tsx");
const previewSource = read("src/app/(dashboard)/video-editor/_v2/StatCardPreview.tsx");
const viewSource = read("src/remotion/StatCardView.tsx");
const overlaySource = read("src/remotion/StatCardOverlay.tsx");

assert.match(hookSource, /planEditorStatCards\(/, "usePostPhaseEditor plans stat cards via shared planner");
assert.match(hookSource, /subtitlesVisible:\s*effectiveLayerVisibility\.subtitles/, "editor stat card plan respects layerVisibility.subtitles");
assert.match(hookSource, /headlineHookEndMs:\s*headlineEndMs/, "editor stat card plan waits for the end of the headline");
assert.match(hookSource, /plannedStatCards:\s*statCardsPlan\.activeCards/, "usePostPhaseEditor exposes plannedStatCards");
assert.match(hookSource, /statCardsStatus:\s*statCardsPlan\.status/, "usePostPhaseEditor exposes statCardsStatus");

for (const [label, source] of [
  ["PostPhase.tsx", desktopSource],
  ["PostPhaseMobile.tsx", mobileSource],
] as const) {
  assert.match(source, /<StatCardPreview[\s\S]*?cards=\{ed\.plannedStatCards\}/, `${label} mounts StatCardPreview with plannedStatCards`);
  assert.match(source, /<StatCardPreview[\s\S]*?videoRef=\{ed\.videoRef\}/, `${label} syncs StatCardPreview with videoRef`);
  assert.match(source, /<StatCardPreview[\s\S]*?timeMs=\{ed\.timeMs\}/, `${label} syncs StatCardPreview with timeMs`);
  assert.match(source, /<StatCardToggleBadge[\s\S]*?status=\{ed\.statCardsStatus\}/, `${label} renders live match-count badge beside Stat Cards toggle`);
  assert.match(source, /<StatCardToggleHint[\s\S]*?status=\{ed\.statCardsStatus\}/, `${label} renders zero-match / hidden-layer guidance under Stat Cards toggle`);
}

assert.doesNotMatch(viewSource, /from ["']remotion["']/, "StatCardView stays free of Remotion imports for browser bundle safety");
assert.doesNotMatch(previewSource, /from ["']remotion["']/, "StatCardPreview never imports Remotion directly");
assert.match(previewSource, /pointer-events-none/, "StatCardPreview keeps pointer-events-none");
assert.match(overlaySource, /from ["']\.\/StatCardView["']/, "Remotion StatCardOverlay delegates badge/motion to shared StatCardView");
assert.match(overlaySource, /findActiveStatCard\(/, "Remotion StatCardOverlay uses shared findActiveStatCard matcher");

console.log("verify-stat-cards-preview: all checks passed");
