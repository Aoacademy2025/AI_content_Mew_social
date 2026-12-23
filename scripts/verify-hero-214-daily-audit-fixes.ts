#!/usr/bin/env tsx
/**
 * HERO-214 regression verification (Daily audit 2026-12-23):
 *   1. Editor V2 export Card Line Budget (`enforceV2ExportCardLineBudget` + `usePostPhaseEditor`
 *      wiring): increasing `fontSize` (e.g. 80 -> 140px) after choosing `cardLen="3"` splits
 *      over-budget cards at Thai word boundaries, preserves per-card overrides, keeps exact
 *      text, and passes `validateSubtitleQuality` with 0 `card_exceeds_line_budget`.
 *   2. Auto Mix `smart_viral_motion_beat` pacing split in `coverBrollTimeline`: caps a 9.8s
 *      Auto Mix motion beat window within `[2.5, 4.5]s` and fills the tail with standard stock,
 *      while keeping user/scripted motion beats protected.
 *   3. Ultra-short clip B-roll pacing:
 *      - `buildNarrativeAlignedBrollWindows` fails closed (`null`) when multi-window alignment
 *        would compress average beat duration below 1s (e.g. 8 beats in 2.41s).
 *      - `lintClipSample` does not emit false-positive `< minSec` `broll_pacing_out_of_range`
 *        on a single-shot clip whose entire duration is shorter than `minSec` (e.g. 2.07s),
 *        while still flagging multi-shot strobes and undersized shots on normal-length clips.
 *   4. Thai loanwords: `ชินากาวะ`, `คามาคุระ`, `อุเอะโนะ` seeded in `THAI_LOANWORDS` and kept
 *      whole by `tokenizeWords`.
 */
import fs from "node:fs";
import path from "node:path";
import { baseGraphemeCount, fitsCardLineBudget, maxCardCharsFor } from "../src/lib/card-line-budget";
import {
  enforceV2ExportCardLineBudget,
  regroupCaptions,
  type V2CardOverrides,
} from "../src/app/(dashboard)/video-editor/_v2/subtitle-style";
import { validateSubtitleQuality } from "../src/lib/mcp/subtitle-quality";
import { resolveExportCardLineBudget } from "../src/lib/mcp/orchestrator-steps";
import { coverBrollTimeline, type BrollCoverageAsset } from "../src/lib/broll-coverage";
import { buildNarrativeAlignedBrollWindows } from "../src/lib/broll-windows";
import { lintClipSample } from "../src/lib/ops-clip-quality-audit";
import { THAI_LOANWORDS } from "../src/lib/thai-loanwords";
import { tokenizeWords } from "../src/lib/tts-timing";

let passed = 0;
let failed = 0;
function check(name: string, ok: boolean, detail?: string) {
  if (ok) {
    passed += 1;
    console.log(`  PASS: ${name}`);
  } else {
    failed += 1;
    console.error(`  FAIL: ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

console.log("[1] Editor V2 export Card Line Budget after fontSize increase");
{
  const fullText = "วางแผนการตลาดออนไลน์ สำหรับครีเอเตอร์มือใหม่";
  const tokens = tokenizeWords(fullText);
  const words = tokens.map((tok, idx) => ({
    word: tok.word,
    startChar: tok.startChar,
    endChar: tok.endChar,
    startMs: idx * 350,
    endMs: (idx + 1) * 350,
  }));
  const audioDurationMs = tokens.length * 350;

  // Step 1: User chooses cardLen="3" while fontSize=80 (max 24 base graphemes).
  const initialAt80 = regroupCaptions([], "3", words, fullText, 80);
  check(
    "1a. initial regroup at fontSize=80 fits 80px budget but has >=1 card > 13 base graphemes",
    initialAt80.every((c) => fitsCardLineBudget(c.text, "3", 80))
      && initialAt80.some((c) => baseGraphemeCount(c.text) > maxCardCharsFor(140)),
    `cards=${JSON.stringify(initialAt80.map((c) => `${c.text}(${baseGraphemeCount(c.text)})`))}`,
  );

  // Fast path: exporting at fontSize=80 is a zero-mutation no-op.
  const overridesAt80: V2CardOverrides = { 0: { accentColor: "#FF00AA" } };
  const unchanged = enforceV2ExportCardLineBudget(
    initialAt80,
    overridesAt80,
    words,
    fullText,
    "3",
    80,
  );
  check(
    "1b. enforceV2ExportCardLineBudget is a no-op when all cards already fit fontSize",
    unchanged.captions === initialAt80 && unchanged.overrides === overridesAt80,
  );

  // Step 2: User drags fontSize slider up to 140 (max 13 base graphemes) and exports.
  const overIdx = initialAt80.findIndex((c) => baseGraphemeCount(c.text) > maxCardCharsFor(140));
  const afterIdx = Math.min(initialAt80.length - 1, overIdx + 1);
  const overridesBefore: V2CardOverrides = {
    [overIdx]: { textColor: "#00FFCC" },
    ...(afterIdx > overIdx ? { [afterIdx]: { accentColor: "#FFAA00" } } : {}),
  };
  const budgeted = enforceV2ExportCardLineBudget(
    initialAt80,
    overridesBefore,
    words,
    fullText,
    "3",
    140,
  );
  check(
    "1c. enforceV2ExportCardLineBudget at fontSize=140 splits over-budget cards within 1-line budget (<=13)",
    budgeted.captions.length > initialAt80.length
      && budgeted.captions.every((c) => fitsCardLineBudget(c.text, "3", 140)),
    `got ${JSON.stringify(budgeted.captions.map((c) => `${c.text}(${baseGraphemeCount(c.text)})`))}`,
  );

  const extraPieces = budgeted.captions.length - initialAt80.length;
  check(
    "1d. per-card overrides propagate onto split pieces and shift subsequent card overrides cleanly",
    budgeted.overrides[overIdx]?.textColor === "#00FFCC"
      && budgeted.overrides[overIdx + 1]?.textColor === "#00FFCC"
      && (afterIdx === overIdx || budgeted.overrides[afterIdx + extraPieces]?.accentColor === "#FFAA00"),
    `overrides=${JSON.stringify(budgeted.overrides)}`,
  );

  const exportQa = validateSubtitleQuality({
    script: fullText,
    captions: budgeted.captions,
    audioDurationMs,
    timingSource: "forced_alignment",
    speechCoverage: { source: "forced_alignment", spokenEndMs: audioDurationMs },
    cardLineBudget: resolveExportCardLineBudget(
      { mode: "broll-rerender" },
      { subtitleConfig: { fontSize: 140 }, cardLen: "3" },
    ),
  });
  check(
    "1e. export QA returns passed (0 card_exceeds_line_budget) at fontSize=140",
    exportQa.status === "passed",
    `qa=${JSON.stringify(exportQa)}`,
  );

  const editorSrc = fs.readFileSync(
    path.join(process.cwd(), "src/app/(dashboard)/video-editor/_v2/usePostPhaseEditor.ts"),
    "utf8",
  );
  check(
    "1f. usePostPhaseEditor enforces enforceV2ExportCardLineBudget before buildV2BurnConfig and onExportJob",
    editorSrc.includes("enforceV2ExportCardLineBudget(")
      && editorSrc.includes("captions: cloneCaptions(exportCaptions)")
      && editorSrc.includes("captionOverrides: cloneOverrides(exportOverrides)"),
  );
}

console.log("\n[2] Auto Mix smart_viral_motion_beat pacing cap in coverBrollTimeline");
{
  const stockA: BrollCoverageAsset = {
    src: "http://127.0.0.1:3000/api/stocks/stock-a.mp4",
    start: 0,
    end: 3.5,
    clipOffset: 0,
    clipDuration: 15,
    provider: "pexels",
    relevanceScore: 10,
  };
  const stockB: BrollCoverageAsset = {
    src: "http://127.0.0.1:3000/api/stocks/stock-b.mp4",
    start: 13.3,
    end: 16.8,
    clipOffset: 0,
    clipDuration: 15,
    provider: "pexels",
    relevanceScore: 10,
  };
  const stockC: BrollCoverageAsset = {
    src: "http://127.0.0.1:3000/api/stocks/stock-c.mp4",
    start: 0,
    end: 4.0,
    clipOffset: 0,
    clipDuration: 15,
    provider: "pexels",
    relevanceScore: 10,
  };
  const autoMixMotionBeat: BrollCoverageAsset = {
    src: "motion://kinetic-stat-card",
    start: 3.5,
    end: 13.3, // 9.8s long window on a 6-min clip
    clipOffset: 0,
    clipDuration: 30,
    provider: "motion",
    selectionReason: "smart_viral_motion_beat",
    motionTemplate: { templateId: "kinetic-stat-card" },
  };
  const coverage = coverBrollTimeline(
    [stockA, autoMixMotionBeat, stockB],
    [stockA, stockB, stockC],
    16.8,
    30,
    { pacingWindow: { minSec: 2.5, maxSec: 4.5 } },
  );
  const motionSegs = coverage.segments.filter((s) => s.provider === "motion");
  const maxSegDur = Math.max(...coverage.segments.map((s) => s.end - s.start));
  const minSegDur = Math.min(...coverage.segments.map((s) => s.end - s.start));
  check(
    "2a. 9.8s smart_viral_motion_beat splits into <=4.5s motion beat + stock tail in [2.5, 4.5]s",
    coverage.complete
      && motionSegs.length === 1
      && motionSegs[0]!.start === 3.5
      && motionSegs[0]!.end - motionSegs[0]!.start <= 4.51
      && minSegDur >= 2.49
      && maxSegDur <= 4.51,
    `segs=${JSON.stringify(coverage.segments.map((s) => ({ p: s.provider, s: +s.start.toFixed(2), e: +s.end.toFixed(2), d: +(s.end - s.start).toFixed(2) })))}`,
  );

  const linted = lintClipSample({
    rawId: "hero-214-automix-motion",
    fps: 30,
    audioDurationMs: 16_800,
    renderConfig: {
      durationInFrames: Math.round(16.8 * 30),
      bgVideos: coverage.segments,
      keywordPopups: [],
      bgmVolume: 0,
      headlineHook: null,
    },
  });
  check(
    "2b. lintClipSample produces 0 broll_pacing_out_of_range defects on split smart_viral_motion_beat",
    linted.defects.filter((d) => d.code === "broll_pacing_out_of_range").length === 0,
    `defects=${JSON.stringify(linted.defects)}`,
  );

  // Guardrail: explicit user/scripted motion beat without smart_viral_motion_beat stays intact.
  const explicitMotion: BrollCoverageAsset = {
    src: "motion://custom-scene",
    start: 3.5,
    end: 9.5, // 6.0s intentional motion beat
    clipOffset: 0,
    clipDuration: 10,
    provider: "motion",
    selectionReason: "scripted_motion_scene",
    motionTemplate: { templateId: "custom-scene" },
  };
  const explicitCoverage = coverBrollTimeline(
    [stockA, explicitMotion, { ...stockB, start: 9.5, end: 13.0 }],
    [stockA, stockB, stockC],
    13.0,
    30,
    { pacingWindow: { minSec: 2.5, maxSec: 4.5 } },
  );
  const explicitOut = explicitCoverage.segments.find((s) => s.provider === "motion");
  check(
    "2c. explicit non-smart_viral_motion_beat motion segment remains protected and unsplit",
    Boolean(explicitOut && Math.abs((explicitOut.end - explicitOut.start) - 6.0) < 0.05),
    `explicitOut=${JSON.stringify(explicitOut)}`,
  );
}

console.log("\n[3] Ultra-short clip B-roll pacing (narrative guard + linter false-positive fix)");
{
  // 8 narrative beats on a 2.41s clip (301ms average) must fail closed -> null.
  const shortBeats = ["หนึ่ง", "สอง", "สาม", "สี่", "ห้า", "หก", "เจ็ด", "แปด"];
  const shortSpoken = shortBeats.join(" ");
  const shortWords = tokenizeWords(shortSpoken).map((w, idx) => ({
    ...w,
    startMs: idx * 300,
    endMs: (idx + 1) * 300,
  }));
  const rejected = buildNarrativeAlignedBrollWindows({
    captions: [{ text: shortSpoken, startMs: 0, endMs: 2411 }],
    words: shortWords,
    spokenText: shortSpoken,
    narrativeWindows: shortBeats,
    audioEndMs: 2411,
  });
  check(
    "3a. buildNarrativeAlignedBrollWindows returns null when 8 beats compress into 2.41s (<1s avg)",
    rejected === null,
    `got ${JSON.stringify(rejected)}`,
  );

  // 3 narrative beats on a 4.0s clip (1333ms avg >= 1s) still aligns cleanly.
  const okBeats = ["เปิดเรื่อง", "อธิบายสั้น", "ปิดท้าย"];
  const okSpoken = okBeats.join(" ");
  const okWords = tokenizeWords(okSpoken).map((w, idx) => ({
    ...w,
    startMs: idx * 1300,
    endMs: Math.min(4000, (idx + 1) * 1300),
  }));
  const accepted = buildNarrativeAlignedBrollWindows({
    captions: [{ text: okSpoken, startMs: 0, endMs: 4000 }],
    words: okWords,
    spokenText: okSpoken,
    narrativeWindows: okBeats,
    audioEndMs: 4000,
  });
  check(
    "3b. buildNarrativeAlignedBrollWindows still aligns 3 beats in 4.0s (>=1s avg)",
    accepted !== null && accepted.length === 3,
  );

  // Linter: single full-clip shot on a 2.07s clip produces 0 false-positive pacing defects.
  const singleShort = lintClipSample({
    rawId: "hero-214-short-single",
    fps: 30,
    audioDurationMs: 2070,
    renderConfig: {
      durationInFrames: 62,
      bgVideos: [
        {
          src: "http://127.0.0.1:3000/api/stocks/stock-short.mp4",
          start: 0,
          end: 2.0666667,
          clipOffset: 0,
          clipDuration: 12,
          provider: "pexels",
          relevanceScore: 15,
        },
      ],
      keywordPopups: [],
      bgmVolume: 0,
      headlineHook: null,
    },
  });
  check(
    "3c. lintClipSample emits 0 broll_pacing_out_of_range on 2.07s single-segment clip",
    singleShort.defects.filter((d) => d.code === "broll_pacing_out_of_range").length === 0,
    `defects=${JSON.stringify(singleShort.defects)}`,
  );

  // Linter: 8 strobe cuts on a 2.4s clip STILL flag all 8 pacing defects.
  const strobeShort = lintClipSample({
    rawId: "hero-214-short-strobe",
    fps: 30,
    audioDurationMs: 2400,
    renderConfig: {
      durationInFrames: 72,
      bgVideos: Array.from({ length: 8 }, (_, idx) => ({
        src: `http://127.0.0.1:3000/api/stocks/runpod-${idx}.mp4`,
        start: idx * 0.3,
        end: (idx + 1) * 0.3,
        clipOffset: 0,
        clipDuration: 4.5,
        provider: "runpod",
      })),
      keywordPopups: [],
      bgmVolume: 0,
      headlineHook: null,
    },
  });
  check(
    "3d. lintClipSample still flags all 8 rapid strobe cuts inside a 2.4s clip",
    strobeShort.defects.filter((d) => d.code === "broll_pacing_out_of_range").length === 8,
    `count=${strobeShort.defects.filter((d) => d.code === "broll_pacing_out_of_range").length}`,
  );

  // Linter: single 2.0s shot inside a 10s clip STILL flags broll_pacing_out_of_range.
  const normalShortShot = lintClipSample({
    rawId: "hero-214-normal-short-shot",
    fps: 30,
    audioDurationMs: 10_000,
    renderConfig: {
      durationInFrames: 300,
      bgVideos: [
        {
          src: "http://127.0.0.1:3000/api/stocks/stock-short.mp4",
          start: 0,
          end: 2.0,
          clipOffset: 0,
          clipDuration: 12,
          provider: "pexels",
          relevanceScore: 15,
        },
      ],
      keywordPopups: [],
      bgmVolume: 0,
      headlineHook: null,
    },
  });
  check(
    "3e. lintClipSample still flags a 2.0s shot inside a 10s clip",
    normalShortShot.defects.filter((d) => d.code === "broll_pacing_out_of_range").length === 1,
  );
}

console.log("\n[4] Seeded Japanese travel Thai loanwords (ชินากาวะ, คามาคุระ, อุเอะโนะ)");
{
  const seeded = ["ชินากาวะ", "คามาคุระ", "อุเอะโนะ"];
  for (const term of seeded) {
    const inList = THAI_LOANWORDS.includes(term);
    const tokens = tokenizeWords(`นั่งรถไฟไป${term}ตอนเช้า`).map((t) => t.word);
    check(
      `4. ${term} is seeded and kept whole by tokenizeWords`,
      inList && tokens.includes(term),
      `inList=${inList}, tokens=${JSON.stringify(tokens)}`,
    );
  }
}

console.log(`\nHERO-214 verify: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
