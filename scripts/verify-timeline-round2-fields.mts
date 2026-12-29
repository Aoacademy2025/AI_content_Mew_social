/**
 * The lists of known fields of the web's draft: movement, splits, deletes and the voice level go through the
 * difference, the merge, what is sent and what a browser keeps. No server, no browser, no ffmpeg.
 * Run: node --conditions=react-server --import tsx scripts/verify-timeline-round2-fields.mts
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { DraftPictures, HeldEdit, PicturesPatch } from "../src/app/(dashboard)/video-editor/_v2/pending-edit-view";

const loaded = await import("../src/app/(dashboard)/video-editor/_v2/pending-edit-view");
const view = ((loaded as { default?: unknown }).default ?? loaded) as typeof loaded;
const { applyPicturesPatch, mergePictures, picturesDiff, readPicturesPatch, draftAdditions } = view;

const load = async <T,>(module: Promise<T>) => { const one = await module; return ((one as { default?: unknown }).default ?? one) as T; };
const { keptDiff, putKeptBack } = await load(import("../src/app/(dashboard)/video-editor/_v2/kept-pictures"));
const { pictureSplitReason } = await load(import("../src/app/(dashboard)/video-editor/_v2/timeline/timeline-commands"));
const { placesNow } = await load(import("../src/lib/broll-windows-now"));

const overlays = { headlineHook: null, logoOverlay: null, backgroundMusic: null, voiceVolume: null };
const draft = (windows: [number, HeldEdit][], more: Partial<DraftPictures> = {}): DraftPictures => ({ windows: new Map(windows), overlays: null, ...more });
const kept = (patch: PicturesPatch | null) => readPicturesPatch(JSON.parse(JSON.stringify(patch)));

test("a difference carries movement, a split and a delete, through the browser's copy and back", () => {
  const to = draft([[0, { movement: "in" }], [1, { removed: true }], [3, { splitFrom: 2, startSec: 7, movement: "left" }]]);
  const patch = picturesDiff(draft([]), to);
  assert.ok(patch);
  assert.deepEqual(kept(patch), patch, "the kept copy reads as it was written");
  assert.deepEqual(applyPicturesPatch(draft([]), kept(patch)!), to);
  const back = picturesDiff(to, draft([]));
  assert.deepEqual(applyPicturesPatch(to, kept(back)!), draft([]), "and taking them away works too");
});

test("what is sent has the new fields and never the clock of a movement", () => {
  const held = { movement: "up", splitFrom: 1, startSec: 3, movementStart: 1, movementEnd: 2 } as HeldEdit;
  const own = draftAdditions(draft([]), draft([[1, { original: true, movement: "in" }], [2, { removed: true }], [3, held]]));
  assert.deepEqual(own?.windows, [
    { index: 1, edit: { replacementKind: "original", movement: "in" } },
    { index: 2, edit: { removed: true } },
    { index: 3, edit: { movement: "up", splitFrom: 1, start: 3 } },
  ]);
});

test("a copy kept in the browser from before still reads", () => {
  const old = { windows: [[2, { startSec: { startSec: 4.5 }, fit: { fit: "contain" }, picture: { src: "/api/x.png", stillImage: true, label: "a" } }], [3, { enabled: null }]], transition: "cut", overlays: { headlineHook: null }, freeOnly: true };
  assert.deepEqual(readPicturesPatch(old), old);
  assert.equal("voiceVolume" in readPicturesPatch(old)!.overlays, false, "nothing is said about the voice that was not kept");
});

test("a kept copy with a wrong new field is not read", () => {
  const bad = (part: string, fields: object) => readPicturesPatch({ windows: [[0, { [part]: fields }]], overlays: {} });
  for (const [part, fields] of [["movement", { movement: "spin" }], ["movement", { movementStart: 1 }], ["removed", { removed: false }], ["splitFrom", { splitFrom: -1 }], ["splitFrom", { splitFrom: 0.5 }]] as const) {
    assert.equal(bad(part, fields), null, `${part} ${JSON.stringify(fields)}`);
  }
  for (const voiceVolume of ["1", -1, Number.NaN]) assert.equal(readPicturesPatch({ windows: [], overlays: { voiceVolume } }), null, String(voiceVolume));
});

test("two people: a movement and a delete in different windows both stay, in the same window theirs is shown and mine offered", () => {
  const base = draft([]);
  const apart = mergePictures(base, draft([[0, { movement: "in" }]]), draft([[2, { removed: true }]]));
  assert.equal(apart.lost, null);
  assert.deepEqual(apart.merged.windows, new Map<number, HeldEdit>([[0, { movement: "in" }], [2, { removed: true }]]));
  const same = mergePictures(base, draft([[0, { movement: "in" }]]), draft([[0, { movement: "out" }]]));
  assert.deepEqual(same.merged.windows.get(0), { movement: "out" });
  assert.deepEqual(same.lost?.windows, [[0, { movement: { movement: "in" } }]]);
});

test("the loudness of the voice in an agent's draft is a change of its own, beside the song", () => {
  const agent = (voiceVolume: number | null, song: object | null) => draft([], { overlays: { ...overlays, voiceVolume, backgroundMusic: song as never } });
  const { merged, lost } = mergePictures(agent(null, null), agent(0.5, null), agent(null, { track: "x" }));
  assert.equal(lost, null);
  assert.equal(merged.overlays?.voiceVolume, 0.5);
  assert.deepEqual(merged.overlays?.backgroundMusic, { track: "x" });
});

// ── A kept change goes back to its own window or half only ──
/** `cuts`: where one picture ends and the next begins, in seconds. */
const clipOf = (jobId: string, cuts: number[], origins?: number[]) => ({
  jobId, base: cuts.slice(1).map((end, at) => ({ start: cuts[at], end, src: `/${at}.mp4`, ...(origins ? { originalIndex: origins[at] } : {}) })),
  spans: cuts.slice(1).map((end, index) => ({ index, startMs: cuts[index] * 1_000, endMs: end * 1_000 })),
});
const CLIP = clipOf("one", [0, 3, 6, 9, 12]);
const stock = (src: string): HeldEdit => ({ kind: "stock", src, clipDuration: 7 });
const half = (splitFrom: number, startSec: number, more: HeldEdit = {}): HeldEdit => ({ splitFrom, startSec, ...more });
const back = (clip: typeof CLIP, now: DraftPictures, patch: PicturesPatch) => {
  const { pictures, missed } = putKeptBack(now, patch, clip, ({ windows }) => placesNow(clip.base, windows) !== null);
  return { windows: [...pictures.windows].sort(([one], [two]) => one - two), missed: missed?.windows ?? null };
};
const keep = (from: DraftPictures, to: DraftPictures, clip = CLIP) => kept(keptDiff(clip, from, to))!;

test("a choice for a half goes to the half of that window with that cut, whatever its number is", () => {
  const patch = keep(draft([[4, half(1, 4.5)]]), draft([[4, half(1, 4.5, stock("mine"))]]));
  assert.deepEqual(back(CLIP, draft([[4, half(1, 4.5)]]), patch), { windows: [[4, half(1, 4.5, stock("mine"))]], missed: null });
  const renumbered = back(CLIP, draft([[4, half(0, 1.5, stock("theirs"))], [5, half(1, 4.5)]]), patch);
  assert.deepEqual(renumbered, { windows: [[4, half(0, 1.5, stock("theirs"))], [5, half(1, 4.5, stock("mine"))]], missed: null });
  for (const now of [draft([[4, half(2, 7.5, stock("theirs"))]]), draft([[4, half(1, 5, stock("theirs"))]]), draft([])]) {
    assert.deepEqual(back(CLIP, now, patch), { windows: [...now.windows], missed: patch.windows }, "gone: nothing is touched, and all of it is given back");
  }
});

test("a choice for a window that was cut meant its first half, and the other way round", () => {
  const first = keep(draft([[4, half(1, 4.5)]]), draft([[1, stock("mine")], [4, half(1, 4.5)]]));
  assert.deepEqual(back(CLIP, draft([]), first), { windows: [], missed: first.windows });
  const whole = keep(draft([]), draft([[1, stock("mine")]]));
  assert.deepEqual(back(CLIP, draft([[4, half(1, 4.5)]]), whole), { windows: [[4, half(1, 4.5)]], missed: whole.windows });
  assert.deepEqual(back(CLIP, draft([[4, half(2, 7.5)]]), whole).missed, null, "another window was cut");
});

test("a kept split takes a free number, and leaves the split of another window alone", () => {
  const patch = keep(draft([]), draft([[1, stock("left")], [4, half(1, 4.5, stock("right"))]]));
  assert.deepEqual(back(CLIP, draft([[4, half(2, 7.5, stock("theirs"))]]), patch), {
    windows: [[1, stock("left")], [4, half(2, 7.5, stock("theirs"))], [5, half(1, 4.5, stock("right"))]], missed: null,
  });
  // Of two cuts of one window the person has asked for the kept one, with the half as it was.
  assert.deepEqual(back(CLIP, draft([[4, half(1, 5, { movement: "in" })]]), patch).windows, [[1, stock("left")], [4, half(1, 4.5, stock("right"))]]);
  const undone = keep(draft([[4, half(1, 4.5)]]), draft([]));
  assert.deepEqual(back(CLIP, draft([[4, half(2, 7.5)]]), undone), { windows: [[4, half(2, 7.5)]], missed: null }, "it is gone already");
  assert.deepEqual(back(CLIP, draft([[4, half(0, 1.5)], [5, half(1, 4.5, { movement: "in" })]]), undone), { windows: [[4, half(0, 1.5)]], missed: null });
});

test("one half that went for another with the same number is two changes", () => {
  const patch = keep(draft([[4, half(1, 4.5, stock("a"))]]), draft([[4, half(2, 7.5, stock("a"))]]));
  assert.equal(patch.windows.length, 2);
  assert.deepEqual(back(CLIP, draft([[4, half(1, 4.5, stock("a"))]]), patch), { windows: [[4, half(2, 7.5, stock("a"))]], missed: null });
});

test("in another video of the clip the stretch says which window it is", () => {
  const patch = keep(draft([[4, half(1, 4.5)]]), draft([[2, stock("third")], [4, half(1, 4.5, stock("mine"))]]));
  const applied = clipOf("two", [0, 3, 4.5, 6, 9, 12], [0, 1, 1, 2, 3]);
  assert.deepEqual(back(applied, draft([]), patch), { windows: [[2, stock("mine")], [3, stock("third")]], missed: null });
  const joined = clipOf("two", [0, 3, 6, 9, 12]);
  assert.deepEqual(back(joined, draft([]), patch), { windows: [[2, stock("third")]], missed: patch.windows.filter(([index]) => index === 4) });
});

test("a copy from before says nothing of its halves: ordinary windows go back, a split too, a choice for a half waits", () => {
  const old: PicturesPatch = { windows: [[0, { picture: stock("first") }], [4, { picture: stock("mine") }]], overlays: {} };
  assert.deepEqual(kept(old), old);
  assert.deepEqual(back(CLIP, draft([[4, half(2, 7.5)]]), old), { windows: [[0, stock("first")], [4, half(2, 7.5)]], missed: [old.windows[1]] });
  const cut: PicturesPatch = { windows: [[4, { splitFrom: { splitFrom: 1 }, startSec: { startSec: 4.5 } }]], overlays: {} };
  assert.deepEqual(back(CLIP, draft([[4, half(2, 7.5)]]), cut), { windows: [[4, half(2, 7.5)], [5, half(1, 4.5)]], missed: null });
});

test("times that do not fit any more are given back too, and a copy that names its windows wrongly is not read", () => {
  const patch = keep(draft([]), draft([[0, { ...stock("mine"), endSec: 5 }], [1, { startSec: 5 }]]));
  const now = back(CLIP, draft([[1, { startSec: 3 }], [4, half(1, 4)]]), patch);
  assert.deepEqual(now.windows, [[0, stock("mine")], [1, { startSec: 3 }], [4, half(1, 4)]]);
  assert.deepEqual(now.missed?.map(([index, parts]) => [index, Object.keys(parts)]), [[1, ["startSec"]], [0, ["endSec"]]].sort(([one], [two]) => Number(one) - Number(two)));
  const [[index, parts, home]] = patch.windows;
  for (const bad of [{}, "x", { ...home, cuts: [1] }, { ...home, parent: -1 }, { ...home, jobId: 5 }]) {
    assert.equal(readPicturesPatch({ windows: [[index, parts, bad]], overlays: {} }), null);
  }
});

test("the red line running over a picture does not try a split with every step", () => {
  let reads = 0;
  const windows = new Proxy(CLIP.base, { get: (list, key, self) => { reads += 1; return Reflect.get(list, key, self) as unknown; } });
  const view = {
    clip: { windows: CLIP.spans.map((span) => ({ ...span, edit: null })) }, facts: { canSetPictures: null, canCutPictures: null, base: { windows, edits: new Map() } },
    selection: { row: "pictures", id: "picture-1" },
  } as unknown as Parameters<typeof pictureSplitReason>[0];
  const say = (ms: number) => pictureSplitReason(view, ms);
  assert.deepEqual([say(4_500), say(4_000), say(5_000), say(3_999), say(5_001), say(1_000)],
    [null, null, null, "เส้นแดงใกล้ขอบภาพเกินไป", "เส้นแดงใกล้ขอบภาพเกินไป", "เลื่อนเส้นแดงมาที่ภาพนี้ก่อน"]);
  reads = 0;
  for (let ms = 3_000; ms <= 6_000; ms += 33) say(ms);
  assert.equal(reads, 0);
});
