/**
 * Round 2 in the model of the detailed editor (`docs/plans/2026-12-29-timeline-editor.md`, task 13), on the real page,
 * routes, worker and draft: a picture is split, deleted and given a movement, the headline starts later or stays for the
 * whole clip, and the voice has a loudness of its own. Each is one step, is saved, there in a second browser, and undone.
 * Clip pages, other windows and files are in `verify-timeline-round2-session.mts`, picture and sound in
 * `verify-timeline-round2-preview.mts`.
 *
 * Run: node --conditions=react-server --import tsx scripts/verify-timeline-round2-model.mts
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync } from "node:fs";
import type { Page } from "puppeteer";
import { getFfmpegPath } from "../src/lib/ffmpeg-path";
import type { StudioClip } from "./clip-studio-server.ts";
import { CLIP, openTimelineStudio } from "./timeline-studio-harness.mts";

const ffmpeg = getFfmpegPath();
const { studio, harness, check, until, visit, saved, elsewhere, act, undo, redo, steps, said, ids, choose, command } = await openTimelineStudio();

// Only a still picture as large as the file can move. This one is.
const STILL = "stocks/broll-ai-still.mp4";
execFileSync(ffmpeg, ["-v", "error", "-f", "lavfi", "-i", "testsrc2=s=1080x1920:r=5:d=1", "-pix_fmt", "yuv420p", "-preset", "ultrafast", STILL]);
cpSync(STILL, `public/${STILL}`);
const still = { src: `/api/${STILL}`, stillImage: true };
const STILLS = { ...CLIP, windows: CLIP.lines.map(() => still) };

/** What a person sees of the new things, and of the pictures around them. */
const now = (page: Page) => act(page, ({ rows, picture, headline, music, transport }) => ({
  pictures: rows.pictures.cards.map(({ startMs, endMs, number }) => [startMs, endMs, number]),
  windows: picture.windows.map(({ index, startMs, endMs, enabled }) => [index, startMs, endMs, enabled]),
  srcs: picture.windows.map(({ picture: shown }) => shown?.src ?? null),
  title: rows.headline.cards.map(({ startMs, endMs }) => [startMs, endMs])[0] ?? null, whole: headline.wholeClip!.on,
  voice: music.voiceVolume!.value, song: music.value.track, lasts: transport.durationMs,
}));
/** What the server has of them, by the names of the draft. */
const waiting = async (clip: StudioClip) => (await clip.draft())!;
/** The loudness of the voice, as the project keeps it beside the song. */
const kept = async (clip: StudioClip) => (JSON.parse((await clip.row()).draftJson ?? "{}") as { voiceVolume?: number }).voiceVolume ?? null;
const place = (page: Page) => act(page, ({ picture }) => picture.chosen && { number: picture.chosen.number, index: picture.chosen.window.index });
const seek = (page: Page, ms: number) => act(page, ({ transport }, to) => transport.seek(to), ms);
const reasons = (page: Page) => act(page, ({ chosen }) => Object.fromEntries(chosen!.commands.map(({ id, reason }) => [id, reason])));
const title = (page: Page, words = "แมวครองโลก") => act(page, (model, text) => model.headline.set({ headline: text, enabled: true }), words);
/** The answer about movement and voice is there. */
const known = (page: Page) => until(page, () => typeof (window.clip as { voiceAvailable?: boolean | null }).voiceAvailable === "boolean");
const cuts = (now: { pictures: number[][] }) => now.pictures.map(([from, to]) => [from, to]);

check("a split: two cards at the red line, the second one chosen, one step, saved, and in a second browser", async () => {
  const clip = await studio.clip(CLIP);
  const { page, close } = await visit(clip);
  const before = await now(page);
  await choose(page, "pictures", 1);
  await seek(page, 5_000);
  assert.equal(await command(page, "picture-split"), null);
  const after = await now(page);
  assert.deepEqual(cuts(after).slice(0, 4), [[0, 3_000], [3_000, 5_000], [5_000, 6_000], [6_000, 9_000]]);
  assert.deepEqual(after.pictures.map(([, , number]) => number), [1, 2, 3, 4, 5, 6, 7]);
  assert.deepEqual([after.srcs[1], after.srcs[2]], [before.srcs[1], before.srcs[1]], "both halves are the same film");
  assert.deepEqual(await place(page), { number: 3, index: 6 }, "the new half is chosen");
  await saved(page);
  const { windowEdits } = await waiting(clip);
  assert.deepEqual(windowEdits.map(({ index, splitFrom, start }) => ({ index, splitFrom, start })), [{ index: 6, splitFrom: 1, start: 5 }]);
  assert.deepEqual(await elsewhere(clip, now), after);
  assert.equal(await steps(page, "undo"), 1, "one step");
  assert.deepEqual(await now(page), before);
  await saved(page);
  assert.deepEqual((await clip.draft())?.windowEdits ?? [], [], "what was taken back is gone on the server too");
  await redo(page);
  assert.deepEqual(await now(page), after);
  await close();
});

check("where it cannot be split it says why before it is pressed, and pressed all the same it changes nothing", async () => {
  const clip = await studio.clip(CLIP);
  const { page, close } = await visit(clip);
  await choose(page, "pictures", 1);
  const why = async (ms: number) => { await seek(page, ms); return (await reasons(page))["picture-split"]; };
  assert.deepEqual([await why(1_000), await why(3_400), await why(5_600), await why(4_000), await why(5_000)],
    ["เลื่อนเส้นแดงมาที่ภาพนี้ก่อน", "เส้นแดงใกล้ขอบภาพเกินไป", "เส้นแดงใกล้ขอบภาพเกินไป", null, null]);
  const before = await now(page);
  await seek(page, 3_400);
  await act(page, ({ chosen }) => chosen!.commands.find(({ id }) => id === "picture-split")!.run());
  assert.equal(await said(page), "เส้นแดงใกล้ขอบภาพเกินไป");
  assert.deepEqual([await now(page), await steps(page, "undo")], [before, 0]);
  await seek(page, 4_500);
  await command(page, "picture-split");
  assert.equal(await why(5_000), "ใส่ภาพที่แยกไว้ลงคลิปก่อน แล้วแยกต่อได้");
  // Joined again by taking the second half away.
  assert.equal(await command(page, "picture-delete"), null);
  assert.deepEqual(await now(page), before);
  await saved(page);
  assert.deepEqual((await clip.draft())?.windowEdits ?? [], []);
  await close();
});

check("a delete: the picture before it plays on, of the first the next begins sooner, and the last one stays", async () => {
  const clip = await studio.clip({ lines: CLIP.lines.slice(0, 3), durationMs: 9_000 });
  const { page, close } = await visit(clip);
  const before = await now(page);
  const names = await ids(page, "pictures");
  await choose(page, "pictures", 1);
  assert.equal(await command(page, "picture-delete"), null);
  const middle = await now(page);
  assert.deepEqual(cuts(middle), [[0, 6_000], [6_000, 9_000]]);
  assert.deepEqual(middle.srcs, [before.srcs[0], before.srcs[2]]);
  assert.deepEqual(await ids(page, "pictures"), [names[0], names[2]], "the others are the same cards");
  assert.equal((await place(page))!.number, 1, "the one before it is chosen");
  await saved(page);
  assert.deepEqual((await waiting(clip)).windowEdits.map(({ index, removed }) => ({ index, removed })), [{ index: 1, removed: true }]);
  assert.deepEqual(await elsewhere(clip, now), middle);
  assert.equal(await command(page, "picture-delete"), null);
  const last = await now(page);
  assert.deepEqual([cuts(last), last.srcs], [[[0, 9_000]], [before.srcs[2]]]);
  assert.equal((await reasons(page))["picture-delete"], "คลิปต้องมีภาพอย่างน้อยหนึ่งภาพ");
  await undo(page);
  assert.deepEqual(await now(page), middle);
  await undo(page);
  assert.deepEqual(await now(page), before);
  assert.deepEqual(await ids(page, "pictures"), names, "a picture that comes back is the same card");
  await redo(page);
  await redo(page);
  assert.deepEqual(await now(page), last);
  await close();
});

check("beside splits and deletes the joints, the pictures and their settings go on, each a step of its own", async () => {
  const clip = await studio.clip(CLIP);
  const { page, close } = await visit(clip);
  const story = [await now(page)];
  const next = async (change: () => Promise<unknown>) => { await change(); story.push(await now(page)); };
  await next(async () => { await choose(page, "pictures", 1); await seek(page, 4_500); await command(page, "picture-split"); });
  await next(() => act(page, ({ picture }, src) => picture.choose(6, { kind: "stock", src, keyword: "กาแฟ", clipDuration: 7 }), clip.stock("coffee-comic")));
  await next(async () => { await choose(page, "pictures", 4); await command(page, "picture-delete"); });
  await next(() => act(page, ({ drag }) => { drag.start(); drag.change({ row: "pictures", leftIndex: 1, timeMs: 4_200 }); drag.commit(); }));
  await next(() => act(page, ({ drag }) => { drag.start(); drag.change({ row: "pictures", leftIndex: 2, timeMs: 12_700 }); drag.commit(); }));
  await next(() => act(page, ({ picture }) => picture.change([{ windowIndex: 4, change: { enabled: false } }])));
  const end = story.at(-1)!;
  assert.deepEqual(cuts(end), [[0, 3_000], [3_000, 4_200], [4_200, 6_000], [6_000, 12_700], [12_700, 15_000], [15_000, 18_000]]);
  assert.notEqual(end.srcs[2], end.srcs[1], "a new half takes a picture of its own");
  assert.equal(end.windows.find(([index]) => index === 4)![3], false);
  await saved(page);
  assert.deepEqual(await elsewhere(clip, now), end);
  for (let step = story.length - 1; step; step -= 1) { await undo(page); assert.deepEqual(await now(page), story[step - 1], `back to ${step - 1}`); }
  assert.equal(await steps(page, "undo"), 0);
  for (let step = 1; step < story.length; step += 1) { await redo(page); assert.deepEqual(await now(page), story[step], `forward to ${step}`); }
  await saved(page);
  assert.deepEqual(await elsewhere(clip, now), end);
  await close();
});

check("pictures that go in with a split and a delete: the same clip after it, the same picture chosen, and the numbers go on", async () => {
  const clip = await studio.clip(CLIP);
  const { page, close } = await visit(clip);
  await choose(page, "pictures", 0);
  await command(page, "picture-delete");
  await choose(page, "pictures", 2);
  await seek(page, 10_500);
  await command(page, "picture-split");
  const before = await now(page);
  assert.deepEqual(cuts(before), [[0, 6_000], [6_000, 9_000], [9_000, 10_500], [10_500, 12_000], [12_000, 15_000], [15_000, 18_000]]);
  assert.equal((await place(page))!.number, 4);
  const { baseId } = await page.evaluate(() => ({ baseId: window.clip.baseJobId }));
  await act(page, (model) => model.exporting.start.run());
  await until(page, () => window.model.exporting.state.step === "ready");
  assert.notEqual(await page.evaluate(() => window.clip.baseJobId), baseId);
  const after = await now(page);
  assert.deepEqual([cuts(after), after.srcs], [cuts(before), before.srcs]);
  assert.deepEqual(after.windows.map(([index]) => index), [0, 1, 2, 3, 4, 5]);
  assert.deepEqual(await place(page), { number: 4, index: 3 }, "still the same picture");
  const inClip = await clip.windowsInClip();
  assert.deepEqual(inClip.map(({ start, end }) => [Number(start) * 1_000, Number(end) * 1_000]), cuts(before));
  assert.equal(await act(page, ({ history }) => history.undo.available), false, "what is in the clip is not undone");
  // And it goes on from there: what is a half now can be split again.
  await choose(page, "pictures", 1);
  await seek(page, 7_500);
  assert.equal(await command(page, "picture-split"), null);
  await saved(page);
  assert.deepEqual((await waiting(clip)).windowEdits.map(({ index, splitFrom }) => [index, splitFrom]), [[6, 1]]);
  await close();
});

check("movement: offered when the server says so, asked once, saved, and off with the whole picture or a new one", async () => {
  const clip = await studio.clip({ ...CLIP, windows: CLIP.lines.map((_, at) => (at === 4 ? {} : still)) });
  const opened = await visit(clip);
  const { page } = opened;
  await known(page);
  const asked = () => opened.requests.filter(({ path, query }) => path.endsWith("/pending-edit") && query.includes("movement=1")).length;
  assert.equal(asked(), 1);
  await choose(page, "pictures", 1);
  const movement = () => act(page, ({ picture }) => picture.movement?.value ?? null);
  assert.equal(await movement(), null);
  await act(page, ({ picture }) => picture.movement!.set("in"));
  assert.equal(await movement(), "in");
  await act(page, (model) => model.words.setText(0, "แมว"));
  await saved(page);
  assert.deepEqual((await waiting(clip)).windowEdits.map(({ index, movement, src }) => [index, movement, src]), [[1, "in", null]]);
  assert.deepEqual(await elsewhere(clip, (other) => act(other, ({ picture }) => picture.windows.map(({ edit }) => edit?.movement ?? null))), [null, "in", null, null, null, null]);
  assert.equal(asked(), 1, "not with every step");
  await act(page, ({ picture }) => picture.change([{ windowIndex: 1, change: { fit: "contain" } }]));
  assert.equal(await movement(), null, "a whole picture does not move");
  await saved(page);
  assert.deepEqual((await waiting(clip)).windowEdits.map(({ index, fit, movement }) => ({ index, fit, movement })), [{ index: 1, fit: "contain", movement: undefined }]);
  await undo(page);
  await until(page, () => window.model.picture.movement !== null);
  assert.equal(await movement(), "in", "both come back in one step");
  await act(page, ({ picture }, src) => picture.choose(1, { kind: "stock", src, keyword: "กาแฟ", clipDuration: 7 }), clip.stock("coffee-comic"));
  assert.equal((await act(page, ({ picture }) => picture.windows[1]!.edit))?.movement ?? null, null, "it was chosen for the other picture");
  await saved(page);
  await until(page, () => window.model.picture.windows[1]!.canMove === false);
  assert.ok(asked() <= 4, "asked again only when a picture is another one or stands in another way");
  assert.equal(await act(page, ({ picture }) => picture.movement), null, "a film has no movement");
  await undo(page);
  await until(page, () => window.model.picture.movement !== null);
  assert.equal(await movement(), "in");
  await choose(page, "pictures", 4);
  assert.equal(await act(page, ({ picture }) => picture.movement), null, "nor has the film the clip was made with");
  await opened.close();
});

check("movement of a half: it has its own, and a split carries the one its picture had", async () => {
  const clip = await studio.clip(STILLS);
  const { page, close } = await visit(clip);
  await known(page);
  await choose(page, "pictures", 1);
  await act(page, ({ picture }) => picture.movement!.set("up"));
  await seek(page, 4_500);
  await command(page, "picture-split");
  const moves = (one: Page) => act(one, ({ picture }) => picture.windows.slice(1, 3).map(({ window }) => (window as { movement?: string } | undefined)?.movement ?? null));
  assert.deepEqual(await moves(page), ["up", "up"]);
  await until(page, () => window.model.picture.movement !== null);
  await act(page, ({ picture }) => picture.movement!.set("out"));
  assert.deepEqual(await moves(page), ["up", "out"]);
  await saved(page);
  assert.deepEqual(await elsewhere(clip, moves), ["up", "out"]);
  await close();
});

check("the headline: from the red line, by its edges, over the whole clip and back to the time it had", async () => {
  const clip = await studio.clip(CLIP);
  const { page, close } = await visit(clip);
  const first = await now(page);
  await title(page);
  await act(page, ({ headline }) => headline.set({ durationMs: 4_000, timeChosen: true }));
  await choose(page, "headline", 0);
  assert.equal((await reasons(page))["headline-here"], "พาดหัวอยู่ตรงนี้แล้ว");
  await seek(page, 5_000);
  assert.equal(await command(page, "headline-here"), null);
  assert.deepEqual((await now(page)).title, [5_000, 9_000]);
  const drag = (move: { startMs?: number; endMs: number }) => act(page, ({ drag }, to) => {
    drag.start();
    const at = drag.change({ row: "headline", ...to });
    drag.commit();
    return at;
  }, move);
  assert.equal(await drag({ startMs: 6_000, endMs: 9_000 }), 6_000);
  assert.deepEqual((await now(page)).title, [6_000, 9_000]);
  assert.equal(await drag({ endMs: 11_000 }), 11_000);
  assert.deepEqual((await now(page)).title, [6_000, 11_000]);
  const late = await now(page);
  await saved(page);
  assert.deepEqual(await elsewhere(clip, now), late);
  await act(page, ({ headline }) => headline.wholeClip!.set(true));
  assert.deepEqual([(await now(page)).title, (await now(page)).whole], [[0, 18_000], true]);
  assert.equal((await reasons(page))["headline-here"], "พาดหัวอยู่ทั้งคลิป ปิดทั้งคลิปก่อนแล้วค่อยย้าย");
  await act(page, ({ picture }) => picture.setTailHoldMs(2_000));
  assert.deepEqual((await now(page)).title, [0, 20_000], "over the held end too");
  await saved(page);
  assert.deepEqual(await elsewhere(clip, now), await now(page));
  await undo(page);
  await act(page, ({ headline }) => headline.wholeClip!.set(false));
  assert.deepEqual(await now(page), late, "it has its time again");
  await steps(page, "undo");
  assert.deepEqual(await now(page), first);
  await steps(page, "redo");
  assert.deepEqual(await now(page), late);
  // Held inside a clip that is shorter for a while, it has its own start again when the clip is longer.
  const tail = (ms: number) => act(page, ({ picture }, to) => picture.setTailHoldMs(to), ms);
  await tail(2_000);
  await drag({ startMs: 18_500, endMs: 20_000 });
  const inTail = (await now(page)).title;
  await tail(0);
  assert.ok((await now(page)).title[1]! <= 18_000);
  await act(page, ({ headline }) => headline.set({ topPercent: 30 }));
  await tail(2_000);
  assert.deepEqual((await now(page)).title, inTail);
  await close();
});

check("the voice: a loudness of its own that no song takes away, muted and back, each a step", async () => {
  const clip = await studio.clip(CLIP);
  const { page, close } = await visit(clip);
  assert.equal((await now(page)).voice, 1);
  const story = [await now(page)];
  const next = async (change: () => Promise<unknown>) => { await change(); story.push(await now(page)); };
  await next(() => act(page, ({ music }) => music.voiceVolume!.set(1.5)));
  await next(() => act(page, ({ music }) => music.set({ track: "/music/calm.mp3" })));
  assert.equal(story.at(-1)!.voice, 1.5, "another song keeps it");
  await next(() => act(page, ({ music }) => music.set({ track: null })));
  assert.equal(story.at(-1)!.voice, 1.5, "no song keeps it");
  await next(async () => { await choose(page, "voice", 0); await command(page, "voice-muted"); });
  assert.equal(story.at(-1)!.voice, 0);
  assert.equal(await act(page, ({ rows, chosen }) => `${rows.voice.shown!.on} ${chosen!.commands[0]!.name}`), "false เปิดเสียงพูด");
  await next(() => act(page, ({ rows }) => rows.voice.shown!.set(true)));
  assert.equal(story.at(-1)!.voice, 1.5, "back to the level it had");
  await saved(page);
  assert.equal(await kept(clip), 1.5);
  assert.deepEqual(await elsewhere(clip, now), story.at(-1));
  for (let step = story.length - 1; step; step -= 1) { await undo(page); assert.deepEqual(await now(page), story[step - 1], `back to ${step - 1}`); }
  await saved(page);
  assert.equal(await kept(clip), null);
  // The song undone alone: the voice was touched before it.
  await redo(page);
  await redo(page);
  await undo(page);
  assert.deepEqual([(await now(page)).song, (await now(page)).voice], [null, 1.5]);
  await close();
});

check("what the server cannot do is off limits with a reason: splits when they are switched off, the voice inside the film", async () => {
  const film = await studio.clip({ ...CLIP, uploaded: true, draft: { mode: "upload" } });
  const other = await visit(film);
  await choose(other.page, "voice", 0);
  assert.deepEqual(await reasons(other.page), { "voice-muted": "เสียงพูดรวมอยู่ในวิดีโอ ปรับแยกไม่ได้" });
  assert.deepEqual(await act(other.page, ({ music, rows }) => [music.voiceVolume!.available, rows.voice.shown]), [false, null]);
  await act(other.page, ({ music }) => music.voiceVolume!.set(.5));
  assert.equal((await now(other.page)).voice, 1);
  await other.close();

  process.env.EDITOR_WINDOW_STRUCTURE = "0";
  try {
    const clip = await studio.clip(CLIP);
    const { page, close } = await visit(clip, { netErrors: true });
    const before = await now(page);
    await choose(page, "pictures", 1);
    await seek(page, 4_500);
    await command(page, "picture-split");
    await until(page, () => window.clip.structureOff === true);
    await choose(page, "pictures", 1);
    const why = await reasons(page);
    assert.deepEqual([why["picture-split"], why["picture-delete"]], ["ตอนนี้ยังแยกหรือลบภาพไม่ได้", "ตอนนี้ยังแยกหรือลบภาพไม่ได้"]);
    await steps(page, "undo");
    assert.deepEqual(await now(page), before);
    // The other pictures go on.
    await act(page, ({ picture }, src) => picture.choose(3, { kind: "stock", src, keyword: "กาแฟ", clipDuration: 7 }), clip.stock("coffee-comic"));
    await saved(page);
    assert.equal((await waiting(clip)).windowEdits.length, 1);
    await close();
  } finally { delete process.env.EDITOR_WINDOW_STRUCTURE; }
});

check("what a delete and a move of the headline would do is shown without a step or a request", async () => {
  const clip = await studio.clip(CLIP);
  const opened = await visit(clip);
  const { page } = opened;
  await known(page);
  const shown = async (id: string) => {
    await page.evaluate((to) => window.model.commandPreview.point(to as never), id);
    await until(page, () => window.model.commandPreview.shown !== null);
    const found = await page.evaluate(() => {
      const { done, mark } = window.model.commandPreview.shown!;
      return { mark: mark && [mark.startMs, mark.endMs, mark.words], pictures: done!.rows.pictures.cards.map(({ startMs, endMs, number }) => [startMs, endMs, number]), title: done!.rows.headline.cards.map(({ startMs, endMs }) => [startMs, endMs])[0] ?? null };
    });
    await act(page, ({ commandPreview }) => commandPreview.point(null));
    return found;
  };
  await choose(page, "pictures", 1);
  const before = await now(page);
  const asked = opened.requests.length;
  const middle = await shown("picture-delete");
  assert.deepEqual([middle.mark, middle.pictures.slice(0, 2)], [[3_000, 6_000, "ภาพ 1 เล่นต่อ"], [[0, 6_000, 1], [6_000, 9_000, 3]]]);
  await choose(page, "pictures", 0);
  const first = await shown("picture-delete");
  assert.deepEqual([first.mark, first.pictures[0]], [[0, 3_000, "ภาพ 2 เริ่มแทน"], [0, 6_000, 2]]);
  assert.deepEqual([await now(page), opened.requests.length], [before, asked]);
  await title(page);
  await act(page, ({ headline }) => headline.set({ durationMs: 3_000, timeChosen: true }));
  await choose(page, "headline", 0);
  await seek(page, 7_000);
  assert.deepEqual((await shown("headline-here")).title, [7_000, 10_000]);
  assert.deepEqual((await now(page)).title, [0, 3_000]);
  await opened.close();
});

await harness.finish();
