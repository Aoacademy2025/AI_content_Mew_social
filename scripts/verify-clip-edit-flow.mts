/**
 * The edit page put together (redesign step 4, task 15b): the real page on the real session, routes, worker and draft of
 * `clip-studio-server.ts`. Every kind of change is seen in the clip at once, saved, there in a second browser, and undone
 * by "ย้อนกลับ". What the file is told is what is on screen. Nothing is lost with a closed page or without a net.
 *
 * Run: node --conditions=react-server --import tsx scripts/verify-clip-edit-flow.mts
 * CLIP_SHOTS=<dir>, CLIP_ONLY=<words>: see `clip-browser-harness.mts`.
 */
import assert from "node:assert/strict";
import type { ElementHandle, Page } from "puppeteer";
import { CLIP_SIZES, PATIENCE_MS, everySize, land, openHarness, shoot, type Answerer, type OpenClip } from "./clip-browser-harness.mts";
import { PRODUCTION, answersInTime, inView, overTheMenu, present, whole } from "./clip-edit-measures.mts";
import { openStudio, type StudioClip, type StudioClipOptions } from "./clip-studio-server.ts";
import { SAMPLE_OFFERS } from "./fixtures/clip-session.ts";
import { autoHeadlineHookDurationMs } from "../src/lib/headline-hook.ts";

declare global {
  interface Window { __go: (href: string) => void; __files: string[]; __said: Set<string> }
}

const LINES = ["แมวขี้เกียจ นอนทั้งวัน", "หมาขยัน เฝ้าบ้าน", "กาแฟแก้วแรก ตอนเช้า", "ฝนตก รถติด", "กลับถึงบ้าน แล้วนอน", "พรุ่งนี้ เจอกันใหม่"];
const CLIP: StudioClipOptions = { lines: LINES, durationMs: 18_000 };
/** Two Thai words stand together: the cards of a row are joined without a space. */
const ROWS = LINES.map((line) => line.replace(" ", ""));
const NO_WORDS = "ไม่มีคำพูด";

// ── The page, at its own address ───────────────────────────────────────────

const view = String.raw`
import { usePathname } from "next/navigation";
import { ClipGate, EditorGate } from "./src/components/clip/clip-gate";

// The long waits of a page (asking how far a job is, saving once more) are eight times shorter here.
for (const name of ["setTimeout", "setInterval"]) {
  const real = window[name].bind(window);
  window[name] = (run, ms, ...given) => real(run, ms >= 2000 && ms <= 30000 ? ms / 8 : ms, ...given);
}
// A file that the browser is given is only noted.
window.__files = [];
const click = HTMLAnchorElement.prototype.click;
HTMLAnchorElement.prototype.click = function () { if (this.download) window.__files.push(this.getAttribute("href")); else click.call(this); };

// Every word that stood on the edit page, also for a moment.
window.__said = new Set();
new MutationObserver(() => document.querySelectorAll("[data-clip-page=edit] :is(p, button, textarea)").forEach((one) => window.__said.add(one.textContent || one.value)))
  .observe(document, { subtree: true, childList: true, characterData: true });

const View = () => {
  const pathname = usePathname();
  if (pathname === "/video-editor") return <EditorGate editor={<main data-clip-page="editor">the editor</main>} />;
  const found = /^\/clip\/([^/]+)(\/edit)?$/.exec(pathname);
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
/** For the check of the speed: React as a customer gets it, and nobody notes the words. Built now, before the server has its own folder. */
const NOTED = view.slice(view.indexOf("// Every word that stood"), view.indexOf("const View ="));
const quick = openHarness({ frame: true, view: view.replace(NOTED, ""), stubs: { ...stubs, ...PRODUCTION } });
const studio = await openStudio(Promise.all([opening, quick]));
const harness = await opening;
const { check } = harness;

// ── Helpers ────────────────────────────────────────────────────────────────

/** CLIP_PATIENCE=<ms>: while something is being built, a check that cannot pass says so sooner. */
const timeout = Number(process.env.CLIP_PATIENCE) || PATIENCE_MS;
const until = <Given,>(page: Page, what: (given: Given) => boolean, given?: Given) =>
  page.waitForFunction(what as (...all: unknown[]) => boolean, { timeout }, given);
const ready = async (page: Page) => {
  await page.waitForSelector("[data-clip-page=edit][data-clip-state=ready]", { timeout });
  await overTheMenu(page);
  // The measures wind the list and look in the same moment, before the browser has told the page about it.
  await page.evaluate(() => {
    const { over } = window.__look;
    window.__look.over = (node, x, y) => {
      if (over(node, x, y).includes("ed-more")) document.querySelector(".ed-col")!.dispatchEvent(new Event("scroll"));
      return over(node, x, y);
    };
  });
  await land(page);
};
type Visit = OpenClip & { again: () => Promise<void> };
/** One browser with the clip open. A second visit is a second browser. */
async function visit(clip: StudioClip, { search = "", answer, within = harness, ...options }: { search?: string; answer?: Answerer; size?: readonly [number, number]; netErrors?: boolean; within?: typeof harness } = {}): Promise<Visit> {
  const opened = await within.open("ready", { answer: answer ?? clip.answer, ...options });
  const { page } = opened;
  await studio.serveMedia(page);
  // Longer than the little film: it keeps the time it is given.
  if (clip.durationMs > 60_000) await page.evaluate((seconds) => {
    const at = new WeakMap<object, number>();
    Object.defineProperty(HTMLMediaElement.prototype, "duration", { get: () => seconds });
    Object.defineProperty(HTMLMediaElement.prototype, "currentTime", { get() { return at.get(this) ?? 0; }, set(to: number) { at.set(this, to); } });
  }, clip.durationMs / 1_000);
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
  if (await isOpen(page, row)) return;
  // Winds the list to the line first, as a finger does: on a phone a line is there only when it is whole.
  await page.$eval(`[data-row="${row}"]`, (line) => line.scrollIntoView({ block: "center", behavior: "instant" }));
  await until(page, (one) => !document.querySelector(`[data-row="${one}"][data-cut]`), row);
  await press(page, `[data-row="${row}"] .ed-hit`);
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
const give = async (page: Page, field: string) => (await page.waitForSelector(field) as ElementHandle<HTMLInputElement>).uploadFile("public/logo.png");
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
const address = (page: Page) => page.evaluate(() => location.pathname + location.search);
const goTo = (page: Page, href: string) => page.evaluate((to) => window.__go(to), href);
const writes = ({ requests }: OpenClip) => requests.filter(({ method }) => method !== "GET").map(({ method, path }) => `${method} ${path}`);

// ── Coming to the page ─────────────────────────────────────────────────────

check("the page and the way to it are read side by side, and ?t= opens the row that is said then", async () => {
  const clip = await studio.clip(CLIP);
  // An answer waits until nothing else is asked: so the turns are counted, whatever the speed of the machine.
  let [turns, turn] = [0, Promise.withResolvers<void>()];
  let quiet: ReturnType<typeof setTimeout>;
  let counting = false;
  const answer: Answerer = async (request) => {
    // Who is signed in is known already, as for anybody who comes from another page.
    if (!counting) return clip.answer(request);
    clearTimeout(quiet);
    const mine = turn;
    quiet = setTimeout(() => { turns += 1; turn = Promise.withResolvers(); mine.resolve(); }, 400);
    await mine.promise;
    return clip.answer(request);
  };
  const opened = await harness.open("ready", { answer });
  await studio.serveMedia(opened.page);
  counting = true;
  await goTo(opened.page, `/clip/${clip.id}/edit?t=6.5`);
  await opened.page.waitForSelector(".cl-film video", { timeout });
  assert.ok(turns <= 2, `the film stands after the project and its clip, not after ${turns} turns`);
  await ready(opened.page);
  assert.equal(await present(opened.page), 2);
  await opened.close();
});

for (const [as, to] of [["making", /^\/making\/[^/]+$/], ["none", /^\/video-editor\?projectId=/]] as const) {
  check(`a project that is no clip yet (${as}): the page leaves without a write and without a word of its own`, async () => {
    const clip = await studio.clip({ ...CLIP, as });
    const opened = await harness.open("ready", { answer: clip.answer });
    const { page } = opened;
    await studio.serveMedia(page);
    await goTo(page, `/clip/${clip.id}/edit`);
    await page.waitForFunction(() => !location.pathname.startsWith("/clip/"), { timeout });
    await land(page);
    assert.match(await address(page), to);
    assert.deepEqual(await page.evaluate(() => [...window.__said].filter((words) => words !== "กำลังเปิดคลิป")), []);
    assert.deepEqual(writes(opened), []);
    await opened.close();
  });
}

check("the old look keeps the editor, and nothing is asked on the way", async () => {
  const clip = await studio.clip(CLIP);
  const opened = await harness.open("ready", { answer: clip.answer });
  const { page, requests } = opened;
  await page.evaluate(() => localStorage.setItem("studio-look-preference", "classic"));
  requests.length = 0;
  await goTo(page, `/clip/${clip.id}/edit`);
  await page.waitForSelector("[data-clip-page=editor]", { timeout });
  assert.equal(await address(page), `/video-editor?projectId=${clip.id}`);
  assert.deepEqual(requests.filter(({ path }) => /editor-projects|videos/.test(path)), []);
  assert.equal(await page.evaluate(() => window.__said.size), 0);
  await opened.close();
});

check("what an AI agent changed waits: the editor's address leads to the edit page", async () => {
  const clip = await studio.clip(CLIP);
  await clip.agent((draft) => { draft.captions = draft.captions.map((card, place) => place === 2 ? { ...card, text: "เอเจนต์แก้" } : card); });
  const opened = await harness.open("ready", { answer: clip.answer });
  const { page } = opened;
  await studio.serveMedia(page);
  await goTo(page, `/video-editor?projectId=${clip.id}`);
  await ready(page);
  assert.equal(await address(page), `/clip/${clip.id}/edit`);
  assert.match((await shown(page)).rows[1]!, /^เอเจนต์แก้/, "with its words in it");
  await opened.close();
});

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
  await give(page, ".tl-file input");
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
  await another(page, 2, async () => give(page, ".pic-more input[type=file]"));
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

// ── Nothing is lost ────────────────────────────────────────────────────────

check("without the net: said, kept, and saved by itself when it is back", async () => {
  const clip = await studio.clip(CLIP);
  const { page, close } = await visit(clip, { netErrors: true });
  await page.setOfflineMode(true);
  await until(page, () => document.querySelector(".ed-note") !== null);
  await write(page, 1, "หมาหลับแล้ว");
  await press(page, "[data-tool=subtitle]");
  await choice(page, "bare");
  await until(page, () => document.querySelector("[data-save]")?.getAttribute("data-save") === "unsaved");
  assert.equal(await page.$eval(".ed-note", (note) => note.textContent), "ที่แก้ไว้อยู่ในเครื่องนี้ บันทึกได้แล้วจะเข้าไปในไฟล์");
  assert.deepEqual((await elsewhere(clip, shown)).rows, ROWS);
  await page.setOfflineMode(false);
  await saved(page);
  assert.equal(await page.$(".ed-note"), null);
  const now = await shown(page);
  assert.deepEqual([now.rows, now.tools.subtitle], [ROWS.with(1, "หมาหลับแล้ว"), "ไม่มีกรอบ"]);
  assert.deepEqual(await elsewhere(clip, shown), now);
  await close();
});

check("closed right after the last letter: all of it is there again, here and in a second browser", async () => {
  const clip = await studio.clip(CLIP);
  const { page, close } = await visit(clip);
  await press(page, "[data-tool=headline]");
  await type(page, ".ed-panel textarea", "อย่าเพิ่งเลื่อน");
  await press(page, "[data-pen]");
  await page.click('[data-row="0"] textarea', { count: 3 });
  await page.keyboard.type("แมวตื่นแล้ว");
  const here = page.url();
  // "Leave this page?" of the browser: yes.
  page.on("dialog", (dialog) => void dialog.accept());
  await page.goto(new URL("/app.css", here).href);
  await page.goto(here);
  await ready(page);
  assert.equal((await shown(page)).rows[0], "แมวตื่นแล้ว");
  await saved(page);
  const read = async (of: Page) => { await press(of, "[data-tool=headline]"); return { ...await shown(of), headline: await of.$eval(".ed-panel textarea", (field) => field.value) }; };
  const now = await read(page);
  assert.equal(now.headline, "อย่าเพิ่งเลื่อน");
  assert.deepEqual(await elsewhere(clip, read), now);
  await close();
});

check("an AI picture whose answer was lost is there after a second press, and is paid once", async () => {
  const clip = await studio.clip(CLIP);
  let lost = 0;
  const { page, close } = await visit(clip, { netErrors: true, answer: async (request) => {
    const answer = await clip.answer(request);
    return request.path.endsWith("/generate") && (lost += 1) === 1 ? "cut" : answer;
  } });
  await pictures(page, 1);
  await press(page, ".pic-act:last-of-type");
  await page.click("dialog .pk-go");
  await until(page, () => document.querySelector("dialog[open]") === null && document.querySelector(".pic-act:last-of-type:not(:disabled, [aria-disabled=true])") !== null);
  await land(page);
  assert.equal(clip.paid.length, 1, "the maker has it");
  const before = await pictureOf(page, 1);
  await another(page, 1, async () => {
    await press(page, ".pic-act:last-of-type");
    assert.equal(await page.$("dialog[open]"), null, "it is not asked again");
  });
  assert.notEqual(await pictureOf(page, 1), before);
  assert.deepEqual([clip.paid.length, lost], [1, 2]);
  await close();
});

check("changed in a second browser meanwhile: said after the press, with the newest loaded, and the next press gives the file", async () => {
  const clip = await studio.clip(CLIP);
  const { page, close } = await visit(clip, { netErrors: true });
  const second = await visit(clip);
  await write(second.page, 2, "กาแฟหมดแล้ว");
  await saved(second.page);
  await second.close();
  await download(page);
  await fileState(page, "changed_elsewhere");
  assert.match(await page.$eval(".ed-file", (node) => node.textContent!), /คลิปนี้ถูกแก้จากที่อื่น\s*โหลดอันล่าสุดให้แล้ว ดูแล้วกดอีกครั้ง/);
  assert.equal((await shown(page)).rows[2], "กาแฟหมดแล้ว");
  assert.equal(clip.burns().length, 0);
  await download(page);
  await fileState(page, "started");
  assert.deepEqual((await inTheFile(clip)).rows, ROWS.with(2, "กาแฟหมดแล้ว"));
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
  await give(page, ".tl-file input");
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

check("a row without words: the press leads to it, and no file is made", async () => {
  const clip = await studio.clip(CLIP);
  const { page, close } = await visit(clip);
  await jump(page, 2);
  await page.click('[data-row="2"] textarea', { count: 3 });
  await page.keyboard.press("Backspace");
  await saved(page);
  assert.equal((await shown(page)).rows[2], "");
  await jump(page, 0);
  await download(page);
  await fileState(page, "empty_row");
  await download(page);
  assert.equal(await present(page), 2);
  assert.equal(await page.evaluate(() => document.activeElement!.closest<HTMLElement>("[data-row]")?.dataset.row), "2", "the cursor is in it");
  assert.equal(clip.burns().length, 0);
  assert.deepEqual((await elsewhere(clip, shown)).rows, ROWS.with(2, NO_WORDS));
  await page.keyboard.type("กาแฟหมดแล้ว");
  await saved(page);
  await download(page);
  await fileState(page, "started");
  assert.deepEqual((await inTheFile(clip)).rows, ROWS.with(2, "กาแฟหมดแล้ว"));
  await close();
});

check("a clip the person brought: words and tools, no pictures and no joints", async () => {
  const clip = await studio.clip({ ...CLIP, uploaded: true });
  const { page, close } = await visit(clip);
  assert.equal(await page.$("[aria-controls=ed-timing], [data-swap]"), null);
  assert.equal((await shown(page)).rows.join(""), ROWS.join(""));
  await write(page, 0, "แมวตื่นแล้ว");
  await saved(page);
  const { rows } = await shown(page);
  assert.deepEqual((await elsewhere(clip, shown)).rows, rows);
  await download(page);
  await fileState(page, "started");
  const { keywordPopups } = clip.burns().at(-1) as { keywordPopups: { text: string }[] };
  assert.equal(keywordPopups.map(({ text }) => text).join(""), rows.join(""));
  await close();
});

/** Words and buttons of the clip itself. */
const FILM = ".cl-film";

check("as it opens: right in every size, in the frame of the app", async () => {
  const clip = await studio.clip(CLIP);
  const { page, close } = await visit(clip);
  await saved(page);
  await everySize(page, "opened", { main: true, skip: FILM });
  await close();
});

// ── Every real part inside the page ────────────────────────────────────────

const SIZES = [...CLIP_SIZES, [360, 640]] as const;
/** The four tools with the longest words they can have: none runs into another one or out of its place. */
const toolsInOneAnother = (page: Page) => page.evaluate(() => {
  const all = [...document.querySelectorAll<HTMLElement>(".ed-tools > *")].map((tool) => {
    const range = document.createRange();
    range.selectNodeContents(tool);
    const words = [...tool.querySelectorAll("small")].map((small) => small.scrollWidth - small.clientWidth);
    return { name: tool.textContent!, box: range.getBoundingClientRect(), cut: Math.max(0, ...words) };
  });
  const place = document.querySelector(".ed-tools")!.getBoundingClientRect();
  return [
    ...all.filter(({ cut }) => cut > 0).map(({ name, cut }) => `${name}: ${cut} px of its words are cut off`),
    ...all.filter(({ box }) => box.right > window.innerWidth || box.bottom > place.bottom + 1).map(({ name }) => `${name} stands out of the tools`),
    ...all.flatMap(({ name, box }, at) => all.slice(at + 1)
      .filter(({ box: other }) => box.left < other.right - 1 && other.left < box.right - 1 && box.top < other.bottom - 1 && other.top < box.bottom - 1)
      .map((other) => `${name} runs into ${other.name}`)),
  ];
});
const LONG_WORDS: StudioClipOptions = { ...CLIP, draft: { projectTitle: "แมวขี้เกียจ", headlineHook: { enabled: true, headline: "อย่าเพิ่งเลื่อน ฟังก่อน", durationMs: autoHeadlineHookDurationMs(CLIP.durationMs) } } };

/** The part is opened again in every size, looked at, measured, and there is a picture of it. */
function part(name: string, open: (page: Page) => Promise<void>, { there, sizes = SIZES, mayScroll }: { there: string; sizes?: readonly (readonly [number, number])[]; mayScroll?: string }) {
  check(`open in every size: ${name}`, async () => {
    const clip = await studio.clip(LONG_WORDS);
    const { page, close } = await visit(clip);
    for (const [width, height] of sizes) {
      const size = `${name} at ${width}x${height}`;
      const phone = width <= 760;
      await page.setViewport({ width, height });
      await land(page);
      if (!await page.$(there)) await open(page);
      await shoot(page, `real-${name}`);
      assert.deepEqual([await inView(page, ".ed-scr"), phone ? await inView(page, ".ed-done") : ""], ["", ""], size);
      assert.deepEqual(await whole(page, { main: !phone, skip: FILM, mayScroll }), {}, size);
    }
    await close();
  });
}
for (const tool of ["subtitle", "headline", "logo", "music"]) {
  part(tool, async (page) => {
    await press(page, `[data-tool=${tool}]`);
    if (tool === "music") await page.waitForSelector(".tl-music [aria-expanded]", { timeout });
  }, { there: ".ed-panel" });
}
part("pictures", (page) => pictures(page, 2), { there: ".pic-tile", mayScroll: ".pic-strip" });
part("timing", (page) => press(page, "[aria-controls=ed-timing]"), { there: "#ed-timing", mayScroll: ".tm-scroll", sizes: [CLIP_SIZES[0], CLIP_SIZES[1]] });

check("the smallest phones: the tools have room for their longest words", async () => {
  const clip = await studio.clip(LONG_WORDS);
  const { page, close } = await visit(clip, { size: [360, 640] });
  await press(page, "[data-tool=logo]");
  await give(page, ".tl-file input");
  await until(page, () => document.querySelector(".cl-layers img") !== null);
  await press(page, "[data-tool=music]");
  await page.waitForSelector(".tl-music [aria-expanded]", { timeout });
  await press(page, ".tl-music [aria-expanded]");
  await press(page, ".cr-sh-music label");
  await choice(page, "loud");
  await press(page, ".ed-done");
  assert.deepEqual((await shown(page)).tools, { subtitle: "แบบของคลิปนี้", headline: "แค่ช่วงแรก", logo: "ด้านขวา", music: "ดังชัด" });
  for (const [width, height] of SIZES) {
    await page.setViewport({ width, height });
    await shoot(page, "real-longest-tool-words");
    assert.deepEqual(await toolsInOneAnother(page), [], `at ${width}x${height}`);
  }
  await close();
});

/** The lines that are wholly in the window, with nothing over them. */
const wholeRows = (page: Page) => page.evaluate(() => [...document.querySelectorAll<HTMLElement>("[data-row]")].filter((row) => {
  const { top, bottom } = row.getBoundingClientRect();
  const { top: from, bottom: to } = document.querySelector(".ed-col")!.getBoundingClientRect();
  return top >= from - 1 && bottom <= to + 1 && !row.hasAttribute("data-cut");
}).map((row) => Number(row.dataset.row)));
// The higher one of the two offers over the open line.
for (const size of SIZES) for (const row of [0, 3]) {
  const at = `${size.join("x")}, line ${row + 1}`;
  check(`the offer after the file is seen, and the open line below it: ${at}`, async () => {
    const clip = await studio.clip(LONG_WORDS);
    const { page, close } = await visit(clip, { size, answer: (request) => request.path === "/api/convert/first-clip" ? { body: row ? SAMPLE_OFFERS.founding : SAMPLE_OFFERS.usual } : clip.answer(request) });
    if (row) await jump(page, row);
    assert.equal(await page.$(".of"), null, "not before the file");
    await download(page);
    await fileState(page, "started");
    await page.waitForSelector(".of", { timeout });
    await land(page);
    await shoot(page, `real-offer-line-${row + 1}`);
    assert.deepEqual([await inView(page, ".of"), (await wholeRows(page)).length > 0, await present(page)], ["", true, row], at);
    if (!row) assert.deepEqual(await whole(page, { main: true, skip: FILM }), {}, at);
    await close();
  });
}

// ── 150 rows ───────────────────────────────────────────────────────────────

let slowOnes = 2;
for (const [name, size] of [["computer", CLIP_SIZES[0]], ["phone", CLIP_SIZES[2]]] as const) {
  check(`150 rows with the real parts: every press is answered in time (${name})`, async () => {
    const within = await quick;
    const clip = await studio.clip({ lines: Array.from({ length: 150 }, (_, row) => `${LINES[row % LINES.length]} ${row + 1}`), durationMs: 600_000 });
    const { page, close } = await visit(clip, { size, within });
    await answersInTime(page, `${name}, real parts`, size === CLIP_SIZES[2]);
    await close();
    if (!(slowOnes -= 1)) await page.browser().close();
  });
}

await harness.finish();
