/**
 * What the detailed editor may never do to a person's minutes or their file, across the pages a clip is open on: the
 * detailed editor, the clip page and the old editor. The render goes through the REAL route, which alone decides what is
 * free. Looked at each time: the usage counter, the jobs there are and the files that were made.
 *
 * Run: node --conditions=react-server --import tsx scripts/verify-timeline-money.mts
 */
import assert from "node:assert/strict";
import type { ElementHandle, Page } from "puppeteer";
import { RERENDER_SKIP_RATE_PER_HOUR, RERENDER_SKIP_WINDOW_MS, tryConsumeRerenderRate } from "../src/lib/rerender-skip-budget";
import { PICTURES_LATER } from "../src/app/(dashboard)/video-editor/_v2/timeline/types";
import { land, shoot, sidewaysScroll, type Answerer } from "./clip-browser-harness.mts";
import type { StudioClip } from "./clip-studio-server.ts";
import { CLIP, openTimelineStudio } from "./timeline-studio-harness.mts";

const { studio, harness, check, until, addressOf, ready, visit, saved, act, undo } = await openTimelineStudio({ charges: true });

type Asked = { method: string; path: string; body: unknown };
const fullHour = (clip: StudioClip) => { for (let time = 0; time < RERENDER_SKIP_RATE_PER_HOUR; time += 1) tryConsumeRerenderRate(clip.userId); };
/** What this person has used was more than an hour ago. The clock itself belongs to every check. */
const anHourLater = (clip: StudioClip) => {
  const used = (globalThis as unknown as { __heroRerenderSkipHits: Map<string, number[]> }).__heroRerenderSkipHits;
  used.set(clip.userId, used.get(clip.userId)!.map((time) => time - RERENDER_SKIP_WINDOW_MS - 1));
};
/** The counter, the jobs beside the one that made the clip, and the files. */
async function spent(clip: StudioClip) {
  const { minutesUsed, usageCount } = await studio.prisma.user.findUniqueOrThrow({ where: { id: clip.userId } });
  return { minutesUsed, usageCount, pictureJobs: (await clip.jobs("create")).length - 1, fileJobs: (await clip.jobs("export")).length, files: clip.burns().length };
}
const NOTHING = { minutesUsed: 0, usageCount: 0, pictureJobs: 0, fileJobs: 0, files: 0 };
const drafts = (requests: Asked[]) => requests.filter(({ method, path }) => method === "PUT" && path.endsWith("/subtitle-draft")).map(({ body }) => body as Record<string, unknown>);
const orders = (requests: Asked[]) => requests.filter(({ method, path }) => method === "POST" && path === "/api/videos/jobs").map(({ body }) => body as Record<string, unknown>);

// ── The pages ──────────────────────────────────────────────────────────────

const as = (clip: StudioClip, page: "clip-page" | "old-editor") => addressOf(clip).replace("/video-editor?", `/${page}?`);
async function clipPage(clip: StudioClip) {
  const opened = await visit(clip, { open: false, netErrors: true });
  await opened.page.evaluate((to) => window.__go(to), as(clip, "clip-page"));
  await ready(opened.page);
  return opened;
}
async function oldEditor(clip: StudioClip) {
  const opened = await visit(clip, { open: false, netErrors: true });
  await opened.page.evaluate((to) => window.__go(to), as(clip, "old-editor"));
  await until(opened.page, () => window.old?.editor.videoRef.current != null);
  return opened;
}
/** The clip in the detailed editor of another window or another time. */
async function elsewhere<Found>(clip: StudioClip, work: (page: Page) => Promise<Found>): Promise<Found> {
  const { page, close } = await visit(clip, { netErrors: true });
  const found = await work(page);
  await close();
  return found;
}
const setPicture = async (page: Page, clip: StudioClip, place: number, tile = "news") => {
  const src = clip.stock(tile);
  await page.evaluate(([at, file]) => window.clip.setPicture(at, { kind: "stock", src: file, keyword: "ข่าว", clipDuration: 7 }), [place, src] as const);
  await until(page, () => window.clip.save === "saved" && window.clip.windows.some(({ edit }) => edit !== null));
  return src;
};
/** A press on the clip page, and what it is told. */
const askForFile = (page: Page) => page.evaluate(() => window.clip.exportNow({ picturesConfirmed: true }));
const stock = (page: Page, clip: StudioClip, place: number, tile = "news") => {
  const src = clip.stock(tile);
  return act(page, ({ picture }, [at, file]) => picture.choose(at, { kind: "stock", src: file, keyword: "ข่าว", clipDuration: 7 }), [place, src] as const).then(() => src);
};
const headline = (page: Page, words: string) => act(page, (model, text) => model.headline.set({ headline: text, enabled: true }), words);
const press = (page: Page) => act(page, (model) => model.exporting.start.run());
const step = (page: Page, wanted: string) => until(page, (name) => window.model.exporting.state.step === name, wanted);
const box = (page: Page) => act(page, ({ exporting: { state } }) => ({ step: state.step, note: "note" in state ? state.note : null }));
const file = (page: Page) => until(page, () => window.clip.latestFile?.state === "ready");

// ── How one picture gives way to the next: for whoever has no new editor nothing has changed ─

check("the old editor: another way from picture to picture is not saved, leaving is asked about, and the clip page has nothing to pay for", async () => {
  const clip = await studio.clip(CLIP);
  fullHour(clip);
  const { page, requests, close } = await oldEditor(clip);
  await page.evaluate(() => window.old.editor.setBrollTransitionDefault("cut"));
  await until(page, () => window.old.editor.pendingBrollEditCount === 1);
  // Longer than a save waits.
  await page.evaluate(() => new Promise((done) => setTimeout(done, 1_500)));
  assert.deepEqual(drafts(requests), []);
  assert.equal(await page.evaluate(() => dispatchEvent(new Event("beforeunload", { cancelable: true }))), false, "leaving loses it, so it is asked");
  page.on("dialog", (dialog) => void dialog.accept().catch(() => {}));
  await page.goto(new URL(as(clip, "clip-page"), page.url()).href);
  await ready(page);
  assert.equal((await clip.draft())?.brollTransition, undefined);
  assert.equal((await askForFile(page)).ok, true);
  await file(page);
  assert.deepEqual(await spent(clip), { ...NOTHING, fileJobs: 1, files: 1 });
  await close();
});

check("the old editor and the clip page save words and pictures without a word about it: an agent's own stays the agent's", async () => {
  const clip = await studio.clip(CLIP);
  await clip.agent((draft) => { draft.brollTransition = "cut"; });
  const old = await oldEditor(clip);
  await until(old.page, () => window.old.editor.pendingBrollEditCount === 1);
  await old.page.evaluate(() => window.old.editor.handleCaptionsChange(window.old.editor.captions.with(0, { ...window.old.editor.captions[0]!, text: "แมวของฉัน" })));
  await until(old.page, () => window.old.saving === "saved");
  const page = await clipPage(clip);
  await setPicture(page.page, clip, 2);
  for (const sent of [...drafts(old.requests), ...drafts(page.requests)]) assert.ok(!("brollTransition" in sent), JSON.stringify(Object.keys(sent)));
  assert.ok(drafts(old.requests).length > 0 && drafts(page.requests).length > 0);
  const kept = (await clip.draft())!;
  assert.deepEqual([kept.brollTransition, kept.webOnly ?? false, kept.windowEdits.length], ["cut", false, 1]);
  assert.ok(kept.agentChanges === undefined || kept.agentChanges.other.includes("look"), "and it still counts as the agent's");
  await old.close();
  await page.close();
});

check("the old editor puts it into the clip as ever: one job of today's kind, and nothing waits after it", async () => {
  const clip = await studio.clip(CLIP);
  const { page, requests, close } = await oldEditor(clip);
  await page.evaluate(() => window.old.editor.setBrollTransitionDefault("cut"));
  await until(page, () => window.old.editor.pendingBrollEditCount === 1);
  await page.evaluate(() => void window.old.editor.applyWindowEdits());
  await until(page, () => window.old.editor.pendingBrollEditCount === 0 && !window.old.editor.applyingWindows);
  assert.deepEqual(orders(requests).map(({ mode, brollTransition, mustBeFree }) => [mode, brollTransition, mustBeFree]), [["broll-rerender", "cut", undefined]]);
  assert.deepEqual(await spent(clip), { ...NOTHING, pictureJobs: 1 });
  assert.equal(await page.evaluate(() => dispatchEvent(new Event("beforeunload", { cancelable: true }))), true);
  await close();
});

check("chosen in the detailed editor it is saved, and the clip page puts it in only while that is free", async () => {
  const clip = await studio.clip(CLIP);
  await elsewhere(clip, async (page) => { await act(page, ({ picture }) => picture.transitionDefault.set("cut")); await saved(page); });
  assert.equal((await clip.draft())!.brollTransition, "cut");
  fullHour(clip);
  const { page, close } = await clipPage(clip);
  const told = await askForFile(page);
  assert.deepEqual(told.ok ? null : [told.code, told.message], ["pictures_later", PICTURES_LATER]);
  assert.deepEqual(await spent(clip), NOTHING);
  assert.equal((await clip.draft())!.brollTransition, "cut", "it stays chosen");
  await close();
});

// ── A picture of the detailed editor never costs a minute, on whatever page it goes in ─

/** The hour is full, and the detailed editor has just said so. */
async function refusedClip() {
  const clip = await studio.clip(CLIP);
  fullHour(clip);
  const src = await elsewhere(clip, async (page) => {
    const chosen = await stock(page, clip, 1);
    await saved(page);
    await press(page);
    await step(page, "pictures-later");
    return chosen;
  });
  assert.deepEqual(await spent(clip), NOTHING);
  return { clip, src };
}
check("refused in the detailed editor: the clip page refuses the same picture, says why, and nothing is taken", async () => {
  const { clip, src } = await refusedClip();
  const { page, close } = await clipPage(clip);
  for (let time = 0; time < 2; time += 1) {
    const told = await askForFile(page);
    assert.deepEqual(told.ok ? null : [told.code, told.message], ["pictures_later", PICTURES_LATER]);
  }
  assert.deepEqual(await spent(clip), NOTHING);
  assert.equal((await clip.draft())!.windowEdits[0]!.src, src);
  // Words that are typed there do not make it another picture.
  await page.evaluate(() => { const { captions, overrides } = window.clip; window.clip.setWords({ captions: captions.with(0, { ...captions[0]!, text: "แมวของฉัน" }), overrides }); });
  await until(page, () => window.clip.save === "saved");
  const again = await askForFile(page);
  assert.equal(again.ok ? "" : again.code, "pictures_later");
  assert.deepEqual(await spent(clip), NOTHING);
  await close();
});

check("what a person reads on the clip's own page: why there is no file, and that the picture is still chosen; an hour later the same button makes it", async () => {
  const { clip, src } = await refusedClip();
  const { page, close } = await visit(clip, { open: false, netErrors: true });
  await page.evaluate((to) => window.__go(to), `/clip/${clip.id}`);
  const button = async (words: string) => {
    const found = await page.waitForFunction((name) => [...document.querySelectorAll("button")].find((one) => one.innerText.trim() === name && !one.disabled), { timeout: 20_000 }, words);
    await (found.asElement() as ElementHandle<HTMLElement>).evaluate((one) => one.click());
  };
  const reads = (words: string) => until(page, (wanted) => document.querySelector<HTMLElement>("main, [data-clip-page]")!.innerText.replace(/\s+/g, "").includes(wanted), words.replace(/\s+/g, ""));
  await button("ดาวน์โหลดคลิป");
  await reads(PICTURES_LATER);
  await reads("ทำไฟล์ไม่ได้ลองอีกครั้งนะ");
  await shoot(page, "clip-page-refused");
  await button("ลองอีกครั้ง");
  await reads(PICTURES_LATER);
  assert.deepEqual(await spent(clip), NOTHING);
  anHourLater(clip);
  await button("ลองอีกครั้ง");
  await reads("เริ่มดาวน์โหลดแล้ว");
  assert.equal((await clip.windowsInClip())[1]!.src, src);
  assert.deepEqual(await spent(clip), { ...NOTHING, pictureJobs: 1, fileJobs: 1, files: 1 });
  await close();
});

check("another picture in that place, chosen on the clip page, is refused without a charge when the hour is full", async () => {
  const { clip } = await refusedClip();
  const { page, requests, close } = await clipPage(clip);
  const src = await setPicture(page, clip, 1, "tips");
  const told = await askForFile(page);
  assert.deepEqual(told.ok ? null : [told.code, told.message], ["pictures_later", PICTURES_LATER]);
  assert.ok(orders(requests).every((order) => !("mustBeFree" in order)));
  assert.deepEqual(await spent(clip), NOTHING);
  assert.equal((await clip.draft())!.windowEdits[0]!.src, src);
  await close();
});

check("the picture is taken away on the clip page: the file needs no such job, and is made for nothing", async () => {
  const { clip } = await refusedClip();
  const { page, close } = await clipPage(clip);
  await page.evaluate(() => window.clip.setWindowEdits([{ index: 1, edit: null }]));
  await until(page, () => window.clip.save === "saved" && window.clip.windows.every(({ edit }) => edit === null));
  assert.equal((await askForFile(page)).ok, true);
  await file(page);
  assert.deepEqual(await spent(clip), { ...NOTHING, fileJobs: 1, files: 1 });
  await close();
});

check("for whoever has no new editor the eleventh picture is refused without a charge, and stays chosen", async () => {
  const clip = await studio.clip(CLIP);
  fullHour(clip);
  const { page, requests, close } = await clipPage(clip);
  const src = await setPicture(page, clip, 1);
  assert.ok(!JSON.stringify(await clip.draft()).includes("freeOnly"));
  const told = await askForFile(page);
  assert.deepEqual(told.ok ? null : [told.code, told.message], ["pictures_later", PICTURES_LATER]);
  assert.ok(orders(requests).every((order) => !("mustBeFree" in order)));
  assert.deepEqual(await spent(clip), NOTHING);
  assert.equal((await clip.draft())!.windowEdits[0]!.src, src);
  anHourLater(clip);
  assert.equal((await askForFile(page)).ok, true);
  await file(page);
  assert.equal((await clip.windowsInClip())[1]!.src, src);
  assert.deepEqual(await spent(clip), { ...NOTHING, pictureJobs: 1, fileJobs: 1, files: 1 });
  await close();
});

check("the old editor hears the same: said once in words, the picture stays, and the next change can be made", async () => {
  const { clip, src } = await refusedClip();
  const { page, requests, close } = await oldEditor(clip);
  await until(page, () => window.old.editor.pendingBrollEditCount === 1);
  await page.evaluate(() => void window.old.editor.applyWindowEdits());
  await until(page, (words) => document.body.innerText.includes(words), PICTURES_LATER);
  await until(page, () => window.old.editor.applyingWindows === null);
  assert.equal(orders(requests).length, 1);
  assert.deepEqual(await spent(clip), NOTHING);
  assert.equal(await page.evaluate(() => window.old.editor.windowEdits.get(1)?.src), src);
  await close();
});

check("the old editor on its own: eleventh picture is refused at submit and when the hour fills up in between, keeping the picked picture and showing the words", async () => {
  const clip = await studio.clip(CLIP);
  const src = clip.stock("news");
  fullHour(clip);
  const { page, requests, close } = await oldEditor(clip);
  await page.evaluate((file) => window.old.editor.setWindowEdit(1, { src: file, keyword: "ข่าว", clipDuration: 7, enabled: true }), src);
  await until(page, () => window.old.editor.pendingBrollEditCount === 1);
  await page.evaluate(() => void window.old.editor.applyWindowEdits());
  await until(page, (words) => document.body.innerText.includes(words), PICTURES_LATER);
  await until(page, () => window.old.editor.applyingWindows === null);
  assert.ok(orders(requests).length === 1 && orders(requests).every((order) => !("mustBeFree" in order)));
  assert.deepEqual(await spent(clip), NOTHING);
  assert.equal(await page.evaluate(() => window.old.editor.windowEdits.get(1)?.src), src);
  await close();

  const late = await studio.clip(CLIP);
  const lateSrc = late.stock("tips");
  const opened = await oldEditor(late);
  await opened.page.evaluate((file) => window.old.editor.setWindowEdit(1, { src: file, keyword: "ข่าว", clipDuration: 7, enabled: true }), lateSrc);
  await until(opened.page, () => window.old.editor.pendingBrollEditCount === 1);
  late.rest();
  await opened.page.evaluate(() => void window.old.editor.applyWindowEdits());
  await until(opened.page, () => window.old.editor.applyingWindows !== null);
  for (const end = Date.now() + 20_000; (await late.jobs("create")).length < 2;) {
    assert.ok(Date.now() < end, "the picture job was queued");
    await new Promise((r) => setTimeout(r, 25));
  }
  fullHour(late);
  late.go();
  await until(opened.page, (words) => document.body.innerText.includes(words), PICTURES_LATER);
  await until(opened.page, () => window.old.editor.applyingWindows === null);
  assert.ok(orders(opened.requests).every((order) => !("mustBeFree" in order)));
  assert.deepEqual(await spent(late), { ...NOTHING, pictureJobs: 1 });
  assert.equal(await opened.page.evaluate(() => window.old.editor.windowEdits.get(1)?.src), lateSrc);
  await opened.close();
});

check("the clip edit page on its own: eleventh picture is refused at submit and when the hour fills up in between, keeping the picked picture and showing the words", async () => {
  const clip = await studio.clip(CLIP);
  const { page, requests, close } = await visit(clip, { open: false, netErrors: true });
  await page.evaluate((to) => window.__go(to), `/clip/${clip.id}/edit`);
  await page.waitForSelector("[data-clip-page=edit][data-clip-state=ready]", { timeout: 20_000 });
  await land(page);
  const click = async (selector: string) => {
    await page.waitForSelector(selector, { timeout: 20_000 });
    await page.click(selector);
    await land(page);
  };
  await click('[data-row="1"] .ed-hit');
  await click("[data-swap]");
  await page.waitForSelector(".pic-tile[aria-label='stock news']", { timeout: 20_000 });
  await click(".pic-tile[aria-label='stock news']");
  await until(page, () => document.querySelector("[data-save]")?.getAttribute("data-save") === "saved");
  const picked = (await clip.draft())!.windowEdits[0]!.src;
  const rowPic = () => page.$eval('[data-row="1"] .ed-pic :is(video, img)', (el) => el.getAttribute("src")?.replace(/#.*/, "") ?? null);
  assert.equal(await rowPic(), picked);
  assert.ok(!JSON.stringify(await clip.draft()).includes("freeOnly"));

  // Budget already full: refused on POST, no job, no minutes, picture stays, message shown.
  fullHour(clip);
  await click(".ed-file .pk-go");
  await until(page, () => document.querySelector("[data-file-state]")?.getAttribute("data-file-state") === "refused");
  assert.ok((await page.$eval(".ed-file", (el) => el.textContent ?? "")).includes(PICTURES_LATER));
  assert.equal(await page.$eval(".ed-file .pk-go", (el) => el.textContent?.trim()), "ลองอีกครั้ง");
  assert.ok(orders(requests).length === 1 && orders(requests).every((order) => !("mustBeFree" in order)));
  assert.deepEqual(await spent(clip), NOTHING);
  assert.equal(await rowPic(), picked);
  assert.equal((await clip.draft())!.windowEdits[0]!.src, picked);

  // Budget runs out between POST and render: job fails with the code, no minutes, picture stays, message shown.
  anHourLater(clip);
  clip.rest();
  await click(".ed-file .pk-go");
  await until(page, () => document.querySelector("[data-file-state]")?.getAttribute("data-file-state") === "pictures");
  for (const end = Date.now() + 20_000; (await clip.jobs("create")).length < 2;) {
    assert.ok(Date.now() < end, "the picture job was queued");
    await new Promise((r) => setTimeout(r, 25));
  }
  fullHour(clip);
  clip.go();
  await until(page, () => document.querySelector("[data-file-state]")?.getAttribute("data-file-state") === "refused");
  assert.ok((await page.$eval(".ed-file", (el) => el.textContent ?? "")).includes(PICTURES_LATER));
  assert.deepEqual(await spent(clip), { ...NOTHING, pictureJobs: 1 });
  assert.equal(await rowPic(), picked);
  assert.equal((await clip.draft())!.windowEdits[0]!.src, picked);

  // An hour later, retrying puts the picture in and makes the file for free.
  anHourLater(clip);
  await click(".ed-file .pk-go");
  await until(page, () => document.querySelector("[data-file-state]")?.getAttribute("data-file-state") === "started");
  assert.equal((await clip.windowsInClip())[1]!.src, picked);
  assert.deepEqual(await spent(clip), { ...NOTHING, pictureJobs: 2, fileJobs: 1, files: 1 });
  await close();
});

check("an hour later it goes in from the clip page, for nothing, and another one after a full hour is refused for nothing too", async () => {
  const { clip, src } = await refusedClip();
  anHourLater(clip);
  const { page, close } = await clipPage(clip);
  assert.equal((await askForFile(page)).ok, true);
  await file(page);
  assert.equal((await clip.windowsInClip())[1]!.src, src);
  assert.deepEqual(await spent(clip), { ...NOTHING, pictureJobs: 1, fileJobs: 1, files: 1 });
  fullHour(clip);
  const next = await setPicture(page, clip, 1, "tips");
  const told = await askForFile(page);
  assert.deepEqual(told.ok ? null : [told.code, told.message], ["pictures_later", PICTURES_LATER]);
  assert.deepEqual(await spent(clip), { ...NOTHING, pictureJobs: 1, fileJobs: 1, files: 1 });
  assert.equal((await clip.draft())!.windowEdits[0]!.src, next);
  await close();
});

// ── What the detailed editor could not save waits in this browser, for the detailed editor ─

/** The detailed editor with a server that saves nothing, until `saves(true)`. What it did is in this browser alone. */
async function unsavedInDetail(clip: StudioClip, work: (page: Page) => Promise<unknown>, more?: (request: Parameters<Answerer>[0]) => ReturnType<Answerer> | undefined) {
  let lost = true;
  const opened = await visit(clip, {
    netErrors: true,
    answer: (request) => more?.(request) ?? (lost && request.method === "PUT" && request.path.endsWith("/subtitle-draft")
      ? { status: 500, body: { error: "save_failed" } } : clip.answer(request)),
  });
  const { page } = opened;
  page.on("dialog", (dialog) => void dialog.accept().catch(() => {}));
  await work(page);
  await until(page, () => window.model.save.state === "unsaved");
  assert.equal(await clip.draft(), null, "no server has it");
  /** Loads this address anew, as after a reload or a closed tab. */
  const go = async (href: string) => { await page.evaluate((to) => history.replaceState(null, "", to), href); await page.reload(); };
  const detail = async () => { await go(addressOf(clip)); await ready(page); };
  const onClipPage = async () => { await go(as(clip, "clip-page")); await ready(page); };
  return { ...opened, go, detail, onClipPage, saves: (does: boolean) => { lost = !does; } };
}
/** Says yes to whatever this page offers to bring back, in the detailed editor with its own button. */
/** "กู้คืน" as long as it is there. What has no place any more is said without it. */
const takeOffers = async (page: Page) => {
  const canTake = () => page.evaluate(() => window.clip.restore !== null
    && (!window.model || window.model.notices.some(({ id, buttons }) => id === "newer-subtitles" && buttons.some(({ name }) => name === "กู้คืน"))));
  for (let time = 0; time < 3 && await canTake(); time += 1) {
    await page.evaluate(() => {
      if (!window.model) return void window.clip.restore!.restore();
      window.model.notices.find(({ id }) => id === "newer-subtitles")!.buttons.find(({ name }) => name === "กู้คืน")!.run();
    });
    await land(page);
  }
};
/** What this browser keeps beside the server, by the page that can give it back. */
const kept = (page: Page) => page.evaluate(() => Object.keys(localStorage).filter((key) => key.startsWith("editor-v2-subtitle-draft:"))
  .map((key) => (key.endsWith(":detailed") ? "detailed" : "ordinary")).sort());
const theClipPageSaves = (page: Page) => until(page, () => window.clip.save === "saved");
const typeOnClipPage = (page: Page, text: string) => page.evaluate((words) => {
  const { captions, overrides } = window.clip;
  window.clip.setWords({ captions: captions.with(0, { ...captions[0]!, text: words }), overrides });
}, text);
const offered = (page: Page) => until(page, () => window.clip.restore !== null);
const cut = (page: Page) => act(page, ({ picture }) => picture.transitionDefault.set("cut"));

check("A: another way from picture to picture could not be saved. The clip page does not say that it is back, and the detailed editor brings it back", async () => {
  const clip = await studio.clip(CLIP);
  const { page, onClipPage, detail, saves, close, again } = await unsavedInDetail(clip, cut);
  await onClipPage();
  saves(true);
  await takeOffers(page);
  await theClipPageSaves(page);
  assert.equal((await clip.draft())?.brollTransition, undefined);
  // Loaded once more, and the page is used as ever: that costs nothing and takes nothing away.
  await onClipPage();
  await takeOffers(page);
  assert.equal((await askForFile(page)).ok, true);
  await file(page);
  assert.deepEqual(await spent(clip), { ...NOTHING, fileJobs: 1, files: 1 });

  await detail();
  await offered(page);
  assert.equal(await act(page, ({ picture }) => picture.transitionDefault.value), "dissolve", "nothing comes back by itself");
  await takeOffers(page);
  await saved(page);
  const { brollTransition, freeOnly } = (await clip.draft())!;
  assert.deepEqual([brollTransition, Boolean(freeOnly)], ["cut", true]);
  await again();
  assert.deepEqual([await page.evaluate(() => window.clip.restore), await kept(page)], [null, []], "it is said once");
  await close();
});

check("A with a picture and words beside it: all of it waits together, and all of it comes back together, in one step of undo", async () => {
  const clip = await studio.clip(CLIP);
  let src = "";
  const { page, onClipPage, detail, saves, close } = await unsavedInDetail(clip, async (at) => {
    src = await stock(at, clip, 1);
    await cut(at);
    await act(at, (model) => model.words.setText(0, "แมวของฉัน"));
  });
  await onClipPage();
  saves(true);
  await takeOffers(page);
  await theClipPageSaves(page);
  assert.equal(await clip.draft(), null, "the clip page saves nothing of it");
  await detail();
  await offered(page);
  await takeOffers(page);
  await saved(page);
  const draft = (await clip.draft())!;
  assert.deepEqual([draft.brollTransition, draft.windowEdits[0]!.src, draft.captions[0]!.text], ["cut", src, "แมวของฉัน"]);
  await undo(page);
  await saved(page);
  const before = (await clip.draft())!;
  assert.deepEqual([before.brollTransition, before.windowEdits.length, before.captions[0]!.text === "แมวของฉัน"], [undefined, 0, false]);
  await close();
});

check("B: a picture could not be saved, and on the clip page another one is chosen in its place before a save works: refused while the hour is full, goes in for nothing an hour later", async () => {
  const clip = await studio.clip(CLIP);
  fullHour(clip);
  let first = "";
  const { page, requests, onClipPage, detail, saves, close } = await unsavedInDetail(clip, async (at) => { first = await stock(at, clip, 1); });
  await onClipPage();
  await takeOffers(page);
  const second = clip.stock("tips");
  await page.evaluate((src) => window.clip.setPicture(1, { kind: "stock", src, keyword: "ข่าว", clipDuration: 7 }), second);
  await until(page, () => window.clip.save !== "saved");
  saves(true);
  await theClipPageSaves(page);
  const asked = requests.length;
  const told = await askForFile(page);
  assert.deepEqual(told.ok ? null : [told.code, told.message], ["pictures_later", PICTURES_LATER]);
  assert.ok(orders(requests.slice(asked)).every((order) => !("mustBeFree" in order)));
  assert.deepEqual(await spent(clip), NOTHING);
  anHourLater(clip);
  assert.deepEqual(await askForFile(page).then((answer) => answer.ok || answer.code), true);
  await file(page);
  assert.equal((await clip.windowsInClip())[1]!.src, second);
  assert.ok(orders(requests.slice(asked)).every((order) => !("mustBeFree" in order)));
  const free = { ...NOTHING, pictureJobs: 1, fileJobs: 1, files: 1 };
  assert.deepEqual(await spent(clip), free);
  // The first one still waits, for the new video of the clip as well, and still costs nothing.
  fullHour(clip);
  await detail();
  await offered(page);
  assert.equal(await act(page, ({ picture }) => picture.windows[1]!.picture!.src), second, "the newer work is on screen");
  await takeOffers(page);
  await saved(page);
  assert.equal((await clip.draft())!.windowEdits[0]!.src, first);
  await press(page);
  await step(page, "pictures-later");
  assert.deepEqual(await spent(clip), free);
  await close();
});

check("B with a transition that waits: a picture of the clip page elsewhere in the clip is refused while the hour is full, and goes in for nothing an hour later", async () => {
  const clip = await studio.clip(CLIP);
  fullHour(clip);
  const { page, onClipPage, saves, close } = await unsavedInDetail(clip, cut);
  await onClipPage();
  await takeOffers(page);
  saves(true);
  await setPicture(page, clip, 2);
  assert.ok(!JSON.stringify(await clip.draft()).includes("freeOnly"));
  const told = await askForFile(page);
  assert.deepEqual(told.ok ? null : [told.code, told.message], ["pictures_later", PICTURES_LATER]);
  assert.deepEqual(await spent(clip), NOTHING);
  assert.deepEqual(await kept(page), ["detailed"]);
  anHourLater(clip);
  assert.equal((await askForFile(page)).ok, true);
  await file(page);
  assert.deepEqual(await spent(clip), { ...NOTHING, pictureJobs: 1, fileJobs: 1, files: 1 });
  assert.deepEqual(await kept(page), ["detailed"]);
  await close();
});

check("words changed on the clip page while a picture of the detailed editor waits, and neither can be saved: both wait, and both come back", async () => {
  const clip = await studio.clip(CLIP);
  let src = "";
  const { page, onClipPage, detail, saves, close, again } = await unsavedInDetail(clip, async (at) => { src = await stock(at, clip, 1); });
  await onClipPage();
  await typeOnClipPage(page, "พิมพ์ในหน้าคลิป");
  await until(page, () => window.clip.save === "unsaved");
  await until(page, () => Object.keys(localStorage).filter((key) => key.startsWith("editor-v2-subtitle-draft:")).length === 2);
  assert.deepEqual(await kept(page), ["detailed", "ordinary"]);
  await onClipPage();
  await until(page, () => window.clip.restore !== null, undefined);
  assert.deepEqual(await kept(page), ["detailed", "ordinary"]);
  await detail();
  saves(true);
  await takeOffers(page);
  await saved(page);
  const draft = (await clip.draft())!;
  assert.deepEqual([draft.windowEdits[0]!.src, draft.captions[0]!.text], [src, "พิมพ์ในหน้าคลิป"]);
  await again();
  assert.deepEqual([await page.evaluate(() => window.clip.restore), await kept(page)], [null, []]);
  await close();
});

check("the same, and the words are brought back on the clip page: the picture goes on waiting", async () => {
  const clip = await studio.clip(CLIP);
  let src = "";
  const { page, onClipPage, detail, saves, close } = await unsavedInDetail(clip, async (at) => { src = await stock(at, clip, 1); });
  await onClipPage();
  await typeOnClipPage(page, "พิมพ์ในหน้าคลิป");
  await until(page, () => Object.keys(localStorage).filter((key) => key.startsWith("editor-v2-subtitle-draft:")).length === 2);
  await onClipPage();
  saves(true);
  await takeOffers(page);
  await theClipPageSaves(page);
  const draft = (await clip.draft())!;
  assert.deepEqual([draft.windowEdits.length, draft.captions[0]!.text], [0, "พิมพ์ในหน้าคลิป"]);
  assert.deepEqual(await kept(page), ["detailed"]);
  await detail();
  await offered(page);
  await takeOffers(page);
  await saved(page);
  const now = (await clip.draft())!;
  assert.deepEqual([now.windowEdits[0]!.src, now.captions[0]!.text], [src, "พิมพ์ในหน้าคลิป"], "a copy that has pictures alone leaves newer words alone");
  await close();
});

check("newer work of the clip page is on the server: the detailed editor shows that, offers its own, and one undo leads back to the newer", async () => {
  const clip = await studio.clip(CLIP);
  let mine = "";
  const { page, onClipPage, detail, saves, close } = await unsavedInDetail(clip, async (at) => {
    mine = await stock(at, clip, 1);
    await act(at, (model) => model.words.setText(0, "แก้แบบละเอียด"));
  });
  await onClipPage();
  saves(true);
  const newer = await setPicture(page, clip, 1, "tips");
  await typeOnClipPage(page, "ใหม่กว่า");
  await until(page, () => window.clip.save === "saved" && window.clip.captions[0]!.text === "ใหม่กว่า");
  const now = async () => { const { windowEdits, captions } = (await clip.draft())!; return [windowEdits[0]!.src, captions[0]!.text]; };
  assert.deepEqual(await now(), [newer, "ใหม่กว่า"]);
  await detail();
  await offered(page);
  // Longer than a save waits: an offer is no change.
  await page.evaluate(() => new Promise((done) => setTimeout(done, 1_500)));
  assert.deepEqual(await now(), [newer, "ใหม่กว่า"]);
  assert.deepEqual(await act(page, ({ picture, words }) => [picture.windows[1]!.picture!.src, words.captions[0]!.text]), [newer, "ใหม่กว่า"]);
  await takeOffers(page);
  await saved(page);
  assert.deepEqual(await now(), [mine, "แก้แบบละเอียด"]);
  await undo(page);
  await saved(page);
  assert.deepEqual(await now(), [newer, "ใหม่กว่า"]);
  await close();
});

check("a file is made in the detailed editor before the offer is answered: what was offered is in no file, and goes on waiting", async () => {
  const clip = await studio.clip(CLIP);
  const { page, detail, saves, close } = await unsavedInDetail(clip, async (at) => { await stock(at, clip, 1); await cut(at); });
  await detail();
  await offered(page);
  saves(true);
  await press(page);
  await file(page);
  assert.deepEqual([await spent(clip), await kept(page)], [{ ...NOTHING, fileJobs: 1, files: 1 }, ["detailed"]]);
  assert.equal(await page.evaluate(() => window.clip.restore !== null), true);
  await detail();
  await offered(page);
  await takeOffers(page);
  await saved(page);
  const { windowEdits, brollTransition } = (await clip.draft())!;
  assert.deepEqual([windowEdits.length, brollTransition], [1, "cut"]);
  await close();
});

check("times that do not fit any more, because the clip page has moved the next picture since: said before the answer, and the rest comes back", async () => {
  const clip = await studio.clip(CLIP);
  let src = "";
  const offer = (page: Page) => page.evaluate(() => window.model.notices.find(({ id }) => id === "newer-subtitles")?.words);
  const { page, onClipPage, detail, saves, close } = await unsavedInDetail(clip, async (at) => {
    src = await stock(at, clip, 3);
    await act(at, ({ drag, picture }) => {
      drag.start();
      drag.change({ row: "pictures", leftIndex: 2, timeMs: picture.windows[3]!.startMs + 1_500 });
      drag.commit();
    });
  });
  await detail();
  await offered(page);
  assert.equal(await offer(page), "มีการแก้ค้างไว้ในเครื่องนี้");
  await onClipPage();
  saves(true);
  const ends = await page.evaluate(() => {
    const endSec = (window.clip.windows[3]!.startMs + 1_300) / 1_000;
    window.clip.setWindowEdits([{ index: 3, edit: { endSec } }, { index: 4, edit: { startSec: endSec } }]);
    return endSec;
  });
  await until(page, () => window.clip.save === "saved" && window.clip.windows[3]!.edit !== null);
  await detail();
  await offered(page);
  assert.equal(await offer(page), "มีการแก้ค้างไว้ในเครื่องนี้ ภาพบางช่วงใส่กลับไม่ได้แล้ว");
  await takeOffers(page);
  await saved(page);
  const third = (await clip.draft())!.windowEdits.find(({ index }) => index === 3)!;
  assert.deepEqual([third.src, third.start, third.end], [src, undefined, ends], "the newer times stay");
  const rest = () => page.evaluate(() => {
    const notice = window.model.notices.find(({ id }) => id === "newer-subtitles");
    return notice && [notice.words, notice.buttons.map(({ name }) => name)];
  });
  assert.deepEqual(await rest(), ["ภาพที่แก้ค้างไว้ใส่กลับไม่ได้ ช่วงเดิมไม่อยู่แล้ว", ["ไม่ใช้"]], "the times are still kept, and that is said");
  await page.evaluate(() => window.model.notices.find(({ id }) => id === "newer-subtitles")!.buttons[0]!.run());
  await land(page);
  assert.deepEqual([await rest() ?? null, await kept(page)], [null, []], "dropped when the person says so");
  await close();
});

check("the page went away between the press and the order, and nothing was saved: the clip page orders nothing of it, and the detailed editor has it back", async () => {
  const clip = await studio.clip(CLIP);
  fullHour(clip);
  let src = "";
  let hangs = false;
  const { page, requests, go, onClipPage, detail, saves, close } = await unsavedInDetail(clip, async (at) => {
    src = await stock(at, clip, 1);
    await cut(at);
  }, ({ method, path }) => (hangs && method === "PUT" && path.endsWith("/subtitle-draft") ? "never" : undefined));
  hangs = true;
  await press(page);
  await until(page, () => Object.entries(localStorage).some(([key, value]) => key.startsWith("editor-v2-broll-apply:") && value.includes('"unsent"')));
  // A closed tab: nothing of the page goes on after this moment, and the browser keeps what it had then.
  const then = await page.evaluate(() => Object.entries(localStorage));
  await go("/nowhere");
  await page.evaluate((all) => { localStorage.clear(); for (const [key, value] of all) localStorage.setItem(key, value); }, then);
  hangs = false;
  saves(true);
  const asked = requests.length;
  await onClipPage();
  await takeOffers(page);
  await until(page, () => !window.clip.puttingPicturesIn);
  await theClipPageSaves(page);
  assert.deepEqual(orders(requests.slice(asked)), []);
  assert.equal((await clip.draft())?.windowEdits.length ?? 0, 0);
  assert.equal((await askForFile(page)).ok, true);
  await file(page);
  assert.deepEqual(await spent(clip), { ...NOTHING, fileJobs: 1, files: 1 });
  await detail();
  await offered(page);
  await takeOffers(page);
  await saved(page);
  const { windowEdits, brollTransition } = (await clip.draft())!;
  assert.deepEqual([windowEdits[0]!.src, brollTransition], [src, "cut"]);
  await close();
});

for (const full of [true, false]) {
  check(`the order went out, no answer came, and no save had worked: the clip page asks what came of it, ${full ? "and the refused pictures wait for the detailed editor" : "and they are in, for nothing"}`, async () => {
    const clip = await studio.clip(CLIP);
    fullHour(clip);
    let src = "";
    let cutOff = true;
    const { page, requests, onClipPage, detail, saves, close } = await unsavedInDetail(clip, async (at) => {
      src = await stock(at, clip, 1);
      await cut(at);
    }, ({ method, path }) => (cutOff && method === "POST" && path === "/api/videos/jobs" ? "cut" : undefined));
    await press(page);
    await until(page, () => window.clip.puttingPicturesIn);
    await until(page, () => Object.entries(localStorage).some(([key, value]) => key.startsWith("editor-v2-broll-apply:") && !value.includes('"unsent"')));
    if (!full) anHourLater(clip);
    cutOff = false;
    saves(true);
    const asked = requests.length;
    await onClipPage();
    await until(page, () => !window.clip.puttingPicturesIn);
    await theClipPageSaves(page);
    const again = orders(requests.slice(asked)).filter(({ mode }) => mode === "broll-rerender");
    assert.ok(again.length > 0 && again.every(({ mustBeFree }) => mustBeFree === true));
    if (full) {
      assert.equal((await clip.draft())?.windowEdits.length ?? 0, 0, "they have not become the clip page's own");
      assert.deepEqual([await spent(clip), await kept(page)], [NOTHING, ["detailed"]]);
      assert.equal((await askForFile(page)).ok, true);
      await file(page);
      assert.deepEqual(await spent(clip), { ...NOTHING, fileJobs: 1, files: 1 });
      await detail();
      await offered(page);
      await takeOffers(page);
      await saved(page);
      const { windowEdits, brollTransition } = (await clip.draft())!;
      assert.deepEqual([windowEdits[0]!.src, brollTransition], [src, "cut"]);
    } else {
      assert.equal((await clip.windowsInClip())[1]!.src, src);
      const { minutesUsed, pictureJobs } = await spent(clip);
      assert.deepEqual([minutesUsed, pictureJobs, await kept(page)], [0, 1, []]);
    }
    await close();
  });
}

// ── What a person sees of it ───────────────────────────────────────────────

const WAITS = "มีการแก้จากหน้าปรับแบบละเอียดที่ยังไม่ได้บันทึก";
const NOT_NOW = "ตอนนี้ยังเปิดหน้านั้นไม่ได้";
const inWords = (page: Page) => page.evaluate(() => document.body.innerText.replace(/\s+/g, ""));
const reads = (page: Page, words: string) => until(page, (wanted) => document.body.innerText.replace(/\s+/g, "").includes(wanted), words.replace(/\s+/g, ""));
const pressed = async (page: Page, words: string) => {
  const found = await page.waitForFunction((name) => [...document.querySelectorAll<HTMLElement>("button, a")].find((one) => one.innerText.trim() === name), { timeout: 20_000 }, words);
  await (found.asElement() as ElementHandle<HTMLElement>).evaluate((one) => one.click());
};
/** `/api/user/me` says whether this person has the new detailed editor. */
const withEditor = (clip: StudioClip, has: () => boolean) => async (request: Parameters<Answerer>[0]) => {
  if (request.path !== "/api/user/me") return undefined;
  const { body } = (await clip.answer(request))!;
  return { status: 200, body: { ...body as object, newEditorAvailable: has() } };
};

for (const [name, at, size] of [["finished", "", [1440, 900]], ["finished", "", [390, 844]], ["edit", "/edit", [1440, 900]], ["edit", "/edit", [390, 844]]] as const) {
  check(`the ${name} page at ${size[0]} wide says in one line that they wait, with the way there and a way to drop them`, async () => {
    const clip = await studio.clip(CLIP);
    const has = withEditor(clip, () => true);
    const { page, go, saves, close } = await unsavedInDetail(clip, (one) => stock(one, clip, 1), (request) => (request.path === "/api/user/me" ? has(request) as never : undefined));
    saves(true);
    await page.setViewport({ width: size[0], height: size[1] });
    await go(`/clip/${clip.id}${at}`);
    await reads(page, WAITS);
    assert.ok(!(await inWords(page)).includes(NOT_NOW.replace(/\s+/g, "")));
    await shoot(page, `waits-for-detailed-${name}`);
    assert.deepEqual(await sidewaysScroll(page), []);
    await pressed(page, "เปิดดู");
    await until(page, () => location.search.includes("detail=1"));
    assert.equal(await page.evaluate(() => location.pathname + location.search), addressOf(clip));
    // The film of the harness stands in the computer layout.
    await page.setViewport({ width: 1440, height: 900 });
    await ready(page);
    await offered(page);
    // Not taken there, but dropped on the clip page: nobody asks again.
    await page.setViewport({ width: size[0], height: size[1] });
    await go(`/clip/${clip.id}${at}`);
    await reads(page, WAITS);
    await pressed(page, "ทิ้ง");
    await until(page, (words) => !document.body.innerText.replace(/\s+/g, "").includes(words), WAITS);
    assert.deepEqual(await kept(page), []);
    await page.setViewport({ width: 1440, height: 900 });
    await go(addressOf(clip));
    await ready(page);
    assert.equal(await page.evaluate(() => window.clip.restore), null);
    // The words may have gone by themselves, after the server broke on the picture.
    assert.deepEqual((await clip.draft())?.windowEdits ?? [], []);
    await close();
  });
}

check("the new editor was closed for this person meanwhile: said once, kept, everything else works, and it is back with the editor", async () => {
  const clip = await studio.clip(CLIP);
  let open = false;
  const has = withEditor(clip, () => open);
  let src = "";
  const { page, go, detail, saves, close } = await unsavedInDetail(clip, async (one) => { src = await stock(one, clip, 1); },
    (request) => (request.path === "/api/user/me" ? has(request) as never : undefined));
  saves(true);
  const own = `/clip/${clip.id}`;
  await go(own);
  await reads(page, `${WAITS}${NOT_NOW}`);
  assert.ok(!(await inWords(page)).includes("เปิดดู"), "no way to a page that does not open");
  await shoot(page, "waits-editor-closed");
  await pressed(page, "เก็บไว้ก่อน");
  await until(page, (words) => !document.body.innerText.replace(/\s+/g, "").includes(words), WAITS);
  await go(own);
  await reads(page, "ดาวน์โหลดคลิป");
  await land(page);
  assert.ok(!(await inWords(page)).includes(WAITS), "not again");
  await pressed(page, "ดาวน์โหลดคลิป");
  await reads(page, "เริ่มดาวน์โหลดแล้ว");
  assert.deepEqual([await spent(clip), await kept(page)], [{ ...NOTHING, fileJobs: 1, files: 1 }, ["detailed"]]);
  open = true;
  await go(own);
  await reads(page, WAITS);
  await detail();
  await offered(page);
  await takeOffers(page);
  await saved(page);
  assert.equal((await clip.draft())!.windowEdits[0]!.src, src);
  await close();
});

check("the old editor, for whoever has no new one: it says once that they are kept, and takes nothing of them", async () => {
  const clip = await studio.clip(CLIP);
  const { page, go, detail, saves, close } = await unsavedInDetail(clip, async (one) => { await stock(one, clip, 1); await cut(one); });
  saves(true);
  const old = async () => { await go(as(clip, "old-editor")); await until(page, () => window.old?.editor.videoRef.current != null); await land(page); };
  await old();
  await reads(page, "เก็บไว้ในเครื่องนี้");
  assert.deepEqual(await page.evaluate(() => [window.old.editor.pendingBrollEditCount, window.old.editor.restorableSubtitleDraft]), [0, null]);
  await old();
  await page.evaluate(() => new Promise((done) => setTimeout(done, 500)));
  assert.ok(!(await inWords(page)).includes("เก็บไว้ในเครื่องนี้"));
  assert.deepEqual(await kept(page), ["detailed"]);
  await detail();
  await offered(page);
  await close();
});

check("whoever never used the detailed editor: a picture the clip page could not save is offered there as ever, and nothing else is kept or said", async () => {
  const clip = await studio.clip(CLIP);
  let lost = true;
  const { page, close } = await visit(clip, { open: false, netErrors: true, answer: (request) => (
    lost && request.method === "PUT" && request.path.endsWith("/subtitle-draft") ? { status: 500, body: { error: "save_failed" } } : clip.answer(request)) });
  page.on("dialog", (dialog) => void dialog.accept().catch(() => {}));
  await page.evaluate((to) => window.__go(to), as(clip, "clip-page"));
  await ready(page);
  const src = clip.stock("news");
  await page.evaluate((one) => window.clip.setPicture(1, { kind: "stock", src: one, keyword: "ข่าว", clipDuration: 7 }), src);
  await until(page, () => window.clip.save === "unsaved" && Object.keys(localStorage).some((key) => key.startsWith("editor-v2-subtitle-draft:")));
  assert.deepEqual(await kept(page), ["ordinary"]);
  await page.reload();
  await ready(page);
  await offered(page);
  assert.equal(await page.evaluate(() => window.clip.detailedEdits ?? null), null);
  lost = false;
  await takeOffers(page);
  await theClipPageSaves(page);
  assert.equal((await clip.draft())!.windowEdits[0]!.src, src);
  assert.ok(!JSON.stringify(await clip.draft()).includes("freeOnly"));
  assert.deepEqual(await kept(page), []);
  await close();
});

// ── Tabs beside each other, and a browser without room: a copy belongs to whoever wrote it ─

/** What stands under this page's own name in the browser, or null. */
const copyIn = (page: Page, place: "detailed" | "ordinary") => page.evaluate((wanted) => {
  const key = Object.keys(localStorage).find((name) => name.startsWith("editor-v2-subtitle-draft:") && name.endsWith(":detailed") === (wanted === "detailed"));
  return key ? JSON.parse(localStorage.getItem(key)!) as { captions: { text: string }[]; unsavedPictures?: { windows: unknown[]; transition?: string } } : null;
}, place);
const isKept = (page: Page, words: string) => until(page, (wanted) => Object.entries(localStorage).some(([key, value]) => key.startsWith("editor-v2-subtitle-draft:") && value.includes(wanted)), words);
const isGone = (page: Page) => until(page, () => !Object.keys(localStorage).some((key) => key.startsWith("editor-v2-subtitle-draft:")));
/** The button of the offer, pressed once: also when it stands there no longer rightly. */
const answers = async (page: Page, button: "กู้คืน" | "ไม่ใช้") => {
  await page.evaluate((wanted) => window.model.notices.find(({ id }) => id === "newer-subtitles")!.buttons.find(({ name }) => name === wanted)!.run(), button);
  await land(page);
};
const offerSays = (page: Page) => page.evaluate(() => window.model.notices.find(({ id }) => id === "newer-subtitles")?.words ?? null);
/** While something is offered the page goes on saying that not everything is saved: this is about what stands on it. */
const ownIsSaved = (page: Page) => until(page, () => !window.clip.editor.hasUnsavedSubtitleEdits);
const nothingOffered = (page: Page) => until(page, () => window.clip.restore === null);
const longerThanAWord = (page: Page) => page.evaluate(() => new Promise((done) => setTimeout(done, 1_500)));
/** What the detailed editor shows of the clip, and what the server has of it. */
const onScreen = (page: Page) => act(page, ({ picture, words }) => ({
  ends: picture.transitionDefault.value, src: picture.windows[1]!.picture?.src ?? null, text: words.captions[0]!.text,
}));

/** Two tabs of one browser, opened before anything was changed. Saves fail until `saves(true)`. */
async function twoTabs(clip: StudioClip, pages: ["detailed" | "clip-page", "detailed"] = ["detailed", "detailed"]) {
  let lost = true;
  const answer: Answerer = (request) => (lost && request.method === "PUT" && request.path.endsWith("/subtitle-draft")
    ? { status: 500, body: { error: "save_failed" } } : clip.answer(request));
  const yes = (page: Page) => page.on("dialog", (dialog) => void dialog.accept().catch(() => {}));
  const first = pages[0] === "detailed" ? await visit(clip, { netErrors: true, answer }) : await visit(clip, { open: false, netErrors: true, answer });
  if (pages[0] !== "detailed") {
    await first.page.evaluate((to) => window.__go(to), as(clip, "clip-page"));
    await ready(first.page);
  }
  const second = await visit(clip, { netErrors: true, beside: first.page });
  yes(first.page);
  yes(second.page);
  /** A closed tab, once what it did stands in the browser. */
  const closes = async (page: Page, words?: string) => {
    if (words) await isKept(page, words);
    await page.goto(new URL("/nowhere", page.url()).href);
  };
  return { a: first.page, b: second.page, requests: first.requests, saves: (does: boolean) => { lost = !does; }, closes, close: async () => { await second.close(); await first.close(); } };
}

for (const [name, does] of [
  ["a file is made", async (page: Page) => { await press(page); await file(page); }],
  ["words are saved", async (page: Page) => { await act(page, (model) => model.words.setText(0, "แก้ในแท็บนี้")); await ownIsSaved(page); }],
] as const) {
  check(`C: a second tab that never saw what the first could not save: ${name} there, and the first one's change is still offered`, async () => {
    const clip = await studio.clip(CLIP);
    const { a, b, saves, closes, close } = await twoTabs(clip);
    await cut(a);
    await closes(a, '"cut"');
    saves(true);
    await does(b);
    assert.equal((await copyIn(b, "detailed"))?.unsavedPictures?.transition, "cut", "it is no part of that file or save");
    // This tab learns of it, and the person need not load it anew.
    await offered(b);
    await b.reload();
    await ready(b);
    await offered(b);
    assert.equal((await onScreen(b)).ends, "dissolve", "nothing comes back by itself");
    await answers(b, "กู้คืน");
    await saved(b);
    assert.equal((await clip.draft())!.brollTransition, "cut");
    if (name === "words are saved") assert.equal((await clip.draft())!.captions[0]!.text, "แก้ในแท็บนี้");
    await isGone(b);
    await b.reload();
    await ready(b);
    assert.equal(await b.evaluate(() => window.clip.restore), null, "it is said once");
    await close();
  });
}

check("C: words of the clip page that no server has, and then another change in a detailed tab that was open before: both are kept, and both come back", async () => {
  const clip = await studio.clip(CLIP);
  const { a, b, saves, closes, close } = await twoTabs(clip, ["clip-page", "detailed"]);
  await typeOnClipPage(a, "พิมพ์ในหน้าคลิป");
  await closes(a, "พิมพ์ในหน้าคลิป");
  await cut(b);
  await isKept(b, '"cut"');
  assert.deepEqual([await kept(b), (await copyIn(b, "ordinary"))?.captions[0]!.text], [["detailed", "ordinary"], "พิมพ์ในหน้าคลิป"]);
  await b.reload();
  await ready(b);
  saves(true);
  // The older one is asked about first.
  await offered(b);
  assert.equal(await offerSays(b), "มีซับที่แก้ค้างไว้ในเครื่องนี้");
  await answers(b, "กู้คืน");
  await offered(b);
  assert.equal(await offerSays(b), "มีการแก้ค้างไว้ในเครื่องนี้");
  await answers(b, "กู้คืน");
  await saved(b);
  const { brollTransition, captions } = (await clip.draft())!;
  assert.deepEqual([brollTransition, captions[0]!.text], ["cut", "พิมพ์ในหน้าคลิป"]);
  await isGone(b);
  await b.reload();
  await ready(b);
  assert.equal(await b.evaluate(() => window.clip.restore), null);
  await close();
});

for (const button of ["ไม่ใช้", "กู้คืน"] as const) {
  check(`D: the copy that is offered has changed in another tab since: "${button}" does nothing to it, the newer one is offered, and the person answers again`, async () => {
    const clip = await studio.clip(CLIP);
    const { a, b, saves, closes, close } = await twoTabs(clip);
    await cut(a);
    await isKept(a, '"cut"');
    await b.reload();
    await ready(b);
    await offered(b);
    const src = await stock(a, clip, 1);
    await isKept(a, src);
    // At this very moment the other tab knows nothing of it yet.
    await b.evaluate((wanted) => window.model.notices.find(({ id }) => id === "newer-subtitles")!.buttons.find(({ name }) => name === wanted)!.run(), button);
    await land(b);
    assert.deepEqual([(await copyIn(b, "detailed"))?.unsavedPictures?.windows.length, await offerSays(b)], [1, "การแก้ที่ค้างไว้เพิ่งเปลี่ยนจากอีกหน้าหนึ่ง เลือกอีกครั้ง"]);
    assert.equal((await onScreen(b)).ends, "dissolve", "nothing of it was brought back");
    await closes(a);
    saves(true);
    await answers(b, button);
    await nothingOffered(b);
    if (button === "กู้คืน") {
      await saved(b);
      const { brollTransition, windowEdits } = (await clip.draft())!;
      assert.deepEqual([brollTransition, windowEdits[0]!.src], ["cut", src]);
    } else await longerThanAWord(b);
    await isGone(b);
    await b.reload();
    await ready(b);
    assert.deepEqual([await b.evaluate(() => window.clip.restore), (await onScreen(b)).ends], [null, button === "กู้คืน" ? "cut" : "dissolve"]);
    await close();
  });
}

check("D: two tabs offer the same copy. Thrown away in one, the other one brings nothing back, and its offer goes away", async () => {
  const clip = await studio.clip(CLIP);
  const { a, b, saves, close } = await twoTabs(clip);
  await cut(a);
  await isKept(a, '"cut"');
  for (const page of [a, b]) {
    await page.reload();
    await ready(page);
    await offered(page);
  }
  saves(true);
  await answers(a, "ไม่ใช้");
  await answers(b, "กู้คืน");
  assert.deepEqual([await b.evaluate(() => window.clip.restore), (await onScreen(b)).ends], [null, "dissolve"]);
  await longerThanAWord(b);
  assert.deepEqual([(await clip.draft())?.brollTransition, await kept(b)], [undefined, []]);
  await close();
});

check("an open tab learns by itself that a copy has come, has changed and is gone, but hears nothing of what another tab is just saving", async () => {
  const clip = await studio.clip(CLIP);
  const { a, b, saves, close } = await twoTabs(clip);
  await cut(a);
  await until(b, () => window.clip.restore !== null && !window.clip.editor.restorableSubtitleDraft!.unsavedPictures!.windows.length);
  await stock(a, clip, 1);
  await until(b, () => window.clip.editor.restorableSubtitleDraft?.unsavedPictures?.windows.length === 1);
  saves(true);
  await saved(a);
  await nothingOffered(b);
  await b.evaluate(() => {
    window.left.length = 0;
    window.setInterval(() => { if (window.clip.restore) window.left.push(true); }, 20);
  });
  await act(a, (model) => model.words.setText(0, "บันทึกได้"));
  await saved(a);
  await longerThanAWord(b);
  assert.deepEqual(await b.evaluate(() => window.left), []);
  await close();
});

check("both tabs have changes that no server has: each keeps its own beside the other's, and neither hides anything", async () => {
  const clip = await studio.clip(CLIP);
  const { a, b, saves, closes, close } = await twoTabs(clip);
  await cut(a);
  await isKept(a, '"cut"');
  const src = await stock(b, clip, 1);
  await isKept(b, src);
  const both = (await copyIn(b, "detailed"))!.unsavedPictures!;
  assert.deepEqual([both.transition, both.windows.length], ["cut", 1]);
  // Saved in one of them, the other one's still waits.
  await closes(a, '"cut"');
  saves(true);
  await ownIsSaved(b);
  await until(b, () => window.clip.restore !== null);
  const left = (await copyIn(b, "detailed"))!.unsavedPictures!;
  assert.deepEqual([left.transition, left.windows.length], ["cut", 0]);
  await answers(b, "กู้คืน");
  await saved(b);
  const { brollTransition, windowEdits } = (await clip.draft())!;
  assert.deepEqual([brollTransition, windowEdits[0]!.src], ["cut", src]);
  await isGone(b);
  await close();
});

/** The storage event of another tab has been looked at. */
const hasLooked = (page: Page) => page.evaluate(() => new Promise((done) => setTimeout(done, 2_500)));
for (const [name, from, does, more, holds] of [
  ["a way from picture to picture", "detailed", cut, async () => {}, '"cut"'],
  ["the same with a picture beside it", "detailed", cut, async (page: Page, clip: StudioClip) => { await stock(page, clip, 1); }, '"cut"'],
  ["words of the clip page", "clip-page", (page: Page) => typeOnClipPage(page, "พิมพ์ในหน้าคลิป"), async () => {}, "พิมพ์ในหน้าคลิป"],
] as const) {
  check(`F: this tab does what a closed one could not save, and takes it back. What the other one left is still there: ${name}`, async () => {
    const clip = await studio.clip(CLIP);
    const { a, b, saves, closes, close } = await twoTabs(clip, [from, "detailed"]);
    const same = (page: Page) => (from === "detailed" ? cut(page) : act(page, (model, text) => model.words.setText(0, text), holds));
    await does(a);
    await closes(a, holds);
    await same(b);
    await more(b, clip);
    await hasLooked(b);
    assert.equal(await b.evaluate(() => window.clip.restore), null, "it says no more than the screen");
    for (let steps = name.includes("beside") ? 2 : 1; steps > 0; steps -= 1) await undo(b);
    await offered(b);
    await isKept(b, holds);
    assert.deepEqual([(await onScreen(b)).ends, (await copyIn(b, "detailed"))?.unsavedPictures?.windows.length ?? 0], ["dissolve", 0]);
    await b.reload();
    await ready(b);
    await offered(b);
    assert.equal(await clip.draft(), null, "no server has it");
    // Done once more by hand and saved, there is nothing left to ask.
    await same(b);
    await nothingOffered(b);
    saves(true);
    await saved(b);
    await isGone(b);
    const { brollTransition, captions } = (await clip.draft())!;
    assert.equal(from === "detailed" ? brollTransition : captions[0]!.text, from === "detailed" ? "cut" : holds);
    await close();
  });
}

check("G: what is offered changes while it is on screen: the banner says so, and the first press after that throws nothing away", async () => {
  const clip = await studio.clip(CLIP);
  const { a, b, closes, close } = await twoTabs(clip);
  await cut(a);
  await isKept(a, '"cut"');
  await b.reload();
  await ready(b);
  await offered(b);
  assert.equal(await offerSays(b), "มีการแก้ค้างไว้ในเครื่องนี้");
  const src = await stock(a, clip, 1);
  await closes(a, src);
  // Nobody has pressed anything: the page has heard of it by itself.
  await until(b, () => window.clip.editor.restorableSubtitleDraft?.unsavedPictures?.windows.length === 1);
  assert.equal(await offerSays(b), "การแก้ที่ค้างไว้เพิ่งเปลี่ยนจากอีกหน้าหนึ่ง");
  await answers(b, "ไม่ใช้");
  assert.deepEqual([(await copyIn(b, "detailed"))?.unsavedPictures?.windows.length, await offerSays(b)], [1, "การแก้ที่ค้างไว้เพิ่งเปลี่ยนจากอีกหน้าหนึ่ง เลือกอีกครั้ง"]);
  await answers(b, "ไม่ใช้");
  await nothingOffered(b);
  await longerThanAWord(b);
  await isGone(b);
  await b.reload();
  await ready(b);
  assert.deepEqual([await b.evaluate(() => window.clip.restore), (await onScreen(b)).ends], [null, "dissolve"]);
  await close();
});

for (const [name, from, does, holds] of [
  ["a change of the detailed editor is found again after a reload", "detailed", cut, '"cut"'],
  ["words of the clip page are held by this page, and leaving is asked about", "clip-page", (page: Page) => typeOnClipPage(page, "พิมพ์ในหน้าคลิป"), "พิมพ์ในหน้าคลิป"],
] as const) {
  check(`H: the clip gets a new video while the browser takes no more copies: ${name}`, async () => {
    const clip = await studio.clip(CLIP);
    const { a, b, saves, closes, close } = await twoTabs(clip, [from, "detailed"]);
    await does(a);
    await closes(a, holds);
    await b.reload();
    await ready(b);
    await offered(b);
    saves(true);
    const src = await stock(b, clip, 1);
    await ownIsSaved(b);
    // Reading and removing go on as always.
    const before = await b.evaluate(() => {
      const { setItem } = Storage.prototype;
      Storage.prototype.setItem = function (key, value) {
        if (key.startsWith("editor-v2-subtitle-draft:")) throw new DOMException("Quota exceeded", "QuotaExceededError");
        setItem.call(this, key, value);
      };
      return window.clip.baseJobId;
    });
    await press(b);
    await file(b);
    assert.notEqual(await b.evaluate(() => window.clip.baseJobId), before);
    assert.equal((await clip.windowsInClip())[1]!.src, src);
    await isKept(b, holds);
    await offered(b);
    if (from === "detailed") {
      await b.reload();
      await ready(b);
      await offered(b);
    } else {
      assert.equal(await b.evaluate(() => dispatchEvent(new Event("beforeunload", { cancelable: true }))), false, "leaving loses it, so it is asked");
    }
    await answers(b, "กู้คืน");
    await saved(b);
    const { brollTransition, captions } = (await clip.draft())!;
    assert.equal(from === "detailed" ? brollTransition : captions[0]!.text, from === "detailed" ? "cut" : holds);
    await isGone(b);
    assert.equal(await b.evaluate(() => dispatchEvent(new Event("beforeunload", { cancelable: true }))), true);
    await b.reload();
    await ready(b);
    assert.equal(await b.evaluate(() => window.clip.restore), null);
    await close();
  });
}

/** Not one more letter fits into this browser. */
const fill = (page: Page) => page.evaluate(() => {
  let text = "";
  for (let more = 2 ** 23; more >= 1; more = Math.floor(more / 2)) {
    try { localStorage.setItem("full", text + "x".repeat(more)); text += "x".repeat(more); } catch { /* less */ }
  }
  try { localStorage.setItem("full", `${text}x`); return false; } catch { return true; }
});
const journal = (page: Page) => page.evaluate(() => {
  const [, value] = Object.entries(localStorage).find(([key]) => key.startsWith("editor-v2-broll-apply:")) ?? [];
  return value ? JSON.parse(value) as { jobId: string | null; expectedPendingRevision: unknown; brollTransition?: string; draftEdits: unknown[] } : null;
});

/** An order of the detailed editor that was cut off with nothing saved: the journal is all there is of it. */
async function cutOffOrder(clip: StudioClip, how: "press" | "refused" | "failed") {
  let src = "";
  let hangs = false;
  let cutOff = how !== "press";
  let key = "";
  const jobId = "job-that-failed";
  const opened = await unsavedInDetail(clip, async (at) => { src = await stock(at, clip, 1); await cut(at); }, ({ method, path, body }) => {
    // Its order still goes out while the page closes: here it does not arrive.
    if (hangs && (path === "/api/videos/jobs" || (method === "PUT" && path.endsWith("/subtitle-draft")))) return "never";
    if (path === `/api/videos/jobs/${jobId}`) {
      return cutOff ? "never" : { status: 200, body: { id: jobId, projectId: clip.id, idempotencyKey: key, status: "failed", errorMessage: "render failed" } };
    }
    if (!cutOff || method !== "POST" || path !== "/api/videos/jobs") return undefined;
    key = (body as { idempotencyKey: string }).idempotencyKey;
    return how === "refused" ? "cut" : { status: 202, body: { jobId, projectId: clip.id, idempotencyKey: key } };
  });
  const { page, go } = opened;
  hangs = how === "press";
  await press(page);
  await until(page, (wanted) => Object.entries(localStorage).some(([name, value]) => name.startsWith("editor-v2-broll-apply:")
    && (wanted === "press" ? value.includes('"unsent"') : wanted === "refused" ? !value.includes('"unsent"') : value.includes("job-that-failed"))), how);
  const then = await page.evaluate(() => Object.entries(localStorage).filter(([key]) => !key.startsWith("editor-v2-subtitle-draft:")));
  await go("/nowhere");
  await page.evaluate((all) => { localStorage.clear(); for (const [key, value] of all) localStorage.setItem(key, value); }, then);
  hangs = false;
  cutOff = false;
  opened.saves(true);
  return { ...opened, src };
}
const WAITING = "มีการแก้จากหน้าปรับแบบละเอียดที่ยังไม่ได้บันทึก";

for (const how of ["press", "refused", "failed"] as const) {
  check(`E: the browser is full, and an order of the detailed editor ${{ press: "never went out", refused: "is refused", failed: "comes to nothing" }[how]}: it stays, the clip page says so and works as ever, and with room again it all comes back`, async () => {
    const clip = await studio.clip(CLIP);
    fullHour(clip);
    const { page, requests, go, onClipPage, detail, close, src } = await cutOffOrder(clip, how);
    assert.equal(await fill(page), true, "there is no room");
    const asked = requests.length;
    await onClipPage();
    await until(page, () => !window.clip.puttingPicturesIn && window.clip.detailedEdits !== null);
    const { jobId, brollTransition, draftEdits } = (await journal(page))!;
    assert.deepEqual([jobId, brollTransition, draftEdits.length, await kept(page)], [null, "cut", 1, []]);
    // Ordinary work goes on, and nothing of the order goes with it.
    await typeOnClipPage(page, "พิมพ์ในหน้าคลิป");
    await until(page, () => window.clip.save === "saved" && window.clip.captions[0]!.text === "พิมพ์ในหน้าคลิป");
    assert.equal((await askForFile(page)).ok, true);
    await file(page);
    assert.ok(orders(requests.slice(asked)).filter(({ mode }) => mode === "broll-rerender").every(({ mustBeFree }) => mustBeFree === true));
    assert.deepEqual([(await clip.draft())?.windowEdits.length ?? 0, await spent(clip)], [0, { ...NOTHING, fileJobs: 1, files: 1 }]);
    // The clip has another video by now, and there is still no room.
    await go(`/clip/${clip.id}`);
    await until(page, (words) => document.body.innerText.replace(/\s+/g, "").includes(words), WAITING);
    assert.ok(await journal(page));
    // Room again: it is tried once more, and has its place.
    await page.evaluate(() => localStorage.removeItem("full"));
    await onClipPage();
    await until(page, () => window.clip.detailedEdits !== null);
    assert.deepEqual([await journal(page), await kept(page)], [null, ["detailed"]]);
    await detail();
    await offered(page);
    await answers(page, "กู้คืน");
    await saved(page);
    const draft = (await clip.draft())!;
    assert.deepEqual([draft.windowEdits[0]!.src, draft.brollTransition, draft.captions[0]!.text, Boolean(draft.freeOnly)], [src, "cut", "พิมพ์ในหน้าคลิป", true]);
    await isGone(page);
    await close();
  });
}

for (const how of ["press", "refused"] as const) {
  check(`E: the same in the old editor, ${how === "press" ? "before the order went out" : "with the refusal"}: it stays, nothing of it becomes that page's own, and with room again it is kept`, async () => {
    const clip = await studio.clip(CLIP);
    fullHour(clip);
    const { page, go, detail, close, src } = await cutOffOrder(clip, how);
    await fill(page);
    const old = async () => {
      await go(as(clip, "old-editor"));
      await until(page, () => window.old?.editor.videoRef.current != null && !window.old.editor.applyingWindows && window.old.editor.detailedEdits !== null);
    };
    await old();
    assert.deepEqual([(await journal(page))?.draftEdits.length, await kept(page), await page.evaluate(() => window.old.editor.pendingBrollEditCount)], [1, [], 0]);
    await page.evaluate(() => localStorage.removeItem("full"));
    await old();
    assert.deepEqual([await journal(page), await kept(page)], [null, ["detailed"]]);
    await detail();
    await offered(page);
    await answers(page, "กู้คืน");
    await saved(page);
    assert.deepEqual([(await clip.draft())!.windowEdits[0]!.src, await spent(clip)], [src, NOTHING]);
    await close();
  });
}

check("E: the same in the detailed editor itself: without room the order stays until the server has its pictures", async () => {
  const clip = await studio.clip(CLIP);
  fullHour(clip);
  const { page, detail, saves, close, src } = await cutOffOrder(clip, "press");
  saves(false);
  await fill(page);
  await detail();
  await until(page, () => window.clip.windows.some(({ edit }) => edit !== null) && !window.clip.puttingPicturesIn);
  assert.ok(await journal(page));
  assert.equal((await onScreen(page)).src, src);
  saves(true);
  await until(page, () => window.model.save.state === "saved");
  const { windowEdits, brollTransition } = (await clip.draft())!;
  assert.deepEqual([windowEdits[0]!.src, brollTransition], [src, "cut"]);
  await until(page, () => !Object.keys(localStorage).some((key) => key.startsWith("editor-v2-broll-apply:")));
  assert.deepEqual(await kept(page), []);
  await close();
});

check("E: thrown away on the clip page while there is no room for it, it is gone, and nobody asks again", async () => {
  const clip = await studio.clip(CLIP);
  const { page, go, detail, close } = await cutOffOrder(clip, "press");
  await fill(page);
  await go(`/clip/${clip.id}`);
  await reads(page, WAITING);
  await pressed(page, "ทิ้ง");
  await until(page, (words) => !document.body.innerText.replace(/\s+/g, "").includes(words), WAITING);
  assert.deepEqual([await journal(page), await kept(page)], [null, []]);
  await page.evaluate(() => localStorage.removeItem("full"));
  await detail();
  assert.deepEqual([await page.evaluate(() => window.clip.restore), (await onScreen(page)).ends, await clip.draft()], [null, "dissolve", null]);
  await close();
});

// ── The file is made of what the person sees ───────────────────────────────

const ASKED = { step: "ask", note: "คลิปนี้ถูกแก้จากที่อื่น ดูแล้วกดอีกครั้ง" };
const titleOf = (clip: StudioClip) => (clip.burns().at(-1) as { headlineHook?: { headline: string } } | undefined)?.headlineHook?.headline;
check("another window has another headline and this one, untouched, does not know: no file, the newest comes, the next press makes it", async () => {
  const clip = await studio.clip(CLIP);
  const { page, close } = await visit(clip, { netErrors: true });
  await elsewhere(clip, async (other) => { await headline(other, "ของอีกหน้าต่าง"); await saved(other); });
  await press(page);
  await until(page, () => window.model.exporting.state.step === "ask" && window.model.exporting.state.note !== null || window.model.exporting.state.step === "ready");
  assert.deepEqual(await box(page), ASKED);
  assert.deepEqual(await spent(clip), NOTHING);
  await until(page, () => window.model.headline.value.headline === "ของอีกหน้าต่าง");
  await press(page);
  await step(page, "ready");
  assert.equal(titleOf(clip), "ของอีกหน้าต่าง");
  assert.deepEqual(await spent(clip), { ...NOTHING, fileJobs: 1, files: 1 });
  await close();
});

check("the own headline cannot be saved: no file is made without it, and the press says so", async () => {
  const clip = await studio.clip(CLIP);
  let broken = true;
  const { page, close } = await visit(clip, { netErrors: true, answer: async (request) =>
    broken && request.method === "PATCH" ? { status: 500, body: { error: "internal_error" } } : clip.answer(request) });
  await headline(page, "ยังไม่ได้บันทึก");
  await press(page);
  await step(page, "failed");
  assert.deepEqual(await spent(clip), NOTHING);
  broken = false;
  await saved(page);
  await press(page);
  await step(page, "ready");
  assert.equal(titleOf(clip), "ยังไม่ได้บันทึก");
  await close();
});

check("another window changes the headline while the pictures go in: they are in, and no file is made before it is looked at", async () => {
  const clip = await studio.clip(CLIP);
  const { page, close } = await visit(clip, { netErrors: true });
  const src = await stock(page, clip, 1);
  await saved(page);
  clip.rest();
  await press(page);
  await step(page, "pictures");
  await until(page, () => window.clip.puttingPicturesIn);
  await elsewhere(clip, async (other) => { await headline(other, "ของอีกหน้าต่าง"); await saved(other); });
  clip.go();
  await until(page, () => window.model.exporting.state.step === "ask" || window.model.exporting.state.step === "ready");
  assert.deepEqual(await box(page), ASKED);
  assert.equal((await clip.windowsInClip())[1]!.src, src);
  assert.deepEqual(await spent(clip), { ...NOTHING, pictureJobs: 1 });
  await close();
});

check("the clip page asks for its file as it always did, whatever another window has saved", async () => {
  const clip = await studio.clip(CLIP);
  const { page, requests, close } = await clipPage(clip);
  await elsewhere(clip, async (other) => { await headline(other, "ของอีกหน้าต่าง"); await saved(other); });
  assert.equal((await askForFile(page)).ok, true);
  await file(page);
  assert.ok(orders(requests).every((order) => !("expectedProjectRevision" in order)));
  assert.deepEqual(await spent(clip), { ...NOTHING, fileJobs: 1, files: 1 });
  await close();
});

await harness.finish();
