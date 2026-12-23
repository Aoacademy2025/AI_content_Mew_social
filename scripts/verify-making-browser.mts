/**
 * The waiting page in a real browser, from fixed answers: every state in every window size, how often it asks, the
 * retry that makes one clip however often it is pressed, stopping, opening by itself, and nothing of it on the old look.
 * Run: npm run verify:making-browser   (MAKING_SHOTS=<dir> says where the pictures go, MAKING_ONLY=<words> which checks run)
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { build } from "esbuild";
import puppeteer, { type Page } from "puppeteer";
import { CREATE_EXAMPLES, CREATE_PICTURES, type CreateExampleTile, type CreatePageData } from "../src/lib/create-page";
import { bundleStudio, hydrationProblems, serverHtml, studioHtml } from "./studio-browser-harness.mts";

const shots = process.env.MAKING_SHOTS || path.join(tmpdir(), "making-page-shots");
mkdirSync(shots, { recursive: true });
const only = process.env.MAKING_ONLY ? new RegExp(process.env.MAKING_ONLY) : null;

const { appJs, appCss } = await bundleStudio(`
import { usePathname } from "next/navigation";
import { DashboardLayout } from "./src/components/layout/dashboard-layout";
import { MakingGate } from "./src/components/making/making-gate";
function Body() {
  const clip = /^\\/making\\/([^/]+)$/.exec(usePathname());
  return clip ? <MakingGate jobId={decodeURIComponent(clip[1])} /> : <p id="elsewhere">another page</p>;
}
const tree = <DashboardLayout><Body /></DashboardLayout>;`);

// ── The fixed answers ──────────────────────────────────────────────────────

type Body = Record<string, unknown>;
type Answer = { status?: number; body: unknown } | "cut" | "never";
type Job = {
  id: string; type: string; status: string; currentStep: string | null; createdAt: string; startedAt: string | null; projectId: string | null;
  errorCode: string | null; errorMessage: string | null; errorProvider: string | null; refunded?: boolean; refundPending?: boolean;
};
const PROJECT = "project-1";
const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
const job = (more: Partial<Job> = {}): Job => ({
  id: "job-1", type: "create", status: "processing", currentStep: "stock", createdAt: minutesAgo(3), startedAt: minutesAgo(2.2), projectId: PROJECT,
  errorCode: null, errorMessage: null, errorProvider: null, ...more,
});
const queued = (more: Partial<Job> = {}) => job({ status: "queued", currentStep: null, startedAt: null, createdAt: minutesAgo(1.2), ...more });
const failed = (more: Partial<Job> = {}) => job({ status: "failed", refunded: true, refundPending: false, ...more });
const draftOf = (tile: CreateExampleTile, more: Body = {}): Body => ({
  mode: "script", script: CREATE_EXAMPLES[tile].script, createTile: tile, voiceEngine: "gemini", geminiVoiceName: "Aoede", ttsSpeed: 1,
  brollSource: "stock", targetClipCount: 0, ...more,
});
const data = (more: Partial<CreatePageData> = {}): CreatePageData => ({
  state: "ready", plan: "PRO", tiles: [{
    id: "unboxing", kind: "example", ...CREATE_EXAMPLES.unboxing, locked: false, pictures: CREATE_PICTURES.stock, pictureCount: null, voiceSpeed: 1,
    media: { smallClip: null, bigClip: null, smallPicture: null, bigPicture: null },
  }], selectedId: "unboxing", minutes: { limit: 15, left: 12 }, clips: null,
  maxClipMinutes: 6, credits: null, perImageCredits: 2, minuteCreditRate: 2, aiImages: { paidBy: "trial", left: 8, limit: 8 },
  voice: { engine: "gemini", id: "Aoede", label: "Aoede เสียงผู้หญิง" },
  scriptHelp: { allowed: true, left: 3, heroScript: true }, brand: null, ownClipAllowed: false, resume: null, ...more,
});
const paid = (credits: number) => data({ minutes: { limit: 100, left: 88 }, credits: { left: credits, reserved: 0 }, aiImages: { paidBy: "credits" } });
const aiPictures = draftOf("ayutthaya", { brollSource: "kie-image", targetClipCount: 3 });
const person = { id: "person-1", role: "USER", name: "Fixture", plan: "PRO", effectivePlan: "PRO", minuteQuota: true, minutesLimit: 15, minutesUsed: 3, newLookAvailable: true };

// ── The server ─────────────────────────────────────────────────────────────

/** One browser's own server: what it answers, what it was asked, and the clips it has started. */
type World = {
  me: Body;
  jobs: Map<string, Job>;
  /** Instead of the job: the next answers about it, one after the other. */
  asks: Answer[];
  /** The answer to every question that has no other. */
  ask: Answer | null;
  draft: Body;
  projectAnswers: Answer[];
  activeJobId: string | null;
  page: CreatePageData;
  creates: ("accept" | "accept and cut" | "late" | { status: number; body: Body })[];
  deletes: ("stop" | "too late" | "just finished" | "cut")[];
  log: { at: number; method: string; path: string; body: Body | null }[];
  assets: string[];
  /** Questions about a job that have no answer yet, now and at most. */
  open: number;
  mostOpen: number;
  started: Map<string, { id: string; body: string }>;
  onTheWay: (() => void)[];
};
const worlds = new Map<string, World>();
let ssr = "";

function startJob(world: World, raw: string): Exclude<Answer, string> {
  const request = JSON.parse(raw) as Body;
  const key = String(request.idempotencyKey);
  const known = world.started.get(key);
  if (known && known.body !== raw) return { status: 409, body: { error: "idempotency_conflict", message: "idempotencyKey นี้ถูกใช้แล้ว" } };
  if (!known) {
    const id = `job-${world.started.size + 2}`;
    world.started.set(key, { id, body: raw });
    world.jobs.set(id, queued({ id, createdAt: new Date().toISOString() }));
    world.activeJobId = id;
  }
  return { body: { jobId: world.started.get(key)!.id, status: "queued" } };
}

function answer(world: World, method: string, pathname: string, raw: string): Answer | null {
  if (pathname === "/api/user/me") return { body: world.me };
  if (pathname === "/api/create-page") return { body: world.page };
  if (pathname === "/api/create-page/prepare") {
    const { attemptId, lookupOnly } = JSON.parse(raw) as Body;
    return lookupOnly ? { body: { jobId: world.started.get(`create-${attemptId}`)?.id ?? null } } : { status: 400, body: { error: "invalid_request" } };
  }
  if (pathname === "/api/videos/jobs" && method === "POST") {
    const plan = world.creates.shift() ?? "accept";
    if (typeof plan === "object") return plan;
    if (plan === "late") {
      world.onTheWay.push(() => startJob(world, raw));
      return "cut";
    }
    const result = startJob(world, raw);
    return plan === "accept and cut" ? "cut" : result;
  }
  const one = /^\/api\/videos\/jobs\/([^/]+)$/.exec(pathname);
  if (one) {
    const asked = world.jobs.get(decodeURIComponent(one[1]));
    if (method === "DELETE") {
      const plan = world.deletes.shift() ?? "stop";
      if (plan === "cut") return "cut";
      if (plan === "just finished" && asked) asked.status = "done";
      if (plan !== "stop" || !asked) return { status: 409, body: { error: "not_cancelable", message: "งานจบไปแล้ว ยกเลิกไม่ได้" } };
      asked.status = "canceled";
      return { body: { ok: true, settlementPending: false } };
    }
    return world.asks.shift() ?? world.ask ?? (asked ? { body: asked } : { status: 404, body: { error: "not_found" } });
  }
  if (pathname === `/api/editor-projects/${PROJECT}`) {
    if (method === "PATCH") {
      const change = JSON.parse(raw) as Body;
      if (change.draft) world.draft = change.draft as Body;
      return { body: { project: {} } };
    }
    return world.projectAnswers.shift() ?? { body: { project: { id: PROJECT, draft: world.draft, draftRevision: 1, activeJobId: world.activeJobId, hasPersistedVisualPin: false } } };
  }
  if (pathname === "/api/updates") return { body: { currentVersion: "v1", unreadCount: 0, unreadStyleDropCount: 0, attentionUpdate: null } };
  if (pathname === "/api/convert/first-clip") return { body: { show: false } };
  if (pathname === "/api/notifications") return { body: [] };
  return pathname.startsWith("/api/") ? { body: {} } : null;
}

const TYPES: Record<string, string> = { ".jpg": "image/jpeg", ".svg": "image/svg+xml", ".webp": "image/webp", ".png": "image/png" };
async function serve(req: IncomingMessage, res: ServerResponse) {
  const { pathname } = new URL(req.url ?? "/", "http://x");
  const method = req.method ?? "GET";
  const send = (type: string, body: string | Buffer, status = 200) => { res.writeHead(status, { "Content-Type": type }); res.end(body); };
  const world = worlds.get(/case=([^;]+)/.exec(req.headers.cookie ?? "")?.[1] ?? "");
  if (pathname === "/app.css") return send("text/css", appCss);
  if (pathname === "/app.js") return send("text/javascript", appJs);
  // One connection for each request: on a used one the browser quietly sends a request that was cut a second time.
  res.setHeader("Connection", "close");
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  const raw = Buffer.concat(chunks).toString("utf8");
  if (world && pathname.startsWith("/api/")) world.log.push({ at: Date.now(), method, path: pathname, body: raw ? JSON.parse(raw) as Body : null });
  if (world && isAsk(method, pathname)) {
    world.open += 1;
    world.mostOpen = Math.max(world.mostOpen, world.open);
    res.once("close", () => { world.open -= 1; });
  }
  const reply = world ? answer(world, method, pathname, raw) : pathname.startsWith("/api/") ? { body: {} } : null;
  if (reply === "never") return;
  if (reply === "cut") return void res.destroy();
  if (reply) return send("application/json", JSON.stringify(reply.body), reply.status);
  const type = TYPES[path.extname(pathname)];
  if (type) {
    world?.assets.push(pathname);
    const file = path.join("public", pathname);
    return existsSync(file) ? send(type, readFileSync(file)) : send("text/plain", "", 404);
  }
  return send("text/html;charset=utf-8", studioHtml(pathname.startsWith("/making/") ? ssr : ""));
}
const isAsk = (method: string, pathname: string) => method === "GET" && /^\/api\/videos\/jobs\/[^/]+$/.test(pathname);
const server = createServer((req, res) => { void serve(req, res).catch(() => res.destroy()); });
await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
const address = server.address();
assert.ok(address && typeof address === "object");
const base = `http://127.0.0.1:${address.port}`;
const browser = await puppeteer.launch({ headless: true, args: ["--no-sandbox", "--disable-setuid-sandbox", "--disable-gpu"] });

// ── Opening the page ───────────────────────────────────────────────────────

type Options = Partial<Pick<World, "me" | "asks" | "ask" | "draft" | "projectAnswers" | "page" | "creates" | "deletes">> & {
  job?: Job | null;
  activeJobId?: string | null;
  width?: number;
  height?: number;
  /** Everything that waits a second or more waits this many times shorter. */
  speed?: number;
  remembered?: boolean;
  still?: boolean;
  hidden?: boolean;
  offline?: boolean;
  /** The clock of this computer is wrong by so many minutes. */
  clock?: number;
  netErrors?: boolean;
};
let count = 0;

async function open(options: Options = {}) {
  const id = String(count += 1);
  const first = options.job === undefined ? job() : options.job;
  const world: World = {
    me: person, asks: [], ask: null, draft: draftOf("unboxing"), projectAnswers: [], page: data(), creates: [], deletes: [], ...options,
    activeJobId: options.activeJobId === undefined ? first?.id ?? null : options.activeJobId,
    jobs: new Map(first ? [[first.id, first]] : []), log: [], assets: [], open: 0, mostOpen: 0, started: new Map(), onTheWay: [],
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
  await (await page.createCDPSession()).send("Emulation.setFocusEmulationEnabled", { enabled: true });
  if (options.still) await page.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "reduce" }]);
  // tsx wraps named functions in a helper the page does not have.
  await page.evaluateOnNewDocument("globalThis.__name = (fn) => fn");
  await page.evaluateOnNewDocument((given) => {
    if (given.remembered) localStorage.setItem("studio-look-available", "1");
    const state = window as unknown as Record<string, unknown>;
    state.__hidden = given.hidden;
    Object.defineProperty(document, "visibilityState", { get: () => (state.__hidden ? "hidden" : "visible") });
    Object.defineProperty(document, "hidden", { get: () => Boolean(state.__hidden) });
    state.__active = [];
    window.addEventListener("hero-first-clip-render-active", (event) => (state.__active as unknown[]).push((event as CustomEvent).detail));
    if (given.speed > 1) {
      const real = window.setTimeout.bind(window);
      window.setTimeout = ((run: TimerHandler, ms = 0, ...more: unknown[]) => real(run, ms >= 1000 ? ms / given.speed : ms, ...more)) as typeof window.setTimeout;
    }
    if (given.clock) {
      const now = Date.now.bind(Date);
      Date.now = () => now() + given.clock * 60_000;
    }
    state.__newPageSeen = false;
    // Every sentence the page gives to a screen reader, each time it is written: the same words again are read again.
    state.__spoken = [];
    new MutationObserver((changes) => {
      const voice = document.querySelector(".mk [role=status]");
      const written = voice && changes.some(({ target, addedNodes }) => voice.contains(target) || [...addedNodes].some((node) => node.contains(voice)));
      if (written && voice.textContent) (state.__spoken as string[]).push(voice.textContent);
    }).observe(document, { subtree: true, childList: true, characterData: true });
    const look = () => {
      if (document.querySelector(".mk")) state.__newPageSeen = true;
      requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  }, { remembered: options.remembered !== false, hidden: options.hidden === true, speed: options.speed ?? 1, clock: options.clock ?? 0 });
  await page.goto(`${base}/making/${first?.id ?? "job-1"}`, { waitUntil: "load" });
  await page.evaluate(() => document.fonts.ready);
  const close = async () => {
    assert.deepEqual(problems, [], "errors in the browser");
    assert.deepEqual(await hydrationProblems(page), [], "React had to repair the server HTML");
    assert.ok(world.mostOpen <= 1, `${world.mostOpen} questions about the clip at the same time`);
    worlds.delete(id);
    await context.close();
  };
  return { page, world, close };
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(true_: () => boolean, what: string) {
  for (let tries = 0; tries < 800; tries += 1) {
    if (true_()) return;
    await wait(25);
  }
  assert.fail(`did not happen: ${what}`);
}
const heading = (page: Page) => page.evaluate(() => document.querySelector(".mk h1")?.getAttribute("aria-label") ?? "");
const inState = (page: Page, state: string) => page.waitForFunction((wanted) => document.querySelector(".mk-wrap")?.getAttribute("data-state") === wanted, { timeout: 20_000 }, state);
/** The clip itself is known too: its name is on the page. */
const named = (page: Page) => page.waitForSelector(".mk-plate", { timeout: 20_000 });
const click = (page: Page, text: string) => page.evaluate((wanted) => {
  const found = [...document.querySelectorAll<HTMLElement>(".mk button, .mk a")].filter((node) => node.textContent === wanted);
  if (!found.length) throw new Error(`nothing to press says ${wanted}`);
  found[found.length - 1].click();
}, text);
const texts = (page: Page, selector: string) => page.$$eval(selector, (nodes) => nodes.map((node) => (node as HTMLElement).innerText.replace(/\s+/g, " ").trim()));
const events = (page: Page, name?: string) => page.evaluate((wanted) => ((window as unknown as { __events?: [string, Body][] }).__events ?? [])
  .filter(([event]) => !wanted || event === wanted), name ?? null);
const place = (page: Page) => page.evaluate(() => location.pathname + location.search);
const goes = (page: Page, where: string) => page.waitForFunction((wanted) => location.pathname + location.search === wanted, { timeout: 20_000 }, where)
  .catch(async () => assert.equal(await place(page), where));
const show = (page: Page, visible: boolean) => page.evaluate((now) => {
  (window as unknown as { __hidden: boolean }).__hidden = !now;
  document.dispatchEvent(new Event("visibilitychange"));
}, visible);
const asks = (world: World) => world.log.filter((entry) => isAsk(entry.method, entry.path));
const posts = (world: World) => world.log.filter((entry) => entry.method === "POST" && entry.path === "/api/videos/jobs");
/** Everything has landed: pictures of a page that still moves are all different. */
const land = (page: Page) => page.evaluate(async () => {
  await document.fonts.ready;
  for (const animation of document.getAnimations()) {
    if (animation.effect?.getComputedTiming().endTime !== Infinity) animation.finish();
  }
  await Promise.all([...document.images].map((image) => image.decode().catch(() => {})));
  await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
});
async function picture(page: Page, name: string) {
  const { width, height } = page.viewport()!;
  await land(page);
  await page.screenshot({ path: path.join(shots, `${width}x${height}-${name}.png`) as `${string}.png` });
}

// ── What must hold in every state and every window ─────────────────────────

async function fits(page: Page, name: string) {
  await land(page);
  const found = await page.evaluate(() => {
    const wrong: string[] = [];
    const nav = document.querySelector(".pk-nav")!;
    const phone = getComputedStyle(nav).position === "fixed";
    const floor = phone ? nav.getBoundingClientRect().top : window.innerHeight;
    const top = document.querySelector(".mk-view")!.getBoundingClientRect().top;
    const root = document.querySelector(".mk")!;
    const view = document.querySelector<HTMLElement>(".mk-view")!;
    const shown = (node: Element) => node.checkVisibility({ visibilityProperty: true });
    // On the first screen: what happens now, and the one main button.
    // With a long reason in a low window the strip and the button may lie lower.
    const reason = (document.querySelector(".mk-leave p")?.textContent ?? "").length > 90 && window.innerHeight < 700;
    for (const node of root.querySelectorAll(reason ? ".mk-head, .mk-leave" : ".mk-head, .mk-leave, .mk-steps .now, .mk-more .pk-go")) {
      const box = node.getBoundingClientRect();
      // The box round a headline that leans is higher than its letters.
      if (box.top < top - (node.matches(".mk-head") ? box.width * .05 : 1) || box.bottom > floor + 1) wrong.push(`${node.className} is not on the first screen (${Math.round(box.top)} to ${Math.round(box.bottom)}, floor ${Math.round(floor)})`);
    }
    if (document.documentElement.scrollWidth > window.innerWidth) wrong.push("the page scrolls sideways");
    if (view.scrollWidth > view.clientWidth) wrong.push(`it is wider than the window by ${view.scrollWidth - view.clientWidth}`);
    if (phone && window.innerHeight >= 800 && view.scrollHeight > view.clientHeight + 1) wrong.push(`a tall phone scrolls by ${view.scrollHeight - view.clientHeight}`);
    if (!phone && window.innerHeight >= 768 && view.scrollHeight > view.clientHeight + 1) wrong.push(`a computer scrolls by ${view.scrollHeight - view.clientHeight}`);

    // The rest can be reached, and nothing lies over what can be pressed.
    for (const node of root.querySelectorAll<HTMLElement>("button, a")) {
      if (!shown(node)) continue;
      if (node.offsetHeight < 44 || node.offsetWidth < 44) wrong.push(`${node.textContent} is ${node.offsetWidth} x ${node.offsetHeight}`);
      node.scrollIntoView({ block: "center" });
      const box = node.getBoundingClientRect();
      if (box.top < top - 1 || box.bottom > floor + 1 || box.left < 0 || box.right > window.innerWidth) wrong.push(`${node.textContent} cannot be reached (${Math.round(box.top)} to ${Math.round(box.bottom)})`);
      for (const [x, y] of [[.5, .5], [.08, .5], [.92, .5], [.5, .15], [.5, .85]]) {
        const over = document.elementFromPoint(box.left + box.width * x, box.top + box.height * y);
        if (over && !node.contains(over) && !over.contains(node)) wrong.push(`${node.textContent} is covered by .${over.getAttribute("class")}`);
      }
    }
    view.scrollTop = 0;
    const split = new Intl.Segmenter("th", { granularity: "word" });
    const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let text = walk.nextNode(); text; text = walk.nextNode()) {
      const parent = text.parentElement!;
      const content = text.textContent ?? "";
      if (!content.trim() || !shown(parent) || parent.closest(".sr-only")) continue;
      const range = document.createRange();
      range.selectNodeContents(text);
      const all = range.getBoundingClientRect();
      if (all.width > 2 && !parent.closest(".mk-cap, .mk-words") && (all.right > window.innerWidth + 1 || all.left < -1)) wrong.push(`"${content}" leaves the window`);
      if (parent.closest(".pk-tt, .mk-words")) continue;
      const size = parseFloat(getComputedStyle(parent).fontSize);
      if (size < 16) wrong.push(`"${content}" is ${size}px`);
      for (const word of split.segment(content)) {
        range.setStart(text, word.index);
        range.setEnd(text, word.index + word.segment.length);
        const lines = new Set([...range.getClientRects()].filter((box) => box.width > 1).map((box) => Math.round(box.top / 6)));
        if (word.isWordLike && lines.size > 1 && !parent.closest(".mk-plate, .mk-cap")) wrong.push(`"${word.segment}" is broken in the middle`);
      }
    }
    // Beside each other: the headline stays off the poster.
    if (!phone) {
      const poster = document.querySelector(".mk-poster")!.getBoundingClientRect();
      const lines = [...document.querySelectorAll(".mk-head .f .rw")].map((row) => Math.max(...[...row.children].map((letter) => letter.getBoundingClientRect().right)));
      if (Math.max(...lines) > poster.left - 6) wrong.push(`the headline lies ${Math.round(Math.max(...lines) - poster.left)}px over the poster`);
    }
    // The tag with the name keeps clear of the words above it and of the edge.
    const tag = document.querySelector(".mk-plate")?.getBoundingClientRect();
    if (phone && tag) {
      if (tag.right > window.innerWidth) wrong.push("the tag with the name leaves the window");
      const above = (document.querySelector(".mk-leave") ?? document.querySelector(".mk-head"))!.getBoundingClientRect();
      if (tag.top < above.bottom - 2) wrong.push(`the tag with the name lies ${Math.round(above.bottom - tag.top)}px over the words above it`);
      const strip = document.querySelector(".mk-steps .now")?.getBoundingClientRect();
      if (strip && tag.bottom > strip.top) wrong.push("the tag with the name goes under the strip");
    }
    return [...new Set(wrong)];
  });
  assert.deepEqual(found, [], name);
}

const SIZES = [[1440, 900], [1366, 768], [1280, 600], [1920, 1080], [1024, 768], [820, 1180], [390, 844], [390, 664], [360, 640]] as const;

const checks: [string, () => Promise<void>][] = [];
const check = (name: string, run: () => Promise<void>) => { checks.push([name, run]); };

// ── The states ─────────────────────────────────────────────────────────────

type Expected = {
  state: string; heading: string; note?: string; strip?: string; press: string[]; title: string;
  /** What the picture shows: a clean one for each mode of the printer. */
  mode: string;
};
const LEAVE = "ปิดหน้านี้ได้เลย คลิปจะไปรอที่คลิปของฉัน";
const RUNNING = ["คลิปของฉัน", "ทำอีกคลิปหนึ่ง", "ยกเลิก"];
const MAKING = "กำลังทำคลิป | HERO AI Creator Studio";

/** A state: its words, what can be pressed, its tab, a picture on a computer and on a phone, and all nine windows. */
function state(name: string, options: Options, expected: Expected, act?: (page: Page, world: World) => Promise<void>) {
  check(`state: ${name}`, async () => {
    const { page, world, close } = await open({ still: true, ...options });
    await act?.(page, world);
    await inState(page, expected.state);
    if (!["loading", "missing"].includes(expected.state) && options.ask !== "cut") await named(page);
    assert.deepEqual({
      heading: await heading(page), note: (await texts(page, ".mk-leave p"))[0] ?? "", strip: (await texts(page, ".mk-steps .now .w"))[0] ?? "",
      press: await texts(page, ".mk button, .mk a"), title: await page.title(),
      mode: await page.$eval(".mk-stage", (stage) => (stage as HTMLElement).dataset.mode),
    }, { heading: expected.heading, note: expected.note ?? "", strip: expected.strip ?? "", press: expected.press, title: expected.title, mode: expected.mode });
    assert.deepEqual(await page.evaluate(() => [...new Set(document.getAnimations()
      // The site gives a person who wants no movement transitions of a hundredth of a millisecond.
      .filter((one) => Number(one.effect?.getComputedTiming().duration) > 1).map((one) => `${(one as CSSAnimation).animationName ?? (one as CSSTransition).transitionProperty} ${((one.effect as KeyframeEffect).target as Element | null)?.className}`))]), [], "nothing moves for a person who wants no movement");
    for (const [width, height] of SIZES) {
      await page.setViewport({ width, height });
      await fits(page, `${name} at ${width}x${height}`);
      if (height === 900 || height === 844 || process.env.MAKING_SHOTS) await picture(page, name);
    }
    await close();
  });
}

const working: Expected = {
  state: "working", heading: "กำลังทำคลิป ไปพักได้เลย", note: LEAVE, strip: "กำลังหาภาพให้แต่ละฉาก ผ่านไป 2 นาที ปกติใช้ 3 ถึง 6 นาที", press: RUNNING, title: MAKING, mode: "work",
};
state("working", {}, working);
state("queue", { job: queued() }, {
  ...working, state: "queue", heading: "อยู่ในคิวแล้ว ไปพักได้เลย", strip: "อยู่ในคิว เริ่มเองเมื่อถึงลำดับ ผ่านไป 1 นาที ปกติใช้ 3 ถึง 6 นาที", mode: "rest",
});
state("queue-file", { job: queued({ currentStep: "import" }) }, {
  ...working, state: "queue", heading: "อยู่ในคิวแล้ว ไปพักได้เลย", strip: "กำลังรับไฟล์คลิปของคุณ ผ่านไป 1 นาที ปกติใช้ 3 ถึง 6 นาที", mode: "rest",
});
state("long", { job: job({ createdAt: minutesAgo(13), startedAt: minutesAgo(12.2) }), draft: draftOf("unboxing", { useAvatar: true, avatarId: "a" }) }, {
  ...working, state: "long", heading: "คลิปนี้นานกว่าปกติ", note: "ยังทำอยู่ ไม่ต้องรอหน้านี้ คลิปจะไปรอที่คลิปของฉัน",
  strip: "กำลังหาภาพให้แต่ละฉาก ผ่านไป 12 นาที ปกติใช้ 3 ถึง 6 นาที คลิปที่มีพิธีกร AI ใช้ 15 ถึง 25 นาที",
});
const failing: Expected = {
  state: "failed", heading: "หาภาพไม่ครบ ลองใหม่ได้เลย", strip: "หยุดที่ขั้นหาภาพ เวลาที่ใช้คืนให้แล้ว", press: ["ลองอีกครั้ง", "แก้สคริปต์"],
  title: "คลิปทำไม่สำเร็จ | HERO AI Creator Studio", mode: "oops",
};
state("failed", { job: failed() }, failing);
state("failed-returning", { job: failed({ currentStep: "burn", refunded: false, refundPending: true }) }, {
  ...failing, heading: "ประกอบคลิปไม่สำเร็จ ลองใหม่ได้เลย", strip: "หยุดที่ขั้นประกอบคลิป กำลังคืนเวลาให้",
});
for (const [step, heading, strip] of [["tts", "ทำเสียงไม่สำเร็จ", "ทำเสียง"], ["captions", "แบ่งฉากไม่สำเร็จ", "แบ่งฉาก"]]) {
  state(`failed-${step}`, { job: failed({ currentStep: step, refunded: false, refundPending: false }) }, {
    ...failing, heading: `${heading} ลองใหม่ได้เลย`, strip: `หยุดที่ขั้น${strip} กำลังคืนเวลาให้`,
  });
}
state("failed-import", { job: failed({ currentStep: "import", refunded: false }) }, {
  ...failing, heading: "รับไฟล์ไม่สำเร็จ ลองใหม่ได้เลย", strip: "หยุดที่ขั้นรับไฟล์",
  note: "นำเข้าคลิปพิธีกรไม่สำเร็จ ระบบยังไม่ได้เริ่มสร้างวิดีโอ และไม่ได้ตัดโควต้าหรือเครดิต แก้ไฟล์ตามรหัสข้อผิดพลาด (เช่น คลิปต้องเป็นแนวตั้ง และยาวไม่เกินเพดานแผน) แล้วสร้างใหม่อีกครั้ง",
});
state("failed-reason", { job: failed({ currentStep: "tts", errorCode: "invalid_key", errorProvider: "elevenlabs" }) }, {
  ...failing, heading: "ทำเสียงไม่สำเร็จ ลองใหม่ได้เลย", strip: "หยุดที่ขั้นทำเสียง เวลาที่ใช้คืนให้แล้ว",
  note: "เชื่อมต่อบริการภายนอกไม่สำเร็จ API Key ของ ElevenLabs ใช้ไม่ได้หรือหมดอายุ ไปที่ Settings เพื่ออัปเดต Key แล้วลองใหม่",
});
state("offline", { netErrors: true }, {
  ...working, state: "offline", heading: "เน็ตหลุด คลิปยังทำอยู่", note: "ปิดหน้านี้ได้เลย ฝั่งเราทำต่อให้ ต่อเน็ตแล้วอัปเดตเอง",
  strip: "ล่าสุด: หาภาพให้แต่ละฉาก ผ่านไป 2 นาที ปกติใช้ 3 ถึง 6 นาที", press: ["คลิปของฉัน", "ลองเชื่อมต่ออีกครั้ง"],
}, async (page) => {
  await named(page);
  await page.setOfflineMode(true);
});
state("offline-from-the-start", { ask: "cut", speed: 50, netErrors: true }, {
  state: "offline", heading: "เน็ตหลุด คลิปยังทำอยู่", note: "ปิดหน้านี้ได้เลย ฝั่งเราทำต่อให้ ต่อเน็ตแล้วอัปเดตเอง",
  press: ["คลิปของฉัน", "ลองเชื่อมต่ออีกครั้ง"], title: MAKING, mode: "rest",
});
state("canceled", { job: job({ status: "canceled", refunded: true, refundPending: false }) }, {
  state: "canceled", heading: "หยุดทำคลิปนี้แล้ว", note: "สคริปต์ยังอยู่", press: ["กลับไปที่สคริปต์"], title: "หยุดทำคลิปนี้แล้ว | HERO AI Creator Studio", mode: "rest",
});
state("missing", { job: null, netErrors: true }, {
  state: "missing", heading: "ไม่พบคลิปนี้", press: ["คลิปของฉัน"], title: "ไม่พบคลิปนี้ | HERO AI Creator Studio", mode: "oops",
});
state("done", { job: job({ status: "done" }), hidden: true }, {
  state: "done", heading: "คลิปเสร็จแล้ว", press: ["ดูคลิป"], title: "คลิปเสร็จแล้ว | HERO AI Creator Studio", mode: "done",
});
state("loading", { ask: "never" }, { state: "loading", heading: "กำลังเช็กคลิปนี้", press: [], title: MAKING, mode: "rest" });
state("no-example", { draft: draftOf("tips", { createTile: "last", script: "รีวิวร้านก๋วยเตี๋ยวเรือหน้าปากซอย ที่คนต่อแถวตั้งแต่เช้า" }) }, working);
state("too-late-to-stop", { deletes: ["too late"], netErrors: true }, {
  ...working, note: "หยุดไม่ทันแล้ว คลิปใกล้เสร็จแล้ว", press: ["คลิปของฉัน", "ทำอีกคลิปหนึ่ง"],
}, async (page) => {
  await named(page);
  await click(page, "ยกเลิก");
  await click(page, "หยุดเลย");
  await page.waitForFunction(() => document.querySelector(".mk-leave b")?.textContent === "หยุดไม่ทันแล้ว");
});
state("retry-refused", { job: failed(), creates: [{ status: 429, body: { error: "too_many_jobs", message: "มีงานค้างอยู่หลายชิ้นแล้ว" } }], netErrors: true }, {
  ...failing, note: "ทำพร้อมกันได้ 3 คลิป รอให้เสร็จสักคลิปก่อน",
}, async (page) => {
  await named(page);
  await click(page, "ลองอีกครั้ง");
  await page.waitForSelector(".mk-leave b");
});

/** The longest words the server has for this press. */
const NO_AUDIO = "ใช้เสียง AI (สร้างเสียง/ถอดเสียง) ครบเพดานรอบนี้แล้ว (Free: 15 นาที/30 วัน) — เรนเดอร์วิดีโอที่ทำไว้ หรือรอรอบถัดไป — อัปเกรดแพ็กเกจ หรือรอรอบถัดไป";
state("retry-refused-long", { job: failed(), creates: [{ status: 403, body: { error: "ai_audio_ceiling", message: NO_AUDIO } }], netErrors: true }, {
  ...failing, note: NO_AUDIO.replaceAll(" — ", " "),
}, async (page) => {
  await named(page);
  await click(page, "ลองอีกครั้ง");
  await page.waitForSelector(".mk-leave b");
});

const STEPS = ["tts", "captions", "keywords", "burn"];
check("every example has its own print, in all four steps, and he prints the words of a clip without one", async () => {
  for (const tile of Object.keys(CREATE_EXAMPLES) as CreateExampleTile[]) {
    const { page, world, close } = await open({ still: true, draft: draftOf(tile), job: job({ currentStep: STEPS[0] }) });
    for (const [index, currentStep] of STEPS.entries()) {
      world.jobs.set("job-1", job({ currentStep }));
      await page.evaluate(() => window.dispatchEvent(new Event("focus")));
      await page.waitForSelector(`.mk-wrap[data-step="${index + 1}"]`);
      await named(page);
      await land(page);
      const pictures = await page.$$eval(".mk-pic img", (images) => images.map((image) => [image.getAttribute("src"), (image as HTMLImageElement).naturalWidth > 0]));
      assert.ok(pictures.length >= 2, `${tile}: nothing is printed in step ${index + 1}`);
      assert.deepEqual([...new Set(pictures.map(String))], [`/create/${tile}/small.jpg,true`], `${tile} in step ${index + 1}`);
      if (process.env.MAKING_SHOTS) await picture(page, `tile-${tile}-${index + 1}`);
    }
    await close();
  }
  const { page, close } = await open({ still: true, draft: draftOf("tips", { createTile: undefined, script: "<b>คำแรก</b> ของคลิปนี้" }) });
  await named(page);
  assert.equal(await page.$eval(".mk-words", (words) => words.textContent), "<b คำแรก</b ของคลิปนี้", "words are words, never a part of the page");
  assert.equal(await page.$$eval(".mk-pic img, .mk-pic b", (nodes) => nodes.length), 0);
  await close();
});

/** The questions: one before the clip stops, one before credits are spent. */
async function dialogFits(page: Page, name: string) {
  for (const [width, height] of SIZES) {
    await page.setViewport({ width, height });
    await land(page);
    assert.deepEqual(await page.evaluate(() => {
      const box = document.querySelector("dialog[open]")!.getBoundingClientRect();
      const title = document.querySelector("dialog h2")!.getBoundingClientRect();
      return {
        small: [...document.querySelectorAll<HTMLElement>("dialog button")].filter((node) => node.offsetHeight < 44).length,
        inside: box.top >= -1 && box.bottom <= innerHeight + 1 && box.left >= -1 && box.right <= innerWidth + 1 && title.right <= innerWidth,
      };
    }), { small: 0, inside: true }, `${name} at ${width}x${height}`);
    if (height === 900 || height === 844 || process.env.MAKING_SHOTS) await picture(page, name);
  }
}

check("stopping asks first, says what it means, and stops once", async () => {
  const { page, world, close } = await open({ still: true });
  await named(page);
  const deletes = () => world.log.filter((entry) => entry.method === "DELETE").length;
  await page.evaluate(() => ([...document.querySelectorAll(".mk-more button")].pop() as HTMLElement).focus());
  await page.keyboard.press("Enter");
  await page.waitForSelector(".mk-ask[open]");
  assert.deepEqual([await page.$eval(".mk-ask h2", (title) => title.getAttribute("aria-label")), await texts(page, ".mk-ask p, .mk-ask button")],
    ["หยุดทำคลิปนี้ไหม", ["ถ้าหยุดตอนนี้ ต้องเริ่มทำใหม่ตั้งแต่ต้น", "ทำต่อ", "หยุดเลย"]]);
  await dialogFits(page, "cancel");
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => !document.querySelector(".mk-ask"));
  assert.equal(await page.evaluate(() => document.activeElement?.textContent), "ยกเลิก", "the focus is back where it was");
  await click(page, "ยกเลิก");
  await click(page, "ทำต่อ");
  await page.waitForFunction(() => !document.querySelector(".mk-ask"));
  assert.equal(deletes(), 0, "nothing is stopped before the answer");
  await click(page, "ยกเลิก");
  await page.waitForSelector(".mk-ask[open]");
  await page.evaluate(() => { const stop = document.querySelectorAll<HTMLElement>(".mk-ask button")[1]; stop.click(); stop.click(); });
  await inState(page, "canceled");
  assert.equal(deletes(), 1);
  assert.equal(await page.evaluate(() => document.activeElement?.tagName), "H1", "a reader goes on at the headline");
  assert.deepEqual((await events(page, "making_canceled")).map(([, properties]) => properties), [{ state: "working", step: 3 }]);
  await click(page, "กลับไปที่สคริปต์");
  assert.equal(await place(page), `/dashboard?from=${PROJECT}`);
  await close();
});

check("a question to stop that has no answer: it says so, and can be asked again", async () => {
  const { page, world, close } = await open({ still: true, deletes: ["cut"], netErrors: true });
  await named(page);
  await click(page, "ยกเลิก");
  await click(page, "หยุดเลย");
  await page.waitForFunction(() => document.querySelector(".mk-leave b")?.textContent === "ยังหยุดไม่ได้");
  assert.equal(await page.$eval(".mk-wrap", (wrap) => wrap.getAttribute("data-state")), "working");
  assert.deepEqual(await events(page, "making_canceled"), []);
  await click(page, "ยกเลิก");
  await click(page, "หยุดเลย");
  await inState(page, "canceled");
  assert.equal(world.jobs.get("job-1")!.status, "canceled");
  await close();
});

check("too late to stop, and it is finished: the page shows that", async () => {
  const { page, close } = await open({ still: true, deletes: ["just finished"], netErrors: true });
  await named(page);
  await click(page, "ยกเลิก");
  await click(page, "หยุดเลย");
  await inState(page, "done");
  await goes(page, `/video-editor?projectId=${PROJECT}`);
  await close();
});

// ── Trying again ───────────────────────────────────────────────────────────

const bodyOf = (world: World) => JSON.parse([...world.started.values()][0].body) as Body;

check("trying again: two quick presses make one clip, like the first one, and its page opens", async () => {
  const { page, world, close } = await open({ job: failed(), draft: draftOf("chaophraya") });
  await named(page);
  await page.evaluate(() => { const go = document.querySelector(".mk-more .pk-go") as HTMLElement; go.click(); go.click(); });
  await goes(page, "/making/job-2");
  await inState(page, "queue");
  await named(page);
  assert.deepEqual([posts(world).length, world.started.size], [1, 1]);
  const body = bodyOf(world);
  assert.deepEqual([body.projectId, body.script, body.idempotencyKey], [PROJECT, CREATE_EXAMPLES.chaophraya.script, "create-retry-job-1"]);
  assert.equal(body.startedFrom, "create", "the server keeps the look of the example only for a clip of the Create page");
  assert.deepEqual((await events(page, "making_retried")).map(([, properties]) => properties), [{ state: "failed", step: 3 }]);
  assert.equal(await page.title(), MAKING);
  await close();
});

check("trying again: the net is cut after the server accepted it, then a reload and another press: one clip", async () => {
  const { page, world, close } = await open({ job: failed(), creates: ["accept and cut"], activeJobId: null, netErrors: true });
  await named(page);
  await click(page, "ลองอีกครั้ง");
  await page.waitForFunction(() => document.querySelector(".mk-leave b")?.textContent === "ยังเริ่มไม่ได้");
  assert.deepEqual(await texts(page, ".mk [role=status]"), ["ยังเริ่มไม่ได้ กดอีกครั้งได้เลย ไม่คิดซ้ำ"], "it is said as well");
  // The project does not tell of the new clip yet: only the key keeps it at one.
  world.activeJobId = null;
  await page.reload();
  await named(page);
  await click(page, "ลองอีกครั้ง");
  await goes(page, "/making/job-2");
  assert.deepEqual([posts(world).length, world.started.size], [2, 1]);
  await close();
});

for (const [when, first] of [["before", true], ["after", false]] as const) {
  check(`trying again: request 1 arrives ${when} request 2: one clip`, async () => {
    const { page, world, close } = await open({ job: failed(), creates: ["late"], netErrors: true });
    await named(page);
    await click(page, "ลองอีกครั้ง");
    await page.waitForFunction(() => document.querySelector(".mk-leave b")?.textContent === "ยังเริ่มไม่ได้");
    if (first) {
      world.onTheWay.pop()!();
      world.activeJobId = "job-1";
    }
    await click(page, "ลองอีกครั้ง");
    await goes(page, "/making/job-2");
    if (!first) world.onTheWay.pop()!();
    assert.equal(world.started.size, 1);
    await close();
  });
}

check("trying again: the clip did start, and the second request has other pictures: that one clip opens", async () => {
  const { page, world, close } = await open({ job: failed(), draft: aiPictures, page: paid(120), creates: ["accept and cut"], netErrors: true });
  await named(page);
  await click(page, "ลองอีกครั้ง");
  await page.waitForSelector(".cr-ask[open]");
  await click(page, "สร้างเลย");
  await page.waitForFunction(() => document.querySelector(".mk-leave b")?.textContent === "ยังเริ่มไม่ได้");
  // The project does not tell of the new clip yet.
  world.activeJobId = null;
  await click(page, "ลองอีกครั้ง");
  await page.waitForSelector(".cr-ask[open]");
  await click(page, "ใช้ภาพสต็อกแทน ไม่ใช้เครดิต");
  await goes(page, "/making/job-2");
  assert.deepEqual(posts(world).map((entry) => entry.body!.idempotencyKey), ["create-retry-job-1", "create-retry-job-1"]);
  assert.deepEqual([world.started.size, bodyOf(world).stockSource], [1, "kie-image"]);
  await close();
});

check("a clip that failed while its project makes a newer one: that one opens", async () => {
  const { page, world, close } = await open({ job: failed(), activeJobId: "job-9" });
  world.jobs.set("job-9", job({ id: "job-9" }));
  await goes(page, "/making/job-9");
  await inState(page, "working");
  assert.equal(posts(world).length, 0);
  await close();
});

check("a clip made of a file, or in another way: the editor has it, nothing is started here", async () => {
  for (const options of [{ job: failed({ type: "chain" }) }, { job: failed(), draft: draftOf("tips", { mode: "upload", createTile: undefined }) }] as Options[]) {
    const { page, world, close } = await open(options);
    await named(page);
    const script = await page.$eval(".mk-more a", (link) => link.getAttribute("href"));
    if (options.draft) assert.equal(script, `/video-editor?projectId=${PROJECT}`);
    await click(page, "ลองอีกครั้ง");
    await goes(page, `/video-editor?projectId=${PROJECT}`);
    assert.equal(posts(world).length, 0);
    await close();
  }
});

check("credits: asked with the amount, nothing is sent before the answer, and then one clip", async () => {
  const { page, world, close } = await open({ job: failed(), draft: aiPictures, page: paid(120) });
  await named(page);
  await page.click(".mk-more .pk-go");
  await page.waitForSelector(".cr-ask[open]");
  assert.deepEqual(await texts(page, ".cr-ask li"), ["ภาพ AI ประมาณ 3 ภาพ ใช้ 6 เครดิต", "ทำเสร็จแล้วจะเหลือ 114 เครดิต"]);
  assert.equal(await page.$eval(".cr-ask h2", (title) => title.getAttribute("aria-label")), "คลิปนี้ใช้ 6 เครดิต");
  await dialogFits(page, "credits");
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => !document.querySelector(".cr-ask"));
  assert.equal(posts(world).length, 0);
  await page.click(".mk-more .pk-go");
  await page.waitForSelector(".cr-ask[open]");
  await click(page, "สร้างเลย");
  await goes(page, "/making/job-2");
  assert.deepEqual([world.started.size, bodyOf(world).stockSource, bodyOf(world).imageEngine, bodyOf(world).targetClipCount], [1, "kie-image", "runpod", 3]);
  await close();
});

check("credits: counted with what there is at the press, not with what there was when the page opened", async () => {
  const none = { minutes: { limit: 100, left: 0 } };
  const { page, world, close } = await open({ job: failed(), page: paid(120), creates: ["accept and cut"], netErrors: true });
  await named(page);
  // The first press costs nothing, and its answer is lost.
  await click(page, "ลองอีกครั้ง");
  await until(() => posts(world).length === 1, "the first request");
  await page.waitForFunction(() => document.querySelector(".mk-leave b")?.textContent === "ยังเริ่มไม่ได้");
  // Meanwhile the minutes are used up: the same press would now take credits.
  world.activeJobId = null;
  world.page = { ...paid(120), ...none };
  await click(page, "ลองอีกครั้ง");
  await page.waitForSelector(".cr-ask[open]");
  assert.deepEqual(await texts(page, ".cr-ask li"), ["นาทีเกินแพ็กเกจ 1 นาที ใช้ 2 เครดิต", "ทำเสร็จแล้วจะเหลือ 118 เครดิต"]);
  assert.equal(posts(world).length, 1, "not sent again without the question");
  // Between the question and the answer the pictures get dearer: more than was agreed, so it is asked again.
  world.draft = aiPictures;
  await click(page, "สร้างเลย");
  await page.waitForFunction(() => document.querySelector(".cr-ask h2")?.getAttribute("aria-label") === "คลิปนี้ใช้ 8 เครดิต");
  assert.equal(posts(world).length, 1, "more than was agreed is not sent");
  await click(page, "สร้างเลย");
  await goes(page, "/making/job-2");
  assert.deepEqual([posts(world).length, world.started.size], [2, 1], "and it is still one clip");
  await close();
});

check("credits: stock pictures instead cost nothing, and the project keeps that", async () => {
  const { page, world, close } = await open({ job: failed(), draft: aiPictures, page: paid(3) });
  await named(page);
  await click(page, "ลองอีกครั้ง");
  await page.waitForSelector(".cr-ask[open]");
  assert.equal(await page.$eval(".cr-ask h2", (title) => title.getAttribute("aria-label")), "เครดิตไม่พอสำหรับภาพ AI");
  await click(page, "ใช้ภาพสต็อกแทน");
  await goes(page, "/making/job-2");
  const [saved] = world.log.filter((entry) => entry.method === "PATCH" && entry.body?.draft).map((entry) => entry.body!);
  assert.deepEqual([(saved.draft as Body).script, saved.draftRevision, saved.expectedDraftRevision], [aiPictures.script, 2, 1], "the words stay, and newer ones are never written over");
  assert.deepEqual([world.draft.brollSource, bodyOf(world).stockSource, bodyOf(world).imageEngine, world.started.size], ["stock", "stock", undefined, 1]);
  await close();
});

check("credits are not live: there is nothing to ask about", async () => {
  const { page, world, close } = await open({ job: failed(), draft: aiPictures, page: { ...paid(0), credits: null } });
  await named(page);
  await click(page, "ลองอีกครั้ง");
  await goes(page, "/making/job-2");
  assert.equal(world.started.size, 1);
  await close();
});

check("a trial with AI pictures: no question about credits, the same pictures", async () => {
  const { page, world, close } = await open({ job: failed(), draft: aiPictures });
  await named(page);
  await click(page, "ลองอีกครั้ง");
  await goes(page, "/making/job-2");
  assert.deepEqual([bodyOf(world).stockSource, bodyOf(world).targetClipCount, bodyOf(world).startedFrom], ["kie-image", 3, "create"]);
  await close();
});

check("time that comes back: said only when the server says so", async () => {
  const { page, world, close } = await open({ job: failed({ refunded: false, refundPending: true }), speed: 20 });
  await inState(page, "failed");
  const strip = () => texts(page, ".mk-steps .now small");
  assert.deepEqual(await strip(), ["กำลังคืนเวลาให้"]);
  world.jobs.set("job-1", failed());
  await page.waitForFunction(() => document.querySelector(".mk-steps .now small")?.textContent === "เวลาที่ใช้คืนให้แล้ว");
  const before = asks(world).length;
  await wait(700);
  assert.equal(asks(world).length, before, "there is nothing more to learn");
  await close();
});

// ── How often it asks ──────────────────────────────────────────────────────

const SPEED = 20;
/** The time between the last questions, in the time of the page. */
const gaps = (world: World, last: number) => {
  const times = asks(world).map((entry) => entry.at).slice(-last - 1);
  return times.slice(1).map((time, index) => (time - times[index]) * SPEED / 1000);
};
const RATES = "it asks every 5 s in view and every 30 s out of view, comes back at once, and stops when the person leaves";
check(RATES, async () => {
  const { page, world, close } = await open({ speed: SPEED });
  await until(() => asks(world).length >= 5, "five questions");
  for (const gap of gaps(world, 3)) assert.ok(gap >= 4.9 && gap < 9, `in view: ${gap.toFixed(1)} s`);
  await show(page, false);
  const before = asks(world).length;
  await until(() => asks(world).length >= before + 3, "three questions out of view");
  for (const gap of gaps(world, 2)) assert.ok(gap >= 29 && gap < 36, `out of view: ${gap.toFixed(1)} s`);
  const hidden = asks(world).length;
  const now = Date.now();
  await show(page, true);
  await until(() => asks(world).length > hidden, "a question when it is in view again");
  assert.ok(Date.now() - now < 600, "at once");
  await click(page, "คลิปของฉัน");
  assert.equal(await place(page), "/videos");
  await page.waitForSelector("#elsewhere");
  await wait(100);
  const left = asks(world).length;
  await wait(900);
  assert.equal(asks(world).length, left, "nothing is asked after the page is left");
  assert.equal(world.log.filter((entry) => entry.method === "DELETE").length, 0, "leaving does not stop the clip");
  assert.deepEqual(await page.evaluate(() => (window as unknown as { __active: unknown[] }).__active), [{ active: true }, { active: false }]);
  assert.equal(await page.title(), "", "the title of the site is back");
  await close();
});

check("after three failures it asks slower; one answer brings the normal pace and the normal words back", async () => {
  const { page, world, close } = await open({ speed: SPEED, netErrors: true });
  await named(page);
  world.ask = { status: 500, body: { error: "internal_error" } };
  const from = asks(world).length;
  await until(() => asks(world).length >= from + 5, "five questions that fail");
  const [slow] = gaps(world, 1);
  assert.ok(slow >= 29 && slow < 36, `after three failures: ${slow.toFixed(1)} s`);
  assert.equal(await heading(page), "กำลังทำคลิป ไปพักได้เลย", "the server did answer: the net is not gone");
  world.ask = "cut";
  await inState(page, "offline");
  world.ask = null;
  await click(page, "ลองเชื่อมต่ออีกครั้ง");
  await inState(page, "working");
  const back = asks(world).length;
  await until(() => asks(world).length >= back + 2, "two more questions");
  assert.ok(gaps(world, 1)[0] < 9);
  await close();
});

check("a question without an answer is given up, and only then the next one goes", async () => {
  const { page, world, close } = await open({ speed: SPEED, asks: ["never"], netErrors: true });
  await inState(page, "working");
  const [first, second] = asks(world).map((entry) => entry.at);
  assert.ok((second - first) * SPEED / 1000 >= 20, "it waited for the answer");
  await close();
});

check("the net goes and comes back: said, and asked again at once", async () => {
  const { page, world, close } = await open({ netErrors: true });
  await named(page);
  await page.setOfflineMode(true);
  await inState(page, "offline");
  world.jobs.set("job-1", job({ currentStep: "burn" }));
  await page.setOfflineMode(false);
  await inState(page, "working");
  await page.waitForSelector('.mk-wrap[data-step="4"]');
  await close();
});

check("a computer whose clock is an hour wrong shows the right time", async () => {
  const { page, close } = await open({ clock: 60 });
  await named(page);
  assert.deepEqual([await heading(page), await texts(page, ".mk-steps .now small span:first-child")], ["กำลังทำคลิป ไปพักได้เลย", ["ผ่านไป 2 นาที"]]);
  await close();
});

check("a screen reader hears each state once, however often the page asks", async () => {
  const { page, world, close } = await open({ job: queued(), speed: SPEED });
  await inState(page, "queue");
  await until(() => asks(world).length >= 5, "five questions");
  world.jobs.set("job-1", job({ currentStep: "tts" }));
  await inState(page, "working");
  const now = asks(world).length;
  await until(() => asks(world).length >= now + 4, "four more");
  assert.deepEqual((await page.evaluate(() => (window as unknown as { __spoken: string[] }).__spoken)).filter((said) => !said.startsWith("กำลังเช็ก")), [
    "อยู่ในคิวแล้ว ไปพักได้เลย อยู่ในคิว เริ่มเองเมื่อถึงลำดับ", "กำลังทำคลิป ไปพักได้เลย กำลังสร้างเสียงพากย์ ขั้นที่ 1 จาก 4",
  ]);
  assert.equal(await page.$$eval(".mk [aria-live], .mk [role=status], .mk [role=alert]", (nodes) => nodes.length), 1, "one voice");
  assert.deepEqual((await events(page)).filter(([name]) => name.startsWith("making_")), [["making_viewed", { state: "queue", step: 0 }]], "counted once, without names or ids");
  await close();
});

// ── It is finished ─────────────────────────────────────────────────────────

const touched = (world: World) => world.log.filter((entry) => entry.method === "PATCH").map((entry) => entry.body);

check("finished in view: it opens by itself, is marked as opened, and the way back does not lead here", async () => {
  const { page, world, close } = await open({ job: job({ currentStep: "burn" }), speed: 4 });
  await named(page);
  const steps = await page.evaluate(() => history.length);
  world.jobs.set("job-1", job({ status: "done" }));
  await inState(page, "done");
  const seen = Date.now();
  assert.equal(await page.title(), "คลิปเสร็จแล้ว | HERO AI Creator Studio");
  await goes(page, `/video-editor?projectId=${PROJECT}`);
  assert.ok(Date.now() - seen >= 200, "the person sees that it is finished first");
  assert.equal(await page.evaluate(() => history.length), steps);
  await until(() => touched(world).length > 0, "marked as opened");
  assert.deepEqual(touched(world), [{ touchLastOpened: true }]);
  assert.deepEqual(await page.evaluate(() => Object.keys(localStorage).filter((key) => localStorage.getItem(key)!.includes("job-1"))), ["studio-opened-clips"]);
  await close();
});

check("finished out of view: it waits, the tab says so, and it opens when the person comes back", async () => {
  const { page, world, close } = await open({ speed: SPEED });
  await named(page);
  await show(page, false);
  world.jobs.set("job-1", job({ status: "done" }));
  await inState(page, "done");
  assert.equal(await page.title(), "คลิปเสร็จแล้ว | HERO AI Creator Studio");
  await wait(500);
  assert.equal(await place(page), "/making/job-1", "nothing opens where nobody looks");
  assert.deepEqual(touched(world), []);
  await show(page, true);
  await goes(page, `/video-editor?projectId=${PROJECT}`);
  assert.deepEqual(touched(world), [{ touchLastOpened: true }]);
  await close();
});

check("finished: the button opens it at once", async () => {
  const { page, world, close } = await open({ job: job({ status: "done" }), hidden: true });
  await named(page);
  await click(page, "ดูคลิป");
  await goes(page, `/video-editor?projectId=${PROJECT}`);
  assert.deepEqual(touched(world), [{ touchLastOpened: true }]);
  await close();
});

// ── Movement, someone else's clip, and people on the old look ──────────────

check("he prints: the roller moves, only by moving layers", async () => {
  const { page, close } = await open();
  await named(page);
  const at = () => page.$eval(".mk-win", (slider) => (slider as HTMLElement).style.transform);
  const first = await at();
  await wait(400);
  assert.notEqual(await at(), first);
  await close();
});

check("a clip of someone else is a clip that does not exist, and is asked for once", async () => {
  const { page, world, close } = await open({ job: null, speed: SPEED, netErrors: true });
  await inState(page, "missing");
  await wait(700);
  assert.equal(asks(world).length, 1);
  assert.equal(world.log.filter((entry) => entry.path.startsWith("/api/editor-projects")).length, 0, "nothing else is asked about it");
  await click(page, "คลิปของฉัน");
  assert.equal(await place(page), "/videos");
  await close();
});

check("the old look: straight to the editor, without a glimpse of the new page or a picture of it", async () => {
  for (const me of [{ ...person, newLookAvailable: false }]) {
    const { page, world, close } = await open({ remembered: false, me });
    await goes(page, `/video-editor?projectId=${PROJECT}`);
    assert.equal(await page.evaluate(() => (window as unknown as { __newPageSeen: boolean }).__newPageSeen), false);
    assert.deepEqual(world.assets.filter((asset) => asset.startsWith("/create/")), []);
    assert.equal(asks(world).length, 1, "asked once, for its project");
    await close();
  }
  const { page, close } = await open({ remembered: false, me: { ...person, newLookAvailable: false }, job: null, netErrors: true });
  await goes(page, "/video-editor");
  await close();
});

check("the old look: the code of the new page is a file of its own, loaded on demand", async () => {
  const result = await build({
    entryPoints: ["src/components/making/making-gate.tsx"], bundle: true, splitting: true, format: "esm", outdir: "out", write: false,
    metafile: true, packages: "external", jsx: "automatic", tsconfig: "tsconfig.json", logLevel: "silent",
  });
  const { outputs } = result.metafile;
  const entry = Object.keys(outputs).find((file) => outputs[file].entryPoint?.endsWith("making-gate.tsx"))!;
  const atOnce = new Set([entry]);
  for (const file of atOnce) for (const { path: next, kind } of outputs[file].imports) if (kind === "import-statement" && outputs[next]) atOnce.add(next);
  const loaded = [...atOnce].flatMap((file) => Object.keys(outputs[file].inputs));
  assert.ok(loaded.some((file) => file.endsWith("making-gate.tsx")));
  assert.deepEqual(loaded.filter((file) => /making-page|print-scene|press\.ts|components\/create\/|wait-view|create-page/.test(file)), []);
});

// ── Run ────────────────────────────────────────────────────────────────────

const failures: string[] = [];
let passed = 0;
try {
  const context = await browser.createBrowserContext();
  const blank = await context.newPage();
  await blank.goto(`${base}/blank`, { waitUntil: "load" });
  ssr = (await serverHtml(blank, ["/making/job-1"]))["/making/job-1"];
  await context.close();

  const queue = checks.filter(([name]) => !only || only.test(name));
  const work = async () => {
    for (let next = queue.shift(); next; next = queue.shift()) {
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
  await Promise.all(Array.from({ length: 5 }, work));
} finally {
  await Promise.race([browser.close(), wait(3_000)]);
  server.close();
}
console.log(`\n${failures.length ? "FAILED" : "PASS"}: ${passed} checks, ${failures.length} failed. Pictures: ${shots}`);
process.exit(failures.length ? 1 : 0);
