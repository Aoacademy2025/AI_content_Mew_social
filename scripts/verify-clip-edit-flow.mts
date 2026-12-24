/**
 * The edit page put together (redesign step 4, task 15b): the real page on the real session, routes, worker and draft of
 * `clip-studio-server.ts`. Every kind of change is seen in the clip at once, saved, there in a second browser, and undone
 * by "ย้อนกลับ". What the file is told is what is on screen. Nothing is lost with a closed page or without a net.
 *
 * Run: node --conditions=react-server --import tsx scripts/verify-clip-edit-flow.mts
 * CLIP_SHOTS=<dir>, CLIP_ONLY=<words>: see `clip-browser-harness.mts`.
 */
import assert from "node:assert/strict";
import type { Page } from "puppeteer";
import { CLIP_SIZES, PATIENCE_MS, everySize, land, measure, openHarness, shoot, type Answerer, type OpenClip } from "./clip-browser-harness.mts";
import { openStudio, type StudioClip, type StudioClipOptions } from "./clip-studio-server.ts";

declare global {
  interface Window { __go: (href: string) => void; __files: string[] }
}

const [PC, , PHONE, LOW_PHONE] = CLIP_SIZES;
const LINES = ["แมวขี้เกียจ นอนทั้งวัน", "หมาขยัน เฝ้าบ้าน", "กาแฟแก้วแรก ตอนเช้า", "ฝนตก รถติด", "กลับถึงบ้าน แล้วนอน", "พรุ่งนี้ เจอกันใหม่"];
const CLIP: StudioClipOptions = { lines: LINES, durationMs: 18_000 };
/** Two Thai words stand together: the cards of a row are joined without a space. */
const ROWS = LINES.map((line) => line.replace(" ", ""));

// ── The page, at its own address ───────────────────────────────────────────

const view = String.raw`
import { usePathname } from "next/navigation";
import { ClipGate } from "./src/components/clip/clip-gate";

// The long waits of a page (asking how far a job is, saving once more) are eight times shorter here.
for (const name of ["setTimeout", "setInterval"]) {
  const real = window[name].bind(window);
  window[name] = (run, ms, ...given) => real(run, ms >= 2000 && ms <= 30000 ? ms / 8 : ms, ...given);
}
// A file that the browser is given is only noted.
window.__files = [];
const click = HTMLAnchorElement.prototype.click;
HTMLAnchorElement.prototype.click = function () { if (this.download) window.__files.push(this.getAttribute("href")); else click.call(this); };

const View = () => {
  const found = /^\/clip\/([^/]+)(\/edit)?$/.exec(usePathname());
  if (!found || found[1] === "sample-clip") return <main data-clip-page="away">another page</main>;
  return <ClipGate projectId={decodeURIComponent(found[1])} page={found[2] ? "edit" : "finished"} />;
};`;
const stubs = {
  // The faces of the subtitles are Google's and are fetched by the browser: no net in this check.
  "@/components/subtitle-fonts": "export const SubtitleFonts = () => null;",
  // The page stands in the frame it has in the app: on the light ground, with its place in the menu marked.
  "@/lib/studio-look": `export * from "./src/lib/studio-look";`,
  // As in the harness, and it knows what stands behind the question mark.
  "next/navigation": `import { useSyncExternalStore } from "react";
const listeners = new Set(); const tell = () => listeners.forEach((listener) => listener());
const listen = (listener) => { listeners.add(listener); return () => listeners.delete(listener); };
const read = (of) => useSyncExternalStore(listen, of, of);
window.__go = (href) => { history.pushState(null, "", href); tell(); };
export const usePathname = () => read(() => location.pathname);
export const useSearchParams = () => new URLSearchParams(read(() => location.search));
const router = { push: (href) => window.__go(href), replace: (href) => { history.replaceState(null, "", href); tell(); }, prefetch() {} };
export const useRouter = () => router;`,
};

const opening = openHarness({ frame: true, view, stubs });
const studio = await openStudio(opening);
const harness = await opening;
const { check } = harness;

// ── Helpers ────────────────────────────────────────────────────────────────

/** CLIP_PATIENCE=<ms>: while something is being built, a check that cannot pass says so sooner. */
const timeout = Number(process.env.CLIP_PATIENCE) || PATIENCE_MS;
const until = <Given,>(page: Page, what: (given: Given) => boolean, given?: Given) =>
  page.waitForFunction(what as (...all: unknown[]) => boolean, { timeout }, given);
const ready = async (page: Page) => {
  await page.waitForSelector("[data-clip-page=edit][data-clip-state=ready]", { timeout });
  // On a phone this page lies over the menu: its first screen is the whole window.
  await page.evaluate(() => {
    const { room } = window.__look;
    window.__look.room = () => getComputedStyle(document.querySelector("[data-clip-page]")!).position === "fixed" ? { top: 0, floor: window.innerHeight } : room();
  });
  await land(page);
};
type Visit = OpenClip & { again: () => Promise<void> };
/** One browser with the clip open. A second visit is a second browser. */
async function visit(clip: StudioClip, { search = "", answer, ...options }: { search?: string; answer?: Answerer; size?: readonly [number, number]; netErrors?: boolean } = {}): Promise<Visit> {
  const opened = await harness.open("ready", { answer: answer ?? clip.answer, ...options });
  const { page } = opened;
  await studio.serveMedia(page);
  await page.evaluate((to) => window.__go(to), `/clip/${clip.id}/edit${search}`);
  await ready(page);
  return { ...opened, again: async () => { await page.reload(); await ready(page); } };
}

/** What a person reads off the page. */
const shown = (page: Page) => page.evaluate(() => ({
  name: document.querySelector<HTMLInputElement>(".ed-name input")!.value,
  rows: [...document.querySelectorAll("[data-row]")].map((line) => line.querySelector("textarea")?.value ?? line.querySelector(".ed-tx")!.textContent ?? ""),
  pictures: [...document.querySelectorAll("[data-row] .ed-pic")].map((place) => place.querySelector("video, img")?.getAttribute("src")?.replace(/#.*/, "") ?? null),
  tools: Object.fromEntries([...document.querySelectorAll<HTMLElement>("[data-tool]")].map((tool) => [tool.dataset.tool!, tool.querySelector("small")!.textContent ?? ""])),
}));
/** What is over the film at this moment. The player puts signs nobody sees between the letters. */
const film = (page: Page) => page.evaluate(() => {
  const layers = document.querySelector(".cl-layers")!;
  const all = [...layers.querySelectorAll("*")].filter((node) => node.childElementCount === 0 || node.matches("span"));
  return {
    words: all.map((node) => node.textContent).join("").replace(/[\s\u200b\u2060]+/g, ""),
    letterPx: Math.max(0, ...[...layers.querySelectorAll("span")].map((word) => parseFloat(getComputedStyle(word).fontSize))),
    picture: layers.querySelector("[data-staged-broll-preview]")?.getAttribute("src")?.replace(/#.*/, "") ?? null,
    logo: layers.querySelector<HTMLImageElement>("img:not([data-staged-broll-preview])")?.getBoundingClientRect().left ?? null,
  };
});
const saved = async (page: Page) => {
  await land(page);
  await until(page, () => document.querySelector("[data-save]")?.getAttribute("data-save") === "saved");
};
/** The clip in a second browser: only what the server gives. */
async function elsewhere<Found>(clip: StudioClip, read: (page: Page) => Promise<Found>, search?: string): Promise<Found> {
  const second = await visit(clip, { search });
  const found = await read(second.page);
  await second.close();
  return found;
}
const press = async (page: Page, selector: string) => { await page.click(selector); await land(page); };
const isOpen = (page: Page, row: number) => page.$(`[data-row="${row}"][aria-current=true]`).then(Boolean);
async function jump(page: Page, row: number) {
  if (!await isOpen(page, row)) await press(page, `[data-row="${row}"] .ed-hit`);
}
async function write(page: Page, row: number, words: string) {
  await jump(page, row);
  await page.click(`[data-row="${row}"] textarea`, { count: 3 });
  await page.keyboard.type(words);
  await page.keyboard.press("Enter");
  await land(page);
}
const undo = (page: Page) => press(page, ".ed-undo");
const canUndo = (page: Page) => page.$eval(".ed-undo", (button) => button.getAttribute("aria-disabled") !== "true");
async function undoAll(page: Page) {
  let steps = 0;
  for (; await canUndo(page); steps += 1) await undo(page);
  return steps;
}
const choice = (page: Page, value: string) => press(page, `.ed-panel label[data-v=${value}]`);
async function type(page: Page, field: string, words: string) {
  await page.click(field, { count: 3 });
  await page.keyboard.type(words);
  await land(page);
}
/** "เปลี่ยนภาพ" of a row, with the pictures of the stock library in it. */
async function pictures(page: Page, row: number) {
  await jump(page, row);
  await press(page, "[data-swap]");
  await page.waitForSelector(".pic-tile[aria-label^=stock]", { timeout });
}
const pictureOf = async (page: Page, row: number) => (await shown(page)).pictures[row];
/** Does something that brings another picture into the row, and waits for it. */
async function another(page: Page, row: number, act: () => Promise<unknown>) {
  const before = await pictureOf(page, row);
  await act();
  await until(page, ([at, was]) => {
    const now = document.querySelectorAll("[data-row] .ed-pic")[at]!.querySelector("video, img")?.getAttribute("src")?.replace(/#.*/, "");
    return now !== was;
  }, [row, before] as const);
  await land(page);
}
const fileState = (page: Page, state: string) => until(page, (wanted) => document.querySelector("[data-file-state]")?.getAttribute("data-file-state") === wanted, state);
const download = (page: Page) => press(page, ".ed-file .pk-go");
const files = (page: Page) => page.evaluate(() => window.__files);

// ── Every kind of change ───────────────────────────────────────────────────

check("words: in the clip at once, saved, in a second browser, and back", async () => {
  const clip = await studio.clip(CLIP);
  const { page, close } = await visit(clip);
  assert.deepEqual((await shown(page)).rows, ROWS);
  await write(page, 1, "หมาขี้เกียจกว่า");
  assert.equal((await shown(page)).rows[1], "หมาขี้เกียจกว่า");
  assert.ok((await film(page)).words.includes("หมาขี้เกียจ"), "the clip shows it");
  await saved(page);
  assert.deepEqual((await elsewhere(clip, shown)).rows, ROWS.with(1, "หมาขี้เกียจกว่า"));
  await undo(page);
  assert.deepEqual((await shown(page)).rows, ROWS);
  assert.equal(await canUndo(page), false);
  await saved(page);
  assert.deepEqual((await elsewhere(clip, shown)).rows, ROWS);
  await close();
});

check("look, headline, logo, music and name: in the clip at once, saved, in a second browser, and back", async () => {
  const clip = await studio.clip(CLIP);
  const { page, close } = await visit(clip);
  /** The first line has the headline over it, the fourth has subtitles. */
  const both = async (of: Page) => {
    await jump(of, 3);
    const later = await film(of);
    await jump(of, 0);
    return { ...await shown(of), start: await film(of), later };
  };
  const first = await both(page);

  await jump(page, 3);
  await press(page, "[data-tool=subtitle]");
  await choice(page, "bare");
  await choice(page, "l");
  assert.equal((await shown(page)).tools.subtitle, "ไม่มีกรอบ");
  assert.ok((await film(page)).letterPx > first.later.letterPx, "larger letters over the film");

  await press(page, "[data-tool=headline]");
  await type(page, ".ed-panel textarea", "อย่าเพิ่งเลื่อน");
  assert.ok((await film(page)).words.includes("อย่าเพิ่งเลื่อน"), "the headline is over the film");

  await press(page, "[data-tool=logo]");
  await (await page.$<HTMLInputElement>(".tl-file input"))!.uploadFile("public/logo.png");
  await until(page, () => document.querySelector(".cl-layers img") !== null);
  await land(page);
  const right = (await film(page)).logo!;
  await choice(page, "top-left");
  assert.ok((await film(page)).logo! < right, "the logo goes to the other side");

  await press(page, "[data-tool=music]");
  assert.equal(first.tools.music, "ไม่ใส่");
  await page.waitForSelector(".tl-music [aria-expanded]");
  await press(page, ".tl-music [aria-expanded]");
  await press(page, ".cr-sh-music label");
  await choice(page, "loud");
  assert.equal((await shown(page)).tools.music, "ดังชัด");

  await type(page, ".ed-name input", "แมวของฉัน");
  await page.keyboard.press("Enter");
  await saved(page);
  const now = await both(page);
  assert.equal(now.name, "แมวของฉัน");
  assert.deepEqual(await elsewhere(clip, both), now);

  await undoAll(page);
  assert.deepEqual(await both(page), { ...first, name: "แมวของฉัน" });
  await saved(page);
  assert.deepEqual(await elsewhere(clip, both), { ...first, name: "แมวของฉัน" });
  await close();
});

check("a headline that is emptied and written again comes back with one press", async () => {
  const clip = await studio.clip({ ...CLIP, draft: { headlineHook: { enabled: true, headline: "แมวขี้เกียจที่สุด", durationMs: 4_000 } } });
  const { page, close } = await visit(clip);
  const words = () => page.$eval(".ed-panel textarea", (field) => field.value);
  await press(page, "[data-tool=headline]");
  assert.equal(await words(), "แมวขี้เกียจที่สุด");
  await page.click(".ed-panel textarea", { count: 3 });
  await page.keyboard.press("Backspace");
  await land(page);
  assert.equal(await words(), "");
  await page.keyboard.type("หมา");
  await land(page);
  assert.ok((await film(page)).words.includes("หมา"));
  await undo(page);
  assert.equal(await words(), "แมวขี้เกียจที่สุด");
  assert.equal(await canUndo(page), false);
  await close();
});

check("pictures and joints: in the clip at once, saved, in a second browser, and back", async () => {
  const clip = await studio.clip(CLIP);
  const { page, close } = await visit(clip);
  const first = await shown(page);
  const joints = (of: Page) => of.$$eval(".tm-joint", (all) => all.map((joint) => joint.getAttribute("aria-valuenow")));
  const both = async (of: Page) => {
    await press(of, "[aria-controls=ed-timing][aria-expanded=false]");
    return { pictures: (await shown(of)).pictures, joints: await joints(of) };
  };

  await pictures(page, 1);
  await another(page, 1, () => page.click("[aria-label='stock news']"));
  assert.equal((await film(page)).picture, await pictureOf(page, 1), "the film shows it");
  await pictures(page, 2);
  await another(page, 2, async () => (await page.$<HTMLInputElement>(".pic-more input[type=file]"))!.uploadFile("public/logo.png"));
  await pictures(page, 3);
  await press(page, ".pic-act:last-of-type");
  assert.equal(clip.paid.length, 0, "nothing is paid before the question is answered");
  await another(page, 3, () => page.click("dialog .pk-go"));
  assert.equal(clip.paid.length, 1);
  await press(page, "[aria-controls=ed-timing]");
  const before = await joints(page);
  await page.focus(".tm-joint");
  for (let step = 0; step < 5; step += 1) await page.keyboard.press("ArrowRight");
  await land(page);
  const moved = await joints(page);
  assert.equal(Number(moved[0]), Number(before[0]) + .5);
  await saved(page);
  const now = (await shown(page)).pictures;
  assert.equal(new Set([...now, ...first.pictures]).size, 9, "three pictures are new");
  assert.deepEqual(await elsewhere(clip, both), { pictures: now, joints: moved });

  await undoAll(page);
  assert.deepEqual([(await shown(page)).pictures, await joints(page)], [first.pictures, before]);
  await saved(page);
  assert.deepEqual(await elsewhere(clip, both), { pictures: first.pictures, joints: before });
  await close();
});

// ── The file ───────────────────────────────────────────────────────────────

/** What the last file was told, in the words of the page. */
async function inTheFile(clip: StudioClip) {
  const told = clip.burns().at(-1) as {
    keywordPopups: { text: string; start: number }[]; subtitleStylePreset: string; subtitleTextEffect: string; subtitleAccentColor: string;
    headlineHook?: { enabled: boolean; headline: string }; logoOverlay?: { position: string };
  };
  const windows = await clip.windowsInClip() as { src: string; start: number; end: number }[];
  return {
    rows: windows.map(({ start, end }) => told.keywordPopups.filter((card) => card.start >= start * 30 && card.start < end * 30).map(({ text }) => text).join("")),
    pictures: windows.map(({ src }) => src),
    look: [told.subtitleStylePreset, told.subtitleTextEffect, told.subtitleAccentColor],
    headline: told.headlineHook?.enabled ? told.headlineHook.headline : null,
    logo: told.logoOverlay?.position ?? null,
  };
}

check("download with everything changed: the pictures go in first, and the file is told what is on screen", async () => {
  const clip = await studio.clip(CLIP);
  const { page, close } = await visit(clip);
  await write(page, 0, "แมวไม่ยอมตื่น");
  await pictures(page, 1);
  await another(page, 1, () => page.click("[aria-label='stock news']"));
  await press(page, "[data-tool=subtitle]");
  await choice(page, "words");
  await press(page, "[data-tool=headline]");
  await type(page, ".ed-panel textarea", "อย่าเพิ่งเลื่อน");
  await press(page, "[data-tool=logo]");
  await (await page.$<HTMLInputElement>(".tl-file input"))!.uploadFile("public/logo.png");
  await until(page, () => document.querySelector(".cl-layers img") !== null);
  const wanted = await shown(page);
  clip.rest();
  await download(page);
  await fileState(page, "pictures");
  assert.equal(await page.$(".ed-file .pk-go"), null, "there is no second press");
  clip.go();
  await fileState(page, "started");
  assert.equal((await files(page)).length, 1);
  assert.deepEqual(await shown(page), wanted);
  assert.equal(clip.burns().length, 1);
  assert.deepEqual(await inTheFile(clip), {
    rows: wanted.rows, pictures: wanted.pictures, look: ["stroke", "karaoke", "#FFA02E"], headline: "อย่าเพิ่งเลื่อน", logo: "top-right",
  });
  await close();
});

check("download without a change, and a second time: the file is told what is on screen, and is made once", async () => {
  const clip = await studio.clip(CLIP);
  const { page, close } = await visit(clip);
  const wanted = await shown(page);
  const { words } = await film(page);
  await download(page);
  await fileState(page, "started");
  const { headline, ...told } = await inTheFile(clip);
  assert.ok(headline && words.includes(headline), `the headline of the file (${headline}) is over the film (${words})`);
  assert.deepEqual([told.rows, told.pictures, told.logo], [wanted.rows, wanted.pictures, null]);
  await write(page, 1, "หมาหลับแล้ว");
  await saved(page);
  await fileState(page, "ready");
  await download(page);
  await fileState(page, "started");
  assert.deepEqual((await inTheFile(clip)).rows, ROWS.with(1, "หมาหลับแล้ว"));
  assert.deepEqual([clip.burns().length, (await files(page)).length], [2, 2]);
  await close();
});

// ── How it looks ───────────────────────────────────────────────────────────

/** Words and buttons of the clip itself. */
const FILM = ".cl-film";

check("as it opens: right in every size, in the frame of the app", async () => {
  const clip = await studio.clip(CLIP);
  const { page, close } = await visit(clip);
  await saved(page);
  await everySize(page, "opened", { main: true, skip: FILM });
  await close();
});

await harness.finish();
