// npm run verify:voice-loudness-fallback — real ffmpeg on Linux and macOS.
import assert from "node:assert/strict";
import { spawnSync, type ChildProcess } from "node:child_process";
import { channel } from "node:diagnostics_channel";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { floatMixInput, LOUDNESS_TARGET_TP, voiceLoudnessArgs } from "../src/lib/render/loudness-normalize";
import { media, withMovie } from "./timeline-render-fixture";

function measure(input: string[], target = -14) {
  const result = spawnSync("ffmpeg", ["-hide_banner", "-nostats", ...input, "-af",
    `loudnorm=I=${target}:TP=-1.5:LRA=11:print_format=json`, "-f", "null", "-"], { encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stderr.match(/\{[^{}]+\}/g)!.at(-1)!);
}

// Observe the actual measurement processes, including both sides of a cancelled pair.
const children: ChildProcess[] = [];
let onMeasure = (_child: ChildProcess) => {};
channel("child_process").subscribe(message => {
  const child = (message as { process: ChildProcess }).process;
  child.once("spawn", () => {
    if (!child.spawnargs.includes("f32le") || !child.spawnargs.some(arg => arg.startsWith("loudnorm=") && arg.endsWith("print_format=json"))) return;
    children.push(child);
    onMeasure(child);
  });
});
function reaped() {
  for (const child of children) assert(child.exitCode !== null || child.signalCode !== null, "measurement still running");
  children.length = 0;
}

withMovie(async ({ dir, url, render }) => {
  const edited = join(dir, "edited.f32"), reference = join(dir, "reference.f32");
  // A quiet body with a short peak above full scale after the edit.
  media("-i", join(dir, "hot.wav"), "-af", "volume=2", "-f", "f32le", edited, "-f", "f32le", reference);
  const actual = measure(floatMixInput(edited)), start = measure(floatMixInput(reference));
  const target = -14 + (Number(actual.input_i) - Number(start.input_i));
  const stats = measure(floatMixInput(edited), target);
  const expected = `loudnorm=I=${target}:TP=-1.5:LRA=11:measured_I=${stats.input_i}:measured_TP=${stats.input_tp}`
    + `:measured_LRA=${stats.input_lra}:measured_thresh=${stats.input_thresh}:offset=${stats.target_offset}:linear=true`;
  assert.deepEqual(await voiceLoudnessArgs(edited, reference), ["-af", expected]);
  reaped();
  console.log("PASS original three-pass arguments");

  for (const fault of ["timeout", "missing reference"]) {
    const args = fault === "timeout" ? await voiceLoudnessArgs(edited, reference, undefined, 1)
      : await voiceLoudnessArgs(edited, reference + ".missing");
    assert.equal(children.length, 2);
    if (fault === "timeout") assert(children.every(child => child.signalCode === "SIGKILL"));
    reaped();
    const output = join(dir, "fallback.mp4");
    media("-i", join(dir, "base.mp4"), ...floatMixInput(edited), "-map", "0:v", "-map", "1:a", ...args,
      "-c:v", "copy", "-c:a", "aac", "-ar", "48000", "-b:a", "192k", output);
    media("-xerror", "-i", output, "-f", "null", "-");
    const peak = Number(measure(["-i", output]).input_tp);
    const body = (input: string[]) => Number(measure(["-ss", "1", ...input]).input_i);
    const change = body(["-i", output]) - body(floatMixInput(reference));
    assert(peak <= LOUDNESS_TARGET_TP && Math.abs(change - 6.02) < 0.4, JSON.stringify({ fault, peak, change }));
    console.log("PASS", fault, peak, "dBTP,", change.toFixed(2), "dB edit");
  }

  // The limiter looks ahead: a click must stay where it was, and no sound may be lost at the end.
  const click = new Float32Array(48_000 * 2);
  click.fill(0.5, 24_000 * 2, 24_001 * 2);
  const clicked = join(dir, "click.f32"), limited = join(dir, "limited.f32");
  writeFileSync(clicked, Buffer.from(click.buffer));
  media(...floatMixInput(clicked), ...await voiceLoudnessArgs(clicked, clicked, undefined, 1), "-f", "f32le", limited);
  reaped();
  const heard = new Float32Array(new Uint8Array(readFileSync(limited)).buffer);
  let loudest = 0;
  heard.forEach((value, at) => { if (Math.abs(value) > Math.abs(heard[loudest])) loudest = at; });
  assert.deepEqual([heard.length, Math.floor(loudest / 2)], [click.length, 24_000]);
  console.log("PASS the limiter keeps the sound in its place");

  // No readable report on the target pass. Retain the gain from the first two readings.
  onMeasure = child => {
    if (children.length === 3) child.stderr?.removeAllListeners("data");
  };
  const partial = await voiceLoudnessArgs(edited, reference);
  assert.equal(children.length, 3);
  assert(partial[1].includes(`volume=${(target - Number(actual.input_i)).toFixed(5)}dB`));
  assert(partial[1].includes("alimiter="));
  reaped();
  console.log("PASS unreadable target pass retains measured gain with a limiter");

  const controller = new AbortController();
  const reason = new Error("stop requested");
  onMeasure = () => { if (children.length === 2) controller.abort(reason); };
  await assert.rejects(voiceLoudnessArgs(edited, reference, controller.signal), error => error === reason);
  assert.equal(children.length, 2);
  reaped();
  console.log("PASS cancellation reaps both concurrent ffmpeg children");

  // Stop the first ffmpeg in each mix until the worker sees an actual heartbeat.
  for (const fast of [true, false]) {
    const seen = new Set<string>();
    let paused: ChildProcess | undefined;
    let last = 0, backwards = false, beats = 0;
    onMeasure = child => {
      const file = child.spawnargs[child.spawnargs.indexOf("-i") + 1];
      if (!file.endsWith("edited.f32") || seen.has(file)) return;
      seen.add(file);
      paused = child;
      child.kill("SIGSTOP");
      const rescue = setTimeout(() => {
        paused = undefined;
        child.kill("SIGCONT");
      }, 12_000);
      child.once("close", () => clearTimeout(rescue));
    };
    const files = await render({ videoUrl: url + "/base.mp4", keywordPopups: [], durationInFrames: 150,
      dualTikTokExport: !fast, audioMix: { voiceFile: url + "/hot.wav", voiceVolume: 2, voiceBaseVolume: 1,
        voiceEdited: true, bgmVolume: 0, ducking: false } }, fast, pct => {
      if (pct < last) backwards = true;
      last = pct;
      if (paused?.kill("SIGCONT")) { beats++; paused = undefined; }
    });
    if (!fast) assert(files.companion);
    assert.equal(beats, fast ? 1 : 2);
    assert(!backwards);
    reaped();
    console.log("PASS progress during", fast ? "fast burn" : "Remotion mux and companion");
  }
}).catch(error => { console.error(error); process.exitCode = 1; });
