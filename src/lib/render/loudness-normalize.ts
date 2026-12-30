import { execFile } from "node:child_process";
import { promisify } from "node:util";
import fs from "node:fs";
import { getFfmpegPath } from "@/lib/ffmpeg-path";

const execFileAsync = promisify(execFile);

/**
 * EP5 backlog #8: final export audio loudness, always on, no knob (ADR 0066 §3 — a quality
 * default applied for everyone needs no control on either front-end). Integrated target
 * −14 LUFS, true peak ≤ −1.5 dBTP.
 *
 * For unedited voice, runs AFTER the burn/export render produced `filePath` (the muxed MP4 both web
 * "Burn & Download" and MCP `export_video` deliver — they share run-render.ts's one burn
 * path). Two-pass ffmpeg `loudnorm`:
 *   1. measure (no output) → `measured_*` stats
 *   2. request linear gain. FFmpeg switches to dynamic processing if the
 *      measured true peak or loudness range requires it. Output stays at 48 kHz.
 *
 * Video is stream-copied (`-c:v copy`, never re-encoded). Audio is re-encoded with ffmpeg's
 * OWN native `aac` encoder (never `libfdk_aac`) — exactly the encoder whose priming ffmpeg's
 * muxer already signals correctly via its own edit list (see aac-priming.ts's comment: "the
 * same thing ffmpeg writes for its own AAC encoder … which our composite and low-res preview
 * MP4s already carry"), so this pass never reintroduces the ADTS/no-edit-list lag that
 * aac-priming.ts fixes.
 *
 * Fails open: any ffmpeg error, a silent/missing audio stream, an unparseable measurement, OR
 * running past OVERALL_TIMEOUT_MS (see below) leaves `filePath` exactly as the render produced
 * it. Export must never fail because of loudness normalization.
 */
export const LOUDNESS_TARGET_I = -14;
export const LOUDNESS_TARGET_TP = -1.5;
const LOUDNESS_TARGET_LRA = 11; // ffmpeg loudnorm's own default target LRA
const MEASURE_TIMEOUT_MS = 2 * 60 * 1000;
const APPLY_TIMEOUT_MS = 5 * 60 * 1000;
/**
 * Review A1 (PR #593): the per-call timeouts above (2 min + 5 min) are generous upper bounds
 * on a SINGLE ffmpeg call, but `render-worker.ts`'s stall watchdog cancels a job after
 * `STALL_MS` (120s by default) with no progress at all, and the OTHER worker's idle sweeper
 * can then requeue it (double render) once the heartbeat is stale past `SWEEP_STALE_MS`
 * (150s). Measured cost is ~8-10s for a typical clip, so this is a tail-risk guard, not the
 * common path. Cap the WHOLE measure+apply round trip at a hard wall clock well under 120s —
 * aborting here must still fail open (reason "timeout", `filePath` untouched), never throw.
 */
const OVERALL_TIMEOUT_MS = 90 * 1000;
/** ffmpeg's own floor for "no audible signal" is -70 LUFS; treat that (or no stream at all,
 *  which ffmpeg also reports as -inf → NaN here) as silent. */
const SILENT_INPUT_I_LUFS = -70;

export type LoudnessNormalizeResult =
  | { applied: true; beforeLufs: number; targetLufs: number }
  | { applied: false; reason: string };

type LoudnormMeasured = {
  input_i: string;
  input_tp: string;
  input_lra: string;
  input_thresh: string;
  target_offset: string;
};

function loudnormFilter(target: number, measured?: LoudnormMeasured): string {
  const base = `loudnorm=I=${target}:TP=${LOUDNESS_TARGET_TP}:LRA=${LOUDNESS_TARGET_LRA}`;
  if (!measured) return `${base}:print_format=json`;
  return [
    base,
    `measured_I=${measured.input_i}`,
    `measured_TP=${measured.input_tp}`,
    `measured_LRA=${measured.input_lra}`,
    `measured_thresh=${measured.input_thresh}`,
    `offset=${measured.target_offset}`,
    "linear=true",
  ].join(":");
}

function parseLoudnormJson(stderr: string): LoudnormMeasured | null {
  // ffmpeg's loudnorm (print_format=json) writes ONE json object; it is the last `{...}` block
  // in stderr (everything before it is ordinary ffmpeg banner/progress text).
  const matches = stderr.match(/\{[^{}]*\}/g);
  if (!matches || matches.length === 0) return null;
  try {
    const parsed = JSON.parse(matches[matches.length - 1]) as Partial<LoudnormMeasured>;
    if (
      typeof parsed.input_i !== "string"
      || typeof parsed.input_tp !== "string"
      || typeof parsed.input_lra !== "string"
      || typeof parsed.input_thresh !== "string"
      || typeof parsed.target_offset !== "string"
    ) return null;
    return parsed as LoudnormMeasured;
  } catch {
    return null;
  }
}

function errorMessage(error: unknown): string {
  return (error instanceof Error ? error.message : String(error)).slice(0, 200);
}

export async function normalizeFinalAudioLoudness(filePath: string): Promise<LoudnessNormalizeResult> {
  // A1 overall hard cap: aborts both ffmpeg children (via `signal`) if the round trip runs past
  // OVERALL_TIMEOUT_MS, well under the render-worker stall watchdog's STALL_MS (120s default).
  // `timedOut` lets every catch below report "timeout" specifically instead of whatever generic
  // AbortError text the child process throws.
  const controller = new AbortController();
  let timedOut = false;
  const overallTimer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, OVERALL_TIMEOUT_MS);
  try {
    return await runNormalizePasses(filePath, controller.signal, () => timedOut);
  } finally {
    clearTimeout(overallTimer);
  }
}

async function runNormalizePasses(
  filePath: string,
  signal: AbortSignal,
  isTimedOut: () => boolean,
): Promise<LoudnessNormalizeResult> {
  const ffmpeg = getFfmpegPath();
  const measureFilter = loudnormFilter(LOUDNESS_TARGET_I);
  let measured: LoudnormMeasured | null;
  try {
    const { stderr } = await execFileAsync(ffmpeg, [
      "-hide_banner", "-nostats", "-y",
      "-i", filePath,
      "-map", "0:a:0",
      "-af", measureFilter,
      "-f", "null",
      process.platform === "win32" ? "NUL" : "/dev/null",
    ], { maxBuffer: 16 * 1024 * 1024, timeout: MEASURE_TIMEOUT_MS, signal });
    measured = parseLoudnormJson(stderr);
  } catch (error) {
    // Includes "Stream map '0:a:0' matches no streams" — a render with no audio at all.
    return { applied: false, reason: isTimedOut() ? "timeout" : `measure_failed: ${errorMessage(error)}` };
  }
  if (!measured) return { applied: false, reason: "measure_unparseable" };
  const inputI = Number(measured.input_i);
  if (!Number.isFinite(inputI) || inputI <= SILENT_INPUT_I_LUFS) {
    return { applied: false, reason: "silent_or_no_audio" };
  }

  const applyFilter = loudnormFilter(LOUDNESS_TARGET_I, measured);
  const tmpOut = `${filePath}.loudnorm-${process.pid}-${Date.now()}.mp4`;
  try {
    await execFileAsync(ffmpeg, [
      "-hide_banner", "-nostats", "-y",
      "-i", filePath,
      "-map", "0:v:0", "-map", "0:a:0",
      "-c:v", "copy",
      "-c:a", "aac", "-b:a", "192k", "-ar", "48000",
      "-af", applyFilter,
      "-movflags", "+faststart",
      tmpOut,
    ], { maxBuffer: 16 * 1024 * 1024, timeout: APPLY_TIMEOUT_MS, signal });
  } catch (error) {
    try { fs.rmSync(tmpOut, { force: true }); } catch {}
    return { applied: false, reason: isTimedOut() ? "timeout" : `apply_failed: ${errorMessage(error)}` };
  }
  if (!fs.existsSync(tmpOut) || fs.statSync(tmpOut).size < 1024) {
    try { fs.rmSync(tmpOut, { force: true }); } catch {}
    return { applied: false, reason: "apply_produced_no_output" };
  }
  try {
    fs.renameSync(tmpOut, filePath);
  } catch (error) {
    try { fs.rmSync(tmpOut, { force: true }); } catch {}
    return { applied: false, reason: `replace_failed: ${errorMessage(error)}` };
  }
  return { applied: true, beforeLufs: inputI, targetLufs: LOUDNESS_TARGET_I };
}

/** Edited voice mixes stay floating point through the final pass. Applying
 * loudnorm in the mux avoids clipping on the way into an AAC file.
 * Both files are interleaved 48 kHz stereo float PCM. */
export function floatMixInput(file: string): string[] {
  return ["-f", "f32le", "-ar", "48000", "-ac", "2", "-i", file];
}

function voiceMeasureTimeout(edited: string): number {
  try {
    const seconds = fs.statSync(edited).size / (48_000 * 2 * 4);
    // Two rounds on shared CPUs get 30s per minute of PCM, with a 90s floor and a 5min hard stop.
    return Math.min(300_000, Math.max(90_000, seconds * 500));
  } catch {
    return OVERALL_TIMEOUT_MS;
  }
}

function limitedVoiceArgs(gainDb = 0): string[] {
  // Limit inter-sample peaks at 4x, with auto makeup off and 1.5 dB of headroom for AAC overshoot.
  const limit = 10 ** ((LOUDNESS_TARGET_TP - 1.5) / 20);
  const gain = gainDb ? `volume=${gainDb.toFixed(5)}dB:precision=float,` : "";
  // The limiter looks 5 ms ahead, so its sound comes 959 samples late. Its own `latency` option, which takes that out,
  // is not in ffmpeg 4.4 of the production server: a file made with it would fail there.
  const late = 959;
  return ["-af", `${gain}aresample=192000,apad=pad_len=${late},alimiter=limit=${limit}:attack=5:level=false,`
    + `atrim=start_sample=${late},asetpts=PTS-STARTPTS,aresample=48000`];
}

export async function voiceLoudnessArgs(
  edited: string, reference: string, signal?: AbortSignal, timeoutMs?: number,
): Promise<string[]> {
  signal?.throwIfAborted();
  const deadline = new AbortController();
  const timer = setTimeout(() => deadline.abort(), timeoutMs ?? voiceMeasureTimeout(edited));
  const stop = signal ? AbortSignal.any([signal, deadline.signal]) : deadline.signal;
  async function measure(file: string, target = LOUDNESS_TARGET_I) {
    if (stop.aborted) return null;
    try {
      // execFile's signal rejects before close. Kill explicitly and wait for the child to be reaped.
      const run = execFileAsync(getFfmpegPath(), [
        "-hide_banner", "-nostats", ...floatMixInput(file),
        "-af", loudnormFilter(target),
        "-f", "null", "-",
      ]);
      const kill = () => run.child.kill("SIGKILL");
      stop.addEventListener("abort", kill, { once: true });
      const { stderr } = await run.finally(() => stop.removeEventListener("abort", kill));
      const stats = parseLoudnormJson(stderr);
      if (!stats) return null;
      const level = stats.input_i === "-inf" ? -Infinity : Number(stats.input_i);
      const peak = stats.input_tp === "-inf" ? -Infinity : Number(stats.input_tp);
      if (!stats.input_i.trim() || !stats.input_tp.trim() || !(level < Infinity && peak < Infinity)) return null;
      if (Number.isFinite(level) && (!Number.isFinite(peak) || [stats.input_lra, stats.input_thresh, stats.target_offset]
        .some(value => !value.trim() || !Number.isFinite(Number(value))))) return null;
      return { level, peak, stats };
    } catch {
      return null;
    }
  }

  try {
    const [actual, start] = await Promise.all([measure(edited), measure(reference)]);
    signal?.throwIfAborted();
    if (!actual) return limitedVoiceArgs();
    if (actual.peak === -Infinity) return []; // Digital silence, including a muted voice without music.
    // A very short signal may have a peak but no integrated reading.
    if (actual.level === -Infinity) {
      const headroom = LOUDNESS_TARGET_TP - actual.peak;
      return headroom < 0 ? ["-af", `volume=${headroom.toFixed(5)}dB:precision=float`] : [];
    }
    if (!start) return limitedVoiceArgs();
    const delta = Number.isFinite(start.level) ? actual.level - start.level : 0;
    const target = Math.min(-5, Math.max(-70, LOUDNESS_TARGET_I + delta));

    // The input statistics are independent of the target, but target_offset
    // must come from the first pass at the actual target for dynamic mode.
    const result = target === LOUDNESS_TARGET_I ? actual : await measure(edited, target);
    signal?.throwIfAborted();
    if (!result || !Number.isFinite(result.level)) return limitedVoiceArgs(target - actual.level);
    return ["-af", loudnormFilter(target, result.stats)];
  } finally {
    clearTimeout(timer);
  }
}
