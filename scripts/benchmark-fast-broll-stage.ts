/** Cold-cache, local FFmpeg render benchmark. All media is generated in a temporary directory. */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { getFfmpegPath } from "../src/lib/ffmpeg-path";
import { renderFastBrollComposition } from "../src/lib/render/fast-broll-compositor";
import type { ShortVideoConfig } from "../src/remotion/types";

const ffmpeg = getFfmpegPath();
const args = process.argv.slice(2);
function option(name: string): string | undefined {
  const at = args.indexOf(name);
  return at >= 0 ? args[at + 1] : undefined;
}
function runFfmpeg(extra: string[], maxBuffer = 64 * 1024 * 1024): Buffer {
  const out = spawnSync(ffmpeg, ["-hide_banner", "-loglevel", "error", ...extra], { maxBuffer });
  if (out.error || out.status !== 0) throw new Error(`ffmpeg exited ${out.status}: ${String(out.stderr).slice(-600)}`);
  return out.stdout;
}
function decodedHash(file: string, stream: "v" | "a"): string {
  const md5 = runFfmpeg(["-i", file, "-map", `0:${stream}:0`, "-f", "framemd5", "-"], 16 * 1024 * 1024);
  return createHash("sha256").update(md5).digest("hex");
}

const repetitions = Number(option("--reps") ?? "3");
assert.ok(Number.isInteger(repetitions) && repetitions >= 1 && repetitions <= 10);
const outputFile = option("--json");
const reference = option("--reference");
const saveOutput = option("--save-output");
const compareOutput = option("--compare-output");
const requireStageTimings = args.includes("--expect-stage-timings");
const sparse = args.includes("--sparse");
const requireBackdropReuse = args.includes("--expect-backdrop-reuse");
const windows = Number(option("--windows") ?? "8");
assert.ok(Number.isInteger(windows) && windows >= 2 && windows <= 30);
async function main(): Promise<void> {
const work = fs.mkdtempSync(path.join(os.tmpdir(), "fast-broll-benchmark-"));
try {
  const rendersDir = path.join(work, "renders");
  const cacheDir = path.join(work, "cache");
  fs.mkdirSync(rendersDir);
  fs.mkdirSync(cacheDir);
  const clip = path.join(rendersDir, "source.mp4");
  const voice = path.join(rendersDir, "voice.wav");
  runFfmpeg(["-y", "-f", "lavfi", "-i", "testsrc2=size=320x180:rate=24:duration=2", "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", clip]);
  runFfmpeg(["-y", "-f", "lavfi", "-i", `sine=frequency=440:sample_rate=48000:duration=${windows * 2}`, "-ac", "2", voice]);
  const sources = Array.from({ length: windows }, (_, i) => {
    const file = path.join(rendersDir, `synthetic-${i}.mp4`);
    fs.copyFileSync(clip, file);
    return file;
  });
  const cfg: ShortVideoConfig = {
    durationInFrames: windows * 60,
    voiceFile: voice,
    voiceVolume: 1,
    keywordPopups: [],
    sfxMode: "none",
    brollTransition: "cut",
    bgVideos: sources.map((src, i) => ({ src, start: i * 2, end: (i + 1) * 2, transition: "cut", brollEnabled: !sparse || i < 2 })),
  };
  const runs = [];
  for (let i = 0; i < repetitions; i += 1) {
    fs.rmSync(cacheDir, { recursive: true, force: true });
    fs.mkdirSync(cacheDir);
    const outputLocation = path.join(rendersDir, `output-${i}.mp4`);
    const startedAt = performance.now();
    const outcome = await renderFastBrollComposition({
      jobId: `synthetic-${i}`, cfg, rendersDir, outputLocation,
      width: 1080, height: 1920, fps: 30,
      env: { ...process.env, FAST_BROLL_CACHE_DIR: cacheDir },
    });
    const wallMs = Math.round(performance.now() - startedAt);
    assert.equal(outcome.status, "rendered");
    assert.equal(outcome.encodedWindows, sparse ? 2 : windows);
    assert.equal(outcome.cachedWindows, 0);
    const stageTimingsMs = "stageTimingsMs" in outcome ? outcome.stageTimingsMs : undefined;
    if (requireStageTimings) {
      assert.ok(stageTimingsMs && typeof stageTimingsMs === "object", "render stage timings missing");
      assert.ok(["segments", "audio", "stitch"].every((stage) => Number.isFinite((stageTimingsMs as Record<string, number>)[stage])));
      assert.ok(Object.values(stageTimingsMs as Record<string, number>).reduce((a, b) => a + b, 0) <= wallMs + 100);
    }
    if (requireBackdropReuse) {
      assert.ok("encodedBackdrops" in outcome, "backdrop reuse count missing");
      assert.equal(outcome.encodedBackdrops, 1, "identical disabled windows should encode one backdrop");
    }
    const videoHash = decodedHash(outputLocation, "v");
    const audioHash = decodedHash(outputLocation, "a");
    if (i === 0 && saveOutput) fs.copyFileSync(outputLocation, saveOutput);
    if (i === 0 && compareOutput) {
      const comparison = spawnSync(ffmpeg, ["-hide_banner", "-i", compareOutput, "-i", outputLocation,
        "-filter_complex", "[0:v][1:v]ssim", "-an", "-f", "null", "-"], { encoding: "utf8" });
      assert.equal(comparison.status, 0, String(comparison.stderr).slice(-600));
      const score = Number(String(comparison.stderr).match(/All:([0-9.]+)/)?.[1]);
      console.log(`visual SSIM vs baseline: ${score}`);
      assert.ok(Number.isFinite(score) && score >= 0.97, `visual SSIM ${score} below 0.97`);
    }
    runs.push({ wallMs, stageTimingsMs, videoHash, audioHash,
      encodedBackdrops: "encodedBackdrops" in outcome ? outcome.encodedBackdrops : null,
      reusedBackdrops: "reusedBackdrops" in outcome ? outcome.reusedBackdrops : null });
  }
  for (const run of runs.slice(1)) {
    assert.equal(run.videoHash, runs[0]!.videoHash, "video output varies across repetitions");
    assert.equal(run.audioHash, runs[0]!.audioHash, "audio output varies across repetitions");
  }
  if (reference) {
    const previous = JSON.parse(fs.readFileSync(reference, "utf8")) as { videoHash: string; audioHash: string };
    if (!compareOutput) assert.equal(runs[0]!.videoHash, previous.videoHash, "decoded video differs from baseline");
    assert.equal(runs[0]!.audioHash, previous.audioHash, "decoded audio differs from baseline");
  }
  const times = runs.map((r) => r.wallMs).sort((a, b) => a - b);
  const summary = {
    parameters: { windows, activeWindows: sparse ? 2 : windows, secondsPerWindow: 2, width: 1080, height: 1920, fps: 30, coldCache: true, repetitions },
    wallMs: runs.map((r) => r.wallMs),
    medianMs: (times[Math.floor((times.length - 1) / 2)] + times[Math.floor(times.length / 2)]) / 2,
    tailMs: times[times.length - 1],
    stageTimingsMs: runs.map((r) => r.stageTimingsMs ?? null),
    encodedBackdrops: runs.map((r) => r.encodedBackdrops),
    reusedBackdrops: runs.map((r) => r.reusedBackdrops),
    videoHash: runs[0]!.videoHash,
    audioHash: runs[0]!.audioHash,
  };
  if (outputFile) fs.writeFileSync(outputFile, `${JSON.stringify(summary, null, 2)}\n`);
  console.log(JSON.stringify(summary));
} finally {
  fs.rmSync(work, { recursive: true, force: true });
}
}
void main().catch((error) => { console.error(error); process.exitCode = 1; });
