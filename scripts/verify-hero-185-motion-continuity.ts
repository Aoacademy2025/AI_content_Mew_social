import assert from "node:assert/strict";
import { createCanvas } from "@napi-rs/canvas";
import { clipDirection } from "../src/lib/motion-direction";
import { matchMotionFrames } from "../src/lib/motion-frames";
import { planMotionSceneForWindow } from "../src/lib/motion-broll-catalog";
import { paintMotionBrollCanvas } from "../src/remotion/MotionBrollScene";
import { planFastBrollMotionHybrid } from "../src/lib/render/fast-broll-compositor";
import { cardArtContext, cardsBefore } from "../src/lib/motion-session";
import { captionsSpeakForCard, captionTrackPopups } from "../src/lib/motion-visible-copy";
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
/** A run of drawn cards that follow each other without a break. */
function run(texts: string[], seconds = 3.5): BrollVideo[] {
  return texts.map((text, i) => ({
    ...card("clip-faceless-doodle-explainer", text), start: i * seconds, end: (i + 1) * seconds,
  }));
}
/** One frame of card `i`. `titled` is the number of cards under the title; `alone` hides the cards before it. */
function pose(clips: BrollVideo[], titled: number, i: number, p: number, { alone = false, look }: { alone?: boolean; look?: number } = { look: 2 }) {
  const captions = captionTrackPopups(clips.map(c => ({ text: c.motionTemplate!.props!.subtitle!, startMs: c.start * 1000, endMs: c.end * 1000 })), 30);
  const canvas = createCanvas(270, 480), c = clips[i];
  paintMotionBrollCanvas(canvas as unknown as HTMLCanvasElement, c.motionTemplate!, p, {
    look, suppressTopHeader: i < titled, durationMs: (c.end - c.start) * 1000, artContext: cardArtContext(clips, i),
    coveredByCaptions: captionsSpeakForCard(c.motionTemplate, captions, Math.round(c.start * 30), Math.round(c.end * 30), 30),
    cardsBefore: alone ? undefined : cardsBefore(clips, i, { fps: 30, captions, titleEndFrame: titled ? Math.round(clips[titled - 1].end * 30) : 0 }),
  });
  return canvas.getContext("2d").getImageData(0, 0, 270, 480).data;
}
type Pixels = ReturnType<typeof pose>;
/** Mean difference per channel, 0 to 255. */
const change = (a: Pixels, b: Pixels) => a.reduce((sum, v, i) => sum + Math.abs(v - b[i]), 0) / a.length;
const LAST = 104 / 105;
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
  // A picture that goes on over a card border moves on from where it stood.
  for (const [titled, texts] of [
    [1, ["บีบสีเหลือง ผสมสีแดง", "ผสมสีแดง คนต่อจนเป็นสีส้ม"]],
    [1, ["เริ่มจากบีบสีแดงลงจานสี", "เติมสีเหลืองผสมลงไป", "คนให้เข้ากันจะได้สีส้ม"]],
    [0, ["ผสมสีแดงกับสีน้ำเงิน ได้สีม่วง", "แล้วเติมสีขาวผสมลงไป", "จะได้สีม่วงอ่อนหวานๆ"]],
    [1, ["แม่สีน้ำเงินผสมกับสีแดงจะได้สีอะไร", "ลองผสมสีในจานดู", "คำตอบคือสีม่วง"]],
    [0, ["สีเหลืองผสมสีน้ำเงินได้สีเขียว", "ผสมสีเขียวกับสีแดงจะได้สีน้ำตาล", "ผสมสีน้ำตาลกับสีขาวได้สีครีม"]],
    [1, ["ผสมสีให้เข้ากันก่อนลงกระดาษ", "ผสมสีทีละน้อย อย่ารีบ"]],
  ] as const) {
    const clips = run([...texts]);
    for (let i = 1; i < clips.length; i++) {
      const jump = change(pose(clips, titled, i - 1, LAST), pose(clips, titled, i, 0));
      assert.ok(jump < 2, `${texts[i]} jumps at its border: ${jump.toFixed(2)}`);
    }
    if (titled) assert.ok(change(pose(clips, titled, 0, LAST), pose(clips, titled, 1, 0, { alone: true, look: 2 })) > 3, "the check cannot see a jump");
    assert.equal(change(pose(clips, titled, 1, .3, {}), pose(clips, titled, 1, .3, { alone: true })), 0, "a clip without a look changed");
  }
  const folds = run(["พับกระดาษครึ่งแผ่น", "พับกระดาษอีกครั้งให้มุมตรงกัน"]);
  const jump = (alone: boolean) => change(pose(folds, 1, 0, LAST), pose(folds, 1, 1, 0, { alone, look: 2 }));
  assert.ok(jump(false) < jump(true) / 2, "the guide changes size at the border");
  const bare = { fps: 30, captions: [] };
  const mixing = run(["ผสมสีแดง", "ผสมสีเหลือง", "ได้สีส้ม"]);
  assert.deepEqual(cardsBefore(mixing, 2, bare).map(c => c.text), ["ผสมสีแดง", "ผสมสีเหลือง"]);
  assert.deepEqual(cardsBefore([mixing[0], { ...left, start: 3.5, end: 7 }, mixing[2]], 2, bare), [], "footage breaks the run");
  assert.deepEqual(cardsBefore([mixing[0], { ...mixing[1], end: 6 }, mixing[2]], 2, bare), [], "a gap breaks the run");

  const plan = (bgVideos: BrollVideo[], look?: number) =>
    planFastBrollMotionHybrid(
      { bgVideos, keywordPopups: [], voiceFile: "", voiceVolume: 1, durationInFrames: 210, brollTransition: "cut", ...(look ? { look } : {}) },
      { width: 540, height: 960, fps: 30, durationInFrames: 210 },
    );
  const a = plan(rows),
    b = plan(await matchMotionFrames([{ ...left, clipOffset: 2 }, mid, right], 30, "cut", read));
  assert.ok(a.eligible && b.eligible);
  assert.notEqual(a.windows[0].cacheKey, b.windows[0].cacheKey, "wrong backdrop reused");
  assert.deepEqual(a.windows[0].singleWindowShortConfig.bgVideos[0].motionBackdrop, bg);
  // A card rendered on its own knows its neighbours, in a clip with the current look only.
  const pair = (first: string) => [{ ...left, start: 0, end: 5 }, ...[first, "คนจนเป็นสีส้ม"].map((text, i) => ({ ...run([text])[0], start: 5 + i, end: 6 + i }))];
  const alone = (first: string, look?: number) => plan(pair(first), look).windows[1];
  assert.deepEqual(alone("ผสมสีแดง", 2).singleWindowShortConfig.cardNeighbours?.cardsBefore.map(c => c.text), ["ผสมสีแดง"]);
  assert.notEqual(alone("ผสมสีแดง", 2).cacheKey, alone("ผสมสีเหลือง", 2).cacheKey, "wrong neighbour reused");
  assert.equal(alone("ผสมสีแดง").singleWindowShortConfig.cardNeighbours, undefined);
  // A fade chosen between two cards is drawn into both of them.
  const faded = (look?: number) => plan(pair("ผสมสีแดง").map((row, i) => i === 1 ? { ...row, transition: "dissolve" as const } : row), look).windows;
  const [out, into] = faded(2).map(window => window.singleWindowShortConfig.cardDip);
  assert.ok(out?.out && !out.in && into?.in && !into.out);
  assert.notEqual(faded(2)[1].cacheKey, alone("ผสมสีแดง", 2).cacheKey, "a card without the fade was reused");
  assert.ok(faded().every(window => !window.singleWindowShortConfig.cardDip));
  assert.equal(alone("ผสมสีแดง").cacheKey, alone("ผสมสีเหลือง").cacheKey);
  console.log(
    "PASS trimmed plates, transparent subject area, opaque fallback, disabled/gap/contain/stale guards and hybrid cache",
  );
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
