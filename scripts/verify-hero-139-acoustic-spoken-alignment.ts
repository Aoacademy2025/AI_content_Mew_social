import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  ACOUSTIC_SPOKEN_NORMALIZER_VERSION,
  THAI_CTC_VOCAB_CHARS,
  buildSpokenSpansForAcousticAlignment,
  spokenSpansForDesign,
} from "../src/lib/acoustic-spoken-tokens";
import {
  ACOUSTIC_CLOCK_VERSION,
  ACOUSTIC_MODEL_REVISION,
  projectAcousticClock,
  type AcousticCharacter,
} from "../src/lib/acoustic-subtitle-clock";
import { selectAcousticSubtitleClock } from "../src/lib/acoustic-subtitle-selection";
import {
  resolveAcousticSubtitleBackend,
  runAcousticSubtitleWorker,
} from "../src/lib/acoustic-subtitle-worker";
import {
  DEFAULT_RUNPOD_SUBTITLE_ALIGN_QUEUE_WAIT_MS,
  acousticCacheKey,
  runRunpodSubtitleAlign,
} from "../src/lib/runpod-subtitle-align";
import { withLookText } from "../src/lib/look";
import { tokenizeWords } from "../src/lib/tts-timing";

{
  // The clock divides the words as the captions of the job do, or the two would not fit together.
  const text = "แบตอึด 2 วันเต็ม";
  const words = (design?: { look?: 2 }) => spokenSpansForDesign(text, design).map((span) => text.slice(span.startChar, span.endChar));
  for (const design of [{}, { look: 2 }] as const) {
    assert.deepEqual(words(design), withLookText(design.look, () => tokenizeWords(text)).map(({ word }) => word), "one way to divide them");
  }
  assert.notDeepEqual(words({}), words({ look: 2 }), "a job from before looks were numbered keeps its own way");
  assert.deepEqual(spokenSpansForDesign(text), buildSpokenSpansForAcousticAlignment(text));
}

function makeAlignedCharactersFromSpans(
  spans: Array<{ startChar: number; endChar: number; spokenThai: string }>,
  startOffsetMs = 120,
  charStepMs = 40,
): AcousticCharacter[] {
  const characters: AcousticCharacter[] = [];
  let cursorMs = startOffsetMs;
  for (const span of spans) {
    for (const _ch of span.spokenThai) {
      characters.push({
        startChar: span.startChar,
        endChar: span.endChar,
        startMs: cursorMs,
        endMs: cursorMs + charStepMs,
        confidence: 0.97,
      });
      cursorMs += charStepMs;
    }
    cursorMs += 20;
  }
  return characters;
}

async function main() {
  // 1. Spoken-Thai CTC token projection on untouched displayText
  const displayText =
    "🐈ปี 2026 ลด 30% เหลือ ฿599 ดีๆ ร้านเล็ก ๆ ใช้ AI PRO รุ่น Pro บน TikTok คอมเมนต์ สิทธิ์ เสิร์ฟ";
  const snapshotBefore = displayText;
  const words = tokenizeWords(displayText);
  const spans = buildSpokenSpansForAcousticAlignment(displayText);

  assert.equal(displayText, snapshotBefore, "displayText is never mutated");
  assert.equal(
    spans.length,
    words.length,
    "every token in mixed script receives an exact spoken-Thai projection",
  );

  for (let i = 0; i < spans.length; i++) {
    const sp = spans[i];
    assert(
      Number.isInteger(sp.startChar)
        && Number.isInteger(sp.endChar)
        && sp.startChar >= 0
        && sp.endChar > sp.startChar
        && sp.endChar <= displayText.length,
      `valid UTF-16 bounds at index ${i}`,
    );
    if (i > 0) {
      assert(
        sp.startChar >= spans[i - 1].endChar,
        `monotonic non-overlapping spans at index ${i}`,
      );
    }
    assert.equal(
      displayText.slice(sp.startChar, sp.endChar),
      words[i].word,
      `span [${sp.startChar}, ${sp.endChar}) matches exact parent word "${words[i].word}"`,
    );
    assert(sp.spokenThai.length > 0, `non-empty spokenThai for "${words[i].word}"`);
    for (const ch of sp.spokenThai) {
      assert(
        THAI_CTC_VOCAB_CHARS.has(ch),
        `spokenThai char "${ch}" for "${words[i].word}" must exist in Thai wav2vec2 CTC vocab`,
      );
      assert.notEqual(ch, "์", `silent thanthakhat stripped from "${words[i].word}"`);
    }
  }

  const byWord = new Map(
    spans.map((sp) => [displayText.slice(sp.startChar, sp.endChar), sp.spokenThai]),
  );
  assert.equal(byWord.get("2026"), "สองพันยี่สิบหก");
  assert.equal(byWord.get("30"), "สามสิบเปอเซ็น");
  assert.equal(byWord.get("599"), "ห้าร้อยเก้าสิบเก้าบาท");
  assert.equal(byWord.get("ดีๆ"), "ดีดี");
  assert.equal(byWord.get("ๆ"), "เล็ก");
  assert.equal(byWord.get("AI"), "เอไอ");
  assert.equal(byWord.get("PRO"), "พีอาโอ");
  assert.equal(byWord.get("Pro"), "โปร");
  assert.equal(byWord.get("TikTok"), "ติ๊กต่อก");
  assert.equal(byWord.get("คอมเมนต์"), "คอมเมน");
  assert.equal(byWord.get("สิทธิ์"), "สิท");
  assert.equal(byWord.get("เสิร์ฟ"), "เสิฟ");

  // Cross-check Python `engine.py:source_tokens` directly on the TS spokenSpans output
  const pyCheck = spawnSync(
    "python3",
    [
      "-c",
      [
        "import json, sys",
        "sys.path.insert(0, 'scripts/subtitle-alignment')",
        "from engine import source_tokens",
        "payload = json.loads(sys.stdin.read())",
        "vocab = {ch: idx for idx, ch in enumerate(payload['vocab'])}",
        "tokens, spans = source_tokens(payload['text'], vocab, spoken_spans=payload['spoken_spans'])",
        "print(json.dumps({'tokenCount': len(tokens), 'firstSpan': spans[0], 'lastSpan': spans[-1]}))",
      ].join("; "),
    ],
    {
      input: JSON.stringify({
        text: displayText,
        vocab: [...THAI_CTC_VOCAB_CHARS],
        spoken_spans: spans,
      }),
      encoding: "utf8",
    },
  );
  assert.equal(pyCheck.status, 0, `Python source_tokens check failed: ${pyCheck.stderr}`);
  const pyParsed = JSON.parse(pyCheck.stdout) as {
    tokenCount: number;
    firstSpan: [number, number];
    lastSpan: [number, number];
  };
  const expectedTotalCtcChars = spans.reduce((sum, sp) => sum + [...sp.spokenThai].length, 0);
  assert.equal(pyParsed.tokenCount, expectedTotalCtcChars);
  assert.deepEqual(pyParsed.firstSpan, [spans[0].startChar, spans[0].endChar]);
  assert.deepEqual(pyParsed.lastSpan, [
    spans[spans.length - 1].startChar,
    spans[spans.length - 1].endChar,
  ]);

  // 2. projectAcousticClock + selectAcousticSubtitleClock now achieve status === "aligned"
  const characters = makeAlignedCharactersFromSpans(spans);
  const audioDurationMs = characters[characters.length - 1].endMs + 500;
  const projected = projectAcousticClock({
    text: displayText,
    baselineWords: words.map((w) => ({ ...w, startMs: 0, endMs: 0 })),
    characters,
    audioDurationMs,
  });
  assert(projected, "projectAcousticClock succeeds on spoken-span characters");
  assert.equal(projected.verifiedWordCount, words.length);
  assert.equal(projected.totalWordCount, words.length);
  assert.deepEqual(projected.uncertainRanges, [], "zero uncertainRanges on spoken-aligned script");

  const selected = selectAcousticSubtitleClock({
    text: displayText,
    maxCardChars: 34,
    existingTimingSource: "tts_segment_timing",
    result: {
      evidence: {
        status: "unavailable",
        version: ACOUSTIC_CLOCK_VERSION,
        modelRevision: ACOUSTIC_MODEL_REVISION,
        mode: "apply",
        applied: false,
        durationMs: 42,
      },
      clock: {
        version: ACOUSTIC_CLOCK_VERSION,
        modelRevision: ACOUSTIC_MODEL_REVISION,
        audioHash: "fixture-audio",
        textHash: "fixture-text",
        audioDurationMs,
        characters,
      },
    },
  });
  assert.equal(selected.evidence.status, "aligned", "formerly partial script is now aligned");
  assert.equal(selected.evidence.applied, true);
  assert.deepEqual(selected.evidence.uncertainRanges, []);
  assert(selected.replacement, "aligned clock replaces tts_segment_timing");
  const joinedCaptions = selected.replacement.captions.map((c) => c.text).join(" ");
  for (const preserved of ["2026", "30%", "฿599", "AI", "PRO", "TikTok", "คอมเมนต์", "สิทธิ์"]) {
    assert(
      joinedCaptions.includes(preserved),
      `untouched display token "${preserved}" is preserved in rendered captions`,
    );
  }

  // Direct per-char Thai spans with silent garan clusters omitted also verify cleanly
  const garanOnlyText = "คอมเมนต์ สิทธิ์ เสิร์ฟ";
  const garanWords = tokenizeWords(garanOnlyText);
  const directGaranChars: AcousticCharacter[] = [];
  let directCursorMs = 100;
  for (let idx = 0; idx < garanOnlyText.length; idx++) {
    const ch = garanOnlyText[idx];
    // Omit silent `ต์` (6,7), `ธิ์` (12,13,14), and `ร์` (19,20)
    if ([6, 7, 12, 13, 14, 19, 20].includes(idx) || ch === " ") continue;
    directGaranChars.push({
      startChar: idx,
      endChar: idx + 1,
      startMs: directCursorMs,
      endMs: directCursorMs + 50,
      confidence: 0.96,
    });
    directCursorMs += 50;
  }
  const garanProjected = projectAcousticClock({
    text: garanOnlyText,
    baselineWords: garanWords.map((w) => ({ ...w, startMs: 0, endMs: 0 })),
    characters: directGaranChars,
    audioDurationMs: 2_000,
  });
  assert(garanProjected);
  assert.equal(garanProjected.verifiedWordCount, 3);
  assert.deepEqual(garanProjected.uncertainRanges, []);

  // Unreviewed foreign word stays honestly partial and bounded between verified neighbours
  const unreviewedText = "แมว bonjour ปลา";
  const unreviewedSpans = buildSpokenSpansForAcousticAlignment(unreviewedText);
  assert.equal(unreviewedSpans.length, 2, "unknown foreign word is not fabricated");
  const unreviewedChars = makeAlignedCharactersFromSpans(unreviewedSpans);
  const unreviewedProjected = projectAcousticClock({
    text: unreviewedText,
    baselineWords: tokenizeWords(unreviewedText).map((w) => ({ ...w, startMs: 0, endMs: 0 })),
    characters: unreviewedChars,
    audioDurationMs: 2_000,
  });
  assert(unreviewedProjected);
  assert.equal(unreviewedProjected.verifiedWordCount, 2);
  assert.equal(unreviewedProjected.uncertainRanges.length, 1);

  // 3. RunPod transport adapter: happy path, cache hit, stale-cache isolation,
  //    IN_QUEUE > 15s cancel + fail-open, missing credentials, and zero text leak
  assert.equal(resolveAcousticSubtitleBackend({}), "local");
  assert.equal(
    resolveAcousticSubtitleBackend({ SUBTITLE_ACOUSTIC_BACKEND: "runpod" }),
    "runpod",
  );
  assert.equal(DEFAULT_RUNPOD_SUBTITLE_ALIGN_QUEUE_WAIT_MS, 15_000);

  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "hero-139-verify-"));
  const originalEnv = { ...process.env };
  const logCapture: string[] = [];
  const origWarn = console.warn;
  const origError = console.error;
  const origInfo = console.info;
  console.warn = (...a: unknown[]) => logCapture.push(a.map(String).join(" "));
  console.error = (...a: unknown[]) => logCapture.push(a.map(String).join(" "));
  console.info = (...a: unknown[]) => logCapture.push(a.map(String).join(" "));

  try {
    await fs.mkdir(path.join(tmpDir, "public/renders"), { recursive: true });
    const wavPath = path.join(tmpDir, "public/renders/hero139.wav");
    const wavBytes = Buffer.alloc(256, 7);
    await fs.writeFile(wavPath, wavBytes);
    const cacheDir = path.join(tmpDir, "cache");
    await fs.mkdir(cacheDir, { recursive: true, mode: 0o700 });

    const secretScript = "ปี 2026 ความลับสุดยอดห้ามรั่วไหลเด็ดขาด ใช้ AI 30%";
    const secretSpans = buildSpokenSpansForAcousticAlignment(secretScript);
    const secretChars = makeAlignedCharactersFromSpans(secretSpans, 150, 30);
    const clipDurationMs = 4_000;

    // 3a. Missing credentials -> unavailable with zero network calls
    let networkCalls = 0;
    const missingCreds = await runRunpodSubtitleAlign(
      {
        audioUrl: "/api/renders/hero139.wav",
        text: secretScript,
        audioDurationMs: clipDurationMs,
        mode: "apply",
      },
      {
        env: { SUBTITLE_ACOUSTIC_CACHE_DIR: cacheDir },
        rootDir: tmpDir,
        fetchImpl: async () => {
          networkCalls += 1;
          throw new Error("must not call fetch without credentials");
        },
      },
    );
    assert.equal(missingCreds.evidence.status, "unavailable");
    assert.equal(missingCreds.clock, undefined);
    assert.equal(networkCalls, 0);

    // 3b. Stale pre-HERO-139 cache key (without ACOUSTIC_SPOKEN_NORMALIZER_VERSION) is ignored
    const audioHash = createHash("sha256").update(wavBytes).digest("hex");
    const textHash = createHash("sha256").update(secretScript).digest("hex");
    const legacyKey = createHash("sha256")
      .update([ACOUSTIC_CLOCK_VERSION, ACOUSTIC_MODEL_REVISION, audioHash, textHash].join(":"))
      .digest("hex");
    assert.notEqual(
      legacyKey,
      acousticCacheKey(audioHash, textHash),
      `cache key incorporates ${ACOUSTIC_SPOKEN_NORMALIZER_VERSION}`,
    );
    await fs.writeFile(
      path.join(cacheDir, `${legacyKey}.json`),
      JSON.stringify({
        version: ACOUSTIC_CLOCK_VERSION,
        modelRevision: ACOUSTIC_MODEL_REVISION,
        audioHash,
        textHash,
        audioDurationMs: clipDurationMs,
        characters: [{ startChar: 0, endChar: 2, startMs: 10, endMs: 50, confidence: 0.99 }],
      }),
      { mode: 0o600 },
    );

    // 3c. Happy path COMPLETED + second-call cache hit
    const calls: Array<{ method: string; url: string; body?: string }> = [];
    let pollCount = 0;
    let fakeClockMs = 1_000;
    const happyEnv: NodeJS.ProcessEnv = {
      SUBTITLE_ACOUSTIC_BACKEND: "runpod",
      RUNPOD_SUBTITLE_ALIGN_ENDPOINT_ID: "ep_hero139_test",
      RUNPOD_API_KEY: "rp_secret_test_key",
      SUBTITLE_ACOUSTIC_CACHE_DIR: cacheDir,
    };

    const happyFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      const body = typeof init?.body === "string" ? init.body : undefined;
      calls.push({ method, url, body });
      if (url.endsWith("/run")) {
        return new Response(JSON.stringify({ id: "job_happy_1", status: "IN_QUEUE" }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      if (url.endsWith("/status/job_happy_1")) {
        pollCount += 1;
        if (pollCount === 1) {
          return new Response(
            JSON.stringify({ id: "job_happy_1", status: "IN_PROGRESS", delayTime: 320 }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }
        return new Response(
          JSON.stringify({
            id: "job_happy_1",
            status: "COMPLETED",
            delayTime: 320,
            executionTime: 180,
            output: {
              version: ACOUSTIC_CLOCK_VERSION,
              modelRevision: ACOUSTIC_MODEL_REVISION,
              audioDurationMs: clipDurationMs,
              characters: secretChars,
              phaseTimingsMs: {
                audioDecode: 5,
                lockWait: 0,
                modelLoad: 0,
                emissions: 140,
                alignment: 35,
              },
            },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      throw new Error(`unexpected URL ${url}`);
    };

    const happyFirst = await runRunpodSubtitleAlign(
      {
        audioUrl: "/api/renders/hero139.wav",
        text: secretScript,
        audioDurationMs: clipDurationMs,
        mode: "apply",
      },
      {
        env: happyEnv,
        rootDir: tmpDir,
        fetchImpl: happyFetch,
        nowImpl: () => fakeClockMs,
        sleepImpl: async (ms) => {
          fakeClockMs += ms;
        },
      },
    );
    assert.equal(happyFirst.evidence.status, "aligned");
    assert.equal(happyFirst.evidence.cacheHit, false);
    assert(happyFirst.clock);
    assert.deepEqual(happyFirst.evidence.phaseTimingsMs, {
      audioDecode: 5,
      lockWait: 0,
      modelLoad: 0,
      emissions: 140,
      alignment: 35,
    });
    assert.equal(calls.filter((c) => c.url.endsWith("/run")).length, 1);
    const submittedPayload = JSON.parse(calls[0].body ?? "{}") as {
      input: { spoken_spans: unknown[] };
    };
    assert.equal(submittedPayload.input.spoken_spans.length, secretSpans.length);

    const happySelected = selectAcousticSubtitleClock({
      text: secretScript,
      maxCardChars: 34,
      existingTimingSource: "tts_segment_timing",
      result: happyFirst,
    });
    assert.equal(happySelected.evidence.status, "aligned");
    assert.equal(happySelected.evidence.applied, true);

    // Second call hits content-addressed cache -> zero extra RunPod calls
    const callCountBeforeSecond = calls.length;
    const happyCached = await runRunpodSubtitleAlign(
      {
        audioUrl: "/api/renders/hero139.wav",
        text: secretScript,
        audioDurationMs: clipDurationMs,
        mode: "apply",
      },
      {
        env: happyEnv,
        rootDir: tmpDir,
        fetchImpl: happyFetch,
        nowImpl: () => fakeClockMs,
        sleepImpl: async () => {},
      },
    );
    assert.equal(happyCached.evidence.status, "aligned");
    assert.equal(happyCached.evidence.cacheHit, true);
    assert.equal(calls.length, callCountBeforeSecond, "cache hit skips second RunPod call");

    // 3d. IN_QUEUE > 15s triggers POST /cancel/{id} and returns status === "timeout" fail-open
    let queueClockMs = 10_000;
    const queueCalls: Array<{ method: string; url: string }> = [];
    const queueTimeoutResult = await runRunpodSubtitleAlign(
      {
        audioUrl: "/api/renders/hero139.wav",
        text: "สคริปต์ใหม่ที่ยังไม่อยู่ในแคช 2026",
        audioDurationMs: clipDurationMs,
        mode: "apply",
        budgetMs: 60_000,
      },
      {
        env: happyEnv,
        rootDir: tmpDir,
        nowImpl: () => queueClockMs,
        sleepImpl: async () => {
          queueClockMs += 5_500;
        },
        fetchImpl: async (input, init) => {
          const url = String(input);
          const method = init?.method ?? "GET";
          queueCalls.push({ method, url });
          if (url.endsWith("/run")) {
            return new Response(JSON.stringify({ id: "job_cold_queue", status: "IN_QUEUE" }), {
              status: 200,
              headers: { "content-type": "application/json" },
            });
          }
          if (url.endsWith("/status/job_cold_queue")) {
            return new Response(
              JSON.stringify({ id: "job_cold_queue", status: "IN_QUEUE", delayTime: queueClockMs - 10_000 }),
              { status: 200, headers: { "content-type": "application/json" } },
            );
          }
          if (url.endsWith("/cancel/job_cold_queue")) {
            return new Response(
              JSON.stringify({ id: "job_cold_queue", status: "CANCELLED" }),
              { status: 200, headers: { "content-type": "application/json" } },
            );
          }
          throw new Error(`unexpected queue URL ${url}`);
        },
      },
    );
    assert.equal(queueTimeoutResult.clock, undefined);
    assert.equal(queueTimeoutResult.evidence.status, "timeout");
    assert.equal(queueTimeoutResult.evidence.timeoutPhase, "lockWait");
    assert.equal(
      queueCalls.filter((c) => c.method === "POST" && c.url.endsWith("/run")).length,
      1,
      "single-attempt /run with zero retries",
    );
    assert.equal(
      queueCalls.filter((c) => c.method === "POST" && c.url.endsWith("/cancel/job_cold_queue"))
        .length,
      1,
      "IN_QUEUE > 15s cancels the queued RunPod job",
    );
    const failOpenSelection = selectAcousticSubtitleClock({
      text: "สคริปต์ใหม่ที่ยังไม่อยู่ในแคช 2026",
      maxCardChars: 34,
      existingTimingSource: "tts_segment_timing",
      result: queueTimeoutResult,
    });
    assert.equal(
      failOpenSelection.replacement,
      undefined,
      "timeout fails open and preserves existing tts_segment_timing clock",
    );

    // 3e. Provider FAILED error containing echoed customer text never leaks into evidence or logs
    const failedResult = await runRunpodSubtitleAlign(
      {
        audioUrl: "/api/renders/hero139.wav",
        text: "อีกสคริปต์ลับเฉพาะ_SENSITIVE_TEXT_999",
        audioDurationMs: clipDurationMs,
        mode: "apply",
      },
      {
        env: happyEnv,
        rootDir: tmpDir,
        sleepImpl: async () => {},
        fetchImpl: async (input) => {
          const url = String(input);
          if (url.endsWith("/run")) {
            return new Response(JSON.stringify({ id: "job_fail_1", status: "IN_QUEUE" }), {
              status: 200,
              headers: { "content-type": "application/json" },
            });
          }
          return new Response(
            JSON.stringify({
              id: "job_fail_1",
              status: "FAILED",
              error: "Traceback echoing อีกสคริปต์ลับเฉพาะ_SENSITIVE_TEXT_999",
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        },
      },
    );
    assert.equal(failedResult.evidence.status, "unavailable");
    assert.equal(failedResult.clock, undefined);

    // 3f. runAcousticSubtitleWorker delegates when SUBTITLE_ACOUSTIC_BACKEND=runpod and fails open
    process.env.SUBTITLE_ACOUSTIC_BACKEND = "runpod";
    delete process.env.RUNPOD_SUBTITLE_ALIGN_ENDPOINT_ID;
    delete process.env.RUNPOD_API_KEY;
    const workerMissing = await runAcousticSubtitleWorker({
      audioUrl: "/api/renders/hero139.wav",
      text: secretScript,
      audioDurationMs: clipDurationMs,
      mode: "shadow",
    });
    assert.equal(workerMissing.evidence.status, "unavailable");

    // Verify zero raw script text or API key in evidence, cache, or logs
    const cacheFiles = await fs.readdir(cacheDir);
    const cachedBodies = await Promise.all(
      cacheFiles.map((name) => fs.readFile(path.join(cacheDir, name), "utf8")),
    );
    const combinedArtifacts = [
      JSON.stringify(happyFirst.evidence),
      JSON.stringify(queueTimeoutResult.evidence),
      JSON.stringify(failedResult.evidence),
      ...cachedBodies,
      ...logCapture,
    ].join("\n");
    for (const forbidden of [
      "ความลับสุดยอดห้ามรั่วไหลเด็ดขาด",
      "SENSITIVE_TEXT_999",
      "rp_secret_test_key",
    ]) {
      assert(
        !combinedArtifacts.includes(forbidden),
        `sensitive string "${forbidden}" must never enter evidence, cache, or logs`,
      );
    }

    // 4. Orchestrator Hero AI Voice (`omnivoice`) coverage check
    const orchestratorSrc = await fs.readFile(
      path.join(process.cwd(), "src/lib/mcp/orchestrator.ts"),
      "utf8",
    );
    assert.match(
      orchestratorSrc,
      /provider === "gemini" \|\| provider === "omnivoice"/,
      "orchestrator enables acoustic subtitle mode for both gemini and omnivoice",
    );
  } finally {
    console.warn = origWarn;
    console.error = origError;
    console.info = origInfo;
    for (const key of Object.keys(process.env)) {
      if (!(key in originalEnv)) delete process.env[key];
    }
    Object.assign(process.env, originalEnv);
    await fs.rm(tmpDir, { recursive: true, force: true });
  }

  console.log(
    "HERO-139 spoken-Thai CTC projection, silent garan handling, and RunPod fail-open transport: ALL PASS",
  );
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
