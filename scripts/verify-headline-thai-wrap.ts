// Regression suite for HERO-121: Headline hook Thai word-break protection.
//
// Ensures HeadlineHookView reuses subtitle Thai word-segmentation (Intl.Segmenter)
// and loanword/compound break protection for both headline and sub-line, replaces
// raw `overflowWrap: "anywhere"` with safe word-boundary wrapping (keep-all +
// normal, activating break-word only for extreme single unbreakable tokens wider
// than the container), and renders identically between Web Editor preview and
// Remotion burn.
//
// Run: npm run verify:headline-thai-wrap
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { build } from "esbuild";
import puppeteer, { type Browser } from "puppeteer";

import {
  HEADLINE_HOOK_PRESETS,
  TITLE_DIRECTIONS,
  applyHeadlineHookPatchWithFallback,
  createDefaultHeadlineHook,
  directTemplateTitle,
  normalizeHeadlineHook,
  type HeadlineHookConfig,
  type HeadlineHookPreset,
} from "../src/lib/headline-hook";
import { setDynamicLoanwords } from "../src/lib/thai-loanwords";
import { setDynamicCompounds } from "../src/lib/thai-compounds";
import { HeadlineHookView, headlineHookMotionAt } from "../src/remotion/HeadlineHookView";
import { previewCaptions } from "../src/lib/overlay-caption-placement";
import { positionOpeningTitle } from "../src/lib/title-placement";
import { titleLineEm, widestWordEm } from "../src/lib/title-width";
import {
  hasExtremeUnbreakableToken,
  protectSubtitleWordBreaks,
  segmentThaiDisplayWordBreaks,
} from "../src/remotion/renderSubtitle";

const WORD_JOINER = "\u2060";
const ZERO_WIDTH_SPACE = "\u200B";
const graphemeSegmenter = new Intl.Segmenter("th", { granularity: "grapheme" });

function check(ok: unknown, message: string): asserts ok {
  assert.ok(ok, message);
  console.log(`✓ ${message}`);
}

function stripInvisibleControls(value: string): string {
  return value.replace(/[\u2060\u200B]/gu, "").replace(/\u00A0/gu, " ");
}

function joinWithWordJoiner(term: string): string {
  return Array.from(graphemeSegmenter.segment(term), (part) => part.segment).join(WORD_JOINER);
}

function extractParagraphs(markup: string): Array<{ style: string; rawText: string }> {
  const matches = [...markup.matchAll(/<p style="([^"]*)">([\s\S]*?)<\/p>/gu)];
  return matches.map((match) => ({ style: match[1], rawText: match[2] }));
}

function makeHook(
  headline: string,
  opts: Partial<HeadlineHookConfig> = {},
): HeadlineHookConfig {
  const normalized = normalizeHeadlineHook(
    {
      enabled: true,
      headline,
      preset: opts.preset ?? "viral",
      durationMs: opts.durationMs ?? 5_000,
      topPercent: opts.topPercent ?? 20,
      look: 2,
      ...opts,
    },
    30_000,
  );
  assert.ok(normalized, `expected valid HeadlineHookConfig for ${JSON.stringify(headline)}`);
  return normalized;
}

{
  const hook = makeHook("คะแนน 5 ดาวเต็ม");
  const render = (config: HeadlineHookConfig) => renderToStaticMarkup(React.createElement(HeadlineHookView, { hook: config }));
  for (const artDirection of [undefined, "thai-history", "thai-ghost"] as const) {
    const markup = render({ ...hook, artDirection });
    assert.equal(markup.includes("data-viral-pill"), !artDirection);
    const lines = stripInvisibleControls(markup.replace(/<\/(?:p|span)>/gu, "\n").replace(/<[^>]*>/gu, ""));
    assert.ok(lines.includes("5 ดาว"), "a balanced title must not break a protected rating at its space");
  }
  const custom = { ...hook, headline: "ราคาใหม่", subheadline: "เริ่มวันนี้", fontSize: 82, subheadlineFontSize: 54 };
  const paragraphs = extractParagraphs(render(custom));
  assert.deepEqual(paragraphs.map(p => stripInvisibleControls(p.rawText)), [custom.headline, custom.subheadline]);
  assert.match(paragraphs[0].style, /font-size:82px/);
  assert.match(paragraphs[1].style, /font-size:54px/);
  // A caption stays away while any title, in any style, already shows all of its words.
  for (const title of [custom, { ...custom, artDirection: "thai-history" as const }, { ...custom, preset: "bold" as HeadlineHookConfig["preset"] }]) {
    const drawn = (text: string, startMs: number, endMs: number) => previewCaptions(
      [{ text, startMs, endMs }, { text: "ตอนจบ", startMs: 20_000, endMs: 22_000 }], { fps: 30, headlineHook: title, topPercent: 78, look: 2 }).some(({ popup, dur }) => popup.index === 0 && dur > 0);
    assert.ok(!drawn("ราคาใหม่ เริ่มวันนี้", 0, 1600));
    assert.ok(drawn("ราคาใหม่ เริ่มวันนี้เท่านั้น", 0, 1600), "a word the title leaves out keeps its caption");
    assert.ok(drawn("ราคาใหม่", title.durationMs, title.durationMs + 1600));
    const over = title.durationMs;
    assert.ok(!drawn("ราคาใหม่ เริ่มวันนี้", over - 2000, over + 300), "a rest nobody notices does not come back");
    assert.ok(drawn("ราคาใหม่ เริ่มวันนี้", over - 2000, over + 1200), "words said after the title has gone do");
    // A caption that opens with the last words of the title waits until the title is gone.
    const comesIn = (text: string, startMs: number, endMs: number) => previewCaptions(
      [{ text: "ประกาศจากร้าน", startMs: 0, endMs: startMs }, { text, startMs, endMs }], { fps: 30, headlineHook: title, topPercent: 78, look: 2 })
      .find(({ popup, dur }) => popup.index === 1 && dur > 0)?.visibleStart;
    assert.equal(comesIn("เริ่มวันนี้ ถึงสิ้นเดือน", over - 500, over + 1500), over * 30 / 1000);
    assert.equal(comesIn("ถึงสิ้นเดือน เริ่มวันนี้", over - 500, over + 1500), (over - 500) * 30 / 1000, "not when it opens with other words");
    assert.ok(comesIn("เริ่มวันนี้ ถึงสิ้นเดือน", over - 2500, over + 1500)! < over * 30 / 1000, "nor when it goes on well before the title leaves");
  }
  assert.ok(headlineHookMotionAt(120, 5000, hook).scale > 1);
  assert.deepEqual(headlineHookMotionAt(240, 5000, hook), headlineHookMotionAt(4700, 5000, hook));
  assert.equal(headlineHookMotionAt(5000, 5000, hook).opacity, 0);
  const portraits = [
    { start: 0, end: 2, faceBoxes: [{ x: 0.2, y: 0.02, width: 0.6, height: 0.24 }] },
    { start: 2, end: 4, faceBoxes: [{ x: 0.2, y: 0.22, width: 0.6, height: 0.28 }] },
  ];
  assert.ok(positionOpeningTitle(hook, portraits, null).topPercent >= 63);
  const manual = { ...hook, topPercent: 25 };
  assert.equal(positionOpeningTitle(manual, portraits, null), manual);
  const anchored = { ...hook, anchor: "top" as const, offsetPercent: hook.topPercent };
  assert.equal(positionOpeningTitle(anchored, portraits, null), anchored);
}

// A title that names one colour is written in it on light paper, and in the colour of the card otherwise.
{
  const ink = (headline: string, primaryColor = "#EF4444") => positionOpeningTitle(
    { ...makeHook(headline, { leadText: "", artDirection: "comic-story", durationMs: 2_000 }), look: 2 }, undefined, 78,
    [{ src: "motion://doodle.hook-character", start: 0, end: 4, brollEnabled: true, motionTemplate: { templateId: "doodle.hook-character", themeId: "doodle-explainer", archetypeId: "hook-character", props: { title: headline, backgroundVariant: "cream-dots" }, brandCi: { primaryColor, accentColor: "#FACC15", backgroundColor: "#FDF8EC", fontFamily: "Kanit", direction: "illustrated", followFootage: true } } }] as never,
  ).paperInk?.toLowerCase();
  const own = ink("ทำไมฝนถึงตก");
  assert.ok(own, "light paper has an ink");
  assert.equal(ink("ทำไมฟ้าถึงเป็นสีฟ้า"), "#1673c4");
  assert.equal(ink("ทำไมใบไม้ถึงเป็นสีเขียว"), "#1f7a3d");
  assert.equal(ink("เสื้อสีฟ้ากับสีแดงใส่อันไหนดี"), own, "two colours name none");
}

// ── 0. A title from the script: a small first line over one large line in the accent colour ──
{
  const from = (opts: Partial<HeadlineHookConfig>) => renderToStaticMarkup(React.createElement(HeadlineHookView, {
    hook: makeHook("ก่อนนอนคืนนี้ ปิดปลั๊กให้ครบ", { leadText: "ก่อนนอนคืนนี้", preset: "clean", durationMs: 3_000, ...opts }),
  }));
  const rows = (markup: string) => [...markup.matchAll(/<span style="([^"]*)">([^<]*)<\/span>/gu)]
    .map(([, style, text]) => ({ text: stripInvisibleControls(text), px: Number(/font-size:([\d.]+)px/u.exec(style)?.[1]), color: /(?:^|;)color:([^;]+)/u.exec(style)?.[1] }));
  for (const opts of [{}, { preset: "banner" }, { artDirection: "thai-history" }, { artDirection: "news-fast" }, { artDirection: "health-simple" }] as const) {
    const markup = from(opts);
    const [lead, ...key] = rows(markup);
    assert.equal([lead.text, ...key.map((row) => row.text)].join(" ").replace(/\s+/gu, ""), "ก่อนนอนคืนนี้ปิดปลั๊กให้ครบ", "every word, once");
    assert.ok(key.every((row) => row.px >= lead.px * 1.3), "the key words are clearly larger");
    assert.ok(key.every((row) => row.color === key[0].color) && key[0].color !== lead.color, "one part has the colour");
    assert.ok(!/radial-gradient|blur\(|data-title-shade/u.test(markup), "nothing dark is painted behind the words");
  }
  // Over footage the light goes down across the whole picture, from its nearest edge.
  const shadeOf = (opts: Partial<HeadlineHookConfig>) => /data-title-shade="true" style="([^"]*)"/u.exec(from({ shade: true, ...opts }))?.[1];
  for (const opts of [{ artDirection: "thai-history", topPercent: 17 }, { preset: "viral", topPercent: 17 }] as const) {
    assert.match(shadeOf(opts) ?? "", /left:-6\.9%;right:-6\.9%.*linear-gradient\(180deg/u);
  }
  assert.match(shadeOf({ preset: "viral", topPercent: 64, anchor: "bottom", offsetPercent: 36 }) ?? "", /linear-gradient\(0deg/u);
  for (const opts of [
    { artDirection: "comic-story", topPercent: 48 }, { preset: "clean", topPercent: 17 }, { preset: "banner", topPercent: 17 },
    { artDirection: "listicle-fast", topPercent: 17, paperInk: "#7A3E00" }, { artDirection: "thai-history", topPercent: 17, shade: undefined },
  ] as const) assert.equal(shadeOf(opts), undefined, "not in the middle of a face, not behind a plate, not on paper");
  // Letters without a box carry their own dark along, at any height, also words somebody typed.
  for (const artDirection of ["thai-ghost", "news-fast", "shop-review", "life-drama", "ai-tech-doc", "true-crime"] as const) {
    for (const topPercent of [17, 45, 67]) {
      const darkest = (opts: Partial<HeadlineHookConfig>) => [...from({ artDirection, topPercent, ...opts }).matchAll(/text-shadow:([^;"]*)/gu)]
        .map(([, shadow]) => (shadow.match(/rgba\(5, 8, 15, (?:1|0\.[89]\d*)\)/gu) ?? []).length);
      for (const opts of [{ shade: true }, { leadText: undefined }] as const) {
        assert.ok(darkest(opts).every((layers) => layers >= 5), `${artDirection} at ${topPercent}: dark enough for a white wall`);
      }
    }
    assert.ok(!/radial-gradient/u.test(from({ artDirection, leadText: undefined })), "no dark oval beside the words");
  }
  // The shade is still full at the last line, however many lines there are.
  for (const headline of ["ร้านเงียบไปไหม", "เที่ยงคืนพอดี เทียนเล่มนั้นดับเอง", "ลดค่าไฟเดือนละ 500 บาท ทำตามสามข้อนี้ได้เลย"]) {
    const hook = makeHook(headline, { artDirection: "listicle-fast", leadText: "", shade: true, durationMs: 3_000, topPercent: 18 });
    const markup = renderToStaticMarkup(React.createElement(HeadlineHookView, { hook }));
    const [, height, full] = /data-title-shade="true" style="[^"]*height:([\d.]+)px;[^"]*?0\.500\) ([\d.]+)%/u.exec(markup)!.map(Number);
    const words = rows(markup).reduce((sum, row) => sum + row.px * 1.3, 0);
    assert.ok(height * full / 100 >= 0.18 * 1920 + words / 2 - rows(markup).at(-1)!.px * 0.25, `${headline}: dark behind the last line`);
    assert.ok(height < 1920 * 0.55, `${headline}: and gone above the eyes of a presenter`);
  }
  const tinted = from({ artDirection: "finance-clear", accent: "#FACC15" });
  assert.deepEqual(rows(tinted).slice(1).map((row) => row.color), rows(tinted).slice(1).map(() => "#FACC15"));
  assert.ok(!/125, 211, 252/u.test(from({ preset: "question-pill", accent: "#F59E0B" })), "the edge of the plate goes with the letters");
  // It comes and goes without a jump: nothing of it is left to cut off in its last frame.
  for (const opts of [{ preset: "viral" }, { preset: "clean" }, { artDirection: "thai-ghost" }, { artDirection: "news-fast" }] as const) {
    const hook = makeHook("ก่อนนอนคืนนี้", { durationMs: 3_000, ...opts });
    const frames = Array.from({ length: 90 }, (_, i) => headlineHookMotionAt(i * 1000 / 30, 3_000, hook));
    assert.ok(frames.at(-1)!.opacity < 0.01 && frames.at(-1)!.shade! < 0.01, "gone in its last frame");
    const jumps = frames.slice(1).map((frame, i) => Math.abs(frame.shade! - frames[i].shade!));
    assert.ok(Math.max(...jumps) <= 0.3, `the dark never jumps (${Math.max(...jumps)})`);
    assert.deepEqual(headlineHookMotionAt(2_779, 3_000, hook), headlineHookMotionAt(1_500, 3_000, hook), "and rests in between");
  }
  const former = headlineHookMotionAt(2_900, 3_000, makeHook("ก่อนนอนคืนนี้", { look: undefined, durationMs: 3_000 }));
  assert.deepEqual(former, { opacity: 1 - (120 / 220) ** 4, translateY: -8 * (120 / 220) ** 4, scale: 1 }, "a saved title moves as it did");
  const paper = from({ artDirection: "listicle-fast", paperInk: "#7A3E00" });
  assert.deepEqual(rows(paper).map((row) => row.color), ["#1C1917", ...rows(paper).slice(1).map(() => "#7A3E00")]);
  assert.ok(!/text-stroke/u.test(paper), "dark ink on paper needs no outline");
  assert.ok(!from({ leadText: undefined }).includes("data-title-tiers"), "a title without the new field keeps its old layout");
}

// ── 0a. Without `look` the title keeps its saved drawing; the badge never cuts a phrase in two ──
{
  const view = (hook: HeadlineHookConfig) => renderToStaticMarkup(React.createElement(HeadlineHookView, { hook }));
  const lines = (markup: string) => extractParagraphs(markup).map(({ rawText }) => stripInvisibleControls(rawText.replace(/<[^>]*>/gu, "")));
  for (const preset of ["viral", "stat-burst"] as const) {
    const old = view(makeHook("ขายดีขึ้น 300% ใน 7 วัน", { preset, look: undefined }));
    assert.ok(!/data-viral-pill|data-title-tiers|data-title-shade/u.test(old), `${preset}: nothing of the later design`);
  }
  assert.notEqual(view(makeHook("เปิดร้านวันแรก", { look: undefined })), view(makeHook("เปิดร้านวันแรก")));
  for (const title of ["ออมเงินไม่ได้", "ลดค่าไฟยังไง", "กินดึกอ้วนไหม", "แมวไม่กินข้าว", "ปวดหลังทำไงดี", "ตื่นสายทุกวัน", "ขายของออนไลน์", "นอนไม่หลับ"]) {
    const markup = view(makeHook(title));
    assert.ok(markup.includes("data-viral-pill"), title);
    assert.deepEqual(lines(markup), [title], `${title}: one phrase, one line`);
  }
  assert.deepEqual(lines(view(makeHook("ปิดร้านเร็ว ลูกค้าหาย"))), ["ปิดร้านเร็ว", "ลูกค้าหาย"], "two phrases are two tiers");
}

// ── 0b. A badge leads: a short line under it is narrower and smaller, a long one fills the width ──
{
  const drawn = (opts: Partial<HeadlineHookConfig> & { headline: string }) => {
    const hook = makeHook(opts.headline, { preset: "viral", durationMs: 3_000, ...opts });
    const markup = renderToStaticMarkup(React.createElement(HeadlineHookView, { hook }));
    const [pill, line] = extractParagraphs(markup).map(({ style, rawText }) => {
      const px = Number(/font-size:([\d.]+)px/u.exec(style)?.[1]);
      return { px, wide: px * titleLineEm(stripInvisibleControls(rawText), "Kanit") };
    });
    const [top, sides] = (/data-viral-pill="true" style="[^"]*?padding:([\d.]+)(?:px)? ([\d.]+)px/u.exec(markup) ?? []).slice(1).map(Number);
    return { line, top, badge: pill.wide + 2 * (sides + 8) };
  };
  for (const [leadText, key] of [
    ["เห็นแล้ว", "ลืมตอบไหม"], ["รอทั้งคืน", "คุยกับใครอยู่?"], ["เปิดร้าน", "กาแฟวันแรก"], ["เลิกกันแล้ว", "ยังตามอยู่"],
    ["อย่าเพิ่งซื้อ", "iPhone 17"], ["กินข้าวเย็นดึก", "อ้วนจริงไหม"],
  ]) {
    const { line, badge } = drawn({ headline: `${leadText} ${key}`, leadText });
    // Widths are those of the bold weight; the line is set lighter, about a tenth narrower.
    assert.ok(line.wide * 0.9 <= badge * 0.81, `${key}: narrower than its badge`);
    assert.ok(line.px >= 84 && line.px <= 122, `${key}: readable, and never as large as a short badge`);
  }
  const long = drawn({ headline: "รู้ไหม ทำไมแมวชอบนอนกล่อง", leadText: "รู้ไหม" });
  assert.ok(Math.abs(long.line.wide - 864) < 1, "a long line still fills the width");
  const typed = drawn({ headline: "ลดค่าไฟ", subheadline: "ทำตามสามข้อนี้ทุกวัน", subheadlineFontSize: 88 });
  assert.equal(typed.line.px, 88, "a size the customer chose stays");
  // The title of a real clip on 2026-12-28 stood 23 px off the middle of its badge.
  for (const opts of [
    { headline: "คลิปไม่มีคนดู เช็ก 3 ข้อนี้" }, { headline: "คลิปไม่มีคนดู", subheadline: "เช็กสามข้อนี้" },
    { headline: "ยอดขายตกหนัก ทำยังไงดี" }, { headline: "MARKETING แบบมือโปร" },
  ]) assert.ok(drawn(opts).badge <= 1080 * 0.88 + 0.01, `${opts.headline}: the badge is as wide as its words`);
  assert.equal(drawn({ headline: "เห็นแล้ว ลืมตอบไหม", leadText: "เห็นแล้ว" }).top, 0);
  assert.ok(drawn({ headline: "รอทั้งคืน คุยกับใครอยู่?", leadText: "รอทั้งคืน" }).top > 10, "room for a tone mark over a vowel");
}

// ── 1. Source contract: shared helpers, no raw overflowWrap: "anywhere", preview ≡ burn ──
{
  const viewSource = readFileSync("src/remotion/HeadlineHookView.tsx", "utf8");
  const previewSource = readFileSync(
    "src/app/(dashboard)/video-editor/_v2/HeadlineHookPreview.tsx",
    "utf8",
  );
  const overlaySource = readFileSync("src/remotion/HeadlineHookOverlay.tsx", "utf8");

  const viewCodeOnly = viewSource
    .replace(/\/\*[\s\S]*?\*\//gu, "")
    .replace(/\/\/.*$/gmu, "");
  check(
    !/overflowWrap\s*:\s*["']anywhere["']/u.test(viewCodeOnly),
    'HeadlineHookView.tsx no longer uses raw overflowWrap: "anywhere"',
  );
  check(
    viewSource.includes("segmentThaiDisplayWordBreaks")
      && viewSource.includes("hasExtremeUnbreakableToken")
      && viewSource.includes("./renderSubtitle"),
    "HeadlineHookView.tsx reuses Thai segmentation and break-protection helpers from renderSubtitle.tsx",
  );
  const breaks = (headline: string, look?: 2) => [...renderToStaticMarkup(React.createElement(HeadlineHookView, {
    hook: makeHook(headline, { look, preset: "clean", subheadline: headline }),
  })).matchAll(/word-break:([a-z-]+)/gu)].map(([, rule]) => rule).join();
  check(
    breaks("ปิดปลั๊กให้ครบ") === "keep-all,keep-all" && breaks("ปิดปลั๊กให้ครบ", 2) === "keep-all,keep-all"
      && breaks("睡觉前关掉插头") === "keep-all,keep-all" && breaks("睡觉前关掉插头", 2) === "normal,normal",
    "words stay whole; only a new Chinese or Japanese title ends its lines between any two letters",
  );
  check(
    previewSource.includes('import { HeadlineHookView, headlineHookMotionAt } from "@/remotion/HeadlineHookView"')
      && previewSource.includes("<HeadlineHookView hook={hook} frameScale={frameScale} motion={motion} />")
      && previewSource.includes('left: "6%"')
      && previewSource.includes('right: "6%"')
      && !previewSource.includes("overflowWrap")
      && !previewSource.includes("wordBreak"),
    "HeadlineHookPreview.tsx delegates directly to HeadlineHookView with identical 6% side margins and no extra wrap overrides",
  );
  check(
    overlaySource.includes("<HeadlineHookView hook={hook} motion={motion} />")
      && overlaySource.includes('left: "6%"')
      && overlaySource.includes('right: "6%"'),
    "HeadlineHookOverlay.tsx delegates to the same HeadlineHookView with identical 6% side margins",
  );
}

// ── 2. Shared Thai helper protects loanwords, compounds, names, bound prefixes & boundaries ──
type ThaiHeadlineFixture = {
  label: string;
  headline: string;
  subheadline: string;
  protectedTerms: string[];
  expectedBreakPairs: Array<[string, string]>;
  preset?: HeadlineHookPreset;
  fontSize?: number;
};

const THAI_HEADLINE_FIXTURES: ThaiHeadlineFixture[] = [
  {
    label: "18-35ch unspaced loanwords (อัลกอริทึม + แพลตฟอร์ม)",
    headline: "ทำไมอัลกอริทึมแพลตฟอร์มไม่ดันคลิป",
    subheadline: "สรุปวิธีปรับคอนเทนต์ให้ครีเอเตอร์โตไว",
    protectedTerms: ["อัลกอริทึม", "แพลตฟอร์ม", "คอนเทนต์", "ครีเอเตอร์"],
    expectedBreakPairs: [
      ["ทำไม", "อัลกอริทึม"],
      ["อัลกอริทึม", "แพลตฟอร์ม"],
      ["แพลตฟอร์ม", "ไม่"],
    ],
    preset: "viral",
  },
  {
    label: "25-35ch unspaced loanwords + bound prefix (แชตบอต + แอดมิน + การขาย + อัตโนมัติ)",
    headline: "ระบบแชตบอตแอดมินช่วยปิดการขายอัตโนมัติ",
    subheadline: "ลดงานตอบคอมเมนต์และเพิ่มคอนเวอร์ชันทันที",
    protectedTerms: ["แชตบอต", "แอดมิน", "การขาย", "อัตโนมัติ", "คอมเมนต์", "คอนเวอร์ชัน"],
    expectedBreakPairs: [
      ["ระบบ", "แชตบอต"],
      ["แชตบอต", "แอดมิน"],
      ["ปิด", "การขาย"],
      ["การขาย", "อัตโนมัติ"],
    ],
    preset: "news",
  },
  {
    label: "24-35ch curated native compounds (ขี้เกียจ + เวลางาน + มืออาชีพ)",
    headline: "วิธีแก้ปัญหาขี้เกียจในเวลางานได้ผล",
    subheadline: "เคล็ดลับทำงานแบบมืออาชีพกับเพื่อนร่วมงาน",
    protectedTerms: ["ขี้เกียจ", "เวลางาน", "มืออาชีพ", "เพื่อนร่วมงาน"],
    expectedBreakPairs: [
      ["ปัญหา", "ขี้เกียจ"],
      ["ใน", "เวลางาน"],
      ["เวลางาน", "ได้"],
    ],
    preset: "banner",
  },
  {
    label: "25-35ch display no-break compounds + proper names (ผลกระทบ + ต่อเนื่อง + มองไม่เห็น + อัลลัน + บรูกส์)",
    headline: "เจาะลึกผลกระทบต่อเนื่องที่มองไม่เห็น",
    subheadline: "บทเรียนสำคัญของ อัลลัน บรูกส์ ที่ครีเอเตอร์ต้องรู้",
    protectedTerms: ["ผลกระทบ", "ต่อเนื่อง", "มองไม่เห็น", "อัลลัน", "บรูกส์", "ครีเอเตอร์"],
    expectedBreakPairs: [
      ["ลึก", "ผลกระทบ"],
      ["ผลกระทบ", "ต่อเนื่อง"],
    ],
    preset: "clean",
  },
  {
    label: "24-34ch marketing loanwords (มาร์เก็ตติ้ง + อีคอมเมิร์ซ + อินฟลูเอนเซอร์)",
    headline: "กลยุทธ์มาร์เก็ตติ้งอีคอมเมิร์ซปีนี้",
    subheadline: "ทำไมอินฟลูเอนเซอร์ยุคใหม่ถึงใช้เทมเพลตนี้",
    protectedTerms: ["มาร์เก็ตติ้ง", "อีคอมเมิร์ซ", "อินฟลูเอนเซอร์", "เทมเพลต"],
    expectedBreakPairs: [
      ["กลยุทธ์", "มาร์เก็ตติ้ง"],
      ["มาร์เก็ตติ้ง", "อีคอมเมิร์ซ"],
    ],
    preset: "stat-burst",
  },
  {
    label: "18-31ch mixed Thai + numbers + punctuation",
    headline: "หยุดเลื่อน! 3 เทคนิคเพิ่มยอดวิว",
    subheadline: "สร้างความสัมพันธ์และทำความสะอาดระบบใน 30 วิ",
    protectedTerms: ["หยุดเลื่อน!", "ความสัมพันธ์", "ทำความสะอาด"],
    expectedBreakPairs: [
      ["เทคนิค", "เพิ่ม"],
    ],
    preset: "question-pill",
  },
];

for (const fixture of THAI_HEADLINE_FIXTURES) {
  const headlineLen = Array.from(fixture.headline).length;
  check(
    headlineLen >= 18 && headlineLen <= 40,
    `${fixture.label}: fixture headline length is realistic (${headlineLen} chars)`,
  );

  // Subtitle helper itself now also guards loanwords and curated compounds
  for (const term of fixture.protectedTerms) {
    const joinedTerm = joinWithWordJoiner(term);
    const inHeadline = fixture.headline.includes(term);
    const source = inHeadline ? fixture.headline : fixture.subheadline;
    const segmented = segmentThaiDisplayWordBreaks(source);
    check(
      segmented.includes(joinedTerm),
      `${fixture.label}: segmentThaiDisplayWordBreaks keeps ${JSON.stringify(term)} intact with U+2060`,
    );
    if (!["การขาย", "ความสัมพันธ์", "ทำความสะอาด", "หยุดเลื่อน!"].includes(term)) {
      check(
        protectSubtitleWordBreaks(source).includes(joinedTerm),
        `${fixture.label}: shared protectSubtitleWordBreaks also keeps ${JSON.stringify(term)} intact`,
      );
    }
  }

  const segmentedHeadline = segmentThaiDisplayWordBreaks(fixture.headline);
  check(
    stripInvisibleControls(segmentedHeadline) === fixture.headline,
    `${fixture.label}: stripping invisible layout controls restores headline verbatim`,
  );
  const segmentedSub = segmentThaiDisplayWordBreaks(fixture.subheadline);
  check(
    stripInvisibleControls(segmentedSub) === fixture.subheadline,
    `${fixture.label}: stripping invisible layout controls restores subheadline verbatim`,
  );

  for (const [left, right] of fixture.expectedBreakPairs) {
    const pairPattern = `${joinWithWordJoiner(left)}${ZERO_WIDTH_SPACE}${joinWithWordJoiner(right)}`;
    check(
      segmentedHeadline.includes(pairPattern),
      `${fixture.label}: inserts safe break opportunity U+200B between ${left}|${right}`,
    );
  }

  // SSR render checks across both headline and sub-line
  const hook = makeHook(fixture.headline, {
    subheadline: fixture.subheadline,
    preset: fixture.preset,
    fontSize: fixture.fontSize,
  });
  const html = renderToStaticMarkup(React.createElement(HeadlineHookView, { hook, frameScale: 1 }));
  const paragraphs = extractParagraphs(html);
  check(paragraphs.length === 2, `${fixture.label}: renders both headline and subheadline <p>`);
  for (const [idx, para] of paragraphs.entries()) {
    const kind = idx === 0 ? "headline" : "subheadline";
    check(
      para.style.includes("word-break:keep-all")
        && para.style.includes("overflow-wrap:normal")
        && !para.style.includes("overflow-wrap:anywhere"),
      `${fixture.label} (${kind}): uses word-break:keep-all + overflow-wrap:normal (never anywhere)`,
    );
  }
  check(
    stripInvisibleControls(paragraphs[0].rawText) === fixture.headline
      && stripInvisibleControls(paragraphs[1].rawText) === fixture.subheadline,
    `${fixture.label}: rendered headline and subheadline preserve every authored character`,
  );
}

// Manual newline preservation in headlines
{
  const manual = "ทำไมอัลกอริทึมไม่ดัน\nวิธีแก้คอนเทนต์ให้ปัง";
  const segmented = segmentThaiDisplayWordBreaks(manual);
  check(
    segmented.split("\n").length === 2 && stripInvisibleControls(segmented) === manual,
    "manual newlines are preserved verbatim while both lines receive Thai break protection",
  );
  check(
    segmented.includes(joinWithWordJoiner("อัลกอริทึม"))
      && segmented.includes(joinWithWordJoiner("คอนเทนต์")),
    "both manual lines keep loanwords protected",
  );
}

// Dynamic loanwords & compounds invalidate cache immediately
{
  const dynamicSample = "ทดลองคำศัพท์สตรีมมิ่งและคำประสมทดสอบใหม่";
  setDynamicLoanwords(["สตรีมมิ่ง"]);
  setDynamicCompounds(["คำประสมทดสอบ"]);
  try {
    const segmented = segmentThaiDisplayWordBreaks(dynamicSample);
    check(
      segmented.includes(joinWithWordJoiner("สตรีมมิ่ง"))
        && segmented.includes(joinWithWordJoiner("คำประสมทดสอบ")),
      "dynamic loanwords and dynamic compounds are protected without stale cache entries",
    );
  } finally {
    setDynamicLoanwords([]);
    setDynamicCompounds([]);
  }
}

// ── 3. Extreme single unbreakable tokens activate overflow-wrap: break-word only when needed ──
const EXTREME_TOKENS = [
  {
    label: "long unbreakable Latin token",
    headline: "Pneumonoultramicroscopicsilicovolcanoconiosis",
    subheadline: "คำอธิบายสั้นปกติสำหรับคลิปนี้",
    expectHeadlineBreakWord: true,
    expectSubBreakWord: false,
  },
  {
    label: "wide uppercase W run",
    headline: "WWWWWWWWWWWWWWWWWWWW",
    subheadline: "สรุปประเด็นสำคัญใน 3 ข้อ",
    expectHeadlineBreakWord: true,
    expectSubBreakWord: false,
  },
  {
    label: "unbreakable URL slug in subheadline",
    headline: "วิธีตั้งค่าแพลตฟอร์มใหม่",
    subheadline: "https://example.com/superlongunbreakableslugwithoutdashes",
    expectHeadlineBreakWord: false,
    expectSubBreakWord: true,
  },
  {
    label: "extreme unbreakable Thai repetition run (ๆ binds backward)",
    headline: `ฮ่า${"ๆ".repeat(36)}`,
    subheadline: "คอนเทนต์สำหรับครีเอเตอร์",
    expectHeadlineBreakWord: true,
    expectSubBreakWord: false,
  },
];

for (const item of EXTREME_TOKENS) {
  for (const preset of HEADLINE_HOOK_PRESETS) {
    const hook = makeHook(item.headline, { subheadline: item.subheadline, preset });
    const html = renderToStaticMarkup(React.createElement(HeadlineHookView, { hook, frameScale: 1 }));
    const paragraphs = extractParagraphs(html);
    assert.equal(paragraphs.length, 2);
    const expectedHeadWrap = item.expectHeadlineBreakWord ? "overflow-wrap:break-word" : "overflow-wrap:normal";
    const expectedSubWrap = item.expectSubBreakWord ? "overflow-wrap:break-word" : "overflow-wrap:normal";
    check(
      paragraphs[0].style.includes(expectedHeadWrap)
        && paragraphs[1].style.includes(expectedSubWrap)
        && !html.includes("overflow-wrap:anywhere"),
      `extreme token (${item.label}, preset=${preset}): headline=${expectedHeadWrap}, subheadline=${expectedSubWrap}`,
    );
  }
}
check(
  !hasExtremeUnbreakableToken("ทำไมอัลกอริทึมแพลตฟอร์มไม่ดันคลิป", 20),
  "multi-word Thai loanword headline is never misclassified as an extreme unbreakable token",
);

// ── 4. Web Editor preview (frameScale 0.3 / 0.25) ≡ Remotion burn (frameScale 1) parity ──
for (const preset of HEADLINE_HOOK_PRESETS) {
  const hook = makeHook("ระบบแชตบอตแอดมินช่วยปิดการขายอัตโนมัติ", {
    subheadline: "วิธีแก้ปัญหาขี้เกียจในเวลางานให้ครีเอเตอร์โตไว",
    preset,
  });
  const burnParas = extractParagraphs(
    renderToStaticMarkup(React.createElement(HeadlineHookView, { hook, frameScale: 1 })),
  );
  for (const previewScale of [0.3, 0.25]) {
    const prevParas = extractParagraphs(
      renderToStaticMarkup(React.createElement(HeadlineHookView, { hook, frameScale: previewScale })),
    );
    assert.equal(prevParas.length, burnParas.length);
    for (let i = 0; i < burnParas.length; i++) {
      check(
        prevParas[i].rawText === burnParas[i].rawText,
        `preset=${preset} scale=${previewScale} p[${i}]: preview emits byte-identical protected text as Remotion burn`,
      );
      const wrapRule = (style: string) => {
        const wb = style.match(/word-break:[^;]+/)?.[0] ?? "";
        const ow = style.match(/overflow-wrap:[^;]+/)?.[0] ?? "";
        const ws = style.match(/white-space:[^;]+/)?.[0] ?? "";
        return `${ws}|${wb}|${ow}`;
      };
      check(
        wrapRule(prevParas[i].style) === wrapRule(burnParas[i].style),
        `preset=${preset} scale=${previewScale} p[${i}]: preview emits identical wrap CSS (${wrapRule(burnParas[i].style)}) as burn`,
      );
    }
  }
}

// ── 4b. Letters that are no Thai and no English ──
{
  const em = (text: string) => titleLineEm(text, "Kanit");
  assert.equal(em("👨‍👩‍👧‍👦"), em("🔥"), "a family is one picture");
  assert.equal(em("👍🏽"), em("👍"), "a skin tone has no width of its own");
  assert.ok(em("🔥") > 1.2 && em("今") >= 1 && em("한") >= 1, "emoji and square letters are wider than Thai ones");
  assert.ok(widestWordEm("今天晚上睡觉前", "Kanit") === 0 && widestWordEm("ปิดปลั๊กให้ครบ", "Kanit") === 0, "these lines end anywhere");
  assert.ok(widestWordEm("ดู www.example.com/promotion", "Kanit") > 10);
  const fromScript = (script: string) => createDefaultHeadlineHook(script, 60_000)?.headline ?? "";
  for (const script of ["مرحبا بكم في متجرنا الجديد", "ברוכים הבאים לחנות החדשה שלנו", "Добро пожаловать в наш магазин", "오늘밤 자기 전에 플러그를 뽑으세요"]) {
    assert.ok(fromScript(script).split(/\s+/u).length >= 3, `${script}: more than its first word`);
  }
  const view = (headline: string, look?: 2) => renderToStaticMarkup(React.createElement(HeadlineHookView, { hook: makeHook(headline, { look, preset: "clean" }) }));
  assert.ok(view("خصم 50% اليوم!", 2).includes('dir="rtl"') && !view("ลดราคาวันนี้!", 2).includes("dir="));
  assert.ok(!view("خصم 50% اليوم!").includes("dir="), "a saved title keeps its drawing");
}

// ── 5. Real headless Chromium layout verification across presets, Thai wrapping & overflow ──
async function verifyInChromium(): Promise<void> {
  const entryFixture = `
    import React from "react";
    import { createRoot } from "react-dom/client";
    import { HeadlineHookView } from "./src/remotion/HeadlineHookView";

    const root = createRoot(document.getElementById("root"));
    window.__renderHeadline = function(hook, frameScale, mode) {
      const frameW = 1080 * frameScale;
      const frameH = 1920 * frameScale;
      const anchorStyle = mode === "overlay"
        ? {
            position: "absolute",
            left: "6%",
            right: "6%",
            top: hook.topPercent + "%",
            transform: "translateY(-50%)",
            display: "flex",
            justifyContent: "center",
            alignItems: "center",
          }
        : {
            position: "absolute",
            left: "6%",
            right: "6%",
            top: hook.topPercent + "%",
            transform: "translateY(-50%)",
          };
      return new Promise((resolve) => {
        root.render(
          React.createElement(
            "div",
            {
              id: "frame",
              style: { position: "relative", width: frameW, height: frameH, background: "#090a12", overflow: "hidden" },
            },
            React.createElement(
              "div",
              { id: "anchor", style: anchorStyle },
              React.createElement(HeadlineHookView, { hook, frameScale }),
            ),
          ),
        );
        requestAnimationFrame(() => requestAnimationFrame(resolve));
      });
    };
  `;

  const bundled = await build({
    stdin: {
      contents: entryFixture,
      loader: "tsx",
      resolveDir: process.cwd(),
      sourcefile: "headline-thai-wrap-browser-fixture.tsx",
    },
    bundle: true,
    format: "iife",
    platform: "browser",
    write: false,
    logLevel: "silent",
    define: {
      "process.env.NODE_ENV": JSON.stringify("production"),
      "process.env.NEXT_PUBLIC_SUBTITLE_FIT_V2": JSON.stringify("1"),
    },
  });

  const macChrome = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
  const executablePath = process.env.CHROME_BIN
    || (process.platform === "darwin" && existsSync(macChrome) ? macChrome : undefined);
  const browser = await puppeteer.launch({
    headless: true,
    ...(executablePath ? { executablePath } : {}),
    args: process.env.CI ? ["--no-sandbox", "--disable-setuid-sandbox"] : [],
  });

  try {
    const page = await browser.newPage();
    await page.setViewport({ width: 1200, height: 2000, deviceScaleFactor: 1 });
    // Intentionally NO Tailwind global border-box reset, matching Remotion's raw Chromium document.
    await page.setContent('<!doctype html><html><body style="margin:0"><div id="root"></div></body></html>');
    await page.addScriptTag({ content: bundled.outputFiles[0].text });

    type MeasuredParagraph = {
      lines: string[];
      overflowsAnchor: boolean;
      scrollWidth: number;
      clientWidth: number;
      anchorWidth: number;
      wordBreak: string;
      overflowWrap: string;
    };

    const measure = async (
      hook: HeadlineHookConfig,
      frameScale: number,
      mode: "overlay" | "preview",
    ): Promise<MeasuredParagraph[]> => {
      return await page.evaluate(
        async ({ hook, frameScale, mode }) => {
          const w = window as unknown as {
            __renderHeadline: (h: HeadlineHookConfig, s: number, m: string) => Promise<void>;
          };
          await w.__renderHeadline(hook, frameScale, mode);
          const anchor = document.getElementById("anchor")!;
          const anchorRect = anchor.getBoundingClientRect();
          const paragraphs = [...anchor.querySelectorAll("p")];

          return paragraphs.map((p) => {
            const textNode = p.firstChild as Text | null;
            const text = textNode?.nodeValue ?? "";
            const range = document.createRange();
            const cs = getComputedStyle(p);
            const fontSize = parseFloat(cs.fontSize) || 24;
            const lineTol = Math.max(3, fontSize * 0.4);
            const lines: string[] = [];
            let currentTop: number | null = null;
            let currentLine = "";

            for (let i = 0; i < text.length; i++) {
              range.setStart(textNode!, i);
              range.setEnd(textNode!, i + 1);
              const rect = range.getBoundingClientRect();
              if (rect.width === 0 && rect.height === 0) {
                currentLine += text[i];
                continue;
              }
              if (currentTop === null || Math.abs(rect.top - currentTop) > lineTol) {
                if (currentTop !== null) lines.push(currentLine);
                currentTop = rect.top;
                currentLine = text[i];
              } else {
                currentLine += text[i];
              }
            }
            if (currentLine) lines.push(currentLine);

            const pRect = p.getBoundingClientRect();
            const box = p.closest("div");
            const boxRect = box ? box.getBoundingClientRect() : pRect;
            const overflowsAnchor =
              p.scrollWidth > p.clientWidth + 2
              || pRect.right > anchorRect.right + 2
              || pRect.left < anchorRect.left - 2
              || boxRect.width > anchorRect.width + 2;

            return {
              lines: lines.map((line) => line.replace(/[\u2060\u200B]/gu, "").replace(/\u00A0/gu, " ")),
              overflowsAnchor,
              scrollWidth: Math.round(p.scrollWidth),
              clientWidth: Math.round(p.clientWidth),
              anchorWidth: Math.round(anchorRect.width),
              wordBreak: cs.wordBreak,
              overflowWrap: cs.overflowWrap,
            };
          });
        },
        { hook, frameScale, mode },
      );
    };

    for (const [headline, phrase] of [
      ["คืนนั้น บ้านทั้งหลังเงียบสนิท", "บ้านทั้งหลัง"],
      ["ห้าทุ่มแล้วพรุ่งนี้จะโพสต์อะไรดี", "พรุ่งนี้"],
      ["ได้คะแนน 5 ดาว จากลูกค้าทุกวัน", "5 ดาว"],
      ["ตอบกลับภายใน 3 วิ ได้ยังไง", "3 วิ"],
    ]) {
      for (const [mode, scale] of [["overlay", 1], ["preview", 0.3]] as const) {
        const [para] = await measure(makeHook(headline, { fontSize: 108, preset: "clean" }), scale, mode);
        assert.ok(para.lines.some(line => line.includes(phrase)), `${mode}: split ${phrase} in ${para.lines.join("|")}`);
      }
    }

    // 5a. Thai compound/loanword headlines & sub-lines never split protected words across lines
    // Test at larger fontSize (96 / 108) too so wrapping is guaranteed to exercise multi-line breaks
    // regardless of the host OS Thai fallback font metrics.
    for (const fixture of THAI_HEADLINE_FIXTURES) {
      for (const fontSize of [undefined, 108] as const) {
        const hook = makeHook(fixture.headline, {
          subheadline: fixture.subheadline,
          preset: fixture.preset,
          ...(fontSize ? { fontSize, subheadlineFontSize: 64 } : {}),
        });
        for (const [mode, scale] of [["overlay", 1], ["preview", 0.3]] as const) {
          const measured = await measure(hook, scale, mode);
          assert.equal(measured.length, 2);

          for (const [idx, para] of measured.entries()) {
            const raw = idx === 0 ? fixture.headline : fixture.subheadline;
            const kind = idx === 0 ? "headline" : "subheadline";
            check(
              para.lines.join("") === raw,
              `Chromium ${mode}@${scale} (${fixture.preset}, fs=${fontSize ?? "auto"}, ${kind}): preserves exact authored text`,
            );
            check(
              para.wordBreak === "keep-all" && para.overflowWrap === "normal",
              `Chromium ${mode}@${scale} (${fixture.preset}, fs=${fontSize ?? "auto"}, ${kind}): computed CSS is keep-all + normal`,
            );
            check(
              !para.overflowsAnchor,
              `Chromium ${mode}@${scale} (${fixture.preset}, fs=${fontSize ?? "auto"}, ${kind}): stays inside 88% container (scroll=${para.scrollWidth}px, client=${para.clientWidth}px, anchor=${para.anchorWidth}px, lines=${JSON.stringify(para.lines)})`,
            );
            for (const term of fixture.protectedTerms) {
              if (!raw.includes(term)) continue;
              check(
                para.lines.some((line) => line.includes(term)),
                `Chromium ${mode}@${scale} (${fixture.preset}, fs=${fontSize ?? "auto"}, ${kind}): keeps ${JSON.stringify(term)} intact on one line (lines=${JSON.stringify(para.lines)})`,
              );
            }
          }
        }
      }
    }

    // 5b. Extreme single unbreakable tokens safely wrap inside the 88% frame across ALL 6 presets
    // (including `news` inline-flex and `HeadlineHookOverlay` flex wrapper)
    for (const item of EXTREME_TOKENS) {
      for (const preset of HEADLINE_HOOK_PRESETS) {
        const hook = makeHook(item.headline, { subheadline: item.subheadline, preset });
        for (const [mode, scale] of [["overlay", 1], ["preview", 0.3]] as const) {
          const measured = await measure(hook, scale, mode);
          assert.equal(measured.length, 2);
          for (const [idx, para] of measured.entries()) {
            const kind = idx === 0 ? "headline" : "subheadline";
            check(
              !para.overflowsAnchor,
              `Chromium overflow-safety ${mode}@${scale} (${item.label}, preset=${preset}, ${kind}): no horizontal overflow (${para.scrollWidth}px <= ${para.anchorWidth}px, lines=${para.lines.length})`,
            );
          }
        }
      }
    }

    await page.close();
    await verifyOddTitles(browser);
  } finally {
    await browser.close();
  }
}

/** Whatever someone types, in every style, all of it stays in the picture. In the real title fonts. */
async function verifyOddTitles(browser: Browser): Promise<void> {
  const css = readFileSync("src/remotion/render-fonts.css", "utf8").replace(/url\((["']?)\.\/fonts\/([^"')]+)\1\)/gu,
    (_, _quote, file) => `url(data:font/woff2;base64,${readFileSync(`src/remotion/fonts/${file}`).toString("base64")})`);
  const styles: Partial<HeadlineHookConfig>[] = [
    ...HEADLINE_HOOK_PRESETS.map((preset) => ({ preset })),
    ...(Object.keys(TITLE_DIRECTIONS) as (keyof typeof TITLE_DIRECTIONS)[]).map((id) => {
      const preset = id === "news-fast" ? "banner" as const : "clean" as const;
      return { ...directTemplateTitle(null, id, preset), preset };
    }),
  ];
  const titles = [
    "ก", "A", "🔥", "🔥🔥🔥🔥🔥🔥🔥🔥🔥🔥🔥🔥", "Counterrevolutionaries Misunderstanding", "www.superlongdomainnameshop.com/promotion",
    "1,000,000,000,000 100% 24/7", "ก่อนนอนคืนนี้ต้องปิดปลั๊กไฟให้ครบทุกตัวเพราะไฟฟ้ารั่วตอนดึกไม่มีใครตื่นมาเห็นและอาจลุกลามไปทั้งบ้าน",
    "บรรทัดแรก\nบรรทัดที่สองยาวกว่า\nบรรทัดที่สาม", "مرحبا بكم في متجرنا الجديد", "今天晚上睡觉前要记得关掉所有插头因为半夜漏电没有人会醒来", "コンセントを全部抜いてから寝ましょう",
  ];
  const page = await browser.newPage();
  await page.setViewport({ width: 1080, height: 1920, deviceScaleFactor: 0.2 });
  await page.setContent(`<!doctype html><html><head><style>${css}</style></head><body style="margin:0"></body></html>`);
  const cases: { name: string; html: string }[] = [];
  for (const words of titles) for (const style of styles) for (const own of [{}, { fontSize: 120 }, { topPercent: 5 }, { topPercent: 95, subheadline: words }]) {
    const automatic = applyHeadlineHookPatchWithFallback(createDefaultHeadlineHook("ก่อนนอนคืนนี้ ปิดปลั๊กให้ครบ", 60_000), { ...style, enabled: true }, "ก่อนนอนคืนนี้", 60_000);
    const hook = applyHeadlineHookPatchWithFallback(automatic, { headline: words, ...own }, words, 60_000);
    assert.ok(hook?.enabled, words);
    cases.push({
      name: `${style.artDirection ?? style.preset} ${JSON.stringify(own).slice(0, 40)} ${words}`,
      html: renderToStaticMarkup(React.createElement("div", { style: { position: "absolute", left: "6%", right: "6%", top: `${hook.topPercent}%`, transform: "translateY(-50%)", display: "flex", justifyContent: "center", alignItems: "center" } },
        React.createElement(HeadlineHookView, { hook }))),
    });
  }
  const outside: string[] = [];
  for (let from = 0; from < cases.length; from += 100) {
    const part = cases.slice(from, from + 100);
    const edges = await page.evaluate(async (html: string[]) => {
      document.body.innerHTML = html.map((one) => `<div class="f" style="position:relative;width:1080px;height:1920px;overflow:hidden">${one}</div>`).join("");
      document.body.getBoundingClientRect();
      await document.fonts.ready;
      return [...document.querySelectorAll(".f")].map((frame) => {
        const box = frame.getBoundingClientRect();
        const edge = [1e9, -1e9, 1e9, -1e9];
        for (const p of frame.querySelectorAll("p")) {
          const range = document.createRange();
          range.selectNodeContents(p);
          for (const r of range.getClientRects()) if (r.width) {
            edge[0] = Math.min(edge[0], r.left - box.left); edge[1] = Math.max(edge[1], r.right - box.left);
            edge[2] = Math.min(edge[2], r.top - box.top); edge[3] = Math.max(edge[3], r.bottom - box.top);
          }
        }
        return edge.map(Math.round);
      });
    }, part.map((one) => one.html));
    edges.forEach(([left, right, top, bottom], i) => {
      if (left < 20 || right > 1060 || top < 0 || bottom > 1920) outside.push(`${part[i].name}: ${left}-${right} x ${top}-${bottom}`);
    });
  }
  await page.close();
  assert.deepEqual(outside, [], `${outside.length} of ${cases.length} titles leave the picture`);
  console.log(`✓ ${cases.length} odd titles stay in the picture`);
}

verifyInChromium()
  .then(() => {
    console.log("\n✅ HEADLINE THAI WORD-BREAK CHECKS PASSED");
  })
  .catch((error) => {
    console.error(error);
    process.exit(1);
  });
