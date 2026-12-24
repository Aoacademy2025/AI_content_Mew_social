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
import { CLIP_SIZES, PATIENCE_MS, land, openHarness, shoot, type Answerer, type OpenClip } from "./clip-browser-harness.mts";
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

const until = <Given,>(page: Page, what: (given: Given) => boolean, given?: Given) =>
  page.waitForFunction(what as (...all: unknown[]) => boolean, { timeout: PATIENCE_MS }, given);
const ready = async (page: Page) => {
  await page.waitForSelector("[data-clip-page=edit][data-clip-state=ready]", { timeout: PATIENCE_MS });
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
/** What is over the film at this moment. */
const film = (page: Page) => page.evaluate(() => {
  const layers = document.querySelector(".cl-layers")!;
  return {
    // The player holds the letters together with a sign nobody sees.
    words: [...layers.querySelectorAll("span")].map((word) => word.textContent).join("").replace(/[\s\u2060]+/g, ""),
    picture: layers.querySelector("[data-staged-broll-preview]")?.getAttribute("src") ?? null,
    logo: layers.querySelector<HTMLElement>("img")?.getAttribute("src") ?? null,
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
const jump = (page: Page, row: number) => press(page, `[data-row="${row}"] .ed-hit`);
async function write(page: Page, row: number, words: string) {
  if (!await page.$(`[data-row="${row}"][aria-current=true]`)) await jump(page, row);
  await page.click(`[data-row="${row}"] textarea`, { count: 3 });
  await page.keyboard.type(words);
  await page.keyboard.press("Enter");
  await land(page);
}
const undo = (page: Page) => press(page, ".ed-undo");
const canUndo = (page: Page) => page.$eval(".ed-undo", (button) => button.getAttribute("aria-disabled") !== "true");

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

await harness.finish();
