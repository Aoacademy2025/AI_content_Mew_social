// Offline regression. Supply a directory to keep decoded-test MP4s for inspection.
import assert from "node:assert/strict";
import childProcess, { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mock } from "node:test";
import { BROLL_SUPPORTED_FPS, coverBrollTimeline } from "../src/lib/broll-coverage";
import { getFfmpegPath } from "../src/lib/ffmpeg-path";
import { renderFastBrollComposition } from "../src/lib/render/fast-broll-compositor";
import type { BrollVideo } from "../src/remotion/types";

const ffmpeg = (...args: string[]) => execFileSync(getFfmpegPath(), ["-v", "error", ...args]);
const fps = 30;
const pacingWindow = { minSec: 2.5, maxSec: 4.5 };

async function main() {
  const rendersDir = mkdtempSync(join(tmpdir(), "clip-pace-"));
  try {
    const sources = ["red", "green", "blue"].map((color, i) => {
      const src = join(rendersDir, color + ".mp4");
      ffmpeg("-f", "lavfi", "-i", `color=${color}:s=180x320:r=30:d=4`, "-f", "lavfi", "-i",
        "sine=frequency=440:sample_rate=48000:duration=4", "-c:v", "libx264", "-c:a", "aac", src);
      return { src, start: i * 4, end: i * 4 + 4, clipDuration: 4, provider: "pexels" as const };
    });
    const render = async (name: string, bgVideos: BrollVideo[]) => {
      const outputLocation = join(rendersDir, name + ".mp4");
      const result = await renderFastBrollComposition({
        jobId: name, rendersDir, outputLocation, width: 180, height: 320, fps,
        env: { ...process.env, FAST_BROLL_CACHE_DIR: join(rendersDir, "cache") },
        cfg: { voiceFile: "", voiceVolume: 1, durationInFrames: 360, keywordPopups: [], sfxMode: "none", brollTransition: "cut", bgVideos },
      });
      assert.equal(result.status, "rendered", JSON.stringify(result));
      if (process.argv[2]) {
        mkdirSync(process.argv[2], { recursive: true });
        copyFileSync(outputLocation, join(process.argv[2], name + ".mp4"));
      }
      console.log(name, result.stageTimingsMs);
      return { outputLocation, encoded: result.encodedWindows };
    };
    const coverage = coverBrollTimeline(sources, sources, 12, fps, { pacingWindow });
    const { outputLocation: file } = await render("stock", coverage.segments);
    const rgb = ffmpeg("-i", file, "-vf", "scale=1:1", "-pix_fmt", "rgb24", "-f", "rawvideo", "-");
    const holds: number[] = [];
    let last = -1;
    for (let i = 0; i < rgb.length; i += 3) {
      const pixel = rgb.subarray(i, i + 3);
      const color = pixel.indexOf(Math.max(...pixel));
      if (last !== color) holds.push(0);
      holds[holds.length - 1]++;
      last = color;
    }
    console.log("Decoded frame holds", holds);
    const exec = mock.method(childProcess, "execFile");
    const slices = Array.from({ length: 6 }, (_, i) => ({
      ...sources[0], start: i * 2, end: i * 2 + 2, clipOffset: i % 2, keepClipAudio: true,
    }));
    const { outputLocation: audioFile, encoded } = await render("repeated", slices);
    const probes = exec.mock.calls.filter(c => Array.isArray(c.arguments[1]) && c.arguments[1].includes("stream=codec_type")).length;
    exec.mock.restore();
    console.log("Repeated-source audio probes", probes);
    const audio = ffmpeg("-i", audioFile, "-map", "0:a", "-ac", "1", "-ar", "8000", "-f", "s16le", "-");
    assert.ok(audio.length >= 12 * 8000 * 2);
    for (let i = 0; i < 6; i++) assert.ok(audio.subarray(i * 32000, i * 32000 + 16000).some(Boolean));
    assert.equal(rgb.length, 360 * 3);
    assert.ok(holds.every(n => n >= 75 && n <= 135), "automatic stock shot outside pacing bounds");
    assert.equal(probes, 1, "one audio probe per repeated file");
    for (const rate of BROLL_SUPPORTED_FPS) {
      const result = coverBrollTimeline(sources, sources, 12, rate, { pacingWindow });
      assert.equal(result.segments.length, 4);
      assert.ok(result.segments.every((s, i) => s.src !== result.segments[i - 1]?.src && s.end - s.start === 3));
    }
    assert.equal(encoded, 2, "identical cuts without Ken Burns share their encoded video");
    const shifted = slices.map(s => ({ ...s, keepClipAudio: false, clipDuration: 2.5 }));
    assert.ok((await render("shifted", shifted)).encoded > 0, "a changed playback clamp is a new cut");
    const mixed = sources.map((s, i) => i === 2 ? { ...s, clipDuration: 10 } : s);
    const cuts = coverBrollTimeline(mixed, mixed, 12, fps, { pacingWindow }).segments;
    assert.ok(cuts.every((s, i) => s.src !== cuts[i - 1]?.src && s.end - s.start >= 2.5),
      "one long source cannot supply consecutive automatic shots");
    const uploaded = sources.map(s => ({ ...s, provider: "upload" as const, clipDuration: 10 }));
    assert.deepEqual(coverBrollTimeline(uploaded, uploaded, 12, fps, { pacingWindow }).segments.map(s => s.end), [4, 8, 12]);
  } finally {
    mock.restoreAll();
    rmSync(rendersDir, { recursive: true, force: true });
  }
}
main().catch(err => { console.error(err); process.exitCode = 1; });
