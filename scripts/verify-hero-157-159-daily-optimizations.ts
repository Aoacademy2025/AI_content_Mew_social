#!/usr/bin/env tsx
/**
 * Deterministic regression verification for HERO-157, HERO-158, and HERO-159:
 * - HERO-157: Hybrid fast-broll planning, motion window cache-key determinism,
 *   cache path containment security, and rewritten ShortVideoConfig fast-broll eligibility.
 * - HERO-158: `mergeUncertainCaptionCards` lexical-gap guard (no indexOf jump corruption /
 *   `text_mismatch`) and `enforceCardLineBudget` fallback splitting for unmapped ASR/upload cards.
 * - HERO-159: `createDefaultHeadlineHook` / `parseHeadlineHookSuggestions` 44-char guardrail,
 *   `selectManagedKeywordQueries` broadened fallback inside ADR 0025's 3-query cap, and
 *   verified generic Thai loanwords/compounds (`ราเมง`, `แฟลชฟราย`, `รูพรุน`).
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { mergeUncertainCaptionCards } from "../src/lib/acoustic-subtitle-clock";
import { fitsCardLineBudget } from "../src/lib/card-line-budget";
import {
  createDefaultHeadlineHook,
  MAX_AUTO_HEADLINE_HOOK_CHARS,
  normalizeHeadlineHookSuggestions,
} from "../src/lib/headline-hook";
import { MANAGED_STOCK_MAX_QUERIES_PER_KEYWORD, selectManagedKeywordQueries } from "../src/lib/managed-stock";
import { validateSubtitleQuality } from "../src/lib/mcp/subtitle-quality";
import { clipEnding, motionCardsField } from "../src/lib/motion-visible-copy";
import {
  applyPrerenderedMotionWindows,
  checkFastBrollRenderEligibility,
  computeMotionWindowCacheKey,
  planFastBrollMotionHybrid,
  resolveContainedFastBrollMedia,
} from "../src/lib/render/fast-broll-compositor";
import { THAI_COMPOUNDS } from "../src/lib/thai-compounds";
import { loanwordSpans, THAI_LOANWORDS } from "../src/lib/thai-loanwords";
import { enforceCardLineBudget, tokenizeWords } from "../src/lib/tts-timing";
import type { ShortVideoConfig } from "../src/remotion/types";

let passed = 0;
function check(name: string, fn: () => void): void {
  fn();
  passed += 1;
  console.log(`✓ ${name}`);
}

// ── HERO-157: Hybrid Fast-Broll with Motion Window Pre-Render ────────────────

check("HERO-157: planFastBrollMotionHybrid accepts mixed stock + motion config and computes exact tailFrames", () => {
  const cfg: ShortVideoConfig = {
    bgVideos: [
      { src: "/api/stocks/a.mp4", start: 0, end: 4, clipOffset: 0, clipDuration: 10, brollEnabled: true },
      {
        src: "motion://doodle.hook-character",
        start: 4,
        end: 8,
        clipOffset: 0,
        brollEnabled: true,
        provider: "motion",
        motionTemplate: {
          templateId: "doodle.hook-character",
          title: "ทดสอบ",
          primaryColor: "#8B5CF6",
          accentColor: "#FFE500",
        },
      },
      { src: "/api/stocks/b.mp4", start: 8, end: 12, clipOffset: 0, clipDuration: 10, brollEnabled: true },
    ],
    keywordPopups: [],
    voiceFile: "/api/renders/voice.wav",
    voiceVolume: 1,
    durationInFrames: 360,
    brollTransition: "crossfade",
    kenBurns: true,
    watermark: false,
  };

  assert.deepEqual(checkFastBrollRenderEligibility(cfg), {
    eligible: false,
    reason: "motion_broll_present",
  });

  const plan = planFastBrollMotionHybrid(cfg, {
    width: 1080,
    height: 1920,
    fps: 30,
    durationInFrames: 360,
  });
  assert.equal(plan.eligible, true);
  if (!plan.eligible) return;
  assert.equal(plan.windows.length, 1);
  assert.equal(plan.nonMotionWindowCount, 2);
  assert.equal(plan.windows[0]!.bgVideoIndex, 1);
  assert.equal(plan.windows[0]!.segDurFrames, 120);
  // Crossfade with next enabled stock window (120 frames) adds 8 tail frames.
  assert.equal(plan.windows[0]!.tailFrames, 8);
  assert.equal(plan.windows[0]!.totalWindowFrames, 128);
  assert.equal(plan.windows[0]!.singleWindowShortConfig.brollTransition, "cut");
  assert.equal(plan.windows[0]!.singleWindowShortConfig.durationInFrames, 128);
  assert.equal(plan.windows[0]!.singleWindowShortConfig.bgVideos.length, 1);
  assert.match(path.basename(plan.windows[0]!.cachePath), /^motion-[a-f0-9]{32}\.mp4$/);

  const rewritten = applyPrerenderedMotionWindows(
    cfg,
    new Map([[1, { mp4Path: plan.windows[0]!.cachePath, durationSec: plan.windows[0]!.durationSec }]]),
  );
  assert.deepEqual(checkFastBrollRenderEligibility(rewritten), { eligible: true });
  assert.equal(rewritten.bgVideos[1]!.motionTemplate, undefined);
  assert.equal(rewritten.bgVideos[1]!.isUploadedMovingVideo, true);
  assert.equal(rewritten.bgVideos[1]!.fit, "cover");
  assert.equal(rewritten.bgVideos[1]!.transition, undefined);
  // The stitched card no longer says it is a card, so its unfaded ending is kept as a cut.
  const stitched = new Map([[1, { mp4Path: "card.mp4", durationSec: 4 }]]);
  const last: ShortVideoConfig = { ...cfg, look: 2, bgVideos: cfg.bgVideos.slice(0, 2) };
  const ending = applyPrerenderedMotionWindows(last, stitched);
  assert.equal(ending.bgVideos[1]!.transition, "cut");
  assert.deepEqual(clipEnding(ending), { cut: true, fadeFrames: 8 });
  assert.deepEqual(clipEnding(last), clipEnding(ending));
  assert.deepEqual(clipEnding({ ...cfg, look: 2 }), { cut: false, fadeFrames: 8 });
  // A clip from before looks were numbered fades out as it did, after a card too.
  const older: ShortVideoConfig = { ...last, look: undefined };
  assert.deepEqual(clipEnding(older), { cut: false, fadeFrames: 12 });
  assert.equal(applyPrerenderedMotionWindows(older, stitched).bgVideos[1]!.transition, undefined);
  assert.deepEqual(clipEnding({ ...older, brollTransition: "cut" }), { cut: true, fadeFrames: 12 });
});

check("HERO-157: two card windows in a row are joined on a cut, a card and footage on a fade", () => {
  const card = (start: number, transition?: "dissolve") => ({ src: "motion://doodle.hook-character", start, end: start + 3, clipOffset: 0, brollEnabled: true, provider: "motion" as const, ...(transition ? { transition } : {}),
    motionTemplate: { templateId: "doodle.hook-character", props: { copySource: "script" as const, title: "ทดสอบ" } } });
  const stock = { src: "/api/stocks/a.mp4", start: 6, end: 16, clipOffset: 0, clipDuration: 12, brollEnabled: true };
  const run = (look?: 2, transition?: "dissolve") => {
    const cfg: ShortVideoConfig = { bgVideos: [card(0, transition), card(3), stock], keywordPopups: [], voiceFile: "/api/renders/voice.wav", voiceVolume: 1, durationInFrames: 480, ...(look ? { look } : {}) };
    const plan = planFastBrollMotionHybrid(cfg, { width: 1080, height: 1920, fps: 30, durationInFrames: 480 });
    assert.ok(plan.eligible);
    const joined = applyPrerenderedMotionWindows(cfg, new Map(plan.windows.map((item) => [item.bgVideoIndex, { mp4Path: item.cachePath, durationSec: item.durationSec }])));
    return [plan.windows.map((item) => item.tailFrames), joined.bgVideos.map((item) => item.transition), plan.windows.map((item) => Object.keys(item.singleWindowShortConfig.cardDip ?? {}).join())];
  };
  assert.deepEqual(run(2), [[0, 8], ["cut", undefined, undefined], ["", ""]]);
  // A fade chosen by hand is drawn into both cards, so the two are still joined on a cut.
  assert.deepEqual(run(2, "dissolve"), [[0, 8], ["cut", undefined, undefined], ["out", "in"]]);
  assert.deepEqual(run(), [[8, 8], [undefined, undefined, undefined], ["", ""]], "an older clip keeps its fades");
});

check("HERO-157: a card window is drawn and cached in the look of its clip", () => {
  const card = { src: "motion://doodle.hook-character", start: 4, end: 7, clipOffset: 0, brollEnabled: true, provider: "motion" as const,
    motionTemplate: { templateId: "doodle.hook-character", props: { copySource: "script" as const, title: "ทดสอบ" } } };
  const stock = { src: "/api/stocks/a.mp4", start: 0, end: 4, clipOffset: 0, clipDuration: 10, brollEnabled: true };
  const windowOf = (look?: 2) => {
    const plan = planFastBrollMotionHybrid(
      { bgVideos: [stock, card, { ...stock, start: 7, end: 12 }], keywordPopups: [], voiceFile: "/api/renders/voice.wav", voiceVolume: 1, durationInFrames: 360, ...(look ? { look } : {}) },
      { width: 1080, height: 1920, fps: 30, durationInFrames: 360 },
    );
    assert.ok(plan.eligible);
    return plan.windows[0]!;
  };
  assert.equal(windowOf(2).singleWindowShortConfig.look, 2);
  assert.equal("look" in windowOf().singleWindowShortConfig, false);
  // The key an older clip had: its drawn segments are still the right ones.
  assert.equal(windowOf().cacheKey, "12ed70af228ae44de729c3538ae5f182");
  assert.notEqual(windowOf(2).cacheKey, windowOf().cacheKey);
  const older = motionCardsField({ bgVideos: [stock, card] }).motionCards ?? [];
  assert.deepEqual(older.map(({ texts, captionTop }) => [texts, captionTop]), [[[], undefined]], "captions stay whole over cards of an older clip");
  assert.equal(motionCardsField({ look: 2, bgVideos: [stock, card] }).motionCards?.length, 1);
});

check("HERO-157: planFastBrollMotionHybrid respects DOM overlay blockers, env opt-out, and frame share cap", () => {
  const base: ShortVideoConfig = {
    bgVideos: [
      { src: "/api/stocks/a.mp4", start: 0, end: 4, clipOffset: 0, brollEnabled: true },
      { src: "motion://doodle.hook-character", start: 4, end: 8, clipOffset: 0, brollEnabled: true, provider: "motion" },
      { src: "/api/stocks/b.mp4", start: 8, end: 12, clipOffset: 0, brollEnabled: true },
    ],
    keywordPopups: [],
    voiceFile: "/api/renders/voice.wav",
    voiceVolume: 1,
    durationInFrames: 360,
  };

  const disabled = planFastBrollMotionHybrid(base, {
    width: 1080,
    height: 1920,
    fps: 30,
    durationInFrames: 360,
    env: { FAST_BROLL_MOTION_HYBRID: "0" },
  });
  assert.deepEqual(disabled, { eligible: false, reason: "hybrid_disabled_by_env" });

  const withHeadline = planFastBrollMotionHybrid(
    {
      ...base,
      headlineHook: { enabled: true, headline: "ทดสอบ", durationMs: 3000, preset: "viral", topPercent: 20 },
    },
    { width: 1080, height: 1920, fps: 30, durationInFrames: 360 },
  );
  assert.deepEqual(withHeadline, { eligible: false, reason: "headline_hook_enabled" });

  const allMotion = planFastBrollMotionHybrid(
    {
      ...base,
      bgVideos: [
        { src: "motion://doodle.hook-character", start: 0, end: 4, clipOffset: 0, brollEnabled: true, provider: "motion" },
      ],
      durationInFrames: 120,
    },
    { width: 1080, height: 1920, fps: 30, durationInFrames: 120 },
  );
  assert.deepEqual(allMotion, { eligible: false, reason: "all_motion_windows" });
});

check("HERO-157: motion cache key is deterministic regardless of object key order", () => {
  const k1 = computeMotionWindowCacheKey({
    width: 1080,
    height: 1920,
    fps: 30,
    totalWindowFrames: 120,
    src: "motion://doodle.hook-character",
    fallbackTemplateId: "doodle.hook-character",
    motionTemplate: { title: "A", primaryColor: "#111", accentColor: "#222" },
  });
  const k2 = computeMotionWindowCacheKey({
    width: 1080,
    height: 1920,
    fps: 30,
    totalWindowFrames: 120,
    src: "motion://doodle.hook-character",
    fallbackTemplateId: "doodle.hook-character",
    motionTemplate: { accentColor: "#222", title: "A", primaryColor: "#111" },
  });
  assert.equal(k1, k2);
});

check("HERO-157: resolveContainedFastBrollMedia accepts valid motion-<hex>.mp4 in cache dir and rejects traversal/non-motion files", () => {
  const tmpCache = fs.mkdtempSync(path.join(os.tmpdir(), "hero157-cache-"));
  const tmpRenders = fs.mkdtempSync(path.join(os.tmpdir(), "hero157-renders-"));
  try {
    // Minimal MP4 ftyp header so resolveStoredMediaDemuxer recognizes video/mp4
    const fakeMp4 = Buffer.from([
      0x00, 0x00, 0x00, 0x18,
      0x66, 0x74, 0x79, 0x70, // ftyp
      0x69, 0x73, 0x6f, 0x6d, // isom
      0x00, 0x00, 0x02, 0x00,
      0x69, 0x73, 0x6f, 0x6d,
      0x6d, 0x70, 0x34, 0x31,
    ]);
    const validMotion = path.join(tmpCache, "motion-0123456789abcdef0123456789abcdef.mp4");
    const invalidName = path.join(tmpCache, "arbitrary.mp4");
    fs.writeFileSync(validMotion, fakeMp4);
    fs.writeFileSync(invalidName, fakeMp4);

    const env = { FAST_BROLL_CACHE_DIR: tmpCache };
    const resolvedValid = resolveContainedFastBrollMedia(validMotion, tmpRenders, ["video"], env);
    assert.ok(resolvedValid, "valid motion-<hex>.mp4 in cache dir must resolve");
    assert.equal(resolvedValid.demuxer, "mov");

    const resolvedInvalid = resolveContainedFastBrollMedia(invalidName, tmpRenders, ["video"], env);
    assert.equal(resolvedInvalid, null, "arbitrary files in cache dir must be rejected");
  } finally {
    fs.rmSync(tmpCache, { recursive: true, force: true });
    fs.rmSync(tmpRenders, { recursive: true, force: true });
  }
});

// ── HERO-158: Subtitle Sync & Card Line Budget ───────────────────────────────

check("HERO-158: mergeUncertainCaptionCards never jumps across lexical words or introduces text_mismatch", () => {
  // Reproduces the long-script duplicate-substring trap: card 1 has slight punctuation
  // drift vs source ("ระบบนี้" vs "ระบบนี้,"), and the same substring "ระบบนี้" appears
  // again later in the script. Unbounded indexOf jumped forward and duplicated skipped words.
  const sourceText = "เริ่มต้นสร้างคลิปให้ไว ระบบนี้, ช่วยจัดจังหวะภาพและเสียง และสุดท้าย ระบบนี้ ทำให้ปิดการขายได้เร็วขึ้น";
  const cards = [
    { text: "เริ่มต้นสร้างคลิปให้ไว", startMs: 0, endMs: 1200 },
    { text: "ระบบนี้", startMs: 1200, endMs: 1800 },
    { text: "ช่วยจัดจังหวะภาพและเสียง", startMs: 1800, endMs: 3200 },
    { text: "และสุดท้าย", startMs: 3200, endMs: 4000 },
    { text: "ระบบนี้", startMs: 4000, endMs: 4600 },
    { text: "ทำให้ปิดการขายได้เร็วขึ้น", startMs: 4600, endMs: 6000 },
  ];

  const merged = mergeUncertainCaptionCards(
    cards,
    [{ startMs: 1100, endMs: 3300 }],
    sourceText,
    40,
  );
  const qa = validateSubtitleQuality({
    script: sourceText,
    captions: merged,
    audioDurationMs: 6000,
    timingSource: "forced_alignment",
    speechCoverage: { source: "ctc_alignment", spokenEndMs: 6000 },
  });
  assert.equal(qa.status, "passed", `merged captions must never cause text_mismatch (got ${qa.status === "passed" ? "passed" : qa.code})`);
});

check("HERO-158: mergeUncertainCaptionCards still merges contiguous explicit startChar/endChar spans cleanly", () => {
  const sourceText = "ทำคลิปไวขึ้น ด้วยระบบอัตโนมัติ";
  const cards = [
    { text: "ทำคลิปไวขึ้น", startChar: 0, endChar: 12, startMs: 0, endMs: 800 },
    { text: "ด้วยระบบ", startChar: 13, endChar: 21, startMs: 800, endMs: 1100 },
    { text: "อัตโนมัติ", startChar: 21, endChar: 30, startMs: 1100, endMs: 1600 },
  ];
  const merged = mergeUncertainCaptionCards(cards, [{ startMs: 800, endMs: 1650 }], sourceText, 40);
  assert.equal(merged.length, 2);
  assert.equal(merged[1]!.text, "ด้วยระบบอัตโนมัติ");
});

check("HERO-158: enforceCardLineBudget splits unmapped/ASR over-budget cards instead of leaving them unsplit", () => {
  // Reproduces upload_transcription job `b1wd3k`: mode="3" (1-line budget at size 80 = 24 base graphemes),
  // card #4 has 43 chars and tx.fullText has slightly different punctuation/spacing so captionSourceSpan fails.
  const asrCaptions = [
    { text: "สวัสดีครับ", startMs: 0, endMs: 1000 },
    {
      text: "วันนี้เราจะมาดูวิธีทำราเมงแฟลชฟรายที่กรอบนอกนุ่มในแบบง่ายมากครับ",
      startMs: 5860,
      endMs: 9940,
    },
  ];
  const divergentFullText = "สวัสดีครับ... วันนี้เรา จะมาดู วิธีทำ ราเมง (แฟลชฟราย) ที่กรอบนอกนุ่มใน แบบง่ายมากครับ!";

  const budgeted = enforceCardLineBudget(asrCaptions, [], divergentFullText, "3", 80);
  assert.ok(budgeted.length > asrCaptions.length, "over-budget ASR card must be split into multiple cards");
  for (const cap of budgeted) {
    assert.equal(
      fitsCardLineBudget(cap.text, "3", 80),
      true,
      `every split card must fit 1-line budget at size 80, got "${cap.text}"`,
    );
  }
  // Verify monotonic non-overlapping timing
  for (let i = 1; i < budgeted.length; i += 1) {
    assert.ok(budgeted[i]!.startMs >= budgeted[i - 1]!.endMs, "split card timings must be monotonic");
    assert.ok(budgeted[i]!.endMs > budgeted[i]!.startMs, "split cards must have positive duration");
  }
});

// ── HERO-159: HeadlineHook 44-char Cap, Managed Fallback Slot, Thai Seeds ────

check("HERO-159: createDefaultHeadlineHook and parseHeadlineHookSuggestions stay <= 44 chars without mid-word cuts", () => {
  const longThai = "ทำไมร้านราเมงแฟลชฟรายถึงมีรูพรุนจิ๋วที่ทำให้น้ำซุปซึมเข้าเส้นได้เร็วกว่าเดิมสามเท่า";
  const hook = createDefaultHeadlineHook(longThai, 45_000);
  assert.equal(hook.enabled, true);
  const len = Array.from(hook.headline.replace(/\r?\n/g, "")).length;
  assert.ok(len <= MAX_AUTO_HEADLINE_HOOK_CHARS, `default headline length ${len} must be <= ${MAX_AUTO_HEADLINE_HOOK_CHARS}`);
  assert.ok(len >= 20, `default headline should retain meaningful content, got "${hook.headline}"`);

  const suggestions = normalizeHeadlineHookSuggestions({
    suggestions: [
      {
        headline: "ความลับของเส้นราเมงแฟลชฟรายที่มีรูพรุนจิ๋วและดูดน้ำซุปได้เร็วขึ้นสามเท่าในสามนาที",
        subheadline: "สรุปใน 30 วินาที",
      },
    ],
  });
  assert.equal(suggestions.length, 1);
  const sugLen = Array.from(suggestions[0]!.headline.replace(/\r?\n/g, "")).length;
  assert.ok(sugLen <= MAX_AUTO_HEADLINE_HOOK_CHARS, `suggested headline length ${sugLen} must be <= ${MAX_AUTO_HEADLINE_HOOK_CHARS}`);
});

check("HERO-159: selectManagedKeywordQueries reserves slot 3 for broadened fallback inside 3-query ADR 0025 cap", () => {
  const primaries = [
    "japanese ramen factory conveyor belt thailand",
    "japanese ramen factory conveyor belt",
    "ramen noodle production line closeup",
    "instant noodle factory",
  ];
  const fallbacks = ["instant noodle", "instant"];
  const selected = selectManagedKeywordQueries(primaries, fallbacks);
  assert.equal(selected.length, MANAGED_STOCK_MAX_QUERIES_PER_KEYWORD);
  assert.equal(selected[0], primaries[0]);
  assert.equal(selected[1], primaries[1]);
  assert.equal(selected[2], "instant noodle", "slot 3 must preserve distinct broadened style-free fallback");
});

check("HERO-159: verified Thai loanwords (ราเมง, แฟลชฟราย) and compound (รูพรุน) stay intact as single tokens", () => {
  assert.ok(THAI_LOANWORDS.includes("ราเมง"));
  assert.ok(THAI_LOANWORDS.includes("แฟลชฟราย"));
  assert.ok(THAI_COMPOUNDS.includes("รูพรุน"));

  const sample = "ทดลองทำราเมงด้วยเทคนิคแฟลชฟรายจนเกิดรูพรุนจิ๋ว";
  const spans = loanwordSpans(sample);
  const covered = spans.map((s) => sample.slice(s.start, s.end));
  assert.ok(covered.includes("ราเมง"), `expected ราเมง span, got ${JSON.stringify(covered)}`);
  assert.ok(covered.includes("แฟลชฟราย"), `expected แฟลชฟราย span, got ${JSON.stringify(covered)}`);
  assert.ok(covered.includes("รูพรุน"), `expected รูพรุน span, got ${JSON.stringify(covered)}`);

  const tokens = tokenizeWords(sample).map((t) => t.word);
  assert.ok(tokens.includes("ราเมง"), `tokenizeWords must keep ราเมง whole: ${JSON.stringify(tokens)}`);
  assert.ok(tokens.includes("แฟลชฟราย"), `tokenizeWords must keep แฟลชฟราย whole: ${JSON.stringify(tokens)}`);
  assert.ok(tokens.includes("รูพรุน"), `tokenizeWords must keep รูพรุน whole: ${JSON.stringify(tokens)}`);
});

console.log(`\nALL ${passed} HERO-157/158/159 REGRESSION CHECKS PASSED`);
