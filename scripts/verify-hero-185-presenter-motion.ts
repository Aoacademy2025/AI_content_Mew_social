import assert from "node:assert/strict";
import { createCanvas } from "@napi-rs/canvas";
import { matchMotionFrames } from "../src/lib/motion-frames";
import { planMotionSceneForWindow } from "../src/lib/motion-broll-catalog";
import { clipDirection } from "../src/lib/motion-direction";
import { planFastBrollMotionHybrid, applyPrerenderedMotionWindows } from "../src/lib/render/fast-broll-compositor";
import { paintMotionBrollCanvas } from "../src/remotion/MotionBrollScene";
import type { BrollVideo } from "../src/remotion/types";

function scene(text: string, styleSlug = "clip-health-simple") {
  return planMotionSceneForWindow({
    themeId: "apple-bento-glass",
    templateId: "bento.glass-metrics",
    windowIndex: 1,
    totalWindows: 3,
    spokenText: text,
    brandCi: clipDirection({ styleSlug }),
  });
}
const left: BrollVideo = {
  src: "/api/renders/presenter.mp4",
  start: 0,
  end: 2,
  clipOffset: 0,
  timelineAligned: true,
  clipDuration: 10,
};
const middle: BrollVideo = {
  src: "motion://bento.glass-metrics",
  start: 2,
  end: 5,
  motionTemplate: scene("ปิดไฟก่อนนอน"),
};
const right = { ...left, start: 5, end: 8, clipOffset: 5 };
const read = async () => ({ color: "#816059", texture: 0.5, movement: 0.27 });

async function checkPresenter() {
  const rows = await matchMotionFrames([left, middle, right], 30, "cut", read);
  assert.equal(rows[1].motionBackdrop?.presenterStartFrame, 60, "aligned presenter is frozen during Motion");
  const consecutive = await matchMotionFrames(
    [left, { ...middle, end: 3.5 }, { ...middle, start: 3.5 }, right],
    24,
    "dissolve",
    read,
  );
  assert.deepEqual(
    consecutive.slice(1, 3).map((r) => r.motionBackdrop?.presenterStartFrame),
    [48, 84],
  );
  for (const change of [
    { src: "/api/renders/edited.mp4" },
    { clipOffset: 0 },
    { playbackRate: 0.8 },
    { freezeAtEndFrames: 12 },
    { clipDuration: 4 },
    { timelineAligned: false },
    { brollEnabled: false },
    { stillImage: true },
    { fit: "contain" as const },
    { start: 5.1 },
  ]) {
    const guarded = await matchMotionFrames([left, rows[1], { ...right, ...change }], 30, "cut", read);
    assert.equal(guarded[1].motionBackdrop?.presenterStartFrame, undefined, JSON.stringify(change));
  }
  assert.equal(
    (await matchMotionFrames([{ ...left, timelineAligned: false }, middle, right], 30, "cut", read))[1].motionBackdrop
      ?.presenterStartFrame,
    undefined,
  );
  const cfg = {
    bgVideos: rows,
    keywordPopups: [],
    voiceFile: "",
    voiceVolume: 1,
    durationInFrames: 240,
    brollTransition: "cut" as const,
  };
  const plan = planFastBrollMotionHybrid(cfg, { fps: 30, width: 540, height: 960, durationInFrames: 240 });
  assert.ok(plan.eligible);
  assert.equal(plan.windows[0].singleWindowShortConfig.bgVideos[0].motionBackdrop?.presenterStartFrame, 60);
  const stitched = applyPrerenderedMotionWindows(cfg, new Map([[1, { mp4Path: "rendered.mp4", durationSec: 3 }]]));
  assert.equal(stitched.bgVideos[1].timelineAligned, true, "hybrid must not re-grade or pan the presenter");
  assert.equal(stitched.bgVideos[1].motionBackdrop, undefined);
  console.log("PASS presenter timing, consecutive inserts, hybrid and discontinuity guards");
}
function checkGuide() {
  const guide = (text: string, p: number) => {
    const c = createCanvas(540, 960);
    paintMotionBrollCanvas(c as unknown as HTMLCanvasElement, scene(text, "clip-faceless-doodle-explainer"), p, { look: 2 });
    return Buffer.from(c.getContext("2d").getImageData(34, 289, 130, 220).data);
  };
  for (const p of [0.32, 0.7]) {
    const cases = ["เมล็ดเริ่มงอก", "เริ่มจากวาดวงกลม", "พับครึ่ง รีดสัน กางออก", "เตรียมดิน วางเมล็ด กลบดิน"];
    const frames = cases.map((text) => guide(text, p));
    assert.equal(
      new Set(frames.map((f) => f.toString("base64"))).size,
      4,
      "guide repeats the same gesture across explanations",
    );
    assert.deepEqual(guide(cases[0], p), frames[0]);
  }
  console.log("PASS action-specific guide and seek stability");
}
Promise.allSettled([checkPresenter(), Promise.resolve().then(checkGuide)]).then((results) => {
  for (const r of results)
    if (r.status === "rejected") {
      console.error(r.reason.message);
      process.exitCode = 1;
    }
});
