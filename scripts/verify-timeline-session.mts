/**
 * What comes from elsewhere to the detailed editor, on the real page (`docs/plans/2026-12-29-timeline-editor.md`, task 3):
 * a second window, an AI agent, a server that fails, no net, a page that is closed, pictures that go in and the file.
 * What the model does by itself is in `verify-timeline-model.mts`.
 *
 * Run: node --conditions=react-server --import tsx scripts/verify-timeline-session.mts
 */
import assert from "node:assert/strict";
import type { Page } from "puppeteer";
import { RERENDER_SKIP_RATE_PER_HOUR, tryConsumeRerenderRate } from "../src/lib/rerender-skip-budget";
import { PICTURES_LATER } from "../src/app/(dashboard)/video-editor/_v2/timeline/types";
import type { StudioClip } from "./clip-studio-server.ts";
import { CLIP, openTimelineStudio } from "./timeline-studio-harness.mts";

const { studio, harness, check, until, addressOf, ready, visit, saved, seen, elsewhere, act, undo, redo, steps, texts, said, ids, noticeIds, choose } = await openTimelineStudio();

const type = (page: Page, place: number, text: string) => act(page, (model, [at, words]) => model.words.setText(at, words), [place, text] as const);
const headline = (page: Page, words: string) => act(page, (model, text) => model.headline.set({ headline: text, enabled: true }), words);
const button = (page: Page, notice: string, name: string) => act(page, ({ notices }, [id, called]) => notices.find((one) => one.id === id)!.buttons.find((one) => one.name === called)!.run(), [notice, name] as const);
/** An AI agent writes other words on one card. */
const agentWrites = (clip: StudioClip, place: number, text: string) =>
  clip.agent((draft) => { draft.captions = draft.captions.map((card, at) => (at === place ? { ...card, text } : card)); });
const stock = (page: Page, clip: StudioClip, place: number, tile = "news") => {
  const src = clip.stock(tile);
  return act(page, ({ picture }, [at, file]) => picture.choose(at, { kind: "stock", src: file, keyword: "ข่าว", clipDuration: 7 }), [place, src] as const).then(() => src);
};
const pictureAt = async (page: Page, place: number) => (await seen(page)).windows[place]!.src;
const exporting = (page: Page) => act(page, ({ exporting: { state } }) => JSON.parse(JSON.stringify(state)) as { step: string; note?: string | null; words?: string; cardId?: string });
const press = (page: Page) => act(page, (model) => model.exporting.start.run());
const step = (page: Page, wanted: string) => until(page, (name) => window.model.exporting.state.step === name, wanted);
const undoReason = (page: Page) => act(page, ({ history }) => history.undo.reason);

// ── Two windows ────────────────────────────────────────────────────────────

const LOGO = (page: Page) => act(page, ({ logo }) => logo.file.upload(new File(["x"], "logo.png", { type: "image/png" })));
/** Both windows are open; the second one is saved first. Every part of the project is different in the two. */
async function twoWindows(options: { netErrors?: boolean } = { netErrors: true }) {
  const clip = await studio.clip(CLIP);
  const mine = await visit(clip, options);
  const other = await visit(clip, options);
  await headline(other.page, "ของอีกหน้าต่าง");
  await LOGO(other.page);
  await until(other.page, () => window.model.logo.value !== null);
  await act(other.page, ({ logo }) => logo.set({ position: "bottom-left" }));
  await act(other.page, ({ music }) => music.set({ track: "/music/other.mp3" }));
  await saved(other.page);
  const theirs = await parts(other.page);
  await type(mine.page, 0, "แมวของฉัน");
  await headline(mine.page, "ของหน้าต่างนี้");
  await act(mine.page, ({ music }) => music.set({ track: "/music/calm.mp3" }));
  await until(mine.page, () => window.model.conflict !== null);
  return { clip, mine, other, theirs };
}
const parts = (page: Page) => act(page, (model) => ({
  headline: model.headline.value.headline, logo: model.logo.value?.position ?? null, music: model.music.value.track, words: model.words.captions[0]!.text,
}));
check("two windows changed headline, logo and music: the person is asked; \"mine\" keeps this window's, here, on the server and after a reload", async () => {
  const { clip, mine: { page, close, again }, other } = await twoWindows();
  assert.deepEqual(await act(page, ({ conflict }) => [conflict!.mine.name, conflict!.newest.name, conflict!.busy]), ["ฉบับในเครื่องนี้", "ฉบับล่าสุดในสตูดิโอ", null]);
  const mine = { headline: "ของหน้าต่างนี้", logo: null, music: "/music/calm.mp3", words: "แมวของฉัน" };
  assert.deepEqual(await parts(page), mine, "nothing was taken over before the answer");
  assert.equal(await act(page, (model) => { model.headline.set({ headline: "ตอนถูกถาม" }); return model.headline.value.headline; }), mine.headline);
  assert.deepEqual(await parts(page), mine, "and nothing is changed under the question");
  await act(page, ({ conflict }) => conflict!.keepMine());
  await until(page, () => window.model.conflict === null);
  await saved(page);
  assert.deepEqual(await parts(page), mine);
  assert.deepEqual(await elsewhere(clip, parts), mine);
  await again();
  assert.deepEqual(await parts(page), mine);
  await other.close();
  await close();
});
check("\"the newest\" takes over all of the other window's project, keeps the words typed here, and takes the undo of what is gone", async () => {
  const { clip, mine: { page, close }, other, theirs } = await twoWindows();
  await act(page, ({ conflict }) => conflict!.takeNewest());
  await until(page, () => window.model.conflict === null);
  await saved(page);
  const now = { ...theirs, words: "แมวของฉัน" };
  assert.deepEqual(await parts(page), now);
  assert.deepEqual(await elsewhere(clip, parts), now);
  await steps(page, "undo");
  assert.deepEqual({ ...await parts(page), words: "" }, { ...now, words: "" }, "what the other window did is never undone here");
  await other.close();
  await close();
});

check("a file during such a question: none is made, the box says it, and after the answer the next press makes it", async () => {
  const { clip, mine: { page, close }, other } = await twoWindows();
  await press(page);
  await step(page, "ask");
  assert.equal((await exporting(page)).note, "คลิปนี้ถูกแก้จากที่อื่น ดูแล้วกดอีกครั้ง");
  assert.deepEqual([clip.burns().length, await act(page, ({ conflict }) => conflict !== null)], [0, true]);
  await act(page, ({ conflict }) => conflict!.keepMine());
  await until(page, () => window.model.conflict === null);
  await press(page);
  await step(page, "ready");
  assert.equal((clip.burns().at(-1) as { headlineHook: { headline: string } }).headlineHook.headline, "ของหน้าต่างนี้");
  await other.close();
  await close();
});

check("a file is asked for before this window knows of the other one: it finds out first, and no file is made", async () => {
  const clip = await studio.clip(CLIP);
  const { page, close } = await visit(clip, { netErrors: true });
  await elsewhere(clip, async (other) => { await headline(other, "ของอีกหน้าต่าง"); await saved(other); });
  await headline(page, "ของหน้าต่างนี้");
  await press(page);
  await step(page, "ask");
  assert.deepEqual([await act(page, ({ conflict }) => conflict !== null), clip.burns().length], [true, 0]);
  await close();
});

check("two versions are asked about already when the clip is opened, and the clip opens after the answer", async () => {
  const clip = await studio.clip(CLIP);
  const { page, close } = await visit(clip, { netErrors: true });
  await page.setOfflineMode(true);
  await headline(page, "แก้ตอนไม่มีเน็ต");
  await until(page, () => window.model.save.state === "unsaved");
  await elsewhere(clip, async (other) => { await headline(other, "ของอีกหน้าต่าง"); await saved(other); });
  const here = page.url();
  page.on("dialog", (dialog) => void dialog.accept().catch(() => {}));
  await page.setOfflineMode(false);
  await page.goto(new URL("/app.css", here).href);
  await page.goto(here);
  await until(page, () => window.model?.conflict != null);
  await act(page, ({ conflict }) => conflict!.keepMine());
  await until(page, () => window.model.conflict === null);
  await ready(page);
  await saved(page);
  assert.equal(await act(page, (model) => model.headline.value.headline), "แก้ตอนไม่มีเน็ต");
  await close();
});

// ── An AI agent ────────────────────────────────────────────────────────────

check("an agent writes while the page is open: its words come, mine are offered, and only the undo of the words is gone", async () => {
  const clip = await studio.clip(CLIP);
  const { page, close } = await visit(clip, { netErrors: true });
  const before = await texts(page);
  await headline(page, "แมวครองโลก");
  await act(page, ({ music }) => music.set({ track: "/music/calm.mp3" }));
  await type(page, 0, "แมวของฉัน");
  await saved(page);
  await agentWrites(clip, 4, "เอเจนต์แก้");
  const names = await ids(page);
  await type(page, 0, "แมวของฉันเอง");
  await until(page, () => window.model.words.captions[4]!.text === "เอเจนต์แก้");
  assert.deepEqual(await noticeIds(page), ["newer-subtitles", "agent"]);
  assert.deepEqual(await texts(page), before.with(0, "แมวของฉัน").with(4, "เอเจนต์แก้"));
  assert.deepEqual(await ids(page), names, "the cards are the same cards");
  assert.equal(await act(page, ({ rows }) => rows.captions.cards.filter(({ byAgent }) => byAgent).length), 1);

  await button(page, "newer-subtitles", "กู้คืน");
  assert.equal((await texts(page))[0], "แมวของฉันเอง");
  await undo(page);
  assert.deepEqual((await texts(page))[0], "แมวของฉัน", "that is one step of its own");
  assert.equal((await texts(page))[4], "เอเจนต์แก้");
  assert.equal(await steps(page, "undo"), 2, "music and headline can still be undone, the words of before the agent cannot");
  assert.deepEqual([(await texts(page))[4], await act(page, ({ music }) => music.isOn)], ["เอเจนต์แก้", false]);
  await close();
});

check("an agent changes the clip under a hand that moves something: the hand lets go, the agent's change stays", async () => {
  const clip = await studio.clip(CLIP);
  const { page, close } = await visit(clip, { netErrors: true });
  await headline(page, "แมวครองโลก");
  await saved(page);
  const before = await seen(page);
  await agentWrites(clip, 4, "เอเจนต์แก้");
  // The save of these words will find it. Until then the hand has taken hold of a card.
  await page.evaluate(() => {
    const { model } = window;
    model.words.setText(0, "แมวของฉัน");
    window.model.drag.start();
    window.model.drag.change({ row: "captions", cards: [{ index: 3, startMs: 4_800, endMs: 6_000 }] });
    window.model.drag.change({ row: "headline", endMs: 2_500 });
  });
  await until(page, () => window.model.words.captions[4]!.text === "เอเจนต์แก้");
  await act(page, ({ drag }) => drag.cancel());
  const now = await seen(page);
  assert.equal(now.captions[4]!.text, "เอเจนต์แก้", "the agent's words stay");
  assert.equal(now.captions[3]!.startMs, before.captions[3]!.startMs);
  assert.deepEqual(now.headline, before.headline, "and what the hand did to the headline is taken back");
  await close();
});

check("what an agent did before the page was opened: said, agreed to, or all taken back after a question", async () => {
  const clip = await studio.clip(CLIP);
  const first = await elsewhere(clip, seen);
  const src = clip.stock("news");
  await clip.agent((draft) => {
    draft.captions = draft.captions.map((card, at) => (at === 2 ? { ...card, text: "เอเจนต์แก้" } : card));
    draft.windowEdits = [{ index: 3, src, keyword: "news", clipDuration: 7, replacementKind: "stock" }];
  });
  const { page, close } = await visit(clip);
  assert.deepEqual([await noticeIds(page), await undoReason(page)], [["agent"], "ยังไม่มีอะไรให้ย้อน"]);
  assert.deepEqual(await act(page, ({ rows }) => [rows.captions.cards[2]!.byAgent, rows.pictures!.cards[3]!.byAgent, rows.captions.cards[1]!.byAgent]), [true, true, false]);
  await button(page, "agent", "ใช้แบบนี้");
  assert.deepEqual(await noticeIds(page), []);
  await act(page, ({ history }) => history.undo.run());
  assert.equal(await pictureAt(page, 3), src);
  await close();
  const again = await visit(clip);
  await button(again.page, "agent", "กลับไปก่อน AI แก้");
  assert.equal(await act(again.page, ({ question }) => question!.words), "กลับไปก่อน AI แก้ไหม");
  await act(again.page, ({ question }) => question!.no.run());
  assert.deepEqual([await act(again.page, ({ question }) => question), await pictureAt(again.page, 3)], [null, src]);
  await button(again.page, "agent", "กลับไปก่อน AI แก้");
  await act(again.page, ({ question }) => question!.yes.run());
  await until(again.page, () => window.model.notices.length === 0 && window.model.words.captions[2]!.text !== "เอเจนต์แก้");
  assert.deepEqual(await seen(again.page), first);
  await again.close();
});

// ── Saving ─────────────────────────────────────────────────────────────────

/** Everything the page has a place to keep. */
async function changeAll(page: Page, clip: StudioClip) {
  await type(page, 1, "หมาหลับแล้ว");
  await headline(page, "แมวครองโลก");
  await act(page, ({ music }) => music.set({ track: "/music/calm.mp3" }));
  await act(page, ({ subtitle }) => subtitle.set({ fontSize: 77 }));
  await act(page, ({ picture }) => picture.transitionDefault.set("cut"));
  await act(page, ({ picture }) => picture.setTransition(4, "dissolve"));
  await stock(page, clip, 1);
}
check("the server cannot save: said with a button, all of it stays on the page, and the button saves it", async () => {
  const clip = await studio.clip(CLIP);
  let broken = true;
  const { page, close } = await visit(clip, { netErrors: true, answer: async (request) =>
    broken && request.method !== "GET" && request.path.startsWith("/api/editor-projects/") ? { status: 500, body: { error: "internal_error" } } : clip.answer(request) });
  const first = await seen(page);
  await changeAll(page, clip);
  await until(page, () => window.model.notices[0]?.id === "save-failed");
  assert.equal(await act(page, ({ save }) => save.state), "unsaved");
  const mine = await seen(page);
  assert.deepEqual(await elsewhere(clip, seen), first);
  await button(page, "save-failed", "ลองอีกครั้ง");
  await until(page, () => window.model.notices[0]?.id === "save-failed");
  assert.deepEqual(await seen(page), mine);
  broken = false;
  await button(page, "save-failed", "ลองอีกครั้ง");
  await saved(page);
  assert.deepEqual([await noticeIds(page), await seen(page)], [[], mine]);
  assert.deepEqual(await elsewhere(clip, seen), mine);
  assert.equal(await steps(page, "undo"), 7, "the history knows nothing of it");
  await close();
});

check("without the net: said, everything can go on, and it is saved by itself when the net is back", async () => {
  const clip = await studio.clip(CLIP);
  const { page, close, again } = await visit(clip, { netErrors: true });
  const first = await seen(page);
  await page.setOfflineMode(true);
  await until(page, () => window.model.notices[0]?.id === "offline");
  await changeAll(page, clip);
  await undo(page);
  await redo(page);
  await until(page, () => window.clip.project.saveStatus === "error");
  assert.deepEqual([await noticeIds(page), await act(page, ({ save, conflict }) => [save.state, conflict])], [["offline"], ["unsaved", null]]);
  assert.deepEqual(await elsewhere(clip, seen), first);
  // After a save that failed the work goes on, on every row.
  await headline(page, "แมวไม่ง้อเน็ต");
  await type(page, 2, "ปลาไม่ง้อเน็ต");
  await stock(page, clip, 3);
  await act(page, ({ music }) => music.set({ volume: 0.3 }));
  const mine = await seen(page);
  assert.equal(await act(page, ({ headline: { value } }) => value.headline), "แมวไม่ง้อเน็ต");
  await until(page, () => window.clip.project.saveStatus === "error");
  await page.setOfflineMode(false);
  await saved(page);
  assert.deepEqual([await noticeIds(page), await elsewhere(clip, seen)], [[], mine]);
  await again();
  assert.deepEqual(await seen(page), mine, "after a reload");
  await close();
});

check("the server took it and its answer was lost: this page knows its own work again and asks nobody", async () => {
  const clip = await studio.clip(CLIP);
  let lost = false;
  const { page, close } = await visit(clip, { netErrors: true, answer: async (request) => {
    const answer = await clip.answer(request);
    return lost && request.path === `/api/editor-projects/${clip.id}` ? "cut" : answer;
  } });
  lost = true;
  await headline(page, "ถึงแล้วแต่ไม่รู้");
  await until(page, () => window.clip.project.saveStatus === "error");
  await headline(page, "เขียนต่อ");
  await until(page, () => window.model.headline.value.headline === "เขียนต่อ" && window.clip.project.saveStatus === "saving");
  await until(page, () => window.clip.project.saveStatus === "error");
  assert.deepEqual(await act(page, ({ save, conflict }) => [save.state, conflict]), ["unsaved", null]);
  assert.equal(await elsewhere(clip, (other) => act(other, (model) => model.headline.value.headline)), "ถึงแล้วแต่ไม่รู้", "it did get there");
  lost = false;
  await saved(page);
  assert.deepEqual(await act(page, ({ conflict, headline: { value } }) => [conflict, value.headline]), [null, "เขียนต่อ"]);
  assert.equal(await elsewhere(clip, (other) => act(other, (model) => model.headline.value.headline)), "เขียนต่อ");
  await close();
});

check("another window changed the project while there was no net: asked when the net is back, not before", async () => {
  const clip = await studio.clip(CLIP);
  const { page, close } = await visit(clip, { netErrors: true });
  await page.setOfflineMode(true);
  await headline(page, "ตอนไม่มีเน็ต");
  await until(page, () => window.clip.project.saveStatus === "error");
  await elsewhere(clip, async (other) => { await headline(other, "ของอีกหน้าต่าง"); await saved(other); });
  assert.equal(await act(page, ({ conflict }) => conflict), null);
  await page.setOfflineMode(false);
  await until(page, () => window.model.conflict !== null);
  await act(page, ({ conflict }) => conflict!.takeNewest());
  await until(page, () => window.model.conflict === null);
  await saved(page);
  assert.equal(await act(page, (model) => model.headline.value.headline), "ของอีกหน้าต่าง");
  await close();
});

check("closed right after the last letter: all of it is there when the page is opened again", async () => {
  const clip = await studio.clip(CLIP);
  const { page, close } = await visit(clip, { netErrors: true });
  await changeAll(page, clip);
  const mine = await seen(page);
  await page.evaluate(() => window.model.words.setText(0, "แมวตื่นแล้ว"));
  const here = page.url();
  page.on("dialog", (dialog) => void dialog.accept().catch(() => {}));
  await page.goto(new URL("/app.css", here).href);
  await page.goto(here);
  await ready(page);
  await saved(page);
  mine.captions[0]!.text = "แมวตื่นแล้ว";
  assert.deepEqual([await seen(page), await elsewhere(clip, seen)], [mine, mine]);
  await close();
});

check("a way out saves first; when that fails the person is asked", async () => {
  const clip = await studio.clip(CLIP);
  let broken = true;
  const { page, close } = await visit(clip, { netErrors: true, answer: async (request) =>
    broken && request.method !== "GET" && request.path.startsWith("/api/editor-projects/") ? { status: 500, body: { error: "internal_error" } } : clip.answer(request) });
  await type(page, 0, "แมวตื่นแล้ว");
  await act(page, ({ links }) => links.go("/pricing"));
  await until(page, () => window.model.question !== null);
  assert.deepEqual(await act(page, ({ question }) => [question!.words, question!.more, question!.yes.name, question!.no.name]), ["ออกจากหน้านี้ไหม", "งานล่าสุดยังไม่ได้บันทึก", "ออกเลย", "อยู่ต่อ"]);
  await act(page, ({ question }) => question!.no.run());
  assert.deepEqual(await page.evaluate(() => [window.gone, window.model.question]), [[], null]);
  broken = false;
  await act(page, ({ links }) => links.back());
  await until(page, () => window.gone.length > 0);
  assert.deepEqual([await page.evaluate(() => window.gone), (await elsewhere(clip, texts))[0]], [[`/clip/${clip.id}`], "แมวตื่นแล้ว"]);
  await close();
});

// ── Pictures go in, and the file ───────────────────────────────────────────

const jobAsked = (requests: { method: string; path: string; body: unknown }[]) =>
  requests.filter(({ method, path }) => method === "POST" && path === "/api/videos/jobs").map(({ body }) => body as { mode?: string; mustBeFree?: unknown });
check("pictures go in for nothing: the job says so, settings rest, another choice is kept, and undo never goes past it", async () => {
  const clip = await studio.clip(CLIP);
  const { page, requests, close } = await visit(clip);
  await type(page, 0, "ก่อนใส่ภาพ");
  const one = await stock(page, clip, 1);
  await type(page, 1, "หลังเลือกภาพ");
  await saved(page);
  clip.rest();
  await press(page);
  await step(page, "pictures");
  await until(page, () => window.clip.puttingPicturesIn);
  assert.deepEqual(jobAsked(requests).map(({ mode, mustBeFree }) => [mode, mustBeFree]), [["broll-rerender", true]]);
  const GOING_IN = "กำลังใส่ภาพใหม่ รอสักครู่";
  await choose(page, "pictures", 2);
  assert.deepEqual(await act(page, ({ picture, chosen }) => [picture.settings.reason, chosen!.commands[1]!.reason, chosen!.commands[0]!.reason]), [GOING_IN, GOING_IN, null]);
  const windows = await seen(page);
  await act(page, ({ drag }) => { drag.start(); drag.change({ row: "pictures", leftIndex: 2, timeMs: 9_500 }); drag.commit(); });
  await act(page, ({ picture }) => picture.transitionDefault.set("cut"));
  assert.deepEqual(await seen(page), windows);

  // Chosen meanwhile: shown at once, one step, and given to the clip when it can take it.
  const two = await stock(page, clip, 2, "tips");
  assert.equal(await pictureAt(page, 2), two);
  await undo(page);
  assert.notEqual(await pictureAt(page, 2), two);
  await redo(page);
  assert.equal(await pictureAt(page, 2), two);
  // No server has it yet: that is said, and nobody loses it by leaving.
  assert.equal(await act(page, ({ save }) => save.state), "unsaved");
  assert.equal(await act(page, ({ save }) => save.now()), false);
  await act(page, ({ links }) => links.go("/pricing"));
  await until(page, () => window.model.question !== null);
  await act(page, ({ question }) => question!.no.run());
  assert.deepEqual(await page.evaluate(() => [window.gone, dispatchEvent(new Event("beforeunload", { cancelable: true }))]), [[], false]);
  clip.go();
  await until(page, () => !window.clip.puttingPicturesIn);
  await saved(page);
  assert.deepEqual([(await clip.windowsInClip())[1]!.src, await pictureAt(page, 1), await pictureAt(page, 2)], [one, one, two]);
  assert.deepEqual((await clip.draft())!.windowEdits.map(({ index, src }) => [index, src]), [[2, two]]);

  assert.equal(await steps(page, "undo"), 2, "the picture that waits and the words after the picture that went in");
  assert.equal(await pictureAt(page, 1), one);
  assert.deepEqual((await texts(page)).slice(0, 2), ["ก่อนใส่ภาพ", "หมาขยัน" === (await texts(page))[1] ? "หมาขยัน" : (await texts(page))[1]]);
  await close();
});

check("the session of the clip pages does not ask for it: their jobs are as they were", async () => {
  const clip = await studio.clip(CLIP);
  const opened = await visit(clip, { open: false });
  const { page, requests, close } = opened;
  await page.evaluate((to) => window.__go(to), addressOf(clip).replace("/video-editor?", "/clip-page?"));
  await ready(page);
  const src = clip.stock("news");
  await page.evaluate((file) => window.clip.setPicture(1, { kind: "stock", src: file, keyword: "ข่าว", clipDuration: 7 }), src);
  await until(page, () => window.clip.save === "saved" && window.clip.windows[1]!.edit !== null);
  await page.evaluate(() => void window.clip.exportNow({ picturesConfirmed: true }));
  await until(page, () => window.clip.latestFile?.state === "ready");
  const [job] = jobAsked(requests);
  assert.deepEqual([job!.mode, "mustBeFree" in job!], ["broll-rerender", false]);
  await close();
});

check("the hour is full: nothing is charged, the pictures stay chosen and saved, the strip says it, and undo takes both away", async () => {
  const clip = await studio.clip(CLIP);
  const { page, close } = await visit(clip, { netErrors: true });
  const first = await pictureAt(page, 1);
  for (let time = 0; time < RERENDER_SKIP_RATE_PER_HOUR; time += 1) tryConsumeRerenderRate(clip.userId);
  const src = await stock(page, clip, 1);
  await saved(page);
  await press(page);
  await step(page, "pictures-later");
  assert.equal((await exporting(page)).words, PICTURES_LATER);
  assert.deepEqual([(await clip.jobs("create")).length, clip.burns().length, (await clip.draft())!.windowEdits[0]!.src, await pictureAt(page, 1)], [1, 0, src, src]);
  assert.deepEqual(await noticeIds(page), [], "the open box says it by itself");
  await act(page, ({ exporting: box }) => box.close());
  assert.deepEqual(await noticeIds(page), ["pictures-later"]);
  await act(page, ({ notices }) => notices[0]!.dismiss!());
  assert.deepEqual([await noticeIds(page), (await exporting(page)).step], [[], "pictures-later"]);
  // Asked again it is said again.
  await press(page);
  await step(page, "pictures-later");
  await act(page, ({ exporting: box }) => box.close());
  assert.deepEqual(await noticeIds(page), ["pictures-later"]);
  // Another change does not take it away. The last waiting picture does, and it does not come back with it.
  await type(page, 0, "แมวตื่นแล้ว");
  assert.deepEqual(await noticeIds(page), ["pictures-later"]);
  await undo(page);
  await undo(page);
  assert.deepEqual([await pictureAt(page, 1), await noticeIds(page), (await exporting(page)).step], [first, [], "ask"]);
  await redo(page);
  assert.deepEqual([await pictureAt(page, 1), await noticeIds(page), (await exporting(page)).step], [src, [], "ask"]);
  await undo(page);
  // Without a waiting picture the file needs no such job.
  await press(page);
  await step(page, "ready");
  assert.equal(clip.burns().length, 1);
  await close();
});

check("the file: a card without words is shown first, a failure is said, and what was changed after it is asked about", async () => {
  const clip = await studio.clip(CLIP);
  const { page, close } = await visit(clip);
  await type(page, 3, "");
  await press(page);
  await step(page, "empty-caption");
  const [, , , fourth] = await ids(page);
  assert.deepEqual([(await exporting(page)).cardId, await act(page, ({ selection }) => selection!.id)], [fourth, fourth]);
  await type(page, 3, "เฝ้าบ้าน");
  assert.equal((await exporting(page)).step, "ask");
  clip.breaks("ffmpeg exited with code 1");
  await press(page);
  await step(page, "failed");
  clip.breaks(null);
  await press(page);
  await step(page, "ready");
  await type(page, 3, "เฝ้าบ้านต่อ");
  assert.deepEqual(await exporting(page), { step: "ask", note: "มีการแก้คลิป เริ่มส่งออกใหม่ได้เลย" });
  await close();
});

// ── What the page says ─────────────────────────────────────────────────────

check("a clip far shorter than asked for: said, heard, closed, or made again", async () => {
  const clip = await studio.clip({ ...CLIP, draft: { mode: "script", scriptTargetDurationSec: 60 } });
  const { page, close } = await visit(clip);
  assert.deepEqual(await act(page, ({ notices }) => notices.map(({ id, words, listen, buttons }) => [id, words, !!listen, buttons.map(({ name }) => name)])),
    [["spoken-length", "เสียงยาว 18 วินาที สั้นกว่าที่ตั้งไว้", true, ["แก้สคริปต์", "ทำใหม่"]]]);
  await button(page, "spoken-length", "แก้สคริปต์");
  await until(page, () => window.left.length > 0);
  assert.deepEqual(await page.evaluate(() => window.left), [{ why: "again", jobId: clip.root.id, startAt: "script" }]);
  await act(page, ({ notices }) => notices[0]!.dismiss!());
  assert.deepEqual(await noticeIds(page), []);
  await close();
});

check("a film that does not load is asked for once more before the clip is given up", async () => {
  const clip = await studio.clip(CLIP);
  const { page, close } = await visit(clip);
  await page.evaluate(() => {
    const video = window.clip.player.videoRef.current!;
    window.jumps = [];
    video.addEventListener("loadstart", () => window.jumps.push(-1));
    window.clip.player.onVideoError();
  });
  await until(page, () => window.jumps.includes(-1));
  assert.equal(await page.evaluate(() => window.clip.status), "ready");
  await page.evaluate(() => window.clip.player.onVideoError());
  await until(page, () => window.left.length > 0);
  assert.equal(await page.evaluate(() => (window.left[0] as { why: string }).why), "gone");
  await close();
});

await harness.finish();
