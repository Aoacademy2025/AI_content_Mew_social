import assert from "node:assert/strict";
import { stagedBrollPlan, stagedFrameAt } from "../src/lib/staged-broll-preview";
import { windowsNow } from "../src/lib/broll-windows-now";
import type { WindowEdit } from "../src/app/(dashboard)/video-editor/_v2/usePostPhaseEditor";

const bgVideos = ["first.mp4", "second.mp4"].map((src, index) =>
  ({ src, start: index * 4, end: index * 4 + 4, clipDuration: 9 }));
const spans = bgVideos.map(({ start, end }, index) => ({ index, startMs: start * 1000, endMs: end * 1000 }));
function plan(edit: WindowEdit) {
  const edits = new Map([[1, edit]]);
  return stagedBrollPlan({ bgVideos, brollTransition: "cut" }, windowsNow(bgVideos, edits, spans), edits, "cut")!;
}
const src = "/api/stocks/broll-upload-new.mp4";
const replaced = plan({ src });
assert.equal(stagedFrameAt(replaced, 3999, false).draw, false);
const inside = stagedFrameAt(replaced, 4500, false);
assert.equal(inside.layers[0].src, src);
assert.equal(inside.layers[0].offsetSec, .5);
assert.equal(stagedFrameAt(replaced, 1000, false).draw, false);
const hidden = stagedFrameAt(plan({ src, enabled: false }), 4500, false);
assert.ok(hidden.draw && !hidden.layers.length, "hide both the staged asset and the baked picture");
const contained = stagedFrameAt(plan({ fit: "contain" }), 4500, false);
assert.equal(contained.layers[0].src, bgVideos[1].src);
assert.equal(contained.layers[0].shot?.fit, "contain");
const warm = stagedFrameAt(replaced, 3900, true);
assert.ok(!warm.draw && warm.layers[0].warm && warm.layers[0].key === inside.layers[0].key);

const off = new Map([[1, { enabled: false }]]);
const brand = stagedBrollPlan({ bgVideos, backgroundColors: ["#c02020"] }, windowsNow(bgVideos, off, spans), off, "cut")!;
assert.equal(brand.background, "linear-gradient(160deg, #c02020, #c02020)");
assert.deepEqual(stagedFrameAt(brand, 4550, false), { draw: true, layers: [], fade: 0 });

const project = stagedBrollPlan({ bgVideos, brollTransition: "dissolve" }, spans, new Map(), "cut")!;
assert.deepEqual(stagedFrameAt(project, 4000, false).layers.map(layer => layer.src), [bgVideos[1].src]);
const dissolve = stagedBrollPlan({ bgVideos, brollTransition: "cut" }, spans, new Map(), "dissolve")!;
assert.deepEqual(stagedFrameAt(dissolve, 4134, false).layers.map(layer => layer.opacity), [1, .5]);
for (const changed of [project, dissolve]) {
  for (const ms of [500, 3999, 4300, 7400]) assert.equal(stagedFrameAt(changed, ms, false).draw, false, "only a seam at " + ms);
  assert.equal(stagedFrameAt(changed, 7900, false).draw, true);
}
const unchanged = { bgVideos, brollTransition: "cut", durationInFrames: 240 };
assert.equal(stagedBrollPlan(unchanged, spans, new Map(), "cut", { baked: { avatarMode: "full" } }), null);
for (const baked of [{}, { avatarMode: "bookend" }, { avatarMode: "bookend-both", avatarIntroSecs: 2 }]) {
  const safe = stagedBrollPlan(unchanged, windowsNow(bgVideos, off, spans), off, "cut", { baked })!;
  assert.equal(stagedFrameAt(safe, 7000, false).draw, false, "unknown times protect the whole film");
}
const ends = stagedBrollPlan(unchanged, windowsNow(bgVideos, off, spans), off, "cut",
  { baked: { avatarMode: "bookend-both", avatarIntroSecs: 1, avatarTailSecs: 2 } })!;
assert.equal(stagedFrameAt(ends, 5999, false).draw, true);
assert.equal(stagedFrameAt(ends, 6000, false).draw, false);
const talk = stagedBrollPlan(unchanged, spans, new Map(), "dissolve", { src: "person.mp4", ranges: [{ start: 0, end: 4 }] })!;
assert.equal(stagedFrameAt(talk, 1000, false).draw, false, "a transition leaves the existing speaker in place");
const brandGap = stagedBrollPlan({ ...unchanged, backgroundColors: ["#112233"], bgVideos: [bgVideos[0]] }, spans.slice(0, 1), new Map(), "dissolve")!;
assert.equal(stagedFrameAt(brandGap, 5000, false).draw, false, "an unchanged brand gap stays in the film");
console.log("staged b-roll preview ok");
