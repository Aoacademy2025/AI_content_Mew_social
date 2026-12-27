import assert from "node:assert/strict";
import { createCanvas } from "@napi-rs/canvas";
import { clipDirection } from "../src/lib/motion-direction";
import { matchMotionFrames } from "../src/lib/motion-frames";
import { planMotionSceneForWindow } from "../src/lib/motion-broll-catalog";
import { paintMotionBrollCanvas } from "../src/remotion/MotionBrollScene";
import { planFastBrollMotionHybrid } from "../src/lib/render/fast-broll-compositor";
import type { BrollVideo } from "../src/remotion/types";

const left = { src: "/api/stocks/left.mp4", start: 0, end: 2, clipOffset: 1, clipDuration: 10 };
const right = { ...left, src: "/api/stocks/right.mp4", start: 5, end: 7, clipOffset: 6 };
function card(styleSlug = "clip-health-simple", spokenText = "ปิดไฟก่อนนอน"): BrollVideo {
  const motionTemplate = planMotionSceneForWindow({
    themeId: "apple-bento-glass",
    templateId: "bento.glass-metrics",
    windowIndex: 1,
    totalWindows: 3,
    spokenText,
    brandCi: clipDirection({ styleSlug }),
  });
  return { src: "motion://bento.glass-metrics", start: 2, end: 5, motionTemplate };
}
const read = async () => ({ color: "#857651", texture: 0.3, movement: 0.2 });
function draw(v: BrollVideo, p: number, overlay: boolean) {
  const canvas = createCanvas(540, 960);
  paintMotionBrollCanvas(canvas as unknown as HTMLCanvasElement, v.motionTemplate!, p, { look: 2, overFootage: overlay });
  return canvas.getContext("2d");
}
async function main() {
  const mid = card();
  const rows = await matchMotionFrames([left, mid, right], 30, "cut", read);
  const bg = rows[1].motionBackdrop;
  assert.ok(bg, "matched live insert still renders an opaque poster");
  assert.equal(bg.before.src, left.src);
  assert.equal(bg.after.src, right.src);
  assert.ok(bg.before.frame >= 30 && bg.before.frame < 90 && bg.after.frame >= 180 && bg.after.frame < 240);
  assert.equal(mid.motionBackdrop, undefined);
  assert.ok(!JSON.stringify(rows[1].motionTemplate).includes(left.src));
  for (const sample of [
    mid,
    card("clip-thai-ghost", "ประตูค่อย ๆ เปิดเอง"),
    card("clip-tiktok-affiliate-unboxing", "เปิดกล่อง"),
    card("clip-health-simple", "นอนให้ครบ 8 ชั่วโมง"),
  ]) {
    const v = (await matchMotionFrames([left, sample, right], 30, "cut", read))[1];
    assert.ok(v.motionBackdrop);
    for (const p of [0, 1]) {
      assert.equal(draw(v, p, true).getImageData(120, 630, 1, 1).data[3], 0, "overlay snaps on at the cut");
    }
    const c = draw(v, 0.4, true);
    assert.ok(c.getImageData(250, 175, 1, 1).data[3] < 100, "foreground covers the face zone");
    assert.ok(c.getImageData(120, 630, 1, 1).data[3] > 148, "missing text contrast");
    assert.equal(draw(v, 0.4, false).getImageData(250, 175, 1, 1).data[3], 255);
  }
  const stillRows = await matchMotionFrames(
    [{ ...left, provider: "unsplash" }, mid, { ...right, provider: "kie-ai" }],
    30,
    "cut",
    read,
  );
  assert.equal(
    stillRows[1].motionBackdrop?.before.frame,
    0,
    "still background should use the same held frame as the player",
  );
  assert.equal(stillRows[1].motionBackdrop?.after.frame, 0);
  const doodle = card("clip-faceless-doodle-explainer", "เมล็ดเริ่มงอก");
  const portrait = draw(doodle, 0.45, false);
  const scarf = portrait.getImageData(97, 418, 1, 1).data;
  assert.ok(scarf[0] > scarf[1] + 70, "illustrated action lost the guide's scarf");
  const stale = { ...mid, motionBackdrop: bg };
  for (const r of [
    [{ ...left, brollEnabled: false }, stale, right],
    [left, stale, { ...right, start: 5.4 }],
    [{ ...left, fit: "contain" as const }, stale, right],
    [left, stale, { ...right, src: "" }],
    [left, stale, card()],
    [left, card("clip-faceless-doodle-explainer", "เมล็ดเริ่มงอก"), right],
  ]) {
    assert.equal((await matchMotionFrames(r, 30, "cut", read))[1].motionBackdrop, undefined);
  }
  assert.equal(
    (await matchMotionFrames([left, stale, right], 30, "cut", async () => null))[1].motionBackdrop,
    undefined,
  );
  const plan = (bgVideos: BrollVideo[]) =>
    planFastBrollMotionHybrid(
      { bgVideos, keywordPopups: [], voiceFile: "", voiceVolume: 1, durationInFrames: 210, brollTransition: "cut" },
      { width: 540, height: 960, fps: 30, durationInFrames: 210 },
    );
  const a = plan(rows),
    b = plan(await matchMotionFrames([{ ...left, clipOffset: 2 }, mid, right], 30, "cut", read));
  assert.ok(a.eligible && b.eligible);
  assert.notEqual(a.windows[0].cacheKey, b.windows[0].cacheKey, "wrong backdrop reused");
  assert.deepEqual(a.windows[0].singleWindowShortConfig.bgVideos[0].motionBackdrop, bg);
  console.log(
    "PASS trimmed plates, transparent subject area, opaque fallback, disabled/gap/contain/stale guards and hybrid cache",
  );
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
