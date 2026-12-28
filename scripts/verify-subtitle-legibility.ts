import assert from "node:assert/strict";
import { createCanvas } from "@napi-rs/canvas";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Internals } from "remotion";
import { V2CaptionOverlay } from "../src/app/(dashboard)/video-editor/_v2/V2CaptionOverlay";
import { buildV2BurnConfig, DEFAULT_V2_SUB } from "../src/app/(dashboard)/video-editor/_v2/subtitle-style";
import {
  MOTION_TEMPLATE_IDS, motionTemplateEntry, planMotionSceneForWindow, type MotionTemplateConfig, type MotionTemplateId,
} from "../src/lib/motion-broll-catalog";
import { captionTrackField, motionVisibleCopy, overlayMotionCards } from "../src/lib/motion-visible-copy";
import { previewCaptions } from "../src/lib/overlay-caption-placement";
import { shownPieces } from "../src/lib/shown-text";
import { paintMotionBrollCanvas } from "../src/remotion/MotionBrollScene";
import { SubtitleOverlayComposition } from "../src/remotion/SubtitleOverlayComposition";
import { getSubtitleMotion, subtitleMotionStyle } from "../src/lib/subtitle-motion";
import {
  computeBurnRenderPlan, computeOverlayFrameSchedule, evalSubtitleTransformAt, isSyntheticSubtitleEffect,
} from "../src/lib/render/burn-overlay-compositor";
import { renderSubtitle } from "../src/remotion/renderSubtitle";
import type { SubtitleStylePreset, SubtitleTextEffect } from "../src/remotion/types";

const text = "จุดเริ่มต้นที่ต่างกัน";
const effects = ["pop", "bounce", "quick", "slide", "fade", "flip", "highlight", "karaoke", "typewriter", "glow-pulse"] as const;
for (const textEffect of effects) {
  for (const fps of [24, 30, 60]) {
    const durationInFrames = 2 * fps;
    const dims = { fps, durationInFrames, width: 1080, height: 1920 };
    const keywordPopups = [{
      start: 0, end: durationInFrames, text, tag: "body" as const, size: 80, color: "#fff", isHighlight: false,
    }];
    const cfg = { videoUrl: "test.mp4", look: 2 as const, subtitleTextEffect: textEffect, keywordPopups, durationInFrames };
    const schedule = computeOverlayFrameSchedule(cfg, dims);
    const plan = computeBurnRenderPlan(cfg, dims);
    const synthetic = isSyntheticSubtitleEffect(textEffect);
    assert.equal(plan.stats.syntheticCardCount, synthetic ? 1 : 0);
    if (synthetic) assert.equal(plan.uniqueChromiumFrames.length, 1);

    for (let localFrame = 0; localFrame < durationInFrames; localFrame++) {
      const params = { textEffect, localFrame, captionDurFrames: durationInFrames, fps };
      const motion = getSubtitleMotion(params);
      const preview = subtitleMotionStyle(params, 0.25);
      assert.equal(preview.opacity, motion.opacity);
      assert.ok(motion.opacity > 0 && motion.opacity <= 1 && motion.scale >= 0.8 && motion.scale <= 1.06);
      assert.equal(getSubtitleMotion({ ...params, contiguousPrev: true, contiguousNext: true }).opacity, 1);
      assert.deepEqual(getSubtitleMotion({ ...params, localFrame: schedule.leaderFrames[localFrame] }), motion,
        `${textEffect} at ${fps}fps reuses only identical frames`);
      if (isSyntheticSubtitleEffect(textEffect)) {
        const tf = evalSubtitleTransformAt({ ...params, textEffect, look: 2 });
        assert.deepEqual(tf, { scale: motion.scale, translateY: motion.translateY, opacity: motion.opacity });
        assert.equal(preview.transform, `translateY(${tf.translateY / 4}px) scale(${tf.scale})`);
        const action = plan.actions[localFrame];
        if (action.kind === "synthetic_anim") {
          assert.ok(Math.abs(action.scale - tf.scale) <= 0.0001 && Math.abs(action.translateY - tf.translateY) <= 0.026);
          assert.ok(Math.abs(action.opacity - tf.opacity) <= 0.00051);
        } else {
          assert.equal(action.kind, "synthetic_resting");
          assert.ok(Math.abs(tf.scale - 1) < 0.002 && Math.abs(tf.translateY) < 0.15 && tf.opacity >= 0.999);
        }
      }
    }
    for (const captionDurFrames of [1, 2, 4, 8, 12]) {
      const mid = getSubtitleMotion({ textEffect, fps, localFrame: Math.floor(captionDurFrames / 2), captionDurFrames });
      assert.deepEqual(mid, { scale: 1, translateY: 0, opacity: 1, rotateX: 0 });
    }
  }
}

// A soft fade is still soft, and its words can be read by the third frame.
const fadeAt = (localFrame: number) => getSubtitleMotion({ textEffect: "fade", localFrame, captionDurFrames: 60, fps: 30 }).opacity;
assert.ok(fadeAt(0) < 0.45 && fadeAt(1) < 0.75 && fadeAt(2) >= 0.8 && fadeAt(5) > 0.99);
assert.deepEqual([57, 58, 59].map(fadeAt), [0.75, 0.5, 0.25], "the way out is unchanged");

function markup(preset: SubtitleStylePreset, textEffect: SubtitleTextEffect = "pop", frame = 0, size = 80) {
  return renderToStaticMarkup(renderSubtitle(text, "#FFFFFF", size, false, preset, "Kanit", 900, frame, 60,
    textEffect, "#FFE500", { look: 2, lineBudgetSize: 80 }));
}
for (const preset of ["glow", "neon-blue", "neon-green", "neon-red", "pastel", "bold-shadow", "retro", "beast", "hormozi"] as const) {
  const full = markup(preset);
  assert.match(full, /text-stroke:[0-9.]+em #[0-9a-f]+;paint-order:stroke fill/);
  assert.match(full, /font-weight:600/);
  assert.equal(full.replace("80px", "20px"), markup(preset, "pop", 0, 20));
}
for (const effect of ["highlight", "karaoke", "typewriter", "glow-pulse"] as const) {
  assert.match(markup("box-white", effect), /background:#FFFFFF/);
  assert.match(markup("karaoke-box", effect), /background:rgba/);
}
const tour = renderToStaticMarkup(renderSubtitle("เดินชมย่านเก่า", "#111827", 62, false, "box-white", "Kanit", 900, 10, 60, "quick", "#075985", { look: 2 }));
assert.match(tour, /background:#FFFFFF/);
assert.match(tour, /border-radius:1em/);
assert.match(tour, /color:#111827/);
assert.match(tour, /font-family:Kanit/);
assert.match(markup("box-white", "highlight"), /border-radius:0.19em/, "keep existing white explanation cards");
assert.match(markup("box-rounded", "quick"), /border-radius:0.34em/, "keep other quick-cut styles");
for (const frame of [0, 30, 59]) {
  const highlighted = markup("stroke", "highlight", frame);
  assert.match(highlighted, /data-active-word="true"/);
  assert.doesNotMatch(highlighted, /padding|font-weight:700/);
}
assert.equal(markup("stroke", "typewriter", 45), markup("stroke", "typewriter", -1));
console.log("PASS subtitle edges, Thai marks, word emphasis, motion and frame reuse at 24/30/60 fps");

// ── The words that are lit say the same as the caption ──
{
  const drawn = (line: string, accent = "#FFE500", preset: SubtitleStylePreset = "stroke", size = 80) => renderToStaticMarkup(renderSubtitle(
    line, "#FFFFFF", size, false, preset, "Kanit", 900, 10, 60, "pop", accent, { look: 2, highlightKeywords: true, lineBudgetSize: size }));
  const lit = (line: string) => drawn(line).replace(/<span[^>]*data-keyword-highlight="true"[^>]*>(.*?)<\/span>/gu, "[$1]").replace(/<[^>]+>|[\u2060\u200b]/gu, "");
  for (const [line, expected] of [
    ["ไม่ควรเกิน 1,000 มก. ต่อวัน", "[ไม่ควรเกิน 1,000 มก. ต่อวัน]"], // the amount alone would read as the dose
    ["ไม่เคยหยุดสักวัน", "[ไม่เคยหยุด]สักวัน"],
    ["แถมสบู่ฟรี 1 ก้อน", "แถมสบู่[ฟรี] 1 ก้อน"],
    ["ดื่มกาแฟแก้วเดียว", "ดื่ม[กาแฟ]แก้วเดียว"],
    ["ปั๊มน้ำทำงานทั้งคืน", "[ปั๊มน้ำ]ทำงานทั้งคืน"],
    ["ดูพระอาทิตย์ตก", "ดู[พระอาทิตย์ตก]"],
    ["handles 2 million tokens", "handles [2 million] tokens"],
  ]) assert.equal(lit(line), expected);

  // A dark accent is made light enough to read on a dark picture (4.5 to 1), a light one stays as chosen.
  const colour = (accent: string, preset: SubtitleStylePreset = "stroke") => /data-keyword-highlight="true"[^>]*?(?:^|[;"])color:(#[0-9a-f]{6})/iu.exec(drawn("ราคา 590 บาท", accent, preset))?.[1] ?? "";
  const light = (hex: string) => [1, 3, 5].map(at => parseInt(hex.slice(at, at + 2), 16) / 255)
    .map(part => part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4).reduce((sum, part, i) => sum + part * [0.2126, 0.7152, 0.0722][i], 0);
  // The ground is the dark wash of the style, or a dark picture where the style has none.
  for (const [preset, ground] of [["stroke", 0.022], ["plain", 0.05], ["outline-only", 0.05]] as const) for (const accent of ["#B91C1C", "#7F1D1D", "#1E3A8A"])
    assert.ok((light(colour(accent, preset)) + 0.05) / (ground + 0.05) >= 4.5, `${preset}: ${accent} became ${colour(accent, preset)}`);
  assert.equal(colour("#FFE500").toUpperCase(), "#FFE500");

  // A plate that cannot hold the line follows two lines of it, broken where a phrase ends.
  const plate = (preset: SubtitleStylePreset) => drawn("เลิกรูดของที่ไม่จำเป็นสักสามเดือน", "#FFE500", preset, 72).replace(/<[^>]+>|[\u2060\u200b]/gu, "").split("\n");
  assert.equal(plate("box").length, 2);
  assert.equal(plate("stroke").length, 1);
  assert.ok(plate("box").every(line => !/(?:ที่|ซึ่ง|จะ)$/u.test(line)), plate("box").join(" / "));
}
console.log("PASS lit words, dark accents and plates");

// The preview starts and ends a caption on the frame the file does.
for (const fps of [24, 30, 60]) for (const ms of [2050, 1016, 3983, 4350]) {
  const list = [{ text: "ลองดูนะ", startMs: 0, endMs: ms, tag: "body" as const }, { text: "ง่ายมาก", startMs: ms, endMs: 6000, tag: "body" as const }];
  const file = buildV2BurnConfig("base.mp4", list, 6000, { ...DEFAULT_V2_SUB, effect: "none", look: 2 }, fps).keywordPopups;
  const card = { startMs: 7000, endMs: 8000, texts: [{ text: "จบแล้ว", fromMs: 7000, toMs: 8000 }] };
  const web = previewCaptions(list, { fps, topPercent: 78, look: 2, motionCards: [card] });
  assert.deepEqual(web.map(({ visibleStart, dur }) => [visibleStart, visibleStart + dur]), file.map(({ start, end }) => [start, end]), `${ms} ms at ${fps} fps`);
}
console.log("PASS caption frames of the preview and the file");

// ── A caption stays away while the picture already shows all of its words ──
for (const [caption, texts, covered] of [
  ["จัดไฟ เช็กเสียง", ["เตรียมถ่ายคลิป", "จัดไฟ", "เช็กเสียง"], true],
  ["จัดไฟ เช็กเสียง แล้ว กดอัด", ["จัดไฟ", "เช็กเสียง", "กดอัด"], true],
  ["ลด 50 เปอร์เซ็นต์", ["ลด 50% ทุกแก้ว"], true],
  ["จริงๆ แล้ว ดีมาก!!!", ["จริง ๆ แล้วดีมาก"], true],
  ["ราคา 1500 บาท", ["ราคา 1,500 บาท"], true],
  ["ใช้ AI ช่วยเขียน", ["ใช้ ai ช่วยเขียนแคปชัน"], true],
  // A number, a denial, a condition or a name is never lost.
  ["ราคา 500 บาท", ["ราคา 1,500 บาท"], false],
  ["1.5 ลิตร", ["15 ลิตร"], false],
  ["ไม่ กดอัด", ["กดอัด"], false],
  ["ถ้า ฝนตก", ["ฝนตก"], false],
  ["ใช้ iPhone 15 Pro", ["iPhone 15"], false],
  ["เช็กเสียง จัดไฟ", ["จัดไฟ", "เช็กเสียง"], false],
  ["แมว", ["แมวน้ำตัวใหญ่"], false],
] as const) assert.equal(Boolean(shownPieces(caption, texts)), covered, `${caption} on ${texts.join(" | ")}`);

const speech = [
  "เวลาไปไหน ทำไมยังไม่เสร็จ", "เตรียมกระเป๋า พับเสื้อ ใส่สายชาร์จ เช็กพาสปอร์ต", "ร้านกาแฟเปิดใหม่ ลด 50% ทุกแก้วถึงสิ้นเดือน",
  "เดิมตัดต่อ 3 ชั่วโมง ตอนนี้เหลือ 10 นาที", "อย่าเพิ่งซื้อกล้องใหม่ ถ้ายังไม่ได้ลองจัดไฟให้หน้าสว่างก่อน",
  "ลูกค้าถามว่ามีไซซ์ M ไหม ตอบว่ามีค่ะ ส่งพรุ่งนี้", "AI ช่วยเขียนแคปชันได้ แต่คุณต้องตรวจเองเสมอ", "รอยเท้า",
  "วันนี้เราจะมาดูวิธีเก็บเงินแบบคนไม่มีเวลา เริ่มจากแยกบัญชี แล้วตั้งโอนอัตโนมัติทุกวันที่หนึ่ง",
];
const squeeze = (value: string) => value.replace(/[\s\u200b\u2060]+/gu, "").toLowerCase();
const card = (templateId: MotionTemplateId, spokenText: string, picked = false): MotionTemplateConfig => ({
  ...planMotionSceneForWindow({
    themeId: motionTemplateEntry(templateId).themeId, templateId, spokenText, captionText: spokenText, windowIndex: 0, totalWindows: 2,
  }),
  ...(picked ? { catalogSample: { title: "ตัวอย่าง" } } : {}),
});

// What the helper promises has to be on the drawn card, for every template.
let promised = 0;
MOTION_TEMPLATE_IDS.forEach((templateId, n) => {
  for (const picked of [false, true]) for (let i = 0; i < 4; i++) {
    const config = card(templateId, speech[(n + i * 2 + (picked ? 1 : 0)) % speech.length], picked);
    const texts = motionVisibleCopy(config, 5000);
    promised += texts.length;
    for (const at of [800, 2000, 3600, 4900]) {
      const live = texts.filter(line => at >= line.fromMs && at < line.toMs);
      if (!live.length) continue;
      const canvas = createCanvas(270, 480), context = canvas.getContext("2d");
      let drawn = "";
      context.fillText = value => { if (context.globalAlpha > .5) drawn += squeeze(value); };
      paintMotionBrollCanvas(canvas as unknown as HTMLCanvasElement, config, at / 5000, { look: 2 });
      for (const line of live) for (const word of line.text.replace(/^\d+[.)]\s*/u, "").split(/\s+|(?<=\d)(?=[^\d.,])|(?<=[^\d.,])(?=\d)/u)) {
        assert.ok(drawn.includes(squeeze(word)), `${templateId}${picked ? " picked" : ""} at ${at} ms: "${word}" is not on the card (${drawn})`);
      }
    }
  }
});
assert.ok(promised > 200, `the cards promise only ${promised} texts`);

// The first line is there from the moment it is promised, on short cards and on long ones, picked or directed.
for (const templateId of MOTION_TEMPLATE_IDS) for (const durationMs of [3000, 9000]) for (const kind of ["plain", "picked", "directed"]) {
  const plain = card(templateId, speech[7], kind === "picked");
  const config = kind === "directed" ? { ...plain, brandCi: { ...plain.brandCi, direction: "product" as const } } : plain;
  const first = motionVisibleCopy(config, durationMs)[0];
  if (!first) continue;
  const canvas = createCanvas(270, 480), context = canvas.getContext("2d");
  let drawn = "";
  context.fillText = value => { if (context.globalAlpha > .5) drawn += squeeze(value); };
  paintMotionBrollCanvas(canvas as unknown as HTMLCanvasElement, config, first.fromMs / durationMs, { look: 2, durationMs });
  assert.ok(drawn.includes(squeeze(first.text)), `${templateId} ${kind}: "${first.text}" is not drawn at ${first.fromMs} of ${durationMs} ms`);
}

// A caption the card does not say stands clear of the card's own text, with as many lines as each template takes.
{
  const full = [speech[1], speech[3], "1. น้ำดื่ม 2. ไฟฉาย 3. ถ่านสำรอง 4. เสื้อกันฝน", "ก่อนโอนเช็กสามอย่าง ชื่อบัญชีตรงไหม ยอดเงินถูกไหม ร้านมีรีวิวไหม", "ของมาถึงแล้ว กล่องสวยมาก สีตรงปก ใส่แล้วผอม สั่งเพิ่มอีกตัว"];
  let looked = 0;
  for (const templateId of MOTION_TEMPLATE_IDS) for (const spokenText of full) for (const timed of [false, true]) for (const titled of [false, true]) {
    const plain = card(templateId, spokenText, true), durationMs = 6000;
    const lines = [plain.props.title, ...plain.props.items ?? []].filter(Boolean).length;
    const config = timed && lines > 1 && plain.props.copySource === "script"
      ? { ...plain, props: { ...plain.props, revealAtMs: Array.from({ length: lines }, (_, i) => Math.round(i * 5000 / lines)) } } : plain;
    const motionCards = overlayMotionCards({ bgVideos: [{ start: 0, end: 6, src: `motion:${templateId}`, motionTemplate: config }], durationInFrames: 180 }, titled ? { titleEndMs: 1000 } : {});
    if (motionCards[0]?.captionTop === undefined) continue;
    const top = previewCaptions([{ text: "คำที่การ์ดไม่มี", startMs: 1200, endMs: 6000 }], { fps: 30, motionCards, topPercent: 78, look: 2 })[0].topPercent;
    for (const at of timed ? [.5, .97] : [.97]) {
      const canvas = createCanvas(270, 480), context = canvas.getContext("2d");
      context.fillText = (value, _x, y) => {
        const { width, actualBoundingBoxAscent: up, actualBoundingBoxDescent: down } = context.measureText(value), { d, f } = context.getTransform();
        if (context.globalAlpha < .5 || !value.trim() || !width) return;
        assert.ok(y * d + f + down * d < top * 4.8 - 11 || y * d + f - up * d > top * 4.8 + 11, `${templateId}: a caption at ${top}% lies on "${value}" (${spokenText}${timed ? ", timed" : ""}${titled ? ", under a title" : ""})`);
      };
      paintMotionBrollCanvas(canvas as unknown as HTMLCanvasElement, config, at, { look: 2, durationMs, ...(titled ? { suppressTopHeader: true, titleUntilMs: 1000 } : {}) });
      looked++;
    }
  }
  assert.ok(looked > 100, `only ${looked} cards with a place for a caption`);
}

// Spoken times of a card: a caption goes when the card shows its words, never before.
{
  const config = card("cue.step-checklist", "เตรียมกระเป๋า พับเสื้อ ใส่สายชาร์จ", true);
  const timed = { ...config, props: { ...config.props, revealAtMs: [0, 1500, 4000] } };
  assert.deepEqual(motionVisibleCopy(timed, 6000).map(line => line.fromMs), [300, 1500, 4000]);
  const cards = [{ startMs: 0, endMs: 6000, texts: motionVisibleCopy(timed, 6000) }];
  const windows = (captions: { text: string; startMs: number; endMs: number }[]) =>
    previewCaptions(captions, { fps: 30, motionCards: cards, topPercent: 78, look: 2 }).map(({ dur, startMs, endMs }) => dur ? [Math.round(startMs), Math.round(endMs)] : null);
  assert.deepEqual(windows([
    { text: "เตรียมกระเป๋า", startMs: 0, endMs: 1500 }, { text: "พับเสื้อ", startMs: 1500, endMs: 2600 },
    { text: "ใส่สายชาร์จ", startMs: 2600, endMs: 6000 }, { text: "ไปได้เลย", startMs: 6000, endMs: 7000 },
  ]), [null, null, [2600, 4000], [6000, 7000]], "the words the card shows late keep their caption until then, once");
  assert.equal(windows([{ text: "ใส่สายชาร์จแบบเร็ว", startMs: 4200, endMs: 6000 }])[0]?.[0], 4200);
}

// No spoken word without a readable text: a caption comes back when the picture lets go of its words.
{
  type Said = { text: string; startMs: number; endMs: number };
  const drawn = (captions: Said[], surfaces: Partial<Parameters<typeof previewCaptions>[1]>) =>
    previewCaptions(captions, { fps: 30, topPercent: 78, look: 2, ...surfaces }).map(({ dur, startMs, endMs }) => dur ? [Math.round(startMs), Math.round(endMs)] : null);
  const onCard = (text: string, fromMs: number, toMs: number) => ({ motionCards: [{ startMs: fromMs, endMs: toMs, texts: [{ text, fromMs, toMs }] }] });
  const line = "เล่าปัญหาให้เห็นภาพ";
  for (const [startMs, endMs, cardTo, expected] of [
    [3000, 4100, 3400, [3400, 4100]], // the presenter comes back over the card
    [3000, 4100, 3900, null], // gone for a blink
    [3000, 4100, 3700, [3500, 4100]], // the rest is too short to read, so it starts earlier
    [3000, 3500, 3200, [3000, 3500]], // most of a short one is said without the card
    [3000, 3500, 3300, null],
  ] as const) assert.deepEqual(drawn([{ text: line, startMs, endMs }], onCard(line, 2000, cardTo)), [expected], `card until ${cardTo}, caption ${startMs}-${endMs}`);
  // A card that brings the words a moment after the voice speaks for the caption; a later one lets it come first.
  for (const [cardFrom, expected] of [[3300, null], [3450, null], [3580, null], [3700, [3000, 3700]]] as const) assert.deepEqual(drawn([{ text: line, startMs: 3000, endMs: 4300 }], onCard(line, cardFrom, 6000)), [expected], `card from ${cardFrom}`);
  // Two short gaps are not one long gap, up to half a second together.
  assert.deepEqual(drawn([{ text: line, startMs: 3000, endMs: 5000 }], onCard(line, 3250, 4800)), [null]);
  assert.deepEqual(drawn([{ text: line, startMs: 3000, endMs: 5000 }], onCard(line, 3300, 4700)), [[3000, 5000]]);
  // A joining word the card leaves out is said too.
  for (const [cardFrom, expected] of [[3700, [3000, 3700]], [3250, null]] as const) assert.deepEqual(previewCaptions([{ text: "แล้วกลับมาซื้อซ้ำ", startMs: 3000, endMs: 5000 }], {
    fps: 30, topPercent: 78, look: 2, ...onCard("กลับมาซื้อซ้ำ", cardFrom, 6000),
    words: [{ word: "แล้ว", startMs: 3000, endMs: 3500 }, { word: "กลับมา", startMs: 3500, endMs: 4200 }, { word: "ซื้อซ้ำ", startMs: 4200, endMs: 5000 }],
  }).map(({ dur, startMs, endMs }) => dur ? [Math.round(startMs), Math.round(endMs)] : null), [expected], `joining word, card from ${cardFrom}`);
  const title = (headline: string) => ({ headlineHook: { enabled: true, headline, durationMs: 3000, preset: "viral", topPercent: 30 } as unknown as NonNullable<Parameters<typeof previewCaptions>[1]["headlineHook"]> });
  assert.deepEqual(drawn([{ text: "วันนี้มารีวิว", startMs: 1500, endMs: 2900 }, { text: "ครีมกันแดดตัวนี้", startMs: 2900, endMs: 4400 }], title("ครีมกันแดดตัวนี้ดีจริงไหม")),
    [[1500, 2900], [2900, 4400]], "a title that is about to leave does not speak for a caption");
  assert.deepEqual(drawn([{ text: "ครีมกันแดดตัวนี้ดีจริงไหม", startMs: 0, endMs: 2800 }], title("ครีมกันแดดตัวนี้ดีจริงไหม")), [null]);
  // The next card can carry the same words on.
  assert.deepEqual(drawn([{ text: line, startMs: 3000, endMs: 5000 }], { motionCards: [2000, 4000].map(fromMs => ({ startMs: fromMs, endMs: fromMs + 2000, texts: [{ text: line, fromMs, toMs: fromMs + 2000 }] })) }), [null]);

  // A corrected caption is not what an old card says.
  for (const [corrected, printed, stays] of [
    ["กินก่อนนอน", "ไม่กินก่อนนอน", true], ["ร้อยบาท", "สี่ร้อยบาท", true], ["ฟรี", "ไม่ฟรี", true], ["ร้านเปิดวันจันทร์", "ร้านเปิดวันจันทร์และอังคาร", true],
    ["เช็กแบต จ่ายเงิน", "เช็กแบต", true], ["20%", "-20%", true], ["safe", "not safe", true], ["ราคา 1500 บาท", "ราคา 1,500 บาท", false], ["ลด 50 เปอร์เซ็นต์", "ลด 50%", false],
  ] as const) assert.equal(drawn([{ text: "เริ่มเลย", startMs: 0, endMs: 1000 }, { text: corrected, startMs: 1000, endMs: 2600 }, { text: "จบแล้ว", startMs: 2600, endMs: 4000 }], onCard(printed, 900, 4000))[1] !== null, stays, `${corrected} on ${printed}`);
  // A line cut by speech is still the same line.
  assert.deepEqual(drawn([{ text: "ไม่", startMs: 1000, endMs: 1700 }, { text: "กินก่อนนอน", startMs: 1700, endMs: 3000 }], onCard("ไม่กินก่อนนอน", 900, 4000)), [null, null]);

  // List numbers stand on every caption of the list or on none.
  const list = ["งดน้ำหวาน", "งดของทอด", "งดมื้อดึก"].map((text, i) => ({ text, startMs: i * 1500, endMs: (i + 1) * 1500 }));
  const numbers = (surfaces: Partial<Parameters<typeof previewCaptions>[1]>) => previewCaptions(list, { fps: 30, topPercent: 78, look: 2, pointNumbers: new Map([[0, 1], [1, 2], [2, 3]]), ...surfaces })
    .map(({ popup }) => popup.pointNumber ?? 0);
  assert.deepEqual(numbers({}), [1, 2, 3]);
  assert.deepEqual(numbers(onCard("งดของทอด", 1400, 4500)), [0, 0, 0], "a list never shows only some of its numbers");
}

// Under a headline a number card holds its words back, so the captions stay until it shows them.
{
  const words = { title: "สมมติว่าเรา ออมวันละ", badgeText: "20 บาท", items: ["ครบสิบวัน", "ก็มีเงิน 200 บาท"], revealAtMs: [0, 1500, 4000, 6000] };
  const base = card("hyperframe.kinetic-stat", "สมมติว่าเรา ออมวันละ 20 บาท ครบสิบวัน ก็มีเงิน 200 บาท");
  const config: MotionTemplateConfig = { templateId: base.templateId, themeId: base.themeId, brandCi: base.brandCi, props: { copySource: "script", ...words } };
  const from = (options: Parameters<typeof motionVisibleCopy>[2]) => motionVisibleCopy(config, 8000, options).map(line => line.fromMs);
  assert.deepEqual(motionVisibleCopy(config, 8000).map(line => line.text), ["สมมติว่าเรา", "ออมวันละ 20 บาท", "ครบสิบวัน", "ก็มีเงิน 200 บาท"]);
  assert.ok(from({})[0] === 300 && from({})[1] < 3000);
  const held = from({ suppressTopHeader: true, titleUntilMs: 3000 });
  assert.deepEqual(held, [4000, 6000], "lines said under the headline stay with the captions");
  const cards = (texts: ReturnType<typeof motionVisibleCopy>) => [{ startMs: 0, endMs: 8000, texts }];
  const left = previewCaptions([{ text: "ออมวันละ 20 บาท", startMs: 3300, endMs: 4000 }, { text: "ครบสิบวัน", startMs: 4000, endMs: 5000 }],
    { fps: 30, topPercent: 78, look: 2, motionCards: cards(motionVisibleCopy(config, 8000, { suppressTopHeader: true, titleUntilMs: 3000 })) });
  assert.deepEqual(left.map(caption => caption.dur > 0), [true, false], "only the line that the card shows leaves the captions");
}

// A card leaves its own copy out when the captions carry it, so exactly one of them speaks.
{
  const brandCi = { direction: "product" as const, followFootage: true };
  const shot = (text: string) => ({ start: 0, end: 4, src: "motion:cue.step-checklist", motionTemplate: { ...card("cue.step-checklist", text), brandCi: { ...card("cue.step-checklist", text).brandCi, ...brandCi } } });
  for (const text of ["ขาตั้งแบบพับได้ เหมาะกับการพกพา", "ล้างแก้วก่อนชง น้ำร้อน 90 องศา", "ส่ง Reels ทุกวัน คนดูเพิ่มเอง"]) {
    const captions = text.split(" ").map((_, i, words) => i % 2 ? null : words.slice(i, i + 2).join(" ")).filter((value): value is string => !!value)
      .map((value, i, all) => ({ text: value, startMs: i * 4000 / all.length, endMs: (i + 1) * 4000 / all.length }));
    const base = { bgVideos: [shot(text)], durationInFrames: 120 };
    assert.deepEqual(overlayMotionCards({ ...base, ...captionTrackField(base.bgVideos, captions) })[0].texts, [], text);
    const settled = previewCaptions(captions, { fps: 30, motionCards: overlayMotionCards({ ...base, ...captionTrackField(base.bgVideos, captions) }), topPercent: 78, look: 2 });
    assert.ok(settled.every(caption => caption.dur > 0), "the captions speak for this card");
  }
}

// A card that shows a whole sentence, a heading or the pages of a hook says so: its captions are not drawn as well.
{
  const story = (text: string, direction: "archive" | "illustrated" = "archive"): MotionTemplateConfig => {
    const plain = card("paper.chronicle-timeline", text);
    return { ...plain, brandCi: { ...plain.brandCi, direction, narrative: true, followFootage: true }, props: { title: text, subtitle: text, copySource: "script" } };
  };
  const says = (config: MotionTemplateConfig, options: Parameters<typeof motionVisibleCopy>[2] = {}) => motionVisibleCopy(config, 5000, options).map(line => line.text);
  const three = "ยายปิดประตู ไฟดับทั้งซอย แล้วมีคนเรียกชื่อ";
  assert.deepEqual(says(story(three)), [three], "three phrases stand on the card together");
  assert.deepEqual(says(story("เตรียมดินให้ร่วน หยอดเมล็ดลงหลุม กลบดินบาง", "illustrated")), [], "three steps are drawn one at a time");
  assert.deepEqual(says(story(three), { amountsInWords: false, look: undefined }), [], "a clip from before looks keeps its captions");

  const base = card("bento.glass-metrics", "ปลูกผักสลัดบนระเบียง รดน้ำทุกเช้า");
  const glass: MotionTemplateConfig = { ...base, props: { title: "ปลูกผักสลัดบนระเบียง", subtitle: "ปลูกผักสลัดบนระเบียง รดน้ำทุกเช้า", items: ["รดน้ำทุกเช้า"], copySource: "script", revealAtMs: [0, 2500] } as MotionTemplateConfig["props"] };
  assert.equal(motionVisibleCopy(glass, 5000)[0].fromMs, 0, "the heading stands from the first frame");
  assert.deepEqual(previewCaptions([{ text: "ปลูกผักสลัดบนระเบียง", startMs: 0, endMs: 2000 }], { fps: 30, topPercent: 78, look: 2, motionCards: [{ startMs: 0, endMs: 5000, texts: motionVisibleCopy(glass, 5000) }] }).map(({ dur }) => dur > 0), [false]);

  const hook = card("doodle.hook-character", "ใครเคยลืมกุญแจไว้ในรถ", true);
  const paged: MotionTemplateConfig = { ...hook, props: { title: "ใครเคยลืมกุญแจไว้ในรถ", copySource: "script" } };
  assert.ok(says(paged).length && says(paged).join("").replace(/\s/gu, "") === "ใครเคยลืมกุญแจไว้ในรถ", "the pages of a hook say its words once");
}

// The web preview, the Remotion overlay and the fast burn leave out the same captions at the same height.
{
  const picked = card("doodle.before-after-split", "เมื่อก่อนจดมือ ตอนนี้อัดเสียง", true);
  const base = { bgVideos: [{ start: 3, end: 8, src: "motion:doodle.before-after-split", motionTemplate: picked }], durationInFrames: 300 };
  const motionCards = overlayMotionCards(base);
  const captions = [
    { text: "เปลี่ยนวิธีจดงาน", startMs: 0, endMs: 1500, tag: "body" }, { text: "แล้วชีวิตง่ายขึ้น", startMs: 1500, endMs: 3000, tag: "body" },
    { text: "เมื่อก่อนจดมือ", startMs: 3000, endMs: 4500, tag: "body" }, { text: "คำที่การ์ดไม่มี", startMs: 4500, endMs: 6200, tag: "body" },
    { text: "ตอนนี้อัดเสียง", startMs: 6200, endMs: 8000, tag: "body" }, { text: "ลองดูนะ", startMs: 8000, endMs: 10_000, tag: "body" },
  ];
  const headlineHook = {
    enabled: true, headline: "เปลี่ยนวิธีจดงาน", subheadline: "", durationMs: 3000, preset: "viral", topPercent: 30,
  } as unknown as NonNullable<Parameters<typeof previewCaptions>[1]["headlineHook"]>;
  const internals = Internals as unknown as Record<string, { Provider: Parameters<typeof createElement>[0] }>;
  const composition = { id: "overlay", component: SubtitleOverlayComposition, width: 1080, height: 1920, fps: 30, durationInFrames: 300, defaultProps: {}, props: {} };
  const provide = (name: string, value: unknown, child: ReactElement) => createElement(internals[name].Provider, { value } as object, child);
  const inFile = (burn: ReturnType<typeof buildV2BurnConfig>, frame: number) => renderToStaticMarkup(createElement(internals.CanUseRemotionHooksProvider as unknown as Parameters<typeof createElement>[0], null,
    provide("CompositionManager", { compositions: [composition], folders: [], currentCompositionMetadata: composition, canvasContent: { type: "composition", compositionId: "overlay" } },
      provide("ResolveCompositionContext", { overlay: { type: "success", result: composition } },
        provide("TimelineContext", { frame: { overlay: frame }, playing: false, rootId: "root", playbackRate: 1, imperativePlaying: { current: false }, audioAndVideoTags: { current: [] } },
          createElement(SubtitleOverlayComposition, { ...burn, omitBaseVideo: true })))))).replace(/<style[\s\S]*?<\/style>/gu, "");
  const height = (html: string) => Number(/top:\s*([\d.]+)%/u.exec(html)?.[1]);
  for (const verticalPos of [78, 62]) {
    const cfg = { ...DEFAULT_V2_SUB, verticalPos, look: 2 as const };
    const burn = { ...buildV2BurnConfig("base.mp4", captions, 10_000, cfg, 30, {}, undefined, undefined, headlineHook), motionCards };
    const dims = { width: 1080, height: 1920, fps: 30, durationInFrames: 300 };
    const plan = computeBurnRenderPlan(burn, dims), schedule = computeOverlayFrameSchedule(burn, dims);
    const seen = captions.map((caption, index) => {
      const frame = Math.round((caption.startMs + caption.endMs) / 2 * .03);
      const remotion = inFile(burn, frame);
      const web = previewCaptions(captions, { fps: 30, headlineHook, motionCards, topPercent: verticalPos, look: 2 })[index];
      const inWeb = web.dur > 0, inBurn = schedule.leaderFrames[frame] !== -1 && plan.actions[frame].kind !== "transparent";
      const times = squeeze(remotion.replace(/<[^>]*>/gu, "")).split(squeeze(caption.text)).length - 1;
      const inRemotion = times > (frame < 90 && headlineHook.headline === caption.text ? 1 : 0);
      assert.equal(inRemotion, inWeb, `Remotion overlay and web preview differ: ${caption.text} at ${verticalPos}`);
      if (inRemotion) assert.equal(height(remotion.slice(remotion.lastIndexOf("top:", remotion.lastIndexOf("translateY(-50%)")))), web.topPercent);
      // While the title is up, every frame of the fast burn is drawn for the title.
      if (frame >= 90) assert.equal(inBurn, inWeb, `fast burn and web preview differ: ${caption.text} at ${verticalPos}`);
      return inWeb ? web.topPercent : null;
    });
    assert.deepEqual(seen, verticalPos === 78 ? [null, 78, null, 82, null, 78] : [null, 62, null, 62, null, 62],
      "a caption keeps a height the customer chose, and moves off the art otherwise");
  }
  // A long sentence of which a card says the middle: the rest stands below in its own time, in all three.
  {
    const sentence = "เมื่อก่อนจดมือทุกวัน ลืมงานบ่อยมาก แต่ตอนนี้อัดเสียงไว้ ชีวิตง่ายขึ้นเยอะเลย";
    const long = [{ text: sentence, startMs: 0, endMs: 8000, tag: "body" }, { text: "ลองดูนะ", startMs: 8000, endMs: 10_000, tag: "body" }];
    const said = [["เมื่อก่อนจดมือทุกวัน", 0, 2000], ["ลืมงานบ่อยมาก", 2000, 4000], ["แต่ตอนนี้อัดเสียงไว้", 4000, 6000], ["ชีวิตง่ายขึ้นเยอะเลย", 6000, 8000], ["ลองดูนะ", 8000, 10_000]] as const;
    const words = said.map(([word, startMs, endMs]) => ({ word, startMs, endMs }));
    const middle = [{ startMs: 1800, endMs: 6000, texts: said.slice(1, 3).map(([text, at]) => ({ text, fromMs: at + 200, toMs: 6000 })) }];
    const cfg = { ...DEFAULT_V2_SUB, effect: "karaoke" as const, look: 2 as const };
    const web = previewCaptions(long, { fps: 30, topPercent: 78, look: 2, motionCards: middle, words });
    assert.deepEqual(web.map(({ popup, startMs, endMs, dur }) => [popup.index, popup.text, dur ? [startMs, endMs] : null]), [
      [0, "เมื่อก่อนจดมือทุกวัน", [0, 2000]], [0, "ลืมงานบ่อยมาก แต่ตอนนี้อัดเสียงไว้", null], [0, "ชีวิตง่ายขึ้นเยอะเลย", [6000, 8000]], [1, "ลองดูนะ", [8000, 10_000]]]);
    assert.deepEqual(web.map(({ popup }) => popup.words?.map(({ word }) => word).join("")), [said[0][0], said[1][0] + said[2][0], said[3][0], said[4][0]], "each part follows its own words");
    const burn = { ...buildV2BurnConfig("base.mp4", long, 10_000, cfg, 30, {}, undefined, undefined, undefined, 0, undefined, words), motionCards: middle };
    assert.deepEqual(burn.keywordPopups.map(popup => squeeze(popup.text)), long.map(({ text }) => squeeze(text)), "the file keeps the whole sentence");
    const pop = { ...burn, subtitleTextEffect: "pop" as const }, dims = { width: 1080, height: 1920, fps: 30, durationInFrames: 300 }, plan = computeBurnRenderPlan(pop, dims);
    for (let frame = 6; frame < 294; frame += 12) {
      const here = web.find(({ visibleStart, dur }) => frame >= visibleStart && frame < visibleStart + dur)?.popup.text ?? "";
      assert.equal(squeeze(inFile(burn, frame).replace(/<[^>]*>/gu, "")), squeeze(here), `file and web preview at frame ${frame}`);
      const action = plan.actions[frame];
      const drawn = action.kind === "transparent" ? "" : "masterFrame" in action ? squeeze(inFile({ ...pop, fastBurnStaticCardFrames: plan.fastBurnStaticCardFrames }, action.masterFrame).replace(/<[^>]*>/gu, "")) : "?";
      assert.equal(drawn, squeeze(here), `fast burn and web preview at frame ${frame}`);
    }
    const parts = (text: string, texts: string[]) => previewCaptions([{ text, startMs: 0, endMs: 6000 }], { fps: 30, topPercent: 78, look: 2, motionCards: [{ startMs: 0, endMs: 6000, texts: texts.map(line => ({ text: line, fromMs: 0, toMs: 6000 })) }] })
      .map(({ popup, dur }) => dur ? popup.text : `(${popup.text})`).join(" | ");
    for (const [text, card, expected] of [
      ["ค่าไฟลดลง 45% แค่ปรับแอร์เป็น 26 องศา", ["ค่าไฟลดลง 45%"], "(ค่าไฟลดลง 45%) | แค่ปรับแอร์เป็น 26 องศา"],
      ["แค่ปรับแอร์เป็น 26 องศา ค่าไฟลดลงทันที", ["26 องศา"], "แค่ปรับแอร์เป็น 26 องศา ค่าไฟลดลงทันที"], // never between a number and its words
      ["Cook at home. Walk to work every day.", ["Cook at home"], "(Cook at home.) | Walk to work every day."],
      ["Cook at home and walk to work", ["Cook at home"], "Cook at home and walk to work"],
      ["วันนี้เราไม่ กินมื้อดึกก่อนนอน", ["กินมื้อดึกก่อนนอน"], "วันนี้เราไม่ กินมื้อดึกก่อนนอน"], // a corrected caption is not split from its denial
      ["เริ่มจากงดของหวานก่อน ดี", ["เริ่มจากงดของหวานก่อน"], "เริ่มจากงดของหวานก่อน ดี"], // too short to stand alone
    ] as const) assert.equal(parts(text, [...card]), expected);
  }
  // Whatever times the captions have, the web preview shows the same words as the file, one caption at a time.
  {
    const [a, b, c] = ["แค่ปรับแอร์เป็น", "26 องศา", "ค่าไฟก็ลดลงแล้ว"];
    for (const [name, times, clip] of [
      ["overlap", [[a, 0, 2000], [b, 1500, 3000], [c, 2900, 4500]]], ["one inside another", [[a, 0, 3000], [b, 800, 1500], [c, 3000, 4500]]],
      ["same time", [[a, 0, 1500], [b, 0, 1500], [c, 1500, 4500]]], ["very short", [[a, 0, 1500], ["ก็", 1500, 1600], ["ดี", 1600, 1700], [c, 1700, 4500]]],
      ["empty", [[a, 0, 1500], ["", 1500, 2500], ["  ", 2500, 3000], [c, 3000, 4500]]], ["wrong order", [[b, 1500, 3000], [a, 0, 1500], [c, 3000, 4500]]],
      ["after the end", [[a, 0, 1500], [b, 4500, 6000], [c, 6000, 7000]], 4000], ["letters", [["A", 0, 1500], ["ก", 1500, 2500], ["🔥", 2500, 4500]]],
    ] as [string, [string, number, number][], number?][]) for (const speed of [1, .8, 1.2]) {
      const list = times.map(([text, startMs, endMs]) => ({ text, startMs: Math.round(startMs / speed), endMs: Math.round(endMs / speed), tag: "body" as const }));
      const clipMs = Math.round((clip ?? 4500) / speed);
      const burn = buildV2BurnConfig("base.mp4", list, clipMs, { ...DEFAULT_V2_SUB, effect: "none", look: 2 }, 30);
      const web = previewCaptions(list, { fps: 30, topPercent: DEFAULT_V2_SUB.verticalPos, look: 2, clipMs });
      let apart = 0;
      for (let frame = 0; frame < burn.durationInFrames; frame++) {
        const ms = (frame + .5) / .03, here = web.find(({ dur, startMs, endMs }) => dur && ms >= startMs && ms < endMs)?.popup.text ?? "";
        apart = squeeze(inFile(burn, frame).replace(/<[^>]*>/gu, "")) === squeeze(here) ? 0 : apart + 1;
        assert.ok(apart < 2, `${name} at speed ${speed}: file and web preview differ at frame ${frame}`);
      }
    }
    // A card line that begins under the title: the file knows those words were said, as the web does.
    const list = [{ text: c, startMs: 0, endMs: 1500 }, { text: a, startMs: 1500, endMs: 3000 }, { text: b, startMs: 3000, endMs: 4500 }];
    const cards = [{ startMs: 3000, endMs: 4500, texts: [{ text: `${a} ${b}`, fromMs: 3000, toMs: 4500 }] }];
    const hook = { ...headlineHook, headline: "เปิดแอร์ยังไงให้ประหยัด", topPercent: 42, look: 2 as const } as typeof headlineHook;
    const burn = { ...buildV2BurnConfig("base.mp4", list, 4500, { ...DEFAULT_V2_SUB, verticalPos: 60, look: 2 }, 30, {}, undefined, undefined, hook), motionCards: cards };
    assert.ok(!squeeze(inFile(burn, 110)).includes(squeeze(b)), "the file does not repeat what the card says");
  }
  // What is wider than the frame breaks inside it, and a text for three lines gets no break in its middle.
  {
    const long = "วันนี้จะมาเล่าให้ฟังว่า การออมเงินเดือนละพัน ทำให้มีเงินเก็บก้อนแรก ภายในหนึ่งปี และไม่ต้องอดอะไรเลย";
    const painted = (look?: 2) => inFile(buildV2BurnConfig("base.mp4", [{ text: long, startMs: 0, endMs: 6000 }], 6000, { ...DEFAULT_V2_SUB, effect: "none", look }, 30), 60);
    assert.match(painted(2), /overflow-wrap:break-word;text-wrap:balance/u);
    assert.ok(!painted(2).includes("\n"));
    assert.doesNotMatch(painted(), /text-wrap/u, "a saved clip keeps its look");
  }
  // The editor's own layer, at the start of a clip that opens on the card.
  const opening = overlayMotionCards({ ...base, bgVideos: [{ ...base.bgVideos[0], start: 0, end: 5 }] });
  const layer = (text: string, verticalPos = 78) => renderToStaticMarkup(createElement(V2CaptionOverlay, {
    captions: [{ text, startMs: 0, endMs: 2000, tag: "body" as const }], overrides: {}, cfg: { ...DEFAULT_V2_SUB, verticalPos, look: 2 as const },
    videoRef: { current: null }, playing: false, onVerticalPos() {}, motionCards: opening,
  }));
  assert.match(layer("เมื่อก่อนจดมือ"), /^<div class="hidden">/u);
  assert.equal(height(layer("คำที่การ์ดไม่มี")), 82);
  assert.equal(height(layer("คำที่การ์ดไม่มี", 40)), 40);
  assert.deepEqual(captions.map(caption => caption.endMs), [1500, 3000, 4500, 6200, 8000, 10_000]);
}
console.log("PASS one voice on screen: captions, titles and motion cards in all three render paths");
