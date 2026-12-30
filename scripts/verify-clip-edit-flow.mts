/**
 * The edit page put together (redesign step 4, task 15b): the real page on the real session, routes, worker and draft of
 * `clip-studio-server.ts`. Every kind of change is seen in the clip at once, saved, there in a second browser, and undone
 * by "ย้อนกลับ". What the file is told is what is on screen. Nothing is lost with a closed page or without a net.
 *
 * Run: node --conditions=react-server --import tsx scripts/verify-clip-edit-flow.mts
 * CLIP_SHOTS=<dir>, CLIP_ONLY=<words>: see `clip-browser-harness.mts`.
 */
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import type { Dialog, ElementHandle, Page } from "puppeteer";
import { CLIP_SIZES, PATIENCE_MS, land, openHarness, shoot, type Answerer, type OpenClip } from "./clip-browser-harness.mts";
import { PRODUCTION, answersInTime, inView, overTheMenu, present, whole } from "./clip-edit-measures.mts";
import { openStudio, type StudioClip, type StudioClipOptions } from "./clip-studio-server.ts";
import { SAMPLE_OFFERS } from "./fixtures/clip-session.ts";
import type { PostPhaseEditor } from "../src/app/(dashboard)/video-editor/_v2/usePostPhaseEditor.ts";
import { autoHeadlineHookDurationMs } from "../src/lib/headline-hook.ts";

declare global {
  interface Window { __go: (href: string) => void; __files: string[]; __said: Set<string>; __editor: PostPhaseEditor }
}

const LINES = ["แมวขี้เกียจ นอนทั้งวัน", "หมาขยัน เฝ้าบ้าน", "กาแฟแก้วแรก ตอนเช้า", "ฝนตก รถติด", "กลับถึงบ้าน แล้วนอน", "พรุ่งนี้ เจอกันใหม่"];
const CLIP: StudioClipOptions = { lines: LINES, durationMs: 18_000 };
/** Two Thai words stand together: the cards of a row are joined without a space. */
const ROWS = LINES.map((line) => line.replace(" ", ""));
const NO_WORDS = "ไม่มีคำพูด";

// ── The page, at its own address ───────────────────────────────────────────

const view = String.raw`
import { usePathname } from "next/navigation";
import { DetailedEditor, PlainEditor } from "the-detailed-editor";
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
  if (pathname === "/video-editor") return <EditorGate editor={location.search === "?new" ? <PlainEditor /> : <main data-clip-page="editor">the editor</main>} detailed={<DetailedEditor />} />;
  const found = /^\/clip\/([^/]+)(\/edit)?$/.exec(pathname);
  if (!found || found[1] === "sample-clip") return <main data-clip-page="away">another page</main>;
  return <ClipGate projectId={decodeURIComponent(found[1])} page={found[2] ? "edit" : "finished"} />;
};`;
const stubs = {
  // The faces of the subtitles are Google's and are fetched by the browser: no net in this check.
  "@/components/subtitle-fonts": "export const SubtitleFonts = () => null;",
  // The editor of the old look, as `/video-editor` gives it to who comes from a clip's page.
  "the-detailed-editor": `import "./src/app/(dashboard)/video-editor/_v2/editor-motion.css";
import { EditorV2Shell } from "./src/app/(dashboard)/video-editor/_v2/EditorV2Shell";
import { useStudioLook } from "@/lib/use-studio-look";
export const DetailedEditor = () => <div data-clip-page="detailed" className="flex min-h-0 flex-1 flex-col"><EditorV2Shell savePictures /></div>;
export const PlainEditor = () => <div data-clip-page="plain" className="flex min-h-0 flex-1 flex-col"><EditorV2Shell newLook={useStudioLook(false) === "poster"} /></div>;`,
  // A face the harness has loaded, under the names next/font gives. Without them every size in a `font` is lost.
  "./fonts": `for (const face of ["kanit", "noto-thai"]) document.documentElement.style.setProperty("--font-" + face, "Anuphan");
export const v2FontClass = "";`,
  "./usePostPhaseEditor": `import * as real from "./src/app/(dashboard)/video-editor/_v2/usePostPhaseEditor";
export * from "./src/app/(dashboard)/video-editor/_v2/usePostPhaseEditor";
export const usePostPhaseEditor = (...given) => (window.__editor = real.usePostPhaseEditor(...given));`,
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

/** Read now, before the server has its own folder. */
const EDITOR_PAGE = readFileSync("src/app/(dashboard)/video-editor/page.tsx", "utf8");
const opening = openHarness({ frame: true, view, stubs });
/** For the check of the speed: React as a customer gets it, and nobody notes the words. Built now, before the server has its own folder. */
const NOTED = view.slice(view.indexOf("// Every word that stood"), view.indexOf("const View ="));
const quick = openHarness({ frame: true, view: view.replace(NOTED, ""), stubs: { ...stubs, ...PRODUCTION, "the-detailed-editor": "export const DetailedEditor = () => null; export const PlainEditor = DetailedEditor;" } });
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
  const again = async () => {
    let asked = false;
    const answer = (dialog: Dialog) => { asked = true; dialog.accept().catch(() => {}); };
    page.on("dialog", answer);
    await page.reload();
    page.off("dialog", answer);
    assert.equal(asked, false, "the page asked before it was left: something was not saved yet");
    await ready(page);
  };
  return { ...opened, again };
}

/** What a person reads off the page. */
const shown = (page: Page) => page.evaluate(() => ({
  name: document.querySelector<HTMLInputElement>(".ed-name input")!.value,
  rows: [...document.querySelectorAll("[data-row]")].map((line) => line.querySelector("textarea")?.value
    ?? [...line.querySelector(".ed-tx")!.childNodes].filter((part) => !(part as Element).matches?.(".ai-tag")).map((part) => part.textContent).join("").trim()),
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
  // The sign is drawn a moment before the page stops asking "leave without saving?". A reload in between would wait for an answer.
  await land(page);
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
/** The one track of the listening list, at "ดังชัด". */
const LOUD = ["/music/calm.mp3", 0.25];
async function loudMusic(page: Page) {
  await press(page, "[data-tool=music]");
  await page.waitForSelector(".tl-music [aria-expanded]");
  await press(page, ".tl-music [aria-expanded]");
  await press(page, ".cr-sh-music label");
  await choice(page, "loud");
}
/** "เปลี่ยนภาพ" of a row, with the pictures of the stock library in it. */
async function pictures(page: Page, row: number) {
  await jump(page, row);
  await press(page, "[data-swap]");
  await page.waitForSelector(".pic-tile[aria-label^=stock]", { timeout });
}
/** The picture of a row. It is there only near the window of the list, so the list is wound to it. */
async function pictureOf(page: Page, row: number) {
  await page.$eval(`[data-row="${row}"]`, (line) => line.scrollIntoView({ block: "center", behavior: "instant" }));
  await until(page, (one) => document.querySelector(`[data-row="${one}"] .ed-pic`)!.childElementCount > 0, row);
  return (await shown(page)).pictures[row];
}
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

for (const size of [[1440, 900], [390, 844]] as const) {
  check(`onboarding download ${size[0]}`, async () => {
    const clip = await studio.clip({
      ...CLIP, example: "ayutthaya", title: "เมืองเก่า",
      lines: ["ค.ศ. 1511", "โปรตุเกสเข้ามา", "เปิดประตูการค้าทางทะเล", "เชื่อมอยุธยากับอินเดีย", "จีน ญี่ปุ่น", "และโลกอิสลาม"],
    });
    const { page, close } = await visit(clip, { size });
    const href = "/clip/" + clip.id;
    await page.evaluate(to => sessionStorage.setItem("studio:intro-v1:clerk-1", to), href);
    await goTo(page, href);
    await page.waitForSelector(".cf-main .pk-go[data-tour-focus]", { visible: true, timeout: 15000 });
    await page.waitForSelector(".tour-tip", { visible: true });
    await land(page);
    assert.equal(await page.$eval(".tour-tip h2 span", node => node.textContent), "4/4");
    await shoot(page, `${size[0]}-clip4`);
    await page.click(".tour-tip button");
    await page.waitForSelector(".tour-tip", { hidden: true });
    assert.equal(await page.evaluate(() => sessionStorage.getItem("studio:intro-v1:clerk-1")), null);
    await close();
  });
}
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
    quiet = setTimeout(() => { turns += 1; turn = Promise.withResolvers(); mine.resolve(); }, 1_200);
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

/** An AI agent changes the words of one row, the picture of another and the headline. */
const changedByAnAgent = (clip: StudioClip) => {
  const src = clip.stock("news");
  return clip.agent((draft) => {
    draft.captions = draft.captions.map((card, place) => place === 2 ? { ...card, text: "เอเจนต์แก้" } : card);
    draft.windowEdits = [{ index: 3, src, keyword: "news", clipDuration: 7, replacementKind: "stock" }];
    draft.headlineHook = { ...draft.headlineHook!, enabled: true, headline: "พาดหัวของเอเจนต์" };
  });
};
const tagged = (page: Page) => page.$$eval("[data-row]", (rows) => rows.flatMap((row, index) => row.querySelector(".ai-tag") ? [index] : []));
const strip = (page: Page) => page.$(".ai").then(Boolean);
const goBack = async (page: Page) => { await press(page, ".ai-back"); await press(page, "dialog .pk-go"); };

check("what an AI agent changed: said, marked, in the film and in the file", async () => {
  const clip = await studio.clip(CLIP);
  const before = await elsewhere(clip, shown);
  await changedByAnAgent(clip);
  const { page, close } = await visit(clip);
  assert.equal(await page.$eval(".ai p", (words) => words.textContent), "AI แก้คลิปนี้ไว้ 2 ประโยค");
  assert.deepEqual(await tagged(page), [1, 3]);
  assert.match((await shown(page)).rows[1]!, /^เอเจนต์แก้/);
  const agents = await pictureOf(page, 3);
  assert.notEqual(agents, before.pictures[3]);
  assert.match((await film(page)).words, /พาดหัวของเอเจนต์/);
  // The person goes on from there, with a picture of their own: both are kept, and the agent's work stays marked.
  await pictures(page, 0);
  await another(page, 0, () => page.click("[aria-label='stock news']"));
  await saved(page);
  const all = async (of: Page) => ({ rows: (await shown(of)).rows, own: await pictureOf(of, 0), agents: await pictureOf(of, 3), tagged: await tagged(of) });
  const wanted = await all(page);
  assert.deepEqual([wanted.agents, wanted.tagged], [agents, [1, 3]]);
  assert.deepEqual(await elsewhere(clip, all), wanted);
  // A row the person changes is their own from then on.
  await write(page, 1, "หมาหลับแล้ว");
  await saved(page);
  [wanted.rows, wanted.tagged] = [wanted.rows.with(1, "หมาหลับแล้ว"), [3]];
  assert.deepEqual(await all(page), wanted);
  assert.deepEqual(await elsewhere(clip, all), wanted);
  await download(page);
  await fileState(page, "started");
  const told = await inTheFile(clip);
  assert.deepEqual([told.rows, told.pictures[0], told.pictures[3], told.headline], [wanted.rows, wanted.own, wanted.agents, "พาดหัวของเอเจนต์"]);
  // In the file it is the clip: nothing waits any more, and nothing looks different.
  await until(page, () => document.querySelector(".ai") === null);
  assert.deepEqual(await all(page), { ...wanted, tagged: [] });
  await close();
});

for (const [name, byAnAgent] of [["what is changed here", false], ["what is changed here over an AI agent's work", true]] as const) {
  check(`${name} is on the page of the clip too, and in the file that is made there`, async () => {
    const clip = await studio.clip(CLIP);
    if (byAnAgent) await changedByAnAgent(clip);
    const { page, close } = await visit(clip);
    let asked = 0;
    page.on("dialog", (dialog) => { asked += 1; void dialog.accept(); });
    await write(page, 4, "ถึงบ้านแล้ว");
    await pictures(page, 0);
    await another(page, 0, () => page.click("[aria-label='stock news']"));
    await press(page, "[data-tool=headline]");
    await type(page, ".ed-panel textarea", "อย่าเพิ่งเลื่อน");
    await press(page, "[data-tool=logo]");
    await give(page, ".tl-file input");
    await until(page, () => document.querySelector(".cl-layers img:not([data-staged-broll-preview])") !== null);
    await choice(page, "top-left");
    await loudMusic(page);
    await saved(page);
    const wanted = { ...await shown(page), film: await film(page) };
    // Through the door, and once more at its own address: what the page knew of the clip is gone then.
    for (const come of [() => goTo(page, `/clip/${clip.id}`), () => page.reload()]) {
      await come();
      await page.waitForSelector("[data-clip-page=finished][data-clip-state=ready] .cl-layers", { timeout });
      await land(page);
      const { words, picture, logo } = await film(page);
      assert.ok(words.includes("อย่าเพิ่งเลื่อน"), `the headline over the film of the clip: ${words}`);
      assert.deepEqual([picture, logo !== null], [wanted.film.picture, true]);
    }
    await press(page, "[data-file-state] .pk-go");
    await fileState(page, "started");
    const told = await inTheFile(clip);
    assert.deepEqual([told.rows, told.pictures, told.headline, told.logo, told.music], [wanted.rows, wanted.pictures, "อย่าเพิ่งเลื่อน", "top-left", LOUD]);
    assert.equal(asked, 0, "all of it is saved: the browser does not ask before the page is left");
    await close();
  });
}

check("back to before the AI: all of it, in a second browser too, and no step brings any of it back", async () => {
  const clip = await studio.clip(CLIP);
  const before = await elsewhere(clip, shown);
  await changedByAnAgent(clip);
  const { page, close } = await visit(clip);
  await write(page, 4, "ถึงบ้านแล้ว");
  await pictures(page, 2);
  await another(page, 2, () => page.click("[aria-label='stock news']"));
  await saved(page);
  assert.equal(await canUndo(page), true);
  await jump(page, 0);
  await goBack(page);
  await until(page, () => document.querySelector(".ai") === null);
  await land(page);
  assert.deepEqual([await shown(page), await tagged(page), await canUndo(page)], [before, [], false]);
  await saved(page);
  assert.deepEqual([await elsewhere(clip, shown), await clip.draft()], [before, null]);
  await write(page, 4, "ถึงบ้านแล้ว");
  await undoAll(page);
  await saved(page);
  assert.deepEqual([await shown(page), await elsewhere(clip, shown), await strip(page)], [before, before, false]);
  await close();
});

check("back to before the AI, with a headline of one's own over the AI's: one's own stays, and no step brings the AI's back", async () => {
  const clip = await studio.clip(CLIP);
  await changedByAnAgent(clip);
  const { page, close } = await visit(clip);
  await press(page, "[data-tool=headline]");
  await type(page, ".ed-panel textarea", "อย่าเพิ่งเลื่อน");
  await saved(page);
  await jump(page, 0);
  await goBack(page);
  await until(page, () => document.querySelector(".ai") === null);
  await saved(page);
  assert.equal(await undoAll(page), 0);
  const own = async (of: Page) => assert.match((await film(of)).words, /อย่าเพิ่งเลื่อน/);
  await own(page);
  await elsewhere(clip, own);
  await close();
});

check("back to before the AI, but the clip was changed elsewhere: said, the newest is loaded, and nothing is thrown away", async () => {
  const clip = await studio.clip(CLIP);
  const before = await elsewhere(clip, shown);
  await changedByAnAgent(clip);
  const { page, close } = await visit(clip, { netErrors: true });
  const said = () => page.$$eval(".ed-notes p, .ed-tip, .ai-said", (all) => all.map((one) => one.textContent).join(" | "));
  await clip.agent((draft) => { draft.captions = draft.captions.map((card, place) => place === 4 ? { ...card, text: "เอเจนต์แก้อีก" } : card); });
  await goBack(page);
  await until(page, () => document.querySelectorAll("[data-row] .ai-tag").length === 3);
  await land(page);
  assert.match((await shown(page)).rows[2]!, /^เอเจนต์แก้อีก/);
  assert.match(await said(), /คลิปนี้ถูกแก้จากที่อื่น/);
  assert.notEqual(await clip.draft(), null);
  // Somebody else goes back first: nothing of the agent is left to say it, and the page still does.
  const second = await visit(clip);
  await goBack(second.page);
  await until(second.page, () => document.querySelector(".ai") === null);
  await second.close();
  await goBack(page);
  await until(page, () => document.querySelector(".ai") === null);
  await land(page);
  assert.match(await said(), /คลิปนี้ถูกแก้จากที่อื่น/);
  assert.deepEqual([await shown(page), await canUndo(page)], [before, false]);
  await close();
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
  // Where the two sides stand after every change of the panel: one that moves is not hit by the press that was meant for it.
  const sides = await page.evaluateHandle(() => {
    const seen = new Set<number>();
    new MutationObserver(() => {
      const side = document.querySelector(".tl-logo .tl-seg");
      if (side) seen.add(Math.round(side.getBoundingClientRect().top));
    }).observe(document.querySelector(".tl-logo")!, { subtree: true, childList: true, characterData: true });
    return seen;
  });
  await give(page, ".tl-file input");
  await until(page, () => document.querySelector(".cl-layers img") !== null);
  await land(page);
  assert.equal(await sides.evaluate((seen) => seen.size), 1, "the sides stand still from the moment they are there");
  const right = (await film(page)).logo!;
  await choice(page, "top-left");
  assert.ok((await film(page)).logo! < right, "the logo goes to the other side");

  assert.equal(first.tools.music, "ไม่ใส่");
  await loudMusic(page);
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

check("a clip an AI agent made has the name of its project on both pages: opening writes nothing, and the name stays after a change", async () => {
  const REAL = "แมวขี้เกียจ";
  // As `chain-export.ts` leaves it: the draft of an agent holds no name.
  const clip = await studio.clip({ ...CLIP, draft: { createdVia: "mcp" } });
  const nameOn = (page: Page) => page.$eval(".cl-name input", (field) => (field as HTMLInputElement).value);
  const opened = await visit(clip);
  const { page } = opened;
  const patches = () => opened.requests.filter(({ method, path }) => method === "PATCH" && path === `/api/editor-projects/${clip.id}`);
  assert.equal((await shown(page)).name, REAL);
  await goTo(page, `/clip/${clip.id}`);
  await page.waitForSelector("[data-clip-page=finished][data-clip-state=ready]", { timeout });
  await land(page);
  assert.equal(await nameOn(page), REAL);
  await goTo(page, `/clip/${clip.id}/edit`);
  await ready(page);
  // Longer than the page waits before it saves a change.
  await new Promise((settle) => setTimeout(settle, 3_000));
  assert.deepEqual(patches().filter(({ body }) => (body as { draft?: unknown } | null)?.draft), [], "nobody changed anything");
  assert.equal((await clip.row()).draftRevision, 1);

  await press(page, "[data-tool=headline]");
  await type(page, ".ed-panel textarea", "อย่าเพิ่งเลื่อน");
  await saved(page);
  const after = await clip.row();
  assert.ok(after.draftRevision > 1, "the headline is saved");
  assert.equal(after.title, REAL);
  assert.equal((JSON.parse(after.draftJson!) as { projectTitle?: string }).projectTitle, REAL);
  await opened.close();

  // A name of the draft's own wins, as before.
  const named = await studio.clip({ ...CLIP, draft: { createdVia: "mcp", projectTitle: "ชื่อที่พิมพ์เอง" } });
  assert.equal((await elsewhere(named, shown)).name, "ชื่อที่พิมพ์เอง");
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

check("subtitles stand together with the headline, as in the file, and wait for it only where the two would touch", async () => {
  const headlineHook = { enabled: true, headline: "อย่าเพิ่งเลื่อน", durationMs: 18_000 };
  for (const [verticalPos, there] of [[78, true], [30, false]] as const) {
    const clip = await studio.clip({ ...CLIP, draft: { headlineHook } });
    await clip.agent((draft) => { draft.subtitleConfig = { ...draft.subtitleConfig, verticalPos }; });
    const { page, close } = await visit(clip);
    const { words } = await film(page);
    assert.ok(words.includes("อย่าเพิ่งเลื่อน"), words);
    assert.equal(words.includes("แมวขี้เกียจ"), there, `subtitles at ${verticalPos}: ${words}`);
    await close();
  }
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
  // Row selection lands on the first frame of the dissolve. Read the incoming picture once it stands alone.
  await page.$eval(".cl-film > video", video => { (video as HTMLVideoElement).currentTime = 3.5; });
  await until(page, () => document.querySelectorAll(".cl-layers [data-staged-broll-preview]").length === 1);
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

/** The small pictures at a place, as soon as each of them can be seen: what they are, their file, and the second they stand at. */
async function small(page: Page, place: string) {
  await page.waitForSelector(place, { timeout });
  const read = () => page.$$eval(`${place} :is(img, video)`, (all) => all.map((one) => {
    const [src, at] = one.getAttribute("src")!.split("#t=");
    return { is: one.localName, src: src!, at: Number(at ?? 0), seen: one instanceof HTMLImageElement ? one.naturalWidth > 0 : (one as HTMLVideoElement).readyState > 0 };
  }));
  for (const end = Date.now() + 5_000; Date.now() < end && (await read()).some(({ seen }) => !seen);) await land(page);
  return [...new Set((await read()).map(({ is, src, at, seen }) => `${seen ? "" : "not seen: "}${is} ${src} ${at}`))];
}
const STRIP = (row: number) => `.tm-piece:nth-of-type(${row + 1})`;

check("small pictures: a still that comes as a film, and a scene drawn by code as the film of the clip shows it", async () => {
  const scene = { src: "motion://doodle.hook-character", provider: "motion", motionTemplate: { templateId: "doodle.hook-character" }, keyword: undefined };
  const clip = await studio.clip({ ...CLIP, windows: [{ stillImage: true, provider: "runpod" }, scene] });
  const { page, close } = await visit(clip);
  const base = await page.$eval(".cl-film video", (film) => film.getAttribute("src")!);
  const [still] = (await clip.windowsInClip()) as { src: string }[];
  const STILL = [`video ${still!.src} 0.1`];
  // The second picture of six in 18 seconds: 3 to 6.
  const SCENE = [`video ${base} 4.5`];
  assert.deepEqual([await small(page, "[data-row='0'] .ed-pic"), await small(page, "[data-row='1'] .ed-pic")], [STILL, SCENE], "in the rows");
  await press(page, "[aria-controls=ed-timing]");
  assert.deepEqual([await small(page, STRIP(0)), await small(page, STRIP(1))], [STILL, SCENE], "in the strip");
  await shoot(page, "small-pictures");
  const FIRST = ".pic-tile[aria-label=ภาพเดิม]";
  await pictures(page, 0);
  assert.deepEqual(await small(page, FIRST), [`video ${still!.src} 0`], "in the picker");
  await pictures(page, 1);
  assert.deepEqual(await small(page, FIRST), SCENE, "in the picker");

  // Another picture is chosen, and the scene is one press away: it still stands in the film.
  await another(page, 1, () => page.click("[aria-label='stock news']"));
  assert.deepEqual(await small(page, FIRST), SCENE);
  await saved(page);
  await download(page);
  await fileState(page, "started");
  assert.match(String((await clip.windowsInClip())[1]!.src), /^\/api\/stocks\//);
  // Now the film of the clip has the other picture there. The first one has a name, and no wrong picture.
  if (!await page.$(FIRST)) await pictures(page, 1);
  assert.deepEqual(await small(page, FIRST), []);
  await another(page, 1, () => page.click(FIRST));
  assert.equal(await page.$eval(FIRST, (tile) => tile.getAttribute("aria-checked")), "true", "and it comes back");
  await close();
});

check("the first picture of a row comes back, after another one is in the clip and in a second browser", async () => {
  const clip = await studio.clip(CLIP);
  const { page, close } = await visit(clip);
  const first = await pictureOf(page, 1);
  await pictures(page, 1);
  await another(page, 1, () => page.click("[aria-label='stock news']"));
  const news = await pictureOf(page, 1);
  await download(page);
  await fileState(page, "started");
  assert.deepEqual([(await inTheFile(clip)).pictures[1], (await clip.jobs("create")).length], [news, 2], "it is in the clip now");
  const second = await visit(clip);
  await pictures(second.page, 1);
  await another(second.page, 1, () => second.page.click("[aria-label='ภาพเดิม']"));
  assert.equal(await pictureOf(second.page, 1), first);
  await saved(second.page);
  assert.equal(await elsewhere(clip, (of) => pictureOf(of, 1)), first);
  await undo(second.page);
  assert.equal(await pictureOf(second.page, 1), news);
  await saved(second.page);
  assert.equal(await elsewhere(clip, (of) => pictureOf(of, 1)), news);
  await second.close();
  await close();
});

/** The full editor in the new look, as wide and as low as it gets: no violet, one main button, and everything can be reached. */
async function theNewLook(page: Page) {
  for (const [width, height] of [[1440, 900], [390, 844], [360, 640]] as const) {
    await page.setViewport({ width, height });
    await page.waitForSelector(width < 1024 ? "[data-mobile-editor-column]" : "[data-editor-timeline]", { timeout });
    await land(page);
    await shoot(page, "detail");
    const seen = await page.evaluate(() => {
      const editor = document.querySelector("[data-clip-detail]")!;
      const drawn = [...editor.querySelectorAll<HTMLElement>("*")].filter((one) => one.checkVisibility() && !one.closest("[data-video-preview-frame], [data-mobile-video-preview-frame], [aria-hidden=true]"));
      const violet = (value: string) => [...value.matchAll(/rgba?\((\d+), (\d+), (\d+)(?:, ([\d.]+))?\)/g)]
        .some(([, r, g, b, a]) => a !== "0" && +b > 150 && +b - +g > 60 && +r - +g > 15);
      const name = (one: Element) => one.getAttribute("aria-label") || one.textContent!.trim().slice(0, 30) || one.outerHTML.slice(0, 80);
      const reached = (one: HTMLElement) => {
        one.scrollIntoView({ block: "center", inline: "center" });
        const box = one.getBoundingClientRect();
        const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
        return !!hit && (one === hit || one.contains(hit) || hit.contains(one));
      };
      const pen = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
      /** Colours laid over each other, the lowest first, as the screen shows them. */
      const mixed = (colours: string[]) => {
        pen.clearRect(0, 0, 1, 1);
        for (const colour of colours) { pen.fillStyle = colour; pen.fillRect(0, 0, 1, 1); }
        return [...pen.getImageData(0, 0, 1, 1).data].slice(0, 3);
      };
      const light = (rgb: number[]) => rgb.map((part) => part / 255).map((part) => part <= .04045 ? part / 12.92 : ((part + .055) / 1.055) ** 2.4)
        .reduce((sum, part, at) => sum + part * [.2126, .7152, .0722][at]!, 0);
      const faint = drawn.flatMap((one) => {
        if (![...one.childNodes].some((node) => node.nodeType === 3 && node.textContent!.trim())) return [];
        const grounds: string[] = [];
        for (let at: Element | null = one; at; at = at.parentElement) {
          const css = getComputedStyle(at);
          // A button that cannot be pressed may be pale, and a picture has no one colour.
          if (css.opacity !== "1" || css.backgroundImage !== "none" || at.matches(":disabled")) return [];
          grounds.unshift(css.backgroundColor);
        }
        const [low, high] = [light(mixed(grounds)), light(mixed([...grounds, getComputedStyle(one).color]))].sort((a, b) => a - b);
        const ratio = (high! + .05) / (low! + .05);
        return ratio < 4.5 ? [`${name(one)} ${ratio.toFixed(1)}`] : [];
      });
      const column = editor.querySelector("[data-mobile-editor-column]");
      /** Words and tools that end behind an edge. */
      const cut = [...editor.querySelectorAll<HTMLElement>("[data-pictures-first], [data-pictures-first] *, [data-mobile-status] *, a[href^='/brands?new=1'], [data-mobile-editor-action], [data-v2-primary]")]
        .filter((one) => { const box = one.getBoundingClientRect(); return one.checkVisibility() && (one.scrollWidth > one.clientWidth + 1 && getComputedStyle(one).display !== "inline" || box.left < 0 || box.right > innerWidth); }).map(name);
      const faults = {
        faint,
        cut,
        violet: drawn.filter((one) => { const css = getComputedStyle(one); return [css.color, css.backgroundColor, css.backgroundImage, css.borderTopColor, css.boxShadow].some(violet); }).map(name),
        covered: column ? [...column.querySelectorAll<HTMLElement>("button, a")].filter((one) => one.checkVisibility() && !one.closest("[inert]") && !reached(one)).map(name) : [],
        sideways: document.documentElement.scrollWidth - innerWidth,
      };
      column?.scrollTo(0, 0);
      return { ...faults, main: [...editor.querySelectorAll("[data-v2-primary]")].filter((one) => one.checkVisibility() && getComputedStyle(one).backgroundColor === "rgb(0, 213, 200)").length };
    });
    const words = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>("[data-pictures-first] strong, [data-v2-primary]")].filter((one) => {
      const box = one.getBoundingClientRect();
      // On the screen as it opens, with nothing lying over it.
      return one.checkVisibility() && one.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
    }).map((one) => one.innerText.trim()));
    assert.deepEqual(words, [...(width < 1024 ? ["ขั้น 1 อัปเดตภาพ 2 จุด"] : ["ขั้น 1: อัปเดตภาพที่เปลี่ยน 2 จุดก่อน", "ขั้น 2: ส่งออกวิดีโอ"]), "อัปเดตวิดีโอ 2 จุด · ฟรี"], "the pictures first, then the file");
    if (width < 640) {
      assert.equal(await page.$eval("[data-pictures-first] span", (step) => {
        const r = step.getBoundingClientRect();
        return step.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)) && step.textContent?.trim();
      }), "→ ขั้น 2 ส่งออกวิดีโอ");
    }
    if (width >= 1024) {
      // An 18 s clip opens at 58 px a second, and the person's own zoom still works from there.
      // A clip is drawn 2 px narrower than its time.
      const wide = (perSecond: number) => until(page, (px) => Math.abs(document.querySelector("[data-editor-timeline] [data-clip]")!.getBoundingClientRect().width + 2 - 3 * px) < 2, perSecond);
      await wide(58);
      await page.click("[data-editor-timeline] [aria-label='ซูมออก']");
      await wide(52);
      await page.click("[data-editor-timeline] [aria-label='ซูมเข้า']");
      await wide(58);
    }
    assert.deepEqual(seen, { faint: [], cut: [], violet: [], covered: [], sideways: 0, main: 1 }, `${width}x${height}`);
  }
  await page.setViewport({ width: 1440, height: 900 });
  await page.waitForSelector("[data-editor-timeline]", { timeout });
}

async function postPhase(page: Page, clip: StudioClip) {
  await page.evaluate(() => { window.__editor = undefined!; });
  await goTo(page, `/video-editor?projectId=${clip.id}&detail=1`);
  await page.waitForSelector("[data-editor-timeline]", { timeout });
  await until(page, () => !!window.__editor?.videoRef.current?.readyState);
}

check("Late headline starts and seeks at its own time on the present timeline", async () => {
  const clip = await studio.clip({ ...CLIP, draft: { headlineHook: { enabled: true, headline: "แมว", durationMs: 3000, startMs: 6000, timeChosen: true } } });
  const { page, close } = await visit(clip);
  try {
    await postPhase(page, clip);
    const title = '[data-editor-timeline] [title^="พาดหัว "]';
    const mask = '[title="ช่วงนี้ซับถูกซ่อนใต้พาดหัว"]';
    for (const part of [title, mask]) assert.equal(await page.$eval(part, node => (node as HTMLElement).style.left), "348px");
    await page.click(title);
    assert.equal(await page.evaluate(() => window.__editor.timeMs), 6000);
  } finally { await close(); }
});

for (const avatarMode of ["full", "bookend", "bookend-both"]) for (const post of [true, false]) {
  check(`HeyGen ${avatarMode} on ${post ? "PostPhase" : "the clip page"} keeps the film except for replacement files`, async () => {
    const clip = await studio.clip({ ...CLIP, draft: { headlineHook: { enabled: false } }, config: { brollTransition: "cut" },
      preview: { avatarModel: "presenter", avatarMode, avatarIntroSecs: 4, avatarTailSecs: 2, avatarScale: .6, avatarOffsetX: .2 } });
    const { page, close } = await visit(clip);
    try {
      if (post) await postPhase(page, clip);
      const at = async (ms: number) => {
        await page.evaluate(time => window.__editor.setTimeMs(time), ms);
        await land(page);
        return page.$$eval("[data-staged-broll-preview]", nodes => nodes.map(node => node.getAttribute("src")));
      };
      const middle = avatarMode !== "full";
      assert.deepEqual(await at(500), []);
      await page.evaluate(() => window.__editor.setBrollTransitionDefault("dissolve"));
      assert.deepEqual(await at(500), [], "opening film");
      assert.deepEqual(await at(3100), [], "opening across a seam");
      assert.equal((await at(6100)).length, middle ? 2 : 0);
      assert.equal((await at(17900)).length, avatarMode === "bookend" ? 1 : 0);
      await page.evaluate(() => window.__editor.setBrollTransitionDefault("cut"));
      await land(page);
      if (post) await page.click('[data-post-template-id="thai-ghost"]');
      else await page.evaluate(() => window.__editor.applyVideoTemplate("thai-ghost"));
      await land(page);
      assert.equal(await page.evaluate(() => window.__editor.activeTemplateId), "thai-ghost");
      assert.deepEqual(await at(3100), [], "style card");
      await page.evaluate(() => window.__editor.setBrollWindowStyle(0, { fit: "contain" }));
      assert.deepEqual(await at(1200), [], "fit alone");
      const src = clip.stock("news");
      await page.evaluate(file => window.__editor.setWindowEdits([0, 2].map(index =>
        ({ index, edit: { src: file, kind: "stock", keyword: "news" } }))), src);
      await land(page);
      assert.deepEqual(await at(1200), [src]);
      assert.deepEqual(await at(7400), [src]);
    } finally { await close(); }
  });
}

check("the detailed editor and back: a picture that is changed there is here, and one from here is there", async () => {
  const clip = await studio.clip(CLIP);
  const { page, close } = await visit(clip);
  await pictures(page, 1);
  await another(page, 1, () => page.click("[aria-label='stock news']"));
  const here = await pictureOf(page, 1);
  await saved(page);
  const there = clip.stock("coffee-comic");
  await page.evaluate(() => { window.__editor = undefined!; });
  await goTo(page, `/video-editor?projectId=${clip.id}&detail=1`);
  await page.waitForSelector("[data-clip-page=detailed] > [data-clip-detail]", { timeout });
  await until(page, (src) => window.__editor?.windowEdits.get(1)?.src === src, here);
  await page.evaluate((src) => window.__editor.setWindowEdit(3, { src, kind: "stock", keyword: "coffee" }), there);
  await until(page, () => window.__editor.windowEdits.size === 2 && !window.__editor.hasUnsavedSubtitleEdits);
  await theNewLook(page);
  await goTo(page, `/clip/${clip.id}/edit`);
  await ready(page);
  const both = async (of: Page) => [await pictureOf(of, 1), await pictureOf(of, 3), (await shown(of)).rows];
  assert.deepEqual(await both(page), [here, there, ROWS]);
  assert.deepEqual(await elsewhere(clip, both), [here, there, ROWS]);
  await close();
});

check("the detailed editor's look: also for a new clip, and never in the old look", async () => {
  assert.match(EDITOR_PAGE, /const newLook = useStudioLook\(false\) === "poster";[^]*<EditorV2Shell newLook=\{newLook\} \/>/, "the page tells the editor whose look it is");
  const clip = await studio.clip(CLIP);
  for (const look of ["poster", "classic"]) {
    const { page, close } = await harness.open("ready", { answer: clip.answer, netErrors: true });
    if (look === "classic") await page.evaluate(() => localStorage.setItem("studio-look-preference", "classic"));
    await goTo(page, "/video-editor?new");
    await page.waitForSelector("[data-clip-page=plain] [data-editor-topbar]", { timeout });
    await land(page);
    await shoot(page, `new-clip-${look}`);
    const drawn = await page.evaluate(() => ({
      root: !!document.querySelector("[data-clip-page=plain] > [data-clip-detail]"),
      page: document.documentElement.hasAttribute("data-editor-look"),
      hero: !!document.querySelector("[data-editor-mark] img, img[data-editor-mark]"),
      paper: getComputedStyle(document.querySelector("[data-editor-topbar]")!).backgroundColor === "rgb(255, 248, 236)",
    }));
    const isNew = look === "poster";
    assert.deepEqual(drawn, { root: isNew, page: isNew, hero: isNew, paper: isNew }, look);
    await close();
  }
});

check("the detailed editor: an AI agent writes when the pictures have just gone in, and no file is made of what nobody has seen", async () => {
  const clip = await studio.clip(CLIP);
  const { page, close } = await visit(clip);
  await page.evaluate(() => { window.__editor = undefined!; });
  await goTo(page, `/video-editor?projectId=${clip.id}&detail=1`);
  await until(page, () => (window.__editor?.captions.length ?? 0) > 0);
  const picture = clip.stock("coffee-comic");
  await page.evaluate((src) => window.__editor.setWindowEdit(1, { src, kind: "stock", keyword: "coffee" }), picture);
  await until(page, () => window.__editor.windowEdits.size === 1 && !window.__editor.hasUnsavedSubtitleEdits);
  clip.rest();
  await page.evaluate(() => void window.__editor.exportVideo(true));
  await until(page, () => window.__editor.applyingWindows?.phase === "queued");
  await clip.goAnd(() => clip.agent((draft) => {
    draft.captions = draft.captions.map((card, place) => place === 2 ? { ...card, text: "เอเจนต์แก้" } : card);
  }));
  await until(page, () => window.__editor.applyingWindows === null && window.__editor.captions[2]!.text === "เอเจนต์แก้");
  await land(page);
  assert.deepEqual([(await clip.windowsInClip())[1]!.src, clip.burns().length], [picture, 0], "the picture is in, and no file is made of a version the person has not seen");
  // The next press makes the file of what is on screen now.
  await page.evaluate(() => void window.__editor.exportVideo(true));
  await until(page, () => document.body.innerText.includes("ส่งออกสำเร็จ"));
  assert.deepEqual([clip.burns().length, (await inTheFile(clip)).rows.join(" ").includes("เอเจนต์แก้")], [1, true]);
  await close();
});

// ── Nothing is lost ────────────────────────────────────────────────────────

check("a picture that is picked without the net, and one just before the page is closed: there again, here and in a second browser", async () => {
  const clip = await studio.clip(CLIP);
  const { page, close } = await visit(clip, { netErrors: true });
  const first = await shown(page);
  await pictures(page, 1);
  await another(page, 1, () => page.click("[aria-label='stock news']"));
  await saved(page);
  await page.setOfflineMode(true);
  await until(page, () => document.querySelector(".ed-note") !== null);
  await undo(page);
  await until(page, () => document.querySelector("[data-save]")?.getAttribute("data-save") === "unsaved");
  assert.equal(await pictureOf(page, 1), first.pictures[1]);
  assert.notEqual(await elsewhere(clip, (of) => pictureOf(of, 1)), first.pictures[1]);
  await page.setOfflineMode(false);
  await saved(page);
  assert.deepEqual(await elsewhere(clip, shown), first);
  await pictures(page, 2);
  await another(page, 2, () => page.click("[aria-label='stock news']"));
  const picked = await pictureOf(page, 2);
  const here = page.url();
  page.on("dialog", (dialog) => void dialog.accept());
  await page.goto(new URL("/app.css", here).href);
  await page.goto(here);
  await ready(page);
  assert.equal(await pictureOf(page, 2), picked);
  await saved(page);
  assert.equal(await elsewhere(clip, (of) => pictureOf(of, 2)), picked);
  await close();
});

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

// ── A picture that comes late ──────────────────────────────────────────────

/** An AI picture is ordered for row 1, made and paid, and its answer waits for `arrive`. Row 3 has a picture of the library. */
async function orderedAndHeld(options: { netErrors?: boolean } = {}) {
  const clip = await studio.clip(CLIP);
  const gate = Promise.withResolvers<void>();
  const orders: unknown[] = [];
  const opened = await visit(clip, { ...options, answer: async (request) => {
    const answer = await clip.answer(request);
    if (request.path.endsWith("/generate")) {
      orders.push(request.body);
      await gate.promise;
    }
    return answer;
  } });
  const { page } = opened;
  const first = (await shown(page)).pictures;
  await pictures(page, 1);
  await press(page, ".pic-act:last-of-type");
  await page.click("dialog .pk-go");
  await until(page, () => document.querySelector("dialog[open]") === null);
  await pictures(page, 3);
  await another(page, 3, () => page.click("[aria-label='stock news']"));
  await saved(page);
  assert.deepEqual([clip.paid.length, await pictureOf(page, 1)], [1, first[1]]);
  return { ...opened, clip, orders, first, arrive: gate.resolve };
}
const openOrders = (page: Page) => page.evaluate(() => Object.keys(localStorage).filter((key) => key.startsWith("clip-ai-picture:")).length);
const saveSign = (page: Page) => page.$eval("[data-save]", (sign) => [sign.getAttribute("data-save"), sign.textContent]);
/** The picture has come, and the clip cannot take it yet. */
const waitsForItsTurn = (page: Page) => until(page, () => document.querySelector("[data-save]")?.getAttribute("data-save") === "unsaved");
const underWay = (page: Page, row: number) => page.$eval(`[data-row="${row}"]`, (line) => [line.querySelector(".ed-pic .ed-dot") !== null, /กำลังสร้าง/.test(line.textContent!)]);
const isIn = (page: Page, row: number, before: string | null) => until(page, ([at, was]) => {
  const now = document.querySelector(`[data-row="${at}"] .ed-pic`)?.querySelector("video, img")?.getAttribute("src")?.replace(/#.*/, "");
  return now !== undefined && now !== was;
}, [row, before] as const);
/** Words of a machine, wherever they stand on the page: also in a note that goes away by itself. */
const machineWords = (page: Page) => page.evaluate(() => [...window.__said, document.body.innerText].filter((words) => /[a-z]_[a-z]|[A-Za-z] [a-z]{3,}/.test(words)));

for (const size of [CLIP_SIZES[0], CLIP_SIZES[2]]) {
  check(`an AI picture was ordered and the page loaded again (${size.join("x")}): its row says so, nothing goes out by itself, and one press brings it, paid once`, async () => {
    const WAITS = "ภาพ AI ที่สั่งไว้ยังไม่ได้ใส่";
    const clip = await studio.clip(CLIP);
    const orders: unknown[] = [];
    const visited = await visit(clip, { size, netErrors: true, answer: async (request) => {
      const answer = await clip.answer(request);
      if (!request.path.endsWith("/generate")) return answer;
      return orders.push((request.body as { requestId: string }).requestId) === 1 ? "never" : answer;
    } });
    const { page, close } = visited;
    const saying = () => page.$$eval("[data-row]", (rows, words) => rows.flatMap((row, index) => row.textContent!.includes(words) ? [index] : []), WAITS);
    const before = await pictureOf(page, 1);
    await pictures(page, 1);
    await press(page, ".pic-act:last-of-type");
    await page.click("dialog .pk-go");
    await until(page, () => document.querySelector("dialog[open]") === null);
    for (const end = Date.now() + timeout; !clip.paid.length && Date.now() < end;) await land(page);
    assert.deepEqual([clip.paid.length, await saying()], [1, []], "the maker has it, and it is still said to be under way");

    await visited.again();
    assert.deepEqual([await saying(), await pictureOf(page, 1)], [[1], before]);
    await shoot(page, "ordered-closed");
    await jump(page, 1);
    assert.deepEqual(await saying(), [1], "on the open line too");
    await shoot(page, "ordered-open");
    await page.evaluate((words) => { [...document.querySelectorAll<HTMLElement>("[data-row='1'] button")].find((one) => one.textContent === words)!.click(); }, WAITS);
    await page.waitForSelector(".pic-tile[aria-label^=stock]", { timeout });
    assert.deepEqual(await page.$eval(".pic-say", (note) => [...note.children].map((one) => one.textContent)), ["ภาพที่สั่งไว้รออยู่", "ใส่ภาพนี้"]);
    assert.deepEqual([await saying(), orders.length], [[], 1], "the picker says it now, and nothing was sent");
    assert.ok(await page.$eval(".pic-say .pk-lk", (one) => { const { x, y, width, height } = one.getBoundingClientRect(); return document.elementFromPoint(x + width / 2, y + height / 2) === one; }), "and it is in sight");
    await shoot(page, "ordered-picker");
    await another(page, 1, () => press(page, ".pic-say .pk-lk"));
    assert.deepEqual([clip.paid.length, orders.length, orders[1], await saying()], [1, 2, orders[0], []]);
    await saved(page);
    await visited.again();
    assert.deepEqual(await saying(), []);
    await close();
  });
}

check("an AI picture was ordered and another one chosen instead: the row speaks of it no more, and the picker still has it, paid once", async () => {
  const clip = await studio.clip(CLIP);
  const orders: string[] = [];
  const visited = await visit(clip, { netErrors: true, answer: async (request) => {
    const answer = await clip.answer(request);
    if (!request.path.endsWith("/generate")) return answer;
    return orders.push((request.body as { requestId: string }).requestId) === 1 ? "cut" : answer;
  } });
  const { page, close } = visited;
  const saying = () => page.$$eval("[data-row]", (rows) => rows.filter((row) => row.textContent!.includes("ภาพ AI ที่สั่งไว้ยังไม่ได้ใส่")).length);
  await pictures(page, 1);
  await press(page, ".pic-act:last-of-type");
  await page.click("dialog .pk-go");
  await until(page, () => document.querySelector(".pic-say .pk-lk") !== null);
  await visited.again();
  assert.equal(await saying(), 1);
  await pictures(page, 1);
  await another(page, 1, () => page.click("[aria-label='stock news']"));
  await saved(page);
  await visited.again();
  assert.deepEqual([await saying(), await openOrders(page)], [0, 1]);
  await pictures(page, 1);
  await another(page, 1, () => press(page, ".pic-say .pk-lk"));
  await saved(page);
  assert.deepEqual([clip.paid.length, orders.length, orders[1], await openOrders(page)], [1, 2, orders[0], 0]);
  await close();
});

check("an AI picture that comes while others go in: its row waits, it lands when that is over, and the next file has it", async () => {
  const { clip, orders, first, arrive, page, close } = await orderedAndHeld();
  clip.rest();
  await download(page);
  await fileState(page, "pictures");
  assert.deepEqual(await underWay(page, 1), [true, true]);
  arrive();
  await waitsForItsTurn(page);
  assert.deepEqual([await saveSign(page), await underWay(page, 1), await pictureOf(page, 1), await openOrders(page)], [["unsaved", "ยังไม่ได้บันทึก"], [true, true], first[1], 1]);
  await jump(page, 1);
  assert.equal(await page.$eval("[data-row='1'] .ed-acts [aria-busy]", (words) => words.textContent), "กำลังสร้าง");
  if (await page.$(".ed-low .ed-a2:last-child")) {
    await press(page, ".ed-low .ed-a2:last-child");
    assert.equal(await address(page), `/clip/${clip.id}/edit`, "nobody is led away from what is not saved");
  }
  clip.go();
  await until(page, () => window.__files.length === 1);
  await isIn(page, 1, first[1]!);
  await saved(page);
  const now = (await shown(page)).pictures;
  // The press did not wait for it. The page asks for the file once more.
  await fileState(page, "ready");
  assert.deepEqual([(await inTheFile(clip)).pictures, await openOrders(page), await underWay(page, 1)], [now.with(1, first[1]!), 0, [false, false]]);
  assert.equal(await elsewhere(clip, (of) => pictureOf(of, 1)), now[1]);
  await download(page);
  await fileState(page, "started");
  assert.deepEqual((await inTheFile(clip)).pictures, now);
  assert.deepEqual([clip.paid.length, orders.length, clip.burns().length, (await files(page)).length], [1, 1, 2, 2]);
  await close();
});

check("an AI picture that comes after the others went in: it is saved, and the next file has it", async () => {
  const { clip, orders, first, arrive, page, close } = await orderedAndHeld();
  await download(page);
  await fileState(page, "started");
  assert.equal((await inTheFile(clip)).pictures[1], first[1], "the press did not wait for it");
  arrive();
  await isIn(page, 1, first[1]!);
  await saved(page);
  await fileState(page, "ready");
  const now = (await shown(page)).pictures;
  assert.deepEqual(await elsewhere(clip, async (of) => (await shown(of)).pictures), now);
  await download(page);
  await fileState(page, "started");
  assert.deepEqual((await inTheFile(clip)).pictures, now);
  assert.deepEqual([clip.paid.length, orders.length, clip.burns().length, await openOrders(page), await machineWords(page)], [1, 1, 2, 0, []]);
  await close();
});

check("an AI picture whose answer was lost, and the clip has another film since: the same order brings it, and the next file has it", async () => {
  const clip = await studio.clip(CLIP);
  const orders: { videoJobId: string }[] = [];
  const { page, close } = await visit(clip, { netErrors: true, answer: async (request) => {
    const answer = await clip.answer(request);
    if (!request.path.endsWith("/generate")) return answer;
    return orders.push(request.body as { videoJobId: string }) === 1 ? "cut" : answer;
  } });
  const first = (await shown(page)).pictures;
  await pictures(page, 1);
  await press(page, ".pic-act:last-of-type");
  await page.click("dialog .pk-go");
  await until(page, () => document.querySelector(".pic-say .pk-lk") !== null);
  await pictures(page, 3);
  await another(page, 3, () => page.click("[aria-label='stock news']"));
  await download(page);
  await fileState(page, "started");
  assert.notEqual((await clip.row()).activeJobId, clip.root.id, "another film");
  await pictures(page, 1);
  await another(page, 1, () => press(page, ".pic-act:last-of-type"));
  await saved(page);
  const [made, stock] = [await pictureOf(page, 1), await pictureOf(page, 3)];
  assert.ok(made && made !== first[1]);
  await download(page);
  await fileState(page, "started");
  assert.deepEqual((await inTheFile(clip)).pictures, first.with(1, made).with(3, stock));
  assert.deepEqual([orders.length, orders[1], orders[1]!.videoJobId, clip.paid.length, await openOrders(page)], [2, orders[0], clip.root.id, 1, 0]);
  await close();
});

check("an AI picture that comes while others cannot be put in: it lands all the same, is one step back, and no words of a machine are said", async () => {
  // The picture may ask in the very moment the others fail: refused once, it asks again. The browser notes the refusal.
  const { clip, first, arrive, page, close } = await orderedAndHeld({ netErrors: true });
  const stock = await pictureOf(page, 3);
  clip.rest();
  await download(page);
  await fileState(page, "pictures");
  arrive();
  await waitsForItsTurn(page);
  clip.breaks("ffmpeg exited with code 1 while the frame was read");
  clip.go();
  await isIn(page, 1, first[1]!);
  await fileState(page, "failed");
  assert.match((await clip.jobs("create")).at(-1)!.errorMessage!, /ไม่สำเร็จ \(\w+\): ffmpeg exited/);
  assert.match(await page.$eval(".ed-file", (node) => node.textContent!), /ทำไฟล์ไม่ได้ ลองอีกครั้งนะ/);
  assert.deepEqual(await machineWords(page), []);
  await saved(page);
  assert.equal(await openOrders(page), 0);
  await undo(page);
  assert.deepEqual([await pictureOf(page, 1), await pictureOf(page, 3), await canUndo(page)], [first[1], stock, true]);
  clip.breaks(null);
  await download(page);
  await fileState(page, "started");
  assert.deepEqual((await inTheFile(clip)).pictures, first.with(3, stock!));
  await close();
});

// When the agent writes first, the worker leaves the clip alone: the picture that was sent goes on waiting (row 3).
for (const [order, waiting] of [["after the others went in", [1, 4]], ["before the others went in", [1, 3, 4]]] as const) {
check(`an AI picture waits, and an agent puts a paid one into another row ${order}: all are there, saved, and in the next file`, async () => {
  const clip = await studio.clip(CLIP);
  const gate = Promise.withResolvers<void>();
  let net = true, taken = false;
  const { page, close } = await visit(clip, { netErrors: true, answer: async (request) => {
    if (!net && request.path.startsWith("/api/videos/jobs/")) return "cut";
    const answer = await clip.answer(request);
    // The pictures are taken in and the answer is lost: the press ends, and they go in all the same.
    if (!taken && request.method === "POST" && request.path === "/api/videos/jobs") { taken = true; net = false; }
    if (!net && request.path === "/api/videos/jobs") return "cut";
    if (request.path.endsWith("/generate")) await gate.promise;
    return answer;
  } });
  const first = (await shown(page)).pictures;
  await pictures(page, 1);
  await press(page, ".pic-act:last-of-type");
  await page.click("dialog .pk-go");
  await until(page, () => document.querySelector("dialog[open]") === null);
  await pictures(page, 3);
  await another(page, 3, () => page.click("[aria-label='stock news']"));
  await saved(page);
  clip.rest();
  await download(page);
  await until(page, () => window.__editor.applyingWindows?.phase === "disconnected");
  gate.resolve();
  await waitsForItsTurn(page);
  const { src, imageJobId } = (await clip.answer({ method: "POST", path: "/api/videos/broll-window/generate", query: "",
    body: { requestId: crypto.randomUUID(), videoJobId: clip.root.id, sceneIndex: 4, durationSec: 3 } }) as { body: { src: string; imageJobId: string } }).body;
  const write = () => clip.agent((draft) => {
    draft.windowEdits = [...draft.windowEdits, { index: 4, src, imageJobId, clipDuration: 3, replacementKind: "ai" }];
  });
  if (waiting.length === 2) await clip.goAnd(write);
  else {
    await write();
    clip.go();
  }
  net = true;
  await isIn(page, 1, first[1]!);
  await saved(page);
  const now = [await pictureOf(page, 1), await pictureOf(page, 3), await pictureOf(page, 4)];
  assert.equal(now[2], src, "the agent's picture is on the page");
  assert.deepEqual((await clip.draft())!.windowEdits.map(({ index }) => index).sort(), [...waiting]);
  await download(page);
  await fileState(page, "started");
  const { pictures: filed } = await inTheFile(clip);
  assert.deepEqual([filed[1], filed[3], filed[4], clip.paid.length], [...now, 2]);
  await close();
});
}

check("the page is left before an AI picture has its turn: the order stays, and brings the same picture later", async () => {
  const { clip, orders, first, arrive, page, close } = await orderedAndHeld();
  clip.rest();
  await download(page);
  await fileState(page, "pictures");
  arrive();
  await waitsForItsTurn(page);
  await goTo(page, `/clip/${clip.id}`);
  await page.waitForSelector("[data-clip-page=finished]");
  assert.equal(await openOrders(page), 1);
  clip.go();
  await goTo(page, `/clip/${clip.id}/edit`);
  await ready(page);
  await until(page, () => document.querySelector("[data-swap]") !== null);
  assert.deepEqual([await pictureOf(page, 1), await openOrders(page), await underWay(page, 1)], [first[1], 1, [false, false]]);
  await pictures(page, 1);
  await another(page, 1, () => press(page, ".pic-say .pk-lk"));
  await saved(page);
  assert.deepEqual([clip.paid.length, orders.length, orders[1], await openOrders(page)], [1, 2, orders[0], 0]);
  await close();
});

// ── A picture that comes late, when the windows have other numbers ─────────

type LateKind = "stock" | "upload" | "ai";
/** Picture 1 is in two halves: rows 0 and 1, the second under the number 6. A picture is asked for `row`, and its answer
 *  waits for `arrive`. When the pictures go into the clip, every window from there on has another number. */
async function askedForLater(kind: LateKind, { row = 2, answer: given, ...options }: { row?: number; netErrors?: boolean; answer?: (clip: StudioClip) => Answerer } = {}) {
  const clip = await studio.clip(CLIP);
  const half = clip.stock("news");
  await clip.agent((draft) => { draft.windowEdits = [{ index: 6, src: half, clipDuration: 7, replacementKind: "stock", splitFrom: 0, start: 1.5 } as never]; });
  const gate = Promise.withResolvers<void>();
  const orders: Record<string, unknown>[] = [];
  let made = "";
  const own = given?.(clip) ?? clip.answer;
  const opened = await visit(clip, { ...options, answer: async (request) => {
    const answer = await own(request);
    if (!/broll-window\/(select|upload|generate)$/.test(request.path)) return answer;
    if (request.path.endsWith("/generate")) orders.push(request.body as Record<string, unknown>);
    if (made) return answer;
    made = (answer as { body: { src: string } }).body.src;
    await gate.promise;
    return answer;
  } });
  const { page } = opened;
  assert.equal((await shown(page)).rows.length, 7);
  const before: (string | null)[] = [];
  for (let at = 0; at < 7; at += 1) before.push(await pictureOf(page, at));
  assert.equal(before[1], half);
  await pictures(page, row);
  if (kind === "stock") await press(page, "[aria-label='stock tips']");
  else if (kind === "upload") await (await page.$(".pic input[type=file]") as ElementHandle<HTMLInputElement>).uploadFile("public/logo.png");
  else { await press(page, ".pic-act:last-of-type"); await page.click("dialog .pk-go"); }
  for (const end = Date.now() + timeout; !made;) { assert.ok(Date.now() < end, "it was asked for"); await land(page); }
  const now = async () => { const all: (string | null)[] = []; for (let at = 0; at < before.length; at += 1) all.push(await pictureOf(page, at)); return all; };
  return { ...opened, clip, orders, before, now, made, arrive: async () => { gate.resolve(); await land(page); } };
}
const GONE = "ช่องเดิมของภาพไม่อยู่แล้ว";

for (const kind of ["stock", "upload", "ai"] as const) {
  check(`a picture comes late (${kind}): the others went in meanwhile and the rows have other numbers. It goes into its own row`, async () => {
    const { clip, before, now, made, arrive, page, close, orders } = await askedForLater(kind);
    await download(page);
    await fileState(page, "started");
    assert.deepEqual((await inTheFile(clip)).pictures, before, "the press did not wait for it");
    await arrive();
    await until(page, () => document.querySelector("[data-row] .ed-pic .ed-dot") === null);
    await saved(page);
    assert.deepEqual(await now(), before.with(2, made));
    assert.deepEqual([clip.paid.length, orders.length, await openOrders(page)], kind === "ai" ? [1, 1, 0] : [0, 0, 0]);
    await download(page);
    await fileState(page, "started");
    assert.deepEqual((await inTheFile(clip)).pictures, before.with(2, made));
    await close();
  });

  check(`a picture comes late (${kind}) and its row is gone: no other row gets it, it is offered, and nothing is lost`, async () => {
    const { clip, before, made, arrive, page, close } = await askedForLater(kind, { netErrors: true, row: 1 });
    // The split is undone in another browser. The page hears of it with its next save.
    await clip.elsewhere((draft) => { draft.windowEdits = []; });
    await pictures(page, 5);
    await another(page, 5, () => page.click("[aria-label='stock compare']"));
    await until(page, () => document.querySelectorAll("[data-row]").length === 6);
    await saved(page);
    const rows = before.toSpliced(1, 1).with(4, await pictureOf(page, 4));
    await arrive();
    await page.waitForFunction((words) => document.querySelector(".ed-notes")?.textContent?.includes(words), { timeout }, GONE);
    const now = async () => { const all: (string | null)[] = []; for (let at = 0; at < 6; at += 1) all.push(await pictureOf(page, at)); return all; };
    assert.deepEqual(await now(), rows);
    await shoot(page, `late-gone-${kind}`);
    await jump(page, 0);
    await another(page, 0, () => press(page, ".ed-lost .pk-b2"));
    assert.deepEqual(await now(), rows.with(0, made));
    await saved(page);
    assert.deepEqual([clip.paid.length, await openOrders(page), await page.$(".ed-lost")], [kind === "ai" ? 1 : 0, 0, null]);
    await close();
  });
}

check("a paid picture loses its entire scene in another browser: offer the file on arrival and reload", async () => {
  const { clip, page, arrive, again, close } = await askedForLater("ai", { netErrors: true });
  const errors: number[] = [];
  page.on("response", (reply) => { if (reply.status() >= 400) errors.push(reply.status()); });
  await clip.elsewhere((draft) => { draft.windowEdits = [{ index: 1, src: null, replacementKind: "style", removed: true }]; });
  await pictures(page, 5);
  await another(page, 5, () => page.click("[aria-label='stock compare']"));
  await until(page, () => document.querySelectorAll("[data-row]").length === 5);
  await saved(page);
  await arrive();
  const offered = () => until(page, () => document.querySelector(".ed-lost")?.textContent?.includes("ภาพ AI ที่สั่งไว้ไม่มีช่วงให้วางแล้ว") === true);
  await offered();
  await again();
  await offered();
  assert.equal(await page.$eval(".ed-lost .pk-b2", (button) => button.textContent), "บันทึกภาพลงเครื่อง");
  await press(page, ".ed-lost .pk-lk");
  await again();
  assert.deepEqual([await page.$(".ed-lost"), await openOrders(page), clip.paid.length], [null, 1, 1]);
  assert.deepEqual(errors, [409], "only the other browser's revision conflict");
  await close();
});

check("the server refuses an AI picture that is there: its order stays, and brings the same picture later, paid once", async () => {
  let refuse = false;
  const { clip, before, made, arrive, orders, page, close, again } = await askedForLater("ai", { netErrors: true, answer: (one) => async (request) => {
    if (refuse && request.method === "PUT" && JSON.stringify(request.body).includes('"ai"')) return { status: 400, body: { error: "invalid_window_media" } };
    return one.answer(request);
  } });
  refuse = true;
  await arrive();
  await isIn(page, 2, before[2]!);
  await until(page, () => document.querySelector("[data-save]")?.getAttribute("data-save") === "unsaved");
  assert.equal(await openOrders(page), 1, "only a picture that the server has ends its order");
  refuse = false;
  // With the next picture all of them are sent again.
  await pictures(page, 5);
  await another(page, 5, () => page.click("[aria-label='stock compare']"));
  await saved(page);
  assert.deepEqual([await openOrders(page), await pictureOf(page, 2), clip.paid.length, orders.length], [0, made, 1, 1]);
  await again();
  assert.equal(await pictureOf(page, 2), made);
  await close();
});

check("the page is loaded again after an AI picture was refused: one press brings it with the very same order, paid once", async () => {
  let refuse = true;
  const { clip, before, made, arrive, orders, page, close } = await askedForLater("ai", { netErrors: true, answer: (one) => async (request) => {
    if (refuse && request.method === "PUT" && JSON.stringify(request.body).includes('"ai"')) return { status: 400, body: { error: "invalid_window_media" } };
    return one.answer(request);
  } });
  await arrive();
  await isIn(page, 2, before[2]!);
  await until(page, () => document.querySelector("[data-save]")?.getAttribute("data-save") === "unsaved");
  // The copy this browser keeps of the pictures goes too: only the order is left.
  await page.evaluateOnNewDocument(() => { for (const key of Object.keys(localStorage)) if (!key.startsWith("clip-ai-picture:")) localStorage.removeItem(key); });
  page.once("dialog", (dialog) => void dialog.accept());
  refuse = false;
  await page.reload();
  await ready(page);
  assert.deepEqual([await pictureOf(page, 2), await openOrders(page)], [before[2], 1]);
  await pictures(page, 2);
  await another(page, 2, () => press(page, ".pic-say .pk-lk"));
  await saved(page);
  assert.deepEqual([orders.length, orders[1], clip.paid.length, await pictureOf(page, 2), await openOrders(page)], [2, orders[0], 1, made, 0]);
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
    headlineHook?: { enabled: boolean; headline: string }; logoOverlay?: { position: string }; audioMix?: { bgmFile?: string; bgmVolume?: number };
  };
  const windows = await clip.windowsInClip() as { src: string; start: number; end: number }[];
  return {
    rows: windows.map(({ start, end }) => told.keywordPopups.filter((card) => card.start >= start * 30 && card.start < end * 30).map(({ text }) => text).join("")),
    pictures: windows.map(({ src }) => src),
    look: [told.subtitleStylePreset, told.subtitleTextEffect, told.subtitleAccentColor],
    headline: told.headlineHook?.enabled ? told.headlineHook.headline : null,
    logo: told.logoOverlay?.position ?? null,
    music: told.audioMix?.bgmFile ? [told.audioMix.bgmFile, told.audioMix.bgmVolume] : null,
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
  await loudMusic(page);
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
    rows: wanted.rows, pictures: wanted.pictures, look: ["stroke", "karaoke", "#FFA02E"], headline: "อย่าเพิ่งเลื่อน", logo: "top-right", music: LOUD,
  });
  await close();
});

for (const [when, order] of [
  ["when the pictures have just gone in", (clip, write) => clip.goAnd(write)],
  ["while the pictures go in", (clip, write) => write().then(clip.go)],
] satisfies [string, (clip: StudioClip, write: () => Promise<void>) => Promise<void>][]) {
  check(`download, and an AI agent writes ${when}: no file, its words are here, the next press makes the file`, async () => {
    const clip = await studio.clip(CLIP);
    const { page, close } = await visit(clip);
    await pictures(page, 1);
    await another(page, 1, () => page.click("[aria-label='stock news']"));
    await saved(page);
    const picked = await pictureOf(page, 1);
    clip.rest();
    await download(page);
    await fileState(page, "pictures");
    // The change is with the server. An agent that was faster than that is refused there and then.
    for (const end = Date.now() + timeout; (await clip.jobs("create")).length < 2;) assert.ok(Date.now() < end, "the pictures were sent");
    await order(clip, () => clip.agent((draft) => {
      draft.captions = draft.captions.map((card, place) => place === 2 ? { ...card, text: "เอเจนต์แก้" } : card);
    }));
    await fileState(page, "changed_elsewhere");
    const { rows } = await shown(page);
    assert.deepEqual([rows.join(" ").includes("เอเจนต์แก้"), await pictureOf(page, 1), clip.burns().length], [true, picked, 0]);
    await download(page);
    await fileState(page, "started");
    const told = await inTheFile(clip);
    assert.deepEqual([told.rows, told.pictures[1], clip.burns().length], [rows, picked, 1]);
    await close();
  });
}

check("the page is opened while a file is made: the words of the person are there, and in the next file too", async () => {
  const clip = await studio.clip(CLIP);
  const { page, again, close } = await visit(clip);
  await write(page, 1, "หมาหลับแล้ว");
  await download(page);
  await fileState(page, "started");
  const headline = async (words: string) => {
    await press(page, "[data-tool=headline]");
    await type(page, ".ed-panel textarea", words);
    await saved(page);
  };
  // The headline is the project's: with that alone nothing waits in the draft that would hold the words.
  await headline("อย่าเพิ่งเลื่อน");
  clip.rest();
  await download(page);
  await fileState(page, "making");
  const wanted = await shown(page);
  assert.deepEqual([wanted.rows, await clip.draft()], [ROWS.with(1, "หมาหลับแล้ว"), null]);
  assert.deepEqual(await elsewhere(clip, shown), wanted, "in a second browser");
  await again();
  assert.deepEqual(await shown(page), wanted, "after a reload");
  clip.go();
  await fileState(page, "started");
  await headline("ดูให้จบ");
  await download(page);
  await until(page, () => window.__files.length > 1);
  const { rows, headline: told } = await inTheFile(clip);
  assert.deepEqual([rows, told, clip.burns().length], [wanted.rows, "ดูให้จบ", 3]);
  await close();
});

check("edited while a file is made, then reloaded: the older file is never handed over, and one press makes the new one", async () => {
  const clip = await studio.clip(CLIP);
  const { page, again, close } = await visit(clip);
  clip.rest();
  await download(page);
  await fileState(page, "making");
  // Change words, headline, logo, music and picture while the first export is still running.
  await write(page, 1, "หมาตื่นแล้ว");
  await press(page, "[data-tool=headline]");
  await type(page, ".ed-panel textarea", "พาดหัวใหม่หลังสั่ง");
  await press(page, "[data-tool=logo]");
  await give(page, ".tl-file input");
  await until(page, () => document.querySelector(".cl-layers img:not([data-staged-broll-preview])") !== null);
  await choice(page, "top-left");
  await loudMusic(page);
  await pictures(page, 2);
  await another(page, 2, () => page.click("[aria-label='stock news']"));
  const picked = await pictureOf(page, 2);
  await saved(page);
  const wanted = await shown(page);

  // Reload while the older export is still making: must show ordinary ready button, never making or started.
  await again();
  await fileState(page, "ready");
  assert.deepEqual(await files(page), [], "older export is not handed over while making");
  // Let the older export finish, then reload again: still never handed over or called started.
  clip.go();
  for (const end = Date.now() + timeout; clip.burns().length < 1 && Date.now() < end;) await land(page);
  assert.equal(clip.burns().length, 1);
  await again();
  await fileState(page, "ready");
  assert.deepEqual(await files(page), [], "older export is never handed over after finishing");

  // Also check on the finished-clip page after a reload: same ordinary button, no stale download.
  await goTo(page, `/clip/${clip.id}`);
  await page.waitForSelector("[data-clip-page=finished][data-clip-state=ready]", { timeout });
  await fileState(page, "ready");
  assert.deepEqual(await files(page), [], "finished-clip page never hands over the older file either");

  // Back on the edit page, one press puts the picture in and makes the file of what is on screen.
  await goTo(page, `/clip/${clip.id}/edit`);
  await ready(page);
  await download(page);
  await fileState(page, "started");
  assert.equal((await files(page)).length, 1);
  assert.equal(clip.burns().length, 2);
  const newest = await inTheFile(clip);
  assert.deepEqual([newest.rows, newest.pictures[2], newest.headline, newest.logo, newest.music], [wanted.rows, picked, "พาดหัวใหม่หลังสั่ง", "top-left", LOUD]);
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
  for (const [width, height] of CLIP_SIZES) {
    const size = `${width}x${height}`;
    await page.setViewport({ width, height });
    await shoot(page, "opened");
    // Measure the row count separately from the scrollable rows, just as for the open tools.
    assert.deepEqual(await whole(page, { main: true, skip: FILM }), {}, `opened at ${size}`);
    if (width > 760) continue;
    // Check the last timestamps against their own background once they are on screen.
    await page.$eval(".ed-col", (list) => { list.scrollTop = list.scrollHeight; });
    await until(page, () => !!document.querySelector(".ed-more[hidden]") && !!document.querySelector(".ed-row:last-child:not([data-cut])"));
    await shoot(page, "last-rows");
    assert.equal((await wholeRows(page)).at(-1), LINES.length - 1, `last row fully visible at ${size}`);
    assert.equal(await inView(page, ".ed-row:last-child .ed-hit"), "", `last row at ${size}`);
    assert.deepEqual(await whole(page, { main: true, skip: FILM }), {}, `scrolled at ${size}`);
  }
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
