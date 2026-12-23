/**
 * The Create page in a real browser, from fixed answers: every state, every window size, the press and its two
 * dangers (one clip however often it is pressed), and nothing of it for a person on the old look.
 * Run: npm run verify:create-browser   (CREATE_SHOTS=<dir> says where the pictures of the states go, CREATE_ONLY=<words>
 * runs some of the checks, CREATE_SLOW=<times> slows the browser down)
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { build } from "esbuild";
import puppeteer, { type Page } from "puppeteer";
import {
  CREATE_EXAMPLES,
  CREATE_LAST_TILE,
  CREATE_PICTURES,
  createReceipt,
  withNumbers,
  type CreateExampleTile,
  type CreateNumbers,
  type CreatePageData,
  type CreateTileData,
} from "../src/lib/create-page";
import { aiAudioCeilingRefusal } from "../src/lib/render-plan-preflight";
import { bundleStudio, hydrationProblems, serverHtml, studioHtml } from "./studio-browser-harness.mts";

const shots = process.env.CREATE_SHOTS || path.join(tmpdir(), "create-page-shots");
mkdirSync(shots, { recursive: true });
const only = process.env.CREATE_ONLY ? new RegExp(process.env.CREATE_ONLY) : null;

const { appJs, appCss } = await bundleStudio(`
import { usePathname } from "next/navigation";
import { DashboardLayout } from "./src/components/layout/dashboard-layout";
import DashboardPage from "./src/app/(dashboard)/dashboard/page";
import ClassicDashboard from "./src/components/dashboard/classic-dashboard";
function Body() {
  return usePathname() === "/dashboard" ? <DashboardPage /> : <p id="elsewhere">another page</p>;
}
const tree = <DashboardLayout><Body /></DashboardLayout>;
window.__classicOnly = () => renderToString(<DashboardLayout><ClassicDashboard /></DashboardLayout>);`, {
  // A cost line that the rules of this branch cannot make yet can still be looked at.
  "@/lib/create-page": `export * from "./src/lib/create-page"; import * as real from "./src/lib/create-page";
export const createLine = (input) => ({ ...real.createLine(input), ...(input.data && window.__costLine) });`,
});

// ── The fixed answers ──────────────────────────────────────────────────────

const WITH_AI: CreateExampleTile[] = ["unboxing", "ayutthaya", "first-100k", "rainy-chat", "chaophraya", "coffee-comic"];
const WITHOUT_AI: CreateExampleTile[] = ["news", "doodle", "compare", "tips"];

function example(id: CreateExampleTile, more: Partial<CreateTileData> = {}): CreateTileData {
  const { name, short, script } = CREATE_EXAMPLES[id];
  return {
    id, kind: "example", name, short, script, locked: false, pictures: CREATE_PICTURES.stock, pictureCount: null, voiceSpeed: 1,
    media: {
      smallClip: `/create/${id}/small.mp4`, bigClip: `/create/${id}/big.mp4`,
      smallPicture: `/create/${id}/small.jpg`, bigPicture: `/create/${id}/big.jpg`,
    },
    ...more,
  };
}
const withAi = WITH_AI.map((id) => example(id, id === "ayutthaya" || id === "rainy-chat" ? { pictures: CREATE_PICTURES.ai } : {}));
const withoutAi = [
  ...WITHOUT_AI.map((id) => example(id)),
  ...(["ayutthaya", "rainy-chat"] as const).map((id) => example(id, { pictures: CREATE_PICTURES.ai, locked: true })),
];
const lastWords = "รีวิวร้านก๋วยเตี๋ยวเรือหน้าปากซอย";
const lastTile = (picture: string | null): CreateTileData => ({
  ...example("coffee-comic"), id: "last", kind: "last", ...CREATE_LAST_TILE, script: "", firstLine: lastWords,
  media: { smallClip: null, bigClip: null, smallPicture: picture, bigPicture: picture },
  voice: { engine: "omnivoice", id: "voice_01", label: "Hero AI Voice" },
});

const trial: CreatePageData = {
  state: "ready", plan: "PRO", tiles: withAi, selectedId: "unboxing", minutes: { limit: 15, left: 12 }, clips: null,
  maxClipMinutes: 6, credits: null, perImageCredits: 2, minuteCreditRate: 2, aiImages: { paidBy: "trial", left: 8, limit: 8 },
  voice: { engine: "gemini", id: "Aoede", label: "Aoede เสียงผู้หญิง" },
  scriptHelp: { allowed: true, left: 3, heroScript: true }, brand: null, ownClipAllowed: false, resume: null,
};
const paid: CreatePageData = {
  ...trial, minutes: { limit: 100, left: 88 }, credits: { left: 120, reserved: 0 }, aiImages: { paidBy: "credits" }, ownClipAllowed: true,
};
const free: CreatePageData = {
  ...trial, plan: "FREE", tiles: withoutAi, selectedId: "news", minutes: { limit: 5, left: 5 }, aiImages: { paidBy: "none" },
  maxClipMinutes: 1, scriptHelp: { allowed: false, left: null, heroScript: false },
};
const person = { id: "person-1", role: "USER", name: "Fixture", plan: "PRO", effectivePlan: "PRO", minuteQuota: true, minutesLimit: 15, minutesUsed: 3, newLookAvailable: true };
const inDays = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString();

// ── The server ─────────────────────────────────────────────────────────────

type Body = Record<string, unknown>;
type Answer = { status?: number; body: unknown } | "cut";
/** One browser's own server: what it answers, what it was asked, and the clips it has started. */
type World = {
  /** null = the server cannot say who is signed in. */
  me: Body | null;
  data: CreatePageData | null | ((from: string | null) => CreatePageData);
  /** Waits this long before it answers the page data. */
  dataAfter?: number;
  scriptAfter?: number;
  /** What has changed on the server since the page was read: another tab used minutes or credits. */
  numbers?: Partial<CreateNumbers>;
  /** Requests to this path get no answer, and the connection stays open. */
  silent?: string;
  draft: (request: Body) => Body;
  /** What happens to the job requests, one after the other; after that they are accepted. */
  jobs: ("accept" | "accept and cut" | "late" | "hold" | { status: number; body: Body } | ((raw: string) => Exclude<Answer, "cut">))[];
  /** The same for `prepare`. */
  prepares: ("answer" | "late" | "hold" | { status: number; body: Body })[];
  log: { method: string; path: string; body: Body | null }[];
  assets: string[];
  /** The words each project holds. */
  projects: Map<string, unknown>;
  started: Map<string, { id: string; body: string }>;
  charges: number;
  /** Requests that are still on their way to the server. */
  onTheWay: (() => void)[];
};
const worlds = new Map<string, World>();
const PATHS = ["/dashboard"];
let ssr: Record<string, string> = {};
let classicOnly = "";

function startJob(world: World, raw: string): Exclude<Answer, "cut"> {
  const key = String((JSON.parse(raw) as Body).idempotencyKey);
  const known = world.started.get(key);
  if (known && known.body !== raw) return { status: 409, body: { error: "idempotency_conflict", message: "idempotencyKey นี้ถูกใช้แล้ว" } };
  if (!known) {
    world.charges += 1;
    world.started.set(key, { id: `job-${world.charges}`, body: raw });
  }
  return { body: { jobId: world.started.get(key)!.id, status: "queued" } };
}

function dataOf(world: World, from: string | null): CreatePageData {
  const data = typeof world.data === "function" ? world.data(from) : world.data ?? trial;
  return world.numbers ? withNumbers(data, { ...data, ...world.numbers }) : data;
}

function prepareClip(world: World, request: Body): Exclude<Answer, "cut"> {
  const job = world.started.get(`create-${request.attemptId}`);
  const { minutes, credits, aiImages } = dataOf(world, null);
  const numbers = { minutes, credits, aiImages };
  if (job) return { body: { projectId: (JSON.parse(job.body) as Body).projectId, jobId: job.id, ...numbers } };
  if (request.lookupOnly) return { body: { projectId: null, jobId: null, ...numbers } };
  const projectId = String(request.projectId ?? `project-${world.projects.size + 1}`);
  world.projects.set(projectId, request.script);
  return { body: { projectId, draft: world.draft(request), notices: [], hasPersistedVisualPin: false, ...numbers } };
}

async function answer(world: World, pathname: string, url: URL, raw: string): Promise<Answer | null> {
  if (pathname === world.silent) await new Promise(() => {});
  if (pathname === "/api/user/me") return world.me ? { body: world.me } : { status: 500, body: { error: "internal" } };
  if (pathname === "/api/create-page") {
    if (world.dataAfter) await new Promise((resolve) => setTimeout(resolve, world.dataAfter));
    return world.data ? { body: dataOf(world, url.searchParams.get("from")) } : { status: 500, body: { error: "internal" } };
  }
  if (pathname === "/api/create-page/prepare") {
    const request = JSON.parse(raw) as Body;
    const plan = request.lookupOnly ? "answer" : world.prepares.shift() ?? "answer";
    if (typeof plan === "object") return plan;
    if (plan === "hold") await new Promise<void>((resolve) => world.onTheWay.push(resolve));
    if (plan !== "late") return prepareClip(world, request);
    world.onTheWay.push(() => prepareClip(world, request));
    return "cut";
  }
  if (pathname === "/api/videos/jobs") {
    const plan = world.jobs.shift() ?? "accept";
    if (plan === "late") {
      world.onTheWay.push(() => startJob(world, raw));
      return "cut";
    }
    if (plan === "hold") await new Promise<void>((resolve) => world.onTheWay.push(resolve));
    if (typeof plan === "object") return plan;
    if (typeof plan === "function") return plan(raw);
    const result = startJob(world, raw);
    return plan === "accept and cut" ? "cut" : result;
  }
  if (pathname === "/api/updates") return { body: { currentVersion: "v1", unreadCount: 0, unreadStyleDropCount: 0, attentionUpdate: null } };
  if (pathname === "/api/convert/first-clip") return { body: { show: false } };
  if (pathname === "/api/notifications") return { body: [] };
  return pathname.startsWith("/api/") ? { body: {} } : null;
}

const TYPES: Record<string, string> = { ".mp4": "video/mp4", ".jpg": "image/jpeg", ".svg": "image/svg+xml", ".mp3": "audio/mpeg", ".webp": "image/webp", ".png": "image/png" };
async function serve(req: IncomingMessage, res: ServerResponse) {
  const url = new URL(req.url ?? "/", "http://x");
  const { pathname } = url;
  const send = (type: string, body: string | Buffer, status = 200) => { res.writeHead(status, { "Content-Type": type }); res.end(body); };
  const world = worlds.get(/case=([^;]+)/.exec(req.headers.cookie ?? "")?.[1] ?? "");
  if (pathname === "/app.css") return send("text/css", appCss);
  if (pathname === "/app.js") {
    if (world?.scriptAfter) await new Promise((resolve) => setTimeout(resolve, world.scriptAfter));
    return send("text/javascript", appJs);
  }
  // One connection for each request: on a used one the browser quietly sends a request that was cut a second time.
  res.setHeader("Connection", "close");
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  const raw = Buffer.concat(chunks).toString("utf8");
  if (world && pathname.startsWith("/api/")) world.log.push({ method: req.method ?? "GET", path: pathname, body: raw ? JSON.parse(raw) as Body : null });
  const reply = world ? await answer(world, pathname, url, raw) : pathname.startsWith("/api/") ? { body: {} } : null;
  if (reply === "cut") return void res.destroy();
  if (reply) return send("application/json", JSON.stringify(reply.body), reply.status);
  const type = TYPES[path.extname(pathname)];
  if (type) {
    world?.assets.push(pathname);
    const file = path.join("public", pathname);
    if (!existsSync(file)) return send("text/plain", "", 404);
    const whole = readFileSync(file);
    // A clip can only be wound to a moment when the server gives parts of it.
    const from = /^bytes=(\d+)-/.exec(req.headers.range ?? "")?.[1];
    if (from === undefined) return send(type, whole);
    res.writeHead(206, { "Content-Type": type, "Accept-Ranges": "bytes", "Content-Range": `bytes ${from}-${whole.length - 1}/${whole.length}` });
    return void res.end(whole.subarray(Number(from)));
  }
  return send("text/html;charset=utf-8", studioHtml(ssr[pathname] ?? ""));
}
const server = createServer((req, res) => { void serve(req, res).catch(() => res.destroy()); });
await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
const address = server.address();
assert.ok(address && typeof address === "object");
const base = `http://127.0.0.1:${address.port}`;
// --disable-gpu: with a graphics card a headless Chrome on Windows draws even an empty page only ten times a second,
// and the 100 ms a press may take could then not be measured. The computer of the CI has no such card.
const browser = await puppeteer.launch({ headless: true, args: ["--no-sandbox", "--disable-setuid-sandbox", "--disable-gpu", "--autoplay-policy=no-user-gesture-required"] });

// ── Opening the page ───────────────────────────────────────────────────────

/** The clip that `prepare` made of a request: with the same pictures as its example, unless the person chose others. */
function draftOf(data: CreatePageData | null) {
  return (request: Body): Body => {
    const tile = data?.tiles.find((candidate) => candidate.id === request.tileId);
    const pictures = (request.adjust as { pictures?: string } | undefined)?.pictures;
    const ai = pictures ? pictures === "ai" : tile?.pictures.source === "kie-image";
    const count = data && tile ? createReceipt({ data, tile, script: String(request.script), adjust: {} }).targetClipCount : 0;
    return {
      mode: "script", script: request.script, voiceEngine: "gemini", geminiVoiceName: "Aoede", ttsSpeed: tile?.voiceSpeed ?? 1,
      brollSource: ai ? "kie-image" : "stock", targetClipCount: ai ? count : 0, createTile: request.tileId,
    };
  };
}

type Options = Partial<Pick<World, "me" | "data" | "dataAfter" | "scriptAfter" | "draft" | "jobs" | "prepares" | "numbers">> & {
  width?: number;
  height?: number;
  query?: string;
  /** False = the first visit of this browser: it does not know the look yet. */
  remembered?: boolean;
  still?: boolean;
  saveData?: boolean;
  costLine?: { bold: string; rest: string };
  /** The time limits of the page are this many times shorter. */
  hurry?: number;
  /** This browser refuses to keep anything. */
  noStorage?: boolean;
  /** The server refuses or drops a request on purpose: the browser writes that down as an error. */
  netErrors?: boolean;
};
let count = 0;

async function open(options: Options = {}) {
  const id = String(count += 1);
  const data = options.data === undefined ? trial : options.data;
  const world: World = {
    me: person, dataAfter: 0, jobs: [], prepares: [], ...options, data,
    draft: options.draft ?? draftOf(typeof data === "function" ? data(null) : data),
    log: [], assets: [], projects: new Map(), started: new Map(), charges: 0, onTheWay: [],
  };
  worlds.set(id, world);
  const context = await browser.createBrowserContext();
  await context.setCookie({ name: "case", value: id, domain: "127.0.0.1", path: "/" });
  const page = await context.newPage();
  const problems: string[] = [];
  page.on("pageerror", (error) => problems.push(String(error)));
  page.on("console", (message) => {
    if (message.type() !== "error" && message.type() !== "warn") return;
    if (options.netErrors && message.text().startsWith("Failed to load resource")) return;
    problems.push(message.text());
  });
  await page.setViewport({ width: options.width ?? 1440, height: options.height ?? 900 });
  // Several pages are open at once: each one thinks that it is in front.
  await (await page.createCDPSession()).send("Emulation.setFocusEmulationEnabled", { enabled: true });
  if (options.still) await page.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "reduce" }]);
  // tsx wraps named functions in a helper the page does not have.
  await page.evaluateOnNewDocument("globalThis.__name = (fn) => fn");
  if (process.env.CREATE_SLOW) await page.emulateCPUThrottling(Number(process.env.CREATE_SLOW));
  await page.evaluateOnNewDocument((remembered, saveData, costLine, hurry, noStorage) => {
    if (noStorage) {
      for (const name of ["localStorage", "sessionStorage"]) {
        Object.defineProperty(window, name, { get() { throw new DOMException("denied", "SecurityError"); } });
      }
    } else if (remembered) localStorage.setItem("studio-look-available", "1");
    const limit = AbortSignal.timeout.bind(AbortSignal);
    AbortSignal.timeout = (ms) => limit(ms / hurry);
    if (saveData) Object.defineProperty(navigator, "connection", { value: { saveData: true } });
    Object.assign(window, { __costLine: costLine, __oldPageSeen: false });
    const look = () => {
      const main = document.querySelector("main");
      const inside = main?.firstElementChild;
      if (inside && !inside.classList.contains("pk") && inside.id !== "elsewhere" && getComputedStyle(main!).visibility === "visible") {
        Object.assign(window, { __oldPageSeen: true });
      }
      requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  }, options.remembered !== false, options.saveData === true, options.costLine ?? null, options.hurry ?? 1, options.noStorage === true);
  await page.goto(`${base}/dashboard${options.query ?? ""}`, { waitUntil: "load" });
  await page.evaluate(() => document.fonts.ready);
  const close = async () => {
    assert.deepEqual(problems, [], "errors in the browser");
    assert.deepEqual(await hydrationProblems(page), [], "React had to repair the server HTML");
    worlds.delete(id);
    await context.close();
  };
  return { page, world, problems, close };
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const ready = (page: Page) => page.waitForFunction(() => {
  const state = document.querySelector(".cr-stage")?.getAttribute("data-state");
  return Boolean(state && state !== "loading");
}, { timeout: 20_000 });
/** Everything has landed: pictures of a page that still moves are all different. */
const land = (page: Page) => page.evaluate(async () => {
  await document.fonts.ready;
  for (const animation of document.getAnimations()) {
    if (animation.effect?.getComputedTiming().endTime !== Infinity) animation.finish();
  }
  await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
});
const button = (page: Page) => page.evaluate(() => document.querySelector(".cr-go .pk-go")?.textContent ?? "");
/** The line as it is seen: the words that are only for a screen reader are left out. */
const cost = (page: Page) => page.evaluate(() => {
  const line = document.querySelector("#create-cost")?.cloneNode(true) as HTMLElement | undefined;
  line?.querySelector(".sr-only")?.remove();
  return line?.textContent?.replace(/\s+/g, " ").trim() ?? "";
});
async function costIs(page: Page, line: string) {
  for (let tries = 0; tries < 200 && await cost(page) !== line; tries += 1) await wait(50);
  assert.equal(await cost(page), line);
}
const words = (page: Page) => page.evaluate(() => (document.querySelector("#create-script") as HTMLTextAreaElement).value);
const chosen = (page: Page) => page.evaluate(() => document.querySelector(".cr-pick[aria-checked=true]")?.getAttribute("data-tile"));
const press = (page: Page) => page.evaluate(() => (document.querySelector(".cr-go .pk-go") as HTMLElement).click());
const choose = (page: Page, id: string) => page.evaluate((tile) => (document.querySelector(`.cr-pick[data-tile="${tile}"]`) as HTMLElement).click(), id);
const says = (page: Page, text: string) => page.waitForFunction(
  (wanted) => document.querySelector("#create-cost")?.textContent?.replace(/\s+/g, " ").includes(wanted), { timeout: 20_000 }, text,
).catch(async (error) => { throw new Error(`"${text}" is never said, only "${await cost(page)}"`, { cause: error }); });
const pressable = (page: Page) => page.waitForFunction(() => document.querySelector(".cr-go .pk-go")?.textContent === "สร้างคลิป", { timeout: 20_000 });
async function write(page: Page, text: string) {
  await page.focus("#create-script");
  await page.keyboard.down("Control");
  await page.keyboard.press("a");
  await page.keyboard.up("Control");
  await page.keyboard.press("Backspace");
  await page.keyboard.type(text);
}
/** What this browser keeps for an account. */
const kept = (page: Page, account = "person-1") => page.evaluate((id) => JSON.parse(localStorage.getItem(`create-page:${id}`) ?? "null") as Body | null, account);
const keptAttempt = (page: Page, account = "person-1") => page.evaluate((id) => JSON.parse(sessionStorage.getItem(`create-attempt:${id}`) ?? "null") as Body | null, account);
const go = (page: Page, href: string) => page.evaluate((to) => (window as unknown as { __go: (href: string) => void }).__go(to), href);
const asked = (page: Page, title: string) => page.waitForFunction((text) => document.querySelector(".cr-ask h2")?.getAttribute("aria-label") === text, { timeout: 20_000 }, title);
const answerWith = (page: Page, text: string) => page.evaluate((wanted) => [...document.querySelectorAll<HTMLElement>(".cr-ask button")].find((node) => node.textContent === wanted)!.click(), text);
async function until(what: () => boolean) {
  const end = Date.now() + 20_000;
  while (!what()) {
    if (Date.now() > end) throw new Error(`waited too long for ${what}`);
    await wait(20);
  }
}
const posts = (world: World, where: string) => world.log.filter((entry) => entry.method === "POST" && entry.path === where && !entry.body?.lookupOnly);
/** However often it was pressed: one clip, paid once, whose project holds the words it was made of. */
function oneClip(world: World): Body {
  assert.deepEqual([world.started.size, world.charges], [1, 1], "one clip, paid once");
  const [job] = [...world.started.values()].map((entry) => JSON.parse(entry.body) as Body);
  assert.equal(world.projects.get(String(job.projectId)), job.script, "its project holds the same words");
  return job;
}
const events = (page: Page, name?: string) => page.evaluate((wanted) => ((window as unknown as { __events?: [string, Body][] }).__events ?? [])
  .filter(([event]) => !wanted || event === wanted), name ?? null);
const elsewhere = (page: Page) => page.waitForFunction(() => location.pathname !== "/dashboard" && location.pathname + location.search, { timeout: 20_000 })
  .then((handle) => handle.jsonValue(), async (error) => { throw new Error(`still here: "${await cost(page)}"`, { cause: error }); });

// ── What must hold in every state and every window ─────────────────────────

async function fits(page: Page, name: string) {
  await land(page);
  const found = await page.evaluate(() => {
    const wrong: string[] = [];
    const nav = document.querySelector(".pk-nav")!;
    const phone = getComputedStyle(nav).position === "fixed";
    const floor = phone ? nav.getBoundingClientRect().top : window.innerHeight;
    const goButton = document.querySelector(".cr-go .pk-go")!;
    const costLine = document.querySelector("#create-cost")!;
    for (const [what, node] of [["button", goButton], ["cost line", costLine]] as const) {
      const box = node.getBoundingClientRect();
      if (box.top < 0 || box.left < 0 || box.bottom > floor + 1 || box.right > window.innerWidth + 1) {
        wrong.push(`${what} is not in view (${Math.round(box.left)},${Math.round(box.top)} to ${Math.round(box.right)},${Math.round(box.bottom)}, floor ${Math.round(floor)})`);
      }
      const points = [[.5, .5], [.1, .5], [.9, .5], [.5, .15], [.5, .85]].map(([x, y]) => [box.left + box.width * x, box.top + box.height * y]);
      for (const [x, y] of points) {
        const top = document.elementFromPoint(x, y);
        if (top && !node.contains(top) && !top.contains(node)) wrong.push(`${what} is covered by .${top.getAttribute("class")}`);
      }
    }
    const view = document.querySelector(".cr-view")!;
    if (document.documentElement.scrollWidth > window.innerWidth) wrong.push("the page scrolls sideways");
    if (view.scrollWidth > view.clientWidth) wrong.push(`the stage is wider than the window by ${view.scrollWidth - view.clientWidth}`);

    const root = document.querySelector(".cr")!;
    const shown = (node: Element) => node.checkVisibility({ visibilityProperty: true }) && !node.closest("[aria-hidden=true] .cr-words");
    for (const node of root.querySelectorAll<HTMLElement>("button, a, textarea")) {
      if (shown(node) && (node.offsetHeight < 44 || node.offsetWidth < 44)) wrong.push(`${node.className || node.id} is ${node.offsetWidth} x ${node.offsetHeight}`);
    }
    const box = document.querySelector<HTMLTextAreaElement>("#create-script")!;
    const style = getComputedStyle(box);
    const lines = (box.clientHeight - parseFloat(style.paddingTop)) / parseFloat(style.lineHeight);
    if (Math.abs(lines - Math.round(lines)) > .05 || lines < 1.95) wrong.push(`the script box shows ${lines.toFixed(2)} lines`);
    const split = new Intl.Segmenter("th", { granularity: "word" });
    const texts = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let text = texts.nextNode(); text; text = texts.nextNode()) {
      const parent = text.parentElement!;
      const content = text.textContent ?? "";
      if (!content.trim() || !shown(parent) || parent.closest(".pk-tt, textarea, .sr-only")) continue;
      const size = parseFloat(getComputedStyle(parent).fontSize);
      if (size < 16) wrong.push(`"${content}" is ${size}px`);
      const range = document.createRange();
      range.selectNodeContents(text);
      const all = range.getBoundingClientRect();
      if (!parent.closest(".cr-wall") && all.width && (all.right > window.innerWidth + 1 || all.left < -1)) wrong.push(`"${content}" leaves the window`);
      for (let box = parent as HTMLElement | null; box && box !== root; box = box.parentElement) {
        // A line that is cut with an ellipsis loses words. Only the name of a brand may be too long.
        if (getComputedStyle(box).textOverflow === "ellipsis" && !box.matches(".nm")) {
          range.selectNodeContents(box);
          const room = box.getBoundingClientRect().width - range.getBoundingClientRect().width;
          if (room < -.1) wrong.push(`"${content}" is cut by ${-room}px`);
          range.selectNodeContents(text);
        }
      }
      for (const word of split.segment(content)) {
        range.setStart(text, word.index);
        range.setEnd(text, word.index + word.segment.length);
        const lines = new Set([...range.getClientRects()].filter((box) => box.width > 1).map((box) => Math.round(box.top / 6)));
        if (word.isWordLike && lines.size > 1 && !parent.closest("[data-chosen], .cr-pick, .cr-pile, .cr-step, .cr-ask")) wrong.push(`"${word.segment}" is broken in the middle`);
      }
    }
    return [...new Set(wrong)];
  });
  assert.deepEqual(found, [], name);
}

async function picture(page: Page, name: string) {
  const { width, height } = page.viewport()!;
  await page.evaluate(async () => {
    await Promise.all([...document.querySelectorAll("video")].map((video) => new Promise((resolve) => {
      video.pause();
      video.onseeked = resolve;
      setTimeout(resolve, 1_500);
      video.currentTime = 1.5;
    })));
  });
  await land(page);
  await page.screenshot({ path: path.join(shots, `${width}x${height}-${name}.png`) as `${string}.png` });
}

const SIZES = [[1440, 900], [1366, 768], [1280, 600], [1366, 411], [390, 844], [390, 664], [360, 640]] as const;

// ── The states ─────────────────────────────────────────────────────────────

const checks: [string, () => Promise<void>][] = [];
const check = (name: string, run: () => Promise<void>) => { checks.push([name, run]); };

/** A state: what the button and the cost line say, a picture on a computer and on a phone, and all seven windows. */
function state(name: string, options: Options, expected: { button: string; cost: string }, act?: (page: Page, world: World) => Promise<void>, extra?: (page: Page, world: World) => Promise<void>) {
  check(`state: ${name}`, async () => {
    const { page, world, close } = await open(options);
    if (options.dataAfter !== Infinity && name !== "loading") await ready(page);
    await act?.(page, world);
    await costIs(page, expected.cost);
    assert.equal(await button(page), expected.button);
    if (!act) await wait(1_200);
    await picture(page, name);
    for (const [width, height] of SIZES) {
      await page.setViewport({ width, height });
      await fits(page, `${name} at ${width}x${height}`);
      // Only in a row that scrolls out of the window may a name wait.
      const waiting = await page.$$eval(".cr-wall:not([aria-hidden])", (walls) => walls.filter((wall) => getComputedStyle(wall).overflowX === "visible")
        .flatMap((wall) => [...wall.querySelectorAll(".n")].filter((node) => getComputedStyle(node).visibility === "hidden").map((node) => node.textContent)));
      assert.deepEqual(waiting, [], `${name} at ${width}x${height}: names that are not shown`);
      if (width === 390 && height === 844 && name === "ready") assert.equal(await page.$eval(".cr-wall", (wall) => getComputedStyle(wall).overflowX), "visible", "a tall phone shows all clips at once");
      if (width === 390 && height === 844) await picture(page, name);
      else if (width !== 1440 && process.env.CREATE_SHOTS) await picture(page, name);
    }
    await extra?.(page, world);
    await close();
  });
}

const twelve = { button: "สร้างคลิป", cost: "ใช้ประมาณ 1 นาที จากที่เหลือ 12 นาที" };
state("ready", {}, twelve);
state("trial-ai", { data: { ...trial, selectedId: "ayutthaya" } }, { button: "สร้างคลิป", cost: "ใช้ประมาณ 1 นาที และภาพ AI 3 ภาพ เหลือ 12 นาที ภาพ AI 8 ภาพ" });
state("credits", { data: { ...paid, selectedId: "ayutthaya" } }, { button: "สร้างคลิป", cost: "ใช้ประมาณ 1 นาที และ 6 เครดิต เหลือ 88 นาที 120 เครดิต" });
// The longest line there is. The rules that make it are not in this branch yet, so the words are fixed.
state("longest-line", { data: { ...paid, selectedId: "ayutthaya" }, costLine: { bold: "ใช้ประมาณ 2 นาที ภาพ AI 7 ภาพ และ 2 เครดิต", rest: "เหลือ 1 นาที ภาพ AI 8 ภาพ 12 เครดิต" } },
  { button: "สร้างคลิป", cost: "ใช้ประมาณ 2 นาที ภาพ AI 7 ภาพ และ 2 เครดิต เหลือ 1 นาที ภาพ AI 8 ภาพ 12 เครดิต" });
state("empty", {}, { button: "สร้างคลิป", cost: "ยังไม่มีสคริปต์ เหลือ 12 นาที" }, async (page) => {
  await write(page, "");
  await page.evaluate(() => (document.activeElement as HTMLElement).blur());
});
state("pressed-empty", {}, { button: "สร้างคลิป", cost: "ใส่สคริปต์ก่อนนะ แล้วกดสร้างคลิปได้เลย" }, async (page) => {
  await write(page, "");
  await press(page);
  assert.equal(await page.evaluate(() => document.activeElement?.id), "create-script", "the cursor is in the box");
});
state("loading", { dataAfter: 30_000 }, { button: "สร้างคลิป", cost: "กำลังเปิดคลิปตัวอย่าง รอสักครู่" });
state("quota", { data: { ...trial, state: "quota", minutes: { limit: 15, left: 0 } } }, { button: "ดูแพ็กเกจ", cost: "ใช้ครบ 15 นาทีแล้ว สคริปต์นี้ยังอยู่ครบ" });
state("ended", { data: { ...trial, plan: "FREE", state: "ended", minutes: { limit: 5, left: 5 }, maxClipMinutes: 1, aiImages: { paidBy: "none" } } },
  { button: "สร้างคลิป", cost: "ครบ 7 วันแล้ว ตอนนี้เป็นแผน Free ยังสร้างได้ 5 นาที ใน 30 วัน คลิปละไม่เกิน 1 นาที" });
state("free", { data: free }, { button: "สร้างคลิป", cost: "ใช้ประมาณ 1 นาที จากที่เหลือ 5 นาที" });
state("locked", { data: free }, { button: "ดูแพ็กเกจ", cost: "แนวนี้ใช้ภาพ AI ใช้ได้ในแผน Pro" }, async (page) => { await choose(page, "ayutthaya"); await wait(900); });
for (const id of ["doodle", "compare", "tips"] as const) {
  state(`free-${id}`, { data: { ...free, selectedId: id } }, { button: "สร้างคลิป", cost: "ใช้ประมาณ 1 นาที จากที่เหลือ 5 นาที" });
}
for (const id of WITH_AI.slice(2)) state(`tile-${id}`, { data: { ...trial, selectedId: id, aiImages: { paidBy: "none" } } }, twelve);
state("too-long", { data: free }, { button: "สร้างคลิป", cost: "คลิปนี้ยาวประมาณ 2 นาที แผนนี้ทำได้คลิปละไม่เกิน 1 นาที" }, async (page) => {
  await page.evaluate(() => {
    const box = document.querySelector("#create-script") as HTMLTextAreaElement;
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(box, "เรื่องนี้ยาวกว่าที่คิดไว้มาก และยังมีอีกหลายอย่างที่ต้องเล่าให้ครบ\n".repeat(20));
    box.dispatchEvent(new Event("input", { bubbles: true }));
  });
}, async (page) => {
  assert.equal(await page.evaluate(() => (document.querySelector(".cr-go .pk-go") as HTMLButtonElement).disabled), true, "it cannot be pressed");
});
state("load-failed", { data: null, netErrors: true }, { button: "ลองอีกครั้ง", cost: "โหลดหน้านี้ไม่สำเร็จ สคริปต์ที่พิมพ์ไว้ยังอยู่" });
const refused = (name: string, status: number, body: Body, line: string) => state(name, { jobs: [{ status, body }], netErrors: true },
  { button: "สร้างคลิป", cost: line }, async (page) => { await press(page); await says(page, line.split(" ")[0]); }, async (page) => {
    assert.equal(await words(page), CREATE_EXAMPLES.unboxing.script, "nothing on the page is lost");
    assert.deepEqual((await events(page, "editor_create_refused")).map(([, properties]) => properties), [{ reason: body.error }]);
  });
refused("failed", 500, { error: "internal" }, "ยังเริ่มไม่ได้ กดอีกครั้งได้เลย ไม่คิดซ้ำ");
refused("too-many-jobs", 429, { error: "too_many_jobs", message: "มีงานค้างอยู่หลายชิ้นแล้ว" }, "ทำพร้อมกันได้ 3 คลิป รอให้เสร็จสักคลิปก่อน");
refused("maintenance", 503, { error: "render_maintenance", message: "ระบบกำลังอัปเดต" }, "กำลังอัปเดตระบบ อีกไม่กี่นาทีลองใหม่ได้เลย");
/** The longest words the server has for this page, as the job route sends them. */
const noAudioLeft = (message?: string): Body => {
  const refusal = aiAudioCeilingRefusal({ allowed: false, remaining: 0, message }, "FREE")!;
  return { error: refusal.code, message: `${refusal.message} — ${refusal.userAction}` };
};
const mostWords = "คลอง ถนน ตลาด ทะเล สนาม รถราง ตะวันออก ตะวันตก ทางหลวง สะพาน ลานจอดรถ ตลาด";
assert.equal(mostWords.replace(/\p{M}/gu, "").length, 72);
for (const [name, body, line] of [
  ["long-words", noAudioLeft(), "ใช้เสียง AI (สร้างเสียง/ถอดเสียง) ครบเพดานรอบนี้แล้ว"],
  ["longer-words", noAudioLeft("ใช้เสียง AI (สร้างเสียง/ถอดเสียง) ครบเพดานรอบนี้แล้ว (Free: 15 นาที/30 วัน) — เรนเดอร์วิดีโอที่ทำไว้ หรือรอรอบถัดไป"),
    "ใช้เสียง AI (สร้างเสียง/ถอดเสียง) ครบเพดานรอบนี้แล้ว (Free: 15 นาที/30 วัน)"],
  // As many letters as may be shown, hardly a mark among them.
  ["most-words", { error: "plan_feature_required", message: `${mostWords} — ${mostWords}` }, mostWords],
] as const) {
  assert.ok(String(body.message).length >= 145);
  state(name, { jobs: [{ status: 429, body }], netErrors: true }, { button: "สร้างคลิป", cost: line }, async (page) => {
    await press(page);
    await says(page, line.slice(0, 12));
  }, async (page) => {
    assert.deepEqual(await page.evaluate(() => {
      const line = document.querySelector("#create-cost")!;
      return [line.querySelector(".sr-only")?.textContent, [...line.children].filter((node) => !node.matches(".sr-only")).every((node) => node.ariaHidden === "true")];
    }), [body.message, true], "a screen reader gets all of it, once");
  });
}
state("last-clip", { data: { ...trial, tiles: [lastTile("/create/coffee-comic/big.jpg"), ...withAi] } }, twelve, async (page) => {
  assert.equal(await page.evaluate(() => document.querySelectorAll(".cr-pick").length), 6, "six beside each other on a computer");
  await wait(1_200);
});
state("last-clip-words", { data: { ...trial, tiles: [lastTile("/create/gone.jpg"), ...withAi], selectedId: "last" }, netErrors: true },
  { button: "สร้างคลิป", cost: "ยังไม่มีสคริปต์ เหลือ 12 นาที" }, async (page) => {
    await page.waitForFunction((text) => document.querySelector(".cr-sheet[data-place='0'] .cr-words")?.textContent === text, {}, lastWords);
    assert.equal(await page.evaluate(() => document.querySelector(".cr-hear")), null, "a voice without a sample has no listen button");
  });
state("brand", { data: { ...trial, brand: { name: "บ้านขนมคุณยายสมปองเบเกอรี่", logoUrl: "/logo.svg" } } }, twelve);
state("pressed", { jobs: ["hold"] }, { button: "กำลังสร้าง", cost: "เริ่มทำคลิปให้แล้ว กำลังเปิดหน้าถัดไป" }, async (page, world) => {
  await press(page);
  await until(() => world.onTheWay.length > 0);
}, async (page, world) => {
  await press(page);
  world.onTheWay.pop()!();
  assert.equal(await elsewhere(page), "/video-editor?projectId=project-1");
  assert.equal(posts(world, "/api/videos/jobs").length, 1, "a second press while it is busy does nothing");
});
state("grant-ends", { me: { ...person, expiringGrant: { plan: "PRO", daysLeft: 3, expiresAt: inDays(3) } } }, twelve, async (page) => {
  await page.waitForSelector(".cr-grant");
});
state("payment-failed", { me: { ...person, subStatus: "past_due", stripeStatus: "past_due", hasStripeSubscription: true } }, twelve, async (page) => {
  await page.waitForSelector('[data-testid="past-due-banner"]');
});

/** The one question before credits are spent. */
function question(name: string, data: CreatePageData, title: string, lines: string[], buttons: string[]) {
  check(`question: ${name}`, async () => {
    const { page, world, close } = await open({ data });
    await ready(page);
    await page.click(".cr-go .pk-go");
    await page.waitForSelector(".cr-ask[open]");
    for (const [width, height] of SIZES) {
      await page.setViewport({ width, height });
      await land(page);
      const found = await page.evaluate(() => {
        const box = document.querySelector(".cr-ask")!.getBoundingClientRect();
        return {
          title: document.querySelector(".cr-ask h2")!.getAttribute("aria-label"),
          lines: [...document.querySelectorAll(".cr-ask li")].map((node) => node.textContent),
          buttons: [...document.querySelectorAll<HTMLElement>(".cr-ask button")].map((node) => node.textContent),
          small: [...document.querySelectorAll<HTMLElement>(".cr-ask button")].some((node) => node.offsetHeight < 44),
          inside: box.top >= -1 && box.bottom <= innerHeight + 1 && box.left >= -1 && box.right <= innerWidth + 1,
          titleInside: document.querySelector(".cr-ask h2")!.getBoundingClientRect().right <= innerWidth,
        };
      });
      assert.deepEqual(found, { title, lines, buttons, small: false, inside: true, titleInside: true }, `${width}x${height}`);
      if (height === 900 || height === 844 || process.env.CREATE_SHOTS) await page.screenshot({ path: path.join(shots, `${width}x${height}-question-${name}.png`) as `${string}.png` });
    }
    assert.equal(world.log.filter((entry) => entry.method === "POST").length, 0, "nothing is sent before the answer");
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => !document.querySelector(".cr-ask"));
    assert.equal(await button(page), "สร้างคลิป");
    assert.equal(await page.evaluate(() => document.activeElement?.className), "pk-go", "the focus is back on the button");
    await close();
  });
}
question("ai-pictures", { ...paid, selectedId: "ayutthaya" }, "คลิปนี้ใช้ 6 เครดิต",
  ["ภาพ AI ประมาณ 3 ภาพ ใช้ 6 เครดิต", "ทำเสร็จแล้วจะเหลือ 114 เครดิต"], ["สร้างเลย", "ใช้ภาพสต็อกแทน ไม่ใช้เครดิต", "กลับไปแก้"]);
question("minutes", { ...paid, minutes: { limit: 100, left: 0 } }, "คลิปนี้ใช้ 2 เครดิต",
  ["นาทีเกินแพ็กเกจ 1 นาที ใช้ 2 เครดิต", "ทำเสร็จแล้วจะเหลือ 118 เครดิต"], ["สร้างเลย", "กลับไปแก้"]);
question("not-enough", { ...paid, selectedId: "ayutthaya", credits: { left: 3, reserved: 0 } }, "เครดิตไม่พอสำหรับภาพ AI",
  ["ต้องใช้ 6 เหลือ 3"], ["ใช้ภาพสต็อกแทน", "ดูแพ็กเกจ", "กลับไปแก้"]);
question("not-enough-minutes", { ...paid, minutes: { limit: 100, left: 0 }, credits: { left: 1, reserved: 0 } }, "เครดิตไม่พอ",
  ["ต้องใช้ 2 เหลือ 1"], ["ดูแพ็กเกจ", "กลับไปแก้"]);

// ── The press ──────────────────────────────────────────────────────────────

/** Two clicks as fast as they can come, and how long until the button has its new words in the next picture of the screen. */
const doubleClick = (page: Page) => page.evaluate(() => new Promise<number>((resolve) => {
  const node = document.querySelector(".cr-go .pk-go") as HTMLElement;
  const start = performance.now();
  new MutationObserver(() => { if (node.textContent === "กำลังสร้าง") requestAnimationFrame(() => resolve(performance.now() - start)); })
    .observe(node, { subtree: true, childList: true, characterData: true });
  node.click();
  node.click();
}));

const PRESS = "a press: at once, one clip, only what was shown, and nothing before it";
check(PRESS, async () => {
  const { page, world, close } = await open();
  await ready(page);
  await wait(600);
  assert.equal(world.log.filter((entry) => entry.method !== "GET").length, 0, "nothing is written before a press");
  assert.equal(world.log.filter((entry) => entry.path === "/api/create-page").length, 1, "the page is mounted once");
  const times = [await doubleClick(page)];
  assert.equal(await elsewhere(page), "/video-editor?projectId=project-1");
  const [prepared] = posts(world, "/api/create-page/prepare");
  const { attemptId, ...request } = prepared.body!;
  assert.deepEqual(request, { target: "job", tileId: "unboxing", script: CREATE_EXAMPLES.unboxing.script, scriptFromAi: false, adjust: {}, telemetrySession: "session-1" });
  const [job] = posts(world, "/api/videos/jobs");
  assert.equal(job.body!.idempotencyKey, `create-${attemptId}`);
  assert.equal(job.body!.confirmedMeteredMinutes, 1);
  assert.equal(job.body!.projectId, "project-1");
  assert.equal(world.charges, 1);
  assert.deepEqual(await events(page), [
    ["create_page_viewed", { state: "ready", tiles: "with_ai_images", lastClip: false }],
    ["editor_create_pressed", { tile: "unboxing", aiImages: false, asksCredits: false }],
  ]);
  await close();
  // A computer that was busy for a moment may try again on a new page; a page that is slow is slow each time.
  while (times[times.length - 1] >= 100 && times.length < 3) {
    const again = await open();
    await ready(again.page);
    await wait(600);
    times.push(await doubleClick(again.page));
    await again.close();
  }
  assert.ok(times[times.length - 1] < 100, `the button changed after ${times.map(Math.round).join(", ")} ms`);
});

check("one clip: the net is cut after the job was accepted, then pressed again", async () => {
  const { page, world, close } = await open({ jobs: ["accept and cut"], netErrors: true });
  await ready(page);
  await press(page);
  await says(page, "ยังเริ่มไม่ได้");
  assert.equal(world.charges, 1, "the server did accept it");
  await press(page);
  assert.equal(await elsewhere(page), "/video-editor?projectId=project-1");
  assert.equal(posts(world, "/api/create-page/prepare").length, 1, "the same request goes out again as it was");
  oneClip(world);
  await close();
});

/** Request 1 is still on its way when the person has changed the clip and presses again. */
for (const [when, first] of [["before", true], ["after", false]] as const) {
  check(`one clip: request 1 arrives ${when} request 2, which has other words and another example`, async () => {
    const { page, world, close } = await open({ jobs: ["late"], netErrors: true });
    await ready(page);
    await press(page);
    await says(page, "ยังเริ่มไม่ได้");
    await choose(page, "first-100k");
    await write(page, "คำใหม่ทั้งหมด");
    if (first) world.onTheWay.pop()!();
    await press(page);
    const place = await elsewhere(page);
    if (!first) world.onTheWay.pop()!();
    const prepared = posts(world, "/api/create-page/prepare").map((entry) => entry.body!);
    assert.deepEqual(prepared.map((body) => "projectId" in body), [false, false], "request 2 gets its own project");
    assert.equal(prepared[0].attemptId, prepared[1].attemptId);
    const job = oneClip(world);
    assert.equal(place, `/video-editor?projectId=${job.projectId}`, "the clip that opens is the clip that was started");
    assert.equal(job.script, first ? CREATE_EXAMPLES.unboxing.script : "คำใหม่ทั้งหมด");
    await close();
  });
}

const receiptChanged = { status: 409, body: { error: "render_receipt_changed", message: "ประมาณการคลิปเปลี่ยนแล้ว กรุณาตรวจและยืนยันอีกครั้ง" } };
for (const [when, first] of [["before", true], ["after", false]] as const) {
  check(`one clip: request 1 has no answer, request 2 is refused, request 1 arrives ${when} request 3`, async () => {
    const { page, world, close } = await open({ jobs: ["late", receiptChanged], netErrors: true });
    await ready(page);
    await press(page);
    await says(page, "ยังเริ่มไม่ได้");
    await write(page, "คำที่สอง");
    await press(page);
    await until(() => posts(world, "/api/videos/jobs").length === 2);
    await pressable(page);
    if (first) world.onTheWay.pop()!();
    await press(page);
    const place = await elsewhere(page);
    if (!first) world.onTheWay.pop()!();
    const keys = new Set(posts(world, "/api/videos/jobs").map((entry) => entry.body!.idempotencyKey));
    assert.equal(keys.size, 1, "one key until every request has had an answer");
    assert.equal(place, `/video-editor?projectId=${oneClip(world).projectId}`);
    await close();
  });
}

check("one clip: reloaded while the answer was missing", async () => {
  const { page, world, close } = await open({ jobs: ["accept and cut"], netErrors: true });
  await ready(page);
  await press(page);
  await says(page, "ยังเริ่มไม่ได้");
  await page.reload();
  assert.equal(await elsewhere(page), "/video-editor?projectId=project-1", "the clip that did start opens by itself");
  oneClip(world);
  await close();
});

check("one clip: a prepare that names a project has no answer, and arrives after the next one", async () => {
  const { page, world, close } = await open({
    jobs: [{ status: 403, body: { error: "quota_exceeded", message: "นาทีไม่พอ" } }], prepares: ["answer", "late"], netErrors: true,
  });
  await ready(page);
  await press(page);
  await says(page, "นาทีไม่พอ");
  await write(page, "คำที่สอง");
  await press(page);
  await says(page, "ยังเริ่มไม่ได้");
  await write(page, "คำที่สาม");
  await press(page);
  const place = await elsewhere(page);
  world.onTheWay.pop()!();
  const named = posts(world, "/api/create-page/prepare").map((entry) => entry.body!.projectId);
  assert.deepEqual(named, [undefined, "project-1", undefined]);
  const job = oneClip(world);
  assert.equal(job.script, "คำที่สาม");
  assert.equal(place, `/video-editor?projectId=${job.projectId}`);
  await close();
});

check("a definite no: a new key, the same project", async () => {
  const { page, world, close } = await open({ jobs: [{ status: 403, body: { error: "quota_exceeded", message: "นาทีไม่พอ" } }], netErrors: true });
  await ready(page);
  await press(page);
  await says(page, "นาทีไม่พอ");
  await write(page, "คำใหม่");
  await press(page);
  await elsewhere(page);
  const prepared = posts(world, "/api/create-page/prepare").map((entry) => entry.body!);
  assert.notEqual(prepared[0].attemptId, prepared[1].attemptId);
  assert.equal(prepared[1].projectId, "project-1");
  assert.equal(world.charges, 1);
  await close();
});

check("the server counts other minutes: load, count again, one more press; twice in a row is a clip that does not start", async () => {
  const { page, world, close } = await open({ jobs: [receiptChanged, receiptChanged], netErrors: true });
  await ready(page);
  await press(page);
  await until(() => posts(world, "/api/videos/jobs").length === 1);
  await pressable(page);
  assert.equal(await cost(page), twelve.cost, "the count is back, no words about a failure");
  assert.equal(world.log.filter((entry) => entry.path === "/api/create-page").length, 2, "the page data is loaded again");
  await press(page);
  await says(page, "ยังเริ่มไม่ได้");
  await press(page);
  await elsewhere(page);
  assert.equal(world.charges, 1);
  await close();
});

check("credits: agreed once, and asked again when the clip costs more than was shown", async () => {
  const more = draftOf(paid);
  const { page, world, close } = await open({ data: { ...paid, selectedId: "ayutthaya" }, draft: (request) => ({ ...more(request), targetClipCount: 5 }) });
  await ready(page);
  await press(page);
  await page.waitForSelector(".cr-ask[open]");
  await page.evaluate(() => (document.querySelector(".cr-ask .pk-go") as HTMLElement).click());
  await page.waitForFunction(() => document.querySelector(".cr-ask h2")?.getAttribute("aria-label") === "คลิปนี้ใช้ 10 เครดิต");
  assert.equal(posts(world, "/api/videos/jobs").length, 0, "nothing was started for more than was agreed");
  await page.evaluate(() => (document.querySelector(".cr-ask .pk-go") as HTMLElement).click());
  await elsewhere(page);
  assert.equal(world.charges, 1);
  await close();
});

check("credits: stock pictures instead", async () => {
  const { page, world, close } = await open({ data: { ...paid, selectedId: "ayutthaya" } });
  await ready(page);
  await press(page);
  await page.waitForSelector(".cr-ask[open]");
  await page.evaluate(() => [...document.querySelectorAll<HTMLElement>(".cr-ask button")][1].click());
  await elsewhere(page);
  assert.deepEqual(posts(world, "/api/create-page/prepare")[0].body!.adjust, { pictures: "stock" });
  await close();
});

check("credits: another tab has used the last minute, so the press asks first and the page shows the numbers of now", async () => {
  const { page, world, close } = await open({ data: { ...paid, minutes: { limit: 100, left: 1 }, credits: { left: 50, reserved: 0 } } });
  await ready(page);
  await costIs(page, "ใช้ประมาณ 1 นาที จากที่เหลือ 1 นาที");
  world.numbers = { minutes: { limit: 100, left: 0 } };
  await press(page);
  await asked(page, "คลิปนี้ใช้ 2 เครดิต");
  assert.equal(posts(world, "/api/videos/jobs").length, 0, "nothing was started for credits that were not agreed to");
  await answerWith(page, "กลับไปแก้");
  await costIs(page, "ใช้ประมาณ 1 นาที และ 2 เครดิต เหลือ 0 นาที 50 เครดิต");
  await press(page);
  await asked(page, "คลิปนี้ใช้ 2 เครดิต");
  await answerWith(page, "สร้างเลย");
  await elsewhere(page);
  oneClip(world);
  await close();
});

const tooManyJobs = { status: 429, body: { error: "too_many_jobs", message: "มีงานค้างอยู่หลายชิ้นแล้ว" } };
check("credits: the same request once more is counted again; agreed credits are not asked twice, more than agreed is", async () => {
  const { page, world, close } = await open({
    data: { ...paid, selectedId: "ayutthaya", minutes: { limit: 100, left: 1 } }, jobs: [tooManyJobs, tooManyJobs], netErrors: true,
  });
  await ready(page);
  await press(page);
  await asked(page, "คลิปนี้ใช้ 6 เครดิต");
  await answerWith(page, "สร้างเลย");
  await says(page, "ทำพร้อมกันได้ 3 คลิป");
  await press(page);
  await until(() => posts(world, "/api/videos/jobs").length === 2);
  await says(page, "ทำพร้อมกันได้ 3 คลิป");
  assert.equal(await page.$(".cr-ask"), null, "it was agreed to already");
  world.numbers = { minutes: { limit: 100, left: 0 } };
  await press(page);
  await asked(page, "คลิปนี้ใช้ 8 เครดิต");
  assert.equal(posts(world, "/api/videos/jobs").length, 2);
  await answerWith(page, "สร้างเลย");
  await elsewhere(page);
  const bodies = posts(world, "/api/videos/jobs").map((entry) => JSON.stringify(entry.body));
  assert.deepEqual([bodies.length, new Set(bodies).size], [3, 1], "the same request with the same key");
  assert.equal(posts(world, "/api/create-page/prepare").length, 1);
  oneClip(world);
  await close();
});

check("credits: stock pictures from the question are for that clip only", async () => {
  const { page, world, close } = await open({
    data: { ...paid, selectedId: "ayutthaya" }, jobs: [{ status: 403, body: { error: "plan_feature_required", message: "ใช้ไม่ได้ในแผนนี้" } }], netErrors: true,
  });
  await ready(page);
  await press(page);
  await asked(page, "คลิปนี้ใช้ 6 เครดิต");
  await answerWith(page, "ใช้ภาพสต็อกแทน ไม่ใช้เครดิต");
  await says(page, "ใช้ไม่ได้ในแผนนี้");
  await page.reload();
  await ready(page);
  await costIs(page, "ใช้ประมาณ 1 นาที จากที่เหลือ 88 นาที");
  await choose(page, "rainy-chat");
  await says(page, "เครดิต");
  await press(page);
  await page.waitForSelector(".cr-ask[open]");
  await answerWith(page, "สร้างเลย");
  await elsewhere(page);
  assert.deepEqual(posts(world, "/api/create-page/prepare").map((entry) => entry.body!.adjust), [{ pictures: "stock" }, {}]);
  await close();
});

// ── What a clip that has started takes with it ─────────────────────────────

for (const [how, again] of [["pressed again", true], ["loaded again", false]] as const) {
  check(`the next script stays when an earlier clip opens: ${how}`, async () => {
    const { page, world, close } = await open({ jobs: ["accept and cut"], netErrors: true });
    await ready(page);
    await press(page);
    await says(page, "ยังเริ่มไม่ได้");
    await write(page, "เรื่องถัดไป");
    await (again ? press(page) : page.reload());
    assert.equal(await elsewhere(page), "/video-editor?projectId=project-1", "the clip that did start");
    oneClip(world);
    assert.equal((await kept(page))?.script, "เรื่องถัดไป");
    await page.goto(`${base}/dashboard`);
    await ready(page);
    assert.equal(await words(page), "เรื่องถัดไป");
    await press(page);
    assert.notEqual(await elsewhere(page), "/video-editor?projectId=project-1", "and is a clip of its own");
    assert.equal(world.charges, 2);
    assert.equal(await kept(page), null, "a clip that started takes its own words with it");
    await close();
  });
}

check("the next script stays when the page was left during the press and the answer comes later", async () => {
  const { page, world, close } = await open({ jobs: ["hold"] });
  await ready(page);
  await press(page);
  await until(() => world.onTheWay.length === 1);
  await go(page, "/updates");
  await page.waitForSelector("#elsewhere");
  await go(page, "/dashboard");
  await ready(page);
  await write(page, "เรื่องถัดไป");
  world.onTheWay.pop()!();
  await page.waitForFunction(() => !sessionStorage.getItem("create-attempt:person-1"));
  assert.deepEqual([await words(page), (await kept(page))?.script], ["เรื่องถัดไป", "เรื่องถัดไป"]);
  await press(page);
  assert.equal(await elsewhere(page), "/video-editor?projectId=project-1", "one key, so the clip that did start opens");
  oneClip(world);
  assert.equal((await kept(page))?.script, "เรื่องถัดไป");
  await close();
});

check("a page that was left does not forget the unanswered request of the page after it", async () => {
  const { page, world, close } = await open({ prepares: ["hold"], jobs: ["accept and cut"], netErrors: true });
  await ready(page);
  await press(page);
  await until(() => world.onTheWay.length === 1);
  await go(page, "/updates");
  await page.waitForSelector("#elsewhere");
  await go(page, "/dashboard");
  await ready(page);
  await write(page, "เรื่องถัดไป");
  await press(page);
  await says(page, "ยังเริ่มไม่ได้");
  const second = await keptAttempt(page);
  world.onTheWay.pop()!();
  await until(() => world.charges === 2);
  await wait(300);
  assert.deepEqual(await keptAttempt(page), second);
  await page.reload();
  assert.equal(await elsewhere(page), "/video-editor?projectId=project-1");
  assert.equal(world.projects.get("project-1"), "เรื่องถัดไป");
  await close();
});

check("reloaded after two requests without an answer: the clip that did start opens, not the first one", async () => {
  const { page, world, close } = await open({ jobs: ["late", "accept and cut"], netErrors: true });
  await ready(page);
  await press(page);
  await says(page, "ยังเริ่มไม่ได้");
  await write(page, "คำที่สอง");
  await press(page);
  await until(() => world.charges === 1);
  await says(page, "ยังเริ่มไม่ได้");
  await page.reload();
  assert.equal(await elsewhere(page), "/video-editor?projectId=project-2");
  assert.equal(oneClip(world).script, "คำที่สอง");
  await close();
});

// ── What the server can say to a press ─────────────────────────────────────

for (const status of [429, 500]) {
  check(`${status} may have started a clip: the key stays, also for other words`, async () => {
    const { page, world, close } = await open({ jobs: [{ status, body: { error: "too_many_jobs" } }], netErrors: true });
    await ready(page);
    await press(page);
    await says(page, "ทำพร้อมกันได้ 3 คลิป");
    await write(page, "คำใหม่");
    await press(page);
    await elsewhere(page);
    const keys = posts(world, "/api/videos/jobs").map((entry) => entry.body!.idempotencyKey);
    assert.deepEqual([keys.length, new Set(keys).size], [2, 1]);
    await close();
  });
}

check("a prepare that breaks may still write: its project is not named again", async () => {
  const { page, world, close } = await open({
    jobs: [{ status: 403, body: { error: "quota_exceeded", message: "นาทีไม่พอ" } }], prepares: ["answer", { status: 500, body: { error: "internal" } }], netErrors: true,
  });
  await ready(page);
  await press(page);
  await says(page, "นาทีไม่พอ");
  await press(page);
  await says(page, "ยังเริ่มไม่ได้");
  await press(page);
  await elsewhere(page);
  assert.deepEqual(posts(world, "/api/create-page/prepare").map((entry) => entry.body!.projectId), [undefined, "project-1", undefined]);
  await close();
});

check("the key is taken: the clip that has it opens, and the next words stay", async () => {
  const { page, world, close } = await open({ jobs: ["late"], netErrors: true });
  world.jobs.push((raw) => {
    world.onTheWay.pop()!();
    return startJob(world, raw);
  });
  await ready(page);
  await press(page);
  await says(page, "ยังเริ่มไม่ได้");
  await write(page, "คำใหม่");
  await press(page);
  assert.equal(await elsewhere(page), "/video-editor?projectId=project-1");
  assert.equal(oneClip(world).script, CREATE_EXAMPLES.unboxing.script);
  assert.equal((await kept(page))?.script, "คำใหม่");
  await close();
});

check("a request without an answer belongs to its account", async () => {
  const { page, world, close } = await open({ jobs: ["accept and cut"], netErrors: true });
  await ready(page);
  await press(page);
  await says(page, "ยังเริ่มไม่ได้");
  world.me = { ...person, id: "person-2" };
  await page.reload();
  await ready(page);
  await wait(300);
  assert.equal(await page.evaluate(() => location.pathname), "/dashboard", "the clip of person 1 does not open");
  await press(page);
  await elsewhere(page);
  assert.equal(new Set(posts(world, "/api/videos/jobs").map((entry) => entry.body!.idempotencyKey)).size, 2);
  await close();
});

check("someone else has signed in: nothing is sent, and the page is theirs", async () => {
  const { page, world, close } = await open();
  await ready(page);
  await write(page, "คำของคนแรก");
  world.me = { ...person, id: "person-2" };
  await page.evaluate(() => { (window as unknown as { __first: boolean }).__first = true; });
  await press(page);
  await page.waitForFunction(() => !(window as unknown as { __first?: boolean }).__first, { timeout: 20_000 });
  await ready(page);
  assert.equal(world.log.filter((entry) => entry.method === "POST").length, 0);
  assert.equal(await words(page), CREATE_EXAMPLES.unboxing.script);
  assert.equal((await kept(page))?.script, "คำของคนแรก", "the first person finds it again");
  assert.equal(await kept(page, "person-2"), null);
  await close();
});

check("someone else has signed in by the time the page counts again", async () => {
  const { page, world, close } = await open({ netErrors: true });
  world.jobs.push(() => {
    world.me = { ...person, id: "person-2" };
    return receiptChanged;
  });
  await ready(page);
  await write(page, "คำของคนแรก");
  await press(page);
  await until(() => world.log.filter((entry) => entry.path === "/api/create-page").length === 3);
  await ready(page);
  assert.equal(await words(page), CREATE_EXAMPLES.unboxing.script);
  assert.equal(await kept(page, "person-2"), null);
  await close();
});

check("no answer: a press, the account and the page data each give up", async () => {
  const { page, world, close } = await open({ hurry: 15, netErrors: true });
  world.jobs.push(() => {
    world.silent = "/api/create-page";
    return receiptChanged;
  });
  await ready(page);
  await write(page, "คำที่ต้องอยู่");
  world.silent = "/api/user/me";
  await press(page);
  await says(page, "ยังเริ่มไม่ได้");
  assert.equal(world.log.filter((entry) => entry.method === "POST").length, 0, "nothing is sent before the account is known");
  world.silent = undefined;
  await press(page);
  await says(page, "โหลดหน้านี้ไม่สำเร็จ");
  assert.equal(await words(page), "คำที่ต้องอยู่");
  world.silent = undefined;
  await page.waitForFunction(() => !document.querySelector(".cr-stage")?.hasAttribute("data-pressed"));
  await press(page);
  await costIs(page, twelve.cost);
  assert.equal(await words(page), "คำที่ต้องอยู่");
  await close();
});

check("the first load gets no answer: the page says so", async () => {
  const { page, world, close } = await open({ hurry: 15, dataAfter: 60_000, netErrors: true });
  await says(page, "โหลดหน้านี้ไม่สำเร็จ");
  world.dataAfter = 0;
  world.silent = "/api/user/me";
  await page.reload();
  await costIs(page, twelve.cost);
  await close();
});

check("words of the server are shown and go away with a change", async () => {
  const no = { status: 403, body: { error: "quota_exceeded", message: "นาทีไม่พอ" } };
  const { page, close } = await open({ jobs: [no, no], netErrors: true });
  await ready(page);
  await press(page);
  await costIs(page, "นาทีไม่พอ");
  await choose(page, "first-100k");
  await costIs(page, twelve.cost);
  await press(page);
  await costIs(page, "นาทีไม่พอ");
  await write(page, "สั้น");
  await costIs(page, twelve.cost);
  await close();
});

check("the minutes that are sent are the minutes that were shown", async () => {
  const { page, world, close } = await open();
  await ready(page);
  await page.evaluate(() => {
    const box = document.querySelector("#create-script") as HTMLTextAreaElement;
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(box, "เรื่องนี้ยาวกว่าที่คิดไว้มาก และยังมีอีกหลายอย่างที่ต้องเล่าให้ครบ\n".repeat(40));
    box.dispatchEvent(new Event("input", { bubbles: true }));
  });
  const shown = Number(/ใช้ประมาณ (\d+) นาที/.exec(await cost(page))?.[1]);
  assert.ok(shown >= 3, String(shown));
  await press(page);
  await elsewhere(page);
  assert.equal(posts(world, "/api/videos/jobs")[0].body!.confirmedMeteredMinutes, shown);
  await close();
});

check("while a press is busy the words and the clip stay as they are", async () => {
  const { page, world, close } = await open({ jobs: ["hold"] });
  await ready(page);
  await press(page);
  await until(() => world.onTheWay.length === 1);
  await choose(page, "chaophraya");
  await page.focus("#create-script");
  await page.keyboard.type("แทรก");
  assert.deepEqual([await chosen(page), await words(page)], ["unboxing", CREATE_EXAMPLES.unboxing.script]);
  world.onTheWay.pop()!();
  await elsewhere(page);
  await close();
});

check("ways out: the plans, and the brand", async () => {
  const { page, world, close } = await open({ data: { ...trial, state: "quota", minutes: { limit: 15, left: 0 } } });
  const from = async (act: () => Promise<unknown>) => {
    await ready(page);
    await act();
    const place = await elsewhere(page);
    await page.goto(`${base}/dashboard`);
    await ready(page);
    return place;
  };
  assert.equal(await from(() => press(page)), "/pricing?source=quota_hit");
  assert.equal(await from(() => page.evaluate(() => (document.querySelector(".cr-brand") as HTMLElement).click())), "/brands");
  world.data = free;
  await page.reload();
  assert.equal(await from(async () => {
    await choose(page, "ayutthaya");
    await says(page, "แนวนี้ใช้ภาพ AI");
    await press(page);
  }), "/pricing");
  world.data = { ...paid, selectedId: "ayutthaya", credits: { left: 3, reserved: 0 } };
  await page.evaluate(() => localStorage.removeItem("create-page:person-1"));
  await page.reload();
  assert.equal(await from(async () => {
    await press(page);
    await asked(page, "เครดิตไม่พอสำหรับภาพ AI");
    await answerWith(page, "ดูแพ็กเกจ");
  }), "/pricing");
  assert.equal(world.log.filter((entry) => entry.method === "POST").length, 0);
  await close();
});

// ── Choosing, typing, remembering ──────────────────────────────────────────

check("choosing: words follow until they are the person's own; keyboard; only the chosen clip loads", async () => {
  const { page, world, close } = await open();
  await ready(page);
  const big = () => [...new Set(world.assets.filter((asset) => asset.endsWith("big.mp4")))];
  // The clips are on the page before the server has been asked for them.
  await until(() => world.assets.filter((asset) => asset.endsWith("small.mp4")).length >= 6);
  assert.equal(await page.evaluate(() => document.querySelectorAll(".cr-pick video").length), 6);
  assert.deepEqual(big(), ["/create/unboxing/big.mp4"]);
  assert.ok(world.assets.indexOf("/create/ayutthaya/small.mp4") > world.assets.indexOf("/create/unboxing/big.mp4"), "the small clips come after the large one");
  await page.focus(".cr-pick[aria-checked=true]");
  await page.keyboard.press("ArrowRight");
  assert.equal(await chosen(page), "ayutthaya");
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute("data-tile")), "ayutthaya");
  assert.equal(await words(page), CREATE_EXAMPLES.ayutthaya.script);
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("ArrowLeft");
  assert.equal(await chosen(page), "coffee-comic", "round the corner");
  assert.equal(await page.evaluate(() => document.querySelectorAll(".cr-pick[tabindex='0']").length), 1);
  await until(() => world.assets.includes("/create/coffee-comic/big.mp4") && world.assets.includes("/create/ayutthaya/big.mp4"));
  assert.deepEqual(big().sort(), ["/create/ayutthaya/big.mp4", "/create/coffee-comic/big.mp4", "/create/unboxing/big.mp4"]);
  assert.equal(await page.evaluate(() => document.querySelectorAll(".cr-thing").length > 0), true);
  await write(page, "คำของฉันเอง");
  await choose(page, "unboxing");
  assert.equal(await words(page), "คำของฉันเอง", "own words stay");
  assert.equal(await page.evaluate(() => document.querySelector("#create-cost")?.getAttribute("aria-live")), "polite");
  // From the box on with the keyboard: the order of the page, down to the button.
  await page.focus("#create-script");
  const order: string[] = [];
  for (let step = 0; step < 4; step += 1) {
    await page.keyboard.press("Tab");
    order.push(await page.evaluate(() => document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.textContent ?? ""));
  }
  assert.deepEqual(order, ["ฟังเสียง Aoede", "เปลี่ยนเสียง", "ปรับเพิ่ม", "สร้างคลิป"]);
  await page.keyboard.press("Enter");
  await elsewhere(page);
  assert.deepEqual((await events(page, "editor_create_engaged")).map(([, properties]) => properties), [{ what: "tile" }], "counted once");
  await close();
});

check("an empty box offers the words of the example", async () => {
  const { page, close } = await open();
  await ready(page);
  assert.equal(await page.$(".cr-use"), null);
  await write(page, "");
  await page.click(".cr-use");
  assert.equal(await words(page), CREATE_EXAMPLES.unboxing.script);
  await choose(page, "first-100k");
  assert.equal(await words(page), CREATE_EXAMPLES["first-100k"].script, "they are not the person's own words");
  await close();
});

check("what was chosen and typed survives a reload, per account, until a clip starts", async () => {
  const { page, world, close } = await open();
  await ready(page);
  await choose(page, "chaophraya");
  await write(page, "คำที่ต้องอยู่");
  await page.reload();
  await ready(page);
  assert.deepEqual([await chosen(page), await words(page)], ["chaophraya", "คำที่ต้องอยู่"]);
  world.me = { ...person, id: "person-2" };
  await page.reload();
  await ready(page);
  assert.deepEqual([await chosen(page), await words(page)], ["unboxing", CREATE_EXAMPLES.unboxing.script], "another account on this browser sees nothing of it");
  world.me = person;
  await page.reload();
  await ready(page);
  await press(page);
  await elsewhere(page);
  await page.goto(`${base}/dashboard`);
  await ready(page);
  assert.deepEqual([await chosen(page), await words(page)], ["unboxing", CREATE_EXAMPLES.unboxing.script]);
  await close();
});

check("kept words whose example is not there any more go with their clip all the same", async () => {
  const { page, world, close } = await open();
  await ready(page);
  await choose(page, "rainy-chat");
  await write(page, "คำที่ต้องอยู่");
  world.data = free;
  world.draft = draftOf(free);
  await page.reload();
  await ready(page);
  assert.deepEqual([await chosen(page), await words(page)], ["news", "คำที่ต้องอยู่"]);
  await press(page);
  await elsewhere(page);
  assert.equal(await kept(page), null);
  await close();
});

check("?from= brings an earlier clip back and wins over what was remembered; after that the person's changes win", async () => {
  const back = { projectId: "project-old", script: "สคริปต์เก่า", tileId: "rainy-chat" as const };
  const { page, world, close } = await open({ data: (from) => ({ ...trial, aiImages: { paidBy: "none" }, resume: from === "project-old" ? back : null }) });
  await ready(page);
  await write(page, "ของที่จำไว้");
  await page.goto(`${base}/dashboard?from=project-old`);
  await ready(page);
  assert.deepEqual([await chosen(page), await words(page)], ["rainy-chat", "สคริปต์เก่า"]);
  await write(page, "แก้แล้ว");
  await page.reload();
  await ready(page);
  assert.deepEqual([await chosen(page), await words(page)], ["rainy-chat", "แก้แล้ว"]);
  await page.goto(`${base}/dashboard?from=project-old`);
  await ready(page);
  await press(page);
  await elsewhere(page);
  assert.equal(posts(world, "/api/create-page/prepare")[0].body!.projectId, "project-old", "the same project is filled again");
  assert.equal((await kept(page))?.script, "แก้แล้ว", "what was kept is not of this clip, so it stays");
  await close();
});

check("load failed: the words that were typed are still there, and the button loads again", async () => {
  const { page, world, close } = await open({ netErrors: true });
  await ready(page);
  await write(page, "ยังอยู่ไหม");
  world.data = null;
  await page.reload();
  await says(page, "โหลดหน้านี้ไม่สำเร็จ");
  assert.equal(await words(page), "ยังอยู่ไหม");
  world.data = trial;
  await press(page);
  await says(page, "จากที่เหลือ");
  assert.equal(await words(page), "ยังอยู่ไหม");
  await close();
});

check("both first requests fail: what is typed then wins over what was kept before", async () => {
  const { page, world, close } = await open({ netErrors: true });
  await ready(page);
  await choose(page, "chaophraya");
  await write(page, "คำเก่า");
  world.me = null;
  world.data = null;
  await page.reload();
  await says(page, "โหลดหน้านี้ไม่สำเร็จ");
  await write(page, "คำใหม่");
  world.me = person;
  world.data = trial;
  await press(page);
  await costIs(page, twelve.cost);
  assert.deepEqual([await words(page), (await kept(page))?.script], ["คำใหม่", "คำใหม่"]);
  await close();
});

check("load again with the keyboard: the focus stays on the button", async () => {
  const { page, world, close } = await open({ data: null, netErrors: true });
  await says(page, "โหลดหน้านี้ไม่สำเร็จ");
  world.data = trial;
  world.dataAfter = 400;
  await page.focus(".cr-go .pk-go");
  await page.keyboard.press("Enter");
  await says(page, "กำลังเปิดคลิปตัวอย่าง");
  await wait(150);
  assert.equal(await page.evaluate(() => document.activeElement?.className), "pk-go", "while it loads");
  await page.keyboard.press("Enter");
  await costIs(page, twelve.cost);
  assert.equal(await page.evaluate(() => document.activeElement?.className), "pk-go", "and after it");
  assert.equal(world.log.filter((entry) => entry.method === "POST").length, 0, "a press while it loads does nothing");
  await close();
});

check("the voice plays only when it is asked for", async () => {
  const { page, world, close } = await open();
  await ready(page);
  await wait(800);
  assert.equal(world.assets.some((asset) => asset.includes("/voices/")), false);
  await page.click(".cr-hear");
  await page.waitForFunction(() => document.querySelector(".cr-hear")?.getAttribute("aria-pressed") === "true");
  await until(() => world.assets.includes("/create/voices/Aoede.mp3"));
  await page.click(".cr-hear");
  assert.equal(await page.evaluate(() => document.querySelector(".cr-hear")?.getAttribute("aria-pressed")), "false");
  await close();
});

// ── Calm, and people on the old look ───────────────────────────────────────

for (const [name, options] of [["reduced motion", { still: true }], ["a data saver", { saveData: true }]] as const) {
  check(`${name}: still pictures only`, async () => {
    const { page, world, close } = await open(options);
    await ready(page);
    await choose(page, "first-100k");
    await wait(2_600);
    assert.equal(await page.evaluate(() => document.querySelectorAll("video").length), 0);
    assert.deepEqual(world.assets.filter((asset) => asset.endsWith(".mp4")), []);
    if ("still" in options) {
      assert.equal(await page.evaluate(() => document.getAnimations().length), 0, "nothing moves");
      await picture(page, "still");
    }
    await close();
  });
}

check("the old page never shows before the new one", async () => {
  const { page, close } = await open({ scriptAfter: 400, dataAfter: 200 });
  await ready(page);
  assert.equal(await page.evaluate(() => (window as unknown as { __oldPageSeen: boolean }).__oldPageSeen), false);
  await close();
});

check("the old look: the same page as before, and nothing of the new one is fetched", async () => {
  const { page, world, close } = await open({ remembered: false, me: { ...person, newLookAvailable: false } });
  await until(() => world.log.some((entry) => entry.path === "/api/user/me"));
  await wait(900);
  assert.equal(await page.$(".pk"), null);
  assert.equal(await page.evaluate(() => document.querySelector("main")!.innerText.includes("วิดีโอ")), true, "today's dashboard is there");
  assert.deepEqual(world.assets.filter((asset) => asset.startsWith("/create/")), []);
  assert.deepEqual(world.log.filter((entry) => entry.path.startsWith("/api/create-page")), []);
  assert.equal(ssr["/dashboard"], classicOnly, "the server HTML is today's dashboard, letter for letter");
  await close();
});

check("a browser that refuses to keep anything: the old look, whole", async () => {
  const { page, world, problems, close } = await open({ noStorage: true });
  await until(() => world.log.some((entry) => entry.path === "/api/user/me"));
  await wait(900);
  assert.deepEqual(problems, []);
  assert.equal(await page.evaluate(() => document.querySelector("main")?.innerText.includes("วิดีโอ")), true);
  await close();
});

check("the old look: the code of the new page is a file of its own, loaded on demand", async () => {
  const result = await build({
    entryPoints: ["src/app/(dashboard)/dashboard/page.tsx"], bundle: true, splitting: true, format: "esm", outdir: "out", write: false,
    metafile: true, packages: "external", jsx: "automatic", tsconfig: "tsconfig.json", logLevel: "silent",
  });
  const { outputs } = result.metafile;
  const entry = Object.keys(outputs).find((file) => outputs[file].entryPoint?.endsWith("dashboard/page.tsx"))!;
  const atOnce = new Set([entry]);
  for (const file of atOnce) for (const { path: next, kind } of outputs[file].imports) if (kind === "import-statement" && outputs[next]) atOnce.add(next);
  const loaded = [...atOnce].flatMap((file) => Object.keys(outputs[file].inputs));
  assert.ok(loaded.some((file) => file.endsWith("classic-dashboard.tsx")));
  assert.deepEqual(loaded.filter((file) => /components\/create\/|lib\/create-page/.test(file)), []);
});

// ── Run ────────────────────────────────────────────────────────────────────

const failures: string[] = [];
let passed = 0;
try {
  const context = await browser.createBrowserContext();
  const blank = await context.newPage();
  await blank.goto(`${base}/blank`, { waitUntil: "load" });
  ssr = await serverHtml(blank, PATHS);
  classicOnly = await blank.evaluate(() => (window as unknown as { __classicOnly: () => string }).__classicOnly());
  await context.close();

  const queue = checks.filter(([name]) => !only || only.test(name));
  // The one that holds a watch runs by itself.
  const timed = queue.splice(0, queue.length, ...queue.filter(([name]) => name !== PRESS)).filter(([name]) => name === PRESS);
  const work = async (from: typeof checks) => {
    for (let next = from.shift(); next; next = from.shift()) {
      const [name, run] = next;
      try {
        await run();
        passed += 1;
        console.log(`  ok  ${name}`);
      } catch (error) {
        failures.push(name);
        console.error(`FAIL  ${name}\n${error instanceof Error ? error.message : String(error)}\n`);
      }
    }
  };
  await work(timed);
  await Promise.all(Array.from({ length: 5 }, () => work(queue)));
} finally {
  await Promise.race([browser.close(), wait(3_000)]);
  server.close();
}
console.log(`\n${failures.length ? "FAILED" : "PASS"}: ${passed} checks, ${failures.length} failed. Pictures: ${shots}`);
process.exit(failures.length ? 1 : 0);
