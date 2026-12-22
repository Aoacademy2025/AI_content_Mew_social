#!/usr/bin/env tsx
/**
 * HERO-213: Daily audit 2026-12-22 fixes verifier.
 * Covers:
 * 1. Verified Japanese place-name loanword `ชินจูกุ` is seeded in `THAI_LOANWORDS`,
 *    confirmed mis-split by ICU, and kept whole by `tokenizeWords` / `wordBoundaries`,
 *    while ordinary Thai phrases from the same audit (`อีกวะ`, `กำทับมือ`, `ทีละก้าว`)
 *    are NOT seeded.
 * 2. `hybridFallbackReason` is typed in `RunRenderHooks.onRenderDone`, populated in
 *    `src/lib/render/run-render.ts`, and forwarded into `render_server_done` by both
 *    `scripts/render-worker.ts` and `src/app/api/videos/render/route.ts`.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { THAI_LOANWORDS } from "../src/lib/thai-loanwords";
import { tokenizeWords } from "../src/lib/tts-timing";

let passed = 0;
function check(name: string, ok: boolean, detail?: unknown) {
  assert.ok(ok, `${name}${detail === undefined ? "" : " — " + JSON.stringify(detail)}`);
  passed += 1;
  console.log(`  PASS: ${name}`);
}

// ── 1. Thai loanword seed hygiene ──────────────────────────────────────────
{
  const seg = new Intl.Segmenter("th", { granularity: "word" });
  const icuTokens = [...seg.segment("ชินจูกุ")].map((s) => s.segment);
  check("1a. ICU still splits ชินจูกุ mid-word (seed is needed)", icuTokens.length > 1, icuTokens);
  check("1b. ชินจูกุ is seeded in THAI_LOANWORDS", THAI_LOANWORDS.includes("ชินจูกุ"));

  const tokenized = tokenizeWords("เดินเที่ยวชินจูกุตอนกลางคืน").map((t) => t.word);
  check("1c. tokenizeWords keeps ชินจูกุ as a single unsplit token", tokenized.includes("ชินจูกุ"), tokenized);

  const nonLoanwords = ["อีกวะ", "กำทับ", "กำทับมือ", "กำไว้สุด", "ทีละก้าว", "นิ้วชาไป"];
  check(
    "1d. generic Thai phrases from 2026-12-22 audit are NOT seeded into THAI_LOANWORDS",
    nonLoanwords.every((w) => !THAI_LOANWORDS.includes(w)),
  );
}

// ── 2. hybridFallbackReason telemetry plumbing ─────────────────────────────
{
  const runRender = readFileSync("src/lib/render/run-render.ts", "utf8");
  check(
    "2a. run-render.ts types and emits hybridFallbackReason on onRenderDone",
    runRender.includes("hybridFallbackReason: string | null")
      && runRender.includes('hybridFallbackReason: renderEngine === "remotion" ? hybridFallbackReason : null')
      && runRender.includes("hybridMotionPlan.reason"),
  );

  const worker = readFileSync("scripts/render-worker.ts", "utf8");
  check(
    "2b. scripts/render-worker.ts forwards hybridFallbackReason into render_server_done",
    worker.includes("info.hybridFallbackReason ? { hybridFallbackReason: info.hybridFallbackReason }"),
  );

  const webRoute = readFileSync("src/app/api/videos/render/route.ts", "utf8");
  check(
    "2c. src/app/api/videos/render/route.ts forwards hybridFallbackReason into render_server_done",
    webRoute.includes("info.hybridFallbackReason ? { hybridFallbackReason: info.hybridFallbackReason }"),
  );
}

console.log(`\nHERO-213 verify: ALL ${passed} CHECKS PASSED`);
