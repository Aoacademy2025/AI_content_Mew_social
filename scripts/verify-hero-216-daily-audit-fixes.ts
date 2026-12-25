#!/usr/bin/env tsx
/**
 * HERO-216 regression verification (Daily audit 2026-12-25):
 *   1. Bounded parallel managed Gemini TTS segment synthesis (`src/lib/gemini-tts-segmented.ts`
 *      + `src/app/api/videos/tts-gemini/route.ts`):
 *      - `resolveGeminiTtsSegmentConcurrency("byok")` stays 1 (protects free-tier BYOK RPM),
 *        while `"managed"` defaults to 3 and respects `GEMINI_TTS_SEGMENT_CONCURRENCY` clamped [1, 4].
 *      - `synthesizeGeminiTtsSegments` runs chunk 0 first to lock `modelLock` + `sampleRate`,
 *        then synthesizes chunks 1..N-1 in parallel up to `concurrency`, preserving exact chunk
 *        order and durations, failing fast on first error / sample-rate mismatch / deadline.
 *      - `regenerateGeminiTtsOutliers` regenerates multiple outlier indices with bounded
 *        concurrency and stops cleanly when `deadline` expires.
 *      - `src/app/api/videos/tts-gemini/route.ts` wires `resolveGeminiTtsSegmentConcurrency`,
 *        `synthesizeGeminiTtsSegments`, and `regenerateGeminiTtsOutliers`.
 *   2. Cutaway / Direct / Bookend composite encoding parity (`src/app/api/heygen/composite/route.ts`):
 *      - `cutawayComposite`, `directComposite`, `applyBookend`, `applyBookendBoth`, and
 *        `applyBookendSegmented` (`direct` + concat fallback) use `compositePreset()`,
 *        `compositeCrf()`, and `"-threads", "0"` (zero hardcoded `"-preset", "fast"` remaining).
 *      - Non-segmented `avatar_composite_done` emits Zero-PII `bgDurSec` and `encodePreset`.
 *   3. Thai loanwords & audit sub-fragment deduplication (`src/lib/thai-loanwords.ts`
 *      + `src/lib/ops-clip-quality-audit.ts`):
 *      - `โทบุ`, `คาวาโกเอะ`, `อิเคบุคุโระ`, and `กราสเมียร์` are seeded in `THAI_LOANWORDS`
 *        and kept whole by `tokenizeWords` without ICU mid-word splits.
 *      - `extractSanitizedLoanwordCandidates` collapses dominated pure-Thai sub-fragments
 *        (strict substrings with `<=` occurrences of a longer candidate) while retaining
 *        higher-frequency standalone candidates and all mixed Thai-English compounds.
 */
import fs from "node:fs";
import path from "node:path";
import {
  resolveGeminiTtsSegmentConcurrency,
  synthesizeGeminiTtsSegments,
  regenerateGeminiTtsOutliers,
  DEFAULT_MANAGED_GEMINI_TTS_CONCURRENCY,
} from "../src/lib/gemini-tts-segmented";
import { THAI_LOANWORDS } from "../src/lib/thai-loanwords";
import { tokenizeWords } from "../src/lib/tts-timing";
import {
  extractSanitizedLoanwordCandidates,
  type ClipAuditSample,
} from "../src/lib/ops-clip-quality-audit";
import type { GeminiTtsCallResult } from "../src/lib/gemini-tts-provider.server";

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

async function main() {
  console.log("[1] Managed Gemini TTS bounded parallel segment synthesis");
  {
    check(
      "1a. default managed concurrency is 3",
      DEFAULT_MANAGED_GEMINI_TTS_CONCURRENCY === 3
        && resolveGeminiTtsSegmentConcurrency("managed", {}) === 3,
    );
    check(
      "1b. BYOK concurrency is always 1 even when env sets higher",
      resolveGeminiTtsSegmentConcurrency("byok", { GEMINI_TTS_SEGMENT_CONCURRENCY: "4" }) === 1,
    );
    check(
      "1c. managed concurrency clamps env override to [1, 4]",
      resolveGeminiTtsSegmentConcurrency("managed", { GEMINI_TTS_SEGMENT_CONCURRENCY: "1" }) === 1
        && resolveGeminiTtsSegmentConcurrency("managed", { GEMINI_TTS_SEGMENT_CONCURRENCY: "99" }) === 4
        && resolveGeminiTtsSegmentConcurrency("managed", { GEMINI_TTS_SEGMENT_CONCURRENCY: "0" }) === 1
        && resolveGeminiTtsSegmentConcurrency("managed", { GEMINI_TTS_SEGMENT_CONCURRENCY: "abc" }) === 3,
    );

    // Chunk 0 pins modelLock before chunks 1..5 run concurrently up to concurrency=3
    const chunks = Array.from({ length: 6 }, (_, i) => ({ text: `chunk-${i}` }));
    let chunk0Done = false;
    let inFlight = 0;
    let peakInFlight = 0;
    const seenLocks: Array<string | undefined> = [];
    const seenIndices: number[] = [];

    const res = await synthesizeGeminiTtsSegments({
      chunks,
      concurrency: 3,
      synthesizeOne: async (index, _chunk, modelLock): Promise<GeminiTtsCallResult> => {
        seenIndices.push(index);
        seenLocks.push(modelLock);
        if (index > 0 && !chunk0Done) {
          throw new Error(`chunk ${index} started before chunk 0 finished`);
        }
        inFlight += 1;
        peakInFlight = Math.max(peakInFlight, inFlight);
        // Reverse delays so chunks finish out of order — output order must still match index!
        await new Promise((r) => setTimeout(r, index === 0 ? 15 : (6 - index) * 15));
        inFlight -= 1;
        if (index === 0) chunk0Done = true;
        return {
          ok: true,
          pcm: Buffer.alloc((index + 1) * 4800, index + 1),
          sampleRate: 24000,
          model: "gemini-2.5-flash-preview-tts",
        };
      },
      finalizePcm: (pcm) => pcm,
      measureDurationMs: (bytes, sr) => (bytes / (sr * 2)) * 1000,
    });

    check(
      "1d. chunk 0 runs alone first to pin modelLock, then chunks 1..5 run in parallel (peak=3)",
      res.ok === true
        && seenIndices[0] === 0
        && seenLocks[0] === undefined
        && seenLocks.slice(1).every((m) => m === "gemini-2.5-flash-preview-tts")
        && peakInFlight === 3,
      `seenIndices=${JSON.stringify(seenIndices)} peak=${peakInFlight} locks=${JSON.stringify(seenLocks)}`,
    );
    check(
      "1e. parallel results preserve exact chunk ordering and PCM/duration alignment",
      res.ok === true
        && res.pcms.length === 6
        && res.pcms.every((buf, idx) => buf[0] === idx + 1)
        && JSON.stringify(res.durations) === JSON.stringify([100, 200, 300, 400, 500, 600]),
      res.ok ? `durations=${JSON.stringify(res.durations)}` : res.failOpen,
    );

    // Fail-fast: when chunk 1 fails, remaining queued chunks (4, 5) are not started
    let startedAfterAbort = 0;
    const failRes = await synthesizeGeminiTtsSegments({
      chunks: Array.from({ length: 8 }, (_, i) => ({ text: `c-${i}` })),
      concurrency: 2,
      synthesizeOne: async (index): Promise<GeminiTtsCallResult> => {
        if (index >= 4) startedAfterAbort += 1;
        await new Promise((r) => setTimeout(r, index === 1 ? 5 : 25));
        if (index === 1) return { ok: false, status: 503, errBody: "unavailable" };
        return { ok: true, pcm: Buffer.alloc(4800), sampleRate: 24000, model: "gemini-2.5-flash-preview-tts" };
      },
      finalizePcm: (pcm) => pcm,
      measureDurationMs: (bytes, sr) => (bytes / (sr * 2)) * 1000,
    });
    check(
      "1f. segment failure aborts remaining unstarted chunks (fail-fast)",
      failRes.ok === false
        && failRes.failOpen === "segment 2/8 failed (503)"
        && startedAfterAbort === 0,
      `ok=${failRes.ok} failOpen=${!failRes.ok ? failRes.failOpen : ""} startedAfterAbort=${startedAfterAbort}`,
    );

    // Sample-rate mismatch triggers fail-open
    const srRes = await synthesizeGeminiTtsSegments({
      chunks: [{ text: "a" }, { text: "b" }],
      concurrency: 2,
      synthesizeOne: async (index): Promise<GeminiTtsCallResult> => ({
        ok: true,
        pcm: Buffer.alloc(4800),
        sampleRate: index === 0 ? 24000 : 16000,
        model: "gemini-2.5-flash-preview-tts",
      }),
      finalizePcm: (pcm) => pcm,
      measureDurationMs: (bytes, sr) => (bytes / (sr * 2)) * 1000,
    });
    check(
      "1g. sample-rate drift mid-clip triggers fail-open",
      srRes.ok === false && srRes.failOpen.includes("sample rate changed mid-clip"),
      !srRes.ok ? srRes.failOpen : "unexpected ok",
    );

    // Single-chunk failure surfaces exact firstChunkError for route error mapping
    const singleErr = await synthesizeGeminiTtsSegments({
      chunks: [{ text: "only" }],
      concurrency: 3,
      synthesizeOne: async (): Promise<GeminiTtsCallResult> => ({
        ok: false,
        status: 429,
        errBody: "rate_limited",
      }),
      finalizePcm: (pcm) => pcm,
      measureDurationMs: (bytes, sr) => (bytes / (sr * 2)) * 1000,
    });
    check(
      "1h. single-chunk failure preserves firstChunkError status/body",
      singleErr.ok === false
        && singleErr.firstChunkError?.status === 429
        && singleErr.firstChunkError?.errBody === "rate_limited",
    );

    // Deadline expiry stops before launching unstarted chunks
    let nowVal = 1000;
    let launchedPastDeadline = 0;
    const deadlineRes = await synthesizeGeminiTtsSegments({
      chunks: [{ text: "a" }, { text: "b" }, { text: "c" }],
      concurrency: 2,
      deadline: 1500,
      now: () => nowVal,
      synthesizeOne: async (index): Promise<GeminiTtsCallResult> => {
        if (index === 0) {
          nowVal = 1600; // exceed deadline right after chunk 0
          return { ok: true, pcm: Buffer.alloc(4800), sampleRate: 24000, model: "gemini-2.5-flash-preview-tts" };
        }
        launchedPastDeadline += 1;
        return { ok: true, pcm: Buffer.alloc(4800), sampleRate: 24000, model: "gemini-2.5-flash-preview-tts" };
      },
      finalizePcm: (pcm) => pcm,
      measureDurationMs: (bytes, sr) => (bytes / (sr * 2)) * 1000,
    });
    check(
      "1i. expired deadline stops before starting remaining segments",
      deadlineRes.ok === false && launchedPastDeadline === 0,
      `launchedPastDeadline=${launchedPastDeadline}`,
    );

    // Outlier regeneration runs concurrently up to concurrency
    const pcms = [Buffer.alloc(4800, 1), Buffer.alloc(4800, 2), Buffer.alloc(4800, 3)];
    const durations = [100, 100, 100];
    let guardInFlight = 0;
    let guardPeak = 0;
    await regenerateGeminiTtsOutliers({
      outlierIndices: [0, 2],
      chunks: [{ text: "c0" }, { text: "c1" }, { text: "c2" }],
      pcms,
      durations,
      sampleRate: 24000,
      concurrency: 3,
      synthesizeOne: async (idx): Promise<GeminiTtsCallResult> => {
        guardInFlight += 1;
        guardPeak = Math.max(guardPeak, guardInFlight);
        await new Promise((r) => setTimeout(r, 20));
        guardInFlight -= 1;
        return { ok: true, pcm: Buffer.alloc(9600, idx + 10), sampleRate: 24000, model: "gemini-2.5-flash-preview-tts" };
      },
      finalizePcm: (pcm) => pcm,
      measureDurationMs: (bytes, sr) => (bytes / (sr * 2)) * 1000,
    });
    check(
      "1j. regenerateGeminiTtsOutliers updates only outlier slots concurrently",
      guardPeak === 2
        && pcms[0][0] === 10
        && pcms[1][0] === 2
        && pcms[2][0] === 12
        && durations[0] === 200
        && durations[1] === 100
        && durations[2] === 200,
      `peak=${guardPeak} durations=${JSON.stringify(durations)}`,
    );

    const ttsRouteSrc = fs.readFileSync(
      path.join(process.cwd(), "src/app/api/videos/tts-gemini/route.ts"),
      "utf8",
    );
    check(
      "1k. tts-gemini/route.ts uses resolveGeminiTtsSegmentConcurrency, synthesizeGeminiTtsSegments, and regenerateGeminiTtsOutliers",
      ttsRouteSrc.includes("resolveGeminiTtsSegmentConcurrency")
        && ttsRouteSrc.includes("synthesizeGeminiTtsSegments")
        && ttsRouteSrc.includes("regenerateGeminiTtsOutliers"),
    );
  }

  console.log("[2] Cutaway / Direct / Bookend composite x264 preset parity & telemetry");
  {
    const compositeSrc = fs.readFileSync(
      path.join(process.cwd(), "src/app/api/heygen/composite/route.ts"),
      "utf8",
    );
    check(
      "2a. composite/route.ts has zero hardcoded '-preset', 'fast' encodes remaining",
      !/"-preset",\s*"fast"/.test(compositeSrc),
    );

    const cutawayBlock = compositeSrc.match(/async function cutawayComposite\([\s\S]+?\/\/ Mode: chromakey/)?.[0] ?? "";
    check(
      "2b. cutawayComposite uses compositePreset(), compositeCrf(), and -threads 0",
      cutawayBlock.includes('"-preset", compositePreset()')
        && cutawayBlock.includes('"-crf", compositeCrf()')
        && cutawayBlock.includes('"-threads", "0"'),
    );

    const directBlock = compositeSrc.match(/async function directComposite\([\s\S]+?\/\/ Mode: cutaway/)?.[0] ?? "";
    check(
      "2c. directComposite uses compositePreset(), compositeCrf(), and -threads 0",
      directBlock.includes('"-preset", compositePreset()')
        && directBlock.includes('"-crf", compositeCrf()')
        && directBlock.includes('"-threads", "0"'),
    );

    const standardTelemetryBlock = compositeSrc.slice(compositeSrc.lastIndexOf('name: "avatar_composite_done"'));
    check(
      "2d. non-segmented avatar_composite_done emits Zero-PII bgDurSec and encodePreset",
      standardTelemetryBlock.includes("bgDurSec:")
        && standardTelemetryBlock.includes("encodePreset: compositePreset()"),
    );
  }

  console.log("[3] Thai loanwords (โทบุ/คาวาโกเอะ/อิเคบุคุโระ/กราสเมียร์) & audit sub-fragment collapse");
  {
    const expectedWords = ["โทบุ", "คาวาโกเอะ", "อิเคบุคุโระ", "กราสเมียร์"];
    for (const w of expectedWords) {
      check(`3a. "${w}" is seeded in THAI_LOANWORDS`, THAI_LOANWORDS.includes(w));
    }

    const contexts: Array<[string, string]> = [
      ["โทบุ", "ขึ้นรถไฟสายโทบุออกจากโตเกียว"],
      ["คาวาโกเอะ", "เที่ยวเมืองเก่าคาวาโกเอะครึ่งวัน"],
      ["อิเคบุคุโระ", "เริ่มเดินทางจากสถานีอิเคบุคุโระตอนเช้า"],
      ["กราสเมียร์", "เดินเล่นหมู่บ้านกราสเมียร์ริมทะเลสาบ"],
    ];
    for (const [word, sentence] of contexts) {
      const tokens = tokenizeWords(sentence).map((t) => t.word);
      check(
        `3b. tokenizeWords preserves "${word}" intact in running Thai text`,
        tokens.includes(word),
        `got ${tokens.join("|")}`,
      );
    }

    // Seeded travel words must no longer appear as ICU split fragments in audit candidates
    const seededSamples: ClipAuditSample[] = [
      { rawId: "clip-1", renderConfig: { captions: [{ text: "ขึ้นสายโทบุจากอิเคบุคุโระไปคาวาโกเอะและกราสเมียร์", startMs: 0, endMs: 5000 }] } },
      { rawId: "clip-2", renderConfig: { captions: [{ text: "รีวิวสายโทบุเที่ยวคาวาโกเอะและอิเคบุคุโระ", startMs: 0, endMs: 5000 }] } },
    ];
    const seededCandidates = extractSanitizedLoanwordCandidates(seededSamples, null).map((c) => c.candidate);
    check(
      "3c. seeded words suppress overlapping travel fragments from audit candidates",
      !seededCandidates.some((w) =>
        ["โทบุ", "คาวา", "คาวาโก", "วาโก", "วาโกเอะ", "อิเคบุ", "อิเคบุคุ", "บุคุ", "กราสเมียร์"].includes(w),
      ),
      `got ${JSON.stringify(seededCandidates)}`,
    );

    // Dominated sub-fragment collapse on an unseeded 3-syllable broken transliteration:
    // "คานาซาวะ" -> ICU splits "คา | นาซา | วะ" (2-token windows "คานาซา" & "นาซาวะ"
    // are strictly contained in 3-token "คานาซาวะ" with equal occurrences -> collapsed).
    const fragmentSamples: ClipAuditSample[] = [
      { rawId: "f1", renderConfig: { captions: [{ text: "เที่ยวเมืองคานาซาวะช่วงหน้าหนาว", startMs: 0, endMs: 3000 }] } },
      { rawId: "f2", renderConfig: { captions: [{ text: "เดินเที่ยวคานาซาวะตอนเย็น", startMs: 0, endMs: 3000 }] } },
    ];
    const fragCandidates = extractSanitizedLoanwordCandidates(fragmentSamples, null);
    const fragWords = fragCandidates.map((c) => c.candidate);
    const hasDominatedSub = fragCandidates.some((a) =>
      a.kind === "thai_loanword_or_compound"
      && fragCandidates.some(
        (b) =>
          b.candidate !== a.candidate
          && b.kind === "thai_loanword_or_compound"
          && b.candidate.length > a.candidate.length
          && b.occurrences >= a.occurrences
          && b.candidate.includes(a.candidate),
      ),
    );
    check(
      "3d. extractSanitizedLoanwordCandidates keeps full 'คานาซาวะ' and collapses dominated sub-fragments ('คานาซา'/'นาซาวะ')",
      fragWords.includes("คานาซาวะ")
        && !fragWords.includes("คานาซา")
        && !fragWords.includes("นาซาวะ")
        && !hasDominatedSub,
      `candidates=${JSON.stringify(fragCandidates.map((c) => `${c.candidate}(${c.occurrences})`))}`,
    );

    // Higher-frequency shorter candidate must NOT be collapsed by a lower-frequency superset
    const freqSamples: ClipAuditSample[] = [
      { rawId: "q1", renderConfig: { captions: [{ text: "ใช้ซูเปอร์โนวาซ์รุ่นใหม่", startMs: 0, endMs: 3000 }] } },
      { rawId: "q2", renderConfig: { captions: [{ text: "ระบบซูเปอร์คูลแบบใหม่", startMs: 0, endMs: 3000 }] } },
      { rawId: "q3", renderConfig: { captions: [{ text: "ทดลองซูเปอร์แมกซ์วันนี้", startMs: 0, endMs: 3000 }] } },
    ];
    const freqCandidates = extractSanitizedLoanwordCandidates(freqSamples, null);
    const superEntry = freqCandidates.find((c) => c.candidate === "ซูเปอร์");
    check(
      "3e. higher-frequency shorter candidate ('ซูเปอร์' x3) is retained alongside lower-frequency supersets",
      superEntry !== undefined && superEntry.occurrences === 3,
      `candidates=${JSON.stringify(freqCandidates.map((c) => `${c.candidate}(${c.occurrences})`))}`,
    );
  }

  console.log(`\nHERO-216 checks: ${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
