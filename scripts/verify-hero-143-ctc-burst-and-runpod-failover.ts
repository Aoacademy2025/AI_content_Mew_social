import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  ACOUSTIC_CLOCK_VERSION,
  ACOUSTIC_MODEL_REVISION,
} from "../src/lib/acoustic-subtitle-clock";
import {
  runAcousticSubtitleWorker,
  shutdownAcousticSubtitleDaemon,
} from "../src/lib/acoustic-subtitle-worker";
import {
  SUBTITLE_ALIGN_GPU_TYPE_IDS,
  SUBTITLE_ALIGN_WORKER_NAME,
  runProvisionRunpodSubtitleAlign,
} from "./provision-runpod-subtitle-align";

function resolvePython3AbsolutePath(): string {
  const out = execFileSync("python3", ["-c", "import sys; print(sys.executable)"], {
    encoding: "utf8",
  }).trim();
  assert(path.isAbsolute(out), `expected absolute python3 executable, got "${out}"`);
  return out;
}

function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function writeMockPythonDaemonRunner(runnerPath: string, pidLogPath: string, callLogPath: string) {
  const pythonScript = `# HERO_ACOUSTIC_DAEMON_V1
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
        fh.write(f"{os.getpid()}:{len(text)}\\n")

    if os.environ.get("HERO143_LOCAL_FAIL") == "1" or text == "ทดสอบโลคัลล้มเหลวจำลอง":
        sys.stderr.write("HERO_ACOUSTIC_PHASE=emissions\\n")
        sys.stderr.flush()
        return False

    sys.stderr.write("HERO_ACOUSTIC_PHASE=lockWait\\n")
    sys.stderr.flush()
    model_load_ms = 0 if warm else 28
    if not warm:
        sys.stderr.write("HERO_ACOUSTIC_PHASE=modelLoad\\n")
        sys.stderr.flush()

    sys.stderr.write("HERO_ACOUSTIC_PHASE=emissions\\n")
    sys.stderr.flush()
    delay_sec = 0.60 if text == "จำลองงานเดี่ยวเกินงบหกร้อยมิลลิวินาที" else 0.35
    time.sleep(delay_sec)

    sys.stderr.write("HERO_ACOUSTIC_PHASE=alignment\\n")
    sys.stderr.flush()
    chars = []
    cursor_ms = 120
    for idx, ch in enumerate(text):
        if ch.isspace():
            continue
        chars.append({
            "startChar": idx,
            "endChar": idx + 1,
            "startMs": cursor_ms,
            "endMs": cursor_ms + 35,
            "confidence": 0.98,
        })
        cursor_ms += 35

    out = {
        "version": VERSION,
        "modelRevision": MODEL_REVISION,
        "audioHash": req["audioHash"],
        "textHash": hashlib.sha256(text.encode("utf-8")).hexdigest(),
        "audioDurationMs": 5000,
        "characters": chars,
        "diagnostics": {
            "phaseTimingsMs": {
                "lockWait": 2,
                "modelLoad": model_load_ms,
                "audioDecode": 3,
                "emissions": int(round(delay_sec * 1000)),
                "alignment": 4,
            },
            "audioLengthBucket": "lt_30s",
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
        ok = handle_payload(stripped, is_warm)
        if not ok:
            sys.exit(2)
        is_warm = True
else:
    body = sys.stdin.read().strip()
    if body:
        ok = handle_payload(body, False)
        if not ok:
            sys.exit(2)
`;
  await fs.writeFile(runnerPath, pythonScript, "utf8");
}

async function verifyBurstSurvivalAndSingleJobTimeout(pythonBin: string) {
  const originalCwd = process.cwd();
  const originalEnv = { ...process.env };
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "hero-143-burst-"));
  try {
    await fs.mkdir(path.join(tmpDir, "public/renders"), { recursive: true });
    await fs.mkdir(path.join(tmpDir, "scripts/subtitle-alignment"), { recursive: true });
    const wavPath = path.join(tmpDir, "public/renders/burst.wav");
    await fs.writeFile(wavPath, Buffer.alloc(256, 9));

    const pidLog = path.join(tmpDir, "pids.log");
    const callLog = path.join(tmpDir, "calls.log");
    const runnerPath = path.join(tmpDir, "scripts/subtitle-alignment/engine.py");
    await writeMockPythonDaemonRunner(runnerPath, pidLog, callLog);

    process.chdir(tmpDir);
    process.env.SUBTITLE_ACOUSTIC_PYTHON = pythonBin;
    process.env.SUBTITLE_ACOUSTIC_CACHE_DIR = path.join(tmpDir, "cache");
    delete process.env.SUBTITLE_ACOUSTIC_BACKEND;
    delete process.env.SUBTITLE_ACOUSTIC_DAEMON;
    process.env.SUBTITLE_ACOUSTIC_BUDGET_MS = "450";

    // 1. Concurrent 2-job burst survival:
    // Each job takes 350ms inside the warm Python daemon while SUBTITLE_ACOUSTIC_BUDGET_MS=450.
    // Under pre-HERO-143 single-deadline accounting, Job #2 only got ~100ms after waiting 350ms,
    // got SIGKILLed mid-emissions, and destroyed the warm daemon.
    // Now BOTH complete status === "aligned", Job #2 records lockWait >= 300ms, and Job #3 reuses PID!
    const burstStart = Date.now();
    const [job1, job2] = await Promise.all([
      runAcousticSubtitleWorker({
        audioUrl: "/api/renders/burst.wav",
        text: "งานพากย์เสียงชุดแรกทดสอบคิว",
        audioDurationMs: 5000,
        mode: "apply",
      }),
      runAcousticSubtitleWorker({
        audioUrl: "/api/renders/burst.wav",
        text: "งานพากย์เสียงชุดสองมาพร้อมกัน",
        audioDurationMs: 5000,
        mode: "apply",
      }),
    ]);
    const burstTotalMs = Date.now() - burstStart;

    assert.equal(job1.evidence.status, "aligned", "concurrent Job #1 completes aligned");
    assert(job1.clock && job1.clock.characters.length > 0, "Job #1 returns valid clock");
    assert.equal(job2.evidence.status, "aligned", "concurrent Job #2 survives queue wait and completes aligned");
    assert(job2.clock && job2.clock.characters.length > 0, "Job #2 returns valid clock");
    assert(
      job1.evidence.durationMs >= 300 && job1.evidence.durationMs < 650,
      `Job #1 duration ~350ms (got ${job1.evidence.durationMs}ms)`,
    );
    assert(
      job2.evidence.durationMs >= 650 && burstTotalMs < 1_200,
      `Job #2 total duration ~700ms (got ${job2.evidence.durationMs}ms, wall ${burstTotalMs}ms)`,
    );
    assert(
      (job2.evidence.phaseTimingsMs?.lockWait ?? 0) >= 300,
      `Job #2 merges daemon queueWaitMs into phaseTimingsMs.lockWait (got ${job2.evidence.phaseTimingsMs?.lockWait})`,
    );

    const job3 = await runAcousticSubtitleWorker({
      audioUrl: "/api/renders/burst.wav",
      text: "งานพากย์เสียงชุดสามใช้ดีมอนเดิม",
      audioDurationMs: 5000,
      mode: "apply",
    });
    assert.equal(job3.evidence.status, "aligned", "Job #3 completes aligned on surviving warm daemon");
    assert.equal(
      job3.evidence.phaseTimingsMs?.modelLoad,
      0,
      "warm daemon survived burst without recycle (modelLoad === 0 on Job #3)",
    );

    const spawnedPids = (await fs.readFile(pidLog, "utf8")).trim().split(/\r?\n/).map(Number);
    assert.equal(spawnedPids.length, 1, "exactly 1 daemon PID spawned across 3 burst/follow-up jobs");
    assert(isProcessAlive(spawnedPids[0]), "warm daemon PID remains alive");

    // 2. Single-job tight timeout still enforced:
    // A single job taking 600ms with SUBTITLE_ACOUSTIC_BUDGET_MS=200 and empty queue times out at ~200ms.
    process.env.SUBTITLE_ACOUSTIC_BUDGET_MS = "200";
    const tightWarmStart = Date.now();
    const tightWarm = await runAcousticSubtitleWorker({
      audioUrl: "/api/renders/burst.wav",
      text: "จำลองงานเดี่ยวเกินงบหกร้อยมิลลิวินาที",
      audioDurationMs: 5000,
      mode: "apply",
    });
    const tightWarmElapsed = Date.now() - tightWarmStart;
    assert.equal(tightWarm.clock, undefined);
    assert.equal(tightWarm.evidence.status, "timeout", "600ms job under 200ms budget times out");
    assert.equal(tightWarm.evidence.timeoutPhase, "emissions");
    assert(
      tightWarmElapsed >= 160 && tightWarmElapsed < 500,
      `single-job tight timeout enforced near ~200ms on warm daemon (got ${tightWarmElapsed}ms)`,
    );

    // Also verify tight timeout on a fresh cold daemon spawn (ensuring cold-load allowance never inflates tight test budgets).
    await shutdownAcousticSubtitleDaemon();
    const tightColdStart = Date.now();
    const tightCold = await runAcousticSubtitleWorker({
      audioUrl: "/api/renders/burst.wav",
      text: "จำลองงานเดี่ยวเกินงบหกร้อยมิลลิวินาที",
      audioDurationMs: 5000,
      mode: "apply",
    });
    const tightColdElapsed = Date.now() - tightColdStart;
    assert.equal(tightCold.clock, undefined);
    assert.equal(tightCold.evidence.status, "timeout");
    assert(
      tightColdElapsed >= 160 && tightColdElapsed < 520,
      `single-job tight timeout enforced near ~200ms on cold daemon (got ${tightColdElapsed}ms)`,
    );
  } finally {
    await shutdownAcousticSubtitleDaemon();
    process.chdir(originalCwd);
    for (const key of Object.keys(process.env)) {
      if (!(key in originalEnv)) delete process.env[key];
    }
    Object.assign(process.env, originalEnv);
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
}

async function verifyRunpodToLocalFailover(pythonBin: string) {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "hero-143-failover-"));
  try {
    await fs.mkdir(path.join(tmpDir, "public/renders"), { recursive: true });
    await fs.mkdir(path.join(tmpDir, "scripts/subtitle-alignment"), { recursive: true });
    const wavPath = path.join(tmpDir, "public/renders/failover.wav");
    await fs.writeFile(wavPath, Buffer.alloc(256, 11));

    const pidLog = path.join(tmpDir, "pids.log");
    const callLog = path.join(tmpDir, "calls.log");
    const runnerPath = path.join(tmpDir, "scripts/subtitle-alignment/engine.py");
    await writeMockPythonDaemonRunner(runnerPath, pidLog, callLog);

    const cacheDir = path.join(tmpDir, "cache");
    const baseRunpodEnv: NodeJS.ProcessEnv = {
      SUBTITLE_ACOUSTIC_BACKEND: "runpod",
      RUNPOD_SUBTITLE_ALIGN_ENDPOINT_ID: "ep_hero143_prod",
      RUNPOD_API_KEY: "rp_hero143_secret_key",
      SUBTITLE_ACOUSTIC_PYTHON: pythonBin,
      SUBTITLE_ACOUSTIC_CACHE_DIR: cacheDir,
      SUBTITLE_ACOUSTIC_BUDGET_MS: "15000",
    };

    // 3a. RunPod HTTP 503 -> automatic failover to warm local daemon -> status: "aligned"
    let runpod503Calls = 0;
    const failoverFrom503 = await runAcousticSubtitleWorker(
      {
        audioUrl: "/api/renders/failover.wav",
        text: "ทดสอบสลับไปดีมอนโลคัลเมื่อรันพอดล่ม",
        audioDurationMs: 5000,
        mode: "apply",
      },
      {
        env: baseRunpodEnv,
        rootDir: tmpDir,
        fetchImpl: async () => {
          runpod503Calls += 1;
          return new Response("Service Unavailable", { status: 503 });
        },
      },
    );
    assert.equal(runpod503Calls, 1, "zero retries on RunPod /run");
    assert.equal(failoverFrom503.evidence.status, "aligned", "HTTP 503 fails over to warm local daemon");
    assert(
      failoverFrom503.clock && failoverFrom503.clock.characters.length > 0,
      "HTTP 503 failover returns valid AcousticWorkerClock characters",
    );

    // 3b. RunPod IN_QUEUE > 15s timeout -> cancels RunPod job + fails over to ALREADY WARM local daemon (modelLoad === 0)
    let fakeNowMs = 50_000;
    const queueUrls: string[] = [];
    const failoverFromQueueTimeout = await runAcousticSubtitleWorker(
      {
        audioUrl: "/api/renders/failover.wav",
        text: "ทดสอบสลับเมื่อคิวรันพอดรอนานเกินสิบห้าวินาที",
        audioDurationMs: 5000,
        mode: "apply",
      },
      {
        env: baseRunpodEnv,
        rootDir: tmpDir,
        nowImpl: () => fakeNowMs,
        sleepImpl: async () => {
          fakeNowMs += 5_500;
        },
        fetchImpl: async (input) => {
          const url = String(input);
          queueUrls.push(url);
          if (url.endsWith("/run")) {
            return new Response(JSON.stringify({ id: "job_queue_timeout_143", status: "IN_QUEUE" }), {
              status: 200,
              headers: { "content-type": "application/json" },
            });
          }
          if (url.endsWith("/status/job_queue_timeout_143")) {
            return new Response(
              JSON.stringify({
                id: "job_queue_timeout_143",
                status: "IN_QUEUE",
                delayTime: fakeNowMs - 50_000,
              }),
              { status: 200, headers: { "content-type": "application/json" } },
            );
          }
          if (url.endsWith("/cancel/job_queue_timeout_143")) {
            return new Response(
              JSON.stringify({ id: "job_queue_timeout_143", status: "CANCELLED" }),
              { status: 200, headers: { "content-type": "application/json" } },
            );
          }
          throw new Error(`unexpected URL ${url}`);
        },
      },
    );
    assert(
      queueUrls.some((u) => u.endsWith("/cancel/job_queue_timeout_143")),
      "RunPod IN_QUEUE timeout still cancels queued RunPod job before local fallback",
    );
    assert.equal(failoverFromQueueTimeout.evidence.status, "aligned");
    assert(failoverFromQueueTimeout.clock && failoverFromQueueTimeout.clock.characters.length > 0);
    assert.equal(
      failoverFromQueueTimeout.evidence.phaseTimingsMs?.modelLoad,
      0,
      "2nd failover reuses the already-warm local daemon (modelLoad === 0)",
    );

    const callLinesBeforeDisabled = (await fs.readFile(callLog, "utf8")).trim().split(/\r?\n/);
    assert.equal(callLinesBeforeDisabled.length, 2);

    // 3c. SUBTITLE_ACOUSTIC_RUNPOD_FALLBACK_LOCAL="0" disables local fallback
    let disabledClockMs = 90_000;
    const disabledFallback = await runAcousticSubtitleWorker(
      {
        audioUrl: "/api/renders/failover.wav",
        text: "ปิดฟอลแบ็กโลคัลต้องไม่เรียกไพธอน",
        audioDurationMs: 5000,
        mode: "apply",
      },
      {
        env: {
          ...baseRunpodEnv,
          SUBTITLE_ACOUSTIC_RUNPOD_FALLBACK_LOCAL: "0",
        },
        rootDir: tmpDir,
        nowImpl: () => disabledClockMs,
        sleepImpl: async () => {
          disabledClockMs += 8_000;
        },
        fetchImpl: async (input) => {
          const url = String(input);
          if (url.endsWith("/run")) {
            return new Response(JSON.stringify({ id: "job_no_fb", status: "IN_QUEUE" }), {
              status: 200,
              headers: { "content-type": "application/json" },
            });
          }
          if (url.endsWith("/status/job_no_fb")) {
            return new Response(
              JSON.stringify({ id: "job_no_fb", status: "IN_QUEUE", delayTime: disabledClockMs - 90_000 }),
              { status: 200, headers: { "content-type": "application/json" } },
            );
          }
          return new Response(JSON.stringify({ id: "job_no_fb", status: "CANCELLED" }), {
            status: 200,
            headers: { "content-type": "application/json" },
          });
        },
      },
    );
    assert.equal(disabledFallback.clock, undefined);
    assert.equal(disabledFallback.evidence.status, "timeout");
    assert.equal(disabledFallback.evidence.timeoutPhase, "lockWait");
    const callLinesAfterDisabled = (await fs.readFile(callLog, "utf8")).trim().split(/\r?\n/);
    assert.equal(
      callLinesAfterDisabled.length,
      callLinesBeforeDisabled.length,
      "SUBTITLE_ACOUSTIC_RUNPOD_FALLBACK_LOCAL=0 makes zero local daemon calls",
    );

    // 3d. When local daemon ALSO fails, RunPod's original evidence (status: "timeout", timeoutPhase: "lockWait") is preserved!
    let bothFailClockMs = 120_000;
    const bothFailed = await runAcousticSubtitleWorker(
      {
        audioUrl: "/api/renders/failover.wav",
        text: "ทดสอบโลคัลล้มเหลวจำลอง",
        audioDurationMs: 5000,
        mode: "apply",
      },
      {
        env: {
          ...baseRunpodEnv,
          HERO143_LOCAL_FAIL: "1",
        },
        rootDir: tmpDir,
        nowImpl: () => bothFailClockMs,
        sleepImpl: async () => {
          bothFailClockMs += 8_000;
        },
        fetchImpl: async (input) => {
          const url = String(input);
          if (url.endsWith("/run")) {
            return new Response(JSON.stringify({ id: "job_both_fail", status: "IN_QUEUE" }), {
              status: 200,
              headers: { "content-type": "application/json" },
            });
          }
          if (url.endsWith("/status/job_both_fail")) {
            return new Response(
              JSON.stringify({
                id: "job_both_fail",
                status: "IN_QUEUE",
                delayTime: bothFailClockMs - 120_000,
              }),
              { status: 200, headers: { "content-type": "application/json" } },
            );
          }
          return new Response(JSON.stringify({ id: "job_both_fail", status: "CANCELLED" }), {
            status: 200,
            headers: { "content-type": "application/json" },
          });
        },
      },
    );
    assert.equal(bothFailed.clock, undefined);
    assert.equal(
      bothFailed.evidence.status,
      "timeout",
      "local fallback failure preserves RunPod primary status=timeout instead of overwriting with unavailable",
    );
    assert.equal(
      bothFailed.evidence.timeoutPhase,
      "lockWait",
      "local fallback failure preserves RunPod primary timeoutPhase=lockWait",
    );

    // 3e. Injected localFallbackRunner seamlessly supplies aligned clock on RunPod failure
    let fallbackRunnerInvoked = 0;
    const injectedAligned = await runAcousticSubtitleWorker(
      {
        audioUrl: "/api/renders/failover.wav",
        text: "ทดสอบอินเจกต์ฟอลแบ็กรันเนอร์",
        audioDurationMs: 5000,
        mode: "apply",
      },
      {
        env: baseRunpodEnv,
        rootDir: tmpDir,
        fetchImpl: async () => new Response("Bad Gateway", { status: 502 }),
        localFallbackRunner: async (innerArgs) => {
          fallbackRunnerInvoked += 1;
          return {
            evidence: {
              status: "aligned",
              version: ACOUSTIC_CLOCK_VERSION,
              modelRevision: ACOUSTIC_MODEL_REVISION,
              mode: innerArgs.mode,
              applied: false,
              durationMs: 18,
            },
            clock: {
              version: ACOUSTIC_CLOCK_VERSION,
              modelRevision: ACOUSTIC_MODEL_REVISION,
              audioHash: "injected-audio-hash",
              textHash: "injected-text-hash",
              audioDurationMs: 5000,
              characters: [
                { startChar: 0, endChar: 1, startMs: 100, endMs: 140, confidence: 0.99 },
              ],
            },
          };
        },
      },
    );
    assert.equal(fallbackRunnerInvoked, 1);
    assert.equal(injectedAligned.evidence.status, "aligned");
    assert.equal(injectedAligned.clock?.characters.length, 1);
  } finally {
    await shutdownAcousticSubtitleDaemon();
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
}

async function verifyProvisioningAndWorkflowContract() {
  const repoRoot = process.cwd();
  const provisionScriptPath = path.join(repoRoot, "scripts/provision-runpod-subtitle-align.ts");
  const workflowPath = path.join(repoRoot, ".github/workflows/subtitle-align-runpod-image.yml");

  // 4a. CLI dry-run previews scale-to-zero config cleanly without leaking secrets
  const secretKey = "rp_SUPER_SECRET_NEVER_ECHO_143";
  const secretAuthId = "reg_auth_NEVER_ECHO_143";
  const pinnedDigest = `ghcr.io/mewic/heroai-subtitle-align@sha256:${"a".repeat(64)}`;

  const dryRunCli = spawnSync(process.execPath, [...process.execArgv, provisionScriptPath], {
    env: {
      ...process.env,
      RUNPOD_ENV_FILE: "/nonexistent/.env.hero143",
      RUNPOD_API_KEY: secretKey,
      RUNPOD_CONTAINER_REGISTRY_AUTH_ID: secretAuthId,
      RUNPOD_SUBTITLE_ALIGN_IMAGE: pinnedDigest,
    },
    encoding: "utf8",
  });
  assert.equal(dryRunCli.status, 0, `dry-run CLI failed: ${dryRunCli.stderr}`);
  assert(!dryRunCli.stdout.includes(secretKey), "dry-run output never echoes RUNPOD_API_KEY");
  assert(
    !dryRunCli.stdout.includes(secretAuthId),
    "dry-run output never echoes RUNPOD_CONTAINER_REGISTRY_AUTH_ID",
  );

  const dryRunJson = JSON.parse(dryRunCli.stdout) as Awaited<
    ReturnType<typeof runProvisionRunpodSubtitleAlign>
  >;
  assert.equal(dryRunJson.mode, "dry-run");
  assert.equal(dryRunJson.endpoint.name, SUBTITLE_ALIGN_WORKER_NAME);
  assert.equal(dryRunJson.endpoint.workersMin, 0);
  assert.equal(dryRunJson.endpoint.workersMax, 2);
  assert.equal(dryRunJson.endpoint.flashboot, true);
  assert.equal(dryRunJson.endpoint.idleTimeout, 5);
  assert.equal(dryRunJson.endpoint.executionTimeoutMs, 60_000);
  assert.equal(dryRunJson.endpoint.scalerType, "QUEUE_DELAY");
  assert.equal(dryRunJson.endpoint.scalerValue, 2);
  assert.equal(dryRunJson.endpoint.minCudaVersion, "12.4");
  assert.deepEqual(dryRunJson.endpoint.gpuTypeIds, [...SUBTITLE_ALIGN_GPU_TYPE_IDS]);
  if ("template" in dryRunJson) {
    assert.equal(dryRunJson.template.containerDiskInGb, 15);
    assert.equal(dryRunJson.imageImmutable, true);
  }

  // 4b. --apply rejects unpinned mutable image tag BEFORE making any network calls
  let networkHitOnMutable = false;
  await assert.rejects(
    () =>
      runProvisionRunpodSubtitleAlign({
        apply: true,
        env: {
          RUNPOD_API_KEY: secretKey,
          RUNPOD_SUBTITLE_ALIGN_IMAGE: "ghcr.io/mewic/heroai-subtitle-align:latest",
        },
        fetchImpl: async () => {
          networkHitOnMutable = true;
          throw new Error("must not call RunPod REST API with mutable image tag");
        },
      }),
    /@sha256/,
    "--apply rejects mutable :latest tag without @sha256 digest",
  );
  assert.equal(networkHitOnMutable, false);

  const applyMutableCli = spawnSync(
    process.execPath,
    [...process.execArgv, provisionScriptPath, "--apply"],
    {
      env: {
        ...process.env,
        RUNPOD_ENV_FILE: "/nonexistent/.env.hero143",
        RUNPOD_API_KEY: secretKey,
        RUNPOD_SUBTITLE_ALIGN_IMAGE: "ghcr.io/mewic/heroai-subtitle-align:3042a59",
      },
      encoding: "utf8",
    },
  );
  assert.notEqual(applyMutableCli.status, 0, "CLI --apply exits non-zero on commit tag without @sha256");
  assert(!applyMutableCli.stderr.includes(secretKey), "error output never leaks RUNPOD_API_KEY");

  // 4c. Mocked --apply creates template + scale-to-zero endpoint cleanly without leaking secrets
  const apiRequests: Array<{ method: string; url: string; body?: string }> = [];
  const applied = await runProvisionRunpodSubtitleAlign({
    apply: true,
    env: {
      RUNPOD_API_KEY: secretKey,
      RUNPOD_CONTAINER_REGISTRY_AUTH_ID: secretAuthId,
      RUNPOD_SUBTITLE_ALIGN_IMAGE: pinnedDigest,
    },
    fetchImpl: async (input, init) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      const body = typeof init?.body === "string" ? init.body : undefined;
      apiRequests.push({ method, url, body });
      if (method === "GET" && url.includes("/templates")) {
        return new Response(JSON.stringify([]), { status: 200 });
      }
      if (method === "POST" && url.endsWith("/templates")) {
        return new Response(
          JSON.stringify({
            id: "tpl_subalign_1",
            name: SUBTITLE_ALIGN_WORKER_NAME,
            imageName: pinnedDigest,
          }),
          { status: 201 },
        );
      }
      if (method === "GET" && url.endsWith("/endpoints")) {
        return new Response(JSON.stringify([]), { status: 200 });
      }
      if (method === "POST" && url.endsWith("/endpoints")) {
        return new Response(
          JSON.stringify({
            id: "ep_subalign_1",
            name: SUBTITLE_ALIGN_WORKER_NAME,
            templateId: "tpl_subalign_1",
          }),
          { status: 201 },
        );
      }
      throw new Error(`unexpected request ${method} ${url}`);
    },
  });
  assert.equal(applied.mode, "apply");
  assert.equal(applied.action, "created");
  assert.equal(applied.templateId, "tpl_subalign_1");
  assert.equal(applied.endpointId, "ep_subalign_1");
  assert(!JSON.stringify(applied).includes(secretKey));
  assert(!JSON.stringify(applied).includes(secretAuthId));

  // 4d. Validate .github/workflows/subtitle-align-runpod-image.yml contract
  const workflowYaml = await fs.readFile(workflowPath, "utf8");
  const onBlockMatch = /^on:\n((?:[ ]{2}[^\n]*\n)+)/m.exec(workflowYaml);
  assert(onBlockMatch, "workflow defines top-level on: trigger block");
  assert.equal(
    onBlockMatch[1].trim(),
    "workflow_dispatch:",
    "workflow triggers exclusively on manual workflow_dispatch (never push or pull_request)",
  );
  assert.match(workflowYaml, /permissions:\s*\n\s+contents:\s*read/);
  assert.match(
    workflowYaml,
    /python3 -m unittest discover -s services\/subtitle-align-runpod -p "test_\*\.py"/,
  );
  assert.match(workflowYaml, /secrets\.GHCR_MEWIC_TOKEN/);
  assert.match(workflowYaml, /ghcr\.io\/mewic\/heroai-subtitle-align:\$\{\{\s*github\.sha\s*\}\}/);
  assert.match(workflowYaml, /platforms:\s*linux\/amd64/);
  assert.match(workflowYaml, /provenance:\s*mode=max/);
  assert.match(workflowYaml, /sbom:\s*true/);
  assert.match(workflowYaml, /scope=subtitle-align-runpod-amd64/);
  assert.match(workflowYaml, /ghcr\.io\/mewic\/heroai-subtitle-align@%s/);
}

async function main() {
  const pythonBin = resolvePython3AbsolutePath();
  await verifyBurstSurvivalAndSingleJobTimeout(pythonBin);
  await verifyRunpodToLocalFailover(pythonBin);
  await verifyProvisioningAndWorkflowContract();
  console.log(
    "HERO-143 PASS: concurrent CTC burst queue survival + lockWait telemetry, single-job tight timeout, RunPod->local warm daemon failover, and guarded RunPod provisioning/workflow contract",
  );
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
