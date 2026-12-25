/**
 * เชื่อม AI in a real browser, from fixed answers: every state of `/mcp` and `/mcp/confirm/<quote>` in every window
 * size, what each button sends, where the token may be, the keyboard, and nothing of it on the old look.
 * Run: npm run verify:connect-browser   (CONNECT_SHOTS=<dir> says where the pictures go, CONNECT_ONLY=<words> which checks run)
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import puppeteer, { type Page } from "puppeteer";
import { MCP_ENDPOINT_URL } from "../src/lib/mcp/creator-prompt-pack";
import { bundleStudio, hydrationProblems, serverHtml, studioHtml } from "./studio-browser-harness.mts";

const shots = process.env.CONNECT_SHOTS || path.join(tmpdir(), "connect-page-shots");
mkdirSync(shots, { recursive: true });
const only = process.env.CONNECT_ONLY ? new RegExp(process.env.CONNECT_ONLY) : null;

const { appJs, appCss } = await bundleStudio(`
import { usePathname } from "next/navigation";
import { DashboardLayout } from "./src/components/layout/dashboard-layout";
import McpPage from "./src/app/(dashboard)/mcp/page";
import { QuoteGate } from "./src/app/(dashboard)/mcp/confirm/[quoteId]/quote-gate";
function Body() {
  const path = usePathname();
  if (path === "/mcp") return <McpPage />;
  // On the live site the server looks the quote up and hands it over.
  if (path.startsWith("/mcp/confirm/")) return window.__review ? <QuoteGate {...window.__review} /> : null;
  return <p id="elsewhere">another page</p>;
}
const tree = <DashboardLayout><Body /></DashboardLayout>;`, {
  "@/lib/client-telemetry": `export const trackEvent=(name,o)=>{(window.__events??=[]).push([name,o?.properties])}; export const getTelemetrySessionId=()=>"session-1"`,
});

// ── The fixed answers ──────────────────────────────────────────────────────

type Body = Record<string, unknown>;
const daysFromNow = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString();
const person: Body = { id: "person-1", role: "USER", name: "Fixture", plan: "PRO", effectivePlan: "PRO", minuteQuota: true, minutesLimit: 15, minutesUsed: 3, newLookAvailable: true };
const free: Body = { ...person, plan: "FREE", effectivePlan: "FREE", minutesLimit: 5, trialEndsAt: daysFromNow(-3) };
const trialClip = (used: number): Body => ({ eligible: used === 0, isStarterTrialPlan: true, usedClips: used, limitClips: 1, remainingClips: 1 - used, maxDurationSeconds: 180, upgradeUrl: "/pricing" });
const TOKENS: Body[] = [
  { id: "token-1", name: "คอมที่บ้าน", lastUsedAt: daysFromNow(-1), createdAt: daysFromNow(-20), expiresAt: daysFromNow(70) },
  { id: "token-2", name: null, lastUsedAt: null, createdAt: daysFromNow(-2), expiresAt: daysFromNow(88) },
];
const NEW_TOKEN = "hero_mcp_fixture_0123456789abcdefghijklmnopqrstuvwxyz";
const NOT_CONNECTED: Body = { claudeLastOrderAt: null, lastClip: null };
const CONNECTED: Body = {
  claudeLastOrderAt: "2026-12-20T03:12:00.000Z",
  lastClip: { projectId: "project-1", title: "แค่ยอมรับฟังสิบนาที", picture: "/connect/smile.webp", madeAt: "2026-12-20T03:20:00.000Z" },
};

const QUOTE_AT = "/mcp/confirm/quote-1";
const quote = (more: Body = {}): Body => ({
  quoteId: "quote-1", status: "draft", source: "hero-ai-image", expiresAt: daysFromNow(1), durationSeconds: 61.4, exactDuration: false,
  imageCountCeiling: 12, imageCreditCeiling: 24, includedRenderMinutes: 1, renderMinutesCeiling: 2, renderCreditCeiling: 2, totalHeroCreditCeiling: 26,
  cumulativeHeroCreditCeiling: 26, incremental: false, trialImageAllowance: null, pricing: { perImageCredits: 2, minuteCreditRate: 2 },
  availableCredits: 88, reservedCredits: 4, projectedRemainingCredits: 62, externalCharges: ["ค่า ElevenLabs คิดกับคีย์ของคุณเอง"], editorUrl: null, ...more,
});
const review = (more: Body = {}, execution: Body = {}): Body => ({
  quote: quote(more),
  input: { title: "เก็บเงินแสนแรก", script: "เงินเดือนน้อยก็ปั้นพอร์ตแสนแรกได้\nเริ่มจากวันนี้" },
  execution: { exportMode: "hold", musicTitle: "เพลงสดใส", presenterImportId: null, jobInput: { voiceProvider: "gemini", geminiVoiceName: "Aoede" }, ...execution },
});

type Answer = { status?: number; body: unknown } | "cut" | "never";
type World = {
  me: Body | null;
  tokens: Body[];
  trial: Body | null;
  connection: Answer;
  keys: Body;
  keysStatus: Body;
  review: Body | null;
  /** Instead of the usual answer, by "METHOD /path". */
  instead: Record<string, Answer>;
  /** What the server drew: always the old look, as on the live site. */
  html: string;
  log: { method: string; path: string; search: string; referer: string; body: string }[];
  assets: string[];
};
const worlds = new Map<string, World>();

function answer(world: World, method: string, pathname: string, raw: string): Answer | null {
  const instead = world.instead[`${method} ${pathname}`];
  if (instead) return instead;
  if (pathname === "/api/user/me") return world.me ? { body: world.me } : { status: 401, body: { error: "unauthorized" } };
  if (pathname === "/api/mcp-connection") return world.connection;
  if (pathname === "/api/mcp-tokens") {
    if (method === "GET") return { body: { tokens: world.tokens, ...(world.trial && { starterTrial: world.trial }) } };
    const { name } = JSON.parse(raw) as { name?: string };
    world.tokens = [{ id: "token-new", name: name || null, lastUsedAt: null, createdAt: daysFromNow(0), expiresAt: daysFromNow(90) }, ...world.tokens];
    return { status: 201, body: { id: "token-new", token: NEW_TOKEN } };
  }
  const token = /^\/api\/mcp-tokens\/([^/]+)$/.exec(pathname);
  if (token && method === "DELETE") {
    world.tokens = world.tokens.filter((one) => one.id !== token[1]);
    return { body: { ok: true } };
  }
  if (pathname === "/api/user/api-keys/status") return { body: world.keysStatus };
  if (pathname === "/api/user/api-keys") return { body: world.keys };
  if (pathname === "/api/videos/jobs/active") return { body: { making: [], ready: [], failed: [] } };
  if (pathname === "/api/updates") return { body: { currentVersion: "v1", unreadCount: 0, unreadStyleDropCount: 0, attentionUpdate: null } };
  if (pathname === "/api/convert/first-clip") return { body: { show: false } };
  if (pathname === "/api/notifications") return { body: [] };
  return pathname.startsWith("/api/") ? { body: {} } : null;
}

const TYPES: Record<string, string> = { ".jpg": "image/jpeg", ".svg": "image/svg+xml", ".webp": "image/webp", ".png": "image/png", ".mp4": "video/mp4" };
async function serve(req: IncomingMessage, res: ServerResponse) {
  const { pathname, search } = new URL(req.url ?? "/", "http://x");
  const method = req.method ?? "GET";
  const send = (type: string, body: string | Buffer, status = 200) => { res.writeHead(status, { "Content-Type": type }); res.end(body); };
  if (pathname === "/app.css") return send("text/css", appCss);
  if (pathname === "/app.js") return send("text/javascript", appJs);
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  const raw = Buffer.concat(chunks).toString("utf8");
  const world = worlds.get(/case=([^;]+)/.exec(req.headers.cookie ?? "")?.[1] ?? "");
  world?.log.push({ method, path: pathname, search, referer: req.headers.referer ?? "", body: raw });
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
  return send("text/html;charset=utf-8", studioHtml(world?.html ?? ""));
}
const server = createServer((req, res) => { void serve(req, res).catch(() => res.destroy()); });
await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
const address = server.address();
assert.ok(address && typeof address === "object");
const base = `http://127.0.0.1:${address.port}`;
const browser = await puppeteer.launch({ headless: true, args: ["--no-sandbox", "--disable-setuid-sandbox", "--disable-gpu"] });

// ── Opening a page ─────────────────────────────────────────────────────────

type Options = Partial<Omit<World, "log" | "assets" | "html">> & {
  at?: string;
  width?: number;
  height?: number;
  /** With clips running. Without: the finished example stands still. */
  moves?: boolean;
  /** The browser refuses to copy. */
  noCopy?: boolean;
  look?: "poster" | "classic";
  /** Answers that are not 200 are meant to be there. */
  netErrors?: boolean;
};
const blank = await browser.newPage();
await blank.goto(`${base}/blank`, { waitUntil: "load" });
let drawing: Promise<unknown> = Promise.resolve();
/** One after the other: they share the page. */
function drawnByServer(at: string, given: Body | null): Promise<string> {
  const next = drawing.then(async () => {
    await blank.evaluate((value) => { (window as unknown as { __review: unknown }).__review = value; }, given);
    return (await serverHtml(blank, [at]))[at];
  });
  drawing = next;
  return next;
}
const PATIENCE_MS = 20_000;
let count = 0;
async function open(options: Options = {}) {
  const id = String(count += 1);
  const world: World = {
    me: person, tokens: [], trial: null, connection: { body: NOT_CONNECTED }, keys: {}, keysStatus: { managed: true, managedStock: true }, review: null, instead: {}, ...options, html: "", log: [], assets: [],
  };
  if (options.look === "classic" && world.me) world.me = { ...world.me, newLookAvailable: false };
  world.html = await drawnByServer(options.at ?? "/mcp", world.review);
  worlds.set(id, world);
  const context = await browser.createBrowserContext();
  await context.setCookie({ name: "case", value: id, domain: "127.0.0.1", path: "/" });
  const page = await context.newPage();
  page.setDefaultTimeout(PATIENCE_MS);
  const problems: string[] = [];
  page.on("pageerror", (error) => problems.push(String(error)));
  page.on("console", (message) => {
    if (message.type() !== "error" && message.type() !== "warn") return;
    if (options.netErrors && message.text().startsWith("Failed to load resource")) return;
    problems.push(message.text());
  });
  await page.setViewport({ width: options.width ?? 1440, height: options.height ?? 900 });
  await (await page.createCDPSession()).send("Emulation.setFocusEmulationEnabled", { enabled: true });
  if (!options.moves) await page.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "reduce" }]);
  // tsx wraps named functions in a helper the page does not have.
  await page.evaluateOnNewDocument("globalThis.__name = (fn) => fn");
  await page.evaluateOnNewDocument((given) => {
    (window as unknown as { __review: unknown }).__review = given.review;
    if (given.poster) localStorage.setItem("studio-look-available", "1");
    const state = window as unknown as { __copied: string[]; __opened: string[]; __said: string[] };
    state.__copied = [];
    state.__opened = [];
    Object.defineProperty(navigator, "clipboard", { value: { writeText: async (text: string) => { if (given.noCopy) throw new Error("not allowed"); state.__copied.push(text); } } });
    document.execCommand = () => false;
    window.open = ((url: string) => { state.__opened.push(String(url)); return null; }) as typeof window.open;
  }, { review: world.review, poster: options.look !== "classic", noCopy: Boolean(options.noCopy) });
  await page.goto(`${base}${options.at ?? "/mcp"}`, { waitUntil: "load" });
  const has = (selector: string) => page.waitForSelector(selector);
  return {
    page, world, problems, has,
    text: (selector: string) => page.$eval(selector, (node) => (node.textContent ?? "").replace(/\s+/g, " ").trim()),
    asked: (what: string) => world.log.filter((one) => `${one.method} ${one.path}` === what),
    kept: <T,>(name: string) => page.evaluate((key) => (window as unknown as Record<string, unknown>)[key] ?? [], name) as Promise<T>,
    async done() {
      assert.deepEqual(await hydrationProblems(page), [], "React repairs nothing");
      assert.deepEqual(problems, [], "the browser has nothing to say");
      await context.close();
    },
  };
}
type Opened = Awaited<ReturnType<typeof open>>;
const settle = (page: Page) => page.evaluate(async () => {
  await document.fonts.ready;
  await Promise.all([...document.images].filter((img) => img.loading !== "lazy" && img.src && !img.complete).map((img) => new Promise((done) => { img.onload = img.onerror = done; })));
  await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
});
const press = async (page: Page, words: string, within = ".cx") => {
  const found = await page.waitForSelector(`xpath/.//*[contains(concat(" ", @class, " "), " ${within.slice(1)} ")]//*[self::button or self::a][contains(normalize-space(.), "${words}")]`);
  await found!.evaluate((node) => (node as HTMLElement).click());
};

// ── Every state ────────────────────────────────────────────────────────────

type State = { name: string; options?: Options; view: string; then?: (opened: Opened) => Promise<unknown> };
const pickTab = (id: string) => ({ page, has }: Opened) => page.click(`#cx-t-${id}`).then(() => has(`.cx[data-s=${id}]`));
const STATES: State[] = [
  { name: "claude", view: "claude" },
  { name: "copied", view: "claude", then: async ({ page, has }) => { await press(page, "คัดลอกลิงก์"); await has(".cx-bd .pk-ic"); } },
  { name: "refused", view: "claude", options: { noCopy: true }, then: async ({ page, has }) => { await press(page, "คัดลอกลิงก์"); await has(".cx-no"); } },
  { name: "refused-twice", view: "claude", options: { noCopy: true }, then: async ({ page, has }) => { await press(page, "คัดลอกลิงก์"); await has(".cx-no"); await press(page, "คัดลอกลิงก์"); await has(".cx-url .cx-cp"); } },
  { name: "connected", view: "connected", options: { connection: { body: CONNECTED } } },
  { name: "disconnect", view: "connected", options: { connection: { body: CONNECTED } }, then: async ({ page, has }) => { await press(page, "ยกเลิกการเชื่อม"); await has(".cr-sh"); } },
  { name: "free", view: "free", options: { me: free, trial: trialClip(1) } },
  { name: "free-trial", view: "claude", options: { me: free, trial: trialClip(0) } },
  { name: "notes", view: "claude", options: { me: { ...person, minutesUsed: 15, usageResetAt: "2027-01-10T00:00:00.000Z" }, keysStatus: { managed: true, managedStock: false } } },
  { name: "error", view: "error", then: async ({ page, has }) => { await press(page, "เชื่อมไม่ติด"); await has(".cx[data-s=error]"); } },
  { name: "chatgpt", view: "chatgpt", then: pickTab("chatgpt") },
  { name: "grok", view: "grok", then: pickTab("grok") },
  { name: "tech", view: "tech", options: { tokens: TOKENS }, then: pickTab("tech") },
  { name: "tech-token", view: "tech", options: { tokens: TOKENS }, then: async (opened) => { await pickTab("tech")(opened); await press(opened.page, "สร้างโทเค็น"); await opened.has(".cx-token"); } },
  { name: "tech-locked", view: "tech", options: { me: free, trial: trialClip(1), tokens: TOKENS }, then: pickTab("tech") },
  { name: "wait", view: "wait", options: { instead: { "GET /api/mcp-connection": "never" } } },
  { name: "quote", view: "draft", options: { at: QUOTE_AT, review: review() } },
  { name: "quote-trial-short", view: "draft", options: { at: QUOTE_AT, review: review({ source: "automix", trialImageAllowance: { remaining: 5, limit: 8 }, imageCreditCeiling: 0, totalHeroCreditCeiling: 2, availableCredits: 0, projectedRemainingCredits: -2 }) } },
  { name: "quote-zero", view: "draft", options: { at: QUOTE_AT, review: review({ source: "stock", imageCountCeiling: 0, imageCreditCeiling: 0, renderMinutesCeiling: 1, renderCreditCeiling: 0, totalHeroCreditCeiling: 0, externalCharges: [] }) } },
  { name: "quote-more", view: "approved", options: { at: QUOTE_AT, review: review({ status: "approved", incremental: true, cumulativeHeroCreditCeiling: 40 }) } },
  { name: "quote-rejected", view: "rejected", options: { at: QUOTE_AT, review: review({ status: "rejected" }) } },
  { name: "quote-expired", view: "expired", options: { at: QUOTE_AT, review: review({ status: "expired", expiresAt: "2026-12-20T03:12:00.000Z" }) } },
  { name: "quote-started", view: "consumed", options: { at: QUOTE_AT, review: review({ status: "consumed", editorUrl: "/video-editor?project=project-1" }) } },
  { name: "failed", view: "wait", options: { me: null, netErrors: true }, then: ({ has }) => has(".cx [role=alert]") },
];
const SIZES = [[1440, 900], [390, 844], [1366, 600], [360, 740]] as const;

const checks: [name: string, run: () => Promise<void>][] = [];
for (const state of STATES) for (const [width, height] of SIZES) {
  checks.push([`${state.name} ${width}x${height}`, async () => {
    const opened = await open({ ...state.options, width, height });
    await opened.has(`.cx[data-s=${state.view === "claude" || state.view === "connected" || state.view === "free" || state.view === "wait" || state.name.startsWith("quote") ? state.view : state.options?.me === free ? "free" : "claude"}]`);
    await state.then?.(opened);
    await settle(opened.page);
    if (width === 1440 || width === 390) {
      await opened.page.screenshot({ path: path.join(shots, `${state.name}-${width}.png`) });
      if (["claude", "tech", "connected"].includes(state.name)) {
        // The first screen keeps the height it has in this window.
        const tall = await opened.page.$eval(".cx-view", (view) => {
          const hero = view.querySelector<HTMLElement>(".cx-hero")!;
          hero.style.minHeight = `${hero.offsetHeight}px`;
          view.closest<HTMLElement>(".cx")!.style.setProperty("--hh", getComputedStyle(view).getPropertyValue("--hh").replaceAll("100svh", `${window.innerHeight}px`));
          return view.scrollHeight - (view as HTMLElement).offsetHeight;
        });
        await opened.page.setViewport({ width, height: height + tall });
        await opened.page.evaluate(() => document.querySelectorAll("img[loading=lazy]").forEach((img) => { (img as HTMLImageElement).loading = "eager"; }));
        await settle(opened.page);
        await opened.page.screenshot({ path: path.join(shots, `${state.name}-${width}-whole.png`) });
      }
    }
    await opened.done();
  }]);
}

// ── Running them ───────────────────────────────────────────────────────────

const failures: string[] = [];
const wanted = checks.filter(([name]) => !only || only.test(name));
assert.ok(wanted.length, "there is something to check");
const queue = [...wanted];
await Promise.all(Array.from({ length: 5 }, async () => {
  for (let next = queue.shift(); next; next = queue.shift()) {
    const [name, run] = next;
    await run().then(() => console.log(`ok   ${name}`), (error: unknown) => {
      failures.push(name);
      console.log(`FAIL ${name}\n${error instanceof Error ? error.message : String(error)}`);
    });
  }
}));
await browser.close();
server.closeAllConnections();
server.close();
console.log(failures.length ? `\n${failures.length} of ${wanted.length} failed: ${failures.join(", ")}` : `\n${wanted.length} checks passed`);
process.exitCode = failures.length ? 1 : 0;
