/**
 * The model of the detailed editor on the real page (`docs/plans/2026-12-29-timeline-editor.md`, task 3): one history for
 * every kind of change, the commands with their reasons, what a command would do, pictures, music, looks and time.
 * What comes from elsewhere (another window, an AI agent, a server that fails) is in `verify-timeline-session.mts`.
 *
 * Run: node --conditions=react-server --import tsx scripts/verify-timeline-model.mts
 */
import assert from "node:assert/strict";
import type { Page } from "puppeteer";
import type { StudioClip } from "./clip-studio-server.ts";
import { CLIP, openTimelineStudio } from "./timeline-studio-harness.mts";
import type { Answerer } from "./clip-browser-harness.mts";

const { studio, harness, check, visit, saved, seen, elsewhere, act, undo, redo, steps, texts, said, ids, choose, command, writes } = await openTimelineStudio();

// ── Opening ────────────────────────────────────────────────────────────────

check("a clip opens with its rows, nothing is written and nothing can be undone; while only the time runs the model stays", async () => {
  const clip = await studio.clip(CLIP);
  const opened = await visit(clip);
  const { page } = opened;
  const now = await seen(page);
  assert.equal(now.captions.length, 12);
  assert.deepEqual(now.rows.pictures, { cards: 6, on: null });
  assert.equal(now.rows.presenter, null, "a clip without a presenter has no such row");
  assert.equal(await act(page, ({ history }) => history.undo.reason), "ยังไม่มีอะไรให้ย้อน");
  assert.equal(await act(page, ({ history }) => history.redo.reason), "ไม่มีอะไรให้ทำซ้ำ");
  assert.deepEqual(writes(opened), []);
  await act(page, ({ transport }) => { transport.seek(3_100); });
  await page.evaluate(() => { window.models.clear(); window.models.add(window.model); });
  // Inside one card, away from its edges: nothing the page shows is another thing there.
  for (const ms of [3_300, 3_500, 3_700]) await act(page, ({ transport }, to) => { transport.seek(to); }, ms);
  const differs = await page.evaluate(() => {
    const [first, ...rest] = [...window.models] as unknown as Record<string, unknown>[];
    const walk = (one: unknown, other: unknown, at: string, deep: number): string[] => Object.is(one, other) ? []
      : deep && one && other && typeof one === "object" && typeof other === "object" ? [at, ...Object.keys({ ...one, ...other }).flatMap((key) => walk((one as Record<string, unknown>)[key], (other as Record<string, unknown>)[key], `${at}.${key}`, deep - 1))]
      : [`${at}: ${String(one)} | ${String(other)}`.slice(0, 200)];
    return rest.flatMap((next) => walk(first, next, "model", 4));
  });
  assert.deepEqual(differs, [], "the time alone makes no new model");
  assert.equal(await page.evaluate(() => window.model.transport.clock.now()), 3_700);
  await opened.close();
});

check("typing in one card is one step; it is saved, there in a second browser, and undone", async () => {
  const clip = await studio.clip(CLIP);
  const opened = await visit(clip);
  const { page } = opened;
  const before = await texts(page);
  const names = await ids(page);
  for (const words of ["แ", "แม", "แมวอ้วน"]) await act(page, (model, text) => { model.words.setText(0, text); }, words);
  await act(page, (model) => { model.words.setText(1, "กินแล้วนอน"); });
  await saved(page);
  const after = ["แมวอ้วน", "กินแล้วนอน", ...before.slice(2)];
  assert.deepEqual(await texts(page), after);
  assert.deepEqual(await elsewhere(clip, texts), after);
  assert.deepEqual(await ids(page), names, "a save changes no id");
  await undo(page);
  assert.deepEqual(await texts(page), ["แมวอ้วน", ...before.slice(1)]);
  await undo(page);
  assert.deepEqual(await texts(page), before);
  assert.equal(await steps(page, "undo"), 0);
  assert.equal(await steps(page, "redo"), 2);
  assert.deepEqual(await texts(page), after);
  assert.deepEqual(await ids(page), names, "undo and redo change no id");
  await saved(page);
  await opened.again();
  assert.deepEqual(await texts(page), after);
  await opened.close();
});

// ── One history ────────────────────────────────────────────────────────────

const SONGS = { tracks: [{ filename: "calm.mp3", title: "เบาๆ", mood: "calm" }, { filename: "drums.mp3", title: "กลองรัว", mood: "tense" }], userTracks: [{ filename: "mine.mp3", title: "ของฉัน", mood: null }] };
/** The library of the studio with songs that have a mood. */
const withSongs = (clip: StudioClip): Answerer => async (request) => (request.path === "/api/music" ? { status: 200, body: SONGS } : clip.answer(request));

const EVERY_KIND: [string, (page: Page, clip: StudioClip) => Promise<unknown>][] = [
  ["words of a card", (page) => act(page, (model) => model.words.setText(0, "แมวอ้วน"))],
  ["time of a card and its neighbour", (page) => act(page, ({ drag }) => {
    drag.start();
    for (const at of [1_600, 1_700, 1_900]) drag.change({ row: "captions", cards: [{ index: 0, startMs: 0, endMs: at }, { index: 1, startMs: at, endMs: 3_000 }] });
    drag.commit();
  })],
  ["a card cut in two", async (page) => {
    await choose(page, "captions", 0);
    await act(page, ({ transport }) => transport.seek(1_000));
    assert.equal(await command(page, "caption-split"), null);
  }],
  ["cards joined", async (page) => { await choose(page, "captions", 4); assert.equal(await command(page, "caption-merge"), null); }],
  ["a card deleted", async (page) => { await choose(page, "captions", 6); assert.equal(await command(page, "caption-delete"), null); }],
  ["a picture", (page, clip) => act(page, ({ picture }, src) => picture.choose(1, { kind: "stock", src, keyword: "กาแฟ", clipDuration: 7 }), clip.stock("coffee-comic"))],
  ["the joint of two pictures", (page) => act(page, ({ drag }) => {
    drag.start();
    drag.change({ row: "pictures", leftIndex: 2, timeMs: 9_500 });
    drag.change({ row: "pictures", leftIndex: 2, timeMs: 10_000 });
    drag.commit();
  })],
  ["how one picture ends", (page) => act(page, ({ picture }) => picture.setTransition(3, "cut"))],
  ["how all pictures end", (page) => act(page, ({ picture }) => picture.transitionDefault.set("cut"))],
  ["the look of the subtitles", (page) => act(page, ({ subtitle }) => subtitle.set({ fontSize: 77 }))],
  ["the colour of one card", async (page) => {
    await choose(page, "captions", 1);
    await act(page, ({ subtitle }) => subtitle.scope.set("one"));
    await act(page, ({ subtitle }) => subtitle.setColor("textColor", "#ff0000"));
    await act(page, ({ subtitle }) => subtitle.scope.set("all"));
  }],
  ["the headline", (page) => act(page, ({ headline }) => headline.set({ headline: "แมวครองโลก", enabled: true }))],
  ["the end of the headline", (page) => act(page, ({ drag }) => { drag.start(); drag.change({ row: "headline", endMs: 5_000 }); drag.commit(); })],
  ["the song", (page) => act(page, ({ music }) => music.set({ track: "/music/calm.mp3" }))],
  ["its loudness", (page) => act(page, ({ music }) => music.set({ volume: .5 }))],
  ["the subtitles off", (page) => act(page, ({ rows }) => rows.captions.shown!.set(false))],
  ["the last picture stays", (page) => act(page, ({ picture }) => picture.setTailHoldMs(1_500))],
  ["a style with its song", (page) => act(page, ({ style }) => style.use.run("news-fast", { music: true }))],
  ["a rhythm for all cards", (page) => act(page, ({ subtitle }) => subtitle.setCardLen("1"))],
];
check("one history holds every kind of change: each is one step, all the way back is the beginning, all the way forward the end", async () => {
  const clip = await studio.clip(CLIP);
  const opened = await visit(clip, { answer: withSongs(clip) });
  const { page } = opened;
  const story = [await seen(page)];
  for (const [name, change] of EVERY_KIND) {
    await change(page, clip);
    const now = await seen(page);
    assert.notDeepEqual(now, story.at(-1), `${name}: the clip shows it`);
    story.push(now);
  }
  const end = story.at(-1)!;
  assert.deepEqual([end.music.track, end.ends !== story[0]!.ends, end.cardLen], ["/music/drums.mp3", true, "1"]);
  await saved(page);
  for (let step = EVERY_KIND.length; step; step -= 1) {
    await undo(page);
    assert.deepEqual(await seen(page), story[step - 1], `back before "${EVERY_KIND[step - 1]![0]}"`);
  }
  assert.equal(await act(page, ({ history }) => history.undo.available), false);
  await saved(page);
  assert.deepEqual(await elsewhere(clip, seen), story[0], "what was undone is undone on the server too");
  for (let step = 1; step <= EVERY_KIND.length; step += 1) {
    await redo(page);
    assert.deepEqual(await seen(page), story[step], `forward to "${EVERY_KIND[step - 1]![0]}"`);
  }
  assert.equal(await act(page, ({ history }) => history.redo.available), false);
  await saved(page);
  assert.deepEqual(await elsewhere(clip, seen), end);
  await opened.close();
});

check("typing: another card or tool ends the step, a new edit empties what could be redone, and back to the same words is no step", async () => {
  const clip = await studio.clip(CLIP);
  const { page, close } = await visit(clip);
  const type = (text: string) => act(page, (model, words) => model.words.setText(0, words), text);
  const [first] = await texts(page);
  await type("หนึ่ง");
  await act(page, ({ panel }) => panel.open("music"));
  await type("หนึ่งสอง");
  await undo(page);
  assert.equal((await texts(page))[0], "หนึ่ง");
  assert.equal(await act(page, ({ history }) => history.redo.available), true);
  await act(page, ({ headline }) => headline.set({ headline: "ใหม่", enabled: true }));
  await act(page, ({ headline }) => headline.set({ headline: "ใหม่กว่า" }));
  assert.equal(await act(page, ({ history }) => history.redo.available), false);
  await undo(page);
  assert.notEqual(await act(page, ({ headline }) => headline.value.headline), "ใหม่", "words of the headline are one step while they are typed");
  await undo(page);
  assert.equal((await texts(page))[0], first);
  await type("x");
  await type(first!);
  assert.equal(await act(page, ({ history }) => history.undo.available), false);
  await close();
});

// ── Dragging ───────────────────────────────────────────────────────────────

check("a drag is one step however far it goes; let go it is gone, and nothing is left of it", async () => {
  const clip = await studio.clip(CLIP);
  const { page, close } = await visit(clip);
  const before = await seen(page);
  const names = [await ids(page), await ids(page, "pictures")];
  const landed = await act(page, ({ drag }) => {
    drag.start();
    const places = [2_000, 4_500, 5_000].map((timeMs) => drag.change({ row: "pictures", leftIndex: 0, timeMs }));
    drag.commit();
    return places;
  });
  assert.deepEqual([landed[0], landed[1]], [2_000, 4_500]);
  const { windows } = await seen(page);
  assert.deepEqual([windows[0]!.endMs, windows[1]!.startMs], [landed[2], landed[2]]);
  await act(page, ({ drag }) => { drag.start(); drag.change({ row: "captions", cards: [{ index: 3, startMs: 4_700, endMs: 6_000 }] }); drag.cancel(); });
  assert.deepEqual((await seen(page)).captions, before.captions);
  await act(page, ({ drag }) => { drag.start(); drag.commit(); });
  assert.deepEqual([await ids(page), await ids(page, "pictures")], names, "a change of times changes no id");
  await undo(page);
  assert.deepEqual(await seen(page), before);
  assert.equal(await act(page, ({ history }) => history.undo.available), false, "neither the drag let go nor the empty one is a step");
  assert.equal(await steps(page, "redo"), 1);
  await saved(page);
  assert.deepEqual([await ids(page), await ids(page, "pictures")], names);
  await close();
});

check("an undo in the middle of a drag: the drag goes, the undo stays", async () => {
  const clip = await studio.clip(CLIP);
  const { page, close } = await visit(clip);
  const before = await seen(page);
  await act(page, (model) => model.words.setText(0, "แมวอ้วน"));
  await act(page, ({ headline }) => headline.set({ sizePercent: 120 } as never));
  await undo(page);
  // The hand holds the edge of a card, and Ctrl+Z is pressed.
  await act(page, ({ drag }) => { drag.start(); drag.change({ row: "captions", cards: [{ index: 3, startMs: 4_800, endMs: 6_000 }] }); });
  await undo(page);
  await act(page, ({ drag }) => drag.cancel());
  assert.deepEqual((await seen(page)).captions, before.captions, "the words are back, and the edge too");
  await redo(page);
  assert.deepEqual([(await seen(page)).captions[0]!.text, (await seen(page)).captions[3]!.startMs], ["แมวอ้วน", before.captions[3]!.startMs]);
  await close();
});

check("a place that is not there does nothing: no fault, no step, nothing changed", async () => {
  const clip = await studio.clip(CLIP);
  const { page, close } = await visit(clip);
  const before = await seen(page);
  const answers = await act(page, (model, src) => {
    model.words.setText(99, "x");
    model.words.setText(-1, "x");
    model.select({ row: "captions", id: "not-there" });
    model.picture.setTransition(99, "cut");
    model.drag.start();
    const moved = [
      model.drag.change({ row: "captions", cards: [{ index: 99, startMs: 0, endMs: 1_000 }] }),
      model.drag.change({ row: "pictures", leftIndex: 99, timeMs: 5_000 }),
      model.drag.change({ row: "pictures", leftIndex: 5, timeMs: 5_000 }),
    ];
    model.drag.commit();
    return [
      ...moved, model.picture.choose(99, { kind: "stock", src, keyword: "", clipDuration: 7 }), model.picture.reuse.use(99, src),
      model.picture.change([{ windowIndex: 99, change: { enabled: false } }]), model.picture.change([]),
    ];
  }, clip.stock("news"));
  assert.deepEqual(answers, [null, null, null, false, false, false, false]);
  assert.deepEqual(await seen(page), before);
  assert.deepEqual(await act(page, ({ history, selection }) => [history.undo.available, selection]), [false, null]);

  // A card that is not there cannot be chosen: the one that is stays so, and so does the step of who types in it.
  await choose(page, "captions", 1);
  const chosen = await act(page, ({ selection, panel }) => ({ selection, tab: panel.tab }));
  await act(page, (model) => model.select({ row: "captions", id: "not-there" }));
  assert.deepEqual(await act(page, ({ selection, panel }) => ({ selection, tab: panel.tab })), chosen);
  // Another tool takes the choice along, on a computer: there is no song here, so nothing is chosen.
  await act(page, (model) => { model.panel.open("music"); model.words.setText(1, "หมา"); });
  await act(page, (model) => model.select({ row: "captions", id: "not-there" }));
  await act(page, (model) => model.words.setText(1, "หมานอน"));
  assert.deepEqual(await act(page, ({ selection, panel }) => ({ selection, tab: panel.tab })), { selection: null, tab: "music" });
  assert.equal(await steps(page, "undo"), 1);
  await act(page, (model) => model.select(null));
  assert.equal(await act(page, ({ selection }) => selection), null, "nothing can be chosen, on purpose");
  await close();
});

// ── Commands ───────────────────────────────────────────────────────────────

const reasons = (page: Page) => act(page, ({ chosen }) => Object.fromEntries(chosen!.commands.map(({ id, reason }) => [id, reason])));
check("the commands of a card: what they do, and why they cannot be pressed", async () => {
  const clip = await studio.clip({ lines: ["แมวขี้เกียจ นอนทั้งวัน", "ใช่"], durationMs: 6_000 });
  const { page, close } = await visit(clip);
  assert.equal(await act(page, ({ chosen }) => chosen), null);
  await choose(page, "captions", 0);
  assert.equal(await act(page, ({ chosen }) => chosen!.name), "ซับ 1");
  await act(page, ({ transport }) => transport.seek(5_000));
  assert.deepEqual(await reasons(page), { "caption-split": "เลื่อนเส้นแดงมาที่ซับนี้ก่อน", "caption-merge": null, "caption-delete": null });
  // A press all the same (a key of the keyboard) says why.
  await act(page, ({ chosen }) => chosen!.commands[0]!.run());
  assert.equal(await said(page), "เลื่อนเส้นแดงมาที่ซับนี้ก่อน");
  await choose(page, "captions", 2);
  assert.equal((await reasons(page))["caption-merge"], "นี่คือซับสุดท้าย");
  await act(page, ({ transport }) => transport.seek(4_500));
  assert.equal((await reasons(page))["caption-split"], "ซับนี้มีคำเดียว แยกไม่ได้", "said before it is pressed");
  await act(page, ({ chosen }) => chosen!.commands[0]!.run());
  assert.equal(await said(page), "ซับนี้มีคำเดียว แยกไม่ได้");
  assert.equal((await texts(page)).length, 3);

  const [first] = await ids(page);
  await choose(page, "captions", 0);
  await act(page, ({ transport }) => transport.seek(700));
  assert.equal(await command(page, "caption-split"), null);
  const cut = (await seen(page)).captions;
  assert.deepEqual([cut.length, cut[0]!.endMs, cut[1]!.startMs], [4, 700, 700], "cut where the red line stands");
  assert.equal(cut[0]!.text + cut[1]!.text, "แมวขี้เกียจ");
  assert.equal((await ids(page))[0], first);
  assert.equal(await act(page, ({ selection }) => selection!.id), first, "the first half stays chosen");
  assert.equal(await command(page, "caption-merge"), null);
  assert.equal((await texts(page))[0], "แมวขี้เกียจ");

  // Deleted: the next one is chosen, at the end the one before.
  const names = await ids(page);
  await choose(page, "captions", 1);
  await command(page, "caption-delete");
  assert.equal(await act(page, ({ selection }) => selection!.id), names[2]);
  await command(page, "caption-delete");
  assert.equal(await act(page, ({ selection }) => selection!.id), names[0]);
  assert.equal((await reasons(page))["caption-delete"], "คลิปต้องมีซับอย่างน้อยหนึ่งแผ่น");
  await act(page, ({ chosen }) => chosen!.commands[2]!.run());
  assert.equal((await texts(page)).length, 1);
  await undo(page);
  await undo(page);
  assert.deepEqual(await ids(page), names, "a card that comes back is the same card");
  await close();
});

check("a card is added at the red line, chosen, and only where there is room", async () => {
  const clip = await studio.clip(CLIP);
  const { page, close } = await visit(clip);
  await act(page, ({ transport }) => transport.seek(2_000));
  assert.notEqual(await act(page, ({ words }) => words.add.reason), null);
  await choose(page, "captions", 3);
  await command(page, "caption-delete");
  await act(page, ({ transport }) => transport.seek(5_000));
  assert.equal(await act(page, ({ words }) => words.add.reason), null);
  await act(page, ({ words }) => words.add.run());
  const { captions } = await seen(page);
  assert.deepEqual([captions.length, captions[3]!.text, captions[3]!.startMs >= 4_500, captions[3]!.endMs <= 6_000], [12, "", true, true]);
  assert.equal(await act(page, ({ selection }) => selection!.id), (await ids(page))[3]);
  await undo(page);
  assert.equal((await texts(page)).length, 11);
  await close();
});

check("the commands of a picture, the headline and the music", async () => {
  const clip = await studio.clip(CLIP);
  const { page, close } = await visit(clip);
  await choose(page, "pictures", 1);
  assert.equal(await act(page, ({ panel }) => panel.tab), "picture");
  assert.deepEqual(await reasons(page), { "picture-change": null, "picture-split": "เส้นแดงใกล้ขอบภาพเกินไป", "picture-shorter": null, "picture-longer": null, "picture-delete": null });
  await command(page, "picture-longer");
  const { windows } = await seen(page);
  assert.deepEqual([windows[1]!.endMs, windows[2]!.startMs, windows[2]!.endMs], [6_500, 6_500, 9_000]);
  await act(page, ({ picture }) => picture.chosen!.shorter.run());
  assert.equal((await seen(page)).windows[1]!.endMs, 6_000);
  let presses = 0;
  while (await command(page, "picture-shorter") === null && presses < 20) presses += 1;
  assert.equal((await reasons(page))["picture-shorter"], "ภาพนี้สั้นสุดแล้ว");
  await command(page, "picture-change");
  assert.deepEqual(await act(page, ({ panel }) => ({ ...panel.wish!, turn: 0 })), { tab: "picture", part: "choices", turn: 0 });
  await act(page, ({ panel }) => panel.done());
  assert.equal(await act(page, ({ panel }) => panel.wish), null);

  await act(page, ({ headline }) => headline.set({ headline: "แมวครองโลก", enabled: true }));
  await choose(page, "headline", 0);
  await command(page, "headline-write");
  assert.equal(await act(page, ({ panel }) => panel.tab), "headline");
  assert.equal(await command(page, "headline-remove"), null);
  assert.deepEqual(await act(page, ({ headline, rows }) => [headline.value.enabled, headline.value.headline, rows.headline.shown!.on]), [false, "แมวครองโลก", false]);

  await act(page, ({ music }) => music.set({ track: "/music/calm.mp3" }));
  await choose(page, "music", 0);
  assert.equal(await command(page, "music-remove"), null);
  assert.equal(await act(page, ({ music }) => music.isOn), false);
  await close();
});

check("a presenter that is a part of the film can be neither hidden nor moved, and the page says why", async () => {
  const clip = await studio.clip({ ...CLIP, uploaded: true, draft: { mode: "upload" } });
  const { page, close } = await visit(clip);
  await choose(page, "presenter", 0);
  const why = await reasons(page);
  assert.equal(why["presenter-corner"], "พิธีกรอยู่ในวิดีโอที่อัปโหลด ย้ายไม่ได้");
  assert.ok(why["presenter-shown"]);
  await act(page, ({ rows }) => rows.presenter!.shown?.set(false));
  assert.equal((await seen(page)).layers.avatar, true);
  assert.equal(await act(page, ({ presenter }) => presenter!.open), null);
  await close();
});

// ── What a command would do ────────────────────────────────────────────────

const pointed = (page: Page) => page.evaluate(() => {
  const shown = window.model.commandPreview.shown;
  return shown && { id: shown.id, words: shown.done?.words ?? null, cards: shown.done?.rows.captions.cards.length ?? null, mark: shown.mark && [shown.mark.startMs, shown.mark.endMs, shown.mark.words] };
});
const point = (page: Page, id: string | null) => page.evaluate((to) => window.model.commandPreview.point(to as never), id);
const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));
check("what a command would do is shown after 120 ms, and is nothing but shown: no step, no save, no request", async () => {
  const clip = await studio.clip(CLIP);
  const opened = await visit(clip);
  const { page } = opened;
  await choose(page, "captions", 2);
  const before = await seen(page);
  const asked = opened.requests.length;
  const early = await page.evaluate(() => {
    window.model.commandPreview.point("caption-merge");
    return new Promise((done) => setTimeout(() => done(window.model.commandPreview.shown), 60));
  });
  assert.equal(early, null, "not at once");
  await pause(200);
  assert.deepEqual(await pointed(page), { id: "caption-merge", words: "ถ้ากดรวมกับถัดไป", cards: 11, mark: [3_000, 6_000, null] });
  await page.evaluate(() => { window.models.clear(); window.models.add(window.model); });
  for (let time = 0; time < 5; time += 1) await point(page, "caption-merge");
  assert.equal(await page.evaluate(() => window.models.size), 1, "one model while it is shown");
  await point(page, "caption-delete");
  assert.deepEqual(await pointed(page), { id: "caption-delete", words: "ถ้ากดลบ", cards: 11, mark: [3_000, 4_500, "ไม่มีซับ"] });
  assert.deepEqual(await seen(page), before, "the clip itself is as it was");
  assert.deepEqual(await act(page, ({ save, history }) => [save.state, history.undo.available]), ["saved", false]);
  await point(page, null);
  assert.equal(await pointed(page), null);
  await pause(900);
  assert.equal(opened.requests.length, asked);

  // It ends with whatever is done, and does not come back under a pointer that rests.
  await point(page, "caption-merge");
  await pause(200);
  await act(page, (model) => model.words.setText(0, "แมวอ้วน"));
  assert.equal(await pointed(page), null);
  await point(page, "caption-merge");
  await pause(200);
  assert.equal(await pointed(page), null);
  await point(page, null);
  await point(page, "caption-merge");
  await pause(200);
  assert.notEqual(await pointed(page), null);
  await point(page, null);

  // Not while the hand moves something, and not while the film plays.
  await act(page, ({ drag }) => drag.start());
  await point(page, "caption-delete");
  await pause(200);
  assert.equal(await pointed(page), null);
  await act(page, ({ drag }) => drag.commit());
  await point(page, null);
  await act(page, ({ transport }) => transport.toggle());
  await page.waitForFunction(() => window.model.transport.playing);
  await point(page, "caption-delete");
  await pause(200);
  assert.equal(await pointed(page), null);
  await act(page, ({ transport }) => transport.pause());
  await opened.close();
});

check("a picture that would be shorter or longer is only marked, with the film of who takes the stretch", async () => {
  const clip = await studio.clip(CLIP);
  const { page, close } = await visit(clip);
  await choose(page, "pictures", 1);
  await point(page, "picture-longer");
  await pause(200);
  assert.deepEqual(await pointed(page), { id: "picture-longer", words: null, cards: null, mark: [6_000, 6_500, "+"] });
  await point(page, "picture-shorter");
  assert.deepEqual(await pointed(page), { id: "picture-shorter", words: null, cards: null, mark: [5_500, 6_000, "−"] });
  await close();
});

// ── Pictures ───────────────────────────────────────────────────────────────

const reuse = (page: Page) => act(page, ({ picture }) => picture.reuse.list.map(({ src, numbers, inUse, clipDuration, keyword }) => ({ src, numbers, inUse, clipDuration, keyword })));
check("a picture of the clip is used again at another place, and the first one of a place comes back as just that", async () => {
  const clip = await studio.clip({ ...CLIP, windows: [{}, { stillImage: true }] });
  const { page, close } = await visit(clip);
  const first = (await seen(page)).windows.map(({ src }) => src!);
  await choose(page, "pictures", 3);
  const list = await reuse(page);
  assert.deepEqual(list.map(({ src }) => src), first);
  assert.deepEqual([list[0]!.clipDuration, list[1]!.clipDuration, list[0]!.keyword, list[3]!.inUse, list[3]!.numbers], [5, undefined, "ayutthaya", true, [4]]);
  assert.equal(await act(page, ({ picture }, src) => picture.reuse.use(3, src), first[0]!), true);
  await saved(page);
  const edit = (await clip.draft())!.windowEdits.find(({ index }) => index === 3)!;
  assert.deepEqual([edit.src, edit.stillImage ?? false, (edit as { kind?: string }).kind], [first[0], false, undefined], "without a kind the server takes every file of the clip");
  assert.deepEqual((await reuse(page)).map(({ src, numbers, inUse }) => ({ src, numbers, inUse })), [
    { src: first[0], numbers: [1, 4], inUse: true }, ...[1, 2, 4, 5].map((at) => ({ src: first[at], numbers: [at + 1], inUse: false })), { src: first[3], numbers: [], inUse: false },
  ]);
  // Its own first picture again: nothing waits any more.
  assert.equal(await act(page, ({ picture }, src) => picture.reuse.use(3, src), first[3]!), true);
  assert.deepEqual((await seen(page)).windows[3], { startMs: 9_000, endMs: 12_000, src: first[3], enabled: true, waits: null });
  assert.equal(await steps(page, "undo"), 2, "one step each");
  await close();
});

check("another picture in the place of an AI picture or a scene takes nothing of it along; what else was set stays", async () => {
  const clip = await studio.clip(CLIP);
  const { page, close } = await visit(clip);
  const made = await clip.answer({ method: "POST", path: "/api/videos/broll-window/generate", query: "", body: { requestId: "one", videoJobId: clip.root.id, sceneIndex: 1, durationSec: 3 } });
  const { src: ai, imageJobId } = made!.body as { src: string; imageJobId: string };
  await act(page, ({ picture }, given) => picture.choose(1, { kind: "ai", clipDuration: 3, ...given }), { src: ai, imageJobId });
  await act(page, ({ picture }) => picture.setTransition(1, "cut"));
  await act(page, ({ picture }) => picture.change([{ windowIndex: 2, change: { motionTemplate: { templateId: "doodle.hook-character", themeId: "doodle" }, src: "motion://doodle.hook-character", kind: "motion", clipDuration: 3, stillImage: false } as never }]));
  await choose(page, "pictures", 2);
  assert.equal(await act(page, ({ picture }) => picture.motion.now?.templateId), "doodle.hook-character");
  const edits = () => page.evaluate(() => window.model.picture.windows.map(({ edit }) => edit && JSON.parse(JSON.stringify(edit)) as Record<string, unknown>));
  assert.deepEqual([(await edits())[1]!.imageJobId, (await edits())[1]!.kind], [imageJobId, "ai"]);
  const film = clip.stock("coffee-comic");
  await act(page, ({ picture }, src) => picture.change([1, 2].map((windowIndex) => ({ windowIndex, change: { src, clipDuration: 7, stillImage: false, keyword: "กาแฟ" } }))), film);
  const now = await edits();
  assert.deepEqual(now[1], { src: film, clipDuration: 7, stillImage: false, keyword: "กาแฟ", transition: "cut" });
  assert.deepEqual(now[2], { src: film, clipDuration: 7, stillImage: false, keyword: "กาแฟ" });
  assert.equal(await act(page, ({ picture }) => picture.motion.now), null);
  await saved(page);
  assert.deepEqual((await clip.draft())!.windowEdits.map(({ index, src }) => [index, src]), [[1, film], [2, film]]);
  await undo(page);
  assert.equal((await edits())[1]!.imageJobId, imageJobId, "both places come back in one step");
  assert.equal((await edits())[2]!.kind, "motion");
  await close();
});

check("how pictures end is saved: there after a reload and in a second browser", async () => {
  const clip = await studio.clip(CLIP);
  const { page, close, again } = await visit(clip);
  const ends = (of: Page) => act(of, ({ picture, select, rows }) => { select({ row: "pictures", id: rows.pictures!.cards[2]!.id }); return picture.transitionDefault.value; })
    .then(async (all) => [all, await act(of, ({ picture }) => [picture.chosen!.settings.transition, picture.chosen!.settings.followsDefault])]);
  await act(page, ({ picture }) => picture.transitionDefault.set("cut"));
  assert.deepEqual(await ends(page), ["cut", ["cut", true]]);
  await saved(page);
  await again();
  assert.deepEqual(await ends(page), ["cut", ["cut", true]]);
  assert.deepEqual(await elsewhere(clip, ends), ["cut", ["cut", true]]);
  await act(page, ({ picture }) => picture.setTransition(2, "dissolve"));
  assert.deepEqual(await ends(page), ["cut", ["dissolve", false]]);
  await act(page, ({ picture }) => picture.setTransition(2, "default"));
  assert.deepEqual(await ends(page), ["cut", ["cut", true]]);
  await close();
});

// ── Subtitles, headline, logo ──────────────────────────────────────────────

check("colours of one card: put on it, seen in the panel, and taken away again, not written over", async () => {
  const clip = await studio.clip(CLIP);
  const { page, close } = await visit(clip);
  await act(page, ({ subtitle }) => subtitle.clearColor!());
  assert.equal(await act(page, ({ subtitle }) => subtitle.scope.one.reason), "เลือกซับก่อน");
  await choose(page, "captions", 4);
  await act(page, ({ subtitle }) => subtitle.clearColor!());
  assert.equal(await act(page, ({ history }) => history.undo.available), false, "a card without its own colours: nothing happens");
  await act(page, ({ subtitle }) => subtitle.scope.set("one"));
  await act(page, ({ subtitle }) => subtitle.setColor("textColor", "#123456"));
  assert.deepEqual((await seen(page)).overrides, { 4: { textColor: "#123456" } });
  assert.equal(await act(page, ({ subtitle }) => subtitle.colors.textColor), "#123456");
  assert.notEqual(await act(page, ({ subtitle }) => subtitle.look.textColor), "#123456");
  await act(page, ({ subtitle }) => subtitle.clearColor!());
  assert.deepEqual((await seen(page)).overrides, {});
  await act(page, ({ subtitle }) => subtitle.scope.set("all"));
  await act(page, ({ subtitle }) => subtitle.setColor("textColor", "#654321"));
  assert.equal(await act(page, ({ subtitle }) => subtitle.colors.textColor), "#654321", "the card follows the colours of all again");
  await undo(page);
  await undo(page);
  assert.deepEqual((await seen(page)).overrides, { 4: { textColor: "#123456" } }, "one step");
  await close();
});

check("a headline that was emptied comes on again with the first letter, in the person's words", async () => {
  const clip = await studio.clip({ ...CLIP, draft: { headlineHook: { enabled: true, headline: "แมวขี้เกียจที่สุด", durationMs: 4_000 } } });
  const { page, close } = await visit(clip);
  const now = () => act(page, ({ headline: { value } }) => [value.enabled, value.headline]);
  assert.deepEqual(await now(), [true, "แมวขี้เกียจที่สุด"]);
  await act(page, ({ headline }) => headline.set({ headline: "" }));
  assert.deepEqual(await now(), [false, ""]);
  await act(page, ({ headline }) => headline.set({ headline: "ห", enabled: true }));
  assert.deepEqual(await now(), [true, "ห"]);
  await act(page, ({ headline }) => headline.set({ headline: "หมา", enabled: true }));
  assert.deepEqual(await now(), [true, "หมา"]);
  await saved(page);
  assert.deepEqual(await elsewhere(clip, (of) => act(of, ({ headline: { value } }) => [value.enabled, value.headline])), [true, "หมา"]);
  await close();
});

check("a logo: the file puts it on, it can be taken off and put back whole, and half of one is none", async () => {
  const clip = await studio.clip(CLIP);
  const { page, close, again } = await visit(clip);
  await act(page, ({ logo }) => logo.set({ sizePct: 20 }));
  assert.equal((await seen(page)).logo, null, "half a logo on a clip without one is nothing");
  assert.equal(await act(page, ({ history }) => history.undo.available), false);
  assert.equal(await act(page, ({ logo }) => logo.file.upload(new File(["x"], "logo.png", { type: "image/png" }))), true);
  await page.waitForFunction(() => window.model.logo.value && window.model.logo.file.asset);
  await act(page, ({ logo }) => logo.set({ sizePct: 22 }));
  const whole = (await seen(page)).logo!;
  assert.equal(whole.sizePct, 22);
  await act(page, ({ logo }) => logo.set(null));
  assert.equal((await seen(page)).logo, null);
  await saved(page);
  await act(page, ({ logo }, config) => logo.set({ ...config, enabled: true }), whole);
  assert.deepEqual((await seen(page)).logo, whole);
  await page.waitForFunction(() => window.model.logo.file.asset !== null);
  await saved(page);
  await again();
  assert.deepEqual([(await seen(page)).logo, await act(page, ({ logo }) => logo.file.asset?.id)], [whole, whole.assetId]);
  await close();
});
check("a logo is one step each: put on with its file, changed, taken off, put back", async () => {
  const clip = await studio.clip(CLIP);
  const { page, close } = await visit(clip);
  await act(page, ({ logo }) => logo.file.upload(new File(["x"], "logo.png", { type: "image/png" })));
  await page.waitForFunction(() => window.model.logo.value && window.model.logo.file.asset);
  await pause(50);
  const saving = await page.evaluate(() => [...window.models].filter((model) => model.save.state === "saving")
    .map((model) => model.logo.retrySave === null));
  assert.ok(saving.length && saving.every(Boolean), "an ordinary save never offers a retry");
  const put = (await seen(page)).logo!;
  await act(page, ({ logo }) => logo.set(null));
  await act(page, ({ logo }, config) => logo.set({ ...config }), put);
  await act(page, ({ logo }) => logo.shown.set(false));
  assert.deepEqual([(await seen(page)).logo!.assetId, (await seen(page)).logo!.enabled, (await seen(page)).layers.logo], [put.assetId, false, false]);
  assert.equal(await steps(page, "undo"), 4);
  assert.equal((await seen(page)).logo, null);
  assert.equal(await steps(page, "redo"), 4);
  await undo(page);
  assert.deepEqual((await seen(page)).logo, put);
  await close();
});

// ── Music and rows ─────────────────────────────────────────────────────────

check("saved looks: one is one step, 20 are the most, and what the server says of them has this page's word", async () => {
  const clip = await studio.clip(CLIP);
  const day = "2026-12-01T00:00:00.000Z";
  const { config } = await elsewhere(clip, (page) => act(page, ({ subtitle, headline }) => ({ config: { ...subtitle.look, cardLen: subtitle.cardLen }, top: headline.value.topPercent })));
  const saved = (kind: string, place: number, over: object) => ({ id: `${kind}-${place}`, kind, name: `ชุดที่ ${place + 1}`, createdAt: day, updatedAt: day, config: over });
  let full = false;
  const asked: string[] = [];
  const { page, close } = await visit(clip, { netErrors: true, answer: async (request) => {
    if (!request.path.startsWith("/api/user/editor-style-presets")) return clip.answer(request);
    asked.push(`${request.method} ${request.path}`);
    if (request.method === "GET") return { body: { presets: [
      ...Array.from({ length: 19 }, (_, place) => saved("subtitle", place, { ...config, fontSize: 80 + place })), saved("headline", 0, { preset: "viral", durationMs: 2_500, topPercent: 30 }),
    ] } };
    if (request.method === "DELETE") return { body: { ok: true } };
    const { kind, name, config: given } = request.body as { kind: string; name: string; config: object };
    return full ? { status: 409, body: { error: "limit_reached", message: "บันทึกได้สูงสุด 20 พรีเซ็ตต่อประเภท" } } : { body: { preset: { ...saved(kind, 40, given), name } } };
  } });
  await page.waitForFunction(() => window.model.subtitle.saved.list.length === 19);
  const first = await seen(page);
  await act(page, ({ subtitle: { saved } }) => saved.use(saved.list[3]!));
  await act(page, ({ headline: { saved } }) => saved.use(saved.list[0]!));
  assert.deepEqual(await act(page, ({ subtitle, headline: { value } }) => [subtitle.look.fontSize, value.preset, value.topPercent]), [83, "viral", 30]);
  assert.equal(await steps(page, "undo"), 2);
  assert.deepEqual(await seen(page), first);

  full = true;
  assert.equal(await act(page, ({ headline }) => headline.saved.save.run("พาดหัวของร้าน")), false);
  await page.waitForFunction(() => /บันทึกได้สูงสุด/.test(document.body.innerText));
  assert.deepEqual(await page.evaluate(() => [/20 ชุดต่อประเภท/.test(document.body.innerText), /พรีเซ็ต/.test(document.body.innerText)]), [true, false]);
  full = false;
  assert.deepEqual(await act(page, ({ subtitle }) => subtitle.saved.save.available), true);
  assert.equal(await act(page, ({ subtitle }) => subtitle.saved.save.run("ซับของร้าน")), true);
  await page.waitForFunction(() => window.model.subtitle.saved.list.length === 20 && !window.model.subtitle.saved.busy);
  assert.deepEqual(await act(page, ({ subtitle: { saved: { save, list } } }) => [save.available, save.reason, list[0]!.name]), [false, "บันทึกไว้ครบ 20 ชุดแล้ว ลบชุดเก่าก่อน", "ซับของร้าน"]);
  await act(page, ({ subtitle: { saved } }) => saved.remove(saved.list[1]!));
  await page.waitForFunction(() => window.model.subtitle.saved.list.length === 19);
  assert.equal(asked.at(-1), "DELETE /api/user/editor-style-presets/subtitle-0");
  await close();
});

check("music switched off and on: the last song is back with its loudness, else the clip's own", async () => {
  const clip = await studio.clip({ ...CLIP, config: { bgmFile: "/music/calm.mp3", bgmVolume: .3 } });
  const { page, close } = await visit(clip, { answer: withSongs(clip) });
  const now = () => act(page, ({ music, rows }) => ({ track: music.value.track, volume: music.value.volume, isOn: music.isOn, row: rows.music.shown!.on, isFirst: music.isFirst }));
  const first = await now();
  assert.deepEqual([first.isOn, first.row, first.isFirst], [true, true, true]);
  const turn = (on: boolean) => act(page, ({ rows }, to) => rows.music.shown!.set(to), on);
  await turn(false);
  assert.deepEqual([(await now()).isOn, (await now()).row], [false, false]);
  await turn(true);
  assert.deepEqual(await now(), first, "the song the clip was made with");
  await act(page, ({ music }) => music.set({ track: "/music/drums.mp3" }));
  await act(page, ({ music }) => music.set({ volume: .65, ducking: false }));
  await choose(page, "music", 0);
  await command(page, "music-remove");
  assert.equal((await now()).isOn, false);
  await turn(true);
  assert.deepEqual([(await now()).track, (await now()).volume, await act(page, ({ music }) => music.value.ducking)], ["/music/drums.mp3", .65, false]);
  await saved(page);
  assert.deepEqual(await elsewhere(clip, (of) => act(of, ({ music }) => [music.value.track, music.value.volume])), ["/music/drums.mp3", .65]);
  await act(page, ({ music }) => music.backToFirst!.run());
  assert.deepEqual(await now(), first);
  assert.equal(await act(page, ({ music }) => music.backToFirst!.reason), "ใช้เพลงแรกอยู่แล้ว");
  await close();
});

check("the clip's own song that is no file of the library: it is music, it can go quiet and come back, and has no loudness to set", async () => {
  const clip = await studio.clip({ ...CLIP, config: { bgmFile: "/music/old/own-song.mp3", bgmVolume: .3 } });
  const { page, close } = await visit(clip);
  const now = () => act(page, ({ music, rows }) => [music.value.track, music.isOn, rows.music.shown!.on, music.level.reason]);
  assert.deepEqual(await now(), [null, true, true, "เพลงนี้ปรับความดังไม่ได้"]);
  await act(page, ({ music }) => music.set({ volume: 1 }));
  assert.equal(await act(page, ({ history }) => history.undo.available), false, "a loudness would take the song away");
  await act(page, ({ rows }) => rows.music.shown!.set(false));
  assert.deepEqual(await now(), [null, false, false, "ยังไม่มีเพลง"]);
  await act(page, ({ rows }) => rows.music.shown!.set(true));
  assert.deepEqual(await now(), [null, true, true, "เพลงนี้ปรับความดังไม่ได้"]);
  await close();
});

check("the switches of the rows are saved with the clip", async () => {
  const clip = await studio.clip({ ...CLIP, draft: { headlineHook: { enabled: true, headline: "แมวขี้เกียจที่สุด", durationMs: 4_000 } } });
  const { page, close } = await visit(clip);
  const shown = (of: Page) => act(of, ({ rows }) => [rows.captions.shown!.on, rows.headline.shown!.on]);
  assert.deepEqual(await shown(page), [true, true]);
  await act(page, ({ rows }) => rows.captions.shown!.set(false));
  await act(page, ({ rows }) => rows.headline.shown!.set(false));
  await saved(page);
  assert.deepEqual([await shown(page), await elsewhere(clip, shown)], [[false, false], [false, false]]);
  assert.equal(await steps(page, "undo"), 2);
  assert.deepEqual(await shown(page), [true, true]);
  await close();
});

// ── Time ───────────────────────────────────────────────────────────────────

check("moving fast through the film: one jump at a time, the last place wins, and the red line is there at once", async () => {
  const clip = await studio.clip(CLIP);
  const { page, close } = await visit(clip);
  const found = await page.evaluate(async () => {
    const video = window.clip.player.videoRef.current!;
    window.jumps.length = 0;
    let [under, most, early] = [0, 0, 0];
    video.addEventListener("seeking", () => { early += under ? 1 : 0; under += 1; most = Math.max(most, under); });
    video.addEventListener("seeked", () => { under = 0; });
    const { seek, clock } = window.model.transport;
    const line: boolean[] = [];
    for (let ms = 200; ms <= 12_000; ms += 200) {
      seek(ms);
      line.push(Math.abs(clock.now() - ms) < 1);
      if (ms % 1_000 === 0) await new Promise((done) => requestAnimationFrame(done));
    }
    await new Promise<void>((done) => { const wait = () => (!video.seeking && Math.abs(video.currentTime - 12) < .05 ? done() : void setTimeout(wait, 20)); wait(); });
    return { jumps: window.jumps.length, early, line: line.every(Boolean), end: video.currentTime };
  });
  assert.ok(found.jumps < 30 && found.jumps >= 2, `${found.jumps} jumps for 60 places`);
  assert.deepEqual([found.early, found.line], [0, true], "no jump before the one before has landed");
  await close();
});

check("play, pause, the end of the film and a last picture that stays", async () => {
  const clip = await studio.clip(CLIP);
  const { page, close } = await visit(clip);
  await act(page, ({ picture }) => picture.setTailHoldMs(1_000));
  assert.equal(await act(page, ({ transport }) => transport.durationMs), 19_000);
  await act(page, ({ transport }) => transport.seek(17_500));
  await act(page, ({ transport }) => transport.toggle());
  await page.waitForFunction(() => window.model.transport.playing);
  await page.waitForFunction(() => window.model.transport.clock.now() > 18_300 && window.model.transport.playing, { timeout: 8_000 });
  await page.waitForFunction(() => !window.model.transport.playing, { timeout: 8_000 });
  assert.equal(await act(page, ({ transport }) => transport.clock.now()), 19_000);
  await act(page, ({ transport }) => transport.toggle());
  await page.waitForFunction(() => window.model.transport.playing && window.model.transport.clock.now() < 3_000);
  await act(page, ({ transport }) => transport.pause());
  assert.equal(await act(page, ({ transport }) => transport.playing), false);
  await close();
});

check("the first three seconds: played from the start, then back where the person was", async () => {
  const clip = await studio.clip(CLIP);
  const { page, close } = await visit(clip);
  await act(page, ({ transport }) => transport.seek(9_000));
  // Observe the preview from the press, before waiting for the page to settle.
  // At pause the editor immediately seeks back, so read the time before that seek.
  const stops = await page.evaluateHandle(() => {
    const film = window.clip.player.videoRef.current!;
    const pause = film.pause.bind(film);
    const times: number[] = [];
    film.pause = () => {
      if (!film.paused) times.push(film.currentTime);
      pause();
    };
    window.model.transport.opening.run();
    return times;
  });
  await page.waitForFunction(() => window.model.transport.opening.playing && window.model.transport.clock.now() < 2_900);
  await page.waitForFunction(() => !window.model.transport.opening.playing, { timeout: 12_000 });
  const times = await stops.jsonValue();
  await stops.dispose();
  assert.equal(times.length, 1);
  assert.ok(times[0]! >= 3 && times[0]! < 4, `opening stopped at ${times[0]} s`);
  assert.deepEqual(await act(page, ({ transport }) => [transport.clock.now(), transport.playing, transport.opening.advice]), [9_000, false, null]);
  await close();
});

// ── What is heard ──────────────────────────────────────────────────────────

/** Gives the voice and the song something to play, and writes down every time the film's own sound is let out. */
const listenIn = (page: Page) => page.evaluate(() => {
  const RATE = 8_000;
  const wav = new Uint8Array(44 + RATE * 20).fill(128);
  const head = new DataView(wav.buffer);
  const word = (at: number, text: string) => [...text].forEach((letter, place) => { wav[at + place] = letter.charCodeAt(0); });
  word(0, "RIFF"); head.setUint32(4, wav.length - 8, true); word(8, "WAVEfmt "); head.setUint32(16, 16, true);
  head.setUint16(20, 1, true); head.setUint16(22, 1, true); head.setUint32(24, RATE, true); head.setUint32(28, RATE, true);
  head.setUint16(32, 1, true); head.setUint16(34, 8, true); word(36, "data"); head.setUint32(40, wav.length - 44, true);
  const quiet = URL.createObjectURL(new Blob([wav], { type: "audio/wav" }));
  const film = window.clip.player.videoRef.current!;
  const sounds: HTMLAudioElement[] = [];
  const letOut: string[] = [];
  const muted = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, "muted")!;
  Object.defineProperty(film, "muted", {
    get: () => muted.get!.call(film), set: (to: boolean) => { if (!to && film.muted) letOut.push(`at ${film.currentTime}`); muted.set!.call(film, to); },
  });
  const Real = window.Audio;
  window.Audio = function Sound() {
    const sound = new Real();
    Object.defineProperty(sound, "src", { set: () => sound.setAttribute("src", quiet) });
    sounds.push(sound);
    return sound;
  } as unknown as typeof Audio;
  Object.assign(window, { heard: { film, sounds, letOut } });
});
type Heard = { heard: { film: HTMLVideoElement; sounds: HTMLAudioElement[]; letOut: string[] } };
for (const film of ["desktop", "phone"] as const) {
  check(`mute and loudness on the ${film}: of the film, of voice and song beside it, and of the film again when the voice fails`, async () => {
    const clip = await studio.clip({ ...CLIP, config: { bgmFile: "/music/calm.mp3", bgmVolume: .3 } });
    const { page, close } = await visit(clip, { answer: withSongs(clip), film });
    await listenIn(page);
    const now = () => page.evaluate(() => {
      const { film, sounds: [voice] } = (window as unknown as Heard).heard;
      const { muted, volume } = window.model.transport;
      return { shown: [muted, volume], film: [film.muted, film.volume], voice: voice ? [voice.muted, voice.volume] : null };
    });
    const loudness = (to: number) => act(page, ({ transport }, volume) => transport.setVolume(volume), to);
    const mute = (to: boolean) => act(page, ({ transport }, muted) => transport.setMuted(muted), to);
    const isHeard = (sound: "film" | "voice", want: [boolean, number]) => page.waitForFunction((which, muted, volume) => {
      const { film, sounds } = (window as unknown as Heard).heard;
      const [one, other] = which === "film" ? [film, sounds[0]] : [sounds[0]!, film];
      return !one.paused && one.muted === muted && one.volume === volume && (!other || other.paused || other.muted);
    }, { timeout: 8_000 }, sound, ...want).catch(async () => { throw new Error(`wanted ${sound} ${want.join(" ")}, not ${JSON.stringify(await now())}`); });

    // The film itself.
    await act(page, ({ transport }) => transport.toggle());
    await isHeard("film", [false, 1]);
    await loudness(.61);
    await isHeard("film", [false, .61]);
    await mute(true);
    await isHeard("film", [true, .61]);
    assert.deepEqual((await now()).shown, [true, .61]);
    await mute(false);
    await isHeard("film", [false, .61]);

    // Another song: the voice and the song play beside the film, which stays quiet all the time.
    await act(page, ({ music }) => music.set({ track: "/music/drums.mp3" }));
    await isHeard("voice", [false, .61]);
    await page.evaluate(() => { (window as unknown as Heard).heard.letOut.length = 0; });
    await loudness(.45);
    await isHeard("voice", [false, .45]);
    await mute(true);
    await page.waitForFunction(() => (window as unknown as Heard).heard.sounds[0]!.muted, { timeout: 8_000 });
    await mute(false);
    await isHeard("voice", [false, .45]);
    assert.deepEqual((await now()).shown, [false, .45]);
    assert.deepEqual(await page.evaluate(() => (window as unknown as Heard).heard.letOut), [], "the voice was heard twice");

    // The voice cannot be played: the film is heard again, as loud as it was asked for.
    await page.evaluate(() => { (window as unknown as Heard).heard.sounds[0]!.dispatchEvent(new Event("error")); });
    await isHeard("film", [false, .45]);
    await mute(true);
    await isHeard("film", [true, .45]);
    await mute(false);
    await loudness(.7);
    await isHeard("film", [false, .7]);
    await act(page, ({ music }) => music.backToFirst!.run());
    await isHeard("film", [false, .7]);
    assert.deepEqual((await now()).shown, [false, .7]);
    await close();
  });
}

await harness.finish();
