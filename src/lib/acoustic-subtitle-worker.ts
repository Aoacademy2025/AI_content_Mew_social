import { createHash } from "node:crypto";
import { spawn } from "node:child_process";
import { promises as fs } from "node:fs";
import path from "node:path";
import os from "node:os";
import { buildSpokenSpansForAcousticAlignment } from "@/lib/acoustic-spoken-tokens";
import {
  ACOUSTIC_CLOCK_VERSION,
  ACOUSTIC_MODEL_REVISION,
  type AcousticEvidence,
  type AcousticPhase,
} from "@/lib/acoustic-subtitle-clock";
import {
  type AcousticSubtitleBackend,
  type AcousticWorkerClock,
  acousticCacheKey,
  audioLengthBucket,
  readCachedAcousticClock,
  resolveAcousticAudioFile,
  resolveAcousticSubtitleBackend,
  runRunpodSubtitleAlign,
  sanitizePhaseTimings,
  sha256Hex,
  sweepAcousticCache,
  validAcousticWorkerClock,
  writeCachedAcousticClock,
} from "@/lib/runpod-subtitle-align";

export { resolveAcousticAudioFile, resolveAcousticSubtitleBackend };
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

/** Hard cap for one local CTC run. It runs alongside the remote verify inside the 180 s
 * subtitle verification window, so it stays below that window. */
export const ACOUSTIC_BUDGET_CEILING_MS = 170_000;

/** HERO-51: the CTC forward pass costs ~0.35–0.4 s per second of audio on prod (2 threads),
 * so a flat budget timed out every long narration. Give it 5 s + 0.45 x audio, never less
 * than the configured base and never more than `ceilingMs`. */
export function acousticBudgetMs(audioDurationMs: number, baseMs: number, ceilingMs: number): number {
  const audio = Number.isFinite(audioDurationMs) && audioDurationMs > 0 ? audioDurationMs : 0;
  return Math.round(Math.min(ceilingMs, Math.max(baseMs, 5_000 + 0.45 * audio)));
}

/** A single bounded acoustic alignment pass (`local` Python CTC worker by default,
 * or `runpod` GPU worker when `SUBTITLE_ACOUSTIC_BACKEND=runpod`).
 * Never retries, never downloads models at runtime, and fails open with fixed codes. */
export async function runAcousticSubtitleWorker(args: {
  audioUrl: string;
  text: string;
  audioDurationMs: number;
  mode: Exclude<AcousticMode, "off">;
  budgetMs?: number;
}): Promise<AcousticWorkerResult> {
  if (resolveAcousticSubtitleBackend() === "runpod") {
    return runRunpodSubtitleAlign(args);
  }
  const started = Date.now();
  const evidence: AcousticEvidence = {
    status: "unavailable", version: ACOUSTIC_CLOCK_VERSION, modelRevision: ACOUSTIC_MODEL_REVISION,
    mode: args.mode, applied: false, durationMs: 0, audioLengthBucket: audioLengthBucket(args.audioDurationMs),
  };
  const finish = (clock?: AcousticWorkerClock): AcousticWorkerResult => ({
    evidence: { ...evidence, durationMs: Date.now() - started }, ...(clock ? { clock } : {}),
  });
  try {
    const python = process.env.SUBTITLE_ACOUSTIC_PYTHON;
    if (!python || !path.isAbsolute(python) || !args.text.trim() || args.text.length > 12_000) return finish();
    const configured = Number(process.env.SUBTITLE_ACOUSTIC_BUDGET_MS ?? 45_000);
    const budgetMs = Math.min(ACOUSTIC_BUDGET_CEILING_MS, Math.max(1, args.budgetMs ?? (Number.isFinite(configured) ? configured : 45_000)));
    const file = await resolveAcousticAudioFile(args.audioUrl);
    if (!file) return finish();
    const audioHash = sha256Hex(await fs.readFile(file));
    const textHash = sha256Hex(args.text);
    Object.assign(evidence, { audioHash, textHash });
    const cacheDir = process.env.SUBTITLE_ACOUSTIC_CACHE_DIR ?? path.join(os.tmpdir(), "heroai-subtitle-alignment");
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
      evidence.cacheHit = true;
      return finish(cached);
    }
    const remainingMs = budgetMs - (Date.now() - started);
    if (remainingMs <= 0) { evidence.status = "timeout"; return finish(); }
    const spokenSpans = buildSpokenSpansForAcousticAlignment(args.text);
    const raw = await new Promise<string | null>((resolve) => {
      let completed = false;
      let bytes = 0;
      const output: Buffer[] = [];
      let timeoutPhase: AcousticPhase | "startup" = "startup";
      let stderr = "";
      const child = spawn(python, [path.join(process.cwd(), "scripts/subtitle-alignment/engine.py")], {
        stdio: ["pipe", "pipe", "pipe"],
        env: { ...process.env, HF_HUB_OFFLINE: "1", TRANSFORMERS_OFFLINE: "1",
          HF_HUB_DISABLE_PROGRESS_BARS: "1", SUBTITLE_ACOUSTIC_CACHE_DIR: cacheDir },
      });
      const end = (result: string | null) => {
        if (completed) return;
        completed = true;
        clearTimeout(timer);
        resolve(result);
      };
      const timer = setTimeout(() => {
        evidence.status = "timeout";
        evidence.timeoutPhase = timeoutPhase;
        child.kill("SIGKILL");
        end(null);
      }, remainingMs);
      child.on("error", () => end(null));
      child.stdin.on("error", () => { child.kill("SIGKILL"); end(null); });
      child.stdout.on("data", (chunk: Buffer) => {
        bytes += chunk.length;
        if (bytes > 2_000_000) { child.kill("SIGKILL"); end(null); }
        else output.push(chunk);
      });
      child.stderr.on("data", (chunk: Buffer) => {
        // The child may write arbitrary library errors. Retain at most one partial line in
        // memory and accept only our fixed marker; raw stderr never reaches logs/evidence.
        stderr = (stderr + chunk.toString("utf8")).slice(-2_048);
        const lines = stderr.split(/\r?\n/);
        stderr = lines.pop() ?? "";
        for (const line of lines) {
          const match = /^HERO_ACOUSTIC_PHASE=(lockWait|modelLoad|audioDecode|emissions|alignment)$/.exec(line);
          if (match) timeoutPhase = match[1] as AcousticPhase;
        }
      });
      child.on("close", (code) => end(code === 0 ? Buffer.concat(output).toString("utf8") : null));
      child.stdin.end(JSON.stringify({
        audioPath: file,
        audioHash,
        text: args.text,
        spoken_spans: spokenSpans,
      }));
    });
    if (!raw) return finish();
    const parsed: unknown = JSON.parse(raw);
    if (!validAcousticWorkerClock(parsed, audioHash, textHash, args.text.length)
      || Math.abs(parsed.audioDurationMs - args.audioDurationMs) > 250) return finish();
    const diagnostics = (parsed as AcousticWorkerClock & {
      diagnostics?: { phaseTimingsMs?: unknown };
      phaseTimingsMs?: unknown;
    });
    const safePhaseTimings = sanitizePhaseTimings(
      diagnostics.phaseTimingsMs ?? diagnostics.diagnostics?.phaseTimingsMs,
    );
    if (safePhaseTimings) evidence.phaseTimingsMs = safePhaseTimings;
    // Whitelist fields so a child's diagnostic additions cannot reach disk/telemetry.
    const clock: AcousticWorkerClock = { version: parsed.version, modelRevision: parsed.modelRevision,
      audioHash, textHash, audioDurationMs: parsed.audioDurationMs, characters: parsed.characters.map(c => ({
        startChar: c.startChar, endChar: c.endChar, startMs: c.startMs,
        endMs: c.endMs, confidence: c.confidence,
      })) };
    await writeCachedAcousticClock(cachePath, clock);
    evidence.cacheHit = false;
    return finish(clock);
  } catch { return finish(); }
}
