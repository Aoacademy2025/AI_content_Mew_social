/**
 * The Create page in a real browser, from fixed answers: every state, every window size, the press and its two
 * dangers (one clip however often it is pressed), the waiting page it opens, and nothing of it for a person on the old look.
 * Run: npm run verify:create-browser   (CREATE_SHOTS=<dir> says where the pictures of the states go, CREATE_ONLY=<words>
 * runs some of the checks, CREATE_SLOW=<times> slows the browser down)
 *
 * No check may depend on how fast the computer is. What must happen first is held by the stand-in server until the check
 * lets it go, what must become true is read again until it is, and the time limits of the page run out when a check says
 * so (`timeUp`). A fixed wait is only there where nothing should happen in it.
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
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
import { eventReader, MARKER } from "./studio-events.mts";

const shots = process.env.CREATE_SHOTS || path.join(tmpdir(), "create-page-shots");
mkdirSync(shots, { recursive: true });
/** How long something may take before a check gives up on it. */
const PATIENCE = 60_000;
const slow = Number(process.env.CREATE_SLOW ?? 1);
const only = process.env.CREATE_ONLY ? new RegExp(process.env.CREATE_ONLY) : null;

// The toast host as the root layout has it.
const toaster = /<Toaster\s[\s\S]*?\n {10}\/>/.exec(readFileSync("src/app/layout.tsx", "utf8").replaceAll("\r\n", "\n"))?.[0];
assert.ok(toaster, "the toast host is in the root layout");
const { appJs, appCss } = await bundleStudio(`
import { Toaster } from "sonner";
import { usePathname } from "next/navigation";
import { DashboardLayout } from "./src/components/layout/dashboard-layout";
import DashboardPage from "./src/app/(dashboard)/dashboard/page";
import VideosPage from "./src/app/(dashboard)/videos/page";
import ClassicDashboard from "./src/components/dashboard/classic-dashboard";
import { MakingGate } from "./src/components/making/making-gate";
import { clipStarted } from "./src/lib/use-active-clips";
window.__clipStarted = clipStarted;
function Body() {
  const path = usePathname();
  const clip = /^\\/making\\/([^/]+)$/.exec(path);
  if (clip) return <MakingGate jobId={decodeURIComponent(clip[1])} />;
  if (path === "/videos") return <VideosPage />;
  return path === "/dashboard" ? <DashboardPage /> : <p id="elsewhere">another page</p>;
}
const tree = <><DashboardLayout><Body /></DashboardLayout>${toaster}</>;
window.__classicOnly = () => renderToString(<><DashboardLayout><ClassicDashboard /></DashboardLayout>${toaster}</>);`, {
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
/** As the script route answers, with the blank lines a model leaves. */
const WRITTEN = { hookText: "เปิดด้วยคำถาม\n\n", bodyText: "เล่าเรื่องบรรทัดหนึ่ง\n  \nเล่าเรื่องบรรทัดสอง", ctaText: "", alternativeHooks: [] };
const WRITTEN_WORDS = "เปิดด้วยคำถาม\nเล่าเรื่องบรรทัดหนึ่ง\nเล่าเรื่องบรรทัดสอง";
const MUSIC = {
  tracks: [{ id: "m1", title: "สบายๆ", filename: "calm.mp3" }, { id: "m2", title: "ยิ่งใหญ่", filename: "epic.mp3" }],
  userTracks: [{ id: "u1", title: "เพลงของร้าน", filename: "mine.mp3" }],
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
  data: CreatePageData | null | ((from: string | null, style: string | null) => CreatePageData);
  /** Requests for the page data wait until `letDataGo`. */
  holdData?: boolean;
  heldData: (() => void)[];
  scriptAfter?: number;
  /** What has changed on the server since the page was read: another tab used minutes or credits. */
  numbers?: Partial<CreateNumbers>;
  /** Requests to this path get no answer, and the connection stays open. */
  silent?: string;
  draft: (request: Body) => Body;
  /** What `/api/music` lists. */
  music: { tracks: Body[]; userTracks: Body[] };
  /** What the writing help does, one after the other; after that it answers. */
  generates: ("answer" | "hold" | "cut" | { status: number; body: Body })[];
  /** What happens to the job requests, one after the other; after that they are accepted. */
  jobs: ("accept" | "accept and cut" | "accept and hold the answer" | "late" | "hold" | { status: number; body: Body } | ((raw: string) => Exclude<Answer, "cut">))[];
  /** The same for `prepare`. */
  prepares: ("answer" | "late" | "hold" | { status: number; body: Body })[];
  /** What `prepare` has to say about the clip it made. */
  notices?: string[];
  /** Clips the menu tells about: made now, and finished. */
  making?: Body[];
  finished?: Body[];
  /** What `/api/editor-projects` and `/api/videos` list. */
  listed?: { projects: Body[]; videos: Body[]; answer?: "hold" | "refuse" };
  log: { method: string; path: string; body: Body | null }[];
  assets: string[];
  /** The words each project holds. */
  projects: Map<string, unknown>;
  /** The project of each request: the same request of the same attempt gets the same one, as on the server. */
  made: Map<string, string>;
  started: Map<string, { id: string; body: string }>;
  charges: number;
  /** Requests that are still on their way to the server. */
  onTheWay: (() => void)[];
};
const worlds = new Map<string, World>();
const counted = eventReader();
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

function dataOf(world: World, from: string | null, style: string | null = null): CreatePageData {
  const data = typeof world.data === "function" ? world.data(from, style) : world.data ?? trial;
  return world.numbers ? withNumbers(data, { ...data, ...world.numbers }) : data;
}

function prepareClip(world: World, request: Body): Exclude<Answer, "cut"> {
  const job = world.started.get(`create-${request.attemptId}`);
  const { minutes, credits, aiImages } = dataOf(world, null);
  const numbers = { minutes, credits, aiImages };
  if (job) return { body: { projectId: (JSON.parse(job.body) as Body).projectId, jobId: job.id, ...numbers } };
  if (request.lookupOnly) return { body: { projectId: null, jobId: null, ...numbers } };
  const same = JSON.stringify({ ...request, projectId: undefined, telemetrySession: undefined });
  const projectId = String(request.projectId ?? world.made.get(same) ?? `project-${world.projects.size + 1}`);
  if (!request.projectId) world.made.set(same, projectId);
  world.projects.set(projectId, request.script);
  return { body: { projectId, draft: world.draft(request), notices: world.notices ?? [], hasPersistedVisualPin: false, ...numbers } };
}

function letDataGo(world: World) {
  world.holdData = false;
  world.heldData.splice(0).forEach((go) => go());
}

async function answer(world: World, pathname: string, url: URL, raw: string): Promise<Answer | null> {
  if (pathname === world.silent) await new Promise(() => {});
  if (pathname === "/api/user/me") return world.me ? { body: world.me } : { status: 500, body: { error: "internal" } };
  if (pathname === "/api/create-page") {
    if (world.holdData) await new Promise<void>((resolve) => world.heldData.push(resolve));
    return world.data ? { body: dataOf(world, url.searchParams.get("from"), url.searchParams.get("style")) } : { status: 500, body: { error: "internal" } };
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
  if (pathname === "/api/music") return { body: world.music };
  if (pathname === "/api/scripts/generate") {
    const plan = world.generates.shift() ?? "answer";
    if (plan === "cut") return "cut";
    if (typeof plan === "object") return plan;
    if (plan === "hold") await new Promise<void>((resolve) => world.onTheWay.push(resolve));
    return { body: WRITTEN };
  }
  // The lamp in the top bar asks this on every page. What it does is checked in verify-studio-look-browser.
  if (pathname === "/api/videos/jobs/active") return { body: { making: world.making ?? [], ready: world.finished ?? [], failed: [] } };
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
    if (plan === "accept and hold the answer") await new Promise<void>((resolve) => world.onTheWay.push(resolve));
    return plan === "accept and cut" ? "cut" : result;
  }
  // The waiting page asks for the clip that was started, and for its project.
  const asked = /^\/api\/videos\/jobs\/([^/]+)$/.exec(pathname)?.[1];
  if (asked) {
    const job = [...world.started.values()].find((entry) => entry.id === asked);
    if (!job) return { status: 404, body: { error: "not_found" } };
    return { body: { id: asked, type: "create", status: "queued", currentStep: null, createdAt: new Date().toISOString(), startedAt: null, projectId: (JSON.parse(job.body) as Body).projectId } };
  }
  const project = /^\/api\/editor-projects\/([^/]+)$/.exec(pathname)?.[1];
  if (project) {
    const job = [...world.started.values()].find((entry) => (JSON.parse(entry.body) as Body).projectId === project);
    return { body: { project: { id: project, draft: { mode: "script", script: world.projects.get(project), createTile: "unboxing" }, draftRevision: 1, activeJobId: job?.id ?? null, hasPersistedVisualPin: false } } };
  }
  if (world.listed && pathname === "/api/editor-projects") {
    if (world.listed.answer === "refuse") return { status: 500, body: { error: "fixture" } };
    if (world.listed.answer === "hold") await new Promise<void>((resolve) => world.onTheWay.push(resolve));
    return { body: { projects: world.listed.projects } };
  }
  if (world.listed && pathname === "/api/videos") return { body: world.listed.videos };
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
  if (pathname === "/api/telemetry") {
    counted.keep(raw);
    return send("application/json", "{}");
  }
  if (world && pathname.startsWith("/api/")) world.log.push({ method: req.method ?? "GET", path: pathname, body: raw ? JSON.parse(raw) as Body : null });
  // A track of the library: the sound of a voice sample stands in for it.
  if (/^\/api\/music\/[^/]+\.mp3$/.test(pathname)) return send("audio/mpeg", readFileSync("public/create/voices/Aoede.mp3"));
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

type Options = Partial<Pick<World, "me" | "data" | "holdData" | "scriptAfter" | "draft" | "jobs" | "prepares" | "numbers" | "music" | "generates" | "notices" | "making" | "finished" | "listed">> & {
  width?: number;
  height?: number;
  query?: string;
  /** False = the first visit of this browser: it does not know the look yet. */
  remembered?: boolean;
  still?: boolean;
  saveData?: boolean;
  costLine?: { bold: string; rest: string };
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
    me: person, heldData: [], jobs: [], prepares: [], music: MUSIC, generates: [], ...options, data,
    draft: options.draft ?? draftOf(typeof data === "function" ? data(null) : data),
    log: [], assets: [], projects: new Map(), made: new Map(), started: new Map(), charges: 0, onTheWay: [],
  };
  worlds.set(id, world);
  const context = await browser.createBrowserContext();
  await context.setCookie({ name: "case", value: id, domain: "127.0.0.1", path: "/" });
  const page = await context.newPage();
  page.setDefaultTimeout(PATIENCE);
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
  if (slow > 1) await page.emulateCPUThrottling(slow);
  await page.evaluateOnNewDocument((remembered, saveData, costLine, noStorage) => {
    if (noStorage) {
      for (const name of ["localStorage", "sessionStorage"]) {
        Object.defineProperty(window, name, { get() { throw new DOMException("denied", "SecurityError"); } });
      }
    } else if (remembered) localStorage.setItem("studio-look-available", "1");
    const limits: [number, AbortController][] = [];
    AbortSignal.timeout = (ms) => {
      const controller = new AbortController();
      limits.push([ms, controller]);
      return controller.signal;
    };
    Object.assign(window, { __timeUp: (first?: number) => limits.splice(0, first ?? limits.length).map(([ms, controller]) => {
      controller.abort(new DOMException("time is up", "TimeoutError"));
      return ms;
    }) });
    if (saveData) Object.defineProperty(navigator, "connection", { value: { saveData: true } });
    Object.assign(window, { __costLine: costLine, __oldPageSeen: false, __sounds: [] });
    const play = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function () {
      if (this.tagName === "AUDIO") {
        (window as unknown as { __sounds: HTMLMediaElement[] }).__sounds.push(this);
        // A sample lasts two seconds: a check must not have to be there before it is over.
        this.loop = true;
      }
      return play.call(this);
    };
    const look = () => {
      const main = document.querySelector("main");
      const inside = main?.firstElementChild;
      if (inside && !inside.classList.contains("pk") && inside.id !== "elsewhere" && getComputedStyle(main!).visibility === "visible") {
        Object.assign(window, { __oldPageSeen: true });
      }
      requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  }, options.remembered !== false, options.saveData === true, options.costLine ?? null, options.noStorage === true);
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
});
/** Reads until it is what it should be. */
async function becomes<T>(read: () => Promise<T>, wanted: T, name?: string) {
  const end = Date.now() + PATIENCE;
  let now = await read();
  while (!isDeepStrictEqual(now, wanted) && Date.now() < end) {
    await wait(40);
    now = await read();
  }
  assert.deepEqual(now, wanted, name);
}
/** The time limit of everything the page is waiting for runs out, or only of what it asked first; the answer is how long those limits are. */
const timeUp = (page: Page, first?: number) => page.evaluate((count) => (window as unknown as { __timeUp: (first?: number) => number[] }).__timeUp(count), first);
const asks = (world: World, where: string) => world.log.filter((entry) => entry.path === where).length;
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
const costIs = (page: Page, line: string) => becomes(() => cost(page), line);
const words = (page: Page) => page.evaluate(() => (document.querySelector("#create-script") as HTMLTextAreaElement).value);
const chosen = (page: Page) => page.evaluate(() => document.querySelector(".cr-pick[aria-checked=true]")?.getAttribute("data-tile"));
const press = (page: Page) => page.evaluate(() => (document.querySelector(".cr-go .pk-go") as HTMLElement).click());
const choose = (page: Page, id: string) => page.evaluate((tile) => (document.querySelector(`.cr-pick[data-tile="${tile}"]`) as HTMLElement).click(), id);
const says = (page: Page, text: string) => page.waitForFunction(
  (wanted) => document.querySelector("#create-cost")?.textContent?.replace(/\s+/g, " ").includes(wanted), {}, text,
).catch(async (error) => { throw new Error(`"${text}" is never said, only "${await cost(page)}"`, { cause: error }); });
const pressable = (page: Page) => page.waitForFunction(() => document.querySelector(".cr-go .pk-go")?.textContent === "สร้างคลิป");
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
const asked = (page: Page, title: string) => page.waitForFunction((text) => document.querySelector(".cr-ask h2")?.getAttribute("aria-label") === text, {}, title);
const answerWith = (page: Page, text: string) => page.evaluate((wanted) => [...document.querySelectorAll<HTMLElement>(".cr-ask button")].find((node) => node.textContent === wanted)!.click(), text);
async function until(what: () => boolean) {
  const end = Date.now() + PATIENCE;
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
/** The page where the one clip that was started can be waited for. `projectId`: and it is the clip of this project. */
function itsPage(world: World, projectId?: string): string {
  assert.equal(world.started.size, 1);
  const [job] = world.started.values();
  if (projectId) assert.equal((JSON.parse(job.body) as Body).projectId, projectId);
  return `/making/${job.id}`;
}
const elsewhere = (page: Page) => page.waitForFunction(() => location.pathname !== "/dashboard" && location.pathname + location.search)
  .then((handle) => handle.jsonValue(), async (error) => { throw new Error(`still here: "${await cost(page)}"`, { cause: error }); });

// ── What must hold in every state and every window ─────────────────────────

async function fits(page: Page, name: string) {
  await land(page);
  await becomes(() => page.evaluate(() => {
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
  }), [], name);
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

check("onboarding skip, reload and replay from another page", async () => {
  const { page, close } = await open({ width: 360, height: 640, me: { ...person, firstClipPath: true } });
  await page.waitForSelector(".tour-panel[open]");
  await page.click(".tour-actions button");
  await page.waitForSelector(".tour-panel", { hidden: true });
  await page.reload();
  await ready(page);
  await page.waitForFunction(() => !!document.querySelector(".cr-pick[data-chosen]"));
  assert.equal(await page.$(".tour-panel"), null);
  await page.goto(base + "/dashboard?tour=first");
  await ready(page);
  await page.waitForSelector(".tour-tip", { visible: true });
  assert.equal(new URL(page.url()).searchParams.has("tour"), false);
  await page.click(".tour-tip button");
  await page.waitForSelector(".tour-tip", { hidden: true });
  await page.click(".tour-trigger");
  await page.waitForSelector(".tour-panel[open]");
  await page.keyboard.press("Escape");
  await page.waitForSelector(".tour-panel", { hidden: true });
  await close();
});

for (const [width, height] of [[1440, 900], [390, 844]]) {
  for (const firstClipPath of [false, true]) {
    check(`onboarding ${width} ${firstClipPath ? "first" : "returning"}`, async () => {
      const { page, world, close } = await open({ width, height, still: true, me: { ...person, firstClipPath } });
      const shot = async (name: string) => {
        if (!process.env.CREATE_SHOTS) return;
        await page.screenshot({ path: path.join(shots, `${width}-${name}.png`) as `${string}.png` });
      };
      const tip = async (step: number) => {
        await page.waitForFunction((n) => document.querySelector(".tour-tip h2 span")?.textContent === n + "/4", {}, step);
        await page.waitForSelector(".tour-tip", { visible: true });
        assert.ok(await page.evaluate(() => {
          const card = document.querySelector(".tour-tip")!.getBoundingClientRect();
          const item = document.querySelector("[data-tour-focus]")!.getBoundingClientRect();
          return card.top >= 0 && card.bottom <= innerHeight && card.left >= 0 && card.right <= innerWidth &&
            (card.top >= item.bottom || card.bottom <= item.top);
        }), "the hint is in view and clears the highlighted control");
      };
      await page.waitForSelector(".tour-panel[open]");
      assert.equal(await page.$eval(".tour-panel h2", el => el.textContent), firstClipPath ? "ทำคลิปแรกกัน" : "HERO โฉมใหม่");
      await shot(firstClipPath ? "start" : "welcome");
      await page.click(".tour-panel .tour-go");
      for (let i = 1; i <= (firstClipPath ? 3 : 4); i++) {
        await tip(i);
        await shot((firstClipPath ? "clip" : "menu") + i);
        if (firstClipPath && i === 3) {
          assert.equal(await page.$(".tour-tip .tour-go"), null);
          break;
        }
        await page.click(firstClipPath && i === 1 ? ".cr-pick:not([data-chosen])" : ".tour-tip .tour-go");
      }
      assert.equal(world.charges, 0, "a tour never orders a clip");
      if (firstClipPath) {
        const pending = await page.evaluate(() => {
          const started = (account: string) => window.dispatchEvent(new CustomEvent("studio:clip-started", {
            detail: { account, project: "my project" },
          }));
          started("someone-else");
          const key = "studio:intro-v1:clerk-1";
          const other = sessionStorage.getItem(key);
          started("person-1");
          return [other, sessionStorage.getItem(key)];
        });
        assert.deepEqual(pending, [null, "/clip/my%20project"]);
      }
      await page.reload();
      await ready(page);
      await page.click(".tour-trigger");
      await page.waitForSelector(".tour-list");
      assert.equal(await page.$eval(".tour-list a", a => a.getAttribute("href")), "/docs/getting-started");
      await shot("help");
      await page.click(".tour-list button");
      await tip(1);
      await page.keyboard.press("Escape");
      await page.waitForSelector(".tour-tip", { hidden: true });
      await close();
    });
  }
}

/** A state: what the button and the cost line say, a picture on a computer and on a phone, and all seven windows. */
function state(name: string, options: Options, expected: { button: string; cost: string }, act?: (page: Page, world: World) => Promise<void>, extra?: (page: Page, world: World) => Promise<void>) {
  check(`state: ${name}`, async () => {
    const { page, world, close } = await open(options);
    if (!options.holdData) await ready(page);
    await act?.(page, world);
    await costIs(page, expected.cost);
    assert.equal(await button(page), expected.button);
    if (!act) await wait(1_200);
    await picture(page, name);
    for (const [width, height] of SIZES) {
      await page.setViewport({ width, height });
      await fits(page, `${name} at ${width}x${height}`);
      // Only in a row that scrolls out of the window may a name wait.
      const waiting = () => page.$$eval(".cr-wall:not([aria-hidden])", (walls) => walls.filter((wall) => getComputedStyle(wall).overflowX === "visible")
        .flatMap((wall) => [...wall.querySelectorAll(".n")].filter((node) => getComputedStyle(node).visibility === "hidden").map((node) => node.textContent)));
      await becomes(waiting, [], `${name} at ${width}x${height}: names that are not shown`);
      if (width === 390 && height === 844 && name === "ready") assert.equal(await page.$eval(".cr-wall", (wall) => getComputedStyle(wall).overflowX), "visible", "a tall phone shows all clips at once");
      if (width === 390 && height === 844) await picture(page, name);
      else if (width !== 1440 && process.env.CREATE_SHOTS) await picture(page, name);
    }
    await extra?.(page, world);
    await close();
  });
}

const twelve = { button: "สร้างคลิป", cost: "ใช้โควตาประมาณ 1 นาที จากที่เหลือ 12 นาที" };
state("ready", {}, twelve);
state("trial-ai", { data: { ...trial, selectedId: "ayutthaya" } }, { button: "สร้างคลิป", cost: "ใช้โควตาประมาณ 1 นาที และภาพ AI 3 ภาพ เหลือ 12 นาที ภาพ AI 8 ภาพ" });
state("credits", { data: { ...paid, selectedId: "ayutthaya" } }, { button: "สร้างคลิป", cost: "ใช้โควตาประมาณ 1 นาที และ 6 เครดิต เหลือ 88 นาที 120 เครดิต" });
// The longest line there is. The rules that make it are not in this branch yet, so the words are fixed.
state("longest-line", { data: { ...paid, selectedId: "ayutthaya" }, costLine: { bold: "ใช้โควตาประมาณ 2 นาที ภาพ AI 7 ภาพ และ 2 เครดิต", rest: "เหลือ 1 นาที ภาพ AI 8 ภาพ 12 เครดิต" } },
  { button: "สร้างคลิป", cost: "ใช้โควตาประมาณ 2 นาที ภาพ AI 7 ภาพ และ 2 เครดิต เหลือ 1 นาที ภาพ AI 8 ภาพ 12 เครดิต" });
state("empty", {}, { button: "สร้างคลิป", cost: "ยังไม่มีสคริปต์ เหลือ 12 นาที" }, async (page) => {
  await write(page, "");
  await page.evaluate(() => (document.activeElement as HTMLElement).blur());
});
state("pressed-empty", {}, { button: "สร้างคลิป", cost: "ใส่สคริปต์ก่อนนะ แล้วกดสร้างคลิปได้เลย" }, async (page) => {
  await write(page, "");
  await press(page);
  assert.equal(await page.evaluate(() => document.activeElement?.id), "create-script", "the cursor is in the box");
});
state("loading", { holdData: true }, { button: "สร้างคลิป", cost: "กำลังเปิดคลิปตัวอย่าง รอสักครู่" });
state("quota", { data: { ...trial, state: "quota", minutes: { limit: 15, left: 0 } } }, { button: "ดูแพ็กเกจ", cost: "ใช้ครบ 15 นาทีแล้ว สคริปต์นี้ยังอยู่ครบ" });
state("ended", { data: { ...trial, plan: "FREE", state: "ended", minutes: { limit: 5, left: 5 }, maxClipMinutes: 1, aiImages: { paidBy: "none" } } },
  { button: "สร้างคลิป", cost: "ครบ 7 วันแล้ว ตอนนี้เป็นแผน Free ยังสร้างได้ 5 นาที ใน 30 วัน คลิปละไม่เกิน 1 นาที" });
state("free", { data: free }, { button: "สร้างคลิป", cost: "ใช้โควตาประมาณ 1 นาที จากที่เหลือ 5 นาที" });
state("locked", { data: free }, { button: "ดูแพ็กเกจ", cost: "แนวนี้ใช้ภาพ AI ใช้ได้ในแผน Pro" }, async (page) => { await choose(page, "ayutthaya"); await wait(900); });
for (const id of ["doodle", "compare", "tips"] as const) {
  state(`free-${id}`, { data: { ...free, selectedId: id } }, { button: "สร้างคลิป", cost: "ใช้โควตาประมาณ 1 นาที จากที่เหลือ 5 นาที" });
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
check("news of a finished clip hangs in the bar: the bar behind it is red, and the page still fits", async () => {
  const { page, close } = await open({ finished: [{ jobId: "job-0", projectId: "project-0", title: "กาแฟแก้วละ 20 บาท", at: new Date().toISOString() }] });
  await ready(page);
  await page.waitForSelector(".pk-slip");
  const bar = () => page.evaluate(() => {
    const top = document.querySelector(".pk-top")!;
    // On a computer the slip hangs over the page, and the ground of the page runs on under the bar.
    return { slipInBar: top.getBoundingClientRect().bottom >= document.querySelector(".pk-slip")!.getBoundingClientRect().bottom, ground: getComputedStyle(top).backgroundColor };
  });
  for (const [width, height] of SIZES) {
    await page.setViewport({ width, height });
    const phone = width <= 760;
    await becomes(bar, { slipInBar: phone, ground: phone ? "rgb(255, 61, 31)" : "rgba(0, 0, 0, 0)" }, `${width}x${height}`);
    if (phone || width === 1440) await picture(page, "news");
  }
  await close();
});
check("choice buttons and scroll bars are drawn for light paper, though the site is dark", async () => {
  const { page, close } = await open({ data: paid });
  await page.evaluate(() => { document.documentElement.style.colorScheme = "dark"; });
  await ready(page);
  await openSheet(page, "more");
  assert.deepEqual(await page.evaluate((sheet) => [".cr", "#create-script", sheet, `${sheet} input[type=radio]`].map((one) => getComputedStyle(document.querySelector(one)!).colorScheme), SHEET), ["light", "light", "light", "light"]);
  // The site gives every element a dark scroll bar of its own.
  const bars = () => page.evaluate(() => [getComputedStyle(document.body).scrollbarColor, ...new Set([...document.querySelectorAll(".cr, .cr *")].map((one) => getComputedStyle(one).scrollbarColor))]);
  const [site, ...here] = await bars();
  assert.notEqual(site, "auto", "the styles of the site are loaded");
  assert.deepEqual(here, ["rgb(11, 11, 11) rgba(0, 0, 0, 0)"]);
  await picture(page, "sheet-scroll-bar");
  await close();
});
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
  assert.equal(await elsewhere(page), itsPage(world));
  assert.equal(posts(world, "/api/videos/jobs").length, 1, "a second press while it is busy does nothing");
  oneClip(world);
  await page.waitForFunction(() => document.querySelector("h1")?.getAttribute("aria-label") === "อยู่ในคิวแล้ว", { timeout: 20_000 });
  assert.equal(await page.evaluate(() => (window as unknown as { __oldPageSeen: boolean }).__oldPageSeen), false, "nothing else is seen on the way");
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

/** The same on a page that has nothing but a button which changes its words: what the computer itself needs. The quickest
 *  of five, because one that was held up by chance would make room for a slow page. */
async function barePress(page: Page) {
  const times: number[] = [];
  while (times.length < 5) {
    await page.evaluate(() => {
      document.body.innerHTML = '<div class="cr-go"><button class="pk-go">สร้างคลิป</button></div>';
      const node = document.querySelector("button")!;
      node.onclick = () => { node.textContent = "กำลังสร้าง"; };
    });
    times.push(await doubleClick(page));
  }
  return Math.min(...times);
}

check("a press: at once, one clip, only what was shown, and nothing before it", async () => {
  const { page, world, close } = await open();
  await ready(page);
  await wait(600);
  assert.equal(world.log.filter((entry) => entry.method !== "GET").length, 0, "nothing is written before a press");
  assert.equal(world.log.filter((entry) => entry.path === "/api/create-page").length, 1, "the page is mounted once");
  await doubleClick(page);
  assert.equal(await elsewhere(page), itsPage(world));
  const [prepared] = posts(world, "/api/create-page/prepare");
  const { attemptId, ...request } = prepared.body!;
  assert.deepEqual(request, { target: "job", tileId: "unboxing", script: CREATE_EXAMPLES.unboxing.script, scriptFromAi: false, adjust: {}, telemetrySession: "session-1" });
  const [job] = posts(world, "/api/videos/jobs");
  assert.equal(job.body!.idempotencyKey, `create-${attemptId}`);
  assert.equal(job.body!.confirmedMeteredMinutes, 1);
  assert.equal(job.body!.projectId, "project-1");
  assert.equal(world.charges, 1);
  await page.waitForFunction(() => (window as unknown as { __events: [string][] }).__events.some(([event]) => event === "making_viewed"));
  assert.deepEqual(await events(page), [
    ["create_page_viewed", { state: "ready", tiles: "with_ai_images", lastClip: false }],
    ["editor_create_pressed", { tile: "unboxing", aiImages: false, asksCredits: false }],
    ["making_viewed", { state: "queue", step: 0 }],
  ]);
  await close();
});

check("a press: the lamp in the menu is asked for at once", async () => {
  const { page, world, close } = await open();
  await ready(page);
  const where = "/api/videos/jobs/active";
  await until(() => asks(world, where) === 1);
  await press(page);
  await elsewhere(page);
  const started = Date.now();
  // Nothing is being made as far as the menu knows, so nothing else makes it ask again so soon.
  await until(() => asks(world, where) === 2);
  assert.ok(Date.now() - started < 5_000, `${Date.now() - started} ms after the clip started`);
  await close();
});

const WATCH = "a press: the button has its new words within 100 ms";
check(WATCH, async () => {
  const context = await browser.createBrowserContext();
  const empty = await context.newPage();
  await empty.evaluateOnNewDocument("globalThis.__name = (fn) => fn");
  if (slow > 1) await empty.emulateCPUThrottling(slow);
  await empty.goto(`${base}/blank`, { waitUntil: "load" });
  const most = 100 * slow;
  const end = Date.now() + 45_000;
  const own: number[] = [];
  let computer = Infinity;
  // Again on a new page until the computer is quiet enough to tell. A page that is slow is slow each time.
  do {
    const { page, close } = await open();
    await ready(page);
    await wait(600);
    computer = Math.min(computer, await barePress(empty));
    own.push(await doubleClick(page));
    await close();
  } while (Math.min(...own) - computer >= most && (Date.now() < end || own.length < 3));
  await context.close();
  const times = `${own.map(Math.round).join(", ")} ms, of which ${Math.round(computer)} are the computer's`;
  assert.ok(Math.min(...own) - computer < most, `the button changed after ${times}`);
  console.log(`      the button changed after ${times}`);
});

check("one clip: the net is cut after the job was accepted, then pressed again", async () => {
  const { page, world, close } = await open({ jobs: ["accept and cut"], netErrors: true });
  await ready(page);
  await press(page);
  await says(page, "ยังเริ่มไม่ได้");
  assert.equal(world.charges, 1, "the server did accept it");
  await press(page);
  assert.equal(await elsewhere(page), itsPage(world));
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
    assert.equal(place, itsPage(world), "the clip that opens is the clip that was started");
    assert.equal(job.script, first ? CREATE_EXAMPLES.unboxing.script : "คำใหม่ทั้งหมด");
    await close();
  });
}

const no = { status: 403, body: { error: "quota_exceeded", message: "นาทีไม่พอ" } };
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
    assert.equal(place, itsPage(world));
    oneClip(world);
    await close();
  });
}

check("one clip: reloaded while the answer was missing", async () => {
  const { page, world, close } = await open({ jobs: ["accept and cut"], netErrors: true });
  await ready(page);
  await press(page);
  await says(page, "ยังเริ่มไม่ได้");
  await page.reload();
  assert.equal(await elsewhere(page), itsPage(world), "the clip that did start opens by itself");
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
  assert.equal(place, itsPage(world));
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
  await costIs(page, "ใช้โควตาประมาณ 1 นาที จากที่เหลือ 1 นาที");
  world.numbers = { minutes: { limit: 100, left: 0 } };
  await press(page);
  await asked(page, "คลิปนี้ใช้ 2 เครดิต");
  assert.equal(posts(world, "/api/videos/jobs").length, 0, "nothing was started for credits that were not agreed to");
  await answerWith(page, "กลับไปแก้");
  await costIs(page, "ใช้โควตาประมาณ 1 นาที และ 2 เครดิต เหลือ 0 นาที 50 เครดิต");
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
    data: { ...paid, selectedId: "ayutthaya", minutes: { limit: 100, left: 1 } }, jobs: [tooManyJobs, tooManyJobs, tooManyJobs, tooManyJobs], netErrors: true,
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
  await until(() => posts(world, "/api/videos/jobs").length === 3);
  await says(page, "ทำพร้อมกันได้ 3 คลิป");
  await press(page);
  await until(() => posts(world, "/api/videos/jobs").length === 4);
  await says(page, "ทำพร้อมกันได้ 3 คลิป");
  assert.equal(await page.$(".cr-ask"), null, "the new amount was agreed to as well");
  await page.reload();
  await ready(page);
  await press(page);
  await elsewhere(page);
  const bodies = posts(world, "/api/videos/jobs").map((entry) => JSON.stringify(entry.body));
  assert.deepEqual([bodies.length, new Set(bodies).size], [5, 1], "the same request with the same key, also after a reload");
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
  await costIs(page, "ใช้โควตาประมาณ 1 นาที จากที่เหลือ 88 นาที");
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
    const first = await elsewhere(page);
    assert.equal(first, itsPage(world, "project-1"), "the clip that did start");
    oneClip(world);
    assert.equal((await kept(page))?.script, "เรื่องถัดไป");
    await page.goto(`${base}/dashboard`);
    await ready(page);
    assert.equal(await words(page), "เรื่องถัดไป");
    await press(page);
    const second = await elsewhere(page);
    assert.equal(second, `/making/${[...world.started.values()][1]?.id}`);
    assert.notEqual(second, first, "and is a clip of its own");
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
  // The page that was left tells it last: by then it has let go of what it lets go of.
  await told(page);
  assert.deepEqual([await words(page), (await kept(page))?.script], ["เรื่องถัดไป", "เรื่องถัดไป"]);
  await press(page);
  assert.equal(await elsewhere(page), itsPage(world, "project-1"), "one key, so the clip that did start opens");
  oneClip(world);
  assert.equal((await kept(page))?.script, "เรื่องถัดไป");
  await close();
});

/** Press, leave while `prepare` is on its way, and come back. */
async function leaveDuringPress(page: Page, world: World, script: string) {
  await ready(page);
  await write(page, script);
  await press(page);
  await until(() => world.onTheWay.length === 1);
  await go(page, "/updates");
  await page.waitForSelector("#elsewhere");
  await go(page, "/dashboard");
  await ready(page);
  assert.equal(await words(page), script);
}

for (const [who, first] of [["the page that was left", true], ["the page after it", false]] as const) {
  for (const next of ["คำของฉัน", "เรื่องถัดไป"]) {
    const other = next !== "คำของฉัน";
    check(`left during a press, pressed again with ${other ? "other" : "the same"} words, ${who} is first: one clip`, async () => {
      const { page, world, close } = await open({ prepares: ["hold"] });
      await leaveDuringPress(page, world, "คำของฉัน");
      if (other) await write(page, next);
      const left = world.onTheWay.pop()!;
      if (first) {
        left();
        await until(() => world.charges === 1);
        // The page on the screen has the key already: it does not matter that the clip starts now.
        await told(page);
      }
      await press(page);
      const place = await elsewhere(page);
      if (!first) {
        const before = asks(world, "/api/create-page/prepare");
        left();
        await wait(300);
        assert.equal(asks(world, "/api/create-page/prepare"), before);
      }
      const job = oneClip(world);
      assert.equal(place, itsPage(world, String(job.projectId)));
      assert.equal(job.script, first ? "คำของฉัน" : next);
      assert.equal((await kept(page))?.script, first && other ? "เรื่องถัดไป" : undefined, "the words of the clip go, other words stay");
      await close();
    });
  }
}

// ── A clip that starts when its page is gone ───────────────────────────────

const STARTED = "คลิปของคุณเริ่มทำแล้ว";
const toasts = (page: Page) => page.$$eval("[data-sonner-toast]:not([data-removed=true]) [data-title]", (titles) => titles.map((title) => title.textContent));
const told = (page: Page) => becomes(() => toasts(page), [STARTED]);
const frames = (page: Page) => page.evaluate(async () => {
  for (let frame = 0; frame < 10; frame += 1) await new Promise((resolve) => requestAnimationFrame(resolve));
});
/** With the mouse, so a button that is covered is not pressed. */
async function onToast(page: Page, label: string) {
  await land(page);
  const [node] = await page.$$(`xpath/.//li[@data-sonner-toast and not(@data-removed="true")]//button[text()="${label}"]`);
  await node.click();
}
/** Press, and leave for another page of the app while the job request is on its way. */
async function leaveDuringJob(page: Page, world: World, to = "/updates") {
  await page.evaluate(() => {
    const real = window.fetch;
    window.fetch = async (...request) => {
      const response = await real(...request);
      if (!String(request[0]).endsWith("/api/videos/jobs")) return response;
      const body: unknown = await response.json();
      return Object.assign(response, { json: async () => { Object.assign(window, { __answerRead: true }); return body; } });
    };
  });
  await press(page);
  await until(() => world.onTheWay.length === 1);
  await go(page, to);
  await page.waitForSelector("#elsewhere");
}
/** The answer for the page that was left arrives, and that page has done with it what it does. */
async function answerArrives(page: Page, world: World) {
  // The toast host takes a toast away a few frames after it is told to: a new one must not go with it.
  await frames(page);
  world.onTheWay.pop()!();
  await page.waitForFunction(() => "__answerRead" in window);
  await frames(page);
}

check("left during the job request, the answer comes before the return: the person is told, and the button leads to the clip", async () => {
  const { page, world, close } = await open({ jobs: ["hold"] });
  await ready(page);
  await leaveDuringJob(page, world);
  await answerArrives(page, world);
  await told(page);
  assert.equal(await page.evaluate(() => location.pathname), "/updates", "the person is not moved");
  await go(page, "/dashboard");
  await ready(page);
  await told(page);
  for (const [width, height] of [...SIZES, [1280, 800]] as const) {
    const name = `the toast at ${width}x${height}`;
    await page.setViewport({ width, height });
    await fits(page, name);
    await becomes(() => page.$eval("[data-sonner-toast]", (node) => {
      const wrong: string[] = [];
      const box = node.getBoundingClientRect();
      if (box.left < 0 || box.right > window.innerWidth || box.bottom > window.innerHeight) wrong.push("it is not whole in the window");
      if (box.top < document.querySelector(".pk-bar")!.getBoundingClientRect().bottom) wrong.push("it covers the top bar");
      for (const part of node.querySelectorAll<HTMLElement>("[data-title], button")) {
        const { fontSize, fontFamily } = getComputedStyle(part);
        if (parseFloat(fontSize) < 16) wrong.push(`"${part.textContent}" is too small to read`);
        if (fontFamily !== getComputedStyle(document.querySelector(".cr")!).fontFamily) wrong.push(`"${part.textContent}" has another font than the page: ${fontFamily}`);
        if (part.tagName === "BUTTON" && (part.offsetWidth < 44 || part.offsetHeight < 44)) wrong.push(`"${part.textContent}" is ${part.offsetWidth} x ${part.offsetHeight}`);
        const line = document.createRange();
        line.selectNodeContents(part);
        if (new Set([...line.getClientRects()].map((piece) => Math.round(piece.top))).size > 1) wrong.push(`"${part.textContent}" takes more than one line`);
      }
      return wrong;
    }), [], name);
    if (`${width}x${height}` === "390x844" || width === 1280 && height === 800) await picture(page, "toast");
  }
  await onToast(page, "ดูคลิป");
  assert.equal(await elsewhere(page), itsPage(world, "project-1"));
  await becomes(() => toasts(page), [], "a toast that was pressed is gone");
  oneClip(world);
  await close();
});

check("left during the job request, the answer comes after the return: the person is told, and the button leads to the clip", async () => {
  const { page, world, close } = await open({ jobs: ["hold"] });
  await ready(page);
  await write(page, "คำของฉัน");
  await leaveDuringJob(page, world);
  await go(page, "/dashboard");
  await ready(page);
  await answerArrives(page, world);
  await told(page);
  await choose(page, "coffee-comic");
  await choose(page, "unboxing");
  assert.equal(await words(page), "คำของฉัน");
  await told(page);
  await onToast(page, "ดูคลิป");
  assert.equal(await elsewhere(page), itsPage(world, "project-1"));
  assert.equal(oneClip(world).script, "คำของฉัน");
  // Seen is seen: the next visit is for the next clip.
  assert.equal(await keptAttempt(page), null);
  await go(page, "/dashboard");
  await ready(page);
  await press(page);
  assert.equal(await elsewhere(page), "/making/job-2");
  assert.equal((JSON.parse([...world.started.values()][1].body) as Body).projectId, "project-2");
  assert.equal(world.charges, 2);
  await close();
});

for (const again of ["reloaded", "left once more"]) {
  check(`left during a press, the clip starts after the return, then ${again}: the key is still there and that clip opens`, async () => {
    const { page, world, close } = await open({ prepares: ["hold"] });
    await leaveDuringPress(page, world, "คำของฉัน");
    world.onTheWay.pop()!();
    await told(page);
    if (again === "reloaded") await page.reload();
    else {
      await go(page, "/updates");
      await page.waitForSelector("#elsewhere");
      await go(page, "/dashboard");
    }
    assert.equal(await elsewhere(page), itsPage(world, "project-1"));
    assert.equal(oneClip(world).script, "คำของฉัน");
    assert.equal(await keptAttempt(page), null);
    await close();
  });
}

check("told in the old editor: the button leads to the page of the clip", async () => {
  const { page, world, close } = await open({ jobs: ["hold"] });
  await ready(page);
  await leaveDuringJob(page, world, "/video-editor?projectId=another");
  await answerArrives(page, world);
  await told(page);
  await onToast(page, "ดูคลิป");
  await becomes(() => page.evaluate(() => location.pathname + location.search), itsPage(world, "project-1"));
  oneClip(world);
  await close();
});

check("told with the notices of the clip; closed is closed", async () => {
  const { page, world, close } = await open({ jobs: ["hold"], notices: ["ใช้เพลงอื่นแทน"] });
  await ready(page);
  await leaveDuringJob(page, world);
  // The notices do not stay, so they are looked for from before they come.
  const both = page.waitForFunction((wanted) => {
    const seen = [...document.querySelectorAll("[data-sonner-toast] [data-title]")].map((title) => title.textContent);
    return wanted.every((text) => seen.includes(text));
  }, {}, [STARTED, "ใช้เพลงอื่นแทน"]);
  world.onTheWay.pop()!();
  await both;
  await onToast(page, "ปิด");
  await becomes(async () => (await toasts(page)).includes(STARTED), false);
  assert.equal(await page.evaluate(() => location.pathname), "/updates");
  await close();
});

check("a press that finds the clip the person was told about: it opens and the toast goes", async () => {
  const { page, world, close } = await open({ jobs: ["hold"] });
  await ready(page);
  await leaveDuringJob(page, world);
  await go(page, "/dashboard");
  await ready(page);
  await answerArrives(page, world);
  await told(page);
  await press(page);
  assert.equal(await elsewhere(page), itsPage(world, "project-1"));
  await becomes(() => toasts(page), []);
  oneClip(world);
  await close();
});

check("the page after it has opened the clip already: the answer for the page that was left brings no toast", async () => {
  const { page, world, close } = await open({ jobs: ["accept and hold the answer"] });
  await ready(page);
  await leaveDuringJob(page, world);
  await go(page, "/dashboard");
  assert.equal(await elsewhere(page), itsPage(world, "project-1"), "the clip opens by itself");
  await answerArrives(page, world);
  assert.deepEqual(await toasts(page), []);
  oneClip(world);
  await close();
});

check("three pages for one request: the words of the clip that opens are not offered again", async () => {
  const { page, world, close } = await open({ prepares: ["hold", "hold"], jobs: ["accept and cut"], netErrors: true });
  await leaveDuringPress(page, world, "คำของฉัน");
  await press(page);
  await until(() => world.onTheWay.length === 2);
  world.onTheWay.shift()!();
  await until(() => world.charges === 1);
  // The page gets no time to write anything more, as when a phone stops it.
  await page.evaluate(() => { Storage.prototype.setItem = () => {}; });
  await page.reload();
  assert.equal(await elsewhere(page), itsPage(world, "project-1"));
  assert.equal(await kept(page), null, "they went with their clip");
  oneClip(world);
  await close();
});

check("a page that was left does not forget the unanswered request of the page after it", async () => {
  const { page, world, close } = await open({ prepares: ["hold"], jobs: ["accept and cut"], netErrors: true });
  await leaveDuringPress(page, world, "คำของฉัน");
  await write(page, "เรื่องถัดไป");
  await press(page);
  await says(page, "ยังเริ่มไม่ได้");
  const second = await keptAttempt(page);
  assert.ok(second);
  world.onTheWay.pop()!();
  await wait(500);
  assert.deepEqual(await keptAttempt(page), second);
  assert.equal(oneClip(world).script, "เรื่องถัดไป");
  await page.reload();
  assert.equal(await elsewhere(page), itsPage(world, "project-1"));
  await close();
});

check("a refusal for the page that was left does not free the key of the page after it", async () => {
  const { page, world, close } = await open({ prepares: ["hold"], jobs: ["late", no], netErrors: true });
  await leaveDuringPress(page, world, "คำของฉัน");
  await write(page, "เรื่องถัดไป");
  await press(page);
  await says(page, "ยังเริ่มไม่ได้");
  world.onTheWay.shift()!();
  await until(() => posts(world, "/api/videos/jobs").length === 2);
  await wait(300);
  await page.reload();
  await ready(page);
  await press(page);
  await elsewhere(page);
  world.onTheWay.shift()!();
  assert.equal(new Set(posts(world, "/api/videos/jobs").map((entry) => entry.body!.idempotencyKey)).size, 1);
  oneClip(world);
  await close();
});

check("reloaded during a press, then pressed again: one clip", async () => {
  const { page, world, close } = await open({ prepares: ["hold"], netErrors: true });
  await ready(page);
  await press(page);
  await until(() => world.onTheWay.length === 1);
  await page.reload();
  await ready(page);
  await press(page);
  await elsewhere(page);
  world.onTheWay.pop()!();
  await wait(300);
  oneClip(world);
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
  assert.equal(await elsewhere(page), itsPage(world, "project-2"));
  assert.equal(oneClip(world).script, "คำที่สอง");
  await close();
});

check("one request without an answer, then a definite no: the key stays and no project is named", async () => {
  const { page, world, close } = await open({ jobs: [no, "late", no], netErrors: true });
  await ready(page);
  await press(page);
  await says(page, "นาทีไม่พอ");
  await write(page, "คำที่สอง");
  await press(page);
  await says(page, "ยังเริ่มไม่ได้");
  await write(page, "คำที่สาม");
  await press(page);
  await says(page, "นาทีไม่พอ");
  world.onTheWay.pop()!();
  await until(() => world.charges === 1);
  await press(page);
  const place = await elsewhere(page);
  const keys = posts(world, "/api/videos/jobs").map((entry) => entry.body!.idempotencyKey);
  assert.deepEqual([keys.length, keys[0] === keys[1], keys[1] === keys[2]], [3, false, true]);
  const named = posts(world, "/api/create-page/prepare").map((entry) => entry.body!.projectId);
  assert.deepEqual(named, [undefined, "project-1", undefined, undefined]);
  const job = oneClip(world);
  assert.deepEqual([place, job.script], [itsPage(world, String(job.projectId)), "คำที่สอง"]);
  assert.equal((await kept(page))?.script, "คำที่สาม", "the words of the refused request stay");
  await close();
});

// ── What the server can say to a press ─────────────────────────────────────

for (const status of [408, 429, 500]) {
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
  assert.equal(await elsewhere(page), itsPage(world, "project-1"));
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
  await page.waitForFunction(() => !(window as unknown as { __first?: boolean }).__first);
  await ready(page);
  assert.equal(world.log.filter((entry) => entry.method === "POST").length, 0);
  assert.equal(await words(page), CREATE_EXAMPLES.unboxing.script);
  assert.equal((await kept(page))?.script, "คำของคนแรก", "the first person finds it again");
  assert.equal(await kept(page, "person-2"), null);
  await close();
});

check("the server cannot say who is signed in at the press: nothing is sent", async () => {
  const { page, world, close } = await open({ netErrors: true });
  await ready(page);
  await write(page, "คำของคนแรก");
  world.me = null;
  await press(page);
  await says(page, "ยังเริ่มไม่ได้");
  assert.equal(world.log.filter((entry) => entry.method === "POST").length, 0);
  assert.deepEqual([await words(page), (await kept(page))?.script], ["คำของคนแรก", "คำของคนแรก"]);
  world.me = person;
  await press(page);
  await elsewhere(page);
  oneClip(world);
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
  const { page, world, close } = await open({ netErrors: true });
  world.jobs.push(() => {
    world.silent = "/api/create-page";
    return receiptChanged;
  });
  await ready(page);
  await write(page, "คำที่ต้องอยู่");
  world.silent = "/api/user/me";
  const before = asks(world, "/api/user/me");
  await press(page);
  await until(() => asks(world, "/api/user/me") > before);
  assert.equal((await timeUp(page)).at(-1), 30_000);
  await says(page, "ยังเริ่มไม่ได้");
  assert.equal(world.log.filter((entry) => entry.method === "POST").length, 0, "nothing is sent before the account is known");
  world.silent = undefined;
  await press(page);
  await until(() => asks(world, "/api/create-page") === 2);
  assert.equal(Math.max(...await timeUp(page)), 60_000, "the longest limit is that of the job request");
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
  const { page, world, close } = await open({ holdData: true, netErrors: true });
  await until(() => world.heldData.length === 1);
  await timeUp(page);
  await says(page, "โหลดหน้านี้ไม่สำเร็จ");
  world.holdData = false;
  world.silent = "/api/user/me";
  await page.reload();
  await until(() => asks(world, "/api/create-page") === 2);
  // Only the account: the page data may still be on its way back.
  await timeUp(page, 1);
  await costIs(page, twelve.cost);
  await close();
});

check("words of the server are shown and go away with a change", async () => {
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
  const shown = Number(/ใช้โควตาประมาณ (\d+) นาที/.exec(await cost(page))?.[1]);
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

check("catalog style: selected on arrival, still selected after a reload, one project request", async () => {
  const tile: CreateTileData = {
    ...example("ayutthaya"), id: "brand:clip-3d-diorama-world-history", kind: "catalog", name: "ประวัติศาสตร์ไทย", short: "ประวัติศาสตร์ไทย",
    script: "เมื่อสี่ร้อยปีก่อน อยุธยาเป็นเมืองท่าที่สำคัญแห่งหนึ่งของโลก",
    media: { bigClip: null, smallClip: null, smallPicture: "/home/clips/ayutthaya-rest.webp", bigPicture: "/home/clips/ayutthaya-rest.webp" },
  };
  const data = { ...paid, tiles: [tile, ...paid.tiles], selectedId: tile.id };
  const query = `?style=${encodeURIComponent(tile.id)}`;
  const { page, world, close } = await open({ data: (_, style) => style === tile.id ? data : paid, query });
  await ready(page);
  assert.deepEqual([await chosen(page), await words(page)], [tile.id, tile.script]);
  for (const [width, height] of [[1440, 900], [390, 844]]) {
    await page.setViewport({ width, height });
    await land(page);
    await fits(page, "catalog");
    await picture(page, "catalog");
    assert.equal(await page.$eval(".cr-hook", (node) => node.textContent), "เมื่อสี่ร้อยปีก่อน");
    assert.ok(await page.$eval(".cr-hook", (node) => {
      const badge = document.querySelector(".cr-pick[data-chosen] .n")!.getBoundingClientRect();
      return node.checkVisibility({ visibilityProperty: true }) && (innerWidth > 760 || node.getBoundingClientRect().bottom < badge.top);
    }));
    assert.equal(await page.$eval(".cr-pick[data-chosen] .n", (node) => (node as HTMLElement).innerText.trim()), tile.name);
    assert.ok(await page.$eval(".cr-pick[data-chosen] .n .f", (node) => node.clientHeight <= parseFloat(getComputedStyle(node).lineHeight) + 1));
  }
  await write(page, "สคริปต์ของฉัน");
  assert.equal(await page.$eval(".cr-hook", (node) => node.textContent), "สคริปต์ของฉัน");
  await page.reload();
  await ready(page);
  assert.deepEqual([await chosen(page), await words(page)], [tile.id, "สคริปต์ของฉัน"]);
  await press(page);
  await elsewhere(page);
  assert.deepEqual(posts(world, "/api/create-page/prepare").map((item) => item.body!.tileId), [tile.id]);
  assert.equal(world.charges, 1);
  await close();
});

check("catalog style: the script excerpt disappears during real playback", async () => {
  const study = "/style-studies/clip-3d-diorama-world-history";
  const tile: CreateTileData = {
    ...example("ayutthaya"), id: "catalog:clip-3d-diorama-world-history", kind: "catalog", short: "ประวัติศาสตร์ไทย",
    media: { bigClip: study + ".mp4", smallClip: null, smallPicture: study + ".jpg", bigPicture: study + ".jpg" },
  };
  const data = { ...paid, tiles: [tile, ...paid.tiles], selectedId: tile.id };
  const { page, close } = await open({ data, query: `?style=${encodeURIComponent(tile.id)}` });
  await ready(page);
  await page.waitForFunction(() => {
    const video = document.querySelector<HTMLVideoElement>(".cr-sheet[data-place='0'] video");
    return video && !video.paused && video.currentTime > .1 && !document.querySelector(".cr-hook");
  });
  assert.equal(await page.$eval(".cr-sheet[data-place='0'] video", (video) => new URL((video as HTMLVideoElement).currentSrc).pathname), tile.media.bigClip);
  await page.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "reduce" }]);
  await page.waitForFunction(() => !document.querySelector(".cr-sheet video") && !!document.querySelector(".cr-hook"));
  await close();
});

check("catalog style: a long Thai title and check fit on the chosen card", async () => {
  const tile: CreateTileData = {
    ...example("ayutthaya"), id: "catalog:clip-3d-diorama-world-history", kind: "catalog", short: "เล่าเรื่องประวัติศาสตร์",
    name: "เล่าเรื่องประวัติศาสตร์ · 3D ภาพจำลองย้อนยุค",
    media: { bigClip: null, smallClip: null, smallPicture: "/home/clips/ayutthaya-rest.webp", bigPicture: "/home/clips/ayutthaya-rest.webp" },
  };
  const data = { ...paid, tiles: [tile, ...paid.tiles], selectedId: tile.id };
  const { page, close } = await open({ data, query: `?style=${encodeURIComponent(tile.id)}` });
  await ready(page);
  for (const [width, height] of [[1440, 900], [390, 844], [360, 640]]) {
    await page.setViewport({ width, height });
    await land(page);
    await picture(page, "catalog-long");
    const layout = await page.evaluate(() => {
      const title = document.querySelector<HTMLElement>(".cr-pick[data-chosen] .n .f")!;
      const check = document.querySelector<SVGElement>(".cr-pick[data-chosen] .ok")!.getBoundingClientRect();
      const box = title.getBoundingClientRect();
      const preview = document.querySelector(innerWidth > 760 ? ".cr-pick[data-chosen]" : ".cr-sheet[data-place='0']")!.getBoundingClientRect();
      return { overflow: title.scrollHeight - title.clientHeight, fits: box.top >= preview.top && box.bottom <= preview.bottom + 12, checked: check.width > 0 && (check.right <= box.left + 1 || check.bottom <= box.top + 2) };
    });
    assert.ok(layout.overflow <= 1 && layout.fits && layout.checked, `${width} ${JSON.stringify(layout)}`);
  }
  await close();
});

check("?from= brings an earlier clip back and wins over what was remembered; after that the person's changes win", async () => {
  const back = { projectId: "project-old", script: "สคริปต์เก่า", tileId: "rainy-chat" as const, scriptFromAi: true };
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
  const filled = posts(world, "/api/create-page/prepare")[0].body!;
  assert.equal(filled.projectId, "project-old", "the same project is filled again");
  assert.equal(filled.scriptFromAi, true, "written words stay marked as written");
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
  world.holdData = true;
  await page.focus(".cr-go .pk-go");
  await page.keyboard.press("Enter");
  await says(page, "กำลังเปิดคลิปตัวอย่าง");
  await wait(150);
  assert.equal(await page.evaluate(() => document.activeElement?.className), "pk-go", "while it loads");
  await page.keyboard.press("Enter");
  letDataGo(world);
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

// ── The sheets: ปรับเพิ่ม, voices, writing help, own clip ────────────────────

const SHEET = ".cr-sh[open]";
const OPENERS = { more: ".cr-more", voice: ".cr-vo", help: ".cr-help", own: ".cr-own" } as const;
async function openSheet(page: Page, which: keyof typeof OPENERS) {
  await page.click(OPENERS[which]);
  await page.waitForSelector(SHEET);
}
async function closeSheet(page: Page) {
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => !document.querySelector(".cr-sh"));
}
const pick = (page: Page, row: string, value: string) => page.select(`${SHEET} select[name="${row}"]`, value);
const choices = (page: Page, row: string) => page.$$eval(`${SHEET} select[name="${row}"] option`, (all) => all.map((node) => [(node as HTMLOptionElement).value, node.textContent]));
const values = async (page: Page, row: string) => (await choices(page, row)).map(([value]) => value);
const held = (page: Page, row: string) => page.$eval(`${SHEET} select[name="${row}"]`, (node) => (node as HTMLSelectElement).value);
const radio = (page: Page, name: string, value: string) => page.evaluate((selector) => (document.querySelector(selector) as HTMLElement).click(), `${SHEET} input[name="${name}"][value="${value}"]`);
const checkedRadio = (page: Page, name: string) => page.$eval(`${SHEET} input[name="${name}"]:checked`, (node) => (node as HTMLInputElement).value);
const radioWords = (page: Page, name: string) => page.$$eval(`${SHEET} input[name="${name}"]`, (all) => all.map((node) => node.closest("label")!.textContent));
const pressText = (page: Page, text: string) => page.evaluate(([selector, wanted]) => {
  [...document.querySelectorAll<HTMLElement>(`${selector} button, ${selector} a`)].find((node) => node.textContent === wanted)!.click();
}, [SHEET, text] as const);
const sheetSays = (page: Page, text: string) => page.waitForFunction(
  (selector, wanted) => document.querySelector(selector)?.textContent?.includes(wanted), {}, SHEET, text,
).catch(async (error) => { throw new Error(`the sheet never says "${text}": "${await page.$eval(".cr-sh", (node) => node.textContent).catch(() => "no sheet")}"`, { cause: error }); });
const sounding = (page: Page) => page.evaluate(() => (window as unknown as { __sounds: HTMLAudioElement[] }).__sounds
  .filter((audio) => !audio.paused).map((audio) => new URL(audio.src).pathname));
const soundIs = (page: Page, wanted: string[]) => becomes(() => sounding(page), wanted);
const PREPARE = "/api/create-page/prepare";
/** One press that the server refuses for sure, so the page stays; the answer is what the press sent to `prepare`. */
async function sentByPress(page: Page, world: World): Promise<Body> {
  const jobs = posts(world, "/api/videos/jobs").length;
  world.jobs.push(no);
  await press(page);
  await until(() => posts(world, "/api/videos/jobs").length > jobs);
  await pressable(page);
  return posts(world, PREPARE).at(-1)!.body!;
}

check("sheet ปรับเพิ่ม: every choice of every row goes out; the first choice sends nothing", async () => {
  const { page, world, close } = await open({ data: { ...paid, credits: null }, netErrors: true });
  await ready(page);
  await openSheet(page, "more");
  assert.deepEqual(await choices(page, "pictures"), [["", "ตามคลิปที่เลือก"], ["stock", "วิดีโอสต็อก"], ["mix", "ผสมสต็อกกับภาพ AI"], ["ai", "ภาพ AI ทั้งหมด"]]);
  assert.deepEqual(await choices(page, "pictureCount"), [["", "ตามจังหวะเสียง"], ["4", "4"], ["6", "6"], ["8", "8"], ["12", "12"], ["16", "16"]]);
  assert.deepEqual(await choices(page, "voiceSpeed"), [["", "ตามคลิปที่เลือก"], ["0.9", "ช้าลง 0.9"], ["1", "ปกติ 1"], ["1.1", "เร็วขึ้น 1.1"], ["1.2", "เร็ว 1.2"]]);
  assert.deepEqual(await choices(page, "transition"), [["", "ตามคลิปที่เลือก"], ["dissolve", "ค่อยๆ เปลี่ยน"], ["cut", "ตัดทันที"]]);
  await page.waitForSelector(`${SHEET} input[name="music"][value="user:mine.mp3"]`);
  assert.deepEqual(await radioWords(page, "music"), ["ตามคลิปที่เลือก", "ไม่ใส่เพลง", "สบายๆ", "ยิ่งใหญ่", "เพลงของร้าน"]);
  assert.deepEqual(await page.$$eval(`${SHEET} .cr-sh-label`, (all) => all.map((node) => node.textContent)), ["ภาพ", "จำนวนภาพ", "เพลง", "ความเร็วเสียง", "เปลี่ยนภาพ"]);
  for (const row of ["pictures", "pictureCount", "voiceSpeed", "transition"]) assert.equal(await held(page, row), "", `${row} starts on its first choice`);
  assert.equal(await checkedRadio(page, "music"), "");
  await closeSheet(page);
  assert.deepEqual((await sentByPress(page, world)).adjust, {}, "nothing chosen, nothing sent");

  const rows: [string, string, unknown][] = [
    ...(["stock", "mix", "ai"] as const).map((value): [string, string, unknown] => ["pictures", value, value]),
    ...["4", "6", "8", "12", "16"].map((value): [string, string, unknown] => ["pictureCount", value, Number(value)]),
    ...["0.9", "1", "1.1", "1.2"].map((value): [string, string, unknown] => ["voiceSpeed", value, Number(value)]),
    ...["dissolve", "cut"].map((value): [string, string, unknown] => ["transition", value, value]),
    ["music", "none", null],
    ["music", "system:calm.mp3", { kind: "system", filename: "calm.mp3" }],
    ["music", "system:epic.mp3", { kind: "system", filename: "epic.mp3" }],
    ["music", "user:mine.mp3", { kind: "user", filename: "mine.mp3" }],
  ];
  const set = async (row: string, value: string) => {
    await openSheet(page, "more");
    if (row === "music") {
      await page.waitForSelector(`${SHEET} input[name="music"][value="${value}"]`);
      await radio(page, row, value);
      assert.equal(await checkedRadio(page, row), value);
    } else {
      await pick(page, row, value);
      assert.equal(await held(page, row), value);
    }
    await closeSheet(page);
  };
  for (const [index, [row, value, sent]] of rows.entries()) {
    await set(row, value);
    assert.deepEqual((await sentByPress(page, world)).adjust, { [row]: sent }, `${row} ${value}`);
    // Back on the first choice before the next row.
    if (rows[index + 1]?.[0] !== row) {
      await set(row, "");
      assert.deepEqual((await sentByPress(page, world)).adjust, {}, `${row} back on its first choice`);
    }
  }
  const changed = await events(page, "create_more_changed");
  assert.deepEqual([...new Set(changed.map(([, properties]) => String(properties.row)))], ["pictures", "pictureCount", "voiceSpeed", "transition", "music"]);
  assert.ok((await events(page, "create_more_opened")).length > 0);
  assert.ok(!JSON.stringify(await events(page)).match(/mine\.mp3|เพลงของร้าน/), "no file name or title in an event");
  await close();
});

check("sheet ปรับเพิ่ม: AI pictures only where the account can use them, never more than a trial has left", async () => {
  const drawn = withAi.map((tile) => tile.id === "first-100k" ? { ...tile, pictures: CREATE_PICTURES.drawn } : tile);
  const { page, world, close } = await open({ data: { ...trial, tiles: drawn }, netErrors: true });
  await ready(page);
  const at = async (data: CreatePageData, tile: CreateExampleTile) => {
    world.data = data;
    await page.evaluate(() => localStorage.removeItem("create-page:person-1"));
    await page.reload();
    await ready(page);
    await choose(page, tile);
    await openSheet(page, "more");
  };
  await at({ ...trial, aiImages: { paidBy: "none" } }, "unboxing");
  assert.deepEqual(await values(page, "pictures"), ["", "stock"]);
  await at({ ...trial, aiImages: { paidBy: "trial", left: 0, limit: 8 } }, "unboxing");
  assert.deepEqual(await values(page, "pictures"), ["", "stock"]);
  for (const [left, counts] of [[3, [""]], [6, ["", "4", "6"]], [8, ["", "4", "6", "8"]]] as const) {
    await at({ ...trial, aiImages: { paidBy: "trial", left, limit: 8 } }, "ayutthaya");
    assert.deepEqual(await values(page, "pictureCount"), counts, `an AI clip with ${left} left`);
    await pick(page, "pictures", "stock");
    assert.equal((await values(page, "pictureCount")).length, 6, "stock pictures have no such limit");
    await pick(page, "pictures", "ai");
    assert.deepEqual(await values(page, "pictureCount"), counts);
  }
  await at({ ...trial, tiles: drawn }, "first-100k");
  assert.equal(await page.$(`${SHEET} select[name="pictureCount"]`), null, "drawn pictures have no number");
  await pick(page, "pictures", "stock");
  assert.equal((await values(page, "pictureCount")).length, 6);

  // A number that was chosen on a stock clip is not sent with an AI clip of a trial that has less.
  await at(trial, "unboxing");
  await pick(page, "pictureCount", "12");
  await closeSheet(page);
  await choose(page, "ayutthaya");
  await says(page, "ภาพ AI 3 ภาพ");
  await openSheet(page, "more");
  assert.equal(await held(page, "pictureCount"), "");
  await closeSheet(page);
  assert.deepEqual((await sentByPress(page, world)).adjust, {});
  await choose(page, "unboxing");
  await openSheet(page, "more");
  assert.equal(await held(page, "pictureCount"), "12", "the choice comes back with a clip that can have it");
  await close();
});

check("sheet ปรับเพิ่ม: the cost line changes at once", async () => {
  const data = { ...trial, selectedId: "unboxing" };
  const { page, close } = await open({ data });
  await ready(page);
  const script = "เรื่องนี้ยาวกว่าที่คิดไว้มาก และยังมีอีกหลายอย่างที่ต้องเล่าให้ครบ\n".repeat(36);
  await page.evaluate((text) => {
    const box = document.querySelector("#create-script") as HTMLTextAreaElement;
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(box, text);
    box.dispatchEvent(new Event("input", { bubbles: true }));
  }, script);
  const counted = (adjust: Parameters<typeof createReceipt>[0]["adjust"]) => createReceipt({ data, tile: data.tiles[0], script, adjust });
  const line = (adjust: Parameters<typeof createReceipt>[0]["adjust"]) => {
    const { receipt, aiImages } = counted(adjust);
    return aiImages
      ? `ใช้โควตาประมาณ ${receipt.estMinutes} นาที และภาพ AI ${aiImages} ภาพ เหลือ 12 นาที ภาพ AI 8 ภาพ`
      : `ใช้โควตาประมาณ ${receipt.estMinutes} นาที จากที่เหลือ 12 นาที`;
  };
  assert.notEqual(line({}), line({ voiceSpeed: 1.2 }), "the words must be long enough to tell the speeds apart");
  await openSheet(page, "more");
  await pick(page, "pictures", "ai");
  await costIs(page, line({ pictures: "ai" }));
  await pick(page, "pictureCount", "4");
  await costIs(page, line({ pictures: "ai", pictureCount: 4 }));
  await pick(page, "pictures", "");
  await pick(page, "voiceSpeed", "1.2");
  await costIs(page, line({ voiceSpeed: 1.2 }));
  await pick(page, "voiceSpeed", "");
  await costIs(page, line({}));
  await close();
});

check("sheet ปรับเพิ่ม: stock pictures from the credits question are shown there and can be undone", async () => {
  const { page, world, close } = await open({ data: { ...paid, selectedId: "ayutthaya" }, jobs: [no], netErrors: true });
  await ready(page);
  await press(page);
  await asked(page, "คลิปนี้ใช้ 6 เครดิต");
  await answerWith(page, "ใช้ภาพสต็อกแทน ไม่ใช้เครดิต");
  await until(() => posts(world, "/api/videos/jobs").length === 1);
  await pressable(page);
  await openSheet(page, "more");
  assert.equal(await held(page, "pictures"), "stock");
  await pick(page, "pictures", "");
  await closeSheet(page);
  await press(page);
  await asked(page, "คลิปนี้ใช้ 6 เครดิต");
  await answerWith(page, "สร้างเลย");
  await elsewhere(page);
  assert.deepEqual(posts(world, PREPARE).at(-1)!.body!.adjust, {});
  await close();
});

check("sheet voices: the brand's own voice first and chosen; samples are free; one sound at a time", async () => {
  const brand: CreatePageData = { ...trial, voice: { engine: "gemini", id: "Kore", label: "เสียงแบรนด์ของฉัน" } };
  const { page, world, close } = await open({ data: brand, netErrors: true });
  await ready(page);
  await page.click(".cr-hear");
  await soundIs(page, ["/create/voices/Kore.mp3"]);
  await openSheet(page, "voice");
  await soundIs(page, []);
  const names = await radioWords(page, "voice");
  assert.equal(names.length, 16);
  assert.deepEqual(names.slice(0, 3), ["เสียงแบรนด์ของฉัน", "Puck เสียงผู้ชาย", "Charon เสียงผู้ชาย"]);
  assert.equal(await checkedRadio(page, "voice"), "account");
  assert.equal(await page.$$eval(`${SHEET} .cr-sh-hear`, (all) => all.length), 16);
  const before = world.log.length;
  const listen = (name: string) => page.click(`${SHEET} .cr-sh-hear[aria-label="ฟังเสียง ${name}"]`);
  await listen("Puck");
  await soundIs(page, ["/create/voices/Puck.mp3"]);
  await listen("Charon");
  await soundIs(page, ["/create/voices/Charon.mp3"]);
  await listen("Charon");
  await soundIs(page, []);
  await listen("Aoede");
  await closeSheet(page);
  await soundIs(page, []);
  assert.deepEqual(world.log.slice(before).filter((entry) => entry.path !== "/api/user/me" && !entry.path.startsWith("/api/telemetry")), [], "listening calls no service");
  assert.equal("voice" in await sentByPress(page, world), false, "the brand's voice is chosen: nothing is sent");

  await openSheet(page, "voice");
  await radio(page, "voice", "Puck");
  assert.equal(await checkedRadio(page, "voice"), "Puck");
  await closeSheet(page);
  assert.equal(await page.$eval(".cr-slab .cr-row p", (node) => node.textContent), "Puck เสียงผู้ชาย");
  assert.equal((await sentByPress(page, world)).voice, "Puck");
  await openSheet(page, "voice");
  await radio(page, "voice", "account");
  await closeSheet(page);
  assert.equal((await sentByPress(page, world)).voice, "account");
  assert.equal(await page.$eval(".cr-slab .cr-row p", (node) => node.textContent), "เสียงแบรนด์ของฉัน");
  await close();
});

check("sheet voices: without a brand the account's voice is chosen; a voice without a sample has no listen button", async () => {
  const { page, world, close } = await open({ data: { ...trial, tiles: [lastTile(null), ...withAi], selectedId: "last" }, netErrors: true });
  await ready(page);
  await write(page, "เรื่องของวันนี้");
  await openSheet(page, "voice");
  // The clip of the last time had a voice of its own: it stands first and is chosen.
  assert.equal((await radioWords(page, "voice"))[0], "Hero AI Voice");
  assert.deepEqual([(await radioWords(page, "voice")).length, await checkedRadio(page, "voice")], [16, "clip"]);
  assert.equal(await page.$$eval(`${SHEET} .cr-sh-hear`, (all) => all.length), 15);
  await radio(page, "voice", "Zephyr");
  await radio(page, "voice", "clip");
  await closeSheet(page);
  assert.equal("voice" in await sentByPress(page, world), false);
  await choose(page, "unboxing");
  await openSheet(page, "voice");
  assert.deepEqual([(await radioWords(page, "voice")).length, await checkedRadio(page, "voice")], [15, "Aoede"]);
  await close();
});

check("sheets: Esc, the close button and a tap beside close; focus goes back; focus and page stay still", async () => {
  const { page, close } = await open({ width: 1366, height: 411 });
  await ready(page);
  for (const which of Object.keys(OPENERS) as (keyof typeof OPENERS)[]) {
    for (const how of ["Esc", "button", "beside"] as const) {
      await openSheet(page, which);
      assert.equal(await page.evaluate(() => Boolean(document.activeElement?.closest(".cr-sh"))), true, `${which}: focus goes in`);
      if (how === "Esc") {
        for (let step = 0; step < 30; step += 1) {
          await page.keyboard.press("Tab");
          assert.equal(await page.evaluate(() => Boolean(document.activeElement?.closest(".cr-sh"))), true, `${which}: Tab ${step} stays inside`);
        }
        for (let step = 0; step < 8; step += 1) {
          await page.keyboard.down("Shift");
          await page.keyboard.press("Tab");
          await page.keyboard.up("Shift");
          assert.equal(await page.evaluate(() => Boolean(document.activeElement?.closest(".cr-sh"))), true, `${which}: Shift Tab stays inside`);
        }
        const before = await page.$eval(".cr-view", (node) => node.scrollTop);
        await page.mouse.move(20, 200);
        await page.mouse.wheel({ deltaY: before > 50 ? -600 : 600 });
        await wait(300);
        assert.deepEqual(await page.evaluate(() => [document.querySelector(".cr-view")!.scrollTop, window.scrollY]), [before, 0], `${which}: the page behind does not move`);
        await page.keyboard.press("Escape");
      } else if (how === "button") {
        await page.click(`${SHEET} .cr-sh-close`);
      } else {
        await page.mouse.click(10, 10);
      }
      await page.waitForFunction(() => !document.querySelector(".cr-sh"));
      assert.equal(await page.evaluate((selector) => document.activeElement === document.querySelector(selector), OPENERS[which]), true, `${which}, ${how}: focus is back`);
    }
  }
  await close();
});

/** A sheet in all seven windows: in view, nothing small, nothing wider than the window, the last control within reach. */
async function sheetFits(page: Page, name: string) {
  for (const [width, height] of SIZES) {
    await page.setViewport({ width, height });
    await land(page);
    const found = await page.evaluate(() => {
      const wrong: string[] = [];
      const dialog = document.querySelector(".cr-sh")!;
      const paper = dialog.querySelector(".cr-sh-paper")!.getBoundingClientRect();
      if (paper.top < -1 || paper.bottom > innerHeight + 1 || paper.left < -1 || paper.right > innerWidth + 1) {
        wrong.push(`the paper is not in view (${Math.round(paper.left)},${Math.round(paper.top)} to ${Math.round(paper.right)},${Math.round(paper.bottom)})`);
      }
      const body = dialog.querySelector(".cr-sh-body")!;
      if (body.scrollWidth > body.clientWidth + 1) wrong.push(`the sheet is wider than its paper by ${body.scrollWidth - body.clientWidth}`);
      for (const node of dialog.querySelectorAll<HTMLElement>("button, a, select, input:not([type=radio]), label:has(input[type=radio])")) {
        if (!node.checkVisibility()) continue;
        if (node.offsetHeight < 44 || node.offsetWidth < 44) wrong.push(`${node.className || node.tagName} "${node.textContent}" is ${node.offsetWidth} x ${node.offsetHeight}`);
      }
      const texts = document.createTreeWalker(dialog, NodeFilter.SHOW_TEXT);
      for (let text = texts.nextNode(); text; text = texts.nextNode()) {
        const parent = text.parentElement!;
        if (!text.textContent!.trim() || parent.closest(".pk-tt, option, .sr-only")) continue;
        const size = parseFloat(getComputedStyle(parent).fontSize);
        if (size < 16) wrong.push(`"${text.textContent}" is ${size}px`);
      }
      const controls = [...dialog.querySelectorAll<HTMLElement>("button, a, select, input")];
      const last = controls[controls.length - 1];
      last?.scrollIntoView({ block: "nearest" });
      const box = last?.getBoundingClientRect();
      if (box && (box.bottom > innerHeight + 1 || box.top < -1)) wrong.push("the last control cannot be reached");
      body.scrollTop = 0;
      return [...new Set(wrong)];
    });
    assert.deepEqual(found, [], `${name} at ${width}x${height}`);
    if ((width === 1440 && height === 900) || (width === 390 && height === 844)) {
      await page.screenshot({ path: path.join(shots, `${width}x${height}-sheet-${name}.png`) as `${string}.png` });
    }
  }
}

const SHEETS: [string, keyof typeof OPENERS, Options, string?][] = [
  ["more", "more", { data: paid }],
  ["voice", "voice", { data: { ...trial, voice: { engine: "gemini", id: "Kore", label: "เสียงแบรนด์ของฉัน" } } }],
  ["script-help", "help", {}],
  ["script-help-locked", "help", { data: free }, "ใช้ตัวช่วยเขียนได้ในแผน Pro"],
  ["own-clip", "own", {}, "คลิปแรกเริ่มจากสคริปต์ก่อน คลิปต่อไปใช้คลิปของคุณได้"],
];
for (const [name, which, options, words] of SHEETS) {
  check(`sheet in every window: ${name}`, async () => {
    const { page, close } = await open(options);
    await ready(page);
    await openSheet(page, which);
    if (words) await sheetSays(page, words);
    if (which === "more") await page.waitForSelector(`${SHEET} input[value="user:mine.mp3"]`);
    await sheetFits(page, name);
    await close();
  });
}

check("sheet ปรับเพิ่ม: a track can be heard, one at a time, and closing stops it", async () => {
  const { page, close } = await open();
  await ready(page);
  await openSheet(page, "more");
  await page.waitForSelector(`${SHEET} .cr-sh-hear`);
  await page.click(`${SHEET} .cr-sh-hear[aria-label="ฟังเพลง สบายๆ"]`);
  await soundIs(page, ["/api/music/calm.mp3"]);
  await page.click(`${SHEET} .cr-sh-hear[aria-label="ฟังเพลง เพลงของร้าน"]`);
  await soundIs(page, ["/api/music/mine.mp3"]);
  assert.equal(await checkedRadio(page, "music"), "", "listening chooses nothing");
  await page.click(`${SHEET} .cr-sh-close`);
  await soundIs(page, []);
  await close();
});

check("before the page data is there the four buttons cannot be pressed", async () => {
  const { page, close } = await open({ holdData: true });
  await page.waitForSelector(".cr-stage[data-state=loading]");
  assert.deepEqual(await page.$$eval(".cr-help, .cr-own, .cr-vo, .cr-more", (all) => all.map((node) => (node as HTMLButtonElement).disabled)), [true, true, true, true]);
  await close();
});

// ── ช่วยเขียนให้ ────────────────────────────────────────────────────────────

const TOPIC = `${SHEET} input[name="topic"]`;
const GENERATE = "/api/scripts/generate";
const undoButton = (page: Page) => page.$(".cr-undo");
async function askFor(page: Page, topic: string) {
  await openSheet(page, "help");
  await page.$eval(TOPIC, (node) => (node as HTMLInputElement).select());
  await page.type(TOPIC, topic);
  await pressText(page, "เขียนให้เลย");
}
const wordsAre = (page: Page, text: string) => becomes(() => words(page), text);

check("writing help: the parts joined, one undo, and the clip says who wrote it", async () => {
  const { page, world, close } = await open({ netErrors: true });
  await ready(page);
  await openSheet(page, "help");
  await sheetSays(page, "อยากเล่าเรื่องอะไร");
  await sheetSays(page, "เหลือ 3 จาก 3 ครั้ง");
  assert.equal(await page.$eval(`${SHEET} a[href="/hero-script"]`, (node) => node.textContent), "เขียนแบบละเอียด");
  await pressText(page, "เขียนให้เลย");
  assert.equal(await page.evaluate(() => (document.activeElement as HTMLInputElement).name), "topic", "without a topic the cursor goes to it");
  assert.equal(posts(world, GENERATE).length, 0);
  await page.type(TOPIC, "ร้านกาแฟเปิดใหม่");
  await radio(page, "seconds", "60");
  await pressText(page, "เขียนให้เลย");
  await wordsAre(page, WRITTEN_WORDS);
  assert.deepEqual(posts(world, GENERATE)[0].body, { mode: "quick", topic: "ร้านกาแฟเปิดใหม่", durationSec: 60 });
  await page.waitForFunction(() => !document.querySelector(".cr-sh"));
  assert.equal((await sentByPress(page, world)).scriptFromAi, true);
  await openSheet(page, "help");
  await sheetSays(page, "เหลือ 2 จาก 3 ครั้ง");
  await closeSheet(page);

  await page.click(".cr-undo");
  assert.equal(await words(page), CREATE_EXAMPLES.unboxing.script);
  assert.equal(await undoButton(page), null, "once");
  assert.equal(await page.evaluate(() => document.activeElement?.id), "create-script");
  assert.equal((await sentByPress(page, world)).scriptFromAi, false);
  await choose(page, "first-100k");
  assert.equal(await words(page), CREATE_EXAMPLES["first-100k"].script, "the words of an example again: another one brings its own");

  // Small edits keep the mark; other words in their place do not.
  await askFor(page, "ร้านกาแฟเปิดใหม่");
  await wordsAre(page, WRITTEN_WORDS);
  await page.focus("#create-script");
  await page.keyboard.press("End");
  await page.keyboard.type(" นะ");
  assert.equal(await undoButton(page), null, "the person has written on: nothing is taken back over their words");
  assert.ok(await page.$(".cr-own"));
  assert.equal((await sentByPress(page, world)).scriptFromAi, true);
  await page.$eval("#create-script", (node) => (node as HTMLTextAreaElement).select());
  await page.keyboard.type("เขียนเองทั้งหมดตั้งแต่ต้น");
  assert.equal((await sentByPress(page, world)).scriptFromAi, false);
  await askFor(page, "อีกเรื่อง");
  await wordsAre(page, WRITTEN_WORDS);
  await write(page, "พิมพ์ใหม่หลังลบทั้งหมด");
  assert.equal((await sentByPress(page, world)).scriptFromAi, false);
  assert.deepEqual((await events(page, "create_script_help_used")).map(([, properties]) => properties), [{ length: 60 }, { length: 60 }, { length: 60 }]);
  assert.ok(!JSON.stringify(await events(page)).includes("ร้านกาแฟ"), "no topic in an event");
  await close();
});

check("writing help: a slow answer changes nothing until it is there, and never eats what was typed", async () => {
  const { page, world, close } = await open({ generates: ["hold", "hold"] });
  await ready(page);
  await write(page, "คำที่พิมพ์ไว้");
  await askFor(page, "ร้านกาแฟ");
  await until(() => world.onTheWay.length === 1);
  await sheetSays(page, "กำลังสร้างสคริปต์");
  await pressText(page, "กำลังสร้างสคริปต์…");
  await page.mouse.click(5, 5);
  assert.ok(await page.$(SHEET), "a tap beside does not throw the answer away");
  assert.equal(await words(page), "คำที่พิมพ์ไว้");
  await closeSheet(page);
  await openSheet(page, "help");
  assert.equal(await page.$eval(TOPIC, (node) => (node as HTMLInputElement).value), "ร้านกาแฟ");
  await sheetSays(page, "กำลังสร้างสคริปต์");
  assert.equal(posts(world, GENERATE).length, 1);
  world.onTheWay.pop()!();
  await wordsAre(page, WRITTEN_WORDS);
  await page.click(".cr-undo");
  assert.equal(await words(page), "คำที่พิมพ์ไว้");

  // Closed before the answer: the box stays as it is, also when the person types on.
  await openSheet(page, "help");
  await pressText(page, "เขียนให้เลย");
  await until(() => world.onTheWay.length === 1);
  await closeSheet(page);
  await write(page, "พิมพ์ต่อระหว่างรอ");
  world.onTheWay.pop()!();
  await wait(500);
  assert.equal(await words(page), "พิมพ์ต่อระหว่างรอ");
  await openSheet(page, "help");
  await sheetSays(page, "เหลือ 1 จาก 3 ครั้ง");
  await close();
});

check("writing help: a failed answer keeps the words and the topic, and says so", async () => {
  const { page, close } = await open({
    generates: [{ status: 502, body: { error: "AI ตอบผิดรูปแบบ ลองใหม่อีกครั้ง" } }, "cut", { status: 500, body: { error: "internal" } }], netErrors: true,
  });
  await ready(page);
  await write(page, "คำที่พิมพ์ไว้");
  await askFor(page, "ร้านกาแฟ");
  await sheetSays(page, "AI ตอบผิดรูปแบบ ลองใหม่อีกครั้ง");
  await pressText(page, "เขียนให้เลย");
  await sheetSays(page, "เชื่อมต่อไม่สำเร็จ กรุณาลองอีกครั้ง");
  await pressText(page, "เขียนให้เลย");
  await sheetSays(page, "สร้างสคริปต์ไม่สำเร็จ กรุณาลองอีกครั้ง");
  assert.equal(await page.$eval(TOPIC, (node) => (node as HTMLInputElement).value), "ร้านกาแฟ");
  assert.equal(await words(page), "คำที่พิมพ์ไว้");
  await sheetSays(page, "เหลือ 3 จาก 3 ครั้ง");
  await close();
});

check("writing help: used up or not in the plan", async () => {
  const limit = { status: 403, body: { code: "SCRIPT_LIMIT", error: "ครบโควตาแล้ว" } };
  const { page, world, close } = await open({ generates: [limit], netErrors: true });
  await ready(page);
  await write(page, "คำที่พิมพ์ไว้");
  await askFor(page, "ร้านกาแฟ");
  await sheetSays(page, "ใช้ตัวช่วยเขียนได้ในแผน Pro");
  assert.equal(await page.$(TOPIC), null);
  assert.equal(await words(page), "คำที่พิมพ์ไว้");
  await pressText(page, "ใช้สคริปต์ตัวอย่าง");
  await wordsAre(page, CREATE_EXAMPLES.unboxing.script);
  await page.click(".cr-undo");
  assert.equal(await words(page), "คำที่พิมพ์ไว้", "and back again");
  await openSheet(page, "help");
  await pressText(page, "ดูแพ็กเกจ");
  assert.equal(await elsewhere(page), "/pricing");

  world.data = { ...trial, scriptHelp: { allowed: false, left: 0, heroScript: true } };
  await page.goto(`${base}/dashboard`);
  await ready(page);
  await openSheet(page, "help");
  await sheetSays(page, "ใช้ตัวช่วยเขียนได้ในแผน Pro");
  await pressText(page, "เขียนแบบละเอียด");
  assert.equal(await elsewhere(page), "/hero-script");

  world.data = free;
  await page.goto(`${base}/dashboard`);
  await ready(page);
  await openSheet(page, "help");
  await sheetSays(page, "ใช้ตัวช่วยเขียนได้ในแผน Pro");
  assert.equal(await page.$(`${SHEET} a[href="/hero-script"]`), null);
  await close();
});

check("writing help: the way back fits in every window", async () => {
  const { page, close } = await open();
  await ready(page);
  await askFor(page, "ร้านกาแฟ");
  await wordsAre(page, WRITTEN_WORDS);
  for (const [width, height] of SIZES) {
    await page.setViewport({ width, height });
    await fits(page, `with the way back at ${width}x${height}`);
    assert.equal(await page.$eval(".cr-undo", (node) => node.scrollWidth <= node.clientWidth && node.offsetHeight >= 44), true);
    if ((width === 1440 && height === 900) || (width === 390 && height === 844) || width === 360) await picture(page, "written");
  }
  await close();
});

// ── To the old editor ──────────────────────────────────────────────────────

const editorOf = (n: number) => `/video-editor?projectId=project-${n}`;
/** A link of ปรับเพิ่ม that goes to the old editor. */
async function toEditor(page: Page, link = "ใส่พิธีกร AI") {
  await openSheet(page, "more");
  await pressText(page, link);
}

check("to the old editor: through prepare, also with an empty box; nothing is started and nothing typed is lost", async () => {
  const { page, world, close } = await open({ data: paid });
  await ready(page);
  await write(page, "");
  for (const [index, link] of (["ใส่พิธีกร AI", "ใช้เสียง ElevenLabs"] as const).entries()) {
    await toEditor(page, link);
    assert.equal(await elsewhere(page), editorOf(index + 1));
    await page.goto(`${base}/dashboard`);
    await ready(page);
    assert.equal(await words(page), "");
  }
  const sent = posts(world, PREPARE).map((entry) => entry.body!);
  const { attemptId, ...request } = sent[0];
  assert.deepEqual(request, { target: "editor", tileId: "unboxing", script: "", scriptFromAi: false, adjust: {}, telemetrySession: "session-1" });
  assert.notEqual(sent[1].attemptId, attemptId);
  assert.equal("projectId" in sent[1], false);
  assert.equal(posts(world, "/api/videos/jobs").length, 0);

  await write(page, "คำของฉัน");
  await page.click(".cr-own");
  assert.equal(await elsewhere(page), editorOf(3));
  assert.deepEqual([posts(world, PREPARE).at(-1)!.body!.target, posts(world, PREPARE).at(-1)!.body!.script], ["upload", "คำของฉัน"]);
  assert.equal((await kept(page))?.script, "คำของฉัน");

  await page.goto(`${base}/dashboard`);
  await ready(page);
  await openSheet(page, "more");
  await pressText(page, "ดูสไตล์ทั้งหมด");
  assert.equal(await elsewhere(page), "/styles");
  assert.equal((await kept(page))?.script, "คำของฉัน");
  await close();
});

check("to the old editor after a refused press: that project is filled; after it a new attempt and no project", async () => {
  const { page, world, close } = await open({ data: paid, prepares: ["answer", "hold"], jobs: [no], netErrors: true });
  await ready(page);
  await press(page);
  await says(page, "นาทีไม่พอ");
  await toEditor(page);
  await until(() => world.onTheWay.length === 1);
  await sheetSays(page, "กำลังเปิดหน้าถัดไป");
  await pressText(page, "ใช้เสียง ElevenLabs");
  await closeSheet(page);
  world.onTheWay.pop()!();
  await wait(500);
  assert.equal(await page.evaluate(() => location.pathname), "/dashboard", "closed while it was opening: the person stays");
  const handed = posts(world, PREPARE).at(-1)!.body!;
  assert.deepEqual([handed.target, handed.projectId, posts(world, PREPARE).length], ["editor", "project-1", 2]);
  await press(page);
  await elsewhere(page);
  const next = posts(world, PREPARE).at(-1)!.body!;
  assert.notEqual(next.attemptId, handed.attemptId);
  assert.equal("projectId" in next, false);
  await close();
});

check("to the old editor while a press has no answer: its key stays, and the next press makes no second clip", async () => {
  const { page, world, close } = await open({ data: paid, jobs: ["accept and cut"], netErrors: true });
  await ready(page);
  await press(page);
  await says(page, "ยังเริ่มไม่ได้");
  const attempt = await keptAttempt(page);
  await write(page, "คำใหม่");
  await toEditor(page);
  assert.equal(await elsewhere(page), editorOf(2));
  const handed = posts(world, PREPARE).at(-1)!.body!;
  assert.notEqual(handed.attemptId, attempt!.id);
  assert.equal("projectId" in handed, false);
  assert.deepEqual(await keptAttempt(page), attempt);
  await page.goto(`${base}/dashboard`);
  assert.equal(await elsewhere(page), itsPage(world, "project-1"), "the clip that did start opens");
  oneClip(world);
  await close();
});

check("to the old editor: a refusal is shown in the sheet, and another account sends nothing", async () => {
  const refusal = { status: 403, body: { error: "plan_required", message: "แนวนี้ใช้ภาพ AI ใช้ได้ในแผน Pro" } };
  const { page, world, close } = await open({ data: paid, prepares: [refusal, "answer"], netErrors: true });
  await ready(page);
  await toEditor(page);
  await sheetSays(page, "แนวนี้ใช้ภาพ AI ใช้ได้ในแผน Pro");
  assert.equal(await page.evaluate(() => location.pathname), "/dashboard");
  await closeSheet(page);
  world.prepares.unshift("hold");
  world.silent = PREPARE;
  await page.click(".cr-own");
  await page.waitForSelector(SHEET);
  await sheetSays(page, "กำลังเปิดหน้าถัดไป");
  await until(() => posts(world, PREPARE).length === 2);
  await closeSheet(page);
  world.silent = undefined;
  world.me = { ...person, id: "person-2" };
  const before = world.log.filter((entry) => entry.method === "POST").length;
  await page.evaluate(() => { (window as unknown as { __first: boolean }).__first = true; });
  await toEditor(page);
  await page.waitForFunction(() => !(window as unknown as { __first?: boolean }).__first);
  await ready(page);
  assert.equal(world.log.filter((entry) => entry.method === "POST").length, before);
  await close();
});

check("to the old editor: no answer says so", async () => {
  const { page, close } = await open({ data: paid, prepares: ["late"], netErrors: true });
  await ready(page);
  await page.click(".cr-own");
  await sheetSays(page, "เชื่อมต่อไม่สำเร็จ กรุณาลองอีกครั้ง");
  assert.equal(await page.evaluate(() => location.pathname), "/dashboard");
  await close();
});

check("a trial that has not exported cannot start from its own clip", async () => {
  const { page, world, close } = await open();
  await ready(page);
  await openSheet(page, "own");
  await sheetSays(page, "คลิปแรกเริ่มจากสคริปต์ก่อน คลิปต่อไปใช้คลิปของคุณได้");
  assert.equal(world.log.filter((entry) => entry.method === "POST").length, 0);
  await close();
});

// ── Fix round of the review ─────────────────────────────────────────────────

const undoIs = (page: Page, there: boolean) => becomes(async () => Boolean(await undoButton(page)), there);
const statusOfSheet = (page: Page) => page.$eval(`${SHEET} [role="status"]`, (node) => node.textContent);
/** Asks for words and leaves the sheet before the answer is there. */
async function askAndClose(page: Page, world: World) {
  world.generates.push("hold");
  await askFor(page, "ร้านกาแฟ");
  await until(() => world.onTheWay.length === 1);
  await closeSheet(page);
}
/** The held answer goes out and the page has had it. */
async function letAnswerArrive(page: Page, world: World) {
  const answered = page.waitForResponse((response) => response.url().endsWith(GENERATE));
  world.onTheWay.pop()!();
  await (await answered).text();
  await wait(150);
}

check("writing help: an answer after the person left the page changes nothing", async () => {
  const { page, world, close } = await open({ netErrors: true, generates: ["hold"] });
  await ready(page);
  await write(page, "คำเดิม");
  await askFor(page, "ร้านกาแฟ");
  await until(() => world.onTheWay.length === 1);
  await pressText(page, "เขียนแบบละเอียด");
  assert.equal(await elsewhere(page), "/hero-script");
  await go(page, "/dashboard");
  await ready(page);
  await write(page, "คำใหม่ที่เพิ่งพิมพ์");
  await letAnswerArrive(page, world);
  assert.deepEqual([await words(page), (await kept(page))?.script], ["คำใหม่ที่เพิ่งพิมพ์", "คำใหม่ที่เพิ่งพิมพ์"]);

  // Also when the box of the next page holds what the box held at the moment of asking.
  world.generates.push("hold");
  await askFor(page, "ร้านกาแฟ");
  await until(() => world.onTheWay.length === 1);
  await pressText(page, "เขียนแบบละเอียด");
  await elsewhere(page);
  await go(page, "/dashboard");
  await ready(page);
  await letAnswerArrive(page, world);
  assert.equal((await kept(page))?.script, "คำใหม่ที่เพิ่งพิมพ์");
  await close();
});

check("writing help: an answer after the sheet was closed goes into an unchanged box, with the way back", async () => {
  const { page, world, close } = await open({ netErrors: true });
  await ready(page);
  await write(page, "คำที่พิมพ์ไว้");
  await askAndClose(page, world);
  await letAnswerArrive(page, world);
  await wordsAre(page, WRITTEN_WORDS);
  await page.click(".cr-undo");
  assert.equal(await words(page), "คำที่พิมพ์ไว้");

  // Another sheet is open by then: it stays.
  await askAndClose(page, world);
  await openSheet(page, "more");
  await letAnswerArrive(page, world);
  await wordsAre(page, WRITTEN_WORDS);
  assert.ok(await page.$(`${SHEET} select[name="pictures"]`), "the sheet the person is in stays open");
  await closeSheet(page);
  await page.click(".cr-undo");

  // The person has changed the words: the answer is dropped.
  await askAndClose(page, world);
  await write(page, "พิมพ์ต่อระหว่างรอ");
  await letAnswerArrive(page, world);
  assert.deepEqual([await words(page), await undoButton(page)], ["พิมพ์ต่อระหว่างรอ", null]);
  await openSheet(page, "help");
  await sheetSays(page, "เหลือ 0 จาก 3 ครั้ง").catch(() => sheetSays(page, "ใช้ตัวช่วยเขียนได้ในแผน Pro"));
  await close();
});

check("writing help: an answer never changes the words of a press that is under way or being asked about", async () => {
  const under = await open({ netErrors: true, jobs: ["hold"] });
  await ready(under.page);
  await write(under.page, "คำที่กดสร้าง");
  await askAndClose(under.page, under.world);
  await press(under.page);
  await until(() => under.world.onTheWay.length === 2);
  const answered = under.page.waitForResponse((response) => response.url().endsWith(GENERATE));
  under.world.onTheWay.shift()!();
  await (await answered).text();
  await wait(150);
  assert.deepEqual([await words(under.page), await undoButton(under.page)], ["คำที่กดสร้าง", null]);
  under.world.onTheWay.pop()!();
  await elsewhere(under.page);
  assert.equal(await kept(under.page), null, "the clip took its words with it");
  await under.close();

  const question = await open({ netErrors: true, data: { ...paid, selectedId: "ayutthaya" } });
  await ready(question.page);
  await askAndClose(question.page, question.world);
  await press(question.page);
  await asked(question.page, "คลิปนี้ใช้ 6 เครดิต");
  const before = await words(question.page);
  await letAnswerArrive(question.page, question.world);
  assert.equal(await words(question.page), before);
  await question.close();
});

check("writing help: without the Gemini key it says where to put one", async () => {
  const { page, close } = await open({ generates: [{ status: 409, body: { code: "KEY_REQUIRED", action: "/settings?tab=api-keys" } }], netErrors: true });
  await ready(page);
  await askFor(page, "ร้านกาแฟ");
  await sheetSays(page, "ยังไม่ได้ตั้งค่า Gemini API key");
  assert.equal(await page.$eval(`${SHEET} a[href="/settings?tab=api-keys"]`, (node) => node.textContent), "ไปที่ Settings เพื่อเพิ่มคีย์");
  await close();
});

check("to the old editor: a second click beside the sheet does not drop it", async () => {
  const { page, world, close } = await open({ data: paid, prepares: ["hold"] });
  await ready(page);
  const at = await page.$eval(".cr-own", (node) => { const box = node.getBoundingClientRect(); return [box.x + box.width / 2, box.y + box.height / 2]; });
  await page.mouse.click(at[0], at[1]);
  await until(() => world.onTheWay.length === 1);
  await page.mouse.click(at[0], at[1]);
  await wait(200);
  assert.ok(await page.$(SHEET), "still open");
  world.onTheWay.pop()!();
  assert.equal(await elsewhere(page), editorOf(1));
  await close();
});

check("to the old editor: both links are off while it opens, and old words of a refusal are gone", async () => {
  const refusal = { status: 403, body: { error: "plan_required", message: "แนวนี้ใช้ภาพ AI ใช้ได้ในแผน Pro" } };
  const { page, world, close } = await open({ data: paid, prepares: [refusal, "hold"], netErrors: true });
  await ready(page);
  await toEditor(page);
  await sheetSays(page, "แนวนี้ใช้ภาพ AI ใช้ได้ในแผน Pro");
  await closeSheet(page);
  await openSheet(page, "more");
  assert.equal(await statusOfSheet(page), "");
  await pressText(page, "ใส่พิธีกร AI");
  await until(() => world.onTheWay.length === 1);
  assert.deepEqual(await page.$$eval(`${SHEET} .cr-sh-links button`, (all) => all.map((node) => (node as HTMLButtonElement).disabled)), [true, true]);
  world.onTheWay.pop()!();
  await elsewhere(page);
  await close();
});

check("to the old editor: a choice that does not fit the clip does not go along", async () => {
  const { page, world, close } = await open({ data: { ...trial, aiImages: { paidBy: "trial", left: 3, limit: 8 } } });
  await ready(page);
  await openSheet(page, "more");
  await pick(page, "pictureCount", "12");
  await closeSheet(page);
  await choose(page, "ayutthaya");
  await toEditor(page);
  await elsewhere(page);
  assert.deepEqual(posts(world, PREPARE).at(-1)!.body!.adjust, {});
  await close();
});

check("sheet ปรับเพิ่ม: AI pictures that the account no longer has are not shown or sent", async () => {
  const { page, world, close } = await open({ netErrors: true });
  await ready(page);
  await openSheet(page, "more");
  await pick(page, "pictures", "ai");
  await closeSheet(page);
  // Another tab uses the last AI picture: the next press reads it.
  world.numbers = { aiImages: { paidBy: "trial", left: 0, limit: 8 } };
  assert.deepEqual((await sentByPress(page, world)).adjust, { pictures: "ai" });
  await openSheet(page, "more");
  assert.deepEqual([await held(page, "pictures"), await values(page, "pictures")], ["", ["", "stock"]]);
  await closeSheet(page);
  assert.deepEqual((await sentByPress(page, world)).adjust, {});
  await close();
});

check("sheet ปรับเพิ่ม: pictures chosen there stay for the next clip, also after stock from the question", async () => {
  const { page, close } = await open({ data: { ...paid, selectedId: "ayutthaya" }, jobs: [no], netErrors: true });
  await ready(page);
  await press(page);
  await asked(page, "คลิปนี้ใช้ 6 เครดิต");
  await answerWith(page, "ใช้ภาพสต็อกแทน ไม่ใช้เครดิต");
  await pressable(page);
  await openSheet(page, "more");
  await pick(page, "pictures", "mix");
  await closeSheet(page);
  await choose(page, "unboxing");
  await openSheet(page, "more");
  assert.equal(await held(page, "pictures"), "mix");
  await close();
});

check("sheet ปรับเพิ่ม: the last clip's own number of pictures is what the first choice keeps", async () => {
  const last = { ...lastTile(null), pictureCount: 8 };
  const { page, close } = await open({ data: { ...trial, tiles: [last, ...withAi], selectedId: "last" } });
  await ready(page);
  await openSheet(page, "more");
  assert.deepEqual((await choices(page, "pictureCount"))[0], ["", "ตามคลิปที่เลือก"]);
  await closeSheet(page);
  await choose(page, "unboxing");
  await openSheet(page, "more");
  assert.deepEqual((await choices(page, "pictureCount"))[0], ["", "ตามจังหวะเสียง"]);
  await close();
});

const LONG_MUSIC = {
  tracks: Array.from({ length: 60 }, (_, n) => ({ id: `t${n}`, title: `เพลงที่ ${n + 1}`, filename: `t${n}.mp3` })),
  userTracks: [] as Body[],
};
check("sheet ปรับเพิ่ม: a long music list leaves room for the rows below, and shows the chosen track", async () => {
  const { page, close } = await open({ music: LONG_MUSIC });
  await ready(page);
  await openSheet(page, "more");
  await page.waitForSelector(`${SHEET} input[value="system:t44.mp3"]`);
  await radio(page, "music", "system:t44.mp3");
  await closeSheet(page);
  for (const [width, height] of [[1440, 900], [844, 390], [640, 360]]) {
    await page.setViewport({ width, height });
    await openSheet(page, "more");
    await becomes(() => page.$eval(`${SHEET} .cr-sh-music`, (list) => {
      const chosen = list.querySelector("input:checked")!.closest(".cr-sh-opt")!.getBoundingClientRect();
      const box = list.getBoundingClientRect();
      return [box.height <= Math.min(228, window.innerHeight * .4) + 1, chosen.top >= box.top - 1 && chosen.bottom <= box.bottom + 1];
    }), [true, true], `at ${width}x${height}`);
    await closeSheet(page);
  }
  await close();
});

check("sheet ปรับเพิ่ม: the music list is read again each time", async () => {
  const { page, world, close } = await open();
  await ready(page);
  await openSheet(page, "more");
  await page.waitForSelector(`${SHEET} input[value="user:mine.mp3"]`);
  await closeSheet(page);
  world.music = { ...MUSIC, userTracks: [{ id: "u2", title: "เพลงใหม่", filename: "new.mp3" }] };
  await openSheet(page, "more");
  await page.waitForSelector(`${SHEET} input[value="user:new.mp3"]`);
  await close();
});

check("writing help: another tile ends the way back, and words that did not change offer none", async () => {
  const { page, close } = await open();
  await ready(page);
  await askFor(page, "ร้านกาแฟ");
  await wordsAre(page, WRITTEN_WORDS);
  await undoIs(page, true);
  await choose(page, "first-100k");
  await undoIs(page, false);
  await close();

  const locked = await open({ data: free });
  await ready(locked.page);
  await openSheet(locked.page, "help");
  await pressText(locked.page, "ใช้สคริปต์ตัวอย่าง");
  await locked.page.waitForFunction(() => !document.querySelector(".cr-sh"));
  assert.equal(await undoButton(locked.page), null);
  await locked.close();
});

check("a sound stops at a press and when the page is left", async () => {
  const { page, world, close } = await open({ netErrors: true, jobs: ["hold"] });
  await ready(page);
  await page.click(".cr-hear");
  await soundIs(page, ["/create/voices/Aoede.mp3"]);
  await press(page);
  await soundIs(page, []);
  await until(() => world.onTheWay.length === 1);
  assert.deepEqual(await page.$$eval(".cr-help, .cr-own, .cr-vo, .cr-more", (all) => all.map((node) => (node as HTMLButtonElement).disabled)), [true, true, true, true], "no sheet opens during a press");
  world.onTheWay.pop()!();
  await elsewhere(page);

  await go(page, "/dashboard");
  await ready(page);
  await page.click(".cr-hear");
  await soundIs(page, ["/create/voices/Aoede.mp3"]);
  await go(page, "/styles");
  await soundIs(page, []);

  await go(page, "/dashboard");
  await ready(page);
  await openSheet(page, "more");
  await page.waitForSelector(`${SHEET} .cr-sh-hear`);
  await page.click(`${SHEET} .cr-sh-hear[aria-label="ฟังเพลง สบายๆ"]`);
  await soundIs(page, ["/api/music/calm.mp3"]);
  await go(page, "/styles");
  await soundIs(page, []);
  await close();
});

check("opening a sheet is the first thing the person does with the page", async () => {
  const { page, close } = await open();
  await ready(page);
  await openSheet(page, "more");
  assert.deepEqual((await events(page, "editor_create_engaged")).map(([, properties]) => properties), [{ what: "more" }]);
  await close();
});

// ── What is counted ────────────────────────────────────────────────────────

check("events: a page that is only opened and looked at does not count as work in the editor", async () => {
  const { page, close } = await open();
  await ready(page);
  await page.mouse.move(700, 500);
  await page.mouse.move(300, 200);
  await page.click("h1").catch(() => {});
  await go(page, "/updates");
  await page.waitForSelector("#elsewhere");
  assert.deepEqual((await events(page)).map(([name]) => name), ["create_page_viewed"]);
  await close();
});

check("events: what the page itself says no to, each time it is pressed", async () => {
  const cases: [string, Options, ((page: Page) => Promise<unknown>)?][] = [
    ["no_script", {}, (page) => write(page, "")],
    ["quota", { data: { ...trial, state: "quota", minutes: { limit: 15, left: 0 } } }],
    ["tile_locked", { data: free }, (page) => choose(page, "ayutthaya")],
  ];
  for (const [reason, options, act] of cases) {
    const { page, world, close } = await open(options);
    await ready(page);
    await act?.(page);
    await page.waitForFunction((free) => free || document.querySelector(".cr-go .pk-go")?.textContent === "ดูแพ็กเกจ", {}, reason === "no_script");
    assert.deepEqual(await events(page, "editor_create_refused"), [], "not before a press");
    await press(page);
    await page.waitForFunction(() => (window as unknown as { __events: [string][] }).__events.some(([event]) => event === "editor_create_refused"));
    assert.deepEqual((await events(page, "editor_create_refused")).map(([, properties]) => properties), [{ reason }]);
    assert.deepEqual(await events(page, "editor_create_pressed"), [], "nothing went to the server");
    assert.equal(world.log.filter((entry) => entry.method === "POST").length, 0);
    await close();
  }
});

check("events: nobody's words in them, whatever was typed, given or answered", async () => {
  const mine = (what: string) => `${what} ${MARKER}`;
  const { page, world, close } = await open({
    me: { ...person, name: mine("name"), email: `${MARKER}@example.test` },
    data: {
      ...paid, brand: { name: mine("brand"), logoUrl: `/${MARKER}.svg` }, voice: { engine: "gemini", id: "Aoede", label: mine("voice") },
      tiles: [...paid.tiles, { ...lastTile(`/create/${MARKER}.jpg`), firstLine: mine("last clip") }],
    },
    music: { tracks: [{ id: "m1", title: mine("track"), filename: `${MARKER}.mp3` }], userTracks: [{ id: "u1", title: mine("own track"), filename: `own-${MARKER}.mp3` }] },
    generates: [{ status: 500, body: { error: "internal", message: mine("no words") } }],
    jobs: [{ status: 400, body: { error: "invalid_script", message: mine("the server says no") } }, "accept"],
    notices: [mine("notice")], netErrors: true,
  });
  await ready(page);
  await choose(page, "last");
  await write(page, mine("script"));
  await openSheet(page, "more");
  await page.waitForSelector(`${SHEET} input[name="music"][value="user:own-${MARKER}.mp3"]`);
  await radio(page, "music", `user:own-${MARKER}.mp3`);
  await closeSheet(page);
  await askFor(page, mine("topic"));
  await page.waitForFunction((selector) => document.querySelector(selector)?.querySelector("[role=alert], [role=status]")?.textContent, {}, SHEET);
  await pressText(page, "เขียนให้เลย");
  await wordsAre(page, WRITTEN_WORDS);
  await write(page, mine("other script"));
  await pressable(page);
  await press(page);
  await page.waitForFunction(() => (window as unknown as { __events: [string][] }).__events.some(([event]) => event === "editor_create_refused"));
  await pressable(page);
  await press(page);
  assert.equal(await elsewhere(page), itsPage(world));
  const names = [
    "create_page_viewed", "editor_create_engaged", "create_more_opened", "create_more_changed", "create_script_help_used",
    "editor_create_pressed", "editor_create_refused", "making_viewed",
  ];
  // As the server gets them, which is after everything the page and its helper do with them.
  const session = await page.evaluate(() => localStorage.getItem("heroTelemetrySessionId"));
  const got = () => counted.all().filter(({ sessionId }) => sessionId === session);
  await until(() => names.every((name) => got().some((event) => event.name === name)));
  assert.ok(oneClip(world).script === mine("other script"), "the marker did go into the clip");
  assert.ok(!JSON.stringify(got()).includes(MARKER));
  await close();
});

for (const [name, how] of [["throws", true], ["is refused", false]] as const) {
  check(`events: counting that ${name} never disturbs the page`, async () => {
    const { page, world, close } = await open();
    await page.evaluateOnNewDocument((throws) => {
      navigator.sendBeacon = () => { if (throws) throw new TypeError("no beacon"); return false; };
      const real = window.fetch;
      window.fetch = (...request) => {
        if (!String(request[0]).startsWith("/api/telemetry")) return real(...request);
        Object.assign(window, { __notCounted: true });
        if (throws) throw new TypeError("no network");
        return Promise.reject(new TypeError("no network"));
      };
      const keep = Storage.prototype.setItem;
      if (throws) Storage.prototype.setItem = function (key, value) {
        if (key === "heroTelemetrySessionId") throw new DOMException("full", "QuotaExceededError");
        keep.call(this, key, value);
      };
      localStorage.removeItem("heroTelemetrySessionId");
    }, how);
    await page.reload({ waitUntil: "load" });
    await ready(page);
    await write(page, "สคริปต์ของฉันเอง");
    await openSheet(page, "more");
    await pick(page, "transition", (await values(page, "transition")).at(-1)!);
    await closeSheet(page);
    await pressable(page);
    await press(page);
    assert.equal(await elsewhere(page), itsPage(world));
    await page.waitForFunction(() => (window as unknown as { __events: [string][] }).__events.some(([event]) => event === "making_viewed"));
    assert.equal(oneClip(world).script, "สคริปต์ของฉันเอง");
    if (!how) assert.equal(await page.evaluate(() => "__notCounted" in window), true, "it was tried");
    await close();
  });
}

// ── Calm, and people on the old look ───────────────────────────────────────

for (const [name, options] of [["reduced motion", { still: true }], ["a data saver", { saveData: true }]] as const) {
  check(`${name}: still pictures only`, async () => {
    const { page, world, close } = await open({ ...options, holdData: true });
    // A change of .01 ms, the site-wide rule for less motion, is over before anybody sees it. One that never ends is not.
    const moving = () => page.evaluate(() => document.getAnimations().flatMap((one) => {
      const { duration, iterations } = one.effect!.getComputedTiming();
      const { target, pseudoElement } = one.effect as KeyframeEffect;
      return Number(duration) > 1 || iterations === Infinity ? [`${(target as Element).outerHTML.slice(0, 60)} ${pseudoElement ?? ""}`] : [];
    }));
    await page.waitForSelector(".cr-stage[data-state=loading]");
    await wait(200);
    if ("still" in options) assert.deepEqual(await moving(), [], "nothing moves while the page waits for its data");
    letDataGo(world);
    await ready(page);
    await choose(page, "first-100k");
    await wait(2_600);
    assert.equal(await page.evaluate(() => document.querySelectorAll("video").length), 0);
    assert.deepEqual(world.assets.filter((asset) => asset.endsWith(".mp4")), []);
    if ("still" in options) {
      assert.deepEqual(await moving(), [], "nothing moves");
      await picture(page, "still");
    }
    await close();
  });
}

check("the old page never shows before the new one", async () => {
  const { page, world, close } = await open({ scriptAfter: 400, holdData: true });
  await page.waitForSelector(".cr-stage[data-state=loading]");
  await wait(200);
  letDataGo(world);
  await ready(page);
  assert.equal(await page.evaluate(() => (window as unknown as { __oldPageSeen: boolean }).__oldPageSeen), false);
  await close();
});

check("the old look: the same page as before, and nothing of the new one is fetched", async () => {
  const { page, world, close } = await open({ remembered: false, me: { ...person, newLookAvailable: false } });
  await until(() => world.log.some((entry) => entry.path === "/api/user/me"));
  await wait(900);
  await page.waitForFunction(() => document.querySelector("main")?.innerText.includes("วิดีโอ"));
  assert.equal(await page.$(".pk"), null, "today's dashboard is there");
  assert.deepEqual(world.assets.filter((asset) => asset.startsWith("/create/")), []);
  assert.deepEqual(world.log.filter((entry) => entry.path.startsWith("/api/create-page")), []);
  assert.equal(ssr["/dashboard"], classicOnly, "the server HTML is today's dashboard, letter for letter");
  await close();
});

check("a browser that refuses to keep anything: the old look, whole", async () => {
  const { page, world, problems, close } = await open({ noStorage: true });
  await until(() => world.log.some((entry) => entry.path === "/api/user/me"));
  await page.waitForFunction(() => document.querySelector("main")?.innerText.includes("วิดีโอ"));
  await wait(900);
  assert.deepEqual(problems, []);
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

// ── "คลิปของฉัน" ───────────────────────────────────────────────────────────

const listed = (clips: number) => ({
  projects: [
    ...Array.from({ length: clips }, (_, at) => ({ id: `done-${at + 1}`, title: `คลิปเสร็จ ${at + 1}`, status: "post", lastOpenedAt: new Date(Date.now() - at * 60_000).toISOString() })),
    { id: "draft-1", title: "ร่างไว้", status: "draft" }, { id: "exported-1", title: "ส่งออกไปแล้ว", status: "exported" }, { id: "making-1", title: "กำลังทำ", status: "rendering" },
  ],
  videos: [{ id: "video-1", status: "FAILED", script: "ส่งออกไม่สำเร็จ", createdAt: new Date().toISOString(), expiresAt: null, videoUrl: null, avatarVideoUrl: null, project: { id: "exported-1", title: "ส่งออกไปแล้ว" } }],
});
const headings = (page: Page) => page.$$eval("main h2", (all) => all.map((node) => node.textContent));
/** The names on the new page, those that fall off the line left out. The whole page has a check of its own (verify:clips-page). */
const cards = (page: Page) => page.$$eval("[data-clips-page] .mc-it:not(.gone) .mc-nm", (all) => all.map((node) => node.getAttribute("title")));
const kinds = (page: Page) => page.$$eval(".mc-fil button:not(.mc-sort)", (all) => all.map((node) => node.textContent));

check("คลิปของฉัน: finished clips without a file are all in the list, a long name fits, and one opens", async () => {
  const long = listed(7);
  long.projects[1].title = "สามวิธีเก็บเงินง่ายๆ สำหรับคนเพิ่งเริ่มทำงานปีแรก ที่ใช้ได้จริงทุกเดือน";
  const { page, world, close } = await open({ listed: long });
  await ready(page);
  await go(page, "/videos");
  await page.waitForSelector("[data-clips-page=list]");
  const all = await cards(page);
  for (const { title } of long.projects.slice(0, 7)) assert.equal(all.filter((name) => name === title).length, 1, title);
  assert.deepEqual(await kinds(page), ["ทั้งหมด10", "เสร็จ7", "กำลังทำ1", "ไม่สำเร็จ1", "ร่าง1"]);
  await picture(page, "my-clips");
  await page.setViewport({ width: 390, height: 844 });
  await picture(page, "my-clips");
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390);
  // A long name neither presses the picture above it flat nor runs into the menu beside it.
  const [frame, name, date, tools] = await page.evaluate((title) => {
    const card = [...document.querySelectorAll(".mc-it")].find((one) => one.querySelector(".mc-nm")?.getAttribute("title") === title)!;
    return [".mc-clip", ".mc-nm", ".mc-dt", "[data-more]"].map((part) => { const { top, bottom, height, left, right } = card.querySelector(part)!.getBoundingClientRect(); return { top, bottom, height, left, right }; });
  }, long.projects[1].title);
  assert.ok(frame.height > 150, `${frame.height}px high`);
  // The place to press goes 11 px over the words of the name.
  assert.ok(name.bottom <= date.top + 12 && name.right <= tools.left && tools.bottom <= date.top + 1, JSON.stringify({ name, date, tools }));
  await page.setViewport({ width: 1440, height: 900 });
  await page.evaluate(() => [...document.querySelectorAll<HTMLElement>(".mc-nm a")].find((node) => node.textContent === "คลิปเสร็จ 1")!.click());
  await becomes(() => page.evaluate(() => location.pathname + location.search), "/clip/done-1");
  await until(() => world.log.some((entry) => entry.method === "PATCH"));
  assert.deepEqual(world.log.filter((entry) => entry.method === "PATCH").map(({ path: where, body }) => [where, body]), [["/api/editor-projects/done-1", { touchLastOpened: true }]]);
  await close();
});
check("คลิปของฉัน: a clip that gets ready while the page is open takes its place, and nothing goes away meanwhile", async () => {
  const clip = (at: number) => ({ jobId: `job-${at}`, projectId: `new-${at}`, title: `เพิ่งเสร็จ ${at}`, at: new Date().toISOString() });
  const { page, world, close } = await open({ listed: listed(2), making: [clip(1), clip(2)], netErrors: true });
  const asked = (where: string) => world.log.filter((entry) => entry.path === where && entry.method === "GET").length;
  const done = () => page.$$eval(".mc-it.done .mc-nm", (all) => all.map((node) => node.getAttribute("title")).sort());
  const making = () => page.$$eval(".mc-it.making .mc-nm", (all) => all.map((node) => node.getAttribute("title")).sort());
  // The menu asks every 15 seconds, and at once when a clip starts.
  const news = async () => {
    const before = asked("/api/videos/jobs/active");
    await page.evaluate(() => (window as unknown as { __clipStarted: () => void }).__clipStarted());
    await until(() => asked("/api/videos/jobs/active") > before);
  };
  const both = ["คลิปเสร็จ 1", "คลิปเสร็จ 2"];
  await ready(page);
  await go(page, "/videos");
  await becomes(done, both);
  assert.deepEqual(await making(), ["กำลังทำ", "เพิ่งเสร็จ 1", "เพิ่งเสร็จ 2"]);
  await news();
  await wait(400);
  assert.equal(asked("/api/editor-projects"), 1, "both are still being made");

  world.making = [clip(2)];
  world.finished = [clip(1)];
  world.listed!.projects.unshift({ id: "new-1", title: "เพิ่งเสร็จ 1", status: "post" });
  world.listed!.answer = "hold";
  await news();
  await until(() => world.onTheWay.length === 1);
  await wait(400);
  assert.deepEqual(await done(), both, "the answer is on its way");
  world.onTheWay.pop()!();
  await becomes(done, [...both, "เพิ่งเสร็จ 1"]);

  world.making = [];
  world.listed!.answer = "refuse";
  await news();
  await until(() => asked("/api/editor-projects") === 3);
  await wait(400);
  assert.deepEqual(await done(), [...both, "เพิ่งเสร็จ 1"], "no answer: the list stays");
  assert.equal(asked("/api/videos"), 1);
  await close();
});
check("คลิปของฉัน on the old look: as before", async () => {
  const { page, close } = await open({ me: { ...person, newLookAvailable: false }, remembered: false, listed: listed(7) });
  await go(page, "/videos");
  await page.waitForFunction(() => document.querySelector("main")?.textContent?.includes("New Video"));
  await wait(500);
  assert.deepEqual(await headings(page), []);
  assert.ok(!await page.evaluate(() => document.querySelector("main")!.textContent!.includes("คลิปเสร็จ")));
  await page.evaluate(() => [...document.querySelectorAll<HTMLElement>("main button")].find((node) => node.textContent === "Filter")!.focus());
  await page.keyboard.press("Enter");
  await page.waitForSelector("[role=menuitem]");
  assert.deepEqual(await page.$$eval("[role=menuitem]", (all) => all.map((node) => node.textContent)), ["ทั้งหมด", "เสร็จแล้ว", "กำลังเรนเดอร์", "ล้มเหลว", "ฉบับร่าง"]);
  await close();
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
  const timed = queue.splice(0, queue.length, ...queue.filter(([name]) => name !== WATCH)).filter(([name]) => name === WATCH);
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
  // Every event of every check above: names, values, and nobody's words.
  try {
    counted.check(only ? [] : [
      "create_page_viewed", "editor_create_engaged", "editor_create_pressed", "editor_create_refused", "create_more_opened", "create_more_changed",
      "create_script_help_used", "making_viewed",
    ]);
    passed += 1;
  } catch (error) {
    failures.push("events");
    console.error(`FAIL  events\n${error instanceof Error ? error.message : String(error)}\n`);
  }
} finally {
  await Promise.race([browser.close(), wait(3_000)]);
  server.close();
}
console.log(`\n${failures.length ? "FAILED" : "PASS"}: ${passed} checks, ${failures.length} failed. Pictures: ${shots}`);
process.exit(failures.length ? 1 : 0);
