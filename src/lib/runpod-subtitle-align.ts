import { createHash, randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { getFfmpegPath } from "@/lib/ffmpeg-path";
import {
  ACOUSTIC_SPOKEN_NORMALIZER_VERSION,
  THAI_CTC_VOCAB_CHARS,
  spokenSpansForDesign,
  type AcousticSpokenSpan,
} from "@/lib/acoustic-spoken-tokens";
import {
  ACOUSTIC_CLOCK_VERSION,
  ACOUSTIC_MODEL_REVISION,
  ACOUSTIC_PHASES,
  MAX_ACOUSTIC_AUDIO_DURATION_MS,
  isSupportedAcousticAudioDurationMs,
  type AcousticAudioLengthBucket,
  type AcousticCharacter,
  type AcousticEvidence,
  type AcousticPhase,
} from "@/lib/acoustic-subtitle-clock";

export { MAX_ACOUSTIC_AUDIO_DURATION_MS };

export type AcousticSubtitleBackend = "local" | "runpod";

export type AcousticWorkerClock = {
  version: string;
  modelRevision: string;
  audioHash: string;
  textHash: string;
  audioDurationMs: number;
  characters: AcousticCharacter[];
};

export type RunpodSubtitleAlignConfig = {
  endpointId: string;
  apiKey: string;
  queueWaitBudgetMs: number;
  pollIntervalMs: number;
  apiBaseUrl: string;
};

export type RunpodSubtitleAlignDeps = {
  fetchImpl?: typeof fetch;
  nowImpl?: () => number;
  sleepImpl?: (ms: number) => Promise<void>;
  env?: NodeJS.ProcessEnv;
  rootDir?: string;
  audioBytes?: Buffer;
  pollIntervalMs?: number;
};

const RUNPOD_QUEUE_API = "https://api.runpod.ai/v2";
const SAFE_RUNPOD_ID = /^[A-Za-z0-9_-]{1,160}$/;
export const DEFAULT_ACOUSTIC_BUDGET_CEILING_MS = 170_000;
export const DEFAULT_RUNPOD_SUBTITLE_ALIGN_QUEUE_WAIT_MS = 15_000;
const DEFAULT_RUNPOD_POLL_INTERVAL_MS = 500;
const SUBMIT_OR_CANCEL_MAX_BYTES = 64 * 1024;
const STATUS_MAX_BYTES = 2_000_000;
const DIRECT_WAV_UPLOAD_MAX_BYTES = 6_000_000;
export const ACOUSTIC_CACHE_MAX_AGE_MS = 7 * 24 * 60 * 60_000;

export const sha256Hex = (value: string | Buffer): string =>
  createHash("sha256").update(value).digest("hex");

export function resolveAcousticSubtitleBackend(
  env: NodeJS.ProcessEnv = process.env,
): AcousticSubtitleBackend {
  return env.SUBTITLE_ACOUSTIC_BACKEND?.trim().toLowerCase() === "runpod"
    ? "runpod"
    : "local";
}

export function isRunpodLocalFallbackEnabled(
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  return env.SUBTITLE_ACOUSTIC_RUNPOD_FALLBACK_LOCAL?.trim() !== "0";
}

export function resolveAcousticCeilingMs(
  env: NodeJS.ProcessEnv = process.env,
): number {
  const raw = env.SUBTITLE_ACOUSTIC_CEILING_MS?.trim();
  if (!raw) return DEFAULT_ACOUSTIC_BUDGET_CEILING_MS;
  const configured = Number(raw);
  if (!Number.isFinite(configured) || configured <= 0) {
    return DEFAULT_ACOUSTIC_BUDGET_CEILING_MS;
  }
  return Math.min(DEFAULT_ACOUSTIC_BUDGET_CEILING_MS, Math.max(1, Math.round(configured)));
}

function clampInteger(
  raw: string | undefined,
  min: number,
  max: number,
  fallback: number,
): number {
  const parsed = Number.parseInt(raw ?? "", 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

export function runpodSubtitleAlignConfig(
  env: NodeJS.ProcessEnv = process.env,
): RunpodSubtitleAlignConfig | null {
  const endpointId = (env.RUNPOD_SUBTITLE_ALIGN_ENDPOINT_ID ?? "").trim();
  const apiKey = (env.RUNPOD_API_KEY ?? "").trim();
  if (!SAFE_RUNPOD_ID.test(endpointId) || !apiKey) return null;
  return {
    endpointId,
    apiKey,
    queueWaitBudgetMs: clampInteger(
      env.SUBTITLE_ACOUSTIC_RUNPOD_QUEUE_WAIT_MS,
      1_000,
      60_000,
      DEFAULT_RUNPOD_SUBTITLE_ALIGN_QUEUE_WAIT_MS,
    ),
    pollIntervalMs: DEFAULT_RUNPOD_POLL_INTERVAL_MS,
    apiBaseUrl: RUNPOD_QUEUE_API,
  };
}

export function audioLengthBucket(durationMs: number): AcousticAudioLengthBucket {
  if (durationMs < 30_000) return "lt_30s";
  if (durationMs < 120_000) return "30_119s";
  if (durationMs < 240_000) return "120_239s";
  if (durationMs <= 360_000) return "240_360s";
  return "gt_360s";
}

export function sanitizePhaseTimings(
  value: unknown,
): AcousticEvidence["phaseTimingsMs"] {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const record = value as Record<string, unknown>;
  const timings: Partial<Record<AcousticPhase, number>> = {};
  for (const phase of ACOUSTIC_PHASES) {
    const duration = record[phase];
    if (
      typeof duration === "number"
      && Number.isFinite(duration)
      && duration >= 0
      && duration <= 600_000
    ) {
      timings[phase] = Math.round(duration);
    }
  }
  return Object.keys(timings).length > 0 ? timings : undefined;
}

/**
 * Content-addressed cache key binding audio bytes, display text, spoken-Thai
 * normalizer version, and model revision so pre-HERO-139 `partial` cache files
 * are never served.
 */
export function acousticCacheKey(audioHash: string, textHash: string): string {
  return sha256Hex(
    [
      ACOUSTIC_CLOCK_VERSION,
      ACOUSTIC_MODEL_REVISION,
      ACOUSTIC_SPOKEN_NORMALIZER_VERSION,
      audioHash,
      textHash,
    ].join(":"),
  );
}

export function validAcousticCharacters(
  characters: unknown,
  audioDurationMs: number,
  textLength: number,
): characters is AcousticCharacter[] {
  if (
    !isSupportedAcousticAudioDurationMs(audioDurationMs)
    || !Array.isArray(characters)
    || characters.length === 0
    || characters.length > 12_000
  ) {
    return false;
  }
  return characters.every((raw, i) => {
    if (!raw || typeof raw !== "object") return false;
    const c = raw as AcousticCharacter;
    if (
      !Number.isInteger(c.startChar)
      || !Number.isInteger(c.endChar)
      || c.startChar < 0
      || c.endChar <= c.startChar
      || c.endChar > textLength
      || !Number.isFinite(c.startMs)
      || !Number.isFinite(c.endMs)
      || c.startMs < 0
      || c.endMs <= c.startMs
      || c.endMs > audioDurationMs
      || !Number.isFinite(c.confidence)
      || c.confidence < 0
      || c.confidence > 1
    ) {
      return false;
    }
    if (i === 0) return true;
    const prev = characters[i - 1] as AcousticCharacter;
    const monotonicSpan =
      (c.startChar === prev.startChar && c.endChar === prev.endChar)
      || c.startChar >= prev.endChar;
    return monotonicSpan && c.startMs >= prev.endMs;
  });
}

export function validAcousticWorkerClock(
  value: unknown,
  audioHash: string,
  textHash: string,
  textLength: number,
): value is AcousticWorkerClock {
  if (!value || typeof value !== "object") return false;
  const v = value as AcousticWorkerClock;
  return (
    v.version === ACOUSTIC_CLOCK_VERSION
    && v.modelRevision === ACOUSTIC_MODEL_REVISION
    && v.audioHash === audioHash
    && v.textHash === textHash
    && validAcousticCharacters(v.characters, v.audioDurationMs, textLength)
  );
}

/** Internal generated-WAV boundary. Never fetch an arbitrary URL, follow a
 * symlink outside renders, or pass customer text through command arguments. */
export async function resolveAcousticAudioFile(
  audioUrl: string,
  root = process.cwd(),
): Promise<string | null> {
  const match = /^\/api\/renders\/([A-Za-z0-9_-][A-Za-z0-9_.-]*\.wav)$/.exec(audioUrl);
  if (!match) return null;
  try {
    const directory = await fs.realpath(path.join(root, "public", "renders"));
    const file = await fs.realpath(path.join(directory, match[1]));
    if (path.dirname(file) !== directory) return null;
    const stat = await fs.stat(file);
    return stat.isFile() && stat.size > 44 && stat.size <= 40_000_000 ? file : null;
  } catch {
    return null;
  }
}

let lastCacheSweep = 0;
export async function sweepAcousticCache(directory: string): Promise<void> {
  if (Date.now() - lastCacheSweep < 60 * 60_000) return;
  lastCacheSweep = Date.now();
  try {
    const entries = await fs.opendir(directory);
    let inspected = 0;
    for await (const entry of entries) {
      if (++inspected > 2000) break;
      if (!entry.isFile() || !/^[a-f0-9]{64}(?:\.json|\.[a-f0-9-]+\.tmp)$/.test(entry.name)) {
        continue;
      }
      const file = path.join(directory, entry.name);
      const stat = await fs.stat(file).catch(() => null);
      if (stat && Date.now() - stat.mtimeMs > ACOUSTIC_CACHE_MAX_AGE_MS) {
        await fs.unlink(file).catch(() => {});
      }
    }
  } catch {
    /* best-effort cleanup owns only this cache's hash-named entries */
  }
}

export async function readCachedAcousticClock(args: {
  cachePath: string;
  audioHash: string;
  textHash: string;
  textLength: number;
  expectedDurationMs: number;
}): Promise<AcousticWorkerClock | null> {
  try {
    const stat = await fs.stat(args.cachePath);
    if (stat.size > 2_000_000 || Date.now() - stat.mtimeMs > ACOUSTIC_CACHE_MAX_AGE_MS) {
      return null;
    }
    const cached: unknown = JSON.parse(await fs.readFile(args.cachePath, "utf8"));
    if (
      validAcousticWorkerClock(cached, args.audioHash, args.textHash, args.textLength)
      && Math.abs(cached.audioDurationMs - args.expectedDurationMs) <= 250
    ) {
      return cached;
    }
  } catch {
    /* absent/invalid cache is a miss */
  }
  return null;
}

export async function writeCachedAcousticClock(
  cachePath: string,
  clock: AcousticWorkerClock,
): Promise<void> {
  const temporary = `${cachePath}.${randomUUID()}.tmp`;
  try {
    await fs.writeFile(temporary, JSON.stringify(clock), { mode: 0o600, flag: "wx" });
    await fs.rename(temporary, cachePath);
  } catch {
    /* cache availability must not affect rendering */
  } finally {
    await fs.unlink(temporary).catch(() => {});
  }
}

type RunpodAlignJobEnvelope = {
  id?: unknown;
  status?: unknown;
  output?: unknown;
  delayTime?: unknown;
  executionTime?: unknown;
};

function runpodHeaders(apiKey: string): Record<string, string> {
  return {
    Authorization: `Bearer ${apiKey}`,
    "Content-Type": "application/json",
  };
}

function finiteMilliseconds(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    ? Math.round(value)
    : 0;
}

async function readBoundedJson(
  response: Response,
  maximumBytes: number,
): Promise<RunpodAlignJobEnvelope | null> {
  const declared = response.headers.get("content-length");
  if (
    declared !== null
    && (!/^(?:0|[1-9][0-9]*)$/.test(declared) || Number(declared) > maximumBytes)
  ) {
    return null;
  }
  if (!response.body) {
    try {
      const text = await response.text();
      if (Buffer.byteLength(text, "utf8") > maximumBytes) return null;
      const parsed: unknown = JSON.parse(text);
      return parsed && typeof parsed === "object" && !Array.isArray(parsed)
        ? (parsed as RunpodAlignJobEnvelope)
        : null;
    } catch {
      return null;
    }
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      length += part.value.byteLength;
      if (length > maximumBytes) {
        await reader.cancel().catch(() => {});
        return null;
      }
      chunks.push(part.value);
    }
  } catch {
    return null;
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    const decoded = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    const parsed: unknown = JSON.parse(decoded);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as RunpodAlignJobEnvelope)
      : null;
  } catch {
    return null;
  }
}

/**
 * HERO-209: Transcode oversized (>6 MB) narration WAVs to 16 kHz mono s16 FLAC via a
 * seekable private temp file (never `pipe:1`). Writing FLAC to a non-seekable pipe
 * leaves `STREAMINFO.total_samples = 0`, which causes `libsndfile` (`soundfile.read`)
 * on RunPod to interpret the stream as `SF_COUNT_MAX` and fail with `ValueError: array
 * is too big` on 100% of >125s clips.
 */
export async function transcodeOversizedAudioToFlac16k(
  audioFile: string,
  ffmpegBin: string = getFfmpegPath(),
): Promise<Buffer | null> {
  let tmpDir: string | null = null;
  try {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "heroai-runpod-flac-"));
    const outPath = path.join(tmpDir, "audio.flac");
    const ok = await new Promise<boolean>((resolve) => {
      execFile(
        ffmpegBin,
        [
          "-v", "error",
          "-nostdin",
          "-y",
          "-protocol_whitelist", "file",
          "-f", "wav",
          "-i", audioFile,
          "-vn",
          "-ac", "1",
          "-ar", "16000",
          "-sample_fmt", "s16",
          "-f", "flac",
          outPath,
        ],
        { maxBuffer: 1_000_000, timeout: 15_000 },
        (error) => resolve(!error),
      );
    });
    if (!ok) return null;
    const stat = await fs.stat(outPath).catch(() => null);
    if (!stat || !stat.isFile() || stat.size === 0 || stat.size > 8_000_000) {
      return null;
    }
    return await fs.readFile(outPath);
  } catch {
    return null;
  } finally {
    if (tmpDir) {
      await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
    }
  }
}

export async function cancelRunpodSubtitleAlignJob(args: {
  config: Pick<RunpodSubtitleAlignConfig, "endpointId" | "apiKey" | "apiBaseUrl">;
  providerJobId: string;
  fetchImpl?: typeof fetch;
}): Promise<boolean> {
  const { config, providerJobId, fetchImpl = fetch } = args;
  if (!SAFE_RUNPOD_ID.test(config.endpointId) || !SAFE_RUNPOD_ID.test(providerJobId)) {
    return false;
  }
  try {
    const response = await fetchImpl(
      `${config.apiBaseUrl}/${encodeURIComponent(config.endpointId)}/cancel/${encodeURIComponent(providerJobId)}`,
      {
        method: "POST",
        headers: runpodHeaders(config.apiKey),
        cache: "no-store",
        signal: AbortSignal.timeout(5_000),
      },
    );
    const body = await readBoundedJson(response, SUBMIT_OR_CANCEL_MAX_BYTES);
    return response.ok && body?.status === "CANCELLED";
  } catch {
    return false;
  }
}

function hasAnyAlignableToken(text: string, spokenSpans: AcousticSpokenSpan[]): boolean {
  if (spokenSpans.length > 0) return true;
  for (const ch of text) {
    if (THAI_CTC_VOCAB_CHARS.has(ch)) return true;
  }
  return false;
}

function parseCompletedClockOutput(args: {
  output: unknown;
  canonicalAudioHash: string;
  payloadAudioHash: string;
  textHash: string;
  textLength: number;
  expectedDurationMs: number;
}): { clock: AcousticWorkerClock; phaseTimingsMs?: AcousticEvidence["phaseTimingsMs"] } | null {
  if (!args.output || typeof args.output !== "object" || Array.isArray(args.output)) {
    return null;
  }
  const record = args.output as Record<string, unknown>;
  if (record.error !== undefined) return null;
  if (record.modelRevision !== ACOUSTIC_MODEL_REVISION) return null;
  if (record.version !== undefined && record.version !== ACOUSTIC_CLOCK_VERSION) return null;
  if (
    record.audioHash !== undefined
    && record.audioHash !== args.payloadAudioHash
    && record.audioHash !== args.canonicalAudioHash
  ) {
    return null;
  }
  if (record.textHash !== undefined && record.textHash !== args.textHash) return null;

  const audioDurationMs = record.audioDurationMs;
  if (
    typeof audioDurationMs !== "number"
    || !validAcousticCharacters(record.characters, audioDurationMs, args.textLength)
    || Math.abs(audioDurationMs - args.expectedDurationMs) > 250
  ) {
    return null;
  }

  const diagnostics =
    record.diagnostics && typeof record.diagnostics === "object" && !Array.isArray(record.diagnostics)
      ? (record.diagnostics as Record<string, unknown>)
      : undefined;
  const phaseTimingsMs = sanitizePhaseTimings(
    record.phaseTimingsMs ?? diagnostics?.phaseTimingsMs,
  );

  const clock: AcousticWorkerClock = {
    version: ACOUSTIC_CLOCK_VERSION,
    modelRevision: ACOUSTIC_MODEL_REVISION,
    audioHash: args.canonicalAudioHash,
    textHash: args.textHash,
    audioDurationMs,
    characters: record.characters.map((c) => ({
      startChar: c.startChar,
      endChar: c.endChar,
      startMs: c.startMs,
      endMs: c.endMs,
      confidence: c.confidence,
    })),
  };
  return { clock, ...(phaseTimingsMs ? { phaseTimingsMs } : {}) };
}

/**
 * Single-attempt RunPod Serverless GPU subtitle alignment adapter.
 *
 * Enforces ADR-0056 fail-open invariants unconditionally:
 * - Zero retries on `/run` (prevents duplicate GPU spend).
 * - Bounded `queueWaitBudgetMs` (default 15s): cancels queued cold-start jobs via
 *   `POST /cancel/{id}` and returns `status: "timeout"` so `tts_segment_timing` renders.
 * - Content-addressed disk cache keyed by audio, text, spoken-normalizer version, and model revision.
 * - Never logs, echoes, or throws raw script text or provider error payloads.
 */
export async function runRunpodSubtitleAlign(
  args: {
    audioUrl: string;
    text: string;
    audioDurationMs: number;
    mode: "shadow" | "apply";
    budgetMs?: number;
    queueWaitBudgetMs?: number;
    design?: { look?: unknown };
  },
  deps: RunpodSubtitleAlignDeps = {},
): Promise<{ evidence: AcousticEvidence; clock?: AcousticWorkerClock }> {
  const env = deps.env ?? process.env;
  const fetchImpl = deps.fetchImpl ?? fetch;
  const now = deps.nowImpl ?? Date.now;
  const sleep =
    deps.sleepImpl ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));

  const started = now();
  const evidence: AcousticEvidence = {
    status: "unavailable",
    version: ACOUSTIC_CLOCK_VERSION,
    modelRevision: ACOUSTIC_MODEL_REVISION,
    mode: args.mode,
    applied: false,
    durationMs: 0,
    audioLengthBucket: audioLengthBucket(args.audioDurationMs),
  };
  const finish = (clock?: AcousticWorkerClock) => ({
    evidence: { ...evidence, durationMs: Math.max(0, now() - started) },
    ...(clock ? { clock } : {}),
  });

  try {
    if (
      !isSupportedAcousticAudioDurationMs(args.audioDurationMs)
      || !args.text.trim()
      || args.text.length > 12_000
    ) {
      return finish();
    }
    const config = runpodSubtitleAlignConfig(env);
    if (!config) return finish();

    const ceilingMs = resolveAcousticCeilingMs(env);
    const configuredBudget = Number(env.SUBTITLE_ACOUSTIC_BUDGET_MS ?? 45_000);
    const budgetMs = Math.min(
      ceilingMs,
      Math.max(
        1,
        args.budgetMs ?? (Number.isFinite(configuredBudget) ? configuredBudget : 45_000),
      ),
    );
    const queueWaitBudgetMs = Math.min(
      budgetMs,
      Math.max(1, args.queueWaitBudgetMs ?? config.queueWaitBudgetMs),
    );
    const pollIntervalMs = Math.max(1, deps.pollIntervalMs ?? config.pollIntervalMs);

    let canonicalBytes = deps.audioBytes ?? null;
    let resolvedFile: string | null = null;
    if (!canonicalBytes) {
      resolvedFile = await resolveAcousticAudioFile(args.audioUrl, deps.rootDir ?? process.cwd());
      if (!resolvedFile) return finish();
      canonicalBytes = await fs.readFile(resolvedFile);
    }
    if (!canonicalBytes.length || canonicalBytes.length > 40_000_000) return finish();

    const audioHash = sha256Hex(canonicalBytes);
    const textHash = sha256Hex(args.text);
    evidence.audioHash = audioHash;
    evidence.textHash = textHash;

    const cacheDir =
      env.SUBTITLE_ACOUSTIC_CACHE_DIR ?? path.join(os.tmpdir(), "heroai-subtitle-alignment");
    await fs.mkdir(cacheDir, { recursive: true, mode: 0o700 });
    void sweepAcousticCache(cacheDir);
    const cachePath = path.join(cacheDir, `${acousticCacheKey(audioHash, textHash)}.json`);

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

    const spokenSpans = spokenSpansForDesign(args.text, args.design);
    if (!hasAnyAlignableToken(args.text, spokenSpans)) return finish();

    let payloadBytes = canonicalBytes;
    if (canonicalBytes.length > DIRECT_WAV_UPLOAD_MAX_BYTES) {
      if (!resolvedFile) return finish();
      const flac = await transcodeOversizedAudioToFlac16k(resolvedFile);
      if (!flac) return finish();
      payloadBytes = flac;
    }
    const payloadAudioHash =
      payloadBytes === canonicalBytes ? audioHash : sha256Hex(payloadBytes);

    const deadline = started + budgetMs;
    const submitRemainingMs = deadline - now();
    if (submitRemainingMs <= 0) {
      evidence.status = "timeout";
      evidence.timeoutPhase = "startup";
      return finish();
    }

    let submitResponse: Response;
    try {
      submitResponse = await fetchImpl(
        `${config.apiBaseUrl}/${encodeURIComponent(config.endpointId)}/run`,
        {
          method: "POST",
          headers: runpodHeaders(config.apiKey),
          body: JSON.stringify({
            input: {
              audio_base64: payloadBytes.toString("base64"),
              audio_sha256: payloadAudioHash,
              text: args.text,
              spoken_spans: spokenSpans,
            },
          }),
          cache: "no-store",
          signal: AbortSignal.timeout(Math.min(15_000, submitRemainingMs)),
        },
      );
    } catch (error) {
      const timedOut =
        error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
      if (timedOut) {
        evidence.status = "timeout";
        evidence.timeoutPhase = "startup";
      }
      return finish();
    }

    const submittedBody = await readBoundedJson(submitResponse, SUBMIT_OR_CANCEL_MAX_BYTES);
    const providerJobId =
      submittedBody && typeof submittedBody.id === "string" && SAFE_RUNPOD_ID.test(submittedBody.id)
        ? submittedBody.id
        : null;
    if (!submitResponse.ok || !providerJobId) {
      return finish();
    }

    // Fast-path if synchronous test/adapter already returned COMPLETED on /run
    if (submittedBody?.status === "COMPLETED") {
      const parsed = parseCompletedClockOutput({
        output: submittedBody.output,
        canonicalAudioHash: audioHash,
        payloadAudioHash,
        textHash,
        textLength: args.text.length,
        expectedDurationMs: args.audioDurationMs,
      });
      if (!parsed) return finish();
      if (parsed.phaseTimingsMs) evidence.phaseTimingsMs = parsed.phaseTimingsMs;
      await writeCachedAcousticClock(cachePath, parsed.clock);
      evidence.status = "aligned";
      evidence.cacheHit = false;
      return finish(parsed.clock);
    }

    const submittedAt = now();
    const queueDeadline = Math.min(deadline, submittedAt + queueWaitBudgetMs);
    let transientPollErrors = 0;
    let lastStatus: string = typeof submittedBody?.status === "string" ? submittedBody.status : "IN_QUEUE";

    while (now() < deadline) {
      const targetDeadline =
        lastStatus === "IN_QUEUE" ? Math.min(deadline, queueDeadline) : deadline;
      const waitMs = Math.min(pollIntervalMs, Math.max(0, targetDeadline - now()));
      if (waitMs > 0) {
        await sleep(waitMs);
      }

      const remainingPollMs = deadline - now();
      if (remainingPollMs <= 0) break;

      let statusResponse: Response;
      try {
        statusResponse = await fetchImpl(
          `${config.apiBaseUrl}/${encodeURIComponent(config.endpointId)}/status/${encodeURIComponent(providerJobId)}`,
          {
            method: "GET",
            headers: runpodHeaders(config.apiKey),
            cache: "no-store",
            signal: AbortSignal.timeout(Math.min(10_000, remainingPollMs)),
          },
        );
      } catch {
        transientPollErrors += 1;
        if (lastStatus === "IN_QUEUE" && now() >= queueDeadline) {
          await cancelRunpodSubtitleAlignJob({ config, providerJobId, fetchImpl });
          evidence.status = "timeout";
          evidence.timeoutPhase = "lockWait";
          return finish();
        }
        if (transientPollErrors >= 3) {
          await cancelRunpodSubtitleAlignJob({ config, providerJobId, fetchImpl });
          return finish();
        }
        continue;
      }

      if (!statusResponse.ok) {
        transientPollErrors += 1;
        if (lastStatus === "IN_QUEUE" && now() >= queueDeadline) {
          await cancelRunpodSubtitleAlignJob({ config, providerJobId, fetchImpl });
          evidence.status = "timeout";
          evidence.timeoutPhase = "lockWait";
          return finish();
        }
        if (transientPollErrors < 3 && (statusResponse.status >= 500 || statusResponse.status === 429)) {
          continue;
        }
        await cancelRunpodSubtitleAlignJob({ config, providerJobId, fetchImpl });
        return finish();
      }

      transientPollErrors = 0;
      const body = await readBoundedJson(statusResponse, STATUS_MAX_BYTES);
      if (!body || body.id !== providerJobId || typeof body.status !== "string") {
        await cancelRunpodSubtitleAlignJob({ config, providerJobId, fetchImpl });
        return finish();
      }
      lastStatus = body.status;

      if (body.status === "COMPLETED") {
        const parsed = parseCompletedClockOutput({
          output: body.output,
          canonicalAudioHash: audioHash,
          payloadAudioHash,
          textHash,
          textLength: args.text.length,
          expectedDurationMs: args.audioDurationMs,
        });
        if (!parsed) return finish();
        if (parsed.phaseTimingsMs) evidence.phaseTimingsMs = parsed.phaseTimingsMs;
        await writeCachedAcousticClock(cachePath, parsed.clock);
        evidence.status = "aligned";
        evidence.cacheHit = false;
        return finish(parsed.clock);
      }

      if (
        body.status === "IN_QUEUE"
        && (now() >= queueDeadline || finiteMilliseconds(body.delayTime) >= queueWaitBudgetMs)
      ) {
        await cancelRunpodSubtitleAlignJob({ config, providerJobId, fetchImpl });
        evidence.status = "timeout";
        evidence.timeoutPhase = "lockWait";
        return finish();
      }

      if (body.status === "TIMED_OUT") {
        evidence.status = "timeout";
        evidence.timeoutPhase = "emissions";
        return finish();
      }

      if (body.status === "FAILED" || body.status === "CANCELLED") {
        return finish();
      }
    }

    await cancelRunpodSubtitleAlignJob({ config, providerJobId, fetchImpl });
    evidence.status = "timeout";
    evidence.timeoutPhase = lastStatus === "IN_PROGRESS" ? "emissions" : "lockWait";
    return finish();
  } catch {
    return finish();
  }
}
