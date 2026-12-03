import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  ACOUSTIC_CLOCK_VERSION,
  ACOUSTIC_MODEL_REVISION,
  MAX_ACOUSTIC_AUDIO_DURATION_MS,
  MAX_ACOUSTIC_AUDIO_DURATION_SEC,
  isSupportedAcousticAudioDurationMs,
  projectAcousticClock,
  type AcousticCharacter,
} from "../src/lib/acoustic-subtitle-clock";
import { selectAcousticSubtitleClock } from "../src/lib/acoustic-subtitle-selection";
import {
  DEFAULT_ACOUSTIC_QUEUE_BUDGET_MS,
  runAcousticSubtitleWorker,
  shutdownAcousticSubtitleDaemon,
} from "../src/lib/acoustic-subtitle-worker";
import {
  audioLengthBucket,
  runRunpodSubtitleAlign,
  validAcousticCharacters,
} from "../src/lib/runpod-subtitle-align";
import { tokenizeWords } from "../src/lib/tts-timing";

function resolvePython3AbsolutePath(): string {
  const out = execFileSync("python3", ["-c", "import sys; print(sys.executable)"], {
    encoding: "utf8",
  }).trim();
  assert(path.isAbsolute(out), `expected absolute python3 executable, got "${out}"`);
  return out;
}

function makeCharactersForText(text: string, startMs = 250, stepMs = 45): AcousticCharacter[] {
  const chars: AcousticCharacter[] = [];
  let cursorMs = startMs;
  for (let i = 0; i < text.length; i++) {
    if (/\s/u.test(text[i])) continue;
    chars.push({
      startChar: i,
      endChar: i + 1,
      startMs: cursorMs,
      endMs: cursorMs + stepMs,
      confidence: 0.98,
    });
    cursorMs += stepMs;
  }
  return chars;
}

async function writeMockHero146DaemonRunner(
  runnerPath: string,
  pidLogPath: string,
  callLogPath: string,
) {
  const script = `# HERO_ACOUSTIC_DAEMON_V1
import hashlib
import json
import os
import sys
import time

PID_LOG = ${JSON.stringify(pidLogPath)}
CALL_LOG = ${JSON.stringify(callLogPath)}
VERSION = ${JSON.stringify(ACOUSTIC_CLOCK_VERSION)}
MODEL_REVISION = ${JSON.stringify(ACOUSTIC_MODEL_REVISION)}

with open(PID_LOG, "a", encoding="utf-8") as fh:
    fh.write(f"{os.getpid()}\\n")

def handle_payload(raw_line: str, warm: bool) -> bool:
    req = json.loads(raw_line)
    text = req["text"]
    with open(CALL_LOG, "a", encoding="utf-8") as fh:
        fh.write(f"{os.getpid()}:{text}\\n")

    sys.stderr.write("HERO_ACOUSTIC_PHASE=lockWait\\n")
    sys.stderr.flush()

    lock_delay_ms = int(os.environ.get("HERO146_LOCK_WAIT_MS", "0"))
    if text == "ทดสอบรอข้ามโปรเซสล็อก":
        lock_delay_ms = max(lock_delay_ms, 260)
    if lock_delay_ms > 0:
        time.sleep(lock_delay_ms / 1000.0)

    model_load_ms = 0 if warm else 20
    if not warm:
        sys.stderr.write("HERO_ACOUSTIC_PHASE=modelLoad\\n")
        sys.stderr.flush()

    sys.stderr.write("HERO_ACOUSTIC_PHASE=audioDecode\\n")
    sys.stderr.flush()
    sys.stderr.write("HERO_ACOUSTIC_PHASE=emissions\\n")
    sys.stderr.flush()

    work_ms = 220 if "งานคู่ขนาน" in text else 60
    time.sleep(work_ms / 1000.0)

    sys.stderr.write("HERO_ACOUSTIC_PHASE=alignment\\n")
    sys.stderr.flush()

    duration_ms = 398_000 if "สามร้อยเก้าสิบแปด" in text else 60_000
    chars = []
    cursor_ms = 200
    for idx, ch in enumerate(text):
        if ch.isspace():
            continue
        chars.append({
            "startChar": idx,
            "endChar": idx + 1,
            "startMs": cursor_ms,
            "endMs": cursor_ms + 40,
            "confidence": 0.98,
        })
        cursor_ms += 40

    bucket = "gt_360s" if duration_ms > 360_000 else "30_119s"
    out = {
        "version": VERSION,
        "modelRevision": MODEL_REVISION,
        "audioHash": req["audioHash"],
        "textHash": hashlib.sha256(text.encode("utf-8")).hexdigest(),
        "audioDurationMs": duration_ms,
        "characters": chars,
        "diagnostics": {
            "phaseTimingsMs": {
                "lockWait": lock_delay_ms,
                "modelLoad": model_load_ms,
                "audioDecode": 4,
                "emissions": work_ms,
                "alignment": 3,
            },
            "audioLengthBucket": bucket,
        },
    }
    sys.stdout.write(json.dumps(out) + "\\n")
    sys.stdout.flush()
    return True

if len(sys.argv) > 1 and sys.argv[1] == "--daemon":
    is_warm = False
    while True:
        raw = sys.stdin.buffer.readline(512_001)
        if not raw:
            break
        stripped = raw.decode("utf-8").strip()
        if not stripped:
            continue
        if not handle_payload(stripped, is_warm):
            sys.exit(2)
        is_warm = True
else:
    body = sys.stdin.read().strip()
    if body and not handle_payload(body, False):
        sys.exit(2)
`;
  await fs.writeFile(runnerPath, script, "utf8");
}

async function verifyDurationCapEndToEnd(pythonBin: string) {
  assert.equal(MAX_ACOUSTIC_AUDIO_DURATION_SEC, 480);
  assert.equal(MAX_ACOUSTIC_AUDIO_DURATION_MS, 480_000);
  assert.equal(isSupportedAcousticAudioDurationMs(398_000), true);
  assert.equal(isSupportedAcousticAudioDurationMs(480_000), true);
  assert.equal(isSupportedAcousticAudioDurationMs(480_001), false);
  assert.equal(isSupportedAcousticAudioDurationMs(0), false);
  assert.equal(isSupportedAcousticAudioDurationMs(-1), false);
  assert.equal(isSupportedAcousticAudioDurationMs(Number.NaN), false);

  assert.equal(audioLengthBucket(29_999), "lt_30s");
  assert.equal(audioLengthBucket(30_000), "30_119s");
  assert.equal(audioLengthBucket(120_000), "120_239s");
  assert.equal(audioLengthBucket(240_000), "240_360s");
  assert.equal(audioLengthBucket(360_000), "240_360s");
  assert.equal(audioLengthBucket(360_001), "gt_360s");
  assert.equal(audioLengthBucket(398_000), "gt_360s");
  assert.equal(audioLengthBucket(480_000), "gt_360s");

  // (a1) Real Python engine.py Aligners accept 398s (~400s) and reject 481s, and TS parser + selection aligns it
  const sampleText = "แมว กิน ปลา";
  const pyCheck = spawnSync(
    pythonBin,
    [
      "-c",
      [
        "import json, sys, numpy as np",
        "sys.path.insert(0, 'scripts/subtitle-alignment')",
        "import engine",
        "class _Cfg: pad_token_id = 12",
        "class _Mdl: config = _Cfg()",
        "class _Aligner:",
        "    vocab = {'แ':0,'ม':1,'ว':2,'ก':3,'ิ':4,'น':5,'ป':6,'ล':7,'า':8,'|':11}",
        "    model = _Mdl()",
        "    def emissions(self, audio):",
        "        n = len(audio) // 320",
        "        probs = np.full((n, 13), 1e-4, dtype=np.float32)",
        "        probs[:, 12] = 0.995",
        "        # Place words at ~10s, ~200s, and ~390s (past the old 360s cap) with realistic intra-word spacing",
        "        schedule = [(500,0),(502,1),(504,2),(10000,3),(10002,4),(10004,5),(19500,6),(19502,7),(19504,8)]",
        "        for f, tok in schedule:",
        "            probs[f] = 1e-4",
        "            probs[f, tok] = 0.995",
        "        times = (np.arange(n, dtype=np.float64) * 320 + 160) / 16_000",
        "        return times, np.log(probs)",
        "    def align(self, audio, text, phase_timings, spoken_spans=None):",
        "        return engine.Aligner.align(self, audio, text, phase_timings, spoken_spans=spoken_spans)",
        "a = _Aligner()",
        "res = engine.align_request(a, np.zeros(398 * 16_000, dtype=np.float32), {'text': 'แมว กิน ปลา'}, {})",
        "res['bucket'] = engine.audio_length_bucket(res['audioDurationMs'])",
        "rejected = False",
        "try:",
        "    engine.align_request(a, np.zeros(481 * 16_000, dtype=np.float32), {'text': 'แมว กิน ปลา'}, {})",
        "except ValueError as exc:",
        "    rejected = (str(exc) == 'audio_duration_invalid')",
        "print(json.dumps({'result': res, 'rejected481': rejected}))",
      ].join("\n"),
    ],
    { encoding: "utf8" },
  );
  assert.equal(pyCheck.status, 0, `Python 398s engine check failed: ${pyCheck.stderr}`);
  const parsedPy = JSON.parse(pyCheck.stdout) as {
    result: { audioDurationMs: number; bucket: string; characters: AcousticCharacter[] };
    rejected481: boolean;
  };
  assert.equal(parsedPy.result.audioDurationMs, 398_000);
  assert.equal(parsedPy.result.bucket, "gt_360s");
  assert.equal(parsedPy.rejected481, true, "engine.py rejects >480s with audio_duration_invalid");

  assert.equal(
    validAcousticCharacters(parsedPy.result.characters, 398_000, sampleText.length),
    true,
    "TS validAcousticCharacters accepts 398s engine output",
  );
  assert.equal(
    validAcousticCharacters(parsedPy.result.characters, 480_000, sampleText.length),
    true,
    "TS validAcousticCharacters accepts 480s boundary",
  );
  assert.equal(
    validAcousticCharacters(parsedPy.result.characters, 480_001, sampleText.length),
    false,
    "TS validAcousticCharacters rejects >480s",
  );

  const projected = projectAcousticClock({
    text: sampleText,
    baselineWords: tokenizeWords(sampleText).map((w) => ({ ...w, startMs: 0, endMs: 0 })),
    characters: parsedPy.result.characters,
    audioDurationMs: 398_000,
  });
  assert(projected, "projectAcousticClock projects 398s clip");
  assert.equal(projected.verifiedWordCount, 3);
  assert.deepEqual(projected.uncertainRanges, []);

  const selected = selectAcousticSubtitleClock({
    text: sampleText,
    maxCardChars: 34,
    existingTimingSource: "tts_segment_timing",
    result: {
      evidence: {
        status: "aligned",
        version: ACOUSTIC_CLOCK_VERSION,
        modelRevision: ACOUSTIC_MODEL_REVISION,
        mode: "apply",
        applied: false,
        durationMs: 120,
        audioLengthBucket: "gt_360s",
      },
      clock: {
        version: ACOUSTIC_CLOCK_VERSION,
        modelRevision: ACOUSTIC_MODEL_REVISION,
        audioHash: "hash-398s",
        textHash: "text-398s",
        audioDurationMs: 398_000,
        characters: parsedPy.result.characters,
      },
    },
  });
  assert.equal(selected.evidence.status, "aligned");
  assert.equal(selected.evidence.applied, true);
  assert.equal(selected.replacement?.audioDurationMs, 398_000);
  assert(
    (selected.replacement?.words[2]?.startMs ?? 0) > 360_000,
    "final word timestamp past 360s survives end-to-end projection",
  );

  // (a2) RunPod adapter accepts 398s COMPLETED response end-to-end
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "hero-146-duration-"));
  try {
    await fs.mkdir(path.join(tmpDir, "public/renders"), { recursive: true });
    await fs.mkdir(path.join(tmpDir, "scripts/subtitle-alignment"), { recursive: true });
    await fs.writeFile(path.join(tmpDir, "public/renders/clip398.wav"), Buffer.alloc(256, 5));
    const cacheDir = path.join(tmpDir, "cache");
    const pidLog = path.join(tmpDir, "pids.log");
    const callLog = path.join(tmpDir, "calls.log");
    await writeMockHero146DaemonRunner(
      path.join(tmpDir, "scripts/subtitle-alignment/engine.py"),
      pidLog,
      callLog,
    );

    const runpodEnv: NodeJS.ProcessEnv = {
      SUBTITLE_ACOUSTIC_BACKEND: "runpod",
      RUNPOD_SUBTITLE_ALIGN_ENDPOINT_ID: "ep_hero146_test",
      RUNPOD_API_KEY: "rp_hero146_secret",
      SUBTITLE_ACOUSTIC_CACHE_DIR: cacheDir,
      SUBTITLE_ACOUSTIC_PYTHON: pythonBin,
    };

    const runpod398Text = "ทดสอบคลิปยาวสามร้อยเก้าสิบแปดวินาทีบนรันพอด";
    const runpod398Chars = makeCharactersForText(runpod398Text, 300, 40);
    let runpod398ClockMs = 1_000;
    const runpod398 = await runRunpodSubtitleAlign(
      {
        audioUrl: "/api/renders/clip398.wav",
        text: runpod398Text,
        audioDurationMs: 398_000,
        mode: "apply",
      },
      {
        env: runpodEnv,
        rootDir: tmpDir,
        nowImpl: () => runpod398ClockMs,
        sleepImpl: async (ms) => {
          runpod398ClockMs += ms;
        },
        fetchImpl: async (input) => {
          const url = String(input);
          if (url.endsWith("/run")) {
            return new Response(JSON.stringify({ id: "job_398s", status: "IN_QUEUE" }), {
              status: 200,
              headers: { "content-type": "application/json" },
            });
          }
          return new Response(
            JSON.stringify({
              id: "job_398s",
              status: "COMPLETED",
              output: {
                version: ACOUSTIC_CLOCK_VERSION,
                modelRevision: ACOUSTIC_MODEL_REVISION,
                audioDurationMs: 398_000,
                characters: runpod398Chars,
                phaseTimingsMs: { lockWait: 0, modelLoad: 0, audioDecode: 8, emissions: 2100, alignment: 120 },
              },
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        },
      },
    );
    assert.equal(runpod398.evidence.status, "aligned", "RunPod accepts 398s clip");
    assert.equal(runpod398.evidence.audioLengthBucket, "gt_360s");
    assert.equal(runpod398.clock?.audioDurationMs, 398_000);

    // (b) Pre-flight >480s rejection BEFORE RunPod fetch, local Python spawn, or local fallback
    let fetchHits = 0;
    let fallbackHits = 0;
    const rejectedRunpod = await runRunpodSubtitleAlign(
      {
        audioUrl: "/api/renders/clip398.wav",
        text: "คลิปยาวเกินแปดนาทีต้องถูกปฏิเสธก่อนยิงรันพอด",
        audioDurationMs: 480_001,
        mode: "apply",
      },
      {
        env: runpodEnv,
        rootDir: tmpDir,
        fetchImpl: async () => {
          fetchHits += 1;
          throw new Error("must never hit RunPod fetch when audioDurationMs > 480_000");
        },
      },
    );
    assert.equal(rejectedRunpod.evidence.status, "unavailable");
    assert.equal(rejectedRunpod.evidence.audioLengthBucket, "gt_360s");
    assert.equal(rejectedRunpod.clock, undefined);
    assert.equal(fetchHits, 0, "zero RunPod fetches on >480s pre-flight reject");

    const rejectedWorkerRunpod = await runAcousticSubtitleWorker(
      {
        audioUrl: "/api/renders/clip398.wav",
        text: "คลิปยาวเกินแปดนาทีต้องไม่เรียกฟอลแบ็กโลคัล",
        audioDurationMs: 520_000,
        mode: "apply",
      },
      {
        env: runpodEnv,
        rootDir: tmpDir,
        fetchImpl: async () => {
          fetchHits += 1;
          throw new Error("must never hit RunPod fetch on >480s");
        },
        localFallbackRunner: async () => {
          fallbackHits += 1;
          throw new Error("must never invoke localFallbackRunner on >480s");
        },
      },
    );
    assert.equal(rejectedWorkerRunpod.evidence.status, "unavailable");
    assert.equal(rejectedWorkerRunpod.clock, undefined);
    assert.equal(fetchHits, 0);
    assert.equal(fallbackHits, 0);

    const rejectedWorkerLocal = await runAcousticSubtitleWorker(
      {
        audioUrl: "/api/renders/clip398.wav",
        text: "คลิปยาวเกินแปดนาทีต้องไม่เปิดโปรเซสไพธอน",
        audioDurationMs: 480_001,
        mode: "apply",
      },
      {
        env: {
          SUBTITLE_ACOUSTIC_PYTHON: pythonBin,
          SUBTITLE_ACOUSTIC_CACHE_DIR: cacheDir,
        },
        rootDir: tmpDir,
      },
    );
    assert.equal(rejectedWorkerLocal.evidence.status, "unavailable");
    assert.equal(rejectedWorkerLocal.clock, undefined);
    const pidLogExists = await fs.stat(pidLog).then(() => true).catch(() => false);
    assert.equal(pidLogExists, false, "zero Python daemon spawns on >480s pre-flight reject");
  } finally {
    await shutdownAcousticSubtitleDaemon();
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
}

async function verifyLockWaitAndFailoverHardening(pythonBin: string) {
  assert.equal(
    DEFAULT_ACOUSTIC_QUEUE_BUDGET_MS,
    145_000,
    "default local queue wait budget covers a long clip ahead in queue",
  );

  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "hero-146-lockwait-"));
  try {
    await fs.mkdir(path.join(tmpDir, "public/renders"), { recursive: true });
    await fs.mkdir(path.join(tmpDir, "scripts/subtitle-alignment"), { recursive: true });
    await fs.writeFile(path.join(tmpDir, "public/renders/burst146.wav"), Buffer.alloc(256, 13));
    const cacheDir = path.join(tmpDir, "cache");
    const pidLog = path.join(tmpDir, "pids.log");
    const callLog = path.join(tmpDir, "calls.log");
    await writeMockHero146DaemonRunner(
      path.join(tmpDir, "scripts/subtitle-alignment/engine.py"),
      pidLog,
      callLog,
    );

    const runpodEnv: NodeJS.ProcessEnv = {
      SUBTITLE_ACOUSTIC_BACKEND: "runpod",
      RUNPOD_SUBTITLE_ALIGN_ENDPOINT_ID: "ep_hero146_lockwait",
      RUNPOD_API_KEY: "rp_hero146_secret_never_leak",
      SUBTITLE_ACOUSTIC_PYTHON: pythonBin,
      SUBTITLE_ACOUSTIC_CACHE_DIR: cacheDir,
      SUBTITLE_ACOUSTIC_BUDGET_MS: "45000",
    };

    // (c1) RunPod boundary poll right at queueDeadline:
    // Job is IN_QUEUE through 14,700ms, then transitions to IN_PROGRESS at 15,050ms and COMPLETED at 15,550ms.
    // Fresh /status check at queueDeadline MUST NOT falsely cancel based on stale lastStatus === "IN_QUEUE".
    const boundaryText = "ทดสอบสถานะเปลี่ยนตอนครบสิบห้าวินาทีพอดี";
    const boundaryChars = makeCharactersForText(boundaryText, 120, 35);
    let boundaryClockMs = 10_000;
    const boundaryUrls: string[] = [];
    let boundaryStatusPolls = 0;
    const boundaryResult = await runRunpodSubtitleAlign(
      {
        audioUrl: "/api/renders/burst146.wav",
        text: boundaryText,
        audioDurationMs: 60_000,
        mode: "apply",
        budgetMs: 45_000,
        queueWaitBudgetMs: 15_000,
      },
      {
        env: runpodEnv,
        rootDir: tmpDir,
        pollIntervalMs: 500,
        nowImpl: () => boundaryClockMs,
        sleepImpl: async (ms) => {
          // Simulate event-loop jitter slightly overshooting queueDeadline on the final wait
          boundaryClockMs += boundaryClockMs >= 24_500 ? ms + 50 : ms;
        },
        fetchImpl: async (input) => {
          const url = String(input);
          boundaryUrls.push(url);
          if (url.endsWith("/run")) {
            return new Response(JSON.stringify({ id: "job_boundary_146", status: "IN_QUEUE" }), {
              status: 200,
              headers: { "content-type": "application/json" },
            });
          }
          if (url.endsWith("/status/job_boundary_146")) {
            boundaryStatusPolls += 1;
            const elapsed = boundaryClockMs - 10_000;
            if (elapsed < 15_000) {
              return new Response(
                JSON.stringify({ id: "job_boundary_146", status: "IN_QUEUE", delayTime: elapsed }),
                { status: 200, headers: { "content-type": "application/json" } },
              );
            }
            if (elapsed < 15_500) {
              return new Response(
                JSON.stringify({ id: "job_boundary_146", status: "IN_PROGRESS", delayTime: 14_850 }),
                { status: 200, headers: { "content-type": "application/json" } },
              );
            }
            return new Response(
              JSON.stringify({
                id: "job_boundary_146",
                status: "COMPLETED",
                output: {
                  version: ACOUSTIC_CLOCK_VERSION,
                  modelRevision: ACOUSTIC_MODEL_REVISION,
                  audioDurationMs: 60_000,
                  characters: boundaryChars,
                  phaseTimingsMs: { lockWait: 0, modelLoad: 0, audioDecode: 5, emissions: 350, alignment: 20 },
                },
              }),
              { status: 200, headers: { "content-type": "application/json" } },
            );
          }
          throw new Error(`unexpected URL (must not cancel transitioned job): ${url}`);
        },
      },
    );
    assert.equal(boundaryResult.evidence.status, "aligned", "boundary job transitioning at queueDeadline completes aligned");
    assert(boundaryStatusPolls >= 2);
    assert.equal(
      boundaryUrls.filter((u) => u.includes("/cancel/")).length,
      0,
      "zero false /cancel calls when job started right at queueDeadline",
    );

    // (c2) Concurrent 2-job RunPod IN_QUEUE failover into warm local daemon (one 398s + one 60s):
    // Both hit RunPod 15s IN_QUEUE timeout simultaneously, cancel their RunPod jobs, fail over together to
    // the warm local daemon, and BOTH complete status === "aligned" on 1 daemon PID with zero lockWait timeouts!
    const makeFailoverMock = (jobId: string) => {
      let clockMs = 100_000;
      const urls: string[] = [];
      return {
        urls,
        deps: {
          env: runpodEnv,
          rootDir: tmpDir,
          nowImpl: () => clockMs,
          sleepImpl: async () => {
            clockMs += 8_000;
          },
          fetchImpl: async (input: string | URL | Request) => {
            const url = String(input);
            urls.push(url);
            if (url.endsWith("/run")) {
              return new Response(JSON.stringify({ id: jobId, status: "IN_QUEUE" }), {
                status: 200,
                headers: { "content-type": "application/json" },
              });
            }
            if (url.endsWith(`/status/${jobId}`)) {
              return new Response(
                JSON.stringify({ id: jobId, status: "IN_QUEUE", delayTime: clockMs - 100_000 }),
                { status: 200, headers: { "content-type": "application/json" } },
              );
            }
            if (url.endsWith(`/cancel/${jobId}`)) {
              return new Response(JSON.stringify({ id: jobId, status: "CANCELLED" }), {
                status: 200,
                headers: { "content-type": "application/json" },
              });
            }
            throw new Error(`unexpected URL ${url}`);
          },
        },
      };
    };

    const mockA = makeFailoverMock("job_burst_a_398s");
    const mockB = makeFailoverMock("job_burst_b_60s");
    const [burstA, burstB] = await Promise.all([
      runAcousticSubtitleWorker(
        {
          audioUrl: "/api/renders/burst146.wav",
          text: "งานคู่ขนานชุดแรกสามร้อยเก้าสิบแปดวินาที",
          audioDurationMs: 398_000,
          mode: "apply",
          // Omit budgetMs to also verify failover scales flat default budget for long clips
        },
        mockA.deps,
      ),
      runAcousticSubtitleWorker(
        {
          audioUrl: "/api/renders/burst146.wav",
          text: "งานคู่ขนานชุดสองหกสิบวินาที",
          audioDurationMs: 60_000,
          mode: "apply",
        },
        mockB.deps,
      ),
    ]);

    assert.equal(mockA.urls.filter((u) => u.endsWith("/run")).length, 1, "zero retries on RunPod /run (Job A)");
    assert.equal(mockB.urls.filter((u) => u.endsWith("/run")).length, 1, "zero retries on RunPod /run (Job B)");
    assert(mockA.urls.some((u) => u.endsWith("/cancel/job_burst_a_398s")), "Job A cancelled queued RunPod job");
    assert(mockB.urls.some((u) => u.endsWith("/cancel/job_burst_b_60s")), "Job B cancelled queued RunPod job");
    assert.equal(burstA.evidence.status, "aligned", "398s Job A completes aligned via local failover");
    assert.equal(burstA.evidence.audioLengthBucket, "gt_360s");
    assert.equal(burstA.clock?.audioDurationMs, 398_000);
    assert.equal(burstB.evidence.status, "aligned", "60s Job B survives burst failover queue and completes aligned");
    assert.equal(burstB.evidence.audioLengthBucket, "30_119s");
    assert(
      (burstA.evidence.phaseTimingsMs?.lockWait ?? 0) >= 150
        || (burstB.evidence.phaseTimingsMs?.lockWait ?? 0) >= 150,
      "queued failover sibling records real daemon queue wait in lockWait telemetry",
    );

    const pidsAfterBurst = (await fs.readFile(pidLog, "utf8")).trim().split(/\r?\n/).map(Number);
    assert.equal(pidsAfterBurst.length, 1, "exactly 1 warm daemon PID handles both concurrent failover jobs");

    // (c3) Cross-process lockWait phase extension with prod-sized budget (>= 5000ms):
    // Even if another process holds worker.lock for 260ms, the warm daemon waits cleanly,
    // re-arms its execution timer once audioDecode begins, and finishes aligned without recycling!
    const crossProc = await runAcousticSubtitleWorker(
      {
        audioUrl: "/api/renders/burst146.wav",
        text: "ทดสอบรอข้ามโปรเซสล็อก",
        audioDurationMs: 60_000,
        mode: "apply",
        budgetMs: 5_000,
      },
      {
        env: {
          SUBTITLE_ACOUSTIC_PYTHON: pythonBin,
          SUBTITLE_ACOUSTIC_CACHE_DIR: cacheDir,
          SUBTITLE_ACOUSTIC_QUEUE_BUDGET_MS: "1000",
        },
        rootDir: tmpDir,
      },
    );
    assert.equal(crossProc.evidence.status, "aligned", "cross-process lockWait completes aligned");
    assert.equal(crossProc.evidence.phaseTimingsMs?.modelLoad, 0, "warm daemon reused without recycle");
    assert((crossProc.evidence.phaseTimingsMs?.lockWait ?? 0) >= 200);

    const pidsAfterCrossProc = (await fs.readFile(pidLog, "utf8")).trim().split(/\r?\n/).map(Number);
    assert.equal(pidsAfterCrossProc.length, 1, "warm daemon PID still alive and unrecycled");

    // Verify zero secret leakage in evidence
    const serialized = JSON.stringify({ boundaryResult, burstA, burstB, crossProc });
    assert(!serialized.includes("rp_hero146_secret_never_leak"), "API key never enters evidence");
    assert(!serialized.includes("ทดสอบสถานะเปลี่ยน"), "raw script text never enters evidence");
  } finally {
    await shutdownAcousticSubtitleDaemon();
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
}

async function main() {
  const pythonBin = resolvePython3AbsolutePath();
  await verifyDurationCapEndToEnd(pythonBin);
  await verifyLockWaitAndFailoverHardening(pythonBin);
  console.log(
    "HERO-146 PASS: 398s/480s CTC duration cap across Python + TS + RunPod, >480s pre-flight guard, and lockWait/failover burst hardening",
  );
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
