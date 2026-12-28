/**
 * HERO-154 Verification Harness:
 * Markdown / Raw Ellipsis Leakage, Thai Spacing Anomalies,
 * Thai Single-Syllable Widow Bottom Lines, and Ultra-Short (<400ms) Flash Cards.
 *
 * Proves:
 *  1. Stray Markdown (`**`, `__`, `*italic*`, `_italic_`, `#`/`##`/`###`, backticks),
 *     raw/leading/trailing/mid-card ellipsis (`...` / `…`), and Thai spacing anomalies
 *     (double spaces, space before combining mark, space after preposed vowel) are
 *     cleanly stripped across BOTH Web Editor (`buildV2BurnConfig`), MCP
 *     (`buildBurnConfig` / `buildHeroSubtitleOverlayConfig`), `buildKeywordPopups`,
 *     `sanitizeSubtitleOverlayPopups`, `normalizeHeadlineHook`, and `renderSubtitle`,
 *     while preserving legitimate Thai punctuation/numbers and HERO-147 acoustic
 *     `words[]` alignment + `validateSubtitleQuality` (`text_mismatch` / `spacing_mismatch`).
 *  2. Representative Thai 2-line cards (both single-line auto-wrap and explicit `\n`)
 *     with single-syllable widow words rebalance cleanly while respecting
 *     `card-line-budget.ts` and `loanwordSpans` / `THAI_COMPOUNDS` / dynamic loanwords.
 *  3. Ultra-short `<400ms` flash cards (including tightly packed 6-flash-card clips)
 *     are prevented/smoothed without causing timestamp overlaps or breaking `words[]`.
 *  4. Zero findings when checked with `lintClipSample()` from
 *     `src/lib/ops-clip-quality-audit.ts` across both Web Editor & MCP burn payloads.
 *
 * Run: npx tsx scripts/verify-hero-154-subtitle-typography.ts
 */

import assert from "node:assert/strict";
import { renderToStaticMarkup } from "react-dom/server";
import { baseGraphemeCount, fitsCardLineBudget, maxCardCharsFor } from "../src/lib/card-line-budget";
import { normalizeHeadlineHook } from "../src/lib/headline-hook";
import { buildHeroSubtitleOverlayConfig } from "../src/lib/hero-editorial";
import { buildKeywordPopups } from "../src/lib/keyword-popups";
import { buildBurnConfig, v2SubConfigToHeroDesign } from "../src/lib/mcp/orchestrator-steps";
import { validateSubtitleQuality } from "../src/lib/mcp/subtitle-quality";
import { CARD_FLASH_MIN_MS, lintClipSample, type ClipAuditSample } from "../src/lib/ops-clip-quality-audit";
import {
  SUBTITLE_FLASH_MIN_MS,
  balanceThaiTwoLineWrap,
  chooseBalancedLineBreak,
  formatSubtitleCardDisplayText,
  isThaiWidowSplit,
  sanitizeSubtitleDisplayText,
  sanitizeSubtitleOverlayPopups,
  smoothFlashPopupTimings,
} from "../src/lib/subtitle-text-sanitization";
import { loanwordSpans, setDynamicLoanwords } from "../src/lib/thai-loanwords";
import {
  buildCaptionsFromCards,
  buildWordsFromTiming,
  mapCardTextsToRangesTolerant,
  snapCardsToWordBoundaries,
  type CardPiece,
  type TtsTiming,
} from "../src/lib/tts-timing";
import {
  DEFAULT_V2_SUB,
  buildV2BurnConfig,
  type V2Caption,
} from "../src/app/(dashboard)/video-editor/_v2/subtitle-style";
import { applyDisplayLineBreak, renderSubtitle } from "../src/remotion/renderSubtitle";

let passed = 0;
function check(label: string, cond: unknown, detail = ""): void {
  if (!cond) {
    throw new Error(`FAIL: ${label}${detail ? ` — ${detail}` : ""}`);
  }
  passed += 1;
  console.log(`  PASS  ${label}`);
}

function stripMarkupToText(markup: string): string {
  return markup
    .replace(/<br\s*\/?\s*>/g, "\n")
    .replace(/<[^>]*>/g, "")
    .replace(/[\u2060\u200B\uFEFF]/gu, "");
}

// ── 1. Markdown, Ellipsis & Thai Spacing Sanitization ────────────────────────
console.log("\n[1] Markdown, Raw Ellipsis & Thai Spacing Sanitization");
{
  const cases: Array<[string, string, string]> = [
    ["strips **bold**", "**หัวข้อสำคัญ** ที่หลุดมาร์กดาวน์", "หัวข้อสำคัญ ที่หลุดมาร์กดาวน์"],
    ["strips split ** halves across cards", "**อายุ 60", "อายุ 60"],
    ["strips closing ** half", "-70** ปี", "-70 ปี"],
    ["strips __underline__ and mid-line ### heading", "__ขีดเส้นใต้__ และ ### หัวข้อย่อย", "ขีดเส้นใต้ และ หัวข้อย่อย"],
    ["strips leading # / ## / ### headings", "### เคล็ดลับทำคลิปไวรัล", "เคล็ดลับทำคลิปไวรัล"],
    ["strips ##word attached heading", "##สรุปสั้นๆ วันนี้", "สรุปสั้นๆ วันนี้"],
    ["strips inline `backticks` and fences", "ใช้ `ChatGPT` ช่วยเขียน ```สคริปต์```", "ใช้ ChatGPT ช่วยเขียน สคริปต์"],
    ["unwraps paired *italic* and _italic_", "วางแผน *สุขภาพและการเงิน* และ _เป้าหมาย_", "วางแผน สุขภาพและการเงิน และ เป้าหมาย"],
    ["strips leading and trailing ... and …", "...ไม่ใช่แค่เก่งอย่างเดียว...", "ไม่ใช่แค่เก่งอย่างเดียว"],
    ["normalizes mid-card ... and … to clean space", "ไม่ใช่แค่เก่งอย่างเดียว ... เมื่อมองภาพรวมแล้ว…คุณจะเห็น", "ไม่ใช่แค่เก่งอย่างเดียว เมื่อมองภาพรวมแล้ว คุณจะเห็น"],
    ["fixes double spaces and NBSP", "ข้อความมี  เว้นวรรค\u00A0\u00A0ซ้อนกัน", "ข้อความมี เว้นวรรค ซ้อนกัน"],
    ["fixes stray space before Thai tone/vowel marks", "คำที \u0E48เว้นและท \u0E33งานได \u0E49ดีมาก", "คำที่เว้นและทำงานได้ดีมาก"],
    ["fixes stray space after Thai preposed leading vowel", "เ รียนรู้แ ค่วันละสิบนาที", "เรียนรู้แค่วันละสิบนาที"],
  ];

  for (const [label, input, expected] of cases) {
    const actual = sanitizeSubtitleDisplayText(input);
    check(label, actual === expected, `got ${JSON.stringify(actual)} expected ${JSON.stringify(expected)}`);
  }

  // Legitimate Thai punctuation, numbers, units, hashtags, math, and snake_case stay untouched
  const preserved: string[] = [
    "ราคา 1.5 ล้านบาทครับ",
    "เวลา 08:30 น. อ่านช้า ๆ แล้วไป",
    "ประมาณ 170,000 บาท ลด 50%",
    "ราคา ฿599 สำหรับ 100,000+ คน",
    "พ.ศ. 2569 ความเร็ว 120 กม./ชม.",
    "อันดับ #1 ใน #TikTok ปีนี้",
    "คำนวณ 2 * 3 เท่ากับ 6",
    "ตัวแปร my_var_name ใช้งานได้",
    'เขาพูดว่า "ประหยัดวันนี้" — จริงไหม?',
    "บรรทัดแรก\nบรรทัดสอง",
  ];
  for (const sample of preserved) {
    const actual = sanitizeSubtitleDisplayText(sample);
    check(
      `preserves legitimate text verbatim: ${JSON.stringify(sample)}`,
      actual === sample,
      `got ${JSON.stringify(actual)}`,
    );
  }

  // Formatting-only card becomes empty string cleanly
  check("formatting-only card strips to empty", sanitizeSubtitleDisplayText("**...** ### ````") === "");

  // HeadlineHook sanitization strips Markdown/ellipsis/spacing too
  const hook = normalizeHeadlineHook(
    {
      enabled: true,
      headline: "### **3 เคล็ดลับ** ทำคลิปไวรัล...",
      subheadline: "__อ่านจบ__ ทำตามได \u0E49ทันที...",
      durationMs: 3000,
      preset: "banner",
      topPercent: 20,
    },
    15_000,
    82,
  );
  check(
    "normalizeHeadlineHook strips Markdown, ellipsis, and Thai mark spacing",
    hook?.headline === "3 เคล็ดลับ ทำคลิปไวรัล" && hook?.subheadline === "อ่านจบ ทำตามได้ทันที",
    JSON.stringify(hook),
  );
}

// ── 2. HERO-147 Acoustic Alignment & Narration Master Preservation ───────────
console.log("\n[2] HERO-147 Acoustic words[] Alignment & Narration Master Parity");
{
  const script = "### คนไทยวัย **อายุ 60-70** ปี ... ควรวางแผน __สุขภาพและการเงิน__ และใช้ `AI` ให้พร้อม...";
  const pieces: CardPiece[] = [
    { text: "คนไทยวัย", tag: "hook" },
    { text: "อายุ 60-70 ปี" },
    { text: "ควรวางแผน สุขภาพและการเงิน" },
    { text: "และใช้ AI ให้พร้อม", tag: "cta" },
  ];

  // split-script tolerant mapper accepts stripped **, __, ###, backticks, ...
  const mapped = mapCardTextsToRangesTolerant(script, pieces, 28);
  check(
    "mapCardTextsToRangesTolerant accepts LLM cards stripping **, __, ###, backticks, ...",
    mapped !== null && mapped.rejected === 0 && mapped.accepted === 4,
    JSON.stringify(mapped),
  );

  const snapped = snapCardsToWordBoundaries(mapped!.cards, script);
  const timing: TtsTiming = {
    provider: "gemini",
    segments: [{ text: script, startMs: 0, durationMs: 8_000 }],
    chars: null,
  };
  const words = buildWordsFromTiming(timing, script);
  const rawCaptions = buildCaptionsFromCards(snapped, timing, script);
  const sanitizedCaptions = rawCaptions.map((c) => ({
    ...c,
    text: sanitizeSubtitleDisplayText(c.text),
  }));

  // Narration Master validation passes with zero text_mismatch / spacing_mismatch
  const qa = validateSubtitleQuality({
    script,
    captions: sanitizedCaptions,
    audioDurationMs: 8_000,
    timingSource: "forced_alignment",
    speechCoverage: { source: "silence_analysis", spokenEndMs: 8_000 },
    cardLineBudget: { mode: "sentence", size: 80 },
  });
  check(
    "validateSubtitleQuality passes on Markdown-sanitized captions (zero text_mismatch)",
    qa.status === "passed",
    JSON.stringify(qa),
  );

  // Build BOTH Web Editor v2 and MCP burn configs with the raw acoustic words[]
  const v2Burn = buildV2BurnConfig(
    "/api/renders/hero154.mp4",
    rawCaptions,
    8_000,
    DEFAULT_V2_SUB,
    30,
    {},
    undefined,
    undefined,
    undefined,
    0,
    "none",
    words,
  );
  const mcpBurn = buildBurnConfig(
    "/api/renders/hero154.mp4",
    rawCaptions,
    8_000,
    v2SubConfigToHeroDesign(DEFAULT_V2_SUB),
    30,
    undefined,
    "none",
    undefined,
    words,
  );

  check(
    "Web Editor v2 burn strips all Markdown/ellipsis from keywordPopups",
    v2Burn.keywordPopups.length === 4
      && v2Burn.keywordPopups.every((p) => !/\*\*|__|###|`|\.\.\.|…/.test(p.text)),
    JSON.stringify(v2Burn.keywordPopups.map((p) => p.text)),
  );
  check(
    "MCP burn strips all Markdown/ellipsis from keywordPopups",
    mcpBurn.keywordPopups.length === 4
      && mcpBurn.keywordPopups.every((p) => !/\*\*|__|###|`|\.\.\.|…/.test(p.text)),
    JSON.stringify(mcpBurn.keywordPopups.map((p) => p.text)),
  );
  check(
    "Web Editor v2 burn preserves acoustic words[] alignment on every card",
    v2Burn.keywordPopups.every((p) => Array.isArray(p.words) && p.words.length > 0),
    JSON.stringify(v2Burn.keywordPopups.map((p) => p.words?.map((w) => w.word))),
  );
  check(
    "MCP burn preserves acoustic words[] alignment on every card",
    mcpBurn.keywordPopups.every((p) => Array.isArray(p.words) && p.words.length > 0),
    JSON.stringify(mcpBurn.keywordPopups.map((p) => p.words?.map((w) => w.word))),
  );
  check(
    "Web Editor v2 and MCP produce identical cleaned popup texts and word counts",
    JSON.stringify(v2Burn.keywordPopups.map((p) => [p.text, p.words?.length]))
      === JSON.stringify(mcpBurn.keywordPopups.map((p) => [p.text, p.words?.length])),
  );

  // Thai spacing repair also passes validateSubtitleQuality without spacing_mismatch
  const spacedScript = "คำที \u0E48เว้นและเ รียนรู้ได \u0E49ดีมาก";
  const spacedQa = validateSubtitleQuality({
    script: spacedScript,
    captions: [{ text: sanitizeSubtitleDisplayText(spacedScript), startMs: 0, endMs: 2_000 }],
    audioDurationMs: 2_000,
    timingSource: "forced_alignment",
    speechCoverage: { source: "silence_analysis", spokenEndMs: 2_000 },
  });
  check(
    "repaired Thai mark/vowel spacing passes validateSubtitleQuality with zero spacing_mismatch",
    spacedQa.status === "passed",
    JSON.stringify(spacedQa),
  );
}

// ── 3. Thai Widow-Line Rebalancing & Loanword Protection ─────────────────────
console.log("\n[3] Thai Single-Syllable Widow Rebalancing & Loanword Protection");
{
  const budget80 = maxCardCharsFor(80); // 24

  // 3a. Explicit 2-line widow card overflowing line 1 (exact HERO-151 fixture)
  const widowOverflow = "เทคนิคการวางซับไตเติลให้คนอ่านง่าย\nนะ";
  const fixedOverflow = balanceThaiTwoLineWrap(widowOverflow, 80);
  const overflowLines = fixedOverflow.split("\n");
  check(
    "explicit overflowing widow card rebalances into 2 balanced lines within budget",
    overflowLines.length === 2
      && baseGraphemeCount(overflowLines[0]) <= budget80
      && baseGraphemeCount(overflowLines[1]) <= budget80
      && !isThaiWidowSplit(overflowLines[0], overflowLines[1]),
    JSON.stringify(overflowLines),
  );

  // 3b. Explicit 2-line widow card with >= 3 words on line 1 & protected loanword
  const widowLoanword = "เริ่มต้นทำคอนเทนต์ให้ปัง\nเลย";
  const fixedLoanword = balanceThaiTwoLineWrap(widowLoanword, 80);
  const loanwordLines = fixedLoanword.split("\n");
  check(
    "explicit widow card with loanword rebalances cleanly without splitting คอนเทนต์",
    loanwordLines.length === 2
      && !isThaiWidowSplit(loanwordLines[0], loanwordLines[1])
      && fixedLoanword.includes("คอนเทนต์")
      && fitsCardLineBudget(fixedLoanword, "sentence", 80),
    JSON.stringify(loanwordLines),
  );

  // 3c. Single-line card (27 base graphemes > 24) that greedy wrap would leave a 1-word widow ("หนึ่ง")
  const greedyWidowSingle = "สมัยก่อนทุกห้องเรียนมีเพื่อนคนหนึ่ง";
  check(
    "fixture is >24 base graphemes so greedy wrap creates a widow",
    baseGraphemeCount(greedyWidowSingle) > budget80,
    `${baseGraphemeCount(greedyWidowSingle)} base graphemes`,
  );
  const balancedSingle = balanceThaiTwoLineWrap(greedyWidowSingle, 80);
  const singleLines = balancedSingle.split("\n");
  check(
    "single-line 27-grapheme card breaks into balanced 2 lines with zero widow",
    singleLines.length === 2
      && baseGraphemeCount(singleLines[0]) <= budget80
      && baseGraphemeCount(singleLines[1]) <= budget80
      && !isThaiWidowSplit(singleLines[0], singleLines[1]),
    JSON.stringify(singleLines),
  );

  // 3d. Protected dynamic loanword from thai-loanwords-runtime is never split
  setDynamicLoanwords(["ซุปเปอร์แอป"], []);
  try {
    const dynWidow = "วันนี้เรามาสร้างซุปเปอร์แอปด้วยกัน\nนะ";
    const dynFixed = balanceThaiTwoLineWrap(dynWidow, 80);
    const dynLines = dynFixed.split("\n");
    check(
      "dynamic loanword (ซุปเปอร์แอป) stays whole when rebalancing Thai widow",
      dynFixed.includes("ซุปเปอร์แอป")
        && (dynLines.length === 1 || !isThaiWidowSplit(dynLines[0], dynLines[1]))
        && dynLines.every((l) => baseGraphemeCount(l) <= budget80),
      JSON.stringify(dynLines),
    );

    // Verify loanwordSpans protection inside chooseBalancedLineBreak
    const longLoanwordCard = "ลองใช้แพลตฟอร์มและซุปเปอร์แอปสำหรับครีเอเตอร์ทุกวันครับ";
    const cut = chooseBalancedLineBreak(longLoanwordCard, budget80);
    const spans = loanwordSpans(longLoanwordCard);
    check(
      "chooseBalancedLineBreak never cuts inside any active loanwordSpan",
      cut !== null && !spans.some((sp) => cut > sp.start && cut < sp.end),
      `cut=${cut} spans=${JSON.stringify(spans)}`,
    );
  } finally {
    setDynamicLoanwords([], []);
  }

  // 3e. Protected loanword + tiny widow fitting 1 line collapses cleanly to 1 line
  const singleLoanwordWidow = "มอยส์เจอไรเซอร์\nนะ";
  const collapsed = balanceThaiTwoLineWrap(singleLoanwordWidow, 80);
  check(
    "unbreakable loanword + widow fitting 1 line collapses cleanly without splitting loanword",
    collapsed === "มอยส์เจอไรเซอร์นะ",
    JSON.stringify(collapsed),
  );

  // 3f. Non-widow manual newlines are left completely untouched
  check(
    "non-widow manual newline stays untouched",
    applyDisplayLineBreak("บรรทัดแรก\nบรรทัดสอง", 80) === "บรรทัดแรก\nบรรทัดสอง"
      && applyDisplayLineBreak("สั้น\nสั้น", 80) === "สั้น\nสั้น",
  );

  // 3g. renderSubtitle WYSIWYG parity (static + highlight + karaoke) strips markdown & rebalances widow
  for (const effect of ["pop", "highlight", "karaoke"] as const) {
    const html = renderToStaticMarkup(
      renderSubtitle(
        "**เทคนิคการวางซับไตเติลให้คนอ่านง่าย**\nนะ...",
        "#FFFFFF",
        80,
        false,
        "stroke",
        "Kanit",
        900,
        10,
        60,
        effect,
        "#FFE500",
      ),
    );
    const visible = stripMarkupToText(html);
    const lines = visible.split("\n");
    check(
      `renderSubtitle (${effect}) strips Markdown/ellipsis and eliminates Thai widow`,
      !/\*\*|\.\.\./.test(visible)
        && lines.length === 2
        && !isThaiWidowSplit(lines[0], lines[1]),
      JSON.stringify(visible),
    );
  }
}

// ── 4. Flash-Card (<400ms) Timing Smoothing ──────────────────────────────────
console.log("\n[4] Ultra-Short (<400ms) Flash-Card Smoothing");
{
  const fps = 30;
  const minFrames = Math.ceil((SUBTITLE_FLASH_MIN_MS / 1_000) * fps); // 12 frames = 400ms

  // 4a. Trailing gap extension preserves exact speech onset (start unchanged)
  const trailingCase = smoothFlashPopupTimings(
    [
      { start: 0, end: 8 }, // 267ms with 10-frame trailing gap
      { start: 18, end: 60 },
    ],
    60,
    fps,
  );
  check(
    "trailing gap: extends end into silence gap while keeping start onset exact",
    trailingCase[0].start === 0
      && trailingCase[0].end === 12
      && trailingCase[1].start === 18
      && trailingCase[1].end === 60,
    JSON.stringify(trailingCase),
  );

  // 4b. Leading gap extension when trailing is tight
  const leadingCase = smoothFlashPopupTimings(
    [
      { start: 0, end: 20 },
      { start: 30, end: 37 }, // 233ms, 10-frame leading gap, tight against next
      { start: 37, end: 90 },
    ],
    90,
    fps,
  );
  check(
    "leading gap: extends start into leading silence gap without overlapping prev/next",
    leadingCase[1].end - leadingCase[1].start >= minFrames
      && leadingCase[1].start >= leadingCase[0].end
      && leadingCase[1].end <= leadingCase[2].start,
    JSON.stringify(leadingCase),
  );

  // 4c. Tightly packed clip with 6 flash cards (<400ms) like the production audit clip
  const packedSixFlashes = [
    { start: 0, end: 45, words: [{ word: "เปิดตัว", startFrame: 0, endFrame: 45 }] },
    { start: 45, end: 52, words: [{ word: "หนึ่ง", startFrame: 45, endFrame: 52 }] }, // 233ms
    { start: 52, end: 60, words: [{ word: "สอง", startFrame: 52, endFrame: 60 }] }, // 267ms
    { start: 60, end: 110, words: [{ word: "อธิบายยาว", startFrame: 60, endFrame: 110 }] },
    { start: 110, end: 118, words: [{ word: "สาม", startFrame: 110, endFrame: 118 }] }, // 267ms
    { start: 118, end: 127, words: [{ word: "สี่", startFrame: 118, endFrame: 127 }] }, // 300ms
    { start: 127, end: 180, words: [{ word: "สรุปกลางคลิป", startFrame: 127, endFrame: 180 }] },
    { start: 180, end: 188, words: [{ word: "ห้า", startFrame: 180, endFrame: 188 }] }, // 267ms
    { start: 188, end: 196, words: [{ word: "หก", startFrame: 188, endFrame: 196 }] }, // 267ms
  ];
  const smoothedPacked = smoothFlashPopupTimings(packedSixFlashes, 196, fps);
  check(
    "packed 6-flash-card clip: all cards smoothed to >= 400ms with zero overlaps",
    smoothedPacked.length === packedSixFlashes.length
      && smoothedPacked.every((p, idx) => (
        p.end - p.start >= minFrames
        && p.start >= 0
        && p.end <= 196
        && (idx === 0 || p.start >= smoothedPacked[idx - 1].end)
      )),
    JSON.stringify(smoothedPacked.map((p) => [p.start, p.end, p.end - p.start])),
  );
  check(
    "packed 6-flash-card clip: all words[] stay clamped inside their popup [start, end]",
    smoothedPacked.every((p) => (
      p.words!.every((w) => w.startFrame >= p.start && w.endFrame <= p.end && w.endFrame > w.startFrame)
    )),
  );

  // 4d. Already-healthy timeline is untouched byte-for-byte
  const healthy = [
    { start: 0, end: 45 },
    { start: 48, end: 90 },
    { start: 90, end: 135 },
  ];
  check(
    "healthy cards (>=400ms) remain byte-identical",
    JSON.stringify(smoothFlashPopupTimings(healthy, 135, fps)) === JSON.stringify(healthy),
  );
}

// ── 5. End-to-End HERO-151 lintClipSample() Proof (Before vs After) ──────────
console.log("\n[5] End-to-End lintClipSample() Zero-Defect Proof (Web Editor, MCP, Legacy & Render Boundary)");
{
  const fps = 30;
  const audioDurationMs = 12_000;
  const durationInFrames = Math.round((audioDurationMs / 1_000) * fps); // 360

  const dirtyCaptions: V2Caption[] = [
    { text: "### **เริ่มคลิป** ให้ดึงดูดใจทันที...", startMs: 0, endMs: 1_800, tag: "hook" },
    { text: "สมัยก่อนทุกห้องเรียนมีเพื่อนคนหนึ่ง", startMs: 1_800, endMs: 4_200, tag: "body" },
    { text: "__เทคนิค__ การวางซับไตเติลให้คนอ่านง่าย\nนะ", startMs: 4_200, endMs: 6_600, tag: "body" },
    { text: "คำที \u0E48เว้นวรรค  ซ้อนและเ รียนรู้ `AI`...", startMs: 6_600, endMs: 9_000, tag: "body" },
    { text: "สั้นมาก", startMs: 9_000, endMs: 9_240, tag: "body" }, // 240ms flash!
    { text: "ลองนำไปปรับใช้กับคลิปคุณได้เลย", startMs: 9_600, endMs: 11_800, tag: "cta" },
  ];

  // 5a. Prove the dirty payload ACTUALLY triggers all 4 production defect classes in lintClipSample()
  const rawDirtySample: ClipAuditSample = {
    rawId: "hero154_before_dirty",
    fps,
    subtitleCardMode: "sentence",
    subtitleSize: 80,
    subtitleVerticalPos: 82,
    audioDurationMs,
    renderConfig: {
      durationInFrames,
      bgmFile: "/music/lofi.mp3",
      bgmVolume: 0.16,
      bgmDuckSegments: [{ startMs: 0, endMs: 11_800 }],
      subtitleHighlightKeywords: true,
      subtitleStatCards: true,
      sfxMode: "subtle",
      headlineHook: {
        enabled: true,
        headline: "**3 เทคนิค** ทำคลิปให้คนดูจบ...",
        durationMs: 3_000,
        preset: "banner",
        topPercent: 20,
      },
      keywordPopups: dirtyCaptions.map((c) => ({
        text: c.text,
        start: Math.round((c.startMs / 1_000) * fps),
        end: Math.round((c.endMs / 1_000) * fps),
        size: 80,
        color: "#FFFFFF",
        isHighlight: c.tag === "hook",
      })),
      bgVideos: [
        { src: "https://cdn.pexels.com/video/101.mp4", start: 0, end: 4.0, relevanceScore: 4, provider: "pexels" },
        { src: "motion://stat-spotlight", start: 4.0, end: 8.0, relevanceScore: 5, provider: "motion" },
        { src: "https://cdn.pexels.com/video/102.mp4", start: 8.0, end: 12.0, relevanceScore: 4, provider: "pexels" },
      ],
    },
  };
  const beforeLint = lintClipSample(rawDirtySample);
  const beforeCodes = new Set(beforeLint.defects.map((d) => d.code));
  check(
    "RED baseline: dirty clip triggers markdown_leakage, thai_widow_line, thai_spacing_anomaly, and card_flash",
    beforeCodes.has("markdown_leakage")
      && beforeCodes.has("thai_widow_line")
      && beforeCodes.has("thai_spacing_anomaly")
      && beforeCodes.has("card_flash"),
    `got codes: ${[...beforeCodes].join(", ")}`,
  );

  const sharedHook = normalizeHeadlineHook(
    {
      enabled: true,
      headline: "**3 เทคนิค** ทำคลิปให้คนดูจบ...",
      durationMs: 3_000,
      preset: "banner",
      topPercent: 20,
    },
    audioDurationMs,
    82,
  )!;
  const sharedEnv = {
    bgmFile: "/music/lofi.mp3",
    bgmVolume: 0.16,
    bgmDuckSegments: [{ startMs: 0, endMs: 11_800 }],
    subtitleHighlightKeywords: true,
    subtitleStatCards: true,
    sfxMode: "subtle",
    bgVideos: [
      { src: "https://cdn.pexels.com/video/101.mp4", start: 0, end: 4.0, relevanceScore: 4, provider: "pexels" },
      { src: "motion://stat-spotlight", start: 4.0, end: 8.0, relevanceScore: 5, provider: "motion" },
      { src: "https://cdn.pexels.com/video/102.mp4", start: 8.0, end: 12.0, relevanceScore: 4, provider: "pexels" },
    ],
  };

  // 5b. Web Editor v2 path (buildV2BurnConfig)
  const webV2Burn = buildV2BurnConfig(
    "/api/renders/base.mp4",
    dirtyCaptions,
    audioDurationMs,
    DEFAULT_V2_SUB,
    fps,
    {},
    undefined,
    undefined,
    sharedHook,
    0,
    "subtle",
  );
  const webV2Lint = lintClipSample({
    rawId: "hero154_after_web_v2",
    fps,
    subtitleCardMode: "sentence",
    subtitleSize: 80,
    subtitleVerticalPos: 82,
    audioDurationMs,
    renderConfig: { ...webV2Burn, ...sharedEnv },
  });
  check(
    "GREEN (Web Editor v2 buildV2BurnConfig): lintClipSample() reports ZERO defects",
    webV2Lint.defects.length === 0,
    JSON.stringify(webV2Lint.defects),
  );

  // 5c. MCP / Story Film path (buildBurnConfig -> buildHeroSubtitleOverlayConfig)
  const mcpBurn = buildBurnConfig(
    "/api/renders/base.mp4",
    dirtyCaptions.map((c) => ({ ...c, tag: c.tag ?? "body" })),
    audioDurationMs,
    v2SubConfigToHeroDesign(DEFAULT_V2_SUB),
    fps,
    sharedHook,
    "subtle",
  );
  const mcpLint = lintClipSample({
    rawId: "hero154_after_mcp",
    fps,
    subtitleCardMode: "sentence",
    subtitleSize: 80,
    subtitleVerticalPos: 82,
    audioDurationMs,
    renderConfig: { ...mcpBurn, ...sharedEnv },
  });
  check(
    "GREEN (MCP buildBurnConfig / buildHeroSubtitleOverlayConfig): lintClipSample() reports ZERO defects",
    mcpLint.defects.length === 0,
    JSON.stringify(mcpLint.defects),
  );

  // 5d. Legacy generate-config path (buildKeywordPopups)
  const legacyPopups = buildKeywordPopups(dirtyCaptions, {
    fps,
    durationInFrames,
    subtitleSize: 80,
    primaryColor: "#FFFFFF",
    accentColor: "#FFE500",
    subtitleStylePreset: "stroke",
    subtitlePosition: 82,
    subtitleFontWeight: 900,
  });
  const legacyLint = lintClipSample({
    rawId: "hero154_after_legacy",
    fps,
    subtitleCardMode: "sentence",
    subtitleSize: 80,
    subtitleVerticalPos: 82,
    audioDurationMs,
    renderConfig: {
      durationInFrames,
      headlineHook: sharedHook,
      keywordPopups: legacyPopups,
      ...sharedEnv,
    },
  });
  check(
    "GREEN (generate-config buildKeywordPopups): lintClipSample() reports ZERO defects",
    legacyLint.defects.length === 0,
    JSON.stringify(legacyLint.defects),
  );

  // 5e. Server render boundary safety net (sanitizeSubtitleOverlayPopups) on raw dirty payload
  const boundaryPopups = sanitizeSubtitleOverlayPopups(
    rawDirtySample.renderConfig!.keywordPopups as Record<string, unknown>[],
    durationInFrames,
    fps,
  );
  const boundaryLint = lintClipSample({
    rawId: "hero154_after_render_boundary",
    fps,
    subtitleCardMode: "sentence",
    subtitleSize: 80,
    subtitleVerticalPos: 82,
    audioDurationMs,
    renderConfig: {
      durationInFrames,
      headlineHook: sharedHook,
      keywordPopups: boundaryPopups,
      ...sharedEnv,
    },
  });
  check(
    "GREEN (/api/videos/render boundary sanitizeSubtitleOverlayPopups): lintClipSample() reports ZERO defects",
    boundaryLint.defects.length === 0,
    JSON.stringify(boundaryLint.defects),
  );

  // Confirm every popup duration is >= CARD_FLASH_MIN_MS (400ms) across all 4 paths
  for (const [name, popups] of [
    ["Web v2", webV2Burn.keywordPopups],
    ["MCP", mcpBurn.keywordPopups],
    ["Legacy", legacyPopups],
    ["Render boundary", boundaryPopups as Array<{ start: number; end: number }>],
  ] as const) {
    const minDurMs = Math.min(
      ...popups.map((p) => Math.round((p.end / fps) * 1000) - Math.round((p.start / fps) * 1000)),
    );
    check(
      `${name}: minimum popup duration is ${minDurMs}ms (>= ${CARD_FLASH_MIN_MS}ms)`,
      minDurMs >= CARD_FLASH_MIN_MS,
    );
  }
}

// ── 6. The longest text a render request may carry, and an accent that is no colour ──
{
  const sentence = "วันนี้เราจะมาดูวิธีลดน้ำหนักแบบง่ายๆที่ทำได้ทุกวันโดยไม่ต้องอดอาหารและคอมเมนต์ในYouTubeShortsปี2569ราคา1,500บาท";
  const endless = Array.from({ length: 20 }, (_, i) => ({
    text: `${sentence.slice(i)}${sentence.repeat(50)}`.slice(0, 4_990), start: i * 30, end: i * 30 + 30, size: 80, words: [],
  }));
  for (const look of [undefined, 2]) {
    const from = performance.now();
    const cleaned = sanitizeSubtitleOverlayPopups(endless, 600, 30, undefined, { look });
    const ms = Math.round(performance.now() - from);
    check(`20 captions of 5,000 letters do not hold the server (look ${look})`, ms < 15_000, `${ms} ms`);
    check(
      `their letters stay (look ${look})`,
      cleaned.every((popup, i) => popup.text.replace(/\s/gu, "") === endless[i].text.replace(/\s/gu, "")),
    );
  }

  // One long run inside a word, and thousands of captions that each move the next one.
  for (const run of [".", "…", "*", " ", "ๆ"]) {
    const from = performance.now();
    sanitizeSubtitleOverlayPopups([{ text: "ก", start: 0, end: 30, size: 80, words: [{ word: `ก${run.repeat(80_000)}ข`, startFrame: 0, endFrame: 30 }] }], 30, 30, undefined, { look: 2 });
    const ms = Math.round(performance.now() - from);
    check(`a run of 80,000 "${run}" in a word does not hold the server`, ms < 5_000, `${ms} ms`);
  }
  const words = Array.from({ length: 45 }, (_, i) => ({ word: "ก", startFrame: i, endFrame: i + 1 }));
  const crowd = Array.from({ length: 8_000 }, (_, i) => ({ text: "ก", start: i * 4, end: i * 4 + 4, size: 80, words }));
  const start = performance.now();
  smoothFlashPopupTimings(crowd, 200_000, 30);
  const crowdMs = Math.round(performance.now() - start);
  check("8,000 short captions full of words do not hold the server", crowdMs < 6_000, `${crowdMs} ms`);

  // A caption that is moved more than once keeps its words inside itself, as before.
  const timed = (...spans: [number, number][]) => spans.map(([startFrame, endFrame]) => ({ word: "ก", startFrame, endFrame }));
  const moved = smoothFlashPopupTimings([
    { text: "ก", size: 80, start: 0, end: 4, words: timed([0, 4]) },
    { text: "ก", size: 80, start: 4, end: 9, words: timed([4, 6], [6, 9]) },
    { text: "ก", size: 80, start: 9, end: 30, words: timed([9, 15], [28, 30]) },
    { text: "ก", size: 80, start: 30, end: 33, words: timed([30, 33]) },
    { text: "ก", size: 80, start: 33, end: 37, words: timed([33, 34], [36, 37]) },
    { text: "ก", size: 80, start: 37, end: 60, words: timed([37, 50], [59, 60]) },
  ], 60, 30).map((card) => [card.start, card.end, ...card.words.map((word) => `${word.startFrame}-${word.endFrame}`)].join(" "));
  check(
    "captions moved more than once keep the times they always got",
    moved.join(" | ") === "0 12 0-4 | 12 24 12-13 12-13 | 24 36 24-25 28-30 | 36 44 36-37 | 44 48 44-45 44-45 | 48 60 48-50 59-60",
    moved.join(" | "),
  );

  const opened: string[] = [];
  const presets = ["stroke", "plain", "shadow", "box", "box-rounded", "glow", "outline-only", "bold-shadow", "karaoke-box", "pop-outline",
    "classic-yellow", "hormozi", "beast", "box-white", "box-yellow", "retro", "sharp-outline", "news", "karaoke", "typewriter"] as const;
  const effects = ["pop", "bounce", "fade", "quick", "glow-pulse", "slide", "flip", "highlight", "karaoke", "typewriter"] as const;
  for (const look of [undefined, 2] as const) for (const preset of presets) for (const effect of effects) for (const frame of [0, 12, 40]) {
    const markup = renderToStaticMarkup(renderSubtitle(
      "วันนี้ลด 50% ทุกร้าน", "#FFFFFF", 80, true, preset, "Kanit", 900, frame, 60, effect,
      "url(http://127.0.0.1:1/x.png)", { look, shadow: true, pointNumber: 3 },
    ));
    if (/[;"](?:background|background-image|border-image|mask[a-z-]*|filter|cursor|content):[^;"]*url\(/u.test(markup)) opened.push(`${look}/${preset}/${effect}/${frame}`);
  }
  check("an accent that is an address is never put where a browser would open it", opened.length === 0, opened.join(", "));
}

console.log(`\n✅ ALL ${passed} HERO-154 SUBTITLE TYPOGRAPHY CHECKS PASSED!`);
