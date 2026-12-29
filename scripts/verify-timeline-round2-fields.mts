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
