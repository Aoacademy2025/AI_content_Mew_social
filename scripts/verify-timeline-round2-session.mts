/**
 * Round 2 outside the model of the detailed editor (`docs/plans/2026-12-29-timeline-editor.md`, task 13): the clip pages and
 * the old editor open a clip with a split, a delete, a movement, a late headline and a loudness of the voice, show it, keep
 * it when they save and put it into the file; a second window and an AI agent work on the same clip; and a clip without any
 * of it asks the server for nothing new. The model itself is in `verify-timeline-round2-model.mts`.
 *
 * Run: node --conditions=react-server --import tsx scripts/verify-timeline-round2-session.mts
 * An older ffmpeg (the one packed for Windows) has no ffprobe beside it: then no picture can move, and that check says so.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync } from "node:fs";
import type { Page } from "puppeteer";
import { getFfmpegPath } from "../src/lib/ffmpeg-path";
import { shoot } from "./clip-browser-harness.mts";
import type { StudioClip } from "./clip-studio-server.ts";
import { CLIP, openTimelineStudio, type Visit } from "./timeline-studio-harness.mts";

const ffmpeg = getFfmpegPath();
const { studio, harness, check, until, addressOf, ready, visit, saved, elsewhere, act, steps, choose, command } = await openTimelineStudio();

const STILL = "stocks/broll-ai-still.mp4";
execFileSync(ffmpeg, ["-v", "error", "-f", "lavfi", "-i", "testsrc2=s=1080x1920:r=5:d=1", "-pix_fmt", "yuv420p", "-preset", "ultrafast", STILL]);
cpSync(STILL, `public/${STILL}`);
const STILLS = { ...CLIP, windows: CLIP.lines.map(() => ({ src: `/api/${STILL}`, stillImage: true })) };

type Seen = { windows: [number, number, string | null, string | null][]; title: Record<string, unknown>; voice: number | null; words: string };
/** The clip as any page has it, by the names of the session. */
const clipNow = (page: Page) => page.evaluate(() => {
  const session = window.clip;
  const { headline, startMs, durationMs, wholeClip } = session.headline;
  const film = session.player.previewConfig!.bgVideos as { movement?: string }[];
  return JSON.parse(JSON.stringify({
    windows: session.windows.map(({ index, startMs, endMs, picture, window }) => [startMs, endMs, picture?.src ?? null, ((window ?? film[index]) as { movement?: string }).movement ?? null]),
    title: { headline, startMs, durationMs, wholeClip }, voice: (session as unknown as { editor?: { voiceVolume: { value: number } } }).editor?.voiceVolume.value ?? null,
    words: session.captions[0]?.text,
  }));
}) as Promise<Seen>;
const seek = (page: Page, ms: number) => act(page, ({ transport }, to) => transport.seek(to), ms);
const windowOf = async (clip: StudioClip, index: number) => (await clip.draft())?.windowEdits.find((edit) => edit.index === index);
const known = (page: Page) => until(page, () => typeof (window.clip as { voiceAvailable?: boolean | null }).voiceAvailable === "boolean");
const split = async (page: Page, place: number, ms: number) => { await choose(page, "pictures", place); await seek(page, ms); assert.equal(await command(page, "picture-split"), null); };
const remove = async (page: Page, place: number) => { await choose(page, "pictures", place); assert.equal(await command(page, "picture-delete"), null); };
const go = async (opened: Visit, clip: StudioClip, to: "clip-page" | "old-editor") => {
  await opened.page.evaluate((path) => window.__go(path), addressOf(clip).replace("/video-editor?", `/${to}?`));
  if (to === "clip-page") return ready(opened.page);
  await until(opened.page, () => window.old?.editor.videoRef.current != null && window.old.editor.videoRef.current.readyState > 0);
};
const pictures = (clip: StudioClip) => clip.windowsInClip().then((all) => all.map(({ start, end, src, movement }) => [Number(start) * 1_000, Number(end) * 1_000, src, movement ?? null]));

/** Waits for the server, not for the page. */
async function soon(is: () => Promise<boolean>, words: string) {
  for (const end = Date.now() + 10_000; !(await is());) {
    assert.ok(Date.now() < end, words);
    await new Promise((done) => setTimeout(done, 50));
  }
}

/** A clip with one of each, saved by the detailed editor. */
async function changed() {
  const clip = await studio.clip(STILLS);
  const { page, close } = await visit(clip);
  await known(page);
  await split(page, 1, 4_500);
  await choose(page, "pictures", 3);
  assert.ok(await act(page, ({ picture }) => !!picture.movement), "no picture can move here: is ffprobe beside ffmpeg?");
  await act(page, ({ picture }) => picture.movement!.set("in"));
  await remove(page, 4);
  await act(page, ({ headline }) => headline.set({ headline: "แมวครองโลก", enabled: true, durationMs: 4_000, timeChosen: true, startMs: 5_000 }));
  await act(page, ({ music }) => music.voiceVolume!.set(.4));
  await saved(page);
  const now = await clipNow(page);
  await close();
  assert.deepEqual(now.windows.map(([from, to]) => [from, to]), [[0, 3_000], [3_000, 4_500], [4_500, 6_000], [6_000, 12_000], [12_000, 15_000], [15_000, 18_000]]);
  assert.deepEqual([now.windows[3]![3], now.title.startMs, now.voice], ["in", 5_000, .4]);
  return { clip, now };
}
const EDITS = async (clip: StudioClip) => (await clip.draft())!.windowEdits.map(({ index, splitFrom, removed, movement }) => [index, splitFrom ?? null, removed ?? null, movement ?? null]);
const ONE_OF_EACH = [[2, null, null, "in"], [3, null, true, null], [6, 1, null, null]];
const sorted = (rows: unknown[][]) => [...rows].sort((left, right) => Number(left[0]) - Number(right[0]));

check("the clip page opens it, shows it, keeps it when words are saved, and has it in the file", async () => {
  const { clip, now } = await changed();
  assert.deepEqual(sorted(await EDITS(clip)), ONE_OF_EACH);
  const opened = await visit(clip, { open: false });
  const { page } = opened;
  await go(opened, clip, "clip-page");
  assert.deepEqual(await clipNow(page), { ...now, voice: (await clipNow(page)).voice });
  await page.evaluate(() => {
    const { captions, overrides } = window.clip;
    window.clip.setWords({ captions: captions.map((card, at) => (at ? card : { ...card, text: "แมวอ้วน" })), overrides });
  });
  await until(page, () => window.clip.save === "saved" && window.clip.captions[0]!.text === "แมวอ้วน");
  assert.deepEqual(sorted(await EDITS(clip)), ONE_OF_EACH);
  assert.deepEqual(await elsewhere(clip, clipNow), { ...now, words: "แมวอ้วน" });
  await page.evaluate(() => void window.clip.exportNow({ picturesConfirmed: true }));
  await until(page, () => window.clip.latestFile?.state === "ready");
  assert.deepEqual(await pictures(clip), now.windows);
  const burn = clip.burns().at(-1) as { headlineHook: Record<string, unknown>; audioMix: Record<string, unknown> };
  assert.deepEqual([burn.headlineHook.startMs, burn.headlineHook.durationMs, burn.audioMix.voiceVolume], [5_000, 4_000, .4]);
  assert.deepEqual((await clipNow(page)).windows, now.windows, "and the page shows the same after it");
  await opened.close();
});

check("the page a person has of it: a row for every picture as it will be, and a change there keeps the rest", async () => {
  const { clip, now } = await changed();
  const opened = await visit(clip, { open: false });
  const { page } = opened;
  await page.evaluate((to) => window.__go(to), `/clip/${clip.id}/edit`);
  await until(page, () => document.querySelectorAll(".ed-row").length > 0);
  await shoot(page, "round2-clip-page");
  assert.equal(await page.evaluate(() => document.querySelectorAll(".ed-row").length), now.windows.length);
  await page.evaluate(() => document.querySelectorAll<HTMLElement>(".ed-row")[2]!.querySelector<HTMLElement>("button")!.click());
  const field = await page.waitForSelector(".ed-row.on textarea");
  await field!.click({ count: 3 });
  await page.keyboard.type("แถวที่สาม");
  await soon(async () => JSON.stringify((await clip.draft())!.captions).includes("แถวที่สาม"), "the words are saved");
  assert.deepEqual(sorted(await EDITS(clip)), ONE_OF_EACH);
  assert.deepEqual((await elsewhere(clip, clipNow)).windows, now.windows);
  await opened.close();
});

check("the old editor opens it, shows its pictures, and does not lose it when it saves words", async () => {
  const { clip, now } = await changed();
  const opened = await visit(clip, { open: false });
  const { page } = opened;
  await go(opened, clip, "old-editor");
  const old = () => page.evaluate(() => {
    const { editor } = window.old;
    return { title: editor.headlineHook.startMs, voice: editor.voiceVolume.value, waits: editor.pendingBrollEditCount };
  });
  // What waits is read from the server after the page stands.
  await until(page, () => window.old.editor.pendingBrollEditCount > 0);
  assert.deepEqual(await old(), { title: 5_000, voice: .4, waits: 3 });
  await page.evaluate(() => window.old.editor.handleCaptionsChange(window.old.editor.captions.with(0, { ...window.old.editor.captions[0]!, text: "แมวของฉัน" })));
  await until(page, () => window.old.saving === "saved");
  assert.deepEqual(sorted(await EDITS(clip)), ONE_OF_EACH);
  assert.deepEqual(await elsewhere(clip, clipNow), { ...now, words: "แมวของฉัน" });
  await page.evaluate(() => window.old.editor.setBrollWindowStyle(2, { fit: "contain" }));
  await soon(async () => !JSON.stringify(await EDITS(clip)).includes('"in"'), "a whole picture is saved without its movement");
  assert.equal((await clip.draft())!.windowEdits.find(({ index }) => index === 2)!.fit, "contain", "the server refuses the two together");
  await opened.close();
});

check("the receipt of a file sees a movement, also after a reload", async () => {
  const clip = await studio.clip(STILLS);
  const { page, again, close } = await visit(clip);
  const step = (name: string) => until(page, (wanted) => window.model.exporting.state.step === wanted, name);
  const move = async (to: "in" | "up") => {
    await choose(page, "pictures", 1);
    await until(page, () => window.model.picture.movement !== null);
    await act(page, ({ picture }, way) => picture.movement!.set(way), to);
  };
  await move("in");
  await saved(page);
  await act(page, (model) => model.exporting.start.run());
  await step("ready");
  await saved(page);
  await again();
  await step("ready");
  await move("up");
  await step("ask");
  await saved(page);
  await again();
  await until(page, () => window.clip.latestFile?.state === "ready");
  await new Promise((resolve) => setTimeout(resolve, 500));
  assert.equal(await act(page, (model) => model.exporting.state.step), "ask");
  assert.equal((await clip.jobs("export")).length, 1);
  await close();
});

check("a card drawn over the clip goes with its picture while the picture still waits", async () => {
  const card = { src: "motion://bento.feature-matrix", motionTemplate: { templateId: "bento.feature-matrix", themeId: "bento-grid-tech", props: { copySource: "script", items: ["ซื้อ 2 แถม 1"] } } };
  const clip = await studio.clip({ ...CLIP, windows: CLIP.lines.map((_, at) => (at === 3 ? card : {})) });
  const { page, close } = await visit(clip);
  const cards = () => act(page, () => (window.clip.player.motionCards ?? []).map(({ startMs, endMs }) => [startMs, endMs]));
  assert.deepEqual(await cards(), [[9_000, 12_000]]);
  await remove(page, 4);
  assert.deepEqual(await cards(), [[9_000, 15_000]]);
  await remove(page, 3);
  assert.deepEqual(await cards(), []);
  await steps(page, "undo");
  assert.deepEqual(await cards(), [[9_000, 12_000]]);
  await saved(page);
  await close();
});

check("two windows: what one splits and the other moves are both there, in both and on the server", async () => {
  const clip = await studio.clip(STILLS);
  const [one, two] = [await visit(clip, { netErrors: true }), await visit(clip, { netErrors: true })];
  await known(one.page);
  await known(two.page);
  await split(one.page, 1, 4_500);
  await saved(one.page);
  await choose(two.page, "pictures", 3);
  await act(two.page, ({ picture }) => picture.movement!.set("left"));
  await saved(two.page);
  assert.deepEqual(sorted(await EDITS(clip)), [[3, null, null, "left"], [6, 1, null, null]]);
  const both = await clipNow(two.page);
  assert.equal(both.windows.length, 7);
  assert.equal(both.windows.find(([from]) => from === 9_000)![3], "left");
  assert.deepEqual(await elsewhere(clip, clipNow), both);
  // The first window hears of it with its next save, and goes on from there.
  await act(one.page, ({ picture }) => picture.setTransition(5, "cut"));
  await saved(one.page);
  assert.deepEqual((await clipNow(one.page)).windows, both.windows);
  await one.close();
  await two.close();
});

check("two windows change the same picture: the other's stays, mine is offered, and taken it fits the clip", async () => {
  const clip = await studio.clip(CLIP);
  const [one, two] = [await visit(clip, { netErrors: true }), await visit(clip, { netErrors: true })];
  const { page } = two;
  await split(one.page, 1, 4_500);
  await remove(one.page, 4);
  await saved(one.page);
  const theirs = (await clipNow(one.page)).windows;
  await split(page, 1, 4_000);
  await until(page, () => window.model.notices.some(({ id }) => id === "newer-subtitles"));
  assert.deepEqual((await clipNow(page)).windows, theirs, "the page shows what the server has");
  assert.deepEqual((await elsewhere(clip, clipNow)).windows, theirs);
  await act(page, ({ notices }) => notices.find(({ id }) => id === "newer-subtitles")!.buttons.find(({ name }) => name === "กู้คืน")!.run());
  await saved(page);
  const mine = (await clipNow(page)).windows;
  assert.deepEqual(mine.slice(0, 3).map(([from, to]) => [from, to]), [[0, 3_000], [3_000, 4_000], [4_000, 6_000]]);
  assert.equal(mine.length, 6, "and the delete of the other window stays");
  assert.deepEqual((await elsewhere(clip, clipNow)).windows, mine);
  await one.close();
  await two.close();
});

check("two windows: a kept choice for a half goes back to that half alone, waits while it is gone, and is there when it is", async () => {
  const clip = await studio.clip(CLIP);
  const one = await visit(clip, { netErrors: true });
  await split(one.page, 1, 4_500);
  await saved(one.page);
  const two = await visit(clip, { netErrors: true });
  const { page } = two;
  const put = (at: Page, places: number[], src: string) => act(at, ({ picture }, [list, file]) => {
    for (const index of list) picture.choose(index, { kind: "stock", src: file, keyword: "ข่าว", clipDuration: 7 });
  }, [places, src] as const);
  // Another half gets the number of the first one, and a picture.
  await steps(one.page, "undo");
  await saved(one.page);
  await split(one.page, 3, 10_500);
  await put(one.page, [0, 6], clip.stock("news"));
  await saved(one.page);
  const theirs = (await clipNow(one.page)).windows;

  const mine = clip.stock("coffee-comic");
  await put(page, [0, 6], mine);
  const banner = (at: Page) => act(at, ({ notices }) => {
    const one = notices.find(({ id }) => id === "newer-subtitles");
    return one ? { words: one.words, buttons: one.buttons.map(({ name }) => name) } : null;
  });
  const press = (at: Page, name: string) => act(at, ({ notices }, wanted) => notices.find(({ id }) => id === "newer-subtitles")!.buttons.find(({ name }) => name === wanted)!.run(), name);
  await until(page, () => window.model.notices.some(({ id }) => id === "newer-subtitles"));
  assert.deepEqual((await clipNow(page)).windows, theirs, "the page shows what the server has");
  assert.deepEqual(await banner(page), { words: "มีการแก้ค้างไว้ในเครื่องนี้ ภาพบางช่วงใส่กลับไม่ได้แล้ว", buttons: ["กู้คืน", "ไม่ใช้"] });
  await press(page, "กู้คืน");
  const some = theirs.map((row, at) => (at ? row : [row[0], row[1], mine, row[3]]));
  await until(page, (src) => window.model.picture.windows[0].picture?.src === src, mine);
  const rest = { words: "ภาพที่แก้ค้างไว้ใส่กลับไม่ได้ ช่วงเดิมไม่อยู่แล้ว", buttons: ["ไม่ใช้"] };
  assert.deepEqual(await banner(page), rest, "what has no place is still there, and is said");
  assert.deepEqual((await clipNow(page)).windows, some, "the other half with that number keeps its picture");
  await soon(async () => (await windowOf(clip, 0))?.src === mine, "what was put back is saved");
  assert.deepEqual((await elsewhere(clip, clipNow)).windows, some);

  // The first half is there again.
  await act(one.page, ({ picture }) => picture.setTransition(5, "cut"));
  await until(one.page, (src) => window.model.picture.windows[0].picture?.src === src, mine);
  await choose(one.page, "pictures", 4);
  assert.equal(await command(one.page, "picture-delete"), null);
  await split(one.page, 1, 4_500);
  await saved(one.page);
  const again = await visit(clip, { netErrors: true, beside: page });
  await until(again.page, () => window.model.notices.some(({ id }) => id === "newer-subtitles"));
  assert.deepEqual(await banner(again.page), { words: "มีการแก้ค้างไว้ในเครื่องนี้", buttons: ["กู้คืน", "ไม่ใช้"] });
  await press(again.page, "กู้คืน");
  await saved(again.page);
  assert.equal(await banner(again.page), null);
  assert.equal((await clipNow(again.page)).windows.find(([from]) => from === 4_500)![2], mine);
  await again.close();
  await one.close();
  await two.close();
});

check("an agent splits a picture while the page is open: it comes, what was chosen here stays, and undo never joins it again", async () => {
  const clip = await studio.clip(CLIP);
  const { page, close } = await visit(clip, { netErrors: true });
  const src = clip.stock("news");
  await act(page, ({ picture }, file) => picture.choose(4, { kind: "stock", src: file, keyword: "ข่าว", clipDuration: 7 }), src);
  await saved(page);
  await clip.agent((draft) => { draft.windowEdits = [...draft.windowEdits, { index: 6, src: null, replacementKind: "style", splitFrom: 1, start: 4.5 } as never]; });
  await act(page, ({ picture }) => picture.setTransition(3, "cut"));
  await saved(page);
  const now = await clipNow(page);
  assert.deepEqual([now.windows.length, now.windows[5]![2]], [7, src]);
  assert.deepEqual(await elsewhere(clip, clipNow), now);
  await steps(page, "undo");
  await saved(page);
  assert.deepEqual(await clipNow(page), now, "no step from before with a picture goes back: the windows would not fit");
  assert.deepEqual((await elsewhere(clip, clipNow)).windows, (await clipNow(page)).windows);
  await close();
});

check("a clip without any of it: the clip page and the old editor ask nothing new, the detailed editor one thing", async () => {
  const clip = await studio.clip(CLIP);
  const asks = async (to: "clip-page" | "old-editor" | null) => {
    const opened = await visit(clip, { open: !to });
    if (to) await go(opened, clip, to);
    else await known(opened.page);
    const asked = opened.requests.filter(({ path }) => path.endsWith("/pending-edit")).map(({ method, query }) => `${method} ${query}`);
    await opened.close();
    return asked;
  };
  assert.deepEqual([await asks("clip-page"), await asks("old-editor")].flat().filter((one) => one.includes("movement")), []);
  assert.equal((await asks(null)).filter((one) => one.includes("movement")).length, 1);
  // Changed and saved: nothing of round 2 is in the draft.
  const { page, close } = await visit(clip);
  await act(page, (model) => model.words.setText(0, "แมว"));
  await act(page, ({ picture }, src) => picture.choose(1, { kind: "stock", src, keyword: "ข่าว", clipDuration: 7 }), clip.stock("news"));
  await act(page, ({ headline }) => headline.set({ headline: "แมว", enabled: true }));
  await saved(page);
  const text = `${JSON.stringify(await clip.draft())} ${(await clip.row()).draftJson}`;
  assert.doesNotMatch(text, /splitFrom|removed|movement|startMs":[1-9]\d*,"wholeClip|wholeClip|voiceVolume/);
  await act(page, (model) => model.exporting.start.run());
  await until(page, () => window.model.exporting.state.step === "ready");
  assert.doesNotMatch(JSON.stringify([await clip.windowsInClip(), clip.burns(), ...(await clip.jobs("export")).map(({ inputJson }) => inputJson)]), /splitFrom|removed|"movement|wholeClip|voiceVolume/);
  await close();
});

check("the first half is changed before the split is saved: the second keeps what it had, in one save, elsewhere and in the file", async () => {
  const clip = await studio.clip(STILLS);
  const [had, other] = [clip.stock("news"), clip.stock("coffee-comic")];
  const opened = await visit(clip);
  const { page } = opened;
  await known(page);
  await act(page, ({ picture }, src) => { for (const at of [5, 4]) picture.choose(at, { kind: "stock", src, keyword: "ข่าว", clipDuration: 7 }); }, had);
  await saved(page);
  const puts = () => opened.requests.filter(({ method, path }) => method === "PUT" && path.endsWith("/subtitle-draft"));
  const before = puts().length;
  // Undone, then split. The others: split, then the first half gets something else. All in one go.
  await act(page, async (_, src) => {
    const drawn = () => new Promise((done) => requestAnimationFrame(() => setTimeout(done, 20)));
    const choose = async (index: number) => {
      const card = window.model.rows.pictures.cards[window.model.picture.windows.findIndex((one) => one.index === index)]!;
      window.model.select({ row: "pictures", id: card.id });
      await drawn();
    };
    window.model.history.undo.run();
    await drawn();
    for (const index of [0, 1, 2, 3, 4, 5]) {
      await choose(index);
      window.model.transport.seek(index * 3_000 + 1_500);
      await drawn();
      window.model.chosen!.commands.find(({ id }) => id === "picture-split")!.run();
      await drawn();
    }
    for (const index of [0, 5]) window.model.picture.choose(index, { kind: "stock", src, keyword: "แมว", clipDuration: 7 });
    window.model.picture.change([{ windowIndex: 1, change: { enabled: false } }]);
    window.model.picture.setTransition(3, "cut");
    await choose(2);
    window.model.picture.movement!.set("in");
    await drawn();
  }, other);
  const now = await clipNow(page);
  await saved(page);
  assert.equal(puts().length, before + 1, "all of it went in one save");
  const still = `/api/${STILL}`;
  const want = [[other, null], [still, null], [still, null], [still, null], [still, "in"], [still, null], [still, null], [still, null], [still, null], [still, null], [other, null], [had, null]];
  assert.deepEqual(now.windows.map(([, , ...what]) => what), want);
  for (const [index, given] of [[6, {}], [7, {}], [8, {}], [9, {}], [10, {}], [11, { src: had }]] as const) {
    const { src, enabled, movement, transition, splitFrom } = (await windowOf(clip, index))!;
    assert.deepEqual([src, enabled, movement, transition, splitFrom], ["src" in given ? given.src : null, undefined, undefined, undefined, index - 6]);
  }
  assert.deepEqual((await elsewhere(clip, clipNow)).windows, now.windows);
  await act(page, (model) => model.exporting.start.run());
  await until(page, () => window.model.exporting.state.step === "ready");
  const film = await clip.windowsInClip();
  assert.deepEqual(film.map(({ src, movement }) => [src, movement ?? null]), want);
  assert.deepEqual(film.map(({ brollEnabled }) => brollEnabled !== false), film.map((_, at) => at !== 2));
  assert.deepEqual(film.map(({ transition }) => transition === "cut"), film.map((_, at) => at === 6));
  await opened.close();
});

// One picture of the clip for every field a half has. `first`: what waits at the picture before the split. `then`: what the
// first half gets after it, before the save.
const scene = (templateId: string) => ({ src: `motion://${templateId}`, kind: "motion", motionTemplate: { templateId, themeId: "doodle-explainer" }, clipDuration: 3, stillImage: false });
const FIELDS = [
  { field: "movement", first: "in", then: "out" },
  { field: "picture", first: "news", then: "coffee-comic" },
  { field: "fit", first: "contain", then: "cover" },
  { field: "enabled", first: false, then: true },
  { field: "transition", first: "cut", then: "dissolve" },
  { field: "scene", first: "doodle.hook-character", then: "doodle.step-checklist" },
] as const;
type Field = (typeof FIELDS)[number]["field"];

for (const waits of [false, true]) check(`every field of a half: the first half's change is not the second's, when ${waits ? "something of it waited already" : "nothing was changed before"}`, async () => {
  const clip = await studio.clip(STILLS);
  const [news, coffee] = [clip.stock("news"), clip.stock("coffee-comic")];
  const files: Record<string, string> = { news, "coffee-comic": coffee };
  const opened = await visit(clip);
  const { page } = opened;
  await known(page);
  /** One value of each field, on the pictures 0 to 5, by the same calls the panel makes. */
  const give = (values: { field: Field; value: unknown }[]) => act(page, async (_, all) => {
    for (const [index, { field, value }] of all.entries()) {
      const { picture, rows } = window.model;
      window.model.select({ row: "pictures", id: rows.pictures.cards[picture.windows.findIndex((one) => one.index === index)]!.id });
      await new Promise((done) => requestAnimationFrame(() => setTimeout(done, 20)));
      const { movement, setTransition, choose: put, change } = window.model.picture;
      if (field === "movement") movement!.set(value as "in");
      else if (field === "transition") setTransition(index, value as "cut");
      else if (field === "picture") put(index, { kind: "stock", src: value as string, keyword: "แมว", clipDuration: 7 });
      else if (!change([{ windowIndex: index, change: (field === "scene" ? value : { [field]: value }) as never }])) throw new Error(`not now: ${field}`);
      await new Promise((done) => requestAnimationFrame(() => setTimeout(done, 20)));
    }
  }, values);
  const valueOf = (field: Field, value: unknown) => (field === "scene" ? scene(value as string) : field === "picture" ? files[value as string] : value);
  /** What a window has of its field: in the page, and in the file. */
  type Film = { src?: string; movement?: string; fit?: string; brollEnabled?: boolean; transition?: string };
  const of = (field: Field, film: Film) => ({
    movement: film.movement ?? null, picture: film.src, fit: film.fit ?? "cover", enabled: film.brollEnabled !== false,
    transition: film.transition ?? null, scene: film.src,
  })[field];
  const shown = async (where: Page) => {
    const film = await where.evaluate(() => {
      const all = window.clip.player.previewConfig!.bgVideos as object[];
      return JSON.parse(JSON.stringify(window.clip.windows.map(({ index, window: own }) => own ?? all[index]))) as Film[];
    });
    return film.map((one, at) => of(FIELDS[at >> 1]!.field, one));
  };
  const untouched = { movement: null, picture: `/api/${STILL}`, fit: "cover", enabled: true, transition: null, scene: `/api/${STILL}` };
  const asFilm = (field: Field, value: unknown) => (field === "picture" ? files[value as string] : field === "scene" ? `motion://${value}` : value);
  if (waits) {
    await give(FIELDS.map(({ field, first }) => ({ field, value: valueOf(field, first) })));
    await saved(page);
  }
  const puts = () => opened.requests.filter(({ method, path }) => method === "PUT" && path.endsWith("/subtitle-draft")).length;
  const before = puts();
  await act(page, async () => {
    for (const index of [0, 1, 2, 3, 4, 5]) {
      const { rows, picture } = window.model;
      window.model.select({ row: "pictures", id: rows.pictures.cards[picture.windows.findIndex((one) => one.index === index)]!.id });
      await new Promise((done) => requestAnimationFrame(() => setTimeout(done, 20)));
      window.model.transport.seek(index * 3_000 + 1_500);
      await new Promise((done) => requestAnimationFrame(() => setTimeout(done, 20)));
      window.model.chosen!.commands.find(({ id }) => id === "picture-split")!.run();
      await new Promise((done) => requestAnimationFrame(() => setTimeout(done, 20)));
    }
  });
  await give(FIELDS.map(({ field, first, then }) => ({ field, value: valueOf(field, waits ? then : first) })));
  const want = FIELDS.flatMap(({ field, first, then }) => [asFilm(field, waits ? then : first), waits ? asFilm(field, first) : untouched[field]]);
  assert.deepEqual(await shown(page), want, "in the page");
  await saved(page);
  assert.equal(puts(), before + 1, "all of it went in one save");
  assert.deepEqual(await shown(page), want, "in the page after the save");
  for (const [at, { field, first }] of FIELDS.entries()) {
    const held = (await windowOf(clip, 6 + at))! as unknown as Film & { splitFrom: number; enabled?: boolean };
    assert.equal(held.splitFrom, at);
    const value = of(field, { ...held, brollEnabled: held.enabled });
    assert.deepEqual(value ?? null, waits ? asFilm(field, first) : field === "picture" || field === "scene" ? null : untouched[field], `${field}: what the server holds for the second half`);
  }
  assert.deepEqual(await elsewhere(clip, shown), want, "in another window");
  await opened.again();
  assert.deepEqual(await shown(page), want, "after a reload");
  await act(page, (model) => model.exporting.start.run());
  await until(page, () => window.model.exporting.state.step === "ready");
  assert.deepEqual((await clip.windowsInClip() as Film[]).map((one, at) => of(FIELDS[at >> 1]!.field, one)), want, "in the file");
  await opened.close();
});

check("a split and a delete are there after a reload, also when the server had not answered before it", async () => {
  const clip = await studio.clip(CLIP);
  let silent = false;
  let held = 0;
  const opened = await visit(clip, { netErrors: true, answer: (request) => {
    if (!silent || request.method !== "PUT" || !request.path.endsWith("/subtitle-draft")) return clip.answer(request);
    held += 1;
    return new Promise<never>(() => {});
  } });
  const { page } = opened;
  await split(page, 2, 7_500);
  await remove(page, 5);
  const now = await clipNow(page);
  await saved(page);
  await opened.again();
  assert.deepEqual(await clipNow(page), now);

  silent = true;
  await split(page, 0, 1_500);
  const more = await clipNow(page);
  for (const end = Date.now() + 10_000; !held; await new Promise((done) => setTimeout(done, 50))) assert.ok(Date.now() < end, "nothing was sent");
  const leave = (dialog: { accept: () => Promise<void> }) => { dialog.accept().catch(() => {}); };
  page.on("dialog", leave);
  await page.reload();
  page.off("dialog", leave);
  silent = false;
  await ready(page);
  await until(page, () => window.model.notices.some(({ id }) => id === "newer-subtitles"));
  assert.deepEqual((await clipNow(page)).windows, now.windows, "the server never had it");
  await act(page, ({ notices }) => notices.find(({ id }) => id === "newer-subtitles")!.buttons.find(({ name }) => name === "กู้คืน")!.run());
  await saved(page);
  assert.deepEqual(await clipNow(page), more);
  assert.deepEqual((await elsewhere(clip, clipNow)).windows, more.windows);
  await opened.close();
});

await harness.finish();
