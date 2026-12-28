import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createCanvas } from "@napi-rs/canvas";
import { getFfmpegPath } from "../src/lib/ffmpeg-path";
import { clipDirection } from "../src/lib/motion-direction";
import { normalizeMotionTemplateConfig, planMotionSceneForWindow } from "../src/lib/motion-broll-catalog";
import { matchMotionFrames, sampleTimes, frameStyle } from "../src/lib/motion-frames";
import { readMotionFrames } from "../src/lib/motion-frames.server";
import { paintMotionBrollCanvas } from "../src/remotion/MotionBrollScene";

async function main() {
  const striped = new Uint8Array(36 * 64 * 3);
  for (let i = 0; i < 36 * 64; i++) striped.set(i < 36 * 64 * 0.55 ? [78, 166, 244] : [195, 137, 61], i * 3);
  const tone = frameStyle(striped)!;
  assert.ok(
    parseInt(tone.color.slice(5), 16) - parseInt(tone.color.slice(1, 3), 16) > 60,
    "dominant blue lost to complementary orange " + tone.color,
  );
  const dir = mkdtempSync(join(tmpdir(), "hero-185-"));
  try {
    const file = join(dir, "trimmed.mp4");
    // Red for 1s, cold blue for 1s, then warm sand for 1s. Never infer colour from filenames.
    execFileSync(getFfmpegPath(), [
      "-loglevel",
      "error",
      ...["red", "0x184A85", "0xD6934C"].flatMap((c) => [
        "-f",
        "lavfi",
        "-i",
        "color=c=" + c + ":s=180x320:r=30:d=1",
      ]),
      "-filter_complex",
      "[0:v][1:v][2:v]concat=n=3:v=1:a=0",
      "-c:v",
      "libx264",
      file,
    ]);
    const png = join(dir, "still.png");
    const still = createCanvas(180, 320);
    const brush = still.getContext("2d");
    brush.fillStyle = "#D6934C";
    brush.fillRect(0, 0, 180, 320);
    writeFileSync(png, still.toBuffer("image/png"));
    const look = clipDirection({ templateId: "thai-ghost" })!;
    const card = planMotionSceneForWindow({
      themeId: "apple-bento-glass",
      templateId: "bento.glass-metrics",
      windowIndex: 1,
      totalWindows: 3,
      spokenText: "แสงไฟในบ้านร้าง",
      brandCi: look,
    });
    const left = { src: file, start: 0, end: 1, clipDuration: 3, clipOffset: 0.3, playbackRate: 1.5 };
    const right = { src: file, start: 3, end: 3.5, clipDuration: 3, clipOffset: 2.1 };
    const middle = { src: "motion://bento.glass-metrics", start: 1, end: 3, motionTemplate: card };
    const original = JSON.stringify(middle);
    assert.ok(sampleTimes(left, "end", 30, 0)[0] > 1.1);
    assert.ok(sampleTimes({ ...left, freezeAtEndFrames: 24 }, "end", 30, 0)[0] < 1);
    assert.deepEqual(sampleTimes({ ...left, stillImage: true }, "end", 30, 0), [0]);
    const read = (src: string, times: number[], contain: boolean) => readMotionFrames(src, times, contain);
    const matched = await matchMotionFrames([left, middle, right], 30, "cut", read);
    assert.equal(matched[0], left);
    assert.equal(matched[2], right);
    assert.equal(JSON.stringify(middle), original);
    const scene = normalizeMotionTemplateConfig(JSON.parse(JSON.stringify(matched[1].motionTemplate)))!;
    const edges = scene.brandCi!.footage!;
    assert.ok(edges);
    const rgb = (color: string) => [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16));
    const [r, , b] = rgb(edges.before.color),
      [r2, , b2] = rgb(edges.after.color);
    assert.ok(b > r + 50 && r2 > b2 + 50, JSON.stringify(edges));
    const canvas = createCanvas(270, 480);
    const pixel = (p: number) => {
      paintMotionBrollCanvas(canvas as unknown as HTMLCanvasElement, scene, p, { look: 2 });
      return canvas.getContext("2d").getImageData(12, 440, 1, 1).data;
    };
    const a = pixel(0),
      z = pixel(1);
    assert.ok(a[2] > a[0] && z[0] > a[0] && z[0] < 100, JSON.stringify([a, z]));
    const only = await matchMotionFrames([middle, { ...right, src: png }], 30, "cut", read);
    assert.deepEqual(
      only[0].motionTemplate!.brandCi!.footage!.before,
      only[0].motionTemplate!.brandCi!.footage!.after,
    );
    const locked = clipDirection({ templateId: "thai-ghost", lockPalette: true });
    const lockedRow = { ...middle, motionTemplate: { ...card, brandCi: locked } };
    let calls = 0;
    const skip = async () => {
      calls++;
      return null;
    };
    await matchMotionFrames([left, lockedRow, right], 30, "cut", skip);
    await matchMotionFrames([{ ...left, brollEnabled: false }, middle, { ...right, start: 4 }], 30, "cut", skip);
    assert.equal(calls, 0);
    assert.equal(
      (
        await matchMotionFrames([left, middle, right], 30, "cut", async () => {
          throw Error();
        })
      )[1],
      middle,
    );
    const multiple = await matchMotionFrames(
      [left, { ...middle, end: 2 }, { ...middle, start: 2 }, right],
      30,
      "cut",
      read,
    );
    assert.equal(
      multiple[1].motionTemplate!.brandCi!.footage!.after.color,
      multiple[2].motionTemplate!.brandCi!.footage!.before.color,
      "repeated motion should not restart the tint",
    );
    const broken = join(dir, "bad.mp4");
    writeFileSync(broken, "invalid");
    assert.equal(await readMotionFrames(broken, [0], false), null);
    assert.equal(frameStyle(new Uint8Array(36 * 64 * 3)), null);
    console.log(
      "PASS real trimmed video, still, both neighbours, time mapping, saved canvas, locks, gaps and decode fallback",
      edges,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
