/**
 * Verification harness for HERO-155:
 *   1. `tailHoldFrames` vs true `subtitle_audio_drift` in `ops-clip-quality-audit.ts`,
 *      plus trailing-card preservation in `buildV2BurnConfig` and `buildHeroSubtitleOverlayConfig`.
 *   2. Gemini TTS acoustic CTC spoken normalization (Markdown, numeric ranges, mixed Thai/Latin,
 *      creator loanwords, tone-mark tolerance, tight-boundary recovery), piecewise-linear
 *      anchoring between CTC-verified boundaries (drift <100ms vs >500ms naive char-rate),
 *      `text_mismatch` Thai Unicode/digit normalization, and promoted high-coverage CTC
 *      provenance (eliminating false `unverified_alignment` / `missing_speech_coverage`).
 *   3. Structured burn/render error classification instead of collapsing concrete failures
 *      (cancelled, FFmpeg exit, missing base file, timeout, disk/OOM, poll failure) into `burn_unknown`.
 *
 * Run: npx tsx scripts/verify-hero-155-subtitle-sync.ts
 */

import "./register-server-only-node.mjs";
import assert from "node:assert/strict";
import { execSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  lintClipSample,
  type ClipAuditSample,
} from "../src/lib/ops-clip-quality-audit";
import {
  DEFAULT_V2_SUB,
  buildV2BurnConfig,
} from "../src/app/(dashboard)/video-editor/_v2/subtitle-style";
import { buildHeroSubtitleOverlayConfig } from "../src/lib/hero-editorial";
import {
  ACOUSTIC_SPOKEN_NORMALIZER_VERSION,
  THAI_CTC_VOCAB_CHARS,
  buildSpokenSpansForAcousticAlignment,
} from "../src/lib/acoustic-spoken-tokens";
import {
  ACOUSTIC_CLOCK_VERSION,
  ACOUSTIC_MODEL_REVISION,
  projectAcousticClock,
  type AcousticCharacter,
} from "../src/lib/acoustic-subtitle-clock";
import { compareSubtitleContentToNarration } from "../src/lib/subtitle-content-contract";
import {
  alignTranscriptWordsToSourceDetailed,
  validateSubtitleQuality,
} from "../src/lib/mcp/subtitle-quality";
import {
  PipelineApiError,
  classifyRenderErrorCode,
  pollRender,
  type PipelineCaller,
} from "../src/lib/mcp/pipeline-client";
import { tokenizeWords } from "../src/lib/tts-timing";

let passed = 0;
function check(label: string, cond: boolean, detail = ""): void {
  if (!cond) {
    throw new Error(`FAIL: ${label}${detail ? ` — ${detail}` : ""}`);
  }
  passed += 1;
  console.log(`✓ ${label}`);
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
}

// ── 1. tailHoldFrames vs subtitle_audio_drift + trailing card safety ─────────

function verifyTailHoldAndTrailingCards() {
  // 1a. Intentional 90f (3.0s) outro hold folded into durationInFrames=540 (18s total, 15s speech)
  //     with last card ending at 445f (14,833ms) MUST NOT flag subtitle_audio_drift.
  const withTailHoldNoAudioMs: ClipAuditSample = {
    rawId: "hero155-tailhold-1",
    fps: 30,
    subtitleCardMode: "sentence",
    subtitleSize: 80,
    renderConfig: {
      durationInFrames: 540, // 450 speech + 90 tailHoldFrames
      tailHoldFrames: 90,
      keywordPopups: [
        { text: "เริ่มคลิปให้ดึงดูดใจทันที", start: 0, end: 150, size: 80 },
        { text: "อธิบายเนื้อหาแบบกระชับชัด", start: 150, end: 300, size: 80 },
        { text: "สรุปปิดท้ายให้จำง่ายครับ", start: 300, end: 445, size: 80 },
      ],
    },
  };
  const resNoAudioMs = lintClipSample(withTailHoldNoAudioMs);
  check(
    "1a. 90f (3s) tailHoldFrames with derived frames is NOT flagged as subtitle_audio_drift",
    !resNoAudioMs.defects.some((d) => d.code === "subtitle_audio_drift"),
    JSON.stringify(resNoAudioMs.defects),
  );

  // 1b. Same clip when caller passes raw total-frames audioDurationMs=18000 (from RenderJob payload)
  const withTailHoldRawTotalMs: ClipAuditSample = {
    ...withTailHoldNoAudioMs,
    rawId: "hero155-tailhold-2",
    audioDurationMs: 18_000,
  };
  const resRawTotal = lintClipSample(withTailHoldRawTotalMs);
  check(
    "1b. 90f tailHoldFrames with raw total audioDurationMs=18000 is NOT flagged as drift",
    !resRawTotal.defects.some((d) => d.code === "subtitle_audio_drift"),
    JSON.stringify(resRawTotal.defects),
  );

  // 1c. Genuine >1.5s early termination WITH tailHoldFrames=90 IS still flagged!
  //     Speech is 15,000ms (540-90=450f), last card ends at 360f (12,000ms) -> 3,000ms early gap.
  const genuineDriftWithTailHold: ClipAuditSample = {
    rawId: "hero155-tailhold-real-drift",
    fps: 30,
    subtitleCardMode: "sentence",
    subtitleSize: 80,
    renderConfig: {
      durationInFrames: 540,
      tailHoldFrames: 90,
      keywordPopups: [
        { text: "เริ่มคลิปให้ดึงดูดใจทันที", start: 0, end: 180, size: 80 },
        { text: "ซับจบเร็วเกินจริงสามวินาที", start: 180, end: 360, size: 80 },
      ],
    },
  };
  const resRealDriftHold = lintClipSample(genuineDriftWithTailHold);
  const driftDefectHold = resRealDriftHold.defects.find((d) => d.code === "subtitle_audio_drift");
  check(
    "1c. genuine 3s early subtitle termination WITH tailHoldFrames=90 IS flagged (metric=3000ms)",
    Boolean(driftDefectHold && driftDefectHold.metric === 3000),
    JSON.stringify(resRealDriftHold.defects),
  );

  // 1d. Genuine >1.5s early termination WITHOUT tailHoldFrames (tailHoldFrames=0) IS flagged!
  const genuineDriftNoHold: ClipAuditSample = {
    rawId: "hero155-no-hold-real-drift",
    fps: 30,
    subtitleCardMode: "sentence",
    subtitleSize: 80,
    renderConfig: {
      durationInFrames: 450,
      tailHoldFrames: 0,
      keywordPopups: [
        { text: "เริ่มคลิปให้ดึงดูดใจทันที", start: 0, end: 180, size: 80 },
        { text: "ซับจบเร็วเกินจริงสามวินาที", start: 180, end: 360, size: 80 },
      ],
    },
  };
  const resNoHold = lintClipSample(genuineDriftNoHold);
  check(
    "1d. genuine >1.5s early termination with tailHoldFrames=0 IS flagged as drift",
    resNoHold.defects.some((d) => d.code === "subtitle_audio_drift" && d.metric === 3000),
    JSON.stringify(resNoHold.defects),
  );

  // 1e. buildV2BurnConfig with tailHoldMs=3000 + lintClipSample round-trip produces zero drift
  const burnCfg = buildV2BurnConfig(
    "/api/renders/base.mp4",
    [
      { text: "เริ่มคลิปให้ดึงดูดใจทันที", startMs: 0, endMs: 4000, tag: "hook" },
      { text: "อธิบายเนื้อหาแบบกระชับชัด", startMs: 4000, endMs: 8000, tag: "body" },
      { text: "สรุปปิดท้ายให้จำง่ายครับ", startMs: 8000, endMs: 11_800, tag: "cta" },
    ],
    12_000,
    DEFAULT_V2_SUB,
    30,
    {},
    undefined,
    undefined,
    undefined,
    3000,
  );
  assert.equal(burnCfg.tailHoldFrames, 90);
  assert.equal(burnCfg.durationInFrames, 450); // 360 + 90
  const roundTripLint = lintClipSample({
    rawId: "hero155-roundtrip",
    fps: 30,
    subtitleCardMode: "sentence",
    subtitleSize: DEFAULT_V2_SUB.fontSize,
    renderConfig: burnCfg as unknown as Record<string, unknown>,
  });
  check(
    "1e. buildV2BurnConfig(tailHoldMs=3000) round-trips through lintClipSample with zero drift",
    !roundTripLint.defects.some((d) => d.code === "subtitle_audio_drift"),
    JSON.stringify(roundTripLint.defects),
  );

  // 1f. Trailing card truncation safety: when penultimate card rounds to durationInFrames,
  //     the final card MUST NOT be silently dropped in either buildV2BurnConfig or buildHeroSubtitleOverlayConfig.
  const tightTailCaptions = [
    { text: "การ์ดแรก", startMs: 0, endMs: 2000, tag: "hook" as const },
    { text: "การ์ดรองสุดท้าย", startMs: 2000, endMs: 2995, tag: "body" as const },
    { text: "การ์ดสุดท้ายห้ามหาย", startMs: 2995, endMs: 3000, tag: "cta" as const },
  ];
  const v2Tight = buildV2BurnConfig("/api/renders/base.mp4", tightTailCaptions, 3000, DEFAULT_V2_SUB, 30);
  check(
    "1f. buildV2BurnConfig never drops a trailing card at frame-rounding boundary",
    v2Tight.keywordPopups.length === 3
      && v2Tight.keywordPopups[2].text === "การ์ดสุดท้ายห้ามหาย"
      && v2Tight.keywordPopups[2].end === 90
      && v2Tight.keywordPopups[2].start >= v2Tight.keywordPopups[1].end,
    JSON.stringify(v2Tight.keywordPopups),
  );
  const heroTight = buildHeroSubtitleOverlayConfig({
    baseVideoUrl: "/api/renders/base.mp4",
    captions: tightTailCaptions,
    durationMs: 3000,
    fps: 30,
    design: {
      fontFamily: "Kanit",
      positionTopPercent: 82,
      fontSize: 80,
      fontWeight: 900,
      color: "#FFFFFF",
      accentColor: "#FFE500",
      stylePreset: "stroke",
      textEffect: "pop",
    },
  });
  check(
    "1g. buildHeroSubtitleOverlayConfig never drops a trailing card at frame-rounding boundary",
    heroTight.keywordPopups.length === 3
      && heroTight.keywordPopups[2].text === "การ์ดสุดท้ายห้ามหาย"
      && heroTight.keywordPopups[2].end === 90
      && heroTight.keywordPopups[2].start >= heroTight.keywordPopups[1].end,
    JSON.stringify(heroTight.keywordPopups),
  );
}

// ── 2. Acoustic spoken normalization, partial CTC anchoring & verification ───

function verifyAcousticNormalizationAndAnchoring() {
  check(
    "2a. ACOUSTIC_SPOKEN_NORMALIZER_VERSION bumped to hero-155-spoken-v2 for cache invalidation",
    ACOUSTIC_SPOKEN_NORMALIZER_VERSION.startsWith("hero-155-spoken-v2:"),
    ACOUSTIC_SPOKEN_NORMALIZER_VERSION,
  );

  // 2b. Realistic Thai Gemini TTS scripts with Markdown, numeric ranges, mixed Thai/English,
  //     and common creator loanwords achieve 100% spoken-Thai CTC coverage.
  const realisticScripts = [
    "วันนี้มาดู **3 เทคนิค** ทำ Content Marketing บน YouTube และ TikTok 30-60 วินาที",
    "ระบบ Workflow + Prompt Engineering ช่วยทำ Script, Hook, และ B-roll เร็วขึ้น 5x",
    "ลองขายOnline แบบ 100K ด้วย Claude และ Gemini สร้าง Vlog เวอร์ชัน v2.5 (beta)",
    "ลูกค้ากรุงเทพฯ เช็ค ROI และ KPI ใน Dashboard ลด 50% เหลือ ฿299",
  ];
  for (const script of realisticScripts) {
    const words = tokenizeWords(script);
    const spans = buildSpokenSpansForAcousticAlignment(script);
    const byStart = new Map(spans.map((sp) => [sp.startChar, sp.spokenThai]));
    const missing = words.filter((w) => !byStart.has(w.startChar)).map((w) => w.word);
    check(
      `2b. 100% CTC spoken coverage on "${script.slice(0, 32)}..."`,
      missing.length === 0 && spans.every((sp) => [...sp.spokenThai].every((ch) => THAI_CTC_VOCAB_CHARS.has(ch))),
      `missing=${JSON.stringify(missing)}`,
    );
  }

  // Verify specific range vs negative sign distinction
  const rangeScript = "คลิปยาว 30-60 วินาที อุณหภูมิ -5 องศา เวอร์ชัน v2.5";
  const rangeSpans = buildSpokenSpansForAcousticAlignment(rangeScript);
  const rangeByWord = new Map(rangeSpans.map((sp) => [rangeScript.slice(sp.startChar, sp.endChar), sp.spokenThai]));
  check(
    "2c. 30-60 expands 60 as ถึงหกสิบ (not ลบหกสิบ), standalone -5 stays ลบห้า, v2.5 is วีสองจุดห้า",
    rangeByWord.get("60") === "ถึงหกสิบ"
      && rangeByWord.get("5") === "ลบห้า"
      && rangeByWord.get("v2.5") === "วีสองจุดห้า",
    JSON.stringify([...rangeByWord.entries()]),
  );

  // 2d. Tone-mark tolerance: short Thai words (ได้ / ไม่ / ต้อง) with strong base chars and
  //     weak tone mark (0.16) verify cleanly instead of dropping clip to `partial`.
  const toneText = "ทำ ได้ ไม่ ต้อง รอ";
  const toneWords = tokenizeWords(toneText);
  const toneSpans = buildSpokenSpansForAcousticAlignment(toneText);
  const toneChars: AcousticCharacter[] = [];
  let tCursor = 150;
  for (const sp of toneSpans) {
    for (const ch of sp.spokenThai) {
      const isTone = /[\u0E47-\u0E4B]/u.test(ch);
      toneChars.push({
        startChar: sp.startChar,
        endChar: sp.endChar,
        startMs: tCursor,
        endMs: tCursor + 45,
        confidence: isTone ? 0.16 : 0.96,
      });
      tCursor += 45;
    }
    tCursor += 25;
  }
  const toneProjected = projectAcousticClock({
    text: toneText,
    baselineWords: toneWords.map((w) => ({ ...w, startMs: 0, endMs: 0 })),
    characters: toneChars,
    audioDurationMs: tCursor + 300,
    spokenSpans: toneSpans,
  });
  check(
    "2d. tone-mark weak peak (0.16) on strong base consonants (>=0.96) verifies all words (status=aligned)",
    Boolean(toneProjected && toneProjected.verifiedWordCount === toneWords.length && toneProjected.uncertainRanges.length === 0),
    JSON.stringify(toneProjected),
  );
  // Weak base chars MUST still be rejected!
  const weakBaseProjected = projectAcousticClock({
    text: toneText,
    baselineWords: toneWords.map((w) => ({ ...w, startMs: 0, endMs: 0 })),
    characters: toneChars.map((c) => ({ ...c, confidence: 0.45 })),
    audioDurationMs: tCursor + 300,
    spokenSpans: toneSpans,
  });
  check(
    "2e. genuinely weak base consonants (0.45) remain rejected (fail-closed)",
    weakBaseProjected === null,
  );

  // 2f. Tight-boundary recovery: unlisted English word sitting between two adjacent CTC-verified
  //     words whose timestamps touch (prev.endMs === next.startMs) MUST NOT return null (`unavailable`).
  const tightText = "ใช้ XyzzifyPro ง่ายมาก";
  const tightWords = tokenizeWords(tightText);
  assert.equal(tightWords.length, 4); // ใช้ | XyzzifyPro | ง่าย | มาก
  const tightSpans = buildSpokenSpansForAcousticAlignment(tightText);
  const tightChars: AcousticCharacter[] = [];
  // Word 0 ("ใช้") spans [200, 500], Word 2 ("ง่าย") starts immediately at 500 -> 0ms gap!
  let cur = 200;
  for (const sp of tightSpans) {
    const step = sp.startChar === tightWords[0].startChar ? 100 : 40;
    for (const _ch of sp.spokenThai) {
      tightChars.push({
        startChar: sp.startChar,
        endChar: sp.endChar,
        startMs: cur,
        endMs: cur + step,
        confidence: 0.97,
      });
      cur += step;
    }
  }
  const tightProjected = projectAcousticClock({
    text: tightText,
    baselineWords: tightWords.map((w) => ({ ...w, startMs: 0, endMs: 0 })),
    characters: tightChars,
    audioDurationMs: cur + 400,
    spokenSpans: tightSpans,
  });
  check(
    "2f. 0ms touching CTC boundaries around an unlisted interior word recover cleanly instead of returning null",
    Boolean(
      tightProjected
      && tightProjected.verifiedWordCount === 3
      && tightProjected.words.every((w, i, a) => w.endMs > w.startMs && (i === 0 || w.startMs >= a[i - 1].endMs)),
    ),
    JSON.stringify(tightProjected),
  );

  // 2g. Piecewise-linear partial CTC anchoring vs naive whole-clip char-rate interpolation on a
  //     realistic non-uniform Gemini TTS Thai fixture (slow hook + pause + fast body + slow CTA).
  //     Proves partial CTC anchoring cuts median drift from >500ms down to <100ms!
  const fixtureText =
    "หยุด ดู คลิป นี้ ก่อน ถ้า คุณ กำลัง ทำ คอนเทนต์ ขาย ของ ออนไลน์ ปี 2026 "
    + "เพราะ วิธี เดิม ที่ ใช้ เวลา ตัด ต่อ นาน สาม ชั่วโมง มัน ช้า เกิน ไป แล้ว "
    + "วัน นี้ ระบบ ใหม่ ช่วย สร้าง วิดีโอ ครบ จบ ภาย ใน ห้า นาที เท่า นั้น";
  const fixtureWords = tokenizeWords(fixtureText);
  const fixtureSpans = buildSpokenSpansForAcousticAlignment(fixtureText);
  const spanByStart = new Map(fixtureSpans.map((sp) => [sp.startChar, sp]));

  // Simulate realistic non-uniform Gemini TTS speech timing:
  // - 0..20%: slow emphatic hook + 900ms dramatic pause
  // - 20..75%: rapid conversational explanation
  // - 75..100%: slower CTA with 700ms breath pause
  const groundTruthMs: Array<{ startMs: number; endMs: number }> = [];
  let truthCursor = 600; // 600ms leading breath
  for (let i = 0; i < fixtureWords.length; i++) {
    const share = i / fixtureWords.length;
    const sp = spanByStart.get(fixtureWords[i].startChar);
    const spokenLen = sp ? [...sp.spokenThai].length : [...fixtureWords[i].word].length;
    const msPerChar = share < 0.2 ? 95 : share < 0.75 ? 36 : 80;
    const dur = Math.max(80, spokenLen * msPerChar);
    groundTruthMs.push({ startMs: truthCursor, endMs: truthCursor + dur });
    truthCursor += dur + 20;
    if (i === Math.floor(fixtureWords.length * 0.2)) truthCursor += 900;
    if (i === Math.floor(fixtureWords.length * 0.75)) truthCursor += 700;
  }
  const fixtureAudioMs = truthCursor + 400;

  // Naive whole-clip character-rate interpolation (simulates unanchored tts_segment_timing fallback)
  const totalRawChars = fixtureWords.reduce((s, w) => s + [...w.word].length, 0);
  let rawCharSeen = 0;
  const naiveDeltas: number[] = [];
  for (let i = 0; i < fixtureWords.length; i++) {
    const naiveStart = Math.round((rawCharSeen / totalRawChars) * fixtureAudioMs);
    naiveDeltas.push(Math.abs(naiveStart - groundTruthMs[i].startMs));
    rawCharSeen += [...fixtureWords[i].word].length;
  }
  const naiveMedianDriftMs = median(naiveDeltas);

  // Drop ~12% interior words (including "2026" and several Thai words) from CTC output
  const unalignedIdx = new Set([4, 11, 14, 21, 28, 34]);
  const partialChars: AcousticCharacter[] = [];
  for (let i = 0; i < fixtureWords.length; i++) {
    if (unalignedIdx.has(i)) continue;
    const sp = spanByStart.get(fixtureWords[i].startChar);
    if (!sp) continue;
    const gt = groundTruthMs[i];
    const chars = [...sp.spokenThai];
    const step = (gt.endMs - gt.startMs) / chars.length;
    for (let k = 0; k < chars.length; k++) {
      const s = Math.round(gt.startMs + k * step);
      const e = Math.max(s + 1, Math.round(gt.startMs + (k + 1) * step));
      partialChars.push({
        startChar: sp.startChar,
        endChar: sp.endChar,
        startMs: s,
        endMs: e,
        confidence: 0.96,
      });
    }
  }
  const partialProjected = projectAcousticClock({
    text: fixtureText,
    baselineWords: fixtureWords.map((w) => ({ ...w, startMs: 0, endMs: 0 })),
    characters: partialChars,
    audioDurationMs: fixtureAudioMs,
    spokenSpans: fixtureSpans,
  });
  assert.ok(partialProjected, "partial CTC clock projects cleanly");
  const partialAllDeltas = partialProjected.words.map((w, i) => Math.abs(w.startMs - groundTruthMs[i].startMs));
  const partialGapDeltas = [...unalignedIdx]
    .filter((idx) => idx < partialProjected.words.length)
    .map((idx) => Math.abs(partialProjected.words[idx].startMs - groundTruthMs[idx].startMs));
  const partialMedianDriftMs = median(partialAllDeltas);
  const partialGapMedianDriftMs = median(partialGapDeltas);
  check(
    `2g. piecewise-linear partial CTC anchoring cuts median drift dramatically (naive=${naiveMedianDriftMs}ms -> partial=${partialMedianDriftMs}ms, gapMedian=${partialGapMedianDriftMs}ms)`,
    naiveMedianDriftMs >= 500 && partialMedianDriftMs <= 50 && partialGapMedianDriftMs < 100,
    `naive=${naiveMedianDriftMs}ms partial=${partialMedianDriftMs}ms gapMedian=${partialGapMedianDriftMs}ms`,
  );

  // 2h. Subtitle content contract normalization: Markdown, Thai/Arabic digits, decomposed sara-am,
  //     double sara-e, and zero-width spaces do not trigger false text_mismatch.
  const narration = "ทำ **3 เทคนิค** ลด 30% ด้วยคำว่า ทำ\u0E4D\u0E32 และ เ\u0E40บบนี้";
  const cleanCaptions = [
    { text: "ทำ ๓ เทคนิค ลด ๓๐%" },
    { text: "ด้วยคำว่า\u200Bทำำ และ แบบนี้" },
  ];
  const cmp = compareSubtitleContentToNarration(narration, cleanCaptions);
  check(
    "2h. Thai digits, Markdown, decomposed sara-am/ae, and ZWSP do not trigger false text_mismatch",
    cmp.status === "equivalent",
    JSON.stringify(cmp),
  );
  const changedCmp = compareSubtitleContentToNarration("ลดราคา 30% วันนี้", [{ text: "ลดราคา 50% วันนี้" }]);
  check(
    "2i. genuine numeric/word change STILL triggers content_mismatch",
    changedCmp.status === "content_mismatch",
  );

  // 2j. Fuzzy alignment 1ms rounding-bump safety on short adjacent words
  const fuzzyRoundScript = "ก ข ค ง จ ฉ";
  const fuzzyRoundTranscript = [
    { word: "ก", startMs: 100, endMs: 100.4 },
    { word: "ข", startMs: 100.4, endMs: 250 },
    { word: "ค", startMs: 250, endMs: 400 },
    { word: "ง", startMs: 400, endMs: 550 },
    { word: "จ", startMs: 550, endMs: 700 },
    { word: "ฉ", startMs: 700, endMs: 850 },
  ];
  const fuzzyRes = alignTranscriptWordsToSourceDetailed(fuzzyRoundScript, fuzzyRoundTranscript);
  check(
    "2j. 1ms rounding bump in transcript word alignment stays aligned instead of overlapping_timing",
    fuzzyRes.status === "aligned",
    JSON.stringify(fuzzyRes),
  );
}

// ── 3. Promoted high-coverage CTC provenance + burn error classification ─────

async function verifyProvenanceAndBurnErrorClassification() {
  // Set up ephemeral SQLite DB before importing Prisma/orchestrator
  const dir = mkdtempSync(join(tmpdir(), "hero-155-verify-"));
  process.env.DATABASE_URL = `file:${join(dir, "test.db")}`;
  execSync("npx prisma db push --skip-generate", { stdio: "ignore", env: process.env });

  const {
    classifyStepFailureCode,
    shouldPromoteAppliedAcousticPartial,
    runOrchestrator,
  } = await import("../src/lib/mcp/orchestrator");
  const { prisma } = await import("../src/lib/prisma");

  // 3a. shouldPromoteAppliedAcousticPartial unit matrix
  check(
    "3a. >=90% CTC verified with tight interior <=1.5s span promotes to verified forced_alignment",
    shouldPromoteAppliedAcousticPartial(
      {
        status: "partial",
        applied: true,
        verifiedWordCount: 19,
        totalWordCount: 20,
        uncertainRanges: [{ startMs: 2200, endMs: 2700 }],
      },
      10_000,
    ) === true,
  );
  check(
    "3b. <90% CTC verified stays partial_forced_alignment (preserves N/partial & N/repeat contracts)",
    shouldPromoteAppliedAcousticPartial(
      {
        status: "partial",
        applied: true,
        verifiedWordCount: 4,
        totalWordCount: 5,
        uncertainRanges: [{ startMs: 800, endMs: 1100 }],
      },
      5_000,
    ) === false,
  );
  check(
    "3c. >=90% CTC verified with edge-unbounded or >1.5s uncertain span stays partial_forced_alignment",
    shouldPromoteAppliedAcousticPartial(
      {
        status: "partial",
        applied: true,
        verifiedWordCount: 19,
        totalWordCount: 20,
        uncertainRanges: [{ startMs: 0, endMs: 600 }],
      },
      10_000,
    ) === false
      && shouldPromoteAppliedAcousticPartial(
        {
          status: "partial",
          applied: true,
          verifiedWordCount: 19,
          totalWordCount: 20,
          uncertainRanges: [{ startMs: 2000, endMs: 4000 }],
        },
        10_000,
      ) === false,
  );

  // 3d. validateSubtitleQuality accepts `ctc_alignment` speechCoverage without missing_speech_coverage
  const ctcQa = validateSubtitleQuality({
    script: "สวัสดีครับ วันนี้มาดูเทคนิคดีๆ",
    captions: [
      { text: "สวัสดีครับ", startMs: 120, endMs: 1000 },
      { text: "วันนี้มาดูเทคนิคดีๆ", startMs: 1020, endMs: 2900 },
    ],
    audioDurationMs: 3000,
    timingSource: "forced_alignment",
    speechCoverage: { source: "ctc_alignment", spokenEndMs: 2900 },
  });
  check(
    "3d. validateSubtitleQuality passes forced_alignment with ctc_alignment speechCoverage",
    ctcQa.status === "passed",
    JSON.stringify(ctcQa),
  );

  // 3e. End-to-end orchestrator: 95% CTC-verified Gemini TTS clip (19/20 words, 1 tight interior gap)
  //     promotes to forced_alignment and emits ZERO unverified_alignment quality reports!
  const prevAcousticMode = process.env.SUBTITLE_ACOUSTIC_MODE;
  const prevAcousticPct = process.env.SUBTITLE_ACOUSTIC_ROLLOUT_PERCENT;
  process.env.SUBTITLE_ACOUSTIC_MODE = "apply";
  process.env.SUBTITLE_ACOUSTIC_ROLLOUT_PERCENT = "100";
  try {
    const user = await prisma.user.create({
      data: {
        id: "hero155-user-1",
        clerkId: "clerk-hero155-1",
        name: "Hero 155 Test User",
        email: "hero155@example.com",
        plan: "PRO",
        geminiKey: "g",
        pexelsKey: "p",
        minutesUsed: 1,
        minutesLimit: 80,
        usagePeriodStartedAt: new Date(),
      },
    });
    const script20 =
      "ร้าน กาแฟ เปิด เช้า มาก วัน นี้ มี เมนู พิเศษ แนะ นำ XyzzifyPro สำหรับ ทุก คน ที่ ชอบ ดื่ม ชา เขียว";
    const words20 = tokenizeWords(script20);
    assert.ok(words20.length >= 18, `expected >=18 words, got ${words20.length}`);
    const spans20 = buildSpokenSpansForAcousticAlignment(script20);
    const chars20: AcousticCharacter[] = [];
    let cMs = 200;
    for (const sp of spans20) {
      for (const _ch of sp.spokenThai) {
        chars20.push({
          startChar: sp.startChar,
          endChar: sp.endChar,
          startMs: cMs,
          endMs: cMs + 35,
          confidence: 0.97,
        });
        cMs += 35;
      }
      cMs += 40;
    }
    const audioDurMs = cMs + 400;

    const job = await prisma.videoJob.create({
      data: {
        id: "hero155-ctc-job",
        userId: user.id,
        status: "processing",
        inputJson: JSON.stringify({ script: script20, voiceProvider: "gemini", previewMode: true }),
      },
    });
    const qualityEvents: Array<{ name: string; status?: string | null }> = [];
    const caller: PipelineCaller = {
      post: async (p: string) => {
        const key = p.split("?")[0];
        if (key === "/api/videos/tts-gemini") {
          return {
            voiceUrl: "/api/renders/hero155.wav",
            audioDurationMs: audioDurMs,
            timing: {
              provider: "gemini",
              segments: [{ text: script20, startMs: 0, durationMs: audioDurMs }],
              chars: null,
            },
          } as never;
        }
        if (key === "/api/videos/transcribe") {
          throw new Error("fixture_transcribe_unavailable");
        }
        if (key === "/api/videos/extract-keywords") {
          return { keywords: ["coffee"], keywordsPerScene: 5, sceneClipCounts: [1], sceneDurations: [audioDurMs / 1000] } as never;
        }
        if (key === "/api/videos/fetch-stock") {
          return { results: [{ src: "clip.mp4" }] } as never;
        }
        if (key === "/api/videos/generate-config") {
          return { config: { durationInFrames: Math.round((audioDurMs / 1000) * 30), voiceFile: "/api/renders/hero155.wav", bgVideos: [] } } as never;
        }
        if (key === "/api/videos/render") {
          await prisma.renderJob.create({
            data: {
              id: "hero155-rj-1",
              userId: user.id,
              parentJobId: job.id,
              type: "RENDER",
              status: "DONE",
              payload: "{}",
              videoUrl: "/api/renders/hero155-base.mp4",
            },
          });
          return { jobId: "hero155-rj-1" } as never;
        }
        return {} as never;
      },
      patch: async () => ({} as never),
      get: async () => ({ progress: 100, stage: "done", videoUrl: "/api/renders/hero155-base.mp4", error: null } as never),
    };

    await runOrchestrator(job.id, user.id, {
      caller,
      sleep: async () => {},
      refundOneClip: async () => {},
      recordTelemetryEvent: async (_uid, evt) => {
        if (evt.name === "subtitle_quality_report") {
          qualityEvents.push({ name: evt.name, status: evt.status });
        }
        return null;
      },
      acousticWorker: async () => ({
        evidence: {
          status: "aligned",
          version: ACOUSTIC_CLOCK_VERSION,
          modelRevision: ACOUSTIC_MODEL_REVISION,
          mode: "apply",
          applied: false,
          durationMs: 15,
          audioHash: "h155-audio",
          textHash: "h155-text",
        },
        clock: {
          version: ACOUSTIC_CLOCK_VERSION,
          modelRevision: ACOUSTIC_MODEL_REVISION,
          audioHash: "h155-audio",
          textHash: "h155-text",
          audioDurationMs: audioDurMs,
          characters: chars20,
        },
      }),
    });

    const completed = await prisma.videoJob.findUniqueOrThrow({ where: { id: job.id } });
    const parsedOut = JSON.parse(completed.outputJson ?? "{}") as {
      subtitleQa?: { status: string; timingSource: string; code?: string };
      subtitleEvidence?: { verification?: { status: string; acoustic?: { status: string; applied: boolean } } };
    };
    check(
      "3e. E2E >=90% tight-interior partial CTC clip promotes to forced_alignment with subtitleQa=passed & zero unverified_alignment",
      completed.status === "done"
        && parsedOut.subtitleQa?.status === "passed"
        && parsedOut.subtitleQa?.timingSource === "forced_alignment"
        && parsedOut.subtitleEvidence?.verification?.acoustic?.status === "partial"
        && parsedOut.subtitleEvidence?.verification?.acoustic?.applied === true
        && !qualityEvents.some((e) => e.status === "unverified_alignment" || e.status === "missing_speech_coverage"),
      JSON.stringify({ qa: parsedOut.subtitleQa, qualityEvents }),
    );
  } finally {
    if (prevAcousticMode === undefined) delete process.env.SUBTITLE_ACOUSTIC_MODE;
    else process.env.SUBTITLE_ACOUSTIC_MODE = prevAcousticMode;
    if (prevAcousticPct === undefined) delete process.env.SUBTITLE_ACOUSTIC_ROLLOUT_PERCENT;
    else process.env.SUBTITLE_ACOUSTIC_ROLLOUT_PERCENT = prevAcousticPct;
  }

  // 3f. classifyRenderErrorCode & pollRender structured error classification
  const renderCases: Array<[string, string]> = [
    [JSON.stringify({ message: "renderFrames() got cancelled" }), "render_cancelled"],
    ["Render cancelled", "render_cancelled"],
    [JSON.stringify({ message: "ffmpeg exited with code 1: Invalid data found" }), "render_ffmpeg_failed"],
    [JSON.stringify({ message: "fast-burn produced empty MP4 output" }), "render_ffmpeg_failed"],
    [JSON.stringify({ message: "Missing base video asset: /api/renders/base.mp4" }), "render_missing_asset"],
    [JSON.stringify({ message: "ENOENT: no such file or directory, open '/tmp/base.mp4'" }), "render_missing_asset"],
    [JSON.stringify({ message: "stale heartbeat — worker presumed dead" }), "render_timeout"],
    [JSON.stringify({ message: "ENOSPC: no space left on device" }), "render_disk_full"],
    [JSON.stringify({ message: "FATAL ERROR: JavaScript heap out of memory" }), "render_oom"],
    ["Cannot find module '@remotion/bundler'", "render_worker_failed"],
  ];
  for (const [raw, expected] of renderCases) {
    const got = classifyRenderErrorCode(raw);
    check(`3f. classifyRenderErrorCode(${raw.slice(0, 42)}) -> ${expected}`, got === expected, `got ${got}`);
  }

  // pollRender maps stage=error with JSON ffmpeg error -> PipelineApiError(render_ffmpeg_failed)
  let pollFfmpegCode = "";
  try {
    await pollRender(
      {
        post: async () => ({} as never),
        patch: async () => ({} as never),
        get: async () => ({
          progress: -1,
          stage: "error",
          videoUrl: null,
          error: JSON.stringify({ message: "ffmpeg exited with code 137" }),
        } as never),
      },
      "rj-ffmpeg",
      undefined,
      { sleep: async () => {} },
    );
  } catch (err) {
    if (err instanceof PipelineApiError) pollFfmpegCode = err.code;
  }
  check("3g. pollRender surfaces PipelineApiError(render_ffmpeg_failed) on FFmpeg exit", pollFfmpegCode === "render_ffmpeg_failed", pollFfmpegCode);

  // pollRender repeated poll failures -> PipelineApiError(render_poll_failed) instead of plain Error -> burn_unknown
  let pollRepeatedCode = "";
  try {
    await pollRender(
      {
        post: async () => ({} as never),
        patch: async () => ({} as never),
        get: async () => { throw new Error("ECONNRESET"); },
      },
      "rj-poll",
      undefined,
      { sleep: async () => {} },
    );
  } catch (err) {
    if (err instanceof PipelineApiError) pollRepeatedCode = err.code;
  }
  check("3h. pollRender repeated poll failures surface PipelineApiError(render_poll_failed)", pollRepeatedCode === "render_poll_failed", pollRepeatedCode);

  // 3i. classifyStepFailureCode refines burn_unknown into concrete diagnostic codes
  const burnCases: Array<{ cause: string; detail?: string; bodyError?: string; expected: string }> = [
    { cause: "renderFrames() got cancelled", expected: "burn_cancelled" },
    { cause: "ffmpeg exited with code 1", expected: "burn_ffmpeg_failed" },
    { cause: "เกิดข้อผิดพลาดในการสร้างวิดีโอ กรุณาลองใหม่", detail: "Missing base video asset: /api/renders/x.mp4", expected: "burn_missing_base_file" },
    { cause: "HeadersTimeoutError: request timed out", expected: "burn_timeout" },
    { cause: "ENOSPC: no space left on device", expected: "burn_disk_full" },
    { cause: "ตรวจสอบการคิดนาที/เครดิตไม่ผ่าน (unsettled)", expected: "burn_billing_unsettled" },
    { cause: "ECONNREFUSED 127.0.0.1:3000", expected: "burn_upstream_unavailable" },
    { cause: "invalid_logo_overlay", bodyError: "invalid_logo_overlay", expected: "invalid_logo_overlay" },
    { cause: "render_maintenance", bodyError: "render_maintenance", expected: "render_maintenance" },
    { cause: "completely mysterious opaque bug", expected: "burn_unknown" },
  ];
  for (const tc of burnCases) {
    const got = classifyStepFailureCode({
      phaseName: "burn",
      code: "burn_unknown",
      cause: tc.cause,
      detail: tc.detail,
      bodyError: tc.bodyError,
    });
    check(
      `3i. classifyStepFailureCode(burn, "${tc.cause.slice(0, 32)}") -> ${tc.expected}`,
      got === tc.expected,
      `got ${got}`,
    );
  }
  check(
    "3i-b. classifyStepFailureCode preserves body.error machine code (broll_coverage_incomplete) without altering HTTP contract",
    classifyStepFailureCode({
      phaseName: "render",
      code: "render_unknown",
      cause: "broll_coverage_incomplete",
      bodyError: "broll_coverage_incomplete",
    }) === "broll_coverage_incomplete",
  );

  // Generic render failure keeps render_unknown (verify-pipeline-error-specificity case 4 contract)
  check(
    "3j. generic uncoded render error preserves render_unknown",
    classifyStepFailureCode({
      phaseName: "render",
      code: "render_unknown",
      cause: "boom: bundler dependency missing on this host",
    }) === "render_unknown",
  );

  await prisma.$disconnect();
}

async function main() {
  verifyTailHoldAndTrailingCards();
  verifyAcousticNormalizationAndAnchoring();
  await verifyProvenanceAndBurnErrorClassification();
  console.log(`\n✅ verify-hero-155-subtitle-sync PASSED (${passed} checks)`);
}

main().catch((err) => {
  console.error("\n❌ verify-hero-155-subtitle-sync FAILED:", err);
  process.exit(1);
});
