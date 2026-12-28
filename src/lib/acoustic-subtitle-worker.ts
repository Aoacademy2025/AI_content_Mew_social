import { createHash } from "node:crypto";
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { promises as fs } from "node:fs";
import path from "node:path";
import os from "node:os";
import { spokenSpansForDesign } from "@/lib/acoustic-spoken-tokens";
import {
  ACOUSTIC_CLOCK_VERSION,
  ACOUSTIC_MODEL_REVISION,
  MAX_ACOUSTIC_AUDIO_DURATION_MS,
  isSupportedAcousticAudioDurationMs,
  type AcousticEvidence,
  type AcousticPhase,
} from "@/lib/acoustic-subtitle-clock";
import {
  type AcousticSubtitleBackend,
  type AcousticWorkerClock,
  type RunpodSubtitleAlignDeps,
  DEFAULT_ACOUSTIC_BUDGET_CEILING_MS,
  acousticCacheKey,
  audioLengthBucket,
  isRunpodLocalFallbackEnabled,
  readCachedAcousticClock,
  resolveAcousticAudioFile,
  resolveAcousticCeilingMs,
  resolveAcousticSubtitleBackend,
  runRunpodSubtitleAlign,
  sanitizePhaseTimings,
  sha256Hex,
  sweepAcousticCache,
  validAcousticWorkerClock,
  writeCachedAcousticClock,
} from "@/lib/runpod-subtitle-align";

export {
  MAX_ACOUSTIC_AUDIO_DURATION_MS,
  isRunpodLocalFallbackEnabled,
  resolveAcousticAudioFile,
  resolveAcousticCeilingMs,
  resolveAcousticSubtitleBackend,
};
export type { AcousticSubtitleBackend };

export type AcousticMode = "off" | "shadow" | "apply";
export function acousticSubtitleMode(userId?: string): AcousticMode {
  const mode = process.env.SUBTITLE_ACOUSTIC_MODE;
  if (mode !== "apply") return mode === "shadow" ? "shadow" : "off";
  const configured = Number(process.env.SUBTITLE_ACOUSTIC_ROLLOUT_PERCENT ?? 0);
  const percent = Number.isFinite(configured) ? Math.min(100, Math.max(0, configured)) : 0;
  if (!userId || percent === 0) return "shadow";
  const bucket = createHash("sha256").update(`hero-acoustic-cohort:${userId}`).digest().readUInt32BE(0) / 0x1_0000_0000;
  return bucket * 100 < percent ? "apply" : "shadow";
}

export type AcousticWorkerResult = { evidence: AcousticEvidence; clock?: AcousticWorkerClock };

export type AcousticSubtitleWorkerArgs = {
  audioUrl: string;
  text: string;
  audioDurationMs: number;
  mode: Exclude<AcousticMode, "off">;
  budgetMs?: number;
  queueWaitBudgetMs?: number;
  /** The caption design the words are for. Left out: the current word rules. */
  design?: { look?: unknown };
};

export type AcousticSubtitleWorkerDeps = RunpodSubtitleAlignDeps & {
  localFallbackRunner?: (
    args: AcousticSubtitleWorkerArgs,
    context: { remainingCeilingMs: number; ceilingMs: number },
  ) => Promise<AcousticWorkerResult>;
};

/** Hard cap for one local CTC run. It runs alongside the remote verify inside the 180 s
 * subtitle verification window, so it stays below that window. */
export const ACOUSTIC_BUDGET_CEILING_MS = DEFAULT_ACOUSTIC_BUDGET_CEILING_MS;

/** Extra startup/model-load allowance granted on a cold daemon spawn within `ACOUSTIC_BUDGET_CEILING_MS`
 * so heavy host CPU contention during `modelLoad` does not starve the forward pass. */
export const COLD_MODEL_LOAD_ALLOWANCE_MS = 25_000;

/** Default maximum time a burst sibling may wait in `WarmAcousticDaemonManager.waitQueue`
 * or cross-process `worker.lock` behind an active CTC pass before receiving its own full
 * `executionBudgetMs` (always bounded by `hardCeilingAt`). */
export const DEFAULT_ACOUSTIC_QUEUE_BUDGET_MS = 145_000;

const PROD_BUDGET_THRESHOLD_MS = 5_000;
const MIN_RUNPOD_FALLBACK_CEILING_LEFT_MS = 5_000;
const MIN_RUNPOD_FALLBACK_EXPLICIT_BUDGET_MS = 2_000;
const PREPARED_FALLBACK_PYTHON_PATHS = [
  "/opt/heroai-subtitle-venv/bin/python",
  "/opt/hero-venv/bin/python",
] as const;

/** HERO-51: the CTC forward pass costs ~0.35–0.4 s per second of audio on prod (2 threads),
 * so a flat budget timed out every long narration. Give it 5 s + 0.45 x audio, never less
 * than the configured base and never more than `ceilingMs`. */
export function acousticBudgetMs(audioDurationMs: number, baseMs: number, ceilingMs: number): number {
  const audio = Number.isFinite(audioDurationMs) && audioDurationMs > 0 ? audioDurationMs : 0;
  return Math.round(Math.min(ceilingMs, Math.max(baseMs, 5_000 + 0.45 * audio)));
}

export async function resolvePythonExecutable(
  env: NodeJS.ProcessEnv = process.env,
  options: { allowPreparedFallback?: boolean } = {},
): Promise<string | null> {
  const configured = env.SUBTITLE_ACOUSTIC_PYTHON?.trim();
  if (configured) {
    if (!path.isAbsolute(configured)) return null;
    const stat = await fs.stat(configured).catch(() => null);
    return stat?.isFile() ? configured : null;
  }
  if (!options.allowPreparedFallback) return null;
  for (const candidate of PREPARED_FALLBACK_PYTHON_PATHS) {
    const stat = await fs.stat(candidate).catch(() => null);
    if (stat?.isFile()) return candidate;
  }
  return null;
}

const DAEMON_MARKER = "HERO_ACOUSTIC_DAEMON_V1";
const MAX_STDOUT_BYTES = 2_000_000;
const DEFAULT_DAEMON_IDLE_MS = 600_000;
const PHASE_LINE_RE = /^HERO_ACOUSTIC_PHASE=(lockWait|modelLoad|audioDecode|emissions|alignment)$/;

type RunnerExecutionResult = {
  raw: string | null;
  timedOut: boolean;
  timeoutPhase?: AcousticPhase | "startup";
  queueWaitMs?: number;
};

const daemonMarkerCache = new Map<string, { mtimeMs: number; size: number; supported: boolean }>();

async function detectDaemonRunner(
  runnerPath: string,
  env: NodeJS.ProcessEnv = process.env,
): Promise<{ supported: boolean; runnerRealpath: string }> {
  if (env.SUBTITLE_ACOUSTIC_DAEMON === "0") {
    return { supported: false, runnerRealpath: runnerPath };
  }
  try {
    const runnerRealpath = await fs.realpath(runnerPath);
    const stat = await fs.stat(runnerRealpath);
    const cached = daemonMarkerCache.get(runnerRealpath);
    if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) {
      return { supported: cached.supported, runnerRealpath };
    }
    const source = await fs.readFile(runnerRealpath, "utf8");
    const supported = source.includes(DAEMON_MARKER);
    daemonMarkerCache.set(runnerRealpath, { mtimeMs: stat.mtimeMs, size: stat.size, supported });
    return { supported, runnerRealpath };
  } catch {
    return { supported: false, runnerRealpath: runnerPath };
  }
}

function setChildEventLoopRef(child: ChildProcessWithoutNullStreams, referenced: boolean): void {
  if (referenced) child.ref();
  else child.unref();
  for (const stream of [child.stdin, child.stdout, child.stderr]) {
    const handle = stream as unknown as { ref?: () => void; unref?: () => void };
    if (referenced) handle.ref?.();
    else handle.unref?.();
  }
}

function resolveDaemonIdleMs(env: NodeJS.ProcessEnv = process.env): number {
  const configured = Number(env.SUBTITLE_ACOUSTIC_DAEMON_IDLE_MS);
  return Number.isFinite(configured) && configured > 0 ? configured : DEFAULT_DAEMON_IDLE_MS;
}

function resolveQueueWaitBudgetMs(
  executionBudgetMs: number,
  hardCeilingLeftMs: number,
  env: NodeJS.ProcessEnv = process.env,
): number {
  const raw = env.SUBTITLE_ACOUSTIC_QUEUE_BUDGET_MS?.trim();
  if (raw !== undefined && raw !== "") {
    const configured = Number(raw);
    if (Number.isFinite(configured) && configured >= 0) {
      return Math.max(1, Math.min(hardCeilingLeftMs, Math.round(configured)));
    }
  }
  const desiredQueueWaitMs = executionBudgetMs >= PROD_BUDGET_THRESHOLD_MS
    ? Math.max(executionBudgetMs, DEFAULT_ACOUSTIC_QUEUE_BUDGET_MS)
    : executionBudgetMs;
  return Math.max(1, Math.min(hardCeilingLeftMs, desiredQueueWaitMs));
}

function resolveLockWaitTimerMs(
  executionBudgetMs: number,
  executionWindowMs: number,
  queueWaitMs: number,
  hardCeilingLeftMs: number,
  env: NodeJS.ProcessEnv = process.env,
): number {
  const raw = env.SUBTITLE_ACOUSTIC_QUEUE_BUDGET_MS?.trim();
  if (raw !== undefined && raw !== "") {
    const configured = Number(raw);
    if (Number.isFinite(configured) && configured >= 0) {
      return Math.max(1, Math.min(hardCeilingLeftMs, Math.round(configured) - queueWaitMs));
    }
  }
  const desiredQueueWaitMs = executionBudgetMs >= PROD_BUDGET_THRESHOLD_MS
    ? Math.max(executionBudgetMs, DEFAULT_ACOUSTIC_QUEUE_BUDGET_MS)
    : executionBudgetMs;
  const remainingQueueBudgetMs = desiredQueueWaitMs - queueWaitMs;
  return Math.max(
    1,
    Math.min(hardCeilingLeftMs, Math.max(executionWindowMs, remainingQueueBudgetMs)),
  );
}

function resolveColdModelLoadAllowanceMs(
  executionBudgetMs: number,
  env: NodeJS.ProcessEnv = process.env,
): number {
  const raw = env.SUBTITLE_ACOUSTIC_COLD_ALLOWANCE_MS?.trim();
  if (raw !== undefined && raw !== "") {
    const configured = Number(raw);
    if (Number.isFinite(configured) && configured >= 0) {
      return Math.round(configured);
    }
  }
  return executionBudgetMs >= PROD_BUDGET_THRESHOLD_MS ? COLD_MODEL_LOAD_ALLOWANCE_MS : 0;
}

type QueuedDaemonRequest = {
  payloadJson: string;
  enqueuedAt: number;
  queued: boolean;
  executionBudgetMs: number;
  hardCeilingAt: number;
  env: NodeJS.ProcessEnv;
  settled: boolean;
  queueTimer: NodeJS.Timeout | null;
  resolve: (result: RunnerExecutionResult) => void;
};

type ActiveDaemonRequest = {
  phase: AcousticPhase | "startup";
  queueWaitMs: number;
  executionBudgetMs: number;
  coldAllowanceMs: number;
  hardCeilingAt: number;
  env: NodeJS.ProcessEnv;
  lockWaitPhaseEnteredAt: number | null;
  executionTimerArmed: boolean;
  timer: NodeJS.Timeout | null;
  resolve: (result: RunnerExecutionResult) => void;
};

class WarmAcousticDaemonManager {
  readonly key: string;
  private readonly python: string;
  private readonly runnerRealpath: string;
  private readonly cacheDir: string;
  private child: ChildProcessWithoutNullStreams | null = null;
  private childExitPromise: Promise<void> | null = null;
  private stdoutBuffer: Buffer = Buffer.alloc(0);
  private stderrTail = "";
  private active: ActiveDaemonRequest | null = null;
  private readonly waitQueue: QueuedDaemonRequest[] = [];
  private idleTimer: NodeJS.Timeout | null = null;

  constructor(key: string, python: string, runnerRealpath: string, cacheDir: string) {
    this.key = key;
    this.python = python;
    this.runnerRealpath = runnerRealpath;
    this.cacheDir = cacheDir;
  }

  isIdle(): boolean {
    return this.active === null && this.waitQueue.length === 0;
  }

  enqueue(
    payloadJson: string,
    executionBudgetMs: number,
    hardCeilingAt: number,
    env: NodeJS.ProcessEnv = process.env,
  ): Promise<RunnerExecutionResult> {
    const enqueuedAt = Date.now();
    return new Promise<RunnerExecutionResult>((resolve) => {
      const isBusy = this.active !== null;
      const entry: QueuedDaemonRequest = {
        payloadJson,
        enqueuedAt,
        queued: isBusy,
        executionBudgetMs: Math.max(1, executionBudgetMs),
        hardCeilingAt,
        env,
        settled: false,
        queueTimer: null,
        resolve,
      };
      if (!isBusy) {
        this.startActive(entry);
        return;
      }
      const hardCeilingLeftMs = hardCeilingAt - enqueuedAt;
      if (hardCeilingLeftMs <= 0) {
        entry.settled = true;
        entry.resolve({ raw: null, timedOut: true, timeoutPhase: "lockWait", queueWaitMs: 0 });
        return;
      }
      const queueWaitBudgetMs = resolveQueueWaitBudgetMs(
        entry.executionBudgetMs,
        hardCeilingLeftMs,
        env,
      );
      entry.queueTimer = setTimeout(() => {
        if (entry.settled) return;
        entry.settled = true;
        entry.queueTimer = null;
        const idx = this.waitQueue.indexOf(entry);
        if (idx >= 0) this.waitQueue.splice(idx, 1);
        entry.resolve({
          raw: null,
          timedOut: true,
          timeoutPhase: "lockWait",
          queueWaitMs: Math.max(0, Date.now() - entry.enqueuedAt),
        });
      }, Math.max(1, queueWaitBudgetMs));
      this.waitQueue.push(entry);
    });
  }

  private clearIdleTimer(): void {
    if (this.idleTimer) {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
  }

  private armIdleTimer(): void {
    this.clearIdleTimer();
    if (!this.child) {
      if (daemonManagers.get(this.key) === this) daemonManagers.delete(this.key);
      return;
    }
    setChildEventLoopRef(this.child, false);
    this.idleTimer = setTimeout(() => {
      this.idleTimer = null;
      if (this.isIdle()) {
        this.closeIdleDaemon();
      }
    }, resolveDaemonIdleMs());
    this.idleTimer.unref();
  }

  private closeIdleDaemon(): void {
    if (daemonManagers.get(this.key) === this) daemonManagers.delete(this.key);
    const child = this.child;
    this.child = null;
    this.childExitPromise = null;
    this.stdoutBuffer = Buffer.alloc(0);
    this.stderrTail = "";
    if (!child) return;
    setChildEventLoopRef(child, false);
    try {
      child.stdin.end();
    } catch {
      // Ignore already-closed pipe.
    }
    const killFallback = setTimeout(() => {
      if (child.exitCode === null && child.signalCode === null) {
        try {
          child.kill("SIGKILL");
        } catch {
          // Ignore exited child.
        }
      }
    }, 250);
    killFallback.unref();
  }

  private ensureChild(
    env: NodeJS.ProcessEnv = process.env,
  ): { child: ChildProcessWithoutNullStreams | null; coldSpawn: boolean } {
    if (
      this.child
      && this.child.exitCode === null
      && this.child.signalCode === null
      && !this.child.killed
    ) {
      return { child: this.child, coldSpawn: false };
    }
    this.stdoutBuffer = Buffer.alloc(0);
    this.stderrTail = "";
    let child: ChildProcessWithoutNullStreams;
    try {
      const childEnv: NodeJS.ProcessEnv = {
        ...process.env,
        ...env,
        HF_HUB_OFFLINE: "1",
        TRANSFORMERS_OFFLINE: "1",
        HF_HUB_DISABLE_PROGRESS_BARS: "1",
        SUBTITLE_ACOUSTIC_CACHE_DIR: this.cacheDir,
      };
      delete childEnv.NODE_OPTIONS;
      child = spawn(this.python, [this.runnerRealpath, "--daemon"], {
        stdio: ["pipe", "pipe", "pipe"],
        env: childEnv,
      });
    } catch {
      this.child = null;
      this.childExitPromise = null;
      return { child: null, coldSpawn: true };
    }
    this.child = child;
    this.childExitPromise = new Promise<void>((resolve) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        resolve();
      };
      child.once("close", finish);
      child.once("error", finish);
    });

    child.on("error", () => {
      if (this.child !== child) return;
      this.failActiveAndRecycle({ raw: null, timedOut: false });
    });
    child.stdin.on("error", () => {
      if (this.child !== child) return;
      this.failActiveAndRecycle({ raw: null, timedOut: false });
    });
    child.on("close", () => {
      if (this.child !== child) return;
      this.failActiveAndRecycle({ raw: null, timedOut: false });
    });
    child.stderr.on("data", (chunk: Buffer) => {
      if (this.child !== child) return;
      this.stderrTail = (this.stderrTail + chunk.toString("utf8")).slice(-2_048);
      const lines = this.stderrTail.split(/\r?\n/);
      this.stderrTail = lines.pop() ?? "";
      for (const line of lines) {
        const match = PHASE_LINE_RE.exec(line);
        if (match && this.active) {
          const nextPhase = match[1] as AcousticPhase;
          const activeReq = this.active;
          const prevPhase = activeReq.phase;
          activeReq.phase = nextPhase;
          if (
            activeReq.executionBudgetMs >= PROD_BUDGET_THRESHOLD_MS
            && !activeReq.executionTimerArmed
          ) {
            const remainingHardMs = activeReq.hardCeilingAt - Date.now();
            if (remainingHardMs <= 0) {
              this.failActiveAndRecycle({
                raw: null,
                timedOut: true,
                timeoutPhase: nextPhase,
                ...(activeReq.queueWaitMs > 0 ? { queueWaitMs: activeReq.queueWaitMs } : {}),
              });
              return;
            }
            if (nextPhase === "lockWait") {
              if (activeReq.lockWaitPhaseEnteredAt === null) {
                activeReq.lockWaitPhaseEnteredAt = Date.now();
                const executionWindowMs = Math.max(
                  1,
                  Math.min(remainingHardMs, activeReq.executionBudgetMs + activeReq.coldAllowanceMs),
                );
                const lockWaitTimerMs = resolveLockWaitTimerMs(
                  activeReq.executionBudgetMs,
                  executionWindowMs,
                  activeReq.queueWaitMs,
                  remainingHardMs,
                  activeReq.env,
                );
                this.armActiveTimer(activeReq, lockWaitTimerMs);
              }
            } else if (prevPhase === "lockWait" || prevPhase === "startup") {
              activeReq.executionTimerArmed = true;
              const freshExecutionMs = Math.min(
                remainingHardMs,
                activeReq.executionBudgetMs + activeReq.coldAllowanceMs,
              );
              this.armActiveTimer(activeReq, freshExecutionMs);
            }
          }
        }
      }
    });
    child.stdout.on("data", (chunk: Buffer) => {
      if (this.child !== child) return;
      if (!this.active) {
        this.failActiveAndRecycle({ raw: null, timedOut: false });
        return;
      }
      this.stdoutBuffer = this.stdoutBuffer.length === 0
        ? chunk
        : Buffer.concat([this.stdoutBuffer, chunk]);
      const newlineIdx = this.stdoutBuffer.indexOf(0x0a);
      if (newlineIdx < 0) {
        if (this.stdoutBuffer.length > MAX_STDOUT_BYTES) {
          this.failActiveAndRecycle({ raw: null, timedOut: false });
        }
        return;
      }
      const lineBuf = this.stdoutBuffer.subarray(0, newlineIdx);
      this.stdoutBuffer = this.stdoutBuffer.subarray(newlineIdx + 1);
      if (lineBuf.length > MAX_STDOUT_BYTES || this.stdoutBuffer.length > 0) {
        this.failActiveAndRecycle({ raw: null, timedOut: false });
        return;
      }
      const active = this.active;
      this.active = null;
      if (active.timer) clearTimeout(active.timer);
      active.resolve({
        raw: lineBuf.toString("utf8").trim(),
        timedOut: false,
        ...(active.queueWaitMs > 0 ? { queueWaitMs: active.queueWaitMs } : {}),
      });
      this.pumpQueue();
    });

    return { child, coldSpawn: true };
  }

  private armActiveTimer(activeReq: ActiveDaemonRequest, timeoutMs: number): void {
    if (activeReq.timer) clearTimeout(activeReq.timer);
    activeReq.timer = setTimeout(() => {
      if (this.active !== activeReq) return;
      this.failActiveAndRecycle({
        raw: null,
        timedOut: true,
        timeoutPhase: activeReq.phase,
        ...(activeReq.queueWaitMs > 0 ? { queueWaitMs: activeReq.queueWaitMs } : {}),
      });
    }, Math.max(1, timeoutMs));
  }

  private startActive(entry: QueuedDaemonRequest): void {
    if (entry.queueTimer) {
      clearTimeout(entry.queueTimer);
      entry.queueTimer = null;
    }
    this.clearIdleTimer();
    const now = Date.now();
    const queueWaitMs = entry.queued ? Math.max(0, now - entry.enqueuedAt) : 0;
    const hardCeilingLeftMs = entry.hardCeilingAt - now;
    if (hardCeilingLeftMs <= 0) {
      entry.settled = true;
      entry.resolve({
        raw: null,
        timedOut: true,
        timeoutPhase: "lockWait",
        ...(queueWaitMs > 0 ? { queueWaitMs } : {}),
      });
      this.pumpQueue();
      return;
    }
    const { child, coldSpawn } = this.ensureChild(entry.env);
    if (!child) {
      entry.settled = true;
      entry.resolve({
        raw: null,
        timedOut: false,
        ...(queueWaitMs > 0 ? { queueWaitMs } : {}),
      });
      this.pumpQueue();
      return;
    }
    const coldAllowanceMs = coldSpawn
      ? resolveColdModelLoadAllowanceMs(entry.executionBudgetMs, entry.env)
      : 0;
    const executionWindowMs = Math.max(
      1,
      Math.min(hardCeilingLeftMs, entry.executionBudgetMs + coldAllowanceMs),
    );
    const initialBudgetMs =
      !coldSpawn && entry.executionBudgetMs >= PROD_BUDGET_THRESHOLD_MS
        ? resolveLockWaitTimerMs(
            entry.executionBudgetMs,
            executionWindowMs,
            queueWaitMs,
            hardCeilingLeftMs,
            entry.env,
          )
        : executionWindowMs;
    entry.settled = true;
    setChildEventLoopRef(child, true);
    const activeReq: ActiveDaemonRequest = {
      phase: coldSpawn ? "startup" : "lockWait",
      queueWaitMs,
      executionBudgetMs: entry.executionBudgetMs,
      coldAllowanceMs,
      hardCeilingAt: entry.hardCeilingAt,
      env: entry.env,
      lockWaitPhaseEnteredAt: !coldSpawn ? now : null,
      executionTimerArmed: entry.executionBudgetMs < PROD_BUDGET_THRESHOLD_MS,
      timer: null,
      resolve: entry.resolve,
    };
    this.armActiveTimer(activeReq, initialBudgetMs);
    this.active = activeReq;
    try {
      child.stdin.write(`${entry.payloadJson}\n`);
    } catch {
      this.failActiveAndRecycle({
        raw: null,
        timedOut: false,
        ...(queueWaitMs > 0 ? { queueWaitMs } : {}),
      });
    }
  }

  private killCurrentChild(waitForExit = false): Promise<void> {
    const child = this.child;
    const exitPromise = this.childExitPromise;
    this.child = null;
    this.childExitPromise = null;
    this.stdoutBuffer = Buffer.alloc(0);
    this.stderrTail = "";
    if (!child) return Promise.resolve();
    if (waitForExit) {
      child.ref();
    } else {
      setChildEventLoopRef(child, false);
    }
    try {
      child.stdin.end();
    } catch {
      // Ignore already-closed stdin.
    }
    try {
      child.kill("SIGKILL");
    } catch {
      // Ignore already-dead child.
    }
    if (!exitPromise) {
      setChildEventLoopRef(child, false);
      return Promise.resolve();
    }
    if (!waitForExit) return exitPromise;
    return new Promise<void>((resolve) => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        clearTimeout(fallback);
        setChildEventLoopRef(child, false);
        resolve();
      };
      const fallback = setTimeout(done, 500);
      void exitPromise.then(done, done);
    });
  }

  private failActiveAndRecycle(result: RunnerExecutionResult): void {
    this.clearIdleTimer();
    void this.killCurrentChild();
    const active = this.active;
    this.active = null;
    if (active) {
      if (active.timer) clearTimeout(active.timer);
      active.resolve(
        active.queueWaitMs > 0 && result.queueWaitMs === undefined
          ? { ...result, queueWaitMs: active.queueWaitMs }
          : result,
      );
    }
    if (this.waitQueue.length === 0) {
      if (daemonManagers.get(this.key) === this) daemonManagers.delete(this.key);
      return;
    }
    this.pumpQueue();
  }

  private pumpQueue(): void {
    while (this.waitQueue.length > 0) {
      const next = this.waitQueue.shift()!;
      if (next.queueTimer) {
        clearTimeout(next.queueTimer);
        next.queueTimer = null;
      }
      if (next.settled) continue;
      this.startActive(next);
      return;
    }
    if (!this.active) {
      this.armIdleTimer();
    }
  }

  async shutdown(): Promise<void> {
    this.clearIdleTimer();
    while (this.waitQueue.length > 0) {
      const queued = this.waitQueue.shift()!;
      if (queued.queueTimer) clearTimeout(queued.queueTimer);
      if (!queued.settled) {
        queued.settled = true;
        queued.resolve({ raw: null, timedOut: false });
      }
    }
    const active = this.active;
    this.active = null;
    if (active) {
      if (active.timer) clearTimeout(active.timer);
      active.resolve({ raw: null, timedOut: false });
    }
    await this.killCurrentChild(true);
  }
}

const daemonManagers = new Map<string, WarmAcousticDaemonManager>();

function getOrCreateDaemonManager(
  python: string,
  runnerRealpath: string,
  cacheDir: string,
): WarmAcousticDaemonManager {
  const resolvedCacheDir = path.resolve(cacheDir);
  const key = `${python}\0${runnerRealpath}\0${resolvedCacheDir}`;
  const existing = daemonManagers.get(key);
  if (existing) return existing;
  // Evict any idle manager on an older key so RSS never accumulates across config switches.
  for (const [otherKey, other] of daemonManagers) {
    if (otherKey !== key && other.isIdle()) {
      daemonManagers.delete(otherKey);
      void other.shutdown();
    }
  }
  const created = new WarmAcousticDaemonManager(key, python, runnerRealpath, resolvedCacheDir);
  daemonManagers.set(key, created);
  return created;
}

/** Tear down any warm Python CTC daemon immediately (used in tests and clean shutdowns). */
export async function shutdownAcousticSubtitleDaemon(): Promise<void> {
  const managers = [...daemonManagers.values()];
  daemonManagers.clear();
  await Promise.all(managers.map((manager) => manager.shutdown()));
}

function runOneShotSubtitleEngine(args: {
  python: string;
  runnerPath: string;
  cacheDir: string;
  payloadJson: string;
  remainingMs: number;
  env?: NodeJS.ProcessEnv;
}): Promise<RunnerExecutionResult> {
  return new Promise<RunnerExecutionResult>((resolve) => {
    let completed = false;
    let bytes = 0;
    const output: Buffer[] = [];
    let timeoutPhase: AcousticPhase | "startup" = "startup";
    let stderr = "";
    const childEnv: NodeJS.ProcessEnv = {
      ...process.env,
      ...(args.env ?? {}),
      HF_HUB_OFFLINE: "1",
      TRANSFORMERS_OFFLINE: "1",
      HF_HUB_DISABLE_PROGRESS_BARS: "1",
      SUBTITLE_ACOUSTIC_CACHE_DIR: args.cacheDir,
    };
    delete childEnv.NODE_OPTIONS;
    const child = spawn(args.python, [args.runnerPath], {
      stdio: ["pipe", "pipe", "pipe"],
      env: childEnv,
    });
    const end = (result: RunnerExecutionResult) => {
      if (completed) return;
      completed = true;
      clearTimeout(timer);
      resolve(result);
    };
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      end({ raw: null, timedOut: true, timeoutPhase });
    }, args.remainingMs);
    child.on("error", () => end({ raw: null, timedOut: false }));
    child.stdin.on("error", () => {
      child.kill("SIGKILL");
      end({ raw: null, timedOut: false });
    });
    child.stdout.on("data", (chunk: Buffer) => {
      bytes += chunk.length;
      if (bytes > MAX_STDOUT_BYTES) {
        child.kill("SIGKILL");
        end({ raw: null, timedOut: false });
      } else {
        output.push(chunk);
      }
    });
    child.stderr.on("data", (chunk: Buffer) => {
      // The child may write arbitrary library errors. Retain at most one partial line in
      // memory and accept only our fixed marker; raw stderr never reaches logs/evidence.
      stderr = (stderr + chunk.toString("utf8")).slice(-2_048);
      const lines = stderr.split(/\r?\n/);
      stderr = lines.pop() ?? "";
      for (const line of lines) {
        const match = PHASE_LINE_RE.exec(line);
        if (match) timeoutPhase = match[1] as AcousticPhase;
      }
    });
    child.on("close", (code) =>
      end({
        raw: code === 0 ? Buffer.concat(output).toString("utf8") : null,
        timedOut: false,
      }));
    child.stdin.end(args.payloadJson);
  });
}

function resolveRequestedBudgetMs(
  argBudgetMs: number | undefined,
  ceilingMs: number,
  env: NodeJS.ProcessEnv,
): number {
  const configured = Number(env.SUBTITLE_ACOUSTIC_BUDGET_MS ?? 45_000);
  const base = argBudgetMs ?? (Number.isFinite(configured) ? configured : 45_000);
  return Math.min(ceilingMs, Math.max(1, Math.round(base)));
}

function hasExplicitSmallTestBudget(
  argBudgetMs: number | undefined,
  env: NodeJS.ProcessEnv,
): boolean {
  if (argBudgetMs !== undefined && Number.isFinite(argBudgetMs) && argBudgetMs < MIN_RUNPOD_FALLBACK_EXPLICIT_BUDGET_MS) {
    return true;
  }
  const rawEnvBudget = env.SUBTITLE_ACOUSTIC_BUDGET_MS?.trim();
  if (rawEnvBudget) {
    const parsed = Number(rawEnvBudget);
    if (Number.isFinite(parsed) && parsed < MIN_RUNPOD_FALLBACK_EXPLICIT_BUDGET_MS) {
      return true;
    }
  }
  return false;
}

let localArrivalTail: Promise<void> = Promise.resolve();

async function runLocalAcousticSubtitleWorker(
  args: AcousticSubtitleWorkerArgs,
  options: {
    env?: NodeJS.ProcessEnv;
    rootDir?: string;
    pythonOverride?: string;
    priorElapsedMs?: number;
    ceilingMsOverride?: number;
    budgetMsOverride?: number;
    audioBytes?: Buffer;
  } = {},
): Promise<AcousticWorkerResult> {
  const env = options.env ?? process.env;
  const rootDir = options.rootDir ?? process.cwd();
  const localPhaseStarted = Date.now();
  const started = localPhaseStarted - Math.max(0, options.priorElapsedMs ?? 0);
  const evidence: AcousticEvidence = {
    status: "unavailable",
    version: ACOUSTIC_CLOCK_VERSION,
    modelRevision: ACOUSTIC_MODEL_REVISION,
    mode: args.mode,
    applied: false,
    durationMs: 0,
    audioLengthBucket: audioLengthBucket(args.audioDurationMs),
  };
  const finish = (clock?: AcousticWorkerClock): AcousticWorkerResult => ({
    evidence: { ...evidence, durationMs: Math.max(0, Date.now() - started) },
    ...(clock ? { clock } : {}),
  });

  const python = options.pythonOverride ?? env.SUBTITLE_ACOUSTIC_PYTHON?.trim();
  if (
    !python
    || !path.isAbsolute(python)
    || !isSupportedAcousticAudioDurationMs(args.audioDurationMs)
    || !args.text.trim()
    || args.text.length > 12_000
  ) {
    return finish();
  }

  const waitForPriorArrival = localArrivalTail;
  let releaseArrival = () => {};
  const ownArrivalDone = new Promise<void>((resolve) => {
    let released = false;
    releaseArrival = () => {
      if (released) return;
      released = true;
      resolve();
    };
  });
  localArrivalTail = Promise.all([waitForPriorArrival, ownArrivalDone]).then(() => undefined);

  try {
    const ceilingMs = options.ceilingMsOverride ?? resolveAcousticCeilingMs(env);
    const hardCeilingAt = started + ceilingMs;
    const budgetMs = options.budgetMsOverride ?? resolveRequestedBudgetMs(args.budgetMs, ceilingMs, env);

    const file = await resolveAcousticAudioFile(args.audioUrl, rootDir);
    if (!file) return finish();
    const audioBytes = options.audioBytes ?? (await fs.readFile(file));
    const audioHash = sha256Hex(audioBytes);
    const textHash = sha256Hex(args.text);
    Object.assign(evidence, { audioHash, textHash });

    const cacheDir = env.SUBTITLE_ACOUSTIC_CACHE_DIR ?? path.join(os.tmpdir(), "heroai-subtitle-alignment");
    await fs.mkdir(cacheDir, { recursive: true, mode: 0o700 });
    void sweepAcousticCache(cacheDir);
    const key = acousticCacheKey(audioHash, textHash);
    const cachePath = path.join(cacheDir, `${key}.json`);
    const cached = await readCachedAcousticClock({
      cachePath,
      audioHash,
      textHash,
      textLength: args.text.length,
      expectedDurationMs: args.audioDurationMs,
    });
    if (cached) {
      evidence.status = "aligned";
      evidence.cacheHit = true;
      return finish(cached);
    }

    const runnerPath = path.join(rootDir, "scripts/subtitle-alignment/engine.py");
    const daemonInfo = await detectDaemonRunner(runnerPath, env);
    const spokenSpans = spokenSpansForDesign(args.text, args.design);
    const payloadJson = JSON.stringify({
      audioPath: file,
      audioHash,
      text: args.text,
      spoken_spans: spokenSpans,
    });

    await waitForPriorArrival;
    const executionBudgetMs = budgetMs - (Date.now() - localPhaseStarted);
    const ceilingRemainingMs = hardCeilingAt - Date.now();
    if (executionBudgetMs <= 0 || ceilingRemainingMs <= 0) {
      evidence.status = "timeout";
      evidence.timeoutPhase = "startup";
      return finish();
    }

    const executionPromise = daemonInfo.supported
      ? getOrCreateDaemonManager(python, daemonInfo.runnerRealpath, cacheDir).enqueue(
        payloadJson,
        executionBudgetMs,
        hardCeilingAt,
        env,
      )
      : runOneShotSubtitleEngine({
        python,
        runnerPath,
        cacheDir,
        payloadJson,
        remainingMs: Math.max(1, Math.min(ceilingRemainingMs, executionBudgetMs)),
        env,
      });
    releaseArrival();
    const execution = await executionPromise;

    const queueWaitMs = execution.queueWaitMs ?? 0;
    if (execution.timedOut) {
      evidence.status = "timeout";
      if (execution.timeoutPhase) evidence.timeoutPhase = execution.timeoutPhase;
      if (queueWaitMs > 0) {
        evidence.phaseTimingsMs = { lockWait: Math.min(600_000, Math.round(queueWaitMs)) };
      }
      return finish();
    }
    if (!execution.raw) return finish();

    const parsed: unknown = JSON.parse(execution.raw);
    if (
      !validAcousticWorkerClock(parsed, audioHash, textHash, args.text.length)
      || Math.abs(parsed.audioDurationMs - args.audioDurationMs) > 250
    ) {
      return finish();
    }
    const diagnostics = parsed as AcousticWorkerClock & {
      diagnostics?: { phaseTimingsMs?: unknown };
      phaseTimingsMs?: unknown;
    };
    const safePhaseTimings = sanitizePhaseTimings(
      diagnostics.phaseTimingsMs ?? diagnostics.diagnostics?.phaseTimingsMs,
    );
    if (safePhaseTimings) {
      evidence.phaseTimingsMs = queueWaitMs > 0
        ? {
            ...safePhaseTimings,
            lockWait: Math.min(600_000, Math.round((safePhaseTimings.lockWait ?? 0) + queueWaitMs)),
          }
        : safePhaseTimings;
    } else if (queueWaitMs > 0) {
      evidence.phaseTimingsMs = { lockWait: Math.min(600_000, Math.round(queueWaitMs)) };
    }

    // Whitelist fields so a child's diagnostic additions cannot reach disk/telemetry.
    const clock: AcousticWorkerClock = {
      version: parsed.version,
      modelRevision: parsed.modelRevision,
      audioHash,
      textHash,
      audioDurationMs: parsed.audioDurationMs,
      characters: parsed.characters.map((c) => ({
        startChar: c.startChar,
        endChar: c.endChar,
        startMs: c.startMs,
        endMs: c.endMs,
        confidence: c.confidence,
      })),
    };
    await writeCachedAcousticClock(cachePath, clock);
    evidence.status = "aligned";
    evidence.cacheHit = false;
    return finish(clock);
  } catch {
    return finish();
  } finally {
    releaseArrival();
  }
}

/** A single bounded acoustic alignment pass (`local` Python CTC worker by default,
 * or `runpod` GPU worker when `SUBTITLE_ACOUSTIC_BACKEND=runpod` with automatic
 * failover to the warm local daemon on RunPod cold-start queue delay or HTTP error).
 * Never retries RunPod, never downloads models at runtime, and fails open with fixed codes. */
export async function runAcousticSubtitleWorker(
  args: AcousticSubtitleWorkerArgs,
  deps: AcousticSubtitleWorkerDeps = {},
): Promise<AcousticWorkerResult> {
  const env = deps.env ?? process.env;
  const rootDir = deps.rootDir ?? process.cwd();
  if (!isSupportedAcousticAudioDurationMs(args.audioDurationMs)) {
    return {
      evidence: {
        status: "unavailable",
        version: ACOUSTIC_CLOCK_VERSION,
        modelRevision: ACOUSTIC_MODEL_REVISION,
        mode: args.mode,
        applied: false,
        durationMs: 0,
        audioLengthBucket: audioLengthBucket(args.audioDurationMs),
      },
    };
  }
  if (resolveAcousticSubtitleBackend(env) !== "runpod") {
    return runLocalAcousticSubtitleWorker(args, {
      env,
      rootDir,
      audioBytes: deps.audioBytes,
    });
  }

  const now = deps.nowImpl ?? Date.now;
  const runpodStartedAt = now();
  const runpodResult = await runRunpodSubtitleAlign(args, deps);
  if (runpodResult.evidence.status === "aligned" && runpodResult.clock) {
    return runpodResult;
  }

  if (!isRunpodLocalFallbackEnabled(env) || hasExplicitSmallTestBudget(args.budgetMs, env)) {
    return runpodResult;
  }

  const ceilingMs = resolveAcousticCeilingMs(env);
  const runpodElapsedMs = Math.max(0, now() - runpodStartedAt);
  const remainingCeilingMs = ceilingMs - runpodElapsedMs;
  if (remainingCeilingMs < MIN_RUNPOD_FALLBACK_CEILING_LEFT_MS) {
    return runpodResult;
  }

  if (deps.localFallbackRunner) {
    try {
      const injected = await deps.localFallbackRunner(args, { remainingCeilingMs, ceilingMs });
      if (injected.evidence.status === "aligned" && injected.clock) {
        return {
          clock: injected.clock,
          evidence: {
            ...injected.evidence,
            durationMs: Math.max(injected.evidence.durationMs, Math.max(0, now() - runpodStartedAt)),
          },
        };
      }
    } catch {
      // Preserve primary RunPod failure telemetry when fallback cannot align.
    }
    return {
      evidence: {
        ...runpodResult.evidence,
        durationMs: Math.max(
          runpodResult.evidence.durationMs,
          Math.max(0, now() - runpodStartedAt),
        ),
      },
    };
  }

  const runnerPath = path.join(rootDir, "scripts/subtitle-alignment/engine.py");
  const runnerStat = await fs.stat(runnerPath).catch(() => null);
  if (!runnerStat?.isFile()) {
    return runpodResult;
  }

  const python = await resolvePythonExecutable(env, { allowPreparedFallback: true });
  if (!python) {
    return runpodResult;
  }

  const requestedBudgetMs = resolveRequestedBudgetMs(args.budgetMs, ceilingMs, env);
  const scaledLocalBudgetMs =
    requestedBudgetMs >= PROD_BUDGET_THRESHOLD_MS
      ? acousticBudgetMs(args.audioDurationMs, requestedBudgetMs, ceilingMs)
      : requestedBudgetMs;
  const localBudgetMs = Math.min(remainingCeilingMs, scaledLocalBudgetMs);
  const localResult = await runLocalAcousticSubtitleWorker(args, {
    env,
    rootDir,
    pythonOverride: python,
    priorElapsedMs: runpodElapsedMs,
    ceilingMsOverride: ceilingMs,
    budgetMsOverride: localBudgetMs,
    audioBytes: deps.audioBytes,
  });

  if (localResult.evidence.status === "aligned" && localResult.clock) {
    return localResult;
  }
  return {
    evidence: {
      ...runpodResult.evidence,
      durationMs: Math.max(
        runpodResult.evidence.durationMs,
        Math.max(0, now() - runpodStartedAt),
      ),
    },
  };
}
