#!/usr/bin/env tsx
/**
 * HERO-187 regression verification:
 *   1. Wordless regroupCaptions fallback (upload_transcription / empty words) enforces
 *      Card Line Budget at the active subtitleSize so cardLen="3" never emits >1-line cards.
 *   2. Timed-word regroupCaptions enforces enforceCardLineBudget on cards that escape
 *      groupTimedCaptionWords's join exceptions (e.g., abbrev/numeric/repetition joins or
 *      long compound tokens at fontSize=64 / 80).
 *   3. computeInitialSubtitleState resolves cfg before regrouping captions so saved/pack
 *      fontSize is passed into regroupCaptions instead of falling back to DEFAULT_V2_SUB.fontSize.
 *   4. validateSubtitleQuality + resolveExportCardLineBudget returns `passed` (not
 *      `card_exceeds_line_budget`) for the regrouped captions on export.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fitsCardLineBudget, maxCardCharsFor, baseGraphemeCount } from "../src/lib/card-line-budget";
import { regroupCaptions } from "../src/app/(dashboard)/video-editor/_v2/subtitle-style";
import { validateSubtitleQuality } from "../src/lib/mcp/subtitle-quality";
import { resolveExportCardLineBudget } from "../src/lib/mcp/orchestrator-steps";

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

console.log("HERO-187: Editor V2 regroupCaptions & export Card Line Budget");

// A legacy upload has no per-word clock. Keep its original intervals and
// punctuation while applying the same Thai phrase protections as new clips.
{
  const original = [
    { text: "ยอดเข้าวันนี้ 1470 บาท ลูกค้าให้ 5 ดาว", startMs: 200, endMs: 5200, tag: "hook" as const },
    { text: "พรุ่งนี้ตอบใน 3 วิ!", startMs: 5800, endMs: 8100, tag: "cta" as const },
  ];
  const before = structuredClone(original);
  for (const len of ["1", "2", "3", "4"] as const) {
    const cards = regroupCaptions(original, len, []);
    for (const phrase of ["วันนี้", "1470 บาท", "5 ดาว", "พรุ่งนี้", "3 วิ"]) {
      assert.ok(cards.some(c => c.text.includes(phrase)), `${len} split ${phrase}`);
    }
    for (const source of original) {
      const part = cards.filter(c => c.startMs >= source.startMs && c.endMs <= source.endMs);
      assert.equal(part[0].startMs, source.startMs);
      assert.equal(part.at(-1)!.endMs, source.endMs);
      assert.equal(part.map(c => c.text).join("").replace(/\s/gu, ""), source.text.replace(/\s/gu, ""));
    }
  }
  assert.deepEqual(regroupCaptions(original, "sentence", []), before);
  assert.deepEqual(original, before);
}

// 1. Upload / wordless fallback (`words = []`) with 3 long tokens exceeding 24 base graphemes at 80px.
{
  const longUploadCard = {
    text: "SuperIntelligence MachineLearning Transformation",
    startMs: 0,
    endMs: 3600,
    tag: "body" as const,
  };
  const regrouped = regroupCaptions([longUploadCard], "3", [], longUploadCard.text, 80);
  const maxChars80 = maxCardCharsFor(80);
  check(
    "1a. wordless regroupCaptions at size=80 splits 3-word over-budget chunk within 1-line budget",
    regrouped.length >= 2 && regrouped.every((c) => fitsCardLineBudget(c.text, "3", 80)),
    `maxChars=${maxChars80}, got ${JSON.stringify(regrouped.map((c) => `${c.text} (${baseGraphemeCount(c.text)})`))}`,
  );
  const qa = validateSubtitleQuality({
    script: regrouped.map((c) => c.text).join(" "),
    captions: regrouped,
    audioDurationMs: 3600,
    timingSource: "upload_transcription",
    speechCoverage: { source: "upload_transcription", spokenEndMs: 3600 },
    cardLineBudget: resolveExportCardLineBudget(
      { mode: "broll-rerender" },
      { subtitleConfig: { fontSize: 80 }, cardLen: "3" },
    ),
  });
  check(
    "1b. export QA passes (no card_exceeds_line_budget) on wordless regrouped upload clip",
    qa.status === "passed",
    `got ${JSON.stringify(qa)}`,
  );
}

// 2. Timed-word regroupCaptions where a join exception (`repetition` `ๆ` or `numericJoin`) pushes card 0 past 1 line at 64px (max 30 base graphemes).
{
  // First 2 tokens = 29 base graphemes (<= 30), then `ๆ` is glued via `repetition` -> 31+ base graphemes!
  const w1 = "เทคโนโลยีสมัยใหม่ที่สำคัญมากจริง"; // 25 base graphemes
  const w2 = "จริง"; // 3 base graphemes -> w1 + " " + w2 = 29 base graphemes
  const w3 = "ๆ"; // repetition bypasses overBudget in groupTimedCaptionWords -> 30 or 31
  const fullText = `${w1} ${w2} ${w3} เลยครับ`;
  // Pad w1 slightly so w1 + " " + w2 = 30 base graphemes, and adding " ๆ" makes 32 (> 30 at 64px).
  const fullText2 = "เทคโนโลยีสมัยใหม่ที่พัฒนาอย่างรวดเร็วมาก จริงๆ เลยครับ";
  const t1 = "เทคโนโลยีสมัยใหม่ที่พัฒนาอย่างรวดเร็ว"; // 30 base graphemes
  const t2 = "มาก"; // 3 base graphemes
  const t3 = "ๆ"; // repetition join bypasses overBudget!
  const textRep = `${t1} ${t2} ${t3} ครับ`;
  const s1 = 0;
  const s2 = textRep.indexOf(t2);
  const s3 = textRep.indexOf(t3);
  const s4 = textRep.indexOf("ครับ");
  const words = [
    { word: t1, startChar: s1, endChar: s1 + t1.length, startMs: 0, endMs: 1200 },
    { word: t2, startChar: s2, endChar: s2 + t2.length, startMs: 1200, endMs: 1800 },
    { word: t3, startChar: s3, endChar: s3 + t3.length, startMs: 1800, endMs: 2200 },
    { word: "ครับ", startChar: s4, endChar: s4 + 4, startMs: 2200, endMs: 2800 },
  ];
  // Also verify numericJoin escape at 64px: 26 base graphemes + " 123456" = 33 (> 30)
  const n1 = "ยอดขายพุ่งขึ้นมากกว่าประมาณ"; // 23 base graphemes
  const n2 = "12345"; // 5 -> n1 + " " + n2 = 29 <= 30
  const n3 = "67890"; // numericJoin across "/" bypasses overBudget -> 35 > 30!
  const numText = `${n1} ${n2}/${n3} บาท`;
  const ns1 = 0;
  const ns2 = numText.indexOf(n2);
  const ns3 = numText.indexOf(n3);
  const ns4 = numText.indexOf("บาท");
  const numWords = [
    { word: n1, startChar: ns1, endChar: ns1 + n1.length, startMs: 0, endMs: 1200 },
    { word: n2, startChar: ns2, endChar: ns2 + n2.length, startMs: 1200, endMs: 1800 },
    { word: n3, startChar: ns3, endChar: ns3 + n3.length, startMs: 1800, endMs: 2400 },
    { word: "บาท", startChar: ns4, endChar: ns4 + 3, startMs: 2400, endMs: 3000 },
  ];
  void fullText;
  void fullText2;
  void words;
  const regrouped = regroupCaptions([], "3", numWords, numText, 64);
  const maxChars64 = maxCardCharsFor(64);
  check(
    "2a. timed-word regroupCaptions at size=64 enforces 1-line budget even when numericJoin escapes groupTimedCaptionWords",
    regrouped.length >= 2 && regrouped.every((c) => fitsCardLineBudget(c.text, "3", 64)),
    `maxChars=${maxChars64}, got ${JSON.stringify(regrouped.map((c) => `${c.text} (${baseGraphemeCount(c.text)})`))}`,
  );
  const qa = validateSubtitleQuality({
    script: numText,
    captions: regrouped,
    audioDurationMs: 3000,
    timingSource: "forced_alignment",
    speechCoverage: { source: "forced_alignment", spokenEndMs: 3000 },
    cardLineBudget: resolveExportCardLineBudget(
      { mode: "broll-rerender" },
      { subtitleConfig: { fontSize: 64 }, cardLen: "3" },
    ),
  });
  check(
    "2b. export QA passes (no card_exceeds_line_budget) on forced_alignment regrouped clip at 64px",
    qa.status === "passed",
    `got ${JSON.stringify(qa)}`,
  );
}

// Reopening a word-mode preview must not undo the pipeline's timing repair.
{
  const words = [
    { word: "hello", startChar: 0, endChar: 5, startMs: 0, endMs: 160 },
    { word: "world", startChar: 6, endChar: 11, startMs: 160, endMs: 950 },
  ];
  const repaired = [
    { text: "hello", startMs: 0, endMs: 240 },
    { text: "world", startMs: 240, endMs: 950 },
  ];
  const reopened = regroupCaptions(repaired, "1", words, "hello world", 62);
  assert.deepEqual(reopened.map(c => [c.startMs, c.endMs, c.tag]), [[0, 240, "hook"], [240, 950, "cta"]]);
  const changed = regroupCaptions(repaired, "2", words, "hello world", 62);
  assert.deepEqual(changed.map(c => c.text), ["hello world"]);
  const overlapping = regroupCaptions([{ ...repaired[0], endMs: 500 }, repaired[1]], "1", words, "hello world", 62);
  assert.equal(overlapping[1].startMs, 160);
}

// 3. computeInitialSubtitleState resolves cfg BEFORE regrouping captions and passes cfg.fontSize.
{
  const editorSrc = fs.readFileSync(
    path.join(process.cwd(), "src/app/(dashboard)/video-editor/_v2/usePostPhaseEditor.ts"),
    "utf8",
  );
  const fnStart = editorSrc.indexOf("function computeInitialSubtitleState(");
  const fnEnd = editorSrc.indexOf("export function usePostPhaseEditor(");
  assert.ok(fnStart >= 0 && fnEnd > fnStart, "computeInitialSubtitleState must exist");
  const fnBody = editorSrc.slice(fnStart, fnEnd);
  const cfgIdx = fnBody.indexOf("const cfg: V2SubConfig = resolveSmartDefaultV2Sub(");
  const regroupIdx = fnBody.indexOf("regroupCaptions(");
  check(
    "3a. computeInitialSubtitleState resolves cfg before calling regroupCaptions",
    cfgIdx >= 0 && regroupIdx > cfgIdx,
    `cfgIdx=${cfgIdx}, regroupIdx=${regroupIdx}`,
  );
  check(
    "3b. computeInitialSubtitleState passes the text size and the whole style into regroupCaptions",
    /regroupCaptions\(\s*raw,\s*cardLen,\s*preview\?\.words,\s*preview\?\.fullText,\s*cfg\.fontSize,\s*cfg,?\s*\)/.test(fnBody),
  );
}

console.log(`\nSummary: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
