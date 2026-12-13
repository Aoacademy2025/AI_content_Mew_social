// Export audio sync (backlog #9): the voice must line up with the picture after every
// Remotion render in the chain — the preview render AND the burn that re-renders it.
//
// Remotion encodes a render's audio with libfdk_aac into raw ADTS, then stream-copies it into
// the MP4. ADTS cannot carry the encoder's 2048-sample priming, so without a fix each render
// leaves the voice 2048 samples (42.7 ms at 48 kHz) late and the burn stacks a second one
// (85.3 ms on the export).
//
// This runs the REAL chain on synthetic media: three white flashes and 1 kHz clicks go through
// renderMedia (preview-shaped composition) with the same
// codec + ffmpegOverride run-render passes, then that MP4 goes through a second renderMedia
// (burn-shaped composition). Each output is decoded the way a player does (edit lists honored) and
// decoded click onsets are compared with the flash and burned subtitle frames.
//
// Needs a system ffmpeg with lavfi + signalstats (CI installs it via apt) and Remotion's browser.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createReadStream, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { bundle } from "@remotion/bundler";
import { renderMedia, selectComposition } from "@remotion/renderer";
import { signalRemotionAacPriming } from "../src/lib/render/aac-priming";

const FPS = 30;
const FLASH_FRAMES = [9, 45, 81] as const; // start, middle, end of a 3 s clip
const SAMPLE_RATE = 48_000;
// One AAC frame (1024 samples) at 48 kHz is 21.3 ms; anything inside it is below what anyone hears.
const TOLERANCE_MS = 21;

function ffmpeg(args: string[]): Buffer {
  const result = spawnSync("ffmpeg", ["-hide_banner", "-v", "error", ...args], {
    maxBuffer: 64 * 1024 * 1024,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`ffmpeg ${args.join(" ")} exited ${result.status}: ${result.stderr.toString().slice(-800)}`);
  }
  return result.stdout;
}

/** Rising edges of decoded white flashes, using decoded frame presentation times. */
function flashOnsetsSec(file: string, workDir: string): number[] {
  const stats = path.join(workDir, `${path.basename(file)}.yavg.txt`);
  ffmpeg([
    "-i", file,
    "-map", "0:v:0",
    "-vf", `signalstats,metadata=mode=print:key=lavfi.signalstats.YAVG:file='${stats}'`,
    "-f", "null", "-",
  ]);
  let ptsTime: number | null = null;
  let wasWhite = false;
  const onsets: number[] = [];
  for (const line of readFileSync(stats, "utf8").split("\n")) {
    const frame = line.match(/pts_time:(-?[0-9.]+)/);
    if (frame) {
      ptsTime = Number(frame[1]);
      continue;
    }
    const yavg = line.match(/lavfi\.signalstats\.YAVG=([0-9.]+)/);
    if (yavg && ptsTime !== null) {
      const white = Number(yavg[1]) > 128;
      if (white && !wasWhite) onsets.push(ptsTime);
      wasWhite = white;
    }
  }
  assert.ok(onsets.length > 0, `no flash frame found in ${file}`);
  return onsets;
}

function flashSec(file: string, workDir: string): number {
  return flashOnsetsSec(file, workDir)[0];
}

/** Time (s) at which the click starts, decoded from t=0 with the file's edit list honored. */
function clickSec(file: string): number {
  return clickOnsetsSec(file)[0];
}

/** All decoded click onsets, with a refractory gap longer than a click's AAC ringing. */
function clickOnsetsSec(file: string): number[] {
  const pcm = ffmpeg([
    "-i", file, "-map", "0:a:0", "-af", "aresample=async=1:first_pts=0",
    "-ac", "1", "-ar", String(SAMPLE_RATE), "-f", "s16le", "-c:a", "pcm_s16le", "-",
  ]);
  const samples = new Int16Array(pcm.buffer, pcm.byteOffset, Math.floor(pcm.byteLength / 2));
  let peak = 0;
  for (const sample of samples) peak = Math.max(peak, Math.abs(sample));
  assert.ok(peak > 1000, `expected audible clicks in ${file}`);
  const threshold = peak * 0.3;
  const onsets: number[] = [];
  let nextAllowed = 0;
  for (let i = 0; i < samples.length; i++) {
    if (i >= nextAllowed && Math.abs(samples[i]) > threshold) {
      onsets.push(i / SAMPLE_RATE);
      nextAllowed = i + Math.round(0.15 * SAMPLE_RATE);
    }
  }
  return onsets;
}

/** Count bright yellow subtitle pixels in one decoded MP4 frame. */
function subtitlePixelCount(file: string, frame: number): number {
  const rgb = ffmpeg([
    "-ss", String(frame / FPS), "-i", file, "-map", "0:v:0", "-frames:v", "1",
    "-f", "rawvideo", "-pix_fmt", "rgb24", "-",
  ]);
  assert.equal(rgb.length, 180 * 320 * 3, `decoded one full frame at ${frame} from ${file}`);
  let count = 0;
  for (let i = 0; i < rgb.length; i += 3) {
    if (rgb[i] > 140 && rgb[i + 1] > 110 && rgb[i + 2] < 100) count++;
  }
  return count;
}

function summarize(label: string, absoluteDeltasMs: number[]): void {
  assert.ok(absoluteDeltasMs.length > 0, `${label}: at least one measured sample`);
  const sorted = [...absoluteDeltasMs].sort((a, b) => a - b);
  const median = sorted.length % 2
    ? sorted[(sorted.length - 1) / 2]
    : (sorted[sorted.length / 2 - 1] + sorted[sorted.length / 2]) / 2;
  const p95 = sorted[Math.ceil(sorted.length * 0.95) - 1];
  console.log(`  ${label}: absolute median=${median.toFixed(1)} ms p95=${p95.toFixed(1)} ms n=${sorted.length}`);
}

function offsetMs(videoFile: string, audioFile: string, workDir: string) {
  const flash = flashSec(videoFile, workDir);
  const click = clickSec(audioFile);
  return { flash, click, offsetMs: (click - flash) * 1000 };
}

function serve(dir: string): Promise<http.Server> {
  const types: Record<string, string> = { ".mp4": "video/mp4", ".wav": "audio/wav" };
  const server = http.createServer((req, res) => {
    const name = path.basename(decodeURIComponent(new URL(req.url ?? "/", "http://x").pathname));
    const file = path.join(dir, name);
    let size: number;
    try {
      size = statSync(file).size;
    } catch {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(200, {
      "Content-Type": types[path.extname(name)] ?? "application/octet-stream",
      "Content-Length": size,
      "Access-Control-Allow-Origin": "*",
    });
    if (req.method === "HEAD") res.end();
    else createReadStream(file).pipe(res);
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(server)));
}

function checkOverrideUnit() {
  const audio = "/tmp/remotion/audio-preprocessing/audio.aac";
  const stitcher = ["-i", "/tmp/pre-encoded.mp4", "-i", audio, "-c:a", "copy", "-c:v", "copy", "-movflags", "faststart", "out.mp4"];
  const out = signalRemotionAacPriming({ type: "stitcher", args: [...stitcher] });
  const at = out.indexOf(audio);
  assert.deepEqual(out.slice(at - 3, at + 3), ["-itsoffset", "-0.042667", "-i", audio, "-c:a", "copy"]);
  assert.equal(out.length, stitcher.length + 2, "only the itsoffset pair is added");
  console.log("✓ stitcher: the copied ADTS audio input is shifted back by 2048 samples (42.667 ms)");

  const preStitcher = ["-f", "image2pipe", "-i", "-", "-c:v", "libx264", "pre.mp4"];
  assert.deepEqual(signalRemotionAacPriming({ type: "pre-stitcher", args: [...preStitcher] }), preStitcher);
  const silent = ["-i", "/tmp/pre-encoded.mp4", "-an", "-c:v", "copy", "out.mp4"];
  assert.deepEqual(signalRemotionAacPriming({ type: "stitcher", args: [...silent] }), silent);
  console.log("✓ pre-stitcher and audio-less renders are left untouched");

  const unexpected = ["-i", "/tmp/pre-encoded.mp4", "-i", "/tmp/audio.wav", "-c:a", "copy", "out.mp4"];
  const warn = console.warn;
  let warned = false;
  console.warn = () => { warned = true; };
  try {
    assert.deepEqual(signalRemotionAacPriming({ type: "stitcher", args: [...unexpected] }), unexpected);
  } finally {
    console.warn = warn;
  }
  assert.ok(warned, "an unexpected stitcher shape is logged");
  console.log("✓ an unexpected Remotion audio shape renders unchanged (fail-open) and is logged");

  const runRender = readFileSync("src/lib/render/run-render.ts", "utf8");
  assert.ok(
    runRender.includes('import { signalRemotionAacPriming } from "@/lib/render/aac-priming"')
      && /renderMedia\(\{[\s\S]*?ffmpegOverride:\s*signalRemotionAacPriming,[\s\S]*?\}\);/.test(runRender),
    "run-render passes signalRemotionAacPriming to renderMedia (preview, burn, avatar — every render)",
  );
  console.log("✓ run-render passes the same override to every renderMedia");
}

async function main() {
  checkOverrideUnit();

  const work = mkdtempSync(path.join(tmpdir(), "export-audio-sync-"));
  const publicDir = mkdtempSync(path.join(tmpdir(), "export-audio-sync-public-"));
  let serveUrl: string | null = null;
  let server: http.Server | null = null;
  try {
    const flashMp4 = path.join(work, "flash.mp4");
    const clickWav = path.join(work, "click.wav");
    // Three white flashes and PCM clicks at 0.3, 1.5 and 2.7 s.
    const flashExpr = FLASH_FRAMES.map((frame) => `between(N,${frame},${frame + 2})`).join("+");
    ffmpeg([
      "-y", "-f", "lavfi",
      "-i", `color=c=black:s=180x320:r=${FPS}:d=3,format=yuv420p,geq=lum='if(gt(${flashExpr},0),235,16)':cb=128:cr=128`,
      "-c:v", "libx264", "-pix_fmt", "yuv420p", "-bf", "0", flashMp4,
    ]);
    const clickExpr = FLASH_FRAMES.map((frame) => {
      const t = frame / FPS;
      return `if(between(t,${t},${t + 0.01}),0.8*sin(2*PI*1000*(t-${t})),0)`;
    }).join("+");
    ffmpeg([
      "-y", "-f", "lavfi",
      "-i", `aevalsrc='${clickExpr}':s=${SAMPLE_RATE}:d=3`,
      "-c:a", "pcm_s16le", clickWav,
    ]);

    const source = offsetMs(flashMp4, clickWav, work);
    console.log(`  source: flash ${source.flash.toFixed(4)} s, click ${source.click.toFixed(4)} s → ${source.offsetMs.toFixed(1)} ms`);
    assert.ok(Math.abs(source.offsetMs) < 1, "synthetic source is aligned (measurement calibration)");
    const sourceFlashes = flashOnsetsSec(flashMp4, work);
    const sourceClicks = clickOnsetsSec(clickWav);
    assert.equal(sourceFlashes.length, FLASH_FRAMES.length, "source has all three decoded flashes");
    assert.equal(sourceClicks.length, FLASH_FRAMES.length, "source has all three decoded clicks");
    assert.ok(sourceFlashes.every((flash, i) => Math.abs(flash - sourceClicks[i]) < 0.001),
      "source flash and PCM click agree at all three positions");
    console.log("✓ measurement is calibrated on the synthetic source");

    const shiftedWav = path.join(work, "shifted.wav");
    ffmpeg(["-y", "-i", clickWav, "-af", "adelay=250:all=1", shiftedWav]);
    const shifted = clickOnsetsSec(shiftedWav);
    assert.equal(shifted.length, FLASH_FRAMES.length, "negative control retains all clicks");
    assert.ok(shifted.every((onset, i) => Math.abs(onset - FLASH_FRAMES[i] / FPS) > 0.12),
      "known +250 ms audio drift is detected at start, middle and end");
    console.log("✓ known +250 ms negative control is rejected at all three positions");

    server = await serve(work);
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    serveUrl = await bundle({
      entryPoint: path.resolve("scripts/fixtures/aac-priming-remotion.tsx"),
      publicDir,
      webpackOverride: (config) => config,
    });

    const render = async (id: string, inputProps: Record<string, string>, output: string) => {
      const composition = await selectComposition({ serveUrl: serveUrl!, id, inputProps });
      await renderMedia({
        composition,
        serveUrl: serveUrl!,
        // Same encode settings run-render uses for every render.
        codec: "h264",
        ffmpegOverride: signalRemotionAacPriming,
        outputLocation: output,
        inputProps,
        logLevel: "error",
      });
      return output;
    };

    const preview = await render(
      "AacPrimingPreview",
      { videoSrc: `${base}/flash.mp4`, audioSrc: `${base}/click.wav` },
      path.join(work, "preview.mp4"),
    );
    const exported = await render("AacPrimingBurn", { videoSrc: `${base}/preview.mp4` }, path.join(work, "export.mp4"));

    const results = [
      { stage: "preview (1 Remotion render)", file: preview },
      { stage: "export (preview burned again)", file: exported },
    ].map(({ stage, file }) => ({ stage, file, ...offsetMs(file, file, work) }));
    for (const r of results) {
      console.log(
        `  ${r.stage}: flash ${r.flash.toFixed(4)} s, click ${r.click.toFixed(4)} s → voice ${r.offsetMs >= 0 ? "lags" : "leads"} by ${Math.abs(r.offsetMs).toFixed(1)} ms (${Math.round((r.offsetMs / 1000) * SAMPLE_RATE)} samples)`,
      );
    }
    for (const r of results) {
      assert.ok(
        Math.abs(r.offsetMs) <= TOLERANCE_MS,
        `${r.stage}: voice is ${r.offsetMs.toFixed(1)} ms off the picture (allowed ±${TOLERANCE_MS} ms)`,
      );
    }
    console.log(`✓ preview and export keep the voice within ±${TOLERANCE_MS} ms of the picture`);

    const decodedOnsets = new Map<string, number[]>();
    for (const { stage, file } of results) {
      const onsets = clickOnsetsSec(file);
      const flashes = flashOnsetsSec(file, work);
      decodedOnsets.set(file, onsets);
      assert.equal(onsets.length, FLASH_FRAMES.length, `${stage}: all three decoded audio onsets are present`);
      assert.equal(flashes.length, FLASH_FRAMES.length, `${stage}: all three decoded flashes are present`);
      const absoluteDeltasMs: number[] = [];
      for (let i = 0; i < FLASH_FRAMES.length; i++) {
        const deltaMs = (onsets[i] - flashes[i]) * 1000;
        absoluteDeltasMs.push(Math.abs(deltaMs));
        assert.ok(Math.abs(deltaMs) <= TOLERANCE_MS,
          `${stage}: ${["start", "middle", "end"][i]} click is ${deltaMs.toFixed(1)} ms from picture`);
      }
      summarize(`provider=unknown (synthetic PCM), duration=0-5s, ${stage}, flash↔audio`, absoluteDeltasMs);
      console.log(`✓ ${stage}: decoded clicks align at start, middle and end`);
    }
    const visualDeltasMs: number[] = [];
    const exportOnsets = decodedOnsets.get(exported)!;
    for (const [i, frame] of FLASH_FRAMES.entries()) {
      assert.equal(subtitlePixelCount(exported, frame - 2), 0,
        `subtitle must be absent before frame ${frame}`);
      const visiblePixels = subtitlePixelCount(exported, frame + 5);
      assert.ok(visiblePixels > 20,
        `burned subtitle must be visible near audio onset at frame ${frame}`);
      let firstVisibleFrame: number | undefined;
      for (let candidate = frame; candidate <= frame + 5; candidate++) {
        if (subtitlePixelCount(exported, candidate) > 20) {
          firstVisibleFrame = candidate;
          break;
        }
      }
      assert.ok(firstVisibleFrame !== undefined, `subtitle visual onset at frame ${frame}`);
      const deltaMs = (firstVisibleFrame / FPS - exportOnsets[i]) * 1000;
      visualDeltasMs.push(Math.abs(deltaMs));
      assert.ok(Math.abs(deltaMs) <= 120, `burned subtitle onset ${deltaMs.toFixed(1)} ms from decoded audio`);
      console.log(`  ${["start", "middle", "end"][i]}: audio=${exportOnsets[i].toFixed(4)} s subtitle=${(firstVisibleFrame / FPS).toFixed(4)} s pixels=${visiblePixels}`);
    }
    summarize("provider=unknown (synthetic PCM), duration=0-5s, export, subtitle↔audio", visualDeltasMs);
    console.log("✓ exported MP4 contains timed burned subtitle pixels at start, middle and end");
    const driftedExport = path.join(work, "export-drifted.mp4");
    ffmpeg([
      "-y", "-i", exported, "-itsoffset", "0.25", "-i", exported,
      "-map", "0:v:0", "-map", "1:a:0", "-c", "copy", driftedExport,
    ]);
    const driftedOnsets = clickOnsetsSec(driftedExport);
    assert.equal(driftedOnsets.length, FLASH_FRAMES.length, "MP4 negative control retains all clicks");
    for (let i = 0; i < driftedOnsets.length; i++) {
      const injectedDriftMs = (driftedOnsets[i] - exportOnsets[i]) * 1000;
      assert.ok(injectedDriftMs >= 200 && injectedDriftMs <= 300,
        `MP4 negative control must expose +250 ms at ${["start", "middle", "end"][i]} (${injectedDriftMs.toFixed(1)} ms)`);
    }
    console.log("✓ decoded MP4 negative control exposes +250 ms drift at all three positions");
    console.log("  provider=Gemini/Hero AI Voice/ElevenLabs, duration=all: unknown (0 production speech samples)");
    console.log("  provider=unknown, duration=5-30s/>30s: unknown (0 media samples)");
  } finally {
    server?.close();
    rmSync(work, { recursive: true, force: true });
    rmSync(publicDir, { recursive: true, force: true });
    if (serveUrl) rmSync(serveUrl, { recursive: true, force: true });
  }

  console.log("\n✅ EXPORT AUDIO SYNC CHECKS PASSED");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
