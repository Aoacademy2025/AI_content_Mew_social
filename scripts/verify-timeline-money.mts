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
import { shoot } from "./clip-browser-harness.mts";
import type { StudioClip } from "./clip-studio-server.ts";
import { CLIP, openTimelineStudio } from "./timeline-studio-harness.mts";

const { studio, harness, check, until, addressOf, ready, visit, saved, act } = await openTimelineStudio({ charges: true });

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

check("a picture the detailed editor could not save: the clip page brings it back from this browser, and it is free only there too", async () => {
  const clip = await studio.clip(CLIP);
  fullHour(clip);
  let lost = true;
  let refused = 0;
  const { page, close } = await visit(clip, {
    netErrors: true,
    answer: (request) => {
      if (!lost || request.method !== "PUT" || !request.path.endsWith("/subtitle-draft")) return clip.answer(request);
      refused += 1;
      return { status: 500, body: { error: "save_failed" } };
    },
  });
  page.on("dialog", (dialog) => void dialog.accept());
  const src = await stock(page, clip, 1);
  await until(page, () => window.model.save.state === "unsaved");
  assert.ok(refused > 0);
  assert.equal(await clip.draft(), null);
  await page.evaluate((to) => history.replaceState(null, "", to), as(clip, "clip-page"));
  await page.reload();
  lost = false;
  await ready(page);
  await until(page, () => window.clip.restore !== null);
  await page.evaluate(() => { window.clip.restore!.restore(); });
  await until(page, () => window.clip.save === "saved" && window.clip.windows.some(({ edit }) => edit !== null));
  assert.equal((await clip.draft())!.windowEdits[0]!.src, src);
  const told = await askForFile(page);
  assert.equal(told.ok ? "" : told.code, "pictures_later");
  assert.deepEqual(await spent(clip), NOTHING);
  await close();
});

check("another picture in that place, chosen on the clip page, is that page's own: today's price", async () => {
  const { clip } = await refusedClip();
  const { page, requests, close } = await clipPage(clip);
  const src = await setPicture(page, clip, 1, "tips");
  assert.equal((await askForFile(page)).ok, true);
  await file(page);
  assert.equal((await clip.windowsInClip())[1]!.src, src);
  assert.ok(orders(requests).every((order) => !("mustBeFree" in order)));
  assert.deepEqual(await spent(clip), { minutesUsed: 1, usageCount: 0, pictureJobs: 1, fileJobs: 1, files: 1 });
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

check("for whoever has no new editor the eleventh picture is what it was: it goes in, for a minute", async () => {
  const clip = await studio.clip(CLIP);
  fullHour(clip);
  const { page, close } = await clipPage(clip);
  await setPicture(page, clip, 1);
  assert.ok(!JSON.stringify(await clip.draft()).includes("freeOnly"));
  assert.equal((await askForFile(page)).ok, true);
  await file(page);
  assert.deepEqual(await spent(clip), { minutesUsed: 1, usageCount: 0, pictureJobs: 1, fileJobs: 1, files: 1 });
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

check("an hour later it goes in from the clip page, for nothing, and what is chosen there next is today's again", async () => {
  const { clip, src } = await refusedClip();
  anHourLater(clip);
  const { page, close } = await clipPage(clip);
  assert.equal((await askForFile(page)).ok, true);
  await file(page);
  assert.equal((await clip.windowsInClip())[1]!.src, src);
  assert.deepEqual(await spent(clip), { ...NOTHING, pictureJobs: 1, fileJobs: 1, files: 1 });
  fullHour(clip);
  await setPicture(page, clip, 1, "tips");
  assert.equal((await askForFile(page)).ok, true);
  await until(page, () => window.clip.latestFile?.state === "ready" && window.clip.windows.every(({ edit }) => edit === null));
  assert.equal((await spent(clip)).minutesUsed, 1);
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
