import assert from "node:assert/strict";
import { TIMELINE } from "../src/app/(dashboard)/video-editor/_v2/timeline/types";
import { moveBrollBoundary } from "../src/lib/broll-timeline-boundary";
import { axis, captionMove, mapWindow, moment, pixel, snapTime, ticks, visible, zoomScroll, type Part } from "../src/lib/timeline-geometry";

const cards = [0, 1, 2].map(index => ({ index, startMs: index * 2000, endMs: index * 2000 + 1500 }));
const move = (part: Part, target: number, restore = false) => captionMove(cards, 1, part, target, 6000, TIMELINE, restore);
assert.deepEqual(move("start", -1), [{ ...cards[1], startMs: 300 }, { ...cards[0], endMs: 300 }]);
assert.deepEqual(move("end", 6000), [{ ...cards[1], endMs: 5200 }, { ...cards[2], startMs: 5200 }]);
assert.deepEqual(move("end", 3616, true), [{ ...cards[1], endMs: 3620 }, cards[2]]);
assert.equal(move("end", 0)[0].endMs, 2300);
assert.equal(move("start", 5000)[0].startMs, 3200);
assert.deepEqual(move("whole", -100), [{ index: 1, startMs: 1500, endMs: 3000 }]);
assert.deepEqual(move("whole", 9900), [{ index: 1, startMs: 2500, endMs: 4000 }]);
assert.equal(snapTime(900, [920, 890, 918], 30).time, 890);
assert.equal(snapTime(900, [920, 890, 1002], 30, 100).time, 902);
assert.equal(snapTime(900, [908], 8).snapped, true);
assert.equal(snapTime(900, [909], 8).time, 900);

const windows = cards.map(card => ({ ...card, endMs: card.startMs + 2000 }));
for (let target = -100; target < 8100; target += 37) {
  const { changes: [left, right] } = moveBrollBoundary(windows, 1, target)!;
  assert.equal(left.endMs, right.startMs);
  assert.ok(left.endMs >= 3000 && right.startMs <= 5000);
}
assert.equal(moveBrollBoundary(cards, 0, 1100), null);
for (const duration of [5000, 18700, 600000]) {
  for (const width of [360, 1024, 1316]) {
    const fit = axis(width, duration, 0, false);
    const time = duration * .4;
    for (const zoom of [.1, .5, 1]) {
      const a = axis(width, duration, zoom, false);
      const scroll = zoomScroll(fit, a, 0, time);
      assert.ok(Math.abs(pixel(a, time) - scroll - pixel(fit, time)) < .001);
      assert.equal(moment(a, pixel(a, time)), time);
      const map = mapWindow(a, scroll);
      assert.ok(Math.abs(map.left * map.perPixel - scroll) < .001);
      assert.ok(ticks(a, scroll).length < 200);
    }
  }
}
const many = Array.from({ length: 300 }, (_, i) => ({ startMs: i * 2000, endMs: (i + 1) * 2000 }));
assert.deepEqual(visible(many, axis(1280, 600000, 0, false), 0), [{ first: 0, last: 299, band: true }]);
assert.ok(visible(many, axis(1280, 600000, 1, false), 50000).length <= 3);
console.log("Timeline geometry passed");
