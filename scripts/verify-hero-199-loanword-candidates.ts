#!/usr/bin/env tsx
/**
 * HERO-199 regression verifier:
 * 1. `extractSanitizedLoanwordCandidates` merges live `loanwordStore.compounds` /
 *    `loanwordStore.words` spans BEFORE ICU windowing so already-approved compounds
 *    (e.g. "บรรจุภัณฑ์") are never sliced across ("ภัณฑ์พลาสติก") or paired with neighbors
 *    ("บรรจุภัณฑ์พลาสติก", "ทำไมบรรจุภัณฑ์", "กล่องบรรจุภัณฑ์"), without mutating globals.
 * 2. Valid Thai dictionary words containing thanthakhat (>3 chars, e.g. "แพทย์", "รถยนต์")
 *    do NOT trigger the detached thanthakhat heuristic ("ปรึกษาแพทย์").
 * 3. Everyday 2-char Thai verbs ("นำ", "มา", "ทำ") do NOT flood candidates with multi-word
 *    phrases ("สามารถนำไป", "ขนาดเล็กมา", "ก่อนทำ", "กลับมาบำรุง").
 * 4. Genuine broken loanwords (detached <=3 char thanthakhat like "ต์"/"ก์", unknown
 *    transliterations like "รีทาร์เก็ตติ้ง" / "ออโต้โพสต์", and mixed Thai-English
 *    compounds like "AIช่วยขาย") are still surfaced.
 */

import assert from "node:assert/strict";
import { extractSanitizedLoanwordCandidates, type ClipAuditSample } from "../src/lib/ops-clip-quality-audit";
import { getActiveCompounds } from "../src/lib/thai-compounds";
import { getActiveLoanwords } from "../src/lib/thai-loanwords";
import type { LoanwordStore } from "../src/lib/thai-loanwords-runtime";

function sampleWithText(rawId: string, text: string): ClipAuditSample {
  return {
    rawId,
    renderConfig: {
      captions: [{ text, startMs: 0, endMs: 3000 }],
    },
  };
}

console.log("[1] Live LoanwordStore compound (บรรจุภัณฑ์) suppresses all cross-boundary false positives");
{
  const beforeLoanwords = [...getActiveLoanwords()];
  const beforeCompounds = [...getActiveCompounds()];
  const store: LoanwordStore = {
    words: [],
    denylist: [],
    compounds: ["บรรจุภัณฑ์"],
    pendingCompounds: [],
  };
  const samples = [
    sampleWithText("c1", "ทำไมบรรจุภัณฑ์พลาสติกถึงสำคัญกับกล่องบรรจุภัณฑ์"),
    sampleWithText("c2", "เลือกบรรจุภัณฑ์พลาสติกให้เหมาะกับสินค้า"),
  ];
  const candidates = extractSanitizedLoanwordCandidates(samples, store);
  const words = candidates.map((c) => c.candidate);
  assert.ok(
    !words.some((w) => w.includes("บรรจุ") || w.includes("ภัณฑ์")),
    `Expected บรรจุภัณฑ์-derived false positives to be suppressed, got ${JSON.stringify(words)}`,
  );
  assert.deepEqual(getActiveLoanwords(), beforeLoanwords, "must not mutate global active loanwords");
  assert.deepEqual(getActiveCompounds(), beforeCompounds, "must not mutate global active compounds");
}

console.log("[2] Complete thanthakhat dictionary words (แพทย์, รถยนต์) & everyday 2-char verbs (นำ, มา, ทำ) are ignored");
{
  const samples = [
    sampleWithText("c3", "ควรปรึกษาแพทย์ก่อนทำและสามารถนำไปใช้ขนาดเล็กมาและกลับมาบำรุง"),
    sampleWithText("c4", "เป็นการนำเส้นใยขนาดเล็กมาใช้จริงก่อนทำทุกครั้ง"),
  ];
  const candidates = extractSanitizedLoanwordCandidates(samples, null);
  const words = candidates.map((c) => c.candidate);
  for (const noisy of [
    "ปรึกษาแพทย์",
    "ขนาดเล็กมา",
    "เล็กมา",
    "นำไป",
    "สามารถนำไป",
    "สามารถนำ",
    "เป็นการนำ",
    "นำเส้นใย",
    "เป็นการนำเส้นใย",
    "กลับมาบำรุง",
    "ก่อนทำ",
  ]) {
    assert.ok(!words.includes(noisy), `False-positive phrase "${noisy}" should not be surfaced (got ${JSON.stringify(words)})`);
  }
}

console.log("[3] Genuine broken loanwords, detached <=3 char thanthakhat, and Thai-English compounds still surface");
{
  const samples = [
    sampleWithText("c5", "ใช้ AIช่วยขาย กับสถาปัตยกรรม ไมโครเซอร์วิสซ์ บนระบบ ควอนตัมชิป"),
    sampleWithText("c6", "พบเชื้อ สเตรปโตคอคคัส ในห้องทดลอง"),
  ];
  const candidates = extractSanitizedLoanwordCandidates(samples, null);
  const words = candidates.map((c) => c.candidate);
  assert.ok(words.includes("AIช่วยขาย"), `Expected mixed compound AIช่วยขาย, got ${JSON.stringify(words)}`);
  assert.ok(
    words.some((w) => w.includes("เซอร์")),
    `Expected detached <=3 char thanthakhat fragment (อร์ in ไมโครเซอร์วิสซ์) to surface, got ${JSON.stringify(words)}`,
  );
  assert.ok(
    words.some((w) => w.includes("ควอนตัม") || w.includes("สเตรป")),
    `Expected genuine broken 1-char transliteration (ค/ส) to surface, got ${JSON.stringify(words)}`,
  );
}

console.log("[4] Denylist entries are NOT treated as active protecting spans but ARE suppressed from re-suggestion");
{
  const store: LoanwordStore = {
    words: ["ออโต้โพสต์"],
    denylist: ["ออโต้โพสต์"],
    compounds: [],
    pendingCompounds: [],
  };
  const samples = [sampleWithText("c7", "ลองใช้ออโต้โพสต์ดู")];
  const candidates = extractSanitizedLoanwordCandidates(samples, store);
  assert.ok(
    !candidates.some((c) => c.candidate === "ออโต้โพสต์"),
    "denylisted word must never be re-suggested",
  );
}

console.log("\nALL HERO-199 CHECKS PASSED!");
