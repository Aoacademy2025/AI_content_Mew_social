import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  ACOUSTIC_CLOCK_VERSION,
  ACOUSTIC_MODEL_REVISION,
  type AcousticCharacter,
} from "../src/lib/acoustic-subtitle-clock";
import {
  ACOUSTIC_DISAGREEMENT_APPLY_MAX_MS,
  ACOUSTIC_DISAGREEMENT_APPLY_MEDIAN_MS,
  ACOUSTIC_DISAGREEMENT_APPLY_MIN_VERIFIED_SHARE,
  ACOUSTIC_PARTIAL_APPLY_MIN_VERIFIED_SHARE,
  selectAcousticSubtitleClock,
} from "../src/lib/acoustic-subtitle-selection";
import {
  runAcousticSubtitleWorker,
  shutdownAcousticSubtitleDaemon,
  type AcousticWorkerResult,
} from "../src/lib/acoustic-subtitle-worker";
import { matchCaptionTimedWords } from "../src/lib/caption-timed-words";
import {
  buildEditorialSubtitleOverlay,
  buildHeroSubtitleOverlayConfig,
} from "../src/lib/hero-editorial";
import { tokenizeWords, type TimedWord } from "../src/lib/tts-timing";
import {
  DEFAULT_V2_SUB,
  buildV2BurnConfig,
} from "../src/app/(dashboard)/video-editor/_v2/subtitle-style";

// Child-process checks for module-load env thresholds
if (process.env.HERO_VERIFY_140_ENV_MODE === "global_raised") {
  assert.equal(ACOUSTIC_PARTIAL_APPLY_MIN_VERIFIED_SHARE, 0.95);
  assert.equal(
    ACOUSTIC_DISAGREEMENT_APPLY_MIN_VERIFIED_SHARE,
    0.95,
    "raising SUBTITLE_ACOUSTIC_MIN_VERIFIED_SHARE lifts disagreement floor when unset",
  );
  console.log("HERO-140 child global_raised PASS");
  process.exit(0);
}

if (process.env.HERO_VERIFY_140_ENV_MODE === "explicit_disagreement") {
  assert.equal(ACOUSTIC_PARTIAL_APPLY_MIN_VERIFIED_SHARE, 0.95);
  assert.equal(ACOUSTIC_DISAGREEMENT_APPLY_MIN_VERIFIED_SHARE, 0.8);
  assert.equal(ACOUSTIC_DISAGREEMENT_APPLY_MAX_MS, 600);
  assert.equal(ACOUSTIC_DISAGREEMENT_APPLY_MEDIAN_MS, 250);
  console.log("HERO-140 child explicit_disagreement PASS");
  process.exit(0);
}

function build76WordSyntheticScript(): string {
  // 19 clauses x 4 unambiguous Thai words = 76 words total
  const clause = "ร้านกาแฟเปิดเช้า";
  const wordsPerClause = tokenizeWords(clause);
  assert.equal(wordsPerClause.length, 4, "synthetic 4-word clause invariant");
  return Array.from({ length: 19 }, () => clause).join(" ");
}

function buildPartialWorkerResult(
  text: string,
  words: Array<{ word: string; startChar: number; endChar: number }>,
  droppedWordIndices: ReadonlySet<number>,
  mode: "apply" | "shadow" = "apply",
): { result: AcousticWorkerResult; audioDurationMs: number } {
  const characters: AcousticCharacter[] = [];
  let cursorMs = 200;
  for (let wIdx = 0; wIdx < words.length; wIdx++) {
    const w = words[wIdx];
    if (droppedWordIndices.has(wIdx)) {
      cursorMs += 180;
      continue;
    }
    for (let cIdx = w.startChar; cIdx < w.endChar; cIdx++) {
      characters.push({
        startChar: cIdx,
        endChar: cIdx + 1,
        startMs: cursorMs,
        endMs: cursorMs + 40,
        confidence: 0.98,
      });
      cursorMs += 40;
    }
    cursorMs += 30;
  }
  const audioDurationMs = cursorMs + 1_000;
  return {
    audioDurationMs,
    result: {
      evidence: {
        status: "partial",
        version: ACOUSTIC_CLOCK_VERSION,
        modelRevision: ACOUSTIC_MODEL_REVISION,
        mode,
        applied: false,
        durationMs: 12,
      },
      clock: {
        version: ACOUSTIC_CLOCK_VERSION,
        modelRevision: ACOUSTIC_MODEL_REVISION,
        audioHash: "synthetic-audio-hash",
        textHash: "synthetic-text-hash",
        audioDurationMs,
        characters,
      },
    },
  };
}

function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function verifyDisagreementAwareSelection() {
  assert.equal(ACOUSTIC_PARTIAL_APPLY_MIN_VERIFIED_SHARE, 0.9);
  assert.equal(ACOUSTIC_DISAGREEMENT_APPLY_MIN_VERIFIED_SHARE, 0.78);
  assert.equal(ACOUSTIC_DISAGREEMENT_APPLY_MAX_MS, 450);
  assert.equal(ACOUSTIC_DISAGREEMENT_APPLY_MEDIAN_MS, 180);

  const script76 = build76WordSyntheticScript();
  const words76 = tokenizeWords(script76);
  assert.equal(words76.length, 76, "synthetic Thai script has exact 76 words");

  // Drop 12 interior words -> 64/76 = 84.21% verified share
  const dropped12 = new Set<number>([3, 7, 11, 15, 19, 23, 27, 31, 35, 39, 43, 47]);
  assert.equal(dropped12.size, 12);
  const { result: partial64of76 } = buildPartialWorkerResult(script76, words76, dropped12, "apply");

  // Baseline probe (in apply mode with zero existingWords -> not applied since 64/76 < 0.9)
  const noExisting = selectAcousticSubtitleClock({
    text: script76,
    maxCardChars: 32,
    existingTimingSource: "forced_alignment",
    result: partial64of76,
  });
  assert.equal(noExisting.evidence.verifiedWordCount, 64);
  assert.equal(noExisting.evidence.totalWordCount, 76);
  assert.equal(noExisting.evidence.applied, false, "without disagreement evidence, 84.2% stays below 90% cliff");
  assert.equal(noExisting.replacement, undefined);

  // Obtain exact projected CTC word start times via tts_segment_timing repair
  const referenceProjected = selectAcousticSubtitleClock({
    text: script76,
    maxCardChars: 32,
    existingTimingSource: "tts_segment_timing",
    result: partial64of76,
  });
  assert(referenceProjected.replacement, "tts_segment_timing repairs at 84.2%");
  const ctcWords = referenceProjected.replacement.words;

  // Build existingWords with exact disagreementMaxMs = 1427 and disagreementMedianMs = 307 across the 64 verified words
  let verifiedSeen = 0;
  const driftedExistingWords: TimedWord[] = ctcWords.map((w, idx) => {
    if (dropped12.has(idx)) return { ...w };
    verifiedSeen += 1;
    // 64 verified words sorted deltas:
    // first 31 words -> +120ms, 32nd & 33rd -> +307ms (median = (307 + 307)/2 = 307),
    // 34th..63rd -> +410ms, 64th -> +1427ms (max = 1427)
    const delta =
      verifiedSeen <= 31 ? 120
        : verifiedSeen <= 33 ? 307
          : verifiedSeen <= 63 ? 410
            : 1427;
    return { ...w, startMs: w.startMs + delta, endMs: w.endMs + delta };
  });
  assert.equal(verifiedSeen, 64);

  // 1a. 84.2% (64/76) with disagreementMaxMs=1427, disagreementMedianMs=307 -> applied: true
  const driftApplied = selectAcousticSubtitleClock({
    text: script76,
    maxCardChars: 32,
    existingTimingSource: "forced_alignment",
    result: partial64of76,
    existingWords: driftedExistingWords,
  });
  assert.equal(driftApplied.evidence.status, "partial");
  assert.equal(driftApplied.evidence.verifiedWordCount, 64);
  assert.equal(driftApplied.evidence.totalWordCount, 76);
  assert.equal(driftApplied.evidence.disagreementMaxMs, 1427);
  assert.equal(driftApplied.evidence.disagreementMedianMs, 307);
  assert.equal(driftApplied.evidence.applied, true, "84.2% partial CTC overrides drifted forced_alignment");
  assert(driftApplied.replacement, "replacement clock returned when driftProvenPartial holds");

  // 1b. 84.2% (64/76) with small drift (max=200, median=80) -> applied: false
  let smallSeen = 0;
  const smallDriftExistingWords: TimedWord[] = ctcWords.map((w, idx) => {
    if (dropped12.has(idx)) return { ...w };
    smallSeen += 1;
    const delta = smallSeen <= 63 ? 80 : 200;
    return { ...w, startMs: w.startMs + delta, endMs: w.endMs + delta };
  });
  const smallDriftResult = selectAcousticSubtitleClock({
    text: script76,
    maxCardChars: 32,
    existingTimingSource: "forced_alignment",
    result: partial64of76,
    existingWords: smallDriftExistingWords,
  });
  assert.equal(smallDriftResult.evidence.disagreementMaxMs, 200);
  assert.equal(smallDriftResult.evidence.disagreementMedianMs, 80);
  assert.equal(smallDriftResult.evidence.applied, false, "small drift keeps complete forced_alignment");
  assert.equal(smallDriftResult.replacement, undefined);

  // 1c. 70% verified share with large drift -> applied: false (test both 53/76 = 69.7% and 7/10 = 70.0%)
  const dropped23 = new Set<number>(Array.from({ length: 23 }, (_, i) => i * 3 + 1));
  const { result: partial53of76 } = buildPartialWorkerResult(script76, words76, dropped23, "apply");
  const lowShare76 = selectAcousticSubtitleClock({
    text: script76,
    maxCardChars: 32,
    existingTimingSource: "forced_alignment",
    result: partial53of76,
    existingWords: driftedExistingWords,
  });
  assert.equal(lowShare76.evidence.verifiedWordCount, 53);
  assert.equal(lowShare76.evidence.applied, false);
  assert.equal(lowShare76.replacement, undefined);

  const script10 = "ร้านกาแฟเปิดเช้าร้านขนมเปิดสายวันเสาร์";
  const words10 = tokenizeWords(script10);
  assert.equal(words10.length, 10);
  const { result: partial7of10 } = buildPartialWorkerResult(script10, words10, new Set([2, 5, 8]), "apply");
  const ref10 = selectAcousticSubtitleClock({
    text: script10,
    maxCardChars: 32,
    existingTimingSource: "tts_segment_timing",
    result: partial7of10,
  });
  assert(ref10.replacement);
  const drifted10 = ref10.replacement.words.map((w) => ({
    ...w,
    startMs: w.startMs + 1500,
    endMs: w.endMs + 1500,
  }));
  const exact70Percent = selectAcousticSubtitleClock({
    text: script10,
    maxCardChars: 32,
    existingTimingSource: "forced_alignment",
    result: partial7of10,
    existingWords: drifted10,
  });
  assert.equal(exact70Percent.evidence.verifiedWordCount, 7);
  assert.equal(exact70Percent.evidence.totalWordCount, 10);
  assert.equal(exact70Percent.evidence.disagreementMaxMs, 1500);
  assert.equal(exact70Percent.evidence.applied, false, "70% verified share stays rejected even with 1.5s drift");
  assert.equal(exact70Percent.replacement, undefined);

  // Shadow mode & provider_alignment / upload_transcription stay protected even with large drift
  const shadowDrift = selectAcousticSubtitleClock({
    text: script76,
    maxCardChars: 32,
    existingTimingSource: "forced_alignment",
    result: buildPartialWorkerResult(script76, words76, dropped12, "shadow").result,
    existingWords: driftedExistingWords,
  });
  assert.equal(shadowDrift.evidence.disagreementMaxMs, 1427);
  assert.equal(shadowDrift.evidence.applied, false);
  assert.equal(shadowDrift.replacement, undefined);

  for (const protectedSource of ["provider_alignment", "upload_transcription"]) {
    const res = selectAcousticSubtitleClock({
      text: script76,
      maxCardChars: 32,
      existingTimingSource: protectedSource,
      result: partial64of76,
      existingWords: driftedExistingWords,
    });
    assert.equal(res.evidence.applied, false, `${protectedSource} stays protected`);
    assert.equal(res.replacement, undefined);
  }

  // Child env override checks
  const selfPath = fileURLToPath(import.meta.url);
  const childGlobal = spawnSync(process.execPath, [...process.execArgv, selfPath], {
    env: {
      ...process.env,
      SUBTITLE_ACOUSTIC_MIN_VERIFIED_SHARE: "0.95",
      HERO_VERIFY_140_ENV_MODE: "global_raised",
    },
    encoding: "utf8",
  });
  assert.equal(childGlobal.status, 0, `${childGlobal.stdout}\n${childGlobal.stderr}`);

  const childExplicit = spawnSync(process.execPath, [...process.execArgv, selfPath], {
    env: {
      ...process.env,
      SUBTITLE_ACOUSTIC_MIN_VERIFIED_SHARE: "0.95",
      SUBTITLE_ACOUSTIC_DISAGREEMENT_MIN_VERIFIED_SHARE: "0.80",
      SUBTITLE_ACOUSTIC_DISAGREEMENT_MAX_MS: "600",
      SUBTITLE_ACOUSTIC_DISAGREEMENT_MEDIAN_MS: "250",
      HERO_VERIFY_140_ENV_MODE: "explicit_disagreement",
    },
    encoding: "utf8",
  });
  assert.equal(childExplicit.status, 0, `${childExplicit.stdout}\n${childExplicit.stderr}`);
}

async function verifyWarmDaemonWorker() {
  const originalCwd = process.cwd();
  const originalEnv = { ...process.env };
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "hero-140-daemon-test-"));
  try {
    await fs.mkdir(path.join(dir, "public/renders"), { recursive: true });
    await fs.mkdir(path.join(dir, "scripts/subtitle-alignment"), { recursive: true });
    const wavPath = path.join(dir, "public/renders/voice.wav");
    await fs.writeFile(wavPath, Buffer.alloc(128, 3));

    const pidLog = path.join(dir, "pids.txt");
    const argvLog = path.join(dir, "argv.txt");
    const runnerPath = path.join(dir, "scripts/subtitle-alignment/engine.py");
    await fs.writeFile(
      runnerPath,
      `// # HERO_ACOUSTIC_DAEMON_V1
const fs = require("node:fs");
const crypto = require("node:crypto");
const readline = require("node:readline");

fs.appendFileSync(${JSON.stringify(pidLog)}, String(process.pid) + "\\n");
fs.appendFileSync(${JSON.stringify(argvLog)}, JSON.stringify(process.argv.slice(2)) + "\\n");

if (process.argv[2] !== "--daemon") {
  let raw = "";
  process.stdin.on("data", (c) => (raw += c));
  process.stdin.on("end", () => {
    const req = JSON.parse(raw);
    console.log(JSON.stringify({
      version: ${JSON.stringify(ACOUSTIC_CLOCK_VERSION)},
      modelRevision: ${JSON.stringify(ACOUSTIC_MODEL_REVISION)},
      audioHash: req.audioHash,
      textHash: crypto.createHash("sha256").update(req.text).digest("hex"),
      audioDurationMs: 4000,
      characters: [...req.text].map((_, i) => ({
        startChar: i, endChar: i + 1, startMs: 100 + i * 50, endMs: 140 + i * 50, confidence: 0.99,
      })),
      diagnostics: { phaseTimingsMs: { lockWait: 1, modelLoad: 40, audioDecode: 2, emissions: 10, alignment: 3 }, audioLengthBucket: "lt_30s" },
    }));
  });
} else {
  let warm = false;
  const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
  rl.on("line", (line) => {
    if (!line.trim()) return;
    const req = JSON.parse(line);
    process.stderr.write("HERO_ACOUSTIC_PHASE=lockWait\\n");
    const modelLoad = warm ? 0 : 35;
    if (!warm) {
      process.stderr.write("HERO_ACOUSTIC_PHASE=modelLoad\\n");
      warm = true;
    }
    if (req.text === "จำลองค้างในดีมอน") {
      process.stderr.write("HERO_ACOUSTIC_PHASE=emissions\\n");
      setInterval(() => {}, 1000);
      return;
    }
    const respond = () => {
      process.stderr.write("HERO_ACOUSTIC_PHASE=alignment\\n");
      process.stdout.write(JSON.stringify({
        version: ${JSON.stringify(ACOUSTIC_CLOCK_VERSION)},
        modelRevision: ${JSON.stringify(ACOUSTIC_MODEL_REVISION)},
        audioHash: req.audioHash,
        textHash: crypto.createHash("sha256").update(req.text).digest("hex"),
        audioDurationMs: 4000,
        characters: [...req.text].map((_, i) => ({
          startChar: i, endChar: i + 1, startMs: 100 + i * 50, endMs: 140 + i * 50, confidence: 0.99,
        })),
        diagnostics: { phaseTimingsMs: { lockWait: 1, modelLoad, audioDecode: 2, emissions: 12, alignment: 3 }, audioLengthBucket: "lt_30s" },
      }) + "\\n");
    };
    if (req.text === "จำลองงานแรกใช้เวลา") {
      setTimeout(respond, 220);
      return;
    }
    respond();
  });
}
`,
    );

    process.chdir(dir);
    process.env.SUBTITLE_ACOUSTIC_PYTHON = process.execPath;
    process.env.SUBTITLE_ACOUSTIC_CACHE_DIR = path.join(dir, "cache");
    delete process.env.SUBTITLE_ACOUSTIC_DAEMON;
    delete process.env.SUBTITLE_ACOUSTIC_BACKEND;

    // 2a. Two consecutive uncached calls reuse the exact same warm PID (modelLoad: 35 -> 0)
    const call1 = await runAcousticSubtitleWorker({
      audioUrl: "/api/renders/voice.wav",
      text: "ร้านอาหารเช้า",
      audioDurationMs: 4000,
      mode: "apply",
      budgetMs: 3000,
    });
    assert(call1.clock, "1st daemon call returns aligned clock");
    assert.equal(call1.evidence.cacheHit, false);
    assert.equal(call1.evidence.phaseTimingsMs?.modelLoad, 35);

    const call2 = await runAcousticSubtitleWorker({
      audioUrl: "/api/renders/voice.wav",
      text: "ขนมปังอบร้อน",
      audioDurationMs: 4000,
      mode: "apply",
      budgetMs: 3000,
    });
    assert(call2.clock, "2nd uncached daemon call returns aligned clock");
    assert.equal(call2.evidence.cacheHit, false);
    assert.equal(call2.evidence.phaseTimingsMs?.modelLoad, 0, "2nd call reuses warm model with modelLoad=0");

    let pids = (await fs.readFile(pidLog, "utf8")).trim().split(/\r?\n/).map(Number);
    assert.equal(pids.length, 1, "exactly 1 daemon spawn across 2 consecutive uncached calls");
    const firstDaemonPid = pids[0];
    assert(isProcessAlive(firstDaemonPid), "warm daemon stays alive idle between requests");

    // 2b. Active timeout kills stuck daemon and 3rd valid call cleanly respawns a fresh PID
    const hung = await runAcousticSubtitleWorker({
      audioUrl: "/api/renders/voice.wav",
      text: "จำลองค้างในดีมอน",
      audioDurationMs: 4000,
      mode: "apply",
      budgetMs: 90,
    });
    assert.equal(hung.clock, undefined);
    assert.equal(hung.evidence.status, "timeout");
    assert.equal(hung.evidence.timeoutPhase, "emissions");

    const call3 = await runAcousticSubtitleWorker({
      audioUrl: "/api/renders/voice.wav",
      text: "กาแฟสดหอมกรุ่น",
      audioDurationMs: 4000,
      mode: "apply",
      budgetMs: 3000,
    });
    assert(call3.clock, "call after active timeout respawns daemon cleanly");
    assert.equal(call3.evidence.phaseTimingsMs?.modelLoad, 35);

    pids = (await fs.readFile(pidLog, "utf8")).trim().split(/\r?\n/).map(Number);
    assert.equal(pids.length, 2, "second daemon spawned after active timeout");
    const secondDaemonPid = pids[1];
    assert.notEqual(secondDaemonPid, firstDaemonPid);

    // 2c. Queued waiter timeout resolves lockWait WITHOUT killing the active request
    const [activeSlow, queuedShort] = await Promise.all([
      runAcousticSubtitleWorker({
        audioUrl: "/api/renders/voice.wav",
        text: "จำลองงานแรกใช้เวลา",
        audioDurationMs: 4000,
        mode: "apply",
        budgetMs: 3000,
      }),
      runAcousticSubtitleWorker({
        audioUrl: "/api/renders/voice.wav",
        text: "งานรอคิวหมดเวลาก่อน",
        audioDurationMs: 4000,
        mode: "apply",
        budgetMs: 50,
      }),
    ]);
    assert.equal(queuedShort.clock, undefined);
    assert.equal(queuedShort.evidence.status, "timeout");
    assert.equal(queuedShort.evidence.timeoutPhase, "lockWait", "queued waiter times out in lockWait");
    assert(activeSlow.clock, "active request finishes undisturbed when queued waiter expires");
    assert.equal(activeSlow.evidence.phaseTimingsMs?.modelLoad, 0);

    const callAfterQueueTimeout = await runAcousticSubtitleWorker({
      audioUrl: "/api/renders/voice.wav",
      text: "ชามะนาวเย็นชื่นใจ",
      audioDurationMs: 4000,
      mode: "apply",
      budgetMs: 3000,
    });
    assert(callAfterQueueTimeout.clock);
    assert.equal(callAfterQueueTimeout.evidence.phaseTimingsMs?.modelLoad, 0);
    pids = (await fs.readFile(pidLog, "utf8")).trim().split(/\r?\n/).map(Number);
    assert.equal(pids.length, 2, "warm daemon was NOT killed by queued waiter timeout");

    // 2d. SUBTITLE_ACOUSTIC_DAEMON=0 uses one-shot mode; shutdownAcousticSubtitleDaemon() cleans up
    await shutdownAcousticSubtitleDaemon();
    assert(!isProcessAlive(secondDaemonPid), "shutdownAcousticSubtitleDaemon terminates warm daemon");

    process.env.SUBTITLE_ACOUSTIC_DAEMON = "0";
    const oneShot = await runAcousticSubtitleWorker({
      audioUrl: "/api/renders/voice.wav",
      text: "โหมดโปรเซสเดียว",
      audioDurationMs: 4000,
      mode: "apply",
      budgetMs: 3000,
    });
    assert(oneShot.clock);
    const argvs = (await fs.readFile(argvLog, "utf8")).trim().split(/\r?\n/).map((l) => JSON.parse(l));
    assert.deepEqual(argvs[0], ["--daemon"]);
    assert.deepEqual(argvs[argvs.length - 1], [], "SUBTITLE_ACOUSTIC_DAEMON=0 runs one-shot argv");
  } finally {
    await shutdownAcousticSubtitleDaemon();
    process.chdir(originalCwd);
    for (const key of Object.keys(process.env)) {
      if (!(key in originalEnv)) delete process.env[key];
    }
    Object.assign(process.env, originalEnv);
    await fs.rm(dir, { recursive: true, force: true });
  }
}

function verifyThaiPenClusterTokenization() {
  const standaloneCases: Array<[string, string[]]> = [
    ["เป็นกล่อง", ["เป็น", "กล่อง"]],
    ["เป็นกลุ่ม", ["เป็น", "กลุ่ม"]],
    ["เป็นกลาง", ["เป็น", "กลาง"]],
    ["เป็นกรด", ["เป็น", "กรด"]],
  ];
  for (const [input, expected] of standaloneCases) {
    const tokens = tokenizeWords(input);
    assert.deepEqual(
      tokens.map((t) => t.word),
      expected,
      `tokenizeWords("${input}") keeps cluster whole`,
    );
    assert(
      tokens.every((t) => input.slice(t.startChar, t.endChar) === t.word),
      `exact UTF-16 offsets for "${input}"`,
    );
  }

  const sentenceCases: Array<[string, string[]]> = [
    ["ซื้อเป็นกล่องไปฝาก", ["ซื้อ", "เป็น", "กล่อง", "ไป", "ฝาก"]],
    ["จัดของเป็นกลุ่มย่อย", ["จัด", "ของ", "เป็น", "กลุ่ม", "ย่อย"]],
    ["ไม่เป็นกลางเลย", ["ไม่", "เป็น", "กลาง", "เลย"]],
    ["น้ำส้มมีค่าเป็นกรดอ่อน", ["น้ำส้ม", "มี", "ค่า", "เป็น", "กรด", "อ่อน"]],
  ];
  for (const [sentence, expectedMustContain] of sentenceCases) {
    const tokens = tokenizeWords(sentence);
    const words = tokens.map((t) => t.word);
    assert(!words.includes("เป็นก"), `never emits broken "เป็นก" in "${sentence}"`);
    for (const expectedWord of expectedMustContain) {
      assert(words.includes(expectedWord), `"${sentence}" contains whole token "${expectedWord}" (got ${words.join("|")})`);
    }
    assert(tokens.every((t) => sentence.slice(t.startChar, t.endChar) === t.word));
  }
}

function verifyLexicalPopupWordGuard() {
  const timedWords = [
    { word: "เช้านี้", startChar: 0, endChar: 7, startMs: 0, endMs: 480 },
    { word: "ชง", startChar: 7, endChar: 9, startMs: 480, endMs: 730 },
    { word: "กาแฟ", startChar: 9, endChar: 13, startMs: 730, endMs: 1030 }, // bleeds +30ms past 1000ms
    { word: "เสิร์ฟ", startChar: 14, endChar: 20, startMs: 1030, endMs: 1350 },
    { word: "คู่", startChar: 20, endChar: 23, startMs: 1350, endMs: 1600 },
    { word: "ขนมปัง", startChar: 23, endChar: 29, startMs: 1600, endMs: 1970 },
    { word: "ร้อน", startChar: 30, endChar: 34, startMs: 1970, endMs: 2400 }, // bleeds -30ms before 2000ms
    { word: "ทุกวัน", startChar: 34, endChar: 40, startMs: 2400, endMs: 3000 },
  ];

  // Direct unit check on matchCaptionTimedWords with both leading & trailing ±30ms bleed
  const trimmedBoth = matchCaptionTimedWords({
    captionText: "เสิร์ฟคู่ขนมปัง!",
    startMs: 1000,
    endMs: 2000,
    startFrame: 30,
    endFrame: 60,
    fps: 30,
    timedWords,
  });
  assert.deepEqual(
    trimmedBoth.map((w) => w.word),
    ["เสิร์ฟ", "คู่", "ขนมปัง"],
    "trims 1 leading and 1 trailing ±30ms bleeding neighbor word while keeping valid words",
  );

  // Leading-only bleed (endMs = 1980 excludes trailing "ร้อน" via 1970 < 1960 === false)
  const trimmedLeading = matchCaptionTimedWords({
    captionText: "เสิร์ฟคู่ขนมปัง",
    startMs: 1000,
    endMs: 1980,
    startFrame: 30,
    endFrame: 59,
    fps: 30,
    timedWords,
  });
  assert.deepEqual(trimmedLeading.map((w) => w.word), ["เสิร์ฟ", "คู่", "ขนมปัง"]);

  // Trailing-only bleed (startMs = 1020 excludes leading "กาแฟ" via 1030 > 1040 === false)
  const trimmedTrailing = matchCaptionTimedWords({
    captionText: "เสิร์ฟคู่ขนมปัง",
    startMs: 1020,
    endMs: 2000,
    startFrame: 31,
    endFrame: 60,
    fps: 30,
    timedWords,
  });
  assert.deepEqual(trimmedTrailing.map((w) => w.word), ["เสิร์ฟ", "คู่", "ขนมปัง"]);

  // Verify BOTH buildV2BurnConfig and buildEditorialSubtitleOverlay:
  // - Card 0: exact match ("เช้านี้ชงกาแฟ", 0..1030ms) -> keeps words
  // - Card 1: ±30ms edge bleed on both sides ("เสิร์ฟคู่ขนมปัง", 1000..2000ms) -> keeps trimmed 3 words
  // - Card 2: retimed card dragged across earlier words ("ร้อนทุกวัน", dragged to 1200..2200ms) -> strips words
  // - Card 3: edited card text ("เมนูใหม่ประจำร้าน", 2400..3000ms) -> strips words
  const captions = [
    { text: "เช้านี้ชงกาแฟ", startMs: 0, endMs: 1030, tag: "hook" as const },
    { text: "เสิร์ฟคู่ขนมปัง", startMs: 1000, endMs: 2000, tag: "body" as const },
    { text: "ร้อนทุกวัน", startMs: 1200, endMs: 2200, tag: "body" as const },
    { text: "เมนูใหม่ประจำร้าน", startMs: 2400, endMs: 3000, tag: "cta" as const },
  ];

  const v2Burn = buildV2BurnConfig(
    "/api/renders/synthetic.mp4",
    captions,
    3000,
    DEFAULT_V2_SUB,
    30,
    {},
    undefined,
    undefined,
    undefined,
    0,
    "none",
    timedWords,
  );
  assert.deepEqual(
    v2Burn.keywordPopups[0]?.words?.map((w) => w.word),
    ["เช้านี้", "ชง", "กาแฟ"],
  );
  assert.deepEqual(
    v2Burn.keywordPopups[1]?.words?.map((w) => w.word),
    ["เสิร์ฟ", "คู่", "ขนมปัง"],
  );
  assert.equal(
    v2Burn.keywordPopups[2]?.words,
    undefined,
    "buildV2BurnConfig strips stale words when a card is retimed across another phrase",
  );
  assert.equal(
    v2Burn.keywordPopups[3]?.words,
    undefined,
    "buildV2BurnConfig strips stale words when card text is edited",
  );

  assert.equal(buildEditorialSubtitleOverlay, buildHeroSubtitleOverlayConfig);
  const editorial = buildEditorialSubtitleOverlay({
    baseVideoUrl: "/api/renders/synthetic.mp4",
    captions,
    durationMs: 3000,
    fps: 30,
    design: {
      fontFamily: "Kanit",
      positionTopPercent: 82,
      fontSize: 80,
      fontWeight: 900,
      color: "#FFFFFF",
      accentColor: "#FFE500",
      stylePreset: "karaoke-box",
      textEffect: "karaoke",
    },
    words: timedWords,
  });
  assert.deepEqual(
    editorial.keywordPopups[0]?.words?.map((w) => w.word),
    ["เช้านี้", "ชง", "กาแฟ"],
  );
  assert.deepEqual(
    editorial.keywordPopups[1]?.words?.map((w) => w.word),
    ["เสิร์ฟ", "คู่", "ขนมปัง"],
  );
  assert.equal(
    editorial.keywordPopups[2]?.words,
    undefined,
    "buildEditorialSubtitleOverlay strips stale words on retimed card",
  );
  assert.equal(
    editorial.keywordPopups[3]?.words,
    undefined,
    "buildEditorialSubtitleOverlay strips stale words on edited card",
  );
}

async function main() {
  await verifyDisagreementAwareSelection();
  await verifyWarmDaemonWorker();
  verifyThaiPenClusterTokenization();
  verifyLexicalPopupWordGuard();
  console.log(
    "HERO-140 subtitle sync PASS: disagreement-aware partial CTC override, warm --daemon reuse/timeout/queue isolation, Thai เป็น+[รลว] tokenization, and lexical popup word guard",
  );
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
