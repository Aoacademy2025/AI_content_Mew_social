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
import { build } from "esbuild";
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

/** What holds for every state in every window: nothing sideways, words that can be read, buttons that can be hit, one main button. */
async function assertRules(page: Page, mains: number) {
  const found = await page.evaluate(() => {
    const root = document.querySelector<HTMLElement>(".cx")!;
    const wrong: string[] = [];
    const painted = (node: Element) => node.checkVisibility({ opacityProperty: true, visibilityProperty: true });
    const shown = (node: Element) => painted(node) && !node.closest(".cx-sr, .cx-live:not(.cx-show), .pk-tt .b, .pk-tt .m");
    const name = (node: Element) => `${node.tagName.toLowerCase()}.${String(node.getAttribute("class"))} "${(node.textContent ?? "").trim().slice(0, 40)}"`;
    if (document.documentElement.scrollWidth > window.innerWidth) wrong.push("the page moves sideways");
    // An open dialog is what is looked at then.
    const within = root.querySelector<HTMLElement>("dialog[open]") ?? root;

    type Colour = [number, number, number, number];
    const canvas = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
    const read = (value: string): Colour => {
      canvas.clearRect(0, 0, 1, 1);
      canvas.fillStyle = "#0000";
      canvas.fillStyle = value;
      canvas.fillRect(0, 0, 1, 1);
      const [r, g, b, a] = canvas.getImageData(0, 0, 1, 1).data;
      return [r, g, b, a / 255];
    };
    const light = ([r, g, b]: Colour) => [r, g, b].map((v) => v / 255).map((v) => (v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4)).reduce((sum, v, i) => sum + v * [.2126, .7152, .0722][i], 0);
    /** The first thing with a colour behind the words: a box, a cut paper (::before), a balloon or the slab of the main button. */
    const behind = (node: Element): Colour => {
      for (let at: Element | null = node; at; at = at.parentElement) {
        const face = at.querySelector(":scope > .cx-bg > .cx-f, :scope > .sl > .fc");
        if (face) return read(getComputedStyle(face).fill);
        for (const colour of [getComputedStyle(at).backgroundColor, getComputedStyle(at, "::before").content !== "none" ? getComputedStyle(at, "::before").backgroundColor : "transparent"]) {
          const c = read(colour);
          if (c[3] > .9) return c;
        }
      }
      return [255, 255, 255, 1];
    };

    const controls = [...within.querySelectorAll("button, a[href], summary, input, select")].filter(shown);
    const words = document.createTreeWalker(within, NodeFilter.SHOW_TEXT);
    for (let text = words.nextNode(); text; text = words.nextNode()) {
      const node = text.parentElement!;
      if (!text.textContent?.trim() || node.closest("svg, option, style") || !shown(node)) continue;
      const range = document.createRange();
      range.selectNodeContents(text);
      const box = range.getBoundingClientRect();
      if (!box.width) continue;
      if (box.right > window.innerWidth + 1 || box.left < -1) wrong.push(`outside the window: ${name(node)}`);
      // Subtitles are part of the picture of a clip.
      if (node.closest(".cx-cap")) continue;
      const style = getComputedStyle(node);
      if (parseFloat(style.fontSize) < 16) wrong.push(`${style.fontSize}: ${name(node)}`);
      if (node.closest(":disabled")) continue;
      // Flat headings keep the edge layer for sizing but show the paper behind the text.
      const edge = node.closest(".pk-tt")?.querySelector(".b");
      const under = controls.find((one) => {
        const other = one.getBoundingClientRect();
        return !one.contains(node) && one.closest(".cx-pan") === node.closest(".cx-pan") && Math.min(box.right, other.right) - Math.max(box.left, other.left) > 2 && Math.min(box.bottom, other.bottom) - Math.max(box.top, other.top) > 12;
      });
      if (under && node.closest(".cx-pan")) wrong.push(`${name(node)} runs under ${name(under)}`);
      const [a, b] = [light(read(style.color)), light(edge && painted(edge) ? read(getComputedStyle(edge).color) : behind(node))];
      const contrast = (Math.max(a, b) + .05) / (Math.min(a, b) + .05);
      if (contrast < 4.5) wrong.push(`contrast ${contrast.toFixed(2)}: ${name(node)}`);
      if (/render|export|b-roll|preview|upload|workspace|เรนเดอร์|อัปโหลด|พรีวิว|ส่งออก|\p{Extended_Pictographic}/iu.test(text.textContent) && !node.closest(".cx-recipes, code, pre")) wrong.push(`not plain: ${name(node)}`);
    }
    for (const node of within.querySelectorAll(".cx-url, .cx-code, .cx-last, .cx-ords, .cx-st")) {
      const sheet = node.closest(".cx-sheet");
      if (sheet && shown(node) && node.getBoundingClientRect().right > sheet.getBoundingClientRect().right) wrong.push(`past the edge: ${name(node)}`);
    }
    for (const node of controls) {
      const box = node.getBoundingClientRect();
      const sheet = node.closest(".cx-sheet, .pk-pp")?.getBoundingClientRect();
      if (box.right > window.innerWidth || (sheet && box.right > sheet.right)) wrong.push(`past the edge: ${name(node)}`);
      if (Math.min(box.width, box.height) < 43.5) wrong.push(`${Math.round(box.width)}x${Math.round(box.height)}: ${name(node)}`);
      if (!(node.textContent ?? "").trim() && !node.getAttribute("aria-label") && !(node as HTMLInputElement).labels?.length) wrong.push(`no name: ${name(node)}`);
    }
    return { wrong: [...new Set(wrong)], mains: [...root.querySelectorAll(".pk-go")].filter(shown).length };
  });
  assert.deepEqual(found.wrong, []);
  assert.equal(found.mains, mains, "main buttons");
}

type State = { mains?: number; name: string; options?: Options; view: string; then?: (opened: Opened) => Promise<unknown> };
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
  { name: "wait", mains: 0, view: "wait", options: { instead: { "GET /api/mcp-connection": "never" } } },
  { name: "quote", view: "draft", options: { at: QUOTE_AT, review: review() } },
  { name: "quote-trial-short", view: "draft", options: { at: QUOTE_AT, review: review({ source: "automix", trialImageAllowance: { remaining: 5, limit: 8 }, imageCreditCeiling: 0, totalHeroCreditCeiling: 2, availableCredits: 0, projectedRemainingCredits: -2 }) } },
  { name: "quote-zero", view: "draft", options: { at: QUOTE_AT, review: review({ source: "stock", imageCountCeiling: 0, imageCreditCeiling: 0, renderMinutesCeiling: 1, renderCreditCeiling: 0, totalHeroCreditCeiling: 0, externalCharges: [] }) } },
  { name: "quote-more", view: "approved", options: { at: QUOTE_AT, review: review({ status: "approved", incremental: true, cumulativeHeroCreditCeiling: 40 }) } },
  { name: "quote-rejected", mains: 0, view: "rejected", options: { at: QUOTE_AT, review: review({ status: "rejected" }) } },
  { name: "quote-expired", mains: 0, view: "expired", options: { at: QUOTE_AT, review: review({ status: "expired", expiresAt: "2026-12-20T03:12:00.000Z" }) } },
  { name: "quote-started", view: "consumed", options: { at: QUOTE_AT, review: review({ status: "consumed", editorUrl: "/video-editor?project=project-1" }) } },
  { name: "failed", view: "wait", options: { me: null, netErrors: true }, then: ({ has }) => has(".cx [role=alert]") },
];
const SIZES = [[1440, 900], [390, 844], [1366, 600], [360, 740], [1024, 768], [820, 1180]] as const;

const checks: [name: string, run: () => Promise<void>][] = [];
for (const state of STATES) for (const [width, height] of SIZES) {
  checks.push([`${state.name} ${width}x${height}`, async () => {
    const opened = await open({ ...state.options, width, height });
    await opened.has(`.cx[data-s=${state.view === "claude" || state.view === "connected" || state.view === "free" || state.view === "wait" || state.name.startsWith("quote") ? state.view : state.options?.me === free ? "free" : "claude"}]`);
    await state.then?.(opened);
    await settle(opened.page);
    await assertRules(opened.page, state.mains ?? 1);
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

// ── What each thing does ───────────────────────────────────────────────────

const check = (name: string, run: () => Promise<void>) => { checks.push([name, run]); };
const focused = (page: Page) => page.evaluate(() => `${document.activeElement?.className ?? ""} ${document.activeElement?.textContent ?? ""}`);
const mainButton = ".cx .cx-main";
const openTech = async (page: Page) => { await page.waitForSelector("#cx-t-tech"); await page.click("#cx-t-tech"); };
const until = (page: Page, what: (given: string) => boolean, given = "") => page.waitForFunction(what, {}, given);

check("the link: copied, said once, counted, and the button goes on to Claude", async () => {
  const opened = await open();
  const { page, has, kept } = opened;
  await has(mainButton);
  await page.evaluate(() => {
    const said: string[] = (window as unknown as { __said: string[] }).__said = [];
    new MutationObserver(() => { const now = document.querySelector(".cx-live")!.textContent!; if (now) said.push(now); }).observe(document.querySelector(".cx-live")!, { childList: true, characterData: true, subtree: true });
  });
  await page.focus(mainButton);
  await page.keyboard.press("Enter");
  await has(".cx-st > li:first-child .cx-bd .pk-ic");
  assert.deepEqual(await kept("__copied"), [MCP_ENDPOINT_URL]);
  assert.deepEqual((await kept<[string, unknown][]>("__events")).filter(([name]) => name.startsWith("mcp_")), [["mcp_config_copied", { target: "endpoint" }]]);
  assert.match(await focused(page), /cx-main เปิด Claude/, "the focus goes on with the button");
  await until(page, () => (window as unknown as { __said: string[] }).__said.length > 0);
  assert.deepEqual(await kept("__said"), ["คัดลอกลิงก์แล้ว ต่อไปเปิด Claude แล้วกด Add"]);
  await page.keyboard.press("Enter");
  assert.deepEqual(await kept("__opened"), ["https://claude.ai/customize/connectors"]);
  assert.equal(await page.$(".cx[data-s=connected]"), null, "opening Claude is not being connected");
  await opened.done();
});

check("the link: the browser refuses, the person copies by hand", async () => {
  const opened = await open({ noCopy: true });
  const { page, has, kept, text } = opened;
  await press(page, "คัดลอกลิงก์");
  await has(".cx-no[role=alert]");
  assert.equal(await page.evaluate(() => getSelection()!.toString().replace(/\s/g, "")), MCP_ENDPOINT_URL);
  assert.match(await text(mainButton), /คัดลอกลิงก์/);
  await page.evaluate(() => { document.dispatchEvent(new Event("copy", { bubbles: true })); });
  await has(".cx-st > li:first-child .cx-bd .pk-ic");
  assert.equal(await page.$(".cx-no"), null);
  assert.deepEqual(await kept("__copied"), []);
  await opened.done();
});

check("back from Claude: connected by what the server says, never by a press", async () => {
  const opened = await open();
  const { page, has, asked, world } = opened;
  await has(".cx[data-s=claude]");
  const later = () => page.evaluate(() => { const now = Date.now.bind(Date); Date.now = () => now() + 6_000; window.dispatchEvent(new Event("focus")); });
  await later();
  await page.waitForNetworkIdle({ idleTime: 200 });
  assert.equal(asked("GET /api/mcp-connection").length, 2);
  assert.ok(await page.$(".cx[data-s=claude]"));
  world.connection = { body: CONNECTED };
  await later();
  await has(".cx[data-s=connected]");
  await until(page, () => /เชื่อมกับ Claude แล้ว/.test(document.querySelector(".cx-live")!.textContent!));
  await later();
  await page.waitForNetworkIdle({ idleTime: 200 });
  assert.equal(asked("GET /api/mcp-connection").length, 3, "once it is connected the page stops asking");
  await opened.done();
});

for (const connection of [{ status: 500, body: { error: "x" } }, "cut"] as Answer[]) {
  check(`the connection is not known (${typeof connection === "string" ? connection : connection.status}): the steps, and no claim`, async () => {
    const opened = await open({ connection, netErrors: true });
    await opened.has(".cx[data-s=claude]");
    assert.doesNotMatch(await opened.text(".cx-hero"), /เชื่อมแล้ว/);
    await opened.done();
  });
}

check("connected: orders, the last clip, how to take it out", async () => {
  const opened = await open({ connection: { body: CONNECTED } });
  const { page, has, kept } = opened;
  await has(".cx-ords .cx-cp");
  await page.click(".cx-ords li:nth-child(3) .cx-cp");
  await has(".cx-ords li:nth-child(3) .cx-did");
  assert.deepEqual(await kept("__copied"), ["เขียนสคริปต์เรื่องเก็บเงินแสนแรก 30 วินาที แล้วทำเป็นคลิปเลย"]);
  assert.equal(await page.$eval(".cx-last", (node) => node.getAttribute("href")), "/clip/project-1");
  await page.$$eval(".cx .pk-lk", (all) => { const one = all.find((node) => node.textContent === "ยกเลิกการเชื่อม") as HTMLElement; one.focus(); one.click(); });
  await has("dialog[open]");
  assert.deepEqual(await page.$eval("dialog a", (node) => [node.getAttribute("href"), node.getAttribute("target"), node.getAttribute("rel")]), ["https://claude.ai/customize/connectors", "_blank", "noopener noreferrer"]);
  assert.match(await focused(page), /เปิดหน้า Connectors/);
  await page.keyboard.press("Escape");
  await until(page, () => !document.querySelector("dialog"));
  assert.match(await focused(page), /ยกเลิกการเชื่อม/, "the focus goes back");
  await press(page, "ดูวิธีเชื่อมอีกครั้ง");
  await has(".cx[data-s=claude]");
  await opened.done();
});

check("the tabs by keyboard", async () => {
  const opened = await open();
  const { page, has } = opened;
  await has("#cx-t-claude");
  await page.focus("#cx-t-claude");
  for (const next of ["chatgpt", "grok", "tech", "claude"]) {
    await page.keyboard.press("ArrowRight");
    await has(`.cx[data-s=${next}]`);
    assert.equal(await page.evaluate(() => document.activeElement?.id), `cx-t-${next}`);
    if (next === "chatgpt" || next === "grok") {
      const name = next === "chatgpt" ? "ChatGPT" : "Grok";
      assert.ok((await opened.text("#cx-sheet")).includes(`ยังเชื่อม ${name} ไม่ได้`));
      assert.match(await opened.text(mainButton), /ดูวิธีเชื่อม Claude/);
    }
    assert.deepEqual(await page.$$eval("[role=tab]", (all) => all.filter((one) => one.getAttribute("aria-selected") === "true" && (one as HTMLElement).tabIndex === 0).length), 1);
  }
  await page.keyboard.press("ArrowLeft");
  await has(".cx[data-s=tech]");
  // Every stop shows where it is.
  await page.keyboard.press("Tab");
  assert.ok(await page.evaluate(() => { const style = getComputedStyle(document.activeElement!); return style.outlineStyle !== "none" || style.boxShadow !== "none"; }), "the focus is seen");
  await opened.done();
});

check("a token: made with its name, shown once, and nowhere else", async () => {
  const opened = await open({ tokens: TOKENS });
  const { page, has, world, asked, kept, text } = opened;
  await openTech(page);
  await has(".cx-name input");
  await page.type(".cx-name input", "คอมที่ร้าน");
  // Pressed twice at once: one token.
  await page.$eval(mainButton, (node) => { (node as HTMLElement).click(); (node as HTMLElement).click(); });
  await has(".cx-token");
  assert.deepEqual(asked("POST /api/mcp-tokens").map((one) => one.body), [JSON.stringify({ name: "คอมที่ร้าน" })]);
  assert.equal(await text(".cx-token code"), NEW_TOKEN);
  assert.ok((await text(".cx-code pre")).includes(NEW_TOKEN), "the words to paste have it already");
  await press(page, "คัดลอกโทเค็น");
  await until(page, () => /คัดลอกโทเค็นแล้ว/.test(document.querySelector(".cx-live")!.textContent!));
  await page.click(".cx-code .cx-cp");
  await has(".cx-code .cx-did");
  const copied = await kept<string[]>("__copied");
  assert.equal(copied[0], NEW_TOKEN);
  assert.ok(copied[1].includes(NEW_TOKEN));
  assert.deepEqual((await kept<[string, unknown][]>("__events")).filter(([name]) => name.startsWith("mcp_")), [["mcp_config_copied", { target: "claude_code_cli" }]]);
  await until(page, () => /คอมที่ร้าน/.test(document.querySelector(".cx-tokens")!.textContent!));
  const kepts = await page.evaluate(() => JSON.stringify([location.href, history.state, document.cookie, document.title, { ...localStorage }, { ...sessionStorage }, (window as unknown as { __events: unknown }).__events]));
  assert.ok(!kepts.includes(NEW_TOKEN), "not in the address, the browser's memory or an event");
  assert.ok(!JSON.stringify(world.log).includes(NEW_TOKEN), "never sent anywhere");
  assert.ok(!opened.problems.join().includes(NEW_TOKEN), "not in the console");
  await press(page, "ซ่อนโทเค็น");
  await until(page, () => !document.querySelector(".cx-token"));
  assert.ok(!(await page.content()).includes(NEW_TOKEN), "gone from the page");
  assert.match(await focused(page), /cx-main-sheet/);
  await opened.done();
});

check("a token that is not made says why", async () => {
  const opened = await open({ instead: { "POST /api/mcp-tokens": { status: 400, body: { error: "มีโทเค็นครบ 10 อันแล้ว" } } }, netErrors: true });
  await openTech(opened.page);
  await press(opened.page, "สร้างโทเค็น");
  await opened.has(".cx-no[role=alert]");
  assert.equal(await opened.text(".cx-no"), "มีโทเค็นครบ 10 อันแล้ว");
  await opened.done();
});

check("a token is taken back after a question", async () => {
  const opened = await open({ tokens: TOKENS, instead: { "DELETE /api/mcp-tokens/token-1": { status: 500, body: {} } }, netErrors: true });
  const { page, has, asked, text, world } = opened;
  await openTech(page);
  await has(".cx-tokens li button");
  await page.click(".cx-tokens li button");
  await has("dialog[open]");
  assert.match(await text("dialog"), /คอมที่บ้าน/);
  assert.equal(asked("DELETE /api/mcp-tokens/token-1").length, 0, "nothing is sent before the answer");
  await page.keyboard.press("Escape");
  await until(page, () => !document.querySelector("dialog"));
  assert.match(await focused(page), /คอมที่บ้าน/, "the focus goes back to its button");
  await page.keyboard.press("Enter");
  await has("dialog[open]");
  await page.click("dialog .pk-b2");
  await has("dialog [role=alert]");
  assert.equal((await page.$$(".cx-tokens li")).length, 2, "still there");
  world.instead = {};
  await page.click("dialog .pk-b2");
  await until(page, () => !document.querySelector("dialog"));
  assert.equal(asked("DELETE /api/mcp-tokens/token-1").length, 2);
  assert.equal((await page.$$(".cx-tokens li")).length, 1);
  await until(page, () => document.activeElement?.id === "cx-tokens");
  await opened.done();
});

check("every program has its words", async () => {
  const opened = await open();
  const { page, has, text } = opened;
  await openTech(page);
  await has("select.cx-tool");
  const others = await page.$$eval("select.cx-tool option:not([disabled])", (all) => all.map((one) => (one as HTMLOptionElement).value));
  assert.deepEqual(others.sort(), ["claude-desktop-json", "hermes", "openclaw", "other-mcp"]);
  for (const other of others) {
    await page.select("select.cx-tool", other);
    assert.ok((await text(".cx-code pre")).includes(MCP_ENDPOINT_URL), other);
  }
  for (const words of ["Codex", "Cursor", "Claude Code"]) {
    await press(page, words, ".cx-tools");
    assert.ok((await text(".cx-code pre")).includes(MCP_ENDPOINT_URL), words);
  }
  await opened.done();
});

check("a plan without orders by chat: no token, no steps, the old tokens can still be taken back", async () => {
  const opened = await open({ me: free, trial: trialClip(1), tokens: TOKENS });
  const { page, has, text } = opened;
  await has(".cx[data-s=free]");
  assert.match(await text(".cx-hero"), /คลิปทดลองฟรีในแชทใช้ไปแล้ว/);
  assert.match(await text(mainButton), /ดูแผนและราคา/);
  await openTech(page);
  await has("[data-p=locked]");
  assert.equal(await page.$(".cx-name"), null);
  assert.equal((await page.$$(".cx-tokens li button")).length, 2);
  await opened.done();
});

check("each question is asked once, and the old page under the new one asks nothing", async () => {
  const opened = await open({ tokens: TOKENS });
  await opened.has(".cx[data-s=claude]");
  await opened.page.waitForNetworkIdle({ idleTime: 300 });
  for (const what of ["/api/user/me", "/api/mcp-tokens", "/api/mcp-connection", "/api/user/api-keys", "/api/user/api-keys/status"]) assert.equal(opened.asked(`GET ${what}`).length, 1, what);
  await opened.done();
});

check("clips: the example runs, stops when asked, and rests with reduced motion", async () => {
  const [runs, still] = await Promise.all([open({ moves: true }), open()]);
  await still.has(".cx-scn");
  await still.page.waitForNetworkIdle({ idleTime: 300 });
  assert.deepEqual(still.world.assets.filter((one) => one.endsWith(".mp4")), []);
  assert.equal(await still.page.$(".cx-note"), null);
  assert.equal(await still.page.evaluate(() => document.getAnimations().filter((one) => one.playState === "running").length), 0);
  await still.done();
  const { page, has } = runs;
  await has(".cx-note button");
  assert.deepEqual([...new Set(runs.world.assets.filter((one) => one.endsWith(".mp4")))], ["/connect/smile.mp4"], "only what is seen");
  await page.waitForSelector(".cx-scn:not(.cx-a2)");
  await page.click(".cx-note button");
  await until(page, () => [...document.querySelectorAll("video")].every((one) => one.paused));
  const at = () => page.$eval(".cx-scn", (node) => node.textContent);
  await new Promise((done) => setTimeout(done, 400));
  const before = await at();
  await new Promise((done) => setTimeout(done, 900));
  assert.equal(await at(), before, "it stands still");
  await page.click(".cx-note button");
  await page.waitForFunction((was) => document.querySelector(".cx-scn")!.textContent !== was, {}, before);
  await runs.done();
});

// ── The price of an order ──────────────────────────────────────────────────

const SENT = "POST /api/mcp-quotes/quote-1";
for (const look of ["poster", "classic"] as const) {
  const [yes, no, within] = look === "poster" ? ["เริ่มทำ ไม่เกิน 26 เครดิต", "ไม่ทำคลิปนี้", ".cx-quote"] : ["ยืนยันวงเงินไม่เกิน 26 Hero credits", "ปฏิเสธงานนี้", ".max-w-3xl"];
  check(`the price, ${look}: yes`, async () => {
    const opened = await open({ look, at: QUOTE_AT, review: review(), instead: { [SENT]: { body: quote({ status: "consumed", editorUrl: "/video-editor?project=project-1" }) } } });
    const { page, asked, has } = opened;
    await has(within);
    assert.equal(asked(SENT).length, 0);
    const found = await page.waitForSelector(`xpath/.//button[contains(normalize-space(.), "${yes}")]`);
    await found!.focus();
    await found!.evaluate((node) => { (node as HTMLElement).click(); (node as HTMLElement).click(); });
    await until(page, (words) => document.body.innerText.includes(words), look === "poster" ? "HERO กำลังทำคลิปให้คุณ" : "เริ่มสร้างวิดีโอแล้ว");
    assert.deepEqual([...new Set(asked(SENT).map((one) => one.body))], ['{"action":"approve","startNow":true}']);
    if (look === "poster") {
      assert.equal(asked(SENT).length, 1, "pressed twice, sent once");
      assert.match(await focused(page), /pk-tt/, "the news has the focus");
      assert.equal(await page.$(`xpath/.//button[contains(normalize-space(.), "${no}")]`), null);
    }
    await opened.done();
  });
  check(`the price, ${look}: no`, async () => {
    const opened = await open({ look, at: QUOTE_AT, review: review(), instead: { [SENT]: { body: quote({ status: "rejected" }) } } });
    await press(opened.page, no, within);
    await until(opened.page, (words) => document.body.innerText.includes(words), look === "poster" ? "คุณเลือกไม่ทำคลิปนี้" : "ปฏิเสธแล้ว");
    assert.deepEqual(opened.asked(SENT).map((one) => one.body), ['{"action":"reject"}']);
    await opened.done();
  });
  check(`the price, ${look}: the server refuses`, async () => {
    const opened = await open({ look, at: QUOTE_AT, review: review(), netErrors: true, instead: { [SENT]: { status: 409, body: { message: "เครดิตไม่พอ", next: "เติมเครดิตก่อน" } }, "GET /api/mcp-quotes/quote-1": { body: quote({ status: "expired" }) } } });
    await press(opened.page, yes, within);
    await opened.has(`${within} [role=alert]`);
    assert.equal(await opened.text(`${within} [role=alert]`), "เครดิตไม่พอ · เติมเครดิตก่อน");
    await until(opened.page, (words) => document.body.innerText.includes(words), look === "poster" ? "ใบราคานี้ใช้ไม่ได้แล้ว" : "ใบยืนยันหมดอายุ");
    assert.equal(opened.asked("GET /api/mcp-quotes/quote-1").length, 1, "and is asked how it stands");
    await opened.done();
  });
}

for (const [width, height] of [[390, 664], [360, 640], [1366, 600]] as const) {
  check(`the whole price and both answers are seen at once at ${width}x${height}`, async () => {
    const opened = await open({ at: QUOTE_AT, width, height, review: review({ trialImageAllowance: { remaining: 5, limit: 8 }, projectedRemainingCredits: -2 }) });
    await opened.has(".cx-price");
    await settle(opened.page);
    if (shots) await opened.page.screenshot({ path: path.join(shots, `quote-${width}x${height}.png`) });
    assert.deepEqual(await opened.page.evaluate(() => {
      const bar = document.querySelector(".cx-bar")?.getBoundingClientRect().top ?? window.innerHeight;
      const menu = window.innerHeight - (window.innerWidth <= 760 ? 60 : 0);
      return [
        ...[...document.querySelectorAll(".cx-price h2, .cx-price dl > div, .cx-short")].filter((node) => node.getBoundingClientRect().bottom > bar).map((node) => `${node.textContent} ${Math.round(node.getBoundingClientRect().bottom - bar)}`),
        ...[...document.querySelectorAll(".cx-answers button")].filter((node) => node.getBoundingClientRect().bottom > menu).map((node) => `${node.textContent} ${Math.round(node.getBoundingClientRect().bottom - menu)}`),
      ];
    }), []);
    await opened.done();
  });
}

check("every fact of the price is there", async () => {
  const opened = await open({ at: QUOTE_AT, review: review({ incremental: true, cumulativeHeroCreditCeiling: 40, source: "automix" }, { presenterImportId: "import-1" }) });
  await opened.has(".cx-quote");
  await opened.page.$$eval(".cx-quote details", (all) => all.forEach((one) => { (one as HTMLDetailsElement).open = true; }));
  const words = await opened.text(".cx-quote");
  for (const fact of ["เก็บเงินแสนแรก", "ยาวประมาณ 62 วินาที", "ภาพจากคลังผสมภาพ AI", "จ่ายเพิ่มไม่เกิน 26 เครดิต", "ภาพ AI สูงสุด 12 ภาพ ภาพละ 2 เครดิต", "24 เครดิต", "1 นาที", "นาทีเกินแผน 1 นาที นาทีละ 2 เครดิต", "รวมทั้งงานไม่เกิน 40 เครดิต", "พร้อมใช้ 88", "งานอื่น 4", "จะเหลือ 62 เครดิต", "ไม่เพิ่มภาพ AI ที่เสียเครดิตเอง", "ค่า ElevenLabs คิดกับคีย์ของคุณเอง", "ใช้ใบราคานี้ได้ถึง", "เวลาไทย", "ปั้นพอร์ตแสนแรกได้", "ใช้คลิปที่คุณนำเข้าสำเร็จแล้ว", "จากคลิปพิธีกร", "พิธีกร AIไม่ใช้", "เพลงสดใส", "พักตัวอย่างไว้ให้ตรวจ"]) assert.ok(words.includes(fact), fact);
  await opened.done();
});

// ── The old look ───────────────────────────────────────────────────────────

check("the old look: the old page, its questions, and nothing of the new one", async () => {
  const opened = await open({ look: "classic", tokens: TOKENS });
  const { page, world, asked } = opened;
  await until(page, () => document.body.innerText.includes("คอมที่บ้าน"));
  await page.waitForNetworkIdle({ idleTime: 300 });
  assert.equal(await page.$(".cx"), null);
  assert.deepEqual(world.assets.filter((one) => one.startsWith("/connect/")), []);
  assert.equal(asked("GET /api/mcp-connection").length, 0);
  assert.ok(asked("GET /api/mcp-tokens").length > 0);
  await opened.done();
});

check("the old look does not download the new pages", async () => {
  for (const entry of ["src/app/(dashboard)/mcp/page.tsx", "src/app/(dashboard)/mcp/confirm/[quoteId]/quote-gate.tsx"]) {
    const { metafile } = await build({ entryPoints: [entry], bundle: true, write: false, metafile: true, splitting: true, format: "esm", outdir: "out", platform: "browser", jsx: "automatic", tsconfig: "tsconfig.json", packages: "external", define: { "process.env.NODE_ENV": '"production"' }, logLevel: "silent" });
    const files = Object.entries(metafile.outputs);
    const first = files.find(([, one]) => one.entryPoint === entry)![0];
    const loaded = new Set([first]);
    for (const file of loaded) for (const one of metafile.outputs[file].imports) if (one.kind === "import-statement" && !one.external) loaded.add(one.path);
    const parts = [...loaded].flatMap((file) => Object.keys(metafile.outputs[file].inputs));
    const later = files.filter(([file]) => !loaded.has(file)).flatMap(([, one]) => Object.keys(one.inputs));
    const isNew = (part: string) => /components\/(create|connect\/(connect-page|quote-page|chat-scene|panes|bits|below|tech-pane|cord))/.test(part);
    assert.deepEqual(parts.filter(isNew), [], entry);
    assert.ok(later.some(isNew), "the new page is a file of its own");
  }
});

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
