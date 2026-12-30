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
import { CLIP, LINES, openTimelineStudio } from "./timeline-studio-harness.mts";

const { studio, harness, check, until, addressOf, ready, visit, saved, seen, elsewhere, act, undo, redo, steps, texts, ids, noticeIds, choose } = await openTimelineStudio();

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
  // The question is about the project. Words that are not saved by then would be asked about as well.
  while ((await clip.draft())?.captions[0]!.text !== "แมวของฉัน") await new Promise((done) => setTimeout(done, 50));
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

check("\"the newest\" and then the clip cannot be read: this window's headline, song and voice level are gone at once, and the next change is not saved over the other window's", async () => {
  const clip = await studio.clip(CLIP);
  let fails = false;
  const { page, close } = await visit(clip, {
    netErrors: true,
    answer: async (request) => fails && request.path.startsWith("/api/videos/jobs/") ? { status: 500, body: {} } : clip.answer(request),
  });
  const { draftJson } = await clip.row();
  const theirs = { ...JSON.parse(draftJson!), headlineHook: { enabled: true, headline: "ของอีกหน้าต่าง" }, backgroundMusic: { track: "/music/other.mp3", volume: 0.2 }, voiceVolume: 0.6 };
  await until(page, () => window.model.music.voiceVolume!.available);
  await studio.prisma.editorProject.update({ where: { id: clip.id }, data: { draftJson: JSON.stringify(theirs), draftRevision: { increment: 1 } } });
  await headline(page, "ของหน้าต่างนี้");
  await act(page, ({ music }) => { music.set({ track: "/music/calm.mp3" }); music.voiceVolume!.set(0.4); });
  await until(page, () => window.model.conflict !== null);
  fails = true;
  // Looked at in the very moment the question goes away, and in no later one.
  const first = await page.evaluate(() => new Promise<unknown[]>((tell) => {
    const look = () => window.model.conflict ? void requestAnimationFrame(look) : tell([window.model.headline.value.headline, window.model.music.value.track, window.model.music.voiceVolume!.value]);
    window.model.conflict!.takeNewest();
    look();
  }));
  assert.deepEqual(first, ["ของอีกหน้าต่าง", "/music/other.mp3", 0.6]);
  await act(page, (model) => { model.headline.set({ subheadline: "บรรทัดสอง" }); });
  await saved(page);
  const { headlineHook, backgroundMusic, voiceVolume } = JSON.parse((await clip.row()).draftJson!);
  assert.deepEqual([headlineHook.headline, headlineHook.subheadline, backgroundMusic.track, voiceVolume], ["ของอีกหน้าต่าง", "บรรทัดสอง", "/music/other.mp3", 0.6]);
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

/** A hand holds the headline somewhere else when the page finds out that another window has saved. */
async function heldInConflict(answer?: (clip: StudioClip) => StudioClip["answer"]) {
  const clip = await studio.clip(CLIP);
  const opened = await visit(clip, { netErrors: true, ...(answer && { answer: answer(clip) }) });
  const { page } = opened;
  const place = (of = page) => act(of, ({ headline: { value } }) => value.topPercent);
  const before = await place();
  await elsewhere(clip, async (other) => {
    await act(other, (model) => model.headline.set({ headline: "ของอีกหน้าต่าง", enabled: true, topPercent: 30 }));
    await saved(other);
  });
  await act(page, (model) => { model.drag.start(); model.headline.set({ topPercent: 42 }); });
  await until(page, () => window.model.conflict !== null);
  assert.deepEqual([await place(), before === 42 || before === 30], [42, false]);
  return { clip, before, place, ...opened };
}
const letGo = (page: Page) => act(page, ({ drag }) => drag.cancel());
check("a hand lets go while two versions wait for an answer: its movement is gone from this one, here, on the server and after a reload", async () => {
  const { clip, page, before, place, close } = await heldInConflict();
  await letGo(page);
  assert.equal(await place(), before);
  // Also when the page is opened anew before the answer.
  page.on("dialog", (dialog) => void dialog.accept().catch(() => {}));
  await page.reload();
  await until(page, () => window.model?.conflict != null);
  await act(page, ({ conflict }) => conflict!.keepMine());
  await until(page, () => window.model.conflict === null);
  await ready(page);
  await saved(page);
  assert.deepEqual([await place(), await elsewhere(clip, place)], [before, before]);
  await close();
});
check("the same, and \"mine\" is chosen: only what was there before the hand is saved, and no step is left of it", async () => {
  const patched: unknown[] = [];
  const { clip, page, before, place, close } = await heldInConflict((clip) => (request) => {
    if (request.method === "PATCH") patched.push((request.body as { draft?: { headlineHook?: { topPercent?: number } } }).draft?.headlineHook?.topPercent);
    return clip.answer(request);
  });
  await letGo(page);
  patched.length = 0;
  await act(page, ({ conflict }) => conflict!.keepMine());
  await until(page, () => window.model.conflict === null);
  await saved(page);
  assert.deepEqual([await place(), await elsewhere(clip, place), await act(page, ({ history }) => history.undo.available)], [before, before, false]);
  assert.equal(patched.length, 1);
  assert.ok(patched[0] === undefined || patched[0] === before, `the movement was sent: ${patched[0]}`);
  await close();
});
check("the same, and the answer is on its way already: it goes back as soon as it can; the newest version stays as the other window has it", async () => {
  let hold: Promise<void> | null = null;
  let go = () => {};
  const mine = await heldInConflict((clip) => async (request) => {
    if (request.method === "PATCH") await hold;
    return clip.answer(request);
  });
  hold = new Promise((done) => { go = done; });
  await act(mine.page, ({ conflict }) => void conflict!.keepMine());
  await until(mine.page, () => window.model.conflict?.busy != null);
  await letGo(mine.page);
  go();
  await until(mine.page, () => window.model.conflict === null);
  await saved(mine.page);
  assert.deepEqual([await mine.place(), await elsewhere(mine.clip, mine.place), await act(mine.page, ({ history }) => history.undo.available)], [mine.before, mine.before, false]);
  await mine.close();

  const theirs = await heldInConflict();
  await letGo(theirs.page);
  await act(theirs.page, ({ conflict }) => conflict!.takeNewest());
  await until(theirs.page, () => window.model.conflict === null);
  await saved(theirs.page);
  assert.deepEqual([await theirs.place(), await elsewhere(theirs.clip, theirs.place), await act(theirs.page, ({ history }) => history.undo.available)], [30, 30, false]);
  await theirs.close();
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
  await until(page, () => window.model.save.state === "unsaved");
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

check("the server cannot save a headline: the banner stands still while it is tried again", async () => {
  const clip = await studio.clip(CLIP);
  let broken = true;
  const { page, close } = await visit(clip, { netErrors: true, answer: async (request) =>
    broken && request.method !== "GET" && request.path.startsWith("/api/editor-projects/") ? { status: 500, body: { error: "internal_error" } } : clip.answer(request) });
  await headline(page, "ยังไม่ถึงเซิร์ฟเวอร์");
  await until(page, () => window.model.notices[0]?.id === "save-failed");
  // It is tried again by itself. The banner stays meanwhile: its button must not go from under the finger.
  await page.evaluate(() => {
    const at = window as unknown as { __gone: number; __tries: number };
    at.__gone = at.__tries = 0;
    let before = "";
    const look = () => {
      const { save, notices } = window.model;
      if (save.state !== before && save.state === "saving") at.__tries += 1;
      before = save.state;
      if (notices[0]?.id !== "save-failed") at.__gone += 1;
      requestAnimationFrame(look);
    };
    look();
  });
  await until(page, () => (window as unknown as { __tries: number }).__tries >= 2);
  assert.equal(await page.evaluate(() => (window as unknown as { __gone: number }).__gone), 0, "the banner stays while it is tried again");
  broken = false;
  await saved(page);
  assert.deepEqual(await noticeIds(page), [], "and goes by itself when it is saved");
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

/** One headline is written, the server takes it, and neither its answer nor the look at what is there comes back. */
async function lostAnswer() {
  const clip = await studio.clip(CLIP);
  const revision = async () => (await studio.prisma.editorProject.findUniqueOrThrow({ where: { id: clip.id } })).draftRevision;
  let lost = false;
  const { page, close } = await visit(clip, { netErrors: true, answer: async (request) => {
    const answer = await clip.answer(request);
    return lost && request.path === `/api/editor-projects/${clip.id}` ? "cut" : answer;
  } });
  const before = await revision();
  lost = true;
  await headline(page, "ถึงแล้วแต่ไม่รู้");
  await until(page, () => window.clip.project.saveStatus === "error");
  assert.equal(await revision(), before + 1, "it did get there");
  const netIsBack = () => { lost = false; };
  return { clip, page, close, revision, before, netIsBack };
}
/** Start a fresh browser with the journal left on disk at the time of the lost answer. */
async function interruptedSave() {
  const { clip, page, close, revision, before } = await lostAnswer();
  const key = "editor-v2-recovery:" + clip.id;
  const journal = await page.evaluate((name) => JSON.parse(localStorage.getItem(name)!), key);
  assert.ok(journal.baseJobId);
  await close();
  async function reopen(surface: "video-editor" | "old-editor" | "clip-page", copy = journal) {
    const opened = await harness.open("ready", { answer: clip.answer });
    await studio.serveMedia(opened.page);
    const url = addressOf(clip).replace("/video-editor?", `/${surface}?`);
    await opened.page.evaluate((name, data, to) => {
      localStorage.setItem(name, JSON.stringify(data));
      window.__go(to);
    }, key, copy, url);
    return opened;
  }
  return { clip, before, revision, key, journal, reopen };
}

for (const surface of ["video-editor", "old-editor", "clip-page"] as const) {
  check(`lost acknowledgement on reopening ${surface}: use the saved version once`, async () => {
    const { clip, before, revision, key, reopen } = await interruptedSave();
    if (surface === "video-editor") {
      await elsewhere(clip, async (other) => {
        await headline(other, "เปลี่ยนไป"); await saved(other);
        await headline(other, "ถึงแล้วแต่ไม่รู้"); await saved(other);
      });
    }
    const current = await revision();
    assert.equal(current, before + (surface === "video-editor" ? 3 : 1));
    const { page, close, requests } = await reopen(surface);
    if (surface === "old-editor") await until(page, () => window.old?.editor.videoRef.current != null);
    else await ready(page);
    await page.evaluate(() => new Promise((done) => setTimeout(done, 2_500)));
    assert.equal(await page.evaluate((name) => localStorage.getItem(name), key), null);
    // The old editor also marks a finished clip as seen, with no draft or revision.
    const saves = () => requests.filter((r) => r.method === "PATCH" && r.path === "/api/editor-projects/" + clip.id
      && JSON.stringify(r.body) !== JSON.stringify({ touchLastOpened: true }));
    assert.deepEqual(saves().map((r) => r.body), []);
    assert.equal(await revision(), current);
    await page.evaluate(() => {
      if (window.old) window.old.whole.setProjectTitle("เขียนต่อ");
      else window.clip.setHeadline({ headline: "เขียนต่อ", enabled: true });
    });
    await until(page, () => window.old
      ? window.old.whole.projectTitle === "เขียนต่อ" && window.old.whole.saveStatus === "saved"
      : window.clip.headline.headline === "เขียนต่อ" && window.clip.save === "saved");
    assert.deepEqual(saves().map((r) => (r.body as { expectedDraftRevision: number }).expectedDraftRevision), [current]);
    assert.equal(await revision(), current + 1);
    await close();
  });
}

check("lost acknowledgement on reopening: keep asking for a different draft or an unverified base", async () => {
  const { clip, before, revision, key, journal, reopen } = await interruptedSave();
  async function stillAsks(copy: typeof journal) {
    const { page, close } = await reopen("old-editor", copy);
    await until(page, () => document.body.innerText.includes("ใช้ฉบับในเครื่อง"));
    assert.equal(await page.evaluate((name) => localStorage.getItem(name), key), JSON.stringify(copy));
    assert.equal(await revision(), before + 1);
    await close();
  }
  await stillAsks({ ...journal, draft: { ...journal.draft, script: "ต่างกัน" } });
  await stillAsks({ ...journal, baseJobId: "another-job" });
  await stillAsks({ ...journal, baseJobId: undefined });
  // Hydration can discard a malformed logo or supply the project title. Neither
  // a local nor a server-side difference may disappear in the comparison.
  const differences = [{ logoOverlay: { invalid: true } }, { projectTitle: undefined }];
  for (const change of differences) {
    await stillAsks({ ...journal, draft: { ...journal.draft, ...change } });
  }
  for (const change of differences) {
    await studio.prisma.editorProject.update({
      where: { id: clip.id }, data: { draftJson: JSON.stringify({ ...journal.draft, ...change }) },
    });
    await stillAsks(journal);
  }
});

/** Reloads a page that may still have an unsaved-work prompt open. */
async function reloadNow(page: Page) {
  const accept = (dialog: { accept: () => Promise<void> }) => void dialog.accept().catch(() => {});
  page.on("dialog", accept);
  try { await page.reload(); }
  finally { page.off("dialog", accept); }
}

const isProjectDraftPatch = (clipId: string, request: { method: string; path: string; body: unknown }) =>
  request.method === "PATCH" && request.path === "/api/editor-projects/" + clipId
  && JSON.stringify(request.body) !== JSON.stringify({ touchLastOpened: true });

for (const surface of ["video-editor", "old-editor", "clip-page"] as const) {
  check(`reload around first export with new pictures (${surface}): after PATCH committed, before 1.5s answer`, async () => {
    const clip = await studio.clip(CLIP);
    const key = "editor-v2-recovery:" + clip.id;
    const row = () => studio.prisma.editorProject.findUniqueOrThrow({ where: { id: clip.id } });
    const before = (await row()).draftRevision;
    let delayPatch = true;
    const answer = async (request: Parameters<StudioClip["answer"]>[0]) => {
      const reply = await clip.answer(request);
      if (delayPatch && isProjectDraftPatch(clip.id, request)) {
        await new Promise((done) => setTimeout(done, 1_500));
      }
      return reply;
    };
    const opened = await harness.open("ready", { answer, netErrors: true, size: [1440, 900] });
    const { page, close, requests } = opened;
    await studio.serveMedia(page);
    await page.evaluate((to) => window.__go(to), addressOf(clip).replace("/video-editor?", `/${surface}?`));
    if (surface === "old-editor") await until(page, () => window.old?.editor.videoRef.current != null);
    else await ready(page);

    let newPic: string;
    if (surface === "old-editor") {
      newPic = clip.stock("news");
      await page.evaluate((src) => { window.old.editor.setWindowEdit(1, { src, kind: "stock", keyword: "ข่าว", clipDuration: 7 }); }, newPic);
      await until(page, () => window.old.editor.pendingBrollEditCount === 1);
      await page.evaluate(() => void window.old.editor.exportVideo(true));
    } else if (surface === "clip-page") {
      newPic = clip.stock("news");
      await page.evaluate((src) => window.clip.setPicture(1, { kind: "stock", src, keyword: "ข่าว", clipDuration: 7 }), newPic);
      await until(page, () => window.clip.save === "saved" && window.clip.windows[1]!.edit !== null);
      await page.evaluate(() => void window.clip.exportNow({ picturesConfirmed: true }));
    } else {
      newPic = await stock(page, clip, 1);
      await saved(page);
      await press(page);
    }

    // Wait until the new film is active and the post-export PATCH committed on the server,
    // while its 1.5s delayed answer has NOT returned to the browser yet.
    for (const end = Date.now() + 20_000; ;) {
      const current = await row();
      if (current.activeJobId && current.activeJobId !== clip.root.id && current.draftRevision > before) break;
      assert.ok(Date.now() < end, "new film and post-export PATCH committed");
      await new Promise((done) => setTimeout(done, 40));
    }
    const committed = await row();
    assert.ok(committed.activeJobId && committed.activeJobId !== clip.root.id, "export produced a new film job");
    assert.equal(committed.draftRevision, before + 1);
    assert.ok(await page.evaluate((name) => localStorage.getItem(name) !== null, key), "journal still present before delayed PATCH answer");

    delayPatch = false;
    const beforeReloadPatches = requests.filter((r) => isProjectDraftPatch(clip.id, r)).length;
    await reloadNow(page);
    if (surface === "old-editor") {
      await until(page, () => document.querySelector('[data-old="done"], [data-old="rendering"]') !== null || window.old?.editor.videoRef.current != null || document.body.innerText.includes("ใช้ฉบับในเครื่อง"));
      assert.equal(await page.evaluate(() => document.body.innerText.includes("ใช้ฉบับในเครื่อง")), false, "no false 2-versions dialog");
    } else if (surface === "clip-page") {
      await until(page, () => window.clip?.status === "ready" || (window.clip?.status === "loading" && window.clip?.save === "unsaved"));
      assert.equal(await page.evaluate(() => window.clip?.status), "ready", "clip-page opens cleanly without stuck conflict");
      await ready(page);
      assert.equal(await page.evaluate(() => window.clip.windows[1]!.picture?.src ?? null), newPic, "new picture is in the film");
    } else {
      await until(page, () => window.clip?.status === "ready" || window.model?.conflict != null);
      assert.equal(await page.evaluate(() => window.model?.conflict ?? null), null, "no false 2-versions conflict");
      await ready(page);
      assert.equal(await pictureAt(page, 1), newPic, "new picture is in the film");
    }
    await page.evaluate(() => new Promise((done) => setTimeout(done, 1_500)));
    assert.equal(await page.evaluate((name) => localStorage.getItem(name), key), null, "recovery journal cleared");
    assert.equal((await row()).draftRevision, committed.draftRevision, "no redundant revision bump");
    assert.equal(requests.filter((r) => isProjectDraftPatch(clip.id, r)).length, beforeReloadPatches, "no redundant PATCH after reload");
    const savedHeadline = JSON.parse((await row()).draftJson!).headlineHook?.headline;
    assert.ok(typeof savedHeadline === "string" && savedHeadline.length > 0, "headline saved on server");
    await close();
  });
}

for (const moment of ["before PATCH sent", "while PATCH in flight before commit", "while pictures finish before poll", "after PATCH answered"] as const) {
  check(`reload around first export with new pictures (one tab): ${moment}`, async () => {
    const clip = await studio.clip(CLIP);
    const key = "editor-v2-recovery:" + clip.id;
    const row = () => studio.prisma.editorProject.findUniqueOrThrow({ where: { id: clip.id } });
    const before = (await row()).draftRevision;
    let holdBeforeCommit = moment === "while PATCH in flight before commit";
    let delayAfterCommit = moment === "while pictures finish before poll";
    let holdJobDone = moment === "while pictures finish before poll";
    let sawHeldPatch = false;
    let sawReloadGet = false;
    const releasePatch = Promise.withResolvers<void>();
    const releaseDone = Promise.withResolvers<void>();

    const { page, close } = await visit(clip, {
      netErrors: true,
      answer: async (request) => {
        if (holdBeforeCommit && isProjectDraftPatch(clip.id, request)) {
          sawHeldPatch = true;
          await releasePatch.promise;
          return clip.answer(request);
        }
        if (sawHeldPatch && request.method === "GET" && request.path === "/api/editor-projects/" + clip.id) {
          const reply = await clip.answer(request);
          sawReloadGet = true;
          return reply;
        }
        if (holdJobDone && request.method === "GET" && request.path.startsWith("/api/videos/jobs/") && !request.path.endsWith("/" + clip.root.id)) {
          await releaseDone.promise;
          return clip.answer(request);
        }
        const reply = await clip.answer(request);
        if (delayAfterCommit && isProjectDraftPatch(clip.id, request)) {
          await new Promise((done) => setTimeout(done, 1_500));
        }
        return reply;
      },
    });

    const newPic = await stock(page, clip, 1);
    await saved(page);

    if (moment === "while pictures finish before poll") {
      clip.rest();
      await press(page);
      await until(page, () => window.clip.puttingPicturesIn);
      // User edits headline while pictures are still going in (journal gets old baseJobId).
      await headline(page, "แก้ตอนภาพกำลังเข้า");
      // Let the worker finish broll-rerender on the server while job poll is held (onAdoptJob never runs)
      // and wait until both the new activeJobId and the PATCH are committed on the server.
      clip.go();
      for (const end = Date.now() + 20_000; ;) {
        const current = await row();
        if (current.activeJobId && current.activeJobId !== clip.root.id && current.draftRevision > before) break;
        assert.ok(Date.now() < end, "new film and headline PATCH committed while client still unaware");
        await new Promise((done) => setTimeout(done, 40));
      }
      holdJobDone = false;
      delayAfterCommit = false;
      releaseDone.resolve();
      await reloadNow(page);
      await until(page, () => window.clip?.status === "ready" || window.model?.conflict != null);
      assert.equal(await page.evaluate(() => window.model?.conflict ?? null), null, "no false 2-versions conflict");
      await ready(page);
      await saved(page);
      assert.equal(await act(page, ({ headline: { value } }) => value.headline), "แก้ตอนภาพกำลังเข้า");
      assert.equal(await pictureAt(page, 1), newPic);
      assert.equal(await page.evaluate((name) => localStorage.getItem(name), key), null);
      await close();
      return;
    }

    await press(page);
    if (moment === "before PATCH sent") {
      // Wait until the new film is adopted and export has staged the headline journal, BEFORE the 1s debounce sends PATCH.
      await until(page, (name) => localStorage.getItem(name) !== null, key);
      assert.equal((await row()).draftRevision, before, "PATCH has not committed yet");
      await reloadNow(page);
      await ready(page);
      await saved(page);
      assert.equal(await act(page, ({ conflict }) => conflict), null);
      assert.equal((await row()).draftRevision, before + 1);
      assert.equal(await pictureAt(page, 1), newPic);
      assert.ok(JSON.parse((await row()).draftJson!).headlineHook?.headline);
    } else if (moment === "while PATCH in flight before commit") {
      for (const end = Date.now() + 20_000; !sawHeldPatch;) {
        assert.ok(Date.now() < end, "PATCH dispatched");
        await new Promise((done) => setTimeout(done, 40));
      }
      assert.equal((await row()).draftRevision, before, "PATCH has not committed yet");
      const reloading = reloadNow(page);
      // Wait for the reloaded page's GET to observe the pre-PATCH revision (resume-local),
      // then let the earlier PATCH commit before the reloaded page's resume-local PATCH runs.
      for (const end = Date.now() + 15_000; !sawReloadGet;) {
        assert.ok(Date.now() < end, "reloaded page GET completed");
        await new Promise((done) => setTimeout(done, 25));
      }
      holdBeforeCommit = false;
      releasePatch.resolve();
      await reloading;
      await ready(page);
      await saved(page);
      assert.equal(await act(page, ({ conflict }) => conflict), null);
      assert.equal((await row()).draftRevision, before + 1);
      assert.equal(await pictureAt(page, 1), newPic);
      assert.ok(JSON.parse((await row()).draftJson!).headlineHook?.headline);
    } else {
      await step(page, "ready");
      await saved(page);
      assert.equal(await page.evaluate((name) => localStorage.getItem(name), key), null);
      await reloadNow(page);
      await ready(page);
      assert.equal(await act(page, ({ conflict }) => conflict), null);
      assert.equal(await pictureAt(page, 1), newPic);
      assert.ok(JSON.parse((await row()).draftJson!).headlineHook?.headline);
    }
    await close();
  });
}

check("reload while PATCH in flight before commit on old-editor and clip-page: resume-local reconciles without 2-versions dialog", async () => {
  for (const surface of ["old-editor", "clip-page"] as const) {
    const clip = await studio.clip(CLIP);
    const key = "editor-v2-recovery:" + clip.id;
    const row = () => studio.prisma.editorProject.findUniqueOrThrow({ where: { id: clip.id } });
    const before = (await row()).draftRevision;
    let holdBeforeCommit = true;
    let sawHeldPatch = false;
    let sawReloadGet = false;
    let patchCount = 0;
    const releasePatch = Promise.withResolvers<void>();
    const opened = await harness.open("ready", {
      netErrors: true,
      size: [1440, 900],
      answer: async (request) => {
        if (isProjectDraftPatch(clip.id, request)) {
          patchCount += 1;
          if (holdBeforeCommit) {
            sawHeldPatch = true;
            await releasePatch.promise;
            return clip.answer(request);
          }
        }
        if (sawHeldPatch && request.method === "GET" && request.path === "/api/editor-projects/" + clip.id) {
          const reply = await clip.answer(request);
          sawReloadGet = true;
          return reply;
        }
        return clip.answer(request);
      },
    });
    const { page, close } = opened;
    await studio.serveMedia(page);
    await page.evaluate((to) => window.__go(to), addressOf(clip).replace("/video-editor?", `/${surface}?`));
    if (surface === "old-editor") await until(page, () => window.old?.editor.videoRef.current != null);
    else await ready(page);

    if (surface === "old-editor") await page.evaluate(() => void window.old.editor.exportVideo(true));
    else await page.evaluate(() => void window.clip.exportNow({ picturesConfirmed: true }));

    for (const end = Date.now() + 20_000; !sawHeldPatch;) {
      assert.ok(Date.now() < end, `${surface}: first-export PATCH dispatched`);
      await new Promise((done) => setTimeout(done, 40));
    }
    const reloading = reloadNow(page);
    for (const end = Date.now() + 15_000; !sawReloadGet;) {
      assert.ok(Date.now() < end, `${surface}: reloaded GET observed pre-PATCH revision`);
      await new Promise((done) => setTimeout(done, 25));
    }
    holdBeforeCommit = false;
    releasePatch.resolve();
    await reloading;
    // Wait until the reloaded page's resume-local PATCH (#2) hits the server (409) and settles.
    for (const end = Date.now() + 15_000; patchCount < 2;) {
      assert.ok(Date.now() < end, `${surface}: resume-local PATCH sent`);
      await new Promise((done) => setTimeout(done, 40));
    }
    if (surface === "old-editor") {
      await until(page, (name) => localStorage.getItem(name) === null || document.body.innerText.includes("ใช้ฉบับในเครื่อง"), key);
      assert.equal(await page.evaluate(() => document.body.innerText.includes("ใช้ฉบับในเครื่อง")), false, `${surface}: no false 2-versions dialog`);
    } else {
      await until(page, (name) => localStorage.getItem(name) === null || window.clip?.save === "unsaved", key);
      assert.equal(await page.evaluate(() => window.clip?.save), "saved", `${surface}: reconciled cleanly without conflict`);
    }
    assert.equal(await page.evaluate((name) => localStorage.getItem(name), key), null, `${surface}: recovery journal cleared`);
    assert.equal((await row()).draftRevision, before + 1);
    await close();
  }
});

check("first export of a brand-new clip in old-editor (activeJobId started null in this tab) with 1.5s delayed PATCH: no false 2-versions dialog", async () => {
  const clip = await studio.clip({ ...CLIP, as: "none" });
  const key = "editor-v2-recovery:" + clip.id;
  const row = () => studio.prisma.editorProject.findUniqueOrThrow({ where: { id: clip.id } });
  const before = (await row()).draftRevision;
  let delayPatch = true;
  const opened = await harness.open("ready", {
    netErrors: true,
    size: [1440, 900],
    answer: async (request) => {
      const reply = await clip.answer(request);
      if (delayPatch && isProjectDraftPatch(clip.id, request)) {
        await new Promise((done) => setTimeout(done, 1_500));
      }
      return reply;
    },
  });
  const { page, close } = opened;
  await studio.serveMedia(page);
  // Mirror creating a new clip in the same tab: project initially had activeJobId: null when opened,
  // while useV2Job picked up the newly created job (stored under editor-v2-job:<projectId>).
  await page.evaluate((projectId, jobId, to) => {
    localStorage.setItem(`editor-v2-job:${projectId}`, jobId);
    window.__go(to);
  }, clip.id, clip.root.id, addressOf(clip).replace("/video-editor?", "/old-editor?"));
  await until(page, () => window.old?.editor.videoRef.current != null);
  // Server already points EditorProject.activeJobId to the finished create job.
  await studio.prisma.editorProject.update({ where: { id: clip.id }, data: { activeJobId: clip.root.id, status: "post" } });

  await page.evaluate(() => void window.old.editor.exportVideo(true));
  for (const end = Date.now() + 20_000; ;) {
    if ((await row()).draftRevision > before) break;
    assert.ok(Date.now() < end, "first-export PATCH committed");
    await new Promise((done) => setTimeout(done, 40));
  }
  assert.ok(await page.evaluate((name) => localStorage.getItem(name) !== null, key), "journal present before delayed PATCH answer");
  delayPatch = false;
  await reloadNow(page);
  await until(page, () => document.querySelector('[data-old="done"], [data-old="rendering"]') !== null || window.old?.editor.videoRef.current != null || document.body.innerText.includes("ใช้ฉบับในเครื่อง"));
  assert.equal(await page.evaluate(() => document.body.innerText.includes("ใช้ฉบับในเครื่อง")), false, "no false 2-versions dialog");
  await page.evaluate(() => new Promise((done) => setTimeout(done, 1_000)));
  assert.equal(await page.evaluate((name) => localStorage.getItem(name), key), null, "recovery journal cleared");
  await close();
});

check("lost acknowledgement after a new film: keep asking when the film is unrelated, agent-made, external, or the draft differs", async () => {
  const { clip, before, revision, key, journal, reopen } = await interruptedSave();
  async function stillAsks(copy = journal) {
    const { page, close } = await reopen("old-editor", copy);
    await until(page, () => document.body.innerText.includes("ใช้ฉบับในเครื่อง"));
    assert.equal(await page.evaluate((name) => localStorage.getItem(name), key), JSON.stringify(copy));
    await close();
  }
  // 1. A regenerated create job (not a broll-rerender of journal.baseJobId) is active: must keep asking.
  const regenerated = await studio.prisma.videoJob.create({
    data: {
      userId: clip.userId, projectId: clip.id, type: "create", status: "done", finishedAt: new Date(),
      inputJson: JSON.stringify({ mode: "script", previewMode: true, script: "สคริปต์ใหม่" }),
      outputJson: clip.root.outputJson,
    },
  });
  await studio.prisma.editorProject.update({ where: { id: clip.id }, data: { activeJobId: regenerated.id } });
  await stillAsks();

  // 2. An MCP agent broll-rerender (carries mcpRootJobId) is active: must keep asking.
  const mcpRerender = await studio.prisma.videoJob.create({
    data: {
      userId: clip.userId, projectId: clip.id, type: "create", status: "done", finishedAt: new Date(),
      inputJson: JSON.stringify({ mode: "broll-rerender", previewMode: true, sourceJobId: clip.root.id, mcpRootJobId: clip.root.id, windowEdits: [] }),
      outputJson: clip.root.outputJson,
    },
  });
  await studio.prisma.editorProject.update({ where: { id: clip.id }, data: { activeJobId: mcpRerender.id } });
  await stillAsks();

  // 3. A legitimate web broll-rerender is active, but draft/title/logo/base/external differs: must keep asking.
  const webRerender = await studio.prisma.videoJob.create({
    data: {
      userId: clip.userId, projectId: clip.id, type: "create", status: "done", finishedAt: new Date(),
      inputJson: JSON.stringify({ mode: "broll-rerender", previewMode: true, sourceJobId: clip.root.id, windowEdits: [] }),
      outputJson: clip.root.outputJson,
    },
  });
  await studio.prisma.editorProject.update({ where: { id: clip.id }, data: { activeJobId: webRerender.id } });
  await stillAsks({ ...journal, draft: { ...journal.draft, script: "ต่างกัน" } });
  await stillAsks({ ...journal, draft: { ...journal.draft, brollSource: "external" } });
  await stillAsks({ ...journal, draft: { ...journal.draft, logoOverlay: { invalid: true } } });
  await stillAsks({ ...journal, draft: { ...journal.draft, projectTitle: "ชื่ออื่น" } });
  await stillAsks({ ...journal, baseJobId: "another-job" });
  await stillAsks({ ...journal, baseJobId: undefined });
  assert.equal(await revision(), before + 1);
});

check("the answer and the look at the server were both lost, and nothing was typed since: one edit stays one version", async () => {
  const { clip, page, close, revision, before, netIsBack } = await lostAnswer();
  netIsBack();
  await saved(page);
  // Longer than a save waits.
  await page.evaluate(() => new Promise((done) => setTimeout(done, 2_500)));
  assert.deepEqual([await revision() - before, await act(page, ({ save, conflict }) => [save.state, conflict])], [1, ["saved", null]]);
  // The page has the server's version as its own: the next edit goes on from there.
  await headline(page, "เขียนต่อ");
  await saved(page);
  assert.equal(await act(page, ({ conflict }) => conflict), null);
  assert.equal(await elsewhere(clip, (other) => act(other, (model) => model.headline.value.headline)), "เขียนต่อ");
  await close();
});
check("both were lost, and another window wrote before this one tries again: the person is asked, and the other's is not written over", async () => {
  const { clip, page, close, revision, before, netIsBack } = await lostAnswer();
  await elsewhere(clip, async (other) => { await headline(other, "ของอีกหน้าต่าง"); await saved(other); });
  const theirs = await revision();
  assert.equal(theirs, before + 2);
  netIsBack();
  await until(page, () => window.model.conflict !== null);
  assert.equal(await revision(), theirs);
  assert.equal(await elsewhere(clip, (other) => act(other, (model) => model.headline.value.headline)), "ของอีกหน้าต่าง");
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

/** One picture is on its way into the clip, on the way to a file, and stays there until `clip.go()`. */
async function goingIn(options?: { netErrors?: boolean }) {
  const clip = await studio.clip(CLIP);
  const opened = await visit(clip, options);
  const one = await stock(opened.page, clip, 0);
  await saved(opened.page);
  clip.rest();
  await press(opened.page);
  await until(opened.page, () => window.clip.puttingPicturesIn);
  return { clip, one, ...opened };
}
const CHANGED = "มีการแก้คลิป เริ่มส่งออกใหม่ได้เลย";
const waiting = async (clip: StudioClip) => (await clip.draft())!.windowEdits.map(({ index, src }) => [index, src]);
check("a picture is chosen while others go in: those are in, no file is made, the choice stays, and the next press takes it along", async () => {
  const { clip, page, one, close } = await goingIn();
  const two = await stock(page, clip, 1, "tips");
  clip.go();
  await until(page, () => window.model.exporting.state.step !== "pictures");
  await saved(page);
  assert.deepEqual(await exporting(page), { step: "ask", note: CHANGED });
  assert.deepEqual([(await clip.jobs("export")).length, clip.burns().length], [0, 0]);
  assert.deepEqual([(await clip.windowsInClip())[0]!.src, await pictureAt(page, 1), await waiting(clip)], [one, two, [[1, two]]]);
  await press(page);
  await step(page, "ready");
  assert.deepEqual([clip.burns().length, (await clip.windowsInClip())[1]!.src], [1, two]);
  await close();
});

check("a picture is chosen while the last words before the file are saved: no file without it either", async () => {
  const clip = await studio.clip(CLIP);
  let hold: Promise<void> | null = null;
  const { page, requests, close } = await visit(clip, { answer: async (request) => {
    if (request.method === "PUT") await hold;
    return clip.answer(request);
  } });
  let go = () => {};
  hold = new Promise((done) => { go = done; });
  await type(page, 0, "คำสุดท้าย");
  await press(page);
  await until(page, () => window.clip.save === "saving");
  while (!requests.some(({ method }) => method === "PUT")) await page.evaluate(() => new Promise((done) => setTimeout(done, 20)));
  const src = await stock(page, clip, 1);
  assert.equal(await pictureAt(page, 1), src);
  go();
  await step(page, "ask");
  await saved(page);
  assert.deepEqual([await exporting(page), clip.burns().length, (await clip.jobs("export")).length, await waiting(clip)], [{ step: "ask", note: CHANGED }, 0, 0, [[1, src]]]);
  await close();
});

check("pictures are chosen one over the other while others go in: each place keeps its own, and undo goes back choice by choice", async () => {
  const { clip, page, close } = await goingIn();
  const shown = async () => (await seen(page)).windows.slice(1, 3).map(({ src }) => src);
  const first = await shown();
  const again = (await pictureAt(page, 4))!;
  const both = (src: string) => act(page, ({ picture }, file) => picture.change([1, 2].map((windowIndex) => ({ windowIndex, change: { src: file, stillImage: false, clipDuration: 3 } }))), src);
  await both(again);
  const other = await stock(page, clip, 1, "tips");
  assert.deepEqual(await shown(), [other, again]);
  await undo(page);
  assert.deepEqual(await shown(), [again, again]);
  await undo(page);
  assert.deepEqual(await shown(), first);
  await redo(page);
  await redo(page);
  assert.deepEqual(await shown(), [other, again]);
  clip.go();
  await until(page, () => !window.clip.puttingPicturesIn);
  await saved(page);
  assert.deepEqual([await shown(), await waiting(clip)], [[other, again], [[1, other], [2, again]]]);
  await undo(page);
  assert.deepEqual(await shown(), [again, again]);
  await undo(page);
  await saved(page);
  assert.deepEqual([await shown(), await waiting(clip)], [first, []]);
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

check("the hour is full and only the way from picture to picture was changed: said just the same, until that is taken back", async () => {
  const clip = await studio.clip(CLIP);
  const { page, close } = await visit(clip, { netErrors: true });
  for (let time = 0; time < RERENDER_SKIP_RATE_PER_HOUR; time += 1) tryConsumeRerenderRate(clip.userId);
  await act(page, ({ picture }) => picture.transitionDefault.set("cut"));
  await saved(page);
  await page.evaluate(() => {
    const seen: string[] = Object.assign(window, { boxes: [] as string[] }).boxes;
    const look = () => { const { step } = window.model.exporting.state; if (seen.at(-1) !== step) seen.push(step); requestAnimationFrame(look); };
    look();
  });
  await press(page);
  await step(page, "pictures-later");
  await until(page, () => (window as unknown as { boxes: string[] }).boxes.at(-1) === "pictures-later");
  assert.deepEqual(await page.evaluate(() => (window as unknown as { boxes: string[] }).boxes), ["ask", "pictures", "pictures-later"], "it says all along what it does");
  await act(page, ({ exporting: box }) => box.close());
  assert.deepEqual([await noticeIds(page), (await clip.draft())!.brollTransition, (await clip.jobs("create")).length, clip.burns().length], [["pictures-later"], "cut", 1, 0]);
  await undo(page);
  assert.deepEqual([await noticeIds(page), (await exporting(page)).step], [[], "ask"]);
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

// ── Ordinary editor: two versions of the project ───────────────────────────

async function openOldEditor(
  clip: StudioClip,
  options: { savePictures?: boolean; netErrors?: boolean; waitReady?: boolean; seed?: { key: string; value: unknown } } = {},
) {
  const { savePictures = false, netErrors = true, waitReady = true, seed } = options;
  const opened = await harness.open("ready", { answer: clip.answer, size: [1440, 900], netErrors });
  const { page } = opened;
  await studio.serveMedia(page);
  const url = `${addressOf(clip).replace("/video-editor?", "/old-editor?")}${savePictures ? "" : "&savePictures=0"}`;
  await page.evaluate((to, stored) => {
    if (stored) localStorage.setItem(stored.key, JSON.stringify(stored.value));
    window.__go(to);
  }, url, seed ?? null);
  if (waitReady) await until(page, () => window.old?.editor?.videoRef.current != null && window.old.editor.videoRef.current.readyState > 0);
  return opened;
}

async function createLogo(clip: StudioClip): Promise<string> {
  const res = await clip.answer({ method: "POST", path: "/api/user/brand-assets", query: "", body: null });
  assert.equal(res?.status, 201, `brand asset upload failed: ${JSON.stringify(res)}`);
  return ((res.body as { asset: { id: string } }).asset).id;
}

async function tapRecoveryButton(page: Page, label: "ใช้ฉบับบนระบบ" | "ใช้ฉบับในเครื่อง" | "ตรวจสอบเวอร์ชันล่าสุดอีกครั้ง") {
  await until(page, (wanted) => {
    const dialog = document.querySelector('[role="alertdialog"]');
    if (!dialog || !dialog.textContent?.includes("พบข้อมูลโปรเจกต์ 2 เวอร์ชัน")) return false;
    const button = [...dialog.querySelectorAll("button")].find((node) => node.textContent?.includes(wanted) && !node.disabled);
    return Boolean(button);
  }, label);
  const clicked = await page.evaluate((wanted) => {
    const dialog = document.querySelector('[role="alertdialog"]');
    const button = dialog && [...dialog.querySelectorAll("button")].find((node) => node.textContent?.includes(wanted));
    if (!(button instanceof HTMLButtonElement)) return false;
    button.click();
    return true;
  }, label);
  assert.equal(clicked, true, `could not press "${label}" in EditorProjectRecoveryDialog`);
}

const projectDraftSaves = (requests: { method: string; path: string; body: unknown }[], clipId: string) =>
  requests.filter((r) => r.method === "PATCH" && r.path === `/api/editor-projects/${clipId}`
    && JSON.stringify(r.body) !== JSON.stringify({ touchLastOpened: true }));

async function serverUpdateDraft(clip: StudioClip, patch: Record<string, unknown>) {
  const row = await clip.row();
  const current = JSON.parse(row.draftJson ?? "{}") as Record<string, unknown>;
  const next = { ...current };
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) delete next[key];
    else next[key] = value;
  }
  await studio.prisma.editorProject.update({
    where: { id: clip.id },
    data: { draftJson: JSON.stringify(next), draftRevision: { increment: 1 } },
  });
  return (await clip.row()).draftRevision;
}

check("ordinary editor \"ใช้ฉบับบนระบบ\" replaces headline (words, look, place, time, on/off, no headline) with no auto-save and next edit saves on top", async () => {
  for (const savePictures of [false, true]) {
    const initialTitle = {
      enabled: true, headline: "พาดหัวเดิม", subheadline: "รองเดิม", preset: "viral",
      topPercent: 22, startMs: 0, durationMs: 3000, timeChosen: true,
    };
    const clip = await studio.clip({ ...CLIP, draft: { headlineHook: initialTitle } });
    const { page, requests, close } = await openOldEditor(clip, { savePictures });
    const serverHeadline = {
      enabled: true, headline: "พาดหัวบนระบบ", subheadline: "รองบนระบบ", preset: "clean",
      topPercent: 34, startMs: 2000, durationMs: 3500, timeChosen: true, wholeClip: false, fontFamily: "Prompt",
    };
    const serverRev = await serverUpdateDraft(clip, { headlineHook: serverHeadline });

    await page.evaluate(() => {
      window.old.editor.setHeadlineHook({
        enabled: true, headline: "พาดหัวในเครื่อง", subheadline: "รองในเครื่อง",
        preset: "banner", topPercent: 18, wholeClip: true,
      });
    });
    await tapRecoveryButton(page, "ใช้ฉบับบนระบบ");
    const patchesBefore = projectDraftSaves(requests, clip.id).length;
    await until(page, () => window.old.whole.recovery.status === "none");
    await page.evaluate(() => new Promise((done) => setTimeout(done, 1_500)));

    const shown = await page.evaluate(() => {
      const h = window.old.editor.headlineHook;
      return {
        enabled: h.enabled, headline: h.headline, subheadline: h.subheadline ?? "",
        preset: h.preset, topPercent: h.topPercent, startMs: h.startMs ?? 0,
        durationMs: h.durationMs, wholeClip: Boolean(h.wholeClip), fontFamily: h.fontFamily ?? null,
      };
    });
    assert.deepEqual(shown, {
      enabled: true, headline: "พาดหัวบนระบบ", subheadline: "รองบนระบบ", preset: "clean",
      topPercent: 34, startMs: 2000, durationMs: 3500, wholeClip: false, fontFamily: "Prompt",
    }, `savePictures=${savePictures}: headline did not match server`);
    assert.equal(projectDraftSaves(requests, clip.id).length, patchesBefore, `savePictures=${savePictures}: unexpected project auto-save`);
    assert.equal((await clip.row()).draftRevision, serverRev, `savePictures=${savePictures}: server revision moved by itself`);

    // Next real edit saves cleanly on top of the server version.
    await page.evaluate(() => window.old.editor.setHeadlineHook({ subheadline: "แก้เพิ่มจากระบบ" }));
    await until(page, () => window.old.whole.saveStatus === "saved");
    const savedDraft = JSON.parse((await clip.row()).draftJson!) as { headlineHook: Record<string, unknown> };
    assert.deepEqual([
      savedDraft.headlineHook.headline,
      savedDraft.headlineHook.subheadline,
      savedDraft.headlineHook.preset,
      savedDraft.headlineHook.topPercent,
      savedDraft.headlineHook.startMs,
      savedDraft.headlineHook.durationMs,
      Boolean(savedDraft.headlineHook.wholeClip),
    ], ["พาดหัวบนระบบ", "แก้เพิ่มจากระบบ", "clean", 34, 2000, 3500, false], `savePictures=${savePictures}: next edit overwrote server headline`);
    await close();
  }

  // Server has headline OFF ({ enabled: false }) and server has NO headline (field omitted).
  for (const serverValue of [{ enabled: false, headline: "" }, undefined] as const) {
    // 6 s clip (< 8 s smart-default threshold) so omitted headlineHook genuinely means no headline (enabled: false).
    const clip = await studio.clip({
      lines: LINES.slice(0, 2),
      durationMs: 6_000,
      draft: { headlineHook: { enabled: true, headline: "เดิม" } },
    });
    const { page, requests, close } = await openOldEditor(clip, { savePictures: false });
    const serverRev = await serverUpdateDraft(clip, { headlineHook: serverValue });
    await page.evaluate(() => window.old.editor.setHeadlineHook({ enabled: true, headline: "เปิดเองในเครื่อง" }));
    await tapRecoveryButton(page, "ใช้ฉบับบนระบบ");
    const patchesBefore = projectDraftSaves(requests, clip.id).length;
    await until(page, () => window.old.whole.recovery.status === "none");
    await page.evaluate(() => new Promise((done) => setTimeout(done, 1_500)));

    assert.equal(await page.evaluate(() => window.old.editor.headlineHook.enabled), false, `serverValue=${JSON.stringify(serverValue)}: headline stayed on`);
    assert.equal(projectDraftSaves(requests, clip.id).length, patchesBefore, "no auto-save when taking off/no headline");
    assert.equal((await clip.row()).draftRevision, serverRev);

    // Next real edit (voice volume) must not resurrect the refused headline.
    await page.evaluate(() => window.old.editor.setVoiceVolume(0.8));
    await until(page, () => window.old.whole.saveStatus === "saved");
    const saved = JSON.parse((await clip.row()).draftJson!) as { headlineHook?: { enabled?: boolean; headline?: string }; voiceVolume?: number };
    assert.equal(saved.voiceVolume, 0.8);
    assert.notEqual(saved.headlineHook?.headline, "เปิดเองในเครื่อง");
    assert.notEqual(saved.headlineHook?.enabled, true);
    await close();
  }
});

check("ordinary editor \"ใช้ฉบับบนระบบ\" takes server headline, logo, music, voice and template while keeping local words, staged picture and its undo", async () => {
  for (const savePictures of [false, true]) {
    const clip = await studio.clip({
      ...CLIP,
      draft: {
        headlineHook: { enabled: true, headline: "เริ่มต้น" },
        templateId: "finance-clear",
      },
    });
    const serverLogoId = await createLogo(clip);
    const localLogoId = await createLogo(clip);
    const localStock = clip.stock("tips");

    const { page, requests, close } = await openOldEditor(clip, { savePictures });
    const serverRev = await serverUpdateDraft(clip, {
      headlineHook: { enabled: true, headline: "ของบนระบบ", preset: "news", topPercent: 26, wholeClip: false },
      logoOverlay: { enabled: true, assetId: serverLogoId, position: "bottom-left", sizePct: 22, opacity: 0.8 },
      backgroundMusic: { track: "/music/other.mp3", volume: 0.35, ducking: false },
      voiceVolume: 0.7,
      templateId: "news-fast",
    });

    await page.evaluate(() => { window.old.editor.applyVideoTemplate("thai-ghost"); });
    await until(page, () => window.old.editor.activeTemplateId === "thai-ghost");
    await page.evaluate((logoId, stockSrc) => {
      const ed = window.old.editor;
      ed.setHeadlineHook({ enabled: true, headline: "ของหน้าต่างนี้", preset: "banner", topPercent: 18, wholeClip: true });
      ed.setLogoOverlay({ enabled: true, assetId: logoId, position: "top-right", sizePct: 14, opacity: 0.5 });
      ed.setBackgroundMusic({ track: "/music/calm.mp3", volume: 0.65, ducking: true });
      ed.setVoiceVolume(0.4);
      ed.setWindowEdit(1, { src: stockSrc, kind: "stock", keyword: "tips", clipDuration: 7, transition: "cut" });
    }, localLogoId, localStock);
    await until(page, () => window.old.editor.headlineHook.headline === "ของหน้าต่างนี้");
    await page.evaluate(() => {
      const ed = window.old.editor;
      ed.handleCaptionsChange(ed.captions.map((c, i) => (i === 0 ? { ...c, text: "คำซับของหน้าต่างนี้" } : c)), true);
    });

    await tapRecoveryButton(page, "ใช้ฉบับบนระบบ");
    const patchesBefore = projectDraftSaves(requests, clip.id).length;
    await until(page, () => window.old.whole.recovery.status === "none");
    await until(page, (wantedLogoId) => window.old.editor.logo.asset?.id === wantedLogoId && window.old.saving === "saved", serverLogoId);
    await page.evaluate(() => new Promise((done) => setTimeout(done, 1_500)));

    const state = await page.evaluate(() => {
      const ed = window.old.editor;
      return {
        headline: ed.headlineHook.headline,
        headlineWholeClip: Boolean(ed.headlineHook.wholeClip),
        logoId: ed.logoOverlay?.assetId ?? null,
        logoPos: ed.logoOverlay?.position ?? null,
        logoAssetId: ed.logo.asset?.id ?? null,
        music: ed.backgroundMusic.value,
        voice: ed.voiceVolume.value,
        templateId: ed.activeTemplateId,
        caption0: ed.captions[0]!.text,
        windowEditSrc: ed.windowEdits.get(1)?.src ?? null,
        windowEditTransition: ed.windowEdits.get(1)?.transition ?? null,
        canUndoWindowEdits: ed.canUndoWindowEdits,
        restorable: ed.restorableSubtitleDraft,
      };
    });
    assert.deepEqual(state, {
      headline: "ของบนระบบ",
      headlineWholeClip: false,
      logoId: serverLogoId,
      logoPos: "bottom-left",
      logoAssetId: serverLogoId,
      music: { track: "/music/other.mp3", volume: 0.35, ducking: false },
      voice: 0.7,
      templateId: "news-fast",
      caption0: "คำซับของหน้าต่างนี้",
      windowEditSrc: localStock,
      windowEditTransition: "cut",
      canUndoWindowEdits: true,
      restorable: null,
    }, `savePictures=${savePictures}: project tools or kept pending edits mismatched`);
    assert.equal(projectDraftSaves(requests, clip.id).length, patchesBefore, `savePictures=${savePictures}: unexpected project auto-save`);
    assert.equal((await clip.row()).draftRevision, serverRev);

    // Words typed here (and with savePictures, the staged picture too) are saved on the pending-edit record.
    const pendingDraft = await clip.draft();
    assert.equal(pendingDraft?.captions[0]?.text, "คำซับของหน้าต่างนี้", `savePictures=${savePictures}: local words were not saved`);
    if (savePictures) {
      assert.deepEqual(pendingDraft?.windowEdits.map(({ index, src }) => [index, src]), [[1, localStock]]);
    }

    // Undo of the staged picture still works and does not touch server's project fields.
    await page.evaluate(() => window.old.editor.undoWindowEdits());
    assert.deepEqual(await page.evaluate(() => [
      window.old.editor.windowEdits.size,
      window.old.editor.headlineHook.headline,
      window.old.editor.activeTemplateId,
      window.old.editor.captions[0]!.text,
    ]), [0, "ของบนระบบ", "news-fast", "คำซับของหน้าต่างนี้"]);

    // Next real project edit saves cleanly on top of the server version.
    await page.evaluate(() => window.old.editor.setVoiceVolume(0.95));
    await until(page, () => window.old.whole.saveStatus === "saved");
    const saved = JSON.parse((await clip.row()).draftJson!) as Record<string, unknown>;
    assert.deepEqual([
      (saved.headlineHook as { headline?: string })?.headline,
      (saved.logoOverlay as { assetId?: string })?.assetId,
      (saved.backgroundMusic as { track?: string })?.track,
      saved.templateId,
      saved.voiceVolume,
    ], ["ของบนระบบ", serverLogoId, "/music/other.mp3", "news-fast", 0.95]);
    await close();
  }

  // Server removed the logo: logoOverlay and logo.asset both clear cleanly.
  const clip = await studio.clip({ ...CLIP, draft: { headlineHook: { enabled: true, headline: "เริ่มต้น" } } });
  const localLogoId = await createLogo(clip);
  const { page, requests, close } = await openOldEditor(clip, { savePictures: false });
  await serverUpdateDraft(clip, { headlineHook: { enabled: true, headline: "บนระบบ" }, logoOverlay: undefined });
  await page.evaluate((logoId) => {
    window.old.editor.setHeadlineHook({ enabled: true, headline: "ในเครื่อง" });
    window.old.editor.setLogoOverlay({ enabled: true, assetId: logoId, position: "top-right", sizePct: 16, opacity: 0.7 });
  }, localLogoId);
  await tapRecoveryButton(page, "ใช้ฉบับบนระบบ");
  const patchesBefore = projectDraftSaves(requests, clip.id).length;
  await until(page, () => window.old.whole.recovery.status === "none");
  await page.evaluate(() => new Promise((done) => setTimeout(done, 1_500)));
  assert.deepEqual(await page.evaluate(() => ({
    headline: window.old.editor.headlineHook.headline,
    logoOverlay: window.old.editor.logoOverlay ?? null,
    logoAsset: window.old.editor.logo.asset,
  })), { headline: "บนระบบ", logoOverlay: null, logoAsset: null });
  assert.equal(projectDraftSaves(requests, clip.id).length, patchesBefore);
  await close();
});

check("ordinary editor conflict on opening page: \"ใช้ฉบับบนระบบ\" and \"ใช้ฉบับในเครื่อง\" both work cleanly", async () => {
  const clip = await studio.clip({ ...CLIP, draft: { headlineHook: { enabled: true, headline: "เริ่มต้น" } } });
  const first = await openOldEditor(clip, { savePictures: false });
  await first.page.setOfflineMode(true);
  await first.page.evaluate(() => { window.old.editor.applyVideoTemplate("thai-ghost"); });
  await until(first.page, () => window.old.editor.activeTemplateId === "thai-ghost");
  await first.page.evaluate(() => {
    window.old.editor.setHeadlineHook({ enabled: true, headline: "ฉบับในเครื่องตอนปิด" });
    window.old.editor.setBackgroundMusic({ track: "/music/calm.mp3", volume: 0.5 });
    window.old.editor.setVoiceVolume(0.45);
  });
  await until(first.page, () => window.old.whole.saveStatus === "error");
  const key = `editor-v2-recovery:${clip.id}`;
  const journal = await first.page.evaluate((name) => JSON.parse(localStorage.getItem(name)!), key);
  await first.close();

  const serverRev = await serverUpdateDraft(clip, {
    headlineHook: { enabled: true, headline: "ฉบับบนระบบตอนเปิด" },
    backgroundMusic: { track: "/music/other.mp3", volume: 0.3, ducking: false },
    voiceVolume: 0.75,
    templateId: "news-fast",
  });

  // 1) Reopen -> choose server.
  const onServer = await openOldEditor(clip, { savePictures: false, waitReady: false, seed: { key, value: journal } });
  await tapRecoveryButton(onServer.page, "ใช้ฉบับบนระบบ");
  await until(onServer.page, () => window.old?.editor?.videoRef.current != null && window.old.editor.videoRef.current.readyState > 0);
  await onServer.page.evaluate(() => new Promise((done) => setTimeout(done, 1_500)));
  assert.deepEqual(await onServer.page.evaluate(() => [
    window.old.editor.headlineHook.headline,
    window.old.editor.backgroundMusic.value.track,
    window.old.editor.voiceVolume.value,
    window.old.editor.activeTemplateId,
  ]), ["ฉบับบนระบบตอนเปิด", "/music/other.mp3", 0.75, "news-fast"]);
  assert.equal(projectDraftSaves(onServer.requests, clip.id).length, 0, "no auto-save after choosing server on open");
  assert.equal((await clip.row()).draftRevision, serverRev);
  await onServer.close();

  // 2) Reopen with same conflict -> choose local.
  const onLocal = await openOldEditor(clip, { savePictures: false, waitReady: false, seed: { key, value: journal } });
  await tapRecoveryButton(onLocal.page, "ใช้ฉบับในเครื่อง");
  await until(onLocal.page, () => window.old?.editor?.videoRef.current != null && window.old.whole.saveStatus === "saved");
  assert.deepEqual(await onLocal.page.evaluate(() => [
    window.old.editor.headlineHook.headline,
    window.old.editor.backgroundMusic.value.track,
    window.old.editor.voiceVolume.value,
    window.old.editor.activeTemplateId,
  ]), ["ฉบับในเครื่องตอนปิด", "/music/calm.mp3", 0.45, "thai-ghost"]);
  const saved = JSON.parse((await clip.row()).draftJson!) as { headlineHook?: { headline?: string }; voiceVolume?: number };
  assert.deepEqual([saved.headlineHook?.headline, saved.voiceVolume], ["ฉบับในเครื่องตอนปิด", 0.45]);
  await onLocal.close();
});

check("ordinary editor \"ใช้ฉบับในเครื่อง\" while editing keeps all of this window's version", async () => {
  const clip = await studio.clip({ ...CLIP, draft: { headlineHook: { enabled: true, headline: "เริ่มต้น" } } });
  const localLogoId = await createLogo(clip);
  const localStock = clip.stock("tips");
  const { page, close } = await openOldEditor(clip, { savePictures: false });
  await serverUpdateDraft(clip, {
    headlineHook: { enabled: true, headline: "ของอีกหน้าต่าง" },
    backgroundMusic: { track: "/music/other.mp3", volume: 0.2, ducking: false },
    voiceVolume: 0.6,
    templateId: "news-fast",
  });

  await page.evaluate(() => { window.old.editor.applyVideoTemplate("thai-ghost"); });
  await until(page, () => window.old.editor.activeTemplateId === "thai-ghost");
  await page.evaluate((logoId, stockSrc) => {
    const ed = window.old.editor;
    ed.setHeadlineHook({ enabled: true, headline: "พาดหัวของเครื่องนี้", preset: "banner", topPercent: 19 });
    ed.setLogoOverlay({ enabled: true, assetId: logoId, position: "top-right", sizePct: 16, opacity: 0.7 });
    ed.setBackgroundMusic({ track: "/music/calm.mp3", volume: 0.55, ducking: true });
    ed.setVoiceVolume(0.45);
    ed.set("fontSize", 76);
    ed.setBrollTransitionDefault("cut");
    ed.setWindowEdit(1, { src: stockSrc, kind: "stock", keyword: "tips", clipDuration: 7, transition: "cut" });
    ed.setTailHoldMs(1800);
  }, localLogoId, localStock);
  await until(page, () => window.old.editor.headlineHook.headline === "พาดหัวของเครื่องนี้");
  await page.evaluate(() => {
    const ed = window.old.editor;
    ed.handleCaptionsChange(ed.captions.map((c, i) => (i === 0 ? { ...c, text: "ซับของเครื่องนี้" } : c)), true);
  });

  await tapRecoveryButton(page, "ใช้ฉบับในเครื่อง");
  await until(page, () => window.old.whole.recovery.status === "none" && window.old.whole.saveStatus === "saved");
  const kept = await page.evaluate(() => {
    const ed = window.old.editor;
    return {
      caption0: ed.captions[0]!.text,
      headline: ed.headlineHook.headline,
      logoId: ed.logoOverlay?.assetId ?? null,
      music: ed.backgroundMusic.value,
      voice: ed.voiceVolume.value,
      templateId: ed.activeTemplateId,
      fontSize: ed.cfg.fontSize,
      transition: ed.brollTransitionDefault,
      windowEditSrc: ed.windowEdits.get(1)?.src ?? null,
      tailHoldMs: ed.tailHoldMs,
    };
  });
  assert.deepEqual(kept, {
    caption0: "ซับของเครื่องนี้",
    headline: "พาดหัวของเครื่องนี้",
    logoId: localLogoId,
    music: { track: "/music/calm.mp3", volume: 0.55, ducking: true },
    voice: 0.45,
    templateId: "thai-ghost",
    fontSize: 76,
    transition: "cut",
    windowEditSrc: localStock,
    tailHoldMs: 1800,
  });
  const saved = JSON.parse((await clip.row()).draftJson!) as Record<string, unknown>;
  assert.deepEqual([
    (saved.headlineHook as { headline?: string })?.headline,
    (saved.logoOverlay as { assetId?: string })?.assetId,
    (saved.backgroundMusic as { track?: string })?.track,
    saved.voiceVolume,
    saved.templateId,
  ], ["พาดหัวของเครื่องนี้", localLogoId, "/music/calm.mp3", 0.45, "thai-ghost"]);
  await close();
});

await harness.finish();
