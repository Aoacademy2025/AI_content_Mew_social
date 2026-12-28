/**
 * "คลิปของฉัน" of the new look in a real browser, with a server of its own: every state in four sizes, what each button
 * asks the server, the keyboard, and that the list neither jumps nor forgets while it is asked again.
 *
 * CLIP_SHOTS=<dir> says where the pictures go, CLIP_ONLY=<words> which checks run.
 */
import assert from "node:assert/strict";
import type { Page } from "puppeteer";
import { contrast, everySize, land, openHarness, PATIENCE_MS, shoot, type Answer, type OpenOptions, type Request } from "./clip-browser-harness.mts";

const PHONE = [390, 844] as const;
const harness = await openHarness({
  frame: true,
  view: `
    import ClipsPage from "./src/components/clips/clips-page";
    window.__opened = [];
    window.open = (url) => { window.__opened.push(String(url)); return null; };
    // A file that is taken does not leave the page.
    document.addEventListener("click", (event) => { if (event.target.closest?.("a[download]")) event.preventDefault(); });
    const View = () => <div data-clip-page="list" style={{ display: "contents" }}><ClipsPage /></div>;`,
});
const { check, finish } = harness;

// ── The server ─────────────────────────────────────────────────────────────

const DAY = 86_400_000;
const ago = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString();
/** Noon in Bangkok, so many days from today. */
const until = (days: number) => new Date(Math.floor((Date.now() + 7 * 3_600_000) / DAY) * DAY + days * DAY + 5 * 3_600_000).toISOString();
/** So late that "today" is never over while a check runs. */
const tonight = () => new Date((Math.floor((Date.now() + 7 * 3_600_000) / DAY) + 1) * DAY - 7 * 3_600_000 - 1).toISOString();

type Row = Record<string, unknown>;
const file = (id: string, title: string, tile: string, hours: number, days: number, more: Row = {}): Row => ({
  id, status: "COMPLETED", videoUrl: `/create/${tile}/big.mp4`, previewVideoUrl: `/create/${tile}/small.mp4`, avatarVideoUrl: null, previewStatus: "ready",
  script: `${title}\nบรรทัดที่สอง`, thumbnail: `/create/${tile}/small.jpg`, createdAt: ago(hours), expiresAt: until(days), project: { id: `p-${id}`, title }, ...more,
});
const project = (id: string, title: string, status: string, hours: number, more: Row = {}): Row => ({ id, title, status, createdAt: ago(hours), updatedAt: ago(hours), ...more });

type World = {
  videos: Row[];
  projects: Row[];
  making: Row[];
  failed: Row[];
  trialOver?: boolean;
  /** Answers of this check, before all others. */
  own?: (request: Request) => Answer | Promise<Answer> | undefined;
};
const many = (count: number): World => ({
  videos: Array.from({ length: count }, (_, at) => file(`many-${at}`, `กาแฟแก้วที่ ${at + 1} ของเดือน`, ["chaophraya", "unboxing", "rainy-chat", "ayutthaya"][at % 4], at + 1, 6 + at % 20)),
  projects: [], making: [], failed: [],
});
const mixed = (): World => ({
  videos: [
    file("a", "ล่องเรือเจ้าพระยาตอนเย็น", "chaophraya", 3, 6),
    file("b", "แกะกล่องของขวัญปีใหม่ ตอน 2", "unboxing", 50, 1),
    file("c", "คุยกันวันฝนตก", "rainy-chat", 80, 4),
  ],
  projects: [
    project("p-a", "ล่องเรือเจ้าพระยาตอนเย็น", "exported", 3), project("p-b", "แกะกล่องของขวัญปีใหม่ ตอน 2", "exported", 50), project("p-c", "คุยกันวันฝนตก", "exported", 80),
    project("p-d", "สามวิธีเก็บเงินง่ายๆ สำหรับคนเพิ่งเริ่มทำงานปีแรก ที่ใช้ได้จริงทุกเดือน", "post", 20, { activeJobId: "job-d" }),
    project("p-e", "เที่ยวอยุธยาวันเดียว", "rendering", 1, { activeJobId: "job-e", draft: { createTile: "ayutthaya" } }),
    project("p-f", "ข่าวเช้าวันนี้", "draft", 30, { activeJobId: null, draft: { createTile: "news", script: "ข่าวเช้าวันนี้" } }),
    project("p-g", "ร้านกาแฟริมคลอง", "draft", 100, { draft: { createTile: "doodle", script: "ร้านกาแฟริมคลองเปิดมาสามสิบปี\nเจ้าของยังชงเองทุกแก้ว\nมาดูกันว่าทำไมคนยังกลับมา" } }),
  ],
  making: [{ jobId: "job-e", projectId: "p-e", title: "เที่ยวอยุธยาวันเดียว", at: ago(1) }],
  failed: [{ jobId: "job-f", projectId: "p-f", title: "ข่าวเช้าวันนี้", at: ago(30) }],
});

const jobs: Record<string, Row> = {
  "job-d": { id: "job-d", createdAt: ago(20), output: { videoUrl: "/create/tips/small.mp4" }, mediaState: { status: "available", expiresAt: until(5) } },
  "job-f": { id: "job-f", createdAt: ago(30), output: null },
};
function answerOf(world: World) {
  return async (request: Request): Promise<Answer> => {
    const own = await world.own?.(request);
    if (own !== undefined) return own;
    const { method, path } = request;
    if (method === "GET") {
      if (path === "/api/videos") return { body: world.videos };
      if (path === "/api/editor-projects") return { body: { projects: world.projects } };
      if (path === "/api/videos/jobs/active") return { body: { making: world.making, ready: [], failed: world.failed, files: [] } };
      if (path === "/api/create-page") return { body: { state: world.trialOver ? "ended" : "ready" } };
      const job = jobs[path.replace("/api/videos/jobs/", "")];
      if (job) return { body: job };
    }
    if (method === "PATCH" && path.startsWith("/api/editor-projects/")) return { body: { project: { id: path.split("/").pop(), ...(request.body as Row) } } };
    if (method === "DELETE") return { body: { success: true } };
    return null;
  };
}
async function open(world: World, options: OpenOptions = {}, state = world.videos.length + world.projects.length ? "list" : "empty") {
  const clip = await harness.open("ready", { ...options, answer: answerOf(world) });
  await clip.page.waitForSelector(`[data-clips-page=${state}]`);
  await land(clip.page);
  const asked = (method: string, path: string) => clip.requests.filter((one) => one.method === method && one.path === path);
  return { ...clip, asked };
}

// ── Looking at the page ────────────────────────────────────────────────────

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
async function becomes<T>(read: () => Promise<T> | T, wanted: T) {
  const end = Date.now() + PATIENCE_MS;
  for (let last = await read(); ; last = await read()) {
    try { return assert.deepEqual(last, wanted); } catch (error) { if (Date.now() > end) throw error; }
    await wait(60);
  }
}
const names = (page: Page) => page.$$eval(".mc-it:not(.gone) .mc-nm", (all) => all.map((node) => node.getAttribute("title")));
const words = (page: Page) => page.evaluate(() => document.querySelector("[data-clips-page]")!.textContent!.replace(/[\u2060\u200b]/g, "").replace(/\s+/g, " "));
const focused = (page: Page) => page.evaluate(() => document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.textContent ?? "");
const place = (page: Page) => page.evaluate(() => location.pathname + location.search);
/** Presses with the mouse, in the middle, after bringing it into the window. */
async function press(page: Page, name: string, within = "[data-clips-page]") {
  const found = await page.evaluateHandle(([wanted, root]) => [...document.querySelectorAll<HTMLElement>(`${root} :is(button, a)`)]
    .find((node) => !node.closest("[aria-hidden=true]") && (node.getAttribute("aria-label") ?? node.innerText).replace(/\s+/g, " ").trim() === wanted) ?? null, [name, within]);
  const node = found.asElement() as import("puppeteer").ElementHandle<HTMLElement> | null;
  assert.ok(node, `"${name}" is on the page`);
  await node.evaluate((one) => one.scrollIntoView({ block: "center", behavior: "instant" }));
  await node.click();
  await land(page);
}
const menuOf = async (page: Page, clip: string) => {
  await press(page, `เพิ่มเติม ${clip}`);
  await page.waitForSelector("[role=menu]");
  return page.$$eval("[role=menuitem]", (all) => all.map((node) => node.textContent));
};
const pick = (page: Page, name: string) => press(page, name, "[role=menu]");
const FIRST = "ล่องเรือเจ้าพระยาตอนเย็น";

/** The picture is a second, larger place to press what the name says: no stop of its own, and quiet for readers. */
const LOOK = { main: true, skip: ".mc-clip[aria-hidden=true]", mayScroll: ".mc-fil" };

// ── Every state in four sizes ──────────────────────────────────────────────

check("the list with one of each kind", async () => {
  const { page, close } = await open(mixed());
  const said = await words(page);
  for (const one of ["ทั้งหมด7", "เสร็จ4", "กำลังทำ1", "ไม่สำเร็จ1", "ร่าง1", "พรุ่งนี้จะถูกลบ", "ยังไม่ได้ทำไฟล์", "ยังไม่ได้สร้าง", "โหลดเก็บไว้"]) assert.ok(said.includes(one), one);
  await everySize(page, "list", LOOK);
  assert.deepEqual((await contrast(page)).filter((one) => /^"\d+:\d\d"/.test(one)), [], "the length on the picture");
  await close();
});
check("one clip", async () => {
  const world = many(1);
  const { page, close } = await open(world);
  assert.equal(await page.$$eval(".mc-wall > *", (cards) => cards.length), 1);
  await everySize(page, "one", LOOK);
  await close();
});
check("only one that is being made", async () => {
  const world = mixed();
  const { page, close } = await open({ videos: [], projects: [world.projects[4]], making: world.making, failed: [] });
  assert.ok((await words(page)).includes("กำลังทำอยู่"));
  await everySize(page, "making", LOOK);
  await close();
});
check("no clip yet", async () => {
  const { page, close } = await open({ videos: [], projects: [], making: [], failed: [] });
  assert.ok((await words(page)).includes("คลิปแรก"));
  await everySize(page, "empty", LOOK);
  await press(page, "สร้างคลิปใหม่");
  await becomes(() => place(page), "/dashboard");
  await close();
});
check("while it loads", async () => {
  const { page, close } = await open({ ...mixed(), own: ({ path }) => path === "/api/videos" ? "never" : undefined }, {}, "loading");
  assert.ok((await words(page)).includes("กำลังโหลดคลิป"));
  await everySize(page, "loading", LOOK);
  await close();
});
check("the list does not come, then it does", async () => {
  let down = true;
  const { page, close } = await open({ ...mixed(), own: ({ path }) => path === "/api/videos" && down ? { status: 500, body: { error: "down" } } : undefined }, { netErrors: true }, "error");
  assert.equal(await page.$eval(".mc-err[role=alert] h2", (heading) => heading.textContent), "โหลดรายการคลิปไม่ได้");
  await everySize(page, "error", LOOK);
  down = false;
  await press(page, "ลองอีกครั้ง");
  await page.waitForSelector("[data-clips-page=list]");
  await close();
});
check("the trial is over", async () => {
  const { page, close } = await open({ ...mixed(), trialOver: true });
  await becomes(async () => (await words(page)).includes("ช่วงทดลองจบแล้ว"), true);
  await everySize(page, "ended", LOOK);
  await press(page, "ดูแพ็กเกจ");
  await becomes(() => place(page), "/pricing");
  await close();
});
check("many clips: search, kinds, more of them", async () => {
  const world = many(61);
  world.videos[2].expiresAt = tonight();
  const { page, asked, close } = await open(world);
  assert.equal((await names(page)).length, 24);
  assert.ok((await words(page)).includes("จะถูกลบวันนี้"));
  await everySize(page, "many", LOOK);
  // Few films at once, however long the list is.
  assert.ok(await page.$$eval(".mc-it video", (all) => all.length) < 24, "only the near ones are films");
  await press(page, "ดูเพิ่ม อีก 37 คลิป").catch(() => press(page, "ดูเพิ่มอีก 37 คลิป"));
  assert.equal((await names(page)).length, 48);
  await page.type("[type=search]", "แก้วที่ 61");
  await becomes(() => names(page), ["กาแฟแก้วที่ 61 ของเดือน"]);
  await page.type("[type=search]", "xx");
  await page.waitForSelector(".mc-none");
  await everySize(page, "nothing-found", LOOK);
  await press(page, "ดูคลิปทั้งหมด");
  assert.equal((await names(page)).length, 24, "from the start again");
  await press(page, "ดูเก่าสุดก่อน");
  assert.equal((await names(page))[0], "กาแฟแก้วที่ 61 ของเดือน");
  assert.equal(asked("GET", "/api/videos").length, 1, "nothing of that asks the server");
  await close();
});
check("the menu, the question and the field in four sizes", async () => {
  const { page, close } = await open(mixed());
  assert.deepEqual(await menuOf(page, "คุยกันวันฝนตก"), ["เปลี่ยนชื่อ", "ตั้งเวลาโพสต์", "ลบ"]);
  await shoot(page, "menu");
  await pick(page, "ลบ");
  // The page was wound to this clip: the main button is further up.
  await everySize(page, "ask", { ...LOOK, main: undefined });
  await press(page, "เก็บไว้");
  await menuOf(page, "คุยกันวันฝนตก");
  await pick(page, "เปลี่ยนชื่อ");
  await shoot(page, "rename");
  await close();
});

// ── What the buttons do ────────────────────────────────────────────────────

check("a clip opens its page; only one that was not opened yet tells the server", async () => {
  const { page, asked, requests, close } = await open(mixed());
  await press(page, FIRST);
  await becomes(() => place(page), "/clip/p-a");
  assert.equal(requests.filter(({ method }) => method !== "GET").length, 0);
  await close();
  const other = await open({ ...mixed(), videos: [], making: [], failed: [] });
  await press(other.page, "สามวิธีเก็บเงินง่ายๆ สำหรับคนเพิ่งเริ่มทำงานปีแรก ที่ใช้ได้จริงทุกเดือน");
  await becomes(() => place(other.page), "/clip/p-d");
  await becomes(() => other.asked("PATCH", "/api/editor-projects/p-d").map(({ body }) => body), [{ touchLastOpened: true }]);
  await other.close();
  void asked;
});
check("where the other kinds go", async () => {
  const { page, close } = await open(mixed());
  const hrefs = await page.$$eval(".mc-it a:not([download]):not([aria-hidden])", (all) => all.map((node) => node.getAttribute("href")));
  for (const wanted of ["/clip/p-a/edit", "/making/job-e", "/dashboard?from=p-g"]) assert.ok(hrefs.includes(wanted), `${wanted} in ${hrefs.join(" ")}`);
  await close();
});
check("a file is taken with its own name, and that is said", async () => {
  const { page, close } = await open(mixed());
  const files = await page.$$eval(".mc-it a[download]", (all) => all.map((node) => [node.getAttribute("href"), node.getAttribute("download")]));
  assert.equal(files.length, 3);
  assert.deepEqual(files[0], ["/create/chaophraya/big.mp4", `${FIRST}.mp4`]);
  await press(page, `ดาวน์โหลด ${FIRST}`);
  assert.ok((await words(page)).includes("เริ่มดาวน์โหลดแล้ว"));
  await close();
});
check("a name is changed; an empty one and Escape change nothing; a refused one comes back", async () => {
  let refuse = false;
  const FROM_SCRIPT = "สามร้านที่ต้องลอง";
  const world = mixed();
  world.projects.push(project("p-h", "New Project", "draft", 100, { draft: { createTile: "doodle", script: `${FROM_SCRIPT}\nร้านแรกอยู่ริมคลอง` } }));
  const { page, asked, close } = await open({ ...world, own: ({ method }) => method === "PATCH" && refuse ? { status: 500, body: { error: "no" } } : undefined }, { netErrors: true });
  const patches = () => asked("PATCH", "/api/editor-projects/p-c").map(({ body }) => body);
  const edit = async (name: string, key: "Enter" | "Escape", from = "คุยกันวันฝนตก") => {
    await menuOf(page, from);
    await pick(page, "เปลี่ยนชื่อ");
    await page.waitForFunction(() => document.activeElement?.matches(".mc-rename input"));
    await page.keyboard.press("Backspace");
    if (name) await page.keyboard.type(name);
    await page.keyboard.press(key);
    await page.waitForFunction(() => !document.querySelector(".mc-rename"));
  };
  await edit("", "Enter");
  await edit("อะไรก็ได้", "Escape");
  assert.deepEqual(patches(), []);
  await becomes(() => focused(page), "เพิ่มเติม คุยกันวันฝนตก");
  // A name made from the script stays made from the script when the field is only opened and left.
  await menuOf(page, FROM_SCRIPT);
  await pick(page, "เปลี่ยนชื่อ");
  await page.waitForFunction(() => document.activeElement?.matches(".mc-rename input"));
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => !document.querySelector(".mc-rename"));
  assert.equal(asked("PATCH", "/api/editor-projects/p-h").length, 0);
  refuse = true;
  await edit("ชื่อที่ไม่ผ่าน", "Enter");
  await becomes(async () => (await names(page)).includes("คุยกันวันฝนตก"), true);
  refuse = false;
  await edit("ฝนตกอีกแล้ว", "Enter");
  await becomes(async () => (await names(page)).includes("ฝนตกอีกแล้ว"), true);
  assert.deepEqual(patches(), [{ title: "ชื่อที่ไม่ผ่าน" }, { title: "ฝนตกอีกแล้ว" }]);
  await close();
});
check("deleting: a file by its video, a draft and a failed clip by their project, refused it stays", async () => {
  let refuse = true;
  const { page, requests, close } = await open({ ...mixed(), own: ({ method }) => method === "DELETE" && refuse ? { status: 500, body: { error: "no" } } : undefined }, { netErrors: true });
  const deleted = () => requests.filter(({ method }) => method === "DELETE").map(({ path }) => path);
  const drop = async (name: string) => {
    await menuOf(page, name);
    await pick(page, "ลบ");
    await becomes(() => focused(page), "เก็บไว้");
    await press(page, "ลบเลย");
  };
  await drop(FIRST);
  await becomes(() => page.$$eval(".mc-yes", (all) => all.map((node) => node.textContent)), ["ลบเลย"]);
  assert.ok((await names(page)).includes(FIRST));
  refuse = false;
  await press(page, "ลบเลย");
  await becomes(async () => (await names(page)).includes(FIRST), false);
  await becomes(async () => (await focused(page)).startsWith("เพิ่มเติม"), true);
  for (const name of ["ร้านกาแฟริมคลอง", "ข่าวเช้าวันนี้"]) {
    await drop(name);
    await becomes(async () => (await names(page)).includes(name), false);
  }
  assert.deepEqual(deleted(), ["/api/videos/a", "/api/videos/a", "/api/editor-projects/p-g", "/api/editor-projects/p-f"]);
  // The clip that is being made cannot be thrown away here.
  assert.deepEqual(await page.$$eval(".mc-it.making [data-more]", (all) => all.length), 1);
  assert.deepEqual(await menuOf(page, "เที่ยวอยุธยาวันเดียว"), ["เปลี่ยนชื่อ"]);
  await close();
});
check("a post is planned at the other service, with the file", async () => {
  const { page, close } = await open(mixed());
  await menuOf(page, FIRST);
  await pick(page, "ตั้งเวลาโพสต์");
  const opened = await page.evaluate(() => (window as unknown as { __opened: string[] }).__opened);
  assert.equal(opened.length, 1);
  assert.ok(decodeURIComponent(opened[0]).includes(FIRST), opened[0]);
  assert.equal(await focused(page), `เพิ่มเติม ${FIRST}`);
  await close();
});
check("a clip that failed: its waiting page when there is something to say", async () => {
  const { page, requests, close } = await open({ ...mixed(), own: ({ method }) => method === "POST" ? { status: 402, body: { error: "no" } } : undefined }, { netErrors: true });
  await press(page, "ลองอีกครั้ง ข่าวเช้าวันนี้");
  await page.waitForFunction(() => location.pathname !== "/clip/sample-clip");
  assert.ok(["/making/job-f", "/video-editor?projectId=p-f"].includes(await place(page)), await place(page));
  assert.ok(requests.some(({ path }) => path === "/api/videos/jobs/job-f"));
  await close();
});
check("a file without a project is played here, and the focus comes back", async () => {
  const world = many(3);
  world.videos.forEach((video) => { video.project = null; video.content = { headline: `เก่า ${video.id}` }; });
  const { page, close } = await open(world);
  await press(page, "เก่า many-1");
  await page.waitForSelector("dialog video");
  await shoot(page, "player");
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => !document.querySelector("dialog[open]"));
  await becomes(() => focused(page), "เก่า many-1");
  await close();
});
check("the menu with the keyboard", async () => {
  const { page, close } = await open(mixed());
  await page.focus(`[aria-label="เพิ่มเติม ${FIRST}"]`);
  await page.keyboard.press("Enter");
  await page.waitForSelector("[role=menu]");
  assert.equal(await focused(page), "เปลี่ยนชื่อ");
  await page.keyboard.press("ArrowUp");
  assert.equal(await focused(page), "ลบ");
  await page.keyboard.press("ArrowDown");
  assert.equal(await focused(page), "เปลี่ยนชื่อ");
  await page.keyboard.press("Escape");
  assert.equal(await page.$("[role=menu]"), null);
  assert.equal(await focused(page), `เพิ่มเติม ${FIRST}`);
  await close();
});
check("on a phone: nothing moves for a person who wants none, one film for the others", async () => {
  const playing = (page: Page) => page.$$eval(".mc-it video", (all) => all.filter((video) => !(video as HTMLVideoElement).paused).length);
  const calm = await open(many(12), { size: PHONE });
  await wait(500);
  assert.equal(await playing(calm.page), 0);
  await calm.close();
  const { page, close } = await open(many(12), { size: PHONE, moving: true });
  await becomes(() => playing(page), 1);
  await page.evaluate(() => document.querySelector(".mc-view")!.scrollTo({ top: 1200 }));
  await wait(600);
  assert.ok(await playing(page) <= 1);
  await close();
});

await finish();
